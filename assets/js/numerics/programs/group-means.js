/**
 * @fileoverview The groups' means of a latent space and their dendrogram, as
 * scanpy's `tl.dendrogram` makes it: each group's mean of each column as
 * pandas averages a float32 frame, the groups' correlation, their linkage,
 * and its leaves and drawing (`../hierarchy.js`).
 *
 * - **The cells counted** are those with a group (a code in `[0, groups)`)
 *   whose row is finite; a cell whose row holds a value that is not (NaN,
 *   ±∞) is left out, and counted (`nonFinite`).
 * - **A mean** is pandas' `groupby(...).mean()` of a float32 column
 *   (`_libs/groupby.pyx` `group_mean`): the group's values summed in float32
 *   in cell order with Kahan's compensation, divided in float32 by the
 *   group's count. Each column's sums are one unit's, its cells in order,
 *   so the means are the same bits however many workers run.
 * - **The link** (one unit): the means as doubles, their correlation
 *   (`correlation`: 0 Pearson, 1 Spearman, 2 Kendall), the distances
 *   `1 − r`, the linkage (`linkage`: 0 average, 1 complete, 2 single), its
 *   leaves and its drawing, each update of a sum rounded twice as pandas'
 *   and scipy's x86-64 builds compute them, scanpy's reference
 *   (`../hierarchy.js`).
 *
 * Inputs (at scope rows): `rows` (f32, `d` a cell: the latent's columns
 * read), `codes` (i32, −1 for a cell of no group). Params: `groups` (the
 * labeling's categories), `d`, `correlation`, `linkage`. Outputs: `cells`
 * (i32, each group's cells counted), `correlation` (f64, groups × groups),
 * `linkage` (f64, (groups − 1) × 4: scipy's linkage matrix), `icoord`,
 * `dcoord` (f64, (groups − 1) × 4), `leaves` (i32, groups), `colors` (i32,
 * groups − 1) and `leafColors` (i32, groups): `hierarchy.js`
 * `dendrogramInto`. Summary: `cells` (counted), `groups`, `nonFinite`,
 * `height` (the last merge's).
 *
 * Refused from the plan (`KernelRefusal`): fewer than two groups
 * (`one-group`; a linkage joins two or more), and any group no counted cell
 * is in (`groups-without-cells`: how many, and the first's code), whose
 * mean is not a number: scanpy's mean has no row for it, and its dendrogram
 * fails.
 *
 * @module numerics/programs/group-means
 */

import { formatCountOf } from '../../utils/format-units.js';
import {
  CORRELATION_METHODS, LINKAGE_METHODS, correlationDistancesInto, correlationWorkLength, correlationsInto, dendrogramDoublesLength,
  dendrogramInto, dendrogramWorkLength, linkageDoublesLength, linkageInto, linkageWorkLength,
} from '../hierarchy.js';
import { grainEnd, grainFirst, grainsOf } from '../pass/grain.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { ContractError } from '../../utils/errors.js';

/** Columns of the latent one unit of `sums` adds up: the unit of the means' work, a scheduling choice only. */
const MEAN_COLUMNS = 4;

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'group-means': ${words}`);
}

export const GROUP_MEANS = defineProgram({
  id: 'group-means',
  wasm: false,

  shape(params, lengths) {
    const { groups, d, correlation, linkage } = params;
    if (!Number.isSafeInteger(groups) || groups < 1) refuse('group-means-groups', `groups is how many categories the labeling has, 1 or more, not ${String(groups)}.`);
    if (!Number.isSafeInteger(d) || d < 1) refuse('group-means-d', `d is how many columns of the latent are read, 1 or more, not ${String(d)}.`);
    if (!Number.isSafeInteger(correlation) || correlation < 0 || correlation >= CORRELATION_METHODS.length) refuse('group-means-correlation', `correlation is ${CORRELATION_METHODS.map((name, at) => `${at} (${name})`).join(', ')}, not ${String(correlation)}.`);
    if (!Number.isSafeInteger(linkage) || linkage < 0 || linkage >= LINKAGE_METHODS.length) refuse('group-means-linkage', `linkage is ${LINKAGE_METHODS.map((name, at) => `${at} (${name})`).join(', ')}, not ${String(linkage)}.`);
    const n = lengths.codes;
    if (lengths.rows !== n * d) refuse('group-means-rows-length', `rows hold ${formatCountOf(d, 'value')} a cell of the ${formatCountOf(n, 'code')}: ${formatCountOf(n * d, 'value')}, not ${lengths.rows}.`);
    // A linkage of one group has no merge: its buffers are laid out for two, and the plan refuses it before any is used.
    const k = Math.max(groups, 2);
    return { n, d, groups, k, correlation, linkage, grains: grainsOf(n), columnUnits: Math.ceil(d / MEAN_COLUMNS) };
  },

  buffers: S => ({
    rows: { type: 'f32', length: S.n * S.d, role: 'input', row: S.d },
    codes: { type: 'i32', length: S.n, role: 'input' },
    // Each cell's group where it is counted, else −1.
    keptOf: { type: 'i32', length: S.n, role: 'state' },
    count: { type: 'i32', length: S.k, role: 'state' },
    // Each column's sums by group, a column's groups together: `sum[column × k + group]`.
    sum: { type: 'f32', length: S.d * S.k, role: 'state' },
    compensation: { type: 'f32', length: MEAN_COLUMNS * S.k, role: 'scratch' },
    means: { type: 'f64', length: S.k * S.d, role: 'scratch' },
    terms: { type: 'f64', length: correlationWorkLength(S.k, S.d), role: 'scratch' },
    order: { type: 'i32', length: S.d, role: 'scratch' },
    square: { type: 'f64', length: S.k * S.k, role: 'scratch' },
    condensed: { type: 'f64', length: (S.k * (S.k - 1)) / 2, role: 'scratch' },
    merges: { type: 'f64', length: 4 * (S.k - 1), role: 'scratch' },
    linkWork: { type: 'i32', length: Math.max(linkageWorkLength(S.k), dendrogramWorkLength(S.k)), role: 'scratch' },
    linkDoubles: { type: 'f64', length: Math.max(linkageDoublesLength(S.k), dendrogramDoublesLength(S.k)), role: 'scratch' },
    cells: { type: 'i32', length: S.k, role: 'output', over: 'count' },
    correlation: { type: 'f64', length: S.k * S.k, role: 'output' },
    linkage: { type: 'f64', length: 4 * (S.k - 1), role: 'output' },
    icoord: { type: 'f64', length: 4 * (S.k - 1), role: 'output' },
    dcoord: { type: 'f64', length: 4 * (S.k - 1), role: 'output' },
    leaves: { type: 'i32', length: S.k, role: 'output' },
    colors: { type: 'i32', length: S.k - 1, role: 'output' },
    leafColors: { type: 'i32', length: S.k, role: 'output' },
  }),

  phases: {
    // Each cell's group where it is counted. Answers the cells of a group left out for a row that is not finite.
    keep: {
      units: S => S.grains,
      scratch: [],
      partial: 1,
      sends: (S, b) => b.keptOf,
      writes: (S, a, u, P, into) => into.write('keptOf', grainFirst(S, u), grainEnd(S, u)),
      run(c, u) {
        const { S, v } = c;
        const { rows, codes, keptOf } = v;
        const to = grainEnd(S, u);
        let nonFinite = 0;
        for (let cell = grainFirst(S, u); cell < to; cell++) {
          const code = codes[cell];
          let kept = code >= 0 && code < S.groups ? code : -1;
          if (kept >= 0) {
            const at = cell * S.d;
            // A value minus itself is 0 only where it is finite.
            for (let column = 0; column < S.d; column++) {
              if (rows[at + column] - rows[at + column] !== 0) {
                kept = -1;
                nonFinite++;
                break;
              }
            }
          }
          keptOf[cell] = kept;
        }
        c.part[0] = nonFinite;
      },
    },
    // Each group's cells counted. Answers the cells counted, the groups with none and the first of them.
    census: {
      units: () => 1,
      scratch: [],
      partial: 3,
      sends: (S, b) => b.count,
      writes: (S, a, u, P, into) => into.write('count', 0, S.k),
      run(c) {
        const { S, v } = c;
        const { keptOf, count } = v;
        count.fill(0);
        let counted = 0;
        for (let cell = 0; cell < S.n; cell++) {
          if (keptOf[cell] >= 0) {
            count[keptOf[cell]]++;
            counted++;
          }
        }
        let empty = 0;
        let first = -1;
        for (let g = 0; g < S.groups; g++) {
          if (count[g] === 0) {
            if (first < 0) first = g;
            empty++;
          }
        }
        c.part[0] = counted;
        c.part[1] = empty;
        c.part[2] = first;
      },
    },
    // Unit u: columns [u × MEAN_COLUMNS, …) summed by group as pandas sums a float32 column, cell after cell.
    sums: {
      units: S => S.columnUnits,
      scratch: ['compensation'],
      sends: (S, b) => b.sum,
      writes: (S, a, u, P, into) => into.write('sum', u * MEAN_COLUMNS * S.k, Math.min(S.d, (u + 1) * MEAN_COLUMNS) * S.k),
      run(c, u) {
        const { S, v } = c;
        const { rows, keptOf, sum, compensation } = v;
        const { n, d, k } = S;
        const from = u * MEAN_COLUMNS;
        const to = Math.min(d, from + MEAN_COLUMNS);
        compensation.fill(0, 0, (to - from) * k);
        for (let cell = 0; cell < n; cell++) {
          const g = keptOf[cell];
          if (g < 0) continue;
          const at = cell * d;
          for (let column = from; column < to; column++) {
            const s = column * k + g;
            const e = (column - from) * k + g;
            // Each operation rounded to float32, as pandas' float32 loop rounds it.
            const y = Math.fround(rows[at + column] - compensation[e]);
            const t = Math.fround(sum[s] + y);
            const lost = Math.fround(Math.fround(t - sum[s]) - y);
            // An infinite sum leaves no compensation (pandas' rule), so the mean is infinite, not missing.
            compensation[e] = lost === lost ? lost : 0;
            sum[s] = t;
          }
        }
      },
    },
    // The means, their correlation, linkage and dendrogram. Answers the last merge's height, and whether every group has
    // one mean.
    link: {
      units: () => 1,
      scratch: ['means', 'terms', 'order', 'square', 'condensed', 'merges', 'linkWork', 'linkDoubles'],
      partial: 2,
      sends: (S, b) => b.correlation + b.linkage + b.icoord + b.dcoord + b.leaves + b.colors + b.leafColors,
      writes: (S, a, u, P, into) => {
        into.write('correlation', 0, S.k * S.k);
        into.write('linkage', 0, 4 * (S.k - 1));
        into.write('icoord', 0, 4 * (S.k - 1));
        into.write('dcoord', 0, 4 * (S.k - 1));
        into.write('leaves', 0, S.k);
        into.write('colors', 0, S.k - 1);
        into.write('leafColors', 0, S.k);
      },
      run(c) {
        const { S, v } = c;
        const { d, k } = S;
        const { sum, count, means, terms, order, square, condensed, merges, linkWork, linkDoubles } = v;
        for (let g = 0; g < k; g++) {
          // pandas divides the float32 sum by the count as a float32.
          const groupCount = Math.fround(count[g]);
          for (let column = 0; column < d; column++) means[g * d + column] = Math.fround(sum[column * k + g] / groupCount);
        }
        c.part[1] = 1;
        for (let at = d; at < k * d; at++) if (means[at] !== means[at - d]) c.part[1] = 0;
        correlationsInto(means, k, d, CORRELATION_METHODS[S.correlation], square, terms, order);
        for (let at = 0; at < k * k; at++) v.correlation[at] = square[at];
        correlationDistancesInto(square, k, condensed);
        linkageInto(null, null, condensed, k, LINKAGE_METHODS[S.linkage], merges, linkWork, linkDoubles);
        for (let at = 0; at < 4 * (k - 1); at++) v.linkage[at] = merges[at];
        dendrogramInto(merges, k, v.icoord, v.dcoord, v.leaves, v.colors, v.leafColors, linkWork, linkDoubles);
        c.part[0] = merges[4 * (k - 2) + 2];
      },
    },
  },

  *plan(S) {
    if (S.groups < 2) throw new KernelRefusal('one-group', { groups: S.groups });
    const [nonFinite] = yield ['keep'];
    const [counted, empty, first] = yield ['census'];
    if (empty > 0) throw new KernelRefusal('groups-without-cells', { empty, first, groups: S.groups });
    yield ['sums'];
    const [height, alike] = yield ['link'];
    if (alike === 1) throw new KernelRefusal('groups-alike', { groups: S.groups });
    return { summary: { cells: counted, groups: S.groups, nonFinite, height } };
  },

  work: S => [
    { phase: 'keep', count: S.n * S.d, calls: 1 },
    { phase: 'census', count: S.n + S.k, calls: 1 },
    { phase: 'sums', count: S.n * S.d, calls: 1 },
    // The dot products of every pair, over the columns, dominate the link.
    { phase: 'link', count: S.k * S.k * S.d, calls: 1 },
  ],

  // One worker's nanoseconds for one count of each phase's work, for a price before this machine has run the program:
  // measured on one V8 thread at Suo's 561,947 cells, 24 columns and 69 groups, the link's for updates rounded twice
  // (developer doc 40, the dendrogram); what a call writes is a few numbers a group, so the transport changes
  // nothing. The first run's own rates take their place.
  rates: {
    shared: { keep: 1.7, census: 1.9, sums: 5, link: 1.3 },
    handed: { keep: 1.7, census: 1.9, sums: 5, link: 1.3 },
  },

  examples: [
    {
      name: 'cells of several groups and of none, a row that is not finite, columns that fill one unit and part of another',
      params: { groups: 5, d: 6, correlation: 0, linkage: 1 },
      inputs: rng => exampleInputs(rng, 700, 6, 5),
    },
    {
      name: 'Spearman with average linkage, columns tied within a group',
      params: { groups: 4, d: 5, correlation: 1, linkage: 0 },
      inputs: rng => {
        const inputs = exampleInputs(rng, 300, 5, 4);
        for (let cell = 0; cell < 300; cell += 3) inputs.rows[cell * 5 + 1] = inputs.rows[cell * 5];
        return inputs;
      },
    },
    {
      name: 'Kendall with single linkage, a group of one cell and a constant group',
      params: { groups: 4, d: 4, correlation: 2, linkage: 2 },
      inputs: rng => {
        const inputs = exampleInputs(rng, 200, 4, 3);
        inputs.codes[17] = 3;
        for (let cell = 0; cell < 200; cell++) if (inputs.codes[cell] === 2) inputs.rows.fill(0.5, cell * 4, cell * 4 + 4);
        return inputs;
      },
    },
    {
      name: 'two groups, one column',
      params: { groups: 2, d: 1, correlation: 0, linkage: 0 },
      inputs: rng => exampleInputs(rng, 90, 1, 2),
    },
  ],
});

/**
 * Example inputs: `n` cells in `groups` groups (every 13th cell in none),
 * each group's rows about its own centre, one cell's row not finite.
 */
function exampleInputs(rng, n, d, groups) {
  const codes = Int32Array.from({ length: n }, (_, cell) => (cell % 13 === 0 ? -1 : cell % groups));
  const rows = new Float32Array(n * d);
  for (let cell = 0; cell < n; cell++) {
    for (let column = 0; column < d; column++) rows[cell * d + column] = Math.max(0, codes[cell]) * ((column % 3) - 1) + rng.unit() - 0.5;
  }
  if (n > 5) rows[5 * d] = Number.NaN;
  return { rows, codes };
}

/**
 * @fileoverview The cells of each Milo neighbourhood counted by group: the
 * table a condition-enrichment test fits (neighbourhoods × samples), or,
 * with no sample field, the cells of each condition its smoothed log-ratio
 * reads (`abundance-test.js`).
 *
 * Neighbourhood `h` is its index cell and the cells the index's row of the
 * graph names (`neighborhoods.js`): each is counted in its group's column
 * (a code of `[0, groups)`; a cell of no group, −1, in none) and in the
 * neighbourhood's size. The scope's cells of each group are counted beside
 * them.
 *
 * Inputs: the graph's pattern (`indptr`, `indices`), `index` (i32: the
 * index cells, ascending; as long as an earlier step declared it),
 * `nhoods` (i32, one: how many of `index` are neighbourhoods) and
 * `groupOf` (i32, a code a cell). Params: `groups` (1 or more). Outputs:
 * `counts` (u32, neighbourhoods × groups, a row a neighbourhood), `size`
 * (u32, the cells of each neighbourhood) and `totals` (u32, the scope's
 * cells of each group). Summary: `cells`, `nhoods`, `members` (the
 * neighbourhoods' cells summed), `grouped` (the scope's cells of a group).
 * Every number is a count, so the bytes are the same on any gang.
 *
 * @module numerics/programs/nhood-counts
 */

import { formatCountOf } from '../../utils/format-units.js';
import { defineProgram } from '../program.js';
import { exampleGraph, patternBuffers, patternShapeOf } from './graph-input.js';

/** Neighbourhoods one unit counts: a cut of the data, not of the workers. */
const NHOODS_A_UNIT = 1024;

/** @returns {never} */
function refuse(code, words) {
  throw Object.assign(new RangeError(`Program 'nhood-counts': ${words}`), { code });
}

/** The first neighbourhood of unit `u`, and past its last of `count`. */
const unitFirst = u => u * NHOODS_A_UNIT;
const unitEnd = (u, count) => Math.min(count, (u + 1) * NHOODS_A_UNIT);
/** The neighbourhoods unit `u` counts of the call's `a[0]`: the units are `index`'s, so past the call's there are none. */
const unitNhoods = (S, a, u) => Math.max(0, unitEnd(u, a[0] | 0) - unitFirst(u));

/** The neighbourhoods `nhoods[0]` says, within the `m` `index` holds. */
const nhoodsOf = (nhoods, m) => Math.max(0, Math.min(m, nhoods[0] | 0));

/**
 * Index cells for an example: `count` distinct cells of `n`, ascending,
 * `spare` more elements past them holding no cell a program may read.
 */
export function exampleIndex(rng, n, count, spare) {
  const chosen = new Set();
  while (chosen.size < count) chosen.add(rng.below(n));
  return { index: Int32Array.from([...[...chosen].sort((x, y) => x - y), ...new Array(spare).fill(-7)]), nhoods: Int32Array.of(count) };
}

export const NHOOD_COUNTS = defineProgram({
  id: 'nhood-counts',
  wasm: false,

  shape(params, lengths) {
    const { groups } = params;
    if (!Number.isSafeInteger(groups) || groups < 1) refuse('nhood-counts-groups', `groups is ${String(groups)}, not a whole number of 1 or more.`);
    const { n, entriesMost } = patternShapeOf('nhood-counts', lengths);
    if (lengths.groupOf !== n) refuse('nhood-counts-group-of-length', `groupOf holds ${formatCountOf(lengths.groupOf ?? 0, 'code')}, not one for each of the graph's ${formatCountOf(n, 'cell')}.`);
    if (lengths.nhoods !== 1) refuse('nhood-counts-nhoods-length', `nhoods holds ${formatCountOf(lengths.nhoods ?? 0, 'number')}, not the one count of the neighbourhoods.`);
    const m = lengths.index;
    return { n, entriesMost, groups, m, units: Math.ceil(m / NHOODS_A_UNIT) };
  },

  buffers: S => ({
    ...patternBuffers(S),
    index: { type: 'i32', length: S.m, role: 'input' },
    nhoods: { type: 'i32', length: 1, role: 'input' },
    groupOf: { type: 'i32', length: S.n, role: 'input' },
    // The counts are added to where they lie, so state, which the outputs lie over (no unit reads an output).
    table: { type: 'u32', length: S.m * S.groups, role: 'state' },
    groupCells: { type: 'u32', length: S.groups, role: 'state' },
    counts: { type: 'u32', length: S.m * S.groups, role: 'output', row: S.groups, over: 'table' },
    size: { type: 'u32', length: S.m, role: 'output' },
    totals: { type: 'u32', length: S.groups, role: 'output', over: 'groupCells' },
  }),

  phases: {
    // A range of the `a[0]` neighbourhoods: each one's cells by group and in all. Answers the neighbourhoods counted
    // and their cells.
    count: {
      units: S => S.units,
      weight: unitNhoods,
      scratch: [],
      sends: (S, b) => b.table + b.size,
      partial: 2,
      writes(S, a, u, P, into) {
        into.write('table', unitFirst(u) * S.groups, unitEnd(u, S.m) * S.groups);
        into.write('size', unitFirst(u), unitEnd(u, S.m));
      },
      run(c, u, a) {
        const { indptr, indices, index, groupOf, table, size } = c.v;
        const { groups } = c.S;
        let members = 0;
        const end = unitEnd(u, a[0] | 0);
        for (let h = unitFirst(u); h < end; h++) {
          const cell = index[h];
          const row = h * groups;
          const own = groupOf[cell];
          if (own >= 0 && own < groups) table[row + own]++;
          for (let e = indptr[cell]; e < indptr[cell + 1]; e++) {
            const code = groupOf[indices[e]];
            if (code >= 0 && code < groups) table[row + code]++;
          }
          const cells = 1 + indptr[cell + 1] - indptr[cell];
          size[h] = cells;
          members += cells;
        }
        c.part[0] = unitNhoods(c.S, a, u);
        c.part[1] = members;
      },
    },

    // The scope's cells of each group. One unit: a scan of the codes. Answers the cells of a group, and how many
    // neighbourhoods there are: the count's argument, which its units are dealt by (a weight reads no buffer).
    totals: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.groupCells,
      partial: 2,
      writes: (S, a, u, P, into) => into.write('groupCells', 0, S.groups),
      run(c) {
        const { groupOf, groupCells, nhoods } = c.v;
        const { n, m, groups } = c.S;
        let grouped = 0;
        for (let cell = 0; cell < n; cell++) {
          const code = groupOf[cell];
          if (code >= 0 && code < groups) {
            groupCells[code]++;
            grouped++;
          }
        }
        c.part[0] = grouped;
        c.part[1] = nhoodsOf(nhoods, m);
      },
    },
  },

  *plan(S) {
    const [grouped, nhoodsMade] = yield ['totals'];
    const [nhoods, members] = yield ['count', nhoodsMade];
    return { summary: { cells: S.n, nhoods, members, grouped }, lengths: { counts: nhoods * S.groups, size: nhoods } };
  },

  work: S => [
    // Each neighbourhood's index and its row: the graph's mean row and one.
    { phase: 'count', count: S.m * (1 + Math.ceil(S.entriesMost / Math.max(1, S.n))), calls: 1 },
    { phase: 'totals', count: S.n, calls: 1 },
  ],

  // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
  // it, for a price before this machine has run the program: measured in Chromium at Suo's 561,947 cells (51,395
  // neighbourhoods by 25 samples) on 8 workers, alone (developer doc 40, condition enrichment). The first run's own rates take their place.
  rates: {
    shared: { count: 17, totals: 3 },
    handed: { count: 47, totals: 5 },
  },

  examples: [
    {
      name: 'samples, cells of none, neighbourhoods past the count holding no cell',
      params: { groups: 5 },
      inputs: rng => {
        const n = 400;
        const { indptr, indices } = exampleGraph(rng, { n, groups: 4, degree: 7, spare: 6 });
        const groupOf = Int32Array.from({ length: n }, (_, cell) => (cell % 9 === 0 ? -1 : rng.below(5)));
        return { indptr, indices, groupOf, ...exampleIndex(rng, n, 37, 11) };
      },
    },
    {
      name: 'more neighbourhoods than a unit counts, two conditions, cells with no edge',
      params: { groups: 2 },
      inputs: rng => {
        const n = 1500;
        const { indptr, indices } = exampleGraph(rng, { n, groups: 6, degree: 3, alone: 40 });
        const groupOf = Int32Array.from({ length: n }, () => rng.below(3) - 1);
        return { indptr, indices, groupOf, ...exampleIndex(rng, n, 1100, 0) };
      },
    },
    {
      name: 'no neighbourhood',
      params: { groups: 3 },
      inputs: rng => {
        const n = 50;
        const { indptr, indices } = exampleGraph(rng, { n, degree: 3 });
        return { indptr, indices, groupOf: new Int32Array(n), index: new Int32Array(4).fill(-7), nhoods: Int32Array.of(0) };
      },
    },
  ],
});

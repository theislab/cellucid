/**
 * @fileoverview Which hashtag each cell carries, as Seurat's `HTODemux`
 * tells it (Stoeckius et al. 2018, MIT), of the counts of the tags.
 *
 * - **Values.** A tag's counts as their centered log ratio over the cells:
 *   `log(1 + x / g)`, `log g` the mean of `log(1 + x)` over the cells with a
 *   count of any tag (`NormalizeData(normalization.method = "CLR")` over the
 *   features, whose geometric mean this is).
 * - **Groups.** The cells in one group a tag and one more, by k-means on the
 *   values. A cell starts in the group of its highest tag; those whose
 *   highest is the least above their second, one part in as many as there are
 *   groups, start in the last. So the start is what the groups are for, the
 *   same in every run, and no random start is needed; `HTODemux` takes the
 *   best of a hundred.
 * - **Cutoffs.** Of each tag, the group with the least of it (its mean count
 *   the least above 0) are cells that do not carry it: a negative binomial is
 *   fitted to their counts (`../negative-binomial.js`), and the tag's cutoff
 *   is its `quantile`. The cutoff of a tag no cell has a count of is 0.
 * - **Calls.** A cell is positive for a tag whose count is above the cutoff:
 *   for one it is a singlet, for several a doublet, for none negative. A
 *   cell with no count of any tag is in no group and is negative.
 *
 * The counts of the tags are held as rows, a unit of cells at a time, so the
 * matrix is read once whichever way it is stored, and every sum over cells
 * is a fold through the same units.
 *
 * Inputs: the stream `X` of counts; `tagOf` (i32, one a gene of the stream:
 * which tag it is, −1 for none); `scopeRow` (`../pass/`). Params: `tags` (how
 * many), `quantile`, `rounds` (the most of the k-means), `estimated`
 * (whether a fraction is a count too). Outputs, at scope
 * rows: `label` (i32: the tags that a singlet has, then the doublets, then
 * the negative cells), `pair` (i32: the same, but for a doublet the pair of
 * its two highest tags, the pairs by the first tag of the two and then the
 * second), `kind` (i32: singlet, doublet, negative), each a code among those
 * some cell has, and `margin` (f32, how far a cell's highest value is above
 * its second). By tag: `cutoff` (f64), `mean` and `size` (f64, of the fitted
 * background; the size NaN where there is none), `background` (i32, the
 * cells it was fitted to), `singles` (i32, its singlets); `pairs` (i32, by
 * two tags, the first the lower: the doublets of them). Summary: `cells` and
 * `empty` (with and without a count), `singlets`, `doublets`, `negatives`,
 * `rounds`, `settled`, and the kinds of the entries of the tags.
 * Refused from the plan (`KernelRefusal`): no cell has a count of a tag
 * (`hashtags-no-counts`).
 *
 * @module numerics/programs/hashtags
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { exp, log1p } from '../det-math.js';
import { negativeBinomialQuantile, negativeBinomialSize } from '../negative-binomial.js';
import { sortInPlace } from '../order-stats.js';
import { exampleCounts, firstAtOrAfter, inMemoryMatrix, passOrderOf, streamOfMatrix } from '../pass/blocks.js';
import { BY_CELLS, BY_GENES } from '../pass/cuts.js';
import { rowUnitOf } from '../pass/grain.js';
import { addEntryKinds, ENTRY_COUNTERS, notCounts } from '../pass/kinds.js';
import { blockEndRow, blockFirstRow, blockOf, scopeRowOf, streamBuffers, streamShape } from '../pass/stream.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';

/** The group of a cell with no count of any tag. */
const NO_GROUP = -1;

/** What a cell is called, and how many calls there are. */
const SINGLET = 0;
const DOUBLET = 1;
const NEGATIVE = 2;
const KINDS = 3;

/** The rounds the k-means of tagged cells usually takes. */
const ROUNDS_USUAL = 6;

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'hashtags': ${words}`);
}

/** The first pass row of unit `u` of the cells, and past its last: units of the tags' own, the same however the matrix is stored. */
const unitFirst = (S, u) => u * S.cellUnit;
const unitEnd = (S, u) => Math.min(S.n, (u + 1) * S.cellUnit);

/** By cells, the pass rows of unit `u` that block `j` holds: from the first, and past the last (none where that is no more). */
const heldFirst = (S, plan, j, u) => Math.max(unitFirst(S, u), blockFirstRow(plan, j));
const heldEnd = (S, plan, j, u) => Math.min(unitEnd(S, u), blockEndRow(S, plan, j));

/** Where unit `u` has its first row in an owned buffer of `width` values a row, on this worker. */
const ownedAt = (S, u, width, from) => u * S.cellUnit * width - from;

/** Tile `t` of the sums: a tag's, one a group; the last, the groups' cells. */
const sumsTile = (S, a, t, P, into) => into.tile(t * S.K, (t + 1) * S.K);

/** A fold over the cells' rows of `values` by their group: tile `t < T` a tag's sums, the last the cells. */
function foldGroups(c, u, t, name) {
  const { S, v } = c;
  const { sums, group } = v;
  const base = t * S.K;
  if (u === 0) sums.fill(0, base, base + S.K);
  const rows = unitEnd(S, u) - unitFirst(S, u);
  const groupAt = ownedAt(S, u, 1, c.from.group);
  if (t === S.T) {
    for (let i = 0; i < rows; i++) if (group[groupAt + i] !== NO_GROUP) sums[base + group[groupAt + i]]++;
    return;
  }
  const values = v[name];
  const at = ownedAt(S, u, S.T, c.from[name]) + t;
  for (let i = 0; i < rows; i++) if (group[groupAt + i] !== NO_GROUP) sums[base + group[groupAt + i]] += values[at + i * S.T];
}

export const HASHTAGS = defineProgram({
  id: 'hashtags',
  wasm: false,
  streams: { X: { traversals: () => 1 } },
  rounds: { word: 'Round', most: S => S.rounds, atMost: true },

  shape(params, lengths, { X }) {
    const pass = streamShape(X, lengths, refuse);
    const { tags, quantile, rounds } = params;
    if (!Number.isSafeInteger(tags) || tags < 2) refuse('hashtags-tags', `cells are told apart by 2 tags or more, not ${String(tags)}.`);
    if (!(quantile > 0 && quantile < 1)) refuse('hashtags-quantile', `quantile is a share above 0 and below 1, not ${String(quantile)}.`);
    if (!Number.isSafeInteger(rounds) || rounds < 1) refuse('hashtags-rounds', `rounds is the most the k-means takes, 1 or more, not ${String(rounds)}.`);
    if (lengths.tagOf !== X.genes) refuse('hashtags-tag-of-length', `tagOf holds ${formatCountOf(lengths.tagOf, 'value')}: one a gene of the stream (${X.genes}).`);
    const cellUnit = rowUnitOf(X.rows * tags, X.rows);
    return { ...pass, cellUnit, cellUnits: Math.max(1, Math.ceil(X.rows / cellUnit)), T: tags, K: tags + 1, rounds, estimated: params.estimated === true ? 1 : 0 };
  },

  buffers: S => ({
    label: { type: 'i32', length: S.n, role: 'output' },
    pair: { type: 'i32', length: S.n, role: 'output' },
    kind: { type: 'i32', length: S.n, role: 'output' },
    margin: { type: 'f32', length: S.n, role: 'output' },
    cutoff: { type: 'f64', length: S.T, role: 'output' },
    mean: { type: 'f64', length: S.T, role: 'output' },
    size: { type: 'f64', length: S.T, role: 'output' },
    background: { type: 'i32', length: S.T, role: 'output' },
    singles: { type: 'i32', length: S.T, role: 'output' },
    pairs: { type: 'i32', length: S.T * S.T, role: 'output' },
    ...streamBuffers(S, 'X'),
    tagOf: { type: 'i32', length: S.G, role: 'input' },
    // By pass row, a unit of cells its own: each tag's count and value, the cell's group, and how far its highest value is above its second.
    counts: { type: 'f32', length: S.cellUnits * S.cellUnit * S.T, role: 'state', owned: { by: S.cellUnits, row: S.cellUnit * S.T } },
    values: { type: 'f32', length: S.cellUnits * S.cellUnit * S.T, role: 'state', owned: { by: S.cellUnits, row: S.cellUnit * S.T } },
    group: { type: 'i32', length: S.cellUnits * S.cellUnit, role: 'state', owned: { by: S.cellUnits, row: S.cellUnit } },
    gap: { type: 'f32', length: S.cellUnits * S.cellUnit, role: 'state', owned: { by: S.cellUnits, row: S.cellUnit } },
    // Sums over the cells: a tag's by group, then each group's cells.
    sums: { type: 'f64', length: S.K * S.K, role: 'state' },
    // By tag, one over its geometric mean; by group, each tag's mean value. Rounded to float32, so that the last bits of
    // a sum, which follow the order of the cells, reach no value of the result.
    scale: { type: 'f32', length: S.T, role: 'state' },
    centers: { type: 'f32', length: S.K * S.T, role: 'state' },
    sorted: { type: 'f32', length: S.n, role: 'scratch' },
    codes: { type: 'i32', length: S.T + S.T * S.T, role: 'scratch' },
  }),

  phases: {
    // Unit u places the block's counts of its rows. Answers the kinds of the tags' entries.
    place: {
      stream: 'X',
      reads(S, a, u, P, into) {
        if (S.orientation !== BY_CELLS) into.minors(unitFirst(S, u), unitEnd(S, u));
        else {
          const j = blockOf(S, a[0]);
          if (heldFirst(S, P.X, j, u) < heldEnd(S, P.X, j, u)) into.majors(heldFirst(S, P.X, j, u), heldEnd(S, P.X, j, u));
        }
      },
      owns: ['counts'],
      units: S => S.cellUnits,
      scratch: [],
      partial: ENTRY_COUNTERS.length,
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('counts', u * S.cellUnit * S.T, (u + 1) * S.cellUnit * S.T),
      run(c, u, a) {
        const { S, v } = c;
        const { head, ptr, minor, val, tagOf, counts } = v;
        const first = unitFirst(S, u);
        const base = ownedAt(S, u, S.T, c.from.counts);
        const j = blockOf(S, a[0]);
        if (j === 0) counts.fill(0, base, base + S.cellUnit * S.T);
        if (S.orientation === BY_CELLS) {
          const end = heldEnd(S, c.streams.X, j, u);
          for (let row = heldFirst(S, c.streams.X, j, u); row < end; row++) {
            for (let e = ptr[row - head[0]]; e < ptr[row - head[0] + 1]; e++) {
              const tag = tagOf[minor[e]];
              if (tag < 0) continue;
              counts[base + (row - first) * S.T + tag] = val[e];
              addEntryKinds(c.part, 0, val, e, e + 1, 0);
            }
          }
          return;
        }
        const end = unitEnd(S, u);
        for (let gene = head[0]; gene < head[1]; gene++) {
          const tag = tagOf[gene];
          if (tag < 0) continue;
          const past = ptr[gene - head[0] + 1];
          const from = firstAtOrAfter(minor, ptr[gene - head[0]], past, first);
          let to = from;
          for (; to < past && minor[to] < end; to++) counts[base + (minor[to] - first) * S.T + tag] = val[to];
          addEntryKinds(c.part, 0, val, from, to, 0);
        }
      },
    },
    // Each tag's log(1 + count) summed over the cells, and the cells with a count of any.
    logs: {
      folds: 'sums',
      owns: ['counts'],
      units: S => S.cellUnits,
      tiles: S => S.K,
      tile: sumsTile,
      scratch: [],
      sends: (S, b) => 2 * b.sums,
      run(c, u, a, t) {
        const { S, v } = c;
        const { counts, sums } = v;
        const base = ownedAt(S, u, S.T, c.from.counts);
        const rows = unitEnd(S, u) - unitFirst(S, u);
        if (u === 0) sums.fill(0, t * S.K, (t + 1) * S.K);
        if (t < S.T) {
          for (let i = 0; i < rows; i++) {
            const count = counts[base + i * S.T + t];
            if (count > 0) sums[t * S.K] += log1p(count);
          }
          return;
        }
        for (let i = 0; i < rows; i++) {
          let any = 0;
          for (let tag = 0; tag < S.T; tag++) if (counts[base + i * S.T + tag] > 0) any = 1;
          sums[t * S.K] += any;
        }
      },
    },
    // What each tag's counts are multiplied by. Answers the cells with a count.
    scales: {
      units: () => 1,
      scratch: [],
      partial: 1,
      sends: (S, b) => b.scale,
      writes: (S, a, u, P, into) => into.write('scale', 0, S.T),
      run(c) {
        const { S, v } = c;
        const cells = v.sums[S.T * S.K];
        for (let tag = 0; tag < S.T; tag++) v.scale[tag] = exp(-v.sums[tag * S.K] / cells);
        c.part[0] = cells;
      },
    },
    // Unit u takes its cells' values, each cell's highest tag as its group, and how far that is above its second.
    begin: {
      owns: ['counts', 'values', 'group', 'gap'],
      units: S => S.cellUnits,
      scratch: [],
      sends: () => 0,
      writes(S, a, u, P, into) {
        into.write('values', u * S.cellUnit * S.T, (u + 1) * S.cellUnit * S.T);
        into.write('group', u * S.cellUnit, (u + 1) * S.cellUnit);
        into.write('gap', u * S.cellUnit, (u + 1) * S.cellUnit);
      },
      run(c, u) {
        const { S, v } = c;
        const { counts, scale, values, group, gap } = v;
        const countsAt = ownedAt(S, u, S.T, c.from.counts);
        const valuesAt = ownedAt(S, u, S.T, c.from.values);
        const groupAt = ownedAt(S, u, 1, c.from.group);
        const gapAt = ownedAt(S, u, 1, c.from.gap);
        const rows = unitEnd(S, u) - unitFirst(S, u);
        for (let i = 0; i < rows; i++) {
          let first = -1;
          let second = 0;
          let top = 0;
          for (let tag = 0; tag < S.T; tag++) {
            const count = counts[countsAt + i * S.T + tag];
            const value = count > 0 ? Math.fround(log1p(count * scale[tag])) : 0;
            values[valuesAt + i * S.T + tag] = value;
            if (value > top) {
              second = top;
              top = value;
              first = tag;
            } else if (value > second) second = value;
          }
          group[groupAt + i] = first < 0 ? NO_GROUP : first;
          gap[gapAt + i] = first < 0 ? -1 : top - second;
        }
      },
    },
    // How far above its second the highest tag of a cell is that starts with its tag's: the first of the rest, one part in `K` below it.
    gapFrom: {
      units: () => 1,
      scratch: ['sorted'],
      partial: 1,
      sends: () => 0,
      writes: 'scattered',
      run(c) {
        const { S, v } = c;
        const { gap, sorted } = v;
        let cells = 0;
        for (let row = 0; row < S.n; row++) if (gap[row] >= 0) sorted[cells++] = gap[row];
        sortInPlace(sorted, 0, cells);
        c.part[0] = sorted[Math.floor(cells / S.K)];
      },
    },
    // Unit u starts its cells that no tag stands out in, in the last group.
    unmarked: {
      owns: ['group', 'gap'],
      units: S => S.cellUnits,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('group', u * S.cellUnit, (u + 1) * S.cellUnit),
      run(c, u, a) {
        const { S, v } = c;
        const { group, gap } = v;
        const groupAt = ownedAt(S, u, 1, c.from.group);
        const gapAt = ownedAt(S, u, 1, c.from.gap);
        const rows = unitEnd(S, u) - unitFirst(S, u);
        for (let i = 0; i < rows; i++) if (group[groupAt + i] !== NO_GROUP && gap[gapAt + i] < a[0]) group[groupAt + i] = S.T;
      },
    },
    valueSums: {
      folds: 'sums',
      owns: ['values', 'group'],
      units: S => S.cellUnits,
      tiles: S => S.K,
      tile: sumsTile,
      scratch: [],
      sends: (S, b) => 2 * b.sums,
      run: (c, u, a, t) => foldGroups(c, u, t, 'values'),
    },
    // Each group's center, the mean of its cells; a group without one keeps the center it had.
    center: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.centers,
      writes: (S, a, u, P, into) => into.write('centers', 0, S.K * S.T),
      run(c) {
        const { S, v } = c;
        const { sums, centers } = v;
        for (let g = 0; g < S.K; g++) {
          const cells = sums[S.T * S.K + g];
          if (cells > 0) for (let tag = 0; tag < S.T; tag++) centers[g * S.T + tag] = sums[tag * S.K + g] / cells;
        }
      },
    },
    // Unit u gives each of its cells to the nearest center, of two as near the first. Answers how many changed group.
    assign: {
      owns: ['values', 'group'],
      units: S => S.cellUnits,
      scratch: [],
      partial: 1,
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('group', u * S.cellUnit, (u + 1) * S.cellUnit),
      run(c, u) {
        const { S, v } = c;
        const { values, group, centers } = v;
        const valuesAt = ownedAt(S, u, S.T, c.from.values);
        const groupAt = ownedAt(S, u, 1, c.from.group);
        const rows = unitEnd(S, u) - unitFirst(S, u);
        for (let i = 0; i < rows; i++) {
          if (group[groupAt + i] === NO_GROUP) continue;
          let nearest = 0;
          let least = Infinity;
          for (let g = 0; g < S.K; g++) {
            let far = 0;
            for (let tag = 0; tag < S.T; tag++) {
              const from = values[valuesAt + i * S.T + tag] - centers[g * S.T + tag];
              far += from * from;
            }
            if (far < least) {
              least = far;
              nearest = g;
            }
          }
          if (nearest !== group[groupAt + i]) {
            group[groupAt + i] = nearest;
            c.part[0]++;
          }
        }
      },
    },
    countSums: {
      folds: 'sums',
      owns: ['counts', 'group'],
      units: S => S.cellUnits,
      tiles: S => S.K,
      tile: sumsTile,
      scratch: [],
      sends: (S, b) => 2 * b.sums,
      run: (c, u, a, t) => foldGroups(c, u, t, 'counts'),
    },
    // Each tag's background, of the group with the least of it, and its cutoff: a tag a step.
    fit: {
      units: S => S.T,
      scratch: ['sorted'],
      sends: () => 0,
      writes: 'scattered',
      run(c, tag, a) {
        const { S, v } = c;
        const { sums, counts, group, sorted, cutoff, mean, size, background } = v;
        let low = -1;
        for (let g = 0; g < S.K; g++) {
          const cells = sums[S.T * S.K + g];
          if (sums[tag * S.K + g] > 0 && (low < 0 || sums[tag * S.K + g] / cells < sums[tag * S.K + low] / sums[S.T * S.K + low])) low = g;
        }
        background[tag] = low < 0 ? 0 : sums[S.T * S.K + low];
        cutoff[tag] = 0;
        mean[tag] = 0;
        size[tag] = NaN;
        if (low < 0) return;
        let cells = 0;
        for (let row = 0; row < S.n; row++) if (group[row] === low) sorted[cells++] = counts[row * S.T + tag];
        sortInPlace(sorted, 0, cells);
        mean[tag] = sums[tag * S.K + low] / cells;
        size[tag] = negativeBinomialSize(sorted, cells, mean[tag]);
        cutoff[tag] = negativeBinomialQuantile(a[0], mean[tag], size[tag]);
      },
    },
    // Pass rows to scope rows: each cell's call, and how far its highest tag is above its second. Answers the cells of each kind.
    call: {
      units: () => 1,
      scratch: ['codes'],
      partial: KINDS,
      sends: () => 0,
      writes: 'scattered',
      run(c) {
        const { S, v } = c;
        const { counts, scale, cutoff, scopeRow, label, pair, kind, margin, singles, pairs, codes } = v;
        singles.fill(0);
        pairs.fill(0);
        for (let row = 0; row < S.n; row++) {
          let positive = 0;
          let one = -1;
          let two = -1;
          let top = -1;
          let next = -1;
          for (let tag = 0; tag < S.T; tag++) {
            const count = counts[row * S.T + tag];
            if (count > cutoff[tag]) positive++;
            const value = count * scale[tag];
            if (value > top) {
              two = one;
              next = top;
              one = tag;
              top = value;
            } else if (value > next) {
              two = tag;
              next = value;
            }
          }
          const at = scopeRowOf(S, scopeRow, row);
          const both = Math.min(one, two) * S.T + Math.max(one, two);
          kind[at] = positive === 1 ? SINGLET : positive > 1 ? DOUBLET : NEGATIVE;
          pair[at] = positive === 1 ? one : S.T + both;
          margin[at] = log1p(top) - log1p(next);
          c.part[kind[at]]++;
          if (positive === 1) singles[one]++;
          else if (positive > 1) pairs[both]++;
        }
        // The codes of the tags and the pairs some cell has, in order; the kinds and the labels of those after them.
        let held = 0;
        for (let tag = 0; tag < S.T; tag++) codes[tag] = singles[tag] > 0 ? held++ : -1;
        const tags = held;
        for (let both = 0; both < S.T * S.T; both++) codes[S.T + both] = pairs[both] > 0 ? held++ : -1;
        const doublets = c.part[DOUBLET] > 0 ? 1 : 0;
        for (let at = 0; at < S.n; at++) {
          const code = codes[pair[at]];
          const is = kind[at];
          pair[at] = is === NEGATIVE ? held : code;
          label[at] = is === SINGLET ? code : is === DOUBLET ? tags : tags + doublets;
          kind[at] = is === SINGLET ? 0 : (tags > 0 ? 1 : 0) + (is === DOUBLET ? 0 : doublets);
        }
      },
    },
  },

  *plan(S, { quantile }) {
    const kinds = ENTRY_COUNTERS.map(() => 0);
    for (let j = 0; j < S.blocks; j++) {
      const read = yield ['place', j];
      for (let i = 0; i < kinds.length; i++) kinds[i] += read[i];
    }
    const [, nonFinite, negative, nonInteger] = kinds;
    const unreadable = notCounts(kinds, S.estimated === 1);
    const summaryOf = (cells, rounds, settled, [singlets, doublets, negatives]) => ({
      summary: { cells, empty: S.n - cells, singlets, doublets, negatives, rounds, settled: settled ? 1 : 0, nonFinite, negative, nonInteger, notCounts: unreadable },
    });
    if (unreadable > 0) return summaryOf(0, 0, false, [0, 0, 0]);
    yield ['logs'];
    const [cells] = yield ['scales'];
    if (cells === 0) throw new KernelRefusal('hashtags-no-counts', { cells: S.n });
    yield ['begin'];
    yield ['gather', 'gap'];
    const [from] = yield ['gapFrom'];
    yield ['unmarked', from];
    let rounds = 0;
    let changed = 0;
    do {
      yield ['round', ++rounds];
      yield ['valueSums'];
      yield ['center'];
      [changed] = yield ['assign'];
    } while (changed > 0 && rounds < S.rounds);
    yield ['countSums'];
    yield ['gather', 'counts'];
    yield ['gather', 'group'];
    yield ['fit', quantile];
    const called = yield ['call'];
    return summaryOf(cells, rounds, changed === 0, called);
  },

  work(S, params, done) {
    const calls = done === undefined ? S.rounds : done.rounds;
    /** What the rounds count, `each` a round's. */
    const inRounds = each => (done === undefined
      ? { count: S.rounds * each, atMost: /** @type {const} */ (true), expected: Math.min(S.rounds, ROUNDS_USUAL) * each, calls }
      : { count: calls * each, calls });
    return [
      { phase: 'place', count: S.entries, calls: S.blocks },
      { phase: 'logs', count: S.n * S.K, calls: 1 },
      { phase: 'scales', count: S.T, calls: 1 },
      { phase: 'begin', count: S.n * S.T, calls: 1 },
      { exchange: 'gather', buffer: 'gap', count: 1 },
      { phase: 'gapFrom', count: S.n, calls: 1 },
      { phase: 'unmarked', count: S.n, calls: 1 },
      { phase: 'valueSums', ...inRounds(S.n * S.K) },
      { phase: 'center', ...inRounds(S.K * S.T) },
      { phase: 'assign', ...inRounds(S.n * S.K * S.T) },
      { phase: 'countSums', count: S.n * S.K, calls: 1 },
      { exchange: 'gather', buffer: 'counts', count: 1 },
      { exchange: 'gather', buffer: 'group', count: 1 },
      { phase: 'fit', count: S.n * S.T, calls: 1 },
      { phase: 'call', count: S.n * S.T, calls: 1 },
    ];
  },
  rates: {
    shared: { place: 50, logs: 120, scales: 25000, begin: 90, gapFrom: 125, unmarked: 45, valueSums: 18, center: 600, assign: 2.8, countSums: 18, fit: 20, call: 16 },
    handed: { place: 180, logs: 140, scales: 450000, begin: 115, gapFrom: 130, unmarked: 60, valueSums: 16, center: 14000, assign: 3.4, countSums: 18, fit: 117, call: 17 },
  },
  examples: [
    {
      name: 'three tags beside two other genes, a shuffled scope of some cells, a cell without a count, by cells',
      params: { tags: 3, quantile: 0.99, rounds: 50 },
      inputs: rng => {
        const matrix = taggedCounts(rng, { rows: 210, genes: 5, tagged: [0, 2, 3], dropRows: [9] });
        const scope = Int32Array.from({ length: 210 }, (_, row) => (row * 11) % 210).filter(row => row % 7 !== 3);
        return { X: streamOfMatrix(matrix, { scope, slotEntries: 180, unitEntries: 40 }), tagOf: Int32Array.of(0, -1, 1, 2, -1), scopeRow: passOrderOf(scope).scopeRow };
      },
    },
    {
      name: 'four tags of which one has no count, by genes, the groups stopped at a round',
      params: { tags: 4, quantile: 0.9, rounds: 1 },
      inputs: rng => ({
        X: streamOfMatrix(taggedCounts(rng, { rows: 300, genes: 4, tagged: [0, 1, 2], silent: 3 }), { orientation: BY_GENES, slotEntries: 200, unitEntries: 50 }),
        tagOf: Int32Array.of(3, 2, 1, 0), scopeRow: new Uint32Array(0),
      }),
    },
    {
      name: 'values that are not counts end it',
      params: { tags: 2, quantile: 0.99, rounds: 50 },
      inputs: rng => ({
        X: streamOfMatrix(exampleCounts(rng, { rows: 40, genes: 2, density: 0.8, values: { 5: 0.5, 9: -2 } }), { slotEntries: 60, unitEntries: 10 }),
        tagOf: Int32Array.of(0, 1), scopeRow: new Uint32Array(0),
      }),
    },
  ],
});

/**
 * Counts of cells that each carry one of the tags at the genes `tagged`, a
 * tenth of them two, over a background of every tag; the other genes hold a
 * few counts, and `silent` none. The rows `dropRows` have no count.
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {{rows: number, genes: number, tagged: number[], silent?: number, dropRows?: number[]}} of
 */
export function taggedCounts(rng, { rows, genes, tagged, silent = -1, dropRows = [] }) {
  const indptr = [0];
  const indices = [];
  const data = [];
  for (let row = 0; row < rows; row++) {
    const one = rng.below(tagged.length);
    const two = rng.unit() < 0.1 ? rng.below(tagged.length) : one;
    for (let gene = 0; gene < genes; gene++) {
      const tag = tagged.indexOf(gene);
      const count = tag >= 0 && (tag === one || tag === two) ? 60 + rng.below(90) : rng.below(6);
      if (count === 0 || gene === silent || dropRows.includes(row)) continue;
      indices.push(gene);
      data.push(count);
    }
    indptr.push(indices.length);
  }
  return inMemoryMatrix({ format: 'csr', shape: [rows, genes], indptr, indices, data });
}

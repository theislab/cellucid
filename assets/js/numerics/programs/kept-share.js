/**
 * @fileoverview The share of each cell's nearest cells in a space that a
 * layout keeps among its nearest: how much of the neighbourhoods a 2-D or
 * 3-D picture of a latent space holds (Kobak & Berens 2019's "kNN
 * preservation"), for each cell and over them all. What t-SNE answers
 * beside its picture and what layout quality shows on the cells, so a
 * person and an agent can read how faithful a layout is.
 *
 * **The two lists.** A cell's nearest in the space, `H`, are the `k`
 * entries of its row of a graph of distances (`indptr`, `indices`, `data`,
 * `graph-input.js`) with the smallest distance, a tie to the smaller cell,
 * the cell itself, an entry whose distance is not a number and a cell with
 * no place in the layout left out: fewer where the row holds fewer. Its
 * nearest in the layout, `L`, are the cells named by the first `|H|` places
 * of its row of `near` (a layout's lists, nearest first, −1 for none:
 * `layout-neighbors.js`'s), so the two lists are of one size. A cell counts
 * where it is placed (its row of `positions` is finite) and both lists hold
 * one.
 *
 * **The share** of a cell is the cells of `L` that are in `H`, over the
 * cells of `L`. With `split`, `near` holds `3k` places a row, and two more
 * numbers tell a share's losses apart:
 * - **torn**: the cells of `H` not even among the first `3|H|` places of
 *   its row, over `|H|`: a neighbourhood the layout pulled apart;
 * - **crushed**: the cells of `L` more than two steps away in the graph (in
 *   no row of the cell and of the cells its row names), over `|L|`: cells
 *   the layout brought in from elsewhere.
 *
 * Inputs: the graph, `near` (i32, `n` rows of `k`, or `3k` with `split`)
 * and `positions` (f32, `n` rows of `dim`). Outputs: `share`, and with
 * `split` `torn` and `crushed` (f32, a cell each, NaN where it does not
 * count; empty without `split`). Summary: `cells` (the cells counted),
 * `kept` and `listed` (the cells of the layout lists that are in the
 * space's, and of the layout lists), whose quotient is the share over all
 * cells; with `split` `held` (the cells of the space's lists), `torn` and
 * `crushed` (their counts of cells). Every sum is of whole numbers and every
 * value a cell's own, so the bytes are the same on any gang and over either
 * transport.
 *
 * @module numerics/programs/kept-share
 */

import { formatCountOf } from '../../utils/format-units.js';
import { defineProgram } from '../program.js';
import { exampleGraph, graphBuffers, graphShapeOf } from './graph-input.js';
import { exampleLatent } from './neighbor-exact.js';

/** Rows one unit counts: a cut of the data, not of the workers. */
const ROWS_A_UNIT = 4096;

/** The places of a row of `near` with `split`, as many times `k`: torn counts a neighbour missing from these. */
export const TORN_REACH = 3;

/** The places a row of `near` holds. */
const keptListed = ({ k, split }) => (split ? TORN_REACH * k : k);

/** @returns {never} */
function refuse(words) {
  throw new RangeError(`Program 'kept-share': ${words}`);
}

/** The first row of unit `u`, and past its last. */
const unitFirst = u => u * ROWS_A_UNIT;
const unitEnd = (S, u) => Math.min(S.n, (u + 1) * ROWS_A_UNIT);

/** Whether entry `e` of a row of the graph is a step to another cell: not the cell `i` itself, its distance a number. */
const stepAt = (indices, data, e, i) => indices[e] !== i && data[e] === data[e];

export const KEPT_SHARE = defineProgram({
  id: 'kept-share',
  wasm: false,

  shape(params, lengths) {
    const { k, dim, split } = params;
    if (!Number.isSafeInteger(k) || k < 1) refuse(`k is ${String(k)}, not a whole number of 1 or more.`);
    if (dim !== 2 && dim !== 3) refuse(`a layout has 2 or 3 dimensions, not ${String(dim)}.`);
    if (typeof split !== 'boolean') refuse(`split is ${String(split)}, not true or false.`);
    const { n, entriesMost } = graphShapeOf('kept-share', lengths);
    const listed = keptListed({ k, split });
    if (lengths.near !== n * listed) refuse(`the layout's lists hold ${formatCountOf(lengths.near ?? 0, 'entry', 'entries')}, not ${listed} for each of the graph's ${formatCountOf(n, 'cell')}.`);
    if (lengths.positions !== n * dim) refuse(`the layout holds ${formatCountOf(lengths.positions ?? 0, 'value')}, not ${dim} for each of the graph's ${formatCountOf(n, 'cell')}.`);
    return { n, entriesMost, k, dim, split: split ? 1 : 0, listed, units: Math.ceil(n / ROWS_A_UNIT) };
  },

  buffers: S => ({
    ...graphBuffers(S),
    near: { type: 'i32', length: S.n * S.listed, role: 'input', row: S.listed },
    positions: { type: 'f32', length: S.n * S.dim, role: 'input', row: S.dim },
    // Whether each cell is placed (1: every value of its row finite): a byte a cell, which a row's entries read where
    // they lie, near each other in the cache.
    placed: { type: 'u8', length: S.n, role: 'state' },
    share: { type: 'f32', length: S.n, role: 'output' },
    torn: { type: 'f32', length: S.split * S.n, role: 'output' },
    crushed: { type: 'f32', length: S.split * S.n, role: 'output' },
    // A row's nearest in the space so far, nearest first: their cells and distances.
    nearestCell: { type: 'i32', length: S.k, role: 'scratch' },
    nearestDistance: { type: 'f32', length: S.k, role: 'scratch' },
    // The cells within two steps of the cell being counted, marked with its row plus one: a mark of another cell's is
    // never its own, so nothing is cleared between cells.
    within: { type: 'i32', length: S.split * S.n, role: 'scratch' },
  }),

  phases: {
    // A range of rows: whether each is placed.
    place: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.placed,
      writes: (S, a, u, P, into) => into.write('placed', unitFirst(u), unitEnd(S, u)),
      run(c, u) {
        const { positions, placed } = c.v;
        const { dim } = c.S;
        for (let i = unitFirst(u), end = unitEnd(c.S, u); i < end; i++) {
          let finite = 1;
          for (let t = 0; t < dim; t++) if (!Number.isFinite(positions[i * dim + t])) finite = 0;
          placed[i] = finite;
        }
      },
    },

    // A range of rows: each cell's share (torn, crushed); the cells counted, the cells kept, listed, held, torn, crushed.
    count: {
      units: S => S.units,
      scratch: ['nearestCell', 'nearestDistance', 'within'],
      sends: (S, b) => b.share + b.torn + b.crushed,
      writes(S, a, u, P, into) {
        into.write('share', unitFirst(u), unitEnd(S, u));
        if (S.split === 0) return;
        into.write('torn', unitFirst(u), unitEnd(S, u));
        into.write('crushed', unitFirst(u), unitEnd(S, u));
      },
      partial: 6,
      run(c, u) {
        const { indptr, indices, data, near, placed, share, torn, crushed, nearestCell, nearestDistance, within } = c.v;
        const { k, listed, split } = c.S;
        const { part } = c;
        for (let i = unitFirst(u), end = unitEnd(c.S, u); i < end; i++) {
          share[i] = NaN;
          if (split === 1) {
            torn[i] = NaN;
            crushed[i] = NaN;
          }
          if (placed[i] === 0) continue;
          // The k nearest of the row by distance, a tie to the smaller cell: an insertion into a list kept sorted.
          let held = 0;
          for (let e = indptr[i]; e < indptr[i + 1]; e++) {
            const j = indices[e];
            const d = data[e];
            if (!stepAt(indices, data, e, i) || placed[j] === 0) continue;
            if (held === k && (d > nearestDistance[k - 1] || (d === nearestDistance[k - 1] && j > nearestCell[k - 1]))) continue;
            let at = held < k ? held++ : k - 1;
            while (at > 0 && (nearestDistance[at - 1] > d || (nearestDistance[at - 1] === d && nearestCell[at - 1] > j))) {
              nearestDistance[at] = nearestDistance[at - 1];
              nearestCell[at] = nearestCell[at - 1];
              at--;
            }
            nearestDistance[at] = d;
            nearestCell[at] = j;
          }
          // The layout's list of as many places, and of the cells of the space's how many it holds.
          let laid = 0;
          let kept = 0;
          for (let at = i * listed, to = i * listed + held; at < to; at++) {
            const j = near[at];
            if (j < 0) continue;
            laid++;
            for (let s = 0; s < held; s++) {
              if (nearestCell[s] === j) {
                kept++;
                break;
              }
            }
          }
          if (laid === 0) continue;
          share[i] = Math.fround(kept / laid);
          part[0]++;
          part[1] += kept;
          part[2] += laid;
          if (split === 0) continue;
          // Torn: the space's cells not among the first 3|H| places.
          let lost = 0;
          for (let s = 0; s < held; s++) {
            let found = false;
            for (let at = i * listed, to = i * listed + TORN_REACH * held; at < to; at++) {
              if (near[at] === nearestCell[s]) {
                found = true;
                break;
              }
            }
            if (!found) lost++;
          }
          // Crushed: the layout's cells more than two steps away, after marking the cells within two.
          const mark = i + 1;
          for (let e = indptr[i]; e < indptr[i + 1]; e++) {
            if (!stepAt(indices, data, e, i)) continue;
            const m = indices[e];
            within[m] = mark;
            for (let f = indptr[m]; f < indptr[m + 1]; f++) if (stepAt(indices, data, f, m)) within[indices[f]] = mark;
          }
          let far = 0;
          for (let at = i * listed, to = i * listed + held; at < to; at++) {
            const j = near[at];
            if (j >= 0 && within[j] !== mark) far++;
          }
          torn[i] = Math.fround(lost / held);
          crushed[i] = Math.fround(far / laid);
          part[3] += held;
          part[4] += lost;
          part[5] += far;
        }
      },
    },
  },

  *plan(S) {
    if (S.units === 0) return { summary: summaryOf(S, [0, 0, 0, 0, 0, 0]) };
    yield ['place'];
    return { summary: summaryOf(S, yield ['count']) };
  },

  // The count reads the graph's entries and the lists' places; with split, two steps of the graph from each cell, its
  // entries times a row's on average.
  work: S => [
    { phase: 'place', count: S.n, calls: S.units === 0 ? 0 : 1 },
    { phase: 'count', count: S.entriesMost + S.n * S.listed + (S.split === 1 && S.n > 0 ? (S.entriesMost * S.entriesMost) / S.n : 0), calls: S.units === 0 ? 0 : 1 },
  ],

  // One worker's nanoseconds for one cell placed, and for one entry of the graph or the lists counted, for a price
  // before this machine has run the program: what t-SNE's run at Suo took in the page (shared on 8 workers, handed over
  // on 2), the engine's parts a run and a call taken out (developer doc 40, t-SNE). The first run's own rates take
  // their place.
  rates: {
    shared: { place: 48, count: 8.7 },
    handed: { place: 66, count: 6.4 },
  },

  // What a run of the count takes for its code to come up to speed on a fresh gang: what Pancreas's and Suo's runs
  // took in the page beside their count (developer doc 40, t-SNE).
  warmup: { count: 8_000_000 },

  examples: [
    {
      name: 'a graph of distances whose rows hold more than k, layout lists with gaps, ties of distance',
      params: { k: 5, dim: 2, split: false },
      inputs: rng => exampleInputs(rng, { n: 9000, k: 5, listed: 5, dim: 2 }),
    },
    {
      name: 'rows of the layout that are not finite, cells with no entry, a three-dimensional layout',
      params: { k: 4, dim: 3, split: false },
      inputs: rng => {
        const made = exampleInputs(rng, { n: 300, k: 4, listed: 4, dim: 3, alone: 5 });
        made.positions[17 * 3 + 1] = NaN;
        made.positions[120 * 3] = Infinity;
        return made;
      },
    },
    {
      name: 'torn and crushed: lists of three times k, rows shorter than k, cells with no place',
      params: { k: 6, dim: 2, split: true },
      inputs: rng => {
        const made = exampleInputs(rng, { n: 6000, k: 6, listed: 18, dim: 2, alone: 3, degree: 4 });
        made.positions[40 * 2] = NaN;
        return made;
      },
    },
    {
      name: 'no cell',
      params: { k: 3, dim: 2, split: true },
      inputs: () => ({ indptr: new Int32Array(1), indices: new Int32Array(0), data: new Float32Array(0), near: new Int32Array(0), positions: new Float32Array(0) }),
    },
  ],
});

/** The summary from the count's sums (`count`'s partials, in order). */
function summaryOf(S, [cells, kept, listed, held, torn, crushed]) {
  return S.split === 1 ? { cells, kept, listed, held, torn, crushed } : { cells, kept, listed };
}

/**
 * An example's inputs: a graph of distances (the example graph's weights,
 * some of them equal, and a cell listing itself), a layout, and layout
 * lists of `listed` places each, some of them its graph's neighbours, a
 * few −1.
 */
function exampleInputs(rng, { n, k, listed, dim, alone = 0, degree = 3 * k }) {
  const graph = exampleGraph(rng, { n, groups: 6, degree, alone });
  const data = Float32Array.from(graph.data, (w, at) => (at % 7 === 0 ? 0.5 : w));
  if (n > alone && graph.indptr[1] > 0) graph.indices[0] = 0;
  const near = new Int32Array(n * listed);
  for (let i = 0; i < n; i++) {
    const row = graph.indptr[i + 1] - graph.indptr[i];
    for (let at = 0; at < listed; at++) {
      const pick = rng.below(4);
      near[i * listed + at] = pick === 0 ? -1 : pick === 1 && row > 0 ? graph.indices[graph.indptr[i] + rng.below(row)] : rng.below(n);
    }
  }
  return { indptr: graph.indptr, indices: graph.indices, data, near, positions: exampleLatent(rng, n, dim) };
}

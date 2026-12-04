/**
 * @fileoverview The share of each cell's nearest cells in a space that a
 * layout keeps among its nearest: how much of the neighbourhoods a 2-D or
 * 3-D picture of a latent space holds (Kobak & Berens 2019's "kNN
 * preservation"). What a layout method answers beside its picture, so a
 * person and an agent can read how faithful it is.
 *
 * Each cell's `k` nearest in the space are the `k` entries of its row of a
 * graph of distances (`indptr`, `indices`, `data`, `graph-input.js`) with
 * the smallest distance, a tie to the smaller cell, the cell itself and an
 * entry whose distance is not a number left out: a neighbors result's
 * `distances`, whose rows hold more than `k` (t-SNE's hold 3 × perplexity).
 * Its `k` nearest in the layout are `near` (`n` rows of `k`, −1 for none:
 * a neighbor search's lists of the layout's rows). A cell counts where it
 * is placed (its row of `positions` is finite) and both lists hold one;
 * of its space's nearest only the placed ones count, since no layout list
 * can hold another. Its kept neighbours are those of its space's nearest
 * that its layout list holds, out of the fewer of the two lists' lengths.
 *
 * Inputs: the graph, `near` (i32, n rows of `k`) and `positions` (f32, n
 * rows of `dim`). Output: none. Summary: `cells` (the cells counted),
 * `kept` and `listed` (the neighbours kept, and the most that could be),
 * whose quotient is the share. Every sum is of whole numbers, so the bytes
 * are the same on any gang and over either transport.
 *
 * @module numerics/programs/kept-share
 */

import { formatCountOf } from '../../utils/format-units.js';
import { defineProgram } from '../program.js';
import { exampleGraph, graphBuffers, graphShapeOf } from './graph-input.js';
import { exampleLatent } from './neighbor-exact.js';

/** Rows one unit counts: a cut of the data, not of the workers. */
const ROWS_A_UNIT = 4096;

/** @returns {never} */
function refuse(words) {
  throw new RangeError(`Program 'kept-share': ${words}`);
}

/** The first row of unit `u`, and past its last. */
const unitFirst = u => u * ROWS_A_UNIT;
const unitEnd = (S, u) => Math.min(S.n, (u + 1) * ROWS_A_UNIT);

export const KEPT_SHARE = defineProgram({
  id: 'kept-share',
  wasm: false,

  shape(params, lengths) {
    const { k, dim } = params;
    if (!Number.isSafeInteger(k) || k < 1) refuse(`k is ${String(k)}, not a whole number of 1 or more.`);
    if (dim !== 2 && dim !== 3) refuse(`a layout has 2 or 3 dimensions, not ${String(dim)}.`);
    const { n, entriesMost } = graphShapeOf('kept-share', lengths);
    if (lengths.near !== n * k) refuse(`the layout's lists hold ${formatCountOf(lengths.near ?? 0, 'entry', 'entries')}, not ${k} for each of the graph's ${formatCountOf(n, 'cell')}.`);
    if (lengths.positions !== n * dim) refuse(`the layout holds ${formatCountOf(lengths.positions ?? 0, 'value')}, not ${dim} for each of the graph's ${formatCountOf(n, 'cell')}.`);
    return { n, entriesMost, k, dim, units: Math.ceil(n / ROWS_A_UNIT) };
  },

  buffers: S => ({
    ...graphBuffers(S),
    near: { type: 'i32', length: S.n * S.k, role: 'input', row: S.k },
    positions: { type: 'f32', length: S.n * S.dim, role: 'input', row: S.dim },
    // Whether each cell is placed (1: every value of its row finite): a byte a cell, which a row's entries read where
    // they lie, near each other in the cache.
    placed: { type: 'u8', length: S.n, role: 'state' },
    // A row's nearest in the space so far, nearest first: their cells and distances.
    nearestCell: { type: 'i32', length: S.k, role: 'scratch' },
    nearestDistance: { type: 'f32', length: S.k, role: 'scratch' },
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

    // A range of rows: the cells counted, the neighbours kept and the most that could be.
    count: {
      units: S => S.units,
      scratch: ['nearestCell', 'nearestDistance'],
      sends: () => 0,
      writes: () => {},
      partial: 3,
      run(c, u) {
        const { indptr, indices, data, near, placed, nearestCell, nearestDistance } = c.v;
        const { k } = c.S;
        const { part } = c;
        for (let i = unitFirst(u), end = unitEnd(c.S, u); i < end; i++) {
          if (placed[i] === 0) continue;
          let inLayout = 0;
          for (let at = i * k; at < (i + 1) * k; at++) if (near[at] >= 0) inLayout++;
          if (inLayout === 0) continue;
          // The k nearest of the row by distance, a tie to the smaller cell: an insertion into a list kept sorted.
          let held = 0;
          for (let e = indptr[i]; e < indptr[i + 1]; e++) {
            const j = indices[e];
            const d = data[e];
            if (j === i || !(d === d) || placed[j] === 0) continue;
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
          if (held === 0) continue;
          let kept = 0;
          for (let at = i * k; at < (i + 1) * k; at++) {
            const j = near[at];
            if (j < 0) continue;
            for (let s = 0; s < held; s++) {
              if (nearestCell[s] === j) {
                kept++;
                break;
              }
            }
          }
          part[0]++;
          part[1] += kept;
          part[2] += Math.min(held, inLayout);
        }
      },
    },
  },

  *plan(S) {
    if (S.units === 0) return { summary: { cells: 0, kept: 0, listed: 0 } };
    yield ['place'];
    const [cells, kept, listed] = yield ['count'];
    return { summary: { cells, kept, listed } };
  },

  work: S => [{ phase: 'place', count: S.n, calls: S.units === 0 ? 0 : 1 }, { phase: 'count', count: S.entriesMost + S.n * S.k, calls: S.units === 0 ? 0 : 1 }],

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
      params: { k: 5, dim: 2 },
      inputs: rng => exampleInputs(rng, { n: 9000, k: 5, dim: 2 }),
    },
    {
      name: 'rows of the layout that are not finite, cells with no entry, a three-dimensional layout',
      params: { k: 4, dim: 3 },
      inputs: rng => {
        const made = exampleInputs(rng, { n: 300, k: 4, dim: 3, alone: 5 });
        made.positions[17 * 3 + 1] = NaN;
        made.positions[120 * 3] = Infinity;
        return made;
      },
    },
    {
      name: 'no cell',
      params: { k: 3, dim: 2 },
      inputs: () => ({ indptr: new Int32Array(1), indices: new Int32Array(0), data: new Float32Array(0), near: new Int32Array(0), positions: new Float32Array(0) }),
    },
  ],
});

/**
 * An example's inputs: a graph of distances (the example graph's weights,
 * some of them equal, and a cell listing itself), a layout, and layout
 * lists of `k` cells each, some of them its graph's neighbours, a few −1.
 */
function exampleInputs(rng, { n, k, dim, alone = 0 }) {
  const graph = exampleGraph(rng, { n, groups: 6, degree: 3 * k, alone });
  const data = Float32Array.from(graph.data, (w, at) => (at % 7 === 0 ? 0.5 : w));
  if (n > alone && graph.indptr[1] > 0) graph.indices[0] = 0;
  const near = new Int32Array(n * k);
  for (let i = 0; i < n; i++) {
    const row = graph.indptr[i + 1] - graph.indptr[i];
    for (let at = 0; at < k; at++) {
      const pick = rng.below(4);
      near[i * k + at] = pick === 0 ? -1 : pick === 1 && row > 0 ? graph.indices[graph.indptr[i] + rng.below(row)] : rng.below(n);
    }
  }
  return { indptr: graph.indptr, indices: graph.indices, data, near, positions: exampleLatent(rng, n, dim) };
}

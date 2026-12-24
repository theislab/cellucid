/**
 * @fileoverview A graph with the weakest edges of its largest rows taken
 * out: each cell keeps its `trim` heaviest edges, and an edge stays only
 * where both its cells keep it. BBKNN's trimming (Polański et al. 2020,
 * "BBKNN: fast batch alignment of single cell transcriptomes"), which keeps
 * populations no batch shares from being joined by the edges a balanced
 * search has to give them.
 *
 * A cell of more than `trim` edges has a threshold, its `trim`-th largest
 * weight; a cell of `trim` edges or fewer has none. An edge stays where its
 * weight is at least the threshold of each of its two cells, so edges of one
 * weight stay or go together, a row can keep more than `trim` where weights
 * at its threshold are equal, and what is left is as symmetric as the graph
 * was. No weight changes.
 *
 * Inputs: the graph (`indptr`, `indices`, `data`: `graph-input.js`), read by
 * rows. Outputs: the graph left (`keptIndptr`, `keptIndices`, `keptData`), its columns
 * in the order they had. Summary: `cells`, `entries` (left) and `trimmed` (the
 * cells with a threshold).
 *
 * Three phases of `ROW_RANGES` units, each a range of rows: `threshold`
 * finds each row's, by a heap of the `trim` largest seen, `count` counts
 * the entries each range keeps, and `fill` writes them from where the counts
 * of the ranges before it end, which the plan hands it as the call's
 * arguments.
 *
 * @module numerics/programs/graph-trim
 */

import { ContractError } from '../../utils/errors.js';
import { defineProgram } from '../program.js';
import { exampleGraph, graphByRows, graphShapeOf } from './graph-input.js';
import { ROW_RANGES, boundsOf, countsThenSums, rangeFirst } from './neighbor-weights.js';

/** The rows of unit `u`, `[from, to)`: what each phase reads the graph's entries by. */
const rowsOf = (S, u) => [rangeFirst(S.n, ROW_RANGES, u), rangeFirst(S.n, ROW_RANGES, u + 1)];

/**
 * The `most`-th largest of `count` weights from `at` on (`count` at least
 * `most`): the smallest of a heap that holds the `most` largest seen.
 *
 * @param {Float32Array} data
 * @param {number} at
 * @param {number} count
 * @param {number} most
 * @param {Float32Array} heap - At least `most` long
 * @returns {number}
 */
function largestAt(data, at, count, most, heap) {
  for (let e = 0; e < most; e++) {
    // The heap grows: the new weight rises to its place, the smallest on top.
    const weight = data[at + e];
    let place = e;
    while (place > 0) {
      const up = (place - 1) >> 1;
      if (!(weight < heap[up])) break;
      heap[place] = heap[up];
      place = up;
    }
    heap[place] = weight;
  }
  for (let e = most; e < count; e++) {
    const weight = data[at + e];
    if (!(weight > heap[0])) continue;
    // The smallest leaves, and the new weight sinks from the top.
    let place = 0;
    for (;;) {
      let child = 2 * place + 1;
      if (child >= most) break;
      if (child + 1 < most && heap[child + 1] < heap[child]) child++;
      if (!(heap[child] < weight)) break;
      heap[place] = heap[child];
      place = child;
    }
    heap[place] = weight;
  }
  return heap[0];
}

export const GRAPH_TRIM = defineProgram({
  id: 'graph-trim',
  wasm: false,

  shape(params, lengths) {
    const { trim } = params;
    if (!Number.isSafeInteger(trim) || trim < 1) throw new ContractError('graph-trim-count', `Program 'graph-trim': trim is the edges a cell keeps, a whole number of 1 or more, not ${String(trim)}.`);
    const { n, entriesMost } = graphShapeOf('graph-trim', lengths);
    return { n, entriesMost, trim };
  },

  buffers: S => ({
    ...graphByRows(S),
    // Each cell's threshold: 0, under every weight, where it has none.
    threshold: { type: 'f32', length: S.n, role: 'state' },
    keptIndptr: { type: 'i32', length: S.n + 1, role: 'output' },
    keptIndices: { type: 'i32', length: S.entriesMost, role: 'output' },
    keptData: { type: 'f32', length: S.entriesMost, role: 'output' },
    // The largest weights of a row: only a row of more entries than `trim` is ranked, and no row has more than n.
    heap: { type: 'f32', length: Math.min(S.trim, S.n), role: 'scratch' },
  }),

  phases: {
    // Each row's threshold. Answers the rows that have one.
    threshold: {
      units: () => ROW_RANGES,
      rows: rowsOf,
      scratch: ['heap'],
      sends: (S, b) => b.threshold,
      writes: (S, a, u, P, into) => into.write('threshold', rangeFirst(S.n, ROW_RANGES, u), rangeFirst(S.n, ROW_RANGES, u + 1)),
      partial: 1,
      run(c, u) {
        const { n, trim } = c.S;
        const { indptr, data, threshold, heap } = c.v;
        const base = c.from.data;
        for (let i = rangeFirst(n, ROW_RANGES, u), to = rangeFirst(n, ROW_RANGES, u + 1); i < to; i++) {
          const count = indptr[i + 1] - indptr[i];
          if (count <= trim) {
            threshold[i] = 0;
            continue;
          }
          threshold[i] = largestAt(data, indptr[i] - base, count, trim, heap);
          c.part[0]++;
        }
      },
    },

    // The entries each range of rows keeps, and those it had.
    count: {
      units: () => ROW_RANGES,
      rows: rowsOf,
      scratch: [],
      sends: () => 0,
      // It writes nothing: it counts.
      writes: () => {},
      partial: 1,
      merged: ROW_RANGES,
      merge: countsThenSums(1),
      run(c, u) {
        const { n } = c.S;
        const { indptr, indices, data, threshold } = c.v;
        const base = c.from.indices;
        let kept = 0;
        for (let i = rangeFirst(n, ROW_RANGES, u), to = rangeFirst(n, ROW_RANGES, u + 1); i < to; i++) {
          const mine = threshold[i];
          for (let e = indptr[i] - base, end = indptr[i + 1] - base; e < end; e++) {
            if (data[e] >= mine && data[e] >= threshold[indices[e]]) kept++;
          }
        }
        c.part[0] = kept;
      },
    },

    // The entries kept, each range's from the call's argument of its unit.
    fill: {
      units: () => ROW_RANGES,
      rows: rowsOf,
      scratch: [],
      sends: (S, b) => b.keptIndptr + b.keptIndices + b.keptData,
      writes: (S, a, u, P, into) => {
        into.write('keptIndptr', rangeFirst(S.n, ROW_RANGES, u), rangeFirst(S.n, ROW_RANGES, u + 1) + (u === ROW_RANGES - 1 ? 1 : 0));
        into.write('keptIndices', a[u], a[u + 1]);
        into.write('keptData', a[u], a[u + 1]);
      },
      run(c, u, a) {
        const { n } = c.S;
        const { indptr, indices, data, threshold, keptIndptr, keptIndices, keptData } = c.v;
        const base = c.from.indices;
        let out = a[u];
        for (let i = rangeFirst(n, ROW_RANGES, u), to = rangeFirst(n, ROW_RANGES, u + 1); i < to; i++) {
          keptIndptr[i] = out;
          const mine = threshold[i];
          for (let e = indptr[i] - base, end = indptr[i + 1] - base; e < end; e++) {
            const weight = data[e];
            const j = indices[e];
            if (!(weight >= mine && weight >= threshold[j])) continue;
            keptIndices[out] = j;
            keptData[out++] = weight;
          }
        }
        if (u === ROW_RANGES - 1) keptIndptr[n] = out;
      },
    },
  },

  *plan(S) {
    const trimmed = (yield ['threshold'])[0];
    const bounds = boundsOf(yield ['count'], ROW_RANGES);
    yield ['fill', ...bounds];
    const entries = bounds[ROW_RANGES];
    return { summary: { cells: S.n, entries, trimmed }, lengths: { keptIndices: entries, keptData: entries } };
  },

  // Each in the graph's entries, and its rows.
  work: S => [
    { phase: 'threshold', count: S.entriesMost + S.n, calls: 1 },
    { phase: 'count', count: S.entriesMost + S.n, calls: 1 },
    { phase: 'fill', count: S.entriesMost + S.n, calls: 1 },
  ],

  rates: {
    shared: { threshold: 5.2, count: 3.9, fill: 7.4 },
    handed: { threshold: 6.5, count: 4.5, fill: 15.5 },
  },

  examples: [
    {
      name: 'rows over the count and under it, weights equal at a threshold, cells of no edge, room past the graph',
      params: { trim: 5 },
      inputs: rng => exampleGraph(rng, { n: 420, groups: 5, degree: 5, alone: 4, spare: 9 }),
    },
    {
      name: 'fewer cells than ranges of rows, one edge a cell',
      params: { trim: 1 },
      inputs: rng => exampleGraph(rng, { n: 60, groups: 3, degree: 4 }),
    },
    {
      name: 'no row over the count',
      params: { trim: 1000 },
      inputs: rng => exampleGraph(rng, { n: 90, groups: 2, degree: 3 }),
    },
    {
      name: 'no cell',
      params: { trim: 3 },
      inputs: () => ({ indptr: new Int32Array(1), indices: new Int32Array(0), data: new Float32Array(0) }),
    },
  ],
});

/**
 * @fileoverview A graph laid out in its locality order: its rows in the
 * order `graph-order.js` makes (`perm`, `inv`), each row's columns the
 * places of its neighbours in that order, its entries in the order the
 * graph holds them and its weights as stored. What a program over a graph
 * reads its rows in, so that a vertex's neighbours lie near it in memory:
 * the graph operator's products (`graph-eigen.js`) and the shortest paths'
 * searches (`shortest-paths.js`); developer doc 40, the trajectory's numerics, has what the order is
 * worth to the products.
 *
 * **A step of its own** (`ORDERED_GRAPH`), before every step that reads the
 * graph so: a chain whose next steps read the graph in the order alone lets
 * go of the graph as it was made when this step ends, where a program that
 * laid its own graph out would hold both as long as it runs (the eigen
 * solve beside its blocks, the shortest paths beside their rows of
 * distances). Inputs: the graph (`indptr`, `indices`, `data`:
 * `graph-input.js`), each vertex's weight to itself (`selfWeight`, one a
 * vertex or none: what the reader of a stored graph hands apart), and
 * graph-order's `perm` and `inv`. Outputs: `rowStart`, `column`, `weight`
 * (the last two 0 past the graph's entries) and `rowSelf` (each row's
 * vertex's weight to itself, or none). Summary: `entries`. A program that
 * reads the graph so takes `orderedGraphBuffers(S, 'input')`, linked to
 * them, and its shape from `orderedGraphShapeOf`.
 *
 * Two phases of `ROW_RANGES` units, each a range of rows of the order:
 * `offsets` counts each range's entries, which the plan is answered;
 * `permute` copies each range's rows from where the counts of the ranges
 * before it end, which the plan hands it as the call's arguments. So each
 * unit declares what it writes from its arguments, and every worker copies.
 *
 * @module numerics/programs/ordered-graph
 */

import { formatCountOf } from '../../utils/format-units.js';
import { defineProgram } from '../program.js';
import { exampleGraph, exampleOrder, graphBuffers, graphShapeOf } from './graph-input.js';

/**
 * Ranges of rows the graph is laid out by, a unit each, whatever its size:
 * a scheduling choice. Each range's entries are counted first, and where
 * they begin is the next call's arguments.
 */
const ROW_RANGES = 64;

/** The first row of range `u` of `ROW_RANGES` over `n` rows; range `u + 1`'s is past its last. */
const rangeFirst = (n, u) => Math.floor((u * n) / ROW_RANGES);

/**
 * The buffers of the graph in the locality order: row p is vertex
 * `perm[p]`'s, its entries `rowStart[p] … rowStart[p + 1]`, each its
 * neighbour's place (`column`) and its weight (`weight`).
 *
 * @param {{n: number, entriesMost: number}} S
 * @param {'input'|'output'} role - Made by this step (`ORDERED_GRAPH`), or read from it by another
 */
export const orderedGraphBuffers = (S, role) => ({
  rowStart: { type: 'i32', length: S.n + 1, role },
  // As outputs, held by rows: a step that reads them by rows has each worker hold its own rows' entries (`heldOf`).
  column: { type: 'i32', length: S.entriesMost, role, ...(role === 'output' ? { held: { entries: 'rowStart' } } : {}) },
  weight: { type: 'f32', length: S.entriesMost, role, ...(role === 'output' ? { held: { entries: 'rowStart' } } : {}) },
});

/**
 * What a run's shape takes from a graph laid out in the order, as a program
 * reads it from this step's outputs: its rows and the most entries it can
 * hold. Throws, naming the program, when the lengths are no such graph's.
 *
 * @param {string} id - The program's id
 * @param {Record<string, number>} lengths - Of `rowStart`, `column` and `weight`
 * @returns {{n: number, entriesMost: number}}
 */
export function orderedGraphShapeOf(id, lengths) {
  if (!(lengths.rowStart >= 1)) throw Object.assign(new RangeError(`Program '${id}': the graph in its order has ${formatCountOf(lengths.rowStart ?? 0, 'row start')}; a graph of n rows has n + 1.`), { code: 'ordered-graph-row-starts' });
  if (lengths.column !== lengths.weight) {
    throw Object.assign(new RangeError(`Program '${id}': the graph in its order holds ${formatCountOf(lengths.column ?? 0, 'column')} and ${formatCountOf(lengths.weight ?? 0, 'weight')}, not one of each an entry.`), { code: 'ordered-graph-columns' });
  }
  return { n: lengths.rowStart - 1, entriesMost: lengths.column };
}

/**
 * Copy rows `[from, to)` of the order, their entries from place `at` on,
 * into `column` and `weight` viewed from entry `base` (`UnitContext.from`:
 * held by rows, a worker holds its own rows' entries), and each row's
 * weight to itself where the graph has them (`self` 1).
 *
 * @param {Record<string, any>} v - The graph, its order and where its rows go, by the buffers' names
 * @param {number} from
 * @param {number} to
 * @param {number} at
 * @param {number} self
 * @param {number} [base]
 */
function copyRows({ indptr, indices, data, selfWeight, perm, inv, rowStart, column, weight, rowSelf }, from, to, at, self, base = 0) {
  if (from === 0) rowStart[0] = 0;
  for (let p = from; p < to; p++) {
    const vertex = perm[p];
    if (self === 1) rowSelf[p] = selfWeight[vertex];
    for (let e = indptr[vertex], end = indptr[vertex + 1]; e < end; e++) {
      column[at - base] = inv[indices[e]];
      weight[at - base] = data[e];
      at++;
    }
    rowStart[p + 1] = at;
  }
}

/** The two phases, by name. */
const ORDERED_GRAPH_PHASES = Object.freeze({
  // The entries of each range of rows in the locality order; answered each range's count.
  offsets: Object.freeze({
    units: () => ROW_RANGES,
    scratch: [],
    sends: () => 0,
    writes: () => {},
    partial: 1,
    merged: ROW_RANGES,
    run(c, u) {
      const { indptr, perm } = c.v;
      let entries = 0;
      for (let p = rangeFirst(c.S.n, u), to = rangeFirst(c.S.n, u + 1); p < to; p++) entries += indptr[perm[p] + 1] - indptr[perm[p]];
      c.part[0] = entries;
    },
    merge(parts, units, out) {
      for (let u = 0; u < units; u++) out[u] = parts[u];
    },
  }),

  // The graph in the locality order (`a[u]`: where range u's entries start).
  permute: Object.freeze({
    units: () => ROW_RANGES,
    rows: (S, u) => [rangeFirst(S.n, u), rangeFirst(S.n, u + 1)],
    scratch: [],
    sends: (S, b) => b.rowStart + b.column + b.weight + b.rowSelf,
    writes: (S, a, u, P, into) => {
      if (u === 0) into.write('rowStart', 0, 1);
      into.write('rowStart', rangeFirst(S.n, u) + 1, rangeFirst(S.n, u + 1) + 1);
      into.write('column', a[u], a[u + 1]);
      into.write('weight', a[u], a[u + 1]);
      if (S.self === 1) into.write('rowSelf', rangeFirst(S.n, u), rangeFirst(S.n, u + 1));
    },
    run(c, u, a) {
      copyRows(c.v, rangeFirst(c.S.n, u), rangeFirst(c.S.n, u + 1), a[u], c.S.self, c.from.column);
    },
  }),
});

/**
 * The plan's calls that lay the graph out: the counts, then the copy from
 * their running sums (read before the next call). Answers the entries.
 */
function* orderGraph() {
  const counts = yield ['offsets'];
  const bounds = [0];
  for (let u = 0; u < ROW_RANGES; u++) bounds.push(bounds[u] + counts[u]);
  yield ['permute', ...bounds];
  return bounds[ROW_RANGES];
}

/**
 * The work of laying the graph out, in rows and entries.
 *
 * @param {{n: number, entriesMost: number}} S
 */
const orderedGraphWork = S => [
  { phase: 'offsets', count: S.n + 1, calls: 1 },
  { phase: 'permute', count: S.entriesMost + S.n, calls: 1 },
];


/**
 * A graph and an order laid out in one go, for an example or a test of a
 * program that reads the graph so.
 *
 * @param {{indptr: Int32Array, indices: Int32Array, data: Float32Array}} graph
 * @param {{perm: Int32Array, inv: Int32Array}} order
 * @param {Float32Array} [selfWeight] - Each vertex's weight to itself, or none
 * @returns {{rowStart: Int32Array, column: Int32Array, weight: Float32Array, rowSelf: Float32Array}}
 */
export function laidOut(graph, order, selfWeight = new Float32Array(0)) {
  const n = graph.indptr.length - 1;
  const self = selfWeight.length === 0 ? 0 : 1;
  const out = { rowStart: new Int32Array(n + 1), column: new Int32Array(graph.indices.length), weight: new Float32Array(graph.indices.length), rowSelf: new Float32Array(self * n) };
  copyRows({ ...graph, ...order, selfWeight, ...out }, 0, n, 0, self);
  return out;
}

export const ORDERED_GRAPH = defineProgram({
  id: 'ordered-graph',
  wasm: false,

  shape(params, lengths) {
    const { n, entriesMost } = graphShapeOf('ordered-graph', lengths);
    if (lengths.perm !== n || lengths.inv !== n) {
      throw Object.assign(new RangeError(`Program 'ordered-graph': perm and inv hold ${formatCountOf(lengths.perm ?? 0, 'vertex', 'vertices')} and ${formatCountOf(lengths.inv ?? 0, 'vertex', 'vertices')}: the graph's order (graph-order), one a vertex (${n}).`), { code: 'ordered-graph-permutation' });
    }
    if (lengths.selfWeight !== 0 && lengths.selfWeight !== n) {
      throw Object.assign(new RangeError(`Program 'ordered-graph': selfWeight holds ${formatCountOf(lengths.selfWeight ?? 0, 'value')}: one a vertex (${n}), or none.`), { code: 'ordered-graph-self-weights' });
    }
    return { n, entriesMost, self: lengths.selfWeight === 0 ? 0 : 1 };
  },

  buffers: S => ({
    ...graphBuffers(S),
    selfWeight: { type: 'f32', length: S.self * S.n, role: 'input' },
    perm: { type: 'i32', length: S.n, role: 'input' },
    inv: { type: 'i32', length: S.n, role: 'input' },
    ...orderedGraphBuffers(S, 'output'),
    rowSelf: { type: 'f32', length: S.self * S.n, role: 'output' },
  }),

  phases: ORDERED_GRAPH_PHASES,

  *plan() {
    return { summary: { entries: yield* orderGraph() } };
  },

  work: orderedGraphWork,

  // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs, for
  // a price before this machine has run the program: what Suo's 30-neighbour graph measured in Chromium (developer
  // doc 40, the trajectory's numerics). The first run's own rates take their place.
  rates: {
    shared: { offsets: 20, permute: 6.5 },
    handed: { offsets: 51, permute: 18 },
  },

  examples: [
    {
      name: 'planted groups with vertices alone and entries past the graph, in a shuffled order',
      params: {},
      inputs: rng => {
        const n = 900;
        return { ...exampleGraph(rng, { n, groups: 5, degree: 5, alone: 12, spare: 9, weightMost: 4 }), selfWeight: new Float32Array(0), ...exampleOrder(rng, n) };
      },
    },
    {
      name: 'each vertex\'s weight to itself laid out with its row, some vertices alone',
      params: {},
      inputs: rng => {
        const n = 300;
        const selfWeight = Float32Array.from({ length: n }, (_, vertex) => (vertex % 7 === 0 ? 0.25 + vertex / n : 0));
        return { ...exampleGraph(rng, { n, groups: 3, degree: 4, alone: 6 }), selfWeight, ...exampleOrder(rng, n) };
      },
    },
    {
      name: 'fewer vertices than ranges of rows',
      params: {},
      inputs: rng => ({ ...exampleGraph(rng, { n: 20, groups: 2, degree: 3 }), selfWeight: new Float32Array(0), ...exampleOrder(rng, 20) }),
    },
    {
      name: 'no edge and no vertex',
      params: {},
      inputs: () => ({ indptr: new Int32Array(1), indices: new Int32Array(0), data: new Float32Array(0), selfWeight: new Float32Array(0), perm: new Int32Array(0), inv: new Int32Array(0) }),
    },
  ],
});

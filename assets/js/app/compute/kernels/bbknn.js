/**
 * @fileoverview The numbers of the method `bbknn`: the batch balanced
 * neighbor graph of a latent space (Polański et al. 2020), as the Python
 * package bbknn computes it: each cell's nearest cells in every batch, its
 * own among them, weighed as UMAP weighs a neighbor list, and each cell's
 * weakest edges past `trim` taken out.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:bbknn`): a change here makes every kept result of the method
 * again. Its words are in `../methods/bbknn.js`. What `resolve`, `chain`,
 * `elements` and `summary` answer is said in `./neighbors.js`.
 *
 * The chain: every cell against every batch (`set-search`, the batches as
 * its sets, which copies the latent's columns compared, so a latent made by
 * an earlier step of the run is read at its own width), the batches'
 * neighbours of a cell put in one list (`balanced-lists`), the weights of
 * the lists (`neighbor-weights`, as `neighbors` weighs its own), and the
 * trimming (`graph-trim`, left out where `trim` is 0).
 *
 * **Sized by the batch field's codes** (`sizedBy`): each batch is a run of
 * rows to the search, so the chain needs the cells of every batch, and their
 * order batch by batch, which are made on the page. A price laid out before
 * the codes are read takes batches of one size, as many as the field's
 * categories.
 *
 * @module app/compute/kernels/bbknn
 */

import { KernelRefusal } from '../../../numerics/refusal.js';
import { BALANCED_LISTS } from '../../../numerics/programs/balanced-lists.js';
import { GRAPH_TRIM } from '../../../numerics/programs/graph-trim.js';
import { exampleLatent } from '../../../numerics/programs/neighbor-exact.js';
import { NEIGHBOR_WEIGHTS } from '../../../numerics/programs/neighbor-weights.js';
import { SET_SEARCH, searchesWhole } from '../../../numerics/programs/set-search.js';
import { batchesIn, requireBatchOfEveryCell, requireBatchSizes, requireTwoBatches } from './batches.js';

/** The distance cells are compared by, and how the lists are weighed: the one choice of each this method has. */
const METRIC = 'euclidean';
const WEIGHTS = 'umap';

/** What `trim` is when none is asked for, by a cell's neighbors: bbknn's. */
const TRIM_A_NEIGHBOR = 10;

/** The most entries a graph's rows can point into: its row starts are 32-bit integers. */
const ENTRIES_MOST = 2 ** 31 - 1;

/** What sizing takes a cell before this page measured one: the codes counted, and the cells put in the batches' order. */
const SIZING_CELL_NS = 12;

/** The cells a step of the sizing places before the page draws. */
const SIZING_CELLS = 1 << 18;

/**
 * The batches' sizes a chain is laid out by, of all its cells: as sized, at their shares of the cells where a price lays
 * it out on another count; before that, as many as the field's categories, of one size.
 *
 * @param {{cells: number, labelings?: Record<string, {categories: number|null}>, sized?: Object|null}} shape
 * @returns {number[]}
 */
function sizesOf({ cells, labelings, sized }) {
  const shares = sized?.batches.map(batch => batch.cells) ?? new Array(Math.max(2, labelings?.batch?.categories ?? 2)).fill(1);
  const all = shares.reduce((sum, share) => sum + share, 0);
  // Each batch ends where its share of the cells does, so the sizes are whole and add up to them.
  let held = 0;
  let end = 0;
  return shares.map(share => {
    const from = end;
    held += share;
    end = Math.floor((held * cells) / all);
    return end - from;
  });
}

/** The edges a cell keeps at most, about: as asked, or ten for each of its neighbors. */
const trimOf = (params, neighbors) => params.trim ?? TRIM_A_NEIGHBOR * neighbors;

export const BBKNN_KERNEL = Object.freeze({
  programs: Object.freeze([SET_SEARCH, BALANCED_LISTS, NEIGHBOR_WEIGHTS, GRAPH_TRIM]),

  /**
   * @param {{batch_key: string|null, neighbors_within_batch: number, n_pcs: number|null, trim: number|null}} params -
   *   The method's options
   * @param {{cells: number, width: number}} shape - The cells of the scope, and the columns the latent stores
   * @returns {{params: Object, seed: null, columns: {rep?: [number, number]}}} Nothing is drawn, so no seed
   */
  resolve(params, shape) {
    const { batch_key, neighbors_within_batch, n_pcs = null, trim = null } = params;
    if (n_pcs !== null && n_pcs > shape.width) throw new KernelRefusal('too-few-columns', { columns: shape.width, asked: n_pcs });
    const dimensions = n_pcs ?? shape.width;
    return {
      params: { batch_key, neighbors_within_batch, trim, dimensions, metric: METRIC, method: WEIGHTS },
      seed: null,
      columns: dimensions < shape.width ? { rep: /** @type {[number, number]} */ ([0, dimensions]) } : {},
    };
  },

  /** Each batch with its cells, the cells batch by batch, and the batch each is of, by its place among the batches. */
  sizedBy: Object.freeze({
    roles: Object.freeze(['batch']),
    /**
     * @param {{cells: number}} shape
     * @param {{batch: Int32Array}} read - In the scope's order
     * @param {{batch: ReadonlyArray<string>}} names
     * @returns {Generator<undefined, {batches: ReadonlyArray<import('./batches.js').Batch>, without: number,
     *   order: Int32Array, batch: Int32Array}, void>}
     */
    *sizes({ cells }, { batch: codes }, { batch: names }) {
      const held = yield* batchesIn(codes, names);
      const placeOfCode = new Int32Array(names.length).fill(-1);
      const next = new Int32Array(held.batches.length);
      held.batches.forEach(({ code }, place) => {
        placeOfCode[code] = place;
        if (place > 0) next[place] = next[place - 1] + held.batches[place - 1].cells;
      });
      const order = new Int32Array(cells);
      const batch = new Int32Array(cells).fill(-1);
      for (let from = 0; from < cells; from += SIZING_CELLS) {
        const to = Math.min(cells, from + SIZING_CELLS);
        for (let cell = from; cell < to; cell++) {
          if (codes[cell] < 0) continue;
          const place = placeOfCode[codes[cell]];
          batch[cell] = place;
          order[next[place]++] = cell;
        }
        if (to < cells) yield;
      }
      return { ...held, order, batch };
    },
    /** One series: a field's codes read, counted and put in order. */
    measured: () => ({ series: 'batches', cellNs: SIZING_CELL_NS }),
  }),

  /**
   * @param {{params: Object}} resolved
   * @param {{cells: number, labelings?: Record<string, {categories: number|null}>, sized?: Object|null}} shape -
   *   `sized`: `sizedBy`'s
   * @param {{rep?: {width: number|null}}} [fed] - The latent space a step of the run makes, with its columns
   */
  chain({ params }, shape, fed = {}) {
    const { cells, sized = null } = shape;
    const { neighbors_within_batch: within, dimensions: d, batch_key: field } = params;
    if (sized !== null) {
      requireBatchOfEveryCell(field, sized);
      requireTwoBatches([{ field, held: sized }]);
      requireBatchSizes(field, sized, within);
    }
    const sizes = sizesOf(shape);
    const neighbors = within * sizes.length;
    // An edge is an entry of two rows, so a graph has at most twice the lists' entries.
    if (2 * cells * (neighbors - 1) > ENTRIES_MOST) throw new KernelRefusal('too-many-neighbors', { cells, batchCount: sizes.length, within });
    // The reader hands over the columns compared; a latent made in the run is read at its own width.
    const width = fed.rep === undefined ? d : fed.rep.width ?? d;
    const trim = trimOf(params, neighbors);
    const lists = output => ({ step: 0, output });
    const steps = [
      { program: SET_SEARCH, params: { d, width, k: within, sizes }, inputLengths: { latent: cells * width }, links: {} },
      { program: BALANCED_LISTS, params: { within, batches: sizes.length }, inputLengths: {}, links: { indices: lists('knnIndices'), distances: lists('knnDistances') } },
      {
        program: NEIGHBOR_WEIGHTS,
        params: { nNeighbors: neighbors, kernel: WEIGHTS },
        inputLengths: {},
        links: { knnIndices: { step: 1, output: 'knnIndices' }, knnDistances: { step: 1, output: 'knnDistances' } },
      },
      ...(trim === 0 ? [] : [{
        program: GRAPH_TRIM,
        params: { trim },
        inputLengths: {},
        links: { indptr: { step: 2, output: 'indptr' }, indices: { step: 2, output: 'indices' }, data: { step: 2, output: 'data' } },
      }]),
    ];
    return {
      steps,
      takes: { rep: { step: 0, parts: { values: 'latent' }, optional: {} } },
      given: [
        { step: 0, input: 'order', ofCells: sized?.order ?? null },
        { step: 1, input: 'batch', ofCells: sized?.batch ?? null },
      ],
      gives: {
        distances: { step: 2, parts: { indptr: 'distancesIndptr', indices: 'distancesIndices', data: 'distancesData' } },
        connectivities: trim === 0
          ? { step: 2, parts: { indptr: 'indptr', indices: 'indices', data: 'data' } }
          : { step: 3, parts: { indptr: 'keptIndptr', indices: 'keptIndices', data: 'keptData' } },
      },
    };
  },

  /**
   * @param {{resolved: {params: Object}, shape: {cells: number, sized: Object}, keys: Record<string, string>,
   *   inputs: {rep: {key: string}}, arrays: Record<string, Record<string, any>>}} made
   */
  elements({ resolved: { params: said }, shape, keys, inputs, arrays }) {
    const square = [shape.cells, shape.cells];
    const sizes = sizesOf(shape);
    const neighbors = said.neighbors_within_batch * sizes.length;
    // bbknn's record, which scanpy's UMAP and clustering read a graph by, and what made the graph beside it.
    const params = {
      n_neighbors: neighbors, method: WEIGHTS, metric: METRIC, n_pcs: said.dimensions, use_rep: inputs.rep.key,
      bbknn: {
        batch_key: said.batch_key, neighbors_within_batch: said.neighbors_within_batch, trim: trimOf(said, neighbors),
        computation: searchesWhole(sizes) ? 'exact' : 'partitions',
      },
    };
    return {
      distances: { sparse: { format: 'csr', shape: square, ...arrays.distances } },
      connectivities: { sparse: { format: 'csr', shape: square, ...arrays.connectivities } },
      neighbors: { value: { connectivities_key: keys.connectivities, distances_key: keys.distances, params } },
    };
  },

  /**
   * @param {{resolved: {params: Object}, shape: {nonFinite?: number, sized: Object}, summaries: Array<Record<string, number>>}} made -
   *   `shape.nonFinite`: cells left out of the scope before the search for a latent row that is not finite
   */
  summary({ resolved, shape, summaries }) {
    const batches = shape.sized.batches.length;
    const trimmed = trimOf(resolved.params, resolved.params.neighbors_within_batch * batches) !== 0;
    const [search, , graph, kept = graph] = summaries.slice(trimmed ? -4 : -3);
    return {
      cells: search.cells,
      batches,
      neighbors: resolved.params.neighbors_within_batch * batches,
      // Each edge is an entry of two rows.
      edges: kept.entries / 2,
      edges_trimmed: (graph.entries - kept.entries) / 2,
      recall_mean: search.recallMean,
      recall_p01: search.recallP1,
      exact: search.recallSampled === 0,
      non_finite: (shape.nonFinite ?? 0) + search.nonFinite,
    };
  },

  examples: Object.freeze([
    {
      name: 'three batches of unequal size, a category held by no cell, trimmed',
      params: { batch_key: 'batch', trim: 12 },
      run: rng => exampleRun(rng, { cells: 600, width: 8, batches: 3 }),
    },
    {
      name: 'the first 5 of 8 columns, 5 neighbors a batch of two, no trimming',
      params: { batch_key: 'batch', neighbors_within_batch: 5, n_pcs: 5, trim: 0 },
      run: rng => exampleRun(rng, { cells: 300, width: 8, batches: 2 }),
    },
    {
      name: 'a batch large enough to be cut into partitions, the usual trimming',
      params: { batch_key: 'batch' },
      run: rng => exampleRun(rng, { cells: 7000, width: 4, batches: 2 }),
    },
  ]),
});

/** An example's shape and inputs: a latent, and batches drawn unevenly, the first the largest; sized as a plan sizes them. */
function exampleRun(rng, { cells, width, batches }) {
  const values = exampleLatent(rng, cells, width);
  const codes = Int32Array.from({ length: cells }, () => (rng.below(3) > 0 ? 0 : rng.below(batches)));
  const categories = Array.from({ length: batches + 1 }, (_, at) => `batch ${at}`);
  const shape = { cells, width, labelings: { batch: { key: 'batch', categories: categories.length } } };
  const sizes = BBKNN_KERNEL.sizedBy.sizes(shape, { batch: codes }, { batch: categories });
  let step;
  do step = sizes.next(); while (step.done !== true);
  return {
    shape: { ...shape, sized: step.value },
    inputs: { rep: { key: 'X_latent', parts: { values } }, batch: { key: 'batch', parts: { codes }, answers: { codes: { categories } } } },
  };
}

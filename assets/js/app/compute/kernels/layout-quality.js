/**
 * @fileoverview The numbers of the method `layout-quality`: how much of each
 * cell's neighbourhood a layout keeps (Kobak & Berens 2019's k-NN
 * preservation, per cell), with which parameters, and what the result
 * holds; and, with a second layout, how much more the first keeps.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:layout-quality`): a change here makes every kept result of the
 * method again. Its words are in `../methods/layout-quality.js`. What
 * `resolve`, `chain`, `elements` and `summary` answer is said in
 * `./neighbors.js`.
 *
 * The chain, for each layout read (`shape.embeddings`, by role: `embedding`,
 * and `compared` where a second is read; 2 or 3 columns each):
 *
 * - each cell's `k` nearest other cells in the layout, exactly
 *   (`layout-neighbors.js`, through the space tree), or `3k` with Split,
 *   whose first `k` are the same;
 * - each cell's share of its `k` nearest in the latent space (the `k`
 *   shortest entries of its row of the graph's distances, `shape.distances`)
 *   that are among its nearest in the layout, and with Split how many of
 *   them are not even among its `3k` nearest there (torn) and how many of
 *   its nearest there are more than two steps of the graph away (crushed)
 *   (`kept-share.js`).
 *
 * The latent space's nearest are read once, from the one graph, for every
 * layout: two layouts are judged against the same neighbours. Each layout's
 * shares are read into the page, where the comparison is the first's share
 * less the second's, a cell at a time (float32, as numpy subtracts two
 * float32 columns: the difference of two doubles that are float32 values
 * rounds once to float32). NaN where either has none.
 *
 * `k` is the neighbors counted less the cell itself (`n_neighbors − 1`, as
 * scanpy's neighbors count it); a row of the graph that holds fewer is
 * counted at what it holds. Every count is a whole number and every value a
 * cell's own: the same bytes on any gang and over either transport.
 *
 * @module app/compute/kernels/layout-quality
 */

import { KernelRefusal } from '../../../numerics/refusal.js';
import { shapeOf } from '../../../numerics/program.js';
import { KEPT_SHARE, TORN_REACH } from '../../../numerics/programs/kept-share.js';
import { LAYOUT_NEIGHBORS } from '../../../numerics/programs/layout-neighbors.js';
import { exampleLatent } from '../../../numerics/programs/neighbor-exact.js';

/** The layout an input of the plan read (`shape.embeddings[role]`), checked; null for none, where it may be none. */
function layoutOf(shape, role, { optional }) {
  const embedding = shape.embeddings?.[role] ?? null;
  if (embedding === null && optional) return null;
  if (embedding === null || typeof embedding.key !== 'string' || (embedding.dims !== 2 && embedding.dims !== 3)) {
    throw new TypeError(`Layout quality reads ${optional ? 'a second' : 'an'} embedding of 2 or 3 columns (${role}), and the plan names ${embedding === null ? 'none' : 'one of another shape'}.`);
  }
  return embedding;
}

/** The nearest cells compared, the cell itself not counted. */
const nearestOf = params => params.n_neighbors - 1;

/** The kept share's parameters at a recipe's, for a layout of `dim` dimensions. */
const keptOf = (params, dim) => ({ k: nearestOf(params), dim, split: params.split });

/** The layout's nearest a recipe searches: `k`, or `3k` with Split (torn reads that far). */
const searchedOf = (params, dim) => ({ k: params.split ? TORN_REACH * nearestOf(params) : nearestOf(params), dim });

/**
 * The layouts a recipe judges, in their order: the input that reads each,
 * its dimensions and the output roles of what is said of it.
 */
const layoutsOf = params => [
  { input: 'embedding', dim: params.dimensions, share: 'share', torn: 'torn', crushed: 'crushed' },
  ...(params.basis2 === false ? [] : [{ input: 'compared', dim: params.dimensions2, share: 'compared_share', torn: 'compared_torn', crushed: 'compared_crushed' }]),
];

export const LAYOUT_QUALITY_KERNEL = Object.freeze({
  programs: Object.freeze([LAYOUT_NEIGHBORS, KEPT_SHARE]),

  /**
   * @param {{n_neighbors: number, split: boolean}} params - The method's options
   * @param {{cells: number, embeddings: {embedding: {key: string, dims: number}, compared?: {key: string, dims: number}|null},
   *   distances: boolean}} shape - The layouts read, and whether the graph read holds the neighbors' distances
   * @returns {{params: Object, seed: null, columns: {}}}
   */
  resolve(params, shape) {
    const embedding = layoutOf(shape, 'embedding', { optional: false });
    const compared = layoutOf(shape, 'compared', { optional: true });
    if (typeof shape.distances !== 'boolean') throw new TypeError('Layout quality reads the distances of the graph, and the plan says nothing of them.');
    // A cell's nearest in the latent space are its graph's shortest distances: a graph of weights alone has none.
    if (!shape.distances) throw new KernelRefusal('no-distances');
    // A layout compared with itself differs nowhere, and its two columns would be one.
    if (compared !== null && compared.key === embedding.key) throw new KernelRefusal('same-layout', { basis: embedding.key });
    const said = {
      basis: embedding.key, dimensions: embedding.dims,
      ...(compared === null ? { basis2: false } : { basis2: compared.key, dimensions2: compared.dims }),
      n_neighbors: params.n_neighbors, split: params.split,
    };
    // Nothing draws: both lists are exact, so the seed is that of the neighbors made first alone, which their own
    // recipe records.
    const resolved = { params: said, seed: null, columns: {} };
    // The programs' own checks of their parameters and of a run of this size, before anything is read.
    const n = shape.cells;
    for (const { dim } of layoutsOf(said)) {
      shapeOf(LAYOUT_NEIGHBORS, searchedOf(said, dim), { positions: n * dim });
      shapeOf(KEPT_SHARE, keptOf(said, dim), { indptr: n + 1, indices: 0, data: 0, near: n * searchedOf(said, dim).k, positions: n * dim });
    }
    return resolved;
  },

  /**
   * Two steps a layout: its nearest, then its shares, which read the one graph.
   *
   * @param {{params: Object}} resolved
   * @param {{cells: number, entriesMost?: number|null}} shape - `entriesMost`: the most entries the graph's distances
   *   hold, where they are handed over
   */
  chain(resolved, shape) {
    const { params } = resolved;
    const n = shape.cells;
    const entries = shape.entriesMost ?? null;
    const layouts = layoutsOf(params);
    const share = at => 2 * at + 1;
    return {
      steps: layouts.flatMap(({ dim }, at) => [
        { program: LAYOUT_NEIGHBORS, params: searchedOf(params, dim), inputLengths: { positions: n * dim }, links: {} },
        {
          program: KEPT_SHARE,
          params: keptOf(params, dim),
          inputLengths: { indptr: n + 1, indices: entries, data: entries, positions: n * dim },
          links: { near: { step: 2 * at, output: 'near' } },
        },
      ]),
      takes: {
        ...Object.fromEntries(layouts.map(({ input }, at) => [input, [
          { step: 2 * at, parts: { values: 'positions' }, optional: {} },
          { step: share(at), parts: { values: 'positions' }, optional: {} },
        ]])),
        graph: layouts.map((_, at) => ({ step: share(at), parts: { indptr: 'indptr', indices: 'indices', data: 'data' }, optional: {} })),
      },
      gives: params.split
        ? Object.fromEntries(layouts.flatMap(({ torn, crushed }, at) => [[torn, { step: share(at), parts: { values: 'torn' } }], [crushed, { step: share(at), parts: { values: 'crushed' } }]]))
        : {},
      // Each layout's shares, into the page: its column, and the comparison made of the two.
      reads: Object.fromEntries(layouts.map(({ share: name }, at) => [name, { step: share(at), output: 'share' }])),
    };
  },

  /**
   * @param {{resolved: {params: Object}, arrays: Record<string, Record<string, any>>, read: Record<string, Float32Array>}} made
   */
  elements({ resolved, arrays, read }) {
    const numbers = values => ({ column: { kind: 'numbers', values } });
    const compared = resolved.params.basis2 !== false;
    const split = resolved.params.split;
    return {
      quality: numbers(read.share),
      ...(split ? { torn: numbers(arrays.torn.values), crushed: numbers(arrays.crushed.values) } : {}),
      ...(compared ? { compared_quality: numbers(read.compared_share), versus: numbers(differenceOf(read.share, read.compared_share)) } : {}),
      ...(compared && split ? { compared_torn: numbers(arrays.compared_torn.values), compared_crushed: numbers(arrays.compared_crushed.values) } : {}),
    };
  },

  /**
   * Each layout's numbers over every cell, the first's as one layout's are, the second's under `compared_`.
   *
   * @param {{resolved: {params: Object}, shape: {cells: number}, summaries: Array<Record<string, number>>}} made
   */
  summary({ resolved, shape, summaries }) {
    const { split } = resolved.params;
    const said = layoutsOf(resolved.params).map((layout, at) => {
      const [near, kept] = summaries.slice(2 * at, 2 * at + 2);
      return {
        cells: kept.cells,
        unplaced: shape.cells - near.placed,
        // Shares of no cell are said as 0, beside 0 cells counted (the summary's numbers are finite; a note says why).
        share: kept.listed > 0 ? kept.kept / kept.listed : 0,
        ...(split ? { torn: kept.held > 0 ? kept.torn / kept.held : 0, crushed: kept.listed > 0 ? kept.crushed / kept.listed : 0 } : {}),
      };
    });
    const [first, second] = said;
    return {
      ...first,
      ...(second === undefined ? {} : Object.fromEntries(Object.entries(second).map(([key, value]) => [`compared_${key}`, value]))),
    };
  },

  examples: Object.freeze([
    {
      name: 'a layout of 400 cells in 2 dimensions against their 9 nearest in a latent of 6 columns',
      params: { n_neighbors: 10 },
      run: rng => exampleRun(rng, { cells: 400, width: 6, k: 12, dims: [2] }),
    },
    {
      name: 'Split in 3 dimensions: rows of the graph shorter than k, positions that are not finite',
      params: { n_neighbors: 8, split: true },
      run: rng => {
        const made = exampleRun(rng, { cells: 300, width: 5, k: 5, dims: [3] });
        const positions = made.inputs.embedding.parts.values;
        positions[11 * 3 + 2] = NaN;
        positions[200 * 3] = Infinity;
        return made;
      },
    },
    {
      name: 'two layouts compared, 2 dimensions against 3, with Split: a cell placed in one alone',
      params: { n_neighbors: 9, split: true, basis2: 'X_umap_3d' },
      run: rng => {
        const made = exampleRun(rng, { cells: 350, width: 6, k: 10, dims: [2, 3] });
        made.inputs.compared.parts.values[17 * 3 + 1] = NaN;
        return made;
      },
    },
  ]),
});

/**
 * The first layout's share less the second's, a cell at a time: a float32
 * column as numpy's difference of two float32 columns (NaN where either is).
 *
 * @param {Float32Array} first
 * @param {Float32Array} second
 * @returns {Float32Array}
 */
function differenceOf(first, second) {
  const difference = new Float32Array(first.length);
  for (let cell = 0; cell < first.length; cell++) difference[cell] = first[cell] - second[cell];
  return difference;
}

/** The key an example's layout of `dims` dimensions is under. */
const exampleKey = dims => (dims === 2 ? 'X_umap' : 'X_umap_3d');

/**
 * A run on a latent of `cells` cells in four groups: each cell's `k`
 * nearest others by Euclidean distance (ties to the smaller cell) as a
 * neighbors result's distances hold them, and a layout of its first `dims`
 * columns moved a little, a cell in 40 moved far: one for each of `dims`,
 * the first the layout judged and a second the one it is compared with.
 *
 * @returns {{shape: Object, inputs: Record<string, {key: string, parts: Record<string, any>}>}}
 */
function exampleRun(rng, { cells, width, k, dims }) {
  const latent = exampleLatent(rng, cells, width);
  for (let i = 0; i < cells; i++) latent[i * width] += 3 * (i % 4);
  const indptr = new Int32Array(cells + 1);
  const indices = new Int32Array(cells * k);
  const data = new Float32Array(cells * k);
  const order = Array.from({ length: cells }, (_, j) => j);
  for (let i = 0; i < cells; i++) {
    const distance = order.map(j => {
      let sum = 0;
      for (let t = 0; t < width; t++) {
        const difference = latent[i * width + t] - latent[j * width + t];
        sum += difference * difference;
      }
      return Math.fround(Math.sqrt(sum));
    });
    order.filter(j => j !== i).sort((a, b) => distance[a] - distance[b] || a - b).slice(0, k).forEach((j, at) => {
      indices[i * k + at] = j;
      data[i * k + at] = distance[j];
    });
    indptr[i + 1] = (i + 1) * k;
  }
  const layoutOfDims = d => Float32Array.from({ length: cells * d }, (_, at) => {
    const cell = Math.floor(at / d);
    return latent[cell * width + (at % d)] + (cell % 40 === 7 ? 9 : 0.3) * (rng.unit() - 0.5);
  });
  const roles = ['embedding', 'compared'];
  const read = dims.map((d, at) => ({ role: roles[at], key: exampleKey(d), dims: d, values: layoutOfDims(d) }));
  return {
    shape: { cells, entriesMost: cells * k, distances: true, embeddings: Object.fromEntries(read.map(({ role, key, dims: d }) => [role, { key, dims: d }])) },
    inputs: {
      ...Object.fromEntries(read.map(({ role, key, values }) => [role, { key, parts: { values } }])),
      graph: { key: 'layout_quality_neighbors_distances', parts: { indptr, indices, data } },
    },
  };
}

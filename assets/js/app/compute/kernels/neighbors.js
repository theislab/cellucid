/**
 * @fileoverview The numbers of the method `neighbors`: which programs
 * compute the neighbor graph of a latent space, with which parameters, and
 * what the result holds.
 *
 * Everything that decides a value a result of this method keeps is here or
 * in the programs it imports, and nothing else is: this module and what it
 * imports are the method's code fingerprint (`scripts/kept-code-fingerprints.mjs`,
 * kind `compute:neighbors`), so a change here makes every kept result of the
 * method again. The method's words (labels, tips, the scanpy line) are in
 * `../methods/neighbors.js`, where changing them remakes nothing.
 *
 * - `resolve(params, shape)` answers every value the numbers depend on (a
 *   result's recipe holds them): the parameters asked for and the ones a
 *   rule derives from the latent's size (which search runs, its trees, the
 *   columns it searches and those a round joins:
 *   `numerics/programs/neighbor-search.js`).
 * - `chain(resolved, shape, fed)` answers the engine steps (the search,
 *   then the graph's weights from its lists), the engine inputs each of the
 *   method's inputs fills (`takes`) and the engine outputs each of its
 *   outputs is read from (`gives`). A latent space an earlier step of the
 *   run makes (`fed`, PCA's scores) is read through a copy of the columns
 *   compared (`latent-columns`): the search permutes its latent's rows in
 *   place, which would leave a later reader of the made latent (a UMAP's
 *   start) nothing to link to, and `n_pcs` below the made width needs rows
 *   of its own width. A latent the reader hands over is read at those
 *   columns as it is.
 * - `elements(made)` answers what each output holds, as the computed store
 *   takes it (`data/kept/computed-format.js` `ElementSpec`, without the slot,
 *   key and role, which the method's `outputs` say).
 * - `summary(made)` answers the numbers a person and an agent read.
 *
 * @module app/compute/kernels/neighbors
 */

import { KernelRefusal } from '../../../numerics/refusal.js';
import { shapeOf } from '../../../numerics/program.js';
import { LATENT_COLUMNS } from '../../../numerics/programs/latent-columns.js';
import { NEIGHBOR_EXACT, exampleLatent } from '../../../numerics/programs/neighbor-exact.js';
import { EXACT_BELOW_CELLS, NEIGHBOR_SEARCH, neighborProgramFor, neighborSearchParams } from '../../../numerics/programs/neighbor-search.js';
import { NEIGHBOR_WEIGHTS } from '../../../numerics/programs/neighbor-weights.js';
import { RECALL_BAR } from '../../../numerics/facts/neighbor-search.js';

/** The distance cells are compared by, and how the lists are weighed: the one choice of each this method has. */
const METRIC = 'euclidean';
const WEIGHTS = 'umap';

/**
 * The search a recipe of `cells` cells records: whether it is exact (under
 * `EXACT_BELOW_CELLS`), and where it is not the parameters the rule gives
 * the approximate search (`neighborSearchParams`). Every kernel that
 * searches a latent space records its search so (`searchOf` reads it back).
 *
 * @param {{cells: number, dimensions: number, k: number}} shape - `k`: the other cells a list holds
 * @returns {{exact: boolean, trees?: number, columns_searched?: number, columns_joined?: number, leaf_size?: number, rounds?: number, delta?: number}}
 */
export function searchRecipe({ cells, dimensions, k }) {
  if (neighborProgramFor(cells) === NEIGHBOR_EXACT) return { exact: true };
  const rule = neighborSearchParams({ cells, dimensions, k });
  return { exact: false, trees: rule.trees, columns_searched: rule.kappa, columns_joined: rule.join, leaf_size: rule.leafSize, rounds: rule.rounds, delta: rule.delta };
}

/**
 * The search's program and its own parameters from a recipe's
 * (`searchRecipe`, beside the latent's `dimensions`).
 *
 * @param {Object} params - A resolved recipe's `params`
 * @param {number} k - The other cells a list holds
 * @param {number|null} seed
 */
export function searchOf(params, k, seed) {
  if (params.exact) return { program: NEIGHBOR_EXACT, params: { d: params.dimensions, k } };
  return {
    program: NEIGHBOR_SEARCH,
    params: {
      d: params.dimensions, k, kappa: params.columns_searched, join: params.columns_joined, trees: params.trees, leafSize: params.leaf_size,
      rounds: params.rounds, delta: params.delta, seed,
    },
  };
}

export const NEIGHBORS_KERNEL = Object.freeze({
  programs: Object.freeze([NEIGHBOR_SEARCH, NEIGHBOR_EXACT, NEIGHBOR_WEIGHTS, LATENT_COLUMNS]),

  /**
   * @param {{n_neighbors: number, n_pcs: number|null, random_state: number}} params - The method's options
   * @param {{cells: number, width: number}} shape - The cells of the scope, and the columns the latent stores
   * @returns {{params: Object, seed: number|null, columns: {rep?: [number, number]}}} `columns`: the columns of
   *   an input the result is computed on, where they are not all of them
   */
  resolve(params, shape) {
    const { n_neighbors, n_pcs = null, random_state } = params;
    if (n_pcs !== null && n_pcs > shape.width) throw new KernelRefusal('too-few-columns', { columns: shape.width, asked: n_pcs });
    const dimensions = n_pcs ?? shape.width;
    const columns = dimensions < shape.width ? { rep: /** @type {[number, number]} */ ([0, dimensions]) } : {};
    const search = searchRecipe({ cells: shape.cells, dimensions, k: n_neighbors - 1 });
    // An exact search draws nothing: its result is the same under every seed, and is one result.
    const resolved = {
      params: { n_neighbors, dimensions, metric: METRIC, method: WEIGHTS, ...search },
      seed: search.exact ? null : random_state,
      columns,
    };
    // The programs' own check of their parameters and of a run of this size, before anything is read.
    const { program, params: searched } = searchOf(resolved.params, n_neighbors - 1, resolved.seed);
    const listed = shape.cells * (n_neighbors - 1);
    shapeOf(program, searched, { latent: shape.cells * dimensions });
    shapeOf(NEIGHBOR_WEIGHTS, { nNeighbors: n_neighbors, kernel: WEIGHTS }, { knnIndices: listed, knnDistances: listed });
    return resolved;
  },

  /**
   * @param {{params: Object, seed: number|null}} resolved
   * @param {{cells: number, width: number}} shape
   * @param {{rep?: {width: number|null}}} [fed] - The latent space a step of the run makes, with its columns
   */
  chain(resolved, shape, fed = {}) {
    const search = searchOf(resolved.params, resolved.params.n_neighbors - 1, resolved.seed);
    const d = resolved.params.dimensions;
    const copied = fed.rep !== undefined;
    /** @type {Array<{program: Object, params: Object, inputLengths: Record<string, number>, links: Record<string, {step: number, output: string}>}>} */
    const steps = [];
    if (copied) {
      const width = fed.rep.width ?? shape.width;
      steps.push({ program: LATENT_COLUMNS, params: { width, columns: d }, inputLengths: { from: shape.cells * width }, links: {} });
    }
    const at = steps.length;
    steps.push(
      { program: search.program, params: search.params, inputLengths: copied ? {} : { latent: shape.cells * d }, links: copied ? { latent: { step: 0, output: 'latent' } } : {} },
      {
        program: NEIGHBOR_WEIGHTS,
        params: { nNeighbors: resolved.params.n_neighbors, kernel: WEIGHTS },
        inputLengths: {},
        links: { knnIndices: { step: at, output: 'knnIndices' }, knnDistances: { step: at, output: 'knnDistances' } },
      },
    );
    return {
      steps,
      takes: { rep: copied ? { step: 0, parts: { values: 'from' }, optional: {} } : { step: 0, parts: { values: 'latent' }, optional: {} } },
      gives: {
        distances: { step: at + 1, parts: { indptr: 'distancesIndptr', indices: 'distancesIndices', data: 'distancesData' } },
        connectivities: { step: at + 1, parts: { indptr: 'indptr', indices: 'indices', data: 'data' } },
      },
    };
  },

  /**
   * @param {{resolved: {params: Object, seed: number|null}, shape: {cells: number}, keys: Record<string, string>,
   *   inputs: {rep: {key: string, columns: [number, number]|null}}, arrays: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, shape, keys, inputs, arrays }) {
    const square = [shape.cells, shape.cells];
    // What scanpy reads of a neighbor graph: where its two matrices are, and how it was made.
    const params = { n_neighbors: resolved.params.n_neighbors, method: WEIGHTS, metric: METRIC, use_rep: inputs.rep.key };
    if (resolved.seed !== null) params.random_state = resolved.seed;
    if (inputs.rep.columns !== null) params.n_pcs = inputs.rep.columns[1];
    return {
      distances: { sparse: { format: 'csr', shape: square, ...arrays.distances } },
      connectivities: { sparse: { format: 'csr', shape: square, ...arrays.connectivities } },
      neighbors: { value: { connectivities_key: keys.connectivities, distances_key: keys.distances, params } },
    };
  },

  /**
   * @param {{resolved: {params: Object}, shape: {nonFinite?: number}, summaries: Array<Record<string, number>>}} made -
   *   `shape.nonFinite`: cells left out of the scope before the search for a latent row that is not finite
   */
  summary({ resolved, shape, summaries }) {
    const [search, graph] = summaries.slice(-2);
    return {
      cells: search.cells,
      // Each edge is an entry of two rows.
      edges: graph.entries / 2,
      recall_mean: search.recallMean,
      recall_p01: search.recallP1,
      under_bar: search.recallMean < RECALL_BAR.mean || search.recallP1 < RECALL_BAR.firstPercentile,
      exact: resolved.params.exact,
      non_finite: (shape.nonFinite ?? 0) + search.nonFinite,
    };
  },

  examples: Object.freeze([
    {
      name: 'a latent of 300 cells, searched exactly',
      params: {},
      run: rng => ({ shape: { cells: 300, width: 8 }, inputs: { rep: { key: 'X_latent', parts: { values: exampleLatent(rng, 300, 8) } } } }),
    },
    {
      name: 'the first 5 of 8 columns, 6 neighbors',
      params: { n_neighbors: 6, n_pcs: 5 },
      run: rng => ({ shape: { cells: 240, width: 8 }, inputs: { rep: { key: 'X_latent', parts: { values: exampleLatent(rng, 240, 8) } } } }),
    },
    {
      name: 'enough cells for the approximate search, its rule\'s parameters',
      params: { n_neighbors: 5, random_state: 3 },
      run: rng => ({ shape: { cells: EXACT_BELOW_CELLS, width: 3 }, inputs: { rep: { key: 'X_latent', parts: { values: exampleLatent(rng, EXACT_BELOW_CELLS, 3) } } } }),
    },
  ]),
});

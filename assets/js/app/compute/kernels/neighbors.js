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
 *   rule derives from the latent's size (which search runs, its trees and
 *   the columns it searches: `numerics/programs/neighbor-search.js`).
 * - `chain(resolved, shape)` answers the engine steps (the search, then the
 *   graph's weights from its lists), the engine inputs each of the method's
 *   inputs fills (`takes`) and the engine outputs each of its outputs is
 *   read from (`gives`).
 * - `elements(made)` answers what each output holds, as the computed store
 *   takes it (`data/kept/computed-format.js` `ElementSpec`, without the slot,
 *   key and role, which the method's `outputs` say).
 * - `summary(made)` answers the numbers a person and an agent read.
 *
 * @module app/compute/kernels/neighbors
 */

import { formatCountOf } from '../../../utils/format-units.js';
import { shapeOf } from '../../../numerics/program.js';
import { FUZZY_GRAPH } from '../../../numerics/programs/fuzzy-graph.js';
import { NEIGHBOR_EXACT } from '../../../numerics/programs/neighbor-exact.js';
import { NEIGHBOR_SEARCH, RECALL_BAR, neighborProgramFor, neighborSearchParams } from '../../../numerics/programs/neighbor-search.js';

/** The distance cells are compared by, and how the lists are weighed: the one choice of each this method has. */
const METRIC = 'euclidean';
const WEIGHTS = 'umap';

/**
 * The search's own parameters from a recipe's (`resolve`).
 *
 * @param {Object} params - A resolved recipe's `params`
 * @param {number|null} seed
 */
function searchOf(params, seed) {
  const k = params.n_neighbors - 1;
  if (params.exact) return { program: NEIGHBOR_EXACT, params: { d: params.dimensions, k } };
  return {
    program: NEIGHBOR_SEARCH,
    params: {
      d: params.dimensions, k, kappa: params.columns_searched, trees: params.trees, leafSize: params.leaf_size,
      rounds: params.rounds, delta: params.delta, seed,
    },
  };
}

export const NEIGHBORS_KERNEL = Object.freeze({
  programs: Object.freeze([NEIGHBOR_SEARCH, NEIGHBOR_EXACT, FUZZY_GRAPH]),

  /**
   * @param {{n_neighbors: number, n_pcs: number|null, random_state: number}} params - The method's options
   * @param {{cells: number, width: number}} shape - The cells of the scope, and the columns the latent stores
   * @returns {{params: Object, seed: number|null, columns: {rep?: [number, number]}}} `columns`: the columns of
   *   an input the result is computed on, where they are not all of them
   */
  resolve(params, shape) {
    const { n_neighbors, n_pcs = null, random_state } = params;
    if (n_pcs !== null && n_pcs > shape.width) {
      throw new RangeError(`The latent space has ${formatCountOf(shape.width, 'column')}, fewer than the first ${n_pcs} asked for.`);
    }
    const dimensions = n_pcs ?? shape.width;
    const exact = neighborProgramFor(shape.cells) === NEIGHBOR_EXACT;
    const columns = dimensions < shape.width ? { rep: /** @type {[number, number]} */ ([0, dimensions]) } : {};
    const said = { n_neighbors, dimensions, metric: METRIC, method: WEIGHTS, exact };
    // An exact search draws nothing: its result is the same under every seed, and is one result.
    const resolved = exact
      ? { params: said, seed: null, columns }
      : (() => {
        const rule = neighborSearchParams({ cells: shape.cells, dimensions, k: n_neighbors - 1 });
        return {
          params: { ...said, trees: rule.trees, columns_searched: rule.kappa, leaf_size: rule.leafSize, rounds: rule.rounds, delta: rule.delta },
          seed: random_state,
          columns,
        };
      })();
    // The programs' own check of their parameters and of a run of this size, before anything is read.
    const search = searchOf(resolved.params, resolved.seed);
    const listed = shape.cells * (n_neighbors - 1);
    shapeOf(search.program, search.params, { latent: shape.cells * dimensions });
    shapeOf(FUZZY_GRAPH, { nNeighbors: n_neighbors }, { knnIndices: listed, knnDistances: listed });
    return resolved;
  },

  /**
   * @param {{params: Object, seed: number|null}} resolved
   * @param {{cells: number}} shape
   */
  chain(resolved, shape) {
    const search = searchOf(resolved.params, resolved.seed);
    return {
      steps: [
        { program: search.program, params: search.params, inputLengths: { latent: shape.cells * resolved.params.dimensions }, links: {} },
        {
          program: FUZZY_GRAPH,
          params: { nNeighbors: resolved.params.n_neighbors },
          inputLengths: {},
          links: { knnIndices: { step: 0, output: 'knnIndices' }, knnDistances: { step: 0, output: 'knnDistances' } },
        },
      ],
      takes: { rep: { step: 0, parts: { values: 'latent' }, optional: {} } },
      gives: {
        distances: { step: 1, parts: { indptr: 'distancesIndptr', indices: 'distancesIndices', data: 'distancesData' } },
        connectivities: { step: 1, parts: { indptr: 'indptr', indices: 'indices', data: 'data' } },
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
    const [search, graph] = summaries;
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
});

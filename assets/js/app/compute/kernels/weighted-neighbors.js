/**
 * @fileoverview The numbers of the method `weighted-neighbors`: one neighbor
 * graph of the cells from two latent spaces, the genes' and the surface
 * proteins', each weighed cell by cell by how well it foretells the cell
 * (Hao et al. 2021; `numerics/programs/modality-weights.js`).
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:weighted-neighbors`): a change here makes every kept result of
 * the method again. Its words are in `../methods/weighted-neighbors.js`.
 * What `resolve`, `chain`, `elements` and `summary` answer is said in
 * `./neighbors.js`.
 *
 * - **The chain**: each cell's two rows brought to length 1
 *   (`unit-rows`), a search of each space for the cells the choice is made
 *   among, the weights and the neighbors of the two together, and the
 *   graph's weights as every neighbor graph's here (`neighbor-weights`,
 *   UMAP's). A space an earlier step of the run makes (PCA of the proteins)
 *   is read as it was made: the searches permute copies.
 * - **The recipe** holds what the two searches are run with, each number
 *   that can differ between the two under its space (`rna_trees`,
 *   `protein_trees`).
 * - **What it writes**: `obsp['wnn_distances']` and
 *   `obsp['wnn_connectivities']`, their record `uns['wnn']`, and
 *   `obs['RNA.weight']`, each cell's weight of the genes (float64; the
 *   proteins' is one less it), NaN for a cell with no place in either space.
 *
 * @module app/compute/kernels/weighted-neighbors
 */

import { KernelRefusal } from '../../../numerics/refusal.js';
import { shapeOf } from '../../../numerics/program.js';
import { MODALITY_WEIGHTS } from '../../../numerics/programs/modality-weights.js';
import { NEIGHBOR_EXACT, exampleLatent } from '../../../numerics/programs/neighbor-exact.js';
import { EXACT_BELOW_CELLS, NEIGHBOR_SEARCH } from '../../../numerics/programs/neighbor-search.js';
import { RECALL_BAR } from '../../../numerics/facts/neighbor-search.js';
import { NEIGHBOR_WEIGHTS } from '../../../numerics/programs/neighbor-weights.js';
import { UNIT_ROWS } from '../../../numerics/programs/unit-rows.js';
import { searchOf, searchRecipe } from './neighbors.js';
import { SPACES } from './facts/weighted-neighbors.js';

/** How the lists of the two together are weighed into a graph: as every neighbor graph here. */
const WEIGHTS = 'umap';
/** What the cells are compared by in each space. */
const METRIC = 'cosine';

/** The numbers of a search that follow the columns of its space: recorded for each. */
const OF_SPACE = Object.freeze(['trees', 'columns_searched', 'columns_joined']);

/** The two spaces' names in the programs, which know no modality. */
const PLACE_OF = Object.freeze({ rna: 'first', protein: 'second' });

/** The search of one space from a recipe's params (`searchOf`). */
const searchOfSpace = (params, space, seed) => searchOf({
  ...params, dimensions: params[`${space}_dimensions`], ...Object.fromEntries(OF_SPACE.map(key => [key, params[`${space}_${key}`]])),
}, params.candidates - 1, seed);

/** The program's params of the weights on a recipe. */
const weightsParams = params => ({ k: params.n_neighbors, range: params.candidates - 1, firstWidth: params.rna_dimensions, secondWidth: params.protein_dimensions });

export const WEIGHTED_NEIGHBORS_KERNEL = Object.freeze({
  programs: Object.freeze([UNIT_ROWS, NEIGHBOR_SEARCH, NEIGHBOR_EXACT, MODALITY_WEIGHTS, NEIGHBOR_WEIGHTS]),

  /**
   * @param {{n_neighbors: number, n_multineighbors: number, rna_pcs: number|null, protein_pcs: number|null, random_state: number}} params -
   *   The method's options
   * @param {{cells: number, latents: Record<string, {key: string, width: number}>}} shape - The cells of the scope, and
   *   by space the array read and the columns it stores
   * @returns {{params: Object, seed: number|null, columns: Record<string, [number, number]>}}
   */
  resolve(params, shape) {
    const { n_neighbors, n_multineighbors, random_state } = params;
    if (shape.latents.rna.key === shape.latents.protein.key) throw new KernelRefusal('same-space', { key: shape.latents.rna.key });
    if (n_multineighbors < n_neighbors) throw new KernelRefusal('too-few-candidates', { candidates: n_multineighbors, neighbors: n_neighbors });
    // No list holds more than every cell; a cell always has the neighbors asked for to look for.
    const candidates = Math.max(n_neighbors, Math.min(n_multineighbors, shape.cells));
    const said = { n_neighbors, candidates, metric: METRIC, method: WEIGHTS };
    /** @type {Record<string, [number, number]>} */
    const columns = {};
    for (const space of SPACES) {
      const { width } = shape.latents[space];
      const asked = params[`${space}_pcs`] ?? null;
      if (asked !== null && asked > width) throw new KernelRefusal('too-few-columns', { space, columns: width, asked });
      const dimensions = asked ?? width;
      if (dimensions < width) columns[space] = [0, dimensions];
      const { exact, leaf_size, rounds, delta, ...own } = searchRecipe({ cells: shape.cells, dimensions, k: candidates - 1 });
      said[`${space}_dimensions`] = dimensions;
      said.exact = exact;
      if (!exact) Object.assign(said, { leaf_size, rounds, delta }, Object.fromEntries(OF_SPACE.map(key => [`${space}_${key}`, own[key]])));
    }
    const resolved = { params: said, seed: said.exact ? null : random_state, columns };
    // The programs' own check of their parameters and of a run of this size, before anything is read.
    const n = shape.cells;
    for (const space of SPACES) {
      const search = searchOfSpace(said, space, resolved.seed);
      shapeOf(search.program, search.params, { latent: n * said[`${space}_dimensions`] });
    }
    shapeOf(MODALITY_WEIGHTS, weightsParams(said), {
      firstRows: n * said.rna_dimensions, secondRows: n * said.protein_dimensions, firstLists: n * (candidates - 1), secondLists: n * (candidates - 1),
    });
    shapeOf(NEIGHBOR_WEIGHTS, { nNeighbors: n_neighbors + 1, kernel: WEIGHTS }, { knnIndices: n * n_neighbors, knnDistances: n * n_neighbors });
    return resolved;
  },

  /**
   * @param {{params: Object, seed: number|null}} resolved
   * @param {{cells: number, latents: Record<string, {width: number}>}} shape
   * @param {Record<string, {width: number|null}>} [fed] - By space, what a step of the run makes, with its columns
   */
  chain({ params, seed }, shape, fed = {}) {
    const n = shape.cells;
    /** The columns of a row as it is handed over: of one the run makes, every one it was made with. */
    const widthOf = space => (fed[space] === undefined ? params[`${space}_dimensions`] : fed[space].width ?? shape.latents[space].width);
    const searches = SPACES.map(space => searchOfSpace(params, space, seed));
    const [UNIT, FIRST_SEARCH, SECOND_SEARCH, WEIGHED, GRAPH] = [0, 1, 2, 3, 4];
    return {
      steps: [
        {
          program: UNIT_ROWS,
          params: { firstWidth: widthOf('rna'), firstColumns: params.rna_dimensions, secondWidth: widthOf('protein'), secondColumns: params.protein_dimensions },
          inputLengths: { first: n * widthOf('rna'), second: n * widthOf('protein') }, links: {},
        },
        ...searches.map(({ program, params: searched }, at) => ({
          program, params: searched, inputLengths: {}, links: { latent: { step: UNIT, output: at === 0 ? 'firstUnit' : 'secondUnit' } },
        })),
        {
          program: MODALITY_WEIGHTS, params: weightsParams(params), inputLengths: {},
          links: {
            firstRows: { step: UNIT, output: 'firstRows' }, secondRows: { step: UNIT, output: 'secondRows' },
            firstLists: { step: FIRST_SEARCH, output: 'knnIndices' }, secondLists: { step: SECOND_SEARCH, output: 'knnIndices' },
          },
        },
        {
          // The lists hold n_neighbors others: the graph's count is of the cell too.
          program: NEIGHBOR_WEIGHTS, params: { nNeighbors: params.n_neighbors + 1, kernel: WEIGHTS }, inputLengths: {},
          links: { knnIndices: { step: WEIGHED, output: 'knnIndices' }, knnDistances: { step: WEIGHED, output: 'knnDistances' } },
        },
      ],
      takes: Object.fromEntries(SPACES.map(space => [space, { step: UNIT, parts: { values: PLACE_OF[space] }, optional: {} }])),
      gives: {
        distances: { step: GRAPH, parts: { indptr: 'distancesIndptr', indices: 'distancesIndices', data: 'distancesData' } },
        connectivities: { step: GRAPH, parts: { indptr: 'indptr', indices: 'indices', data: 'data' } },
        weight: { step: WEIGHED, parts: { values: 'weight' } },
      },
    };
  },

  /**
   * @param {{resolved: {params: Object, seed: number|null}, shape: {cells: number}, keys: Record<string, string>,
   *   inputs: Record<string, {key: string, columns: [number, number]|null}>, arrays: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, shape, keys, inputs, arrays }) {
    const square = [shape.cells, shape.cells];
    const { n_neighbors, candidates, rna_dimensions, protein_dimensions } = resolved.params;
    // scanpy reads one array by a record's `use_rep`, where a layout places the parts of a graph that no edge joins: the
    // genes' space, which a layout here starts from too. The proteins' has names of its own.
    const params = {
      n_neighbors, n_multineighbors: candidates, method: WEIGHTS, metric: METRIC, use_rep: inputs.rna.key, n_pcs: rna_dimensions,
      protein_rep: inputs.protein.key, protein_pcs: protein_dimensions, modality_weight: keys.weight,
    };
    if (resolved.seed !== null) params.random_state = resolved.seed;
    return {
      distances: { sparse: { format: 'csr', shape: square, ...arrays.distances } },
      connectivities: { sparse: { format: 'csr', shape: square, ...arrays.connectivities } },
      neighbors: { value: { connectivities_key: keys.connectivities, distances_key: keys.distances, params } },
      weight: { column: { kind: 'numbers', values: arrays.weight.values } },
    };
  },

  /**
   * @param {{resolved: {params: Object}, summaries: Array<Record<string, number>>}} made
   */
  summary({ resolved, summaries }) {
    const [unit, first, second, weighed, graph] = summaries;
    return {
      cells: weighed.cells,
      edges: graph.entries / 2,
      rna_leads: weighed.first_leads,
      protein_leads: weighed.second_leads,
      rna_weight_mean: weighed.first_mean,
      recall_rna: first.recallMean,
      recall_protein: second.recallMean,
      under_bar: [first, second].some(search => search.recallMean < RECALL_BAR.mean || search.recallP1 < RECALL_BAR.firstPercentile),
      exact: resolved.params.exact,
      left_out: unit.left_out,
    };
  },

  examples: Object.freeze([
    {
      name: 'two spaces of 300 cells, searched exactly, a cell without a value in one',
      params: { n_neighbors: 12, n_multineighbors: 40 },
      run: rng => exampleRun(rng, { cells: 300, widths: { rna: 8, protein: 5 }, missing: 1 }),
    },
    {
      name: 'the first columns of each, more candidates asked for than there are cells',
      params: { n_neighbors: 6, n_multineighbors: 200, rna_pcs: 5, protein_pcs: 3 },
      run: rng => exampleRun(rng, { cells: 120, widths: { rna: 7, protein: 4 } }),
    },
    {
      name: 'enough cells for the approximate searches',
      params: { n_neighbors: 5, n_multineighbors: 12, random_state: 3 },
      run: rng => exampleRun(rng, { cells: EXACT_BELOW_CELLS, widths: { rna: 3, protein: 2 } }),
    },
  ]),
});

/** An example's shape and inputs: two latent spaces of the same cells, `missing` of them without a protein value. */
function exampleRun(rng, { cells, widths, missing = 0 }) {
  const spaces = Object.fromEntries(SPACES.map(space => [space, exampleLatent(rng, cells, widths[space])]));
  for (let at = 0; at < missing; at++) spaces.protein[rng.below(cells) * widths.protein] = NaN;
  const keys = { rna: 'X_pca', protein: 'prot:X_pca' };
  return {
    shape: { cells, latents: Object.fromEntries(SPACES.map(space => [space, { key: keys[space], width: widths[space] }])) },
    inputs: Object.fromEntries(SPACES.map(space => [space, { key: keys[space], parts: { values: spaces[space] } }])),
  };
}

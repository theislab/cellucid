/**
 * @fileoverview The numbers of the method `palantir-diffmap`: Palantir's
 * diffusion maps of a latent space and their multiscale space
 * (`palantir.utils.run_diffusion_maps` and `determine_multiscale_space`),
 * by the programs that compute them, with which parameters, and what the
 * result holds.
 *
 * The chain: the neighbor search of the latent (`knn` neighbors, the cell
 * itself counted, as `neighbors` searches: `./neighbors.js` `searchRecipe`);
 * Palantir's adaptive kernel of the lists (`neighbor-weights`, `adaptive`:
 * each cell's scale its distance to its `⌊knn/3⌋`-th neighbor,
 * `exp(−d/σ)`, the kernel plus its transpose); the graph's locality order,
 * and the graph laid out in it (`ordered-graph`; the kernel graph as made is
 * let go then); the leading eigenpairs of the transitions `D⁻¹K` as their right
 * eigenvectors, each of unit length (`graph-eigen`, `symmetric`, `right`);
 * and the multiscale space of the diffusion components (`multiscale-space`).
 * The kernel graph is no element: what is written is the eigenvectors, the
 * eigenvalues and the multiscale space, under Palantir's keys.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:palantir-diffmap`). Its words are in `../methods/palantir-diffmap.js`.
 * What `resolve`, `chain`, `elements` and `summary` answer is said in
 * `./neighbors.js`.
 *
 * @module app/compute/kernels/palantir-diffmap
 */

import { shapeOf } from '../../../numerics/program.js';
import { GRAPH_EIGEN } from '../../../numerics/programs/graph-eigen.js';
import { GRAPH_ORDER } from '../../../numerics/programs/graph-order.js';
import { LATENT_COLUMNS } from '../../../numerics/programs/latent-columns.js';
import { MULTISCALE_SPACE } from '../../../numerics/programs/multiscale-space.js';
import { NEIGHBOR_EXACT, exampleLatent } from '../../../numerics/programs/neighbor-exact.js';
import { NEIGHBOR_SEARCH } from '../../../numerics/programs/neighbor-search.js';
import { NEIGHBOR_WEIGHTS } from '../../../numerics/programs/neighbor-weights.js';
import { ORDERED_GRAPH } from '../../../numerics/programs/ordered-graph.js';
import { DIFFUSION_EIGEN, SMALL_SEGMENT } from './eigen-recipe.js';
import { searchOf, searchRecipe } from './neighbors.js';
import { PALANTIR_METRIC, listedOf } from './palantir-knn.js';

/** The weights and the operator's vectors: Palantir's, the one choice of each. */
const KERNEL = 'adaptive';
const NORMALISE = 'symmetric';
const VECTORS = 'right';

/** The neighbor whose distance is a cell's scale, of `knn` (Palantir's `⌊knn/3⌋`). */
const scaleNeighborOf = knn => Math.floor(knn / 3);

/** The eigen program's own parameters from a recipe's. */
function eigenOf(params, seed) {
  return {
    normalise: params.normalise, vectors: params.vectors, k: params.n_components, block: params.block, degree: params.degree,
    rounds: params.eigen_rounds, seed, smallSegment: params.small_segment,
  };
}

/** The weights program's own parameters from a recipe's. */
const weightsOf = params => ({ nNeighbors: params.knn, kernel: params.kernel, scaleNeighbor: params.scale_neighbor });

export const PALANTIR_DIFFMAP_KERNEL = Object.freeze({
  programs: Object.freeze([NEIGHBOR_SEARCH, NEIGHBOR_EXACT, NEIGHBOR_WEIGHTS, LATENT_COLUMNS, GRAPH_ORDER, ORDERED_GRAPH, GRAPH_EIGEN, MULTISCALE_SPACE]),

  /**
   * @param {{n_components: number, knn: number, n_eigs: number|null, random_state: number}} params - The method's options
   * @param {{cells: number, width: number}} shape - The cells of the scope, and the columns the latent stores
   * @returns {{params: Object, seed: number, columns: {}}}
   */
  resolve(params, shape) {
    const { n_components, knn, n_eigs, random_state } = params;
    const search = searchRecipe({ cells: shape.cells, dimensions: shape.width, k: listedOf(params) });
    const { oversampling, degree, rounds } = DIFFUSION_EIGEN;
    const resolved = {
      params: {
        n_components, knn, n_eigs, dimensions: shape.width, metric: PALANTIR_METRIC, ...search,
        kernel: KERNEL, scale_neighbor: scaleNeighborOf(knn),
        normalise: NORMALISE, vectors: VECTORS, block: n_components + oversampling, degree, eigen_rounds: rounds, small_segment: SMALL_SEGMENT,
      },
      // The seed draws the eigen iteration's start, and the approximate search's trees where it runs.
      seed: random_state,
      columns: {},
    };
    // The programs' own check of their parameters and of a run of this size, before anything is read.
    const listed = shape.cells * listedOf(resolved.params);
    const { program, params: searched } = searchOf(resolved.params, listedOf(resolved.params), resolved.seed);
    shapeOf(program, searched, { latent: shape.cells * shape.width });
    shapeOf(NEIGHBOR_WEIGHTS, weightsOf(resolved.params), { knnIndices: listed, knnDistances: listed });
    shapeOf(GRAPH_EIGEN, eigenOf(resolved.params, resolved.seed), {
      rowStart: shape.cells + 1, column: 0, weight: 0, rowSelf: 0, perm: shape.cells, inv: shape.cells, label: shape.cells, segStart: shape.cells + 1,
    });
    shapeOf(MULTISCALE_SPACE, { nEigs: n_eigs }, { vectors: shape.cells * n_components, values: n_components, segmentOf: n_components });
    return resolved;
  },

  /**
   * @param {{params: Object, seed: number}} resolved
   * @param {{cells: number, width: number}} shape
   * @param {{rep?: {width: number|null}}} [fed] - The latent space a step of the run makes, with its columns: read
   *   through a copy (`latent-columns`), since the search permutes its latent in place
   */
  chain(resolved, shape, fed = {}) {
    const { params, seed } = resolved;
    const n = shape.cells;
    const d = params.dimensions;
    const search = searchOf(params, listedOf(params), seed);
    const copied = fed.rep !== undefined;
    /** @type {Array<{program: Object, params: Object, inputLengths: Record<string, number>, links: Record<string, {step: number, output: string}>}>} */
    const steps = [];
    if (copied) steps.push({ program: LATENT_COLUMNS, params: { width: fed.rep.width ?? shape.width, columns: d }, inputLengths: { from: n * (fed.rep.width ?? shape.width) }, links: {} });
    const at = steps.length;
    const weights = at + 1;
    const order = at + 2;
    const ordered = at + 3;
    const eigen = at + 4;
    steps.push(
      { program: search.program, params: search.params, inputLengths: copied ? {} : { latent: n * d }, links: copied ? { latent: { step: 0, output: 'latent' } } : {} },
      {
        program: NEIGHBOR_WEIGHTS,
        params: weightsOf(params),
        inputLengths: {},
        links: { knnIndices: { step: at, output: 'knnIndices' }, knnDistances: { step: at, output: 'knnDistances' } },
      },
      // The kernel graph holds no weight of a cell to itself.
      { program: GRAPH_ORDER, params: {}, inputLengths: { selfWeight: 0 }, links: { indptr: { step: weights, output: 'indptr' }, indices: { step: weights, output: 'indices' } } },
      {
        program: ORDERED_GRAPH,
        params: {},
        inputLengths: { selfWeight: 0 },
        links: {
          indptr: { step: weights, output: 'indptr' }, indices: { step: weights, output: 'indices' }, data: { step: weights, output: 'data' },
          perm: { step: order, output: 'perm' }, inv: { step: order, output: 'inv' },
        },
      },
      {
        program: GRAPH_EIGEN,
        params: eigenOf(params, seed),
        inputLengths: { rowSelf: 0 },
        links: {
          rowStart: { step: ordered, output: 'rowStart' }, column: { step: ordered, output: 'column' }, weight: { step: ordered, output: 'weight' },
          perm: { step: order, output: 'perm' }, inv: { step: order, output: 'inv' }, label: { step: order, output: 'label' }, segStart: { step: order, output: 'segStart' },
        },
      },
      {
        program: MULTISCALE_SPACE,
        params: { nEigs: params.n_eigs },
        inputLengths: {},
        links: { vectors: { step: eigen, output: 'vectors' }, values: { step: eigen, output: 'values' }, segmentOf: { step: eigen, output: 'segmentOf' } },
      },
    );
    return {
      steps,
      takes: { rep: copied ? { step: 0, parts: { values: 'from' }, optional: {} } : { step: at, parts: { values: 'latent' }, optional: {} } },
      gives: {
        components: { step: eigen, parts: { values: 'vectors' } },
        multiscaled: { step: eigen + 1, parts: { values: 'space' } },
      },
      reads: { evals: { step: eigen, output: 'values' } },
    };
  },

  /**
   * The columns of the eigenvectors, before they are made. The multiscale
   * space's are the eigengap's, known only once the eigenvalues are: a step
   * of the same run cannot read it before it is made.
   *
   * @param {{params: {n_components: number}}} resolved
   * @returns {{components: number}}
   */
  widths(resolved) {
    return { components: resolved.params.n_components };
  },

  /**
   * @param {{resolved: {params: Object}, shape: {cells: number}, arrays: Record<string, Record<string, any>>,
   *   summaries: Array<Record<string, number>>, read: {evals: Float64Array}}} made
   */
  elements({ resolved, shape, arrays, summaries, read }) {
    const k = resolved.params.n_components;
    const space = summaries[summaries.length - 1];
    return {
      components: { array: { values: arrays.components.values, shape: [shape.cells, k] } },
      multiscaled: { array: { values: arrays.multiscaled.values, shape: [shape.cells, space.columns] } },
      evals: { value: read.evals },
    };
  },

  /**
   * @param {{shape: {cells: number}, summaries: Array<Record<string, number>>, read: {evals: Float64Array}}} made
   */
  summary({ shape, summaries, read }) {
    const [search, , , , eigen, space] = summaries.slice(-6);
    const { evals } = read;
    // The first diffusion eigenvalue: the first below a connected part's own 1, of a map with none 0.
    let first = 0;
    for (let j = 0; j < evals.length; j++) {
      if (evals[j] < 1) {
        first = evals[j];
        break;
      }
    }
    return {
      cells: shape.cells - eigen.isolated,
      components: eigen.pairs,
      unmade: evals.length - eigen.pairs,
      multiscale_components: space.columns,
      eigenvalue_1: first,
      segments: eigen.segments,
      isolated: eigen.isolated,
      residual: eigen.residual,
      products: eigen.products,
      recall_mean: search.recallMean,
      recall_p01: search.recallP1,
      non_finite: search.nonFinite,
    };
  },

  examples: Object.freeze([
    {
      name: 'a latent of 400 cells in planted groups, searched exactly, the eigengap\'s columns',
      params: { n_components: 6, knn: 12 },
      run: rng => ({ shape: { cells: 400, width: 5 }, inputs: { rep: { key: 'X_latent', parts: { values: exampleLatent(rng, 400, 5) } } } }),
    },
    {
      name: 'one connected part, three columns given, another seed, a latent row that is not finite',
      params: { n_components: 5, knn: 9, n_eigs: 4, random_state: 3 },
      run: rng => {
        const values = Float32Array.from({ length: 250 * 4 }, () => rng.unit());
        values.fill(NaN, 17 * 4, 18 * 4);
        return { shape: { cells: 250, width: 4 }, inputs: { rep: { key: 'X_latent', parts: { values } } } };
      },
    },
  ]),
});

/**
 * @fileoverview The numbers of the method `umap`: the programs that lay a
 * neighbor graph out in 2 or 3 dimensions from one of three starts, with
 * which parameters, and what the result holds.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:umap`): a change here makes every kept result of the method
 * again. Its words are in `../methods/umap.js`. What `resolve`, `chain`,
 * `elements` and `summary` answer is said in `./neighbors.js`.
 *
 * The start (`init_pos`: `pca`, `spectral` or `paga`) is a chain of
 * programs said once for every layout (`./layout-start.js`), which ends in
 * the layout (`umap-layout.js`, which stretches whatever start it is handed
 * to [0, 10] and runs the epochs).
 *
 * @module app/compute/kernels/umap
 */

import { shapeOf } from '../../../numerics/program.js';
import { exampleGraph } from '../../../numerics/programs/graph-input.js';
import { exampleLatent } from '../../../numerics/programs/neighbor-exact.js';
import { UMAP_LAYOUT, umapCurve } from '../../../numerics/programs/umap-layout.js';
import {
  START_PROGRAMS, checkStart, examplePagaRun, exampleUnplaced, layoutChain, requireStart, startRecipe, startSummary,
} from './layout-start.js';

/** The layout program's own parameters from a recipe's (`resolve`). */
function layoutOf(params, seed) {
  return {
    dim: params.n_components, epochs: params.maxiter, a: params.a, b: params.b,
    alpha: params.alpha, gamma: params.gamma, negatives: params.negative_sample_rate, seed,
  };
}

export const UMAP_KERNEL = Object.freeze({
  programs: Object.freeze([...START_PROGRAMS, UMAP_LAYOUT]),

  /**
   * @param {{n_components: number, min_dist: number, spread: number, maxiter: number, alpha: number, gamma: number,
   *   negative_sample_rate: number, random_state: number, init_pos: string}} params - The method's options
   * @param {{cells: number, width?: number}} shape - The cells of the scope, and the columns of the latent a
   *   principal-component start is taken from, as it is handed over
   * @returns {{params: Object, seed: number, columns: {}}}
   */
  resolve(params, shape) {
    const { n_components, min_dist, spread, maxiter, alpha, gamma, negative_sample_rate, random_state, init_pos } = params;
    requireStart(init_pos, 'UMAP');
    const { a, b } = umapCurve(spread, min_dist);
    /** @type {Record<string, unknown>} */
    const said = { n_components, min_dist, spread, a, b, init_pos, maxiter, alpha, gamma, negative_sample_rate, ...startRecipe(init_pos, shape) };
    const resolved = { params: said, seed: random_state, columns: {} };
    // The programs' own checks of their parameters and of a run of this size, before anything is read.
    const n = shape.cells;
    shapeOf(UMAP_LAYOUT, layoutOf(said, random_state), { start: n * n_components, indptr: n + 1, indices: 0, data: 0 });
    checkStart(said, random_state, shape);
    return resolved;
  },

  /**
   * @param {{params: Object, seed: number}} resolved
   * @param {{cells: number, entriesMost?: number|null, result?: {abstractions?: Record<string, {groups: number, edges: number,
   *   dimensions: number|null}>}}} shape - `entriesMost`: the most entries the graph holds, where it is handed over (a graph
   *   an earlier step of the chain makes says its own); `result`: of a PAGA start, how large the record it reads is
   * @param {{rep?: {width: number|null}}} [fed] - The latent space a step of the run makes, with its columns: one
   *   made wider than the columns the start is taken from is read through a copy of those (`latent-columns`)
   */
  chain(resolved, shape, fed = {}) {
    const { params, seed } = resolved;
    const { steps, takes, layout } = layoutChain(params, seed, shape, fed, { program: UMAP_LAYOUT, params: layoutOf(params, seed) });
    return { steps, takes, gives: { embedding: { step: layout, parts: { values: 'positions' } } } };
  },

  /**
   * The columns of the layout, before it is made: what a later step of the
   * same run reads it with.
   *
   * @param {{params: {n_components: number}}} resolved
   * @returns {{embedding: number}}
   */
  widths(resolved) {
    return { embedding: resolved.params.n_components };
  },

  /**
   * @param {{resolved: {params: Object, seed: number}, shape: {cells: number}, arrays: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, shape, arrays }) {
    // What scanpy records of a UMAP: its curve, and its seed when that is not 0.
    const params = { a: resolved.params.a, b: resolved.params.b };
    if (resolved.seed !== 0) params.random_state = resolved.seed;
    return {
      embedding: { array: { values: arrays.embedding.values, shape: [shape.cells, resolved.params.n_components] } },
      umap: { value: { params } },
    };
  },

  /**
   * @param {{resolved: {params: Object}, summaries: Array<Record<string, number>>}} made
   */
  summary({ resolved, summaries }) {
    const { params } = resolved;
    const layout = summaries[summaries.length - 1];
    const answer = {
      cells: layout.placed,
      epochs: layout.epochs,
      dimensions: params.n_components,
      non_finite: layout.nonFinite,
    };
    return { ...answer, ...startSummary(params, summaries.slice(0, -1)) };
  },

  examples: Object.freeze([
    {
      name: 'a graph of 150 cells, the start from a latent of 6 columns, another seed',
      params: { maxiter: 40, random_state: 2 },
      run: rng => {
        const graph = exampleGraph(rng, { n: 150, groups: 3, degree: 5, alone: 2 });
        return {
          shape: { cells: 150, width: 6, entriesMost: graph.indices.length },
          inputs: { graph: { key: 'connectivities', parts: graph }, rep: { key: 'X_latent', parts: { values: exampleLatent(rng, 150, 6) } } },
        };
      },
    },
    {
      name: 'three dimensions of another curve',
      params: { n_components: 3, min_dist: 0.1, spread: 1.5, maxiter: 30 },
      run: rng => {
        const graph = exampleGraph(rng, { n: 90, groups: 4, degree: 6 });
        return {
          shape: { cells: 90, width: 4, entriesMost: graph.indices.length },
          inputs: { graph: { key: 'connectivities', parts: graph }, rep: { key: 'X_latent', parts: { values: exampleLatent(rng, 90, 4) } } },
        };
      },
    },
    {
      name: 'a spectral start of a graph of several parts and cells of no edge, each cell\'s weight to itself handed apart',
      params: { init_pos: 'spectral', maxiter: 30 },
      run: rng => {
        const graph = exampleGraph(rng, { n: 400, groups: 4, degree: 2, alone: 3 });
        const diagonal = Float32Array.from({ length: 400 }, (_, cell) => (cell % 13 === 0 ? 0.5 : 0));
        return {
          shape: { cells: 400, width: 5, entriesMost: graph.indices.length },
          inputs: { graph: { key: 'connectivities', parts: { ...graph, diagonal } }, rep: { key: 'X_latent', parts: { values: exampleLatent(rng, 400, 5) } } },
        };
      },
    },
    {
      name: 'latent rows that are not finite: those cells have no place and move no other',
      params: { n_components: 3, maxiter: 20, random_state: 3 },
      run: rng => exampleUnplaced(rng),
    },
    {
      name: 'latent rows that are not finite, a spectral start: placed by the graph where they are joined to it',
      params: { init_pos: 'spectral', maxiter: 20 },
      run: rng => exampleUnplaced(rng),
    },
    {
      name: 'a spectral start in three dimensions',
      params: { init_pos: 'spectral', n_components: 3, maxiter: 20, random_state: 5 },
      run: rng => {
        const graph = exampleGraph(rng, { n: 300, groups: 3, degree: 6 });
        return {
          shape: { cells: 300, width: 4, entriesMost: graph.indices.length },
          inputs: { graph: { key: 'connectivities', parts: { ...graph, diagonal: new Float32Array(300) } }, rep: { key: 'X_latent', parts: { values: exampleLatent(rng, 300, 4) } } },
        };
      },
    },
    {
      name: 'a PAGA start from the record\'s places, cells of no group',
      params: { init_pos: 'paga', maxiter: 30 },
      run: rng => examplePagaRun(rng, { cells: 240, groups: 5, dim: 2, places: true }),
    },
    {
      name: 'a PAGA start in three dimensions, the places laid out here',
      params: { init_pos: 'paga', n_components: 3, maxiter: 20, random_state: 1 },
      run: rng => examplePagaRun(rng, { cells: 200, groups: 6, dim: 2, places: true }),
    },
    {
      name: 'a PAGA start from a record never laid out',
      params: { init_pos: 'paga', maxiter: 20 },
      run: rng => examplePagaRun(rng, { cells: 160, groups: 4, dim: 2, places: false }),
    },
  ]),
});

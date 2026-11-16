/**
 * @fileoverview The numbers of the method `umap`: the program that lays a
 * neighbor graph out in 2 or 3 dimensions, with which parameters, and what
 * the result holds.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:umap`): a change here makes every kept result of the method
 * again. Its words are in `../methods/umap.js`. What `resolve`, `chain`,
 * `elements` and `summary` answer is said in `./neighbors.js`.
 *
 * @module app/compute/kernels/umap
 */

import { shapeOf } from '../../../numerics/program.js';
import { UMAP_LAYOUT, umapCurve } from '../../../numerics/programs/umap-layout.js';

/** Where a layout starts: the one choice this method has. */
const START = 'pca';

/** The layout program's own parameters from a recipe's (`resolve`). */
function layoutOf(params, seed) {
  return {
    d: params.dimensions, dim: params.n_components, epochs: params.maxiter, a: params.a, b: params.b,
    alpha: params.alpha, gamma: params.gamma, negatives: params.negative_sample_rate, seed,
  };
}

export const UMAP_KERNEL = Object.freeze({
  programs: Object.freeze([UMAP_LAYOUT]),

  /**
   * @param {{n_components: number, min_dist: number, spread: number, maxiter: number, alpha: number, gamma: number,
   *   negative_sample_rate: number, random_state: number}} params - The method's options
   * @param {{cells: number, width: number}} shape - The cells of the scope, and the columns of the latent the
   *   start is taken from, as it is handed over
   * @returns {{params: Object, seed: number, columns: {}}}
   */
  resolve(params, shape) {
    const { n_components, min_dist, spread, maxiter, alpha, gamma, negative_sample_rate, random_state } = params;
    const { a, b } = umapCurve(spread, min_dist);
    const resolved = {
      params: { n_components, min_dist, spread, a, b, init: START, maxiter, alpha, gamma, negative_sample_rate, dimensions: shape.width },
      seed: random_state,
      columns: {},
    };
    // The program's own check of its parameters (a curve it has no power for) and of a run of this size, before anything is read.
    shapeOf(UMAP_LAYOUT, layoutOf(resolved.params, resolved.seed), { latent: shape.cells * shape.width, indptr: shape.cells + 1, indices: 0, data: 0 });
    return resolved;
  },

  /**
   * @param {{params: Object, seed: number}} resolved
   * @param {{cells: number, entriesMost?: number|null}} shape - `entriesMost`: the most entries the graph holds,
   *   where it is handed over (a graph an earlier step of the chain makes says its own)
   */
  chain(resolved, shape) {
    const entries = shape.entriesMost ?? null;
    return {
      steps: [{
        program: UMAP_LAYOUT,
        params: layoutOf(resolved.params, resolved.seed),
        inputLengths: { latent: shape.cells * resolved.params.dimensions, indptr: shape.cells + 1, indices: entries, data: entries },
        links: {},
      }],
      takes: {
        rep: { step: 0, parts: { values: 'latent' }, optional: {} },
        graph: { step: 0, parts: { indptr: 'indptr', indices: 'indices', data: 'data' }, optional: {} },
      },
      gives: { embedding: { step: 0, parts: { values: 'positions' } } },
    };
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
    const [layout] = summaries;
    return {
      cells: layout.placed,
      epochs: layout.epochs,
      dimensions: resolved.params.n_components,
      non_finite: layout.nonFinite,
    };
  },
});

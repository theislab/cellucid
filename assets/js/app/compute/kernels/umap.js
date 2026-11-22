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
import { exampleGraph } from '../../../numerics/programs/graph-input.js';
import { LATENT_COLUMNS } from '../../../numerics/programs/latent-columns.js';
import { exampleLatent } from '../../../numerics/programs/neighbor-exact.js';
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
  programs: Object.freeze([UMAP_LAYOUT, LATENT_COLUMNS]),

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
   * @param {{rep?: {width: number|null}}} [fed] - The latent space a step of the run makes, with its columns: one
   *   made wider than the columns the layout starts from is read through a copy of those (`latent-columns`)
   */
  chain(resolved, shape, fed = {}) {
    const entries = shape.entriesMost ?? null;
    const d = resolved.params.dimensions;
    const width = fed.rep?.width ?? d;
    const copied = width !== d;
    /** @type {Array<{program: Object, params: Object, inputLengths: Record<string, number|null>, links: Record<string, {step: number, output: string}>}>} */
    const steps = copied ? [{ program: LATENT_COLUMNS, params: { width, columns: d }, inputLengths: { from: shape.cells * width }, links: {} }] : [];
    const at = steps.length;
    steps.push({
      program: UMAP_LAYOUT,
      params: layoutOf(resolved.params, resolved.seed),
      inputLengths: { ...(copied ? {} : { latent: shape.cells * d }), indptr: shape.cells + 1, indices: entries, data: entries },
      links: copied ? { latent: { step: 0, output: 'latent' } } : {},
    });
    return {
      steps,
      takes: {
        rep: copied ? { step: 0, parts: { values: 'from' }, optional: {} } : { step: at, parts: { values: 'latent' }, optional: {} },
        graph: { step: at, parts: { indptr: 'indptr', indices: 'indices', data: 'data' }, optional: {} },
      },
      gives: { embedding: { step: at, parts: { values: 'positions' } } },
    };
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
    const layout = summaries[summaries.length - 1];
    return {
      cells: layout.placed,
      epochs: layout.epochs,
      dimensions: resolved.params.n_components,
      non_finite: layout.nonFinite,
    };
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
  ]),
});

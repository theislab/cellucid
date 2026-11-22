/**
 * @fileoverview The numbers of the method `leiden`: the program that
 * clusters a neighbor graph, with which parameters, and what the result
 * holds.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:leiden`): a change here makes every kept result of the method
 * again. Its words are in `../methods/leiden.js`. What `resolve`, `chain`,
 * `elements` and `summary` answer is said in `./neighbors.js`.
 *
 * @module app/compute/kernels/leiden
 */

import { shapeOf } from '../../../numerics/program.js';
import { exampleGraph } from '../../../numerics/programs/graph-input.js';
import { LEIDEN } from '../../../numerics/programs/leiden.js';

/** What the clusters are the best of, and how freely a vertex joins a group in the refinement: the one choice of each this method has. */
const QUALITY = 'modularity';
const RANDOMNESS = 0.01;

/** The clustering program's own parameters from a recipe's (`resolve`). */
function clusteringOf(params, seed) {
  return { resolutions: [params.resolution], iterations: params.n_iterations, randomness: params.randomness, seed, subset: false };
}

export const LEIDEN_KERNEL = Object.freeze({
  programs: Object.freeze([LEIDEN]),

  /**
   * @param {{resolution: number, n_iterations: number, random_state: number}} params - The method's options
   * @param {{cells: number}} shape - The cells of the scope
   * @returns {{params: Object, seed: number, columns: {}}}
   */
  resolve(params, shape) {
    const { resolution, n_iterations, random_state } = params;
    const resolved = {
      params: { resolution, n_iterations, quality: QUALITY, randomness: RANDOMNESS, weighted: true },
      seed: random_state,
      columns: {},
    };
    // The program's own check of its parameters and of a run of this size, before anything is read.
    shapeOf(LEIDEN, clusteringOf(resolved.params, resolved.seed), { indptr: shape.cells + 1, indices: 0, data: 0, selfWeight: 0, subset: 0 });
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
        program: LEIDEN,
        params: clusteringOf(resolved.params, resolved.seed),
        // Each cell's weight to itself is handed over apart from its rows by whoever reads a stored graph.
        inputLengths: { indptr: shape.cells + 1, indices: entries, data: entries, selfWeight: shape.cells, subset: 0 },
        links: {},
      }],
      takes: { graph: { step: 0, parts: { indptr: 'indptr', indices: 'indices', data: 'data' }, optional: { diagonal: 'selfWeight' } } },
      gives: { labels: { step: 0, parts: { codes: 'labels' } } },
    };
  },

  /**
   * @param {{resolved: {params: Object, seed: number}, arrays: Record<string, Record<string, any>>,
   *   summaries: Array<Record<string, number>>}} made
   */
  elements({ resolved, arrays, summaries }) {
    // The program numbers the clusters 0, 1, … by falling size, and gives a cell in none the code -1,
    // which is a categorical's missing value.
    const categories = Array.from({ length: summaries[0].clusters0 }, (_, cluster) => String(cluster));
    return {
      labels: { column: { kind: 'categorical', codes: arrays.labels.codes, categories, ordered: false } },
      leiden: { value: { params: { resolution: resolved.params.resolution, random_state: resolved.seed, n_iterations: resolved.params.n_iterations } } },
    };
  },

  /**
   * @param {{summaries: Array<Record<string, number>>, about: {labels: {sizes: number[]}}}} made - `about`: what
   *   the store said of each element it took (a categorical's cells a category)
   */
  summary({ summaries, about }) {
    const [clustering] = summaries;
    const sizes = about.labels.sizes;
    return {
      cells: clustering.vertices - clustering.edgeless,
      clusters: clustering.clusters0,
      modularity: clustering.quality0,
      largest: sizes.length === 0 ? 0 : sizes[0],
      smallest: sizes.length === 0 ? 0 : sizes[sizes.length - 1],
      edgeless: clustering.edgeless,
    };
  },

  examples: Object.freeze([
    {
      name: 'a graph of 200 cells with cells of no edge, each cell\'s weight to itself handed apart',
      params: {},
      run: rng => {
        const graph = exampleGraph(rng, { n: 200, groups: 5, degree: 6, alone: 3 });
        const diagonal = Float32Array.from({ length: 200 }, (_, cell) => (cell % 9 === 0 ? 0.5 : 0));
        return { shape: { cells: 200, entriesMost: graph.indices.length }, inputs: { graph: { key: 'connectivities', parts: { ...graph, diagonal } } } };
      },
    },
    {
      name: 'a finer resolution, more iterations, another seed',
      params: { resolution: 1.7, n_iterations: 4, random_state: 5 },
      run: rng => {
        const graph = exampleGraph(rng, { n: 160, groups: 4, degree: 8 });
        return { shape: { cells: 160, entriesMost: graph.indices.length }, inputs: { graph: { key: 'connectivities', parts: { ...graph, diagonal: new Float32Array(160) } } } };
      },
    },
  ]),
});

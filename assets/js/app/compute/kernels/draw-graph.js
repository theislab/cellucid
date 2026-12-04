/**
 * @fileoverview The numbers of the method `draw-graph`: the programs that
 * lay a neighbor graph out by ForceAtlas2 in 2 or 3 dimensions from one of
 * three starts, with which parameters, and what the result holds.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:draw-graph`): a change here makes every kept result of the
 * method again. Its words are in `../methods/draw-graph.js`. What
 * `resolve`, `chain`, `elements` and `summary` answer is said in
 * `./neighbors.js`.
 *
 * - **The start** (`init_pos`: `pca`, `spectral` or `paga`) is the chain of
 *   programs every layout of a graph starts from (`./layout-start.js`). The
 *   layout runs from it as it is, in its own units (`forceatlas2.js` does
 *   not stretch it): the latent's principal components in the latent's
 *   units, as scanpy's layout starts from the coordinates it is handed.
 * - **The layout** is `forceatlas2.js` over the graph's connectivities,
 *   its forces scanpy's (`scaling_ratio`, `gravity`; the jitter tolerance
 *   and the Barnes–Hut tree's depth and leaves are recipe constants) with
 *   θ, the repulsion's accuracy, an option.
 * - **What it writes** is scanpy's: the positions as an embedding, and
 *   `uns['draw_graph']`'s record of the layout and the seed. The movement of
 *   every tenth iteration and the last is read into the summary
 *   (`movementIterations`), the diagnostic of whether the iterations were
 *   enough.
 *
 * @module app/compute/kernels/draw-graph
 */

import { shapeOf } from '../../../numerics/program.js';
import { TREE_LEAF_POINTS, TREE_LEVELS } from '../../../numerics/space-tree.js';
import { FORCEATLAS2 } from '../../../numerics/programs/forceatlas2.js';
import { exampleGraph } from '../../../numerics/programs/graph-input.js';
import { exampleLatent } from '../../../numerics/programs/neighbor-exact.js';
import {
  START_PROGRAMS, checkStart, examplePagaRun, exampleUnplaced, layoutChain, requireStart, startRecipe, startSummary,
} from './layout-start.js';

/** The layout scanpy's record names: ForceAtlas2 (`tl.draw_graph(layout='fa')`), the one this method lays out by. */
export const DRAW_GRAPH_LAYOUT = 'fa';

/**
 * The jitter tolerance (τ of the paper's Eq. 14), every recipe alike:
 * scanpy's `jitterTolerance`, which its call of ForceAtlas2 fixes.
 */
const JITTER_TOLERANCE = 1;

/**
 * Every how many iterations the summary keeps the layout's movement, and
 * the last: what its plot and an agent read of whether the iterations were
 * enough. The layout's movement falls smoothly, so fifty numbers at
 * scanpy's 500 iterations show what all 500 would, in a tenth of the answer.
 */
const MOVEMENT_EVERY = 10;

/**
 * The iterations whose movement the summary keeps: every `MOVEMENT_EVERY`,
 * and the last.
 *
 * @param {{maxiter: number}} params
 * @returns {number[]}
 */
export function movementIterations(params) {
  const at = [];
  for (let iteration = MOVEMENT_EVERY; iteration < params.maxiter; iteration += MOVEMENT_EVERY) at.push(iteration);
  at.push(params.maxiter);
  return at;
}

/** The layout program's own parameters from a recipe's (`resolve`). */
function layoutOf(params) {
  return {
    dim: params.n_components, iterations: params.maxiter, scaling: params.scaling_ratio, gravity: params.gravity,
    tolerance: params.tolerance, theta: params.theta, levels: params.tree_levels, leafPoints: params.tree_leaf_points,
  };
}

export const DRAW_GRAPH_KERNEL = Object.freeze({
  programs: Object.freeze([...START_PROGRAMS, FORCEATLAS2]),

  /**
   * @param {{n_components: number, init_pos: string, maxiter: number, scaling_ratio: number, gravity: number, theta: number,
   *   random_state: number}} params - The method's options
   * @param {{cells: number, width?: number}} shape - The cells of the scope, and the columns of the latent a
   *   principal-component start is taken from, as it is handed over
   * @returns {{params: Object, seed: number, columns: {}}}
   */
  resolve(params, shape) {
    const { n_components, init_pos, maxiter, scaling_ratio, gravity, theta, random_state } = params;
    requireStart(init_pos, 'ForceAtlas2 layout');
    /** @type {Record<string, unknown>} */
    const said = {
      n_components, init_pos, maxiter, scaling_ratio, gravity, theta,
      tolerance: JITTER_TOLERANCE, tree_levels: TREE_LEVELS[n_components], tree_leaf_points: TREE_LEAF_POINTS,
      ...startRecipe(init_pos, shape),
    };
    const resolved = { params: said, seed: random_state, columns: {} };
    // The programs' own checks of their parameters and of a run of this size, before anything is read.
    const n = shape.cells;
    shapeOf(FORCEATLAS2, layoutOf(said), { start: n * n_components, indptr: n + 1, indices: 0, data: 0 });
    checkStart(said, random_state, shape);
    return resolved;
  },

  /**
   * @param {{params: Object, seed: number}} resolved
   * @param {{cells: number, entriesMost?: number|null, result?: {abstractions?: Record<string, {groups: number, edges: number,
   *   dimensions: number|null}>}}} shape - As UMAP's (`./umap.js`)
   * @param {{rep?: {width: number|null}}} [fed] - As UMAP's
   */
  chain(resolved, shape, fed = {}) {
    const { params, seed } = resolved;
    const { steps, takes, layout } = layoutChain(params, seed, shape, fed, { program: FORCEATLAS2, params: layoutOf(params) });
    return {
      steps,
      takes,
      gives: { embedding: { step: layout, parts: { values: 'positions' } } },
      reads: { movement: { step: layout, output: 'movement' } },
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
    return {
      embedding: { array: { values: arrays.embedding.values, shape: [shape.cells, resolved.params.n_components] } },
      // scanpy's record of a layout: its name and its seed.
      draw_graph: { value: { params: { layout: DRAW_GRAPH_LAYOUT, random_state: resolved.seed } } },
    };
  },

  /**
   * @param {{resolved: {params: Object}, summaries: Array<Record<string, number>>, read: Record<string, Float64Array>}} made
   */
  summary({ resolved, summaries, read }) {
    const { params } = resolved;
    const layout = summaries[summaries.length - 1];
    const iterations = movementIterations(params);
    return {
      cells: layout.placed,
      iterations: layout.iterations,
      dimensions: params.n_components,
      non_finite: layout.nonFinite,
      movement: layout.movement,
      movement_iterations: iterations,
      movement_by_iteration: iterations.map(iteration => read.movement[iteration - 1]),
      ...startSummary(params, summaries.slice(0, -1)),
    };
  },

  examples: Object.freeze([
    {
      name: 'a graph of 150 cells, the start from a latent of 6 columns',
      params: { maxiter: 30 },
      run: rng => {
        const graph = exampleGraph(rng, { n: 150, groups: 3, degree: 5, alone: 2 });
        return {
          shape: { cells: 150, width: 6, entriesMost: graph.indices.length },
          inputs: { graph: { key: 'connectivities', parts: graph }, rep: { key: 'X_latent', parts: { values: exampleLatent(rng, 150, 6) } } },
        };
      },
    },
    {
      name: 'three dimensions, the direct sum, other forces',
      params: { n_components: 3, maxiter: 20, theta: 0, scaling_ratio: 1.5, gravity: 0.25 },
      run: rng => {
        const graph = exampleGraph(rng, { n: 90, groups: 4, degree: 6 });
        return {
          shape: { cells: 90, width: 4, entriesMost: graph.indices.length },
          inputs: { graph: { key: 'connectivities', parts: graph }, rep: { key: 'X_latent', parts: { values: exampleLatent(rng, 90, 4) } } },
        };
      },
    },
    {
      name: 'a spectral start in three dimensions, each cell\'s weight to itself handed apart, another seed',
      params: { init_pos: 'spectral', n_components: 3, maxiter: 20, random_state: 5 },
      run: rng => {
        const graph = exampleGraph(rng, { n: 300, groups: 3, degree: 6, alone: 3 });
        const diagonal = Float32Array.from({ length: 300 }, (_, cell) => (cell % 13 === 0 ? 0.5 : 0));
        return {
          shape: { cells: 300, width: 4, entriesMost: graph.indices.length },
          inputs: { graph: { key: 'connectivities', parts: { ...graph, diagonal } }, rep: { key: 'X_latent', parts: { values: exampleLatent(rng, 300, 4) } } },
        };
      },
    },
    {
      name: 'latent rows that are not finite: those cells have no place and move no other',
      params: { maxiter: 20 },
      run: rng => exampleUnplaced(rng),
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
  ]),
});

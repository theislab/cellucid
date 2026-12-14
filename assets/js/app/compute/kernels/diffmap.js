/**
 * @fileoverview The numbers of the method `diffmap`: the programs that find
 * a diffusion map of a neighbor graph (the graph's locality order, the
 * graph laid out in it, then the leading eigenpairs of its
 * density-normalised operator), with which parameters, and what the result
 * holds. The graph as it is read is let go once it is laid out: the
 * eigenpairs' solve holds the laid-out graph alone.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:diffmap`): a change here makes every kept result of the method
 * again. Its words are in `../methods/diffmap.js`. What `resolve`, `chain`,
 * `elements` and `summary` answer is said in `./neighbors.js`.
 *
 * @module app/compute/kernels/diffmap
 */

import { shapeOf } from '../../../numerics/program.js';
import { exampleGraph } from '../../../numerics/programs/graph-input.js';
import { GRAPH_EIGEN } from '../../../numerics/programs/graph-eigen.js';
import { GRAPH_ORDER } from '../../../numerics/programs/graph-order.js';
import { ORDERED_GRAPH } from '../../../numerics/programs/ordered-graph.js';
import { DIFFUSION_EIGEN, SMALL_SEGMENT } from './eigen-recipe.js';

/** The operator: scanpy's density-normalised transitions, made symmetric (the one choice this method has). */
const NORMALISE = 'density';

/** The eigen program's own parameters from a recipe's (`resolve`). */
function eigenOf(params, seed) {
  return { normalise: params.normalise, k: params.n_comps, block: params.block, degree: params.degree, rounds: params.rounds, seed, smallSegment: params.small_segment };
}

export const DIFFMAP_KERNEL = Object.freeze({
  programs: Object.freeze([GRAPH_ORDER, ORDERED_GRAPH, GRAPH_EIGEN]),

  /**
   * @param {{n_comps: number, random_state: number}} params - The method's options
   * @param {{cells: number}} shape - The cells of the scope
   * @returns {{params: Object, seed: number, columns: {}}}
   */
  resolve(params, shape) {
    const { n_comps, random_state } = params;
    const { oversampling, degree, rounds } = DIFFUSION_EIGEN;
    const resolved = {
      params: { n_comps, normalise: NORMALISE, block: n_comps + oversampling, degree, rounds, small_segment: SMALL_SEGMENT },
      seed: random_state,
      columns: {},
    };
    // The program's own check of its parameters and of a run of this size, before anything is read.
    shapeOf(GRAPH_EIGEN, eigenOf(resolved.params, resolved.seed), {
      rowStart: shape.cells + 1, column: 0, weight: 0, rowSelf: 0, perm: shape.cells, inv: shape.cells, label: shape.cells, segStart: shape.cells + 1,
    });
    return resolved;
  },

  /**
   * @param {{params: Object, seed: number}} resolved
   * @param {{cells: number, entriesMost?: number|null}} shape - `entriesMost`: the most entries the graph holds,
   *   where it is handed over (a graph an earlier step of the chain makes says its own)
   */
  chain(resolved, shape) {
    const entries = shape.entriesMost ?? null;
    const n = shape.cells;
    return {
      steps: [
        // The locality order reads which cells are joined, not the weights.
        { program: GRAPH_ORDER, params: {}, inputLengths: { indptr: n + 1, indices: entries, selfWeight: n }, links: {} },
        {
          program: ORDERED_GRAPH,
          params: {},
          inputLengths: { indptr: n + 1, indices: entries, data: entries, selfWeight: n },
          links: { perm: { step: 0, output: 'perm' }, inv: { step: 0, output: 'inv' } },
        },
        {
          program: GRAPH_EIGEN,
          params: eigenOf(resolved.params, resolved.seed),
          inputLengths: {},
          links: {
            rowStart: { step: 1, output: 'rowStart' }, column: { step: 1, output: 'column' }, weight: { step: 1, output: 'weight' }, rowSelf: { step: 1, output: 'rowSelf' },
            perm: { step: 0, output: 'perm' }, inv: { step: 0, output: 'inv' }, label: { step: 0, output: 'label' }, segStart: { step: 0, output: 'segStart' },
          },
        },
      ],
      // Each cell's weight to itself is handed over apart from its rows by whoever reads a stored graph.
      takes: {
        graph: [
          { step: 0, parts: { indptr: 'indptr', indices: 'indices' }, optional: { diagonal: 'selfWeight' } },
          { step: 1, parts: { indptr: 'indptr', indices: 'indices', data: 'data' }, optional: { diagonal: 'selfWeight' } },
        ],
      },
      gives: { components: { step: 2, parts: { values: 'vectors' } } },
      reads: { evals: { step: 2, output: 'values' } },
    };
  },

  /**
   * The columns of the diffusion map, before it is made: what a later step
   * of the same run reads it with.
   *
   * @param {{params: {n_comps: number}}} resolved
   * @returns {{components: number}}
   */
  widths(resolved) {
    return { components: resolved.params.n_comps };
  },

  /**
   * @param {{resolved: {params: Object}, shape: {cells: number}, arrays: Record<string, Record<string, any>>,
   *   read: {evals: Float64Array}}} made
   */
  elements({ resolved, shape, arrays, read }) {
    const k = resolved.params.n_comps;
    return {
      components: { array: { values: arrays.components.values, shape: [shape.cells, k] } },
      evals: { value: read.evals },
    };
  },

  /**
   * @param {{shape: {cells: number}, summaries: Array<Record<string, number>>, read: {evals: Float64Array}}} made
   */
  summary({ shape, summaries, read }) {
    const eigen = summaries[2];
    const { evals } = read;
    // The first eigenvalue that is no connected part's own 1: of a graph with none, 0 (a cell with no edge's).
    let second = 0;
    for (let j = 0; j < evals.length; j++) {
      if (evals[j] < 1) {
        second = evals[j];
        break;
      }
    }
    // The components before the largest fall between two eigenvalues after the connected parts' own.
    let gap = 0;
    let fall = -1;
    for (let j = eigen.segments; j + 1 < eigen.pairs; j++) {
      if (evals[j] - evals[j + 1] > fall) {
        fall = evals[j] - evals[j + 1];
        gap = j + 1;
      }
    }
    return {
      // The cells with coordinates: every cell of the scope but those with no edge and no weight of their own.
      cells: shape.cells - eigen.isolated,
      components: eigen.pairs,
      unmade: evals.length - eigen.pairs,
      segments: eigen.segments,
      isolated: eigen.isolated,
      eigenvalue_2: second,
      gap,
      residual: eigen.residual,
      products: eigen.products,
    };
  },

  examples: Object.freeze([
    {
      name: 'a graph of 600 cells with cells of no edge, each cell\'s weight to itself handed apart',
      params: { n_comps: 6 },
      run: rng => {
        const graph = exampleGraph(rng, { n: 600, groups: 3, degree: 7, alone: 3 });
        const diagonal = Float32Array.from({ length: 600 }, (_, cell) => (cell % 11 === 0 ? 0.5 : 0));
        return { shape: { cells: 600, entriesMost: graph.indices.length }, inputs: { graph: { key: 'connectivities', parts: { ...graph, diagonal } } } };
      },
    },
    {
      name: 'a graph of planted groups that fall apart, another seed',
      params: { n_comps: 4, random_state: 3 },
      run: rng => {
        const graph = exampleGraph(rng, { n: 400, groups: 4, degree: 2 });
        return { shape: { cells: 400, entriesMost: graph.indices.length }, inputs: { graph: { key: 'connectivities', parts: { ...graph, diagonal: new Float32Array(400) } } } };
      },
    },
  ]),
});

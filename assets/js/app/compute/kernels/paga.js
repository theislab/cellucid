/**
 * @fileoverview The numbers of the method `paga`: the program that
 * abstracts a neighbor graph by the groups of a labeling, with which
 * parameters, and what the result holds.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:paga`): a change here makes every kept result of the method
 * again. Its words are in `../methods/paga.js`. What `resolve`, `chain`,
 * `elements` and `summary` answer is said in `./neighbors.js`.
 *
 * - **The groups** are the labeling the plan resolved (`shape.labelings.groups`:
 *   its key, written into the recipe as `groups` so a key scanpy derives
 *   from it, `<groups>_sizes`, follows the recipe; and its categories,
 *   every one a group). A labeling a step of the same run makes has
 *   categories that are known only once it is stored: the plan of such a
 *   run prices the abstraction with an estimate of them, and the run plans
 *   it again at its turn, when they are read (`resolve.js` `planSignature`).
 * - **The graph counted** is the one the plan read (`shape.distances`):
 *   a neighbors result's distances, directed (scanpy's model v1.2), or a
 *   graph of connectivities alone, symmetric, each entry counted once each
 *   way. The recipe records which (`counted`).
 * - **What it writes** is scanpy's `uns['paga']` (`connectivities`,
 *   `connectivities_tree`, `groups`) with the layout `sc.pl.paga` would add
 *   (`pos`), and `uns['<groups>_sizes']`. Both are by the labeling's
 *   categories (`follows: 'labeling'`), which the method's elements carry
 *   (`methods/define-method.js` `elementsOf`), so the store says them of each.
 *
 * @module app/compute/kernels/paga
 */

import { shapeOf } from '../../../numerics/program.js';
import { FORCE_LAYOUT_ITERATIONS } from '../../../numerics/force-layout.js';
import { exampleGraph } from '../../../numerics/programs/graph-input.js';
import { PAGA, PAGA_THRESHOLD, exampleCounted } from '../../../numerics/programs/paga.js';

/** The model of PAGA this computes (scanpy's default, and the one scanpy's `model` names). */
const MODEL = 'v1.2';

/**
 * How `pos` is made, every recipe alike: `sc.pl.paga`'s layout by its name,
 * in its 2 dimensions, over the pairs at its threshold.
 */
export const PAGA_LAYOUT = Object.freeze({ layout: 'fr', dimensions: 2, threshold: PAGA_THRESHOLD });

/** How the graph counted is read: a neighbors result's distances, or connectivities alone, both ways. */
export const COUNTING = Object.freeze({ directed: 'directed', symmetric: 'symmetric' });

/**
 * The groups a run abstracts the graph by: the labeling's categories; for a
 * labeling a step of the same run makes, whose categories are not known
 * before it is stored, an estimate for the price alone (`√cells`, about
 * what clustering a neighbor graph gives): such a run plans the abstraction
 * again once they are known, so no run takes it.
 *
 * @param {{cells: number, labelings: {groups: {categories: number|null}}}} shape
 */
function groupsOf(shape) {
  return shape.labelings.groups.categories ?? Math.max(1, Math.round(Math.sqrt(shape.cells)));
}

/** The program's own parameters from a recipe's (`resolve`) and the groups. */
function programParams(resolved, groups) {
  return { groups, dimensions: resolved.params.dimensions, iterations: resolved.params.iterations, threshold: resolved.params.threshold, seed: resolved.seed };
}

export const PAGA_KERNEL = Object.freeze({
  programs: Object.freeze([PAGA]),

  /**
   * @param {{random_state: number}} params - The method's options
   * @param {{cells: number, entriesMost?: number|null, labelings: {groups: {key: string, categories: number|null}|null}, distances: boolean}} shape -
   *   `labelings.groups`: the groups read (`resolve.js`); `distances`: whether the graph read is a neighbors result's distances
   * @returns {{params: Object, seed: number, columns: {}}}
   */
  resolve(params, shape) {
    const labeling = shape.labelings.groups;
    if (labeling === null || typeof labeling.key !== 'string') throw new TypeError('PAGA is computed by the groups of a labeling, and the plan names none.');
    if (typeof shape.distances !== 'boolean') throw new TypeError('PAGA counts a graph read as its distances or as itself, and the plan says neither.');
    const counting = shape.distances ? COUNTING.directed : COUNTING.symmetric;
    const resolved = {
      params: {
        groups: labeling.key, model: MODEL, counted: counting, ...PAGA_LAYOUT, iterations: FORCE_LAYOUT_ITERATIONS,
      },
      seed: params.random_state,
      columns: {},
    };
    // The program's own check of its parameters and of a run of this size, before anything is read.
    shapeOf(PAGA, programParams(resolved, groupsOf(shape)), { codes: shape.cells, indptr: shape.cells + 1, indices: 0, data: 0 });
    return resolved;
  },

  /**
   * @param {{params: Object, seed: number}} resolved
   * @param {{cells: number, entriesMost?: number|null, labelings: {groups: {categories: number|null}}}} shape - `entriesMost`: the
   *   most entries the graph holds, where it is handed over (a graph an earlier step of the run makes says its own)
   */
  chain(resolved, shape) {
    const entries = shape.entriesMost ?? null;
    return {
      steps: [{
        program: PAGA,
        params: programParams(resolved, groupsOf(shape)),
        inputLengths: { codes: shape.cells, indptr: shape.cells + 1, indices: entries, data: entries },
        links: {},
      }],
      takes: {
        groups: { step: 0, parts: { codes: 'codes' }, optional: {} },
        graph: { step: 0, parts: { indptr: 'indptr', indices: 'indices', data: 'data' }, optional: {} },
      },
      gives: {
        paga: {
          step: 0,
          parts: {
            indptr: 'connIndptr', indices: 'connIndices', data: 'connData', treeIndptr: 'treeIndptr', treeIndices: 'treeIndices', treeData: 'treeData', pos: 'pos',
          },
        },
        sizes: { step: 0, parts: { values: 'sizes' } },
      },
    };
  },

  /**
   * @param {{resolved: {params: Object}, summaries: Array<Record<string, number>>, arrays: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, summaries, arrays }) {
    const [abstraction] = summaries;
    const groups = abstraction.groups;
    const square = [groups, groups];
    const { paga } = arrays;
    return {
      paga: {
        value: {
          connectivities: { $sparse: { format: 'csr', shape: square, indptr: paga.indptr, indices: paga.indices, data: paga.data } },
          connectivities_tree: { $sparse: { format: 'csr', shape: square, indptr: paga.treeIndptr, indices: paga.treeIndices, data: paga.treeData } },
          groups: resolved.params.groups,
          pos: { $array: paga.pos, shape: [groups, resolved.params.dimensions] },
        },
      },
      sizes: { value: { $array: arrays.sizes.values, shape: [groups] } },
    };
  },

  /**
   * @param {{resolved: {params: Object}, summaries: Array<Record<string, number>>}} made
   */
  summary({ resolved, summaries }) {
    const [abstraction] = summaries;
    return {
      cells: abstraction.grouped,
      groups: abstraction.groups,
      pairs: abstraction.pairs,
      edges: abstraction.edges,
      tree_edges: abstraction.treeEdges,
      ungrouped: abstraction.ungrouped,
      distances: resolved.params.counted === COUNTING.directed,
    };
  },

  examples: Object.freeze([
    {
      name: 'a directed neighbor graph of 500 cells in 6 groups, cells with no group, a category with no cell',
      params: {},
      run: rng => {
        const { codes, ...graph } = exampleCounted(rng, { n: 500, groups: 6, neighbors: 8, ungrouped: 9, spare: 5 });
        const categories = ['a', 'b', 'c', 'd', 'e', 'f', 'none'];
        return {
          shape: { cells: 500, entriesMost: graph.indices.length, labelings: { groups: { key: 'clusters', categories: categories.length } }, distances: true },
          inputs: {
            groups: { key: 'clusters', parts: { codes }, answers: { codes: { categories } } },
            graph: { key: 'distances', parts: graph },
          },
        };
      },
    },
    {
      name: 'connectivities alone, counted both ways, another seed',
      params: { random_state: 3 },
      run: rng => {
        // A symmetric graph whose vertex v is of group v mod 4, as `exampleGraph` groups them.
        const graph = exampleGraph(rng, { n: 240, groups: 4, degree: 6, alone: 3 });
        const codes = Int32Array.from({ length: 240 }, (_, cell) => cell % 4);
        const categories = ['0', '1', '2', '3'];
        return {
          shape: { cells: 240, entriesMost: graph.indices.length, labelings: { groups: { key: 'leiden', categories: 4 } }, distances: false },
          inputs: {
            groups: { key: 'leiden', parts: { codes }, answers: { codes: { categories } } },
            graph: { key: 'connectivities', parts: graph },
          },
        };
      },
    },
  ]),
});

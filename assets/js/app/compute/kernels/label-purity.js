/**
 * @fileoverview The numbers of the method `label-purity`: how much of each
 * cell's neighbourhood in a graph holds its own category
 * (`numerics/programs/label-purity.js`), with which parameters, and what the
 * result holds.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:label-purity`): a change here makes every kept result of the
 * method again. Its words are in `../methods/label-purity.js`. What
 * `resolve`, `chain`, `elements` and `summary` answer is said in
 * `./neighbors.js`.
 *
 * - **The labeling** is the one the plan resolved (`shape.labelings.labels`: its
 *   key, written into the recipe as `labels`, so the name its result takes,
 *   `<labels>_purity`, follows the recipe; and how many categories it has,
 *   which the program's tally is sized by). A run reads one: none is
 *   refused.
 * - **The graph** is read as stored, its weights as they are; a weight a
 *   cell holds to itself is handed apart and counts in neither sum.
 *
 * @module app/compute/kernels/label-purity
 */

import { KernelRefusal } from '../../../numerics/refusal.js';
import { shapeOf } from '../../../numerics/program.js';
import { exampleGraph } from '../../../numerics/programs/graph-input.js';
import { LABEL_PURITY } from '../../../numerics/programs/label-purity.js';

/** The labeling a plan reads (`shape.labelings.labels`), or a refusal: purity is of a labeling's categories. */
function labelingOf(shape) {
  const labeling = shape.labelings.labels;
  if (labeling === null) throw new KernelRefusal('no-labels');
  return labeling;
}

/**
 * The categories a run is laid out for: the labeling's; for one a step of
 * the same run makes, whose categories are not known before it is stored,
 * an estimate for the price alone (`√cells`, about what clustering a
 * neighbor graph gives), which the run replaces once they are known
 * (`resolve.js` `planSignature`).
 */
const classesOf = (labeling, cells) => labeling.categories ?? Math.max(2, Math.round(Math.sqrt(cells)));

/** The program's own parameters from a recipe's and the plan's labeling. */
const programParams = (params, classes) => ({ classes, boundary: params.boundary });

export const LABEL_PURITY_KERNEL = Object.freeze({
  programs: Object.freeze([LABEL_PURITY]),

  /**
   * @param {{boundary: number}} params - The method's options
   * @param {{cells: number, entriesMost?: number|null, labelings: {labels: {key: string, categories: number|null}|null}}} shape
   * @returns {{params: Object, seed: null, columns: {}}}
   */
  resolve(params, shape) {
    const labeling = labelingOf(shape);
    const resolved = { params: { labels: labeling.key, boundary: params.boundary }, seed: null, columns: {} };
    // The program's own check of its parameters and of a run of this size, before anything is read.
    shapeOf(LABEL_PURITY, programParams(resolved.params, classesOf(labeling, shape.cells)), { indptr: shape.cells + 1, indices: 0, data: 0, codes: shape.cells });
    return resolved;
  },

  /**
   * @param {{params: Object}} resolved
   * @param {{cells: number, entriesMost?: number|null, labelings: {labels: {categories: number|null}|null}}} shape
   */
  chain(resolved, shape) {
    const n = shape.cells;
    const entries = shape.entriesMost ?? null;
    return {
      steps: [{
        program: LABEL_PURITY,
        params: programParams(resolved.params, classesOf(labelingOf(shape), n)),
        inputLengths: { indptr: n + 1, indices: entries, data: entries, codes: n },
        links: {},
      }],
      takes: {
        graph: { step: 0, parts: { indptr: 'indptr', indices: 'indices', data: 'data' }, optional: {} },
        labels: { step: 0, parts: { codes: 'codes' }, optional: {} },
      },
      gives: { purity: { step: 0, parts: { values: 'purity' } } },
      reads: {},
    };
  },

  /**
   * @param {{arrays: Record<string, Record<string, any>>}} made
   */
  elements({ arrays }) {
    return { purity: { column: { kind: 'numbers', values: arrays.purity.values } } };
  },

  /**
   * @param {{summaries: Array<Record<string, number>>}} made
   */
  summary({ summaries }) {
    const [purity] = summaries;
    return {
      cells: purity.cells,
      labelled: purity.labelled,
      alone: purity.alone,
      // A mean of no cell is said as 0, beside 0 cells (the summary's numbers are finite; a note says why).
      mean: purity.cells > 0 ? purity.sum / purity.cells : 0,
      boundary: purity.boundary,
    };
  },

  examples: Object.freeze([
    {
      name: 'a graph of 300 cells in four categories, cells of no category, cells with no edge',
      params: {},
      run: rng => exampleRun(rng, { n: 300, classes: 4, none: 7, alone: 5 }),
    },
    {
      name: 'a boundary of 0.8 and a category no cell holds',
      params: { boundary: 0.8 },
      run: rng => exampleRun(rng, { n: 200, classes: 5, used: 4, none: 0, alone: 0 }),
    },
  ]),
});

/**
 * A run on the example graph of `n` cells in `used` groups (of `classes`
 * categories), each cell of its group's category, now and then another's,
 * one in `none` of no category.
 */
function exampleRun(rng, { n, classes, used = classes, none, alone }) {
  const graph = exampleGraph(rng, { n, groups: used, degree: 8, alone });
  const codes = Int32Array.from({ length: n }, (_, i) => (none > 0 && rng.below(none) === 0 ? -1 : rng.below(6) === 0 ? rng.below(used) : i % used));
  const categories = Array.from({ length: classes }, (_, code) => `type ${code}`);
  return {
    shape: { cells: n, entriesMost: graph.indices.length, labelings: { labels: { key: 'cell_type', categories: classes } } },
    inputs: {
      graph: { key: 'connectivities', parts: { indptr: graph.indptr, indices: graph.indices, data: graph.data } },
      labels: { key: 'cell_type', parts: { codes }, answers: { codes: { categories } } },
    },
  };
}

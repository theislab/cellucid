/**
 * @fileoverview The numbers of the method `label-propagation`: a labeling
 * carried over a neighbor graph to the cells that have no label, by label
 * spreading as scikit-learn's `LabelSpreading` runs it
 * (`numerics/programs/label-spreading.js`), with which parameters, and what
 * the result holds.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:label-propagation`): a change here makes every kept result of
 * the method again. Its words are in `../methods/label-propagation.js`.
 * What `resolve`, `chain`, `elements` and `summary` answer is said in
 * `./neighbors.js`.
 *
 * - **The labeling** is the one the plan resolved (`shape.labelings.labels`: its
 *   key, written into the recipe as `labels`; how many categories it has).
 * - **Its categories with no label** (`unlabeled`: "Unknown" and the like,
 *   placed by the plan on that field, `shape.categories`): their cells are
 *   found first (`codes-subset.js`, from that field's codes; none and
 *   nothing read where none is named) and read as cells of no category.
 * - **The steps** stop as scikit-learn's do: at the first whose change
 *   before it is under `SPREADING.tol`, at most `SPREADING.maxIter`. Both
 *   are recipe constants, recorded (`max_iter`, `tol`), and the run is
 *   priced at the most steps (the program states its work so).
 * - **What it writes**: each cell's category, of the labeling's categories
 *   but those read as no label (which no cell can be given), in their
 *   order, so each keeps its color (`carries`); a labelled cell its own
 *   with `keep_labels`; and each cell's confidence. A cell no labelled cell
 *   reaches has neither.
 *
 * @module app/compute/kernels/label-propagation
 */

import { KernelRefusal } from '../../../numerics/refusal.js';
import { shapeOf } from '../../../numerics/program.js';
import { exampleGraph } from '../../../numerics/programs/graph-input.js';
import { CODES_SUBSET } from '../../../numerics/programs/codes-subset.js';
import { LABEL_SPREADING } from '../../../numerics/programs/label-spreading.js';

/** scikit-learn's `LabelSpreading` stop: its `tol` and `max_iter`, every recipe alike. */
export const SPREADING = Object.freeze({ tol: 1e-3, maxIter: 30 });

/** The labeling a plan reads (`shape.labelings.labels`), or a refusal: a run carries one labeling over. */
function labelingOf(shape) {
  const labeling = shape.labelings.labels;
  if (labeling === null) throw new KernelRefusal('no-labels');
  return labeling;
}

/**
 * The categories a run is laid out for: the labeling's; for one a step of
 * the same run makes, an estimate for the price alone (`√cells`), which the
 * run replaces once they are known (`resolve.js` `planSignature`).
 */
const classesOf = (labeling, cells) => labeling.categories ?? Math.max(2, Math.round(Math.sqrt(cells)));

/**
 * The categories read as no label, as the plan placed them on the
 * labeling's field (`shape.categories`): the recipe's `{field, categories}`,
 * their codes, ascending, and the cells they hold; none where none is named.
 *
 * @param {Object} params - The method's options
 * @param {{key: string}} labeling
 * @param {{field: string, categories: string[], codes: number[], cells: number[]}|null|undefined} placed
 */
function unlabeledOf(params, labeling, placed) {
  if (params.unlabeled === null || params.unlabeled === undefined) return { recipe: null, codes: [], cells: 0 };
  if (placed === null || placed === undefined) {
    throw new TypeError('Label propagation reads the categories with no label where the plan placed them (shape.categories).');
  }
  if (placed.field !== labeling.key) throw new KernelRefusal('unlabeled-field', { field: placed.field, labels: labeling.key });
  return {
    recipe: { field: placed.field, categories: [...placed.categories] },
    codes: [...placed.codes].sort((a, b) => a - b),
    cells: placed.cells.reduce((sum, count) => sum + count, 0),
  };
}

/** The spreading's own parameters from a recipe's and the labeling's categories. */
function programParams(params, classes) {
  return { classes, alpha: params.alpha, maxIter: params.max_iter, tol: params.tol, distribution: false, keep: params.keep_labels };
}

/** The codes of the categories a recipe reads as no label, ascending, by the labeling's categories as the run read them. */
function codesOf(recipe, categories) {
  if (recipe === null) return [];
  return recipe.categories.map(category => categories.indexOf(category)).sort((a, b) => a - b);
}

export const LABEL_PROPAGATION_KERNEL = Object.freeze({
  programs: Object.freeze([CODES_SUBSET, LABEL_SPREADING]),

  /**
   * @param {{alpha: number, keep_labels: boolean, unlabeled: {field: string, categories: string[]}|null}} params - The
   *   method's options
   * @param {{cells: number, entriesMost?: number|null, labelings: {labels: {key: string, categories: number|null}|null},
   *   categories?: {field: string, categories: string[], codes: number[], cells: number[]}|null}} shape - The labeling read, and the
   *   categories with no label placed on it
   * @returns {{params: Object, seed: null, columns: {}}}
   */
  resolve(params, shape) {
    const labeling = labelingOf(shape);
    const unlabeled = unlabeledOf(params, labeling, shape.categories);
    const resolved = {
      params: { labels: labeling.key, unlabeled: unlabeled.recipe, alpha: params.alpha, keep_labels: params.keep_labels, max_iter: SPREADING.maxIter, tol: SPREADING.tol },
      seed: null,
      columns: {},
    };
    // The programs' own checks of their parameters and of a run of this size, before anything is read.
    shapeOf(CODES_SUBSET, { chosen: unlabeled.codes, cells: unlabeled.cells }, { codes: unlabeled.recipe === null ? 0 : shape.cells });
    shapeOf(LABEL_SPREADING, programParams(resolved.params, classesOf(labeling, shape.cells)), { indptr: shape.cells + 1, indices: 0, data: 0, codes: shape.cells, unlabeled: unlabeled.cells });
    return resolved;
  },

  /**
   * @param {{params: Object}} resolved
   * @param {{cells: number, entriesMost?: number|null, labelings: {labels: {key: string, categories: number|null}|null},
   *   categories?: {field: string, categories: string[], codes: number[], cells: number[]}|null}} shape
   */
  chain(resolved, shape) {
    const n = shape.cells;
    const entries = shape.entriesMost ?? null;
    const labeling = labelingOf(shape);
    const unlabeled = unlabeledOf(resolved.params, labeling, shape.categories);
    return {
      steps: [
        // The cells of the categories with no label; of none, none, and nothing is read.
        { program: CODES_SUBSET, params: { chosen: unlabeled.codes, cells: unlabeled.cells }, inputLengths: { codes: unlabeled.recipe === null ? 0 : n }, links: {} },
        {
          program: LABEL_SPREADING,
          params: programParams(resolved.params, classesOf(labeling, n)),
          inputLengths: { indptr: n + 1, indices: entries, data: entries, codes: n },
          links: { unlabeled: { step: 0, output: 'subset' } },
        },
      ],
      takes: {
        unlabeled: { step: 0, parts: { codes: 'codes' }, optional: {} },
        graph: { step: 1, parts: { indptr: 'indptr', indices: 'indices', data: 'data' }, optional: {} },
        labels: { step: 1, parts: { codes: 'codes' }, optional: {} },
      },
      gives: { confidence: { step: 1, parts: { values: 'confidence' } } },
      reads: { labels: { step: 1, output: 'labels' } },
    };
  },

  /**
   * Each cell's category among the labeling's categories but those read as
   * no label, in their order (module overview), and its confidence.
   *
   * @param {{resolved: {params: Object}, arrays: Record<string, Record<string, any>>, read: {labels: Int32Array},
   *   filled: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, arrays, read, filled }) {
    const categories = filled.labels.codes.categories.map(String);
    const dropped = new Set(codesOf(resolved.params.unlabeled, categories));
    const placed = new Int32Array(categories.length).fill(-1);
    const kept = [];
    for (let code = 0; code < categories.length; code++) {
      if (dropped.has(code)) continue;
      placed[code] = kept.length;
      kept.push(categories[code]);
    }
    const codes = new Int32Array(read.labels.length);
    for (let cell = 0; cell < codes.length; cell++) codes[cell] = read.labels[cell] < 0 ? -1 : placed[read.labels[cell]];
    return {
      labels: { column: { kind: 'categorical', codes, categories: kept, ordered: false } },
      confidence: { column: { kind: 'numbers', values: arrays.confidence.values } },
    };
  },

  /**
   * @param {{summaries: Array<Record<string, number>>}} made
   */
  summary({ summaries }) {
    const spreading = summaries[summaries.length - 1];
    return {
      cells: spreading.cells,
      labelled: spreading.labelled,
      filled: spreading.filled,
      unreached: spreading.unreached,
      relabelled: spreading.relabelled,
      steps: spreading.steps,
      converged: spreading.converged === 1,
    };
  },

  examples: Object.freeze([
    {
      name: 'a graph of 400 cells in five categories, one in four labelled, cells with no edge',
      params: {},
      run: rng => exampleRun(rng, { n: 400, classes: 5, share: 4, alone: 6 }),
    },
    {
      name: 'a category read as no label, labelled cells given the class of largest weight, a larger alpha',
      params: { alpha: 0.6, keep_labels: false, unlabeled: { field: 'cell_type', categories: ['type 2'] } },
      run: rng => exampleRun(rng, { n: 300, classes: 4, share: 2, alone: 0, unlabeled: [2] }),
    },
  ]),
});

/**
 * A run on the example graph of `n` cells in `classes` groups, one cell in
 * `share` labelled with its group's category, now and then another's; the
 * categories `unlabeled` placed as the plan places them.
 */
function exampleRun(rng, { n, classes, share, alone, unlabeled = null }) {
  const graph = exampleGraph(rng, { n, groups: classes, degree: 8, alone });
  const codes = Int32Array.from({ length: n }, (_, i) => (rng.below(share) !== 0 ? -1 : rng.below(9) === 0 ? rng.below(classes) : i % classes));
  const categories = Array.from({ length: classes }, (_, code) => `type ${code}`);
  const placed = unlabeled === null ? null : {
    field: 'cell_type', categories: unlabeled.map(code => categories[code]), codes: unlabeled,
    cells: unlabeled.map(code => codes.filter(each => each === code).length), all: categories,
  };
  return {
    shape: { cells: n, entriesMost: graph.indices.length, labelings: { labels: { key: 'cell_type', categories: classes } }, categories: placed },
    inputs: {
      graph: { key: 'connectivities', parts: { indptr: graph.indptr, indices: graph.indices, data: graph.data } },
      labels: { key: 'cell_type', parts: { codes }, answers: { codes: { categories } } },
      unlabeled: unlabeled === null ? { key: null, parts: { codes: new Int32Array(0) } } : { key: 'cell_type', parts: { codes } },
    },
  };
}

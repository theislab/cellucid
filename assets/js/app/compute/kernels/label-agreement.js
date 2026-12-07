/**
 * @fileoverview The numbers of the method `label-agreement`: how well two
 * labelings of the same cells agree (`numerics/programs/label-agreement.js`:
 * the contingency table, scikit-learn's adjusted Rand index and normalised
 * mutual information, which category of the reference matches which of the
 * labeling, each cell's flag), with which parameters, and what the result
 * holds.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:label-agreement`): a change here makes every kept result of the
 * method again. Its words are in `../methods/label-agreement.js`. What
 * `resolve`, `chain`, `elements` and `summary` answer is said in
 * `./neighbors.js`.
 *
 * **Sized by what it reads** (`sizedBy`): the table holds a row a category
 * of the labeling and a column a category of the reference up to the last
 * one a cell holds (each labeling's largest code), so the chain's buffers
 * are known once both labelings' codes are; categories past it hold no cell
 * and match nothing, which the record says of them. Until then a price takes
 * each labeling at `√cells` categories, about what a clustering of them
 * gives.
 *
 * @module app/compute/kernels/label-agreement
 */

import { shapeOf } from '../../../numerics/program.js';
import { LABEL_AGREEMENT, MATCHINGS } from '../../../numerics/programs/label-agreement.js';

/**
 * What sizing a run takes a cell on the page before this page measured one
 * (`sizedBy.measured`): both labelings' codes copied for the scope's cells
 * and each one's largest found, one typed pass each (developer doc 40,
 * labeling agreement; Chromium at Suo).
 */
const SIZING_CELL_NS = 6;

/** The categories of each labeling a run is laid out for: up to each one's last held (`shape.sized`), else an estimate. */
function classesOf(shape) {
  if (shape.sized !== null && shape.sized !== undefined) return shape.sized;
  const estimate = Math.max(1, Math.round(Math.sqrt(shape.cells)));
  return { classes: estimate, referenceClasses: estimate };
}

/** The program's own parameters from a recipe's and the categories laid out. */
const programParams = (params, { classes, referenceClasses }) => ({ classes, referenceClasses, matching: MATCHINGS.indexOf(params.matching) });

/** One more than the largest code of a labeling (−1 for none): the categories up to the last a cell holds. */
function heldCategories(codes) {
  let largest = -1;
  for (let cell = 0; cell < codes.length; cell++) if (codes[cell] > largest) largest = codes[cell];
  return largest + 1;
}

export const LABEL_AGREEMENT_KERNEL = Object.freeze({
  programs: Object.freeze([LABEL_AGREEMENT]),

  /**
   * The inputs whose values size the chain (both labelings' codes), and the
   * categories each holds up to its last (module overview), in one step.
   */
  sizedBy: Object.freeze({
    roles: Object.freeze(['labels', 'reference']),
    /**
     * @param {{cells: number}} shape
     * @param {{labels: Int32Array|null, reference: Int32Array|null}} read - In the scope's order
     * @returns {Generator<undefined, {classes: number, referenceClasses: number}, void>}
     */
    *sizes(shape, read) {
      const classes = heldCategories(read.labels ?? new Int32Array(0));
      yield;
      return { classes, referenceClasses: heldCategories(read.reference ?? new Int32Array(0)) };
    },
    /** How a sizing is priced (`price.js` `sizingMs`): one series, its time a cell before one is measured. */
    measured() {
      return { series: 'codes', cellNs: SIZING_CELL_NS };
    },
  }),

  /**
   * @param {{labels: string, reference: string, matching: string}} params - The method's options
   * @param {{cells: number, sized?: {classes: number, referenceClasses: number}|null}} shape
   * @returns {{params: Object, seed: null, columns: {}}}
   */
  resolve(params, shape) {
    const resolved = { params: { labels: params.labels, reference: params.reference, matching: params.matching }, seed: null, columns: {} };
    // The program's own check of its parameters and of a run of this size, before anything is read.
    shapeOf(LABEL_AGREEMENT, programParams(resolved.params, classesOf(shape)), { labels: shape.cells, reference: shape.cells });
    return resolved;
  },

  /**
   * @param {{params: Object}} resolved
   * @param {{cells: number, sized?: {classes: number, referenceClasses: number}|null}} shape
   */
  chain(resolved, shape) {
    const n = shape.cells;
    return {
      steps: [{ program: LABEL_AGREEMENT, params: programParams(resolved.params, classesOf(shape)), inputLengths: { labels: n, reference: n }, links: {} }],
      takes: {
        labels: { step: 0, parts: { codes: 'labels' }, optional: {} },
        reference: { step: 0, parts: { codes: 'reference' }, optional: {} },
      },
      gives: { agreement: { step: 0, parts: { values: 'agree' } } },
      reads: { mask: { step: 0, output: 'agreeMask' }, contingency: { step: 0, output: 'contingency' }, matched: { step: 0, output: 'matched' } },
    };
  },

  /**
   * Each cell's flag (masked where it lacks either label), and the record:
   * the scores, the matching, each category of the labeling with its match
   * ("" for none), the cells that agree and the table, by both labelings'
   * categories as the run read them (a category past the last a cell holds
   * a row or a column of zeros).
   *
   * @param {{resolved: {params: Object}, arrays: Record<string, Record<string, any>>, read: Record<string, Int32Array|Uint8Array>,
   *   filled: Record<string, Record<string, any>>, summaries: Array<Record<string, number>>}} made
   */
  elements({ resolved, arrays, read, filled, summaries }) {
    const [agreement] = summaries;
    const categories = filled.labels.codes.categories.map(String);
    const referenceCategories = filled.reference.codes.categories.map(String);
    const rows = read.matched.length;
    const columns = rows === 0 ? 0 : read.contingency.length / rows;
    const table = new Int32Array(categories.length * referenceCategories.length);
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) table[row * referenceCategories.length + column] = read.contingency[row * columns + column];
    }
    const matched = categories.map((_, code) => (code < rows && read.matched[code] >= 0 ? referenceCategories[read.matched[code]] : ''));
    const masked = read.mask.includes(1);
    return {
      agreement: { column: masked ? { kind: 'nullable-boolean', values: arrays.agreement.values, mask: read.mask } : { kind: 'booleans', values: arrays.agreement.values } },
      record: {
        value: {
          labels: resolved.params.labels,
          reference: resolved.params.reference,
          matching: resolved.params.matching,
          ari: agreement.ari,
          nmi: agreement.nmi,
          cells: agreement.counted,
          matched_cells: agreement.matchedCells,
          categories,
          matched,
          reference_categories: referenceCategories,
          contingency: { $array: table, shape: [categories.length, referenceCategories.length] },
        },
      },
    };
  },

  /**
   * @param {{summaries: Array<Record<string, number>>}} made
   */
  summary({ summaries }) {
    const [agreement] = summaries;
    return {
      cells: agreement.counted,
      ari: agreement.ari,
      nmi: agreement.nmi,
      matched_cells: agreement.matchedCells,
      // A share of no cell is said as 0, beside 0 cells (the summary's numbers are finite; a note says why).
      agreeing: agreement.counted > 0 ? agreement.matchedCells / agreement.counted : 0,
      pairs: agreement.pairs,
      labels_alone: agreement.labelsAlone,
      reference_alone: agreement.referenceAlone,
    };
  },

  examples: Object.freeze([
    {
      name: 'nine clusters against six cell types, cells missing either, a category no cell holds',
      params: { labels: 'leiden', reference: 'cell_type' },
      run: rng => exampleRun(rng, { n: 900, classes: 9, held: 8, referenceClasses: 6 }),
    },
    {
      name: 'the majority, fewer categories than the reference, every cell of both',
      params: { labels: 'leiden', reference: 'cell_type', matching: 'majority' },
      run: rng => exampleRun(rng, { n: 500, classes: 3, held: 3, referenceClasses: 8, missing: false }),
    },
  ]),
});

/**
 * A run on two labelings of `n` cells: the reference's `referenceClasses`
 * categories by cell, the labeling's first `held` of its `classes` following
 * them now and then, a cell in 13 missing either where `missing`.
 */
function exampleRun(rng, { n, classes, held, referenceClasses, missing = true }) {
  const reference = Int32Array.from({ length: n }, (_, cell) => (missing && cell % 13 === 4 ? -1 : cell % referenceClasses));
  const labels = Int32Array.from({ length: n }, (_, cell) => (missing && cell % 13 === 9 ? -1 : rng.below(5) === 0 ? rng.below(held) : (cell % referenceClasses) % held));
  const names = (count, prefix) => Array.from({ length: count }, (_, code) => `${prefix}${code}`);
  return {
    shape: { cells: n, sized: { classes: heldCategories(labels), referenceClasses: heldCategories(reference) } },
    inputs: {
      labels: { key: 'leiden', parts: { codes: labels }, answers: { codes: { categories: names(classes, 'c') } } },
      reference: { key: 'cell_type', parts: { codes: reference }, answers: { codes: { categories: names(referenceClasses, 'type ') } } },
    },
  };
}

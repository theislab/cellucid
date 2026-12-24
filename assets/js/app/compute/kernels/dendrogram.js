/**
 * @fileoverview The numbers of the method `dendrogram`: the program that
 * makes the groups' means of a latent space and their dendrogram, with which
 * parameters, and what the result holds.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:dendrogram`): a change here makes every kept result of the method
 * again. Its words are in `../methods/dendrogram.js`. What `resolve`,
 * `chain`, `elements` and `summary` answer is said in `./neighbors.js`.
 *
 * - **The groups** are the labeling the plan resolved (`shape.labelings.groups`: its
 *   key, written into the recipe as `groupby`, so the name scanpy derives
 *   from it, `dendrogram_<groupby>`, follows the recipe; and its categories,
 *   every one a group). A labeling a step of the same run makes has
 *   categories known only once it is stored: the plan of such a run lays
 *   its chain out with an estimate of them, and the run plans it again at
 *   its turn, when they are read (`resolve.js` `planSignature`), as PAGA's.
 * - **The latent** is read at its first `n_pcs` columns (every one by
 *   default: scanpy's `use_rep`, `n_pcs`); one a step of the run makes wider
 *   is read through a copy of those columns (`latent-columns`).
 * - **What it writes** is scanpy's `uns['dendrogram_<groupby>']`: the
 *   linkage matrix, `groupby` (a list of the one key), `use_rep` (the
 *   latent's key), `cor_method`, `linkage_method`, `categories_ordered` and
 *   `categories_idx_ordered` (the leaves), `dendrogram_info` (scipy's
 *   `dendrogram` record) and `correlation_matrix`. It is by the labeling's
 *   categories (`follows: 'labeling'`), which the method's elements carry
 *   (`methods/define-method.js` `elementsOf`).
 *
 * @module app/compute/kernels/dendrogram
 */

import { KernelRefusal } from '../../../numerics/refusal.js';
import { shapeOf } from '../../../numerics/program.js';
import { CORRELATION_METHODS, DENDROGRAM_COLORS, LINKAGE_METHODS } from '../../../numerics/hierarchy.js';
import { exampleLatent } from '../../../numerics/programs/neighbor-exact.js';
import { GROUP_MEANS } from '../../../numerics/programs/group-means.js';
import { LATENT_COLUMNS } from '../../../numerics/programs/latent-columns.js';
import { ContractError } from '../../../utils/errors.js';

/**
 * The groups a run is laid out for: the labeling's categories; for a
 * labeling a step of the same run makes, whose categories are not known
 * before it is stored, an estimate for the price alone (`√cells`, about what
 * clustering a neighbor graph gives): such a run plans the dendrogram again
 * once they are known, so no run takes it.
 *
 * @param {{cells: number, labelings: {groups: {categories: number|null}}}} shape
 */
function groupsOf(shape) {
  return shape.labelings.groups.categories ?? Math.max(2, Math.round(Math.sqrt(shape.cells)));
}

/** The program's own parameters from a recipe's (`resolve`) and the groups. */
function programParams(resolved, groups) {
  const { params } = resolved;
  return { groups, d: params.n_pcs, correlation: CORRELATION_METHODS.indexOf(params.cor_method), linkage: LINKAGE_METHODS.indexOf(params.linkage_method) };
}

/**
 * The steps of a run: a copy of the latent's first `n_pcs` columns where a
 * step of the run makes it wider (`fed.rep.width`), then the means and the
 * dendrogram; and how the chain takes the latent.
 *
 * @param {{params: Object}} resolved
 * @param {{cells: number, labelings: {groups: {categories: number|null}}}} shape
 * @param {{rep?: {width: number|null}}} fed
 */
function stepsOf(resolved, shape, fed) {
  const cells = shape.cells;
  const columns = resolved.params.n_pcs;
  const width = fed.rep?.width ?? columns;
  const copied = width !== columns;
  /** @type {Array<{program: Object, params: Object, inputLengths: Record<string, number|null>, links: Record<string, {step: number, output: string}>}>} */
  const steps = [];
  if (copied) steps.push({ program: LATENT_COLUMNS, params: { width, columns }, inputLengths: { from: cells * width }, links: {} });
  const at = steps.length;
  steps.push({
    program: GROUP_MEANS,
    params: programParams(resolved, groupsOf(shape)),
    inputLengths: copied ? { codes: cells } : { rows: cells * columns, codes: cells },
    links: copied ? { rows: { step: 0, output: 'latent' } } : {},
  });
  const rep = copied ? { step: 0, parts: { values: 'from' }, optional: {} } : { step: at, parts: { values: 'rows' }, optional: {} };
  return { steps, rep, at };
}

export const DENDROGRAM_KERNEL = Object.freeze({
  programs: Object.freeze([GROUP_MEANS, LATENT_COLUMNS]),

  /**
   * @param {{n_pcs: number|null, cor_method: string, linkage_method: string}} params - The method's options
   * @param {{cells: number, width: number, labelings: {groups: {key: string, categories: number|null}|null}}} shape - The
   *   cells of the scope, the columns the latent stores, and the labeling read (`resolve.js`)
   * @returns {{params: Object, seed: null, columns: {rep?: [number, number]}}}
   */
  resolve(params, shape) {
    const labeling = shape.labelings.groups;
    if (labeling === null || typeof labeling.key !== 'string') throw new ContractError('dendrogram-labeling', 'A dendrogram is of the groups of a labeling, and the plan names none.');
    const { n_pcs = null, cor_method, linkage_method } = params;
    if (n_pcs !== null && n_pcs > shape.width) throw new KernelRefusal('too-few-columns', { columns: shape.width, asked: n_pcs });
    if (labeling.categories !== null && labeling.categories < 2) throw new KernelRefusal('one-group', { groups: labeling.categories });
    const columns = n_pcs ?? shape.width;
    const resolved = {
      params: { groupby: labeling.key, n_pcs: columns, cor_method, linkage_method },
      seed: null,
      columns: columns < shape.width ? { rep: /** @type {[number, number]} */ ([0, columns]) } : {},
    };
    // The program's own check of its parameters and of a run of this size, before anything is read.
    shapeOf(GROUP_MEANS, programParams(resolved, groupsOf(shape)), { rows: shape.cells * columns, codes: shape.cells });
    return resolved;
  },

  /**
   * @param {{params: Object}} resolved
   * @param {{cells: number, labelings: {groups: {categories: number|null}}}} shape
   * @param {{rep?: {width: number|null}}} [fed] - The latent space a step of the run makes, with its columns
   */
  chain(resolved, shape, fed = {}) {
    const { steps, rep, at } = stepsOf(resolved, shape, fed);
    return {
      steps,
      takes: {
        groups: { step: at, parts: { codes: 'codes' }, optional: {} },
        rep,
      },
      // The arrays stored as they are handed over; the leaves and the colours, which name the categories and colours
      // in the record's lists, read into the page.
      gives: {
        dendrogram: { step: at, parts: { cells: 'cells', correlation: 'correlation', linkage: 'linkage', icoord: 'icoord', dcoord: 'dcoord' } },
      },
      reads: { leaves: { step: at, output: 'leaves' }, colors: { step: at, output: 'colors' }, leafColors: { step: at, output: 'leafColors' } },
    };
  },

  /**
   * scanpy's record (module overview): each list of scipy's dendrogram as scanpy keeps it, the categories by the
   * labeling read, in order.
   *
   * @param {{resolved: {params: Object}, inputs: {rep: {key: string}}, filled: Record<string, Record<string, any>>,
   *   arrays: Record<string, Record<string, any>>, read: Record<string, Int32Array>}} made
   */
  elements({ resolved, inputs, filled, arrays, read }) {
    const { params } = resolved;
    const categories = filled.groups.codes.categories;
    const groups = categories.length;
    const merges = [groups - 1, 4];
    const { dendrogram } = arrays;
    const leaves = Int32Array.from(read.leaves.subarray(0, groups));
    const ordered = Array.from(leaves, leaf => categories[leaf]);
    return {
      dendrogram: {
        value: {
          linkage: { $array: dendrogram.linkage, shape: merges },
          groupby: [params.groupby],
          use_rep: inputs.rep.key,
          cor_method: params.cor_method,
          linkage_method: params.linkage_method,
          categories_ordered: ordered,
          categories_idx_ordered: { $array: leaves, shape: [groups] },
          dendrogram_info: {
            icoord: { $array: dendrogram.icoord, shape: merges },
            dcoord: { $array: dendrogram.dcoord, shape: merges },
            ivl: ordered,
            leaves: { $array: Int32Array.from(leaves), shape: [groups] },
            color_list: Array.from(read.colors.subarray(0, groups - 1), color => DENDROGRAM_COLORS[color]),
            leaves_color_list: Array.from(read.leafColors.subarray(0, groups), color => DENDROGRAM_COLORS[color]),
          },
          correlation_matrix: { $array: dendrogram.correlation, shape: [groups, groups] },
        },
      },
    };
  },

  /**
   * @param {{resolved: {params: Object}, summaries: Array<Record<string, number>>}} made
   */
  summary({ resolved, summaries }) {
    const means = summaries[summaries.length - 1];
    return {
      cells: means.cells,
      groups: means.groups,
      n_pcs: resolved.params.n_pcs,
      height: means.height,
      non_finite: means.nonFinite,
    };
  },

  examples: Object.freeze([
    {
      name: 'a latent of 300 cells in 4 groups, Pearson and complete linkage',
      params: {},
      run: rng => ({
        shape: { cells: 300, width: 6, labelings: { groups: { key: 'clusters', categories: 4 } } },
        inputs: {
          rep: { key: 'X_pca', parts: { values: exampleLatent(rng, 300, 6) } },
          groups: { key: 'clusters', parts: { codes: Int32Array.from({ length: 300 }, (_, cell) => cell % 4) }, answers: { codes: { categories: ['a', 'b', 'c', 'd'] } } },
        },
      }),
    },
    {
      name: 'the first 3 of 6 columns, Kendall and average linkage, cells of no group',
      params: { n_pcs: 3, cor_method: 'kendall', linkage_method: 'average' },
      run: rng => ({
        shape: { cells: 240, width: 6, labelings: { groups: { key: 'cell_type', categories: 3 } } },
        inputs: {
          rep: { key: 'X_scvi', parts: { values: exampleLatent(rng, 240, 6) } },
          groups: { key: 'cell_type', parts: { codes: Int32Array.from({ length: 240 }, (_, cell) => (cell % 9 === 0 ? -1 : cell % 3)) }, answers: { codes: { categories: ['x', 'y', 'z'] } } },
        },
      }),
    },
  ]),
});

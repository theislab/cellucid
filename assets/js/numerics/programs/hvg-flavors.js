/**
 * @fileoverview Gene selection's flavours, one row each, said once: what a
 * flavour reads, how the pass sums it (`hvg-pass.js`), how the batches are
 * combined and the genes chosen (`hvg-select.js`), the options it reads, the
 * statistics it writes under scanpy's names, the one a gene must have to be a
 * candidate, the order it ranks genes by, and what its summary adds.
 *
 * What every flavour does alike is no row's: the genes in fewer cells than
 * Least cells of a gene (`min_cells`) are left out before its numbers, as
 * scanpy's `filter_genes` before its call. The others are fitted, binned,
 * modelled and ranked among themselves, and a gene left out has no
 * statistic.
 *
 * Everything else about a flavour follows from its row: the method's
 * choices and which of them a matrix of no counts rules out, the options a
 * form shows for it, the outputs a recipe writes, the kernel's recipe and
 * chain, and the programs' checks. A new flavour is a row here plus its
 * maths in the two programs (and its words in the method).
 *
 * Numbers only: the kernel imports this, so it is part of the method's kept
 * code. The flavours' words are the method's
 * (`app/compute/methods/highly-variable-genes.js`).
 *
 * @module numerics/programs/hvg-flavors
 */

import { ContractError } from '../../utils/errors.js';

/**
 * @typedef {Object} HvgFlavor - One flavour of gene selection
 * @property {string} id - scanpy's name (`flavor=`), or `deviance`
 * @property {boolean} needsCounts - It models counts: it reads them as they are, and a matrix that holds none is refused
 * @property {'norm'|'lognorm'|null} normalised - What it reads of counts that it does not model: normalised to the
 *   target, or normalised and log1p (null: it models the counts)
 * @property {boolean} log1pBack - It takes values that are not counts for log1p values, and reads them back through
 *   `expm1`, as scanpy does, unless they are known not to be log1p (else it reads them as stored)
 * @property {boolean} modelsTotals - Its model is of each cell's total over the genes kept, which the pass sums
 * @property {boolean} [fullest] - Its statistic grows with what a gene holds, so the genes it selects are nearly those
 *   that hold the most entries (measured: developer doc 40, prices); else they hold about their share
 * @property {'moments'|'clip'|'residuals'|'deviance'} pass - What the pass sums on top of the moments
 * @property {'seurat'|'cell_ranger'|null} dispersion - The dispersion rule of a flavour that selects by dispersion:
 *   seurat's log dispersion in equal-width bins, cell_ranger's in percentile bins
 * @property {'dispersion'|'ranks'|'sum'} combine - How the batches' numbers become the gene's: averaged dispersions,
 *   the median of the batches' places, the batches' sum
 * @property {boolean} cutoffs - With no number of genes it selects by the cut-offs of mean and dispersion (else it
 *   ranks, and takes the usual number)
 * @property {ReadonlyArray<string>} options - The options it reads beyond those every flavour reads (the number of
 *   genes, the cells a candidate is in, the batch key)
 * @property {string} statistic - The statistic a gene must have (a number) to be a candidate
 * @property {ReadonlyArray<string>} writes - The statistics it writes, by the method's output roles
 * @property {ReadonlyArray<string>} batchedWrites - Those it writes beside them with a batch key
 * @property {ReadonlyArray<{by: string, descending: boolean, batched?: boolean}>} order - The statistics it orders
 *   genes by, as scanpy sorts them (`batched`: only with a batch key)
 * @property {ReadonlyArray<string>} summary - The numbers its summary answers beyond those of every flavour
 */

/** The cut-offs a selection by them reads. */
export const CUTOFF_OPTIONS = Object.freeze(['min_mean', 'max_mean', 'min_disp', 'max_disp']);

/**
 * The genes a flavour that only ranks selects when told no number:
 * Single-cell Best Practices' 4,000. No other flavour and number tried finds
 * cell types better on every tissue (measured: developer doc 40, the first
 * analysis's defaults).
 */
export const USUAL_GENES = 4000;

/** The flavour the method's form calls Automatic: each run resolves it (`flavorOf`). */
export const AUTOMATIC_FLAVOR = 'auto';

/** @param {HvgFlavor} row */
const flavor = row => Object.freeze({
  ...row,
  options: Object.freeze([...row.options]),
  writes: Object.freeze([...row.writes]),
  batchedWrites: Object.freeze([...row.batchedWrites]),
  order: Object.freeze(row.order.map(key => Object.freeze({ ...key }))),
  summary: Object.freeze([...row.summary]),
});

/**
 * The flavours, in the order the method offers them after Automatic.
 *
 * @type {Readonly<Record<string, Readonly<HvgFlavor>>>}
 */
export const HVG_FLAVORS = Object.freeze({
  // scry's devianceFeatureSelection (Townes et al. 2019): Single-cell Best Practices' choice.
  deviance: flavor({
    id: 'deviance', needsCounts: true, normalised: null, log1pBack: false, modelsTotals: true, fullest: true,
    pass: 'deviance', dispersion: null, combine: 'sum', cutoffs: false, options: [],
    statistic: 'binomial_deviance', writes: ['binomial_deviance'], batchedWrites: [],
    order: [{ by: 'binomial_deviance', descending: true }], summary: [],
  }),
  // scanpy's experimental Pearson residuals (Lause, Berens & Kobak 2021).
  pearson_residuals: flavor({
    id: 'pearson_residuals', needsCounts: true, normalised: null, log1pBack: false, modelsTotals: true,
    pass: 'residuals', dispersion: null, combine: 'ranks', cutoffs: false, options: ['theta', 'clip'],
    statistic: 'residual_variances', writes: ['means', 'variances', 'residual_variances', 'highly_variable_rank'], batchedWrites: ['nbatches', 'intersection'],
    order: [{ by: 'nbatches', descending: true, batched: true }, { by: 'highly_variable_rank', descending: false }], summary: ['distinct_totals'],
  }),
  // scanpy's seurat_v3 (Stuart et al. 2019).
  seurat_v3: flavor({
    id: 'seurat_v3', needsCounts: true, normalised: null, log1pBack: false, modelsTotals: false,
    pass: 'clip', dispersion: null, combine: 'ranks', cutoffs: false, options: ['span'],
    statistic: 'variances_norm', writes: ['means', 'variances', 'variances_norm', 'highly_variable_rank'], batchedWrites: ['nbatches'],
    order: [{ by: 'highly_variable_rank', descending: false }, { by: 'nbatches', descending: true, batched: true }], summary: ['clipped'],
  }),
  // scanpy's seurat (Satija et al. 2015): bins of equal width, so it reads how many.
  seurat: flavor({
    id: 'seurat', needsCounts: false, normalised: 'norm', log1pBack: true, modelsTotals: false,
    pass: 'moments', dispersion: 'seurat', combine: 'dispersion', cutoffs: true, options: ['n_bins'],
    statistic: 'dispersions_norm', writes: ['means', 'dispersions', 'dispersions_norm'], batchedWrites: ['nbatches', 'intersection'],
    order: [{ by: 'nbatches', descending: true, batched: true }, { by: 'dispersions_norm', descending: true }], summary: [],
  }),
  // scanpy's cell_ranger (Zheng et al. 2017): bins at the means' percentiles, so it reads no number of bins.
  cell_ranger: flavor({
    id: 'cell_ranger', needsCounts: false, normalised: 'lognorm', log1pBack: false, modelsTotals: false,
    pass: 'moments', dispersion: 'cell_ranger', combine: 'dispersion', cutoffs: true, options: [],
    statistic: 'dispersions_norm', writes: ['means', 'dispersions', 'dispersions_norm'], batchedWrites: ['nbatches', 'intersection'],
    order: [{ by: 'nbatches', descending: true, batched: true }, { by: 'dispersions_norm', descending: true }], summary: ['merged_bins'],
  }),
});

/** The flavours' ids, in the table's order: a program names a flavour by its place here. */
export const HVG_FLAVOR_IDS = Object.freeze(Object.keys(HVG_FLAVORS));

/**
 * The row of flavour `id`; refused for any other value (Automatic too: a
 * recipe names the flavour it resolved).
 *
 * @param {unknown} id
 * @returns {Readonly<HvgFlavor>}
 */
export function flavorRow(id) {
  if (typeof id !== 'string' || !Object.hasOwn(HVG_FLAVORS, id)) throw new ContractError('hvg-flavor', `A gene selection's flavor is one of ${HVG_FLAVOR_IDS.join(', ')}, not ${JSON.stringify(id)}.`);
  return HVG_FLAVORS[id];
}

/**
 * The flavour a run reads for the one asked: itself, or for Automatic the
 * binomial deviance on counts (Single-cell Best Practices), and seurat on
 * values that are not counts, on a matrix whose values are not known, and
 * wherever cut-offs select (only seurat and cell_ranger select by them, and
 * seurat is scanpy's own default). The one place Automatic is resolved.
 *
 * @param {string} asked - A flavour, or `AUTOMATIC_FLAVOR`
 * @param {{holdsCounts: boolean|null, nTop: number|null}} read - Whether the matrix read holds counts; the genes asked
 *   (null: by cut-offs)
 * @returns {string}
 */
export function flavorOf(asked, { holdsCounts, nTop }) {
  if (asked !== AUTOMATIC_FLAVOR) return flavorRow(asked).id;
  return holdsCounts === true && nTop !== null ? 'deviance' : 'seurat';
}

/**
 * The statistics a recipe of flavour `id` writes, with or without a batch
 * key, by the method's output roles.
 *
 * @param {string} id
 * @param {boolean} batched
 * @returns {ReadonlyArray<string>}
 */
export function statisticsWritten(id, batched) {
  const row = flavorRow(id);
  return batched ? [...row.writes, ...row.batchedWrites] : row.writes;
}

/**
 * The keys flavour `id` orders genes by, with or without a batch key.
 *
 * @param {string} id
 * @param {boolean} batched
 * @returns {ReadonlyArray<{by: string, descending: boolean}>}
 */
export function orderOf(id, batched) {
  return flavorRow(id).order.filter(key => batched || key.batched !== true);
}

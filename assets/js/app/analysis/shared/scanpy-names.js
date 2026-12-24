/**
 * @fileoverview The tests, corrections and p-value conventions of Marker
 * genes and Differential expression, each with scanpy's name for it. The keys
 * are Cellucid's: what the options offer, the kernels take and a result's
 * metadata holds; `shared/rank-genes-groups.js` writes scanpy's record with
 * their values.
 *
 * Pure: importable in Node, a worker and the page.
 *
 * @module shared/scanpy-names
 */

/**
 * Cellucid's test (`metadata.method`) in scanpy's words (`params.method`).
 * Its keys are the tests the options offer (`options/marker-options.js`).
 */
export const SCANPY_METHODS = Object.freeze({
  wilcox: 'wilcoxon',
  ttest: 't-test',
  ttest_overestim_var: 't-test_overestim_var',
});

/**
 * Cellucid's multiple-testing correction (`metadata.correction`) in scanpy's
 * words (`params.corr_method`). Its keys are the corrections the options offer.
 */
export const SCANPY_CORRECTIONS = Object.freeze({
  bh: 'benjamini-hochberg',
  bonferroni: 'bonferroni',
});

/**
 * Cellucid's Wilcoxon p-value convention (`metadata.pConvention`) as scanpy's
 * `tie_correct`: ties count in the p-value and its score under every
 * convention but `normal`, scanpy's default (`operations/gene-statistics.js`
 * `rankSumComparison`). An exact p-value and its score are not scanpy's, and
 * the record says so beside it (`cellucid_pvals`). Its keys are the
 * conventions the options offer.
 */
export const SCANPY_TIE_CORRECT = Object.freeze({
  exact: true,
  normal: false,
  normal_tie: true,
});

/**
 * The Wilcoxon p-value convention of scanpy's defaults (`tie_correct=False`,
 * normal p-values): the forms' default (`options/marker-options.js`) and the
 * kernels' when a run names none (`operations/gene-statistics.js`), so a
 * record written from either reads as scanpy's own.
 */
export const DEFAULT_P_CONVENTION = 'normal';

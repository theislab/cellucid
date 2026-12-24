/**
 * @fileoverview The analytic Pearson residual of a count under a negative
 * binomial model with an overdispersion `θ` (Lause, Berens & Kobak,
 * "Analytic Pearson residuals for normalization of single-cell RNA-seq UMI
 * data", Genome Biology 22, 258, 2021; scanpy's
 * `experimental.pp.normalize_pearson_residuals`):
 * `(y − μ)/√(μ + μ²/θ)`, clipped to `[−clip, clip]`.
 *
 * One function for every program that reads residuals (gene selection's
 * `pearson_residuals` flavour, PCA on residuals), evaluated where it is
 * used: the residual of a cell with no entry is `pearsonResidual(0, μ, …)`.
 *
 * @module numerics/pass/pearson
 */

/**
 * How many different totals a price takes the cells to have (at most one a cell) until the run counts them. The residuals
 * of no count are summed a distinct total at a time, and totals are whole numbers: many cells share one, so their number
 * grows far slower than the cells' (developer doc 40, the prepare methods).
 */
export const DISTINCT_PRICED = 4096;

/**
 * The clipped Pearson residual of count `y` with expected value `mu`. An
 * expected value of 0 (a gene with no count, or a cell with none) gives 0.
 *
 * @param {number} y
 * @param {number} mu - `μ = s_c · p_g`, the cell's total times the gene's share
 * @param {number} theta - The overdispersion θ
 * @param {number} clip - Residuals beyond ±clip are clipped (scanpy's default is √cells)
 * @returns {number}
 */
export function pearsonResidual(y, mu, theta, clip) {
  if (mu === 0) return 0;
  const r = (y - mu) / Math.sqrt(mu + (mu * mu) / theta);
  if (r < -clip) return -clip;
  return r > clip ? clip : r;
}

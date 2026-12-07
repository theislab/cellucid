/**
 * @fileoverview limma-trend on counts, in two steps (the limma user's
 * guide's pipeline for counts; Law et al. 2014, Genome Biol 15:R29):
 * `tmmLogCpm`, edgeR's TMM factors on the samples' library sizes and log-CPM
 * with edgeR's prior on the effective libraries; then `limmaTrend`, limma's
 * `lmFit` of one coefficient and `eBayes(trend = TRUE)`. Pseudobulk
 * differential expression, their one caller, takes them with a step between
 * (a unit short of measured cells left out of a gene's fit, the genes no
 * cell expresses left out of the fit). Condition enrichment tests its
 * neighbourhoods with edgeR's quasi-likelihood test (`edger-ql.js`).
 *
 * Everything lies in the arrays the caller hands, one work for both steps:
 * nothing is made, so a kernel's unit may run them.
 *
 * @module numerics/linear-models/limma-trend
 */

import { logCpm, logCpmWorkLength, tmmNormFactors, tmmWorkLength } from './edger.js';
import { eBayes, lmFit, limmaWorkLength } from './limma.js';

/**
 * The values of the work `tmmLogCpm` and then `limmaTrend` take for `rows`
 * rows on `samples` samples and a design of `columns` columns (a work for
 * more serves fewer).
 *
 * @param {number} rows
 * @param {number} samples
 * @param {number} columns
 * @returns {number}
 */
export function limmaTrendWorkLength(rows, samples, columns) {
  return Math.max(tmmWorkLength(rows, samples), logCpmWorkLength(samples), limmaWorkLength(rows, samples, columns));
}

/**
 * edgeR's TMM factors of `rows` rows of counts by sample, then their
 * log-CPM on the effective library sizes (`edger.js`).
 *
 * @param {ArrayLike<number>} counts - rows × samples, row-major; finite, ≥ 0
 * @param {number} rows
 * @param {number} samples
 * @param {ArrayLike<number>} librarySizes - Each sample's library size (> 0)
 * @param {Float64Array} factors - Receives each sample's TMM factor
 * @param {Float64Array} values - rows × samples: receives the log-CPM
 * @param {Float64Array} work - `limmaTrendWorkLength` values at least
 * @param {Uint32Array} order - TMM's ranks' order: `numeric-order.js` `ascendingOrderScratch(rows).order` values at least
 * @param {Uint32Array} keys - `ascendingOrderScratch(rows).keys` values at least
 * @returns {number} TMM's reference sample (-1: none)
 * @throws {KernelRefusal} `TMM_REFUSALS`
 */
export function tmmLogCpm(counts, rows, samples, librarySizes, factors, values, work, order, keys) {
  const reference = tmmNormFactors(counts, rows, samples, librarySizes, factors, work, order, keys);
  logCpm(counts, rows, samples, librarySizes, factors, values, work);
  return reference;
}

/**
 * limma's `lmFit` of one coefficient and `eBayes(trend = TRUE)` of rows of
 * values by sample (NaN: not observed), left in `work` (`limma.js`
 * `LIMMA_ROW`, `LIMMA_VALUE`): per row its coefficient, `Amean`, moderated t
 * and p.
 *
 * @param {ArrayLike<number>} values - rows × samples, row-major
 * @param {number} rows
 * @param {number} samples
 * @param {ArrayLike<number>} design - samples × columns, row-major
 * @param {number} columns
 * @param {number} coefficient - The design's column tested
 * @param {Float64Array} work - `limmaTrendWorkLength` values at least
 * @throws {KernelRefusal} `LIMMA_REFUSALS`
 */
export function limmaTrend(values, rows, samples, design, columns, coefficient, work) {
  lmFit(values, rows, samples, design, columns, coefficient, work);
  eBayes(work, rows, samples, columns);
}

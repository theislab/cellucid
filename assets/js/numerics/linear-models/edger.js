/**
 * @fileoverview edgeR's normalization of samples of counts: TMM factors and
 * log-CPM (Robinson & Oshlack 2010, Genome Biol 11:R25; Robinson, McCarthy &
 * Smyth 2010, Bioinformatics 26:139), as pseudobulk differential expression
 * applies them to each sample's summed counts (`limma-trend.js`) and
 * condition enrichment its TMM factors to each sample's cells in a
 * neighbourhood (`../programs/abundance-test.js`).
 *
 * - `tmmNormFactors`: `edgeR::calcNormFactors(y, method = "TMM")`
 *   (`normLibSizes`, edgeR 4.10): rows with no count in any sample are left
 *   out; the reference sample is the one whose upper quartile over its
 *   library size is closest to the mean of them (or, when their median is
 *   under 1e-20, the one with the largest sum of square-root counts); each
 *   sample's factor is the weighted mean of its log-ratios to the reference
 *   (`logratioTrim` 0.3 of M trimmed, `sumTrim` 0.05 of A, weights the
 *   inverse of their asymptotic variances, `Acutoff` -1e10); the factors are
 *   scaled to a geometric mean of 1. It works in arrays the caller hands (a
 *   work of `tmmWorkLength` values, and the scratch of `numeric-order.js`
 *   `ascendingOrderInto` for `rows` values, which orders its ranks in linear
 *   time), so it makes nothing.
 * - `logCpm`: `edgeR::cpm(y, log = TRUE, prior.count = 2)` on the effective
 *   library sizes (library size × factor): `log2((y + p) / (L + 2p) · 10⁶)`,
 *   the prior `p = 2 · L / mean(L)` scaled by the library, so a row no sample
 *   counts has one value in every sample.
 *
 * Counts are rows × samples, row-major (a row's samples contiguous): genes
 * for pseudobulk, neighbourhoods for condition enrichment.
 *
 * Every number is pinned to edgeR 4.10.7 (R 4.5.3) at 1e-6 in
 * `tests/analysis-pseudobulk-limma.test.mjs`.
 *
 * @module numerics/linear-models/edger
 */

import { exp, log, log2, pow } from '../det-math.js';
import { ascendingOrderInto, ranksWithTies } from '../numeric-order.js';
import { medianInPlace, quantileLinear, sortInPlace } from '../order-stats.js';
import { KernelRefusal } from '../refusal.js';
import { rMean } from './limma.js';

/**
 * What TMM refuses of the data it is handed, each a `KernelRefusal` code its
 * caller words (`refusal.js`): a count that is negative, infinite or not a
 * number (`not-counts`), a sample whose library size is not above 0 or is
 * infinite (`library-not-positive`, its `sample`).
 */
export const TMM_REFUSALS = Object.freeze({
  notCounts: 'tmm-not-counts',
  libraryNotPositive: 'tmm-library-not-positive'
});

/** edgeR's prior count of `cpm(log = TRUE)`. */
export const LOG_CPM_PRIOR_COUNT = 2;

/** edgeR's `logratioTrim`: the share of log-ratios trimmed from each end. */
const LOGRATIO_TRIM = 0.3;
/** edgeR's `sumTrim`: the share of average log-abundances trimmed from each end. */
const SUM_TRIM = 0.05;
/** edgeR's `Acutoff`: an average log-abundance at or below it is left out. */
const A_CUTOFF = -1e10;

/*
 * The work's layout (`tmmWorkLength`): its first `max(rows, samples)`
 * values are where a column is sorted, a median selected and the values
 * ranked lie (`order-stats.js` and `ranksWithTies` read from index 0); then
 * the rows counted, each sample's upper quartile, the factors' logs, and per
 * row of a sample's comparison its log-ratio, average log-abundance,
 * variance, and the ranks of the first two.
 */
const frontLength = (rows, samples) => Math.max(rows, samples, 1);
const rowsCountedAt = (rows, samples) => frontLength(rows, samples);
const quartileAt = (rows, samples) => rowsCountedAt(rows, samples) + rows;
const logsAt = (rows, samples) => quartileAt(rows, samples) + samples;
const comparisonAt = (rows, samples) => logsAt(rows, samples) + samples;
const LOG_RATIO = 0;
const ABUNDANCE = 1;
const VARIANCE = 2;
const RANK_RATIO = 3;
const RANK_ABUNDANCE = 4;
const COMPARISON_ROWS = 5;

/**
 * The values of the work `tmmNormFactors` takes for `rows` rows of
 * `samples` samples. A work for more serves fewer.
 *
 * @param {number} rows
 * @param {number} samples
 * @returns {number}
 */
export function tmmWorkLength(rows, samples) {
  return comparisonAt(rows, samples) + COMPARISON_ROWS * rows;
}

/**
 * The ranks of the `n` values at `valuesAt` into the row at `ranksAt`: the
 * values copied to the work's front, their positions ordered by them, the
 * average ranks of ties.
 */
function rankRow(work, valuesAt, n, ranksAt, order, keys) {
  for (let i = 0; i < n; i++) work[i] = work[valuesAt + i];
  ascendingOrderInto(work, 0, n, order, keys);
  ranksWithTies(work, order, 0, n, work, ranksAt);
}

/**
 * edgeR's `.calcFactorTMM` of one sample against the reference.
 *
 * @returns {number}
 */
function tmmFactor(counts, samples, sample, reference, libraryOf, referenceLibrary, work, rowsCounted, used, comparison, rows, order, keys) {
  const nO = libraryOf;
  const nR = referenceLibrary;
  const logR = comparison + LOG_RATIO * rows;
  const absE = comparison + ABUNDANCE * rows;
  const variance = comparison + VARIANCE * rows;
  const rankM = comparison + RANK_RATIO * rows;
  const rankA = comparison + RANK_ABUNDANCE * rows;
  let n = 0;
  let largest = -Infinity;
  for (let k = 0; k < used; k++) {
    const row = work[rowsCounted + k];
    const obs = counts[row * samples + sample];
    const ref = counts[row * samples + reference];
    const m = log2((obs / nO) / (ref / nR));
    const a = (log2(obs / nO) + log2(ref / nR)) / 2;
    if (!Number.isFinite(m) || !Number.isFinite(a) || !(a > A_CUTOFF)) continue;
    work[logR + n] = m;
    work[absE + n] = a;
    work[variance + n] = (nO - obs) / nO / obs + (nR - ref) / nR / ref;
    largest = Math.max(largest, Math.abs(m));
    n += 1;
  }
  if (largest < 1e-6) return 1;
  const loL = Math.floor(n * LOGRATIO_TRIM) + 1;
  const hiL = n + 1 - loL;
  const loS = Math.floor(n * SUM_TRIM) + 1;
  const hiS = n + 1 - loS;
  rankRow(work, logR, n, rankM, order, keys);
  rankRow(work, absE, n, rankA, order, keys);
  let numerator = 0;
  let denominator = 0;
  for (let i = 0; i < n; i++) {
    const r = work[rankM + i];
    const s = work[rankA + i];
    if (!(r >= loL && r <= hiL && s >= loS && s <= hiS)) continue;
    const term = work[logR + i] / work[variance + i];
    const weight = 1 / work[variance + i];
    if (!Number.isNaN(term)) numerator += term;
    if (!Number.isNaN(weight)) denominator += weight;
  }
  let f = numerator / denominator;
  if (Number.isNaN(f)) f = 0;
  return pow(2, f);
}

/**
 * edgeR's TMM normalization factors, into `factors[0 … samples)`.
 *
 * @param {ArrayLike<number>} counts - rows × samples, row-major; finite, ≥ 0
 * @param {number} rows
 * @param {number} samples
 * @param {ArrayLike<number>} librarySizes - Each sample's library size (> 0)
 * @param {Float64Array} factors - Receives each sample's factor
 * @param {Float64Array} work - `tmmWorkLength(rows, samples)` values at least
 * @param {Uint32Array} order - `ascendingOrderScratch(rows).order` values at least
 * @param {Uint32Array} keys - `ascendingOrderScratch(rows).keys` values at least
 * @returns {number} The reference sample (-1: none, every factor 1: no row
 *   has a count, or one sample)
 * @throws {KernelRefusal} `TMM_REFUSALS`
 */
export function tmmNormFactors(counts, rows, samples, librarySizes, factors, work, order, keys) {
  if (counts.length < rows * samples) throw Object.assign(new RangeError('TMM counts are rows × samples'), { code: 'tmm-counts-shape' });
  if (librarySizes.length < samples) throw Object.assign(new RangeError('TMM needs one library size a sample'), { code: 'tmm-library-sizes' });
  if (work.length < tmmWorkLength(rows, samples) || order.length < 2 * rows || keys.length < 3 * rows) {
    throw Object.assign(new RangeError('The TMM work or order scratch is too short for its rows and samples'), { code: 'tmm-scratch-length' });
  }
  for (let i = 0; i < rows * samples; i++) {
    if (!(counts[i] >= 0) || counts[i] === Infinity) throw new KernelRefusal(TMM_REFUSALS.notCounts);
  }
  for (let s = 0; s < samples; s++) {
    if (!(librarySizes[s] > 0) || librarySizes[s] === Infinity) throw new KernelRefusal(TMM_REFUSALS.libraryNotPositive, { sample: s });
  }
  const rowsCounted = rowsCountedAt(rows, samples);
  let used = 0;
  for (let row = 0; row < rows; row++) {
    for (let s = 0; s < samples; s++) {
      if (counts[row * samples + s] > 0) {
        work[rowsCounted + used++] = row;
        break;
      }
    }
  }
  for (let s = 0; s < samples; s++) factors[s] = 1;
  if (used === 0 || samples === 1) return -1;
  // The reference: upper quartile over library size closest to their mean.
  const quartile = quartileAt(rows, samples);
  for (let s = 0; s < samples; s++) {
    for (let k = 0; k < used; k++) work[k] = counts[work[rowsCounted + k] * samples + s];
    sortInPlace(work, 0, used);
    work[quartile + s] = quantileLinear(work, used, 0.75) / librarySizes[s];
  }
  for (let s = 0; s < samples; s++) work[s] = work[quartile + s];
  let reference = 0;
  if (medianInPlace(work, samples) < 1e-20) {
    let best = -Infinity;
    for (let s = 0; s < samples; s++) {
      let sum = 0;
      for (let k = 0; k < used; k++) sum += Math.sqrt(counts[work[rowsCounted + k] * samples + s]);
      if (sum > best) {
        best = sum;
        reference = s;
      }
    }
  } else {
    const mean = rMean(work, quartile, samples);
    let best = Infinity;
    for (let s = 0; s < samples; s++) {
      const distance = Math.abs(work[quartile + s] - mean);
      if (distance < best) {
        best = distance;
        reference = s;
      }
    }
  }
  const comparison = comparisonAt(rows, samples);
  for (let s = 0; s < samples; s++) {
    factors[s] = tmmFactor(counts, samples, s, reference, librarySizes[s], librarySizes[reference], work, rowsCounted, used, comparison, rows, order, keys);
  }
  const logs = logsAt(rows, samples);
  for (let s = 0; s < samples; s++) work[logs + s] = log(factors[s]);
  const geometricMean = exp(rMean(work, logs, samples));
  for (let s = 0; s < samples; s++) factors[s] /= geometricMean;
  return reference;
}

/** The values of the work `logCpm` takes for `samples` samples: each one's prior and library's logarithm. */
export const logCpmWorkLength = samples => 2 * samples;

/**
 * edgeR's `cpm(log = TRUE, prior.count)` on the effective library sizes,
 * each sample's library size times its factor, into `out` (which may be
 * `counts` itself).
 *
 * @param {ArrayLike<number>} counts - rows × samples, row-major
 * @param {number} rows
 * @param {number} samples
 * @param {ArrayLike<number>} librarySizes - Each sample's library size
 * @param {ArrayLike<number>} factors - Each sample's normalization factor (`tmmNormFactors`)
 * @param {Float64Array} out - rows × samples, row-major
 * @param {Float64Array} work - `logCpmWorkLength(samples)` values at least
 * @param {number} [priorCount=LOG_CPM_PRIOR_COUNT]
 */
export function logCpm(counts, rows, samples, librarySizes, factors, out, work, priorCount = LOG_CPM_PRIOR_COUNT) {
  if (counts.length < rows * samples || out.length < rows * samples) throw Object.assign(new RangeError('log-CPM counts are rows × samples'), { code: 'log-cpm-counts-shape' });
  if (work.length < logCpmWorkLength(samples)) throw Object.assign(new RangeError('The log-CPM work is too short for its samples'), { code: 'log-cpm-work-length' });
  // Each sample's effective library, its prior, then the augmented library's logarithm, made once.
  for (let s = 0; s < samples; s++) work[samples + s] = librarySizes[s] * factors[s];
  scaledPriorCountsInto(work, samples, samples, priorCount, work, 0);
  for (let s = 0; s < samples; s++) work[samples + s] = log(work[samples + s] + 2 * work[s]);
  const logMillion = log(1e6);
  for (let row = 0; row < rows; row++) {
    const base = row * samples;
    for (let s = 0; s < samples; s++) {
      out[base + s] = (log(counts[base + s] + work[s]) - work[samples + s] + logMillion) / Math.LN2;
    }
  }
}

/**
 * edgeR's prior count scaled by library (`addPriorCount`): each sample's
 * `priorCount · L / mean(L)` of its effective library size L, into `out`
 * at `outAt`. The library is then `L + 2·prior`.
 *
 * @param {ArrayLike<number>} effective - Each sample's effective library size, at `effectiveAt`
 * @param {number} effectiveAt
 * @param {number} samples
 * @param {number} priorCount
 * @param {Float64Array} out
 * @param {number} outAt
 */
export function scaledPriorCountsInto(effective, effectiveAt, samples, priorCount, out, outAt) {
  let total = 0;
  for (let s = 0; s < samples; s++) total += effective[effectiveAt + s];
  const meanLibrary = total / samples;
  for (let s = 0; s < samples; s++) out[outAt + s] = (priorCount * effective[effectiveAt + s]) / meanLibrary;
}

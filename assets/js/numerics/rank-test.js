/**
 * @fileoverview The Wilcoxon rank-sum test and the fold change of a gene as
 * scanpy's `rank_genes_groups` gives them, once for the analyses
 * (`app/analysis/operations/gene-statistics.js`) and for a kernel's genes
 * (`programs/changed-genes.js`): the z of a rank sum, its two-sided normal
 * probability, and the log2 ratio of two means taken back from log1p.
 *
 * @module numerics/rank-test
 */

import { exp, expm1, log, log1p, log2 } from './det-math.js';
import { normalSurvival } from './special.js';

/** scanpy's `logfoldchanges` epsilon (`rank_genes_groups`). */
const LOG1P_FOLD_CHANGE_EPSILON = 1e-9;

/**
 * The z of a rank sum, scanpy's `scores`: `(R − n(N + 1)/2) / sqrt(n·m·(N + 1)/12 · f)`, told as how far the pairs
 * the group wins are from half of them (`U − n·m/2`, the same number). 0 where every value is tied.
 *
 * @param {number} above - `U`: the pairs of a cell of the group and one of the reference the group's is higher in, a tie
 *   counted half
 * @param {number} n - The group's cells
 * @param {number} m - The reference's
 * @param {number} [tieFactor] - `f`: 1 (scanpy's default, `tie_correct=False`), or `1 − Σ(t³ − t)/(N³ − N)`
 * @returns {number}
 */
export function rankSumZ(above, n, m, tieFactor = 1) {
  const sd = Math.sqrt((n * m * (n + m + 1) / 12) * tieFactor);
  return sd > 0 ? (above - (n * m) / 2) / sd : 0;
}

/**
 * The two-sided normal probability of a z, `2Φ(−|z|)`, with no continuity
 * correction: the p-value scanpy's `rank_genes_groups` gives a Wilcoxon
 * score, tie-corrected or not as the z was.
 *
 * @param {number} z
 * @returns {number}
 */
export function twoSidedNormalP(z) {
  if (Number.isNaN(z)) return NaN;
  return Math.min(1, 2 * normalSurvival(Math.abs(z)));
}

/**
 * The log2 ratio of two means of log1p values taken back from it, scanpy's
 * `logfoldchanges`: `log2((expm1(a) + 1e-9) / (expm1(b) + 1e-9))`, expm1 in
 * the base the values were logged with (`uns['log1p']['base']`, natural when
 * null). Where float64 cannot hold that ratio or its terms (a mean above
 * ~709 natural log units overflows expm1, as when a file records log1p over
 * values that are not logged), the same quantity is taken in log space, so
 * the result is the formula's finite value, never ±Infinity; it is NaN only
 * where the formula itself is (terms of opposite sign, or a zero term, from
 * negative means).
 *
 * @param {number} meanA
 * @param {number} meanB
 * @param {number|null} [base]
 * @returns {number}
 */
export function log2RatioOfLogged(meanA, meanB, base = null) {
  const scale = base === null ? 1 : log(base);
  const a = meanA * scale;
  const b = meanB * scale;
  const termA = expm1(a) + LOG1P_FOLD_CHANGE_EPSILON;
  const termB = expm1(b) + LOG1P_FOLD_CHANGE_EPSILON;
  const ratio = termA / termB;
  // scanpy's value wherever float64 holds it (two negative terms included).
  if (ratio > 0 && ratio < Infinity) return log2(ratio);
  if (!(termA > 0) || !(termB > 0)) return NaN;
  return (logExpm1PlusEpsilon(a, termA) - logExpm1PlusEpsilon(b, termB)) / Math.LN2;
}

/**
 * ln(expm1(y) + ε) for y > 0 without forming expm1(y) when it overflows:
 * ln(e^y − 1 + ε) = y + ln1p((ε − 1)·e^−y).
 *
 * @param {number} y
 * @param {number} term - expm1(y) + ε as float64 computed it
 * @returns {number}
 */
function logExpm1PlusEpsilon(y, term) {
  if (term < Infinity) return log(term);
  return y + log1p((LOG1P_FOLD_CHANGE_EPSILON - 1) * exp(-y));
}

/**
 * @fileoverview The tests between groups of values: Welch's t, Mann-Whitney
 * U, one-way ANOVA and Kruskal-Wallis, and those of groups that hold values
 * of the same samples: the paired t, Wilcoxon's signed ranks and Friedman's,
 * each its statistic, p-value and effect size. A test that cannot be made says why by a code
 * (`refused`), never in words: `statistical-tests.js` says them to a person,
 * and Composition (`composition-tests.js`) keeps the numbers alone.
 *
 * Pure (importable in Node and in a worker). The code fingerprint of
 * Composition covers this module (`scripts/kept-code-fingerprints.mjs`).
 *
 * @module analysis/stats/group-tests
 */

import {
  centredMoments,
  sampleMoments,
  computeRanksWithTies,
  mannWhitneyU,
  welchTTestFromMoments
} from '../operations/math-utils.js';
import { powerOfTwo } from '../../../numerics/det-math.js';
import { chiSquaredSurvival, fSurvival, normalSurvival, tTwoSidedP } from '../../../numerics/special.js';
import { isFiniteNumber } from '../../utils/number-utils.js';
import { ContractError } from '../../../utils/errors.js';
import { finiteValues } from './test-values.js';

/**
 * @typedef {'few-values'|'few-pairs'|'moments-not-finite'|'few-groups'|'few-groups-with-values'|'no-residual-df'|'constant'|'tied'} TestRefusal
 */

/**
 * @typedef {Object} GroupTest
 * @property {number} statistic - NaN when it could not be computed
 * @property {number} pValue
 * @property {number|null} effectSize
 * @property {number|[number, number]|null} df
 * @property {TestRefusal|null} refused - Why the test was not made
 */

/** A test that was not made. */
const refusal = (refused, df = null, statistic = NaN, pValue = NaN) => ({ statistic, pValue, effectSize: null, df, refused });

/**
 * Welch's t-test of two groups' finite values, with Cohen's d (null: no
 * variance within the groups to measure their difference by).
 *
 * @param {ArrayLike<number>} group1
 * @param {ArrayLike<number>} group2
 * @returns {GroupTest}
 */
export function welchTest(group1, group2) {
  const values1 = finiteValues(group1);
  const values2 = finiteValues(group2);
  const n1 = values1.length;
  const n2 = values2.length;
  if (n1 < 2 || n2 < 2) return refusal('few-values');

  // One moment pair per group, shared by the test and by Cohen's d: two passes
  // per group (`sampleMoments`).
  // One pivot for both groups (the first value): t and d take the
  // difference of the means less it, so a large common offset keeps its
  // digits.
  const pivot = values1[0];
  const { shifted: m1, variance: v1 } = sampleMoments(values1, pivot);
  const { shifted: m2, variance: v2 } = sampleMoments(values2, pivot);
  const { statistic, pValue, df } = welchTTestFromMoments(m1, v1, n1, m2, v2, n2);

  // Both groups being constant does *not* land here: a zero standard error with
  // equal means reports p = 1 and with unequal means reports p = 0. The only way
  // the Welch test yields a non-finite probability once both groups hold at least
  // two finite values is a sample moment that is itself not finite — a mean or a
  // variance that overflowed to Infinity on extreme-magnitude input.
  if (!isFiniteNumber(pValue)) return refusal('moments-not-finite', df, statistic, pValue);

  const pooledStd = Math.sqrt(((n1 - 1) * v1 + (n2 - 1) * v2) / (n1 + n2 - 2));
  const effectSize = pooledStd > 0
    ? (m1 - m2) / pooledStd
    : (m1 === m2 ? 0 : null);
  return { statistic, pValue, effectSize, df, refused: null };
}

/**
 * Mann-Whitney U of two groups' finite values, with the rank-biserial
 * correlation of the first against the second.
 *
 * Both samples non-empty, the probability is always finite: a share of
 * arrangements where it is exact, else a normal's of a positive tie-corrected
 * variance. A fully tied pool is the one case without that variance, and
 * every arrangement of it is equally extreme: 1.
 *
 * @param {ArrayLike<number>} group1
 * @param {ArrayLike<number>} group2
 * @returns {GroupTest & {exact: boolean}}
 */
export function rankSumTest(group1, group2) {
  const values1 = finiteValues(group1);
  const values2 = finiteValues(group2);
  if (values1.length < 1 || values2.length < 1) return { ...refusal('few-values'), exact: false };
  const { statistic, pValue, pValueMethod, u1 } = mannWhitneyU(values1, values2);
  return { statistic, pValue, effectSize: (2 * u1) / (values1.length * values2.length) - 1, df: null, refused: null, exact: pValueMethod === 'exact' };
}

/** The groups' finite values, those with any; null for fewer than two groups. */
function groupsWithValues(groups, name) {
  if (groups.length < 2) return null;
  return groups
    .map((group, index) => finiteValues(group, `${name} group ${index + 1}`))
    .filter(group => group.length > 0);
}

/**
 * One-way ANOVA of the groups' finite values, with eta-squared.
 *
 * @param {ArrayLike<number>[]} groups
 * @returns {GroupTest}
 */
export function varianceTest(groups) {
  if (!Array.isArray(groups)) {
    throw new ContractError('stats-anova-groups', 'One-way ANOVA groups must be an array');
  }
  const validGroups = groupsWithValues(groups, 'ANOVA');
  if (validGroups === null) return refusal('few-groups');
  if (validGroups.length < 2) return refusal('few-groups-with-values');

  // Group means less one pivot (the first value) and centered sums of
  // squares, as SciPy's f_oneway shifts the data: a large common offset
  // keeps its digits. And sizes.
  const pivot = validGroups[0][0];
  const groupMoments = validGroups.map(g => centredMoments(g, pivot));
  const groupMeans = groupMoments.map(moments => moments.shifted);
  const groupSizes = validGroups.map(g => g.length);
  const N = groupSizes.reduce((a, b) => a + b, 0);
  const firstValue = validGroups[0][0];
  let allValuesIdentical = true;
  for (const group of validGroups) {
    for (const value of group) {
      if (value !== firstValue) {
        allValuesIdentical = false;
        break;
      }
    }
    if (!allValuesIdentical) break;
  }

  // Grand mean less the pivot: the size-weighted group means
  let weighted = 0;
  for (let i = 0; i < validGroups.length; i++) weighted += groupSizes[i] * groupMeans[i];
  const grandMean = weighted / N;

  // Sum of squares between groups (SSB)
  let SSB = 0;
  for (let i = 0; i < validGroups.length; i++) {
    SSB += groupSizes[i] * ((groupMeans[i] - grandMean) * (groupMeans[i] - grandMean));
  }

  // Sum of squares within groups (SSW)
  let SSW = 0;
  for (const moments of groupMoments) SSW += moments.m2;

  // Degrees of freedom
  const dfB = validGroups.length - 1;
  const dfW = N - validGroups.length;
  if (dfW <= 0) return refusal('no-residual-df');

  // Mean squares
  const MSB = SSB / dfB;
  const MSW = SSW / dfW;
  if (allValuesIdentical || (MSW === 0 && MSB === 0)) return refusal('constant', [dfB, dfW]);

  const statistic = MSW > 0 ? MSB / MSW : Infinity;
  const SST = SSB + SSW;
  return { statistic, pValue: fSurvival(statistic, dfB, dfW), effectSize: SST > 0 ? SSB / SST : 0, df: [dfB, dfW], refused: null };
}

/**
 * Kruskal-Wallis H of the groups' finite values, with epsilon-squared.
 *
 * @param {ArrayLike<number>[]} groups
 * @returns {GroupTest}
 */
export function rankVarianceTest(groups) {
  if (!Array.isArray(groups)) {
    throw new ContractError('stats-kruskal-groups', 'Kruskal-Wallis groups must be an array');
  }
  const validGroups = groupsWithValues(groups, 'Kruskal-Wallis');
  if (validGroups === null) return refusal('few-groups');
  if (validGroups.length < 2) return refusal('few-groups-with-values');

  // Pool the values in group order. Concatenation order is what carries the
  // group label: the first group owns pooled positions [0, n0), the second
  // [n0, n0+n1), and so on — the same association a per-value `{v, group}`
  // record carried, without one object per observation.
  const groupSizes = validGroups.map(g => g.length);
  let N = 0;
  for (const size of groupSizes) N += size;

  const values = new Float64Array(N);
  let write = 0;
  for (let i = 0; i < validGroups.length; i++) {
    const group = validGroups[i];
    for (let j = 0; j < group.length; j++) values[write++] = group[j];
  }

  // Ranks and the tie term come from one ranking of the pooled sample. The tie
  // term is summed over the distinct values in first-occurrence order, as a
  // value-keyed count map enumerates them.
  const { ranks, tieTerm } = computeRanksWithTies(values);

  // Calculate rank sums for each group
  const rankSums = new Array(validGroups.length).fill(0);
  let read = 0;
  for (let i = 0; i < validGroups.length; i++) {
    const size = groupSizes[i];
    let sum = 0;
    for (let j = 0; j < size; j++) sum += ranks[read++];
    rankSums[i] = sum;
  }

  // H statistic
  let H = 0;
  for (let i = 0; i < validGroups.length; i++) {
    if (groupSizes[i] > 0) {
      H += (rankSums[i] * rankSums[i]) / groupSizes[i];
    }
  }
  H = (12 / (N * (N + 1))) * H - 3 * (N + 1);

  // Correct H for tied ranks. This is essential for zero-inflated expression
  // and categorical-like continuous fields where repeated values are common.
  const df = validGroups.length - 1;
  const tieCorrection = 1 - tieTerm / (N * N * N - N);
  if (!(tieCorrection > 0)) return refusal('tied', df);
  H /= tieCorrection;
  H = Math.max(0, H);

  // The p-value is the chi-squared approximation's.
  return { statistic: H, pValue: chiSquaredSurvival(H, df), effectSize: Math.min(1, Math.max(0, H / (N - 1))), df, refused: null };
}

/** The pairs of two groups' values, one a sample, where both are finite. */
function pairsOfValues(a, b) {
  const pairs = [];
  for (let i = 0; i < a.length; i++) if (isFiniteNumber(a[i]) && isFiniteNumber(b[i])) pairs.push([a[i], b[i]]);
  return pairs;
}

/**
 * Student's t-test of paired values `a[i] - b[i]`, with Cohen's d of the
 * differences (null: they do not vary, so there is nothing to measure their
 * mean by).
 *
 * @param {ArrayLike<number>} a - Each sample's value in the one group, NaN for none
 * @param {ArrayLike<number>} b - And in the other
 * @returns {GroupTest}
 */
export function pairedTest(a, b) {
  const differences = pairsOfValues(a, b).map(([one, other]) => one - other);
  if (differences.length < 2) return refusal('few-pairs');
  const { mean, variance, n } = sampleMoments(differences);
  const df = n - 1;
  if (!isFiniteNumber(mean) || !isFiniteNumber(variance)) return refusal('moments-not-finite', df);
  if (variance === 0) return mean === 0 ? { statistic: 0, pValue: 1, effectSize: 0, df, refused: null } : { statistic: Math.sign(mean) * Infinity, pValue: 0, effectSize: null, df, refused: null };
  const statistic = mean / Math.sqrt(variance / n);
  return { statistic, pValue: tTwoSidedP(statistic, df), effectSize: mean / Math.sqrt(variance), df, refused: null };
}

/**
 * The exact null distribution of the signed-rank statistic over the ranks
 * given: `counts[v]` the signs, of `2^ranks.length`, whose positive ranks
 * sum to `v / 2`. A mid-rank is a whole number of halves, so ties keep the
 * sums whole.
 */
function signedRankCounts(ranks) {
  const halves = Array.from(ranks, rank => 2 * rank);
  const max = halves.reduce((sum, rank) => sum + rank, 0);
  const counts = new Float64Array(max + 1);
  counts[0] = 1;
  for (const rank of halves) {
    for (let v = max; v >= rank; v--) counts[v] += counts[v - rank];
  }
  return counts;
}

/** The mid-ranks of the sizes of differences, 1 the smallest, and their tie term `Σ (t³ - t)`. */
function sizeRanks(differences) {
  const n = differences.length;
  const order = differences.map((value, index) => index).sort((x, y) => Math.abs(differences[x]) - Math.abs(differences[y]));
  const ranks = new Float64Array(n);
  let tieTerm = 0;
  for (let start = 0; start < n;) {
    let end = start + 1;
    while (end < n && Math.abs(differences[order[end]]) === Math.abs(differences[order[start]])) end++;
    const size = end - start;
    tieTerm += size * size * size - size;
    const rank = (start + 1 + end) / 2;
    for (let k = start; k < end; k++) ranks[order[k]] = rank;
    start = end;
  }
  return { ranks, tieTerm };
}

/** Fewer pairs than this take the signed-rank test's exact p-value, as R's `wilcox.test` does. */
const EXACT_BELOW_PAIRS = 50;

/**
 * Wilcoxon signed-rank test of paired values `a[i] - b[i]`, two-sided, as R
 * 4.6's `wilcox.test(a, b, paired = TRUE)` computes it: `V` the sum of the
 * ranks (mid-ranks for ties) of the positive differences. Below 50 pairs the
 * p-value is exact, over the signs the nonzero differences could have had
 * with the ranks they have; a zero difference is ranked with the others and
 * then left out (Pratt). From 50 on zero differences are dropped first, and
 * the p-value is the normal approximation with the tie correction of its
 * variance and a continuity correction. No difference but zeros: no test
 * (NaN), where R says p = 1 below 50 pairs.
 *
 * @param {ArrayLike<number>} a
 * @param {ArrayLike<number>} b
 * @returns {{statistic: number, pValue: number, effectSize: number, n: number, exact: boolean}} `effectSize`: the rank-biserial
 *   correlation of the pairs, the share of the ranks whose difference is above 0 less that of those below; `n`: the nonzero differences
 */
export function wilcoxonSignedRank(a, b) {
  const every = [];
  for (let i = 0; i < a.length; i++) {
    if (Number.isFinite(a[i]) && Number.isFinite(b[i])) every.push(a[i] - b[i]);
  }
  const d = every.filter(difference => difference !== 0);
  const n = d.length;
  const exact = n > 0 && every.length < EXACT_BELOW_PAIRS;
  if (n === 0) return { statistic: NaN, pValue: NaN, effectSize: NaN, n, exact };
  const { ranks, tieTerm } = exact
    ? { ranks: sizeRanks(every).ranks.filter((rank, i) => every[i] !== 0), tieTerm: 0 }
    : sizeRanks(d);
  let statistic = 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += ranks[i];
    if (d[i] > 0) statistic += ranks[i];
  }
  const effectSize = (2 * statistic) / sum - 1;
  if (exact) {
    const counts = signedRankCounts(ranks);
    const at = 2 * statistic;
    let lower = 0;
    for (let v = 0; v <= at; v++) lower += counts[v];
    let upper = 0;
    for (let v = at; v < counts.length; v++) upper += counts[v];
    return { statistic, pValue: Math.min(1, 2 * Math.min(lower, upper) / powerOfTwo(n)), effectSize, n, exact };
  }
  const mean = (n * (n + 1)) / 4;
  const sigma = Math.sqrt((n * (n + 1) * (2 * n + 1)) / 24 - tieTerm / 48);
  if (!(sigma > 0)) return { statistic, pValue: NaN, effectSize, n, exact };
  const centred = statistic - mean;
  const z = (centred - Math.sign(centred) * 0.5) / sigma;
  return { statistic, pValue: Math.min(1, 2 * normalSurvival(Math.abs(z))), effectSize, n, exact };
}

/**
 * Friedman's rank-sum test of several groups' values of the same samples, as
 * R's `friedman.test` computes it, with Kendall's W: each sample's values are
 * ranked among themselves, so what the samples differ by is out of it. The
 * samples without a value in one of the groups are left out.
 *
 * @param {ReadonlyArray<ArrayLike<number>>} groups - By group: each sample's value, NaN for none
 * @returns {GroupTest}
 */
export function friedmanTest(groups) {
  const k = groups.length;
  if (k < 2) return refusal('few-groups');
  const sums = new Float64Array(k);
  let samples = 0;
  let ties = 0;
  for (let sample = 0; sample < groups[0].length; sample++) {
    const own = groups.map(values => values[sample]);
    if (!own.every(isFiniteNumber)) continue;
    const { ranks, tieTerm } = computeRanksWithTies(own);
    for (let group = 0; group < k; group++) sums[group] += ranks[group];
    ties += tieTerm;
    samples += 1;
  }
  if (samples < 2) return refusal('few-pairs');
  const expected = (samples * (k + 1)) / 2;
  let squares = 0;
  for (const sum of sums) squares += (sum - expected) * (sum - expected);
  const spread = samples * k * (k + 1) - ties / (k - 1);
  const df = k - 1;
  if (!(spread > 0)) return refusal('tied', df);
  const statistic = (12 * squares) / spread;
  return { statistic, pValue: chiSquaredSurvival(statistic, df), effectSize: statistic / (samples * df), df, refused: null };
}

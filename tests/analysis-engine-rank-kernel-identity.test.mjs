/**
 * The analysis engine's rank and moment kernels were rewritten for speed. Speed
 * is not allowed to change an answer, so every one of them is pinned here against
 * a reference written straight from the definition of the statistic — not against
 * the implementation it replaced, and not against a rounded expectation.
 *
 * `Object.is` is the comparison throughout: these must be the same IEEE-754
 * doubles, not merely close ones.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  computeRanks,
  DistinctValueIndex,
  MAX_TABULATED_DISTINCT_VALUES,
  mannWhitneyU,
  sampleMoments,
  selectSorted,
  welchTTestFromMoments,
  mean,
  variance
} from '../assets/js/app/analysis/operations/math-utils.js';
import { computeCorrelation } from '../assets/js/app/analysis/operations/correlation.js';
import { computeDifferential } from '../assets/js/app/analysis/operations/two-group-tests.js';
import { kruskalWallis, mannWhitneyU as displayedMannWhitneyU, tTest } from '../assets/js/app/analysis/stats/statistical-tests.js';
import { computeStats as numberUtilsComputeStats } from '../assets/js/app/analysis/shared/number-utils.js';
import { MultiVariableAnalysis } from '../assets/js/app/analysis/stats/multi-variable-analysis.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { blocksOf, inMemoryMatrix } from '../assets/js/numerics/pass/blocks.js';
import { GENE_SCORE } from '../assets/js/numerics/programs/gene-score.js';
import { exp, log2, pow } from '../assets/js/numerics/det-math.js';
import { normalSurvival } from '../assets/js/numerics/special.js';
import { ExactRankSum } from '../assets/js/app/analysis/operations/exact-rank-sum.js';

// ---------------------------------------------------------------------------
// Deterministic generators
// ---------------------------------------------------------------------------

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Expression-shaped values: zero inflated and limited to `levels` distinct
 * steps, the shape of count-derived expression (few distinct values, mostly
 * zeros).
 */
function quantizedValues(length, seed, { dropout = 0.7, levels = 256 } = {}) {
  const random = mulberry32(seed);
  const values = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    values[i] = random() < dropout
      ? 0
      : Math.round(random() * (levels - 1)) * (6 / (levels - 1));
  }
  return values;
}

/** Values with essentially no ties, which is what a direct AnnData load gives. */
function continuousValues(length, seed) {
  const random = mulberry32(seed);
  const values = new Float32Array(length);
  for (let i = 0; i < length; i++) values[i] = random() * 10;
  return values;
}

// ---------------------------------------------------------------------------
// References, written from the definition of the statistic
// ---------------------------------------------------------------------------

/**
 * Mid-ranks by definition: sort the pooled values, and give every member of a
 * tie block the mean of the 1-based ranks that block occupies.
 */
function referenceMidRanks(values) {
  const n = values.length;
  const positions = Array.from({ length: n }, (_, index) => index);
  positions.sort((left, right) => {
    const a = values[left];
    const b = values[right];
    if (a === b) return left - right;
    return a < b ? -1 : 1;
  });

  const ranks = new Array(n);
  let start = 0;
  while (start < n) {
    let end = start + 1;
    while (end < n && values[positions[end]] === values[positions[start]]) end++;
    let rankSum = 0;
    for (let k = start; k < end; k++) rankSum += k + 1;
    const averageRank = rankSum / (end - start);
    for (let k = start; k < end; k++) ranks[positions[k]] = averageRank;
    start = end;
  }
  return ranks;
}

/** The exact p of a rank sum from every tie block, in ascending order. */
function referenceExactPValue(tieCounts, n1, rankSum1) {
  const exact = new ExactRankSum();
  for (const [, count] of [...tieCounts].sort((x, y) => x[0] - y[0])) exact.addBlock(count);
  return exact.test(n1, rankSum1).pValue;
}

/**
 * Mann-Whitney U from the rank-sum definition, using the reference mid-ranks:
 * under 50 values a side the exact null of the pooled tie blocks (its own
 * test, `analysis-exact-rank-sum`, holds it to R's and to counting), else
 * R's normal with the tie-corrected variance and the continuity correction.
 * Under the `exact` convention of differential expression, the exact null at
 * any size.
 */
function referenceMannWhitneyU(group1, group2, { convention = 'sample size' } = {}) {
  const n1 = group1.length;
  const n2 = group2.length;
  const pooled = new Array(n1 + n2);
  for (let i = 0; i < n1; i++) pooled[i] = group1[i];
  for (let i = 0; i < n2; i++) pooled[n1 + i] = group2[i];

  const ranks = referenceMidRanks(pooled);
  let rankSum1 = 0;
  for (let i = 0; i < n1; i++) rankSum1 += ranks[i];

  const tieCounts = new Map();
  for (const value of pooled) {
    tieCounts.set(value, (tieCounts.get(value) ?? 0) + 1);
  }
  let tieTerm = 0;
  for (const count of tieCounts.values()) {
    if (count > 1) tieTerm += count ** 3 - count;
  }

  const u1 = rankSum1 - (n1 * (n1 + 1)) / 2;
  const u2 = n1 * n2 - u1;
  const statistic = Math.min(u1, u2);
  if (convention === 'exact' || (n1 < 50 && n2 < 50)) {
    return { statistic, pValue: referenceExactPValue(tieCounts, n1, rankSum1), pValueMethod: 'exact', u1, u2 };
  }
  const n = n1 + n2;
  const variance = (n1 * n2 / 12) * (n + 1 - tieTerm / (n * (n - 1)));
  const z = Math.max(0, (Math.abs(statistic - (n1 * n2) / 2) - 0.5) / Math.sqrt(variance));
  return { statistic, pValue: variance > 0 ? Math.min(1, 2 * normalSurvival(z)) : 1, pValueMethod: 'asymptotic', u1, u2 };
}

/** Within `tolerance` of `expected`, relative to its size or to `floor`, whichever is larger. */
function assertRelative(actual, expected, tolerance, label, floor = Number.MIN_VALUE) {
  if (Object.is(actual, expected)) return;
  const relative = Math.abs(actual - expected) / Math.max(Math.abs(expected), floor);
  assert.ok(relative <= tolerance, `${label}: ${actual} vs ${expected} (relative ${relative})`);
}

/** Welch moments by definition: sample mean, then sample variance about it. */
function referenceMoments(values) {
  const n = values.length;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += values[i];
  const m = sum / n;
  let sumSquares = 0;
  for (let i = 0; i < n; i++) sumSquares += (values[i] - m) ** 2;
  return { mean: m, variance: sumSquares / (n - 1), n };
}

/** Kruskal-Wallis H by definition, tie-corrected. */
function referenceKruskalH(groups) {
  const pooled = [];
  const owner = [];
  groups.forEach((group, index) => {
    for (const value of group) {
      pooled.push(value);
      owner.push(index);
    }
  });
  const N = pooled.length;
  const ranks = referenceMidRanks(pooled);

  const rankSums = new Array(groups.length).fill(0);
  for (let i = 0; i < N; i++) rankSums[owner[i]] += ranks[i];

  let H = 0;
  for (let index = 0; index < groups.length; index++) {
    if (groups[index].length > 0) H += rankSums[index] ** 2 / groups[index].length;
  }
  H = (12 / (N * (N + 1))) * H - 3 * (N + 1);

  const tieCounts = new Map();
  for (const value of pooled) tieCounts.set(value, (tieCounts.get(value) ?? 0) + 1);
  let tieTerm = 0;
  for (const count of tieCounts.values()) {
    if (count > 1) tieTerm += count ** 3 - count;
  }
  const correction = 1 - tieTerm / (N ** 3 - N);
  if (!(correction > 0)) return null;
  return Math.max(0, H / correction);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('Mann-Whitney U equals the rank-sum definition on both rank strategies', () => {
  // The kernel tabulates distinct values when there are few of them and sorts
  // and merges when there are many. Both are exercised: quantized data stays
  // far under the tabulation bound, and the continuous shapes below blow past
  // it, so a defect confined to one strategy cannot hide.
  let comparisons = 0;
  for (let trial = 0; trial < 900; trial++) {
    const random = mulberry32(trial + 1);
    const n1 = 1 + Math.floor(random() * 80);
    const n2 = 1 + Math.floor(random() * 80);
    const levels = 2 + Math.floor(random() * 12);
    const group1 = quantizedValues(n1, trial * 2 + 7, { dropout: random() * 0.8, levels });
    const group2 = quantizedValues(n2, trial * 2 + 8, { dropout: random() * 0.8, levels });

    const actual = mannWhitneyU(group1, group2);
    const expected = referenceMannWhitneyU(group1, group2);
    for (const key of ['statistic', 'pValue', 'pValueMethod', 'u1', 'u2']) {
      assert.ok(
        Object.is(actual[key], expected[key]),
        `trial ${trial} ${key}: ${actual[key]} !== ${expected[key]}`
      );
    }
    comparisons++;
  }
  assert.equal(comparisons, 900);

  // High-cardinality inputs take the sort-and-merge strategy.
  for (const size of [200, 5000]) {
    const group1 = continuousValues(size, size + 11);
    const group2 = continuousValues(Math.floor(size * 0.6), size + 12);
    const actual = mannWhitneyU(group1, group2);
    const expected = referenceMannWhitneyU(group1, group2);
    for (const key of ['statistic', 'pValue', 'pValueMethod', 'u1', 'u2']) {
      assert.ok(
        Object.is(actual[key], expected[key]),
        `continuous ${size} ${key}: ${actual[key]} !== ${expected[key]}`
      );
    }
  }

  // Realistic expression scale: half a panel's worth of cells per side.
  const large1 = quantizedValues(60_000, 991);
  const large2 = quantizedValues(40_000, 992, { dropout: 0.5 });
  const largeActual = mannWhitneyU(large1, large2);
  const largeExpected = referenceMannWhitneyU(large1, large2);
  for (const key of ['statistic', 'pValue', 'pValueMethod', 'u1', 'u2']) {
    assert.ok(
      Object.is(largeActual[key], largeExpected[key]),
      `large ${key}: ${largeActual[key]} !== ${largeExpected[key]}`
    );
  }
});

test('Mann-Whitney U is container-agnostic: Array and TypedArray agree exactly', () => {
  // `statistical-tests` filters to a boxed Array when a value is non-finite and
  // passes the TypedArray straight through when none is. Both must rank alike.
  for (let trial = 0; trial < 120; trial++) {
    const typed1 = quantizedValues(37 + trial, trial + 41);
    const typed2 = quantizedValues(29 + trial, trial + 42, { dropout: 0.4 });
    const boxed1 = Array.from(typed1);
    const boxed2 = Array.from(typed2);
    const fromTyped = mannWhitneyU(typed1, typed2);
    const fromBoxed = mannWhitneyU(boxed1, boxed2);
    for (const key of ['statistic', 'pValue', 'pValueMethod', 'u1', 'u2']) {
      assert.ok(
        Object.is(fromTyped[key], fromBoxed[key]),
        `trial ${trial} ${key}: ${fromTyped[key]} !== ${fromBoxed[key]}`
      );
    }
  }
});

test('computeRanks equals mid-ranks by definition on both rank strategies', () => {
  for (let trial = 0; trial < 500; trial++) {
    const random = mulberry32(trial + 301);
    const length = 1 + Math.floor(random() * 120);
    const levels = 2 + Math.floor(random() * 10);
    const values = quantizedValues(length, trial + 302, { dropout: random() * 0.9, levels });
    const actual = computeRanks(values);
    const expected = referenceMidRanks(values);
    assert.equal(actual.length, expected.length);
    for (let i = 0; i < length; i++) {
      assert.ok(
        Object.is(actual[i], expected[i]),
        `trial ${trial} rank ${i}: ${actual[i]} !== ${expected[i]}`
      );
    }
  }

  // Over the tabulation bound, so the index-sort strategy answers.
  const continuous = continuousValues(9000, 777);
  const actual = computeRanks(continuous);
  const expected = referenceMidRanks(continuous);
  for (let i = 0; i < continuous.length; i++) {
    assert.ok(Object.is(actual[i], expected[i]), `continuous rank ${i}`);
  }

  // Ranks are a typed array: no boxed number per value.
  assert.ok(computeRanks([5]) instanceof Float64Array);
  assert.deepEqual(Array.from(computeRanks([])), []);
  assert.deepEqual(Array.from(computeRanks([5])), [1]);
  assert.deepEqual(Array.from(computeRanks([2, 2, 2, 2])), [2.5, 2.5, 2.5, 2.5]);
});

test('sample moments equal the two-pass definition and drive Welch unchanged', () => {
  for (let trial = 0; trial < 400; trial++) {
    const random = mulberry32(trial + 601);
    const n1 = 2 + Math.floor(random() * 90);
    const n2 = 2 + Math.floor(random() * 90);
    const group1 = quantizedValues(n1, trial + 602, { dropout: random() * 0.7 });
    const group2 = quantizedValues(n2, trial + 603, { dropout: random() * 0.7 });

    const momentsA = sampleMoments(group1);
    const referenceA = referenceMoments(group1);
    assert.ok(Object.is(momentsA.mean, referenceA.mean), `trial ${trial} mean`);
    assert.ok(Object.is(momentsA.variance, referenceA.variance), `trial ${trial} variance`);
    // The standalone helpers must not have drifted from the fused pair.
    assert.ok(Object.is(momentsA.mean, mean(group1)), `trial ${trial} mean vs mean()`);
    assert.ok(
      Object.is(momentsA.variance, variance(group1, 1)),
      `trial ${trial} variance vs variance()`
    );

    const momentsB = sampleMoments(group2);
    const expected = welchTTestFromMoments(
      referenceA.mean, referenceA.variance, n1,
      referenceMoments(group2).mean, referenceMoments(group2).variance, n2
    );
    // The Welch test subtracts the means less one pivot (the first value): the
    // definition's numbers to their last bits.
    const actual = tTest(group1, group2);
    assertRelative(actual.statistic, expected.statistic, 1e-12, `trial ${trial} welch statistic`, 1);
    assertRelative(actual.df, expected.df, 1e-12, `trial ${trial} welch df`);
    assertRelative(actual.pValue, expected.pValue, 1e-9, `trial ${trial} welch p`);
    assert.ok(Object.is(momentsB.mean, referenceMoments(group2).mean));
  }

  assert.ok(Number.isNaN(sampleMoments([]).mean));
  assert.ok(Number.isNaN(sampleMoments([]).variance));
  assert.equal(sampleMoments([4]).mean, 4);
  assert.ok(Number.isNaN(sampleMoments([4]).variance));
});

test("Welch's t-test wrapper reports the same statistic, p and Cohen's d", () => {
  for (let trial = 0; trial < 200; trial++) {
    const group1 = quantizedValues(20 + trial, trial + 811);
    const group2 = quantizedValues(15 + trial, trial + 812, { dropout: 0.4 });
    const displayed = tTest(group1, group2);
    const referenceA = referenceMoments(group1);
    const referenceB = referenceMoments(group2);
    const core = welchTTestFromMoments(
      referenceA.mean, referenceA.variance, group1.length,
      referenceB.mean, referenceB.variance, group2.length
    );
    // The wrapper subtracts the means less one pivot.
    assertRelative(displayed.statistic, core.statistic, 1e-12, `trial ${trial} t`, 1);
    assertRelative(displayed.pValue, core.pValue, 1e-9, `trial ${trial} p`);
    assertRelative(displayed.df, core.df, 1e-12, `trial ${trial} df`);

    const n1 = group1.length;
    const n2 = group2.length;
    const pooledStd = Math.sqrt(
      ((n1 - 1) * referenceA.variance + (n2 - 1) * referenceB.variance) / (n1 + n2 - 2)
    );
    const expectedD = pooledStd > 0
      ? (referenceA.mean - referenceB.mean) / pooledStd
      : (referenceA.mean === referenceB.mean ? 0 : null);
    if (expectedD === null) assert.equal(displayed.effectSize, null, `trial ${trial} cohen d`);
    else assertRelative(displayed.effectSize, expectedD, 1e-12, `trial ${trial} cohen d`, 1);
  }
});

test('Kruskal-Wallis H equals the tie-corrected definition', () => {
  for (let trial = 0; trial < 500; trial++) {
    const random = mulberry32(trial + 1201);
    const groupCount = 2 + Math.floor(random() * 3);
    const levels = 2 + Math.floor(random() * 8);
    const groups = [];
    for (let index = 0; index < groupCount; index++) {
      groups.push(
        quantizedValues(1 + Math.floor(random() * 50), trial * 11 + index + 3, {
          dropout: random() * 0.8,
          levels
        })
      );
    }
    const actual = kruskalWallis(groups);
    const expected = referenceKruskalH(groups.map(group => Array.from(group)));
    if (expected === null) {
      assert.ok(Number.isNaN(actual.statistic), `trial ${trial} fully tied`);
    } else {
      assert.ok(
        Object.is(actual.statistic, expected),
        `trial ${trial} H: ${actual.statistic} !== ${expected}`
      );
    }
  }
});

test('selectSorted returns the element at each requested sorted position', () => {
  // Exercised in both strategies: quantized inputs stay under the tabulation
  // bound, continuous inputs blow past it.
  for (let trial = 0; trial < 300; trial++) {
    const random = mulberry32(trial + 2501);
    const length = 1 + Math.floor(random() * 3000);
    const values = random() < 0.5
      ? quantizedValues(length, trial + 2502, { dropout: random() * 0.9 })
      : continuousValues(length, trial + 2503);
    const sorted = [...values].sort((a, b) => a - b);
    const positions = [
      0,
      length - 1,
      Math.floor(length * 0.25),
      Math.floor(length * 0.5),
      Math.floor(length * 0.75),
      Math.max(0, Math.floor(length * 0.5) - 1)
    ];
    const selected = selectSorted(values, positions);
    assert.equal(selected.length, positions.length);
    for (let i = 0; i < positions.length; i++) {
      assert.ok(
        Object.is(selected[i], sorted[positions[i]]),
        `trial ${trial} position ${positions[i]}: ${selected[i]} !== ${sorted[positions[i]]}`
      );
    }
  }

  assert.deepEqual(selectSorted([3, 1, 2], []), []);
  assert.deepEqual(selectSorted([3, 1, 2], [0, 1, 2]), [1, 2, 3]);
  // Positions may be requested in any order, and repeated.
  assert.deepEqual(selectSorted([9, 4, 7, 4], [3, 0, 0]), [9, 4, 4]);
});

test('number-utils computeStats median equals the boxed-sort definition', () => {
  for (let trial = 0; trial < 200; trial++) {
    const random = mulberry32(trial + 1701);
    const length = 1 + Math.floor(random() * 1500);
    const values = quantizedValues(length, trial + 1702, { dropout: random() * 0.9 });
    const boxed = [...values].sort((a, b) => a - b);
    const middle = Math.floor(length / 2);
    const expectedMedian = length % 2 === 0
      ? (boxed[middle - 1] + boxed[middle]) / 2
      : boxed[middle];
    const actual = numberUtilsComputeStats(values);
    assert.ok(
      Object.is(actual.median, expectedMedian),
      `trial ${trial} median: ${actual.median} !== ${expectedMedian}`
    );
  }

  for (const length of [501, 4000, 9001]) {
    const values = continuousValues(length, length + 1791);
    const boxed = [...values].sort((a, b) => a - b);
    const middle = Math.floor(length / 2);
    const expectedMedian = length % 2 === 0
      ? (boxed[middle - 1] + boxed[middle]) / 2
      : boxed[middle];
    assert.ok(
      Object.is(numberUtilsComputeStats(values).median, expectedMedian),
      `continuous ${length} median`
    );
  }
});

test('differential expression reports the same numbers through the operation handler', () => {
  for (let trial = 0; trial < 200; trial++) {
    const random = mulberry32(trial + 1901);
    const groupAValues = quantizedValues(2 + Math.floor(random() * 200), trial + 1902);
    const groupBValues = quantizedValues(2 + Math.floor(random() * 200), trial + 1903, {
      dropout: 0.5
    });
    for (const method of ['wilcox', 'ttest']) {
      const result = computeDifferential({ groupAValues, groupBValues, method, pConvention: 'exact' });
      const referenceA = referenceMoments(groupAValues);
      const referenceB = referenceMoments(groupBValues);
      assert.ok(Object.is(result.meanA, referenceA.mean), `trial ${trial} meanA`);
      assert.ok(Object.is(result.meanB, referenceB.mean), `trial ${trial} meanB`);
      assert.ok(
        Object.is(
          result.log2FoldChange,
          log2((referenceA.mean + 0.01) / (referenceB.mean + 0.01))
        ),
        `trial ${trial} log2FC`
      );
      const expected = method === 'wilcox'
        ? referenceMannWhitneyU(groupAValues, groupBValues, { convention: 'exact' })
        : welchTTestFromMoments(
            referenceA.mean, referenceA.variance, groupAValues.length,
            referenceB.mean, referenceB.variance, groupBValues.length
          );
      if (method === 'wilcox') {
        assert.ok(Object.is(result.pValue, expected.pValue), `trial ${trial} ${method} p`);
        assert.ok(Object.is(result.statistic, expected.statistic), `trial ${trial} ${method} statistic`);
      } else {
        // Welch's sums of squares add the zeros' terms in one product (O(nnz)):
        // t to its last bits; p through the incomplete beta,
        // whose continued fraction stops within 1e-10.
        assertRelative(result.statistic, expected.statistic, 1e-12, `trial ${trial} ${method} statistic`);
        assertRelative(result.pValue, expected.pValue, 1e-9, `trial ${trial} ${method} p`);
      }
      assert.equal(result.nA, groupAValues.length);
      assert.equal(result.nB, groupBValues.length);
    }
  }
});

test('Spearman correlation still ranks through the shared kernel', () => {
  for (let trial = 0; trial < 120; trial++) {
    const xValues = quantizedValues(300 + trial, trial + 2101);
    const yValues = quantizedValues(300 + trial, trial + 2102, { dropout: 0.4 });
    const result = computeCorrelation({ xValues, yValues, method: 'spearman' });

    const xRanks = referenceMidRanks(xValues);
    const yRanks = referenceMidRanks(yValues);
    // Pearson on the ranks, from centered two-pass moments.
    const n = xRanks.length;
    let sx = 0, sy = 0;
    for (let i = 0; i < n; i++) {
      sx += xRanks[i];
      sy += yRanks[i];
    }
    const meanX = sx / n;
    const meanY = sy / n;
    let sxx = 0, syy = 0, sxy = 0;
    for (let i = 0; i < n; i++) {
      const dx = xRanks[i] - meanX;
      const dy = yRanks[i] - meanY;
      sxx += dx * dx;
      syy += dy * dy;
      sxy += dx * dy;
    }
    const expected = sxx > 0 && syy > 0
      ? Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)))
      : 0;
    assert.ok(Object.is(result.r, expected), `trial ${trial} r: ${result.r} !== ${expected}`);
  }
});

test('the displayed Mann-Whitney wrapper still filters non-finite values', () => {
  // The kernel is documented as accepting finite values only, and the wrapper is
  // what guarantees that. If the wrapper ever stopped filtering, this changes.
  const withNaN = displayedMannWhitneyU([0, 1, NaN], [2, 3]);
  const withoutNaN = displayedMannWhitneyU([0, 1], [2, 3]);
  assert.ok(Object.is(withNaN.pValue, withoutNaN.pValue));
  assert.ok(Object.is(withNaN.statistic, withoutNaN.statistic));

  const withInfinity = displayedMannWhitneyU([0, 1, Infinity], [2, 3]);
  assert.ok(Object.is(withInfinity.pValue, withoutNaN.pValue));
});

test('numeric array validation still rejects every non-numeric container', () => {
  // TypedArray inputs do not walk every element, so the rejections that scan
  // would provide are proven here.
  const holed = new Array(4);
  holed[0] = 1;
  holed[1] = 2;
  holed[3] = 4;
  assert.throws(() => tTest(holed, [1, 2, 3, 4]), { code: 'stats-numeric-values' });
  assert.throws(() => tTest([1, 2, '3', 4], [1, 2, 3, 4]), { code: 'stats-numeric-values' });
  assert.throws(
    () => tTest(new BigInt64Array([1n, 2n, 3n]), [1, 2, 3]),
    { code: 'stats-numeric-values' }
  );
  assert.throws(
    () => tTest(new BigUint64Array([1n, 2n, 3n]), [1, 2, 3]),
    { code: 'stats-numeric-values' }
  );
  assert.throws(() => tTest(new DataView(new ArrayBuffer(8)), [1, 2, 3]), { code: 'stats-numeric-array' });
  assert.throws(() => tTest({ length: 3 }, [1, 2, 3]), { code: 'stats-numeric-array' });

  // And the accepted containers stay accepted.
  assert.equal(typeof tTest(new Float32Array([1, 2, 3]), [4, 5, 6]).pValue, 'number');
  assert.equal(typeof tTest(new Int16Array([1, 2, 3]), [4, 5, 6]).pValue, 'number');
  assert.equal(typeof tTest([1, 2, 3], [4, 5, 6]).pValue, 'number');
});

test('DistinctValueIndex numbers values exactly as SameValueZero keys would', () => {
  const index = new DistinctValueIndex();
  const seen = new Map();
  const random = mulberry32(5);
  for (let i = 0; i < 20000; i++) {
    const value = i % 7 === 0
      ? 0
      : (i % 11 === 0 ? -0 : Math.fround(Math.floor(random() * 300) / 7));
    const number = index.numberOf(value);
    if (!seen.has(value)) seen.set(value, seen.size);
    assert.equal(number, seen.get(value));
    assert.ok(Object.is(index.values[number] === value, true));
  }
  assert.equal(index.size, seen.size);

  // The bound is exact: the value past it is refused, earlier ones still map.
  const bounded = new DistinctValueIndex();
  for (let i = 0; i < MAX_TABULATED_DISTINCT_VALUES; i++) {
    assert.equal(bounded.numberOf(i + 0.5), i);
  }
  assert.equal(bounded.numberOf(-1), -1);
  assert.equal(bounded.numberOf(10.5), 10);

  // Every number once, in its value's order, for few values and many, in single and double precision.
  for (const [count, rounded] of [[1, Math.fround], [40, Math.fround], [MAX_TABULATED_DISTINCT_VALUES, Math.fround], [MAX_TABULATED_DISTINCT_VALUES, Number]]) {
    const mixed = new DistinctValueIndex();
    mixed.numberOf(-0);
    while (mixed.size < count) mixed.numberOf(rounded((random() - 0.5) * 9));
    const order = mixed.ascendingNumbers();
    assert.deepEqual([...order], Array.from({ length: count }, (_, n) => n).sort((a, b) => mixed.values[a] - mixed.values[b]));
  }
});

test('signature median scores and their statistics equal the sort-based definition', async () => {
  const cellCount = 3000;
  const genes = Array.from({ length: 13 }, (_, g) => `GENE${g}`);
  const random = mulberry32(31);
  const cellIndices = Uint32Array.from({ length: cellCount }, (_, i) => i * 2);
  const pointCount = 2 * cellCount;
  const pageValues = {};
  const columns = [];
  for (const [g, gene] of genes.entries()) {
    const values = quantizedValues(cellCount, Math.floor(random() * 1e9), { levels: 16 });
    // A few missing measurements, so the per-cell sample size varies.
    for (let i = 0; i < cellCount; i += 97) values[i] = NaN;
    pageValues[gene] = values;
    const column = new Float32Array(pointCount);
    cellIndices.forEach((cell, i) => { column[cell] = values[i]; });
    // Every other gene as its sparse entries.
    if (g % 2 === 0) {
      columns.push(column);
    } else {
      const indices = [];
      for (let cell = 0; cell < pointCount; cell++) if (column[cell] !== 0) indices.push(cell);
      columns.push({
        length: pointCount,
        indices: Uint32Array.from(indices),
        values: Float32Array.from(indices, cell => column[cell]),
      });
    }
  }

  // The per-cell medians as the gene score's program makes them (the scores Gene signature reads), over the page's
  // cells, read as a stream of the set's genes by cells; then the analysis's statistics of them.
  const entriesOf = column => (ArrayBuffer.isView(column)
    ? Array.from(column, (value, cell) => [cell, value]).filter(([, value]) => value !== 0)
    : Array.from(column.indices, (cell, k) => [cell, column.values[k]]));
  const indptr = [0];
  const indices = [];
  const data = [];
  for (const column of columns) {
    for (const [cell, value] of entriesOf(column)) {
      indices.push(cell);
      data.push(value);
    }
    indptr.push(indices.length);
  }
  const matrix = inMemoryMatrix({ format: 'csc', shape: [pointCount, genes.length], indptr, indices, data });
  const scope = Int32Array.from(cellIndices);
  const { outputs } = runInline(GENE_SCORE, {
    params: { flavor: 'median', values: 'stored' },
    inputs: {
      X: blocksOf(matrix, { scope, genes: Int32Array.from(genes.keys()) }),
      scopeRow: new Uint32Array(0),
      totals: new Float64Array(0),
      setGenes: Int32Array.from(genes.keys()),
    },
  });
  const analysis = Object.create(MultiVariableAnalysis.prototype);
  analysis._computeManager = null;
  const pageCells = Uint32Array.from({ length: cellCount }, (_, i) => i);
  const { sets: [{ pages: [result] }] } = await analysis.signatureOfScores({
    sets: [{ name: 'S', genes, controlGenes: [], constantGenes: [], scores: outputs.score }],
    groups: [{ pageId: 'page-A', pageName: 'Page A', cellIndices: pageCells }],
  });

  const expected = new Float32Array(cellCount);
  for (let cell = 0; cell < cellCount; cell++) {
    const sample = genes
      .map(gene => pageValues[gene][cell])
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    const middle = Math.floor(sample.length / 2);
    expected[cell] = sample.length === 0
      ? NaN
      : (sample.length % 2 === 0
        ? (sample[middle - 1] + sample[middle]) / 2
        : sample[middle]);
  }
  assert.deepEqual(
    new Uint32Array(result.scores.buffer),
    new Uint32Array(expected.buffer)
  );

  const finite = Array.from(expected).filter(Number.isFinite).sort((a, b) => a - b);
  const middle = Math.floor(finite.length / 2);
  const expectedMedian = finite.length % 2 === 0
    ? (finite[middle - 1] + finite[middle]) / 2
    : finite[middle];
  assert.ok(Object.is(result.statistics.median, expectedMedian));
  assert.equal(result.statistics.count, finite.length);
  assert.ok(Object.is(result.statistics.min, finite[0]));
  assert.ok(Object.is(result.statistics.max, finite[finite.length - 1]));
});

test('density curves weighted by distinct values match the per-value kernel sum', async () => {
  const { default: densityplot } = await import(
    '../assets/js/app/analysis/plots/types/densityplot.js'
  );
  /** The kernel density estimate written value by value, as it is defined. */
  const referenceDensity = (values, xs, h) => xs.map(xi => {
    let sum = 0;
    for (const d of values) {
      const u = (xi - d) / h;
      sum += exp(-0.5 * u * u) / Math.sqrt(2 * Math.PI);
    }
    return sum / (values.length * h);
  });
  for (const [label, values, exact] of [
    ['quantized', Array.from(quantizedValues(20000, 9)), false],
    ['continuous', Array.from(continuousValues(6000, 10)), true],
  ]) {
    const [trace] = densityplot.buildTraces(
      [{ pageId: 'p', pageName: 'P', values }],
      { ...densityplot.defaultOptions },
      null
    );
    const n = values.length;
    const meanValue = values.reduce((a, b) => a + b, 0) / n;
    const sd = Math.sqrt(values.reduce((a, b) => a + (b - meanValue) * (b - meanValue), 0) / n);
    const h = 1.06 * sd * pow(n, -0.2);
    const expected = referenceDensity(values, trace.x, h);
    for (let i = 0; i < expected.length; i++) {
      if (exact) {
        assert.ok(Object.is(trace.y[i], expected[i]), `${label} point ${i}`);
      } else {
        // The same sum regrouped by value: equal to rounding.
        assert.ok(
          Math.abs(trace.y[i] - expected[i]) <= 1e-12 * Math.max(1e-300, Math.abs(expected[i])),
          `${label} point ${i}: ${trace.y[i]} vs ${expected[i]}`
        );
      }
    }
  }
});

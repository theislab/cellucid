import assert from 'node:assert/strict';
import test from 'node:test';

import {
  mannWhitneyU as coreMannWhitneyU,
  welchTTestFromMoments
} from '../assets/js/app/analysis/operations/math-utils.js';
import { geneSampleOf, twoSampleDifferential } from '../assets/js/app/analysis/operations/gene-statistics.js';
import { computeCorrelation } from '../assets/js/app/analysis/operations/correlation.js';
import { inThreadPoolWorker } from './helpers/in-thread-pool-worker.mjs';
import { benjaminiHochbergAdjusted } from '../assets/js/app/analysis/stats/corrected-p-values.js';
import { formatStatisticalResult, kruskalWallis, mannWhitneyU, oneWayANOVA, runStatisticalTests, tTest } from '../assets/js/app/analysis/stats/statistical-tests.js';

function assertClose(actual, expected, tolerance = 1e-10) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `expected ${actual} to be within ${tolerance} of ${expected}`
  );
}

function assertRelative(actual, expected, relativeTolerance = 1e-10) {
  const error = Math.abs(actual - expected);
  assert.ok(
    error <= Math.abs(expected) * relativeTolerance,
    `expected ${actual} to be within ${relativeTolerance} relative error of ${expected}`
  );
}

test('Mann-Whitney keeps a far normal tail without CDF cancellation', () => {
  const separated = coreMannWhitneyU(
    Array.from({ length: 50 }, (_, index) => index),
    Array.from({ length: 50 }, (_, index) => index + 50)
  );
  assertRelative(separated.pValue, 7.066071930388964e-18, 1e-10);
});

test('Welch test uses its finite-sample t distribution in every public path', () => {
  const expectedP = 0.10557280900008414;

  const direct = tTest([0, 1], [2, 3]);
  const orchestrated = runStatisticalTests([
    { pageName: 'First', values: new Float32Array([0, 1]) },
    { pageName: 'Second', values: new Float32Array([2, 3]) }
  ], 'continuous_obs')[0];

  // Of two pages the second is said over the first, as in every comparison (words/over-reference.js).
  assertClose(direct.statistic, -Math.sqrt(8));
  assertClose(orchestrated.statistic, Math.sqrt(8));
  for (const result of [direct, orchestrated]) {
    assertClose(result.df, 2);
    assertClose(result.pValue, expectedP);
  }
  assert.equal(orchestrated.significance, 'ns');
  assert.match(orchestrated.interpretation, /^No significant difference/);
});

test('Welch test defines identical and distinct zero-variance groups exactly', () => {
  assert.deepEqual(
    welchTTestFromMoments(1, 0, 2, 1, 0, 2),
    { statistic: 0, pValue: 1, df: 2 }
  );

  const identicalDisplayed = tTest([1, 1], [1, 1]);
  assert.equal(identicalDisplayed.statistic, 0);
  assert.equal(identicalDisplayed.pValue, 1);
  assert.equal(identicalDisplayed.significance, 'ns');
  assert.equal(identicalDisplayed.effectSize, 0);

  assert.equal(tTest([0, 0], [1, 1]).df, 2);

  for (const [result, statistic] of [
    [tTest([0, 0], [1, 1]), -Infinity],
    [runStatisticalTests([
      { pageName: 'First', values: new Float32Array([0, 0]) },
      { pageName: 'Second', values: new Float32Array([1, 1]) }
    ], 'continuous_obs')[0], Infinity]
  ]) {
    assert.equal(result.statistic, statistic);
    assert.equal(result.pValue, 0);
    assert.equal(result.significance, '***');
    assert.equal(result.effectSize, null);
    assert.match(result.interpretation, /effect size undefined/);
  }
});

test('Mann-Whitney uses an exact two-sided probability for small untied samples', () => {
  for (const groups of [
    [[0, 1, 2], [3, 4, 5]],
    [new Float32Array([0, 1, 2]), new Float32Array([3, 4, 5])]
  ]) {
    const core = coreMannWhitneyU(...groups);
    assert.equal(core.statistic, 0);
    assert.equal(core.pValueMethod, 'exact');
    assert.equal(core.pValue, 0.1);

    const displayed = mannWhitneyU(...groups);
    assert.equal(displayed.statistic, 0);
    assert.equal(displayed.pValue, 0.1);
    assert.equal(displayed.pValueMethod, 'Exact');
    assert.equal(displayed.significance, 'ns');
    assert.equal(formatStatisticalResult(displayed).method, 'Exact');
  }

  assert.equal(mannWhitneyU([0, 1, 2], [3, 4, 5]).effectSize, -1);
  assert.equal(mannWhitneyU([3, 4, 5], [0, 1, 2]).effectSize, 1);
});

test('Mann-Whitney is exact for small tied samples too, and all one value is no evidence', () => {
  // 20 of the 70 arrangements of the pooled mid-ranks are as extreme.
  const tied = coreMannWhitneyU([0, 1, 1, 2], [1, 2, 2, 3]);
  assert.equal(tied.pValue, 20 / 70);
  assert.equal(tied.pValueMethod, 'exact');
  const displayed = mannWhitneyU([0, 1, 1, 2], [1, 2, 2, 3]);
  assert.equal(displayed.pValue, 20 / 70);
  assert.equal(displayed.pValueMethod, 'Exact');

  const allTiedCore = coreMannWhitneyU([1, 1], [1, 1]);
  assert.equal(allTiedCore.pValue, 1);
  const allTiedDisplayed = mannWhitneyU([1, 1], [1, 1]);
  assert.equal(allTiedDisplayed.pValue, 1);
  assert.equal(allTiedDisplayed.significance, 'ns');
  assert.equal(allTiedDisplayed.effectSize, 0);
});

test('Mann-Whitney bounds exact inference to small samples', () => {
  const result = coreMannWhitneyU(
    Array.from({ length: 50 }, (_, index) => index),
    Array.from({ length: 50 }, (_, index) => index + 50)
  );
  assert.equal(result.pValueMethod, 'asymptotic');
  assert.ok(Number.isFinite(result.pValue));
});

test('degenerate one-way ANOVA distinguishes constant groups', () => {
  const distinct = oneWayANOVA([
    new Float32Array([0, 0]),
    new Float32Array([1, 1]),
    new Float32Array([2, 2])
  ]);
  assert.equal(distinct.statistic, Infinity);
  assert.equal(distinct.pValue, 0);
  assert.equal(distinct.significance, '***');
  assert.equal(formatStatisticalResult(distinct).statistic, '∞');

  const identical = oneWayANOVA([[1, 1], [1, 1], [1, 1]]);
  assert.ok(Number.isNaN(identical.statistic));
  assert.ok(Number.isNaN(identical.pValue));
  assert.equal(identical.significance, 'N/A');
  assert.equal(identical.effectSize, null);

  const decimalIdentical = oneWayANOVA([
    [0.1, 0.1],
    [0.1, 0.1, 0.1],
    [0.1, 0.1, 0.1, 0.1]
  ]);
  assert.ok(Number.isNaN(decimalIdentical.statistic));
  assert.equal(decimalIdentical.significance, 'N/A');
});

test('one-way ANOVA handles typed arrays without flattening corruption', () => {
  const result = oneWayANOVA([
    new Float32Array([0, 1]),
    new Float32Array([2, 3]),
    new Float32Array([4, 5])
  ]);

  assertClose(result.statistic, 16);
  assertClose(result.pValue, 0.02509457330439086);
  assert.equal(result.significance, '*');
});

test('scatter correlation uses the Student t reference probability', () => {
  const result = computeCorrelation({
    xValues: [1, 2, 3, 4, 5],
    yValues: [1, 2, 3, 5, 4],
    method: 'pearson'
  });

  assertClose(result.r, 0.9);
  assertClose(result.pValue, 0.0373860734685);
});

test('automatic categorical inference uses Fisher exact for a sparse 2x2 table', () => {
  const [result] = runStatisticalTests([
    { pageName: 'First', values: ['A', 'A', 'A'] },
    { pageName: 'Second', values: ['B', 'B', 'B'] }
  ], 'categorical_obs');

  assert.equal(result.testName, "Fisher's exact test");
  assertClose(result.pValue, 0.1);
  assert.equal(result.significance, 'ns');
  assert.equal(result.pValueMethod, 'Exact (two-sided)');
});

test('Fisher odds-ratio references are deterministic and disclosed', () => {
  const original = runStatisticalTests([
    { pageName: 'First', values: ['A', 'A', 'A', 'B'] },
    { pageName: 'Second', values: ['A', 'B', 'B', 'B'] }
  ], 'categorical_obs')[0];
  const permuted = runStatisticalTests([
    { pageName: 'First', values: ['B', 'A', 'A', 'A'] },
    { pageName: 'Second', values: ['B', 'B', 'B', 'A'] }
  ], 'categorical_obs')[0];

  assert.equal(original.statistic, 9);
  assert.equal(permuted.statistic, 9);
  assert.equal(original.pValue, permuted.pValue);
  assert.match(original.effectSizeType, /Second over First; B over A/);

  const separated = runStatisticalTests([
    { pageName: 'A page', values: ['A', 'A', 'A'] },
    { pageName: 'B page', values: ['B', 'B', 'B'] }
  ], 'categorical_obs')[0];
  const separatedDisplay = formatStatisticalResult(separated);
  assert.equal(separated.effectSize, Infinity);
  assert.equal(
    separatedDisplay.effectSize,
    '∞ (sample OR (B page over A page; B over A))'
  );
});

test('automatic categorical inference keeps chi-square only when expected counts are adequate', () => {
  const dense = runStatisticalTests([
    { pageName: 'First', values: [...Array(15).fill('A'), ...Array(5).fill('B')] },
    { pageName: 'Second', values: [...Array(5).fill('A'), ...Array(15).fill('B')] }
  ], 'categorical_obs')[0];
  // A 2 x 2 table takes Yates's correction, as SciPy chi2_contingency and R
  // chisq.test do and Composition does: 8.1, p 0.004426525857919832.
  assert.equal(dense.testName, "Chi-squared test (Yates's correction)");
  assertClose(dense.statistic, 8.1);
  assertClose(dense.pValue, 0.004426525857919832);
  assert.equal(dense.df, 1);
  // Cramér's V stays on the uncorrected statistic (10).
  assertClose(dense.effectSize, Math.sqrt(10 / 40));

  const non2x2 = runStatisticalTests([
    { pageName: 'First', values: [...Array(5).fill('A'), ...Array(5).fill('B'), ...Array(5).fill('C')] },
    { pageName: 'Second', values: [...Array(5).fill('A'), ...Array(5).fill('B'), ...Array(5).fill('C')] }
  ], 'categorical_obs')[0];
  assert.equal(non2x2.testName, 'Chi-squared test');
  assert.ok(Number.isFinite(non2x2.pValue));

  const sparseNon2x2 = runStatisticalTests([
    { pageName: 'First', values: ['A', 'A', 'A'] },
    { pageName: 'Second', values: ['B', 'C', 'C'] }
  ], 'categorical_obs')[0];
  assert.equal(sparseNon2x2.testName, 'Chi-squared test');
  assert.ok(Number.isNaN(sparseNon2x2.statistic));
  assert.ok(Number.isNaN(sparseNon2x2.pValue));
  assert.equal(sparseNon2x2.significance, 'N/A');
  assert.match(sparseNon2x2.interpretation, /expected count.*below 5/i);
});

test('categorical inference rejects missing table dimensions', () => {
  for (const result of [
    runStatisticalTests([
      { pageName: 'First', values: ['A', 'A'] },
      { pageName: 'Second', values: ['A', 'A'] }
    ], 'categorical_obs')[0],
    runStatisticalTests([
      { pageName: 'First', values: [] },
      { pageName: 'Second', values: ['A', 'B'] }
    ], 'categorical_obs')[0]
  ]) {
    assert.ok(Number.isNaN(result.statistic));
    assert.ok(Number.isNaN(result.pValue));
    assert.equal(result.significance, 'N/A');
    assert.equal(result.effectSize, null);
  }
});

test('categorical inference rejects unsupported or missing labels without serialization', () => {
  const unsupported = [
    null,
    undefined,
    NaN,
    Infinity,
    1n,
    Symbol('category'),
    { label: 'object category' },
    ['array category']
  ];

  for (const value of unsupported) {
    assert.throws(
      () => runStatisticalTests([
        { pageName: 'First', values: ['reference', 'reference'] },
        { pageName: 'Second', values: [value, value] }
      ], 'categorical_obs'),
      { code: 'stats-categorical-value' }
    );
  }

  const circular = {};
  circular.self = circular;
  assert.throws(
    () => runStatisticalTests([
      { pageName: 'First', values: ['reference'] },
      { pageName: 'Second', values: [circular] }
    ], 'categorical_obs'),
    { code: 'stats-categorical-value' }
  );
});

test('categorical inference preserves distinct primitive category identities', () => {
  const exactCategories = Array.from(
    { length: 6 },
    () => [false, 0, '0']
  ).flat();
  const result = runStatisticalTests([
    { pageName: 'First', values: exactCategories },
    { pageName: 'Second', values: [...exactCategories] }
  ], 'categorical_obs')[0];

  assert.equal(result.testName, 'Chi-squared test');
  assert.equal(result.df, 2);
  assert.equal(result.statistic, 0);
  assert.equal(result.pValue, 1);
});

test('Kruskal-Wallis corrects tied ranks before its chi-square tail', () => {
  const result = kruskalWallis([
    [1, 1],
    [2, 4, 1, 2, 0, 2, 1],
    [2, 3, 2, 4, 3, 2, 2, 4]
  ]);

  assertClose(result.statistic, 6.322531160115);
  assertClose(result.pValue, 0.04237208187084923);
  assert.equal(result.significance, '*');

  const allTied = kruskalWallis([[1, 1], [1, 1], [1, 1]]);
  assert.ok(Number.isNaN(allTied.statistic));
  assert.ok(Number.isNaN(allTied.pValue));
  assert.equal(allTied.significance, 'N/A');
  assert.equal(allTied.effectSize, null);
});

test('central continuous APIs filter non-finite values and guard undefined domains', () => {
  assertClose(tTest([0, 1, NaN], [2, 3]).pValue, 0.10557280900008414);
  assertClose(mannWhitneyU([0, 1, NaN], [2, 3]).pValue, 1 / 3);

  const groups = [
    [1, 2, NaN],
    [3, 4, 5],
    [6, 7, 8]
  ];

  const anova = oneWayANOVA(groups);
  assertClose(anova.statistic, 20.833333333333332);
  assertClose(anova.pValue, 0.0037575784670738433);

  const kruskal = kruskalWallis(groups);
  assertClose(kruskal.statistic, 6.25);
  assertClose(kruskal.pValue, 0.04393693362340742);
  assert.ok(kruskal.effectSize >= 0 && kruskal.effectSize <= 1);
});

test('statistical APIs reject alternate schemas and preserve numeric zero', () => {
  assert.throws(
    () => runStatisticalTests([
      { values: [0, 1] },
      { pageName: 'Second', values: [2, 3] }
    ], 'continuous_obs'),
    { code: 'stats-continuous-group' }
  );
  assert.throws(
    () => runStatisticalTests([], 'unknown'),
    { code: 'stats-data-type' }
  );
  assert.throws(
    () => tTest(null, [1, 2]),
    { code: 'stats-numeric-array' }
  );
  assert.throws(
    () => oneWayANOVA([[1, '2'], [3, 4]]),
    { code: 'stats-numeric-values' }
  );
});

test('marker worker uses centered moments and preserves extreme p-values', async () => {
  const { run: runWorker } = await inThreadPoolWorker('statistical-regression');

  const lowSpreadSize = 30000;
  const lowSpreadCodes = new Uint16Array(lowSpreadSize * 2);
  lowSpreadCodes.fill(1, lowSpreadSize);
  await runWorker('MARKERS_SET_CONTEXT', {
    codes: lowSpreadCodes,
    codeToGroupIndex: new Int32Array([0, 1]),
    groupCount: 2,
    tested: new Uint8Array(2).fill(1),
    reference: -1
  }, 'low-spread-context');

  const lowSpreadValues = new Float32Array(lowSpreadSize * 2);
  for (let index = 0; index < lowSpreadSize; index++) {
    lowSpreadValues[index] = 100 + ((index % 3) - 1) * 1e-5;
    lowSpreadValues[lowSpreadSize + index] =
      100.0001 + ((index % 3) - 1) * 1e-5;
  }
  const lowSpread = await runWorker('MARKERS_COMPUTE_GENES', {
    columns: [lowSpreadValues],
    method: 'ttest',
    minCells: 2,
    pConvention: 'exact',
    foldChange: { mode: 'stored' }
  }, 'low-spread-gene');
  // Uncentered sums of squares over 30,000 values near 100 with a 1e-5 spread
  // cancel into a negative variance, which welchTTestFromMoments answers with
  // NaN. A finite probability is therefore the assertion that the running
  // centered moments held.
  //   scipy.stats.ttest_ind(a, b, equal_var=False)
  //     -> statistic=-1949.9674997291625, df=59998.0, pvalue=0.0
  assert.ok([...lowSpread.pValues].every(Number.isFinite));
  assert.deepEqual([...lowSpread.pValues], [0, 0]);
  // numpy means of the same Float32 fixture, kept in Float32 by the worker.
  assertRelative(lowSpread.meanInGroup[0], 100, 1e-6);
  assertRelative(lowSpread.meanInGroup[1], 100.0000991821289, 1e-6);

  const tailSize = 1000;
  const tailCodes = new Uint16Array(tailSize * 2);
  tailCodes.fill(1, tailSize);
  await runWorker('MARKERS_SET_CONTEXT', {
    codes: tailCodes,
    codeToGroupIndex: new Int32Array([0, 1]),
    groupCount: 2,
    tested: new Uint8Array(2).fill(1),
    reference: -1
  }, 'tail-context');
  const tailValues = new Float32Array(tailSize * 2);
  for (let index = 0; index < tailSize; index++) {
    const centered = (index % 3) - 1;
    tailValues[index] = centered;
    tailValues[tailSize + index] = centered + 0.8;
  }
  const tail = await runWorker('MARKERS_COMPUTE_GENES', {
    columns: [tailValues],
    method: 'ttest',
    minCells: 2,
    pConvention: 'exact',
    foldChange: { mode: 'stored' }
  }, 'tail-gene');
  assert.ok(tail.pValues instanceof Float64Array);
  assert.ok([...tail.pValues].every(pValue => pValue > 0));

  const { adjustedPValues: adjusted } = benjaminiHochbergAdjusted(
    new Float64Array([1e-50, 1e-48, 0.5])
  );
  assert.ok(adjusted instanceof Float64Array);
  assert.ok(adjusted[0] > 0);
  assert.ok(adjusted[1] > adjusted[0]);

  delete globalThis.self;
});

// =============================================================================
// INDEPENDENT-REFERENCE PARITY
//
// Every constant below is the value produced by SciPy 1.16.3 / NumPy 1.26.4 on
// the same fixture, not a value copied back out of this implementation. The
// SciPy call each one came from is named beside it, including the branch
// (`method='exact'` vs `method='asymptotic'`, `use_continuity=True`), because
// the branch is part of the contract these tests pin.
//
// The contract being pinned:
//   * Mann-Whitney U is two-sided, tests H0 "the two samples come from the same
//     distribution", uses average ranks for ties, and reports U = min(U1, U2).
//   * Inference is exact, ties or not, when both groups hold fewer than 50
//     values; otherwise it is the normal approximation with the tie-corrected variance
//     (n1*n2/12)*((n+1) - sum(t^3-t)/(n(n-1))) and a 0.5 continuity correction.
//   * Benjamini-Hochberg is the step-up procedure with the running minimum
//     taken from the largest ordered p-value downward, the m/k multiplier, and
//     clamping applied only to the emitted value.
// =============================================================================

test('Mann-Whitney matches scipy.stats.mannwhitneyu on ties, zeros, and single-cell groups', () => {
  // scipy.stats.mannwhitneyu(x, y, alternative='two-sided', method=<branch>,
  //                          use_continuity=True); a tied exact case is the
  // share of arrangements of the observed mid-ranks, counted in whole numbers
  // (`answer` of scripts/generate-exact-wilcoxon-reference.py), since SciPy's
  // exact method leaves ties out.
  const cases = [
    {
      name: 'untied 5 vs 5',
      g1: [1, 2, 3, 4, 5],
      g2: [6, 7, 8, 9, 10],
      method: 'exact',
      reference: 0.007936507936507936
    },
    {
      name: 'untied interleaved',
      g1: [1, 3, 5, 7, 9],
      g2: [2, 4, 6, 8, 10],
      method: 'exact',
      reference: 0.6904761904761905
    },
    {
      // Quantised counts: the realistic case.
      name: 'heavy count ties',
      g1: [0, 0, 0, 0, 1, 1, 2, 3, 0, 0],
      g2: [0, 1, 1, 1, 2, 2, 3, 4, 5, 0],
      method: 'exact',
      reference: 0.07783238433393232
    },
    {
      name: 'two distinct pooled values',
      g1: [0, 0, 0, 0, 0, 1, 1, 1],
      g2: [0, 1, 1, 1, 1, 1, 1, 1],
      method: 'exact',
      reference: 0.11888111888111888
    },
    {
      name: 'all-zero group versus counts',
      g1: new Array(25).fill(0),
      g2: [
        1, 0, 0, 2, 3, 0, 1, 4, 0, 0, 2, 1, 0, 3, 0,
        1, 0, 0, 5, 2, 0, 1, 1, 0, 0, 3, 0, 2, 1, 0
      ],
      method: 'exact',
      reference: 9.776560321653685e-06
    },
    {
      name: 'constant group at an interior value',
      g1: new Array(20).fill(5),
      g2: [1, 2, 3, 4, 5, 5, 6, 7, 8, 9, 10, 11],
      method: 'exact',
      reference: 0.3198182369290364
    },
    {
      name: 'group of size one, untied',
      g1: [7],
      g2: [1, 2, 3, 4, 5, 6, 8, 9, 10],
      method: 'exact',
      reference: 0.8
    },
    {
      name: 'group of size one, tied',
      g1: [3],
      g2: [1, 2, 3, 3, 4, 5],
      method: 'exact',
      reference: 1
    },
    {
      // An implementation that omits the tie correction from the variance
      // reports another probability here.
      name: 'count ties past the bound of exact inference',
      g1: Array.from({ length: 60 }, (_, i) => i % 7),
      g2: Array.from({ length: 55 }, (_, i) => (i * i) % 9),
      method: 'asymptotic',
      reference: 0.25120015264699025
    },
    {
      name: 'two versus two',
      g1: [1, 2],
      g2: [3, 4],
      method: 'exact',
      reference: 0.3333333333333333
    },
    {
      name: 'two versus three with ties',
      g1: [1, 1],
      g2: [1, 2, 2],
      method: 'exact',
      reference: 0.6
    }
  ];

  for (const { name, g1, g2, method, reference } of cases) {
    const core = coreMannWhitneyU(g1, g2);
    assert.equal(core.pValueMethod, method, name);
    assertRelative(core.pValue, reference, 1e-12);
    // The displayed wrapper must not re-derive or round the probability.
    assert.equal(mannWhitneyU(g1, g2).pValue, core.pValue, name);
  }

  // Degenerate: a fully tied pool. It is not undefined — every arrangement is equally
  // extreme, the statistic equals its null mean n1*n2/2, and the exact
  // permutation probability is 1. SciPy agrees:
  //   scipy.stats.mannwhitneyu([3,3,3], [3,3,3,3], alternative='two-sided',
  //                            method='asymptotic', use_continuity=True)
  //     -> MannwhitneyuResult(statistic=6.0, pvalue=1.0)
  //   scipy.stats.mannwhitneyu([0,0], [0,0,0], ...)
  //     -> MannwhitneyuResult(statistic=3.0, pvalue=1.0)
  assert.equal(coreMannWhitneyU([3, 3, 3], [3, 3, 3, 3]).pValue, 1);
  assert.equal(coreMannWhitneyU([3, 3, 3], [3, 3, 3, 3]).statistic, 6);
  assert.equal(coreMannWhitneyU([0, 0], [0, 0, 0]).pValue, 1);
  assert.equal(coreMannWhitneyU([0, 0], [0, 0, 0]).statistic, 3);

  // Empty groups have no statistic at all.
  const empty = coreMannWhitneyU([], [1, 2, 3]);
  assert.ok(Number.isNaN(empty.pValue));
  assert.ok(Number.isNaN(empty.statistic));

  // Exact inference is bounded to n < 50 per group, matching the branch policy.
  const untied49 = Array.from({ length: 49 }, (_, i) => i * 2);
  const untied49b = Array.from({ length: 49 }, (_, i) => i * 2 + 1);
  assert.equal(coreMannWhitneyU(untied49, untied49b).pValueMethod, 'exact');
  assert.equal(
    coreMannWhitneyU([...untied49, 200], untied49b).pValueMethod,
    'asymptotic'
  );
});

test('Benjamini-Hochberg matches scipy.stats.false_discovery_control', () => {
  // scipy.stats.false_discovery_control(p, method='bh')
  const vectors = [
    {
      name: 'running minimum binds at ranks 3-5',
      p: [0.001, 0.008, 0.039, 0.041, 0.042, 0.06, 0.074, 0.205, 0.212, 0.216],
      scipy: [
        0.01, 0.04, 0.084, 0.084, 0.084, 0.1, 0.1057142857142857,
        0.216, 0.216, 0.216
      ]
    },
    {
      name: 'tied p-values receive identical adjusted values',
      p: [0.02, 0.02, 0.02, 0.5, 0.5, 0.9],
      scipy: [0.04, 0.04, 0.04, 0.6, 0.6, 0.9]
    },
    {
      name: 'p * m / k above one is clamped',
      p: [0.4, 0.9, 0.95, 0.99, 1.0],
      scipy: [1, 1, 1, 1, 1]
    },
    {
      name: 'adjusted values are returned in input order',
      p: [0.9, 0.001, 0.5, 0.02, 0.7],
      scipy: [0.9, 0.005, 0.8333333333333334, 0.05, 0.875]
    },
    {
      name: 'denormal-scale tails survive the multiplier',
      p: [1e-300, 1e-200, 1e-100, 0.5, 0.9],
      scipy: [5e-300, 2.5e-200, 1.6666666666666669e-100, 0.625, 0.9]
    }
  ];

  for (const { name, p, scipy } of vectors) {
    const { adjustedPValues: adjusted, testedCount, untestableCount } =
      benjaminiHochbergAdjusted(Float64Array.from(p));
    assert.equal(adjusted.length, scipy.length, name);
    for (let index = 0; index < scipy.length; index++) {
      assertRelative(adjusted[index], scipy[index], 1e-12);
    }
    assert.equal(testedCount, p.length, name);
    assert.equal(untestableCount, 0, name);
  }

  // An untested gene is not a member of the family being corrected, so it is
  // excluded from the denominator instead of being given a fabricated value.
  const partial = benjaminiHochbergAdjusted(
    Float64Array.from([0.01, NaN, 0.04, NaN, 0.03])
  );
  assert.equal(partial.testedCount, 3);
  assert.equal(partial.untestableCount, 2);
  assert.ok(Number.isNaN(partial.adjustedPValues[1]));
  assert.ok(Number.isNaN(partial.adjustedPValues[3]));
  // scipy.stats.false_discovery_control([0.01, 0.04, 0.03], method='bh')
  //   -> [0.03, 0.04, 0.04]; the denominator is 3, not 5.
  for (const [index, expected] of [[0, 0.03], [2, 0.04], [4, 0.04]]) {
    assertRelative(partial.adjustedPValues[index], expected, 1e-12);
  }
});

test('Kruskal-Wallis, Welch, chi-squared, and Fisher match their scipy references', () => {
  // scipy.stats.kruskal(*groups)
  const kw = kruskalWallis([
    [0, 1, 1, 2, 2, 2, 3],
    [1, 2, 2, 3, 3, 4, 4, 5],
    [0, 0, 1, 1, 2, 5, 6, 7, 7]
  ]);
  assertRelative(kw.statistic, 2.48331388284947, 1e-12);
  assertRelative(kw.pValue, 0.2889051222670269, 1e-12);
  assert.equal(kw.df, 2);

  // scipy.stats.ttest_ind(a, b, equal_var=False)
  const welch = tTest(
    [1.0, 2.5, 3.5, 4.0, 5.5, 6.0],
    [2.0, 3.0, 3.25, 7.5, 9.0, 11.0, 12.5]
  );
  assertRelative(welch.statistic, -1.787722024188142, 1e-12);
  assertRelative(welch.pValue, 0.10925042591908535, 1e-10);
  assertRelative(welch.df, 8.54130161062574, 1e-12);

  const page = (pageName, counts) => ({
    pageName,
    values: [
      ...new Array(counts[0]).fill('a'),
      ...new Array(counts[1]).fill('b'),
      ...new Array(counts[2] ?? 0).fill('c')
    ]
  });

  // scipy.stats.chi2_contingency([[30, 20, 10], [10, 25, 25]], correction=False)
  const [chi] = runStatisticalTests([page('p1', [30, 20, 10]), page('p2', [10, 25, 25])], 'categorical_obs');
  assert.equal(chi.testName, 'Chi-squared test');
  assertRelative(chi.statistic, 16.984126984126984, 1e-12);
  assertRelative(chi.pValue, 0.00020508962237123583, 1e-10);
  assert.equal(chi.df, 2);

  // scipy.stats.fisher_exact([[3, 7], [9, 2]], alternative='two-sided'): a sparse 2x2 table, so Fisher's.
  const [fisher] = runStatisticalTests([page('p1', [3, 7]), page('p2', [9, 2])], 'categorical_obs');
  assert.equal(fisher.testName, "Fisher's exact test");
  assertRelative(fisher.statistic, 0.09523809523809523, 1e-12);
  assertRelative(fisher.pValue, 0.02997312285237981, 1e-12);
});

test('marker worker one-vs-rest Wilcoxon ranks against the whole pooled sample', async () => {
  const { run: runWorker } = await inThreadPoolWorker('one-vs-rest-reference');

  // Three groups of ten cells over quantised counts. Every one-vs-rest test
  // shares one pooled rank basis and one tie term, so a per-group tie term or a
  // per-group re-ranking would move these numbers.
  const codes = Uint16Array.from([
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
    2, 2, 2, 2, 2, 2, 2, 2, 2, 2
  ]);
  const values = Float32Array.from([
    0, 0, 0, 1, 0, 0, 2, 0, 1, 0,
    1, 2, 1, 3, 2, 1, 2, 4, 1, 2,
    5, 4, 6, 5, 7, 4, 5, 6, 5, 8
  ]);
  await runWorker('MARKERS_SET_CONTEXT', {
    codes,
    codeToGroupIndex: Int32Array.from([0, 1, 2]),
    groupCount: 3,
    tested: new Uint8Array(3).fill(1),
    reference: -1
  }, 'one-vs-rest-context');

  const result = await runWorker('MARKERS_COMPUTE_GENES', {
    columns: [values],
    method: 'wilcox',
    minCells: 2,
    pConvention: 'exact',
    foldChange: { mode: 'stored' }
  }, 'one-vs-rest-gene');

  // The share of the 30 choose 10 arrangements of the pooled mid-ranks as
  // extreme, and its z (`answer` of scripts/generate-exact-wilcoxon-reference.py).
  const countedPValues = [
    6.323844404803925e-06,
    0.6979674997666002,
    1.997003496253871e-07
  ];
  const countedScores = [-4.515262297986022, -0.3880655843625681, 5.199616293722087];
  for (let group = 0; group < 3; group++) {
    assertRelative(result.pValues[group], countedPValues[group], 1e-12);
    assertRelative(result.scores[group], countedScores[group], 1e-6);
    assert.equal(result.nIn[group], 10);
    assert.equal(result.nOut[group], 20);
  }
  assert.equal(result.nAll[0], 30);

  // numpy means and log2((meanIn + 0.01) / (meanOut + 0.01)); the worker keeps
  // fold change in Float32, so the tolerance is Float32 resolution.
  const scipyMeanIn = [0.4, 1.9, 5.5];
  const scipyMeanOut = [3.7, 2.95, 1.15];
  const scipyLog2FC = [
    -3.1777233720027196,
    -0.6320245375932011,
    2.2479275134435857
  ];
  for (let group = 0; group < 3; group++) {
    assertRelative(result.meanInGroup[group], scipyMeanIn[group], 1e-6);
    assertRelative(result.meanOutGroup[group], scipyMeanOut[group], 1e-6);
    assertRelative(result.log2FoldChange[group], scipyLog2FC[group], 1e-6);
  }

  // A gene that is zero in every cell is a fully tied pool: no evidence, p = 1.
  await runWorker('MARKERS_SET_CONTEXT', {
    codes: Uint16Array.from([0, 0, 0, 0, 1, 1, 1, 1]),
    codeToGroupIndex: Int32Array.from([0, 1]),
    groupCount: 2,
    tested: new Uint8Array(2).fill(1),
    reference: -1
  }, 'all-zero-context');
  const allZero = await runWorker('MARKERS_COMPUTE_GENES', {
    columns: [new Float32Array(8)],
    method: 'wilcox',
    minCells: 2,
    pConvention: 'exact',
    foldChange: { mode: 'stored' }
  }, 'all-zero-gene');
  assert.deepEqual([...allZero.pValues], [1, 1]);

  delete globalThis.self;
});

test('rank inference is invariant to a strictly increasing affine map of its values', async () => {
  const { run: runWorker } = await inThreadPoolWorker('quantisation-invariance');

  // A rank test depends only on order: handed integer codes or the values of
  // a strictly increasing affine map of them
  // (`minValue + code * (maxValue - minValue) / maxQuant`, minValue < maxValue),
  // it must return the same probability.
  const dequantize = (codes, minValue, maxValue, bits) => {
    const maxQuant = bits === 8 ? 254 : 65534;
    const scale = (maxValue - minValue) / maxQuant;
    const out = new Float32Array(codes.length);
    for (let index = 0; index < codes.length; index++) {
      out[index] = minValue + codes[index] * scale;
    }
    return out;
  };

  const cellCount = 400;
  const groupCodes = new Uint16Array(cellCount);
  const quantCodes = new Uint16Array(cellCount);
  for (let index = 0; index < cellCount; index++) {
    groupCodes[index] = index % 2;
    const bucket = index % 7;
    quantCodes[index] = bucket === 0
      ? 0
      : bucket === 6
        ? 254
        : bucket + groupCodes[index];
  }
  await runWorker('MARKERS_SET_CONTEXT', {
    codes: groupCodes,
    codeToGroupIndex: Int32Array.from([0, 1]),
    groupCount: 2,
    tested: new Uint8Array(2).fill(1),
    reference: -1
  }, 'quantisation-context');

  for (const pConvention of ['exact', 'normal_tie']) {
    const pValuesOf = async (values, name) => (await runWorker('MARKERS_COMPUTE_GENES', {
      columns: [values],
      method: 'wilcox',
      minCells: 2,
      pConvention,
      foldChange: { mode: 'stored' }
    }, `quantisation-${pConvention}-${name}`)).pValues;
    const raw = [...await pValuesOf(Float32Array.from(quantCodes), 'raw')];
    for (const [bits, minValue, maxValue] of [[8, 0, 400], [16, 0, 400], [8, -3, 9.5]]) {
      assert.deepEqual(
        [...await pValuesOf(dequantize(quantCodes, minValue, maxValue, bits), `${bits}-${minValue}`)],
        raw,
        `${pConvention}: uint${bits} dequantisation must not move the rank probability`
      );
    }
  }

  delete globalThis.self;
});

test('every non-empty Mann-Whitney comparison reports a probability, never "undefined"', () => {
  // The wrapper carries no branch for "inference is undefined because all
  // values are tied", for no such state exists: `mannWhitneyU` filters to finite
  // values and returns early when either sample is empty, and for two non-empty
  // samples the exact branch is a share of arrangements while the asymptotic
  // branch has a strictly positive tie-corrected variance unless the pool is
  // fully tied — and a fully tied pool returns exactly 1.
  const multisets = [];
  for (let size = 1; size <= 4; size++) {
    const build = (prefix) => {
      if (prefix.length === size) {
        multisets.push([...prefix]);
        return;
      }
      const smallest = prefix.length === 0 ? 0 : prefix[prefix.length - 1];
      for (let value = smallest; value <= 2; value++) {
        build([...prefix, value]);
      }
    };
    build([]);
  }

  let comparisons = 0;
  for (const left of multisets) {
    for (const right of multisets) {
      comparisons++;
      const result = mannWhitneyU(left, right);
      const label = `${JSON.stringify(left)} vs ${JSON.stringify(right)}`;
      assert.ok(
        Number.isFinite(result.pValue) &&
          result.pValue >= 0 &&
          result.pValue <= 1,
        `${label} must produce a probability, got ${result.pValue}`
      );
      assert.notEqual(result.significance, 'N/A', label);
      assert.equal(typeof result.effectSize, 'number', label);
      assert.equal(
        result.effectSizeType,
        'rank-biserial r',
        label
      );
      assert.match(result.interpretation, /difference in distributions/, label);
    }
  }
  assert.equal(comparisons, 34 * 34);

  // The fully tied pool is the case the deleted branch claimed to own. It is a
  // fully specified answer, not a missing one.
  //   scipy.stats.mannwhitneyu([0,0,0], [0,0,0,0], alternative='two-sided',
  //                            method='asymptotic', use_continuity=True)
  //     -> MannwhitneyuResult(statistic=6.0, pvalue=1.0)
  const tied = mannWhitneyU([0, 0, 0], [0, 0, 0, 0]);
  assert.equal(tied.pValue, 1);
  assert.equal(tied.statistic, 6);
  assert.equal(tied.significance, 'ns');
  assert.equal(tied.effectSize, 0);
  assert.equal(tied.pValueMethod, 'Exact');
  assert.equal(
    tied.interpretation,
    'No significant difference in distributions'
  );

  // An empty sample still has no statistic; that guard is the live one.
  const empty = mannWhitneyU([], [1, 2, 3]);
  assert.ok(Number.isNaN(empty.pValue));
  assert.equal(empty.significance, 'N/A');
  assert.equal(empty.interpretation, 'Need at least 1 sample in each group');
});

test('Welch reports the condition that actually made its probability undefined', () => {
  // Constant groups do not make Welch inference undefined. Equal constants are
  // a zero difference over a zero standard error, which this implementation
  // reports as p = 1; unequal constants are an infinite t, reported as p = 0.
  // SciPy returns NaN for the equal-constant case
  //   scipy.stats.ttest_ind([2,2,2], [2,2,2], equal_var=False)
  //     -> TtestResult(statistic=nan, pvalue=nan, df=1.0)
  // and 0 for the unequal-constant case
  //   scipy.stats.ttest_ind([2,2,2], [3,3,3], equal_var=False)
  //     -> TtestResult(statistic=-inf, pvalue=0.0, df=1.0)
  // The first is a stated divergence: a zero difference is evidence of nothing,
  // so the two-sided probability is 1.
  const equalConstants = tTest([2, 2, 2], [2, 2, 2]);
  assert.equal(equalConstants.statistic, 0);
  assert.equal(equalConstants.pValue, 1);
  assert.equal(equalConstants.significance, 'ns');

  const unequalConstants = tTest([2, 2, 2], [3, 3, 3]);
  assert.equal(unequalConstants.statistic, -Infinity);
  assert.equal(unequalConstants.pValue, 0);
  assert.equal(unequalConstants.significance, '***');

  // The one input that does leave Welch without a probability is a sample
  // moment that overflowed: (1e200)^2 is not a finite double, so the variance
  // is Infinity and the t statistic never exists.
  const overflowed = tTest([1e200, -1e200, 0], [1, 2, 3]);
  assert.ok(Number.isNaN(overflowed.pValue));
  assert.equal(overflowed.significance, 'N/A');
  assert.equal(overflowed.effectSize, null);
  assert.equal(
    overflowed.interpretation,
    'Welch inference is undefined because the sample moments are not finite'
  );
});

test('the marker worker publishes probabilities, scores and effects, never U itself', async () => {
  const { run: runWorker } = await inThreadPoolWorker('statistic-free-contract');

  // 4,500 cells in the group against 7,469 out of it — an ordinary size for a
  // cell type in a 12,000-cell view. Mann-Whitney U is min(U1, U2), which
  // reaches n1*n2/2 = 16,782,750 here, above the 2^24 boundary where Float32
  // stops holding consecutive integers.
  const inSize = 4500;
  const outSize = 7469;
  const total = inSize + outSize;
  const codes = new Uint16Array(total);
  codes.fill(1, inSize);
  const values = new Float32Array(total);
  for (let index = 0; index < total; index++) {
    values[index] = index < inSize
      ? index % 41
      : (index * 19) % 41;
  }

  await runWorker('MARKERS_SET_CONTEXT', {
    codes,
    codeToGroupIndex: Int32Array.from([0, 1]),
    groupCount: 2,
    tested: new Uint8Array(2).fill(1),
    reference: -1
  }, 'statistic-free-context');
  const result = await runWorker('MARKERS_COMPUTE_GENES', {
    columns: [values],
    method: 'wilcox',
    minCells: 2,
    pConvention: 'normal_tie',
    foldChange: { mode: 'stored' }
  }, 'statistic-free-gene');

  // The exact statistic for this fixture, from
  //   scipy.stats.mannwhitneyu(group, rest, alternative='two-sided',
  //                            method='asymptotic', use_continuity=False)
  // is U1 = 16,777,559 and U2 = 16,832,941, so U = min = 16,777,559 — an odd
  // integer above 2^24 that Float32 cannot hold: stored in one and shipped to
  // the engine, it would be validated and thrown away.
  const exactU = 16777559;
  assert.ok(exactU > 2 ** 24);
  assert.notEqual(Math.fround(exactU), exactU);
  assert.equal(Math.fround(exactU), 16777560);

  // The probability is computed from the exact double and is unaffected.
  assertRelative(result.pValues[0], 0.8797569334063354, 1e-12);
  assertRelative(result.pValues[1], 0.8797569334063354, 1e-12);

  // The worker's published contract carries no U in any container: the
  // score is the rank-sum z, AUROC is U / (n1 n2) in [0, 1]. A task's genes
  // are packed gene-major.
  assert.deepEqual(
    Object.keys(result).sort(),
    [
      'auroc',
      'genes',
      'groupCount',
      'log2FoldChange',
      'meanInGroup',
      'meanOutGroup',
      'nAll',
      'nIn',
      'nOut',
      'pValues',
      'percentInGroup',
      'percentOutGroup',
      'scores'
    ]
  );
  assert.equal(result.genes, 1);
  assert.equal(result.groupCount, 2);
  assert.equal(result.nAll[0], total);
  assert.deepEqual([...result.nIn], [inSize, outSize]);
  assert.deepEqual([...result.nOut], [outSize, inSize]);

  // numpy references for the same Float32 fixture.
  assertRelative(result.meanInGroup[0], 19.965555555555557, 1e-6);
  assertRelative(result.meanOutGroup[0], 19.999330566340877, 1e-6);
  assertRelative(result.log2FoldChange[0], -0.0024372735241243813, 1e-4);
  assertRelative(result.percentInGroup[0], 97.55555555555556, 1e-6);
  assertRelative(result.percentOutGroup[0], 97.56326148078726, 1e-6);

  delete globalThis.self;
});

test('marker worker one-vs-rest Wilcoxon equals the shared two-sample kernel exactly', async () => {
  // The worker tabulates every cell once per gene and ranks all groups from
  // that one table. Each group's test is the two-sample test of the group
  // against the rest of the pooled sample, so its p-value must be the very
  // number differential expression gives for that split — on the tabulated
  // (few distinct values) and the sorted (many) strategy alike.
  const { run: runWorker } = await inThreadPoolWorker('shared-kernel-identity');

  let seed = 12345;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const cellCount = 6000;
  const groupCount = 5;
  const codes = new Uint16Array(cellCount);
  for (let i = 0; i < cellCount; i++) {
    codes[i] = random() < 0.05 ? 65535 : Math.floor(random() * groupCount);
  }
  await runWorker('MARKERS_SET_CONTEXT', {
    codes,
    codeToGroupIndex: Int32Array.from({ length: groupCount }, (_, g) => g),
    groupCount,
    tested: new Uint8Array(groupCount).fill(1),
    reference: -1
  }, 'identity-context');

  for (const [label, draw] of [
    ['quantized', () => (random() < 0.6 ? 0 : Math.fround(Math.floor(random() * 40) * 0.25))],
    ['continuous', () => Math.fround(random() * 100)],
  ]) {
    const values = new Float32Array(cellCount);
    for (let i = 0; i < cellCount; i++) values[i] = draw();
    const result = await runWorker('MARKERS_COMPUTE_GENES', {
      columns: [values],
      method: 'wilcox',
      minCells: 2,
      pConvention: 'exact',
      foldChange: { mode: 'stored' }
    }, `identity-${label}`);
    for (let group = 0; group < groupCount; group++) {
      const inGroup = [];
      const rest = [];
      for (let i = 0; i < cellCount; i++) {
        if (codes[i] === 65535) continue;
        (codes[i] === group ? inGroup : rest).push(values[i]);
      }
      const reference = twoSampleDifferential(
        geneSampleOf(Float32Array.from(inGroup), 0), geneSampleOf(Float32Array.from(rest), 1), 'wilcox', { pConvention: 'exact' }
      );
      assert.ok(
        Object.is(result.pValues[group], reference.pValue),
        `${label} group ${group}: ${result.pValues[group]} !== ${reference.pValue}`
      );
    }
  }
});

/**
 * Statistical Tests Module for Page Analysis
 *
 * Provides statistical comparison tests for categorical and continuous data:
 * - Categorical: Chi-squared test (Yates's correction on a 2x2 table), Fisher's
 *   exact test (2x2), both from the kernel Composition uses
 *   (`categorical-tests.js`)
 * - Continuous: t-test, Mann-Whitney U, ANOVA, Kruskal-Wallis; of one value a
 *   sample in groups that share samples, paired t-test, Wilcoxon signed-rank,
 *   Friedman
 *
 * All tests return p-values, test statistics, and effect sizes where
 * applicable, computed in `group-tests.js` and `categorical-tests.js` and
 * said here.
 */

import { isFiniteNumber } from '../../utils/number-utils.js';
import { finiteValues, requireNumericArrayLike, requireProbability } from './test-values.js';
import { friedmanTest, pairedTest, rankSumTest, rankVarianceTest, varianceTest, welchTest, wilcoxonSignedRank } from './group-tests.js';
import { valuesBySample } from './sample-means.js';
import { starsOf } from './significance.js';
import { chiSquaredIndependence, fisherExact2x2 } from './categorical-tests.js';
import { categoryCounts } from '../shared/category-counts.js';
import { ContractError } from '../../../utils/errors.js';
import { requireClonedRecord } from '../../../utils/exact-record.js';
import { NO_VALUE, endlessText, formatPValue } from '../../../utils/format-units.js';
import { comparedFirst, overReference } from '../../../words/over-reference.js';

/**
 * @typedef {Object} StatisticalResult
 * @property {string} testName - Name of the statistical test
 * @property {number} statistic - Test statistic value
 * @property {number} pValue - p-value
 * @property {string} significance - Its stars (`significance.js`), `ns`, or `N/A`
 * @property {number|null} effectSize - Effect size (if applicable)
 * @property {string|null} effectSizeType - Type of effect size (e.g., "Cohen's d", "Cramér's V")
 * @property {string} [pValueMethod] - Inference method used for the p-value
 * @property {string} interpretation - Human-readable interpretation
 */

// ============================================================================
// Helper Functions
// ============================================================================

/** The stars a p-value is given, `ns` for none and `N/A` where there is no p-value. */
export function significanceOf(pValue) {
  return isFiniteNumber(pValue) ? starsOf(pValue) || 'ns' : 'N/A';
}

const CATEGORY_TYPE_ORDER = new Map([
  ['boolean', 0],
  ['number', 1],
  ['string', 2]
]);

function requireCategoricalValue(value, groupIndex = null, valueIndex = null) {
  const type = typeof value;
  if (
    (type !== 'string' && type !== 'number' && type !== 'boolean')
    || (type === 'number' && !Number.isFinite(value))
  ) {
    const location = groupIndex === null
      ? ''
      : ` at group ${groupIndex + 1}, value ${valueIndex + 1}`;
    throw new ContractError('stats-categorical-value',
      `Categorical statistical value${location} must be a string, ` +
      'finite number, or boolean'
    );
  }
  return type;
}

function categoryText(value) {
  requireCategoricalValue(value);
  return String(value);
}

function compareCategoryValues(left, right) {
  const leftType = requireCategoricalValue(left);
  const rightType = requireCategoricalValue(right);
  const typeDifference =
    CATEGORY_TYPE_ORDER.get(leftType) -
    CATEGORY_TYPE_ORDER.get(rightType);
  if (typeDifference !== 0) return typeDifference;

  if (leftType === 'boolean') return Number(left) - Number(right);
  if (leftType === 'number') {
    return left - right;
  }

  return left < right ? -1 : left > right ? 1 : 0;
}

// ============================================================================
// Statistical Tests for Categorical Data
// ============================================================================

function buildCategoricalTable(pageData) {
  if (!Array.isArray(pageData)) {
    throw new ContractError('stats-categorical-pages', 'Categorical statistical page data must be an array');
  }
  const pageCounts = [];
  for (let groupIndex = 0; groupIndex < pageData.length; groupIndex++) {
    const page = pageData[groupIndex];
    if (
      page === null
      || typeof page !== 'object'
      || Array.isArray(page)
      || Object.getPrototypeOf(page) !== Object.prototype
      || typeof page.pageName !== 'string'
      || page.pageName.length === 0
      || page.pageName !== page.pageName.trim()
      || (
        !Array.isArray(page.values)
        && !(
          ArrayBuffer.isView(page.values)
          && !(page.values instanceof DataView)
        )
      )
    ) {
      throw new ContractError('stats-categorical-group',
        `Categorical statistical group ${groupIndex + 1} requires a trimmed ` +
        'pageName and array-like values'
      );
    }

    // The page's counts (taken once per values array, usually by the data
    // layer as it built the values). Every value is validated through its
    // distinct value — an invalid value is a key of its page's counts — and
    // only a page holding one is walked again, to name the first offending
    // value exactly as a value-by-value check would.
    const values = page.values;
    const counts = categoryCounts(values);
    for (const value of counts.keys()) {
      try {
        requireCategoricalValue(value);
      } catch {
        for (let valueIndex = 0; valueIndex < values.length; valueIndex++) {
          requireCategoricalValue(values[valueIndex], groupIndex, valueIndex);
        }
      }
    }
    pageCounts.push(counts);
  }

  const nonEmptyPageIndices = [];
  for (let index = 0; index < pageData.length; index++) {
    if (pageData[index].values.length > 0) nonEmptyPageIndices.push(index);
  }
  const categories = new Set();
  for (const index of nonEmptyPageIndices) {
    for (const value of pageCounts[index].keys()) categories.add(value);
  }
  const categoryValues = Array.from(categories).sort(compareCategoryValues);
  const rowLabels = nonEmptyPageIndices.map(index => pageData[index].pageName);

  const observed = nonEmptyPageIndices.map(index => {
    const counts = pageCounts[index];
    return categoryValues.map(category => counts.get(category) ?? 0);
  });

  const rowTotals = observed.map(row => row.reduce((sum, count) => sum + count, 0));
  const colTotals = categoryValues.map(
    (_, column) => observed.reduce((sum, row) => sum + row[column], 0)
  );
  const grandTotal = rowTotals.reduce((sum, count) => sum + count, 0);

  return { categoryValues, rowLabels, observed, rowTotals, colTotals, grandTotal };
}

function invalidCategoricalResult(testName, interpretation) {
  return {
    testName,
    statistic: NaN,
    pValue: NaN,
    significance: 'N/A',
    effectSize: null,
    effectSizeType: null,
    interpretation
  };
}

function chiSquaredTestFromTable(table) {
  const { categoryValues, observed, grandTotal } = table;
  if (grandTotal === 0) {
    return invalidCategoricalResult('Chi-squared test', 'No data available');
  }
  if (observed.length < 2) {
    return invalidCategoricalResult(
      'Chi-squared test',
      'Need at least 2 non-empty groups for comparison'
    );
  }
  if (categoryValues.length < 2) {
    return invalidCategoricalResult(
      'Chi-squared test',
      'Need at least 2 observed categories for comparison'
    );
  }
  // The one kernel Composition tests a table with (`categorical-tests.js`):
  // Yates's correction on a 2 x 2 table, as SciPy and R apply it.
  const test = chiSquaredIndependence(observed);
  if (test.minExpected < 5) {
    return invalidCategoricalResult(
      'Chi-squared test',
      'Pearson chi-squared inference is unavailable because an expected count ' +
        'is below 5; use an exact test or combine sparse categories'
    );
  }
  const { statistic: chiSq, df, pValue } = test;
  const testName = test.corrected ? "Chi-squared test (Yates's correction)" : 'Chi-squared test';

  // Cramér's V from the uncorrected statistic.
  const k = Math.min(observed.length, categoryValues.length);
  const cramersV = k > 1
    ? Math.sqrt(test.pearson / (grandTotal * (k - 1)))
    : 0;

  let effectInterpretation = '';
  if (cramersV < 0.1) effectInterpretation = 'negligible';
  else if (cramersV < 0.2) effectInterpretation = 'small';
  else if (cramersV < 0.4) effectInterpretation = 'medium';
  else effectInterpretation = 'large';

  const significance = significanceOf(pValue);
  return {
    testName,
    statistic: chiSq,
    pValue,
    significance,
    effectSize: cramersV,
    effectSizeType: "Cramér's V",
    df,
    interpretation: starsOf(pValue) !== ''
      ? `Significant difference in distributions (${effectInterpretation} effect)`
      : 'No significant difference in distributions'
  };
}

function fisherExactTestFromTable(table) {
  const { categoryValues, rowLabels, observed, grandTotal } = table;
  if (grandTotal === 0) {
    return invalidCategoricalResult("Fisher's exact test", 'No data available');
  }
  if (observed.length !== 2 || categoryValues.length !== 2) {
    return invalidCategoricalResult(
      "Fisher's exact test",
      "Fisher's exact test requires exactly 2 groups and 2 categories"
    );
  }

  const [[a, b], [c, d]] = observed;
  const { oddsRatio, pValue } = fisherExact2x2(a, b, c, d);
  const significance = significanceOf(pValue);
  // The odds of the second category over the first are as many times higher in the second group as the other way round.
  const oddsRatioContrast = [rowLabels, categoryValues.map(categoryText)].map(two => overReference(...comparedFirst(two))).join('; ');

  return {
    testName: "Fisher's exact test",
    statistic: oddsRatio,
    pValue,
    significance,
    effectSize: Number.isNaN(oddsRatio) ? null : oddsRatio,
    effectSizeType: `sample OR (${oddsRatioContrast})`,
    pValueMethod: 'Exact (two-sided)',
    interpretation: starsOf(pValue) !== ''
      ? 'Significant association between group and category'
      : 'No significant association between group and category'
  };
}

function shouldUseFisherExact(table) {
  const { categoryValues, observed, grandTotal } = table;
  if (observed.length !== 2 || categoryValues.length !== 2 || grandTotal === 0) {
    return false;
  }
  return chiSquaredIndependence(observed).minExpected < 5;
}

// ============================================================================
// Statistical Tests for Continuous Data
// ============================================================================

/** Why a test was not made, said (`group-tests.js` `TestRefusal`). */
const REFUSED = Object.freeze({
  'few-groups': 'Need at least 2 groups',
  'few-groups-with-values': 'Need at least 2 non-empty groups',
});

/** The word for an effect's size: the first of `steps` (`[below, word]`) it is under, `most` past them all. */
const effectWord = (size, steps, most) => steps.find(([below]) => size < below)?.[1] ?? most;
/** An effect that is a share of the variance (eta-squared, epsilon-squared). */
const shareWord = share => effectWord(share, [[0.01, 'negligible'], [0.06, 'small'], [0.14, 'medium']], 'large');

/**
 * A test's numbers as the comparison shows them (`StatisticalResult`).
 *
 * @param {string} testName
 * @param {import('./group-tests.js').GroupTest} test
 * @param {{refused: Record<string, string>, effectSizeType: string, pValueMethod?: string, found: () => string, none: string}} words -
 *   `found` and `none`: what a p-value below 0.05 and one that is not mean
 * @returns {StatisticalResult}
 */
function said(testName, { statistic, pValue, effectSize, df, refused }, words) {
  return {
    testName,
    statistic,
    pValue,
    significance: refused === null ? significanceOf(pValue) : 'N/A',
    effectSize,
    effectSizeType: refused === null ? words.effectSizeType : null,
    ...(df === null ? {} : { df }),
    ...(refused === null && words.pValueMethod !== undefined ? { pValueMethod: words.pValueMethod } : {}),
    interpretation: refused !== null ? words.refused[refused] : starsOf(pValue) !== '' ? words.found() : words.none
  };
}

/**
 * Welch's t-test of two groups' means.
 * @param {ArrayLike<number>} group1 - First group values
 * @param {ArrayLike<number>} group2 - Second group values
 * @returns {StatisticalResult}
 */
export function tTest(group1, group2) {
  const test = welchTest(group1, group2);
  return said("Welch's t-test", test, {
    refused: {
      'few-values': 'Need at least 2 samples in each group',
      'moments-not-finite': 'Welch inference is undefined because the sample moments are not finite'
    },
    effectSizeType: "Cohen's d",
    found: () => `Significant difference between means (${test.effectSize === null
      ? 'effect size undefined because within-group variance is zero'
      : `${effectWord(Math.abs(test.effectSize), [[0.2, 'negligible'], [0.5, 'small'], [0.8, 'medium']], 'large')} effect`})`,
    none: 'No significant difference between means'
  });
}

/**
 * Mann-Whitney U test (non-parametric alternative to t-test)
 * @param {ArrayLike<number>} group1 - First group values
 * @param {ArrayLike<number>} group2 - Second group values
 * @returns {StatisticalResult}
 */
export function mannWhitneyU(group1, group2) {
  const test = rankSumTest(group1, group2);
  return said('Mann-Whitney U', test, {
    refused: { 'few-values': 'Need at least 1 sample in each group' },
    effectSizeType: 'rank-biserial r',
    pValueMethod: test.exact ? 'Exact' : 'Asymptotic (tie/continuity corrected)',
    found: () => `Significant difference in distributions (${effectWord(Math.abs(test.effectSize), [[0.1, 'negligible'], [0.3, 'small'], [0.5, 'medium']], 'large')} effect)`,
    none: 'No significant difference in distributions'
  });
}

/**
 * One-way ANOVA: the means of several groups.
 * @param {ArrayLike<number>[]} groups - Array of group value arrays
 * @returns {StatisticalResult}
 */
export function oneWayANOVA(groups) {
  const test = varianceTest(groups);
  return said('One-way ANOVA', test, {
    refused: {
      ...REFUSED,
      'no-residual-df': 'Insufficient degrees of freedom',
      constant: 'ANOVA is undefined because all groups have identical constant values'
    },
    effectSizeType: 'η²',
    found: () => `Significant difference among group means (${shareWord(test.effectSize)} effect)`,
    none: 'No significant difference among group means'
  });
}

/**
 * Kruskal-Wallis H test (non-parametric alternative to ANOVA)
 * @param {ArrayLike<number>[]} groups - Array of group value arrays
 * @returns {StatisticalResult}
 */
export function kruskalWallis(groups) {
  const test = rankVarianceTest(groups);
  return said('Kruskal-Wallis H', test, {
    refused: { ...REFUSED, tied: 'Kruskal-Wallis is undefined because all values are tied' },
    effectSizeType: 'ε²',
    found: () => `Significant difference among group distributions (${shareWord(test.effectSize)} effect)`,
    none: 'No significant difference among group distributions'
  });
}

/** Why the groups' shared samples make no test. */
const FEW_PAIRS = 'Need at least 2 samples with a value in every group';

/**
 * Paired t-test: the mean of what each sample differs by.
 * @param {ArrayLike<number>} group1 - Each sample's value in the one group, NaN for none
 * @param {ArrayLike<number>} group2 - And in the other
 * @returns {StatisticalResult}
 */
function pairedTTest(group1, group2) {
  const test = pairedTest(group1, group2);
  return said('Paired t-test', test, {
    refused: {
      'few-pairs': FEW_PAIRS,
      'moments-not-finite': 'The paired t-test is undefined because the moments of the differences are not finite'
    },
    effectSizeType: "Cohen's d of the differences",
    found: () => `Significant difference within the samples${test.effectSize === null
      ? ', the same in each of them'
      : ` (${effectWord(Math.abs(test.effectSize), [[0.2, 'negligible'], [0.5, 'small'], [0.8, 'medium']], 'large')} effect)`}`,
    none: 'No significant difference within the samples'
  });
}

/**
 * Wilcoxon signed-rank test: the paired t-test's by ranks.
 * @param {ArrayLike<number>} group1
 * @param {ArrayLike<number>} group2
 * @param {number} pairs - The samples with a value in both
 * @returns {StatisticalResult}
 */
function signedRankTest(group1, group2, pairs) {
  const { statistic, pValue, effectSize, n, exact } = wilcoxonSignedRank(group1, group2);
  const refused = pairs < 2 ? 'few-pairs' : n === 0 ? 'no-difference' : null;
  return said('Wilcoxon signed-rank', { statistic, pValue: refused === null ? pValue : NaN, effectSize: refused === null ? effectSize : null, df: null, refused }, {
    refused: { 'few-pairs': FEW_PAIRS, 'no-difference': 'Every sample has the same value in both groups' },
    effectSizeType: 'rank-biserial r',
    pValueMethod: exact ? 'Exact' : 'Asymptotic (tie/continuity corrected)',
    found: () => `Significant difference within the samples (${effectWord(Math.abs(effectSize), [[0.1, 'negligible'], [0.3, 'small'], [0.5, 'medium']], 'large')} effect)`,
    none: 'No significant difference within the samples'
  });
}

/**
 * Friedman's test: several groups of the same samples, by ranks within each.
 * @param {ArrayLike<number>[]} groups - By group: each sample's value, NaN for none
 * @returns {StatisticalResult}
 */
function friedman(groups) {
  const test = friedmanTest(groups);
  return said('Friedman', test, {
    refused: { ...REFUSED, 'few-pairs': FEW_PAIRS, tied: "Friedman's test is undefined because every sample has one value in all groups" },
    effectSizeType: "Kendall's W",
    found: () => `Significant difference among the groups within the samples (${effectWord(test.effectSize, [[0.1, 'negligible'], [0.3, 'small'], [0.5, 'medium']], 'large')} effect)`,
    none: 'No significant difference among the groups within the samples'
  });
}

// ============================================================================
// Main Analysis Function
// ============================================================================

const CATEGORICAL_DATA_TYPES = new Set(['categorical', 'categorical_obs']);
const CONTINUOUS_DATA_TYPES = new Set([
  'continuous',
  'continuous_obs',
  'gene_expression'
]);

function requireContinuousPageData(pageData) {
  if (!Array.isArray(pageData)) {
    throw new ContractError('stats-continuous-pages', 'Continuous statistical page data must be an array');
  }
  for (let index = 0; index < pageData.length; index++) {
    const page = requireClonedRecord(
      pageData[index],
      `Continuous statistical group ${index + 1}`
    );
    if (
      typeof page.pageName !== 'string'
      || page.pageName.length === 0
      || page.pageName !== page.pageName.trim()
    ) {
      throw new ContractError('stats-continuous-group',
        `Continuous statistical group ${index + 1} requires a trimmed pageName`
      );
    }
    requireNumericArrayLike(
      page.values,
      `Continuous statistical group ${index + 1} values`
    );
  }
  return pageData;
}

/** A test of two groups with which of them its statistic and its effect are over, said beside the effect. */
const saidOver = (result, sides) => (result.effectSizeType === null ? result
  : { ...result, effectSizeType: `${result.effectSizeType} (${overReference(...sides)})` });

/** The place of the reference among pages or groups: the one marked (`isReference`), else the first listed. */
export const referencePlace = (/** @type {ReadonlyArray<{isReference?: boolean}>} */ pageData) => Math.max(0, pageData.findIndex(({ isReference }) => isReference === true));

/** Of two pages or groups, the reference first; more as they are listed. @param {Object[]} listed */
const referenceFirst = listed => (Array.isArray(listed) && listed.length === 2 && referencePlace(listed) === 1 ? [listed[1], listed[0]] : listed);

/**
 * Run appropriate statistical test based on data type and number of groups.
 * Of two, one is the reference the other is over (`words/over-reference.js`,
 * `referencePlace`).
 * @param {Object[]} listed - Array of page data objects, as they are listed
 * @param {string} dataType - 'categorical' or 'continuous'
 * @returns {StatisticalResult[]} Array of test results
 */
export function runStatisticalTests(listed, dataType) {
  if (
    !CATEGORICAL_DATA_TYPES.has(dataType)
    && !CONTINUOUS_DATA_TYPES.has(dataType)
  ) {
    throw new ContractError('stats-data-type', `Unsupported statistical data type: ${String(dataType)}`);
  }
  const pageData = referenceFirst(listed);

  const categoricalTable = CATEGORICAL_DATA_TYPES.has(dataType)
    ? buildCategoricalTable(pageData)
    : null;
  if (categoricalTable === null) {
    requireContinuousPageData(pageData);
  }

  const results = [];

  if (pageData.length < 2) {
    return [{
      testName: 'Statistical Analysis',
      statistic: NaN,
      pValue: NaN,
      significance: 'N/A',
      effectSize: null,
      effectSizeType: null,
      interpretation: 'Select at least 2 pages to compare'
    }];
  }

  if (categoricalTable !== null) {
    results.push(
      shouldUseFisherExact(categoricalTable)
        ? fisherExactTestFromTable(categoricalTable)
        : chiSquaredTestFromTable(categoricalTable)
    );
  } else {
    // Continuous data tests
    const groups = pageData.map((page, index) =>
      finiteValues(page.values, `Continuous statistical group ${index + 1} values`)
    );

    if (groups.length === 2) {
      const sides = comparedFirst(pageData.map(({ pageName }) => pageName));
      const [compared, reference] = comparedFirst(groups);
      results.push(saidOver(tTest(compared, reference), sides), saidOver(mannWhitneyU(compared, reference), sides));
    } else {
      // Multi-group comparisons
      results.push(oneWayANOVA(groups));
      results.push(kruskalWallis(groups));
    }
  }

  return results;
}

/**
 * The tests between groups of one value a sample (`sample-means.js`). Groups
 * that share no sample are compared as any groups; where some are in two of
 * them or more, the groups are not independent, and each sample is compared
 * with itself, over those with a value in every group.
 *
 * @param {Object[]} listed - As they are listed; of two, one is the reference (`referencePlace`)
 * @returns {{results: StatisticalResult[], samples: number, within: number|null}} `samples`: those of the groups; `within`:
 *   how many of them are compared with themselves, null where none is in two groups
 */
export function runSampleTests(listed) {
  const pageData = referenceFirst(listed);
  const { groups, samples, inSeveral, inEvery } = valuesBySample(requireContinuousPageData(pageData));
  if (inSeveral === 0) return { results: runStatisticalTests(pageData, 'continuous'), samples, within: null };
  if (groups.length > 2) return { results: [friedman(groups)], samples, within: inEvery };
  const sides = comparedFirst(pageData.map(({ pageName }) => pageName));
  const [compared, reference] = comparedFirst(groups);
  return {
    results: [saidOver(pairedTTest(compared, reference), sides), saidOver(signedRankTest(compared, reference, inEvery), sides)],
    samples, within: inEvery,
  };
}

/**
 * Format statistical result for display
 * @param {StatisticalResult} result
 * @returns {Object} Formatted display object
 */
export function formatStatisticalResult(result) {
  requireClonedRecord(result, 'Statistical result');
  for (const key of ['testName', 'significance', 'interpretation']) {
    if (typeof result[key] !== 'string' || result[key].length === 0) {
      throw new ContractError('stats-result-text', `Statistical result ${key} must be a non-empty string`);
    }
  }
  if (
    typeof result.statistic !== 'number'
    || typeof result.pValue !== 'number'
    || (
      result.effectSize !== null
      && typeof result.effectSize !== 'number'
    )
    || (
      result.effectSizeType !== null
      && (
        typeof result.effectSizeType !== 'string'
        || result.effectSizeType.length === 0
      )
    )
  ) {
    throw new ContractError('stats-result-numbers', 'Statistical result contains an invalid numeric contract');
  }
  if (
    Object.hasOwn(result, 'pValueMethod')
    && (
      typeof result.pValueMethod !== 'string'
      || result.pValueMethod.length === 0
    )
  ) {
    throw new ContractError('stats-result-p-value-method',
      'Statistical result pValueMethod must be a non-empty string when present'
    );
  }

  let statistic = NO_VALUE;
  if (Math.abs(result.statistic) === Infinity) statistic = endlessText(result.statistic);
  else if (isFiniteNumber(result.statistic)) statistic = result.statistic.toFixed(3);

  let effectSize = NO_VALUE;
  if (Math.abs(result.effectSize) === Infinity) {
    effectSize = `${endlessText(result.effectSize)} (${result.effectSizeType})`;
  } else if (result.effectSize !== null && isFiniteNumber(result.effectSize)) {
    effectSize = `${result.effectSize.toFixed(3)} (${result.effectSizeType})`;
  }

  return {
    test: result.testName,
    statistic,
    pValue: !isFiniteNumber(result.pValue) ? NO_VALUE : formatPValue(requireProbability(result.pValue, 'Displayed p-value')),
    significance: result.significance,
    effectSize,
    method: Object.hasOwn(result, 'pValueMethod')
      ? result.pValueMethod
      : null,
    interpretation: result.interpretation
  };
}

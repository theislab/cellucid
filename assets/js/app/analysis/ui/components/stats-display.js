/**
 * Statistics Display Components
 *
 * UI components for displaying statistical analysis results:
 * - Summary statistics table
 * - Statistical annotations panel with significance tests
 */

import { mostPressingTone } from './result-line.js';
import { benjaminiHochbergAdjusted } from '../../stats/corrected-p-values.js';
import { formatStatisticalResult, referencePlace, runSampleTests, runStatisticalTests, significanceOf } from '../../stats/statistical-tests.js';
import { LEVELS } from '../../stats/significance.js';
import { SAMPLES_LABEL } from '../../options/samples-option.js';
import { samplesTestedSaid } from '../../stats/sample-means-words.js';
import { categoryCounts } from '../../shared/category-counts.js';
import { computeStats } from '../../shared/number-utils.js';
import { getComputeManager } from '../../operations/compute-manager.js';
import { OperationType } from '../../operations/operations.js';
import { sharedCellsReason } from '../../shared/page-overlap.js';
import { formatCount, formatCountOf, formatPValue, formatPercent } from '../../../../utils/format-units.js';
import { createButton, createFactList } from '../../../ui/components/controls.js';
import { formatDecimal } from '../../../ui/components/display-format.js';
import { createResultTable, createTableNote } from '../../../ui/components/result-table.js';
import { aboveZero, againstReference, comparedFirst } from '../../../../words/over-reference.js';

// =============================================================================
// LARGE PAGES: STATISTICS ON THE ANALYSIS WORKERS
// =============================================================================

/**
 * Finite values (over all pages) from which the summary and the tests of
 * continuous pages are computed by an analysis worker before they are shown:
 * their order statistics and tests are linear-time but still take time
 * proportional to the values on the thread that draws the interface
 * (measured: 37_decisions_analysis.md).
 */
const WORKER_MIN_VALUES = 200_000;

/** @type {WeakMap<ArrayLike<number>, ReturnType<typeof computeStats>>} */
const summaryCache = new WeakMap();

/**
 * Test results per first page-values array of what was compared (the pages,
 * or the parts of one group: `comparisonsOf`): the arrays, names, reference
 * and data type they were computed for, and the results.
 * @type {WeakMap<ArrayLike<unknown>, {arrays: ArrayLike<unknown>[], names: string[], reference: number, dataType: string, results: Object[]}>}
 */
const testsCache = new WeakMap();

const CONTINUOUS_TYPES = new Set(['continuous', 'continuous_obs', 'gene_expression']);

function cachedTests(pageData, dataType) {
  if (!Array.isArray(pageData) || pageData.length === 0) return null;
  const entry = testsCache.get(pageData[0].values);
  if (
    entry === undefined ||
    entry.dataType !== dataType ||
    entry.reference !== referencePlace(pageData) ||
    entry.arrays.length !== pageData.length ||
    entry.arrays.some((values, i) => values !== pageData[i].values) ||
    entry.names.some((name, i) => name !== pageData[i].pageName)
  ) {
    return null;
  }
  return entry.results;
}

function typedCopy(values) {
  return ArrayBuffer.isView(values) ? values : Float64Array.from(values);
}

/**
 * Compute the summary statistics and the statistical tests of large
 * continuous pages on the analysis workers, so that `renderSummaryStats` and
 * `renderStatisticalAnnotations` only read them. Each is the same function
 * wherever it runs (`computeStats`, `runStatisticalTests`), so the numbers are
 * the ones this thread would compute. Categorical pages need nothing: their
 * counts are taken as the page values are built.
 *
 * @param {Object[]} pageData
 * @param {string} dataType
 */
export async function preparePageStatistics(pageData, dataType) {
  if (!Array.isArray(pageData) || !CONTINUOUS_TYPES.has(dataType)) return;
  let total = 0;
  for (const pd of pageData) total += pd.values.length;
  if (total < WORKER_MIN_VALUES) return;
  const manager = getComputeManager();
  await manager.init();
  const work = [prepareStatisticalTests(pageData, dataType)];
  for (const pd of pageData) {
    if (summaryCache.has(pd.values)) continue;
    work.push(manager.execute(
      OperationType.COMPUTE_SUMMARY_STATISTICS,
      { values: typedCopy(pd.values) },
      { transfer: !ArrayBuffer.isView(pd.values) }
    ).then(({ _compute, ...stats }) => summaryCache.set(pd.values, stats)));
  }
  await Promise.all(work);
}

/**
 * The groups of split pages, each with what it is split into: the pages of
 * one name, called by their `series`. Those are what is compared then, not
 * one group with the next.
 * @param {Object[]} pageData
 * @returns {Object[][]}
 */
function splitGroups(pageData) {
  const groups = new Map();
  for (const pd of pageData) {
    if (!groups.has(pd.pageName)) groups.set(pd.pageName, []);
    groups.get(pd.pageName).push({ pageId: pd.pageId, pageName: pd.series, of: pd.pageName, isReference: pd.isReference === true, values: pd.values, ...(pd.samples === undefined ? {} : { samples: pd.samples }) });
  }
  return [...groups.values()].filter(parts => parts.length > 1);
}

/** What is compared with what: the pages, or inside each group of split ones its parts. */
const comparisonsOf = pageData => (pageData[0].series === undefined ? [pageData] : splitGroups(pageData));

/**
 * Run the statistical tests between large continuous pages on the analysis
 * workers, so that `statisticalTestsOf` only reads them. Pages that share
 * cells are not tested (`renderStatisticalAnnotations`), and few values are
 * tested where they are read.
 *
 * @param {Object[]} pageData
 * @param {string} dataType
 * @param {{signal?: AbortSignal|null}} [options]
 */
export async function prepareStatisticalTests(pageData, dataType, { signal = null } = {}) {
  if (!CONTINUOUS_TYPES.has(dataType) || pageData.length < 2 || pageData[0].samples !== undefined || pageData.reduce((sum, pd) => sum + pd.values.length, 0) < WORKER_MIN_VALUES) return;
  const untested = comparisonsOf(pageData).filter(compared => cachedTests(compared, dataType) === null);
  if (untested.length === 0 || sharedCellsReason(pageData) !== null) return;
  const manager = getComputeManager();
  await manager.init();
  await Promise.all(untested.map(async compared => {
    const pages = compared.map(pd => ({ pageName: pd.pageName, isReference: pd.isReference === true, values: typedCopy(pd.values) }));
    const { results } = await manager.execute(OperationType.COMPUTE_STATISTICAL_TESTS, { pages, dataType }, { transfer: false, signal });
    testsCache.set(compared[0].values, {
      arrays: compared.map(pd => pd.values),
      names: compared.map(pd => pd.pageName),
      reference: referencePlace(compared),
      dataType,
      results
    });
  }));
}

/**
 * The statistical tests between pages (`runStatisticalTests`; of one value a
 * sample `runSampleTests`): those an analysis worker ran of these very values
 * (`prepareStatisticalTests`), else run here.
 *
 * @param {Object[]} pageData
 * @param {string} dataType
 */
export function statisticalTestsOf(pageData, dataType) {
  if (pageData[0]?.samples !== undefined) return runSampleTests(pageData).results;
  return cachedTests(pageData, dataType) ?? runStatisticalTests(pageData, dataType);
}

// =============================================================================
// SUMMARY STATISTICS
// =============================================================================

/**
 * Render summary statistics table
 * @param {HTMLElement} container - Container element
 * @param {Object[]} pageData - Page data with statistics
 * @param {string} variableName - Variable name
 * @param {string[]} [namedBy] - What names a page's row: the page, or the field it is a group of and the one that is split by
 */
export function renderSummaryStats(container, pageData, variableName, namedBy = ['Page']) {
  container.replaceChildren();
  if (!pageData || pageData.length === 0) return;
  const { element } = pageData[0]?.variableInfo?.kind === 'category'
    ? categoryTable(pageData, variableName ?? '')
    : statisticsTable(pageData, namedBy);
  container.appendChild(element);
}

/** How many of each page's cells are of each category, and their share of the page. */
function categoryTable(pageData, variableName) {
  // Each page's counts, taken once per values array.
  const counts = pageData.map(({ values }) => categoryCounts(values));
  const countOf = (category, page) => counts[page].get(category) ?? 0;
  return createResultTable({
    label: `Cells by ${variableName}`,
    columns: [
      { key: 'category', title: variableName, words: category => String(category ?? '') },
      ...pageData.map(({ pageName, cellCount }, page) => ({
        key: `page-${page}`, title: pageName ?? '', number: category => countOf(category, page),
        text: count => `${formatCount(count)} (${formatPercent(cellCount > 0 ? 100 * count / cellCount : 0, 1)})`,
      })),
    ],
    rows: [...new Set(counts.flatMap(each => [...each.keys()]))],
  });
}

/** A row a page or a group: there may be many, and what is said of each is always the same. */
function statisticsTable(pageData, namedBy) {
  // Computed by an analysis worker beforehand for a large page (`preparePageStatistics`), on this thread otherwise.
  const statistics = pageData.map(({ values }) => summaryCache.get(values) ?? computeStats(values));
  const statistic = (key, title, hint) => ({
    key, title, hint, number: page => (statistics[page].count > 0 ? statistics[page][key] : NaN),
  });
  return createResultTable({
    label: `Statistics of each ${namedBy.length === 1 && namedBy[0] === 'Page' ? 'page' : 'group'}`,
    columns: [
      { key: 'name', title: namedBy[0], words: page => pageData[page].pageName ?? '' },
      ...namedBy.slice(1).map(title => ({ key: 'series', title, words: page => pageData[page].series ?? '' })),
      ...(pageData[0].samples === undefined ? [] : [{ key: 'samples', title: 'Samples', number: page => pageData[page].samples.names.length, text: formatCount }]),
      { key: 'count', title: 'Cells', number: page => pageData[page].samples?.cells.reduce((sum, cells) => sum + cells, 0) ?? statistics[page].count, text: formatCount },
      statistic('mean', 'Mean'),
      statistic('median', 'Median'),
      statistic('min', 'Min'),
      statistic('max', 'Max'),
      statistic('std', 'Pop. SD', 'Population standard deviation: divided by n, as numpy.std'),
    ],
    rows: pageData.map((_, page) => page),
  });
}

// =============================================================================
// STATISTICAL ANNOTATIONS
// =============================================================================

/**
 * The test inside each group of split pages: its parts compared by their
 * ranks, one row a group, the p-values adjusted over the groups.
 */
function renderSplitTests(container, pageData, dataType) {
  const groups = splitGroups(pageData);
  if (groups.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty-state';
    empty.textContent = 'No group has cells in two parts to compare.';
    container.appendChild(empty);
    return;
  }
  // The last of a comparison's tests is the one of ranks.
  const results = groups.map(parts => statisticalTestsOf(parts, dataType).at(-1));
  const { adjustedPValues } = benjaminiHochbergAdjusted(results.map(result => result.pValue));

  const parts = [...new Set(pageData.map(pd => pd.series))];
  const reference = pageData[referencePlace(pageData)].series;
  const two = parts.length === 2 ? comparedFirst(parts, parts.indexOf(reference)) : null;
  const ofSamples = pageData[0].samples !== undefined;
  const compares = two !== null ? `${againstReference(...two)}` : `its ${formatCountOf(parts.length, 'part')}`;
  container.appendChild(createTableNote(ofSamples
    ? `Inside each group, ${compares}, adjusted over the groups (Benjamini-Hochberg). ${samplesTestedSaid(groups)}`
    : `Inside each group, ${compares} (${two !== null ? 'Mann-Whitney U' : 'Mann-Whitney U for two, Kruskal-Wallis for more'}), adjusted over the groups (Benjamini-Hochberg). Every cell counts as a replicate here, which overstates the evidence: to compare samples, choose ${SAMPLES_LABEL}.`));

  container.appendChild(createResultTable({
    label: 'Test inside each group',
    columns: [
      { key: 'group', title: 'Group', words: at => groups[at][0].of },
      ...(ofSamples ? [{ key: 'test', title: 'Test', words: at => results[at].testName }] : []),
      {
        key: 'effect', title: 'Effect',
        hint: two !== null ? `Rank-biserial r: ${aboveZero(two[0], 'higher')}` : `Rank-biserial r of two parts, over ${reference} where it is one of them, else over the one listed first; ε² of more${ofSamples ? ", Kendall's W where they share samples" : ''}`,
        number: at => results[at].effectSize ?? NaN,
        // None is written 0.000, on whichever side of it.
        text: effect => formatDecimal(Math.abs(effect) < 0.0005 ? 0 : effect, 3),
      },
      {
        key: 'adjusted', title: 'Adj. p', number: at => adjustedPValues[at], text: p => `${formatPValue(p)} ${significanceOf(p)}`,
        missing: at => results[at].interpretation, ascending: true,
      },
      { key: 'p', title: 'p', number: at => results[at].pValue, text: formatPValue, ascending: true },
    ],
    rows: groups.map((_, at) => at),
  }).element);
}

/**
 * Render statistical annotations panel
 * Shows appropriate statistical tests based on data type and number of groups
 * @param {HTMLElement} container - Container element
 * @param {Object[]} pageData - Page data with values
 * @param {string} dataType - 'categorical_obs', 'continuous_obs', or 'gene_expression'
 * @param {import('../../stats/replicate-words.js').ReplicateCaution|null} caution - What the tests of these cells take
 *   for granted, said above them
 * @param {(options: Object) => void} onUse - Takes the options that answer it, at a press of the caution's button
 */
export function renderStatisticalAnnotations(container, pageData, dataType, caution, onUse) {
  container.innerHTML = '';

  if (!pageData || pageData.length < 2) {
    const empty = document.createElement('p');
    empty.className = 'empty-state';
    empty.textContent = 'Statistics need two or more pages or groups.';
    container.appendChild(empty);
    return;
  }

  // Tests of independent groups do not apply to pages that share cells:
  // said instead, as differential expression refuses such groups.
  const note = (text, tone, name) => {
    const line = document.createElement('p');
    line.className = `status-line ${name}`;
    line.dataset.tone = tone;
    line.setAttribute('role', 'status');
    line.textContent = text;
    container.appendChild(line);
  };
  const shared = sharedCellsReason(pageData);
  if (shared !== null) {
    note(shared, 'warning', 'analysis-shared-cells');
    return;
  }
  if (caution !== null) {
    note(caution.value, mostPressingTone([caution.tone]), 'analysis-cells-of-donors');
    const { use } = caution;
    if (use !== null) container.appendChild(createButton({ label: use.label, variant: 'quiet-primary', className: 'btn-compact', onClick: () => onUse(use.options) }));
  }
  if (pageData[0].series !== undefined) {
    renderSplitTests(container, pageData, dataType);
    return;
  }

  if (pageData[0].samples !== undefined) container.appendChild(createTableNote(samplesTestedSaid([pageData])));
  const results = statisticalTestsOf(pageData, dataType);

  // Create results display
  const resultsDiv = document.createElement('div');
  resultsDiv.className = 'analysis-annotations-results';

  for (const result of results) {
    const formatted = formatStatisticalResult(result);

    const testCard = document.createElement('div');
    testCard.className = 'analysis-test-card';

    // Test name and significance
    const headerRow = document.createElement('div');
    headerRow.className = 'analysis-test-header';

    const testName = document.createElement('span');
    testName.className = 'analysis-test-name';
    testName.textContent = formatted.test;

    const significance = document.createElement('span');
    const isUnavailable = result.significance === 'N/A';
    significance.className = `analysis-test-significance ${
      result.significance === 'ns' || isUnavailable ? 'not-significant' : 'significant'
    }`;
    significance.textContent = result.significance;
    significance.title = isUnavailable
      ? 'Statistical significance is not available'
      : result.significance === 'ns'
      ? `Not significant (p > ${LEVELS[0].most})`
      : `p ≤ ${LEVELS.find(({ stars }) => stars === result.significance).most}`;

    headerRow.appendChild(testName);
    headerRow.appendChild(significance);
    testCard.appendChild(headerRow);

    testCard.appendChild(createFactList([
      { label: 'Statistic', value: formatted.statistic },
      { label: 'p-value', value: formatted.pValue },
      ...(formatted.method ? [{ label: 'Method', value: formatted.method }] : []),
      ...(result.effectSize === null ? [] : [{ label: 'Effect size', value: formatted.effectSize }]),
    ]));

    // Interpretation
    const interpretation = document.createElement('div');
    interpretation.className = 'analysis-test-interpretation';
    interpretation.textContent = formatted.interpretation;
    testCard.appendChild(interpretation);

    resultsDiv.appendChild(testCard);
  }

  container.appendChild(resultsDiv);

  // Add legend
  const legend = document.createElement('div');
  legend.className = 'analysis-annotations-legend';
  legend.innerHTML = `
    <span class="legend-item"><span class="sig-marker sig-ns">ns</span> not significant</span>
    ${LEVELS.map(({ stars, most }, at) => `<span class="legend-item"><span class="sig-marker sig-${at + 1}">${stars}</span> p ≤ ${most}</span>`).join('\n    ')}
  `;
  container.appendChild(legend);
}

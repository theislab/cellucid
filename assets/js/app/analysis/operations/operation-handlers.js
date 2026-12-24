/**
 * Shared Operation Handlers for Compute Module
 *
 * Contains the operation implementations used by:
 * - worker-tasks.js (a pool worker's tasks)
 * - compute-manager.js (explicitly selected CPU context)
 *
 * Each handler is a pure function that takes a payload and returns a result.
 * No side effects, no external state dependencies.
 *
 * IMPORTANT: This file is designed to work in both browser and worker contexts.
 * Do NOT import browser-specific APIs or modules that require DOM access.
 */

import { OperationType } from './operations.js';
import { finiteMedian } from './finite-median.js';
import { neighborMeans } from './neighbor-means.js';
import { kernelDensityAt, selectSorted } from './math-utils.js';
import { computeCorrelation } from './correlation.js';
import {
  clearTwoGroupContext,
  computeDifferential,
  computeDifferentialOfColumns,
  computeDifferentialOfSubset,
  setTwoGroupContext
} from './two-group-tests.js';
import { computeStats, finiteNumbers, finiteNumbersReport } from '../shared/number-utils.js';
import { pseudobulkLimma } from '../stats/pseudobulk.js';
import { QUASI_LIKELIHOOD_STEPS } from '../stats/quasi-likelihood.js';
import { mapOfSamples } from '../stats/sample-map.js';
import { largestClones, runClones } from '../stats/clones-run.js';
import { runStatisticalTests } from '../stats/statistical-tests.js';
import { plotlyBoxCalc } from '../plots/plotly-box-statistics.js';
import { histogramSamples } from '../plots/plotly-histogram-bins.js';
import { scatterDensity } from '../plots/plotly-density-bins.js';
import { densityCurveOrPlan } from '../plots/density-curve.js';
import {
  clusteringItems,
  dendrogramLeafOrder,
  linkage,
  pairwiseDistanceRows
} from '../../../numerics/hierarchy.js';
import { markerStatisticsCSV, perCellCSVRows } from './csv-export.js';
import { clearCellScale, setCellScale } from './task-values.js';
import { plotlyViolinDensitySteps, plotlyViolinSteps } from '../plots/plotly-violin-density.js';
import { finishSteps } from '../shared/concurrency-utils.js';
import { compositionCounts } from './composition-counts.js';
import {
  createGroupSummaryContext,
  summarizeGenesByGroup
} from './group-expression-summary.js';
import { listOverRepresentation, networkActivity, rankedFirstDraws, rankedSecondDraws } from './gene-set-tests.js';
import { ContractError } from '../../../utils/errors.js';

// ============================================================================
// Statistical Computation Operations
// ============================================================================

/**
 * Evaluate a Gaussian kernel density at a slice of evaluation points.
 *
 * @param {Object} payload
 * @param {Float64Array} payload.support - Distinct values, or every value
 * @param {Float64Array} payload.weights - Multiplicity of each support value
 * @param {Float64Array} payload.xs - Evaluation points of this slice
 * @param {number} payload.bandwidth - Kernel bandwidth
 * @param {number} payload.count - Number of values the support stands for
 * @returns {{density: Float64Array}}
 */
function computeKernelDensity(payload) {
  const { support, weights, xs, bandwidth, count } = payload;
  if (!(support instanceof Float64Array) && !(support instanceof Float32Array)) {
    throw new ContractError('density-support', 'Kernel density support must be a Float64Array or Float32Array');
  }
  if (weights !== null && !(weights instanceof Float64Array)) {
    throw new ContractError('density-weights', 'Kernel density weights must be a Float64Array or null (unit weights)');
  }
  if (!(xs instanceof Float64Array)) {
    throw new ContractError('density-positions', 'Kernel density xs must be a Float64Array');
  }
  if (weights !== null && weights.length !== support.length) {
    throw Object.assign(new RangeError('Kernel density weights must align with the support'), { code: 'density-weights' });
  }
  if (!(bandwidth > 0) || !Number.isFinite(bandwidth)) {
    throw Object.assign(new RangeError('Kernel density bandwidth must be a positive finite number'), { code: 'density-bandwidth' });
  }
  if (!Number.isSafeInteger(count) || count <= 0) {
    throw Object.assign(new RangeError('Kernel density count must be a positive safe integer'), { code: 'density-count' });
  }
  return { density: kernelDensityAt(support, weights, xs, bandwidth, count) };
}

/**
 * The calcdata entry Plotly's box calc builds from a page's finite values, and
 * those values in its order (`plotlyBoxCalc`; null for a page with no finite
 * value), with the finite values for the caller to adopt. A box and a violin
 * are handed the same entry.
 *
 * @param {Object} payload
 * @param {Float32Array|Float64Array} payload.values - A page's values
 * @returns {{calc: import('../plots/plotly-box-statistics.js').PlotlyBoxCalc|null, finiteCount: number, finite: ArrayLike<number>|null}}
 */
function computeBoxStatistics(payload) {
  const values = requireFloatValues(payload.values, 'Box statistics');
  const report = finiteNumbersReport(values);
  return { calc: report.finiteCount === 0 ? null : plotlyBoxCalc(finiteNumbers(values)), ...report };
}

/**
 * Everything a violin of a page's finite values needs before its grid is
 * summed (`plotlyViolinSteps`: the box entry, the grid and the kernel; null
 * for a page with no finite value), with the finite values for the caller to
 * adopt.
 *
 * @param {Object} payload
 * @param {Float32Array|Float64Array} payload.values - A page's values
 * @returns {{plan: import('../plots/plotly-violin-density.js').ViolinPlan|null, finiteCount: number, finite: ArrayLike<number>|null}}
 */
function computeViolinPlan(payload) {
  const values = requireFloatValues(payload.values, 'Violin plan');
  const report = finiteNumbersReport(values);
  return { plan: report.finiteCount === 0 ? null : finishSteps(plotlyViolinSteps(finiteNumbers(values))), ...report };
}

/**
 * A slice of the kernel density grid a violin draws (`plotlyViolinDensitySteps`).
 *
 * @param {Object} payload
 * @param {import('../plots/plotly-violin-density.js').ViolinKernel} payload.kernel
 * @param {import('../plots/plotly-violin-density.js').ViolinGrid} payload.grid
 * @param {number} payload.from - First grid point of the slice
 * @param {number} payload.to - One past the last grid point of the slice
 * @returns {{t: Float64Array, v: Float64Array}}
 */
function computeViolinDensity(payload) {
  const { kernel, grid, from, to } = payload;
  if (!(kernel?.support instanceof Float64Array) || !(kernel.counts === null || kernel.counts instanceof Float64Array)) {
    throw new ContractError('violin-kernel', 'A violin kernel needs a Float64Array support and Float64Array counts or null');
  }
  if (!Number.isSafeInteger(grid?.count) || grid.count < 0 || !Number.isFinite(grid.start) || !Number.isFinite(grid.step)) {
    throw new ContractError('violin-grid', 'A violin grid needs a whole count and a finite start and step');
  }
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from) {
    throw Object.assign(new RangeError('Violin density slice bounds must be ordered non-negative integers'), { code: 'violin-slice' });
  }
  return finishSteps(plotlyViolinDensitySteps(kernel, grid, from, to));
}

/** A page's values as a float typed array, or a TypeError naming `label`. */
function requireFloatValues(values, label) {
  if (!(values instanceof Float32Array) && !(values instanceof Float64Array)) {
    throw new ContractError('operation-values', `${label} values must be a Float32Array or Float64Array`);
  }
  return values;
}

function requireTypedValues(values, label) {
  if (!ArrayBuffer.isView(values) || values instanceof DataView) {
    throw new ContractError('operation-values', `${label} values must be a typed array`);
  }
  return values;
}

/**
 * `computeStats` of one page's values (non-finite values excluded).
 *
 * @param {{values: ArrayLike<number>}} payload
 */
function computeSummaryStatistics(payload) {
  return computeStats(requireTypedValues(payload.values, 'Summary statistics'));
}

/**
 * `runStatisticalTests` of continuous pages.
 *
 * @param {{pages: Array<{pageName: string, isReference: boolean, values: ArrayLike<number>}>, dataType: string}} payload
 * @returns {{results: Object[]}}
 */
function computeStatisticalTests(payload) {
  const { pages, dataType } = payload;
  if (!Array.isArray(pages)) {
    throw new ContractError('operation-pages', 'Statistical tests need an array of pages');
  }
  for (const page of pages) requireTypedValues(page.values, 'Statistical test');
  return { results: runStatisticalTests(pages, dataType) };
}

/**
 * `selectSorted` of finite values: the values at given positions of their
 * ascending order.
 *
 * @param {{values: ArrayLike<number>, positions: number[]}} payload
 * @returns {{selected: number[]}}
 */
function computeOrderStatistics(payload) {
  const values = requireTypedValues(payload.values, 'Order statistics');
  const { positions } = payload;
  if (!Array.isArray(positions) || positions.some(p => !Number.isSafeInteger(p) || p < 0 || p >= values.length)) {
    throw Object.assign(new RangeError('Order statistic positions must lie within the values'), { code: 'order-statistic-position' });
  }
  return { selected: selectSorted(values, positions) };
}

/**
 * The median of the finite values among `values` (`finite-median.js`),
 * picked out and selected here, on the worker.
 *
 * @param {{values: ArrayLike<number>}} payload
 * @returns {{median: number}}
 */
function computeMedian(payload) {
  return { median: finiteMedian(requireTypedValues(payload.values, 'A median')) };
}

/**
 * `neighborMeans` of columns of the cells (`neighbor-means.js`), each a
 * value a cell, over a graph's rows of the same cells.
 *
 * @param {{columns: Float32Array[], totals: Array<Float32Array|Float64Array>, indptr: Int32Array, indices: Int32Array}} payload
 */
function computeNeighborMeans(payload) {
  const { columns, totals, indptr, indices } = payload;
  if (!Array.isArray(columns) || !Array.isArray(totals) || totals.length !== columns.length) {
    throw new ContractError('neighbor-means-columns', 'Neighbor means are of columns with the totals of each');
  }
  requireTypedValues(indptr, 'Neighbor means');
  requireTypedValues(indices, 'Neighbor means');
  for (const values of [...columns, ...totals]) {
    if (requireTypedValues(values, 'Neighbor means').length !== indptr.length - 1) {
      throw Object.assign(new RangeError('Neighbor means are of one value a cell of the graph'), { code: 'neighbor-means-length' });
    }
  }
  return neighborMeans({ columns, totals, indptr, indices });
}

/**
 * `histogramSamples` of a histogram's pages.
 *
 * @param {{pages: ArrayLike<number>[], nbins: number}} payload
 */
function computeHistogramSamples(payload) {
  const { pages, nbins } = payload;
  if (!Array.isArray(pages)) throw new ContractError('operation-pages', 'Histogram samples need an array of pages');
  for (const values of pages) requireTypedValues(values, 'Histogram');
  if (!Number.isSafeInteger(nbins) || nbins <= 0) {
    throw Object.assign(new RangeError('Histogram bin count must be a positive integer'), { code: 'histogram-bins' });
  }
  return { ...histogramSamples(pages, nbins), finite: pages.map(finiteNumbersReport) };
}

/**
 * `scatterDensity` of one scatter page.
 *
 * @param {{x: ArrayLike<number>, y: ArrayLike<number>, logX: boolean, logY: boolean, sampleSize: number,
 *   fit: {slope: number, intercept: number}|null}} payload
 */
function computeScatterDensity(payload) {
  const { x, y, logX, logY, sampleSize, fit } = payload;
  requireTypedValues(x, 'Scatter density x');
  requireTypedValues(y, 'Scatter density y');
  if (typeof logX !== 'boolean' || typeof logY !== 'boolean') throw new ContractError('scatter-density-axes', 'Scatter density axes say whether each is a log axis');
  if (!Number.isSafeInteger(sampleSize) || sampleSize <= 0) throw Object.assign(new RangeError('Scatter density sample size must be a positive integer'), { code: 'scatter-density-sample' });
  if (fit !== null && (!Number.isFinite(fit?.slope) || !Number.isFinite(fit?.intercept))) {
    throw new ContractError('scatter-density-fit', 'Scatter density fit is null or {slope, intercept}: finite numbers');
  }
  return scatterDensity(x, y, { logX, logY, sampleSize, fit });
}

/**
 * `densityCurveOrPlan` of one page.
 *
 * @param {{values: ArrayLike<number>, bandwidthMult: number, maxKernelTerms: number}} payload
 */
function computeDensityPlan(payload) {
  const { values, bandwidthMult, maxKernelTerms } = payload;
  requireTypedValues(values, 'Density');
  if (!(bandwidthMult > 0) || !Number.isFinite(bandwidthMult)) {
    throw Object.assign(new RangeError('Density bandwidth multiplier must be a positive finite number'), { code: 'density-bandwidth' });
  }
  if (!Number.isSafeInteger(maxKernelTerms) || maxKernelTerms <= 0) {
    throw Object.assign(new RangeError('Density kernel-term bound must be a positive integer'), { code: 'density-kernel-terms' });
  }
  return {
    ...densityCurveOrPlan(values, bandwidthMult, maxKernelTerms),
    ...finiteNumbersReport(values)
  };
}

/**
 * One block of rows of a clustering's condensed distance matrix
 * (numerics/hierarchy.js): the items are the matrix's rows or its columns,
 * its values or, with `counts`, their means (`clusteringItems`).
 *
 * @param {{values: Float32Array|Float64Array, counts: ArrayLike<number>|null, nRows: number, nCols: number, itemsAre: 'rows'|'columns', metric: string, rowFrom: number, rowTo: number}} payload
 * @returns {{distances: Float64Array}}
 */
function computePairwiseDistances(payload) {
  const { values, counts, nRows, nCols, itemsAre, metric, rowFrom, rowTo } = payload;
  const [nItems, nFeatures] = itemsAre === 'rows' ? [nRows, nCols] : [nCols, nRows];
  const items = clusteringItems(values, counts, nRows, nCols, itemsAre);
  return { distances: pairwiseDistanceRows(items, nItems, nFeatures, metric, rowFrom, rowTo) };
}

/**
 * The merges and leaf order of a clustering from its condensed distance
 * blocks: scipy's linkage and leaf order (numerics/hierarchy.js).
 *
 * @param {{blocks: Float64Array[], ranges: Array<[number, number]>, nItems: number, linkage: string}} payload
 * @returns {{left: Int32Array, right: Int32Array, height: Float64Array, order: Int32Array}}
 */
function computeAgglomeration(payload) {
  const { blocks, ranges, nItems, linkage: method } = payload;
  const { left, right, height } = linkage(blocks, ranges, nItems, method);
  return { left, right, height, order: dendrogramLeafOrder(left, right, nItems) };
}

/**
 * The data lines of a per-cell CSV for a range of rows
 * (operations/csv-export.js `perCellCSVRows`).
 *
 * @param {{layout: 'page-data'|'group-data'|'split-data'|'signature-scores', pages: Object[]}|{layout: 'marker-statistics', markers: Object}} payload
 * @returns {{rows: Blob}}
 */
function computeCsvExport(payload) {
  const { layout, pages } = payload;
  if (layout === 'marker-statistics') return { rows: markerStatisticsCSV(payload.markers) };
  return { rows: perCellCSVRows(layout, pages) };
}

// ============================================================================
// Unified Operation Router
// ============================================================================

/**
 * Execute an operation by type.
 *
 * @param {string} operationType - Operation type from OperationType enum
 * @param {Object} payload - Operation-specific payload
 * @returns {Object} Operation result
 * @throws {Error} If operation type is unknown
 */
export function executeOperation(operationType, payload) {
  switch (operationType) {
    case OperationType.COMPUTE_CORRELATION:
      return computeCorrelation(payload);
    case OperationType.COMPUTE_DIFFERENTIAL:
      return computeDifferential(payload);
    case OperationType.SET_TWO_GROUP_CONTEXT:
      return setTwoGroupContext(payload);
    case OperationType.COMPUTE_DIFFERENTIAL_OF_COLUMNS:
      return computeDifferentialOfColumns(payload);
    case OperationType.CLEAR_TWO_GROUP_CONTEXT:
      return clearTwoGroupContext(payload);
    case OperationType.COMPUTE_DIFFERENTIAL_OF_SUBSET:
      return computeDifferentialOfSubset(payload);
    case OperationType.COMPUTE_KERNEL_DENSITY:
      return computeKernelDensity(payload);
    case OperationType.COMPUTE_BOX_STATISTICS:
      return computeBoxStatistics(payload);
    case OperationType.COMPUTE_VIOLIN_PLAN:
      return computeViolinPlan(payload);
    case OperationType.COMPUTE_VIOLIN_DENSITY:
      return computeViolinDensity(payload);
    case OperationType.COMPUTE_SUMMARY_STATISTICS:
      return computeSummaryStatistics(payload);
    case OperationType.COMPUTE_STATISTICAL_TESTS:
      return computeStatisticalTests(payload);
    case OperationType.COMPUTE_ORDER_STATISTICS:
      return computeOrderStatistics(payload);
    case OperationType.COMPUTE_MEDIAN:
      return computeMedian(payload);
    case OperationType.COMPUTE_NEIGHBOR_MEANS:
      return computeNeighborMeans(payload);
    case OperationType.COMPUTE_HISTOGRAM_SAMPLES:
      return computeHistogramSamples(payload);
    case OperationType.COMPUTE_SCATTER_DENSITY:
      return computeScatterDensity(payload);
    case OperationType.COMPUTE_DENSITY_PLAN:
      return computeDensityPlan(payload);
    case OperationType.COMPUTE_PAIRWISE_DISTANCES:
      return computePairwiseDistances(payload);
    case OperationType.COMPUTE_AGGLOMERATION:
      return computeAgglomeration(payload);
    case OperationType.COMPUTE_CSV_EXPORT:
      return computeCsvExport(payload);
    // --- composition and dot plot ---
    case OperationType.COMPOSITION_COUNTS:
      return compositionCounts(payload);
    case OperationType.GROUP_SUMMARY_SET_CONTEXT:
      return setGroupSummaryContext(payload);
    case OperationType.GROUP_SUMMARY_COMPUTE_GENES:
      return computeGroupSummaryOfGenes(payload);
    case OperationType.GROUP_SUMMARY_CLEAR_CONTEXT:
      return clearGroupSummaryContext(payload);
    // --- a test across samples ---
    case OperationType.FIT_SAMPLES:
      return pseudobulkLimma(payload);
    case OperationType.FIT_SAMPLES_AS_COUNTS:
      return QUASI_LIKELIHOOD_STEPS[payload.step](payload);
    // --- a map of the samples ---
    case OperationType.MAP_SAMPLES:
      return mapOfSamples(payload);
    // --- the clones of T and B cells ---
    case OperationType.COUNT_CLONES:
      return { ran: runClones({ ...payload.cells, ...payload.compared }), largest: largestClones(payload.cells) };
    // --- enrichment ---
    case OperationType.ENRICHMENT_FIRST_DRAWS:
      return rankedFirstDraws(payload);
    case OperationType.ENRICHMENT_SECOND_DRAWS:
      return rankedSecondDraws(payload);
    case OperationType.ENRICHMENT_GENE_LIST:
      return listOverRepresentation(payload);
    case OperationType.ENRICHMENT_ACTIVITY:
      return networkActivity(payload);
    case OperationType.SET_CELL_SCALE:
      return setCellScale(payload);
    case OperationType.CLEAR_CELL_SCALE:
      return clearCellScale(payload);
    default:
      throw Object.assign(new Error(`Unknown operation type: ${operationType}`), { code: 'operation-type-unknown' });
  }
}

// --- composition and dot plot ---
// Cell counts per type and unit (operations/composition-counts.js), and the
// per-group expression summaries of a dot plot
// (operations/group-expression-summary.js). A dot plot's groups are held per
// run, keyed by its id, so its genes cross with no per-cell payload; a
// worker pool re-sends them to a replaced worker (`retainAs`).

/** @type {Map<string, ReturnType<typeof createGroupSummaryContext>>} */
const groupSummaryContexts = new Map();

function requireGroupSummaryId(contextId) {
  if (typeof contextId !== 'string' || contextId.length === 0) {
    throw new ContractError('group-summary-context-id', 'Group summary context id must be a non-empty string');
  }
  return contextId;
}

/**
 * Hold the groups of one dot plot run. Setting an id again replaces it (a
 * replaced worker is sent its retained state).
 *
 * @param {{contextId: string, cellGroup: Int16Array|Int32Array, groupCount: number}} payload
 * @returns {{groups: number, cells: number}}
 */
function setGroupSummaryContext(payload) {
  const contextId = requireGroupSummaryId(payload?.contextId);
  const context = createGroupSummaryContext(payload.cellGroup, payload.groupCount);
  groupSummaryContexts.set(contextId, context);
  return { groups: context.groupCount, cells: context.cellGroup.length };
}

/**
 * Summarize a run of genes over the held groups.
 *
 * @param {{contextId: string, columns: Array<Float32Array|{length: number, indices: Uint32Array, values: Float32Array}>, cutoff: number, bins: number}} payload
 */
function computeGroupSummaryOfGenes(payload) {
  const contextId = requireGroupSummaryId(payload?.contextId);
  const context = groupSummaryContexts.get(contextId);
  if (context === undefined) throw Object.assign(new Error(`Group summary context "${contextId}" is not held`), { code: 'group-summary-context-not-held' });
  return summarizeGenesByGroup(context, payload.columns, payload.cutoff, payload.bins);
}

/**
 * Release the groups of a run.
 *
 * @param {{contextId: string}} payload
 * @returns {{released: boolean}}
 */
function clearGroupSummaryContext(payload) {
  return { released: groupSummaryContexts.delete(requireGroupSummaryId(payload?.contextId)) };
}

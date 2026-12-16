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
import {
  computeRanks,
  isValidNumber,
  pairedCentredMoments,
  pearsonCorrelation,
  pearsonFromCentredMoments,
  kernelDensityAt,
  selectSorted
} from './math-utils.js';
import { tTwoSidedP } from '../../../numerics/special.js';
import {
  createTwoGroupContext,
  geneSampleOf,
  splitTwoGroups,
  twoSampleDifferential
} from './gene-statistics.js';
import { computeStats, finiteNumbers, finiteNumbersReport } from '../shared/number-utils.js';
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

// ============================================================================
// Statistical Computation Operations
// ============================================================================

/**
 * Compute correlation coefficients (Pearson or Spearman).
 *
 * @param {Object} payload
 * @param {number[]} payload.xValues - X values
 * @param {number[]} payload.yValues - Y values
 * @param {string} [payload.method='pearson'] - 'pearson' or 'spearman'
 * @returns {Object} Correlation result with r, rSquared, pValue, n, method, slope, intercept;
 *   `constant` ('x', 'y' or 'both') when a variable is constant in these
 *   cells, and r, rSquared and pValue are then NaN (undefined)
 */
export function computeCorrelation(payload) {
  const { xValues, yValues, method = 'pearson' } = payload;

  const len = Math.min(xValues?.length || 0, yValues?.length || 0);
  if (len === 0) {
    return { r: NaN, pValue: NaN, n: 0, method };
  }

  // Centered two-pass moments over the finite pairs: one-pass sums cancel to a
  // negative variance for a constant non-dyadic variable (r = NaN) and lose
  // every digit under a large offset.
  const moments = pairedCentredMoments(xValues, yValues);
  const { n } = moments;

  if (n < 3) {
    return { r: NaN, pValue: NaN, n, method };
  }

  // Linear regression for trend line (y = slope*x + intercept). A constant X
  // has no defined slope; the flat line through mean(Y) is drawn instead.
  const slope = moments.sxx > 0 ? moments.sxy / moments.sxx : 0;
  const intercept = moments.meanY - slope * moments.meanX;

  // A variable constant in these cells (a gene expressed in none of them)
  // has no correlation to report: undefined, said as such, never r = 0.
  const constant = !(moments.sxx > 0) && !(moments.syy > 0)
    ? 'both'
    : !(moments.sxx > 0) ? 'x' : !(moments.syy > 0) ? 'y' : null;
  if (constant !== null) {
    return { r: NaN, rSquared: NaN, pValue: NaN, n, method, slope, intercept, constant };
  }

  let r;
  if (method === 'spearman') {
    // For Spearman we need ranks; avoid allocating per-pair objects.
    if (n === len) {
      // Fast path: all pairs valid, rank inputs directly.
      r = pearsonCorrelation(computeRanks(xValues), computeRanks(yValues));
    } else {
      // Compact to valid-only arrays, then rank: in doubles, so values wider
      // than float32 (integers past 2^24, a float64 field) keep every
      // distinction and gain no tie the all-finite path would not have.
      const xValid = new Float64Array(n);
      const yValid = new Float64Array(n);
      let k = 0;
      for (let i = 0; i < len; i++) {
        const x = xValues[i];
        const y = yValues[i];
        if (!isValidNumber(x) || !isValidNumber(y)) continue;
        xValid[k] = x;
        yValid[k] = y;
        k++;
      }
      r = pearsonCorrelation(computeRanks(xValid), computeRanks(yValid));
    }
  } else {
    r = pearsonFromCentredMoments(moments);
  }
  if (!Number.isFinite(r)) {
    throw new RangeError('Correlation coefficient must be finite.');
  }

  // Two-sided p-value from the Student t distribution. |r| = 1 is a perfect
  // fit whose t is infinite and whose p-value is exactly 0.
  const rSquared = r * r;
  const denomT = 1 - rSquared;
  const pValue = denomT <= 0
    ? 0
    : tTwoSidedP(r * Math.sqrt((n - 2) / denomT), n - 2);

  return {
    r,
    rSquared,
    pValue,
    n,
    method,
    slope,
    intercept
  };
}

/**
 * Compute differential expression statistics between two groups.
 *
 * Each group is its values (a numeric array) or the sample of its non-zero
 * entries `{length, indices, values}` (see operations/gene-statistics.js); both
 * give the same numbers. Non-finite values are missing and left out.
 *
 * @param {Object} payload
 * @param {ArrayLike<number>|import('./gene-statistics.js').GeneSample} payload.groupAValues
 * @param {ArrayLike<number>|import('./gene-statistics.js').GeneSample} payload.groupBValues
 * @param {string} [payload.method='wilcox'] - 'wilcox' (Mann-Whitney U) or 'ttest' (Welch's t-test)
 * @returns {Object} Differential expression result
 */
export function computeDifferential(payload) {
  const { groupAValues, groupBValues, method = 'wilcox' } = payload;
  return twoSampleDifferential(
    geneSampleOf(groupAValues, 0),
    geneSampleOf(groupBValues, 1),
    method,
    differentialOptions(payload)
  );
}

/** The test conventions a differential payload names (defaults as `twoSampleDifferential`). */
function differentialOptions(payload) {
  const options = {};
  if (payload.pConvention !== undefined) options.pConvention = payload.pConvention;
  if (payload.foldChange !== undefined) options.foldChange = payload.foldChange;
  return options;
}

/**
 * The two groups of differential expression runs read by gene column, held
 * here by run so a gene is sent as its column alone: no thread gathers the
 * groups' values out of it, and the groups cross to this thread once per run.
 *
 * @type {Map<string, ReturnType<typeof createTwoGroupContext>>}
 */
const twoGroupContexts = new Map();

function requireContextId(contextId) {
  if (typeof contextId !== 'string' || contextId.length === 0) {
    throw new TypeError('Two-group context id must be a non-empty string');
  }
  return contextId;
}

/**
 * Hold the two groups of one run.
 *
 * @param {{contextId: string, groupOfCell: Uint8Array}} payload - 1 for a cell
 *   of group A, 2 for group B, 0 for neither
 * @returns {{sizeA: number, sizeB: number}}
 */
export function setTwoGroupContext(payload) {
  const contextId = requireContextId(payload.contextId);
  if (twoGroupContexts.has(contextId)) {
    throw new Error(`Two-group context "${contextId}" is already held`);
  }
  const context = createTwoGroupContext(payload.groupOfCell);
  twoGroupContexts.set(contextId, context);
  return { sizeA: context.sizeA, sizeB: context.sizeB };
}

/** The held two-group context `contextId`. */
function heldTwoGroupContext(contextId) {
  const context = twoGroupContexts.get(requireContextId(contextId));
  if (context === undefined) {
    throw new Error(`Two-group context "${contextId}" is not held`);
  }
  return context;
}

/** Per-gene differential expression results, one array a number (`twoSampleDifferential`). */
function differentialBatch(genes, method) {
  return {
    meanA: new Float64Array(genes),
    meanB: new Float64Array(genes),
    pctA: new Float64Array(genes),
    pctB: new Float64Array(genes),
    log2FoldChange: new Float64Array(genes),
    pValue: new Float64Array(genes),
    statistic: new Float64Array(genes),
    score: new Float64Array(genes),
    auroc: new Float64Array(genes),
    nA: new Uint32Array(genes),
    nB: new Uint32Array(genes),
    method
  };
}

/** Store gene `gene`'s result in a batch. */
function storeDifferential(out, gene, result) {
  out.meanA[gene] = result.meanA;
  out.meanB[gene] = result.meanB;
  out.pctA[gene] = result.pctA;
  out.pctB[gene] = result.pctB;
  out.log2FoldChange[gene] = result.log2FoldChange;
  out.pValue[gene] = result.pValue;
  out.statistic[gene] = result.statistic;
  out.score[gene] = result.score;
  out.auroc[gene] = result.auroc;
  out.nA[gene] = result.nA;
  out.nB[gene] = result.nB;
}

/**
 * Differential expression of a batch of gene columns between the held
 * groups: for each, the numbers `computeDifferential` gives for the two
 * groups' values in ascending cell order.
 *
 * @param {{contextId: string, columns: Array<Float32Array|import('./gene-statistics.js').GeneSample>, method: string, pConvention?: string, foldChange?: object}} payload
 * @returns {{meanA: Float64Array, meanB: Float64Array, pctA: Float64Array, pctB: Float64Array, log2FoldChange: Float64Array, pValue: Float64Array, statistic: Float64Array, score: Float64Array, auroc: Float64Array, nA: Uint32Array, nB: Uint32Array, method: string}}
 *   One entry a column
 */
export function computeDifferentialOfColumns(payload) {
  const context = heldTwoGroupContext(payload.contextId);
  const { columns, method } = payload;
  if (!Array.isArray(columns) || columns.length === 0) {
    throw new TypeError('Differential expression columns must be a non-empty array');
  }
  const options = differentialOptions(payload);
  const out = differentialBatch(columns.length, method);
  columns.forEach((values, gene) => {
    const { sampleA, sampleB } = splitTwoGroups(values, context);
    storeDifferential(out, gene, twoSampleDifferential(sampleA, sampleB, method, options));
  });
  return out;
}

/**
 * Differential expression of a run of genes read in the cells of two groups
 * (`DataLayer.deliverGeneCellSubset`): each gene's non-zero entries over the
 * union of the groups' cells, ascending; the held context (`contextId`) is
 * each union position's group. Each gene gives the numbers
 * `computeDifferential` gives for its two groups' values in ascending cell
 * order; a worker takes a whole run of genes in one task.
 *
 * @param {{contextId: string, block: {pointers: Float64Array, positions: Uint32Array, values: Float32Array}, method: string, pConvention?: string, foldChange?: object}} payload
 *   `pointers` (one more than the genes, from 0) delimit each gene's entries
 *   in `positions` (into the union) and `values`
 * @returns {{meanA: Float64Array, meanB: Float64Array, pctA: Float64Array, pctB: Float64Array, log2FoldChange: Float64Array, pValue: Float64Array, statistic: Float64Array, score: Float64Array, auroc: Float64Array, nA: Uint32Array, nB: Uint32Array, method: string}}
 */
export function computeDifferentialOfSubset(payload) {
  const context = heldTwoGroupContext(payload.contextId);
  const { block, method } = payload;
  const { pointers, positions, values } = block ?? {};
  if (!(pointers instanceof Float64Array) || pointers.length < 1 || pointers[0] !== 0) {
    throw new TypeError('Subset pointers must be a Float64Array starting at 0');
  }
  if (!(positions instanceof Uint32Array) || !(values instanceof Float32Array) ||
      positions.length !== values.length || pointers[pointers.length - 1] !== values.length) {
    throw new TypeError('Subset entries must be matching Uint32Array positions and Float32Array values');
  }
  const genes = pointers.length - 1;
  const options = differentialOptions(payload);
  const out = differentialBatch(genes, method);
  for (let gene = 0; gene < genes; gene++) {
    const from = pointers[gene];
    const to = pointers[gene + 1];
    const { sampleA, sampleB } = splitTwoGroups({
      length: context.length,
      indices: positions.subarray(from, to),
      values: values.subarray(from, to)
    }, context);
    storeDifferential(out, gene, twoSampleDifferential(sampleA, sampleB, method, options));
  }
  return out;
}

/**
 * Release the groups of a run.
 *
 * @param {{contextId: string}} payload
 * @returns {{released: boolean}}
 */
export function clearTwoGroupContext(payload) {
  return { released: twoGroupContexts.delete(requireContextId(payload.contextId)) };
}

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
    throw new TypeError('Kernel density support must be a Float64Array or Float32Array');
  }
  if (weights !== null && !(weights instanceof Float64Array)) {
    throw new TypeError('Kernel density weights must be a Float64Array or null (unit weights)');
  }
  if (!(xs instanceof Float64Array)) {
    throw new TypeError('Kernel density xs must be a Float64Array');
  }
  if (weights !== null && weights.length !== support.length) {
    throw new RangeError('Kernel density weights must align with the support');
  }
  if (!(bandwidth > 0) || !Number.isFinite(bandwidth)) {
    throw new RangeError('Kernel density bandwidth must be a positive finite number');
  }
  if (!Number.isSafeInteger(count) || count <= 0) {
    throw new RangeError('Kernel density count must be a positive safe integer');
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
    throw new TypeError('A violin kernel needs a Float64Array support and Float64Array counts or null');
  }
  if (!Number.isSafeInteger(grid?.count) || grid.count < 0 || !Number.isFinite(grid.start) || !Number.isFinite(grid.step)) {
    throw new TypeError('A violin grid needs a whole count and a finite start and step');
  }
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from) {
    throw new RangeError('Violin density slice bounds must be ordered non-negative integers');
  }
  return finishSteps(plotlyViolinDensitySteps(kernel, grid, from, to));
}

/** A page's values as a float typed array, or a TypeError naming `label`. */
function requireFloatValues(values, label) {
  if (!(values instanceof Float32Array) && !(values instanceof Float64Array)) {
    throw new TypeError(`${label} values must be a Float32Array or Float64Array`);
  }
  return values;
}

function requireTypedValues(values, label) {
  if (!ArrayBuffer.isView(values) || values instanceof DataView) {
    throw new TypeError(`${label} values must be a typed array`);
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
 * @param {{pages: Array<{pageName: string, values: ArrayLike<number>}>, dataType: string}} payload
 * @returns {{results: Object[]}}
 */
function computeStatisticalTests(payload) {
  const { pages, dataType } = payload;
  if (!Array.isArray(pages)) {
    throw new TypeError('Statistical tests need an array of pages');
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
    throw new RangeError('Order statistic positions must lie within the values');
  }
  return { selected: selectSorted(values, positions) };
}

/**
 * The median of the finite values among `values`, which may hold any
 * (numpy's `nanmedian` of values with no infinity among them): two order
 * statistics averaged in that order for an even count, as
 * `numerics/order-stats.js` `medianInPlace` takes it; NaN for none. The
 * values are read here, on the worker, the finite ones picked out too.
 *
 * @param {{values: ArrayLike<number>}} payload
 * @returns {{median: number}}
 */
function computeMedian(payload) {
  const finite = finiteNumbers(requireTypedValues(payload.values, 'A median'));
  const count = finite.length;
  if (count === 0) return { median: NaN };
  const middle = count >>> 1;
  const selected = selectSorted(finite, count % 2 === 0 ? [middle - 1, middle] : [middle]);
  return { median: count % 2 === 0 ? (selected[0] + selected[1]) / 2 : selected[0] };
}

/**
 * `histogramSamples` of a histogram's pages.
 *
 * @param {{pages: ArrayLike<number>[], nbins: number}} payload
 */
function computeHistogramSamples(payload) {
  const { pages, nbins } = payload;
  if (!Array.isArray(pages)) throw new TypeError('Histogram samples need an array of pages');
  for (const values of pages) requireTypedValues(values, 'Histogram');
  if (!Number.isSafeInteger(nbins) || nbins <= 0) {
    throw new RangeError('Histogram bin count must be a positive integer');
  }
  return { ...histogramSamples(pages, nbins), finite: pages.map(finiteNumbersReport) };
}

/**
 * `scatterDensity` of one scatter page.
 *
 * @param {{x: ArrayLike<number>, y: ArrayLike<number>, logX: boolean, logY: boolean, sampleSize: number,
 *   gridMinPairs: number, fit: {slope: number, intercept: number}|null}} payload
 */
function computeScatterDensity(payload) {
  const { x, y, logX, logY, sampleSize, gridMinPairs, fit } = payload;
  requireTypedValues(x, 'Scatter density x');
  requireTypedValues(y, 'Scatter density y');
  if (typeof logX !== 'boolean' || typeof logY !== 'boolean') throw new TypeError('Scatter density axes say whether each is a log axis');
  if (!Number.isSafeInteger(sampleSize) || sampleSize <= 0) throw new RangeError('Scatter density sample size must be a positive integer');
  if (!Number.isSafeInteger(gridMinPairs) || gridMinPairs < 0) throw new RangeError('Scatter density pair count must be a whole number');
  if (fit !== null && (!Number.isFinite(fit?.slope) || !Number.isFinite(fit?.intercept))) {
    throw new TypeError('Scatter density fit is null or {slope, intercept}: finite numbers');
  }
  return scatterDensity(x, y, { logX, logY, sampleSize, gridMinPairs, fit });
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
    throw new RangeError('Density bandwidth multiplier must be a positive finite number');
  }
  if (!Number.isSafeInteger(maxKernelTerms) || maxKernelTerms <= 0) {
    throw new RangeError('Density kernel-term bound must be a positive integer');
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
  // The heatmap's tree holds to no reference: each update rounded twice, at the cost of plain arithmetic.
  const { left, right, height } = linkage(blocks, ranges, nItems, method, false);
  return { left, right, height, order: dendrogramLeafOrder(left, right, nItems) };
}

/**
 * The data lines of a per-cell CSV for a range of rows
 * (operations/csv-export.js `perCellCSVRows`).
 *
 * @param {{layout: 'page-data'|'signature-scores', pages: Object[]}|{layout: 'marker-statistics', markers: Object}} payload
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
    case OperationType.SET_CELL_SCALE:
      return setCellScale(payload);
    case OperationType.CLEAR_CELL_SCALE:
      return clearCellScale(payload);
    default:
      throw new Error(`Unknown operation type: ${operationType}`);
  }
}

// --- composition and dot plot ---
// Cell counts per type and unit (operations/composition-counts.js), and the
// per-group expression summaries of a dot plot
// (operations/group-expression-summary.js). A dot plot's groups are held per
// run, keyed by its id, so its genes cross with no per-cell payload; a
// worker pool re-sends them to a replaced worker (`retainAs`).

import { compositionCounts } from './composition-counts.js';
import {
  createGroupSummaryContext,
  summarizeGenesByGroup
} from './group-expression-summary.js';

/** @type {Map<string, ReturnType<typeof createGroupSummaryContext>>} */
const groupSummaryContexts = new Map();

function requireGroupSummaryId(contextId) {
  if (typeof contextId !== 'string' || contextId.length === 0) {
    throw new TypeError('Group summary context id must be a non-empty string');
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
  if (context === undefined) throw new Error(`Group summary context "${contextId}" is not held`);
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

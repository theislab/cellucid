/**
 * Multi-Variable Analysis Module
 *
 * Provides advanced analysis capabilities for comparing multiple variables:
 * - Correlation analysis between two continuous variables
 * - Differential expression analysis between pages
 * - Multi-gene signature scoring
 *
 * Designed for scientists who need deeper insights beyond single-variable comparisons.
 */

import { getComputeManager } from '../operations/compute-manager.js';
import { OperationType } from '../operations/operations.js';
import { formatCount, formatCountOf } from '../../../utils/format-units.js';
import {
  createFrameThrottle,
  createSlicedYield
} from '../shared/concurrency-utils.js';
import { GeneRoute } from '../data/gene-route.js';
import { lowerBoundOf, sparseEntriesOf, splitColumnsByCellRanges } from '../../../data/gene-delivery.js';
import { isFiniteNumber } from '../shared/number-utils.js';
import { benjaminiHochbergTestable, bonferroniAdjusted } from './statistical-tests.js';
import { selectSorted } from '../operations/math-utils.js';
import { P_CONVENTIONS, TEST_METHODS } from '../operations/gene-statistics.js';
import { SCANPY_CORRECTIONS } from '../shared/rank-genes-groups.js';
import { sharedCellCount } from '../shared/page-overlap.js';
import { cellsReadFor, describeGroupInGeneSample, fillUnread, geneSampleUse } from '../shared/gene-sample-cells.js';
import { SignaturePageScorer } from './signature-score.js';
import { ucellContextBytesPerCell } from '../operations/ucell.js';
import { pairedUnits, pseudobulkLimma, pseudobulkUnits, unitLibrarySizes } from './pseudobulk.js';
import { runScale, taskTransform, withCellScale } from '../operations/task-values.js';
import { moduleScoreControls } from './module-score.js';
import { geneMomentsOf } from '../operations/operation-handlers.js';
import { geneMomentsFor, momentsMatrixOf, momentsMean, momentsStd } from '../shared/gene-moments-cache.js';
import { createRunTunerFor, runGeneStream, taskGenes, visitGeneColumnsHere } from '../shared/gene-stream-runner.js';
import { ANALYSIS_CONTEXT_BYTES_PER_CELL, analysisRunBudgetBytes, getWorkerPool } from '../../worker-pool/worker-pool.js';
import { SIGNATURE_METHODS } from '../options/signature-options.js';
import { startMemoryTracking } from '../shared/memory-tracker.js';
import { registerResidentHolder } from '../../../data/memory-budget.js';
import { abortReason, cancel } from '../../../utils/abort.js';
import { geneValueLabel } from '../../../data/expression-transform.js';
import { promiseWithResolvers } from '../../../utils/promise-resolvers.js';

function requireCurrentPredicate(value, label) {
  if (value === undefined) return () => true;
  if (typeof value !== 'function') {
    throw new TypeError(`${label} isCurrent must be a function when provided`);
  }
  return value;
}

function resolveRequestOwnership(options, label) {
  const currentPredicate = options.isCurrent;
  const isCurrent = requireCurrentPredicate(currentPredicate, label);
  const registerInvalidationCleanup = options.registerInvalidationCleanup;
  if (
    registerInvalidationCleanup !== undefined &&
    typeof registerInvalidationCleanup !== 'function'
  ) {
    throw new TypeError(
      `${label} registerInvalidationCleanup must be a function when provided`
    );
  }
  if (
    currentPredicate !== undefined &&
    registerInvalidationCleanup === undefined
  ) {
    throw new TypeError(
      `${label} requires registerInvalidationCleanup with isCurrent`
    );
  }
  return { isCurrent, registerInvalidationCleanup };
}

/** Bonferroni over the testable subset, as a boxed list (null where untested). */
function bonferroniTestable(pValues) {
  const { adjustedPValues, testedCount, untestableCount } = bonferroniAdjusted(pValues);
  return {
    adjustedPValues: Array.from(adjustedPValues, value => (Number.isFinite(value) ? value : null)),
    testedCount,
    untestableCount
  };
}

/**
 * Ascending cells, those in a scope (all when null), as a Uint32Array of the
 * group's own: a page's cell list is shared, and a group's cells are moved
 * to the analysis workers.
 */
function cellsWithin(cells, within) {
  if (within === null) return new Uint32Array(cells);
  let count = 0;
  for (let i = 0; i < cells.length; i++) if (within[cells[i]] !== 0) count++;
  const out = new Uint32Array(count);
  let k = 0;
  for (let i = 0; i < cells.length; i++) if (within[cells[i]] !== 0) out[k++] = cells[i];
  return out;
}

/**
 * A gene's non-zero entries in cells `[start, end)`, cells as they are
 * (`SparseColumn`): a part of a dense column scanned, a part of a sparse one
 * copied, never the whole column's entries.
 */
function entriesInCells(column, start, end) {
  if (ArrayBuffer.isView(column)) {
    const part = sparseEntriesOf(column.subarray(start, end));
    for (let k = 0; k < part.indices.length; k++) part.indices[k] += start;
    return { length: column.length, indices: part.indices, values: part.values };
  }
  const from = lowerBoundOf(column.indices, start);
  const to = lowerBoundOf(column.indices, end);
  return { length: column.length, indices: column.indices.slice(from, to), values: column.values.slice(from, to) };
}

/** |x| for ordering, NaN as 0 (no effect). */
const magnitude = value => (Number.isFinite(value) ? Math.abs(value) : (Number.isNaN(value) ? 0 : Infinity));

/**
 * The order of differential-expression results every consumer reads (the
 * table, the CSV, the session): by p-value; genes with equal p-values — at
 * 10M cells hundreds whose normal tail underflows to exactly 0 — by the size
 * of their score (|z| or |t|), then of their log2 fold change, larger first;
 * then in gene order (the sort is stable). Untested genes (no p-value) last.
 *
 * @param {{pValue: number, score: number, log2FoldChange: number}} a
 * @param {{pValue: number, score: number, log2FoldChange: number}} b
 * @returns {number}
 */
export function compareDifferentialResults(a, b) {
  const finiteA = Number.isFinite(a.pValue);
  const finiteB = Number.isFinite(b.pValue);
  if (finiteA !== finiteB) return finiteA ? -1 : 1;
  if (finiteA && a.pValue !== b.pValue) return a.pValue - b.pValue;
  return (magnitude(b.score) - magnitude(a.score)) || (magnitude(b.log2FoldChange) - magnitude(a.log2FoldChange)) || 0;
}

/** Gene `k`'s moments of a batch (`COMPUTE_GENE_MOMENTS`: four numbers a gene). */
function momentsAt(moments, k) {
  return { mean: moments[k * 4], m2: moments[k * 4 + 1], nonZero: moments[k * 4 + 2], n: moments[k * 4 + 3] };
}

/**
 * The union of two disjoint groups of ascending cells, in cell order, and
 * each position's group (1 or 2): the cells a two-group subset reads.
 *
 * @param {Uint32Array} cellsA
 * @param {Uint32Array} cellsB
 * @returns {{cells: Uint32Array, groupOfPosition: Uint8Array}}
 */
export function twoGroupSubset(cellsA, cellsB) {
  const cells = new Uint32Array(cellsA.length + cellsB.length);
  const groupOfPosition = new Uint8Array(cells.length);
  let a = 0;
  let b = 0;
  for (let at = 0; at < cells.length; at++) {
    if (b >= cellsB.length || (a < cellsA.length && cellsA[a] < cellsB[b])) {
      cells[at] = cellsA[a++];
      groupOfPosition[at] = 1;
    } else {
      if (a < cellsA.length && cellsA[a] === cellsB[b]) {
        throw new RangeError(`Cell ${cellsB[b]} is in both groups`);
      }
      cells[at] = cellsB[b++];
      groupOfPosition[at] = 2;
    }
  }
  return { cells, groupOfPosition };
}

/**
 * UCell workers hold one module-global range context each, so one UCell run
 * owns them at a time; another waits for it.
 */
let ucellLease = Promise.resolve();
async function acquireUcellLease(signal) {
  const previous = ucellLease;
  const { promise: lease, resolve: release } = promiseWithResolvers();
  ucellLease = lease;
  await previous;
  if (signal?.aborted) {
    release();
    throw abortReason(signal);
  }
  return release;
}

const DE_PHASES = Object.freeze(['Loading & Computing', 'Multiple Testing Correction']);

/**
 * Progress of one differential expression run: genes done of how many, told
 * to `onProgress` at most once per frame (genes complete by the thousand per
 * second) and to the run's job (`app/jobs/cancellable-job.js`), if any.
 */
function createDifferentialProgress({ total, onProgress, isCurrent, job }) {
  let done = 0;
  let phaseIndex = 0;
  let stopped = false;
  const record = () => ({
    phase: DE_PHASES[phaseIndex],
    progress: Math.round((done / total) * 100),
    loaded: done,
    total,
    message: phaseIndex === 0
      ? `Analyzing genes (${formatCount(done)}/${formatCount(total)})`
      : 'Applying multiple testing correction…'
  });
  const updates = createFrameThrottle(update => {
    if (!stopped && isCurrent() && onProgress) onProgress(update);
  });
  const publish = () => {
    if (stopped) return;
    if (phaseIndex === 0) job?.items(done, total, 'genes');
    updates.push(record);
  };
  return {
    start() {
      job?.step('Testing genes');
      publish();
      updates.flush();
    },
    itemComplete(count = 1) {
      done += count;
      publish();
    },
    nextPhase() {
      phaseIndex = 1;
      job?.step('Applying multiple testing correction');
      publish();
      updates.flush();
    },
    /** No more updates: the run ended or is no longer wanted. */
    stop() {
      if (stopped) return;
      updates.flush();
      stopped = true;
      updates.cancel();
    }
  };
}

/**
 * Multi-Variable Analysis class
 */
/**
 * Finite values from which an order statistic is selected by an analysis
 * worker instead of on this thread.
 */
const ORDER_STATISTICS_WORKER_MIN = 500_000;

/** What a batch of differential expression results holds: one entry a gene each. */
const DIFFERENTIAL_BATCH_FIELDS = Object.freeze([
  'meanA', 'meanB', 'pctA', 'pctB', 'log2FoldChange', 'pValue', 'statistic', 'score', 'auroc', 'nA', 'nB'
]);

/** Names the two-group context of each differential expression run. */
let differentialContextCounter = 0;

export class MultiVariableAnalysis {
  /**
   * @param {import('../data/data-layer.js').DataLayer} dataLayer - Analysis data layer
   */
  constructor(dataLayer) {
    this.dataLayer = dataLayer;
    this._computeManager = null;
  }

  /**
   * Get the exact-backend compute manager, initialized for this run.
   *
   * `init()` is awaited on every call: it returns immediately while the
   * backends are healthy and discovers a fresh worker pool after a terminal
   * worker failure retired the previous one.
   */
  async _getComputeManager() {
    if (!this._computeManager) {
      this._computeManager = getComputeManager();
    }
    await this._computeManager.init();
    return this._computeManager;
  }

  // =========================================================================
  // Correlation Analysis
  // =========================================================================

  /**
   * Compute correlation between two continuous variables
   *
   * @param {Object} options
   * @param {Object} options.varX - { type: 'continuous_obs'|'gene_expression', key: string }
   * @param {Object} options.varY - { type: 'continuous_obs'|'gene_expression', key: string }
   * @param {string[]} options.pageIds - Pages to analyze
   * @param {string} [options.method='pearson'] - 'pearson' or 'spearman'
   * @param {import('../../jobs/cancellable-job.js').CancellableJob|null} [options.job] -
   *   The run's job: told each step; its signal stops the reads and tasks
   * @returns {Promise<Object[]>} Correlation results per page
  */
  async correlationAnalysis(options) {
    const memScope = startMemoryTracking('Correlation', 'correlationAnalysis');
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('Correlation analysis options are required');
    }
    const {
      varX,
      varY,
      pageIds,
      method = 'pearson',
      colorBy = null,
      job = null
    } = options;
    const { isCurrent } = resolveRequestOwnership(
      options,
      'Correlation analysis'
    );

    const allowedTypes = new Set([
      'categorical_obs',
      'continuous_obs',
      'gene_expression',
    ]);
    const requireVariable = (variable, owner) => {
      if (
        !variable ||
        typeof variable !== 'object' ||
        Array.isArray(variable) ||
        !allowedTypes.has(variable.type) ||
        typeof variable.key !== 'string' ||
        variable.key.length === 0 ||
        variable.key !== variable.key.trim()
      ) {
        throw new TypeError(
          `${owner} must contain one exact data type and non-empty key`
        );
      }
    };
    try {
      requireVariable(varX, 'varX');
      requireVariable(varY, 'varY');
      // A categorical page holds category codes, which are not quantities.
      for (const [variable, owner] of [[varX, 'varX'], [varY, 'varY']]) {
        if (variable.type === 'categorical_obs') {
          throw new TypeError(`Correlation ${owner} must be a continuous variable or a gene`);
        }
      }
      if (
        !Array.isArray(pageIds) ||
        pageIds.length === 0 ||
        pageIds.some(
          pageId =>
            typeof pageId !== 'string' ||
            pageId.length === 0 ||
            pageId !== pageId.trim()
        ) ||
        new Set(pageIds).size !== pageIds.length
      ) {
        throw new TypeError(
          'Correlation pageIds must be unique non-empty strings'
        );
      }
      if (!['pearson', 'spearman'].includes(method)) {
        throw new TypeError(`Unknown correlation method: ${String(method)}`);
      }
      if (colorBy !== null) requireVariable(colorBy, 'colorBy');
      if (!isCurrent()) {
        memScope.end({ stale: true });
        return null;
      }
    } catch (error) {
      memScope.end({ error: 'Invalid options' });
      throw error;
    }

    const ownedVarX = { type: varX.type, key: varX.key };
    const ownedVarY = { type: varY.type, key: varY.key };
    const ownedColorBy = colorBy === null
      ? null
      : { type: colorBy.type, key: colorBy.key };
    const ownedPageIds = [...pageIds];
    const signal = job?.signal ?? null;
    if (!isCurrent()) {
      memScope.end({ method, stale: true });
      return null;
    }

    try {
      // Fetch data for variables in parallel (including colorBy if specified)
      job?.step('Reading the variables');
      const fetchPromises = [
        this.dataLayer.getDataForPages({
          type: ownedVarX.type,
          variableKey: ownedVarX.key,
          pageIds: ownedPageIds,
          silent: true,
          signal,
          owner: job?.id ?? null,
        }),
        this.dataLayer.getDataForPages({
          type: ownedVarY.type,
          variableKey: ownedVarY.key,
          pageIds: ownedPageIds,
          silent: true,
          signal,
          owner: job?.id ?? null,
        })
      ];

      // Fetch color variable if specified
      if (ownedColorBy !== null) {
        fetchPromises.push(
          this.dataLayer.getDataForPages({
            type: ownedColorBy.type,
            variableKey: ownedColorBy.key,
            pageIds: ownedPageIds,
            silent: true,
            signal,
            owner: job?.id ?? null,
          })
        );
      }

      const [dataX, dataY, dataColor] = await Promise.all(fetchPromises);
      job?.step('Computing the correlation');
      if (!isCurrent()) {
        memScope.end({ method, stale: true });
        return null;
      }

      const results = [];
      const computeManager = await this._getComputeManager();
      if (!isCurrent()) {
        memScope.end({ method, stale: true });
        return null;
      }
      const maxPlotPoints = 50000;

      // Each page is aligned here and its correlation started on a worker
      // before the next page is aligned, so the pages compute at the same time.
      const pending = [];
      try {
        for (let i = 0; i < ownedPageIds.length; i++) {
          if (!isCurrent()) {
                memScope.end({ method, stale: true });
            return null;
          }
          const pageId = ownedPageIds[i];
          const pageX = dataX.find(d => d.pageId === pageId);
          const pageY = dataY.find(d => d.pageId === pageId);
          const pageColor = dataColor?.find(d => d.pageId === pageId);

          if (!pageX || !pageY) {
            throw new Error(
              `Correlation page "${pageId}" is missing one or both selected variables`
            );
          }
          if (ownedColorBy !== null && !pageColor) {
            throw new Error(
              `Correlation page "${pageId}" is missing the selected color variable`
            );
          }

          // Align values by cell index (including color if available)
          const { xAligned, yAligned, xPlot, yPlot, colorPlot, sampled } = await this._alignValuesByIndex(
            pageX.cellIndices, pageX.values,
            pageY.cellIndices, pageY.values,
            {
              maxPlotPoints,
              colorIndices: pageColor?.cellIndices,
              colorValues: pageColor?.values,
              // A categorical color page holds codes: the plot is colored by
              // their labels (null for a missing category).
              colorCategories: pageColor?.categories,
              colorMissingCode: pageColor?.missingCode
            }
          );

          if (xAligned.length < 3) {
            throw new RangeError(
              `Correlation page "${pageId}" requires at least 3 paired values; ` +
              `received ${xAligned.length}`
            );
          }

          // If we keep full arrays for plotting, avoid transferring them (so
          // they are not detached). If we sampled for plotting, transfer
          // (frees memory on the calling side).
          pending.push({
            pageId,
            pageName: pageX.pageName,
            xPlot,
            yPlot,
            colorPlot,
            sampled,
            correlation: computeManager.execute(
              OperationType.COMPUTE_CORRELATION,
              { xValues: xAligned, yValues: yAligned, method },
              { transfer: sampled, signal }
            )
          });
        }

        const correlations = await Promise.all(pending.map(page => page.correlation));
        if (!isCurrent()) {
            memScope.end({ method, stale: true });
          return null;
        }
        for (const [index, page] of pending.entries()) {
          const result = {
            pageId: page.pageId,
            pageName: page.pageName,
            ...correlations[index],
            xValues: page.xPlot,
            yValues: page.yPlot,
            xVariable: ownedVarX.key,
            yVariable: ownedVarY.key,
            // What each axis's values are, as read (a gene's with its
            // units when not as stored: "Ins1 · log1p(norm.)").
            xLabel: geneValueLabel(dataX[0].variableInfo.name, dataX[0].variableInfo.values ?? null),
            yLabel: geneValueLabel(dataY[0].variableInfo.name, dataY[0].variableInfo.values ?? null),
            sampled: page.sampled
          };

          // Include color data if available
          if (ownedColorBy !== null) {
            result.colorValues = page.colorPlot;
            result.colorVariable = ownedColorBy.key;
          }

          results.push(result);
        }
      } finally {
        // A page that failed before every computation was awaited leaves the
        // others observed.
        void Promise.allSettled(pending.map(page => page.correlation));
      }

      memScope.end({ pages: ownedPageIds.length, method });
      return results;

    } catch (error) {
      if (!isCurrent()) {
        memScope.end({ method, stale: true });
        return null;
      }
      memScope.end({ method, error: error.message });
      throw error;
    }
  }

  /**
   * Align two value arrays by matching cell indices.
   *
   * Returns paired finite values as Float32Arrays so they can be transferred to workers
   * without pulling on DataLayer-owned buffers.
   *
   * For plotting, returns either full arrays (when small) or a downsampled copy.
   *
   * @param {ArrayLike<number>} indicesA
   * @param {ArrayLike<number>} valuesA
   * @param {ArrayLike<number>} indicesB
   * @param {ArrayLike<number>} valuesB
   * @param {{ maxPlotPoints?: number, colorIndices?: ArrayLike<number>, colorValues?: ArrayLike<string> }} [options]
   * @returns {Promise<{ xAligned: Float32Array, yAligned: Float32Array, colorAligned?: string[], xPlot: Float32Array, yPlot: Float32Array, colorPlot?: string[], sampled: boolean }>}
  * @private
  */
  async _alignValuesByIndex(indicesA, valuesA, indicesB, valuesB, options = {}) {
    // Every pass walks every paired cell on this thread, so the passes hand
    // the event loop back between slices of a large page.
    const yieldIfSliceSpent = createSlicedYield();
    let steps = 0;
    const pause = () => yieldIfSliceSpent();
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('Correlation alignment options must be an object');
    }
    const maxPlotPoints = options.maxPlotPoints === undefined
      ? 50000
      : options.maxPlotPoints;
    if (!Number.isSafeInteger(maxPlotPoints) || maxPlotPoints <= 0) {
      throw new TypeError('maxPlotPoints must be a positive safe integer');
    }
    const requireAlignedPayload = async (indices, values, owner) => {
      if (
        indices === null ||
        indices === undefined ||
        values === null ||
        values === undefined ||
        !Number.isSafeInteger(indices.length) ||
        !Number.isSafeInteger(values.length) ||
        indices.length !== values.length
      ) {
        throw new TypeError(
          `${owner} indices and values must be equal-length array-like collections`
        );
      }
      let previous = -1;
      for (let index = 0; index < indices.length; index++) {
        if ((++steps & 0xfffff) === 0) {
          const pending = pause();
          if (pending !== undefined) await pending;
        }
        const cellIndex = indices[index];
        if (
          !Number.isSafeInteger(cellIndex) ||
          cellIndex < 0 ||
          cellIndex <= previous
        ) {
          throw new TypeError(
            `${owner} cell indices must be sorted unique non-negative integers`
          );
        }
        previous = cellIndex;
      }
    };
    await requireAlignedPayload(indicesA, valuesA, 'varX');
    await requireAlignedPayload(indicesB, valuesB, 'varY');

    const { colorIndices, colorValues, colorCategories, colorMissingCode } = options;
    if (
      colorCategories !== undefined &&
      (!Array.isArray(colorCategories) || !Number.isSafeInteger(colorMissingCode))
    ) {
      throw new TypeError('Categorical correlation colors need their categories and missing code');
    }
    const hasColor =
      colorIndices !== undefined || colorValues !== undefined;
    if (hasColor) {
      await requireAlignedPayload(colorIndices, colorValues, 'colorBy');
      if (colorIndices.length === 0) {
        throw new RangeError(
          'Requested correlation color data cannot be empty'
        );
      }
    }

    // Every index list is sorted and unique (checked above), so the color of
    // a paired cell is found by advancing a third cursor through the color
    // indices alongside the merge — no per-cell lookup table.
    let colorCursor = 0;

    const lenA = indicesA.length;
    const lenB = indicesB.length;

    // First pass: count paired finite values (merge-join on sorted indices).
    let i = 0;
    let j = 0;
    let count = 0;

    while (i < lenA && j < lenB) {
      if ((++steps & 0xfffff) === 0) {
        const pending = pause();
        if (pending !== undefined) await pending;
      }
      const idxA = indicesA[i];
      const idxB = indicesB[j];

      if (idxA === idxB) {
        const x = valuesA[i];
        const y = valuesB[j];
        if (isFiniteNumber(x) && isFiniteNumber(y)) {
          count++;
        }
        i++;
        j++;
      } else if (idxA < idxB) {
        i++;
      } else {
        j++;
      }
    }

    const xAligned = new Float32Array(count);
    const yAligned = new Float32Array(count);
    const colorAligned = hasColor ? new Array(count) : null;

    // Second pass: fill.
    i = 0;
    j = 0;
    let k = 0;

    while (i < lenA && j < lenB) {
      if ((++steps & 0xfffff) === 0) {
        const pending = pause();
        if (pending !== undefined) await pending;
      }
      const idxA = indicesA[i];
      const idxB = indicesB[j];

      if (idxA === idxB) {
        const x = valuesA[i];
        const y = valuesB[j];
        if (isFiniteNumber(x) && isFiniteNumber(y)) {
          xAligned[k] = x;
          yAligned[k] = y;
          if (hasColor) {
            while (
              colorCursor < colorIndices.length &&
              colorIndices[colorCursor] < idxA
            ) {
              colorCursor++;
            }
            if (
              colorCursor === colorIndices.length ||
              colorIndices[colorCursor] !== idxA
            ) {
              throw new RangeError(
                `Correlation color data is missing cell index ${idxA}`
              );
            }
            const color = colorValues[colorCursor];
            colorAligned[k] = colorCategories === undefined
              ? color
              : (color === colorMissingCode ? null : colorCategories[color]);
          }
          k++;
        }
        i++;
        j++;
      } else if (idxA < idxB) {
        i++;
      } else {
        j++;
      }
    }

    const sampled = count > maxPlotPoints;
    if (!sampled) {
      return {
        xAligned,
        yAligned,
        colorAligned,
        xPlot: xAligned,
        yPlot: yAligned,
        colorPlot: colorAligned,
        sampled: false
      };
    }

    // Downsample for plotting (deterministic stride).
    const step = Math.ceil(count / maxPlotPoints);
    const plotCount = Math.min(maxPlotPoints, Math.ceil(count / step));
    const xPlot = new Float32Array(plotCount);
    const yPlot = new Float32Array(plotCount);
    const colorPlot = hasColor ? new Array(plotCount) : null;

    for (let out = 0, idx = 0; out < plotCount && idx < count; out++, idx += step) {
      xPlot[out] = xAligned[idx];
      yPlot[out] = yAligned[idx];
      if (hasColor) {
        colorPlot[out] = colorAligned[idx];
      }
    }

    return { xAligned, yAligned, colorAligned, xPlot, yPlot, colorPlot, sampled: true };
  }

  // =========================================================================
  // Differential Expression Analysis
  // =========================================================================

  /**
   * A page's cells as a differential-expression group: its cells (a "rest
   * of" page's too), within a scope when one is given.
   *
   * @param {string} pageId
   * @param {Uint8Array|null} [within] - 1 for a cell in scope
   * @returns {{name: string, cells: Uint32Array}}
   */
  pageGroup(pageId, within = null) {
    const [{ pageName, cellIndices }] = this.dataLayer.getPageCells([pageId]);
    return { name: pageName, cells: cellsWithin(cellIndices, within) };
  }

  /**
   * Differential expression of every gene between two groups of cells.
   *
   * The groups are disjoint sets of cells (pages, categories, either within
   * a scope: the UI resolves them, `pageGroup`). A group under `minCells`
   * is tested all the same and flagged (`summary.lowN`); a gene is tested
   * when both groups hold at least two cells with a measured value. Genes
   * read by cell when that reads less (a few thousand cells of a large
   * dataset), else streamed by column to the analysis workers, as many in
   * flight as the run's tuner says (`shared/run-tuner.js`).
   *
   * @param {Object} options
   * @param {{name: string, cells: Uint32Array}} options.groupA
   * @param {{name: string, cells: Uint32Array}} options.groupB
   * @param {string[]|null} [options.geneList] - Genes to test (null: every gene)
   * @param {'wilcox'|'ttest'|'ttest_overestim_var'} [options.method='wilcox']
   * @param {'exact'|'normal'|'normal_tie'} [options.pConvention='exact']
   * @param {'bh'|'bonferroni'} [options.correction='bh']
   * @param {{mode: 'stored'|'log1p', base: number|null}} [options.foldChange]
   * @param {string} [options.matrix='mapped'] - The expression matrix read
   *   (`DataLayer.getExpressionMatrices`); `geneList` names its genes
   * @param {{name: string, codes: ArrayLike<number>, missingCode: number, minCellsPerSample: number}|null} [options.replicates=null] -
   *   A sample field: pseudobulk, each sample's cells of a group one
   *   observation (a sample with fewer than `minCellsPerSample` of them is
   *   left out): every gene of the matrix summed per sample from the raw
   *   stored values (whatever the expression transform), TMM + log-CPM when
   *   the matrix holds counts, then limma's linear model with
   *   empirical-Bayes moderation (`stats/pseudobulk.js`); `method`,
   *   `pConvention` and the cells' values (the expression transform) then do not apply
   * @param {{field: string, totals: ArrayLike<number>}|null} [options.cellTotals=null] -
   *   Pseudobulk library sizes: each dataset cell's stored total count over
   *   the whole transcriptome (the obs column `field`, e.g. `total_counts`;
   *   NaN: none), summed per sample; null: each sample's summed counts over
   *   every gene of the matrix (edgeR's default). Read only with
   *   `replicates` on a matrix of counts
   * @param {number} [options.minCells=10] - Below it a group is flagged low n
   * @param {Function} [options.onProgress]
   * @param {Function} [options.isCurrent]
   * @param {Function} [options.registerInvalidationCleanup]
   * @param {import('../../jobs/cancellable-job.js').CancellableJob|null} [options.job]
   * @returns {Promise<Object|null>}
   */
  async differentialExpression(options) {
    const memScope = startMemoryTracking('DE', 'differentialExpression');
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('Differential expression options are required');
    }
    const {
      groupA: askedA,
      groupB: askedB,
      geneList: requestedGeneList = null,
      method = 'wilcox',
      pConvention = 'exact',
      correction = 'bh',
      foldChange = { mode: 'stored', base: null },
      matrix = 'mapped',
      replicates = null,
      minCells = 10,
      paired = false,
      cellTotals = null,
      onProgress,
      job = null
    } = options;
    const signal = job?.signal ?? null;
    const { isCurrent, registerInvalidationCleanup } = resolveRequestOwnership(options, 'Differential expression');
    if (cellTotals !== null && (
      typeof cellTotals !== 'object' || typeof cellTotals.field !== 'string' ||
      !(ArrayBuffer.isView(cellTotals.totals) || Array.isArray(cellTotals.totals))
    )) {
      throw new TypeError('Differential expression cellTotals must be null or { field, totals }');
    }
    const pointCount = this.dataLayer?.state?.pointCount;
    if (!Number.isSafeInteger(pointCount) || pointCount <= 0) {
      throw new TypeError('Differential expression requires an exact positive dataset pointCount');
    }
    for (const [label, group] of [['A', askedA], ['B', askedB]]) {
      if (!group || typeof group.name !== 'string' || !(group.cells instanceof Uint32Array)) {
        throw new TypeError(`Differential expression group ${label} must be { name, cells: Uint32Array }`);
      }
      let previous = -1;
      for (const cell of group.cells) {
        if (cell <= previous || cell >= pointCount) {
          throw new RangeError(`Differential expression group ${label} cells must be sorted, unique and in the dataset`);
        }
        previous = cell;
      }
    }
    const shared = sharedCellCount(askedA.cells, askedB.cells);
    if (shared > 0) {
      throw new RangeError(`Differential expression groups must be disjoint; they share ${formatCountOf(shared, 'cell')}`);
    }
    if (!TEST_METHODS.includes(method)) {
      throw new TypeError(`Unknown differential expression method: ${String(method)}`);
    }
    // Genes whose fit missed a sample for having too few cells with a value
    // of the gene, and the pseudobulk fit's model (pseudobulk only).
    let genesWithUnmeasuredSamples = 0;
    let pseudobulkModel = null;
    if (!P_CONVENTIONS.includes(pConvention)) {
      throw new TypeError(`Unknown p-value convention: ${String(pConvention)}`);
    }
    if (typeof correction !== 'string' || !Object.hasOwn(SCANPY_CORRECTIONS, correction)) {
      throw new TypeError(`Unknown multiple-testing correction: ${String(correction)}`);
    }
    if (!Number.isSafeInteger(minCells) || minCells < 2) {
      throw new TypeError('minCells must be a safe integer of at least 2');
    }
    if (onProgress !== undefined && typeof onProgress !== 'function') {
      throw new TypeError('onProgress must be a function when provided');
    }
    // Genes are read for a sample of the open cells (`genes`): each group is
    // its cells among them, and the result says so (`geneSample`). Every
    // branch below (by cell, by column, pseudobulk) follows the groups.
    const geneSample = await this.dataLayer.geneCellsOf(matrix);
    const groupA = { ...askedA, cells: cellsReadFor(askedA.cells, geneSample) };
    const groupB = { ...askedB, cells: cellsReadFor(askedB.cells, geneSample) };
    if (groupA.cells.length < 2 || groupB.cells.length < 2) {
      const short = [[`"${askedA.name}"`, askedA, groupA], [`"${askedB.name}"`, askedB, groupB]].filter(([, , group]) => group.cells.length < 2);
      throw new RangeError(geneSample === null || short.every(([, asked, group]) => asked.cells.length === group.cells.length)
        ? 'Differential expression needs at least 2 cells in each group'
        : `Differential expression needs at least 2 cells in each group with gene values: ${short.map(([name, asked, group]) => describeGroupInGeneSample(name, group.cells.length, asked.cells.length, geneSample)).join('; ')}`);
    }
    const units = replicates === null
      ? null
      : pseudobulkUnits(groupA.cells, groupB.cells, replicates.codes, replicates.missingCode, pointCount, replicates.minCellsPerSample);
    if (units !== null && (units.unitsA < 2 || units.unitsB < 2)) {
      throw new RangeError(`Pseudobulk needs at least 2 samples of ${replicates.name} with ${formatCountOf(replicates.minCellsPerSample, 'cell')} or more of each group`);
    }
    // The run's values (Data mapping › Expression values,
    // `DataLayer.runValues`): each cell's library size read before any gene
    // is tested when they are normalized; genes read here come in them and
    // the workers put delivered genes in them. Pseudobulk sums the raw
    // stored values whatever the transform, and normalizes the samples
    // itself (TMM + log-CPM for counts).
    const holdsCounts = this.dataLayer.matrixHoldsCounts(matrix);
    const values = units === null
      ? await this.dataLayer.runValues(matrix, { readTo: geneSample?.cells ?? null, signal, owner: job?.id ?? null })
      : null;
    if (!isCurrent()) {
      memScope.end({ method, stale: true });
      return null;
    }
    // Pseudobulk library sizes: the samples' stored cell totals summed, or
    // (none stored) their summed counts over every gene.
    const unitLibraries = units === null || !holdsCounts || cellTotals === null ? null : unitLibrarySizes(units, cellTotals.totals);
    // Paired: a sample (a donor) with cells in both groups is a pair, the
    // others left out (`stats/pseudobulk.js` `pairedUnits`). The pairs are
    // counted unpaired too, so the result says when a paired test is possible.
    if (typeof paired !== 'boolean') throw new TypeError('Differential expression paired must be true or false');
    if (paired && units === null) {
      throw new RangeError('A paired test needs Replicates: the donor or sample field whose samples have cells in both groups');
    }
    const pairsFound = units === null ? null : pairedUnits(units);
    const pairing = paired ? pairsFound : null;
    if (pairing !== null && pairing.pairs < 2) {
      throw new RangeError(`A paired test needs at least 2 samples of ${replicates.name} with ${formatCountOf(replicates.minCellsPerSample, 'cell')} or more in both groups; ${pairing.pairs} ${pairing.pairs === 1 ? 'has' : 'have'}`);
    }
    const matrixLabel = this.dataLayer.resolveExpressionMatrix(matrix).label;
    const allGenes = await this.dataLayer.getGeneKeys(matrix);
    const geneKeys = requestedGeneList === null ? allGenes : [...requestedGeneList];
    if (requestedGeneList !== null) {
      const known = new Set(allGenes);
      const unknown = geneKeys.find(gene => !known.has(gene));
      if (unknown !== undefined) {
        throw new RangeError(`Requested differential expression gene not found: ${unknown}`);
      }
    }
    if (geneKeys.length === 0) {
      memScope.end({ error: 'No genes' });
      throw new Error('No genes available for analysis');
    }
    if (!isCurrent()) {
      memScope.end({ method, stale: true });
      return null;
    }

    const startTime = performance.now();
    const groupASize = groupA.cells.length;
    const groupBSize = groupB.cells.length;
    const lowN = [groupA, groupB].filter(group => group.cells.length < minCells).map(group => group.name);
    const testOptions = { pConvention, foldChange };

    // Pseudobulk reads every gene of the matrix: its normalization and its
    // variance moderation take them all, whichever are reported.
    const streamGenes = units === null ? geneKeys : allGenes;
    const progressTracker = createDifferentialProgress({ total: streamGenes.length, onProgress, isCurrent, job });
    job?.setPlan(
      `${formatCountOf(streamGenes.length, 'gene')} in ${groupA.name} (${formatCountOf(groupASize, 'cell')}) vs ` +
      `${groupB.name} (${formatCountOf(groupBSize, 'cell')})` +
      (units === null ? '' : `, ${formatCount(units.unitsA)} vs ${formatCountOf(units.unitsB, 'sample')}`)
    );
    progressTracker.start();

    let computeManager = null;
    let route = null;
    // Ends the run's reads at once when the request stops being current.
    const invalidated = new AbortController();
    if (registerInvalidationCleanup !== undefined) {
      let claimed = false;
      registerInvalidationCleanup(() => {
        if (claimed) return;
        claimed = true;
        progressTracker.stop();
        cancel(invalidated, 'superseded', 'The analysis request is no longer current.');
      });
    }
    const stale = () => {
      progressTracker.stop();
      memScope.end({ method, stale: true });
      return null;
    };

    try {
      computeManager = await this._getComputeManager();
      if (!isCurrent()) return stale();
      const backend = computeManager.selectBackend(OperationType.COMPUTE_DIFFERENTIAL);
      const poolSize = backend === 'worker' ? computeManager.getStatus().worker.stats.poolSize : 1;
      // Computing in the workers, the genes go to them over a gene route:
      // their values never cross this thread.
      route = backend === 'worker'
        ? await GeneRoute.open({ dataLayer: this.dataLayer, pool: computeManager.workerPool(), signal })
        : null;
      if (!isCurrent()) return stale();
      const onWorker = task => (task.worker === null ? { backend } : { backend, worker: task.worker });

      /** @type {Array<Object|null>} */
      const resultsByIndex = new Array(geneKeys.length).fill(null);
      const acceptResult = (gene, index, row) => {
        if (
          !row ||
          !Number.isSafeInteger(row.nA) || !Number.isSafeInteger(row.nB) ||
          row.nA < 0 || row.nB < 0 ||
          row.nA > groupASize || row.nB > groupBSize
        ) {
          throw new TypeError(`Differential expression backend returned invalid sample counts for "${gene}"`);
        }
        // Cells: at least 2 measured on each side. Samples: limma's
        // moderated t, which a gene fit on one sample a side still has (its
        // variance the prior's).
        const tested = (units === null ? row.nA >= 2 && row.nB >= 2 : row.nA >= 1 && row.nB >= 1) && Number.isFinite(row.pValue);
        if (tested && (row.pValue < 0 || row.pValue > 1)) {
          throw new TypeError(`Differential expression backend returned invalid statistics for "${gene}"`);
        }
        resultsByIndex[index] = {
          gene,
          meanA: row.meanA,
          meanB: row.meanB,
          pctA: row.pctA,
          pctB: row.pctB,
          log2FoldChange: tested ? row.log2FoldChange : NaN,
          pValue: tested ? row.pValue : NaN,
          statistic: tested ? row.statistic : NaN,
          score: tested ? row.score : NaN,
          auroc: tested ? row.auroc : NaN,
          nA: row.nA,
          nB: row.nB,
          method: units === null ? method : 'pseudobulk',
          ...(tested ? {} : {
            error: units === null
              ? `Too few measured cells (A: ${row.nA}, B: ${row.nB})`
              : row.expressed === false
                ? 'Not expressed in any sample compared'
                : `Too few samples with a value (A: ${row.nA}, B: ${row.nB})`
          })
        };
      };
      /** Accept a batch of genes' results (`COMPUTE_DIFFERENTIAL_OF_*`: one entry a gene). */
      const acceptBatch = (genes, indices, batch) => {
        for (const field of DIFFERENTIAL_BATCH_FIELDS) {
          const values = batch?.[field];
          if (!(ArrayBuffer.isView(values) || Array.isArray(values)) || values.length !== genes.length) {
            throw new TypeError(
              `Differential expression backend returned invalid ${field} for ` +
              (genes.length === 1 ? `"${genes[0]}"` : formatCountOf(genes.length, 'gene'))
            );
          }
        }
        for (let k = 0; k < genes.length; k++) {
          acceptResult(genes[k], indices[k], {
            meanA: batch.meanA[k], meanB: batch.meanB[k], pctA: batch.pctA[k], pctB: batch.pctB[k],
            log2FoldChange: batch.log2FoldChange[k], pValue: batch.pValue[k], statistic: batch.statistic[k],
            score: batch.score[k], auroc: batch.auroc[k], nA: batch.nA[k], nB: batch.nB[k]
          });
        }
      };

      // Two groups are read in their cells only, a block of genes at a time
      // (`runGeneStream`'s `cells`: as many genes a read as the run's memory
      // holds, each read by cell or by gene, whichever the reader finds costs
      // less), when every gene is read from the source and the source reads
      // cell subsets. Pseudobulk sums each gene's column per sample unit
      // instead.
      const bySubset = units === null &&
        (route !== null || (typeof this.dataLayer.readsGeneCellSubsets === 'function' && this.dataLayer.readsGeneCellSubsets(matrix))) &&
        geneKeys.every(gene => this.dataLayer.isGeneDeliverable(gene, matrix));
      const subset = bySubset ? twoGroupSubset(groupA.cells, groupB.cells) : null;
      // Sized once the run's context is held, from what it leaves (`analysisRunBudgetBytes`).
      let tuner = null;
      if (subset !== null) {
        // The groups (each position of the subset's) are held once per
        // thread, counted with the positions each worker builds from them
        // (`ANALYSIS_CONTEXT_BYTES_PER_CELL` a cell); the run's tuner sizes
        // its genes in what they leave. Set inside the try: a cancel during
        // the broadcast leaves the context in the workers that already took
        // it.
        const contextId = `de-${++differentialContextCounter}`;
        try {
          await computeManager.broadcast(
            OperationType.SET_TWO_GROUP_CONTEXT,
            () => ({ contextId, groupOfCell: subset.groupOfPosition.slice() }),
            backend === 'worker'
              ? { backend, signal, retainAs: contextId, heldBytes: subset.cells.length * ANALYSIS_CONTEXT_BYTES_PER_CELL }
              : { backend, signal }
          );
          tuner = createRunTunerFor(this.dataLayer, poolSize, geneKeys.length, { cells: subset.cells });
          // The genes come as blocks over the subset's positions: the
          // factors of those cells, by position.
          const completed = await withCellScale(computeManager, { scale: runScale(values, subset.cells), backend, signal }, scaleId => runGeneStream({
            dataLayer: this.dataLayer,
            genes: geneKeys,
            tuner,
            route,
            cells: subset.cells,
            matrix,
            values,
            owner: job?.id ?? null,
            signal,
            stop: invalidated.signal,
            isCurrent,
            dispatch: (task, onTiming) => computeManager.execute(
              OperationType.COMPUTE_DIFFERENTIAL_OF_SUBSET,
              { contextId, ...taskGenes(task, taskTransform(values, scaleId)), method, ...testOptions },
              { ...onWorker(task), transfer: true, signal, onTiming }
            ),
            onResult: (task, batch) => {
              acceptBatch(task.genes, task.indices, batch);
              progressTracker.itemComplete(task.genes.length);
            }
          }));
          if (!completed) return stale();
        } finally {
          await computeManager.broadcast(
            OperationType.CLEAR_TWO_GROUP_CONTEXT,
            () => ({ contextId }),
            backend === 'worker' ? { backend, releases: contextId } : { backend }
          );
        }
      } else if (units !== null) {
        // One O(nnz) pass per gene sums it over each sample unit (the dot
        // plot's per-group kernel, one group a unit), for every gene of the
        // matrix; the fit takes them all at once (`stats/pseudobulk.js`).
        const unitCount = units.unitCount;
        const sums = new Float64Array(streamGenes.length * unitCount);
        const measured = new Float64Array(streamGenes.length * unitCount);
        const expressing = new Float64Array(streamGenes.length * unitCount);
        const contextId = `pseudobulk-${++differentialContextCounter}`;
        // Set inside the try: a cancel during the broadcast leaves the
        // context in the workers that already took it, so the clear is owed
        // from the moment it is sent.
        try {
          await computeManager.broadcast(
            OperationType.GROUP_SUMMARY_SET_CONTEXT,
            () => ({ contextId, cellGroup: units.cellUnit.slice(), groupCount: unitCount }),
            { signal, retainAs: contextId }
          );
          tuner = createRunTunerFor(this.dataLayer, poolSize, streamGenes.length);
          // Raw counts, whatever the expression transform: summed per sample.
          const completed = await runGeneStream({
            dataLayer: this.dataLayer,
            genes: streamGenes,
            tuner,
            route,
            matrix,
            values: null,
            owner: job?.id ?? null,
            signal,
            stop: invalidated.signal,
            isCurrent,
            dispatch: (task, onTiming) => computeManager.execute(
              OperationType.GROUP_SUMMARY_COMPUTE_GENES,
              { contextId, ...taskGenes(task), cutoff: 0, bins: 0 },
              { ...onWorker(task), transfer: true, signal, onTiming }
            ),
            onResult: (task, summary) => {
              task.indices.forEach((index, k) => {
                const from = k * unitCount;
                sums.set(summary.sum.subarray(from, from + unitCount), index * unitCount);
                measured.set(summary.measured.subarray(from, from + unitCount), index * unitCount);
                expressing.set(summary.expressing.subarray(from, from + unitCount), index * unitCount);
              });
              progressTracker.itemComplete(task.genes.length);
            }
          });
          if (!completed) return stale();
        } finally {
          await computeManager.broadcast(
            OperationType.GROUP_SUMMARY_CLEAR_CONTEXT,
            () => ({ contextId }),
            { releases: contextId }
          );
        }
        if (!isCurrent()) return stale();
        job?.step('Fitting the samples\' linear models');
        const fitted = pseudobulkLimma({
          sums, measured, expressing,
          geneCount: streamGenes.length,
          units,
          pairOf: pairing === null ? null : pairing.pairOf,
          counts: holdsCounts,
          unitLibraries,
          minCellsPerSample: replicates.minCellsPerSample,
          foldChange
        });
        pseudobulkModel = fitted.model;
        const fittedGenes = fitted.genes;
        const indexOfGene = new Map(streamGenes.map((gene, index) => [gene, index]));
        geneKeys.forEach((gene, index) => {
          const at = indexOfGene.get(gene);
          // A unit with too few cells with a value of this gene (a modality
          // that did not measure them) is missing from its fit.
          if (fittedGenes.missingUnits[at] > 0) genesWithUnmeasuredSamples += 1;
          acceptResult(gene, index, {
            meanA: fittedGenes.meanA[at],
            meanB: fittedGenes.meanB[at],
            pctA: fittedGenes.pctA[at],
            pctB: fittedGenes.pctB[at],
            log2FoldChange: fittedGenes.log2FoldChange[at],
            pValue: fittedGenes.pValue[at],
            statistic: fittedGenes.statistic[at],
            score: fittedGenes.statistic[at],
            auroc: NaN,
            nA: fittedGenes.nA[at],
            nB: fittedGenes.nB[at],
            expressed: fittedGenes.expressed[at] === 1
          });
        });
      } else {
        // Genes read by column are split into the two groups where they are
        // tested: the groups cross to the compute threads once, one byte a
        // cell, and each gene as its column alone.
        const groupOfCell = new Uint8Array(pointCount);
        for (const cell of groupA.cells) groupOfCell[cell] = 1;
        for (const cell of groupB.cells) groupOfCell[cell] = 2;
        const contextId = `de-${++differentialContextCounter}`;
        try {
          await computeManager.broadcast(
            OperationType.SET_TWO_GROUP_CONTEXT,
            () => ({ contextId, groupOfCell: groupOfCell.slice() }),
            backend === 'worker'
              ? { backend, signal, retainAs: contextId, heldBytes: pointCount * ANALYSIS_CONTEXT_BYTES_PER_CELL }
              : { backend, signal }
          );
          tuner = createRunTunerFor(this.dataLayer, poolSize, geneKeys.length);
          const completed = await withCellScale(computeManager, { scale: runScale(values), backend, signal }, scaleId => runGeneStream({
            dataLayer: this.dataLayer,
            genes: geneKeys,
            tuner,
            route,
            matrix,
            values,
            owner: job?.id ?? null,
            signal,
            stop: invalidated.signal,
            isCurrent,
            dispatch: (task, onTiming) => computeManager.execute(
              OperationType.COMPUTE_DIFFERENTIAL_OF_COLUMNS,
              { contextId, ...taskGenes(task, taskTransform(values, scaleId)), method, ...testOptions },
              { ...onWorker(task), transfer: true, signal, onTiming }
            ),
            onResult: (task, batch) => {
              acceptBatch(task.genes, task.indices, batch);
              progressTracker.itemComplete(task.genes.length);
            }
          }));
          if (!completed) return stale();
        } finally {
          await computeManager.broadcast(
            OperationType.CLEAR_TWO_GROUP_CONTEXT,
            () => ({ contextId }),
            backend === 'worker' ? { backend, releases: contextId } : { backend }
          );
        }
      }
      if (!isCurrent()) return stale();
      if (resultsByIndex.some(result => result === null)) {
        throw new Error('Differential expression completed without a result for every gene');
      }
      const results = resultsByIndex;

      progressTracker.nextPhase();
      const adjust = correction === 'bh' ? benjaminiHochbergTestable : bonferroniTestable;
      const { adjustedPValues, testedCount, untestableCount } = adjust(results.map(result => result.pValue));
      for (let i = 0; i < results.length; i++) results[i].adjustedPValue = adjustedPValues[i];

      // Ranked by p-value, untested genes last (`compareDifferentialResults`).
      results.sort(compareDifferentialResults);

      const duration = performance.now() - startTime;
      progressTracker.stop();
      memScope.end({ genes: results.length, method, groupASize, groupBSize, durationMs: Math.round(duration) });
      return {
        results,
        summary: {
          // genesTested is the multiple-testing family; genesUntestable never
          // produced a p-value (a group held fewer than 2 measured cells).
          genesTested: testedCount,
          genesUntestable: untestableCount,
          minCells,
          lowN,
          method: units === null ? method : 'pseudobulk',
          pConvention,
          correction,
          // Pseudobulk counts: the group coefficient of log2-CPM.
          foldChange: units !== null && holdsCounts ? { mode: 'log2cpm', base: null } : foldChange,
          matrix,
          matrixLabel,
          replicates: units === null
            ? null
            : {
              field: replicates.name,
              samplesA: units.unitsA,
              samplesB: units.unitsB,
              cellsLeftOut: units.cellsLeftOut,
              minCellsPerSample: replicates.minCellsPerSample,
              smallSamplesA: units.smallUnitsA,
              smallSamplesB: units.smallUnitsB,
              cellsInSmallSamples: units.cellsInSmallUnits,
              genesWithUnmeasuredSamples,
              // Samples with cells in both groups, and whether they were tested paired.
              samplesInBoth: pairsFound.pairs,
              paired: pairing !== null,
              // The fit (`stats/pseudobulk.js` `pseudobulkLimma`): design,
              // library sizes and where from, TMM factors, limma's prior.
              model: {
                ...pseudobulkModel,
                libraryField: pseudobulkModel.libraries === 'stored totals' ? cellTotals.field : null,
                // JSON has no infinity: null is an infinite prior df.
                priorDf: Number.isFinite(pseudobulkModel.priorDf) ? pseudobulkModel.priorDf : null
              }
            },
          counts: holdsCounts,
          // The cells' values tested (null: as stored; pseudobulk: its raw
          // counts, said by its model).
          values: values === null ? null : values.record,
          // The cells genes are read for, and each group's share of them.
          geneSample: geneSampleUse(geneSample, [
            { name: groupA.name, used: groupA.cells.length, of: askedA.cells.length },
            { name: groupB.name, used: groupB.cells.length, of: askedB.cells.length },
          ]),
          groupAName: groupA.name,
          groupBName: groupB.name,
          groupASize,
          groupBSize,
          duration
        },
        metadata: {
          pageAName: groupA.name,
          pageBName: groupB.name,
          tuning: tuner.snapshot()
        }
      };
    } catch (error) {
      if (!isCurrent()) return stale();
      progressTracker.stop();
      memScope.end({ method, error: error.message });
      throw error;
    } finally {
      // Queued on each worker behind the run's tasks.
      if (route !== null) {
        void route.close().catch(error => console.warn('[DifferentialExpression] Closing the gene route failed:', error));
      }
    }
  }

  // =========================================================================
  // Gene Signature Scoring
  // =========================================================================

  /**
   * Score every cell by one or more gene sets, and summarize the scores of
   * each page.
   *
   * Methods (`docs …/07_analysis_mode_gene_signature.md`):
   * - `mean`, `median`: of the set genes' values in the cell;
   * - `mean_z`: each gene z-scored over every cell (ddof 1), then averaged;
   *   a gene constant over every cell has no z and is left out (reported);
   * - `module`: scanpy's `score_genes`: the mean of the set genes less the
   *   mean of control genes drawn from the same expression bins (every gene
   *   binned by its mean over all cells into `bins` bins by rank;
   *   `controlSize` drawn per bin with a seeded generator, the set's own
   *   genes removed);
   * - `ucell`: UCell's rank-based score (`_ucellScores`).
   *
   * Each set's genes (then its controls) are read as whole columns, a batch
   * at a time within the run's memory (`visitGeneColumnsHere`), and each is
   * added to every page's scores as it arrives, then let go: no more genes
   * are held at once than the `analysis` share holds, whatever the sets and
   * controls number. A gene in two sets is read for each. The set genes must
   * already be the dataset's (`shared/gene-sets.js` `resolveGenes`).
   *
   * @param {Object} options
   * @param {Array<{name: string, genes: string[]}>} options.geneSets
   * @param {string[]} [options.pageIds] - The highlight pages scored; or
   * @param {Array<{id: string, name: string, cellIndices: Uint32Array}>} [options.groups] -
   *   the groups scored (the categories of a field, "Group by"), each its
   *   cells ascending: exactly one of `pageIds` and `groups`
   *   The genes are scored in the mapped matrix's values (Data mapping ›
   *   Expression values, `DataLayer.runValues`); UCell ranks the genes
   *   within each cell, which a per-cell scaling and the log leave as they
   *   are, so it reads the values as stored
   * @param {'mean'|'median'|'mean_z'|'module'|'ucell'} [options.method='mean']
   * @param {number} [options.controlSize=50]
   * @param {number} [options.bins=25]
   * @param {number} [options.seed=0]
   * @param {number} [options.maxRank=1500]
   * @param {import('../../jobs/cancellable-job.js').CancellableJob|null} [options.job]
   * @returns {Promise<{sets: Array<{name: string, genes: string[], controlGenes: string[], constantGenes: string[], pages: Object[]}>}|null>}
   */
  async computeSignatureScore(options) {
    const memScope = startMemoryTracking('Signature', 'computeSignatureScore');
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('Signature scoring options are required');
    }
    const {
      geneSets,
      pageIds = null,
      groups = null,
      method = 'mean',
      controlSize = 50,
      bins = 25,
      seed = 0,
      maxRank = 1500,
      job = null
    } = options;
    const { isCurrent, registerInvalidationCleanup } = resolveRequestOwnership(
      options,
      'Signature scoring'
    );
    if (
      !Array.isArray(geneSets) ||
      geneSets.length === 0 ||
      geneSets.some(set =>
        typeof set?.name !== 'string' ||
        !Array.isArray(set.genes) ||
        set.genes.length === 0 ||
        set.genes.some(gene => typeof gene !== 'string' || gene.length === 0) ||
        new Set(set.genes).size !== set.genes.length)
    ) {
      memScope.end({ error: 'No genes' });
      throw new TypeError('Signature gene sets must each hold distinct gene keys');
    }
    if ((pageIds === null) === (groups === null)) {
      memScope.end({ error: 'Invalid pages' });
      throw new TypeError('Signature scoring takes its pages or its groups, one of them');
    }
    if (groups !== null && (
      !Array.isArray(groups) || groups.length === 0 ||
      groups.some(group => typeof group?.id !== 'string' || group.id.length === 0 || typeof group.name !== 'string' ||
        group.name.length === 0 || !(group.cellIndices instanceof Uint32Array)) ||
      new Set(groups.map(group => group.id)).size !== groups.length
    )) {
      memScope.end({ error: 'Invalid groups' });
      throw new TypeError('Signature groups must each have a distinct id, a name and their cells');
    }
    if (
      pageIds !== null && (
        !Array.isArray(pageIds) ||
        pageIds.length === 0 ||
        pageIds.some(pageId => typeof pageId !== 'string' || pageId.length === 0) ||
        new Set(pageIds).size !== pageIds.length
      )
    ) {
      memScope.end({ error: 'Invalid pages' });
      throw new TypeError('Signature page IDs must be unique non-empty strings');
    }
    if (!SIGNATURE_METHODS.includes(method)) {
      memScope.end({ error: 'Invalid method' });
      throw new RangeError(`Unsupported signature scoring method: ${String(method)}`);
    }
    for (const [label, value, minimum] of [['controlSize', controlSize, 1], ['bins', bins, 2], ['seed', seed, 0], ['maxRank', maxRank, 1]]) {
      if (!Number.isSafeInteger(value) || value < minimum) {
        throw new RangeError(`Signature ${label} must be an integer of at least ${minimum}`);
      }
    }
    if (!isCurrent()) {
      memScope.end({ stale: true });
      return null;
    }

    const sets = geneSets.map(set => ({ name: set.name, genes: [...set.genes] }));
    const ownedPageIds = pageIds === null ? null : [...pageIds];
    const signal = job?.signal ?? null;
    const stale = () => {
      memScope.end({ method, stale: true });
      return null;
    };

    try {
      const pointCount = this.dataLayer.state?.pointCount;
      // Genes are read for a sample of the open cells (`genes`): each page
      // is scored on its cells among them, and the result says so.
      const geneSample = await this.dataLayer.geneCellsOf('mapped');
      if (!isCurrent()) return stale();
      const asked = ownedPageIds !== null
        ? this.dataLayer.getPageCells(ownedPageIds)
        : groups.map(group => ({ pageId: group.id, pageName: group.name, cellIndices: group.cellIndices }));
      const pages = asked.map(page => ({ ...page, cellIndices: cellsReadFor(page.cellIndices, geneSample) }));
      const sampleUse = geneSampleUse(geneSample, asked.map((page, p) => ({ name: page.pageName, used: pages[p].cellIndices.length, of: page.cellIndices.length })));
      const readCells = geneSample?.cells ?? null;
      // No page has a cell genes are read for: nothing to score, said as
      // differential expression says it, never an empty plot.
      if (geneSample !== null && pages.every(page => page.cellIndices.length === 0)) {
        throw new RangeError(`The gene signature needs cells with gene values: ${asked
          .map(page => describeGroupInGeneSample(page.pageName, 0, page.cellIndices.length, geneSample)).join('; ')}`);
      }

      // The run's values (Data mapping › Expression values): the cells'
      // library sizes before any gene is read when they are normalized.
      // UCell's within-cell ranks do not change with them: it reads the
      // values as stored.
      const values = method === 'ucell'
        ? null
        : await this.dataLayer.runValues('mapped', { readTo: readCells, signal, owner: job?.id ?? null });
      if (!isCurrent()) return stale();
      const valuesRecordOfRun = values === null ? null : values.record;

      if (method === 'ucell') {
        const scored = await this._ucellScores({ sets, pages, maxRank, job, isCurrent, registerInvalidationCleanup, readTo: readCells ?? pointCount });
        if (scored === null || !isCurrent()) return stale();
        const out = [];
        for (const set of scored) {
          const pagesOut = [];
          for (const page of set.pages) {
            const statistics = await this._computeBasicStats(page.scores, signal);
            if (!isCurrent()) return stale();
            pagesOut.push({ ...page, statistics });
          }
          out.push({ ...set, controlGenes: [], constantGenes: [], pages: pagesOut });
        }
        memScope.end({ sets: out.length, method });
        return { sets: out, geneSample: sampleUse, values: valuesRecordOfRun };
      }

      // Module score: every gene's mean over all cells, its bins, each
      // set's controls.
      let controlsBySet = sets.map(() => []);
      if (method === 'module') {
        const allGenes = this.dataLayer.getAvailableVariables('gene_expression').map(gene => gene.key);
        const moments = await this._ensureGeneMoments(allGenes, { job, isCurrent, readCells, values });
        if (moments === null || !isCurrent()) return stale();
        controlsBySet = sets.map(set => moduleScoreControls({
          genes: allGenes,
          means: allGenes.map(gene => momentsMean(moments.get(gene))),
          setGenes: set.genes,
          controlSize,
          bins,
          seed
        }));
      }

      const union = [...new Set([...sets.flatMap(set => set.genes), ...controlsBySet.flat()])];
      job?.setPlan(`Reads ${formatCountOf(union.length, 'gene')}`);
      for (const { pageId, pageName } of pages) {
        if (typeof pageName !== 'string' || pageName.length === 0) {
          throw new TypeError(`Signature page ${pageId} has no name`);
        }
      }
      const yieldIfSliceSpent = createSlicedYield();
      const resumeAfterYield = async () => {
        const pending = yieldIfSliceSpent();
        if (pending === undefined) return true;
        await pending;
        return isCurrent();
      };
      // Genes are read a batch at a time within the run's memory, each
      // visited in order and let go (`visitGeneColumnsHere`), never every
      // gene of the sets and controls held at once.
      const visitGenes = (genes, visit) => visitGeneColumnsHere({
        dataLayer: this.dataLayer,
        genes,
        visit,
        values,
        owner: job?.id ?? null,
        signal,
        isCurrent,
        registerInvalidationCleanup,
      });

      // A mean z-score needs each gene's mean and spread over every cell:
      // kept from any run that read the gene (a marker run fills them), else
      // one pass over its column here, a gene per slice of the main thread,
      // and kept for the next run.
      const zOf = new Map();
      if (method === 'mean_z') {
        job?.step('Reading genes');
        const kept = geneMomentsFor(this.dataLayer.getDatasetGeneration(), momentsMatrixOf(valuesRecordOfRun));
        const setGenes = [...new Set(sets.flatMap(set => set.genes))];
        const momentsOfGene = new Map(setGenes.map(gene => [gene, kept.get(gene)]));
        const completed = await visitGenes(setGenes.filter(gene => momentsOfGene.get(gene) === null), async (gene, column) => {
          const moments = geneMomentsOf(column, readCells);
          kept.set(gene, moments);
          momentsOfGene.set(gene, moments);
          return resumeAfterYield();
        });
        if (!completed) return stale();
        for (const gene of setGenes) {
          const moments = momentsOfGene.get(gene);
          const mean = momentsMean(moments);
          const sd = momentsStd(moments);
          zOf.set(gene, Number.isFinite(sd) && sd > 0 ? { scale: 1 / sd, offset: -mean / sd } : null);
        }
      }

      job?.step('Scoring cells');
      const SLICE = 0x10000;
      // Every page's scores of `genes`: one scorer a page, each gene read
      // once and added to every page's scorer in the genes' order (so each
      // page's sums are those of adding its genes one by one). The scorers'
      // per-cell state is counted in the `analysis` share while it is built.
      const scorePages = async (genes, scorerMethod, affineOf) => {
        const scorers = pages.map(({ cellIndices }) => new SignaturePageScorer({ method: scorerMethod, geneCount: genes.length, cellIndices, pointCount }));
        const stopCounting = registerResidentHolder('analysis', {
          label: 'signature scores being built',
          bytes: () => scorers.reduce((sum, scorer) => sum + scorer.heldBytes(), 0),
          trim: () => null,
        });
        try {
          const completed = await visitGenes(genes, (gene, column) => {
            const affine = affineOf(gene);
            for (const scorer of scorers) scorer.addGene(column, affine);
            return resumeAfterYield();
          });
          if (!completed) return null;
          for (const scorer of scorers) {
            const size = scorer.scores.length;
            for (let from = 0; from < size; from += SLICE) {
              scorer.scoreCells(from, Math.min(size, from + SLICE));
              if (!(await resumeAfterYield())) return null;
            }
          }
          return scorers.map(scorer => scorer.scores);
        } finally {
          stopCounting();
        }
      };

      const out = [];
      for (let s = 0; s < sets.length; s++) {
        if (!isCurrent()) return stale();
        const set = sets[s];
        const controlGenes = controlsBySet[s];
        let scoredGenes = set.genes;
        let constantGenes = [];
        if (method === 'mean_z') {
          constantGenes = set.genes.filter(gene => zOf.get(gene) === null);
          scoredGenes = set.genes.filter(gene => zOf.get(gene) !== null);
        }
        let scoresOfPages;
        if (scoredGenes.length === 0) {
          scoresOfPages = pages.map(({ cellIndices }) => new Float32Array(cellIndices.length).fill(NaN));
        } else if (method === 'mean_z') {
          scoresOfPages = await scorePages(scoredGenes, 'mean', gene => zOf.get(gene));
        } else if (method === 'module') {
          // The set's per-cell mean less the controls': each mean stored as
          // float32, as scanpy's are for float32 expression.
          const unit = () => ({ scale: 1, offset: 0 });
          const setScores = await scorePages(scoredGenes, 'mean', unit);
          const controlScores = setScores === null || controlGenes.length === 0 ? null : await scorePages(controlGenes, 'mean', unit);
          if (setScores === null || (controlGenes.length > 0 && controlScores === null)) return stale();
          scoresOfPages = setScores.map((own, page) => {
            const scores = new Float32Array(own.length);
            for (let p = 0; p < scores.length; p++) {
              scores[p] = controlScores === null ? own[p] : own[p] - controlScores[page][p];
            }
            return scores;
          });
        } else {
          scoresOfPages = await scorePages(scoredGenes, method, () => null);
        }
        if (scoresOfPages === null || !isCurrent()) return stale();
        const pagesOut = [];
        for (let page = 0; page < pages.length; page++) {
          const { pageId, pageName, cellIndices } = pages[page];
          const scores = scoresOfPages[page];
          const statistics = await this._computeBasicStats(scores, signal);
          if (!isCurrent()) return stale();
          pagesOut.push({ pageId, pageName, scores, cellIndices, statistics, genesUsed: scoredGenes.length, method });
        }
        out.push({ name: set.name, genes: scoredGenes, controlGenes, constantGenes, pages: pagesOut });
      }

      memScope.end({ genes: union.length, pages: asked.length, sets: sets.length, method });
      return { sets: out, geneSample: sampleUse, values: valuesRecordOfRun };
    } catch (error) {
      if (!isCurrent()) return stale();
      memScope.end({ method, error: error.message });
      throw error;
    }
  }

  /**
   * Every gene's moments over all cells (`shared/gene-moments-cache.js`):
   * those a marker run already computed, and the rest read once, as one job
   * step, in the analysis workers.
   *
   * @param {string[]} genes
   * @param {{job?: Object|null, isCurrent: () => boolean, readCells?: number|null, values?: Object|null}} options -
   *   `readCells`: genes are read for the first open cells only (their moments are over those);
   *   `values`: the run's (`DataLayer.runValues`), the moments' values
   * @returns {Promise<Map<string, {mean: number, m2: number, nonZero: number, n: number}>|null>}
   */
  async _ensureGeneMoments(genes, { job = null, isCurrent, readCells = null, values = null }) {
    const cache = geneMomentsFor(this.dataLayer.getDatasetGeneration(), momentsMatrixOf(values === null ? null : values.record));
    const missing = cache.missing(genes);
    if (missing.length > 0) {
      job?.step('Reading every gene once for its mean');
      job?.items(0, missing.length, 'genes');
      const computeManager = await this._getComputeManager();
      const backend = computeManager.selectBackend(OperationType.COMPUTE_GENE_MOMENTS);
      const poolSize = backend === 'worker' ? computeManager.getStatus().worker.stats.poolSize : 1;
      const tuner = createRunTunerFor(this.dataLayer, poolSize, missing.length);
      const signal = job?.signal ?? null;
      // Computing in the workers, the genes go to them over a gene route.
      const route = backend === 'worker'
        ? await GeneRoute.open({ dataLayer: this.dataLayer, pool: computeManager.workerPool(), signal })
        : null;
      let done = 0;
      let completed;
      try {
        completed = await withCellScale(computeManager, { scale: runScale(values), backend, signal }, scaleId => runGeneStream({
          dataLayer: this.dataLayer,
          genes: missing,
          tuner,
          route,
          values,
          owner: job?.id ?? null,
          signal,
          isCurrent,
          dispatch: (task, onTiming) => computeManager.execute(
            OperationType.COMPUTE_GENE_MOMENTS,
            { ...taskGenes(task, taskTransform(values, scaleId)), readCells },
            { ...(task.worker === null ? { backend } : { backend, worker: task.worker }), transfer: true, signal, onTiming }
          ),
          onResult: (task, { moments }) => {
            task.genes.forEach((gene, k) => cache.set(gene, momentsAt(moments, k)));
            done += task.genes.length;
            job?.items(done, missing.length, 'genes');
          }
        }));
      } finally {
        if (route !== null) {
          void route.close().catch(error => console.warn('[GeneMoments] Closing the gene route failed:', error));
        }
      }
      if (!completed) return null;
    }
    return new Map(genes.map(gene => [gene, cache.get(gene)]));
  }

  /**
   * UCell scores (`operations/ucell.js`) of every set for the pages' cells, from
   * a pass over every gene: the cells are split into one contiguous range
   * per analysis worker; each worker keeps its range's set-gene values and
   * counts (`ucellContextBytesPerCell` a cell), and each task's genes reach
   * every worker as its range's entries. The genes go from the reader to the
   * workers over a gene route, split by range there (`data/gene-delivery.js`
   * `ranges`); only a gene this thread holds alone (a user-defined copy) is
   * split here.
   *
   * The workers' per-cell state is counted in the `analysis` share while it
   * is held, and takes at most half of what the run may hold (the other half
   * is its genes in flight): when every cell's state does not fit, the cells
   * are scored a part at a time, every gene read once a part.
   *
   * @returns {Promise<Array<{name: string, genes: string[], pages: Object[]}>|null>}
   */
  async _ucellScores({ sets, pages, maxRank, job, isCurrent, registerInvalidationCleanup, readTo = this.dataLayer.state.pointCount }) {
    const signal = job?.signal ?? null;
    const owner = job?.id ?? null;
    // The cells scored: those genes are read for (`genes`: the first
    // `readTo`), every open cell otherwise; the others' scores are NaN.
    const openCount = this.dataLayer.state.pointCount;
    const pointCount = Math.min(openCount, readTo);
    const allGenes = this.dataLayer.getAvailableVariables('gene_expression').map(gene => gene.key);
    const union = [...new Set(sets.flatMap(set => set.genes))];
    const slot = new Map(union.map((gene, index) => [gene, index]));
    const S = union.length;
    // Ends the run's reads at once when the request stops being current.
    const invalidated = new AbortController();
    registerInvalidationCleanup?.(() => cancel(invalidated, 'superseded', 'The analysis request is no longer current.'));
    const readSignal = signal === null ? invalidated.signal : AbortSignal.any([signal, invalidated.signal]);

    const release = await acquireUcellLease(signal);
    const pool = getWorkerPool();
    let maxW = 0;
    let route = null;
    let contextBytes = 0;
    const stopCounting = registerResidentHolder('analysis', {
      label: 'UCell contexts',
      bytes: () => contextBytes,
      trim: () => null,
    });
    try {
      await pool.init();
      const poolSize = pool.getStats().poolSize;
      // The cells a part scores: as many as half the run's budget holds the
      // workers' state of (every cell when it fits).
      const bytesPerCell = ucellContextBytesPerCell(S);
      const partCells = Math.max(1, Math.min(pointCount, Math.floor(analysisRunBudgetBytes() / 2 / bytesPerCell)));
      const parts = Math.ceil(pointCount / partCells);
      job?.setPlan(parts === 1
        ? `Reads all ${formatCountOf(allGenes.length, 'gene')} once`
        : `Reads all ${formatCountOf(allGenes.length, 'gene')} ${formatCountOf(parts, 'time')}, a part of the cells each time`);
      route = await GeneRoute.open({ dataLayer: this.dataLayer, pool, signal });
      const lostWorker = () => new Error('An analysis worker was restarted while UCell scores were computed; run the signature again.');
      const delivered = route === null ? [] : union.filter(gene => this.dataLayer.isGeneDeliverable(gene));
      const deliveredSet = new Set(delivered);
      const here = union.filter(gene => !deliveredSet.has(gene));
      const setCount = sets.length;
      const all = sets.map(() => fillUnread(new Float32Array(openCount), { cells: pointCount }));
      job?.items(0, allGenes.length * parts, 'genes');
      let done = 0;

      for (let start = 0; start < pointCount; start += partCells) {
        const end = Math.min(pointCount, start + partCells);
        const W = Math.min(poolSize, end - start);
        maxW = Math.max(maxW, W);
        // One range of the part's cells a worker; a worker past them has none.
        const bounds = Uint32Array.from({ length: poolSize + 1 }, (_, w) => start + Math.round((Math.min(w, W) * (end - start)) / W));

        // The set genes, each worker its range of them: delivered over the
        // route, and those only this thread holds read here a batch at a
        // time, each kept in the part's cells.
        job?.step(parts === 1 ? 'Reading the set genes' : `Reading the set genes (part ${Math.floor(start / partCells) + 1} of ${parts})`);
        const setDelivery = delivered.length === 0 ? null : { id: route.nextDeliveryId(), generations: route.generations() };
        if (setDelivery !== null) {
          await this.dataLayer.deliverGeneColumns(delivered, {
            route: route.id, id: setDelivery.id, split: bounds, generations: setDelivery.generations
          }, { signal: readSignal, owner });
        }
        let hereRanges = null;
        if (here.length > 0) {
          const hereEntries = [];
          const read = await visitGeneColumnsHere({
            dataLayer: this.dataLayer,
            genes: here,
            visit: (_gene, column) => { hereEntries.push(entriesInCells(column, start, end)); },
            // As stored, as every delivered gene is: the ranks are within each cell.
            values: null,
            owner,
            signal,
            isCurrent,
            registerInvalidationCleanup,
          });
          if (!read) return null;
          hereRanges = splitColumnsByCellRanges(hereEntries, bounds);
        }
        if (!isCurrent()) return null;

        job?.step('Ranking cells');
        contextBytes = (end - start) * bytesPerCell;
        const contexts = await Promise.all(Array.from({ length: W }, (_, w) => pool.executeOnWorker(w, 'UCELL_SET_CONTEXT', {
          cellCount: bounds[w + 1] - bounds[w],
          setGeneCount: S,
          geneCount: allGenes.length,
          sets: sets.map(set => set.genes.map(gene => slot.get(gene))),
          maxRank,
          ...(setDelivery === null ? {} : {
            slots: Uint32Array.from(delivered, gene => slot.get(gene)),
            delivery: { route: route.id, id: setDelivery.id, generation: setDelivery.generations[w] }
          }),
          inline: hereRanges === null ? null : { slots: Uint32Array.from(here, gene => slot.get(gene)), ranges: hereRanges[w] }
        }, { transfer: true, signal })));
        // Each worker holds its own range: one restarted cannot go on.
        if (contexts.some(result => result?.lost === true)) throw lostWorker();
        if (!isCurrent()) return null;

        // Every gene once: each task's genes reach every worker as its
        // range's entries, within what the workers' state leaves the run.
        const partContextBytes = contextBytes;
        const tuner = createRunTunerFor(this.dataLayer, W, allGenes.length, {
          budgetBytes: () => Math.max(0, analysisRunBudgetBytes() - partContextBytes)
        });
        const completed = await runGeneStream({
          dataLayer: this.dataLayer,
          genes: allGenes,
          tuner,
          route,
          split: route === null ? null : bounds,
          values: null,
          owner,
          signal,
          stop: invalidated.signal,
          isCurrent,
          dispatch: async (task, onTiming) => {
            const split = task.delivery === null ? splitColumnsByCellRanges(task.columns.map(column => entriesInCells(column, start, end)), bounds) : null;
            const added = await Promise.all(Array.from({ length: W }, (_, w) => pool.executeOnWorker(
              w,
              'UCELL_ADD_GENES',
              split === null
                ? { delivery: { route: task.delivery.route, id: task.delivery.id, generation: task.delivery.generations[w] } }
                : { ranges: split[w] },
              { transfer: true, signal, ...(w === 0 ? { onTiming } : {}) }
            )));
            if (added.some(result => result?.lost === true)) throw lostWorker();
            return added;
          },
          onResult: task => {
            done += task.genes.length;
            job?.items(done, allGenes.length * parts, 'genes');
          }
        });
        if (!completed) return null;

        const finished = await Promise.all(Array.from({ length: W }, (_, w) =>
          pool.executeOnWorker(w, 'UCELL_FINISH', {}, { signal })));
        contextBytes = 0;
        if (!isCurrent()) return null;
        for (let w = 0; w < W; w++) {
          const { scores } = finished[w];
          const from = bounds[w];
          for (let c = 0; c < bounds[w + 1] - from; c++) {
            for (let k = 0; k < setCount; k++) all[k][from + c] = scores[c * setCount + k];
          }
        }
      }
      return sets.map((set, k) => ({
        name: set.name,
        genes: set.genes,
        pages: pages.map(({ pageId, pageName, cellIndices }) => {
          const scores = new Float32Array(cellIndices.length);
          for (let p = 0; p < cellIndices.length; p++) scores[p] = all[k][cellIndices[p]];
          return { pageId, pageName, scores, cellIndices, genesUsed: set.genes.length, method: 'ucell' };
        })
      }));
    } finally {
      if (route !== null) {
        void route.close().catch(error => console.warn('[Signature] Closing the gene route failed:', error));
      }
      // A run that stopped before UCELL_FINISH (canceled, superseded or
      // failed) leaves each worker its part's state (`ucellContextBytesPerCell`
      // a cell): released here, ahead of the next run's context.
      for (let w = 0; w < maxW; w++) {
        void pool.executeOnWorker(w, 'UCELL_CLEAR', {}, {})
          .catch(error => console.warn('[Signature] Releasing a UCell context failed:', error));
      }
      contextBytes = 0;
      stopCounting();
      release();
    }
  }

  /**
   * Exact basic statistics of signature scores: Welford mean and population
   * standard deviation, minimum, maximum and median of the finite scores.
   *
   * The pass over the scores hands the event loop back between slices, and
   * the median of a large page is selected by an analysis worker from a
   * transferred copy of the finite scores — the same `selectSorted` either way.
   *
   * @param {ArrayLike<number>} values
   * @param {AbortSignal|null} [signal] - Cancels the worker selection
   */
  async _computeBasicStats(values, signal = null) {
    if (!values || !Number.isSafeInteger(values.length) || values.length < 0) {
      throw new TypeError('Signature statistics require an array-like value collection');
    }
    let count = 0;
    let meanVal = 0;
    let m2 = 0;
    let min = Infinity;
    let max = -Infinity;

    // The finite values at their own width: a Float32 score array is copied
    // as Float32 (half the bytes, and the order statistics read its bits
    // directly).
    const finiteValues = values instanceof Float32Array
      ? new Float32Array(values.length)
      : new Float64Array(values.length);
    const yieldIfSliceSpent = createSlicedYield();

    for (let i = 0; i < values.length; i++) {
      if ((i & 0xfffff) === 0xfffff) {
        const pending = yieldIfSliceSpent();
        if (pending !== undefined) await pending;
      }
      const x = values[i];
      if (!Number.isFinite(x)) continue;

      count++;

      // Welford online mean/variance
      const delta = x - meanVal;
      meanVal += delta / count;
      const delta2 = x - meanVal;
      m2 += delta * delta2;

      if (x < min) min = x;
      if (x > max) max = x;

      finiteValues[count - 1] = x;
    }

    if (count === 0) {
      return { count: 0, mean: NaN, median: NaN, min: NaN, max: NaN, std: NaN };
    }

    const variance = m2 / count;
    if (variance < 0) {
      throw new RangeError('Signature variance cannot be negative');
    }
    const stdVal = Math.sqrt(variance);

    // The median is two positions of the ascending order.
    const mid = Math.floor(count / 2);
    const positions = [mid > 0 ? mid - 1 : 0, mid];
    const finite = finiteValues.subarray(0, count);
    let lowerMid;
    let upperMid;
    if (count >= ORDER_STATISTICS_WORKER_MIN) {
      const computeManager = await this._getComputeManager();
      ({ selected: [lowerMid, upperMid] } = await computeManager.execute(
        OperationType.COMPUTE_ORDER_STATISTICS,
        { values: finite, positions },
        { transfer: true, signal }
      ));
    } else {
      [lowerMid, upperMid] = selectSorted(finite, positions);
    }
    const medianVal = count % 2 === 0
      ? (lowerMid + upperMid) / 2
      : upperMid;

    return {
      count,
      mean: meanVal,
      median: medianVal,
      min,
      max,
      std: stdVal
    };
  }

}

/**
 * Create a multi-variable analysis instance
 */
export function createMultiVariableAnalysis(dataLayer) {
  return new MultiVariableAnalysis(dataLayer);
}

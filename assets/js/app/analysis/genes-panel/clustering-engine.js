/**
 * Clustering Engine
 *
 * Hierarchical clustering of the Genes panel heatmap matrix: its genes (rows)
 * and its groups (columns), by correlation, Euclidean or cosine distance with
 * average, complete or single linkage. The groups take a hierarchy given
 * them instead (`colTree`: their field's dendrogram, cut to them,
 * `shared/dendrogram-order.js`), when there is one: its order, and its tree
 * drawn as theirs.
 *
 * The work runs in the analysis workers (numerics/hierarchy.js):
 * the condensed distance matrix is computed in disjoint blocks of rows, one
 * per worker, and the merges are found in one worker from those blocks, which
 * are moved between threads, never copied. Each worker reads the matrix as
 * given and makes its items itself (`clusteringItems`: the columns as rows,
 * means of sums and counts, every value checked finite), so this thread
 * makes no pass over the matrix: it checks its shape, hands each worker a
 * copy (the matrix stays its owner's), routes the blocks and builds the
 * dendrogram nodes from the merge table. Rows and columns are clustered at
 * the same time.
 *
 * The clustering is scipy's linkage, its leaves in scipy's order, in double
 * precision (numerics/hierarchy.js: the tree scipy makes, ties included, and
 * a correlation as pandas computes it). Its memory is the condensed
 * matrix, 8 bytes per item pair (`clusteringWorkingSetBytes`); clustering an
 * axis whose matrix does not fit the analysis memory budget is refused with
 * that reason, before anything is allocated (never silently left
 * unclustered).
 *
 * @module genes-panel/clustering-engine
 */

import { formatBytes, formatCountOf } from '../../../utils/format-units.js';
import {
  reorderRows,
  reorderCols
} from '../shared/matrix-utils.js';
import { getComputeManager } from '../operations/compute-manager.js';
import { OperationType } from '../operations/operations.js';
import { clusteringWorkingSetBytes, condensedRowRanges, dendrogramNodes } from '../../../numerics/hierarchy.js';
import { analysisWorkerCount } from '../shared/performance-config.js';
import { throwIfAborted } from '../../../utils/abort.js';
import { DEFAULTS, ANALYSIS_PHASES } from './constants.js';
import { ContractError } from '../../../utils/errors.js';

/** @typedef {import('./constants.js').ExpressionMatrix} ExpressionMatrix */
/** @typedef {import('./constants.js').ClusteringResult} ClusteringResult */

/**
 * Why clustering an axis was refused, in the words a user reads.
 *
 * @param {'rows'|'columns'} axis
 * @param {number} count
 * @param {number} requiredBytes
 * @param {number} budgetBytes
 * @returns {string}
 */
function clusteringRefusal(axis, count, requiredBytes, budgetBytes) {
  const [item, items] = axis === 'rows' ? ['gene', 'genes'] : ['group', 'groups'];
  return (
    `Clustering ${formatCountOf(count, item, items)} needs about ` +
    `${formatBytes(requiredBytes)} of memory, more than the ` +
    `${formatBytes(budgetBytes)} this device gives an analysis. Show fewer ` +
    `${items}, or turn clustering of ${items} off.`
  );
}

/**
 * A hierarchy given an axis of `count` items, checked: its order a
 * permutation of them, its merges as many as join them; no tree for one
 * item (nothing joins).
 *
 * @param {{order: Int32Array, left: Int32Array, right: Int32Array, height: Float64Array}} tree
 * @param {number} count
 * @returns {{order: number[], dendrogram: Object|null}}
 */
function givenTree({ order, left, right, height }, count) {
  const merges = Math.max(0, count - 1);
  if (
    !(order instanceof Int32Array) || order.length !== count || new Set(order).size !== count ||
    order.some(index => index < 0 || index >= count) ||
    !(left instanceof Int32Array) || left.length !== merges ||
    !(right instanceof Int32Array) || right.length !== merges ||
    !(height instanceof Float64Array) || height.length !== merges
  ) {
    throw new ContractError('clustering-column-tree', '[ClusteringEngine] colTree must order every column once and join them all');
  }
  return { order: Array.from(order), dendrogram: count < 2 ? null : dendrogramNodes(left, right, height, count) };
}

// =============================================================================
// CLUSTERING ENGINE
// =============================================================================

/**
 * Clustering Engine
 *
 * Performs hierarchical clustering on expression matrices.
 *
 * @example
 * const engine = new ClusteringEngine();
 * const result = await engine.clusterMatrix({
 *   matrix: expressionMatrix,
 *   clusterGenes: true,
 *   clusterGroups: true,
 *   distance: 'correlation',
 *   linkage: 'average'
 * });
 */
export class ClusteringEngine {
  /**
   * Create a ClusteringEngine
   *
   * @param {Object} [options]
   * @param {Object} [options.config] - Configuration overrides
   */
  constructor(options = {}) {
    const { config = {} } = options;

    /** @type {Object} Configuration */
    this._config = {
      distance: config.distance ?? DEFAULTS.distance,
      linkage: config.linkage ?? DEFAULTS.linkage,
      clusterGenes: config.clusterGenes ?? DEFAULTS.clusterGenes,
      clusterGroups: config.clusterGroups ?? DEFAULTS.clusterGroups
    };
  }

  /**
   * Cluster an expression matrix
   *
   * @param {Object} options
   * @param {ExpressionMatrix} options.matrix - Expression matrix to cluster; with
   *   `matrix.counts` (a typed array, one count per value) its entries are the means
   *   `values / counts`, 0 where the count is 0, which the workers compute
   * @param {boolean} [options.clusterGenes=true] - Whether to cluster the genes (the matrix's rows)
   * @param {boolean} [options.clusterGroups=true] - Whether to cluster the groups (the matrix's columns)
   * @param {'correlation'|'euclidean'|'cosine'} [options.distance='correlation'] - Distance metric
   * @param {'average'|'complete'|'single'} [options.linkage='average'] - Linkage method
   * @param {{order: Int32Array, left: Int32Array, right: Int32Array, height: Float64Array}|null} [options.colTree] - The
   *   columns' hierarchy, given (`shared/dendrogram-order.js` `DendrogramOrder`): when columns are clustered, their
   *   order and tree are it, and they are not clustered here
   * @param {number} options.memoryBudgetBytes - The analysis memory budget;
   *   clustering an axis whose working set exceeds it is refused
   * @param {Function} [options.onProgress] - Progress callback
   * @returns {Promise<ClusteringResult>} Clustering result with reordered indices
   */
  async clusterMatrix(options) {
    const {
      matrix,
      clusterGenes = this._config.clusterGenes,
      clusterGroups = this._config.clusterGroups,
      distance = this._config.distance,
      linkage = this._config.linkage,
      colTree = null,
      memoryBudgetBytes,
      onProgress,
      signal
    } = options;
    if (!Number.isSafeInteger(memoryBudgetBytes) || memoryBudgetBytes <= 0) {
      throw new ContractError('clustering-memory-budget', '[ClusteringEngine] memoryBudgetBytes must be a positive integer');
    }

    if (!matrix || (!Array.isArray(matrix.values) && !ArrayBuffer.isView(matrix.values))) {
      throw new ContractError('clustering-matrix', '[ClusteringEngine] matrix with numeric values is required');
    }

    const { values, nRows, nCols, counts = null } = matrix;
    if (!Number.isSafeInteger(nRows) || nRows < 1 || !Number.isSafeInteger(nCols) || nCols < 1) {
      throw Object.assign(new RangeError('[ClusteringEngine] matrix dimensions must be positive integers'), { code: 'clustering-dimensions' });
    }
    if (values.length !== nRows * nCols) {
      throw Object.assign(new RangeError('[ClusteringEngine] matrix value count must equal nRows × nCols'), { code: 'clustering-value-count' });
    }
    if (counts !== null && (!ArrayBuffer.isView(counts) || counts instanceof DataView || counts.length !== values.length)) {
      throw new ContractError('clustering-counts', '[ClusteringEngine] matrix counts must be a typed array of one count per value');
    }
    if (typeof clusterGenes !== 'boolean' || typeof clusterGroups !== 'boolean') {
      throw new ContractError('clustering-axis-flags', '[ClusteringEngine] clusterGenes and clusterGroups must be booleans');
    }
    if (!['correlation', 'euclidean', 'cosine'].includes(distance)) {
      throw Object.assign(new RangeError(`[ClusteringEngine] unknown distance metric: ${String(distance)}`), { code: 'clustering-metric' });
    }
    if (!['average', 'complete', 'single'].includes(linkage)) {
      throw Object.assign(new RangeError(`[ClusteringEngine] unknown linkage method: ${String(linkage)}`), { code: 'clustering-linkage' });
    }
    if (onProgress !== undefined && typeof onProgress !== 'function') {
      throw new ContractError('clustering-progress-callback', '[ClusteringEngine] onProgress must be a function');
    }
    // Clustering is O(n²) in memory. A requested axis whose working set does
    // not fit the analysis memory budget is refused before anything is
    // allocated, with the reason; it is never returned unclustered.
    const admit = (requested, axis, count) => {
      if (!requested || count <= 1) return false;
      const requiredBytes = clusteringWorkingSetBytes(count);
      if (requiredBytes > memoryBudgetBytes) {
        throw Object.assign(new RangeError(clusteringRefusal(axis, count, requiredBytes, memoryBudgetBytes)), { code: 'clustering-too-large' });
      }
      return true;
    };
    const givenCols = clusterGroups && colTree !== null ? givenTree(colTree, nCols) : null;
    const doClusterRows = admit(clusterGenes, 'rows', nRows);
    const doClusterCols = givenCols === null && admit(clusterGroups, 'columns', nCols);
    const identity = count => Array.from({ length: count }, (_, i) => i);

    if (!doClusterRows && !doClusterCols) {
      return {
        rowOrder: identity(nRows),
        colOrder: givenCols?.order ?? identity(nCols),
        rowDendrogram: null,
        colDendrogram: givenCols?.dendrogram ?? null,
        distance,
        linkage
      };
    }

    throwIfAborted(signal);
    if (onProgress) {
      onProgress({
        phase: ANALYSIS_PHASES.CLUSTERING,
        progress: 10,
        message: doClusterRows ? 'Clustering genes…' : 'Clustering groups…'
      });
    }
    const computeManager = getComputeManager();
    await computeManager.init();
    const given = { values: ArrayBuffer.isView(values) ? values : Float64Array.from(values), counts, nRows, nCols };
    const [rows, cols] = await Promise.all([
      doClusterRows ? this._clusterAxis(computeManager, given, 'rows', distance, linkage, signal) : null,
      doClusterCols ? this._clusterAxis(computeManager, given, 'columns', distance, linkage, signal) : null
    ]);
    throwIfAborted(signal);

    if (onProgress) {
      onProgress({
        phase: ANALYSIS_PHASES.CLUSTERING,
        progress: 100,
        message: 'Clustering complete'
      });
    }

    const columns = givenCols ?? cols;
    return {
      rowOrder: rows ? rows.order : identity(nRows),
      colOrder: columns ? columns.order : identity(nCols),
      rowDendrogram: rows ? rows.dendrogram : null,
      colDendrogram: columns ? columns.dendrogram : null,
      distance,
      linkage
    };
  }

  /**
   * Cluster the rows or the columns of a row-major matrix in the analysis
   * workers: distance blocks on every worker, then the merges in one.
   *
   * @param {import('../operations/compute-manager.js').ComputeManager} computeManager
   * @param {{values: Float32Array|Float64Array, counts: ArrayLike<number>|null, nRows: number, nCols: number}} matrix
   * @param {'rows'|'columns'} itemsAre - The axis clustered, of at least 2 items
   * @param {string} metric
   * @param {string} linkage
   * @param {AbortSignal|undefined} signal
   * @returns {Promise<{order: number[], dendrogram: Object}>}
   * @private
   */
  async _clusterAxis(computeManager, { values, counts, nRows, nCols }, itemsAre, metric, linkage, signal) {
    const nItems = itemsAre === 'rows' ? nRows : nCols;
    const ranges = condensedRowRanges(nItems, analysisWorkerCount());
    const execution = { signal: signal ?? null };
    const blocks = await Promise.all(ranges.map(([rowFrom, rowTo]) => computeManager.execute(
      OperationType.COMPUTE_PAIRWISE_DISTANCES,
      { values, counts, nRows, nCols, itemsAre, metric, rowFrom, rowTo },
      // Every block reads the same matrix, its owner's: each worker gets a copy.
      { ...execution, transfer: false }
    )));
    const merges = await computeManager.execute(
      OperationType.COMPUTE_AGGLOMERATION,
      { blocks: blocks.map(block => block.distances), ranges, nItems, linkage },
      execution
    );
    const { left, right, height, order } = merges;
    if (
      !(left instanceof Int32Array) || left.length !== nItems - 1 ||
      !(right instanceof Int32Array) || right.length !== nItems - 1 ||
      !(height instanceof Float64Array) || height.length !== nItems - 1 ||
      !(order instanceof Int32Array) || order.length !== nItems
    ) {
      throw Object.assign(new Error('[ClusteringEngine] agglomeration returned a malformed merge table'), { code: 'clustering-merge-table' });
    }
    return {
      order: Array.from(order),
      dendrogram: dendrogramNodes(left, right, height, nItems)
    };
  }

  /**
   * Apply clustering result to reorder a matrix
   *
   * @param {ExpressionMatrix} matrix - Matrix to reorder
   * @param {ClusteringResult} clustering - Clustering result
   * @returns {ExpressionMatrix} Reordered matrix
   */
  applyOrdering(matrix, clustering) {
    const { rowOrder, colOrder } = clustering;
    const requirePermutation = (order, size, name) => {
      if (
        !Array.isArray(order) ||
        order.length !== size ||
        new Set(order).size !== size ||
        order.some(index => !Number.isSafeInteger(index) || index < 0 || index >= size)
      ) {
        throw new ContractError('clustering-permutation', `[ClusteringEngine] ${name} must be an exact permutation`);
      }
    };
    requirePermutation(rowOrder, matrix.nRows, 'rowOrder');
    requirePermutation(colOrder, matrix.nCols, 'colOrder');

    // Reorder values
    let reorderedValues = reorderRows(matrix.values, matrix.nRows, matrix.nCols, rowOrder);
    let reorderedRaw = matrix.rawValues;
    if (reorderedRaw !== undefined && reorderedRaw !== null) {
      reorderedRaw = reorderRows(reorderedRaw, matrix.nRows, matrix.nCols, rowOrder);
    }

    reorderedValues = reorderCols(reorderedValues, matrix.nRows, matrix.nCols, colOrder);
    if (reorderedRaw !== undefined && reorderedRaw !== null) {
      reorderedRaw = reorderCols(reorderedRaw, matrix.nRows, matrix.nCols, colOrder);
    }

    // Reorder metadata
    const reorderedGenes = rowOrder.map(i => matrix.genes[i]);
    const reorderedGroupIds = colOrder.map(i => matrix.groupIds[i]);
    const reorderedGroupNames = colOrder.map(i => matrix.groupNames[i]);
    const reorderedGroupColors = colOrder.map(i => matrix.groupColors[i]);

    return {
      ...matrix,
      genes: reorderedGenes,
      groupIds: reorderedGroupIds,
      groupNames: reorderedGroupNames,
      groupColors: reorderedGroupColors,
      values: reorderedValues,
      rawValues: reorderedRaw
    };
  }
}

/**
 * Marker Discovery Engine
 *
 * Tests every gene for every tested group of a categorical field against its
 * reference (the rest, or one group), streaming each gene once to the
 * analysis workers (`operations/gene-statistics.js` `groupMarkers`), and keeps
 * the full statistics: every gene's p-value, adjusted p-value, score, fold
 * change, mean and non-zero fractions for every group. Filters, ranking and
 * the number of markers shown are applied afterwards to those arrays
 * (`marker-selection.js`), never by testing again.
 *
 * The genes go from the dataset's reader worker straight to the workers over
 * the run's gene route (`analysis/data/gene-route.js`): this thread sends which genes
 * each task computes and takes in the task's statistics, packed, and never
 * the genes' values.
 *
 * The run sizes itself (`shared/run-tuner.js`): how many genes a task takes,
 * how far ahead genes are read, how many tasks are in flight and how much
 * memory it holds all come from the device and what the run measures.
 *
 * Multiple testing is corrected per group over the genes tested for it
 * (Benjamini-Hochberg or Bonferroni); an untested gene is not in the family.
 *
 * @module genes-panel/marker-discovery-engine
 */

import { GeneRoute } from '../data/gene-route.js';
import { getWorkerPool } from '../../worker-pool/worker-pool.js';
import { createSlicedYield } from '../shared/concurrency-utils.js';
import { ANALYSIS_PHASES } from './constants.js';
import { codesWithin } from '../shared/run-cells.js';
import { correctMarkerLanes, createMarkerLanes, ingestMarkerBatch } from './marker-lanes.js';
import { createRunTunerFor, runGeneStream, taskGenes } from '../shared/gene-stream-runner.js';
import { runScale, taskTransform } from '../operations/task-values.js';
import { isCategoricalCodes } from '../../../data/categorical-storage-contract.js';
import { P_CONVENTIONS, TEST_METHODS } from '../operations/gene-statistics.js';
import { runRefusal } from '../shared/run-refusals.js';
import { SCANPY_CORRECTIONS } from '../shared/scanpy-names.js';
import { formatCount, formatCountOf } from '../../../utils/format-units.js';
import { abortReason, onAbort, throwIfAborted } from '../../../utils/abort.js';

// =============================================================================
// INTERNAL HELPERS
// =============================================================================

/**
 * Marker workers retain one module-global categorical context. A discovery run
 * therefore owns every worker from context broadcast until its final marker
 * task settles. The queue is module-scoped so separate engine instances cannot
 * overwrite each other's context.
 */
let markerContextLeaseActive = false;
const markerContextLeaseWaiters = [];

/**
 * @param {AbortSignal|undefined} signal
 * @returns {Promise<() => void>}
 */
async function acquireMarkerContextLease(signal) {
  throwIfAborted(signal);

  const createRelease = () => {
    let released = false;
    return () => {
      if (released) {
        throw new Error('Marker worker context lease was released more than once');
      }
      released = true;

      while (markerContextLeaseWaiters.length > 0) {
        const waiter = markerContextLeaseWaiters.shift();
        waiter.removeAbortListener();
        if (waiter.signal?.aborted) {
          waiter.reject(abortReason(waiter.signal));
          continue;
        }
        waiter.resolve(createRelease());
        return;
      }
      markerContextLeaseActive = false;
    };
  };

  let release;
  if (!markerContextLeaseActive) {
    markerContextLeaseActive = true;
    release = createRelease();
  } else {
    release = await new Promise((resolve, reject) => {
      const waiter = {
        signal,
        resolve,
        reject,
        removeAbortListener: () => {}
      };
      // Queued first: a signal stopped already takes it out again at once.
      markerContextLeaseWaiters.push(waiter);
      waiter.removeAbortListener = onAbort(signal, () => {
        const index = markerContextLeaseWaiters.indexOf(waiter);
        if (index >= 0) {
          markerContextLeaseWaiters.splice(index, 1);
        }
        reject(abortReason(signal));
      });
    });
  }

  if (signal?.aborted) {
    release();
    throw abortReason(signal);
  }
  return release;
}

/**
 * The id of a marker run's cell factors in the workers (its values
 * normalized, `operations/task-values.js`): one marker run holds the workers at
 * a time (the context lease).
 */
const MARKER_SCALE_ID = 'markers-normalize';

/**
 * What one analysis worker holds for a marker run's groups: the codes sent
 * (while the group index is built from them), each cell's group index, and
 * the kernel's per-group tables (`createGroupingContext`: sizes, flags, and
 * 64 rows of per-group counts to start).
 *
 * @param {Uint8Array|Uint16Array|Uint32Array} codes
 * @param {number} groupCount
 * @returns {number}
 */
function markerContextBytes(codes, groupCount) {
  const indexBytes = groupCount <= 0x7fff ? 2 : 4;
  return codes.length * (codes.BYTES_PER_ELEMENT + indexBytes) + groupCount * (4 + 1 + 64 * 4);
}

// =============================================================================
// MARKER DISCOVERY ENGINE
// =============================================================================

export class MarkerDiscoveryEngine {
  /**
   * @param {Object} options
   * @param {Object} options.dataLayer - DataLayer instance for gene loading
   */
  constructor(options) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('[MarkerDiscoveryEngine] options must be an object');
    }
    const { dataLayer } = options;
    if (dataLayer === null || typeof dataLayer !== 'object') {
      throw new TypeError('[MarkerDiscoveryEngine] dataLayer must be an object');
    }
    this.dataLayer = dataLayer;
  }

  /**
   * Test genes for every tested group of a grouping.
   *
   * @param {Object} options
   * @param {Object} options.grouping - What the workers group cells by
   * @param {Uint8Array|Uint16Array|Uint32Array} options.grouping.codes - The
   *   field's codes, at its own width
   * @param {Int32Array} options.grouping.codeToGroupIndex - Each code's group
   *   index, -1 for a code in no group (left out of the rest too)
   * @param {number} options.grouping.groupCount
   * @param {Uint8Array} options.grouping.tested - One flag per group
   * @param {number} options.grouping.reference - -1 (the rest) or a group index
   * @param {Uint8Array|null} options.grouping.scope - 1 for a cell in scope,
   *   or null for every cell
   * @param {string[]} options.genes - The genes to test
   * @param {'wilcox'|'ttest'|'ttest_overestim_var'} options.method
   * @param {'exact'|'normal'|'normal_tie'} options.pConvention
   * @param {'bh'|'bonferroni'} options.correction
   * @param {{mode: 'stored'|'log1p', base: number|null}} options.foldChange
   * @param {number} options.minCellsPerSide - A group is tested for a gene
   *   when it and its reference each hold this many measured cells
   * @param {import('../../jobs/cancellable-job.js').CancellableJob|null} [options.job] - The
   *   run's job: it shows the run's progress, takes its time reading whole
   *   genes, and its id is the owner of every read the run makes
   * @param {AbortSignal} [options.signal]
   * @param {string} [options.matrix='mapped'] - The expression matrix the
   *   genes are read from (`DataLayer.readGeneColumn`)
   * @param {import('../operations/task-values.js').RunValues|null} [options.values] -
   *   The run's values (`DataLayer.runValues`, a test's transform):
   *   genes read here come in them, and delivered genes are put in them by
   *   the workers (normalized by the cells' factors, which each worker
   *   holds for the run); null: as stored; the matrix's now when omitted
   * @returns {Promise<Object>} The full statistics (`MarkerStatistics` without groups)
   */
  async discoverMarkers(options) {
    const startTime = performance.now();
    if (typeof this.dataLayer.readGeneColumn !== 'function') {
      throw new TypeError('[MarkerDiscoveryEngine] dataLayer must implement readGeneColumn');
    }
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('[MarkerDiscoveryEngine] discovery options must be an object');
    }
    const {
      grouping,
      genes,
      method,
      pConvention,
      correction,
      foldChange,
      minCellsPerSide,
      job = null,
      signal,
      matrix = 'mapped',
      values: asked = undefined,
    } = options;

    if (!TEST_METHODS.includes(method)) {
      throw new RangeError(`[MarkerDiscoveryEngine] method must be one of ${TEST_METHODS.join(', ')}`);
    }
    if (!P_CONVENTIONS.includes(pConvention)) {
      throw new RangeError(`[MarkerDiscoveryEngine] pConvention must be one of ${P_CONVENTIONS.join(', ')}`);
    }
    if (typeof correction !== 'string' || !Object.hasOwn(SCANPY_CORRECTIONS, correction)) {
      throw new RangeError(`[MarkerDiscoveryEngine] correction must be one of ${Object.keys(SCANPY_CORRECTIONS).join(', ')}`);
    }
    if (foldChange === null || typeof foldChange !== 'object' || !['stored', 'log1p'].includes(foldChange.mode)) {
      throw new TypeError('[MarkerDiscoveryEngine] foldChange must name a mode, stored or log1p');
    }
    if (!Number.isSafeInteger(minCellsPerSide) || minCellsPerSide < 2) {
      throw new RangeError('[MarkerDiscoveryEngine] minCellsPerSide must be an integer of at least 2');
    }
    if (!Array.isArray(genes) || genes.length === 0 || new Set(genes).size !== genes.length) {
      throw new TypeError('[MarkerDiscoveryEngine] genes must be distinct gene keys');
    }
    const pointCount = this.dataLayer.state?.pointCount;
    const { codes, codeToGroupIndex, groupCount, tested, reference, scope } = grouping ?? {};
    if (!isCategoricalCodes(codes) || codes.length !== pointCount) {
      throw new TypeError('[MarkerDiscoveryEngine] grouping codes must cover every cell');
    }
    if (!(codeToGroupIndex instanceof Int32Array) || !Number.isSafeInteger(groupCount) || groupCount < 1) {
      throw new TypeError('[MarkerDiscoveryEngine] grouping needs codeToGroupIndex and groupCount');
    }
    if (!(tested instanceof Uint8Array) || tested.length !== groupCount) {
      throw new TypeError('[MarkerDiscoveryEngine] grouping needs one tested flag per group');
    }
    if (scope !== null && (!(scope instanceof Uint8Array) || scope.length !== pointCount)) {
      throw new TypeError('[MarkerDiscoveryEngine] grouping scope must be one byte per cell or null');
    }
    const values = asked === undefined ? await this.dataLayer.runValues(matrix, { signal: signal ?? null, job, test: true }) : asked;
    const scale = runScale(values);
    if (scale !== null && scale.length !== pointCount) {
      throw new TypeError('[MarkerDiscoveryEngine] the cells\' factors must be one Float32 a cell');
    }
    throwIfAborted(signal);

    const geneCount = genes.length;
    const releaseMarkerContext = await acquireMarkerContextLease(signal);
    const pool = getWorkerPool();
    try {
      await pool.init();
      throwIfAborted(signal);
      if (!pool.isReady()) throw new Error('Marker discovery requires Web Workers');
      const { poolSize } = pool.getStats();

      // Cells out of scope are in no group: the codes the workers keep map
      // them to the missing code, so one per-cell array crosses.
      const workerCodes = codesWithin(codes, scope);
      await pool.broadcast(
        'MARKERS_SET_CONTEXT',
        () => ({
          codes: workerCodes.slice(),
          codeToGroupIndex: codeToGroupIndex.slice(),
          groupCount,
          tested: tested.slice(),
          reference
        }),
        // A worker replaced after a canceled task gets the context again.
        // Each worker holds the codes while it builds each cell's group
        // index from them (two bytes a cell, four past 32,767 groups) and its
        // tables (`operations/marker-tests.js` `markerContextOf`):
        // counted as held, not the codes alone.
        { signal: signal ?? null, retainAs: 'markers', heldBytes: markerContextBytes(workerCodes, groupCount) }
      );
      throwIfAborted(signal);
      // Normalized values: each worker holds the cells' factors for the run
      // and normalizes every gene delivered to it before testing it.
      if (scale !== null) {
        await pool.broadcast(
          'SET_CELL_SCALE',
          () => ({ scaleId: MARKER_SCALE_ID, scale: scale.slice() }),
          { signal: signal ?? null, retainAs: MARKER_SCALE_ID, heldBytes: scale.byteLength }
        );
        throwIfAborted(signal);
      }

      const lanes = createMarkerLanes(tested, geneCount);

      const tuner = createRunTunerFor(this.dataLayer, poolSize, geneCount);
      const route = await GeneRoute.open({ dataLayer: this.dataLayer, pool, signal: signal ?? null });
      try {
        throwIfAborted(signal);
        job?.step(ANALYSIS_PHASES.DISCOVERY);
        job?.items(0, geneCount, 'genes');
        let completed = 0;
        const payloadBase = { method, minCells: minCellsPerSide, pConvention, foldChange };
        const transform = taskTransform(values, scale === null ? null : MARKER_SCALE_ID);
        await runGeneStream({
          dataLayer: this.dataLayer,
          genes,
          tuner,
          route,
          matrix,
          values,
          job,
          signal: signal ?? null,
          dispatch: (task, onTiming) => {
            const payload = { ...payloadBase, ...taskGenes(task, transform) };
            const execution = { transfer: true, signal: signal ?? null, onTiming };
            return task.worker === null
              ? pool.execute('MARKERS_COMPUTE_GENES', payload, execution)
              : pool.executeOnWorker(task.worker, 'MARKERS_COMPUTE_GENES', payload, execution);
          },
          onResult: (task, packed) => {
            ingestMarkerBatch(task, groupCount, tested, packed, lanes);
            completed += task.indices.length;
            job?.items(completed, geneCount, 'genes');
          }
        });
      } finally {
        // Queued on each worker behind the run's tasks.
        if (route !== null) {
          void route.close().catch(error => console.warn('[MarkerDiscovery] Closing the gene route failed:', error));
        }
      }
      throwIfAborted(signal);

      job?.step(ANALYSIS_PHASES.CORRECTION);
      const yieldIfSliceSpent = createSlicedYield();
      const { adjustedPValuesByGroup, genesTestedByGroup } = await correctMarkerLanes(lanes.pValuesByGroup, tested, correction, async () => {
        await yieldIfSliceSpent();
        throwIfAborted(signal);
      });
      if (genesTestedByGroup.every(count => count === 0)) throw runRefusal('analysis-no-gene-tested');

      return {
        genes: [...genes],
        method,
        pConvention,
        correction,
        foldChange: { mode: foldChange.mode, base: foldChange.base ?? null },
        minCellsPerSide,
        computedAt: Date.now(),
        computeDuration: performance.now() - startTime,
        ...lanes,
        adjustedPValuesByGroup,
        genesTestedByGroup,
        tuning: tuner.snapshot()
      };
    } finally {
      // The workers' copy of the groups (one entry a cell) goes with the
      // run, however it ended, and the pool stops replaying it to replaced
      // workers. Queued behind the run's tasks on each worker, and ahead of
      // the next run's context, which waits for the lease.
      if (pool.isReady()) {
        void pool.broadcast('MARKERS_CLEAR_CONTEXT', () => ({}), { releases: 'markers' })
          .catch(error => console.warn('[MarkerDiscovery] Releasing the worker groups failed:', error));
        if (scale !== null) {
          void pool.broadcast('CLEAR_CELL_SCALE', () => ({ scaleId: MARKER_SCALE_ID }), { releases: MARKER_SCALE_ID })
            .catch(error => console.warn('[MarkerDiscovery] Releasing the cells\' factors failed:', error));
        }
      }
      releaseMarkerContext();
    }
  }
}

/**
 * Bytes a marker run's result holds per tested group and gene: a Float64
 * p-value and adjusted p-value, and Float32 score, log fold change, mean,
 * two fractions and AUROC.
 */
export const MARKER_RESULT_BYTES_PER_GROUP_GENE = 2 * 8 + 6 * 4;

/** The run's plan, as its job states it. */
export function describeMarkerRun({ geneCount, testedCount, groupCount }) {
  return `${formatCountOf(geneCount, 'gene')} · ${formatCount(testedCount)} of ${formatCountOf(groupCount, 'group')} tested`;
}

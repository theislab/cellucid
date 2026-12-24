/**
 * Unified Compute Manager for Analysis Module
 *
 * Chooses one declared, available backend before an operation starts. Worker
 * and CPU execution share operation-handlers.js, so changing the selected
 * backend does not change the scientific contract. An execution error is
 * returned unchanged to the caller.
 *
 * Every operation takes a `signal`: aborting it rejects the operation with
 * an `AbortError` at once and stops its work (`worker-pool.js`); it is not
 * a failure and never retires the pool.
 *
 * A terminal worker pool (a worker that crashed or cannot be reached) fails the
 * operations it owned and is then retired: `getStatus()` keeps reporting the
 * failure, and the next `init()` or `execute()` discovers a fresh pool rather
 * than rejecting every later worker operation until the page reloads.
 */

import {
  CPU_CAPABLE_OPERATIONS,
  WORKER_CAPABLE_OPERATIONS,
  isValidOperation
} from './operations.js';
import { executeOperation } from './operation-handlers.js';
import { transformedTask } from './task-values.js';
import { debug } from '../shared/debug-utils.js';
// A canceled operation never starts.
import { requireSignalOrNull, throwIfAborted } from '../../../utils/abort.js';
import { requireClonedRecord, requireKeys } from '../../../utils/exact-record.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { loadAppCode } from '../../app-code.js';
import { ContractError } from '../../../utils/errors.js';

let workerPoolModule = null;
let computeManagerInstance = null;

const BACKENDS = new Set(['worker', 'cpu']);
const EXECUTION_OPTIONS = new Set(['backend', 'signal', 'transfer', 'onTiming', 'worker']);
const BROADCAST_OPTIONS = new Set([...EXECUTION_OPTIONS, 'retainAs', 'releases', 'heldBytes']);

function now() {
  if (
    globalThis.performance === null
    || typeof globalThis.performance !== 'object'
    || typeof globalThis.performance.now !== 'function'
  ) {
    throw Object.assign(new Error('Compute timing requires performance.now()'), { code: 'compute-timing-unavailable' });
  }
  const timestamp = globalThis.performance.now();
  if (!Number.isFinite(timestamp) || timestamp < 0) {
    throw Object.assign(new Error('performance.now() returned an invalid timestamp'), { code: 'compute-timestamp' });
  }
  return timestamp;
}

/**
 * Backend status enum.
 */
export const BackendStatus = {
  UNKNOWN: 'unknown',
  AVAILABLE: 'available',
  UNAVAILABLE: 'unavailable',
  FAILED: 'failed'
};

/**
 * Unified analysis operation orchestrator.
 */
export class ComputeManager {
  constructor() {
    this._workerStatus = BackendStatus.UNKNOWN;

    this._workerBackend = null;
    this._workerFailure = null;

    this._initialized = false;
    this._initPromise = null;
  }

  /**
   * Initialize declared external backends.
   *
   * Backend initialization is capability discovery, not operation execution.
   * An unavailable worker is recorded before any scientific operation begins.
   */
  async init() {
    this._retireTerminalWorker();
    if (this._initialized) return;
    if (this._initPromise) return this._initPromise;

    this._initPromise = this._doInit();
    try {
      await this._initPromise;
    } finally {
      this._initPromise = null;
    }
  }

  async _doInit() {
    await this._initWorker();
    this._initialized = true;

    debug('ComputeManager', `Initialized - Worker: ${this._workerStatus}`);
  }

  async _initWorker() {
    this._workerFailure = null;
    if (typeof globalThis.Worker !== 'function') {
      this._workerBackend = null;
      this._workerStatus = BackendStatus.UNAVAILABLE;
      return;
    }

    let pool = null;
    try {
      if (!workerPoolModule) {
        workerPoolModule = await loadAppCode(() => import('../../worker-pool/worker-pool.js'));
      }

      pool = workerPoolModule.getWorkerPool();
      this._workerBackend = pool;
      await pool.init();
      if (!pool.isReady()) {
        throw Object.assign(new Error('Analysis worker pool did not enter its ready state'), { code: 'compute-worker-pool-not-ready' });
      }

      this._workerBackend = pool;
      this._workerStatus = BackendStatus.AVAILABLE;
      debug(
        'ComputeManager',
        `Worker pool available: ${formatCountOf(pool.getStats().poolSize, 'worker')}`
      );
    } catch (error) {
      const failure = error instanceof Error
        ? error
        : new ContractError('compute-worker-init-failed', 'Worker initialization failed with a non-Error value');
      this._workerBackend = pool;
      this._workerStatus = BackendStatus.FAILED;
      this._workerFailure = failure;
      throw failure;
    }
  }

  /**
   * Retire a worker backend that has closed for good, wherever that happened
   * (this manager, marker discovery, or an explicit terminate). Its failure
   * stays visible in `getStatus()` until the next discovery replaces it.
   */
  _retireTerminalWorker() {
    const backend = this._workerBackend;
    if (backend === null || !backend.isTerminal()) return;
    const failure = backend.getTerminalFailure();
    this._workerBackend = null;
    this._workerStatus = BackendStatus.FAILED;
    this._workerFailure = failure instanceof Error
      ? failure
      : Object.assign(new Error('Analysis worker pool was terminated'), { code: 'compute-worker-pool-terminated' });
    this._initialized = false;
  }

  _validateExecutionOptions(options, allowed = EXECUTION_OPTIONS) {
    requireClonedRecord(options, 'Execution options');
    requireKeys(options, [], allowed, 'Execution options');
    if (Object.hasOwn(options, 'backend') && !BACKENDS.has(options.backend)) {
      throw new ContractError('compute-backend-unknown', `Unknown compute backend: ${options.backend}`);
    }
    if (Object.hasOwn(options, 'signal')) requireSignalOrNull(options.signal, 'Compute signal');
    if (
      Object.hasOwn(options, 'transfer')
      && typeof options.transfer !== 'boolean'
    ) {
      throw new ContractError('compute-transfer-flag', 'Compute transfer must be exactly boolean');
    }
    if (
      Object.hasOwn(options, 'onTiming')
      && typeof options.onTiming !== 'function'
    ) {
      throw new ContractError('compute-timing-callback', 'Compute onTiming must be a function');
    }
    if (
      Object.hasOwn(options, 'worker')
      && (!Number.isSafeInteger(options.worker) || options.worker < 0)
    ) {
      throw new ContractError('compute-worker-index', 'Compute worker must be a non-negative safe integer');
    }
  }

  _assertBackendSupported(backend, operation) {
    const capabilitySet = backend === 'worker'
      ? WORKER_CAPABLE_OPERATIONS
      : CPU_CAPABLE_OPERATIONS;

    if (!capabilitySet.has(operation)) {
      throw Object.assign(new Error(`${backend} backend does not support operation: ${operation}`), { code: 'compute-operation-unsupported' });
    }
  }

  _assertBackendAvailable(backend) {
    if (backend === 'worker' && (
      this._workerStatus !== BackendStatus.AVAILABLE || !this._workerBackend
    )) {
      if (this._workerStatus === BackendStatus.FAILED) {
        throw this._workerFailure;
      }
      throw Object.assign(new Error('Web Worker backend is unavailable'), { code: 'compute-worker-unavailable' });
    }
  }

  /**
   * Select one backend from declared operation support and probed availability.
   *
   * @param {string} operation
   * @param {'worker'|'cpu'|null} [requestedBackend]
   * @returns {'worker'|'cpu'}
   */
  selectBackend(operation, requestedBackend = null) {
    if (!isValidOperation(operation)) {
      throw Object.assign(new Error(`Unknown compute operation: ${operation}`), { code: 'compute-operation-unknown' });
    }

    if (requestedBackend !== null && requestedBackend !== undefined) {
      if (!BACKENDS.has(requestedBackend)) {
        throw Object.assign(new Error(`Unknown compute backend: ${requestedBackend}`), { code: 'compute-backend-unknown' });
      }
      this._assertBackendSupported(requestedBackend, operation);
      this._assertBackendAvailable(requestedBackend);
      return requestedBackend;
    }

    if (
      WORKER_CAPABLE_OPERATIONS.has(operation) &&
      this._workerStatus === BackendStatus.AVAILABLE &&
      this._workerBackend
    ) {
      return 'worker';
    }

    if (
      WORKER_CAPABLE_OPERATIONS.has(operation)
      && this._workerStatus === BackendStatus.FAILED
    ) {
      throw this._workerFailure;
    }

    if (CPU_CAPABLE_OPERATIONS.has(operation)) {
      return 'cpu';
    }

    throw Object.assign(new Error(`No available backend supports operation: ${operation}`), { code: 'compute-operation-unsupported' });
  }

  /**
   * Execute an operation exactly once on its preselected backend. `worker`
   * runs it on that analysis worker: a task whose genes were delivered there
   * over a gene route (`analysis/data/gene-route.js`).
   */
  async execute(operation, payload, options = {}) {
    this._validateExecutionOptions(options);
    await this.init();

    const backend = this.selectBackend(operation, options.backend);
    if (options.worker !== undefined && backend !== 'worker') {
      throw Object.assign(new Error(`A task for analysis worker ${options.worker} runs on the worker backend, not ${backend}`), { code: 'compute-worker-task-backend' });
    }
    const startedAt = now();
    const result = await this._executeOnBackend(backend, operation, payload, options);
    const elapsedMs = now() - startedAt;
    requireClonedRecord(result, `Compute result for ${operation}`);

    return {
      ...result,
      _compute: {
        operation,
        backend,
        elapsedMs
      }
    };
  }

  /**
   * Run an operation once on every compute thread of the selected backend —
   * each analysis worker, or this thread for the CPU backend — for state an
   * operation holds there (a run's groups) before the run's per-gene work.
   *
   * @param {string} operation
   * @param {(threadIndex: number) => Object} payloadFor - A payload per thread
   *   (each is transferred, so each must own its buffers)
   * `retainAs` / `releases` name state a worker keeps for later tasks, which
   * a worker replaced after a canceled task gets again (`WorkerPool.broadcast`);
   * `heldBytes`, what each worker holds for that state (counted in the
   * `analysis` share while it is kept).
   *
   * @param {{backend?: 'worker'|'cpu', signal?: AbortSignal|null, retainAs?: string, releases?: string, heldBytes?: number}} [options]
   * @returns {Promise<Object[]>} One result per thread
   */
  async broadcast(operation, payloadFor, options = {}) {
    this._validateExecutionOptions(options, BROADCAST_OPTIONS);
    if (typeof payloadFor !== 'function') {
      throw new ContractError('compute-broadcast-payload', 'Broadcast payloads must come from a function of the thread index');
    }
    await this.init();
    const backend = this.selectBackend(operation, options.backend);
    if (backend === 'cpu') {
      throwIfAborted(options.signal);
      return [executeOperation(operation, payloadFor(0))];
    }
    const pool = this._workerBackend;
    if (!pool) throw Object.assign(new Error('Web Worker backend is unavailable'), { code: 'compute-worker-unavailable' });
    const { signal = null, retainAs, releases, heldBytes } = options;
    const kept = {};
    if (retainAs !== undefined) kept.retainAs = retainAs;
    if (releases !== undefined) kept.releases = releases;
    if (heldBytes !== undefined) kept.heldBytes = heldBytes;
    try {
      return await pool.broadcast(operation, payloadFor, { signal, ...kept });
    } finally {
      this._retireTerminalWorker();
    }
  }

  async _executeOnBackend(backend, operation, payload, options) {
    switch (backend) {
      case 'worker':
        return this._executeWorker(operation, payload, options);
      case 'cpu': {
        throwIfAborted(options.signal);
        const startedAt = now();
        const result = await this._executeCPU(operation, payload);
        options.onTiming?.({ queueMs: 0, runMs: now() - startedAt });
        return result;
      }
      default:
        throw Object.assign(new Error(`Unknown compute backend: ${backend}`), { code: 'compute-backend-unknown' });
    }
  }

  async _executeWorker(operation, payload, options = {}) {
    const backend = this._workerBackend;
    if (!backend) {
      throw Object.assign(new Error('Web Worker backend is unavailable'), { code: 'compute-worker-unavailable' });
    }

    const { signal = null, transfer, onTiming, worker } = options;
    const workerOptions = { signal };
    if (transfer !== undefined) workerOptions.transfer = transfer;
    if (onTiming !== undefined) workerOptions.onTiming = onTiming;
    try {
      return worker === undefined
        ? await backend.execute(operation, payload, workerOptions)
        : await backend.executeOnWorker(worker, operation, payload, workerOptions);
    } finally {
      this._retireTerminalWorker();
    }
  }

  /**
   * The worker pool behind the worker backend, for a run that opens a gene
   * route to its workers; null when the worker backend is unavailable.
   *
   * @returns {import('../../worker-pool/worker-pool.js').WorkerPool|null}
   */
  workerPool() {
    return this._workerStatus === BackendStatus.AVAILABLE ? this._workerBackend : null;
  }

  async _executeCPU(operation, payload) {
    // As a worker's `runTask`: a task naming its run's values has its genes
    // put in them before its kernel (`task-values.js`).
    return executeOperation(operation, transformedTask(payload));
  }

  getStatus() {
    return {
      initialized: this._initialized,
      worker: {
        status: this._workerStatus,
        stats: this._workerBackend === null
          ? null
          : this._workerBackend.getStats(),
        failure: this._workerFailure === null
          ? null
          : this._workerFailure.message
      }
    };
  }

  terminate() {
    if (this._workerBackend !== null) {
      this._workerBackend.terminate();
    }
    this._workerBackend = null;
    this._workerFailure = null;
    this._workerStatus = BackendStatus.UNKNOWN;
    this._initialized = false;

    if (computeManagerInstance === this) {
      computeManagerInstance = null;
    }
  }
}

/**
 * Get the singleton ComputeManager instance.
 */
export function getComputeManager() {
  if (!computeManagerInstance) {
    computeManagerInstance = new ComputeManager();
  }
  return computeManagerInstance;
}

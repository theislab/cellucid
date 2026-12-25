/**
 * The page's worker pool: one bounded set of module workers
 * (`pool-worker.js`) for all CPU work of the page side, the analyses' tasks
 * and the kernel programs of Compute alike, and one terminal lifecycle. A worker
 * transport failure (`error`, `messageerror`, a dispatch that cannot be
 * posted) invalidates the entire pool because transferred buffers and worker
 * execution state can no longer be proven complete.
 *
 * Nothing here is bounded by wall-clock time. An analysis task is one
 * synchronous call with no progress to measure, and how long it takes is the
 * device's and the data's (`UCELL_FINISH` at 10M cells on few cores): a bound
 * would only turn a slow success into a failure of every task of every
 * window. A task is stopped by its signal (Cancel, a newer run), and a
 * worker that does not come back from a cancelled task is replaced
 * (below).
 *
 * Canceling is not a failure. A task whose `signal` aborts is rejected with
 * the signal's `AbortError` at once, wherever it is:
 *
 * - queued (or waiting for its dispatch turn), it is never sent;
 * - running, its worker finishes the task (every analysis task is one
 *   synchronous call, which no message can interrupt) and its result is
 *   dropped. A worker that has not come back `ABANDONED_TASK_GRACE_MS` after
 *   the cancel is terminated and replaced by a fresh one, so a cancelled
 *   long task never holds a thread; the replacement gets every state the
 *   pool's broadcasts asked it to keep (`retainAs`) before any other task,
 *   and what replacing cost is in `getStats()`. A kept state whose
 *   broadcast (or an earlier replacement's copy) is still queued for that
 *   slot, never sent, is not sent again: the queued copy reaches the new
 *   worker, and nothing older ever follows a newer one.
 *
 * Other callers' tasks, and the pool, go on untouched.
 *
 * A terminal pool is never revived. It retires itself from the shared
 * `getWorkerPool()` slot the moment it closes, so the next owner that asks for
 * the shared pool receives a fresh one instead of the terminal error forever.
 *
 * A gang (`holdGang`): the workers that run one kernel program together
 * (`numerics/engine/gang.js`), held for a chain of runs. A member's run is a
 * request of its own beside the worker's tasks: it posts events while it
 * runs, and it comes back to the worker's messages between units, so a task
 * sent to a member is posted at once and answered while the kernel goes on
 * (on shared memory the pool says so in the run's control block; elsewhere
 * a member looks by itself). A task prefers a worker outside the gang. A
 * held worker is never replaced after a cancelled task and never retired
 * as idle: it holds its part of the run, and the run's arena.
 * `restart` ends a gang's workers (how a run is stopped, and how its arena
 * is given back) once the tasks under way in them have answered, and starts
 * new ones with the state the pool keeps.
 *
 * Memory (`data/memory-budget.js`): the pool runs one worker per core less
 * two, and no more than the `analysis` share holds the per-cell state a run
 * copies to each worker for (its groups: `ANALYSIS_CONTEXT_BYTES_PER_CELL`
 * of the open cells a worker), decided when the pool is made. The state a
 * run keeps in the workers (`retainAs`) is counted in the `analysis` share
 * while it is kept (`WORKER_CONTEXTS_LABEL`), so a run's genes take what it
 * leaves. Workers that have had nothing to do (no task, no kept state) for
 * `WORKER_IDLE_MS` are ended (`workers/idle-retirement.js`); the next task
 * starts them again, with the same count.
 */

import { debug, debugError } from '../analysis/shared/debug-utils.js';
import { analysisWorkerCount } from '../analysis/shared/performance-config.js';
import { openCellCount, registerResidentHolder, residencyBudgetBytes } from '../../data/memory-budget.js';
import { requestEcho } from '../../formats/io/silence.js';
import { measureOf, reportedCores } from '../../utils/machine.js';
import { webStorage } from '../../utils/web-storage.js';
import { registerIdleWorkers } from '../../workers/idle-retirement.js';
import { onAbort, abortReason, cancelled, requireSignalOrNull } from '../../utils/abort.js';
import { requireClonedRecord, requireKeys } from '../../utils/exact-record.js';
import { poolWorkerScript } from '../../../workers/scripts.js';
import { startWorker } from '../../workers/worker-script.js';
import { explainWorkerFailure, noteWorkerScript, workerFailureReason } from '../../workers/worker-failure.js';
import { formatCountOf } from '../../utils/format-units.js';
import { fromWire } from '../../utils/error-wire.js';
import { ContractError, InternalError } from '../../utils/errors.js';
import { yieldToFrame } from '../../utils/next-frame.js';
import { untilPageStays } from '../../utils/page-leave.js';
import { promiseWithResolvers } from '../../utils/promise-resolvers.js';
import { storeLent } from '../../numerics/engine/control.js';
import { KernelRefusal } from '../../numerics/refusal.js';
import { KERNEL_PASS, KERNEL_RUN } from './task-types.js';

/**
 * The classes of the pool's own a worker's failure is rebuilt as: a kernel's
 * or a program's refusal of what it was handed stays one, so the run says it
 * in its method's words (`numerics/refusal.js`).
 */
const POOL_ERRORS = Object.freeze({ KernelRefusal: record => new KernelRefusal(String(record.code), record.facts ?? {}) });

/** How many words of a run's control block `unanswered` says: where its members meet, which of them have come. */
const CONTROL_WORDS_SAID = 8;

const POOL_OPTION_KEYS = new Set(['poolSize']);

/**
 * The most per-cell state any run copies to each analysis worker:
 * differential expression's two-group context, a group byte a cell
 * (`groupOfCell`) and the cell's position in its group (`positionInGroup`,
 * 4 bytes), `gene-statistics.js` `createTwoGroupContext`. Marker codes (1 to
 * 4 bytes) and a dot plot's cell groups (2 to 4) hold no more.
 */
export const ANALYSIS_CONTEXT_BYTES_PER_CELL = 5;

/** The ledger label of the state runs keep in the workers (`memory-budget.js`, `analysis` share). */
export const WORKER_CONTEXTS_LABEL = 'analysis worker contexts';

/**
 * Workers to run: one per core less two (`analysisWorkerCount`), and no more
 * than `memoryBytes` holds a run's per-cell state for `cells` open cells in
 * each (at least one).
 *
 * @param {{memoryBytes: number, cells: number, environment?: Object}} options
 * @returns {number}
 */
export function analysisPoolSize({ memoryBytes, cells, environment = globalThis }) {
  const cores = analysisWorkerCount(environment);
  const perWorker = cells * ANALYSIS_CONTEXT_BYTES_PER_CELL;
  if (perWorker === 0) return cores;
  return Math.max(1, Math.min(cores, Math.floor(memoryBytes / perWorker)));
}

/**
 * How long a worker running a cancelled task may take to come back before it
 * is terminated and replaced. Every analysis task is one synchronous call; a
 * gene's statistics take milliseconds, so only a long monolithic task (a run
 * of genes, a clustering pass) is ever cut short this way.
 */
export const ABANDONED_TASK_GRACE_MS = 250;

/**
 * Time this thread spends copying payloads into workers within one task. A
 * payload that is not transferred is structured-cloned by `postMessage`,
 * synchronously, at the machine's rate, which differs many times between
 * machines (measured: 37_decisions_analysis.md), so a budget in bytes holds a
 * slow machine's page that many times longer. The pool times each copy as it
 * posts it and learns the rate; a dispatch that would take this task past the
 * budget (by the time it has copied, and by what the next copy takes at the
 * learnt rate) waits for a task of its own. Every dispatch goes, whole and in
 * order; a single copy is never cut, so a task holds one copy at most beyond
 * the budget.
 */
export const DISPATCH_CLONE_BUDGET_MS = 10;

/**
 * Bytes `postMessage` copies for a payload sent without transfer: the typed
 * arrays it holds (each buffer once).
 * @param {unknown} value
 * @returns {number}
 */
function clonedPayloadBytes(value) {
  let bytes = 0;
  const seenBuffers = new Set();
  const seenObjects = new Set();
  const scan = candidate => {
    if (candidate === null || typeof candidate !== 'object') return;
    if (ArrayBuffer.isView(candidate) || candidate instanceof ArrayBuffer) {
      const buffer = candidate instanceof ArrayBuffer ? candidate : candidate.buffer;
      if (!seenBuffers.has(buffer)) {
        seenBuffers.add(buffer);
        bytes += candidate.byteLength;
      }
      return;
    }
    if (seenObjects.has(candidate)) return;
    seenObjects.add(candidate);
    for (const item of Array.isArray(candidate) ? candidate : Object.values(candidate)) {
      scan(item);
    }
  };
  scan(value);
  return bytes;
}
/** Whether `value` is a `MessagePort` (a gene route's end), which moves rather than clones. */
function isMessagePort(value) {
  return typeof MessagePort === 'function' && value instanceof MessagePort;
}

const EXECUTION_OPTION_KEYS = new Set(['signal', 'transfer', 'onTiming']);
const BROADCAST_OPTION_KEYS = new Set([...EXECUTION_OPTION_KEYS, 'retainAs', 'releases', 'heldBytes']);

let poolInstance = null;

function requirePositiveSafeInteger(value, label) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new ContractError('worker-pool-positive-integer', `${label} must be a positive safe integer`);
  }
  return value;
}

function requireTaskType(type) {
  if (typeof type !== 'string' || type.length === 0 || type !== type.trim()) {
    throw new ContractError('worker-task-type', 'Worker task type must be a non-empty trimmed string');
  }
  return type;
}

function validateExecutionOptions(options, allowedKeys = EXECUTION_OPTION_KEYS) {
  requireClonedRecord(options, 'Worker execution options');
  requireKeys(options, [], allowedKeys, 'Worker execution options');

  const signal = options.signal === undefined ? null : options.signal;
  requireSignalOrNull(signal, 'Worker execution signal');
  const transfer = options.transfer === undefined ? true : options.transfer;
  if (typeof transfer !== 'boolean') {
    throw new ContractError('worker-transfer', 'Worker execution transfer must be exactly boolean');
  }
  const onTiming = options.onTiming === undefined ? null : options.onTiming;
  if (onTiming !== null && typeof onTiming !== 'function') {
    throw new ContractError('worker-on-timing', 'Worker execution onTiming must be a function');
  }
  return { signal, transfer, onTiming };
}

function toWorkerFailure(workerIndex, error) {
  let detail;
  if (error instanceof Error) {
    detail = error.message;
  } else if (
    error !== null
    && typeof error === 'object'
    && typeof error.message === 'string'
    && error.message.length > 0
  ) {
    detail = error.message;
  } else {
    detail = workerFailureReason(error);
  }
  return Object.assign(new Error(`Analysis worker ${workerIndex} failed: ${detail}`), { code: 'worker-failed' });
}

function requireStateKey(value, label) {
  if (typeof value !== 'string' || value.length === 0 || value !== value.trim()) {
    throw new ContractError('worker-pool-text', `${label} must be a non-empty trimmed string`);
  }
  return value;
}

/**
 * Manages analysis module workers.
 */
export class WorkerPool {
  /**
   * @param {Object} [options]
   * @param {number} [options.poolSize] - Positive worker count; by default
   *   one per core less the page's and the reader worker's, as many as the
   *   `analysis` share holds a run's per-cell state for (`analysisPoolSize`).
   */
  constructor(options = {}) {
    requireClonedRecord(options, 'WorkerPool options');
    requireKeys(options, [], POOL_OPTION_KEYS, 'WorkerPool options');

    this.poolSize = options.poolSize === undefined
      ? analysisPoolSize({ memoryBytes: residencyBudgetBytes('analysis'), cells: openCellCount() })
      : requirePositiveSafeInteger(options.poolSize, 'WorkerPool poolSize');

    this.workers = [];
    this.workerStates = [];
    this.taskQueues = [];
    this.pendingRequests = new Map();
    this.requestIdCounter = 0;

    this.initialized = false;
    this.workersAvailable = typeof globalThis.Worker === 'function';
    this._lifecycle = 'new';
    this._terminalError = null;
    this._initPromise = null;
    /**
     * The latest start of every worker: how long it took, to the last one's acknowledgement, and how many it started
     * (`WorkerStart`); null before one.
     * @type {WorkerStart|null}
     */
    this._start = null;
    /** The latest start of a gang's workers in place of the ended ones, to the last one's start; null before one. @type {WorkerStart|null} */
    this._gangStart = null;
    /**
     * When the start of workers under way began (`performance.now()`): the pool's own, or a gang's in place of its
     * ended workers from its first new one; null while none is.
     */
    this._startingSince = null;
    this._initializationAcks = new Map();
    this._nextWorkerIndex = 0;
    // Dispatch pacing (DISPATCH_CLONE_BUDGET_MS): bytes cloned in the current
    // task and the time they took, the bytes and time of every copy so far
    // (the rate), dispatches waiting for a task of their own, and the channel
    // whose messages start those tasks.
    this._clonedThisTask = 0;
    this._cloneMsThisTask = 0;
    this._clonedBytes = 0;
    this._cloneMs = 0;
    this._pacedDispatches = [];
    this._pacingChannel = null;
    this._pacingScheduled = false;
    // State broadcasts asked workers to keep (`retainAs`), by key in the
    // order set: a worker replaced after a cancel gets them again.
    this._retainedStates = new Map();
    // Workers replaced after a cancelled task outlived its grace, and what
    // replacing cost (terminate to ready, kept state restored).
    this._replacements = { count: 0, lastMs: null, totalMs: 0 };
    /**
     * Per operation type: tasks answered, and moving averages of the time a
     * task waited for a worker and the time it ran (ms). A run's tuner reads
     * a task's own times through `onTiming` (shared/run-tuner.js).
     * @type {Map<string, {count: number, queueMs: number, runMs: number}>}
     */
    this._taskTiming = new Map();
    /**
     * The gang held now (`holdGang`), or null: its slots, each member's run
     * under way (its control block on shared memory, and which member it
     * is), whether its workers are being ended (no task is sent to them
     * then), and what waits for their tasks under way.
     * @type {{slots: number[], runs: Map<number, {control: SharedArrayBuffer|null, member: number}>, closing: boolean, laneFree: (() => void)|null, restarting: Promise<void>|null, lost: {promise: Promise<Error>, resolve: (error: Error) => void}}|null}
     */
    this._gang = null;

    this._handleMessage = this._handleMessage.bind(this);
    this._handleError = this._handleError.bind(this);

    // The state runs keep in the workers, counted while it is kept; it is in
    // use, so the memory model never trims it.
    this._stopCounting = registerResidentHolder('analysis', {
      label: WORKER_CONTEXTS_LABEL,
      bytes: () => this.keptStateBytes(),
      trim: () => null,
    });
    // Workers with nothing to do end after a while, and start again with the
    // next task (`workers/idle-retirement.js`).
    this._idleWorkers = registerIdleWorkers(() => this._retireIdleWorkers());
  }

  /** What the state runs keep in the workers holds, every worker's copy counted. */
  keptStateBytes() {
    let bytes = 0;
    for (const retained of this._retainedStates.values()) bytes += retained.bytes;
    return bytes;
  }

  /** Nothing to do: no task pending or queued, no state kept for a run. @private */
  _isIdle() {
    return this._lifecycle === 'ready' &&
      this._gang === null &&
      this.pendingRequests.size === 0 &&
      this._retainedStates.size === 0 &&
      this._pacedDispatches.length === 0 &&
      this.taskQueues.every(queue => queue.every(task => task.state === 'settled'));
  }

  /**
   * End the workers while the pool has nothing to do; the pool goes back to
   * its first state and starts them again (the same count) for the next task.
   * @private
   */
  _retireIdleWorkers() {
    if (!this._isIdle()) return;
    for (const worker of this.workers) worker.terminate();
    this.workers = [];
    this.workerStates = [];
    this.taskQueues = [];
    this.initialized = false;
    this._lifecycle = 'new';
    this._pacingChannel?.port1.close();
    this._pacingChannel = null;
    debug('WorkerPool', 'Ended idle workers');
  }

  /**
   * Construct every worker and wait for its exact INIT acknowledgement.
   * @returns {Promise<boolean>}
   */
  async init() {
    if (this._lifecycle === 'ready') return true;
    if (this._lifecycle === 'initializing') return this._initPromise;
    if (this._lifecycle === 'failed' || this._lifecycle === 'terminated') {
      throw this._terminalError;
    }
    if (!this.workersAvailable) {
      const failure = this._fail(Object.assign(new Error('Web Workers are unavailable'), { code: 'workers-unavailable' }));
      throw failure;
    }

    this._lifecycle = 'initializing';
    this._initPromise = this._initializeWorkers();
    try {
      return await this._initPromise;
    } finally {
      this._initPromise = null;
    }
  }

  /**
   * Start the worker of slot `index` and send it INIT; resolves at its
   * acknowledgement. Messages of a worker that no longer holds its slot (one
   * replaced after a cancel) are ignored.
   * @param {number} index
   * @returns {Promise<boolean>}
   * @private
   */
  _spawnWorker(index) {
    let worker;
    try {
      worker = noteWorkerScript(startWorker(poolWorkerScript(), { type: 'module' }), poolWorkerScript());
    } catch (error) {
      // The browser starts no more workers. In a pool already running, the
      // slot would keep the worker just ended, and what it is sent would
      // never be answered: the pool fails, as when a script does not load.
      return Promise.reject(this._fail(toWorkerFailure(index, error)));
    }
    worker.onmessage = event => {
      if (this.workers[index] === worker) this._handleMessage(index, event);
    };
    // The pool fails saying why the worker failed, once that is found
    // (`explainWorkerFailure`: for a script that did not load the browser
    // says nothing). A task posted to it meanwhile fails with the pool.
    worker.onerror = event => {
      if (this.workers[index] !== worker) return;
      void explainWorkerFailure(worker, event).then(reason => {
        if (this.workers[index] === worker) this._handleError(index, { message: reason });
      });
    };
    worker.onmessageerror = error => {
      if (this.workers[index] === worker) this._fail(toWorkerFailure(index, error));
    };

    this.workers[index] = worker;
    this.workerStates[index] = 'starting';
    this.taskQueues[index] ??= [];

    // Answered by the worker's INIT acknowledgement; a script that does not
    // load fails it through `error` (no deadline: a slow load is not one).
    const acknowledgement = new Promise((resolve, reject) => {
      this._initializationAcks.set(index, { resolve, reject });
    });

    worker.postMessage({
      type: 'INIT',
      payload: { id: index }
    });
    return acknowledgement;
  }

  /**
   * Start the workers of `slots` with `start(slot)`, one a frame: the page
   * draws a frame between two starts (`yieldToFrame`), so what each does on
   * the page's thread as it is made (and, under a test driver, the driver's
   * hook for it) is never one hold for all of them. It does not keep apart
   * what a start brings later, when its script reaches the page: a frame due
   * already is drawn at once, so the next worker can be made before that, and
   * the two are then one hold (developer doc 40, the frames). A page being
   * left starts none of them meanwhile (`untilPageStays`: they are the pool's
   * own schedule, not something asked now). Resolves once every start has;
   * throws the pool's error once `wanted()` no longer holds, and the first
   * start's failure. Each start's answer is taken as it comes: one that
   * fails while the next waits for its frame (a worker whose script did not
   * load, which fails the pool) is heard then, never left unhandled until
   * the last has started.
   *
   * @param {number[]} slots
   * @param {(slot: number) => Promise<unknown>} start
   * @param {() => boolean} wanted
   * @private
   */
  async _startOneAFrame(slots, start, wanted) {
    const started = [];
    for (const slot of slots) {
      if (started.length > 0) await yieldToFrame();
      await untilPageStays();
      if (!wanted()) throw this._terminalError;
      started.push(start(slot).then(() => null, error => error));
    }
    for (const failure of await Promise.all(started)) if (failure !== null) throw failure;
  }

  async _initializeWorkers() {
    const startedAt = performance.now();
    this._startingSince = startedAt;
    try {
      const slots = Array.from({ length: this.poolSize }, (_, index) => index);
      await this._startOneAFrame(slots, index => this._spawnWorker(index), () => this._lifecycle === 'initializing');
      if (this._lifecycle !== 'initializing') {
        throw this._terminalError;
      }

      this.initialized = true;
      this._lifecycle = 'ready';
      this._start = noteWorkerStart(performance.now() - startedAt, slots.length);
      debug('WorkerPool', `Initialized with ${formatCountOf(this.poolSize, 'worker')}`);
      return true;
    } catch (error) {
      const failure = this._terminalError ?? (
        error instanceof Error
          ? error
          : new ContractError('worker-pool-init-thrown', 'WorkerPool initialization failed with a non-Error value')
      );
      throw this._fail(failure);
    } finally {
      this._startingSince = null;
    }
  }

  /**
   * Wait until the workers are ready: started now when the pool is new (its
   * first task, or the first after its idle workers ended), or the start
   * under way joined -- a task asked while another started them waits for
   * the same start (`init`). Only a failed or terminated pool refuses, with
   * the error that ended it.
   * @private
   */
  async _ensureReady() {
    if (this._lifecycle === 'new' || this._lifecycle === 'initializing') {
      await this.init();
    }
    if (this._lifecycle !== 'ready') {
      throw this._terminalError ?? Object.assign(new Error(`The analysis worker pool is ${this._lifecycle}, not ready`), { code: 'worker-pool-not-ready' });
    }
  }

  _handleInitializationAck(workerIndex, data) {
    const keys = Object.keys(data).sort();
    if (
      keys.length !== 2
      || keys[0] !== 'type'
      || keys[1] !== 'workerId'
      || data.type !== 'INIT_ACK'
      || data.workerId !== workerIndex
    ) {
      this._fail(
        new ContractError('worker-init-acknowledgment',
          `Analysis worker ${workerIndex} returned an invalid INIT acknowledgment`
        )
      );
      return;
    }

    const pending = this._initializationAcks.get(workerIndex);
    if (
      (this._lifecycle !== 'initializing' && this._lifecycle !== 'ready')
      || pending === undefined
    ) {
      this._fail(
        Object.assign(new Error(
          `Analysis worker ${workerIndex} returned an unexpected INIT acknowledgment`
        ), { code: 'worker-init-unexpected' })
      );
      return;
    }

    this._initializationAcks.delete(workerIndex);
    this.workerStates[workerIndex] = 'idle';
    pending.resolve(true);
  }

  _handleMessage(workerIndex, event) {
    if (this._lifecycle === 'failed' || this._lifecycle === 'terminated') {
      return;
    }
    const data = event?.data;
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      this._fail(
        new ContractError('worker-message-object', `Analysis worker ${workerIndex} returned a non-object message`)
      );
      return;
    }

    if (data.type === 'INIT_ACK') {
      this._handleInitializationAck(workerIndex, data);
      return;
    }
    if (this._lifecycle !== 'ready' || this.workerStates[workerIndex] === 'starting') {
      this._fail(
        Object.assign(new Error(`Analysis worker ${workerIndex} returned work before initialization`), { code: 'worker-message-before-init' })
      );
      return;
    }

    if (typeof data.requestId !== 'string' || data.requestId.length === 0) {
      this._fail(
        new ContractError('worker-response-request-id', `Analysis worker ${workerIndex} response requires requestId`)
      );
      return;
    }
    const pending = this.pendingRequests.get(data.requestId);
    if (pending === undefined || pending.workerIndex !== workerIndex) {
      this._fail(
        Object.assign(new Error(
          `Analysis worker ${workerIndex} returned unknown request ` +
          `"${data.requestId}"`
        ), { code: 'worker-response-unknown-request' })
      );
      return;
    }

    if (pending.gang !== undefined && Object.hasOwn(data, 'event')) {
      // A member's event of its run under way (progress).
      pending.onEvent(data.event);
      return;
    }

    const expectedKeys = data.success === true
      ? ['requestId', 'result', 'success']
      : ['error', 'requestId', 'success'];
    const actualKeys = Object.keys(data).sort();
    if (
      typeof data.success !== 'boolean'
      || actualKeys.length !== expectedKeys.length
      || actualKeys.some((key, index) => key !== expectedKeys[index])
      || (
        data.success === false
        && (data.error === null || typeof data.error !== 'object' || typeof data.error.message !== 'string')
      )
    ) {
      this._fail(
        new ContractError('worker-response-record',
          `Analysis worker ${workerIndex} returned an invalid response record`
        )
      );
      return;
    }

    if (pending.gang !== undefined) {
      // A member's run has ended: its worker's own tasks go on as they were.
      this.pendingRequests.delete(data.requestId);
      pending.gang.runs.delete(workerIndex);
      if (data.success) pending.task.resolve(data.result);
      else pending.task.reject(fromWire(data.error, POOL_ERRORS));
      return;
    }

    clearTimeout(pending.graceTimer);
    this.pendingRequests.delete(data.requestId);
    this.workerStates[workerIndex] = 'idle';

    this._recordTiming(pending.task);
    // A cancelled task's caller was answered at the cancel: its result is
    // dropped, and the worker takes the next task.
    if (!pending.abandoned) {
      if (data.success) {
        pending.task.resolve(data.result);
      } else {
        // Its class, kind and words as the worker raised it: a refused
        // allocation stays a RangeError (`utils/error-wire.js`).
        pending.task.reject(fromWire(data.error, POOL_ERRORS));
      }
    }
    this._processQueue(workerIndex);
    this._noteLent(workerIndex);
    this._gang?.laneFree?.();
    // Checked once the caller's continuation ran (it may queue the next task).
    queueMicrotask(() => {
      if (this._isIdle()) this._idleWorkers.idle();
    });
  }

  /** Record how long an answered task waited and ran. @private */
  _recordTiming(task) {
    if (!(task.startedAt > 0)) return;
    const done = performance.now();
    const queueMs = task.startedAt - task.createdAt;
    const runMs = done - task.startedAt;
    const timing = this._taskTiming.get(task.type);
    if (timing === undefined) {
      this._taskTiming.set(task.type, { count: 1, queueMs, runMs });
    } else {
      timing.count++;
      timing.queueMs = timing.queueMs * 0.8 + queueMs * 0.2;
      timing.runMs = timing.runMs * 0.8 + runMs * 0.2;
    }
    if (typeof task.onTiming === 'function') {
      try {
        task.onTiming({ queueMs, runMs });
      } catch (error) {
        queueMicrotask(() => { throw error; });
      }
    }
  }

  _handleError(workerIndex, error) {
    const failure = this._fail(toWorkerFailure(workerIndex, error));
    debugError('WorkerPool', failure.message);
  }

  _close(lifecycle, primaryError) {
    if (this._lifecycle === 'failed' || this._lifecycle === 'terminated') {
      return this._terminalError;
    }
    if (!(primaryError instanceof Error)) {
      throw new ContractError('worker-pool-terminal-error', 'WorkerPool terminal state requires an Error');
    }

    this._lifecycle = lifecycle;
    this.initialized = false;
    this._terminalError = primaryError;
    if (poolInstance === this) poolInstance = null;
    this._stopCounting();
    this._idleWorkers.dispose();

    const cleanupErrors = [];
    for (const worker of this.workers) {
      try {
        worker.terminate();
      } catch (error) {
        cleanupErrors.push(
          error instanceof Error
            ? error
            : new ContractError('worker-termination-thrown', 'Analysis worker termination failed with a non-Error value')
        );
      }
    }
    const terminalError = cleanupErrors.length === 0
      ? primaryError
      : new AggregateError(
          [primaryError, ...cleanupErrors],
          'WorkerPool termination encountered multiple failures'
        );
    this._terminalError = terminalError;

    for (const pending of this._initializationAcks.values()) {
      pending.reject(terminalError);
    }
    this._initializationAcks.clear();

    for (const pending of this.pendingRequests.values()) {
      clearTimeout(pending.graceTimer);
      pending.task.reject(terminalError);
    }
    this.pendingRequests.clear();
    this._retainedStates.clear();
    // Its workers are gone: a restart that waits for a task of theirs to answer waits no longer, and whoever holds it
    // is told.
    const gang = this._gang;
    this._gang = null;
    gang?.laneFree?.();
    gang?.lost.resolve(terminalError);

    for (const queue of this.taskQueues) {
      for (const task of queue) {
        task.reject(terminalError);
      }
      queue.length = 0;
    }
    for (const { task } of this._pacedDispatches) task.reject(terminalError);
    this._pacedDispatches = [];
    this._pacingChannel?.port1.close();
    this._pacingChannel = null;

    this.workers = [];
    this.workerStates = [];
    this.taskQueues = [];
    return terminalError;
  }

  _fail(error) {
    return this._close('failed', error);
  }

  /** Whether worker `index` is one of a gang whose workers are being ended: no task is sent to it. @private */
  _isClosing(index) {
    return this._gang !== null && this._gang.closing && this._gang.slots.includes(index);
  }

  /**
   * Say in the control block of the run under way in worker `index`, when
   * it is a member on shared memory, whether a task of its own waits there.
   * @private
   */
  _noteLent(index) {
    const run = this._gang?.runs.get(index);
    if (run === undefined || run.control === null) return;
    storeLent(run.control, run.member, this.workerStates[index] === 'busy');
  }

  _processQueue(workerIndex) {
    if (
      this._lifecycle !== 'ready'
      || this.workerStates[workerIndex] !== 'idle'
      || this._isClosing(workerIndex)
    ) {
      return;
    }
    const queue = this.taskQueues[workerIndex];
    // A cancelled task stays queued until its turn and is skipped then.
    while (queue.length > 0 && queue[0].state === 'settled') queue.shift();
    if (queue.length === 0) return;
    this._dispatchToWorker(workerIndex, queue.shift());
  }

  /**
   * Whether a copy of `bytes` waits for a task of its own: this task has
   * copied already, and that time with this copy's at the learnt rate passes
   * the budget (`DISPATCH_CLONE_BUDGET_MS`).
   * @param {number} bytes
   * @returns {boolean}
   * @private
   */
  _clonePaced(bytes) {
    if (bytes === 0 || this._clonedThisTask === 0) return false;
    const msPerByte = this._clonedBytes > 0 ? this._cloneMs / this._clonedBytes : 0;
    return this._cloneMsThisTask + bytes * msPerByte > DISPATCH_CLONE_BUDGET_MS;
  }

  /**
   * Dispatch a task to an idle worker, in a later task when copying its
   * payload would take this one past its budget.
   */
  _dispatchToWorker(workerIndex, task) {
    const bytes = task.transfer ? 0 : clonedPayloadBytes(task.payload);
    if (this._clonePaced(bytes)) {
      // The worker is reserved for this task until its turn comes.
      this.workerStates[workerIndex] = 'busy';
      task.state = 'paced';
      this._pacedDispatches.push({ workerIndex, task, bytes });
      this._schedulePacing();
      return;
    }
    if (bytes > 0) this._schedulePacing();
    this._postToWorker(workerIndex, task, bytes);
  }

  /** Start a new task that resets the clone budget and posts paced dispatches. */
  _schedulePacing() {
    if (this._pacingScheduled) return;
    this._pacingScheduled = true;
    if (this._pacingChannel === null) {
      this._pacingChannel = new MessageChannel();
      this._pacingChannel.port1.onmessage = () => this._runPacedDispatches();
    }
    // Node keeps a process alive while a port is referenced: exactly while a
    // pacing task is pending (a browser has no such notion).
    /** @type {any} */ (this._pacingChannel.port1).ref?.();
    this._pacingChannel.port2.postMessage(null);
  }

  _runPacedDispatches() {
    this._pacingScheduled = false;
    this._clonedThisTask = 0;
    this._cloneMsThisTask = 0;
    while (this._pacedDispatches.length > 0) {
      if (this._clonePaced(this._pacedDispatches[0].bytes)) break;
      const { workerIndex, task, bytes } = this._pacedDispatches.shift();
      if (this._lifecycle !== 'ready') {
        task.reject(this._terminalError ?? cancelled('closed', 'The analysis workers were closed before the task ran.'));
        continue;
      }
      if (task.state === 'settled') {
        // Canceled while waiting for its turn: the reserved worker is free.
        this.workerStates[workerIndex] = 'idle';
        queueMicrotask(() => this._processQueue(workerIndex));
        continue;
      }
      this._postToWorker(workerIndex, task, bytes);
    }
    if (this._pacedDispatches.length > 0 || this._clonedThisTask > 0) {
      this._schedulePacing();
    } else {
      /** @type {any} */ (this._pacingChannel?.port1)?.unref?.();
    }
  }

  /**
   * Post a task to its worker; `bytes`, what `postMessage` copies of its
   * payload, is timed and counted for the pacing.
   * @private
   */
  _postToWorker(workerIndex, task, bytes = 0) {
    const {
      type,
      payload,
      requestId,
      signal,
      transfer
    } = task;

    if (task.state === 'settled' || signal?.aborted) {
      // A paced dispatch reserved the worker; it is free again.
      this.workerStates[workerIndex] = 'idle';
      task.reject(abortReason(signal));
      queueMicrotask(() => this._processQueue(workerIndex));
      return;
    }

    task.state = 'running';
    task.startedAt = performance.now();
    this.workerStates[workerIndex] = 'busy';
    this.pendingRequests.set(requestId, {
      task,
      workerIndex,
      type,
      abandoned: false,
      graceTimer: undefined
    });

    try {
      const transferables = transfer ? this._collectTransferables(payload) : [];
      const copying = performance.now();
      this.workers[workerIndex].postMessage(
        { type, payload, requestId },
        transferables
      );
      if (bytes > 0) {
        const ms = performance.now() - copying;
        this._clonedThisTask += bytes;
        this._cloneMsThisTask += ms;
        this._clonedBytes += bytes;
        this._cloneMs += ms;
      }
      this._noteLent(workerIndex);
    } catch (error) {
      const detail = error instanceof Error
        ? error
        : new ContractError('worker-dispatch-thrown', 'Worker dispatch failed with a non-Error value');
      this._fail(
        Object.assign(new Error(`Analysis worker ${workerIndex} dispatch failed: ${detail.message}`), { code: 'worker-dispatch-failed' })
      );
    }
  }

  _collectTransferables(value) {
    const transferables = [];
    const seenBuffers = new Set();
    const seenObjects = new Set();

    const scan = candidate => {
      if (candidate === null || candidate === undefined) return;
      if (candidate instanceof ArrayBuffer || isMessagePort(candidate)) {
        // A gene route's port (`analysis/data/gene-route.js`) moves too.
        if (!seenBuffers.has(candidate)) {
          seenBuffers.add(candidate);
          transferables.push(candidate);
        }
        return;
      }
      if (ArrayBuffer.isView(candidate)) {
        if (
          candidate.buffer instanceof ArrayBuffer
          && !seenBuffers.has(candidate.buffer)
        ) {
          seenBuffers.add(candidate.buffer);
          transferables.push(candidate.buffer);
        }
        return;
      }
      if (typeof candidate !== 'object' || seenObjects.has(candidate)) return;
      seenObjects.add(candidate);
      if (Array.isArray(candidate)) {
        for (const item of candidate) scan(item);
        return;
      }
      for (const item of Object.values(candidate)) scan(item);
    };

    scan(value);
    return transferables;
  }

  _getNextWorkerIndex() {
    const index = this._nextWorkerIndex;
    this._nextWorkerIndex = (this._nextWorkerIndex + 1) % this.poolSize;
    return index;
  }

  /** An idle worker a task can go to: one outside the gang before a member of it. @private */
  _findIdleWorker() {
    const held = this._gang === null ? [] : this._gang.slots;
    let member = -1;
    for (let index = 0; index < this.poolSize; index++) {
      if (this.workerStates[index] !== 'idle' || this._isClosing(index)) continue;
      if (!held.includes(index)) return index;
      if (member < 0) member = index;
    }
    return member;
  }

  _generateRequestId() {
    return `pool-${++this.requestIdCounter}`;
  }

  /**
   * One task record: settled once, by its worker's answer, a failure of the
   * pool or its signal (the task is then skipped wherever it waits, or
   * abandoned if it runs: module overview). `keeps`: the kept state
   * (`retainAs`) the task sets in its worker, or null.
   * @private
   */
  _createTask(type, payload, execution, resolve, reject, keeps = null) {
    const task = {
      type,
      payload,
      keeps,
      requestId: this._generateRequestId(),
      signal: execution.signal,
      transfer: execution.transfer,
      onTiming: execution.onTiming ?? null,
      createdAt: performance.now(),
      startedAt: 0,
      state: 'queued',
      stopWaiting: () => {},
      resolve: null,
      reject: null
    };
    const settle = (deliver, value) => {
      if (task.state === 'settled') return;
      task.state = 'settled';
      task.stopWaiting();
      deliver(value);
    };
    task.resolve = value => settle(resolve, value);
    task.reject = error => settle(reject, error);
    // One listener per signal however many tasks share it (a run's genes).
    task.stopWaiting = onAbort(execution.signal, () => this._cancelTask(task));
    return task;
  }

  /**
   * A task's signal aborted: its caller is answered now. A queued task is
   * skipped at its turn; a running one is abandoned, and its worker is
   * replaced if it does not come back within `ABANDONED_TASK_GRACE_MS`.
   * @private
   */
  _cancelTask(task) {
    if (task.state === 'settled') return;
    const wasRunning = task.state === 'running';
    const wasPaced = task.state === 'paced';
    task.reject(abortReason(task.signal));
    if (wasPaced) {
      // The worker reserved for its turn is free at once.
      const at = this._pacedDispatches.findIndex(entry => entry.task === task);
      if (at >= 0) {
        const [{ workerIndex }] = this._pacedDispatches.splice(at, 1);
        this.workerStates[workerIndex] = 'idle';
        this._processQueue(workerIndex);
      }
      return;
    }
    if (!wasRunning) return;
    const pending = this.pendingRequests.get(task.requestId);
    if (pending === undefined || pending.abandoned) return;
    pending.abandoned = true;
    this._startGrace(pending);
  }

  /**
   * Replace the worker of an abandoned task unless it comes back within
   * `ABANDONED_TASK_GRACE_MS`. That is judged a turn after the grace ends
   * (`requestEcho`): a page held meanwhile may find the timer due before an
   * answer that has long arrived.
   * @private
   */
  _startGrace(pending) {
    pending.graceTimer = setTimeout(
      () => requestEcho(() => this._replaceWorker(pending)),
      ABANDONED_TASK_GRACE_MS
    );
  }

  /**
   * Terminate the worker still running an abandoned task and start a fresh
   * one in its slot. The new worker first gets the state the pool keeps
   * (`retainAs`), then the slot's queued tasks; what replacing cost is kept.
   * @param {Object} pending - The abandoned request
   * @private
   */
  async _replaceWorker(pending) {
    // A replacement is the pool's own schedule: a page being left starts none (`untilPageStays`).
    await untilPageStays();
    if (
      this._lifecycle !== 'ready'
      || this.pendingRequests.get(pending.task.requestId) !== pending
    ) {
      return;
    }
    const index = pending.workerIndex;
    if (this._gang !== null && this._gang.slots.includes(index)) {
      // A held worker has its part of a run: the task comes back at the run's next checkpoint.
      this._startGrace(pending);
      return;
    }
    this.pendingRequests.delete(pending.task.requestId);
    const startedAt = performance.now();
    if (!this._endWorker(index)) return;
    this._respawn(index, ms => {
      this._replacements.count += 1;
      this._replacements.lastMs = ms;
      this._replacements.totalMs += ms;
      debug('WorkerPool', `Replaced worker ${index} after a canceled task in ${ms.toFixed(1)} ms`);
    }, startedAt);
  }

  /** Terminate the worker of slot `index`; false when that failed the pool. @private */
  _endWorker(index) {
    const worker = this.workers[index];
    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    try {
      worker.terminate();
    } catch (error) {
      this._fail(toWorkerFailure(index, error));
      return false;
    }
    return true;
  }

  /**
   * Start a fresh worker in slot `index`. It first gets the state the pool
   * keeps (`retainAs`), then the slot's queued tasks; `onRestored(ms)` is
   * told once the kept state is back, with the time since `startedAt`.
   *
   * @param {number} index
   * @param {((ms: number) => void)|null} [onRestored]
   * @param {number} [startedAt]
   * @returns {Promise<void>} Once the worker is ready and its kept state is queued for it
   * @private
   */
  _respawn(index, onRestored = null, startedAt = performance.now()) {
    return this._spawnWorker(index).then(
      () => {
        if (this._lifecycle !== 'ready') return;
        const restore = [];
        const queued = this.taskQueues[index];
        for (const [key, { type, payloadFor }] of this._retainedStates) {
          // Its copy for this slot was never sent (queued while the slot's worker was ended): that copy is what
          // reaches the new worker. Another made now would reach it first, and the older one would then undo it.
          if (queued.some(task => task.keeps === key && task.state === 'queued')) continue;
          restore.push(this._createTask(
            type,
            requireClonedRecord(payloadFor(index), `Retained ${type} payload`),
            { signal: null, transfer: true },
            () => {},
            error => {
              this._fail(Object.assign(new Error(
                `Analysis worker ${index} could not restore ${type}: ${error.message}`
              ), { code: 'worker-restore-failed' }));
            },
            key
          ));
        }
        // Kept state goes first; the last restore marks the cost.
        const last = restore.at(-1) ?? null;
        const recordCost = () => onRestored?.(performance.now() - startedAt);
        if (last === null) {
          recordCost();
        } else {
          const settleLast = last.resolve;
          last.resolve = value => {
            recordCost();
            settleLast(value);
          };
        }
        this.taskQueues[index].unshift(...restore);
        this.workerStates[index] = 'idle';
        this._processQueue(index);
      },
      () => {
        // The pool failed meanwhile; its terminal error says why.
      }
    );
  }

  async execute(type, payload, options = {}) {
    requireTaskType(type);
    requireClonedRecord(payload, 'Worker task payload');
    const execution = validateExecutionOptions(options);
    await this._ensureReady();

    if (execution.signal?.aborted) {
      throw abortReason(execution.signal);
    }
    return new Promise((resolve, reject) => {
      const task = this._createTask(type, payload, execution, resolve, reject);
      const idleIndex = this._findIdleWorker();
      if (idleIndex >= 0) {
        this._dispatchToWorker(idleIndex, task);
      } else {
        this.taskQueues[this._getNextWorkerIndex()].push(task);
      }
    });
  }

  async executeOnWorker(workerIndex, type, payload, options = {}) {
    return this._executeOnWorker(workerIndex, type, payload, options, null);
  }

  /**
   * `executeOnWorker` of a task that sets kept state `keeps` (a broadcast's
   * `retainAs`), or null.
   * @private
   */
  async _executeOnWorker(workerIndex, type, payload, options, keeps) {
    if (!Number.isSafeInteger(workerIndex) || workerIndex < 0) {
      throw new ContractError('worker-index', 'workerIndex must be a non-negative safe integer');
    }
    requireTaskType(type);
    requireClonedRecord(payload, 'Worker task payload');
    const execution = validateExecutionOptions(options);
    await this._ensureReady();

    if (workerIndex >= this.workers.length) {
      throw Object.assign(new RangeError(`workerIndex ${workerIndex} is outside the worker pool`), { code: 'worker-index-outside' });
    }
    if (execution.signal?.aborted) {
      throw abortReason(execution.signal);
    }

    return new Promise((resolve, reject) => {
      const task = this._createTask(type, payload, execution, resolve, reject, keeps);
      if (this.workerStates[workerIndex] === 'idle' && !this._isClosing(workerIndex)) {
        this._dispatchToWorker(workerIndex, task);
      } else {
        this.taskQueues[workerIndex].push(task);
      }
    });
  }

  /**
   * Run one task on every worker (each its own payload).
   *
   * `retainAs` names state the task sets in each worker (a run's groups)
   * that a replaced worker must get again: the pool keeps how to make it
   * (`payloads` must then be a function) until a broadcast `releases` that
   * name, or the broadcast that set it fails or is cancelled.
   *
   * @param {string} type
   * @param {Object[]|((workerIndex: number) => Object)} payloads
   * @param {{signal?: AbortSignal|null, transfer?: boolean, retainAs?: string, releases?: string, heldBytes?: number}} [options] -
   *   `heldBytes`: what each worker holds for the retained state, when it
   *   builds more than its payload (default: the payload's bytes)
   * @returns {Promise<Object[]>} One result per worker
   */
  async broadcast(type, payloads, options = {}) {
    requireTaskType(type);
    if (typeof payloads !== 'function' && !Array.isArray(payloads)) {
      throw new ContractError('worker-broadcast-payloads', 'Worker broadcast payloads must be an array or function');
    }
    validateExecutionOptions(options, BROADCAST_OPTION_KEYS);
    const { retainAs, releases, heldBytes, ...execution } = options;
    if (retainAs !== undefined) {
      requireStateKey(retainAs, 'Worker broadcast retainAs');
      if (typeof payloads !== 'function') {
        throw new ContractError('worker-retained-payload', 'Retained worker state must come from a payload function');
      }
    }
    if (heldBytes !== undefined && (retainAs === undefined || !Number.isSafeInteger(heldBytes) || heldBytes < 0)) {
      throw new ContractError('worker-held-bytes', 'Worker broadcast heldBytes counts retained state: a non-negative integer, with retainAs');
    }
    if (releases !== undefined) requireStateKey(releases, 'Worker broadcast releases');
    await this._ensureReady();
    if (Array.isArray(payloads) && payloads.length !== this.workers.length) {
      throw Object.assign(new RangeError(
        'Worker broadcast payload array must contain exactly one payload per worker'
      ), { code: 'worker-broadcast-payload-count' });
    }

    const exactPayloads = [];
    for (let index = 0; index < this.workers.length; index++) {
      const payload = typeof payloads === 'function'
        ? payloads(index)
        : payloads[index];
      requireClonedRecord(payload, `Worker broadcast payload ${index}`);
      exactPayloads.push(payload);
    }

    if (releases !== undefined) this._retainedStates.delete(releases);
    let retained = null;
    if (retainAs !== undefined) {
      // Each worker keeps its copy, and what it builds from it (`heldBytes`,
      // when the caller knows it: a two-group context's positions): counted
      // once a worker.
      retained = {
        type,
        payloadFor: payloads,
        bytes: heldBytes !== undefined
          ? heldBytes * exactPayloads.length
          : exactPayloads.reduce((sum, payload) => sum + clonedPayloadBytes(payload), 0),
      };
      // Set again, it moves to the end: replay keeps the order set.
      this._retainedStates.delete(retainAs);
      this._retainedStates.set(retainAs, retained);
    }

    const tasks = [];
    for (let index = 0; index < exactPayloads.length; index++) {
      tasks.push(
        this._executeOnWorker(index, type, exactPayloads[index], execution, retainAs ?? null)
          .then(result => ({ index, result }))
      );
    }
    try {
      const results = await Promise.all(tasks);
      results.sort((left, right) => left.index - right.index);
      return results.map(entry => entry.result);
    } catch (error) {
      if (retained !== null && this._retainedStates.get(retainAs) === retained) {
        this._retainedStates.delete(retainAs);
      }
      throw error;
    }
  }

  /**
   * Hold the first `members` workers as a gang, for a chain of kernel runs
   * (module overview). One gang is held at a time.
   *
   * @param {number} members
   * @returns {Promise<{ends: Array<{run: (start: Object, transfer: Transferable[], onEvent: (event: Object) => void) => Promise<Object>, pass: (message: Object, transfer: Transferable[]) => void}>, restart: (reason: unknown, onEnded?: (() => void)|null) => Promise<void>, release: () => void, lost: Promise<Error>}>}
   *   `lost`: resolves, with why, if the pool fails or is ended while the gang is held (its workers are gone);
   *   `ends`: one a member (`numerics/engine/gang.js` `runGang`'s), each
   *   posting a member's start to its worker and settling with its answer,
   *   and passing a peer's message on to that worker (dropped, with its
   *   buffers, when the gang is released or the worker is gone);
   *   `restart(reason, onEnded)`: ends the gang's workers once their own
   *   tasks under way have answered (`onEnded` is called then: what they
   *   held is given back), rejects their runs with `reason` and starts new
   *   workers; `release()`: the workers are the pool's again
   */
  async holdGang(members) {
    await this._ensureReady();
    if (!Number.isSafeInteger(members) || members < 1 || members > this.poolSize) {
      throw Object.assign(new RangeError(`A gang holds 1 to ${this.poolSize} of the pool's workers, not ${String(members)}.`), { code: 'worker-gang-size' });
    }
    if (this._gang !== null) throw new InternalError('pool-one-gang', 'The worker pool holds one gang at a time.');
    const gang = {
      slots: Array.from({ length: members }, (_, slot) => slot),
      runs: new Map(),
      closing: false,
      laneFree: null,
      restarting: null,
      lost: /** @type {{promise: Promise<Error>, resolve: (error: Error) => void}} */ (promiseWithResolvers()),
    };
    this._gang = gang;
    const held = () => {
      if (this._gang !== gang) throw this._terminalError ?? new InternalError('pool-gang-released', 'The gang was released.');
    };
    return {
      ends: gang.slots.map(slot => ({
        run: (start, transfer, onEvent) => {
          held();
          return this._runMember(gang, slot, start, transfer, onEvent);
        },
        pass: (message, transfer) => {
          // While the gang's workers are being ended, and once it is released, a message is of no run.
          if (this._gang !== gang || gang.closing || !gang.runs.has(slot)) return;
          this.workers[slot].postMessage({ type: KERNEL_PASS, payload: message }, transfer);
        },
      })),
      restart: (reason, onEnded = null) => {
        held();
        if (gang.restarting === null) {
          gang.restarting = this._restartGang(gang, reason, onEnded).finally(() => {
            gang.restarting = null;
          });
        } else if (onEnded !== null) {
          // Ended by the restart under way.
          void gang.restarting.then(onEnded, () => {});
        }
        return gang.restarting;
      },
      release: () => {
        if (this._gang !== gang) return;
        this._gang = null;
        if (this._isIdle()) this._idleWorkers.idle();
      },
      lost: gang.lost.promise,
    };
  }

  /**
   * Post one member's start to the worker of `slot`, beside that worker's
   * own tasks; settles with the member's answer.
   * @private
   */
  _runMember(gang, slot, start, transfer, onEvent) {
    return new Promise((resolve, reject) => {
      const requestId = this._generateRequestId();
      gang.runs.set(slot, { control: start.control ?? null, member: start.member });
      this.pendingRequests.set(requestId, { gang, workerIndex: slot, onEvent, task: { resolve, reject, startedAt: performance.now() }, graceTimer: undefined });
      this._noteLent(slot);
      try {
        this.workers[slot].postMessage({ type: KERNEL_RUN, payload: start, requestId }, transfer);
      } catch (error) {
        this.pendingRequests.delete(requestId);
        gang.runs.delete(slot);
        reject(error);
      }
    });
  }

  /**
   * End the workers of `gang` and start new ones. A task under way in one of
   * them has moved its payload there and cannot be sent again, so it
   * answers first; meanwhile no task is sent to them. `onEnded` is called
   * once they are ended, before the new ones start.
   * @private
   */
  async _restartGang(gang, reason, onEnded = null) {
    gang.closing = true;
    try {
      const free = /** @type {{promise: Promise<void>, resolve: () => void}} */ (promiseWithResolvers());
      gang.laneFree = () => {
        if (this._gang !== gang || gang.slots.every(slot => this.workerStates[slot] !== 'busy')) free.resolve();
      };
      gang.laneFree();
      await free.promise;
      gang.laneFree = null;
      if (this._gang !== gang) throw this._terminalError;
      for (const [requestId, pending] of [...this.pendingRequests]) {
        if (pending.gang !== gang) continue;
        this.pendingRequests.delete(requestId);
        pending.task.reject(reason);
      }
      gang.runs.clear();
      for (const slot of gang.slots) if (!this._endWorker(slot)) throw this._terminalError;
      onEnded?.();
      const startedAt = performance.now();
      this._startingSince = startedAt;
      // As when the pool starts; these starts fall in the frames the run that closed the gang is landing in.
      await this._startOneAFrame(gang.slots, slot => this._respawn(slot), () => this._gang === gang);
      this._gangStart = noteWorkerStart(performance.now() - startedAt, gang.slots.length);
    } finally {
      this._startingSince = null;
      gang.closing = false;
      gang.laneFree = null;
    }
    if (this._gang === gang) for (const slot of gang.slots) this._processQueue(slot);
  }

  getStats() {
    const busyWorkers = this.workerStates.filter(state => state === 'busy').length;
    return {
      poolSize: this.poolSize,
      gangWorkers: this._gang === null ? 0 : this._gang.slots.length,
      state: this._lifecycle,
      failure: this._lifecycle === 'failed'
        ? this._terminalError.message
        : null,
      busyWorkers,
      idleWorkers: this.workerStates.filter(state => state === 'idle').length,
      pendingRequests: this.pendingRequests.size,
      queuedTasks: this.taskQueues.reduce(
        (sum, queue) => sum + queue.filter(task => task.state !== 'settled').length,
        0
      ),
      replacedWorkers: this._replacements.count,
      lastReplacementMs: this._replacements.lastMs,
      taskTiming: Object.fromEntries(
        [...this._taskTiming].map(([type, timing]) => [type, {
          count: timing.count,
          queueMs: +timing.queueMs.toFixed(2),
          runMs: +timing.runMs.toFixed(2)
        }])
      )
    };
  }

  /**
   * What the workers have been sent and have not answered, in the order it
   * was sent: which worker, for how long, and the task's type, or of a
   * member of a gang its place in it and, on shared memory, the first words
   * of the run's control block (`numerics/engine/control.js`), which say how
   * far its members are. For whoever looks into a run that does not end.
   *
   * @returns {Array<{worker: number, forMs: number, type: string, member?: number, control?: number[]|null}>}
   */
  unanswered() {
    const now = performance.now();
    return [...this.pendingRequests.values()].map(({ gang, workerIndex, type, task }) => {
      const sent = { worker: workerIndex, forMs: Math.round(now - task.startedAt), type: type ?? KERNEL_RUN };
      if (gang === undefined) return sent;
      const { member, control } = gang.runs.get(workerIndex);
      return { ...sent, member, control: control === null ? null : Array.from(new Int32Array(control, 0, CONTROL_WORDS_SAID)) };
    });
  }

  terminate() {
    if (this._lifecycle !== 'failed' && this._lifecycle !== 'terminated') {
      this._close('terminated', Object.assign(new Error('Worker pool terminated'), { code: 'worker-pool-terminated' }));
    }
  }

  isReady() {
    return this._lifecycle === 'ready'
      && this.initialized
      && this.workers.length === this.poolSize;
  }

  getTerminalFailure() {
    return this._lifecycle === 'failed' ? this._terminalError : null;
  }

  /**
   * Whether this pool has closed for good (failed or terminated).
   * @returns {boolean}
   */
  isTerminal() {
    return this._lifecycle === 'failed' || this._lifecycle === 'terminated';
  }

  /**
   * What a task asked `afterMs` from now waits for the workers to start,
   * as far as this pool knows: nothing while they run. Before they start
   * (a new pool, or one whose idle workers ended), the whole of a start:
   * the task starts them. While a start is under way, what is left of it
   * then: what such a start takes, less the time since this one began and
   * `afterMs` (none once that has passed). A start is the pool's own, or,
   * while a gang's workers are ended and new ones start in their place
   * (`restart`: a chain's close ends its gang's workers, and the next chain
   * holds its gang once the new ones have started), the gang's; its
   * workers' ending, until the first new one starts, counts as none of it
   * gone. What a start of its workers takes is what the latest such start
   * took a worker (a gang's before one, the pool's), else what a start
   * took a worker on this machine (`workerStartMs`), else
   * `statedWorkerMs` a worker; null where none is known.
   * @param {number} [afterMs]
   * @param {number|null} [statedWorkerMs]
   * @returns {number|null} Milliseconds
   */
  startWaitMs(afterMs = 0, statedWorkerMs = null) {
    const left = took => (took === null || this._startingSince === null ? took : Math.max(0, took - (performance.now() + afterMs - this._startingSince)));
    if (this._lifecycle === 'initializing') return left(startOf(this._start, this.poolSize, statedWorkerMs));
    if (this._lifecycle !== 'ready') return startOf(this._start, this.poolSize, statedWorkerMs);
    if (this._gang !== null && this._gang.restarting !== null) return left(startOf(this._gangStart ?? this._start, this._gang.slots.length, statedWorkerMs));
    return 0;
  }

}

/**
 * A start of the pool's workers measured: how long it took (`ms`) and how
 * many it started (`workers`).
 * @typedef {{ms: number, workers: number}} WorkerStart
 */

/** Where what a start took a worker on this machine is kept across visits. */
export const WORKER_START_STORAGE_KEY = 'cellucid:worker-start:v1';

/** What the latest start this browser measured took a worker (ms), or null: none. */
let keptWorkerStartMs = null;
let workerStartRecalled = false;

const startMachineKey = () => `${String(globalThis.navigator?.userAgent ?? '')}|${reportedCores() ?? 0}`;

/**
 * What starting a worker of the pool takes on this machine, in
 * milliseconds: what the latest start measured took a worker, kept in
 * memory and, as a convenience across visits, in this browser's storage
 * under the browser and its cores; or null: none measured.
 *
 * @returns {number|null}
 */
export function workerStartMs() {
  return measureOf('workerStartMs', () => {
    if (!workerStartRecalled) {
      workerStartRecalled = true;
      try {
        const saved = JSON.parse(webStorage('localStorage')?.getItem(WORKER_START_STORAGE_KEY) ?? 'null');
        if (saved?.machine === startMachineKey() && typeof saved.ms === 'number' && Number.isFinite(saved.ms) && saved.ms > 0) keptWorkerStartMs = saved.ms;
      } catch {
        // Kept as a convenience: without it the start is measured again.
      }
    }
    return keptWorkerStartMs;
  });
}

/**
 * A start of `workers` workers took `ms`: kept as this machine's start a
 * worker (`workerStartMs`).
 *
 * @param {number} ms
 * @param {number} workers
 * @returns {WorkerStart}
 */
function noteWorkerStart(ms, workers) {
  const start = { ms, workers };
  if (workers > 0 && Number.isFinite(ms) && ms > 0) {
    keptWorkerStartMs = ms / workers;
    workerStartRecalled = true;
    try {
      webStorage('localStorage')?.setItem(WORKER_START_STORAGE_KEY, JSON.stringify({ machine: startMachineKey(), ms: keptWorkerStartMs }));
    } catch {
      // As above.
    }
  }
  return start;
}

/**
 * Forget what starting a worker took (tests); with `recall`, read what this
 * browser kept again at the next price, as a new visit does.
 *
 * @param {{recall?: boolean}} [options]
 */
export function forgetWorkerStart({ recall = false } = {}) {
  keptWorkerStartMs = null;
  workerStartRecalled = !recall;
}

/**
 * What a start of `workers` workers takes: as `measured` took (the same
 * workers: its time; others: its time a worker, as many times), else what
 * a start took a worker on this machine (`workerStartMs`), else
 * `statedWorkerMs` a worker; null where none is known.
 *
 * @param {WorkerStart|null} measured
 * @param {number} workers
 * @param {number|null} statedWorkerMs
 * @returns {number|null}
 */
function startOf(measured, workers, statedWorkerMs) {
  if (measured !== null) return measured.workers === workers ? measured.ms : (measured.ms / measured.workers) * workers;
  const perWorker = workerStartMs() ?? statedWorkerMs;
  return perWorker === null ? null : perWorker * workers;
}

/**
 * What a start of the gang's workers takes on this page (`startOf`): the
 * pool's latest such start a worker, a gang's before the pool's; else this
 * machine's (`workerStartMs`); else `statedWorkerMs` a worker.
 *
 * @param {number} workers
 * @param {number} statedWorkerMs
 * @returns {number}
 */
export function workersStartMs(workers, statedWorkerMs) {
  const measured = poolInstance === null ? null : poolInstance._gangStart ?? poolInstance._start;
  return /** @type {number} */ (startOf(measured, workers, statedWorkerMs));
}

/**
 * What a run's genes may take of the `analysis` share (`memory-budget.js`):
 * what the state runs keep in the workers leaves of it.
 *
 * @returns {number}
 */
export function analysisRunBudgetBytes() {
  const kept = poolInstance === null ? 0 : poolInstance.keptStateBytes();
  return Math.max(0, residencyBudgetBytes('analysis') - kept);
}

/**
 * The workers the pool runs: the shared pool's count once it is made, else
 * what it will be made with (`analysisPoolSize`).
 *
 * @returns {number}
 */
export function poolWorkerCount() {
  return poolInstance !== null
    ? poolInstance.poolSize
    : analysisPoolSize({ memoryBytes: residencyBudgetBytes('analysis'), cells: openCellCount() });
}

/**
 * What a task asked `afterMs` from now waits for the pool's workers to
 * start (`WorkerPool#startWaitMs`, `statedWorkerMs` a worker where no start
 * is known); a pool not made yet, all of a start of its workers.
 * @param {number} [afterMs]
 * @param {number|null} [statedWorkerMs]
 * @returns {number|null} Milliseconds
 */
export function poolStartWaitMs(afterMs = 0, statedWorkerMs = null) {
  return poolInstance === null ? startOf(null, poolWorkerCount(), statedWorkerMs) : poolInstance.startWaitMs(afterMs, statedWorkerMs);
}

export function getWorkerPool(options) {
  if (poolInstance === null) {
    poolInstance = new WorkerPool(options);
  } else if (options !== undefined) {
    throw new InternalError('pool-options-after-creation', 'WorkerPool singleton options are accepted only at creation');
  }
  return poolInstance;
}

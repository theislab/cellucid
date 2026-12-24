/**
 * @fileoverview The pool worker: the one worker script of the page's worker
 * pool (`worker-pool.js`), which runs all CPU work of the page side.
 *
 * A worker answers each request `{type, payload, requestId}` with one
 * message, `{requestId, success: true, result}` or `{requestId, success:
 * false, error}` (`utils/error-wire.js`), after `INIT` gave it its number.
 * Two kinds of work:
 *
 * - **An analysis task** (`analysis/operations/worker-tasks.js`):
 *   one synchronous call on its payload, or on the genes its delivery brought
 *   (`takeDelivery`). A result's typed arrays are moved to the page, not
 *   copied. The tasks' code is loaded with the first one, and every task
 *   waits on that one load, so they run in the order they came: a worker
 *   that only runs kernels never loads it. A chain of runs ends its gang's
 *   workers and starts new ones, so what a worker loads to start is paid by
 *   every chain (from the sources, a module a request: measured, developer
 *   doc 40, the engine and the worker gang).
 * - **A kernel run** (`KERNEL_RUN`): this worker is one member of a gang that
 *   runs a kernel program (`numerics/engine/member.js` `runMember`). While it
 *   runs it posts events of the run (`{requestId, event}`: progress), and it
 *   comes back to this worker's messages between units, so an analysis task
 *   sent to a member is answered while the kernel goes on. What a chain of
 *   runs keeps in this worker (its arena) is given back by ending the worker.
 *   The run's program is loaded with the run (`loadProgram`): a worker loads
 *   the programs it runs and no other.
 *
 * @module worker-pool/pool-worker
 */

/* eslint-env worker */

// Holds the lock by which its starter hears it end unheard (`startWorker`).
import '../../workers/worker-script.js';
import { postAnswer } from '../../workers/worker-answer.js';
import { deliverToMember, runMember } from '../../numerics/engine/member.js';
import { loadProgram } from '../../numerics/programs/index.js';
import { toWire } from '../../utils/error-wire.js';
import { KERNEL_PASS, KERNEL_RUN } from './task-types.js';


let workerId = null;

/** This worker's analysis tasks, loaded with the first one (module overview). @type {Promise<{runTask: Function, takeDelivery: Function}>|null} */
let tasks = null;
const tasksOf = () => (tasks ??= import('../analysis/operations/worker-tasks.js').then(({ createWorkerTasks }) => createWorkerTasks()));

/** This thread, as a failure it raises names it on the page (`utils/error-wire.js`). */
const threadName = () => `pool worker ${workerId ?? '(not started)'}`;

/**
 * The buffers of a result's typed arrays. Every result array is created for
 * the one request it answers and kept by nothing here, so it is moved to the
 * calling thread rather than copied.
 *
 * @param {Object} result
 * @returns {ArrayBuffer[]}
 */
function resultBuffers(result) {
  const buffers = [];
  const collect = (value, depth) => {
    if (ArrayBuffer.isView(value)) {
      if (value.buffer instanceof ArrayBuffer && !buffers.includes(value.buffer)) {
        buffers.push(value.buffer);
      }
      return;
    }
    if (depth === 0 || value === null || typeof value !== 'object') return;
    for (const item of Array.isArray(value) ? value : Object.values(value)) {
      collect(item, depth - 1);
    }
  };
  collect(result, 3);
  return buffers;
}

/** Post the outcome of `run` as the answer to request `requestId`, the task `type`. */
function answer(requestId, type, run) {
  let result;
  try {
    result = run();
  } catch (error) {
    self.postMessage(failureOf(requestId, type, error));
    return;
  }
  succeed(requestId, type, result, resultBuffers(result));
}

/** The answer that says the request failed. */
function failureOf(requestId, type, error) {
  return { requestId, success: false, error: toWire(error, { thread: threadName(), request: type }) };
}

/** Answer a request with its result, or with the failure to carry it. */
function succeed(requestId, type, result, transfer) {
  postAnswer(
    (message, moved = []) => self.postMessage(message, moved), { requestId, success: true, result }, transfer,
    refusal => failureOf(requestId, type, refusal)
  );
}

self.onmessage = function(e) {
  const { type, payload, requestId } = e.data;

  // Handle INIT message from worker pool
  if (type === 'INIT') {
    if (
      payload === null ||
      typeof payload !== 'object' ||
      !Number.isSafeInteger(payload.id) ||
      payload.id < 0
    ) {
      throw new TypeError('A pool worker\'s INIT requires an exact non-negative id');
    }
    workerId = payload.id;
    self.postMessage({ type: 'INIT_ACK', workerId });
    return;
  }

  if (type === KERNEL_PASS) {
    deliverToMember(payload.run, payload.from, payload.message);
    return;
  }
  if (type === KERNEL_RUN) {
    runMember(payload, { load: loadProgram, post: (event, transfer = []) => self.postMessage({ requestId, event }, transfer) }).then(
      result => succeed(requestId, 'a kernel run', result, []),
      error => self.postMessage(failureOf(requestId, 'a kernel run', error))
    );
    return;
  }

  const failed = error => self.postMessage(failureOf(requestId, type, error));
  tasksOf().then(({ runTask, takeDelivery }) => {
    if (payload !== null && typeof payload === 'object' && payload.delivery !== undefined) {
      // The task's genes come over its run's route: it runs once they are
      // here, or answers `lost` when they went to the worker this one replaced.
      const { delivery, ...rest } = payload;
      takeDelivery(delivery).then(
        delivered => answer(requestId, type, () => (delivered === null ? { lost: true } : runTask(type, { ...rest, ...delivered }))),
        failed
      );
      return;
    }
    answer(requestId, type, () => runTask(type, payload));
  }, failed);
};

// ============================================================================
// Error Handler
// ============================================================================

self.onerror = function(error) {
  console.error('[PoolWorker] Unhandled error:', error);
};

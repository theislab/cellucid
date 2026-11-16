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
 *   copied.
 * - **A kernel run** (`KERNEL_RUN`): this worker is one member of a gang that
 *   runs a kernel program (`numerics/engine/member.js` `runMember`). While it
 *   runs it posts events of the run (`{requestId, event}`: progress), and it
 *   comes back to this worker's messages between units, so an analysis task
 *   sent to a member is answered while the kernel goes on. `KERNEL_RELEASE`
 *   lets go of what a chain of runs kept in this worker (its arena, on a page
 *   that shares no memory).
 *
 * @module worker-pool/pool-worker
 */

/* eslint-env worker */

import { createWorkerTasks } from '../analysis/operations/worker-tasks.js';
import { deliverToMember, releaseMember, runMember } from '../../numerics/engine/member.js';
import { PROGRAMS } from '../../numerics/programs/index.js';
import { toWire } from '../../utils/error-wire.js';
import { KERNEL_PASS, KERNEL_RELEASE, KERNEL_RUN } from './task-types.js';


let workerId = null;

const { runTask, takeDelivery } = createWorkerTasks();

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

/** Post the outcome of `run` as the answer to request `requestId`. */
function answer(requestId, run) {
  let result;
  try {
    result = run();
  } catch (error) {
    self.postMessage({ requestId, success: false, error: toWire(error) });
    return;
  }
  self.postMessage({ requestId, success: true, result }, resultBuffers(result));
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
    runMember(payload, { programs: PROGRAMS, post: (event, transfer = []) => self.postMessage({ requestId, event }, transfer) }).then(
      result => self.postMessage({ requestId, success: true, result }),
      error => self.postMessage({ requestId, success: false, error: toWire(error) })
    );
    return;
  }
  if (type === KERNEL_RELEASE) {
    answer(requestId, () => ({ released: releaseMember(payload.chain) }));
    return;
  }

  if (payload !== null && typeof payload === 'object' && payload.delivery !== undefined) {
    // The task's genes come over its run's route: it runs once they are
    // here, or answers `lost` when they went to the worker this one replaced.
    const { delivery, ...rest } = payload;
    takeDelivery(delivery).then(
      delivered => answer(requestId, () => (delivered === null ? { lost: true } : runTask(type, { ...rest, ...delivered }))),
      error => self.postMessage({ requestId, success: false, error: toWire(error) })
    );
    return;
  }
  answer(requestId, () => runTask(type, payload));
};

// ============================================================================
// Error Handler
// ============================================================================

self.onerror = function(error) {
  console.error('[PoolWorker] Unhandled error:', error);
};

/**
 * @fileoverview How the owners of analysis views end what they own: one task
 * that every caller of a teardown awaits, and the failures of several
 * teardowns gathered (`utils/errors.js` `throwCombined` throws them as one).
 *
 * @module ui/lifecycle-operations
 */

import { promiseWithResolvers } from '../../../utils/promise-resolvers.js';

/**
 * Start `operation` in the next microtask, its promise given to `assign`
 * before it runs: whoever calls the owner meanwhile finds the running task.
 *
 * @template T
 * @param {(task: Promise<T>) => void} assign
 * @param {() => T|Promise<T>} operation
 * @returns {Promise<T>}
 */
export function createOwnedOperation(assign, operation) {
  const { promise: task, resolve: resolveOperation, reject: rejectOperation } = promiseWithResolvers();
  assign(task);
  void Promise.resolve()
    .then(operation)
    .then(resolveOperation, rejectOperation);
  return task;
}

/**
 * Add the reason of every rejected outcome to `errors`.
 *
 * @param {unknown[]} errors
 * @param {ReadonlyArray<PromiseSettledResult<unknown>>} outcomes
 */
export function appendRejectedOutcomes(errors, outcomes) {
  for (const outcome of outcomes) {
    if (outcome.status === 'rejected') {
      errors.push(outcome.reason);
    }
  }
}

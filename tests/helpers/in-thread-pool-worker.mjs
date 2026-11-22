/**
 * The pool's worker script (`assets/js/app/worker-pool/pool-worker.js`) run
 * in this thread, a copy of its own for each `tag`: `run(type, payload)`
 * posts it a task as the pool does and resolves with the task's result once
 * the worker answers it (a worker answers by a message, and loads its tasks'
 * code with its first task). An answer that is no success fails the test,
 * saying the worker's error.
 */
import assert from 'node:assert/strict';

/**
 * @param {string} tag - Names this copy of the script (its query)
 * @returns {Promise<{run: (type: string, payload: unknown) => Promise<any>}>}
 */
export async function inThreadPoolWorker(tag) {
  const waiting = new Map();
  let next = 0;
  globalThis.self = {
    postMessage(message) {
      const resolve = waiting.get(message.requestId);
      waiting.delete(message.requestId);
      resolve?.(message);
    },
  };
  await import(`../../assets/js/app/worker-pool/pool-worker.js?${tag}`);
  return {
    async run(type, payload) {
      const requestId = `${tag}-${next++}`;
      const answered = new Promise(resolve => waiting.set(requestId, resolve));
      globalThis.self.onmessage({ data: { type, payload, requestId } });
      const message = await answered;
      assert.equal(message.success, true, message.error?.message ?? message.error);
      return message.result;
    },
  };
}

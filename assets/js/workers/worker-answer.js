/**
 * A worker's answer to a request, posted so that whoever asked always gets
 * one. The browser can refuse to carry an answer (`postMessage` throws where
 * it finds no memory to copy it, or something in it that cannot be copied),
 * and says so to the worker alone: the request would be waited for without
 * end. So the refusal is the answer then: a failure, which is small and
 * always copies (`utils/error-wire.js`).
 *
 * @module workers/worker-answer
 */

/**
 * @param {(answer: Object, transfer?: Transferable[]) => void} post - The worker's own `postMessage`
 * @param {Object} answer
 * @param {Transferable[]} transfer
 * @param {(refusal: Error) => Object} failed - The answer that says the request failed
 */
export function postAnswer(post, answer, transfer, failed) {
  try {
    post(answer, transfer);
  } catch (refusal) {
    post(failed(refusal));
  }
}

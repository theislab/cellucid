/**
 * @fileoverview Wait until the page has drawn its next frame: work that must
 * not share a frame with what the page is drawing (a worker's start).
 *
 * @module utils/next-frame
 */

import { onNextMacrotask, yieldToMacrotask } from './yield-macrotask.js';

/**
 * Resolve once the page has drawn its next frame, on the macrotask after it:
 * work that waits for this runs after a frame, never inside the frame that
 * other work is drawing. A macrotask is not a frame: a browser draws when it
 * chooses, so several macrotasks in a row (each a worker's start, say) can
 * all run before the next frame is drawn and hold that one frame for the sum
 * of them. Where no frame is drawn (a worker's thread, a page that is hidden
 * or is hidden meanwhile: `requestAnimationFrame` waits for it to be shown)
 * it is the next macrotask (`yieldToMacrotask`).
 *
 * @param {{requestAnimationFrame?: (callback: () => void) => unknown, document?: {visibilityState?: string, addEventListener?: Function, removeEventListener?: Function}}} [scope]
 *   The page's global object (a stand-in in tests)
 * @returns {Promise<void>}
 */
export function yieldToFrame(scope = globalThis) {
  const shown = scope.document;
  if (typeof scope.requestAnimationFrame !== 'function' || typeof shown?.addEventListener !== 'function' || shown.visibilityState === 'hidden') {
    return yieldToMacrotask();
  }
  return new Promise(resolve => {
    let waiting = true;
    const drawn = () => {
      if (!waiting) return;
      waiting = false;
      shown.removeEventListener('visibilitychange', drawn);
      onNextMacrotask(resolve);
    };
    scope.requestAnimationFrame(drawn);
    shown.addEventListener('visibilitychange', drawn);
  });
}

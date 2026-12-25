/**
 * @fileoverview The next frame of the page, waited for: work that belongs in
 * a frame or after it, and goes on without one where the page draws none.
 *
 * A page that says it is visible may draw no frame. A browser draws none of a
 * frame of another origin that is scrolled out of sight (the viewer of a
 * notebook, a cell further down) or that its page does not display (a
 * notebook behind another tab of JupyterLab), and `document.visibilityState`
 * says `visible` in both. `requestAnimationFrame` then waits until it is seen
 * again. So a wait that an answer depends on asks here, never
 * `requestAnimationFrame` itself: it ends with the frame, or as soon as the
 * page draws none.
 *
 * @module utils/next-frame
 */

import { onNextMacrotask } from './yield-macrotask.js';

/** How often a wait looks again whether the page still draws frames: no engine says that a frame is no longer displayed. */
const LOOK_AGAIN_MS = 1000;

/**
 * What the page's own observer last said of it.
 * @typedef {{inSight: boolean, left: Set<() => void>, observer: object|null}} Sight
 * @type {WeakMap<object, Sight>}
 */
const SIGHTS = new WeakMap();

function sightOf(scope) {
  const page = scope.document;
  let sight = SIGHTS.get(page);
  if (sight !== undefined) return sight;
  // In sight until its observer says otherwise, a moment from now.
  sight = { inSight: true, left: new Set(), observer: null };
  SIGHTS.set(page, sight);
  if (typeof scope.IntersectionObserver === 'function' && page.documentElement) {
    sight.observer = new scope.IntersectionObserver(entries => {
      sight.inSight = entries.at(-1).isIntersecting;
      if (!sight.inSight) for (const end of [...sight.left]) end();
    });
    sight.observer.observe(page.documentElement);
  }
  return sight;
}

/**
 * Whether the page draws frames: it is shown, in sight, and displayed. False
 * in a worker, and in a page with no `requestAnimationFrame`.
 *
 * @param {typeof globalThis} [scope] The page's global object (a stand-in in tests)
 * @returns {boolean}
 */
export function pageDrawsFrames(scope = globalThis) {
  const page = scope.document;
  if (typeof scope.requestAnimationFrame !== 'function' || typeof page?.addEventListener !== 'function') return false;
  if (page.visibilityState === 'hidden' || !sightOf(scope).inSight) return false;
  return page.documentElement?.getClientRects === undefined || page.documentElement.getClientRects().length > 0;
}

/**
 * Run `run` once: in the page's next frame, or, where the page draws none or
 * stops drawing them meanwhile, on the next macrotask (`onNextMacrotask`).
 *
 * @param {() => void} run
 * @param {typeof globalThis} [scope] The page's global object (a stand-in in tests)
 * @returns {() => void} Cancels it if it has not run yet
 */
export function inNextFrame(run, scope = globalThis) {
  let waiting = true;
  const once = () => {
    if (!waiting) return;
    waiting = false;
    run();
  };
  if (!pageDrawsFrames(scope)) {
    onNextMacrotask(once);
    return () => { waiting = false; };
  }
  const page = scope.document;
  const { left } = sightOf(scope);
  /** @type {ReturnType<typeof setTimeout>|undefined} */
  let look;
  const stopWatching = () => {
    page.removeEventListener('visibilitychange', gone);
    left.delete(gone);
    clearTimeout(look);
  };
  const gone = () => {
    if (!waiting || pageDrawsFrames(scope)) return;
    stopWatching();
    scope.cancelAnimationFrame?.(frame);
    onNextMacrotask(once);
  };
  const lookAgain = () => {
    look = setTimeout(() => {
      lookAgain();
      gone();
    }, LOOK_AGAIN_MS);
    // It holds no process open that has nothing else to do (Node).
    /** @type {any} */ (look).unref?.();
  };
  const frame = scope.requestAnimationFrame(() => {
    stopWatching();
    once();
  });
  page.addEventListener('visibilitychange', gone);
  left.add(gone);
  lookAgain();
  return () => {
    if (!waiting) return;
    waiting = false;
    stopWatching();
    scope.cancelAnimationFrame?.(frame);
  };
}

/**
 * Resolve once the page has drawn its next frame, on the macrotask after it:
 * work that waits for this runs after a frame, never inside the frame that
 * other work is drawing. A macrotask is not a frame: a browser draws when it
 * chooses, so several macrotasks in a row (each a worker's start, say) can
 * all run before the next frame is drawn and hold that one frame for the sum
 * of them. Where the page draws no frame it is a macrotask (`inNextFrame`).
 *
 * It is a frame drawn, not a frame's time passed: where the next frame is due
 * already (after a rest, or a long task) the page draws it at once, and the
 * wait may end within a millisecond. Work that reaches the page later than
 * the call that asked for it (a worker's script arriving) can still be ahead.
 *
 * @param {typeof globalThis} [scope] The page's global object (a stand-in in tests)
 * @returns {Promise<void>}
 */
export function yieldToFrame(scope = globalThis) {
  return new Promise(resolve => { inNextFrame(() => onNextMacrotask(resolve), scope); });
}

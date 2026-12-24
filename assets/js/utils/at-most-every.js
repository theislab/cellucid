/**
 * @fileoverview The one coalescing timer: something that changes thousands
 * of times a second is said soon after its first change, then at most once an
 * interval, and its last change is always said.
 *
 * A running total (the bytes a reader received, what a thread's caches hold)
 * changes with every request of a matrix read, tens of thousands of them.
 * Each telling is a message to another thread, a task there and whatever
 * listens to it, so telling every change takes the page's thread from the
 * person for as long as the read lasts. The teller asks here at every change;
 * the callback reads the state as it is when it runs.
 *
 * It is not a debounce (`utils/debounce.js`): a later ask joins the run
 * waiting and never pushes it back, so a change that never pauses is told all
 * the same.
 *
 * @module utils/at-most-every
 */

/**
 * `callback`, run on a later task after the first ask, and at most once every
 * `everyMs` while the asks go on; an ask is always followed by a run. The
 * function returned has:
 *
 * - `flush()`: run the one waiting now (true when one was): before a word
 *   that must not arrive ahead of it;
 * - `cancel()`: drop the run waiting (true when one was).
 *
 * @param {() => void} callback - Reads the state as it is when it runs
 * @param {number} everyMs
 * @returns {(() => void) & {flush: () => boolean, cancel: () => boolean}}
 */
export function atMostEvery(callback, everyMs) {
  if (typeof callback !== 'function') throw new TypeError('What is run at most every so often is a function.');
  if (!(Number.isFinite(everyMs) && everyMs >= 0)) throw new TypeError('An interval is a finite number of milliseconds.');
  let timer = null;
  let ranAt = -Infinity;
  const run = () => {
    timer = null;
    ranAt = performance.now();
    callback();
  };
  const ask = () => {
    if (timer !== null) return;
    // What is left of the interval: no longer than it, whatever the clock read at the last run.
    timer = setTimeout(run, Math.min(everyMs, Math.max(0, ranAt + everyMs - performance.now())));
  };
  const drop = () => {
    if (timer === null) return false;
    clearTimeout(timer);
    timer = null;
    return true;
  };
  return Object.assign(ask, {
    flush() {
      if (!drop()) return false;
      run();
      return true;
    },
    cancel: drop,
  });
}

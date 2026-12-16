/**
 * A deadline whose timer is released as soon as the work it bounds settles.
 *
 * `AbortSignal.timeout()` cannot be canceled, so its timer outlives the work
 * it bounds, and some runtimes do not keep a process alive for it. This owns an
 * ordinary timer, aborts its signal with a `TimeoutError` a turn after it
 * fires (once what reached the realm meanwhile was taken in), and
 * clears the timer on `release()`. `extend()` starts the full interval again,
 * so work that reports its progress is bounded by how long it goes without
 * any, not by how long it takes. `pause()` stops the clock (the work waits
 * on the person, whose time is not the work's silence) and `resume()` starts
 * the full interval again.
 *
 * @param {number} milliseconds
 * @param {{after?: (ms: number, callback: () => void) => () => void}} [options]
 *   `after`, the timer the deadline runs on: it calls `callback` once `ms`
 *   have passed and returns what cancels it (`setTimeout`; tests give a
 *   virtual clock's timers)
 * @returns {{ signal: AbortSignal, release: () => void, extend: () => void, pause: () => void, resume: () => void }}
 */
export function createDeadline(milliseconds, { after = afterTimeout } = {}) {
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) {
    throw new RangeError('A deadline must be a positive number of milliseconds.');
  }
  if (typeof after !== 'function') {
    throw new TypeError('A deadline timer must be a function.');
  }
  const controller = new AbortController();
  // It is judged a turn after its timer: what reached this realm while it
  // could not run (progress that extends it, the answer that ends the work)
  // waits behind the timer's tick, and is taken in first.
  const expire = () => {
    cancel = after(0, () => controller.abort(
      new DOMException('The operation timed out.', 'TimeoutError')
    ));
  };
  let cancel = after(milliseconds, expire);
  let paused = false;
  return Object.freeze({
    signal: controller.signal,
    release() {
      cancel();
    },
    extend() {
      if (controller.signal.aborted || paused) return;
      cancel();
      cancel = after(milliseconds, expire);
    },
    pause() {
      if (controller.signal.aborted || paused) return;
      paused = true;
      cancel();
    },
    resume() {
      if (controller.signal.aborted || !paused) return;
      paused = false;
      cancel = after(milliseconds, expire);
    },
  });
}

/** `setTimeout` as a timer that returns what cancels it. */
function afterTimeout(ms, callback) {
  const timer = setTimeout(callback, ms);
  return () => clearTimeout(timer);
}

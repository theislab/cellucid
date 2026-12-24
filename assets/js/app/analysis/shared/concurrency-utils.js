/**
 * Concurrency Utilities
 *
 * Small helpers for safely running asynchronous work with bounded concurrency.
 * Designed for performance-sensitive analysis flows (e.g., DE) where we want to:
 * - keep worker pools saturated
 * - avoid unbounded in-flight allocations
 *
 * @module shared/concurrency-utils
 */

import { yieldToMacrotask } from '../../../utils/yield-macrotask.js';

/**
 * Wait until a Set of in-flight promises is below a given size.
 *
 * Typical usage:
 * - add promises to a `Set`
 * - each promise removes itself from the set in `.finally()`
 * - call this helper before scheduling more work
 *
 * @template T
 * @param {Set<Promise<T>>} inFlight
 * @param {number} maxInFlight
 * @returns {Promise<void>}
 */
export async function waitForAvailableSlot(inFlight, maxInFlight) {
  if (!(inFlight instanceof Set)) {
    throw new TypeError('inFlight must be a Set of promises');
  }
  if (!Number.isSafeInteger(maxInFlight) || maxInFlight <= 0) {
    throw new TypeError('maxInFlight must be a positive safe integer');
  }

  // While we're at capacity, wait for any promise to settle.
  // Promises must remove themselves from the set in `.finally()`.
  while (inFlight.size >= maxInFlight) {
    await Promise.race(inFlight);
  }
}

/**
 * Tasks in lanes: at most `width` run at once, and where a lane is free the
 * task of the lowest rank starts next, of one rank the one asked first. So a
 * run of several pieces, each a chain of tasks, finishes its first pieces
 * before it lays out its last, and holds the arrays of few at a time.
 *
 * @param {number} width
 * @returns {<T>(rank: number, start: () => Promise<T>) => Promise<T>} Asks for a task; settles as it does
 */
export function createTaskLanes(width) {
  if (!Number.isSafeInteger(width) || width <= 0) throw new TypeError('width must be a positive safe integer');
  /** @type {Array<{rank: number, begin: () => Promise<void>}>} By rank, ascending */
  const waiting = [];
  let running = 0;
  const fill = () => {
    while (running < width && waiting.length > 0) {
      running += 1;
      void /** @type {{begin: () => Promise<void>}} */ (waiting.shift()).begin().finally(() => {
        running -= 1;
        fill();
      });
    }
  };
  return (rank, start) => new Promise((resolve, reject) => {
    const after = waiting.findIndex(task => task.rank > rank);
    waiting.splice(after === -1 ? waiting.length : after, 0, { rank, begin: async () => { try { resolve(await start()); } catch (error) { reject(error); } } });
    fill();
  });
}

/**
 * Longest stretch, in milliseconds, a cooperative analysis loop runs before it
 * hands the event loop back. Below one 60 Hz frame, so input and painting keep
 * their turn while a long gene list streams.
 */
const MAIN_THREAD_SLICE_MS = 12;

/**
 * A yield that only yields once the current slice of work has used up
 * `sliceMs`. Loops call it once per item; it costs a clock read until the slice
 * is spent, so a loop of cheap items no longer pauses on a fixed item count.
 *
 * @param {number} [sliceMs=MAIN_THREAD_SLICE_MS]
 * @returns {() => Promise<void>|undefined} Returns a promise only when it yields
 */
export function createSlicedYield(sliceMs = MAIN_THREAD_SLICE_MS) {
  if (!Number.isFinite(sliceMs) || sliceMs <= 0) {
    throw new TypeError('sliceMs must be a positive finite number');
  }
  let sliceStart = performance.now();
  return function yieldIfSliceSpent() {
    if (performance.now() - sliceStart < sliceMs) return undefined;
    // One macrotask: input, painting and queued network callbacks run first,
    // and unlike setTimeout(0) it is never clamped to 4 ms, which over a long
    // chain of yields adds up to seconds of idle time.
    return yieldToMacrotask().then(() => {
      sliceStart = performance.now();
    });
  };
}

/**
 * Work written as steps: a generator that yields wherever the thread may be
 * handed back (between its passes, and every few thousand values within one)
 * and returns its result. One implementation serves every thread: an
 * analysis worker runs it whole (`finishSteps`), the page's thread in slices
 * (`finishStepsInSlices`), and both get the same result, as the steps do the
 * same arithmetic in the same order however often they pause.
 *
 * @template T
 * @typedef {Generator<void, T, void>} Steps
 */

/**
 * Run steps to their end at once.
 *
 * @template T
 * @param {Steps<T>} steps
 * @returns {T}
 */
export function finishSteps(steps) {
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
}

/**
 * Run steps to their end on this thread, handing it back at the end of a
 * step once the slice is spent (`createSlicedYield`): no task runs longer
 * than a slice and one step, whatever the engine's speed or the machine's
 * load.
 *
 * @template T
 * @param {Steps<T>} steps
 * @param {{yieldIfSliceSpent?: () => Promise<void>|undefined, signal?: AbortSignal|null}} [options] -
 *   `yieldIfSliceSpent`, one shared by every piece of a run (a new slice by
 *   default); `signal` ends the work when it aborts, at the end of the step
 *   under way
 * @returns {Promise<T>}
 */
export async function finishStepsInSlices(steps, { yieldIfSliceSpent = createSlicedYield(), signal = null } = {}) {
  signal?.throwIfAborted();
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
    const pending = yieldIfSliceSpent();
    if (pending !== undefined) {
      await pending;
      signal?.throwIfAborted();
    }
  }
}

/**
 * Run the steps of each item on this thread, in slices of one series: the
 * thread is handed back before the first slice (the task that asked for the
 * work may have run long already), between slices, and after the last, so
 * what follows (a plot's draw) is a task of its own. An item that a run beside
 * this one finished meanwhile (`isDone`) is skipped.
 *
 * @template I, T
 * @param {I[]} items
 * @param {(item: I) => Steps<T>} stepsOf
 * @param {{isDone?: (item: I) => boolean, signal?: AbortSignal|null}} [options] -
 *   `signal` ends the work when it aborts, at the end of the step under way
 * @returns {Promise<Array<T|undefined>>} Each item's result, undefined for one skipped
 */
export async function finishEachInSlices(items, stepsOf, { isDone = () => false, signal = null } = {}) {
  const results = new Array(items.length).fill(undefined);
  if (items.length === 0) return results;
  await yieldToMacrotask();
  signal?.throwIfAborted();
  const yieldIfSliceSpent = createSlicedYield();
  for (let i = 0; i < items.length; i++) {
    if (isDone(items[i])) continue;
    results[i] = await finishStepsInSlices(stepsOf(items[i]), { yieldIfSliceSpent, signal });
  }
  await yieldToMacrotask();
  return results;
}

/** One display frame at 60 Hz, in milliseconds. */
const FRAME_MS = 1000 / 60;

/**
 * Coalesce a stream of updates to at most one delivery per frame.
 *
 * A long analysis completes thousands of items a second; an update per item
 * (a progress record, a formatted count, a partial result) costs more on this
 * thread than the item did, and nobody sees more than one per frame. `push`
 * takes a function that builds the update, so an update that is replaced
 * before its frame is never built. The latest one is delivered at once when a
 * frame has passed since the last delivery, otherwise when it has.
 *
 * @template T
 * @param {(update: T) => void} deliver
 * @param {number} [intervalMs=FRAME_MS]
 * @param {{clock?: () => number, after?: (ms: number, callback: () => void) => () => void}} [options]
 *   `clock`, the time in milliseconds (`performance.now`), and `after`, a
 *   timer that calls back after `ms` and returns what cancels it
 *   (`setTimeout`); tests give a virtual clock and its timers
 * @returns {{push: (build: () => T) => void, flush: () => void, cancel: () => void}}
 */
export function createFrameThrottle(deliver, intervalMs = FRAME_MS, {
  clock = () => performance.now(),
  after = (ms, callback) => {
    const timer = setTimeout(callback, ms);
    return () => clearTimeout(timer);
  },
} = {}) {
  if (typeof deliver !== 'function') {
    throw new TypeError('deliver must be a function');
  }
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
    throw new TypeError('intervalMs must be a positive finite number');
  }
  let lastDelivery = -Infinity;
  /** @type {(() => T)|null} */
  let pending = null;
  /** Cancels the timer of the update waiting for its frame (null: none waits). */
  let cancelTimer = null;
  const flush = () => {
    if (cancelTimer !== null) {
      cancelTimer();
      cancelTimer = null;
    }
    if (pending === null) return;
    const build = pending;
    pending = null;
    lastDelivery = clock();
    deliver(build());
  };
  return {
    push(build) {
      pending = build;
      const elapsed = clock() - lastDelivery;
      if (elapsed >= intervalMs) {
        flush();
      } else if (cancelTimer === null) {
        cancelTimer = after(intervalMs - elapsed, flush);
      }
    },
    flush,
    cancel() {
      cancelTimer?.();
      cancelTimer = null;
      pending = null;
    }
  };
}

/**
 * `count` items cut into one range a worker, as even as whole items allow:
 * every range holds one at least, so there are fewer ranges than `workers`
 * where there are fewer items.
 *
 * @param {number} count
 * @param {number} workers
 * @returns {Array<[from: number, to: number]>} In order, each up to its `to`
 */
export function evenRanges(count, workers) {
  const ranges = Math.max(1, Math.min(workers, count));
  const start = index => Math.floor((index * count) / ranges);
  return Array.from({ length: ranges }, (_, index) => [start(index), start(index + 1)]);
}

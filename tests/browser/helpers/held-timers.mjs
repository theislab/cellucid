/**
 * A page's timers of one length, held until a spec lets them run out.
 *
 * What the app does once a while has passed (a bar that hides after ten
 * seconds without a pointer) is a question of which timers it keeps armed,
 * not of the seconds: a spec that waits the seconds compares the app's timer
 * with its own on a machine that delays either. Held, the timers of that
 * length run when the spec says so, and what armed, dropped or replaced one
 * meanwhile is read from what then happens.
 *
 * @module tests/browser/helpers/held-timers
 */

/**
 * From now on every timer the page sets for exactly `delay` milliseconds is
 * held; every other timer, and one set before, runs as ever.
 *
 * @param {import('@playwright/test').Page} page
 * @param {number} delay
 */
export async function holdTimers(page, delay) {
  await page.evaluate(held => {
    /** The timers held, by their ids. @type {Map<number, () => void>} */
    const timers = new Map();
    const { setTimeout: set, clearTimeout: clear } = window;
    // The longest a browser's timer takes: its id is the page's, and it never comes.
    const NEVER = 2 ** 31 - 1;
    window.setTimeout = (callback, ms, ...args) => {
      if (ms !== held) return set(callback, ms, ...args);
      const id = set(() => {}, NEVER);
      timers.set(id, () => callback(...args));
      return id;
    };
    window.clearTimeout = id => {
      timers.delete(id);
      clear(id);
    };
    window.__heldTimers = timers;
  }, delay);
}

/**
 * The timers held now, for `runOut`.
 *
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<number[]>}
 */
export const heldTimers = page => page.evaluate(() => [...window.__heldTimers.keys()]);

/**
 * The time of the timers `ids` passes (by default of every one held now):
 * each still armed runs, once.
 *
 * @param {import('@playwright/test').Page} page
 * @param {number[]|null} [ids]
 */
export async function runOut(page, ids = null) {
  await page.evaluate(chosen => {
    for (const id of chosen ?? [...window.__heldTimers.keys()]) {
      const run = window.__heldTimers.get(id);
      if (run === undefined) continue;
      window.clearTimeout(id);
      run();
    }
  }, ids);
}

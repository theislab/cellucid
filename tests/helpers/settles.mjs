/**
 * How a promise ends, and whether it waits for held work.
 *
 * The tests that use this hold a piece of work open (a deferred they resolve
 * later) and ask that something else — a stopped action, a cancelled read —
 * ends without it, or that it does wait for it. Neither is a question of
 * time: a module imported for the first time on the way, or any other real
 * I/O, takes as long as the machine takes. So `outcomeOf` waits for the end
 * itself (one that never comes finishes no test, which the runner's stall
 * bound fails, however slow the machine), and `staysPending` asks once the
 * process is idle (`helpers/virtual-time.mjs` `settle`), when whatever could
 * have ended it without the held work has run.
 */

import { settle } from './virtual-time.mjs';

/**
 * How `promise` ends: `{value}` or `{error}`.
 *
 * @param {Promise<unknown>} promise
 * @returns {Promise<{value: unknown}|{error: unknown}>}
 */
export function outcomeOf(promise) {
  return promise.then(value => ({ value }), error => ({ error }));
}

/**
 * Whether `promise` is still pending once the process is idle: what waits
 * for held work has not ended. A test pairs this with the outcome it expects
 * once the work is released.
 *
 * @param {Promise<unknown>} promise
 * @returns {Promise<boolean>}
 */
export async function staysPending(promise) {
  let settled = false;
  promise.then(() => { settled = true; }, () => { settled = true; });
  await settle();
  return !settled;
}

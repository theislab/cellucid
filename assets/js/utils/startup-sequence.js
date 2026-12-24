/**
 * The one order of what a start puts in front of the person: the welcome
 * (the start's window, `ui/onboarding/start-window.js`) first, on every
 * ordinary visit and whenever it is called up, then, once it is closed,
 * whatever else is asked or told: the dataset's "Continue where you left
 * off?", a sample view's notices, the question an opening asks (which object
 * of an R file to open). Nothing is put on top of the welcome; nothing waits
 * when none is shown (a link, a notebook's viewer, an agent's approval).
 *
 * The start says when its welcome is up (`holdStartupFor`); everything that
 * would show itself during the start waits its turn (`afterWelcome`), and a
 * file dropped over the welcome closes it (`closeWelcome`): what its opening
 * asks or tells would wait behind it.
 *
 * @module utils/startup-sequence
 */

/** @type {Promise<void>} */
let welcomeClosed = Promise.resolve();
/** Closes the welcome that is up. @type {(() => void)|null} */
let closeShown = null;

/**
 * The welcome is up until `closed` settles: what `afterWelcome` waits for.
 * @param {Promise<unknown>} closed
 * @param {{close?: (() => void)|null}} [options] - `close`: closes it (`closeWelcome`), where it is on the screen
 */
export function holdStartupFor(closed, { close = null } = {}) {
  if (typeof closed?.then !== 'function') throw new TypeError('The welcome is held until a promise settles.');
  // A hold while another is up (the welcome shown again) waits for both.
  const before = welcomeClosed;
  welcomeClosed = Promise.all([before, Promise.resolve(closed).then(() => {}, () => {})]).then(() => {});
  if (close !== null) closeShown = close;
}

/** Close the welcome, as its own buttons do; nothing where none is up. */
export function closeWelcome() {
  const close = closeShown;
  closeShown = null;
  close?.();
}

/** Resolves once the welcome is closed (at once when none is up). */
export function afterWelcome() {
  return welcomeClosed;
}


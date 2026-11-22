/**
 * The deadline of a startup step, as the page's other measures of a wait
 * read it. A request/response step of startup (`app/startup-phase.js`) ends
 * startup when nothing has answered for `STARTUP_STEP_DEADLINE_MS`; while
 * one runs, it is the one measure of the page's wait, so an opening under
 * way (`data/opening-progress.js`) stands its own silence measure down and a
 * stall is reported once, by the deadline that ends startup.
 *
 * A step registers its deadline here for as long as it runs
 * (`whileStartupStepMeasures`); whatever measures the same silence listens
 * (`onStartupStepDeadline`).
 *
 * @module utils/startup-step-deadline
 */

import { createListenerSet } from './listener-set.js';

/** Deadline for one request/response startup step. */
export const STARTUP_STEP_DEADLINE_MS = 60_000;

/** Startup steps whose deadline is measuring the page's wait now. */
let measuring = 0;
/** @type {import('./listener-set.js').ListenerSet<[boolean]>} */
const listeners = createListenerSet('a startup step\'s deadline');

/**
 * A startup step's deadline measures the page's wait from now until the
 * returned function is called (once; a second call does nothing).
 *
 * @returns {() => void} Ends the measure
 */
export function whileStartupStepMeasures() {
  measuring += 1;
  if (measuring === 1) listeners.notify(true);
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    measuring -= 1;
    if (measuring === 0) listeners.notify(false);
  };
}

/**
 * Be told whenever a startup step's deadline starts or stops measuring the
 * page's wait; the listener hears the current state at once.
 *
 * @param {(measuring: boolean) => void} listener
 * @returns {() => void} Stops listening
 */
export function onStartupStepDeadline(listener) {
  const stop = listeners.add(listener);
  listener(measuring > 0);
  return stop;
}

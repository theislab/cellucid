/**
 * Waits on the person: a sign-in window, a consent screen, Google's file
 * picker, the question which object of an R file to open. While one is open,
 * nothing the page waits for is the network's to deliver, so a deadline
 * that measures a request's silence (a startup step, `app/startup-phase.js`)
 * stands still and starts over, whole, once the person has answered.
 *
 * Whatever asks the person registers its wait here (`whileWaitingOnPerson`),
 * for as long as it lasts; whatever measures silence listens
 * (`onWaitingOnPerson`).
 *
 * An action's dispatch waits on the person while they are asked, not on
 * work (`app/actions/dispatcher.js` `idle`): what its own code asks goes
 * through `ctx.waitOnPerson`. What code below it asks (an opening's question
 * which object to open, a sign-in window, the browser's leave to read a kept
 * file) knows no dispatch: it asks through `awaitPerson`, and the action
 * whose work it is claims it (`claimWaitsOnPerson`), so the wait is its
 * dispatch's; one nobody claims is the page's alone.
 *
 * @module utils/person-wait
 */

import { createListenerSet } from './listener-set.js';

let open = 0;
const listeners = createListenerSet('a wait on the person');

function publish(waiting) {
  listeners.notify(waiting);
}

/**
 * Hold `promise` as a wait on the person until it settles; returns it.
 *
 * @template T
 * @param {Promise<T>} promise
 * @returns {Promise<T>}
 */
export function whileWaitingOnPerson(promise) {
  if (typeof promise?.then !== 'function') throw new TypeError('A wait on the person is a promise.');
  open += 1;
  if (open === 1) publish(true);
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    open -= 1;
    if (open === 0) publish(false);
  };
  promise.then(end, end);
  return promise;
}

/**
 * Be told whenever the page starts or stops waiting on the person; the
 * listener hears the current state at once.
 *
 * @param {(waiting: boolean) => void} listener
 * @returns {() => void} Stops listening
 */
export function onWaitingOnPerson(listener) {
  const stop = listeners.add(listener);
  listener(open > 0);
  return stop;
}

/** Each action claiming the page's waits on the person now (`claimWaitsOnPerson`), the newest first. */
const claims = [];

/**
 * Claim the waits on the person asked through `awaitPerson` while `claim`
 * answers its wait for one: the action's `ctx.waitOnPerson`, or null for a
 * wait that is not its work's (an opening someone else started). The newest
 * claim is asked first. Returns the remover, which removes only this claim.
 *
 * @param {() => (<T>(answer: Promise<T>) => Promise<T>)|null} claim
 * @returns {() => void}
 */
export function claimWaitsOnPerson(claim) {
  if (typeof claim !== 'function') throw new TypeError('A claim of the waits on the person is a function.');
  claims.unshift(claim);
  return () => {
    const at = claims.indexOf(claim);
    if (at !== -1) claims.splice(at, 1);
  };
}

/**
 * Wait on the person for `answer`, asked by code no action's
 * `ctx.waitOnPerson` holds: as the wait of the action claiming it, else as
 * the page's alone (`whileWaitingOnPerson`). Settles as `answer` does.
 *
 * @template T
 * @param {Promise<T>} answer
 * @returns {Promise<T>}
 */
export function awaitPerson(answer) {
  for (const claim of claims) {
    const wait = claim();
    if (wait !== null) return wait(answer);
  }
  return whileWaitingOnPerson(answer);
}

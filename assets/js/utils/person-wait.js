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
 * whose work it is claims it, so the wait is its dispatch's; one nobody
 * claims is the page's alone.
 *
 * A claim is of the page (`claimWaitsOnPerson`: an opening, whose every
 * question is its own), of one reader (`createPersonWaitClaims`, held by a
 * reader client: a computation's long work reading through it from its
 * turn), or of the reads of the page's open dataset (`claimDatasetReads`:
 * every dispatch while its own code runs, `app/actions/dispatcher.js`). A
 * sign-in a reader's read meets is asked with that reader's claims, then,
 * for the page's dataset once it is open, the dispatches' (the reader
 * client composes them; `sources/access.js` `resolveSourceAccess`), which
 * answer before the page's: the wait is the action's whose read it is, not
 * that of another action claiming the page meanwhile. Only an opening's
 * reads, through a reader no action reads through yet, go to the page's
 * claims.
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

/**
 * A list of claims of the waits on the person, the newest first: the page's
 * (`claimWaitsOnPerson`), or one reader's. A claim answers its wait for one:
 * an action's `ctx.waitOnPerson`, or null for a wait that is not its work's
 * (an opening someone else started).
 *
 * @returns {{claim: (claim: () => (<T>(answer: Promise<T>) => Promise<T>)|null) => () => void,
 *   list: () => Array<() => (<T>(answer: Promise<T>) => Promise<T>)|null>}}
 *   `claim` adds one and returns its remover (which removes only it); `list`
 *   is the claims now, the newest first.
 */
export function createPersonWaitClaims() {
  const claims = [];
  return {
    claim(claim) {
      if (typeof claim !== 'function') throw new TypeError('A claim of the waits on the person is a function.');
      claims.unshift(claim);
      return () => {
        const at = claims.indexOf(claim);
        if (at !== -1) claims.splice(at, 1);
      };
    },
    list: () => [...claims],
  };
}

/** Each action claiming the page's waits on the person now. */
const pageClaims = createPersonWaitClaims();

/**
 * Claim the page's waits on the person asked through `awaitPerson` while
 * `claim` answers its wait for one (`createPersonWaitClaims`). The newest
 * claim is asked first. Returns the remover.
 *
 * @param {() => (<T>(answer: Promise<T>) => Promise<T>)|null} claim
 * @returns {() => void}
 */
export function claimWaitsOnPerson(claim) {
  return pageClaims.claim(claim);
}

/**
 * Each dispatch whose own code runs now (its handler, its plan, what it
 * requires; never its long work, which claims the reads it makes from its
 * turn itself), the newest first: what reads the page's open dataset meanwhile
 * reads for it.
 */
const datasetReads = createPersonWaitClaims();

/**
 * Claim the waits on the person the reads of the page's open dataset meet
 * while `claim` answers its wait for one: what the dispatcher does around a
 * dispatch's own code. Returns the remover.
 *
 * @param {() => (<T>(answer: Promise<T>) => Promise<T>)|null} claim
 * @returns {() => void}
 */
export function claimDatasetReads(claim) {
  return datasetReads.claim(claim);
}

/**
 * The claims of the reads of the page's open dataset now, the newest first
 * (`claimDatasetReads`): what the page's reader asks after its own once its
 * dataset is open.
 *
 * @returns {Array<() => (<T>(answer: Promise<T>) => Promise<T>)|null>}
 */
export function datasetReadClaims() {
  return datasetReads.list();
}

/**
 * Wait on the person for `answer`, asked by code no action's
 * `ctx.waitOnPerson` holds: as the wait of the first claim answering it,
 * `claims` (a reader's, for what one of its reads asks) before the page's,
 * else as the page's alone (`whileWaitingOnPerson`). Settles as `answer`
 * does.
 *
 * @template T
 * @param {Promise<T>} answer
 * @param {{claims?: Array<() => (<U>(answer: Promise<U>) => Promise<U>)|null>|null}} [options]
 * @returns {Promise<T>}
 */
export function awaitPerson(answer, { claims = null } = {}) {
  for (const claim of [...(claims ?? []), ...pageClaims.list()]) {
    const wait = claim();
    if (wait !== null) return wait(answer);
  }
  return whileWaitingOnPerson(answer);
}

/**
 * Sign-in steps waiting on the person: "Private file on Google Drive. [Sign
 * in to Google]", "Google sign-in expired. [Sign in again]".
 *
 * A provider that cannot go on without the person asks for a step and waits
 * on it. The step's button runs `act` inside the click, because a sign-in
 * window opens only from a click. Reads waiting on a step pause; nothing is
 * cancelled unless the person cancels. One step per account is shown at a
 * time: a second request for the same account, kind and subject joins the
 * first, so twenty parallel reads whose token expired show one "Sign in
 * again". Each request is a wait on the person (`utils/person-wait.js`:
 * the dispatch's whose action claims it, an agent's opening) until it
 * settles: a deadline measuring the network's silence stands still
 * meanwhile.
 *
 * A step under way keeps its button. Nothing can tell a sign-in window the
 * person closed from one the browser cut off from this page, so nothing is
 * claimed about it: taking the step again opens the window again, and a step
 * nobody waits for any more goes, under way or not.
 *
 * This module holds state only; `app/source-sign-in-view.js` shows it, in the
 * Session panel under the address bar and as a notification.
 *
 * @module data/sources/auth/sign-in
 */

import { awaitPerson } from '../../../utils/person-wait.js';
import { abortReason, cancel, cancelled, onAbort } from '../../../utils/abort.js';
import { createListenerSet } from '../../../utils/listener-set.js';

/**
 * @typedef {Object} SignInStep
 * @property {number} id
 * @property {'google'|'microsoft'} account
 * @property {string} kind - `sign-in`, `expired`, `more-access`, `pick`
 * @property {string} text - One short line: what is needed
 * @property {string} action - The button's label
 * @property {boolean} working - The sign-in it started is under way
 * @property {string|null} problem - Why the last attempt did not finish
 * @property {{url: string, label: string}|null} help - Where the person reads
 *   what to do about that (an administrator's approval), from the failure
 */

/**
 * What a step's action is given when the person takes it: `signal`, aborted
 * once the step ends (it succeeded, it was dismissed, nobody waits for it),
 * and `report(error)`, which says an attempt did not finish (its window never
 * answered) while the action still listens: a sign-in that finishes after
 * all still ends the step, and the button is offered again meanwhile.
 *
 * @typedef {{signal: AbortSignal, report: (error: SignInFailure) => void}} SignInAttempt
 */

/**
 * What a failed attempt of a step's action may carry beside its message:
 * `retryAction`, the button's label for the next attempt when trying the
 * same way again would only fail again ("Use another account"), and
 * `help`, `{url, label}`, the page that says what to do.
 *
 * @typedef {Error & {final?: boolean, retryAction?: string, help?: {url: string, label: string}}} SignInFailure
 */

export class SignInSteps {
  constructor() {
    /** @type {Map<number, Object>} */
    this._steps = new Map();
    this._nextId = 1;
    this._listeners = createListenerSet('the sign-in steps');
  }

  /**
   * Ask the person for a step and wait until its action succeeds.
   *
   * @param {{account: string, kind: string, subject?: string|null, text: string, action: string,
   *   act: (attempt: SignInAttempt) => Promise<unknown>, signal?: AbortSignal|null,
   *   claims?: Array<Function>|null}} request
   *   `act` runs inside the button's click; it must open any window before
   *   its first `await`. `subject`: what the step is about beyond its account
   *   and kind (the file a Google step grants): a request joins a step of
   *   the same subject only, because what `act` resolves with is about it.
   *   `claims`: the claims of the reader whose read asks (`utils/person-wait.js`
   *   `awaitPerson`), so the wait is the action's reading through it; each
   *   request joining a step waits as its own reader's.
   * @returns {Promise<unknown>} What `act` resolved with
   */
  request({ account, kind, subject = null, text, action, act, signal = null, claims = null }) {
    if (typeof act !== 'function') throw Object.assign(new TypeError('A sign-in step needs act().'), { code: 'sign-in-act' });
    if (signal?.aborted) return Promise.reject(abortReason(signal));
    let step = [...this._steps.values()]
      .find(item => item.account === account && item.kind === kind && item.subject === subject) ?? null;
    if (step === null) {
      step = {
        id: this._nextId++,
        account,
        kind,
        subject,
        text,
        action,
        act,
        working: false,
        attempt: 0,
        problem: null,
        help: null,
        retryAction: null,
        waiters: new Set(),
        ended: new AbortController(),
      };
      this._steps.set(step.id, step);
    }
    const current = step;
    const promise = new Promise((resolve, reject) => {
      const waiter = { resolve, reject, signal, stop: null };
      current.waiters.add(waiter);
      waiter.stop = onAbort(signal, () => {
        current.waiters.delete(waiter);
        reject(abortReason(signal));
        // Nobody waits any more: the step goes, and what an attempt under
        // way still listens on (a window's link) closes with it. Nothing
        // would end that attempt otherwise: a window the person closed says
        // nothing.
        if (current.waiters.size === 0 && this._steps.get(current.id) === current) {
          this._end(current);
          this._publish();
        }
      });
    });
    this._publish();
    return awaitPerson(promise, { claims });
  }

  /**
   * Take a step's action: called from the button's click handler, so the
   * sign-in popup opens inside the click. Taking it again while it is under
   * way starts another attempt (a sign-in window lost behind others comes
   * back): an earlier attempt's failure is then ignored, and whichever
   * attempt signs in first ends the step.
   *
   * @param {number} id
   */
  run(id) {
    const step = this._steps.get(id);
    if (step === undefined) return;
    const attempt = ++step.attempt;
    step.working = true;
    step.problem = null;
    step.help = null;
    const latest = () => this._steps.get(id) === step && step.attempt === attempt;
    // The person can try again: the step stays, saying what happened, what
    // to read about it, and how the next attempt differs.
    const offerAgain = error => {
      step.working = false;
      step.problem = error?.message ?? String(error);
      step.help = validHelp(error?.help);
      step.retryAction = typeof error?.retryAction === 'string' && error.retryAction.trim() !== '' ? error.retryAction : null;
      this._publish();
    };
    const report = error => {
      if (latest()) offerAgain(error);
    };
    let outcome;
    try {
      outcome = Promise.resolve(step.act({ signal: step.ended.signal, report }));
    } catch (error) {
      outcome = Promise.reject(error);
    }
    this._publish();
    outcome.then(
      value => {
        if (this._steps.get(id) !== step) return;
        this._end(step);
        for (const waiter of step.waiters) {
          waiter.stop?.();
          waiter.resolve(value);
        }
        this._publish();
      },
      error => {
        if (!latest()) return;
        if (error?.final === true) {
          this._reject(id, error);
          return;
        }
        offerAgain(error);
      }
    );
  }

  /**
   * The person dismissed the step: everything waiting on it stops.
   *
   * @param {number} id
   */
  dismiss(id) {
    this._reject(id, cancelled('user', 'Sign-in was dismissed.'));
  }

  /** @returns {SignInStep[]} */
  list() {
    return [...this._steps.values()].map(step => Object.freeze({
      id: step.id,
      account: step.account,
      kind: step.kind,
      text: step.text,
      action: step.retryAction ?? step.action,
      working: step.working,
      problem: step.problem,
      help: step.help,
    }));
  }

  /**
   * @param {(steps: SignInStep[]) => void} listener
   * @returns {() => void}
   */
  subscribe(listener) {
    return this._listeners.add(listener);
  }

  /** @private The step goes; whatever its attempts still listen for stops. */
  _end(step) {
    this._steps.delete(step.id);
    cancel(step.ended, 'closed', 'The sign-in step ended.');
  }

  /** @private */
  _reject(id, error) {
    const step = this._steps.get(id);
    if (step === undefined) return;
    this._end(step);
    for (const waiter of step.waiters) {
      waiter.stop?.();
      waiter.reject(error);
    }
    this._publish();
  }

  /** @private */
  _publish() {
    this._listeners.notify(this.list());
  }
}

/** A failure's help link when it is one: an https address and its words. */
function validHelp(help) {
  if (help === null || typeof help !== 'object') return null;
  if (typeof help.url !== 'string' || !help.url.startsWith('https://')) return null;
  if (typeof help.label !== 'string' || help.label.trim() === '') return null;
  return Object.freeze({ url: help.url, label: help.label });
}

/**
 * A failure of a step's action that ends the step (the person cannot fix it
 * by trying again: an organization's policy, a site that is not configured).
 *
 * @param {Error} error
 * @returns {Error}
 */
export function finalSignInFailure(error) {
  error.final = true;
  return error;
}

let steps = null;

/** The page's sign-in steps. */
export function getSignInSteps() {
  steps ??= new SignInSteps();
  return steps;
}

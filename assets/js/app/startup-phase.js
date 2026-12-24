/**
 * @fileoverview One owner for the network awaits of application startup.
 *
 * Startup is a chain of awaits on servers the application does not control: a
 * health endpoint, a dataset catalog, opening the startup dataset (its
 * metadata, field lists and the embedding its first view draws), and the
 * published default session a sample advertises.
 * The interface is built before the sample catalog is awaited (its request
 * goes out first; startup awaits its answer just before loading the default
 * sample it names), so the data controls are live — and can replace that
 * choice or that load — for the whole of it.
 * Each of them can stall without failing, and a stalled await leaves the page
 * waiting forever with nothing saying which request it is waiting on.
 *
 * Every such await runs through this owner, which
 *
 * - publishes the phase it belongs to as `data-startup-phase` on the root
 *   element, so a stalled page says where it stopped; and
 * - for the request/response phases, bounds the await with a deadline and
 *   hands the operation a signal that the deadline aborts, so a request that
 *   never answers ends startup through the terminal failure surface with an
 *   error naming the phase and the URL.
 *
 * A deadline counts only the network's time: while the page waits on the
 * person (a sign-in window, Google's file picker, which object of an R file
 * to open: `utils/person-wait.js`), it stands still, and it starts over,
 * whole, once the person has answered. A sign-in that takes minutes is not a
 * stalled request.
 *
 * Every request of a dataset's files bounds itself (`formats/io/byte-source.js`:
 * a request that stalls is made again, then fails naming its URL), so a step
 * that reads a dataset passes `progress` and its deadline measures silence,
 * not duration: it fires only when nothing at all has arrived for a whole
 * deadline, which no working read does, and says which reads were open
 * (`pending`).
 *
 * While a step's deadline runs, it is the one measure of the page's wait:
 * the opening under way stands its own silence measure down
 * (`utils/startup-step-deadline.js`, which `data/opening-progress.js`
 * reads), so a stall is reported once, by the deadline that ends startup.
 *
 * The positions and interface phases are published but not deadline-bound:
 * their duration scales with the dataset (a large embedding over a slow link
 * legitimately takes minutes), so a wall-clock limit there would fail a
 * startup that is progressing.
 *
 * @module app/startup-phase
 */

import { onAbort } from '../utils/abort.js';
import { createDeadline } from '../utils/deadline.js';
import { onWaitingOnPerson } from '../utils/person-wait.js';
import { promiseWithResolvers } from '../utils/promise-resolvers.js';
import { STARTUP_STEP_DEADLINE_MS, whileStartupStepMeasures } from '../utils/startup-step-deadline.js';
import { ContractError, failureText } from '../utils/errors.js';

/**
 * Phases in startup order. `ready` is published once the startup dataset has
 * loaded, or a choice the user made while it loaded has replaced it.
 */
const STARTUP_PHASES = Object.freeze([
  'sign-in',
  'health',
  'catalog',
  'ui',
  'dataset',
  'positions',
  'session',
  'ready'
]);

/** `code` carried by the error a step raises when its deadline elapses. */
export const STARTUP_STALL_CODE = 'startup-stalled';

/** `kind` of that error: the category analytics publish it by (`analytics/schema.js`). */
export const STARTUP_STALL_KIND = 'STARTUP_STALLED';

const PHASE_DESCRIPTIONS = Object.freeze({
  'sign-in': 'completing GitHub sign-in',
  health: 'checking the data server',
  catalog: 'reading the dataset catalog',
  dataset: 'opening the dataset (its metadata, field lists and the embedding its first view draws)',
  positions: 'loading cell positions',
  ui: 'building the interface',
  session: 'reading the published default session',
  ready: 'running'
});

function requirePhase(phase) {
  if (!STARTUP_PHASES.includes(phase)) {
    throw new ContractError('startup-phase-unknown', `Unknown startup phase ${JSON.stringify(phase)}.`);
  }
  return phase;
}

/**
 * @param {string} phase
 * @param {string} target - URL (or named endpoint) the step was waiting on
 * @param {number} deadlineMs
 * @param {{silence?: boolean, pending?: string|null, doing?: string|null}} [details] - `silence`:
 *   the deadline measured time without progress; `pending`: what was being
 *   read when it elapsed; `doing`: what the step does, where its phase's
 *   description is too general (a data link opens a file, not a catalog)
 * @returns {Error}
 */
function createStartupStallError(phase, target, deadlineMs, { silence = false, pending = null, doing = null } = {}) {
  const seconds = deadlineMs / 1000;
  const error = new Error(
    `Startup stalled while ${doing ?? PHASE_DESCRIPTIONS[requirePhase(phase)]}: ` +
    (silence
      ? `nothing arrived from ${target} for ${seconds} s`
      : `${target} did not answer within ${seconds} s`) +
    (pending === null || pending === '' ? '.' : `, while reading ${pending}.`)
  );
  error.name = 'TimeoutError';
  error.code = STARTUP_STALL_CODE;
  error.kind = STARTUP_STALL_KIND;
  error.phase = phase;
  error.target = target;
  error.pending = pending;
  return error;
}

/**
 * @param {{ root: { dataset: Record<string, string> }, deadlineMs?: number,
 *   after?: (ms: number, callback: () => void) => () => void,
 *   personWaits?: (listener: (waiting: boolean) => void) => () => void }} options
 *   `after`: the timer a step's deadline runs on (`createDeadline`; real
 *   timers by default, a virtual clock's in tests); `personWaits`: the
 *   subscription to the page's waits on the person, which hears the current
 *   state at once (`onWaitingOnPerson` by default)
 */
export function createStartupPhaseOwner(options) {
  if (
    options === null ||
    typeof options !== 'object' ||
    options.root === null ||
    typeof options.root !== 'object' ||
    options.root.dataset === null ||
    typeof options.root.dataset !== 'object'
  ) {
    throw new ContractError('startup-phase-root',
      'Startup phase owner requires the root element whose dataset it publishes.'
    );
  }
  const { root } = options;
  const deadlineMs = options.deadlineMs ?? STARTUP_STEP_DEADLINE_MS;
  const personWaits = options.personWaits ?? onWaitingOnPerson;
  if (typeof personWaits !== 'function') {
    throw new ContractError('startup-phase-waits', 'Startup phase owner person waits must be a subscription.');
  }
  if (!Number.isSafeInteger(deadlineMs) || deadlineMs <= 0) {
    throw Object.assign(new RangeError('Startup step deadline must be a positive integer.'), { code: 'startup-step-deadline' });
  }
  const lifetime = new AbortController();
  let currentPhase = null;

  const enter = phase => {
    currentPhase = requirePhase(phase);
    root.dataset.startupPhase = currentPhase;
  };

  return Object.freeze({
    get phase() {
      return currentPhase;
    },

    /** Publish a phase whose awaits are not deadline-bound. */
    enter,

    /**
     * Run one request/response startup await under the deadline.
     *
     * The operation receives a signal that the deadline (or the end of
     * startup) aborts; it passes that signal to its fetches. An operation
     * that does not observe it is still raced against the deadline, so the
     * step ends either way.
     *
     * A step whose work grows with the data (opening a linked file reads
     * as much of it as its first view needs) passes `progress`: a
     * subscription to evidence that bytes are still arriving. Each report
     * restarts the deadline, so the step stalls only when nothing arrives
     * for a whole interval, however long the step takes.
     *
     * @template T
     * @param {string} phase
     * @param {string} target - URL or named endpoint, used in the stall error
     * @param {(signal: AbortSignal) => Promise<T>|T} operation
     * A step's `pending` names what it is waiting for when its deadline
     * elapses (the reads still open), for the stall error.
     *
     * `doing` names what the step does where its phase's description is
     * too general, for the stall error.
     *
     * @param {{progress?: (onProgress: () => void) => () => void, pending?: () => string|null, doing?: string|null}} [options]
     * @returns {Promise<T>}
     */
    async step(phase, target, operation, { progress = null, pending = null, doing = null } = {}) {
      enter(phase);
      if (typeof target !== 'string' || target.length === 0) {
        throw new ContractError('startup-step-target', 'A startup step must name what it waits on.');
      }
      if (typeof operation !== 'function') {
        throw new ContractError('startup-step-operation', 'A startup step requires an operation.');
      }
      if (progress !== null && typeof progress !== 'function') {
        throw new ContractError('startup-step-progress', 'A startup step progress source must be a subscription.');
      }
      if (pending !== null && typeof pending !== 'function') {
        throw new ContractError('startup-step-pending', 'A startup step pending description must be a function.');
      }
      if (doing !== null && (typeof doing !== 'string' || doing.trim() === '')) {
        throw new ContractError('startup-step-doing', 'A startup step names what it does in words.');
      }
      const stallError = () => createStartupStallError(phase, target, deadlineMs, {
        silence: progress !== null,
        pending: pending?.() ?? null,
        doing,
      });
      const deadline = createDeadline(deadlineMs, { after: options.after });
      const stopProgress = progress === null ? null : progress(() => deadline.extend());
      // The person's time is not the network's: the deadline stands still.
      const stopPersonWaits = personWaits(waiting => (waiting ? deadline.pause() : deadline.resume()));
      const signal = AbortSignal.any([lifetime.signal, deadline.signal]);
      const { promise: stalled, reject: stall } = promiseWithResolvers();
      const stopStalling = onAbort(deadline.signal, () => stall(stallError()));
      const work = Promise.resolve().then(() => operation(signal));
      // Whichever loses the race is still observed, never unhandled.
      stalled.catch(() => {});
      work.catch(() => {});
      // This deadline measures the page's wait now (`onStartupStepDeadline`).
      const endMeasure = whileStartupStepMeasures();
      try {
        return await Promise.race([work, stalled]);
      } catch (error) {
        // A fetch the deadline aborted rejects with its own abort error; the
        // stall is the cause worth reporting.
        if (deadline.signal.aborted && !lifetime.signal.aborted) {
          throw stallError();
        }
        throw error;
      } finally {
        stopProgress?.();
        stopPersonWaits();
        deadline.release();
        stopStalling();
        endMeasure();
      }
    },

    /**
     * Publish why startup did not show what it was opened for, as
     * `data-startup-failure` on the root element: a program that holds the
     * page where nobody sees it (`cellucid mcp --headless`) reads there what
     * the failure's card tells a person.
     *
     * @param {unknown} error
     */
    fail(error) {
      root.dataset.startupFailure = failureText(error);
    },

    /** End startup: abort whatever startup request is still open. */
    retire(reason) {
      lifetime.abort(reason);
    }
  });
}

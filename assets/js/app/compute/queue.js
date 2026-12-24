/**
 * @fileoverview The queue of computations of the page: one runs, the others
 * wait in the order they joined.
 *
 * A **run** is what one request computes: a method's action with the
 * actions it needs first (Leiden clusters with neighbors), a result made
 * again because its values were asked for and are not in this browser, or
 * a search (`search.js`: what a plot gesture asks before it dispatches a
 * step, which records, stores and lands nothing). The steps of one run
 * share its place in the queue (a **ticket**), so they are never
 * interleaved with another run and the engine keeps one chain of programs
 * warm for them (`run.js` holds it on the ticket).
 *
 * The queue computes nothing and knows no method: it says whose turn it is,
 * carries Cancel to the run it names, and tells what is running and
 * waiting as plain data (`state()`, the events of `subscribe`), which the
 * Compute rows, the Computed list and `compute.list` read. The running
 * run is a `CancellableJob` (`app/jobs/cancellable-job.js`): its one
 * notification with Cancel, its plan line the run's price. A run that ends
 * with something left for the person to do (its result was not shown) says
 * so in that notification, with the button its owner gave (`offer`).
 *
 * How far a run has come is its elapsed time over its price (the engine
 * prices a chain from what its programs cost on this machine), a step at a
 * time: a step that outlasts its price stays just short of done.
 *
 * @module app/compute/queue
 */

import { CancellableJob } from '../jobs/cancellable-job.js';
import { getOpeningProgress } from '../../data/opening-progress.js';
import { cancel, cancelled, isCancellation, onAbort } from '../../utils/abort.js';
import { markReported } from '../../utils/errors.js';
import { createListenerSet } from '../../utils/listener-set.js';
import { promiseWithResolvers } from '../../utils/promise-resolvers.js';
import { upperFirst } from '../../utils/text-case.js';

/** Progress is told at most this often. */
const PROGRESS_EVERY_MS = 200;

/** The share of its price a step under way is shown as having done at most. */
const STEP_MOST = 0.99;

/**
 * The share of the rounds' work behind from which their time says what is left: before it a gang's code warms up and
 * the starts that ended are the short ones, so the price says it better.
 */
const ROUNDS_TELL = 0.1;

/**
 * What is left of the rounds of a program under way, by the time they took
 * so far: `left(round)`, handed each round it says (`numerics/engine/gang.js`
 * `Progress`), answers the milliseconds left of them where a new round
 * begins, and null where it says nothing new: within a round, before a
 * tenth of their work is behind (`ROUNDS_TELL`), and of a program whose
 * rounds do not say how much of it is.
 *
 * @param {() => number} [now]
 * @returns {(round: import('../../numerics/engine/gang.js').Progress['round']) => number|null}
 */
export function roundsLeft(now = () => performance.now()) {
  /** The first round told of: what was behind it, and when. */
  let first = null;
  let last = null;
  return round => {
    if (round === null || round.behind === null || round.at === last) return null;
    last = round.at;
    const at = { behind: round.behind, ms: now() };
    first ??= at;
    return at.behind - first.behind >= ROUNDS_TELL ? ((at.ms - first.ms) / (at.behind - first.behind)) * (1 - at.behind) : null;
  };
}

/**
 * @typedef {Object} RunStep - One method of a run, as the queue shows it
 * @property {string} method
 * @property {string} title
 * @property {'asked'|'needs'|'other cells'|'out of date'} why
 * @property {number|null} ms - The time it is expected to take (`price-said.js` `expectedMs`; null: not known)
 * @property {boolean} [reuse] - Its result is kept: it computes nothing
 */

/**
 * @param {{now?: () => number, makeJob?: (options: object) => CancellableJob}} [options]
 */
export function createComputeQueue({ now = () => performance.now(), makeJob = options => new CancellableJob(options) } = {}) {
  /** The tickets, the running one first. */
  const tickets = [];
  const listeners = createListenerSet('the computations');
  let nextId = 1;
  let snapshot = null;
  let timer = null;
  /** Resolved whenever the queue empties. */
  let idle = [];

  /** A run's steps as the queue holds them: each waiting, or reused when its result is kept. */
  const stepsOf = steps => steps.map(step => ({ method: step.method, title: step.title, why: step.why, ms: step.ms ?? null, state: step.reuse === true ? 'reused' : 'waiting' }));

  function changed(kind, ticket, extra = {}) {
    snapshot = null;
    listeners.notify({ kind, run: describe(ticket), ...extra });
  }

  function describe(ticket) {
    const place = tickets.indexOf(ticket) + 1;
    const { progress, remainingMs } = progressOf(ticket);
    return Object.freeze({
      id: ticket.id,
      place: place === 0 ? null : place,
      state: ticket.running ? 'running' : 'queued',
      kind: ticket.kind,
      method: ticket.method.id,
      title: ticket.method.title,
      family: ticket.method.family,
      origin: ticket.origin,
      steps: Object.freeze(ticket.steps.map(step => Object.freeze({ method: step.method, title: step.title, why: step.why, state: step.state }))),
      step: ticket.step,
      phase: ticket.phase,
      round: ticket.round,
      progress,
      remainingMs,
      price: ticket.price,
    });
  }

  /**
   * How far a ticket has come by its steps' times, and what is left: a step
   * waiting takes its price, one under way what its run last said is left of
   * it (`say`, `left`), its price until then. One that has outlasted that
   * says nothing of what is left of it.
   */
  function progressOf(ticket) {
    if (!ticket.running) return { progress: null, remainingMs: null };
    let total = 0;
    let done = 0;
    let outlasted = false;
    for (const [index, step] of ticket.steps.entries()) {
      if (step.state === 'reused') continue;
      if (step.ms === null) return { progress: null, remainingMs: null };
      total += step.ms;
      if (step.state === 'done') done += step.ms;
      else if (index === ticket.step && ticket.stepStartedAt !== null) {
        const spent = now() - ticket.stepStartedAt;
        outlasted = spent > step.ms;
        done += Math.min(spent, step.ms * STEP_MOST);
      }
    }
    if (!(total > 0)) return { progress: null, remainingMs: null };
    return { progress: Math.min(1, done / total), remainingMs: outlasted ? null : Math.max(0, total - done) };
  }

  function tick() {
    const running = tickets[0];
    if (running === undefined || !running.running) return;
    const { progress, remainingMs } = progressOf(running);
    const doing = running.phase ?? upperFirst(running.steps[running.step ?? 0]?.title ?? running.method.title);
    running.job?.step(running.round === null ? doing : `${doing} · ${running.round}`)
      .reached(progress === null ? null : progress * 100, remainingMs);
    changed('progress', running);
  }

  function start() {
    const next = tickets[0];
    if (next === undefined) {
      if (timer !== null) clearInterval(timer);
      timer = null;
      for (const resolve of idle.splice(0)) resolve();
      return;
    }
    if (next.running) return;
    next.running = true;
    next.job = makeJob({
      title: upperFirst(next.method.title),
      plan: next.price?.words ?? null,
      // Whoever asked for the run is told why it failed (its action's refusal): the job adds no notice of its own.
      failureNotice: false,
      // Cancel on the job's notification is the run's Cancel.
      onCancel: () => next.cancel({ pressed: true }),
    });
    timer ??= setInterval(tick, PROGRESS_EVERY_MS);
    changed('started', next);
    next.turn.resolve();
  }

  /** A ticket leaves the queue, with how it ended: failed, by what `error`, where one was thrown. */
  function leave(ticket, outcome, message, error = null) {
    const at = tickets.indexOf(ticket);
    if (at < 0) return;
    const described = { ...describe(ticket) };
    tickets.splice(at, 1);
    ticket.ended = outcome;
    ticket.removeAbort();
    if (ticket.job !== null) {
      if (outcome === 'done' && ticket.kind === 'search') {
        ticket.job.succeed();
      } else if (outcome === 'done') {
        const { sentence, line } = ticket.told ?? { sentence: `${upperFirst(ticket.method.title)} computed`, line: null };
        const offered = ticket.job.succeed(sentence, { line, action: ticket.offer, notice: ticket.told !== null });
        // What it offers is about the dataset shown: the next one opened withdraws it.
        if (offered !== null) {
          const { job } = ticket;
          getOpeningProgress().untilNextOpening(offered);
          ticket.told?.whileTrue?.(() => job.withdraw(offered));
        }
      }
      else if (outcome === 'cancelled') ticket.job.cancel({ pressed: ticket.pressed });
      else ticket.job.fail(new Error(message ?? 'The computation failed.'), message ?? undefined);
    }
    // One that never ran is told it never will.
    ticket.turn.reject(ticket.controller.signal.reason ?? cancelled('user', 'The computation was stopped.'));
    snapshot = null;
    listeners.notify({ kind: 'ended', run: Object.freeze({ ...described, place: null }), outcome, ...(outcome === 'failed' ? { message: message ?? 'The computation failed.', error } : {}) });
    start();
  }

  return Object.freeze({
    /**
     * The ticket of a run: the one already held under `key` (a later step
     * of the same run), else a new one at the end of the queue.
     *
     * @param {Object} run
     * @param {unknown} run.key - What the steps of one run share (an action chain's record), or null for a run of one step
     * @param {'action'|'make'|'search'} run.kind
     * @param {{id: string, title: string, family: string}} run.method - The method asked for (a search's title: what it
     *   is, `resolution search`)
     * @param {string} run.origin
     * @param {RunStep[]} run.steps
     * @param {object|null} run.price
     */
    join({ key, kind, method, origin, steps, price }) {
      const held = key === null ? undefined : tickets.find(ticket => ticket.key === key);
      if (held !== undefined) return held.handle;
      const controller = new AbortController();
      const turn = promiseWithResolvers();
      // A ticket that leaves before its turn rejects it; nobody may be waiting.
      turn.promise.catch(() => {});
      const ticket = {
        id: `run-${nextId++}`, key, kind, method, origin, price,
        steps: stepsOf(steps),
        step: null, phase: null, round: null, stepStartedAt: null, running: false, job: null, ended: null, offer: null, told: null,
        /** Whether Cancel was asked of the run: its card then says it was canceled, where one whose dataset closed just goes. */
        pressed: false,
        controller, turn, removeAbort: () => {}, handle: null,
        cancel: ({ pressed = false } = {}) => {
          if (ticket.ended !== null || controller.signal.aborted) return false;
          ticket.pressed = pressed;
          cancel(controller, 'user', 'The computation was stopped.');
          return true;
        },
      };
      // A run stopped while it waits leaves at once; a running one leaves when its work has ended (its owner says so).
      ticket.removeAbort = onAbort(controller.signal, () => { if (!ticket.running) leave(ticket, 'cancelled'); });
      const failing = error => {
        if (ticket.job?.showsCard === true && !isCancellation(error)) markReported(error);
      };
      /** The step under way has `ms` left from now; answers whether there is one, and `ms` is known. */
      const setLeft = ms => {
        const step = ticket.ended === null && ticket.step !== null ? ticket.steps[ticket.step] : null;
        if (step === null || ms === null || ticket.stepStartedAt === null) return false;
        step.ms = now() - ticket.stepStartedAt + ms;
        return true;
      };
      ticket.handle = Object.freeze({
        id: ticket.id,
        /** Aborts when the run is cancelled. */
        signal: controller.signal,
        /** What its owner keeps with the run (the engine's chain). */
        held: {},
        /** Resolves when the run is the running one; rejects when it is stopped before. */
        turn: () => turn.promise,
        /** The read owner of its fills (the job's id), once it runs. */
        get owner() { return ticket.job?.id ?? ticket.id; },
        /** The step `index` is under way, doing `phase`. */
        begin(index, phase = null) {
          if (ticket.ended !== null) return;
          if (ticket.step !== index) ticket.stepStartedAt = now();
          ticket.step = index;
          ticket.steps[index].state = 'running';
          ticket.phase = phase;
          ticket.round = null;
          changed('progress', ticket);
        },
        /** The steps before `index` that never ran had their results already: the run starts at `index`. */
        passed(index) {
          if (ticket.ended !== null) return;
          for (const step of ticket.steps.slice(0, index)) if (step.state === 'waiting') step.state = 'reused';
        },
        /**
         * The run's price and its steps' times, once its plan made them: a run that joined before it could be
         * priced (one whose reference opens on its ticket) is shown unpriced until then.
         * @param {object} price
         * @param {RunStep[]} steps
         */
        priced(price, steps) {
          if (ticket.ended !== null) return;
          ticket.price = price;
          ticket.steps = stepsOf(steps);
          ticket.job?.setPlan(price?.words ?? null);
          changed('progress', ticket);
        },
        /**
         * What is being done now, a few words, and which of its rounds it is in (`iteration 4 of 10`), where it goes in
         * rounds, with what is left of the step where its rounds say it (`roundsLeft`). A new round alone is told
         * with the run's progress (`tick`), however many pass in between.
         */
        say(phase, round = null, leftMs = null) {
          if (ticket.ended !== null) return;
          ticket.round = round;
          setLeft(leftMs);
          if (ticket.phase === phase) return;
          ticket.phase = phase;
          changed('progress', ticket);
        },
        /**
         * What is left of the step under way, once its run knows it: a method whose first part sizes its second
         * was priced before either was known (`price.js` `secondPartOf`).
         */
        left(ms) {
          if (setLeft(ms)) changed('progress', ticket);
        },
        /** The step `index` is done (`reused`: its result was found kept). */
        done(index, { reused = false } = {}) {
          if (ticket.ended !== null) return;
          ticket.steps[index].state = reused ? 'reused' : 'done';
          if (ticket.step === index) {
            ticket.step = null;
            ticket.stepStartedAt = null;
            ticket.phase = null;
            ticket.round = null;
          }
          changed('progress', ticket);
        },
        /**
         * What is left for the person to do about the run's result once it is done (`{label, run}`: Show,
         * for a result that was not shown): the button of the notification the run ends with.
         */
        offer(action) {
          if (ticket.ended === null) ticket.offer = action;
        },
        /**
         * What came of the run that a person must hear of once it is done (a correction: what the next steps read
         * now), however short the run was: `line`, the one line its notification shows, in a few words, and `sentence`,
         * all of it, behind the card's (i) and to a screen reader. The last step says it: null takes back what a step
         * before it said. `whileTrue(withdraw)`: called once its card stands with a button (which nothing else
         * closes), to call `withdraw` when what it says stops being so.
         *
         * @param {{sentence: string, line: string, whileTrue?: ((withdraw: () => void) => void)|null}|null} told
         */
        tell(told) {
          if (ticket.ended === null) ticket.told = told;
        },
        /** Stop the run; `pressed` when its Cancel was asked for, not when whoever asked for the run went away. */
        cancel: ticket.cancel,
        /**
         * It has failed, and ends (`fail`) once its workers are free: whoever asked for it hears the error before that,
         * and does not say it again where its card is going to.
         */
        failing,
        /** The run is over: it leaves the queue and the next one starts. Ending twice is ending once. */
        end(outcome, message = null) {
          leave(ticket, outcome, message);
        },
        /** Ends the run as its error says: stopped, or failed with one sentence. */
        fail(error) {
          if (isCancellation(error)) {
            leave(ticket, 'cancelled');
            return;
          }
          failing(error);
          leave(ticket, 'failed', error?.marked ?? error?.message ?? String(error), error);
        },
        get ended() { return ticket.ended !== null; },
      });
      tickets.push(ticket);
      changed('queued', ticket);
      start();
      return ticket.handle;
    },
    /** What is running and waiting (the same object while nothing changed). */
    state() {
      snapshot ??= Object.freeze({ runs: Object.freeze(tickets.map(describe)) });
      return snapshot;
    },
    /** Be told after every change: `{kind: 'queued'|'started'|'progress'|'ended', run, outcome?, message?, error?}`. */
    subscribe(listener) {
      return listeners.add(listener);
    },
    /** Cancel of the run at `place` (1 is the running one; null: the running one). False when none is there. */
    cancel(place = null) {
      const ticket = tickets[(place ?? 1) - 1];
      return ticket === undefined ? false : ticket.cancel({ pressed: true });
    },
    /** Cancel of the run `id`. False when it is not in the queue. */
    cancelRun(id) {
      const ticket = tickets.find(each => each.id === id);
      return ticket === undefined ? false : ticket.cancel({ pressed: true });
    },
    /** Resolves once nothing runs or waits. */
    whenIdle() {
      return tickets.length === 0 ? Promise.resolve() : new Promise(resolve => { idle.push(resolve); });
    },
    /** Stop every run and the progress clock (the page's teardown). */
    close() {
      for (const ticket of [...tickets]) {
        ticket.cancel();
        leave(ticket, 'cancelled');
      }
      if (timer !== null) clearInterval(timer);
      timer = null;
      idle = [];
    },
  });
}

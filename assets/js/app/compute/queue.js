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
import { formatPercent } from '../../utils/format-units.js';
import { createListenerSet } from '../../utils/listener-set.js';
import { promiseWithResolvers } from '../../utils/promise-resolvers.js';
import { upperFirst } from '../../utils/text-case.js';

/** Progress is told at most this often. */
const PROGRESS_EVERY_MS = 200;

/** The share of its price a step under way is shown as having done at most. */
const STEP_MOST = 0.99;

/**
 * @typedef {Object} RunStep - One method of a run, as the queue shows it
 * @property {string} method
 * @property {string} title
 * @property {'asked'|'needs'|'out of date'} why
 * @property {number|null} ms - Its priced time (null: not known)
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
      progress,
      remainingMs,
      price: ticket.price,
    });
  }

  /** How far a ticket has come by its steps' prices, and what is left. */
  function progressOf(ticket) {
    if (!ticket.running) return { progress: null, remainingMs: null };
    let total = 0;
    let done = 0;
    for (const [index, step] of ticket.steps.entries()) {
      if (step.state === 'reused') continue;
      if (step.ms === null) return { progress: null, remainingMs: null };
      total += step.ms;
      if (step.state === 'done') done += step.ms;
      else if (index === ticket.step && ticket.stepStartedAt !== null) done += Math.min(now() - ticket.stepStartedAt, step.ms * STEP_MOST);
    }
    if (!(total > 0)) return { progress: null, remainingMs: null };
    return { progress: Math.min(1, done / total), remainingMs: Math.max(0, total - done) };
  }

  function tick() {
    const running = tickets[0];
    if (running === undefined || !running.running) return;
    const { progress } = progressOf(running);
    if (running.job !== null) {
      const words = running.phase ?? upperFirst(running.steps[running.step ?? 0]?.title ?? running.method.title);
      running.job.step(progress === null ? words : `${words} · ${formatPercent(progress * 100)}`);
    }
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
      // A search computes nothing to keep: its title says what it finds (`finding …`).
      title: next.kind === 'search' ? upperFirst(next.method.title) : `Computing ${next.method.title}`,
      plan: next.price?.words ?? null,
      // Whoever asked for the run is told why it failed (its action's refusal): the job adds no notice of its own.
      failureNotice: false,
      // Cancel on the job's notification is the run's Cancel.
      onCancel: () => next.cancel(),
    });
    timer ??= setInterval(tick, PROGRESS_EVERY_MS);
    changed('started', next);
    next.turn.resolve();
  }

  /** A ticket leaves the queue, with how it ended. */
  function leave(ticket, outcome, message) {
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
        const offered = ticket.job.succeed(`${upperFirst(ticket.method.title)} computed`, ticket.offer === null ? {} : { action: ticket.offer });
        // What it offers is about the dataset shown: the next one opened withdraws it.
        if (offered !== null) getOpeningProgress().untilNextOpening(offered);
      }
      else if (outcome === 'cancelled') ticket.job.cancel();
      else ticket.job.fail(new Error(message ?? 'The computation failed.'), message ?? undefined);
    }
    // One that never ran is told it never will.
    ticket.turn.reject(ticket.controller.signal.reason ?? cancelled('user', 'The computation was stopped.'));
    snapshot = null;
    listeners.notify({ kind: 'ended', run: Object.freeze({ ...described, place: null }), outcome, ...(outcome === 'failed' ? { message: message ?? 'The computation failed.' } : {}) });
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
     *   finds, `finding …`)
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
        step: null, phase: null, stepStartedAt: null, running: false, job: null, ended: null, offer: null,
        controller, turn, removeAbort: () => {}, handle: null,
        cancel: () => {
          if (ticket.ended !== null || controller.signal.aborted) return false;
          cancel(controller, 'user', 'The computation was stopped.');
          return true;
        },
      };
      // A run stopped while it waits leaves at once; a running one leaves when its work has ended (its owner says so).
      ticket.removeAbort = onAbort(controller.signal, () => { if (!ticket.running) leave(ticket, 'cancelled'); });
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
        /** What is being done now, a few words. */
        say(phase) {
          if (ticket.ended !== null || ticket.phase === phase) return;
          ticket.phase = phase;
          changed('progress', ticket);
        },
        /** The step `index` is done (`reused`: its result was found kept). */
        done(index, { reused = false } = {}) {
          if (ticket.ended !== null) return;
          ticket.steps[index].state = reused ? 'reused' : 'done';
          if (ticket.step === index) {
            ticket.step = null;
            ticket.stepStartedAt = null;
            ticket.phase = null;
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
        cancel: ticket.cancel,
        /** The run is over: it leaves the queue and the next one starts. Ending twice is ending once. */
        end(outcome, message = null) {
          leave(ticket, outcome, message);
        },
        /** Ends the run as its error says: stopped, or failed with one sentence. */
        fail(error) {
          if (isCancellation(error)) leave(ticket, 'cancelled');
          else leave(ticket, 'failed', error?.marked ?? error?.message ?? String(error));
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
    /** Be told after every change: `{kind: 'queued'|'started'|'progress'|'ended', run, outcome?, message?}`. */
    subscribe(listener) {
      return listeners.add(listener);
    },
    /** Stop the run at `place` (1 is the running one; null: the running one). False when none is there. */
    cancel(place = null) {
      const ticket = tickets[(place ?? 1) - 1];
      return ticket === undefined ? false : ticket.cancel();
    },
    /** Stop the run `id`. False when it is not in the queue. */
    cancelRun(id) {
      const ticket = tickets.find(each => each.id === id);
      return ticket === undefined ? false : ticket.cancel();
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

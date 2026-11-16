/**
 * @fileoverview A method's action, computed: what `compute.<method>` does
 * from its dispatch to its step, and how a result is made again when its
 * values are asked for and are not in this browser.
 *
 * The action layer applies an action that prepares in stages
 * (`app/actions/dispatcher.js`); each stage of a method is here, the same
 * for every method (`implementationOf`):
 *
 * - **requires**: the methods to run first (`resolve.js`: a graph the
 *   dataset lacks, one a computation made that is out of date). Each is an
 *   action of its own, with its own step; the run they are one request of
 *   shares one place in the queue.
 * - **plan** (short, in order with every other action): the cells, the
 *   inputs, the keys and the recipe, resolved against one state, and the
 *   state domains that were read for them (the step records those alone).
 *   Nothing is claimed or written.
 * - **prepare** (long, holds no state): the run waits for its turn
 *   (`queue.js`), claims the result in the dataset's computed store (one
 *   kept under the recipe is found and nothing is computed), runs the
 *   method's programs on the run's chain (`worker-pool/kernel-run.js`), the
 *   reader handing each input over and taking each output where the workers
 *   hold it, and finishes the result's record.
 * - **the handler** (milliseconds): one mount (`computed-data.js` `land`)
 *   and the outcome the step keeps.
 *
 * **Show when done** shows the result only to someone still where they were
 * when they asked (`landing.js` `attention`, `undisturbed`): what the person
 * looked at is remembered at the action's first stage, and judged in the
 * handler. A result held back lands as one not asked to be shown; its
 * outcome says so (`shown: false`) and the run's notification offers Show.
 * A step applied again in its place, or replayed in the history that holds
 * it, shows what its record says it showed.
 *
 * **One chain a run.** When a run's first method starts, the queue's
 * ticket opens one engine chain for every method the run was forecast to
 * compute, so a later method reads an earlier one's arrays where they lie.
 * A method whose plan, made when its turn comes, is not what was forecast
 * (the person changed what it reads meanwhile) runs on a chain of its own
 * and reads its inputs from the store.
 *
 * **Stopped, or failed, at any stage, nothing is left:** no step, the
 * write taken back (`computedAbort`), the chain closed, and the cells its
 * plan told the reader let go (`settleScopes`: once no method's action is
 * under way, every plan has its result or ended without one). Steps a run
 * already landed stay: each is a result of its own. What ends a run is said
 * in one sentence a person can act on.
 *
 * **A step applied again in its place** (a deleted step's dependant,
 * `meta.rewrite`) never computes: its result is found kept, or mounted as
 * the step recorded it to be made on first need; one whose inputs differ
 * now, so that it would be another result, is refused there and the step
 * kept, flagged.
 *
 * @module app/compute/run
 */

import { ActionRefused } from '../actions/dispatcher.js';
import { awaitWithSignal, cancellationKind, isCancellation, onAbort, throwIfAborted } from '../../utils/abort.js';
import { formatCountOf } from '../../utils/format-units.js';
import { upperFirst } from '../../utils/text-case.js';
import { PLACES, placePath } from '../ui/place-names.js';
import { openChain } from '../worker-pool/kernel-run.js';
import { arraysOf, emptyFill } from './chain.js';
import { indexOf } from './computed-value.js';
import { elementsOf, summaryOf } from './methods/define-method.js';
import { METHODS, PUSHED_METHOD, citeText, methodOf } from './methods/index.js';
import { chainOf, noteBeside, noteLanded, priceOfPlans, pricePlans } from './price.js';
import { planSignature } from './resolve.js';

/** The method an action type is of, or null. */
const methodOfAction = type => METHODS.find(method => method.action === type) ?? null;

/** `text` ending as a sentence does. */
const sentence = text => (/[.!?]$/.test(text) ? text : `${text}.`);

/** A failure of a stage as one sentence, the cause kept. */
function refusal(words, code, cause) {
  const error = new ActionRefused(words, { code });
  error.cause = cause;
  return error;
}

/**
 * @param {{
 *   actions: ReturnType<typeof import('../actions/dispatcher.js').createActionDispatcher>,
 *   computed: ReturnType<typeof import('./computed-data.js').createComputedData>,
 *   queue: ReturnType<typeof import('./queue.js').createComputeQueue>,
 *   resolver: ReturnType<typeof import('./resolve.js').createResolver>,
 *   getAdapter: () => (object|null),
 *   getHistory: () => (object|null),
 *   pushes: ReturnType<typeof import('./pushes.js').createPushes>,
 *   landing: ReturnType<typeof import('./landing.js').createLanding>,
 *   showLater: (id: string) => void,
 * }} owners - `pushes`: who stores an array a notebook pushed again (`make` hands a result of the method `pushed` to it);
 *   `showLater(id)`: shows the result `id` as its row's buttons do (what the notification of a run not shown offers)
 */
export function createComputeRun({ actions, computed, queue, resolver, getAdapter, getHistory, pushes, landing, showLater }) {
  /**
   * The runs whose first action answered what it requires and whose ticket
   * is not ended: `{meta, signal, method, plans, ticket}`. The dispatches of
   * one run name one chain record (`meta.chain`), the same object.
   */
  const runs = new Set();
  /** The ticket of each dispatch that prepares alone, by its meta. */
  const alone = new Map();
  /** The results being made for a ticket's own step, by id: their making runs inside it, not behind it. */
  const inside = new Map();
  /** The makings that wait for their turn, by result: `take(ticket)` has one run inside a run that reads its result. */
  const waiting = new Map();
  /** What the person looked at when a dispatch with Show when done was asked (`landing.js` `attention`), by its meta. */
  const asks = new WeakMap();

  const runOfChain = chain => {
    if (chain === null) return null;
    for (const run of runs) if (run.meta.chain === chain) return run;
    return null;
  };

  // -------------------------------------------------------------------------
  // The engine chain a ticket holds

  /** Close the chain a ticket holds, when it holds one. */
  async function closeEngine(held) {
    const engine = held.engine ?? null;
    held.engine = null;
    if (engine !== null) await engine.chain.close();
  }

  /** Open one chain for `plans` (each computes; a feed names an earlier one of them). */
  async function openEngine(held, plans) {
    const planned = chainOf(plans.map(plan => ({ ...plan, reuse: false })));
    const chain = await openChain(planned.steps);
    held.engine = {
      chain,
      entries: plans.map((plan, at) => ({ signature: planSignature(plan), plan, steps: planned.methods[at] })),
      outputs: new Map(),
    };
  }

  /**
   * Ends a ticket once its work under way has ended and its chain is closed, so the next run finds the
   * workers free. A dispatch stopped from outside ends at once, while its step still runs to its next
   * checkpoint: the chain is closed after that.
   */
  function endTicket(ticket, error = undefined) {
    if (ticket.ended) return;
    const finish = () => (error === undefined ? ticket.end('done') : ticket.fail(error));
    const close = () => closeEngine(ticket.held).then(finish, finish);
    (ticket.held.work ?? Promise.resolve()).then(close, close);
  }

  /** `work` as the work a ticket has under way. */
  function working(ticket, work) {
    ticket.held.work = work;
    return work;
  }

  /** The inputs of `plan` the reader hands over (not made by `entry`'s chain), each `[role, input]`. */
  const handed = (plan, feeds) => Object.entries(plan.inputs).filter(([role]) => feeds[role] === undefined);

  /**
   * Compute `plan` on the ticket's chain and store it under `write`.
   *
   * @returns {Promise<Object>} The result's record
   */
  async function computeAndStore(ticket, plan, write, signal, { store = true } = {}) {
    const adapter = getAdapter();
    const { held } = ticket;
    const signature = planSignature(plan);
    const notMade = feeds => handed(plan, feeds).map(([, input]) => input.from.result).filter(id => typeof id === 'string' && computed.statusOf(id)?.made !== true);
    let entry = held.engine?.entries[0]?.signature === signature && notMade(held.engine.entries[0].plan.feeds).length === 0 ? held.engine.entries.shift() : null;
    if (entry === null) {
      await closeEngine(held);
      const forecast = held.forecast ?? [];
      held.forecast = [];
      // What it reads of a result whose values are not here is made first, inside this run.
      const follows = forecast.length > 0 && planSignature(forecast[0]) === signature && notMade(forecast[0].feeds).length === 0;
      if (!follows) {
        for (const id of new Set(notMade({}))) {
          // A making of it that waits behind this run is run inside it: neither then waits for the other.
          waiting.get(id)?.(ticket);
          inside.set(id, ticket);
          try {
            await computed.make(id, { signal });
          } finally {
            inside.delete(id);
          }
        }
        await closeEngine(held);
      }
      await openEngine(held, follows ? forecast : [{ ...plan, feeds: {} }]);
      entry = held.engine.entries.shift();
    }
    const { chain, outputs } = held.engine;
    const startedAt = performance.now();
    let engineMs = 0;
    let made = null;
    const summaries = [];
    for (const at of entry.steps.steps) {
      /** @type {Record<string, (target: object, stop: AbortSignal|null) => Promise<unknown>>} */
      const inputs = {};
      /** The parts of each graph this step is handed, filled by one read of it. */
      const graphs = new Map();
      for (const fill of entry.steps.fills.filter(each => each.step === at)) {
        const input = plan.inputs[fill.role];
        if (input.slot === 'obsm') {
          inputs[fill.input] = (target, stop) => {
            ticket.say(`Reading ${input.key}`);
            return adapter.fillObsmRows(input.key, {
              scope: plan.scope.digest, ...(input.columns === null ? {} : { columns: input.columns }), target, signal: stop, owner: ticket.owner,
            });
          };
        } else {
          let graph = graphs.get(fill.role);
          if (graph === undefined) {
            graph = { targets: {}, filled: null };
            graphs.set(fill.role, graph);
          }
          const reading = graph;
          inputs[fill.input] = (target, stop) => {
            reading.targets[fill.part] = target;
            // The engine asks for a step's inputs in one task: every part is named before the read starts.
            reading.filled ??= Promise.resolve().then(() => {
              ticket.say(`Reading ${input.key}`);
              return adapter.fillGraph(input.key, { scope: plan.scope.digest, check: 'symmetric', targets: reading.targets, signal: stop, owner: ticket.owner });
            });
            return reading.filled;
          };
        }
      }
      for (const empty of entry.steps.empties.filter(each => each.step === at)) inputs[empty.input] = emptyFill;
      const ran = await chain.run(at, { inputs, signal, onProgress: () => ticket.say(upperFirst(plan.method.title)) });
      outputs.set(at, ran.outputs);
      summaries.push(ran.summary);
      engineMs += ran.made.ms;
      made = ran.made;
    }
    if (!store) return null;
    ticket.say('Storing the result');
    const context = {
      resolved: plan.resolved, shape: plan.shape, keys: plan.keys, summaries,
      inputs: Object.fromEntries(Object.entries(plan.inputs).map(([role, input]) => [role, { key: input.key, columns: input.columns }])),
      arrays: arraysOf(entry.steps, at => outputs.get(at)),
    };
    const stored = [];
    try {
      for (const spec of elementsOf(plan.method, context)) stored.push(await adapter.computedPut(write, spec, { signal }));
      const about = Object.fromEntries(plan.method.outputs.map((output, at) => [output.role, stored[at].about]));
      const record = await adapter.computedFinish(write, {
        recipe: plan.recipe, method: plan.method.id, summary: summaryOf(plan.method, { ...context, about }),
        made: { ms: performance.now() - startedAt, workers: made.workers, transport: made.transport, memoryBits: made.memoryBits },
      });
      noteBeside(plan.method.id, plan.shape.cells, performance.now() - startedAt - engineMs);
      return record;
    } catch (error) {
      if (isCancellation(error) || signal?.aborted) throw error;
      throw refusal(`${upperFirst(plan.method.title)} was computed, and its result could not be stored in this browser: ${sentence(error?.message ?? String(error))} Free space in ${placePath(PLACES.session, PLACES.openData, PLACES.stored)} › Manage…, then run it again.`, 'not-stored', error);
    }
  }

  /** What ended a run's work, as the one sentence its action is refused with; a cancellation of the run's own is kept as it is. */
  function ended(error, plan, signal) {
    if (error instanceof ActionRefused) return error;
    if (isCancellation(error)) {
      // The run's own Stop, its dataset closed: said by whoever stopped it.
      if (signal?.aborted || cancellationKind(error) !== 'superseded') return error;
      return refusal(`${upperFirst(plan.method.title)} stopped: the cells were read again while it was computed. Run it again.`, 'superseded', error);
    }
    return refusal(`${upperFirst(plan.method.title)} stopped before it finished: ${sentence(error?.message ?? String(error))} Nothing was added; run it again.`, 'failed', error);
  }

  /**
   * The result of `plan`, kept: found under its recipe, else computed and
   * stored. Stopped or failed, what it wrote is taken back.
   */
  async function keptResult(ticket, plan, signal, index) {
    const adapter = getAdapter();
    if (adapter === null) throw new ActionRefused('The dataset this was started on is no longer open.', { code: 'unavailable' });
    ticket.begin(index);
    throwIfAborted(signal);
    const claim = await adapter.computedClaim(plan.id);
    if (claim.record !== undefined) {
      // Kept already: what was forecast to be read from it in the chain is read from the store.
      await closeEngine(ticket.held);
      ticket.held.forecast = [];
      ticket.done(index, { reused: true });
      return claim.record;
    }
    try {
      const record = await computeAndStore(ticket, plan, claim.write, signal);
      ticket.done(index);
      return record;
    } catch (error) {
      await adapter.computedAbort(claim.write).catch(() => {});
      throw ended(error, plan, signal);
    }
  }

  /** A result as the `computed` value holds one, from its plan and its kept record. */
  function mountedResult(plan, record, asked) {
    return {
      id: plan.id, method: plan.method.id, asked, recipe: plan.recipe,
      elements: plan.method.outputs.map(output => {
        const kept = record.elements.find(element => element.slot === output.slot && element.key === plan.keys[output.role]);
        if (kept === undefined) throw new TypeError(`The kept result ${plan.id} holds no ${output.slot}['${plan.keys[output.role]}'].`);
        return { slot: kept.slot, key: kept.key, modality: kept.modality ?? null, role: kept.role, structure: output.structure, digest: kept.digest, about: kept.about };
      }),
      summary: record.summary ?? null,
    };
  }

  // -------------------------------------------------------------------------
  // The stages of a method's action

  /** The ticket of a dispatch's prepare: its run's, or one of its own. */
  function ticketOf(meta, plan) {
    const run = runOfChain(meta.chain);
    if (run !== null) {
      if (run.ticket === null) {
        const { methodMs } = pricePlans(run.plans);
        run.ticket = queue.join({
          key: run, kind: 'action', method: run.method, origin: meta.origin, price: priceOfPlans(run.plans),
          steps: run.plans.map((each, at) => ({ method: each.method.id, title: each.method.title, why: each.why, ms: methodMs[at], reuse: each.reuse })),
        });
        run.ticket.held.forecast = run.plans.filter(each => !each.reuse);
      }
      return run.ticket;
    }
    const { methodMs } = pricePlans([plan]);
    const ticket = queue.join({
      key: null, kind: 'action', method: plan.method, origin: meta.origin, price: priceOfPlans([plan]),
      steps: [{ method: plan.method.id, title: plan.method.title, why: 'asked', ms: methodMs[0], reuse: false }],
    });
    alone.set(meta, ticket);
    return ticket;
  }

  /** The place of `plan` among a ticket's steps: the first of its method not done yet. */
  function stepOf(ticket, plan) {
    const steps = queue.state().runs.find(run => run.id === ticket.id)?.steps ?? [];
    const at = steps.findIndex(step => step.method === plan.method.id && step.state !== 'done' && step.state !== 'reused');
    return at < 0 ? Math.max(0, steps.length - 1) : at;
  }

  // A run ends with its last action: when the action asked for is done or failed, when an action it
  // needed first failed (the action asked for then never starts), or when it is stopped before it starts.
  const unsubscribe = actions.subscribe(event => {
    if (event.kind !== 'done' && event.kind !== 'failed') return;
    const own = alone.get(event.meta);
    if (own !== undefined) {
      alone.delete(event.meta);
      endTicket(own, event.kind === 'failed' ? event.error : undefined);
      return;
    }
    for (const run of runs) {
      const outer = run.meta === event.meta;
      if (!outer && !(event.kind === 'failed' && event.meta.chain !== null && event.meta.chain === run.meta.chain)) continue;
      endRun(run, event.kind === 'failed' ? event.error : undefined);
      return;
    }
  });

  function endRun(run, error = undefined) {
    if (!runs.delete(run)) return;
    run.removeAbort();
    if (run.ticket !== null) endTicket(run.ticket, error);
  }

  /**
   * Whether a result asked to be shown is shown at its landing: to someone
   * still where they were when they asked. A recorded step applied again
   * (in its place, or by a replay of steps this history holds) shows what
   * its record says it showed; a replay of steps recorded elsewhere finds no
   * record here and shows what its steps asked.
   */
  function showsAtLanding(meta) {
    const history = getHistory();
    const recorded = meta.rewrite !== null
      ? history?.active?.steps.get(meta.rewrite)
      : meta.replayOf === null ? undefined : history?.allTrackers().find(tracker => tracker.id === meta.replayOf.tracker)?.steps.get(meta.replayOf.step);
    if (recorded?.outcome?.shown === false) return false;
    if (meta.rewrite !== null) return true;
    const asked = asks.get(meta);
    return asked === undefined || landing.undisturbed(asked);
  }

  /** The ticket a dispatch's work ran on, or null when it took no turn. */
  const ticketWith = meta => alone.get(meta) ?? runOfChain(meta.chain)?.ticket ?? null;

  /** A step applied again in its place: found kept, or as the step recorded it; never computed. */
  async function preparedAgain(planned, meta) {
    const adapter = getAdapter();
    const claim = await adapter.computedClaim(planned.id);
    if (claim.record !== undefined) return { result: mountedResult(planned, claim.record, planned.asked), made: true };
    await adapter.computedAbort(claim.write);
    let recorded = null;
    try {
      // The value's shape: a `computed` value holds no array, so its shape is the value, read at once.
      const before = getHistory()?.shapeAt(meta.rewrite, 'computed') ?? null;
      recorded = before === null ? null : indexOf(before).byId.get(planned.id) ?? null;
    } catch {
      // The step is not one of the history in use: nothing says what its result held.
    }
    if (recorded === null) {
      throw new ActionRefused(`${upperFirst(planned.method.title)} would be computed from other inputs here than when its step was recorded, and a step applied again in its place computes nothing: run it again.`, { code: 'not-applicable', type: planned.method.action });
    }
    return { result: recorded, made: false };
  }

  /** Whether the scopes plans told are being waited to be let go (`settleScopes`). */
  let settling = false;

  /**
   * Hand the scopes plans told the reader back once no method's action is
   * under way: each then has its result stored (its cells are kept beside
   * it) or ended without one (stopped while it waited, refused, failed),
   * and the computed store lets go of what nothing names.
   */
  function settleScopes() {
    if (settling) return;
    settling = true;
    void actions.whenPrepared().then(() => {
      settling = false;
      const told = resolver.takeToldScopes();
      return told.length === 0 ? undefined : getAdapter()?.releaseScopes(told);
    }).catch(() => {});
  }

  /** The implementation of `compute.<method>` (`dispatcher.provide`'s handler and stages). */
  function implementationOf(method) {
    const version = actions.catalog.get(method.action).version;
    return {
      async requires(params, { signal, meta }) {
        settleScopes();
        if (params.show === true && meta.rewrite === null) asks.set(meta, landing.attention());
        const plans = await resolver.runPlans(method, params, { signal });
        const first = plans.slice(0, -1).filter(plan => !plan.reuse);
        if (first.length === 0 || meta.rewrite !== null) return first.map(plan => ({ type: plan.method.action, params: plan.params }));
        // One run: the actions this one needs first prepare on its ticket.
        const run = { meta, signal, method, plans, ticket: null, removeAbort: () => {} };
        runs.add(run);
        run.removeAbort = onAbort(signal, () => endRun(run, signal.reason));
        // An action it needs first that ends before it starts tells nobody: once nothing prepares, the run is over.
        void actions.whenPrepared().then(() => endRun(run));
        return first.map(plan => ({ type: plan.method.action, params: plan.params }));
      },

      async plan(params, { signal, meta }) {
        settleScopes();
        const plans = await resolver.runPlans(method, params, { signal, asIs: true });
        const plan = plans[plans.length - 1];
        const needs = plans.slice(0, -1).filter(each => !each.reuse);
        if (needs.length > 0) {
          // What it needs first was to be there by now (`requires`): it is refused, not computed here.
          throw new ActionRefused(`${upperFirst(method.title)} needs ${needs[0].method.title} first, and ${needs.length === 1 ? 'it is' : 'they are'} not there.`, { code: 'requirement-missing', type: method.action });
        }
        const mounted = indexOf(computed.value()).byId.get(plan.id);
        return {
          ...plan,
          // What the dispatcher narrows the step's recorded inputs to.
          reads: plan.reads,
          asked: { type: method.action, v: version, params },
          again: meta.rewrite !== null,
          // Its result is shown already with every element it writes and its values are here: nothing is to be computed.
          shown: plan.reuse && mounted !== undefined && mounted.elements.length === method.outputs.length ? mounted : null,
        };
      },

      async prepare(planned, { signal, meta }) {
        if (planned.again) return preparedAgain(planned, meta);
        const prepared = await (async () => {
          if (planned.shown !== null) return { result: planned.shown, made: true };
          const ticket = ticketOf(meta, planned);
          const both = AbortSignal.any([signal, ticket.signal]);
          try {
            await awaitWithSignal(ticket.turn(), both);
            const index = stepOf(ticket, planned);
            ticket.passed(index);
            const record = await working(ticket, keptResult(ticket, planned, both, index));
            return { result: mountedResult(planned, record, planned.asked), made: true };
          } catch (error) {
            // Its ticket ends with its dispatch (the events above); a run stopped while it waits has left already.
            throw both.aborted && !isCancellation(error) ? both.reason : error;
          }
        })();
        // A camera gesture under way is recorded only once it settles: it is ended and recorded now, as before a
        // move of the history, so the landing finds it among what was done since the run was asked. (A selection
        // gesture under way is not ended: the landing asks the viewer for it, `landing.js` `undisturbed`.)
        if (asks.has(meta)) await actions.settle();
        return prepared;
      },

      async handler(params, { planned, prepared, signal, heavy, meta }) {
        const startedAt = performance.now();
        const asked = params.show === true;
        const shown = asked && prepared.made && showsAtLanding(meta);
        await computed.land({ result: prepared.result }, { show: shown, signal, heavy });
        noteLanded(performance.now() - startedAt);
        // Held back from someone doing something else: the run's notification offers what its row does.
        if (asked && prepared.made && !shown) ticketWith(meta)?.offer({ label: 'Show', run: () => showLater(planned.id) });
        const summary = prepared.result.summary ?? {};
        return {
          result: planned.id,
          name: planned.name,
          arrays: method.outputs.map(output => ({ slot: output.slot, key: planned.keys[output.role] })),
          ...summary,
          notes: prepared.result.summary === null ? [] : method.diagnostics(summary),
          ...(planned.followed.length === 0 ? {} : { followed: planned.followed.join(' ') }),
          ...(asked ? { shown } : {}),
          cite: citeText(method),
        };
      },
    };
  }

  // -------------------------------------------------------------------------
  // A result made again from its recipe

  /**
   * Make the result `target.id` from its recipe (`computed-data.js`
   * `provide`): after the results it was computed from that are not here,
   * in one run of the queue, or inside the run that reads it.
   */
  async function make(target, { heavy = null } = {}) {
    const within = inside.get(target.id) ?? null;
    // An array a notebook pushed is no method's to compute: it is stored again from the step that pushed it
    // (`pushes.js` `make`), which takes no turn in the queue.
    if (target.method === PUSHED_METHOD.id) return pushes.make(target, { signal: within?.signal ?? null });
    const plans = await resolver.recipePlans(target, target.recipeOf, { signal: within?.signal ?? null });
    const method = methodOf(target.method);
    if (within !== null) return makePlans(within, plans, within.signal, null);
    const price = priceOfPlans(plans);
    if (typeof heavy === 'function') await heavy({ ms: price.ms, bytes: price.downloadBytes, what: `computes ${method.title} again (${formatCountOf(price.cells, 'cell')})` });
    const { methodMs } = pricePlans(plans);
    const ticket = queue.join({
      key: null, kind: 'make', method, origin: 'page', price,
      steps: plans.map((plan, at) => ({ method: plan.method.id, title: plan.method.title, why: plan.why, ms: methodMs[at], reuse: false })),
    });
    let host = null;
    try {
      host = await Promise.race([ticket.turn().then(() => null), new Promise(resolve => { waiting.set(target.id, resolve); })]);
    } catch (error) {
      waiting.delete(target.id);
      throw error;
    }
    waiting.delete(target.id);
    if (host !== null) {
      // A run that reads this result has its turn: it is made inside that run, and its own place is given up.
      ticket.end('done');
      return makePlans(host, plans, host.signal, null);
    }
    try {
      await working(ticket, makePlans(ticket, plans, ticket.signal, 0));
      endTicket(ticket);
    } catch (error) {
      endTicket(ticket, error);
      throw error;
    }
    return undefined;
  }

  /** Compute the plans of a making on a ticket: each stored unless it is kept, one a later plan reads computed all the same. */
  async function makePlans(ticket, plans, signal, firstStep) {
    const adapter = getAdapter();
    if (adapter === null) throw new ActionRefused('The dataset this result is of is no longer open.', { code: 'unavailable' });
    const writes = [];
    try {
      for (const plan of plans) {
        throwIfAborted(signal);
        const claim = await adapter.computedClaim(plan.id);
        writes.push(claim.write ?? null);
      }
      if (writes[writes.length - 1] === null) return;
      // A kept result a plan that computes reads in the chain is computed again for it, and not stored again.
      const computes = plans.map(() => false);
      for (let at = plans.length - 1; at >= 0; at--) {
        computes[at] = writes[at] !== null || plans.some((later, index) => index > at && computes[index] && Object.values(later.feeds).some(feed => feed.method === at));
      }
      const chosen = plans.map((plan, at) => ({ plan, at })).filter(({ at }) => computes[at]);
      const position = new Map(chosen.map(({ at }, index) => [at, index]));
      const run = chosen.map(({ plan }) => ({ ...plan, feeds: Object.fromEntries(Object.entries(plan.feeds).map(([role, feed]) => [role, { method: position.get(feed.method), output: feed.output }])) }));
      await closeEngine(ticket.held);
      ticket.held.forecast = run;
      for (const [index, plan] of run.entries()) {
        const { at } = chosen[index];
        if (firstStep !== null) ticket.begin(firstStep + at);
        try {
          await computeAndStore(ticket, plan, writes[at], signal, { store: writes[at] !== null });
        } catch (error) {
          throw ended(error, plan, signal);
        }
        writes[at] = null;
        if (firstStep !== null) ticket.done(firstStep + at);
      }
    } catch (error) {
      for (const write of writes) if (write !== null) await adapter.computedAbort(write).catch(() => {});
      throw error;
    } finally {
      await closeEngine(ticket.held);
    }
  }

  return Object.freeze({
    implementationOf,
    make,
    /** The method an action type is of, or null. */
    methodOfAction,
    /** Forget every run and stop hearing the actions (the page's teardown). */
    close() {
      unsubscribe();
      for (const run of [...runs]) endRun(run);
      alone.clear();
    },
  });
}

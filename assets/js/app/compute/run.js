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
 * An embedding a view that showed none takes at its landing (the first one
 * computed for a file with no embedding) is shown whether or not it was
 * asked: the outcome says `shown: true`, and no Show is offered.
 *
 * **What a run reads** is handed over by the reader, one fill a kind of
 * input (`INPUT_KINDS`): a latent space's rows, a graph's, a labeling's
 * codes, a gene column's flags, the gene families of the genes, the
 * elements of a result read; each fill's answer (a labeling's categories,
 * the cells a column has no value for) is the kernel's to read beside its
 * arrays (`filled`).
 * A step applied again in its place, or replayed in the history that holds
 * it, shows what its record says it showed.
 *
 * **The expression matrix** is read as a stream while its programs run (a
 * pass, `data/anndata/reader/matrix-pass.js`): when the chain opens, the
 * reader says the entries of each of its majors, which the stream is cut
 * by (`price.js` `passesOf`), and fills it block by block during the step,
 * with the scope row of each pass row beside it where the pass is in
 * another order than the scope. A pass over the genes a selection marks
 * reads that column's var positions first (`resolve.js` `selectedGenes`),
 * which a program that is told its genes is handed too (`positions`); a
 * plan whose pass reads a selection an earlier plan of the run makes opens
 * its chain once that one is stored, with every plan after it. The cells'
 * stored totals the values normalise by (the recipe's `totals`) are read
 * beside the matrix. What the reader read (its entries, the whole numbers
 * a float32 rounds) is the kernel's in `filled`, and a run that read
 * values it cannot compute from (`kernel.ended`) is refused with them, no
 * result landing. A pass whose store was read again since its cut was
 * made ends the run, as any read of cells read again does. Its result's record says what making it
 * again costs (`made.remakeMs`, the price with nothing kept), which is how
 * the computed store weighs it against others when it makes room.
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
import { PLACES, placePath } from '../../words/place-names.js';
import { openChain } from '../worker-pool/kernel-run.js';
import { fillHandoff } from '../../numerics/engine/handoff.js';
import { ELEMENT_SLOTS, geneAxisOfSlot, matrixPath, matrixValue, presentedRef } from '../../data/anndata/element-slots.js';
import { canonicalEmbeddingId, defaultColumns, expressionMatrixName } from '../../data/data-mapping.js';
import { arraysOf, arraysRead, emptyFill } from './chain.js';
import { elementKey, indexOf } from './computed-value.js';
import { elementsOf, summaryOf } from './methods/define-method.js';
import { METHODS, PUSHED_METHOD, methodOf, recipeOutcome } from './methods/index.js';
import { notCountsSentence } from './methods/shared.js';
import { chainOf, fillKindOf, matrixRoleOf, noteAction, noteFill, noteLanded, noteStored, passGenesOf, priceOfPlans, pricePlans, remakeMsOf } from './price.js';
import { showsElement } from './landing.js';
import { planSignature, selectedGenes } from './resolve.js';
import { STRUCTURES } from './structures.js';

/** The method an action type is of, or null. */
const methodOfAction = type => METHODS.find(method => method.action === type) ?? null;

/**
 * Where one engine chain of a run's plans stops: before the first plan
 * whose pass reads the genes of a selection an earlier plan of the chain
 * makes (its cut needs that selection's genes, which are known once it is
 * stored). The plans from there on wait for a chain of their own (`later`),
 * a feed from a plan before it read from the store instead.
 *
 * @param {Array<import('./resolve.js').MethodPlan>} plans - Of one chain, in order; a feed names an earlier one by its index
 * @returns {{now: Array<import('./resolve.js').MethodPlan>, later: Array<import('./resolve.js').MethodPlan>}}
 */
export function chainSplit(plans) {
  const passFed = plan => matrixRoleOf(plan) !== null && [...passGenesOf(plan).values()].some(({ genes }) => genes !== null && plan.feeds[genes] !== undefined);
  const cut = plans.findIndex((plan, at) => at > 0 && passFed(plan));
  if (cut < 0) return { now: plans, later: [] };
  return {
    now: plans.slice(0, cut),
    later: plans.slice(cut).map(plan => ({
      ...plan,
      feeds: Object.fromEntries(Object.entries(plan.feeds).filter(([, feed]) => feed.method >= cut).map(([role, feed]) => [role, { ...feed, method: feed.method - cut }])),
    })),
  };
}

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
 *   activeLayout: () => (string|null),
 * }} owners - `pushes`: who stores an array a notebook pushed again (`make` hands a result of the method `pushed` to it);
 *   `showLater(id)`: shows the result `id` as its row's buttons do (what the notification of a run not shown offers);
 *   `activeLayout()`: the embedding the view in focus shows (its canonical id), null when it shows none
 */
export function createComputeRun({ actions, computed, queue, resolver, getAdapter, getHistory, pushes, landing, showLater, activeLayout }) {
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
  /**
   * What a dispatch spends of its own (`ActionTime`), by its meta, measured from its first stage to its result landed
   * so that a price counts it (`price.js` `noteAction`).
   */
  const actionTimes = new WeakMap();

  const runOfChain = chain => {
    if (chain === null) return null;
    for (const run of runs) if (run.meta.chain === chain) return run;
    return null;
  };

  // -------------------------------------------------------------------------
  // What a dispatch spends of its own

  /**
   * What a dispatch of a method spends besides what is not its own or is
   * priced apart: from its first stage to its result landed (what a person
   * waits for from Run; its step is recorded after), less its wait
   * for its turn, the actions it needs first (each measures its own), a
   * result made inside it, the wait for the pool's workers to start, its
   * steps on the chain (their fills among them), storing and landing. What
   * is left is its stages, spent by every run whatever its size: its plans
   * resolved, its result claimed, the reader's plan of its pass and the
   * positions of the genes it reads, its answer read, the history's
   * reading of its inputs. `beforeChainMs`: what of it came before it
   * opened its chain (null: it ran on a chain an earlier action opened).
   *
   * @typedef {{from: number, apartMs: number, needsFrom: number|null, beforeChainMs: number|null, computed: boolean}} ActionTime
   */

  /** A dispatch's time from `from` to now, counted as not its own (`ActionTime`); none for a run with no dispatch. */
  const apart = (time, from) => {
    if (time !== null) time.apartMs += performance.now() - from;
  };

  // -------------------------------------------------------------------------
  // The engine chain a ticket holds

  /** Close the chain a ticket holds, when it holds one. */
  async function closeEngine(held) {
    const engine = held.engine ?? null;
    held.engine = null;
    if (engine !== null) await engine.chain.close();
  }

  /**
   * Open one chain for `plans` (each computes; a feed names an earlier one
   * of them). A plan that reads the matrix is cut by its majors, which the
   * reader says first, at the genes of each pass (`selected`: the var
   * positions of each gene selection it reads). The genes of a selection
   * an earlier plan of the chain makes are not known before that plan is
   * stored: the chain stops before such a plan, and it waits with the plans
   * after it (`held.forecast`), its feeds from the plans before read from
   * the store.
   */
  async function openEngine(held, plans, signal, owner, time) {
    const adapter = getAdapter();
    const { now, later } = chainSplit(plans);
    held.forecast = later;
    const opened = await Promise.all(now.map(async plan => {
      const role = matrixRoleOf(plan);
      if (role === null) return { ...plan, reuse: false };
      const path = matrixPath(/** @type {any} */ (plan.inputs[role]));
      const genes = plan.facts.geneCount;
      /** @type {Record<string, Int32Array|null>} By gene selection read: its var positions (null: every gene). */
      const selected = {};
      for (const input of plan.method.inputs.filter(each => each.kind === 'genes')) {
        const read = plan.inputs[input.role];
        selected[input.role] = read.key === null ? null : await selectedGenes(adapter, read, genes, signal);
      }
      const majors = {};
      for (const [key, pass] of passGenesOf(plan)) {
        majors[key] = await adapter.matrixPassMajors(path, { scope: plan.scope.digest, genes: pass.genes === null ? null : selected[pass.genes], signal, owner });
      }
      // The selection's genes are what the chain is cut by: a plan made for another count is cut by these.
      const marked = Object.values(selected).find(positions => positions !== null);
      const shape = marked === undefined ? plan.shape : { ...plan.shape, genesSelected: marked.length };
      return { ...plan, shape, reuse: false, majors, selected };
    }));
    const planned = chainOf(opened);
    const opening = performance.now();
    if (time !== null) time.beforeChainMs = opening - time.from - time.apartMs;
    const chain = await openChain(planned.steps);
    // What it waited for the pool's workers to start is the chain's price's `startMs`, not the dispatch's own.
    apart(time, opening);
    held.engine = {
      chain,
      plans: opened,
      entries: opened.map((plan, at) => ({ signature: planSignature(plan), plan, at, steps: planned.methods[at] })),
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
  async function computeAndStore(ticket, plan, write, signal, { store = true, time = null } = {}) {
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
          const making = performance.now();
          try {
            await computed.make(id, { signal });
          } finally {
            inside.delete(id);
            apart(time, making);
          }
        }
        await closeEngine(held);
      }
      await openEngine(held, follows ? forecast : [{ ...plan, feeds: {} }], signal, ticket.owner, time);
      entry = held.engine.entries.shift();
    }
    const { chain, outputs, plans: opened } = held.engine;
    const startedAt = performance.now();
    let made = null;
    const summaries = [];
    /** What each fill answered (a labeling's categories, the cells a result read has no value for), by input role and part. */
    const filled = {};
    for (const at of entry.steps.steps) {
      /** @type {Record<string, (target: object, stop: AbortSignal|null) => Promise<unknown>>} */
      const inputs = {};
      /** The parts of each graph this step is handed, filled by one read of it. */
      const graphs = new Map();
      /**
       * By kind of fill (`fillKindOf`): the step's fills of it under way, timed together from the first asked to the
       * last answered, as the price counts them (`price.js` `besideMs`): a step asks for its inputs at once.
       * @type {Map<string, {elements: number, from: number, pending: number}>}
       */
      const timing = new Map();
      const timed = (kind, elements, read) => {
        let batch = timing.get(kind);
        if (batch === undefined) timing.set(kind, batch = { elements: 0, from: performance.now(), pending: 0 });
        batch.elements += elements;
        batch.pending++;
        return read().then(answer => {
          if (--batch.pending === 0) {
            timing.delete(kind);
            noteFill(kind, batch.elements, performance.now() - batch.from);
          }
          return answer;
        });
      };
      for (const fill of entry.steps.fills.filter(each => each.step === at)) {
        const input = plan.inputs[fill.role];
        const kind = plan.method.inputs.find(each => each.role === fill.role)?.kind;
        const answered = answer => {
          filled[fill.role] = { ...filled[fill.role], [fill.part]: answer };
          return answer;
        };
        const reading = (target, stop, what, read) => {
          ticket.say(`Reading ${what}`);
          return timed(fillKindOf(kind, fill.part, input.from), target.length, () => read(target, stop)).then(answered);
        };
        switch (kind) {
          case 'latent':
            inputs[fill.input] = (target, stop) => reading(target, stop, input.key, () => adapter.fillObsmRows(input.key, {
              scope: plan.scope.digest, ...(input.columns === null ? {} : { columns: input.columns }), target, signal: stop, owner: ticket.owner,
            }));
            break;
          case 'graph': {
            let graph = graphs.get(fill.role);
            if (graph === undefined) {
              graph = { targets: {}, filled: null };
              graphs.set(fill.role, graph);
            }
            const held = graph;
            inputs[fill.input] = (target, stop) => {
              held.targets[fill.part] = target;
              // The engine asks for a step's inputs in one task: every part is named before the read starts.
              held.filled ??= Promise.resolve().then(() => {
                ticket.say(`Reading ${input.key}`);
                const elements = Object.values(held.targets).reduce((sum, part) => sum + part.length, 0);
                return timed(kind, elements, () => adapter.fillGraph(input.key, { scope: plan.scope.digest, targets: held.targets, signal: stop, owner: ticket.owner }));
              }).then(answered);
              return held.filled;
            };
            break;
          }
          case 'labeling':
            // No labeling read: every cell is in one group, and the kernel is handed none.
            inputs[fill.input] = input.key === null ? emptyFill : (target, stop) => reading(target, stop, input.key, () => adapter.fillObsValues(input.key, {
              scope: plan.scope.digest, as: 'codes', target, signal: stop, owner: ticket.owner,
            }));
            break;
          case 'genes':
            if (fill.part === 'positions') {
              // The var positions of the genes it reads, as the chain was cut by them (every gene's when none is read).
              const positions = entry.plan.selected?.[fill.role] ?? Int32Array.from({ length: entry.plan.facts.geneCount }, (_, gene) => gene);
              inputs[fill.input] = (target, stop) => fillHandoff(target, positions, stop).then(() => answered(positions));
              break;
            }
            // Every gene read: the kernel is handed no column.
            inputs[fill.input] = input.key === null ? emptyFill : (target, stop) => reading(target, stop, input.key, () => adapter.fillVarFlags(input.key, {
              modality: input.modality, axis: geneAxisOfSlot(input.slot), target, signal: stop, owner: ticket.owner,
            }));
            break;
          case 'families':
            inputs[fill.input] = (target, stop) => reading(target, stop, 'the gene names', () => adapter.fillGeneFamilies({
              modality: input.modality, axis: geneAxisOfSlot(input.slot), names: input.key, patterns: input.patterns, target, signal: stop, owner: ticket.owner,
            }));
            break;
          case 'result': {
            // Each element of the result read is a part, by its role in the method that made it.
            const key = input.keys[fill.part];
            inputs[fill.input] = key === undefined ? emptyFill : (target, stop) => reading(target, stop, key, () => adapter.fillObsValues(key, {
              scope: plan.scope.digest, as: 'values', target, signal: stop, owner: ticket.owner,
            }));
            break;
          }
          case 'expression': {
            const path = matrixPath(input);
            const what = expressionMatrixName(matrixValue(/** @type {any} */ (input)));
            if (fill.part === 'order') {
              inputs[fill.input] = (target, stop) => reading(target, stop, `the order of ${what}`, () => adapter.fillPassOrder(path, {
                scope: plan.scope.digest, target, signal: stop, owner: ticket.owner,
              }));
            } else if (fill.part === 'totals') {
              // The cells' totals its values normalise by, from the obs field its recipe names.
              const { key } = plan.resolved.params.totals;
              inputs[fill.input] = (target, stop) => reading(target, stop, key, () => adapter.fillObsValues(key, {
                scope: plan.scope.digest, as: 'values', target, signal: stop, owner: ticket.owner,
              }));
            } else {
              // The stream's blocks are its traversals of the cut's blocks.
              const pass = entry.steps.passes[fill.pass];
              const { blocks } = pass.cut.integers;
              // Its traversals are the step's time (`kernel-run.js` `stepTime`), not a fill's.
              inputs[fill.input] = (target, stop) => {
                ticket.say(`Reading ${what}`);
                return adapter.streamMatrix(path, {
                  scope: plan.scope.digest, genes: pass.genes, plan: pass.cut, traversals: blocks === 0 ? 1 : target.wire.blocks / blocks,
                  storeKey: pass.storeKey, target, signal: stop, owner: ticket.owner,
                }).then(answered);
              };
            }
            break;
          }
          default:
            throw new TypeError(`Method '${plan.method.id}': its input '${fill.role}' is of kind '${String(kind)}', which no fill hands over.`);
        }
      }
      for (const empty of entry.steps.empties.filter(each => each.step === at)) inputs[empty.input] = emptyFill;
      const ran = await chain.run(at, { inputs, signal, onProgress: () => ticket.say(upperFirst(plan.method.title)) });
      if (time !== null) {
        time.apartMs += ran.made.ms;
        time.computed = true;
      }
      outputs.set(at, ran.outputs);
      summaries.push(ran.summary);
      made = ran.made;
    }
    if (!store) return null;
    const context = {
      resolved: plan.resolved, shape: entry.plan.shape, keys: plan.keys, summaries, filled, varAxis: plan.varAxis, modality: plan.modality,
      inputs: Object.fromEntries(Object.entries(plan.inputs).map(([role, input]) => [role, { key: input.key, columns: input.columns }])),
      arrays: arraysOf(entry.steps, at => outputs.get(at)),
      read: await arraysRead(entry.steps, at => outputs.get(at), signal),
    };
    // Values it could not compute from: refused with what was read, and nothing lands.
    const unreadable = plan.method.kernel.ended?.(context) ?? null;
    if (unreadable !== null) {
      const role = matrixRoleOf(plan);
      throw new ActionRefused(notCountsSentence(expressionMatrixName(matrixValue(/** @type {any} */ (plan.inputs[role]))), unreadable), { code: 'not-counts' });
    }
    ticket.say('Storing the result');
    const stored = [];
    try {
      const storingAt = performance.now();
      for (const spec of elementsOf(plan.method, context)) stored.push(await adapter.computedPut(write, spec, { signal }));
      const about = Object.fromEntries(plan.outputs.map((output, at) => [output.role, stored[at].about]));
      const record = await adapter.computedFinish(write, {
        recipe: plan.recipe, method: plan.method.id, summary: summaryOf(plan.method, { ...context, about }),
        made: { ms: performance.now() - startedAt, workers: made.workers, transport: made.transport, memoryBits: made.memoryBits, ...remakeOf(opened, entry.at, chain.price.peakBytes) },
      });
      noteStored(stored.length, stored.reduce((sum, element) => sum + element.bytes, 0), performance.now() - storingAt);
      apart(time, storingAt);
      return record;
    } catch (error) {
      if (isCancellation(error) || signal?.aborted) throw error;
      throw refusal(`${upperFirst(plan.method.title)} was computed, and its result could not be stored in this browser: ${sentence(error?.message ?? String(error))} Free space in ${placePath(PLACES.session, PLACES.openData, PLACES.stored)} › Manage…, then run it again.`, 'not-stored', error);
    }
  }

  /**
   * What making a result again costs, where the price knows it better than the run's own time does (a pass): priced
   * with the memory of the chain that made it (`ownBytes`, open still) as given back, as it will be by then.
   */
  function remakeOf(plans, at, ownBytes) {
    const ms = remakeMsOf(plans, at, { ownBytes });
    return ms === null ? {} : { remakeMs: ms };
  }

  /** What ended a run's work, as the one sentence its action is refused with; a cancellation of the run's own is kept as it is. */
  function ended(error, plan, signal) {
    if (error instanceof ActionRefused) return error;
    if (isCancellation(error)) {
      // The run's own Stop, its dataset closed: said by whoever stopped it. The data under it read again or its
      // caches given back (the reader's generation moved: `released`; a pass's store replaced: `superseded`):
      // nothing asks a run again, so it says so.
      const kind = cancellationKind(error);
      if (signal?.aborted || (kind !== 'superseded' && kind !== 'released')) return error;
      return refusal(`${upperFirst(plan.method.title)} stopped: the cells were read again while it was computed. Run it again.`, 'superseded', error);
    }
    return refusal(`${upperFirst(plan.method.title)} stopped before it finished: ${sentence(error?.message ?? String(error))} Nothing was added; run it again.`, 'failed', error);
  }

  /**
   * The result of `plan`, kept: found under its recipe, else computed and
   * stored. Stopped or failed, what it wrote is taken back.
   */
  async function keptResult(ticket, plan, signal, index, time) {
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
      const record = await computeAndStore(ticket, plan, claim.write, signal, { time });
      ticket.done(index);
      return record;
    } catch (error) {
      await adapter.computedAbort(claim.write).catch(() => {});
      throw ended(error, plan, signal);
    }
  }

  /** A result as the `computed` value holds one, from its plan and its kept record: each element its recipe writes, where it is. */
  function mountedResult(plan, record, asked) {
    return {
      id: plan.id, method: plan.method.id, asked, recipe: plan.recipe,
      elements: plan.outputs.map(output => {
        const modality = ELEMENT_SLOTS[output.slot].modality ? plan.modality : null;
        const kept = record.elements.find(element => element.slot === output.slot && element.key === plan.keys[output.role] && (element.modality ?? null) === modality);
        if (kept === undefined) throw new TypeError(`The kept result ${plan.id} holds no ${elementKey({ slot: output.slot, key: plan.keys[output.role], modality })}.`);
        return { slot: kept.slot, key: kept.key, modality, role: kept.role, structure: output.structure, digest: kept.digest, about: kept.about };
      }),
      summary: record.summary ?? null,
    };
  }

  /**
   * Whether the view in focus shows an embedding the result wrote (what a
   * landing does to a view that showed none: the first embedding computed
   * becomes its view). Such a result is shown, asked or not.
   */
  function showsEmbeddingOf(result) {
    const layout = activeLayout();
    if (layout === null) return false;
    return result.elements.some(element => {
      if (STRUCTURES[element.structure]?.lands !== 'embedding') return false;
      const width = Number(element.about?.shape?.[1]);
      return Number.isSafeInteger(width) && canonicalEmbeddingId(presentedRef(element).key, defaultColumns(width), { width }) === layout;
    });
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
    actionTimes.delete(event.meta);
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
        /** @type {ActionTime} */
        const time = { from: performance.now(), apartMs: 0, needsFrom: null, beforeChainMs: null, computed: false };
        actionTimes.set(meta, time);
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
        // The actions it needs run next, each measuring its own.
        time.needsFrom = performance.now();
        return first.map(plan => ({ type: plan.method.action, params: plan.params }));
      },

      async plan(params, { signal, meta }) {
        const time = actionTimes.get(meta);
        if (time !== undefined && time.needsFrom !== null) {
          apart(time, time.needsFrom);
          time.needsFrom = null;
        }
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
          shown: plan.reuse && mounted !== undefined && mounted.elements.length === plan.outputs.length ? mounted : null,
        };
      },

      async prepare(planned, { signal, meta }) {
        if (planned.again) return preparedAgain(planned, meta);
        const prepared = await (async () => {
          if (planned.shown !== null) return { result: planned.shown, made: true };
          const ticket = ticketOf(meta, planned);
          const both = AbortSignal.any([signal, ticket.signal]);
          const time = actionTimes.get(meta) ?? null;
          try {
            const turnFrom = performance.now();
            await awaitWithSignal(ticket.turn(), both);
            // Its wait behind other runs is theirs.
            apart(time, turnFrom);
            const index = stepOf(ticket, planned);
            ticket.passed(index);
            const record = await working(ticket, keptResult(ticket, planned, both, index, time));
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
        const showing = asked && prepared.made && showsAtLanding(meta);
        await computed.land({ result: prepared.result }, { show: showing, signal, heavy });
        noteLanded(prepared.result.elements.length, performance.now() - startedAt, showing ? prepared.result.elements.filter(showsElement).length : 0);
        // Landed: what the dispatch spent of its own until the person has its result is what the next price counts.
        const time = actionTimes.get(meta) ?? null;
        apart(time, startedAt);
        if (time?.computed === true) noteAction(performance.now() - time.from - time.apartMs, time.beforeChainMs);
        // A view that showed no embedding shows the first one computed: shown, though not asked.
        const shown = showing || showsEmbeddingOf(prepared.result);
        // Held back from someone doing something else: the run's notification offers what its row does.
        if (asked && prepared.made && !shown) ticketWith(meta)?.offer({ label: 'Show', run: () => showLater(planned.id) });
        const summary = prepared.result.summary ?? {};
        // The fields its labelings read, one left to Automatic as it resolved: what the data guard holds the run's
        // numbers to once it ran (`agent/bridge/data-guard.js` `SHAPED_INPUTS`).
        const labelings = method.inputs.filter(input => input.kind === 'labeling')
          .map(input => prepared.result.recipe.inputs.find(read => read.role === input.role)?.key)
          .filter(key => typeof key === 'string');
        return {
          result: planned.id,
          name: planned.name,
          // A modality's own element names its modality (as `param-names.js` `arraysNamed` names one); the dataset's does not.
          arrays: planned.outputs.map(output => {
            const modality = ELEMENT_SLOTS[output.slot].modality ? planned.modality : null;
            return modality === null ? { slot: output.slot, key: planned.keys[output.role] } : { slot: output.slot, key: planned.keys[output.role], modality };
          }),
          ...summary,
          // How its inputs were resolved (an Automatic choice made without a fact it needed), then its numbers' own.
          notes: [...planned.notes, ...(prepared.result.summary === null ? [] : method.notes(summary))],
          ...(planned.followed.length === 0 ? {} : { followed: planned.followed.join(' ') }),
          ...(labelings.length === 0 ? {} : { labelings }),
          ...(asked || shown ? { shown } : {}),
          ...recipeOutcome(method, params, prepared.result.recipe.params),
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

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
 * codes (and a cell's field's), a gene column's flags, the gene families
 * of the genes, the elements of a result read, each as its slot holds it
 * (an obs column, an obsm array's rows, the numbers of an uns array); each
 * fill's answer (a labeling's categories,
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
 * values it cannot compute from (`kernel.ended`, asked after each step) is
 * refused with them, no result landing. A pass whose store was read again since its cut was
 * made ends the run, as any read of cells read again does. Its result's record says what making it
 * again costs (`made.remakeMs`, the price with nothing kept), which is how
 * the computed store weighs it against others when it makes room.
 *
 * **An output stream** a step writes (Palantir's shortest paths) is held
 * in the run where the room holds it, and otherwise kept aside in this
 * browser's storage while the run goes on: each block is handed to the
 * computed store's scratch as it is written (`computedSpill`), the steps
 * that read it are filled from there (`computedStreamSpill`), and the
 * scratch is dropped when the method's steps end, however they end.
 *
 * **A chain laid out with too little room** for what only its run finds
 * (t-SNE's grid, which follows the layout as it spreads) is refused by its
 * program and made again on a chain of its own with the room its kernel
 * says (`kernel.roomFor`): the same bytes, in more time.
 *
 * **A method in two parts** (`chain.js` `partSteps`) runs its first part on
 * the run's chain (which holds no byte of the second: `openingSteps`),
 * reads what the second part takes of it into the page, and opens the
 * second part on a chain of its own, its inputs that length.
 *
 * **A ladder** (a method's sweep: Leiden's resolutions) is one step on one
 * place of the queue that lands a result a value (`resolve.js`
 * `sweepPlanOf`): every rung not shown already is claimed, those found kept
 * are taken as they are, and the others are computed in one run of the
 * method's chain at their values (`kernel.sweepChain`), each stored under
 * its own recipe from its share of what the chain made
 * (`kernel.sweepSplit`), exactly as a run of its value alone stores it.
 * The handler lands every rung in one mount (`computed-data.js` `land`),
 * shows the one nearest the value a run takes by default
 * (`define-method.js` `shownRung`), and answers a rung each (`rungs`).
 * Stopped or failed, every write not finished is taken back; a rung stored
 * already stays kept, and nothing lands.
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
import { analysisShowing } from '../analysis/options/analysis-modes.js';
import { geneSetSources, namesLibrary } from '../analysis/shared/library-options.js';
import { useOpenCells } from '../../data/open-cells-work.js';
import { awaitWithSignal, cancellationKind, cancelled, isCancellation, onAbort, throwIfAborted } from '../../utils/abort.js';
import { formatBytes, formatCount, formatCountOf } from '../../utils/format-units.js';
import { settleQuietly } from '../../utils/errors.js';
import { isTypedArray } from '../../utils/large-arrays.js';
import { KernelRefusal } from '../../numerics/refusal.js';
import { upperFirst } from '../../utils/text-case.js';
import { PLACES, placePath } from '../../words/place-names.js';
import { openChain } from '../worker-pool/kernel-run.js';
import { fillHandoff, readHandoff } from '../../numerics/engine/handoff.js';
import { ELEMENTS } from '../../numerics/program.js';
import { ELEMENT_SLOTS, geneAxisOfSlot, matrixPath, matrixValue, presentedRef } from '../../data/anndata/element-slots.js';
import { SPILL_REFUSED } from '../../data/kept/computed-store.js';
import { sharingArrays, specOfRead } from '../../data/kept/computed-format.js';
import { codesTogether, otherCodeOf } from '../../data/kept/result-code.js';
import { expressionMatrixName } from '../../data/data-mapping.js';
import { arraysOf, arraysRead, emptyFill, heldOn, openingSteps, outputsLeaving, outputsWanted } from './chain.js';
import { elementKey, indexOf, pageKey, valuesDiffer } from './computed-value.js';
import { REFERENCE_OPTIONS, elementsOf, inputOfRole, readsAnotherDataset, refusalSentence, shownRung, stepTitle, summaryOf } from './methods/define-method.js';
import { PUSHED_METHOD, methodOf, recipeOutcome, replacesMapped } from './methods/index.js';
import { filesNamed, heldForTheVisit, recipeReads } from './describe.js';
import { everyGeneRead } from './recipe.js';
import { notCountsSentence } from './methods/shared.js';
import {
  actionKindOf, chainOf, chainSplit, computingPlans, factsOfPass, fillFrom, fillKindOf, fillsOf, linkedFeeds, matrixRoleOf, noteAction, noteFill, noteReopen, noteSized, noteStored, ownOfFill, partOfResult, passGenesOf, priceOfPlans, remakeMsOf,
  resultPartsRecord, resultPartSlot, secondPartOf, wholeOf,
} from './price.js';
import { readAsItIs } from './input-cells.js';
import { roundsLeft } from './queue.js';
import { shownElements } from './landing.js';
import { landingKindOf, noteLanded } from './landing-cost.js';
import { expectedMs } from './price-said.js';
import { fillOwn, ownNote } from './own-fields.js';
import { mediansOf } from './order-statistics.js';
import { planSignature, resultsOfPlan, selectedGenes } from './resolve.js';
import { referenceHolder } from './reference-source.js';
import { readTargetOf } from '../../data/sources/link-read-targets.js';
import { wholeDownloadWhat } from '../../data/whole-download.js';
import { downloadingText } from '../../data/library/library-words.js';

/** `text` ending as a sentence does. */
const sentence = text => (/[.!?]$/.test(text) ? text : `${text}.`);

/**
 * The round a program under way is in, as a person reads it (`iteration 4 of 10`; one that may stop sooner, `of up to
 * 10`), or null where it says none.
 * @param {import('../../numerics/engine/gang.js').Progress['round']} round
 */
const roundText = round => (round === null ? null : `${round.word} ${formatCount(round.at)} of ${round.atMost ? 'up to ' : ''}${formatCount(round.most)}`);

/**
 * What the steps of a method after its step `at` are expected to take, by the price of the chain it runs in, or null: a
 * second part still to be sized is among them, or one states no rate.
 *
 * @param {{chain: {price: import('../worker-pool/kernel-run.js').ChainPrice}, offset: number}} engine
 * @param {{steps: number[], part: number|null}} method
 * @param {number} at
 */
function afterMs({ chain, offset }, { steps, part }, at) {
  if (part !== null && at < part) return null;
  const after = steps.filter(step => step > at).map(step => expectedMs(chain.price.steps[step - offset]));
  return after.some(ms => ms === null) ? null : after.reduce((sum, ms) => sum + ms, 0);
}

/** An element of `uns` in words, a modality's as of its modality: `uns['paga']`, `mod['rna'].uns['paga']`. */
const unsWords = (key, modality) => `${modality === null ? '' : `mod['${modality}'].`}uns['${key}']`;

/** Whether a method reads a library file, which its plan may download first. */
const readsLibrary = method => method.inputs.some(input => input.kind === 'library');

/** The passes the runs of this page had a reader hold: each is held under a name of its own. */
let passesNamed = 0;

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
 *   carryLater?: (id: string) => ((() => void)|null),
 *   references?: ReturnType<typeof import('./reference.js').createReferences>|null,
 *   addressSeen?: (address: string) => Promise<boolean>,
 *   datasetKey?: () => string,
 *   referenceResultsOf?: (history: object|null) => string[],
 * }} owners - `pushes`: who stores an array a notebook pushed again (`make` hands a result of the method `pushed` to it);
 *   `showLater(id)`: shows the result `id` as its row's buttons do (what the notification of a run not shown offers);
 *   `carryLater(id)`: what asks about Carry over to the correction `id` (what its run's notification offers), null
 *   where it carries nothing over;
 *   `references`: the leases of the datasets a method reads beside the open one (null: none can be read);
 *   `addressSeen(address)`: whether the person has seen an address in this tab (`seen-addresses.js`);
 *   `datasetKey()`: what names the dataset open (the holder of what it keeps made on a reference);
 *   `referenceResultsOf(history)`: the results of other datasets the recipes of `history` read (`refs.js`)
 */
export function createComputeRun({
  actions, computed, queue, resolver, getAdapter, getHistory, pushes, landing, showLater, carryLater = () => null,
  references = null, addressSeen = async () => false, datasetKey = () => '', referenceResultsOf = () => [],
}) {
  /**
   * The runs whose first action answered what it requires and whose ticket
   * is not ended: `{meta, signal, method, plans, ticket}`. The dispatches of
   * one run name one chain record (`meta.chain`), the same object.
   */
  const runs = new Set();
  /** The ticket of each dispatch that prepares alone, by its meta. */
  const alone = new Map();
  /** The results a ticket's own step or landing reads, by id: a making of one runs inside it, not behind it. */
  const inside = new Map();
  /** The makings that wait for their turn, by result: `take(ticket)` has one run inside a run that reads its result. */
  const waiting = new Map();
  /** By result, the one its making waits for: a result it read that is computed before it, in a run of its own. */
  const waitsFor = new Map();
  /** What the person looked at when a dispatch with Show when done was asked (`landing.js` `attention`), by its meta. */
  const asks = new WeakMap();
  /**
   * What a dispatch spends of its own (`ActionTime`), by its meta, measured from its first stage to its result landed
   * so that a price counts it (`price.js` `noteAction`).
   */
  const actionTimes = new WeakMap();
  /**
   * The cells a dispatch's run takes (`resolve.js` `cellsAsked`), by its meta: what Automatic stands for, and which cells
   * were open and which the view showed. Taken as Run is pressed, before what it needs first is made, and by the actions it
   * needs first too: cells opened, hidden or shown meanwhile give no step of the run other cells than the others.
   */
  const cellsAsked = new WeakMap();
  /** What lets go of the keys a dispatch's plan will land its results under (`computed-data.js` `expect`), by its meta. */
  const expecting = new Map();

  /**
   * Where a plan reads the input of source `which` (`MethodPlan.sources`):
   * the reader of the dataset open, or the reference's (a plan of the
   * reference, `source: 'reference'`, reads every input there), and the
   * scope its cells were told as.
   *
   * @param {Object} plan
   * @param {'open'|'reference'} [which]
   * @returns {{adapter: Object|null, scope: string|null}}
   */
  const sourceOf = (plan, which = 'open') => {
    if (which === 'open' && plan.source !== 'reference') return { adapter: getAdapter(), scope: plan.scope.digest };
    const reference = plan.sources?.reference;
    if (reference === undefined) throw new TypeError(`Method '${plan.method.id}': a plan of the reference names no source to read it from.`);
    return { adapter: reference.adapter, scope: which === 'reference' ? reference.scope.digest : plan.scope.digest };
  };
  /** The reader a plan computes on, stores in and claims its result of. */
  const adapterOf = plan => sourceOf(plan).adapter;

  /**
   * Claim the waits on the person a run's reads meet, for `waitOnPerson`
   * (its dispatch's): the open dataset's reader's and, when the plan reads
   * one, the reference's. Returns the remover of every claim.
   *
   * @param {Object} plan
   * @param {(<T>(answer: Promise<T>) => Promise<T>)|null} waitOnPerson
   * @returns {() => void}
   */
  const claimReads = (plan, waitOnPerson) => {
    if (typeof waitOnPerson !== 'function') return () => {};
    const readers = new Set([getAdapter(), plan.sources?.reference?.adapter ?? null].filter(adapter => adapter !== null));
    const removers = [...readers].map(adapter => adapter.claimWaitsOnPerson(() => waitOnPerson));
    return () => removers.forEach(remove => remove());
  };

  /** The lease of the reference each dispatch holds from its plan to its end, by its meta. */
  const leases = new WeakMap();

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
   * reading of its inputs. Its kernel's sizing (`resolve.js` `sizingMs`)
   * grows with the cells and is priced apart (`price.js` `noteSized`).
   * `beforeChainMs`: what of it came before it opened its chain (null: it
   * ran on a chain an earlier action opened).
   *
   * @typedef {{from: number, apartMs: number, needsFrom: number|null, beforeChainMs: number|null, computed: boolean}} ActionTime
   */

  /** A dispatch's time from `from` to now, counted as not its own (`ActionTime`); none for a run with no dispatch. */
  const apart = (time, from) => {
    if (time !== null) time.apartMs += performance.now() - from;
  };

  /** The sizing a plan made (`resolve.js` `sizingMs`), measured for its price and counted as not the dispatch's own. */
  const sized = (time, plan) => {
    if (plan.sizingMs === null || plan.sizingMs === undefined) return;
    noteSized(plan);
    if (time !== null) time.apartMs += plan.sizingMs;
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
   * the store. The first plan's makers have run by now: what it reads of
   * them, sized once made, is sized first (`sizedResults`), and a kernel
   * sized by what it reads is told its sizes (`resolve.js` `sizedPlan`).
   */
  async function openEngine(held, plans, signal, owner, time) {
    const unsized = await sizedResults(held, plans[0], signal);
    const first = await resolver.sizedPlan(unsized, signal);
    if (first !== unsized) sized(time, first);
    const { now, later } = chainSplit([first, ...plans.slice(1)]);
    held.forecast = later;
    const opened = await Promise.all(now.map(async plan => {
      const role = matrixRoleOf(plan);
      if (role === null) return { ...plan, reuse: false };
      /** @type {Record<string, Int32Array|null>} By gene selection read: its var positions (null: every gene). */
      const selected = {};
      for (const input of plan.method.inputs.filter(each => each.kind === 'genes')) {
        const read = plan.inputs[input.role];
        // Its genes are the matrix's of its own dataset: the plan's own.
        selected[input.role] = everyGeneRead(read) ? null : await selectedGenes(sourceOf(plan, input.source).adapter, read, plan.facts.geneCount, signal);
      }
      // The genes of a gene list, and those a library file is laid over, ascending: what a stream of them alone holds.
      for (const input of plan.method.inputs.filter(each => each.kind === 'geneList' || (each.kind === 'library' && plan.inputs[each.role]?.positions !== undefined))) {
        selected[input.role] = Int32Array.from(plan.inputs[input.role].positions).sort();
      }
      const majors = {};
      for (const [key, pass] of passGenesOf(plan)) {
        // Each pass reads its matrix where it is: the dataset open's, or the reference's.
        const from = sourceOf(plan, plan.inputs[pass.matrix]?.source);
        if (factsOfPass(plan, pass.genes, pass.matrix) === null) continue;
        majors[key] = await from.adapter.matrixPassMajors(matrixPath(/** @type {any} */ (plan.inputs[pass.matrix])), { scope: from.scope, genes: pass.genes === null ? null : selected[pass.genes], signal, owner });
      }
      // The selection's genes are what the chain is cut by: a plan made for another count is cut by these.
      const marked = Object.values(selected).find(positions => positions !== null);
      const shape = marked === undefined ? plan.shape : { ...plan.shape, genesSelected: marked.length };
      return { ...plan, shape, reuse: false, majors, selected };
    }));
    const planned = chainOf(opened);
    // A share is planned as its price was: bounded by the plan of the dataset's every cell (`price.js` `wholeOf`).
    const whole = wholeOf(opened);
    const opening = performance.now();
    if (time !== null) time.beforeChainMs = opening - time.from - time.apartMs;
    const reopening = (held.chainsOpened ?? 0) > 0;
    // Planned beside what the reader holds while it hands a step its inputs, as its price was (`price.js` `fillsOf`).
    const fills = fillsOf(opened);
    const chain = await openChain(openingSteps(planned), { beside: fills(0), whole: whole === null ? null : openingSteps(whole.chain), wholeBeside: whole?.fills(0) ?? null });
    held.chainsOpened = (held.chainsOpened ?? 0) + 1;
    // What it waited for the pool's workers to start is not the dispatch's own: the price's `startMs` for the run's first
    // chain, and for a later one, whose gang's workers the chain before ended at its close, `reopenMs`.
    if (reopening) noteReopen(performance.now() - opening);
    apart(time, opening);
    held.engine = {
      chain,
      // The step of the run's chain its first step is (a method's second part opens a chain of its own).
      offset: 0,
      plans: opened,
      planned,
      whole,
      fills,
      // Taken by the plan as it was asked for: a width read from the store since is the same plan.
      entries: opened.map((plan, at) => ({ signature: planSignature(now[at]), plan, at, steps: planned.methods[at] })),
      outputs: new Map(),
    };
  }

  /**
   * `plan` with what it reads of a result a step of the run made sized,
   * where it was known only once that was made (`resolve.js`): the columns
   * of each array of rows (null in `shape.result.widths`), as that result's
   * record says them, which the ticket stored before the chain that reads
   * it opens (`held.stored`), or as the computed value mounts it; and how
   * large each graph of groups is (null in `shape.result.abstractions`), from
   * the record itself, read from what the run stored (`abstractionOf`).
   */
  async function sizedResults(held, plan, signal) {
    const widths = plan.shape.result?.widths ?? {};
    const abstractions = plan.shape.result?.abstractions ?? {};
    const unsized = sizes => Object.values(sizes).some(size => size === null);
    if (!unsized(widths) && !unsized(abstractions)) return plan;
    const read = Object.entries(plan.inputs).find(([, input]) => 'result' in input.from && input.keys !== undefined);
    const id = read?.[1].from.result;
    const record = id === undefined ? null : held.stored?.get(id) ?? indexOf(computed.value()).byId.get(id) ?? null;
    const sizedWidths = { ...widths };
    for (const [role, width] of Object.entries(widths)) {
      if (width !== null) continue;
      // The result's element as the page names it: a modality's array of rows under its presented key.
      const element = record?.elements.find(each => each.slot === 'obsm' && presentedRef(each).key === read[1].keys[role]);
      const columns = Number(element?.about?.shape?.[1]);
      if (!Number.isSafeInteger(columns)) throw new ActionRefused(`${upperFirst(plan.method.title)} reads ${read?.[1].keys[role] ?? role}, and its result holds no array of rows to read: run it again.`, { code: 'run-result-no-rows' });
      sizedWidths[role] = columns;
    }
    const sizedAbstractions = { ...abstractions };
    for (const [role, size] of Object.entries(abstractions)) {
      if (size !== null) continue;
      const reader = resultPartsRecord(plan.method, read[0], role);
      const graph = await abstractionOf(sourceOf(plan, read[1].source).adapter, reader, graphRead(read[1], role, held), signal);
      sizedAbstractions[role] = reader.sizeOf(graph);
    }
    const result = { ...plan.shape.result, ...(plan.shape.result.widths === undefined ? {} : { widths: sizedWidths }), ...(plan.shape.result.abstractions === undefined ? {} : { abstractions: sizedAbstractions }) };
    return { ...plan, shape: { ...plan.shape, result } };
  }

  /**
   * Read into the page what the method gives or reads of its steps before
   * `at` that the engine holds no longer once step `at` starts (`chain.js`
   * `outputsLeaving`).
   */
  async function readLeaving(engine, steps, at, signal) {
    for (const { step, output } of outputsLeaving(steps, at, heldOn(engine.chain, engine.offset))) {
      const made = engine.outputs.get(step);
      if (!ArrayBuffer.isView(made[output])) engine.outputs.set(step, { ...made, [output]: await readHandoff(made[output], signal) });
    }
  }

  /**
   * Open a method's second part (`chain.js` `partSteps`) on a chain of its
   * own: what its steps read of the first part read into the page (at the
   * length it was made) and the first part's chain closed, then the second
   * opened at those lengths, and made of what the first made where its
   * kernel says how, a share's bounded by the whole's part at the same
   * (`price.js` `secondPartOf`). `ownBytes`: what the reader holds of its
   * passes, which `bound` bounds by the second's plan as it opens. Answers what each carried output
   * holds, by `<step>:<output>` of the run's chain; what the second part is
   * handed from the page is the engine's (`given`).
   */
  async function openSecondPart(held, entry, signal, { ownBytes, bound }) {
    const { engine } = held;
    const { outputs } = engine;
    const firstPart = entry.steps.steps.filter(at => at < entry.steps.part);
    // What the second part reads of the first, and what the method gives or reads of it, read here: its chain closes.
    const wanted = outputsWanted(entry.steps);
    for (const at of firstPart) {
      const made = outputs.get(at) ?? {};
      const kept = {};
      for (const [name, handoff] of Object.entries(made)) {
        if (wanted.some(each => each.step === at && each.output === name)) kept[name] = ArrayBuffer.isView(handoff) ? handoff : await readHandoff(handoff, signal);
      }
      outputs.set(at, kept);
    }
    const part = secondPartOf(engine.planned, entry.at, engine.whole, { length: from => outputs.get(from.step)?.[from.output]?.length ?? 0, outputsOf: at => outputs.get(at) });
    await engine.chain.close();
    held.engine = {
      // On the workers the room holds at what the first part made, a share's bounded by the whole's at the same: its
      // price was of no more workers (`kernel-run.js` `ceilingPlan`), and the next run of this result is priced at this.
      ...engine, chain: await openChain(part.steps, { ownBytes, bound, beside: engine.fills(entry.steps.part), ...part.bound }), offset: entry.steps.part, given: part.given,
    };
    return part.carried;
  }

  /**
   * Ends a ticket once its work under way has ended and its chain is closed, so the next run finds the
   * workers free. A dispatch stopped from outside ends at once, while its step still runs to its next
   * checkpoint: the chain is closed after that.
   */
  function endTicket(ticket, error = undefined) {
    if (ticket.ended) return;
    if (error !== undefined) ticket.failing(error);
    const finish = () => (error === undefined ? ticket.end('done') : ticket.fail(error));
    const close = () => closeEngine(ticket.held).then(finish, finish);
    (ticket.held.work ?? Promise.resolve()).then(close, close);
  }

  /** `work` as the work a ticket has under way. */
  function working(ticket, work) {
    ticket.held.work = work;
    return work;
  }

  /** The inputs of `plan` that are not made by its run (no feed names them), each `[role, input]`. */
  const handed = (plan, feeds) => Object.entries(plan.inputs).filter(([role]) => feeds[role] === undefined);

  /**
   * Compute `plan` on the ticket's chain and store it under `write`.
   *
   * @returns {Promise<Object>} The result's record
   */
  async function computeAndStore(ticket, plan, write, signal, { store = true, time = null } = {}) {
    const ran = await computeSteps(ticket, plan, signal, time);
    if (!store) return null;
    return storeResult(ticket, plan, write, await madeContext(plan, ran, signal), ran, signal, { time });
  }

  /**
   * Compute a ladder's rungs `rungs` (the plans of those to compute, in the
   * order of `plan.sweep.values`) on the ticket's chain in one run of its
   * method (`kernel.sweepChain`), and store each under its write: its share
   * of what the chain made (`kernel.sweepSplit`) taken as the run of that
   * rung alone takes what its chain made.
   *
   * @returns {Promise<Object[]>} Each rung's record, in order
   */
  async function computeAndStoreRungs(ticket, plan, rungs, writes, signal, time) {
    const ran = await computeSteps(ticket, plan, signal, time);
    const made = await madeContext(plan, ran, signal);
    const records = [];
    for (const [at, rung] of rungs.entries()) {
      const own = { ...made, resolved: rung.resolved, keys: rung.keys, ...plan.method.kernel.sweepSplit(made, at, rungs.length) };
      records.push(await storeResult(ticket, rung, writes[at], own, ran, signal, { time, rung: true }));
    }
    return records;
  }

  /**
   * Run `plan`'s steps on the ticket's chain (opening one where the chain
   * held is not of it): what each step made, its summaries, what each fill
   * answered, where in the chain's plans it ran, and the code behind what it
   * made (`code`): its method's and that of what it read, as it was here then.
   *
   * @returns {Promise<{entry: Object, outputs: Map<number, Object>, summaries: Object[], filled: Object, made: Object, startedAt: number, code: string}>}
   */
  async function computeSteps(ticket, plan, signal, time) {
    const adapter = adapterOf(plan);
    const { held } = ticket;
    const signature = planSignature(plan);
    // A result the page shows whose values are not in this browser; one the run made, and shows nowhere when it is
    // made again for a result made again, is read from what the run stored.
    const notMade = feeds => handed(plan, feeds).map(([, input]) => input.from.result).filter(id => typeof id === 'string' && computed.statusOf(id)?.made === false);
    let entry = held.engine?.entries[0]?.signature === signature && notMade(held.engine.entries[0].plan.feeds).length === 0 ? held.engine.entries.shift() : null;
    if (entry === null) {
      await closeEngine(held);
      const forecast = held.forecast ?? [];
      held.forecast = [];
      // What it reads of a result whose values are not here is made first, inside this run.
      const follows = forecast.length > 0 && planSignature(forecast[0]) === signature && notMade(forecast[0].feeds).length === 0;
      if (!follows) {
        for (const id of new Set(notMade({}))) {
          // A making of it that waits behind this run is run inside it, and so is one that making waits for: neither
          // then waits for the other.
          for (let each = id; each !== undefined; each = waitsFor.get(each)) {
            inside.set(each, ticket);
            waiting.get(each)?.(ticket);
          }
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
      // Its plan, made at its turn, reads what the run's earlier steps stored as the store holds it: sized.
      await openEngine(held, follows ? [{ ...plan, feeds: forecast[0].feeds }, ...forecast.slice(1)] : [{ ...plan, feeds: {} }], signal, ticket.owner, time);
      entry = held.engine.entries.shift();
    }
    // What it reads is here now, what the run made on the reference first among it (`inner`).
    const code = resolver.codeOf({ ...plan, inner: [] }, held.codes);
    const { outputs } = held.engine;
    const startedAt = performance.now();
    let made = null;
    const summaries = [];
    /**
     * What each fill answered (a labeling's categories, the cells a result read has no value for), by input role and part.
     * @type {Record<string, Record<string, any>>}
     */
    const filled = {};
    /** By `<step>:<stream>` of the run's chain: the scratch an output stream the engine kept aside is in. */
    const spills = new Map();
    /** The inputs of a second part handed over from its first (`openSecondPart`). */
    let carried = [];
    /**
     * By pass (`chain.js` `Pass.reads`), what the reader holds of it for the steps still to read it (`data/anndata/reader/held-passes.js`):
     * the reader, the name it holds it under and the bytes.
     * @type {Map<string, {adapter: Object, name: string, bytes: number}>}
     */
    const heldPasses = new Map();
    const readsPass = (step, reads) => entry.steps.fills.find(fill => fill.step === step && fill.reads === reads);
    /** Hold each pass in what the steps from `from` on may: none once no step reads it. */
    const boundPasses = async (from, { passBytes, offset } = { passBytes: (i, name) => held.engine.chain.passBytes(i, name), offset: held.engine.offset }) => {
      const { part } = entry.steps;
      for (const [reads, pass] of heldPasses) {
        const most = Math.max(0, ...entry.steps.steps.filter(step => step >= from).map(step => {
          const fill = readsPass(step, reads);
          if (fill === undefined) return 0;
          // What a second part may hold of it is said by its own plan, once it opens.
          return part !== null && offset < part && step >= part ? pass.bytes : passBytes(step - offset, fill.input);
        }));
        if (most >= pass.bytes) continue;
        await pass.adapter.heldPassWithin(pass.name, most);
        if (most === 0) heldPasses.delete(reads);
      }
    };
    try {
      for (const at of entry.steps.steps) {
        if (at === entry.steps.part) {
          // The first part's outputs read into the page, its chain closed and the second's workers started: a chain
          // opened again (`price.js` `reopenMs`), not the dispatch's own.
          const opening = performance.now();
          carried = await openSecondPart(held, entry, signal, {
            ownBytes: [...heldPasses.values()].reduce((sum, { bytes }) => sum + bytes, 0),
            bound: passBytes => boundPasses(at, { passBytes, offset: at }),
          });
          // Priced again at what its first part made: what is left of it is known from here.
          ticket.left(expectedMs(held.engine.chain.price));
          noteReopen(performance.now() - opening);
          apart(time, opening);
        } else {
          await readLeaving(held.engine, entry.steps, at, signal);
        }
        /** @type {Record<string, (target: object, stop: AbortSignal|null) => Promise<unknown>>} */
        const inputs = {};
        /** The parts of each graph this step is handed, filled by one read of it. */
        const graphs = new Map();
        /** By uns key, the one read of a graph of groups whose parts this step is handed. */
        const records = new Map();
        /**
         * What the reader does for the step, under way: each kind of fill's batch and each stream the step reads or
         * writes (the matrix's pass, an output stream kept aside, a read of one). A step asks for its inputs at once and
         * the reader serves them all, a stream's blocks among them, so a batch under way beside any other of them waits
         * for its reads too: its time says how long the reader took for both, not what its kind takes, and is noted
         * only where nothing else was under way at any moment of it (`beside`).
         * @type {Set<{beside: boolean}>}
         */
        const underWay = new Set();
        const begin = work => {
          if (underWay.size > 0) {
            work.beside = true;
            for (const other of underWay) other.beside = true;
          }
          underWay.add(work);
        };
        /** A stream the reader serves through the step, from its call until it is answered: its time is the step's. */
        const streamed = stream => {
          const work = { beside: false };
          begin(work);
          return stream().finally(() => underWay.delete(work));
        };
        /**
         * By kind of fill (`fillKindOf`): the step's fills of it under way, timed together from the first asked to the
         * last answered, as the price counts them (`price.js` `besideMs`).
         * @type {Map<string, {elements: number, from: number, pending: number, beside: boolean}>}
         */
        const timing = new Map();
        const timed = (kind, elements, read) => {
          let batch = timing.get(kind);
          if (batch === undefined) {
            timing.set(kind, batch = { elements: 0, from: performance.now(), pending: 0, beside: false });
            begin(batch);
          }
          batch.elements += elements;
          batch.pending++;
          return read().then(answer => {
            if (--batch.pending === 0) {
              timing.delete(kind);
              underWay.delete(batch);
              if (!batch.beside) noteFill(kind, batch.elements, performance.now() - batch.from);
            }
            return answer;
          });
        };
        for (const fill of entry.steps.fills.filter(each => each.step === at)) {
          const input = plan.inputs[fill.role];
          const kind = inputOfRole(plan.method, fill.role)?.kind;
          // Read where the input is: the dataset open, or the reference, at the cells its plan told it.
          const from = sourceOf(plan, input.source);
          const answered = answer => {
            filled[fill.role] = { ...filled[fill.role], [fill.part]: answer };
            return answer;
          };
          const reading = (target, stop, what, read) => {
            ticket.say(`Reading ${what}`);
            return timed(fillKindOf(kind, fill.part, fillFrom(plan.method, input, fill)), target.length, () => read(target, stop)).then(answered);
          };
          // The labels of a field of the person's own: this page holds them, and hands them over itself.
          const own = ownOfFill(plan.method, input, fill);
          if (own !== null) {
            inputs[fill.input] = (target, stop) => reading(target, stop, own.labels.key, () => fillOwn(own, target, stop));
            continue;
          }
          switch (kind) {
            case 'latent':
            case 'embedding':
              // The decomposition a latent space is of, beside its rows (`resolve.js` `decompositionOf`): its loadings, a
              // row a gene.
              if (fill.part === 'loadings') {
                const { loadings } = input.decomposition;
                inputs[fill.input] = (target, stop) => reading(target, stop, loadings.key, () => from.adapter.fillVarmRows(loadings.key, {
                  modality: loadings.modality, axis: loadings.slot === 'raw.varm' ? 'raw' : 'var', target, signal: stop, owner: ticket.owner,
                }));
              } else {
                inputs[fill.input] = (target, stop) => reading(target, stop, input.key, () => from.adapter.fillObsmRows(input.key, {
                  scope: from.scope, ...(input.columns === null ? {} : { columns: input.columns }), target, signal: stop, owner: ticket.owner,
                }));
              }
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
                  // A neighbors result's distances are read as the directed graph they are (`resolve.js`), and its lines as far
                  // ahead as its plan judged the link and priced it (`readAhead`), whatever the link is judged now.
                  return timed(kind, elements, () => from.adapter.fillGraph(input.key, {
                    scope: from.scope, targets: held.targets, signal: stop, owner: ticket.owner, directed: input.directed === true, readAhead: input.readAhead,
                  }));
                }).then(answered);
                return held.filled;
              };
              break;
            }
            case 'labeling':
            case 'cell':
            case 'categories':
              // No labeling read: every cell is in one group, and the kernel is handed none; no categories named: none.
              // A cell's field, and the named categories', are read as its codes, which the kernel finds them among.
              inputs[fill.input] = input.key === null ? emptyFill : (target, stop) => reading(target, stop, input.key, () => from.adapter.fillObsValues(input.key, {
                scope: from.scope, as: 'codes', target, signal: stop, owner: ticket.owner,
              }));
              break;
            case 'value':
            case 'pseudotime':
              if (fill.part === 'weights') {
                // Each cell's weight in each lineage: the rows of the fates frame the pseudotime names (`resolve.js`).
                const { weights } = plan.shape.pseudotime;
                inputs[fill.input] = (target, stop) => reading(target, stop, weights, () => from.adapter.fillObsmRows(weights, { scope: from.scope, target, signal: stop, owner: ticket.owner }));
                break;
              }
              // A pseudotime is read as its values: a cell with none holds NaN. A column of an obsm element is read as
              // that element's rows at its one column (`resolve.js` `obsmColumnRead`).
              inputs[fill.input] = (target, stop) => reading(target, stop, input.key, () => (input.slot === 'obsm'
                ? from.adapter.fillObsmRows(input.key, { scope: from.scope, columns: input.columns, target, signal: stop, owner: ticket.owner })
                : from.adapter.fillObsValues(input.key, { scope: from.scope, as: 'values', target, signal: stop, owner: ticket.owner })));
              break;
            case 'genes':
              if (fill.part === 'positions') {
                // The var positions of the genes it reads, as the chain was cut by them (every gene's when none is read).
                const positions = entry.plan.selected?.[fill.role] ?? Int32Array.from({ length: entry.plan.facts.geneCount }, (_, gene) => gene);
                inputs[fill.input] = (target, stop) => fillHandoff(target, positions, stop).then(() => answered(positions));
                break;
              }
              // Every gene read: the kernel is handed no column.
              inputs[fill.input] = input.key === null ? emptyFill : (target, stop) => reading(target, stop, input.key, () => from.adapter.fillVarFlags(input.key, {
                modality: input.modality, axis: geneAxisOfSlot(input.slot), target, signal: stop, owner: ticket.owner,
              }));
              break;
            case 'geneList': {
              // The list's genes as the plan found them (`resolve.js`): their var positions in the list's order (a stream
              // of every gene), or each one's place among them ascending (a stream of the list's genes alone), with the
              // axis's names beside them, which name a score's control genes.
              const { positions, names } = input;
              const placeOf = new Map(Array.from(entry.plan.selected[fill.role], (gene, place) => [gene, place]));
              const part = fill.part === 'listed' ? positions : Int32Array.from(positions, gene => /** @type {number} */ (placeOf.get(gene)));
              inputs[fill.input] = (target, stop) => fillHandoff(target, part, stop).then(() => answered({ names }));
              break;
            }
            case 'library': {
              // What its plan laid of the file over the genes of the matrix (`library-inputs.js`), and what is said of it.
              const { parts, said } = /** @type {NonNullable<typeof input.laid>} */ (input.laid);
              inputs[fill.input] = (target, stop) => fillHandoff(target, parts[fill.part], stop).then(() => answered(said));
              break;
            }
            case 'families':
              inputs[fill.input] = (target, stop) => reading(target, stop, 'the gene names', () => from.adapter.fillGeneFamilies({
                modality: input.modality, axis: geneAxisOfSlot(input.slot), names: input.key, patterns: input.patterns, target, signal: stop, owner: ticket.owner,
              }));
              break;
            case 'result': {
              const read = input.abstraction === undefined ? null : partOfResult(plan.method, fill.role, fill.part);
              if (read !== null) {
                // An element read as parts (a graph of groups): each cell's group by the codes of the field it follows,
                // its arrays from one read of it.
                const { role } = read;
                if (read.slot === 'obs') {
                  inputs[fill.input] = (target, stop) => reading(target, stop, input.abstraction[role], () => from.adapter.fillObsValues(input.abstraction[role], {
                    scope: from.scope, as: 'codes', target, signal: stop, owner: ticket.owner,
                  }));
                } else {
                  inputs[fill.input] = (target, stop) => reading(target, stop, input.keys[role], () => fillAbstraction(from.adapter, read.record, graphRead(input, role, ticket.held), fill.part, target, stop, records));
                }
                break;
              }
              // Each element of the result read is a part, by its role in the method that made it, read as its slot
              // holds it: a column of the cells, the rows of an array, or the few numbers of an element of uns.
              const key = input.keys[fill.part];
              if (key === undefined) {
                inputs[fill.input] = emptyFill;
                break;
              }
              const slot = resultPartSlot(plan.method, fill.role, fill.part);
              inputs[fill.input] = (target, stop) => reading(target, stop, key, () => {
                if (slot === 'obsm') return from.adapter.fillObsmRows(key, { scope: from.scope, target, signal: stop, owner: ticket.owner });
                if (slot === 'uns') return fillUnsArray(from.adapter, key, input.resultModality ?? null, target, stop);
                return from.adapter.fillObsValues(key, { scope: from.scope, as: 'values', target, signal: stop, owner: ticket.owner });
              });
              break;
            }
            case 'expression': {
              const path = matrixPath(input);
              const what = expressionMatrixName(matrixValue(/** @type {any} */ (input)));
              if (fill.part === 'order') {
                inputs[fill.input] = (target, stop) => reading(target, stop, `the order of ${what}`, () => from.adapter.fillPassOrder(path, {
                  scope: from.scope, target, signal: stop, owner: ticket.owner,
                }));
              } else if (fill.part === 'totals') {
                // The cells' totals its values normalise by, from the obs field its recipe names: the reference's own for
                // a matrix of the reference.
                const { key } = input.source === 'reference' ? plan.resolved.params.reference_totals : plan.resolved.params.totals;
                inputs[fill.input] = (target, stop) => reading(target, stop, key, () => from.adapter.fillObsValues(key, {
                  scope: from.scope, as: 'values', target, signal: stop, owner: ticket.owner,
                }));
              } else {
                // The stream's blocks are its traversals of the cut's blocks.
                const pass = entry.steps.passes[fill.pass];
                const { blocks } = pass.cut.integers;
                // Its traversals are the step's time (`kernel-run.js` `stepTime`), not a fill's.
                const bytes = held.engine.chain.passBytes(at - held.engine.offset, fill.input);
                inputs[fill.input] = (target, stop) => {
                  ticket.say(`Reading ${what}`);
                  if (bytes > 0) heldPasses.set(fill.reads, { adapter: from.adapter, name: heldPasses.get(fill.reads)?.name ?? `run ${++passesNamed}`, bytes });
                  return streamed(() => from.adapter.streamMatrix(path, {
                    scope: from.scope, genes: pass.genes, plan: pass.cut, traversals: blocks === 0 ? 1 : target.wire.blocks / blocks,
                    storeKey: pass.storeKey, hold: bytes > 0 ? { name: heldPasses.get(fill.reads).name, bytes } : null, target, signal: stop, owner: ticket.owner,
                  })).then(read => {
                    // What it holds of the pass now, for the next chain's room (`openSecondPart`).
                    if (bytes > 0) heldPasses.get(fill.reads).bytes = read.heldBytes;
                    return answered(read);
                  });
                };
              }
              break;
            }
            default:
              throw new TypeError(`Method '${plan.method.id}': its input '${fill.role}' is of kind '${String(kind)}', which no fill hands over.`);
          }
        }
        for (const empty of entry.steps.empties.filter(each => each.step === at)) inputs[empty.input] = emptyFill;
        // Handed from the page as the kernel laid them out, or as it made its second part of what its first made.
        for (const each of [...entry.steps.given, ...(held.engine.given ?? [])].filter(one => one.step === at)) inputs[each.input] = (target, stop) => fillHandoff(target, each.values, stop);
        for (const piece of carried.filter(each => each.step === at)) {
          const array = outputs.get(piece.from.step)[piece.from.output];
          inputs[piece.input] = (target, stop) => fillHandoff(target, array, stop);
        }
        for (const output of entry.steps.outputStreams.filter(each => each.step === at)) {
          // Called only where the engine keeps the stream aside: its blocks go to the store's scratch as they are written.
          inputs[output.input] = (handoff, stop) => streamed(() => adapter.computedSpill(handoff, { signal: stop })).then(kept => {
            spills.set(`${at}:${output.input}`, kept.spill);
            return kept;
          });
        }
        for (const read of entry.steps.streamReads.filter(each => each.step === at)) {
          // Called only where the stream it reads was kept aside: filled from the scratch, traversal after traversal.
          inputs[read.input] = (target, stop) => streamed(() => adapter.computedStreamSpill(spills.get(`${read.from.step}:${read.from.stream}`), { cut: target.cut, target, signal: stop }));
        }
        const { chain, offset } = held.engine;
        const rounds = roundsLeft();
        const ran = await chain.run(at - offset, {
          inputs, signal,
          onProgress: ({ round }) => {
            const left = rounds(round);
            const after = left === null ? null : afterMs(held.engine, entry.steps, at);
            ticket.say(upperFirst(plan.method.title), roundText(round), after === null ? null : left + after);
          },
        });
        if (time !== null) {
          time.apartMs += ran.made.ms;
          time.computed = true;
        }
        outputs.set(at, ran.outputs);
        summaries.push(ran.summary);
        made = ran.made;
        // Values it cannot compute from: refused with what was read, before a later step computes from them.
        const unreadable = plan.method.kernel.ended?.({ resolved: plan.resolved, summaries, filled }) ?? null;
        if (unreadable !== null) {
          const role = matrixRoleOf(plan);
          throw new ActionRefused(notCountsSentence(expressionMatrixName(matrixValue(/** @type {any} */ (plan.inputs[role]))), unreadable), { code: 'not-counts' });
        }
        await boundPasses(at + 1);
      }
    } catch (error) {
      // A program's refusal of the data it read is worded with what the fills answered (`ended`).
      if (error instanceof KernelRefusal) readBeforeRefusal.set(error, filled);
      throw error;
    } finally {
      // The scratch of an output stream lives as long as the steps that read it: gone however they ended.
      for (const id of spills.values()) await adapter.computedDropSpill(id).catch(() => {});
      // So do the passes held for them.
      for (const pass of heldPasses.values()) await pass.adapter.heldPassWithin(pass.name, 0).catch(() => {});
    }
    // Its reads may have found parts of the file missing, which its values then are of.
    return { entry, outputs, summaries, filled, made, startedAt, code: codesTogether([code, resolver.codeOf({ ...plan, inner: [] }, held.codes)]) };
  }

  /**
   * What the kernel makes a result's elements and summary of, once `plan`'s
   * steps ran (`computeSteps`): its recipe, its shape and keys, the steps'
   * summaries, what each fill answered, its arrays as handed over and what
   * it reads into the page, read before its chain closes.
   */
  async function madeContext(plan, { entry, outputs, summaries, filled }, signal) {
    const read = await arraysRead(entry.steps, at => outputs.get(at), signal);
    return {
      resolved: plan.resolved, shape: entry.plan.shape, keys: plan.keys, summaries, filled, varAxis: plan.varAxis, modality: plan.modality,
      inputs: Object.fromEntries(Object.entries(plan.inputs).map(([role, input]) => [role, { key: input.key, columns: input.columns }])),
      arrays: arraysOf(entry.steps, at => outputs.get(at)),
      read,
      // A median over every cell is a selection the page's thread is not held for: made on an analysis worker.
      medians: await mediansOf(plan.method.kernel.medians ?? [], read, signal),
    };
  }

  /**
   * Store the result of `plan` under `write` from what its run made
   * (`context`, `madeContext`; `ran`, `computeSteps`): its elements, then its
   * record. A ladder's rung is made again as the run
   * of its value alone (`rung`): its record's remake is priced so.
   *
   * `write` is of the code the plan foresaw. Where what it read was made in
   * the run by another (`code`, `computeSteps`), its values are of that one
   * and are stored under it.
   *
   * @returns {Promise<Object>} The result's record
   */
  async function storeResult(ticket, plan, write, context, { entry, made, startedAt, code }, signal, { time = null, rung = false } = {}) {
    const adapter = adapterOf(plan);
    const { held } = ticket;
    const { chain, plans: opened } = held.engine;
    ticket.say('Storing the result');
    if (code !== plan.code) {
      await adapter.computedAbort(write);
      const claim = await adapter.computedClaim(plan.id, code);
      if (claim.record !== undefined) return claim.record;
      try {
        return await storeResult(ticket, { ...plan, code }, claim.write, context, { entry, made, startedAt, code }, signal, { time, rung });
      } catch (error) {
        await adapter.computedAbort(claim.write).catch(() => {});
        throw error;
      }
    }
    const stored = [];
    try {
      const storingAt = performance.now();
      for (const spec of sharingArrays(elementsOf(plan.method, context))) stored.push(await adapter.computedPut(write, spec, { signal }));
      const about = Object.fromEntries(plan.outputs.map((output, at) => [output.role, stored[at].about]));
      // Made again, a rung is a run of its value alone, as the plan the chain opened with but of its own recipe.
      const remade = rung ? opened.map((each, at) => (at === entry.at ? { ...each, ...plan, sweep: undefined, rungs: undefined, shape: each.shape } : each)) : opened;
      const record = await adapter.computedFinish(write, {
        recipe: plan.recipe, method: plan.method.id, summary: summaryOf(plan.method, { ...context, about }),
        made: { ms: performance.now() - startedAt, workers: made.workers, transport: made.transport, memoryBits: made.memoryBits, ...await remakeOf(remade, entry.at, chain.price.peakBytes) },
      });
      // What a later plan of the run reads of it whose size was known only once it was made (`sizedResults`).
      (held.stored ??= new Map()).set(plan.id, record);
      noteStored(stored.length, stored.reduce((sum, element) => sum + element.bytes, 0), performance.now() - storingAt);
      apart(time, storingAt);
      return record;
    } catch (error) {
      if (isCancellation(error) || signal?.aborted) throw error;
      throw refusal(`${upperFirst(plan.method.title)} was computed, and its result could not be stored in this browser: ${sentence(error?.message ?? String(error))} Free space in ${placePath(PLACES.session, PLACES.stored)} › Manage…, then run it again.`, 'result-not-stored', error);
    }
  }

  /**
   * The graph of groups an input reads by the role `role` of the result it reads: `id`, the result it is of (null: the
   * file's); `code`, the code behind its values where this making made it (`held.codes`, `makePlansOnce`; null: as the
   * page shows it); where it is; and `grouping`, the categories of the field of the person's own it is by (null: a
   * column's).
   */
  const graphRead = (input, role, held) => ({
    id: input.from.result ?? null, code: held.codes?.get(input.from.result) ?? null, key: input.keys[role], modality: input.resultModality ?? null, grouping: input.groupsOwn?.[role]?.labels.categories ?? null,
  });

  /**
   * A graph of groups a step reads as parts, read whole and checked by the
   * reader of its record its structure names (`structures.js`
   * `partsRecordOf`): the file's, or a result's the page shows, as the
   * reader presents `uns[key]` of the modality of the result read (`read`);
   * one this run made that the page does not show (made again for a result
   * made again from it), from what the run stored of it, by its result `id`
   * (`decode`). Refused where it is no longer a graph of groups a step can
   * read.
   *
   * @param {Object} adapter
   * @param {typeof import('../../data/anndata/paga-record.js').ABSTRACTION_PARTS} reader
   * @param {ReturnType<typeof graphRead>} read
   * @param {AbortSignal|null} signal
   * @returns {Promise<import('../../data/anndata/paga-record.js').PagaRecord>}
   */
  async function abstractionOf(adapter, reader, { id, code, key, modality, grouping }, signal) {
    const element = { slot: 'uns', key, modality };
    const shown = id === null || indexOf(computed.value()).byKey.get(pageKey(element))?.result.id === id;
    const record = shown
      ? await reader.read(adapter, key, { modality, grouping, signal })
      : await reader.decode(specOfRead({ ...element, role: null }, await adapter.computedRead(id, element, { code, signal })).value, { key });
    if (record === null || (record.problem ?? null) !== null) {
      throw new ActionRefused(`${unsWords(key, modality)} is no longer a graph of groups the step can read${record === null ? '' : `: ${record.problem}`}`, { code: 'uns-graph-unreadable' });
    }
    return /** @type {import('../../data/anndata/paga-record.js').PagaRecord} */ (record);
  }

  /**
   * A part of a graph of groups read as parts (`structures.js` `Structure.parts`), but each cell's group, handed to a
   * step whole, from one read of it a step shares (`records`, `abstractionOf`): the part's array as the reader of its
   * record answers it. Refused where the record no longer holds what the plan read.
   */
  async function fillAbstraction(adapter, reader, read, part, target, signal, records) {
    const { key, modality } = read;
    const at = `${read.id ?? ''}\u0000${modality ?? ''}\u0000${key}`;
    let held = records.get(at);
    if (held === undefined) records.set(at, held = abstractionOf(adapter, reader, read, signal));
    const record = await held;
    const values = reader.partOf(record, part);
    if (values === null || values.length !== target.length) {
      throw new ActionRefused(`${unsWords(key, modality)} holds ${values === null ? 'no places' : formatCountOf(values.length, 'value')} where the step reads ${formatCountOf(target.length, 'value')} of it.`, { code: 'uns-places-mismatch' });
    }
    await fillHandoff(target, ELEMENTS[target.type].Type.from(values), signal);
    return { values: values.length };
  }

  /**
   * An array of `uns` handed to a step whole (a result's eigenvalues, of the
   * modality of the result read): a few numbers, read and handed over in the element type the step takes;
   * refused where it is not as many numbers as the step reads.
   */
  async function fillUnsArray(adapter, key, modality, target, signal) {
    const read = await adapter.readUns([key], { modality, signal });
    const held = ArrayBuffer.isView(read) ? read : read?.$array;
    const values = isTypedArray(held) ? /** @type {ArrayLike<number>} */ (held) : null;
    if (values === null || values.length !== target.length) {
      const holds = values === null ? 'no array of numbers' : formatCountOf(values.length, 'value');
      throw new ActionRefused(`${unsWords(key, modality)} holds ${holds}, and the step reads ${formatCountOf(target.length, 'value')} of it.`, { code: 'uns-size-mismatch' });
    }
    await fillHandoff(target, ELEMENTS[target.type].Type.from(values), signal);
    return { values: values.length };
  }

  /**
   * What making a result again costs, where the price knows it better than the run's own time does (a pass): priced
   * with the memory of the chain that made it (`ownBytes`, open still) as given back, as it will be by then.
   */
  async function remakeOf(plans, at, ownBytes) {
    const ms = await remakeMsOf(plans, at, { ownBytes });
    return ms === null ? {} : { remakeMs: ms };
  }

  /**
   * What a run had read of its inputs when a program refused the data it read (`computeSteps`' `filled`), by the
   * refusal: its words name what the program knows only by its place (a labeling's category by its code).
   * @type {WeakMap<KernelRefusal, Record<string, Record<string, any>>>}
   */
  const readBeforeRefusal = new WeakMap();

  /**
   * What ended a run's work, as the one sentence its action is refused with; a cancellation of the run's own is kept as
   * it is. An error no other sentence is for goes to the console too: where it was raised is in its stack alone.
   */
  function ended(error, plan, signal) {
    if (error instanceof ActionRefused) return error;
    // Its kernel's refusal once the run met it (the chain laid out on a width only the run knew, the data a program
    // read): said in the method's words, as the plan says one it meets, with what the run read of its inputs.
    if (error instanceof KernelRefusal) return refusal(refusalSentence(plan.method, error, readBeforeRefusal.get(error)), 'kernel-refused', error);
    if (error?.code === SPILL_REFUSED) {
      return refusal(`${upperFirst(plan.method.title)} needs more memory than this page may use, and this browser gave no room in its storage to keep its intermediate aside: ${sentence(error.message)} Free space in ${placePath(PLACES.session, PLACES.stored)} › Manage…, or run it on fewer cells.`, 'spill-not-stored', error);
    }
    if (isCancellation(error)) {
      // The run's own Stop, its dataset closed: said by whoever stopped it. The data under it read again or its
      // caches given back (the reader's generation moved: `released`; a pass's store replaced: `superseded`):
      // nothing asks a run again, so it says so.
      const kind = cancellationKind(error);
      if (signal?.aborted || (kind !== 'superseded' && kind !== 'released')) return error;
      return refusal(`${upperFirst(plan.method.title)} stopped: the cells were read again while it was computed. Run it again.`, 'run-cells-reread', error);
    }
    console.error(`[Compute] ${plan.method.title} stopped before it finished:`, error);
    return refusal(`${upperFirst(plan.method.title)} stopped before it finished: ${sentence(error?.message ?? String(error))} Nothing was added; run it again.`, 'run-failed', error);
  }

  /**
   * The result of `plan`, kept: found under its recipe and the code behind
   * the values it makes (`plan.code`: values of another version are no
   * answer), else computed and stored. Stopped or failed, what it wrote is
   * taken back.
   */
  async function keptResult(ticket, plan, signal, index, time) {
    const adapter = adapterOf(plan);
    if (adapter === null) throw new ActionRefused('The dataset this was started on is no longer open.', { code: 'run-dataset-closed' });
    ticket.begin(index);
    throwIfAborted(signal);
    const claim = await adapter.computedClaim(plan.id, plan.code);
    if (claim.record !== undefined) {
      // Kept already: what was forecast to be read from it in the chain is read from the store.
      await closeEngine(ticket.held);
      ticket.held.forecast = [];
      ticket.done(index, { reused: true });
      return claim.record;
    }
    let made = plan;
    for (;;) {
      try {
        const record = await computeAndStore(ticket, made, claim.write, signal, { time });
        ticket.done(index);
        return record;
      } catch (error) {
        // Its plan read what the run made before it as it was stored: on a chain of its own it reads the same.
        const shape = roomOf(made, error, signal);
        if (shape !== null) {
          await closeEngine(ticket.held);
          made = { ...made, shape };
          continue;
        }
        await adapter.computedAbort(claim.write).catch(() => {});
        throw ended(error, plan, signal);
      }
    }
  }

  /**
   * The results of some rungs of a ladder (`rungs`, ascending: those not
   * shown already; `plan`: the ladder's, `resolve.js` `sweepPlanOf`), kept:
   * each found as a run's is (`keptResult`), else computed with every other one not
   * found in one run of its method, and each stored. Stopped or failed,
   * every write not finished is taken back; a rung already stored stays
   * kept (it is a whole result), and nothing lands.
   *
   * @returns {Promise<Map<string, Object>>} By rung id, its record
   */
  async function keptRungs(ticket, plan, rungs, signal, index, time) {
    const adapter = adapterOf(plan);
    if (adapter === null) throw new ActionRefused('The dataset this was started on is no longer open.', { code: 'run-dataset-closed' });
    ticket.begin(index);
    throwIfAborted(signal);
    /** @type {Map<string, Object>} */
    const records = new Map();
    /** The rungs not found kept, each with its write, in ascending order. */
    const writing = [];
    try {
      for (const rung of rungs) {
        throwIfAborted(signal);
        const claim = await adapter.computedClaim(rung.id, rung.code);
        if (claim.record !== undefined) records.set(rung.id, claim.record);
        else writing.push({ rung, write: claim.write });
      }
      if (writing.length === 0) {
        // Every rung kept already: what was forecast to be read of it in the chain is read from the store.
        await closeEngine(ticket.held);
        ticket.held.forecast = [];
        ticket.done(index, { reused: true });
        return records;
      }
      const { each } = plan.sweep;
      let made = { ...plan, resolved: writing[0].rung.resolved, sweep: { ...plan.sweep, values: writing.map(({ rung }) => rung.params[each]) } };
      for (;;) {
        try {
          const stored = await computeAndStoreRungs(ticket, made, writing.map(({ rung }) => rung), writing.map(({ write }) => write), signal, time);
          stored.forEach((record, at) => records.set(writing[at].rung.id, record));
          ticket.done(index);
          return records;
        } catch (error) {
          // Laid out with too little room for what only its run finds: made again on a chain of its own, as a run is.
          const shape = roomOf(made, error, signal);
          if (shape === null) throw ended(error, plan, signal);
          await closeEngine(ticket.held);
          made = { ...made, shape };
        }
      }
    } catch (error) {
      for (const { write } of writing) await adapter.computedAbort(write).catch(() => {});
      throw error;
    }
  }

  /**
   * The shape to make `plan` again with where its chain was laid out with
   * too little room for what only its run finds (`kernel.roomFor`: t-SNE's
   * grid); null for any other end. Its write is untouched until its steps
   * end, so the same write takes it.
   */
  function roomOf(plan, error, signal) {
    if (!(error instanceof KernelRefusal) || signal?.aborted) return null;
    return plan.method.kernel.roomFor?.(error, plan.shape) ?? null;
  }

  /**
   * The elements a plan's result is written as (`resolve.js` `resultsOfPlan`), as its step's outcome names
   * them: a modality's own element with its modality (as `param-names.js`
   * `arraysNamed` names one), the dataset's without.
   */
  function arraysOfPlan(plan) {
    return resultsOfPlan(plan)[0].elements.map(({ slot, key, modality }) => (modality === null ? { slot, key } : { slot, key, modality }));
  }

  /**
   * A result as the `computed` value holds one, from its plan and its kept record: each element its recipe writes, where
   * it is, by the role that read one, the field of the person's own it was computed from (`own`), what named its
   * cells, where that is categories of a field (`cellsBy`), which numbered clusters it read (`clusters`), the cells the view showed, where a modality measured only
   * some of them (`cellsShown`), the inputs read though they are of other cells (`inputsApart`), and the action it was
   * made first for, where nobody asked for it itself (`neededBy`).
   */
  function mountedResult(plan, record, asked, neededBy = null) {
    const own = Object.entries(plan.inputs).filter(([, input]) => input.own !== undefined).map(([role, input]) => [role, ownNote(input.own)]);
    const clusters = Object.entries(plan.inputs).filter(([, input]) => input.clusters !== undefined).map(([role, input]) => [role, input.clusters]);
    return {
      id: plan.id, code: record.code, method: plan.method.id, asked, recipe: plan.recipe,
      elements: plan.outputs.map(output => {
        const modality = ELEMENT_SLOTS[output.slot].modality ? plan.modality : null;
        const kept = record.elements.find(element => element.slot === output.slot && element.key === plan.keys[output.role] && (element.modality ?? null) === modality);
        if (kept === undefined) throw new TypeError(`The kept result ${plan.id} holds no ${elementKey({ slot: output.slot, key: plan.keys[output.role], modality })}.`);
        return { slot: kept.slot, key: kept.key, modality, role: kept.role, structure: output.structure, digest: kept.digest, about: kept.about };
      }),
      summary: record.summary ?? null,
      ...(own.length === 0 ? {} : { own: Object.fromEntries(own) }),
      ...(clusters.length === 0 ? {} : { clusters: Object.fromEntries(clusters) }),
      ...(plan.cellsBy === undefined ? {} : { cellsBy: plan.cellsBy }),
      ...(plan.cellsShown === undefined ? {} : { cellsShown: plan.cellsShown }),
      ...(plan.inputsApart.length === 0 ? {} : { inputsApart: plan.inputsApart.map(({ role, made }) => ({ role, made })) }),
      ...(neededBy === null ? {} : { neededBy }),
    };
  }

  // -------------------------------------------------------------------------
  // The stages of a method's action

  /**
   * The ticket of a dispatch: its run's, or one of its own. A dispatch that
   * reads a reference takes it in its plan, before the reference opens
   * (`plan` null: joined unpriced, `method` the one asked), and is priced
   * once planned. A dispatch stopped while it was priced takes none: what
   * would end its ticket is over.
   */
  async function ticketOf(meta, plan, signal, method = plan.method) {
    const run = runOfChain(meta.chain);
    if (run !== null) {
      if (run.ticket === null) {
        // Priced once: the price says each step's time too (`priceOfPlans`).
        const price = await priceOfPlans(run.plans, { signal });
        throwIfAborted(signal);
        run.ticket = queue.join({
          key: run, kind: 'action', method: run.method, origin: meta.origin, price,
          steps: run.plans.map((each, at) => ({ method: each.method.id, title: stepTitle(each.method, each.sweep), why: each.why, ms: expectedMs(price.steps[at]), reuse: each.reuse })),
        });
        run.ticket.held.forecast = computingPlans(/** @type {import('./resolve.js').MethodPlan[]} */ (run.plans), each => !each.reuse).plans;
      }
      return run.ticket;
    }
    const price = plan === null ? null : await priceOfPlans([plan], { signal });
    throwIfAborted(signal);
    const steps = [{ method: method.id, title: stepTitle(method, plan?.sweep), why: /** @type {const} */ ('asked'), ms: price === null ? null : expectedMs(price.steps[0]), reuse: false }];
    const held = alone.get(meta);
    if (held !== undefined) {
      if (price !== null) held.priced(price, steps);
      return held;
    }
    const ticket = queue.join({ key: null, kind: 'action', method, origin: meta.origin, price, steps });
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
    expecting.get(event.meta)?.();
    expecting.delete(event.meta);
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
    if (getHistory()?.stepAgain(meta)?.step.outcome?.shown === false) return false;
    if (meta.rewrite !== null) return true;
    const asked = asks.get(meta);
    return asked === undefined || landing.undisturbed(asked);
  }

  /** The ticket a dispatch's work ran on, or null when it took no turn. */
  const ticketWith = meta => alone.get(meta) ?? runOfChain(meta.chain)?.ticket ?? null;

  /** The `computed` value a step applied again recorded (it holds no array, so its shape is the value), and that step; null for a new one. */
  function recordedBy(meta) {
    const again = getHistory()?.stepAgain(meta) ?? null;
    return again === null ? null : { step: again.step, value: again.shapeOf('computed') };
  }

  /** The action the result `id` of a dispatch is made first for: the one its chain is of, or as the step applied again recorded it; null where it is asked for itself. */
  function neededBy(meta, id, action) {
    const recorded = recordedBy(meta);
    if (recorded !== null) return indexOf(recorded.value).byId.get(id)?.neededBy ?? null;
    return meta.chain === null || meta.chain.of === action ? null : meta.chain.of;
  }

  /**
   * By role, the tables by which the result a step applied again recorded found each library file's genes (`library-inputs.js`
   * `FoundBy`): by today's it could be another result.
   *
   * @returns {Record<string, import('./library-inputs.js').FoundBy>}
   */
  function recordedFoundBy(meta) {
    const recorded = recordedBy(meta);
    const inputs = recorded === null ? [] : indexOf(recorded.value).byId.get(recorded.step.outcome?.result)?.recipe.inputs ?? [];
    return Object.fromEntries(inputs.filter(input => input.genesBy !== undefined).map(({ role, genesBy, orthologsBy }) => [role, { genesBy, orthologsBy }]));
  }

  /**
   * A step applied again in its place: each result it lands (a ladder's
   * every rung) found kept, or as the step recorded it; never computed.
   * `made`: every one of them found kept.
   */
  async function preparedAgain(planned, meta) {
    const adapter = getAdapter();
    const { type, v } = planned.asked;
    /** The value the step recorded, read once. */
    let before;
    const recordedOf = id => {
      if (before === undefined) before = recordedBy(meta)?.value ?? null;
      return before === null ? null : indexOf(before).byId.get(id) ?? null;
    };
    const results = [];
    let made = true;
    for (const each of planned.rungs ?? [planned]) {
      const claim = await adapter.computedClaim(each.id, each.code);
      if (claim.record !== undefined) {
        results.push(mountedResult(each, claim.record, each === planned ? planned.asked : { type, v, params: each.params }, recordedOf(each.id)?.neededBy ?? null));
        continue;
      }
      await adapter.computedAbort(claim.write);
      const recorded = recordedOf(each.id);
      if (recorded === null) {
        throw new ActionRefused(`${upperFirst(planned.method.title)} would be computed from other inputs here than when its step was recorded, and a step applied again in its place computes nothing: run it again.`, { code: 'rerun-other-inputs', type: planned.method.action });
      }
      results.push(recorded);
      made = false;
    }
    return { results, made };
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

  // -------------------------------------------------------------------------
  // The reference a method reads beside the dataset open

  /**
   * Open the reference `params` name for a dispatch (`reference.js`
   * `acquire`), on the run's ticket (its Stop stops the opening), held
   * until the dispatch ends (`releaseLease`): an address an agent names
   * that the person has not seen in this tab is asked about first
   * (`ctx.confirmLink`), before anything is requested, and a file its host
   * serves only whole before its download starts (`ctx.confirm`, as the
   * run's reads are asked about).
   */
  async function leaseFor(method, params, { signal, meta, confirm, confirmLink, waitOnPerson }, ticket) {
    ticket.say('Opening the reference');
    const lease = await openReference(method, params, {
      signal: AbortSignal.any([signal, ticket.signal]), origin: meta.origin, confirmLink, waitOnPerson,
      confirmWhole: download => confirm(`It ${wholeDownloadWhat(download)}.`),
    });
    ticket.say(null);
    leases.set(meta, lease);
    onAbort(signal, () => releaseLease(meta));
    return lease;
  }

  /**
   * Open the reference a method's `params` name (`reference.js` `acquire`):
   * a link the person has not seen in this tab is asked about first
   * (`confirmLink`, the dispatcher's, which asks an agent; none for the
   * person's own making), before anything is requested. The one rule of a
   * run and of a result made again from its recipe. A link is named by its
   * public form (`keepsLinks`) and read through the link as this tab was
   * given it, where it was (`readTargetOf`). A file its host serves only
   * whole is asked about before it is downloaded (`confirmWhole`, null: the
   * person's own opening, not asked); declined, the opening stops and the
   * refusal is what the caller hears. Each question is handed the opening's
   * `{signal}`: a question asked outside a dispatch (`askersOf`) ends with
   * the opening, and a dispatch's own asks under the dispatch's.
   */
  async function openReference(method, params, { signal, origin, confirmLink, waitOnPerson, confirmWhole }) {
    if (references === null) throw new ActionRefused(`${upperFirst(method.title)} reads a dataset beside the open one, and this page reads none.`, { code: 'reference-not-read', type: method.action });
    const named = { ...params, reference: typeof params.reference === 'string' ? readTargetOf(params.reference) : params.reference, type: method.action };
    const { resolved } = await references.resolve(named);
    if (resolved.kind === 'link' && confirmLink !== null && !(await addressSeen(resolved.value))) await confirmLink(resolved.value, { signal });
    let declined = null;
    const asked = confirmWhole === null ? null : async download => {
      try {
        await confirmWhole(download, { signal });
      } catch (error) {
        if (isCancellation(error)) throw error;
        // The opening ends as stopped, so what reads the file says no failure of it.
        declined = error;
        throw cancelled('user', 'The download was declined.', error);
      }
    };
    try {
      return await references.acquire(named, { signal, origin, waitOnPerson, choose: null, confirmWhole: asked });
    } catch (error) {
      throw declined ?? error;
    }
  }

  /**
   * The reference a dispatch read, kept open by the page for the dataset
   * open (`reference.js` `keepLast`): a later mapping onto it reads the same
   * reader, and the results made there first, wherever its store keeps them.
   */
  function keepLease(meta) {
    const lease = leases.get(meta);
    if (lease !== undefined) references?.keepLast(lease, { dataset: datasetKey() });
  }

  /** Let the reference a dispatch held go (once). */
  function releaseLease(meta) {
    const lease = leases.get(meta);
    if (lease === undefined) return;
    leases.delete(meta);
    lease.release();
  }

  /**
   * Ask the person before a run downloads what it reads of a reference over
   * a link (`confirm: 'large-download'`, at its handler: its size is known
   * once the reference is open): its reads of the reference's arrays and
   * what it makes there first (`MethodPlan.inner`). A reference of this
   * computer downloads nothing (one picked here, or one its host reads by its
   * path), nor one in this browser whole (its download was asked about before
   * it started).
   */
  async function askReferenceDownload(plan, lease, confirm, signal) {
    if (lease.whole || lease.byPath || (lease.link()?.latencyMs ?? null) === 0) return;
    const inner = plan.inner ?? [];
    const bytes = plan.sources.reference.readBytes + (inner.length === 0 ? 0 : (await priceOfPlans(inner, { signal })).downloadBytes);
    if (bytes > 0) await confirm(`It downloads about ${formatBytes(bytes)} of the reference ${lease.title} into this browser.`);
  }

  /**
   * What a run makes on the reference first (`MethodPlan.inner`, in order):
   * each found kept in the reference's store as a run's result is (`keptResult`), else computed
   * there on the ticket and stored; each mounted on the reference's reader,
   * where the plan that reads it reads it as a stored array. What they are
   * is then held for the dataset open (`referenceHolder`), with what its
   * history reads of the reference already, so a later mapping finds them.
   *
   * `index`: the step of the ticket that reads them, whose price counts
   * them, so its time starts with theirs (null: the ticket shows no steps).
   */
  async function innerResults(ticket, plan, signal, time, index) {
    const inner = plan.inner ?? [];
    if (inner.length === 0) return;
    const { adapter, lease } = plan.sources.reference;
    const side = resolver.referenceOf(lease);
    for (const each of inner) {
      throwIfAborted(signal);
      if (side.computed.statusOf(each.id)?.code === each.code) continue;
      const claim = await adapter.computedClaim(each.id, each.code);
      let record = claim.record;
      if (record === undefined) {
        const doing = `${upperFirst(each.method.title)} of the reference`;
        if (index === null) ticket.say(doing);
        else ticket.begin(index, doing);
        try {
          record = await computeAndStore(ticket, { ...each, feeds: {} }, claim.write, signal, { time });
        } catch (error) {
          await adapter.computedAbort(claim.write).catch(() => {});
          throw ended(error, each, signal);
        } finally {
          await closeEngine(ticket.held);
        }
      }
      await side.computed.mount(mountedResult(each, record, { type: each.method.action, v: actions.catalog.get(each.method.action).version, params: each.params }), { signal });
    }
    ticket.held.forecast = [];
    // Held for the dataset open: what this run made there and what its history reads there already, kept by this store.
    const named = [];
    // One the storage gives no answer about may be there, and what is not named here goes: it is named.
    for (const id of referenceResultsOf(getHistory())) if ((await adapter.computedRecord(id)) !== null) named.push(id);
    const ids = [...new Set([...side.computed.ids(), ...named])].sort();
    const scope = plan.sources.reference.scope.digest;
    await adapter.computedRefer(referenceHolder(datasetKey()), ids, scope === null ? [] : [scope]);
  }

  /** The implementation of `compute.<method>` (`dispatcher.provide`'s handler and stages). */
  function implementationOf(method) {
    const reference = readsAnotherDataset(method);
    const files = readsLibrary(method);
    /** Whether its step names in full what an option holds or took: a library file and its version, a gene set of one, the order a field lists its categories in. */
    const named = namesLibrary(method) || method.inputs.some(input => input.order !== null);
    const version = actions.catalog.get(method.action).version;
    return {
      async requires(asked, { signal, meta }) {
        // Once a change of the open cells under way has ended: a run is of the cells it opened.
        const taken = await useOpenCells(() => resolver.cellsAsked(asked.cells, cellsAsked.get(runOfChain(meta.chain)?.meta) ?? null), signal);
        cellsAsked.set(meta, taken);
        const params = { ...asked, cells: taken.cells };
        /** @type {ActionTime} */
        const time = { from: performance.now(), apartMs: 0, needsFrom: null, beforeChainMs: null, computed: false };
        actionTimes.set(meta, time);
        settleScopes();
        if (params.show === true && meta.rewrite === null) asks.set(meta, landing.attention());
        // A result read with parts of the file missing answers no run once they are there.
        await getAdapter()?.askForMissing?.({ signal });
        // What it needs first, found without sizing a kernel sized by what it reads: its turn plans it again, sized
        // then, from the values as they are then (a dispatch sizes once).
        const plans = await resolver.runPlans(method, params, { signal, sizing: false, cellsTook: taken });
        const first = plans.slice(0, -1).filter(plan => !plan.reuse);
        if (first.length === 0 || meta.rewrite !== null) return first.map(plan => ({ type: plan.method.action, params: plan.params }));
        // What it is sized by is never made by a step of its run: sized now where it is here, what its sizes refuse is
        // refused before anything is made for it. Its turn sizes it again, from the values as they are then (a field's
        // categories may change while what it needs first is made).
        sized(time, await resolver.sizedPlan(plans[plans.length - 1], signal, { here: true }));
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

      async plan(asked, ctx) {
        const { signal, meta } = ctx;
        const taken = cellsAsked.get(meta) ?? resolver.cellsAsked(asked.cells);
        const params = { ...asked, cells: taken.cells };
        const time = actionTimes.get(meta);
        if (time !== undefined && time.needsFrom !== null) {
          apart(time, time.needsFrom);
          time.needsFrom = null;
        }
        settleScopes();
        // The reference it reads is opened now on the run's ticket (queued first: its row's Stop stops the opening),
        // once its address is the person's to have seen, and held to the end.
        // So is a library file it reads and this browser has not: downloaded as part of its plan, its status the queue's.
        const early = reference || files ? await ticketOf(meta, null, ctx.signal, method) : null;
        const lease = reference ? await leaseFor(method, params, ctx, early) : null;
        let plans;
        try {
          plans = await resolver.runPlans(method, params, {
            signal: files ? AbortSignal.any([signal, early.signal]) : signal, asIs: true, reference: lease, cellsTook: taken,
            ...(files ? { onDownload: said => early.say(downloadingText(said)), foundBy: recordedFoundBy(meta) } : {}),
          });
          if (files) early.say(null);
          if (lease !== null) await askReferenceDownload(plans[plans.length - 1], lease, ctx.confirm, signal);
        } catch (error) {
          releaseLease(meta);
          throw error;
        }
        for (const each of plans) sized(time ?? null, each);
        const plan = plans[plans.length - 1];
        const needs = plans.slice(0, -1).filter(each => !each.reuse);
        if (needs.length > 0) {
          releaseLease(meta);
          if (!resolver.stillOpen(taken)) {
            throw new ActionRefused(`${upperFirst(method.title)} stopped: cells it was asked for were closed while what it needs first was made. Run it again.`, { code: 'run-cells-reread', type: method.action });
          }
          // What it needs first was to be there by now (`requires`): it is refused, not computed here.
          throw new ActionRefused(`${upperFirst(method.title)} needs ${needs[0].method.title} first, and ${needs.length === 1 ? 'it is' : 'they are'} not there.`, { code: 'compute-needs-first', type: method.action });
        }
        expecting.set(meta, computed.expect(resultsOfPlan(plan)));
        const mounted = indexOf(computed.value()).byId;
        // A result shown already with every element it writes, its values here, of this code and those the state names:
        // nothing is to be computed for it, and nothing changes. Else it lands as it is kept.
        const shownOf = each => {
          const held = mounted.get(each.id);
          return each.reuse && held?.code === each.code && held.elements.length === each.outputs.length && !valuesDiffer(held, computed.statusOf(each.id)) ? held : null;
        };
        const shown = (plan.rungs ?? [plan]).map(shownOf);
        return {
          ...plan,
          // What the dispatcher narrows the step's recorded inputs to.
          reads: plan.reads,
          asked: { type: method.action, v: version, params: named ? plan.params : { ...params, cells: plan.params.cells } },
          again: meta.rewrite !== null,
          // Each result it lands (a ladder's rungs, in order) as shown already, or null for one to be found or computed.
          shown,
        };
      },

      async prepare(planned, { signal, meta, waitOnPerson }) {
        if (planned.again) return preparedAgain(planned, meta);
        // What the other fields say of it, found beside the run and waited for once its result is there.
        let caution = null;
        const compared = settleQuietly(resolver.fieldsCaution(planned, { signal }).then(said => { caution = said?.sentence ?? null; }), 'comparing its fields with the other fields');
        let unclaim = () => {};
        const prepared = await (async () => {
          if (planned.shown.every(held => held !== null)) return { results: planned.shown, made: true };
          const ticket = await ticketOf(meta, planned, signal);
          const both = AbortSignal.any([signal, ticket.signal]);
          const time = actionTimes.get(meta) ?? null;
          try {
            const turnFrom = performance.now();
            await awaitWithSignal(ticket.turn(), both);
            // Its wait behind other runs is theirs.
            apart(time, turnFrom);
            // From its turn on, a sign-in its reads meet (the open dataset's, the reference's) is this dispatch's wait.
            unclaim = claimReads(planned, waitOnPerson);
            const index = stepOf(ticket, planned);
            ticket.passed(index);
            // What it makes on the reference first, in its own place in the queue.
            await working(ticket, innerResults(ticket, planned, both, time, index));
            if (planned.rungs === undefined) {
              const record = await working(ticket, keptResult(ticket, planned, both, index, time));
              return { results: [mountedResult(planned, record, planned.asked, neededBy(meta, planned.id, method.action))], made: true, noRoom: record.noRoom === true };
            }
            // A ladder: the rungs not shown already, found kept or computed together; each mounted as a run of its value.
            const records = await working(ticket, keptRungs(ticket, planned, planned.rungs.filter((_, at) => planned.shown[at] === null), both, index, time));
            return {
              results: planned.rungs.map((rung, at) => planned.shown[at] ?? mountedResult(rung, records.get(rung.id), { type: method.action, v: version, params: rung.params })),
              made: true,
              noRoom: [...records.values()].some(record => record.noRoom === true),
            };
          } catch (error) {
            releaseLease(meta);
            // Its ticket ends with its dispatch (the events above); a run stopped while it waits has left already.
            throw both.aborted && !isCancellation(error) ? both.reason : error;
          } finally {
            unclaim();
          }
        })();
        // A camera gesture under way is recorded only once it settles: it is ended and recorded now, as before a
        // move of the history, so the landing finds it among what was done since the run was asked. (A selection
        // gesture under way is not ended: the landing asks the viewer for it, `landing.js` `undisturbed`.)
        if (asks.has(meta)) await actions.settle();
        await compared;
        return { ...prepared, caution };
      },

      async handler(_asked, { planned, prepared, signal, heavy, meta, stepWith }) {
        const { params } = planned.asked;
        try {
          // The step names the cells it is of, the order of its groups and each library file in full, as its plan read
          // them: made again, it reads the same.
          stepWith(params);
          return await land(params, { planned, prepared, signal, heavy, meta });
        } finally {
          // Its results made: the page keeps the reference open for a later mapping, which reads what was made there.
          keepLease(meta);
          releaseLease(meta);
        }
      },
    };

    /** The handler's work: its results landed, and what it says of them. */
    async function land(params, { planned, prepared, signal, heavy, meta }) {
      {
        const startedAt = performance.now();
        const asked = params.show === true;
        const showing = asked && prepared.made && showsAtLanding(meta);
        const { results } = prepared;
        // One result shows: a run's own, or the ladder's rung nearest the value a run takes by default.
        const showAt = planned.sweep === undefined ? 0 : shownRung(method, planned.rungs.map(rung => rung.params[planned.sweep.each]));
        const shownResult = results[showAt];
        // What the page reads of them as they land and does not find (a record this browser lost or cannot read) is made
        // inside this run: behind it in the queue, each would wait for the other.
        const ticket = ticketWith(meta);
        if (ticket !== null) for (const { id } of results) inside.set(id, ticket);
        let landed;
        try {
          landed = await computed.land({ results }, { show: showing, showResult: shownResult.id, signal, heavy });
        } finally {
          if (ticket !== null) for (const { id } of results) inside.delete(id);
        }
        // A landing asked to show its result is priced with what it shows (`landing-cost.js` `landingMs`); one shown unasked
        // (a view that showed no embedding takes it) is priced, and so measured, as one not asked.
        const elements = results.flatMap(result => result.elements);
        noteLanded(landingKindOf(method, elements), elements.length, performance.now() - startedAt, showing && landed.shown ? shownElements(shownResult.elements).length : 0);
        // Landed: what the dispatch spent of its own until the person has its result is what the next price counts.
        const time = actionTimes.get(meta) ?? null;
        apart(time, startedAt);
        if (time?.computed === true) noteAction(actionKindOf(planned), performance.now() - time.from - time.apartMs, time.beforeChainMs);
        const { shown } = landed;
        // Held back from someone doing something else, not shown for what the landing's notes say, or drawn by an analysis
        // the person has to open: the run's notification offers what its row does.
        if (prepared.made && (analysisShowing(method.id) !== null || (asked && !shown))) ticketWith(meta)?.offer({ label: 'Show', run: () => showLater(shownResult.id) });
        // A correction leaves what was computed before it: its notification offers to compute that again on it.
        const carries = carryLater(shownResult.id);
        if (carries !== null) ticketWith(meta)?.offer({ label: 'Carry over', run: carries });
        // The fields its labelings read, one left to Automatic as it resolved: what the data guard holds the run's
        // numbers to once it ran (`agent/bridge/data-guard.js` `SHAPED_INPUTS`). A numeric field groups no cells.
        const labelings = shownResult.recipe.inputs
          .filter(read => inputOfRole(method, read.role)?.kind === 'labeling' && planned.shape.labelings?.[read.role]?.numbers !== true)
          .map(read => read.key)
          .filter(key => typeof key === 'string');
        // What each result it made is: its id, its name, where it was written and its numbers.
        const resultSaid = (plan, result) => ({ result: plan.id, name: plan.name, arrays: arraysOfPlan(plan), ...(result.summary ?? {}) });
        // Its numbers' notes, each once: a ladder's rungs say the same of the cells none clusters.
        const numbersNotes = [...new Set(results.flatMap(result => (result.summary === null ? [] : method.notes(result.summary))))];
        // A result the browser had no room for is whole and shown, and goes with the visit; so does one read with parts missing.
        const held = heldForTheVisit({ noRoom: prepared.noRoom === true, code: codesTogether(results.map(result => result.code)) });
        const unkept = held?.sentence ?? null;
        // What each input read, by its names, beside the mapping's roles it followed.
        const value = computed.value();
        const { byId } = indexOf(value);
        const reads = recipeReads(method, filesNamed(method, shownResult.recipe, planned.asked.params), id => (byId.get(id) ?? value.inputs[id])?.recipe ?? null);
        const sources = await geneSetSources(method.options, planned.asked.params);
        const files = Object.fromEntries(Object.entries(planned.inputs).flatMap(([role, { file }]) => (file === undefined ? [] : [[role, file]])));
        const said = {
          // That it is not kept, how its inputs were resolved (an Automatic choice made without a fact it needed), what its batches cannot be
          // told apart from, then its numbers' own, then why its landing showed less than asked, then what the next
          // steps read now where it is a correction, then how to see values it made that nothing shows yet.
          notes: [...(unkept === null ? [] : [unkept]), ...planned.notes, ...((prepared.caution ?? null) === null ? [] : [prepared.caution]), ...numbersNotes, ...landed.notes, ...(landed.nextReads === null ? [] : [landed.nextReads]), ...(landed.offers === undefined ? [] : [landed.offers])],
          ...(Object.keys(reads).length === 0 ? {} : { reads }),
          ...(planned.followed.length === 0 ? {} : { followed: planned.followed.join(' ') }),
          ...(labelings.length === 0 ? {} : { labelings }),
          ...(asked || shown ? { shown } : {}),
          // Everything it asked for was there already.
          ...(planned.shown?.every(held => held !== null) === true ? { ran: false } : {}),
        };
        // The run's notification says what the person cannot see happen, however short the run was, of what was asked and
        // not of a step made first: that it is not kept, that the next steps read a correction now, what numbers that were asked for say, how
        // to see values nothing shows yet, and which column of a table the cells are colored by, which nobody chose.
        const tells = outcome => {
          const answer = method.answer?.(params, outcome) ?? null;
          const colored = landed.column === null ? null : `Colored by ${landed.column.label}`;
          const asItIs = readAsItIs(planned);
          const told = [landed.nextReads, answer, landed.offers ?? null, colored === null ? null : `${colored}, one of ${formatCount(landed.column.of)}`, ...asItIs.map(({ sentence }) => sentence), unkept].filter(sentence => sentence !== null);
          const corrected = results[0].elements.find(element => replacesMapped(results[0], element));
          ticketWith(meta)?.tell(told.length === 0 ? null : {
            // Each a sentence, with its own full stop or none, or a name.
            sentence: [method.describe(params, outcome), ...told].map((part, at, all) => (at === all.length - 1 || part.endsWith('.') ? part : `${part}.`)).join(' '),
            line: held !== null ? held.line : answer ?? (asItIs.length > 0 ? asItIs[0].line : colored ?? `Next steps read ${presentedRef(corrected).key}`),
            whileTrue: landed.nextReads === null ? null : withdraw => landing.whileRead(corrected, withdraw),
          });
          return outcome;
        };
        if (planned.sweep === undefined) return tells({ ...resultSaid(planned, results[0]), ...said, ...recipeOutcome(method, params, results[0].recipe.params, files, sources) });
        // A ladder: each rung by its value, ascending; what its recipes share as one recipe, the value each sets apart.
        const { each } = planned.sweep;
        const shared = Object.fromEntries(Object.entries(shownResult.recipe.params).filter(([key]) => key !== each));
        return tells({
          rungs: planned.rungs.map((rung, at) => ({ [each]: rung.params[each], ...resultSaid(rung, results[at]) })),
          ...said,
          ...recipeOutcome(method, params, shared, files, sources),
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // A result made again from its recipe

  /**
   * Have the results `target` read the values of that are mounted no more
   * (`resolve.js` `keptFirst`) kept in this browser before it is planned: one
   * whose values are not is made again as any result is, each in a run of
   * its own, or inside the run `target` is made in. None takes a place in the
   * queue behind `target`'s, which has none yet.
   */
  async function makeFirst(target, asks) {
    for (const id of resolver.keptFirst(target, target.recipeOf)) {
      if (await getAdapter().computedRecord(id, resolver.codeOfResult(id)) != null) continue;
      waitsFor.set(target.id, id);
      const host = inside.get(target.id) ?? null;
      if (host !== null) inside.set(id, host);
      try {
        await computed.make(id, { signal: host?.signal ?? null, ...asks });
      } finally {
        waitsFor.delete(target.id);
        inside.delete(id);
      }
    }
  }

  /**
   * Make the result `target.id` from its recipe (`computed-data.js`
   * `provide`): after the results it was computed from that are not here,
   * those it read the values of each in a run of its own (`makeFirst`), the
   * others in one run of the queue with it, or inside the run that reads it.
   * `heavy` asks the price of each run; `confirmLink`
   * and `confirmWhole` ask before its reference's link is requested and
   * before a file of it is downloaded whole (null: nothing asked).
   *
   * @returns {Promise<((error?: unknown) => void)|null>} Ends its own place in the queue, once the page has its values:
   *   a result whose run is over is never said to be not made. Null where it had none of its own
   */
  async function make(target, { heavy = null, confirmLink = null, confirmWhole = null } = {}) {
    // An array a notebook pushed is no method's to compute: it is stored again from the step that pushed it
    // (`pushes.js` `make`), which takes no turn in the queue.
    if (target.method === PUSHED_METHOD.id) {
      await pushes.make(target, { signal: inside.get(target.id)?.signal ?? null });
      return null;
    }
    await makeFirst(target, { heavy, confirmLink, confirmWhole });
    const within = inside.get(target.id) ?? null;
    const method = methodOf(target.method);
    // A making that opens a reference takes its place in the queue first (its row's Stop stops the opening), priced
    // once planned; one made inside a run opens it on that run's.
    /** @type {ReturnType<typeof queue.join>|null} */
    let ticket = null;
    const joined = () => {
      ticket ??= queue.join({ key: null, kind: 'make', method, origin: 'page', price: null, steps: [{ method: method.id, title: method.title, why: 'asked', ms: null }] });
      return ticket;
    };
    // The reference each recipe that reads one names, opened for the making as a person's run opens it, and let go
    // once it is made. A file its host serves only whole is asked about before it starts (`confirmWhole`).
    const held = [];
    const reference = async recipe => {
      const named = Object.fromEntries(REFERENCE_OPTIONS.map(({ key }) => [key, recipe.params[key] ?? null]));
      const on = within ?? joined();
      on.say('Opening the reference');
      const lease = await openReference(methodOf(recipe.method), named, {
        signal: on.signal, origin: 'page', confirmLink, waitOnPerson: null,
        confirmWhole,
      });
      on.say(null);
      held.push(lease);
      return lease;
    };
    try {
      let plans;
      let price;
      try {
        // A library file it reads and this browser has not is downloaded on its place in the queue, whose Stop stops it.
        const on = within ?? (readsLibrary(method) ? joined() : null);
        plans = await resolver.recipePlans(target, target.recipeOf, {
          signal: on?.signal ?? null, reference, onDownload: said => (on ?? joined()).say(downloadingText(said)),
        });
        on?.say(null);
        // Its sizing is part of the making, which the run it is made inside counts as not its own.
        for (const plan of plans) sized(null, plan);
        if (within !== null) {
          await makePlans(within, plans, within.signal, null);
          return null;
        }
        price = await priceOfPlans(plans, { signal: ticket?.signal ?? null });
        if (typeof heavy === 'function') await heavy({ ms: price.ms, bytes: price.downloadBytes, what: `computes ${method.title} again (${formatCountOf(price.cells, 'cell')})` });
      } catch (error) {
        ticket?.fail(error);
        throw error;
      }
      const steps = plans.map((plan, at) => ({ method: plan.method.id, title: plan.method.title, why: plan.why, ms: expectedMs(price.steps[at]), reuse: false }));
      if (ticket === null) ticket = queue.join({ key: null, kind: 'make', method, origin: 'page', price, steps });
      else ticket.priced(price, steps);
      let host = null;
      try {
        // A run that asked for it while it was planned has it already.
        host = inside.get(target.id) ?? await Promise.race([ticket.turn().then(() => null), new Promise(resolve => { waiting.set(target.id, resolve); })]);
      } catch (error) {
        waiting.delete(target.id);
        throw error;
      }
      waiting.delete(target.id);
      if (host !== null) {
        // A run that reads this result has its turn: it is made inside that run, and its own place is given up.
        ticket.end('done');
        await makePlans(host, plans, host.signal, null);
        return null;
      }
      try {
        await working(ticket, makePlans(ticket, plans, ticket.signal, 0, record => tellOther(ticket, target, record)));
      } catch (error) {
        endTicket(ticket, error);
        throw error;
      }
      const own = ticket;
      return error => endTicket(own, error);
    } finally {
      for (const lease of held) lease.release();
    }
  }

  /**
   * Say, at the end of a making a person or a restore had, that it gave
   * other values than the state names (`target.elements`), and that another
   * version of the method made those where their code says so (the state's
   * `code`). What is shown of the result, a coloring or a filter, is of the
   * values made now.
   */
  function tellOther(ticket, target, { elements }) {
    if (!valuesDiffer(target, { made: true, digests: Object.fromEntries(elements.map(element => [elementKey(element), element.digest])) })) return;
    const by = otherCodeOf(target.code).length === 0 ? '' : ', which another version of Cellucid computed';
    ticket.tell({
      sentence: `${upperFirst(methodOf(target.method).title)} computed again. The values came out different from the saved ones${by}; the new ones are shown.`,
      line: 'Different from the saved values',
    });
  }

  /**
   * Compute the plans of a making on a ticket: each stored unless it is
   * kept, one a later plan reads computed all the same. A plan whose chain
   * was laid out with too little room (`roomOf`) is made again with more,
   * the making begun again: what it links to of the plans before it is
   * kept by then, and computed again for it. `stored` is given the record
   * of the last plan's result, the one asked for, once it is stored.
   */
  async function makePlans(ticket, plans, signal, firstStep, stored = null) {
    let made = plans;
    for (;;) {
      const outcome = await makePlansOnce(ticket, made, signal, firstStep, stored);
      if (outcome === undefined) return;
      made = made.map((plan, at) => (at === outcome.at ? { ...plan, shape: outcome.shape } : plan));
    }
  }

  /** One making of `makePlans`: undefined once every plan is done, or the plan to make again and its shape. */
  async function makePlansOnce(ticket, plans, signal, firstStep, stored) {
    const adapter = getAdapter();
    if (adapter === null) throw new ActionRefused('The dataset this result is of is no longer open.', { code: 'run-dataset-closed' });
    const writes = [];
    // A making a run reads through (its place given up to the run) leaves the run what it knew.
    const before = ticket.held.codes;
    try {
      for (const plan of plans) {
        throwIfAborted(signal);
        const claim = await adapter.computedClaim(plan.id, plan.code);
        writes.push(claim.write ?? null);
      }
      if (writes[writes.length - 1] === null) return;
      // What a plan makes on its reference first (a basis the reference lacks), found kept there or made.
      for (const [at, plan] of plans.entries()) await innerResults(ticket, plan, signal, null, firstStep === null ? null : firstStep + at);
      // A kept result a plan that computes reads linked in the chain is computed again for it, and not stored again;
      // one it reads stored is read where it is kept.
      const computes = plans.map(() => false);
      for (let at = plans.length - 1; at >= 0; at--) {
        computes[at] = writes[at] !== null || plans.some((later, index) => index > at && computes[index] && Object.values(linkedFeeds(later.feeds)).some(feed => feed.method === at));
      }
      // A plan not computed here, kept already, is read stored: a feed from it names no plan of the chain.
      const { plans: run, at: chosen } = computingPlans(plans, (_, at) => computes[at]);
      // What a later plan reads of an earlier one is of its code, mounted or not.
      const codes = new Map(plans.map(plan => [plan.id, plan.code]));
      ticket.held.codes = codes;
      await closeEngine(ticket.held);
      ticket.held.forecast = run;
      for (const [index, plan] of run.entries()) {
        const at = chosen[index];
        if (firstStep !== null) ticket.begin(firstStep + at);
        try {
          const record = await computeAndStore(ticket, plan, writes[at], signal, { store: writes[at] !== null });
          if (record !== null) codes.set(plans[at].id, record.code);
          if (at === plans.length - 1) stored?.(record);
        } catch (error) {
          const shape = roomOf(plan, error, signal);
          if (shape === null) throw ended(error, plan, signal);
          for (const write of writes) if (write !== null) await adapter.computedAbort(write).catch(() => {});
          return { at, shape };
        }
        writes[at] = null;
        if (firstStep !== null) ticket.done(firstStep + at);
      }
    } catch (error) {
      for (const write of writes) if (write !== null) await adapter.computedAbort(write).catch(() => {});
      throw error;
    } finally {
      ticket.held.codes = before;
      await closeEngine(ticket.held);
    }
  }

  /**
   * A search (`search.js`): its plan made in its turn (`planOf`, a plan of the method whose `search` says what is
   * searched), computed on the ticket's chain of the method's search chain (`chain.js` `kernelChain`), its inputs
   * filled as a run's are; nothing is claimed, stored or landed, and however it ends the chain is closed and the cells
   * its plan told the reader are let go. Answers what the kernel reads of it (`kernel.searched`).
   *
   * @param {{held: Object, say: (phase: string) => void, owner: string}} ticket - The search's place in the queue
   * @param {(signal: AbortSignal) => Promise<Object>} planOf
   * @param {AbortSignal} signal
   */
  async function search(ticket, planOf, signal) {
    try {
      const plan = await planOf(signal);
      const ran = await computeSteps(ticket, plan, signal, null);
      return plan.method.kernel.searched(await madeContext(plan, ran, signal));
    } finally {
      await closeEngine(ticket.held);
      settleScopes();
    }
  }

  return Object.freeze({
    implementationOf,
    make,
    search,
    /** Forget every run and stop hearing the actions (the page's teardown). */
    close() {
      unsubscribe();
      for (const run of [...runs]) endRun(run);
      alone.clear();
      for (const release of expecting.values()) release();
      expecting.clear();
    },
  });
}

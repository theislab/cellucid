/**
 * @fileoverview The action history of the open dataset: its
 * trackers, each a tree of steps with branches, groups, turns, notes,
 * bookmarks and a journal of its own edits; the recorder the dispatcher
 * tells of every action; every move (undo, redo, jump, switch); every edit
 * (journaled, undoable from Recently deleted); replays; and the history's
 * own catalog actions (`definitions/history.js`), the one path the State
 * panel, agents, Python and R take.
 *
 * **Recording.** Before an action the touched domains' values are captured
 * (a change made outside an action is kept first as its own step), after it
 * again; one step is added when anything changed, on the branch the head is
 * on (`branches.js` `branchForNewStep`: a new branch when the head is not
 * its branch's tip, the branch is locked or "Branch here" is pending). A
 * step records who acted (`By`, the dispatch's meta), how long, its
 * parameters' version (`v`), its pseudocode line, and the hash of each input
 * its action reads (`provenance.js`). An agent's or a notebook's turn is a
 * record of its own (`turns.js`); an agent whose branch the person left
 * mid-turn is refused (`moved`).
 *
 * **An action that prepares** (`prepares`, `dispatcher.js`) is recorded in
 * two parts. At its plan the recorder takes a **reading** (`reading`): the
 * hash of each input it declares as shown then, narrowed to those its plan
 * read, and the time. Its long work then holds nothing of the history, so
 * the person acts, undoes, redoes and branches meanwhile. When it lands the
 * step is added at the head as it is then, with the reading as its inputs
 * and the time since the plan as its duration; an input changed meanwhile
 * makes it stale from the start, naming the step that changed it. A reading
 * keeps its values in the pool until it is released (`release`).
 *
 * **A step's texts.** Its label is its action's `describe`, one line of a
 * history row; its sentence is its action's `sentence` (`catalog.js`), with
 * the views it changed and the action that required it, what the methods
 * text and its details say. The views it changed are also its `views`,
 * which its row shows beside the label (`stepTexts`).
 *
 * **A chain** of required actions (`meta.chain`) records a step per action.
 * Consecutive steps of one chain, on one branch, by the person, are put in
 * one group named by the action that required them; a step of a chain says
 * what it was for in its sentence.
 *
 * **Paused** (`Tracker.paused`): changes apply and make no step;
 * the draft of what differs from the head is kept on the tracker (the
 * autosave keeps it); resuming adds one squashed step for it. A move while
 * paused with changes keeps them as one step first or discards them, as
 * `setPausedChoice` says (keep when nothing was said: work is never lost
 * silently).
 *
 * **Detail switches** (`offDomains()`): a domain switched off
 * (camera, layout) is not recorded (its change makes no step and is never a
 * change "outside the history"), is not moved by the history (a move leaves
 * it as it is), and is still captured (a step made while it is off holds its
 * value where it differs from the head's).
 *
 * **Moves** cost the steps between the two steps and the domains restored
 * (`tree.js` `valuesFrom`); the head's values are kept current. A move holds
 * the dispatcher's gate and waits for the actions running (`exclusive`).
 *
 * **Edits** (`journal.js`) record the exact records they replaced and made;
 * a restore puts them back exactly, or as new objects when later edits
 * changed what they made (a deleted step or branch is applied again by name
 * on its nearest surviving step). Deleting a step applies again only the
 * steps below it that changed or read what it changed, with Cancel.
 *
 * Subscribers hear `{kind, tracker, ...}`: `step` (`steps`: records
 * written), `moved` (`head`), `edited` (`op`, `journal`, `steps`, `removed`;
 * `journalRemoved`: entries an exact restore took out of Recently deleted),
 * `tracker`, `loaded`, `replayed` (`report`), `recording` (`on`), `chat`.
 *
 * @module app/history/history
 */

import { DOMAIN_IDS, PER_VIEW_DOMAINS, REREADING_DOMAINS, domainName, withDerivedDomains } from '../actions/domains.js';
import { ActionRefused } from '../actions/dispatcher.js';
import { ParamsNotUpgradable, outsideActOf, sentenceOf, upgradeParams } from '../actions/catalog.js';
import { abortReason, awaitWithSignal, isCancellation, onAbort, throwIfAborted } from '../../utils/abort.js';
import { claimWaitsOnPerson } from '../../utils/person-wait.js';
import { formatCountOf } from '../../utils/format-units.js';
import {
  createBy, createGroup, createStep, HISTORY_ID_PATTERNS, HISTORY_SENTENCES, idNumber, idOf, nameKey, nameProblem, OUTSIDE_CHANGE_TYPE,
  HistoryModelError, NAMES_A_VIEW, knownDomainsOnly, sameBy, squashedLabel, stepSentence, suffixedName, validateHistory, validateTracker,
} from './model.js';
import {
  branchOf, commonAncestor, insertStep, isOnPath, liveTracker, newTracker, orderedDomains, redoTarget,
  referencedHashes, stepHashes, stepOf, trackerRecord, valuesAt, valuesFrom,
} from './tree.js';
import { activeBranchAt, branchForNewStep, branchNamed, checkedName, placeStep, planBranchDelete, stepNamed, takeOut } from './branches.js';
import { beginEdit, commitEdit, membershipStepIds, rollbackEdit } from './journal.js';
import { bindingRefusal, byOfMeta, noteTurnOutside, noteTurnStep, turnUndoPlan } from './turns.js';
import { readsOf, staleOnPath, staleSteps } from './provenance.js';
import { foreignActions } from '../session/app-stamp.js';
import { arraysOfStep, createParts } from './parts.js';
import { everyStep } from './step-records.js';
import { searchSteps } from './search.js';
import { stepOfReader, trackerAsSent } from './describe.js';
import { HistoryValueUnreadable, createValuePool, hashShape, shapeArrays } from './value-pool.js';
import { createDeleteRestore } from './delete-restore.js';
import { createHistoryActions } from './actions.js';
import { arraysOfOutcome, cellsLeftOutNote, isReplayable, mapParams, mappingWithArrays, namesCells, stepParamsIn, withoutCellsElsewhere } from './replay.js';
import { quoteName } from '../actions/targets/names.js';
import { viewLabelsInValue, viewNameInValue } from '../actions/targets/views.js';
import { sameValue } from '../state/domains/same-value.js';
import { HISTORY_WAITS_FOR_DATASET } from '../../words/no-dataset.js';
import { onNextMacrotask } from '../../utils/yield-macrotask.js';
import { createListenerSet } from '../../utils/listener-set.js';
import { promiseWithResolvers } from '../../utils/promise-resolvers.js';
import { isObjectRecord } from '../../utils/exact-record.js';

/**
 * Keep only what a timeline needs of an outcome (counts, names), never arrays
 * of cells: its scalars; `arrays`, the stored arrays the step made, each by
 * its slot and key (`replay.js` `arraysOfOutcome`: a replay compares them
 * with the keys it made here); of a computation that made several results
 * (a ladder), `rungs`, each kept as an outcome is, in order (its arrays
 * read from them: `compute/computed-value.js` `arraysMadeBy`); and
 * `resolved`, what a computation's recipe resolved (its params: choices
 * and numbers, never cells), which its label is said from
 * (`definitions/compute.js`), so a label said again from the step reads
 * what the run did.
 */
function summarizeOutcome(outcome) {
  if (outcome === null || outcome === undefined || typeof outcome !== 'object') return null;
  const out = {};
  for (const [key, value] of Object.entries(outcome)) {
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) out[key] = value;
  }
  if (Array.isArray(outcome.rungs)) out.rungs = outcome.rungs.map(summarizeOutcome).filter(rung => rung !== null);
  const arrays = Array.isArray(outcome.rungs) ? null : arraysOfOutcome(outcome);
  if (arrays !== null) out.arrays = arrays;
  if (isObjectRecord(outcome.resolved)) out.resolved = structuredClone(outcome.resolved);
  return Object.keys(out).length ? out : null;
}

const refuse = (message, code, type = null) => new ActionRefused(message, { code, type });

/** The `By` of the history's own steps for a change made outside an action. */
const OUTSIDE_BY = Object.freeze({ origin: 'outside', agent: null, model: null, host: null, person: null, turn: null });

/** A move's choice while paused with changes: keep them as one step first, or discard them. */
const PAUSED_CHOICES = Object.freeze(['keep', 'discard']);

/**
 * `value` with every string in `names` (a generated id) replaced by its name,
 * as a value or as an object's key, at any depth; typed arrays as they are.
 * @param {unknown} value
 * @param {Map<string, string>} names
 */
export function renamedIds(value, names) {
  if (typeof value === 'string') return names.get(value) ?? value;
  if (Array.isArray(value)) return value.map(item => renamedIds(item, names));
  if (value === null || typeof value !== 'object' || ArrayBuffer.isView(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [names.get(key) ?? key, renamedIds(item, names)]));
}

/**
 * @param {{
 *   dispatcher: ReturnType<typeof import('../actions/dispatcher.js').createActionDispatcher>,
 *   domains: ReturnType<typeof import('../actions/domains.js').createDomainRegistry>,
 *   dataset: {id: string|null, name: string|null, cellOrder: object|null},
 *   newTrackerId: () => string,
 *   now?: () => number,
 *   pool?: ReturnType<typeof createValuePool>,
 *   offDomains?: () => string[],
 *   recordNewTrackers?: () => boolean,
 *   person?: () => (string|null),
 *   openSaved?: ((id: string) => Promise<object>)|null,
 *   reapplyMs?: (type: string) => (number|null),
 *   cellsNamed?: ((name: string, options: {signal: AbortSignal|null}) => Promise<ArrayLike<number>>)|null,
 * }} options - `cellsNamed`: the open cells of the dataset shown with an obs name (a replay keeps a cell named
 *   so where one has it, `replay.js` `withoutCellsElsewhere`), or null where none is read; `reapplyMs`: what applying a recorded step of an action again in its place costs where that is not
 *   what the step took when it was recorded (an action that prepares finds its result, its long work not done
 *   again), or null; `offDomains`: the domains History settings switched off (camera, layout); `recordNewTrackers`:
 *   Settings › Record history for new datasets; `person`: the name the person chose to record, or null;
 *   `openSaved`: the source of a saved state of this browser (`autosave.js` `openSavedState`), for `history.replay`;
 *   `nextTask`: run a function in the page's next task (what tells one gesture's events, fired in one
 *   task, from the next gesture's; a test passes its own to step tasks by hand)
 */
export function createHistory({
  dispatcher, domains, dataset, newTrackerId, now = () => Date.now(), pool = createValuePool(),
  offDomains = () => [], recordNewTrackers = () => true, person = () => null, openSaved = null,
  nextTask = onNextMacrotask, reapplyMs = () => null, cellsNamed = null,
}) {
  if (typeof newTrackerId !== 'function') throw new TypeError('The history needs newTrackerId()');
  const catalog = dispatcher.catalog;
  /** Every tracker, removed ones (in Recently deleted) included, in the order they started. */
  const trackers = new Map();
  let active = null;
  /** The value hash of every domain as shown now. */
  let shown = {};
  /** The value hash of every domain at the active tracker's head (kept current). */
  let headValues = {};
  /** "Branch here": the name the next step's new branch takes, from the step shown. */
  let pending = null;
  /**
   * The step the next change of its kind may merge into: the one just
   * recorded in this live sequence, never a step reached by a move (a tip
   * jumped to keeps what it recorded). Any other event ends it.
   */
  let coalesceStep = null;
  /** Trackers by recency of use (the one shown first after removing the one in use). */
  let usedOrder = [];
  /**
   * For each tracker a session file added, the steps it recorded with an
   * action this catalogue cannot replay as recorded, by id, each with the
   * sentence said of it (`session/app-stamp.js` `foreignActions`, from the
   * file's stamps): a replay and a delete's re-apply flag them, never
   * dispatch them. Only the file says it, so it is kept for this page.
   */
  const foreignSteps = new Map();
  /** The sentence said of a step of `trackerId` a file recorded with an action this catalogue cannot replay as recorded, or null. */
  const foreignOf = (trackerId, stepId) => foreignSteps.get(trackerId)?.get(stepId) ?? null;
  /** What a move while paused with changes does: one move's choice, or the paused period's. */
  let pausedChoice = { next: null, remembered: null };
  let exclusiveTail = Promise.resolve();
  /** Whether an exclusive task runs now, and its end (an observed change waits for it). */
  let exclusiveBusy = false;
  let exclusiveDone = Promise.resolve();
  /**
   * What asks for heavy work the exclusive operation running finds (`heavy`
   * of `exclusive`: the action's `ctx.heavy`, by its dispatch's signal), or
   * null: the person acting, a replay, a session.
   */
  let exclusiveHeavy = null;
  /**
   * Each own action's dispatch signal → its `ctx.heavy` and `ctx.waitOnPerson`
   * (`exclusive` finds them by the signal it is given).
   */
  const askersOfSignal = new WeakMap();
  let restoringDepth = 0;
  let observedTail = Promise.resolve();
  /** Each observed change waiting for the work it set off → the domains it touches, with what follows them. */
  const pendingObserved = new Map();
  /**
   * The changes observed so far, counted, and for each domain the count at
   * the last one on it: a capture begun at count `n` may hold a change nothing
   * has recorded yet when a domain it took moved past `n` (`observedSince`).
   */
  let observedCount = 0;
  const lastObservedOn = new Map();
  /**
   * Resolves once every change observed so far that touches one of
   * `domains` is recorded (every one when `domains` is null): those recorded
   * in turn (`observedTail`) and those waiting for the work they set off
   * (`pendingObserved`). One on other domains still waiting holds nothing
   * back. A round waits for what was under way at its start and ends the
   * wait once nothing more came meanwhile.
   */
  async function observedRecorded(domains = null) {
    const meets = touches => domains === null || touches.some(id => domains.includes(id));
    for (;;) {
      const tail = observedTail;
      const waiting = [...pendingObserved].filter(([, touches]) => meets(touches)).map(([done]) => done);
      await Promise.all([tail, ...waiting]);
      if (tail === observedTail && ![...pendingObserved.values()].some(meets)) return;
    }
  }
  /** Whether a change on one of `domains` was observed after the count was `count`. */
  function observedSince(count, domains) {
    return domains.some(id => (lastObservedOn.get(id) ?? 0) > count);
  }
  /** The person's moves so far, and the count each turn last saw (`carryTurn`, `bindingRefusal`). */
  let personMoves = 0;
  const turnSeen = new Map();
  /** The observed changes not yet recorded, with the domains each touches and its task (`recordObservedNow`). */
  const observedChanges = new Set();
  /** The page's task the changes observed now are in: counted up when a task that observed one ends. */
  let taskCount = 0;
  let taskEnding = false;
  function observedTask() {
    if (!taskEnding) {
      taskEnding = true;
      nextTask(() => { taskCount++; taskEnding = false; });
    }
    return taskCount;
  }
  /**
   * Values a capture added to the pool that no record holds yet: only what is
   * shown, the head's values, the paused draft of the tracker in use or work
   * under way name them. Each goes from the pool once none of those does
   * (`sweep`), or stays once a record takes it (`claim`). An action that
   * changed nothing, a canceled one and a paused change keep nothing.
   */
  const transient = new Set();
  /**
   * What work under way captured and has not put where it is named yet (each
   * domain → hash, filled as each value is taken): an action's state before
   * it until it is shown, an observed change's readings until it is
   * recorded, a reconcile's until it is shown (an action's state after it is
   * its token's `after`). A capture takes one domain after another across
   * awaits, and other work may end and sweep meanwhile, so each value is held
   * from the moment it is taken (`heldByWork`), never only once the last one
   * is.
   */
  const workCaptures = new Set();
  /**
   * The values the step being merged into (a camera gesture, a slider drag)
   * made and only its after-values hold: one a later merge replaces goes from
   * the pool, so a gesture of 200 changes keeps one value.
   */
  let gesture = { step: null, owned: new Set() };
  /**
   * The readings open now (`recorder.reading`): the inputs an action that
   * prepares read at its plan, each until it is released. Their values are
   * held one by one, as what is shown is (`heldByWork`): the work between a
   * plan and its landing takes minutes, and holding the pool whole
   * (`pool.hold`) would keep every value released meanwhile.
   */
  const openReadings = new Set();
  /**
   * The last step recorded for a chain of required actions (`meta.chain`):
   * `{id, tracker, step, group}`, `group` the group the chain made (null
   * before its second step); null once any other step was recorded.
   */
  let chainTail = null;
  /** Which part of a value a step made or read, and whether two values hold it the same (`parts.js`). */
  const parts = createParts({ domains, pool, catalog });
  const listeners = createListenerSet('the history');
  let destroyed = false;
  /** Stops keeping what turns do outside the state (set once the history listens). */
  let stopOutside = () => {};

  function notify(kind, detail = {}) {
    listeners.notify({ kind, ...detail });
  }

  function off() {
    const ids = offDomains();
    return Array.isArray(ids) ? ids.filter(id => DOMAIN_IDS.includes(id)) : [];
  }

  function requireActive() {
    if (active === null) throw new Error('The history has no tracker yet');
    return active;
  }

  function liveTrackers() {
    return [...trackers.values()].filter(tracker => tracker.removed === null);
  }

  /**
   * The values of `ids` as shown now, each kept in the pool and named in
   * `into` (domain → hash, returned) as soon as it is taken. A caller whose
   * values something names only later holds `into` meanwhile
   * (`workCaptures`); one that shows them uses `captureShown`.
   */
  async function capture(ids, into = {}) {
    for (const id of orderedDomains(ids)) {
      const value = await domains.owner(id).capture();
      const { hash, added } = await pool.putNew(value);
      if (added) transient.add(hash);
      into[id] = hash;
    }
    return into;
  }

  /** `capture` of what is shown: each value is part of `shown` as soon as it is taken. Returns the values taken. */
  async function captureShown(ids) {
    const taken = {};
    for (const id of orderedDomains(ids)) {
      await capture([id], taken);
      shown = { ...shown, [id]: taken[id] };
    }
    return taken;
  }

  /** A record holds these hashes now: they stay in the pool until a prune finds nothing refers to them. */
  function claim(hashes) {
    if (transient.size === 0) return;
    for (const hash of hashes) transient.delete(hash);
  }

  /** `${domain}\0${hash}\0${overlays}` → the hash of the value's canonical form, computed once. */
  const canonicalHashes = new Map();

  /**
   * The user fields' generated ids a `field-overlays` value holds, each with
   * the name its canonical form gives it (`user_1`, … in order:
   * `canonicalFieldOverlays`), or null when it holds none.
   */
  function userFieldNames(overlays) {
    const value = overlays === undefined || overlays === null ? null : pool.shape(overlays);
    const ids = Array.isArray(value?.userFields) ? value.userFields.map(item => item.id) : [];
    return ids.length === 0 ? null : new Map(ids.map((id, index) => [id, `user_${index + 1}`]));
  }

  /**
   * `value` (a part a step read, naming user fields by id) with each user
   * field's id as the canonical form of the state whose `field-overlays`
   * hash is `overlays` names it (`canonicalValue`); as it is when that state
   * holds no user field.
   */
  function canonicalIds(value, overlays) {
    const names = userFieldNames(overlays);
    return names === null ? value : renamedIds(value, names);
  }

  /**
   * A value in its canonical form (`canonicalOf` is its hash): what a delete
   * compares a part of (`delete-restore.js`). Made from the value's shape
   * (`value-pool.js`): a comparison reads no array, so none is read back
   * from storage for it.
   */
  function canonicalValue(domain, hash, overlays = undefined) {
    let value = pool.shape(hash);
    if (!domains.has(domain)) return value;
    const owner = domains.owner(domain);
    const names = domain === 'field-overlays' ? null : userFieldNames(overlays);
    if (typeof owner.canonical === 'function') value = owner.canonical(value);
    return names === null ? value : renamedIds(value, names);
  }

  /**
   * The hash of a value's canonical form: its generated ids renamed and its
   * times dropped by its domain's owner (`domains.js`), and every user
   * field's generated id it names (a color, a filter, a view of a field
   * made by a step) renamed as the `overlays` value beside it names it
   * (the state's `field-overlays` hash), or the hash itself for a value with
   * none. Verify and a delete's "did this input change" compare these; a
   * restore puts back the value itself.
   */
  async function canonicalOf(domain, hash, overlays = undefined) {
    if (hash === undefined || !domains.has(domain)) return hash;
    const owner = domains.owner(domain);
    const names = domain === 'field-overlays' ? null : userFieldNames(overlays);
    if (typeof owner.canonical !== 'function' && names === null) return hash;
    const key = `${domain}\u0000${hash}\u0000${names === null ? '' : overlays}`;
    let out = canonicalHashes.get(key);
    if (out === undefined) {
      out = await hashShape(canonicalValue(domain, hash, overlays));
      canonicalHashes.set(key, out);
    }
    return out;
  }

  /**
   * Whether two values of a domain are the same but for generated ids and
   * times; `overlaysA`, `overlaysB`: the `field-overlays` hash of the state
   * each belongs to, so a user field made again under a new id (a replay, a
   * step applied again) is the same field.
   */
  async function sameCanonical(domain, a, b, overlaysA = undefined, overlaysB = undefined) {
    return a === b || (await canonicalOf(domain, a, overlaysA)) === (await canonicalOf(domain, b, overlaysB));
  }

  /** Every hash a step record names. */
  function hashesOfStep(step) {
    return [...Object.values(step.before), ...Object.values(step.after), ...Object.entries(step.reads).filter(([key]) => key !== 'history').map(([, hash]) => hash)];
  }

  /**
   * The values work under way read or captured and has not recorded yet:
   * the inputs of each open reading and of each action being recorded (its
   * step will name them, `Step.reads`), the state after an action as it is
   * captured, and what other work captured and names nowhere yet
   * (`workCaptures`). Each stays in the pool until that work is
   * recorded or ends, whatever replaces it in what is shown meanwhile.
   */
  function heldByWork() {
    const out = new Set();
    const add = reads => {
      for (const [input, hash] of Object.entries(reads ?? {})) if (input !== 'history') out.add(hash);
    };
    for (const reading of openReadings) add(reading.reads);
    for (const token of openTokens) {
      add(token.reads);
      for (const hash of Object.values(token.after)) out.add(hash);
    }
    for (const captured of workCaptures) for (const hash of Object.values(captured)) out.add(hash);
    return out;
  }

  // What shown state uses, which the pool never moves out of memory (`value-pool.js`): what is shown, the
  // head's values, the paused draft in use, what work under way read or captured, and captures no record took yet.
  pool.shownBy(() => [
    ...Object.values(shown), ...Object.values(headValues), ...Object.values(active?.paused?.draft ?? {}), ...heldByWork(), ...transient,
  ]);

  /**
   * The parameters of actions being recorded, as the pool keeps them (their
   * shapes): the arrays they name stay in the pool until the step that
   * names them is recorded (`prune`).
   */
  const paramsByWork = new Set();

  /** `params` as a step records them: their typed arrays kept by the pool, named by digest (`value-pool.js` `keepParams`). */
  async function keptParams(params) {
    const [kept] = await pool.keepParams([params]);
    return kept;
  }

  /** Drop the values a capture made that nothing holds any more (shown, the head, the paused draft in use, what work under way read or captured). */
  function sweep() {
    // What was shown until now may be an earlier step's alone from here on: the pool may move its arrays out.
    pool.shownChanged();
    if (transient.size === 0) return;
    // The paused draft is what is shown against the head: kept current before it is read.
    if (active !== null && active.paused !== null) notePaused(active);
    const held = new Set([...Object.values(shown), ...Object.values(headValues), ...Object.values(active?.paused?.draft ?? {}), ...heldByWork()]);
    for (const hash of [...transient]) {
      if (held.has(hash)) continue;
      transient.delete(hash);
      pool.release(hash);
    }
  }

  // -------------------------------------------------------------------------
  // Showing values

  /**
   * Put back `target` (domain → hash), in domain order, for each domain whose
   * value differs from what is shown when its turn comes; what is shown is
   * captured again after each (after a domain whose restore reads the dataset
   * again, every domain is). Each owner is given the other values put back
   * (`target(id)`: a domain restored before its dependants takes them into
   * account, the data mapping the Expression values its matrix is shown in)
   * and `heavy`, which asks for heavy work its restore finds (the cells'
   * totals of normalized values: the running action's `ctx.heavy`, null
   * otherwise, and for a rollback, which puts back what was shown).
   *
   * `failed`: a load's list of the parts it could not put back. Given,
   * a domain whose owner refuses its value (a value written by an earlier
   * version of Cellucid, which this one cannot read; a failure while it was
   * put back) keeps what is shown and is listed `{part: 'domain', domain,
   * error}`, and the next domain is put back; a cancellation, or the dataset
   * replaced, still ends it whole. Not given (a move), one failure ends it.
   */
  async function putBack(target, signal, { heavy = exclusiveHeavy, failed = null } = {}) {
    const restored = [];
    let failure = null;
    // The values put back, and what is shown until each is (an owner that refuses is given it again), are in
    // memory for the pass: one the pool keeps in storage is read back first.
    let loaded = () => {};
    try {
      loaded = await pool.load([...Object.values(target), ...Object.values(shown)]);
      await putBackEach(target, signal, { heavy, failed, restored });
    } catch (error) {
      // A value storage no longer gives back refuses the move in words a person reads; what was shown stays.
      failure = { error: error instanceof HistoryValueUnreadable ? Object.assign(new ActionRefused(error.message, { code: 'unavailable' }), { cause: error }) : error };
    } finally {
      loaded();
    }
    // Every domain is back (or this pass ended on one): an owner that kept what the value it left
    // named until now drops it (`domains.js`, `settle`). After a failure too: the caller's own
    // restore of what was shown passes over a domain that already shows it.
    if (!destroyed && restored.length > 0) {
      try {
        await domains.settle(restored);
      } catch (error) {
        if (failure === null) failure = { error };
        else if (failure.error !== null && typeof failure.error === 'object') failure.error.settleError ??= error;
      }
      // What a settled owner dropped may have been named by a domain this pass did not put back (one switched
      // off, one whose restore failed): what follows a settled domain is captured again, as after its restore.
      const settled = restored.filter(id => typeof domains.owner(id).settle === 'function');
      if (!destroyed && settled.length > 0) {
        try {
          await captureShown(withDerivedDomains(settled));
        } catch (error) {
          if (failure === null) failure = { error };
        }
      }
    }
    if (failure !== null) throw failure.error;
    // Stopped while its last domain was put back: the caller puts back what was shown.
    throwIfAborted(signal);
  }

  /** `putBack`'s pass over the domains; `restored` gathers each domain whose owner was asked to restore. */
  async function putBackEach(target, signal, { heavy, failed, restored }) {
    const valueOf = id => (Object.hasOwn(target, id) ? pool.get(target[id]) : undefined);
    for (const id of orderedDomains(Object.keys(target))) {
      if (shown[id] === target[id]) continue;
      if (destroyed) throw new Error('The dataset was replaced; its history no longer applies');
      throwIfAborted(signal);
      const was = shown[id];
      restored.push(id);
      try {
        await domains.owner(id).restore(pool.get(target[id]), { signal, heavy, target: valueOf });
      } catch (error) {
        const partial = failed !== null && !destroyed && !isCancellation(error) && signal?.aborted !== true;
        if (partial && was !== undefined) {
          // A part left as it was shown: its owner may have put back some of it before it refused
          // (a control set, its renderer refusing), so what it showed is put back in turn.
          try {
            await domains.owner(id).restore(pool.get(was), { signal: null, heavy: null, target: id2 => (id2 === id ? pool.get(was) : valueOf(id2)) });
          } catch { /* what it shows now is captured below; the restore's own failure is reported */ }
        }
        if (!destroyed) {
          // What it (and, after one that reads the dataset again, every domain) shows now.
          const again = partial && REREADING_DOMAINS.includes(id) ? DOMAIN_IDS : [id];
          try { await captureShown(again); } catch { /* the restore's own failure is reported */ }
        }
        if (!partial) throw error;
        failed.push({ part: 'domain', domain: id, error });
        continue;
      }
      // Captured again: the domain, the domains that follow it, or every domain after one that reads the dataset again.
      await captureShown(REREADING_DOMAINS.includes(id) ? DOMAIN_IDS : withDerivedDomains([id]));
    }
  }

  /**
   * Put back `target`; on a failure what was shown comes back. `failed`: a
   * load's parts not put back (`putBack`), each listed and the rest restored.
   */
  async function restoreTo(target, { signal = null, failed = null } = {}) {
    const from = { ...shown };
    restoringDepth++;
    try {
      await putBack(target, signal, { failed });
    } catch (error) {
      if (!destroyed) {
        try { await putBack(from, null, { heavy: null }); } catch (rollbackError) { error.rollbackError = rollbackError; }
      }
      throw error;
    } finally {
      restoringDepth--;
    }
  }

  /** `values` with the domains switched off left as they are shown (a move never moves them). */
  function withoutOff(values) {
    const out = { ...values };
    for (const id of off()) if (shown[id] !== undefined) out[id] = shown[id];
    return out;
  }

  /**
   * Run `task` alone: actions wait at the gate, and the ones running finish
   * first. Not reentrant: code inside a task calls the inner functions
   * (`requireExclusive`), never `exclusive` again (it would wait for itself).
   * A change observed while a task runs is recorded after it, against what is
   * shown then (`recordObservedNow`).
   *
   * `signal`: what stops it (the dispatch of the history's action: the
   * person's Stop of an agent, the page closing). Stopped while it waits for
   * its turn, it never runs, as an action stopped at the
   * dispatcher's gate never does, and its caller hears so at once; a move
   * passes it on to its restore (stopped there, what was shown comes back
   * and the caller hears once it has). What its restores ask the person (a
   * sign-in window while cells are read again) is its action's wait on them
   * (`ctx.waitOnPerson`, claimed through `utils/person-wait.js`).
   */
  function exclusive(task, { signal = null, heavy = signal === null ? null : (askersOfSignal.get(signal)?.heavy ?? null) } = {}) {
    const waitOnPerson = signal === null ? null : (askersOfSignal.get(signal)?.waitOnPerson ?? null);
    let started = false;
    const run = exclusiveTail.then(async () => {
      throwIfAborted(signal);
      // A gesture still settling (a camera drag recorded at its settle) is
      // ended now and recorded first, and a change waiting for the work it set
      // off is recorded first: a move never starts before the change it would
      // move away from is a step.
      await dispatcher.settle();
      await dispatcher.whenApplied();
      await observedRecorded();
      throwIfAborted(signal);
      started = true;
      exclusiveBusy = true;
      // Every value it holds stays readable while it runs (a rollback puts back what was shown).
      const unhold = pool.hold();
      const { promise: done, resolve: release } = promiseWithResolvers();
      exclusiveDone = done;
      exclusiveHeavy = heavy;
      const unclaim = waitOnPerson === null ? () => {} : claimWaitsOnPerson(() => waitOnPerson);
      try {
        return await task();
      } finally {
        unclaim();
        exclusiveHeavy = null;
        exclusiveBusy = false;
        sweep();
        unhold();
        release();
      }
    });
    exclusiveTail = run.then(() => undefined, () => undefined);
    if (signal === null) return run;
    return new Promise((resolve, reject) => {
      // Still waiting for its turn: ended now (when its turn comes it does nothing).
      const stopWaiting = onAbort(signal, () => {
        if (!started) reject(abortReason(signal));
      });
      run.then(value => {
        stopWaiting();
        resolve(value);
      }, error => {
        stopWaiting();
        reject(error);
      });
    });
  }

  /** Inner operations (moves, edits) run only inside `exclusive`. */
  function requireExclusive(what) {
    if (!exclusiveBusy) throw new Error(`${what} runs only inside an exclusive operation of the history`);
  }

  /** Move the active tracker's head to `stepId` and show it (inside an exclusive operation). */
  async function show(tracker, stepId, { signal = null } = {}) {
    stepOf(tracker, stepId);
    const target = tracker === active ? valuesFrom(tracker, tracker.headId, headValues, stepId) : valuesAt(tracker, stepId);
    await restoreTo(withoutOff(target), { signal });
    tracker.headId = stepId;
    tracker.activeBranch = activeBranchAt(tracker, stepId);
    if (tracker === active) headValues = target;
    pending = null;
    coalesceStep = null;
    notify('moved', { tracker: tracker.id, head: stepId, branch: tracker.activeBranch });
  }

  // -------------------------------------------------------------------------
  // Paused

  /** The domains (and their hashes as shown) that differ from the head while paused. */
  function pausedDraft(tracker = active) {
    if (tracker === null || tracker !== active) return tracker?.paused?.draft ?? null;
    const offIds = new Set(off());
    const draft = {};
    for (const id of DOMAIN_IDS) {
      if (offIds.has(id)) continue;
      if (shown[id] !== undefined && shown[id] !== headValues[id]) draft[id] = shown[id];
    }
    return Object.keys(draft).length === 0 ? null : draft;
  }

  /** The paused draft laid over `target` when the head's values change under it: its domains stay as shown. */
  function pausedDraftAt(tracker, target) {
    if (tracker.paused === null) return null;
    const draft = {};
    for (const id of DOMAIN_IDS) if (shown[id] !== undefined && shown[id] !== target[id] && tracker.paused.draft?.[id] !== undefined) draft[id] = shown[id];
    return draft;
  }

  /** Keep the paused draft current on the tracker (what the autosave keeps), and who acted. */
  function notePaused(tracker, by = null) {
    if (tracker.paused === null) return;
    const draft = pausedDraft(tracker);
    const authors = tracker.paused.by;
    const changedAuthors = by !== null && !authors.some(other => sameBy(other, by));
    if (changedAuthors) authors.push({ ...by });
    if (JSON.stringify(draft) !== JSON.stringify(tracker.paused.draft) || changedAuthors) {
      tracker.paused.draft = draft;
      notify('recording', { tracker: tracker.id, on: false, draft: draft !== null });
    }
  }

  /**
   * Keep what changed while paused as one squashed step (cause `paused`) at
   * the head, by `by`. Returns the step, or null when nothing differs.
   */
  function squashPaused(tracker, by) {
    // The tracker in use: what is shown differs from its head; another: the draft its record keeps.
    const base = tracker === active ? headValues : valuesAt(tracker, tracker.headId);
    const kept = tracker === active ? pausedDraft(tracker) : tracker.paused.draft;
    const draft = kept === null ? {} : Object.fromEntries(Object.entries(kept).filter(([id, hash]) => base[id] !== hash));
    if (Object.keys(draft).length === 0) {
      tracker.paused.draft = null;
      return null;
    }
    const touches = orderedDomains(Object.keys(draft));
    const authors = tracker.paused.by.length > 0 ? tracker.paused.by.map(each => ({ ...each })) : [{ ...by }];
    const step = appendRecord(tracker, {
      kind: 'squashed', by, at: tracker.paused.at ?? now(), until: now(), touches,
      before: Object.fromEntries(touches.map(id => [id, base[id]])),
      after: Object.fromEntries(touches.map(id => [id, draft[id]])),
      squashed: { cause: 'paused', count: null, by: authors, carried: { notes: [], bookmarks: [] } },
      label: null,
    }, { turnLabel: null });
    tracker.paused.draft = null;
    tracker.paused.by = [{ ...by }];
    tracker.paused.at = now();
    return step;
  }

  /** Before a move while paused: keep the changes as one step (returned), or let the move discard them (null). */
  function settleBeforeMove(tracker, by) {
    if (tracker !== active || tracker.paused === null || pausedDraft(tracker) === null) return null;
    const choice = pausedChoice.next ?? pausedChoice.remembered ?? 'keep';
    pausedChoice.next = null;
    if (choice === 'keep') return squashPaused(tracker, by);
    // Discarded: the draft goes with the move, so leaving the tracker and coming back never brings it back.
    tracker.paused.draft = null;
    notify('recording', { tracker: tracker.id, on: false, draft: false });
    return null;
  }

  // -------------------------------------------------------------------------
  // Recording

  function coalesceKeyOf(definition, params) {
    return definition.coalesce === null ? null : `${definition.type}:${definition.coalesce(params)}`;
  }

  function codeOf(definition, params) {
    try { return definition.code(params); } catch { return null; }
  }

  /**
   * Add a step at the head of `tracker` from its facts: on the head's branch
   * or a new one (`branchForNewStep`), its turn kept (`turns.js`). The
   * squashed and outside kinds name their facts; an action's come from its
   * definition. Returns the step.
   */
  function appendRecord(tracker, fields, meta) {
    const id = idOf('step', tracker.nextStep);
    // A squashed step says what it stands for unless it keeps the label it was recorded with (a replay's).
    const domainLabel = fields.label ?? (fields.kind === 'squashed' ? squashedText(fields.squashed, fields.touches) : fields.type);
    const mine = tracker === active;
    // A branch or a turn named after the step (an agent's "Claude: …") is named from its label as the data guard lets
    // it out: a name is said to every reader as it was made (`describe.js` `stepOfReader`).
    const named = stepOfReader({ type: fields.type ?? null, params: fields.params ?? null, outcome: fields.outcome ?? null, label: domainLabel }, catalog).label;
    const where = branchForNewStep(tracker, { pending: mine ? pending : null, by: fields.by, label: named, at: fields.at, stepId: id });
    const step = createStep({
      id, parent: tracker.headId, branch: where.branch, kind: fields.kind ?? 'action', type: fields.type ?? null,
      params: fields.params ?? null, v: fields.v ?? null, code: fields.code ?? null, label: domainLabel,
      sentence: fields.sentence ?? domainLabel, by: fields.by, at: fields.at, until: fields.until ?? fields.at,
      merged: fields.merged ?? 1, ms: fields.ms ?? null, touches: fields.touches, views: fields.views ?? [],
      before: fields.before, after: fields.after, reads: fields.reads ?? {},
      outcome: fields.outcome ?? null, coalesceKey: fields.coalesceKey ?? null, replayOf: fields.replayOf ?? null,
      squashed: fields.squashed ?? null, group: null,
    });
    // A turn going on right after its own steps in a group stays in that group (a group holds whole turns).
    const parentStep = stepOf(tracker, tracker.headId);
    if (step.by.turn !== null && parentStep.group !== null && parentStep.by.turn === step.by.turn && parentStep.branch === step.branch) {
      step.group = parentStep.group;
    }
    chainTail = chainStep(tracker, step, parentStep, meta?.chain ?? null);
    insertStep(tracker, step);
    tracker.nextStep = idNumber(id) + 1;
    // The step holds its values now; a gesture's first after-values are its own (a merge may replace them).
    const owned = new Set();
    if (mine && step.coalesceKey !== null) for (const hash of Object.values(step.after)) if (transient.has(hash)) owned.add(hash);
    claim(hashesOfStep(step));
    if (mine) gesture = { step: step.coalesceKey === null ? null : step.id, owned };
    placeStep(tracker, where, step);
    if (noteTurnStep(tracker, step, { ...meta, turnLabel: meta?.turnLabel ?? named }) !== null) turnSeen.set(step.by.turn, personMoves);
    if (mine) {
      headValues = { ...headValues, ...step.after };
      pending = null;
      coalesceStep = step.coalesceKey !== null ? step.id : null;
    }
    notify('step', { tracker: tracker.id, step: id, steps: [id, step.parent], branch: step.branch, sentence: where.sentence });
    return step;
  }

  /**
   * Put a chain's step in its chain's group, and answer the chain's tail from
   * here on (null for a step of no chain). A step of a chain that comes right
   * after the chain's previous step, on the same branch, by the person, joins
   * that step's group; the chain's second step makes the group, named by the
   * action that required them (`chain.of`). A group is consecutive steps of
   * one branch and holds whole turns (`model.js`), so a step the person's own
   * act came before, a step on another branch (the person moved meanwhile),
   * and a step of an agent's turn or of a replay stand alone; each says what
   * it was for in its sentence (`stepTexts`).
   *
   * @param {object} tracker
   * @param {object} step - not yet in the tracker
   * @param {object} parentStep - the head it is added after
   * @param {{id: string, of: string}|null} chain
   */
  function chainStep(tracker, step, parentStep, chain) {
    if (chain === null) return null;
    const tail = { id: chain.id, tracker, step: step.id, group: null };
    const follows = chainTail !== null && chainTail.id === chain.id && chainTail.tracker === tracker && chainTail.step === parentStep.id
      && parentStep.branch === step.branch && step.by.origin === 'user' && step.group === null && parentStep.group === chainTail.group;
    if (!follows) return tail;
    if (chainTail.group === null) {
      const title = catalog.has(chain.of) ? catalog.get(chain.of).title : chain.of;
      const name = suffixedName(title, 'again', [...tracker.groups.values()].map(group => group.name));
      if (nameProblem('group', name) !== null) return tail;
      const groupId = idOf('group', tracker.nextGroup);
      tracker.groups.set(groupId, createGroup({ id: groupId, name, createdAt: step.at, by: { ...step.by } }));
      tracker.nextGroup++;
      parentStep.group = groupId;
    }
    step.group = parentStep.group;
    return { ...tail, group: step.group };
  }

  /** The title of the action a required action's step was made for (`meta.chain`), or null for any other step. */
  function chainPurpose(definition, meta) {
    const of = meta?.chain?.of ?? null;
    return of === null || of === definition.type || !catalog.has(of) ? null : catalog.get(of).title;
  }

  function squashedText(squashed, touches) {
    return squashedLabelOf(squashed.cause, squashed.count, touches);
  }

  /**
   * A capture that disagrees with what the history shows (a domain not
   * switched off): a change made outside the actions, kept as its own step
   * and warned about. While paused it is part of the draft instead.
   */
  function healOutsideChange(tracker, captured) {
    const offIds = new Set(off());
    const drifted = orderedDomains(Object.keys(captured).filter(id => !offIds.has(id) && shown[id] !== captured[id]));
    if (drifted.length === 0) {
      shown = { ...shown, ...captured };
      return;
    }
    shown = { ...shown, ...captured };
    if (tracker.paused !== null) {
      notePaused(tracker);
      return;
    }
    const at = now();
    appendRecord(tracker, {
      kind: 'outside', type: OUTSIDE_CHANGE_TYPE, params: { domains: drifted }, by: { ...OUTSIDE_BY }, at,
      label: 'Changed outside the history', touches: drifted,
      before: Object.fromEntries(drifted.map(id => [id, headValues[id]])),
      after: Object.fromEntries(drifted.map(id => [id, captured[id]])),
    }, {});
    console.warn(`[history] ${drifted.join(', ')} changed outside an action; kept as its own step`);
  }

  /**
   * The step an action makes from what it changed, or null: nothing changed
   * but domains switched off (they never make a step), or nothing at all. A
   * domain switched off is still captured: where it differs from the head it
   * is kept in the step. `unrecorded` hears why no step was recorded (the
   * dispatch's `unrecorded`, what an agent is told: `agent/bridge/mcp-content.js` `UNRECORDED_NOTES`).
   */
  /** Whether `step` left the domains of `ids` it touches as they are shown now (it touches at least one). */
  function holdsShown(step, ids) {
    const held = ids.filter(id => id in step.after);
    return held.length > 0 && held.every(id => step.after[id] === shown[id]);
  }

  /**
   * The views a step changed, when several views are open and it changed
   * some of them, not all (with several views, "Colored by gene Sox9" must
   * say which panel it changed); none otherwise: each as the Compare views
   * list numbers it (`numbered`, "View 2") and with its label (`named`,
   * `View 2 "Early"`: `viewNameInValue`). The views are found from what
   * changed: each touched per-view domain (`PER_VIEW_DOMAINS`) compared view
   * by view. A step that keeps or removes views (the count changes) and a
   * domain of another shape name none.
   *
   * @param {string[]} touches
   * @param {Record<string, string>} before - hashes before the step
   * @param {Record<string, string>} after - hashes after it
   * @returns {{numbered: string[], named: string[]}}
   */
  function changedViews(touches, before, after) {
    const none = { numbered: [], named: [] };
    // Shapes: which views differ is told from the values' structure, an array by its digest.
    const viewsHash = after.views ?? before.views;
    const views = viewsHash !== undefined && pool.has(viewsHash) ? pool.shape(viewsHash) : null;
    const count = Array.isArray(views?.views) ? views.views.length : 0;
    if (count < 2) return none;
    const changed = new Set();
    for (const id of touches) {
      if (!PER_VIEW_DOMAINS.includes(id)) continue;
      const a = before[id] !== undefined && pool.has(before[id]) ? pool.shape(before[id]) : null;
      const b = after[id] !== undefined && pool.has(after[id]) ? pool.shape(after[id]) : null;
      if (!Array.isArray(a?.views) || !Array.isArray(b?.views) || a.views.length !== b.views.length || b.views.length !== count) return none;
      for (let i = 0; i < count; i++) if (!sameValue(a.views[i], b.views[i])) changed.add(i);
    }
    // The live view hidden has no row: a change only there names nothing a reader can find.
    const shownViews = views.liveHidden === true ? count - 1 : count;
    if (changed.size === 0 || changed.size >= shownViews) return none;
    const labels = viewLabelsInValue(views);
    const indices = [...changed].sort((x, y) => x - y);
    return {
      numbered: indices.map(index => viewNameInValue(index, views.liveHidden === true)),
      named: indices.map(index => viewNameInValue(index, views.liveHidden === true, labels)),
    };
  }

  /**
   * A step's texts (`Step.label`, `Step.sentence`, `Step.views`): its
   * action's label; its sentence followed by the views it changed, with
   * their labels (`in View 2 "Early"`), and what it was for (", for Compute
   * Leiden"); and the views it changed as the list numbers them, which its
   * row shows beside its label. A text that names a view already keeps it as
   * it is, and a label that does has no views beside it.
   *
   * @param {object} definition
   * @param {object} params
   * @param {unknown} outcome
   * @param {object|null} meta - the dispatch's (`chain`)
   * @param {string[]} touches
   * @param {Record<string, string>} before
   * @param {Record<string, string>} after
   */
  function stepTexts(definition, params, outcome, meta, touches, before, after) {
    const label = definition.describe(params, outcome);
    const views = changedViews(touches, before, after);
    return {
      label,
      sentence: stepSentence(sentenceOf(definition, params, outcome), views.named, chainPurpose(definition, meta)),
      views: NAMES_A_VIEW.test(label) ? [] : views.numbered,
    };
  }

  async function recordAction(tracker, { definition, params, kept, meta, after, outcome, reads, startedAt, observed = false, unrecorded = /** @type {(why: 'paused'|'unchanged'|'off'|'retracted') => void} */ (() => {}) }) {
    const offIds = new Set(off());
    shown = { ...shown, ...after };
    const by = byOfMeta(meta, person());
    if (tracker.paused !== null) {
      notePaused(tracker, by);
      unrecorded('paused');
      return null;
    }
    const changed = orderedDomains(Object.keys(after).filter(id => after[id] !== headValues[id]));
    if (!changed.some(id => !offIds.has(id))) {
      // An observed change that finds nothing new but would merge into the step just recorded, which shows
      // what it says: that step takes its parameters (a record read late held its value already), so a
      // step never shows one value and names another.
      const head = stepOf(tracker, tracker.headId);
      const key = coalesceKeyOf(definition, params);
      if (observed && key !== null && coalesceStep === head.id && head.coalesceKey === key && head.kind === 'action'
        && sameBy(head.by, byOfMeta(meta, person())) && holdsShown(head, definition.touches)) {
        const at = now();
        head.params = kept;
        head.code = codeOf(definition, params);
        Object.assign(head, stepTexts(definition, params, outcome, meta, head.touches, head.before, head.after));
        head.outcome = summarizeOutcome(outcome) ?? head.outcome;
        head.until = at;
        head.merged += 1;
        notify('step', { tracker: tracker.id, step: head.id, steps: [head.id], branch: head.branch });
        return head;
      }
      unrecorded(changed.length === 0 ? 'unchanged' : 'off');
      return null;
    }
    let offNow = {};
    if (offIds.size > 0) offNow = await captureShown([...offIds]);
    const touches = orderedDomains([...new Set([
      ...changed, ...Object.keys(offNow).filter(id => offNow[id] !== headValues[id]),
    ])]);
    const values = { ...after, ...offNow };
    const at = now();
    const before = Object.fromEntries(touches.map(id => [id, headValues[id]]));
    const afterValues = Object.fromEntries(touches.map(id => [id, values[id]]));
    const fields = {
      kind: 'action', type: definition.type, params: kept, v: definition.version, code: codeOf(definition, params),
      ...stepTexts(definition, params, outcome, meta, touches, headValues, values),
      by, at, until: at, ms: Math.max(0, at - startedAt), touches, before, after: afterValues,
      reads, outcome: summarizeOutcome(outcome), coalesceKey: coalesceKeyOf(definition, params),
      replayOf: meta.replayOf ?? null,
    };
    const head = stepOf(tracker, tracker.headId);
    const branch = branchOf(tracker, tracker.activeBranch);
    if (fields.coalesceKey !== null && coalesceStep === head.id && head.coalesceKey === fields.coalesceKey && head.children.length === 0
      && sameBy(head.by, by) && head.notes.length === 0 && head.bookmark === null && head.branch === branch.id
      && branch.tip === head.id && !branch.locked && pending === null && head.kind === 'action') {
      const merged = amendHead(tracker, head, fields);
      // Brought back where the step it merged into began: that step is taken out.
      if (merged === null) unrecorded('retracted');
      return merged;
    }
    return appendRecord(tracker, fields, meta);
  }

  /** Merge a change into the head step (a slider drag, one camera gesture): it keeps its start and counts the change. */
  function amendHead(tracker, head, fields) {
    const owned = gesture.step === head.id ? gesture.owned : null;
    const replaced = Object.values(head.after);
    if (owned !== null) for (const hash of Object.values(fields.after)) if (transient.has(hash)) owned.add(hash);
    for (const id of fields.touches) {
      if (!head.touches.includes(id)) {
        head.touches.push(id);
        head.before[id] = fields.before[id];
      }
      head.after[id] = fields.after[id];
    }
    head.touches = orderedDomains(head.touches);
    // A domain the merged changes put back where it was before them is no longer changed.
    for (const id of [...head.touches]) {
      if (head.before[id] === head.after[id]) {
        head.touches = head.touches.filter(other => other !== id);
        delete head.before[id];
        delete head.after[id];
      }
    }
    // What is shown now is the head's, whether the step stays or goes.
    if (tracker === active) headValues = { ...headValues, ...fields.after };
    // The gesture ended where it began (a slider dragged and brought back): no step.
    if (head.touches.length === 0) return retractHead(tracker, head, owned, replaced);
    head.params = fields.params;
    head.code = fields.code;
    head.label = fields.label;
    head.sentence = fields.sentence;
    head.views = fields.views;
    head.until = fields.until;
    head.merged += 1;
    head.ms = head.ms === null ? fields.ms : head.ms + fields.ms;
    head.outcome = fields.outcome ?? head.outcome;
    head.reads = fields.reads;
    claim(hashesOfStep(head));
    if (owned !== null) {
      // The values of the gesture this merge replaced, which nothing else holds, go.
      const still = new Set([...Object.values(head.before), ...Object.values(head.after), ...Object.values(shown), ...Object.values(headValues)]);
      dropOwned(owned, replaced, still);
    }
    const turn = head.by.turn === null ? null : tracker.turns.get(head.by.turn);
    if (turn) turn.endedAt = head.until;
    notify('step', { tracker: tracker.id, step: head.id, steps: [head.id], branch: head.branch });
    return head;
  }

  /**
   * Let go of the values of `hashes` a gesture alone made (`owned`) that
   * nothing in `still` holds. One that work under way read or captured
   * (`heldByWork`) is left to the sweep instead: the step that work records
   * names it, and the sweep after it drops it when no step took it.
   */
  function dropOwned(owned, hashes, still) {
    const held = heldByWork();
    for (const hash of hashes) {
      if (!owned.has(hash) || still.has(hash)) continue;
      owned.delete(hash);
      if (held.has(hash)) transient.add(hash); else pool.release(hash);
    }
  }

  /**
   * Take out a head step its gesture brought back to where it began: it
   * changes nothing, and a step that changes nothing would be an Undo that
   * does nothing visible. Taken out as it was put in (the head, its branch's
   * tip, a branch it started), never journaled: no one deleted it. The values
   * the gesture alone made go; the next change of the gesture is a step of
   * its own. Returns null: no step was recorded.
   */
  function retractHead(tracker, head, owned, replaced) {
    const parent = head.parent;
    takeOut(tracker, beginEdit(tracker, { op: 'step.retract', by: head.by, at: head.until, label: head.label }), [head.id]);
    if (tracker === active) coalesceStep = null;
    if (owned !== null) {
      dropOwned(owned, [...replaced, ...owned], new Set([...Object.values(shown), ...Object.values(headValues)]));
      gesture = { step: null, owned: new Set() };
    }
    notify('edited', { tracker: tracker.id, op: 'step.retract', journal: null, label: head.label, steps: [parent], removed: [head.id] });
    return null;
  }

  /** Write a re-applied action into the step it re-applies (a deleted step's dependants). */
  function rewrite(tracker, stepId, { definition, params, kept, before, after, outcome, reads, startedAt }) {
    const step = stepOf(tracker, stepId);
    const touches = orderedDomains(Object.keys(after).filter(id => after[id] !== before[id]));
    step.touches = touches;
    step.before = Object.fromEntries(touches.map(id => [id, before[id]]));
    step.after = Object.fromEntries(touches.map(id => [id, after[id]]));
    step.reads = reads;
    Object.assign(step, stepTexts(definition, params, outcome, null, touches, before, after));
    step.params = kept;
    step.v = definition.version;
    step.code = codeOf(definition, params);
    step.outcome = summarizeOutcome(outcome);
    step.ms = Math.max(0, now() - startedAt);
    step.status = 'applied';
    step.reason = touches.length === 0 ? 'No longer changes anything' : null;
    shown = { ...shown, ...after };
    claim(hashesOfStep(step));
    return step;
  }

  /** The branch tip a kept view of a branch reads (`reads.history`), or null. */
  function branchTipRead(tracker, params) {
    if (typeof params?.branch !== 'string') return null;
    try {
      const branch = branchNamed(tracker, params.branch);
      return { tracker: tracker.id, branch: branch.id, tip: branch.tip };
    } catch {
      return null;
    }
  }

  /**
   * The actions recorded now (from `before` to `after` or `failed`), each
   * with the domains a person's own act changed meanwhile (`meanwhile`,
   * `observed`'s `person`): a stopped action's rollback leaves those as the
   * person made them.
   */
  const openTokens = new Set();

  /**
   * `reads` with each domain whose value shown holds a stored array the
   * step names (its owner's `holds`; `parts.js` `arraysOfStep`, resolved in
   * `reads` and in `before`, the values of the domains it changes as they
   * were before it): a coloring by a computed column, a mapping set to a
   * computed graph, an analysis grouped by computed clusters and one kept
   * to the highly variable genes a computed column marks read that part of
   * the computed data, whatever inputs their actions declare.
   */
  function withNamedArrays(reads, definition, params, before) {
    let named = null;
    for (const id of arrayHoldingDomains()) {
      if (id in reads || shown[id] === undefined) continue;
      const owner = domains.owner(id);
      named ??= arraysOfStep(definition, params, { reads, before }, hash => pool.shape(hash));
      if (named.length === 0) return reads;
      const value = pool.shape(shown[id]);
      if (named.some(array => owner.holds(value, array))) reads[id] = shown[id];
    }
    return reads;
  }

  /** The domains whose owner says which stored arrays its value holds (`holds`), in domain order. */
  function arrayHoldingDomains() {
    return DOMAIN_IDS.filter(id => domains.has(id) && typeof domains.owner(id).holds === 'function');
  }

  /**
   * The domains a step of `definition` reads from what is shown when its
   * inputs are taken: those it declares, and each whose value may hold an
   * array its parameters name (`withNamedArrays`).
   */
  function domainsRead(definition) {
    return [...new Set([...definition.reads.filter(input => DOMAIN_IDS.includes(input)), ...arrayHoldingDomains()])];
  }

  /**
   * The inputs of its `reads` a step of `definition` takes (its `reading`,
   * `catalog.js`), from its parameters and the state it found: each domain
   * as it was before the step changed it (`before`), else as shown; every
   * input it declares when it says none.
   */
  function readsTaken(definition, params, before) {
    const declared = definition.reads ?? [];
    if (typeof definition.reading !== 'function') return declared;
    const taken = definition.reading(params, domain => {
      const hash = before[domain] ?? shown[domain];
      return hash === undefined ? undefined : pool.shape(hash);
    });
    if (!Array.isArray(taken) || taken.some(input => !declared.includes(input))) {
      throw new TypeError(`"${definition.type}" takes inputs it declares (${declared.join(', ')})`);
    }
    return declared.filter(input => taken.includes(input));
  }

  const recorder = Object.freeze({
    /**
     * Before the dataset's first tracker starts (while its starting view is
     * put back), an action is applied and not recorded: what it did is part
     * of the state the tracker starts from.
     *
     * `signal`: the dispatch's; stopped while it waits for the changes
     * observed before it, it ends there, having changed nothing.
     */
    async before({ definition, params, meta, reading = null, signal = null }) {
      if (active === null) return null;
      // What it touches and what follows that (`DERIVED_DOMAINS`): a selection that follows the pages is part of the step.
      const touched = withDerivedDomains(definition.touches);
      // A change observed before this action on what its step takes from what is shown (a gesture ended as
      // it starts, a person's change still waiting for the work it set off) is recorded first, so the
      // capture below never reads it as a change made outside the history, nor its inputs as they were
      // before it; one observed while it waits or captures as well, by capturing again once it is recorded.
      // Inside an exclusive task (a replay, a re-apply) the observed changes wait for the task instead.
      const inTurn = meta.rewrite === null && !exclusiveBusy;
      const taken = inTurn ? [...new Set([...touched, ...(reading === null ? domainsRead(definition) : [])])] : [];
      let tracker;
      // Held from the sweep until it is shown: a value it takes may be new (a change made outside the history).
      const captured = {};
      workCaptures.add(captured);
      try {
        for (;;) {
          const count = observedCount;
          if (inTurn) await awaitWithSignal(observedRecorded(taken), signal);
          if (active === null || destroyed) return null;
          tracker = active;
          if (meta.rewrite === null) {
            const refusal = bindingRefusal(tracker, meta, personMovedSince);
            if (refusal !== null) throw refusal;
          }
          await capture(touched, captured);
          if (!observedSince(count, taken)) break;
        }
        if (meta.rewrite === null) healOutsideChange(tracker, captured);
        else shown = { ...shown, ...captured };
      } finally {
        workCaptures.delete(captured);
      }
      // An action that prepared records the inputs its plan read and the time since (`reading`); one
      // planned before this tracker started, those inputs as they are now.
      const declared = reading === null ? readsTaken(definition, params, captured) : reading.inputs;
      const reads = reading?.reads ?? withNamedArrays(readsOf(declared, shown, declared.includes('history') ? branchTipRead(tracker, params) : null), definition, params, captured);
      // The values it captured stay readable until it is recorded or put back.
      const token = {
        tracker, definition, params, meta, before: captured, reads, startedAt: reading?.startedAt ?? now(), unhold: pool.hold(), meanwhile: new Set(),
        // Its state after it, held from the sweep as it is captured until its step names it (`recorder.after`).
        after: {},
      };
      openTokens.add(token);
      return token;
    },
    /**
     * Read the inputs an action that prepares is planned on (the
     * dispatcher's plan stage, in order with the actions on those domains):
     * the hash of each input it declares as shown now, and the time. An
     * agent's turn bound to a branch the person left is refused here, before
     * the work, as it is again when the result lands (`before`). The reading
     * stays open, its values kept in the pool, until `release`.
     *
     * `narrow(inputs)`: its plan read only these of the declared inputs. The
     * step records them alone, so a later change of an input it did not read
     * makes nothing stale.
     *
     * `signal`: the dispatch's; stopped while it waits for the changes
     * observed before it, it ends there.
     */
    async reading({ definition, params, meta, signal = null }) {
      // A change observed before it on what it reads (a gesture ended as it starts, a person's change still
      // waiting for the work it set off) is recorded first: its hash is what is read.
      if (active !== null && meta.rewrite === null && !exclusiveBusy) await awaitWithSignal(observedRecorded(domainsRead(definition)), signal);
      let reads = null;
      if (active !== null && !destroyed) {
        if (meta.rewrite === null) {
          const refusal = bindingRefusal(active, meta, personMovedSince);
          if (refusal !== null) throw refusal;
        }
        // Planned, it has changed nothing yet: its names resolve in what its plan reads.
        reads = withNamedArrays(readsOf(definition.reads, shown, definition.reads.includes('history') ? branchTipRead(active, params) : null), definition, params, {});
      }
      // What its parameters name is read whatever its plan narrows its declared inputs to.
      const named = reads === null ? [] : Object.keys(reads).filter(input => !definition.reads.includes(input));
      const reading = {
        inputs: [...definition.reads],
        reads,
        startedAt: now(),
        narrow(inputs) {
          if (!Array.isArray(inputs) || inputs.some(input => !definition.reads.includes(input))) {
            throw new TypeError(`"${definition.type}" narrows what it read to inputs it declares (${definition.reads.join(', ')})`);
          }
          reading.inputs = reading.inputs.filter(input => inputs.includes(input));
          if (reading.reads !== null) reading.reads = Object.fromEntries(Object.entries(reading.reads).filter(([input]) => inputs.includes(input) || named.includes(input)));
        },
      };
      openReadings.add(reading);
      return reading;
    },
    /**
     * Close a reading: its action was recorded with it, or ended before it
     * landed. The values it alone held go.
     */
    release(reading) {
      if (!openReadings.delete(reading)) return;
      sweep();
    },
    /**
     * Record the step the action made (resolves to it), or none (null): then
     * `token.unrecorded` says why (`'unchanged'`, `'off'`, `'paused'`,
     * `'retracted'`, `'elsewhere'`; the dispatcher's `unrecorded`).
     */
    async after(token, outcome) {
      let kept;
      try {
        if (destroyed) return null;
        // The step names its parameters' arrays; the pool holds them.
        kept = await keptParams(token.params);
        paramsByWork.add(kept);
        token.kept = kept;
        const after = await capture(withDerivedDomains(token.definition.touches), token.after);
        if (token.meta.rewrite !== null) {
          return rewrite(token.tracker, token.meta.rewrite, { ...token, after, outcome });
        }
        if (token.tracker !== active) {
          shown = { ...shown, ...after };
          token.unrecorded = 'elsewhere';
          return null;
        }
        return await recordAction(token.tracker, { ...token, after, outcome, unrecorded: reason => { token.unrecorded = reason; } });
      } finally {
        paramsByWork.delete(kept);
        openTokens.delete(token);
        sweep();
        token.unhold();
      }
    },
    /**
     * A failed handler leaves nothing half done: what it changed is put back,
     * but for a domain the person changed meanwhile by an act of their own
     * (`token.meanwhile`): the newest act stands, and is its own step.
     */
    async failed(token) {
      try {
        if (destroyed) return;
        await captureShown(withDerivedDomains(token.definition.touches));
        const back = Object.fromEntries(Object.entries(token.before).filter(([id]) => !token.meanwhile.has(id)));
        restoringDepth++;
        try {
          await putBack(back, null);
        } finally {
          restoringDepth--;
        }
      } finally {
        openTokens.delete(token);
        sweep();
        token.unhold();
      }
    },
    /**
     * Observed changes are recorded one after the other, in the order they
     * were observed, each against what is shown when it is recorded. `after`,
     * when given, is the work the change set off: the change is recorded once
     * it has ended, finished or failed, so its step holds all of it, and
     * until then an action or a move on its domains waits for it
     * (`observedRecorded`). Work that failed is its owner's to report; the
     * person's change is a step all the same. Work that resolves `false`
     * says the change never came to be (a slider let go on a value its
     * work never showed, a newer move having taken over): nothing is
     * recorded.
     */
    observed({ definition, params, meta, outcome = null, after = null, person = false }) {
      if (restoringDepth > 0 || active === null) return Promise.resolve(null);
      const touches = withDerivedDomains(definition.touches);
      observedCount++;
      for (const id of touches) lastObservedOn.set(id, observedCount);
      if (person) for (const token of openTokens) for (const id of touches) token.meanwhile.add(id);
      const tracker = active;
      if (after !== null) {
        const recorded = Promise.resolve(after).then(made => made !== false, () => true)
          .then(made => (made ? recordObservedNow(tracker, { definition, params, meta, outcome }) : null));
        const done = recorded.then(() => undefined, () => undefined).then(() => { pendingObserved.delete(done); });
        pendingObserved.set(done, touches);
        return recorded;
      }
      return recordObservedNow(tracker, { definition, params, meta, outcome });
    },
  });

  /**
   * Record an observed change once the changes observed before it are
   * recorded. Its state is read twice: as its event ends (its control's own
   * listeners have run), and when its turn comes. The turn's reading holds
   * effects that finish later (a camera settling on a pane, a size preset
   * laying out) and is used, unless a change of the same domains was
   * observed in a later task meanwhile: then the turn would read that change
   * too (four key presses on a slider, the first record reading the last
   * position; two settings changed quickly, the first step holding both), and
   * the first reading is used, so each gesture is its own. The changes
   * observed in one task are one gesture (a select fires `input`, then
   * `change`, whose listener sets the sizes a preset names): they share the
   * last reading, so its later records find nothing new.
   */
  function recordObservedNow(tracker, { definition, params, meta, outcome }) {
    const touches = withDerivedDomains(definition.touches);
    const unhold = pool.hold();
    const task = observedTask();
    const change = { touches, superseded: false, task, early: null };
    // Its readings are held from the sweep until it is recorded; an earlier change of its task may record
    // this one's early reading (`early` below), and it is recorded before this one is.
    const earlyValues = {};
    const lateValues = {};
    workCaptures.add(earlyValues);
    workCaptures.add(lateValues);
    const early = capture(touches, earlyValues);
    early.catch(() => {});
    for (const other of observedChanges) {
      if (!other.touches.some(id => touches.includes(id))) continue;
      if (other.task === task) other.early = early; else other.superseded = true;
    }
    change.early = early;
    observedChanges.add(change);
    const run = observedTail.then(async () => {
      let kept;
      try {
        // A change observed while an exclusive operation runs (a camera drag during a delete's re-apply) is
        // recorded once it ends, against what is shown then.
        while (exclusiveBusy) await exclusiveDone;
        if (restoringDepth > 0 || active !== tracker || destroyed) return null;
        const startedAt = now();
        kept = await keptParams(params);
        paramsByWork.add(kept);
        const after = change.superseded ? await change.early : await capture(touches, lateValues);
        const before = readsOf(touches, shown, null);
        const reads = withNamedArrays(readsOf(readsTaken(definition, params, before), shown, null), definition, params, before);
        return await recordAction(tracker, { definition, params, kept, meta, after, outcome, reads, startedAt, observed: true });
      } finally {
        paramsByWork.delete(kept);
        observedChanges.delete(change);
        workCaptures.delete(earlyValues);
        workCaptures.delete(lateValues);
        sweep();
        unhold();
      }
    });
    observedTail = run.then(() => undefined, () => undefined);
    return run;
  }

  // -------------------------------------------------------------------------
  // Edits (journaled)

  /** Who an edit is by, from a dispatch's meta (the panel's own calls are the person's). */
  function byOf(meta = {}) {
    return createBy(byOfMeta({ origin: 'user', ...meta, turn: meta.turn ?? null }, person()));
  }

  /**
   * Run a structural edit of `tracker` and journal it. Afterwards the shown
   * state follows the head when the edit moved it or changed its values.
   * Returns `{entry, result}`.
   */
  async function journaled(tracker, { op, label, meta }, change) {
    requireExclusive('A journaled edit');
    const by = byOf(meta);
    const edit = beginEdit(tracker, { op, by, at: now(), label });
    let result;
    try {
      result = change(edit);
    } catch (error) {
      rollbackEdit(edit);
      throw error;
    }
    const entry = commitEdit(edit, { always: true });
    coalesceStep = null;
    if (tracker === active) {
      // Only an edit that moved the head or changed its values changes what is shown (a paused draft stays).
      const target = valuesAt(tracker, tracker.headId);
      const changed = DOMAIN_IDS.filter(id => target[id] !== headValues[id]);
      headValues = target;
      if (changed.length > 0) await restoreTo(withoutOff({ ...target, ...(pausedDraftAt(tracker, target) ?? {}) }));
    }
    if (entry !== null) notifyEdit(tracker, entry, edit);
    return { entry, result };
  }

  function notifyEdit(tracker, entry, edit) {
    const steps = [];
    const removed = [];
    for (const id of edit.kept.steps.keys()) (tracker.steps.has(id) ? steps : removed).push(id);
    // A group made, extended or removed changes its steps' group without keeping them.
    for (const id of membershipStepIds(tracker, entry)) if (!edit.kept.steps.has(id)) steps.push(id);

    notify('edited', { tracker: tracker.id, op: entry.op, journal: entry.id, label: entry.label, steps, removed });
  }

  // -------------------------------------------------------------------------
  // Values kept

  function prune() {
    const keep = new Set();
    for (const tracker of trackers.values()) {
      if (tracker === active) {
        // The paused draft of the tracker in use is what is shown: held as shown is.
        const { paused } = tracker;
        tracker.paused = paused === null ? null : { ...paused, draft: null };
        referencedHashes(tracker, keep);
        tracker.paused = paused;
      } else {
        referencedHashes(tracker, keep);
      }
    }
    // What a record names is held by that record, a value a load captured for it too (a domain its file lacks).
    claim(keep);
    // A value only what is shown or work under way read or captured holds is held as a capture's is: it goes once neither does.
    for (const hash of [...Object.values(shown), ...Object.values(headValues), ...Object.values(active?.paused?.draft ?? {}), ...heldByWork()]) {
      if (!keep.has(hash)) transient.add(hash);
      keep.add(hash);
    }
    // The arrays step parameters name: every step's, those Recently deleted holds, and those of work being recorded.
    const keepArrays = new Set();
    const named = params => {
      if (params !== null && typeof params === 'object') for (const digest of shapeArrays(params)) keepArrays.add(digest);
    };
    for (const tracker of trackers.values()) for (const step of everyStep(tracker)) named(step.params);
    for (const params of paramsByWork) named(params);
    pool.prune(keep, keepArrays);
    for (const key of [...canonicalHashes.keys()]) if (!pool.has(key.slice(key.indexOf('\u0000') + 1))) canonicalHashes.delete(key);
  }

  // -------------------------------------------------------------------------
  // Trackers

  function trackerNamed(ref, { removed = false } = {}) {
    const candidates = removed ? [...trackers.values()] : liveTrackers();
    if (HISTORY_ID_PATTERNS.tracker.test(ref)) {
      const byId = trackers.get(ref);
      if (byId !== undefined && (removed || byId.removed === null)) return byId;
    }
    const key = nameKey(ref);
    const named = candidates.filter(tracker => nameKey(tracker.name) === key);
    if (named.length > 0) return named.find(tracker => tracker.removed === null) ?? named[0];
    throw refuse(HISTORY_SENTENCES.noTracker({ ref, names: liveTrackers().map(tracker => tracker.name) }), 'no-target');
  }

  function trackerOf(params, type, { removed = false } = {}) {
    requireStarted(type);
    return params?.tracker === undefined ? active : trackerNamed(params.tracker, { removed });
  }

  function use(tracker) {
    // A tracker left keeps its paused draft on its record: its values are held by that record now.
    if (active !== null && active !== tracker && active.paused?.draft) claim(Object.values(active.paused.draft));
    // The draft of the tracker used again is what is shown again: a value only it holds goes once nothing shows it.
    if (active !== tracker && tracker.paused?.draft) {
      const draft = new Set(Object.values(tracker.paused.draft));
      const recorded = new Set();
      for (const each of trackers.values()) {
        const { paused } = each;
        if (each === tracker) each.paused = { ...paused, draft: null };
        referencedHashes(each, recorded);
        each.paused = paused;
      }
      for (const hash of draft) if (!recorded.has(hash)) transient.add(hash);
    }
    active = tracker;
    usedOrder = [tracker.id, ...usedOrder.filter(id => id !== tracker.id)];
  }

  /** A new tracker on `rootValues`, in use from now on (inside an exclusive operation). */
  function beginTracker({ name, start, rootValues, by }) {
    const taken = liveTrackers().map(tracker => tracker.name);
    const tracker = newTracker({
      id: newTrackerId(), name: name === null ? suffixedName(`Tracker ${liveTrackers().length + 1}`, 'new', taken) : name,
      dataset: { id: dataset.id ?? null, name: dataset.name ?? null, cellOrder: dataset.cellOrder ?? null },
      createdAt: now(), by, start, rootValues, recording: recordNewTrackers(),
    });
    trackers.set(tracker.id, tracker);
    claim(Object.values(rootValues));
    use(tracker);
    headValues = { ...rootValues };
    pending = null;
    coalesceStep = null;
    notify('tracker', { tracker: tracker.id });
    return tracker;
  }

  /** The values a tracker "from the dataset as opened" starts with: the first tracker's root. */
  function openedValues() {
    const first = trackers.values().next().value;
    return first === undefined ? null : { ...stepOf(first, first.rootId).after };
  }

  async function startTracker({ start = 'opened', name = null, meta = {} } = {}) {
    // The dataset's first tracker starts with the dataset's opening; any other is started by someone.
    // Its opening is no step of a turn (nothing undoes it, and the new tracker holds no turn yet):
    // an agent's or a notebook's turn that starts one is said by who, not by the turn.
    const by = active === null && trackers.size === 0 ? createBy({ origin: 'startup' }) : { ...byOf(meta), turn: null };
    const checked = name === null ? null : checkedName('tracker', name);
    if (checked !== null && liveTrackers().some(tracker => nameKey(tracker.name) === nameKey(checked))) {
      throw refuse(HISTORY_SENTENCES.nameTaken({ kind: 'tracker', name: checked }), 'name-taken');
    }
    if (active !== null) settleBeforeMove(active, by);
    const opened = start === 'opened' ? openedValues() : null;
    let rootValues;
    if (opened === null) {
      rootValues = await captureShown(DOMAIN_IDS);
    } else {
      await restoreTo(withoutOff(opened));
      rootValues = { ...opened };
    }
    const kind = active === null ? 'opened' : start;
    const tracker = beginTracker({ name: checked, start: { kind, from: null, report: null, mapping: null }, rootValues, by });
    return tracker;
  }

  // -------------------------------------------------------------------------
  // Replays (a saved history, a branch without a step, a branch's steps here, verify)

  /**
   * `step` with its parameters as an action takes them: the arrays its record
   * names put back from the pool (`value-pool.js` `fillParams`; read from
   * storage when they are out). A step read from a file holds them already.
   */
  async function withParams(step) {
    if (step.params === null || step.params === undefined) return step;
    const params = await pool.fillParams(step.params);
    return params === step.params ? step : { ...step, params };
  }

  /** A source step's parameters at this catalog's version, or why they cannot be replayed here. */
  function replayableParams(step, mapping) {
    if (!catalog.has(step.type)) return { reason: `"${step.type}" is not an action of this version of Cellucid; it was recorded with another version and cannot be replayed here.` };
    const definition = catalog.get(step.type);
    const v = step.v ?? 1;
    if (v > definition.version) return { reason: `It was recorded with a newer Cellucid (version ${v} of "${step.type}"; this one knows ${definition.version}) and cannot be replayed here.` };
    let params;
    try {
      params = upgradeParams(definition, v, step.params ?? {});
    } catch (error) {
      // Its parameters hold nothing this version can be made from: its values only (`valuesOnlyUpgrade`).
      if (error instanceof ParamsNotUpgradable) return { reason: error.reason, valuesOnly: true };
      throw error;
    }
    if (mapping !== null) params = mapParams(definition, params, mapping);
    return { params };
  }

  /** Keep a step that did not apply here, flagged with the reason (it changed nothing). */
  async function keepUnmatched(tracker, step, reason, replayOf) {
    const kept = appendRecord(tracker, {
      kind: step.kind === 'squashed' ? 'squashed' : 'action', type: step.kind === 'squashed' ? null : step.type,
      params: step.kind === 'squashed' ? null : await keptParams(step.params ?? {}), v: step.kind === 'squashed' ? null : (step.v ?? 1),
      code: step.code ?? null, label: step.label, sentence: step.sentence,
      by: createBy({ origin: 'replay' }), at: now(), touches: [], before: {}, after: {},
      squashed: step.kind === 'squashed' ? { cause: step.squashed.cause, count: step.squashed.count, by: step.squashed.by.length ? step.squashed.by : [createBy({ origin: 'replay' })], carried: { notes: [], bookmarks: [] } } : null,
      // A squashed step names no action, so nothing it replays (the report names its source).
      replayOf: step.kind === 'squashed' ? null : replayOf,
    }, {});
    kept.status = 'unapplicable';
    kept.reason = reason;
    return kept;
  }

  /**
   * Put a squashed step's or an outside change's values back as a step of
   * the same kind at the head (a replay on the dataset they were recorded
   * on; paused, they are put back and make no step, as an action's). Returns
   * `{step}` (null when nothing differs or recording is paused), or
   * `{reason}` when a value is not held here.
   */
  async function replayValues(tracker, step, values) {
    const offIds = new Set(off());
    const touches = orderedDomains(Object.keys(step.after).filter(id => !offIds.has(id) && headValues[id] !== step.after[id]));
    if (touches.length === 0) return { step: null };
    for (const id of touches) {
      const hash = step.after[id];
      if (!pool.has(hash) && values?.has(hash)) pool.adopt(hash, values.get(hash));
      if (!pool.has(hash)) return { reason: `Its ${domainName(id).toLowerCase()} values are not held here, so they cannot be put back.` };
    }
    const after = Object.fromEntries(touches.map(id => [id, step.after[id]]));
    await restoreTo(after);
    if (tracker.paused !== null) {
      notePaused(tracker);
      return { step: null };
    }
    const outside = step.kind === 'outside';
    // An action's step whose parameters this version cannot apply again (`valuesOnlyUpgrade`): its values, as recorded.
    const action = step.kind === 'action';
    return { step: appendRecord(tracker, {
      kind: step.kind, type: outside ? OUTSIDE_CHANGE_TYPE : action ? step.type : null,
      params: outside ? { domains: touches } : action ? structuredClone(await keptParams(step.params ?? {})) : null,
      ...(action ? { v: step.v ?? 1, code: step.code ?? null, sentence: step.sentence, views: [...step.views] } : {}),
      by: outside ? { ...OUTSIDE_BY } : createBy({ origin: 'replay' }), at: now(), touches,
      before: Object.fromEntries(touches.map(id => [id, headValues[id]])), after,
      squashed: outside || action ? null : { ...structuredClone(step.squashed), carried: { notes: [], bookmarks: [] } },
      label: step.label,
    }, {}) };
  }

  /**
   * Apply `steps` again, by name, one after the other at the head of
   * `tracker` (origin `replay`, while the person's actions wait at the gate).
   * A squashed step or an outside change has its values put back on the
   * dataset it was recorded on (`replayValues`), and is flagged on another.
   * A parameter naming a step names the step this replay made of it
   * (`made`, source → new, filled here), or the same step when the replay
   * is on the source's own path (`keptSteps`); one naming a stored array an
   * earlier step here made under another key names that key (`replay.js`
   * `mappingWithArrays`). A step that requires an action its source did not
   * (the file there stored what this one lacks) has it applied first, a step
   * of its own that replays none (`dispatcher.js`, required actions). On
   * another dataset a step naming one cell by its position (a root) is
   * applied without it, one naming it by its obs name keeps it where an open
   * cell there has that name (`cellsNamed`) and is applied without it
   * otherwise, and its entry's note says so (`replay.js`
   * `withoutCellsElsewhere`).
   * Returns the report (`ReplayEntry[]`).
   */
  async function replaySteps(tracker, steps, { source, mapping = null, signal = null, onStep = null, made = new Map(), keptSteps = /** @type {(id: string) => boolean} */ (() => false), values = null, failures = null, foreign = null }) {
    requireExclusive('A replay');
    const report = [];
    // The names in use: the mapping given, and from each step that lands the arrays it made under other keys.
    let names = mapping;
    // The steps' own dataset (a branch applied here, a verify: `source.own`), or the same file by its
    // identity: the same cells at the same original positions, which a step naming cells needs.
    const sameDataset = source !== null && (source.own === true || (source.dataset?.id != null && source.dataset.id === dataset.id));
    const say = (step, outcome, step2 = null, reason = null, missing = null, note = null) => {
      const entry = { source: step.id, label: step.label, outcome, step: step2, reason, missing, note };
      if (step2 !== null && outcome === 'applied') made.set(step.id, step2);
      report.push(entry);
      try { onStep?.(entry, report.length - 1, steps.length); } catch (error) { console.error('[history] replay listener failed', error); }
    };
    for (const step of steps) {
      const replayOf = source === null ? null : { tracker: source.tracker, step: step.id, dataset: { ...source.dataset } };
      if (signal?.aborted || destroyed) { say(step, 'stopped'); continue; }
      if (!isReplayable(step)) {
        if (sameDataset && (step.kind === 'squashed' || step.kind === 'outside')) {
          const put = await replayValues(tracker, step, values);
          if (put.reason === undefined) say(step, put.step === null ? 'unchanged' : 'applied', put.step?.id ?? null);
          else if (step.kind === 'squashed') say(step, 'unmatched', (await keepUnmatched(tracker, step, put.reason, replayOf)).id, put.reason);
          else say(step, 'skipped', null, put.reason);
        } else if (step.kind === 'squashed') {
          const reason = `Changes made as one step (${step.label}): values only, not replayable on another dataset.`;
          say(step, 'unmatched', (await keepUnmatched(tracker, step, reason, replayOf)).id, reason);
        } else {
          say(step, 'skipped', null, 'A change made outside the recorded steps names no action to apply again on another dataset.');
        }
        continue;
      }
      if (step.status === 'unapplicable') {
        const reason = `It did not apply where it was recorded either: ${step.reason ?? 'no reason was kept'}`;
        say(step, 'unmatched', (await keepUnmatched(tracker, step, reason, replayOf)).id, reason);
        continue;
      }
      // Recorded with an action this catalogue cannot replay as recorded (the file's stamps say it): shown, kept flagged.
      const recorded = foreign?.(step) ?? (source === null ? null : foreignOf(source.tracker, step.id));
      if (recorded !== null) {
        say(step, 'unmatched', (await keepUnmatched(tracker, step, recorded, replayOf)).id, recorded);
        continue;
      }
      // A step of this history names its parameters' arrays (the pool holds them): an action takes them whole.
      // One whose arrays storage no longer gives back is kept, flagged, as any step that does not apply.
      let whole;
      try {
        whole = await withParams(step);
      } catch (error) {
        if (!(error instanceof HistoryValueUnreadable)) throw error;
        say(step, 'unmatched', (await keepUnmatched(tracker, step, error.message, replayOf)).id, error.message);
        continue;
      }
      const prepared = replayableParams(whole, names);
      if (prepared.valuesOnly === true && sameDataset) {
        const put = await replayValues(tracker, step, values);
        if (put.reason === undefined) say(step, put.step === null ? 'unchanged' : 'applied', put.step?.id ?? null);
        else say(step, 'unmatched', (await keepUnmatched(tracker, step, `${prepared.reason} ${put.reason}`, replayOf)).id, `${prepared.reason} ${put.reason}`);
        continue;
      }
      if (prepared.reason !== undefined) {
        say(step, 'unmatched', (await keepUnmatched(tracker, step, prepared.reason, replayOf)).id, prepared.reason);
        continue;
      }
      const definition = catalog.get(step.type);
      // Cells named by their original positions (a pushed column, a selection) are those of the
      // dataset the step was recorded on: another lists its cells in its own order, whatever their count.
      if (!sameDataset && namesCells(definition)) {
        const reason = `It names cells of ${source?.dataset?.name == null ? 'the dataset it was recorded on' : `"${source.dataset.name}"`} by their positions, which are not this dataset's cells, so it is not applied here.`;
        say(step, 'unmatched', (await keepUnmatched(tracker, step, reason, replayOf)).id, reason);
        continue;
      }
      // One cell named by its position (a root, beside its category) is another cell here, one named by a name no open
      // cell here has is none: the step applies without it. A lookup of a name that fails is the step's answer here.
      let elsewhere;
      try {
        elsewhere = sameDataset ? { params: prepared.params, cleared: [] } : await withoutCellsElsewhere(definition, prepared.params, { cellsNamed, signal });
      } catch (error) {
        if (destroyed || signal?.aborted) { say(step, 'stopped'); continue; }
        const reason = error?.message || String(error);
        failures?.push({ step, error });
        say(step, 'unmatched', (await keepUnmatched(tracker, step, reason, replayOf)).id, reason);
        continue;
      }
      const note = elsewhere.cleared.length === 0 ? null : cellsLeftOutNote(elsewhere.cleared, source?.dataset?.name ?? null);
      const named = stepParamsIn(definition, elsewhere.params, made, id => keptSteps(id) && tracker.steps.has(id) && isOnPath(tracker, id, tracker.headId));
      if (named.missing !== undefined) {
        const reason = `The step it names (step ${idNumber(named.missing)}) was not applied again here.`;
        say(step, 'unmatched', (await keepUnmatched(tracker, step, reason, replayOf)).id, reason, null, note);
        continue;
      }
      const offIds = off();
      if (definition.touches.length > 0 && definition.touches.every(id => offIds.includes(id))) {
        say(step, 'unchanged', null, `Not recorded (${definition.touches.map(domainName).join(', ').toLowerCase()} recording is off).`, null, note);
        continue;
      }
      try {
        const { step: result, outcome } = await dispatcher.dispatch(step.type, named.params, {
          // Heavy work a step finds is the replay's (`exclusive`'s `heavy`): its agent asked, its load's line naming it.
          origin: 'replay', internal: true, signal, replayOf, heavy: exclusiveHeavy,
        });
        names = mappingWithArrays(names, step.outcome, outcome);
        say(step, result === null ? 'unchanged' : 'applied', result?.id ?? null, null, null, note);
      } catch (error) {
        if (destroyed || signal?.aborted) { say(step, 'stopped', null, null, null, note); continue; }
        const reason = error?.message || String(error);
        const missing = error instanceof ActionRefused && error.missing !== null ? { ...error.missing } : null;
        // A refusal is the step's answer here; anything else (a field that could not be read) is what got in its way.
        if (!(error instanceof ActionRefused)) failures?.push({ step, error });
        say(step, 'unmatched', (await keepUnmatched(tracker, step, reason, replayOf)).id, reason, missing, note);
      }
    }
    return report;
  }

  /**
   * Replay recorded steps in a new tracker on the state shown, linked to
   * where they come from (`start.kind 'replay'`, its report and mapping
   * kept). The tracker in use before keeps its steps.
   *
   * @param {{steps: object[], from: object, name: string, mapping?: object|null}} plan - `from`: a `Link`
   */
  async function replayIntoNewTracker({ steps, from, name, mapping = null, values = null, stamps = null }, { signal = null, onStep = null, meta = {} } = {}) {
    requireActive();
    throwIfAborted(signal);
    // A plan read from a file says what wrote it: the steps it recorded with an action this catalogue cannot replay.
    const foreign = stamps === null ? null : await foreignActions(stamps, catalog);
    const by = createBy({ origin: 'replay' });
    settleBeforeMove(active, byOf(meta));
    const rootValues = await captureShown(DOMAIN_IDS);
    const taken = liveTrackers().map(tracker => tracker.name);
    const tracker = beginTracker({
      name: suffixedName(name, 'replay', taken),
      start: { kind: 'replay', from: structuredClone(from), report: [], mapping: mapping === null ? null : structuredClone(mapping) },
      rootValues, by,
    });
    // A replay records whatever the tracker's recording switch said; it never runs paused.
    tracker.paused = null;
    const report = await replaySteps(tracker, steps, {
      source: { tracker: from.tracker.id, dataset: from.dataset }, mapping, signal, onStep, values, foreign,
    });
    tracker.start.report = report;
    if (!destroyed) notify('replayed', { tracker: tracker.id, report });
    return { tracker: tracker.id, report };
  }

  /**
   * Apply `steps` (of this tracker) again as a new branch from `fromStep`
   * named `name` (Branch without a step, Apply a branch here, a restore as
   * new). `made` gathers source → new step ids (a restore hangs a sub-branch
   * on its restored parent with it).
   */
  async function replayAsBranch(tracker, fromStep, steps, name, { signal = null, meta = {}, made = new Map() } = {}) {
    settleBeforeMove(tracker, byOf(meta));
    if (tracker.headId !== fromStep) await show(tracker, fromStep);
    const before = tracker.nextBranch;
    pending = { name, from: fromStep };
    const report = await replaySteps(tracker, steps, {
      source: { tracker: tracker.id, dataset: { id: dataset.id ?? null, name: dataset.name ?? null }, own: true }, signal, made,
      // A step named before the steps applied again is on the path shown: it stays the one named.
      keptSteps: () => true,
    });
    pending = null;
    const branch = [...tracker.branches.values()].find(each => idNumber(each.id) >= before && each.base === fromStep) ?? null;
    if (!destroyed) notify('replayed', { tracker: tracker.id, report });
    return { branch: branch === null ? null : { id: branch.id, name: branch.name }, head: tracker.headId, report };
  }

  // -------------------------------------------------------------------------
  // Load and import

  /**
   * Keep, for each tracker a file added, the steps it recorded with an action
   * this catalogue cannot replay as recorded (`foreignSteps`), its own and
   * those its Recently deleted holds (a restore applies them again). Returns
   * how many there are of each sentence said of them, in the order first met.
   *
   * @param {object[]} added - the live trackers the file added
   * @param {{app: {version: string}, actions: object[]|null}|null} stamps - what wrote the file
   * @returns {Promise<Array<{reason: string, steps: number}>>}
   */
  async function markForeign(added, stamps) {
    if (stamps === null) return [];
    const foreign = await foreignActions(stamps, catalog);
    const counts = new Map();
    for (const tracker of added) {
      const marked = new Map();
      const journaled = tracker.journal.flatMap(entry => (entry.purged ? [] : [...entry.before.steps, ...entry.after.steps]));
      for (const step of [...tracker.steps.values(), ...journaled]) {
        const reason = foreign(step);
        if (reason === null || marked.has(step.id)) continue;
        marked.set(step.id, reason);
        if (tracker.steps.has(step.id)) counts.set(reason, (counts.get(reason) ?? 0) + 1);
      }
      if (marked.size > 0) foreignSteps.set(tracker.id, marked);
    }
    return [...counts].map(([reason, steps]) => ({ reason, steps }));
  }

  /** The values of `stepId` in a saved tracker record (steps by id), read from its root. */
  function valuesAtRecord(record, stepId) {
    const byId = new Map(record.steps.map(step => [step.id, step]));
    const path = [];
    for (let step = byId.get(stepId); step !== undefined; step = step.parent === null ? undefined : byId.get(step.parent)) path.push(step);
    const values = {};
    for (const step of path.reverse()) Object.assign(values, step.after);
    return values;
  }

  /**
   * Read a saved history: show its active tracker's head, read the rest, and
   * hand back its trackers live (`replace`: every tracker; `add`: beside the
   * ones there), with what it could not restore (`unrestored`).
   *
   * It is restored part by part: each domain of the head (`putBack`'s
   * `failed`) and each tracker on its own. A domain whose value this
   * version cannot put back keeps what is shown; a tracker whose records
   * this version cannot read (`HistoryModelError`: written by another
   * version of the history's model) is left out, `{part: 'tracker',
   * tracker: {id, name}, active, error}`; when it is the one shown its head
   * was put back already, and the caller keeps that as a new tracker
   * (`activeId` null, `orphan` its record, for its name and conversations).
   * A state domain this version does not have (a history another version
   * wrote: `knownDomainsOnly`) is left out of every step, `{part:
   * 'unknown-domain', domain}`, and the rest restored.
   * A history whose structure is broken (a hash it does not hold, a
   * conversation of a tracker it does not have), a cancellation or the
   * dataset replaced is refused whole, and what was shown comes back.
   */
  async function readSaved(saved, { values = new Map(), rest = null, signal = null }) {
    for (const [hash, value] of values) pool.adopt(hash, value);
    /** Every step of `records` (those their journals hold too) names its parameters' arrays; the pool holds them. */
    const keepStepParams = async list => {
      // The journal's steps are the source's own records: copied before theirs are replaced.
      const copied = patch => ({ ...patch, steps: patch.steps.map(step => ({ ...step })) });
      for (const record of list) {
        record.journal = record.journal.map(entry => (entry.purged ? entry : { ...entry, before: copied(entry.before), after: copied(entry.after) }));
      }
      const steps = list.flatMap(record => everyStep(record)).filter(step => step.params !== null && step.params !== undefined);
      const kept = await pool.keepParams(steps.map(step => step.params));
      steps.forEach((step, index) => { step.params = kept[index]; });
    };
    const unknownDomains = new Set();
    const knownOnly = record => {
      const { tracker, unknown } = knownDomainsOnly(record);
      for (const id of unknown) unknownDomains.add(id);
      return tracker;
    };
    const records = saved.trackers.map(record => knownOnly({ ...record, steps: record.steps.map(step => ({ ...step })), journal: [...record.journal] }));
    const activeRecord = records.find(record => record.id === saved.activeTracker);
    if (activeRecord === undefined) throw new RangeError('A saved history names an active tracker it does not hold');
    const previous = await captureShown(DOMAIN_IDS);
    shown = { ...previous };
    // A domain a saved root does not hold (a file from before the domain, or
    // written by hand) is the value its owner says its absence means
    // (`absent()`: the Expression values as stored), so one file restores one
    // state whatever was shown; an owner that says none keeps the value shown.
    const absentHashes = new Map();
    for (const id of DOMAIN_IDS) {
      const owner = domains.owner(id);
      if (typeof owner.absent !== 'function') continue;
      if (!records.some(record => record.steps.some(step => step.parent === null && !(id in step.after)))) continue;
      const { hash, added } = await pool.putNew(owner.absent());
      if (added) transient.add(hash);
      absentHashes.set(id, hash);
    }
    for (const record of records) {
      const root = record.steps.find(step => step.parent === null);
      if (root !== undefined) {
        root.after = { ...root.after };
        for (const id of DOMAIN_IDS) if (!(id in root.after)) root.after[id] = absentHashes.get(id) ?? previous[id];
      }
    }
    const target = valuesAtRecord(activeRecord, activeRecord.headId);
    const draft = activeRecord.paused?.draft ?? null;
    const shownTarget = draft === null ? target : { ...target, ...draft };
    if (Object.values(shownTarget).some(hash => !pool.has(hash))) throw new RangeError('A saved history does not hold the values of the step it shows');
    const unrestored = [];
    try {
      await restoreTo(shownTarget, { signal, failed: unrestored });
      if (rest !== null) {
        const more = await rest();
        throwIfAborted(signal);
        for (const [hash, value] of more.values ?? []) pool.adopt(hash, value);
        // Values a saved state of this browser gives as shapes: their arrays stay in its store, held for the pool.
        if ((more.shapes?.size ?? 0) > 0) await pool.adoptStored(more.shapes);
        throwIfAborted(signal);
        for (const { tracker, conversation, transcript } of more.chats ?? []) {
          const record = records.find(each => each.id === tracker);
          if (record === undefined) throw new RangeError(`A saved conversation names a tracker the history does not hold ("${tracker}")`);
          record.chats = [...record.chats.filter(([id]) => id !== conversation), [conversation, transcript]];
        }
        for (const { tracker, journal } of more.journals ?? []) {
          const record = records.find(each => each.id === tracker);
          if (record === undefined) throw new RangeError(`A saved journal names a tracker the history does not hold ("${tracker}")`);
          record.journal = knownOnly({ ...record, journal }).journal;
        }
        for (const { tracker, step, params, outcome } of more.params ?? []) {
          const record = records.find(each => each.id === tracker);
          const held = record?.steps.find(each => each.id === step);
          if (held === undefined) throw new RangeError(`Saved parameters name a step the history does not hold ("${tracker}" "${step}")`);
          held.params = params;
          held.outcome = outcome;
        }
      }
      await keepStepParams(records);
      throwIfAborted(signal);
      // Each tracker is read on its own: one whose records this version cannot read is one part not restored.
      const readable = records.filter(record => {
        try {
          validateTracker(record);
          return true;
        } catch (error) {
          if (!(error instanceof HistoryModelError)) throw error;
          unrestored.push({
            part: 'tracker', tracker: { id: record.id, name: record.name }, active: record.id === saved.activeTracker, error,
          });
          return false;
        }
      });
      const orphan = readable.includes(activeRecord) ? null : activeRecord;
      if (orphan === null) {
        validateHistory({ dataset: saved.dataset, activeTracker: saved.activeTracker, trackers: readable });
      } else {
        // The one shown is left out: the others are checked together, one not removed standing for the active one.
        const standIn = readable.find(record => record.removed === null);
        if (standIn !== undefined) validateHistory({ dataset: saved.dataset, activeTracker: standIn.id, trackers: readable });
      }
      const live = readable.map(liveTracker);
      for (const tracker of live) {
        const hashes = referencedHashes(tracker);
        for (const hash of Object.values(tracker.paused?.draft ?? {})) hashes.add(hash);
        for (const hash of hashes) {
          if (!pool.has(hash)) throw new RangeError(`A saved history does not hold the value ${hash.slice(0, 12)} its steps refer to`);
        }
      }
      // The state domains this version does not have are named first: their changes are left out of every step.
      unrestored.unshift(...[...unknownDomains].sort().map(domain => ({ part: 'unknown-domain', domain })));
      return { live, activeId: orphan === null ? saved.activeTracker : null, orphan, target, unrestored };
    } catch (error) {
      try { await restoreTo(previous); } catch (rollbackError) { if (error && typeof error === 'object') error.rollbackError ??= rollbackError; }
      throw error;
    }
  }

  /**
   * Show what a load read (`readSaved`, inside its exclusive operation): its
   * active tracker at its head, else, when the tracker shown could not be
   * read (`orphan`), what it showed kept as a new tracker of that name with
   * its conversations. A part of the head that could not be put back keeps
   * what is shown, and the tracker records that as its own step from the
   * saved head to what is shown, naming the parts (`unrestoredLabel`): the
   * head and what is shown agree, and undoing it would try the saved value
   * again. Returns the tracker shown.
   */
  function showLoaded({ activeId, orphan, target, unrestored }) {
    pending = null;
    coalesceStep = null;
    if (activeId === null) {
      const taken = liveTrackers().map(tracker => tracker.name);
      let name = null;
      try {
        name = suffixedName(checkedName('tracker', orphan.name), 'restored', taken);
      } catch {
        // A name this version does not take: the new tracker is named as any new one.
      }
      const tracker = beginTracker({
        name, start: { kind: 'shown', from: null, report: null, mapping: null }, rootValues: { ...shown }, by: createBy({ origin: 'session' }),
      });
      for (const pair of Array.isArray(orphan.chats) ? orphan.chats : []) {
        if (Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' && pair[0] !== '') tracker.chats.set(pair[0], pair[1]);
      }
      return tracker;
    }
    const tracker = trackers.get(activeId);
    use(tracker);
    headValues = target;
    const offIds = new Set(off());
    const gaps = orderedDomains(unrestored.filter(part => part.part === 'domain').map(part => part.domain)
      .filter(id => !offIds.has(id) && shown[id] !== undefined && headValues[id] !== shown[id]));
    if (gaps.length === 0) return tracker;
    if (tracker.paused !== null) {
      notePaused(tracker);
      return tracker;
    }
    appendRecord(tracker, {
      kind: 'outside', type: OUTSIDE_CHANGE_TYPE, params: { domains: gaps }, by: { ...OUTSIDE_BY }, at: now(),
      label: unrestoredLabel(gaps), touches: gaps,
      before: Object.fromEntries(gaps.map(id => [id, headValues[id]])),
      after: Object.fromEntries(gaps.map(id => [id, shown[id]])),
    }, {});
    return tracker;
  }

  /** Re-issue the file's tracker ids that this history already uses, and every reference to them in the file. */
  function reissue(records) {
    // A new id is free of the history's trackers and of every tracker of the file, and of those issued now.
    const remap = new Map();
    const taken = new Set([...trackers.keys(), ...records.map(record => record.id)]);
    for (const record of records) {
      if (!trackers.has(record.id)) continue;
      let id = newTrackerId();
      while (taken.has(id)) id = newTrackerId();
      taken.add(id);
      remap.set(record.id, id);
    }
    if (remap.size === 0) return { records, rest: more => more };
    const fix = id => remap.get(id) ?? id;
    const fixStep = step => ({
      ...step,
      replayOf: step.replayOf === null ? null : { ...step.replayOf, tracker: fix(step.replayOf.tracker) },
      reads: step.reads.history === undefined ? step.reads : { ...step.reads, history: { ...step.reads.history, tracker: fix(step.reads.history.tracker) } },
    });
    const fixPatch = patch => (patch === null ? null : { ...patch, steps: patch.steps.map(fixStep) });
    const fixJournal = journal => journal.map(entry => ({ ...entry, before: fixPatch(entry.before), after: fixPatch(entry.after) }));
    return {
      records: records.map(record => ({
        ...record,
        id: fix(record.id),
        start: record.start.from === null ? record.start
          : { ...record.start, from: { ...record.start.from, tracker: { ...record.start.from.tracker, id: fix(record.start.from.tracker.id) } } },
        steps: record.steps.map(fixStep),
        journal: fixJournal(record.journal),
      })),
      // What a file reads behind its head (conversations, Recently deleted, late parameters) names
      // its trackers by the file's ids: re-issued the same way.
      rest: more => ({
        ...more,
        chats: (more.chats ?? []).map(chat => ({ ...chat, tracker: fix(chat.tracker) })),
        journals: (more.journals ?? []).map(({ tracker, journal }) => ({ tracker: fix(tracker), journal: fixJournal(journal) })),
        params: (more.params ?? []).map(entry => ({ ...entry, tracker: fix(entry.tracker) })),
      }),
    };
  }

  // -------------------------------------------------------------------------
  // Moves (inside an exclusive operation)

  /**
   * After a move: an agent's own move carries its turn on to the branch it
   * shows (its next step is not refused as moved); the person's is counted,
   * so a turn knows whether the person moved since its last step.
   */
  function carryTurn(tracker, meta) {
    if (byOf(meta).origin === 'user') {
      personMoves++;
      return;
    }
    if (meta?.origin !== 'agent' || typeof meta.turn !== 'string') return;
    const turn = tracker.turns.get(meta.turn);
    if (turn !== undefined) {
      turn.branch = tracker.activeBranch;
      turnSeen.set(turn.id, personMoves);
    }
  }

  /** Whether the person moved since the turn's last step, its own move or its undo (`turns.js` `bindingRefusal`). */
  function personMovedSince(turnId) {
    return (turnSeen.get(turnId) ?? -1) < personMoves;
  }

  async function setRecordingNow(on, { tracker: ref = null, meta = {} } = {}) {
    requireExclusive('Pausing or resuming');
    const tracker = ref === null ? requireActive() : trackerNamed(ref);
    const by = byOf(meta);
    let squashed = null;
    if (on && tracker.paused !== null) {
      // A tracker not in use keeps its draft on its record (a reload kept it): squashed against its own head.
      squashed = squashPaused(tracker, by)?.id ?? null;
      tracker.paused = null;
      if (tracker === active) pausedChoice = { next: null, remembered: null };
    } else if (!on && tracker.paused === null) {
      tracker.paused = { at: now(), by: [by], draft: null };
      if (tracker === active) coalesceStep = null;
    }
    notify('recording', { tracker: tracker.id, on: tracker.paused === null });
    return { recording: tracker.paused === null, since: tracker.paused?.at ?? null, squashed, head: tracker.headId };
  }

  async function undoNow(meta = {}, { signal = null } = {}) {
    requireExclusive('Undo');
    const tracker = requireActive();
    settleBeforeMove(tracker, byOf(meta));
    const head = stepOf(tracker, tracker.headId);
    if (head.parent === null) {
      if (Object.keys(pausedDraft(tracker) ?? {}).length > 0) await show(tracker, head.id, { signal });
      return false;
    }
    await show(tracker, head.parent, { signal });
    carryTurn(tracker, meta);
    return true;
  }

  async function redoNow(meta = {}, { signal = null } = {}) {
    requireExclusive('Redo');
    const tracker = requireActive();
    settleBeforeMove(tracker, byOf(meta));
    const target = redoTarget(tracker);
    if (target === null) return false;
    await show(tracker, target, { signal });
    carryTurn(tracker, meta);
    return true;
  }

  async function jumpNow(stepId, meta = {}, { signal = null } = {}) {
    requireExclusive('A jump');
    const tracker = requireActive();
    stepNamed(tracker, stepId);
    settleBeforeMove(tracker, byOf(meta));
    await show(tracker, stepId, { signal });
    carryTurn(tracker, meta);
  }

  async function useTrackerNow(ref, meta = {}, { signal = null } = {}) {
    requireExclusive('Using a tracker');
    const tracker = trackerNamed(ref);
    if (tracker === active) return;
    if (active !== null) settleBeforeMove(active, byOf(meta));
    const target = valuesAt(tracker, tracker.headId);
    await restoreTo(withoutOff({ ...target, ...(tracker.paused?.draft ?? {}) }), { signal });
    use(tracker);
    headValues = target;
    pending = null;
    coalesceStep = null;
    notify('tracker', { tracker: tracker.id });
  }

  async function undoTurnNow(turnId, { onlyOwn = false, meta = {}, signal = null } = {}) {
    requireExclusive('Undoing a turn');
    const tracker = requireActive();
    const plan = turnUndoPlan(tracker, turnId);
    if (plan.first === null) return { head: tracker.headId, removed: 0, other_branches: plan.otherBranches, journal: null, flagged: [] };
    if (!onlyOwn || plan.contiguous) {
      settleBeforeMove(tracker, byOf(meta));
      await show(tracker, stepOf(tracker, plan.first).parent, { signal });
      // Undoing a turn is no move away from it: it goes on from here.
      plan.turn.branch = tracker.activeBranch;
      turnSeen.set(plan.turn.id, personMoves);
      return { head: tracker.headId, removed: 0, other_branches: plan.otherBranches, journal: null, flagged: [] };
    }
    const steps = plan.own.map(id => stepOf(tracker, id));
    const result = await removeSteps(tracker, steps, {
      signal, meta, op: 'turn.undo', label: `Undid ${plan.turn.by.agent ?? 'the notebook'}'s turn "${plan.turn.label}" (${formatCountOf(steps.length, 'step')})`,
    });
    return { head: result.head, removed: steps.length, other_branches: plan.otherBranches, journal: result.journal, flagged: result.flagged };
  }

  // -------------------------------------------------------------------------
  // The history's own context: what its parts (`delete-restore.js`, `actions.js`) share with it

  /**
   * Remove `tracker` to Recently deleted (inside an exclusive operation): the
   * one way a tracker goes (`history.tracker.remove`, undoing a load). The
   * tracker shown moves to the one used last; the only live tracker cannot
   * go. Resolves to the `tracker.remove` journal entry.
   */
  async function removeTracker(tracker, by, action) {
    if (tracker.removed !== null) throw refuse(`${quoteName(tracker.name)} is in Recently deleted already.`, 'refused', action);
    const others = liveTrackers().filter(other => other !== tracker);
    if (others.length === 0) throw refuse(`${quoteName(tracker.name)} is the only tracker; start another first.`, 'refused', action);
    if (tracker === active) {
      settleBeforeMove(tracker, by);
      const next = usedOrder.map(id => trackers.get(id)).find(other => other !== undefined && other !== tracker && other.removed === null) ?? others[others.length - 1];
      const target = valuesAt(next, next.headId);
      await restoreTo(withoutOff({ ...target, ...(next.paused?.draft ?? {}) }));
      use(next);
      headValues = target;
      pending = null;
    }
    const edit = beginEdit(tracker, { op: 'tracker.remove', by, at: now(), label: `Removed the tracker "${tracker.name}"` });
    edit.field('removed');
    tracker.removed = { at: now(), by };
    const entry = commitEdit(edit);
    usedOrder = usedOrder.filter(id => id !== tracker.id);
    notify('tracker', { tracker: tracker.id });
    notify('edited', { tracker: tracker.id, op: 'tracker.remove', journal: entry.id, label: entry.label, steps: [], removed: [] });
    return entry;
  }

  /**
   * The operations and the state a part of the history works with: the
   * state through getters and setters (it changes as the history works), the
   * operations as they are. Only the history's own modules hold it.
   */
  const h = {
    get active() { return active; },
    set active(value) { active = value; },
    get coalesceStep() { return coalesceStep; },
    set coalesceStep(value) { coalesceStep = value; },
    get headValues() { return headValues; },
    set headValues(value) { headValues = value; },
    get pending() { return pending; },
    set pending(value) { pending = value; },
    get restoringDepth() { return restoringDepth; },
    set restoringDepth(value) { restoringDepth = value; },
    get shown() { return shown; },
    set shown(value) { shown = value; },
    get usedOrder() { return usedOrder; },
    set usedOrder(value) { usedOrder = value; },
    get destroyed() { return destroyed; },
    /** The running exclusive operation's `heavy` (its action's `ctx.heavy`, a load's), or null. */
    get exclusiveHeavy() { return exclusiveHeavy; },
    get api() { return api; },
    get restoreEntry() { return deleteRestore.restoreEntry; },
    catalog, dataset, dispatcher, domains, now, openSaved, parts, person, pool, trackers,
    appendRecord, beginTracker, byOf, carryTurn, exclusive, journaled, jumpNow, liveTrackers, notify, removeTracker,
    canonicalIds, canonicalValue, foreignOf, notifyEdit, off, pausedDraftAt, prune, putBack, replayAsBranch, replaySteps, replayableParams, withParams,
    requireExclusive, requireStarted, restoreTo, sameCanonical, settleBeforeMove, show, startTracker,
    trackerNamed, trackerOf, use, useTrackerNow, withoutOff,
  };
  const deleteRestore = createDeleteRestore(h);
  const { dependantsOf, deleteStepNow, removeSteps } = deleteRestore;
  const { handlers: ownActions, estimators, staleness, describeBranchDelete } = createHistoryActions(h);

  // -------------------------------------------------------------------------
  // The API

  function requireStarted(type) {
    if (active === null) throw refuse(HISTORY_WAITS_FOR_DATASET, 'unavailable', type);
    return active;
  }

  const api = {
    recorder,
    pool,
    dataset,
    catalog,
    /** Start a tracker: the dataset's first on what is shown, another from the dataset as opened or from what is shown. */
    startTracker(options = {}) {
      return exclusive(() => startTracker(options));
    },
    /**
     * Put a saved state back without recording it: a dataset's starting view,
     * before the dataset's first tracker starts. `keepShown(values, shownOf)`,
     * when given, returns the values to put back once what is shown is known
     * (`shownOf(domainId)`): what the state leaves as it is. A state domain
     * this version does not have (a starting view another version wrote) is
     * left out and named, the rest put back. Resolves `{leftOut}`:
     * those domains' ids. `heavy`: what heavy work a restore finds goes to
     * (the load's progress line).
     */
    showValues(values, keepShown = null, { heavy = null } = {}) {
      return exclusive(async () => {
        if (active !== null) throw new Error('A state is put back without a step only before the first tracker starts');
        const leftOut = Object.keys(values).filter(id => !DOMAIN_IDS.includes(id)).sort();
        const known = Object.fromEntries(Object.entries(values).filter(([id]) => DOMAIN_IDS.includes(id)));
        await captureShown(Object.keys(known));
        const loaded = await pool.load(Object.values(shown));
        try {
          const applied = keepShown === null ? known : keepShown(known, id => pool.get(shown[id]));
          const target = {};
          for (const id of orderedDomains(Object.keys(applied))) target[id] = await pool.put(applied[id]);
          await restoreTo(target);
        } finally {
          loaded();
        }
        return { leftOut };
      }, { heavy });
    },
    /**
     * Record what is shown: a change made outside an action becomes its own
     * step (while paused, part of the draft), so a session saved now holds
     * what the person sees.
     */
    reconcile() {
      return exclusive(async () => {
        if (active === null) return;
        // Held from the sweep until it is shown: a value it takes may be new (a change made outside the history).
        const captured = {};
        workCaptures.add(captured);
        try {
          healOutsideChange(active, await capture(DOMAIN_IDS, captured));
        } finally {
          workCaptures.delete(captured);
        }
      });
    },
    /**
     * The live tracker in use (`tree.js`'s live record), or null. **Read-only**:
     * a view (the State panel, an agent's reads) reads it and never writes it;
     * every change goes through the history's actions, which journal it and keep
     * its indexes. Its records change in place as the history works, so a reader
     * that keeps something across awaits copies it (`trackerRecord`).
     */
    get active() { return active; },
    /** The trackers not removed, in the order they started. */
    trackers: () => liveTrackers(),
    /** Every tracker, those in Recently deleted included. */
    allTrackers: () => [...trackers.values()],
    canUndo: () => active !== null && stepOf(active, active.headId).parent !== null,
    canRedo: () => active !== null && redoTarget(active) !== null,
    /**
     * The move's choice while paused with changes (the Keep / Discard card):
     * `remember` keeps it for the rest of the paused period ("Don't ask again
     * while paused"). A move made with none keeps the changes.
     * @param {'keep'|'discard'} choice
     */
    setPausedChoice(choice, { remember = false } = {}) {
      if (!PAUSED_CHOICES.includes(choice)) throw new TypeError(`A paused choice is one of ${PAUSED_CHOICES.join(', ')}`);
      if (remember) pausedChoice.remembered = choice; else pausedChoice.next = choice;
    },
    /**
     * What a move would ask while paused: the domains changed since the head
     * (null when recording, or when nothing differs, or a choice is
     * remembered), so the panel shows its Keep / Discard / Cancel card.
     */
    pausedChanges() {
      if (active === null || active.paused === null) return null;
      const draft = pausedDraft(active);
      return draft === null ? null : { tracker: active.id, values: draft, domains: Object.keys(draft), remembered: pausedChoice.remembered };
    },
    /** Squash what changed while paused into one step now (Save, Share, a load or a dataset switch first). Returns its id or null. */
    settlePaused(meta = {}) {
      return exclusive(async () => {
        if (active === null || active.paused === null) return null;
        return squashPaused(active, byOf(meta))?.id ?? null;
      });
    },
    /** Pause or resume the recording of `tracker` (the one in use by default). */
    setRecording(on, options = {}) {
      return exclusive(() => setRecordingNow(on, options));
    },
    /** `signal`, on every move: stopped while it waits, it never runs; while it restores, what was shown comes back. */
    undo(meta = {}, { signal = null } = {}) {
      return exclusive(() => undoNow(meta, { signal }), { signal });
    },
    redo(meta = {}, { signal = null } = {}) {
      return exclusive(() => redoNow(meta, { signal }), { signal });
    },
    /** Show the state after `stepId` (any step of the tracker in use, on any branch). */
    jump(stepId, meta = {}, { signal = null } = {}) {
      return exclusive(() => jumpNow(stepId, meta, { signal }), { signal });
    },
    /** Show another tracker and record into it. */
    useTracker(ref, meta = {}, { signal = null } = {}) {
      return exclusive(() => useTrackerNow(ref, meta, { signal }), { signal });
    },
    /**
     * Undo one turn on the branch shown: back to before its first
     * step (`onlyOwn` false, kept for redo), or only its own steps deleted
     * with their dependants applied again (journaled).
     */
    undoTurn(turnId, options = {}) {
      return exclusive(() => undoTurnNow(turnId, options), { signal: options.signal ?? null });
    },
    /** Delete a step (journaled; only its dependants applied again). */
    deleteStep(stepId, { signal = null, meta = {} } = {}) {
      return exclusive(() => deleteStepNow(requireActive(), stepId, { signal, meta }), { signal });
    },
    /**
     * The steps a delete of `stepId` would apply again, and what that takes (the dialog's estimate): each
     * step's recorded time, but for a step whose action says what applying it again costs (`reapplyMs`).
     */
    deletePlan(stepId) {
      const tracker = requireActive();
      const dependants = dependantsOf(tracker, stepNamed(tracker, stepId));
      const again = step => (step.kind === 'action' ? reapplyMs(step.type) : null) ?? step.ms ?? 0;
      return { reapply: dependants.map(step => step.id), ms: dependants.reduce((sum, step) => sum + again(step), 0) };
    },
    /** What deleting a branch would do (the dialog's dry run, from the delete's own rule). */
    branchDeletePlan(ref, { withSubBranches = false, tracker: trackerRef = null } = {}) {
      const tracker = trackerRef === null ? requireActive() : trackerNamed(trackerRef);
      return describeBranchDelete(tracker, planBranchDelete(tracker, branchNamed(tracker, ref), { withSubBranches }));
    },
    /**
     * Replay recorded steps in a new tracker (`{steps, from, name, mapping}`, `replay.js` `replayPlanOf`).
     * `heavy`: what heavy work its steps find goes to (a load's: named on its progress line); by
     * default the running action's (`exclusive`).
     */
    replay(plan, { signal = null, onStep = null, meta = {}, heavy = undefined } = {}) {
      if (!Array.isArray(plan?.steps)) throw new TypeError('A replay names the steps it applies');
      if (plan.from === null || typeof plan.from !== 'object' || typeof plan.from.tracker?.id !== 'string') {
        throw new TypeError('A replay names the tracker its steps come from (a Link)');
      }
      return exclusive(() => replayIntoNewTracker(plan, { signal, onStep, meta }), heavy === undefined ? { signal } : { signal, heavy });
    },
    /**
     * What differs between two steps, domain by domain; the steps may be of two trackers. `withheld`: said for an
     * agent while the dataset is set to names and summaries only, each owner's lines without a number the data
     * guard withholds (the expression values' median target).
     */
    async diff(a, b, { withheld = false } = {}) {
      const ta = typeof a === 'string' ? requireActive() : trackerNamed(a.tracker ?? requireActive().id);
      const tb = typeof b === 'string' ? requireActive() : trackerNamed(b.tracker ?? requireActive().id);
      const sa = typeof a === 'string' ? a : a.step;
      const sb = typeof b === 'string' ? b : b.step;
      stepNamed(ta, sa);
      stepNamed(tb, sb);
      const va = valuesAt(ta, sa);
      const vb = valuesAt(tb, sb);
      const out = [];
      const viewsAtB = vb.views === undefined ? null : pool.shape(vb.views);
      const context = { liveHidden: viewsAtB?.liveHidden === true, viewLabels: viewLabelsInValue(viewsAtB), withheld };
      for (const id of DOMAIN_IDS) {
        if (va[id] === vb[id]) continue;
        const owner = domains.owner(id);
        if (typeof owner.describe !== 'function') {
          out.push({ domain: id, lines: ['changed'] });
          continue;
        }
        // An owner describes values whole (the cells a group gained): both are in memory while it does.
        const loaded = await pool.load([va[id], vb[id]]);
        try {
          out.push({ domain: id, lines: await owner.describe(pool.get(va[id]), pool.get(vb[id]), context) });
        } finally {
          loaded();
        }
      }
      return { common: ta === tb ? commonAncestor(ta, sa, sb) : null, domains: out };
    },
    /**
     * One domain's value at a step of the tracker in use (or of `tracker`),
     * whole: read back from storage when the pool keeps its arrays there.
     */
    valueAt(stepId, domainId, trackerRef = null) {
      const tracker = trackerRef === null ? requireActive() : trackerNamed(trackerRef);
      return pool.read(valuesAt(tracker, stepId)[domainId]);
    },
    /**
     * The shape of one domain's value at a step (`value-pool.js` `shapeOf`:
     * each typed array named by its digest): what a reader of its structure
     * takes, at once, wherever the arrays are.
     */
    shapeAt(stepId, domainId, trackerRef = null) {
      const tracker = trackerRef === null ? requireActive() : trackerNamed(trackerRef);
      return pool.shape(valuesAt(tracker, stepId)[domainId]);
    },
    /**
     * Where the history's memory goes (for example "Highlights
     * at step 31: 8 MB"): each part that holds typed arrays no part before
     * it holds, largest first. A part is a domain's value a step brought
     * (`step`), what a Recently deleted entry keeps (`deleted`: its steps,
     * or a removed tracker's), a paused draft (`paused`), or what is shown
     * now and no step holds (`shown`). The bytes are the pool's own count
     * (`bytesAdded`), each buffer once, so they sum to `pool.byteLength()`.
     * A walk over every step, made when asked.
     *
     * @returns {{total: number, parts: Array<{bytes: number, kind: 'step'|'deleted'|'paused'|'shown',
     *   tracker: string|null, step: string|null, domain: string|null, label: string}>}}
     */
    memoryParts() {
      const order = [];
      const add = (hash, part) => order.push({ hash, part });
      const all = [...trackers.values()];
      // Steps first, in the order they were made (a value counts for the step that brought it).
      for (const tracker of all.filter(each => each.removed === null)) {
        for (const step of tracker.steps.values()) {
          for (const [domain, hash] of Object.entries(step.after)) {
            add(hash, { kind: 'step', tracker: tracker.id, step: step.id, domain, label: step.label });
          }
        }
      }
      for (const tracker of all) {
        if (tracker.removed !== null) {
          const label = `the removed tracker “${tracker.name}”`;
          for (const hash of referencedHashes({ ...tracker, journal: [] })) add(hash, { kind: 'deleted', tracker: tracker.id, step: null, domain: null, label });
        }
        for (const entry of tracker.journal) {
          if (entry.purged) continue;
          for (const step of [...entry.before.steps, ...entry.after.steps]) {
            for (const hash of stepHashes(step)) add(hash, { kind: 'deleted', tracker: tracker.id, step: null, domain: null, label: entry.label });
          }
        }
        for (const hash of Object.values(tracker.paused?.draft ?? {})) add(hash, { kind: 'paused', tracker: tracker.id, step: null, domain: null, label: 'changes made while paused' });
      }
      for (const [domain, hash] of [...Object.entries(shown), ...Object.entries(headValues)]) {
        add(hash, { kind: 'shown', tracker: active?.id ?? null, step: null, domain, label: 'what is shown now' });
      }
      const added = pool.bytesAdded(order.map(item => item.hash));
      // One part per step and domain, per Recently deleted entry, per draft.
      const parts = new Map();
      order.forEach(({ part }, index) => {
        if (added[index] === 0) return;
        const key = `${part.kind}\u0000${part.tracker}\u0000${part.step}\u0000${part.kind === 'step' || part.kind === 'shown' ? part.domain : part.label}`;
        const kept = parts.get(key);
        if (kept === undefined) parts.set(key, { ...part, bytes: added[index] }); else kept.bytes += added[index];
      });
      return { total: pool.byteLength(), parts: [...parts.values()].sort((a, b) => b.bytes - a.bytes) };
    },
    /**
     * The shape of one domain's value as it is shown now (a domain switched
     * off, or while paused, may differ from the head's): its structure, each
     * typed array named by its digest (`value-pool.js` `shapeOf`).
     */
    shownShape(domainId) {
      requireActive();
      if (shown[domainId] === undefined) throw new RangeError(`There is no state domain "${domainId}"`);
      return pool.shape(shown[domainId]);
    },
    /** The last step of the branch named `ref` (name or id) of the tracker in use. */
    tipNamed: ref => branchNamed(requireActive(), ref).tip,
    shownHashes: () => ({ ...shown }),
    /**
     * Stale steps on the path to the head (`provenance.js`); `withheld`: for an agent while the dataset is set to
     * names and summaries only, each step and cause as the data guard lets it out (`describe.js` `trackerAsSent`).
     */
    stale(trackerRef = null, { withheld = false } = {}) {
      const live = trackerRef === null ? requireActive() : trackerNamed(trackerRef);
      const tracker = withheld ? trackerAsSent(live, catalog) : live;
      return staleOnPath(tracker, tracker.headId, staleness);
    },
    /**
     * The steps of a tracker stale at a step of it, as a session file records
     * them (`provenance.js` `staleSteps`): what a writer says of the history it
     * writes, at the head the file shows (a share may show another head of a
     * tracker than this history does).
     *
     * @param {string} trackerId
     * @param {string} headId
     */
    staleAt(trackerId, headId) {
      const tracker = trackers.get(trackerId);
      if (tracker === undefined) throw new RangeError(`There is no tracker "${trackerId}"`);
      return staleSteps(tracker, headId, staleness);
    },
    /**
     * The steps that match (`search.js`); `withheld`: for an agent while the dataset is set to names and summaries
     * only, matched and answered as the data guard lets each step out (`describe.js` `trackerAsSent`).
     */
    search(criteria, trackerRef = null, { withheld = false } = {}) {
      const live = trackerRef === null ? requireActive() : trackerNamed(trackerRef);
      const stale = new Set(staleOnPath(live, live.headId, staleness).map(entry => entry.step.id));
      return searchSteps(withheld ? trackerAsSent(live, catalog) : live, criteria, { catalog, isStale: id => stale.has(id) });
    },
    /** The pending "Branch here", or null. */
    pending: () => (pending === null ? null : { ...pending }),
    async idle() {
      const quiet = tails => tails[0] === exclusiveTail && tails[1] === observedTail && pendingObserved.size === 0;
      for (;;) {
        const tails = [exclusiveTail, observedTail];
        await dispatcher.idle();
        await Promise.all([...tails, ...pendingObserved.keys()]);
        if (quiet(tails)) {
          await dispatcher.idle();
          if (quiet(tails)) return;
        }
      }
    },
    subscribe: listener => listeners.add(listener),
    /** The history as the model's `History` record (every tracker, removed ones included); the pool holds the values. */
    snapshot() {
      if (active !== null && active.paused !== null) active.paused.draft = pausedDraft(active);
      return {
        dataset: { id: dataset.id ?? null, name: dataset.name ?? null, cellOrder: dataset.cellOrder ?? null },
        activeTracker: active?.id ?? null,
        trackers: [...trackers.values()].map(trackerRecord),
      };
    },
    /**
     * The history whole, for what writes it down (a session file, a named
     * saved state, a copy of the dataset): `snapshot` with every step's
     * parameters as an action takes them, and `valueOf(hash)`, every value
     * in memory, until `release()` is called. An array the pool keeps in
     * storage is read back once for it.
     *
     * @returns {Promise<{snapshot: ReturnType<typeof api.snapshot>, valueOf: (hash: string) => unknown, release: () => void}>}
     */
    async readWhole() {
      const snapshot = api.snapshot();
      const unhold = pool.hold();
      let loaded = () => {};
      try {
        loaded = await pool.load(pool.hashes());
        const whole = async step => (step.params === null ? step : { ...step, params: await pool.fillParams(step.params) });
        const wholeSteps = async steps => {
          const out = [];
          for (const step of steps) out.push(await whole(step));
          return out;
        };
        for (const tracker of snapshot.trackers) {
          tracker.steps = await wholeSteps(tracker.steps);
          const journal = [];
          for (const entry of tracker.journal) {
            journal.push(entry.purged ? entry : {
              ...entry,
              before: { ...entry.before, steps: await wholeSteps(entry.before.steps) },
              after: { ...entry.after, steps: await wholeSteps(entry.after.steps) },
            });
          }
          tracker.journal = journal;
        }
      } catch (error) {
        loaded();
        unhold();
        throw error;
      }
      return { snapshot, valueOf: hash => pool.get(hash), release: () => { loaded(); unhold(); } };
    },
    /** A step's parameters as an action takes them (its record names their arrays; `value-pool.js` `fillParams`). */
    paramsOf(step) {
      return pool.fillParams(step.params ?? {});
    },
    /** One tracker as the model's record. */
    trackerRecord: id => trackerRecord(trackerNamed(id, { removed: true })),
    setChat(trackerId, conversationId, transcript) {
      const tracker = trackers.get(trackerId);
      if (tracker === undefined) throw new RangeError(`There is no tracker "${trackerId}"`);
      if (typeof conversationId !== 'string' || conversationId.length === 0) throw new TypeError('A conversation id must be a non-empty string');
      tracker.chats.set(conversationId, structuredClone(transcript));
      notify('chat', { tracker: trackerId, conversation: conversationId });
    },
    chatsOf(trackerId) {
      const tracker = trackers.get(trackerId);
      if (tracker === undefined) throw new RangeError(`There is no tracker "${trackerId}"`);
      return [...tracker.chats];
    },
    /**
     * Load a saved history (`snapshot()`'s form) in place of the trackers:
     * the autosave's Continue, a saved state of this browser. Nothing changes
     * unless all of it loads.
     */
    load(saved, options = {}) {
      return exclusive(async () => {
        let unrestored;
        try {
          const read = await readSaved(saved, options);
          unrestored = read.unrestored;
          // The history is replaced whole from here: long work planned in the one before (a computation under
          // way, one waiting to land) ends with it, or its result would land as a step of this one.
          dispatcher.closePlanned('The history this was started in was replaced.');
          trackers.clear();
          foreignSteps.clear();
          for (const tracker of read.live) trackers.set(tracker.id, tracker);
          usedOrder = [];
          showLoaded(read);
        } finally {
          prune();
        }
        notify('loaded', { unrestored: unrestored.length });
        return { unrestored };
      }, { signal: options.signal ?? null, heavy: options.heavy ?? null });
    },
    /**
     * Load a session file's trackers beside the ones here: each
     * says it was loaded (`start.kind 'import'` with the file; a replay keeps
     * its own start), gets a new id when its id is taken (every reference to
     * it remapped) and "(shared)" when its name is; the file's active
     * tracker is shown. `stamps` (the file's `app` and `actions`) say which
     * of its steps were recorded with an action this catalogue cannot replay
     * as recorded (`foreignActions`): they are shown and restore their
     * values, a replay and a delete's re-apply flag them, and `foreign`
     * counts them by what is said of them.
     */
    importTrackers(saved, { file, values = new Map(), rest = null, signal = null, heavy = null, stamps = null }) {
      if (typeof file !== 'string' || file.length === 0) throw new TypeError('An import names its file');
      return exclusive(async () => {
        let added;
        let unrestored;
        let foreign = [];
        const loads = new Map();
        try {
          const { records: remapped, rest: reissuedRest } = reissue(saved.trackers);
          const activeIndex = saved.trackers.findIndex(record => record.id === saved.activeTracker);
          const taken = liveTrackers().map(tracker => tracker.name);
          const named = remapped.map((record, index) => {
            const name = record.removed === null ? suffixedName(record.name, 'shared', taken) : record.name;
            if (record.removed === null) taken.push(name);
            const start = record.start.kind === 'replay' ? record.start : {
              kind: 'import', report: null, mapping: null,
              from: {
                // The tracker as the file names it (its id there, before any re-issue here).
                dataset: { id: record.dataset.id, name: record.dataset.name }, tracker: { id: saved.trackers[index].id, name: saved.trackers[index].name },
                branch: null, step: null, file, saved: null,
              },
            };
            return { ...record, name, start };
          });
          const restHere = rest === null ? null : async () => reissuedRest(await rest());
          const read = await readSaved({ ...saved, activeTracker: named[activeIndex].id, trackers: named }, { values, rest: restHere, signal });
          unrestored = read.unrestored;
          for (const tracker of read.live) trackers.set(tracker.id, tracker);
          // Each tracker loaded beside the others is journaled: undoing the load removes it to Recently deleted.
          for (const tracker of read.live) {
            if (tracker.removed !== null) continue;
            const entry = commitEdit(beginEdit(tracker, { op: 'load', by: byOf({}), at: now(), label: `Loaded "${tracker.name}" from ${file}` }), { always: true });
            loads.set(tracker.id, entry.id);
          }
          const shownTracker = showLoaded(read);
          added = [...read.live, ...(read.live.includes(shownTracker) ? [] : [shownTracker])]
            .map(tracker => ({ id: tracker.id, name: tracker.name, journal: loads.get(tracker.id) ?? null }));
          foreign = await markForeign(read.live, stamps);
        } finally {
          prune();
        }
        notify('loaded', { added: added.map(each => each.id), unrestored: unrestored.length });
        return { trackers: added, tracker: { id: active.id, name: active.name }, head: active.headId, unrestored, foreign };
      }, { signal, heavy });
    },
    destroy() {
      destroyed = true;
      stopOutside();
      removeOwnActions();
      listeners.clear();
      dispatcher.setRecorder(null);
      dispatcher.setGate(() => undefined);
    },
    get destroyed() { return destroyed; },
  };

  // Each own action's `ctx.heavy` and `ctx.waitOnPerson` are found by its signal when it runs exclusively (`exclusive`).
  const removers = Object.entries(ownActions)
    .filter(([type]) => catalog?.has?.(type) === true)
    .map(([type, handler]) => dispatcher.provide(type, (params, ctx = {}) => {
      if (ctx.signal != null) {
        askersOfSignal.set(ctx.signal, {
          heavy: typeof ctx.heavy === 'function' ? ctx.heavy : null,
          waitOnPerson: typeof ctx.waitOnPerson === 'function' ? ctx.waitOnPerson : null,
        });
      }
      return handler(params, ctx);
    }));
  for (const [type, estimate] of estimators) {
    if (catalog?.has?.(type) === true && typeof dispatcher.provideEstimate === 'function') removers.push(dispatcher.provideEstimate(type, estimate));
  }
  function removeOwnActions() {
    for (const remove of removers) remove();
  }
  dispatcher.setRecorder(recorder);
  dispatcher.setGate(() => exclusiveTail);
  // What an agent's or a notebook's turn does outside the state (a vote
  // published, a file written) makes no step, and no undo takes it back: its
  // turn record keeps it, so Undo turn and a shared history say what stays.
  const unsubscribeOutside = typeof dispatcher.subscribe === 'function' ? dispatcher.subscribe(event => {
    if (destroyed || event.kind !== 'done' || (event.step !== null && event.step !== undefined)) return;
    const meta = event.meta ?? {};
    if ((meta.origin !== 'agent' && meta.origin !== 'host') || typeof meta.turn !== 'string' || active === null) return;
    const definition = catalog?.has?.(event.type) ? catalog.get(event.type) : null;
    if (definition === null || outsideActOf(definition, event.params, event.outcome) === null) return;
    let label;
    try {
      label = definition.describe(event.params, event.outcome ?? null);
    } catch {
      label = definition.title;
    }
    const turn = noteTurnOutside(active, { type: event.type, label, at: now() }, meta, byOf(meta));
    if (turn !== null) notify('turn', { tracker: active.id, turn: turn.id });
  }) : () => {};
  stopOutside = unsubscribeOutside;
  return Object.freeze(api);
}

/**
 * The label of the step a load records for the parts of a saved head it
 * could not put back: what is shown there is what was shown before.
 * @param {string[]} ids - domain ids
 */
function unrestoredLabel(ids) {
  return `Not restored from the saved state: ${ids.map(domainName).join(', ')} (kept as shown)`;
}

/** A squashed step's label from why it was made, how many it replaced and the domains it changes. */
function squashedLabelOf(cause, count, touches) {
  return squashedLabel({ cause, count, domains: touches.map(domainName) });
}

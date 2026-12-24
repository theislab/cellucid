/**
 * @fileoverview The controller of the open dataset's action histories: one or
 * more (`histories()`), one of them in use (`active`), each a tree of steps with branches, groups, turns, notes,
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
 * **Paused** (`History.paused`): changes apply and make no step;
 * the draft of what differs from the head is kept on the history (the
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
 * **A load** (`load`, `importHistories`) shows its file's head as soon as
 * its values are read and reads the rest behind it; its histories, with
 * their conversations, are shown once the rest is read and checked, before
 * any heavy work the head finds starts (a result made again from its
 * recipe), so they show while the page computes what their head needs
 * (`readSaved`, `loading`).
 *
 * Subscribers hear `{kind, history, ...}`: `step` (`steps`: records
 * written), `moved` (`head`), `edited` (`op`, `journal`, `steps`, `removed`;
 * `journalRemoved`: entries an exact restore took out of Recently deleted),
 * `history`, `loading` (`shown`: a load under way shows the histories it
 * read, or, true no more, put back the ones there were), `loaded`,
 * `replayed` (`report`), `recording` (`on`), `chat`.
 *
 * @module app/history/history
 */

import { DOMAIN_IDS, PER_VIEW_DOMAINS, REREADING_DOMAINS, domainName, domainsArranged, movedByRestoreOf, withDerivedDomains } from '../actions/domains.js';
import { ActionRefused } from '../actions/dispatcher.js';
import { outsideActOf, sentenceOf, stepOfAnotherVersion } from '../actions/catalog.js';
import { abortReason, awaitWithSignal, isCancellation, onAbort, throwIfAborted } from '../../utils/abort.js';
import { claimWaitsOnPerson } from '../../utils/person-wait.js';
import { formatCountOf } from '../../utils/format-units.js';
import {
  asComputed, createBy, createGroup, createStep, HISTORY_ID_PATTERNS, HISTORY_SENTENCES, idNumber, idOf, nameKey, nameProblem, OUTSIDE_CHANGE_TYPE,
  HistoryModelError, NAMES_A_VIEW, knownDomainsOnly, sameBy, squashedLabel, stepSentence, suffixedName, validateHistories, validateHistory,
} from './model.js';
import {
  branchOf, commonAncestor, insertStep, isOnPath, isWorkStep, liveHistory, newHistory, orderedDomains, redoTarget,
  referencedHashes, stepHashes, stepOf, historyRecord, undoTarget, valuesAt, valuesFrom,
} from './tree.js';
import { activeBranchAt, branchForNewStep, branchNamed, checkedName, placeStep, planBranchDelete, stepNamed, takeOut } from './branches.js';
import { beginEdit, commitEdit, membershipStepIds, rollbackEdit } from './journal.js';
import { bindingRefusal, byOfMeta, noteTurnOutside, noteTurnStep, turnUndoPlan } from './turns.js';
import { readsOf, staleAmong, staleOnPath, stepRead } from './provenance.js';
import { foreignActions } from '../session/app-stamp.js';
import { arraysOfStep, createParts } from './parts.js';
import { everyStep } from './step-records.js';
import { searchSteps } from './search.js';
import { stepOfReader, historyAsSent } from './describe.js';
import { HistoryValueUnreadable, createValuePool, hashShape, shapeArrays } from './value-pool.js';
import { createDeleteRestore } from './delete-restore.js';
import { createHistoryActions } from './actions.js';
import { arraysOfOutcome, cellsLeftOutNote, isReplayable, mapParams, mappingAfter, mappingOverRenames, namesCells, namesOneCell, numberedCategoriesNote, otherCellsReason, stepParamsIn, unsetAfter, unsetFor, withoutCellsElsewhere } from './replay.js';
import { CELLS_UNSAID, SAME_CELLS } from '../session/same-cells.js';
import { quoteName } from '../actions/targets/names.js';
import { viewLabelsInValue, viewNameInValue } from '../actions/targets/views.js';
import { sameValue } from '../state/domains/same-value.js';
import { gatherLeftOut, leftOutLabel, onLeftOut, tellLeftOut } from '../state/domains/left-out.js';
import { HISTORY_WAITS_FOR_DATASET } from '../../words/no-dataset.js';
import { onNextMacrotask } from '../../utils/yield-macrotask.js';
import { createListenerSet } from '../../utils/listener-set.js';
import { promiseWithResolvers } from '../../utils/promise-resolvers.js';
import { isObjectRecord } from '../../utils/exact-record.js';
import { ContractError, nameStopped } from '../../utils/errors.js';
import { untilGraphicsBack } from '../../rendering/graphics-return.js';
import { beginViewsChange } from '../state/managers/views-change.js';

/**
 * What a computation answers that its label, its sentence and its code line
 * are said from: what its recipe resolved (choices and numbers, never
 * cells), what each input read, by name, and the title of each library file.
 */
const SAID_FROM = Object.freeze(['resolved', 'reads', 'libraries']);

/**
 * Keep only what a timeline needs of an outcome (counts, names), never arrays
 * of cells: its scalars; `arrays`, the stored arrays the step made, each by
 * its slot and key (`replay.js` `arraysOfOutcome`: a replay compares them
 * with the keys it made here); of a computation that made several results
 * (a ladder), `rungs`, each kept as an outcome is, in order (its arrays
 * read from them: `compute/computed-value.js` `arraysMadeBy`); and what a
 * computation's texts are said from (`definitions/compute.js`), so one said
 * again from the step reads what the run did (`SAID_FROM`).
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
  for (const key of SAID_FROM) if (isObjectRecord(outcome[key])) out[key] = structuredClone(outcome[key]);
  return Object.keys(out).length ? out : null;
}

const refuse = (message, code, type = null) => new ActionRefused(message, { code, type });

/**
 * The events that change what only this page holds: a step, an edit, a
 * replay, a history, a conversation, a turn, changes while paused. Not a
 * head moved by undo or redo (nothing is lost), nor a load (what it brought
 * is kept where it came from).
 */
const CONTENT_EVENTS = new Set(['step', 'edited', 'replayed', 'history', 'chat', 'turn', 'recording']);

/** @typedef {{changes: number, next: Map<string, number>}} SavePoint - What a save covers (`savePoint`) */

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
 *   newHistoryId: () => string,
 *   now?: () => number,
 *   pool?: ReturnType<typeof createValuePool>,
 *   offDomains?: () => string[],
 *   recordNewHistories?: () => boolean,
 *   person?: () => (string|null),
 *   openSaved?: ((id: string) => Promise<object>)|null,
 *   reapplyMs?: (type: string) => (number|null),
 *   cellsHere?: ((header: object, options: {signal: AbortSignal|null}) => Promise<import('../session/same-cells.js').CellsAnswer>)|null,
 *   genesHere?: (header: object) => boolean,
 *   cellsNamed?: ((name: string, options: {signal: AbortSignal|null}) => Promise<ArrayLike<number>>)|null,
 *   renamedHere?: ((options: {signal: AbortSignal|null}) => Promise<{columns: string[], applied: import('./names-held.js').Applied[]}|null>)|null,
 * }} options - `renamedHere`: the obs columns of the dataset shown and the applies it records (a replay reads the
 *   recorded names by them, `replay.js` `mappingOverRenames`); `cellsHere`: whether the cells a session's header names are those of
 *   the dataset shown (`session/same-cells.js`: a replay asks it before it takes a recorded position for a cell here; null: they
 *   are not known to be); `genesHere`: whether the dataset shown has as many genes as the one a header names; `cellsNamed`: the open cells of the dataset shown with an obs name (a replay keeps a cell named
 *   so where one has it, `replay.js` `withoutCellsElsewhere`), or null where none is read; `reapplyMs`: what applying a recorded step of an action again in its place costs where that is not
 *   what the step took when it was recorded (an action that prepares finds its result, its long work not done
 *   again), or null; `offDomains`: the domains History settings switched off (camera, layout); `recordNewHistories`:
 *   Settings › New datasets; `person`: the name the person chose to record, or null;
 *   `openSaved`: the source of a saved state of this browser (`autosave.js` `openSavedState`), for `history.replay`;
 *   `nextTask`: run a function in the page's next task (what tells one gesture's events, fired in one
 *   task, from the next gesture's; a test passes its own to step tasks by hand)
 */
export function createHistoryController({
  dispatcher, domains, dataset, newHistoryId, now = () => Date.now(), pool = createValuePool(),
  offDomains = () => [], recordNewHistories = () => true, person = () => null, openSaved = null,
  nextTask = onNextMacrotask, reapplyMs = () => null, cellsHere = null, genesHere = () => false, cellsNamed = null, renamedHere = null,
}) {
  if (typeof newHistoryId !== 'function') throw new ContractError('history-new-id', 'The history needs newHistoryId()');
  const catalog = dispatcher.catalog;
  /** Every history, removed ones (in Recently deleted) included, in the order they started. */
  const histories = new Map();
  let active = null;
  /** The value hash of every domain as the dataset opened here, null before its first history. @type {Record<string, string>|null} */
  let opening = null;
  /** The value hash of every domain as shown now. */
  let shown = {};
  /** The value hash of every domain at the active history's head (kept current). */
  let headValues = {};
  /** "Branch here": the name the next step's new branch takes, from the step shown. */
  let pending = null;
  /**
   * The step the next change of its kind may merge into: the one just
   * recorded in this live sequence, never a step reached by a move (a tip
   * jumped to keeps what it recorded). Any other event ends it.
   */
  let coalesceStep = null;
  /** Histories by recency of use (the one shown first after removing the one in use). */
  let usedOrder = [];
  /**
   * For each history a session file added, the steps it recorded with an
   * action this catalogue cannot replay as recorded, by id, each with the
   * sentence said of it (`session/app-stamp.js` `foreignActions`, from the
   * file's stamps): a replay and a delete's re-apply flag them, never
   * dispatch them. Only the file says it, so it is kept for this page.
   */
  const foreignSteps = new Map();
  /** The sentence said of a step of `historyId` a file recorded with an action this catalogue cannot replay as recorded, or null. */
  const foreignOf = (historyId, stepId) => foreignSteps.get(historyId)?.get(stepId) ?? null;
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
  /** What was left out while no state was put back (clusters first computed): the step that records it says so (`healOutsideChange`). @type {import('../state/domains/left-out.js').LeftOut[]} */
  let leftOutSince = [];
  const stopHearingLeftOut = onLeftOut(parts => { leftOutSince.push(...parts); });
  /** Whether a load under way shows the histories it read while it still puts back their head (`readSaved`). */
  let loading = false;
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
   * shown, the head's values, the paused draft of the history in use or work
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
   * `{id, history, step, group}`, `group` the group the chain made (null
   * before its second step); null once any other step was recorded.
   */
  let chainTail = null;
  /**
   * What the page made of a value by itself, by the value's hash: a cut of a
   * gene, or a highlight of its range, follows to the cells the gene is read
   * for since, as they are read (`healOutsideChange`) and as the value is put
   * back (`putBack`). What is shown is the step's value still, no change of
   * the person's; what was computed on fewer cells is out of date.
   * @type {Map<string, string>}
   */
  const settledAs = new Map();
  /** Whether `hash` is what the domain shows at the head: its value there, or what that settled as. */
  const isHead = (id, hash) => hash === headValues[id] || (hash !== undefined && settledAs.get(headValues[id]) === hash);
  /** Which part of a value a step made or read, and whether two values hold it the same (`parts.js`). */
  const parts = createParts({ domains, pool, catalog });
  const listeners = createListenerSet('the history');
  let destroyed = false;
  /** How many events have changed what only this page holds (`CONTENT_EVENTS`), a step that only arranged the page aside. */
  let changes = 0;
  /** Stops keeping what turns do outside the state (set once the history listens). */
  let stopOutside = () => {};

  function notify(kind, detail = {}) {
    if (CONTENT_EVENTS.has(kind) && (kind !== 'step' || isWorkStep(stepOf(histories.get(detail.history), detail.step)))) changes += 1;
    listeners.notify({ kind, ...detail });
  }

  function off() {
    const ids = offDomains();
    return Array.isArray(ids) ? ids.filter(id => DOMAIN_IDS.includes(id)) : [];
  }

  function requireActive() {
    if (active === null) throw Object.assign(new Error('No history has started on this dataset yet.'), { code: 'history-not-started' });
    return active;
  }

  function liveHistories() {
    return [...histories.values()].filter(history => history.removed === null);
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

  /** The domains of `ids` whose value is on its way by itself (an owner's `passing`: a film moves the camera). */
  function passingDomains(ids) {
    return ids.filter(id => domains.owner(id).passing?.() === true);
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

  /** `${domain}\0${hash}\0${overlays}\0${pages}` → the hash of the value's canonical form, computed once. */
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
   * The `highlights` hash of a state for a domain whose value names pages by
   * their generated ids (`namesPages`, `app/actions/domains.js`), else
   * undefined.
   */
  function pagesNamedBy(domain, values) {
    return domains.has(domain) && domains.owner(domain).namesPages === true && domains.has('highlights') ? values.highlights : undefined;
  }

  /**
   * The generated ids a value of `domain` may name of other domains, in the
   * state whose hashes are `values`, each with the name the canonical form of
   * the domain that gave it does: the user fields' (`userFieldNames`), and the
   * pages' for a domain that names them. Null when there are none.
   */
  function generatedNames(domain, values) {
    const fields = domain === 'field-overlays' ? null : userFieldNames(values['field-overlays']);
    const pages = pagesNamedBy(domain, values);
    const shape = pages === undefined || pages === null ? null : pool.shape(pages);
    if (shape === null || shape === undefined) return fields;
    const names = new Map([...(fields ?? []), ...domains.owner('highlights').idNames(shape)]);
    return names.size === 0 ? null : names;
  }

  /**
   * `value` (a part a step read, naming user fields by id) with each user
   * field's id as the canonical form of the state whose hashes are `values`
   * names it (`canonicalValue`); as it is when that state holds no user field.
   */
  function canonicalIds(value, values) {
    const names = userFieldNames(values['field-overlays']);
    return names === null ? value : renamedIds(value, names);
  }

  /**
   * The value of a domain in the state whose hashes are `values`, in its
   * canonical form (`canonicalOf` is its hash): what a delete compares a part
   * of (`delete-restore.js`). Made from the value's shape (`value-pool.js`): a
   * comparison reads no array, so none is read back from storage for it. With
   * `read` the pool's `get`, the value whole, for a caller that holds it in
   * memory: what is said of two states then names no generated id as a change.
   */
  function canonicalValue(domain, values, read = pool.shape) {
    let value = read(values[domain]);
    if (!domains.has(domain)) return value;
    const owner = domains.owner(domain);
    const names = generatedNames(domain, values);
    if (typeof owner.canonical === 'function') value = owner.canonical(value);
    return names === null ? value : renamedIds(value, names);
  }

  /**
   * The hash of the canonical form of a domain's value in the state whose
   * hashes are `values`: its generated ids renamed and its times dropped by
   * its domain's owner (`domains.js`), and every generated id of another
   * domain it names (a color, a filter, a view of a field made by a step; the
   * pages an analysis compared) renamed as that domain's value beside it names
   * it, or the hash itself for a value with none. Verify and a delete's "did
   * this input change" compare these; a restore puts back the value itself.
   */
  async function canonicalOf(domain, values) {
    const hash = values[domain];
    if (hash === undefined || !domains.has(domain)) return hash;
    const owner = domains.owner(domain);
    const names = generatedNames(domain, values);
    if (typeof owner.canonical !== 'function' && names === null) return hash;
    const key = `${domain}\u0000${hash}\u0000${names === null ? '' : `${values['field-overlays'] ?? ''}\u0000${pagesNamedBy(domain, values) ?? ''}`}`;
    let out = canonicalHashes.get(key);
    if (out === undefined) {
      out = await hashShape(canonicalValue(domain, values));
      canonicalHashes.set(key, out);
    }
    return out;
  }

  /**
   * Whether a domain is the same in two states (their values' hashes by
   * domain) but for generated ids and times: a user field or a page made
   * again under a new id (a replay, a step applied again) is the same one.
   */
  async function sameCanonical(domain, a, b) {
    return a[domain] === b[domain] || (await canonicalOf(domain, a)) === (await canonicalOf(domain, b));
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
    for (const reading of openReadings) add(reading.found);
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
   * captured again after each, with what its restore may have moved
   * (`movedByRestoreOf`). Each owner is given the other values put back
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
   *
   * `afterFailure`: what is shown is what a failure left, of no one state
   * (a domain may have moved others that its state would have put back in
   * turn): each domain is captured as its turn comes, and compared by that
   * (`isShown`). So is every one after a domain that `failed` lists.
   */
  async function putBack(target, signal, { heavy = exclusiveHeavy, failed = null, afterFailure = false } = {}) {
    const restored = [];
    let failure = null;
    // The values put back, and what is shown until each is (an owner that refuses is given it again), are in
    // memory for the pass: one the pool keeps in storage is read back first.
    let loaded = () => {};
    try {
      loaded = await pool.load([...Object.values(target), ...Object.values(shown)]);
      await putBackEach(target, signal, { heavy, failed, restored, afterFailure });
    } catch (error) {
      // A value storage no longer gives back refuses the move in words a person reads; what was shown stays.
      failure = { error: error instanceof HistoryValueUnreadable ? Object.assign(new ActionRefused(error.message, { code: 'history-value-unreadable' }), { cause: error }) : error };
    } finally {
      loaded();
    }
    // Every domain is back (or this pass ended on one): an owner that kept what the value it left
    // named until now drops it (`domains.js`, `settle`). After a failure too: the caller's own
    // restore of what was shown passes over a domain that already shows it.
    if (!destroyed && restored.length > 0) {
      let settled = restored.filter(id => typeof domains.owner(id).settle === 'function');
      try {
        settled = await domains.settle(restored);
      } catch (error) {
        if (failure === null) failure = { error };
        else if (failure.error !== null && typeof failure.error === 'object') failure.error.settleError ??= error;
      }
      // What a settled owner dropped may have been named by a domain this pass did not put back (one switched
      // off, one whose restore failed): what follows a settled domain is captured again, as after its restore.
      if (!destroyed && settled.length > 0) {
        try {
          const back = { ...shown };
          await captureShown([...new Set(settled.flatMap(movedByRestoreOf))]);
          for (const id of settled) if (back[id] === target[id] && shown[id] !== back[id]) settledAs.set(back[id], shown[id]);
        } catch (error) {
          if (failure === null) failure = { error };
        }
      }
    }
    if (failure !== null) throw failure.error;
    // Stopped while its last domain was put back: the caller puts back what was shown.
    throwIfAborted(signal);
  }

  /**
   * Whether the domain shows the value `hash` now, by a capture of it. One
   * that cannot be captured shows no value of its own: it is put back.
   */
  async function isShown(id, hash) {
    try {
      await captureShown([id]);
      return shown[id] === hash;
    } catch {
      return false;
    }
  }

  /** `putBack`'s pass over the domains; `restored` gathers each domain whose owner was asked to restore. */
  async function putBackEach(target, signal, { heavy, failed, restored, afterFailure }) {
    const valueOf = id => (Object.hasOwn(target, id) ? pool.get(target[id]) : undefined);
    for (const id of orderedDomains(Object.keys(target))) {
      if (afterFailure || (failed !== null && failed.length > 0) ? await isShown(id, target[id]) : shown[id] === target[id]) continue;
      if (destroyed) throw Object.assign(new Error('The dataset was replaced; its history no longer applies'), { code: 'history-dataset-replaced' });
      throwIfAborted(signal);
      await untilGraphicsBack(signal);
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
          // What it, and what its restore may have moved, shows now (a move that ends here captures no other after one that reads the dataset again).
          const again = partial || !REREADING_DOMAINS.includes(id) ? movedByRestoreOf(id) : [id];
          try { await captureShown(again); } catch { /* the restore's own failure is reported */ }
        }
        // A load says each part it left out by name; a move that ends here says which part ended it.
        if (!partial) throw nameStopped(error, `${domainName(id)} could not be put back`);
        failed.push({ part: 'domain', domain: id, error });
        continue;
      }
      // Captured again: the domain and every one its restore may have moved.
      await captureShown(movedByRestoreOf(id));
    }
  }

  /**
   * Put back `target`; on a failure what was shown comes back. `failed`: a
   * load's parts not put back (`putBack`), each listed and the rest restored.
   * `heavy`: what asks for the heavy work its owners find (`putBack`; a load
   * gives its own, `readSaved`). `leftOut`: a load's list of what the state
   * names of clusters that came out different here (`left-out.js`), which it
   * says itself; any other restore says it as it ends, and records nothing:
   * an Undo that recorded a step would leave nothing to redo.
   */
  async function restoreTo(target, { signal = null, failed = null, heavy = exclusiveHeavy, leftOut = null } = {}) {
    const from = { ...shown };
    restoringDepth++;
    // Domain by domain: a figure asked meanwhile is of the state arrived at.
    const endViewsChange = beginViewsChange();
    try {
      const { parts } = await gatherLeftOut(() => putBack(target, signal, { failed, heavy }));
      // Names leave as their clusters are made, which may be after their own domain was captured.
      if (parts.length > 0) await captureShown([...new Set(parts.map(part => part.domain))]);
      if (leftOut === null) tellLeftOut(parts);
      else leftOut.push(...parts);
    } catch (error) {
      if (!destroyed) {
        try { await gatherLeftOut(() => putBack(from, null, { heavy: null, afterFailure: true })); } catch (rollbackError) { error.rollbackError = rollbackError; }
      }
      throw error;
    } finally {
      endViewsChange();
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
    if (!exclusiveBusy) throw Object.assign(new Error(`${what} runs only inside an exclusive operation of the history`), { code: 'history-outside-exclusive' });
  }

  /** Move the active history's head to `stepId` and show it (inside an exclusive operation). */
  async function show(history, stepId, { signal = null } = {}) {
    stepOf(history, stepId);
    const target = history === active ? valuesFrom(history, history.headId, headValues, stepId) : valuesAt(history, stepId);
    await restoreTo(withoutOff(target), { signal });
    history.headId = stepId;
    history.activeBranch = activeBranchAt(history, stepId);
    if (history === active) headValues = target;
    pending = null;
    coalesceStep = null;
    notify('moved', { history: history.id, head: stepId, branch: history.activeBranch });
  }

  // -------------------------------------------------------------------------
  // Paused

  /** The domains (and their hashes as shown) that differ from the head while paused. */
  function pausedDraft(history = active) {
    if (history === null || history !== active) return history?.paused?.draft ?? null;
    const offIds = new Set(off());
    const draft = {};
    for (const id of DOMAIN_IDS) {
      if (offIds.has(id)) continue;
      if (shown[id] !== undefined && !isHead(id, shown[id])) draft[id] = shown[id];
    }
    return Object.keys(draft).length === 0 ? null : draft;
  }

  /** The paused draft laid over `target` when the head's values change under it: its domains stay as shown. */
  function pausedDraftAt(history, target) {
    if (history.paused === null) return null;
    const draft = {};
    for (const id of DOMAIN_IDS) if (shown[id] !== undefined && shown[id] !== target[id] && history.paused.draft?.[id] !== undefined) draft[id] = shown[id];
    return draft;
  }

  /** Keep the paused draft current on the history (what the autosave keeps), and who acted. */
  function notePaused(history, by = null) {
    if (history.paused === null) return;
    const draft = pausedDraft(history);
    const authors = history.paused.by;
    const changedAuthors = by !== null && !authors.some(other => sameBy(other, by));
    if (changedAuthors) authors.push({ ...by });
    if (JSON.stringify(draft) !== JSON.stringify(history.paused.draft) || changedAuthors) {
      history.paused.draft = draft;
      notify('recording', { history: history.id, on: false, draft: draft !== null });
    }
  }

  /**
   * Keep what changed while paused as one squashed step (cause `paused`) at
   * the head, by `by`. Returns the step, or null when nothing differs.
   */
  function squashPaused(history, by) {
    // The history in use: what is shown differs from its head; another: the draft its record keeps.
    const base = history === active ? headValues : valuesAt(history, history.headId);
    const kept = history === active ? pausedDraft(history) : history.paused.draft;
    const draft = kept === null ? {} : Object.fromEntries(Object.entries(kept).filter(([id, hash]) => base[id] !== hash));
    if (Object.keys(draft).length === 0) {
      history.paused.draft = null;
      return null;
    }
    const touches = orderedDomains(Object.keys(draft));
    const authors = history.paused.by.length > 0 ? history.paused.by.map(each => ({ ...each })) : [{ ...by }];
    const step = appendRecord(history, {
      kind: 'squashed', by, at: history.paused.at ?? now(), until: now(), touches,
      before: Object.fromEntries(touches.map(id => [id, base[id]])),
      after: Object.fromEntries(touches.map(id => [id, draft[id]])),
      squashed: { cause: 'paused', count: null, by: authors, carried: { notes: [], bookmarks: [] } },
      label: null,
    }, { turnLabel: null });
    history.paused.draft = null;
    history.paused.by = [{ ...by }];
    history.paused.at = now();
    return step;
  }

  /** Before a move while paused: keep the changes as one step (returned), or let the move discard them (null). */
  function settleBeforeMove(history, by) {
    if (history !== active || history.paused === null || pausedDraft(history) === null) return null;
    const choice = pausedChoice.next ?? pausedChoice.remembered ?? 'keep';
    pausedChoice.next = null;
    if (choice === 'keep') return squashPaused(history, by);
    // Discarded: the draft goes with the move, so leaving the history and coming back never brings it back.
    history.paused.draft = null;
    notify('recording', { history: history.id, on: false, draft: false });
    return null;
  }

  // -------------------------------------------------------------------------
  // Recording

  function coalesceKeyOf(definition, params) {
    return definition.coalesce === null ? null : `${definition.type}:${definition.coalesce(params)}`;
  }

  function codeOf(definition, params, outcome) {
    try { return definition.code(params, outcome); } catch { return null; }
  }

  /**
   * Add a step at the head of `history` from its facts: on the head's branch
   * or a new one (`branchForNewStep`), its turn kept (`turns.js`). The
   * squashed and outside kinds name their facts; an action's come from its
   * definition. Returns the step.
   */
  function appendRecord(history, fields, meta) {
    const id = idOf('step', history.nextStep);
    // A squashed step says what it stands for unless it keeps the label it was recorded with (a replay's).
    const domainLabel = fields.label ?? (fields.kind === 'squashed' ? squashedText(fields.squashed, fields.touches) : fields.type);
    const mine = history === active;
    // A branch or a turn named after the step (an agent's "Claude: …") is named from its label as the data guard lets
    // it out: a name is said to every reader as it was made (`describe.js` `stepOfReader`).
    const named = stepOfReader({ type: fields.type ?? null, params: fields.params ?? null, outcome: fields.outcome ?? null, label: domainLabel }, catalog).label;
    const where = branchForNewStep(history, { pending: mine ? pending : null, by: fields.by, label: named, at: fields.at, stepId: id });
    const step = createStep({
      id, parent: history.headId, branch: where.branch, kind: fields.kind ?? 'action', type: fields.type ?? null,
      params: fields.params ?? null, v: fields.v ?? null, code: fields.code ?? null, label: domainLabel,
      sentence: fields.sentence ?? domainLabel, by: fields.by, at: fields.at, until: fields.until ?? fields.at,
      merged: fields.merged ?? 1, ms: fields.ms ?? null, touches: fields.touches, views: fields.views ?? [],
      before: fields.before, after: fields.after, reads: fields.reads ?? {}, readAt: fields.readAt ?? null,
      outcome: fields.outcome ?? null, coalesceKey: fields.coalesceKey ?? null, replayOf: fields.replayOf ?? null,
      squashed: fields.squashed ?? null, group: null,
    });
    // A turn going on right after its own steps in a group stays in that group (a group holds whole turns).
    const parentStep = stepOf(history, history.headId);
    if (step.by.turn !== null && parentStep.group !== null && parentStep.by.turn === step.by.turn && parentStep.branch === step.branch) {
      step.group = parentStep.group;
    }
    chainTail = chainStep(history, step, parentStep, meta?.chain ?? null);
    insertStep(history, step);
    history.nextStep = idNumber(id) + 1;
    // The step holds its values now; a gesture's first after-values are its own (a merge may replace them).
    const owned = new Set();
    if (mine && step.coalesceKey !== null) for (const hash of Object.values(step.after)) if (transient.has(hash)) owned.add(hash);
    claim(hashesOfStep(step));
    if (mine) gesture = { step: step.coalesceKey === null ? null : step.id, owned };
    placeStep(history, where, step);
    if (noteTurnStep(history, step, { ...meta, turnLabel: meta?.turnLabel ?? named }) !== null) turnSeen.set(step.by.turn, personMoves);
    if (mine) {
      headValues = { ...headValues, ...step.after };
      pending = null;
      coalesceStep = step.coalesceKey !== null ? step.id : null;
    }
    notify('step', { history: history.id, step: id, steps: [id, step.parent], branch: step.branch, sentence: where.sentence });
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
   * @param {object} history
   * @param {object} step - not yet in the history
   * @param {object} parentStep - the head it is added after
   * @param {{id: string, of: string}|null} chain
   */
  function chainStep(history, step, parentStep, chain) {
    if (chain === null) return null;
    const tail = { id: chain.id, history, step: step.id, group: null };
    const follows = chainTail !== null && chainTail.id === chain.id && chainTail.history === history && chainTail.step === parentStep.id
      && parentStep.branch === step.branch && step.by.origin === 'user' && step.group === null && parentStep.group === chainTail.group;
    if (!follows) return tail;
    if (chainTail.group === null) {
      const title = catalog.has(chain.of) ? catalog.get(chain.of).title : chain.of;
      const name = suffixedName(title, 'again', [...history.groups.values()].map(group => group.name));
      if (nameProblem('group', name) !== null) return tail;
      const groupId = idOf('group', history.nextGroup);
      history.groups.set(groupId, createGroup({ id: groupId, name, createdAt: step.at, by: { ...step.by } }));
      history.nextGroup++;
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
   * and warned about. While paused it is part of the draft instead. What was
   * passing as it was captured (`passingBefore`) or is now stays shown as it was.
   * Names left out as their clusters came out different are said as that. What
   * only follows a gene the page read for more cells (an owner's `followed`)
   * is no change, and makes no step.
   */
  function healOutsideChange(history, everything, passingBefore) {
    const passing = new Set([...passingBefore, ...passingDomains(Object.keys(everything))]);
    const captured = Object.fromEntries(Object.entries(everything).filter(([id]) => !passing.has(id)));
    const offIds = new Set(off());
    const leftOut = leftOutSince;
    leftOutSince = [];
    const other = orderedDomains(Object.keys(captured).filter(id => !offIds.has(id) && shown[id] !== captured[id]));
    const followed = other.filter(id => isHead(id, shown[id]) && domains.owner(id).followed?.(pool.shape(shown[id]), pool.shape(captured[id])) === true);
    for (const id of followed) settledAs.set(headValues[id], captured[id]);
    const drifted = other.filter(id => !followed.includes(id));
    if (drifted.length === 0) {
      shown = { ...shown, ...captured };
      return;
    }
    shown = { ...shown, ...captured };
    if (history.paused !== null) {
      notePaused(history);
      return;
    }
    const at = now();
    const known = drifted.every(id => leftOut.some(part => part.domain === id));
    appendRecord(history, {
      kind: 'outside', type: OUTSIDE_CHANGE_TYPE, params: { domains: drifted }, by: { ...OUTSIDE_BY }, at,
      label: known ? leftOutLabel(leftOut) : 'Changed outside the history', touches: drifted,
      before: Object.fromEntries(drifted.map(id => [id, headValues[id]])),
      after: Object.fromEntries(drifted.map(id => [id, captured[id]])),
    }, {});
    if (!known) console.warn(`[history] ${drifted.join(', ')} changed outside an action; kept as its own step`);
  }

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
   * changed: each touched per-view domain (`PER_VIEW_DOMAINS`), and what the
   * views' own value holds of each (its embedding, whether it shows its
   * categories' names and centers), compared view by view. A step that keeps or removes views (the count changes) and a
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
      if (id !== 'views' && !PER_VIEW_DOMAINS.includes(id)) continue;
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

  /**
   * The step an action makes from what it changed, or null: nothing changed
   * but domains switched off (they never make a step), or nothing at all. A
   * domain switched off is still captured: where it differs from the head it
   * is kept in the step. `unrecorded` hears why no step was recorded (the
   * dispatch's `unrecorded`, what an agent is told: `agent/bridge/mcp-content.js` `UNRECORDED_NOTES`).
   */
  async function recordAction(history, { definition, params, kept, meta, after, outcome, reads, startedAt, observed = false, unrecorded = /** @type {(why: 'paused'|'unchanged'|'off'|'retracted') => void} */ (() => {}) }) {
    const offIds = new Set(off());
    shown = { ...shown, ...after };
    const by = byOfMeta(meta, person());
    if (history.paused !== null) {
      notePaused(history, by);
      unrecorded('paused');
      return null;
    }
    const changed = orderedDomains(Object.keys(after).filter(id => !isHead(id, after[id])));
    if (!changed.some(id => !offIds.has(id))) {
      // An observed change that finds nothing new but would merge into the step just recorded, which shows
      // what it says: that step takes its parameters (a record read late held its value already), so a
      // step never shows one value and names another.
      const head = stepOf(history, history.headId);
      const key = coalesceKeyOf(definition, params);
      if (observed && key !== null && coalesceStep === head.id && head.coalesceKey === key && head.kind === 'action'
        && sameBy(head.by, byOfMeta(meta, person())) && holdsShown(head, definition.touches)) {
        const at = now();
        const [found, left] = [{ ...headValues, ...head.before }, { ...headValues, ...head.after }];
        head.params = completed(definition, kept, found, left);
        head.code = codeOf(definition, completed(definition, params, found, left), outcome);
        Object.assign(head, stepTexts(definition, params, outcome, meta, head.touches, head.before, head.after));
        head.outcome = summarizeOutcome(outcome) ?? head.outcome;
        head.until = at;
        head.merged += 1;
        notify('step', { history: history.id, step: head.id, steps: [head.id], branch: head.branch });
        return head;
      }
      unrecorded(changed.length === 0 ? 'unchanged' : 'off');
      return null;
    }
    let offNow = {};
    if (offIds.size > 0) offNow = await captureShown([...offIds]);
    const touches = orderedDomains([...new Set([
      ...changed, ...Object.keys(offNow).filter(id => !isHead(id, offNow[id])),
    ])]);
    const values = { ...after, ...offNow };
    const at = now();
    const before = Object.fromEntries(touches.map(id => [id, headValues[id]]));
    const afterValues = Object.fromEntries(touches.map(id => [id, values[id]]));
    const head = stepOf(history, history.headId);
    const branch = branchOf(history, history.activeBranch);
    const coalesceKey = coalesceKeyOf(definition, params);
    const merges = coalesceKey !== null && coalesceStep === head.id && head.coalesceKey === coalesceKey && head.children.length === 0
      && sameBy(head.by, by) && head.notes.length === 0 && head.bookmark === null && head.branch === branch.id
      && branch.tip === head.id && !branch.locked && pending === null && head.kind === 'action';
    // The step a change merges into found what its first change did.
    const found = merges ? { ...headValues, ...head.before } : headValues;
    const fields = {
      kind: 'action', type: definition.type, params: completed(definition, kept, found, values), v: definition.version,
      code: codeOf(definition, completed(definition, params, found, values), outcome),
      ...stepTexts(definition, params, outcome, meta, touches, headValues, values),
      by, at, until: at, ms: Math.max(0, at - startedAt), touches, before, after: afterValues,
      reads, outcome: summarizeOutcome(outcome), coalesceKey,
      replayOf: meta.replayOf ?? null,
    };
    fields.readAt = readAtOf(history, { ...fields, parent: head.id });
    if (merges) {
      const merged = amendHead(history, head, fields);
      // Brought back where the step it merged into began: that step is taken out.
      if (merged === null) unrecorded('retracted');
      return merged;
    }
    return appendRecord(history, fields, meta);
  }

  /** Merge a change into the head step (a slider drag, one camera gesture): it keeps its start and counts the change. */
  function amendHead(history, head, fields) {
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
    if (history === active) headValues = { ...headValues, ...fields.after };
    // The gesture ended where it began (a slider dragged and brought back): no step.
    if (head.touches.length === 0) return retractHead(history, head, owned, replaced);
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
    const turn = head.by.turn === null ? null : history.turns.get(head.by.turn);
    if (turn) turn.endedAt = head.until;
    notify('step', { history: history.id, step: head.id, steps: [head.id], branch: head.branch });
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
  function retractHead(history, head, owned, replaced) {
    const parent = head.parent;
    takeOut(history, beginEdit(history, { op: 'step.retract', by: head.by, at: head.until, label: head.label }), [head.id]);
    if (history === active) coalesceStep = null;
    if (owned !== null) {
      dropOwned(owned, [...replaced, ...owned], new Set([...Object.values(shown), ...Object.values(headValues)]));
      gesture = { step: null, owned: new Set() };
    }
    notify('edited', { history: history.id, op: 'step.retract', journal: null, label: head.label, steps: [parent], removed: [head.id] });
    return null;
  }

  /** The step at which `step`, about to land after its `parent`, read what its result was prepared from (`Step.readAt`); null for an action that prepares nothing. */
  const readAtOf = (history, step) => (catalog.get(step.type).prepares ? stepRead(history, step, parts) : null);

  /** Write a re-applied action into the step it re-applies (a deleted step's dependants). */
  function rewrite(history, stepId, { definition, params, kept, before, after, outcome, reads, startedAt }) {
    const step = stepOf(history, stepId);
    const touches = orderedDomains(Object.keys(after).filter(id => after[id] !== before[id]));
    step.touches = touches;
    step.before = Object.fromEntries(touches.map(id => [id, before[id]]));
    step.after = Object.fromEntries(touches.map(id => [id, after[id]]));
    step.reads = reads;
    Object.assign(step, stepTexts(definition, params, outcome, null, touches, before, after));
    step.params = kept;
    step.v = definition.version;
    step.code = codeOf(definition, params, outcome);
    step.outcome = summarizeOutcome(outcome);
    step.readAt = readAtOf(history, step);
    step.ms = Math.max(0, now() - startedAt);
    step.status = 'applied';
    step.reason = touches.length === 0 ? 'No longer changes anything' : null;
    shown = { ...shown, ...after };
    claim(hashesOfStep(step));
    return step;
  }

  /**
   * `params` with what a step of `definition` holds beside them, read from
   * the values it found and left (`completes`, `catalog.js`); `params`
   * themselves where it has nothing to say.
   *
   * @param {object} definition
   * @param {object} params
   * @param {Record<string, string>} found - domain → value hash
   * @param {Record<string, string>} left
   */
  function completed(definition, params, found, left) {
    const valueIn = hashes => domain => (hashes[domain] === undefined ? undefined : pool.shape(hashes[domain]));
    const more = definition.completes?.(params, valueIn(found), valueIn(left)) ?? null;
    return more === null ? params : { ...params, ...more };
  }

  /** The branch tip a kept view of a branch reads (`reads.history`), or null. */
  function branchTipRead(history, params) {
    if (typeof params?.branch !== 'string') return null;
    try {
      const branch = branchNamed(history, params.branch);
      return { history: history.id, branch: branch.id, tip: branch.tip };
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
   * the computed data, whatever inputs their actions declare. `held`: the
   * values of those domains as the step found them.
   */
  function withNamedArrays(reads, definition, params, before, held = shown) {
    for (const id of holdingNamed(arrayHoldingDomains().filter(each => !(each in reads)), definition, params, { reads, before }, held)) reads[id] = held[id];
    return reads;
  }

  /** Those of the domains `ids` whose value of `held` holds a stored array the step names (`withNamedArrays`). */
  function holdingNamed(ids, definition, params, found, held) {
    const there = ids.filter(id => held[id] !== undefined);
    const named = there.length === 0 ? [] : arraysOfStep(definition, params, found, hash => pool.shape(hash));
    return named.length === 0 ? [] : there.filter(id => {
      const value = pool.shape(held[id]);
      return named.some(array => domains.owner(id).holds(value, array));
    });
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
      throw new ContractError('history-inputs-undeclared', `"${definition.type}" takes inputs it declares (${declared.join(', ')})`);
    }
    return declared.filter(input => taken.includes(input));
  }

  /** The recorded domains an action arranges beside those it touches (`domainsArranged`); a step rewritten in place keeps the ones it had. */
  function arrangedBy({ definition, meta }) {
    if (meta.rewrite !== null) return [];
    const offIds = off();
    return domainsArranged(definition.touches).filter(id => !offIds.includes(id));
  }

  const recorder = Object.freeze({
    /**
     * Before the dataset's first history starts (while its starting view is
     * put back), an action is applied and not recorded: what it did is part
     * of the state the history starts from.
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
      let history;
      // Held from the sweep until it is shown: a value it takes may be new (a change made outside the history).
      const captured = {};
      let passing = [];
      workCaptures.add(captured);
      try {
        for (;;) {
          const count = observedCount;
          if (inTurn) await awaitWithSignal(observedRecorded(taken), signal);
          if (active === null || destroyed) return null;
          history = active;
          if (meta.rewrite === null) {
            const refusal = bindingRefusal(history, meta, personMovedSince);
            if (refusal !== null) throw refusal;
          }
          passing = passingDomains(touched);
          await capture(touched, captured);
          if (!observedSince(count, taken)) break;
        }
        if (meta.rewrite === null) healOutsideChange(history, captured, passing);
        else shown = { ...shown, ...captured };
      } finally {
        workCaptures.delete(captured);
      }
      // An action that prepared records the inputs its plan read and the time since (`reading`); one
      // planned before this history started, those inputs as they are now.
      const declared = reading === null ? readsTaken(definition, params, captured) : reading.inputs;
      const reads = reading?.reads ?? withNamedArrays(readsOf(declared, shown, declared.includes('history') ? branchTipRead(history, params) : null), definition, params, captured);
      // The values it captured stay readable until it is recorded or put back.
      const token = {
        history, definition, params, meta, before: captured, reads, startedAt: reading?.startedAt ?? now(), unhold: pool.hold(), meanwhile: new Set(),
        // Everything as it began, of one that prepared as its plan found it: what its step says beside its parameters
        // is read there (`completed`).
        found: { ...shown, ...captured, ...reading?.found },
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
      const named = reads === null ? [] : holdingNamed(arrayHoldingDomains(), definition, params, { reads, before: {} }, reads);
      const reading = {
        inputs: [...definition.reads],
        reads,
        // All it could have read, as it was: what its step says beside its parameters when it lands may name an array of it.
        found: reads,
        startedAt: now(),
        narrow(inputs) {
          if (!Array.isArray(inputs) || inputs.some(input => !definition.reads.includes(input))) {
            throw new ContractError('history-narrowed-undeclared', `"${definition.type}" narrows what it read to inputs it declares (${definition.reads.join(', ')})`);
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
     * Record the step the action made (resolves to it), with the parameters
     * its handler ended with (`params`), or none (null): then
     * `token.unrecorded` says why (`'unchanged'`, `'off'`, `'paused'`,
     * `'retracted'`, `'elsewhere'`; the dispatcher's `unrecorded`).
     */
    async after(token, outcome, params = token.params) {
      token.params = params;
      let kept;
      try {
        if (destroyed) return null;
        // The step names its parameters' arrays; the pool holds them.
        kept = await keptParams(params);
        paramsByWork.add(kept);
        token.kept = kept;
        const after = await capture([...withDerivedDomains(token.definition.touches), ...arrangedBy(token)], token.after);
        const whole = completed(token.definition, params, token.found, after);
        // An array what it says beside its parameters names is one it read, as it was when it began.
        if (whole !== params) withNamedArrays(token.reads, token.definition, whole, token.before, token.found);
        if (token.meta.rewrite !== null) {
          return rewrite(token.history, token.meta.rewrite, { ...token, params: whole, kept: completed(token.definition, kept, token.found, after), after, outcome });
        }
        if (token.history !== active) {
          shown = { ...shown, ...after };
          token.unrecorded = 'elsewhere';
          return null;
        }
        return await recordAction(token.history, { ...token, after, outcome, unrecorded: reason => { token.unrecorded = reason; } });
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
        // What it arranged beside goes back to what was shown: the person's own acts on it are in that already.
        const arranged = arrangedBy(token);
        const was = Object.fromEntries(arranged.map(id => [id, shown[id]]));
        await captureShown([...withDerivedDomains(token.definition.touches), ...arranged]);
        const back = Object.fromEntries(Object.entries({ ...token.before, ...was }).filter(([id]) => !token.meanwhile.has(id)));
        restoringDepth++;
        try {
          await putBack(back, null, { afterFailure: true });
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
      const history = active;
      if (after !== null) {
        const recorded = Promise.resolve(after).then(made => made !== false, () => true)
          .then(made => (made ? recordObservedNow(history, { definition, params, meta, outcome }) : null));
        const done = recorded.then(() => undefined, () => undefined).then(() => { pendingObserved.delete(done); });
        pendingObserved.set(done, touches);
        return recorded;
      }
      return recordObservedNow(history, { definition, params, meta, outcome });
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
  function recordObservedNow(history, { definition, params, meta, outcome }) {
    const touches = [...withDerivedDomains(definition.touches), ...arrangedBy({ definition, meta })];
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
        if (restoringDepth > 0 || active !== history || destroyed) return null;
        const startedAt = now();
        kept = await keptParams(params);
        paramsByWork.add(kept);
        const after = change.superseded ? await change.early : await capture(touches, lateValues);
        const before = readsOf(touches, shown, null);
        const reads = withNamedArrays(readsOf(readsTaken(definition, params, before), shown, null), definition, completed(definition, params, shown, after), before);
        return await recordAction(history, { definition, params, kept, meta, after, outcome, reads, startedAt, observed: true });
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
   * Run a structural edit of `history` and journal it. Afterwards the shown
   * state follows the head when the edit moved it or changed its values.
   * Returns `{entry, result}`.
   */
  async function journaled(history, { op, label, meta }, change) {
    requireExclusive('A journaled edit');
    const by = byOf(meta);
    const edit = beginEdit(history, { op, by, at: now(), label });
    let result;
    try {
      result = change(edit);
    } catch (error) {
      rollbackEdit(edit);
      throw error;
    }
    const entry = commitEdit(edit, { always: true });
    coalesceStep = null;
    if (history === active) {
      // Only an edit that moved the head or changed its values changes what is shown (a paused draft stays).
      const target = valuesAt(history, history.headId);
      const changed = DOMAIN_IDS.filter(id => target[id] !== headValues[id]);
      headValues = target;
      if (changed.length > 0) await restoreTo(withoutOff({ ...target, ...(pausedDraftAt(history, target) ?? {}) }));
    }
    if (entry !== null) notifyEdit(history, entry, edit);
    return { entry, result };
  }

  function notifyEdit(history, entry, edit) {
    const steps = [];
    const removed = [];
    for (const id of edit.kept.steps.keys()) (history.steps.has(id) ? steps : removed).push(id);
    // A group made, extended or removed changes its steps' group without keeping them.
    for (const id of membershipStepIds(history, entry)) if (!edit.kept.steps.has(id)) steps.push(id);

    notify('edited', { history: history.id, op: entry.op, journal: entry.id, label: entry.label, steps, removed });
  }

  // -------------------------------------------------------------------------
  // Values kept

  function prune() {
    const keep = new Set();
    for (const history of histories.values()) {
      if (history === active) {
        // The paused draft of the history in use is what is shown: held as shown is.
        const { paused } = history;
        history.paused = paused === null ? null : { ...paused, draft: null };
        referencedHashes(history, keep);
        history.paused = paused;
      } else {
        referencedHashes(history, keep);
      }
    }
    // What the dataset opened with: a new history can start from it, also once none here holds it any more.
    for (const hash of Object.values(opening ?? {})) keep.add(hash);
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
    for (const history of histories.values()) for (const step of everyStep(history)) named(step.params);
    for (const params of paramsByWork) named(params);
    pool.prune(keep, keepArrays);
    for (const key of [...canonicalHashes.keys()]) if (!pool.has(key.split('\u0000')[1])) canonicalHashes.delete(key);
  }

  // -------------------------------------------------------------------------
  // Histories

  function historyNamed(ref, { removed = false } = {}) {
    const candidates = removed ? [...histories.values()] : liveHistories();
    if (HISTORY_ID_PATTERNS.history.test(ref)) {
      const byId = histories.get(ref);
      if (byId !== undefined && (removed || byId.removed === null)) return byId;
    }
    const key = nameKey(ref);
    const named = candidates.filter(history => nameKey(history.name) === key);
    if (named.length > 0) return named.find(history => history.removed === null) ?? named[0];
    throw refuse(`${HISTORY_SENTENCES.noHistory({ ref, names: liveHistories().map(history => history.name) })} Those are the open dataset's: another dataset's are opened first (history_saved_open).`, 'no-such-history');
  }

  function historyOf(params, type, { removed = false } = {}) {
    requireStarted(type);
    return params?.history === undefined ? active : historyNamed(params.history, { removed });
  }

  function use(history) {
    // A history left keeps its paused draft on its record: its values are held by that record now.
    if (active !== null && active !== history && active.paused?.draft) claim(Object.values(active.paused.draft));
    // The draft of the history used again is what is shown again: a value only it holds goes once nothing shows it.
    if (active !== history && history.paused?.draft) {
      const draft = new Set(Object.values(history.paused.draft));
      const recorded = new Set();
      for (const each of histories.values()) {
        const { paused } = each;
        if (each === history) each.paused = { ...paused, draft: null };
        referencedHashes(each, recorded);
        each.paused = paused;
      }
      for (const hash of draft) if (!recorded.has(hash)) transient.add(hash);
    }
    active = history;
    usedOrder = [history.id, ...usedOrder.filter(id => id !== history.id)];
  }

  /** A new history on `rootValues`, in use from now on (inside an exclusive operation). */
  function beginHistory({ name, start, rootValues, by }) {
    const taken = liveHistories().map(history => history.name);
    const history = newHistory({
      id: newHistoryId(), name: name === null ? suffixedName(`History ${liveHistories().length + 1}`, 'new', taken) : name,
      dataset: { id: dataset.id ?? null, name: dataset.name ?? null, cellOrder: dataset.cellOrder ?? null },
      createdAt: now(), by, start, rootValues, recording: recordNewHistories(),
    });
    histories.set(history.id, history);
    claim(Object.values(rootValues));
    use(history);
    headValues = { ...rootValues };
    pending = null;
    coalesceStep = null;
    notify('history', { history: history.id });
    return history;
  }

  /** The values a history "from the dataset as opened" starts with: what this page opened it with, or, where it opened nothing, the first history's root. */
  function openedValues() {
    if (opening !== null) return { ...opening };
    const first = histories.values().next().value;
    return first === undefined ? null : { ...stepOf(first, first.rootId).after };
  }

  async function startHistory({ start = 'opened', name = null, meta = {} } = {}) {
    // The dataset's first history starts with the dataset's opening; any other is started by someone.
    // Its opening is no step of a turn (nothing undoes it, and the new history holds no turn yet):
    // an agent's or a notebook's turn that starts one is said by who, not by the turn.
    const by = active === null && histories.size === 0 ? createBy({ origin: 'startup' }) : { ...byOf(meta), turn: null };
    const checked = name === null ? null : checkedName('history', name);
    if (checked !== null && liveHistories().some(history => nameKey(history.name) === nameKey(checked))) {
      throw refuse(HISTORY_SENTENCES.nameTaken({ kind: 'history', name: checked }), 'history-name-taken');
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
    if (active === null && histories.size === 0) opening = { ...rootValues };
    const history = beginHistory({ name: checked, start: { kind, from: null, report: null, mapping: null }, rootValues, by });
    return history;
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

  /** What a replay says of one step (`ReplayEntry`). */
  function replayEntry(step, outcome, { step: made = null, reason = null, missing = null, note = null } = {}) {
    return { source: step.id, label: step.label, outcome, step: made, reason, missing, note };
  }

  /** A recorded step's parameters as its action takes them here (`replay.js` `mapParams`), or why it cannot be applied again. */
  function replayableParams(step, mapping) {
    if (!catalog.has(step.type)) return { reason: `"${step.type}" is not an action of this version of Cellucid; it was recorded with another version and cannot be replayed here.` };
    const definition = catalog.get(step.type);
    const reason = stepOfAnotherVersion(definition, step.v ?? 1);
    if (reason !== null) return { reason };
    return { params: mapParams(definition, step.params ?? {}, mapping) };
  }

  /** Keep a step that did not apply here, flagged with the reason (it changed nothing). */
  async function keepUnmatched(history, step, reason, replayOf) {
    const kept = appendRecord(history, {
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
  async function replayValues(history, step, values) {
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
    if (history.paused !== null) {
      notePaused(history);
      return { step: null };
    }
    const outside = step.kind === 'outside';
    return { step: appendRecord(history, {
      kind: step.kind, type: outside ? OUTSIDE_CHANGE_TYPE : null,
      params: outside ? { domains: touches } : null,
      by: outside ? { ...OUTSIDE_BY } : createBy({ origin: 'replay' }), at: now(), touches,
      before: Object.fromEntries(touches.map(id => [id, headValues[id]])), after,
      squashed: outside ? null : { ...structuredClone(step.squashed), carried: { notes: [], bookmarks: [] } },
      label: step.label,
    }, {}) };
  }

  /**
   * Apply `steps` (of one path, as recorded) again, by name, one after the
   * other in the order they were computed (`model.js` `asComputed`), at the
   * head of `history` (origin `replay`, while the person's actions wait at
   * the gate).
   * A squashed step or an outside change has its values put back on the
   * dataset it was recorded on (`replayValues`), and is flagged on another:
   * the same dataset is one of the same id that holds the same cells
   * (`cellsHere`, asked of the first step that depends on it).
   * A parameter naming a step names the step this replay made of it
   * (`made`, source → new, filled here), or the same step when the replay
   * is on the source's own path (`keptSteps`); one naming a stored array an
   * earlier step here made under another key names that key (`replay.js`
   * `mappingAfter`), and one that names a column or a category by its
   * recorded name the one the dataset calls otherwise since an earlier apply
   * (`renamedHere`, `mappingOverRenames`). A step that requires an action its source did not
   * (the file there stored what this one lacks) has it applied first, a step
   * of its own that replays none (`dispatcher.js`, required actions). Where
   * the cells are not those it was recorded on, a step naming cells by their
   * positions is flagged (`replay.js` `otherCellsReason`), a step naming one
   * (a root) is applied without it, one naming it by its obs name keeps it
   * where an open cell has that name (`cellsNamed`) and is applied without it
   * otherwise, and its entry's note says so (`replay.js`
   * `withoutCellsElsewhere`). An analysis's run is flagged where a step that
   * set what it runs on did not apply here (`replay.js` `unsetFor`).
   * Returns the report (`ReplayEntry[]`): `report`, with an entry put in as
   * each step ends.
   */
  async function replaySteps(history, steps, { source, mapping = null, signal = null, onStep = null, made = new Map(), keptSteps = /** @type {(id: string) => boolean} */ (() => false), values = null, failures = null, foreign = null, report = /** @type {object[]} */ ([]) }) {
    requireExclusive('A replay');
    // The names in use: the mapping given, over the names the dataset holds of earlier applies; then, from each step,
    // the arrays it made under other keys and what it called something else.
    let names = mapping;
    /** @type {Promise<import('../session/same-cells.js').CellsAnswer>|null} */
    let cellsAsked = source?.own === true ? Promise.resolve(SAME_CELLS) : null;
    /**
     * Whether the cells here are those the steps were recorded on: a branch applied here and a verify are of these cells
     * (`source.own`). Asked once a step depends on it, since its answer may have to be read, and again where that failed.
     */
    const cellsKnown = () => {
      if (cellsAsked === null) {
        cellsAsked = cellsHere === null || source?.savedOn == null ? Promise.resolve(CELLS_UNSAID) : cellsHere(source.savedOn, { signal });
        cellsAsked.catch(() => { cellsAsked = null; });
      }
      return cellsAsked;
    };
    /** Whether a step's recorded values are this dataset's: one with as many genes and the same cells, however it was opened. */
    const sameDataset = async () => source?.own === true
      || (source?.savedOn != null && genesHere(source.savedOn) && (await cellsKnown()).same);
    const datasets = { there: source?.dataset?.name ?? null, here: dataset.name ?? null };
    const inOrder = asComputed(steps);
    const say = (step, outcome, step2 = null, reason = null, missing = null, note = null) => {
      const entry = replayEntry(step, outcome, { step: step2, reason, missing, note });
      if (step2 !== null && outcome === 'applied') made.set(step.id, step2);
      report.push(entry);
      try { onStep?.(entry, report.length - 1, steps.length); } catch (error) { console.error('[history] replay listener failed', error); }
    };
    if (source !== null && source.own !== true && renamedHere !== null && steps.length > 0) {
      try {
        const here = await renamedHere({ signal });
        if (here !== null) names = mappingOverRenames(mapping, steps, here, { history: source.history, definitionOf: type => (catalog.has(type) ? catalog.get(type) : null) });
      } catch (error) {
        if (!destroyed && !signal?.aborted) throw error;
      }
    }
    /** What the step before did here (`mappingAfter`'s `result`). */
    let result = null;
    /** What of the analyses the steps before did not put in place here. @type {ReadonlyArray<import('./replay.js').Unset>} */
    let unset = [];
    const found = domain => (headValues[domain] === undefined ? undefined : pool.shape(headValues[domain]));
    for (const [index, step] of inOrder.entries()) {
      if (index > 0) {
        names = mappingAfter(names, inOrder[index - 1], result);
        unset = unsetAfter(unset, inOrder[index - 1], ['applied', 'unchanged'].includes(report.at(-1).outcome));
      }
      result = null;
      const replayOf = source === null ? null : { history: source.history, step: step.id, dataset: { ...source.dataset } };
      if (signal?.aborted || destroyed) { say(step, 'stopped'); continue; }
      if (!isReplayable(step)) {
        let own = false;
        try {
          own = (step.kind === 'squashed' || step.kind === 'outside') && await sameDataset();
        } catch (error) {
          if (destroyed || signal?.aborted) { say(step, 'stopped'); continue; }
          const reason = error?.message || String(error);
          failures?.push({ step, error });
          if (step.kind === 'squashed') say(step, 'unmatched', (await keepUnmatched(history, step, reason, replayOf)).id, reason);
          else say(step, 'skipped', null, reason);
          continue;
        }
        if (own) {
          const put = await replayValues(history, step, values);
          if (put.reason === undefined) say(step, put.step === null ? 'unchanged' : 'applied', put.step?.id ?? null);
          else if (step.kind === 'squashed') say(step, 'unmatched', (await keepUnmatched(history, step, put.reason, replayOf)).id, put.reason);
          else say(step, 'skipped', null, put.reason);
        } else if (step.kind === 'squashed') {
          const reason = `Changes made as one step (${step.label}): values only, not replayable on another dataset.`;
          say(step, 'unmatched', (await keepUnmatched(history, step, reason, replayOf)).id, reason);
        } else {
          say(step, 'skipped', null, 'A change made outside the recorded steps names no action to apply again on another dataset.');
        }
        continue;
      }
      if (step.status === 'unapplicable') {
        const reason = `It did not apply where it was recorded either: ${step.reason ?? 'no reason was kept'}`;
        say(step, 'unmatched', (await keepUnmatched(history, step, reason, replayOf)).id, reason);
        continue;
      }
      // Recorded with an action this catalogue cannot replay as recorded (the file's stamps say it): shown, kept flagged.
      const recorded = foreign?.(step) ?? (source === null ? null : foreignOf(source.history, step.id));
      if (recorded !== null) {
        say(step, 'unmatched', (await keepUnmatched(history, step, recorded, replayOf)).id, recorded);
        continue;
      }
      // A step of this history names its parameters' arrays (the pool holds them): an action takes them whole.
      // One whose arrays storage no longer gives back is kept, flagged, as any step that does not apply.
      let whole;
      try {
        whole = await withParams(step);
      } catch (error) {
        if (!(error instanceof HistoryValueUnreadable)) throw error;
        say(step, 'unmatched', (await keepUnmatched(history, step, error.message, replayOf)).id, error.message);
        continue;
      }
      const prepared = replayableParams(whole, names);
      if (prepared.reason !== undefined) {
        say(step, 'unmatched', (await keepUnmatched(history, step, prepared.reason, replayOf)).id, prepared.reason);
        continue;
      }
      const unmet = unsetFor(unset, step, found);
      if (unmet !== null) {
        say(step, 'unmatched', (await keepUnmatched(history, step, unmet, replayOf)).id, unmet);
        continue;
      }
      const definition = catalog.get(step.type);
      // Cells named by their positions (a pushed column, a selection) are those of the cells the step was recorded on:
      // where these are not known to be the same, a position is another cell. One cell named so beside its category (a
      // root) is another cell too, and one named by a name no open cell here has is none: that step applies without it.
      // A read this asks for that fails is the step's answer here.
      let cells = SAME_CELLS;
      let elsewhere = { params: prepared.params, cleared: /** @type {Array<{path: string, by: 'position'|'name'}>} */ ([]) };
      try {
        if (namesCells(definition) || namesOneCell(definition, prepared.params)) cells = await cellsKnown();
        if (!cells.same && !namesCells(definition)) elsewhere = await withoutCellsElsewhere(definition, prepared.params, { cellsNamed, signal });
      } catch (error) {
        if (destroyed || signal?.aborted) { say(step, 'stopped'); continue; }
        const reason = error?.message || String(error);
        failures?.push({ step, error });
        say(step, 'unmatched', (await keepUnmatched(history, step, reason, replayOf)).id, reason);
        continue;
      }
      if (!cells.same && namesCells(definition)) {
        const reason = otherCellsReason(cells, datasets);
        say(step, 'unmatched', (await keepUnmatched(history, step, reason, replayOf)).id, reason);
        continue;
      }
      // What it applies with here that was meant otherwise there: a cell left out, a cluster called by its number. Where
      // the cells cannot be read to compare, the dataset is not known to be the same: the step applies, with the note.
      const numbered = numberedCategoriesNote(definition, elsewhere.params, mapping);
      const sameNumbers = numbered === null || await sameDataset().catch(() => false);
      const note = [
        elsewhere.cleared.length === 0 ? null : cellsLeftOutNote(elsewhere.cleared, cells, datasets),
        sameNumbers ? null : numbered,
      ].filter(said => said !== null).join(' ') || null;
      const named = stepParamsIn(definition, elsewhere.params, made, id => keptSteps(id) && history.steps.has(id) && isOnPath(history, id, history.headId));
      if (named.missing !== undefined) {
        const reason = `The step it names (step ${idNumber(named.missing)}) was not applied again here.`;
        say(step, 'unmatched', (await keepUnmatched(history, step, reason, replayOf)).id, reason, null, note);
        continue;
      }
      const offIds = off();
      if (definition.touches.length > 0 && definition.touches.every(id => offIds.includes(id))) {
        say(step, 'unchanged', null, `Not recorded (${definition.touches.map(domainName).join(', ').toLowerCase()} recording is off).`, null, note);
        continue;
      }
      try {
        const { step: kept, outcome } = await dispatcher.dispatch(step.type, named.params, {
          // Heavy work a step finds is the replay's (`exclusive`'s `heavy`): its agent asked, its load's line naming it.
          origin: 'replay', internal: true, signal, replayOf, heavy: exclusiveHeavy,
        });
        result = { outcome };
        say(step, kept === null ? 'unchanged' : 'applied', kept?.id ?? null, null, null, note);
      } catch (error) {
        if (destroyed || signal?.aborted) { say(step, 'stopped', null, null, null, note); continue; }
        const reason = error?.message || String(error);
        const missing = error instanceof ActionRefused && error.missing !== null ? { ...error.missing } : null;
        if (error instanceof ActionRefused && missing === null) result = { refused: true };
        // A refusal is the step's answer here; anything else (a field that could not be read) is what got in its way.
        if (!(error instanceof ActionRefused)) failures?.push({ step, error });
        say(step, 'unmatched', (await keepUnmatched(history, step, reason, replayOf)).id, reason, missing, note);
      }
    }
    return report;
  }

  /**
   * Replay recorded steps in a new history on the state shown, linked to
   * where they come from (`start.kind 'replay'`, its report and mapping
   * kept). The history in use before keeps its steps.
   *
   * @param {{steps: object[], from: object, name: string, mapping?: object|null, savedOn?: object|null}} plan - `from`: a
   *   `Link`; `savedOn`: the header of the session or saved state the steps are of (`cellsHere`)
   */
  async function replayIntoNewHistory({ steps, from, name, mapping = null, values = null, stamps = null, savedOn = null }, { signal = null, onStep = null, meta = {} } = {}) {
    requireActive();
    throwIfAborted(signal);
    // A plan read from a file says what wrote it: the steps it recorded with an action this catalogue cannot replay.
    const foreign = stamps === null ? null : await foreignActions(stamps, catalog);
    const by = createBy({ origin: 'replay' });
    settleBeforeMove(active, byOf(meta));
    const rootValues = await captureShown(DOMAIN_IDS);
    const taken = liveHistories().map(history => history.name);
    const history = beginHistory({
      name: suffixedName(name, 'replay', taken),
      start: { kind: 'replay', from: structuredClone(from), report: [], mapping: mapping === null ? null : structuredClone(mapping) },
      rootValues, by,
    });
    // A replay records whatever the history's recording switch said; it never runs paused.
    history.paused = null;
    const report = [];
    try {
      await replaySteps(history, steps, {
        source: { history: from.history.id, dataset: from.dataset, savedOn }, mapping, signal, onStep, values, foreign, report,
      });
    } finally {
      // A replay that broke off has made the steps before: its history says which, and that the rest were not applied.
      for (const step of steps.slice(report.length)) report.push(replayEntry(step, 'stopped'));
      history.start.report = report;
      if (!destroyed) notify('replayed', { history: history.id, report });
    }
    return { history: history.id, report };
  }

  /**
   * Apply `steps` (of this history) again as a new branch from `fromStep`
   * named `name` (Branch without a step, Apply a branch here, a restore as
   * new). `made` gathers source → new step ids (a restore hangs a sub-branch
   * on its restored parent with it).
   */
  async function replayAsBranch(history, fromStep, steps, name, { signal = null, meta = {}, made = new Map() } = {}) {
    settleBeforeMove(history, byOf(meta));
    if (history.headId !== fromStep) await show(history, fromStep);
    const before = history.nextBranch;
    pending = { name, from: fromStep };
    const report = await replaySteps(history, steps, {
      source: { history: history.id, dataset: { id: dataset.id ?? null, name: dataset.name ?? null }, own: true }, signal, made,
      // A step named before the steps applied again is on the path shown: it stays the one named.
      keptSteps: () => true,
    });
    pending = null;
    const branch = [...history.branches.values()].find(each => idNumber(each.id) >= before && each.base === fromStep) ?? null;
    if (!destroyed) notify('replayed', { history: history.id, report });
    return { branch: branch === null ? null : { id: branch.id, name: branch.name }, head: history.headId, report };
  }

  // -------------------------------------------------------------------------
  // Load and import

  /**
   * Keep, for each history a file added, the steps it recorded with an action
   * this catalogue cannot replay as recorded (`foreignSteps`), its own and
   * those its Recently deleted holds (a restore applies them again). Returns
   * how many there are of each sentence said of them, in the order first met.
   *
   * @param {object[]} added - the live histories the file added
   * @param {{app: {version: string}, actions: object[]|null}|null} stamps - what wrote the file
   * @returns {Promise<Array<{reason: string, steps: number}>>}
   */
  async function markForeign(added, stamps) {
    if (stamps === null) return [];
    const foreign = await foreignActions(stamps, catalog);
    const counts = new Map();
    for (const history of added) {
      const marked = new Map();
      const journaled = history.journal.flatMap(entry => (entry.purged ? [] : [...entry.before.steps, ...entry.after.steps]));
      for (const step of [...history.steps.values(), ...journaled]) {
        const reason = foreign(step);
        if (reason === null || marked.has(step.id)) continue;
        marked.set(step.id, reason);
        if (history.steps.has(step.id)) counts.set(reason, (counts.get(reason) ?? 0) + 1);
      }
      if (marked.size > 0) foreignSteps.set(history.id, marked);
    }
    return [...counts].map(([reason, steps]) => ({ reason, steps }));
  }

  /** The values of `stepId` in a saved history record (steps by id), read from its root. */
  function valuesAtRecord(record, stepId) {
    const byId = new Map(record.steps.map(step => [step.id, step]));
    const path = [];
    for (let step = byId.get(stepId); step !== undefined; step = step.parent === null ? undefined : byId.get(step.parent)) path.push(step);
    const values = {};
    for (const step of path.reverse()) Object.assign(values, step.after);
    return values;
  }

  /**
   * Read a saved history: show its active history's head, read the rest, and
   * put its histories in place live (`place`: the caller's, in place of the
   * ones there or beside them; it answers what puts back the ones there
   * were), with what it could not restore (`unrestored`).
   *
   * **Its order.** The head is put back as soon as its values are read; the
   * rest of the file is read once the head is back, or as soon as the head
   * finds heavy work (a computed result made again from its recipe, the
   * cells' totals; asked through the load's `heavy`, so a load with none
   * reads it once the head is back), whichever comes first. Once the rest is read and the
   * whole file checked, its histories are put in place and the one it
   * shows is in use (`loading` true, a `loading` event; `received`, the
   * caller's, first shows what the file brought beside the history: the
   * pictures of its conversations' figures), and only then does that heavy
   * work start: the histories and their conversations are shown while the
   * page computes what their head needs. Nothing is shown that the checks
   * would then refuse; a failure after it (Cancel, the dataset replaced)
   * puts back the histories there were (a `loading` event, `shown` false).
   *
   * It is restored part by part: each domain of the head (`putBack`'s
   * `failed`) and each history on its own. A domain whose value this
   * version cannot put back keeps what is shown; a history whose records
   * this version cannot read (`HistoryModelError`: written by another
   * version of the history model) is left out, `{part: 'history',
   * history: {id, name}, active, error}`; when it is the one shown its head
   * is put back all the same, and the caller keeps that as a new history
   * once it is (`activeId` null, `orphan` its record, for its name and
   * conversations; nothing is shown before).
   * A state domain this version does not have (a history another version
   * wrote: `knownDomainsOnly`) is left out of every step, `{part:
   * 'unknown-domain', domain}`, and the rest restored.
   * A history whose structure is broken (a hash it does not hold, a
   * conversation of a history it does not have), a cancellation or the
   * dataset replaced is refused whole, and what was shown comes back.
   *
   * @param {object} saved
   * @param {{values?: Map<string, unknown>, rest?: (() => Promise<object>)|null, signal?: AbortSignal|null,
   *   place: (read: {live: object[]}) => (() => void), received?: (() => void)|null}} options
   */
  async function readSaved(saved, { values = new Map(), rest = null, signal = null, place, received = null }) {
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
      const { history, unknown } = knownDomainsOnly(record);
      for (const id of unknown) unknownDomains.add(id);
      return history;
    };
    const records = saved.histories.map(record => knownOnly({ ...record, steps: record.steps.map(step => ({ ...step })), journal: [...record.journal] }));
    const activeRecord = records.find(record => record.id === saved.activeHistory);
    if (activeRecord === undefined) throw Object.assign(new RangeError('A saved file names an active history it does not hold'), { code: 'history-active-missing' });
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
    if (Object.values(shownTarget).some(hash => !pool.has(hash))) throw Object.assign(new RangeError('A saved history does not hold the values of the step it shows'), { code: 'history-step-values-missing' });
    const unrestored = [];
    /** What the head names of clusters that came out different here. @type {import('../state/domains/left-out.js').LeftOut[]} */
    const leftOut = [];
    /** The histories this version cannot read: named after the parts of the head (the rest may be read while it is put back). */
    const unreadable = [];
    /** The rest of the file and the whole history, read and checked (`bring`'s first part). */
    async function readRest() {
      if (rest !== null) {
        const more = await rest();
        throwIfAborted(signal);
        for (const [hash, value] of more.values ?? []) pool.adopt(hash, value);
        // Values a saved state of this browser gives as shapes: their arrays stay in its store, held for the pool.
        if ((more.shapes?.size ?? 0) > 0) await pool.adoptStored(more.shapes);
        throwIfAborted(signal);
        for (const { history, conversation, transcript } of more.chats ?? []) {
          const record = records.find(each => each.id === history);
          if (record === undefined) throw Object.assign(new RangeError(`A saved conversation names a history the file does not hold ("${history}")`), { code: 'history-conversation-owner-missing' });
          record.chats = [...record.chats.filter(([id]) => id !== conversation), [conversation, transcript]];
        }
        for (const { history, journal } of more.journals ?? []) {
          const record = records.find(each => each.id === history);
          if (record === undefined) throw Object.assign(new RangeError(`A saved journal names a history the file does not hold ("${history}")`), { code: 'history-journal-owner-missing' });
          record.journal = knownOnly({ ...record, journal }).journal;
        }
        for (const { history, step, params, outcome } of more.params ?? []) {
          const record = records.find(each => each.id === history);
          const held = record?.steps.find(each => each.id === step);
          if (held === undefined) throw Object.assign(new RangeError(`Saved parameters name a step the file does not hold ("${history}" "${step}")`), { code: 'history-parameters-step-missing' });
          held.params = params;
          held.outcome = outcome;
        }
      }
      await keepStepParams(records);
      throwIfAborted(signal);
      // Each history is read on its own: one whose records this version cannot read is one part not restored.
      const readable = records.filter(record => {
        try {
          validateHistory(record);
          return true;
        } catch (error) {
          if (!(error instanceof HistoryModelError)) throw error;
          unreadable.push({
            part: 'history', history: { id: record.id, name: record.name }, active: record.id === saved.activeHistory, error,
          });
          return false;
        }
      });
      const orphan = readable.includes(activeRecord) ? null : activeRecord;
      if (orphan === null) {
        validateHistories({ dataset: saved.dataset, activeHistory: saved.activeHistory, histories: readable });
      } else {
        // The one shown is left out: the others are checked together, one not removed standing for the active one.
        const standIn = readable.find(record => record.removed === null);
        if (standIn !== undefined) validateHistories({ dataset: saved.dataset, activeHistory: standIn.id, histories: readable });
      }
      const live = readable.map(liveHistory);
      for (const history of live) {
        const hashes = referencedHashes(history);
        for (const hash of Object.values(history.paused?.draft ?? {})) hashes.add(hash);
        for (const hash of hashes) {
          if (!pool.has(hash)) throw Object.assign(new RangeError(`A saved history does not hold the value ${hash.slice(0, 12)} its steps refer to`), { code: 'history-value-missing' });
        }
      }
      return { live, activeId: orphan === null ? saved.activeHistory : null, orphan };
    }
    /** What the load asks of heavy work (its exclusive operation's `heavy`), as it is now. */
    const loadHeavy = exclusiveHeavy;
    // What stops the head's restore when the rest of the file is refused while heavy work of the head waits for it.
    const stop = new AbortController();
    const restoring = signal === null ? stop.signal : AbortSignal.any([signal, stop.signal]);
    /** Set once the load failed: what a read of the rest still under way gives is then put nowhere. */
    let abandoned = false;
    /** @type {(() => void)|null} Puts back the histories there were, once the file's are in place (`place`'s answer, with the one in use). */
    let unplace = null;
    let reading = null;
    /**
     * Read and check the rest, once; then put the histories in place and,
     * when the one the file shows is readable, use it and say so with what
     * the file brought (`received`, then `loading`), its head still being
     * put back or back already.
     */
    const bring = () => (reading ??= (async () => {
      const read = await readRest();
      if (abandoned) throw Object.assign(new Error('The load ended before the rest of its file was read.'), { code: 'history-load-ended' });
      if (read.orphan === null) {
        const before = { active, headValues, usedOrder, pending, coalesceStep };
        const unplaceHistories = place(read);
        unplace = () => {
          unplaceHistories();
          ({ active, headValues, usedOrder, pending, coalesceStep } = before);
          loading = false;
          notify('loading', { history: active?.id ?? null, shown: false });
        };
        const history = histories.get(read.activeId);
        use(history);
        headValues = target;
        pending = null;
        coalesceStep = null;
        received?.();
        loading = true;
        notify('loading', { history: history.id, shown: true });
      }
      return read;
    })());
    try {
      await restoreTo(shownTarget, {
        signal: restoring,
        failed: unrestored,
        leftOut,
        // Heavy work the head finds starts once the histories and what the file brought are shown (`bring`). A
        // load that asks nothing of heavy work (null: none of the page's own) leaves its owners' null as it is.
        heavy: loadHeavy === null ? null : async estimate => {
          try {
            await bring();
          } catch (error) {
            stop.abort(error);
            throw error;
          }
          await loadHeavy(estimate);
        },
      });
      const read = await bring();
      // A history shown that this version cannot read: the others are put in place now, and the caller keeps
      // what is shown as a new history, with its conversations.
      if (read.orphan !== null) {
        place(read);
        received?.();
      }
      // The state domains this version does not have are named first: their changes are left out of every step.
      unrestored.unshift(...[...unknownDomains].sort().map(domain => ({ part: 'unknown-domain', domain })));
      unrestored.push(...unreadable);
      return { ...read, target, unrestored, leftOut };
    } catch (error) {
      // The rest refused while heavy work waited: its refusal is what ended the load, not the restore it stopped.
      // Read before the wait below, which ends a read of the rest the load's own end (Cancel) abandoned.
      const cause = stop.signal.aborted ? stop.signal.reason : error;
      abandoned = true;
      // A read of the rest under way ends first: what it gives is put nowhere, and the pool is pruned after it.
      await reading?.catch(() => {});
      try { await restoreTo(previous); } catch (rollbackError) { if (cause && typeof cause === 'object') cause.rollbackError ??= rollbackError; }
      unplace?.();
      throw cause;
    }
  }

  /**
   * Show what a load read once its head is put back (`readSaved`, inside its
   * exclusive operation): its active history at its head (in use already,
   * `readSaved`'s `bring`), else, when the history shown could not be read
   * (`orphan`), what it showed kept as a new history of that name with its
   * conversations. A part of the head that could not be put back keeps
   * what is shown, and the history records that as its own step from the
   * saved head to what is shown, naming the parts (`unrestoredLabel`): the
   * head and what is shown agree, and undoing it would try the saved value
   * again. So is what the head names of clusters that came out different here
   * (`leftOut`). Returns the history shown.
   */
  function showLoaded({ activeId, orphan, target, unrestored, leftOut }) {
    pending = null;
    coalesceStep = null;
    if (activeId === null) {
      const taken = liveHistories().map(history => history.name);
      let name = null;
      try {
        name = suffixedName(checkedName('history', orphan.name), 'restored', taken);
      } catch {
        // A name this version does not take: the new history is named as any new one.
      }
      const history = beginHistory({
        name, start: { kind: 'shown', from: null, report: null, mapping: null }, rootValues: { ...shown }, by: createBy({ origin: 'session' }),
      });
      for (const pair of Array.isArray(orphan.chats) ? orphan.chats : []) {
        if (Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' && pair[0] !== '') history.chats.set(pair[0], pair[1]);
      }
      return history;
    }
    const history = histories.get(activeId);
    use(history);
    headValues = target;
    const offIds = new Set(off());
    const kept = unrestored.filter(part => part.part === 'domain').map(part => part.domain);
    const gaps = orderedDomains([...new Set([...kept, ...leftOut.map(part => part.domain)])]
      .filter(id => !offIds.has(id) && shown[id] !== undefined && !isHead(id, shown[id])));
    if (gaps.length === 0) return history;
    if (history.paused !== null) {
      notePaused(history);
      return history;
    }
    appendRecord(history, {
      kind: 'outside', type: OUTSIDE_CHANGE_TYPE, params: { domains: gaps }, by: { ...OUTSIDE_BY }, at: now(),
      label: kept.some(id => gaps.includes(id)) ? unrestoredLabel(gaps) : leftOutLabel(leftOut), touches: gaps,
      before: Object.fromEntries(gaps.map(id => [id, headValues[id]])),
      after: Object.fromEntries(gaps.map(id => [id, shown[id]])),
    }, {});
    return history;
  }

  /** Re-issue the file's history ids that a history here already uses, and every reference to them in the file. */
  function reissue(records) {
    // A new id is free of the histories here, of those of the file, and of those issued now.
    const remap = new Map();
    const taken = new Set([...histories.keys(), ...records.map(record => record.id)]);
    for (const record of records) {
      if (!histories.has(record.id)) continue;
      let id = newHistoryId();
      while (taken.has(id)) id = newHistoryId();
      taken.add(id);
      remap.set(record.id, id);
    }
    if (remap.size === 0) return { records, rest: more => more };
    const fix = id => remap.get(id) ?? id;
    const fixStep = step => ({
      ...step,
      replayOf: step.replayOf === null ? null : { ...step.replayOf, history: fix(step.replayOf.history) },
      reads: step.reads.history === undefined ? step.reads : { ...step.reads, history: { ...step.reads.history, history: fix(step.reads.history.history) } },
    });
    const fixPatch = patch => (patch === null ? null : { ...patch, steps: patch.steps.map(fixStep) });
    const fixJournal = journal => journal.map(entry => ({ ...entry, before: fixPatch(entry.before), after: fixPatch(entry.after) }));
    return {
      records: records.map(record => ({
        ...record,
        id: fix(record.id),
        start: record.start.from === null ? record.start
          : { ...record.start, from: { ...record.start.from, history: { ...record.start.from.history, id: fix(record.start.from.history.id) } } },
        steps: record.steps.map(fixStep),
        journal: fixJournal(record.journal),
      })),
      // What a file reads behind its head (conversations, Recently deleted, late parameters) names
      // its histories by the file's ids: re-issued the same way.
      rest: more => ({
        ...more,
        chats: (more.chats ?? []).map(chat => ({ ...chat, history: fix(chat.history) })),
        journals: (more.journals ?? []).map(({ history, journal }) => ({ history: fix(history), journal: fixJournal(journal) })),
        params: (more.params ?? []).map(entry => ({ ...entry, history: fix(entry.history) })),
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
  function carryTurn(history, meta) {
    if (byOf(meta).origin === 'user') {
      personMoves++;
      return;
    }
    if (meta?.origin !== 'agent' || typeof meta.turn !== 'string') return;
    const turn = history.turns.get(meta.turn);
    if (turn !== undefined) {
      turn.branch = history.activeBranch;
      turnSeen.set(turn.id, personMoves);
    }
  }

  /** Whether the person moved since the turn's last step, its own move or its undo (`turns.js` `bindingRefusal`). */
  function personMovedSince(turnId) {
    return (turnSeen.get(turnId) ?? -1) < personMoves;
  }

  async function setRecordingNow(on, { history: ref = null, meta = {} } = {}) {
    requireExclusive('Pausing or resuming');
    const history = ref === null ? requireActive() : historyNamed(ref);
    const by = byOf(meta);
    let squashed = null;
    if (on && history.paused !== null) {
      // A history not in use keeps its draft on its record (a reload kept it): squashed against its own head.
      squashed = squashPaused(history, by)?.id ?? null;
      history.paused = null;
      if (history === active) pausedChoice = { next: null, remembered: null };
    } else if (!on && history.paused === null) {
      history.paused = { at: now(), by: [by], draft: null };
      if (history === active) coalesceStep = null;
    }
    notify('recording', { history: history.id, on: history.paused === null });
    return { recording: history.paused === null, since: history.paused?.at ?? null, squashed, head: history.headId };
  }

  async function undoNow(meta = {}, { signal = null } = {}) {
    requireExclusive('Undo');
    const history = requireActive();
    settleBeforeMove(history, byOf(meta));
    const target = undoTarget(history);
    if (target === null) {
      if (Object.keys(pausedDraft(history) ?? {}).length > 0) await show(history, history.headId, { signal });
      return false;
    }
    await show(history, target, { signal });
    carryTurn(history, meta);
    return true;
  }

  async function redoNow(meta = {}, { signal = null } = {}) {
    requireExclusive('Redo');
    const history = requireActive();
    settleBeforeMove(history, byOf(meta));
    const target = redoTarget(history);
    if (target === null) return false;
    await show(history, target, { signal });
    carryTurn(history, meta);
    return true;
  }

  async function jumpNow(stepId, meta = {}, { signal = null } = {}) {
    requireExclusive('A jump');
    const history = requireActive();
    stepNamed(history, stepId);
    settleBeforeMove(history, byOf(meta));
    await show(history, stepId, { signal });
    carryTurn(history, meta);
  }

  async function useHistoryNow(ref, meta = {}, { signal = null } = {}) {
    requireExclusive('Using a history');
    const history = historyNamed(ref);
    if (history === active) return;
    if (active !== null) settleBeforeMove(active, byOf(meta));
    const target = valuesAt(history, history.headId);
    await restoreTo(withoutOff({ ...target, ...(history.paused?.draft ?? {}) }), { signal });
    use(history);
    headValues = target;
    pending = null;
    coalesceStep = null;
    notify('history', { history: history.id });
  }

  async function undoTurnNow(turnId, { onlyOwn = false, meta = {}, signal = null } = {}) {
    requireExclusive('Undoing a turn');
    const history = requireActive();
    const plan = turnUndoPlan(history, turnId);
    if (plan.first === null) return { head: history.headId, removed: 0, other_branches: plan.otherBranches, journal: null, flagged: [] };
    if (!onlyOwn || plan.contiguous) {
      settleBeforeMove(history, byOf(meta));
      await show(history, stepOf(history, plan.first).parent, { signal });
      // Undoing a turn is no move away from it: it goes on from here.
      plan.turn.branch = history.activeBranch;
      turnSeen.set(plan.turn.id, personMoves);
      return { head: history.headId, removed: 0, other_branches: plan.otherBranches, journal: null, flagged: [] };
    }
    const steps = plan.own.map(id => stepOf(history, id));
    const result = await removeSteps(history, steps, {
      signal, meta, op: 'turn.undo', label: `Undid ${plan.turn.by.agent ?? 'the notebook'}'s turn "${plan.turn.label}" (${formatCountOf(steps.length, 'step')})`,
    });
    return { head: result.head, removed: steps.length, other_branches: plan.otherBranches, journal: result.journal, flagged: result.flagged };
  }

  // -------------------------------------------------------------------------
  // The history's own context: what its parts (`delete-restore.js`, `actions.js`) share with it

  /**
   * Remove `history` to Recently deleted (inside an exclusive operation): the
   * one way a history goes (`history.remove`, undoing a load). The
   * history shown moves to the one used last; the only live history cannot
   * go. Resolves to the `remove` journal entry.
   */
  async function removeHistory(history, by, action) {
    if (history.removed !== null) throw refuse(`${quoteName(history.name)} is in Recently deleted already.`, 'history-deleted-already', action);
    const others = liveHistories().filter(other => other !== history);
    if (others.length === 0) throw refuse(`${quoteName(history.name)} is the only history; start another first.`, 'history-only-one', action);
    if (history === active) {
      settleBeforeMove(history, by);
      const next = usedOrder.map(id => histories.get(id)).find(other => other !== undefined && other !== history && other.removed === null) ?? others[others.length - 1];
      const target = valuesAt(next, next.headId);
      await restoreTo(withoutOff({ ...target, ...(next.paused?.draft ?? {}) }));
      use(next);
      headValues = target;
      pending = null;
    }
    const edit = beginEdit(history, { op: 'remove', by, at: now(), label: `Removed the history "${history.name}"` });
    edit.field('removed');
    history.removed = { at: now(), by };
    const entry = commitEdit(edit);
    usedOrder = usedOrder.filter(id => id !== history.id);
    notify('history', { history: history.id });
    notify('edited', { history: history.id, op: 'remove', journal: entry.id, label: entry.label, steps: [], removed: [] });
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
    isHead,
    settled: hash => settledAs.get(hash) ?? hash,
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
    catalog, dataset, dispatcher, domains, now, openSaved, parts, person, pool, histories,
    appendRecord, beginHistory, byOf, carryTurn, exclusive, journaled, jumpNow, liveHistories, notify, removeHistory,
    canonicalIds, canonicalValue, foreignOf, notifyEdit, off, pausedDraftAt, prune, putBack, replayAsBranch, replaySteps, replayableParams, withParams,
    requireExclusive, requireStarted, restoreTo, sameCanonical, settleBeforeMove, show, startHistory,
    historyNamed, historyOf, use, useHistoryNow, withoutOff,
  };
  const deleteRestore = createDeleteRestore(h);
  const { dependantsOf, deleteStepNow, removeSteps } = deleteRestore;
  const { handlers: ownActions, estimators, staleness, describeBranchDelete } = createHistoryActions(h);

  // -------------------------------------------------------------------------
  // The API

  function requireStarted(type) {
    if (active === null) throw refuse(HISTORY_WAITS_FOR_DATASET, 'history-not-started', type);
    return active;
  }

  const api = {
    recorder,
    pool,
    dataset,
    catalog,
    /** Start a history: the dataset's first on what is shown, another from the dataset as opened or from what is shown. */
    startHistory(options = {}) {
      return exclusive(() => startHistory(options));
    },
    /**
     * Go on in a new history from what is shown; every other one goes to
     * Recently deleted, where it can be taken back. What the person does
     * once the saved state of these was removed (`autosave.js`): what is new
     * holds nothing of the steps before it. Paused stays paused.
     */
    startAgain({ signal = null } = {}) {
      return exclusive(async () => {
        const meta = { origin: 'user' };
        const paused = requireActive().paused !== null;
        const before = liveHistories();
        const made = await startHistory({ start: 'shown', meta });
        if (paused && made.paused === null) await setRecordingNow(false, { meta });
        for (const history of before) await removeHistory(history, byOf(meta), 'history.remove');
        return made;
      }, { signal });
    },
    /**
     * Put a saved state back without recording it: a dataset's starting view,
     * before the dataset's first history starts. `keepShown(values, shownOf)`,
     * when given, returns the values to put back once what is shown is known
     * (`shownOf(domainId)`): what the state leaves as it is. A state domain
     * this version does not have (a starting view another version wrote) is
     * left out and named, the rest put back. Resolves `{leftOut}`:
     * those domains' ids. `heavy`: what heavy work a restore finds goes to
     * (the load's progress line).
     */
    showValues(values, keepShown = null, { heavy = null } = {}) {
      return exclusive(async () => {
        if (active !== null) throw Object.assign(new Error('A state is put back without a step only before the first history starts'), { code: 'history-restore-after-start' });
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
          const passing = passingDomains(DOMAIN_IDS);
          healOutsideChange(active, await capture(DOMAIN_IDS, captured), passing);
        } finally {
          workCaptures.delete(captured);
        }
      });
    },
    /**
     * The live history in use (`tree.js`'s live record), or null. **Read-only**:
     * a view (the State panel, an agent's reads) reads it and never writes it;
     * every change goes through the history's actions, which journal it and keep
     * its indexes. Its records change in place as the history works, so a reader
     * that keeps something across awaits copies it (`historyRecord`).
     */
    get active() { return active; },
    /**
     * Whether a load under way (a session file, a saved state, Continue)
     * shows the histories it read while it still puts back the head of the one
     * in use, until it ends (`loading` and `loaded` events): what is shown
     * is on its way to that head.
     */
    get loading() { return loading; },
    /** The histories not removed, in the order they started. */
    histories: () => liveHistories(),
    /** Every history, those in Recently deleted included. */
    allHistories: () => [...histories.values()],
    /**
     * The recorded step a dispatch applies again (`meta`): the one it is put
     * in place of (`rewrite`), or the one a replay applies, where a history
     * here holds it (`replayOf`). `shapeOf(domain)`: the shape of a domain's
     * value as that step left it. Null for a new step, and for one recorded
     * elsewhere.
     *
     * @param {{rewrite: string|null, replayOf: {history: string, step: string}|null}} meta
     * @returns {{step: object, shapeOf: (domainId: string) => any}|null}
     */
    stepAgain({ rewrite, replayOf }) {
      const [history, id] = rewrite !== null ? [active, rewrite] : replayOf !== null ? [histories.get(replayOf.history), replayOf.step] : [null, ''];
      const step = history?.steps.get(id);
      return step === undefined ? null : { step, shapeOf: domainId => pool.shape(valuesAt(/** @type {any} */ (history), id)[domainId]) };
    },
    canUndo: () => active !== null && undoTarget(active) !== null,
    canRedo: () => active !== null && redoTarget(active) !== null,
    /**
     * The move's choice while paused with changes (the Keep / Discard card):
     * `remember` keeps it for the rest of the paused period ("Don't ask again
     * while paused"). A move made with none keeps the changes.
     * @param {'keep'|'discard'} choice
     */
    setPausedChoice(choice, { remember = false } = {}) {
      if (!PAUSED_CHOICES.includes(choice)) throw new ContractError('history-paused-choice', `A paused choice is one of ${PAUSED_CHOICES.join(', ')}`);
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
      return draft === null ? null : { history: active.id, values: draft, domains: Object.keys(draft), remembered: pausedChoice.remembered };
    },
    /** Squash what changed while paused into one step now (Save, Share, a load or a dataset switch first). Returns its id or null. */
    settlePaused(meta = {}) {
      return exclusive(async () => {
        if (active === null || active.paused === null) return null;
        return squashPaused(active, byOf(meta))?.id ?? null;
      });
    },
    /** Pause or resume the recording of `history` (the one in use by default). */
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
    /** Show the state after `stepId` (any step of the history in use, on any branch). */
    jump(stepId, meta = {}, { signal = null } = {}) {
      return exclusive(() => jumpNow(stepId, meta, { signal }), { signal });
    },
    /** Show another history and record into it. */
    useHistory(ref, meta = {}, { signal = null } = {}) {
      return exclusive(() => useHistoryNow(ref, meta, { signal }), { signal });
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
      const history = requireActive();
      const dependants = dependantsOf(history, stepNamed(history, stepId));
      const again = step => (step.kind === 'action' ? reapplyMs(step.type) : null) ?? step.ms ?? 0;
      return { reapply: dependants.map(step => step.id), ms: dependants.reduce((sum, step) => sum + again(step), 0) };
    },
    /** What deleting a branch would do (the dialog's dry run, from the delete's own rule). */
    branchDeletePlan(ref, { withSubBranches = false, history: historyRef = null } = {}) {
      const history = historyRef === null ? requireActive() : historyNamed(historyRef);
      return describeBranchDelete(history, planBranchDelete(history, branchNamed(history, ref), { withSubBranches }));
    },
    /**
     * Replay recorded steps in a new history (`{steps, from, name, mapping}`, `replay.js` `replayPlanOf`).
     * `heavy`: what heavy work its steps find goes to (a load's: named on its progress line); by
     * default the running action's (`exclusive`).
     */
    replay(plan, { signal = null, onStep = null, meta = {}, heavy = undefined } = {}) {
      if (!Array.isArray(plan?.steps)) throw new ContractError('history-replay-steps', 'A replay names the steps it applies');
      if (plan.from === null || typeof plan.from !== 'object' || typeof plan.from.history?.id !== 'string') {
        throw new ContractError('history-replay-source', 'A replay names the history its steps come from (a Link)');
      }
      return exclusive(() => replayIntoNewHistory(plan, { signal, onStep, meta }), heavy === undefined ? { signal } : { signal, heavy });
    },
    /**
     * What differs between two steps, domain by domain; the steps may be of two histories. `withheld`: said for an
     * agent while the dataset is set to names and summaries only, each owner's lines without a number the data
     * guard withholds (the expression values' median target).
     */
    async diff(a, b, { withheld = false } = {}) {
      const ta = typeof a === 'string' ? requireActive() : historyNamed(a.history ?? requireActive().id);
      const tb = typeof b === 'string' ? requireActive() : historyNamed(b.history ?? requireActive().id);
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
     * One domain's value at a step of the history in use (or of `history`),
     * whole: read back from storage when the pool keeps its arrays there.
     */
    valueAt(stepId, domainId, historyRef = null) {
      const history = historyRef === null ? requireActive() : historyNamed(historyRef);
      return pool.read(valuesAt(history, stepId)[domainId]);
    },
    /**
     * The shape of one domain's value at a step (`value-pool.js` `shapeOf`:
     * each typed array named by its digest): what a reader of its structure
     * takes, at once, wherever the arrays are.
     */
    shapeAt(stepId, domainId, historyRef = null) {
      const history = historyRef === null ? requireActive() : historyNamed(historyRef);
      return pool.shape(valuesAt(history, stepId)[domainId]);
    },
    /**
     * Where the history's memory goes (for example "Highlights
     * at step 31: 8 MB"): each part that holds typed arrays no part before
     * it holds, largest first. A part is a domain's value a step brought
     * (`step`), what a Recently deleted entry keeps (`deleted`: its steps,
     * or a removed history's), a paused draft (`paused`), or what is shown
     * now and no step holds (`shown`). The bytes are the pool's own count
     * (`bytesAdded`), each buffer once, so they sum to `pool.byteLength()`.
     * A walk over every step, made when asked.
     *
     * @returns {{total: number, parts: Array<{bytes: number, kind: 'step'|'deleted'|'paused'|'shown',
     *   history: string|null, step: string|null, domain: string|null, label: string}>}}
     */
    memoryParts() {
      const order = [];
      const add = (hash, part) => order.push({ hash, part });
      const all = [...histories.values()];
      // Steps first, in the order they were made (a value counts for the step that brought it).
      for (const history of all.filter(each => each.removed === null)) {
        for (const step of history.steps.values()) {
          for (const [domain, hash] of Object.entries(step.after)) {
            add(hash, { kind: 'step', history: history.id, step: step.id, domain, label: step.label });
          }
        }
      }
      for (const history of all) {
        if (history.removed !== null) {
          const label = `the removed history “${history.name}”`;
          for (const hash of referencedHashes({ ...history, journal: [] })) add(hash, { kind: 'deleted', history: history.id, step: null, domain: null, label });
        }
        for (const entry of history.journal) {
          if (entry.purged) continue;
          for (const step of [...entry.before.steps, ...entry.after.steps]) {
            for (const hash of stepHashes(step)) add(hash, { kind: 'deleted', history: history.id, step: null, domain: null, label: entry.label });
          }
        }
        for (const hash of Object.values(history.paused?.draft ?? {})) add(hash, { kind: 'paused', history: history.id, step: null, domain: null, label: 'changes made while paused' });
      }
      for (const [domain, hash] of [...Object.entries(shown), ...Object.entries(headValues)]) {
        add(hash, { kind: 'shown', history: active?.id ?? null, step: null, domain, label: 'what is shown now' });
      }
      const added = pool.bytesAdded(order.map(item => item.hash));
      // One part per step and domain, per Recently deleted entry, per draft.
      const parts = new Map();
      order.forEach(({ part }, index) => {
        if (added[index] === 0) return;
        const key = `${part.kind}\u0000${part.history}\u0000${part.step}\u0000${part.kind === 'step' || part.kind === 'shown' ? part.domain : part.label}`;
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
      if (shown[domainId] === undefined) throw Object.assign(new RangeError(`There is no state domain "${domainId}"`), { code: 'state-domain-unknown' });
      return pool.shape(shown[domainId]);
    },
    /** The last step of the branch named `ref` (name or id) of the history in use. */
    tipNamed: ref => branchNamed(requireActive(), ref).tip,
    shownHashes: () => ({ ...shown }),
    /**
     * Stale steps on the path to the head (`provenance.js`), none while no history is in use: what shows the computed
     * results asks on every change, and between two datasets the next one's first history has not started. `withheld`:
     * for an agent while the dataset is set to names and summaries only, each step and cause as the data guard lets it
     * out (`describe.js` `historyAsSent`).
     */
    stale(historyRef = null, { withheld = false } = {}) {
      const live = historyRef === null ? active : historyNamed(historyRef);
      if (live === null) return [];
      const history = withheld ? historyAsSent(live, catalog) : live;
      return staleOnPath(history, history.headId, staleness);
    },
    /**
     * The steps that match (`search.js`); `withheld`: for an agent while the dataset is set to names and summaries
     * only, matched and answered as the data guard lets each step out (`describe.js` `historyAsSent`).
     */
    search(criteria, historyRef = null, { withheld = false } = {}) {
      const live = historyRef === null ? requireActive() : historyNamed(historyRef);
      const stale = new Set(staleOnPath(live, live.headId, staleness).map(entry => entry.step.id));
      return searchSteps(withheld ? historyAsSent(live, catalog) : live, criteria, { catalog, isStale: id => stale.has(id) });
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
    /**
     * What a save of everything made now covers, to tell later what it does not (`dataset-history.js` `unkept`):
     * `changes`, how many times what only this page holds has changed (the same number twice: nothing of it changed
     * between), and `next`, the number of the next step of each history by its id.
     *
     * @returns {SavePoint}
     */
    get savePoint() { return { changes, next: new Map([...histories.values()].map(({ id, nextStep }) => [id, nextStep])) }; },
    /** The dataset's histories as the model's `Histories` record (removed ones included); the pool holds the values. */
    snapshot() {
      if (active !== null && active.paused !== null) active.paused.draft = pausedDraft(active);
      return {
        dataset: { id: dataset.id ?? null, name: dataset.name ?? null, cellOrder: dataset.cellOrder ?? null },
        activeHistory: active?.id ?? null,
        histories: [...histories.values()].map(historyRecord),
      };
    },
    /**
     * The history whole, for what writes it down (a session file, a named
     * saved state, a copy of the dataset): `snapshot` with every step's
     * parameters as an action takes them, `shown`, the values shown at that
     * same moment (`shownHashes`: a change made while the rest is read is in
     * neither), `savePoint`, what it covers, `staleAt(historyId,
     * headId)`, the steps of a history stale at a step of it as a session
     * file records them (`provenance.js` `staleAmong`: a share may show
     * another head than the page does), and `valueOf(hash)`, every value in
     * memory, until `release()` is called. All of it is of the moment of the
     * call, whatever is done while the rest is read (a step deleted). An
     * array the pool keeps in storage is read back once for it.
     *
     * @returns {Promise<{snapshot: ReturnType<typeof api.snapshot>, shown: ReturnType<typeof api.shownHashes>, savePoint: SavePoint,
     *   staleAt: ReturnType<typeof staleAmong>, valueOf: (hash: string) => unknown, release: () => void}>}
     */
    async readWhole() {
      const snapshot = api.snapshot();
      const shownNow = api.shownHashes();
      const { savePoint } = api;
      const staleAt = staleAmong({ histories: snapshot.histories, parts, catalog });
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
        for (const history of snapshot.histories) {
          history.steps = await wholeSteps(history.steps);
          const journal = [];
          for (const entry of history.journal) {
            journal.push(entry.purged ? entry : {
              ...entry,
              before: { ...entry.before, steps: await wholeSteps(entry.before.steps) },
              after: { ...entry.after, steps: await wholeSteps(entry.after.steps) },
            });
          }
          history.journal = journal;
        }
      } catch (error) {
        loaded();
        unhold();
        throw error;
      }
      return {
        snapshot, shown: shownNow, savePoint, staleAt, valueOf: hash => pool.get(hash),
        release: () => { loaded(); unhold(); },
      };
    },
    /** A step's parameters as an action takes them (its record names their arrays; `value-pool.js` `fillParams`). */
    paramsOf(step) {
      return pool.fillParams(step.params ?? {});
    },
    /** One history as the model's record. */
    historyRecord: id => historyRecord(historyNamed(id, { removed: true })),
    setChat(historyId, conversationId, transcript) {
      const history = histories.get(historyId);
      if (history === undefined) throw Object.assign(new RangeError(`There is no history "${historyId}"`), { code: 'history-unknown' });
      if (typeof conversationId !== 'string' || conversationId.length === 0) throw new ContractError('history-conversation-id', 'A conversation id must be a non-empty string');
      history.chats.set(conversationId, structuredClone(transcript));
      notify('chat', { history: historyId, conversation: conversationId });
    },
    chatsOf(historyId) {
      const history = histories.get(historyId);
      if (history === undefined) throw Object.assign(new RangeError(`There is no history "${historyId}"`), { code: 'history-unknown' });
      return [...history.chats];
    },
    /**
     * Load saved histories (`snapshot()`'s form) in place of the ones here:
     * the autosave's Continue, a saved state of this browser. Nothing changes
     * unless all of it loads. Its histories are shown before heavy work its
     * head finds (`readSaved`, `loading`); `received`: what shows what the
     * file brought beside the history just before (none for a saved state).
     */
    load(saved, { values, rest = null, signal = null, heavy = null, received = null } = {}) {
      return exclusive(async () => {
        let unrestored;
        let leftOut;
        try {
          const read = await readSaved(saved, {
            values, rest, signal, received,
            place: ({ live }) => {
              const was = { histories: [...histories], foreign: [...foreignSteps] };
              histories.clear();
              foreignSteps.clear();
              for (const history of live) histories.set(history.id, history);
              usedOrder = [];
              return () => {
                histories.clear();
                for (const [id, history] of was.histories) histories.set(id, history);
                foreignSteps.clear();
                for (const [id, marked] of was.foreign) foreignSteps.set(id, marked);
              };
            },
          });
          ({ unrestored, leftOut } = read);
          // The history is replaced whole from here: long work planned in the one before (a computation under
          // way, one waiting to land) ends with it, or its result would land as a step of this one.
          dispatcher.closePlanned('The history this was started in was replaced.');
          showLoaded(read);
        } finally {
          loading = false;
          prune();
        }
        notify('loaded', { unrestored: unrestored.length });
        return { unrestored, leftOut };
      }, { signal, heavy });
    },
    /**
     * Load a session file's histories beside the ones here: each
     * says it was loaded (`start.kind 'import'` with the file; a replay keeps
     * its own start), gets a new id when its id is taken (every reference to
     * it remapped) and "(shared)" when its name is; the file's active
     * history is shown. `stamps` (the file's `app` and `actions`) say which
     * of its steps were recorded with an action this catalogue cannot replay
     * as recorded (`foreignActions`): they are shown and restore their
     * values, a replay and a delete's re-apply flag them, and `foreign`
     * counts them by what is said of them. Its histories are shown before
     * heavy work its head finds (`readSaved`, `loading`); `received`: what
     * shows what the file brought beside the history (the pictures of its
     * figures) just before.
     */
    importHistories(saved, { file, values = new Map(), rest = null, signal = null, heavy = null, stamps = null, received = null }) {
      if (typeof file !== 'string' || file.length === 0) throw new ContractError('history-import-file', 'An import names its file');
      return exclusive(async () => {
        let added;
        let unrestored;
        let leftOut;
        let foreign = [];
        const loads = new Map();
        try {
          const { records: remapped, rest: reissuedRest } = reissue(saved.histories);
          const activeIndex = saved.histories.findIndex(record => record.id === saved.activeHistory);
          const taken = liveHistories().map(history => history.name);
          const named = remapped.map((record, index) => {
            const name = record.removed === null ? suffixedName(record.name, 'shared', taken) : record.name;
            if (record.removed === null) taken.push(name);
            const start = record.start.kind === 'replay' ? record.start : {
              kind: 'import', report: null, mapping: null,
              from: {
                // The history as the file names it (its id there, before any re-issue here).
                dataset: { id: record.dataset.id, name: record.dataset.name }, history: { id: saved.histories[index].id, name: saved.histories[index].name },
                branch: null, step: null, file, saved: null,
              },
            };
            return { ...record, name, start };
          });
          const restHere = rest === null ? null : async () => reissuedRest(await rest());
          const read = await readSaved({ ...saved, activeHistory: named[activeIndex].id, histories: named }, {
            values, rest: restHere, signal, received,
            place: ({ live }) => {
              for (const history of live) histories.set(history.id, history);
              // Each history loaded beside the others is journaled: undoing the load removes it to Recently deleted.
              for (const history of live) {
                if (history.removed !== null) continue;
                const entry = commitEdit(beginEdit(history, { op: 'load', by: byOf({}), at: now(), label: `Loaded "${history.name}" from ${file}` }), { always: true });
                loads.set(history.id, entry.id);
              }
              return () => {
                for (const history of live) histories.delete(history.id);
                loads.clear();
              };
            },
          });
          ({ unrestored, leftOut } = read);
          const shownHistory = showLoaded(read);
          added = [...read.live, ...(read.live.includes(shownHistory) ? [] : [shownHistory])]
            .map(history => ({ id: history.id, name: history.name, journal: loads.get(history.id) ?? null }));
          foreign = await markForeign(read.live, stamps);
        } finally {
          loading = false;
          prune();
        }
        notify('loaded', { added: added.map(each => each.id), unrestored: unrestored.length });
        return { histories: added, history: { id: active.id, name: active.name }, head: active.headId, unrestored, leftOut, foreign };
      }, { signal, heavy });
    },
    destroy() {
      destroyed = true;
      stopOutside();
      stopHearingLeftOut();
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
    if (turn !== null) notify('turn', { history: active.id, turn: turn.id });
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

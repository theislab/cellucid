/**
 * @fileoverview The history of the dataset shown, from its opening to its
 * replacement, and the saved states the State section lists.
 *
 * - **Open** (`open`), when a dataset is published: its history is made,
 *   with no history yet. Its starting view, if its catalog names one, is put
 *   back into it without a step (`SessionSerializer.restorePublishedDefaultState`,
 *   `history.showValues`); an action taken meanwhile is applied and not
 *   recorded, so it is part of the state the history starts from.
 * - **Begin** (`begin`), once the starting view is applied (or there is
 *   none): the first history starts from what is shown, the autosave keeps
 *   every change in this browser (`autosave.js`), and the dataset's latest
 *   autosave of an earlier visit is offered to continue.
 * - **Retire** (`retire`), before another dataset (or none) is published:
 *   the history stops recording at once (its recorder and gate leave the
 *   dispatcher) and the autosave finishes writing what changed. The same
 *   dataset read again on other cells is not another dataset: its history
 *   is kept (`dataset/reload.js`, `keepHistory`), since that reading is one of its
 *   steps (`cells.open`) or one of its steps shown (the `cells` domain).
 * - **Memory**: the history's typed arrays that shown state uses are part of
 *   the working set (`data/memory-budget.js`, part `'history'`); the rest
 *   are a holder of the share `history`, kept in memory to its budget and
 *   beyond it in this browser's storage (`value-pool.js`, over the saved
 *   states' store: `autosave.js` `poolStorage`), read back when a move needs
 *   them. Where storage takes none they stay in memory, counted. A retired
 *   history's pool lets go of what storage kept for it once the autosave has
 *   written what was left.
 * - **Saved states** (`savedStates`): the interface the State section calls
 *   (list, open, replay, rename, remove, save as, room), over `autosave.js`.
 * - **Replay** (`replay`): a saved history (a session file, a saved state), of
 *   this dataset or another, read whole and checked, then its steps applied
 *   again by name in a new history of the dataset shown, linked to the history
 *   they come from (`replay.js`, `history.js` `replay`).
 *
 * @module app/history/dataset-history
 */

import { getCurrentHistory, getSavedHistories, setCurrentHistory, setHistoryOpening, setNotKept, setSavedHistories } from './current.js';
import { createHistoryController } from './history.js';
import { idNumber } from './model.js';
import { isWorkStep } from './tree.js';
import { createValuePool } from './value-pool.js';
import { readReplayPlan } from './replay.js';
import {
  collectSavedStates, createAutosave, keepAsSavedState, listSavedStates, onSavedStatesChange,
  openSavedState, poolStorage, readSavedStates, removeSavedStates, renameSavedState,
} from './autosave.js';
import { defaultHistoryStore } from './autosave-store.js';
import { noSuchSavedState } from './persistence-actions.js';
import { historySettings, offDomainsOf, onHistorySettingsChange } from './history-settings.js';
import { throwIfAborted } from '../../utils/abort.js';
import { createListenerSet } from '../../utils/listener-set.js';
import { createOpaqueId } from '../../utils/opaque-id.js';
import { SAVE_DEFAULTS, shareHistory, writtenDown } from '../session/share-scope.js';
import { NO_PAGE_CHROME } from '../session/history-file.js';
import { appStamp } from '../session/app-stamp.js';
import { pageVersion } from '../utils/page-version.js';
import { getActionCatalog } from '../actions/index.js';
import { datasetsOfHeadersAgree } from '../session/same-cells.js';
import { registerResidentHolder, residencyBudgetBytes, setWorkingSet } from '../../data/memory-budget.js';
import { lowerFirst } from '../../utils/text-case.js';
import { ContractError, failureDetails, joinFailure, sayFailure } from '../../utils/errors.js';
import { STORAGE_SILENT } from '../../utils/indexed-db-open.js';
import { askOnPress } from '../../utils/storage-wait.js';
import { NO_DATASET_OPEN, noDatasetOpenTo } from '../../words/no-dataset.js';

/**
 * Work this browser is not keeping (`unkept`, `unkeptIfLeft`).
 *
 * @typedef {{dataset: string|null, steps: number, why: import('./autosave.js').NotKeeping, leftOut: string[]}} UnkeptWork
 */

/**
 * How many steps of `history` are work a person would lose (`tree.js`
 * `isWorkStep`), of those numbered `from` and on.
 *
 * @param {{steps: Map<string, {id: string, parent: string|null, after?: Object}>}} history
 * @param {number} [from]
 * @returns {number}
 */
export function workStepsOf(history, from = 0) {
  let count = 0;
  for (const step of history.steps.values()) if (isWorkStep(step) && idNumber(step.id) >= from) count += 1;
  return count;
}

/**
 * @param {{
 *   dispatcher: ReturnType<typeof import('../actions/dispatcher.js').createActionDispatcher>,
 *   domains: ReturnType<typeof import('../actions/domains.js').createDomainRegistry>,
 *   notifications: import('../../utils/notices.js').NoticeCards,
 *   header: (atOnce?: () => void) => Promise<object>,
 *   describeFields?: ((requires: {obs: string[], var: string[]}) => Promise<import('../session/session-context.js').RequiredFields>)|null,
 *   scopeCells?: import('./autosave.js').ScopeCells,
 *   loadSavedHistory: (open: () => Promise<object>, options: {label: string, saysRestored?: boolean}) => Promise<void>,
 *   openSavedState: (id: string, options?: {heavy?: Function|null, signal?: AbortSignal|null, saysRestored?: boolean}) => Promise<{opened: boolean, problem: string|null, code: string|null}>,
 *   store?: ReturnType<typeof import('./autosave-store.js').createHistoryStore>|null,
 *   now?: () => number,
 *   chrome?: {capture: () => {pressed: Record<string, string>}},
 *   version?: () => string|null,
 *   cellsHere?: ((header: object, options?: {signal?: AbortSignal|null}) => Promise<import('../session/same-cells.js').CellsAnswer>)|null,
 *   genesHere?: (header: object) => boolean,
 *   cellsNamed?: ((name: string, options: {signal: AbortSignal|null}) => Promise<ArrayLike<number>>)|null,
 *   renamedHere?: ((options: {signal: AbortSignal|null}) => Promise<{columns: string[], applied: import('./names-held.js').Applied[]}|null>)|null,
 *   headerReadsNames?: () => boolean,
 *   replaySaved?: ((saved: {id: string, name: string|null, dataset: {name: string|null}}) => void)|null,
 *   onHeaderTaken?: (dataset: {id: string|null, name: string|null}, header: object) => void,
 * }} options - `cellsHere`: whether the dataset shown holds the cells a header was saved on, and `genesHere` as many genes (`session/same-cells.js`);
 *   `cellsNamed`: the open cells of the dataset shown with an obs name (`history.js`); `renamedHere`: its
 *   obs columns and the applies it records (`history.js`); `chrome`: the page chrome saved states carry outside the history;
 *   `version`: the Cellucid version that writes them; `header`: the open dataset's session header, and `headerReadsNames` whether the names of its cells are read for it
 *   (`SessionSerializer.captureSessionHeader`: `atOnce` is called at the moment its fields are read); `describeFields`: what the dataset shown holds of
 *   the fields a header requires, kept with it to tell the data apart when it is offered again
 *   (`session-context.js` `describeRequiredFields`); `scopeCells`: the cells of a scope of the dataset shown, which
 *   every saved state keeps for the computed results it names; `loadSavedHistory`: load a saved
 *   history into the shown one (`SessionSerializer.loadSavedHistory`);
 *   `openSavedState`: open a saved state from the lists, its dataset first
 *   (the session controls); `replaySaved`: replay one on the dataset shown, with its progress and report (the State
 *   section; null where the page has none); `onHeaderTaken`: told the header taken of each dataset opened, and each that differs after
 */
export function createDatasetHistories({
  dispatcher, domains, notifications, header, describeFields = null, scopeCells = () => null, loadSavedHistory, openSavedState: openFromList,
  store = defaultHistoryStore(), now = () => Date.now(), chrome = null, version = () => pageVersion(), computedRefs = null, ownFileRefs = null,
  locks = globalThis.navigator?.locks ?? null,
  reapplyMs = () => null, cellsHere = null, genesHere = () => false, cellsNamed = null, renamedHere = null, headerReadsNames = () => false,
  replaySaved = null, onHeaderTaken = () => {},
}) {
  const pageChrome = () => chrome?.capture() ?? NO_PAGE_CHROME;
  /** What wrote a saved state: this page's version and catalog (null where the page names no version). */
  const stamp = async () => {
    const named = version();
    return named === null ? null : appStamp({ catalog: getActionCatalog(), version: named });
  };
  /** @type {{history: ReturnType<typeof createHistoryController>, autosave: ReturnType<typeof createAutosave>|null, dataset: object, stop: () => void,
   *   references?: Array<{sync: () => Promise<unknown>, namedBy?: (id: string|null) => boolean}>}|null} `references`: what keeps the results and files the history names */
  let current = null;
  /** The histories retired so far, until each is written (`whenRetired`). @type {Promise<unknown>} */
  let retiring = Promise.resolve();
  /** The autosaves of those not written yet that held work when they were retired, each with that work. @type {Map<ReturnType<typeof createAutosave>, UnkeptWork>} */
  const unwritten = new Map();
  const keptListeners = createListenerSet('what of the history is kept');
  let collected = false;
  /**
   * Session loads under way (`holdOffersUntil`): a dataset opened for one is
   * offered nothing to continue until it has settled, and nothing when it
   * loaded a history.
   * @type {Set<Promise<unknown>>}
   */
  const offerHolds = new Set();
  /** The dataset an opening under way is to go on with (`goOnWith`), or null; a newer opening's takes its place. @type {{id: string}|null} */
  let goingOn = null;

  /** What shown state uses of the history's arrays is drawn; the rest is the pool's own holder (`open`). */
  function accountMemory(history) {
    setWorkingSet('history', history.destroyed ? 0 : history.pool.inUseBytes());
  }

  function valuesLost() {
    notifications.warning(
      'This browser\'s stored data for Cellucid was cleared while this page was open, so earlier steps whose values were kept there can no longer be shown. '
      + 'What is shown and the steps still in memory are unaffected; save a session file to keep them.',
      { category: 'session', duration: 0 }
    );
  }

  const stopSettings = onHistorySettingsChange(settings => {
    if (settings.autosave) current?.autosave?.resume();
  });

  /**
   * The card that says the history is not being kept, and why, while that holds: said once, not at every change, and
   * taken down when a write is kept again (`keptAgain`). The State panel's status line says it for as long, and shows
   * the card again (`current.js` `setNotKept`).
   * @type {{why: 'room'|'failed'|'silent', id: string}|null}
   */
  let notKept = null;

  function sayNotKept(why, message, details = {}) {
    if (notKept?.why === why) return;
    const say = () => {
      if (notKept !== null) notifications.dismiss(notKept.id);
      notKept = { why, id: notifications.warning(message, { ...details, category: 'session', duration: 0 }) };
    };
    say();
    setNotKept({ sentence: message, say });
  }

  function keptAgain() {
    if (notKept === null) return;
    notifications.dismiss(notKept.id);
    notKept = null;
    setNotKept(null);
  }

  /**
   * A write failed; `last`: of a history whose dataset is being replaced, which no later write makes good, unless the
   * storage gave no answer yet: then it is written once it does.
   */
  function writeFailed(dataset, error, { last }) {
    const said = lowerFirst(sayFailure(error));
    const sentence = failure => (/[.!?]$/.test(failure) ? failure : `${failure}.`);
    const steps = dataset.name === null ? 'The last steps' : `The last steps on "${dataset.name}"`;
    if (error?.code === STORAGE_SILENT) {
      const what = last ? `${steps} are` : 'The history is';
      sayNotKept('silent',
        `${sentence(joinFailure(`${what} not kept in this browser for now`, said))} ${last ? 'They are kept once it answers: leave this page open until then' : 'It is kept once it answers; save a session file to keep it meanwhile'}.`,
        failureDetails(error));
      return;
    }
    // It has answered: what was said of its silence no longer holds.
    if (notKept?.why === 'silent') keptAgain();
    if (last) {
      if (notKept !== null) return;
      notifications.warning(joinFailure(`${steps} could not be kept in this browser`, said), { ...failureDetails(error), category: 'session', duration: 0 });
      return;
    }
    sayNotKept('failed',
      `${sentence(joinFailure('The history is not kept in this browser for now', said))} The next change tries again; save a session file to keep it meanwhile.`,
      failureDetails(error));
  }

  /** What `owned` holds that its last save does not, whatever this browser is doing about it: null when nothing is. */
  function unsavedWork(owned) {
    if (owned === null || owned.history.active === null || owned.history.destroyed) return null;
    const { savePoint } = owned.history;
    const histories = owned.history.histories();
    if (savePoint.changes === owned.saved.changes || histories.every(history => workStepsOf(history) === 0)) return null;
    const leftOut = owned.leftOut.flatMap(({ history: id, branch }) => {
      const history = histories.find(candidate => candidate.id === id);
      const named = branch === null ? history : history?.branches.get(branch);
      return named === undefined ? [] : [named.name];
    });
    return {
      dataset: owned.dataset.name ?? null,
      steps: histories.reduce((sum, history) => sum + workStepsOf(history, owned.saved.next.get(history.id)), 0),
      why: owned.autosave === null ? 'starting' : owned.autosave.notKeeping,
      leftOut,
    };
  }

  /**
   * Whether a computed result `owned` keeps is named by nobody but this page: its step is written, or about to be, and
   * the saved state is told of it after that. What is not being written is asked about for that (`unkept`).
   */
  function resultsUnnamed(owned) {
    const { autosave = null, references = [] } = owned ?? {};
    if (autosave === null || autosave.notKeeping !== null || (autosave.entryId === null && unsavedWork(owned) === null)) return false;
    return references.some(each => each.namedBy?.(autosave.entryId) === false);
  }

  /** Histories were loaded into `history`: what they brought is kept where it came from. `added`: which, beside the others; else they replaced them. */
  function loadedInto(history, added) {
    if (current?.history !== history) return;
    const { changes, next } = history.savePoint;
    current.saved = added === undefined ? { changes, next }
      : { changes: current.saved.changes, next: new Map([...current.saved.next, ...added.map(id => /** @type {[string, number]} */ ([id, next.get(id)]))]) };
    if (added === undefined) current.leftOut = [];
  }

  /** `owned` is saved up to `savePoint`. */
  function savedTo(owned, savePoint) {
    if (savePoint.changes <= owned.saved.changes) return;
    owned.saved = savePoint;
    owned.leftOut = [];
  }

  function quotaExceeded(remove) {
    sayNotKept('room',
      `This browser has no room left to keep the history, so the steps from now on are not kept. ${remove}, or free space on the disk: the next change tries again. `
      + 'A session file keeps the history meanwhile.');
  }

  /**
   * Continue the dataset's latest autosave where it was opened to go on with
   * its work (`goOnWith`), and offer to where it was not, or something is
   * left to ask; unless a session load holds offers (`holdOffersUntil`):
   * then once it settled, and only if it loaded no history and the dataset
   * is still shown. Never awaited by the opening: a session load waits for
   * the opening it caused.
   */
  async function offerToContinue(owned) {
    const goesOn = goingOn !== null && goingOn.id === owned.dataset.id;
    const onContinue = (saved, options = {}) => {
      void openFromList(saved.id, options).catch(error => {
        console.error('[history] Continuing a saved state failed:', error);
      });
    };
    if (offerHolds.size > 0) {
      let loaded = false;
      const stopWatching = owned.history.subscribe(event => {
        if (event.kind === 'loaded') loaded = true;
      });
      try {
        while (offerHolds.size > 0) await Promise.all([...offerHolds]);
      } finally {
        stopWatching();
      }
      if (loaded || current !== owned || owned.autosave === null) return;
    }
    // The work is part of what was opened: its dataset with it on the screen says it is there.
    if (goesOn && await owned.autosave.goOn({ onContinue: saved => onContinue(saved, { saysRestored: false }) })) return;
    if (current !== owned || owned.autosave === null) return;
    await owned.autosave.offerContinue({
      notifications,
      onContinue,
      onReplay: replaySaved === null ? null : saved => replaySaved({ id: saved.id, name: null, dataset: { name: owned.dataset.name ?? null } }),
    });
  }

  const api = {
    /**
     * The dataset `id` is being opened to go on with the work on it (one of
     * the person's own, chosen from their list, or the one they had open
     * last): once shown, its latest autosave is continued with no question,
     * where nothing is left to ask (`autosave.js` `goOn`).
     *
     * @param {string} id - its identity id
     * @param {Promise<unknown>} opened - settles when that opening ended, however it did
     */
    goOnWith(id, opened) {
      if (typeof opened?.then !== 'function') throw new ContractError('history-offer-promise', 'goOnWith needs the opening\'s promise.');
      const asked = { id };
      goingOn = asked;
      const over = () => {
        if (goingOn === asked) goingOn = null;
      };
      void Promise.resolve(opened).then(over, over);
    },
    /**
     * A session (a file, a saved state) is being loaded, which may open its
     * dataset first: no "Continue where you left off?" is offered until
     * `settled` settles, and none when the load put a history in place — the
     * person chose which history to show (the offer would show mid-load and
     * go once the session landed). Whoever adds to the history shown is told
     * meanwhile (`current.js` `isHistoryOpening`).
     *
     * @param {Promise<unknown>} settled
     */
    holdOffersUntil(settled) {
      if (typeof settled?.then !== 'function') throw new ContractError('history-offer-promise', 'holdOffersUntil needs a promise.');
      const held = Promise.resolve(settled).then(() => {}, () => {});
      offerHolds.add(held);
      setHistoryOpening(true);
      void held.then(() => {
        offerHolds.delete(held);
        setHistoryOpening(offerHolds.size > 0);
      });
    },
    /** The history of the dataset shown, or null while none is. */
    current: () => current?.history ?? null,
    /** The autosave of the dataset shown, or null. */
    currentAutosave: () => current?.autosave ?? null,
    /**
     * The work on the dataset shown that would be lost if it were replaced,
     * or null when there is none: steps (and notes, conversations, changes
     * while paused) made since the history was last saved, by the person or
     * by the autosave, while this browser is not keeping them — the autosave
     * switched off, no storage, no room left, a write that failed, or none
     * possible yet (`autosave.js` `notKeeping`). A storage that gives no
     * answer yet loses nothing of a dataset replaced: it is written once it
     * does (`unkeptIfLeft`). Opening another dataset asks first
     * (`app/unkept-work-guard.js`). `steps` counts those made since then (0:
     * something else changed); `leftOut` names what the last save did not
     * hold of it and is still there (a branch, a history), so the question
     * after a save says why it is asked.
     *
     * @returns {UnkeptWork|null}
     */
    unkept() {
      const work = unsavedWork(current);
      return work === null || work.why === null || work.why === 'silent' ? null : /** @type {UnkeptWork} */ (work);
    },
    /**
     * The work that would be lost if the page were left or loaded again, or
     * null: what replacing the dataset would lose (`unkept`), and what waits
     * for a storage that gives no answer yet, on the dataset shown or on one
     * replaced since. What was done in another site's frame (`frame`) is not
     * asked about: whoever leaves that site's page leaves it, not Cellucid.
     *
     * @returns {UnkeptWork|null}
     */
    unkeptIfLeft() {
      const work = unsavedWork(current);
      if (work !== null && work.why !== null && work.why !== 'frame') return /** @type {UnkeptWork} */ (work);
      for (const [autosave, held] of unwritten) if (autosave.notKeeping === 'silent') return { ...held, why: 'silent' };
      return null;
    },
    /**
     * Whether this browser keeps all the work there is, so that this page can go and another go on from what is
     * kept: every change is in the autosave's last write, which was confirmed, and none waits on a dataset
     * replaced. Work saved only in a session file is not kept here.
     */
    keptHere() {
      if (unwritten.size > 0) return false;
      const history = current?.history;
      if (history === undefined || history.active === null || history.histories().every(each => workStepsOf(each) === 0)) return true;
      return unsavedWork(current) === null && current.autosave?.notKeeping === null && !resultsUnnamed(current);
    },
    /**
     * Whether leaving the page now would lose a computed result whose step is kept: until the saved state names it,
     * only this page does, and what no page or saved state names is removed.
     */
    resultsUnnamed: () => resultsUnnamed(current),
    /**
     * Settles once the saved state names every computed result it keeps: before the dataset shown is replaced, for the
     * store that is told closes with it. A storage that gives no answer is waited for as whatever a person pressed is.
     */
    async whenResultsNamed() {
      const owned = current;
      if (owned === null || !resultsUnnamed(owned)) return;
      await askOnPress(async () => {
        await owned.autosave?.flush();
        await Promise.all((owned.references ?? []).map(each => each.sync()));
      }, null);
    },
    /** Be told each time a write of the autosave was kept: `unkept` may have nothing left to name. @returns {() => void} */
    onKept: listener => keptListeners.add(listener),
    /**
     * A history was written down (a session file, a saved state): what it held when it was read for that is kept, and
     * a change made while it was written is not (`unkept`). A share that left steps out marks what it left out, and
     * nothing as kept; nothing is marked for a history no longer shown, nor for a share that is no save (`written` null).
     *
     * @param {ReturnType<typeof writtenDown>} written
     * @param {{file?: boolean}} [options] - `file`: written to a file, which no browser removes; the autosave's list says so
     */
    markSaved(written, { file = false } = {}) {
      if (written === null || current?.history !== written.history) return;
      if (file && written.leftOut.length === 0) current.autosave?.keptInFile(written.savePoint);
      if (written.leftOut.length === 0) savedTo(current, written.savePoint);
      else if (written.savePoint.changes > current.saved.changes) current.leftOut = written.leftOut;
    },
    /**
     * A dataset was published: make its history (no history yet).
     *
     * @param {{id: string|null, name: string|null}} dataset - its identity id and name
     */
    open(dataset) {
      api.retire();
      // Its arrays no shown state uses are kept in memory to the `history` share and beyond it in the saved
      // states' store, held for this page (`autosave.js` `poolStorage`).
      const pool = createValuePool({
        storage: poolStorage(store, { locks }), budgetBytes: () => residencyBudgetBytes('history'), onLost: valuesLost,
      });
      const history = createHistoryController({
        pool,
        dispatcher, domains, dataset: { id: dataset.id, name: dataset.name, cellOrder: null },
        newHistoryId: () => `t-${createOpaqueId()}`, now,
        // `history.replay` reads a saved state of this browser.
        openSaved: id => openSavedState(id, store).catch(async error => {
          throw error?.code === 'saved-state-gone' ? noSuchSavedState(id, await readSavedStates(store, { pressed: true }), 'history.replay') : error;
        }),
        // History settings: what is recorded, whether a new dataset records, who the person is.
        offDomains: () => offDomainsOf(historySettings()),
        recordNewHistories: () => historySettings().recordNewDatasets,
        person: () => historySettings().personName,
        // What applying a step again in its place costs, where its action says so (a computation's landing).
        reapplyMs,
        // Whether the cells a replayed step names by position are the dataset's shown, and its genes.
        cellsHere, genesHere,
        // The open cells of an obs name: a replay keeps a cell named so where one here has it.
        cellsNamed,
        // The names earlier applies left in the dataset shown: a replay reads the recorded ones by them.
        renamedHere,
      });
      let pending = false;
      const stop = history.subscribe(event => {
        if (event.kind === 'loaded') loadedInto(history, event.added);
        if (pending) return;
        pending = true;
        queueMicrotask(() => {
          pending = false;
          accountMemory(history);
        });
      });
      // Each replay's source by the history it made, while the dataset is shown ("Replay again with these names").
      // `saved`: what the last save covered (`history.savePoint`), the person's or the autosave's; `leftOut`: what the
      // person's last one left out of the history (`unkept`).
      current = { history, autosave: null, dataset, stop, replays: new Map(), saved: { changes: 0, next: new Map() }, leftOut: [] };
      const stopAccounting = current.stop;
      const stopHolding = registerResidentHolder('history', {
        label: 'earlier history steps',
        bytes: () => Math.max(0, pool.byteLength() - pool.inUseBytes()),
        trim: budget => pool.trim(budget),
      });
      // Room made in storage (a saved state removed, here or in another tab) lets the pool write again.
      const stopRoom = onSavedStatesChange(() => pool.retryWrites());
      current.stop = () => { stopAccounting(); stopHolding(); stopRoom(); };
      return history;
    },
    /**
     * The starting view of the dataset `history` is of is applied (or there
     * is none): start its first history from what is shown, keep it in this
     * browser, and offer to continue the dataset's latest autosave. Nothing
     * happens when another dataset has been opened since, or the page was
     * left: a history retired while it starts has nothing to start, and what
     * its start then fails on (an owner withdrawn with the page) is no failure.
     *
     * @param {ReturnType<typeof createHistoryController>} history - what `open` returned
     */
    async begin(history) {
      const owned = current;
      if (owned === null || owned.history !== history || history.active !== null) return;
      try {
        await owned.history.startHistory();
      } catch (error) {
        if (current !== owned) return;
        throw error;
      }
      if (current !== owned) return;
      accountMemory(owned.history);
      // Shown from now on: the State panel, the keyboard's undo and the agent read it.
      setCurrentHistory(owned.history);
      let unsayRemoved = () => {};
      const { stop } = owned;
      owned.stop = () => { stop(); unsayRemoved(); };
      owned.autosave = createAutosave({
        history: owned.history, dataset: owned.dataset, header, describeFields, scopeCells, store, now, locks,
        enabled: () => historySettings().autosave, onQuotaExceeded: quotaExceeded,
        // Room for a write is room for the arrays the pool keeps there.
        onKeeping: savePoint => {
          savedTo(owned, savePoint);
          keptAgain();
          owned.history.pool.retryWrites();
          keptListeners.notify();
        },
        onWriteFailed: (error, options) => writeFailed(owned.dataset, error, options),
        // Said until it is read, for it may have been removed in another tab, or until the history it is of goes.
        onGoneOnApart: () => {
          unsayRemoved();
          const id = notifications.show({
            type: 'info', category: 'session', duration: 0,
            message: 'This dataset\'s saved history was removed. It stays in Recently deleted until this tab closes; what you do from here is kept as a new history.',
          });
          unsayRemoved = () => notifications.dismiss(id);
        },
        chrome: pageChrome, stamp,
        onHeader: taken => onHeaderTaken(owned.dataset, taken),
      });
      const refs = [computedRefs, ownFileRefs].filter(each => each !== null);
      if (refs.length > 0) {
        // The computed results and the person's own library files the history names are kept while it is open,
        // and those its saved state keeps for as long as that is listed (`app/compute/refs.js`,
        // `app/session/own-files.js`): told once the saved state is written.
        let listed = null;
        const savedId = async () => {
          const id = owned.autosave?.entryId ?? null;
          if (id === null || id === listed) return id;
          const isListed = states => states.some(state => state.id === id);
          // A storage that gives no answer now does not say that it is not listed: told once it answers.
          const late = states => {
            if (!isListed(states) || owned.autosave?.entryId !== id) return;
            listed = id;
            for (const each of following) void each.sync();
          };
          if (isListed(await listSavedStates(store, { locks, late }))) listed = id;
          return listed === id ? id : null;
        };
        const following = refs.map(each => each.follow(owned.history, { savedId }));
        owned.references = following;
        const stopSaved = onSavedStatesChange(() => {
          if ((owned.autosave?.entryId ?? null) !== listed) for (const each of following) void each.sync();
        });
        const stopBefore = owned.stop;
        owned.stop = () => { for (const each of following) each.stop(); stopSaved(); stopBefore(); };
      }
      if (!collected) {
        collected = true;
        void collectSavedStates(store, { locks });
      }
      void offerToContinue(owned);
    },
    /** Another dataset (or none) is about to be shown: stop recording now; the autosave finishes writing. */
    retire() {
      const owned = current;
      if (owned === null) return Promise.resolve();
      const work = unsavedWork(owned);
      current = null;
      if (getCurrentHistory() === owned.history) setCurrentHistory(null);
      owned.stop();
      owned.history.destroy();
      setWorkingSet('history', 0);
      const { pool } = owned.history;
      const { autosave } = owned;
      if (autosave !== null && work !== null) unwritten.set(autosave, /** @type {UnkeptWork} */ (work));
      const written = autosave === null ? Promise.resolve() : autosave.retire();
      // Once the autosave has written what was left (it relies on the arrays the pool keeps in the store), the
      // pool keeps none; what no saved state names of them is removed then.
      const retired = written.finally(async () => {
        if (autosave !== null) unwritten.delete(autosave);
        const kept = pool.stats().heldInStorage > 0;
        await pool.close();
        if (kept) void collectSavedStates(store, { locks });
      });
      retiring = Promise.allSettled([retiring, retired]);
      return retired;
    },
    /** Settles once every history retired so far is written and its saved state in no use here. */
    whenRetired: () => retiring.then(() => {}),
    /** Write what changed now (the page is being left). */
    flush: () => current?.autosave?.flush() ?? Promise.resolve(),
    /**
     * Load a saved state's source (`autosave.js` `openSavedState`) into the
     * shown history: an autosave keeps being written into, a named save
     * stays as it was and the history is kept as a new autosave.
     *
     * @param {Awaited<ReturnType<typeof openSavedState>>} source
     * @param {{heavy?: ((estimate: Object) => Promise<void>)|null, signal?: AbortSignal|null, saysRestored?: boolean}} [options] - An action's `ctx.heavy`
     *   (an agent's `history.saved.open`): asked before restoring sums cells' totals; `signal`: its Stop, which stops
     *   the restore (what was shown comes back); `saysRestored`: whether the page says that all of it was restored
     */
    async loadSaved(source, { heavy = null, signal = null, saysRestored = true } = {}) {
      const owned = current;
      if (owned === null) throw Object.assign(new Error('No dataset is open. Open the dataset the saved state was made on first.'), { code: 'no-dataset-open' });
      let loaded = null;
      // What is made while it loads (a message to the agent) is not in the file that holds the saved state.
      const { savePoint } = owned.history;
      const load = async () => {
        loaded = await loadSavedHistory(() => Promise.resolve(source), { label: 'Saved state', heavy, signal, saysRestored });
      };
      if (source.entry.kind === 'autosave' && owned.autosave !== null) {
        const continued = await owned.autosave.continueFrom({ id: source.entry.id, createdAt: source.entry.createdAt }, load);
        if (!continued) {
          notifications.show({
            type: 'info', category: 'session',
            message: 'This history is open in another tab, so it continues here as a copy: both are kept.',
          });
        }
      } else {
        await load();
      }
      // The history shown is the saved state's, whole.
      if (source.entry.inFile === true && loaded?.notRestored == null) owned.autosave?.keptInFile(savePoint);
      // What the load could not restore (`SessionSerializer` `_restore`: `{notRestored}`), or null.
      return loaded ?? null;
    },
    /**
     * Load with `load` a session somebody else made, opened by a link: it is
     * shown and not kept until the person adds to it (`autosave.js`
     * `holdUntilWork`). Resolves to the person's own work on the dataset,
     * kept earlier, for whoever says so beside the session (`workKept`), and
     * `onWork(listener)`, which hears once that what the link opened is shown
     * no more as it came: the person, or an agent for them, has added to it,
     * or opened another history in its place. `loaded`: what `load` resolved to.
     *
     * @template T
     * @param {() => Promise<T>} load
     * @param {{keeps?: boolean}} [options]
     * @returns {Promise<{loaded: T, ownWork: Awaited<ReturnType<ReturnType<typeof createAutosave>['workKept']>>,
     *   onWork: (listener: () => void) => () => void}>}
     */
    async showLinked(load, { keeps = true } = {}) {
      const owned = current;
      const autosave = owned?.autosave ?? null;
      if (owned === null || autosave === null) throw Object.assign(new Error(noDatasetOpenTo('show a session on it')), { code: 'no-dataset-open' });
      let loaded;
      await autosave.holdUntilWork(async () => { loaded = await load(); }, { keeps });
      const { history } = owned;
      const { changes } = history.savePoint;
      return {
        loaded,
        ownWork: await autosave.workKept(),
        onWork(listener) {
          const stop = history.subscribe(event => {
            if (history.savePoint.changes === changes && event.kind !== 'loaded') return;
            stop();
            listener();
          });
          return stop;
        },
      };
    },
    /**
     * Replay a saved history on the dataset shown: `open` gives its source (a
     * session file's, `SessionSerializer.openSessionFile`; a saved state's,
     * `openSavedState`), which is read whole and checked, never compared with
     * the dataset shown; then its branch shown is applied again by name in a
     * new history linked to it. Resolves to the new history's report.
     *
     * `choice`: where it comes from (`saved`, `file`) and the history and
     * branch to replay (`replay.js` `replayPlanOf`); `mapping`: the names to
     * use instead. The source is kept by the history made,
     * for `replayAgain`, while the dataset is shown.
     *
     * @param {() => Promise<import('../session/session-serializer.js').SavedHistorySource>} open
     * @param {{signal?: AbortSignal|null, onStep?: Function|null, mapping?: object|null,
     *   choice?: {saved?: string|null, file?: string|null, history?: string|null, branch?: string|null}}} [options]
     */
    async replay(open, { signal = null, onStep = null, mapping = null, choice = {} } = {}) {
      const owned = current;
      if (owned === null || owned.history.active === null) {
        throw Object.assign(new Error(noDatasetOpenTo('replay a history on it')), { code: 'no-dataset-open' });
      }
      const plan = await readReplayPlan(await open(), { signal, ...choice });
      if (current !== owned) throw Object.assign(new Error('Another dataset was opened while the history was read; replay it again there.'), { code: 'history-dataset-changed' });
      const result = await owned.history.replay({ ...plan, mapping }, { signal, onStep });
      owned.replays.set(result.history, { open, choice: { ...choice, history: plan.from.history.id, branch: plan.from.branch.id } });
      return result;
    },
    /**
     * Where the steps a replayed history applied can be read again: the
     * source this page replayed them from, else the saved state of this
     * browser its start names; null when neither is at hand (a file replayed
     * before the page was opened: replay it again from Open…).
     * @param {string} historyId
     */
    replaySource(historyId) {
      const owned = current;
      if (owned === null) return null;
      const kept = owned.replays.get(historyId);
      if (kept !== undefined) return kept;
      const start = owned.history.allHistories().find(history => history.id === historyId)?.start ?? null;
      const from = start?.from ?? null;
      if (start?.kind !== 'replay' || typeof from?.saved !== 'string') return null;
      return {
        open: () => openSavedState(from.saved, store),
        choice: { saved: from.saved, history: from.history?.id ?? null, branch: from.branch?.id ?? null },
      };
    },
    /**
     * Replay the steps a replayed history applied again, from the same source,
     * with `mapping` (the names to use instead), in a new history.
     * @param {string} historyId
     * @param {object} mapping
     * @param {{signal?: AbortSignal|null, onStep?: Function|null}} [options]
     */
    replayAgain(historyId, mapping, { signal = null, onStep = null } = {}) {
      const source = api.replaySource(historyId);
      if (source === null) {
        throw Object.assign(new Error('The steps it replayed are not at hand on this page: replay the session file again (Open… › Replay a session file here…).'), { code: 'history-replayed-steps-gone' });
      }
      return api.replay(source.open, { signal, onStep, mapping, choice: source.choice });
    },
    /** What the State section calls: every saved state of this browser. */
    savedStates: Object.freeze({
      /** Every saved state, most recently written first (`readSavedStates`, which rejects where they cannot be read); `current` marks this history's own. */
      async list({ late = null, pressed = false } = {}) {
        const marked = states => {
          const own = current?.autosave?.entryId ?? null;
          return states.map(state => ({ ...state, current: state.id === own }));
        };
        return marked(await readSavedStates(store, { locks, pressed, late: late === null ? null : states => late(marked(states)) }));
      },
      /**
       * The listed states of the dataset shown, as far as they say so by themselves: kept under its id, or of
       * the same cells and genes (`session/same-cells.js` `datasetsOfHeadersAgree`). Nothing of the file is read:
       * where the header waits for the cells' names (`headerReadsNames`), those kept under the dataset's id until it is there.
       */
      async ofShown() {
        if (current === null) return [];
        const { dataset, autosave } = current;
        const [states, here] = await Promise.all([api.savedStates.list(), autosave?.headerTaken({ wait: !headerReadsNames() }) ?? null]);
        return states.filter(state => state.dataset.ids.includes(dataset.id)
          || (here !== null && state.header !== null && datasetsOfHeadersAgree(state.header, here) === true));
      },
      /**
       * Whether a listed state is of the dataset shown, however either was opened: of as many genes, and of the cells
       * it holds, whichever are open. Where they are not the open ones they are read from the file.
       *
       * @param {{header: object|null}} state - One of `list`
       */
      async isOfShown(state) {
        if (current === null || state.header === null || cellsHere === null || !genesHere(state.header)) return false;
        // What cannot be read is not confirmed.
        return cellsHere(state.header).then(({ same }) => same, () => false);
      },
      /**
       * Open one to continue it: its dataset first, then its history (the
       * session controls' `openSavedState`). Resolves `{opened, problem,
       * code}`: when it was not opened, why, unless that was said where it
       * happened.
       */
      open: (id, { heavy = null, signal = null } = {}) => openFromList(id, { heavy, signal }),
      /** The source of one saved state, for the opener (`openSavedState`). */
      read: id => openSavedState(id, store),
      /** Replay one on the dataset shown, in a new history linked to it (`replay`). */
      replay: (id, options = {}) => api.replay(() => openSavedState(id, store), { ...options, choice: { saved: id } }),
      rename: (id, name) => renameSavedState(id, name, store),
      /** Remove one saved state (`removeSavedStates`, which has an autosave out of room write again). */
      remove: id => removeSavedStates([id], store, { locks }),
      /**
       * Keep the history as it is now as a named saved state of this browser,
       * beside the autosave (`history.save`): the whole history (every
       * history), the current state only or the steps only
       * (`share-scope.js`), its analysis results kept or left out. Changes
       * made while recording was paused become one step first. Resolves to
       * `{id, name, content, bytes, steps}`.
       *
       * @param {string|null} name - the dataset's name and the time when null
       * @param {{content?: 'history'|'state'|'steps', results?: 'include'|'recompute', signal?: AbortSignal|null}} [options] -
       *   `signal` stops it until its write begins: a write begun is kept, and says so
       */
      async saveAs(name, { content = 'history', results = 'include', signal = null } = {}) {
        const owned = current;
        if (owned === null || owned.history.active === null) throw Object.assign(new Error(`${NO_DATASET_OPEN} A saved state is of a dataset's history: open its dataset first.`), { code: 'no-dataset-open' });
        const { history } = owned;
        await history.settlePaused({ origin: 'user' });
        await history.reconcile();
        const at = now();
        const exact = name === null
          ? `${owned.dataset.name ?? 'History'} ${new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`
          : String(name).trim();
        if (exact.length === 0) throw new ContractError('saved-state-name', 'A saved state needs a name');
        /** @type {ReturnType<typeof history.readWhole>} */
        let reading;
        // The history whole, in memory while it is kept (an array its pool keeps in storage is read once for it), taken
        // with the fields its state uses, as a session file takes them (`SessionSerializer.writeShare`).
        const taken = await header(() => { reading = history.readWhole(); });
        const whole = await reading;
        try {
          const shared = await shareHistory({
            snapshot: whole.snapshot, shown: whole.shown, valueOf: whole.valueOf,
            choice: { ...SAVE_DEFAULTS, chats: true, content, results }, catalog: getActionCatalog(),
            newHistoryId: () => `t-${createOpaqueId()}`, now: at,
          });
          const app = await stamp();
          throwIfAborted(signal);
          const saved = await keepAsSavedState({
            history: shared.history, valueOf: shared.valueOf, content: shared.scope.content,
            header: { ...taken, createdAt: shared.createdAt(taken.createdAt), source: shared.keepSource ? taken.source : null },
            dataset: { id: owned.dataset.id, name: owned.dataset.name }, name: exact, createdAt: at, updatedAt: at,
            chrome: pageChrome(), app, scopeCells, inFile: owned.autosave?.holdsAll(whole.savePoint) ?? false,
          }, store);
          api.markSaved(writtenDown(shared, { history, whole }));
          if (computedRefs !== null && current === owned) void computedRefs.keep(saved.id, history, { content: shared.scope.content });
          if (ownFileRefs !== null) void ownFileRefs.keep(saved.id, shared.library);
          return { ...saved, name: exact, content: shared.scope.content };
        } finally {
          whole.release();
        }
      },
      subscribe: listener => onSavedStatesChange(listener),
    }),
    destroy() {
      stopSettings();
      if (getSavedHistories() === api.savedStates) setSavedHistories(null);
      return api.retire();
    },
  };
  setSavedHistories(api.savedStates);
  return api;
}

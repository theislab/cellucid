/**
 * @fileoverview Loading a session file, and the opening of a saved state.
 *
 * Writing one is the history's action (`history.share`, the State panel's
 * Save… dialog: `ui/modules/state/share-dialog.js`). Loading one (the
 * Session's Open… › Open a session file…), and opening a saved
 * state of this browser (`openSavedState`: the State section's list, the
 * Continue offer), take one path: the session's own dataset is opened first
 * (its source, its cells), then its history is loaded. Outcomes are said on
 * `NotificationCenter`.
 *
 * @module ui/modules/session-controls
 */

import { notices } from '../../../utils/notices.js';
import { beginOpening } from '../../../data/opening-progress.js';
import { describeOpeningFailure, LINK_SESSION_UNREAD } from './dataset-connections.js';
import { describeLoadFailure, describeSessionDataset } from '../../session/session-serializer.js';
import {
  describeDatasetSourceRecord
} from '../../session/dataset-source-record.js';
import { recordedCells } from '../../session/cell-subset-record.js';
import { localHostOf, openingTitleOf, readLinkedSession, savedOn } from '../../session/linked-session.js';
import { downloadOfLink } from './linked-session-card.js';
import { HEAVY_MS } from '../../agent/presence/permissions.js';
import { countNoun, formatCount, formatDuration } from '../../../utils/format-units.js';
import { getProviderRegistry } from '../../../data/sources/registry.js';
import { cancellationKind, cancelled, isCancellation, onAbort } from '../../../utils/abort.js';
import { failureDetails, isReported } from '../../../utils/errors.js';
import { upperFirst } from '../../../utils/text-case.js';
import { promiseWithResolvers } from '../../../utils/promise-resolvers.js';

/** A linked session that did not open, stopped or replaced, with nothing to say of it. */
const NOTHING_OPENED = Object.freeze({ outcome: 'none', waits: null, notRestored: null, name: null, dataset: null, problem: null });

/** The page's session file opener (`initSessionControls`), or null on a page without one. */
let pageSessionFileOpener = null;

function registerSessionFileOpener(opener) {
  pageSessionFileOpener = opener;
  return () => {
    if (pageSessionFileOpener === opener) pageSessionFileOpener = null;
  };
}

/**
 * Load a session file given to the page (dropped on it, chosen in Open… ›
 * File…) as the Session's Open… › Open a session file… loads one: its dataset opens when
 * another is shown, then its history is loaded beside the person's.
 *
 * @param {File} file
 * @returns {boolean} whether the page could take it (false: no session controls here)
 */
export function openSessionFile(file) {
  if (pageSessionFileOpener === null) return false;
  void pageSessionFileOpener(file);
  return true;
}

/**
 * @param {object} options
 * @param {object} options.dom
 * @param {object|null} options.sessionSerializer
 * @param {{
 *   settled: boolean,
 *   whenSettled: () => Promise<void>,
 *   recordAction: () => number
 * }} options.datasetChanges
 *   The dataset-change coordinator. A session is restored onto the dataset
 *   it was saved from, so a session chosen while a dataset is loading waits
 *   for that load and is then applied to whatever dataset it produced.
 *   Choosing a session is also an action that decides the dataset: a slower
 *   connection the user started earlier must not replace it afterwards.
 * @param {(header: object) => Promise<boolean>} options.isDatasetShown
 *   Whether the dataset shown is the one the session of `header` was saved on, however it was opened
 *   (`session/same-cells.js` `datasetHere`).
 * @param {(record: object, options?: {name?: string|null}) => Promise<boolean>} options.openDatasetSource
 *   Opens the dataset a session file recorded; resolves whether it is open.
 * @param {{kept: (datasetId: string) => Promise<{name: string, kind: string, granted: boolean}|null>,
 *   reopen: (datasetId: string) => Promise<boolean>}} options.localFiles
 *   A dataset opened from this computer, by the handle this browser kept of
 *   it (`app/library/local-file-handles.js`): what is kept, and its reopen, which
 *   asks the person for leave to read it unless given (inside a click).
 * @param {() => ({digest: string, isSubset: boolean}|null)} options.currentCellIdentity
 *   The open dataset's cells (`data/cell-identity.js`), or null.
 * @param {(cellSubset: Object) => Promise<{shown: boolean, inPlace: boolean}>} options.reopenDataset
 *   Reads the open dataset again with the cells `cellSubset` asks for (a
 *   cell subset request, `data/cell-subset-policy.js`); resolves whether it
 *   is shown.
 * @param {((genes: {cells: number, order: Object|null, digest: string}|null) => Promise<void>)|undefined} options.restoreGeneSample
 *   Reads genes for the open cells a session read them for (its `genes`,
 *   `session/cell-subset-record.js`), once its cells are open.
 * @param {{read: (id: string) => Promise<object>, load: (source: object, options?: {heavy?: Function|null, signal?: AbortSignal|null}) => Promise<void>}|null} [options.savedStates]
 *   The saved states of this browser (`app/history/dataset-history.js`):
 *   a saved state's source (`autosave.js` `openSavedState`), and its load
 *   into the shown history.
 * @param {{card: ReturnType<typeof import('./linked-session-card.js').initLinkedSessionCard>,
 *   show: ReturnType<typeof import('../../history/dataset-history.js').createDatasetHistories>['showLinked'],
 *   keeps: boolean, holdAddress: (locator: string) => () => void, clearAddress: () => void,
 *   pickLocal: (kind: 'file'|'folder') => Promise<object|null>, openLocalPick: (pick: object) => Promise<boolean>,
 *   replay: (source: object) => Promise<void>, onDatasetChange: (listener: () => void) => void}|null} [options.linked]
 *   What a session a link opened needs beside the others (`openLinkedSession`): the card that says it; its load into a
 *   history that is not kept until the person adds to it, or, without `keeps`, at all; the page's address, which names it
 *   while it is shown as it came; the choice of the person's own copy of its data; its steps' replay; and every change
 *   of the dataset shown
 * @param {(() => Promise<void>|void)|undefined} options.onAfterLoad
 */
export function initSessionControls({
  dom,
  sessionSerializer,
  datasetChanges,
  isDatasetShown,
  openDatasetSource,
  localFiles,
  currentCellIdentity,
  reopenDataset,
  restoreGeneSample = async () => {},
  savedStates = null,
  holdHistoryOffers = null,
  linked = null,
  onAfterLoad,
}) {
  if (
    datasetChanges === null ||
    typeof datasetChanges !== 'object' ||
    typeof datasetChanges.settled !== 'boolean' ||
    typeof datasetChanges.whenSettled !== 'function' ||
    typeof datasetChanges.recordAction !== 'function'
  ) {
    throw new TypeError(
      'Session controls require the dataset-change coordinator.'
    );
  }
  if (holdHistoryOffers !== null && typeof holdHistoryOffers !== 'function') {
    throw new TypeError('Session controls holdHistoryOffers must be a function or null.');
  }
  if (
    typeof isDatasetShown !== 'function' ||
    typeof openDatasetSource !== 'function' ||
    typeof localFiles?.kept !== 'function' ||
    typeof localFiles?.reopen !== 'function' ||
    typeof currentCellIdentity !== 'function' ||
    typeof reopenDataset !== 'function'
  ) {
    throw new TypeError(
      'Session controls require the dataset identity and opener.'
    );
  }
  const { loadBtn: loadStateBtn } = dom || {};
  const lifecycleController = new AbortController();
  const activeOperations = new Set();
  let destroyed = false;
  let generation = 0;
  // The newest session file chosen. An older one still waiting for a dataset
  // is replaced by it, as a second pick replaces the first.
  let loadGeneration = 0;
  let destructionPromise = null;

  function ownsOperation(operationGeneration) {
    return !destroyed && generation === operationGeneration;
  }

  function listen(target, eventName, listener) {
    target.addEventListener(eventName, (...args) => {
      if (destroyed) return undefined;
      return listener(...args);
    }, { signal: lifecycleController.signal });
  }

  /** A session load (its dataset, then its history): tracked, and no offer to continue another history meanwhile. */
  function trackOperation(task) {
    holdHistoryOffers?.(task);
    activeOperations.add(task);
    void task.then(
      () => activeOperations.delete(task),
      () => activeOperations.delete(task)
    );
    return task;
  }

  /**
   * @param {string} message - One short sentence
   * @param {boolean} [isError]
   * @param {string} [details] - An error's technical text, folded under the
   *   message (the notification's Details)
   * @param {{title?: string, shortTitle?: string, line?: string}} [card] - For the failure of a job, its card's words
   * @returns {string|null} The notification's id; null once the controls are gone
   */
  function showSessionStatus(message, isError = false, details = '', card = {}) {
    if (destroyed) return null;
    return isError
      ? notices.error(message, { ...card, category: 'session', details })
      : notices.success(message, { category: 'session' });
  }

  /**
   * Hold a chosen session file until no dataset change is in flight. The wait
   * is announced, so a session chosen during a load is visibly queued rather
   * than appearing to do nothing.
   *
   * @param {number} operationGeneration
   * @param {number} sessionLoad
   * @returns {Promise<boolean>} Whether this file is still the one to restore.
   */
  async function awaitDatasetForSession(operationGeneration, sessionLoad) {
    // The session keeps the dataset it is applied to: a one-dataset
    // connection clicked earlier and answering later leaves it in place.
    datasetChanges.recordAction();
    if (datasetChanges.settled) return true;
    const notifications = notices;
    const waitingId = notifications.loading('Load the session', {
      category: 'session',
      state: 'Queued',
      notes: 'It loads once the dataset has finished opening.',
    });
    try {
      await datasetChanges.whenSettled();
    } finally {
      if (!destroyed) notifications.dismiss(waitingId);
    }
    return ownsOperation(operationGeneration) && sessionLoad === loadGeneration;
  }

  /**
   * Make the session's own dataset the open one when the file records where
   * it comes from and another dataset (or none) is open. A session saved on a
   * file or folder of this computer opens it from the handle this browser
   * kept of it: at once when the browser lets it be read, else on the
   * person's click on *Reopen <name>* (the browser asks only inside one),
   * after which the session is applied. With no handle kept, or a session
   * saved in a notebook, it is applied to whatever is open, and the restore
   * names the dataset (and file) it needs.
   *
   * @param {{describe: () => Promise<{header: object, name: string|null, source: object|null,
   *   cells: object|null, genes: object|null}>, load: () => Promise<void>}} session -
   *   a session file, or a saved state of this browser: which dataset it is
   *   of, and its load into the history
   * @param {number} operationGeneration
   * @param {number} sessionLoad
   * @param {{problem: string|null, code: string|null}|null} [why] - Told why
   *   when the dataset waits for the person (the offer to reopen a file of
   *   this computer, `code` `needs-person`): `problem`, one sentence for
   *   whoever asked for the opening
   * @returns {Promise<boolean>} Whether this session is still the one to restore.
   */
  async function prepareDatasetForSession(session, operationGeneration, sessionLoad, why = null) {
    const current = () =>
      ownsOperation(operationGeneration) && sessionLoad === loadGeneration;
    if (!await awaitDatasetForSession(operationGeneration, sessionLoad)) {
      return false;
    }
    const described = await session.describe();
    const { name, source } = described;
    if (!current()) return false;
    const shown = await isShown(described);
    if (!current()) return false;
    if (shown) return openSessionCells(described, current, why);
    if (source?.kind === 'file') {
      const kept = await localFiles.kept(source.dataset);
      if (!current()) return false;
      if (kept !== null && kept.granted) {
        const opened = await localFiles.reopen(source.dataset);
        return opened && current() && openSessionCells(described, current, why);
      }
      if (kept !== null) {
        offerLocalReopen(session, source.dataset, kept, operationGeneration, sessionLoad);
        if (why !== null) {
          why.problem = `It was saved on "${kept.name}", opened from this computer, which the browser lets only the person read again: `
            + `the page now offers them "Reopen ${kept.name}", after which it opens.`;
          why.code = 'needs-person';
        }
        return false;
      }
    }
    // Without a handle a local file cannot be opened from the session: the
    // restore names it when the open dataset is not the one the session was
    // saved on.
    if (source === null || source.kind === 'file') return true;
    // Shown by the opening progress; the source and the dataset change that
    // open it join this opening, and a failure is said where it happened:
    // the joined layer says how the opening ends (`saysOutcome: false`).
    const opening = beginOpening({
      title: `the session's dataset${typeof name === 'string' && name !== '' ? ` "${name}"` : ''} from ${describeDatasetSourceRecord(source)}`,
      saysOutcome: false
    });
    let opened = false;
    try {
      opened = await openDatasetSource(source, { name });
    } finally {
      if (opened) opening.end();
      else opening.dismiss();
    }
    // A source that could not be opened reported why where it failed.
    return opened && current() && openSessionCells(described, current, why);
  }

  /** Whether the dataset shown is the session's. One whose cells cannot be read is not known to be. */
  async function isShown({ header }) {
    try {
      return await isDatasetShown(header);
    } catch (error) {
      if (cancellationKind(error) !== null) throw error;
      return false;
    }
  }

  /**
   * Open the session's dataset with the cells it was saved on: a subsample's
   * exact cells (`cells`), or every cell when it recorded none. A dataset
   * open with other cells is read again first, so the session's per-cell
   * state lands on the cells it names; genes are read for the open cells
   * the session read them for (`genes`): in the reading's request, or, on
   * the cells already open, read for them now.
   *
   * @param {{header: object, cells: object|null, genes: object|null}} described -
   *   `describeSessionDataset`
   * @param {() => boolean} current - Whether this session is still the one to restore
   * @param {{problem: string|null, code: string|null}|null} [why] - Told why
   *   the cells could not be read, as the person was
   * @returns {Promise<boolean>} Whether this file is still the one to restore.
   */
  async function openSessionCells({ header, cells, genes }, current, why = null) {
    const open = currentCellIdentity();
    // Cells a session names are read from its own dataset alone: of another the restore says so.
    if (open === null || recordedCells(header).nObs !== open.nOriginal) return current();
    const wanted = cells === null ? null : cells.digest;
    if (wanted === null ? !open.isSubset : (open.isSubset && open.digest === wanted)) {
      await restoreGeneSample(genes);
      return current();
    }
    const sample = genes === null ? {} : { genes: genes.cells };
    // The cell order the sample's cells were first in (every cell's, or a
    // share's spread through a file in its own order).
    const order = genes?.order == null ? {} : { order: genes.order };
    const { shown, failure = null } = await reopenDataset(cells === null
      ? { mode: 'all', ...order, ...sample }
      : { mode: 'kept', spec: cells.spec, kept: cells.kept, ...order, ...sample });
    if (failure !== null && why !== null) Object.assign(why, { problem: failure, code: 'failed' });
    return shown === true && current();
  }

  /**
   * A session load that did not end in a restore: said once, unless the
   * restore's own progress already said it.
   *
   * @param {unknown} err
   */
  function reportLoadFailure(err) {
    // The reason is part of the text, so every engine logs the same words
    // (Firefox prints an Error argument as its name alone).
    console.error(`Failed to load state: ${err instanceof Error ? err.message : String(err)}`, err);
    // A restore that got as far as its own progress notification has
    // already shown this sentence, prefixed with what it was doing.
    // Announcing it again puts the identical text on screen twice.
    if (isReported(err)) return;
    const { message, details } = describeLoadFailure(err);
    lastLoadCard = showSessionStatus(upperFirst(message), true, details);
  }

  /** What the last session load left on the page while it may stand: the offer *Reopen <name>*, or why it failed. */
  let lastLoadCard = null;

  /** Another session is loaded: what the last one left to do or to know is answered, or asked again. */
  function letGoOfLastLoad() {
    if (lastLoadCard !== null) notices.dismiss(lastLoadCard);
    lastLoadCard = null;
  }

  /**
   * Offer *Reopen <name>* for the file or folder a session was saved on,
   * whose handle is kept but which the browser lets be read only once the
   * person allows it, in a click. The click reopens it, then applies the
   * session; until then nothing is applied, and a session chosen after this
   * one (`sessionLoad`) retires the offer.
   */
  function offerLocalReopen(session, datasetId, kept, operationGeneration, sessionLoad) {
    lastLoadCard = notices.show({
      type: 'info',
      category: 'session',
      message: `This session was saved on "${kept.name}", opened from this computer.`,
      duration: 0,
      action: {
        label: `Reopen ${kept.name}`,
        run: () => {
          lastLoadCard = null;
          if (!ownsOperation(operationGeneration) || sessionLoad !== loadGeneration) return;
          const reopenLoad = ++loadGeneration;
          void trackOperation((async () => {
            try {
              // Opened another way since the offer: only the session is left.
              if (!await isShown(await session.describe()) && !await localFiles.reopen(datasetId)) return;
              if (!ownsOperation(operationGeneration) || reopenLoad !== loadGeneration) return;
              if (!await prepareDatasetForSession(session, operationGeneration, reopenLoad)) return;
              await session.load();
              if (!ownsOperation(operationGeneration)) return;
              if (typeof onAfterLoad === 'function') await onAfterLoad();
            } catch (err) {
              if (!ownsOperation(operationGeneration)) return;
              if (cancellationKind(err) === 'user' || cancellationKind(err) === 'superseded') return;
              reportLoadFailure(err);
            }
          })());
        }
      }
    });
  }

  /**
   * Load a session file: `file` (dropped on the page, chosen in Open… ›
   * File…), or, when null, the one the person picks now (the Session's Open… › Open a
   * session file…). Its dataset opens first when another is shown (its
   * source, its cells), then its history is loaded beside the person's.
   * @param {File|null} file
   */
  function loadSessionFile(file) {
    // IMPORTANT:
    // File pickers must be opened synchronously in the click handler (without
    // awaiting other work) or some browsers will block the dialog.
    const operationGeneration = generation;
    letGoOfLastLoad();
    let sessionLoaded = null;
    const operation = (async () => {
      try {
        const picked = await sessionSerializer.loadSessionFromFile({
          file,
          beforeRestore: chosen => {
            leaveLinked();
            return prepareDatasetForSession(
              sessionLoaded = sessionFile(chosen),
              operationGeneration,
              ++loadGeneration
            );
          }
        });
        if (!picked || !ownsOperation(operationGeneration)) return;
        // The restore published its own outcome ("Session fully restored.")
        // on its progress notification; announcing it again is a duplicate.
        if (sessionLoaded !== null && typeof onAfterLoad === 'function') await onAfterLoad();
      } catch (err) {
        if (!ownsOperation(operationGeneration)) return;
        reportLoadFailure(err);
      }
    })();
    return trackOperation(operation);
  }

  if (loadStateBtn && sessionSerializer) {
    listen(loadStateBtn, 'click', () => loadSessionFile(null));
  }
  // A session file dropped on the page or chosen in the Dataset's Open… › File… loads as the Session's Open… loads one.
  const unregisterSessionFiles = sessionSerializer ? registerSessionFileOpener(file => loadSessionFile(file)) : () => {};

  /** A session file as a session to open: its dataset from its manifest, its load. */
  function sessionFile(file) {
    return {
      describe: () => sessionSerializer.readSessionDataset(file),
      load: () => sessionSerializer.restoreFromBlob(file),
    };
  }

  /**
   * Load a session file the program that opened this viewer gives it
   * (`viewer.load_session()` in Python and its like in R, an agent's
   * `cellucid_open`): as the person's Open…, the cells it was saved on are
   * opened first. It opens no other dataset, since that program and its agent
   * work on the one shown: a session of another is refused by its load.
   *
   * @param {File} file
   * @returns {Promise<void>} Throws why it was not loaded, for whoever gave
   *   it; a cancellation where another session took its place or the reading
   *   of its cells was stopped
   */
  function loadHostSession(file) {
    const operationGeneration = generation;
    leaveLinked();
    const sessionLoad = ++loadGeneration;
    const current = () => ownsOperation(operationGeneration) && sessionLoad === loadGeneration;
    const session = sessionFile(file);
    return trackOperation((async () => {
      const why = { problem: null, code: null };
      let ready = await awaitDatasetForSession(operationGeneration, sessionLoad);
      if (ready) {
        const described = await session.describe();
        // Of another dataset the load says so, and the cells open here stay as they are.
        ready = current() && (!await isShown(described) || await openSessionCells(described, current, why));
      }
      if (why.problem !== null) throw Object.assign(new Error(why.problem), { code: 'session-cells-unread' });
      if (!ready) throw cancelled('superseded', 'Another session was opened in its place, or the reading of its cells was stopped.');
      await session.load();
      if (ownsOperation(operationGeneration) && typeof onAfterLoad === 'function') await onAfterLoad();
    })());
  }

  /** A saved state not opened, why said where it happened (or replaced by a newer choice). */
  const NOT_OPENED = Object.freeze({ opened: false, problem: null, code: null });

  /**
   * Open a saved state of this browser (the Session's Open…, the Continue offer, My
   * datasets, an agent's `history.saved.open`): its dataset first, as a
   * session file's (its source, its cells), then its history. A failure is
   * said once, on the page; the outcome also says why to whoever asked
   * (`problem`), unless it was said where it happened (the opening's own
   * progress) or a newer choice replaced it (`problem` null). `code`: why in
   * a word: `needs-person` (the page offers the person to reopen its file),
   * `canceled`, `failed`, or null. `notRestored`: opened, the parts it could
   * not restore in the words the person was told (`describeUnrestored`), or
   * null when every part was. `saysRestored`: whether the page says that all
   * of it was restored (not where it is part of the dataset's opening:
   * `dataset-history.js` `goOnWith`).
   *
   * @param {string} id
   * @returns {Promise<{opened: boolean, problem: string|null, code: 'needs-person'|'canceled'|'failed'|null, notRestored?: string|null}>}
   */
  function openSavedState(id, { heavy = null, signal = null, saysRestored = true } = {}) {
    if (savedStates === null) return Promise.reject(new Error('Saved states are not available on this page.'));
    const operationGeneration = generation;
    letGoOfLastLoad();
    leaveLinked();
    const sessionLoad = ++loadGeneration;
    return trackOperation((async () => {
      try {
        const source = await savedStates.read(id);
        const session = {
          describe: async () => describeSessionDataset(source.header),
          // `signal`: an agent's Stop (`history.saved.open`) stops the history's restore.
          load: () => savedStates.load(source, { heavy, signal, saysRestored }),
        };
        const why = { problem: null, code: null };
        if (!await prepareDatasetForSession(session, operationGeneration, sessionLoad, why)) return { opened: false, ...why };
        const loaded = await session.load();
        if (!ownsOperation(operationGeneration)) return NOT_OPENED;
        if (typeof onAfterLoad === 'function') await onAfterLoad();
        // The parts it could not restore, as the person was told, or null.
        return { opened: true, problem: null, code: null, notRestored: loaded?.notRestored ?? null };
      } catch (err) {
        if (!ownsOperation(operationGeneration)) return NOT_OPENED;
        if (cancellationKind(err) === 'user') return { opened: false, problem: 'Its loading was canceled.', code: 'canceled' };
        if (cancellationKind(err) === 'superseded') return NOT_OPENED;
        reportLoadFailure(err);
        const { message } = describeLoadFailure(err);
        return { opened: false, problem: upperFirst(message), code: 'failed' };
      }
    })());
  }

  /**
   * The session a link opened that the card speaks of: `phase` is `opening` while the page works on it, `waiting`
   * while its data wait for the person, `shown` once it is put back.
   * @type {{session: import('../../session/linked-session.js').LinkedSession, phase: 'opening'|'waiting'|'shown',
   *   onDataset: () => void, stop: () => void, waits: string|null, notRestored: string|null}|null}
   */
  let linkedOpen = null;

  /**
   * The link's session is spoken of no more. The page's address goes on naming it until another dataset is shown.
   * @param {Promise<unknown>} [read] - Settles once its file is read no more
   */
  function closeLinked(read = Promise.resolve()) {
    if (linkedOpen === null) return;
    const { session, stop } = linkedOpen;
    linkedOpen = null;
    stop();
    void read.then(() => session.close());
    linked.card.hide();
  }

  /** Another session, history or dataset is shown, or the person wants this one not: it leaves the page's address too. */
  function leaveLinked() {
    if (linkedOpen === null) return;
    closeLinked();
    linked.clearAddress();
  }
  linked?.onDatasetChange(() => linkedOpen?.onDataset());

  /**
   * How far a linked session came. `waiting`: the card asks the person; `none`: it did not open, which was said where it
   * happened. `waits`: what the card asks, also of one shown (results it left out); `notRestored`: what of it could not
   * be put back, as the person was told.
   * @typedef {{outcome: 'shown'|'waiting'|'none', waits: string|null, notRestored: string|null}} LinkedOutcome
   */

  /**
   * Show the session a link names (`?session=`, the address box, an agent's
   * `session.open`), somebody else's file: its dataset opens first, as a
   * session file's does, then its history, which is shown and not kept until
   * the person adds to it. What a session chosen by hand does at once waits
   * here for a press, on the card: data on this computer or its network, long
   * computing its first view needs, results it left out, steps to run. Data
   * the page cannot open itself (a file of somebody's computer, a notebook)
   * wait for the person's own copy: whichever way a dataset of the same cells
   * is opened, the session is put back on it.
   *
   * @param {import('../../session/linked-session.js').LinkedSession} session - `readLinkedSession`
   * @param {{dataNamed?: boolean, opening?: {end: () => void, dismiss: () => void}|null}} [options] - `dataNamed`: the
   *   link says where the data lie too, and they are open: the session's own word on it is not asked; `opening`: the
   *   opening under way for it (`beginOpening`), which its dataset's joins: ended here once the data are open, let go
   *   when the card asks
   * @returns {Promise<LinkedOutcome>}
   */
  function openLinkedSession(session, { dataNamed = false, opening = null } = {}) {
    if (linked === null) return Promise.reject(new Error('A session\'s link cannot be opened on this page.'));
    const { card } = linked;
    const { described } = session;
    const operationGeneration = generation;
    letGoOfLastLoad();
    leaveLinked();
    const sessionLoad = ++loadGeneration;
    const settled = linked.holdAddress(session.locator);
    const own = linkedOpen = { session, phase: 'opening', onDataset, stop: settled, waits: null, notRestored: null };
    const current = () => ownsOperation(operationGeneration) && sessionLoad === loadGeneration && linkedOpen === own;
    /** The person agreed to what it runs: nothing of it is asked for again. */
    let agreed = false;
    /** Settles once the card asks the person something: whoever opened the link waits no longer. */
    const asked = promiseWithResolvers();
    card.show(session);

    const asSession = {
      describe: async () => described,
      load: () => linked.show(() => sessionSerializer.restoreFromBlob(session.source, { askFirst }), { keeps: linked.keeps }),
    };

    /** What waits for the person, on the card; null: nothing does. */
    function say(line) {
      own.waits = line?.text ?? null;
      card.waits(line);
    }

    /** The card waits for a press, which goes on with `run`. */
    function wait(line) {
      own.phase = 'waiting';
      opening?.dismiss();
      say(line);
      asked.resolve('waiting');
      return 'waiting';
    }

    /** Work before its first view is asked for with its time; what is quick, or not known to be long, is done as for any session. */
    function askFirst(estimate) {
      if (agreed || !(Number.isFinite(estimate?.ms) && estimate.ms >= HEAVY_MS)) return Promise.resolve();
      asked.resolve('waiting');
      return new Promise(resolve => {
        say({
          text: `First view: about ${formatDuration(estimate.ms)}`,
          action: 'Compute',
          title: `The file does not hold all it shows first. This browser ${estimate.what}.`,
          run: () => {
            agreed = true;
            say(null);
            resolve();
          },
        });
      });
    }

    /** One press or change of the dataset taken up: the session is worked on again, its failure said once. */
    function goOn(task) {
      own.phase = 'opening';
      say(null);
      letGoOfLastLoad();
      return trackOperation((async () => {
        try {
          return await task();
        } catch (error) {
          if (!current()) return 'none';
          say(null);
          if (cancellationKind(error) !== null) {
            leaveLinked();
            return 'none';
          }
          reportLoadFailure(error);
          if (error?.code === 'session-other-dataset') return waitForItsCells();
          return wait({ text: 'It was not put back', action: 'Try again', run: () => void goOn(open) });
        }
      })());
    }

    /** Open its data, then put it back. `asked`: the person agreed to read a place on this computer or its network. */
    async function open({ asked = false } = {}) {
      if (!await isShown(described) && !dataNamed) {
        if (!current()) return 'none';
        const { source } = described;
        if (source === null || source.kind === 'file') {
          const kept = source === null ? null : await localFiles.kept(source.dataset);
          if (!current()) return 'none';
          if (kept === null || !kept.granted) return waitForCopy(kept);
          if (!await localFiles.reopen(source.dataset) || !current()) return current() ? waitForCopy(kept) : 'none';
        } else {
          const host = asked ? null : localHostOf(source, session.locator);
          if (host !== null) {
            return wait({
              text: `Its data: ${host}`,
              action: 'Open them',
              title: `The session reads its data from ${host}, on this computer or its network, and only once you say so.`,
              run: () => void goOn(() => open({ asked: true })),
            });
          }
          if (!await prepareDatasetForSession(asSession, operationGeneration, sessionLoad)) {
            // Its data did not open, as was said where it happened: the address keeps the link, to try again.
            if (current()) closeLinked();
            return 'none';
          }
        }
      }
      return putBack();
    }

    /** Its dataset is open, or what is open is not it, which the restore says. */
    async function putBack() {
      if (!current()) return 'none';
      if (await isShown(described) && !await openSessionCells(described, current)) return 'none';
      if (session.stepsOnly) {
        return wait({
          text: 'It holds steps, to run here',
          action: 'Run them',
          title: 'The session was saved as its steps only: what it shows is computed here, step after step.',
          run: () => {
            agreed = true;
            void goOn(restore);
          },
        });
      }
      return restore();
    }

    async function restore() {
      opening?.end();
      const { loaded, ownWork, onWork } = await asSession.load();
      if (!current()) return 'none';
      own.notRestored = loaded?.notRestored ?? null;
      own.phase = 'shown';
      settled();
      const stopHearing = onWork(() => linked.clearAddress());
      own.stop = () => {
        settled();
        stopHearing();
      };
      card.own(ownWork === null ? null : {
        text: `Your work of ${ownWork.day} is kept`,
        action: 'Continue',
        title: `Your own work of ${ownWork.when}: ${ownWork.what}${ownWork.name === null ? '' : ` on ${ownWork.name}, which has the same cells`}. This session changes nothing of it.`,
        run: () => void openSavedState(ownWork.id),
      });
      const leftOut = loaded?.leftOut ?? [];
      if (leftOut.length > 0) {
        const ms = await sessionSerializer.leftOutMs(leftOut);
        if (!current()) return 'none';
        say({
          text: `${formatCount(leftOut.length)} left out${ms === null ? '' : ` · about ${formatDuration(ms)}`}`,
          action: 'Compute',
          title: `${countNoun(leftOut.length, 'Result', 'Results')} left out of the file, computed in this browser: ${leftOut.map(entry => entry.title).join(', ')}.`,
          run: () => {
            say(null);
            void trackOperation(sessionSerializer.computeLeftOut().catch(reportLoadFailure));
          },
        });
      }
      if (typeof onAfterLoad === 'function') await onAfterLoad();
      return 'shown';
    }

    /** Its data are a file of somebody's computer, or were a notebook's: the person's own copy of them is asked for. */
    function waitForCopy(kept) {
      const { source } = described;
      return wait(kept !== null && kept !== undefined ? {
        text: 'You opened its data here',
        action: 'Reopen',
        title: `It was saved on ${kept.name}, which you opened in this browser.`,
        run: () => void goOn(async () => {
          if (!await localFiles.reopen(source.dataset)) return waitForCopy(null);
          return putBack();
        }),
      } : {
        text: 'Open your copy of its data',
        action: 'Choose…',
        title: 'Open your copy of its data: choose it here, drop it on the page, or open its address. The session is then shown on it.',
        run: () => {
          // The browser opens its dialog only inside the press.
          const picking = linked.pickLocal('file');
          void goOn(async () => {
            const pick = await picking;
            if (pick === null || !await linked.openLocalPick(pick)) return waitForCopy(null);
            return putBack();
          });
        },
      });
    }

    /** What is open is of other cells: its steps can run here all the same, and its own data still bring it back. */
    function waitForItsCells() {
      return wait({
        text: 'Saved on other cells',
        action: 'Replay its steps',
        title: 'Run its steps on this dataset, by name, in a history of your own. Open the data it was saved on to see it as it is.',
        run: () => {
          closeLinked(linked.replay(session.source));
          linked.clearAddress();
        },
      });
    }

    /** Another dataset is shown: the one it waits for, or one that takes its place. */
    function onDataset() {
      if (own.phase === 'opening') return;
      if (own.phase === 'shown') {
        leaveLinked();
        return;
      }
      void goOn(async () => {
        await datasetChanges.whenSettled();
        if (!current()) return 'none';
        if (await isShown(described)) return putBack();
        if (!current()) return 'none';
        return currentCellIdentity() === null ? waitForCopy(null) : waitForItsCells();
      });
    }

    return Promise.race([goOn(open), asked.promise]).then(outcome => ({ outcome, waits: own.waits, notRestored: own.notRestored }));
  }

  /** The session's link being read (`openSessionAddress`): a newer one takes its place. @type {AbortController|null} */
  let linkRead = null;

  /**
   * Open the session at an address the person typed, or agreed to: its start
   * is read under a card of its own, then it is shown (`openLinkedSession`).
   *
   * @param {string} input
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<LinkedOutcome & {name: string|null, dataset: string|null, problem: string|null}>} `name`,
   *   `dataset`: the session's and the dataset's it was saved on; `problem`: why nothing of it could be read, which was
   *   said here
   */
  async function openSessionAddress(input, { signal = null } = {}) {
    const operationGeneration = generation;
    linkRead?.abort(cancelled('superseded', 'Another session was asked for.'));
    const reading = linkRead = new AbortController();
    const stopFollowing = onAbort(signal, () => reading.abort(signal.reason));
    const opening = beginOpening({
      title: `the session at ${getProviderRegistry().publicFormOf(input)}`,
      step: 'Reading the session',
      onCancel: () => reading.abort(cancelled('user', 'The session was not opened.')),
      saysOutcome: false,
    });
    try {
      const session = await readLinkedSession(input, { signal: reading.signal, progress: opening });
      if (!ownsOperation(operationGeneration) || reading.signal.aborted) {
        session.close();
        return NOTHING_OPENED;
      }
      opening.rename(openingTitleOf(session));
      return { ...await openLinkedSession(session, { opening }), name: session.name, dataset: savedOn(session.described), problem: null };
    } catch (error) {
      if (reading.signal.aborted || isCancellation(error)) return NOTHING_OPENED;
      const problem = describeOpeningFailure(LINK_SESSION_UNREAD, error, { withoutLink: false }).summary;
      const action = downloadOfLink(input, error);
      notices.error(problem, { ...failureDetails(error), ...(action === null ? {} : { action }), category: 'session' });
      return { ...NOTHING_OPENED, problem };
    } finally {
      stopFollowing();
      opening.dismiss();
      if (linkRead === reading) linkRead = null;
    }
  }

  function destroy() {
    if (destructionPromise !== null) return destructionPromise;
    linkRead?.abort(cancelled('superseded', 'The session controls are gone.'));
    closeLinked();
    destroyed = true;
    generation += 1;
    unregisterSessionFiles();
    lifecycleController.abort();
    const ownedOperations = [...activeOperations];
    destructionPromise = Promise.allSettled(ownedOperations).then(() => {});
    return destructionPromise;
  }

  return { showSessionStatus, openSavedState, loadHostSession, openLinkedSession, openSessionAddress, destroy };
}

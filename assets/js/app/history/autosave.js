/**
 * @fileoverview The history kept in this browser as it is made, and the
 * saved states: the autosave of each dataset's history and the named saves
 * the person makes on top.
 *
 * - **Every change, as it is made** (`createAutosave`): the write of each
 *   change of the history starts within a task of it, to this browser's
 *   IndexedDB (`autosave-store.js`, database `cellucid-history`), and holds
 *   only what changed: the steps an event names (a new step and its
 *   parent; the steps a delete rewrote, and those it removed), the history's
 *   own record (its head, branches, groups, notes, recording switch and
 *   paused draft), the turns and journal entries that changed, the messages
 *   of a conversation that are new, each value, part and array once (cell
 *   sets in the session file's cell-set encoding), and the cells of each
 *   scope a computed result it names ran on (`scopes`), so the result can be
 *   computed again wherever the saved state opens. The saved state's record
 *   goes last, all in one transaction: a crash or a closed tab loses nothing
 *   written, and a write a crash interrupts is not kept at all. What a
 *   person can lose is the change of the last moments: one whose write was
 *   still being prepared (its values digested) when the
 *   page went, some milliseconds after it was made; once the write is
 *   handed to the browser it is kept, whole, whatever becomes of the page
 *   (`utils/indexed-db-database.js`). A page that is left retires the
 *   autosave, which writes what is left if the browser gives it the time
 *   (`retire`); nothing can make it. A write waits for no read of the
 *   dataset: it is made with the header, the fields and the scopes' cells
 *   last taken (`takeHeader`, `cellsRead`), and the saved state's record is
 *   written again when what is read meanwhile differs. Only the first waits, for there is no header
 *   before it. A history is
 *   kept once it holds something of the person's ({@link keepsContent}): a
 *   step, a conversation, a note, another history, a paused draft, a loaded
 *   history; one that only opened writes nothing.
 * - **Paused draft**: while recording is paused the history's
 *   record keeps what differs from its head (`History.paused.draft`) and its
 *   values are written, so after a crash Continue brings the changes back
 *   (as one step once recording resumes).
 * - **Continue where you left off** (`offerContinue`): when a dataset opens
 *   whose autosave holds something, a notification offers to continue it
 *   (Continue) or not to be asked about it again (Start fresh). It is never
 *   loaded by itself, and goes when the saved state it offers is removed, in
 *   this tab or another. A history continued keeps writing into the same saved
 *   state. An autosave is found by its dataset's id, which another object
 *   can share (an in-memory AnnData re-clustered keeps its default id): the
 *   record keeps the fields its state uses (`fields`,
 *   `session-context.js` `describeRequiredFields`), and the offer, shown at
 *   once, says which of them the dataset shown lacks or holds other
 *   categories of as soon as they are read.
 * - **Somebody else's history** (`holdUntilWork`): one a link opened is not
 *   the person's to keep. Nothing of it is written until they add to it; then
 *   it is kept as any other, as a saved state of its own.
 * - **One page writes a saved state**. The page holds a Web Lock on
 *   the saved state it writes (`cellucid-history/<id>`). Continuing one
 *   another tab holds opens a copy here instead (a new saved state), and the
 *   offer says so first. The store refuses a write from a page that is not
 *   the saved state's writer any more (`SavedStateTaken`), so even without
 *   Web Locks two tabs never mix their steps: the page that lost it keeps
 *   its history as a copy.
 * - **Across tabs** (`BroadcastChannel('cellucid-history')`): a write, a
 *   rename and a removal in one tab update the lists of the others, and a
 *   removal has an autosave out of room write again in any of them.
 * - **Removed while a tab writes it** (`removeSavedStates` with `whenFree`):
 *   it is marked where every kept thing in use is (`data/kept/room.js`
 *   `goesOnceFree`) and goes once no page holds it, before any list or
 *   offer (`savedStatesLeaving`). The page that wrote it writes it no more:
 *   its history goes on as a new one from what is shown, kept as a saved
 *   state of its own, and the one removed is in that page's Recently deleted
 *   until it closes, or is the person's again once they take it back
 *   (`goOnApart`). So what is done after a removal is kept, and never brings
 *   back what was removed.
 * - **Named saves** (`keepAsSavedState`, through `dataset-history.js`
 *   `saveAs` and My datasets' import): what a save chose of a history (the
 *   whole history, the current state only or the steps only), kept under a
 *   name beside the autosave; it does not change afterwards.
 * - **Saved states** (`listSavedStates`, `openSavedState`, `renameSavedState`,
 *   `removeSavedStates`, `onSavedStatesChange`): every autosave and named save
 *   of this browser, what the State section and the Stored dialog list.
 * - **Room**: the browser's figures for the site's storage, and its promise
 *   to keep it when the disk runs low, are the Stored dialog's
 *   (`data/anndata/transcode/space.js` `keptStoragePlace`,
 *   `keepKeptStoresWhenSpaceIsLow`): the promise covers the whole site, saved
 *   states included. A write the browser
 *   refuses for room pauses the autosave and says so once (`onQuotaExceeded`);
 *   any removal of saved states, wherever it is made (the Stored dialog, My
 *   datasets, Saved states, another tab), resumes it, and it writes
 *   everything again.
 * - **A write that fails** for any other reason (another tab holds the
 *   store, a disk error) is told (`onWriteFailed`), and the next change
 *   writes everything again.
 * - **A store that gives no answer yet** has refused nothing: it is told as
 *   that, and everything is written once it answers, with no change to wait
 *   for, also when the dataset has been replaced meanwhile (`retire`).
 * - Off (`history-settings.js` `autosave`), nothing is written; switched on
 *   again, everything is.
 * - **Whether a step made now is kept** is one answer (`notKeeping`: null, or
 *   why not), what the question about work not kept rests on
 *   (`dataset-history.js` `unkept`).
 *
 * Nothing leaves this browser; a browser that keeps no IndexedDB keeps no
 * saved state, and every listing is then empty.
 *
 * **What it reads of the history** (`history.js`): `allHistories()` (live
 * histories, those in Recently deleted included: the model's `History`
 * fields, `steps`, `branches`, `groups` and `turns` as maps by id, `chats` a
 * map), `active`, `pool.shape` and `pool.arrayNow`, `reconcile`,
 * `snapshot()` (a named save) and `subscribe`, whose events say what changed:
 * `step {history, steps}`, `moved {history}`, `edited {history, op, journal,
 * steps, removed, journalRemoved}`, `history {history}`, `loaded`, `replayed {history}`,
 * `recording {history}` (also as the paused draft changes) and `chat
 * {history, conversation}`.
 *
 * @module app/history/autosave
 */

import { createOpaqueId } from '../../utils/opaque-id.js';
import { takeFreeLock } from '../../data/kept/locks.js';
import { goesOnceFree, isRefusedForRoom, largestKept, leavingPaths, registerKeptPlace } from '../../data/kept/room.js';
import { PLACES, placePath } from '../../words/place-names.js';
import { parseArrayDigest, partJoiner, skeletonArrays, skeletonParts, splitValue, verifyArray } from './value-parts.js';
import { everyStep, storedJournalEntry, storedStep } from './step-records.js';
import { stepHashes } from './tree.js';
import { ARRAY_KEY, hashShape, hashValue, typedArrayDigest } from './value-pool.js';
import { recordFields } from './model.js';
import { HISTORY_DATABASE, SAVED_STATE_SCHEMA, SavedStateGone, SavedStateRecordsGone, SavedStateTaken, deadPools, defaultHistoryStore, poolLockName } from './autosave-store.js';
import { historySettings } from './history-settings.js';
import { COMPUTED, NO_PAGE_CHROME, assertPageChrome, computedHashes, decodeArray, encodeArray, scopesOfComputed, valuesAtStep } from '../session/history-file.js';
import { describeRequiredFieldChanges } from '../session/session-context.js';
import { cellsApart, cellsOfHeadersAgree, cellsOfHeadersApart, contentKeyOf, datasetsOfHeadersAgree } from '../session/same-cells.js';
import { sameJson } from '../utils/same-json.js';
import { formatBytes, formatCountOf, formatDay } from '../../utils/format-units.js';
import { createListenerSet } from '../../utils/listener-set.js';
import { STORAGE_SILENT, saysWhatToDo, storageSilent } from '../../utils/indexed-db-open.js';
import { askDatabase, askOnPress, askStorage } from '../../utils/storage-wait.js';
import { ContractError } from '../../utils/errors.js';

const listeners = createListenerSet('the saved states');
/** The autosaves of this page, so any removal of saved states has one out of room write again. */
const liveAutosaves = new Set();
const CHANNEL_NAME = 'cellucid-history';
let channel;

function broadcastChannel() {
  if (channel === undefined) {
    channel = typeof globalThis.BroadcastChannel === 'function' ? new globalThis.BroadcastChannel(CHANNEL_NAME) : null;
    // Outside a page (Node), the channel does not keep the process alive.
    channel?.unref?.();
    channel?.addEventListener('message', event => {
      if (event.data?.removed === true) resumeAfterRemoval();
      if (Array.isArray(event.data?.leaving)) leaveStates(event.data.leaving);
      tell();
    });
  }
  return channel;
}

/**
 * Hear whenever a saved state is written, renamed, removed or let go by the
 * page that wrote it, in this page or another of this browser. Returns what
 * stops it.
 *
 * @param {() => void} listener
 * @returns {() => void}
 */
export function onSavedStatesChange(listener) {
  broadcastChannel();
  return listeners.add(listener);
}

function tell() {
  listeners.notify();
}

/** Who hears of saved states this page removed, with their ids. */
const removals = createListenerSet('the saved states removed');

/**
 * Hear when this page removes saved states, with the ids it asked to remove
 * (one that could not be removed is still listed): what is kept for a saved
 * state outside its own records goes with it (the computed results it
 * refers to, `app/compute/refs.js`). Returns what stops it.
 *
 * @param {(ids: string[]) => void} listener
 * @returns {() => void}
 */
export function onSavedStatesRemoved(listener) {
  return removals.add(listener);
}

/** Tell this page and the others. `leaving`: the saved states removed while a page writes them. */
function announce({ removed = false, leaving = [] } = {}) {
  if (leaving.length > 0) leaveStates(leaving);
  tell();
  try { broadcastChannel()?.postMessage({ removed, leaving }); } catch { /* a closed channel: this page was told */ }
}

/** The saved states `ids` were removed: whichever autosave of this page writes one goes on apart from it. */
function leaveStates(ids) {
  for (const autosave of liveAutosaves) autosave.leave(ids);
}

function resumeAfterRemoval() {
  for (const autosave of liveAutosaves) if (autosave.noRoom) autosave.resume();
}

/** The place of the saved states among what is kept (`data/kept/room.js`), where the path of one is the name of its lock. */
const SAVED_STATES = 'cellucid-history';

/** The Web Lock name of a saved state. */
export function savedStateLockName(id) {
  return `${SAVED_STATES}/${id}`;
}

/** Remove the saved states `ids` from `store` now, and tell who follows them. Resolves to how many there were. */
async function removeNow(store, ids) {
  const removed = ids.length > 0 ? await store.remove(ids) : 0;
  if (removed > 0) {
    resumeAfterRemoval();
    announce({ removed: true });
    removals.notify(ids);
  }
  return removed;
}

/** What the place of the saved states in `store` does to remove one, by its path. */
const removalFrom = store => async (_environment, path) => {
  if (store !== null) await removeNow(store, [path.slice(SAVED_STATES.length + 1)]);
  return true;
};

registerKeptPlace(SAVED_STATES, {
  // Their database lists them; nothing of them is in the storage's folders, and none is made by another version alone.
  paths: async () => [], stale: () => false, adopt: null,
  remove: (environment, path) => removalFrom(defaultHistoryStore())(environment, path),
});

/**
 * The ids of the saved states that were removed while a page writes them, as
 * long as one does. Those no page holds any more are removed first: called
 * before any is listed or offered, so a browser that was closed, or that
 * died, offers none of them again.
 *
 * @param {ReturnType<typeof import('./autosave-store.js').createHistoryStore>} store
 * @param {LockManager|null} locks
 * @returns {Promise<Set<string>>}
 */
async function savedStatesLeaving(store, locks) {
  const paths = await leavingPaths(globalThis, SAVED_STATES, { locks: locks ?? undefined, remove: removalFrom(store) });
  return new Set([...paths].map(path => path.slice(SAVED_STATES.length + 1)));
}

/** The locks this page's histories hold, each `{id}` of its saved state until the browser has let it go: in use by this tab. */
const heldHere = new Set();

/**
 * Take the lock of saved state `id` until the returned release is called,
 * or resolve null when a page holds it (this one included: a lock is not
 * taken twice). Without Web Locks every lock is free (the store's owner
 * check still keeps writers apart).
 */
const takeLock = (locks, id) => takeFreeLock(locks, savedStateLockName(id));

/**
 * Hold the lock of saved state `id` for a history of this page until the
 * returned release is called, or resolve null when another page holds it.
 * A page holds the lock of the saved state it writes for as long as it
 * writes it: that saved state is in use by an open tab, which no removal
 * takes (`removeSavedStates`). Let go, it is told as a change of the saved
 * states: a list that shows it in use reads it again.
 */
async function holdLock(locks, id) {
  const release = await takeLock(locks, id);
  if (release === null || typeof locks?.request !== 'function') return release;
  const held = { id };
  heldHere.add(held);
  return async () => {
    await release();
    heldHere.delete(held);
    announce();
  };
}

/** The names of the locks the pages of this browser hold; none without Web Locks. */
async function heldLockNames(locks) {
  if (typeof locks?.query !== 'function') return new Set();
  try {
    const { held = [] } = await locks.query();
    return new Set(held.map(lock => lock.name));
  } catch {
    return new Set();
  }
}

/**
 * Who holds each saved state: `(id) => 'this-tab'|'other-tab'|'none'`, of the
 * moment the browser answers. A lock this page took or let go while it was
 * asked is this page's.
 */
async function savedStateHolders(locks) {
  const before = [...heldHere];
  const names = await heldLockNames(locks);
  const now = new Set([...heldHere].map(({ id }) => id));
  const here = new Set([...before.map(({ id }) => id), ...now]);
  return id => (names.has(savedStateLockName(id)) ? here.has(id) ? 'this-tab' : 'other-tab' : now.has(id) ? 'this-tab' : 'none');
}

/** Whether a page of this browser holds saved state `id` (one other than the asking autosave's own). */
async function heldElsewhere(locks, id) {
  return (await heldLockNames(locks)).has(savedStateLockName(id));
}

/**
 * An array as IndexedDB keeps it: a cell set in the cell-set encoding when
 * that is smaller (`history-file.js` `encodeArray`), else the typed array
 * (a view of part of a larger buffer as a copy of its own elements: a
 * structured clone keeps the whole buffer).
 */
function storedArray(array) {
  const { encoding, bytes } = encodeArray(array);
  if (encoding !== 'raw') return { encoding, data: bytes.slice() };
  return { encoding, data: array.byteOffset === 0 && array.byteLength === array.buffer.byteLength ? array : array.slice() };
}

function storedBytes(record) {
  return record.data.byteLength;
}

/** The bytes of the array a digest names, as a typed array holds them. */
function digestBytes(digest) {
  const { type, length } = parseArrayDigest(digest);
  return type.BYTES_PER_ELEMENT * length;
}

/**
 * Where a history's pool keeps the arrays it moves out of page memory
 * (`value-pool.js` `PoolStorage`): the saved states' own store of arrays, in
 * the form the autosave writes them, so an array is stored once whether a
 * saved state names it, a pool holds it, or both. The pool is alive while
 * this page holds its Web Lock, taken before its first array is held; a
 * removal of saved states, here or in another tab, never takes an array it
 * holds (`autosave-store.js` `planCollect`).
 *
 * Null where the page has no store or no Web Locks (a page that is not a
 * secure context): no other page could tell this pool from one whose page
 * is gone, so nothing is moved out and every array stays in memory.
 *
 * @param {ReturnType<typeof import('./autosave-store.js').createHistoryStore>|null} [store]
 * @param {{locks?: LockManager|null}} [options]
 * @returns {import('./value-pool.js').PoolStorage|null}
 */
export function poolStorage(store = defaultHistoryStore(), { locks = globalThis.navigator?.locks ?? null } = {}) {
  if (store === null || typeof locks?.request !== 'function' || typeof locks?.query !== 'function') return null;
  const id = createOpaqueId();
  let release = () => {};
  const locked = new Promise((resolve, reject) => {
    locks.request(poolLockName(id), {}, () => new Promise(end => {
      release = end;
      resolve();
    })).catch(reject);
  });
  return Object.freeze({
    async hold(digest, array) {
      await locked;
      await store.holdArray(id, digest, storedArray(array));
    },
    async claim(digests) {
      await locked;
      return store.claimArrays(id, digests);
    },
    async read(digest) {
      const record = (await store.readMany('arrays', [digest])).get(digest);
      if (record === undefined) return null;
      return record.encoding === 'raw' ? record.data : decodeArray({ digest, encoding: record.encoding }, record.data, null);
    },
    forget(digests) {
      void store.releaseArrays(id, digests).catch(() => {});
    },
    async close() {
      try {
        await store.releaseArrays(id, null);
      } finally {
        void locked.then(() => release(), () => {});
      }
    },
  });
}

/**
 * A live step as it is now. The history changes its steps in place (a child
 * added, a coalesced step's values, a note, a group), and a write's records
 * must be one moment's: a batch taken across awaits would otherwise keep a
 * parent naming a child the batch does not hold, which a page closed before
 * the next write leaves behind. Its parameters and outcome are replaced,
 * never changed, so they are kept as they are (they can hold big arrays).
 */
function stepNow(step) {
  return { ...structuredClone({ ...step, params: null, outcome: null }), params: step.params, outcome: step.outcome };
}

function inIdOrder(records) {
  return [...records].sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
}

/** The history fields the `histories` store keeps (the rest have stores of their own). */
const OWN_RECORDS = new Set(['steps', 'turns', 'journal', 'chats']);
const HISTORY_HEAD_FIELDS = Object.freeze(recordFields('History').filter(field => !OWN_RECORDS.has(field)));

/**
 * A live history's own record, as it is now (a copy: its branches and groups
 * change in place): the model's `History` fields but its steps, turns,
 * journal and conversations.
 */
function historyHeadRecord(tree) {
  const out = {};
  for (const field of HISTORY_HEAD_FIELDS) {
    const value = tree[field];
    out[field] = structuredClone(value instanceof Map ? inIdOrder(value.values()) : value);
  }
  return out;
}

function listOf(collection) {
  return collection instanceof Map ? [...collection.values()] : [...collection];
}

function journalOf(tree) {
  return listOf(tree.journal ?? []);
}

function chatsOf(tree) {
  return tree.chats instanceof Map ? [...tree.chats] : [...(tree.chats ?? [])];
}

/**
 * Whether a history holds anything of the person's worth keeping: a step, a
 * conversation, a note, a group, more than one history, a paused draft, or
 * something in Recently deleted.
 *
 * @param {Array<object>} trees - `history.allHistories()`
 */
export function keepsContent(trees) {
  if (trees.length > 1) return true;
  return trees.some(tree => tree.steps.size > 1 || chatsOf(tree).length > 0 || (tree.notes?.length ?? 0) > 0
    || listOf(tree.groups ?? []).length > 0 || tree.paused?.draft != null || journalOf(tree).length > 0
    || listOf(tree.branches ?? []).some(branch => branch.notes.length > 0));
}

/** What a saved state keeps, as its listing says it. */
function keptOf(trees) {
  return {
    steps: trees.reduce((sum, tree) => sum + tree.steps.size - 1, 0),
    chats: trees.reduce((sum, tree) => sum + chatsOf(tree).length, 0),
    notes: trees.reduce((sum, tree) => sum + (tree.notes?.length ?? 0) + listOf(tree.branches ?? []).reduce((n, branch) => n + branch.notes.length, 0), 0),
    paused: trees.some(tree => tree.paused?.draft != null),
  };
}

/** A conversation's messages as stored one each (a transcript of `agent/chat/conversation.js`: `{…, messages}`). */
function splitTranscript(transcript) {
  if (transcript !== null && typeof transcript === 'object' && Array.isArray(transcript.messages)) {
    const { messages, ...head } = transcript;
    return { head: { ...head, messages: true }, messages };
  }
  return { head: { whole: transcript }, messages: [] };
}

function joinTranscript(head, messages) {
  if (head.messages === true) {
    const { messages: _flag, ...rest } = head;
    return { ...rest, messages };
  }
  return head.whole;
}

/** What a saved state's listing reads as content (a step, a conversation, notes, a paused draft). */
function hasKept(entry) {
  const kept = entry.kept ?? {};
  return (kept.steps ?? 0) > 0 || (kept.chats ?? 0) > 0 || (kept.notes ?? 0) > 0 || kept.paused === true;
}

/** "12 steps, 1 conversation and changes made while paused". */
function keptPhrase(entry) {
  const kept = entry.kept ?? {};
  const parts = [];
  if (kept.steps > 0) parts.push(formatCountOf(kept.steps, 'step'));
  if (kept.chats > 0) parts.push(formatCountOf(kept.chats, 'conversation'));
  if (kept.notes > 0 && parts.length === 0) parts.push(formatCountOf(kept.notes, 'note'));
  if (kept.paused) parts.push('changes made while paused');
  return parts.length <= 1 ? (parts[0] ?? 'your work') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** The digest of every scope the computed results of `trees` name, once each (`scopesOf`: those of a value, by its hash). */
function scopesNamed(trees, scopesOf) {
  const hashes = computedHashes(trees.map(tree => ({ steps: tree.steps, journal: journalOf(tree) })));
  for (const tree of trees) if (tree.paused?.draft?.[COMPUTED] !== undefined) hashes.add(tree.paused.draft[COMPUTED]);
  return new Set([...hashes].flatMap(scopesOf));
}

/**
 * The records of one write of a saved state (`autosave-store.js`
 * `HistoryWrite`, without its entry): from `changes` (history id → what
 * changed, as the autosave notes it) or, with `changes` null, every record
 * of every history. Values, parts and arrays in `skip` are stored already;
 * `writtenMessages` (conversation key → each message's JSON as written)
 * keeps a conversation's write to its new messages. `valueOf` may answer a
 * value or its shape, and a step's parameters may be a shape
 * (`value-pool.js`): an array named by digest is asked of `arrayNow`, which
 * answers the array to write, or null when the history's pool keeps it in
 * this same store already (the write then relies on it, checked in its
 * transaction).
 *
 * Every record is taken from the live histories in one synchronous pass
 * before anything is encoded, so a batch is the history at one moment
 * whatever is recorded while it is encoded (that goes in the next write).
 *
 * `scopes` is the saved state's whole, whatever changed: the array of the
 * cells of each scope its computed results name. A scope `scopeCells` knows
 * no cells of is left out, so nothing of the history waits for it, and is
 * asked for again by the next write.
 *
 * @param {Array<object>} trees - live histories (`history.allHistories()`'s shape)
 * @param {(hash: string) => unknown} valueOf
 * @param {{changes: Map<string, object>|null,
 *   skip?: {values: Set<string>, parts: Set<string>, arrays: Set<string>, scopes: Map<string, string>}|null,
 *   writtenMessages?: Map<string, string[]>|null, arrayNow?: (digest: string) => ArrayBufferView|null|undefined,
 *   scopeCells?: ScopeCells}} options
 */
async function batchOf(trees, valueOf, {
  changes, skip = null, writtenMessages = null, values: withValues = true, arrayNow = () => undefined, scopeCells = () => null,
}) {
  const live = new Map(trees.map(tree => [tree.id, tree]));
  const all = changes === null;
  const batch = {
    histories: [], removedHistories: [], steps: [], removedSteps: [], turns: [], removedTurns: [], journal: [],
    removedJournal: [], chats: [], values: [], parts: [], arrays: [], relies: { values: [], parts: [], arrays: [] },
    /** The arrays relied on because the history's pool keeps them in the store, each with its bytes (the state's size counts them). */
    pooled: [],
    /** Scope digest → the digest of the array of its cells. */
    scopes: {},
  };
  const skipped = skip ?? { values: new Set(), parts: new Set(), arrays: new Set(), scopes: new Map() };
  const arrays = new Map();
  const parts = new Map();
  const hashes = new Set();
  /** The records as they are now, encoded once all are taken. */
  const steps = [];
  const journalEntries = [];
  const addValues = step => stepHashes(step, hashes);

  const ids = all ? [...live.keys()] : [...changes.keys()];
  for (const id of ids) {
    const tree = live.get(id);
    const change = all ? null : changes.get(id);
    if (tree === undefined) {
      batch.removedHistories.push(id);
      continue;
    }
    const wholeHistory = change === null || change.whole;
    if (wholeHistory && !all) batch.removedHistories.push(id);
    if (wholeHistory || change.head) {
      const record = historyHeadRecord(tree);
      batch.histories.push(record);
      for (const hash of Object.values(record.paused?.draft ?? {})) hashes.add(hash);
    }
    const stepIds = wholeHistory ? [...tree.steps.keys()] : [...change.steps];
    for (const stepId of stepIds) {
      const step = tree.steps.get(stepId);
      if (step === undefined) continue;
      const now = stepNow(step);
      steps.push({ history: id, step: now });
      addValues(now);
    }
    if (!wholeHistory) for (const stepId of change.removedSteps) if (!tree.steps.has(stepId)) batch.removedSteps.push({ history: id, step: stepId });
    const turns = tree.turns instanceof Map ? tree.turns : new Map(listOf(tree.turns ?? []).map(turn => [turn.id, turn]));
    if (wholeHistory || change.allTurns) {
      if (!wholeHistory) for (const turnId of change.turns) if (!turns.has(turnId)) batch.removedTurns.push({ history: id, turn: turnId });
      for (const turn of turns.values()) batch.turns.push({ history: id, turn: structuredClone(turn) });
    } else {
      for (const turnId of change.turns) {
        if (turns.has(turnId)) batch.turns.push({ history: id, turn: structuredClone(turns.get(turnId)) });
      }
    }
    const journal = journalOf(tree);
    const writeEntry = entry => {
      const now = entry.purged ? structuredClone(entry) : {
        ...entry,
        before: { ...structuredClone({ ...entry.before, steps: [] }), steps: entry.before.steps.map(stepNow) },
        after: { ...structuredClone({ ...entry.after, steps: [] }), steps: entry.after.steps.map(stepNow) },
      };
      journalEntries.push({ history: id, entry: now });
      if (!now.purged) for (const step of [...now.before.steps, ...now.after.steps]) addValues(step);
    };
    if (wholeHistory || change.allJournal) for (const entry of journal) writeEntry(entry);
    if (!wholeHistory) {
      // An entry named that the journal no longer holds (taken out by a restore) is removed.
      for (const entryIdOf of change.journal) {
        const entry = journal.find(candidate => candidate.id === entryIdOf);
        if (entry === undefined) batch.removedJournal.push({ history: id, entry: entryIdOf });
        else if (!change.allJournal) writeEntry(entry);
      }
    }
    const chats = chatsOf(tree);
    const conversations = wholeHistory ? chats : chats.filter(([conversation]) => change.chats.has(conversation));
    for (const [conversation, transcript] of conversations) {
      const key = `${id}\u0000${conversation}`;
      const { head, messages } = splitTranscript(transcript);
      const before = wholeHistory || writtenMessages === null ? [] : (writtenMessages.get(key) ?? []);
      const texts = messages.map(message => JSON.stringify(message));
      const changed = [];
      texts.forEach((text, index) => { if (before[index] !== text) changed.push({ index, message: structuredClone(messages[index]) }); });
      batch.chats.push({ history: id, conversation, head: structuredClone(head), messages: changed, count: messages.length, texts, key });
    }
  }

  const scopes = withValues ? scopesNamed(trees, hash => scopesOfComputed(valueOf(hash))) : new Set();

  // Then encoded: parameters, outcomes and patches as skeletons.
  for (const { history, step } of steps) batch.steps.push({ history, step: await storedStep(step, arrays, parts) });
  for (const { history, entry } of journalEntries) batch.journal.push({ history, entry: await storedJournalEntry(entry, arrays, parts) });

  for (const scope of scopes) {
    let digest = skipped.scopes.get(scope);
    if (digest === undefined) {
      const cells = await scopeCells(scope);
      if (cells === null) continue;
      digest = await typedArrayDigest(cells);
      arrays.set(digest, cells);
    } else if (!arrays.has(digest)) arrays.set(digest, null);
    batch.scopes[scope] = digest;
  }

  // Values, parts and arrays not stored yet; those left out as held already are checked by the write.
  for (const hash of withValues ? hashes : []) {
    if (skipped.values.has(hash)) {
      batch.relies.values.push(hash);
      continue;
    }
    const value = valueOf(hash);
    if (value === undefined) throw Object.assign(new RangeError(`The history does not hold the value ${hash.slice(0, 12)}… its steps refer to`), { code: 'history-value-missing' });
    const skeleton = await splitValue(value, arrays, parts);
    batch.values.push({ hash, record: { skeleton, arrays: skeletonArrays(skeleton), parts: skeletonParts(skeleton) } });
  }
  for (const [name, skeleton] of parts) {
    if (skipped.parts.has(name)) {
      batch.relies.parts.push(name);
      continue;
    }
    batch.parts.push({ name, record: { skeleton, arrays: skeletonArrays(skeleton), parts: skeletonParts(skeleton) } });
  }
  for (const [digest, held] of arrays) {
    if (skipped.arrays.has(digest)) {
      batch.relies.arrays.push(digest);
      continue;
    }
    const array = held ?? arrayNow(digest);
    if (array === undefined) throw Object.assign(new RangeError(`The history does not hold the array ${digest.slice(0, 40)}… its steps refer to`), { code: 'history-array-missing' });
    if (array === null) {
      batch.relies.arrays.push(digest);
      batch.pooled.push({ digest, bytes: digestBytes(digest) });
      continue;
    }
    batch.arrays.push({ digest, record: storedArray(array) });
  }
  return batch;
}

/** The records a stored step names: its values, and the parts and arrays of its parameters and outcome. */
function storedStepRoots(step) {
  const roots = [];
  for (const hash of stepHashes(step)) roots.push(`v:${hash}`);
  for (const skeleton of [step.params, step.outcome]) {
    for (const name of skeletonParts(skeleton)) roots.push(`p:${name}`);
    for (const digest of skeletonArrays(skeleton)) roots.push(`a:${digest}`);
  }
  return roots;
}

/**
 * What one saved state holds, record by record, so its size is what a walk
 * of all of it counts: each value, part and array it
 * names once, by its stored size, reached from its steps, its Recently
 * deleted, its paused drafts and its scopes. Each record is counted by the references
 * to it (from those roots and from the values and parts that name it): a
 * write costs what it changes, a removal subtracts what nothing names any
 * more, and a whole write counts the state again from nothing. A write that
 * fails is followed by a whole one (`writeOnce`), which recounts.
 */
function sizeLedger() {
  let sizes = new Map();
  let refs = new Map();
  /** `<history>\0s\0<step>`, `<history>\0j\0<entry>`, `<history>\0p`, `scopes` → the records it names. */
  let roots = new Map();
  let counts = new Map();
  let total = 0;

  function addRef(key) {
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    if (count > 1) return;
    total += sizes.get(key) ?? 0;
    for (const child of refs.get(key) ?? []) addRef(child);
  }

  function dropRef(key) {
    const count = (counts.get(key) ?? 0) - 1;
    if (count > 0) {
      counts.set(key, count);
      return;
    }
    counts.delete(key);
    total -= sizes.get(key) ?? 0;
    for (const child of refs.get(key) ?? []) dropRef(child);
  }

  function setRoot(key, list) {
    for (const child of list) addRef(child);
    for (const child of roots.get(key) ?? []) dropRef(child);
    if (list.length > 0) roots.set(key, list);
    else roots.delete(key);
  }

  return {
    get bytes() { return total; },
    reset() {
      sizes = new Map();
      refs = new Map();
      roots = new Map();
      counts = new Map();
      total = 0;
    },
    /** Count `batch` in (`whole`: it replaces every record the state held); resolves to the size after it. */
    apply(batch, whole) {
      if (whole) {
        roots = new Map();
        counts = new Map();
        total = 0;
      }
      for (const { hash, record } of batch.values) {
        sizes.set(`v:${hash}`, JSON.stringify(record.skeleton).length);
        refs.set(`v:${hash}`, [...record.parts.map(name => `p:${name}`), ...record.arrays.map(digest => `a:${digest}`)]);
      }
      for (const { name, record } of batch.parts) {
        sizes.set(`p:${name}`, JSON.stringify(record.skeleton).length);
        refs.set(`p:${name}`, [...record.parts.map(part => `p:${part}`), ...record.arrays.map(digest => `a:${digest}`)]);
      }
      for (const { digest, record } of batch.arrays) sizes.set(`a:${digest}`, storedBytes(record));
      for (const { digest, bytes } of batch.pooled) if (!sizes.has(`a:${digest}`)) sizes.set(`a:${digest}`, bytes);
      setRoot('scopes', Object.values(batch.scopes).map(digest => `a:${digest}`));
      for (const { history, step } of batch.steps) setRoot(`${history}\0s\0${step.id}`, storedStepRoots(step));
      for (const { history, entry } of batch.journal) {
        setRoot(`${history}\0j\0${entry.id}`, entry.purged ? [] : [...entry.before.steps, ...entry.after.steps].flatMap(storedStepRoots));
      }
      for (const record of batch.histories) setRoot(`${record.id}\0p`, Object.values(record.paused?.draft ?? {}).map(hash => `v:${hash}`));
      for (const { history, step } of batch.removedSteps) setRoot(`${history}\0s\0${step}`, []);
      for (const { history, entry } of batch.removedJournal) setRoot(`${history}\0j\0${entry}`, []);
      for (const history of batch.removedHistories) {
        for (const key of [...roots.keys()]) if (key.startsWith(`${history}\0`)) setRoot(key, []);
      }
      return total;
    },
  };
}

/** A batch as the store takes it (what the autosave remembers of a conversation stays here). */
function storeBatch(batch) {
  const { pooled: _pooled, scopes: _scopes, ...records } = batch;
  return {
    ...records,
    chats: batch.chats.map(({ history, conversation, head, messages, count }) => ({ history, conversation, head, messages, count })),
  };
}

function batchBytes(batch) {
  let bytes = 0;
  for (const { record } of [...batch.values, ...batch.parts]) bytes += JSON.stringify(record.skeleton).length;
  for (const { record } of batch.arrays) bytes += storedBytes(record);
  for (const pooled of batch.pooled) bytes += pooled.bytes;
  return bytes;
}

/**
 * A saved state's record (`entries`): what it is, its dataset and header,
 * what an autosave's dataset held of the fields its state uses (`fields`,
 * null where it is not known: a named saved state is never offered), the page chrome it carries outside its history (`chrome`), what
 * wrote it (`app`; `actions` for one kept from a file), its histories listed,
 * what it keeps, the array of the cells of each scope its computed
 * results name (`scopes`, left out where they name none), and whether a file
 * holds all of it (`inFile`: a browser can remove what a page keeps, so a
 * list says which of its saved states are nowhere else).
 */
function savedStateRecord(listing, {
  id, kind, name, dataset, header, fields = null, createdAt, updatedAt, activeHistory, bytes, scopes, chrome, app = null, actions = null,
  content = 'history', inFile = false,
}) {
  assertPageChrome(chrome);
  return {
    schema: SAVED_STATE_SCHEMA, id, kind, name, dataset: { id: dataset.id, name: dataset.name }, header, fields, chrome, app, actions, content,
    createdAt, updatedAt, activeHistory: activeHistory ?? listing.histories[0]?.id ?? null,
    ...listing, bytes, ...(Object.keys(scopes).length > 0 ? { scopes } : {}), inFile, offered: true,
  };
}

/**
 * The label of the latest step of `trees` (by when it last changed), other
 * than a history's first: what an unnamed saved state is told apart by in
 * Open… (every autosave was "Autosave"). Null when it holds no step.
 */
function lastStepOf(trees) {
  let latest = null;
  for (const tree of trees) {
    for (const step of tree.steps.values()) {
      if (step.parent === null || typeof step.label !== 'string') continue;
      if (latest === null || (step.until ?? step.at ?? 0) >= (latest.until ?? latest.at ?? 0)) latest = step;
    }
  }
  return latest?.label ?? null;
}

/**
 * What a list says beside a saved state that is nowhere else, or null: every
 * browser can remove what a page keeps. One this version cannot read is said
 * to be that instead: nothing here can write it to a file.
 *
 * @param {{inFile?: boolean, openable?: boolean}} state
 * @returns {string|null}
 */
export function onlyHere(state) {
  return state.inFile === true || state.openable === false ? null : 'only in this browser';
}

/** What a saved state's record lists of its histories, taken with its records (`batchOf`): the same moment. */
function listingOf(trees) {
  return {
    histories: trees.map(tree => ({ id: tree.id, name: tree.name, steps: tree.steps.size - 1, removed: tree.removed !== null && tree.removed !== undefined })),
    stepCount: trees.reduce((sum, tree) => sum + tree.steps.size - 1, 0),
    lastStep: lastStepOf(trees),
    kept: keptOf(trees),
  };
}

/** A history record (the model's `History`) as a live history: steps, branches, groups and turns by id, conversations a map. */
function liveHistoryOf(record) {
  const byId = list => new Map(list.map(item => [item.id, item]));
  return {
    ...record, steps: byId(record.steps), branches: byId(record.branches), groups: byId(record.groups), turns: byId(record.turns),
    chats: new Map(record.chats), journal: [...record.journal],
  };
}

/**
 * Keep histories (the model's `Histories`: what a Save or Share chose of the
 * page's, a session file's, another browser's) as a named saved state of
 * this browser, beside the others: `history.save` and My datasets' import.
 * `content` says what it holds (`history`, `state` or `steps`: a steps-only
 * saved state opens as a replay plan). Resolves to `{id, bytes, steps}`.
 *
 * @param {{history: {activeHistory: string, histories: object[]}, valueOf: (hash: string) => unknown,
 *   content?: 'history'|'state'|'steps', header: object, dataset: {id: string|null, name: string|null}, name: string,
 *   createdAt: number, updatedAt: number, chrome?: {pressed: Record<string, string>}, app?: object|null, actions?: Array<object>|null,
 *   scopeCells?: ScopeCells, inFile?: boolean}} saved -
 *   `chrome`: the page chrome it carries; `app`, `actions`: what wrote it (a file's stamps); `scopeCells`:
 *   the cells of a scope its computed results name; `inFile`: a file holds all of it
 * @param {ReturnType<typeof import('./autosave-store.js').createHistoryStore>|null} [store]
 * @returns {Promise<{id: string, bytes: number, steps: number}>}
 */
export async function keepAsSavedState(saved, store = defaultHistoryStore()) {
  const [kept] = await keepAsSavedStates([saved], store);
  return kept;
}

/**
 * What to remove by hand in a browser with no room left, once everything
 * that goes by itself went (`data/kept/room.js` `writeMade`): what takes the
 * most room, how large it is, and where it is removed. A clause that begins
 * a sentence.
 *
 * @param {ReturnType<typeof import('./autosave-store.js').createHistoryStore>} store
 * @returns {Promise<string>}
 */
async function whatToRemove(store) {
  const where = placePath(PLACES.session, PLACES.stored);
  const [largest, states] = await Promise.all([largestKept(), listSavedStates(store).catch(() => [])]);
  const statesBytes = states.reduce((sum, state) => sum + state.bytes, 0);
  if (statesBytes > (largest?.bytes ?? 0)) return `Saved states take the most room (${formatBytes(statesBytes)}): remove those you no longer need (${where})`;
  if (largest === null || largest.name === null) return `Remove saved states or kept data you no longer need (${where})`;
  return `What is kept of ${largest.name} takes the most room (${formatBytes(largest.bytes)}): remove it, or saved states you no longer need (${where})`;
}

/**
 * Keep several histories as named saved states in one transaction: every
 * one of them, or none (a library file imported, `library-file.js`). Each
 * is what {@link keepAsSavedState} takes; resolves to `{id, bytes, steps}`
 * for each, in order.
 *
 * @param {Array<Parameters<typeof keepAsSavedState>[0]>} list
 * @param {ReturnType<typeof import('./autosave-store.js').createHistoryStore>|null} [store]
 */
export async function keepAsSavedStates(list, store = defaultHistoryStore()) {
  if (store === null) throw Object.assign(new Error('This browser keeps no saved states (it gives this site no IndexedDB).'), { code: 'saved-states-not-kept' });
  await requireAnswer(store);
  const writes = [];
  for (const saved of list) writes.push(await namedStateWrite(saved));
  try {
    await store.writeAll(writes);
  } catch (error) {
    if (isRefusedForRoom(error)) {
      throw Object.assign(new Error(`This browser has no room left for another saved state. ${await whatToRemove(store)}, then try again.`, { cause: error }), { code: 'saved-states-no-room' });
    }
    throw error;
  }
  announce();
  return writes.map(({ entry }) => ({ id: entry.id, bytes: entry.bytes, steps: entry.stepCount }));
}

/**
 * What a person asks to keep or open here cannot go on without the storage:
 * it fails in time where that gives no answer, instead of waiting without end
 * (`utils/storage-wait.js`). A write or read under way takes as long as it is.
 */
async function requireAnswer(store) {
  if (await askOnPress(() => store.list(), null) === null) throw storageSilent(HISTORY_DATABASE);
}

/** One named saved state's write (`HistoryWrite`, whole, under a new id). */
async function namedStateWrite({
  history, valueOf, content = 'history', header, dataset, name, createdAt, updatedAt, chrome = NO_PAGE_CHROME, app = null, actions = null,
  scopeCells = () => null, inFile = false,
}) {
  const trees = history.histories.map(liveHistoryOf);
  // A steps-only saved state holds no value (it opens as a replay plan, as a steps-only file does).
  const batch = await batchOf(trees, valueOf, { changes: null, values: content !== 'steps', scopeCells });
  const entry = {
    ...savedStateRecord(listingOf(trees), {
      id: createOpaqueId(), kind: 'named', name, dataset, header, createdAt, updatedAt, activeHistory: history.activeHistory,
      bytes: batchBytes(batch), scopes: batch.scopes, chrome, app, actions, content, inFile,
    }),
  };
  return { entry, owner: createOpaqueId(), mode: 'whole', ...storeBatch(batch) };
}

/**
 * Why a step made now is not kept in this browser: `off` (Autosave switched
 * off), `unavailable` (the browser keeps nothing for the site), `room` (no
 * room left), `failed` (the last write failed for another reason),
 * `silent` (the browser's storage gives no answer yet: written once it does,
 * for as long as the page is open), `starting` (no write can be made yet:
 * the first header of the dataset is still being taken), `frame` (a link's
 * session in another site's page, which keeps nothing of it).
 *
 * @typedef {'off'|'unavailable'|'room'|'failed'|'silent'|'starting'|'frame'} NotKeeping
 */

/**
 * The cells of the scope a digest names, ascending original positions, or
 * null where they are not known (`BaseAnnDataAdapter.scopeCells`).
 *
 * @typedef {(digest: string) => Uint32Array|null|Promise<Uint32Array|null>} ScopeCells
 */

/**
 * Keep one dataset's history in this browser as it is made.
 *
 * @param {{
 *   history: ReturnType<typeof import('./history.js').createHistoryController>,
 *   dataset: {id: string|null, name: string|null},
 *   header: () => Promise<object>,
 *   store?: ReturnType<typeof import('./autosave-store.js').createHistoryStore>|null,
 *   enabled?: () => boolean,
 *   onQuotaExceeded?: (remove: string) => void,
 *   onWriteFailed?: (error: Error, options: {last: boolean}) => void,
 *   onKeeping?: (savePoint: import('./history.js').SavePoint) => void,
 *   onGoneOnApart?: () => void,
 *   now?: () => number,
 *   schedule?: (write: () => void) => void,
 *   locks?: LockManager|null,
 *   chrome?: () => {pressed: Record<string, string>},
 *   stamp?: () => Promise<{version: string, catalog: string}|null>,
 *   describeFields?: ((requires: {obs: string[], var: string[]}) => Promise<import('../session/session-context.js').RequiredFields>)|null,
 *   scopeCells?: ScopeCells,
 *   onHeader?: (header: object) => void,
 * }} options - `header`: the session header of the dataset open now
 *   (`SessionSerializer.captureSessionHeader`), how the saved state reopens; `describeFields`: what the
 *   dataset shown holds of the fields a header requires (`session-context.js` `describeRequiredFields`),
 *   kept with the header and compared by the offer to continue; `scopeCells`: the cells of a scope a
 *   computed result of the dataset ran on, kept with the saved state;
 *   `onQuotaExceeded`: a write found no room, and none is made until some is (`remove`: what to remove, `whatToRemove`); `onWriteFailed`: a write failed for
 *   another reason, told with the failure, which says what to do where another tab holds the store or it gives no
 *   answer (`utils/indexed-db-open.js`: a tab of an older build blocks it, one of a newer build has upgraded it); the
 *   next change writes again, unless it was the `last` (its dataset is being replaced), and a silent store is written
 *   once it answers, the last write too; `onKeeping`: a write was kept, with everything up to that
 *   point (`history.savePoint`): what was told of one that was not no longer holds; `onGoneOnApart`: the saved state was
 *   removed, and the history goes on as a new one (`goOnApart`); `onHeader`: told the first header taken, and each that differs from the last; `locks`: the page's Web Locks (`navigator.locks`)
 */
export function createAutosave({
  history, dataset, header, store = defaultHistoryStore(), enabled = () => historySettings().autosave,
  onQuotaExceeded = () => {}, onWriteFailed = () => {}, onKeeping = () => {}, onGoneOnApart = () => {}, now = Date.now,
  schedule = write => setTimeout(write, 0),
  locks = globalThis.navigator?.locks ?? null, chrome = () => NO_PAGE_CHROME, stamp = async () => null, describeFields = null,
  scopeCells = () => null, onHeader = () => {},
}) {
  /** This page's name as the writer of its saved state. */
  const owner = createOpaqueId();
  let entryId = null;
  let entryCreatedAt = null;
  let release = null;
  /** The header last taken of the dataset, which writes are made with; null before the first is taken. */
  let lastHeader = null;
  /** The taking of one under way (`takeHeader`), and whether the state may have changed since it began. */
  let taking = null;
  let takeAgain = false;
  /** What the dataset holds of the fields a header required, as last read (`readFields`); null before that. */
  let lastFields = null;
  /** The `requires` they are read for, or were: read once for one list of fields. */
  let fieldsAsked = null;
  /** Scope digest → its cells, from their read until they are written; null while they are read (`cellsRead`). */
  const scopesRead = new Map();
  let retired = false;
  /** Set as it retires: the page may already show another dataset. */
  let closing = false;
  /**
   * The browser refused the last write for room. Room comes back in ways no
   * page is told of (a file deleted on the disk, another site's data), so the
   * next change tries again, as after any other failed write.
   */
  let noRoom = false;
  /** What else the last write met: it failed (the next change writes everything again), or the store is silent (its answer does). @type {'failed'|'silent'|null} */
  let failing = null;
  let adoptNext = null;
  /** The changes (`history.savePoint`) up to which a file holds all of the history; -1 while none does. */
  let filedTo = -1;
  /** The next write takes a saved state over (a continued one): it is written whole. */
  let claiming = false;
  /** The kept work on offer for this history, while it stands: `{notifications, id, stop}` (`putOnOffer`). */
  let offer = null;
  /** The saved state this page writes was removed: the next write is of a history of its own (`goOnApart`). */
  let removed = false;
  /**
   * A history a link opened is shown (`holdUntilWork`): nothing is written while the history holds as many changes as
   * once it was loaded (`at`, null while it loads), and never where the page keeps nothing of it (`keeps` false).
   * @type {{at: number|null, keeps: boolean}|null}
   */
  let held = null;
  /** Ends the wait for that history once this one retires. */
  const retiring = new AbortController();
  /** The histories of removed saved states: not written, unless the person takes one back from Recently deleted. */
  const leftBehind = new Set();
  /** What lets go of the removed saved states themselves, which stay until this history retires. @type {Array<() => unknown>} */
  const letGoOnceRetired = [];
  /** Values, parts and arrays this saved state already holds, and the array of each scope's cells. */
  const known = { values: new Set(), parts: new Set(), arrays: new Set(), scopes: new Map() };
  /** conversation key → the JSON of each message written */
  const writtenMessages = new Map();
  /** This saved state's size, record by record (`sizeLedger`). */
  const ledger = sizeLedger();

  /** What changed since the last write, per history. */
  let dirty = new Map();
  let dirtyAll = false;
  let dirtyEntry = false;
  let scheduled = false;
  let running = null;

  /** Put the saved state `savedId` on offer with this card, in place of the one before; it goes once that state is gone. */
  function putOnOffer(notifications, savedId, card) {
    withdrawOffer();
    const id = notifications.show(card);
    offer = { notifications, id, stop: onSavedStatesChange(() => { void withdrawOnceRemoved(savedId); }) };
    return id;
  }

  function withdrawOffer() {
    if (offer === null) return;
    offer.stop();
    offer.notifications.dismiss(offer.id);
    offer = null;
  }

  /** The saved state on offer is gone, removed here or in another tab: nothing is left to continue. */
  async function withdrawOnceRemoved(savedId) {
    const shown = offer;
    if (shown === null || !shown.notifications.hasNotification(shown.id)) return;
    let entries;
    try {
      entries = await store.list();
    } catch {
      return;
    }
    if (offer === shown && !entries.some(entry => entry?.id === savedId)) withdrawOffer();
  }

  function dirtyOf(history) {
    if (!dirty.has(history)) {
      dirty.set(history, {
        whole: false, head: false, steps: new Set(), removedSteps: new Set(), turns: new Set(), allTurns: false,
        journal: new Set(), allJournal: false, chats: new Set(),
      });
    }
    return dirty.get(history);
  }

  function markAll() {
    dirtyAll = true;
    dirtyEntry = true;
  }

  function scheduleFlush() {
    if (scheduled || retired) return;
    scheduled = true;
    schedule(() => {
      scheduled = false;
      return flush();
    });
  }

  function treeOf(id) {
    return history.allHistories().find(tree => tree.id === id);
  }

  /** The histories this page keeps: every one but those a removal left behind. */
  const keptTrees = () => history.allHistories().filter(tree => !leftBehind.has(tree.id));

  const unsubscribe = history.subscribe(event => {
    if (closing) return;
    const historyId = event.history ?? null;
    if (leftBehind.has(historyId)) {
      if (treeOf(historyId)?.removed !== null) return;
      // Taken back from Recently deleted: the person's again, written whole.
      leftBehind.delete(historyId);
      dirtyOf(historyId).whole = true;
    }
    switch (event.kind) {
      case 'step': {
        const changes = dirtyOf(historyId);
        changes.head = true;
        const tree = treeOf(historyId);
        for (const id of event.steps ?? [event.step]) {
          changes.steps.add(id);
          const turn = tree?.steps.get(id)?.by?.turn ?? null;
          if (turn !== null) changes.turns.add(turn);
        }
        break;
      }
      case 'moved':
      case 'recording':
        dirtyOf(historyId).head = true;
        break;
      case 'turn':
        // A turn's record changed without a step (what it did outside the state).
        dirtyOf(historyId).turns.add(event.turn);
        break;
      case 'edited': {
        const changes = dirtyOf(historyId);
        changes.head = true;
        changes.allTurns = true;
        for (const id of event.steps ?? []) changes.steps.add(id);
        for (const id of event.removed ?? []) changes.removedSteps.add(id);
        if (event.journal != null) changes.journal.add(event.journal);
        // An entry an exact restore took out of Recently deleted goes from the saved state too.
        for (const id of event.journalRemoved ?? []) changes.journal.add(id);
        if (typeof event.op === 'string' && event.op.startsWith('journal.')) changes.allJournal = true;
        if (event.steps === undefined && event.removed === undefined) changes.whole = true;
        break;
      }
      case 'chat':
        dirtyOf(historyId).chats.add(event.conversation);
        break;
      case 'loading':
        // A load shows the histories it read while it still puts back their head: nothing is written until it
        // ends (`writeOnce`), so the saved state it replaces keeps what it had and `loaded` below says where
        // its history goes. Taken back (the load failed), what changed meanwhile is written.
        if (event.shown === true) return;
        break;
      case 'loaded':
        // An offer to continue is moot once a history is loaded here.
        withdrawOffer();
        // What a link opened gave way to a history the person chose.
        if (held !== null && held.at !== null) held = null;
        // A continued saved state that could not be restored whole (a part this version cannot read)
        // is not written into: it keeps every part as it was, and the history goes on as a saved state beside it.
        if (adoptNext !== null && (event.unrestored ?? 0) > 0) {
          // Its lock goes (this page's own autosave's goes with the entry below).
          if (adoptNext.release !== release) adoptNext.release?.();
          adoptNext.release = null;
          adoptNext = null;
        }
        if (adoptNext !== null) {
          // A continued saved state is written into again, taken over whole by its first write.
          if (entryId !== adoptNext.id) releaseLock();
          entryId = adoptNext.id;
          entryCreatedAt = adoptNext.createdAt;
          release = adoptNext.release;
          adoptNext.release = null;
          claiming = true;
          resetKnown();
        } else if (event.added === undefined && entryId !== null) {
          // The history was replaced (a named saved state, a file opened in place of it): the
          // saved state this page wrote keeps the work it had, and what was opened is kept
          // as a saved state of its own, never written over it.
          releaseLock();
          entryId = null;
          entryCreatedAt = null;
          resetKnown();
        }
        // Shown in place of the history here: whoever loaded it says when a file holds it (`inFile`).
        if (event.added === undefined) filedTo = -1;
        // A session file's, beside a history that holds nothing of its own, or nothing its own file does not.
        else if (history.savePoint.changes <= Math.max(filedTo, 0)) filedTo = history.savePoint.changes;
        // Histories loaded beside the others are all a load changed of the saved state this page goes on writing:
        // they are written, never every history again.
        if (claiming || event.added === undefined || entryId === null) markAll();
        else for (const id of event.added) dirtyOf(id).whole = true;
        break;
      default:
        if (historyId === null) markAll();
        else dirtyOf(historyId).whole = true;
    }
    dirtyEntry = true;
    scheduleFlush();
  });

  function resetKnown() {
    known.values.clear();
    known.parts.clear();
    known.arrays.clear();
    known.scopes.clear();
    writtenMessages.clear();
    ledger.reset();
  }

  /** Settles once the lock is free, and the saved state gone where it was removed meanwhile. */
  async function releaseLock() {
    const letGo = release;
    const goes = removed;
    release = null;
    removed = false;
    await letGo?.();
    if (goes) await savedStatesLeaving(store, locks);
  }

  /**
   * The saved state this page writes was removed: go on in a new history from
   * what is shown (`history.startAgain`), kept as a saved state of its own.
   * The removed one is written no more and stays until this history retires,
   * as the person was told.
   */
  async function goOnApart() {
    const made = await history.startAgain({ signal: retiring.signal });
    for (const tree of history.allHistories()) if (tree.id !== made.id) leftBehind.add(tree.id);
    if (release !== null) letGoOnceRetired.push(release);
    release = null;
    removed = false;
    entryId = null;
    entryCreatedAt = null;
    claiming = false;
    resetKnown();
    markAll();
    onGoneOnApart();
  }

  /**
   * The records of one write of this autosave's saved state (`batchOf`):
   * what changed since the last write (`whole`: every history, every
   * record), without what that saved state holds already, and its listing,
   * all as the history is at this moment.
   */
  async function prepare(whole) {
    const trees = keptTrees();
    const changes = dirty;
    const all = whole || dirtyAll;
    dirty = new Map();
    dirtyAll = false;
    dirtyEntry = false;
    const listing = listingOf(trees);
    // Shapes, never the arrays' bytes: an array the pool moved out is in this store already.
    const batch = await batchOf(trees, hash => history.pool.shape(hash), {
      changes: all ? null : changes, skip: known, writtenMessages, arrayNow: digest => history.pool.arrayNow(digest),
      scopeCells: cellsRead,
    });
    return { listing, batch };
  }

  /** What the dataset holds of the fields the header known requires, as far as it was read (null: nothing was). */
  function knownFields() {
    if (lastFields === null) return null;
    const { obs, var: genes } = lastHeader.requires;
    return { obs: lastFields.obs.filter(([key]) => obs.includes(key)), var: lastFields.var.filter(key => genes.includes(key)) };
  }

  function entryRecord(listing, id, { kind, name, createdAt, bytes, scopes, app, savePoint }) {
    // Made with the header and fields known now: one taken later asks for the record again, as cells read since the
    // write's records were taken do.
    dirtyEntry = [...scopesRead].some(([scope, cells]) => cells !== null && !Object.hasOwn(scopes, scope));
    return savedStateRecord(listing, {
      id, kind, name, dataset, header: lastHeader, fields: knownFields(), createdAt, updatedAt: now(), activeHistory: history.active?.id, bytes, scopes,
      chrome: chrome(), app, inFile: holdsAll(savePoint),
    });
  }

  /** Whether a file holds all of the history as it was at `savePoint`. */
  const holdsAll = savePoint => savePoint.changes <= filedTo;

  /** What the store keeps once a batch is written. */
  function remember(batch) {
    for (const { hash } of batch.values) known.values.add(hash);
    for (const { name } of batch.parts) known.parts.add(name);
    for (const { digest } of batch.arrays) known.arrays.add(digest);
    known.scopes = new Map(Object.entries(batch.scopes));
    // Written, they are held here no longer.
    for (const scope of known.scopes.keys()) scopesRead.delete(scope);
    for (const chat of batch.chats) writtenMessages.set(chat.key, chat.texts);
  }

  /** The saved state's record is written again: the header or the fields it names are not the ones known now. */
  function writeEntryAgain() {
    dirtyEntry = true;
    scheduleFlush();
  }

  /**
   * Read what the dataset shown holds of the fields `requires` names, for the
   * saved state's record. Nothing waits for it: a write is made with what is
   * known, and the record written again once this is. Fields that cannot be
   * read leave what is known (the history is kept all the same) and are
   * asked for again with the next header.
   */
  function readFields(requires) {
    if (describeFields === null || sameJson(fieldsAsked, requires)) return;
    fieldsAsked = requires;
    describeFields(requires).then(fields => {
      if (closing || fieldsAsked !== requires) return;
      lastFields = fields;
      writeEntryAgain();
    }, () => {
      if (fieldsAsked === requires) fieldsAsked = null;
    });
  }

  /**
   * The cells of `scope` as far as they were read (null: not yet, or nothing
   * knows them). As with the fields, nothing waits for them: the write is
   * made without, and the saved state's record written again once they are.
   * Those nothing knew, or that could not be read, are asked for again by
   * the next write.
   */
  function cellsRead(scope) {
    if (!scopesRead.has(scope)) {
      scopesRead.set(scope, null);
      Promise.resolve(scope).then(scopeCells).then(cells => {
        if (cells === null) {
          scopesRead.delete(scope);
          return;
        }
        scopesRead.set(scope, cells);
        writeEntryAgain();
      }).catch(() => scopesRead.delete(scope));
    }
    return scopesRead.get(scope);
  }

  /**
   * Take the header of the dataset this history is of, one at a time: what
   * it requires follows what is shown, so every write asks for it. Resolves
   * once the one under way is taken; rejects when that fails with none known.
   * Only the first is waited for (`writeOnce`): taking one waits for cells
   * being opened and may read the dataset, and a step must not wait with it.
   * One that differs from the one known writes the record again. Once it is
   * retiring, the page may already show another dataset: none is begun, and
   * the header known stands (`retire` begins the first where none is).
   *
   * @returns {Promise<void>}
   */
  function takeHeader() {
    if (taking !== null) {
      takeAgain = true;
      return taking;
    }
    if (closing) return Promise.resolve();
    const sameAs = (a, b) => sameJson({ ...a, createdAt: null }, { ...b, createdAt: null });
    taking = header().then(taken => {
      if (closing && lastHeader !== null) return;
      const differs = lastHeader !== null && !sameAs(taken, lastHeader);
      if (lastHeader === null || differs) onHeader(taken);
      lastHeader = taken;
      readFields(taken.requires);
      if (differs) writeEntryAgain();
    }, error => {
      // A dataset changing under the capture keeps the header known; the next write takes a new one.
      if (lastHeader === null) throw error;
    }).finally(() => {
      taking = null;
      if (takeAgain) {
        takeAgain = false;
        void takeHeader().catch(() => {});
      }
    });
    return taking;
  }

  /** Start a saved state of its own for this history (a new one, or a copy of one taken elsewhere). */
  async function startEntry() {
    releaseLock();
    const id = createOpaqueId();
    release = await holdLock(locks, id) ?? (() => {});
    entryId = id;
    entryCreatedAt = now();
    resetKnown();
    markAll();
  }

  /** A load under way shows histories it may still take back (`history.loading`): what changed is written once it ends. */
  const loadUnderWay = () => history.loading === true;

  async function writeOnce() {
    if (store === null) return;
    if (removed && !closing && !loadUnderWay()) await goOnApart();
    if (!enabled()) return;
    if (held !== null && (!held.keeps || held.at === null || held.at === history.savePoint.changes)) return;
    held = null;
    if (loadUnderWay()) return;
    const trees = keptTrees();
    if (trees.length === 0 || !keepsContent(trees)) return;
    if (dirty.size === 0 && !dirtyAll && !dirtyEntry && entryId !== null) return;
    const taken = takeHeader();
    if (lastHeader === null) await taken;
    if (lastHeader === null) return;
    if (entryId === null) await startEntry();
    const mode = claiming ? 'claim' : (dirtyAll ? 'whole' : 'update');
    const app = await stamp();
    let batch;
    let savePoint;
    try {
      // The values it reads across awaits stay readable while it reads them (`value-pool.js` hold).
      const unhold = history.pool.hold();
      let prepared;
      savePoint = history.savePoint;
      try {
        prepared = await prepare(mode !== 'update');
      } finally {
        unhold();
      }
      // A load showed its histories while this was read: it is written whole once the load ends (`loaded`).
      if (loadUnderWay()) {
        markAll();
        return;
      }
      batch = prepared.batch;
      // Counted before the write: one that fails is followed by a whole write, which counts again.
      const bytes = ledger.apply(batch, mode !== 'update');
      const entry = entryRecord(prepared.listing, entryId, { kind: 'autosave', name: null, createdAt: entryCreatedAt, bytes, scopes: batch.scopes, app, savePoint });
      await store.write({ entry, owner, mode, ...storeBatch(batch) });
    } catch (error) {
      // What was taken is written again next time, whole: the changes are taken before their records are
      // read, so a read that fails (a value the history does not hold) loses none of them.
      markAll();
      if (error instanceof SavedStateRecordsGone) {
        // Something it left out as held was collected meanwhile: written whole, nothing assumed held.
        resetKnown();
        scheduleFlush();
        return;
      }
      if (error instanceof SavedStateGone || error instanceof SavedStateTaken) {
        // Removed meanwhile (the Stored dialog, another tab), or continued in another tab:
        // this history is kept again, whole, as a saved state of its own.
        releaseLock();
        entryId = null;
        claiming = false;
        resetKnown();
        scheduleFlush();
        return;
      }
      if (isRefusedForRoom(error)) {
        noRoom = true;
        onQuotaExceeded(await whatToRemove(store));
        return;
      }
      throw error;
    }
    claiming = false;
    failing = null;
    noRoom = false;
    remember(batch);
    announce();
    onKeeping(savePoint);
  }

  /** Settles once the store has answered, however long that takes: opened, or refused (which the next write then meets). */
  const storeAnswered = () => store.answered().then(() => {}, () => {});

  /** Write what changed (serialized: a change during a write is written next). Resolves to what it failed with, or null. */
  async function flush() {
    while (running !== null) await running;
    running = writeOnce().then(() => null, error => {
      // The person is told, and what to do where the failure says it (another tab holds the store, or it is silent);
      // the next change writes again, and a store that was silent is written once it answers: no change may follow.
      const silent = error?.code === STORAGE_SILENT;
      failing = silent ? 'silent' : 'failed';
      if (!saysWhatToDo(error)) console.warn('[autosave] The history could not be kept in this browser:', error);
      onWriteFailed(error, { last: closing });
      if (silent && !closing) void storeAnswered().then(scheduleFlush);
      return error;
    });
    try {
      return await running;
    } finally {
      running = null;
    }
  }

  /** Write what is left of a history being replaced. Nobody waits for it, so a silent store is waited for until it answers. */
  async function flushLast() {
    while ((await flush())?.code === STORAGE_SILENT) await storeAnswered();
  }

  const whenKept = entry => new Date(entry.updatedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

  /** The answer that leaves `candidate` where it is and offers it no more. */
  const startFreshFrom = candidate => ({
    label: 'Start fresh',
    run: () => {
      void store.update(candidate.id, entry => ({ ...entry, offered: false })).then(() => announce(), () => {});
    },
  });

  /**
   * The latest autosave of an earlier visit that is of this dataset (`own`), and, where there is none, the latest kept
   * under its id on other cells (`changed`); each null when there is none. Not this history's own, nor one the person
   * chose to start fresh from. This dataset's own header, which its first write takes, is compared with the one kept
   * (`session/same-cells.js`): one kept on other cells is not of it (a subset of a file, or its cells in another order,
   * keeps the file's id), and one kept under another id is, where the headers say it is this dataset opened another way.
   */
  async function keptEarlier() {
    const none = { own: null, changed: null };
    if (store === null || dataset.id === null) return none;
    let entries;
    try {
      const leaving = await savedStatesLeaving(store, locks);
      entries = (await store.list()).filter(entry => !leaving.has(entry?.id));
    } catch {
      return none;
    }
    await autosave.headerTaken();
    const ofThisDataset = entry => (entry.dataset?.id === dataset.id ? cellsAgree(entry) !== false
      : lastHeader !== null && datasetsOfHeadersAgree(entry.header, lastHeader) === true);
    const offerable = entries
      .filter(entry => entry?.schema === SAVED_STATE_SCHEMA && entry.kind === 'autosave'
        && entry.offered !== false && entry.id !== entryId && hasKept(entry))
      .sort((a, b) => b.updatedAt - a.updatedAt);
    // Its own work comes before later work on another file of the same cells.
    const own = offerable.find(entry => itsOwn(entry) && ofThisDataset(entry)) ?? offerable.find(ofThisDataset) ?? null;
    return { own, changed: own === null ? offerable.find(entry => entry.dataset?.id === dataset.id) ?? null : null };
  }

  /** Whether an entry was kept on this dataset, else on another file of the same cells. */
  const itsOwn = ({ dataset: of }) => of.id === dataset.id || of.name === dataset.name;
  /** Whether an entry was kept on the cells shown, or null where the two headers do not tell. */
  const cellsAgree = entry => (lastHeader === null ? null : cellsOfHeadersAgree(entry.header, lastHeader));

  /** Say that the work kept under this dataset's id is of other cells, and offer its steps here (`offerContinue`). */
  function offerReplay(kept, { notifications, onReplay }) {
    putOnOffer(notifications, kept.id, {
      type: 'info',
      category: 'session',
      duration: 0,
      message: `Your work kept here from ${whenKept(kept)} (${keptPhrase(kept)}) was on other cells than ${dataset.name ?? 'this dataset'} has now: `
        + `${cellsApart(cellsOfHeadersApart(kept.header, lastHeader))}. Its steps can be replayed on it, without those that name single cells.`,
      action: { label: 'Replay its steps', run: () => onReplay({ id: kept.id }) },
      secondaryAction: startFreshFrom(kept),
    });
    return kept.id;
  }

  // Taken now, while the dataset is the one shown: a history retired before
  // its first write still has a header to be written with.
  void takeHeader().catch(() => {});

  /**
   * The dataset's latest autosave there is to continue: whether it is of the
   * cells shown (`ofTheseCells`; false too where the two headers do not
   * tell), whether it is the dataset's own (`itsOwn`: else kept on another
   * file of the same cells), and whether another tab writes it (`elsewhere`).
   * With none, the latest kept under its id on other cells (`changed`). Null:
   * neither, or the dataset is being replaced.
   *
   * @returns {Promise<{candidate: Object, itsOwn: boolean, ofTheseCells: boolean, elsewhere: boolean}
   *   |{candidate: null, changed: Object}|null>}
   */
  async function toContinue() {
    const { own: candidate, changed } = await keptEarlier();
    if (closing) return null;
    if (candidate === null) return changed === null ? null : { candidate, changed };
    const elsewhere = await heldElsewhere(locks, candidate.id);
    return closing ? null : { candidate, itsOwn: itsOwn(candidate), ofTheseCells: cellsAgree(candidate) === true, elsewhere };
  }

  const autosave = Object.freeze({
    flush,
    /** The saved state this history is written into, or null before its first write. */
    get entryId() { return entryId; },
    /** A file holds all of the history as it was at `savePoint` (written there, or loaded from one): its saved state says so. */
    keptInFile(savePoint) {
      if (savePoint.changes <= filedTo) return;
      filedTo = savePoint.changes;
      writeEntryAgain();
    },
    holdsAll,
    /** Whether the browser refused the last write for room. */
    get noRoom() { return noRoom; },
    /**
     * Why a step made now is not kept in this browser, or null when its
     * write is on its way: a frame that keeps nothing, switched off, no storage, no room left, the last
     * write failed, the store gives no answer yet, or none can start yet (the
     * dataset's header is still being taken). What of it opening another
     * dataset or leaving the page would lose is asked about first
     * (`dataset-history.js` `unkept`, `unkeptIfLeft`).
     *
     * @returns {NotKeeping|null}
     */
    get notKeeping() {
      if (held?.keeps === false) return 'frame';
      if (!enabled()) return 'off';
      if (store === null) return 'unavailable';
      if (noRoom) return 'room';
      if (failing !== null) return failing;
      return lastHeader === null ? 'starting' : null;
    },
    /** The header of the dataset, once its first was taken (`takeHeader`); null where it could not be, and where it is not there yet unless `wait`. */
    async headerTaken({ wait = true } = {}) {
      if (wait && lastHeader === null) await taking?.catch(() => {});
      return lastHeader;
    },
    /** The saved states `ids` were removed: where this history is written into one, it goes on apart from it (`goOnApart`). */
    leave(ids) {
      if (entryId === null || closing || !ids.includes(entryId)) return;
      removed = true;
      scheduleFlush();
    },
    /** Write everything again now (the autosave switched on again, room made after it was full). */
    resume() {
      markAll();
      scheduleFlush();
    },
    /**
     * Load the saved state `saved` with `load` (which calls `history.load`)
     * and keep writing into it, not into a new one, unless another page
     * holds it: then it is loaded here as a copy (a saved state of its own).
     * Resolves to whether it was continued (false: a copy).
     *
     * @param {{id: string, createdAt: number}} saved
     * @param {() => Promise<void>} load
     * @returns {Promise<boolean>}
     */
    async continueFrom(saved, load) {
      const own = saved.id === entryId;
      const lock = own ? null : await holdLock(locks, saved.id);
      if (!own && lock === null) {
        await load();
        return false;
      }
      adoptNext = { ...saved, release: own ? release : lock };
      try {
        await load();
      } finally {
        if (adoptNext?.release !== null && adoptNext?.release !== undefined && !own) {
          // The load failed before it was taken: the lock goes.
          adoptNext.release();
        }
        adoptNext = null;
      }
      return true;
    },
    /**
     * Load with `load` a history that is somebody else's (a link's), and
     * write nothing until the person adds to it. Their own work kept
     * earlier stays as it is, and what they add is kept beside it.
     *
     * @param {() => Promise<void>} load
     * @param {{keeps?: boolean}} [options] - `keeps` false: nothing of it is ever written (a page in another site's frame)
     * @returns {Promise<void>} Rejects as `load` does
     */
    async holdUntilWork(load, { keeps = true } = {}) {
      const before = held;
      held = { at: null, keeps };
      try {
        await load();
        held = { at: history.savePoint.changes, keeps };
      } catch (error) {
        held = before;
        throw error;
      }
    },
    /**
     * The person's own work on this dataset, kept at an earlier visit, as a
     * line says it: when (`day`, short), how much, and the dataset's name where it was kept
     * under another. Null when there is none.
     *
     * @returns {Promise<{id: string, when: string, day: string, what: string, name: string|null}|null>}
     */
    async workKept() {
      const { own } = await keptEarlier();
      if (own === null || closing) return null;
      const { name } = own.dataset;
      return { id: own.id, when: whenKept(own), day: formatDay(own.updatedAt), what: keptPhrase(own), name: name === dataset.name ? null : name };
    },
    /**
     * Continue the dataset's latest autosave with no question, for a dataset
     * opened to go on with it (`dataset-history.js` `goOnWith`). What the
     * person has to decide is left to `offerContinue`: the dataset holds
     * other data in the fields the state uses, or other cells; the state was
     * kept on another file of the same cells; or another tab writes it.
     *
     * @param {{onContinue: (saved: {id: string, createdAt: number}) => void}} options
     * @returns {Promise<boolean>} Whether nothing is left to ask: it is continued, or none is kept
     */
    async goOn({ onContinue }) {
      const found = await toContinue();
      if (found === null) return true;
      const { candidate, itsOwn, elsewhere } = found;
      if (candidate === null || !itsOwn || elsewhere) return false;
      const kept = candidate.fields ?? null;
      if (describeFields !== null && kept !== null) {
        const shown = await Promise.resolve(describeFields(candidate.header.requires)).catch(() => null);
        if (closing) return true;
        if (shown === null || describeRequiredFieldChanges(kept, shown).length > 0) return false;
      }
      onContinue({ id: candidate.id, createdAt: candidate.createdAt });
      return true;
    },
    /**
     * Offer to continue this dataset's latest autosave (`keptEarlier`): a compact
     * notification with Continue and Start fresh. One open in another tab
     * is offered as a copy. With none to continue, the latest kept under this
     * id on other cells (the file changed, or another has its name) is said,
     * with what differs, and its steps are offered to be replayed here.
     * Resolves to the offered saved state's id, or null when there is none, once it is shown:
     * nothing is read for it. Whether the dataset shown holds the fields that
     * state uses as the one it was kept on did is read of the dataset, and
     * said on the card once it is known.
     *
     * @param {{notifications: import('../../utils/notices.js').NoticeCards, onContinue: (saved: {id: string, createdAt: number}) => void,
     *   onReplay?: ((saved: {id: string}) => void)|null}} options - `onReplay`: replays its steps on the dataset shown; null
     *   where the page cannot
     * @returns {Promise<string|null>}
     */
    async offerContinue({ notifications, onContinue, onReplay = null }) {
      const found = await toContinue();
      if (found === null) return null;
      if (found.candidate === null) return onReplay === null ? null : offerReplay(found.changed, { notifications, onReplay });
      const { candidate, ofTheseCells, elsewhere } = found;
      const when = whenKept(candidate);
      const what = keptPhrase(candidate);
      const pausedNote = candidate.kept?.paused ? ' Your changes while paused come back as one step.' : '';
      // One opened from elsewhere under another name is named: on the same cells, its matrix may hold other values.
      const { name } = candidate.dataset;
      const onThis = name === dataset.name || name === null ? ' on this dataset' : ` on ${name}, which has the same cells`;
      /** The offer's words; `on`: which dataset it was kept on, where that is known; `changes`: how the dataset shown differs from the one it was kept on. */
      const message = (on, changes) => {
        const otherData = changes.length === 0 ? '' : ` It was kept on other data: ${changes.join('; ')}.`;
        return elsewhere
          ? `This history is open in another tab (${what} from ${when}${on}).${otherData} Open a copy here?`
          : `Continue where you left off? Kept in this browser from ${when}${on}: ${what}.${otherData}${pausedNote}`;
      };
      // The same cells may carry other data: the fields the state uses say whether this is what it was kept on.
      const kept = candidate.fields ?? null;
      const id = putOnOffer(notifications, candidate.id, {
        type: 'info',
        category: 'session',
        message: message('', []),
        duration: 0,
        action: { label: elsewhere ? 'Open a copy here' : 'Continue', run: () => onContinue({ id: candidate.id, createdAt: candidate.createdAt }) },
        secondaryAction: startFreshFrom(candidate),
      });
      if (describeFields !== null && kept !== null) {
        const { requires } = candidate.header;
        // A page closed before it had read them all kept those it had: what differs is said, not that nothing does.
        const keptAll = requires.obs.every(key => kept.obs.some(([known]) => known === key)) && requires.var.every(key => kept.var.includes(key));
        describeFields(requires).then(shown => {
          // Answered or withdrawn meanwhile, it has nothing more to say.
          if (offer?.id !== id || !notifications.hasNotification(id)) return;
          const changes = describeRequiredFieldChanges(kept, shown);
          notifications.show({ id, message: message(ofTheseCells && keptAll && changes.length === 0 ? onThis : '', changes) });
        }, () => {});
      }
      return candidate.id;
    },
    /**
     * Stop following the history, once what changed is written. Call it
     * before the page shows another dataset: the writes it finishes keep the
     * last header taken of this one; its offer to continue goes. Settles once
     * its saved state is in no use here, which a silent store puts off until
     * it answers.
     */
    retire() {
      if (lastHeader === null) void takeHeader().catch(() => {});
      closing = true;
      retiring.abort();
      withdrawOffer();
      unsubscribe();
      return flushLast().finally(async () => {
        retired = true;
        liveAutosaves.delete(autosave);
        await releaseLock();
        if (letGoOnceRetired.length === 0) return;
        await Promise.all(letGoOnceRetired.map(letGo => letGo()));
        await savedStatesLeaving(store, locks);
      });
    },
  });
  liveAutosaves.add(autosave);
  broadcastChannel();
  return autosave;
}

/**
 * Every saved state of this browser, most recently written first, as the
 * lists show it: its kind and name, its dataset, when it was made and last
 * written, its steps, conversations and histories, its size, whether this
 * version can open it, and whether an open tab writes it (`held`: this tab,
 * another, or none; a removal waits for that tab). One removed that waits for
 * its tab is left out, but where `leaving` asks for it too (the Stored
 * dialog, which says what takes the room). Empty without IndexedDB.
 * Rejects where they cannot be read, so that nobody is told there are none:
 * the browser refuses them, or gives no answer in time (`storage-wait.js`).
 *
 * @param {ReturnType<typeof import('./autosave-store.js').createHistoryStore>|null} [store]
 * @param {{locks?: LockManager|null, late?: ((states: Array<Object>) => void)|null, leaving?: boolean, pressed?: boolean}} [options] -
 *   `late`: given the list that came after that time; `pressed`: a person or an agent asked for what fails without the list,
 *   so it is waited for by itself (`askOnPress`), whatever was silent before
 * @returns {Promise<Array<{id: string, kind: 'autosave'|'named', name: string|null,
 *   dataset: {id: string|null, name: string|null, ids: string[]}, createdAt: number, updatedAt: number, steps: number,
 *   chats: number, content: 'history'|'state'|'steps', paused: boolean, histories: Array<{id: string, name: string, steps: number}>, bytes: number,
 *   openable: boolean, header: object|null, held: 'this-tab'|'other-tab'|'none', leaving: boolean}>>} `header`: the session
 *   header it reopens by, null where this version cannot open it; `leaving`: it was removed, and goes once no tab writes it;
 *   `dataset.ids`: every id the listed states name that dataset by, its own first (a file's name, its address: one
 *   dataset has an id for each way it was opened)
 */
export async function readSavedStates(store = defaultHistoryStore(), {
  locks = globalThis.navigator?.locks ?? null, late = null, leaving: withLeaving = false, pressed = false,
} = {}) {
  if (store === null) return [];
  const removed = savedStatesLeaving(store, locks);
  const stored = removed.then(() => store.list());
  const holders = savedStateHolders(locks);
  const listed = Promise.all([stored, holders, removed]).then(([entries, heldBy, leaving]) => (
    describeStates(entries, heldBy, leaving).filter(state => withLeaving || !state.leaving)
  ));
  const answers = await (pressed ? askOnPress(() => Promise.all([stored, holders]), [null])
    : Promise.all([askDatabase(globalThis, () => stored, null), askStorage(globalThis, () => holders, null)]))
    // What refuses them refuses the list as well.
    .catch(() => []);
  if (!answers.includes(null)) return listed;
  listed.then(states => late?.(states)).catch(() => {});
  throw storageSilent(HISTORY_DATABASE);
}

/** The records `entries` as the lists show them; `heldBy`: who holds each (`savedStateHolders`); `leaving`: the ids of those removed. */
function describeStates(entries, heldBy, leaving) {
  const kept = entries.filter(entry => entry !== null && typeof entry === 'object' && typeof entry.id === 'string');
  const openable = entry => entry.schema === SAVED_STATE_SCHEMA;
  /** The ids each dataset was kept under, by what the headers say it holds. */
  const idsByDataset = new Map();
  for (const entry of kept) {
    if (!openable(entry) || typeof entry.dataset?.id !== 'string') continue;
    const key = contentKeyOf(entry.header);
    idsByDataset.set(key, [...(idsByDataset.get(key) ?? []), entry.dataset.id]);
  }
  const idsOf = entry => {
    const own = entry.dataset?.id ?? null;
    const others = openable(entry) ? idsByDataset.get(contentKeyOf(entry.header)) ?? [] : [];
    return [...new Set(own === null ? others : [own, ...others])];
  };
  return kept
    .map(entry => ({
      id: entry.id,
      kind: entry.kind === 'named' ? 'named' : 'autosave',
      name: typeof entry.name === 'string' ? entry.name : null,
      dataset: { id: entry.dataset?.id ?? null, name: entry.dataset?.name ?? null, ids: idsOf(entry) },
      createdAt: Number.isFinite(entry.createdAt) ? entry.createdAt : 0,
      updatedAt: Number.isFinite(entry.updatedAt) ? entry.updatedAt : 0,
      steps: Number.isSafeInteger(entry.stepCount) ? entry.stepCount : 0,
      lastStep: typeof entry.lastStep === 'string' ? entry.lastStep : null,
      chats: Number.isSafeInteger(entry.kept?.chats) ? entry.kept.chats : 0,
      content: ['state', 'steps'].includes(entry.content) ? entry.content : 'history',
      paused: entry.kept?.paused === true,
      histories: Array.isArray(entry.histories)
        ? entry.histories.map(history => ({ id: history.id, name: history.name, steps: history.steps }))
        : [],
      bytes: Number.isFinite(entry.bytes) ? entry.bytes : 0,
      openable: openable(entry),
      header: openable(entry) ? entry.header : null,
      inFile: entry.inFile === true,
      held: heldBy(entry.id),
      leaving: leaving.has(entry.id),
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : 1));
}

/**
 * `readSavedStates`, empty where they cannot be read: for whoever shows them
 * beside something else, or goes on without them.
 *
 * @param {Parameters<typeof readSavedStates>} asked
 * @returns {ReturnType<typeof readSavedStates>}
 */
export function listSavedStates(...asked) {
  return readSavedStates(...asked).catch(() => []);
}

/**
 * Open a saved state for loading into the history
 * (`SessionSerializer.loadSavedHistory`): its session header, then its
 * histories whole (steps, turns, journal and conversations) with the values
 * the active head shows, then every other value. Every array is checked
 * against its digest and every value against its hash.
 *
 * `stored` (of `readEager` and `readRest`): the history's pool keeps arrays
 * in this same store (`poolStorage`), so only the values the head shows are
 * read with their arrays. Every other value (`shapes`) and every step's
 * parameters come as shapes (`value-pool.js`), each value still checked
 * against its hash; the pool holds their arrays where they are and checks
 * each against its digest when a move first reads it.
 *
 * @param {string} id
 * @param {ReturnType<typeof import('./autosave-store.js').createHistoryStore>|null} [store]
 * @returns {Promise<import('../session/session-serializer.js').SavedHistorySource & {entry: object}>}
 */
export async function openSavedState(id, store = defaultHistoryStore()) {
  if (store === null) throw Object.assign(new Error('This browser keeps no saved states (it gives this site no IndexedDB).'), { code: 'saved-states-not-kept' });
  await requireAnswer(store);
  const read = await store.read(id);
  if (read === null) throw Object.assign(new Error('This saved state is no longer kept in this browser.'), { code: 'saved-state-gone' });
  const { entry } = read;
  if (entry.schema !== SAVED_STATE_SCHEMA) {
    throw Object.assign(new Error('This saved state was kept by another version of Cellucid, which this version cannot open.'), { code: 'saved-state-version' });
  }
  const damaged = what => Object.assign(new Error(`This saved state is missing ${what}; it cannot be opened.`), { code: 'saved-state-incomplete' });
  const arrays = new Map();
  const partSkeletons = new Map();
  const values = new Map();
  const joiner = partJoiner({
    skeletonOf: name => {
      if (!partSkeletons.has(name)) throw damaged('a part of a value');
      return partSkeletons.get(name);
    },
    arrayOf: digest => {
      if (!arrays.has(digest)) throw damaged('an array its values hold');
      return arrays.get(digest);
    },
  });

  /** The same joins with every array named by its digest (a shape), never read. */
  const shapeJoiner = partJoiner({
    skeletonOf: name => {
      if (!partSkeletons.has(name)) throw damaged('a part of a value');
      return partSkeletons.get(name);
    },
    arrayOf: digest => {
      parseArrayDigest(digest);
      return Object.freeze({ [ARRAY_KEY]: digest });
    },
  });

  /** The parts whose arrays were read (a part first met for a shape is walked again when a value needs its arrays). */
  const partsWithArrays = new Set();

  /** Read the arrays `digests` name that were not read yet, each checked against its digest. */
  async function loadArrays(digests) {
    const wanted = [...new Set(digests)].filter(digest => !arrays.has(digest));
    const records = await store.readMany('arrays', wanted);
    for (const digest of wanted) {
      const record = records.get(digest);
      if (record === undefined) throw damaged('an array its values hold');
      const array = record.encoding === 'raw' ? record.data : await decodeArray({ digest, encoding: record.encoding }, record.data, null);
      await verifyArray(array, digest);
      arrays.set(digest, array);
    }
  }

  /** Read the parts and arrays `skeletons` reach, through the parts (`withArrays` false: the parts alone). */
  async function loadReach(skeletons, withArrays = true) {
    let queue = [...skeletons];
    while (queue.length > 0) {
      const named = [...new Set(queue.flatMap(skeletonParts))];
      const fresh = named.filter(name => !partSkeletons.has(name));
      const [parts] = await Promise.all([store.readMany('parts', fresh), loadArrays(withArrays ? queue.flatMap(skeletonArrays) : [])]);
      for (const name of fresh) {
        const part = parts.get(name);
        if (part === undefined) throw damaged('a part of a value');
        partSkeletons.set(name, part.skeleton);
      }
      queue = [];
      for (const name of named) {
        if (!fresh.includes(name) && (!withArrays || partsWithArrays.has(name))) continue;
        if (withArrays) partsWithArrays.add(name);
        queue.push(partSkeletons.get(name));
      }
    }
  }

  async function loadValues(hashes) {
    const wanted = [...hashes].filter(hash => !values.has(hash));
    const records = await store.readMany('values', wanted);
    for (const hash of wanted) if (!records.has(hash)) throw damaged('a value its steps refer to');
    await loadReach([...records.values()].map(record => record.skeleton));
    const out = new Map();
    for (const [hash, record] of records) {
      const value = joiner.join(record.skeleton);
      if (await hashValue(value) !== hash) throw Object.assign(new Error('A value of this saved state does not match its hash; it cannot be opened.'), { code: 'saved-state-value-damaged' });
      values.set(hash, value);
      out.set(hash, value);
    }
    return out;
  }

  /** The cells of each scope its computed results name, by the scope's digest. */
  async function loadScopes() {
    const scopes = Object.entries(entry.scopes ?? {});
    await loadArrays(scopes.map(([, digest]) => digest));
    return new Map(scopes.map(([scope, digest]) => [scope, arrays.get(digest)]));
  }

  /** The values of `hashes` not read yet, as shapes: their parts read, their arrays left where they are. */
  async function loadShapes(hashes) {
    const wanted = [...hashes].filter(hash => !values.has(hash));
    const records = await store.readMany('values', wanted);
    for (const hash of wanted) if (!records.has(hash)) throw damaged('a value its steps refer to');
    await loadReach([...records.values()].map(record => record.skeleton), false);
    const out = new Map();
    for (const [hash, record] of records) {
      const shape = shapeJoiner.join(record.skeleton);
      if (await hashShape(shape) !== hash) throw Object.assign(new Error('A value of this saved state does not match its hash; it cannot be opened.'), { code: 'saved-state-value-damaged' });
      out.set(hash, shape);
    }
    return out;
  }

  const by = (list, history) => list.filter(item => item.history === history);
  const histories = [];
  const stepSkeletons = [];
  for (const head of read.histories) {
    const steps = by(read.steps, head.id).map(({ step }) => step);
    const journal = by(read.journal, head.id).map(({ entry: record }) => record);
    for (const step of [...steps, ...journal.flatMap(record => (record.purged ? [] : [...record.before.steps, ...record.after.steps]))]) {
      stepSkeletons.push(step.params, step.outcome);
    }
    const chats = by(read.chats, head.id).map(chat => {
      const messages = read.messages
        .filter(message => message.history === head.id && message.conversation === chat.conversation)
        .sort((a, b) => a.index - b.index)
        .map(message => message.message);
      if (messages.length !== chat.count) throw damaged('messages of a conversation');
      return [chat.conversation, joinTranscript(chat.head, messages)];
    });
    histories.push({
      ...head,
      steps: inIdOrder(steps),
      turns: by(read.turns, head.id).map(({ turn }) => turn).sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0)),
      journal: inIdOrder(journal),
      chats,
    });
  }
  const joinStepsWith = joins => list => list.map(step => ({ ...step, params: joins.join(step.params), outcome: joins.join(step.outcome) }));

  return {
    entry,
    header: entry.header,
    content: entry.content,
    chrome: entry.chrome,
    stamps: { app: entry.app, actions: entry.actions },
    async readEager({ stored = false } = {}) {
      await loadReach(stepSkeletons, !stored);
      const joinSteps = joinStepsWith(stored ? shapeJoiner : joiner);
      const active = histories.find(history => history.id === entry.activeHistory);
      if (active === undefined) throw Object.assign(new Error('This saved state names an active history it does not hold; it cannot be opened.'), { code: 'saved-state-history-missing' });
      const history = {
        dataset: active.dataset,
        activeHistory: entry.activeHistory,
        histories: histories.map(history => ({
          ...history,
          steps: joinSteps(history.steps),
          journal: history.journal.map(record => (record.purged ? record : {
            ...record, before: { ...record.before, steps: joinSteps(record.before.steps) }, after: { ...record.after, steps: joinSteps(record.after.steps) },
          })),
        })),
      };
      const shown = valuesAtStep(active.steps, active.headId);
      // A saved state of steps only holds no value: it opens as a replay plan.
      const eager = entry.content === 'steps' ? new Map()
        : await loadValues(new Set([...Object.values(shown), ...Object.values(active.paused?.draft ?? {})]));
      return { history, values: eager, computed: { scopes: await loadScopes(), results: [] } };
    },
    async readRest({ stored = false } = {}) {
      const hashes = new Set();
      for (const history of histories) {
        for (const step of everyStep(history)) stepHashes(step, hashes);
        for (const hash of Object.values(history.paused?.draft ?? {})) hashes.add(hash);
      }
      const none = entry.content === 'steps';
      return {
        values: none || stored ? new Map() : await loadValues(hashes),
        shapes: none || !stored ? new Map() : await loadShapes(hashes),
        chats: [], journals: [], params: [],
      };
    },
    async cancel() {},
  };
}

/**
 * Rename a saved state.
 *
 * @param {string} id
 * @param {string} name
 * @param {ReturnType<typeof import('./autosave-store.js').createHistoryStore>|null} [store]
 */
export async function renameSavedState(id, name, store = defaultHistoryStore()) {
  const exact = String(name).trim();
  if (exact.length === 0) throw new ContractError('saved-state-name', 'A saved state needs a name');
  if (store === null) return false;
  const renamed = await store.update(id, entry => ({ ...entry, name: exact }));
  if (renamed) announce();
  return renamed;
}

/**
 * A file now holds all of the saved states `written`, each as it was when it
 * had last changed at its `updatedAt`: one changed since stays nowhere else.
 *
 * @param {Iterable<{id: string, updatedAt: number}>} written
 * @param {ReturnType<typeof import('./autosave-store.js').createHistoryStore>|null} [store]
 * @returns {Promise<void>}
 */
export async function markInFile(written, store = defaultHistoryStore()) {
  if (store === null) return;
  let marked = false;
  for (const { id, updatedAt } of written) {
    marked = await store.update(id, entry => (entry.updatedAt === updatedAt ? { ...entry, inFile: true } : entry)) || marked;
  }
  if (marked) announce();
}

/**
 * Remove the saved states `ids` (null: every one), with every value, part
 * and array no saved state left refers to. The one way saved states are
 * removed (the Stored dialog, My datasets, Saved states): a removal resumes
 * an autosave out of room, in this page and the others. Each is removed
 * holding its lock, so no page starts writing it meanwhile. One an open tab
 * writes (this one included) is in use and stays: with `whenFree`, until that
 * tab lets it go or closes (the module's note), else as it is. Never throws.
 *
 * @param {Iterable<string>|null} ids
 * @param {ReturnType<typeof import('./autosave-store.js').createHistoryStore>|null} [store]
 * @param {{locks?: LockManager|null, whenFree?: boolean}} [options]
 * @returns {Promise<{removed: number, held: number}>} `held`: how many stay, in use
 */
export async function removeSavedStates(ids, store = defaultHistoryStore(), { locks = globalThis.navigator?.locks ?? null, whenFree = false } = {}) {
  if (store === null) return { removed: 0, held: 0 };
  let removed = 0;
  const free = [];
  const held = [];
  const releases = [];
  try {
    const kept = (await store.list()).map(entry => entry.id);
    const asked = ids === null ? kept : [...ids].filter(id => kept.includes(id));
    for (const id of asked) {
      const release = await takeLock(locks, id);
      if (release === null) {
        held.push(id);
        continue;
      }
      releases.push(release);
      free.push(id);
    }
    removed = await removeNow(store, free);
  } catch {
    // What could not be removed stays listed.
  } finally {
    for (const release of releases) release();
  }
  if (whenFree && held.length > 0) {
    for (const id of held) await goesOnceFree(globalThis, savedStateLockName(id));
    announce({ leaving: held });
  }
  return { removed, held: held.length };
}

/**
 * Remove values, parts and arrays that no saved state refers to any more
 * and no open page's history keeps (once a page has started its history,
 * and when one ends: what a replaced value, a removed state or a closed page
 * left). Never throws.
 *
 * @param {ReturnType<typeof import('./autosave-store.js').createHistoryStore>|null} [store]
 * @param {{locks?: LockManager|null}} [options]
 */
export async function collectSavedStates(store = defaultHistoryStore(), { locks = globalThis.navigator?.locks ?? null } = {}) {
  if (store === null) return;
  try {
    await store.answered();
    await store.collect({ dead: await deadPools(store, locks) });
  } catch {
    // Collected next time.
  }
}

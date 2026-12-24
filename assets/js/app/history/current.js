/**
 * @fileoverview The page's open history and this browser's saved histories,
 * published once for everything that shows or reads them: the State panel,
 * the agent's history reads, the keyboard's undo and redo.
 *
 * The dataset lifecycle publishes the history it creates for the dataset
 * shown (`setCurrentHistory(history)`) and withdraws it when the dataset
 * goes (`setCurrentHistory(null)`); the autosave publishes the store of
 * saved histories (`setSavedHistories(store)`). Readers subscribe and read
 * the current values; none of them keeps a history of its own. While this
 * browser does not keep the history shown, the lifecycle says so here too
 * (`setNotKept`), and while a saved state or a session is opening, which
 * shows another history once it is read (`setHistoryOpening`).
 *
 * @module app/history/current
 */

import { createListenerSet } from '../../utils/listener-set.js';

/**
 * The saved histories of this browser (autosaved and named), as the State
 * panel's Saved states dialog uses them.
 *
 * @typedef {object} SavedHistoryEntry
 * @property {string} id
 * @property {string|null} name - Null for an autosave
 * @property {'autosave'|'named'} kind
 * @property {{id: string, name: string|null, ids: string[]}} dataset - `ids`: every id the list names it by
 * @property {number} createdAt
 * @property {number} updatedAt
 * @property {number} steps
 * @property {number} bytes
 * @property {boolean} [current] - The history of the dataset shown now
 * @property {boolean} [inFile] - Whether a file holds all of it (`readSavedStates`)
 * @property {'this-tab'|'other-tab'|'none'} [held] - Whether an open tab's autosave writes it (`readSavedStates`)
 *
 * @typedef {object} SavedHistories
 * @property {(options?: {late?: ((states: SavedHistoryEntry[]) => void)|null, pressed?: boolean}) => Promise<SavedHistoryEntry[]>} list -
 *   Rejects where they cannot be read; `late`: given the list of a storage that answered too late to be waited for;
 *   `pressed`: somebody asked for what fails without it (`readSavedStates`)
 * @property {() => Promise<SavedHistoryEntry[]>} ofShown - Those of the dataset shown, however it was opened
 * @property {(id: string, options?: {heavy?: Function|null, signal?: AbortSignal|null}) => Promise<{opened: boolean, problem: string|null, code: string|null}>} open - Reopen it to
 *   continue it (its dataset first when another one is shown); when it was not opened, why (null when said where it
 *   happened; `code` `needs-person` when the page offers the person to reopen its file); `signal` stops its restore
 * @property {(id: string, options?: {signal?: AbortSignal|null, onStep?: Function|null}) => Promise<{history: string, report: object[]}>} replay -
 *   Apply its steps again, by name, on the dataset shown, in a new history linked to it (`dataset-history.js` `replay`)
 * @property {(id: string, name: string) => Promise<boolean>} rename - Whether it was renamed
 * @property {(id: string) => Promise<{removed: number, held: number}>} remove - Whether it was removed, or stays, in use
 * @property {(name: string|null, options?: {content?: 'history'|'state'|'steps', results?: 'include'|'recompute',
 *   signal?: AbortSignal|null}) => Promise<object>} saveAs -
 *   Keep the history shown under this name (null: a name of the dataset and the time); the saved state's entry.
 *   `signal` stops it until its write begins
 * @property {(listener: () => void) => () => void} [subscribe] - Told when the list changes
 */

let history = null;
/** @type {SavedHistories|null} */
let saved = null;
/** @type {{sentence: string, say: () => void}|null} */
let notKept = null;
let opening = false;
const listeners = createListenerSet('the current history');

function notify() {
  listeners.notify();
}

function requireSavedHistories(store) {
  if (store === null) return null;
  for (const name of ['list', 'ofShown', 'open', 'replay', 'rename', 'remove', 'saveAs']) {
    if (typeof store?.[name] !== 'function') throw new TypeError(`Saved histories need ${name}()`);
  }
  return store;
}

/** @param {object|null} next - The history of the dataset shown (`createHistoryController`), or null */
export function setCurrentHistory(next) {
  if (next !== null && (typeof next?.subscribe !== 'function' || typeof next?.undo !== 'function')) {
    throw new TypeError('The current history must be a history (createHistoryController)');
  }
  if (next === history) return;
  history = next;
  notify();
}

/** The history of the dataset shown, or null. */
export function getCurrentHistory() {
  return history;
}

/** @param {SavedHistories|null} store */
export function setSavedHistories(store) {
  const exact = requireSavedHistories(store);
  if (exact === saved) return;
  saved = exact;
  notify();
}

/** This browser's saved histories, or null while none are kept. */
export function getSavedHistories() {
  return saved;
}

/**
 * The history shown is not kept in this browser now, and why (`sentence`;
 * `say` shows the notice that says it, again), or null once it is.
 *
 * @param {{sentence: string, say: () => void}|null} next
 */
export function setNotKept(next) {
  if (next === notKept) return;
  notKept = next;
  notify();
}

/** Why the history shown is not kept in this browser now (`setNotKept`), or null. */
export function getNotKept() {
  return notKept;
}

/**
 * Whether a saved state or a session is opening: what is added to the
 * history shown meanwhile may go with it.
 *
 * @param {boolean} next
 */
export function setHistoryOpening(next) {
  if (next === opening) return;
  opening = next;
  notify();
}

/** Whether a saved state or a session is opening (`setHistoryOpening`). */
export function isHistoryOpening() {
  return opening;
}

/**
 * Be told when the current history or the saved-history store is replaced,
 * or whether the history is kept, or another is opening, changes.
 * @param {() => void} listener
 * @returns {() => void} unsubscribe
 */
export function subscribeCurrentHistory(listener) {
  return listeners.add(listener);
}

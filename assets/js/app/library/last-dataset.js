/**
 * @fileoverview The dataset a start goes on with: the one this tab showed
 * before it was loaded again, else the one the person opened last in this
 * browser (`my-datasets.js`).
 *
 * It opens by itself where the page can open it with no click: a link, a
 * Cellucid server, and a file or folder of this computer the browser still
 * lets the page read. A sample never does, nor a dataset another tab has
 * open with its work: two tabs would write one history. What does not open
 * by itself is the first of the start's list
 * (`ui/onboarding/start-window.js`), one click away.
 *
 * One opened from several places is one dataset: it opens from the one last
 * used, whichever of them the tab showed.
 *
 * Which dataset the tab shows is in its sessionStorage, never in the
 * address: two tabs on two datasets each come back to their own, and one
 * that closed its dataset comes back with none.
 *
 * @module app/library/last-dataset
 */

import { datasetOfState, opensAs } from './my-datasets.js';
import { keptLocalFileInTime, localHandlesAvailable, readPermissionOf } from './local-file-handles.js';
import { readSavedStates } from '../history/autosave.js';
import { webStorage } from '../../utils/web-storage.js';

const TAB_KEY = 'cellucid:tab-dataset';

function tabStorage() {
  return webStorage('sessionStorage');
}

/**
 * Note the dataset this tab shows: its identity id, or null for none. Never
 * throws.
 *
 * @param {string|null} id
 * @param {Storage|null} [storage]
 */
export function rememberTabDataset(id, storage = tabStorage()) {
  try {
    storage?.setItem(TAB_KEY, id ?? '');
  } catch {
    // No note: the tab comes back to the dataset opened last.
  }
}

/**
 * What this tab showed before it was loaded again: a dataset's identity id,
 * null for none; undefined in a tab that noted nothing. Never throws.
 *
 * @param {Storage|null} [storage]
 * @returns {string|null|undefined}
 */
export function tabDataset(storage = tabStorage()) {
  try {
    const value = storage?.getItem(TAB_KEY) ?? null;
    return value === null ? undefined : value === '' ? null : value;
  } catch {
    return undefined;
  }
}

/** Whether the browser lets this page read the file or folder of `entry` with no click. */
async function readableNow(entry) {
  if (!localHandlesAvailable()) return false;
  const kept = await keptLocalFileInTime(entry.source.dataset);
  return kept !== null && await readPermissionOf(kept) === 'granted';
}

/** Whether another tab writes a history of `entry`. */
async function openElsewhere(entry) {
  return (await readSavedStates()).some(state => state.held === 'other-tab' && datasetOfState(state, [entry]) !== null);
}

/**
 * The dataset of the list to open by itself at a start, or null.
 *
 * @param {ReadonlyArray<Object>} entries - My datasets, most recently opened first
 * @param {{tab?: string|null, readable?: (entry: Object) => Promise<boolean>, elsewhere?: (entry: Object) => Promise<boolean>}} [asked] -
 *   `tab`: `tabDataset()`; `readable`, `elsewhere`: asked of the browser. One that gives no answer opens nothing by itself
 * @returns {Promise<Object|null>}
 */
export async function lastDatasetToOpen(entries, { tab = tabDataset(), readable = readableNow, elsewhere = openElsewhere } = {}) {
  const entry = tab === undefined ? entries[0] : entries.find(each => opensAs(each, tab));
  if (entry === undefined || entry.source.kind === 'sample') return null;
  try {
    if (entry.source.kind === 'file' && !await readable(entry)) return null;
    return await elsewhere(entry) ? null : entry;
  } catch {
    return null;
  }
}

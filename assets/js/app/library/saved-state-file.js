/**
 * @fileoverview A saved state of this browser written to a
 * `.cellucid-session` file (format 5, `session/history-file.js`) without
 * opening it: what a library file holds of each one (`library-file.js`), and
 * what **Save to a file** beside a saved state writes
 * (`ui/modules/state/saved-states-dialog.js`). A history that is shown is
 * written by Save… instead (`session/share-scope.js` `writeSharedHistory`),
 * which has its analysis results at hand.
 *
 * @module app/library/saved-state-file
 */

import { namedComputed, writeHistoryFile } from '../session/history-file.js';
import { actionStamps, appStamp } from '../session/app-stamp.js';
import { carriedLibrary, ownLibraryNamed } from '../session/own-files.js';
import { recordFields } from '../history/model.js';
import { openSavedState } from '../history/autosave.js';
import { defaultHistoryStore } from '../history/autosave-store.js';
import { getActionCatalog, getStateDomains } from '../actions/index.js';
import { staleOfRecords } from '../history/provenance.js';
import { pageVersion } from '../utils/page-version.js';
import { throwIfAborted } from '../../utils/abort.js';

/**
 * What each history of a library file holds: all of what its saved state
 * keeps, as the person's own backup, conversations included (they can be
 * private: the export says so). `content` is the saved state's own (the
 * history, the current state only, or the steps only).
 */
export const SAVED_STATE_FILE_SCOPE = Object.freeze({
  content: 'history', results: 'include', notes: true, chats: true, journal: true, times: 'exact', source: 'full',
});

const HISTORY_KEYS = Object.freeze(recordFields('History'));

/** Branch ids in their order (`b1`, `b2`, … by number). */
function branchOrder(a, b) {
  return Number(a.slice(1)) - Number(b.slice(1));
}

/**
 * The saved state `id`, read whole from this browser, as a session file.
 *
 * @param {string} id
 * @param {{store?: ReturnType<typeof defaultHistoryStore>, app?: {version: string, catalog: string}|null, version?: string|null,
 *   catalog?: ReturnType<typeof getActionCatalog>, domains?: ReturnType<typeof getStateDomains>, signal?: AbortSignal|null}} [options] -
 *   `app`: the stamp of what writes it (made here for `version` when null); `signal`: ends it, between its reads and while it writes
 * @returns {Promise<{blob: Blob, paused: boolean, updatedAt: number}>} `paused`: changes made while recording was
 *   paused were left out; `updatedAt`: when what was written had last changed (`autosave.js` `markInFile`)
 */
export async function savedStateAsSessionFile(id, {
  store = defaultHistoryStore(), app = null, version = pageVersion(), catalog = getActionCatalog(), domains = getStateDomains(), signal = null,
} = {}) {
  const source = await openSavedState(id, store);
  throwIfAborted(signal);
  const eager = await source.readEager();
  throwIfAborted(signal);
  const rest = await source.readRest();
  throwIfAborted(signal);
  const values = new Map([...eager.values, ...rest.values]);
  const paused = eager.history.histories.some(history => history.paused?.draft != null);
  // A file holds no paused draft (a page squashes it into a step first; a
  // saved state is not a page): it is left out, the recording stays paused.
  const histories = eager.history.histories.map(history => ({
    ...Object.fromEntries(HISTORY_KEYS.map(key => [key, history[key]])),
    paused: history.paused === null ? null : { ...history.paused, draft: null },
  }));
  const scope = {
    histories: histories.map(history => history.id),
    branches: histories.map(history => ({ history: history.id, branches: history.branches.map(branch => branch.id).sort(branchOrder) })),
    ...SAVED_STATE_FILE_SCOPE,
    // What the saved state holds: the history, the current state only, or the steps only (no values, results run again).
    content: source.content,
    results: source.content === 'steps' ? 'recompute' : SAVED_STATE_FILE_SCOPE.results,
  };
  const steps = histories.flatMap(history => [
    ...history.steps, ...history.journal.flatMap(entry => (entry.purged ? [] : [...entry.before.steps, ...entry.after.steps])),
  ]);
  const staleAt = staleOfRecords({ histories, valueOf: hash => values.get(hash), domains, catalog });
  const blob = await writeHistoryFile({
    header: source.header,
    app: app ?? await appStamp({ catalog, version }),
    actions: await actionStamps(steps, catalog),
    scope,
    history: { activeHistory: eager.history.activeHistory, histories },
    // Which steps are stale at each head, by the history's own rule over the saved state's values.
    stale: histories.flatMap(history => staleAt(history.id, history.headId)),
    valueOf: hash => values.get(hash),
    // A saved state's computed results are kept with its dataset in this browser (`data/kept/computed-store.js`),
    // which is not open here: each travels as its recipe with the cells it ran on, and is computed again where the
    // file is opened.
    computed: {
      results: namedComputed({ activeHistory: eager.history.activeHistory, histories }, hash => values.get(hash), scope).results
        .map(({ id, code, scope: cells, elements }) => ({ id, code, scope: cells, shown: false, carry: false, elements })),
      scopes: Object.fromEntries(eager.computed.scopes),
      read: null,
    },
    library: await carriedLibrary(ownLibraryNamed(histories, hash => values.get(hash))),
    chrome: source.chrome,
    signal,
  });
  return { blob, paused, updatedAt: source.entry.updatedAt };
}

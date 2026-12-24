/**
 * @fileoverview Which tab answered each connection last, known to every tab
 * of this browser. The relay sends a connection's call to the tab the person
 * used last, so its calls can go from one dataset to another; what a tab
 * remembers of a connection (`agent-calls.js` `historySeen`) cannot say that
 * another tab answered since.
 *
 * Kept in `localStorage` (`cellucid:agent-last-answers`): per connection, the
 * id of the history the last answer was given from and when. No name and
 * nothing of a dataset. A connection unused for as long as the relay keeps
 * one is let go with the next answer, so the record holds only connections
 * that can still call.
 *
 * @module app/agent/bridge/last-answers
 */

import { webStorage } from '../../../utils/web-storage.js';

const LAST_ANSWERS_STORAGE_KEY = 'cellucid:agent-last-answers';

/** How long a connection is remembered unused: as long as the relay keeps it (`relay/pairing.js` `CONNECTION_SECONDS`). */
const KEPT_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * @param {{storage?: {getItem: Function, setItem: Function}|null, now?: () => number}} [options] -
 *   `storage`: left out, this browser's `localStorage`; null keeps nothing
 * @returns {{of: (connectionId: string) => (string|null), note: (connectionId: string, historyId: string) => void}}
 *   `of`: the history a connection's last answer was given from, in whichever tab, or null
 */
export function createLastAnswers({ storage, now = () => Date.now() } = {}) {
  const store = () => (storage === undefined ? webStorage('localStorage') : storage);

  /** @returns {Map<string, {history: string, at: number}>} The connections used recently enough. */
  function read() {
    try {
      const kept = JSON.parse(store()?.getItem(LAST_ANSWERS_STORAGE_KEY) ?? 'null');
      if (kept === null || typeof kept !== 'object') return new Map();
      return new Map(Object.entries(kept).filter(([, answer]) => typeof answer?.history === 'string'
        && Number.isFinite(answer.at) && now() - answer.at <= KEPT_MS));
    } catch {
      return new Map();
    }
  }

  return Object.freeze({
    of: connectionId => read().get(connectionId)?.history ?? null,
    note(connectionId, historyId) {
      const answers = read();
      answers.set(connectionId, { history: historyId, at: now() });
      try {
        store()?.setItem(LAST_ANSWERS_STORAGE_KEY, JSON.stringify(Object.fromEntries(answers)));
      } catch {
        // A browser that keeps nothing: each tab names its dataset with its first answer, and says no more.
      }
    },
  });
}

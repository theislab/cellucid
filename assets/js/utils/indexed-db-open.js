/**
 * @fileoverview The connection to an IndexedDB database, opened so that no
 * wait on it is endless, in this tab or in another: how each of the app's
 * databases is held (`indexed-db-store.js`, `indexed-db-database.js`, the
 * community annotation file cache).
 *
 * An open waits for every other connection to the same database when it
 * asks for a newer version: the browser asks each of them to close
 * (`versionchange`), and while one stays open the open waits, telling only
 * its own `blocked`. A tab that never closes on `versionchange` holds every
 * newer tab's open forever. So:
 *
 * - each connection closes itself on `versionchange`, and the database is
 *   opened again on its next use: an open by a tab of a newer build is never
 *   blocked by this one;
 * - an open that is `blocked` all the same (a connection of a tab that does
 *   not close) fails at once, saying which tab to close, instead of
 *   waiting; a connection the browser grants it later is closed;
 * - an open of a version older than the one stored (this tab runs an older
 *   build than the tab that upgraded the database) fails saying to reload;
 * - a connection the browser closes on its own (`close`: the site's data
 *   cleared, a disk failure) is forgotten, so the next use opens again.
 *
 * An open may also get no answer at all: the browser's storage process
 * hangs, or its disk does. Nothing of that is told to the page, so an open
 * is given a time (`ANSWER_WITHIN_MS`), after which it fails, and every use
 * after it fails at once, until the answer comes: a connection granted late
 * is the one used from then on. Whoever must tell silence from a "no" waits
 * for the answer itself (`answered`). What is kept in this browser is only
 * ever kept beside what a person asked for, so a storage that is silent costs
 * them that time once, and never the data they open: the same time is all
 * they wait for every question an opening asks of it (`storage-wait.js`).
 *
 * A transaction that comes to nothing says why in a different place in each
 * browser: `committed` is the one that hears it.
 *
 * @module utils/indexed-db-open
 */

import { isCancellation, onAbort } from './abort.js';
import { createDeadline } from './deadline.js';
import { measureOf } from './machine.js';

/** What the open of a database another tab holds open fails with (`code`): close that tab. */
export const STORAGE_BLOCKED = 'storage-blocked';
/** What the open of a database a tab of a newer build has upgraded fails with (`code`): reload this tab. */
export const STORAGE_NEWER = 'storage-newer';
/** What the use of a database whose open gets no answer fails with (`code`), until it does. */
export const STORAGE_SILENT = 'storage-silent';

/**
 * How long this browser's storage may go without an answer before what a
 * person asked for goes on without it: an open, or an upgrade under way, here,
 * and every question an opening or a click asks together (`storage-wait.js`).
 * A database opens in milliseconds, on a disk that has to wake in a second or
 * two; one judged silent too early is used all the same once it answers. Only
 * the first visit to a site, which has nothing kept, takes many writes to the
 * disk before it does (measured: 23_decisions_partial_reading.md).
 */
export const ANSWER_WITHIN_MS = 5000;

/** `ANSWER_WITHIN_MS`, or what the machine is held at (`utils/machine.js`, `storageAnswerMs`). */
export const answerWithinMs = () => measureOf('storageAnswerMs', () => ANSWER_WITHIN_MS);

/**
 * A failure that says what to do, with the `code` its kind is told apart by.
 * Its sentence is whole: the browser's own words for it ("An attempt was
 * made to open a database using a lower version…") go to the console, not
 * after the sentence a person reads (`utils/errors.js` `failureText` says a
 * cause after its failure).
 */
function storageFailure(code, message, browserError = undefined) {
  if (browserError !== undefined) console.warn(`[storage] ${message}`, browserError);
  return Object.assign(new Error(message), { code });
}

/** Whether `error` is one of these failures: its sentence is whole, and says what to do. */
export function saysWhatToDo(error) {
  return [STORAGE_BLOCKED, STORAGE_NEWER, STORAGE_SILENT].includes(/** @type {any} */ (error)?.code);
}

/** What the use of the database `databaseName` fails with while it gives no answer. */
export function storageSilent(databaseName) {
  return storageFailure(STORAGE_SILENT, `This browser's storage gives no answer yet (${databaseName}): nothing can be read from it or kept in it until it does. If that lasts, restart the browser.`);
}

/**
 * Settles with a transaction: resolved once it has committed, rejected with
 * why nothing of it was kept.
 *
 * Why is what its first request to fail said. The transaction has no error
 * yet at that request's `error` event, in any browser, and in Safari none
 * even at its `abort` once it was told to commit (`commit()`); in Firefox the
 * `abort` of a storage full to its end says an `UnknownError`, for there is no
 * room to undo in either. A refusal of the commit itself fails no request, or
 * those still waiting with an `AbortError`, and the `abort` says it.
 *
 * After a refusal for room, Firefox lets the next transaction that writes
 * only delete: a `put` in it throws `InvalidStateError`. One with nothing to
 * do is made in its place, so the next write is a write in every browser.
 *
 * @param {IDBTransaction} transaction
 * @returns {Promise<void>}
 */
export function committed(transaction) {
  return new Promise((resolve, reject) => {
    /** @type {DOMException|null} */
    let why = null;
    transaction.onerror = event => { why ??= /** @type {IDBRequest} */ (event.target).error; };
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => {
      const error = [why, transaction.error].find(said => said && !isCancellation(said)) ?? why ?? transaction.error
        ?? Object.assign(new Error('The storage transaction was aborted.'), { code: 'storage-aborted' });
      if (error.name === 'QuotaExceededError') {
        try { transaction.db.transaction(transaction.objectStoreNames, 'readwrite'); } catch { /* the connection is closing: the next one has no such rule */ }
      }
      reject(error);
    };
  });
}

/**
 * How a database is held: its connection, opened on its first use, making its
 * stores with `upgrade(db)` when the stored version is older, and shared by
 * every use. `open` rejects with the browser's error, or with one that says
 * what to do when another tab blocks the open, holds a newer version, or the
 * open gets no answer. A failed open is tried again on the next use, a silent
 * one is waited for (the module's note), and a connection that closed (asked
 * by a newer version, or by the browser) is opened again on the next use.
 *
 * @typedef {{
 *   opened: boolean,
 *   stored: () => Promise<boolean>,
 *   open: () => Promise<IDBDatabase>,
 *   answered: () => Promise<IDBDatabase>,
 *   begin: (stores: string|string[], mode: 'readonly'|'readwrite') => Promise<IDBTransaction>,
 * }} DatabaseConnection - `opened`: whether it is open now; `stored`: whether the browser holds the database, or is
 *   making it for this page, however long it takes to say: asking makes none, where an open does; `answered`: `open`, but one that is silent is waited
 *   for however long it takes, so it rejects only with what the browser said (never `STORAGE_SILENT`); `begin`: a transaction on it, awaited by the caller alone
 *   (awaiting anything else before its first request lets it commit)
 *
 * @param {IDBFactory} factory
 * @param {string} databaseName
 * @param {number} version
 * @param {(db: IDBDatabase) => void} upgrade - Throws to abort the upgrade (the open rejects with it)
 * @param {{after?: (ms: number, callback: () => void) => () => void}} [options]
 *   `after`: the timer the wait for an answer runs on (`utils/deadline.js`)
 * @returns {DatabaseConnection}
 */
export function indexedDbConnection(factory, databaseName, version, upgrade, { after } = {}) {
  /** The connection, being opened or open; null before the first use, after a failed open and once it closed. @type {Promise<IDBDatabase>|null} */
  let held = null;
  /** The connection open now. @type {IDBDatabase|null} */
  let db = null;
  /** What the open under way comes to, however late; null once it has. @type {Promise<IDBDatabase>|null} */
  let truth = null;
  const forget = closed => {
    if (db !== closed) return;
    db = null;
    held = null;
  };

  const start = () => {
    let granting = _db => {};
    let refusing = _error => {};
    /** @type {Promise<IDBDatabase>} */
    const told = new Promise((resolve, reject) => {
      granting = resolve;
      refusing = reject;
    });
    truth = told;
    const over = () => { if (truth === told) truth = null; };
    told.then(over, over);
    /** @type {Promise<IDBDatabase>} */
    const made = new Promise((resolve, reject) => {
      const answer = createDeadline(answerWithinMs(), after === undefined ? {} : { after });
      /** @type {'waiting'|'silent'|'failed'|'open'} */
      let state = 'waiting';
      const fail = error => {
        answer.release();
        // The next use opens again: after an open that failed late, too.
        if (state === 'silent') held = null;
        state = 'failed';
        reject(error);
        refusing(error);
      };
      onAbort(answer.signal, () => {
        if (state !== 'waiting') return;
        state = 'silent';
        reject(storageSilent(databaseName));
      });
      let request;
      try {
        request = factory.open(databaseName, version);
      } catch (error) {
        fail(error);
        return;
      }
      request.onupgradeneeded = () => {
        // It answered: the upgrade has the whole time again.
        answer.extend();
        try {
          upgrade(request.result);
        } catch (error) {
          // An upgrade that cannot be stopped either says both failures: the stores may be half made.
          try {
            request.transaction.abort();
          } catch (abortError) {
            fail(new AggregateError([error, abortError], `Making the ${databaseName} storage failed and its upgrade could not be stopped.`));
            return;
          }
          fail(error);
        }
      };
      request.onsuccess = () => {
        const granted = request.result;
        answer.release();
        // Granted after the open had failed (blocked, then the other tab closed): nobody holds it.
        if (state === 'failed') {
          granted.close();
          return;
        }
        // One that was silent has failed whoever waited: the connection is the next use's.
        if (state === 'silent') held = Promise.resolve(granted);
        state = 'open';
        db = granted;
        granted.onversionchange = () => {
          granted.close();
          forget(granted);
        };
        granted.onclose = () => forget(granted);
        resolve(granted);
        granting(granted);
      };
      request.onerror = () => {
        const cause = request.error;
        fail(cause?.name === 'VersionError'
          ? storageFailure(STORAGE_NEWER, `Another tab, of a newer Cellucid, has updated the ${databaseName} storage: reload this tab.`, cause)
          : cause ?? new Error(`The ${databaseName} storage could not be opened.`));
      };
      request.onblocked = () => fail(storageFailure(STORAGE_BLOCKED, `Another tab holds an older version of the ${databaseName} storage; close it and try again.`));
    });
    held = made;
    made.catch(error => { if (held === made && error?.code !== STORAGE_SILENT) held = null; });
    return made;
  };
  const open = () => held ?? start();

  return Object.freeze({
    get opened() { return db !== null; },
    async stored() {
      if (held !== null) return true;
      let listed;
      try {
        listed = await factory.databases();
      } catch {
        // A browser that will not list them may refuse the open too, which says why.
        return true;
      }
      return held !== null || listed.some(({ name }) => name === databaseName);
    },
    open,
    async answered() {
      try {
        return await open();
      } catch (error) {
        if (error?.code !== STORAGE_SILENT) throw error;
        return truth ?? open();
      }
    },
    async begin(stores, mode) {
      const now = await open();
      try {
        return now.transaction(stores, mode);
      } catch (error) {
        // The browser is closing it (the site's data cleared, its storage restarted), which its `close` event says
        // later: opened again, once.
        if (error?.name !== 'InvalidStateError') throw error;
        forget(now);
        return (await open()).transaction(stores, mode);
      }
    },
  });
}

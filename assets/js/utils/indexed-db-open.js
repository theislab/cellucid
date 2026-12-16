/**
 * @fileoverview Open an IndexedDB database so that no wait on it is
 * endless, in this tab or in another: the one opener of the app's
 * databases (`indexed-db-store.js`, `indexed-db-database.js`, the community
 * annotation file cache).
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
 * @module utils/indexed-db-open
 */

/** What the open of a database another tab holds open fails with (`code`): close that tab. */
export const STORAGE_BLOCKED = 'STORAGE_BLOCKED';
/** What the open of a database a tab of a newer build has upgraded fails with (`code`): reload this tab. */
export const STORAGE_NEWER = 'STORAGE_NEWER';

/** A failure that says what to do, with the `code` its kind is told apart by. */
function storageFailure(code, message, cause = undefined) {
  return Object.assign(new Error(message, cause === undefined ? undefined : { cause }), { code });
}

/**
 * Open `databaseName` at `version`, making its stores with `upgrade(db)`
 * when the stored version is older. Resolves to the connection; rejects with
 * the browser's error, or with one that says what to do when another tab
 * blocks the open or holds a newer version. `onClose` is told once the
 * connection has closed (asked by a newer version, or closed by the
 * browser): its holder opens again on next use.
 *
 * @param {IDBFactory} factory
 * @param {string} databaseName
 * @param {number} version
 * @param {(db: IDBDatabase) => void} upgrade - Throws to abort the upgrade (the open rejects with it)
 * @param {{onClose?: () => void}} [options]
 * @returns {Promise<IDBDatabase>}
 */
export function openIndexedDb(factory, databaseName, version, upgrade, { onClose = () => {} } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const settle = (finish, value) => {
      if (settled) return;
      settled = true;
      finish(value);
    };
    let request;
    try {
      request = factory.open(databaseName, version);
    } catch (error) {
      reject(error);
      return;
    }
    request.onupgradeneeded = () => {
      try {
        upgrade(request.result);
      } catch (error) {
        // An upgrade that cannot be stopped either says both failures: the stores may be half made.
        try {
          request.transaction.abort();
        } catch (abortError) {
          settle(reject, new AggregateError([error, abortError], `Making the ${databaseName} storage failed and its upgrade could not be stopped.`));
          return;
        }
        settle(reject, error);
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      // Granted after the open had failed (blocked, then the other tab closed): nobody holds it.
      if (settled) {
        db.close();
        return;
      }
      let closed = false;
      const forget = () => {
        if (closed) return;
        closed = true;
        onClose();
      };
      db.onversionchange = () => {
        db.close();
        forget();
      };
      db.onclose = forget;
      settle(resolve, db);
    };
    request.onerror = () => {
      const cause = request.error;
      if (cause?.name === 'VersionError') {
        settle(reject, storageFailure(STORAGE_NEWER, `Another tab, of a newer Cellucid, has updated the ${databaseName} storage: reload this tab.`, cause));
        return;
      }
      settle(reject, cause ?? new Error(`The ${databaseName} storage could not be opened.`));
    };
    request.onblocked = () => settle(reject, storageFailure(STORAGE_BLOCKED, `Another tab holds an older version of the ${databaseName} storage; close it and try again.`));
  });
}

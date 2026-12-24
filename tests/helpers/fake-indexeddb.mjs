/**
 * A small in-memory IndexedDB for tests: what `file-cache.js` and
 * `utils/indexed-db-database.js` use and no more -- version upgrades, object
 * stores with a key path (a member or an array of members) or with keys of
 * their own (`put(value, key)`), key ranges, put / delete (by key or range)
 * / get / count / getAll / getAllKeys / openCursor, and transactions that
 * complete once no request is left and roll their writes back when aborted.
 * Keys are ordered as IndexedDB orders them for numbers, strings and arrays.
 * `stats.requests` counts the requests made, by kind (`get`, `getAll`,
 * `put`, ...): what a test of how much storage a walk asks for reads.
 * Opens follow IndexedDB's versions: an open of a newer version asks each
 * open connection to close (`versionchange`), is `blocked` while one stays
 * open and goes on once none is; an open of an older version fails
 * (`VersionError`); `closeAbnormally` closes connections as a browser does on
 * its own (`close`). `silence` stops the answers of a storage that hangs,
 * until it is let answer.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { deserialize, serialize } from 'node:v8';

function typeRank(key) {
  if (typeof key === 'number') return 1;
  if (typeof key === 'string') return 3;
  if (Array.isArray(key)) return 5;
  throw new TypeError(`Unsupported IndexedDB key ${JSON.stringify(key)}`);
}

export function compareKeys(a, b) {
  const ra = typeRank(a);
  const rb = typeRank(b);
  if (ra !== rb) return ra - rb;
  if (Array.isArray(a)) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const c = compareKeys(a[i], b[i]);
      if (c !== 0) return c;
    }
    return a.length - b.length;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

export const FakeKeyRange = Object.freeze({
  bound(lower, upper, lowerOpen = false, upperOpen = false) {
    return Object.freeze({ fake: true, lower, upper, lowerOpen, upperOpen });
  },
  only(value) {
    return FakeKeyRange.bound(value, value);
  },
});

/** The first index whose key is not below `key` (`open`: above it). Rows are kept sorted by key. */
function lowerIndex(rows, key, open) {
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const c = compareKeys(rows[mid].key, key);
    if (c < 0 || (open && c === 0)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The rows a query (a key, a range, or nothing) selects: `[start, end)`. */
function spanOf(rows, query) {
  if (query === undefined || query === null) return [0, rows.length];
  const range = query?.fake === true ? query : { lower: query, upper: query, lowerOpen: false, upperOpen: false };
  const start = lowerIndex(rows, range.lower, range.lowerOpen);
  const end = lowerIndex(rows, range.upper, !range.upperOpen);
  return [start, Math.max(start, end)];
}

function keyOf(record, keyPath) {
  return Array.isArray(keyPath) ? keyPath.map((member) => record[member]) : record[keyPath];
}

/** A structured copy, as IndexedDB stores and answers values. */
const copy = (value) => (value === undefined ? undefined : structuredClone(value));

/**
 * @param {{acrossMicrotasks?: boolean, file?: string|null}} [options] - `acrossMicrotasks`: a transaction
 *   stays open for every microtask that follows a request's answer, as a browser's does (it ends with
 *   the task), so work that awaits through functions of its own keeps its transaction; by default it
 *   ends one microtask after its last request. `file`: where the databases are kept on disk, read when
 *   the factory is made and written when a transaction completes (a later process finds them, as a
 *   later visit finds a browser's)
 */
export function createFakeIndexedDB({ acrossMicrotasks = false, file = null } = {}) {
  /** @type {Map<string, {version: number, stores: Map<string, {keyPath: any, rows: Array<{key: any, value: any}>}>}>} */
  const databases = file !== null && existsSync(file) ? deserialize(readFileSync(file)) : new Map();
  const persist = () => {
    if (file !== null) writeFileSync(file, serialize(databases));
  };
  const afterAnswer = acrossMicrotasks ? setImmediate : queueMicrotask;
  /** What an answer waits for while the storage is silent (`silence`), by what is asked: an open, a request. */
  const silent = { opens: null, requests: null };
  const answerSoon = (asked, answer) => {
    if (silent[asked] === null) queueMicrotask(answer);
    else void silent[asked].then(answer);
  };
  const stats = { transactions: 0, aborts: 0, requests: {} };
  /** What a put is refused with, asked at each one (`refusePuts`). @type {() => Error|null} */
  let refusal = () => null;
  /** What an open is refused with, asked at each one (`refuseOpens`). @type {() => Error|null} */
  let openRefusal = () => null;
  /** The connections a write was refused on for room, until they make their next write transaction. */
  const deletesOnly = new Set();

  const selected = (store, query) => {
    const [start, end] = spanOf(store.rows, query);
    return store.rows.slice(start, end);
  };

  function makeTransaction(db, names, mode, connection) {
    stats.transactions += 1;
    // What undoes each write of this transaction, newest last: an abort runs them backwards.
    const undo = [];
    // After a refusal for room, the next transaction that writes may only delete (Firefox).
    const deleting = mode === 'readwrite' && deletesOnly.delete(connection);
    let pending = 0;
    let finished = false;
    let told = false;
    const tx = {
      db: connection,
      objectStoreNames: names,
      error: null,
      oncomplete: null,
      onerror: null,
      onabort: null,
      commit() { told = true; },
      abort() {
        if (finished) throw new Error('Transaction already finished');
        finished = true;
        stats.aborts += 1;
        while (undo.length > 0) undo.pop()();
        queueMicrotask(() => tx.onabort?.());
      },
      objectStore(name) {
        if (!names.includes(name)) throw new Error(`Store ${name} is not in this transaction`);
        const store = db.stores.get(name);
        const request = (work, kind = 'other') => {
          if (finished) throw new Error('Transaction is not active');
          stats.requests[kind] = (stats.requests[kind] ?? 0) + 1;
          const req = { result: undefined, error: null, onsuccess: null, onerror: null };
          pending += 1;
          answerSoon('requests', () => {
            if (finished) return;
            try {
              req.result = work();
              req.onsuccess?.();
            } catch (error) {
              // The request's error event comes first, while the transaction has no error yet. The abort it causes
              // says why, but not where the transaction was told to commit (WebKit).
              req.error = error;
              req.onerror?.();
              tx.onerror?.({ target: req });
              if (!finished) {
                tx.abort();
                if (!told) tx.error = error;
              }
              if (error.name === 'QuotaExceededError') deletesOnly.add(connection);
            }
            pending -= 1;
            afterAnswer(() => {
              if (!finished && pending === 0) {
                finished = true;
                if (mode === 'readwrite') persist();
                tx.oncomplete?.();
              }
            });
          });
          return req;
        };
        const write = () => {
          if (mode !== 'readwrite') throw new Error('Read-only transaction');
        };
        return {
          put(value, explicitKey) {
            write();
            if (deleting) throw Object.assign(new Error('A mutation operation was attempted on a database that did not allow mutations.'), { name: 'InvalidStateError' });
            const stored = copy(value);
            return request(() => {
              const refused = refusal();
              if (refused !== null) throw refused;
              const key = store.keyPath === undefined ? explicitKey : keyOf(stored, store.keyPath);
              const at = lowerIndex(store.rows, key, false);
              const same = at < store.rows.length && compareKeys(store.rows[at].key, key) === 0;
              const [before] = store.rows.splice(at, same ? 1 : 0, { key, value: stored });
              undo.push(() => {
                const now = lowerIndex(store.rows, key, false);
                if (same) store.rows.splice(now, 1, before);
                else store.rows.splice(now, 1);
              });
              return key;
            }, 'put');
          },
          delete(query) {
            write();
            return request(() => {
              const [start, end] = spanOf(store.rows, query);
              const removed = store.rows.splice(start, end - start);
              if (removed.length > 0) undo.push(() => store.rows.splice(lowerIndex(store.rows, removed[0].key, false), 0, ...removed));
            }, 'delete');
          },
          get(query) {
            return request(() => copy(selected(store, query)[0]?.value), 'get');
          },
          count(query) {
            return request(() => selected(store, query).length, 'count');
          },
          getAll(query) {
            return request(() => selected(store, query).map((row) => copy(row.value)), 'getAll');
          },
          getAllKeys(query) {
            return request(() => selected(store, query).map((row) => copy(row.key)), 'getAllKeys');
          },
          openCursor(query) {
            const rows = selected(store, query);
            let index = 0;
            let req = null;
            const step = () => (index < rows.length
              ? { value: copy(rows[index].value), key: rows[index].key, continue: advance }
              : null);
            function advance() {
              index += 1;
              const next = request(step);
              next.onsuccess = () => {
                req.result = next.result;
                req.onsuccess?.();
              };
            }
            req = request(step);
            return req;
          },
        };
      },
    };
    const settleEmpty = () => {
      if (!finished && pending === 0) {
        finished = true;
        tx.oncomplete?.();
      }
    };
    if (acrossMicrotasks) setImmediate(settleEmpty);
    else queueMicrotask(() => queueMicrotask(settleEmpty));
    return tx;
  }

  /** The open connections of each database, by name: what an open of a newer version waits for. */
  const connections = new Map();
  /** The opens of a newer version waiting for connections to close, by database name. */
  const waitingOpens = new Map();
  const openOf = (name) => connections.get(name) ?? connections.set(name, new Set()).get(name);
  /** An open whose newer version waits for no connection any more proceeds. */
  const proceed = (name) => {
    const waiting = waitingOpens.get(name) ?? [];
    if (openOf(name).size > 0 || waiting.length === 0) return;
    waitingOpens.set(name, []);
    for (const go of waiting) go();
  };

  const factory = {
    stats,
    /** What it holds, by database name: what a test looks into and puts there. */
    held: databases,
    /** The databases it holds, as a browser lists them. */
    databases: () => new Promise(resolve => {
      answerSoon('opens', () => resolve([...databases].map(([name, { version }]) => ({ name, version }))));
    }),
    /**
     * Refuse the puts from now on for which `why()` answers an error, as a full browser refuses them.
     *
     * @param {() => Error|null} why
     */
    refusePuts(why) { refusal = why; },
    /** The same for the opens: WebKit asks for room at each one. @param {() => Error|null} why */
    refuseOpens(why) { openRefusal = why; },
    /** The connections of `name` still open. */
    openConnections: (name) => openOf(name).size,
    /**
     * Give no answer from now on, to an open or (`requests`) to what a transaction asks, as a browser whose
     * storage hangs: no error either. Returns what lets it answer, everything asked meanwhile first.
     *
     * @param {'opens'|'requests'} asked
     * @returns {() => void}
     */
    silence(asked) {
      let answer = () => {};
      silent[asked] = new Promise(resolve => { answer = () => resolve(undefined); });
      return () => {
        silent[asked] = null;
        answer();
      };
    },
    /** Close every connection of `name` as a browser does on its own (its site's data cleared): each hears `close`. */
    closeAbnormally(name) {
      for (const connection of [...openOf(name)]) {
        openOf(name).delete(connection);
        connection.onclose?.();
      }
      proceed(name);
    },
    open(name, asked) {
      let version = asked;
      const req = { result: null, error: null, transaction: null, onsuccess: null, onerror: null, onblocked: null, onupgradeneeded: null };
      const grant = () => {
        let db = databases.get(name);
        if (!db) {
          db = { version: 0, stores: new Map() };
          databases.set(name, db);
        }
        const connection = {
          onversionchange: null,
          onclose: null,
          get objectStoreNames() {
            const names = [...db.stores.keys()];
            return Object.assign(names, { contains: (name) => names.includes(name) });
          },
          createObjectStore(storeName, { keyPath } = {}) {
            db.stores.set(storeName, { keyPath, rows: [] });
          },
          deleteObjectStore(storeName) {
            db.stores.delete(storeName);
          },
          transaction(names, mode = 'readonly') {
            if (!openOf(name).has(connection)) throw Object.assign(new Error('The database connection is closing.'), { name: 'InvalidStateError' });
            const asked = Array.isArray(names) ? names : [names];
            if (asked.some((store) => !db.stores.has(store))) throw Object.assign(new Error('One of the specified object stores was not found.'), { name: 'NotFoundError' });
            return makeTransaction(db, asked, mode, connection);
          },
          close() {
            if (openOf(name).delete(connection)) queueMicrotask(() => proceed(name));
          },
        };
        openOf(name).add(connection);
        req.result = connection;
        if (db.version < version) {
          req.transaction = { abort() {} };
          req.onupgradeneeded?.();
          db.version = version;
        }
        req.onsuccess?.();
      };
      answerSoon('opens', () => {
        req.error = openRefusal();
        if (req.error !== null) {
          req.onerror?.();
          return;
        }
        const stored = databases.get(name)?.version ?? 0;
        version ??= Math.max(stored, 1);
        if (version < stored) {
          req.error = Object.assign(new Error(`The requested version (${version}) is less than the existing version (${stored}).`), { name: 'VersionError' });
          req.onerror?.();
          return;
        }
        const others = [...openOf(name)];
        if (version <= stored || others.length === 0) {
          grant();
          return;
        }
        // A newer version: every open connection is asked to close; one that stays open blocks the open until it does.
        for (const other of others) other.onversionchange?.({ oldVersion: stored, newVersion: version });
        waitingOpens.set(name, [...(waitingOpens.get(name) ?? []), grant]);
        queueMicrotask(() => {
          if (openOf(name).size > 0) req.onblocked?.();
          proceed(name);
        });
      });
      return req;
    },
  };
  return factory;
}

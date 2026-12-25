/**
 * @fileoverview One object store of this browser's IndexedDB as a key-value
 * store: the per-viewer records the app keeps in IndexedDB (the handles of
 * files opened from this computer, `app/library/local-file-handles.js`; the
 * decoders the probe decided on, `formats/io/decoder-memory.js`), each in a
 * database of its own. Several object stores written together in one
 * transaction (the history's saved states) are `indexed-db-database.js`.
 *
 * A store waits for its database to open for as long as the browser takes to
 * answer (`indexed-db-open.js` `answered`), so what is written is kept once
 * it does; whatever a person waits for bounds that wait
 * (`utils/storage-wait.js`).
 *
 * The first write makes the database; reading one the browser does not hold
 * finds nothing and makes none. To make one takes many writes to the disk,
 * and a browser may make a site's databases one after another: a first visit
 * that made every database it only looks into would hold up the ones it
 * needs (measured: 23_decisions_partial_reading.md).
 *
 * @module utils/indexed-db-store
 */

import { committed, indexedDbConnection } from './indexed-db-open.js';

/**
 * @typedef {{get: (key: string) => Promise<unknown>, put: (key: string, value: unknown) => Promise<void>,
 *   delete: (key: string) => Promise<void>, entries: () => Promise<Array<{key: string, value: unknown}>>}} KeyValueStore
 */

/** The stores asked for, of each IndexedDB, by database and object store; a Map: `storage-wait.js` `budgets`. @type {Map<IDBFactory, Map<string, KeyValueStore>>} */
const storesOf = new Map();

/**
 * The object store `storeName` of the database `databaseName`, made on its
 * first use, or null when this page has no IndexedDB it can use. Every
 * caller is given the same one: a store holds its connection open for as
 * long as the page lives.
 *
 * @param {string} databaseName
 * @param {string} storeName
 * @param {IDBFactory|undefined} [factory]
 * @returns {KeyValueStore|null}
 */
export function indexedDbKeyValueStore(databaseName, storeName, factory = globalThis.indexedDB) {
  if (factory === undefined || factory === null || typeof factory.open !== 'function') return null;
  let stores = storesOf.get(factory);
  if (stores === undefined) storesOf.set(factory, stores = new Map());
  const name = `${databaseName}/${storeName}`;
  let store = stores.get(name);
  if (store === undefined) stores.set(name, store = keyValueStore(indexedDbConnection(factory, databaseName, 1, db => db.createObjectStore(storeName)), storeName));
  return store;
}

/**
 * @param {import('./indexed-db-open.js').DatabaseConnection} connection
 * @param {string} storeName
 * @returns {KeyValueStore}
 */
function keyValueStore(connection, storeName) {
  /** Run `act` on the store; `nothing` stands for its answer where the browser holds no such database (null: it is made). */
  const run = async (mode, act, nothing = null) => {
    if (nothing !== null && !await connection.stored()) return nothing.answer;
    await connection.answered();
    const transaction = await connection.begin(storeName, mode);
    const done = committed(transaction);
    const request = act(transaction.objectStore(storeName));
    await done;
    return request.result;
  };
  return {
    get: key => run('readonly', store => store.get(key), { answer: undefined }),
    put: async (key, value) => { await run('readwrite', store => store.put(value, key)); },
    delete: async key => { await run('readwrite', store => store.delete(key), { answer: undefined }); },
    entries: async () => {
      const [keys, values] = await Promise.all([
        run('readonly', store => store.getAllKeys(), { answer: [] }),
        run('readonly', store => store.getAll(), { answer: [] }),
      ]);
      return keys.map((key, i) => ({ key, value: values[i] }));
    },
  };
}

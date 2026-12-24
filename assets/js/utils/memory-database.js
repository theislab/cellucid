/**
 * @fileoverview Object stores held in memory, read and written as
 * `indexed-db-database.js` reads and writes IndexedDB's: the same
 * transactions (one at a time; reads first, awaited; then every write at
 * once; all of it kept when the work resolves, none when it throws), the
 * same keys (numbers, strings and arrays, in IndexedDB's order; prefix
 * ranges of array keys) and the same values (a structured copy in and out,
 * so nothing a caller holds is the stored record).
 *
 * What a realm without IndexedDB keeps its records in (the catalog of kept
 * data, `data/kept/catalog.js`): they last as long as the realm does.
 *
 * @module utils/memory-database
 */

import { readAfterWrite } from './indexed-db-database.js';

/** IndexedDB's key order: numbers, then strings, then arrays, arrays part by part. */
function compareKeys(a, b) {
  const rank = key => (typeof key === 'number' ? 0 : typeof key === 'string' ? 1 : 2);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (Array.isArray(a)) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const order = compareKeys(a[i], b[i]);
      if (order !== 0) return order;
    }
    return a.length - b.length;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Whether a key or range is a prefix of array keys rather than one key.
 *
 * @param {IDBValidKey|import('./indexed-db-database.js').KeyPrefix} range
 * @returns {range is import('./indexed-db-database.js').KeyPrefix}
 */
const isPrefix = range => Array.isArray(/** @type {{prefix?: unknown}} */ (range)?.prefix);

/** Whether `key` is selected by `range`: a key, a prefix of array keys (`from`: whose next part is that or above), or nothing (every key). */
function selects(range, key) {
  if (range === null || range === undefined) return true;
  if (!isPrefix(range)) return compareKeys(key, range) === 0;
  const { prefix, from } = range;
  if (!Array.isArray(key) || key.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) if (compareKeys(prefix[i], key[i]) !== 0) return false;
  return from === undefined || (key.length > prefix.length && compareKeys(key[prefix.length], from) >= 0);
}

/**
 * A database of the object stores `stores`, in memory.
 *
 * @param {string[]} stores
 * @returns {import('./indexed-db-database.js').Database}
 */
export function memoryDatabase(stores) {
  /** Each store's records by the text of their key, with the key itself. @type {Map<string, Map<string, {key: IDBValidKey, value: unknown}>>} */
  const held = new Map(stores.map(name => [name, new Map()]));
  /** The last transaction, settled either way: the next one starts after it. @type {Promise<unknown>} */
  let tail = Promise.resolve();
  return {
    answered: async () => {},
    transaction(names, mode, work) {
      const run = tail.then(async () => {
        for (const name of names) if (!held.has(name)) throw Object.assign(new Error(`There is no object store '${name}'.`), { code: 'storage-no-such-store' });
        /** The writes of this transaction, in order: applied together, or not at all. */
        const writes = [];
        let wrote = false;
        const read = answer => {
          if (wrote) throw readAfterWrite();
          return answer();
        };
        const selected = (name, range) => [...held.get(name).values()]
          .filter(record => selects(range, record.key))
          .sort((a, b) => compareKeys(a.key, b.key));
        const write = change => {
          if (mode !== 'readwrite') throw Object.assign(new Error('A read-only storage transaction was asked to write.'), { code: 'storage-read-only' });
          wrote = true;
          writes.push(change);
        };
        const result = await work({
          get: async (name, key) => read(() => structuredClone(held.get(name).get(JSON.stringify(key))?.value)),
          has: async (name, key) => read(() => held.get(name).has(JSON.stringify(key))),
          getAll: async (name, range = null) => read(() => selected(name, range).map(record => structuredClone(record.value))),
          getAllKeys: async (name, range = null) => read(() => selected(name, range).map(record => record.key)),
          put: (name, key, value) => {
            const copy = structuredClone(value);
            write(() => held.get(name).set(JSON.stringify(key), { key, value: copy }));
          },
          delete: (name, key) => write(() => {
            const store = held.get(name);
            if (!isPrefix(key)) store.delete(JSON.stringify(key));
            else for (const [text, record] of [...store]) if (selects(key, record.key)) store.delete(text);
          }),
        });
        for (const change of writes) change();
        return result;
      });
      tail = run.catch(() => {});
      return run;
    },
  };
}

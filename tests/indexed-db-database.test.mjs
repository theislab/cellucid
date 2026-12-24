/**
 * A transaction of `indexedDbDatabase` is all of it or none, whatever becomes
 * of the page (`assets/js/utils/indexed-db-database.js`).
 *
 * The browser commits a transaction once it has no request left to run. A
 * page that goes away while its work awaits a request never makes the next
 * one, so writes awaited one after another were committed as far as they had
 * got (Firefox, a tab closed mid-write kept a part of the writes: a saved state
 * with a conversation's count and not its messages;
 * 33_decisions_actions_domains_and_history.md). So every write of a transaction is made in the task its
 * last read was answered in, none waiting for another, a read after a write
 * is refused, and the transaction is told to commit.
 *
 * The factory here is IndexedDB as far as the wrapper uses it, with one
 * difference that is the point: it answers each request in a task of its
 * own and counts those tasks, so the test sees in which task a request was
 * made.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { indexedDbDatabase } from '../assets/js/utils/indexed-db-database.js';
import { committed } from '../assets/js/utils/indexed-db-open.js';
import { indexedDbKeyValueStore } from '../assets/js/utils/indexed-db-store.js';
import { createFakeIndexedDB } from './helpers/fake-indexeddb.mjs';
import { memoryDatabase } from './helpers/memory-history-database.mjs';

function countingFactory() {
  const stores = new Map();
  const made = [];
  const commits = [];
  let answered = 0;
  const factory = {
    made,
    commits,
    stores,
    open() {
      const request = { result: null };
      const db = {
        objectStoreNames: { contains: name => stores.has(name) },
        createObjectStore: name => { stores.set(name, new Map()); },
        transaction(names) {
          let pending = 0;
          let finished = false;
          const staged = new Map(names.map(name => [name, new Map(stores.get(name))]));
          const transaction = {
            error: null,
            objectStore(name) {
              const rows = staged.get(name);
              const ask = (kind, key, run) => {
                made.push({ kind, store: name, key, afterAnswers: answered });
                const asked = { result: undefined };
                pending += 1;
                setTimeout(() => {
                  if (finished) return;
                  asked.result = run();
                  answered += 1;
                  asked.onsuccess?.();
                  pending -= 1;
                  // Once the callbacks of the task have run (the wrapper's continuation among them).
                  setTimeout(() => {
                    if (pending > 0 || finished) return;
                    finished = true;
                    for (const [store, map] of staged) stores.set(store, map);
                    transaction.oncomplete?.();
                  }, 0);
                }, 0);
                return asked;
              };
              return {
                get: key => ask('get', key, () => rows.get(JSON.stringify(key))),
                count: key => ask('count', key, () => (rows.has(JSON.stringify(key)) ? 1 : 0)),
                getAll: () => ask('getAll', null, () => [...rows.values()]),
                getAllKeys: () => ask('getAllKeys', null, () => [...rows.keys()].map(text => JSON.parse(text))),
                put: (value, key) => ask('put', key, () => { rows.set(JSON.stringify(key), value); }),
                delete: key => ask('delete', key, () => { rows.delete(JSON.stringify(key)); }),
              };
            },
            commit() { commits.push(made.length); },
            abort() {
              if (finished) return;
              finished = true;
              transaction.onabort?.();
            },
          };
          return transaction;
        },
      };
      setTimeout(() => {
        request.result = db;
        request.onupgradeneeded?.();
        request.onsuccess?.();
      }, 0);
      return request;
    },
  };
  return factory;
}

test('every write of a transaction is made in one task, after its reads, and the transaction is told to commit', async () => {
  const factory = countingFactory();
  const database = indexedDbDatabase('probe', { version: 1, stores: ['a', 'b'] }, factory);
  await database.transaction(['a', 'b'], 'readwrite', async tx => {
    assert.equal(await tx.get('a', 'first'), undefined);
    assert.equal(await tx.has('b', 'marker'), false);
    for (let index = 0; index < 50; index++) await tx.put('a', index, { index });
    tx.delete('a', 3);
    tx.put('b', 'marker', true);
  });
  const writes = factory.made.filter(request => request.kind === 'put' || request.kind === 'delete');
  assert.equal(writes.length, 52);
  // Two reads were answered before the first write; no request was answered between the writes.
  assert.deepEqual([...new Set(writes.map(request => request.afterAnswers))], [2]);
  assert.deepEqual(factory.commits, [factory.made.length], 'told to commit once every write was made');
  assert.equal(factory.stores.get('a').size, 49);
  assert.equal(factory.stores.get('b').get(JSON.stringify('marker')), true);
});

test('a read after a write is refused, and nothing of the transaction is kept', async () => {
  const factory = countingFactory();
  const database = indexedDbDatabase('probe', { version: 1, stores: ['a'] }, factory);
  await assert.rejects(
    database.transaction(['a'], 'readwrite', async tx => {
      tx.put('a', 1, 'one');
      await tx.get('a', 1);
    }),
    { code: 'storage-read-after-write' },
  );
  assert.equal(factory.stores.get('a').size, 0);
  assert.deepEqual(factory.commits, []);
});

test('a database an earlier version left keeps its records: the stores it lacks are made, those no longer read go', async () => {
  const factory = createFakeIndexedDB({ acrossMicrotasks: true });
  const earlier = indexedDbDatabase('probe', { version: 2, stores: ['a', 'gone'] }, factory);
  await earlier.transaction(['a', 'gone'], 'readwrite', async tx => {
    tx.put('a', 'kept', 'by an earlier version');
    tx.put('gone', 'x', 1);
  });
  const now = indexedDbDatabase('probe', { version: 3, stores: ['a', 'b'] }, factory);
  const read = database => database.transaction(['a', 'b'], 'readonly', async tx => [await tx.getAll('a'), await tx.getAllKeys('b')]);
  assert.deepEqual(await read(now), [['by an earlier version'], []], 'what the earlier version kept in a store this one reads is still there');
  await assert.rejects(now.transaction(['gone'], 'readonly', async tx => tx.getAllKeys('gone')), { name: 'NotFoundError' }, 'a store this version does not name is gone');
  await now.transaction(['a'], 'readwrite', async tx => { tx.put('a', 'mine', 'this version'); });
  const again = indexedDbDatabase('probe', { version: 3, stores: ['a', 'b'] }, factory);
  assert.deepEqual((await read(again))[0].sort(), ['by an earlier version', 'this version'], 'a database of this version is opened as it is');
});

test('a write the browser refuses fails with the browser\'s own reason, and nothing of it is kept', async () => {
  const factory = createFakeIndexedDB({ acrossMicrotasks: true });
  const database = indexedDbDatabase('probe', { version: 1, stores: ['a'] }, factory);
  const store = indexedDbKeyValueStore('pairs', 'a', factory);
  await store.put('before', 1);
  factory.refusePuts(() => new DOMException('Not enough space.', 'QuotaExceededError'));
  await assert.rejects(database.transaction(['a'], 'readwrite', async tx => { tx.put('a', 1, 'one'); }), { name: 'QuotaExceededError' });
  await assert.rejects(store.put('after', 2), { name: 'QuotaExceededError' });
  factory.refusePuts(() => null);
  assert.deepEqual(await database.transaction(['a'], 'readonly', tx => tx.getAllKeys('a')), []);
  assert.deepEqual(await store.entries(), [{ key: 'before', value: 1 }]);
  // The next write after a refusal is one like any other.
  await database.transaction(['a'], 'readwrite', async tx => { tx.put('a', 2, 'two'); });
  await store.put('after', 2);
  assert.deepEqual(await database.transaction(['a'], 'readonly', tx => tx.getAll('a')), ['two']);
  assert.equal(await store.get('after'), 2);
});

test('a transaction that comes to nothing fails with the reason, wherever the browser says it', async () => {
  const refused = new DOMException('Not enough space.', 'QuotaExceededError');
  const undone = new DOMException('The operation failed.', 'UnknownError');
  const waiting = new DOMException('The transaction was aborted.', 'AbortError');
  for (const [request, abort, reason] of [
    [refused, refused, refused], [refused, null, refused], [refused, undone, refused], [null, refused, refused], [waiting, refused, refused],
    [undone, null, undone], [waiting, null, waiting],
  ]) {
    const transaction = { error: null, objectStoreNames: ['a'], db: { transaction() {} } };
    const outcome = committed(transaction);
    if (request !== null) transaction.onerror({ target: { error: request } });
    transaction.error = abort;
    transaction.onabort();
    await assert.rejects(outcome, error => error === reason, `${request?.name} at the request, ${abort?.name} at the abort`);
  }
});

test('the history tests\' database holds its transactions to the same rule', async () => {
  const database = memoryDatabase();
  await assert.rejects(
    database.transaction(['entries'], 'readwrite', async tx => {
      tx.put('entries', 'one', {});
      await tx.has('entries', 'one');
    }),
    { code: 'storage-read-after-write' },
  );
  assert.equal(database.stores.get('entries').size, 0);
});

/**
 * No wait on an IndexedDB database is endless, in this tab or in another
 * (`assets/js/utils/indexed-db-open.js`): each holder of a database (the
 * key-value stores, the several-store databases, the community annotation
 * file cache) closes its connection when a newer version asks and opens
 * again on next use, fails at once with what to do when an open is blocked
 * or the stored version is newer, fails once its time is over when the
 * browser gives no answer, and opens again after the browser closed its
 * connection or an open failed.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { CommunityAnnotationFileCache } from '../assets/js/app/community-annotations/file-cache.js';
import { sayFailure } from '../assets/js/utils/errors.js';
import { indexedDbDatabase } from '../assets/js/utils/indexed-db-database.js';
import { STORAGE_BLOCKED, STORAGE_NEWER, STORAGE_SILENT, indexedDbConnection } from '../assets/js/utils/indexed-db-open.js';
import { indexedDbKeyValueStore } from '../assets/js/utils/indexed-db-store.js';
import { FakeKeyRange, createFakeIndexedDB } from './helpers/fake-indexeddb.mjs';

/** The failure says which storage, and what to do by its kind. */
const failedAs = code => error => error.code === code && error.message.includes('probe');
const BLOCKED = failedAs(STORAGE_BLOCKED);
const NEWER = failedAs(STORAGE_NEWER);
const SILENT = failedAs(STORAGE_SILENT);

/** A connection of another tab's older build: it opens `name` at `version` and never closes on `versionchange`. */
function heldByOlderTab(factory, name, version) {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, version);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

const write = (database, key, value) => database.transaction(['entries'], 'readwrite', async tx => tx.put('entries', key, value));
const read = (database, key) => database.transaction(['entries'], 'readonly', tx => tx.get('entries', key));

test('a tab of a newer version opens a database another tab holds: the older closes its connection, and is told to reload on its next use', async () => {
  const factory = createFakeIndexedDB();
  const older = indexedDbDatabase('probe', { version: 1, stores: ['entries'] }, factory, FakeKeyRange);
  await write(older, 'a', 1);
  assert.equal(factory.openConnections('probe'), 1);

  const newer = indexedDbDatabase('probe', { version: 2, stores: ['entries', 'more'] }, factory, FakeKeyRange);
  // Opened, not blocked (a blocked open fails at once), with what the earlier version kept (`indexed-db-database.js`).
  assert.equal(await read(newer, 'a'), 1, 'not blocked by the older tab');
  assert.equal(factory.openConnections('probe'), 1, 'the older tab closed its own');

  // Said by its own sentence, what to do, without the browser's words after it.
  await assert.rejects(read(older, 'a'), error => NEWER(error) && sayFailure(error) === error.message);
});

test('an open another tab blocks fails at once saying so; the connection granted later is closed, and the next use opens again', async () => {
  const factory = createFakeIndexedDB();
  const blocker = await heldByOlderTab(factory, 'probe', 1);
  const database = indexedDbDatabase('probe', { version: 2, stores: ['entries'] }, factory, FakeKeyRange);
  await assert.rejects(read(database, 'a'), BLOCKED);

  // The failed open waits on in the browser; the other tab closes, and it is granted.
  blocker.close();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(factory.openConnections('probe'), 0, 'the connection granted after the open failed is closed');
  await write(database, 'a', 'kept');
  assert.equal(await read(database, 'a'), 'kept');
});

/** `factory`, whose first open fails as a browser's can (a disk error, a profile that refuses storage). */
function failingOnce(factory) {
  let failed = false;
  return {
    open(name, version) {
      if (failed) return factory.open(name, version);
      failed = true;
      const request = { error: Object.assign(new Error('The operation failed for reasons unrelated to the database itself.'), { name: 'UnknownError' }) };
      queueMicrotask(() => request.onerror?.());
      return request;
    },
  };
}

test('a failed open is tried again on next use, and a connection the browser closed is opened again', async () => {
  const factory = createFakeIndexedDB();
  const store = indexedDbKeyValueStore('probe', 'entries', failingOnce(factory));
  await assert.rejects(store.get('a'), { name: 'UnknownError' });
  await store.put('a', 1);
  assert.equal(await store.get('a'), 1, 'the store opened again after its failed open');

  factory.closeAbnormally('probe');
  assert.equal(await store.get('a'), 1, 'the store opened again after the browser closed it');

  const database = indexedDbDatabase('probe-many', { version: 1, stores: ['entries'] }, failingOnce(factory), FakeKeyRange);
  await assert.rejects(write(database, 'b', 2), { name: 'UnknownError' });
  await write(database, 'b', 2);
  factory.closeAbnormally('probe-many');
  assert.equal(await read(database, 'b'), 2, 'the database opened again after the browser closed it');
});

test('a key-value store asked for on each use holds one connection, and each database and object store is its own', async () => {
  const factory = createFakeIndexedDB();
  for (let use = 0; use < 5; use += 1) await indexedDbKeyValueStore('probe', 'entries', factory).put('uses', use);
  assert.equal(factory.openConnections('probe'), 1);
  await indexedDbKeyValueStore('probe-other', 'entries', factory).put('uses', 'other');
  assert.equal(await indexedDbKeyValueStore('probe', 'entries', factory).get('uses'), 4);
  assert.equal(await indexedDbKeyValueStore('probe', 'entries', createFakeIndexedDB()).get('uses'), undefined, 'another IndexedDB has its own');
});

test('a key-value store that is only read makes no database; one a write is making is waited for, and one another page made is found', async () => {
  const factory = createFakeIndexedDB();
  const store = indexedDbKeyValueStore('probe', 'entries', factory);
  assert.deepEqual([await store.get('a'), await store.entries(), await store.delete('a')], [undefined, [], undefined]);
  assert.deepEqual(await factory.databases(), []);
  const putting = store.put('a', 1);
  assert.equal(await store.get('a'), 1, 'asked while the write makes the database');
  await putting;
  assert.deepEqual((await factory.databases()).map(({ name }) => name), ['probe']);

  // Made by another page of the site since it was last looked for.
  const later = indexedDbKeyValueStore('later', 'entries', factory);
  assert.equal(await later.get('a'), undefined);
  await indexedDbConnection(factory, 'later', 1, db => db.createObjectStore('entries')).open();
  await later.put('a', 2);
  assert.deepEqual(await later.entries(), [{ key: 'a', value: 2 }]);

  // While the storage gives no answer, what is there is not known: a read waits.
  const silent = createFakeIndexedDB();
  const answer = silent.silence('opens');
  let read = false;
  const reading = indexedDbKeyValueStore('probe', 'entries', silent).get('a').then(() => { read = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(read, false);
  answer();
  await reading;
});

test('an open that gets no answer fails after its time, every use after it at once, and the connection granted late is the one used', async () => {
  const factory = createFakeIndexedDB();
  const answer = factory.silence('opens');
  let asked = 0;
  const silent = {
    open(name, version) {
      asked++;
      return factory.open(name, version);
    },
  };
  let timer = null;
  const elapse = () => {
    for (let due = timer; due !== null; due = timer) {
      timer = null;
      due();
    }
  };
  const connection = indexedDbConnection(silent, 'probe', 1, db => { db.createObjectStore('entries'); }, {
    after: (_ms, callback) => { timer = callback; return () => { timer = null; }; },
  });
  const first = connection.begin('entries', 'readonly');
  elapse();
  await assert.rejects(first, SILENT);
  await assert.rejects(connection.open(), SILENT);
  assert.equal(asked, 1, 'the storage is not asked again while it is silent');
  assert.equal(connection.opened, false);

  // Who asks for the truth waits for as long as it takes.
  const answered = connection.answered();
  answer();
  await answered;
  assert.equal(connection.opened, true);
  assert.ok(await connection.begin('entries', 'readonly'));
  assert.equal(asked, 1);
});

test('a transaction asked of a connection the browser is closing runs on a new one', async () => {
  const factory = createFakeIndexedDB();
  const connection = indexedDbConnection(factory, 'probe', 1, db => { db.createObjectStore('entries'); });
  // The site's data is being cleared: the connection refuses, its `close` event still to come.
  const closing = await connection.open();
  closing.transaction = () => { throw Object.assign(new Error('The database connection is closing.'), { name: 'InvalidStateError' }); };
  const transaction = await connection.begin('entries', 'readwrite');
  assert.ok(transaction.objectStore('entries'));
  assert.notEqual(await connection.open(), closing);
  // Any other refusal is the caller's: a store that is not there.
  (await connection.open()).transaction = () => { throw Object.assign(new Error('No such store.'), { name: 'NotFoundError' }); };
  await assert.rejects(connection.begin('other', 'readonly'), { name: 'NotFoundError' });
});

test('the community annotation file cache closes for a newer version and opens again after the browser closed it', async () => {
  const factory = createFakeIndexedDB();
  const cache = new CommunityAnnotationFileCache({ indexedDB: factory, keyRange: FakeKeyRange });
  const connections = () => factory.openConnections('cellucid_community_annotation_file_cache');
  await cache.init();
  assert.equal(connections(), 1);

  factory.closeAbnormally('cellucid_community_annotation_file_cache');
  assert.equal(connections(), 0);
  await cache.init();
  assert.equal(connections(), 1, 'a closed connection is forgotten, and opened again');

  const newer = await new Promise((resolve, reject) => {
    const request = factory.open('cellucid_community_annotation_file_cache', 99);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('blocked by the cache'));
  });
  assert.ok(newer, 'the newer version opened, not blocked by the cache');
  assert.equal(connections(), 1, 'the cache closed its own');
});

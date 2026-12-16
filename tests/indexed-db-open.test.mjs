/**
 * No wait on an IndexedDB database is endless, in this tab or in another
 * (`assets/js/utils/indexed-db-open.js`): each holder of a database (the
 * key-value stores, the several-store databases, the community annotation
 * file cache) closes its connection when a newer version asks and opens
 * again on next use, fails at once with what to do when an open is blocked
 * or the stored version is newer, and opens again after the browser closed
 * its connection or an open failed.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { CommunityAnnotationFileCache } from '../assets/js/app/community-annotations/file-cache.js';
import { indexedDbDatabase } from '../assets/js/utils/indexed-db-database.js';
import { STORAGE_BLOCKED, STORAGE_NEWER } from '../assets/js/utils/indexed-db-open.js';
import { indexedDbKeyValueStore } from '../assets/js/utils/indexed-db-store.js';
import { FakeKeyRange, createFakeIndexedDB } from './helpers/fake-indexeddb.mjs';

/** The failure says which storage, and what to do by its kind. */
const failedAs = code => error => error.code === code && error.message.includes('probe');
const BLOCKED = failedAs(STORAGE_BLOCKED);
const NEWER = failedAs(STORAGE_NEWER);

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
  assert.equal(await read(newer, 'a'), 1, 'not blocked by the older tab');
  assert.equal(factory.openConnections('probe'), 1, 'the older tab closed its own');

  await assert.rejects(read(older, 'a'), NEWER);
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

test('the community annotation file cache closes for a newer version and opens again after the browser closed it', async () => {
  const factory = createFakeIndexedDB();
  const cache = new CommunityAnnotationFileCache({ indexedDB: factory, keyRange: FakeKeyRange });
  await cache.init();
  assert.equal(cache.getCacheMode(), 'indexeddb');

  factory.closeAbnormally('cellucid_community_annotation_file_cache');
  assert.equal(cache.getCacheMode(), 'unknown', 'a closed connection is forgotten');
  await cache.init();
  assert.equal(cache.getCacheMode(), 'indexeddb', 'and opened again');

  const newer = await new Promise((resolve, reject) => {
    const request = factory.open('cellucid_community_annotation_file_cache', 99);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('blocked by the cache'));
  });
  assert.ok(newer, 'the newer version opened, not blocked by the cache');
  assert.equal(cache.getCacheMode(), 'unknown');
});

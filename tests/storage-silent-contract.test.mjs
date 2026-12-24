/**
 * What a person asks for never waits for a storage that gives no answer
 * longer than one budget (`assets/js/utils/storage-wait.js`), whichever part
 * of the storage is silent: the private file system, IndexedDB's open, its
 * transactions, a Web Lock.
 *
 * - The budget: questions asked together or one after another wait no longer
 *   than one; none is waited for while one stays unanswered; the short waits
 *   of a storage that answers never add up; a worker goes on from what its
 *   page left.
 * - A linked file opens from its host once the budget is spent, with the
 *   same values. What the storage answers later is used in the same visit
 *   (kept bytes are read, new ones kept) and by the next opening: nothing
 *   remembers a "no" that nobody said. A refusal is one.
 * - The other places a person waits at: a download, a conversion, a gene's
 *   index, a computed result, a file of the library, the copy of a link.
 * - The lists of what is kept: one that was not read is never said to be
 *   empty, and shows what the storage answers once it does.
 * - What the page asks or tells the storage once (the file to reopen after a
 *   reload, the decoders measured, what a history refers to) is taken up
 *   however late the answer comes.
 *
 * The time waited is virtual (`helpers/virtual-time.mjs`); a silent part
 * answers when the test lets it (`silence`).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { openDatasetStore } from '../assets/js/data/anndata/open.js';
import { AnnDataReader } from '../assets/js/data/anndata/reader.js';
import { findKeptDownload, findKeptStore, keepDownload, keptAtAddress, keptWhere, transcodeSpaceInTime } from '../assets/js/data/anndata/transcode/space.js';
import { createAnnDataReaderHandler } from '../assets/js/data/anndata-reader-worker.js';
import { keepAsSavedState, listSavedStates, openSavedState, readSavedStates } from '../assets/js/app/history/autosave.js';
import { createHistoryStore } from '../assets/js/app/history/autosave-store.js';
import { createDatasetHistories } from '../assets/js/app/history/dataset-history.js';
import { savedStatesFor } from '../assets/js/app/history/persistence-actions.js';
import { exportLibrary } from '../assets/js/app/library/library-file.js';
import { keptLocalFile, keptLocalFileInTime } from '../assets/js/app/library/local-file-handles.js';
import { createLibrary, readMyDatasets } from '../assets/js/app/library/my-datasets.js';
import { initKeptStoresLine } from '../assets/js/app/ui/modules/kept-stores-line.js';
import { ownLibraryFileContent } from '../assets/js/data/library/store.js';
import { createWorkerColumnStoreFactory } from '../assets/js/data/column-store-placement.js';
import { keptCatalog } from '../assets/js/data/kept/catalog.js';
import { createComputedStore } from '../assets/js/data/kept/computed-store.js';
import { flushKeptParts, keptPartsOf, withKeptParts } from '../assets/js/data/kept/kept-parts.js';
import { cacheRoomBytes, heldBytes, RESIDENCY_SHARES, resetMemoryModel, setWorkingSet } from '../assets/js/data/memory-budget.js';
import { locksLetGo } from '../assets/js/data/kept/locks.js';
import { keptLibraryFile, keepLibraryFile, referToLibraryFiles } from '../assets/js/data/kept/library-files.js';
import { keepLinkCopy, keptLinkCopy } from '../assets/js/data/kept/link-copies.js';
import { createByteReader } from '../assets/js/formats/io/byte-reader.js';
import { httpByteSource } from '../assets/js/formats/io/byte-source.js';
import { keepDecoderDecisions, recallDecoderDecisions } from '../assets/js/formats/io/decoder-memory.js';
import { resultCode } from '../assets/js/data/kept/result-code.js';
import { ANSWER_WITHIN_MS } from '../assets/js/utils/indexed-db-open.js';
import { indexedDbKeyValueStore } from '../assets/js/utils/indexed-db-store.js';
import { sha256Hex } from '../assets/js/utils/sha256.js';
import { askDatabase, askStorage, createStorageWait, readParts } from '../assets/js/utils/storage-wait.js';
import { createFakeIndexedDB } from './helpers/fake-indexeddb.mjs';
import { setup } from './helpers/history-fixtures.mjs';
import { takeHeader } from './helpers/history-records.mjs';
import { holdMachineAtRest } from './helpers/machine-at-rest.mjs';
import { memoryDatabase, recorder } from './helpers/memory-history-database.mjs';
import { createLocks, opfsOnDisk } from './helpers/opfs-on-disk.mjs';
import { until } from './helpers/until.mjs';
import { onClock, onVirtualTime, virtualTime } from './helpers/virtual-time.mjs';

holdMachineAtRest();

const BYTES = new Uint8Array(readFileSync(new URL('./fixtures/gene-read/cellxgene-shaped.h5ad', import.meta.url)));
const FILE = Object.freeze({
  url: 'https://host.test/data/lung.h5ad', size: BYTES.length, name: 'lung.h5ad',
  identity: Object.freeze({ kind: 'remote', key: 'url:lung', version: 'etag:v1' }),
});

// The budget.

test('questions asked together or one after another wait one budget, and none is waited for while one stays unanswered', async () => {
  const time = virtualTime();
  const wait = createStorageWait({ now: time.now, after: time.after });
  const slow = ms => () => time.sleep(ms).then(() => `after ${ms}`);

  assert.equal(await wait.ask(slow(2000), 'none'), 'after 2000');
  assert.equal(wait.remaining(), ANSWER_WITHIN_MS - 2000);
  // Two at once run one clock.
  assert.deepEqual(await Promise.all([wait.ask(slow(1000), 'none'), wait.ask(slow(1000), 'none')]), ['after 1000', 'after 1000']);
  assert.equal(time.now(), 3000);

  const late = [];
  assert.equal(await wait.ask(slow(9000), 'none', answer => late.push(answer)), 'none');
  assert.equal(time.now(), ANSWER_WITHIN_MS, 'one after another, they waited one budget');
  assert.equal(wait.remaining(), 0);
  assert.equal(await wait.ask(slow(10), 'none', answer => late.push(answer)), 'none', 'not waited for: one stays unanswered');
  assert.equal(time.now(), ANSWER_WITHIN_MS);

  await time.sleep(9000);
  assert.deepEqual(late, ['after 10', 'after 9000'], 'each answer comes to whoever asked, late');
  assert.equal(await wait.ask(slow(3000), 'none'), 'after 3000', 'a storage that answers again is waited for again');
});

test('whoever hears a late answer may ask again: it is waited for', async () => {
  const time = virtualTime();
  const wait = createStorageWait({ now: time.now, after: time.after });
  let again = null;
  assert.equal(await wait.ask(() => time.sleep(ANSWER_WITHIN_MS + 1000), 'none', () => { again = wait.ask(() => time.sleep(10).then(() => 'answered'), 'none'); }), 'none');
  await time.sleep(2000);
  assert.equal(await again, 'answered');
});

test('questions read as one give what they have, and every part again as each answers late', async () => {
  const time = virtualTime();
  const wait = createStorageWait({ now: time.now, after: time.after });
  const told = [];
  const part = (ms, value) => late => wait.ask(() => time.sleep(ms).then(() => value), null, late);
  assert.deepEqual(await readParts({ soon: part(10, 'a'), late: part(7000, 'b'), later: part(8000, 'c'), here: () => 'd' }, parts => told.push(parts)),
    { soon: 'a', late: null, later: null, here: 'd' });
  await time.sleep(4000);
  assert.deepEqual(told, [{ soon: 'a', late: 'b', later: null, here: 'd' }, { soon: 'a', late: 'b', later: 'c', here: 'd' }]);
});

test('the budget comes back as long as nothing is waited for, and no faster', async () => {
  const time = virtualTime();
  const wait = createStorageWait({ now: time.now, after: time.after });
  assert.equal(await wait.ask(() => time.sleep(ANSWER_WITHIN_MS + 1000), 'none'), 'none');
  assert.equal(wait.remaining(), 0);
  await time.sleep(1500);
  // It answered after a second: what is asked now is waited for as long as it was left alone.
  assert.equal(wait.remaining(), 1500);
  const began = time.now();
  assert.equal(await wait.ask(() => time.sleep(4000), 'none'), 'none');
  assert.equal(time.now() - began, 1500);
});

test('the short waits of a storage that answers never add up to a silence', async () => {
  const time = virtualTime();
  const wait = createStorageWait({ now: time.now, after: time.after });
  for (let i = 0; i < 1000; i++) {
    assert.equal(await wait.ask(() => time.sleep(20).then(() => i), 'none'), i);
    await time.sleep(20);
  }
  assert.equal(wait.remaining(), ANSWER_WITHIN_MS);
});

test('a worker goes on from what its page left of the budget, and never gets more than its own', async () => {
  const time = virtualTime();
  const wait = createStorageWait({ now: time.now, after: time.after });
  wait.startFrom(1500);
  assert.equal(await wait.ask(() => time.sleep(2000), 'none'), 'none');
  assert.equal(time.now(), 1500);
  wait.startFrom(ANSWER_WITHIN_MS);
  assert.equal(wait.remaining(), 0, 'its own question stays unanswered');
});

test('a refusal is an answer: in time it is the asker\'s, later it is nobody\'s', async () => {
  const time = virtualTime();
  const wait = createStorageWait({ now: time.now, after: time.after });
  const refuse = async () => { throw Object.assign(new Error('refused'), { name: 'SecurityError' }); };
  await assert.rejects(wait.ask(refuse, 'none'), { name: 'SecurityError' });
  await assert.rejects(wait.ask(() => { throw new RangeError('at once'); }, 'none'), RangeError);
  assert.equal(await wait.ask(() => time.sleep(6000).then(refuse), 'none'), 'none');
  await time.sleep(6000);
  assert.equal(wait.remaining(), ANSWER_WITHIN_MS);
});

// The parts of the storage that may be silent.

/** What makes each part of `environment`'s storage give no answer; returns what lets it answer. */
const PARTS = {
  'the private file system': ({ navigator: { storage } }) => {
    const { gate, open } = shut();
    const { getDirectory } = storage;
    storage.getDirectory = () => gate.then(getDirectory);
    return open;
  },
  'the kept folder': ({ navigator: { storage } }) => {
    const { gate, open } = shut();
    const { getDirectory } = storage;
    storage.getDirectory = async () => {
      const root = await getDirectory();
      return new Proxy(root, {
        get(of, name) {
          const value = Reflect.get(of, name);
          if (typeof value !== 'function') return value;
          return name === 'getDirectoryHandle' ? (...args) => gate.then(() => value.apply(of, args)) : value.bind(of);
        },
      });
    };
    return open;
  },
  'the open of IndexedDB': ({ indexedDB }) => indexedDB.silence('opens'),
  'the transactions of IndexedDB': ({ indexedDB }) => indexedDB.silence('requests'),
  'the Web Locks': ({ navigator }) => {
    const { gate, open } = shut();
    const { locks } = navigator;
    navigator.locks = {
      get held() { return locks.held; },
      query: () => gate.then(() => locks.query()),
      request: (...args) => gate.then(() => locks.request(...args)),
    };
    return open;
  },
};

/** What waits for `open()`. */
function shut() {
  let open = () => {};
  const gate = new Promise(resolve => { open = () => resolve(undefined); });
  return { gate, open };
}

/**
 * A visit to the storage of `disk`: the page and its worker anew, their locks
 * with them, and `part` of it silent until `answer()`.
 */
function visitTo(disk, part = null) {
  disk.environment.navigator.locks = createLocks();
  const environment = {
    // The same databases by a factory of its own, as a page has: it opens them itself.
    indexedDB: { ...disk.environment.indexedDB },
    IDBKeyRange: disk.environment.IDBKeyRange,
    navigator: { storage: { ...disk.environment.navigator.storage }, locks: disk.environment.navigator.locks },
  };
  return { environment, answer: part === null ? () => {} : PARTS[part](environment) };
}

/** The file's host: every request it answers. */
function host(t) {
  const original = globalThis.fetch;
  const log = { requests: 0 };
  globalThis.fetch = async (_input, init = {}) => {
    if (init.signal?.aborted) throw init.signal.reason;
    log.requests++;
    const [, from, to] = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init.headers ?? {}).get('Range') ?? '') ?? [null, '0', String(BYTES.length - 1)];
    const start = Number(from);
    const end = Math.min(Number(to), BYTES.length - 1);
    return new Response(BYTES.slice(start, end + 1), {
      status: 206,
      headers: {
        ETag: '"v1"', 'Last-Modified': 'Tue, 27 Oct 2026 10:00:00 GMT', 'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${start}-${end}/${BYTES.length}`, 'Content-Length': String(end - start + 1),
      },
    });
  };
  t.after(() => { globalThis.fetch = original; });
  return log;
}

/** The linked file opened in `environment`, as the reader worker opens it. */
async function opened(environment) {
  const store = await openDatasetStore({ source: { file: FILE }, fromLink: true }, { decodedChunkCacheBytes: 0, transcoding: { environment, tab: 'tab' } });
  const reader = new AnnDataReader();
  await reader.open(store.root, { format: store.readerFormat, name: store.name, link: store.link, decodedBudget: store.decodedBudget });
  const gene = async index => Array.from(await reader.getMatrixColumn('X', index));
  return { gene, close: () => reader.close() };
}

/** `body` run once the storage was left alone for longer than it may be waited for. */
function aWhileLater(body) {
  const { now } = performance;
  return onClock(() => now.call(performance) + 1000 * ANSWER_WITHIN_MS, body);
}

/** The file's bytes read as an opening reads them, through what `environment`'s storage keeps of them (`KeptParts`). */
function linked(environment) {
  const parts = keptPartsOf(FILE, { environment, tab: 'tab' });
  const reader = createByteReader(withKeptParts(httpByteSource(FILE), parts));
  return { parts, read: (offset, length) => reader.read(offset, length) };
}

/** What was read is kept, and no journal is still written. */
async function closed({ parts }, environment) {
  await parts.close();
  await locksLetGo();
  await until(() => environment.navigator.locks.held.size === 0, 'every hold let go');
}

for (const part of Object.keys(PARTS)) {
  test(`a linked file opens from its host, in time, with no answer from ${part}`, async t => {
    const disk = opfsOnDisk();
    t.after(() => disk.cleanup());
    const log = host(t);
    const first = visitTo(disk);
    const kept = await opened(first.environment);
    const gene = await kept.gene(3);
    kept.close();
    await flushKeptParts();

    const { environment, answer } = visitTo(disk, part);
    log.requests = 0;
    await onVirtualTime(async clock => {
      const began = clock.now();
      const dataset = await opened(environment);
      assert.deepEqual(await dataset.gene(3), gene);
      assert.ok(clock.now() - began <= ANSWER_WITHIN_MS, `waited ${clock.now() - began} ms`);
      assert.ok(log.requests > 0, 'read from its host');
      dataset.close();
    });

    // Whoever asks once it has answered hears what is kept: no "no" was remembered.
    answer();
    await aWhileLater(() => until(() => keptAtAddress({ kind: 'remote', key: FILE.identity.key }, environment), 'what is kept being known again'));
  });

  test(`a late answer from ${part} is used in the same visit: kept bytes are read, new ones kept`, async t => {
    const disk = opfsOnDisk();
    t.after(() => disk.cleanup());
    const log = host(t);
    const [here, there] = [[0, 4096], [60_000, 4096]];
    const first = visitTo(disk);
    const before = linked(first.environment);
    await before.read(...here);
    await closed(before, first.environment);

    const { environment, answer } = visitTo(disk, part);
    log.requests = 0;
    const file = await onVirtualTime(async () => {
      const asked = linked(environment);
      assert.deepEqual(await asked.read(...there), BYTES.slice(there[0], there[0] + there[1]));
      return asked;
    });
    assert.equal(log.requests, 1);
    assert.equal(file.parts.keptBytes(), 0);

    assert.equal(heldBytes(), there[1], 'held until it can be kept, and counted');

    answer();
    await file.parts.answered;
    assert.equal(heldBytes(), 0);
    assert.deepEqual(await file.read(...here), BYTES.slice(here[0], here[0] + here[1]));
    assert.equal(log.requests, 1, 'kept by the visit before');
    const later = [100_000, 4096];
    await file.read(...later);
    assert.equal(log.requests, 2);
    await closed(file, environment);

    const last = visitTo(disk);
    const again = linked(last.environment);
    await again.read(...here);
    await again.read(...there);
    await again.read(...later);
    assert.equal(log.requests, 2, 'and what was read before and after it answered');
    await closed(again, last.environment);
  });
}

test('the reader worker waits for what its page left of the budget, not for a second one', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  host(t);
  const answer = PARTS['the private file system'](disk.environment);
  t.after(disk.installAsGlobal());
  const handle = createAnnDataReaderHandler({ post: () => {} });
  await onVirtualTime(async clock => {
    const began = clock.now();
    const { reply } = await handle({ id: 1, method: 'open', args: [{ source: { file: FILE }, fromLink: true, storageMs: 1000 }] });
    assert.equal(reply.result?.nObs, 300);
    assert.ok(clock.now() - began <= 1000, `waited ${clock.now() - began} ms`);
    await handle({ id: 2, method: 'close', args: [] });
  });
  answer();
  await flushKeptParts();
});

test('a file closed before the storage answered keeps what it read once it does, one that changed nothing; neither holds anything then', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  const log = host(t);
  const first = visitTo(disk);
  const before = linked(first.environment);
  await before.read(0, 4096);
  await closed(before, first.environment);
  for (const end of ['changed', 'close']) {
    const { environment, answer } = visitTo(disk, 'the private file system');
    const file = await onVirtualTime(async () => {
      const asked = linked(environment);
      await asked.read(60_000, 4096);
      void asked.parts[end]();
      return asked;
    });
    answer();
    await file.parts.answered;
    await flushKeptParts();
    await locksLetGo();
    await until(() => environment.navigator.locks.held.size === 0, `nothing held after ${end}`);
    assert.equal(heldBytes(), 0);
    if (end === 'changed') {
      assert.equal(file.parts.keptBytes(), 0);
      assert.equal(await keptAtAddress({ kind: 'remote', key: FILE.identity.key }, environment), false);
      await linkedAgain(disk);
      continue;
    }
    const next = visitTo(disk);
    const again = linked(next.environment);
    log.requests = 0;
    await again.read(60_000, 4096);
    assert.equal(log.requests, 0, 'read from what was kept');
    await closed(again, next.environment);
  }
});

test('what waits for the storage\'s answer is held within the memory of fetched bytes: the latest go first', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  const log = host(t);
  const { environment, answer } = visitTo(disk, 'the private file system');
  const file = await onVirtualTime(async () => {
    const asked = linked(environment);
    for (const offset of [0, 50_000, 100_000]) await asked.read(offset, 4096);
    return asked;
  });
  assert.equal(heldBytes(), 3 * 4096);
  // The memory the readers may take falls under what is held (a large dataset is shown).
  t.after(resetMemoryModel);
  setWorkingSet('graph', cacheRoomBytes() - (2 * 4096) / RESIDENCY_SHARES.fetchedRanges);
  assert.equal(heldBytes(), 2 * 4096);
  setWorkingSet('graph', 0);
  answer();
  await file.parts.answered;
  await closed(file, environment);

  const next = visitTo(disk);
  const again = linked(next.environment);
  log.requests = 0;
  await again.read(0, 4096);
  await again.read(50_000, 4096);
  assert.equal(log.requests, 0, 'the first pieces were kept');
  await again.read(100_000, 4096);
  assert.equal(log.requests, 1);
  await closed(again, next.environment);
});

/** The file kept once more, for the next case of a test. */
async function linkedAgain(disk) {
  const { environment } = visitTo(disk);
  const file = linked(environment);
  await file.read(0, 4096);
  await closed(file, environment);
}

// Everything else a person waits at.

const DOWNLOAD = Object.freeze({ kind: 'remote', key: 'url:whole', version: 'etag:v1' });
const LINK = 'https://host.test/s/lung';
const LIBRARY_FILE = Object.freeze({ sha256: 'a'.repeat(64), kind: 'gene-sets', bytes: Uint8Array.of(1, 2, 3), gzip: false, own: null, counts: { sets: 1 }, entry: null });
const pieces = async function* () { yield BYTES.subarray(0, 4096); };

/** A result made or found in a computed store of `environment`: whether it is kept in memory only. */
async function computed(environment, name) {
  const store = createComputedStore({ identity: DOWNLOAD, opening: 'tab-1:a', environment, betweenPieces: async () => {} });
  const claim = await store.claim(await sha256Hex(new TextEncoder().encode(name)), resultCode('leiden'));
  if (!('write' in claim)) return 'found';
  await store.put(claim.write, { slot: 'uns', key: 'made', role: 'final', value: name });
  const { memory } = await store.finish(claim.write, { recipe: { method: 'leiden' }, method: 'leiden', summary: {}, made: { ms: 1 } });
  await store.close();
  return memory === true ? 'in memory' : 'kept';
}

/** Where a gene index is placed that is over the memory it may take. */
async function indexed(environment) {
  const { store } = await createWorkerColumnStoreFactory(environment).withMemoryBudget(0).dense(4, 4, 'X');
  store.dispose();
  return store.kind;
}

/** What is asked before something a person waits for: its answer once the storage says it, without an answer, and whose budget it waits by. */
const ASKED = {
  'the download an earlier visit kept': [environment => findKeptDownload(DOWNLOAD, 'whole.h5ad', environment).then(found => found?.file.size ?? null), 4096, null],
  'where a download is kept': [environment => keptWhere(DOWNLOAD, environment).then(({ kept }) => kept), 'opfs', 'memory'],
  'a new download': [environment => keepDownload({ ...DOWNLOAD, version: 'etag:v2' }, pieces(), { name: 'whole.h5ad', environment }).then(({ kept }) => kept), 'opfs', 'memory'],
  'a converted store': [environment => findKeptStore(DOWNLOAD, environment), null, null],
  'where a file is converted': [environment => transcodeSpaceInTime(DOWNLOAD, { environment }).then(async space => { await space.discard(); return space.kind; }), 'opfs', 'memory'],
  'an index beyond its memory': [environment => indexed(environment), 'disk', 'memory'],
  'a file of the library': [environment => keptLibraryFile(LIBRARY_FILE.sha256, environment).then(file => file?.kind), 'gene-sets', undefined, 'database'],
  'what a link opened': [environment => keptLinkCopy(LINK, environment).then(copy => copy?.dataset ?? null), 'lung', null],
  'a computed result': [environment => computed(environment, 'before'), 'found', 'in memory'],
};

for (const part of Object.keys(PARTS)) {
  test(`with no answer from ${part}, all a person waits for goes on within its budget, and hears the answer once there is one`, async t => {
    const disk = opfsOnDisk();
    t.after(() => disk.cleanup());
    const first = visitTo(disk);
    await keepDownload(DOWNLOAD, pieces(), { name: 'whole.h5ad', environment: first.environment });
    await keepLibraryFile(LIBRARY_FILE, { what: 'Sets', environment: first.environment });
    await keepLinkCopy({ locators: [LINK], url: LINK, identity: DOWNLOAD, opening: {}, dataset: 'lung' }, first.environment);
    assert.equal(await computed(first.environment, 'before'), 'kept');

    const { environment, answer } = visitTo(disk, part);
    // What a part answers without the silent one is its answer: only that nothing waits, and nothing fails, is every part's.
    await onVirtualTime(async clock => {
      // What was waited of each budget: the storage's, and the databases' own.
      const waited = { storage: 0, database: 0 };
      for (const [what, [ask, said, silent, budget = 'storage']] of Object.entries(ASKED)) {
        const began = clock.now();
        const heard = await ask(environment);
        waited[budget] += clock.now() - began;
        assert.ok(heard === silent || heard === said, `${what}: ${heard}`);
        assert.ok(waited[budget] <= ANSWER_WITHIN_MS, `${what}, after ${waited[budget]} ms`);
      }
    });

    answer();
    await aWhileLater(async () => {
      await until(async () => await keptLinkCopy(LINK, environment) !== null, 'the storage answering again');
      for (const [what, [ask, said]] of Object.entries(ASKED)) assert.equal(await ask(environment), said, what);
    });
  });
}

test('a browser that refuses its database says no once, and nobody waits', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  const { environment } = visitTo(disk);
  let asked = 0;
  environment.indexedDB = {
    open() {
      asked++;
      const request = { error: new DOMException('A private window.', 'SecurityError') };
      queueMicrotask(() => request.onerror?.());
      return request;
    },
  };
  assert.equal(await keptCatalog(environment).lasts(), false);
  assert.deepEqual(await keptWhere(FILE.identity, environment), { kept: 'memory', persistent: false });
  assert.equal(await findKeptStore(FILE.identity, environment), null);
  assert.equal(asked, 1);
});

// The lists of what is kept.

/** Give this page a storage of its own, whose budgets are whole. */
function newStorage(t) {
  const before = [
    [globalThis, 'indexedDB', Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')],
    [navigator, 'storage', Object.getOwnPropertyDescriptor(navigator, 'storage')],
  ];
  for (const [of, name] of before) Object.defineProperty(of, name, { value: {}, configurable: true, writable: true });
  t.after(() => {
    for (const [of, name, was] of before) {
      if (was === undefined) delete of[name];
      else Object.defineProperty(of, name, was);
    }
  });
}

const SAVED = Object.freeze({ id: 'a', kind: 'named', name: 'Lung', dataset: { id: 'd', name: 'Lung' }, createdAt: 1, updatedAt: 2, stepCount: 3 });
const noLocks = { query: async () => ({ held: [] }) };

for (const silent of ['the saved states', 'the locks that say which a tab writes']) {
  test(`saved states that were not read are not said to be none: with no answer from ${silent}, their list fails in time and comes late`, async t => {
    newStorage(t);
    const { gate, open } = shut();
    const database = memoryDatabase();
    database.stores.get('entries').set(JSON.stringify('a'), SAVED);
    const store = createHistoryStore({ ...database, answered: () => (silent === 'the saved states' ? gate : Promise.resolve()) });
    const locks = silent === 'the saved states' ? noLocks : { query: () => gate.then(() => noLocks.query()) };
    const late = [];
    await onVirtualTime(async clock => {
      const began = clock.now();
      await assert.rejects(readSavedStates(store, { locks, late: states => late.push(...states) }), { code: 'storage-silent' });
      assert.equal(clock.now() - began, ANSWER_WITHIN_MS);
      assert.deepEqual(await listSavedStates(store, { locks }), [], 'whoever shows them beside something else goes on');
      assert.equal(clock.now() - began, ANSWER_WITHIN_MS, 'and waits no more');
    });
    assert.deepEqual(late, []);
    open();
    await until(() => late.length > 0, 'the list that came late');
    assert.deepEqual(late.map(({ id, name, steps, held }) => ({ id, name, steps, held })), [{ id: 'a', name: 'Lung', steps: 3, held: 'none' }]);
  });
}

test('a list an action cannot go on without is waited for by itself: not refused for what was silent before it, and refused in time when it is silent', async t => {
  newStorage(t);
  const { gate } = shut();
  const database = memoryDatabase();
  database.stores.get('entries').set(JSON.stringify('a'), SAVED);
  let answered = Promise.resolve();
  const base = setup();
  const histories = createDatasetHistories({
    dispatcher: base.dispatcher, domains: base.domains, notifications: recorder(), header: takeHeader, loadSavedHistory: async () => {},
    openSavedState: async () => ({ opened: true, problem: null, code: null }), store: createHistoryStore({ ...database, answered: () => answered }),
    locks: /** @type {any} */ (noLocks), chrome: { capture: () => null }, version: () => '0.9.9',
  });
  t.after(() => histories.destroy());
  const factory = createFakeIndexedDB();
  const libraryOf = name => createLibrary({ store: indexedDbKeyValueStore(name, 'datasets', factory), now: () => 1 });
  const library = libraryOf('my-datasets');
  await library.record({ id: 'lung', name: 'Lung', source: { kind: 'sample', dataset: 'lung' }, link: null, cells: 1, genes: 1 }, { counted: true });
  const states = () => savedStatesFor(histories.savedStates, 'history.saved.open');
  await onVirtualTime(async clock => {
    // Another database and another part of the storage, silent still.
    await Promise.all([askDatabase(globalThis, () => gate, null), askStorage(globalThis, () => gate, null)]);
    const began = clock.now();
    assert.deepEqual((await states()).map(({ name }) => name), ['Lung']);
    assert.deepEqual((await readMyDatasets(library)).map(({ name }) => name), ['Lung']);
    assert.equal(clock.now() - began, 0);
    answered = gate;
    factory.silence('opens');
    for (const [list, refusal] of [[states, { code: 'saved-states-unread' }], [() => readMyDatasets(libraryOf('silent')), { code: 'storage-silent' }]]) {
      const asked = clock.now();
      await assert.rejects(list(), refusal);
      assert.equal(clock.now() - asked, ANSWER_WITHIN_MS);
    }
  });
});

test('a state is not saved, or opened, without end: with no answer it fails in time, and nothing is written', async t => {
  newStorage(t);
  const { gate, open } = shut();
  const database = memoryDatabase();
  database.stores.get('entries').set(JSON.stringify('a'), SAVED);
  const store = createHistoryStore({ ...database, answered: () => gate });
  const nothing = { history: { activeHistory: 't', histories: [] }, valueOf: () => undefined, header: {}, dataset: SAVED.dataset, name: 'Mine', createdAt: 1, updatedAt: 1 };
  await onVirtualTime(async clock => {
    const began = clock.now();
    await assert.rejects(keepAsSavedState(nothing, store), { code: 'storage-silent' });
    assert.equal(clock.now() - began, ANSWER_WITHIN_MS);
    await assert.rejects(openSavedState('a', store), { code: 'storage-silent' });
    assert.equal(clock.now() - began, 2 * ANSWER_WITHIN_MS, 'each press asks the storage again');
  });
  open();
  assert.equal(database.stores.get('entries').size, 1);
});

test('saved states the browser refuses are refused to whoever lists them', async t => {
  newStorage(t);
  const store = { list: async () => { throw new DOMException('refused', 'InvalidStateError'); } };
  await assert.rejects(readSavedStates(/** @type {any} */ (store), { locks: noLocks }), { name: 'InvalidStateError' });
  assert.deepEqual(await listSavedStates(/** @type {any} */ (store), { locks: noLocks }), []);
});

test('the Stored line says that the storage gives no answer, not that nothing is kept, and what is once it answers', async t => {
  const element = () => ({ textContent: '', title: '', disabled: true, addEventListener() {}, removeEventListener() {} });
  const quiet = () => () => {};
  const rest = {
    opening: { subscribe: quiet }, changes: quiet, savedChanges: quiet, libraryChanges: quiet, localChanges: quiet,
    hosts: () => [], paces: () => [], savedStates: async () => [], localFiles: async () => [], decoders: async () => 0,
    place: async () => ({ available: true }), list: async () => [], library: async () => [],
  };
  const kept = { id: 'parts:a', kind: 'parts', file: 'f1', listed: false, bytes: 1_048_576 };
  for (const [silent, answer, said] of [
    ['list', [kept], '1 dataset · 1.0 MB kept'],
    ['place', { available: true }, 'Nothing stored yet'],
    ['library', [{ id: 'd1' }], 'No results stored'],
  ]) {
    newStorage(t);
    const { gate, open } = shut();
    const dom = { root: element(), text: element(), manage: element() };
    await onVirtualTime(async clock => {
      const began = clock.now();
      await initKeptStoresLine(dom, { ...rest, [silent]: () => gate.then(() => answer) }).refresh();
      // The first reading and the one asked for wait together.
      assert.equal(clock.now() - began, ANSWER_WITHIN_MS, silent);
    });
    assert.deepEqual([dom.text.textContent, dom.manage.disabled], ['No answer from storage', false], silent);
    open();
    await until(() => dom.text.textContent === said, `the line once ${silent} answers`);
  }
});

test('My datasets keeps what was opened while the storage gave no answer, and never takes silence for a browser that keeps nothing', async t => {
  newStorage(t);
  const factory = createFakeIndexedDB();
  const answer = factory.silence('opens');
  const library = createLibrary({ store: indexedDbKeyValueStore('my-datasets', 'datasets', factory), now: () => 1 });
  const facts = { id: 'lung', name: 'Lung', source: { kind: 'sample', dataset: 'lung' }, link: null, cells: 1, genes: 1 };
  let recorded = false;
  void library.record(facts, { counted: true }).then(() => { recorded = true; });
  await onVirtualTime(async clock => {
    const began = clock.now();
    await assert.rejects(exportLibrary({ library, store: null, version: '0.9.9' }), { code: 'storage-silent' });
    assert.equal(clock.now() - began, ANSWER_WITHIN_MS);
    await clock.sleep(4 * ANSWER_WITHIN_MS);
  });
  assert.deepEqual([recorded, library.lasting], [false, true]);
  answer();
  await until(() => recorded, 'the dataset recorded once the storage answers');
  assert.equal(library.lasting, true);
});

test('a file of this computer is not said to be gone where the storage gives no answer, and is there once it does', async t => {
  newStorage(t);
  const { gate, open } = shut();
  const record = { version: 1, kind: 'file', name: 'lung.h5ad', handle: { queryPermission: async () => 'granted' }, held: { size: 4, lastModified: 1 }, openedAt: 1 };
  const store = /** @type {any} */ ({ get: () => gate.then(() => record) });
  await onVirtualTime(async clock => {
    const began = clock.now();
    await assert.rejects(keptLocalFileInTime('lung', store), { code: 'handle-unread' });
    assert.equal(clock.now() - began, ANSWER_WITHIN_MS);
    // Chosen again as the storage comes back: it is waited for again.
    const again = keptLocalFileInTime('lung', store);
    await clock.sleep(ANSWER_WITHIN_MS / 2);
    open();
    assert.equal(await again, record);
  });
});

test('what the page asks once when it starts is answered however late: the file to reopen, the decoders measured, the list of datasets', async () => {
  const factory = createFakeIndexedDB({ acrossMicrotasks: true });
  const [handles, decoders, datasets] = ['handles', 'decoders', 'datasets'].map(name => indexedDbKeyValueStore(name, 'records', factory));
  const file = { version: 1, kind: 'file', name: 'lung.h5ad', handle: null, held: { size: 4, lastModified: 1 }, openedAt: 1 };
  // A browser keeps a file's handle in its database, which the stand-in cannot.
  const withHandles = /** @type {any} */ ({ get: key => handles.get(key).then(record => ({ .../** @type {any} */ (record), handle: { queryPermission: async () => 'granted' } })) });
  const facts = { id: 'lung', name: 'Lung', source: { kind: 'link', locator: LINK, dataset: 'lung' }, link: null, cells: 1, genes: 1 };
  await handles.put('lung', file);
  await keepDecoderDecisions(decoders, 'v1', { 'zstd:19': 'js' });
  assert.notEqual(await createLibrary({ store: datasets }).record(facts, { counted: true }), null);
  // The next page: its first opens get no answer.
  for (const name of ['handles', 'decoders', 'datasets']) factory.closeAbnormally(name);
  const answer = factory.silence('opens');
  const asked = Promise.all([keptLocalFile('lung', withHandles), recallDecoderDecisions(decoders, 'v1'), createLibrary({ store: datasets }).list()]);
  let answered = false;
  void asked.then(() => { answered = true; });
  await onVirtualTime(clock => clock.sleep(20 * ANSWER_WITHIN_MS));
  assert.equal(answered, false, 'no answer is given for one');
  answer();
  const [reopened, decided, listed] = await asked;
  assert.deepEqual([reopened?.name, decided, listed.map(({ id }) => id)], ['lung.h5ad', { 'zstd:19': 'js' }, ['lung']]);
});

test('what a history refers to, told while the storage gives no answer, is kept once it does: nothing it names is removed for room', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  const first = visitTo(disk);
  assert.equal(await computed(first.environment, 'named'), 'kept');
  await keepLibraryFile(LIBRARY_FILE, { what: 'Sets', environment: first.environment });
  const id = await sha256Hex(new TextEncoder().encode('named'));

  const { environment, answer } = visitTo(disk, 'the open of IndexedDB');
  const store = await onVirtualTime(async clock => {
    const began = clock.now();
    const store = createComputedStore({ identity: DOWNLOAD, opening: 'tab-1:a', environment, betweenPieces: async () => {} });
    void referToLibraryFiles({ id: 'saved' }, [LIBRARY_FILE.sha256], environment);
    await store.refer({ id: 'saved', kind: 'history' }, []);
    await store.refer({ id: 'saved', kind: 'history' }, [id]);
    assert.equal(clock.now() - began, ANSWER_WITHIN_MS, 'a run that tells it waits no longer');
    // The silence goes on past the database's own limit too, which ends every use of it.
    await clock.sleep(ANSWER_WITHIN_MS);
    return store;
  });
  answer();
  await keptCatalog(environment).lasts();
  const named = async () => (await keptCatalog(environment).holders()).flatMap(holder => holder.ids).sort();
  await aWhileLater(() => until(async () => (await named()).length === 2, 'both kept'));
  assert.deepEqual(await named(), [id, LIBRARY_FILE.sha256].sort(), 'the last told of each');
  await store.close();
});

test('a file of the library kept while the storage is silent is here at once, and is stored once it answers', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  const { environment, answer } = visitTo(disk, 'the open of IndexedDB');
  const file = { ...LIBRARY_FILE, sha256: 'b'.repeat(64) };
  await onVirtualTime(async clock => {
    assert.equal(await keepLibraryFile(file, { what: 'Sets', environment }), false);
    const began = clock.now();
    assert.equal((await keptLibraryFile(file.sha256, environment))?.stored, false);
    assert.equal(clock.now(), began, 'what the page holds is not waited for');
  });
  answer();
  await aWhileLater(() => until(async () => (await keptLibraryFile(file.sha256, environment))?.stored === true, 'stored'));
});

test('a session is not saved without a person\'s own file that the storage did not give', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  const own = { ...LIBRARY_FILE, sha256: await sha256Hex(LIBRARY_FILE.bytes), own: 'mine.gmt' };
  await keepLibraryFile(own, { what: 'mine.gmt', environment: visitTo(disk).environment });
  const { environment, answer } = visitTo(disk, 'the transactions of IndexedDB');
  await onVirtualTime(() => assert.rejects(ownLibraryFileContent(own.sha256, environment), { code: 'library-unavailable' }));
  answer();
  await aWhileLater(() => until(async () => (await ownLibraryFileContent(own.sha256, environment).catch(() => null))?.name === 'mine.gmt', 'the file once the storage answers'));
});

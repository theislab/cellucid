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
 * - A person's own library file, which nothing but the storage has: every run
 *   and form that reads one waits for it by itself, so a storage that answers
 *   each question, however slowly, is never said to give no answer. One
 *   opened on this page is read again from where it was opened where the
 *   storage gives none; one the person removed is not.
 * - What is written while the database still opens is kept once it is open,
 *   in each of the page's stores.
 * - The lists of what is kept: one that was not read is never said to be
 *   empty, and shows what the storage answers once it does.
 * - What the page asks or tells the storage once (the file to reopen after a
 *   reload, the decoders measured, what a history refers to) is taken up
 *   however late the answer comes.
 *
 * - What is known of a storage is known for as long as the page or the
 *   worker lives, also where the browser gives another object for the same
 *   storage (WebKit, once nothing holds the first).
 *
 * The time waited is virtual (`helpers/virtual-time.mjs`); a silent part
 * answers when the test lets it (`silence`).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { CommunityAnnotationFileCache } from '../assets/js/app/community-annotations/file-cache.js';
import { openDatasetStore } from '../assets/js/data/anndata/open.js';
import { AnnDataReader } from '../assets/js/data/anndata/reader.js';
import { findKeptDownload, findKeptStore, keepDownload, keptAtAddress, keptStoreManifest, keptWhere, transcodeSpaceInTime } from '../assets/js/data/anndata/transcode/space.js';
import { createAnnDataReaderHandler } from '../assets/js/data/anndata-reader-worker.js';
import { keepAsSavedState, listSavedStates, openSavedState, readSavedStates } from '../assets/js/app/history/autosave.js';
import { createHistoryStore } from '../assets/js/app/history/autosave-store.js';
import { setSavedHistories } from '../assets/js/app/history/current.js';
import { createDatasetHistories } from '../assets/js/app/history/dataset-history.js';
import { savedStatesFor } from '../assets/js/app/history/persistence-actions.js';
import { exportLibrary } from '../assets/js/app/library/library-file.js';
import { listLibrary } from '../assets/js/app/reads/library.js';
import { computedSource } from '../assets/js/app/session/session-serializer.js';
import { keptLocalFile, keptLocalFileInTime, readLocalFiles } from '../assets/js/app/library/local-file-handles.js';
import { createLibrary, forgetMyDatasets, readMyDatasets } from '../assets/js/app/library/my-datasets.js';
import { initKeptStoresLine } from '../assets/js/app/ui/modules/kept-stores-line.js';
import { readStored } from '../assets/js/app/ui/modules/kept-stores-reading.js';
import { initMyDatasets } from '../assets/js/app/ui/modules/my-datasets/index.js';
import { initMyDatasetsMenu } from '../assets/js/app/ui/modules/my-datasets/menu.js';
import { createStart } from '../assets/js/app/ui/onboarding/start.js';
import { describeLibraryFile, getLibraryFile, libraryValueOf, openOwnLibraryFile, ownLibraryFileContent } from '../assets/js/data/library/store.js';
import { createWorkerColumnStoreFactory } from '../assets/js/data/column-store-placement.js';
import { keptCatalog } from '../assets/js/data/kept/catalog.js';
import { createComputedStore } from '../assets/js/data/kept/computed-store.js';
import { flushKeptParts, keptPartsOf, withKeptParts } from '../assets/js/data/kept/kept-parts.js';
import { cacheRoomBytes, heldBytes, RESIDENCY_SHARES, resetMemoryModel, setWorkingSet } from '../assets/js/data/memory-budget.js';
import { locksLetGo } from '../assets/js/data/kept/locks.js';
import { forgetLibraryFile, keepLibraryList, keptLibraryFile, keptLibraryList, keepLibraryFile, listLibraryFiles, onLibraryFilesChange, referToLibraryFiles } from '../assets/js/data/kept/library-files.js';
import { keepLinkCopy, keepsAnyOf, keptLinkCopy } from '../assets/js/data/kept/link-copies.js';
import { createByteReader } from '../assets/js/formats/io/byte-reader.js';
import { httpByteSource } from '../assets/js/formats/io/byte-source.js';
import { keepDecoderDecisions, recallDecoderDecisions } from '../assets/js/formats/io/decoder-memory.js';
import { resultCode } from '../assets/js/data/kept/result-code.js';
import { ANSWER_WITHIN_MS } from '../assets/js/utils/indexed-db-open.js';
import { indexedDbKeyValueStore } from '../assets/js/utils/indexed-db-store.js';
import { sha256Hex } from '../assets/js/utils/sha256.js';
import { askDatabase, askStorage, createStorageWait, readParts, storageWaitOf } from '../assets/js/utils/storage-wait.js';
import { CardElement, cardDocument } from './helpers/card-dom.mjs';
import { collected } from './helpers/collect-garbage.mjs';
import { createFakeIndexedDB } from './helpers/fake-indexeddb.mjs';
import { createFakeDocument } from './helpers/gene-selector-harness.mjs';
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
  let answers = null;
  void wait.answers().then(() => { answers = time.now(); });
  await time.sleep(2000);
  assert.equal(await again, 'answered');
  assert.equal(answers, ANSWER_WITHIN_MS + 1000, 'told when the storage answers');
  await wait.answers();
});

test('questions asked all the while do not keep a storage silent that has answered', async () => {
  const time = virtualTime();
  const wait = createStorageWait({ now: time.now, after: time.after });
  assert.equal(await wait.ask(() => time.sleep(ANSWER_WITHIN_MS + 1000), 'none'), 'none');
  const ask = () => wait.ask(() => time.sleep(20).then(() => 'answered'), 'none');
  // One every 10 ms: another is always on its way.
  while (time.now() <= ANSWER_WITHIN_MS + 1000) {
    assert.equal(await ask(), 'none');
    await time.sleep(10);
  }
  assert.equal(await ask(), 'answered');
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

test('what is kept where only the storage has it is waited for past the budget: until it answers, or may be had elsewhere', async () => {
  const time = virtualTime();
  const wait = createStorageWait({ now: time.now, after: time.after });
  const forKept = ms => wait.ask(() => time.sleep(ms).then(() => 'kept'), 'none', null, { kept: true });
  wait.orElse(async () => { throw new Error('its host may not be asked'); });
  const other = wait.ask(() => time.sleep(60_000), 'none').then(answer => [answer, time.now()]);
  assert.equal(await forKept(20_000), 'kept');
  assert.deepEqual(await other, ['none', ANSWER_WITHIN_MS], 'whatever can go on without an answer does');
  assert.equal(await forKept(20_000), 'kept', 'asked while another question is unanswered');
  assert.equal(time.now(), 40_000);
  wait.orElse(async () => {});
  assert.equal(await forKept(20_000), 'none', 'its host may be asked');
  assert.equal(time.now(), 40_000);
  wait.orElse(async () => { throw new Error('its host may not be asked'); });
  const left = forKept(20_000);
  await time.sleep(1000);
  wait.orElse(null);
  assert.equal(await left, 'none', 'nobody waits for it any more');
  assert.equal(time.now(), 41_000);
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

/**
 * `owner`'s property `name` given as WebKit gives a page its storage: one
 * object for as long as something holds it, another for the same thing after.
 */
function givenAnew(owner, name) {
  const { [name]: thing } = owner;
  let given = null;
  Object.defineProperty(owner, name, {
    get() {
      const now = given?.deref() ?? new Proxy(thing, {});
      given = new WeakRef(now);
      return now;
    },
  });
}

test('what is known of the storage is not forgotten where the browser gives another object for it', async t => {
  t.after(() => holdMachineAtRest());
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const { environment } = visitTo(disk);
  let opened = 0;
  const { open } = environment.indexedDB;
  environment.indexedDB.open = (...args) => { opened++; return open(...args); };
  givenAnew(environment, 'indexedDB');
  givenAnew(environment.navigator, 'storage');
  const readDatabases = async () => {
    await keptCatalog(environment).list();
    await indexedDbKeyValueStore('of-this-test', 'values', environment.indexedDB).put('a', 1);
  };
  await readDatabases();
  assert.equal(opened, 2);
  holdMachineAtRest({ storageAnswerMs: 20 });
  assert.equal(await askStorage(environment, () => new Promise(() => {}), 'none'), 'none');
  // What answers is waited for as in any other test: a busy computer's answer is no silence.
  holdMachineAtRest();
  await collected();
  assert.equal(storageWaitOf(environment).remaining(), 0, 'a storage that owes an answer is not waited for again');
  await readDatabases();
  assert.equal(opened, 2, 'each database is opened once');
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
const LIBRARY_LIST = Object.freeze({ address: 'https://library.test/', text: '{"entries":[]}' });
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
  'the download an earlier visit kept': [environment => findKeptDownload(DOWNLOAD, 'whole.h5ad', environment).then(found => found && found.file.size), 4096, undefined],
  'where a download is kept': [environment => keptWhere(DOWNLOAD, environment).then(({ kept }) => kept), 'opfs', 'memory'],
  'a new download': [environment => keepDownload({ ...DOWNLOAD, version: 'etag:v2' }, pieces(), { name: 'whole.h5ad', environment }).then(({ kept }) => kept), 'opfs', 'memory'],
  'a converted store': [environment => findKeptStore(DOWNLOAD, environment), null, null],
  'whether a converted store is kept': [environment => keptStoreManifest(DOWNLOAD, environment), null, undefined],
  'where a file is converted': [environment => transcodeSpaceInTime(DOWNLOAD, { environment }).then(async space => { await space.discard(); return space.kind; }), 'opfs', 'memory'],
  'an index beyond its memory': [environment => indexed(environment), 'disk', 'memory'],
  'a file of the library': [environment => keptLibraryFile(LIBRARY_FILE.sha256, environment).then(file => file?.kind), 'gene-sets', undefined, 'database'],
  'the list of the library': [environment => keptLibraryList(LIBRARY_LIST.address, environment), LIBRARY_LIST.text, undefined, 'database'],
  'whether anything of a file is kept': [environment => keepsAnyOf(DOWNLOAD, environment), true, undefined, 'its own'],
  'what a link opened': [environment => keptLinkCopy(LINK, environment).then(copy => copy && copy.dataset), 'lung', undefined],
  'a computed result': [environment => computed(environment, 'before'), 'found', 'in memory'],
};

for (const part of Object.keys(PARTS)) {
  test(`with no answer from ${part}, all a person waits for goes on within its budget, and hears the answer once there is one`, async t => {
    const disk = opfsOnDisk();
    t.after(() => disk.cleanup());
    const first = visitTo(disk);
    await keepDownload(DOWNLOAD, pieces(), { name: 'whole.h5ad', environment: first.environment });
    await keepLibraryFile(LIBRARY_FILE, { what: 'Sets', environment: first.environment });
    await keepLibraryList(LIBRARY_LIST.address, LIBRARY_LIST.text, first.environment);
    await keepLinkCopy({ locators: [LINK], url: LINK, identity: DOWNLOAD, opening: {}, dataset: 'lung' }, first.environment);
    assert.equal(await computed(first.environment, 'before'), 'kept');

    const { environment, answer } = visitTo(disk, part);
    // What a part answers without the silent one is its answer: only that nothing waits, and nothing fails, is every part's.
    await onVirtualTime(async clock => {
      // What was waited of each budget: the storage's, the databases' own, and a question's.
      const waited = { storage: 0, database: 0, 'its own': 0 };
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
      await until(async () => Boolean(await keptLinkCopy(LINK, environment)), 'the storage answering again');
      for (const [what, [ask, said]] of Object.entries(ASKED)) assert.equal(await ask(environment), said, what);
    });
  });
}

const PULLED = Object.freeze({ scope: { datasetId: 'lung', repoRef: 'owner/repo@main', userId: 42 }, path: 'annotations/users/ghid_1.json', sha: 'b'.repeat(40) });
const datasetsOf = environment => createLibrary({ store: indexedDbKeyValueStore('my-datasets', 'datasets', environment.indexedDB), now: () => 1 });
const pulledFiles = environment => new CommunityAnnotationFileCache({ indexedDB: environment.indexedDB, keyRange: environment.IDBKeyRange });

/** What a page writes into each of its stores beside the history's (`history-autosave-tabs.spec.mjs`), and what a later visit reads of it. */
const WRITTEN = {
  'My datasets': [
    environment => datasetsOf(environment).record({ id: 'lung', name: 'Lung', source: { kind: 'sample', dataset: 'lung' }, link: null, cells: 1, genes: 1 }, { counted: true }),
    async environment => (await datasetsOf(environment).list()).map(({ id }) => id), ['lung'],
  ],
  'the library': [
    environment => keepLibraryFile(LIBRARY_FILE, { what: 'Sets', environment }),
    async environment => (await keptLibraryFile(LIBRARY_FILE.sha256, environment))?.kind, 'gene-sets',
  ],
  'the annotations a Pull read': [
    environment => pulledFiles(environment).putRecords(PULLED.scope, [{ path: PULLED.path, sha: PULLED.sha, rejection: { code: 'annotation-json-syntax', message: 'bad' } }]),
    async environment => [...await pulledFiles(environment).getKnownShas(PULLED.scope)], [[PULLED.path, PULLED.sha]],
  ],
  'the computed results': [environment => computed(environment, 'late'), environment => computed(environment, 'late'), 'found'],
};

for (const [store, [write, read, kept]] of Object.entries(WRITTEN)) {
  test(`what is written to ${store} while the database still opens is kept once it is open`, async t => {
    // Held as in a browser spec: the storage is waited for, however long this machine takes.
    holdMachineAtRest({ storageAnswerMs: 100 * ANSWER_WITHIN_MS });
    t.after(() => holdMachineAtRest());
    const disk = opfsOnDisk();
    t.after(() => disk.cleanup());
    const { environment, answer } = visitTo(disk, 'the open of IndexedDB');
    let asked = false;
    // A store may first ask whether its database is there.
    for (const question of ['open', 'databases']) {
      const ask = environment.indexedDB[question];
      environment.indexedDB[question] = (...args) => {
        asked = true;
        return ask(...args);
      };
    }
    const writing = write(environment);
    await until(() => asked, 'the database asked for');
    answer();
    await writing;
    assert.deepEqual(await read(visitTo(disk).environment), kept);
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

test('the Stored line, and an action that asks what is stored, say that it is read, that the storage gives no answer, not that nothing is kept, and what is once it answers', async t => {
  const element = () => ({ textContent: '', title: '', disabled: true, addEventListener() {}, removeEventListener() {} });
  const quiet = () => () => {};
  const rest = {
    opening: { subscribe: quiet }, changes: quiet, savedChanges: quiet, libraryChanges: quiet, localChanges: quiet,
    hosts: () => [], paces: () => [], savedStates: async () => [], localFiles: async () => [], decoders: async () => 0,
    place: async () => ({ available: true }), list: async () => [], library: async () => [],
  };
  const kept = { id: 'parts:a', kind: 'parts', file: 'f1', listed: false, bytes: 1_048_576 };
  const parts = ({ hosts, paces, savedStates, localFiles, decoders, place, list, library }) => ({ hosts, paces, savedStates, localFiles, decoders, place, list, library });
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
      const line = initKeptStoresLine(dom, { ...rest, [silent]: () => gate.then(() => answer) });
      assert.deepEqual([dom.text.textContent, dom.manage.disabled], ['Reading…', true], 'Manage… is off, and why, while it is waited for');
      await line.refresh();
      // The first reading and the one asked for wait together.
      assert.equal(clock.now() - began, ANSWER_WITHIN_MS, silent);
      // An action's reading waits by itself, and fails rather than say that nothing is kept.
      const asked = clock.now();
      await assert.rejects(readStored({ ...parts(rest), [silent]: () => gate, pressed: true }), { code: 'storage-silent' });
      assert.equal(clock.now() - asked, ANSWER_WITHIN_MS, silent);
    });
    assert.deepEqual((await readStored({ ...parts(rest), pressed: true })).kept, []);
    assert.deepEqual([dom.text.textContent, dom.manage.disabled], ['No answer from storage', false], silent);
    open();
    await until(() => dom.text.textContent === said, `the line once ${silent} answers`);
  }
});

/** A page with the list's menu, closed, and its elements' maker. */
function pageWithMyDatasets(t) {
  const before = globalThis.MutationObserver;
  t.after(() => { globalThis.MutationObserver = before; });
  globalThis.MutationObserver = /** @type {any} */ (class { observe() {} disconnect() {} });
  const page = createFakeDocument();
  const made = page.createElement;
  const element = tag => Object.assign(made(tag), { focus() {} });
  page.createElement = element;
  Object.assign(page.defaultView, { addEventListener() {} });
  const menu = { root: element('div'), button: element('button'), menu: element('div'), status: element('p') };
  menu.menu.hidden = true;
  return { element, menu };
}

test('the list of My datasets says that the storage gives no answer in its button, and no line comes and goes for it', t => {
  const { menu: dom } = pageWithMyDatasets(t);
  const list = initMyDatasetsMenu(dom, { onChoose() {}, onAll() {} });
  t.after(() => list.destroy());
  const drawn = view => {
    list.render({ entries: [], currentId: null, now: 1, way: () => 'click', note: '', ...view });
    return [dom.button.textContent, dom.status.hidden];
  };
  assert.deepEqual(drawn({ entries: null }), ['No answer from storage', true]);
  assert.deepEqual(drawn({}), ['Choose a dataset…', true]);
  assert.deepEqual(drawn({ note: 'Kept only until this window closes.' }), ['Choose a dataset…', false]);
});

test('a window that keeps its list only until it closes says so also while the storage gives no answer', async t => {
  newStorage(t);
  const { element, menu } = pageWithMyDatasets(t);
  const before = globalThis.HTMLDialogElement;
  t.after(() => { globalThis.HTMLDialogElement = before; });
  const dialog = Object.fromEntries(['dialog', 'filter', 'status', 'list', 'empty', 'exportButton', 'importButton', 'importInput', 'exportPanel']
    .map(name => [name, Object.assign(element('div'), { querySelector: () => element('div'), querySelectorAll: () => [] })]));
  globalThis.HTMLDialogElement = /** @type {any} */ (dialog.dialog.constructor);
  const factory = createFakeIndexedDB();
  globalThis.indexedDB = factory;
  const { gate, open } = shut();
  let silent = false;
  const store = indexedDbKeyValueStore('my-datasets', 'datasets', factory);
  const library = createLibrary({ store: { ...store, entries: () => (silent ? gate.then(() => store.entries()) : store.entries()) }, now: () => 1 });
  const nothing = async () => false;
  await onVirtualTime(async () => {
    const list = initMyDatasets({ menu, dialog }, /** @type {any} */ ({
      currentId: () => null, onDatasetChange: () => () => {}, openDatasetSource: nothing, reopenLocalFile: nothing,
      pickLocal: async () => null, openLocalPick: nothing, openSavedState: nothing, library, view: {}, now: () => 1,
    }));
    t.after(() => list.destroy());
    await until(() => menu.status.textContent !== '', 'the note of a window that keeps nothing');
    assert.deepEqual([menu.button.textContent, menu.status.textContent], ['Choose a dataset…', 'Kept only until this window closes.']);
    silent = true;
    await Promise.all([askStorage(globalThis, () => gate, null), list.refresh()]);
    await list.refresh();
    assert.deepEqual([menu.button.textContent, menu.status.textContent], ['No answer from storage', 'Kept only until this window closes.']);
    open();
  });
});

/** The page's windows on My datasets, drawn by its own code from what the browser keeps: the menu, All… and the start's. */
function windowsOnMyDatasets(t, library) {
  const doc = cardDocument(t);
  doc.defaultView = { innerWidth: 1000, innerHeight: 800, location: { hostname: 'localhost' }, addEventListener() {}, setTimeout };
  const kinds = { Element: () => true, HTMLDialogElement: ({ localName }) => localName === 'dialog', HTMLInputElement: ({ localName }) => localName === 'input' };
  const standsIn = {
    ...Object.fromEntries(Object.entries(kinds).map(([name, is]) => [name, { [Symbol.hasInstance]: each => each instanceof CardElement && is(each) }])),
    CSS: { escape: String },
  };
  for (const [name, value] of Object.entries(standsIn)) {
    const was = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => (was === undefined ? delete globalThis[name] : Object.defineProperty(globalThis, name, was)));
  }
  const make = (tag, into = doc.body, attributes = {}) => {
    const element = doc.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    into.append(element);
    return element;
  };
  const dialogOf = () => Object.assign(make('dialog'), { open: false, close() { this.open = false; } });
  const menu = { root: make('div'), button: make('button'), menu: make('div'), status: make('p') };
  menu.menu.hidden = true;
  const all = dialogOf();
  const parts = Object.fromEntries(Object.entries({
    filter: 'input', status: 'p', exportButton: 'button', importButton: 'button', importInput: 'input', exportPanel: 'section', list: 'div', empty: 'p',
  }).map(([name, tag]) => [name, make(tag, all)]));
  parts.filter.value = '';
  make('div', parts.exportPanel, { 'data-export-list': '' });
  make('p', parts.exportPanel, { 'data-export-summary': '' });
  for (const action of ['confirm', 'cancel']) make('button', parts.exportPanel, { 'data-export-action': action });
  const nothing = async () => false;
  const list = initMyDatasets({ menu, dialog: { dialog: all, ...parts } }, /** @type {any} */ ({
    currentId: () => null, onDatasetChange: () => () => {}, openDatasetSource: nothing, reopenLocalFile: nothing,
    pickLocal: async () => null, openLocalPick: nothing, openSavedState: nothing, library, view: {}, now: () => 1,
  }));
  t.after(() => list.destroy());
  const start = createStart({ doc: /** @type {any} */ (doc), pickLocal: /** @type {any} */ (nothing), now: () => 1 });
  t.after(() => start.destroy());
  const words = (root, selector) => root.querySelectorAll(selector).map(({ textContent }) => textContent);
  return {
    list, start, menu, all, parts,
    connect: () => start.connect(/** @type {any} */ ({ shown: () => null, followRecent: list.follow })),
    row: name => parts.list.querySelectorAll('.library-row').find(row => row.querySelector('.library-row-name').textContent === name) ?? null,
    shown: () => ({
      menu: words(menu.menu, '.open-menu-item-label'), all: words(parts.list, '.library-row-name'), start: words(start.beginning, '.start-recent-row .start-name'),
    }),
  };
}

test('what an open window shows of My datasets stands while the storage gives no answer: the menu, All… with its open Details and its question, the start\'s', async t => {
  newStorage(t);
  const factory = createFakeIndexedDB();
  globalThis.indexedDB = factory;
  let at = 0;
  const library = createLibrary({ store: indexedDbKeyValueStore('my-datasets', 'datasets', factory), now: () => ++at });
  const file = { name: 'heart.h5ad', host: 'host.test' };
  for (const id of ['heart', 'lung']) {
    const storage = id === 'heart' ? { ...file, format: 'h5ad', layout: 'file', bytes: 1 } : null;
    await library.record({ id, name: id, source: { kind: 'sample', dataset: id }, link: null, storage, cells: 1, genes: 1 }, { counted: true });
  }
  await keepLinkCopy({ locators: [LINK], url: LINK, identity: DOWNLOAD, about: file, opening: {}, dataset: 'heart' });
  const database = memoryDatabase();
  database.stores.get('entries').set(JSON.stringify('a'), { ...SAVED, dataset: { id: 'lung', name: 'lung' } });
  let answered = Promise.resolve();
  const states = createHistoryStore({ ...database, answered: () => answered });
  const other = Object.fromEntries(['ofShown', 'open', 'replay', 'rename', 'remove', 'saveAs'].map(name => [name, async () => {}]));
  setSavedHistories(/** @type {any} */ ({ ...other, list: options => readSavedStates(states, { locks: noLocks, ...options }) }));
  await onVirtualTime(async () => {
    const page = windowsOnMyDatasets(t, library);
    t.after(() => setSavedHistories(null));
    const { list, menu, all, parts, row, shown } = page;
    const press = (name, action) => row(name).querySelector(`[data-library-action="${action}"]`).click();
    await list.refresh();
    page.connect();
    menu.button.click();
    all.open = true;
    await list.refresh();
    const every = { menu: ['lung', 'heart', 'All…'], all: ['lung', 'heart'], start: ['lung', 'heart'] };
    assert.deepEqual(shown(), every);
    press('heart', 'details');
    press('lung', 'forget');
    row('lung').querySelector('[data-library-also]').change({ checked: true });
    row('lung').querySelector('[data-library-action="keep"]').focus();
    const said = parts.list.textContent;
    assert.match(said, /1 saved state.*Stored.*\(1 item\)/s);

    const { gate, open } = shut();
    answered = gate;
    const answer = factory.silence('requests');
    await list.refresh();
    assert.deepEqual(shown(), every, 'no answer is not that they are gone');
    assert.equal(parts.list.textContent, said, 'nor that nothing is saved or stored of them');
    assert.equal(row('heart').querySelector('.library-row-details').hidden, false);
    assert.equal(row('lung').querySelector('.library-row-confirm').hidden, false, 'the question is asked still');
    assert.equal(row('lung').querySelector('[data-library-also]').checked, true);
    assert.equal(globalThis.document.activeElement, row('lung').querySelector('[data-library-action="keep"]'));
    assert.match(parts.status.textContent, /storage gives no answer/);

    answer();
    open();
    await until(() => !/no answer/.test(parts.status.textContent), 'the list once the storage answers');
    await library.forget(['heart']);
    await until(() => row('heart') === null, 'the answer that one is gone');
    assert.deepEqual(shown(), { menu: ['lung', 'All…'], all: ['lung'], start: ['lung'] }, 'an answer that one is gone takes it away');
  });
});

test('the datasets the start read itself stand in its window when the page\'s first reading gets no answer', async t => {
  newStorage(t);
  const factory = createFakeIndexedDB();
  const library = createLibrary({ store: indexedDbKeyValueStore('my-datasets', 'datasets', factory), now: () => 1 });
  await library.record({ id: 'lung', name: 'lung', source: { kind: 'sample', dataset: 'lung' }, link: null, cells: 1, genes: 1 }, { counted: true });
  const read = await readMyDatasets(library);
  factory.silence('requests');
  await onVirtualTime(async () => {
    const page = windowsOnMyDatasets(t, library);
    page.start.setRecent(read);
    assert.deepEqual(page.shown().start, ['lung']);
    page.connect();
    await page.list.refresh();
    assert.deepEqual(page.shown().start, ['lung']);
  });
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
    // Forget, pressed then, ends too, and forgets nothing once the storage answers.
    const pressed = clock.now();
    await assert.rejects(forgetMyDatasets(null, { library }), { code: 'storage-silent' });
    assert.equal(clock.now() - pressed, ANSWER_WITHIN_MS);
    await clock.sleep(4 * ANSWER_WITHIN_MS);
  });
  assert.deepEqual([recorded, library.lasting], [false, true]);
  answer();
  await until(() => recorded, 'the dataset recorded once the storage answers');
  assert.equal(library.lasting, true);
  assert.deepEqual((await library.list()).map(entry => entry.id), ['lung']);
});

test('a file of this computer is not said to be gone where the storage gives no answer, and is there once it does', async t => {
  newStorage(t);
  const { gate, open } = shut();
  const record = { version: 1, kind: 'file', name: 'lung.h5ad', handle: { queryPermission: async () => 'granted' }, held: { size: 4, lastModified: 1 }, openedAt: 1 };
  const store = /** @type {any} */ ({ get: () => gate.then(() => record), entries: () => gate.then(() => [{ key: 'lung', value: record }]) });
  await onVirtualTime(async clock => {
    const began = clock.now();
    await assert.rejects(keptLocalFileInTime('lung', store), { code: 'handle-unread' });
    assert.equal(clock.now() - began, ANSWER_WITHIN_MS);
    const listed = clock.now();
    await assert.rejects(readLocalFiles(store), { code: 'storage-silent' });
    assert.equal(clock.now() - listed, ANSWER_WITHIN_MS);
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

test('a history written while the storage does not say what is listed is known by its saved state once it does', async t => {
  newStorage(t);
  const { gate, open } = shut();
  const base = setup();
  const following = [];
  const histories = createDatasetHistories({
    dispatcher: base.dispatcher, domains: base.domains, notifications: recorder(), header: takeHeader, loadSavedHistory: async () => {},
    openSavedState: async () => ({ opened: true, problem: null, code: null }), store: createHistoryStore(memoryDatabase()),
    locks: /** @type {any} */ ({ query: () => gate.then(() => noLocks.query()) }), chrome: { capture: () => null }, version: () => '0.9.9',
    // What keeps the results the history names: told which saved state names them, each time it is asked to look.
    computedRefs: /** @type {any} */ ({
      follow: (_history, { savedId }) => ({ sync: async () => { following.push(await savedId()); }, stop: () => {} }), keep: async () => {},
    }),
  });
  t.after(() => histories.destroy());
  const history = histories.open({ id: 'demo', name: 'Demo' });
  await history.showValues({ colors: { by: 'starting view', scale: new Float64Array(2) } });
  storageWaitOf(globalThis).startFrom(1);
  await histories.begin(history);
  await base.dispatcher.dispatch('highlight.cells', { label: 'T', cells: [1, 2] });
  await histories.flush();
  await until(() => following.length > 0, 'asked once the history is written');
  assert.deepEqual(following.filter(id => id !== null), [], 'not said while it was not read');
  open();
  await until(() => following.at(-1) !== null, 'told once the storage answers');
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
    // Listed meanwhile, there may be more: that is said.
    const { files, unread } = await listLibraryFiles(environment);
    assert.deepEqual([files.map(({ sha256 }) => sha256), unread], [[file.sha256], true]);
    assert.match((await listLibrary({}, {}, { environment })).own_files_unread, /storage gives no answer yet/);
  });
  answer();
  await aWhileLater(async () => {
    await until(async () => !(await listLibraryFiles(environment)).unread, 'the storage answering again');
    assert.equal('own_files_unread' in await listLibrary({}, {}, { environment }), false);
  });
  await aWhileLater(() => until(async () => (await keptLibraryFile(file.sha256, environment))?.stored === true, 'stored'));
});

test('a file of the library kept by an earlier visit, looked for while the storage is silent, is said to be here once it answers, and is given at once', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  const file = { ...LIBRARY_FILE, sha256: 'c'.repeat(64) };
  await keepLibraryFile(file, { what: 'Sets', environment: visitTo(disk).environment });
  const { environment, answer } = visitTo(disk, 'the open of IndexedDB');
  // As a form that shows the file does: it looks again whenever it hears of a change.
  const seen = [];
  const look = async () => { seen.push((await keptLibraryFile(file.sha256, environment))?.stored); };
  t.after(onLibraryFilesChange(look, environment));
  await onVirtualTime(async () => {
    await look();
    assert.deepEqual(seen, [undefined], 'no answer');
    assert.equal(await keptLibraryFile('d'.repeat(64), environment), undefined);
    // Its database has been silent for longer than an open is given: what a person presses is no more told that the file is gone.
    assert.equal(await keptLibraryFile(file.sha256, environment, { pressed: true }), undefined);
  });
  answer();
  // No time passes for whoever hears of it: a storage silent a moment ago is not waited for again.
  await until(() => seen.length > 1, 'told of the file that is here');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(seen, [undefined, true], 'told once, and never of one that is not here');

  await aWhileLater(async () => {
    await forgetLibraryFile(file.sha256, environment);
    assert.equal(await keptLibraryFile(file.sha256, environment), null, 'gone is gone');
  });
});

test('a session is not saved without a computed result that the storage did not say is kept, and names none that is not', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  assert.equal(await computed(visitTo(disk).environment, 'kept'), 'kept');
  const { environment, answer } = visitTo(disk, 'the private file system');
  const store = createComputedStore({ identity: DOWNLOAD, opening: 'tab-2:b', environment });
  t.after(() => store.close());
  // As `BaseAnnDataAdapter` forwards them to its reader.
  const source = computedSource(/** @type {any} */ ({ computedRecord: store.record, computedClaim: store.claim, computedAbort: store.abort }));
  const idOf = name => sha256Hex(new TextEncoder().encode(name));
  const [kept, never] = [await idOf('kept'), await idOf('never')];
  await onVirtualTime(async clock => {
    await store.record(kept);
    const began = clock.now();
    await assert.rejects(source.record(kept, resultCode('leiden')), { code: 'storage-silent' });
    assert.equal(clock.now() - began, ANSWER_WITHIN_MS, 'a save waits by itself');
  });
  answer();
  await aWhileLater(async () => {
    assert.equal((await source.record(kept, resultCode('leiden'))).id, kept);
    assert.equal(await source.record(never, resultCode('leiden')), null);
  });
});

test('a person\'s own library file is read of a storage that answers each question slowly, however many a run has asked before', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  const { environment } = visitTo(disk);
  const { indexedDB } = environment;
  const open = (name, genes) => openOwnLibraryFile(name, new TextEncoder().encode(`Mine\t\t${genes}\n`), { kind: 'gene-sets', environment });
  const { value } = await open('mine.gmt', 'CD3D\tCD3E');
  const ask = { kind: 'gene-sets', environment };
  await until(async () => (await describeLibraryFile(value, ask)).stored, 'stored');
  await onVirtualTime(async clock => {
    /** `question` asked of the storage while it takes a tenth of its budget to answer. */
    const slowly = async question => {
      const answer = indexedDB.silence('requests');
      const asked = question();
      asked.catch(() => {});
      await clock.sleep(ANSWER_WITHIN_MS / 10);
      answer();
      return asked;
    };
    // The page's other questions spend the budget the databases share: one is refused at once now, for work and nothing else.
    for (let asked = 0; asked < 12; asked++) await slowly(() => keptLibraryFile('d'.repeat(64), environment));
    assert.equal(await slowly(() => keptLibraryFile('d'.repeat(64), environment)), undefined, 'the budget is spent');
    assert.equal((await slowly(() => describeLibraryFile(value, ask))).stored, true, 'described');
    assert.equal((await slowly(() => getLibraryFile(value, ask))).name, 'mine.gmt', 'read');
    assert.equal((await slowly(() => ownLibraryFileContent(value.sha256, environment))).name, 'mine.gmt', 'carried by a session');
    assert.deepEqual(await slowly(() => open('more.gmt', 'CD8A\tCD8B')).then(({ notes }) => notes), [], 'one opened now is kept past the tab');
    const listed = await slowly(() => listLibraryFiles(environment, null, { pressed: true }));
    assert.deepEqual([listed.files.map(({ own }) => own).sort(), listed.unread], [['mine.gmt', 'more.gmt'], false], 'listed');
  });
});

test('a library file a person opened on this page is read whatever the storage does since, and is gone once they remove it', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  const { environment } = visitTo(disk);
  const { value } = await openOwnLibraryFile('mine.gmt', new TextEncoder().encode('Mine\t\tCD3D\tCD3E\n'), { kind: 'gene-sets', environment });
  const ask = { kind: 'gene-sets', environment, address: 'https://library.test/' };
  await until(async () => (await describeLibraryFile(value, ask)).stored, 'stored, and held by the page no more');
  const { fetch } = globalThis;
  t.after(() => { globalThis.fetch = fetch; });
  const library = readFileSync(new URL('./fixtures/library/library.json', import.meta.url));
  globalThis.fetch = async () => new Response(library);
  const answer = environment.indexedDB.silence('requests');
  await onVirtualTime(async () => {
    const said = await describeLibraryFile(value, ask);
    assert.deepEqual([said.kept, said.counts], [true, { sets: 1, genes: 2 }], 'described');
    assert.deepEqual(await libraryValueOf(value.sha256, ask), value, 'named by a recipe');
    assert.deepEqual((await getLibraryFile(value, ask)).data.sets.map(({ name }) => name), ['Mine'], 'read');
    assert.equal((await ownLibraryFileContent(value.sha256, environment)).name, 'mine.gmt', 'carried by a session');
  });
  answer();
  await aWhileLater(async () => {
    // What was read again is kept again: it is removed after that.
    await until(async () => (await describeLibraryFile(value, ask)).stored, 'stored again');
    await forgetLibraryFile(value.sha256, environment);
    await assert.rejects(getLibraryFile(value, ask), { code: 'library-file-missing' });
    await assert.rejects(describeLibraryFile(value, ask), { code: 'library-file-missing' });
  });
});

test('the file a recipe names is never said to be gone while the storage gives no answer', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  const own = { ...LIBRARY_FILE, sha256: await sha256Hex(LIBRARY_FILE.bytes), own: 'mine.gmt' };
  await keepLibraryFile(own, { what: 'mine.gmt', environment: visitTo(disk).environment });
  const { fetch } = globalThis;
  t.after(() => { globalThis.fetch = fetch; });
  // The library's own list, which has no such file.
  const library = readFileSync(new URL('./fixtures/library/library.json', import.meta.url));
  globalThis.fetch = async () => new Response(library);
  const { environment, answer } = visitTo(disk, 'the transactions of IndexedDB');
  const ask = { kind: 'gene-sets', environment, address: 'https://library.test/' };
  await onVirtualTime(() => assert.rejects(libraryValueOf(own.sha256, ask), { code: 'library-storage-silent' }));
  answer();
  await aWhileLater(async () => {
    assert.deepEqual(await libraryValueOf(own.sha256, ask), { file: 'mine.gmt', sha256: own.sha256 });
    await assert.rejects(libraryValueOf('d'.repeat(64), ask), { code: 'library-file-missing' });
  });
});

test('a session is not saved without a person\'s own file that the storage did not give', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  const own = { ...LIBRARY_FILE, sha256: await sha256Hex(LIBRARY_FILE.bytes), own: 'mine.gmt' };
  await keepLibraryFile(own, { what: 'mine.gmt', environment: visitTo(disk).environment });
  const { environment, answer } = visitTo(disk, 'the transactions of IndexedDB');
  await onVirtualTime(() => assert.rejects(ownLibraryFileContent(own.sha256, environment), { code: 'library-storage-silent' }));
  answer();
  await aWhileLater(() => until(async () => (await ownLibraryFileContent(own.sha256, environment).catch(() => null))?.name === 'mine.gmt', 'the file once the storage answers'));
});

/**
 * The catalog of what is kept in this browser (`data/kept/catalog.js`), the
 * room made among it and the work that keeps catalog and storage true to
 * each other (`data/kept/room.js`), over an IndexedDB and in memory:
 *
 * - the catalog over IndexedDB and its in-memory twin answer the same;
 * - a record is found by its file, by its address and by its path;
 * - a tab that dies at any step of making or removing a kept thing leaves
 *   what the next sweep settles, and never a record without its bytes;
 * - holders refer to results, and what the last holder lets go is told;
 * - room is made in one order for every kind, never from what a tab holds,
 *   and an estimate alone costs only copies that spare later work;
 * - what a person made is written before all that can be worked out again,
 *   what a tab uses of it too, and nothing a person made goes for it.
 *
 * Without it a closed tab's files stay for ever, a removal half made is
 * listed as kept, or room is made from the wrong thing.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { createKeptCatalog, keptCatalog, onKeptChange } from '../assets/js/data/kept/catalog.js';
import { codeCacheBytes } from '../assets/js/data/kept/code-cache.js';
import { holdLock, holdShared, holdTab, onAskedFor, tabLock } from '../assets/js/data/kept/locks.js';
import {
  OPTIONAL_COPY_RANK, collectKept, forgetKept, forgetLeft, goesOnceFree, largestKept, leavingPaths, makeRoom, makeRoomByEstimate, reconcileNames, registerKeptPlace,
  removeKept, removeOnceFree, removeUnreferred, roomToMake, sweepPending, writeMade,
} from '../assets/js/data/kept/room.js';
import { memoryDatabase } from '../assets/js/utils/memory-database.js';
import { opfsOnDisk } from './helpers/opfs-on-disk.mjs';

/** A place of this test's own in the storage: a file `whole` in a directory makes it adoptable. */
const PLACE = 'test-kept';
const CURRENT = 'this-code';
const pathOf = name => `${PLACE}/${name}`;
const recordOf = (name, more = {}) => ({
  kind: 'converted', id: name, path: pathOf(name), key: `key-${name}`, fileKey: 'file-1', address: 'address-1', persist: true,
  codeFingerprint: CURRENT, bytes: 100, saves: null, used: 1, createdAt: 1, cost: { ms: 1000 }, rank: 1, item: `converted:${name}`, file: 'file-1', about: null,
  ...more,
});
registerKeptPlace(PLACE, {
  async paths(environment) {
    const list = () => (existsSync(path.join(environment.root, PLACE)) ? readdirSync(path.join(environment.root, PLACE)).map(pathOf) : []);
    return environment.listing === undefined ? list() : environment.listing(list);
  },
  stale: record => record.codeFingerprint !== CURRENT,
  adopt: async (environment, at) => (existsSync(path.join(environment.root, at, 'whole')) ? recordOf(at.slice(PLACE.length + 1), { cost: { ms: null }, ...(at.includes('spares') ? { rank: 0, gives: true } : {}) }) : null),
});

/** A storage with this test's place, and what puts and tells of a directory in it. */
function storage(t) {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const environment = Object.assign(disk.environment, { root: disk.root });
  const put = (name, { whole = true } = {}) => {
    mkdirSync(path.join(disk.root, PLACE, name), { recursive: true });
    writeFileSync(path.join(disk.root, PLACE, name, 'bytes'), new Uint8Array(100));
    if (whole) writeFileSync(path.join(disk.root, PLACE, name, 'whole'), '');
  };
  const there = name => existsSync(path.join(disk.root, PLACE, name));
  return { disk, environment, catalog: keptCatalog(environment), put, there };
}

test('the catalog over IndexedDB and the one in memory answer the same', async t => {
  const { catalog: lasting } = storage(t);
  const memory = createKeptCatalog(memoryDatabase(['kept', 'paths', 'pending', 'entries', 'scopes', 'refs', 'meta']));
  assert.equal(await lasting.lasts(), true);
  assert.equal(await memory.lasts(), false, 'a catalog in memory says nothing it records lasts');
  assert.equal(await keptCatalog({}).lasts(), false, 'a realm without IndexedDB keeps its catalog in memory');
  const walk = async catalog => {
    const said = [];
    const a = recordOf('a');
    const b = recordOf('b', { fileKey: 'file-2', kind: 'parts', rank: 0 });
    const local = recordOf('c', { address: null, fileKey: 'file-3' });
    await catalog.begin({ path: a.path });
    said.push(await catalog.pending().then(all => all.map(({ path: at, op, lock }) => ({ path: at, op, lock }))));
    await catalog.complete(a);
    await catalog.complete(b, { entries: { keys: 1 }, scope: { digest: 's1', n: 2 } });
    await catalog.complete(local);
    said.push(await catalog.pending());
    said.push((await catalog.ofFile({ address: 'address-1', fileKey: 'file-1' })).map(record => record.id));
    said.push((await catalog.atAddress('address-1')).map(record => record.id));
    said.push((await catalog.ofFile({ address: null, fileKey: 'file-3' })).map(record => record.id));
    said.push(await catalog.hasAddress('address-1'), await catalog.hasAddress('address-2'));
    said.push((await catalog.byPath(b.path)).kind, await catalog.byPath(pathOf('none')));
    said.push(await catalog.entries('file-2', 'b'), await catalog.scope('file-2', 's1'));
    await catalog.touch([a.path, pathOf('none')], 77);
    said.push(await catalog.update(b.path, record => ({ ...record, bytes: 250 })), await catalog.update(pathOf('none'), record => record));
    said.push((await catalog.list()).map(record => [record.id, record.used, record.bytes]));
    said.push((await catalog.remove([b.path, pathOf('unknown')])).map(record => record.id));
    said.push(await catalog.entries('file-2', 'b'));
    said.push((await catalog.pending()).map(({ path: at, op }) => [at, op]));
    said.push([...await catalog.knownPaths()].sort());
    await catalog.settled([b.path, pathOf('unknown')]);
    said.push(await catalog.pending());
    await catalog.setMeta('reconciledAt', 5);
    said.push(await catalog.meta('reconciledAt'), await catalog.meta('none'));
    return said;
  };
  assert.deepEqual(await walk(lasting), await walk(memory));
});

test('a record kept for its tab keeps an intent under the lock its tab holds', async t => {
  const { catalog } = storage(t);
  await catalog.complete(recordOf('tab-only', { persist: false, tab: 't1' }));
  assert.deepEqual((await catalog.pending()).map(({ path: at, op, lock }) => ({ path: at, op, lock })), [{ path: pathOf('tab-only'), op: 'tab', lock: pathOf('tab-only') }]);
  await assert.rejects(catalog.complete({ ...recordOf('bad'), rank: 3 }), TypeError, 'a record that does not say what it is is refused');
});

test('a tab that dies while it makes a kept thing leaves an intent the next sweep settles', async t => {
  const { environment, catalog, put, there } = storage(t);
  // Dead before its first byte: an intent and nothing else.
  await catalog.begin({ path: pathOf('no-bytes') });
  // Dead with bytes that are not whole.
  await catalog.begin({ path: pathOf('half') });
  put('half', { whole: false });
  // Dead after its last byte, before its record.
  await catalog.begin({ path: pathOf('whole') });
  put('whole');
  // Its writer lives: it holds its lock.
  await catalog.begin({ path: pathOf('writing') });
  put('writing', { whole: false });
  const release = await holdShared(environment.navigator.locks, pathOf('writing'));
  assert.equal(await sweepPending(environment), 3);
  assert.deepEqual([there('half'), there('whole'), there('writing')], [false, true, true]);
  assert.deepEqual((await catalog.list()).map(record => record.id), ['whole'], 'the whole one is adopted');
  assert.deepEqual((await catalog.pending()).map(intent => intent.path), [pathOf('writing')]);
  release();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(await sweepPending(environment), 1);
  assert.equal(there('writing'), false);
  assert.deepEqual(await catalog.pending(), []);
});

test('a tab that dies while it removes a kept thing leaves no record, and its bytes go with the next sweep', async t => {
  const { environment, catalog, put, there } = storage(t);
  put('gone');
  await catalog.complete(recordOf('gone'));
  // The record goes first, in one transaction with the intent; then the tab dies.
  await catalog.remove([pathOf('gone')]);
  assert.deepEqual(await catalog.list(), [], 'never a record of bytes half removed');
  assert.equal(there('gone'), true);
  assert.equal(await sweepPending(environment), 1);
  assert.equal(there('gone'), false);
  assert.deepEqual(await catalog.pending(), []);
});

test('a kept thing a tab uses is not removed; forgotten, its record goes at once and its bytes when the tab lets go', async t => {
  const { environment, catalog, put, there } = storage(t);
  put('used');
  await catalog.complete(recordOf('used'));
  const release = await holdShared(environment.navigator.locks, pathOf('used'));
  assert.equal(await removeKept(environment, pathOf('used')), false);
  assert.equal((await catalog.list()).length, 1);
  await forgetKept(environment, pathOf('used'));
  assert.deepEqual(await catalog.list(), [], 'no opening finds it again');
  assert.equal(there('used'), true, 'the tab that uses it keeps reading it');
  assert.equal(await sweepPending(environment), 0);
  release();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(await sweepPending(environment), 1);
  assert.equal(there('used'), false);
});

test('a thing removed while a tab uses it is kept as it is until that tab lets it go, however it ended, and no opening of the next start finds it', async t => {
  const { environment, catalog, put, there } = storage(t);
  for (const name of ['used', 'closed', 'free']) {
    put(name);
    await catalog.complete(recordOf(name));
  }
  const { locks } = environment.navigator;
  const release = await holdShared(locks, pathOf('used'));
  const releaseClosed = await holdShared(locks, pathOf('closed'));
  assert.equal(await removeOnceFree(environment, pathOf('free')), true);
  assert.equal(await removeOnceFree(environment, pathOf('used')), false);
  assert.equal(await removeOnceFree(environment, pathOf('closed')), false);
  assert.equal(there('free'), false);
  assert.deepEqual((await catalog.list()).map(record => record.id).sort(), ['closed', 'used'], 'the tab that uses it finds it as before');
  await releaseClosed();
  // The next start of the app: what no tab uses is no longer there to open, before anything idles.
  await forgetLeft(environment);
  assert.deepEqual((await catalog.list()).map(record => record.id), ['used']);
  assert.deepEqual(await leavingPaths(environment, PLACE), new Set([pathOf('used')]), 'and is gone where the place is listed');
  assert.equal(there('closed'), false);
  assert.deepEqual(await leavingPaths(environment, 'another-place'), new Set());
  assert.equal(there('used'), true);
  await release();
  assert.deepEqual(await leavingPaths(environment, PLACE), new Set());
  assert.equal(there('used'), false);
  assert.deepEqual(await catalog.pending(), []);
});

test('a thing removed while it is still written is whole for the tab that writes it, and goes with that tab', async t => {
  const { environment, catalog, put, there } = storage(t);
  const { locks } = environment.navigator;
  for (const name of ['made', 'cut-short']) await catalog.begin({ path: pathOf(name) });
  const release = await holdShared(locks, pathOf('made'));
  const releaseCut = await holdShared(locks, pathOf('cut-short'));
  for (const name of ['made', 'cut-short']) await goesOnceFree(environment, pathOf(name));
  for (const name of ['made', 'cut-short']) put(name);
  await catalog.complete(recordOf('made'));
  assert.deepEqual((await catalog.list()).map(record => record.id), ['made'], 'its tab finds it');
  assert.deepEqual(await leavingPaths(environment, PLACE), new Set([pathOf('made'), pathOf('cut-short')]));
  // One tab closes, the other ends in the middle, its bytes whole: neither is taken back.
  await releaseCut();
  assert.deepEqual(await leavingPaths(environment, PLACE), new Set([pathOf('made')]));
  assert.equal(there('cut-short'), false);
  await release();
  await forgetLeft(environment);
  assert.deepEqual(await catalog.list(), []);
  await sweepPending(environment);
  assert.equal(there('made'), false);
  assert.deepEqual(await catalog.pending(), []);
});

test('what the catalog does not know is adopted when whole, else removed; a record whose bytes are gone goes; what is recorded meanwhile stays', async t => {
  const { environment, catalog, put, there } = storage(t);
  put('unknown-whole');
  put('unknown-half', { whole: false });
  await catalog.complete(recordOf('no-bytes'));
  await reconcileNames(environment, { now: 42 });
  assert.deepEqual([there('unknown-whole'), there('unknown-half')], [true, false]);
  assert.deepEqual((await catalog.list()).map(record => record.id), ['unknown-whole']);
  assert.equal(await catalog.meta('reconciledAt'), 42);
  // Asked to adopt nothing (Remove all): what is not recorded goes.
  put('another');
  await reconcileNames(environment, { adopt: false });
  assert.equal(there('another'), false);
  // Written and let go while the names are compared: before the storage lists it, and after (its write had begun).
  const record = async name => {
    put(name, { whole: false });
    await catalog.complete(recordOf(name));
  };
  await catalog.begin({ path: pathOf('listed-without') });
  environment.listing = async list => {
    await record('listed-with');
    const names = list();
    await record('listed-without');
    return names;
  };
  await reconcileNames(environment);
  assert.deepEqual(['listed-with', 'listed-without'].map(there), [true, true]);
  assert.deepEqual((await catalog.list()).map(({ id }) => id).sort(), ['listed-with', 'listed-without', 'unknown-whole']);
});

test('holders refer to results; what the last one lets go is told, and removed', async t => {
  const { environment, catalog, put, there } = storage(t);
  for (const id of ['r1', 'r2', 'r3']) {
    put(id);
    await catalog.complete(recordOf(id, { kind: 'computed', byReference: true, rank: id === 'r3' ? 1 : 0 }));
  }
  const tab = { id: 'tab:1', kind: 'tab', fileKey: 'file-1', address: 'address-1', lock: tabLock('1') };
  const history = { id: 'history:9', kind: 'history', fileKey: 'file-1', address: 'address-1' };
  const none = { fileKey: 'file-1', address: 'address-1', ids: [] };
  // The tab lives: it holds its lock.
  await holdTab('1', environment);
  assert.deepEqual(await catalog.setRefs(tab, ['r1', 'r2', 'r3']), none);
  assert.deepEqual(await catalog.setRefs(history, ['r2']), none);
  const refs = async () => (await catalog.holders()).map(holder => [holder.id, holder.fileKey, [...holder.ids].sort()]).sort();
  assert.deepEqual(await refs(), [['history:9', 'file-1', ['r2']], ['tab:1', 'file-1', ['r1', 'r2', 'r3']]]);
  // The tab lets r1 go: nobody else refers to it.
  const letGo = await catalog.setRefs(tab, ['r2', 'r3']);
  assert.deepEqual(letGo, { ...none, ids: ['r1'] });
  await removeUnreferred(environment, letGo);
  assert.deepEqual([there('r1'), there('r2'), there('r3')], [false, true, true]);
  // While the tab lives, the idle collection of any page leaves what it refers to.
  await collectKept(environment, { now: 0 });
  assert.deepEqual([(await catalog.holders()).length, there('r2'), there('r3')], [2, true, true]);
  // The tab closes without a word: its lock is free, and the idle collection drops it and what only it referred to.
  environment.navigator.locks.held.delete(tabLock('1'));
  await collectKept(environment, { now: 0 });
  assert.deepEqual((await catalog.holders()).map(holder => holder.id), ['history:9']);
  assert.deepEqual([there('r2'), there('r3')], [true, false]);
  // A holder that opens another dataset lets go of what it referred to of the first.
  assert.deepEqual(await catalog.setRefs({ ...history, fileKey: 'file-2', address: null }, ['x']), { ...none, ids: ['r2'] });
  assert.deepEqual(await catalog.dropHolder('history:9'), { fileKey: 'file-2', address: null, ids: ['x'] });
  assert.equal(await catalog.dropHolder('history:9'), null);
});

test('room is made in one order for every kind, never from what a tab holds', async t => {
  const { environment, catalog, put, there } = storage(t);
  const kept = [
    recordOf('store', { rank: 1, cost: { ms: 60_000 }, used: 5 }),
    recordOf('download', { kind: 'download', rank: 1, cost: { ms: null }, used: 1 }),
    recordOf('parts-dear', { kind: 'parts', rank: 0, cost: { ms: 9000 }, used: 1 }),
    // About as dear to make again as the old index (the same order of magnitude): the one opened longer ago goes first.
    recordOf('parts-cheap', { kind: 'parts', rank: 0, cost: { ms: 12 }, used: 9 }),
    recordOf('index-old', { kind: 'gene-index', rank: 0, cost: { ms: 30 }, used: 2 }),
    recordOf('index-held', { kind: 'gene-index', rank: 0, cost: { ms: 1 }, used: 0 }),
    recordOf('other-code', { rank: 1, codeFingerprint: 'older', used: 99 }),
    recordOf('unreferred', { kind: 'computed', byReference: true, rank: 1, used: 99 }),
    // What cannot be made again: it stays while a saved state names it, and goes like any other when none does.
    recordOf('own-named', { kind: 'library', unlessReferred: true, rank: 1, cost: { ms: null }, used: 0 }),
    recordOf('own-unnamed', { kind: 'library', unlessReferred: true, rank: 1, cost: { ms: null }, used: 2 }),
    recordOf('tab-only', { persist: false, tab: 't', rank: 0 }),
  ];
  for (const record of kept) {
    put(record.id);
    await catalog.complete(record);
  }
  await catalog.setRefs({ id: 'history:1', kind: 'history', fileKey: 'file-1', address: 'address-1' }, ['own-named']);
  const releases = [await holdShared(environment.navigator.locks, pathOf('index-held')), await holdShared(environment.navigator.locks, pathOf('tab-only'))];
  // Cellucid's own files, two builds of them, beside a cache of something else.
  const fileOf = (path, text) => ({ url: `https://site.test${path}`, text });
  const files = new Map([
    ['cellucid-code-a', [fileOf('/a.js?v=1', '12345'), fileOf('/?v=1', '678')]],
    ['cellucid-code-b', [fileOf('/b.js?v=1', '9'), fileOf('/?v=1', '0')]],
    ['other', [fileOf('/x', 'x')]],
  ]);
  const deletedFiles = [];
  const noRoom = () => new DOMException('', 'NS_ERROR_FILE_NO_DEVICE_SPACE');
  environment.caches = {
    keys: async () => [...files.keys()],
    // An open cache keeps its files when it is deleted, as a browser's does.
    open: async name => {
      const held = files.get(name);
      return {
        matchAll: async () => held.map(({ text }) => new Response(text)),
        keys: async () => [...held],
        delete: async file => {
          deletedFiles.push(`${name.at(-1)}${new URL(file.url).pathname}`);
          if (name === 'cellucid-code-b' && deletedFiles.filter(at => at.startsWith('b')).length === 1) throw noRoom();
          return held.splice(held.indexOf(file), 1).length === 1;
        },
      };
    },
    // Firefox with no room left at all: a cache goes only once files of it went, and the first of them may not.
    delete: async name => {
      if (name === 'cellucid-code-b' && files.get(name).length > 1) throw noRoom();
      return files.delete(name);
    },
  };
  const openInAPage = await environment.caches.open('cellucid-code-a');
  assert.equal(await codeCacheBytes(environment), 10);
  assert.match(await readFile(new URL('../service-worker.js', import.meta.url), 'utf8'), /^const CACHE_PREFIX = 'cellucid-code-';$/m, 'the caches the service worker makes');
  const left = () => [...kept.map(record => record.id).filter(there), ...files.has('cellucid-code-a') || files.has('cellucid-code-b') ? ['own-files'] : []];
  const order = [];
  for (;;) {
    const before = left();
    if (await makeRoom(environment, 1) === 0) break;
    const now = left();
    order.push(...before.filter(id => !now.includes(id)));
  }
  assert.deepEqual([...files.keys()], ['other']);
  assert.deepEqual(await openInAPage.keys(), [], 'a cache a page still has open gives its room too');
  assert.deepEqual(deletedFiles, ['a/', 'a/a.js', 'b/', 'b/b.js', 'b/'], 'the start page before the files it needs, and what was refused once there is room');
  assert.deepEqual(order, ['other-code', 'unreferred', 'own-files', 'index-old', 'parts-cheap', 'parts-dear', 'store', 'download', 'own-unnamed'],
    'what other code wrote, what nothing refers to, Cellucid\'s own files, copies that spare later work (the cheapest to make again per byte by order of magnitude, the least recently used among those), then the rest (a cost not known last)');
  assert.deepEqual(left(), ['index-held', 'own-named', 'tab-only'], 'what a tab holds stays, and what cannot be made again and is named');
  for (const release of releases) release();
});

test('a storage too full for the note of a removal still gives up what is kept', async t => {
  const { environment, catalog, put, there } = storage(t);
  put('index');
  await catalog.complete(recordOf('index', { kind: 'gene-index', rank: 0 }));
  environment.indexedDB.refusePuts(() => (there('index') ? new DOMException('Not enough space.', 'QuotaExceededError') : null));
  assert.equal(await makeRoom(environment, 1), 100);
  assert.deepEqual([there('index'), await catalog.list(), await catalog.pending()], [false, [], []]);
});

/** What another tab holds: `gives`, let go when it is asked for; else it answers nothing (it cannot go on without it, or sleeps). */
async function heldElsewhere(environment, name, { gives = true, options = { mode: 'shared' } } = {}) {
  const release = await holdLock(environment.navigator.locks, pathOf(name), options);
  if (gives) onAskedFor(environment, pathOf(name), () => void release());
  return release;
}

test('what a person made is written before all that can be worked out again, one thing after another; what a person made stays', async t => {
  const { disk, environment, catalog, put, there } = storage(t);
  const spares = { kind: 'gene-index', rank: 0, gives: true, item: 'gene-index:a' };
  const things = {
    'copy': spares,
    'part-1': { ...spares, createdAt: 10 },
    // More than went before it: enough for one refusal, so the order of the two shows.
    'part-2': { ...spares, createdAt: 20, bytes: 1000 },
    'converted': {},
    'converted-in-use': { fileKey: 'file-9', file: 'file-9', item: 'converted:b', bytes: 5000, about: { name: 'atlas.rds' } },
    'result-named': { byReference: true, kind: 'computed', id: 'named' },
    'own-file': { unlessReferred: true, kind: 'library' },
  };
  for (const [name, more] of Object.entries(things)) {
    put(name);
    await catalog.complete(recordOf(name, more));
  }
  await catalog.setRefs({ id: 'history:s1', kind: 'history', fileKey: 'file-1', address: 'address-1' }, ['named']);
  const worker = disk.as('worker', 'worker');
  for (const name of ['part-1', 'part-2']) await heldElsewhere(worker, name);
  await heldElsewhere(environment, 'part-2');
  await heldElsewhere(worker, 'converted-in-use', { gives: false });
  // A copy being written, and a gene index on disk that did not fit in memory: known by their intents.
  for (const [name, op] of [['being-written', 'write'], ['spill', 'tab']]) {
    put(name);
    await catalog.begin({ path: pathOf(name), op, gives: true });
    await heldElsewhere(worker, name, { options: {} });
  }

  const everything = [...Object.keys(things), 'being-written', 'spill'];
  const went = [];
  const refusedWhile = keeps => writeMade(async () => {
    went.push(...everything.filter(name => !there(name) && !went.includes(name)));
    if (keeps()) throw new DOMException('Not enough space.', 'QuotaExceededError');
    return 'written';
  }, environment);
  assert.equal(await refusedWhile(() => there('part-1')), 'written');
  assert.deepEqual(went, ['copy', 'being-written', 'part-2', 'part-1'], 'what no tab uses, then what a tab gives, the last written first; then it fits, and nothing more goes');
  await assert.rejects(refusedWhile(() => true), { name: 'QuotaExceededError' }, 'refused only once nothing is left to go');
  assert.deepEqual(went, ['copy', 'being-written', 'part-2', 'part-1', 'converted', 'spill']);
  assert.deepEqual(everything.filter(there), ['converted-in-use', 'result-named', 'own-file']);
  assert.deepEqual(await largestKept(environment), { name: 'atlas.rds', bytes: 5000 }, 'and what to remove by hand is known');
  assert.deepEqual(await catalog.pending(), []);
  await assert.rejects(writeMade(async () => { throw new TypeError('not for room'); }, environment), TypeError);
});

test('a refused write that takes room itself is written all the same: each refusal asks for as much as went so far, of one kind at a time', async t => {
  const { disk, environment, catalog, put, there } = storage(t);
  const names = kind => Array.from({ length: 16 }, (_, i) => `${kind}-${String(i).padStart(2, '0')}`);
  const [unused, used] = [names('unused'), names('used')];
  for (const name of [...unused, ...used, 'converted']) {
    put(name);
    await catalog.complete(recordOf(name, name === 'converted' ? {} : { rank: 0, gives: true }));
  }
  for (const name of used) await heldElsewhere(disk.as('worker', 'worker'), name);
  const left = () => [unused, used, ['converted']].map(kind => kind.filter(there).length);
  // Full, and what a refused write wrote stays (Chromium, until it tidies up): more than any one thing frees.
  const write = async () => {
    const free = (33 - left().reduce((sum, count) => sum + count)) * 100 - written;
    if (free >= 300) return left();
    written += 110;
    throw new DOMException('Not enough space.', 'QuotaExceededError');
  };
  let written = 0;
  assert.deepEqual(await writeMade(write, environment), [8, 16, 1]);
  written = 1700;
  assert.deepEqual(await writeMade(write, environment), [0, 0, 1], 'then what a tab uses, before what is dearer');
});

test('a browser too full to open its databases gives by what is in the storage itself, until they open', async t => {
  const { disk, environment, catalog, put, there } = storage(t);
  await catalog.complete(recordOf('spares-used', { rank: 0, gives: true }));
  await catalog.setRefs({ id: 'history:s1', kind: 'history', fileKey: 'file-1', address: 'address-1' }, ['converted']);
  for (const name of ['spares', 'spares-used', 'converted']) put(name);
  await heldElsewhere(disk.as('worker', 'worker'), 'spares-used');
  environment.indexedDB.refuseOpens(() => (there('spares-used') ? new DOMException('Not enough space to open.', 'QuotaExceededError') : null));
  for (const { name } of await environment.indexedDB.databases()) environment.indexedDB.closeAbnormally(name);

  assert.equal(await catalog.lasts(), false);
  assert.deepEqual((await writeMade(() => catalog.holders(), environment)).map(({ id }) => id), ['history:s1'], 'read once it opens');
  assert.deepEqual(['spares', 'spares-used', 'converted'].map(there), [false, false, true]);
  assert.equal(await catalog.lasts(), true, 'a refusal for room is not the last word');
  await reconcileNames(environment);
  assert.deepEqual((await catalog.list()).map(({ id }) => id), ['converted'], 'what went without a word to the catalog is forgotten');
});

test('a browser that takes no write, not even the note of a removal: each thing goes once, the write is refused, and nothing gone is named as what takes room', async t => {
  const { disk, environment, catalog, put, there } = storage(t);
  for (const name of ['copy', 'used', 'converted-in-use']) {
    put(name);
    await catalog.complete(recordOf(name, name === 'converted-in-use' ? { file: 'file-2', about: { name: 'small.rds' }, bytes: 10 } : { rank: 0, gives: true, about: { name: 'large.h5ad' } }));
  }
  await heldElsewhere(disk.as('worker', 'worker'), 'used');
  await heldElsewhere(disk.as('worker', 'worker'), 'converted-in-use', { gives: false });
  let full = true;
  environment.indexedDB.refusePuts(() => (full ? new DOMException('Not enough space.', 'QuotaExceededError') : null));
  let tries = 0;
  const write = async () => {
    tries++;
    await catalog.setMeta('made', 1);
  };
  await assert.rejects(writeMade(write, environment), { name: 'QuotaExceededError' });
  assert.deepEqual([tries, ['copy', 'used', 'converted-in-use'].map(there)], [3, [false, false, true]]);
  assert.deepEqual(await largestKept(environment), { name: 'small.rds', bytes: 10 });
  full = false;
  await writeMade(write, environment);
  assert.equal(await catalog.meta('made'), 1);
});

test('a tab that answers nothing is asked once and waited for no longer than the storage; the next is asked, and gives', async t => {
  const { disk, environment, catalog, put, there } = storage(t);
  const asleep = disk.as('worker', 'asleep');
  for (const [name, createdAt] of [['asleep-1', 40], ['asleep-2', 30], ['answers', 20]]) {
    put(name);
    await catalog.complete(recordOf(name, { rank: 0, gives: true, createdAt }));
  }
  for (const name of ['asleep-1', 'asleep-2']) await heldElsewhere(asleep, name, { gives: false });
  await heldElsewhere(disk.as('worker', 'awake'), 'answers');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let waits = 0;
  let done = false;
  const written = writeMade(async () => {
    if (there('answers')) throw new DOMException('Not enough space.', 'QuotaExceededError');
  }, environment).finally(() => { done = true; });
  while (!done) {
    await new Promise(resolve => setImmediate(resolve));
    const { pending } = await environment.navigator.locks.query();
    if (pending.some(({ name }) => name.startsWith(pathOf('asleep')))) {
      waits++;
      t.mock.timers.tick(5000);
      t.mock.timers.tick(0);
      while ((await environment.navigator.locks.query()).pending.length > 0) await new Promise(resolve => setImmediate(resolve));
    }
  }
  await written;
  assert.equal(waits, 1);
  assert.deepEqual(['asleep-1', 'asleep-2', 'answers'].map(there), [true, true, false]);
});

test('an estimate alone costs only copies that spare later work; an optional copy makes room only from its like', async t => {
  const { environment, catalog, put, there } = storage(t);
  for (const record of [recordOf('store', { rank: 1 }), recordOf('parts', { kind: 'parts', rank: 0 }), recordOf('index', { kind: 'gene-index', rank: 0, used: 0 })]) {
    put(record.id);
    await catalog.complete(record);
  }
  assert.equal(await roomToMake(environment, 1000), 200, 'a plan made from an estimate counts the cheap copies only, and removes nothing');
  assert.deepEqual([there('store'), there('parts'), there('index')], [true, true, true]);
  assert.equal(await makeRoomByEstimate(environment, 1000), 200);
  assert.deepEqual([there('store'), there('parts'), there('index')], [true, false, false]);
  assert.equal(await makeRoom(environment, 1000, { upTo: OPTIONAL_COPY_RANK }), 0);
  assert.equal(await makeRoom(environment, 1000), 100, 'a refused write makes room from anything nobody holds');
  assert.equal(await makeRoom(environment, 0), 0);
  assert.equal(await makeRoom({ navigator: {} }, 1000), 0);
});

test('whoever shows what is kept hears a change once, however many records changed with it', async t => {
  const { environment, catalog } = storage(t);
  let heard = 0;
  const stop = onKeptChange(() => { heard++; }, environment);
  await catalog.complete(recordOf('a'));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(heard, 1);
  await Promise.all([catalog.remove([pathOf('a')]), catalog.settled([pathOf('a')])]);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.ok(heard >= 2 && heard <= 3);
  await catalog.touch([pathOf('a')]);
  const before = heard;
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(heard, before, 'a thing opened again changes nothing a list shows');
  stop();
  await catalog.complete(recordOf('b'));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(heard, before);
});

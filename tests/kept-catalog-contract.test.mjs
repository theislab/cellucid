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
 *   and an estimate alone costs only copies that spare later work.
 *
 * Without it a closed tab's files stay for ever, a removal half made is
 * listed as kept, or room is made from the wrong thing.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { createKeptCatalog, keptCatalog, onKeptChange } from '../assets/js/data/kept/catalog.js';
import { holdShared, holdTab, tabLock } from '../assets/js/data/kept/locks.js';
import {
  OPTIONAL_COPY_RANK, collectKept, forgetKept, makeRoom, makeRoomByEstimate, reconcileNames, registerKeptPlace, removeKept,
  removeUnreferred, roomToMake, sweepPending,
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
    return existsSync(path.join(environment.root, PLACE)) ? readdirSync(path.join(environment.root, PLACE)).map(pathOf) : [];
  },
  stale: record => record.codeFingerprint !== CURRENT,
  adopt: async (environment, at) => (existsSync(path.join(environment.root, at, 'whole')) ? recordOf(at.slice(PLACE.length + 1), { cost: { ms: null } }) : null),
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

test('what the catalog does not know is adopted when whole, else removed; a record whose bytes are gone goes', async t => {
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
    recordOf('tab-only', { persist: false, tab: 't', rank: 0 }),
  ];
  for (const record of kept) {
    put(record.id);
    await catalog.complete(record);
  }
  const releases = [await holdShared(environment.navigator.locks, pathOf('index-held')), await holdShared(environment.navigator.locks, pathOf('tab-only'))];
  const left = () => kept.map(record => record.id).filter(there);
  const order = [];
  for (;;) {
    const before = left();
    if (await makeRoom(environment, 1) === 0) break;
    order.push(...before.filter(id => !there(id)));
  }
  assert.deepEqual(order, ['other-code', 'unreferred', 'index-old', 'parts-cheap', 'parts-dear', 'store', 'download'],
    'what other code wrote, what nothing refers to, copies that spare later work (the cheapest to make again per byte by order of magnitude, the least recently used among those), then the rest (a cost not known last)');
  assert.deepEqual(left(), ['index-held', 'tab-only'], 'what a tab holds stays');
  for (const release of releases) release();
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

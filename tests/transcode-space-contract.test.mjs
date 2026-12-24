/**
 * Where a single-stream file's store lives (`data/anndata/transcode/space.js`,
 * `session.js`), with the origin-private file system and Web Locks a worker
 * has (on disk here, `helpers/opfs-on-disk.mjs`):
 *
 * - one pass writes one directory, told `writing` then `complete`, and its
 *   store reads exactly as the same file's store kept in memory;
 * - only what the store refers to is kept (a payload kept while the file
 *   streamed and not used is deleted), and the manifest is written last;
 * - the same file opened again finds the complete directory and reads none
 *   of the file; a directory filed anew under another identity of the file
 *   (`refileKept`: a folder a save wrote into) is found under that one, and
 *   no longer under the one before;
 * - what each kept directory's record says it takes is every file the
 *   directory holds: its blobs, their page checksums, a journal's records
 *   and data, and its manifest;
 * - a refused file, a stopped pass and a full browser storage leave no
 *   directory behind; what a closed tab left (an intent in the catalog of
 *   kept data whose lock nobody holds) is removed when the page idles, and
 *   a directory the catalog does not know is adopted when it is whole,
 *   else removed;
 * - a file is held until its opening is answered (`openSyncAccess`);
 * - a pass whose storage gives no answer to the opening of any one of its
 *   files is made again in memory, in time, asking the person nothing twice.
 */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import v8 from 'node:v8';
import vm from 'node:vm';

import { TRANSCODERS } from '../assets/js/data/anndata/transcode/index.js';
import { transcodeOnce } from '../assets/js/data/anndata/transcode/session.js';
import {
  TRANSCODED_DIRECTORY, findKeptStore, findKeptStores, holdTranscodedStore, keepDownload, listKeptStores, openKeptJournal, openTranscodeSpace,
  refileKept,
} from '../assets/js/data/anndata/transcode/space.js';
import { openIndexFiles } from '../assets/js/data/column-store-placement.js';
import { keptCatalog } from '../assets/js/data/kept/catalog.js';
import { collectKept, reconcileNames, sweepPending } from '../assets/js/data/kept/room.js';
import { createByteReader } from '../assets/js/formats/io/byte-reader.js';
import { blobByteSource, bytesByteSource } from '../assets/js/formats/io/byte-source.js';
import { openZipArchive } from '../assets/js/formats/zip/index.js';
import { ANSWER_WITHIN_MS } from '../assets/js/utils/indexed-db-open.js';
import { opfsOnDisk } from './helpers/opfs-on-disk.mjs';
import { until } from './helpers/until.mjs';
import { onTimers } from './helpers/virtual-time.mjs';

const archive = await openZipArchive(createByteReader(bytesByteSource(new Uint8Array(readFileSync(new URL('./fixtures/rds/corpus.zip', import.meta.url))), { name: 'corpus.zip' })));
const fileOf = async name => new File([(await archive.entry(`rds/${name}`).read()).slice()], name, { lastModified: 1 });

function counted() {
  const reads = { bytes: 0 };
  const byteReaderOf = file => {
    const reader = createByteReader(blobByteSource(file));
    return {
      ...reader,
      read: (offset, length, options) => {
        reads.bytes += length;
        return reader.read(offset, length, options);
      },
    };
  };
  return { reads, byteReaderOf };
}

async function allKeys(store) {
  const out = new Map();
  for (const key of store.list().sort()) out.set(key, await store.get(key));
  return out;
}

const directories = root => {
  try {
    return readdirSync(path.join(root, TRANSCODED_DIRECTORY));
  } catch {
    return [];
  }
};

test('one pass writes one kept directory whose store reads as the store kept in memory', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const file = await fileOf('seurat5_gzip.rds');
  const events = [];
  const { byteReaderOf } = counted();
  const kept = await TRANSCODERS.rds.transcode({ file }, { byteReaderOf, environment: disk.environment, onStore: event => events.push(event) });
  const memory = await TRANSCODERS.rds.transcode({ file }, { byteReaderOf, memory: true });
  assert.deepEqual(events.map(event => event.state), ['writing', 'complete']);
  assert.equal(events[0].directory, events[1].directory);
  const [directory] = directories(disk.root);
  assert.equal(directory, events[0].directory);
  const files = readdirSync(path.join(disk.root, TRANSCODED_DIRECTORY, directory)).sort();
  const manifest = JSON.parse(readFileSync(path.join(disk.root, TRANSCODED_DIRECTORY, directory, 'manifest.json'), 'utf8'));
  // Each file it refers to, with its page checksums (`formats/io/page-checks.js`).
  const blobs = Object.keys(manifest.blobs);
  assert.deepEqual(Object.keys(manifest.checks.files).sort(), blobs.sort(), 'every kept file is checked');
  assert.deepEqual(files, [...blobs, ...blobs.map(name => `${name}.sums`), 'manifest.json'].sort(), 'only what the store refers to is kept');
  assert.deepEqual(await allKeys(kept.store), await allKeys(memory.store));
});

// A full collection on demand, from a turn of its own: nothing of the code under way is on the stack.
v8.setFlagsFromString('--expose-gc');
const collectGarbage = vm.runInNewContext('gc');
const collected = async () => {
  await new Promise(resolve => { setImmediate(resolve); });
  collectGarbage();
};

test('a file is held until its opening is answered: a pass, a journal, a download, a gene index', async t => {
  const disk = opfsOnDisk({ meanwhile: collected });
  t.after(disk.cleanup);
  const { environment } = disk;
  /** What `asked` answers; lost, a word of it (an answer that never comes ends no test by itself). */
  const answerOf = asked => Promise.race([asked, new Promise((_, reject) => { setTimeout(reject, 20_000, new Error('The storage was asked and its answer was lost.')).unref(); })]);
  const file = await fileOf('seurat5_gzip.rds');
  const { byteReaderOf } = counted();
  const kept = await answerOf(TRANSCODERS.rds.transcode({ file }, { byteReaderOf, environment }));
  const memory = await TRANSCODERS.rds.transcode({ file }, { byteReaderOf, memory: true });
  assert.deepEqual(await allKeys(kept.store), await allKeys(memory.store));
  // A large vector goes to a file of its own as it streams.
  const space = await answerOf(openTranscodeSpace({ kind: 'file', name: 'large' }, { environment }));
  for (let at = 0; at < 3; at++) {
    const writer = await answerOf(space.sink.open(4));
    writer.write(Uint8Array.of(1, 2, 3, 4));
    assert.equal(writer.close().byteLength, 4);
  }
  await space.discard();
  const journal = await answerOf(openKeptJournal({ parts: { kind: 'remote', key: 'url:a' }, size: 10 }, { environment, tab: 'tab', manifest: { kind: 'parts', size: 10 } }));
  await journal.discard();
  const download = await answerOf(keepDownload({ kind: 'remote', key: 'url:b' }, (async function* pieces() { yield Uint8Array.of(5, 6); })(), { name: 'b.h5ad', url: 'https://host.test/b.h5ad', size: 2, environment }));
  assert.deepEqual([...new Uint8Array(await download.file.arrayBuffer())], [5, 6]);
  const index = await answerOf(openIndexFiles(['i.bin', 'v.bin'], environment));
  index['i.bin'].close();
  index['v.bin'].close();
  await index.release();
});

test('a pass whose storage gives no answer to the opening of a file is made again in memory, in time, whichever file it is', async t => {
  const file = await fileOf('seurat5_gzip.rds');
  const { byteReaderOf } = counted();
  const expected = await allKeys((await TRANSCODERS.rds.transcode({ file }, { byteReaderOf, memory: true })).store);
  /** One pass of the file, the opening numbered `silent` never answered (none for -1): the names opened, what it made, the timer that ended the wait. */
  const passWith = async silent => {
    const opened = [];
    let answer = () => {};
    // Time stands still but for the wait of the opening that is not answered: how busy the machine is ends no other.
    const timers = new Set();
    let waited = null;
    const clock = {
      after(ms, callback) {
        const timer = { ms, callback };
        if (ms === 0) setImmediate(() => { if (timers.delete(timer)) callback(); });
        timers.add(timer);
        return () => timers.delete(timer);
      },
    };
    const never = new Promise(resolve => { answer = resolve; });
    const disk = opfsOnDisk({
      meanwhile(name) {
        if (opened.push(name) - 1 !== silent) return undefined;
        setImmediate(() => {
          waited = Math.max(...[...timers].map(timer => timer.ms));
          for (const timer of [...timers]) if (timers.delete(timer)) timer.callback();
        });
        return never;
      },
    });
    t.after(disk.cleanup);
    const reads = [];
    const made = await onTimers(clock, () => TRANSCODERS.rds.transcode({ file }, { byteReaderOf, environment: disk.environment, onWholeRead: ({ kept }) => reads.push(kept) }));
    // Answered after all, it is let go of, and nothing of the pass that ended stays.
    answer();
    if (silent >= 0) await until(() => disk.environment.navigator.locks.held.size === 0 && directories(disk.root).length === 0, `nothing left of the pass whose ${opened[silent]} was not answered`);
    return { opened, made, waited, reads };
  };
  const { opened, made, waited, reads } = await passWith(-1);
  assert.equal(made.conversion.kept, 'opfs');
  assert.deepEqual([waited, reads], [null, ['opfs']]);
  assert.ok(opened.includes('p0.bin') && opened.includes('manifest.json') && opened.some(name => name.endsWith('.sums')), opened.join());
  for (let silent = 0; silent < opened.length; silent++) {
    const again = await passWith(silent);
    assert.equal(again.made.conversion.kept, 'memory', opened[silent]);
    assert.deepEqual(await allKeys(again.made.store), expected, opened[silent]);
    assert.ok(again.waited > 0 && again.waited <= ANSWER_WITHIN_MS, `${opened[silent]}: ${again.waited} ms`);
    // The person hears where it is kept in the end.
    assert.equal(again.reads.at(-1), 'memory', opened[silent]);
  }
});

test('a source made again, in memory or after room was made, asks the person once how it is read', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  for (const [ended, passes] of [[() => Object.assign(new Error('No answer.'), { code: 'storage-silent' }), ['opfs', 'memory']], [() => new RangeError('Not the storage.'), ['opfs']]]) {
    const kinds = [];
    let asked = 0;
    const pass = transcodeOnce({
      identity: { kind: 'file', name: `asked-${passes.length}` }, fileName: 'asked', about: { name: 'asked', host: null }, link: null,
      decide: async () => { asked++; return { kind: 'file', name: `answered-${passes.length}` }; },
      context: { environment: disk.environment },
      build: async space => {
        kinds.push(space.kind);
        if (space.kind === 'opfs') throw ended();
        return [{ name: '', label: 'asked', kind: 'asked', version: null, notes: [], written: { entries: new Map(), used: new Set() } }];
      },
    });
    if (passes.length === 2) assert.equal((await pass).conversion.kept, 'memory');
    else await assert.rejects(pass, RangeError);
    assert.deepEqual([kinds, asked], [passes, 1]);
  }
});

/** What each record of the catalog of kept data counts beside what its directory holds on disk: `{id, counted, stored}`. */
async function countedAndStored(disk) {
  return (await keptCatalog(disk.environment).list()).map(record => {
    const folder = path.join(disk.root, TRANSCODED_DIRECTORY, record.id);
    const stored = readdirSync(folder).reduce((sum, name) => sum + statSync(path.join(folder, name)).size, 0);
    return { id: record.id, counted: record.bytes, stored };
  }).sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** Every record counts what its directory holds: `[]`, else each that does not. */
const miscounted = async disk => (await countedAndStored(disk)).filter(({ counted, stored }) => counted !== stored);

test('a kept directory takes every file it holds, as its record says: blobs, page checksums, a journal\'s two files and its manifest', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const { byteReaderOf } = counted();
  // A converted store: payloads and derived arrays, each with its table of page checksums.
  await TRANSCODERS.rds.transcode({ file: new File([await (await fileOf('seurat5_gzip.rds')).arrayBuffer()], 'kept.rds', { lastModified: 5 }) }, { byteReaderOf, environment: disk.environment });
  // A store whose documents are all its manifest's entries (a MatrixMarket folder's map): no blob at all.
  const map = await openTranscodeSpace({ kind: 'file', name: 'map', size: 1, lastModified: 1 }, { environment: disk.environment });
  await map.finish({ entries: { '.zattrs': { bytes: Array.from({ length: 4000 }, (_, i) => i % 251) } } }, new Set());
  // A gene index's run of rows, whose pieces are checked by the index itself (no tables).
  const index = await openTranscodeSpace({ kind: 'file', name: 'index', size: 2, lastModified: 1 }, { environment: disk.environment, optional: true });
  const run = await index.put(new Uint8Array(70_000).fill(3));
  await index.finish({ kind: 'column-index', fileKey: 'file-index' }, new Set([run.store]));
  index.release();
  // A file downloaded whole.
  const identity = Object.freeze({ kind: 'remote', key: 'url:whole', version: 'v1' });
  await keepDownload(identity, (async function* pieces() {
    yield new Uint8Array(40_000).fill(1);
    yield new Uint8Array(1234).fill(2);
  })(), { name: 'whole.h5ad', url: 'https://host.test/whole.h5ad', environment: disk.environment });
  assert.deepEqual(await miscounted(disk), []);

  // A journal: its manifest from its first byte, then each piece and record as they are written.
  const filed = { parts: Object.freeze({ kind: 'remote', key: 'url:parts', version: 'v1' }), size: 1 << 20 };
  const journal = await openKeptJournal(filed, { environment: disk.environment, tab: 'tab', manifest: { kind: 'parts', size: 1 << 20 } });
  assert.deepEqual(await miscounted(disk), [], 'a journal just opened takes its manifest');
  for (let at = 0; at < 5; at++) await journal.appendRange('', at * 4096, new Uint8Array(3000).fill(at));
  await journal.appendConfirmed();
  await journal.close();
  journal.release();
  assert.deepEqual(await miscounted(disk), [], 'a closed journal takes its manifest, records and data');
  // A record its writer's tab died before updating is told what the journal takes by whoever finds it.
  const path_ = `${TRANSCODED_DIRECTORY}/${journal.directory}`;
  await keptCatalog(disk.environment).update(path_, record => ({ ...record, bytes: 1 }));
  const found = await findKeptStores(filed, disk.environment, { tab: 'tab' });
  assert.equal(found.length, 1);
  found[0].release();
  assert.deepEqual(await miscounted(disk), []);

  // The catalog lost, every directory adopted from its files says the same.
  const before = await countedAndStored(disk);
  const catalog = keptCatalog(disk.environment);
  const paths = (await catalog.list()).map(record => record.path);
  await catalog.remove(paths);
  await catalog.settled(paths);
  disk.environment.navigator.locks.held.clear();
  await reconcileNames(disk.environment);
  // Kept for later visits: what a tab kept for itself alone (the map, the index) is not adopted.
  const adopted = await countedAndStored(disk);
  assert.ok(adopted.length >= 3, JSON.stringify(adopted));
  assert.deepEqual(adopted, before.filter(record => adopted.some(kept => kept.id === record.id)));
  assert.deepEqual(await miscounted(disk), []);
});

test('the same file opened again reads its kept store, not the file', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const file = await fileOf('seurat5_xz.rds');
  const first = counted();
  const one = await TRANSCODERS.rds.transcode({ file }, { byteReaderOf: first.byteReaderOf, environment: disk.environment });
  assert.ok(first.reads.bytes >= file.size);
  const again = counted();
  const events = [];
  const two = await TRANSCODERS.rds.transcode({ file }, { byteReaderOf: again.byteReaderOf, environment: disk.environment, onStore: event => events.push(event) });
  assert.equal(again.reads.bytes, 0, 'no byte of the file is read again');
  assert.deepEqual(events.map(event => event.state), ['complete']);
  assert.equal(directories(disk.root).length, 1);
  assert.deepEqual(await allKeys(two.store), await allKeys(one.store));
});

test('a kept directory filed anew under another identity of its file is found under it, its manifest and record with it, and no longer under the one before', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const before = await fileOf('seurat5_xz.rds');
  // The same bytes under another identity: what a folder is after a save into it wrote other files beside these.
  const after = new File([before], before.name, { lastModified: 2 });
  const identityOf = file => createByteReader(blobByteSource(file)).identity;
  const one = await TRANSCODERS.rds.transcode({ file: before }, { byteReaderOf: counted().byteReaderOf, environment: disk.environment });
  const [directory] = directories(disk.root);
  assert.equal(await refileKept(identityOf(before), identityOf(after), { environment: disk.environment }), 1);
  assert.deepEqual(directories(disk.root), [directory], 'its bytes stay where they are');
  const again = counted();
  const two = await TRANSCODERS.rds.transcode({ file: after }, { byteReaderOf: again.byteReaderOf, environment: disk.environment });
  assert.equal(again.reads.bytes, 0, 'found under the identity it is filed under now: no byte of the file is read');
  assert.deepEqual(await allKeys(two.store), await allKeys(one.store));
  assert.equal((await keptCatalog(disk.environment).list()).length, 1, 'one record, filed anew');
  assert.equal(await findKeptStore(identityOf(before), disk.environment), null, 'nothing is found under the identity before');
  assert.equal(await refileKept(identityOf(before), identityOf(after), { environment: disk.environment }), 0, 'nothing is left to file anew');
});

test('a save() file of several objects keeps them all in one pass; a later choice reads what was kept', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const file = await fileOf('two_objects.rda');
  const first = counted();
  const picked = await TRANSCODERS.rda.transcode({ file }, { byteReaderOf: first.byteReaderOf, environment: disk.environment, choose: async () => 0 });
  assert.equal(picked.object.name, 'seu');
  const again = counted();
  const other = await TRANSCODERS.rda.transcode({ file }, { byteReaderOf: again.byteReaderOf, environment: disk.environment, choose: async ({ options }) => options.findIndex(label => label.startsWith('sce')) });
  assert.equal(other.object.name, 'sce');
  assert.equal(again.reads.bytes, 0);
});

test('a refused file, a stopped pass and a full storage leave no directory', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const { byteReaderOf } = counted();
  await assert.rejects(
    TRANSCODERS.rds.transcode({ file: await fileOf('seurat5_bpcells.rds') }, { byteReaderOf, environment: disk.environment }),
    { reason: 'external-matrix' }
  );
  assert.deepEqual(directories(disk.root), []);

  const controller = new AbortController();
  controller.abort(new DOMException('Stopped.', 'AbortError'));
  await assert.rejects(
    TRANSCODERS.rds.transcode({ file: await fileOf('seurat5_gzip.rds') }, { byteReaderOf, environment: disk.environment, signal: controller.signal }),
    { name: 'AbortError' }
  );
  assert.deepEqual(directories(disk.root), []);

  // What a pass keeps is bounded by what the browser's storage takes: a write it refuses is the limit.
  disk.setQuota(4000);
  const space = await openTranscodeSpace({ kind: 'file', name: 'big' }, { environment: disk.environment });
  await assert.rejects(space.put(new Uint8Array(5000)), error => error.code === 'storage-full' && error.details.reason === 'storage-full');
  await space.discard();
  assert.deepEqual(directories(disk.root), []);
  assert.deepEqual(await keptCatalog(disk.environment).pending(), [], 'a pass that ended leaves no intent behind');
});

test('an estimate that says nothing fits refuses nothing: the write is the limit', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  // A browser whose estimate counts more than is there (WebKit after removals): the storage itself takes the bytes.
  disk.environment.navigator.storage.estimate = async () => ({ quota: 4000, usage: 4000 });
  const space = await openTranscodeSpace({ kind: 'file', name: 'fits' }, { environment: disk.environment });
  const region = await space.put(new Uint8Array(5000).fill(7));
  assert.equal((await space.read(region)).length, 5000);
  await space.discard();
});

test('a payload the parser gives back is deleted at once and no longer counts against the storage left', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  disk.setQuota(4000);
  const space = await openTranscodeSpace({ kind: 'file', name: 'layers' }, { environment: disk.environment });
  const keep = async bytes => {
    const writer = await space.sink.open(bytes);
    writer.write(new Uint8Array(bytes));
    return writer.close();
  };
  const counts = await keep(1000);
  const scaled = await keep(1500);
  const folder = path.join(disk.root, TRANSCODED_DIRECTORY, space.directory);
  assert.ok(readdirSync(folder).includes(scaled.store));
  // A payload the storage has no room for is refused where it is written.
  await assert.rejects(keep(2000), error => error.details?.reason === 'storage-full');
  await space.sink.release(scaled);
  assert.ok(!readdirSync(folder).includes(scaled.store), 'deleted at once, not when the store is complete');
  const data = await keep(1900);
  const readers = await space.finish({}, new Set([counts.store, data.store]));
  assert.deepEqual([...readers.keys()].sort(), [counts.store, data.store].sort());
  await space.discard();

  const memory = await openTranscodeSpace(null, { memory: true });
  const writer = memory.sink.open(4);
  writer.write(Uint8Array.of(1, 2));
  writer.write(Uint8Array.of(3, 4));
  const region = writer.close();
  assert.deepEqual(Array.from(await memory.read(region)), [1, 2, 3, 4]);
  memory.sink.release(region);
  await assert.rejects(memory.read(region), { code: 'kept-bytes-missing' });
});

test('what a closed tab left is removed when the page idles; what a tab holds stays', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const { byteReaderOf } = counted();
  const events = [];
  const catalog = keptCatalog(disk.environment);
  // A pass whose reader still runs holds its directory; a crashed tab's
  // directory is held by nobody, and its intent says where it is.
  await TRANSCODERS.rds.transcode({ file: await fileOf('seurat5_gzip.rds') }, { byteReaderOf, environment: disk.environment, onStore: event => events.push(event) });
  mkdirSync(path.join(disk.root, TRANSCODED_DIRECTORY, 'crashed-tab'));
  writeFileSync(path.join(disk.root, TRANSCODED_DIRECTORY, 'crashed-tab', 'p0.bin'), new Uint8Array(8));
  await catalog.begin({ path: `${TRANSCODED_DIRECTORY}/crashed-tab` });
  // Held once the page's lock is granted (`holdTranscodedStore` resolves then).
  await holdTranscodedStore(events.at(-1).directory, disk.environment);
  assert.equal(await sweepPending(disk.environment), 1);
  assert.deepEqual(directories(disk.root), [events.at(-1).directory]);
  assert.deepEqual(await catalog.pending(), [], 'nothing is left to settle');
  assert.deepEqual((await catalog.list()).map(record => record.id), [events.at(-1).directory]);
  // No storage: nothing to do, nothing thrown.
  assert.equal(await sweepPending({ navigator: {} }), 0);
  await collectKept({ navigator: {} });
});

test('a directory the catalog does not know is adopted when it is whole and this code\'s, else removed', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const { byteReaderOf } = counted();
  const events = [];
  // A file whose identity names its version: its store is kept for later visits.
  const file = new File([await (await fileOf('seurat5_gzip.rds')).arrayBuffer()], 'kept.rds', { lastModified: 5 });
  await TRANSCODERS.rds.transcode({ file }, { byteReaderOf, environment: disk.environment, onStore: event => events.push(event) });
  const [directory] = directories(disk.root);
  const catalog = keptCatalog(disk.environment);
  const [record] = await catalog.list();
  assert.equal(record.id, directory);
  // The catalog is lost alone (cleared by hand, or written by a version of the app before it existed).
  await catalog.remove([record.path]);
  await catalog.settled([record.path]);
  mkdirSync(path.join(disk.root, TRANSCODED_DIRECTORY, 'no-manifest'));
  assert.deepEqual(await listKeptStores(disk.environment), []);
  // The reader that wrote it has gone, and with it its hold.
  disk.environment.navigator.locks.held.clear();
  await reconcileNames(disk.environment);
  assert.deepEqual(directories(disk.root), [directory], 'the whole one is kept, the other removed');
  const [adopted] = await catalog.list();
  assert.deepEqual({ ...adopted, used: 0, cost: null }, { ...record, used: 0, cost: null }, 'adopted as it was recorded, its cost no longer known');
  assert.equal(adopted.cost.ms, null);
  assert.equal((await listKeptStores(disk.environment)).length, 1);
  assert.notEqual(await findKeptStore({ kind: 'file', name: 'kept.rds', size: file.size, lastModified: 5 }, disk.environment), null, 'and found again by an opening');
  // A record whose bytes are gone goes too.
  rmSync(path.join(disk.root, TRANSCODED_DIRECTORY, directory), { recursive: true });
  disk.environment.navigator.locks.held.clear();
  await reconcileNames(disk.environment);
  assert.deepEqual(await catalog.list(), []);
});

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
 *   of the file;
 * - a refused file, a stopped pass and a full browser storage leave no
 *   directory behind; what a closed tab left (an intent in the catalog of
 *   kept data whose lock nobody holds) is removed when the page idles, and
 *   a directory the catalog does not know is adopted when it is whole,
 *   else removed.
 */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { TRANSCODERS } from '../assets/js/data/anndata/transcode/index.js';
import { TRANSCODED_DIRECTORY, findKeptStore, holdTranscodedStore, listKeptStores, openTranscodeSpace } from '../assets/js/data/anndata/transcode/space.js';
import { keptCatalog } from '../assets/js/data/kept/catalog.js';
import { collectKept, reconcileNames, sweepPending } from '../assets/js/data/kept/room.js';
import { createByteReader } from '../assets/js/formats/io/byte-reader.js';
import { blobByteSource, bytesByteSource } from '../assets/js/formats/io/byte-source.js';
import { openZipArchive } from '../assets/js/formats/zip/index.js';
import { opfsOnDisk } from './helpers/opfs-on-disk.mjs';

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
    TRANSCODERS.rds.transcode({ file: await fileOf('seurat5_noembedding.rds') }, { byteReaderOf, environment: disk.environment }),
    { reason: 'no-embedding' }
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
  await assert.rejects(space.put(new Uint8Array(5000)), error => error.details?.reason === 'storage-full' && /storage for this site is full/.test(error.message));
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
  await assert.rejects(memory.read(region), /missing/);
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

/**
 * What a file that cannot be read in parts leaves in this browser, across
 * visits (`data/anndata/transcode/space.js`, `session.js`), with the
 * origin-private file system and Web Locks a worker has (on disk here,
 * `helpers/opfs-on-disk.mjs`):
 *
 * - a store is filed under its source's identity; one whose identity names
 *   its version (a local file's modification time, a remote file's ETag or
 *   provider revision) is kept for later visits: the page's idle
 *   collection leaves it, and a later visit opens it without reading the
 *   file; one known only by its size (a host that reports no version) is
 *   kept for the tab only;
 * - a kept store is checked before it is opened: its code fingerprint (a
 *   directory stamped by other code is removed, never read or listed, of
 *   every kind), its full identity and every file it lists at its size; one
 *   that fails is removed and the file is read again;
 * - room is made when the browser's storage refuses a write (an estimate
 *   alone removes no converted store), least recently opened first, never
 *   removing a store a tab holds; `listKeptStores` lists each
 *   kept item by its file's name and host (never its link), and
 *   `removeKeptStores` removes the items chosen, or every one, no tab holds;
 * - a file a host serves only whole is kept as it arrives, never gathered
 *   in memory, found again by its identity, and removed once a store made
 *   from it is kept.
 *
 * Which code a fingerprint covers, and that the generated fingerprints are
 * current, is `tests/kept-code-fingerprints-contract.test.mjs`.
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { TRANSCODERS } from '../assets/js/data/anndata/transcode/index.js';
import {
  TRANSCODED_DIRECTORY,
  codeFingerprintOf,
  findKeptDownload,
  findKeptStores,
  keepDownload,
  keptStoreManifest,
  keptWhere,
  listKeptStores,
  openKeptJournal,
  openTranscodeSpace,
  releaseKeptDownload,
  removeKeptStores,
  forgetKeptCopy,
} from '../assets/js/data/anndata/transcode/space.js';
import { keptCatalog } from '../assets/js/data/kept/catalog.js';
import { collectKept, makeRoom } from '../assets/js/data/kept/room.js';
import { KEPT_CODE_FINGERPRINTS } from '../assets/js/data/anndata/transcode/kept-code-fingerprints.js';
import { fileFields, identityDigest, keptAbout } from '../assets/js/data/anndata/transcode/kept-format.js';
import { persistsAcrossVisits } from '../assets/js/formats/io/identity.js';
import { CHECK_PAGE_BYTES, KeptCopyDamage, pageChecksumsOf } from '../assets/js/formats/io/page-checks.js';
import { READ_IN_PARTS_INSTEAD, wholeDownloadNote, wholeReadNote } from '../assets/js/data/whole-read-notice.js';
import { summarizeKeptStores } from '../assets/js/app/ui/modules/kept-stores-line.js';
import { formatBytes } from '../assets/js/utils/format-units.js';
import { createByteReader } from '../assets/js/formats/io/byte-reader.js';
import { blobByteSource, bytesByteSource } from '../assets/js/formats/io/byte-source.js';
import { openZipArchive } from '../assets/js/formats/zip/index.js';
import { createLocks, opfsOnDisk } from './helpers/opfs-on-disk.mjs';
import { undoLater } from './helpers/teardown.mjs';
import { until } from './helpers/until.mjs';
import { virtualTime } from './helpers/virtual-time.mjs';

const archive = await openZipArchive(createByteReader(bytesByteSource(new Uint8Array(readFileSync(new URL('./fixtures/rds/corpus.zip', import.meta.url))), { name: 'corpus.zip' })));
const fileOf = async (name, lastModified = 1) => new File([(await archive.entry(`rds/${name}`).read()).slice()], name, { lastModified });

function counted() {
  const reads = { bytes: 0 };
  const byteReaderOf = file => {
    const reader = createByteReader(blobByteSource(file));
    return { ...reader, read: (offset, length, options) => { reads.bytes += length; return reader.read(offset, length, options); } };
  };
  return { reads, byteReaderOf };
}

const parentOf = root => path.join(root, TRANSCODED_DIRECTORY);
const directories = root => {
  try {
    return readdirSync(parentOf(root)).sort();
  } catch {
    return [];
  }
};
const manifestOf = (root, directory) => JSON.parse(readFileSync(path.join(parentOf(root), directory, 'manifest.json'), 'utf8'));

/** Bytes under a folder: what the browser's estimate counts as used. */
function usage(folder) {
  let total = 0;
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const target = path.join(folder, entry.name);
    total += entry.isDirectory() ? usage(target) : statSync(target).size;
  }
  return total;
}

/** A browser with `quota` bytes of storage, its usage what is on disk. */
function withQuota(disk, quota) {
  disk.environment.navigator.storage.estimate = async () => ({ quota, usage: usage(disk.root) });
}

/**
 * Another tab holds a directory open (a shared lock it never lets go in the
 * test); resolves once the lock is granted (Web Locks grant on a later task).
 */
function holdAsAnotherTab(disk, directory) {
  return new Promise(granted => {
    disk.environment.navigator.locks.request(`${TRANSCODED_DIRECTORY}/${directory}`, { mode: 'shared' }, () => {
      granted();
      return new Promise(() => {});
    });
  });
}

/** Resolves once `Date.now()` has passed what it is now: what is stamped next is stamped later. */
function aLaterMillisecond() {
  const now = Date.now();
  return until(() => Date.now() > now, 'a later millisecond');
}

/** A new visit: the page and its workers are gone, their locks with them. */
function newVisit(disk) {
  disk.environment.navigator.locks = createLocks();
}

async function* piecesOf(bytes, size = 3) {
  for (let at = 0; at < bytes.length; at += size) yield bytes.slice(at, at + size);
}

test('a store of a file whose identity names its version is kept for later visits; one known by its size only for the tab', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  assert.equal(persistsAcrossVisits({ kind: 'file', name: 'a.rds', size: 4, lastModified: 1 }), true);
  assert.equal(persistsAcrossVisits({ kind: 'file', name: 'a.rds', size: 4, lastModified: null }), false);
  assert.equal(persistsAcrossVisits({ kind: 'remote', key: 'geo:x', version: '"etag-1"' }), true);
  assert.equal(persistsAcrossVisits({ kind: 'remote', key: 'served:x', version: 'size:4' }), false, 'a viewer host may serve another object under the same name and size');
  assert.equal(persistsAcrossVisits({ kind: 'url', url: 'https://x/a.rds', size: 4 }), false);
  assert.equal(persistsAcrossVisits({ kind: 'matrix-market', files: [{ kind: 'file', lastModified: 1 }, { kind: 'remote', version: 'size:2' }] }), false);
  assert.equal(persistsAcrossVisits({ download: { kind: 'remote', version: 'md5:x' } }), true);
  assert.deepEqual(await keptWhere({ kind: 'file', size: 4, lastModified: 1 }, disk.environment), { kept: 'opfs', persistent: true });
  assert.equal(persistsAcrossVisits({ kind: 'file', name: 'a.rds', lastModified: 1 }), false, 'a size and a modification time, both');
  assert.deepEqual(await keptWhere({ kind: 'file', lastModified: 1 }, { navigator: {} }), { kept: 'memory', persistent: false });

  const file = await fileOf('seurat5_gzip.rds');
  const first = counted();
  const one = await TRANSCODERS.rds.transcode({ file }, { byteReaderOf: first.byteReaderOf, environment: disk.environment });
  assert.equal(one.conversion.persistent, true);
  const [kept] = directories(disk.root);
  const manifest = manifestOf(disk.root, kept);
  assert.equal(manifest.codeFingerprint, KEPT_CODE_FINGERPRINTS.store, 'stamped with the code fingerprint of converted stores');
  assert.equal(manifest.persist, true);
  assert.equal(manifest.whole, true);
  assert.equal(manifest.key, await identityDigest({ kind: 'file', name: 'seurat5_gzip.rds', size: file.size, lastModified: 1 }));
  assert.equal(manifest.identity, undefined, 'the manifest names the identity by its digest only');
  for (const [name, size] of Object.entries(manifest.blobs)) assert.equal(statSync(path.join(parentOf(disk.root), kept, name)).size, size);

  // The next visit: nobody holds it, the sweep leaves it, and it opens without the file.
  newVisit(disk);
  await collectKept(disk.environment);
  assert.deepEqual(directories(disk.root), [kept]);
  const again = counted();
  const two = await TRANSCODERS.rds.transcode({ file }, { byteReaderOf: again.byteReaderOf, environment: disk.environment });
  assert.equal(again.reads.bytes, 0, 'no byte of the file is read on the later visit');
  assert.deepEqual({ ...two.conversion, notes: [] }, { kept: 'opfs', persistent: true, whole: true, reused: true, notes: [] });

  // A changed file (another modification time) is another file.
  const changed = counted();
  await TRANSCODERS.rds.transcode({ file: await fileOf('seurat5_gzip.rds', 2) }, { byteReaderOf: changed.byteReaderOf, environment: disk.environment });
  assert.ok(changed.reads.bytes >= file.size);
  assert.equal(directories(disk.root).length, 2);

  // A file known by its size only: kept for its tab, swept on the next visit.
  newVisit(disk);
  const loose = await fileOf('seurat5_xz.rds');
  const byteReaderOf = item => createByteReader(blobByteSource(item, { identity: { kind: 'remote', key: 'served:seu', version: `size:${item.size}` } }));
  const events = [];
  const served = await TRANSCODERS.rds.transcode({ file: loose }, { byteReaderOf, environment: disk.environment, onStore: event => events.push(event), tab: 'tab-a' });
  assert.equal(served.conversion.persistent, false);
  assert.equal(directories(disk.root).length, 3);
  // While tab A holds it, tab B does not open it: it reads the file itself.
  await holdAsAnotherTab(disk, events.at(-1).directory);
  const inB = await TRANSCODERS.rds.transcode({ file: loose }, {
    byteReaderOf: item => createByteReader(blobByteSource(item, { identity: { kind: 'remote', key: 'served:seu', version: `size:${item.size}` } })),
    environment: disk.environment, tab: 'tab-b',
  });
  assert.equal(inB.conversion.reused, false);
  // Tab A opens its own again.
  const inA = await TRANSCODERS.rds.transcode({ file: loose }, { byteReaderOf, environment: disk.environment, tab: 'tab-a' });
  assert.equal(inA.conversion.reused, true);
  newVisit(disk);
  await collectKept(disk.environment);
  assert.equal(directories(disk.root).length, 2);
  assert.ok(!directories(disk.root).includes(events.at(-1).directory));
});

test('a kept store is filed under what the file is, never its credentials: a link signed again is the same file', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const signed = signature => ({
    kind: 'remote',
    key: `url:${encodeURIComponent(`https://bucket.s3.amazonaws.com/seu.rds?X-Amz-Signature=${signature}&X-Amz-Credential=AKIA123&id=7`)}`,
    version: '"etag-1"',
  });
  assert.equal(await identityDigest(signed('aaa')), await identityDigest(signed('bbb')));
  assert.notEqual(await identityDigest(signed('aaa')), await identityDigest({ ...signed('aaa'), key: signed('aaa').key.replace('id%3D7', 'id%3D8') }), 'a parameter that names the content stays');
  const file = await fileOf('seurat5_gzip.rds');
  const readerFor = signature => item => createByteReader(blobByteSource(item, { identity: signed(signature) }));
  await TRANSCODERS.rds.transcode({ file }, { byteReaderOf: readerFor('aaa'), environment: disk.environment });
  newVisit(disk);
  const again = await TRANSCODERS.rds.transcode({ file }, { byteReaderOf: readerFor('bbb'), environment: disk.environment });
  assert.equal(again.conversion.reused, true);
  const [directory] = directories(disk.root);
  const text = readFileSync(path.join(parentOf(disk.root), directory, 'manifest.json'), 'utf8');
  assert.ok(!/AKIA123|X-Amz|amazonaws|aaa/.test(text), 'no credential, signature or address at rest');
});

/**
 * A complete kept store of `bytes` bytes for `identity`, as a pass leaves
 * one (the corpus' objects are small enough to be held in their manifests,
 * with no file of their own). Its directory.
 */
async function keptStore(disk, identity, bytes) {
  const space = await openTranscodeSpace(identity, { environment: disk.environment });
  try {
    const writer = await space.sink.open(bytes);
    writer.write(new Uint8Array(bytes).fill(7));
    const region = writer.close();
    await space.finish({ whole: true, about: keptAbout({ name: identity.name }), objects: [{ name: '', label: 'x', kind: 'Seurat', version: null, notes: [], entries: {} }] }, new Set([region.store]));
  } catch (error) {
    // A pass that fails discards what it wrote, as a transcoder does.
    await space.discard();
    throw error;
  }
  return space.directory;
}

const identityOf = name => Object.freeze({ kind: 'file', name, size: 1, lastModified: 1 });

test('when a kept store was last opened is the catalog\'s: opening it rewrites no file, and the listing asks for no lock a directory', async t => {
  // WebKit refuses a page's read of a file a worker rewrites meanwhile, and
  // logs it as a failed load; a time kept in a file of the directory was
  // rewritten by every opening while the Stored listing read it.
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const requested = [];
  const record = () => {
    const base = disk.environment.navigator.locks;
    disk.environment.navigator.locks = {
      ...base,
      request: (name, options, callback) => {
        requested.push({ name, mode: options.mode });
        return base.request(name, options, callback);
      },
      query: () => base.query(),
    };
  };
  const catalog = keptCatalog(disk.environment);
  const usedAt = async directory => (await catalog.byPath(`${TRANSCODED_DIRECTORY}/${directory}`)).used;
  const directory = await keptStore(disk, identityOf('a.rds'), 1000);
  const filesBefore = readdirSync(path.join(parentOf(disk.root), directory)).sort();
  const first = await usedAt(directory);
  assert.ok(first > 0);
  // A later visit opening it: found, its time recorded, nothing of the directory written.
  await aLaterMillisecond();
  newVisit(disk);
  record();
  const found = await findKeptStores(identityOf('a.rds'), disk.environment);
  assert.deepEqual(found.map(store => store.directory), [directory], 'the later visit finds the kept store');
  assert.ok(await usedAt(directory) > first, 'opened later, recorded later');
  assert.deepEqual(readdirSync(path.join(parentOf(disk.root), directory)).sort(), filesBefore);
  assert.deepEqual(requested, [{ name: `${TRANSCODED_DIRECTORY}/${directory}`, mode: 'shared' }], 'it is held by who found it, and no other lock is asked for');
  // The listing reads the catalog and asks the browser once who holds what.
  requested.length = 0;
  const [item] = await listKeptStores(disk.environment);
  assert.equal(item.used, await usedAt(directory));
  assert.equal(item.held, 'other-tab', 'the reader that found it holds it');
  assert.deepEqual(requested, [], 'no lock is asked for to list what is kept');
  for (const store of found) store.release();
});

test('a kept store that is not what its manifest says is removed and the file is read again', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const tamper = [
    // A file it lists, cut short.
    (directory, manifest) => writeFileSync(path.join(parentOf(disk.root), directory, Object.keys(manifest.blobs)[0]), new Uint8Array(1)),
    // A file it lists, gone.
    (directory, manifest) => rmSync(path.join(parentOf(disk.root), directory, Object.keys(manifest.blobs)[0])),
    // Stamped by other code, by another kind's code, or not stamped at all.
    (directory, manifest) => writeFileSync(path.join(parentOf(disk.root), directory, 'manifest.json'), JSON.stringify({ ...manifest, codeFingerprint: 'other code' })),
    (directory, manifest) => writeFileSync(path.join(parentOf(disk.root), directory, 'manifest.json'), JSON.stringify({ ...manifest, codeFingerprint: KEPT_CODE_FINGERPRINTS.download })),
    (directory, manifest) => writeFileSync(path.join(parentOf(disk.root), directory, 'manifest.json'), JSON.stringify({ ...manifest, codeFingerprint: undefined })),
    // Its page checksums gone, or not those of its bytes.
    (directory, manifest) => rmSync(path.join(parentOf(disk.root), directory, `${Object.keys(manifest.blobs)[0]}.sums`)),
    (directory, manifest) => writeFileSync(path.join(parentOf(disk.root), directory, `${Object.keys(manifest.blobs)[0]}.sums`), new Uint8Array(4)),
    (directory, manifest) => writeFileSync(path.join(parentOf(disk.root), directory, 'manifest.json'), JSON.stringify({ ...manifest, checks: undefined })),
    // Filed under this identity's digest's start, but naming another digest.
    (directory, manifest) => writeFileSync(path.join(parentOf(disk.root), directory, 'manifest.json'), JSON.stringify({ ...manifest, key: manifest.key.replace(/.$/, c => (c === '0' ? '1' : '0')) })),
  ];
  for (const [index, damage] of tamper.entries()) {
    const identity = identityOf(`damaged-${index}.rds`);
    const directory = await keptStore(disk, identity, 4096);
    newVisit(disk);
    assert.equal((await keptStoreManifest(identity, disk.environment))?.codeFingerprint, KEPT_CODE_FINGERPRINTS.store, `damage ${index}: whole, it is found`);
    damage(directory, manifestOf(disk.root, directory));
    newVisit(disk);
    assert.equal(await keptStoreManifest(identity, disk.environment), null, `damage ${index}: not opened`);
    assert.ok(!directories(disk.root).includes(directory), `damage ${index}: removed`);
  }
  // A manifest that does not read is an incomplete pass: left to the sweep (another tab may be writing it).
  const identity = identityOf('unfinished.rds');
  const directory = await keptStore(disk, identity, 16);
  writeFileSync(path.join(parentOf(disk.root), directory, 'manifest.json'), '{"codeFingerprint":');
  newVisit(disk);
  assert.equal(await keptStoreManifest(identity, disk.environment), null);
  await collectKept(disk.environment);
  assert.deepEqual(directories(disk.root), []);

  // Through a transcoder: the file is read again and a new store kept.
  const file = await fileOf('seurat5_bzip2.rds');
  await TRANSCODERS.rds.transcode({ file }, { byteReaderOf: counted().byteReaderOf, environment: disk.environment });
  newVisit(disk);
  const [first] = directories(disk.root);
  writeFileSync(path.join(parentOf(disk.root), first, 'manifest.json'), JSON.stringify({ ...manifestOf(disk.root, first), codeFingerprint: 'other code' }));
  const reads = counted();
  const opened = await TRANSCODERS.rds.transcode({ file }, { byteReaderOf: reads.byteReaderOf, environment: disk.environment });
  assert.ok(reads.reads.bytes >= file.size);
  assert.equal(opened.conversion.reused, false);
  assert.equal(directories(disk.root).length, 1);
  assert.notEqual(directories(disk.root)[0], first);
});

test('room is made when the storage refuses a write, least recently opened first, never from a store a tab holds', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const size = 64 * 1024;
  const made = [];
  for (let index = 0; index < 3; index++) {
    made.push(await keptStore(disk, identityOf(`store-${index}.rds`), size));
    // Opened one after another: each later by the clock that stamps their use.
    await aLaterMillisecond();
  }
  // As dear to make again as one another: which was opened last decides.
  for (const directory of made) await keptCatalog(disk.environment).update(`${TRANSCODED_DIRECTORY}/${directory}`, record => ({ ...record, cost: { ms: 1000 } }));
  newVisit(disk);
  // Opening the first again makes the second the least recently opened.
  assert.notEqual(await keptStoreManifest(identityOf('store-0.rds'), disk.environment), null);
  newVisit(disk);
  await holdAsAnotherTab(disk, made[2]);
  // Room for half a store: one has to go for the next. The browser's estimate
  // alone removes no converted store; the write it refuses is the limit, and
  // whoever runs the pass then makes room and runs it once more (`session.js`).
  disk.setQuota(usage(disk.root) + size / 2);
  await assert.rejects(keptStore(disk, identityOf('store-3.rds'), size), error => error.details?.reason === 'storage-full');
  assert.equal(directories(disk.root).length, 3, 'the estimate cost no kept store, and the refused pass left nothing');
  assert.ok(await makeRoom(disk.environment, size) >= size, 'one store makes the room');
  await keptStore(disk, identityOf('store-3.rds'), size);
  const left = directories(disk.root);
  assert.ok(!left.includes(made[1]), 'the least recently opened store made room');
  assert.ok(left.includes(made[0]), 'the store opened again stays');
  assert.ok(left.includes(made[2]), 'a store a tab holds stays');
  assert.equal(left.length, 3);

  // Nothing left that may go (every store open in some tab): no room is made, and the pass stays refused.
  newVisit(disk);
  await Promise.all(directories(disk.root).map(directory => holdAsAnotherTab(disk, directory)));
  disk.setQuota(usage(disk.root) + size / 2);
  await assert.rejects(keptStore(disk, identityOf('store-4.rds'), size), error => error.details?.reason === 'storage-full');
  assert.equal(await makeRoom(disk.environment, size), 0);
  assert.equal(directories(disk.root).length, 3);
});

/**
 * A browser whose storage refuses writes past `limit` bytes with a
 * QuotaExceededError while its estimate reports plenty (a Chromium private
 * window: its storage is held in memory and small).
 */
function withRealQuota(disk, limit) {
  const quota = { limit };
  const wrapFile = handle => ({
    ...handle,
    async createSyncAccessHandle() {
      const access = await handle.createSyncAccessHandle();
      return {
        ...access,
        write(view, options) {
          if (usage(disk.root) + view.length > quota.limit) throw new DOMException('The operation failed because it would cause the application to exceed its storage quota.', 'QuotaExceededError');
          return access.write(view, options);
        },
      };
    },
  });
  const wrapDirectory = handle => ({
    ...handle,
    entries: handle.entries,
    getDirectoryHandle: async (...args) => wrapDirectory(await handle.getDirectoryHandle(...args)),
    getFileHandle: async (...args) => wrapFile(await handle.getFileHandle(...args)),
  });
  const getDirectory = disk.environment.navigator.storage.getDirectory;
  disk.environment.navigator.storage.getDirectory = async () => wrapDirectory(await getDirectory());
  disk.environment.navigator.storage.estimate = async () => ({ quota: 4 * 2 ** 30, usage: 0 });
  return quota;
}

test('a write the browser refuses for its quota is said as storage full; the kept stores nobody holds make room, once', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const file = await fileOf('seurat5_gzip.rds');
  // What a pass over it writes, with no bound.
  const measure = opfsOnDisk();
  await TRANSCODERS.rds.transcode({ file: await fileOf('seurat5_gzip.rds', 9) }, { byteReaderOf: counted().byteReaderOf, environment: measure.environment });
  const needs = usage(measure.root);
  measure.cleanup();

  // Nothing kept to remove: refused, explained, nothing left behind.
  const quota = withRealQuota(disk, needs / 2);
  await assert.rejects(
    TRANSCODERS.rds.transcode({ file }, { byteReaderOf: counted().byteReaderOf, environment: disk.environment }),
    error => error.code === 'storage-full' && error.details.reason === 'storage-full'
  );
  assert.deepEqual(directories(disk.root), []);

  // A store kept earlier that nobody holds: removed, and the pass made again.
  quota.limit = Infinity;
  await keptStore(disk, identityOf('old.rds'), 64 * 1024);
  newVisit(disk);
  quota.limit = needs + 32 * 1024;
  const opened = await TRANSCODERS.rds.transcode({ file }, { byteReaderOf: counted().byteReaderOf, environment: disk.environment });
  assert.equal(opened.conversion.reused, false);
  assert.equal(await keptStoreManifest(identityOf('old.rds'), disk.environment), null, 'the old store made room');
  assert.equal(directories(disk.root).length, 1);
});

test('the kept items are listed by name, size, last use and use, and removed as chosen, never while a tab holds one', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const held = await keptStore(disk, identityOf('a.rds'), 1000);
  const b = await keptStore(disk, identityOf('b.rds'), 3000);
  const c = await keptStore(disk, identityOf('c.rds'), 500);
  newVisit(disk);
  await holdAsAnotherTab(disk, held);
  const items = await listKeptStores(disk.environment);
  // Each is listed at what its directory takes: every file of it (its blob, the blob's page checksums, its manifest).
  const takes = directory => usage(path.join(disk.root, TRANSCODED_DIRECTORY, directory));
  assert.deepEqual(items.map(item => [item.name, item.kind, item.bytes, item.host, item.held]).sort(), [
    ['a.rds', 'converted', takes(held), null, 'other-tab'],
    ['b.rds', 'converted', takes(b), null, 'none'],
    ['c.rds', 'converted', takes(c), null, 'none'],
  ]);
  assert.ok(items.every(item => item.used > 0 && /^converted:[0-9a-f]{64}$/.test(item.id)), 'an id is a kind and a digest, never a name');
  assert.equal(summarizeKeptStores(items).text, `3 datasets · ${formatBytes(takes(held) + takes(b) + takes(c))} kept`);
  assert.equal(summarizeKeptStores([]).text, '', 'hidden while nothing is kept');
  // Listings at once (the Stored row and its dialog) never take each other's lock probes for a tab's use.
  // A lock is let go some time after its holder is done (as the browser's
  // lock manager answers): 5 ms later on a virtual clock.
  const time = virtualTime();
  const base = disk.environment.navigator.locks;
  const slow = {
    ...disk.environment,
    navigator: {
      ...disk.environment.navigator,
      locks: {
        request: (name, options, callback) => base.request(name, options, async lock => {
          const out = await callback(lock);
          await time.sleep(5);
          return out;
        }),
        query: () => base.query(),
      },
    },
  };
  const together = await Promise.all([listKeptStores(slow), listKeptStores(slow), listKeptStores(slow)]);
  for (const listed of together) assert.deepEqual(listed.map(entry => entry.held).sort(), ['none', 'none', 'other-tab']);

  // A kind another module keeps (its bytes elsewhere in the storage) is listed by what its record says.
  await keptCatalog(disk.environment).complete({
    kind: 'computed', id: 'result-1', path: 'cellucid-computed/abc/result-1.bin', key: 'k', fileKey: 'f', address: null, persist: true, codeFingerprint: 'its own',
    bytes: 2048, saves: null, used: 7, createdAt: 7, cost: { ms: 90 }, rank: 0, item: 'computed:f', file: 'f', about: { name: 'atlas.h5ad', host: 'example.org' },
  });
  const other = (await listKeptStores(disk.environment)).find(item => item.kind === 'computed');
  assert.deepEqual(other, { id: 'computed:f', kind: 'computed', file: 'f', address: null, name: 'atlas.h5ad', title: null, listed: false, host: 'example.org', matrix: null, order: null, what: null, bytes: 2048, count: 1, used: 7, held: 'none', leaving: false });
  await keptCatalog(disk.environment).remove([other === undefined ? '' : 'cellucid-computed/abc/result-1.bin']);
  await keptCatalog(disk.environment).settled(['cellucid-computed/abc/result-1.bin']);

  // Chosen items go; one a tab holds stays, and says so.
  const byName = name => items.find(item => item.name === name).id;
  assert.deepEqual(await removeKeptStores([byName('b.rds'), byName('a.rds')], disk.environment), { removed: 1, held: 1 });
  assert.deepEqual((await listKeptStores(disk.environment)).map(item => item.name).sort(), ['a.rds', 'c.rds']);
  // Everything nobody holds; one a tab is still writing is no item yet, and is whole for that tab.
  const catalog = keptCatalog(disk.environment);
  const writing = `${TRANSCODED_DIRECTORY}/${'d'.repeat(64)}`;
  await holdAsAnotherTab(disk, 'd'.repeat(64));
  await catalog.begin({ path: writing });
  assert.deepEqual(await removeKeptStores(null, disk.environment), { removed: 1, held: 1 });
  assert.deepEqual(directories(disk.root), [held], 'the store a tab holds stays until it closes');
  assert.deepEqual((await catalog.pending()).map(intent => [intent.path, intent.op, intent.leaving === true]).sort(), [
    [`${TRANSCODED_DIRECTORY}/${held}`, 'remove', false],
    [writing, 'write', true],
  ].sort(), 'both go once their tab lets go of them');
  assert.deepEqual(await listKeptStores({ navigator: {} }), []);
  assert.deepEqual(await removeKeptStores(null, { navigator: {} }), { removed: 0, held: 0 });
});

test('a file a catalog\'s listing converted is only listed, by the catalog\'s name, until an opening opens it; a download is kept by the name it is opened under', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const file = await fileOf('seurat5_gzip.rds');
  const convert = async said => {
    const read = counted();
    await TRANSCODERS.rds.transcode({ file }, { byteReaderOf: read.byteReaderOf, environment: disk.environment, said });
    newVisit(disk);
    return read.reads.bytes;
  };
  const kept = async () => (await listKeptStores(disk.environment)).map(item => [item.kind, item.title, item.listed]);
  assert.ok(await convert({ title: 'Lung atlas', listing: true }) > 0);
  assert.deepEqual(await kept(), [['converted', 'Lung atlas', true]]);
  assert.match(summarizeKeptStores(await listKeptStores(disk.environment)).text, /1 dataset only listed/);
  await convert({ title: 'Lung atlas', listing: true });
  assert.deepEqual(await kept(), [['converted', 'Lung atlas', true]], 'listed again');
  const [listed] = await listKeptStores(disk.environment);
  assert.equal(await convert({ title: 'Lung' }), 0, 'the opening converts nothing again');
  assert.deepEqual(await kept(), [['converted', 'Lung', false]]);
  // Its record and its manifest agree, on what it takes too: a record made again from the directory says the same.
  const [opened] = await listKeptStores(disk.environment);
  const [directory] = directories(disk.root);
  assert.deepEqual(manifestOf(disk.root, directory).about, { name: 'seurat5_gzip.rds', host: null, title: 'Lung' });
  assert.equal(opened.bytes, usage(path.join(disk.root, TRANSCODED_DIRECTORY, directory)));
  assert.notEqual(opened.bytes, listed.bytes);
  await convert({ title: 'Lung atlas', listing: true });
  assert.deepEqual(await kept(), [['converted', 'Lung', false]], 'listed after it was opened: still a dataset opened');

  const identity = Object.freeze({ kind: 'remote', key: 'geo:GSE1/seu.h5ad', version: '"etag-7"' });
  await keepDownload(identity, piecesOf(new Uint8Array(64), 32), { name: 'seu.h5ad', title: 'Seurat lung', size: 64, environment: disk.environment });
  assert.deepEqual((await kept()).filter(([kind]) => kind === 'download'), [['download', 'Seurat lung', false]]);
});

test('what a listing kept of a dataset its provider files elsewhere counts for that dataset once it is opened, and goes with it', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  // Each learns a version of its own, so neither may use what the other kept.
  const listing = Object.freeze({ kind: 'remote', key: 'url:https%3A%2F%2Fhub.test%2Fresolve%2Flung.h5ad', version: 'written:4096 etag:"xet"' });
  const opening = Object.freeze({ kind: 'remote', key: 'hf:lab%2Fatlas%40main%2Flung.h5ad', version: 'hf:sha' });
  const keep = async (identity, said) => {
    const journal = await openKeptJournal({ parts: identity, size: 4096 }, {
      environment: disk.environment, tab: 'tab', manifest: { kind: 'parts', size: 4096, about: keptAbout({ name: 'lung.h5ad', ...said }) },
    });
    await journal.appendRange('', 0, new Uint8Array(1000));
    await journal.close();
    journal.release();
    newVisit(disk);
  };
  const { address: opensAs } = await fileFields({ kind: 'remote', key: opening.key });
  await keep(listing, { title: 'Lung atlas', listing: true, opensAs });
  assert.equal(summarizeKeptStores(await listKeptStores(disk.environment)).text, '1 dataset only listed');
  await keep(opening, { title: 'Lung atlas' });
  const items = await listKeptStores(disk.environment);
  assert.deepEqual(items.map(item => [item.kind, item.title, item.listed, item.count]), [['parts', 'Lung atlas', false, 2]], 'one dataset, opened');
  assert.equal(items[0].bytes, directories(disk.root).reduce((sum, directory) => sum + usage(path.join(disk.root, TRANSCODED_DIRECTORY, directory)), 0));
  assert.deepEqual(await removeKeptStores([items[0].id], disk.environment), { removed: 1, held: 0 });
  assert.deepEqual(directories(disk.root), [], 'removed whole');
});

test('what is kept names its file and host, never its link', () => {
  const signed = 'https://bucket.s3.amazonaws.com/data/pbmc.rds?X-Amz-Signature=abc&X-Amz-Credential=key';
  assert.deepEqual(keptAbout({ name: 'pbmc.rds', url: signed }), { name: 'pbmc.rds', host: 'bucket.s3.amazonaws.com' });
  assert.deepEqual(keptAbout({ name: 'https://example.org/a/b/file%20x.h5ad?token=1' }), { name: 'file x.h5ad', host: 'example.org' });
  assert.deepEqual(keptAbout({ name: 'local.h5ad' }), { name: 'local.h5ad', host: null });
  assert.deepEqual(keptAbout(), { name: null, host: null });
  assert.ok(!JSON.stringify(keptAbout({ name: 'x', url: signed })).includes('Signature'));
});

test('a file a host serves only whole is kept as it arrives, found again by its identity, and removed once its store is kept', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const bytes = new Uint8Array((await archive.entry('rds/seurat5_gzip.rds').read()).slice());
  const identity = Object.freeze({ kind: 'remote', key: 'geo:GSE1/seu.rds', version: '"etag-7"' });
  const kept = await keepDownload(identity, piecesOf(bytes, 4096), { name: 'seu.rds', size: bytes.length, environment: disk.environment });
  assert.equal(kept.kept, 'opfs');
  assert.equal(kept.persistent, true);
  assert.equal(kept.file.name, 'seu.rds');
  assert.deepEqual(new Uint8Array(await kept.file.arrayBuffer()), bytes);
  const [directory] = directories(disk.root);
  assert.equal(manifestOf(disk.root, directory).kind, 'download');

  // The next visit finds it without downloading.
  newVisit(disk);
  await collectKept(disk.environment);
  const found = await findKeptDownload(identity, 'seu.rds', disk.environment);
  assert.deepEqual(new Uint8Array(await found.file.arrayBuffer()), bytes);
  assert.deepEqual(found.checks.sums, kept.checks.sums, 'its page checksums are found with it');
  assert.equal(await findKeptDownload({ ...identity, version: '"etag-8"' }, 'seu.rds', disk.environment), null, 'another version is another file');

  // Its store is filed under the remote file's identity, so it is found
  // before anything is downloaded; the download then goes.
  const byteReaderOf = file => createByteReader(blobByteSource(file, { identity }));
  await TRANSCODERS.rds.transcode({ file: found.file }, { byteReaderOf, environment: disk.environment });
  const manifest = await keptStoreManifest(identity, disk.environment);
  assert.equal(manifest.whole, true);
  await releaseKeptDownload(identity, disk.environment);
  assert.equal(directories(disk.root).length, 1);
  assert.equal(await findKeptDownload(identity, 'seu.rds', disk.environment), null);

  // A download that fails part way leaves nothing.
  async function* broken() {
    yield bytes.slice(0, 10);
    throw new Error('The connection was reset.');
  }
  await assert.rejects(keepDownload({ ...identity, version: '"etag-9"' }, broken(), { name: 'seu.rds', size: bytes.length, environment: disk.environment }), /reset/);
  assert.equal(directories(disk.root).length, 1);

  // Without storage: one Blob, joined a batch at a time.
  const memory = await keepDownload(identity, piecesOf(bytes, 1000), { name: 'seu.rds', size: bytes.length, environment: { navigator: {} } });
  assert.equal(memory.kept, 'memory');
  assert.equal(memory.checks, null);
  assert.deepEqual(new Uint8Array(await memory.file.arrayBuffer()), bytes);
});

/** Flip one byte of a kept file in place: its size stays, its bytes do not. */
function flipByte(file, at) {
  const bytes = readFileSync(file);
  bytes[at] ^= 0xff;
  writeFileSync(file, bytes);
}

test('a converted store read back from this browser is checked page by page: damaged bytes fail the read, the store is forgotten and converted again', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const file = await fileOf('seurat5_gzip.rds');
  const first = await TRANSCODERS.rds.transcode({ file }, { byteReaderOf: counted().byteReaderOf, environment: disk.environment });
  const keys = first.store.list().filter(key => first.store.storedSize(key) > 0);
  const whole = await first.store.getMany(keys);
  const [directory] = directories(disk.root);
  const manifest = manifestOf(disk.root, directory);
  assert.equal(manifest.checks.pageBytes, CHECK_PAGE_BYTES);
  for (const name of Object.keys(manifest.blobs)) {
    const table = readFileSync(path.join(parentOf(disk.root), directory, `${name}.sums`));
    assert.equal(table.length, 4 * Math.ceil(manifest.blobs[name] / CHECK_PAGE_BYTES), `${name}: one checksum a page`);
  }

  // Unchanged, a later visit reads exactly what was written.
  newVisit(disk);
  const again = await TRANSCODERS.rds.transcode({ file }, { byteReaderOf: counted().byteReaderOf, environment: disk.environment });
  assert.equal(again.conversion.reused, true);
  assert.deepEqual(await again.store.getMany(keys), whole);

  // One byte of the largest kept file flipped (its size unchanged): every
  // read of that page fails as damage, never returns the bytes.
  const [largest] = Object.entries(manifest.blobs).sort((a, b) => b[1] - a[1]);
  flipByte(path.join(parentOf(disk.root), directory, largest[0]), Math.floor(largest[1] / 2));
  newVisit(disk);
  const damaged = await TRANSCODERS.rds.transcode({ file }, { byteReaderOf: counted().byteReaderOf, environment: disk.environment });
  await assert.rejects(damaged.store.getMany(keys), KeptCopyDamage);
  // Forgotten: removed once nobody holds it, and the file is read again.
  newVisit(disk);
  await collectKept(disk.environment);
  assert.deepEqual(directories(disk.root), []);
  const reads = counted();
  const converted = await TRANSCODERS.rds.transcode({ file }, { byteReaderOf: reads.byteReaderOf, environment: disk.environment });
  assert.equal(converted.conversion.reused, false);
  assert.ok(reads.reads.bytes >= file.size);
  assert.deepEqual(await converted.store.getMany(keys), whole);
});

test('a file downloaded whole and kept is read through its page checksums: a damaged copy fails as damaged and is downloaded again', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const bytes = new Uint8Array(3 * CHECK_PAGE_BYTES + 123).map((_, i) => (i * 7) & 0xff);
  const identity = Object.freeze({ kind: 'remote', key: 'example:a.h5ad', version: '"etag-1"' });
  const kept = await keepDownload(identity, piecesOf(bytes, 5000), { name: 'a.h5ad', size: bytes.length, environment: disk.environment });
  assert.deepEqual(kept.checks.sums, pageChecksumsOf(bytes), 'taken as it arrived');
  newVisit(disk);
  const found = await findKeptDownload(identity, 'a.h5ad', disk.environment);
  let forgetting = null;
  const sourceOf = copy => blobByteSource(copy.file, {
    identity,
    checks: { ...copy.checks, onDamage: () => { forgetting = forgetKeptCopy(copy.checks.directory, disk.environment); } },
  });
  // Any range, across page edges, reads exactly.
  const source = sourceOf(found);
  for (const [offset, length] of [[0, 1], [CHECK_PAGE_BYTES - 3, 7], [5, 2 * CHECK_PAGE_BYTES], [bytes.length - 10, 10], [0, bytes.length]]) {
    assert.deepEqual(await source.read(offset, length), bytes.subarray(offset, offset + length));
  }
  await releaseKeptDownload(identity, disk.environment);

  const again = await keepDownload(identity, piecesOf(bytes, 5000), { name: 'a.h5ad', size: bytes.length, environment: disk.environment });
  flipByte(path.join(parentOf(disk.root), again.checks.directory, 'source'), CHECK_PAGE_BYTES + 10);
  newVisit(disk);
  const damaged = await findKeptDownload(identity, 'a.h5ad', disk.environment);
  const reading = sourceOf(damaged);
  assert.deepEqual(await reading.read(0, 100), bytes.subarray(0, 100), 'an undamaged page reads');
  await assert.rejects(reading.read(CHECK_PAGE_BYTES + 5000, 10), error => error.code === 'damaged' && /a\.h5ad kept in this browser is damaged/.test(error.message));
  // Forgotten as the damage is found: once its removal is done.
  await forgetting;
  newVisit(disk);
  assert.equal(await findKeptDownload(identity, 'a.h5ad', disk.environment), null, 'forgotten: the next open downloads it again');
});

test('the opening says up front that a file cannot be read in parts, how much is read, where it is kept and what reads in parts', () => {
  const pass = wholeReadNote({ format: 'rds', bytes: 1_226_000_000, kept: 'opfs', persistent: true, reused: false });
  assert.equal(pass, 'An R object (.rds) cannot be read in parts: all 1.1 GB of it is read once, and what Cellucid shows of it is ' +
    `kept in this browser, so opening it again takes seconds. ${READ_IN_PARTS_INSTEAD}`);
  assert.match(wholeReadNote({ format: 'mtx', bytes: null, kept: 'opfs', persistent: false, reused: false }),
    /^A MatrixMarket folder cannot be read in parts: all of it is read once, .* kept in this browser until this tab closes\./);
  assert.match(wholeReadNote({ format: 'rda', bytes: 10, kept: 'memory', persistent: false, reused: false }), /kept in memory until this tab closes/);
  assert.equal(wholeReadNote({ format: 'rds', bytes: 10, kept: 'opfs', persistent: true, reused: true }),
    "Opened from this browser's storage, where it was kept when it was first read whole: none of the R object (.rds) is read again.");
  assert.match(wholeDownloadNote({ host: 'ftp.ncbi.nlm.nih.gov', why: 'its host does not serve parts of files', bytes: 524_288_000, kept: 'opfs', persistent: true }),
    /^ftp\.ncbi\.nlm\.nih\.gov serves this file only whole \(its host does not serve parts of files\): all 500 MB of it is downloaded once before it opens, and kept in this browser, so opening it again downloads nothing\./);
  assert.match(READ_IN_PARTS_INSTEAD, /cellucid_prepare\(\) in R, cellucid\.prepare\(\) in Python/);
});

/** Stamp a kept directory as other code would have: its manifest says another code fingerprint. */
/** A kept directory as other code left it: its manifest and its record stamped by that code. */
async function stampAsOtherCode(disk, directory) {
  writeFileSync(path.join(parentOf(disk.root), directory, 'manifest.json'), JSON.stringify({ ...manifestOf(disk.root, directory), codeFingerprint: 'other code' }));
  await keptCatalog(disk.environment).update(`${TRANSCODED_DIRECTORY}/${directory}`, record => ({ ...record, codeFingerprint: 'other code' }));
}

test('every kind is stamped with its own code fingerprint; a directory stamped by other code is never listed and is removed when the page idles', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  /** One kept directory of every kind, as its keeper leaves it; their names by kind. */
  const keepOneOfEach = async tag => {
    const made = {};
    made.store = await keptStore(disk, identityOf(`${tag}.rds`), 2048);
    const remote = Object.freeze({ kind: 'remote', key: `host:${tag}`, version: '"etag-1"' });
    made.download = (await keepDownload(remote, piecesOf(new Uint8Array(5000).fill(3), 1000), { name: `${tag}.h5ad`, environment: disk.environment })).checks.directory;
    const index = await openTranscodeSpace({ columnIndex: { file: remote, element: 'X' } }, { environment: disk.environment, optional: true });
    await index.put(new Uint8Array(64).fill(1));
    await index.finish({ kind: 'column-index', source: await identityDigest(remote), about: keptAbout({ name: `${tag}.h5ad` }) }, new Set(['d.bin']));
    index.release();
    made.index = index.directory;
    const journal = await openKeptJournal({ parts: remote, size: 5000 }, { environment: disk.environment, manifest: { kind: 'parts', source: await identityDigest(remote), about: keptAbout({ name: `${tag}.h5ad` }), size: 5000 } });
    await journal.appendRange('', 0, new Uint8Array(100).fill(9));
    await journal.close();
    journal.release();
    made.parts = journal.directory;
    return made;
  };
  const mine = await keepOneOfEach('mine');
  for (const [kind, directory] of Object.entries(mine)) {
    const manifest = manifestOf(disk.root, directory);
    assert.equal(manifest.codeFingerprint, KEPT_CODE_FINGERPRINTS[kind], `${kind}: stamped with its kind's code fingerprint`);
    assert.equal(manifest.codeFingerprint, codeFingerprintOf(manifest), `${kind}: the fingerprint it is read under`);
  }
  assert.equal(new Set(Object.values(KEPT_CODE_FINGERPRINTS)).size, Object.keys(KEPT_CODE_FINGERPRINTS).length, 'each kind has code of its own');
  const theirs = await keepOneOfEach('theirs');
  for (const directory of Object.values(theirs)) await stampAsOtherCode(disk, directory);

  // A later visit: what other code wrote is not listed, and the page's idle collection removes it; this code's stays.
  newVisit(disk);
  const listed = await listKeptStores(disk.environment);
  assert.deepEqual(listed.map(item => item.kind).sort(), ['converted', 'download', 'gene-index', 'parts']);
  assert.ok(listed.every(item => item.name.startsWith('mine')), 'only what this code wrote is listed');
  await collectKept(disk.environment);
  assert.deepEqual(directories(disk.root), Object.values(mine).sort(), 'what other code wrote is removed, of every kind');
  assert.deepEqual((await listKeptStores(disk.environment)).map(item => item.kind).sort(), ['converted', 'download', 'gene-index', 'parts']);
});

test('a file downloaded whole and stamped by other code is not read: it is removed and downloaded again', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const bytes = new Uint8Array(40_000).map((_, i) => (i * 13) & 0xff);
  const identity = Object.freeze({ kind: 'remote', key: 'example:whole.h5ad', version: '"etag-1"' });
  const kept = await keepDownload(identity, piecesOf(bytes, 7000), { name: 'whole.h5ad', size: bytes.length, environment: disk.environment });
  await stampAsOtherCode(disk, kept.checks.directory);
  newVisit(disk);
  assert.equal(await findKeptDownload(identity, 'whole.h5ad', disk.environment), null, 'not read');
  assert.deepEqual(directories(disk.root), [], 'removed');
  const fresh = await keepDownload(identity, piecesOf(bytes, 7000), { name: 'whole.h5ad', size: bytes.length, environment: disk.environment });
  assert.deepEqual(new Uint8Array(await fresh.file.arrayBuffer()), bytes, 'downloaded again, exact');
  assert.equal(manifestOf(disk.root, fresh.checks.directory).codeFingerprint, KEPT_CODE_FINGERPRINTS.download);
});

test('a store a listing read whole is the first read of the opening that finds it, whenever its worker says the listing kept it', async t => {
  const { AnnDataReaderClient, setAnnDataReaderWorkerFactory } = await import('../assets/js/data/anndata-reader-client.js');
  const { createInProcessAnnDataReaderWorker } = await import('./helpers/anndata-reader-in-process.mjs');
  // Workers that say what the test says: a viewer host's listing reads the
  // file in one, the opening finds its store in the next.
  const workers = [];
  setAnnDataReaderWorkerFactory(() => {
    const worker = { onmessage: null, onerror: null, posted: [], terminate() {}, postMessage(message) { worker.posted.push(message); } };
    workers.push(worker);
    return worker;
  });
  undoLater(t, () => setAnnDataReaderWorkerFactory(createInProcessAnnDataReaderWorker));
  const say = (worker, data) => worker.onmessage({ data });
  const answer = async (worker, method, result) => {
    await until(() => worker.posted.some(message => message?.method === method), `the ${method} request`);
    say(worker, { id: worker.posted.find(message => message?.method === method).id, result });
  };
  const directory = 'listed-r-object';
  const source = { file: { url: 'http://127.0.0.1:9/_cellucid/anndata/sce.rds', size: 19_414, name: 'sce.rds' } };
  const snapshot = { name: 'sce.rds', format: 'rds', layout: 'file', zarrVersion: null, obsKeys: [], conversion: { reused: true, place: 'kept' } };
  /** The reader `start` makes for a new client: the worker the factory made for it. */
  const readerOf = async start => {
    const made = workers.length;
    const call = start();
    await until(() => workers.length > made, 'a reader for the new client');
    return { call, worker: workers.at(-1) };
  };
  const opening = async () => {
    const client = new AnnDataReaderClient();
    undoLater(t, () => client.close());
    const { call: opened, worker } = await readerOf(() => client.open(source));
    say(worker, { event: 'started' });
    say(worker, { event: 'transcoded', directory, state: 'complete' });
    await answer(worker, 'open', snapshot);
    return (await opened).conversion;
  };

  // The listing answers before its worker says the store it wrote is whole
  // (a parts journal's write can outlast the answer): it is still the listing's.
  const lister = new AnnDataReaderClient();
  undoLater(t, () => lister.close());
  const { call: described, worker: listing } = await readerOf(() => lister.describe(source));
  say(listing, { event: 'started' });
  say(listing, { event: 'transcoded', directory, state: 'writing', listing: true });
  await answer(listing, 'describe', { nObs: 120 });
  await described;
  say(listing, { event: 'transcoded', directory, state: 'complete', listing: true });
  assert.equal((await opening()).reused, false, 'the first opening says the listing\'s read as its own');
  // The next opening of it opens what was kept, and says so.
  assert.equal((await opening()).reused, true);

  // A listing that found the store kept read nothing: the opening after it opens what was kept.
  const again = new AnnDataReaderClient();
  undoLater(t, () => again.close());
  const { call: listedAgain, worker: listingWorker } = await readerOf(() => again.describe(source));
  say(listingWorker, { event: 'started' });
  say(listingWorker, { event: 'transcoded', directory, state: 'complete', listing: true });
  await answer(listingWorker, 'describe', { nObs: 120 });
  await listedAgain;
  assert.equal((await opening()).reused, true);
});

test('where nothing is kept in the storage, the store a listing converted in memory is the next opening\'s own read: the file is read once', async t => {
  const file = await fileOf('seurat5_gzip.rds');
  // A private window: no origin-private file system, no catalog that lasts.
  const noStorage = { navigator: {} };
  // The listing (`describe`) converts the file to count it, with nowhere to
  // keep the store: it hands it over, as its worker posts it to the page.
  const handed = [];
  const listing = await TRANSCODERS.rds.transcode({ file }, { byteReaderOf: counted().byteReaderOf, environment: noStorage, onHanded: store => handed.push(store) });
  assert.equal(listing.conversion.kept, 'memory');
  assert.equal(handed.length, 1);
  // What crosses to the page and on to the opening's worker.
  const [store] = structuredClone(handed);
  const read = counted();
  const said = [];
  const opened = await TRANSCODERS.rds.transcode({ file }, { byteReaderOf: read.byteReaderOf, environment: noStorage, handed: [store], onWholeRead: note => said.push(note) });
  assert.equal(read.reads.bytes, 0, 'no byte of the file is read again');
  assert.deepEqual({ ...opened.conversion, notes: [] }, { kept: 'memory', persistent: false, whole: true, reused: false, notes: [] });
  assert.deepEqual(said.map(({ kept, reused }) => ({ kept, reused })), [{ kept: 'memory', reused: false }], 'said as this opening\'s read');
  const keys = [...listing.entries.keys()];
  assert.deepEqual(await opened.store.getMany(keys), await listing.store.getMany(keys), 'the store the listing made');
  // Another file (another modification time) is read, not opened from it.
  const other = counted();
  await TRANSCODERS.rds.transcode({ file: await fileOf('seurat5_gzip.rds', 2) }, { byteReaderOf: other.byteReaderOf, environment: noStorage, handed: [store] });
  assert.ok(other.reads.bytes >= file.size);

  // The page holds what its listings handed over until its next opening
  // takes it, once; a reference's opening is not that opening.
  const { AnnDataReaderClient, setAnnDataReaderWorkerFactory } = await import('../assets/js/data/anndata-reader-client.js');
  const { createInProcessAnnDataReaderWorker } = await import('./helpers/anndata-reader-in-process.mjs');
  const workers = [];
  setAnnDataReaderWorkerFactory(() => {
    const worker = { onmessage: null, onerror: null, posted: [], terminate() {}, postMessage(message) { worker.posted.push(message); } };
    workers.push(worker);
    return worker;
  });
  undoLater(t, () => setAnnDataReaderWorkerFactory(createInProcessAnnDataReaderWorker));
  const say = (worker, data) => worker.onmessage({ data });
  const request = async (worker, method) => {
    await until(() => worker.posted.some(message => message?.method === method), `the ${method} request`);
    return worker.posted.find(message => message?.method === method);
  };
  const source = { file: { url: 'http://127.0.0.1:9/_cellucid/anndata/seurat.rds', size: file.size, name: 'seurat.rds' } };
  const snapshot = { name: 'seurat.rds', format: 'rds', layout: 'file', zarrVersion: null, obsKeys: [], conversion: null };
  const handedTo = async (open, client) => {
    const made = workers.length;
    const opened = open(client);
    await until(() => workers.length > made, 'a reader for the opening');
    const worker = workers.at(-1);
    say(worker, { event: 'started' });
    const sent = await request(worker, 'open');
    say(worker, { id: sent.id, result: snapshot });
    await opened;
    return sent.args[0].handed;
  };
  const lister = new AnnDataReaderClient();
  undoLater(t, () => lister.close());
  const described = lister.describe(source);
  await until(() => workers.length > 0, 'the listing\'s reader');
  say(workers[0], { event: 'started' });
  say(workers[0], { event: 'listed-in-memory', store });
  say(workers[0], { id: (await request(workers[0], 'describe')).id, result: { nObs: 80 } });
  await described;
  lister.close();
  const reference = new AnnDataReaderClient();
  undoLater(t, () => reference.close());
  assert.deepEqual(await handedTo(client => client.open(source, { reference: { cellSubset: { mode: 'all' } } }), reference), [], 'a reference takes none');
  const page = new AnnDataReaderClient();
  undoLater(t, () => page.close());
  assert.deepEqual((await handedTo(client => client.open(source), page)).map(entry => entry.key), [store.key], 'the page\'s next opening takes it');
  const next = new AnnDataReaderClient();
  undoLater(t, () => next.close());
  assert.deepEqual(await handedTo(client => client.open(source), next), [], 'and it is let go');
});

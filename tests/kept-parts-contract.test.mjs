/**
 * The parts of remote files kept in this browser across visits
 * (`assets/js/data/kept/kept-parts.js`), as an opening reads them: through
 * `openDatasetStore` (`data/anndata/open.js`) and the byte reader
 * (`formats/io/byte-reader.js`), over a faked host, with the origin-private
 * file system on disk (`helpers/opfs-on-disk.mjs`).
 *
 * - A later visit (a new store, reader and byte reader, new locks: the page
 *   and its worker anew, the same storage) of the same version fetches no
 *   byte read before: the structure, the embedding, the obs column, the
 *   genes. Whatever the version names (a content name, or a size with a
 *   modification time): one rule.
 * - Opening another version removes what is kept of the old one, every
 *   kind, and reads the new one's bytes.
 * - A damaged kept page is caught by its CRC-32: the batch is removed, the
 *   bytes fetched again, the values exact.
 * - A file that changes on its host while open is refused with the reopen
 *   message, and every kept copy of it is forgotten.
 * - A file with no version keeps nothing; no credential is ever filed.
 * - The listing has one `parts` item per file with what it saves; it is
 *   removed on its own; work under way removes parts first.
 * - The byte reader treats kept bytes as present: none is requested, a
 *   partly kept read fetches only the rest, two ranges are never merged
 *   across kept bytes.
 * - A Zarr store folder on a web host: its objects are kept across visits
 *   only under a version that names its content (the commit its provider
 *   reads it at); a later visit fetches only the metadata; another commit
 *   makes the old objects stale; an object fetched again with another
 *   validator than the one kept with it is refused as changed and every
 *   kept copy forgotten. A folder with no content name keeps nothing
 *   across visits (its metadata's validators do not cover its objects).
 * - Nothing is kept of a source on this machine or a notebook kernel, nor
 *   of a served store; an opening whose version cannot be told removes
 *   nothing kept.
 * - Code: a journal is stamped with the code fingerprint of kept parts; one
 *   stamped by other code is removed, never read, and its bytes are
 *   fetched and kept again (which code that is:
 *   `tests/kept-code-fingerprints-contract.test.mjs`).
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
// The plans asserted here weigh this machine's speed: held at rest (`helpers/machine-at-rest.mjs`).
import { holdMachineAtRest } from './helpers/machine-at-rest.mjs';
import { fileURLToPath } from 'node:url';

import { opfsOnDisk, createLocks } from './helpers/opfs-on-disk.mjs';
import { openDatasetStore } from '../assets/js/data/anndata/open.js';
import { AnnDataReader } from '../assets/js/data/anndata/reader.js';
import { createAnnDataReaderHandler } from '../assets/js/data/anndata-reader-worker.js';
import {
  TRANSCODED_DIRECTORY,
  holdTranscodedStore,
  keepDownload,
  letGoTranscodedStore,
  openKeptJournal,
  keptAtAddress,
  listKeptStores,
  removeKeptStores,
} from '../assets/js/data/anndata/transcode/space.js';
import { keptCatalog } from '../assets/js/data/kept/catalog.js';
import { makeRoom, writeMade } from '../assets/js/data/kept/room.js';
import { KEPT_CODE_FINGERPRINTS } from '../assets/js/data/anndata/transcode/kept-code-fingerprints.js';
import { parseKeptJournal } from '../assets/js/data/anndata/transcode/kept-journal.js';
import { keptAbout } from '../assets/js/data/anndata/transcode/kept-format.js';
import { writeVersion } from '../assets/js/formats/io/identity.js';
import { createByteReader } from '../assets/js/formats/io/byte-reader.js';
import { bytesByteSource, httpByteSource } from '../assets/js/formats/io/byte-source.js';
import { flushKeptParts, keptPartsOf, keptWriteBytesPerMs, withKeptParts } from '../assets/js/data/kept/kept-parts.js';
import { until } from './helpers/until.mjs';
import { settle } from './helpers/virtual-time.mjs';
import { zippedStoreEntries } from './helpers/zarr-corpus.mjs';
import { createByteRangeCache } from '../assets/js/data/byte-range-cache.js';
import { adoptRangeCachePort } from '../assets/js/formats/io/range-cache.js';
import { openHdf5 } from '../assets/js/formats/hdf5/index.js';
import { openZipArchive } from '../assets/js/formats/zip/index.js';

const FIXTURE = new URL('./fixtures/gene-read/cellxgene-shaped.h5ad', import.meta.url);
const BYTES = new Uint8Array(readFileSync(FIXTURE));
const URL_OF_FILE = 'https://host.test/data/lung.h5ad';
const MODIFIED = 'Tue, 27 Oct 2026 10:00:00 GMT';

/**
 * A host serving `bytes()` with ranges, its ETag `etag()` and Last-Modified
 * date: every request and every byte of every answer counted.
 */
function host(t, { bytes = () => BYTES, etag = () => '"v1"' } = {}) {
  const original = globalThis.fetch;
  const log = { requests: 0, bytes: 0, urls: [] };
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    if (init.signal?.aborted) throw init.signal.reason;
    const range = new Headers(init.headers ?? {}).get('Range');
    const body = bytes();
    const match = /^bytes=(\d+)-(\d+)$/.exec(range ?? '');
    log.requests++;
    log.urls.push(url);
    const headers = { ETag: etag(), 'Last-Modified': MODIFIED, 'Accept-Ranges': 'bytes' };
    if (match === null) {
      log.bytes += body.length;
      return new Response(body.slice(), { status: 200, headers: { ...headers, 'Content-Length': String(body.length) } });
    }
    const start = Number(match[1]);
    const end = Math.min(Number(match[2]), body.length - 1);
    log.bytes += end - start + 1;
    return new Response(body.slice(start, end + 1), {
      status: 206,
      headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${body.length}`, 'Content-Length': String(end - start + 1) },
    });
  };
  t.after(() => {
    globalThis.fetch = original;
  });
  return log;
}

/** The remote file a link source describes (`describeRemoteFile`), at `version`. */
function remoteFile(version, { url = URL_OF_FILE, key = 'url:lung', size = BYTES.length, name = 'lung.h5ad' } = {}) {
  return { url, size, name, identity: Object.freeze({ kind: 'remote', key, version }) };
}

/** A new visit: the page and its worker are gone, their locks with them. */
function newVisit(disk) {
  disk.environment.navigator.locks = createLocks();
}

/**
 * One opening, as the reader worker makes it: the store opened, the cells,
 * the embedding, the obs column and genes read; the store closed (what it
 * kept completed). Returns the values read.
 */
async function visit(disk, file, { genes = [3, 7], embedding = true, obs = true, said = null } = {}) {
  newVisit(disk);
  const opened = await openDatasetStore({ source: { file }, fromLink: true }, {
    decodedChunkCacheBytes: 0,
    // `said`: what the reader says of the dataset (the name it is opened or listed under, whether it is only listed).
    transcoding: { environment: disk.environment, tab: 'tab', ...(said === null ? {} : { said }) },
  });
  const reader = new AnnDataReader();
  await reader.open(opened.root, { format: opened.readerFormat, name: opened.name, link: opened.link, decodedBudget: opened.decodedBudget });
  const values = {};
  try {
    if (embedding) values.embedding = plain(await reader.readObsmColumns('X_umap', [0, 1]));
    if (obs) values.obs = plain(await reader.getObsField('cell_type'));
    for (const gene of genes) values[`gene${gene}`] = Array.from(await reader.getMatrixColumn('X', gene));
  } finally {
    reader.close();
  }
  await settled(disk);
  return values;
}

/** A value read, as plain JSON (typed arrays as arrays). */
const plain = value => JSON.stringify(value, (key, item) => (ArrayBuffer.isView(item) ? Array.from(item) : item));

/**
 * Whether no kept journal is being written: each holds its directory's
 * exclusive writing lock (`space.js` `openKeptJournal`) from before its
 * directory is made until it is closed, and only a closed journal is read
 * by the next reader.
 */
const noneWritten = disk => ![...disk.environment.navigator.locks.held.keys()].some(name => name.endsWith('#writing'));

/**
 * Every kept directory complete (a manifest), and none still being written:
 * the closed reader's journal is closed once every write it asked for is
 * made (`flushKeptParts` waits for them, on the disk's own threads), not
 * after a pause.
 */
async function settled(disk) {
  await flushKeptParts();
  await until(() => noneWritten(disk) && directories(disk).every(item => item.manifest !== null), 'the kept parts completed');
}

function directories(disk) {
  const parent = path.join(disk.root, TRANSCODED_DIRECTORY);
  let names;
  try {
    names = readdirSync(parent);
  } catch {
    return [];
  }
  return names.filter(name => statSync(path.join(parent, name)).isDirectory()).map(name => {
    let manifest = null;
    try {
      manifest = JSON.parse(readFileSync(path.join(parent, name, 'manifest.json'), 'utf8'));
    } catch {
      manifest = null;
    }
    return { name, folder: path.join(parent, name), manifest };
  });
}

const partsOf = disk => directories(disk).filter(item => item.manifest?.kind === 'parts');

/** The ranges a kept journal of parts holds (`kept-journal.js` `parseKeptJournal`): `{key, start, length}` each. */
function journalRanges(folder) {
  const records = new Uint8Array(readFileSync(path.join(folder, 'j.bin')));
  return parseKeptJournal(records, statSync(path.join(folder, 'd.bin')).size).ranges;
}

/** Whether a kept journal holds bytes of the folder's object `key`. */
const holdsObject = (folder, key) => journalRanges(folder).some(range => range.key === key);

for (const [label, version] of [
  ['a content name (a census build)', 'census:2025-11-10'],
  ['a size and a modification time', writeVersion({ size: BYTES.length, lastModified: MODIFIED, etag: '"v1"' })],
]) {
  test(`${label}: a later visit fetches no byte read before (structure, embedding, obs column, genes)`, async t => {
    const disk = opfsOnDisk();
    t.after(() => disk.cleanup());
    const log = host(t);
    const first = await visit(disk, remoteFile(version));
    assert.ok(log.bytes > 0, 'the first visit downloads');
    const kept = partsOf(disk);
    assert.ok(kept.length > 0, 'its parts are kept');
    const keptBytes = kept.reduce((sum, { folder }) => sum + journalRanges(folder).reduce((total, range) => total + range.length, 0), 0);
    assert.ok(keptBytes >= log.bytes, `every fetched byte is kept (${keptBytes} of ${log.bytes})`);
    // What writing them took is measured, and a pass's price reads it; held, it is the held rate.
    holdMachineAtRest({ keptWriteBytesPerMs: undefined });
    t.after(() => holdMachineAtRest());
    assert.ok(keptWriteBytesPerMs() > 0, `writing through is measured (${keptWriteBytesPerMs()} bytes a millisecond)`);
    holdMachineAtRest({ keptWriteBytesPerMs: 5 });
    assert.equal(keptWriteBytesPerMs(), 5);

    // Something is kept at the file's address (any version): its probe asks only the version.
    assert.equal(await keptAtAddress({ kind: 'remote', key: 'url:lung' }, disk.environment), true);
    assert.equal(await keptAtAddress({ kind: 'remote', key: 'url:other' }, disk.environment), false);

    const before = { ...log };
    const again = await visit(disk, remoteFile(version));
    assert.deepEqual(again, first, 'the same values');
    assert.equal(log.requests - before.requests, 0, 'no request');
    assert.equal(log.bytes - before.bytes, 0, 'no byte downloaded');

    // A third visit reading a gene not read before fetches only that gene's bytes.
    const third = await visit(disk, remoteFile(version), { genes: [3, 11], embedding: false, obs: false });
    assert.deepEqual(third.gene3, first.gene3);
    assert.ok(log.bytes - before.bytes < BYTES.length / 4, 'a new gene fetches only its own bytes');
  });
}

test('opening another version removes every kept copy of the old one and reads the new one', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  let tag = '"v1"';
  const log = host(t, { etag: () => tag });
  const old = writeVersion({ size: BYTES.length, lastModified: MODIFIED, etag: '"v1"' });
  await visit(disk, remoteFile(old));
  const oldDirectories = partsOf(disk).map(item => item.name);
  assert.ok(oldDirectories.length > 0);
  tag = '"v2"';
  const renewed = writeVersion({ size: BYTES.length, lastModified: 'Wed, 28 Oct 2026 10:00:00 GMT', etag: '"v2"' });
  const before = log.bytes;
  await visit(disk, remoteFile(renewed));
  assert.ok(log.bytes - before > 0, 'the new version is downloaded');
  const left = new Set(directories(disk).map(item => item.name));
  assert.deepEqual(oldDirectories.filter(name => left.has(name)), [], 'the old version is removed');
  assert.ok(partsOf(disk).length > 0, 'the new version is kept');
});

test('a link that answers with a web page is refused before anything kept of the file is touched, whatever validators the page has', async t => {
  const { describeRemoteFile } = await import('../assets/js/data/sources/remote-file.js');
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  const page = new TextEncoder().encode(`<!doctype html><html><head><title>Sign in</title></head><body>${' '.repeat(4000)}</body></html>`);
  let answers = 'file';
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  // The probe looks up what this browser keeps of the link: this disk's.
  t.after(disk.installAsGlobal());
  globalThis.fetch = async (input, init = {}) => {
    const body = answers === 'file' ? BYTES : page;
    const type = answers === 'file' ? 'application/octet-stream' : 'text/html; charset=utf-8';
    const validators = answers === 'file' ? { ETag: '"v1"', 'Last-Modified': MODIFIED } : { ETag: '"page"', 'Last-Modified': 'Wed, 28 Oct 2026 10:00:00 GMT' };
    const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(new Headers(init.headers ?? {}).get('Range') ?? '') ?? [];
    // A portal answers the whole page whatever is asked; a site's own page for a path it has nothing at is served as a file is.
    if (answers === 'portal' || from === undefined) return new Response(init.method === 'HEAD' ? null : body, { status: 200, headers: { ...validators, 'Content-Type': type, 'Content-Length': String(body.length) } });
    const start = Number(from);
    const end = Math.min(to === '' ? Infinity : Number(to), body.length - 1);
    return new Response(init.method === 'HEAD' ? null : body.slice(start, end + 1), {
      status: 206, headers: { ...validators, 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${body.length}`, 'Content-Length': String(end - start + 1) },
    });
  };
  for (const name of ['lung.h5ad', 'lung.rds']) {
    const opening = async () => {
      newVisit(disk);
      const { resource } = await describeRemoteFile({ url: `https://host.test/data/${name}`, id: `url:${name}`, name, attribution: { title: name, url: URL_OF_FILE } });
      await openDatasetStore({ source: { file: resource }, fromLink: true }, { decodedChunkCacheBytes: 0, transcoding: { environment: disk.environment, tab: 'tab' } });
    };
    answers = 'file';
    const { resource } = await describeRemoteFile({ url: `https://host.test/data/${name}`, id: `url:${name}`, name, attribution: { title: name, url: URL_OF_FILE } });
    // What an earlier visit keeps of it.
    await keepDownload(resource.identity, (async function* pieces() { yield BYTES.subarray(0, 1000); })(), { name, url: resource.url, environment: disk.environment });
    const kept = async () => (await keptCatalog(disk.environment).list()).length;
    const held = await kept();
    assert.ok(held > 0);
    for (const page of ['site', 'portal']) {
      answers = page;
      await assert.rejects(opening(), { code: 'link-web-page' }, `${name}, ${page}`);
      assert.equal(await kept(), held, `${name}, ${page}`);
    }
  }
});

test('a damaged kept page is caught: its batch is removed, the bytes fetched again, the values exact', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  const log = host(t);
  const version = 'census:1';
  const first = await visit(disk, remoteFile(version));
  damageKept(disk, { every: 997 });
  const damaged = new Set(partsOf(disk).map(item => item.name));
  const before = log.bytes;
  const again = await visit(disk, remoteFile(version));
  assert.deepEqual(again, first, 'exact values');
  assert.ok(log.bytes - before > 0, 'the damaged bytes are fetched again');
  const manifests = directories(disk).filter(item => damaged.has(item.name) && item.manifest !== null);
  assert.deepEqual(manifests, [], 'the damaged batches are forgotten');
});

test('a file that changes on its host while open is refused with the reopen message; every kept copy of it, every kind, is forgotten', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  newVisit(disk);
  const large = new Uint8Array(4 << 20).map((_, i) => (i * 7) % 256);
  const rewrittenLarge = new Uint8Array(4 << 20).map((_, i) => (i * 11) % 256);
  let tag = '"v1"';
  host(t, { bytes: () => (tag === '"v1"' ? large : rewrittenLarge), etag: () => tag });
  const file = { ...remoteFile('census:1', { size: large.length }), etag: '"v1"' };
  // Another kind kept of the same file (a download), as an earlier visit leaves it.
  await keepDownload(file.identity, (async function* pieces() { yield large.subarray(0, 1000); })(), { name: file.name, url: file.url, environment: disk.environment });
  const parts = keptPartsOf(file, { environment: disk.environment, tab: 'tab' });
  const reader = createByteReader(withKeptParts(httpByteSource(file), parts));
  assert.deepEqual(await reader.read(0, 1000), large.subarray(0, 1000));
  await parts.flush();
  assert.ok(directories(disk).some(item => item.manifest?.kind === 'parts'), 'what was read is kept');
  // The host now serves another version under the same address, while the file is open.
  tag = '"v2"';
  await assert.rejects(() => reader.read(3 << 20, 1000), { name: 'ByteSourceError', code: 'changed' });
  await parts.close();
  // Forgotten as the change is found: no record of it is left, of any kind (what no tab holds is removed with it).
  await until(async () => (await keptCatalog(disk.environment).list()).length === 0, 'every kept copy of the file, every kind, forgotten');
  // Nothing more of it is kept in this reading.
  assert.deepEqual(await reader.read(2 << 20, 10).catch(error => error.code), 'changed');
});

test('a file with no version keeps nothing; no credential is ever filed', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  const log = host(t);
  await visit(disk, remoteFile(`size:${BYTES.length}`));
  assert.deepEqual(directories(disk), [], 'nothing kept of a file known by its size alone');
  const before = log.bytes;
  await visit(disk, remoteFile(`size:${BYTES.length}`));
  assert.ok(log.bytes - before > 0, 'read again');

  const signed = `${URL_OF_FILE}?X-Amz-Signature=SECRETSIGNATURE&X-Amz-Credential=SECRETCRED&token=SECRETTOKEN`;
  await visit(disk, remoteFile('census:1', { url: signed, key: `url:${encodeURIComponent(signed)}` }));
  const kept = partsOf(disk);
  assert.ok(kept.length > 0);
  const filed = [];
  const walk = folder => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      filed.push(entry.name);
      const target = path.join(folder, entry.name);
      if (entry.isDirectory()) walk(target);
      else if (entry.name.endsWith('.json')) filed.push(readFileSync(target, 'utf8'));
    }
  };
  walk(path.join(disk.root, TRANSCODED_DIRECTORY));
  assert.ok(filed.every(text => !/SECRET/.test(text)), 'no credential in a directory name or a manifest');
  assert.ok(kept.every(({ manifest }) => manifest.about.host === 'host.test' && manifest.about.name === 'lung.h5ad'), 'its name and host, never its link');
});

test('what a catalog\'s listing kept is named as the catalog names the dataset and is only listed; an opening of it later makes it a dataset opened', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  host(t);
  // The listing reads what the picker says (cells, genes): no embedding, no obs, no gene.
  await visit(disk, remoteFile('census:1'), { genes: [], embedding: false, obs: false, said: { title: 'Lung atlas', listing: true } });
  newVisit(disk);
  const partsItem = async () => (await listKeptStores(disk.environment)).filter(item => item.kind === 'parts');
  assert.deepEqual((await partsItem()).map(item => [item.name, item.title, item.listed]), [['lung.h5ad', 'Lung atlas', true]]);
  // Opened with no name given: named by its file alone, and opened.
  await visit(disk, remoteFile('census:1', { key: 'url:other', url: 'https://host.test/data/other.h5ad', name: 'other.h5ad' }), { genes: [] });
  newVisit(disk);
  assert.deepEqual((await partsItem()).filter(item => item.name === 'other.h5ad').map(item => [item.title, item.listed]), [[null, false]]);
});

test('an opening that finds what a listing kept takes it into a journal of its own once its reads went quiet: the file reads as opened, read alike', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  const size = 1 << 20;
  const file = { url: 'https://host.test/data/small.h5ad', size, name: 'small.h5ad', identity: Object.freeze({ kind: 'remote', key: 'url:small', version: 'census:1' }) };
  const piece = (start, length) => Uint8Array.from({ length }, (_, i) => (start + i * 5) % 251);
  // A listing read the file's start for the picker's counts; a small file's start is all an opening reads of it.
  const journal = await openKeptJournal({ parts: file.identity, size }, {
    environment: disk.environment, tab: 'tab', manifest: { kind: 'parts', size, about: keptAbout({ name: file.name, url: file.url, title: 'Small atlas', listing: true }) },
  });
  await journal.appendRange('', 0, piece(0, 4000));
  await journal.close();
  journal.release();
  newVisit(disk);
  const kept = async () => (await listKeptStores(disk.environment)).filter(item => item.kind === 'parts').map(item => [item.title, item.listed]);
  assert.deepEqual(await kept(), [['Small atlas', true]]);

  const replaced = [];
  const parts = keptPartsOf(file, {
    environment: disk.environment,
    tab: 'tab',
    said: { title: 'Small atlas' },
    onStore: async ({ directory, state }) => {
      if (state === 'replaced') {
        replaced.push(directory);
        await letGoTranscodedStore(directory, disk.environment);
      } else {
        await holdTranscodedStore(directory, disk.environment);
      }
    },
  });
  // A link that answers at once: quiet is a few milliseconds.
  parts.measuredBy({ timeoutMs: 5 });
  await parts.open();
  // Everything it reads was kept: nothing of its own to write, yet the file is one it opened.
  assert.deepEqual(new Uint8Array(await parts.read(0, 4000)), piece(0, 4000));
  await until(async () => replaced.length === 1 && JSON.stringify(await kept()) === JSON.stringify([['Small atlas', false]]), 'the listing\'s journal taken into one of the opening\'s');
  assert.deepEqual(new Uint8Array(await parts.read(0, 4000)), piece(0, 4000), 'read alike from the opening\'s journal');
  await parts.close();
});

test('the listing has one parts item per file with what it saves, removable on its own; work under way removes parts first', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  const log = host(t);
  await visit(disk, remoteFile('census:1'));
  await visit(disk, remoteFile('census:1', { key: 'url:other', url: 'https://host.test/data/other.h5ad', name: 'other.h5ad' }), { genes: [] });
  newVisit(disk);
  const items = (await listKeptStores(disk.environment)).filter(item => item.kind === 'parts');
  assert.equal(items.length, 2, 'one item per file');
  for (const item of items) {
    assert.ok(item.saves > 0 && item.bytes >= item.saves, `${item.name}: saves ${item.saves} of ${item.bytes}`);
    assert.equal(item.held, 'none');
    assert.equal(item.host, 'host.test');
  }
  assert.ok(items.reduce((sum, item) => sum + item.saves, 0) >= log.bytes, 'together they save what was downloaded');
  const lung = items.find(item => item.name === 'lung.h5ad');
  assert.deepEqual(await removeKeptStores([lung.id], disk.environment), { removed: 1, held: 0 });
  assert.deepEqual((await listKeptStores(disk.environment)).filter(item => item.kind === 'parts').map(item => item.name), ['other.h5ad']);
  // Work under way (a conversion) makes room from the parts, the cheapest to make again.
  assert.ok(await makeRoom(disk.environment, 1) > 0);
  assert.deepEqual((await listKeptStores(disk.environment)).filter(item => item.kind === 'parts'), []);
});

/** Kept parts that hold `held` (sorted `[start, end)` pairs) of a source, read from `bytes`. */
function keptStub(bytes, held) {
  const touches = (start, end) => held.some(([from, to]) => from < end && to > start);
  const missing = (start, end) => {
    const out = [];
    let at = start;
    for (const [from, to] of held) {
      if (to <= at || from >= end) continue;
      if (from > at) out.push([at, from]);
      at = Math.max(at, to);
    }
    if (at < end) out.push([at, end]);
    return out;
  };
  const reads = [];
  return {
    reads,
    loaded: true,
    ready: Promise.resolve(),
    touches,
    missing,
    async read(offset, length) {
      reads.push([offset, offset + length]);
      return bytes.slice(offset, offset + length);
    },
    bytesToFetch: (start, end) => missing(start, end).reduce((sum, [from, to]) => sum + to - from, 0),
    close: async () => {},
  };
}

test('the byte reader plans around kept bytes: none requested, partly kept reads fetch the rest, no merge across kept bytes', async () => {
  const bytes = new Uint8Array(1 << 20).map((_, i) => i % 251);
  const base = bytesByteSource(bytes, { name: 'f' });
  const requested = [];
  const kept = keptStub(bytes, [[1000, 5000], [10_000, 10_100]]);
  const source = Object.freeze({
    ...base,
    policy: { ...base.policy, mergeGapBytes: 1 << 16, blockBytes: 4096 },
    kept,
    read: async (offset, length, options) => {
      requested.push([offset, offset + length]);
      return base.read(offset, length, options);
    },
  });
  const reader = createByteReader(source);
  // Wholly kept: read from the kept parts, no request.
  assert.deepEqual(await reader.read(1200, 300), bytes.slice(1200, 1500));
  assert.deepEqual(requested, []);
  // Partly kept: only the bytes not kept are requested.
  assert.deepEqual(await reader.read(4000, 2000), bytes.slice(4000, 6000));
  assert.deepEqual(requested, [[5000, 6000]]);
  requested.length = 0;
  // Two reads either side of kept bytes, within the merge gap: never one request across them.
  const [left, right] = await Promise.all([reader.read(9000, 500), reader.read(10_200, 300)]);
  assert.deepEqual(left, bytes.slice(9000, 9500));
  assert.deepEqual(right, bytes.slice(10_200, 10_500));
  assert.ok(requested.every(([start, end]) => end <= 10_000 || start >= 10_100), `no request spans the kept bytes: ${JSON.stringify(requested)}`);
  // A metadata read whose block holds kept bytes is read exactly.
  requested.length = 0;
  await reader.read(5100, 100, { cache: true });
  assert.deepEqual(requested, [[5100, 5200]]);
  // What a range still costs.
  assert.equal(reader.bytesToFetch(0, 12_000), 12_000 - 4000 - 100);
  assert.equal(reader.stats().keptReads >= 2, true);
});

const FOLDER_URL = 'https://host.test/data/lung.zarr/';
const FOLDER_ZIP = fileURLToPath(new URL('./fixtures/gene-read/cellxgene-shaped.zarr.zip', import.meta.url));

/** A web host serving a Zarr store folder: each object with its own ETag (`tagOf(key)`), the metadata with `modified()`. */
async function folderHost(t, { tagOf = key => `"${key}-1"`, modified = () => MODIFIED } = {}) {
  const entries = await zippedStoreEntries(FOLDER_ZIP);
  const original = globalThis.fetch;
  const log = { requests: [], bytes: 0 };
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    if (init.signal?.aborted) throw init.signal.reason;
    const key = decodeURIComponent(url.slice(FOLDER_URL.length));
    log.requests.push(key);
    const body = entries.get(key);
    if (body === undefined) return new Response('not found', { status: 404 });
    const headers = { ETag: tagOf(key), 'Last-Modified': modified(), 'Content-Length': String(body.length) };
    if ((init.method ?? 'GET') === 'HEAD') return new Response(null, { status: 200, headers });
    const range = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init.headers ?? {}).get('Range') ?? '');
    if (range !== null) {
      const start = Number(range[1]);
      const end = Math.min(Number(range[2]), body.length - 1);
      log.bytes += end - start + 1;
      return new Response(body.slice(start, end + 1), { status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${body.length}`, 'Content-Length': String(end - start + 1) } });
    }
    log.bytes += body.length;
    return new Response(body.slice(), { status: 200, headers });
  };
  t.after(() => {
    globalThis.fetch = original;
  });
  return log;
}

const COMMIT = `hf:${'a'.repeat(40)}`;

async function folderVisit(disk, { genes = [3, 7], version = COMMIT } = {}) {
  newVisit(disk);
  const source = { url: FOLDER_URL, name: 'lung.zarr', ...(version === null ? {} : { version }) };
  const opened = await openDatasetStore({ source, fromLink: true }, {
    decodedChunkCacheBytes: 0,
    transcoding: { environment: disk.environment, tab: 'tab' },
  });
  const reader = new AnnDataReader();
  await reader.open(opened.root, { format: opened.readerFormat, name: opened.name, link: opened.link, decodedBudget: opened.decodedBudget });
  const values = {};
  try {
    values.embedding = plain(await reader.readObsmColumns('X_umap', [0, 1]));
    for (const gene of genes) values[`gene${gene}`] = Array.from(await reader.getMatrixColumn('X', gene));
  } finally {
    reader.close();
  }
  return { values, opened };
}

/**
 * Wait until every kept batch of the folder is complete: its reader's
 * journal is closed once its reads are quiet (the link's retransmission
 * timeout; a store keeps its journal open past the reader), seen as its
 * writing lock let go. A directory is made only once that lock is held, so
 * one complete directory and no lock is a closed journal, never one not yet
 * begun; of a later visit, by an object only it read (`holding`).
 */
async function folderSettled(disk, { holding = null } = {}) {
  await until(() => {
    const all = directories(disk);
    return all.length > 0 && all.every(item => item.manifest !== null) && noneWritten(disk) &&
      (holding === null || partsOf(disk).some(({ folder }) => holdsObject(folder, holding)));
  }, 'the kept objects completed');
}

test('a Zarr folder read at a commit: a later visit fetches nothing, its metadata and its absent objects included; another commit makes the old objects stale', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  const log = await folderHost(t);
  const first = await folderVisit(disk);
  await folderSettled(disk);
  const kept = partsOf(disk);
  assert.ok(kept.length > 0 && kept.every(({ manifest }) => manifest.size === null), 'kept as a folder of objects');
  const objects = new Set(kept.flatMap(({ folder }) => journalRanges(folder).map(range => range.key)));
  assert.ok(objects.has('X/indices/0') && [...objects].some(key => key.startsWith('obsm/X_umap/')), `its objects are kept: ${[...objects].join(', ')}`);
  // Under a version naming its content (the commit the provider reads it
  // at, asked of the provider at every opening) nothing of it changes: its
  // metadata is kept too, and so is what its host answered as absent.
  assert.ok(objects.has('.zmetadata'), 'its metadata is kept');
  const absent = log.requests.filter(key => !objects.has(key) && key !== '.zmetadata');
  assert.equal(first.opened.identity.kind, 'remote', 'a folder whose provider names its content has a version');

  const before = log.requests.length;
  const again = await folderVisit(disk);
  assert.deepEqual(again.values, first.values);
  assert.deepEqual(log.requests.slice(before), [], `nothing asked of the host (absent before: ${absent.join(', ') || 'none'})`);

  // The store at another commit.
  const oldKept = new Set(kept.map(item => item.name));
  const fresh = log.requests.length;
  await folderVisit(disk, { version: `hf:${'b'.repeat(40)}` });
  assert.ok(log.requests.length - fresh > 1, 'the new version is read');
  assert.deepEqual(directories(disk).filter(item => oldKept.has(item.name) && item.manifest !== null), [], 'the old version is stale');
});

test('a Zarr folder read at a commit: an object its host answered as absent is not asked for again by a later visit', async t => {
  const { httpStore } = await import('../assets/js/formats/zarr/stores/http.js');
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  const log = await folderHost(t);
  const identity = Object.freeze({ kind: 'remote', key: 'zarr:lung', version: COMMIT });
  const storeOnce = () => {
    newVisit(disk);
    let parts = null;
    const store = httpStore(FOLDER_URL, {
      name: 'lung.zarr',
      keeping: { open: async () => (parts = keptPartsOf({ url: FOLDER_URL, size: null, name: 'lung.zarr', identity }, { environment: disk.environment, tab: 'tab' })) },
    });
    return { store, close: () => parts?.close() };
  };
  const first = storeOnce();
  assert.ok(await first.store.get('.zmetadata') !== null);
  // A chunk the writer left out (every value its fill value): the host answers 404.
  assert.equal(await first.store.get('X/data/99'), null);
  await first.close();
  const before = log.requests.length;
  const later = storeOnce();
  assert.ok(await later.store.get('.zmetadata') !== null);
  assert.equal(await later.store.get('X/data/99'), null, 'still absent');
  assert.deepEqual(log.requests.slice(before), [], 'neither its metadata nor the absent chunk is asked of the host again');
  await later.close();
});

/** Damage what is kept of a file or folder (of one object: the batches that hold it), so it is fetched again. */
function damageKept(disk, { key = null, every = 512 } = {}) {
  for (const { folder } of partsOf(disk)) {
    if (key !== null && !holdsObject(folder, key)) continue;
    const file = path.join(folder, 'd.bin');
    const bytes = readFileSync(file);
    for (let at = 0; at < bytes.length; at += every) bytes[at] ^= 0xff;
    writeFileSync(file, bytes);
  }
}

test('a Zarr folder object fetched again with another validator is refused as changed; every kept copy is forgotten', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  let generation = 1;
  await folderHost(t, { tagOf: key => `"${key}-${key === 'X/indices/0' ? generation : 1}"` });
  await folderVisit(disk);
  await folderSettled(disk);
  // The kept copy of one chunk is damaged (it is fetched again), and the
  // host has rewritten that chunk without touching the store's metadata.
  damageKept(disk);
  generation = 2;
  await assert.rejects(() => folderVisit(disk), { name: 'ByteSourceError', code: 'changed' });
  await until(() => directories(disk).every(item => item.manifest === null), 'every kept copy of the store forgotten');
});

/** Every address answered with the host's own page (a sign-in, a notice): no object of the store is there to be absent. */
const pageForEverything = async (input, init) => new Response(
  init?.method === 'HEAD' ? null : '<!DOCTYPE html><html><body>Sign in</body></html>',
  { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
);

test('a web page answered in place of a Zarr folder\'s objects, its metadata\'s too: the read fails, and no absence is kept for later visits', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  await folderHost(t);
  const host = globalThis.fetch;
  const right = (await folderVisit(disk, { version: null })).values;
  // The version is opened, and none of its genes read.
  await folderVisit(disk, { genes: [] });
  await folderSettled(disk);
  globalThis.fetch = pageForEverything;
  await assert.rejects(() => folderVisit(disk), { name: 'ByteSourceError', code: 'unreadable' }, 'no gene of empty chunks');
  await flushKeptParts();
  // A version never opened: neither of its two root documents is absent for a page in place of both.
  const other = `hf:${'c'.repeat(40)}`;
  await assert.rejects(() => folderVisit(disk, { version: other }), { code: 'zarr-not-served' });
  globalThis.fetch = host;
  assert.deepEqual((await folderVisit(disk)).values, right, 'a later visit reads the genes');
  assert.deepEqual((await folderVisit(disk, { version: other })).values, right, 'and opens the other version');
});

for (const [how, gone, code] of [
  ['answers 404 for', async () => new Response(null, { status: 404 }), 'changed'],
  ['answers with a page for', pageForEverything, 'unreadable'],
]) {
  test(`an object of a Zarr folder read on an earlier visit that its host now ${how}: never its fill value, and what is kept of the store stays, no other version of it was shown`, async t => {
    const disk = opfsOnDisk();
    t.after(() => disk.cleanup());
    await folderHost(t);
    const host = globalThis.fetch;
    // Two visits' batches: the one with the object is damaged, so it is asked for again.
    await folderVisit(disk, { genes: [] });
    await folderSettled(disk);
    const first = await folderVisit(disk);
    await folderSettled(disk, { holding: 'X/indices/0' });
    const whole = partsOf(disk).filter(({ folder }) => !holdsObject(folder, 'X/indices/0')).map(item => item.name);
    damageKept(disk, { key: 'X/indices/0' });
    globalThis.fetch = async (input, init) => (String(input instanceof Request ? input.url : input).endsWith('/X/indices/0') ? gone(input, init) : host(input, init));
    await assert.rejects(() => folderVisit(disk), { name: 'ByteSourceError', code });
    await flushKeptParts();
    assert.ok(whole.length > 0);
    assert.deepEqual(whole.filter(name => !partsOf(disk).some(item => item.name === name && item.manifest !== null)), [], 'the other batches stay');
    globalThis.fetch = host;
    assert.deepEqual((await folderVisit(disk)).values, first.values, 'read again once it is served again');
  });
}

test('a Zarr folder whose content no version names keeps nothing across visits', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  const log = await folderHost(t);
  const first = await folderVisit(disk, { version: null });
  assert.equal(first.opened.identity.kind, 'url', 'known for this opening only');
  // Every write asked for is made (or let go), then the disk is looked at.
  await flushKeptParts();
  assert.deepEqual(partsOf(disk), [], 'nothing kept');
  const before = log.requests.length;
  await folderVisit(disk, { version: null });
  assert.ok(log.requests.length - before > 1, 'read again');
});

test('nothing is kept of a source on this machine, a notebook kernel or a served store; a versionless opening removes nothing', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  host(t);
  for (const url of ['http://127.0.0.1:8765/datasets/lung.h5ad', 'http://localhost:8765/lung.h5ad', 'http://[::1]:8765/lung.h5ad']) {
    await visit(disk, remoteFile('census:1', { url }), { genes: [3] });
  }
  // A notebook kernel's files (read through the page that embeds the viewer).
  assert.equal(keptPartsOf(remoteFile('census:1', { url: 'https://host.cellucid.invalid/lung.h5ad' }), { environment: disk.environment }), null);
  await visit(disk, { ...remoteFile('"served-1"'), keptParts: false }, { genes: [3] });
  assert.deepEqual(partsOf(disk), []);
  // Kept under a version, then opened where the version cannot be told (a
  // provider that could not be asked): nothing kept is used, none removed.
  await visit(disk, remoteFile('census:1'));
  const kept = partsOf(disk).map(item => item.name);
  assert.ok(kept.length > 0);
  await visit(disk, remoteFile(`size:${BYTES.length}`));
  assert.deepEqual(partsOf(disk).map(item => item.name).filter(name => kept.includes(name)).sort(), kept.sort());
});

test('a pass over the matrix is priced to read again what this browser keeps of it, and to fetch again what it keeps nothing of: a server on this machine, whatever version its file names', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  host(t);
  for (const [what, file] of [
    ['a web host', remoteFile('census:1')],
    ['a server on this machine', remoteFile('census:1', { url: 'http://127.0.0.1:8765/datasets/lung.h5ad' })],
    ['a served store', { ...remoteFile('census:1'), keptParts: false }],
    ['a host that names no version', remoteFile(`size:${BYTES.length}`)],
  ]) {
    newVisit(disk);
    const handle = createAnnDataReaderHandler({ post: () => {} });
    const asked = async (method, ...args) => {
      const { reply } = await handle({ id: 1, method, args });
      assert.equal(reply.error, undefined, `${what}, ${method}: ${JSON.stringify(reply.error)}`);
      return reply.result;
    };
    await asked('open', { source: { file } });
    const { cost } = await asked('matrixPassFacts', 'X', {});
    await asked('close');
    const keeps = keptPartsOf(file, { environment: disk.environment }) !== null;
    assert.equal(keeps, what === 'a web host');
    assert.equal(cost.repeats, keeps ? 'local' : 'fetch', what);
  }
});

test('a file whose earlier visits kept a hundred thousand ranges opens again in a moment, every range found and exact', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  newVisit(disk);
  const size = 4e9;
  const file = { url: 'https://host.test/data/atlas.h5ad', size, name: 'atlas.h5ad', identity: Object.freeze({ kind: 'remote', key: 'url:atlas', version: 'census:1' }) };
  // Earlier visits' journals, as readers write them: 100,000 ranges of 256
  // bytes in 25 journals, in no order (the order reads fetched them).
  const journals = 25;
  const perJournal = 4000;
  let state = 0x9e3779b9;
  const next = () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state;
  };
  const piece = start => Uint8Array.from({ length: 256 }, (_, i) => (start / 4096 + i) % 251);
  const starts = new Set();
  for (let j = 0; j < journals; j++) {
    const journal = await openKeptJournal({ parts: file.identity, size }, { environment: disk.environment, tab: 'tab', manifest: { kind: 'parts', size } });
    for (let i = 0; i < perJournal; i++) {
      let start;
      do start = (next() % (size / 4096)) * 4096; while (starts.has(start));
      starts.add(start);
      await journal.appendRange('', start, piece(start));
    }
    await journal.close();
    journal.release();
  }
  newVisit(disk);
  // Inserted one by one into one sorted array (each a shift of every range
  // after it), this would take minutes: found and ordered at once shifts next to none.
  let shifted = 0;
  const splice = Array.prototype.splice;
  // eslint-disable-next-line no-extend-native
  Array.prototype.splice = function counted(start, ...rest) {
    shifted += Math.max(0, this.length - start);
    return splice.call(this, start, ...rest);
  };
  const parts = keptPartsOf(file, { environment: disk.environment, tab: 'tab' });
  try {
    await parts.open();
  } finally {
    // eslint-disable-next-line no-extend-native
    Array.prototype.splice = splice;
  }
  assert.equal(parts.keptBytes(), journals * perJournal * 256, 'every range is found');
  assert.ok(shifted < journals * perJournal, `opening shifted ${shifted} ranges`);
  const sorted = [...starts].sort((a, b) => a - b);
  for (const start of [sorted[0], sorted[777], sorted.at(-1)]) {
    assert.deepEqual(await parts.read(start, 256), piece(start));
    assert.deepEqual(parts.missing(start - 10, start + 266), [[start - 10, start], [start + 256, start + 266]]);
  }
  await parts.close();
});

test('the journals an opening finds of its file are merged into one once its reads went quiet; what they held reads the same', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  const size = 1 << 20;
  const file = { url: 'https://host.test/data/visits.h5ad', size, name: 'visits.h5ad', identity: Object.freeze({ kind: 'remote', key: 'url:visits', version: 'census:1' }) };
  const piece = (start, length) => Uint8Array.from({ length }, (_, i) => (start + i * 7) % 251);
  // Earlier visits, a journal each: three small ones, and one far larger than the three together.
  const visits = [[0, 300], [4096, 200], [8192, 100], [65536, 40_000]];
  const catalog = keptCatalog(disk.environment);
  for (const [start, length] of visits) {
    const journal = await openKeptJournal({ parts: file.identity, size }, { environment: disk.environment, tab: 'tab', manifest: { kind: 'parts', size } });
    await journal.appendRange('', start, piece(start, length));
    await journal.close();
    await catalog.update(`${TRANSCODED_DIRECTORY}/${journal.directory}`, record => ({ ...record, cost: { ms: 500 } }));
    journal.release();
  }
  newVisit(disk);
  assert.equal(partsOf(disk).length, 4);
  const large = partsOf(disk).find(item => journalRanges(path.join(disk.root, TRANSCODED_DIRECTORY, item.name)).some(range => range.length === 40_000)).name;

  const replaced = [];
  const parts = keptPartsOf(file, {
    environment: disk.environment,
    tab: 'tab',
    // The page: it holds each journal it is told of, and lets a replaced one go.
    onStore: async ({ directory, state }) => {
      if (state === 'replaced') {
        replaced.push(directory);
        await letGoTranscodedStore(directory, disk.environment);
      } else {
        await holdTranscodedStore(directory, disk.environment);
      }
    },
  });
  // A link that answers at once: quiet is a few milliseconds.
  parts.measuredBy({ timeoutMs: 5 });
  await parts.open();
  assert.deepEqual(new Uint8Array(await parts.read(4096, 200)), piece(4096, 200));
  // This visit fetches a piece of its own: a journal of its own, which a later visit finds.
  parts.keep(20_000, piece(20_000, 50));
  const rangesOf = item => journalRanges(path.join(disk.root, TRANSCODED_DIRECTORY, item.name)).map(range => range.start);
  // Merged, and this visit's own piece written to its journal (a journal is listed before its first range is in it).
  await until(() => partsOf(disk).length === 3 && replaced.length === 3 && partsOf(disk).some(item => rangesOf(item).includes(20_000)), 'the three small journals merged into one, and this visit\'s piece kept');
  assert.ok(partsOf(disk).some(item => item.name === large), 'a journal larger than the others together is left as it is');
  const own = partsOf(disk).find(item => rangesOf(item).includes(20_000)).name;
  const merged = partsOf(disk).find(item => item.name !== large && item.name !== own).name;
  assert.deepEqual(journalRanges(path.join(disk.root, TRANSCODED_DIRECTORY, merged)).map(range => [range.start, range.length]).sort((a, b) => a[0] - b[0]), [[0, 300], [4096, 200], [8192, 100]]);
  const record = await catalog.byPath(`${TRANSCODED_DIRECTORY}/${merged}`);
  assert.deepEqual([record.saves, record.cost.ms], [600, 1500], 'its record says what it holds, and what fetching it again costs');
  assert.deepEqual((await catalog.list()).map(kept => kept.id).sort(), [large, merged, own].sort(), 'the merged journals are forgotten');
  // What they held reads the same, from the merged journal and the one left.
  for (const [start, length] of visits) assert.deepEqual(new Uint8Array(await parts.read(start, length)), piece(start, length));
  assert.deepEqual(parts.missing(0, 9000), [[300, 4096], [4296, 8192], [8292, 9000]]);
  await parts.close();

  // A later visit finds three journals, reads the same, and merges nothing more: each outweighs those smaller than it.
  newVisit(disk);
  const later = keptPartsOf(file, { environment: disk.environment, tab: 'tab' });
  // Quiet at once: the merge is decided on the next turn, and done once the reader's writes are (`flush`).
  later.measuredBy({ timeoutMs: 0 });
  await later.open();
  for (const [start, length] of visits) assert.deepEqual(new Uint8Array(await later.read(start, length)), piece(start, length));
  assert.deepEqual(new Uint8Array(await later.read(20_000, 50)), piece(20_000, 50));
  await new Promise(resolve => setTimeout(resolve, 0));
  await later.flush();
  assert.equal(partsOf(disk).length, 3);
  await later.close();
});

test('the parts of the dataset open now go for what a person made, those being read once they are read: fetched again, and no more kept in that opening; without a network they stay', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  const size = 1 << 20;
  const file = { url: 'https://host.test/data/open.h5ad', size, name: 'open.h5ad', identity: Object.freeze({ kind: 'remote', key: 'url:open', version: 'census:1' }) };
  const piece = (start, length) => Uint8Array.from({ length }, (_, i) => (start + i * 7) % 251);
  const page = disk.environment;
  const worker = disk.as('worker', 'reader');
  const opening = () => keptPartsOf(file, {
    environment: worker,
    tab: 'tab',
    onStore: async ({ directory, state }) => {
      if (state === 'replaced') await letGoTranscodedStore(directory, page);
      else await holdTranscodedStore(directory, page);
    },
  });
  const earlier = opening();
  await earlier.open();
  earlier.keep(0, piece(0, 40_000));
  await earlier.close();
  await until(() => noneWritten(disk), 'the earlier visit kept its part');

  // One journal found and held by the page, one being written by this opening.
  const parts = opening();
  await parts.open();
  for (const { name } of partsOf(disk)) await holdTranscodedStore(name, page);
  parts.keep(50_000, piece(50_000, 100));
  await parts.flush();
  assert.deepEqual([directories(disk).length, parts.missing(0, 50_100)], [2, [[40_000, 50_000]]]);

  const made = () => writeMade(async () => {
    if (directories(disk).length > 0) throw new DOMException('Not enough space.', 'QuotaExceededError');
  }, page);
  const own = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });
  try {
    await assert.rejects(made(), { name: 'QuotaExceededError' });
  } finally {
    Object.defineProperty(globalThis, 'navigator', own);
  }
  assert.deepEqual([directories(disk).length, parts.missing(0, 50_100)], [2, [[40_000, 50_000]]], 'what could not be fetched again stays');

  const reading = parts.read(0, 40_000);
  await made();
  assert.deepEqual(new Uint8Array(await reading), piece(0, 40_000), 'read before it went');
  assert.deepEqual([directories(disk), parts.missing(0, 50_100)], [[], [[0, 50_100]]], 'fetched from the host from now on');
  parts.keep(0, piece(0, 300));
  await parts.flush();
  assert.deepEqual(directories(disk), [], 'no more is kept in this opening');
  await parts.close();
  const next = opening();
  await next.open();
  next.keep(0, piece(0, 300));
  await next.close();
  assert.equal(directories(disk).length, 1, 'the next one keeps as ever');
});

test('journals another tab uses are not merged', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  const size = 1 << 20;
  const file = { url: 'https://host.test/data/shared.h5ad', size, name: 'shared.h5ad', identity: Object.freeze({ kind: 'remote', key: 'url:shared', version: 'census:1' }) };
  for (const start of [0, 4096]) {
    const journal = await openKeptJournal({ parts: file.identity, size }, { environment: disk.environment, tab: 'tab', manifest: { kind: 'parts', size } });
    await journal.appendRange('', start, new Uint8Array(100).fill(start % 255));
    await journal.close();
    journal.release();
  }
  newVisit(disk);
  // Another tab shows the same file: it holds the journals it found.
  const other = keptPartsOf(file, { environment: disk.environment, tab: 'other' });
  await other.open();
  const parts = keptPartsOf(file, { environment: disk.environment, tab: 'tab' });
  // Quiet at once: the merge is decided on the next turn, and done once the reader's writes are (`flush`).
  parts.measuredBy({ timeoutMs: 0 });
  await parts.open();
  await new Promise(resolve => setTimeout(resolve, 0));
  await parts.flush();
  assert.equal(partsOf(disk).length, 2, 'left as they are while another tab reads them');
  assert.deepEqual(new Uint8Array(await other.read(4096, 100)), new Uint8Array(100).fill(4096 % 255));
  await parts.close();
  await other.close();
});

test('parts stamped by other code are removed, never read: the bytes are fetched again, kept again, and exact', async t => {
  const disk = opfsOnDisk();
  t.after(() => disk.cleanup());
  const log = host(t);
  const version = 'census:1';
  const first = await visit(disk, remoteFile(version));
  const fetched = log.bytes;
  const kept = partsOf(disk);
  assert.ok(kept.length > 0 && kept.every(({ manifest }) => manifest.codeFingerprint === KEPT_CODE_FINGERPRINTS.parts), 'each journal is stamped with the code fingerprint of kept parts');
  // The same journals, as other code would have left them.
  for (const { folder, manifest } of kept) writeFileSync(path.join(folder, 'manifest.json'), JSON.stringify({ ...manifest, codeFingerprint: 'other code' }));
  const again = await visit(disk, remoteFile(version));
  assert.deepEqual(again, first, 'exact values');
  assert.ok(log.bytes - fetched >= fetched, `nothing kept by other code is read: every byte is fetched again (${log.bytes - fetched} of ${fetched})`);
  const left = partsOf(disk);
  assert.ok(kept.every(({ name }) => !directories(disk).some(item => item.name === name)), 'the journals of other code are removed');
  assert.ok(left.length > 0 && left.every(({ manifest }) => manifest.codeFingerprint === KEPT_CODE_FINGERPRINTS.parts), 'what was fetched is kept by this code');
  // And serves the next visit.
  const before = log.bytes;
  assert.deepEqual(await visit(disk, remoteFile(version)), first);
  assert.equal(log.bytes - before, 0, 'the next visit downloads nothing');
});

test('reading the open dataset again keeps what is shown only for the same version; a file with no version is the same bytes within its opening only', async t => {
  await import('./helpers/anndata-reader-in-process.mjs');
  const { AnnDataFileSource } = await import('../assets/js/data/anndata-file-source.js');
  const log = host(t);
  const opened = async (file, t2) => {
    const source = new AnnDataFileSource();
    t2.after(() => source._loader?.close());
    await source.loadFile(file);
    return source;
  };
  const sub = k => ({ mode: 'subsample', method: 'blocks', k, seed: 0, blockSize: 10 });

  // A file known by its size alone, read again with more cells within its
  // opening: its store is taken over (no structure read again), and the
  // cells shown stay shown.
  const sized = await opened({ ...remoteFile(`size:${BYTES.length}`) }, t);
  await sized.reopenCells({ cellSubset: sub(100) });
  const before = log.requests;
  const grown = await sized.reopenCells({ cellSubset: sub(200) });
  assert.equal(sized._loader.sameVersion, true, 'the same opening: the same bytes');
  assert.deepEqual(grown.resized, { from: 100, to: 200 }, 'grown in place');
  assert.ok(log.requests - before < 10, `no structure read again (${log.requests - before} requests)`);

  // Its reader worker ended and started again (a page restored from the
  // back/forward cache): the bytes can no longer be told to be the ones
  // shown, so the cells are read anew, not kept beside new values.
  sized._loader._suspend();
  const revived = await sized.reopenCells({ cellSubset: sub(300) });
  assert.equal(sized._loader.sameVersion, false, 'another opening of a file with no version');
  assert.equal(revived.resized, null, 'read anew');
  assert.equal(revived.reordered, false);
});

/**
 * Change one byte of what the host answers, the first `times` answers that
 * hold the bytes named by `where(url, start, end)` (a place in `[start, end)`
 * of what `url` names, or null). `changed`: how many were.
 */
function changedOnTheWay(t, where, times) {
  const answer = globalThis.fetch;
  const state = { changed: 0 };
  globalThis.fetch = async (input, init = {}) => {
    const response = await answer(input, init);
    if (!response.ok || state.changed >= times || (init.method ?? 'GET') === 'HEAD') return response;
    const body = new Uint8Array(await response.arrayBuffer());
    const start = Number(/^bytes (\d+)-/.exec(response.headers.get('Content-Range') ?? 'bytes 0-')[1]);
    const at = where(String(input instanceof Request ? input.url : input), start, start + body.length);
    if (at !== null) {
      body[at - start] ^= 0xff;
      state.changed++;
    }
    return new Response(body, { status: response.status, headers: response.headers });
  };
  t.after(() => { globalThis.fetch = answer; });
  return state;
}

test('bytes changed on their way are read again from the host in place of every copy kept; those broken at the host are told, and nothing kept goes', async t => {
  const zip = new Uint8Array(readFileSync(FOLDER_ZIP));
  const { path: name, compressedSize } = (await openZipArchive(createByteReader(bytesByteSource(zip)))).entries.find(entry => entry.path.endsWith('X/indices/0'));
  /** A byte of the header of one object of a folder: what its codec checks. */
  const ofObject = key => url => (decodeURIComponent(url).endsWith(`/${key}`) ? 5 : null);
  const ofFile = at => (url, start, end) => (at >= start && at < end ? at : null);
  /** The middle of the last chunk of `X/indices` in an HDF5 file: what a read of its last value asks for last. */
  const placeInMatrix = async bytes => {
    const reader = createByteReader(bytesByteSource(bytes));
    let last = 0;
    const indices = (await openHdf5({ ...reader, read: (offset, length, options) => {
      last = offset + Math.floor(length / 2);
      return reader.read(offset, length, options);
    } }, { load: ['X'] })).get('X/indices');
    await indices.read([[indices.shape[0] - 1, indices.shape[0]]]);
    return last;
  };
  const sources = {
    h5ad: { serve: at => host(at), source: { file: remoteFile('census:1') }, piece: ofFile(await placeInMatrix(BYTES)) },
    'zarr.zip': {
      serve: at => host(at, { bytes: () => zip }),
      source: { file: remoteFile('census:1', { url: 'https://host.test/data/lung.zarr.zip', size: zip.length, name: 'lung.zarr.zip' }) },
      // The entry's name stands right before its bytes.
      piece: ofFile(Buffer.from(zip).indexOf(name) + name.length + Math.floor(compressedSize / 2)),
    },
    'zarr folder': { serve: at => folderHost(at), source: { url: FOLDER_URL, name: 'lung.zarr', version: COMMIT }, piece: ofObject('X/indices/0') },
  };
  for (const [label, { serve, source, piece }] of Object.entries(sources)) {
    await t.test(label, async t2 => {
      const log = await serve(t2);
      const asked = () => (Array.isArray(log.requests) ? log.requests.length : log.requests);
      // The page's memory of what its readers fetched, beside this browser's storage.
      const cache = createByteRangeCache({ budgetBytes: 64 * 1024 * 1024 });
      const channel = new MessageChannel();
      const disconnect = cache.connect(channel.port1);
      adoptRangeCachePort(channel.port2);
      t2.after(() => { adoptRangeCachePort(null); disconnect(); });
      let disk;
      /** Nothing kept, in the page or in this browser. */
      const nothingKept = async () => {
        // What the last reader handed the cache is in it by now, and what it let go of is known to the next one.
        await settle();
        cache.clear();
        await settle();
        disk = opfsOnDisk();
        t2.after(disk.cleanup);
      };
      const opened = async () => {
        newVisit(disk);
        const store = await openDatasetStore({ source, fromLink: true }, { decodedChunkCacheBytes: 0, transcoding: { environment: disk.environment, tab: 'tab' } });
        const reader = new AnnDataReader();
        await reader.open(store.root, { format: store.readerFormat, name: store.name, link: store.link, decodedBudget: store.decodedBudget });
        return reader;
      };
      await nothingKept();
      const right = await opened();
      const expected = Array.from(await right.getMatrixColumn('X', 3));
      right.close();
      await settled(disk);

      // Once on its way: read again, and what is kept is what the host holds.
      await nothingKept();
      const once = changedOnTheWay(t2, piece, 1);
      const reader = await opened();
      assert.deepEqual(Array.from(await reader.getMatrixColumn('X', 3)), expected, 'the gene as the host holds it');
      assert.equal(once.changed, 1, 'its bytes were changed on their way');
      const before = asked();
      assert.deepEqual(Array.from(await reader.getMatrixColumn('X', 3)), expected);
      assert.equal(asked(), before, 'read from the copy that took its place');
      reader.close();
      await settled(disk);
      cache.clear();
      const later = await opened();
      assert.deepEqual(Array.from(await later.getMatrixColumn('X', 3)), expected, 'exact on a later visit');
      later.close();
      await settled(disk);

      // Broken at the host itself: told each time, and what else is kept stays.
      await nothingKept();
      changedOnTheWay(t2, piece, Infinity);
      const broken = await opened();
      for (let i = 0; i < 2; i++) await assert.rejects(broken.getMatrixColumn('X', 3), error => ['Hdf5FormatError', 'ZarrFormatError', 'ZipFormatError'].includes(error.name));
      await broken.readObsmColumns('X_umap', [0, 1]);
      broken.close();
      await settled(disk);
      const again = await opened();
      const fetched = asked();
      await again.readObsmColumns('X_umap', [0, 1]);
      assert.equal(asked(), fetched, 'what else was read is kept');
      again.close();
      await settled(disk);
    });
  }
});

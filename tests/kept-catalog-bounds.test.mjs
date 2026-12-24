/**
 * What start-up and an opening ask of this browser's storage does not grow
 * with what is kept in it (`data/kept/catalog.js`, `data/kept/room.js`,
 * `data/anndata/transcode/space.js`): the same walks are made over a
 * storage that keeps ten things and over one that keeps ten thousand, of
 * every kind, and must ask the same of the file system, the database and
 * the locks, call for call:
 *
 * - what the page does about kept data when it idles after its first view;
 * - the opening of a versioned remote file two journals of whose parts are
 *   kept (whether anything is kept at its address, its other versions
 *   forgotten, its journals found);
 * - what the Session panel's Stored line and dialog list;
 * - room made for a write the storage refused;
 * - the mount of five computed results of the open dataset, and a read of
 *   one of them.
 *
 * Two runs are compared; no count is written here. Without it, a walk that
 * opens a file per kept thing comes back unseen, and every dataset that
 * keeps data opens slower the more the browser keeps.
 */
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  TRANSCODED_DIRECTORY, codeFingerprintOf, forgetOtherVersions, keptAtAddress, listKeptStores, openKeptJournal, recordOf,
} from '../assets/js/data/anndata/transcode/space.js';
import { identityDigest, keptAbout, keptManifest } from '../assets/js/data/anndata/transcode/kept-format.js';
import { journalSaid } from '../assets/js/data/anndata/transcode/kept-journal.js';
import { keptCatalog } from '../assets/js/data/kept/catalog.js';
import { collectKept, makeRoom, reconcileNames } from '../assets/js/data/kept/room.js';
import { createComputedStore } from '../assets/js/data/kept/computed-store.js';
import { keptPartsOf } from '../assets/js/data/kept/kept-parts.js';
import { minimalAnnData, openReader } from './helpers/anndata-store.mjs';
import { createLocks, opfsOnDisk } from './helpers/opfs-on-disk.mjs';
import { countingStorage } from './helpers/storage-calls.mjs';

/** The kept things of a storage that are directories on disk; the rest are records alone (`storageKeeping`). */
const ON_DISK = 10;

const FILE = Object.freeze({
  url: 'https://host.test/data/atlas.h5ad', size: 1 << 20, name: 'atlas.h5ad',
  identity: Object.freeze({ kind: 'remote', key: 'url:atlas', version: 'census:2' }),
});

/** What each kind's keeper says of a kept directory, and what it is filed under, for file `n`. */
const KINDS = [
  n => ({ said: { whole: true, objects: [] }, identity: { kind: 'remote', key: `url:other-${n}`, version: 'census:1' } }),
  n => ({ said: { kind: 'download', whole: true, source: `source-${n}` }, identity: { download: { kind: 'remote', key: `url:other-${n}`, version: 'census:1' } } }),
  n => ({ said: journalSaid({ kind: 'parts', source: `source-${n}`, size: 64 }), identity: { parts: { kind: 'remote', key: `url:other-${n}`, version: 'census:1' }, size: 64 } }),
  n => ({ said: { kind: 'column-index', source: `source-${n}` }, identity: { columnIndex: { file: { kind: 'remote', key: `url:other-${n}`, version: 'census:1' }, element: 'X' } } }),
];

/**
 * A storage that keeps `count` things of other files, of every kind, as
 * earlier visits left them. The first ten are directories with their
 * manifests, taken into the catalog as the app takes a directory it finds
 * whole (`reconcileNames`); the rest are their records alone, made as the
 * app makes a record from a manifest (`recordOf`): no walk here may open a
 * file of them, so none is written. Then two journals of `FILE`'s parts,
 * and one of another version of it.
 */
async function storageKeeping(t, count) {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const parent = path.join(disk.root, TRANSCODED_DIRECTORY);
  mkdirSync(parent);
  const catalog = keptCatalog(disk.environment);
  const kept = async n => {
    const { said, identity } = KINDS[n % KINDS.length](n);
    const manifest = await keptManifest({ ...said, about: keptAbout({ name: `other-${n}.h5ad` }) }, identity, {
      codeFingerprint: codeFingerprintOf(said), persistent: true, tab: 'tab', ...(said.journal === true ? {} : { blobs: { 'd.bin': 8 } }),
    });
    return { manifest, directory: `${String(n).padStart(6, '0')}-${(await identityDigest(identity)).slice(0, 12)}` };
  };
  for (let n = 0; n < ON_DISK; n++) {
    const { manifest, directory } = await kept(n);
    mkdirSync(path.join(parent, directory));
    writeFileSync(path.join(parent, directory, 'manifest.json'), JSON.stringify(manifest));
  }
  await reconcileNames(disk.environment);
  assert.equal((await catalog.list()).length, ON_DISK, 'every directory found whole is in the catalog');
  for (let n = ON_DISK; n < count; n++) {
    const { manifest, directory } = await kept(n);
    await catalog.complete(recordOf(directory, manifest, { bytes: 8, now: manifest.createdAt }));
  }
  for (const [start, version] of [[0, 'census:2'], [4096, 'census:2'], [0, 'census:1']]) {
    const journal = await openKeptJournal({ parts: { ...FILE.identity, version }, size: FILE.size }, { environment: disk.environment, tab: 'tab', manifest: { kind: 'parts', size: FILE.size } });
    await journal.appendRange('', start, new Uint8Array(256).fill(3));
    await journal.close();
    journal.release();
  }
  // Five computed results of `FILE`, as its reader kept them: four small ones (kept with their records) and one a file.
  const store = createComputedStore({ identity: FILE.identity, opening: 'tab', environment: disk.environment, betweenPieces: async () => {} });
  const computed = [];
  for (let result = 0; result < 5; result++) {
    const id = String(result).repeat(64);
    const claim = await store.claim(id, '');
    const rows = result === 4 ? 200_000 : CELLS;
    const element = result === 4
      ? await store.put(claim.write, { slot: 'uns', key: 'big', role: 'intermediate', value: { values: { $array: new Float64Array(rows) } } })
      : await store.put(claim.write, { slot: 'obs', key: `computed_${result}`, role: 'final', column: { kind: 'numbers', values: Float32Array.from({ length: rows }, (_, i) => i + result) } });
    await store.finish(claim.write, { recipe: { result }, method: 'bounds' });
    computed.push({ id, code: '', scope: { digest: null }, elements: [{ slot: element.slot, key: element.key, modality: null, about: element.about }] });
  }
  await store.close();
  // A later visit: the page and its workers anew, the same storage.
  disk.environment.navigator.locks = createLocks();
  return { disk, catalog, counted: countingStorage(disk), computed };
}

/** The cells of the dataset the computed results are mounted in. */
const CELLS = 50;

/** The walks, each with what it asked of the storage. */
async function walks(t, count) {
  const { disk, catalog, counted, computed } = await storageKeeping(t, count);
  const { environment } = counted;
  const asked = {};
  // The mount of the dataset's five results, a read of one, and the dataset closed.
  const mounting = await counted.during(async () => {
    const { reader } = await openReader(minimalAnnData({ nObs: CELLS }));
    const store = createComputedStore({ identity: FILE.identity, opening: 'tab', environment, betweenPieces: async () => {} });
    reader.computed = store;
    const snapshot = await reader.mount(computed);
    const field = await reader.getObsField('computed_2');
    reader.close();
    await store.close();
    return { made: snapshot.results.filter(result => result.made).length, first: field.values[0] };
  });
  assert.deepEqual(mounting.result, { made: 5, first: 2 });
  asked.mount = mounting.calls;
  // The names in the storage were compared with the catalog a moment ago (`storageKeeping`): not due again today.
  asked.idle = (await counted.during(() => collectKept(environment))).calls;
  asked.listing = (await counted.during(() => listKeptStores(environment))).calls;
  const opening = await counted.during(async () => {
    const kept = await keptAtAddress({ kind: 'remote', key: FILE.identity.key }, environment);
    const forgotten = await forgetOtherVersions(FILE.identity, environment);
    const parts = keptPartsOf(FILE, { environment, tab: 'tab' });
    await parts.open();
    const bytes = parts.keptBytes();
    await parts.close();
    return { kept, forgotten, bytes };
  });
  assert.deepEqual(opening.result, { kept: true, forgotten: 1, bytes: 512 }, 'the other version forgotten, both journals of this one found');
  asked.opening = opening.calls;
  asked.listingAgain = (await counted.during(() => listKeptStores(environment))).calls;
  const room = await counted.during(() => makeRoom(environment, 1));
  assert.ok(room.result > 0);
  asked.room = room.calls;
  return { asked, disk, catalog, counted };
}

test('start-up, an opening, the Stored listing and room making ask the same of the storage whatever is kept', async t => {
  const { asked: few } = await walks(t, ON_DISK);
  const { asked: many } = await walks(t, 10_000);
  for (const walk of Object.keys(few)) assert.deepEqual(many[walk], few[walk], `${walk}: the same calls with ten thousand things kept as with ten`);
  // And what they ask is of the catalog: the listing opens no file at all.
  assert.deepEqual(few.listing.files, {});
  assert.deepEqual(few.listing.locks, { query: 1 });
});

test('comparing the names in the storage with the catalog lists each place and opens no file of a kept thing', async t => {
  const { disk, catalog, counted } = await walks(t, ON_DISK);
  const names = await counted.during(() => reconcileNames(counted.environment));
  // Names only: a listing a place (and one a dataset's folder of results, removed when it is left empty), never a file.
  assert.deepEqual(Object.keys(names.calls.files).filter(call => ['getFileHandle', 'getFile', 'createSyncAccessHandle', 'createWritable'].includes(call)), []);
  assert.equal(names.calls.files.entries, 3, 'one listing a place that is there, and one of the open dataset\'s folder of results');
  const directories = (await catalog.list()).filter(record => record.path.startsWith(`${TRANSCODED_DIRECTORY}/`));
  assert.equal(readdirSync(path.join(disk.root, TRANSCODED_DIRECTORY)).length, directories.length, 'and they agree');
});

/**
 * A link whose host does not answer opens from what this browser keeps
 * (`assets/js/data/link-copy.js`, `assets/js/data/kept/link-copies.js`):
 *
 * - The version opened last opens unchecked, with no request, whichever way
 *   the link is opened: a file, a store folder read at a commit, a dataset
 *   list and the datasets of it.
 * - Only no answer opens it: a computer offline, a host that cannot be
 *   reached or says nothing, a web page in the host's place. A host's own
 *   answer (401, 403, 404, 5xx, a refusal of other websites) is said as it is.
 * - A read of what is not kept says so, at once, and can be asked again: that
 *   a part is held, nothing, or that the storage gives no answer.
 * - Back online the host is asked once: the same version is read on, another
 *   is never read into the dataset shown, a refusal is said; the dataset
 *   stays open in each.
 * - A file read with a sign-in opens only under that sign-in, and is known
 *   as one from its provider's answer on (`filesReadSignedIn`).
 * - What a reader read can be removed as soon as it left.
 * - Nothing kept says a link's access key.
 */
import {
  browser, computeIn, copyOf, driveOf, geneOf, leave, linkRecords, open, suspend, visited,
} from './helpers/link-host.mjs';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { genesApart, zipped } from './helpers/genes-apart.mjs';
import { holdMachineAtRest } from './helpers/machine-at-rest.mjs';
import { createLocks } from './helpers/opfs-on-disk.mjs';
import { until } from './helpers/until.mjs';
import { keptCatalog } from '../assets/js/data/kept/catalog.js';
import { createComputedStore } from '../assets/js/data/kept/computed-store.js';
import { holdShared } from '../assets/js/data/kept/locks.js';
import { resultCode } from '../assets/js/data/kept/result-code.js';
import { forgetLeft } from '../assets/js/data/kept/room.js';
import { setTabCellSubsetRequest } from '../assets/js/data/cell-subset-policy.js';
import { isChangedOnHost, isExplainedFailure } from '../assets/js/data/data-source.js';
import { filesReadSignedIn, linksOnRecord, noAnswerOf } from '../assets/js/data/link-copy.js';
import { readersLeft } from '../assets/js/data/anndata-reader-client.js';
import { LinkDataSource } from '../assets/js/data/link-source.js';
import { LocalDemoDataSource } from '../assets/js/data/local-demo-source.js';
import { getOpeningProgress } from '../assets/js/data/opening-progress.js';
import { ProviderRegistry } from '../assets/js/data/sources/registry.js';
import { probeHttpResource } from '../assets/js/formats/io/byte-source.js';
import { promiseWithResolvers } from '../assets/js/utils/promise-resolvers.js';
import { storageWaitOf } from '../assets/js/utils/storage-wait.js';
import { listKeptStores, removeKeptStores } from '../assets/js/data/anndata/transcode/space.js';

// Every open cell, and every gene read for all of them: what an opening shows first, and the cells a gene is read for, follow
// what reading costs on this machine as measured, and this file holds what a copy gives back.
setTabCellSubsetRequest({ mode: 'all', genes: 'all' });
const LUNG = new Uint8Array(readFileSync(new URL('./fixtures/gene-read/cellxgene-shaped.h5ad', import.meta.url)));
/** Cells enough that a gene is more than an opening reads beside its first view. */
const CELLS = 60_000;
const atlas = (shift = 0) => genesApart({ cells: CELLS, genes: 12, shift });
const ATLAS = atlas();
const ATLAS_ZIP = await zipped(ATLAS);
const NEW_ATLAS = atlas(100);
const NEW_ATLAS_ZIP = await zipped(NEW_ATLAS);

/** A provider of the folder `atlas.zarr` of `site`'s host, read at the commit its page `commits` names, as GitHub's is. */
const forgeOf = (site, commits) => Object.freeze({
  id: 'forge',
  label: 'Forge',
  capabilities: { folders: true, private: 'none', public: true, versions: false, write: false },
  match: input => input,
  publicValue: value => value,
  async open(value, { signal }) {
    // As GitHub's: without the commit, the folder at its branch.
    const commit = await probeHttpResource(commits, { signal }).then(() => new TextDecoder().decode(site.files.get('/commits').bytes), () => null);
    const url = `${site.origin}/lab/${value}/`;
    const attribution = { title: 'Lab', url };
    return { title: value, attribution, store: { url, name: value, title: 'Atlas of the lab', id: 'atlas', attribution, ...(commit === null ? {} : { version: `commit:${commit}`, key: `forge:${value}` }) } };
  },
});

/** Whether a copy of the link opens while its host answers so; the failure otherwise. */
async function copyOrFailure(url, registry = undefined) {
  try {
    const source = await open(url, registry);
    const copy = copyOf(source);
    source.disconnect();
    return copy === null ? 'the host' : 'the copy';
  } catch (error) {
    return error;
  }
}

/** What a failure to open says of a copy after its own sentence, or null. */
const saidOfCopy = failure => failure.details?.hostFault?.also ?? failure.details?.also ?? null;

test('a file opened before opens offline as it was, with no request, and says what it was not checked against', async t => {
  const site = browser(t);
  const url = site.put('/lung.h5ad', LUNG);
  const before = Date.now();
  const first = await visited(site, url);
  site.now('offline');
  const source = await open(url);
  // The one question of its version is all that was asked.
  const asked = site.requests.length;
  assert.deepEqual(await geneOf(source, 3), first.get(3));
  assert.deepEqual(site.requests.slice(asked), []);
  const copy = copyOf(source);
  assert.equal(copy.state, 'unchecked');
  assert.equal(copy.why, 'offline');
  assert.equal(copy.host, new URL(url).host);
  assert.ok(copy.checkedAt >= before && copy.checkedAt <= Date.now());
  await leave(site, source);
});

test('only no answer opens the copy: a host\'s own answer is said as it is, and the copy stays kept', async t => {
  const site = browser(t);
  const url = site.put('/lung.h5ad', LUNG);
  await visited(site, url);
  for (const answers of ['offline', 'unreachable', 'page', 511]) {
    site.now(answers);
    assert.equal(await copyOrFailure(url), 'the copy', String(answers));
  }
  for (const answers of [401, 403, 404, 410]) {
    site.now(answers);
    const failure = await copyOrFailure(url);
    assert.ok(failure instanceof Error && noAnswerOf(failure) === null, `${answers}: ${failure}`);
  }
  site.now('offline');
  assert.equal(await copyOrFailure(url), 'the copy', 'still kept after the refusals');
});

test('a file held in part opens, and a gene that is not held says so at once, as often as it is asked, until the network is back', async t => {
  const site = browser(t);
  const url = site.put('/atlas.zarr.zip', ATLAS_ZIP);
  await visited(site, url, [2]);
  site.now('offline');
  const source = await open(url);
  assert.equal((await geneOf(source, 2))[0], 2);
  for (let i = 0; i < 2; i++) {
    await assert.rejects(geneOf(source, 9), error => {
      assert.equal(error.code, 'link-copy-part');
      assert.equal(error.message, 'This browser holds only part of atlas, and this computer is offline.');
      assert.ok(isExplainedFailure(error) && !isChangedOnHost(error), 'said as it is, and offered again');
      return true;
    });
  }
  // Nothing else of the dataset is lost by it, nor by its reader's end.
  suspend(source);
  assert.equal((await geneOf(source, 2))[CELLS - 1], 2);
  site.now('up');
  assert.equal((await geneOf(source, 9))[0], 9, 'read on once its host says the version is the same');
  assert.equal(copyOf(source).state, 'same');
  await leave(site, source);
});

/** Who hears that this computer is online again: told by calling each. */
function hearingOnline(t) {
  const online = new Set();
  globalThis.addEventListener = (type, listener, { signal } = {}) => {
    assert.equal(type, 'online');
    online.add(listener);
    signal?.addEventListener('abort', () => online.delete(listener));
  };
  t.after(() => { delete globalThis.addEventListener; });
  return online;
}

test('back online, the host is asked once by itself; the same version is told once and kept as checked now', async t => {
  const online = hearingOnline(t);
  const site = browser(t);
  const url = site.put('/atlas.zarr.zip', ATLAS_ZIP);
  await visited(site, url, [2]);
  const [{ createdAt }] = await linkRecords();
  site.now('offline');
  const source = await open(url);
  const copy = copyOf(source);
  const told = [];
  copy.subscribe(() => told.push([copy.state, copy.checking]));
  site.now('up');
  for (const listener of [...online]) listener();
  for (const listener of [...online]) listener();
  await until(() => copy.state === 'same', 'the version is confirmed');
  assert.deepEqual(told, [['unchecked', true], ['same', false]]);
  await until(async () => (await linkRecords())[0].createdAt > createdAt, 'the link is kept as checked now');
  await leave(site, source);
  assert.equal(online.size, 0, 'a closed dataset asks nothing more');
});

test('a version that changed at its host is told, and no byte of it is read into the dataset shown', async t => {
  const site = browser(t);
  const url = site.put('/atlas.zarr.zip', ATLAS_ZIP, '1');
  await visited(site, url, [2]);
  site.now('offline');
  const source = await open(url);
  site.put('/atlas.zarr.zip', NEW_ATLAS_ZIP, '2');
  site.now('up');
  await assert.rejects(geneOf(source, 9), error => {
    assert.equal(error.code, 'link-copy-changed');
    assert.ok(isChangedOnHost(error), 'asking again in this dataset gives the same answer');
    assert.match(error.message, /^atlas changed at data\d+\.example\.org since this browser kept it\. Open the new version/);
    return true;
  });
  assert.equal(copyOf(source).state, 'changed');
  suspend(source);
  assert.equal((await geneOf(source, 2))[0], 2, 'what is shown stays the version it is');
  await leave(site, source);
  // Opened again, it is the new version, whole.
  const again = await open(url);
  assert.equal(copyOf(again), null);
  assert.equal((await geneOf(again, 2))[0], 102);
  assert.equal((await geneOf(again, 9))[0], 109);
  await leave(site, again);
  site.now('offline');
  const later = await open(url);
  assert.equal((await geneOf(later, 9))[0], 109, 'the copy kept is of the version opened last');
  await leave(site, later);
});

test('a host that refuses the file when it is asked again is said with its own words; the dataset stays open', async t => {
  const site = browser(t);
  const url = site.put('/atlas.zarr.zip', ATLAS_ZIP);
  await visited(site, url, [2]);
  site.now('offline');
  const source = await open(url);
  site.now(404);
  await assert.rejects(geneOf(source, 9), error => {
    assert.equal(error.code, 'link-copy-part');
    assert.match(error.message, /^This browser holds only part of atlas\. .*atlas\.zarr\.zip/);
    return true;
  });
  const copy = copyOf(source);
  assert.deepEqual([copy.state, copy.why], ['unchecked', 'answer']);
  assert.equal((await geneOf(source, 2))[0], 2);
  await leave(site, source);
});

test('a host that says nothing at all opens the copy after a link\'s first answer is overdue; a check of it ends as soon, and its answer, when it comes, is the check', async t => {
  const site = browser(t);
  const url = site.put('/atlas.zarr.zip', ATLAS_ZIP);
  await visited(site, url, [2]);
  site.now('silent');
  const started = performance.now();
  const source = await open(url);
  const waitedMs = performance.now() - started;
  assert.ok(waitedMs >= 2_900, `opened after ${waitedMs} ms`);
  const copy = copyOf(source);
  assert.deepEqual([copy.why, copy.checking], ['silent', false], 'silent for that long: Check may be pressed');
  assert.equal((await geneOf(source, 2))[0], 2);
  await assert.rejects(geneOf(source, 9), { code: 'link-copy-part', message: `This browser holds only part of atlas, and ${copy.host} does not answer.` });
  // The question goes on beside it, once for every read, until a person asks: then anew, and waited for as an opening is.
  const asked = site.requests.length;
  const pressed = performance.now();
  const check = copy.check();
  assert.equal(copy.checking, true);
  await check;
  assert.ok(site.requests.length > asked, 'the host was asked anew');
  const checkedMs = performance.now() - pressed;
  assert.ok(checkedMs >= 2_900, `ended after ${checkedMs} ms`);
  assert.deepEqual([copy.state, copy.why, copy.checking], ['unchecked', 'silent', false], 'ended by the silence, to be pressed again');
  site.now('up');
  await until(() => copy.state === 'same', 'the question was answered');
  assert.equal((await geneOf(source, 9))[0], 9);
  await leave(site, source);
});

/** From now on `site`'s browser gives no answer from its file system: `asked` resolves once it was asked, `answer()` lets it. */
function fileSystemSilent(site) {
  const { storage } = site.disk.environment.navigator;
  const { getDirectory } = storage;
  const asked = promiseWithResolvers();
  const answered = promiseWithResolvers();
  storage.getDirectory = () => {
    asked.resolve();
    return answered.promise.then(() => getDirectory());
  };
  return {
    asked: asked.promise,
    answer() {
      storage.getDirectory = getDirectory;
      answered.resolve();
    },
  };
}

/**
 * Let a silent storage answer (`answer`), and have it waited for as in any
 * other test from then on: a wait made short for the silence would take a busy
 * computer's answer for none.
 */
function answersAgain(answer) {
  holdMachineAtRest();
  answer();
}

test('on a storage slower than an opening waits for, a copy opens once it answers, and is never said to be held only in part', async t => {
  const site = browser(t);
  t.after(() => holdMachineAtRest());
  const url = site.put('/lung.h5ad', LUNG);
  const first = await visited(site, url);
  holdMachineAtRest({ storageAnswerMs: 20 });
  site.now('offline');
  const silent = fileSystemSilent(site);
  const opening = open(url);
  opening.catch(() => {});
  await silent.asked;
  await until(() => storageWaitOf().remaining() === 0, 'the time an opening waits for the storage is over');
  assert.equal(getOpeningProgress().snapshot().step, 'Reading the copy kept in this browser', 'what the person waits for, not the host');
  answersAgain(silent.answer);
  const source = await opening;
  assert.deepEqual(await geneOf(source, 3), first.get(3));
  await leave(site, source);
});

test('a copy whose storage gives no answer opens from its host once that says the version, asked again as it always is', async t => {
  const online = hearingOnline(t);
  const site = browser(t);
  t.after(() => holdMachineAtRest());
  const url = site.put('/lung.h5ad', LUNG);
  const first = await visited(site, url);
  holdMachineAtRest({ storageAnswerMs: 20 });
  site.now('offline');
  const silent = fileSystemSilent(site);
  t.after(() => silent.answer());
  let source = null;
  let failure = null;
  void open(url).then(opened => { source = opened; }, error => { failure = error; });
  await silent.asked;
  await until(() => storageWaitOf().remaining() === 0, 'the time an opening waits for the storage is over');
  const asked = site.requests.length;
  site.now('up');
  assert.equal(site.requests.length, asked, 'nothing is asked of the host before the browser says it is online');
  for (const listener of [...online]) listener();
  await until(() => source !== null || failure !== null, 'the dataset open');
  assert.equal(failure, null);
  assert.equal(copyOf(source).state, 'same');
  assert.deepEqual(await geneOf(source, 3), first.get(3));
  silent.answer();
  await leave(site, source);
});

test('a storage that does not say what is kept is said beside why the host did not answer: never that the copy is gone, nor nothing', async t => {
  const site = browser(t);
  t.after(() => holdMachineAtRest());
  site.ranges = false;
  const url = site.put('/atlas.zarr.zip', ATLAS_ZIP);
  await visited(site, url, [2]);
  holdMachineAtRest({ storageAnswerMs: 100 });
  site.now('offline');
  const unread = /^This browser's storage gives no answer yet/;
  // The record of the link is read, what is kept of its file is not.
  const silent = fileSystemSilent(site);
  assert.match(saidOfCopy(await copyOrFailure(url)) ?? '', unread);
  answersAgain(silent.answer);
  await until(() => storageWaitOf().remaining() > 0, 'the storage is waited for again');
  // Nor is the record.
  holdMachineAtRest({ storageAnswerMs: 100 });
  const answer = site.disk.environment.indexedDB.silence('requests');
  const failure = await copyOrFailure(url);
  assert.equal(failure.code, 'host-offline');
  assert.match(saidOfCopy(failure) ?? '', unread);
  answersAgain(answer);
  await until(() => storageWaitOf().remaining() > 0, 'the storage is waited for again');
  assert.equal(await copyOrFailure(url), 'the copy');
});

test('a copy that is gone is said beside why the host did not answer', async t => {
  const site = browser(t);
  const url = site.put('/lung.h5ad', LUNG);
  await visited(site, url);
  // The browser made room: the parts went, the record of the link did not.
  const records = (await keptCatalog().list()).filter(record => record.kind !== 'link');
  await keptCatalog().remove(records.map(record => record.path));
  site.now('offline');
  const failure = await copyOrFailure(url);
  assert.equal(failure.code, 'host-offline', 'why the host was not asked');
  assert.equal(saidOfCopy(failure), 'This browser no longer keeps a copy of lung.');
  const never = await copyOrFailure(site.put('/never.h5ad', LUNG));
  assert.ok(never instanceof Error);
  assert.equal(saidOfCopy(never), null, 'nothing is said of a link never opened');
});

test('what is kept of a link counts with the copy of its file and goes with the last of it; alone, it is listed by itself', async t => {
  const site = browser(t);
  // Stored by gene: no index of its genes is kept beside it, however long a visit lasts.
  const url = site.put('/atlas.zarr.zip', ATLAS_ZIP);
  await visited(site, url);
  const kinds = async () => (await listKeptStores()).map(item => item.kind);
  const bytesOf = records => records.reduce((sum, record) => sum + record.bytes, 0);
  const records = await keptCatalog().list();
  assert.deepEqual([...new Set(records.map(record => record.kind))].sort(), ['link', 'parts']);
  const [parts, ...others] = await listKeptStores();
  assert.deepEqual([parts.kind, parts.bytes, others], ['parts', bytesOf(records), []], 'one item, both counted');
  // Another thing of the file stays: so does what its link opened.
  const source = await open(url);
  const store = createComputedStore({ identity: source.getAnnDataSource(source.shownId)._loader.identity, opening: 'tab:1', betweenPieces: async () => {} });
  const { write } = await store.claim('c'.repeat(64), resultCode('leiden'));
  await store.put(write, { slot: 'obs', key: 'leiden', role: 'final', column: { kind: 'numbers', values: new Float32Array(4) } });
  await store.finish(write, { recipe: { method: 'leiden' }, method: 'leiden' });
  await store.close();
  await leave(site, source);
  await removeKeptStores([parts.id]);
  assert.deepEqual((await kinds()).sort(), ['computed', 'link']);
  await removeKeptStores((await listKeptStores()).filter(item => item.kind === 'computed').map(item => item.id));
  assert.deepEqual(await kinds(), ['link']);
  await removeKeptStores((await listKeptStores()).map(item => item.id));
  assert.deepEqual(await keptCatalog().list(), []);
  await visited(site, url);
  await removeKeptStores([(await listKeptStores())[0].id]);
  assert.deepEqual(await keptCatalog().list(), []);
  // Removed while another tab reads the copy: that tab keeps all of it, and what the link opened goes with it too.
  await visited(site, url);
  const letGo = await holdShared(navigator.locks, (await keptCatalog().list()).find(record => record.kind === 'parts').path);
  assert.deepEqual(await removeKeptStores(null), { removed: 0, held: 1 });
  assert.deepEqual([...new Set((await keptCatalog().list()).map(record => record.kind))].sort(), ['link', 'parts']);
  await letGo();
  await forgetLeft();
  assert.deepEqual(await keptCatalog().list(), []);
  site.now('offline');
  assert.equal(saidOfCopy(await copyOrFailure(url)), null);
});

test('nothing kept says a link\'s access key, and the link without it opens no copy', async t => {
  const site = browser(t);
  const url = site.put('/lung.h5ad', LUNG);
  const signed = `${url}?X-Amz-Signature=5ecre7&X-Amz-Expires=60&X-Amz-Credential=me`;
  await visited(site, signed);
  const catalog = keptCatalog();
  for (const record of await linkRecords()) {
    const said = JSON.stringify([record, await catalog.entries(record.fileKey, record.id)]);
    assert.doesNotMatch(said, /5ecre7|X-Amz/);
  }
  site.now('offline');
  assert.equal(await copyOrFailure(signed), 'the copy');
  assert.ok(await copyOrFailure(url) instanceof Error, 'the link without its key');
});

test('a file read with a sign-in opens from its copy only under that sign-in', async t => {
  const site = browser(t);
  site.put('/private.zarr.zip', ATLAS_ZIP);
  let connection = 'first';
  const released = [];
  const registry = new ProviderRegistry([driveOf(site, { connection: () => connection, released: name => released.push(name) })]);
  await visited(site, 'drive:private.zarr.zip', [2], registry);
  assert.doesNotMatch(JSON.stringify(await Promise.all((await linkRecords()).map(record => keptCatalog().entries(record.fileKey, record.id)))), /token/i);
  site.now('offline');
  assert.equal(await copyOrFailure('drive:private.zarr.zip', registry), 'the copy');
  connection = null;
  assert.ok(await copyOrFailure('drive:private.zarr.zip', registry) instanceof Error, 'signed out');
  connection = 'second';
  assert.ok(await copyOrFailure('drive:private.zarr.zip', registry) instanceof Error, 'another sign-in');
  connection = 'first';
  const source = await open('drive:private.zarr.zip', registry);
  assert.equal(copyOf(source).host, 'The Drive');
  site.now('up');
  released.length = 0;
  assert.equal((await geneOf(source, 9))[0], 9, 'read on through the access the check answered');
  assert.deepEqual(released, []);
  await leave(site, source);
  assert.deepEqual(released, ['private.zarr.zip'], 'which goes with the dataset');
});

test('a reader that left lets go of all it read: a file, an archive and a folder can each be removed at once, though the page lives on', async t => {
  const site = browser(t);
  site.disk.environment.navigator.locks = createLocks({ lettingGo: () => new Promise(resolve => setImmediate(resolve)) });
  const commits = site.put('/commits', 'one');
  for (const [key, bytes] of ATLAS) site.put(`/lab/atlas.zarr/${key}`, bytes);
  for (const [link, registry, computes = false] of [
    [site.put('/lung.h5ad', LUNG)], [site.put('/atlas.zarr.zip', ATLAS_ZIP)], ['forge:atlas.zarr', new ProviderRegistry([forgeOf(site, commits)])],
    [site.put('/run.h5ad', LUNG), undefined, true],
  ]) {
    const source = await open(link, registry);
    await geneOf(source, 3);
    // A gene of a file stored cell by cell is read through an index, which is kept too, a moment after the gene is read.
    if (link.endsWith('.h5ad')) await until(async () => (await listKeptStores()).some(item => item.kind === 'gene-index'), 'its gene index is kept');
    if (computes) {
      await computeIn(source);
      await computeIn(source, { id: 'd'.repeat(64), whole: false });
    }
    const kept = async () => (await listKeptStores()).filter(item => item.kind === 'parts');
    await until(async () => (await kept()).length === 1, 'its parts are kept');
    assert.equal((await kept())[0].held, 'this-tab', link);
    assert.deepEqual(await removeKeptStores((await kept()).map(item => item.id)), { removed: 0, held: 1 }, `${link}: read by this page`);
    suspend(source);
    await readersLeft();
    // Nor what a run it was at wrote: what is held still is kept whole, and held once, by this page.
    const whole = new Set((await keptCatalog().list()).map(record => record.path));
    assert.deepEqual([...site.disk.environment.navigator.locks.held].filter(([path, { clients }]) => clients.length !== 1 || !whole.has(path)), [], link);
    assert.equal((await kept())[0].held, 'none', link);
    assert.equal((await removeKeptStores((await listKeptStores()).map(item => item.id))).held, 0, link);
    assert.deepEqual(await keptCatalog().list(), [], link);
    source.disconnect();
  }
});

test('a reader that leaves while it keeps a gene index stops, removes what it wrote of it, and has left only then', async t => {
  const site = browser(t);
  const { storage, locks } = site.disk.environment.navigator;
  // The second thing kept of the file, after its parts, is its gene index: the storage makes its folder when the test says.
  const asked = promiseWithResolvers();
  const answer = promiseWithResolvers();
  const made = new Set();
  const root = await storage.getDirectory();
  const keptIn = async (...asking) => {
    const folder = await root.getDirectoryHandle(...asking);
    return {
      ...folder,
      async getDirectoryHandle(name, options) {
        if (options?.create && !made.has(name) && made.add(name).size === 2) {
          asked.resolve(name);
          await answer.promise;
        }
        return folder.getDirectoryHandle(name, options);
      },
    };
  };
  storage.getDirectory = async () => ({ ...root, getDirectoryHandle: keptIn });
  const source = await open(site.put('/lung.h5ad', LUNG));
  await geneOf(source, 3);
  const index = await asked.promise;
  const ofIndex = () => [...locks.held.keys()].filter(name => name.includes(index));
  assert.equal(ofIndex().length, 1, 'held while it is written');
  suspend(source);
  let left = false;
  const leaving = readersLeft().then(() => { left = true; });
  // Turns enough for all else it ends.
  for (let turn = 0; turn < 200; turn++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(left, false, 'not while the index is half written');
  answer.resolve();
  await leaving;
  assert.deepEqual(ofIndex(), []);
  assert.deepEqual((await keptCatalog().list()).filter(record => record.path.includes(index)), []);
  assert.deepEqual(readdirSync(join(site.disk.root, 'cellucid-transcoded')).filter(name => name === index), []);
  source.disconnect();
});

test('an opening with a sign-in is known as one from its provider\'s answer on, though the file then fails to open', async t => {
  const site = browser(t);
  site.put('/private.zarr.zip', ATLAS_ZIP);
  const drive = driveOf(site, { connection: () => 'first' });
  const refusing = { ...drive, open: async (...asked) => {
    const opening = await drive.open(...asked);
    site.now(403);
    return opening;
  } };
  assert.ok(await copyOrFailure('drive:private.zarr.zip', new ProviderRegistry([refusing])) instanceof Error);
  await until(async () => (await filesReadSignedIn(['drive'])).size === 1, 'the sign-in is recorded');
  assert.equal((await filesReadSignedIn(['other'])).size, 0);
});

test('a file its host serves only whole opens from its download; without it, nothing is downloaded and nothing is claimed', async t => {
  const site = browser(t);
  site.ranges = false;
  const url = site.put('/atlas.zarr.zip', ATLAS_ZIP);
  await visited(site, url, [2]);
  site.now('offline');
  const source = await open(url);
  assert.equal((await geneOf(source, 9))[0], 9, 'all of it is held');
  assert.equal(copyOf(source).state, 'unchecked');
  await leave(site, source);
  const downloads = (await keptCatalog().list()).filter(record => record.kind === 'download');
  assert.equal(downloads.length, 1);
  await keptCatalog().remove(downloads.map(record => record.path));
  assert.equal(saidOfCopy(await copyOrFailure(url)), 'This browser no longer keeps a copy of atlas.');
});

test('a store folder opens as the version its provider named last, when the provider cannot be asked for one', async t => {
  const site = browser(t);
  for (const [key, bytes] of ATLAS) site.put(`/lab/atlas.zarr/${key}`, bytes);
  const commits = site.put('/commits', 'one');
  const registry = new ProviderRegistry([forgeOf(site, commits)]);
  await visited(site, 'forge:atlas.zarr', [2], registry);
  site.now('offline');
  const source = await open('forge:atlas.zarr', registry);
  assert.equal((await geneOf(source, 2))[0], 2);
  assert.equal(copyOf(source).host, 'Forge');
  await assert.rejects(geneOf(source, 9), { code: 'link-copy-part', message: 'This browser holds only part of Atlas of the lab, and this computer is offline.' });
  // What was not held is absent for no one: it is there once the host says the same commit.
  site.now('up');
  assert.equal((await geneOf(source, 9))[0], 9);
  await leave(site, source);
});

/** Serve the atlas as a store folder, and a dataset list naming its version. */
function serveList(site, { entries = ATLAS, version = 'one' } = {}) {
  for (const [key, bytes] of entries) site.put(`/samples/atlas.zarr/${key}`, bytes, `${version}-${key}`);
  site.put('/samples/datasets.json', JSON.stringify({
    schema: 2,
    default: 'atlas',
    datasets: [{ id: 'atlas', path: 'atlas.zarr/', name: 'The atlas', version }, { id: 'lung', path: 'lung.h5ad', name: 'Lung' }],
  }), version);
  site.put('/samples/lung.h5ad', LUNG, 'lung');
  return `${site.origin}/samples/`;
}

const linkedFolder = async folder => {
  const source = new LinkDataSource();
  await source.connect(folder);
  return source;
};
for (const [label, openList, openAgain] of [
  ['a linked folder', linkedFolder, (_source, folder) => linkedFolder(folder)],
  ['the samples', async folder => new LocalDemoDataSource(folder, null), source => source.again()],
]) {
  test(`${label}: its dataset list and the datasets of it open from the copy, each checked against the list read again`, async t => {
    const site = browser(t);
    const folder = serveList(site);
    const show = async (source, id) => {
      source.shownId = id;
      await source.getMetadata(id);
      return source;
    };
    const first = await show(await openList(folder), 'atlas');
    await geneOf(first, 2);
    await show(first, 'lung');
    await geneOf(first, 3);
    assert.equal((await first.listDatasets()).length, 2);
    assert.equal(copyOf(first), null);
    await linksOnRecord();
    await leave(site, first);

    site.now('offline');
    const source = await show(await openList(folder), 'atlas');
    const { host } = new URL(folder);
    assert.deepEqual((await source.listDatasets()).map(dataset => dataset.name), ['The atlas', 'Lung'], 'the list says what it said');
    assert.equal((await geneOf(source, 2))[0], 2);
    assert.deepEqual([copyOf(source).state, copyOf(source).host], ['unchecked', host]);
    await assert.rejects(geneOf(source, 9), { code: 'link-copy-part', message: 'This browser holds only part of The atlas, and this computer is offline.' });
    site.now('up');
    assert.equal((await geneOf(source, 9))[0], 9);
    assert.equal(copyOf(source).state, 'same');
    await show(source, 'lung');
    assert.equal(copyOf(source), null, 'opened now, it is its host\'s');
    await leave(site, source);

    // The list names another version of the store.
    site.now('offline');
    const old = await show(await openList(folder), 'atlas');
    assert.equal((await geneOf(old, 9))[0], 9, 'read before');
    serveList(site, { entries: NEW_ATLAS, version: 'two' });
    site.now('up');
    await assert.rejects(geneOf(old, 7), { code: 'link-copy-changed' });
    assert.equal((await geneOf(old, 2))[0], 2);
    // The new version opens beside it, and is its host's.
    const anew = await show(await openAgain(old, folder), 'atlas');
    assert.equal((await geneOf(anew, 7))[0], 107);
    assert.equal(copyOf(anew), null);
    old.disconnect();
    await leave(site, anew);
  });
}

test('what is held of a listed store is said as the storage says it when it is said: a part, no answer, or nothing', async t => {
  const site = browser(t);
  t.after(() => holdMachineAtRest());
  const folder = serveList(site);
  const show = async source => {
    source.shownId = 'atlas';
    await source.getMetadata('atlas');
    return source;
  };
  const first = await show(await linkedFolder(folder));
  await geneOf(first, 2);
  await linksOnRecord();
  await leave(site, first);

  // A storage that is slow while the store opens has answered by the time a gene is chosen.
  site.now('offline');
  const listed = await linkedFolder(folder);
  holdMachineAtRest({ storageAnswerMs: 50 });
  const answer = site.disk.environment.indexedDB.silence('requests');
  const opening = show(listed);
  opening.catch(() => {});
  await until(() => storageWaitOf().remaining() === 0, 'the time an opening waits for the storage is over');
  answersAgain(answer);
  const source = await opening;
  assert.equal((await geneOf(source, 2))[0], 2);
  await assert.rejects(geneOf(source, 9), { code: 'link-copy-part', message: 'This browser holds only part of The atlas, and this computer is offline.' });
  // Nor is a silence said to be a "no" then.
  holdMachineAtRest({ storageAnswerMs: 50 });
  const answerOnceMore = site.disk.environment.indexedDB.silence('requests');
  await assert.rejects(geneOf(source, 9), { code: 'link-copy-unread', message: "This browser's storage gives no answer yet to what it holds of The atlas, and this computer is offline." });
  answersAgain(answerOnceMore);
  await assert.rejects(geneOf(source, 9), { code: 'link-copy-part' });
  await leave(site, source);

  // The browser made room: the list stayed, what was read of the store went.
  await keptCatalog().remove((await keptCatalog().list()).filter(record => record.kind !== 'dataset-list').map(record => record.path));
  await assert.rejects(linkedFolder(folder).then(show), error => {
    assert.equal(error.code, 'link-copy-none');
    assert.match(error.message, /This browser holds no copy of The atlas, and this computer is offline\.$/);
    return true;
  });
});

test('a list does not advise the download of a file while the storage does not say whether it is kept', async t => {
  const site = browser(t);
  t.after(() => holdMachineAtRest());
  site.ranges = false;
  const folder = serveList(site);
  const first = await linkedFolder(folder);
  first.shownId = 'lung';
  await first.getMetadata('lung');
  await linksOnRecord();
  await leave(site, first);

  holdMachineAtRest({ storageAnswerMs: 50 });
  const silent = fileSystemSilent(site);
  const source = await linkedFolder(folder);
  await source.listDatasets();
  const [{ name, error }, ...others] = source.unlistedDatasets();
  assert.deepEqual([name, error.code, others], ['Lung', 'link-copy-unread', []]);
  assert.match(error.message, /serves lung\.h5ad only whole .*This browser's storage gives no answer yet/);
  answersAgain(silent.answer);
  await until(() => storageWaitOf().remaining() > 0, 'the storage is waited for again');
  const again = await linkedFolder(folder);
  assert.deepEqual((await again.listDatasets()).map(dataset => dataset.name), ['The atlas', 'Lung'], 'its download was kept');
  await leave(site, source);
  await leave(site, again);
});

test('a dataset a linked folder lists by its file is kept as only listed until it is opened, from its host or from the copy, and as opened from then on', async t => {
  const site = browser(t);
  const folder = serveList(site);
  const lung = async () => (await listKeptStores()).filter(item => item.name === 'lung.h5ad');
  /** What is said of the dataset after a visit that opened `id`: its name, and whether it was only listed, once that is `listed`. */
  const visit = async (id, listed) => {
    const source = await linkedFolder(folder);
    source.shownId = id;
    await source.getMetadata(id);
    assert.equal((await source.listDatasets()).length, 2);
    await linksOnRecord();
    await leave(site, source);
    // What was read is written as its reader closes, and what an opening says of it beside it: nobody waits for either.
    await until(async () => (await lung())[0]?.kind === 'parts' && (await lung())[0].listed === listed, `it is kept as ${listed ? 'only listed' : 'opened'}`);
    const [{ title }, ...others] = await lung();
    assert.deepEqual([title, others], ['Lung', []]);
  };
  await visit('atlas', true);
  site.now('offline');
  await visit('lung', false);
  site.now('up');
  // Listed again, it stays an opened one.
  await visit('atlas', false);
});

test('what is computed on a copy is of the version it is, and never of the one opened after it', async t => {
  const site = browser(t);
  const url = site.put('/atlas.zarr.zip', ATLAS_ZIP, '1');
  const identityOf = source => source.getAnnDataSource(source.shownId)._loader.identity;
  const first = await open(url);
  const checked = identityOf(first);
  await geneOf(first, 2);
  await linksOnRecord();
  await leave(site, first);
  site.now('offline');
  const source = await open(url);
  assert.deepEqual(identityOf(source), checked, 'filed as the version its host named');
  // A result computed on the copy, kept for its file's later visits.
  const result = 'c'.repeat(64);
  const code = resultCode('leiden');
  const storeOf = opened => createComputedStore({ identity: identityOf(opened), opening: 'tab:1', betweenPieces: async () => {} });
  const store = storeOf(source);
  const { write } = await store.claim(result, code);
  await store.put(write, { slot: 'obs', key: 'leiden', role: 'final', column: { kind: 'numbers', values: new Float32Array(4) } });
  await store.finish(write, { recipe: { method: 'leiden' }, method: 'leiden' });
  site.put('/atlas.zarr.zip', NEW_ATLAS_ZIP, '2');
  site.now('up');
  await copyOf(source).check();
  assert.deepEqual(identityOf(source), checked, 'and stays so once the host names another');
  await store.close();
  const later = storeOf(source);
  assert.deepEqual(Object.keys(await later.claim(result, code)), ['record'], 'the copy\'s next opening finds it');
  await later.close();
  await leave(site, source);
  // The new version is another file to everything kept of it: the result is not its own.
  const again = await open(url);
  assert.notDeepEqual(identityOf(again), checked);
  const own = storeOf(again);
  assert.deepEqual(Object.keys(await own.claim(result, code)), ['write']);
  await own.close();
  await leave(site, again);
});

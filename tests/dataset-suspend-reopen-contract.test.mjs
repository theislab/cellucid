/**
 * A dataset no longer shown keeps only what opens it again: one rule for every source (`data-source-manager.js`):
 *
 * - a source whose dataset is no longer shown suspends it
 *   (`AnnDataFileSource.suspend`): its page caches are cleared, its reader
 *   worker ends with everything it held (store, gene indexes, row pointers,
 *   caches, decode workers); requests under way end as cancellations;
 * - what the dataset is stays: its cells, its identity, its metadata;
 * - its next read reopens the reader with exactly the same cells, from what
 *   this browser keeps of it before the network: a remote file's bytes the
 *   page fetched are not fetched again (the opening checks the file's
 *   version first, one request, as every opening does);
 * - another dataset opening makes every open one give back its rebuildable
 *   caches first (the reader's decoded chunks, latent hold and decode
 *   workers; the adapter's cached copies), keeping what is shown;
 * - whatever starts its reader anew opens it as it was opened, by the same
 *   name; what is asked meanwhile waits for that, and a reader the browser
 *   ended fails what it was asked and leaves nothing open behind it.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { createInProcessAnnDataReaderWorker } from './helpers/anndata-reader-in-process.mjs';
import { createInProcessByteRangeCacheWorker } from './helpers/byte-range-cache-in-process.mjs';
import { AnnDataFileSource } from '../assets/js/data/anndata-file-source.js';
import { AnnDataReaderClient, setAnnDataReaderWorkerFactory } from '../assets/js/data/anndata-reader-client.js';
import { setByteRangeCacheWorkerFactory } from '../assets/js/data/byte-range-cache-client.js';
import { DataSourceManager } from '../assets/js/data/data-source-manager.js';
import { getReadActivityLog } from '../assets/js/data/read-activity-log.js';
import { selectDataset } from './helpers/dataset-selection.mjs';
import { cancel, cancellationKind, isCancellation } from '../assets/js/utils/abort.js';
import { undoLater } from './helpers/teardown.mjs';
import { until } from './helpers/until.mjs';

const BYTES = new Uint8Array(readFileSync(new URL('./fixtures/gene-read/cellxgene-shaped.h5ad', import.meta.url)));
const URL_OF_FILE = 'https://host.test/data/lung.h5ad';

/** A host serving the file with ranges and an ETag: every request counted. */
function host(t) {
  const original = globalThis.fetch;
  const log = { requests: 0, bytes: 0, ranges: [] };
  globalThis.fetch = async (input, init = {}) => {
    if (init.signal?.aborted) throw init.signal.reason;
    const range = new Headers(init.headers ?? {}).get('Range');
    const match = /^bytes=(\d+)-(\d+)$/.exec(range ?? '');
    log.requests++;
    log.ranges.push(`${init.method ?? 'GET'} ${range}`);
    if (match !== null) log.bytes += Math.min(Number(match[2]), BYTES.length - 1) - Number(match[1]) + 1;
    const headers = { ETag: '"v1"', 'Last-Modified': 'Tue, 27 Oct 2026 10:00:00 GMT', 'Accept-Ranges': 'bytes' };
    if (match === null) return new Response(BYTES.slice(), { status: 200, headers: { ...headers, 'Content-Length': String(BYTES.length) } });
    const start = Number(match[1]);
    const end = Math.min(Number(match[2]), BYTES.length - 1);
    return new Response(BYTES.slice(start, end + 1), {
      status: 206,
      headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${BYTES.length}`, 'Content-Length': String(end - start + 1) },
    });
  };
  t.after(() => { globalThis.fetch = original; });
  return log;
}

function quiet(t) {
  const { log, info, debug } = console;
  console.log = () => {};
  console.info = () => {};
  console.debug = () => {};
  t.after(() => Object.assign(console, { log, info, debug }));
}

const remoteFile = () => ({ url: URL_OF_FILE, size: BYTES.length, name: 'lung.h5ad', identity: Object.freeze({ kind: 'remote', key: 'url:lung', version: 'etag:"v1"' }) });
const sub = k => ({ mode: 'subsample', method: 'blocks', k, seed: 0, blockSize: 10 });

test('a suspended dataset ends its reader, keeps what it is, and reopens the same cells from what the page keeps, fetching only its version check', async t => {
  quiet(t);
  const log = host(t);
  const source = new AnnDataFileSource();
  t.after(() => source.clear());
  await source.loadFile(remoteFile());
  await source.reopenCells({ cellSubset: sub(100) });
  const cells = source.getCellSubset();
  const identity = source.getCellIdentity();
  const key = source.getObsFields().fields.find(field => field.kind === 'category')?.key ?? source.getObsFields().fields[0].key;
  const first = await source.getAdapter().getObsFieldData(key);
  const worker = source._loader._worker;
  assert.ok(worker !== null);

  // The bytes the reader fetched reach the page's range cache as messages
  // (`range-cache.js`, `keep`) still queued as the dataset stops being shown
  // in the same task: the channel stays open until the reader has left
  // (`endRangeCachePort`), so none is dropped.
  // A read under way when the dataset stops being shown ends as a cancellation.
  const pending = source._loader._call('getDatasetMetadata');
  source.suspend();
  const stopped = await pending.then(() => null, error => error);
  assert.ok(stopped === null || isCancellation(stopped), `a cancellation, not a failure: ${stopped}`);
  assert.equal(source._loader._worker, null, 'the reader worker ended');
  assert.ok(worker.messages.some(message => message.leave === true), 'asked to leave: what it keeps of its files is completed, then it ends');
  // What the dataset is stays.
  assert.equal(source.getCellSubset(), cells);
  assert.equal(source.getCellIdentity(), identity);
  assert.equal(source.getAdapter()._obsFieldDataCache.size, 0, 'its page caches are cleared');

  // Read again, two reads at once: the reader reopens with exactly the same
  // cells, from the bytes the page kept (`byte-range-cache.js`): nothing is
  // fetched. The read asked while it reopens waits for it.
  const before = { requests: log.requests, bytes: log.bytes };
  const [metadata, again] = await Promise.all([
    source._loader._call('getDatasetMetadata'),
    source.getAdapter().getObsFieldData(key),
  ]);
  assert.ok(metadata !== null);
  assert.ok(source._loader._worker !== null, 'reopened on demand');
  assert.deepEqual(source._loader.cellSubset.kept, cells.kept, 'the same cells');
  assert.deepEqual(new Uint8Array(again.data), new Uint8Array(first.data), 'the same values');
  // One request: the opening's check of the file's version (every opening
  // checks it before any kept byte is used); the obs column, the gene names
  // and the embedding come from what the page kept.
  // That check is explicit: the file's first byte asked of the host, past
  // everything kept, under the validators it was opened with
  // (`kept-parts.js` `confirmFileVersion`), however much of it is kept.
  assert.deepEqual(log.ranges.slice(before.requests), ['GET bytes=0-0'], 'only the version check');
  const settled = { requests: log.requests };
  await source.getAdapter().getObsFieldData(key);
  assert.equal(log.requests, settled.requests, 'reads after it fetch nothing');
});

test('a dataset no longer shown is suspended: one rule for every source', async () => {
  const manager = new DataSourceManager();
  const metadata = id => Object.freeze({
    id, name: id, description: '',
    stats: Object.freeze({ n_cells: 1, n_genes: 0, n_obs_fields: 0, n_categorical_fields: 0, n_continuous_fields: 0, has_connectivity: false, n_edges: null }),
    embeddings: Object.freeze({ default_dimension: 2, defaults: Object.freeze({ '2d': 'X_umap' }), items: Object.freeze({ X_umap: Object.freeze({ label: 'X_umap', dimension: 2, path: 'obsm/0/0-1', source: Object.freeze({ key: 'X_umap', columns: Object.freeze([0, 1]) }) }) }) }),
    obs_fields: Object.freeze([]),
  });
  const calls = [];
  const wrapper = type => ({
    async getMetadata(id) { return metadata(id); },
    getBaseUrl(id) { return `anndata://${id}/`; },
    getType() { return type; },
    getAnnDataSource(id) { return { suspend: () => calls.push(`${type}: suspend ${id}`) }; },
  });
  // Every kind of source: a file from this computer, a link, a served
  // (Python or R) dataset, a notebook's own viewer.
  for (const type of ['local-user', 'link', 'remote', 'jupyter']) manager.registerSource(type, wrapper(type));
  await selectDataset(manager, 'local-user', 'a');
  await selectDataset(manager, 'link', 'b');
  await selectDataset(manager, 'remote', 'c');
  await selectDataset(manager, 'jupyter', 'd');
  assert.deepEqual(calls, [
    'local-user: suspend a',
    'link: suspend b',
    'remote: suspend c',
  ]);
});

test('another dataset opening makes the open ones give back their rebuildable caches first, keeping what is shown', async t => {
  quiet(t);
  host(t);
  const shownSource = new AnnDataFileSource();
  t.after(() => shownSource.clear());
  await shownSource.loadFile(remoteFile());
  const adapter = shownSource.getAdapter();
  adapter._cacheObsFieldData('kept-copy', { values: new Float32Array(10) });
  const released = [];
  const releaseCaches = shownSource._loader.releaseCaches.bind(shownSource._loader);
  shownSource._loader.releaseCaches = (level, reason) => {
    released.push([level, reason]);
    releaseCaches(level, reason);
  };
  const next = new AnnDataFileSource();
  t.after(() => next.clear());
  await next.loadFile(remoteFile());
  assert.deepEqual(released, [['caches', 'another dataset opens']], 'the reader gives back what it rebuilds cheaply');
  assert.equal(adapter._obsFieldDataCache.size, 0, 'the adapter\'s cached copies go');
  assert.ok(shownSource._loader._worker !== null, 'what is shown stays open');
});

/** A page's `window` for the reader client's `pagehide` listener, in place of none (node). */
function pageWindow(t) {
  const target = new EventTarget();
  const had = Object.hasOwn(globalThis, 'window');
  const previous = globalThis.window;
  globalThis.window = target;
  t.after(() => {
    if (had) globalThis.window = previous;
    else delete globalThis.window;
  });
  return {
    hide(persisted) {
      const event = new Event('pagehide');
      event.persisted = persisted;
      target.dispatchEvent(event);
    },
  };
}

test('a page put in the back/forward cache keeps its reader: the reads under way go on, nothing is stopped', async t => {
  quiet(t);
  host(t);
  const source = new AnnDataFileSource();
  t.after(() => source.clear());
  // After the source's own clear is registered: it runs while the window is still there.
  const page = pageWindow(t);
  await source.loadFile(remoteFile());
  const worker = source._loader._worker;
  const pending = source._loader._call('getDatasetMetadata');
  // Frozen with its worker, and maybe restored as it was.
  page.hide(true);
  assert.ok(await pending, 'the read under way answers');
  assert.equal(source._loader._worker, worker, 'the same worker reads on');
  assert.ok(!worker.messages.some(message => message.leave === true), 'it was not asked to leave');
});

test('a page really left ends its reader: reads under way end as page-left cancellations, the next read reopens it', async t => {
  quiet(t);
  host(t);
  const source = new AnnDataFileSource();
  t.after(() => source.clear());
  // After the source's own clear is registered: it runs while the window is still there.
  const page = pageWindow(t);
  await source.loadFile(remoteFile());
  await source.reopenCells({ cellSubset: sub(100) });
  const cells = source.getCellSubset();
  const worker = source._loader._worker;
  const pending = source._loader._call('getDatasetMetadata');
  page.hide(false);
  const ended = await pending.then(() => null, error => error);
  assert.ok(ended === null || cancellationKind(ended) === 'page-left', `nothing failed: ${ended}`);
  assert.ok(worker.messages.some(message => message.leave === true), 'the one way a reader worker ends: asked to leave');
  // Should the page come back after all, the next read reopens the same cells.
  const key = source.getObsFields().fields[0].key;
  assert.ok(await source.getAdapter().getObsFieldData(key));
  assert.deepEqual(source._loader.cellSubset.kept, cells.kept);
});

/** Reader workers that only record what they are sent, each request answered when the test says; by the order they were started. */
function scriptedReaders(t) {
  const workers = [];
  setAnnDataReaderWorkerFactory(() => {
    const listeners = [];
    const worker = {
      onmessage: null,
      onerror: null,
      posted: [],
      terminate() {},
      addEventListener(type, listener) { listeners.push({ type, listener }); },
      postMessage(message) { worker.posted.push(message); },
      asked: method => worker.posted.filter(message => message?.method === method),
      async answer(method, result) {
        await until(() => worker.asked(method).length > 0, `the ${method} request`);
        worker.onmessage({ data: { event: 'started' } });
        worker.onmessage({ data: { id: worker.asked(method).at(-1).id, ...(result instanceof Error ? { error: { name: 'Error', message: result.message } } : { result }) } });
      },
      /** The browser ends it: `startWorker` says so as an `error` of its own. */
      end() {
        const event = Object.assign(new Event('error', { cancelable: true }), { error: Object.assign(new Error('it ended'), { code: 'worker-ended' }) });
        worker.onerror?.(event);
        for (const { type, listener } of listeners) if (type === 'error') listener(event);
      },
    };
    workers.push(worker);
    return worker;
  });
  undoLater(t, () => setAnnDataReaderWorkerFactory(createInProcessAnnDataReaderWorker));
  return workers;
}

const SNAPSHOT = Object.freeze({ name: 'lung.h5ad', format: 'h5ad', layout: 'file', zarrVersion: null, obsKeys: [], conversion: null, sameVersion: true });

/** A client on `workers`, its dataset open under a catalog's name. */
async function openedByName(t, workers) {
  const client = new AnnDataReaderClient();
  undoLater(t, () => client.close());
  const opening = client.open({ file: remoteFile() }, { fromLink: true, title: 'Lung atlas' });
  await until(() => workers.length > 0, 'its reader');
  await workers[0].answer('open', SNAPSHOT);
  await opening;
  return client;
}

test('whatever opens the dataset again asks for it as the first opening did: other cells, and a reader started anew', async t => {
  const workers = scriptedReaders(t);
  const client = await openedByName(t, workers);
  /** What a request says of the dataset, besides its cells and where the bytes are. */
  const said = request => ({ expect: request.args[0].expect, fromLink: request.args[0].fromLink, title: request.args[0].title });
  const first = said(workers[0].asked('open')[0]);
  assert.equal(first.title, 'Lung atlas');
  const other = client.reopenCells({ cellSubset: sub(100) });
  await workers[0].answer('open', SNAPSHOT);
  await other;
  assert.deepEqual(said(workers[0].asked('open')[1]), first, 'with other cells');
  client.suspend();
  const read = client._call('getDatasetMetadata');
  await until(() => workers.length === 2, 'a new reader');
  await workers[1].answer('open', SNAPSHOT);
  await workers[1].answer('getDatasetMetadata', {});
  await read;
  assert.deepEqual(said(workers[1].asked('open')[0]), first, 'by a new reader');
  assert.deepEqual(workers[1].asked('open')[0].args[0].source.file, remoteFile());
});

test('what the person chose of a file of several datasets stands when it is opened again: asked once', async t => {
  const workers = scriptedReaders(t);
  const client = new AnnDataReaderClient();
  undoLater(t, () => client.close());
  const asked = [];
  const answered = async (worker, options) => {
    await until(() => worker.asked('open').length > 0, 'the opening');
    const before = worker.posted.length;
    worker.onmessage({ data: { event: 'choose', request: 7, question: 'Which one should open?', options } });
    await until(() => worker.posted.length > before, 'the answer');
    return worker.posted.at(-1);
  };
  const opening = client.open({ file: remoteFile() }, { choose: async choice => { asked.push(choice.options); return 1; } });
  await until(() => workers.length === 1, 'its reader');
  assert.deepEqual(await answered(workers[0], ['cells', 'nuclei']), { choice: 7, answer: 1 });
  await workers[0].answer('open', { ...SNAPSHOT, dataset: 'nuclei' });
  assert.equal((await opening).dataset, 'nuclei');

  client.suspend();
  const read = client._call('getDatasetMetadata');
  await until(() => workers.length === 2, 'a new reader');
  assert.deepEqual(await answered(workers[1], ['cells', 'nuclei']), { choice: 7, answer: 1 });
  assert.deepEqual(asked, [['cells', 'nuclei']], 'the person is not asked again');
  // Another question (the store holds other datasets now) is asked.
  await answered(workers[1], ['cells', 'nuclei', 'bins']);
  assert.equal(asked.length, 2);
  await workers[1].answer('open', SNAPSHOT);
  await workers[1].answer('getDatasetMetadata', {});
  await read;
});

test('what is asked while the file is opened again waits for it: other cells too, a cancelled read not at all, another file whatever becomes of it', async t => {
  const workers = scriptedReaders(t);
  const client = await openedByName(t, workers);
  client.suspend();
  const read = client._call('getDatasetMetadata');
  await until(() => workers.length === 2, 'a new reader');
  const [, reopening] = workers;
  const cells = client.reopenCells({ cellSubset: sub(100) });
  const stop = new AbortController();
  const given = client._callWith({ signal: stop.signal }, 'listObsKeys');
  cancel(stop, 'user', 'Stopped.');
  assert.equal(cancellationKind(await given.then(() => null, error => error)), 'user', 'answered while the file is still being opened');
  assert.equal(reopening.asked('open').length, 1, 'other cells are asked of a reader that holds the file');
  await reopening.answer('open', SNAPSHOT);
  await until(() => reopening.asked('open').length === 2, 'the other cells');
  assert.equal(reopening.asked('open')[1].args[0].heldSource, true);
  await reopening.answer('open', SNAPSHOT);
  await cells;
  await reopening.answer('getDatasetMetadata', {});
  await read;
  assert.deepEqual(reopening.asked('listObsKeys'), [], 'the cancelled read was never sent');

  // The file cannot be opened again: what reads it fails so, and another file opens.
  client.suspend();
  const failing = client._call('getDatasetMetadata').then(() => null, error => error);
  await until(() => workers.length === 3, 'a reader for the read');
  const another = client.open({ file: { ...remoteFile(), url: 'https://host.test/data/heart.h5ad', name: 'heart.h5ad' } });
  await workers[2].answer('open', new Error('The file is gone.'));
  assert.match((await failing).message, /The file is gone/);
  await until(() => workers.length === 4, 'a reader for the other file');
  await workers[3].answer('open', { ...SNAPSHOT, name: 'heart.h5ad' });
  assert.equal((await another).name, 'heart.h5ad');
});

test('a reader the browser ended fails what it was asked, and the next request starts another; one ended while it left closes its channel to the page\'s bytes', async t => {
  const workers = scriptedReaders(t);
  const cache = [];
  setByteRangeCacheWorkerFactory(() => ({ addEventListener() {}, terminate() {}, postMessage(message) { cache.push(message); } }));
  undoLater(t, () => setByteRangeCacheWorkerFactory(createInProcessByteRangeCacheWorker));
  const client = await openedByName(t, workers);
  const read = client._call('getDatasetMetadata').then(() => null, error => error);
  await until(() => workers[0].asked('getDatasetMetadata').length === 1, 'the read');
  // What it reported of the read ends with it: whoever shows the read shows no work nobody does.
  const log = getReadActivityLog();
  const reported = () => {
    log.flush();
    return log.entries().map(activity => activity.label);
  };
  workers[0].onmessage({
    data: {
      event: 'activity', id: 1, label: 'obs', status: 'running', bytesFetched: 0, decodedBytes: 0, chunksDecoded: 0, requests: 0,
      elapsedMs: 0, bytesTotal: null, detail: null,
    },
  });
  assert.deepEqual(reported(), ['obs']);
  workers[0].end();
  assert.equal((await read).code, 'reader-stopped');
  assert.deepEqual(reported(), []);
  const again = client._call('getDatasetMetadata');
  await until(() => workers.length === 2, 'a new reader');
  await workers[1].answer('open', SNAPSHOT);
  await workers[1].answer('getDatasetMetadata', { asked: 'again' });
  assert.deepEqual(await again, { asked: 'again' });

  // The two readers' channels: the page may have others open, of readers before these.
  const connected = cache.filter(message => message.connect !== undefined).map(message => message.connect).slice(-2);
  const closed = () => cache.filter(message => message.disconnect !== undefined).map(message => message.disconnect);
  client.suspend();
  assert.ok(workers[1].posted.some(message => message.leave === true));
  assert.deepEqual(closed(), connected.slice(0, 1), 'open while it leaves: its last ranges are on their way');
  workers[1].end();
  assert.deepEqual(closed(), connected);
});

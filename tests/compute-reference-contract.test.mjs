/**
 * A reference: a dataset a computation maps onto, named as `dataset.open`
 * names one and read by a reader of its own beside the shown dataset
 * (`app/compute/reference.js`). Its opening is the page's in nothing (the
 * read activity log, the next opening's cells, the host's link, the
 * download concurrency, the spare worker), holders share one reader and
 * the last release closes it, a cancel stops an opening and closes its
 * half-open reader, and every kind of name becomes what the reader opens
 * through the function the page's own opening uses: a sample, a link, a
 * dataset a Cellucid server serves, a file of this computer. Its bytes,
 * a file downloaded whole included, count in a Transfers entry of its own.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  AnnDataReaderClient,
  prewarmAnnDataReaderWorker,
  releaseSpareAnnDataReaderWorker,
  setAnnDataReaderWorkerFactory,
} from '../assets/js/data/anndata-reader-client.js';
import { createInProcessAnnDataReaderWorker } from './helpers/anndata-reader-in-process.mjs';
import { createReferences, referenceCellsRequestOf } from '../assets/js/app/compute/reference.js';
import { datasetNaming } from '../assets/js/app/ui/modules/dataset-open-action.js';
import { keepLocalFile } from '../assets/js/app/library/local-file-handles.js';
import { TransferLog, getTransferLog } from '../assets/js/data/transfer-log.js';
import { getReadActivityLog } from '../assets/js/data/read-activity-log.js';
import { resetCellSubsetRequests, setNextCellSubsetRequest, takeCellSubsetRequest } from '../assets/js/data/cell-subset-policy.js';
import { FetchScheduler, setSourceRequestConcurrency } from '../assets/js/data/fetch-scheduler.js';
import { REMOTE_POLICY } from '../assets/js/formats/io/byte-source.js';
import { memoryReport } from '../assets/js/data/memory-budget.js';
import { awaitPerson } from '../assets/js/utils/person-wait.js';
import { cancelled, isCancellation } from '../assets/js/utils/abort.js';
import { until } from './helpers/until.mjs';
import { SERVER, installServer, servedStore } from './helpers/served-anndata-server.mjs';
import { opfsOnDisk } from './helpers/opfs-on-disk.mjs';
import { zippedStoreEntries } from './helpers/zarr-corpus.mjs';

const FIXTURE = new URL('./browser/fixtures/data-mapping-full.h5ad', import.meta.url);
const T0 = 1_700_000_000_000;
const fixtureFile = async (name = 'data-mapping-full.h5ad') => new File([await readFile(FIXTURE)], name, { lastModified: T0 });

function entry(id, name, source, storage = null) {
  const record = { id, name, source, link: null, storage, cells: 100, genes: 10, openCells: null, firstOpenedAt: 1, lastOpenedAt: 2, openCount: 1 };
  return { ...record, ways: [record] };
}

const MINE = Object.freeze([
  entry('id-retina', 'Retina atlas', { kind: 'file', dataset: 'local:retina', name: 'data-mapping-full.h5ad' }, { layout: 'file', bytes: null }),
  entry('id-lung', 'My lung atlas', { kind: 'link', dataset: 'lung', locator: 'https://example.org/atlases/' }),
  entry('id-served', 'Served atlas', { kind: 'remote', dataset: 'atlas', url: SERVER }),
]);
const notALink = text => (/^https?:\/\//.test(text) ? null : `Cellucid does not recognize "${text}".`);

/** Every reader worker made while the test runs. */
function workers(t) {
  const made = [];
  setAnnDataReaderWorkerFactory(() => {
    const worker = createInProcessAnnDataReaderWorker();
    made.push(worker);
    return worker;
  });
  t.after(() => setAnnDataReaderWorkerFactory(() => createInProcessAnnDataReaderWorker()));
  return made;
}

/** A browser window as the page sees it: Chromium keeps handles of files, Firefox and Safari do not. */
function browserView(engine) {
  return engine === 'chromium'
    ? { showOpenFilePicker() {}, showDirectoryPicker() {}, indexedDB: {}, get top() { return this; } }
    : { indexedDB: {}, get top() { return this; } };
}

function mapStore() {
  const map = new Map();
  return {
    get: async key => map.get(key),
    put: async (key, value) => { map.set(key, value); },
    delete: async key => { map.delete(key); },
    entries: async () => [...map].map(([key, value]) => ({ key, value })),
  };
}

/** The naming of a page with one sample, `MINE`, and a sample catalog answering `readerSourceOf` itself. */
function naming({ engine = 'firefox', handleStore = mapStore(), host = null, sampleSource = async (id, options) => ({ sample: id, options }) } = {}) {
  const dataSourceManager = {
    getSource: type => (type === 'jupyter' ? host : null),
    sampleSource: () => ({ readerSourceOf: sampleSource, isAvailable: async () => true, listDatasets: async () => [{ id: 'pancreas', name: 'Pancreatic endocrinogenesis', stats: { n_cells: 3696, n_genes: null }, dimensions: [2] }] }),
    getCurrentSourceType: () => null,
  };
  return datasetNaming({ dataSourceManager, datasetControls: { keptLocalFile: async () => null }, listMine: async () => MINE, view: browserView(engine), handleStore });
}

/** The page's references over `named`, their Transfers log its own. */
function referencesOf(named, { readerSourceOf = named.readerSourceOf, makeClient, transfers = new TransferLog({ console: null }) } = {}) {
  return createReferences({
    samples: named.samples, mine: named.mine, linkProblem: notALink, atPath: named.atPath, readerSourceOf, transfers,
    publicFormOf: text => text, ...(makeClient === undefined ? {} : { makeClient }),
  });
}

test('a reference opens beside the page and is the page\'s in nothing: its log, its next cells, its concurrency, its spare worker', async t => {
  const made = workers(t);
  prewarmAnnDataReaderWorker();
  const spare = made[0];
  t.after(() => releaseSpareAnnDataReaderWorker());
  // The page's state a reference must leave as it is.
  const log = getReadActivityLog();
  log.record({ id: 990_001, status: 'running', kind: 'open', label: 'the page\'s opening', requests: 1, bytesFetched: 1, decodedBytes: 0, elapsedMs: 0 });
  t.after(() => log.clear());
  const next = setNextCellSubsetRequest({ mode: 'all' });
  t.after(() => resetCellSubsetRequests());
  setSourceRequestConcurrency(1);
  const scheduler = new FetchScheduler();
  t.after(() => {
    scheduler.close(cancelled('closed', 'The test ended.'));
    setSourceRequestConcurrency(REMOTE_POLICY.concurrency);
  });
  for (const key of ['a', 'b', 'c']) scheduler.run({ key, priority: 'bulk', start: () => new Promise(() => {}) }).catch(() => {});
  assert.equal(scheduler.stats.backgroundInFlight, 1);
  const transfers = new TransferLog({ console: null });
  const url = 'https://example.org/retina.h5ad';
  transfers.begin({ key: url, label: 'the page\'s dataset', why: 'shown' });

  // Firefox: the file the person picked for the dataset of My datasets is held for the tab.
  const named = naming({ engine: 'firefox' });
  const references = referencesOf(named, {
    transfers,
    readerSourceOf: async (resolved, options) => ({ ...await named.readerSourceOf(resolved, options), transfer: { key: url, why: 'a reference', mode: 'in-place', total: null } }),
  });
  await assert.rejects(references.acquire({ reference: 'Retina atlas' }), error => error.code === 'dataset-file-permission');
  assert.equal(await references.held({ reference: 'Retina atlas' }), false);
  await references.hold(await fixtureFile(), { reference: 'Retina atlas' });
  assert.equal(await references.held({ reference: 'Retina atlas' }), true);
  const changes = [];
  references.onChanged(change => changes.push(change));
  const lease = await references.acquire({ reference: 'Retina atlas' });

  // Its worker is its own; the spare waits for the page's next opening.
  assert.equal(made.length, 2);
  assert.equal(spare.terminated, false);
  const opening = made[1].messages.find(message => message.method === 'open');
  assert.equal(opening.args[0].hostLink, null, 'it sizes its reads from what it measures itself');
  assert.deepEqual(log.entries().map(activity => activity.id), [990_001], 'the page\'s read activity is not cleared, and the reference\'s is not in it');
  assert.equal(takeCellSubsetRequest(), next, 'the next opening\'s cells are still the next opening\'s');
  assert.equal(scheduler.stats.backgroundInFlight, 1, 'the page\'s download concurrency is the page\'s');
  // Its reads count into an entry of its own; the page's of the same file stays.
  const entries = transfers.entries();
  assert.deepEqual(entries.map(each => [each.label, each.status]), [['Reference: Retina atlas', 'active'], ['the page\'s dataset', 'active']]);
  // The memory budget counts its worker under its own name.
  made[1].onmessage({ data: { event: 'memory', working: { arrays: 4096 } } });
  const parts = Object.entries(memoryReport().workingSet).filter(([part]) => /^reference-\d+: arrays$/.test(part));
  assert.deepEqual(parts.map(([, bytes]) => bytes), [4096]);

  // What it is: the dataset My datasets names, its version its file's.
  assert.equal(lease.identity.id, 'local:retina');
  assert.equal(lease.identity.persists, true);
  assert.match(lease.identity.version, /^[0-9a-f]{64}$/);
  assert.match(lease.digest, /^[0-9a-f]{64}$/);
  assert.equal(lease.title, 'Retina atlas');
  const { description } = lease;
  assert.equal(description.nObs, lease.client.nObs);
  assert.equal(description.cellSubset, null);
  assert.ok(description.fields.length > 0 && description.fields.every(field => typeof field.key === 'string'));
  assert.ok(description.keys.obsm.length > 0);
  assert.deepEqual(description.keys.obs, lease.client.obsKeys);
  assert.ok(Object.isFrozen(description) && Object.isFrozen(description.keys.obs));
  assert.deepEqual(changes, [{ key: lease.key, state: 'open' }]);

  lease.release();
  await until(() => made[1].terminated, 'the last release ends the reference\'s worker');
  assert.equal(spare.terminated, false, 'the spare is not ended with it');
  assert.equal(transfers.entries().find(each => each.label === 'Reference: Retina atlas').status, 'closed');
  assert.equal(Object.keys(memoryReport().workingSet).some(part => part.startsWith('reference-')), false);
  assert.deepEqual(changes.at(-1), { key: lease.key, state: 'closed' });
});

test('holders of one reference share one reader; each releases once and the last release closes it; another share is another reader', async t => {
  const made = workers(t);
  const named = naming();
  const references = referencesOf(named);
  await references.hold(await fixtureFile(), { reference: 'retina atlas' });
  const [a, b] = await Promise.all([references.acquire({ reference: 'Retina atlas' }), references.acquire({ reference: 'retina atlas' })]);
  assert.equal(a.client, b.client);
  assert.equal(made.length, 1);
  assert.deepEqual(references.open().map(each => each.holders), [2]);
  const peeked = await references.peek({ reference: 'Retina atlas' });
  assert.equal(peeked.client, a.client);
  peeked.release();
  const scope = await a.scopeOf(new Uint32Array([0, 1, 2]));
  assert.equal(scope.n, 3);
  a.release();
  a.release();
  assert.equal(a.released, true);
  assert.equal(b.client.isOpen, true, 'the other holder still reads it');
  assert.deepEqual(references.open().map(each => each.holders), [1]);
  b.release();
  assert.equal(b.client.isOpen, false);
  assert.deepEqual(references.open(), []);
  assert.equal(await references.peek({ reference: 'Retina atlas' }), null, 'a peek opens nothing');

  const share = await references.acquire({ reference: 'Retina atlas', reference_cells: 0.5 });
  t.after(() => share.release());
  assert.equal(made.length, 2, 'half of its cells is a reader of its own');
  assert.ok(share.description.nObs < share.description.nObsTotal);
  assert.equal(share.description.cellSubset.k, share.description.nObs);
  assert.deepEqual(referenceCellsRequestOf(null), { mode: 'all' });
  assert.throws(() => referenceCellsRequestOf(0), error => error.code === 'reference-cells-count');
});

test('the page keeps the last reference a run mapped onto open, one at a time, its reader counted in the page\'s memory; it lets it go when the dataset open changes, when another reference is opened, or when the person lets it go', async t => {
  const made = workers(t);
  const transfers = new TransferLog({ console: null });
  const named = naming();
  // Read as over a link: its reads have a Transfers entry of their own.
  const references = referencesOf(named, {
    transfers,
    readerSourceOf: async (resolved, options) => ({ ...await named.readerSourceOf(resolved, options), transfer: { key: 'https://example.org/retina.h5ad', why: 'a reference', mode: 'in-place', total: null } }),
  });
  await references.hold(await fixtureFile(), { reference: 'Retina atlas' });
  const changes = [];
  references.onChanged(change => changes.push(change.state));
  const readerParts = () => Object.keys(memoryReport().workingSet).filter(part => part.startsWith('reference-'));
  /** A run's lease of the reference, kept by the page for `dataset` once its results are made, then released. */
  const mapped = async (params, dataset) => {
    const lease = await references.acquire(params);
    references.keepLast(lease, { dataset });
    lease.release();
    return lease;
  };

  // Kept past the run's release: the next run's lease reads the same reader, its worker counted in the page's memory.
  const first = await mapped({ reference: 'Retina atlas' }, 'he');
  assert.equal(first.client.isOpen, true);
  assert.deepEqual(references.kept(), { key: first.key, title: 'Retina atlas', cells: first.description.nObs });
  assert.equal(transfers.entries().find(each => each.label === 'Reference: Retina atlas').status, 'active', 'its Transfers entry stays open');
  made.at(-1).onmessage({ data: { event: 'memory', working: { arrays: 2048 } } });
  assert.equal(readerParts().length, 1);
  const again = await references.acquire({ reference: 'Retina atlas' });
  assert.equal(again.client, first.client, 'a later mapping reads the reader kept');
  references.keepLast(again, { dataset: 'he' });
  again.release();
  assert.equal(made.length, 1);
  assert.deepEqual(references.open().map(each => each.holders), [1], 'kept once, whatever the runs');

  // The same dataset open again keeps it; another dataset lets it go, and its reader closes.
  references.forDataset('he');
  assert.equal(first.client.isOpen, true);
  references.forDataset('lung');
  assert.equal(references.kept(), null);
  assert.equal(first.client.isOpen, false);
  await until(() => readerParts().length === 0, 'its reader is no longer counted');

  // Another reference opened lets the kept one go, whoever opens it (a form, a run).
  const second = await mapped({ reference: 'Retina atlas' }, 'he');
  const share = await references.acquire({ reference: 'Retina atlas', reference_cells: 0.5 });
  t.after(() => share.release());
  assert.equal(references.kept(), null);
  assert.equal(second.client.isOpen, false);

  // The person lets it go: closed once no other holder reads it.
  const third = await mapped({ reference: 'Retina atlas', reference_cells: 0.5 }, 'he');
  assert.equal(third.client, share.client);
  references.letGo();
  assert.equal(references.kept(), null);
  assert.equal(share.client.isOpen, true, 'a holder still reading it keeps it open');
  assert.deepEqual(changes.filter(state => state === 'kept' || state === 'let-go'), ['kept', 'let-go', 'kept', 'let-go', 'kept', 'let-go']);
});

test('a table of a linked store of several is a reference of its own, under the id and the name the page opens it by', async t => {
  workers(t);
  const written = await zippedStoreEntries(fileURLToPath(new URL('./fixtures/spatialdata/spatialdata-0.9.1.zip', import.meta.url)));
  const file = new File([written.get('bins.zarr.zip')], 'bins.zarr.zip', { lastModified: T0 });
  const references = referencesOf(naming(), {
    readerSourceOf: async () => ({ source: { file }, expect: null, fromLink: true, datasetId: null, defaultDatasetId: 'url:bins', title: 'Slide 7', transfer: null, resources: [] }),
  });
  const opened = [];
  for (const table of [0, 1]) {
    const lease = await references.acquire({ reference: 'Pancreas' }, { choose: async () => table });
    opened.push([lease.identity.id, lease.title, lease.description.title]);
    lease.release();
    await until(() => references.open().length === 0, 'the reference closes');
  }
  assert.deepEqual(opened, ['square_008um', 'square_016um'].map(table => [`url:bins_${table}`, `Slide 7 ${table}`, `Slide 7 ${table}`]));
});

test('a holder that stops waiting leaves the opening; when none waits, it stops and its half-open reader closes', async () => {
  const clients = [];
  const makeClient = () => {
    let fail;
    const client = {
      closed: false,
      open: () => new Promise((_, reject) => { fail = reject; }),
      close() {
        client.closed = true;
        fail?.(cancelled('closed', 'The reader was closed.'));
      },
    };
    clients.push(client);
    return client;
  };
  const named = naming();
  const references = referencesOf(named, {
    makeClient,
    readerSourceOf: async () => ({ source: { file: null }, expect: null, fromLink: false, datasetId: 'x', defaultDatasetId: null, title: 'X', transfer: null, resources: [] }),
  });
  const first = new AbortController();
  const second = new AbortController();
  const one = references.acquire({ reference: 'Pancreas' }, { signal: first.signal });
  const two = references.acquire({ reference: 'Pancreas' }, { signal: second.signal });
  await until(() => clients.length === 1, 'the reader opens');
  first.abort(cancelled('user', 'Stopped.'));
  await assert.rejects(one, isCancellation);
  assert.equal(clients[0].closed, false, 'another holder still waits for it');
  second.abort(cancelled('user', 'Stopped.'));
  await assert.rejects(two, isCancellation);
  assert.equal(clients[0].closed, true);
  // Nothing is kept of it: the next holder opens it again.
  const again = new AbortController();
  const three = references.acquire({ reference: 'Pancreas' }, { signal: again.signal });
  await until(() => clients.length === 2, 'it opens again');
  again.abort(cancelled('user', 'Stopped.'));
  await assert.rejects(three, isCancellation);
});

test('what an opening asks the person is the asking run\'s wait on them; a refusal reaches every holder and keeps nothing', async () => {
  const waits = [];
  const waitOnPerson = answer => { waits.push(answer); return answer; };
  const named = naming();
  let reads = 0;
  const references = referencesOf(named, {
    readerSourceOf: async () => {
      reads += 1;
      // A sign-in window, as a provider asks it.
      await awaitPerson(Promise.resolve('signed in'));
      throw new Error('The file is not one Cellucid reads.');
    },
  });
  const [one, two] = await Promise.allSettled([
    references.acquire({ reference: 'Pancreas' }, { waitOnPerson }),
    references.acquire({ reference: 'Pancreas' }),
  ]);
  assert.equal(waits.length, 1);
  assert.equal(one.reason.message, 'The file is not one Cellucid reads.');
  assert.equal(two.reason, one.reason);
  assert.equal(reads, 1);
  await assert.rejects(references.acquire({ reference: 'Pancreas' }));
  assert.equal(reads, 2, 'a failed opening is not kept');
  await assert.rejects(references.acquire({ reference: 'no such dataset' }), error => error.code === 'no-such-dataset');
});

test('each kind of name becomes what the reader opens, through the function the page\'s opening uses', async () => {
  // A sample: the page's sample catalog.
  const asked = [];
  const named = naming({ sampleSource: async (id, options) => { asked.push(id); return { sample: id, options }; } });
  const counting = { begin() {}, keyOf: url => url };
  const heard = [];
  const { options } = await named.readerSourceOf({ kind: 'sample', sample: { id: 'pancreas' } }, { counting, progress: { notice: text => heard.push(text) } });
  assert.deepEqual(asked, ['pancreas']);
  // A whole download of it is counted and said as its reader's, never in the page's opening.
  assert.equal(options.counting, counting);
  options.opening.notice('Downloaded whole.');
  options.opening.step('Downloading.');
  assert.deepEqual(heard, ['Downloaded whole.']);
  const silent = (await named.readerSourceOf({ kind: 'sample', sample: { id: 'pancreas' } })).options.opening;
  assert.notEqual(silent, null, 'with no one to hear it, still not the page\'s opening progress');
  // A server is asked only under a signal that stops it.
  await assert.rejects(named.readerSourceOf({ kind: 'my-datasets', entry: MINE[2] }), { code: 'abort-signal' });

  // A file of this computer, Firefox and Safari: only the file the person picked, and only that file.
  await assert.rejects(named.readerSourceOf({ kind: 'my-datasets', entry: MINE[0] }), error => error.code === 'dataset-file-permission');
  await assert.rejects(named.readerSourceOf({ kind: 'my-datasets', entry: MINE[0] }, { picked: [await fixtureFile('other.h5ad')] }),
    error => error.code === 'dataset-file-other-picked');
  const picked = await fixtureFile();
  const read = await named.readerSourceOf({ kind: 'my-datasets', entry: MINE[0] }, { picked: [picked] });
  assert.equal(read.source.file, picked);
  assert.deepEqual([read.datasetId, read.fromLink, read.transfer, read.title], ['local:retina', false, null, 'Retina atlas']);

  // Chromium: read again through the handle it kept; leave not given is asked of the person only.
  const handleStore = mapStore();
  const handle = { kind: 'file', name: picked.name, state: 'prompt', requests: 0,
    async queryPermission() { return handle.state; },
    async requestPermission() { handle.requests += 1; handle.state = 'granted'; return 'granted'; },
    getFile: async () => picked };
  await keepLocalFile('local:retina', { handle, files: [picked], kind: 'file' }, handleStore);
  const chromium = naming({ engine: 'chromium', handleStore });
  await assert.rejects(chromium.readerSourceOf({ kind: 'my-datasets', entry: MINE[0] }, { origin: 'agent' }), error => error.code === 'dataset-file-person-only');
  assert.equal(handle.requests, 0);
  const waits = [];
  const again = await chromium.readerSourceOf({ kind: 'my-datasets', entry: MINE[0] }, { origin: 'user', waitOnPerson: answer => { waits.push(answer); return answer; } });
  assert.equal(again.source.file, picked);
  assert.deepEqual([handle.requests, waits.length], [1, 1]);
});

test('a link, and a dataset of My datasets by link, open as the address bar opens them', async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const bytes = new Uint8Array(await readFile(FIXTURE));
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/catalog.json') || url.pathname.endsWith('/datasets.json')) {
      return new Response(JSON.stringify({
        schema: 2, default: 'heart', datasets: [{ id: 'lung', name: 'Lung', path: 'lung.h5ad' }, { id: 'heart', name: 'Heart', path: 'heart.h5ad' }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if ((init.method ?? 'GET') === 'HEAD') return new Response(null, { status: 200, headers: { 'Content-Length': String(bytes.length) } });
    const range = /bytes=(\d+)-(\d+)/.exec(new Headers(init.headers ?? {}).get('Range') ?? '');
    if (range === null) return new Response(bytes, { status: 200, headers: { 'Content-Length': String(bytes.length) } });
    const start = Number(range[1]);
    const end = Math.min(bytes.length - 1, Number(range[2]));
    return new Response(bytes.slice(start, end + 1), { status: 206, headers: { 'Content-Range': `bytes ${start}-${end}/${bytes.length}` } });
  };
  const named = naming();
  const link = await named.readerSourceOf({ kind: 'link', value: 'https://example.org/cells.h5ad' });
  assert.equal(link.fromLink, true);
  assert.equal(link.source.file.url, 'https://example.org/cells.h5ad');
  assert.equal(link.transfer.key, 'https://example.org/cells.h5ad');
  assert.equal(typeof link.explain, 'function');
  // My datasets' dataset of a catalog link: the one it keeps, not the catalog's default.
  const mine = await named.readerSourceOf({ kind: 'my-datasets', entry: MINE[1] });
  assert.equal(mine.datasetId, 'lung');
  assert.equal(mine.source.file.url, 'https://example.org/atlases/lung.h5ad');
});

test('a dataset a Cellucid server serves opens as a reference, from My datasets or by the server\'s address, read in place as the server declares it', async t => {
  workers(t);
  const store = await servedStore('file');
  store.dataset = { id: 'atlas', name: 'Served atlas' };
  const requests = installServer(t, store);
  // The log the reader's own reads are counted in.
  const transfers = getTransferLog();
  const url = `${SERVER}/${store.file.url}`;
  // The page shows the same served file: its entry is its own.
  const page = transfers.begin({ key: url, label: 'the page\'s dataset', why: 'shown' });
  t.after(() => transfers.finish(page));
  const references = referencesOf(naming(), { transfers });
  const entryOf = key => transfers.entries().find(each => each.key === key);

  const lease = await references.acquire({ reference: 'Served atlas', reference_kind: 'my-datasets' });
  assert.equal(lease.key, 'mine:id-served|cells:all|modality:auto');
  // The server's dataset id and name; its version the ETag the server states.
  assert.equal(lease.identity.id, 'atlas');
  assert.equal(lease.identity.persists, true);
  assert.match(lease.identity.version, /^[0-9a-f]{64}$/);
  assert.equal(lease.title, 'Served atlas');
  const { description } = lease;
  assert.equal(description.format, 'h5ad');
  assert.equal(description.nObs, lease.client.nObs);
  assert.ok(description.nObs > 0 && description.fields.some(field => field.kind === 'category'));
  assert.deepEqual(description.keys.obs, lease.client.obsKeys);
  // Read with the launch defaults the server states, over the file's own.
  assert.deepEqual(description.mapping.defaults.embeddings.defaults['2d'], { key: 'X_pca', columns: [3, 1] });
  assert.equal(description.mapping.defaults.knn, 'scvi_connectivities');
  // In place: only single byte ranges of the file, counted in its own Transfers entry.
  assert.ok(requests.length > 0 && requests.every(request => /^bytes=\d+-\d+$/.test(request.range ?? '')));
  const own = entryOf(`reference:${url}`);
  assert.equal(own.label, 'Reference: Served atlas');
  assert.ok(own.bytes > 0, 'its reads count in its own entry');
  assert.equal(entryOf(url).bytes, 0, 'never in the page\'s entry of the same file');

  // The server's address names the same dataset: one identity, however it is named.
  const byAddress = await references.acquire({ reference: SERVER });
  assert.equal(byAddress.key, `link:${SERVER}|cells:all|modality:auto`);
  assert.deepEqual([byAddress.identity, byAddress.digest, byAddress.byPath], [lease.identity, lease.digest, false]);
  byAddress.release();
  lease.release();
  assert.equal(entryOf(`reference:${url}`).status, 'closed');

  // An address the text alone does not settle is asked, as the address bar asks it: a server answers its health.
  const lab = 'http://lab-server.example.org';
  const labServer = installServer(t, { ...store }, { server: lab });
  const asked = await references.acquire({ reference: lab });
  assert.equal(asked.identity.id, 'atlas');
  assert.notEqual(asked.digest, lease.digest, 'another server\'s file is another file');
  assert.ok(labServer.length > 0);
  asked.release();

  // A path its host serves is the same file in the next session, which serves it at another address.
  const here = [];
  for (const url of [SERVER, lab]) {
    installServer(t, { ...store }, { server: url });
    const byPath = referencesOf(naming({ host: { datasetAt: async name => (name === 'refs/atlas.h5ad' ? { name, url } : null) } }));
    const held = await byPath.acquire({ reference: 'refs/atlas.h5ad' });
    assert.equal(held.byPath, true);
    here.push([held.key, held.digest]);
    held.release();
  }
  assert.deepEqual(here.map(([key]) => key), [SERVER, lab].map(url => `file:${url}|cells:all|modality:auto`));
  assert.equal(here[0][1], here[1][1]);
  assert.notEqual(here[0][1], lease.digest);

  // The first server, serving another dataset now: refused, saying which it serves.
  installServer(t, store);
  store.dataset = { id: 'other', name: 'Other cells' };
  await assert.rejects(references.acquire({ reference: 'Served atlas' }),
    error => error.code === 'server-dataset-changed' && error.details.datasetId === 'atlas' && error.message.includes('Other cells'));
  // The refusals of the other kinds stand: a file this browser holds no pick of, a name nothing has.
  await assert.rejects(references.acquire({ reference: 'Retina atlas' }), error => error.code === 'dataset-file-permission');
  await assert.rejects(references.acquire({ reference: 'no such dataset' }), error => error.code === 'no-such-dataset');
  assert.deepEqual(references.open(), []);
});

test('a reference\'s file its host serves only whole is asked about with its size before it downloads, then downloaded once, counted in the reference\'s Transfers entry, never the page\'s; declined, nothing is downloaded', async t => {
  workers(t);
  const disk = opfsOnDisk({ handles: 'page' });
  const restore = disk.installAsGlobal();
  t.after(() => {
    restore();
    disk.cleanup();
  });
  const bytes = new Uint8Array(await readFile(FIXTURE));
  const url = 'https://whole.example.org/cells.h5ad';
  const original = globalThis.fetch;
  let served = 0;
  // A host that ignores ranges: every request is the whole file.
  globalThis.fetch = async (input, init = {}) => {
    served += 1;
    const response = new Response((init.method ?? 'GET') === 'HEAD' ? null : bytes.slice(), {
      status: 200, headers: { 'Content-Length': String(bytes.length), ETag: '"whole-1"' },
    });
    Object.defineProperty(response, 'url', { value: String(input) });
    return response;
  };
  t.after(() => { globalThis.fetch = original; });
  const transfers = getTransferLog();
  // The page has the same file open: its entry is the URL's.
  const page = transfers.begin({ key: url, label: 'the page\'s cells', why: 'shown' });
  t.after(() => transfers.finish(page));
  const references = referencesOf(naming(), { transfers });
  const entryOf = key => transfers.entries().find(each => each.key === key);
  // Its holder is asked before the download starts, with the file's size and why.
  const asked = [];
  const lease = await references.acquire({ reference: url }, {
    confirmWhole: async download => { asked.push({ name: download.name, bytes: download.bytes, why: download.why, served }); },
  });
  assert.deepEqual(asked.map(({ name, bytes: size }) => [name, size]), [['cells.h5ad', bytes.length]]);
  assert.match(asked[0].why, /does not serve parts of files/);
  assert.ok(served > asked[0].served, 'the file is downloaded after the question');
  assert.equal(lease.whole, true, 'and read here whole');
  const own = entryOf(`reference:${url}`);
  assert.deepEqual([own.label, own.mode, own.total], [`Reference: ${lease.title}`, 'download', bytes.length]);
  assert.deepEqual([own.bytes, own.requests], [bytes.length, 1], 'the whole download counts in the reference\'s entry');
  assert.deepEqual([entryOf(url).bytes, entryOf(url).requests], [0, 0], 'the page\'s entry of the same URL counts none of it');
  assert.ok(lease.description.notes.some(note => /only whole/.test(note)), 'what the download said is the reference\'s note');
  // Asked once to describe it, once for the whole file.
  assert.ok(served >= 2);
  lease.release();
  assert.equal(entryOf(`reference:${url}`).status, 'closed');

  // Another such file, its download declined: the opening stops before a byte of it is fetched, as stopped.
  const other = 'https://whole.example.org/other.h5ad';
  let declinedAt = null;
  const declined = new Error('The person declined.');
  await assert.rejects(references.acquire({ reference: other }, {
    confirmWhole: async () => {
      declinedAt = served;
      throw cancelled('user', 'The download was declined.', declined);
    },
  }), error => isCancellation(error) && error.cause === declined);
  assert.equal(served, declinedAt, 'nothing is requested once it is declined');
  assert.equal(entryOf(`reference:${other}`)?.bytes ?? 0, 0);
  assert.deepEqual(references.open(), []);
});

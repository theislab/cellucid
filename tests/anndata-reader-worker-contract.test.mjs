/**
 * The AnnData reader worker's own contract: which reads it starts when, what
 * it reports while it reads, and how a file it cannot read is explained.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { activityReporter, createAnnDataReaderHandler } from '../assets/js/data/anndata-reader-worker.js';
import { AnnDataReader } from '../assets/js/data/anndata/reader.js';
import { embeddingHintOf } from '../assets/js/data/anndata/views/refusal.js';
import { openZipArchive } from '../assets/js/formats/zip/index.js';
import { createByteReader } from '../assets/js/formats/io/byte-reader.js';
import { bytesByteSource } from '../assets/js/formats/io/byte-source.js';
import { clockTickMs } from '../assets/js/formats/io/link.js';

import { annData, sparse, stringFrame, zarrEntries } from './helpers/anndata-store.mjs';
import { until } from './helpers/until.mjs';
import { onTimers, settle, virtualTime } from './helpers/virtual-time.mjs';

const FIXTURE = new URL('./browser/fixtures/current-ui-smoke.h5ad', import.meta.url);
const bytes = new Uint8Array(readFileSync(FIXTURE));

/**
 * A worker handler whose posted messages go to `events`; `onPost` hears each
 * one as it is posted.
 */
function handlerWith(events = [], onPost = null) {
  const handle = createAnnDataReaderHandler({ post: message => { events.push(message); onPost?.(message); } });
  return async (method, ...args) => {
    const { reply } = await handle({ id: 1, method, args });
    if (reply.error) {
      throw Object.assign(new Error(reply.error.message), { code: reply.error.code, details: reply.error.details });
    }
    return reply.result;
  };
}

/** A fetch serving the fixture over HTTP range requests, counting them. */
function servingFixture() {
  const requests = [];
  const fetch = async (url, { headers }) => {
    const [, start, end] = /bytes=(\d+)-(\d+)/.exec(headers.Range);
    requests.push([Number(start), Number(end)]);
    return new Response(bytes.slice(Number(start), Number(end) + 1), { status: 206 });
  };
  return { fetch, requests };
}

/**
 * A fetch serving `file` over a link with `latency` ms round trips and
 * `rate` bytes per ms, each answer waiting on the virtual clock `time`.
 */
function servingOverLink(time, file, latency, rate) {
  return async (url, { headers, signal }) => {
    const [, start, end] = /bytes=(\d+)-(\d+)/.exec(headers.Range);
    const body = file.slice(Number(start), Number(end) + 1);
    await time.sleep(latency + body.length / rate);
    if (signal?.aborted) throw signal.reason;
    return new Response(body, { status: 206 });
  };
}

test('a cell-major matrix is indexed by gene at open over a link as fast as a disk, a dense one and any over a slower link at the first gene', async t => {
  // The index of a cell-major matrix reads its whole index array: over a
  // slow link that waits until a gene is shown, so opening downloads only
  // what its first view draws. The decision follows the link the reader
  // measured while opening, not where the file is.
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  const isIndex = event => event.event === 'activity' && event.kind === 'index';
  const indexStarted = events => events.some(isIndex);
  // What is not started by `prepareMatrix` is decided there, before it
  // returns (`AnnDataReader.prepareMatrix`); once the reader is idle, it
  // still is not (`settle`).

  // A local cell-major (CSR) matrix: its index starts at once, on its own,
  // once the matrix's layout is read (whenever the file's reads answer): the
  // test waits for the index's activity, not for a while.
  const csr = new Uint8Array(readFileSync(new URL('./browser/fixtures/legacy-twin-current.h5ad', import.meta.url)));
  const local = [];
  let indexPosted;
  const localIndex = new Promise(resolve => { indexPosted = resolve; });
  const localCall = handlerWith(local, message => { if (isIndex(message)) indexPosted(message); });
  await localCall('open', { source: { file: new File([csr], 'csr.h5ad') } });
  assert.ok(!indexStarted(local), 'nothing is indexed before the matrix is prepared');
  await localCall('prepareMatrix', 'X');
  await localIndex;
  assert.ok(indexStarted(local), 'a local CSR file starts its index at once');

  // A dense matrix's index holds every value: even local, it is built when
  // its first gene is asked for, never ahead.
  const dense = [];
  const denseCall = handlerWith(dense);
  await denseCall('open', { source: { file: new File([bytes], 'x.h5ad') } });
  await denseCall('prepareMatrix', 'X');
  await settle();
  assert.ok(!indexStarted(dense), 'a dense matrix is not indexed ahead');
  await denseCall('getMatrixColumn', 'X', 0);
  assert.ok(indexStarted(dense), 'its first gene starts its index');

  // The same CSR file over a link, on a virtual clock. The worker measures
  // its link with `performance.now()`, so that clock is the virtual one for
  // the rest of this test; the realm's clock resolution is read from the
  // real clock first (`clockTickMs`, once per realm).
  clockTickMs();
  const time = virtualTime();
  t.mock.method(performance, 'now', time.now);
  const overLink = async (latency, rate) => {
    globalThis.fetch = servingOverLink(time, csr, latency, rate);
    const events = [];
    let posted;
    const indexed = new Promise(resolve => { posted = resolve; });
    const call = handlerWith(events, message => { if (isIndex(message)) posted(message); });
    await call('open', { source: { file: { url: 'https://example.org/csr.h5ad', size: csr.length, name: 'csr.h5ad' } } });
    await call('prepareMatrix', 'X');
    return { events, indexed, call };
  };
  // As fast as a disk: a 1 ms round trip, 1 GB/s. Its index starts at open.
  const fast = await overLink(1, 1_000_000);
  await fast.indexed;
  // A slow link: a 20 ms round trip, 100 kB/s.
  const slow = await overLink(20, 100);
  await settle();
  assert.ok(!indexStarted(slow.events), 'a CSR file over a slow link is not indexed at open');
  await slow.call('getMatrixColumn', 'X', 0);
  assert.ok(indexStarted(slow.events), 'its first gene starts its index');
});

test('a remote file reports its transfers, and every read operation reports its activity', async t => {
  const { fetch, requests } = servingFixture();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  const events = [];
  const call = handlerWith(events);
  await call('open', {
    source: { file: { url: 'https://example.org/x.h5ad', size: bytes.length, name: 'x.h5ad' } },
  });
  await call('getObsField', 'cell_type');
  await call('getMatrixColumns', 'X', [0, 5]);
  const transfers = events.filter(event => event.event === 'transfer');
  assert.ok(transfers.length > 0);
  assert.equal(transfers.at(-1).reads, requests.length, 'running totals count every request');
  assert.equal(transfers.at(-1).url, 'https://example.org/x.h5ad');
  const finished = events.filter(event => event.event === 'activity' && event.status !== 'running');
  const labels = finished.map(event => `${event.kind}:${event.label}`);
  assert.ok(labels.includes('open:the structure of x.h5ad'), labels.join(' | '));
  assert.ok(labels.includes("field:obs['cell_type']"), labels.join(' | '));
  assert.ok(labels.some(label => label.startsWith('genes:2 genes of X')), labels.join(' | '));
  for (const event of finished) {
    assert.equal(event.status, 'done');
    assert.ok(Number.isSafeInteger(event.requests) && event.requests >= 0);
    assert.ok(event.elapsedMs >= 0);
  }
  const fetchedTotal = finished.reduce((sum, event) => sum + event.bytesFetched, 0);
  assert.ok(fetchedTotal > 0 && fetchedTotal <= bytes.length, 'operations account for what was fetched');
});

test('a read of hundreds of requests tells the page its totals once an interval, and the last of them before its reply', async t => {
  // Every message is a task of the page's thread, and each `link` a write of what the browser keeps of a host: a
  // matrix read from its first gene to its last ends tens of thousands of requests.
  const genes = 400;
  const perGene = 8;
  const tree = annData({
    X: sparse({
      format: 'csc',
      shape: [perGene, genes],
      data: Float32Array.from({ length: genes * perGene }, (_, at) => at + 1),
      indices: Int32Array.from({ length: genes * perGene }, (_, at) => at % perGene),
      indptr: Int32Array.from({ length: genes + 1 }, (_, gene) => gene * perGene),
      chunks: perGene,
      // A chunk stored whole is a file of its own, asked for by itself.
      compressed: true,
    }),
    obs: stringFrame(Array.from({ length: perGene }, (_, cell) => `c${cell}`)),
    var: stringFrame(Array.from({ length: genes }, (_, gene) => `g${gene}`)),
  });
  const entries = zarrEntries(tree);
  const metadata = Object.fromEntries([...entries].filter(([path]) => /(^|\/)\.z(group|array|attrs)$/.test(path))
    .map(([path, content]) => [path, JSON.parse(new TextDecoder().decode(content))]));
  entries.set('.zmetadata', new TextEncoder().encode(JSON.stringify({ metadata, zarr_consolidated_format: 1 })));
  const files = new Map([...entries].map(([path, content]) => [`/cells.zarr/${path}`, content]));
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    requests += 1;
    const file = files.get(new URL(url).pathname);
    return file === undefined ? new Response(null, { status: 404 }) : new Response(file, { status: 200 });
  });
  const events = [];
  const call = handlerWith(events);
  await call('open', { source: { url: 'https://example.org/cells.zarr/', name: 'cells.zarr' } });
  const opened = { requests, posted: events.length };
  // No interval ends while the read lasts, however long this machine takes for it: what is told is told for the reply.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await call('getMatrixColumns', 'X', Array.from({ length: genes }, (_, gene) => gene));
  const asked = requests - opened.requests;
  assert.ok(asked >= 2 * genes, `each gene's values and cells are files of their own: ${asked} requests`);
  const told = events.slice(opened.posted).filter(event => event.event === 'transfer');
  const totals = told.filter(event => event.reads !== undefined);
  const words = told.length - totals.length;
  assert.ok(totals.length <= words + 1, `${totals.length} totals told for ${asked} requests: ahead of each of ${words} words of a wait, and of the reply`);
  assert.equal(totals.at(-1).reads, requests, 'the totals told last count every request');
});

test('an activity\'s last change is posted even when nothing changes after it', t => {
  // A whole R file from a fast host arrives within one reporting interval and
  // is then parsed: the bytes that arrived are shown, not the 0 B of the
  // first report, until the pass ends. The reporter's interval runs on a
  // fake clock: its timers and `performance.now()` move only when the test
  // moves them, past the interval each time.
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  t.mock.method(performance, 'now', () => Date.now());
  const pastTheInterval = () => t.mock.timers.tick(400);
  const posts = [];
  const activity = activityReporter(message => posts.push(message))({ kind: 'transcode', label: 'pancreas.rds' });
  activity.expect(9_816_256);
  for (let piece = 0; piece < 3; piece += 1) activity.fetched(3_272_085, 1);
  assert.equal(posts.length, 1, 'changes within the interval wait for it to end');
  assert.equal(posts[0].bytesFetched, 0);
  pastTheInterval();
  assert.equal(posts.length, 2, 'the interval ends with one post of the latest state');
  assert.equal(posts[1].status, 'running');
  assert.equal(posts[1].bytesFetched, 9_816_255);
  activity.finish();
  assert.equal(posts.at(-1).status, 'done');
  pastTheInterval();
  assert.equal(posts.at(-1).status, 'done', 'nothing is posted after the end');

  // An activity that ends within the interval posts its end only.
  const quick = [];
  const brief = activityReporter(message => quick.push(message))({ kind: 'open', label: 'x' });
  brief.expect(10);
  brief.fetched(10, 1);
  brief.finish();
  pastTheInterval();
  assert.deepEqual(quick.map(post => post.status), ['running', 'done']);
});

test('a file that is not HDF5, or is damaged, is explained', async () => {
  const call = handlerWith();
  await assert.rejects(
    call('open', { source: { file: new File([new TextEncoder().encode('not an hdf5 file at all')], 'x.h5ad') } }),
    error => error.code === 'file-not-hdf5' && error.details?.explained === true
  );
  await assert.rejects(
    call('open', { source: { file: new File([bytes.subarray(0, 4000)], 'cut.h5ad') } }),
    error => error.code === 'file-incomplete' && error.details?.explained === true
  );
  await assert.rejects(
    call('open', { source: { file: new File([], 'empty.h5ad') } }),
    { code: 'file-empty' }
  );
});

test('an opening answers where an embedding of its input is, from what was opened alone', async () => {
  const archive = async name => openZipArchive(createByteReader(bytesByteSource(new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url))), { name })));
  const tenx = await archive('tenx/tenx.zip');
  const h5 = new File([(await tenx.entry('v3-gex.h5').read()).slice()], 'v3-gex.h5');
  const here = await handlerWith()('open', { source: { file: h5 }, fromLink: false });
  const linked = await handlerWith()('open', { source: { file: h5 }, fromLink: true });
  assert.equal(here.embeddingHint, embeddingHintOf({ format: 'tenx-h5', fromLink: false }));
  assert.equal(linked.embeddingHint, embeddingHintOf({ format: 'tenx-h5', fromLink: true }));
  assert.notEqual(here.embeddingHint, linked.embeddingHint, 'from a link, the folder is downloaded first');
  // A MatrixMarket folder Cell Ranger wrote: by the matrix the folder was opened at.
  const corpus = await archive('rds/corpus.zip');
  const folderOf = async name => {
    const files = new Map();
    for (const entry of corpus.entries) {
      if (entry.path.startsWith(`mtx/${name}/`) && !entry.path.endsWith('/')) {
        files.set(`${name}/${entry.path.slice(`mtx/${name}/`.length)}`, new File([(await entry.read()).slice()], entry.path.split('/').at(-1)));
      }
    }
    return { files, rootName: name };
  };
  const cellRanger = await handlerWith()('open', { source: await folderOf('cellranger3') });
  assert.equal(cellRanger.embeddingHint, embeddingHintOf({ format: 'mtx', matrixPath: 'cellranger3/filtered_feature_bc_matrix/matrix.mtx.gz' }));
  assert.notEqual(cellRanger.embeddingHint, null);
  // Another folder's matrix, and an .h5ad: nothing is known.
  assert.equal((await handlerWith()('open', { source: await folderOf('noembedding') })).embeddingHint, null);
  assert.equal((await handlerWith()('open', { source: { file: new File([bytes], 'x.h5ad') } })).embeddingHint, null);
});

test('the Transfers log counts reads per file or catalog and closes only its own entry', async () => {
  const { TransferLog } = await import('../assets/js/data/transfer-log.js');
  const lines = [];
  const log = new TransferLog({ console: { info: line => lines.push(line), error() {} } });
  const file = log.begin({ key: 'https://h.org/a.h5ad', label: 'a', why: 'on demand', total: 2048 });
  const catalog = log.begin({ key: 'https://h.org/exports/', label: 'exports', why: 'on demand' });
  log.record('https://h.org/a.h5ad', { bytes: 1024, requests: 2, absolute: true });
  log.record('https://h.org/exports/x/obs/0.bin.gz', { bytes: 10 });
  log.record('https://h.org/exports/x/obs/1.bin.gz', { bytes: 5 });
  log.record('https://elsewhere.org/z', { bytes: 99 });
  assert.deepEqual(log.entries().map(entry => [entry.key, entry.bytes, entry.requests]), [
    ['https://h.org/exports/', 15, 2],
    ['https://h.org/a.h5ad', 1024, 2],
  ]);
  const reopened = log.begin({ key: 'https://h.org/a.h5ad', label: 'a', why: 'on demand' });
  log.finish(file);
  assert.equal(log.entries().find(entry => entry.key === 'https://h.org/a.h5ad').status, 'active');
  log.finish(reopened, { error: new Error('gone') });
  log.finish(catalog);
  assert.deepEqual(log.entries().map(entry => entry.status), ['failed', 'closed']);
  assert.ok(lines.every(line => line.startsWith('[cellucid:transfer] ')));
  assert.ok(lines.every(line => !line.includes('?')), 'no query string is ever logged');
});

test('the read activity log keeps the open dataset\'s operations and describes them', async () => {
  const { describeReadActivity, getReadActivityLog } = await import('../assets/js/data/read-activity-log.js');
  const log = getReadActivityLog();
  log.clear();
  const seen = [];
  const unsubscribe = log.subscribe(activity => seen.push(activity.id));
  const original = console.debug;
  const debugCalls = [];
  console.debug = (...args) => debugCalls.push(args);
  try {
    log.record({ id: 1, kind: 'genes', label: '2 genes of X', status: 'running', requests: 1, bytesFetched: 100, from: [], cacheHits: 0, chunks: 0, decodedBytes: 0, elapsedMs: 5, progress: null, detail: null });
    log.record({ id: 1, kind: 'genes', label: '2 genes of X', status: 'done', requests: 3, bytesFetched: 4096, from: [], cacheHits: 1, chunks: 2, decodedBytes: 8192, elapsedMs: 12, progress: null, detail: null });
    log.record({ id: 2, kind: 'genes', label: '1 gene of X', status: 'done', requests: 1, bytesFetched: 10, from: [], cacheHits: 0, chunks: 0, decodedBytes: 0, elapsedMs: 3, progress: null, detail: null });
    assert.deepEqual(seen, [], 'reports are acted on once per frame, not as they arrive');
    log.flush();
  } finally {
    console.debug = original;
    unsubscribe();
  }
  // One announcement per operation per flush, with its latest report; the
  // operations that ended quietly are one debug entry, a line each.
  assert.deepEqual(seen, [1, 2]);
  assert.equal(debugCalls.length, 1);
  assert.equal(debugCalls[0][0].split('\n').length, 2);
  assert.match(debugCalls[0][0], /^\[cellucid:read\] 2 genes of X — /);
  log.clear();
  const told = [];
  const listen = log.subscribe(activity => told.push(activity));
  log.record({ id: 1, kind: 'genes', label: '2 genes of X', status: 'running', requests: 1, bytesFetched: 100, from: [], cacheHits: 0, chunks: 0, decodedBytes: 0, elapsedMs: 5, progress: null, detail: null });
  log.flush();
  assert.equal(log.entries().length, 1, 'an operation under way is kept');
  log.record({ id: 1, kind: 'genes', label: '2 genes of X', status: 'done', requests: 3, bytesFetched: 4096, from: [], cacheHits: 1, chunks: 2, decodedBytes: 8192, elapsedMs: 12, progress: null, detail: null });
  console.debug = () => {};
  try {
    log.flush();
  } finally {
    console.debug = original;
    listen();
  }
  assert.equal(log.entries().length, 0, 'ended: told, not kept');
  assert.match(describeReadActivity(told.at(-1)), /^2 genes of X — 4\.0 KB read, 3 requests, 1 from cache, 2 chunks decoded to 8\.0 KB, 12 ms \(done\)$/);
  log.clear();
});

test('a read that counts after its end is one read with one sum: in the opening\'s message, in a job\'s line and in the console', async t => {
  const { getReadActivityLog } = await import('../assets/js/data/read-activity-log.js');
  const { ReadActivity } = await import('../assets/js/formats/io/activity.js');
  const { OpeningProgress } = await import('../assets/js/data/opening-progress.js');
  const { TransferLog } = await import('../assets/js/data/transfer-log.js');
  const { CancellableJob } = await import('../assets/js/app/jobs/cancellable-job.js');
  const log = getReadActivityLog();
  log.clear();
  const said = { info: [], debug: [] };
  for (const level of Object.keys(said)) t.mock.method(console, level, text => said[level].push(...text.split('\n')));
  const opening = new OpeningProgress({ log, transfers: new TransferLog({ console: null }) });
  opening.begin({ title: 'a.zarr' });
  const job = new CancellableJob({ title: 'Marker genes', readKind: 'analysis', notifications: { startCancellable: () => 'n1', updateProgress() {}, dismiss() {}, complete() {} }, log, notifyAfterMs: Infinity });
  // Two readers, each numbering its operations from 1: the opening's structure, and a read of the job's.
  const doors = [log.reader(), log.reader()];
  const reads = [
    new ReadActivity({ kind: 'open', label: 'the structure of a.zarr', onUpdate: read => doors[0].record({ ...read.snapshot(), id: 1 }) }),
    new ReadActivity({ kind: 'analysis', label: '2 genes of X', owner: job.id, onUpdate: read => doors[1].record({ ...read.snapshot(), id: 1 }) }),
  ];
  for (const read of reads) {
    read.fetched(97_000, 3);
    read.finish();
  }
  log.flush();
  // What it had begun to read ahead arrives, in two parts.
  for (const read of reads) for (const bytes of [2_000, 1_000]) {
    read.fetched(bytes, 1);
    log.flush();
  }
  assert.equal(opening.snapshot().bytes, 100_000);
  assert.equal(job.readTotals().fetched, 100_000);
  assert.deepEqual(said.info.filter(line => line.includes('a.zarr')).length, 1, 'said once that it is done');
  assert.match(said.debug.at(-1), /2 genes of X — 98 KB read, 5 requests/, 'its whole count, where one looks for it');
  job.cancel();
  log.clear();
});

test('the decoded chunks a file\'s reads keep stay within the decoded-block share of memory: none where it leaves none', async t => {
  const { CELL_WORKING_SET_BYTES, memoryAllowanceBytes, openCellCount, residencyBudgetBytes, setOpenCells } = await import('../assets/js/data/memory-budget.js');
  const { heldDecodedBytes, trimDecodedChunks } = await import('../assets/js/formats/io/decoded-budget.js');
  const { createInProcessAnnDataReaderWorker } = await import('./helpers/anndata-reader-in-process.mjs');
  const { AnnDataReaderClient, setAnnDataReaderWorkerFactory } = await import('../assets/js/data/anndata-reader-client.js');
  setAnnDataReaderWorkerFactory(() => createInProcessAnnDataReaderWorker());
  const opened = openCellCount();
  t.after(() => setOpenCells(opened));
  // A file whose matrices are stored in compressed chunks: its genes are decoded, and the chunks kept.
  const counts = new Uint8Array(readFileSync(new URL('./browser/fixtures/compute-counts.h5ad', import.meta.url)));
  // What one opening of it keeps: every open store's decoded chunks are counted together, so the others' are let
  // go first, as the memory model lets them go.
  const readGenes = async () => {
    trimDecodedChunks(0);
    const client = new AnnDataReaderClient();
    await client.open({ file: new File([counts], 'compute-counts.h5ad') });
    for (const matrix of ['X', 'layers/counts']) for (const gene of [0, 1, 2]) await client.getMatrixColumn(matrix, gene);
    const held = heldDecodedBytes();
    client.close();
    return held;
  };
  // A working set that leaves the caches no room: the reads keep nothing.
  setOpenCells(Math.ceil(memoryAllowanceBytes() / CELL_WORKING_SET_BYTES) + 1);
  assert.equal(residencyBudgetBytes('decodedBlocks'), 0);
  assert.equal(await readGenes(), 0, 'no room, nothing kept');
  // With room, they keep chunks, within the share.
  setOpenCells(opened);
  const held = await readGenes();
  assert.ok(held > 0, 'decoded chunks are kept');
  assert.ok(held <= residencyBudgetBytes('decodedBlocks'));
});

/** A client over the in-process worker, with the messages the worker received. */
async function openedClient(t) {
  const { createInProcessAnnDataReaderWorker } = await import('./helpers/anndata-reader-in-process.mjs');
  const { AnnDataReaderClient, setAnnDataReaderWorkerFactory } = await import('../assets/js/data/anndata-reader-client.js');
  let worker = null;
  setAnnDataReaderWorkerFactory(() => {
    worker = createInProcessAnnDataReaderWorker();
    return worker;
  });
  const client = new AnnDataReaderClient();
  t.after(() => {
    client.close();
    setAnnDataReaderWorkerFactory(() => createInProcessAnnDataReaderWorker());
  });
  await client.open({ file: new File([bytes], 'x.h5ad') });
  const sent = () => worker.messages.filter(message => message.method !== 'open' && message.method !== 'prepareMatrix');
  return { client, sent };
}

test('genes asked for in one task go to the worker as one request, each caller owning its array', async t => {
  const { client, sent } = await openedClient(t);
  const expected = await client.getMatrixColumns('X', [0, 2, 5]);
  const before = sent().length;
  const [a, b, again, c] = await Promise.all([
    client.getMatrixColumn('X', 0),
    client.getMatrixColumn('X', 2),
    client.getMatrixColumn('X', 0),
    client.getMatrixColumn('X', 5),
  ]);
  const requests = sent().slice(before);
  // Then the job the read is for (none for a view's genes), the shared
  // loads it serves (none named here), and whether a caller waits to see
  // the genes on more cells as they are read (none here).
  assert.deepEqual(requests.map(message => [message.method, message.args]), [['getMatrixColumns', ['X', [0, 2, 5], null, [], false]]]);
  assert.deepEqual(Array.from(a), Array.from(expected[0]));
  assert.deepEqual(Array.from(b), Array.from(expected[1]));
  assert.deepEqual(Array.from(c), Array.from(expected[2]));
  assert.deepEqual(Array.from(again), Array.from(a), 'a gene asked twice is read once');
  assert.notEqual(again.buffer, a.buffer, 'and each caller gets its own array');

  // A gene alone keeps its own request.
  const single = await client.getMatrixColumn('X', 3);
  assert.equal(single.length, 120);
  assert.deepEqual(sent().at(-1).method, 'getMatrixColumn');
});

test('a cancelled read rejects at once and cancels its worker request once no caller wants it', async t => {
  const { client, sent } = await openedClient(t);
  // One of two genes canceled: the request goes on for the other.
  const keep = client.getMatrixColumn('X', 1);
  const dropping = new AbortController();
  const dropped = client.getMatrixColumn('X', 4, { signal: dropping.signal });
  dropping.abort();
  await assert.rejects(dropped, { name: 'AbortError' });
  assert.equal((await keep).length, 120);
  assert.equal(sent().filter(message => message.cancel !== undefined).length, 0);

  // Every gene of a request canceled after it was sent: the worker is told,
  // and the reader's read is aborted.
  const original = AnnDataReader.prototype.getMatrixColumns;
  let readerSignal = null;
  AnnDataReader.prototype.getMatrixColumns = function (element, genes, { signal }) {
    readerSignal = signal;
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  };
  try {
    const controller = new AbortController();
    const both = [
      client.getMatrixColumn('X', 2, { signal: controller.signal }),
      client.getMatrixColumn('X', 3, { signal: controller.signal }),
    ];
    while (readerSignal === null) await new Promise(resolve => setImmediate(resolve));
    controller.abort();
    for (const read of both) await assert.rejects(read, { name: 'AbortError' });
    const request = sent().find(message => message.method === 'getMatrixColumns' && message.args[1].includes(3));
    assert.ok(sent().some(message => message.cancel === request.id), 'the worker request is cancelled');
    assert.equal(readerSignal.aborted, true, 'and so is the reader\'s read');
  } finally {
    AnnDataReader.prototype.getMatrixColumns = original;
  }

  // Other reads take the same signal; one aborted beforehand sends nothing.
  const count = sent().length;
  await assert.rejects(client.getObsField('score', { signal: AbortSignal.abort() }), { name: 'AbortError' });
  await assert.rejects(client.readEmbedding('X_umap', [0, 1], true, { signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.equal(sent().length, count);
  // The client still answers afterwards.
  assert.equal((await client.getObsField('score')).values.length, 120);
});

test('the worker cancels a request by id and answers it with an AbortError', async () => {
  const handle = createAnnDataReaderHandler();
  await handle({ id: 1, method: 'open', args: [{ source: { file: new File([bytes], 'x.h5ad') } }] });
  const original = AnnDataReader.prototype.getObsField;
  let seen = null;
  AnnDataReader.prototype.getObsField = function (key, { signal }) {
    seen = signal;
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  };
  try {
    const answer = handle({ id: 2, method: 'getObsField', args: ['score'] });
    while (seen === null) await new Promise(resolve => setImmediate(resolve));
    assert.equal(await handle({ cancel: 2 }), null, 'a cancel has no reply of its own');
    assert.equal(seen.aborted, true);
    const { reply } = await answer;
    assert.equal(reply.id, 2);
    assert.equal(reply.error.name, 'AbortError');
    assert.equal(await handle({ cancel: 99 }), null, 'cancelling a finished request does nothing');
  } finally {
    AnnDataReader.prototype.getObsField = original;
  }
});

test('genes in a few cells are read by cell through the worker and the adapter, equal to their columns', async t => {
  const { client } = await openedClient(t);
  const columns = await client.getMatrixColumns('X', [0, 1, 2, 3, 4, 5]);
  const cells = [7, 3, 99];
  const block = await client.getMatrixCellSubset('X', cells, [5, 0, 2]);
  assert.ok(block !== null, 'a dense matrix is read by cell for a few cells');
  [5, 0, 2].forEach((gene, g) => {
    const values = new Array(cells.length).fill(0);
    for (let entry = block.pointers[g]; entry < block.pointers[g + 1]; entry++) {
      values[block.cellIndex[entry]] = block.values[entry];
    }
    assert.deepEqual(values, cells.map(cell => columns[gene][cell]));
  });
  // Every cell of one gene: read by gene, the same values as its column.
  const all = Array.from({ length: 120 }, (_, cell) => cell);
  const byGene = await client.getMatrixCellSubset('X', all, [0]);
  const gene0 = new Array(all.length).fill(0);
  for (let entry = byGene.pointers[0]; entry < byGene.pointers[1]; entry++) gene0[byGene.cellIndex[entry]] = byGene.values[entry];
  assert.deepEqual(gene0, Array.from(columns[0]));

  const { BaseAnnDataAdapter } = await import('../assets/js/data/base-anndata-adapter.js');
  const adapter = new BaseAnnDataAdapter(client);
  await adapter.initialize();
  const subset = await adapter.getGeneCellSubset(['var/5', 'var/2'], cells);
  [5, 2].forEach((gene, g) => {
    const values = new Array(cells.length).fill(0);
    for (let entry = subset.pointers[g]; entry < subset.pointers[g + 1]; entry++) {
      values[subset.cellIndex[entry]] = subset.values[entry];
    }
    assert.deepEqual(values, cells.map(cell => columns[gene][cell]));
  });
  await assert.rejects(adapter.getGeneCellSubset([], cells), { code: 'genes-none' });
});

test('opening another cell subset of the same file reads through the store already open: no structure read again', async t => {
  const { fetch, requests } = servingFixture();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  const call = handlerWith();
  const file = { url: 'https://example.org/x.h5ad', size: bytes.length, name: 'x.h5ad', identity: { kind: 'remote', key: 'x', version: '"v1"' } };
  const all = await call('open', { source: { file } });
  const every = await call('getObsField', 'cell_type');
  const everyName = Array.from(every.codes, code => every.categories[code]);
  const k = Math.ceil(all.nObs / 2);
  const opening = requests.length;
  const half = await call('open', { source: { file }, cellSubset: { mode: 'subsample', method: 'uniform', k, seed: 7 } });
  assert.equal(half.nObs, k);
  assert.equal(requests.length, opening, 'the structure is not read again');
  // The kept cells, in the order they open (their priority order), read
  // through the store the first open read.
  const kept = half.cellSubset.openOrder;
  const keptField = await call('getObsField', 'cell_type');
  assert.deepEqual(Array.from(keptField.codes, code => keptField.categories[code]), Array.from(kept, cell => everyName[cell]));
  // Another version of the file is opened anew.
  const before = requests.length;
  await call('open', { source: { file: { ...file, identity: { ...file.identity, version: '"v2"' } } } });
  assert.ok(requests.length > before, 'a new version reads its structure');
});

test('another subsample of the same method and seed, opened in place, takes over the gene index of the cells both keep', async t => {
  const { fetch, requests } = servingFixture();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  const file = { url: 'https://example.org/x.h5ad', size: bytes.length, name: 'x.h5ad', identity: { kind: 'remote', key: 'x', version: '"v1"' } };
  const request = k => ({ mode: 'subsample', method: 'uniform', k, seed: 7 });
  // A fresh opening at 30 cells: its gene index is not built.
  const fresh = handlerWith();
  await fresh('open', { source: { file }, cellSubset: request(30) });
  assert.equal((await fresh('geneReadPlan', 'X')).built, false);
  // The handler answers a gene column with its sparse form (`{column, form}`).
  const freshGene = (await fresh('getMatrixColumn', 'X', 1)).column;
  // Opened at 90, its index built (a gene read, then every segment), then
  // lowered to 30 in place: the 30 are the first 30 of the 90 (priority
  // order), and their index is the 90's, cut.
  const call = handlerWith();
  const wide = await call('open', { source: { file }, cellSubset: request(90) });
  assert.equal(wide.cellSubset.orderProven, true, 'the worker held their order to the cells, so the page does not');
  await call('getMatrixColumn', 'X', 1);
  await until(async () => (await call('geneReadPlan', 'X')).built === true, 'the index of the 90 is built');
  const lowered = await call('open', { source: { file }, cellSubset: request(30) });
  assert.deepEqual(lowered.cellSubset.openOrder, wide.cellSubset.openOrder.subarray(0, 30));
  assert.equal((await call('geneReadPlan', 'X')).built, true, 'the index is taken over');
  assert.deepEqual(Array.from((await call('getMatrixColumn', 'X', 1)).column), Array.from(freshGene));
  // Raised again to 90: the 30's index is taken over, the rest is to read.
  const raised = await call('open', { source: { file }, cellSubset: request(90) });
  assert.deepEqual(raised.cellSubset.openOrder, wide.cellSubset.openOrder);
  const plan = await call('geneReadPlan', 'X');
  assert.equal(plan.built, false);
  assert.equal(plan.progressive?.done ?? 30, 30);
});

test('a reader in a new worker fetches nothing another reader of the same file fetched: the page keeps the ranges', async t => {
  const { createByteRangeCache } = await import('../assets/js/data/byte-range-cache.js');
  const { adoptRangeCachePort } = await import('../assets/js/formats/io/range-cache.js');
  const { fetch, requests } = servingFixture();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetch;
  const cache = createByteRangeCache({ budgetBytes: 64 * 1024 * 1024 });
  const { port1, port2 } = new MessageChannel();
  cache.connect(port1);
  adoptRangeCachePort(port2);
  t.after(() => {
    globalThis.fetch = originalFetch;
    adoptRangeCachePort(null);
    port1.close();
  });
  const file = { url: 'https://example.org/x.h5ad', size: bytes.length, name: 'x.h5ad', identity: { kind: 'remote', key: 'x', version: '"v1"' } };
  // The page is asked for no longer than the link's round trip, on a timer: on the virtual clock, which moves only once
  // every message under way between the ports is delivered (`settle`), its answer comes first however busy the machine is.
  const clock = virtualTime();
  await onTimers(clock, async () => {
    const first = handlerWith();
    await first('open', { source: { file } });
    const codes = (await first('getObsField', 'cell_type')).codes;
    const fetchedByFirst = requests.length;
    // What a worker hands the page arrives as messages do, after no fixed time.
    await settle();
    assert.ok(cache.stats().bytes > 0, 'the first reader handed its ranges to the page');
    // Another worker (a new handler: its own reader, its own store).
    const second = handlerWith();
    await second('open', { source: { file } });
    assert.deepEqual(Array.from((await second('getObsField', 'cell_type')).codes), Array.from(codes));
    assert.equal(requests.length, fetchedByFirst, 'the second reader fetched nothing the first one had');
    // Another version of the file shares nothing.
    const third = handlerWith();
    await third('open', { source: { file: { ...file, identity: { ...file.identity, version: '"v2"' } } } });
    assert.ok(requests.length > fetchedByFirst);
  });
});

test('a reader of a host\'s files reaches the page\'s byte range cache over a channel that ends with it; one of this computer\'s never does', async t => {
  const { inProcessByteRangeCache } = await import('./helpers/byte-range-cache-in-process.mjs');
  const { createInProcessAnnDataReaderWorker } = await import('./helpers/anndata-reader-in-process.mjs');
  const { AnnDataReaderClient, setAnnDataReaderWorkerFactory } = await import('../assets/js/data/anndata-reader-client.js');
  const { fetch } = servingFixture();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetch;
  setAnnDataReaderWorkerFactory(() => createInProcessAnnDataReaderWorker());
  t.after(() => {
    globalThis.fetch = originalFetch;
    setAnnDataReaderWorkerFactory(() => createInProcessAnnDataReaderWorker());
  });
  // The page's cache runs in its worker, which the first reader of a host's files starts.
  const channels = () => inProcessByteRangeCache()?.stats().channels ?? 0;
  const before = channels();
  const local = new AnnDataReaderClient();
  await local.open({ file: new File([bytes], 'x.h5ad') });
  assert.equal(channels(), before, 'nothing of a file of this computer is kept there');
  local.close();
  const file = { url: 'https://example.org/x.h5ad', size: bytes.length, name: 'x.h5ad', identity: { kind: 'remote', key: 'x', version: '"v1"' } };
  for (let i = 0; i < 3; i++) {
    const client = new AnnDataReaderClient();
    await client.open({ file });
    assert.equal(channels(), before + 1, 'an open reader holds its channel');
    client.close();
    // The channel stays open while the reader leaves, for the ranges it was
    // still telling the page to keep, and ends once it has left
    // (`endRangeCachePort`).
    // (`{end: true}` crosses the port as messages do, after no fixed time.)
    await until(() => channels() === before, 'a closed reader has ended it');
  }
});

/**
 * One rule for every piece of work the readers share between reads
 * (`utils/abort.js`, `SharedWork`): it is cancelled only once every read
 * waiting for it withdrew, and a read whose own signal did not fire never
 * sees another read's AbortError. Checked here for each kind of shared work,
 * with a byte source held until both reads wait on the same work, the first
 * then cancelled:
 *
 * - Zarr: a chunk decoded whole, a part of an uncompressed chunk read alone,
 *   and the inner chunks of a shard (with its index);
 * - HDF5: a chunk index read as it is needed (its leaves), a group of chunks
 *   fetched and decoded together, a table of chunks;
 * - the byte reader's merged requests and a web host's merged ranges.
 *
 * Each read waiting alone, when cancelled, stops the work, and the next read
 * reads it anew rather than joining work that was stopped.
 */
import './helpers/readers-at-rest.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { annData, array, dataFrame, dense, group, mapping, shardedEntries, sparse, strings, zarrEntries } from './helpers/anndata-store.mjs';
import { virtualTime } from './helpers/virtual-time.mjs';
import { memoryStore, openZarr } from '../assets/js/formats/zarr/index.js';
import { httpStore } from '../assets/js/formats/zarr/stores/http.js';
import { bytesByteSource } from '../assets/js/formats/io/byte-source.js';
import { createByteReader } from '../assets/js/formats/io/byte-reader.js';
import { openHdf5 } from '../assets/js/formats/hdf5/index.js';
import { AnnDataReader } from '../assets/js/data/anndata/reader.js';
import { ZARR_FORMAT } from '../assets/js/data/anndata/elements.js';
import { prefixLevels } from '../assets/js/data/anndata/priority-layout.js';
import { rankOf } from '../assets/js/data/subsample.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const hdf5Fixture = name => new Uint8Array(readFileSync(path.join(here, 'fixtures', 'hdf5', name)));
const turns = async (n = 5) => { for (let i = 0; i < n; i++) await new Promise(resolve => setImmediate(resolve)); };
const cancelled = () => new DOMException('cancelled', 'AbortError');

/**
 * A gate every read of the store waits at until `open()`; reads honor their
 * signal. `waiting()`: the reads waiting now (one whose signal aborted has left).
 */
function gate() {
  let opened = false;
  let waiters = [];
  return {
    open() {
      opened = true;
      for (const waiter of waiters) waiter.resolve();
      waiters = [];
    },
    close() {
      opened = false;
    },
    waiting: () => waiters.length,
    pass(signal) {
      if (opened) return Promise.resolve();
      if (signal?.aborted) return Promise.reject(signal.reason);
      return new Promise((resolve, reject) => {
        const waiter = { resolve };
        waiters.push(waiter);
        signal?.addEventListener('abort', () => {
          waiters = waiters.filter(other => other !== waiter);
          reject(signal.reason);
        }, { once: true });
      });
    },
  };
}

/** A memory Zarr store whose reads wait at `held` and are counted by key and range. */
function heldStore(entries, held) {
  const base = memoryStore(entries);
  const reads = [];
  return {
    reads,
    store: Object.freeze({
      ...base,
      async get(key, options = {}) {
        await held.pass(options.signal);
        reads.push(key);
        return base.get(key, options);
      },
      async getRanges(key, ranges, options = {}) {
        await held.pass(options.signal);
        reads.push(`${key}@${ranges.map(range => range.suffix ?? `${range.offset}+${range.length}`).join(',')}`);
        return base.getRanges(key, ranges, options);
      },
    }),
  };
}

/**
 * Two reads of `selection` through `read`: the first cancelled once both
 * wait, the second never; then one read alone, cancelled, and one after it.
 */
async function cancelOneOfTwo(read, selection, expected, held, reads) {
  const first = new AbortController();
  const a = read(selection, { signal: first.signal });
  await turns();
  const b = read(selection, { signal: new AbortController().signal });
  await turns();
  first.abort(cancelled());
  await assert.rejects(a, error => error.message === 'cancelled', 'the cancelled read gets its own reason');
  held.open();
  assert.deepEqual(Array.from(await b), expected, 'the other read gets its values, not the AbortError');
  const once = reads.slice();
  assert.equal(new Set(once).size, once.length, `nothing was read twice: ${once.join(' ')}`);

  // Alone, cancelled: the work stops; the next read reads it anew.
  held.close();
  reads.length = 0;
  return once;
}

test('Zarr: a chunk shared by two reads is decoded once, and cancelling one never fails the other', async () => {
  const values = Float32Array.from({ length: 64 }, (_, i) => i);
  const layouts = {
    // Whole chunks, decoded (zlib).
    compressed: { entries: zarrEntries(group({ x: array(values, { chunks: [16], compressed: true }) })), selection: [[20, 40]] },
    // A part of an uncompressed chunk, read alone (it leaves more than a request costs unread).
    part: { entries: zarrEntries(group({ x: array(Float32Array.from({ length: 8192 }, (_, i) => i), { chunks: [8192] }) })), selection: [[10, 20]] },
    // Inner chunks of shards, with their indexes.
    sharded: { entries: shardedEntries(group({ x: array(values, { chunks: [8] }) }), { factor: 4 }).entries, selection: [[4, 44]] },
  };
  for (const [name, { entries, selection }] of Object.entries(layouts)) {
    const held = gate();
    const { store, reads } = heldStore(entries, held);
    held.open();
    const root = await openZarr(store, { decodedChunkCacheBytes: 0 });
    const x = root.get('x');
    const expected = Array.from(await x.read(selection));
    held.close();
    reads.length = 0;
    await cancelOneOfTwo((sel, options) => x.read(sel, options), selection, expected, held, reads);
    const alone = new AbortController();
    const lone = x.read(selection, { signal: alone.signal });
    await turns();
    alone.abort(cancelled());
    await assert.rejects(lone, error => error.message === 'cancelled');
    held.open();
    assert.deepEqual(Array.from(await x.read(selection)), expected, `${name}: read anew after the work every read left`);
  }
});

test('HDF5: chunk index leaves, chunk groups and the chunk table shared by two reads; cancelling one never fails the other', async () => {
  for (const name of ['many_chunks/btree_levels_gzip', 'many_chunks/btree_levels']) {
    const held = gate();
    const base = bytesByteSource(hdf5Fixture('default-format.h5'), { name: 'held.h5' });
    const reads = [];
    let counting = false;
    const source = Object.freeze({
      size: base.size, name: base.name, identity: base.identity, policy: base.policy,
      async read(offset, length, options = {}) {
        if (counting) reads.push(`${offset}+${length}`);
        await held.pass(options.signal);
        return base.read(offset, length, options);
      },
    });
    held.open();
    const reference = await openHdf5(createByteReader(base), { load: [''] });
    const selection = [[8000, 10000]];
    const expected = Array.from(await reference.get(name).read(selection));
    // Opened, nothing of the dataset read yet: its table, leaves and chunks are read by the two reads.
    // Its link on a clock of its own, on which no request takes any time: how
    // far a read reaches past what it was asked for follows the link as
    // measured (a request a round trip's worth of bytes long,
    // `LinkMeter.maxRequestBytes`), and timed, a request held at the gate for
    // as long as a busy machine takes to get there was a slow link's, whose
    // opening then read the dataset the two reads below were to read.
    const root = await openHdf5(createByteReader(source, { clock: virtualTime().now }), { load: [''] });
    const node = root.get(name);
    held.close();
    counting = true;
    await cancelOneOfTwo((sel, options) => node.read(sel, options), selection, expected, held, reads);
    const alone = new AbortController();
    const lone = node.read([[12000, 14000]], { signal: alone.signal });
    await turns();
    alone.abort(cancelled());
    await assert.rejects(lone, error => error.message === 'cancelled');
    held.open();
    assert.deepEqual(Array.from(await node.read([[12000, 14000]])), Array.from(await reference.get(name).read([[12000, 14000]])),
      `${name}: read anew after the work every read left`);
    root.close();
    reference.close();
  }
});

test('a web host: ranges merged into one request serve the reads left when one is cancelled', async () => {
  const body = Uint8Array.from({ length: 4096 }, (_, i) => i % 251);
  const held = gate();
  let requests = 0;
  const fetchStub = async (url, init = {}) => {
    const range = /bytes=(\d+)-(\d+)/.exec(init.headers?.Range ?? init.headers?.range ?? '');
    requests++;
    await held.pass(init.signal);
    const [start, end] = range === null ? [0, body.length - 1] : [Number(range[1]), Number(range[2])];
    return new Response(body.slice(start, end + 1), {
      status: range === null ? 200 : 206,
      headers: { 'Content-Range': `bytes ${start}-${end}/${body.length}`, 'Content-Length': String(end - start + 1) },
    });
  };
  const store = httpStore('https://host.example/s.zarr/', { fetch: fetchStub });
  const first = new AbortController();
  const a = store.getRanges('x/0', [{ offset: 0, length: 100 }], { signal: first.signal });
  const b = store.getRanges('x/0', [{ offset: 120, length: 100 }], { signal: new AbortController().signal });
  await turns();
  assert.equal(requests, 1, 'one request for both reads');
  first.abort(cancelled());
  await assert.rejects(a, error => error.message === 'cancelled');
  held.open();
  assert.deepEqual(Array.from((await b)[0]), Array.from(body.subarray(120, 220)));
  assert.equal(requests, 1);
});

test('the byte reader: a request merged for two reads goes on for the one left', async () => {
  const bytes = Uint8Array.from({ length: 1 << 16 }, (_, i) => i % 253);
  const base = bytesByteSource(bytes, { name: 'merged.bin' });
  const held = gate();
  let requests = 0;
  const source = Object.freeze({
    size: base.size, name: base.name, identity: base.identity, policy: base.policy,
    async read(offset, length, options = {}) {
      requests++;
      await held.pass(options.signal);
      return base.read(offset, length, options);
    },
  });
  const reader = createByteReader(source);
  const first = new AbortController();
  const a = reader.read(1000, 100, { signal: first.signal });
  const b = reader.read(1000, 100, { signal: new AbortController().signal });
  await turns();
  first.abort(cancelled());
  await assert.rejects(a, error => error.message === 'cancelled');
  held.open();
  assert.deepEqual(Array.from(await b), Array.from(bytes.subarray(1000, 1100)));
  assert.equal(requests, 1, 'one request, not asked again');
});

// The AnnData reader's own shared work: what one gene read, field read or
// opening reads that later reads wait for. A read whose signal did not fire
// never fails with another's cancellation, nor with the opening's once the
// opening is over; a read made ahead of need that failed is read again.

/** `n` cells of `nVars` genes, each a Map of gene to a whole value (about a third of the genes each). */
function cellValues(n, nVars) {
  return Array.from({ length: n }, (_, cell) => new Map(Array.from({ length: nVars }, (_, gene) => gene)
    .filter(gene => (cell + 2 * gene) % 3 === 0)
    .map(gene => [gene, 1 + ((cell * 7 + gene) % 5)])));
}

/** Stored rows (cells' Maps) as a `csr` or `csc` matrix, its arrays in chunks of 8. */
function sparseOf(rows, nVars, format) {
  const data = [];
  const indices = [];
  const indptr = [0];
  const major = format === 'csr' ? rows.length : nVars;
  for (let m = 0; m < major; m++) {
    if (format === 'csr') {
      for (const gene of [...rows[m].keys()].sort((a, b) => a - b)) {
        indices.push(gene);
        data.push(rows[m].get(gene));
      }
    } else {
      rows.forEach((row, r) => {
        if (row.has(m)) {
          indices.push(r);
          data.push(row.get(m));
        }
      });
    }
    indptr.push(data.length);
  }
  const node = sparse({ format, data: Float32Array.from(data), indices: Int32Array.from(indices), indptr: Int32Array.from(indptr), shape: [rows.length, nVars] });
  for (const part of ['data', 'indices', 'indptr']) node.children[part].chunks = [8];
  return node;
}

/**
 * A dataset of `cells` stored in `order` (original positions), with `obs`
 * columns as stored; with a `seed`, written in priority order under it (the
 * order must be the seed's), with its levels and prefix counts.
 */
function datasetOf(cells, nVars, { format, order = cells.map((_, i) => i), seed = null, obs = {} }) {
  const n = cells.length;
  const rows = order.map(p => cells[p]);
  const columns = { _index: strings(order.map(p => `cell-${p}`)), ...obs };
  if (seed !== null) columns.cellucid_original_position = array(Uint32Array.from(order), { dtype: '<u4', chunks: [32] });
  const children = {
    obs: dataFrame(columns),
    var: dataFrame({ _index: strings(Array.from({ length: nVars }, (_, g) => `g${g}`)) }),
    obsm: mapping({ X_umap: dense(Float32Array.from(order.flatMap(p => [p % 11, p % 7])), [n, 2]) }),
    X: sparseOf(rows, nVars, format),
  };
  if (seed !== null) {
    const levels = prefixLevels(n);
    children.uns = mapping({ cellucid: mapping({ priority: mapping({
      seed: array([seed], { dtype: '<u8', shape: [], chunks: [] }),
      specVersion: array([1], { dtype: '<i8', shape: [], chunks: [] }),
      nObs: array([n], { dtype: '<i8', shape: [], chunks: [] }),
      levels: array(levels, { dtype: '<i8' }),
    }) }) });
    const table = [];
    for (let gene = 0; gene < nVars; gene++) {
      for (const level of levels) table.push(rows.slice(0, level).filter(row => row.has(gene)).length);
    }
    children.varm = mapping({ cellucid_prefix_counts: dense(Int32Array.from(table), [nVars, levels.length], { dtype: '<i4', chunks: [nVars, 1] }) });
  }
  return annData(children);
}

/** A cell order in priority order under `seed`. */
const byRank = (n, seed) => Array.from({ length: n }, (_, i) => i).sort((a, b) => rankOf(seed, a) - rankOf(seed, b));

/** Whether `key` is a chunk of the array at `path` (not its metadata). */
const chunkOf = path => key => key.startsWith(`${path}/`) && !key.slice(key.lastIndexOf('/') + 1).startsWith('.');

/**
 * An AnnData reader of `tree` whose chunk reads that `holds` names wait at
 * the gate `held` (open while the reader opens, unless `holdOpening`, and
 * closed once it has opened); a chunk `failOnce` names fails its first read.
 * `fetched`: the chunk keys served.
 */
async function heldReader(tree, holds, { cellSubset = null, signal = null, holdOpening = false, failOnce = () => false } = {}) {
  const held = gate();
  if (!holdOpening) held.open();
  const failed = new Set();
  const fetched = [];
  const base = memoryStore(zarrEntries(tree));
  const pass = async (key, options) => {
    if (failOnce(key) && !failed.has(key)) {
      failed.add(key);
      throw new Error(`${key} did not answer`);
    }
    if (holds(key)) await held.pass(options?.signal);
    fetched.push(key);
  };
  const store = Object.freeze({
    ...base,
    async get(key, options = {}) {
      await pass(key, options);
      return base.get(key, options);
    },
    async getRanges(key, ranges, options = {}) {
      await pass(key, options);
      return base.getRanges(key, ranges, options);
    },
  });
  const reader = new AnnDataReader();
  await reader.open(await openZarr(store, { decodedChunkCacheBytes: 0 }), { format: ZARR_FORMAT, name: 'held.zarr', decodedChunkBytes: 0, cellSubset, signal });
  held.close();
  return { reader, held, fetched };
}

/** A reader of `tree` with nothing held: what the held reads must answer. */
async function referenceReader(tree, cellSubset = null) {
  const reader = new AnnDataReader();
  await reader.open(await openZarr(memoryStore(zarrEntries(tree)), { decodedChunkCacheBytes: 0 }), { format: ZARR_FORMAT, name: 'reference.zarr', decodedChunkBytes: 0, cellSubset });
  return reader;
}

test('the AnnData reader: work later reads wait for is shared, and cancelling one read never fails another', async t => {
  const cells = cellValues(120, 4);
  // Two reads that wait for the same work: the first cancelled once both
  // wait, the second answered.
  const twoReads = async ({ held, read, expected, what }) => {
    const first = new AbortController();
    const a = read(first.signal);
    await turns();
    const b = read(new AbortController().signal);
    await turns();
    assert.ok(held.waiting() > 0, `${what}: the shared work waits at the store`);
    first.abort(cancelled());
    await assert.rejects(a, error => error.message === 'cancelled', `${what}: the cancelled read gets its own reason`);
    held.open();
    expected(await b, `${what}: the other read is answered, not failed with the first's cancellation`);
  };

  await t.test('a priority-ordered file\'s prefix counts of the levels around a gene\'s rows', async () => {
    const seed = 9;
    const priority = datasetOf(cells, 4, { format: 'csc', order: byRank(120, seed), seed });
    const prefix = { mode: 'subsample', k: 60 };
    const reference = await referenceReader(priority, prefix);
    const whole = await reference.getMatrixColumn('X', 1);
    reference.close();
    const { reader, held } = await heldReader(priority, chunkOf('varm/cellucid_prefix_counts'), { cellSubset: prefix });
    held.open();
    await reader.getMatrixColumn('X', 1);
    held.close();
    await twoReads({
      held,
      what: 'prefix counts',
      read: signal => reader.getMatrixColumn('X', 1, { rows: [20, 40], signal }),
      expected: (column, message) => assert.deepEqual(Array.from(column), Array.from(whole.slice(20, 40)), message),
    });
    // One read alone, cancelled: the work stops (nothing waits at the
    // store), and the next read reads it anew.
    held.close();
    const alone = new AbortController();
    const lone = reader.getMatrixColumn('X', 1, { rows: [4, 9], signal: alone.signal });
    await turns();
    assert.ok(held.waiting() > 0);
    alone.abort(cancelled());
    await assert.rejects(lone, error => error.message === 'cancelled');
    await turns();
    assert.equal(held.waiting(), 0, 'the work every read left stopped');
    held.open();
    assert.deepEqual(Array.from(await reader.getMatrixColumn('X', 1, { rows: [4, 9] })), Array.from(whole.slice(4, 9)), 'read anew after the work every read left');
    reader.close();
  });

  // A subsample of a file in its own order.
  const ids = BigInt64Array.from({ length: 120 }, (_, cell) => (cell === 77 ? 2n ** 60n + 3n : BigInt(cell * 1000)));
  const plain = datasetOf(cells, 4, { format: 'csr', obs: { id: array(ids, { dtype: '<i8', chunks: [16] }) } });
  const uniform = { mode: 'subsample', method: 'uniform', seed: 5, k: 50 };
  const sample = await referenceReader(plain, uniform);
  const gene = await sample.getMatrixColumn('X', 2);
  const idField = await sample.getObsField('id');
  sample.close();

  await t.test('a subsample\'s kept rows\' pointers, read before a gene', async () => {
    const { reader, held } = await heldReader(plain, chunkOf('X/indptr'), { cellSubset: uniform });
    await twoReads({
      held,
      what: 'kept rows\' pointers',
      read: signal => reader.getMatrixColumn('X', 2, { signal }),
      expected: (column, message) => assert.deepEqual(Array.from(column), Array.from(gene), message),
    });
    reader.close();
  });

  await t.test('a subsample\'s rows in store order, made once for every read', async () => {
    const { reader, held } = await heldReader(plain, chunkOf('X/indptr'), { cellSubset: uniform });
    const X = reader._requireMatrixElement('X');
    let made = null;
    await twoReads({
      held,
      what: 'rows in store order',
      read: signal => reader._storeOrderMatrix(X, 0, X.nRows, { signal }),
      expected: (rows, message) => {
        made = rows;
        assert.equal(rows.pointers.length, X.nRows + 1, message);
      },
    });
    assert.equal(await reader._storeOrderMatrix(X, 0, X.nRows), made, 'made once, kept for the segment that takes it');
    reader.close();
  });

  await t.test('a matrix\'s row access, opened once while a read that waited for it is cancelled', async () => {
    const tree = datasetOf(cells, 4, { format: 'csr' });
    const { reader, held, fetched } = await heldReader(tree, chunkOf('X/indptr'));
    const X = reader._requireMatrixElement('X');
    const first = new AbortController();
    const a = reader._matrixRows(X, first.signal);
    await turns();
    first.abort(cancelled());
    await assert.rejects(a, error => error.message === 'cancelled');
    // The open the cancelled read left goes on, and the next read takes it.
    held.open();
    await turns(20);
    await reader._matrixRows(X, null);
    const pointerChunks = fetched.filter(chunkOf('X/indptr'));
    assert.equal(new Set(pointerChunks).size, pointerChunks.length, `the row pointers were read once: ${pointerChunks.join(' ')}`);
    reader.close();
  });

  await t.test('whether a matrix holds counts: its first values, read once for every asker', async () => {
    const tree = datasetOf(cells, 4, { format: 'csr' });
    const { reader, held } = await heldReader(tree, chunkOf('X/data'));
    await twoReads({
      held,
      what: 'first values',
      read: signal => reader.probeMapping({ signal }),
      expected: (probes, message) => assert.equal(probes.X.counts, true, message),
    });
    // Alone, cancelled: its one chunk read stops; the next ask reads it again.
    const other = await heldReader(tree, chunkOf('X/data'));
    const alone = new AbortController();
    const lone = assert.rejects(other.reader.probeMapping({ signal: alone.signal }), error => error.message === 'cancelled');
    await turns();
    assert.equal(other.held.waiting(), 1);
    alone.abort(cancelled());
    await turns();
    assert.equal(other.held.waiting(), 0, 'the first values\' read stopped once no one waited for it');
    await lone;
    other.held.open();
    assert.equal((await other.reader.probeMapping()).X.counts, true);
    reader.close();
    other.reader.close();
  });

  await t.test('a 64-bit integer column scanned once for identifiers past 2^53', async () => {
    const { reader, held } = await heldReader(plain, chunkOf('obs/id'), { cellSubset: uniform });
    await twoReads({
      held,
      what: 'identifier scan',
      read: signal => reader.getObsField('id', { signal }),
      expected: (field, message) => assert.deepEqual(field, idField, message),
    });
    reader.close();
  });
});

test('what an opening reads ahead is the store\'s: a stopped opening signal or a read that failed never fails a later read', async t => {
  const cells = cellValues(120, 4);
  /**
   * The reads `holds` names held while the dataset opens with a signal that
   * is stopped once it has opened; then the reads `holds` names failing once
   * while it opens. A gene read after either is answered.
   */
  const readAfter = async (tree, holds, cellSubset, gene, what) => {
    const reference = await referenceReader(tree, cellSubset);
    const expected = Array.from(await reference.getMatrixColumn('X', gene));
    reference.close();
    const opening = new AbortController();
    const stopped = await heldReader(tree, holds, { cellSubset, holdOpening: true, signal: opening.signal });
    // The opening is over, what it read ahead still being read: its signal stops nothing now.
    opening.abort(cancelled());
    stopped.held.open();
    assert.deepEqual(Array.from(await stopped.reader.getMatrixColumn('X', gene)), expected, `${what}, the opening's signal stopped after it opened`);
    stopped.reader.close();
    const failing = await heldReader(tree, () => false, { cellSubset, failOnce: holds });
    failing.held.open();
    await turns();
    assert.deepEqual(Array.from(await failing.reader.getMatrixColumn('X', gene)), expected, `${what}, read again after its read ahead failed`);
    assert.ok(failing.fetched.some(holds), `${what}: read`);
    failing.reader.close();
  };

  await t.test('the title', async () => {
    const tree = datasetOf(cells, 4, { format: 'csr' });
    tree.children.uns = mapping({ title: strings(['A planted title']) });
    const opening = new AbortController();
    const { reader, held } = await heldReader(tree, chunkOf('uns/title'), { holdOpening: true, signal: opening.signal });
    opening.abort(cancelled());
    held.open();
    assert.equal((await reader.getDatasetMetadata()).title, 'A planted title', 'the title read ahead is the store\'s');
    reader.close();
  });

  await t.test('a CSC matrix\'s column pointers', async () => {
    await readAfter(datasetOf(cells, 4, { format: 'csc' }), chunkOf('X/indptr'), null, 3, 'column pointers');
  });

  await t.test('a priority-ordered file\'s prefix counts of the level it opens', async () => {
    const seed = 21;
    const priority = datasetOf(cells, 4, { format: 'csc', order: byRank(120, seed), seed });
    await readAfter(priority, chunkOf('varm/cellucid_prefix_counts'), { mode: 'subsample', k: 60 }, 2, 'prefix counts');
  });
});

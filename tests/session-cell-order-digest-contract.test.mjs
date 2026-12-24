/**
 * The cell-order digest a session records (`data/cell-order-digest.js`) is
 * a function of the cells and their stored coordinates only: each cell is
 * named by its original position, its embedding values rounded to float32,
 * and the cells are summed. So the same cells of the same file digest alike
 * however they were opened -- whole, grown step by step, raised or lowered
 * by Apply, cut in place to a session's share, in priority order or as the
 * file gives them -- and the reader worker answers the digest from what it
 * summed while reading (`EmbeddingPayloads.cellOrderDigest`), reading only
 * the rows its sums do not cover. Over the names basis (a dataset whose
 * mapping enables no stored embedding) a cell's obs name, as stored, stands
 * for its coordinates, under the same rule (`reader/names.js`). Cells that
 * are not open digest the same from the file (`reader/stored-cell-order.js`).
 */
import './helpers/anndata-reader-in-process.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { annData, countingStore, dataFrame, dense, mapping, strings } from './helpers/anndata-store.mjs';
import { zippedStoreEntries } from './helpers/zarr-corpus.mjs';
import { memoryStore, openZarr } from '../assets/js/formats/zarr/index.js';
import { AnnDataReader } from '../assets/js/data/anndata/reader.js';
import { storedCellOrderDigest } from '../assets/js/data/anndata/reader/stored-cell-order.js';
import { ZARR_FORMAT } from '../assets/js/data/anndata/elements.js';
import { EmbeddingPayloads } from '../assets/js/data/embedding-payload.js';
import {
  CELL_ORDER_BLOCK_ROWS,
  CELL_ORDER_NAMES_ROUTE,
  CellOrderSums,
  addCellOrderNameSums,
  addCellOrderSums,
  cellOrderDigest,
  cellOrderDigestOf,
  cellOrderNameDigest,
  nameHash,
} from '../assets/js/data/cell-order-digest.js';
import { fieldDigest, fieldSums } from '../assets/js/data/field-digest.js';
import { geneOrderDigest } from '../assets/js/data/anndata/var-axes.js';
import { createMulberry32 } from '../assets/js/app/utils/random-utils.js';
import { AnnDataFileSource } from '../assets/js/data/anndata-file-source.js';
import { storedObsm } from './helpers/stored-obsm.mjs';

const PRIORITY_FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'priority');

test('the digest is MurmurHash3 lanes of (original position, float32 words), summed, then finalised', () => {
  // Independent reference values (a byte-wise MurmurHash3_x86_32 in Python):
  // the cell at original position 7 with values (1.5, -2.25, 3).
  assert.deepEqual(
    addCellOrderSums({ low: 0, high: 0 }, new Float32Array([1.5, -2.25, 3]), 3, [7]),
    { low: 2472614701, high: 112963305 },
  );
  const values = [1.5, -2.25, 3, 0, 7, -0, NaN, 1e-30, 5, 0.1, 0.2, 0.3];
  assert.equal(cellOrderDigest(new Float64Array(values), 3, new Uint32Array([0, 1, 2, 3])), '30502b9d6c160185');
  assert.equal(cellOrderDigest(new Float32Array(values), 3, new Uint32Array([10, 4, 2, 9])), '3ffd095e4f30cb78');
  assert.equal(cellOrderDigest(new Float64Array(values.slice(0, 8)), 2, new Uint32Array([0, 1, 2, 3])), '296f85d2505a0788');
  assert.equal(cellOrderDigest(new Float32Array(values.slice(0, 4)), 1, new Uint32Array([5, 6, 7, 8])), 'ea497757a7c4d82b');
  // Null originals: row i is original position i.
  assert.equal(cellOrderDigest(new Float32Array(values), 3), '30502b9d6c160185');
});

test('over the names, each cell is its original position and the MurmurHash3 of its name\'s UTF-8 bytes', () => {
  // MurmurHash3_x86_32 under seed 0, its published values.
  assert.equal(nameHash('test'), 0xba6bd213);
  assert.equal(nameHash('Hello, world!'), 0xc0363e43);
  assert.equal(nameHash('The quick brown fox jumps over the lazy dog'), 0x2e4ff723);
  // An empty name, tails of 1, 2 and 3 bytes, a barcode of whole blocks and
  // a tail, a name of 2-byte UTF-8 characters; the digest over them with
  // and without listed positions (independent values: a vectorised numpy
  // MurmurHash3, and the R form in 16-bit halves).
  const names = ['', 'a', 'ab', 'abc', 'AAACCTGAGAAACCAT-1', 'Zelle-ü-1'];
  assert.deepEqual(names.map(nameHash), [0, 1009084850, 2613040991, 3017643002, 3152246141, 1077386593]);
  assert.equal(cellOrderNameDigest(names), '145a9cf5a01d9f0e');
  assert.equal(cellOrderNameDigest(names, new Uint32Array([5, 0, 9, 2, 7, 3])), 'fbe54b71f0f03b1d');
  assert.equal(cellOrderNameDigest(['test'], new Uint32Array([7])), 'b2ee94aa1caca3bb');
  assert.deepEqual(addCellOrderNameSums({ low: 0, high: 0 }, ['test'], [7]), { low: 3269183745, high: 1038015100 });
  // A name longer than any before it: its bytes are all read.
  const long = 'é'.repeat(5000);
  assert.notEqual(nameHash(long), nameHash(`${'é'.repeat(4999)}e`));
  // The cells, not their order; another name at a position digests differently.
  assert.equal(cellOrderNameDigest(['b', 'a'], new Uint32Array([1, 0])), cellOrderNameDigest(['a', 'b']));
  assert.notEqual(cellOrderNameDigest(['b', 'a']), cellOrderNameDigest(['a', 'b']));
});

test('two files with their genes in another order have another digest; names written apart by a writer have the same', () => {
  const genes = ['Gcg', 'Ins1', 'Ppy', 'HLA_A', 'TBCE', 'TBCE'];
  const digest = geneOrderDigest(genes);
  // Every gene at its own place: any two that change places are seen, the first and the last too.
  for (const [a, b] of [[0, 1], [2, 3], [0, 5]]) {
    const swapped = [...genes];
    [swapped[a], swapped[b]] = [genes[b], genes[a]];
    assert.notEqual(geneOrderDigest(swapped), digest, `places ${a} and ${b}`);
  }
  assert.notEqual(geneOrderDigest(genes.slice(1)), digest);
  assert.equal(geneOrderDigest(['Gcg', 'Ins1', 'Ppy', 'HLA-A', 'TBCE', 'TBCE-1']), digest);
  // Each name with its place, counted from 0, as the packages compute it.
  assert.equal(geneOrderDigest(['', 'a', 'ab', 'abc']), cellOrderNameDigest(['', 'a', 'ab', 'abc'], Uint32Array.of(0, 1, 2, 3)));
});

test('a column\'s digest is of what each cell carries: its label, or its number as float32', async () => {
  /** The digest of a column whose open cell `i` is position `originals[i]`; null: `i`. */
  const digestOf = (column, originals = null) => fieldDigest(column, (part, first) => fieldSums(part, originals, first));
  // The names' hashes above, each a label of one cell; the same cells whatever number each label has in the column.
  const labels = ['T', 'B', '', 'NK'];
  const digest = await digestOf({ codes: Uint8Array.of(0, 1, 1, 255, 2), labels });
  assert.match(digest, /^[0-9a-f]{16}$/);
  assert.equal(await digestOf({ codes: Uint16Array.of(2, 0, 0, 65535, 1), labels: ['B', '', 'T'] }), digest, 'the order of the labels, and one no cell carries');
  assert.equal(await digestOf({ codes: Uint8Array.of(2, 255, 1, 1, 0), labels }, [4, 3, 2, 1, 0]), digest, 'the cells read in another order');
  assert.notEqual(await digestOf({ codes: Uint8Array.of(1, 0, 1, 255, 2), labels }), digest, 'two cells changed places');
  assert.notEqual(await digestOf({ codes: Uint8Array.of(0, 1, 1, 2, 2), labels }), digest, 'an empty label is a label');
  assert.notEqual(await digestOf({ codes: Uint8Array.of(0, 1, 1, 255, 2), labels: ['T cell', 'B', '', 'NK'] }), digest, 'a label by another name');
  // A label is its text, as it is shown.
  assert.equal(await digestOf({ codes: Uint8Array.of(0, 1), labels: [1, true] }), await digestOf({ codes: Uint8Array.of(0, 1), labels: ['1', 'true'] }));
  const values = Float64Array.of(0.1, NaN, -3, 16777217);
  assert.equal(await digestOf({ values }), cellOrderDigest(values, 1));
  assert.equal(await digestOf({ values: Float32Array.from(values) }), cellOrderDigest(values, 1));
  // More cells than one part holds.
  const many = Uint8Array.from({ length: 1_100_000 }, (_, at) => at % 3);
  const reversed = many.slice().reverse();
  assert.equal(await digestOf({ codes: reversed, labels }, Uint32Array.from(many, (_, at) => many.length - 1 - at)), await digestOf({ codes: many, labels }));
});

test('the digest names cells, not rows: any order, any parts, stored float64 or float32', () => {
  const random = createMulberry32(5);
  const n = 500;
  const stored = Float64Array.from({ length: n * 2 }, () => (random() - 0.5) * 40);
  const originals = Uint32Array.from({ length: n }, (_, i) => i);
  const whole = cellOrderDigest(stored, 2, originals);
  // The same cells listed in another order.
  const order = Uint32Array.from(originals).sort((a, b) => ((a * 7919) % n) - ((b * 7919) % n));
  const permuted = new Float64Array(n * 2);
  order.forEach((cell, row) => permuted.set(stored.subarray(cell * 2, cell * 2 + 2), row * 2));
  assert.equal(cellOrderDigest(permuted, 2, order), whole);
  // Rounded to float32 first: the same digest.
  assert.equal(cellOrderDigest(Float32Array.from(stored), 2, originals), whole);
  // Sums of parts add.
  const head = addCellOrderSums({ low: 0, high: 0 }, stored.subarray(0, 300), 2, null);
  const tail = addCellOrderSums({ low: 0, high: 0 }, stored.subarray(300), 2, null, 150);
  assert.equal(cellOrderDigestOf({ low: (head.low + tail.low) >>> 0, high: (head.high + tail.high) >>> 0 }, n), whole);
  // Another cell at a position, or other values, digest differently.
  const swapped = Uint32Array.from(originals);
  [swapped[0], swapped[1]] = [swapped[1], swapped[0]];
  assert.notEqual(cellOrderDigest(stored, 2, swapped), whole);
  const moved = Float64Array.from(stored);
  moved[3] += 1e-3;
  assert.notEqual(cellOrderDigest(moved, 2, originals), whole);
  // Every NaN is one NaN.
  const nanA = new Float32Array([NaN, 1]);
  const nanB = new Float32Array(2);
  new Uint32Array(nanB.buffer)[0] = 0x7f800001;
  nanB[1] = 1;
  assert.equal(cellOrderDigest(nanA, 2), cellOrderDigest(nanB, 2));
});

test('block sums: a prefix keeps its whole blocks, a reordered total keeps only the total', () => {
  const random = createMulberry32(11);
  const n = 3 * CELL_ORDER_BLOCK_ROWS + 123;
  const stored = Float32Array.from({ length: n * 3 }, () => random() * 10);
  const sums = new CellOrderSums();
  sums.add(stored.subarray(0, 5000 * 3), 3, 0, null);
  sums.add(stored.subarray(5000 * 3), 3, 5000, null);
  assert.equal(sums.digest(), cellOrderDigest(stored, 3));
  assert.throws(() => sums.add(stored.subarray(0, 3), 3, 7, null), { code: 'cell-order-digest-rows' });
  const cut = sums.prefix(2 * CELL_ORDER_BLOCK_ROWS + 10);
  assert.equal(cut.covered, 2 * CELL_ORDER_BLOCK_ROWS, 'the block the cut goes through is read again');
  cut.add(stored.subarray(cut.covered * 3, (2 * CELL_ORDER_BLOCK_ROWS + 10) * 3), 3, cut.covered, null);
  assert.equal(cut.digest(), cellOrderDigest(stored.subarray(0, (2 * CELL_ORDER_BLOCK_ROWS + 10) * 3), 3));
  assert.equal(sums.prefix(n).digest(), sums.digest(), 'the whole prefix is the whole');
  const reordered = CellOrderSums.reordered(sums);
  assert.equal(reordered.digest(), sums.digest());
  assert.equal(reordered.extendable, false);
  assert.equal(reordered.prefix(10).covered, 0);
});

/** A store of `n` cells whose UMAP and PCA are float32 and float64, chunked across the digest's blocks. */
function tree(n, seed = 3) {
  const random = createMulberry32(seed);
  return annData({
    obs: dataFrame({ _index: strings(Array.from({ length: n }, (_, i) => `cell-${i}`), { chunks: [4000] }) }),
    var: dataFrame({ _index: strings(['g0', 'g1']) }),
    obsm: mapping({
      X_umap: dense(Float32Array.from({ length: n * 2 }, () => (random() - 0.5) * 30), [n, 2], { chunks: [3000, 2] }),
      X_pca: dense(Float64Array.from({ length: n * 3 }, () => (random() - 0.5) * 7), [n, 3], { chunks: [2500, 3] }),
    }),
    X: dense(new Float32Array(n * 2), [n, 2], { chunks: [5000, 2] }),
  });
}

/** Readers of one store, each later one carrying the one before, as the reader worker opens them. */
async function sharedStore(root) {
  let previous = null;
  return {
    async open(cellSubset) {
      const reader = new AnnDataReader();
      await reader.open(root, { format: ZARR_FORMAT, name: 'cells.zarr', decodedChunkBytes: 0, cellSubset, carry: previous });
      if (previous !== null) {
        previous.releaseStore();
        previous.close();
      }
      previous = reader;
      return reader;
    },
  };
}

async function openRoot(n) {
  const { store } = countingStore(tree(n));
  return openZarr(store, { decodedChunkCacheBytes: 0 });
}

/** Record the open rows each `obsm` read of `reader` asks for. */
function spyRows(reader) {
  const rows = [];
  const read = reader.readObsmColumns.bind(reader);
  reader.readObsmColumns = (key, columns, options = {}) => {
    rows.push(options.rows ?? [0, reader.nObs]);
    return read(key, columns, options);
  };
  return rows;
}

/** The digest of the open cells computed from scratch: their stored values, named by original position. */
async function referenceDigest(reader, key, columns) {
  const subset = reader.cellSubset;
  const originals = subset.openOrder ?? subset.kept ?? Uint32Array.from({ length: reader.nObs }, (_, i) => i);
  return cellOrderDigest(await reader.readObsmColumns(key, columns), columns.length, originals);
}

const N = 20_000;
const subsample = k => ({ mode: 'subsample', method: 'uniform', k, seed: 9 });

test('grown in place, step by step, digests as the same cells opened directly', async () => {
  const root = await openRoot(N);
  const opened = await sharedStore(root);
  let reader = await opened.open(subsample(2_000));
  await reader.readEmbedding('X_umap', [0, 1], true);
  let shown = 2_000;
  for (const k of [7_000, 14_321]) {
    reader = await opened.open(subsample(k));
    // The page reads the added rows of the embedding it shows, in its frame.
    await reader.readEmbedding('X_umap', [0, 1], true, { rows: [shown, k] });
    shown = k;
  }
  const rows = spyRows(reader);
  const grown = await reader.readCellOrderDigest('X_umap', [0, 1]);
  assert.deepEqual(rows, [], 'summed as the rows were read: nothing is read for the digest');
  const direct = await (await sharedStore(await openRoot(N))).open(subsample(14_321));
  assert.equal(await direct.readCellOrderDigest('X_umap', [0, 1]), grown);
  assert.equal(grown, await referenceDigest(direct, 'X_umap', [0, 1]));
  // An embedding never read in this opening is read for its digest alone.
  assert.equal(await reader.readCellOrderDigest('X_pca', [0, 1, 2]), await referenceDigest(direct, 'X_pca', [0, 1, 2]));
});

test('Apply raise and lower: the digest is the opened cells\' whatever the frame, and a cut reads under one block', async () => {
  const root = await openRoot(N);
  const opened = await sharedStore(root);
  let reader = await opened.open(subsample(15_000));
  await reader.readEmbedding('X_pca', [0, 1, 2], false);
  // Lower: cut in place to the first 5,000 open cells.
  reader = await opened.open(subsample(5_000));
  let rows = spyRows(reader);
  const lowered = await reader.readCellOrderDigest('X_pca', [0, 1, 2]);
  assert.equal(rows.length, 1);
  assert.ok(rows[0][1] === 5_000 && rows[0][1] - rows[0][0] < CELL_ORDER_BLOCK_ROWS, `read ${rows[0]}`);
  const direct = await (await sharedStore(await openRoot(N))).open(subsample(5_000));
  assert.equal(lowered, await direct.readCellOrderDigest('X_pca', [0, 1, 2]));
  // Raise again: the added rows read by the page complete the sums.
  reader = await opened.open(subsample(18_000));
  await reader.readEmbedding('X_pca', [0, 1, 2], false, { rows: [5_000, 18_000] });
  rows = spyRows(reader);
  const raised = await reader.readCellOrderDigest('X_pca', [0, 1, 2]);
  assert.deepEqual(rows, []);
  const directRaised = await (await sharedStore(await openRoot(N))).open(subsample(18_000));
  assert.equal(raised, await referenceDigest(directRaised, 'X_pca', [0, 1, 2]));
});

test('a session saved on 10% checks against the same cells cut in place from a whole opening', async () => {
  const entries = await zippedStoreEntries(path.join(PRIORITY_FIXTURES, 'written.zarr.zip'));
  const root = await openZarr(memoryStore(entries), { decodedChunkCacheBytes: 0 });
  // Saved on a 10% opening of the priority-ordered file: its first 30 rows.
  const saved = await (await sharedStore(root)).open({ mode: 'subsample', k: 30 });
  await saved.readEmbedding('X_umap', [0, 1], true);
  const savedDigest = await saved.readCellOrderDigest('X_umap', [0, 1]);
  // Restored in a tab where the file is open whole, its embedding shown: the
  // restore cuts in place to the session's cells (`kept`).
  const opened = await sharedStore(root);
  const whole = await opened.open(null);
  await whole.readEmbedding('X_umap', [0, 1], true);
  const cut = await opened.open({ mode: 'kept', spec: saved.cellSubset.spec, kept: saved.cellSubset.kept });
  assert.equal(cut.nObs, 30);
  assert.equal(await cut.readCellOrderDigest('X_umap', [0, 1]), savedDigest);
  // And from a 20% opening.
  const opened20 = await sharedStore(root);
  const twenty = await opened20.open({ mode: 'subsample', k: 60 });
  await twenty.readEmbedding('X_umap', [0, 1], false);
  const cut20 = await opened20.open({ mode: 'kept', spec: saved.cellSubset.spec, kept: saved.cellSubset.kept });
  assert.equal(await cut20.readCellOrderDigest('X_umap', [0, 1]), savedDigest);
});

test('a priority-ordered file and the same cells as given digest alike', async () => {
  const entries = await zippedStoreEntries(path.join(PRIORITY_FIXTURES, 'written.zarr.zip'));
  const priority = await (await sharedStore(await openZarr(memoryStore(entries), { decodedChunkCacheBytes: 0 }))).open(null);
  const order = priority.cellSubset.openOrder;
  assert.ok(order !== null && order.some((p, i) => p !== i), 'the file stores its cells in priority order');
  const stored = await priority.readObsmColumns('X_umap', [0, 1]);
  // The same cells in their original order, as a file that records no order.
  const n = priority.nObs;
  const given = new Float32Array(n * 2);
  for (let row = 0; row < n; row++) given.set(stored.subarray(row * 2, row * 2 + 2), order[row] * 2);
  const { store } = countingStore(annData({
    obs: dataFrame({ _index: strings(Array.from({ length: n }, (_, i) => `cell${i}`)) }),
    var: dataFrame({ _index: strings(['a']) }),
    obsm: mapping({ X_umap: dense(given, [n, 2]) }),
    X: dense(new Float32Array(n), [n, 1]),
  }));
  const asGiven = await (await sharedStore(await openZarr(store, { decodedChunkCacheBytes: 0 }))).open(null);
  assert.equal(asGiven.cellSubset?.openOrder ?? null, null);
  await priority.readEmbedding('X_umap', [0, 1], true);
  assert.equal(await priority.readCellOrderDigest('X_umap', [0, 1]), await asGiven.readCellOrderDigest('X_umap', [0, 1]));
  // Their 10% subsamples (the priority file's first rows; the given file's
  // cells of the same specification, opened in priority order) too.
  const prioritySubset = await (await sharedStore(await openZarr(memoryStore(entries), { decodedChunkCacheBytes: 0 }))).open({ mode: 'subsample', k: 30 });
  const spec = prioritySubset.cellSubset.spec;
  const givenSubset = await (await sharedStore(await openZarr(store, { decodedChunkCacheBytes: 0 }))).open({ mode: 'kept', spec: { ...spec }, kept: prioritySubset.cellSubset.kept });
  assert.equal(await prioritySubset.readCellOrderDigest('X_umap', [0, 1]), await givenSubset.readCellOrderDigest('X_umap', [0, 1]));
});

/** The names digest of the open cells computed from scratch: their stored names, named by original position. */
async function referenceNameDigest(reader) {
  const subset = reader.cellSubset;
  const originals = subset.openOrder ?? subset.kept ?? Uint32Array.from({ length: reader.nObs }, (_, i) => i);
  return cellOrderNameDigest(await reader.readObsNames({ rows: [0, reader.nObs] }), originals);
}

test('over the names, a subsample grown, cut or opened directly digests as the same cells, and nothing of the names is kept', async () => {
  const root = await openRoot(N);
  const opened = await sharedStore(root);
  let reader = await opened.open(subsample(3_000));
  const small = await reader.readCellOrderNameDigest();
  assert.equal(small, await referenceNameDigest(reader));
  reader = await opened.open(subsample(12_000));
  const grown = await reader.readCellOrderNameDigest();
  const direct = await (await sharedStore(await openRoot(N))).open(subsample(12_000));
  assert.equal(await direct.readCellOrderNameDigest(), grown);
  assert.notEqual(grown, small);
  reader = await opened.open(subsample(3_000));
  assert.equal(await reader.readCellOrderNameDigest(), small, 'cut back in place: the first cells again');
  // Only the digest is kept: the names read for it are not held as the obs index.
  assert.equal(reader._cache.has('obs_names'), false);
  // Every cell open digests as the file's names in its order.
  const whole = await (await sharedStore(await openRoot(N))).open(null);
  assert.equal(await whole.readCellOrderNameDigest(), cellOrderNameDigest(Array.from({ length: N }, (_, i) => `cell-${i}`)));
});

test('over the names, a priority-ordered file and the same cells as given digest alike', async () => {
  const entries = await zippedStoreEntries(path.join(PRIORITY_FIXTURES, 'written.zarr.zip'));
  const priority = await (await sharedStore(await openZarr(memoryStore(entries), { decodedChunkCacheBytes: 0 }))).open(null);
  const order = priority.cellSubset.openOrder;
  assert.ok(order !== null && order.some((p, i) => p !== i), 'the file stores its cells in priority order');
  const names = await priority.readObsNames({ rows: [0, priority.nObs] });
  const given = new Array(priority.nObs);
  names.forEach((name, row) => { given[order[row]] = name; });
  assert.equal(await priority.readCellOrderNameDigest(), cellOrderNameDigest(given));
});

test('cells that are not open are digested from the file, as the same cells opened are: over a map or the names', async () => {
  const root = await openRoot(N);
  const opened = async subset => (await sharedStore(root)).open(subset);
  const whole = await opened(null);
  const small = await opened(subsample(3_000));
  const large = await opened(subsample(12_000));
  const { kept } = small.cellSubset;
  for (const [key, columns, digestOf] of [
    ['X_umap', [0, 1], reader => reader.readCellOrderDigest('X_umap', [0, 1])],
    // Columns that are not the array's first, stored as float64.
    ['X_pca', [2, 1], reader => reader.readCellOrderDigest('X_pca', [2, 1])],
    [null, null, reader => reader.readCellOrderNameDigest()],
  ]) {
    const some = await digestOf(small);
    const all = await digestOf(whole);
    assert.notEqual(some, all);
    for (const reader of [whole, small, large]) {
      assert.equal(await storedCellOrderDigest(reader, key, columns, kept), some, `${key}: a list of cells, ${reader.nObs} open`);
      assert.equal(await storedCellOrderDigest(reader, key, columns, null), all, `${key}: every cell, ${reader.nObs} open`);
    }
  }
  assert.equal(whole._cache.has('obs_names'), false, 'only the digest is kept');

  // A file that stores its cells in priority order: each cell is named by its original position all the same.
  const entries = await zippedStoreEntries(path.join(PRIORITY_FIXTURES, 'written.zarr.zip'));
  const priority = async subset => (await sharedStore(await openZarr(memoryStore(entries), { decodedChunkCacheBytes: 0 }))).open(subset);
  const [every, first] = [await priority(null), await priority({ mode: 'subsample', k: 30 })];
  for (const [reader, cells, as] of [[every, first.cellSubset.kept, first], [first, null, every]]) {
    assert.equal(await storedCellOrderDigest(reader, 'X_umap', [0, 1], cells), await as.readCellOrderDigest('X_umap', [0, 1]));
    assert.equal(await storedCellOrderDigest(reader, null, null, cells), await as.readCellOrderNameDigest());
  }
});

test('over the names, more cells than one step reads digest as one pass over them', async () => {
  // Past one step of the names read (64 blocks of the digest's rows), in
  // index chunks that do not divide it.
  const n = 64 * CELL_ORDER_BLOCK_ROWS + 1_234;
  const names = Array.from({ length: n }, (_, i) => `AAAC${i.toString(36)}-1`);
  const { store } = countingStore(annData({
    obs: dataFrame({ _index: strings(names, { chunks: [50_000] }) }),
    var: dataFrame({ _index: strings(['g0']) }),
    obsm: mapping({}),
    X: dense(new Float32Array(n), [n, 1], { chunks: [100_000, 1] }),
  }));
  const reader = await (await sharedStore(await openZarr(store, { decodedChunkCacheBytes: 0 }))).open(null);
  assert.equal(await reader.readCellOrderNameDigest(), cellOrderNameDigest(names));
});

test('the same cells opened again in another order keep the total they were summed to', async () => {
  const stored = Float32Array.from({ length: 40 }, (_, i) => i * 1.25);
  const read = (key, columns, { rows = null } = {}) => {
    const [a, b] = rows ?? [0, 20];
    return Promise.resolve(stored.slice(a * 2, b * 2));
  };
  const before = new EmbeddingPayloads(read, { cellNames: async cells => cells.map(cell => `cell${cell}`), cellCount: () => 20, originals: () => null });
  await before.embedding('X_umap', [0, 1], true);
  // Open order reversed: open row i is original position 19 - i, and a
  // reader reading rows would get these cells' values in that order.
  const reversed = Uint32Array.from({ length: 20 }, (_, i) => 19 - i);
  const after = new EmbeddingPayloads(() => { throw new Error('nothing is read'); }, { cellNames: async cells => cells.map(cell => `cell${cell}`), cellCount: () => 20, originals: () => reversed });
  after.adoptCellOrderSums(before, { shared: 0, sameCells: true });
  assert.equal(await after.cellOrderDigest('X_umap', [0, 1]), await before.cellOrderDigest('X_umap', [0, 1]));
  assert.equal(await before.cellOrderDigest('X_umap', [0, 1]), cellOrderDigest(stored, 2));
});

test('through the reader worker, an .h5ad and a .zarr.zip of the same cells digest alike, as their stored values say', async t => {
  const log = console.log;
  console.log = () => {};
  t.after(() => { console.log = log; });
  const digests = [];
  for (const file of ['data-mapping-full.h5ad', 'data-mapping-full.zarr.zip']) {
    const bytes = await readFile(new URL(`./browser/fixtures/${file}`, import.meta.url));
    const source = new AnnDataFileSource();
    t.after(() => source.clear());
    await source.loadFile(new File([bytes], file));
    const adapter = source.getAdapter();
    const index = adapter.getMappingCandidates().obsm.findIndex(item => item.key === 'X_umap');
    const digest = await adapter.getCellOrderDigest(`obsm/${index}/0-1`);
    const stored = await storedObsm(new File([bytes], file), 'X_umap', [0, 1]);
    assert.equal(digest, cellOrderDigest(Float64Array.from(stored), 2), file);
    digests.push(digest);
  }
  assert.equal(digests[0], digests[1]);
});

test('through the reader worker, a file that stores no embedding digests its cells by their obs names', async t => {
  const log = console.log;
  console.log = () => {};
  t.after(() => { console.log = log; });
  const { anndataZarrZip } = await import('./browser/helpers/anndata-zarr-zip.mjs');
  const n = 400;
  const bytes = anndataZarrZip({ cells: n, genes: ['g0', 'g1'], X: Float32Array.from({ length: n * 2 }, (_, i) => i % 5) });
  const source = new AnnDataFileSource();
  t.after(() => source.clear());
  const identity = await source.loadFile(new File([bytes], 'no-embedding.zarr.zip'));
  assert.deepEqual(identity.embeddings, { items: {}, defaults: {}, default_dimension: null });
  const adapter = source.getAdapter();
  const names = await adapter._loader.readObsNames({ rows: [0, n] });
  assert.equal(await adapter.getCellOrderDigest(CELL_ORDER_NAMES_ROUTE), cellOrderNameDigest(names));
  // As a session asks for it: the layout registry, with no layout, by its route.
  const { createCandidateAnnDataBinding } = await import('../assets/js/data/anndata-provider.js');
  const { DimensionManager } = await import('../assets/js/data/dimension-manager.js');
  const baseUrl = source.getBaseUrl(source.datasetId);
  const manager = new DimensionManager({ baseUrl, embeddingsMetadata: identity.embeddings, candidateAnnDataBinding: createCandidateAnnDataBinding(baseUrl, source) });
  assert.equal(await manager.getCellOrderDigest(null), cellOrderNameDigest(names));
  // A subsample of it: its cells, by their original positions.
  await source.reopenCells({ cellSubset: { mode: 'subsample', method: 'uniform', k: 90, seed: 4 } });
  const cells = source.getCellIdentity();
  const originals = cells.toOriginal(Uint32Array.from({ length: cells.n }, (_, i) => i));
  assert.equal(await source.getAdapter().getCellOrderDigest(CELL_ORDER_NAMES_ROUTE), cellOrderNameDigest(Array.from(originals, p => names[p]), originals));
});

test('after the cells grow in place, a staged binding reads through the reading now, and the digests are the cells\' ', async t => {
  const log = console.log;
  console.log = () => {};
  t.after(() => { console.log = log; });
  const { createCandidateAnnDataBinding, anndataCellOrderDigest, anndataDigestObsField } = await import('../assets/js/data/anndata-provider.js');
  const { anndataZarrZip } = await import('./browser/helpers/anndata-zarr-zip.mjs');
  const n = 600;
  const umap = Float32Array.from({ length: n * 2 }, (_, i) => Math.sin(i * 0.37) * 10);
  const bytes = anndataZarrZip({
    cells: n,
    genes: ['g0', 'g1'],
    X: Float32Array.from({ length: n * 2 }, (_, i) => i % 3),
    obsm: { X_umap: { data: umap, columns: 2 } },
  });
  const source = new AnnDataFileSource();
  t.after(() => source.clear());
  await source.loadFile(new File([bytes], 'cells.zarr.zip'));
  const sub = k => ({ mode: 'subsample', method: 'uniform', k, seed: 2 });
  await source.reopenCells({ cellSubset: sub(150) });
  const url = source.getBaseUrl(source.datasetId);
  // Staged once, as the app stages a dataset; its readings change after.
  const binding = createCandidateAnnDataBinding(url, source);
  const index = source.getAdapter().getMappingCandidates().obsm.findIndex(item => item.key === 'X_umap');
  const grown = await source.reopenCells({ cellSubset: sub(300) });
  assert.ok(grown.resized !== null, 'grown in place: the adapter was replaced');
  const digest = await anndataCellOrderDigest(`${url}obsm/${index}/0-1`, {}, binding);
  const identity = source.getCellIdentity();
  const originals = identity.toOriginal(Uint32Array.from({ length: identity.n }, (_, i) => i));
  const values = new Float32Array(identity.n * 2);
  originals.forEach((p, row) => values.set([umap[p * 2], umap[p * 2 + 1]], row * 2));
  assert.equal(digest, cellOrderDigest(values, 2, originals));
  // A column the page holds, its cells named by the reader that opened them; the page keeps its arrays.
  const numbers = Float32Array.from(originals, p => (p % 7 === 0 ? NaN : p / 3));
  const labels = ['a', 'b', 'c'];
  const codes = Uint8Array.from(originals, p => (p % 5 === 0 ? 255 : p % 3));
  for (const column of [{ values: numbers }, { codes, labels }]) {
    assert.equal(await anndataDigestObsField(url, column, binding), await fieldDigest(column, (part, first) => fieldSums(part, originals, first)));
  }
  assert.deepEqual([numbers.length, codes.length], [identity.n, identity.n]);
  await assert.rejects(anndataDigestObsField(url, { values: new Float32Array(identity.n + 1) }, binding), { code: 'reader-row-range' });
});

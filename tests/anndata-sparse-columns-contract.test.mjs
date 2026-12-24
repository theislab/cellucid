/**
 * Gene columns as non-zero entries, cell subsets by either route, and the
 * column pointers of a CSC matrix read as the dataset opens.
 *
 * A sparse column (`getMatrixColumnsSparse`) must be the dense column read as
 * entries, bit for bit (`geneSampleOf`, what the analysis kernels compute
 * from), for every layout: CSR through the gene index, CSC with unsorted
 * rows and duplicate coordinates, dense by strip and dense through the index.
 * A cell subset must give the same block by rows and by columns.
 */
import './helpers/anndata-reader-in-process.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

import { geneSampleOf } from '../assets/js/app/analysis/operations/gene-statistics.js';
import { readCellSubset, openMatrixColumns, openMatrixRows } from '../assets/js/data/anndata/matrix-access.js';
import { ZARR_FORMAT } from '../assets/js/data/anndata/elements.js';
import { createColumnStoreFactory, sparseColumnOf, sparseColumnOfDense } from '../assets/js/data/sparse-column-index.js';
import { ownedBuffers } from '../assets/js/data/anndata-reader-worker.js';
import { dense, mapping, minimalAnnData, openReader, openStore, sparse } from './helpers/anndata-store.mjs';
import { configureDecodePool } from '../assets/js/formats/io/decode-pool.js';
import { createNodeDecodeWorker } from './helpers/node-decode-worker.mjs';

function treeWithX(X, nObs, nVars) {
  return minimalAnnData({ nObs, genes: Array.from({ length: nVars }, (_, i) => `gene-${i}`), X });
}

/** A seeded pseudo-random matrix, mostly zeros, with exact float32 values. */
function randomCsr(nObs, nVars, seed, { duplicates = false, zeros = false } = {}) {
  let state = seed;
  const next = () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
  const indptr = [0];
  const indices = [];
  const data = [];
  for (let row = 0; row < nObs; row++) {
    for (let gene = 0; gene < nVars; gene++) {
      if (next() < 0.15) {
        indices.push(gene);
        data.push(zeros && next() < 0.1 ? 0 : Math.fround(1 + Math.floor(next() * 7) * 0.5));
        if (duplicates && next() < 0.1) {
          indices.push(gene);
          data.push(Math.fround(0.25));
        }
      }
    }
    indptr.push(indices.length);
  }
  return { indptr: Int32Array.from(indptr), indices: Int32Array.from(indices), data: Float32Array.from(data) };
}

function sameSample(actual, dense, label) {
  const expected = geneSampleOf(dense, 0);
  assert.equal(actual.length, dense.length, `${label}: length`);
  assert.ok(actual.indices instanceof Uint32Array && actual.values instanceof Float32Array, `${label}: types`);
  assert.deepEqual(Array.from(actual.indices), Array.from(expected.indices), `${label}: indices`);
  assert.deepEqual(Array.from(actual.values), Array.from(expected.values), `${label}: values`);
  for (const array of [actual.indices, actual.values]) {
    assert.equal(array.byteOffset, 0, `${label}: owns its buffer`);
    assert.equal(array.byteLength, array.buffer.byteLength, `${label}: owns its whole buffer`);
  }
}

test('sparse gene columns equal the dense columns read as entries, every layout', async () => {
  const nObs = 37;
  const nVars = 11;
  const csr = randomCsr(nObs, nVars, 7, { duplicates: true, zeros: true });
  // The same matrix by gene, rows unsorted within a column (scipy allows it).
  const byGene = Array.from({ length: nVars }, () => []);
  for (let row = 0; row < nObs; row++) {
    for (let entry = csr.indptr[row]; entry < csr.indptr[row + 1]; entry++) {
      byGene[csr.indices[entry]].push([row, csr.data[entry]]);
    }
  }
  const cscIndptr = [0];
  const cscIndices = [];
  const cscData = [];
  byGene.forEach((entries, gene) => {
    const ordered = gene % 2 === 0 ? entries : [...entries].reverse();
    for (const [row, value] of ordered) {
      cscIndices.push(row);
      cscData.push(value);
    }
    cscIndptr.push(cscIndices.length);
  });
  const denseValues = new Float32Array(nObs * nVars);
  for (let row = 0; row < nObs; row++) {
    for (let entry = csr.indptr[row]; entry < csr.indptr[row + 1]; entry++) {
      const at = row * nVars + csr.indices[entry];
      denseValues[at] = Math.fround(denseValues[at] + csr.data[entry]);
    }
  }
  const layouts = {
    csr: sparse({ ...csr, shape: [nObs, nVars], chunks: 16 }),
    csc: sparse({
      format: 'csc',
      indptr: Int32Array.from(cscIndptr),
      indices: Int32Array.from(cscIndices),
      data: Float32Array.from(cscData),
      shape: [nObs, nVars],
      chunks: 16,
    }),
    'dense strips': dense(denseValues, [nObs, nVars], { chunks: [8, 2] }),
    'dense whole': dense(denseValues, [nObs, nVars]),
  };
  const genes = Array.from({ length: nVars }, (_, gene) => gene);
  for (const [name, X] of Object.entries(layouts)) {
    const { reader } = await openReader(treeWithX(X, nObs, nVars), { decodedChunkCacheBytes: name === 'dense whole' ? 0 : 64 * 1024 * 1024 });
    const columns = await reader.getMatrixColumns('X', genes);
    const sparseColumns = await reader.getMatrixColumnsSparse('X', genes);
    genes.forEach(gene => sameSample(sparseColumns[gene], columns[gene], `${name} gene ${gene}`));
    // Asked one at a time, as a view or a long run asks.
    sameSample((await reader.getMatrixColumnsSparse('X', [3]))[0], columns[3], `${name} gene 3 alone`);
  }
});

test('a sparse column sums duplicates in stored order and leaves zeros out', () => {
  const column = sparseColumnOf([1, 1, 4, 6, 6], [0.1, 0.2, 0, 2, -2], 5, 9);
  assert.deepEqual(Array.from(column.indices), [1]);
  assert.deepEqual(Array.from(column.values), [Math.fround(Math.fround(0.1) + 0.2)]);
  assert.equal(column.length, 9);
  const fromDense = sparseColumnOfDense(Float32Array.of(0, -0, 3, NaN, 0));
  assert.deepEqual(Array.from(fromDense.indices), [2, 3]);
  assert.ok(Number.isNaN(fromDense.values[1]), 'a NaN is a value, kept');
});

test('a cell subset is the same block by rows and by columns, cells in any order, and a row holds the entries its genes\' columns do', async () => {
  const nObs = 53;
  const nVars = 9;
  const csr = randomCsr(nObs, nVars, 3, { duplicates: true, zeros: true });
  const tree = treeWithX(sparse({ ...csr, shape: [nObs, nVars], chunks: 8 }), nObs, nVars);
  const { root } = await openStore(tree);
  const context = {
    format: ZARR_FORMAT,
    label: 'X',
    nObs,
    nVars,
    decodedChunkBytes: 64 * 1024 * 1024,
    indexOptions: { storeFactory: createColumnStoreFactory({ memoryBudgetBytes: 1 << 30 }) },
  };
  const node = root.get('X');
  const columns = await openMatrixColumns(node, context);
  const rows = await openMatrixRows(node, { ...context, inFlightEntries: 16 });
  const cells = [40, 2, 17, 3, 52, 9];
  const genes = [8, 0, 4, 5];
  const options = { nObs, label: 'X', inFlightEntries: 16, readOptions: {} };
  const byRows = await rows.subset(cells, genes, {});
  const viaColumns = await readCellSubset(columns, null, cells, genes, options);
  assert.equal(viaColumns.route, 'columns');
  assert.deepEqual(Array.from(byRows.pointers), Array.from(viaColumns.block.pointers));
  assert.deepEqual(Array.from(byRows.cellIndex), Array.from(viaColumns.block.cellIndex));
  assert.deepEqual(Array.from(byRows.values), Array.from(viaColumns.block.values));
  // Each gene's entries ascend by position in the cells asked for, and equal
  // the dense columns.
  const dense = await Promise.all(genes.map(gene => columns.column(gene)));
  genes.forEach((gene, g) => {
    const actual = new Array(cells.length).fill(0);
    let previous = -1;
    for (let entry = byRows.pointers[g]; entry < byRows.pointers[g + 1]; entry++) {
      assert.ok(byRows.cellIndex[entry] > previous, 'ascending positions');
      previous = byRows.cellIndex[entry];
      actual[byRows.cellIndex[entry]] = byRows.values[entry];
    }
    assert.deepEqual(actual, cells.map(cell => dense[g][cell]), `gene ${gene}`);
  });
  // A row read alone, or with others, is its canonical entries: the genes whose columns hold a value at the
  // cell (a stored zero, or duplicates summing to zero, is no entry), as a matrix pass reads it.
  const everyGene = await Promise.all(Array.from({ length: nVars }, (_, gene) => columns.sparseColumn(gene)));
  const rowsRead = await rows.rows(cells);
  for (const [k, cell] of cells.entries()) {
    const want = { genes: [], values: [] };
    everyGene.forEach((column, gene) => {
      const at = Array.prototype.indexOf.call(column.indices, cell);
      if (at < 0) return;
      want.genes.push(gene);
      want.values.push(column.values[at]);
    });
    for (const row of [rowsRead[k], await rows.row(cell)]) {
      assert.deepEqual({ genes: Array.from(row.genes), values: Array.from(row.values) }, want, `cell ${cell}'s row`);
    }
  }
  // The cheaper route is taken: once the index is built, many cells by gene.
  const all = Array.from({ length: nObs }, (_, cell) => cell);
  assert.ok(rows.readCost(all) > columns.readCost(genes));
  assert.equal((await readCellSubset(columns, rows, all, genes, options)).route, 'columns');
});

test('over a slow link a byte of the store costs more than a byte of the built index in memory', async () => {
  const nObs = 53;
  const nVars = 9;
  const csr = randomCsr(nObs, nVars, 3, { duplicates: true });
  const tree = treeWithX(sparse({ ...csr, shape: [nObs, nVars], chunks: 8 }), nObs, nVars);
  const { root } = await openStore(tree);
  const node = root.get('X');
  const genes = Array.from({ length: nVars }, (_, gene) => gene);
  const cells = Array.from({ length: 12 }, (_, i) => i * 4);
  const options = { nObs, label: 'X', inFlightEntries: 16, readOptions: {} };
  const routeOver = async link => {
    const context = {
      format: ZARR_FORMAT,
      label: 'X',
      nObs,
      nVars,
      decodedChunkBytes: 64 * 1024 * 1024,
      indexOptions: { storeFactory: createColumnStoreFactory({ memoryBudgetBytes: 1 << 30 }), link: () => link },
    };
    const columns = await openMatrixColumns(node, context);
    const rows = await openMatrixRows(node, { ...context, inFlightEntries: 16 });
    // The index built in full.
    await columns.prepare();
    return { rows: rows.readCost(cells), columns: columns.readCost(genes), route: (await readCellSubset(columns, rows, cells, genes, options)).route };
  };
  // As fast as a disk: bytes cost the same wherever they are, and a few
  // cells' rows are cheaper than every gene's index entries.
  const local = await routeOver({ measured: true, readsAhead: true, bytesPerMs: 1_000_000 });
  assert.ok(local.rows < local.columns);
  assert.equal(local.route, 'rows');
  // At 5 MB/s the same rows cost what fetching them takes: the index in memory wins.
  const slow = await routeOver({ measured: true, readsAhead: false, bytesPerMs: 5_000 });
  assert.equal(slow.columns, local.columns, 'the built index costs the same');
  assert.ok(slow.rows > local.rows * 10);
  assert.equal(slow.route, 'columns');
});

test('a cell subset of a CSC matrix reads runs of genes as one range and equals the dense columns', async () => {
  const nObs = 41;
  const nVars = 13;
  const csr = randomCsr(nObs, nVars, 11, { duplicates: true, zeros: true });
  // By gene, every third gene's rows reversed (unsorted, as scipy allows).
  const byGene = Array.from({ length: nVars }, () => []);
  for (let row = 0; row < nObs; row++) {
    for (let entry = csr.indptr[row]; entry < csr.indptr[row + 1]; entry++) {
      byGene[csr.indices[entry]].push([row, csr.data[entry]]);
    }
  }
  const indptr = [0];
  const indices = [];
  const data = [];
  byGene.forEach((entries, gene) => {
    for (const [row, value] of gene % 3 === 0 ? [...entries].reverse() : entries) {
      indices.push(row);
      data.push(value);
    }
    indptr.push(indices.length);
  });
  const X = sparse({
    format: 'csc',
    indptr: Int32Array.from(indptr),
    indices: Int32Array.from(indices),
    data: Float32Array.from(data),
    shape: [nObs, nVars],
    chunks: 16,
  });
  const { reader, reads } = await openReader(treeWithX(X, nObs, nVars));
  const genes = Array.from({ length: nVars }, (_, gene) => gene);
  const columns = await reader.getMatrixColumns('X', genes);
  const selections = [
    [Array.from({ length: nObs }, (_, cell) => cell), genes],
    [[40, 2, 17, 3, 39, 9, 0, 22], [12, 0, 7, 5, 6, 1]],
    [[5], [3, 4]],
  ];
  for (const [cells, asked] of selections) {
    reads.length = 0;
    const block = await reader.getMatrixCellSubset('X', cells, asked);
    asked.forEach((gene, g) => {
      const actual = new Array(cells.length).fill(0);
      let previous = -1;
      for (let entry = block.pointers[g]; entry < block.pointers[g + 1]; entry++) {
        assert.ok(block.cellIndex[entry] > previous, `gene ${gene}: ascending positions`);
        previous = block.cellIndex[entry];
        assert.notEqual(block.values[entry], 0, `gene ${gene}: no stored zero`);
        actual[block.cellIndex[entry]] = block.values[entry];
      }
      assert.deepEqual(actual, cells.map(cell => columns[gene][cell]), `gene ${gene} in ${cells.length} cells`);
    });
    if (asked === genes) {
      // Every gene, stored one after another: one range of each array.
      assert.deepEqual(reads.filter(read => read.path === '/X/data').map(read => read.selection[0]), [[0, indices.length]]);
    }
  }
});

test('a cell subset kept on decode workers is byte for byte the one kept on the reader thread', async t => {
  // A CSC matrix of many runs: every fourth gene's rows reversed (refused by
  // the kernel, read through its checks), duplicates and stored zeros.
  const nObs = 97;
  const nVars = 40;
  const csr = randomCsr(nObs, nVars, 29, { duplicates: true, zeros: true });
  const byGene = Array.from({ length: nVars }, () => []);
  for (let row = 0; row < nObs; row++) {
    for (let entry = csr.indptr[row]; entry < csr.indptr[row + 1]; entry++) byGene[csr.indices[entry]].push([row, csr.data[entry]]);
  }
  const indptr = [0];
  const indices = [];
  const data = [];
  byGene.forEach((entries, gene) => {
    for (const [row, value] of gene % 4 === 0 ? [...entries].reverse() : entries) {
      indices.push(row);
      data.push(value);
    }
    indptr.push(indices.length);
  });
  const tree = treeWithX(sparse({
    format: 'csc', indptr: Int32Array.from(indptr), indices: Int32Array.from(indices), data: Float32Array.from(data),
    shape: [nObs, nVars], chunks: 32,
  }), nObs, nVars);
  const { root } = await openStore(tree);
  const context = { format: ZARR_FORMAT, label: 'X', nObs, nVars, decodedChunkBytes: 64 * 1024 * 1024 };
  const columns = await openMatrixColumns(root.get('X'), context);
  const genes = Array.from({ length: nVars }, (_, gene) => gene).reverse();
  const selections = [
    Array.from({ length: nObs }, (_, cell) => cell).filter(cell => cell % 3 !== 1),
    [90, 4, 33, 61, 0, 12, 7, 80],
  ];
  // Runs of about 60 entries, so the genes go out in many runs.
  const read = cells => readCellSubset(columns, null, cells, genes, { nObs, label: 'X', inFlightEntries: 240, readOptions: {} });
  t.after(() => configureDecodePool());
  for (const cells of selections) {
    configureDecodePool({ createWorker: null });
    const here = (await read(cells)).block;
    let tasks = 0;
    configureDecodePool({
      createWorker: () => {
        const worker = createNodeDecodeWorker();
        const post = worker.postMessage;
        worker.postMessage = (message, transfer) => {
          if (message.kind === 'run') tasks++;
          post(message, transfer);
        };
        return worker;
      },
      size: 2,
      minBytes: 0,
    });
    const onWorkers = (await read(cells)).block;
    assert.ok(tasks > 1, 'runs were kept on the workers');
    for (const key of ['pointers', 'cellIndex', 'values']) {
      assert.equal(onWorkers[key].constructor, here[key].constructor, key);
      assert.deepEqual(new Uint8Array(onWorkers[key].buffer, onWorkers[key].byteOffset, onWorkers[key].byteLength),
        new Uint8Array(here[key].buffer, here[key].byteOffset, here[key].byteLength), `${key}, ${cells.length} cells`);
    }
  }
});

test('a CSC matrix reads its column pointers as the dataset opens: the first gene is one round trip', async () => {
  const X = sparse({
    format: 'csc',
    data: Float32Array.of(1, 2, 3),
    indices: Int32Array.of(0, 1, 1),
    indptr: Int32Array.of(0, 1, 3),
    shape: [2, 2],
  });
  const { reader, reads } = await openReader(treeWithX(X, 2, 2));
  const pointerReads = reads.filter(read => read.path === '/X/indptr');
  assert.equal(pointerReads.length, 1, 'read while opening');
  reads.length = 0;
  assert.deepEqual(Array.from(await reader.getMatrixColumn('X', 1)), [0, 5]);
  assert.deepEqual(reads.map(read => read.path).sort(), ['/X/data', '/X/indices']);
});

test('every typed array of a worker reply owns its whole buffer, so it is transferred', () => {
  const parent = new ArrayBuffer(64);
  const view = new Float32Array(parent, 8, 4);
  view.set([1, 2, 3, 4]);
  const whole = new Uint32Array(3);
  let computed = 0;
  const record = {
    indices: whole,
    values: view,
    get lazy() {
      computed++;
      return 1;
    },
  };
  const [owned] = ownedBuffers([record]);
  assert.notEqual(owned, record, 'a record holding a view is copied');
  assert.equal(owned.indices, whole, 'a whole-buffer array is kept as it is');
  assert.notEqual(owned.values, view);
  assert.deepEqual(Array.from(owned.values), [1, 2, 3, 4]);
  assert.equal(owned.values.byteLength, owned.values.buffer.byteLength);
  assert.equal(computed, 0, 'a lazy getter is never run');
  const untouched = { a: whole };
  assert.equal(ownedBuffers(untouched), untouched, 'nothing to copy: the same object');
});

test('switching expression matrices keeps each built gene index: switching back reads nothing', async () => {
  const nObs = 29;
  const nVars = 6;
  const x = randomCsr(nObs, nVars, 11);
  const counts = randomCsr(nObs, nVars, 12);
  const tree = minimalAnnData({
    nObs,
    genes: Array.from({ length: nVars }, (_, i) => `gene-${i}`),
    X: sparse({ ...x, shape: [nObs, nVars], chunks: 8 }),
    extra: { layers: mapping({ counts: sparse({ ...counts, shape: [nObs, nVars], chunks: 8 }) }) },
  });
  const { reader, fetched } = await openReader(tree);
  const genes = Array.from({ length: nVars }, (_, gene) => gene);
  const firstX = await reader.getMatrixColumns('X', genes);
  // Every gene of X answered: let the index finish building.
  while (reader._matrices.get('X')?.columns?.built?.() !== true) await new Promise(resolve => setImmediate(resolve));
  const layer = await reader.getMatrixColumns('layers/counts', genes);
  assert.equal(layer.length, nVars);
  while (reader._matrices.get('layers/counts')?.columns?.built?.() !== true) await new Promise(resolve => setImmediate(resolve));
  fetched.length = 0;
  const againX = await reader.getMatrixColumns('X', genes);
  assert.deepEqual(fetched.filter(key => key.startsWith('X/')), [], 'X is answered from its kept index');
  againX.forEach((column, gene) => assert.deepEqual(Array.from(column), Array.from(firstX[gene])));
  assert.deepEqual([...reader._matrices.keys()], ['layers/counts', 'X'], 'both built indexes are kept; X is read now');
  // An index still being built when another matrix is read stops instead.
  const unbuilt = minimalAnnData({
    nObs,
    genes: Array.from({ length: nVars }, (_, i) => `gene-${i}`),
    X: sparse({ ...x, shape: [nObs, nVars], chunks: 8 }),
    extra: { layers: mapping({ counts: sparse({ ...counts, shape: [nObs, nVars], chunks: 8 }) }) },
  });
  const second = await openReader(unbuilt);
  await second.reader.getMatrixColumns('X', [0]);
  await second.reader.getMatrixColumns('layers/counts', [0]);
  assert.deepEqual([...second.reader._matrices.keys()], ['layers/counts']);
});

/** A view of an opened matrix whose array reads count how many are in flight at once. */
function concurrencyView(node, stats) {
  if (node.kind === 'array') {
    return Object.freeze({
      ...node,
      async read(selection, options) {
        stats.calls++;
        stats.inFlight++;
        stats.max = Math.max(stats.max, stats.inFlight);
        try {
          await new Promise(resolve => setImmediate(resolve));
          return await node.read(selection, options);
        } finally {
          stats.inFlight--;
        }
      },
    });
  }
  return Object.freeze({
    ...node,
    get(name) {
      const child = node.get(name);
      return child === null ? null : concurrencyView(child, stats);
    },
  });
}

test('a scattered cell subset of an array read in part costs requests as the link prices them, never one in flight per cell', async () => {
  const nObs = 6000;
  const nVars = 20;
  const csr = randomCsr(nObs, nVars, 5);
  // Uncompressed: any range of an array costs only its bytes (`partialChunks`),
  // so no chunk joins the rows; only the link's price of a request does.
  const tree = treeWithX(sparse({ ...csr, shape: [nObs, nVars], chunks: 1000 }), nObs, nVars);
  const { root } = await openStore(tree);
  const genes = Array.from({ length: nVars }, (_, gene) => gene);
  const entries = csr.indptr[nObs];
  const inFlightEntries = 4096;
  // A link whose merge gap is 512 entries (8 bytes an entry) and whose round
  // trip is worth 2,048: what `formats/io/link.js` reports for a disk.
  const link = { measured: true, readsAhead: true, bytesPerMs: 1_000_000, mergeGapBytes: 4096, roundTripBytes: 16384, shapingConcurrency: 4, concurrency: 4 };
  const open = async (stats, withLink) => openMatrixRows(concurrencyView(root.get('X'), stats), {
    format: ZARR_FORMAT,
    label: 'X',
    nObs,
    nVars,
    decodedChunkBytes: 64 * 1024 * 1024,
    indexOptions: withLink ? { link: () => link } : {},
    inFlightEntries,
  });
  assert.equal(root.get('X').get('indices').partialChunks, true, 'the fixture is read in part');

  // Every seventh cell: rows a few entries apart are read as one range.
  const near = Array.from({ length: Math.floor(nObs / 7) }, (_, k) => k * 7);
  const priced = { calls: 0, inFlight: 0, max: 0 };
  const unpriced = { calls: 0, inFlight: 0, max: 0 };
  const merged = await (await open(priced, true)).subset(near, genes, {});
  const apart = await (await open(unpriced, false)).subset(near, genes, {});
  assert.deepEqual(Array.from(merged.pointers), Array.from(apart.pointers));
  assert.deepEqual(Array.from(merged.cellIndex), Array.from(apart.cellIndex));
  assert.deepEqual(Array.from(merged.values), Array.from(apart.values));
  assert.ok(unpriced.calls >= near.length, 'unpriced, a request a cell');
  assert.ok(priced.calls <= 2 * (Math.ceil(entries / inFlightEntries) + 1), `priced, a few requests (${priced.calls})`);

  // Every 400th cell (about 1,200 entries apart): a run a cell, but no more in
  // flight than the in-flight entries hold at a request's worth each.
  const far = Array.from({ length: Math.floor(nObs / 400) }, (_, k) => k * 400);
  const bounded = { calls: 0, inFlight: 0, max: 0 };
  const rows = await open(bounded, true);
  await rows.subset(far, genes, {});
  const stored = far.filter(cell => csr.indptr[cell + 1] > csr.indptr[cell]).length;
  // The row pointers once, then the indices and values of a run a cell with entries.
  assert.equal(bounded.calls, 1 + 2 * stored, 'a run a cell with entries');
  assert.ok(bounded.max <= 2 * Math.floor(inFlightEntries / 2048), `in flight at once: ${bounded.max}`);

  // The cost of reading by rows counts every request at its price.
  const runsCost = rows.readCost(far);
  const bytesOnly = (await open({ calls: 0, inFlight: 0, max: 0 }, false)).readCost(far);
  assert.equal(runsCost - bytesOnly, stored * 2048 * 8);
});

test('a run reading genes of the same cells by rows reads their rows once, then copies its genes out', async () => {
  // A CSR matrix whose cells are read by rows (a DE over every gene asks for
  // the same cells in batches, saying how many genes the run has left): each
  // batch would re-read every row of the cells (measured: 23_decisions_partial_reading.md).
  // The run's first read keeps every gene of the cells.
  const nObs = 60;
  const nVars = 40;
  const csr = randomCsr(nObs, nVars, 5, { duplicates: true, zeros: true });
  const X = sparse({ format: 'csr', ...csr, shape: [nObs, nVars], chunks: 8 });
  const { reader, reads } = await openReader(treeWithX(X, nObs, nVars));
  const genes = Array.from({ length: nVars }, (_, gene) => gene);
  const columns = await reader.getMatrixColumns('X', genes);
  const cells = [3, 4, 5, 6, 20, 21, 22, 40, 41, 59];
  const counts = [];
  for (let from = 0; from < nVars; from += 8) {
    const asked = genes.slice(from, from + 8).reverse();
    reads.length = 0;
    const block = await reader.getMatrixCellSubset('X', cells, asked, { runGenes: nVars - from });
    counts.push(reads.length);
    asked.forEach((gene, g) => {
      const actual = new Array(cells.length).fill(0);
      for (let entry = block.pointers[g]; entry < block.pointers[g + 1]; entry++) actual[block.cellIndex[entry]] = block.values[entry];
      assert.deepEqual(actual, cells.map(cell => columns[gene][cell]), `gene ${gene}`);
    });
  }
  assert.deepEqual(counts.slice(1), [0, 0, 0, 0], 'batches after the first read nothing');
  // Other cells are read afresh, and the kept genes are counted and trimmed.
  assert.ok(reader.residentBytes() > 0);
  reader.trimResident(0);
  const other = await reader.getMatrixCellSubset('X', [0, 1], [2]);
  assert.equal(other.pointers.length, 2);
  await assert.rejects(reader.getMatrixCellSubset('X', [0, 1], [2, 3], { runGenes: 1 }), { code: 'cell-subset-run-genes' });
});

test('the row pointers a cell\'s row is read by are kept once, counted, and let go with the others', async () => {
  const nObs = 60;
  const X = sparse({ format: 'csr', ...randomCsr(nObs, 40, 5), shape: [nObs, 40], chunks: 8 });
  const { reader, reads } = await openReader(treeWithX(X, nObs, 40));
  const row = async () => { await reader.readMatrixRows('X', [7], { onPart() {} }); };
  await row();
  assert.equal(reader.residentBytes(), (nObs + 1) * 8);
  reads.length = 0;
  await reader._openRowPointers(reader._root.get('X'));
  assert.deepEqual(reads, [], 'what else reads by them takes the same ones');
  assert.deepEqual(reader.trimResident(0), ['row pointers']);
  assert.equal(reader.residentBytes(), 0);
  assert.equal(reader._rows, null, 'no row access holds them on');
  await row();
  assert.equal(reader.residentBytes(), (nObs + 1) * 8);
});

test('a run over a cell subset reads the matrix\'s entries once whatever its batches; reads on their own decode the rows each time', async () => {
  // 10M-shaped: cells in runs of one type (a DE of two types holds about a
  // fifth of them), many genes read in small batches, no gene index built.
  // Priced read by read, every batch decodes the cells' rows again; priced
  // over the run (`runGenes`), the run reads X's entries once -- the rows
  // kept, or the gene index built -- and no later batch reads X at all.
  const nObs = 2000;
  const nVars = 120;
  const run = 50;
  let state = 17;
  const next = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
  const indptr = [0];
  const indices = [];
  const data = [];
  for (let row = 0; row < nObs; row++) {
    for (let gene = 0; gene < nVars; gene++) {
      if (next() < 0.06) {
        indices.push(gene);
        data.push(Math.fround(1 + Math.floor(next() * 7)));
      }
    }
    indptr.push(data.length);
  }
  const nnz = data.length;
  const csr = { data: Float32Array.from(data), indices: Int32Array.from(indices), indptr: Int32Array.from(indptr) };
  const cells = [];
  for (let row = 0; row < nObs; row++) if (Math.floor(row / run) % 5 === 0) cells.push(row);
  const batch = 6;
  const xEntries = reads => reads
    .filter(read => /(^|\/)X\/(indices|data)$/.test(read.path))
    .reduce((sum, read) => sum + (read.selection === null ? nnz : read.selection[0][1] - read.selection[0][0]), 0);
  const drive = async runAware => {
    const X = sparse({ format: 'csr', ...csr, shape: [nObs, nVars], chunks: 512 });
    const { reader, reads } = await openReader(treeWithX(X, nObs, nVars));
    const perBatch = [];
    for (let from = 0; from < nVars; from += batch) {
      const asked = Array.from({ length: Math.min(batch, nVars - from) }, (_, g) => from + g);
      reads.length = 0;
      const block = await reader.getMatrixCellSubset('X', cells, asked, runAware ? { runGenes: nVars - from } : {});
      perBatch.push(xEntries(reads));
      // Each gene's entries in the cells, as stored.
      asked.forEach((gene, g) => {
        let expected = 0;
        for (const cell of cells) for (let e = indptr[cell]; e < indptr[cell + 1]; e++) if (indices[e] === gene) expected++;
        assert.equal(block.pointers[g + 1] - block.pointers[g], expected, `gene ${gene}`);
      });
    }
    return perBatch;
  };
  const alone = await drive(false);
  assert.ok(alone.every(entries => entries > 0), `read by read, every batch decodes the cells' rows (${alone.join(', ')})`);
  const priced = await drive(true);
  const total = priced.reduce((sum, entries) => sum + entries, 0);
  assert.ok(total <= nnz, `over the run, X's entries are read once at most: ${total} of ${nnz} (read by read: ${alone.reduce((a, b) => a + b, 0)})`);
  assert.deepEqual(priced.slice(1), new Array(priced.length - 1).fill(0), 'no batch after the first reads X');
});

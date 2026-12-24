/**
 * What a computation reads of the open dataset besides its graph
 * (`data/anndata/reader/compute-reads.js`): the cells it runs on, a latent
 * space's rows, an obs column's codes or numbers, a var column's flags, the
 * gene families of a gene axis, the cells a modality measured, the keys a
 * group stores, and an `uns` record, asked for through the reader worker's
 * method table as the page's client calls it.
 *
 * - a scope is named by the digest of its cells and kept with the dataset;
 *   every cell has no digest, however it is said;
 * - the rows of a latent space are what anndata reads from the same file,
 *   on the scope's cells in ascending original position, bit for bit, as
 *   float32 or float64: for a file in its own order, a priority-ordered
 *   one, a file opened as a subsample, a MuData modality's array, a column
 *   range; over a port, its rows in the scope's order or each naming its
 *   scope row;
 * - the rows that hold a value that is not finite are named, so a
 *   computation leaves those cells out;
 * - an array is refused when it is not the rows asked for;
 * - a fill stops with its signal, waits for what the page waits for, and
 *   counts what it holds while it runs;
 * - an obs column is what anndata reads at the scope's cells: a
 *   categorical's codes (-1 where a cell has none) with its categories,
 *   numbers with a missing value as NaN and counted;
 *   a column of another kind than asked, and a missing value an int32
 *   cannot say, are refused;
 * - a var column's flags, how many genes it marks, and each gene's
 *   families by its symbol or its index are anndata's, of a modality's own
 *   genes too;
 * - the cells a modality measured are mudata's, and none are named for
 *   one that measured every cell;
 * - the keys a group stores are anndata's;
 * - an `uns` record is read with its arrays and sparse matrices, and a
 *   member stored another way is named, not guessed at;
 * - a matrix pass is scipy's canonical matrix (duplicates summed, stored
 *   zeros dropped, float32) on the pass rows, the scope's cells in ascending
 *   stored row: for every matrix of the three files (CSR, CSC with its
 *   prefix counts, dense, float64 entries as a writer left them, int32
 *   counts, `raw.X`, a MuData modality's by its own rows), every scope,
 *   every gene and a selection, by cells and by genes, in pieces for the
 *   page to pass on, traversal after traversal; a 10x file's feature types, a
 *   Loom file and R objects (read in place, or from their converted store)
 *   are what their own libraries read; a MatrixMarket folder read after its
 *   map passes from a store held for the pass, the page's reader untouched;
 *   a file opened as a subsample passes the same; a prefix reads its counted entries; a share never
 *   costs more than the scope; a pass stopped holds nothing; a pass's
 *   chunks are decoded behind the page's reads, Zarr's and HDF5's alike; a cut made for
 *   other rows or another store is refused, and a scope cell a modality did
 *   not measure is a defect, not a refusal; the pieces a pass posted are
 *   counted until the gang says they landed; over a link whose every request
 *   takes a fixed answer time, a pass takes its requests times that time
 *   over the requests under way at once (what the link runs, or the requests
 *   of the two blocks it reads at once where the link runs more).
 *
 * Without it a computation would run on other cells or other values than
 * the ones its recipe names.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import * as computeReads from '../assets/js/data/anndata/reader/compute-reads.js';
import * as matrixPass from '../assets/js/data/anndata/reader/matrix-pass.js';
import { namedTotalsAgree } from '../assets/js/data/anndata/reader/named-totals.js';
import { createAnnDataReaderHandler, linkMeasurementOf } from '../assets/js/data/anndata-reader-worker.js';
import { hostLinkSeed, rememberHostLink } from '../assets/js/data/host-link-memory.js';
import { createHostBook } from '../assets/js/formats/io/hosts.js';
const { fillObsmRows } = computeReads;
const { fillPassOrder, matrixPassFacts, matrixPassMajors, streamFree, streamMatrix, streamsFilling } = matrixPass;
import { openDatasetStore, openTranscodedStore } from '../assets/js/data/anndata/open.js';
import { ZARR_FORMAT, child } from '../assets/js/data/anndata/elements.js';
import { AnnDataFileSource } from '../assets/js/data/anndata-file-source.js';
import { onMatrixShare } from '../assets/js/data/anndata-reader-client.js';
import { DecodedBudget } from '../assets/js/formats/io/decoded-budget.js';
import { ReadActivity } from '../assets/js/formats/io/activity.js';
import { AnnDataReader } from '../assets/js/data/anndata/reader.js';
import { createByteReader } from '../assets/js/formats/io/byte-reader.js';
import { REMOTE_POLICY, bytesByteSource } from '../assets/js/formats/io/byte-source.js';
import { LinkMeter, RECENT_REQUESTS } from '../assets/js/formats/io/link.js';
import { STATED_MEMORY_READ_MS, linkReadMs } from '../assets/js/data/anndata/subsample-plan.js';
import { openHdf5 } from '../assets/js/formats/hdf5/index.js';
import { openZarr, zipStore } from '../assets/js/formats/zarr/index.js';
import { openZipArchive } from '../assets/js/formats/zip/index.js';
import { cellSetDigest } from '../assets/js/data/cell-identity.js';
import { CellRows } from '../assets/js/data/anndata/views/cell-subset.js';
import { memoryReport } from '../assets/js/data/memory-budget.js';
import { configureDecodePool, decodePoolStats } from '../assets/js/formats/io/decode-pool.js';
import { cancellationKind, isCancellation } from '../assets/js/utils/abort.js';
import { array, chunksOf, dense, mapping, minimalAnnData, nullable, openReader, openStore, sparse } from './helpers/anndata-store.mjs';
import { pickedFolder } from './helpers/mounted-twins.mjs';
import { adoptRangeCachePort, withRangeCache } from '../assets/js/formats/io/range-cache.js';
import { createByteRangeCache } from '../assets/js/data/byte-range-cache.js';
import { serveFixtureHost } from './helpers/fixture-web-host.mjs';
import { createNodeDecodeWorker } from './helpers/node-decode-worker.mjs';
import { EXPECTED, bitsOf, openFixture, readerOf, scopeOf, target, unpacked } from './helpers/compute-reads.mjs';
import { blockMajors, cutOf, passMatrixOf, streamReader, wireOf } from './helpers/matrix-pass.mjs';
import { matrixArrived } from './helpers/matrix-share.mjs';
import './helpers/anndata-reader-in-process.mjs';
import { until } from './helpers/until.mjs';
import { onClock, onTimers, settle, virtualTime } from './helpers/virtual-time.mjs';
import { READ_AHEAD } from '../assets/js/numerics/engine/handoff.js';
import { BY_CELLS } from '../assets/js/numerics/pass/cuts.js';
import { passCutOf } from '../assets/js/numerics/pass/majors.js';
import { fillHeldBytes, fillPartsMost } from '../assets/js/data/anndata/reader/fill-held.js';

test('a scope is named by the digest of its cells, kept with the dataset, and every cell has none', async t => {
  const { call, expected } = await openFixture(t, 'priority.zarr.zip', { mode: 'subsample', k: 40 });
  // The cells of the dataset, whichever are open.
  assert.deepEqual(await call('defineScope', null), { digest: null, n: 180 });
  assert.deepEqual(await call('defineScope', Uint32Array.from({ length: 180 }, (_, i) => i)), { digest: null, n: 180 }, 'every cell listed is every cell');
  const cells = Uint32Array.from(expected.scopes.share);
  assert.deepEqual(await call('defineScope', cells), { digest: cellSetDigest(180, cells), n: 70 });
  assert.equal(cells.length, 70, 'the caller keeps its cells');
  // The cells of a scope are answered by its digest (what a session file carries of it); one never named has none.
  assert.deepEqual(await call('scopeCells', cellSetDigest(180, cells)), cells);
  assert.equal(await call('scopeCells', 'feedfacefeedface'), null);
  await assert.rejects(call('defineScope', Uint32Array.of(5, 3)), { code: 'cell-subset-order' });
  await assert.rejects(call('defineScope', Uint32Array.of(3, 180)), { code: 'cell-subset-order' });
  await assert.rejects(call('defineScope', [1, 2]), { code: 'scope-cells' });
  await assert.rejects(call('fillObsmRows', 'X_pca', { scope: 'feedfacefeedface', target: target('f32', 6, 6).handoff }), { code: 'scope-cells-unknown' });
});

/** Fill a latent space of a fixture and compare it with what anndata read. */
async function assertLatent(fixture, entry, type, what) {
  const { call } = fixture;
  const scope = await scopeOf(fixture, entry.scope);
  const [from, to] = entry.columns;
  const width = to - from;
  const values = unpacked(entry[type]);
  const n = values.length / width;
  const given = target(type, n * width, width);
  const filled = await call('fillObsmRows', entry.key, { scope, columns: entry.columns, target: given.handoff });
  assert.equal(filled.rows, n, `${what}: rows`);
  assert.equal(filled.width, width, `${what}: columns`);
  assert.deepEqual(bitsOf(await given.taken()), bitsOf(values), `${what}: values`);
  assert.deepEqual(Array.from(filled.nonFinite), entry[type === 'f32' ? 'nonFinite32' : 'nonFinite64'], `${what}: the rows that are not finite`);
}

for (const file of ['own-order.h5ad', 'priority.zarr.zip', 'mudata.h5mu']) {
  test(`the rows of every latent space of ${file} are what anndata reads`, async t => {
    const fixture = await openFixture(t, file);
    for (const entry of fixture.expected.latents) {
      for (const type of ['f32', 'f64']) {
        await assertLatent(fixture, entry, type, `${entry.key} [${entry.columns}] on ${entry.scope}, ${type}`);
      }
    }
  });
}

test('a file opened as a subsample gives the same rows of a scope as the file opened whole', async t => {
  const prefix = await openFixture(t, 'priority.zarr.zip', { mode: 'subsample', k: 40 });
  for (const entry of prefix.expected.latents) await assertLatent(prefix, entry, 'f32', `${entry.key} [${entry.columns}] on ${entry.scope}`);
  const own = await openFixture(t, 'own-order.h5ad', { mode: 'subsample', k: 50 });
  for (const entry of own.expected.latents) await assertLatent(own, entry, 'f64', `${entry.key} [${entry.columns}] on ${entry.scope}`);
});

test('a priority-ordered file\'s rows cross a port each with its scope row, and a file in its own order\'s in the scope\'s order', async t => {
  for (const [file, carried] of [['priority.zarr.zip', true], ['own-order.h5ad', false]]) {
    const { call } = await openFixture(t, file);
    const { port1, port2 } = new MessageChannel();
    const pieces = [];
    port2.onmessage = ({ data }) => {
      if (data.end === true) {
        port2.postMessage({ done: true });
        port2.close();
        return;
      }
      pieces.push(data.rows !== undefined);
      port2.postMessage({ credit: 1 });
    };
    port2.postMessage({ credit: 2 });
    await call('fillObsmRows', 'X_pca', { target: { type: 'f32', length: 180 * 6, row: 6, port: port1 } });
    assert.ok(pieces.length > 0 && pieces.every(withRows => withRows === carried), `${file}: ${carried ? 'every piece names its rows' : 'no piece names rows'}`);
  }
});

test('an array that is not the rows asked for, or an element that is no latent space, is refused', async t => {
  const { call } = await openFixture(t, 'own-order.h5ad');
  const fill = (key, handoff, options = {}) => call('fillObsmRows', key, { target: handoff, ...options });
  await assert.rejects(fill('X_pca', target('f32', 180 * 5, 5).handoff), { code: 'handoff-length' }, 'fewer values than the rows hold');
  await assert.rejects(fill('X_pca', target('f32', 180 * 6, 1).handoff), { code: 'handoff-length' }, 'rows of another width');
  await assert.rejects(fill('X_pca', target('f32', 180 * 2, 2).handoff, { columns: [4, 7] }), { code: 'embedding-columns-range' });
  await assert.rejects(fill('X_pca', target('f32', 180 * 2, 2).handoff, { columns: [3, 3] }), { code: 'embedding-columns-range' });
  await assert.rejects(fill('X_pca', target('i32', 180 * 6, 6).handoff), { code: 'handoff-type' });
  await assert.rejects(fill('absent', target('f32', 180, 1).handoff), { code: 'obsm-missing' });
});

test('a fill the page no longer waits for stops, and what it held is counted no longer', async t => {
  const { request, cancel } = await openFixture(t, 'priority.zarr.zip');
  const given = target('f32', 180 * 6, 6);
  const filling = request('fillObsmRows', 'X_pca', { target: given.handoff });
  await cancel(filling.id);
  await assert.rejects(filling.answered, { name: 'AbortError', kind: 'superseded' });
  // The call is answered at once; the read ends at its next step, and what it held is counted no longer.
  await until(() => Object.keys(memoryReport().workingSet).every(part => !part.startsWith('compute read')), 'the stopped fill to let go of what it held');
});

/** What the fills under way count of the working set, by part. */
const fillsCounted = () => Object.entries(memoryReport().workingSet).filter(([part]) => part.startsWith('compute read'));

/**
 * What a fill counts while it waits for credit for its first piece (none is granted), with the scope's rows it holds.
 *
 * @param {{request: Function, cancel: Function}} fixture - `openFixture`'s
 */
async function heldBy({ request, cancel }, method, key, { type, length, row = 1, ...options }) {
  const { port1 } = new MessageChannel();
  try {
    const filling = request(method, key, { ...options, target: { type, length, row, port: port1 } });
    await until(() => fillsCounted().some(([part]) => !part.startsWith('compute read scope rows')), `the fill of ${key} to count what it holds`);
    // Its pieces wait for credit: what it counts is what it holds then.
    await settle();
    const bytes = fillsCounted().reduce((sum, [, each]) => sum + each, 0);
    await cancel(filling.id);
    await assert.rejects(filling.answered, { name: 'AbortError', kind: 'superseded' });
    await until(() => fillsCounted().length === 0, 'the stopped fill to let go of what it held');
    return bytes;
  } finally {
    // An open port keeps the process of a failed test from ending.
    port1.close();
  }
}

test('a fill of a small column counts what it holds: its rows and mask, the column read, the pieces under way; never whole slabs; a share no more than every cell', async t => {
  const n = 180;
  // A priority-ordered file holds each scope row's file row, those ascending, and the scope row of each by file row;
  // its pieces name their scope rows. The elements as anndata wrote them (`fixtures/graph-csr/generate.py`): `score`
  // float32, `cluster`'s codes int8, `n_genes` nullable Int64 (its values 64-bit, read as numbers, and a mask),
  // `X_pca` float64 (three of its six columns read).
  for (const [file, rows, named] of [['own-order.h5ad', 0, 0], ['priority.zarr.zip', 12 * n, 4 * n]]) {
    const fixture = await openFixture(t, file);
    // What a price says of a fill of its size holds each (`fillPartsMost`).
    const most = ({ cells = n, columns = 1, rowBytes, as = 'values' }) => fillHeldBytes(fillPartsMost({ cells, storedRows: n, columns, rowBytes, numbers: as !== 'codes', mask: as === 'values' }));
    /** What a fill of every cell holds, by column. */
    const everyCell = {};
    const obs = async (key, as, type, bytes, want) => {
      const held = await heldBy(fixture, 'fillObsValues', key, { as, type, length: n });
      assert.equal(held, want, `${file}: ${key}`);
      everyCell[key] = held;
      assert.ok(held <= most({ rowBytes: bytes, as }), `${file}: ${key} within what a price says`);
    };
    await obs('score', 'values', 'f32', 4, rows + 4 * n + (4 * n + named));
    await obs('cluster', 'codes', 'i32', 4, rows + n + (4 * n + named));
    await obs('n_genes', 'values', 'f64', 8, rows + n + 8 * n + 8 * n + (8 * n + named));
    const latent = await heldBy(fixture, 'fillObsmRows', 'X_pca', { columns: [1, 4], type: 'f32', length: 3 * n, row: 3 });
    assert.equal(latent, rows + 3 * 8 * n + (3 * 4 * n + named), `${file}: X_pca`);
    assert.ok(latent <= most({ columns: 3, rowBytes: 12, as: 'numbers' }), `${file}: X_pca within what a price says`);
    // A share of the cells is read at its rows among the others: it holds no more than every cell, and is priced no
    // higher.
    const scope = await scopeOf(fixture, 'share');
    const share = fixture.expected.scopes.share.length;
    for (const [column, as, type, bytes] of [['score', 'values', 'f32', 4], ['n_genes', 'values', 'f64', 8], ['cluster', 'codes', 'i32', 4]]) {
      const bound = most({ cells: share, rowBytes: bytes, as });
      const held = await heldBy(fixture, 'fillObsValues', column, { scope, as, type, length: share });
      assert.ok(held > 0 && held <= bound, `${file}, a share of ${share} cells: ${column} holds ${held} bytes, a fill of its size at most ${bound}`);
      assert.ok(held <= everyCell[column], `${file}, a share of ${share} cells: ${column} holds ${held} bytes, every cell ${everyCell[column]}`);
      assert.ok(bound <= most({ rowBytes: bytes, as }), `${file}, a share of ${share} cells: ${column} is priced at ${bound} bytes, every cell at ${most({ rowBytes: bytes, as })}`);
    }
  }
});

test('a share is priced at the rows the store holds its cells at: cells close by original position lie apart in a priority-ordered file, and the price holds what their fill reads there', async t => {
  const n = 180;
  for (const file of ['priority.zarr.zip', 'own-order.h5ad']) {
    const fixture = await openFixture(t, file);
    // The first cells by original position: a priority-ordered file stores them spread through its rows.
    const cells = Uint32Array.from({ length: 40 }, (_, cell) => cell);
    const { digest: scope } = await fixture.call('defineScope', cells);
    const { keptReads: [kept] } = await fixture.call('storedReadBytes', [{ slot: 'obsm', key: 'X_pca' }], { cells });
    const held = await heldBy(fixture, 'fillObsmRows', 'X_pca', { scope, type: 'f64', length: 6 * cells.length, row: 6 });
    const priced = fillHeldBytes(fillPartsMost({ cells: cells.length, storedRows: n, columns: 6, rowBytes: 48, kept }));
    assert.ok(held <= priced, `${file}: the fill of ${cells.length} cells holds ${held} bytes, priced at ${priced} (${JSON.stringify(kept)})`);
  }
});

test('a fill waits for what the page waits for between pieces, and counts what it holds meanwhile', async t => {
  const reader = await readerOf(t, 'priority.zarr.zip');
  let release;
  const foreground = reader._inForeground(() => new Promise(resolve => { release = resolve; }));
  // Each pause the fill takes between its pieces, and whether it has ended.
  const pauses = [];
  const yieldToForeground = reader.yieldToForeground.bind(reader);
  reader.yieldToForeground = () => {
    const pause = { ended: false };
    pauses.push(pause);
    return yieldToForeground().then(() => { pause.ended = true; });
  };
  const given = target('f32', 180 * 6, 6);
  let done = false;
  const filling = fillObsmRows(reader, 'X_pca', { target: given.handoff, signal: new AbortController().signal }).then(result => {
    done = true;
    return result;
  });
  // The fill's own part, and the scope's rows it reads at (the file stores its cells in another order), apart.
  const counted = () => Object.entries(memoryReport().workingSet).filter(([part]) => part.startsWith('compute read'));
  await until(() => counted().length === 2 && pauses.length > 0, 'the fill to count what it holds and pause');
  // Idle: the fill's macrotask has passed, and it stays at its pause while an extraction someone waits for runs.
  await settle();
  assert.equal(pauses.some(pause => !pause.ended), true, 'the fill waits at its pause');
  assert.equal(done, false, 'the fill has not gone on');
  assert.ok(counted().every(([, bytes]) => bytes > 0));
  release();
  await foreground;
  assert.equal((await filling).rows, 180);
  assert.deepEqual(counted(), [], 'nothing is counted once it ended');
});

/** The scope rows a fixture's reference says hold no number, from its float64 values. */
const nanRows = values => Array.from(values).flatMap((value, row) => (Number.isNaN(value) ? [row] : []));

for (const file of ['own-order.h5ad', 'priority.zarr.zip', 'mudata.h5mu']) {
  test(`an obs column of ${file} is what anndata reads at a scope's cells: codes with categories, numbers with what is missing`, async t => {
    const fixture = await openFixture(t, file);
    const { call, expected } = fixture;
    const prefix = file === 'mudata.h5mu' ? 'rna:' : '';
    for (const [name, reference] of Object.entries(expected.obs)) {
      const scope = await scopeOf(fixture, name);
      const n = reference.codes.length;
      const what = name;
      const codes = target('i32', n);
      const read = await call('fillObsValues', `${prefix}cluster`, { scope, as: 'codes', target: codes.handoff });
      assert.deepEqual(Array.from(await codes.taken()), reference.codes, `${what}: codes`);
      assert.deepEqual(read, { rows: n, missing: reference.codes.filter(code => code === -1).length, categories: reference.categories }, `${what}: categories and the cells with none`);
      for (const column of ['score', 'n_genes', 'flag']) {
        const values = unpacked(reference[column]);
        for (const type of ['f32', 'f64']) {
          const given = target(type, n);
          const filled = await call('fillObsValues', `${prefix}${column}`, { scope, as: 'values', target: given.handoff });
          const want = type === 'f32' ? Float32Array.from(values) : values;
          assert.deepEqual(bitsOf(await given.taken()), bitsOf(want), `${what}: ${column} as ${type}`);
          assert.deepEqual(filled, { rows: n, missing: nanRows(values).length }, `${what}: ${column}'s missing values are counted`);
        }
      }
      const flags = target('i32', n);
      await call('fillObsValues', `${prefix}flag`, { scope, as: 'values', target: flags.handoff });
      assert.deepEqual(Array.from(await flags.taken()), Array.from(unpacked(reference.flag)), `${what}: a boolean column as whole numbers`);
    }
  });
}

test('an obs column of another kind than asked, or a value no int32 holds, is refused', async t => {
  const { call } = await openFixture(t, 'own-order.h5ad');
  const fill = (key, as, type) => call('fillObsValues', key, { as, target: target(type, 180).handoff });
  await assert.rejects(fill('score', 'codes', 'i32'), { code: 'obs-not-categorical' });
  await assert.rejects(fill('cluster', 'values', 'f32'), { code: 'obs-categorical' });
  await assert.rejects(fill('score', 'values', 'i32'), { code: 'obs-fractional' });
  await assert.rejects(fill('n_genes', 'values', 'i32'), { code: 'obs-missing-in-int32' });
  await assert.rejects(fill('cluster', 'codes', 'f32'), { code: 'handoff-type' });
  await assert.rejects(fill('absent', 'values', 'f64'), { code: 'obs-field-not-found' });
  await assert.rejects(call('fillObsValues', 'score', { as: 'values', target: target('f64', 179).handoff }), { code: 'handoff-length' });
  await assert.rejects(fill('score', 'rows', 'f64'), { code: 'obs-read-as' });
});

for (const file of ['own-order.h5ad', 'priority.zarr.zip', 'mudata.h5mu']) {
  test(`a gene column of ${file}, the genes it marks and each gene's families are what anndata reads`, async t => {
    const { call, expected } = await openFixture(t, file);
    const reference = expected.var;
    const genes = reference.highly_variable.length;
    const modality = file === 'mudata.h5mu' ? 'rna' : null;
    const patterns = reference.patterns.map(pattern => ({ ...pattern, flags: '' }));
    const flags = target('u8', genes);
    assert.deepEqual(await call('fillVarFlags', 'highly_variable', { modality, target: flags.handoff }), { genes, trues: 2 });
    assert.deepEqual(Array.from(await flags.taken()), reference.highly_variable, 'the flags');
    for (const [names, want] of [['symbol', reference.familiesBySymbol], [null, reference.familiesByIndex]]) {
      const bits = target('u8', genes);
      const filled = await call('fillGeneFamilies', { modality, names, patterns, target: bits.handoff });
      assert.deepEqual(Array.from(await bits.taken()), want, `the families by ${names ?? 'the index'}`);
      assert.deepEqual(filled.matched, patterns.map((_, family) => want.filter(bit => (bit >> family) & 1).length));
    }
    assert.equal(await call('varFlagCount', 'highly_variable', { modality }), 2);
    await assert.rejects(call('varFlagCount', 'symbol', { modality }), { code: 'var-column-not-boolean' });
    await assert.rejects(call('fillVarFlags', 'highly_variable', { modality, target: target('u8', genes + 1).handoff }), { code: 'handoff-length' });
    await assert.rejects(call('varFlagCount', 'absent', { modality }), { code: 'var-column-missing' });
  });
}

test('a varm array is handed whole, a row a gene, in the type the array takes; one of another shape, or none, is refused', async t => {
  const loadings = Float32Array.from({ length: 4 * 3 }, (_, at) => (at % 5) - 2.5 + at / 7);
  const { reader } = await openReader(minimalAnnData({ nObs: 2, genes: ['a', 'b', 'c', 'd'], extra: { varm: mapping({ PCs: dense(loadings, [4, 3]) }) } }));
  t.after(() => reader.close());
  const signal = new AbortController().signal;
  for (const type of ['f64', 'f32']) {
    const given = target(type, 12, 3);
    assert.deepEqual(await computeReads.fillVarmRows(reader, 'PCs', { target: given.handoff, signal }), { rows: 4, columns: 3 });
    assert.deepEqual(Array.from(await given.taken()), Array.from(loadings), `as ${type}`);
  }
  await assert.rejects(computeReads.fillVarmRows(reader, 'PCs', { target: target('f64', 12, 4).handoff, signal }), { code: 'handoff-length' });
  await assert.rejects(computeReads.fillVarmRows(reader, 'absent', { target: target('f64', 12, 3).handoff, signal }), { code: 'array-not-dense-rows' });
});

test('the cells a modality measured are mudata\'s, and a modality that measured every cell names none', async t => {
  const { call, expected } = await openFixture(t, 'mudata.h5mu');
  assert.deepEqual(Array.from(await call('modalityCells', 'prot')), expected.measured);
  assert.equal(await call('modalityCells', 'rna'), null);
  await assert.rejects(call('modalityCells', 'absent'), { code: 'modality-unknown' });
});

test('the keys a group stores are what anndata lists, of a modality\'s own too', async t => {
  for (const file of ['own-order.h5ad', 'priority.zarr.zip']) {
    const { call, expected } = await openFixture(t, file);
    for (const [slot, keys] of Object.entries(expected.keys)) {
      const stored = await call('storedKeys', slot);
      assert.deepEqual(slot === 'obs' || slot === 'var' ? stored : [...stored].sort(), keys, `${file}: ${slot}`);
    }
    assert.deepEqual(await call('storedKeys', 'raw.var'), [], `${file}: a group the file lacks holds none`);
  }
  const { call, expected } = await openFixture(t, 'mudata.h5mu');
  for (const [modality, groups] of Object.entries(expected.keys)) {
    // A graph is the dataset's, never a modality's own (`element-slots.js`).
    for (const [slot, keys] of Object.entries(groups).filter(([slot]) => slot !== 'obsp')) {
      const stored = await call('storedKeys', slot, { modality });
      assert.deepEqual(slot === 'obs' || slot === 'var' ? stored : [...stored].sort(), keys, `${modality}: ${slot}`);
    }
  }
  await assert.rejects(call('storedKeys', 'obsp', { modality: 'rna' }), { code: 'modality-no-slot' });
});

test('an uns record is read with its arrays and sparse matrices, and what is stored another way is named', async t => {
  for (const file of ['own-order.h5ad', 'priority.zarr.zip']) {
    const { call, expected } = await openFixture(t, file);
    const { uns } = expected;
    assert.deepEqual(await call('readUns', 'neighbors'), uns.neighbors, `${file}: a record of text and numbers`);
    assert.deepEqual(await call('readUns', 'neighbors/params'), uns.neighbors.params, `${file}: a record below a record`);
    assert.equal(await call('readUns', ['neighbors', 'params', 'n_neighbors']), 6, `${file}: one value`);
    const pca = await call('readUns', 'pca');
    assert.ok(pca.variance instanceof Float32Array && pca.variance_ratio instanceof Float64Array, `${file}: numbers as stored`);
    assert.deepEqual(bitsOf(pca.variance), bitsOf(unpacked(uns.pca.variance)));
    assert.deepEqual(bitsOf(pca.variance_ratio), bitsOf(unpacked(uns.pca.variance_ratio)));
    assert.deepEqual(pca.params, uns.pca.params, `${file}: booleans`);
    const paga = await call('readUns', 'paga');
    assert.equal(paga.groups, 'cluster');
    assert.deepEqual(paga.pos.shape, uns.paga.pos.shape, `${file}: an array of two dimensions keeps its shape`);
    assert.deepEqual(Array.from(paga.pos.$array), uns.paga.pos.values);
    const sparse = paga.connectivities.$sparse;
    assert.deepEqual(
      { format: sparse.format, shape: sparse.shape, indptr: Array.from(sparse.indptr), indices: Array.from(sparse.indices), data: Array.from(sparse.data) },
      uns.paga.connectivities,
      `${file}: a sparse matrix whole`,
    );
    assert.deepEqual(await call('readUns', 'flags'), uns.flags);
    assert.deepEqual(await call('readUns', 'labels'), uns.labels);
    assert.deepEqual(await call('readUns', 'table'), { $unread: 'dataframe' }, `${file}: a dataframe is named, not read`);
    assert.equal(await call('readUns', 'absent'), null);
    assert.equal(await call('readUns', 'neighbors/absent/deeper'), null);
    await assert.rejects(call('readUns', ''), { code: 'uns-element-name' });
  }
  const { call } = await openFixture(t, 'mudata.h5mu');
  assert.equal(await call('readUns', 'neighbors', { modality: 'rna' }), null, 'a modality\'s own uns');
  await assert.rejects(call('readUns', 'neighbors', { modality: 'absent' }), { code: 'modality-unknown' });
});

// ---------------------------------------------------------------------------
// The matrix pass (`reader/matrix-pass.js`)
// ---------------------------------------------------------------------------

/** The scope a pass case of a fixture names: one of its scopes, or a MuData modality's measured cells. */
async function passScope(fixture, name) {
  if (name === 'measured') return (await fixture.call('defineScope', Uint32Array.from(fixture.expected.measured))).digest;
  return scopeOf(fixture, name);
}

/** The expected pass matrix of a case on the selected genes (`genes` null: every gene), renumbered as a block numbers them. */
function expectedPass(entry, genes) {
  const indptr = unpacked(entry.indptr);
  const indices = unpacked(entry.indices);
  const data = unpacked(entry.data);
  const slot = new Map((genes ?? Array.from({ length: entry.genes }, (_, g) => g)).map((gene, k) => [gene, k]));
  const out = { indptr: [0], indices: [], data: [] };
  for (let row = 0; row + 1 < indptr.length; row++) {
    for (let e = indptr[row]; e < indptr[row + 1]; e++) {
      if (!slot.has(indices[e])) continue;
      out.indices.push(slot.get(indices[e]));
      out.data.push(data[e]);
    }
    out.indptr.push(out.indices.length);
  }
  return { ...out, data: Float32Array.from(out.data) };
}

/** One pass of a fixture's matrix over a scope, through the worker as the page calls it: its facts, majors, order and blocks. */
async function runPass(fixture, events, { element, scope, genes, traversals = 2, slotEntries = 40, hold = null }) {
  const { call, request } = fixture;
  const facts = await call('matrixPassFacts', element, { scope, genes });
  const majors = await call('matrixPassMajors', element, { scope, genes });
  const cut = cutOf(majors, slotEntries);
  const wire = wireOf(cut, traversals);
  const reader = streamReader(wire, (id, upTo) => call('streamFree', id, upTo));
  events.listen = reader.post;
  const filled = await request('streamMatrix', element, { scope, genes, plan: cut, traversals, storeKey: majors.storeKey, hold, target: wire }).answered;
  const order = target('u32', majors.rows);
  await call('fillPassOrder', element, { scope, target: order.handoff });
  return { facts, majors, cut, filled, blocks: reader.blocks, order: await order.taken() };
}

/** A fixture open with a listener of what its worker posts (a pass's pieces). */
async function passFixture(t, file, cellSubset = null) {
  const events = { listen: () => {} };
  const fixture = await openFixture(t, file, cellSubset, { post: message => events.listen(message) });
  return { fixture, events };
}

/** The entries of each selected gene in a pass by cells' first traversal. */
function entriesByGene({ blocks, cut, majors }) {
  const { indices } = passMatrixOf(blocks.slice(0, cut.integers.blocks), { orientation: cut.integers.orientation, rows: majors.rows, genes: majors.genes });
  const entries = new Array(majors.genes).fill(0);
  for (const gene of indices) entries[gene]++;
  return entries;
}

/** Hold a pass's blocks to scipy's canonical matrix of the case on its selected genes, traversal after traversal. */
function assertPass(run, entry, genes, what) {
  const { cut, blocks, filled, majors } = run;
  const G = genes?.length ?? entry.genes;
  const n = entry.passRows.length;
  assert.equal(majors.rows, n, `${what}: pass rows`);
  assert.equal(majors.genes, G, `${what}: genes`);
  assert.equal(majors.permuted, entry.scopeRow.some((s, p) => s !== p), `${what}: permuted`);
  assert.deepEqual(Array.from(run.order), entry.scopeRow, `${what}: the scope row of each pass row`);
  const B = cut.integers.blocks;
  assert.equal(blocks.length, 2 * B, `${what}: every block of two traversals`);
  const expected = expectedPass(entry, genes);
  for (let t = 0; t < 2; t++) {
    const traversal = blocks.slice(t * B, (t + 1) * B);
    traversal.forEach((block, j) => {
      assert.deepEqual([block.head[0], block.head[1], block.head[3]], [...blockMajors(cut, j), t], `${what}: block ${j} of traversal ${t}`);
      assert.ok(block.head[2] <= cut.integers.slotEntries, `${what}: a block within its slot`);
    });
    const read = passMatrixOf(traversal, { orientation: cut.integers.orientation, rows: n, genes: G });
    assert.deepEqual(read.indptr, expected.indptr, `${what}: each pass row's entries (traversal ${t})`);
    assert.deepEqual(read.indices, expected.indices, `${what}: each entry's gene`);
    assert.deepEqual(bitsOf(read.data), bitsOf(expected.data), `${what}: each value, bit for bit`);
  }
  assert.equal(filled.blocks, 2 * B);
  assert.equal(filled.entries, 2 * expected.indices.length, `${what}: the entries read`);
  if (genes === null) assert.equal(filled.rounded, 2 * entry.rounded, `${what}: whole numbers a float32 rounds`);
}

for (const file of ['own-order.h5ad', 'priority.zarr.zip', 'mudata.h5mu']) {
  test(`a pass over each matrix of ${file} is scipy's canonical matrix on the pass rows, by every scope and selection`, async t => {
    const { fixture, events } = await passFixture(t, file);
    for (const entry of fixture.expected.pass) {
      const scope = await passScope(fixture, entry.scope);
      for (const genes of [null, [0, 2, 3].filter(gene => gene < entry.genes)]) {
        const what = `${file} ${entry.element} on ${entry.scope}, genes ${genes ?? 'every'}`;
        const run = await runPass(fixture, events, { element: entry.element, scope, genes });
        assertPass(run, entry, genes, what);
        assert.equal(run.facts.rows, entry.passRows.length, `${what}: facts' rows`);
        assert.equal(run.facts.selected, genes?.length ?? entry.genes, `${what}: facts' genes`);
        assert.equal(run.facts.orientation, run.majors.orientation, `${what}: facts' orientation`);
        // A price is cut by what its run is, the reader told of the scope or given its cells for the price alone.
        const cells = scope === null ? null : await fixture.call('scopeCells', scope);
        const priced = cells === null ? run.facts : (await fixture.call('matrixPassFacts', entry.element, { scope: null, cells, genes })).given;
        for (const said of [run.facts, priced]) {
          assert.deepEqual([said.rows, said.majors.rows, said.entries, said.permuted], [entry.passRows.length, entry.passRows.length, run.majors.entries, run.majors.permuted], `${what}: priced as run`);
          assert.deepEqual(said.majors.majorEntries, run.majors.majorEntries, `${what}: the majors a price is cut by`);
        }
        const read = run.filled.entries / 2;
        assert.ok(read <= run.cut.integers.entriesMost, `${what}: ${read} entries of at most ${run.cut.integers.entriesMost}`);
      }
    }
    assert.equal(streamsFilling(), 0, 'every pass let go of what it held');
    assert.deepEqual(Object.keys(memoryReport().workingSet).filter(part => part.startsWith('compute read')), [], 'nothing counted once the passes ended');
  });
}

test('over a host, a price holds a row-major pass to the most its cut can be until a pass has read the rows\' pointers, then to the cut itself, the pointers let go of for memory too: a Cell Ranger matrix\'s, which the file keeps under another path, too', async t => {
  for (const [folder, name] of [['graph-csr', 'own-order.h5ad'], ['compute', 'synthetic-counts.h5']]) {
    const file = new File([readFileSync(new URL(`./fixtures/${folder}/${name}`, import.meta.url))], name);
    const opened = await openDatasetStore({ source: { file } }, { decodedChunkCacheBytes: 0 });
    const reader = new AnnDataReader();
    await reader.open(opened.root, { format: opened.readerFormat, name, link: new LinkMeter(REMOTE_POLICY) });
    t.after(() => reader.close());
    const before = await matrixPassFacts(reader, 'X', {});
    const run = await matrixPassMajors(reader, 'X', {});
    assert.equal(run.orientation, 'cells', name);
    assert.equal(before.majors.majorEntries, null, `${name}: no pointer is read for a price`);
    const cut = passCutOf({ orientation: BY_CELLS, rows: before.rows, genes: before.selected, majors: before.majors, slotEntries: 64 });
    const own = cutOf(run, 64).integers;
    assert.ok(cut.integers.blocks >= own.blocks && cut.integers.slotEntries >= own.slotEntries && cut.integers.entriesMost >= own.entriesMost, `${name}: never under the run's`);
    assert.deepEqual((await matrixPassFacts(reader, 'X', {})).majors.majorEntries, run.majorEntries, `${name}: the run's own, once it has read them`);
    // A run that needs the memory has the reader let go of the pointers: what they said of the pass stays.
    assert.ok(reader.trimResident(0).includes('row pointers'), name);
    for (const asked of ['once', 'again']) {
      const after = await matrixPassFacts(reader, 'X', {});
      assert.deepEqual([after.majors.majorEntries, after.entries], [run.majorEntries, run.entries], `${name}: and after they are let go of, asked ${asked}`);
      // As the reader worker answers: the arrays go to the page.
      structuredClone(null, { transfer: [after.majors.majorEntries.buffer] });
    }
  }
});

test('a file opened as a subsample, or its first cells, passes the same rows as the file opened whole', async t => {
  for (const [file, cellSubset] of [['priority.zarr.zip', { mode: 'subsample', k: 40 }], ['own-order.h5ad', { mode: 'subsample', k: 50 }], ['mudata.h5mu', { mode: 'subsample', k: 40 }]]) {
    const { fixture, events } = await passFixture(t, file, cellSubset);
    // The dataset's own matrix, and each modality's, whose rows are its own.
    const entries = fixture.expected.pass.filter(({ element }) => element === 'X' || element.startsWith('mod/'));
    assert.ok(entries.length > 0, `${file} has a pass to hold`);
    for (const entry of entries) {
      const scope = await passScope(fixture, entry.scope);
      assertPass(await runPass(fixture, events, { element: entry.element, scope, genes: null }), entry, null, `${entry.element} of ${file} opened as a subsample, on ${entry.scope}`);
    }
  }
});

test('a priority-ordered file\'s first stored rows pass by their counted entries, and every cell of it by genes', async t => {
  const { fixture, events } = await passFixture(t, 'priority.zarr.zip');
  const prefix = fixture.expected.pass.find(entry => entry.scope === 'prefix');
  const k = prefix.passRows.length;
  assert.ok(k > 0 && k < 180);
  assert.deepEqual(prefix.passRows, Array.from({ length: k }, (_, row) => row), 'the scope is the file\'s first rows');
  const run = await runPass(fixture, events, { element: 'X', scope: await passScope(fixture, 'prefix'), genes: null });
  assertPass(run, prefix, null, 'the prefix');
  assert.equal(run.facts.prefix, k);
  assert.equal(run.majors.orientation, 'genes');
  const every = await runPass(fixture, events, { element: 'X', scope: null, genes: null });
  // A prefix reads no more of a gene than its counted entries and the next: fewer than every cell's.
  const majorsSum = majors => majors.majorEntries.reduce((sum, count) => sum + count, 0);
  assert.ok(majorsSum(run.majors) < majorsSum(every.majors), 'a prefix\'s majors are its counted entries');
  assert.equal(every.majors.exact, true, 'every cell of a CSC: exact entries');
  assert.ok(run.facts.cost.storedBytes <= every.facts.cost.storedBytes);
});

test('a pass over a file of this machine prices the next pass of its matrix from what it took an entry and what each gene held', async t => {
  // Read through the file each traversal (no decoded chunk held), as a pass over a file larger than its cache reads it.
  const name = 'own-order.h5ad';
  const opened = await openDatasetStore({ source: { file: new File([readFileSync(new URL(`./fixtures/graph-csr/${name}`, import.meta.url))], name) } }, { decodedChunkCacheBytes: 0 });
  const reader = new AnnDataReader();
  await reader.open(opened.root, { format: opened.readerFormat, name: opened.name, link: opened.link ?? null });
  t.after(() => reader.close());
  const facts = await matrixPassFacts(reader, 'X', {});
  assert.equal(facts.orientation, 'cells', 'a CSR matrix');
  assert.equal(facts.cost.fetchBytes, 0, 'a file of this machine fetches nothing over a link');
  assert.equal(facts.cost.readNs, null, 'nothing read of it before');
  assert.equal(facts.genesWithEntries, null, 'which genes hold an entry is not known before a traversal of every gene or a gene index counts them');
  const majors = await matrixPassMajors(reader, 'X', {});
  const cut = cutOf(majors, 40);
  const wire = wireOf(cut, 1, 'relay');
  const read = streamReader(wire, (id, upTo) => streamFree(id, upTo));
  const filled = await streamMatrix(reader, 'X', { plan: cut, traversals: 1, storeKey: majors.storeKey, target: wire, post: piece => read.post({ event: 'partial', ...piece }) });
  assert.ok(filled.entries > 0 && filled.readMs > 0, 'the traversal read its entries from the file');
  const next = await matrixPassFacts(reader, 'X', {});
  // The price asks for the delivery of a traversal like the next: one that fetches nothing (`price.js` `traversalCost`).
  assert.ok(next.cost.readNs?.local > 0, `the next pass is priced from the last (${JSON.stringify(next.cost.readNs)})`);
  assert.equal(next.cost.readNs.fetching, undefined, 'its bytes were read from this machine, not fetched');
  // The genes that hold an entry, as that traversal counted them: what a program's work over them is stated by.
  const counted = new Float64Array(majors.genes);
  for (const gene of passMatrixOf(read.blocks, { orientation: cut.integers.orientation, rows: majors.rows, genes: majors.genes }).indices) counted[gene]++;
  const withEntries = counted.filter(count => count > 0).length;
  assert.deepEqual([next.genesWithEntries, (await matrixPassMajors(reader, 'X', {})).genesWithEntries], [withEntries, withEntries]);
  // A selection of the genes that hold the most entries is priced at the entries they hold, not at their share of the genes.
  const matrix = passMatrixOf(read.blocks, { orientation: cut.integers.orientation, rows: majors.rows, genes: majors.genes });
  const held = new Float64Array(majors.genes);
  for (const gene of matrix.indices) held[gene]++;
  const busiest = Array.from(held.keys()).sort((a, b) => held[b] - held[a] || a - b).slice(0, Math.max(1, majors.genes >> 2)).sort((a, b) => a - b);
  const exact = busiest.reduce((sum, gene) => sum + held[gene], 0);
  const uniform = Math.ceil(matrix.indices.length * busiest.length / majors.genes);
  assert.ok(exact > uniform, `the busiest genes hold more than their share (${exact} > ${uniform})`);
  assert.equal((await matrixPassFacts(reader, 'X', { genes: busiest })).entries, exact, 'the selection\'s entries as the last traversal counted them');
});

test('a traversal the page\'s memory answered most of prices no fetching pass: the last one that fetched does, until another has', async t => {
  const prefix = 'https://host.test/graph-csr/';
  serveFixtureHost(t, { prefix, root: new URL('./fixtures/graph-csr/', import.meta.url) });
  // Each request to the host takes one round trip on a virtual clock, and the reader waits for the page's memory no
  // longer than that round trip (`range-cache.js`), on the same clock. The page answers over its channel at once,
  // whatever the machine's load: the clock moves only once every message under way has been delivered (`settle`).
  const clock = virtualTime();
  const ROUND_TRIP_MS = 10;
  let roundTripMs = ROUND_TRIP_MS;
  const host = globalThis.fetch;
  const slowHost = async (...request) => {
    await clock.sleep(roundTripMs);
    return host(...request);
  };
  globalThis.fetch = slowHost;
  t.after(() => {
    if (globalThis.fetch === slowHost) globalThis.fetch = host;
  });
  await onTimers(clock, () => onClock(clock.now, async () => {
    const memory = createByteRangeCache({ budgetBytes: 64 << 20 });
    const { port1, port2 } = new MessageChannel();
    const disconnect = memory.connect(port1);
    adoptRangeCachePort(port2);
    const opened = await openDatasetStore({ source: { url: `${prefix}priority.zarr/`, name: 'priority.zarr', version: 'census:1' } }, { decodedChunkCacheBytes: 0 });
    const reader = new AnnDataReader();
    await reader.open(opened.root, { format: opened.readerFormat, name: opened.name, link: opened.link });
    try {
      reader.createActivity = what => new ReadActivity(what);
      // On the clock, give or take this realm's tick (`link.js` `clockTickMs`), not the real round trip of a host in this process.
      assert.ok(Math.abs(opened.link.latencyMs - ROUND_TRIP_MS) < 1, `the link is measured on the clock: ${opened.link.latencyMs} ms`);
      /** One traversal of every gene and cell, and what the next is priced from. */
      const traversed = async () => {
        const majors = await matrixPassMajors(reader, 'X', {});
        const cut = cutOf(majors, 1 << 20);
        const wire = wireOf(cut, 1, 'relay');
        const read = streamReader(wire, (id, upTo) => streamFree(id, upTo));
        const { fetchedBytes } = await streamMatrix(reader, 'X', { plan: cut, traversals: 1, storeKey: majors.storeKey, target: wire, post: piece => read.post({ event: 'partial', ...piece }) });
        // What it fetched has reached the page.
        await settle();
        return { fetchedBytes, readNs: (await matrixPassFacts(reader, 'X', {})).cost.readNs };
      };
      memory.clear();
      const first = await traversed();
      assert.ok(first.fetchedBytes > 0 && first.readNs?.fetching > 0, `the first fetches: ${JSON.stringify(first)}`);
      // The page holds the matrix's values, not their genes. The host is slower now: a traversal measured now would
      // price the next differently.
      memory.clear();
      await child(opened.root, 'X/data').read();
      await settle();
      roundTripMs = 2 * ROUND_TRIP_MS;
      const mostHeld = await traversed();
      assert.ok(mostHeld.fetchedBytes > 0 && mostHeld.fetchedBytes < first.fetchedBytes / 2, `the page holds most of it: ${mostHeld.fetchedBytes} of ${first.fetchedBytes} bytes fetched`);
      assert.deepEqual(mostHeld.readNs, first.readNs, 'it measured no traversal that fetched, nor one that fetched nothing');
      memory.clear();
      const again = await traversed();
      assert.ok(again.fetchedBytes > first.fetchedBytes / 2, 'fetched again');
      assert.ok(again.readNs.fetching > first.readNs.fetching, `measured again, at the slower host's pace: ${again.readNs.fetching} ns a byte, ${first.readNs.fetching} before`);
    } finally {
      reader.close();
      adoptRangeCachePort(null);
      disconnect();
    }
  }));
});

test('the reader says what a pass over a host\'s matrix fetches with what the page\'s memory holds of it, nothing once read, beside what it fetches with none', async t => {
  const prefix = 'https://host.test/graph-csr/';
  serveFixtureHost(t, { prefix, root: new URL('./fixtures/graph-csr/', import.meta.url) });
  /** `run` beside the page's memory, or with none. */
  const beside = async (keeps, run) => {
    const memory = createByteRangeCache({ budgetBytes: 64 << 20 });
    const { port1, port2 } = new MessageChannel();
    const disconnect = memory.connect(port1);
    if (keeps) adoptRangeCachePort(port2);
    try {
      return await run();
    } finally {
      adoptRangeCachePort(null);
      disconnect();
      port2.close();
    }
  };
  /** What the reader says of a pass before a traversal and after one, and what each traversal fetches. */
  const visit = async () => {
    const opened = await openDatasetStore({ source: { url: `${prefix}priority.zarr/`, name: 'priority.zarr', version: 'census:1' } }, { decodedChunkCacheBytes: 0 });
    const reader = new AnnDataReader();
    await reader.open(opened.root, { format: opened.readerFormat, name: opened.name, link: opened.link });
    try {
      reader.createActivity = what => new ReadActivity(what);
      const costOf = async () => (await matrixPassFacts(reader, 'X', { repeats: 'fetch' })).cost;
      const traverse = async () => {
        const majors = await matrixPassMajors(reader, 'X', {});
        const cut = cutOf(majors, 1 << 20);
        const wire = wireOf(cut, 1);
        const read = streamReader(wire, (id, upTo) => streamFree(id, upTo));
        const { fetchedBytes } = await streamMatrix(reader, 'X', { plan: cut, traversals: 1, storeKey: majors.storeKey, target: wire, post: piece => read.post({ event: 'partial', ...piece }) });
        // What it fetched has reached the page.
        await settle();
        return fetchedBytes;
      };
      const before = await costOf();
      const first = await traverse();
      const after = await costOf();
      return { before, first, after, second: await traverse() };
    } finally {
      reader.close();
    }
  };
  // The page answers over its channel at once on the virtual clock, whatever the machine's load.
  const clock = virtualTime();
  await onTimers(clock, () => onClock(clock.now, async () => {
    const kept = await beside(true, visit);
    assert.ok(kept.first > 0, 'a first traversal fetches');
    assert.ok(kept.before.inMemory.fetchBytes > 0 && kept.before.inMemory.keptBytes < kept.before.storedBytes, 'before it, what is there of it is the reader\'s own reads of its layout');
    assert.equal(kept.before.inMemory.repeats, 'local', 'a later one finds what the first fetched');
    assert.deepEqual([kept.after.inMemory.fetchBytes, kept.after.inMemory.requests, kept.second], [0, 0, 0], 'read from the page\'s memory');
    assert.equal(kept.after.inMemory.keptBytes, kept.after.storedBytes);
    assert.equal(kept.after.inMemory.keptReadMs, STATED_MEMORY_READ_MS);
    // Whether the memory still holds it beside a run is the run's to say (`compute-run-contract`): with none, it is fetched.
    assert.deepEqual([kept.after.fetchBytes, kept.after.keptBytes, kept.after.repeats], [kept.after.storedBytes, 0, 'fetch']);
    const alone = await beside(false, visit);
    assert.deepEqual([alone.before.inMemory, alone.after.inMemory], [null, null], 'a page that keeps nothing');
    // An archive and an HDF5 file are read by ranges: a chunk is held where the page's memory holds its bytes.
    for (const name of ['priority.zarr.zip', 'own-order.h5ad']) {
      await beside(true, async () => {
        const bytes = bytesByteSource(new Uint8Array(readFileSync(new URL(`./fixtures/graph-csr/${name}`, import.meta.url))), { name });
        const file = createByteReader(withRangeCache({ ...bytes, policy: { ...bytes.policy, blockBytes: 1024 } }, name));
        const data = child(name.endsWith('.zip') ? await openZarr(zipStore(await openZipArchive(file))) : await openHdf5(file, { load: ['X'] }), 'X/data');
        assert.equal(data.keepsInMemory(), true, name);
        await data.read();
        await settle();
        // What the reader itself held is gone: only the page's memory answers.
        file.clear();
        assert.deepEqual([(await data.heldChunkBands())(0), (await data.heldChunkBands({ memory: true }))(0)], [false, true], name);
      });
    }
  }));
});

test('a row-major file\'s gene index, once its first pass has counted each gene\'s entries, tells a pass the genes that hold one and a selection\'s entries before any traversal: what a traversal then counts', async t => {
  for (const cellSubset of [null, { mode: 'subsample', k: 50 }]) {
    const { fixture, events } = await passFixture(t, 'own-order.h5ad', cellSubset);
    const { call } = fixture;
    const factsOf = genes => call('matrixPassFacts', 'X', { scope: null, genes });
    const before = await factsOf(null);
    assert.equal(before.orientation, 'cells', 'a CSR matrix');
    assert.deepEqual([before.genesWithEntries, (await call('matrixPassMajors', 'X', { scope: null, genes: null })).genesWithEntries], [null, null], 'nothing has counted them yet');
    if (cellSubset === null) {
      // A traversal of the file's first rows counts the genes they hold an entry of: fewer than every cell may hold.
      await runPass(fixture, events, { element: 'X', scope: await passScope(fixture, 'prefix'), genes: null });
      const every = await factsOf(null);
      assert.deepEqual([every.genesWithEntries, every.majors.geneMost], [null, null], 'a traversal of fewer rows bounds nothing of every cell');
      // Of those rows themselves it says what each gene holds, and of no other cells.
      const { majors } = await call('matrixPassFacts', 'X', { scope: await passScope(fixture, 'prefix'), genes: [0, 3] });
      const read = await runPass(fixture, events, { element: 'X', scope: await passScope(fixture, 'prefix'), genes: [0, 3] });
      assert.deepEqual([...majors.geneMost], entriesByGene(read));
      assert.equal((await call('matrixPassFacts', 'X', { scope: await passScope(fixture, 'share'), genes: null })).majors.geneMost, null);
    }
    const built = [];
    events.listen = message => {
      if (message?.event === 'activity' && message.kind === 'index' && message.status === 'done') built.push(message.label);
    };
    await call('prepareMatrix', 'X');
    await until(() => built.length > 0, 'the gene index built ahead of need');
    const indexed = await factsOf(null);
    const selection = [0, 3];
    const indexedSelection = await factsOf(selection);
    if (cellSubset !== null) {
      // The index of a subsample is of its open rows: fewer than every cell of the file, so it bounds nothing of them.
      assert.deepEqual([indexed.genesWithEntries, indexedSelection.genesWithEntries], [null, null], 'a subsample\'s index says nothing of every cell');
      continue;
    }
    assert.ok(indexed.genesWithEntries > 0 && indexed.genesWithEntries <= indexed.selected, `the index counted them: ${indexed.genesWithEntries}`);
    assert.equal((await call('matrixPassMajors', 'X', { scope: null, genes: null })).genesWithEntries, indexed.genesWithEntries);
    // A traversal of every gene counts them again, as its entries hold them: the same.
    await runPass(fixture, events, { element: 'X', scope: null, genes: null });
    const traversed = await factsOf(null);
    const traversedSelection = await factsOf(selection);
    assert.deepEqual(
      [indexed.genesWithEntries, indexedSelection.genesWithEntries, indexedSelection.entries],
      [traversed.genesWithEntries, traversedSelection.genesWithEntries, traversedSelection.entries],
      'the index\'s counts are the traversal\'s',
    );
    // Either bounds what the selected genes hold, which the rows alone do not say: what a run plans its room by.
    const read = await runPass(fixture, events, { element: 'X', scope: null, genes: selection });
    assert.deepEqual([...traversedSelection.majors.geneMost], entriesByGene(read));
    assert.deepEqual([...read.majors.geneMost], entriesByGene(read));
    entriesByGene(read).forEach((entries, gene) => assert.ok(indexedSelection.majors.geneMost[gene] >= entries));
  }
});

test('a first pass over a host is priced over the link as the reader prices any read of it: a remote host at its round trip under load, one on this machine at rest; a revisit\'s at the pace the first visit\'s pass measured', async t => {
  // A link whose quickest request took 2 ms, and whose latest took 10: an opening that kept the host busy.
  let now = 0;
  const measured = () => {
    const link = new LinkMeter(REMOTE_POLICY, { clock: () => now });
    const request = (ms, bytes) => {
      const started = link.begin();
      now += ms;
      link.end(started, bytes);
    };
    request(80, 100);
    request(10, 10_000_000);
    request(2, 100);
    for (let i = 0; i < RECENT_REQUESTS / 2; i++) request(10, 100);
    return link;
  };
  // By genes, of three genes one holds no entry.
  const X = sparse({ format: 'csc', indptr: Int32Array.from([0, 2, 2, 3]), indices: Int32Array.from([0, 1, 1]), data: Float32Array.from([1, 2, 3]), shape: [2, 3], chunks: 2 });
  const meter = measured();
  assert.ok(meter.loadedLatencyMs > 4 * meter.latencyMs);
  const priced = async (hostLink, link = measured()) => {
    const { root } = await openReader(minimalAnnData({ nObs: 2, genes: ['a', 'b', 'c'], X }));
    const reader = new AnnDataReader();
    await reader.open(root, { format: ZARR_FORMAT, name: 'served.zarr', link, hostLink });
    t.after(() => reader.close());
    const facts = await matrixPassFacts(reader, 'X', {});
    assert.equal(facts.genesWithEntries, 2, 'the stored columns say which genes hold an entry');
    return facts.link;
  };
  const remote = await priced(null);
  // A pass's requests run behind the page's own: at the link's background concurrency, one connection under the six
  // an HTTP/1.1 host takes.
  assert.equal(remote.concurrency, meter.backgroundConcurrency);
  const requests = { bytes: 0, requests: 100 };
  const { latencyMs, loadedLatencyMs, bytesPerMs } = remote;
  assert.equal(linkReadMs(requests, remote), linkReadMs(requests, { latencyMs, loadedLatencyMs, bytesPerMs, concurrency: meter.backgroundConcurrency }));
  assert.ok(linkReadMs(requests, remote) > linkReadMs(requests, { ...remote, concurrency: meter.shapingConcurrency }), 'priced at fewer requests at once than reads are shaped for');
  assert.deepEqual([remote.latencyMs, remote.loadedLatencyMs], [meter.latencyMs, meter.loadedLatencyMs], 'a remote host: under load, as measured');
  // A host on this machine: what its reads measured past its rest was this machine's own load as the file opened.
  const here = await priced({ origin: 'http://127.0.0.1:8000', thisMachine: true });
  assert.deepEqual([here.latencyMs, here.loadedLatencyMs], [meter.latencyMs, meter.latencyMs], 'a host on this machine: at rest');
  assert.deepEqual([here.passRequestMs, here.requestCostMs], [null, 0], 'no pass has measured a time a request');
  // Once a pass has kept the background concurrency under way, a request at no less than the host took one of it,
  // on this machine too: a host answering one request at a time takes a pass at that pace.
  const passed = measured();
  const pass = Array.from({ length: passed.backgroundConcurrency }, () => passed.begin({ background: true }));
  for (let i = 0; i < 2 * RECENT_REQUESTS; i++) {
    now += 4;
    passed.end(pass.shift(), 100, undefined, true);
    pass.push(passed.begin({ background: true }));
  }
  for (const started of pass) passed.end(started, 100, undefined, true);
  assert.ok(passed.passRequestMs > 3, `a request of the pass took ${passed.passRequestMs} ms`);
  for (const hostLink of [null, { origin: 'http://127.0.0.1:8000', thisMachine: true }]) {
    const link = await priced(hostLink, passed);
    assert.equal(link.requestCostMs, passed.passRequestMs, `${hostLink === null ? 'a remote host' : 'a host on this machine'}: at its pass's time a request`);
    assert.ok(linkReadMs({ bytes: 0, requests: 1000 }, link) >= 1000 * passed.passRequestMs);
  }
  // The page keeps what the reader measured of a host for its next visits (`linkMeasurementOf`, `host-link-memory.js`):
  // a revisit's first pass, before one of its own has measured the host, is priced at the pace the first visit's pass
  // measured, whatever its opening measured. A host never visited has none: its first pass is at its round trips.
  for (const origin of ['https://host.test', 'http://127.0.0.1:8000']) {
    const items = new Map();
    const storage = { getItem: key => items.get(key) ?? null, setItem: (key, value) => items.set(key, String(value)), removeItem: key => items.delete(key) };
    const seed = () => hostLinkSeed(origin, { storage, timeline: null, hosts: createHostBook() });
    const first = await priced(seed());
    assert.deepEqual([first.passRequestMs, first.requestCostMs], [null, 0], `${origin}, never visited: no pass has measured it`);
    rememberHostLink(origin, linkMeasurementOf({ url: `${origin}/served.zarr/` }, passed), storage);
    const revisit = await priced(seed());
    assert.deepEqual([revisit.passRequestMs, revisit.requestCostMs], [passed.passRequestMs, passed.passRequestMs], `${origin}, revisited: at the first visit's pace`);
    assert.ok(linkReadMs({ bytes: 0, requests: 1000 }, revisit) >= 1000 * passed.passRequestMs);
  }
});

test('a pass\'s price never says a share of the scope costs more than the scope', async t => {
  for (const file of ['own-order.h5ad', 'priority.zarr.zip', 'mudata.h5mu']) {
    const { fixture } = await passFixture(t, file);
    for (const entry of fixture.expected.pass) {
      const facts = await fixture.call('matrixPassFacts', entry.element, { scope: await passScope(fixture, entry.scope), genes: null });
      const what = `${file} ${entry.element} on ${entry.scope}`;
      assert.deepEqual(facts.costAt.map(at => at.cells), [0.1, 0.25, 0.5, 1].map(share => Math.ceil(facts.rows * share)), what);
      for (let i = 1; i < facts.costAt.length; i++) {
        for (const key of ['storedBytes', 'fetchBytes', 'decodedBytes']) {
          assert.ok(facts.costAt[i - 1][key] <= facts.costAt[i][key], `${what}: ${key} at ${facts.costAt[i - 1].cells} cells`);
        }
      }
      assert.equal(facts.costAt.at(-1).storedBytes, facts.cost.storedBytes, `${what}: the whole scope is the traversal`);
      assert.equal(facts.cost.repeats, 'local', `${what}: a file picked here reads its later traversals here`);
      assert.equal(facts.cost.fetchBytes, 0, `${what}: nothing fetched from this machine`);
    }
  }
});

test('a pass of a small matrix counts what it holds: its blocks and what their reads hold, each read never more than the matrix stores, and the blocks under way', async t => {
  const counted = () => Object.entries(memoryReport().workingSet).filter(([part]) => part.startsWith('compute read')).reduce((sum, [, bytes]) => sum + bytes, 0);
  /** What a pass of `element` counts held after its first block (the run names none past it), and the facts of it. */
  const heldBy = async (pass, element, scope) => {
    const facts = await pass.fixture.call('matrixPassFacts', element, { scope, genes: null });
    const run = await traversalsOf(pass, element, scope, { traversals: 2, slotEntries: 40, hold: 0 });
    await until(() => run.read.blocks.length === 2, 'the slots after the first block filled');
    await settle();
    const bytes = counted();
    run.read.go();
    await run.filling;
    await until(() => counted() === 0, 'nothing counted once the pass ended');
    return { bytes, facts, run };
  };
  const cases = [
    ['own-order.h5ad', 'X', 'by cells, CSR'], ['own-order.h5ad', 'layers/messy', 'by cells, CSR of float64'], ['own-order.h5ad', 'layers/dense', 'by cells, dense'],
  ];
  for (const [file, element, what] of cases) {
    const pass = await passFixture(t, file);
    const { bytes, facts, run } = await heldBy(pass, element, null);
    const { integers } = cutOf(run.majors, 40);
    const blocks = READ_AHEAD * (4 * (integers.blockMajors + 1) + 8 * integers.slotEntries);
    // Both blocks are posted and neither is freed: under way still.
    const posted = run.read.blocks.reduce((sum, block) => sum + block.ptr.byteLength + block.minor.byteLength + block.val.byteLength, 0);
    // Each read holds at most every stored entry, an index and a value of at most 8 bytes each, and a row it cuts.
    const most = blocks + READ_AHEAD * (facts.storedEntries * 16 + facts.geneCount * 12) + posted;
    assert.ok(bytes > blocks + posted && bytes <= most, `${what}: counted ${bytes} bytes, within the ${most} its matrix of ${facts.storedEntries} entries can hold`);
  }
  const csc = await cscFixture(t, 300, 12);
  const { bytes, facts, run } = await heldBy(csc, 'layers/clean', null);
  const { integers } = cutOf(run.majors, 40);
  const blocks = READ_AHEAD * (4 * (integers.blockMajors + 1) + 8 * integers.slotEntries);
  const posted = run.read.blocks.reduce((sum, block) => sum + block.ptr.byteLength + block.minor.byteLength + block.val.byteLength, 0);
  // By genes, a read also keeps the block's entries until they are put together.
  const most = blocks + READ_AHEAD * (facts.storedEntries * 16 + integers.slotEntries * 8) + posted;
  assert.ok(bytes > blocks + posted && bytes <= most, `by genes, CSC: counted ${bytes} bytes, within the ${most} its matrix of ${facts.storedEntries} entries can hold`);
});

test('fills of one scope under way at once make its rows once and count them once, apart, until the last lets go', async t => {
  const fixture = await openFixture(t, 'priority.zarr.zip');
  const { request, cancel } = fixture;
  const parts = () => Object.entries(memoryReport().workingSet).filter(([part]) => part.startsWith('compute read'));
  const rowsParts = () => parts().filter(([part]) => part.startsWith('compute read scope rows'));
  const made = [];
  const lookups = CellRows.prototype.byRow;
  CellRows.prototype.byRow = function byRow() {
    if (this._byRow === null) made.push(this);
    return lookups.call(this);
  };
  t.after(() => { CellRows.prototype.byRow = lookups; });
  for (const name of ['every', 'share']) {
    const scope = await scopeOf(fixture, name);
    const n = fixture.expected.scopes[name]?.length ?? EXPECTED.nCells;
    made.length = 0;
    // Three fills of the scope, each waiting for credit for its first piece (none is granted), and a pass's order.
    const ports = [];
    t.after(() => { for (const port of ports) port.close(); });
    const fill = (method, key, options) => {
      const { port1 } = new MessageChannel();
      ports.push(port1);
      return request(method, key, { scope, ...options, target: { ...options.target, port: port1 } });
    };
    const filling = [
      fill('fillObsValues', 'score', { as: 'values', target: { type: 'f32', length: n, row: 1 } }),
      fill('fillObsValues', 'cluster', { as: 'codes', target: { type: 'i32', length: n, row: 1 } }),
      fill('fillObsmRows', 'X_pca', { target: { type: 'f32', length: 6 * n, row: 6 } }),
      fill('fillPassOrder', 'X', { target: { type: 'u32', length: n, row: 1 } }),
    ];
    await until(() => parts().length - rowsParts().length === filling.length, `${name}: every fill counts what it holds`);
    await settle();
    assert.equal(rowsParts().length, 1, `${name}: the scope's rows are one part`);
    assert.equal(new Set(made).size, 1, `${name}: one scope's rows, their lookups made once`);
    assert.equal(rowsParts()[0][1], made[0].byteLength, `${name}: counted once, at what they hold`);
    for (const each of filling.slice(0, 3)) {
      await cancel(each.id);
      await assert.rejects(each.answered, { name: 'AbortError', kind: 'superseded' });
    }
    await until(() => parts().length === 2, `${name}: three fills let go`);
    assert.equal(rowsParts().length, 1, `${name}: held while one fill still reads at them`);
    await cancel(filling[3].id);
    await assert.rejects(filling[3].answered, { name: 'AbortError', kind: 'superseded' });
    await until(() => parts().length === 0, `${name}: let go with the last`);
  }
});

test('a pass that is stopped, or that the run ends early, holds nothing once its call ends', async t => {
  const { fixture, events } = await passFixture(t, 'own-order.h5ad');
  const { call, request, cancel } = fixture;
  const majors = await call('matrixPassMajors', 'layers/messy', { scope: null, genes: null });
  const cut = cutOf(majors, 40);
  const B = cut.integers.blocks;
  // Stopped in its first block, or once the run's plan read what it needed (the first traversal) and ended early:
  // the run then stops the fill as it stops it any other way.
  for (const held of [0, B - 1]) {
    const wire = wireOf(cut, 3);
    const reader = streamReader(wire, (id, upTo) => call('streamFree', id, upTo));
    events.listen = reader.post;
    // The run names no block past `held`: the reader fills the two slots after it, then waits.
    reader.hold(held);
    const filling = request('streamMatrix', 'layers/messy', { scope: null, genes: null, plan: cut, traversals: 3, storeKey: majors.storeKey, target: wire });
    await until(() => reader.blocks.length === held + 2, 'the slots after the last block named filled');
    assert.equal(streamsFilling(), 1, 'the pass is under way');
    // The pieces it posted are counted until the gang says they landed in their slots, or freed them: the blocks the
    // run named are freed, so those it holds back are what is under way.
    const counted = () => Object.entries(memoryReport().workingSet).filter(([part]) => part.startsWith('compute read')).reduce((sum, [, bytes]) => sum + bytes, 0);
    const posted = reader.blocks.slice(held).reduce((sum, block) => sum + block.ptr.byteLength + block.minor.byteLength + block.val.byteLength, 0);
    const beforeLanding = counted();
    await call('streamLanded', wire.id, held + 1);
    assert.equal(beforeLanding - counted(), posted, `held after block ${held}: the pieces under way, counted until they landed`);
    await cancel(filling.id);
    await assert.rejects(filling.answered, { name: 'AbortError', kind: 'superseded' });
    await until(() => streamsFilling() === 0, 'the stopped pass to let go of its pass rows and its store');
    await until(() => Object.keys(memoryReport().workingSet).every(part => !part.startsWith('compute read')), 'nothing counted once it stopped');
    assert.equal(reader.blocks.length, held + 2, `held after block ${held}: no block is written after the stop`);
    reader.stop();
  }
});

test('a pass the run holds is read once and handed over again bit for bit, by a later step too; in less room its first blocks are, and the rest are read again; it is counted until the run lets it go', async t => {
  const counted = () => Object.entries(memoryReport().workingSet).filter(([part]) => part.startsWith('compute held')).reduce((sum, [, bytes]) => sum + bytes, 0);
  let tried = 0;
  const blocksOf = ({ blocks }) => blocks.map(({ head, ptr, minor, val }) => [[...head], [...ptr], [...minor], [...bitsOf(val)]]);
  for (const file of ['own-order.h5ad', 'priority.zarr.zip', 'mudata.h5mu']) {
    const { fixture, events } = await passFixture(t, file);
    const { call } = fixture;
    for (const entry of fixture.expected.pass) {
      // Of more blocks than are read ahead: the first is held before it is asked for again.
      const pass = { element: entry.element, scope: await passScope(fixture, entry.scope), genes: null, slotEntries: 8 };
      const what = `${file} ${entry.element} on ${entry.scope}`;
      const read = await runPass(fixture, events, pass);
      const each = read.filled.entries / 2;
      if (read.cut.integers.blocks <= READ_AHEAD) continue;
      tried++;
      assert.deepEqual([read.filled.packed.entries, read.filled.again.entries, read.filled.heldBytes, counted()], [0, 0, 0, 0], `${what}: a pass the run does not hold is not packed`);
      const hold = { name: what, bytes: Infinity };
      const held = await runPass(fixture, events, { ...pass, hold });
      assert.deepEqual(blocksOf(held), blocksOf(read), `${what}: the same blocks on every traversal`);
      assert.deepEqual([held.filled.entries, held.filled.packed.entries, held.filled.again.entries], [each, each, each], `${what}: read and packed once, handed over again once`);
      assert.equal(held.filled.rounded, read.filled.rounded, `${what}: the values changed on every traversal`);
      assert.ok(held.filled.heldBytes > 0 && counted() === held.filled.heldBytes, `${what}: ${held.filled.heldBytes} bytes held, ${counted()} counted`);
      // The next price says what it took, of the same cells and genes alone.
      const { blocks } = held.cut.integers;
      assert.deepEqual((await call('matrixPassFacts', entry.element, pass)).packed, { blocks, bytes: held.filled.heldBytes }, `${what}: known for the next price`);
      assert.equal((await call('matrixPassFacts', entry.element, { ...pass, genes: [0] })).packed, null, `${what}: not of other genes`);
      // A later step reads nothing.
      const later = await runPass(fixture, events, { ...pass, hold });
      assert.deepEqual(blocksOf(later), blocksOf(read), `${what}: the same blocks in a later step`);
      assert.deepEqual([later.filled.entries, later.filled.fetchedBytes, later.filled.again.entries], [0, 0, 2 * each], `${what}: a later step reads nothing`);
      // In less room the last blocks go, and are read again.
      const less = Math.floor(held.filled.heldBytes / 2);
      await call('heldPassWithin', what, less);
      assert.ok(counted() <= less, `${what}: ${counted()} bytes held in ${less}`);
      const part = await runPass(fixture, events, { ...pass, hold: { name: what, bytes: less } });
      assert.deepEqual(blocksOf(part), blocksOf(read), `${what}: the same blocks, part of them held`);
      assert.ok(part.filled.entries > 0 && part.filled.entries + part.filled.again.entries === 2 * each && counted() <= less, `${what}: ${part.filled.entries} entries read again of ${2 * each}`);
      await assert.rejects(runPass(fixture, events, { ...pass, genes: [0], hold }), { code: 'held-pass-cut' }, `${what}: a name is of one pass`);
      await call('heldPassWithin', what, 0);
      assert.equal(counted(), 0, `${what}: let go`);
      const again = await runPass(fixture, events, { ...pass, hold });
      assert.equal(again.filled.entries, each, `${what}: read again once let go`);
      await call('heldPassWithin', what, 0);
    }
    await runPass(fixture, events, { element: 'X', scope: null, genes: null, hold: { name: 'X', bytes: Infinity } });
    assert.ok(counted() > 0);
    await call('clearCache');
    assert.equal(counted(), 0, `${file}: a reader that drops what it read holds no pass`);
  }
  assert.ok(tried > 6, `${tried} passes of several blocks`);
});

test('every request of a computation the reader worker answers runs as the computation\'s, and no other does', async t => {
  const handle = createAnnDataReaderHandler({ post: () => {} });
  const computation = new Set(handle.computation);
  // What a computation reads and its pass (`compute-reads.js`, `matrix-pass.js`: the table calls each by its name),
  // its results stored and read (`computed…`) and the mount that presents them.
  const named = [...Object.keys(computeReads), ...Object.keys(matrixPass)].filter(name => handle.methods.includes(name));
  assert.ok(named.length >= 15, 'the compute reads are requests of the table');
  for (const name of [...named, ...handle.methods.filter(name => name.startsWith('computed')), 'mount']) {
    assert.ok(computation.has(name), `${name} runs as a computation's request`);
  }
  // Each enters the reader's computation hold as it is called; a page's read does not.
  const { request } = await openFixture(t, 'own-order.h5ad');
  const entered = [];
  const own = AnnDataReader.prototype._forComputation;
  AnnDataReader.prototype._forComputation = function heldFor() {
    entered.push(this);
    return Promise.reject(new Error('held, not run'));
  };
  t.after(() => { AnnDataReader.prototype._forComputation = own; });
  for (const name of computation) {
    const before = entered.length;
    await request(name).answered.catch(() => {});
    assert.equal(entered.length - before, 1, name);
  }
  for (const [name, ...args] of [['getObsFieldKind', 'cluster'], ['prepareMatrix', 'X'], ['getDatasetMetadata']]) {
    const before = entered.length;
    await request(name, ...args).answered;
    assert.equal(entered.length, before, `${name}: a page's read`);
  }
});

test('a gene index built ahead of need waits while a computation\'s pass runs; a gene asked for meanwhile is read at once', async t => {
  const { fixture, events } = await passFixture(t, 'own-order.h5ad');
  const { call, request } = fixture;
  const majors = await call('matrixPassMajors', 'layers/messy', { scope: null, genes: null });
  const cut = cutOf(majors, 40);
  const wire = wireOf(cut, 1);
  const reader = streamReader(wire, (id, upTo) => call('streamFree', id, upTo));
  // What the index of layers['messy'] posts of itself: each state of its activity.
  const index = [];
  events.listen = message => {
    if (message?.event === 'activity' && message.kind === 'index') index.push(message.status);
    reader.post(message);
  };
  // The run names no block past the first: the pass fills the two slots after it, then waits, its call open.
  reader.hold(0);
  const filling = request('streamMatrix', 'layers/messy', { scope: null, genes: null, plan: cut, traversals: 1, storeKey: majors.storeKey, target: wire }).answered;
  await until(() => reader.blocks.length === 2, 'the pass to wait for its run');
  // The opening's ahead-of-need build of the matrix's gene index (`getGeneList`), started while the pass runs.
  await call('prepareMatrix', 'layers/messy');
  for (let turn = 0; turn < 20; turn++) await settle();
  assert.ok(index.length > 0, 'the index has begun');
  assert.equal(index.includes('done'), false, 'nobody waits for the index: it takes no turn while the pass runs');
  // Someone waits for a gene: the index goes on for it, whatever runs, and answers it with the pass still under way.
  const gene = await call('getMatrixColumn', 'layers/messy', 2);
  assert.equal(gene.column.length, 180);
  assert.equal(reader.blocks.length, 2, 'the pass still waits for its run');
  reader.go();
  await filling;
  await until(() => index.includes('done'), 'the index built once nothing it waits for runs');

  // Nobody waits again: a second matrix's index built ahead of need goes on once the pass has ended.
  const second = traversalsOf({ fixture, events: { listen: () => {} } }, 'X', null, { hold: 0 });
  const pass = await second;
  events.listen = message => {
    if (message?.event === 'activity' && message.kind === 'index') index.push(`X ${message.status}`);
    pass.read.post(message);
  };
  await until(() => pass.read.blocks.length === 2, 'the second pass to wait for its run');
  await call('prepareMatrix', 'X');
  for (let turn = 0; turn < 20; turn++) await settle();
  assert.equal(index.includes('X done'), false, 'the index of X waits while the pass of X runs');
  pass.read.go();
  await pass.filling;
  await until(() => index.includes('X done'), 'the index of X built once the pass ended');
});

test('a result being written holds work nobody waits for from its claim to its record or its abort, between the run\'s requests too', async t => {
  const { fixture, events } = await passFixture(t, 'own-order.h5ad');
  const { call } = fixture;
  const index = [];
  events.listen = message => {
    if (message?.event === 'activity' && message.kind === 'index') index.push(`${message.label.split(' ')[0]} ${message.status}`);
  };
  const settled = async () => {
    for (let turn = 0; turn < 20; turn++) await settle();
  };
  for (const [element, ends] of [['layers/messy', 'computedAbort'], ['X', 'computedFinish']]) {
    // A run claims its result as it starts; between its requests no request of it runs.
    const { write } = await call('computedClaim', (ends === 'computedAbort' ? 'a' : 'b').repeat(64), '');
    assert.equal(typeof write, 'number');
    await call('prepareMatrix', element);
    await settled();
    const label = element === 'X' ? 'X' : "layers['messy']";
    assert.ok(index.includes(`${label} running`), `${element}: the index has begun`);
    assert.equal(index.includes(`${label} done`), false, `${element}: it takes no turn while the result is being written`);
    // A record refused (its recipe is not the one its id names) ends the write as a record does.
    if (ends === 'computedAbort') await call('computedAbort', write);
    else await assert.rejects(call('computedFinish', write, { recipe: { method: 'test' }, method: 'test' }));
    await until(() => index.includes(`${label} done`), `${element}: the index built once the result's write ended (${ends})`);
  }
});

test('a pass of every cell of a modality\'s matrix is a pass of the cells the modality measured', async t => {
  const { fixture, events } = await passFixture(t, 'mudata.h5mu');
  const entry = fixture.expected.pass.find(each => each.element === 'mod/prot/X' && each.scope === 'measured');
  assert.ok(entry.passRows.length < 180, 'the modality measured fewer cells than the dataset holds');
  const run = await runPass(fixture, events, { element: 'mod/prot/X', scope: null, genes: null });
  assertPass(run, entry, null, 'every cell of mod/prot/X');
  const measured = await fixture.call('matrixPassFacts', 'mod/prot/X', { scope: await passScope(fixture, 'measured') });
  assert.deepEqual(await fixture.call('matrixPassFacts', 'mod/prot/X', { scope: null }), measured, 'its facts are the measured cells\' facts');
});

test('a pass refuses a cut made for other rows or another store, and a scope cell a modality did not measure', async t => {
  const { fixture, events } = await passFixture(t, 'mudata.h5mu');
  const { call } = fixture;
  const majors = await call('matrixPassMajors', 'mod/rna/X', { scope: null, genes: null });
  const cut = cutOf(majors, 40);
  const fill = (options, wire = wireOf(cut, 1)) => {
    const reader = streamReader(wire, (id, upTo) => call('streamFree', id, upTo));
    events.listen = reader.post;
    return call('streamMatrix', 'mod/rna/X', { scope: null, genes: null, plan: cut, traversals: 1, storeKey: majors.storeKey, target: wire, ...options });
  };
  await assert.rejects(fill({ genes: [0, 1] }), { code: 'pass-cut-differs' });
  // A cut made from another store's majors: the pass is superseded (the run it fills then ends, `run.js` `ended`).
  const reader = await readerOf(t, 'mudata.h5mu');
  const wire = wireOf(cut, 1);
  await assert.rejects(
    streamMatrix(reader, 'mod/rna/X', { plan: cut, traversals: 1, storeKey: 'share-1', target: wire, post: () => {} }),
    error => cancellationKind(error) === 'superseded',
  );
  await assert.rejects(fill({ traversals: 2 }), { code: 'pass-stream-blocks' });
  // The resolver cuts a modality's scope to the cells it measured: any other is a defect of its, never a refusal.
  const mixed = await passScope(fixture, 'mixed');
  await assert.rejects(call('matrixPassMajors', 'mod/prot/X', { scope: mixed, genes: null }), { code: 'anndata-scope-row-unmeasured' });
  await assert.rejects(call('matrixPassFacts', 'layers/absent', {}), { code: 'pass-matrix-missing' });
  await assert.rejects(call('matrixPassFacts', 'X', { genes: [2, 1] }), { code: 'pass-genes-ascending' });
  assert.equal(streamsFilling(), 0);
});

/**
 * The genes of a CSC matrix as stored (`indptr`, `indices`, `data`), `n` cells by `genes` genes, float64 values:
 * `clean`, canonical with no stored zero (a pass of every cell keeps every entry); else as a writer may leave one: a
 * stored zero, a NaN, a duplicate coordinate (summed), a gene whose rows are out of order, an empty gene.
 */
function storedCsc(n, genes, { clean }) {
  let seed = clean ? 11 : 7;
  const next = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
  const indptr = [0];
  const indices = [];
  const data = [];
  for (let g = 0; g < genes; g++) {
    const rows = [];
    if (clean || g !== 3) for (let row = 0; row < n; row++) if (next() < 0.3 || row === n - 1) rows.push(row);
    const values = rows.map(row => 1 + ((row * 7 + g) % 9) + (clean ? 0 : 0.25));
    if (!clean && g === 0) values[1] = 0;
    if (!clean && g === 1) values[2] = NaN;
    if (!clean && g === 5) {
      rows.splice(2, 0, rows[1]);
      values.splice(2, 0, 0.5 - values[1]);
    }
    if (!clean && g === 7) {
      [rows[0], rows[2]] = [rows[2], rows[0]];
      [values[0], values[2]] = [values[2], values[0]];
    }
    indices.push(...rows);
    data.push(...values);
    indptr.push(indices.length);
  }
  return { indptr, indices, data };
}

/** scipy's canonical matrix of a stored CSC on the pass rows `rows` (ascending stored rows), by rows, float32 values. */
function canonicalOnRows({ indptr, indices, data }, genes, rows) {
  const at = new Map(Array.from(rows, (row, p) => [row, p]));
  const byRow = Array.from({ length: rows.length }, () => new Map());
  for (let g = 0; g < genes; g++) {
    for (let e = indptr[g]; e < indptr[g + 1]; e++) {
      const p = at.get(indices[e]);
      if (p !== undefined) byRow[p].set(g, (byRow[p].get(g) ?? 0) + data[e]);
    }
  }
  const out = { indptr: [0], indices: [], data: [] };
  for (const entries of byRow) {
    for (const [gene, value] of [...entries].sort((a, b) => a[0] - b[0])) {
      if (value === 0) continue;
      out.indices.push(gene);
      out.data.push(value);
    }
    out.indptr.push(out.indices.length);
  }
  return { ...out, data: Float32Array.from(out.data) };
}

/**
 * A dataset whose layers are two CSC matrices of `storedCsc`, `messy` and `clean`, open in a reader worker
 * (`openFixture`) with a listener of what it posts; `stored` the matrices as stored.
 */
async function cscFixture(t, n, genes) {
  const stored = { messy: storedCsc(n, genes, { clean: false }), clean: storedCsc(n, genes, { clean: true }) };
  const layer = ({ indptr, indices, data }) => sparse({
    format: 'csc', indptr: Int32Array.from(indptr), indices: Int32Array.from(indices), data: Float64Array.from(data), dataDtype: '<f8', shape: [n, genes], chunks: 64,
  });
  const tree = minimalAnnData({
    nObs: n, genes: Array.from({ length: genes }, (_, g) => `g${g}`),
    extra: { layers: mapping({ messy: layer(stored.messy), clean: layer(stored.clean) }) },
  });
  const events = { listen: () => {} };
  const fixture = await openFixture(t, 'csc.zarr', null, { post: message => events.listen(message), source: pickedFolder(tree, 'csc.zarr') });
  return { fixture, events, stored };
}

/**
 * A pass of `element` over a scope through the worker: `filling` its answer, `read` the run's end of its stream
 * (held after block `hold` when given), `matrices()` each traversal's matrix on the pass rows once it ends.
 */
async function traversalsOf({ fixture, events }, element, scope, { traversals = 2, slotEntries = 50, hold = null } = {}) {
  const { call, request } = fixture;
  const majors = await call('matrixPassMajors', element, { scope, genes: null });
  const cut = cutOf(majors, slotEntries);
  const wire = wireOf(cut, traversals);
  const read = streamReader(wire, (id, upTo) => call('streamFree', id, upTo));
  if (hold !== null) read.hold(hold);
  events.listen = read.post;
  const filling = request('streamMatrix', element, { scope, genes: null, plan: cut, traversals, storeKey: majors.storeKey, target: wire }).answered;
  const matrices = async () => {
    await filling;
    const B = cut.integers.blocks;
    return Array.from({ length: traversals }, (_, t) => passMatrixOf(read.blocks.slice(t * B, (t + 1) * B), { orientation: cut.integers.orientation, rows: majors.rows, genes: majors.genes }));
  };
  return { majors, read, filling, matrices };
}

/** The decode pool on `size` workers of Node's threads, each message to one handed to `sent`; null: this thread alone. */
function decodeOn(t, size, sent = () => {}) {
  t.after(() => configureDecodePool());
  if (size === null) {
    configureDecodePool({ createWorker: null });
    return;
  }
  configureDecodePool({
    size, minBytes: 0, memory: null,
    createWorker: () => {
      const worker = createNodeDecodeWorker();
      const post = worker.postMessage;
      worker.postMessage = (message, transfer) => {
        sent(message);
        post(message, transfer);
      };
      return worker;
    },
  });
}

for (const workers of [null, 2]) {
  test(`a CSC pass of every cell, of the first cells, of a share and of a few is scipy's canonical matrix on its pass rows, as bytes (${workers === null ? 'on this thread' : `on ${workers} decode workers`})`, async t => {
    decodeOn(t, workers);
    const n = 300;
    const genes = 12;
    const csc = await cscFixture(t, n, genes);
    const scopes = {
      every: null,
      first: Uint32Array.from({ length: 100 }, (_, row) => row),
      half: Uint32Array.from({ length: n / 2 }, (_, i) => 2 * i),
      tenth: Uint32Array.from({ length: n / 10 }, (_, i) => 10 * i + 3),
      few: Uint32Array.of(0, 31, 32, 33, 64, 95, 96, 250, n - 1),
      last: Uint32Array.of(n - 1),
    };
    for (const [name, cells] of Object.entries(scopes)) {
      const scope = (await csc.fixture.call('defineScope', cells)).digest;
      const rows = cells ?? Uint32Array.from({ length: n }, (_, row) => row);
      for (const element of ['layers/messy', 'layers/clean']) {
        const pass = await traversalsOf(csc, element, scope);
        assert.equal(pass.majors.orientation, 'genes');
        const expected = canonicalOnRows(csc.stored[element.slice('layers/'.length)], genes, rows);
        for (const [t, read] of (await pass.matrices()).entries()) {
          const what = `${element} on ${name}, traversal ${t}`;
          assert.deepEqual(read.indptr, expected.indptr, `${what}: each pass row's entries`);
          assert.deepEqual(read.indices, expected.indices, `${what}: each entry's gene`);
          assert.deepEqual(bitsOf(read.data), bitsOf(expected.data), `${what}: each value, bit for bit`);
        }
      }
    }
    assert.equal(streamsFilling(), 0);
  });
}

test('a pass decodes its chunks behind the page\'s reads, Zarr and HDF5 alike', async t => {
  // At each message the pool sends a worker: the tasks under way, and of those the ones of background work.
  const sends = [];
  decodeOn(t, 4, message => {
    if (message.id === undefined) return;
    const { running, runningBackground } = decodePoolStats();
    sends.push({ running, runningBackground });
  });
  // Compressed chunks, decoded once each (no decoded chunk is kept): a Zarr CSR store whose chunks are DEFLATE'd, a
  // Cell Ranger file whose chunks are gzip'd, and a CSC Zarr store whose runs of genes are cut on the decode workers.
  const n = 600;
  const csr = storedCsc(n, 40, { clean: true });
  const zarr = (await openReader(minimalAnnData({
    nObs: 40, genes: Array.from({ length: n }, (_, g) => `g${g}`),
    X: sparse({ format: 'csr', indptr: Int32Array.from(csr.indptr), indices: Int32Array.from(csr.indices), data: Float32Array.from(csr.data), dataDtype: '<f4', shape: [40, n], chunks: 16, compressed: true }),
  }), { decodedChunkCacheBytes: 0 })).reader;
  t.after(() => zarr.close());
  const opened = await openDatasetStore({ source: { file: new File([readFileSync(new URL('./fixtures/compute/synthetic-counts.h5', import.meta.url))], 'synthetic-counts.h5') } }, { decodedChunkCacheBytes: 0 });
  const tenx = new AnnDataReader();
  await tenx.open(opened.root, { format: opened.readerFormat, name: opened.name, link: opened.link ?? null });
  t.after(() => tenx.close());
  const byGenes = await readerOf(t, 'priority.zarr.zip');
  for (const [what, reader] of [['a DEFLATE\'d Zarr store', zarr], ['a gzip\'d Cell Ranger file', tenx], ['a CSC Zarr store', byGenes]]) {
    // Its reads tracked as the reader worker tracks them, each an activity of its own (`anndata-reader-worker.js`).
    reader.createActivity = info => new ReadActivity(info);
    const majors = await matrixPassMajors(reader, 'X', {});
    const cut = cutOf(majors, 4096);
    const wire = wireOf(cut, 1, 'relay');
    const read = streamReader(wire, (id, upTo) => streamFree(id, upTo));
    sends.length = 0;
    await streamMatrix(reader, 'X', { plan: cut, traversals: 1, storeKey: majors.storeKey, target: wire, post: piece => read.post({ event: 'partial', ...piece }) });
    const foreground = sends.filter(each => each.runningBackground !== each.running).length;
    assert.ok(sends.length > 0, `${what}: its chunks went to the decode workers`);
    assert.equal(foreground, 0, `${what}: every task under way was background work (${foreground} of ${sends.length} messages sent beside a task the page waits for)`);
  }
});

test('a CSC pass counts the pass rows it holds on each decode worker at what one is sent', async t => {
  const contexts = [];
  const csc = await cscFixture(t, 300, 12);
  const counted = () => Object.entries(memoryReport().workingSet).filter(([part]) => part.startsWith('compute read')).reduce((sum, [, bytes]) => sum + bytes, 0);
  // What one decode worker holds of a pass's rows: the arrays of the lookup it is sent.
  const bytesOf = data => Object.values(data).reduce((sum, part) => sum + (ArrayBuffer.isView(part) ? part.byteLength : 0), 0);
  const heldWith = async (size, scope) => {
    decodeOn(t, size, message => {
      if (message.id === undefined && typeof message.context === 'string' && message.context.startsWith('matrix-pass-')) contexts.push(message.data);
    });
    // Held after its first block: the run names no block past it, so the pass waits with the same blocks posted.
    const pass = await traversalsOf(csc, 'layers/clean', scope, { traversals: 1, slotEntries: 40, hold: 0 });
    await until(() => pass.read.blocks.length === 2, 'the slots after the first block filled');
    const bytes = counted();
    pass.read.go();
    await pass.filling;
    return bytes;
  };
  for (const cells of [Uint32Array.from({ length: 150 }, (_, i) => 2 * i), null]) {
    const scope = (await csc.fixture.call('defineScope', cells)).digest;
    contexts.length = 0;
    const one = await heldWith(1, scope);
    const two = await heldWith(2, scope);
    assert.ok(contexts.length > 0, 'the pass rows went to a decode worker');
    const sent = bytesOf(contexts[0]);
    assert.ok(contexts.every(data => bytesOf(data) === sent), 'each worker is sent the same rows');
    assert.equal(two - one, sent, `one more decode worker counts what one is sent (${cells === null ? 'every cell' : 'every other cell'})`);
    if (cells === null) assert.equal(sent, 0, 'every cell: a pass row is its stored row, nothing is looked up');
  }
  assert.deepEqual(Object.keys(memoryReport().workingSet).filter(part => part.startsWith('compute read')), [], 'nothing counted once the passes ended');
});

test('a price stopped while a CSC matrix\'s columns open never fails a pass that waits for the same columns', async t => {
  const reader = await readerOf(t, 'priority.zarr.zip');
  const first = new AbortController();
  const price = matrixPassFacts(reader, 'X', { signal: first.signal });
  const plan = matrixPassMajors(reader, 'X', {});
  await Promise.resolve();
  first.abort();
  const [priced, planned] = await Promise.allSettled([price, plan]);
  assert.equal(priced.status, 'rejected');
  assert.ok(isCancellation(priced.reason), 'the price stopped');
  assert.equal(planned.status, 'fulfilled', `the pass is answered (${planned.reason?.message ?? ''})`);
  assert.equal(planned.value.orientation, 'genes');
  // Opened once, the columns serve the next pass as they are.
  assert.deepEqual(Array.from((await matrixPassMajors(reader, 'X', {})).majorEntries), Array.from(planned.value.majorEntries));
});

test('whether a matrix holds counts is the data-mapping catalog\'s answer; a first values read that fails says so and is read again on the next ask', async t => {
  for (const file of ['own-order.h5ad', 'priority.zarr.zip', 'mudata.h5mu']) {
    const { fixture } = await passFixture(t, file);
    // The reader worker asks the reader what its caller asked: without counts, no matrix's are read.
    const described = await fixture.call('probeMapping', { counts: false });
    const unread = (described.modalities ?? [described]).flatMap(probe => [probe.X, probe.raw?.X, ...probe.layers].filter(Boolean).map(matrix => matrix.counts));
    assert.ok(unread.length > 0 && unread.every(counts => counts === null), `${file}: asked without counts, none is read`);
    const probes = await fixture.call('probeMapping');
    const groups = probes.modalities === null ? [{ prefix: '', probe: probes }] : probes.modalities.map(probe => ({ prefix: `mod/${probe.name}/`, probe }));
    for (const { prefix, probe } of groups) {
      const matrices = [
        ...(probe.X === null ? [] : [['X', probe.X.counts]]),
        ...(probe.raw === null ? [] : [['raw/X', probe.raw.X.counts]]),
        ...probe.layers.map(layer => [`layers/${layer.key}`, layer.counts]),
      ];
      assert.ok(matrices.length > 0);
      for (const [element, counts] of matrices) {
        assert.equal((await fixture.call('matrixPassFacts', `${prefix}${element}`, {})).holdsCounts, counts, `${file} ${prefix}${element}`);
      }
    }
  }
  // Whole numbers stored as floats: what is known of them is read from their first values.
  let failing = 1;
  const n = 64;
  const tree = minimalAnnData({
    nObs: n, genes: ['a', 'b'],
    extra: { layers: mapping({ counts: sparse({ format: 'csr', indptr: Int32Array.from({ length: n + 1 }, (_, i) => i), indices: new Int32Array(n), data: new Float32Array(n).fill(3), shape: [n, 2] }) }) },
  });
  const { reader } = await openReader(tree, {
    onChunk: async key => {
      if (key.startsWith('layers/counts/data/') && failing-- > 0) throw new Error('the host did not answer');
    },
  });
  t.after(() => reader.close());
  await assert.rejects(matrixPassFacts(reader, 'layers/counts', {}), error => error.code === 'mapping-probe-unread' && error.cause?.message === 'the host did not answer');
  assert.equal((await matrixPassFacts(reader, 'layers/counts', {})).holdsCounts, true, 'read again, the values say counts');
  assert.equal((await reader.probeMapping()).layers.find(layer => layer.key === 'counts').counts, true, 'the catalog reads the same answer');
});

test('an obs column named like the cells\' totals is their total only where every cell has one and no cell looked at has genes that add up to more: by cells some hundred of them, by genes every cell over the genes most hold, asked once', async t => {
  const n = 6_000;
  const genes = 40;
  // Every cell holds gene 0 and nine others in turn, 1 to 7 of each: a third of the genes would say less than the whole.
  const rows = Array.from({ length: n }, (_, cell) => [0, ...Array.from({ length: 9 }, (_, k) => 1 + ((cell + k * 4) % (genes - 1)))].sort((a, b) => a - b).map(gene => [gene, 1 + ((cell + gene) % 7)]));
  const sums = Float64Array.from(rows, row => row.reduce((sum, [, count]) => sum + count, 0));
  const indptr = Int32Array.from({ length: n + 1 }, (_, i) => i * 10);
  const byCells = sparse({ format: 'csr', indptr, indices: Int32Array.from(rows.flat().map(([gene]) => gene)), data: Float32Array.from(rows.flat().map(([, count]) => count)), shape: [n, genes] });
  const columns = Array.from({ length: genes }, () => /** @type {Array<[number, number]>} */ ([]));
  rows.forEach((row, cell) => row.forEach(([gene, count]) => columns[gene].push([cell, count])));
  const starts = Int32Array.from({ length: genes + 1 }, (_, gene) => columns.slice(0, gene).reduce((sum, column) => sum + column.length, 0));
  const byGenes = sparse({ format: 'csc', indptr: starts, indices: Int32Array.from(columns.flat().map(([cell]) => cell)), data: Float32Array.from(columns.flat().map(([, count]) => count)), shape: [n, genes] });
  const whole = new Float32Array(n * genes);
  rows.forEach((row, cell) => row.forEach(([gene, count]) => { whole[cell * genes + gene] = count; }));
  const obs = {
    total_counts: array(Float32Array.from(sums)),
    // Taken before genes were left out, stored as whole numbers with a mask nothing is under.
    n_counts: nullable('nullable-integer', BigInt64Array.from(sums, sum => BigInt(sum * 3)), new Uint8Array(n)),
    // A guide barcode's count: less than its cell's genes in nearly every cell.
    'UMI count': array(Float64Array.from(sums, (_, cell) => cell % 50)),
    // One cell in the file, far from those looked at, has none.
    ncounts: array(Float64Array.from(sums, (sum, cell) => (cell === 777 ? NaN : sum))),
    umis: nullable('nullable-integer', BigInt64Array.from(sums, sum => BigInt(sum)), Uint8Array.from(sums, (_, cell) => (cell < 3 ? 1 : 0))),
    lib_size: array(Float64Array.from(sums, (sum, cell) => (cell === 5 ? -1 : sum))),
  };
  // Opened whole, and as a share, whose cells lie throughout the file: a cell held against another's genes would be refused.
  const layouts = /** @type {Array<[string, any, number, number|null]>} */ ([
    ['by cells', byCells, 256, null], ['by genes', byGenes, n, null], ['dense', dense(whole, [n, genes]), 256, null],
    ['a share, by cells', byCells, 256, 1_000], ['a share, by genes', byGenes, 1_000, 1_000],
  ]);
  for (const [layout, X, looked, share] of layouts) {
    const { root, fetched } = await openStore(minimalAnnData({ nObs: n, genes: Array.from({ length: genes }, (_, gene) => `g${gene}`), X, obs }));
    const reader = new AnnDataReader();
    t.after(() => reader.close());
    await reader.open(root, { format: ZARR_FORMAT, name: 'totals.zarr', decodedChunkBytes: 2 ** 26, ...(share === null ? {} : { cellSubset: { mode: 'subsample', k: share } }) });
    assert.equal(reader.nObs, share ?? n);
    const ask = key => namedTotalsAgree(reader, 'X', key);
    assert.deepEqual(await ask('total_counts'), { agrees: true }, layout);
    assert.deepEqual(await ask('n_counts'), { agrees: true }, `${layout}: genes left out after the total was taken`);
    const guide = await ask('UMI count');
    assert.deepEqual([guide.agrees, guide.why, guide.of], [false, 'short', looked], layout);
    assert.ok(guide.cells > looked * 0.5 && guide.cells <= looked, `${layout}: ${guide.cells} of ${looked}`);

    assert.deepEqual(await ask('ncounts'), { agrees: false, why: 'missing', cells: 1, of: n }, layout);
    assert.deepEqual(await ask('umis'), { agrees: false, why: 'missing', cells: 3, of: n }, layout);
    assert.deepEqual(await ask('lib_size'), { agrees: false, why: 'missing', cells: 1, of: n }, layout);
    const read = fetched.length;
    assert.deepEqual(await Promise.all(['UMI count', 'total_counts'].map(ask)), [guide, { agrees: true }]);
    assert.equal(fetched.length, read, `${layout}: asked again, nothing is read`);
  }
  // Whatever the matrix's chunks, some megabytes of it are looked at: rows of fewer runs, or some strips of genes
  // (one of each gene in every cell, by the fill value: no chunk of X is stored).
  const cells = 60_000;
  const wide = 200;
  for (const [chunks, of] of [[[20_000, wide], 32], [[cells, 10], cells], [[1_000, 50], 256]]) {
    const asked = new Set();
    const X = dense([], [cells, wide], { chunks, compressed: true, fillValue: 1, writeChunks: false });
    const { reader } = await openReader(
      minimalAnnData({ nObs: cells, X, genes: Array.from({ length: wide }, (_, gene) => `g${gene}`), obs: { n_counts: array(new Float64Array(cells).fill(wide)), nUMI: array(new Float64Array(cells).fill(3)) } }),
      { onChunk: key => { asked.add(key); } },
    );
    t.after(() => reader.close());
    asked.clear();
    assert.deepEqual(await namedTotalsAgree(reader, 'X', 'nUMI'), { agrees: false, why: 'short', cells: of, of }, `chunks of ${chunks}`);
    const looked = chunksOf([...asked], 'X').length * chunks[0] * chunks[1] * 4;
    assert.ok(looked > 0 && looked <= 2 ** 25, `chunks of ${chunks}: ${looked} bytes`);
    assert.deepEqual(await namedTotalsAgree(reader, 'X', 'n_counts'), { agrees: true }, `chunks of ${chunks}`);
  }
  // Of a modality's cells, those it measured: another lacks no total of it.
  const { fixture } = await passFixture(t, 'mudata.h5mu');
  const values = unpacked(fixture.expected.obs.every.n_genes);
  const measured = [...await fixture.call('modalityCells', 'prot')];
  const missing = measured.filter(cell => Number.isNaN(values[cell])).length;
  assert.ok(missing > 0 && missing < values.filter(Number.isNaN).length, 'some of the cells with no value are of the other modality alone');
  assert.deepEqual(await fixture.call('namedTotalsAgree', 'mod/prot/X', 'rna:n_genes'), { agrees: false, why: 'missing', cells: missing, of: measured.length });
});

/** A corpus archive's entries (`tests/fixtures/<folder>/<writer>.zip`): one file's bytes, or a folder's files. */
async function corpusEntry(folder, corpusPath) {
  const [writer, ...rest] = corpusPath.split('/');
  const bytes = new Uint8Array(readFileSync(new URL(`./fixtures/${folder}/${writer}.zip`, import.meta.url)));
  const archive = await openZipArchive(createByteReader(bytesByteSource(bytes, { name: `${writer}.zip` })));
  const inside = rest.join('/');
  const file = archive.entry(inside);
  if (file) return { bytes: (await file.read()).slice() };
  const files = new Map();
  for (const entry of archive.entries) {
    if (entry.path.startsWith(`${inside}/`)) files.set(entry.path.slice(inside.length + 1), new File([(await entry.read()).slice()], entry.path.split('/').at(-1)));
  }
  return { files };
}

test('a pass over a 10x Cell Ranger file of two feature types and over a Loom file is what their own library reads, each feature type its own', async t => {
  for (const folder of ['tenx', 'loom']) {
    const index = JSON.parse(readFileSync(new URL(`./fixtures/${folder}/index.json`, import.meta.url), 'utf8'));
    for (const fixture of index.fixtures.filter(each => each.refusal === null)) {
      const expected = JSON.parse(new TextDecoder().decode((await corpusEntry(folder, fixture.expected)).bytes));
      const entry = await corpusEntry(folder, fixture.path);
      const name = fixture.path.split('/').at(-1);
      const source = entry.bytes !== undefined ? { file: new File([entry.bytes], name) } : { files: entry.files, rootName: name };
      const opened = await openDatasetStore({ source }, { decodedChunkCacheBytes: 1 << 24 });
      const reader = new AnnDataReader();
      await reader.open(opened.root, { format: opened.readerFormat, name: opened.name, link: opened.link ?? null });
      t.after(() => reader.close());
      const matrices = expected.modalities === null
        ? [{ element: 'X', X: expected.X, genes: expected.varNames.length, cells: expected.nObs }]
        : expected.modalities.order.map(modality => ({ element: `mod/${modality}/X`, X: expected.modalities.items[modality].X, genes: expected.modalities.items[modality].varNames.length, cells: expected.modalities.items[modality].nCells }));
      for (const matrix of matrices.filter(each => each.cells === expected.nObs)) {
        const what = `${fixture.path} ${matrix.element}`;
        const majors = await matrixPassMajors(reader, matrix.element, {});
        assert.equal(majors.orientation, 'cells', `${what}: read by cells`);
        const cut = cutOf(majors, 64);
        const wire = wireOf(cut, 1);
        const read = streamReader(wire, (id, upTo) => streamFree(id, upTo));
        await streamMatrix(reader, matrix.element, { plan: cut, traversals: 1, storeKey: majors.storeKey, target: wire, post: piece => read.post({ event: 'partial', ...piece }) });
        const got = passMatrixOf(read.blocks, { orientation: cut.integers.orientation, rows: majors.rows, genes: majors.genes });
        // Their library's dense rows, a value other than zero an entry.
        const want = { indptr: [0], indices: [], data: [] };
        for (let row = 0; row < matrix.cells; row++) {
          for (let gene = 0; gene < matrix.genes; gene++) {
            const value = Math.fround(Number(matrix.X[row * matrix.genes + gene]));
            if (value === 0) continue;
            want.indices.push(gene);
            want.data.push(value);
          }
          want.indptr.push(want.indices.length);
        }
        assert.deepEqual(got.indptr, want.indptr, `${what}: each cell's entries`);
        assert.deepEqual(got.indices, want.indices, `${what}: each entry's feature`);
        assert.deepEqual(Array.from(got.data), want.data, `${what}: each value`);
        // What the next pass is priced by: the feature type's own entries, as this one counted them, not those of all the types.
        if (folder === 'tenx') assert.equal((await matrixPassFacts(reader, matrix.element, {})).entries, want.indices.length, `${what}: the entries of the next pass`);
      }
    }
  }
  assert.equal(streamsFilling(), 0);
});

/** A Cell Ranger-like MatrixMarket folder, cell-sorted (features × cells), large enough to be read after its map; and each cell's entries. */
function matrixMarketFolder(nCells, nGenes) {
  let state = 7;
  const next = () => ((state = (Math.imul(state, 1103515245) + 12345) >>> 0) / 4294967296);
  const byCell = [];
  const lines = [];
  for (let cell = 0; cell < nCells; cell++) {
    const genes = new Set();
    while (genes.size < 6) genes.add(Math.floor(next() * nGenes));
    const entries = [...genes].sort((a, b) => a - b).map(gene => [gene, 1 + Math.floor(next() * 9)]);
    byCell.push(entries);
    for (const [gene, value] of entries) lines.push(`${gene + 1} ${cell + 1} ${value}`);
  }
  const text = ['%%MatrixMarket matrix coordinate integer general', `${nGenes} ${nCells} ${lines.length}`, ...lines].join('\n') + '\n';
  const barcodes = Array.from({ length: nCells }, (_, i) => `CELL${i}-1`);
  const table = ['barcode,UMAP_1,UMAP_2', ...barcodes.map((cell, i) => `${cell},${i % 17},${(i * 7) % 23}`)].join('\n') + '\n';
  const features = Array.from({ length: nGenes }, (_, g) => `ENSG${g}\tGENE${g}\tGene Expression`).join('\n') + '\n';
  const files = [['f/matrix.mtx', text], ['f/features.tsv', features], ['f/barcodes.tsv', barcodes.join('\n') + '\n'], ['f/cells.csv', table]].map(([at, body]) => {
    const file = new File([new TextEncoder().encode(body)], at.split('/').at(-1), { lastModified: 1 });
    Object.defineProperty(file, 'webkitRelativePath', { value: at });
    return file;
  });
  return { files, byCell };
}

test('a MatrixMarket folder whose matrix is read after its map passes from a store held for the pass: the page\'s reader is not swapped, its genes not read again', async t => {
  const nCells = 3000;
  const { files, byCell } = matrixMarketFolder(nCells, 30);
  const source = new AnnDataFileSource();
  t.after(() => source.clear());
  await source.loadFolder(files);
  const adapter = source.getAdapter();
  await matrixArrived(adapter);
  const sample = adapter._loader.geneSample;
  let arrivals = 0;
  const stop = onMatrixShare(message => { if (message.event === 'genes-arrived') arrivals++; });
  t.after(stop);
  const cells = Uint32Array.from({ length: 500 }, (_, i) => 6 * i);
  for (const scopeCells of [null, cells]) {
    const scope = scopeCells === null ? null : (await adapter.defineScope(scopeCells)).digest;
    const facts = await adapter.matrixPassFacts('X', { scope, genes: null });
    assert.equal(facts.storeKey, 'share', 'the facts of a matrix read after its map are its own');
    assert.ok(facts.held.needed <= nCells && facts.held.rows >= 0);
    const majors = await adapter.matrixPassMajors('X', { scope, genes: [1, 4, 9] });
    const cut = cutOf(majors, 200);
    const wire = wireOf(cut, 2);
    const stream = { wire, free: undefined, deliver: piece => read.post({ event: 'partial', ...piece }) };
    const read = streamReader(wire, (_id, upTo) => stream.free(upTo));
    const filled = await adapter.streamMatrix('X', { scope, genes: [1, 4, 9], plan: cut, traversals: 2, storeKey: majors.storeKey, target: stream });
    const order = target('u32', majors.rows);
    await adapter.fillPassOrder('X', { scope, target: order.handoff });
    const scopeRow = await order.taken();
    const got = passMatrixOf(read.blocks.slice(0, cut.integers.blocks), { orientation: cut.integers.orientation, rows: majors.rows, genes: 3 });
    const slot = new Map([[1, 0], [4, 1], [9, 2]]);
    const what = scopeCells === null ? 'every cell' : 'a share';
    for (let p = 0; p < majors.rows; p++) {
      const cell = scopeCells === null ? scopeRow[p] : scopeCells[scopeRow[p]];
      const want = byCell[cell].filter(([gene]) => slot.has(gene));
      const row = got.indices.slice(got.indptr[p], got.indptr[p + 1]).map((k, e) => [k, got.data[got.indptr[p] + e]]);
      assert.deepEqual(row, want.map(([gene, value]) => [slot.get(gene), value]), `${what}: pass row ${p} (cell ${cell})`);
    }
    assert.equal(filled.blocks, 2 * cut.integers.blocks);
  }
  assert.equal(adapter._loader.geneSample, sample, 'the page\'s gene sample is as it was');
  assert.equal(arrivals, 0, 'the page\'s reader was not swapped onto another store');
});

test('a MatrixMarket share a pass holds stays readable while a larger one replaces it for the page, and goes once released', async () => {
  const { files } = matrixMarketFolder(3000, 30);
  const folder = new Map(files.map(file => [file.webkitRelativePath.slice('f/'.length), file]));
  const opened = await openDatasetStore({ source: { files: folder, rootName: 'f' } }, { decodedChunkCacheBytes: 1 << 24, transcoding: { memory: true } });
  const stream = opened.matrixStream;
  await stream.ensure(600);
  const hold = stream.hold();
  assert.equal(hold.held, 600);
  await stream.ensure(1200);
  stream.letGo();
  const { root } = await openTranscodedStore(hold.store, { name: 'f', layout: 'folder', decodedBudget: new DecodedBudget(1 << 24) });
  const X = child(root, 'X');
  const indptr = await X.get('indptr').read();
  assert.equal(Number(indptr[601]), Number(indptr[600]), 'the held share holds its own rows, and no more');
  assert.ok(Number(indptr[600]) > 0);
  assert.notEqual(stream.hold().key, hold.key, 'the larger share is another');
  hold.release();
  hold.release();
});

test('a pass over an R object is what R reads of it, read in place when stored uncompressed and from its converted store when compressed', async t => {
  const archive = await openZipArchive(createByteReader(bytesByteSource(new Uint8Array(readFileSync(new URL('./fixtures/rds/corpus.zip', import.meta.url))), { name: 'corpus.zip' })));
  for (const [name, permuted] of [['sce_none.rds', false], ['sce.rds', true], ['seurat5_gzip.rds', true]]) {
    const expected = JSON.parse(new TextDecoder().decode((await archive.entry(`rds/${name}.expected.json`).read()).slice()));
    const bytes = (await archive.entry(`rds/${name}`).read()).slice();
    const opened = await openDatasetStore({ source: { file: new File([bytes], name) } }, { decodedChunkCacheBytes: 1 << 24, transcoding: { memory: true } });
    const reader = new AnnDataReader();
    await reader.open(opened.root, { format: opened.readerFormat, name: opened.name, link: opened.link ?? null });
    t.after(() => reader.close());
    const modalities = opened.root.modalities ?? [];
    for (const modality of expected.modalities) {
      const element = modalities.length === 0 ? 'X' : `mod/${modality.name}/X`;
      const what = `${name} ${element}`;
      const majors = await matrixPassMajors(reader, element, {});
      assert.equal(majors.permuted, permuted, `${what}: ${permuted ? 'a converted store in priority order' : 'read in place, in the object\'s order'}`);
      const cut = cutOf(majors, 300);
      const wire = wireOf(cut, 1);
      const read = streamReader(wire, (id, upTo) => streamFree(id, upTo));
      await streamMatrix(reader, element, { plan: cut, traversals: 1, storeKey: majors.storeKey, target: wire, post: piece => read.post({ event: 'partial', ...piece }) });
      const order = target('u32', majors.rows);
      await fillPassOrder(reader, element, { target: order.handoff, signal: new AbortController().signal });
      const scopeRow = await order.taken();
      const got = passMatrixOf(read.blocks, { orientation: cut.integers.orientation, rows: majors.rows, genes: majors.genes });
      const { X } = modality;
      assert.deepEqual([majors.rows, majors.genes], X.shape, `${what}: its shape`);
      assert.equal(got.indices.length, X.nnz, `${what}: its entries`);
      const sum = Array.from(got.data).reduce((total, value) => total + value, 0);
      assert.ok(Math.abs(sum - X.sum) <= 1e-5 * Math.abs(X.sum), `${what}: its values sum to R's (${sum} against ${X.sum})`);
      for (const row of X.rows) {
        const p = Array.prototype.indexOf.call(scopeRow, row.cell);
        assert.deepEqual(got.indices.slice(got.indptr[p], got.indptr[p + 1]), row.indices, `${what}: cell ${row.cell}'s genes`);
        assert.deepEqual(Array.from(got.data.subarray(got.indptr[p], got.indptr[p + 1])), row.values.map(Math.fround), `${what}: cell ${row.cell}'s values`);
      }
    }
  }
});

/**
 * A link of `connections` (Infinity: as many as are asked) on the virtual clock `clock`, each answering a request of
 * the matrix's entries `answerMs` after it starts, the rest waiting their turn in the order asked: what a host with a
 * fixed answer time is to the reader. `onChunk` is the store's; `requests` lists each request as it starts, with
 * `posted` read then.
 */
function slowLink(clock, connections, answerMs, posted) {
  let running = 0;
  let most = 0;
  const waiting = [];
  const requests = [];
  const take = () => (running < connections ? (running++, Promise.resolve()) : new Promise(resolve => waiting.push(resolve)));
  // A slot let go goes to the request waiting longest, never back to the pool between them.
  const give = () => { const next = waiting.shift(); if (next === undefined) running--; else next(); };
  return {
    requests,
    most: () => most,
    onChunk: async key => {
      const match = /^X\/(?:indices|data)\/(\d+)$/.exec(key);
      if (match === null) return;
      await take();
      most = Math.max(most, running);
      requests.push({ gene: Number(match[1]), posted: posted() });
      try {
        await clock.sleep(answerMs);
      } finally {
        give();
      }
    },
  };
}

test('a pass counts the reader thread\'s time on the bytes it takes in, never its wait for the gang to free a slot', async t => {
  // By genes, every gene its own chunk; the gang frees each block's slot 50 ms after its last piece came.
  const n = 64;
  const genes = 24;
  const indices = [];
  const data = [];
  for (let g = 0; g < genes; g++) {
    for (let row = g % 3; row < n; row += 3) {
      indices.push(row);
      data.push(1 + ((g + row) % 5));
    }
  }
  const perGene = indices.length / genes;
  const X = sparse({ format: 'csc', indptr: Int32Array.from({ length: genes + 1 }, (_, g) => Math.round(g * perGene)), indices: Int32Array.from(indices), data: Float32Array.from(data), shape: [n, genes], chunks: Math.ceil(perGene) });
  const tree = minimalAnnData({ nObs: n, genes: Array.from({ length: genes }, (_, g) => `g${g}`), X });
  const clock = virtualTime();
  const { reader } = await openReader(tree, { decodedChunkCacheBytes: 0 });
  t.after(() => reader.close());
  // Each of its calls with an activity of its own, as the reader worker gives them.
  reader.createActivity = options => new ReadActivity(options);
  const majors = await matrixPassMajors(reader, 'X', {});
  const cut = cutOf(majors, 4 * Math.ceil(perGene));
  const wire = wireOf(cut, 1);
  const B = cut.integers.blocks;
  const read = streamReader(wire, () => {});
  const GANG_MS = 50;
  const post = piece => {
    read.post({ event: 'partial', ...piece });
    if (piece.whole === true) clock.sleep(GANG_MS).then(() => streamFree(wire.id, piece.block));
  };
  const started = clock.now();
  const filled = await onClock(clock.now, () => streamMatrix(reader, 'X', { plan: cut, traversals: 1, storeKey: majors.storeKey, target: wire, post }));
  assert.ok(B > wire.slots && clock.now() - started >= GANG_MS, `the pass waited for the gang: ${clock.now() - started} ms for ${B} blocks in ${wire.slots} slots`);
  assert.ok(filled.decodedBytes > 0, 'it took in the chunks of its blocks');
  // On this clock the thread's own work takes no time: whatever is counted is a wait.
  assert.equal(filled.intakeMs, 0, 'none of the waits for a free slot counted as the reader\'s');
});

for (const connections of [4, 16, Infinity]) {
  test(`a pass keeps every request the link runs at once under way, ${connections === Infinity ? 'on a link of as many connections as asked' : `on ${connections} connections`}: its time is its requests times the answer time over the requests under way, a block read while the one before is made and posted, never two blocks ahead`, async t => {
    // By genes, every gene 32 entries in one chunk of its own, four genes a block: eight requests a block.
    const n = 64;
    const genes = 24;
    const perGene = 32;
    const answerMs = 10;
    const indices = [];
    const data = [];
    for (let g = 0; g < genes; g++) {
      for (let k = 0; k < perGene; k++) {
        indices.push((k * 2 + g) % n);
        data.push(1 + ((g + k) % 5));
      }
    }
    for (let g = 0; g < genes; g++) {
      const at = g * perGene;
      const order = indices.slice(at, at + perGene).map((row, k) => [row, data[at + k]]).sort((a, b) => a[0] - b[0]);
      order.forEach(([row, value], k) => { indices[at + k] = row; data[at + k] = value; });
    }
    const X = sparse({ format: 'csc', indptr: Int32Array.from({ length: genes + 1 }, (_, g) => g * perGene), indices: Int32Array.from(indices), data: Float32Array.from(data), shape: [n, genes], chunks: perGene });
    const tree = minimalAnnData({ nObs: n, genes: Array.from({ length: genes }, (_, g) => `g${g}`), X });
    const clock = virtualTime();
    let posted = 0;
    const link = slowLink(clock, connections, answerMs, () => posted);
    const { reader } = await openReader(tree, { decodedChunkCacheBytes: 0, onChunk: link.onChunk });
    t.after(() => reader.close());
    const majors = await matrixPassMajors(reader, 'X', {});
    const cut = cutOf(majors, 4 * perGene);
    const B = cut.integers.blocks;
    assert.equal(B, genes / 4, 'four genes a block');
    const wire = wireOf(cut, 1);
    // The gang: each block whole once its head comes, its slot free at once.
    const read = streamReader(wire, () => {});
    const post = piece => {
      read.post({ event: 'partial', ...piece });
      if (piece.whole === true) {
        posted++;
        streamFree(wire.id, piece.block);
      }
    };
    const started = clock.now();
    const filled = await onClock(clock.now, () => streamMatrix(reader, 'X', { plan: cut, traversals: 1, storeKey: majors.storeKey, target: wire, post }));
    const elapsedMs = clock.now() - started;
    assert.equal(filled.blocks, B);
    const blockOfGene = gene => gene >> 2;
    for (let b = 0; b + 1 < B; b++) {
      assert.ok(link.requests.some(({ gene, posted: before }) => blockOfGene(gene) === b + 1 && before <= b), `block ${b + 1} is read before block ${b} is posted`);
    }
    for (const { gene, posted: before } of link.requests) {
      assert.ok(blockOfGene(gene) < before + READ_AHEAD, `gene ${gene} (block ${blockOfGene(gene)}) is read ${READ_AHEAD} blocks ahead at most, ${before} posted`);
    }
    // Under way at once: what the link runs, or the requests of the blocks read at once where it runs more.
    const requests = link.requests.length;
    assert.equal(requests, 2 * genes, 'a request of row indices and one of values a gene');
    const depth = Math.min(connections, READ_AHEAD * (requests / B));
    assert.equal(link.most(), depth, 'requests under way at once');
    assert.equal(elapsedMs, Math.ceil(requests / depth) * answerMs, `${requests} requests answered ${answerMs} ms late, ${depth} under way`);
    // What the pass says it read for: its reads under way together, counted once.
    assert.equal(filled.readMs, elapsedMs);
    // The blocks are the matrix's, read ahead or not.
    const matrix = passMatrixOf(read.blocks, { orientation: cut.integers.orientation, rows: n, genes });
    const byRows = indices.map((row, e) => [row, Math.floor(e / perGene), data[e]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    assert.deepEqual(matrix.indices, byRows.map(entry => entry[1]));
    assert.deepEqual(Array.from(matrix.data), byRows.map(entry => entry[2]));
  });
}

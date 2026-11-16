/**
 * What a computation reads of the open dataset besides its graph
 * (`data/anndata/reader/compute-reads.js`): the cells it runs on, a latent
 * space's rows, and an `uns` record, asked for through the reader worker's
 * method table as the page's client calls it.
 *
 * - a scope is named by the digest of its cells and kept with the dataset;
 *   every cell has no digest, however it is said;
 * - the rows of a latent space are what anndata reads from the same file,
 *   on the scope's cells in ascending original position, bit for bit, as
 *   float32 or float64: for a file in its own order, a priority-ordered
 *   one, a file opened as a subsample, a MuData modality's array, a column
 *   range; in shared memory and over a port alike;
 * - the rows that hold a value that is not finite are named, so a
 *   computation leaves those cells out;
 * - an array is refused when it is not the rows asked for;
 * - a fill stops with its signal, waits for what the page waits for, and
 *   counts what it holds while it runs;
 * - an `uns` record is read with its arrays and sparse matrices, and a
 *   member stored another way is named, not guessed at.
 *
 * Without it a computation would run on other cells or other values than
 * the ones its recipe names.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { fillObsmRows } from '../assets/js/data/anndata/reader/compute-reads.js';
import { cellSetDigest } from '../assets/js/data/cell-identity.js';
import { memoryReport } from '../assets/js/data/memory-budget.js';
import { bitsOf, openFixture, readerOf, scopeOf, target, unpacked } from './helpers/compute-reads.mjs';
import { until } from './helpers/until.mjs';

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
  await assert.rejects(call('defineScope', Uint32Array.of(5, 3)), /ascending/);
  await assert.rejects(call('defineScope', Uint32Array.of(3, 180)), /ascending/);
  await assert.rejects(call('defineScope', [1, 2]), /Uint32Array/);
  await assert.rejects(call('fillObsmRows', 'X_pca', { scope: 'feedfacefeedface', target: target('shared', 'f32', 6, 6).handoff }), /scope feedfacefeedface are not known here/);
});

/** Fill a latent space of a fixture and compare it with what anndata read. */
async function assertLatent(fixture, entry, transport, type, what) {
  const { call } = fixture;
  const scope = await scopeOf(fixture, entry.scope);
  const [from, to] = entry.columns;
  const width = to - from;
  const values = unpacked(entry[type]);
  const n = values.length / width;
  const given = target(transport, type, n * width, width);
  const filled = await call('fillObsmRows', entry.key, { scope, columns: entry.columns, target: given.handoff });
  assert.equal(filled.rows, n, `${what}: rows`);
  assert.equal(filled.width, width, `${what}: columns`);
  assert.deepEqual(bitsOf(await given.taken()), bitsOf(values), `${what}: values`);
  assert.deepEqual(Array.from(filled.nonFinite), entry[type === 'f32' ? 'nonFinite32' : 'nonFinite64'], `${what}: the rows that are not finite`);
  assert.ok(given.untouched(), `${what}: nothing is written outside the array`);
}

for (const file of ['own-order.h5ad', 'priority.zarr.zip', 'mudata.h5mu']) {
  test(`the rows of every latent space of ${file} are what anndata reads, in shared memory and over a port`, async t => {
    const fixture = await openFixture(t, file);
    for (const entry of fixture.expected.latents) {
      for (const transport of ['shared', 'port']) {
        for (const type of ['f32', 'f64']) {
          await assertLatent(fixture, entry, transport, type, `${entry.key} [${entry.columns}] on ${entry.scope}, ${type}, ${transport}`);
        }
      }
    }
  });
}

test('a file opened as a subsample gives the same rows of a scope as the file opened whole', async t => {
  const prefix = await openFixture(t, 'priority.zarr.zip', { mode: 'subsample', k: 40 });
  for (const entry of prefix.expected.latents) await assertLatent(prefix, entry, 'port', 'f32', `${entry.key} [${entry.columns}] on ${entry.scope}`);
  const own = await openFixture(t, 'own-order.h5ad', { mode: 'subsample', k: 50 });
  for (const entry of own.expected.latents) await assertLatent(own, entry, 'shared', 'f64', `${entry.key} [${entry.columns}] on ${entry.scope}`);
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
  await assert.rejects(fill('X_pca', target('shared', 'f32', 180 * 5, 5).handoff), /fills 180 rows of 6 values/, 'fewer values than the rows hold');
  await assert.rejects(fill('X_pca', target('shared', 'f32', 180 * 6, 1).handoff), /in rows of 1/, 'rows of another width');
  await assert.rejects(fill('X_pca', target('shared', 'f32', 180 * 2, 2).handoff, { columns: [4, 7] }), /columns \[4, 7\) are not a range/);
  await assert.rejects(fill('X_pca', target('shared', 'f32', 180 * 2, 2).handoff, { columns: [3, 3] }), /are not a range/);
  await assert.rejects(fill('X_pca', target('shared', 'i32', 180 * 6, 6).handoff), /float32 or float64/);
  await assert.rejects(fill('absent', target('shared', 'f32', 180, 1).handoff), /obsm\['absent'\] does not exist/);
});

test('a fill the page no longer waits for stops, and what it held is counted no longer', async t => {
  const { request, cancel } = await openFixture(t, 'priority.zarr.zip');
  const given = target('port', 'f32', 180 * 6, 6);
  const filling = request('fillObsmRows', 'X_pca', { target: given.handoff });
  await cancel(filling.id);
  await assert.rejects(filling.answered, /no longer waits/);
  // The call is answered at once; the read ends at its next step, and what it held is counted no longer.
  await until(() => Object.keys(memoryReport().workingSet).every(part => !part.startsWith('compute read')), 'the stopped fill to let go of what it held');
});

test('a fill waits for what the page waits for between pieces, and counts what it holds meanwhile', async t => {
  const reader = await readerOf(t, 'priority.zarr.zip');
  let release;
  const foreground = reader._inForeground(() => new Promise(resolve => { release = resolve; }));
  const given = target('shared', 'f32', 180 * 6, 6);
  let done = false;
  const filling = fillObsmRows(reader, 'X_pca', { target: given.handoff }).then(result => {
    done = true;
    return result;
  });
  const counted = () => Object.entries(memoryReport().workingSet).filter(([part]) => part.startsWith('compute read'));
  await until(() => counted().length === 1, 'the fill to count what it holds');
  // Macrotasks pass; the fill stays at its pause while an extraction someone waits for runs.
  for (let turn = 0; turn < 20; turn++) await new Promise(resolve => setTimeout(resolve, 1));
  assert.equal(done, false, 'the fill has not gone on');
  assert.ok(counted()[0][1] > 0);
  release();
  await foreground;
  assert.equal((await filling).rows, 180);
  assert.deepEqual(counted(), [], 'nothing is counted once it ended');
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
    await assert.rejects(call('readUns', ''), /named by its keys/);
  }
  const { call } = await openFixture(t, 'mudata.h5mu');
  assert.equal(await call('readUns', 'neighbors', { modality: 'rna' }), null, 'a modality\'s own uns');
  await assert.rejects(call('readUns', 'neighbors', { modality: 'absent' }), /no modality 'absent'/);
});

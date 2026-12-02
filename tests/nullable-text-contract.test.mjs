/**
 * Text in pandas' own string type (`nullable-string-array`, a group of
 * values and mask), as anndata writes every index, and any other text, with
 * pandas 3: an object that stores it is read, computed on and copied as its
 * twin whose text is plain.
 *
 * The twins are two files of one object (`scripts/generate-trajectory-fixtures.py`,
 * written by anndata 0.13 and pandas 3): `compute-trajectory-first-class.h5ad`
 * and `compute-trajectory-nullable-text.h5ad`. What mounted elements do of
 * such a store, in every form, is held by `mounted-elements-contract`; what a
 * page does of it, by `history-anndata-copy.spec`.
 *
 * - The reader worker answers each request that reads a name, a category, a
 *   color, the shape of a data frame, a stored root or stored names alike.
 * - A missing value of a column is missing; a missing name is refused, in
 *   the index of the cells and of the genes as the file opens, and where a
 *   modality's cell is named.
 * - A copy plan reads the columns, colors and records as it reads plain
 *   ones; a copy holds them as stored, read again by the app and by anndata.
 *
 * Without it a file anndata writes by default today opens and then fails at
 * the first result that names its cells or genes.
 */
// Its Python check (`helpers/anndata-copy-python.mjs`) runs Python in a child process.
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { STRUCTURES } from '../assets/js/app/compute/structures.js';
import { createAnnDataReaderHandler } from '../assets/js/data/anndata-reader-worker.js';
import { ZARR_FORMAT } from '../assets/js/data/anndata/elements.js';
import { describeAnnDataStore } from '../assets/js/data/anndata/probe.js';
import { createComputedStore } from '../assets/js/data/kept/computed-store.js';
import { SKIP, python } from './helpers/anndata-copy-python.mjs';
import { compareCopy, copyToMemory, openCopy, openSource } from './helpers/anndata-copy.mjs';
import { annData, array, dataFrame, dense, group, mapping, nullable, openReader, openStore, stringFrame, strings } from './helpers/anndata-store.mjs';
import { MUDATA_ZARR_FORMAT, muDataView } from '../assets/js/data/anndata/views/mudata.js';
import { AnnDataReader } from '../assets/js/data/anndata/reader.js';

const PLAIN = 'compute-trajectory-first-class.h5ad';
const NULLABLE = 'compute-trajectory-nullable-text.h5ad';
const fixture = name => ({ file: new File([readFileSync(new URL(`./browser/fixtures/${name}`, import.meta.url))], name, { lastModified: 1_700_000_000_000 }) });
const text = (values, mask = new Uint8Array(values.length)) => nullable('nullable-string-array', values, mask);

/** A fixture open in a reader worker: its requests by name. */
async function worker(t, name, cellSubset = null) {
  const handle = createAnnDataReaderHandler({ post: () => {} });
  let next = 1;
  const call = async (method, ...args) => {
    const { reply } = await handle({ id: next++, method, args });
    if (reply.error) throw new Error(reply.error.message);
    return reply.result;
  };
  t.after(() => call('close'));
  await call('open', { source: fixture(name), cellSubset });
  return call;
}

for (const [opening, cellSubset] of Object.entries({
  'every cell': null,
  'a share of each cell type': { mode: 'subsample', method: 'stratified', k: 120, seed: 7, field: 'cell_type', allocation: 'balanced' },
})) {
  test(`a file of nullable text answers as its twin of plain text does: ${opening}`, async t => {
    const plain = await worker(t, PLAIN, cellSubset);
    const other = await worker(t, NULLABLE, cellSubset);
    for (const request of [
      ['readObsNames', null],
      ['readObsNames', [5, 40]],
      ['findObsNames', ['cell_0', 'cell_17', 'no such cell']],
      // Over the names, which bind a session to its cells when no embedding does.
      ['readCellOrderDigest', null, null],
      ['readVarNames', 'X', null],
      ['getObsField', 'leiden'],
      ['storedRoot', { key: 'iroot' }],
      ['readUns', 'palantir_waypoints'],
      ['readObsmColumns', 'palantir_fate_probabilities', [0, 1]],
      ['readPaga', 'paga'],
      ['storedElementFits', { slot: 'uns', key: 'palantir_waypoints' }, STRUCTURES['uns.cells']],
      ['storedElementFits', { slot: 'varm', key: 'gene_trends_Alpha' }, STRUCTURES['varm.table']],
    ]) {
      assert.deepEqual(await other(...request), await plain(...request), request.map(part => JSON.stringify(part)).join(' '));
    }
    // The categories, with the colors the nullable file alone stores.
    const [cells, expected] = [await other('getObsField', 'cell_type'), await plain('getObsField', 'cell_type')];
    assert.deepEqual(cells, expected);
    assert.deepEqual((await other('getObsFieldInfo', 'cell_type')).colors, ['#1f77b4', '#ff7f0e', '#2ca02c']);
    // What the data mapping lists of each obsm entry, a data frame's shape among them.
    const probes = async call => (await call('probeMapping', { counts: false })).obsm;
    assert.deepEqual(await probes(other), await probes(plain));
    const { nObs } = await other('probeMapping', { counts: false });
    assert.deepEqual((await probes(other)).find(each => each.key === 'palantir_fate_probabilities').shape, [nObs, 2]);
    // Gene names of the genes' frame and of raw's, and from a column of text.
    assert.deepEqual((await other('readVarNames', 'raw', null)).index, (await plain('readVarNames', 'X', null)).index);
    assert.equal((await other('readVarNames', 'X', 'gene_name')).values[3], 'Gene 3');
    // A missing value of a column of text is missing.
    if (cellSubset === null) {
      const barcode = await other('getObsField', 'barcode');
      assert.equal(barcode.categories.length, 399);
      assert.ok(!barcode.categories.includes(''));
    }
  });
}

test('a copy of a file of nullable text holds it as stored, a plan reads its columns, colors and records, and anndata reads the copy', async t => {
  const { root } = await openSource(fixture(NULLABLE));
  t.after(() => root.close?.());
  await root.load();
  const { bytes } = await copyToMemory(root);
  const copy = await openCopy(bytes);
  t.after(() => copy.root.close?.());
  await copy.root.load();
  const compared = await compareCopy(root, copy.root);
  assert.ok(compared.arrays > 60, `${compared.arrays} arrays compared`);
  for (const at of ['obs/_index', 'var/_index', 'raw/var/_index', 'obs/barcode', 'obsm/palantir_fate_probabilities/_index', 'uns/palantir_waypoints']) {
    assert.equal(copy.root.get(at).attrs['encoding-type'], 'nullable-string-array', at);
  }

  const call = await worker(t, NULLABLE);
  const plan = await call('readCopyTarget', ['barcode', 'cell_type', 'leiden'], null, ['cell_type', 'leiden'], null, ['palantir_waypoints']);
  assert.equal(plan.nObs, 400);
  assert.equal(plan.columns.barcode.kind, 'strings');
  assert.deepEqual([plan.columns.barcode.values.filter(value => value === null).length, plan.columns.barcode.values.length], [1, 400]);
  assert.deepEqual([plan.columns.cell_type.kind, plan.columns.cell_type.categories], ['categorical', ['Stem', 'Alpha', 'Beta']]);
  assert.deepEqual(plan.colors.cell_type, ['#1f77b4', '#ff7f0e', '#2ca02c']);
  const plain = await worker(t, PLAIN);
  assert.deepEqual(plan.analyses, (await plain('readCopyTarget', [], null, [], null, ['palantir_waypoints'])).analyses);

  await t.test('anndata reads the copy', { skip: SKIP }, () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'nullable-text-'));
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    const file = path.join(folder, 'copy.zarr.zip');
    writeFileSync(file, bytes);
    const read = python(String.raw`
import json, sys
import anndata, zarr
given = json.load(sys.stdin)
adata = anndata.read_zarr(zarr.storage.ZipStore(given["file"], mode="r"))
source = anndata.read_h5ad(given["source"])
fates = adata.obsm["palantir_fate_probabilities"]
print(json.dumps({
  "names": bool((adata.obs_names == source.obs_names).all()) and bool((adata.var_names == source.var_names).all()) and bool((adata.raw.var_names == source.raw.var_names).all()),
  "frame": bool(fates.index.equals(adata.obs_names)), "trends": bool(adata.varm["gene_trends_Beta"].index.equals(adata.var_names)),
  "missing": int(adata.obs["barcode"].isna().sum()), "types": [str(v) for v in adata.obs["cell_type"].cat.categories],
  "waypoints": [str(v) for v in adata.uns["palantir_waypoints"]] == [str(v) for v in source.uns["palantir_waypoints"]],
}))
`, { file, source: fileURLToPath(new URL(`./browser/fixtures/${NULLABLE}`, import.meta.url)) });
    assert.deepEqual(read, { names: true, frame: true, trends: true, missing: 1, types: ['Stem', 'Alpha', 'Beta'], waypoints: true });
  });
});

test('a record a copy wrote is the same record once anndata has written its text as pandas\' own strings', async t => {
  // What a copy plan compares before it writes a record again (`unchanged`): a list of text, and a data frame's index.
  const uns = (list, index) => mapping({ list, table: dataFrame({ _index: index, score: array(Float64Array.of(1, 2)) }, { columnOrder: ['score'] }) });
  const read = async tree => {
    const { reader } = await openReader(tree, { name: 'records.zarr' });
    t.after(() => reader.close());
    const { readCopyTarget } = await import('../assets/js/data/anndata/write/copy-target.js');
    return (await readCopyTarget(reader.storedRoot(), [], {}, { analyses: ['list', 'table'] })).analyses;
  };
  const tree = (list, index) => annData({ X: dense(new Float32Array(2), [2, 1]), obs: stringFrame(['a', 'b']), var: stringFrame(['g']), uns: uns(list, index) });
  const plain = await read(tree(strings(['x', 'y']), strings(['r', 's'])));
  assert.deepEqual(plain.list, ['x', 'y']);
  assert.deepEqual(plain.table.$frame.index, ['r', 's']);
  assert.deepEqual(await read(tree(text(['x', 'y']), text(['r', 's']))), plain);
  // With a missing item it is no record a copy writes.
  assert.deepEqual(await read(tree(text(['x', ''], [0, 1]), text(['r', ''], [0, 1]))), { list: null, table: null });
});

test('a missing name is refused: of a cell or a gene as the file opens, of a modality\'s cell where it is named', async t => {
  const tree = (obs, genes) => annData({ X: dense(new Float32Array(4), [2, 2]), obs: dataFrame({ _index: obs }, { columnOrder: [] }), var: dataFrame({ _index: genes }, { columnOrder: [] }) });
  await assert.rejects(openReader(tree(text(['a', ''], [0, 1]), strings(['g', 'h']))), /Observation index cannot contain missing names/);
  await assert.rejects(openReader(tree(strings(['a', 'b']), text(['g', ''], [0, 1]))), /Variable index cannot contain missing names/);

  // A modality's own index is read where a result names its cells.
  const rna = annData({ X: dense(new Float32Array(3), [3, 1]), obs: dataFrame({ _index: text(['a', '', 'c'], [0, 1, 0]) }, { columnOrder: [] }), var: stringFrame(['g']) });
  const { root: store } = await openStore(group({
    obs: dataFrame({ _index: text(['a', 'b', 'c']) }, { columnOrder: [] }), obsm: mapping({}), uns: mapping({}),
    mod: group({ rna }, { 'mod-order': ['rna'] }), obsmap: group({ rna: array(Uint32Array.of(1, 2, 3), { dtype: '<u4' }) }, {}),
  }, { 'encoding-type': 'MuData', 'encoding-version': '0.1.0', axis: 0 }), { name: 'mu.zarr' });
  const reader = new AnnDataReader();
  await reader.open(await muDataView(store, { name: 'mu.zarr' }), { format: MUDATA_ZARR_FORMAT, name: 'mu.zarr' });
  t.after(() => reader.close());
  const computed = createComputedStore({ identity: null, opening: 'nullable-text' });
  t.after(() => computed.close());
  reader.computed = computed;
  const claim = await computed.claim('0'.repeat(64));
  const kept = [];
  for (const [key, cells] of [['named', [2, 0]], ['unnamed', [1, 2]]]) kept.push(await computed.put(claim.write, { slot: 'uns', key, modality: 'rna', role: 'final', cells: Uint32Array.from(cells) }));
  await computed.finish(claim.write, { recipe: { method: 'm', params: {}, inputs: [], scope: { cells: null, n: 3 }, seed: 0, keys: {} }, method: 'm' });
  await reader.mount([{ id: '0'.repeat(64), scope: { digest: null, cells: null }, elements: kept.map(({ slot, key, modality, form, about }) => ({ slot, key, modality, form, about })) }]);
  const names = key => reader.storedRoot().get(`mod/rna/uns/${key}`).read();
  assert.deepEqual(Array.from(await names('named')), ['c', 'a']);
  await assert.rejects(names('unnamed'), /uns\['unnamed'\] names a cell that has no name in modality 'rna'/);
});

test('a store without X is described and subsampled by its nullable index', async t => {
  const tree = annData({
    obs: dataFrame({ _index: text(['a', 'b', 'c', 'd']) }, { columnOrder: [] }),
    var: dataFrame({ _index: text(['g']) }, { columnOrder: [] }),
    obsm: mapping({ X_umap: dense(new Float32Array(8), [4, 2]) }),
  });
  const { root } = await openStore(tree, { name: 'no-x.zarr' });
  const described = await describeAnnDataStore(root, { format: ZARR_FORMAT });
  assert.deepEqual([described.nObs, described.nVars], [4, 1]);
  const reader = new AnnDataReader();
  await reader.open((await openStore(tree, { name: 'no-x.zarr' })).root, { format: ZARR_FORMAT, name: 'no-x.zarr', cellSubset: { mode: 'subsample', method: 'uniform', k: 2, seed: 1 } });
  t.after(() => reader.close());
  assert.equal(reader.nObs, 2);
});

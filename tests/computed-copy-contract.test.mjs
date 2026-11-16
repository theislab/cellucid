/**
 * "Save AnnData with this state…" with computed results
 * (`app/history/anndata-copy-save.js`, `exports/anndata-copy.js`,
 * `data/anndata/write/copy.js` over the reader's mounted elements).
 *
 * The golden dataset is opened by a reader with the golden history's
 * computed results kept in its computed store and mounted, as the page has
 * them at the tip of the branch of computations: three made, one that this
 * browser does not hold. The action plans and writes the copy; then the
 * copy is opened again by the app, and by anndata.
 *
 * - Every structure a method writes is in the copy as the shared expected
 *   values say (`history-golden.expected.json` `computed.elements`, what
 *   cellucid-python and cellucid-r write too): the clustering a categorical
 *   with no category outside the cells it was computed on, the embedding
 *   float32 rows with NaN there, each graph a CSR matrix with no edge
 *   there, each `uns` record as scanpy keeps it.
 * - A computed column relabeled in the session is relabeled in the copy.
 * - The result whose values are not here is left out, said in its rows with
 *   how to get them, and nothing is computed for the copy.
 * - `uns['cellucid']['computed']` records each result written; opened again,
 *   the copy's arrays are the file's own, and a copy of it with the same
 *   state writes nothing of them again (`unchanged`).
 * - anndata reads the copy: the same values, in pandas', numpy's and
 *   scipy's own types (skipped, saying why, on a machine without it).
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { HISTORY_GOLDEN_EXPECTED_PATH, goldenSession } from '../scripts/generate-history-golden.mjs';
import { createActionCatalog } from '../assets/js/app/actions/catalog.js';
import { ACTION_DEFINITIONS } from '../assets/js/app/actions/definitions/index.js';
import { createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { mountRequestsOf } from '../assets/js/app/compute/computed-value.js';
import { STRUCTURES } from '../assets/js/app/compute/structures.js';
import { provideAnnDataCopyAction } from '../assets/js/app/history/anndata-copy-save.js';
import { computedApplied } from '../assets/js/app/history/exports/anndata-copy.js';
import { valuesAtStep } from '../assets/js/app/session/history-file.js';
import { requireCellucidFileMetadata } from '../assets/js/data/anndata-cellucid-metadata.js';
import { readUnsCellucid, readUnsCellucidRecords } from '../assets/js/data/anndata/uns.js';
import { readCopyTarget } from '../assets/js/data/anndata/write/copy-target.js';
import { writeAnnDataCopy } from '../assets/js/data/anndata/write/copy.js';
import { specOfRead } from '../assets/js/data/kept/computed-format.js';
import { createComputedStore } from '../assets/js/data/kept/computed-store.js';
import { COMPUTED_NOT_MADE } from '../assets/js/data/kept/not-made.js';
import { AnnDataReader } from '../assets/js/data/anndata/reader.js';
import { ZARR_FORMAT } from '../assets/js/data/anndata/elements.js';
import { memorySink, openCopy } from './helpers/anndata-copy.mjs';
import { SKIP, python } from './helpers/anndata-copy-python.mjs';
import { annData, categorical, dataFrame, dense, mapping, openReader, stringFrame, strings } from './helpers/anndata-store.mjs';

const expected = JSON.parse(readFileSync(HISTORY_GOLDEN_EXPECTED_PATH, 'utf8'));
const { dataset } = expected;

/** The golden dataset as a store: its obs columns, its embedding, a matrix of its genes. */
function goldenTree() {
  const obs = Object.fromEntries(Object.entries(dataset.obs).map(([name, { categories, codes }]) => [name, categorical(Int8Array.from(codes), [...categories])]));
  return annData({
    X: dense(Float32Array.from({ length: dataset.n_obs * dataset.var_names.length }, (_, i) => (i % 7 === 0 ? i % 5 : 0)), [dataset.n_obs, dataset.var_names.length]),
    obs: dataFrame({ _index: strings(dataset.obs_names), ...obs }, { columnOrder: Object.keys(obs) }),
    var: stringFrame([...dataset.var_names]),
    obsm: mapping({ X_umap: dense(Float32Array.from(dataset.obsm.X_umap.flat()), [dataset.n_obs, 2]) }),
    obsp: mapping({}),
    uns: mapping({}),
  });
}

/**
 * The page at the tip of the golden's computations: the dataset open in a
 * reader whose computed store keeps the results the golden file carries,
 * all four mounted (the one it does not carry stands in), and the action
 * provided over them. `tree`: the dataset opened (the golden's, or a copy).
 */
async function page(t, open = () => openReader(goldenTree(), { name: 'golden.zarr' })) {
  const session = await goldenSession();
  const source = session.trackers.find(tracker => tracker.id === session.activeTracker);
  // The same history, shown at the tip of its branch of computations.
  const tip = source.branches.find(branch => branch.name === 'Computed');
  const tracker = { ...source, headId: tip.tip, activeBranch: tip.id };
  const trackers = session.trackers.map(each => (each === source ? tracker : each));
  const value = session.values.get(valuesAtStep(tracker.steps, tracker.headId).computed);

  const { reader } = await open();
  t.after(() => reader.close());
  const store = createComputedStore({ identity: null, opening: 'computed-copy' });
  t.after(() => store.close());
  reader.computed = store;
  const here = new Set();
  for (const carried of session.computed.results.filter(result => result.carry)) {
    const result = value.results.find(each => each.id === carried.id);
    const claim = await store.claim(result.id);
    for (const element of carried.elements) await store.put(claim.write, specOfRead(element, await session.computed.read(result.id, element)));
    await store.finish(claim.write, { recipe: result.recipe, method: result.method, summary: result.summary });
    here.add(result.id);
  }
  const cells = Uint32Array.from(expected.computed.scope.cells);
  return { session, trackers, tracker, value, reader, here, cells };
}

/** Mount what the state names and run the action; the copy's bytes and what the action answered. */
async function save(t, at, { mounted = at.value } = {}) {
  const { session, trackers, tracker, reader, here, cells } = at;
  await reader.mount(mountRequestsOf(mounted).map(request => ({ ...request, scope: { ...request.scope, cells } })));
  const calls = [];
  const adapter = {
    readCopyTarget: (names, { varModality = null, colors = [], without = null } = {}) => {
      calls.push(['readCopyTarget', names, without]);
      return readCopyTarget(reader.storedRoot({ without }), names, {}, { varModality, colors });
    },
    async writeAnnDataCopy(changes, { sink, without = null }) {
      calls.push(['writeAnnDataCopy', without]);
      const memory = memorySink();
      const result = await writeAnnDataCopy(reader.storedRoot({ without }), memory, { changes, dataset: { id: dataset.id, name: dataset.name } });
      await sink.write(new Blob([memory.bytes()]));
      return result;
    },
  };
  const history = {
    active: { id: tracker.id },
    snapshot: () => ({ trackers, activeTracker: tracker.id }),
    pool: { get: hash => session.values.get(hash), hold: () => () => {}, load: async () => () => {} },
    trackerRecord: id => trackers.find(each => each.id === id),
  };
  const dispatcher = createActionDispatcher({ catalog: createActionCatalog(ACTION_DEFINITIONS) });
  const parts = [];
  let downloaded = null;
  const stop = provideAnnDataCopyAction({
    dispatcher,
    histories: { current: () => history },
    serializer: { writeShare: async () => ({ blob: new Blob(['a state file']) }) },
    state: { cellIdentity: null, varData: { fields: dataset.var_names.map((key, i) => ({ key, path: `var/X/${i}` })) } },
    adapter: () => adapter,
    datasetFacts: () => ({ name: dataset.name }),
    createSpool: async () => ({ write: async part => { parts.push(part); }, finish: async () => new Blob(parts), discard: async () => {} }),
    download: blob => { downloaded = blob; },
    notifications: { warning: () => {}, success: () => {}, error: () => {}, progress: () => 'n', updateProgress: () => {}, complete: () => {}, fail: () => {}, dismiss: () => {}, reveal: () => {} },
    version: () => '0.9.7',
    // Whether a mounted result's values are in this browser, as the reader found it.
    computed: { statusOf: id => ({ made: here.has(id) }) },
  });
  t.after(stop);
  const { outcome } = await dispatcher.dispatch('history.anndata.save', {}, { origin: 'host', host: 'python' });
  return { outcome, calls, bytes: new Uint8Array(await downloaded.arrayBuffer()) };
}

const close = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));

test('the copy holds every structure a method writes, on the dataset\'s rows, as the shared expected values say; what is not here is left out and said', async t => {
  const at = await page(t);
  const { outcome, calls, bytes } = await save(t, at);
  const elements = expected.computed.elements;
  // The rows are the shared plan's: what the packages plan for a session that carries the same values.
  const plan = expected.apply.sequence.find(entry => entry.name === 'computed').rows.filter(row => row.kind === 'computed');
  assert.deepEqual(outcome.rows.filter(row => row.kind === 'computed'), plan.map(({ kind, name, status, cells, note }) => ({ kind, name, status, cells, note })));
  const left = plan.filter(row => row.status === 'not-applied');
  assert.deepEqual(left.map(row => row.name), ['obs/leiden_r0.5', 'uns/leiden_r0.5']);
  for (const row of left) assert.ok(outcome.left_out.includes(`${row.name}: ${row.note}`), row.name);
  // The result that is not here was never read: every read left its elements out.
  const notHere = [{ slot: 'obs', key: 'leiden_r0.5', modality: null }, { slot: 'uns', key: 'leiden_r0.5', modality: null }];
  for (const [, , without] of calls.filter(([kind]) => kind === 'readCopyTarget')) for (const ref of notHere) assert.ok(without.some(other => other.slot === ref.slot && other.key === ref.key));
  assert.deepEqual(calls.find(([kind]) => kind === 'writeAnnDataCopy')[1], notHere);

  const copy = await openCopy(bytes);
  t.after(() => copy.root.close?.());
  await copy.root.load();
  const { root } = copy;
  // Every structure of the registry is in the copy (a structure a later method adds must join the golden).
  const written = new Set(Object.values(elements).map(element => element.structure));
  assert.deepEqual([...written].sort(), Object.keys(STRUCTURES).sort());
  // The clustering: a categorical after the file's columns, relabeled as the session says, no category outside its cells.
  assert.deepEqual(root.get('obs').attrs['column-order'], ['cell_type', 'leiden', 'leiden_2', 'score', 'cell_type (merged)', 'cellucid_highlight__QC__Doublets']);
  const clustering = root.get('obs/leiden_2');
  assert.equal(clustering.attrs['encoding-type'], 'categorical');
  const categories = Array.from(await clustering.get('categories').read());
  assert.deepEqual(categories, ['T-like', ...elements['obs/leiden_2'].categories.slice(1)]);
  assert.deepEqual(Array.from(await clustering.get('codes').read()), elements['obs/leiden_2'].codes);
  assert.ok(!root.get('obs').has('leiden_r0.5'));
  // The embedding: float32 rows, NaN outside its cells.
  const embedding = root.get('obsm/X_umap_2');
  assert.deepEqual(embedding.shape.map(Number), elements['obsm/X_umap_2'].shape);
  const values = await embedding.read();
  assert.ok(values instanceof Float32Array);
  elements['obsm/X_umap_2'].rows.forEach((row, cell) => {
    if (row === null) assert.ok(Number.isNaN(values[2 * cell]) && Number.isNaN(values[2 * cell + 1]), `cell ${cell} is outside`);
    else assert.deepEqual([values[2 * cell], values[2 * cell + 1]], row, `cell ${cell}`);
  });
  // Each graph: CSR over every cell, float32 weights, no edge of a cell outside.
  for (const key of ['connectivities', 'distances']) {
    const graph = root.get(`obsp/${key}`);
    const want = elements[`obsp/${key}`];
    assert.equal(graph.attrs['encoding-type'], 'csr_matrix');
    assert.deepEqual(graph.attrs.shape.map(Number), want.shape);
    const [indptr, indices, data] = await Promise.all(['indptr', 'indices', 'data'].map(name => graph.get(name).read()));
    assert.ok(data instanceof Float32Array);
    assert.deepEqual(Array.from(indptr, Number), want.indptr);
    assert.equal(indices.length, want.nnz);
    assert.equal(indices.reduce((sum, column) => sum + Number(column), 0), want.index_sum);
    assert.ok(close(data.reduce((sum, weight) => sum + weight, 0), want.data_sum));
    for (const [cell, row] of Object.entries(want.rows)) {
      const [from, to] = [Number(indptr[cell]), Number(indptr[Number(cell) + 1])];
      // A row is its entries, whatever order a placement left them in.
      const entries = Array.from({ length: to - from }, (_, i) => [Number(indices[from + i]), data[from + i]]).sort((a, b) => a[0] - b[0]);
      const wanted = row.indices.map((column, i) => [column, row.data[i]]).sort((a, b) => a[0] - b[0]);
      assert.deepEqual(entries, wanted, `${key} row ${cell}`);
    }
  }
  // Each record is there (anndata reads them below), and none of the result that was left out.
  for (const key of ['neighbors', 'leiden_2', 'umap_2']) assert.ok(root.get('uns').has(key), key);
  assert.ok(!root.get('uns').has('leiden_r0.5'));
  // What the copy says of itself: the results written, each with its recipe, in a record the app opens.
  const cellucid = { ...await readUnsCellucid(root.get('uns/cellucid'), {}), ...await readUnsCellucidRecords(root.get('uns/cellucid'), {}) };
  assert.deepEqual(computedApplied(cellucid), expected.computed.record);
  requireCellucidFileMetadata(await readUnsCellucid(root.get('uns/cellucid'), {}), 'anndata');

  // Opened again, the copy is a dataset whose arrays are its own: the same state mounts nothing of what it
  // holds, and a copy of it writes none of them again.
  const reopened = new AnnDataReader();
  await reopened.open(root, { format: ZARR_FORMAT, name: 'copy.zarr.zip', decodedChunkBytes: 64 * 1024 * 1024 });
  const again = await page(t, async () => ({ reader: reopened }));
  const held = new Set(expected.computed.record.map(entry => entry.id));
  const second = await save(t, again, { mounted: { ...again.value, results: again.value.results.filter(result => !held.has(result.id)) } });
  const rows = Object.fromEntries(second.outcome.rows.filter(row => row.kind === 'computed').map(row => [row.name, row.status]));
  assert.deepEqual(rows, Object.fromEntries(plan.map(row => [row.name, row.status === 'write' ? 'unchanged' : row.status])));
  const twice = await openCopy(second.bytes);
  t.after(() => twice.root.close?.());
  await twice.root.load();
  assert.deepEqual(Array.from(await twice.root.get('obs/leiden_2/codes').read()), elements['obs/leiden_2'].codes);
  const kept = { ...await readUnsCellucidRecords(twice.root.get('uns/cellucid'), {}) };
  assert.deepEqual(computedApplied(kept), expected.computed.record);
});

test('a read of a mounted result that is not here is refused, so a copy that left it in would not begin', async t => {
  const at = await page(t);
  await at.reader.mount(mountRequestsOf(at.value).map(request => ({ ...request, scope: { ...request.scope, cells: at.cells } })));
  assert.throws(() => at.reader.storedRoot(), error => error.code === COMPUTED_NOT_MADE);
});

test('anndata reads the copy: each computed element in pandas\', numpy\'s and scipy\'s own types, with the expected values', { skip: SKIP }, async t => {
  const at = await page(t);
  const { bytes } = await save(t, at);
  const folder = mkdtempSync(path.join(tmpdir(), 'cellucid-computed-copy-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'golden with this state.zarr.zip');
  writeFileSync(file, bytes);
  const read = python(String.raw`
import json, sys, math
import numpy as np, pandas as pd, scipy.sparse as sp
import anndata, zarr
given = json.load(sys.stdin)
adata = anndata.read_zarr(zarr.storage.ZipStore(given["file"], mode="r"))
def number(value):
    return None if isinstance(value, float) and math.isnan(value) else float(value)
out = {"obs": {}, "obsm": {}, "obsp": {}, "uns": {}}
for key in given["obs"]:
    column = adata.obs[key]
    out["obs"][key] = {"categorical": isinstance(column.dtype, pd.CategoricalDtype), "categories": [str(c) for c in column.cat.categories],
                       "codes": [int(c) for c in column.cat.codes], "ordered": bool(column.cat.ordered)}
for key in given["obsm"]:
    array = np.asarray(adata.obsm[key])
    out["obsm"][key] = {"dtype": str(array.dtype), "shape": list(array.shape),
                        "rows": [None if np.isnan(row).all() else [float(v) for v in row] for row in array]}
for key in given["obsp"]:
    matrix = adata.obsp[key]
    csr = matrix.tocsr() if hasattr(matrix, "tocsr") else sp.csr_matrix(matrix)
    csr.sort_indices()
    out["obsp"][key] = {"sparse": sp.issparse(matrix), "format": matrix.format, "dtype": str(csr.data.dtype), "shape": list(csr.shape), "nnz": int(csr.nnz),
                        "indptr": [int(v) for v in csr.indptr], "index_sum": int(csr.indices.astype(np.int64).sum()), "data_sum": float(csr.data.astype(np.float64).sum()),
                        "rows": {cell: {"indices": [int(v) for v in csr.indices[csr.indptr[int(cell)]:csr.indptr[int(cell) + 1]]],
                                        "data": [float(v) for v in csr.data[csr.indptr[int(cell)]:csr.indptr[int(cell) + 1]]]} for cell in given["rows"]}}
def plain(value):
    if isinstance(value, dict): return {str(k): plain(v) for k, v in value.items()}
    if isinstance(value, np.generic): return value.item()
    if isinstance(value, np.ndarray): return [plain(v) for v in value.tolist()]
    return value
for key in given["uns"]:
    out["uns"][key] = plain(adata.uns[key])
out["computed"] = json.loads(adata.uns["cellucid"]["computed"])
out["columns"] = list(adata.obs.columns)
print(json.dumps(out))
`, { file, obs: ['leiden_2'], obsm: ['X_umap_2'], obsp: ['connectivities', 'distances'], uns: ['neighbors', 'leiden_2', 'umap_2'], rows: Object.keys(expected.computed.elements['obsp/connectivities'].rows) });
  const elements = expected.computed.elements;
  assert.deepEqual(read.obs.leiden_2, {
    categorical: true, ordered: false, categories: ['T-like', ...elements['obs/leiden_2'].categories.slice(1)], codes: elements['obs/leiden_2'].codes,
  });
  assert.equal(read.obsm.X_umap_2.dtype, 'float32');
  assert.deepEqual(read.obsm.X_umap_2.shape, elements['obsm/X_umap_2'].shape);
  assert.deepEqual(read.obsm.X_umap_2.rows, elements['obsm/X_umap_2'].rows);
  for (const key of ['connectivities', 'distances']) {
    const want = elements[`obsp/${key}`];
    const got = read.obsp[key];
    assert.deepEqual([got.sparse, got.format, got.dtype, got.shape, got.nnz], [true, 'csr', 'float32', want.shape, want.nnz], key);
    assert.deepEqual(got.indptr, want.indptr, key);
    assert.equal(got.index_sum, want.index_sum, key);
    assert.ok(close(got.data_sum, want.data_sum), key);
    for (const [cell, row] of Object.entries(want.rows)) {
      const sorted = row.indices.map((column, i) => [column, row.data[i]]).sort((a, b) => a[0] - b[0]);
      assert.deepEqual(got.rows[cell], { indices: sorted.map(([column]) => column), data: sorted.map(([, weight]) => weight) }, `${key} row ${cell}`);
    }
  }
  for (const key of ['neighbors', 'leiden_2', 'umap_2']) assert.deepEqual(read.uns[key], elements[`uns/${key}`].value, key);
  assert.deepEqual(read.computed, expected.computed.record);
  assert.ok(read.columns.includes('leiden_2') && !read.columns.includes('leiden_r0.5'));
});

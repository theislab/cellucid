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
 * - anndata reads each copy: the same values, in pandas', numpy's and
 *   scipy's own types (skipped, saying why, on a machine without it).
 * - A Marker genes result of the state is written as scanpy keeps it
 *   (`uns['rank_genes_groups']`), an Enrichment one as its table
 *   (`uns['enrichment']`), each recorded in
 *   `uns['cellucid']['analyses']`; a copy of the copy reads the record back
 *   through the reader and writes it again unchanged.
 */
// Its Python checks (`helpers/anndata-copy-python.mjs`) run Python in a child process.
import './helpers/process-of-its-own.mjs';
import './helpers/anndata-reader-in-process.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { COMPUTED_CELL_REFS_PATH, COMPUTED_TABLE_PATH, HISTORY_GOLDEN_EXPECTED_PATH, HISTORY_GOLDEN_MUDATA_EXPECTED_PATH, goldenSession } from '../scripts/generate-history-golden.mjs';
import { createActionCatalog } from '../assets/js/app/actions/catalog.js';
import { ACTION_DEFINITIONS } from '../assets/js/app/actions/definitions/index.js';
import { createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { mountRequestsOf } from '../assets/js/app/compute/computed-value.js';
import { METHODS } from '../assets/js/app/compute/methods/index.js';
import { STRUCTURES } from '../assets/js/app/compute/structures.js';
import { provideAnnDataCopyAction } from '../assets/js/app/history/anndata-copy-save.js';
import { COPY_NOTES, computedApplied } from '../assets/js/app/history/exports/anndata-copy.js';
import { COMPUTE_AGAIN } from '../assets/js/data/anndata/paga-record.js';
import { valuesAtStep } from '../assets/js/app/session/history-file.js';
import { requireCellucidFileMetadata } from '../assets/js/data/anndata-cellucid-metadata.js';
import { readUnsCellucid, readUnsCellucidRecords } from '../assets/js/data/anndata/uns.js';
import { readCopyTarget } from '../assets/js/data/anndata/write/copy-target.js';
import { writeAnnDataCopy } from '../assets/js/data/anndata/write/copy.js';
import { renamedGrouping } from '../assets/js/data/anndata/grouping-names.js';
import { specOfRead } from '../assets/js/data/kept/computed-format.js';
import { createComputedStore } from '../assets/js/data/kept/computed-store.js';
import { COMPUTED_NOT_MADE } from '../assets/js/data/kept/not-made.js';
import { AnnDataReader } from '../assets/js/data/anndata/reader.js';
import { AnnDataFileSource } from '../assets/js/data/anndata-file-source.js';
import { ZARR_FORMAT } from '../assets/js/data/anndata/elements.js';
import { isGroup } from '../assets/js/formats/store.js';
import { ActionRefused } from '../assets/js/app/actions/dispatcher.js';
import { createResolver } from '../assets/js/app/compute/resolve.js';
import { copyToMemory, memorySink, openCopy } from './helpers/anndata-copy.mjs';
import { DATASET_KEY, LATENT, openFieldsPage, savedAnnData } from './helpers/compute-page.mjs';
import { ELEMENT_VALUES, FATE_COLUMNS, GENES, TREND_COLUMNS, describeTwins } from './helpers/mounted-twins.mjs';
import { goldenCodeOf } from './helpers/golden-code.mjs';
import { analysesValue, markersEnvelope } from './helpers/markers-envelope.mjs';
import { goldenCopiesOf, goldenCopyValues } from './helpers/golden-copies.mjs';
import { analysesApplied } from '../assets/js/app/history/exports/anndata-copy.js';
import { PYTHON_ROOT, SKIP, python } from './helpers/anndata-copy-python.mjs';
import { PASS_GENES, plantedCounts } from './helpers/compute-counts.mjs';
import { annData, categorical, dataFrame, dense, mapping, openReader, sparse, stringFrame, strings } from './helpers/anndata-store.mjs';

const expected = JSON.parse(readFileSync(HISTORY_GOLDEN_EXPECTED_PATH, 'utf8'));
const { dataset } = expected;

/** The golden dataset as a store: its obs columns, its embedding, its counts, its genes and their ids. */
function goldenTree() {
  const obs = Object.fromEntries(Object.entries(dataset.obs).map(([name, { categories, codes }]) => [name, categorical(Int8Array.from(codes), [...categories])]));
  const { X } = dataset;
  return annData({
    X: sparse({ format: X.format, shape: X.shape, indptr: Int32Array.from(X.indptr), indices: Int32Array.from(X.indices), data: Int32Array.from(X.data), dataDtype: '<i4' }),
    obs: dataFrame({ _index: strings(dataset.obs_names), ...obs }, { columnOrder: Object.keys(obs) }),
    var: stringFrame([...dataset.var_names], Object.fromEntries(Object.entries(dataset.var).map(([name, values]) => [name, strings(values)]))),
    obsm: mapping({ X_umap: dense(Float32Array.from(dataset.obsm.X_umap.flat()), [dataset.n_obs, 2]) }),
    obsp: mapping({}),
    uns: mapping({}),
  });
}

/**
 * The page at the tip of one of the golden's branches of computations
 * (`branch`: "Computed", or "Prepare", which prepares the counts): the
 * dataset open in a reader whose computed store keeps the results of the
 * tip the golden file carries, every one mounted (one it does not carry
 * stands in), and the action provided over them. `open`: the dataset
 * opened (the golden's, or a copy).
 */
async function page(t, open = () => openReader(goldenTree(), { name: 'golden.zarr' }), branch = 'Computed') {
  const session = await goldenSession();
  const source = session.histories.find(history => history.id === session.activeHistory);
  // The same history, shown at the tip of the branch.
  const tip = source.branches.find(each => each.name === branch);
  const history = { ...source, headId: tip.tip, activeBranch: tip.id };
  const histories = session.histories.map(each => (each === source ? history : each));
  const value = session.values.get(valuesAtStep(history.steps, history.headId).computed);

  const { reader } = await open();
  t.after(() => reader.close());
  const store = createComputedStore({ identity: null, opening: 'computed-copy' });
  t.after(() => store.close());
  reader.computed = store;
  /** The code behind the values here of each result the file carries, by its id. */
  const here = new Map();
  for (const carried of session.computed.results.filter(result => result.carry && value.results.some(each => each.id === result.id))) {
    const result = value.results.find(each => each.id === carried.id);
    const claim = await store.claim(result.id, result.code);
    for (const element of carried.elements) await store.put(claim.write, specOfRead(element, await session.computed.read(result.id, element, result.code)));
    await store.finish(claim.write, { recipe: result.recipe, method: result.method, summary: result.summary });
    here.set(result.id, result.code);
  }
  const cells = Uint32Array.from(expected.computed.scope.cells);
  return { session, histories, history, value, reader, here, cells };
}

/**
 * Mount what the state names and run the action; the copy's bytes and what the action answered.
 * `analysis`: the state's analyses in place of the golden's.
 */
async function save(t, at, { mounted = at.value, analysis = null } = {}) {
  const { session, histories, history: tree, reader, here, cells } = at;
  // Each result on its own scope's cells: the golden's computations' cells, or every cell (a scope of no digest).
  await reader.mount(mountRequestsOf(mounted).map(request => ({ ...request, scope: { ...request.scope, cells: request.scope.digest === null ? null : cells } })));
  const calls = [];
  const adapter = {
    readCopyTarget: (names, { varModality = null, colors = [], analyses = [], without = null } = {}) => {
      calls.push(['readCopyTarget', names, without]);
      return readCopyTarget(reader.storedRoot({ without }), names, {}, { varModality, colors, analyses });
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
    active: { id: tree.id },
    snapshot: () => ({ histories, activeHistory: tree.id }),
    pool: {
      get: hash => (analysis !== null && hash === valuesAtStep(tree.steps, tree.headId).analysis ? analysis : session.values.get(hash)),
      hold: () => () => {}, load: async () => () => {},
    },
    historyRecord: id => histories.find(each => each.id === id),
  };
  const dispatcher = createActionDispatcher({ catalog: createActionCatalog(ACTION_DEFINITIONS) });
  const parts = [];
  let downloaded = null;
  const stop = provideAnnDataCopyAction({
    dispatcher,
    histories: { current: () => history },
    serializer: { writeShare: async () => ({ blob: new Blob(['a state file']) }) },
    state: {
      cellIdentity: { kept: null, nOriginal: dataset.n_obs, originalAt: cell => cell }, obsData: { fields: [] },
      varData: { fields: dataset.var_names.map((key, i) => ({ key, path: `var/X/${i}` })) },
    },
    adapter: () => adapter,
    datasetFacts: () => ({ name: dataset.name }),
    createSpool: async () => ({ write: async part => { parts.push(part); }, finish: async () => new Blob(parts), discard: async () => {} }),
    notifications: { warning: () => {}, success: () => {}, error: () => {}, progress: () => 'n', updateProgress: () => {}, complete: () => {}, fail: () => {}, dismiss: () => {}, reveal: () => {} },
    version: () => '0.9.7',
    // Whether a mounted result's values are in this browser, as the reader found it.
    computed: { statusOf: id => ({ made: here.has(id), code: here.get(id) ?? null }) },
  });
  t.after(stop);
  const { outcome } = await dispatcher.dispatch('history.anndata.save', {}, {
    origin: 'host', host: 'python', saveFile: blob => { downloaded = blob; },
  });
  return { outcome, calls, bytes: new Uint8Array(await downloaded.arrayBuffer()) };
}

/** The slots whose rows are the cells: a row of a frame there is a cell, all NaN outside the cells computed on. */
const ELEMENT_SLOTS_ON_CELLS = new Set(['obsm']);

const close = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));

/** `uns['cellucid']['computed']` of a copy of a tip: the shared record's results that the tip's value holds. */
const recordOf = value => expected.computed.record.filter(entry => value.results.some(result => result.id === entry.id));

/** A list of numbers as the shared expected values hold one: NaN as null, an infinity as its name. */
const listed = values => Array.from(values, value => (Number.isNaN(value) ? null : value === Infinity || value === -Infinity ? String(value) : value));
const DTYPES = { Float32Array: 'float32', Float64Array: 'float64', Int32Array: 'int32', Int8Array: 'int8', Uint8Array: 'bool' };
/** A typed array's dtype as a store names it. */
const DTYPE_NAMES = { Float32Array: 'float32', Float64Array: 'float64', Int32Array: 'int32', Int16Array: 'int16', Int8Array: 'int8', Uint32Array: 'uint32', Uint16Array: 'uint16', Uint8Array: 'uint8' };

/** A table of rows of its own as the shared expected values say it, its groups by the names the history gave them since it was made. */
function withNamesNow(want) {
  if (want.table === undefined) return want;
  const renames = expected.apply.sequence.flatMap(entry => entry.rows ?? []).filter(row => row.kind === 'categories-renamed' && row.column === want.groups);
  const nameOf = new Map(renames.map(row => [row.from[0], row.name]));
  return { ...want, table: want.table.map(column => (want.labels.includes(column.name) ? { ...column, values: column.values.map(value => nameOf.get(value) ?? value) } : column)) };
}

/**
 * An element of a copy as the shared expected values say one
 * (`history-golden.expected.json` `computed.elements`, written by the
 * generator from the store): a column's dtype and values, a nullable
 * column's values (a masked one null), an array's shape and rows, a
 * record with each array in place as its dtype, shape and values.
 */
async function copiedElement(root, name, want) {
  const [slot, key] = name.split('/');
  const node = root.get(`${slot}/${key}`);
  const kind = node.attrs['encoding-type'];
  if (want.categories !== undefined) {
    // A categorical: its categories as text, each cell's code (-1: no category).
    assert.equal(kind, 'categorical', name);
    const [categories, codes] = await Promise.all([node.get('categories').read(), node.get('codes').read()]);
    return { structure: want.structure, categories: Array.from(categories, String), codes: Array.from(codes, Number) };
  }
  if (want.encoding !== undefined) {
    const [values, mask] = await Promise.all([node.get('values').read(), node.get('mask').read()]);
    const boolean = kind === 'nullable-boolean';
    return { structure: want.structure, encoding: kind, values: Array.from(values, (value, at) => (mask[at] ? null : boolean ? value === 1 || value === true : Number(value))) };
  }
  if (want.dtype !== undefined) {
    const values = await node.read();
    const boolean = want.dtype === 'bool';
    return { structure: want.structure, dtype: DTYPES[values.constructor.name] === 'bool' || values.constructor === Array ? 'bool' : DTYPES[values.constructor.name], values: boolean ? Array.from(values, Boolean) : listed(values) };
  }
  if (want.columns !== undefined) {
    // A data frame: its columns by name, each a row's value, a row of the cells outside all NaN.
    const columns = Array.from(node.attrs['column-order'], String);
    const read = await Promise.all(columns.map(column => node.get(column).read()));
    const rows = read[0].length;
    return {
      structure: want.structure, shape: [rows, columns.length], columns,
      rows: Array.from({ length: rows }, (_, row) => {
        const of = listed(read.map(values => values[row]));
        return ELEMENT_SLOTS_ON_CELLS.has(slot) && of.every(value => value === null) ? null : of;
      }),
    };
  }
  if (want.table !== undefined) {
    // A table of rows of its own: its columns in their order, each with its dtype.
    const columns = Array.from(node.attrs['column-order'], String);
    return {
      structure: want.structure, groups: want.groups, labels: want.labels,
      table: await Promise.all(columns.map(async column => {
        const values = await node.get(column).read();
        return { name: column, dtype: ArrayBuffer.isView(values) ? DTYPES[values.constructor.name] : 'text', values: listed(values) };
      })),
    };
  }
  if (want.of !== undefined) {
    // A matrix of the cells by the genes, in the layout of the one it is made from: how many entries, their sum, and those of some cells.
    assert.ok(['csr_matrix', 'csc_matrix'].includes(kind), name);
    const [indptr, indices, data] = await Promise.all(['indptr', 'indices', 'data'].map(part => node.get(part).read()));
    assert.ok(data instanceof Float32Array, name);
    const rows = Object.fromEntries(Object.keys(want.rows).map(cell => [cell, []]));
    for (let line = 0; line + 1 < indptr.length; line++) {
      for (let at = Number(indptr[line]); at < Number(indptr[line + 1]); at++) {
        const [cell, gene] = kind === 'csr_matrix' ? [line, Number(indices[at])] : [Number(indices[at]), line];
        rows[cell]?.push([gene, data[at]]);
      }
    }
    const sum = data.reduce((total, value) => total + value, 0);
    return {
      structure: want.structure, of: want.of, shape: node.attrs.shape.map(Number), nnz: data.length, data_sum: close(sum, want.data_sum) ? want.data_sum : sum,
      rows: Object.fromEntries(Object.entries(rows).map(([cell, entries]) => {
        entries.sort((a, b) => a[0] - b[0]);
        return [cell, { indices: entries.map(([gene]) => gene), data: entries.map(([, value]) => value) }];
      })),
    };
  }
  if (want.rows !== undefined) {
    const values = await node.read();
    const [rows, width] = node.shape.map(Number);
    return {
      structure: want.structure, shape: [rows, width],
      rows: Array.from({ length: rows }, (_, row) => {
        const of = listed(values.subarray(row * width, (row + 1) * width));
        return of.every(value => value === null) ? null : of;
      }),
    };
  }
  const recordOfNode = async item => {
    if (isGroup(item) && item.attrs['encoding-type'] === 'csr_matrix') {
      const [indptr, indices, data] = await Promise.all(['indptr', 'indices', 'data'].map(part => item.get(part).read()));
      return { $sparse: 'csr', shape: item.attrs.shape.map(Number), indptr: Array.from(indptr, Number), indices: Array.from(indices, Number), data: listed(data) };
    }
    if (isGroup(item)) {
      const out = {};
      for (const child of item.keys()) out[child] = await recordOfNode(item.get(child));
      return out;
    }
    // anndata's null element, as it writes `None`.
    if (item.attrs['encoding-type'] === 'null') return null;
    const read = await item.read();
    const values = read instanceof BigInt64Array || read instanceof BigUint64Array ? Float64Array.from(read, Number) : read;
    const kind = item.attrs['encoding-type'];
    if (kind === 'string') return Array.isArray(values) ? values[0] : values;
    if (kind === 'numeric-scalar') return item.dtype.kind === 'bool' ? Boolean(ArrayBuffer.isView(values) ? values[0] : values) : Number(ArrayBuffer.isView(values) ? values[0] : values);
    if (kind === 'string-array') return Array.from(values);
    if (item.dtype.kind === 'bool') return Array.from(values, Boolean);
    return { shape: item.shape.map(Number), values: listed(values) };
  };
  return { structure: want.structure, value: await recordOfNode(node) };
}

/** A graph of the copy (`name`, `obsp/<key>`) as the shared expected values say: CSR over every cell, float32 weights. */
async function assertCopiedGraph(root, name, want) {
  const graph = root.get(name);
  assert.equal(graph.attrs['encoding-type'], 'csr_matrix', name);
  assert.deepEqual(graph.attrs.shape.map(Number), want.shape, name);
  const [indptr, indices, data] = await Promise.all(['indptr', 'indices', 'data'].map(part => graph.get(part).read()));
  assert.ok(data instanceof Float32Array, name);
  assert.deepEqual(Array.from(indptr, Number), want.indptr, name);
  assert.equal(indices.length, want.nnz, name);
  assert.equal(indices.reduce((sum, column) => sum + Number(column), 0), want.index_sum, name);
  assert.ok(close(data.reduce((sum, weight) => sum + weight, 0), want.data_sum), name);
  for (const [cell, row] of Object.entries(want.rows)) {
    const [from, to] = [Number(indptr[cell]), Number(indptr[Number(cell) + 1])];
    // A row is its entries, whatever order a placement left them in.
    const entries = Array.from({ length: to - from }, (_, i) => [Number(indices[from + i]), data[from + i]]).sort((a, b) => a[0] - b[0]);
    const wanted = row.indices.map((column, i) => [column, row.data[i]]).sort((a, b) => a[0] - b[0]);
    assert.deepEqual(entries, wanted, `${name} row ${cell}`);
  }
}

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
  // Every structure a method writes is in a golden (one a later method writes must join it): what every tip leaves, and
  // what a later tip replaced or took off the object; what is of a modality of proteins alone in the MuData's, whose
  // copy the round trips hold. One no method writes is of a fixture of its own.
  const proteins = JSON.parse(readFileSync(HISTORY_GOLDEN_MUDATA_EXPECTED_PATH, 'utf8'));
  const written = new Set([elements, proteins.computed.elements, ...Object.values(expected.computed.replaced), ...Object.values(expected.computed.removed)]
    .flatMap(held => Object.values(held).map(element => element.structure)));
  const byMethods = new Set(METHODS.flatMap(method => method.outputs.map(output => output.structure)));
  assert.deepEqual([...written].sort(), [...byMethods].sort());
  const { element } = JSON.parse(readFileSync(COMPUTED_TABLE_PATH, 'utf8'));
  assert.deepEqual(Object.keys(STRUCTURES).filter(structure => !byMethods.has(structure) && structure !== element.structure), []);
  // The clustering: a categorical after the file's columns, relabeled as the session says, no category outside its cells.
  assert.deepEqual(root.get('obs').attrs['column-order'], [...Object.keys(dataset.obs), 'leiden_2', 'score', 'cell_type (merged)', 'cellucid_highlight__QC__Doublets']);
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
  for (const key of ['connectivities', 'distances']) await assertCopiedGraph(root, `obsp/${key}`, elements[`obsp/${key}`]);
  // Each record is there (anndata reads them below), and none of the result that was left out.
  for (const key of ['neighbors', 'leiden_2', 'umap_2']) assert.ok(root.get('uns').has(key), key);
  assert.ok(!root.get('uns').has('leiden_r0.5'));
  // What the copy says of itself: the results written, each with its recipe, in a record the app opens.
  const cellucid = { ...await readUnsCellucid(root.get('uns/cellucid'), {}), ...await readUnsCellucidRecords(root.get('uns/cellucid'), {}) };
  assert.deepEqual(computedApplied(cellucid), recordOf(at.value));
  requireCellucidFileMetadata(await readUnsCellucid(root.get('uns/cellucid'), {}), 'anndata');
  // Opened by a launch that names the file's columns, the copy shows beside them every column it wrote: the
  // computed clustering, the person's fields and highlight; the file's own column the launch leaves out stays out.
  const launched = new AnnDataFileSource();
  t.after(() => launched.clear());
  await launched.loadFile(new File([bytes], 'copy.zarr.zip'), { defaults: { obsKeys: ['cell_type'] } });
  assert.deepEqual((await launched.getMetadata(launched.datasetId)).obs_fields.map(field => field.key).sort(), [
    'cell_type', 'leiden_2', 'score', 'cell_type (merged)', 'cellucid_highlight__QC__Doublets',
  ].sort());

  // Opened again, the copy is a dataset whose arrays are its own: the same state mounts nothing of what it
  // holds, and a copy of it writes none of them again.
  const reopened = new AnnDataReader();
  await reopened.open(root, { format: ZARR_FORMAT, name: 'copy.zarr.zip', decodedChunkBytes: 64 * 1024 * 1024 });
  const again = await page(t, async () => ({ reader: reopened }));
  const held = new Set(recordOf(at.value).map(entry => entry.id));
  const second = await save(t, again, { mounted: { ...again.value, results: again.value.results.filter(result => !held.has(result.id)) } });
  const rows = Object.fromEntries(second.outcome.rows.filter(row => row.kind === 'computed').map(row => [row.name, row.status]));
  assert.deepEqual(rows, Object.fromEntries(plan.map(row => [row.name, row.status === 'write' ? 'unchanged' : row.status])));
  const twice = await openCopy(second.bytes);
  t.after(() => twice.root.close?.());
  await twice.root.load();
  assert.deepEqual(Array.from(await twice.root.get('obs/leiden_2/codes').read()), elements['obs/leiden_2'].codes);
  const kept = { ...await readUnsCellucidRecords(twice.root.get('uns/cellucid'), {}) };
  assert.deepEqual(computedApplied(kept), recordOf(at.value));
});

test('the copy at the tip that prepares the counts holds every element of QC metrics, QC flags, gene selection and PCA as the shared expected values say, and each Marker genes and Enrichment result its record', async t => {
  const at = await page(t, undefined, 'Prepare');
  const { outcome, bytes } = await save(t, at);
  const plan = expected.apply.sequence.find(entry => entry.name === 'prepare' && entry.expect.step === at.history.headId);
  // On a fresh dataset every row of the tip's results is written, and every Marker genes and Enrichment result.
  const fresh = row => ({ ...row, status: row.status === 'unchanged' ? 'write' : row.status });
  assert.deepEqual(outcome.rows.filter(row => row.kind === 'computed'), plan.rows.filter(row => row.kind === 'computed').map(({ kind, name, status, cells, note }) => fresh({ kind, name, status, cells, note })));
  const analysisKeys = Object.keys(expected.apply.analyses);
  assert.deepEqual(outcome.rows.filter(row => row.kind === 'analysis-result').map(row => [row.name, row.status, row.cells]), analysisKeys.map(key => [`uns/${key}`, 'write', dataset.n_obs]));
  const copy = await openCopy(bytes);
  t.after(() => copy.root.close?.());
  await copy.root.load();
  const names = at.value.results.flatMap(result => result.elements.map(element => `${element.slot}/${element.key}`));
  assert.ok(names.length > 0);
  for (const name of names) assert.deepEqual(await copiedElement(copy.root, name, expected.computed.elements[name]), expected.computed.elements[name], name);
  // A record's arrays keep the dtype they were made in: the copy writes each in the dtype the session file
  // carries it in (QC flags' thresholds, their cell counts too, are float64), as the packages' applies do.
  let arrays = 0;
  for (const result of at.value.results) {
    for (const element of result.elements.filter(each => each.slot === 'uns')) {
      const { parts } = await at.session.computed.read(result.id, element);
      for (const [part, values] of Object.entries(parts)) {
        assert.equal(copy.root.get(`uns/${element.key}/${part}`).dtype.name, DTYPE_NAMES[values.constructor.name], `uns/${element.key}/${part}`);
        arrays++;
      }
    }
  }
  assert.ok(arrays > 0);
  const cellucid = { ...await readUnsCellucid(copy.root.get('uns/cellucid'), {}), ...await readUnsCellucidRecords(copy.root.get('uns/cellucid'), {}) };
  assert.deepEqual(computedApplied(cellucid), recordOf(at.value));
  // Each analysis's record as the shared one says, read back as a plan of another copy reads it to compare. The shared
  // ones are of an object whose leiden an earlier apply renamed cluster.
  const { analyses } = await readCopyTarget(copy.root, [], {}, { analyses: analysisKeys });
  const plain = value => JSON.parse(JSON.stringify(value, (_, item) => (ArrayBuffer.isView(item) ? listed(item) : item)));
  const shared = Object.fromEntries(Object.entries(expected.apply.analyses).map(([key, record]) => [key, renamedGrouping(record, { columns: new Map([['cluster', 'leiden']]), categoriesOf: () => null })]));
  assert.deepEqual(plain(analyses), shared);
});

test('the copy at the tip of the trajectory holds every element of its results as the shared expected values say: a frame, a cell, cells, a graph of groups', async t => {
  const at = await page(t, undefined, 'Trajectory');
  const { outcome, bytes } = await save(t, at);
  // On a fresh dataset the computed rows are the shared plan's for that tip (the follows rule's renamed case).
  const plan = expected.apply.follows.find(entry => entry.name === 'categories renamed');
  assert.deepEqual(plan.expect.step, at.history.headId);
  assert.deepEqual(outcome.rows.filter(row => row.kind === 'computed'), plan.rows.map(({ kind, name, status, cells, note }) => ({ kind, name, status, cells, note })));
  const copy = await openCopy(bytes);
  t.after(() => copy.root.close?.());
  await copy.root.load();
  // The elements of the trajectory's own results: those the tip of "Computed" does not hold.
  const computedTip = new Set(expected.apply.sequence.find(entry => entry.name === 'computed').rows.map(row => row.name));
  const names = plan.rows.filter(row => row.status === 'write' && !computedTip.has(row.name)).map(row => row.name);
  const structures = new Set(names.map(name => expected.computed.elements[name].structure));
  for (const structure of ['obsm.table', 'varm.table', 'uns.cell', 'uns.cells', 'uns.abstraction', 'uns.sizes', 'uns.eigenvalues', 'obsm.components', 'obsm.space']) assert.ok(structures.has(structure), structure);
  for (const name of names) assert.deepEqual(await copiedElement(copy.root, name, expected.computed.elements[name]), expected.computed.elements[name], name);
  // A person's copy of a computed number holds the numbers copied, float32 as the viewer holds them.
  const fields = goldenCopiesOf(at.session.values.get(valuesAtStep(at.history.steps, at.history.headId)['field-overlays']));
  assert.ok(fields.length > 0);
  for (const field of fields) {
    const values = await copy.root.get(`obs/${field.key}`).read();
    assert.ok(values instanceof Float32Array, field.key);
    assert.deepEqual(listed(values), listed(goldenCopyValues(expected, field)), field.key);
  }
});

test('the copy at the tip of the embeddings holds every element of its results as the shared expected values say, a null leaf of a record as anndata\'s null element', async t => {
  const at = await page(t, undefined, 'Embeddings');
  const { outcome, bytes } = await save(t, at);
  const copy = await openCopy(bytes);
  t.after(() => copy.root.close?.());
  await copy.root.load();
  // The elements of the embeddings' own results: those the tip of the trajectory does not hold.
  const trajectoryTip = new Set(expected.apply.sequence.find(entry => entry.name === 'trajectory').rows.map(row => row.name));
  const names = expected.apply.sequence.find(entry => entry.name === 'embeddings').rows
    .filter(row => row.kind === 'computed' && !trajectoryTip.has(row.name)).map(row => row.name);
  assert.deepEqual(outcome.rows.filter(row => names.includes(row.name)).map(row => row.status), names.map(() => 'write'));
  for (const name of names) {
    const want = expected.computed.elements[name];
    if (want.nnz !== undefined) await assertCopiedGraph(copy.root, name, want);
    else assert.deepEqual(await copiedElement(copy.root, name, want), want, name);
  }
  // A density over every cell records no covariate, as scanpy writes `None`.
  assert.equal(copy.root.get('uns/umap_density_params/covariate').attrs['encoding-type'], 'null');
});

test('the copies at the tips of the clusterings and of the cut hold their results as the shared expected values say: the cut\'s leiden_R in place of the sub-clustering\'s, the dendrogram of the groups it refined left out', async t => {
  const fresh = row => ({ ...row, status: row.status === 'unchanged' ? 'write' : row.status });
  const computedRows = rows => rows.filter(row => row.kind === 'computed').map(({ kind, name, status, cells, note }) => ({ kind, name, status, cells, note }));
  const embeddingsTip = new Set(expected.apply.sequence.find(entry => entry.name === 'embeddings').rows.map(row => row.name));
  for (const [branch, plan] of [
    // On a fresh dataset every row of the tip is written; at the cut's, the dendrogram is by groups the cut refined.
    ['Clustering', computedRows(expected.apply.sequence.find(entry => entry.name === 'clustering').rows).map(fresh)],
    ['Cut', computedRows(expected.apply.follows.find(entry => entry.name === 'groups refined').rows)],
  ]) {
    const at = await page(t, undefined, branch);
    const { outcome, bytes } = await save(t, at);
    assert.deepEqual(computedRows(outcome.rows), plan, branch);
    const copy = await openCopy(bytes);
    t.after(() => copy.root.close?.());
    await copy.root.load();
    // The elements of the branch's own results, each as the result the tip mounts under its key holds it.
    const own = at.value.results.filter(result => result.elements.every(element => !embeddingsTip.has(`${element.slot}/${element.key}`)));
    const structures = new Set();
    for (const result of own) {
      for (const element of result.elements) {
        const name = `${element.slot}/${element.key}`;
        const row = plan.find(each => each.name === name);
        if (row.status === 'not-applied') {
          assert.ok(!copy.root.get(element.slot).has(element.key), `${branch}: ${name} is left out`);
          continue;
        }
        const want = expected.computed.replaced[result.id]?.[name] ?? expected.computed.removed[result.id]?.[name] ?? expected.computed.elements[name];
        assert.deepEqual(await copiedElement(copy.root, name, want), want, `${branch}: ${name}`);
        structures.add(element.structure);
      }
    }
    assert.deepEqual([...structures].sort(), branch === 'Clustering'
      ? ['obs.labels', 'obs.numbers', 'uns.hierarchy', 'uns.record'] : ['obs.labels', 'obs.numbers', 'uns.record'], branch);
  }
});

test('the copy at the tip of the quality checks holds their results as the shared expected values say: a call left missing where a sample found no threshold, each record, the index cells by name, the cells mapped onto a reference; a result the session carries as its recipe alone is left out and said', async t => {
  const computedRows = rows => rows.filter(row => row.kind === 'computed').map(({ kind, name, status, cells, note }) => ({ kind, name, status, cells, note }));
  // On a fresh dataset every row of the tip is written but the dendrogram, which is of the groups the cut refined.
  const refined = new Map(computedRows(expected.apply.follows.find(entry => entry.name === 'groups refined').rows).map(row => [row.name, row]));
  const plan = computedRows(expected.apply.sequence.find(entry => entry.name === 'quality').rows)
    .map(row => (refined.get(row.name)?.status === 'not-applied' ? refined.get(row.name) : { ...row, status: row.status === 'unchanged' ? 'write' : row.status }));
  const cutTip = new Set(expected.apply.sequence.find(entry => entry.name === 'cut').rows.map(row => row.name));
  const at = await page(t, undefined, 'Quality');
  const { outcome, bytes } = await save(t, at);
  assert.deepEqual(computedRows(outcome.rows), plan);
  const copy = await openCopy(bytes);
  t.after(() => copy.root.close?.());
  await copy.root.load();
  const own = at.value.results.filter(result => result.elements.every(element => !cutTip.has(`${element.slot}/${element.key}`)));
  // The results its own steps made, in their order: each step's method, by its action (the method registry).
  const branch = at.history.branches.find(each => each.name === 'Quality');
  const steps = new Map(at.history.steps.map(step => [step.id, step]));
  const made = [];
  for (let step = steps.get(branch.tip); step.id !== branch.base; step = steps.get(step.parent)) made.unshift(METHODS.find(method => method.action === step.type).id);
  assert.ok(made.length > 0, 'the Quality branch makes results of its own');
  assert.deepEqual(own.map(result => result.method), made, 'the elements of the results at the Quality tip that the cut tip does not hold are of the results its own steps made');
  for (const result of own) {
    const { carried } = expected.computed.results.find(each => each.id === result.id);
    for (const element of result.elements) {
      const name = `${element.slot}/${element.key}`;
      const row = plan.find(each => each.name === name);
      if (!carried) {
        // Its values are not in this browser: not written, the row saying how to get them.
        assert.deepEqual([row.status, row.note, copy.root.get(element.slot).has(element.key)], ['not-applied', expected.computed.recipe_only_notes[element.role], false], name);
        continue;
      }
      assert.equal(row.status, 'write', name);
      const want = withNamesNow(expected.computed.elements[name]);
      assert.deepEqual(await copiedElement(copy.root, name, want), want, name);
    }
  }
  assert.deepEqual(own.filter(result => !expected.computed.results.find(each => each.id === result.id).carried).map(result => result.recipe.inputs.find(input => input.role === 'compared')?.key), [null],
    'the one result carried as its recipe alone is the layout read with no second one');
  // The sample of six cells found no threshold: its cells have a score and no call, written as a nullable boolean.
  const scrublet = own.find(result => result.method === 'scrublet');
  const predicted = expected.computed.elements[`obs/${scrublet.elements.find(element => element.structure === 'obs.flags').key}`];
  const small = dataset.obs.sample.categories.length - 1;
  assert.equal(predicted.encoding, 'nullable-boolean');
  assert.deepEqual(predicted.values.flatMap((value, cell) => (value === null ? [cell] : [])), dataset.obs.sample.codes.flatMap((code, cell) => (code === small ? [cell] : [])));
});

test('a Marker genes result of the state is written as scanpy keeps it, and a copy of the copy writes it again unchanged', async t => {
  const genes = dataset.var_names.slice(0, 3);
  const analysis = analysesValue(markersEnvelope(genes));
  const at = await page(t);
  const first = await save(t, at, { analysis });
  const row = first.outcome.rows.find(each => each.kind === 'analysis-result');
  assert.deepEqual(row, { kind: 'analysis-result', name: 'uns/rank_genes_groups', status: 'write', cells: 350, note: `Computed on 350 of the ${dataset.n_obs} cells.` });
  const copy = await openCopy(first.bytes);
  t.after(() => copy.root.close?.());
  await copy.root.load();
  assert.equal(copy.root.get('uns/rank_genes_groups/names').attrs['encoding-type'], 'rec-array');
  const names = await copy.root.get('uns/rank_genes_groups/names').readField('A');
  assert.deepEqual(Array.from(names, String), [genes[1], genes[0], genes[2]]);
  const records = await readUnsCellucidRecords(copy.root.get('uns/cellucid'), {});
  assert.deepEqual(analysesApplied({ ...await readUnsCellucid(copy.root.get('uns/cellucid'), {}), ...records }), [
    { kind: 'markers', key: 'rank_genes_groups', code: goldenCodeOf('markers'), provenance: { cells: 350, scope: null, gene_sample: false, matrix: 'X', modality: null, values: null, fold_change: { mode: 'log1p', base: null, by: 'record' } } },
  ]);
  // The copy opened again: the record is read back through the reader and is the same values.
  const reopened = new AnnDataReader();
  await reopened.open(copy.root, { format: ZARR_FORMAT, name: 'copy.zarr.zip', decodedChunkBytes: 64 * 1024 * 1024 });
  const again = await page(t, async () => ({ reader: reopened }));
  const held = new Set(expected.computed.record.map(entry => entry.id));
  const second = await save(t, again, { analysis, mounted: { ...again.value, results: again.value.results.filter(result => !held.has(result.id)) } });
  assert.equal(second.outcome.rows.find(each => each.kind === 'analysis-result').status, 'unchanged');
});

test('a read of a mounted result that is not here is refused, so a copy that left it in would not begin', async t => {
  const at = await page(t);
  await at.reader.mount(mountRequestsOf(at.value).map(request => ({ ...request, scope: { ...request.scope, cells: at.cells } })));
  assert.throws(() => at.reader.storedRoot(), error => error.code === COMPUTED_NOT_MADE);
});

/** A copy's bytes as a `.zarr.zip` file in a folder removed after the test, for Python to read. */
function copyFile(t, bytes, name) {
  const folder = mkdtempSync(path.join(tmpdir(), 'cellucid-computed-copy-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, name);
  writeFileSync(file, bytes);
  return file;
}

test('anndata reads each copy: every computed element and every column, array and record of QC metrics, QC flags, gene selection and PCA in its own types, with the expected values', { skip: SKIP }, async t => {
  // One Python reads both copies: starting it (importing anndata) takes longer than either reading.
  const computed = await page(t);
  const computedFile = copyFile(t, (await save(t, computed)).bytes, 'golden with this state.zarr.zip');
  const prepared = await page(t, undefined, 'Prepare');
  const preparedFile = copyFile(t, (await save(t, prepared)).bytes, 'golden prepared.zarr.zip');
  const names = prepared.value.results.flatMap(result => result.elements.map(element => `${element.slot}/${element.key}`));
  const read = python(String.raw`
import json, sys, math
import numpy as np, pandas as pd, scipy.sparse as sp
import anndata, zarr

def computed(given):
    adata = anndata.read_zarr(zarr.storage.ZipStore(given["file"], mode="r"))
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
    return out

def prepared(given):
    adata = anndata.read_zarr(zarr.storage.ZipStore(given["file"], mode="r"))
    def number(value):
        if value is None or value is pd.NA: return None
        if isinstance(value, (bool, np.bool_)): return bool(value)
        value = float(value)
        return None if math.isnan(value) else (int(value) if value.is_integer() and abs(value) < 2**53 else value)
    def record(value):
        if isinstance(value, dict): return {str(k): record(v) for k, v in value.items()}
        if isinstance(value, np.ndarray):
            if value.dtype == bool: return [bool(v) for v in value.tolist()]
            if value.dtype.kind in "fiu": return {"shape": list(value.shape), "values": [number(v) for v in value.reshape(-1)]}
            return [str(v) for v in value.tolist()]
        if isinstance(value, (np.bool_, bool)): return bool(value)
        if isinstance(value, np.generic): return value.item()
        return value
    out = {}
    for name in given["names"]:
        slot, key = name.split("/", 1)
        if slot in ("obs", "var"):
            column = getattr(adata, slot)[key]
            out[name] = {"dtype": str(column.dtype), "values": [number(v) for v in column.tolist()]}
        elif slot in ("obsm", "varm"):
            array = np.asarray(getattr(adata, slot)[key])
            out[name] = {"dtype": str(array.dtype), "shape": list(array.shape), "rows": [None if np.isnan(row).all() else [number(v) for v in row] for row in array]}
        else:
            out[name] = {"value": record(adata.uns[key])}
    return out

given = json.load(sys.stdin)
print(json.dumps({"computed": computed(given["computed"]), "prepared": prepared(given["prepared"])}))
`, {
    computed: { file: computedFile, obs: ['leiden_2'], obsm: ['X_umap_2'], obsp: ['connectivities', 'distances'], uns: ['neighbors', 'leiden_2', 'umap_2'], rows: Object.keys(expected.computed.elements['obsp/connectivities'].rows) },
    prepared: { file: preparedFile, names },
  });
  const elements = expected.computed.elements;

  await t.test('each computed element in pandas\', numpy\'s and scipy\'s own types', () => {
    const got = read.computed;
    assert.deepEqual(got.obs.leiden_2, {
      categorical: true, ordered: false, categories: ['T-like', ...elements['obs/leiden_2'].categories.slice(1)], codes: elements['obs/leiden_2'].codes,
    });
    assert.equal(got.obsm.X_umap_2.dtype, 'float32');
    assert.deepEqual(got.obsm.X_umap_2.shape, elements['obsm/X_umap_2'].shape);
    assert.deepEqual(got.obsm.X_umap_2.rows, elements['obsm/X_umap_2'].rows);
    for (const key of ['connectivities', 'distances']) {
      const want = elements[`obsp/${key}`];
      const graph = got.obsp[key];
      assert.deepEqual([graph.sparse, graph.format, graph.dtype, graph.shape, graph.nnz], [true, 'csr', 'float32', want.shape, want.nnz], key);
      assert.deepEqual(graph.indptr, want.indptr, key);
      assert.equal(graph.index_sum, want.index_sum, key);
      assert.ok(close(graph.data_sum, want.data_sum), key);
      for (const [cell, row] of Object.entries(want.rows)) {
        const sorted = row.indices.map((column, i) => [column, row.data[i]]).sort((a, b) => a[0] - b[0]);
        assert.deepEqual(graph.rows[cell], { indices: sorted.map(([column]) => column), data: sorted.map(([, weight]) => weight) }, `${key} row ${cell}`);
      }
    }
    for (const key of ['neighbors', 'leiden_2', 'umap_2']) assert.deepEqual(got.uns[key], elements[`uns/${key}`].value, key);
    assert.deepEqual(got.computed, recordOf(computed.value));
    assert.ok(got.columns.includes('leiden_2') && !got.columns.includes('leiden_r0.5'));
  });

  await t.test('the copy that prepares the counts: each column, array and record of its results in its own types', () => {
    const pandasOf = { 'nullable-integer': 'Int32', 'nullable-boolean': 'boolean' };
    for (const name of names) {
      const want = elements[name];
      const got = read.prepared[name];
      if (want.encoding !== undefined) {
        assert.deepEqual([got.dtype, got.values], [pandasOf[want.encoding], want.values], name);
      } else if (want.dtype !== undefined) {
        assert.deepEqual([got.dtype, got.values.map(value => (typeof value === 'number' && want.dtype === 'bool' ? value === 1 : value))], [want.dtype, want.values], name);
      } else if (want.rows !== undefined) {
        assert.deepEqual([got.dtype, got.shape, got.rows], ['float32', want.shape, want.rows], name);
      } else {
        assert.deepEqual(got.value, want.value, name);
      }
    }
  });
});

test('a cell and cells mounted on a priority-ordered file are written as its row and its names of them, as the shared cell references say', async t => {
  // computed-cell-refs.json: what every writer writes of them; the packages hold the object in original order.
  const refs = JSON.parse(readFileSync(COMPUTED_CELL_REFS_PATH, 'utf8'));
  const twins = describeTwins({ n: refs.n, order: 'priority' });
  assert.deepEqual(Array.from(twins.originals), refs.priority.rows, 'the file\'s rows are the fixture\'s priority order');
  const { reader } = await openReader(twins.base, { name: 'refs.zarr' });
  t.after(() => reader.close());
  assert.deepEqual(Array.from(await reader.storedRoot().get('obs/_index').read(), String), refs.priority.rows.map(position => refs.obs_names[position]));
  const store = createComputedStore({ identity: null, opening: 'computed-cell-refs' });
  t.after(() => store.close());
  reader.computed = store;
  const id = '0'.repeat(63) + '2';
  const claim = await store.claim(id, '');
  const specs = refs.elements.map(({ slot, key, position, positions }) => ({ slot, key, modality: null, role: 'final', ...(positions === undefined ? { cell: position } : { cells: Uint32Array.from(positions) }) }));
  const kept = [];
  for (const spec of specs) kept.push(await store.put(claim.write, spec));
  await store.finish(claim.write, { recipe: { method: 'refs', params: {}, inputs: [], scope: { cells: null, n: refs.n }, seed: 0, keys: {} }, method: 'refs' });
  await reader.mount([{ id, code: '', scope: { digest: null, cells: null }, elements: kept.map(({ slot, key, modality, form, about }) => ({ slot, key, modality, form, about })) }]);
  const copy = await openCopy((await copyToMemory(reader.storedRoot())).bytes);
  t.after(() => copy.root.close?.());
  await copy.root.load();
  const root = copy.root.get('uns/iroot');
  assert.equal(root.attrs['encoding-type'], 'numeric-scalar');
  const value = await root.read();
  assert.equal(Number(ArrayBuffer.isView(value) ? value[0] : value), refs.priority.iroot, 'scanpy\'s iroot: the root\'s row in this file');
  assert.deepEqual(Array.from(await copy.root.get('uns/palantir_waypoints').read(), String), refs.priority.palantir_waypoints, 'Palantir\'s waypoints: the names, in their order');
});

/**
 * The page of the golden's dataset (`open`: a copy of it) whose state mounts the shared table alone, `mounted` false
 * for none, and gives the cell types the names of `renames`; `began`: in a history of its own, begun on that copy, so its
 * names are the copy's (the golden's history names the dataset's, whatever the copy calls them now).
 */
async function tablePage(t, { open, renames = {}, mounted = true, began = false } = {}) {
  const { element } = JSON.parse(readFileSync(COMPUTED_TABLE_PATH, 'utf8'));
  const golden = await page(t, open);
  const history = began ? { ...golden.history, id: 't-1c8d7a1f-4d2b-4b63-8e2f-6a3c9d5b8f21' } : golden.history;
  const at = { ...golden, history, histories: golden.histories.map(each => (each === golden.history ? history : each)) };
  const { slot, key, modality, role, structure, about, literals } = element;
  const parts = Object.fromEntries(Object.entries(element.parts).map(([name, { type, values }]) => [name, globalThis[type].from(values, value => value ?? Number.NaN)]));
  const recipe = { method: 'table', params: {}, inputs: [], scope: { cells: null, n: dataset.n_obs }, seed: 0, keys: {} };
  const id = '0'.repeat(63) + '3';
  const { write } = await at.reader.computed.claim(id, '');
  const { digest } = await at.reader.computed.put(write, specOfRead({ slot, key, modality, role }, { parts, literals }));
  await at.reader.computed.finish(write, { recipe, method: 'table' });
  const value = { results: mounted ? [{ id, code: '', method: 'table', recipe, elements: [{ slot, key, modality, role, structure, digest, about }], summary: {} }] : [], inputs: {} };
  const renamedCategories = Object.entries(renames).map(([category, name]) => ({ source: 'obs', field: 'cell_type', category, name }));
  const hashes = valuesAtStep(at.history.steps, at.history.headId);
  const values = new Map([[hashes.computed, value], [hashes['field-overlays'], { renamedFields: [], renamedCategories, deletedFields: [], userFields: [] }]]);
  return { ...at, session: { ...at.session, values: { get: hash => values.get(hash) ?? at.session.values.get(hash) } }, value, here: new Map([[id, '']]) };
}

/** The table a copy holds, a list a column, and the labeling the record of computed results says it follows. */
async function copiedTable(t, bytes) {
  const { root } = await openCopy(bytes);
  t.after(() => root.close?.());
  const table = root.get('uns/liana_res');
  assert.equal(table.attrs['encoding-type'], 'dataframe');
  const columns = [];
  for (const name of table.attrs['column-order']) columns.push({ name, values: listed(await table.get(name).read()) });
  const [entry] = computedApplied(await readUnsCellucidRecords(root.get('uns/cellucid'), {}));
  return { columns, index: Array.from(await table.get(table.attrs._index).read(), Number), follows: entry.follows };
}

test('a table that names a labeling\'s categories is written as the shared table says, each category under the name its column has in the copy, and a later save names it anew', async t => {
  const shared = JSON.parse(readFileSync(COMPUTED_TABLE_PATH, 'utf8'));
  const follows = [{ key: 'uns/liana_res', groups: 'cell_type', categories: [...shared.element.about.categories], columns: ['source', 'target'] }];
  const statuses = ({ outcome }) => outcome.rows.filter(row => row.kind === 'computed').map(row => [row.name, row.status, row.note]);
  const asRun = await save(t, await tablePage(t));
  assert.deepEqual(statuses(asRun), [['uns/liana_res', 'write', null]]);
  assert.deepEqual(await copiedTable(t, asRun.bytes), { columns: shared.written, index: [0, 1, 2, 3, 4], follows });

  // Renamed, one category to the name another gives up: the table's text goes with the column's.
  const withNames = (names, from = shared.renamed) => [...from.map(({ name, values }) => ({ name, values: values.map(value => names[value] ?? value) })), ...shared.written.slice(2)];
  const renamed = await save(t, await tablePage(t, { renames: shared.renames }));
  assert.deepEqual(await copiedTable(t, renamed.bytes), { columns: withNames({}), index: [0, 1, 2, 3, 4], follows });

  // The renamed copy opened and saved again: by a state that renames nothing, by one that renames again, and by each
  // with no result mounted.
  const reopened = ({ bytes }) => async () => {
    const reader = new AnnDataReader();
    await reader.open((await openCopy(bytes)).root, { format: ZARR_FORMAT, name: 'renamed.zarr.zip', decodedChunkBytes: 64 * 1024 * 1024 });
    return { reader };
  };
  for (const [renames, mounted, names] of [
    [{}, true, {}], [{}, false, {}], [{ T: 'T zelle', 'T cell': 'NK' }, true, { T: 'T zelle', 'T cell': 'NK' }], [{ T: 'T zelle', 'T cell': 'NK' }, false, { T: 'T zelle', 'T cell': 'NK' }],
  ]) {
    const again = await save(t, await tablePage(t, { open: reopened(renamed), renames, mounted, began: true }));
    assert.deepEqual(statuses(again), mounted ? [['uns/liana_res', 'unchanged', null]] : [], JSON.stringify([renames, mounted]));
    assert.deepEqual(await copiedTable(t, again.bytes), { columns: withNames(names), index: [0, 1, 2, 3, 4], follows }, JSON.stringify([renames, mounted]));
  }
  // By the same state: there is nothing to do.
  const names = { 'NK cell': 'NK' };
  const once = await save(t, await tablePage(t, { renames: names }));
  const twice = await save(t, await tablePage(t, { open: reopened(once), renames: names }));
  assert.deepEqual(statuses(twice), [['uns/liana_res', 'unchanged', null]]);
  assert.deepEqual(await copiedTable(t, twice.bytes), await copiedTable(t, once.bytes));
  assert.deepEqual((await copiedTable(t, once.bytes)).columns, withNames(names, shared.written.slice(0, 2)));
  // Two of its categories made one: no longer the groups it was computed by.
  const merged = await save(t, await tablePage(t, { open: reopened(renamed), renames: { 'T cell': 'T' }, began: true }));
  assert.deepEqual(statuses(merged).map(([name, status]) => [name, status]), [['uns/liana_res', 'remove']]);
  assert.ok(!(await openCopy(merged.bytes)).root.get('uns').has('liana_res'));
});

test('a data frame of the cells and of the genes, a cell and cells, mounted on a priority-ordered file, are written as anndata, scanpy and Palantir keep them', { skip: SKIP }, async t => {
  // Rows in priority order and a scope that leaves cells out: a cell's row is neither its original position nor
  // its row in the scope, and a frame's rows outside the scope hold NaN.
  const n = 240;
  const scope = Uint32Array.from({ length: n }, (_, i) => i).filter(i => i % 3 !== 1);
  const twins = describeTwins({ n, order: 'priority', scope });
  const { reader } = await openReader(twins.base, { name: 'computed.zarr' });
  t.after(() => reader.close());
  const store = createComputedStore({ identity: null, opening: 'computed-copy-forms' });
  t.after(() => store.close());
  reader.computed = store;
  const recipe = { method: 'forms', params: {}, inputs: [], scope: { cells: 'scope', n: scope.length }, seed: 0, keys: {} };
  const id = '0'.repeat(63) + '1';
  const claim = await store.claim(id, '');
  const kept = [];
  for (const element of twins.elements.filter(each => ['zfates', 'zTrends', 'zroot', 'zwaypoints'].includes(each.key))) kept.push(await store.put(claim.write, element));
  await store.finish(claim.write, { recipe, method: 'forms' });
  const { digest } = reader._noteScope(scope);
  await reader.mount([{ id, code: '', scope: { digest, cells: scope }, elements: kept.map(({ slot, key, modality, form, about }) => ({ slot, key, modality, form, about })) }]);
  const file = copyFile(t, (await copyToMemory(reader.storedRoot())).bytes, 'forms.zarr.zip');

  const read = python(String.raw`
import json, sys, math
import numpy as np, pandas as pd, anndata, zarr
given = json.load(sys.stdin)
adata = anndata.read_zarr(zarr.storage.ZipStore(given["file"], mode="r"))
number = lambda v: None if math.isnan(float(v)) else float(v)
frame = lambda f: {"type": type(f).__name__, "index_is_names": bool(f.index.equals(adata.obs_names if f.shape[0] == adata.n_obs else adata.var_names)),
                   "index": [str(v) for v in f.index], "columns": [str(c) for c in f.columns], "dtypes": sorted({str(d) for d in f.dtypes}),
                   "rows": [[number(v) for v in row] for row in f.to_numpy()]}
root = adata.uns["zroot"]
print(json.dumps({
  "fates": frame(adata.obsm["zfates"]), "trends": frame(adata.varm["zTrends"]),
  "root": {"type": type(root).__name__, "value": int(root), "name": str(adata.obs_names[int(root)])},
  "waypoints": [str(v) for v in adata.uns["zwaypoints"]],
  "obs_names": [str(v) for v in adata.obs_names],
}))
`, { file });

  // What each original position and gene holds, from the twins' own description.
  const inScope = new Set(scope);
  const fatesOf = name => {
    const position = Number(name.slice('cell-'.length));
    return FATE_COLUMNS.map((_, j) => (inScope.has(position) ? ELEMENT_VALUES.fates(position, j) : null));
  };
  assert.deepEqual(read.obs_names, Array.from(twins.originals, position => `cell-${position}`), 'the rows are in priority order');
  assert.deepEqual(read.fates.type, 'DataFrame');
  assert.ok(read.fates.index_is_names, 'a data frame of the cells is indexed by obs_names');
  assert.deepEqual(read.fates.columns, [...FATE_COLUMNS]);
  assert.deepEqual(read.fates.dtypes, ['float32']);
  assert.deepEqual(read.fates.rows, read.fates.index.map(fatesOf), 'each row is its cell\'s, NaN outside the scope');
  assert.deepEqual(read.trends.type, 'DataFrame');
  assert.ok(read.trends.index_is_names, 'a data frame of the genes is indexed by var_names');
  assert.deepEqual(read.trends.columns, [...TREND_COLUMNS]);
  assert.deepEqual(read.trends.rows, GENES.map((_, gene) => TREND_COLUMNS.map((__, j) => (Number.isNaN(ELEMENT_VALUES.trends(gene, j)) ? null : ELEMENT_VALUES.trends(gene, j)))));
  const root = twins.elements.find(element => element.key === 'zroot').cell;
  assert.deepEqual(read.root, { type: 'int', value: twins.originals.indexOf(root), name: `cell-${root}` }, 'scanpy\'s iroot: the root\'s row on this object, not its original position');
  assert.notEqual(read.root.value, root);
  assert.deepEqual(read.waypoints, Array.from(twins.elements.find(element => element.key === 'zwaypoints').cells, position => `cell-${position}`), 'Palantir\'s waypoints: the names of the cells, in their order');
});

/** What scanpy makes of its records of a copy that say how the cells were grouped (`round_trip_dump.py` `draw_groupings`): each key, to the groups it names. */
const drawnByScanpy = (t, bytes) => python(String.raw`
import json, os, sys
import anndata, zarr
given = json.load(sys.stdin)
sys.path.insert(0, given["tests"])
from round_trip_dump import draw_groupings
print(json.dumps(draw_groupings(anndata.read_zarr(zarr.storage.ZipStore(given["file"], mode="r")))))
`, { file: copyFile(t, bytes, 'drawn.zarr.zip'), tests: path.join(PYTHON_ROOT, 'tests') });

/** A copy's bytes opened as a dataset of their own. */
async function reopenedCopy(t, bytes) {
  const copy = await openCopy(bytes);
  t.after(() => copy.root.close?.());
  await copy.root.load();
  const reader = new AnnDataReader();
  await reader.open(copy.root, { format: ZARR_FORMAT, name: 'copy.zarr.zip', decodedChunkBytes: 64 * 1024 * 1024 });
  return { reader, root: copy.root };
}

test('a copy of a copy at a tip that renames a computed column holds each computed element once, under the name the first gave it, and nothing is written again', async t => {
  const first = await save(t, await page(t, undefined, 'Renamed'));
  const { reader, root } = await reopenedCopy(t, first.bytes);
  const again = await save(t, await page(t, async () => ({ reader }), 'Renamed'));
  const computed = ({ outcome }) => outcome.rows.filter(row => row.kind === 'computed').map(row => [row.name, row.status]);
  assert.deepEqual(computed(again), computed(first).map(([name, status]) => [name, status === 'write' ? 'unchanged' : status]));
  const { root: copied } = await openCopy(again.bytes);
  for (const slot of ['obs', 'uns', 'obsm', 'obsp']) assert.deepEqual([...copied.get(slot).keys()].sort(), [...root.get(slot).keys()].sort(), slot);
});

test('scanpy reads and draws a Marker genes result by the names its groups have now, not those they had when it ran', { skip: SKIP }, async t => {
  const genes = dataset.var_names.slice(0, 3);
  const { categories } = dataset.obs.cell_type;
  // Run before the session's first step renamed the NK cells.
  const { bytes } = await save(t, await page(t), { analysis: analysesValue(markersEnvelope(genes, { groups: [categories[1], categories[0], categories[2]], reference: categories[2],
    metadata: { grouping: { field: 'cell_type', columns: [{ key: 'cell_type', modality: null }], categories }, groupCategories: [1, 0, 2] } })) });
  const { root } = await openCopy(bytes);
  const now = Array.from(await root.get('obs/cell_type/categories').read(), String);
  assert.notDeepEqual(now, categories);
  assert.deepEqual((await drawnByScanpy(t, bytes)).rank_genes_groups.sort(), [...now].sort());
});

test('scanpy reads and draws every record of a copy that names the groups of a column renamed since, categories and all: a column of the dataset\'s, and a field of the person\'s own', { skip: SKIP }, async t => {
  const n = 240;
  const codes = Uint8Array.from({ length: n }, (_, cell) => cell % 4);
  for (const key of ['cell_type', 'mine']) {
    const page = await openFieldsPage(t, { dataset: { n, graph: true, X: plantedCounts(n, 'csr').X, genes: [...PASS_GENES], groups: ['a', 'b', 'c', 'd'] } });
    const { act } = page;
    if (key === 'mine') await act('field.push', { key, kind: 'categorical', n_obs: n, cells: null, categories: ['a', 'b', 'c', 'd'], values: codes });
    await act('compute.dendrogram', { groupby: key, use_rep: LATENT.key });
    await act('compute.paga', { groups: key });
    await act('compute.embedding-density', { groupby: key });
    await act('compute.scrublet', { batch_key: key });
    await page.compute.queue.whenIdle();
    const field = { source: 'obs', key };
    await act('category.rename', { field, category: 'b', name: 'B cells' });
    await act('category.rename', { field, category: 'd', name: 'a, and more' });
    await act('field.rename', { field, name: 'Types' });
    const { rows, bytes } = await savedAnnData(page);
    assert.ok(rows.every(row => row.kind !== 'computed' || row.status === 'write'), JSON.stringify(rows));
    const drawn = await drawnByScanpy(t, bytes);
    const names = ['B cells', 'a', 'a, and more', 'c'];
    assert.deepEqual(Object.fromEntries(Object.entries(drawn).map(([at, groups]) => [at, groups.sort()])), {
      dendrogram_Types: names, paga: [], [`umap_2d_density_${key}_params`]: [], scrublet: names,
    }, key);
  }
});

test('a graph of groups, its sizes and a dendrogram by a field of the person\'s own follow that field into the copy, under the names it and its categories have now; they stay out once it holds other cells, and a reopened copy\'s column is that field', async t => {
  const n = 240;
  const page = await openFieldsPage(t, { dataset: { n, graph: true } });
  const { act } = page;
  const mine = { source: 'obs', key: 'mine' };
  const codes = Uint8Array.from({ length: n }, (_, cell) => (cell % 7 === 0 ? 255 : cell % 3));
  await act('field.push', { key: mine.key, kind: 'categorical', n_obs: n, cells: null, categories: ['x', 'y', 'z'], values: codes });
  const { result } = await act('compute.paga', { groups: mine.key });
  await act('compute.dendrogram', { groupby: mine.key, use_rep: LATENT.key });
  const { recipe } = page.computed.value().results.find(each => each.id === result);
  const asRun = await savedAnnData(page);

  await act('field.rename', { field: mine, name: 'Types' });
  const types = { ...mine, key: 'Types' };
  await act('category.rename', { field: types, category: 'x', name: 'A' });
  const { rows, bytes } = await savedAnnData(page);
  const computedRows = saved => saved.filter(row => row.kind === 'computed').map(row => [row.name, row.status, row.note]);
  assert.deepEqual(computedRows(rows), [['uns/paga', 'write', null], ['uns/mine_sizes', 'write', null], ['uns/dendrogram_mine', 'write', null]]);
  const { root } = await openCopy(bytes);
  assert.deepEqual(Array.from(await root.get('obs/Types/categories').read(), String), ['A', 'y', 'z']);
  assert.deepEqual(Array.from(await root.get('obs/Types/codes').read(), Number), Array.from(codes, code => (code === 255 ? -1 : code)));
  assert.equal(String((await root.get('uns/paga/groups').read())), 'Types');
  assert.equal(String((await root.get('uns/dendrogram_Types/groupby').read())), 'Types');
  assert.deepEqual([...root.get('uns').keys()].filter(key => /mine|Types/.test(key)).sort(), ['Types_colors', 'Types_sizes', 'dendrogram_Types']);
  const labeling = { groups: 'Types', categories: ['A', 'y', 'z'] };
  const applied = computedApplied(await readUnsCellucidRecords(root.get('uns/cellucid'), {}));
  assert.deepEqual(applied.flatMap(entry => entry.follows), ['uns/paga', 'uns/Types_sizes', 'uns/dendrogram_Types'].map(key => ({ key, ...labeling })));

  // Another field made under the old name: a record that says it would name that one.
  await act('field.push', { key: mine.key, kind: 'categorical', n_obs: n, cells: null, categories: ['p', 'q'], values: Uint8Array.from({ length: n }, (_, cell) => cell % 2) });
  const column = { slot: 'obs', key: 'Types', modality: null };
  const out = note => ['uns/paga', 'uns/mine_sizes', 'uns/dendrogram_mine'].map(name => [name, 'not-applied', note]);
  assert.deepEqual(computedRows((await savedAnnData(page)).rows), out(COPY_NOTES.groupingName(column, 'mine')));
  await page.history.undo();
  // A category deleted: as many categories as before, of other cells.
  await act('category.delete', { field: types, category: 'y' });
  assert.ok(computedRows((await savedAnnData(page)).rows).every(([, status, note]) => status === 'not-applied' && note.includes(COMPUTE_AGAIN)));
  await page.history.undo();
  await act('field.delete', { field: types });
  assert.deepEqual(computedRows((await savedAnnData(page)).rows), out(COPY_NOTES.groupingNotApplied(column)));

  // The copy opened: its column is the field, so what was computed by the field is computed again as it was, of it.
  const reopened = await openFieldsPage(t, { source: { file: new File([asRun.bytes], 'copy.zarr.zip') } });
  const resolver = createResolver({ state: reopened.state, computed: reopened.computed, getAdapter: () => reopened.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const again = await resolver.recipePlans({ id: result, recipe }, () => null);
  assert.deepEqual([again.at(-1).id, again.at(-1).inputs.groups.own.labels.field], [result, null]);
  await reopened.act('category.merge', { field: mine, category: 'x', into: 'y' });
  await assert.rejects(resolver.recipePlans({ id: result, recipe }, () => null), error => error instanceof ActionRefused && error.code === 'rerun-own-field-gone');
});

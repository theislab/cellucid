/**
 * The computed store (`data/kept/computed-store.js`, `computed-format.js`,
 * `handoff.js`): what a computation made is kept in this browser and read
 * like stored data from then on.
 *
 * - a data frame is kept column after column in blocks, so one column of
 *   hundreds is read without the others;
 * - every kind of element, in every slot the store keeps, is stored and
 *   read again as it was given, by a later visit too, and an element read
 *   whole and stored again has the same digest;
 * - a modality's own element is kept under the modality in every slot but a
 *   graph's, and an element of raw's genes under `raw/`, as the slot table
 *   says (`data/anndata/element-slots.js`);
 * - an array has one digest however it arrives (in hand, over a port in
 *   pieces of any size) and wherever its bytes are kept (with the record,
 *   in a file, in memory);
 * - a small result takes no file; a large one is one file;
 * - two tabs asked for one result make it once;
 * - a write the browser refuses makes room and is made once more; refused
 *   again, the result is kept in memory for the tab; a realm without
 *   storage keeps every result that way;
 * - a result made while the storage gives no answer is kept in memory, says
 *   that it waits, and is in the storage as soon as that answers;
 * - a damaged page, a shortened file and a result laid out by other code
 *   are never read: the result is forgotten and made again;
 * - the values of one result by two versions of a method are kept beside
 *   each other, and a run is answered only by those of the code it asks for;
 * - the results of a file without a version go with the opening that made
 *   them;
 * - whether a result is kept is one read of the catalog; a store's first
 *   question, or write, also files it, once;
 * - a run's array kept aside (its scratch) is written as it comes, read back
 *   rows at a time as often as asked, met by no listing, collection or
 *   copy, and removed when the run lets it go, its dataset closes, a stop
 *   or a refusal ends it, or (left by a tab that died) a dataset is next
 *   opened; where nothing lasts it is refused, never held in memory;
 * - the reader worker stores and reads the open dataset's results through
 *   its method table, and lets them go with the dataset.
 *
 * Without it a computation runs again on every visit, a result is shown
 * from bytes that are not its own, or a full disk loses the work.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync, truncateSync, openSync, writeSync, closeSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { MessageChannel } from 'node:worker_threads';

import { createAnnDataReaderHandler } from '../assets/js/data/anndata-reader-worker.js';
import { keptCatalog } from '../assets/js/data/kept/catalog.js';
import { COMPUTED_DIRECTORY, sharingArrays, specOfRead } from '../assets/js/data/kept/computed-format.js';
import { ELEMENT_FORMS, ELEMENT_SLOT_NAMES } from '../assets/js/data/anndata/element-slots.js';
import { memoryReport } from '../assets/js/data/memory-budget.js';
import { RESULT_ID, listComputedResults, removeComputedResults } from '../assets/js/data/kept/computed-results.js';
import { INLINE_RESULT_BYTES, RUN_SCRATCH_DIRECTORY, SPILL_REFUSED, createComputedStore } from '../assets/js/data/kept/computed-store.js';
import { openTarget, readSource } from '../assets/js/data/kept/handoff.js';
import { notMadeOf } from '../assets/js/data/kept/not-made.js';
import { collectKept, reconcileNames, sweepPending } from '../assets/js/data/kept/room.js';
import { canonicalJson } from '../assets/js/data/anndata/transcode/kept-format.js';
import { KEPT_CODE_FINGERPRINTS } from '../assets/js/data/anndata/transcode/kept-code-fingerprints.js';
import { KeptCopyDamage } from '../assets/js/formats/io/page-checks.js';
import { heldRows, openSender, receiveArray, rowsSource } from '../assets/js/numerics/engine/handoff.js';
import { resultCode } from '../assets/js/data/kept/result-code.js';
import { sha256Hex } from '../assets/js/utils/sha256.js';
import { opfsOnDisk } from './helpers/opfs-on-disk.mjs';
import { assertSameRun } from './helpers/compare-program.mjs';
import { runOnGang, startNodeGang } from './helpers/node-gang.mjs';
import { TOY_ROWS_IN, TOY_ROWS_OUT, toyRowsCut } from './helpers/toy-programs.mjs';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { countingStorage } from './helpers/storage-calls.mjs';
import { readsStream } from './helpers/stream-reading.mjs';
import { storageWaitOf } from '../assets/js/utils/storage-wait.js';
import { until } from './helpers/until.mjs';

/** A file whose identity names its version (kept for later visits), and one whose does not. */
const FILE = { kind: 'file', name: 'atlas.h5ad', size: 123456, lastModified: 1700000000000 };
const OTHER_FILE = { kind: 'file', name: 'other.h5ad', size: 99, lastModified: 1700000000001 };
const UNVERSIONED = { kind: 'remote', key: 'https://example.org/atlas.h5ad', version: 'size:123456' };

const recipeOf = (method, more = {}) => ({ method, params: {}, inputs: [], scope: { cells: null, n: 0 }, seed: 0, keys: {}, ...more });
const idOf = recipe => sha256Hex(new TextEncoder().encode(canonicalJson(recipe)));

/** A storage and what opens a computed store of a dataset in it (a tab's reader worker). */
function storage(t, options) {
  const disk = opfsOnDisk(options);
  t.after(disk.cleanup);
  const stores = [];
  t.after(async () => {
    for (const store of stores) await store.close();
  });
  const open = (identity = FILE, opening = 'tab-1:a', more = {}) => {
    const store = createComputedStore({ identity, opening, about: { name: identity?.name ?? 'atlas.h5ad', host: null }, environment: disk.environment, betweenPieces: async () => {}, ...more });
    stores.push(store);
    return store;
  };
  /** Every file under the computed folder, by its path from it, '/'-separated as the browser's storage names it. */
  const files = () => {
    const root = path.join(disk.root, COMPUTED_DIRECTORY);
    return existsSync(root)
      ? readdirSync(root, { recursive: true }).map(String).filter(name => statSync(path.join(root, name)).isFile()).map(name => name.split(path.sep).join('/')).sort()
      : [];
  };
  return { disk, environment: disk.environment, catalog: keptCatalog(disk.environment), open, files };
}

/** The code behind the values stored here, whichever method a recipe names (a store reads no method in it). */
const CODE = resultCode('leiden');

/** Store one result of `elements`, by `code`, and finish it. */
async function make(store, recipe, elements, { made = { ms: 40 }, code = CODE } = {}) {
  const id = await idOf(recipe);
  const claim = await store.claim(id, code);
  assert.ok('write' in claim, 'the result is not kept yet: it is written');
  const stored = [];
  for (const element of elements) stored.push(await store.put(claim.write, element));
  const record = await store.finish(claim.write, { recipe, method: recipe.method, summary: { n: elements.length }, made });
  return { id, record, stored };
}

/** The node of an element in an opened result. */
const nodeOf = (root, ...names) => names.reduce((node, name) => node.get(name), root);

const range = (Type, length, from = 0, step = 1) => Type.from({ length }, (_, i) => from + i * step);

/** `values` as a handoff over a port, sent in pieces of `rows` whole rows; `bound`: the length the handoff states (an upper bound). */
function ported(values, type, row = 1, rows = 7, bound = values.length) {
  const { port1, port2 } = new MessageChannel();
  const sent = (async () => {
    const sender = openSender(port1, new AbortController().signal);
    for (let offset = 0; offset < values.length; offset += rows * row) await sender.send(offset, values.slice(offset, Math.min(values.length, offset + rows * row)));
    await sender.end(values.length);
  })();
  return { handoff: { type, length: bound, row, port: port2 }, sent };
}

/** Counts without their ambient RNA, after the parts they are worked out from: each cell's share, its cluster, and each gene's ratio in each. */
const CORRECTED = [
  { slot: 'obs', key: 'decontX_contamination', role: 'final', column: { kind: 'numbers', values: Float32Array.from({ length: 1000 }, (_, i) => (i % 50) / 100) } },
  { slot: 'obs', key: 'decontX_clusters', role: 'final', column: { kind: 'categorical', codes: Int32Array.from({ length: 1000 }, (_, i) => i % 2), categories: ['0', '1'], ordered: false } },
  { slot: 'varm', key: 'decontX_ratio', role: 'final', array: { values: Float32Array.of(0.5, 1, 2, 0, 1, 1), shape: [3, 2] } },
  { slot: 'layers', key: 'decontXcounts', role: 'final', matrix: { of: { slot: 'layers', key: 'counts' }, share: 'decontX_contamination', groups: 'decontX_clusters', ratio: 'decontX_ratio' } },
];

test('a matrix made of another holds none of its values and is another one when a part it is worked out from is: its digest says theirs, and it is written after them', async t => {
  const store = storage(t).open();
  const digestOf = async (name, elements) => {
    const { stored } = await make(store, recipeOf(name, { scope: { cells: null, n: 1000 } }), elements);
    return stored.at(-1).digest;
  };
  const [share, groups, ratio, matrix] = CORRECTED;
  const digest = await digestOf('one', CORRECTED);
  assert.equal(await digestOf('the same', CORRECTED), digest);
  const others = await Promise.all([
    [{ ...share, column: { kind: 'numbers', values: share.column.values.map(value => value / 2) } }, groups, ratio, matrix],
    [share, { ...groups, column: { ...groups.column, codes: groups.column.codes.map(code => 1 - code) } }, ratio, matrix],
    [share, groups, { ...ratio, array: { ...ratio.array, values: ratio.array.values.map(value => value * 2) } }, matrix],
    [share, groups, ratio, { ...matrix, matrix: { ...matrix.matrix, of: { slot: 'X', key: null } } }],
  ].map((elements, at) => digestOf(`another ${at}`, elements)));
  assert.equal(new Set([digest, ...others]).size, 5, 'its share, its groups, its ratio or what it is made of');
  await assert.rejects(digestOf('before them', [matrix, share, groups, ratio]), { code: 'computed-matrix-order' });
});

test('every kind of element is stored, read again by a later visit as it was given, and stored again from what was read with the same digest', async t => {
  const { open, catalog } = storage(t);
  const n = 1000;
  const elements = [
    { slot: 'obs', key: 'leiden', role: 'final', column: { kind: 'categorical', codes: Int32Array.from({ length: n }, (_, i) => (i % 4) - 1), categories: ['0', '1', '2'], ordered: false } },
    { slot: 'obs', key: 'stage', role: 'final', column: { kind: 'categorical', codes: Int8Array.from({ length: n }, (_, i) => i % 2), categories: ['early', 'late'], ordered: true } },
    { slot: 'obs', key: 'dpt_pseudotime', role: 'final', column: { kind: 'numbers', values: Float32Array.from({ length: n }, (_, i) => (i === 3 ? NaN : i / n)) } },
    { slot: 'obs', key: 'n_counts', role: 'intermediate', column: { kind: 'numbers', values: range(Int32Array, n, -5) } },
    { slot: 'obs', key: 'is_root', role: 'final', column: { kind: 'booleans', values: Uint8Array.from({ length: n }, (_, i) => (i % 3 === 0 ? 1 : 0)) } },
    { slot: 'obs', key: 'batch_size', role: 'final', column: { kind: 'nullable-integer', values: range(Int32Array, n), mask: Uint8Array.from({ length: n }, (_, i) => (i % 10 === 0 ? 1 : 0)) } },
    { slot: 'obs', key: 'passed', role: 'final', column: { kind: 'nullable-boolean', values: Uint8Array.from({ length: n }, (_, i) => i % 2), mask: Uint8Array.from({ length: n }, (_, i) => (i % 7 === 0 ? 1 : 0)) } },
    { slot: 'var', key: 'highly_variable', modality: 'rna', role: 'final', column: { kind: 'booleans', values: Uint8Array.of(1, 0, 1) } },
    { slot: 'obsm', key: 'X_umap', role: 'final', array: { values: range(Float32Array, n * 2, 0, 0.25), shape: [n, 2] } },
    { slot: 'varm', key: 'PCs', modality: 'rna', role: 'intermediate', array: { values: range(Float64Array, 3 * 4, 1, 0.5), shape: [3, 4] } },
    { slot: 'obsp', key: 'connectivities', role: 'intermediate', sparse: { format: 'csr', shape: [4, 4], indptr: Int32Array.of(0, 1, 2, 3, 4), indices: Int32Array.of(1, 0, 3, 2), data: Float32Array.of(0.5, 0.5, 1, 1) } },
    {
      slot: 'uns', key: 'paga', role: 'final', value: {
        groups: 'leiden', threshold: 0.25, iterations: 12, connected: true, names: ['0', '1', '2'], flags: [true, false], sizes: [3, 2, 1],
        nested: { positions: { $array: range(Float32Array, 6), shape: [3, 2] }, weights: Float64Array.of(1.5, 2.5) },
        connectivities: { $sparse: { format: 'csr', shape: [3, 3], indptr: Int32Array.of(0, 1, 2, 2), indices: Int32Array.of(1, 0), data: Float64Array.of(0.25, 0.25) } },
      },
      // A value by the categories of a labeling keeps them beside it.
      labeling: { key: 'leiden', categories: ['0', '1', '2'] },
    },
    // A null leaf is anndata's null element, as scanpy's `None` (a density over every cell: no covariate).
    { slot: 'uns', key: 'note', role: 'final', value: { resolution: 1, words: ['a', 'b'], covariate: null } },
    // raw's genes (`raw/var`, `raw/varm`), the dataset's and a modality's.
    { slot: 'raw.var', key: 'dispersions', role: 'final', column: { kind: 'numbers', values: Float32Array.of(0.5, NaN, 2, 1.25, 0) } },
    { slot: 'raw.var', key: 'highly_variable', modality: 'rna', role: 'final', column: { kind: 'booleans', values: Uint8Array.of(1, 0, 0, 1, 1) } },
    { slot: 'raw.varm', key: 'PCs', role: 'intermediate', array: { values: range(Float32Array, 5 * 2, 1, 0.5), shape: [5, 2] } },
    // A data frame of each axis, one cell and cells (kept as original positions; the mounted view places them).
    { slot: 'obsm', key: 'palantir_fate_probabilities', role: 'final', frame: { values: range(Float32Array, n * 3, 0, 0.001), shape: [n, 3], columns: ['Alpha', 'Beta cells', 'Delta'] } },
    { slot: 'varm', key: 'gene_trends_Beta', role: 'final', frame: { values: Float32Array.of(0.5, NaN, 1, 2, 3, 4), shape: [3, 2], columns: ['0.0', '0.5'] } },
    { slot: 'uns', key: 'iroot', role: 'final', cell: 977 },
    { slot: 'uns', key: 'palantir_waypoints', role: 'final', cells: Int32Array.of(40, 3, 999, 512) },
    // A matrix made of another as it is read: what it is made of, and nothing of its values.
    ...CORRECTED,
    // A table of rows of its own: numbers, text as codes into its texts, and the categories it is by.
    {
      slot: 'uns', key: 'liana_res', role: 'final', labeling: { key: 'leiden', categories: ['0', '1', '2'] },
      table: {
        columns: [
          { name: 'source', kind: 'labels', codes: Int32Array.of(2, 0, 1, 0, 0) }, { name: 'target', kind: 'labels', codes: Int32Array.of(0, 0, 1, 2, 0) },
          { name: 'ligand_complex', kind: 'text', codes: Int32Array.of(1, 1, 0, 2, 1), texts: ['CCL5', 'MIF', ''] },
          { name: 'magnitude_rank', kind: 'numbers', values: Float64Array.of(1e-9, 0.25, NaN, 0.5, 1) }, { name: 'cells', kind: 'numbers', values: Int32Array.of(5, 4, 3, 2, 1) },
        ],
      },
    },
  ];
  assert.deepEqual([...new Set(elements.map(element => element.slot))].sort(), [...ELEMENT_SLOT_NAMES].sort(), 'an element of every slot the store keeps');
  assert.deepEqual([...new Set(elements.flatMap(element => Object.keys(ELEMENT_FORMS).filter(form => form in element)))].sort(), Object.keys(ELEMENT_FORMS).sort(), 'an element of every form');
  const recipe = recipeOf('everything', { scope: { cells: null, n } });
  const first = open();
  const { id, record, stored } = await make(first, recipe, elements);

  assert.equal(record.kind, 'computed');
  assert.equal(record.byReference, true);
  assert.equal(record.persist, true);
  assert.equal(record.format, KEPT_CODE_FINGERPRINTS.computed);
  assert.equal(record.code, CODE, 'the code it was claimed by');
  assert.deepEqual(record.recipe, recipe);
  assert.equal(record.rank, 1, 'a result with a final element is not the first to go');
  assert.deepEqual(record.cost, { ms: 40 });
  assert.deepEqual(record.elements, stored);
  assert.deepEqual(stored.map(element => element.role), elements.map(element => element.role));
  for (const element of stored) assert.match(element.digest, /^[0-9a-f]{64}$/);
  assert.equal(new Set(stored.map(element => element.digest)).size, stored.length);

  // What a list or a legend needs of each element, without its bytes.
  const about = Object.fromEntries(stored.map(element => [`${element.slot}/${element.key}`, element.about]));
  assert.deepEqual(about['obs/leiden'], { encoding: 'categorical', dtype: '|i1', shape: [n], categories: ['0', '1', '2'], ordered: false, sizes: [250, 250, 250], missing: 250 });
  assert.deepEqual(about['obs/dpt_pseudotime'], { encoding: 'array', dtype: '<f4', shape: [n], range: [0, Math.fround((n - 1) / n)], missing: 1 });
  assert.deepEqual(about['obsm/X_umap'], { encoding: 'array', dtype: '<f4', shape: [n, 2] });
  assert.deepEqual(about['obsp/connectivities'], { encoding: 'csr_matrix', dtype: '<f4', shape: [4, 4], nnz: 4 });
  assert.deepEqual(about['uns/note'], { encoding: 'dict', value: { resolution: 1, words: ['a', 'b'], covariate: null } }, 'a value that is JSON alone is said whole');
  assert.deepEqual(about['uns/paga'], { encoding: 'dict', groups: 'leiden', categories: ['0', '1', '2'] }, 'a value by a labeling says which, and its categories in order');
  assert.deepEqual(about['obsm/palantir_fate_probabilities'], { encoding: 'dataframe', dtype: '<f4', shape: [n, 3], columns: ['Alpha', 'Beta cells', 'Delta'] }, 'a frame lists its columns while its bytes are gone');
  assert.deepEqual(about['layers/decontXcounts'].value, { of: { slot: 'layers', key: 'counts' }, share: 'decontX_contamination', groups: 'decontX_clusters', ratio: 'decontX_ratio' }, 'a matrix made of another says of which, and by what');
  assert.deepEqual(about['uns/iroot'], { encoding: 'numeric-scalar', value: 977 }, 'a cell is said whole: it is placed while its result is not here');
  assert.deepEqual(about['uns/palantir_waypoints'], { encoding: 'string-array', shape: [4] });
  assert.deepEqual(about['uns/liana_res'], {
    encoding: 'dataframe', shape: [5, 5], columns: ['source', 'target', 'ligand_complex', 'magnitude_rank', 'cells'], dtypes: [null, null, null, '<f8', '<i4'],
    labels: ['source', 'target'], groups: 'leiden', categories: ['0', '1', '2'],
  }, 'a table lists its columns, which of them name the categories it is by, and those');
  assert.deepEqual(stored.map(element => element.form), elements.map(element => Object.keys(ELEMENT_FORMS).find(form => form in element)), 'each element is listed with the form it was given as');

  // A later visit: another store over the same storage finds the record and reads every element.
  await first.close();
  const later = open(FILE, 'tab-2:b');
  const found = await later.claim(id, CODE);
  assert.deepEqual({ ...found.record, used: 0 }, { ...record, used: 0 });
  assert.deepEqual({ ...await catalog.byPath(record.path), used: 0 }, { ...record, used: 0 });
  const opened = await later.open(id);
  const { root } = opened;
  t.after(() => root.close?.());
  assert.deepEqual(await nodeOf(root, 'obs', 'leiden', 'codes').read(), Int8Array.from({ length: n }, (_, i) => (i % 4) - 1), 'codes at the width their categories take');
  assert.deepEqual(Array.from(await nodeOf(root, 'obs', 'leiden', 'categories').read()), ['0', '1', '2']);
  assert.equal(nodeOf(root, 'obs', 'stage').attrs.ordered, true);
  assert.deepEqual(await nodeOf(root, 'obsm', 'X_umap').read(), elements[8].array.values);
  assert.deepEqual(nodeOf(root, 'obsm', 'X_umap').shape, [n, 2]);
  assert.deepEqual(await nodeOf(root, 'mod', 'rna', 'varm', 'PCs').read(), elements[9].array.values);
  assert.deepEqual(await nodeOf(root, 'obsp', 'connectivities', 'data').read(), Float32Array.of(0.5, 0.5, 1, 1));
  assert.deepEqual(nodeOf(root, 'obsp', 'connectivities').attrs.shape, [4, 4]);
  assert.equal(nodeOf(root, 'obsp', 'connectivities').attrs['encoding-type'], 'csr_matrix');
  assert.equal(nodeOf(root, 'obs', 'batch_size').attrs['encoding-type'], 'nullable-integer');
  assert.equal(nodeOf(root, 'uns').attrs['encoding-type'], 'dict');
  assert.deepEqual(nodeOf(root, 'uns', 'note', 'covariate').attrs, { 'encoding-type': 'null', 'encoding-version': '0.1.0' }, 'a null leaf is anndata\'s null element');
  // A frame is its rows with its column names beside them; a cell and cells are original positions.
  assert.deepEqual(await nodeOf(root, 'obsm', 'palantir_fate_probabilities').read(), elements[16].frame.values);
  assert.deepEqual(nodeOf(root, 'obsm', 'palantir_fate_probabilities').attrs.columns, ['Alpha', 'Beta cells', 'Delta']);
  assert.equal(Number(await nodeOf(root, 'uns', 'iroot').read()), 977);
  assert.deepEqual(await nodeOf(root, 'uns', 'palantir_waypoints').read(), Uint32Array.of(40, 3, 999, 512), 'positions as the unsigned integers every original position is, in their own order');

  // Each element whole, as it was given, and stored again from what was read: the same digest, so the same element.
  const again = open(OTHER_FILE, 'tab-2:b');
  const claim = await again.claim(await idOf(recipeOf('again')), CODE);
  const given = new Map(elements.map(element => [`${element.modality ?? ''}:${element.slot}/${element.key}`, element]));
  for (const element of stored) {
    const read = await later.read(id, element);
    for (const part of Object.values(read.parts)) assert.ok(ArrayBuffer.isView(part));
    const spec = specOfRead(element, read);
    const { slot, key, modality, role, ...held } = given.get(`${element.modality ?? ''}:${element.slot}/${element.key}`);
    const form = Object.keys(held)[0];
    if (form === 'column' || form === 'array' || form === 'frame') {
      assert.deepEqual(Object.keys(spec[form]).sort(), Object.keys(held[form]).sort(), `${slot}/${key}: read as the ${form} it was given`);
      assert.deepEqual(Array.from(spec[form].values ?? spec[form].codes, Number), Array.from(held[form].values ?? held[form].codes, Number), `${slot}/${key}: its values`);
    }
    if (form === 'frame') assert.deepEqual(spec.frame.columns, held.frame.columns, `${slot}/${key}: its columns`);
    if (form === 'cell') assert.equal(spec.cell, held.cell, `${slot}/${key}: its cell`);
    if (form === 'cells') assert.deepEqual(Array.from(spec.cells), Array.from(held.cells), `${slot}/${key}: its cells, in their order`);
    if (form === 'table') {
      const plain = table => table.columns.map(({ values = [], codes = [], ...column }) => ({ ...column, held: Array.from([...values, ...codes], Number) }));
      assert.deepEqual(plain(spec.table), plain(held.table), `${slot}/${key}: its columns, in their order`);
    }
    assert.deepEqual(spec.labeling, held.labeling, `${slot}/${key}: the labeling it is by, or none`);
    if (form === 'value' && slot === 'uns' && key === 'note') assert.deepEqual(spec.value, held.value, `${slot}/${key}: its value whole, its null leaf null`);
    const second = await again.put(claim.write, spec);
    assert.equal(second.digest, element.digest, `${element.slot}/${element.key} read and stored again`);
    assert.equal(second.bytes, element.bytes);
  }
  await again.abort(claim.write);

  const wrong = await later.read(id, { slot: 'obs', key: 'absent' }).catch(error => error);
  assert.match(wrong.message, /no obs\['absent'\]/);
});

/**
 * What a kept result takes in the storage, read from where it is kept: its file (none when its blob is kept with
 * its entries), the blob kept with them, every document and small array of them, and its blob's page checksums.
 */
async function storedBytes({ disk, catalog }, record) {
  const kept = await catalog.entries(record.fileKey, record.id, record.code);
  const file = record.inline === true ? 0 : statSync(path.join(disk.root, record.path)).size;
  const inline = record.inline === true ? kept.inline.length : 0;
  const entries = Object.values(kept.entries).reduce((sum, entry) => sum + (entry.bytes?.length ?? 0), 0);
  return file + inline + entries + kept.sums.byteLength;
}

test('an array has one digest however it arrives and wherever its bytes are kept, and its result counts every byte kept of it', async t => {
  const held = storage(t);
  const { open, files } = held;
  const rows = 40_000;
  const width = 9;
  const values = Float32Array.from({ length: rows * width }, (_, i) => Math.sin(i));
  const codes = Int32Array.from({ length: rows }, (_, i) => i % 300);
  const categories = Array.from({ length: 300 }, (_, i) => `c${i}`);
  const sparse = { indptr: range(Int32Array, 5, 0, 2), indices: Int32Array.of(1, 2, 0, 3, 0, 3, 1, 2), data: Float32Array.of(1, 2, 3, 4, 5, 6, 7, 8) };
  const specs = how => [
    { slot: 'obsm', key: 'X_pca', role: 'intermediate', array: { values: how(values, 'f32', width), shape: [rows, width] } },
    { slot: 'obs', key: 'clusters', role: 'final', column: { kind: 'categorical', codes: how(codes, 'i32'), categories, ordered: false } },
    { slot: 'obsp', key: 'distances', role: 'intermediate', sparse: { format: 'csr', shape: [4, 4], indptr: how(sparse.indptr, 'i32'), indices: how(sparse.indices, 'i32'), data: how(sparse.data, 'f32') } },
  ];
  const sends = [];
  const over = rowsAPiece => (array, type, row = 1) => {
    const { handoff, sent } = ported(array, type, row, rowsAPiece);
    sends.push(sent);
    return handoff;
  };
  const ways = {
    'in hand': array => array,
    'a port, three rows a piece': over(3),
    'a port, pieces that end inside a page': over(1021),
    'a port, one piece': over(rows),
  };
  const digests = {};
  let n = 0;
  for (const [name, how] of Object.entries(ways)) {
    // Each a result of its own of the same dataset: a file each (the array is past what a record holds).
    const { record } = await make(open(FILE, `tab-${n++}:x`), recipeOf('pca', { seed: n }), specs(how));
    digests[name] = record.elements.map(element => element.digest);
    assert.deepEqual(record.elements.map(element => element.about.dtype), ['<f4', '<i2', '<f4'], name);
    assert.equal(record.inline, undefined, `${name}: a result of megabytes is a file`);
    assert.equal(record.bytes, await storedBytes(held, record), `${name}: what it takes`);
  }
  await Promise.all(sends);
  for (const name of Object.keys(ways)) assert.deepEqual(digests[name], digests['in hand'], name);
  const kept = files();
  assert.equal(kept.length, Object.keys(ways).length, 'one file a result');
  assert.ok(kept.every(name => /^[0-9a-f]{24}-local\/[0-9a-f]{32}\.bin$/.test(name)), kept.join(' '));

  // The same arrays in a result small enough to be kept with its record, and in memory (a realm without storage).
  const small = values.subarray(0, 900 * width);
  const smallSpec = how => [{ slot: 'obsm', key: 'X_pca', role: 'final', array: { values: how(small, 'f32', width), shape: [900, width] } }];
  const inline = await make(open(OTHER_FILE), recipeOf('small'), smallSpec(array => array));
  assert.equal(inline.record.inline, true);
  assert.ok(inline.record.bytes < INLINE_RESULT_BYTES);
  assert.equal(inline.record.bytes, await storedBytes(held, inline.record), 'a result kept with its record: what it takes');
  assert.equal(files().length, kept.length, 'a small result takes no file');
  const bare = createComputedStore({ identity: OTHER_FILE, opening: 'tab-9:z', environment: {} });
  const inMemory = await make(bare, recipeOf('small'), smallSpec(over(7)));
  await Promise.all(sends);
  assert.equal(inMemory.record.memory, true);
  assert.equal(inMemory.record.path, null);
  assert.equal(inMemory.stored[0].digest, inline.stored[0].digest);
  await bare.close();
});

test('a frame is kept column after column in blocks: read whole as it was given however it arrived, and one column of hundreds read alone', async t => {
  const { open } = storage(t);
  const [rows, width] = [9_001, 300];
  const values = Float32Array.from({ length: rows * width }, (_, i) => Math.fround(Math.sin(i)));
  const columns = Array.from({ length: width }, (_, i) => `TF${i}`);
  const frameOf = (array, shape, names) => [{ slot: 'obsm', key: 'collectri_ulm', role: 'final', frame: { values: array, shape, columns: names } }];
  const digests = [];
  const later = open(FILE, 'tab-b:1');
  // In hand, in pieces of whole rows, and in pieces that end inside a row, of less than one and of many (a run cuts
  // what it hands over by its bytes: how wide a table is only the run says).
  for (const [seed, [row, rowsAPiece]] of [[width, null], [width, 7], [width, 4096], [width, rows], [1, 211], [1, 2 ** 20]].entries()) {
    const { handoff, sent } = rowsAPiece === null ? { handoff: values, sent: null } : ported(values, 'f32', row, rowsAPiece);
    const { id, stored: [element] } = await make(open(), recipeOf('ulm', { seed }), frameOf(handoff, [rows, width], columns));
    await sent;
    digests.push(element.digest);
    const { parts, literals } = await later.read(id, element);
    assert.deepEqual(literals, { form: 'frame', shape: [rows, width], columns });
    assert.ok(parts.values.every((value, i) => value === values[i]), `${rowsAPiece} × ${row} a piece: its rows`);
    const { root } = await later.open(id);
    const node = nodeOf(root, 'obsm', 'collectri_ulm');
    for (const column of [0, 217, width - 1]) {
      let bytes = 0;
      const read = await node.read([[0, rows], [column, column + 1]], { activity: { decoded: (_, count) => { bytes += count; } } });
      assert.ok(read.every((value, row) => value === values[row * width + column]), `column ${column}`);
      assert.equal(bytes, rows * 4, `column ${column}: its own bytes alone are read, of ${values.byteLength}`);
    }
    // Rows that lie in two blocks, some columns of them.
    const some = await node.read([[4090, 4100], [5, 8]]);
    assert.deepEqual([...some], Array.from({ length: 30 }, (_, i) => values[(4090 + Math.floor(i / 3)) * width + 5 + (i % 3)]));
  }
  assert.equal(new Set(digests).size, 1, 'one digest however its rows arrived');
  // A frame of no column (no terminal state found), and one held with its record.
  const none = await make(open(), recipeOf('none'), frameOf(new Float32Array(0), [5, 0], []));
  assert.deepEqual((await later.read(none.id, none.stored[0])).literals, { form: 'frame', shape: [5, 0], columns: [] });
  const few = await make(open(), recipeOf('few'), frameOf(Int16Array.of(1, 2, 3, 4, 5, 6), [3, 2], ['a', 'b']));
  assert.deepEqual((await later.read(few.id, few.stored[0])).parts.values, Int16Array.of(1, 2, 3, 4, 5, 6));
});

test('a table is read by its columns and rows: some columns of a run of rows, and no other page of the file', async t => {
  const { open, disk } = storage(t);
  const store = open();
  const rows = 600_000;
  const texts = Array.from({ length: 300 }, (_, at) => `L${at}`);
  const table = {
    columns: [
      { name: 'source', kind: 'labels', codes: Int32Array.from({ length: rows }, (_, row) => row % 3) },
      { name: 'ligand', kind: 'text', codes: Int32Array.from({ length: rows }, (_, row) => row % 300), texts },
      { name: 'rank', kind: 'numbers', values: Float32Array.from({ length: rows }, (_, row) => row) },
      { name: 'score', kind: 'numbers', values: Float32Array.from({ length: rows }, (_, row) => -row) },
    ],
  };
  const element = { slot: 'uns', key: 'liana_res' };
  const labeling = { key: 'cell_type', categories: ['T', 'B', 'NK'] };
  const { id, record } = await make(store, recipeOf('table'), [{ ...element, role: 'final', table, labeling }]);
  // A page no read below asks for is damaged: a read that met it would refuse.
  const file = openSync(path.join(disk.root, record.path), 'r+');
  writeSync(file, Uint8Array.of(255), 0, 1, 40);
  closeSync(file);
  const some = specOfRead({ ...element, role: 'final' }, await store.read(id, element, { columns: ['rank', 'ligand', 'source'], rows: [400_000, 400_003] }));
  assert.deepEqual(some.table.columns.map(({ name, kind }) => [name, kind]), [['rank', 'numbers'], ['ligand', 'text'], ['source', 'labels']], 'the columns asked for, in that order');
  assert.deepEqual(Array.from(some.table.columns[0].values), [400_000, 400_001, 400_002]);
  assert.deepEqual(Array.from(some.table.columns[1].codes, code => some.table.columns[1].texts[code]), ['L100', 'L101', 'L102']);
  assert.deepEqual(Array.from(some.table.columns[2].codes, code => some.labeling.categories[code]), ['B', 'NK', 'T'], 'the categories it is by come with a column of them');
  const numbers = specOfRead({ ...element, role: 'final' }, await store.read(id, element, { columns: ['score'] }));
  assert.equal(numbers.table.columns[0].values.length, rows, 'every row of a column where none are said');
  assert.equal(numbers.labeling, undefined, 'numbers alone are by no labeling');
  await assert.rejects(store.read(id, element, { columns: ['magnitude'] }), { code: 'computed-table-column-asked' });
  await assert.rejects(store.read(id, element, { rows: [0, rows + 1] }), { code: 'computed-table-rows-asked' });
  await assert.rejects(store.read(id, element, { columns: ['source'], rows: [0, 3] }), error => notMadeOf(error) !== null, 'the damaged page is the first of the first column');
  const { id: other } = await make(store, recipeOf('column'), [{ slot: 'obs', key: 'x', role: 'final', column: { kind: 'numbers', values: new Float32Array(3) } }]);
  await assert.rejects(store.read(other, { slot: 'obs', key: 'x' }, { rows: [0, 1] }), { code: 'computed-read-table-only' });
});

test('an array two elements of a result are made of crosses once and is kept once, and each reads as if it had its own', async t => {
  const held = storage(t);
  const cells = 9000;
  const sparse = {
    indptr: range(Int32Array, cells + 1, 0, 3), indices: Int32Array.from({ length: 3 * cells }, (_, edge) => (edge * 7) % cells),
    ones: new Float32Array(3 * cells).fill(1), lengths: Float32Array.from({ length: 3 * cells }, (_, edge) => edge / 3),
  };
  const graphs = ({ indptr, indices, ones, lengths }) => Object.entries({ connectivities: ones, distances: lengths })
    .map(([key, data]) => ({ slot: 'obsp', key, role: 'final', sparse: { format: 'csr', shape: [cells, cells], indptr, indices, data } }));
  const sent = [];
  const over = Object.fromEntries(Object.entries(sparse).map(([name, array]) => {
    const made = ported(array, array instanceof Int32Array ? 'i32' : 'f32', 1, 4096);
    sent.push(made.sent);
    return [name, made.handoff];
  }));
  const apart = await make(held.open(FILE), recipeOf('apart'), graphs(sparse));
  const store = held.open(FILE, 'tab-2:x');
  const shared = await make(store, recipeOf('shared'), sharingArrays(graphs(over)));
  await Promise.all(sent);
  assert.deepEqual(shared.record.elements.map(({ digest, bytes }) => ({ digest, bytes })), apart.record.elements.map(({ digest, bytes }) => ({ digest, bytes })), 'each is what it would be alone');
  assert.equal(shared.record.bytes, await storedBytes(held, shared.record));
  assert.ok(apart.record.bytes - shared.record.bytes >= sparse.indptr.byteLength + sparse.indices.byteLength - 2 * 16384, 'the rows and columns are laid down once');
  for (const [key, data] of [['connectivities', sparse.ones], ['distances', sparse.lengths]]) {
    const { parts } = await store.read(shared.record.id, { slot: 'obsp', key }, { code: CODE });
    assert.deepEqual(parts, { indptr: sparse.indptr, indices: sparse.indices, data }, key);
  }

  const claim = await store.claim(await idOf(recipeOf('nothing yet')), CODE);
  const [, unmade] = sharingArrays(graphs({ ...sparse, indptr: { type: 'i32', length: cells + 1, row: 1, port: new MessageChannel().port2 } }));
  await assert.rejects(store.put(claim.write, unmade), { code: 'computed-array-not-stored' });
  await store.abort(claim.write);
});

test('a handoff states an upper bound: what was made is what is stored', async t => {
  const { open } = storage(t);
  const store = open();
  const made = Int32Array.of(4, 5, 6, 7, 8);
  const { handoff, sent } = ported(made, 'i32', 1, 2, 64);
  const claim = await store.claim(await idOf(recipeOf('bounded')), CODE);
  const element = await store.put(claim.write, { slot: 'obs', key: 'order', role: 'final', column: { kind: 'numbers', values: handoff } });
  await sent;
  assert.deepEqual(element.about.shape, [5]);
  // A matrix whose rows did not all arrive is not what its shape says: refused.
  const short = ported(Float32Array.of(1, 2, 3, 4), 'f32', 2, 1, 8);
  await assert.rejects(store.put(claim.write, { slot: 'obsm', key: 'X_short', role: 'final', array: { values: short.handoff, shape: [4, 2] } }), { code: 'computed-values-shape' });
  await short.sent;
  // An element that failed part-way left bytes in the result: nothing more is stored in it, and it is not finished.
  await assert.rejects(store.put(claim.write, { slot: 'obs', key: 'later', role: 'final', column: { kind: 'numbers', values: Float32Array.of(1) } }), { code: 'computed-element-failed' });
  await assert.rejects(store.finish(claim.write, { recipe: recipeOf('bounded'), method: 'bounded' }), { code: 'computed-element-failed' });
  await store.abort(claim.write);
});

test('a modality\'s own element is kept under the modality in every slot but a graph\'s, and an element of raw\'s genes under raw', async t => {
  const { open } = storage(t);
  const store = open();
  const n = 6;
  const elements = [
    { slot: 'obs', key: 'total_counts', modality: 'rna', role: 'final', column: { kind: 'numbers', values: range(Float32Array, n, 10) } },
    { slot: 'obsm', key: 'X_pca', modality: 'rna', role: 'intermediate', array: { values: range(Float32Array, n * 2), shape: [n, 2] } },
    { slot: 'uns', key: 'pca', modality: 'rna', role: 'intermediate', value: { params: { zero_center: true }, variance: { $array: Float32Array.of(2, 1) } } },
    { slot: 'raw.var', key: 'highly_variable', role: 'final', column: { kind: 'booleans', values: Uint8Array.of(1, 0, 0, 1, 1) } },
    { slot: 'raw.varm', key: 'PCs', role: 'intermediate', array: { values: range(Float32Array, 5 * 2), shape: [5, 2] } },
  ];
  const { id, stored } = await make(store, recipeOf('placed', { scope: { cells: null, n } }), elements);
  assert.deepEqual(stored.map(({ slot, key, modality }) => [slot, key, modality]), elements.map(({ slot, key, modality = null }) => [slot, key, modality]));
  const { root } = await store.open(id);
  t.after(() => root.close?.());
  assert.deepEqual(await nodeOf(root, 'mod', 'rna', 'obs', 'total_counts').read(), elements[0].column.values);
  assert.deepEqual(nodeOf(root, 'mod', 'rna', 'obsm', 'X_pca').shape, [n, 2]);
  assert.deepEqual(await nodeOf(root, 'mod', 'rna', 'uns', 'pca', 'variance').read(), Float32Array.of(2, 1));
  assert.deepEqual(Array.from(await nodeOf(root, 'raw', 'var', 'highly_variable').read(), Number), [1, 0, 0, 1, 1]);
  assert.deepEqual(await nodeOf(root, 'raw', 'varm', 'PCs').read(), elements[4].array.values);
  assert.equal(root.has('obs/total_counts'), false, 'a modality\'s column is not the dataset\'s');
});

test('an element that is not what its slot holds is refused before a byte is written', async t => {
  const { open, files } = storage(t);
  const store = open();
  const claim = await store.claim(await idOf(recipeOf('refusals')), CODE);
  const refuse = (spec, expected) => assert.rejects(store.put(claim.write, spec), expected);
  await refuse({ slot: 'varp', key: 'x', role: 'final', array: { values: new Float32Array(2), shape: [1, 2] } }, { code: 'element-slot' });
  await refuse({ slot: 'obs', key: 'a/b', role: 'final', column: { kind: 'numbers', values: new Float32Array(2) } }, { code: 'store-name-path' });
  await refuse({ slot: 'obs', key: 'x', role: 'kept', column: { kind: 'numbers', values: new Float32Array(2) } }, { code: 'computed-role' });
  await refuse({ slot: 'obs', key: 'x', role: 'final', array: { values: new Float32Array(2), shape: [1, 2] } }, { code: 'computed-one-form' });
  await refuse({ slot: 'obsp', key: 'x', modality: 'rna', role: 'final', sparse: { format: 'csr', shape: [1, 1], indptr: Int32Array.of(0, 0), indices: new Int32Array(0), data: new Float32Array(0) } }, { code: 'computed-dataset-slot' });
  await refuse({ slot: 'raw.var', key: 'x', role: 'final', array: { values: new Float32Array(2), shape: [2, 1] } }, { code: 'computed-one-form' });
  await refuse({ slot: 'obs', key: 'x', role: 'final', column: { kind: 'categorical', codes: Float32Array.of(0, 1), categories: ['a', 'b'], ordered: false } }, { code: 'computed-whole-numbers' });
  await refuse({ slot: 'obs', key: 'x', role: 'final', column: { kind: 'categorical', codes: Int32Array.of(0), categories: ['a', 'a'], ordered: false } }, { code: 'computed-category-twice' });
  await refuse({ slot: 'obs', key: 'x', role: 'final', column: { kind: 'numbers', values: new BigInt64Array(2) } }, { code: 'computed-64-bit' });
  await refuse({ slot: 'obsm', key: 'x', role: 'final', array: { values: new Float32Array(3), shape: [2, 2] } }, { code: 'computed-values-shape' });
  await refuse({ slot: 'obsp', key: 'x', role: 'final', sparse: { format: 'coo', shape: [2, 2], indptr: Int32Array.of(0, 0, 0), indices: new Int32Array(0), data: new Float32Array(0) } }, { code: 'computed-sparse-format' });
  await refuse({ slot: 'obsp', key: 'x', role: 'final', sparse: { format: 'csr', shape: [2, 2], indptr: Int32Array.of(0, 0), indices: new Int32Array(0), data: new Float32Array(0) } }, { code: 'computed-sparse-pointers' });
  await refuse({ slot: 'uns', key: 'x', role: 'final', value: null }, { code: 'computed-value-missing' });
  // A slot of several forms takes one of them, given once; a frame names each column once, none its index's.
  await refuse({ slot: 'obs', key: 'x', role: 'final', frame: { values: new Float32Array(2), shape: [2, 1], columns: ['a'] } }, { code: 'computed-one-form' });
  await refuse({ slot: 'obsm', key: 'x', role: 'final', cell: 3 }, { code: 'computed-one-form' });
  await refuse({ slot: 'uns', key: 'x', role: 'final', value: 3, cell: 3 }, { code: 'computed-one-form' });
  await refuse({ slot: 'obsm', key: 'x', role: 'final', frame: { values: new Float32Array(4), shape: [2, 2], columns: ['a'] } }, { code: 'computed-frame-columns' });
  await refuse({ slot: 'obsm', key: 'x', role: 'final', frame: { values: new Float32Array(4), shape: [2, 2], columns: ['Beta', 'beta'] } }, { code: 'store-names-too-alike' });
  await refuse({ slot: 'obsm', key: 'x', role: 'final', frame: { values: new Float32Array(4), shape: [2, 2], columns: ['_index', 'b'] } }, { code: 'computed-frame-index-name' });
  await refuse({ slot: 'varm', key: 'x', role: 'final', frame: { values: new Float32Array(4), shape: [2, 2], columns: ['a/b', 'c'] } }, { code: 'store-name-path' });
  await refuse({ slot: 'varm', key: 'x', role: 'final', frame: { values: new Float32Array(3), shape: [2, 2], columns: ['a', 'b'] } }, { code: 'computed-values-shape' });
  await refuse({ slot: 'uns', key: 'x', role: 'final', cell: -1 }, { code: 'computed-cell-position' });
  await refuse({ slot: 'uns', key: 'x', role: 'final', cell: 2.5 }, { code: 'computed-cell-position' });
  await refuse({ slot: 'uns', key: 'x', role: 'final', cells: Float32Array.of(1, 2) }, { code: 'computed-whole-numbers' });
  // A matrix is made of X or a layer, by three elements it names.
  const made = { of: { slot: 'X', key: null }, share: 'a', groups: 'b', ratio: 'c' };
  await refuse({ slot: 'layers', key: 'x', role: 'final', array: { values: new Float32Array(2), shape: [1, 2] } }, { code: 'computed-one-form' });
  await refuse({ slot: 'layers', key: 'x', role: 'final', matrix: { ...made, of: { slot: 'raw', key: null } } }, { code: 'computed-matrix-axis' });
  await refuse({ slot: 'layers', key: 'x', role: 'final', matrix: { of: made.of, share: 'a', groups: 'b' } }, { code: 'computed-matrix-parts' });
  // A part no element keeps is refused, never dropped.
  await refuse({ slot: 'uns', key: 'x', role: 'final', value: [1, 2], categories: ['0', '1'] }, { code: 'computed-part-unknown' });
  // Only a value is by the categories of a labeling: an obs key, and its categories as text, each once.
  const by = { key: 'leiden', categories: ['0', '1'] };
  await refuse({ slot: 'uns', key: 'x', role: 'final', cell: 3, labeling: by }, { code: 'computed-labeling-form' });
  await refuse({ slot: 'uns', key: 'x', role: 'final', value: [1, 2], labeling: { ...by, key: '' } }, { code: 'computed-labeling-key' });
  await refuse({ slot: 'uns', key: 'x', role: 'final', value: [1, 2], labeling: { ...by, categories: [0, 1] } }, { code: 'computed-labeling-categories-text' });
  await refuse({ slot: 'uns', key: 'x', role: 'final', value: [1, 2], labeling: { ...by, categories: ['0', '0'] } }, { code: 'computed-labeling-category-twice' });
  // A table: columns of a kind, each named as a frame's, text each once, by a labeling exactly when a column names its categories.
  const table = columns => ({ slot: 'uns', key: 'x', role: 'final', table: { columns } });
  const source = { name: 'source', kind: 'labels', codes: Int32Array.of(0, 1) };
  const ligand = { name: 'ligand', kind: 'text', codes: Int32Array.of(0, 1), texts: ['a', 'b'] };
  await refuse({ ...table([ligand]), slot: 'obsm' }, { code: 'computed-one-form' });
  await refuse(table([]), { code: 'computed-table-columns' });
  await refuse(table([{ ...ligand, kind: 'categorical' }]), { code: 'computed-table-column-kind' });
  await refuse(table([ligand, { ...ligand, name: 'Ligand' }]), { code: 'store-names-too-alike' });
  await refuse(table([{ ...ligand, name: 'a/b' }]), { code: 'store-name-path' });
  await refuse(table([{ ...ligand, codes: Float32Array.of(0, 1) }]), { code: 'computed-whole-numbers' });
  await refuse(table([{ ...ligand, texts: ['a', null] }]), { code: 'computed-table-texts' });
  await refuse(table([{ ...ligand, texts: ['a', 'a'] }]), { code: 'computed-table-text-twice' });
  await refuse(table([source]), { code: 'computed-table-labeling' });
  await refuse({ ...table([ligand]), labeling: by }, { code: 'computed-table-labeling' });
  // An element is stored once a result.
  await store.put(claim.write, { slot: 'obs', key: 'x', role: 'final', column: { kind: 'numbers', values: new Float32Array(2) } });
  await refuse({ slot: 'obs', key: 'x', role: 'final', column: { kind: 'numbers', values: new Float32Array(2) } }, { code: 'computed-element-twice' });
  await assert.rejects(store.claim('not-a-hash', CODE), { code: 'computed-result-id' });
  await store.abort(claim.write);
  await assert.rejects(store.put(claim.write, { slot: 'obs', key: 'y', role: 'final', column: { kind: 'numbers', values: new Float32Array(2) } }), { code: 'computed-write-ended' });
  // A code no category names is met as the codes pass: said, and its result stops there.
  const second = await store.claim(await idOf(recipeOf('codes')), CODE);
  await assert.rejects(store.put(second.write, { slot: 'obs', key: 'x', role: 'final', column: { kind: 'categorical', codes: Int32Array.of(0, 2), categories: ['a', 'b'], ordered: false } }), { code: 'computed-code-outside' });
  await store.abort(second.write);
  // So is a cell named by a number that is no original position.
  const third = await store.claim(await idOf(recipeOf('cells')), CODE);
  await assert.rejects(store.put(third.write, { slot: 'uns', key: 'x', role: 'final', cells: Int32Array.of(4, -2) }), { code: 'computed-cell-position' });
  await store.abort(third.write);
  // And a table's columns of other lengths, and a row that names no text: told as they are stored.
  for (const [columns, code] of [
    [[source, { name: 'rank', kind: 'numbers', values: new Float32Array(3) }], 'computed-table-rows'],
    [[source, { ...ligand, codes: Int32Array.of(0, -1) }], 'computed-table-text-missing'],
    [[{ ...source, codes: Int32Array.of(0, 2) }], 'computed-code-outside'],
  ]) {
    const claimed = await store.claim(await idOf(recipeOf(code)), CODE);
    await assert.rejects(store.put(claimed.write, { ...table(columns), labeling: by }), { code });
    await store.abort(claimed.write);
  }
  assert.deepEqual(files(), []);
});

test('two tabs asked for one result make it once: the second waits and is answered the first one\'s record', async t => {
  const { open, catalog, files } = storage(t);
  const [a, b] = [open(FILE, 'tab-1:a'), open(FILE, 'tab-2:b')];
  const recipe = recipeOf('leiden');
  const id = await idOf(recipe);
  const first = await a.claim(id, CODE);
  let second = null;
  const waiting = b.claim(id, CODE).then(answer => (second = answer));
  // The first writes while the second waits for it.
  await a.put(first.write, { slot: 'obs', key: 'leiden', role: 'final', column: { kind: 'numbers', values: range(Float32Array, 300_000) } });
  assert.equal(second, null, 'the second tab waits while the first writes');
  assert.deepEqual((await catalog.pending()).map(intent => intent.op), ['write'], 'what is being written is an intent until it is whole');
  const record = await a.finish(first.write, { recipe, method: 'leiden' });
  await waiting;
  assert.deepEqual(second, { record });
  assert.deepEqual(await catalog.pending(), []);
  assert.equal(files().length, 1);

  // A write that stops leaves nothing, and whoever waited for it writes the result itself.
  const other = await idOf(recipeOf('louvain'));
  const stopped = await a.claim(other, CODE);
  await a.put(stopped.write, { slot: 'obs', key: 'louvain', role: 'final', column: { kind: 'numbers', values: range(Float32Array, 300_000) } });
  const after = b.claim(other, CODE);
  await a.abort(stopped.write);
  const taken = await after;
  assert.ok('write' in taken);
  await b.abort(taken.write);
  assert.equal(files().length, 1);
  assert.deepEqual(await catalog.pending(), []);
  assert.equal(await b.record(other), null);
});

test('a write the browser refuses makes room and is made once more', async t => {
  const { open, catalog, disk, environment, files } = storage(t);
  const big = () => range(Float32Array, 600_000);
  // A result nothing refers to, of another file, no tab holding it.
  const old = open(OTHER_FILE);
  const stale = await make(old, recipeOf('old'), [{ slot: 'obsm', key: 'X_old', role: 'final', array: { values: big(), shape: [300_000, 2] } }]);
  await old.close();
  assert.equal(files().length, 1);
  // The storage holds one such result and no more, and its estimate does not say so: the write itself is refused.
  disk.setQuota(3_000_000);
  environment.navigator.storage.estimate = async () => ({ quota: 1e12, usage: 0 });
  const store = open();
  const { record } = await make(store, recipeOf('new'), [{ slot: 'obsm', key: 'X_new', role: 'final', array: { values: big(), shape: [300_000, 2] } }]);
  assert.equal(record.memory, undefined, 'the result is kept in the storage');
  assert.equal(await catalog.byPath(stale.record.path), null, 'what nothing referred to made room');
  assert.deepEqual(files(), [record.path.slice(COMPUTED_DIRECTORY.length + 1)]);
  const opened = await store.open(record.id);
  assert.deepEqual(await nodeOf(opened.root, 'obsm', 'X_new').read(), big());
});

test('a write refused twice keeps the result in memory for the tab, whole, and leaves nothing in the storage', async t => {
  const { open, catalog, disk, files } = storage(t);
  const store = open();
  const first = range(Float32Array, 200_000);
  const second = range(Float32Array, 400_000, 7);
  const recipe = recipeOf('umap');
  const id = await idOf(recipe);
  const claim = await store.claim(id, CODE);
  // The first megabyte fits; the storage is full before the second element is whole.
  disk.setQuota(1_600_000);
  await store.put(claim.write, { slot: 'obs', key: 'a', role: 'final', column: { kind: 'numbers', values: first } });
  const element = await store.put(claim.write, { slot: 'obsm', key: 'X_umap', role: 'final', array: { values: second, shape: [200_000, 2] } });
  const record = await store.finish(claim.write, { recipe, method: 'umap' });
  assert.equal(record.memory, true);
  assert.equal(record.noRoom, true);
  assert.equal(record.path, null);
  assert.equal(record.persist, false);
  assert.deepEqual(files(), [], 'what was written of it was read back and its file removed');
  assert.deepEqual(await catalog.list(), [], 'no record names bytes the storage does not hold');
  assert.deepEqual(await catalog.pending(), []);
  assert.deepEqual(await listComputedResults(disk.environment), []);

  // It is read like any other, and found by the tab that made it.
  assert.deepEqual(await store.claim(id, CODE), { record });
  const opened = await store.open(id);
  assert.deepEqual(await nodeOf(opened.root, 'obs', 'a').read(), first);
  assert.deepEqual(await nodeOf(opened.root, 'obsm', 'X_umap').read(), second);
  const read = await store.read(id, { slot: 'obsm', key: 'X_umap' });
  assert.deepEqual(read.parts.values, second);
  // The digest is the array's, wherever its bytes ended up.
  disk.setQuota(null);
  const kept = await make(open(OTHER_FILE), recipeOf('umap'), [{ slot: 'obsm', key: 'X_umap', role: 'final', array: { values: second, shape: [200_000, 2] } }]);
  assert.equal(kept.stored[0].digest, element.digest);

  // Another tab does not find it; it goes with the tab's store.
  assert.ok('write' in await open(FILE, 'tab-2:b').claim(id, CODE));
  await store.close();
});

test('a storage with no room to note a result keeps it in memory for the tab, whole, and says why; room made keeps it', async t => {
  const { open, catalog, environment, files } = storage(t);
  const full = () => new DOMException('', 'QuotaExceededError');
  const refuse = why => environment.indexedDB.refusePuts(why);
  const small = range(Float32Array, 200);
  const big = range(Float32Array, 400_000);
  const elements = values => [{ slot: 'obs', key: 'a', role: 'final', column: { kind: 'numbers', values } }];
  const store = open();
  for (const [size, values] of [['small', small], ['big', big]]) {
    for (const from of ['the first byte', 'its record']) {
      const what = `${size}, refused from ${from}`;
      const recipe = recipeOf(what);
      const id = await idOf(recipe);
      if (from === 'the first byte') refuse(full);
      const claim = await store.claim(id, CODE);
      for (const element of elements(values)) await store.put(claim.write, element);
      refuse(full);
      const record = await store.finish(claim.write, { recipe, method: 'umap' });
      refuse(() => null);
      assert.deepEqual([record.memory, record.noRoom, record.path, record.persist], [true, true, null, false], what);
      assert.deepEqual([files(), await catalog.list(), await catalog.pending()], [[], [], []], `${what}: nothing of it is left in the storage`);
      const opened = await store.open(id);
      assert.deepEqual(await nodeOf(opened.root, 'obs', 'a').read(), values, what);
      assert.deepEqual(await store.claim(id, CODE), { record }, what);
    }
  }
  // A result of another file that no tab holds and nothing refers to: once it is gone the write is made.
  const old = open(OTHER_FILE);
  const stale = await make(old, recipeOf('old'), elements(big));
  await old.close();
  refuse(() => (files().length > 0 ? full() : null));
  const { record } = await make(store, recipeOf('new'), elements(small));
  assert.deepEqual([record.memory, record.noRoom], [undefined, undefined]);
  assert.deepEqual((await catalog.list()).map(kept => kept.id), [record.id]);
  assert.equal(await catalog.byPath(stale.record.path), null);
  // So full that it does not even open the catalog.
  const shut = storage(t);
  shut.environment.indexedDB.refuseOpens(full);
  const later = shut.open();
  const { record: unseen } = await make(later, recipeOf('shut'), elements(big));
  assert.deepEqual([unseen.memory, unseen.noRoom, shut.files()], [true, true, []]);
  shut.environment.indexedDB.refuseOpens(() => null);
  assert.deepEqual([await shut.catalog.list(), await shut.catalog.pending()], [[], []]);
  const { record: seen } = await make(later, recipeOf('opened'), elements(big));
  assert.deepEqual([seen.memory, (await shut.catalog.list()).map(kept => kept.id)], [undefined, [seen.id]], 'the next result of the same dataset is kept once there is room');
});

test('a realm without storage keeps every result in memory, and reads it the same', async () => {
  const store = createComputedStore({ identity: FILE, opening: 'tab-1:a', environment: {} });
  const values = range(Float32Array, 500_000);
  const { id, record } = await make(store, recipeOf('umap'), [
    { slot: 'obsm', key: 'X_umap', role: 'final', array: { values, shape: [250_000, 2] } },
    { slot: 'obs', key: 'leiden', role: 'final', column: { kind: 'categorical', codes: Int32Array.of(0, 1, -1), categories: ['a', 'b'], ordered: false } },
  ]);
  assert.equal(record.memory, true);
  assert.equal(record.noRoom, undefined, 'no room was asked for');
  assert.deepEqual(await store.claim(id, CODE), { record });
  const opened = await store.open(id);
  assert.deepEqual(await nodeOf(opened.root, 'obsm', 'X_umap').read(), values);
  assert.deepEqual(await nodeOf(opened.root, 'obs', 'leiden', 'codes').read(), Int8Array.of(0, 1, -1));
  await store.close();
  await assert.rejects(store.claim(id, CODE), { code: 'computed-dataset-closed' });
  // A dataset without an identity is kept the same way.
  const anonymous = createComputedStore({ identity: null, opening: 'tab-1:b', environment: {} });
  assert.equal((await make(anonymous, recipeOf('x'), [{ slot: 'uns', key: 'x', role: 'final', value: 1 }])).record.memory, true);
  await anonymous.close();
});

/** The storage of `environment` answers nothing, and no more of it is waited for, until `answer()`. */
function silence(environment) {
  const { storage: files } = environment.navigator;
  const asked = files.getDirectory;
  const gate = Promise.withResolvers();
  files.getDirectory = async () => {
    await gate.promise;
    return asked();
  };
  storageWaitOf(environment).startFrom(0);
  return () => {
    files.getDirectory = asked;
    gate.resolve();
  };
}

test('a result made while the storage gives no answer waits in memory, and is kept as soon as it answers, whoever reads it meanwhile', async t => {
  const { open, catalog, environment, files } = storage(t);
  const answer = silence(environment);
  const settled = [];
  const store = open(FILE, 'tab-1:a', { onSettled: record => settled.push(record) });
  const elements = values => [{ slot: 'obs', key: 'a', role: 'final', column: { kind: 'numbers', values } }];
  const given = { small: range(Float32Array, 200), big: range(Float32Array, 700_000) };
  const made = {};
  for (const [name, values] of Object.entries(given)) {
    made[name] = await make(store, recipeOf(name), elements(values));
    const { memory, waits, noRoom, path: at, persist } = made[name].record;
    assert.deepEqual([memory, waits, noRoom, at, persist], [true, true, undefined, null, false], name);
  }
  assert.deepEqual([files(), settled], [[], []]);
  const opened = await store.open(made.big.id);
  const lines = [];
  const activity = { readFrom: place => lines.push(place) };
  assert.deepEqual(await nodeOf(opened.root, 'obs', 'a').read(undefined, { activity }), given.big);
  assert.deepEqual([...new Set(lines.splice(0))], ['this tab\'s memory']);

  answer();
  await until(() => settled.length === 2, 'both results are kept');
  assert.deepEqual((await catalog.list()).map(record => record.id).sort(), [made.small.id, made.big.id].sort());
  assert.equal(files().length, 1, 'the large one has a file');
  for (const [name, { id, record }] of Object.entries(made)) {
    const kept = settled.find(each => each.id === id);
    assert.deepEqual([kept.memory, kept.waits, kept.persist, kept.path === null], [undefined, undefined, true, false], name);
    assert.deepEqual([kept.elements, kept.bytes, kept.summary, kept.made], [record.elements, record.bytes, record.summary, record.made], name);
    assert.equal((await store.claim(id, CODE)).record?.path, kept.path);
  }
  // What was open goes on, from the file now; this tab holds it as any result it made.
  assert.deepEqual(await nodeOf(opened.root, 'obs', 'a').read(undefined, { activity }), given.big);
  assert.deepEqual([...new Set(lines)], ['this browser\'s storage']);
  const [big] = settled.filter(({ id }) => id === made.big.id);
  assert.deepEqual(await removeComputedResults([`${RESULT_ID}${big.path}`], environment), { removed: 0, held: 1 });
  assert.equal(files().length, 1, 'held here: not removed under what shows it');
  opened.root.close?.();
  await store.close();

  // A later visit finds both, whole.
  const later = open(FILE, 'tab-2:b');
  for (const [name, { id }] of Object.entries(made)) assert.deepEqual((await later.read(id, { slot: 'obs', key: 'a' })).parts.values, given[name], name);
});

test('one result made by two tabs while the storage is silent is kept once, and a run the storage answers during ends with its result kept', async t => {
  const { open, catalog, environment, files } = storage(t);
  const answer = silence(environment);
  const values = range(Float32Array, 700_000);
  const element = { slot: 'obs', key: 'a', role: 'final', column: { kind: 'numbers', values } };
  const settled = [];
  const tabs = ['tab-1:a', 'tab-2:b'].map(opening => open(FILE, opening, { onSettled: record => settled.push(record) }));
  for (const tab of tabs) assert.equal((await make(tab, recipeOf('umap'), [element])).record.waits, true);
  const umap = await idOf(recipeOf('umap'));
  const opened = await Promise.all(tabs.map(tab => tab.open(umap)));
  const late = recipeOf('leiden');
  const { write } = await tabs[0].claim(await idOf(late), CODE);
  await tabs[0].put(write, element);
  answer();
  await until(() => settled.length === 2, 'each tab was told');
  assert.equal(settled[0].path, settled[1].path);
  // The tab that wrote it reads its file from now on; the other goes on from its memory, and each read says which.
  const from = [];
  for (const { root } of opened) {
    const places = new Set();
    assert.deepEqual(await nodeOf(root, 'obs', 'a').read(undefined, { activity: { readFrom: place => places.add(place) } }), values);
    from.push(...places);
  }
  assert.deepEqual(from.sort(), ['this browser\'s storage', 'this tab\'s memory']);
  const record = await tabs[0].finish(write, { recipe: late, method: 'leiden' });
  assert.deepEqual([record.memory, record.waits, record.persist], [undefined, undefined, true]);
  assert.equal(files().length, 2);
  assert.equal((await catalog.list()).length, 2);
  for (const tab of tabs) assert.deepEqual((await tab.read(settled[0].id, element)).parts.values, values);
});

test('a result kept earlier and looked for while the storage is silent is not found, and whoever looked is told once it answers', async t => {
  const { open, environment } = storage(t);
  const recipe = recipeOf('umap');
  const element = { slot: 'obs', key: 'a', role: 'final', column: { kind: 'numbers', values: range(Float32Array, 700) } };
  const { id } = await make(open(FILE), recipe, [element]);
  const answer = silence(environment);
  let told = 0;
  const later = open(FILE, 'tab-2:b', { onAnswered: () => { told++; } });
  const closed = open(FILE, 'tab-3:c', { onAnswered: () => assert.fail('a dataset that is closed looks for nothing') });
  const visit = open(UNVERSIONED, 'tab-4:d', { onAnswered: () => assert.fail('a dataset without a version has nothing of an earlier visit') });
  assert.deepEqual([await later.open(id), await later.records(id), await later.open(id, { code: CODE })], [null, [], null]);
  // Asked whether it is kept, nobody says that it is not.
  assert.deepEqual([await later.record(id), await later.record(id, CODE)], [undefined, undefined]);
  assert.deepEqual([await closed.open(id), await visit.open(id)], [null, null]);
  await closed.close();
  assert.equal(told, 0);
  answer();
  await until(() => told > 0, 'who looked is told');
  assert.equal((await later.open(id)).record.id, id);
  const nowhere = await idOf(recipeOf('leiden'));
  assert.deepEqual([await later.open(nowhere), await later.record(nowhere), await later.record(nowhere, CODE)], [null, null, null], 'one that is nowhere is not here');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(told, 1, 'told once, and never for what the storage said');
});

test('what a tab holds it knows of also while a question of another keeps the storage silent, and looks for the rest once that is answered', async t => {
  const { open, environment } = storage(t);
  const element = { slot: 'obs', key: 'a', role: 'final', column: { kind: 'numbers', values: range(Float32Array, 700_000) } };
  const before = open(FILE);
  const { id: umap } = await make(before, recipeOf('umap'), [element]);
  const { id: leiden } = await make(before, recipeOf('leiden'), [element]);
  await before.close();
  let told = 0;
  const store = open(FILE, 'tab-2:b', { onAnswered: () => { told++; } });
  const { record } = await store.open(umap);
  // The storage answers this store; another's question of it hangs.
  const wait = storageWaitOf(environment);
  const hangs = Promise.withResolvers();
  wait.startFrom(1);
  await wait.ask(() => hangs.promise, null);
  assert.equal(wait.remaining(), 0);
  assert.equal((await store.record(umap)).path, record.path);
  assert.equal((await store.claim(umap, CODE)).record.path, record.path);
  assert.deepEqual((await store.read(umap, element)).parts.values, element.column.values);
  assert.deepEqual([await store.open(leiden), await store.record(leiden)], [null, undefined]);
  assert.equal((await store.record(leiden, null, { pressed: true })).id, leiden, 'what a person pressed waits by itself');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(told, 0, 'the storage is silent still: looked for again now, nothing would be found');
  hangs.resolve();
  await until(() => told > 0, 'who looked is told');
  assert.equal((await store.open(leiden)).record.id, leiden);
  // Let go, it is asked for again: another tab may have removed it.
  await store.release(umap, CODE);
  assert.deepEqual(await removeComputedResults([`${RESULT_ID}${record.path}`], environment), { removed: 1, held: 0 });
  assert.equal(await store.record(umap), null);
});

test('a result that waits for the storage is held in memory for good where there is no room, and goes with its dataset where that closes first', async t => {
  const elements = [{ slot: 'obs', key: 'a', role: 'final', column: { kind: 'numbers', values: range(Float32Array, 700_000) } }];
  // Read from a file whose version cannot be told, it is of no later visit: nothing waits.
  const unversioned = storage(t);
  const answered = silence(unversioned.environment);
  const { record: visit } = await make(unversioned.open(UNVERSIONED), recipeOf('umap'), elements);
  assert.deepEqual([visit.memory, visit.waits], [true, undefined]);
  answered();

  const full = storage(t);
  const answer = silence(full.environment);
  const settled = [];
  const store = full.open(FILE, 'tab-1:a', { onSettled: record => settled.push(record) });
  const { id } = await make(store, recipeOf('umap'), elements);
  full.environment.indexedDB.refusePuts(() => new DOMException('', 'QuotaExceededError'));
  answer();
  await until(() => settled.length === 1, 'the storage said it has no room');
  assert.deepEqual([settled[0].memory, settled[0].waits, settled[0].noRoom, full.files()], [true, undefined, true, []]);
  assert.deepEqual(await store.claim(id, CODE), { record: settled[0] });
  full.environment.indexedDB.refusePuts(() => null);

  const closed = storage(t);
  const late = silence(closed.environment);
  const gone = closed.open(FILE, 'tab-1:a', { onSettled: () => assert.fail('the dataset is closed') });
  await make(gone, recipeOf('umap'), elements);
  storageWaitOf(closed.environment).startFrom(0);
  await gone.close();
  late();
  await collectKept(closed.environment);
  assert.deepEqual([closed.files(), await closed.catalog.list(), await closed.catalog.pending()], [[], [], []]);
});

test('whether a result is kept is one read of the catalog; a store\'s first question also files it, once, for every later question and write', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const counted = countingStorage(disk);
  const store = createComputedStore({ identity: FILE, opening: 'tab-1:a', environment: counted.environment, betweenPieces: async () => {} });
  t.after(() => store.close());
  const recipe = recipeOf('leiden');
  const [missing, other, id] = [await idOf(recipeOf('x')), await idOf(recipeOf('y')), await idOf(recipe)];
  /** A run's question of a result not kept: its record by what it is filed under (the dataset, the id and the code), one read in one transaction. */
  const notKept = { files: {}, database: { transactions: 1, get: 1 }, locks: {} };
  const first = await counted.during(() => store.record(missing, CODE));
  assert.equal(first.result, null);
  // The platform's steps a store takes once (a read that opens its catalog's database, the storage's root) and its
  // own (its folder, held for its life), then the question itself: nothing more.
  assert.deepEqual(first.calls, {
    files: { getDirectory: 1, getDirectoryHandle: 2 },
    database: { transactions: notKept.database.transactions + 1, get: notKept.database.get + 1 },
    locks: { request: 1 },
  });
  for (const asked of [other, missing]) assert.deepEqual((await counted.during(() => store.record(asked, CODE))).calls, notKept);
  // The write that follows files nothing again, and a kept result is answered by the same one read: its record.
  const claimed = await counted.during(() => store.claim(id, CODE));
  assert.equal(claimed.calls.files.getDirectory, undefined, 'filed once: the storage\'s root is not asked again');
  await store.put(claimed.result.write, { slot: 'obs', key: 'leiden', role: 'final', column: { kind: 'numbers', values: Float32Array.of(1, 2, 3) } });
  const record = await store.finish(claimed.result.write, { recipe, method: 'leiden' });
  for (let i = 0; i < 2; i++) {
    const asked = await counted.during(() => store.record(id, CODE));
    assert.equal(asked.result.id, record.id);
    assert.deepEqual(asked.calls, notKept);
  }
});

test('a damaged page, a shortened file and a result laid out by other code are never read: the result is forgotten and made again', async t => {
  const { open, catalog, disk, files } = storage(t);
  const values = range(Float32Array, 600_000);
  const elements = [{ slot: 'obsm', key: 'X_umap', role: 'final', array: { values, shape: [300_000, 2] } }];
  const fileOf = record => path.join(disk.root, record.path);

  // One byte of one page changed.
  const store = open();
  const damaged = await make(store, recipeOf('damaged'), elements);
  const fd = openSync(fileOf(damaged.record), 'r+');
  writeSync(fd, Uint8Array.of(0xff), 0, 1, 40_000);
  closeSync(fd);
  let told = 0;
  const opened = await store.open(damaged.id, { onDamage: () => told++ });
  const failure = await nodeOf(opened.root, 'obsm', 'X_umap').read().catch(error => error);
  // Refused as any result that is not here is, the damage its cause; whoever opened it is told once.
  assert.deepEqual(notMadeOf(failure), { id: damaged.id, slot: null, key: null }, String(failure));
  assert.ok(failure.cause instanceof KeptCopyDamage, String(failure.cause));
  await nodeOf(opened.root, 'obsm', 'X_umap').read().catch(() => {});
  assert.equal(told, 1);
  opened.root.close?.();
  await store.release(damaged.id, CODE);
  await sweepPending(disk.environment);
  assert.equal(await catalog.byPath(damaged.record.path), null, 'the record goes with the first damaged page read');
  assert.equal(await store.open(damaged.id), null);
  const again = await store.claim(damaged.id, CODE);
  assert.ok('write' in again, 'it is made again');
  await store.put(again.write, elements[0]);
  await store.finish(again.write, { recipe: recipeOf('damaged'), method: 'damaged' });
  assert.deepEqual(await nodeOf((await store.open(damaged.id)).root, 'obsm', 'X_umap').read(), values);

  // A file shorter than its record says is not opened.
  const short = await make(store, recipeOf('short'), elements);
  await store.release(short.id, CODE);
  truncateSync(fileOf(short.record), 100_000);
  assert.equal(await store.open(short.id), null);
  assert.equal(await catalog.byPath(short.record.path), null);
  assert.ok(!files().some(name => short.record.path.endsWith(name)), 'its bytes go once nobody holds them');

  // A result laid out by other code: made again in its place.
  const recipe = recipeOf('stale');
  const old = await make(store, recipe, elements);
  await store.release(old.id, CODE);
  await catalog.update(old.record.path, record => ({ ...record, format: 'other-layout' }));
  assert.equal(await store.record(old.id), null);
  assert.equal(await store.open(old.id), null);
  assert.equal(await store.writtenByOtherCode(old.id), true);
  assert.deepEqual(await listComputedResults(disk.environment).then(list => list.filter(result => result.id.endsWith(old.record.path))), [], 'never listed');
  const fresh = await make(store, recipe, elements);
  assert.deepEqual([fresh.record.path, fresh.record.format], [old.record.path, KEPT_CODE_FINGERPRINTS.computed]);
});

test('values of one result by two codes are kept beside each other: a run is answered only by those of the code it asks for, and what is shown reads the code it names, else today\'s', async t => {
  const { open, disk, files } = storage(t);
  const store = open();
  const recipe = recipeOf('leiden');
  const umap = value => [{ slot: 'obsm', key: 'X_umap', role: 'final', array: { values: new Float32Array(600_000).fill(value), shape: [300_000, 2] } }];
  const EARLIER = `leiden:${'0'.repeat(16)}`;
  const first = await make(store, recipe, umap(1), { code: EARLIER });
  const value = async (code = null) => (await store.read(first.id, { slot: 'obsm', key: 'X_umap' }, { code })).parts.values[0];
  // Alone, it is what is kept of the result, and says its code; a run by today's code is not answered by it.
  assert.deepEqual([(await store.record(first.id)).code, await store.record(first.id, CODE), await value()], [EARLIER, null, 1]);
  const second = await make(store, recipe, umap(2));
  assert.deepEqual([second.id, second.record.path === first.record.path, files().length], [first.id, false, 2]);
  // Each answers for its own code; shown under no code, or one that is not kept, today's is read.
  const claimed = async code => (await store.claim(first.id, code)).record?.path;
  assert.deepEqual([await claimed(EARLIER), await claimed(CODE)], [first.record.path, second.record.path]);
  assert.deepEqual([await value(EARLIER), await value(CODE), await value(), await value('umap:0000000000000000')], [1, 2, 2, 2]);
  assert.deepEqual((await store.records(first.id)).map(record => record.code), [CODE, EARLIER]);
  // Listed as what they are, each removed for itself.
  const listed = await listComputedResults(disk.environment);
  assert.deepEqual(listed.map(result => [result.id, result.otherVersion]).sort(), [[`result:${first.record.path}`, true], [`result:${second.record.path}`, false]].sort());
  await store.release(first.id, EARLIER);
  assert.deepEqual(await removeComputedResults(listed.map(result => result.id), disk.environment), { removed: 1, held: 1 });
  assert.deepEqual([await store.record(first.id, EARLIER), (await store.record(first.id)).code, await value()], [null, CODE, 2]);
  // What a file or a tab says of a code is of its form.
  await assert.rejects(store.claim(first.id, 'leiden'), { code: 'computed-result-code' });
});

test('the results of a file without a version are the opening\'s: never listed, not found by another opening, gone when it closes or its tab died', async t => {
  const { open, catalog, disk, files } = storage(t);
  const big = [{ slot: 'obsm', key: 'X_umap', role: 'final', array: { values: range(Float32Array, 600_000), shape: [300_000, 2] } }];
  const small = [{ slot: 'obs', key: 'leiden', role: 'final', column: { kind: 'numbers', values: range(Float32Array, 10) } }];
  const store = open(UNVERSIONED, 'tab-1:a');
  const kept = await make(store, recipeOf('umap'), big);
  const inline = await make(store, recipeOf('leiden'), small);
  assert.equal(kept.record.persist, false);
  assert.equal(kept.record.tab, 'tab-1:a');
  assert.ok(/^t-[0-9a-f]{24}\/[0-9a-f]{32}\.bin$/.test(files()[0]), files().join(' '));
  assert.deepEqual(await listComputedResults(disk.environment), []);
  assert.deepEqual((await catalog.pending()).map(intent => intent.op), ['tab', 'tab'], 'each goes with its tab');
  // Another opening of the same address is another file as far as anyone can tell.
  const other = open(UNVERSIONED, 'tab-2:b');
  assert.equal(await other.record(kept.id), null);
  assert.ok('write' in await other.claim(kept.id, CODE));
  // While its opening lives, the idle collection leaves it.
  await collectKept(disk.environment);
  assert.notEqual(await store.open(kept.id), null);
  assert.notEqual(await store.open(inline.id), null);
  // A scope its results are computed on is kept under the opening's own file key, and goes with its last result.
  const scope = scopeOf('a');
  store.noteScope(scope, { told: true });
  const scoped = await make(store, ...resultOn('pca', scope));
  assert.deepEqual(await catalog.scopes(scoped.record.fileKey), [scope.digest]);
  await other.close();
  await store.close();
  assert.deepEqual(await catalog.list(), []);
  assert.deepEqual(await catalog.scopes(scoped.record.fileKey), []);
  assert.deepEqual(files(), []);

  // A tab that died with such results: the next idle collection removes them, and the folder with them.
  const dead = createComputedStore({ identity: UNVERSIONED, opening: 'tab-3:c', environment: disk.environment });
  await make(dead, recipeOf('umap'), big);
  await make(dead, recipeOf('leiden'), small);
  assert.equal(files().length, 1);
  // Its locks go with it (a closed tab's do); nothing else is done on its behalf.
  disk.environment.navigator.locks.held.clear();
  await collectKept(disk.environment);
  assert.deepEqual(await catalog.list(), []);
  assert.deepEqual(await catalog.pending(), []);
  assert.deepEqual(files(), []);
  assert.equal(readdirSync(path.join(disk.root, COMPUTED_DIRECTORY)).length, 1, 'an opening that closed took its folder with it; the dead tab\'s is left');
  await reconcileNames(disk.environment);
  assert.deepEqual(readdirSync(path.join(disk.root, COMPUTED_DIRECTORY)), [], 'a folder left empty that nobody writes in is removed');
});

test('what the Stored dialog lists of a dataset\'s results, and what it removes', async t => {
  const { open, catalog, disk, files } = storage(t);
  const store = open();
  const big = key => [{ slot: 'obsm', key, role: 'final', array: { values: range(Float32Array, 600_000), shape: [300_000, 2] } }];
  const umap = await make(store, recipeOf('umap'), big('X_umap'));
  // A run that read its matrix from kept parts of the file says what making it again would take once they are gone.
  const pca = await make(store, recipeOf('pca'), [{ ...big('X_pca')[0], role: 'intermediate' }, { slot: 'uns', key: 'pca', role: 'intermediate', value: { variance: [0.5, 0.25] } }], { made: { ms: 900, workers: 3, remakeMs: 4200 } });
  const pushed = await make(store, recipeOf('pushed'), [{ slot: 'obs', key: 'label', role: 'final', column: { kind: 'categorical', codes: Int8Array.of(0, 1), categories: ['a', 'b'], ordered: false } }], { made: { ms: 5 } });
  assert.equal(pca.record.rank, 0, 'a result of intermediates only spares later work');
  assert.deepEqual(pca.record.cost, { ms: 4200 }, 'weighed by what making it again costs');
  assert.deepEqual([pca.record.made.ms, pca.record.made.workers, Object.hasOwn(pca.record.made, 'remakeMs')], [900, 3, false], 'made says what making it took');
  assert.deepEqual(umap.record.cost, { ms: umap.record.made.ms }, 'a run that says nothing of a remake is weighed by what it took');
  assert.equal(pushed.record.rank, 0, 'values a notebook pushed are read from where they came');
  assert.deepEqual(pushed.record.cost, { ms: 0 });
  await catalog.setRefs({ id: 'history:1', kind: 'history', fileKey: umap.record.fileKey, address: null }, [umap.id, pca.id]);
  await catalog.setRefs({ id: 'tab:1', kind: 'tab', fileKey: umap.record.fileKey, address: null, lock: 'cellucid-tab/tab-1' }, [umap.id]);

  const listed = await listComputedResults(disk.environment);
  const by = Object.fromEntries(listed.map(result => [result.method, result]));
  assert.deepEqual(Object.keys(by).sort(), ['pca', 'pushed', 'umap']);
  assert.deepEqual({ ...by.umap, used: null }, { id: `result:${umap.record.path}`, item: `computed:${umap.record.fileKey}`, method: 'umap', otherVersion: false, keys: ['obsm X_umap'], bytes: umap.record.bytes, used: null, held: true, leaving: false, histories: 1, tabs: 1 });
  assert.deepEqual([by.pca.keys, by.pca.histories, by.pca.tabs], [['obsm X_pca', 'uns pca'], 1, 0]);
  assert.deepEqual([by.pushed.histories, by.pushed.tabs], [0, 0]);
  assert.ok(new Set(listed.map(result => result.item)).size === 1, 'every result of a file is part of one item');

  // What an open tab uses stays until that tab lets it go; the rest goes, its file with it.
  assert.deepEqual(await removeComputedResults(listed.map(result => result.id), disk.environment), { removed: 0, held: 3 });
  assert.ok((await listComputedResults(disk.environment)).every(result => result.held && result.leaving));
  await store.release(pca.id, CODE);
  await store.release(pushed.id, CODE);
  assert.deepEqual(await removeComputedResults([by.pca.id, by.pushed.id, by.umap.id], disk.environment), { removed: 2, held: 1 });
  assert.deepEqual((await listComputedResults(disk.environment)).map(result => result.method), ['umap']);
  assert.deepEqual(files(), [umap.record.path.slice(COMPUTED_DIRECTORY.length + 1)]);
  assert.equal(await store.open(pca.id), null);
});

/** A scope of `n` cells out of 100, named by one repeated hex digit. */
const scopeOf = (digit, n = 3) => ({ digest: digit.repeat(64), nObs: 100, n, cells: Uint8Array.from({ length: n }, (_, i) => i + 1) });
/** One small result computed on `scope` (null: every cell). */
const resultOn = (method, scope) => [recipeOf(method, { scope: { cells: scope?.digest ?? null, n: scope?.n ?? 100 } }), [{ slot: 'obs', key: method, role: 'final', column: { kind: 'numbers', values: Float32Array.of(1, 2, 3) } }]];
/** The bytes of scope cells this thread's stores hold in memory. */
const heldScopes = () => memoryReport().workingSet['computed scopes'] ?? 0;

test('the cells of a scope told for a run are held until its result is written, then kept beside it for a later visit', async t => {
  const { open, catalog } = storage(t);
  const store = open();
  const scope = scopeOf('a');
  store.noteScope(scope, { told: true });
  assert.deepEqual(await store.scope(scope.digest), scope);
  assert.equal(heldScopes(), 3, 'held here, counted in the working set');
  const made = await make(store, ...resultOn('umap', scope));
  assert.equal(heldScopes(), 0, 'the catalog keeps them from now on');
  assert.deepEqual(await catalog.scopes(made.record.fileKey), [scope.digest]);
  assert.deepEqual(await store.scope(scope.digest), scope);
  // Told again for a run that finds its result kept, which then ends: nothing of it stays here.
  store.noteScope(scope, { told: true });
  assert.equal(heldScopes(), 3);
  assert.ok('record' in await store.claim(made.id, CODE));
  await store.releaseScopes([scope.digest]);
  assert.equal(heldScopes(), 0);
  await store.close();
  const later = open(FILE, 'tab-2:b');
  assert.deepEqual(await later.scope(scope.digest), scope, 'a later visit finds the cells');
  assert.equal(await later.scope('b'.repeat(64)), null);
});

test('a scope told for a run that ends with no result is let go: held while any run that told it is under way, never kept', async t => {
  const { open, catalog } = storage(t);
  const store = open();
  const [dead, shared] = [scopeOf('c'), scopeOf('d', 5)];
  // Stopped while it waited, refused, or failed: its plan told the cells, and nothing was written.
  store.noteScope(dead, { told: true });
  assert.equal(heldScopes(), 3);
  await store.releaseScopes([dead.digest]);
  assert.equal(heldScopes(), 0);
  assert.equal(await store.scope(dead.digest), null);
  // Two runs on the same cells: the first one's end leaves them for the second.
  store.noteScope(shared, { told: true });
  store.noteScope(shared, { told: true });
  await store.releaseScopes([shared.digest]);
  assert.deepEqual(await store.scope(shared.digest), shared, 'still told by a run under way');
  assert.equal(heldScopes(), 5);
  await store.releaseScopes([shared.digest]);
  assert.equal(heldScopes(), 0);
  // Released more often than told, or never told: nothing happens.
  await store.releaseScopes([shared.digest, 'e'.repeat(64)]);
  assert.deepEqual(await catalog.scopes((await make(store, ...resultOn('umap', null))).record.fileKey), [], 'nothing of either was written');
});

test('a kept scope lives exactly as long as a kept result or a holder names it, and goes with the last of them', async t => {
  const { open, catalog, disk } = storage(t);
  const store = open();
  const [first, second] = [scopeOf('a'), scopeOf('b', 4)];
  store.noteScope(first, { told: true });
  store.noteScope(second, { told: true });
  const umap = await make(store, ...resultOn('umap', first));
  const leiden = await make(store, ...resultOn('leiden', first));
  const pca = await make(store, ...resultOn('pca', second));
  const { fileKey } = umap.record;
  const scopes = async () => (await catalog.scopes(fileKey)).sort();
  assert.deepEqual(await scopes(), [first.digest, second.digest]);
  // A tab refers to all three; it lets one of two results on a scope go: the scope stays for the other.
  await store.refer({ id: 'tab:1', kind: 'tab', lock: 'cellucid-tab/tab-1' }, [umap.id, leiden.id, pca.id], [first.digest, second.digest]);
  for (const id of [umap.id, leiden.id, pca.id]) await store.release(id, CODE);
  assert.equal(await store.refer({ id: 'tab:1', kind: 'tab', lock: 'cellucid-tab/tab-1' }, [leiden.id, pca.id], [first.digest, second.digest]), 1);
  assert.equal(await store.record(umap.id), null);
  assert.deepEqual(await scopes(), [first.digest, second.digest]);
  // The last result on a scope goes, and the holder names it no more: so does the scope, in the same sweep.
  assert.equal(await store.refer({ id: 'tab:1', kind: 'tab', lock: 'cellucid-tab/tab-1' }, [pca.id], [second.digest]), 1);
  assert.equal(await store.record(leiden.id), null);
  assert.deepEqual(await scopes(), [second.digest]);
  assert.equal(await store.scope(first.digest), null);
  // A result removed while a history still names it (room was made, or a person removed it in the Stored
  // dialog): its scope stays, so it can be made again; when the history lets go, the scope goes.
  await store.refer({ id: 'history:state-1', kind: 'history' }, [pca.id], [second.digest]);
  await store.refer({ id: 'tab:1', kind: 'tab', lock: 'cellucid-tab/tab-1' }, [], []);
  assert.deepEqual(await removeComputedResults([`result:${pca.record.path}`], disk.environment), { removed: 1, held: 0 });
  assert.equal(await store.record(pca.id), null);
  assert.deepEqual(await scopes(), [second.digest], 'named by the history');
  assert.deepEqual(await store.scope(second.digest), second);
  await catalog.dropHolder('history:state-1');
  assert.deepEqual(await scopes(), []);
  assert.equal(heldScopes(), 0);
});

test('the scope of a result that is named and not made (a session opened as recipes) is kept beside the reference: a reload finds its cells for as long as a history names it', async t => {
  const { open, catalog, disk } = storage(t);
  const store = open();
  const scope = scopeOf('a');
  const id = await idOf(resultOn('umap', scope)[0]);
  // The session's cells are told while it opens; the history that names the result is told after.
  store.noteScope(scope, { told: true });
  assert.equal(heldScopes(), 3);
  await store.refer({ id: 'tab:1', kind: 'tab', lock: 'cellucid-tab/tab-1' }, [id], [scope.digest]);
  assert.equal(heldScopes(), 0, 'kept beside the reference: nothing is held here');
  const { fileKey } = await make(store, ...resultOn('other', null)).then(made => made.record);
  assert.deepEqual(await catalog.scopes(fileKey), [scope.digest]);
  // Its autosaved history refers to it as well.
  await store.refer({ id: 'history:state-1', kind: 'history' }, [id], [scope.digest]);
  // A reload: the tab is gone (the idle collection drops its holder), a new one opens the dataset.
  await store.close();
  disk.environment.navigator.locks.held.clear();
  await collectKept(disk.environment);
  assert.deepEqual((await catalog.holders()).map(holder => holder.id), ['history:state-1']);
  const reloaded = open(FILE, 'tab-2:b');
  assert.deepEqual(await reloaded.scope(scope.digest), scope, 'the result can be made');
  assert.ok('write' in await reloaded.claim(id, CODE));
  // The saved state is removed: nothing names the scope any more.
  await catalog.dropHolder('history:state-1');
  assert.deepEqual(await catalog.scopes(fileKey), []);

  // A holder told before the cells came to hand (a mount's request gives them): kept as soon as they do.
  const other = scopeOf('b', 4);
  await reloaded.refer({ id: 'tab:2', kind: 'tab', lock: 'cellucid-tab/tab-2' }, [await idOf(resultOn('leiden', other)[0])], [other.digest]);
  assert.equal(await reloaded.scope(other.digest), null);
  reloaded.noteScope(other);
  await until(async () => (await catalog.scopes(fileKey)).includes(other.digest), 'the cells a request gave are kept beside the reference');
  await until(() => heldScopes() === 0, 'and let go here');
  // Cells a request gives for a scope nothing names are not kept.
  reloaded.noteScope(scopeOf('c'));
  await until(() => heldScopes() === 0, 'let go');
  assert.equal(await reloaded.scope('c'.repeat(64)), null);
});

test('the scope a history names is found by the next opening of a file whose host names no version, filed under it from then on, and gone with the last history that names it', async t => {
  const { open, catalog, disk } = storage(t);
  const first = open(UNVERSIONED, 'tab-1:a');
  const scope = scopeOf('a');
  first.noteScope(scope, { told: true });
  const { record } = await make(first, ...resultOn('umap', scope));
  await first.refer({ id: 'tab:1', kind: 'tab', lock: 'cellucid-tab/tab-1' }, [record.id], [scope.digest]);
  await first.refer({ id: 'history:state-1', kind: 'history' }, [record.id], [scope.digest]);
  await first.close();
  disk.environment.navigator.locks.held.clear();
  await collectKept(disk.environment);
  // The values went with the opening; the history still names the cells they are made again on.
  const second = open(UNVERSIONED, 'tab-2:b');
  assert.equal(await second.record(record.id), null);
  assert.deepEqual(await second.scope(scope.digest), scope);
  await second.refer({ id: 'tab:2', kind: 'tab', lock: 'cellucid-tab/tab-2' }, [record.id], [scope.digest]);
  await second.refer({ id: 'history:state-1', kind: 'history' }, [record.id], [scope.digest]);
  assert.deepEqual(await catalog.scopes(record.fileKey), [], 'nothing names them under the first opening\'s key');
  assert.deepEqual(await second.scope(scope.digest), scope);
  await second.close();
  disk.environment.navigator.locks.held.clear();
  await collectKept(disk.environment);
  const third = open(UNVERSIONED, 'tab-3:c');
  assert.deepEqual(await third.scope(scope.digest), scope, 'and by the one after');
  assert.equal(await third.scope('c'.repeat(64)), null);
  await catalog.dropHolder('history:state-1');
  assert.equal(await third.scope(scope.digest), null);
});

test('where nothing lasts, a scope is held in memory while a result kept there or the open history names it', async () => {
  const store = createComputedStore({ identity: FILE, opening: 'tab-1:a', environment: {} });
  const [made, named, dead] = [scopeOf('a'), scopeOf('b', 4), scopeOf('c', 5)];
  for (const scope of [made, named, dead]) store.noteScope(scope, { told: true });
  await make(store, ...resultOn('umap', made));
  await store.refer({ id: 'tab:1', kind: 'tab', lock: 'cellucid-tab/tab-1' }, [await idOf(resultOn('leiden', named)[0])], [named.digest]);
  await store.releaseScopes([made.digest, named.digest, dead.digest]);
  assert.equal(heldScopes(), 3 + 4, 'the run that ended with nothing is let go');
  assert.deepEqual(await store.scope(made.digest), made);
  assert.deepEqual(await store.scope(named.digest), named);
  assert.equal(await store.scope(dead.digest), null);
  // The history names it no more.
  await store.refer({ id: 'tab:1', kind: 'tab', lock: 'cellucid-tab/tab-1' }, [], []);
  assert.equal(heldScopes(), 3);
  await store.close();
  assert.equal(heldScopes(), 0);
});

test('a source is read and a target filled a piece at a time, the same in hand and over a port', async () => {
  const values = range(Float64Array, 50, 0.5);
  // Read: in hand and over a port give the same pieces' worth, in order.
  const { signal } = new AbortController();
  const collect = async source => {
    const got = [];
    const length = await readSource(source, async (piece, offset) => {
      assert.equal(offset, got.length);
      got.push(...piece);
    }, { signal });
    return { got, length };
  };
  const over = ported(values, 'f64', 5, 3);
  const [hand, port] = [await collect(values), await collect(over.handoff)];
  await over.sent;
  for (const read of [hand, port]) assert.deepEqual(read, { got: Array.from(values), length: 50 });

  // Fill: pieces in order, then rows met in another order, land where they belong.
  const fill = async target => {
    const writer = openTarget(target, signal);
    // A piece of the caller's stays the caller's, unless it is given.
    const first = values.slice(0, 20);
    await writer.write(0, first);
    assert.equal(first.length, 20);
    await writer.writeRows(Uint32Array.of(9, 4), Float64Array.from([...values.subarray(45, 50), ...values.subarray(20, 25)]), { give: true });
    await writer.writeRows([5, 6, 7, 8], values.slice(25, 45));
    await writer.end(50);
  };
  const { port1, port2 } = new MessageChannel();
  const arrived = new Float64Array(50);
  const received = receiveArray(port1, piece => {
    if (piece.rows === undefined) arrived.set(piece.values, piece.offset);
    else piece.rows.forEach((row, i) => arrived.set(piece.values.subarray(i * 5, (i + 1) * 5), row * 5));
  }, signal);
  await fill({ type: 'f64', length: 50, row: 5, port: port2 });
  assert.equal(await received, 50);
  assert.deepEqual(Array.from(arrived), Array.from(values));
  // A piece that is not whole rows of the target's type is refused.
  const refusing = new MessageChannel();
  const refuses = openTarget({ type: 'f64', length: 10, row: 5, port: refusing.port1 }, signal);
  await assert.rejects(refuses.write(0, new Float64Array(3)), { code: 'kept-handoff-rows' });
  await assert.rejects(refuses.write(0, new Float32Array(5)), { code: 'kept-handoff-rows' });
  refuses.close();
  refusing.port2.close();
  // An array over a port is never waited for without the signal that ends the wait.
  const unsignalled = new MessageChannel();
  await assert.rejects(readSource({ type: 'f64', length: 5, row: 1, port: unsignalled.port1 }, () => {}), TypeError);
  assert.throws(() => openTarget({ type: 'f64', length: 5, row: 1, port: unsignalled.port2 }), TypeError);
  unsignalled.port1.close();
});

test('a handed array whose sender is gone is not waited for once the dataset closes', async t => {
  const { open, files } = storage(t);
  const store = open();
  const claim = await store.claim(await idOf(recipeOf('abandoned')), CODE);
  // Its port is given, and nothing is ever sent.
  const { port1, port2 } = new MessageChannel();
  t.after(() => port1.close());
  const stored = store.put(claim.write, { slot: 'obsm', key: 'X_umap', role: 'final', array: { values: { type: 'f32', length: 2_000_000, row: 2, port: port2 }, shape: [1_000_000, 2] } });
  const outcome = stored.then(() => 'stored', error => error);
  await store.close();
  assert.match(String((await outcome).message), /no longer open/);
  assert.deepEqual(files(), []);
});

/** The rows of the scratch `id` as a gang reads a stream of them (`streamSpill`), `traversals` times over: one array a traversal. */
async function streamedRows(store, id, { rows, row, blockRows, traversals = 1 }) {
  const { wire, post, read } = readsStream({ id: `spec:${id}`, rows, row, blockRows, traversals, landed: block => store.spillStreamLanded(`spec:${id}`, block) });
  await store.streamSpill(id, { cut: toyRowsCut({ rows, row, blockRows }), wire, post });
  return read;
}

/** The names of the files a run's scratch folder holds now. */
const scratchFiles = disk => {
  const folder = path.join(disk.root, RUN_SCRATCH_DIRECTORY);
  return existsSync(folder) ? readdirSync(folder).sort() : [];
};

test('a run\'s array kept aside is written as it comes and read back rows at a time as often as asked; no listing, collection or copy meets it; it goes when the run lets it go or its dataset closes', async t => {
  const { open, disk, environment, files } = storage(t);
  const store = open();
  const rows = range(Float32Array, 12_000 * 5, 0, 0.25);
  const { handoff, sent } = ported(rows, 'f32', 5, 1_000);
  const kept = await store.spill(handoff);
  await sent;
  assert.equal(kept.bytes, rows.byteLength);
  assert.ok(kept.writeMs >= 0);
  assert.equal(scratchFiles(disk).length, 1, 'one file of its own');
  // Read back as a stream reads it, block after block, and again: what was written, each time.
  for (const read of await streamedRows(store, kept.spill, { rows: 12_000, row: 5, blockRows: 2_500, traversals: 2 })) assert.deepEqual(read, rows);
  // No element of any result: the computed folder, the Stored dialog and the idle collection never meet it.
  assert.deepEqual(files(), []);
  assert.deepEqual(await listComputedResults(environment), []);
  await collectKept(environment);
  assert.equal(scratchFiles(disk).length, 1, 'the idle collection leaves it');
  await store.dropSpill(kept.spill);
  assert.deepEqual(scratchFiles(disk), [], 'let go: removed');
  await assert.rejects(streamedRows(store, kept.spill, { rows: 12_000, row: 5, blockRows: 2_500 }), { code: 'computed-scratch-gone' });
  await store.dropSpill(kept.spill);
  // One the run still holds when its dataset closes goes with it.
  const again = ported(rows, 'f32', 5, 3_000);
  await store.spill(again.handoff);
  await again.sent;
  assert.equal(scratchFiles(disk).length, 1);
  await store.close();
  assert.deepEqual(scratchFiles(disk), []);
});

test('a stream filled from a run\'s scratch gives a gang the blocks it would read in place, on both transports, traversal after traversal', async t => {
  const { open } = storage(t);
  const store = open();
  const gang = startNodeGang(3);
  t.after(() => gang.close());
  const rng = makeStream(11);
  const x = Float32Array.from({ length: 9 }, () => rng.unit());
  const w = Float32Array.from({ length: 23 }, () => rng.unit());
  const cut = toyRowsCut({ rows: 23, row: 9, blockRows: 4 });
  const written = runInline(TOY_ROWS_OUT, { params: { rows: 23 }, inputs: { x, D: cut } });
  const { handoff, sent } = ported(written.outputs.D, 'f32', 9, 5);
  const kept = await store.spill(handoff);
  await sent;
  const read = runInline(TOY_ROWS_IN, { params: { traversals: 3 }, inputs: { w, R: rowsSource(heldRows(written.outputs.D, 9), cut, { head: 'RHead', rows: 'RRows' }) } });
  // The reader worker routes the gang's release and landings to the store by the wire's id, as here.
  const fromScratch = async (target, source, signal) => {
    target.free = upTo => store.spillStreamFree(target.wire.id, upTo);
    target.landed = upTo => store.spillStreamLanded(target.wire.id, upTo);
    const fill = await store.streamSpill(kept.spill, { cut, wire: target.wire, post: (message, transfer) => target.deliver(message, transfer), signal });
    assert.ok(fill.readMs >= 0 && fill.blocks === target.wire.blocks);
    return fill;
  };
  for (const transport of ['shared', 'handed']) {
    for (const slots of [2, cut.integers.blocks]) {
      const ran = await runOnGang(gang, TOY_ROWS_IN, { params: { traversals: 3 }, inputs: { w, R: rowsSource(heldRows(written.outputs.D, 9), cut, { head: 'RHead', rows: 'RRows' }) }, members: 3, transport, slots, fill: fromScratch });
      assertSameRun(read, ran, `${transport}, ${slots} slots`);
    }
  }
  await store.dropSpill(kept.spill);
  await assert.rejects(store.streamSpill(kept.spill, { cut, wire: {}, post: () => {} }), { code: 'computed-scratch-gone' });
});

test('a spill stopped while it is written, refused room, or asked where nothing lasts leaves no byte behind, and a refusal says so', async t => {
  const { open, disk } = storage(t);
  const store = open();
  // Stopped once some of it is written: its file goes before the spill rejects.
  const { port1, port2 } = new MessageChannel();
  t.after(() => port1.close());
  const stop = new AbortController();
  const sender = openSender(port1, new AbortController().signal);
  const spilling = store.spill({ type: 'f32', length: 100_000, row: 10, port: port2 }, { signal: stop.signal });
  const outcome = spilling.then(() => 'kept', error => error);
  await sender.send(0, range(Float32Array, 20_000));
  await until(async () => scratchFiles(disk).length === 1, 'the first piece written');
  stop.abort(new DOMException('Stopped.', 'AbortError'));
  assert.equal((await outcome).name, 'AbortError');
  assert.deepEqual(scratchFiles(disk), [], 'a stopped spill leaves nothing');
  // Refused room, with nothing that could make it: refused in words, its bytes removed.
  disk.setQuota(200_000);
  const big = new MessageChannel();
  t.after(() => big.port1.close());
  const bigSender = openSender(big.port1, new AbortController().signal);
  const refusing = store.spill({ type: 'f32', length: 200_000, row: 10, port: big.port2 }).then(() => null, error => error);
  for (let offset = 0; offset < 200_000; offset += 20_000) await Promise.race([bigSender.send(offset, range(Float32Array, 20_000, offset)), refusing]);
  const refused = await refusing;
  assert.equal(refused?.code, SPILL_REFUSED);
  assert.match(refused.message, /no room in its storage for the 781 KB/);
  assert.deepEqual(scratchFiles(disk), []);
  disk.setQuota(null);
  // A realm that keeps no files keeps no scratch: refused, never held in memory instead.
  const nowhere = createComputedStore({ identity: FILE, opening: 'tab-1:a', environment: {} });
  const small = new MessageChannel();
  t.after(() => small.port1.close());
  const away = await nowhere.spill({ type: 'f32', length: 10, row: 1, port: small.port2 }).then(() => null, error => error);
  assert.equal(away?.code, SPILL_REFUSED);
  assert.match(away.message, /keeps no files for this page/);
  await nowhere.close();
});

test('the scratch a dead tab left is removed when a dataset is next opened here, and the scratch a live tab holds is not', async t => {
  const { open, disk, environment } = storage(t);
  // Another tab's spill, its lock held while it runs; and the scratch of a tab that died, which nothing holds.
  const live = open(FILE, 'tab-2:b');
  const theirs = ported(range(Float32Array, 1_000), 'f32');
  const kept = await live.spill(theirs.handoff);
  await theirs.sent;
  const root = await environment.navigator.storage.getDirectory();
  const folder = await root.getDirectoryHandle(RUN_SCRATCH_DIRECTORY);
  const left = await (await folder.getFileHandle('left-by-a-dead-tab.bin', { create: true })).createSyncAccessHandle();
  left.write(new Uint8Array(4096), { at: 0 });
  left.close();
  assert.equal(scratchFiles(disk).length, 2);
  // A dataset opened again: its first spill removes what nobody holds, before it writes its own.
  const store = open();
  const ours = ported(range(Float32Array, 10), 'f32');
  const mine = await store.spill(ours.handoff);
  await ours.sent;
  assert.deepEqual(scratchFiles(disk), [`${kept.spill}.bin`, `${mine.spill}.bin`].sort(), 'the dead tab\'s file removed; the live tab\'s and this one\'s kept');
  assert.deepEqual((await streamedRows(live, kept.spill, { rows: 1_000, row: 1, blockRows: 300 }))[0], range(Float32Array, 1_000), 'the live tab still reads its own');
});

test('the reader worker stores and reads the open dataset\'s results through its method table, and lets them go with the dataset', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  // The worker's storage is its realm's own.
  t.after(disk.installAsGlobal());
  const bytes = new Uint8Array(readFileSync(new URL('./browser/fixtures/current-ui-smoke.h5ad', import.meta.url)));
  const file = () => new File([bytes], 'current-ui-smoke.h5ad', { lastModified: 1700000000000 });
  /** A tab's reader worker: its method table, called as the page's client calls it. */
  const reader = () => {
    const handle = createAnnDataReaderHandler({ post: () => {} });
    let next = 1;
    return async (method, ...args) => {
      const { reply } = await handle({ id: next++, method, args });
      if (reply.error) throw Object.assign(new Error(reply.error.message), { code: reply.error.code });
      return reply.result;
    };
  };
  const call = reader();
  t.after(() => call('close'));
  await assert.rejects(call('computedClaim', 'd'.repeat(64), CODE), { code: 'reader-no-file-open' });
  const opened = await call('open', { source: { file: file() } });
  const n = opened.nObs;
  const recipe = recipeOf('umap', { scope: { cells: null, n } });
  const id = await idOf(recipe);
  const claim = await call('computedClaim', id, CODE);
  assert.ok(Number.isSafeInteger(claim.write));
  const values = range(Float32Array, n * 2, 0, 0.5);
  const element = await call('computedPut', claim.write, { slot: 'obsm', key: 'X_umap', role: 'final', array: { values, shape: [n, 2] } });
  await call('computedPut', claim.write, { slot: 'obs', key: 'leiden', role: 'final', column: { kind: 'categorical', codes: Int32Array.from({ length: n }, (_, i) => i % 3), categories: ['0', '1', '2'], ordered: false } });
  const record = await call('computedFinish', claim.write, { recipe, method: 'umap', summary: {}, made: { ms: 3 } });
  assert.equal(record.id, id);
  assert.equal(record.persist, true, 'a file picked from this computer names its version: its results are kept for later visits');
  assert.equal(record.about.name, 'current-ui-smoke.h5ad');
  assert.deepEqual(record.elements[0], element);
  const read = await call('computedRead', id, { slot: 'obsm', key: 'X_umap' });
  assert.deepEqual(read.parts.values, values);
  assert.deepEqual(read.literals, { form: 'array', shape: [n, 2] });
  await assert.rejects(call('computedRead', 'e'.repeat(64), { slot: 'obsm', key: 'X_umap' }), error => error.code === 'COMPUTED_NOT_MADE');

  // Another tab's reader of the same file finds the result; read again with other cells, the first reader keeps its store.
  const other = reader();
  t.after(() => other('close'));
  await other('open', { source: { file: file() } });
  assert.deepEqual({ ...(await other('computedClaim', id, CODE)).record, used: 0 }, { ...record, used: 0 });
  await call('open', { source: { file: file() }, reopen: true });
  assert.deepEqual((await call('computedRead', id, { slot: 'obs', key: 'leiden' })).literals.categories, ['0', '1', '2']);

  // Closed, both readers let it go: nothing holds it, and it is removed.
  await call('close');
  await other('close');
  await assert.rejects(call('computedClaim', id, CODE), { code: 'reader-no-file-open' });
  await until(async () => (await removeComputedResults([`result:${record.path}`], disk.environment)).removed === 1, 'the closed readers let the result go');
  assert.deepEqual(await listComputedResults(disk.environment), []);
});

test('the reader worker keeps a run\'s scratch through its method table: aside as it comes, streamed back block by block with the gang\'s release and landings routed to it, and let go', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  t.after(disk.installAsGlobal());
  const bytes = new Uint8Array(readFileSync(new URL('./browser/fixtures/current-ui-smoke.h5ad', import.meta.url)));
  /** What the worker posted the page before its replies: a stream's pieces among them. */
  const posted = [];
  const handle = createAnnDataReaderHandler({
    post: message => {
      posted.push(message);
      // The gang takes each block as it comes, and says so.
      if (message.stream === 'R' && message.whole === true) void call('streamLanded', 'run:1:R', message.block);
    },
  });
  let next = 1;
  const call = async (method, ...args) => {
    const { reply } = await handle({ id: next++, method, args });
    if (reply.error) throw Object.assign(new Error(reply.error.message), { code: reply.error.code });
    return reply.result;
  };
  t.after(() => call('close'));
  await call('open', { source: { file: new File([bytes], 'current-ui-smoke.h5ad', { lastModified: 1700000000000 }) } });
  const rows = range(Float32Array, 50 * 4, 0, 0.5);
  const { handoff, sent } = ported(rows, 'f32', 4, 9);
  const kept = await call('computedSpill', handoff);
  await sent;
  assert.equal(kept.bytes, rows.byteLength);
  assert.equal(scratchFiles(disk).length, 1);
  // Streamed back, 20 rows a block, every block in a slot of its own; the gang's release and its landings reach it by the wire's id.
  const cut = toyRowsCut({ rows: 50, row: 4, blockRows: 20 });
  const wire = { id: 'run:1:R', name: 'R', slots: 3, blocks: 3, head: 'RHead', parts: { RHead: { type: 'i32', length: 4 }, RRows: { type: 'f32', length: 80 } }, to: 1, shares: null, form: null };
  await call('streamFree', wire.id, 0);
  const fill = await call('computedStreamSpill', kept.spill, { cut, target: wire });
  assert.equal(fill.blocks, 3);
  const read = new Float32Array(rows.length);
  for (const message of posted.filter(each => each.stream === 'R' && each.whole !== true)) read.set(message.values, message.block * 80 + message.offset);
  assert.deepEqual(read, rows);
  await call('computedDropSpill', kept.spill);
  assert.deepEqual(scratchFiles(disk), []);
});


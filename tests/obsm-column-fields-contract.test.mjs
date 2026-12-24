/**
 * Columns of `obsm` as fields of the cells (`data/obsm-column-fields.js`,
 * `data/anndata/reader/obsm-fields.js`).
 *
 * - The name rule answers each case of the shared fixture
 *   (`tests/fixtures/obsm-column-fields.json`, which Python and R run too),
 *   and its listing and its parse agree: every name listed parses back to
 *   its column, a name two columns share parses to neither.
 * - The reader offers every column of every `obsm` element it can read as a
 *   value a cell (a dense array's, a one-dimensional array's, a data
 *   frame's of any column kind, a sparse matrix's) and names each element
 *   that offers none, and each obs call reads such a field as the column
 *   its element holds: every cell, a range of rows, a subsample's cells, its
 *   kind and information without its values, a categorical's
 *   representation in the subsample, released and read again.
 * - An `obs` column, or a field of the person's own, of the same name wins.
 * - An array whose columns the file names in `uns` (totalVI's proteins,
 *   Palantir's table kept as an array) offers them by name, each read at its
 *   place, a modality's by that modality's names; a list that is not one name
 *   a column leaves the numbers.
 * - A data frame of numbers, or an array of named columns, is a mapping
 *   candidate, read as the array of its
 *   columns, drawn when a person chooses it: a file opens on the layout its
 *   arrays give, whatever tables it holds. A frame of other columns, and a
 *   sparse matrix, are not drawn.
 * - A computed element replaced under its key takes its fields with it: one
 *   past the new width leaves, one kept is read anew.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { obsmColumnFields, obsmColumnNames, obsmNameLists, parseObsmColumnKey } from '../assets/js/data/obsm-column-fields.js';
import { describeObsmProbes, obsmEntries, obsmWidth, resolveEmbeddingSlots, storedEmbeddingToShow } from '../assets/js/data/data-mapping-candidates.js';
import { defaultEnabledEmbeddings } from '../assets/js/data/data-mapping.js';
import { isExplainedFailure } from '../assets/js/data/data-source.js';
import { AnnDataReader } from '../assets/js/data/anndata/reader.js';
import { createAnnDataReaderHandler } from '../assets/js/data/anndata-reader-worker.js';
import { canonicalJson } from '../assets/js/data/anndata/transcode/kept-format.js';
import { sha256Hex } from '../assets/js/utils/sha256.js';
import { resultCode } from '../assets/js/data/kept/result-code.js';
import {
  annData, array, categorical, dataFrame, dense, group, mapping, nullable, openReader, sparse, stringFrame, strings,
} from './helpers/anndata-store.mjs';
import { copyToMemory, openCopy, openSource } from './helpers/anndata-copy.mjs';
import { pickedFolder } from './helpers/mounted-twins.mjs';
import { opfsOnDisk } from './helpers/opfs-on-disk.mjs';
import './helpers/anndata-reader-in-process.mjs';

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/obsm-column-fields.json', import.meta.url), 'utf8'));

for (const testCase of FIXTURE.cases) {
  test(`the rule: ${testCase.name}`, () => {
    assert.deepEqual(obsmColumnFields(testCase.entries, testCase.obsKeys), { fields: testCase.fields, unlisted: testCase.unlisted });
    for (const { key, names } of testCase.parse) assert.deepEqual(parseObsmColumnKey(key, testCase.entries), names, key);
    // The listing and the parse are one rule: a name listed (or left to obs) names its column; one two columns make names neither.
    for (const { key, obsm, column } of [...testCase.fields, ...testCase.unlisted.filter(item => item.reason === 'obs')]) {
      assert.deepEqual(parseObsmColumnKey(key, testCase.entries), { key: obsm, column }, key);
    }
    for (const { key } of testCase.unlisted.filter(item => item.reason === 'ambiguous')) assert.equal(parseObsmColumnKey(key, testCase.entries), null, key);
  });
}

test('the rule: the uns lists that may name an array\'s columns, and which list names them', () => {
  for (const { key, lists } of FIXTURE.nameLists) assert.deepEqual(obsmNameLists(key), lists, key);
  for (const { list, width, names } of FIXTURE.names) assert.deepEqual(obsmColumnNames(list, width), names, JSON.stringify(list));
});

const N = 12;
const NAMES = Array.from({ length: N }, (_, i) => `cell-${i}`);
/** What each planted element holds at cell `p` (its original position), column `j`. */
const PLANTED = {
  pca: (p, j) => Math.fround(p * 0.5 - j),
  one: p => p * 2 + 0.25,
  fate: (p, j) => Math.fround((p + j) / 20),
  kind: p => (p % 3 === 1 ? -1 : p % 2),
  counts: p => (p % 5 === 0 ? null : p),
};
/** A sparse matrix of the cells × 3 columns: entry (p, j) where (p + j) % 4 === 0, of value p + 10 j; a duplicate entry at (5, 2). */
function sparseCells(format) {
  const entries = [];
  for (let p = 0; p < N; p++) for (let j = 0; j < 3; j++) if ((p + j) % 4 === 0) entries.push([p, j, p + 10 * j]);
  entries.push([5, 2, 0.5]);
  const major = format === 'csr' ? 0 : 1;
  const lines = format === 'csr' ? N : 3;
  entries.sort((a, b) => a[major] - b[major]);
  const indptr = new Int32Array(lines + 1);
  for (const entry of entries) indptr[entry[major] + 1]++;
  for (let i = 0; i < lines; i++) indptr[i + 1] += indptr[i];
  return sparse({
    format, shape: [N, 3], indptr,
    indices: Int32Array.from(entries, entry => entry[1 - major]),
    data: Float32Array.from(entries, entry => entry[2]),
  });
}
/** The dense value of a sparse column at cell `p`: its entries there summed, as scipy's `toarray()`. */
const sparseAt = (p, j) => ((p + j) % 4 === 0 ? p + 10 * j : 0) + (p === 5 && j === 2 ? 0.5 : 0);

function plantedDataset() {
  const cells = (make, Type = Float32Array) => Type.from({ length: N }, (_, p) => make(p));
  const rows = (make, width) => Float32Array.from({ length: N * width }, (_, i) => make(Math.floor(i / width), i % width));
  return annData({
    X: dense(new Float32Array(N * 2), [N, 2]),
    obs: stringFrame(NAMES, { leiden: categorical(cells(p => p % 3, Int8Array), ['a', 'b', 'c']), 'X_pca[0]': array(cells(p => p + 100)) }),
    var: stringFrame(['g0', 'g1']),
    obsm: mapping({
      X_pca: dense(rows(PLANTED.pca, 4), [N, 4]),
      one: array(cells(PLANTED.one, Float64Array), { dtype: '<f8' }),
      fates: dataFrame({ _index: strings(NAMES), Alpha: array(cells(p => PLANTED.fate(p, 0))), 'Beta cells': array(cells(p => PLANTED.fate(p, 1))) }),
      table: dataFrame({
        _index: strings(NAMES),
        kind: categorical(cells(PLANTED.kind, Int8Array), ['even', 'odd']),
        counts: nullable('nullable-integer', cells(p => PLANTED.counts(p) ?? 0, Int32Array), Array.from({ length: N }, (_, p) => PLANTED.counts(p) === null), { valuesDtype: '<i4' }),
      }),
      spr: sparseCells('csr'),
      spc: sparseCells('csc'),
      // Two columns with an axis of one entry after them, in chunks of one column.
      stacked: dense(rows(PLANTED.pca, 2), [N, 2, 1], { chunks: [5, 1, 1] }),
      cube: dense(rows(PLANTED.pca, 4), [N, 2, 2]),
      names: strings(NAMES),
      short: dense(new Float32Array(4), [2, 2]),
    }),
  });
}

/** Each field the planted dataset offers, with its value at cell `p` (null: missing) and its kind. */
const OFFERED = {
  'X_pca[1]': { at: p => PLANTED.pca(p, 1), kind: 'float' },
  'X_pca[3]': { at: p => PLANTED.pca(p, 3), kind: 'float' },
  'fates[Alpha]': { at: p => PLANTED.fate(p, 0), kind: 'float' },
  'fates[Beta cells]': { at: p => PLANTED.fate(p, 1), kind: 'float' },
  'one[0]': { at: p => Math.fround(PLANTED.one(p)), kind: 'float' },
  'spc[2]': { at: p => sparseAt(p, 2), kind: 'float' },
  'spr[0]': { at: p => sparseAt(p, 0), kind: 'float' },
  'spr[2]': { at: p => sparseAt(p, 2), kind: 'float' },
  'stacked[1]': { at: p => PLANTED.pca(p, 1), kind: 'float' },
  'table[kind]': { at: p => (PLANTED.kind(p) < 0 ? null : ['even', 'odd'][PLANTED.kind(p)]), kind: 'categorical' },
};

/** A field's values as one value a cell (a categorical's by its label), to compare with what was planted. */
const valuesOf = field => (field.dtype === 'categorical'
  ? Array.from(field.codes, code => (code >= 0 && code < field.categories.length ? field.categories[code] : null))
  : Array.from(field.values, Number));
const expectedAt = (key, positions) => positions.map(p => {
  const value = OFFERED[key].at(p);
  return OFFERED[key].kind === 'float' ? Math.fround(value) : value;
});

test('the reader offers each column of obsm it can read as a field, and names each element that offers none', async () => {
  const { reader } = await openReader(plantedDataset());
  const { fields, unlisted } = reader.obsmFields;
  const keys = fields.map(field => field.key);
  for (const key of Object.keys(OFFERED)) assert.ok(keys.includes(key), key);
  // Every column of every element in order: X_pca[0] is obs's.
  assert.deepEqual(keys.filter(key => key.startsWith('X_pca[')), ['X_pca[1]', 'X_pca[2]', 'X_pca[3]']);
  assert.deepEqual(keys.filter(key => key.startsWith('table[')), ['table[kind]', 'table[counts]']);
  assert.deepEqual(keys.filter(key => key.startsWith('spr[')), ['spr[0]', 'spr[1]', 'spr[2]']);
  assert.deepEqual(fields.find(field => field.key === 'fates[Beta cells]'), { key: 'fates[Beta cells]', obsm: 'fates', column: 'Beta cells', at: null });
  assert.deepEqual(unlisted.map(item => [item.key, item.obsm, item.column]), [[null, 'cube', null], [null, 'names', null], [null, 'short', null], ['X_pca[0]', 'X_pca', 0]]);
  for (const item of unlisted) assert.match(item.why, /^obsm\['\w+'\] /);
  // The column obs holds under the name is read, not obsm's.
  assert.deepEqual(valuesOf(await reader.getObsField('X_pca[0]')), NAMES.map((_, p) => p + 100));
});

test('each obs call reads an obsm column field as the column its element holds', async () => {
  const { reader } = await openReader(plantedDataset());
  const every = NAMES.map((_, p) => p);
  for (const [key, { kind }] of Object.entries(OFFERED)) {
    assert.equal((await reader.getObsFieldKind(key)).dtype, kind, key);
    const info = await reader.getObsFieldInfo(key);
    assert.equal(info.dtype, kind, key);
    if (kind === 'categorical') assert.deepEqual(info.categories, ['even', 'odd']);
    const field = await reader.getObsField(key);
    assert.deepEqual(valuesOf(field), expectedAt(key, every), key);
    assert.deepEqual(valuesOf(await reader.getObsField(key, { rows: [3, 9] })), expectedAt(key, every.slice(3, 9)), `${key} rows 3-9`);
    // Released, and read again the same.
    reader.releaseObsField(key);
    assert.deepEqual(valuesOf(await reader.getObsField(key)), expectedAt(key, every), `${key} again`);
  }
  // A nullable column of a frame: its masked values missing.
  const counts = await reader.getObsField('table[counts]');
  assert.deepEqual(Array.from(counts.values, value => (Number.isNaN(value) ? null : value)), every.map(PLANTED.counts));
  await assert.rejects(reader.getObsField('X_pca[4]'), { code: 'obs-field-not-found' });
  await assert.rejects(reader.getObsField('names[0]'), { code: 'obs-field-not-found' });
});

test('an array whose columns the file names in uns offers them by name, each read at its place', async () => {
  const at = (p, j) => p * 10 + j;
  const proteins = () => dense(Float32Array.from({ length: N * 3 }, (_, i) => at(Math.floor(i / 3), i % 3)), [N, 3]);
  const file = uns => annData({
    X: dense(new Float32Array(N * 2), [N, 2]),
    obs: stringFrame(NAMES, { 'denoised_proteins[CD4]': array(new Float32Array(N).fill(7)) }),
    var: stringFrame(['g0', 'g1']),
    obsm: mapping({ X_pca: dense(new Float32Array(N * 4), [N, 4]), denoised_proteins: proteins(), fates: sparseCells('csc') }),
    uns: mapping(uns),
  });
  const { reader } = await openReader(file({ protein_names: strings(['CD3', 'CD4', 'CD19']), fates_columns: strings(['A', 'B', 'C']), X_pca_columns: strings(['a', 'b']) }));
  const listed = key => reader.obsmFields.fields.filter(field => field.obsm === key).map(({ key: name, column, at: place }) => [name, column, place]);
  assert.deepEqual(listed('denoised_proteins'), [['denoised_proteins[CD3]', 'CD3', 0], ['denoised_proteins[CD19]', 'CD19', 2]], 'CD4 is the obs column of that name');
  assert.deepEqual(listed('fates').map(([name]) => name), ['fates[A]', 'fates[B]', 'fates[C]']);
  assert.deepEqual(listed('X_pca').map(([name]) => name), ['X_pca[0]', 'X_pca[1]', 'X_pca[2]', 'X_pca[3]'], 'a list of another length names nothing');
  assert.deepEqual(valuesOf(await reader.getObsField('denoised_proteins[CD19]')), NAMES.map((_, p) => at(p, 2)));
  assert.deepEqual(valuesOf(await reader.getObsField('fates[C]')), NAMES.map((_, p) => sparseAt(p, 2)));
  // Its columns are quantities, not a layout's axes: the file opens on the layout it has beside it.
  const entries = obsmEntries(describeObsmProbes((await reader.probeMapping({ counts: false })).obsm, N));
  assert.deepEqual((await resolveEmbeddingSlots(entries, async () => null)).slots['2d'], { key: 'X_pca', columns: [0, 1] });
  assert.equal(entries.find(entry => entry.key === 'denoised_proteins').reason, 'an array of named columns, drawn when chosen');
  // A name twice names no column.
  const twice = await openReader(file({ protein_names: strings(['CD3', 'CD3', 'CD19']) }));
  assert.deepEqual(twice.reader.obsmFields.fields.filter(field => field.obsm === 'denoised_proteins').map(field => field.key), ['denoised_proteins[0]', 'denoised_proteins[1]', 'denoised_proteins[2]']);
});

/** A tab's reader worker: its requests by name. */
function worker(t) {
  const handle = createAnnDataReaderHandler({ post: () => {} });
  let next = 1;
  const call = async (method, ...args) => {
    const { reply } = await handle({ id: next++, method, args });
    if (reply.error) throw Object.assign(new Error(reply.error.message), { code: reply.error.code ?? null });
    return reply.result;
  };
  t.after(() => call('close'));
  return call;
}

test('a subsample\'s cells read their own values, and a frame\'s categorical is represented against every cell', async t => {
  const call = worker(t);
  const opened = await call('open', { source: pickedFolder(plantedDataset(), 'planted.zarr'), cellSubset: { mode: 'subsample', method: 'uniform', k: 7, seed: 3 } });
  assert.equal(opened.nObs, 7);
  assert.deepEqual(opened.obsmFields.fields.map(field => field.key), (await openReader(plantedDataset())).reader.obsmFields.fields.map(field => field.key));
  const positions = Array.from(await call('readObsNames', null), name => Number(String(name).slice('cell-'.length)));
  assert.equal(new Set(positions).size, 7);
  for (const key of Object.keys(OFFERED)) {
    assert.deepEqual(valuesOf(await call('getObsField', key, null, null, 'decide')), expectedAt(key, positions), key);
    assert.deepEqual(valuesOf(await call('getObsField', key, [2, 5], null, 'decide')), expectedAt(key, positions.slice(2, 5)), `${key} rows 2-5`);
  }
  const shares = await call('subsampleRepresentation', 'table[kind]');
  assert.equal(shares.field, 'table[kind]');
  const all = category => NAMES.filter((_, p) => OFFERED['table[kind]'].at(p) === category).length / N;
  assert.deepEqual(shares.shares.map(share => [share.category, share.all]), [['even', all('even')], ['odd', all('odd')], [null, all(null)]]);
});

test('an obs column of the person\'s own of the same name wins over an obsm column, and the reader forgets what it read under it', async () => {
  const { reader } = await openReader(plantedDataset());
  await reader.getObsField('X_pca[1]');
  const listing = reader.setOwnFieldKeys(['X_pca[1]', 'mine']);
  assert.ok(!listing.fields.some(field => field.key === 'X_pca[1]'));
  assert.ok(listing.unlisted.some(item => item.key === 'X_pca[1]' && /obs holds a column named X_pca\[1\]/.test(item.why)));
  await assert.rejects(reader.getObsField('X_pca[1]'), { code: 'obs-field-not-found' });
  assert.ok(reader.setOwnFieldKeys([]).fields.some(field => field.key === 'X_pca[1]'));
  assert.deepEqual(valuesOf(await reader.getObsField('X_pca[1]')), expectedAt('X_pca[1]', NAMES.map((_, p) => p)));
});

test('an array of n × 2 × 1 is the two columns it holds: listed, drawn and read as they are, a modality\'s too, and copied as the file stores it', async () => {
  const { reader, root } = await openReader(plantedDataset());
  const every = NAMES.flatMap((_, p) => [PLANTED.pca(p, 0), PLANTED.pca(p, 1)]);
  const described = describeObsmProbes((await reader.probeMapping({ counts: false })).obsm, N);
  const item = described.find(entry => entry.key === 'stacked');
  assert.deepEqual([item.usable, obsmWidth(item)], [true, 2]);
  assert.deepEqual(Array.from(await reader.readObsmColumns('stacked', [0, 1])), every);
  assert.equal(described.find(entry => entry.key === 'cube').usable, false, 'four values a cell in two axes are no columns');
  const copied = await openCopy((await copyToMemory(root)).bytes);
  assert.deepEqual(copied.root.get('obsm/stacked').shape, [N, 2, 1]);
  assert.deepEqual(Array.from(await copied.root.get('obsm/stacked').read()), every);

  const joint = await openSource(pickedFolder(group({
    obs: stringFrame(NAMES),
    obsmap: group({ rna: array(Uint32Array.from({ length: N }, (_, p) => p + 1), { dtype: '<u4' }) }),
    mod: group({ rna: plantedDataset() }),
  }, { 'encoding-type': 'MuData', 'encoding-version': '0.1.0', axis: 0 }), 'joint.zarr'));
  const modalities = new AnnDataReader();
  await modalities.open(joint.root, { format: joint.readerFormat, name: joint.name });
  assert.deepEqual(Array.from(await modalities.readObsmColumns('rna:stacked', [0, 1])), every);
});

test('a data frame of numbers is a mapping candidate read as the array of its columns, guessed only where its key names an embedding; other frames and sparse matrices are not drawn', async () => {
  const { reader } = await openReader(plantedDataset());
  const described = describeObsmProbes((await reader.probeMapping({ counts: false })).obsm, N);
  const item = key => described.find(entry => entry.key === key);
  assert.equal(item('fates').usable, true);
  assert.equal(obsmWidth(item('fates')), 2);
  assert.deepEqual([item('table').usable, item('table').reason], [false, 'obsm table, not an array']);
  assert.equal(obsmWidth(item('table')), null);
  assert.deepEqual([item('spr').usable, item('spr').reason], [false, 'sparse obsm arrays cannot be plotted']);
  const read = await reader.readObsmColumns('fates', [1, 0]);
  assert.deepEqual(Array.from(read), NAMES.flatMap((_, p) => [PLANTED.fate(p, 1), PLANTED.fate(p, 0)]));
  await assert.rejects(reader.readObsmColumns('table', [0]), { code: 'anndata-obsm-frame-text' });
  // What the file opens on, and what is turned on, are what its arrays alone give: the table changes neither.
  const entries = obsmEntries(described);
  const arraysAlone = obsmEntries(described.filter(entry => entry.storage !== 'dataframe'));
  const loads = async () => null;
  const { slots } = await resolveEmbeddingSlots(entries, loads);
  assert.deepEqual(slots, (await resolveEmbeddingSlots(arraysAlone, loads)).slots);
  assert.deepEqual(defaultEnabledEmbeddings(entries, slots), defaultEnabledEmbeddings(arraysAlone, slots));
  // Beside a wide array alone, a table of one column (a narrow width) leaves the wide array's first columns shown.
  const wide = obsmEntries(describeObsmProbes([
    { key: 'X_pca', storage: 'dense', shape: [N, 8], dtype: 'float32', numeric: true },
    { key: 'scores', storage: 'dataframe', shape: [N, 1], dtype: 'float32', numeric: true },
  ], N));
  assert.deepEqual((await resolveEmbeddingSlots(wide, loads)).slots['2d'], { key: 'X_pca', columns: [0, 1] });
  // A frame, or an array of named columns, whose key names an embedding is one: what R writes of a UMAP.
  const probe = (key, extra) => ({ key, storage: 'dataframe', shape: [N, 2], dtype: 'float64', numeric: true, ...extra });
  for (const [key, extra] of [['X_umap', {}], ['UMAP_LSI', {}], ['X_umap', { storage: 'dense', named: true }]]) {
    const opened = await resolveEmbeddingSlots(obsmEntries(describeObsmProbes([probe('fates'), probe(key, extra)], N)), loads);
    assert.deepEqual(opened.slots, { '1d': null, '2d': { key, columns: [0, 1] }, '3d': null }, key);
  }
});

test('a file that opens on an array that cannot be drawn says which, why, and what to do', async () => {
  const entries = obsmEntries(describeObsmProbes([{ key: 'X_umap_2d', storage: 'dataframe', shape: [N, 2], dtype: 'object', numeric: false }], N));
  await assert.rejects(resolveEmbeddingSlots(entries, async () => null), error => {
    assert.equal(error.code, 'mapping-embedding-unusable');
    assert.equal(isExplainedFailure(error), true, 'the card says it');
    assert.match(error.message, /X_umap_2d.*obsm table, not an array.*del adata\.obsm\['X_umap_2d'\]/);
    return true;
  });
});

test('a view with nothing drawn offers what the file opens on, else the best array that is drawn only when chosen', () => {
  const none = { '1d': null, '2d': null, '3d': null };
  const offer = (arrays, { defaults = none, computed = [] } = {}) => storedEmbeddingToShow({
    obsm: describeObsmProbes(arrays.map(([key, storage, width, more]) => ({ key, storage, shape: [N, width], dtype: 'float32', numeric: true, ...more })), N),
    defaults: { embeddings: { defaults } },
  }, { isComputed: key => computed.includes(key) });
  assert.deepEqual(offer([['coords', 'dataframe', 2]]), { key: 'coords', columns: [0, 1] });
  assert.deepEqual(offer([['coords', 'dataframe', 2], ['my_umap', 'dataframe', 3]]), { key: 'my_umap', columns: [0, 1, 2] });
  // A wide table is offered by what its name says, never for being a table of numbers.
  assert.equal(offer([['protein_expression', 'dataframe', 30], ['totals', 'dataframe', 1]]), null);
  assert.deepEqual(offer([['X_pca', 'dataframe', 30]]), { key: 'X_pca', columns: [0, 1] });
  // Not what cannot be drawn, nor what a computation made: that is not the file's.
  assert.equal(offer([['table', 'dataframe', 2, { numeric: false }], ['X_diffmap', 'dense', 3]], { computed: ['X_diffmap'] }), null);
  assert.equal(offer([]), null);
  // Emptied since it opened: what it opened on.
  assert.deepEqual(offer([['X_umap', 'dense', 2], ['coords', 'dataframe', 2]], { defaults: { ...none, '2d': { key: 'X_umap', columns: [0, 1] } } }), { key: 'X_umap', columns: [0, 1] });
});

const idOf = recipe => sha256Hex(new TextEncoder().encode(canonicalJson(recipe)));

test('a computed element replaced under its key takes its column fields with it', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  t.after(disk.installAsGlobal());
  const call = worker(t);
  const base = annData({ X: dense(new Float32Array(N * 2), [N, 2]), obs: stringFrame(NAMES), var: stringFrame(['g0', 'g1']), obsm: mapping({}) });
  await call('open', { source: pickedFolder(base, 'base.zarr') });
  /** A diffusion map of `width` components, component j at cell p `seed + p + j / 100`, kept and mounted. */
  const mountDiffmap = async (width, seed) => {
    const recipe = { method: 'diffmap', params: { width, seed }, inputs: [], scope: { cells: null, n: N }, seed: 0, keys: {} };
    const id = await idOf(recipe);
    const claim = await call('computedClaim', id, resultCode('diffmap'));
    const element = await call('computedPut', claim.write, {
      slot: 'obsm', key: 'X_diffmap', role: 'final',
      array: { values: Float32Array.from({ length: N * width }, (_, i) => seed + Math.floor(i / width) + (i % width) / 100), shape: [N, width] },
    });
    await call('computedFinish', claim.write, { recipe, method: 'diffmap' });
    return call('mount', [{ id, code: resultCode('diffmap'), scope: { digest: null }, elements: [{ slot: element.slot, key: element.key, modality: null, form: element.form, about: element.about }] }]);
  };
  const first = await mountDiffmap(15, 0);
  assert.equal(first.obsmFields.fields.filter(field => field.obsm === 'X_diffmap').length, 15);
  const before = await call('getObsField', 'X_diffmap[12]', null, null, 'decide');
  assert.equal(before.values[1], Math.fround(1.12));
  await call('getObsField', 'X_diffmap[3]', null, null, 'decide');
  const second = await mountDiffmap(10, 50);
  assert.deepEqual(second.obsmFields.fields.filter(field => field.obsm === 'X_diffmap').map(field => field.key), Array.from({ length: 10 }, (_, j) => `X_diffmap[${j}]`));
  await assert.rejects(call('getObsField', 'X_diffmap[12]', null, null, 'decide'), { code: 'obs-field-not-found' });
  const after = await call('getObsField', 'X_diffmap[3]', null, null, 'decide');
  assert.equal(after.values[1], Math.fround(51.03));
});

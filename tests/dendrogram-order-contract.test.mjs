/**
 * The order the dot plot and the Genes panel's heatmap give their groups
 * from a dendrogram of their field (`data/anndata/dendrogram-record.js`,
 * `app/analysis/shared/dendrogram-order.js`):
 *
 * - a dendrogram scanpy wrote is read as scanpy reads it (the file of
 *   `scripts/generate-clustering-fixtures.py`), and the same record computed
 *   and mounted is read the same;
 * - of a field, the dendrogram the person computed of it last, else scanpy's
 *   `dendrogram_<groupby>`; of a field of the person's own, the one computed
 *   by that field (by its id, whatever it is called), then, where it derives
 *   from a column (a merge), the column's; of a modality's field, its modality's;
 * - a result keeps what a field of the person's own said of each cell of the
 *   file: the same whichever cells are open and whatever its categories are
 *   called, another once a cell changes group;
 * - of numbered clusters it is one by the clusters the plot shows, never by
 *   those of another run under the same key and numbers, and a file's own is
 *   by the file's column;
 * - it orders the groups while its leaves are the field's categories in
 *   order, a renamed category or field counting as itself; groups a plot
 *   leaves out keep its order and its tree is cut to them; categories merged,
 *   added, removed or reordered, a pooled column, a record that cannot be
 *   read or drawn: none, and why;
 * - the dot plot orders by it and its line says so, or why not, and orders
 *   as without one; the heatmap's group axis takes its order and tree.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { createAnnDataReaderHandler } from '../assets/js/data/anndata-reader-worker.js';
import { readDendrogram } from '../assets/js/data/anndata/dendrogram-record.js';
import { dendrogramOrderFact, dendrogramOrderOf, groupingOfField, isGrouping, readGroupingOfField } from '../assets/js/app/analysis/shared/dendrogram-order.js';
import { DotplotUI, dotplotGroupOrder } from '../assets/js/app/analysis/ui/analysis-types/dotplot-ui.js';
import { ClusteringEngine } from '../assets/js/app/analysis/genes-panel/clustering-engine.js';
import { createCellIdentity } from '../assets/js/data/cell-identity.js';
import { canonicalJson } from '../assets/js/data/anndata/transcode/kept-format.js';
import { sha256Hex } from '../assets/js/utils/sha256.js';
import { resultCode } from '../assets/js/data/kept/result-code.js';
import { categorical, minimalAnnData } from './helpers/anndata-store.mjs';
import { pickedFolder } from './helpers/mounted-twins.mjs';
import { opfsOnDisk } from './helpers/opfs-on-disk.mjs';
import { CATEGORY_LISTING } from './helpers/category-listing.mjs';
import { blockOf } from './helpers/dotplot-blocks.mjs';
import './helpers/anndata-reader-in-process.mjs';

/** A file scanpy wrote, holding `uns['dendrogram_cell_type']` of four planted types (`scripts/generate-clustering-fixtures.py`). */
const SCANPY_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'browser', 'fixtures', 'compute-clustering-first-class.h5ad');

/** A tab's reader worker: its requests by name, answered as the page's client is. */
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

/** The reader a plot reads `uns` through, over a worker. */
const readerOf = call => ({ readUns: (keys, options) => call('readUns', keys, options) });

test('a dendrogram scanpy wrote is read as scanpy reads it, and the same record computed and mounted is read the same', async t => {
  const stored = worker(t);
  await stored('open', { source: { file: new File([readFileSync(SCANPY_FILE)], 'scanpy.h5ad') } });
  const record = await readDendrogram(readerOf(stored), 'dendrogram_cell_type');
  // scanpy's leaves of B, T, NK and Mono (the column's order): B and Mono join first, T and NK next.
  assert.equal(record.groupby, 'cell_type');
  assert.deepEqual(record.categories, ['B', 'T', 'NK', 'Mono']);
  assert.deepEqual(Array.from(record.order), [0, 3, 1, 2]);
  assert.deepEqual([Array.from(record.left), Array.from(record.right)], [[0, 1, 4], [3, 2, 5]]);
  assert.ok(record.height.every((height, s) => height > 0 && (s === 0 || height >= record.height[s - 1])));
  assert.equal(await readDendrogram(readerOf(stored), 'dendrogram_batch'), null, 'no record, none');

  // The same values, computed and mounted on a dataset that stores none.
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  t.after(disk.installAsGlobal());
  const value = await stored('readUns', ['dendrogram_cell_type']);
  const mounted = worker(t);
  await mounted('open', { source: pickedFolder(minimalAnnData({ nObs: 4, obs: { cell_type: categorical(Int8Array.of(0, 1, 2, 3), ['B', 'T', 'NK', 'Mono']) } }), 'computed.zarr') });
  const recipe = { method: 'dendrogram', params: {}, inputs: [], scope: { cells: null, n: 4 }, seed: 0, keys: {} };
  const id = await sha256Hex(new TextEncoder().encode(canonicalJson(recipe)));
  const claim = await mounted('computedClaim', id, resultCode('dendrogram'));
  const put = await mounted('computedPut', claim.write, { slot: 'uns', key: 'dendrogram_cell_type', modality: null, role: 'final', value });
  await mounted('computedFinish', claim.write, { recipe, method: 'dendrogram' });
  await mounted('mount', [{ id, code: resultCode('dendrogram'), scope: { digest: null }, elements: [{ slot: put.slot, key: put.key, modality: put.modality, about: put.about }] }]);
  assert.deepEqual(await readDendrogram(readerOf(mounted), 'dendrogram_cell_type'), record);
});

// ---------------------------------------------------------------------------
// The rule, over a reader that answers planted records.

/** A record as `readUns` reads scanpy's: four groups B, T, NK, Mono; B+Mono at 0.4, T+NK at 0.8, the two at 1.5. */
function scanpyValue({ groupby = ['cell_type'], categories = ['B', 'T', 'NK', 'Mono'], linkage = [0, 3, 0.4, 2, 1, 2, 0.8, 2, 4, 5, 1.5, 4], leaves = [0, 3, 1, 2] } = {}) {
  return {
    groupby,
    categories_ordered: leaves.map(place => categories[place]),
    categories_idx_ordered: Float64Array.from(leaves),
    linkage: { $array: Float64Array.from(linkage), shape: [linkage.length / 4, 4] },
    cor_method: 'pearson',
    linkage_method: 'complete',
  };
}

/** A reader of `uns` holding `records` (by modality, then key), counting its reads. */
function plantedReader(records) {
  const reads = [];
  return {
    reads,
    readUns: async ([key], { modality }) => {
      reads.push(`${modality ?? ''}:${key}`);
      return records[modality ?? '']?.[key] ?? null;
    },
  };
}

/** A field as the page holds it. */
const cellType = (extra = {}) => ({ key: 'cell_type', categories: ['B', 'T', 'NK', 'Mono'], ...extra });

/** The grouping of a field in a state of one feature space (or of `modalities`). */
const groupingOf = (field, modalities = null) => groupingOfField({
  getMappingCandidates: () => ({ modalities: modalities === null ? null : modalities.map(name => ({ name })) }),
}, field);

/** A computed value holding dendrograms of columns, oldest first: `[key, groups, modality?]`. */
const computedOf = (...elements) => ({
  results: elements.map(([key, groups, modality = null]) => ({ elements: [{ slot: 'uns', key, modality, structure: 'uns.hierarchy', about: { groups, categories: [] } }] })),
});

test('the groups take the dendrogram\'s order; groups left out keep it, and its tree is cut to those shown', async () => {
  const reader = plantedReader({ '': { dendrogram_cell_type: scanpyValue() } });
  const all = await dendrogramOrderOf(groupingOf(cellType()), [0, 1, 2, 3], { readUns: reader.readUns, computed: null });
  assert.equal(all.problem, null);
  assert.equal(all.key, 'dendrogram_cell_type');
  assert.deepEqual(Array.from(all.order), [0, 3, 1, 2]);
  assert.deepEqual([Array.from(all.left), Array.from(all.right), Array.from(all.height)], [[0, 1, 4], [3, 2, 5], [0.4, 0.8, 1.5]]);
  // The plot shows Mono, NK and B, in that order: they keep the dendrogram's order among them (B, Mono, NK), and the
  // tree over them joins B and Mono at 0.4, then NK at 1.5 (T, left out, takes its merge with it).
  const some = await dendrogramOrderOf(groupingOf(cellType()), [3, 2, 0], { readUns: reader.readUns, computed: null });
  assert.deepEqual(Array.from(some.order), [2, 0, 1]);
  assert.deepEqual([Array.from(some.left), Array.from(some.right), Array.from(some.height)], [[2, 3], [0, 1], [0.4, 1.5]]);
  // No dendrogram of the field: none, and the plot orders as it does without one.
  assert.equal(await dendrogramOrderOf(groupingOf({ key: 'batch', categories: ['a', 'b'] }), [0, 1], { readUns: reader.readUns, computed: null }), null);
  assert.equal(dendrogramOrderFact(null, 'Instead.'), null);
  const fact = dendrogramOrderFact(all, 'Instead.');
  assert.equal(fact.label, 'Group order');
  assert.ok(fact.value.includes(all.key) && !fact.value.includes('Instead.'), 'it names the dendrogram, and nothing orders them instead');
});

test('a renamed category or field counts as itself; merged, added or reordered categories and a pooled column order nothing, and say why', async () => {
  const reader = plantedReader({ '': { dendrogram_cell_type: scanpyValue() } });
  const source = { readUns: reader.readUns, computed: null };
  // Renamed in this browser: the dataset's names are matched.
  const renamed = cellType({ key: 'types', _originalKey: 'cell_type', categories: ['B cells', 'T', 'NK', 'Mono'], _originalCategories: ['B', 'T', 'NK', 'Mono'] });
  assert.equal((await dendrogramOrderOf(groupingOf(renamed), [0, 1, 2, 3], source)).problem, null);
  // Two categories merged into a field of their own: its own column has none, the column it was made from is stale.
  const merged = { key: 'cell_type (merged)', categories: ['B', 'T + NK', 'Mono'], _sourceField: { kind: 'categorical-obs', sourceKey: 'cell_type' } };
  const stale = await dendrogramOrderOf(groupingOf(merged), [0, 1, 2], source);
  const missOf = ({ key, reason, recorded, now }) => ({ key, reason, recorded, now });
  assert.deepEqual(missOf(stale), { key: 'dendrogram_cell_type', reason: 'stale', recorded: 4, now: 3 });
  assert.ok(stale.problem.includes('obs[\'cell_type\']'), stale.problem);
  assert.deepEqual(reader.reads.slice(-2), [':dendrogram_cell_type (merged)', ':dendrogram_cell_type']);
  // The plot's line says why, then what orders the groups instead.
  const fact = dendrogramOrderFact(stale, 'The groups are clustered instead.');
  assert.ok(fact.value.includes(stale.key) && fact.value.includes(stale.problem) && fact.value.endsWith(' The groups are clustered instead.'), fact.value);
  // A category added, or the categories reordered: none.
  assert.deepEqual(missOf(await dendrogramOrderOf(groupingOf(cellType({ categories: ['B', 'T', 'NK', 'Mono', 'DC'] })), [0, 1], source)),
    { key: 'dendrogram_cell_type', reason: 'stale', recorded: 4, now: 5 });
  assert.deepEqual(missOf(await dendrogramOrderOf(groupingOf(cellType({ categories: ['T', 'B', 'NK', 'Mono'] })), [0, 1], source)),
    { key: 'dendrogram_cell_type', reason: 'stale', recorded: 4, now: 4 });
  // A column of the small groups pooled is no leaf.
  assert.equal((await dendrogramOrderOf(groupingOf(cellType()), [0, -1], source)).reason, 'pooled');
});

test('of a column, the dendrogram the person computed last is taken, else scanpy\'s key; a modality\'s field reads its modality\'s', async () => {
  const reader = plantedReader({
    '': {
      dendrogram_cell_type: scanpyValue(),
      dendrogram_cell_type_2: scanpyValue({ linkage: [1, 2, 0.3, 2, 0, 4, 0.5, 3, 3, 5, 0.9, 4], leaves: [3, 0, 1, 2] }),
      tree_of_leiden: scanpyValue({ groupby: ['leiden'] }),
    },
    rna: { dendrogram_cell_type: scanpyValue({ linkage: [0, 1, 0.1, 2, 2, 3, 0.2, 2, 4, 5, 0.3, 4], leaves: [0, 1, 2, 3] }) },
  });
  const computed = computedOf(['tree_of_leiden', 'leiden'], ['dendrogram_cell_type_2', 'cell_type']);
  const taken = await dendrogramOrderOf(groupingOf(cellType()), [0, 1, 2, 3], { readUns: reader.readUns, computed });
  assert.equal(taken.key, 'dendrogram_cell_type_2');
  assert.deepEqual(Array.from(taken.order), [3, 0, 1, 2]);
  // A modality's field: its own column in its modality's `uns`.
  const rna = await dendrogramOrderOf(groupingOf(cellType({ key: 'rna:cell_type' }), ['rna', 'prot']), [0, 1, 2, 3], { readUns: reader.readUns, computed: null });
  assert.deepEqual(Array.from(rna.order), [0, 1, 2, 3]);
  assert.equal(reader.reads.at(-1), 'rna:dendrogram_cell_type');
  // A column named with a "/" has no scanpy key a store can hold: only a computed one of it is asked for.
  const slashed = plantedReader({});
  assert.equal(await dendrogramOrderOf(groupingOf({ key: 'T/NK', categories: ['a', 'b'] }), [0, 1], { readUns: slashed.readUns, computed: null }), null);
  assert.deepEqual(slashed.reads, []);
  // A field of the person's own: its dendrogram is the one computed by it, never a column's of that name.
  const mine = cellType({ key: 'cell_type', _isUserDefined: true, _userDefinedId: 'user_1' });
  assert.equal(await dendrogramOrderOf(groupingOf(mine), [0, 1, 2, 3], { readUns: reader.readUns, computed }), null);
  // scanpy's key holding the dendrogram of another column orders nothing.
  const other = plantedReader({ '': { dendrogram_cell_type: scanpyValue({ groupby: ['leiden'] }) } });
  const another = await dendrogramOrderOf(groupingOf(cellType()), [0, 1, 2, 3], { readUns: other.readUns, computed: null });
  assert.equal(another.reason, 'other-column');
  assert.ok(another.problem.includes('obs[\'leiden\']') && another.problem.includes('obs[\'cell_type\']'), another.problem);
});

test('a dendrogram computed by a field of the person\'s own orders its groups whatever they are called since, and none once a cell changed group', async () => {
  const names = ['B', 'T', 'NK', 'Mono'];
  const reader = plantedReader({ '': { dendrogram_mine: scanpyValue({ groupby: ['mine'] }), dendrogram_cell_type: scanpyValue() } });
  const result = {
    recipe: { inputs: [{ role: 'groups', key: 'mine', from: { own: 'd' } }] },
    own: { groups: { field: 'user_1', values: 'v', categories: names } },
    elements: [{ slot: 'uns', key: 'dendrogram_mine', modality: null, structure: 'uns.hierarchy', about: { groups: 'mine', categories: names } }],
  };
  /** The page's answer: what groups the result now, with its categories as they are called. */
  const sourceOf = categories => ({
    readUns: reader.readUns, computed: { results: [result] },
    ownGroups: async (asked, role) => (asked === result && role === 'groups' && categories !== null ? { field: {}, codes: () => new Int32Array(), categories, ran: names } : null),
  });
  const mine = (categories, extra = {}) => groupingOf({ key: 'Types', categories, _isUserDefined: true, _userDefinedId: 'user_1', ...extra });
  const renamed = ['B cells', 'T', 'NK', 'Mono'];
  const found = await dendrogramOrderOf(mine(renamed), [0, 1, 2, 3], sourceOf(renamed));
  assert.deepEqual([found.problem, found.key, Array.from(found.order)], [null, 'dendrogram_mine', [0, 3, 1, 2]]);
  // A plot made before the category was renamed still holds its groups under the names of the run.
  assert.equal((await dendrogramOrderOf(mine(names), [0, 1, 2, 3], sourceOf(renamed))).problem, null);
  // A cell in another group since: none, said by the field as it is called now; the column it derives from is not asked.
  const changed = await dendrogramOrderOf(mine(['B + T', 'NK', 'Mono'], { _sourceField: { kind: 'categorical-obs', sourceKey: 'cell_type' } }), [0, 1, 2], sourceOf(null));
  assert.deepEqual([changed.key, changed.reason, changed.recorded, changed.now], ['dendrogram_mine', 'stale', 4, 3]);
  assert.ok(changed.problem.includes('"Types"'), changed.problem);
});

test('a dendrogram by numbered clusters orders those clusters alone, not another run\'s under their key; a file\'s own orders the file\'s column', async () => {
  const numbers = ['0', '1', '2', '3'];
  const byNumber = extra => scanpyValue({ groupby: ['leiden'], categories: numbers, ...extra });
  const { readUns } = plantedReader({ '': { dendrogram_leiden: byNumber(), tree: byNumber({ linkage: [1, 2, 0.3, 2, 0, 4, 0.5, 3, 3, 5, 0.9, 4], leaves: [3, 0, 1, 2] }) } });
  const made = (key, of) => ({
    recipe: { inputs: [{ role: 'groups', key: 'leiden' }] }, clusters: { groups: { of } },
    elements: [{ slot: 'uns', key, modality: null, structure: 'uns.hierarchy', about: { groups: 'leiden', categories: numbers } }],
  });
  /** What orders a plot of the clusters `of` (none: the file's own column). */
  const orderOf = async (of, ...results) => {
    const leiden = { key: 'leiden', categories: numbers, ...(of === undefined ? {} : { _groupsOf: of }) };
    const state = { getFields: () => [leiden], obsData: { fields: [leiden] }, isComputedArray: () => of !== undefined };
    const { key, reason = null, problem } = await dendrogramOrderOf(groupingOfField(state, leiden), [0, 1, 2, 3], { readUns, computed: { results } });
    assert.equal(problem === null, reason === null);
    return [key, reason];
  };
  assert.deepEqual(await orderOf('first', made('dendrogram_leiden', 'first')), ['dendrogram_leiden', null]);
  assert.deepEqual(await orderOf('second', made('dendrogram_leiden', 'first')), ['dendrogram_leiden', 'stale']);
  // An older one by the clusters shown comes before a newer one by others.
  assert.deepEqual(await orderOf('first', made('tree', 'first'), made('dendrogram_leiden', 'second')), ['tree', null]);
  assert.deepEqual([await orderOf(undefined), await orderOf('first')], [['dendrogram_leiden', null], ['dendrogram_leiden', 'stale']]);
});

test('the grouping a result keeps says which cells a field of the person\'s own grouped, by the file\'s cells and not by its categories\' names', async () => {
  const read = (field, identity = createCellIdentity({ nObs: 4 })) => readGroupingOfField({ cellIdentity: identity }, field);
  const mine = (extra = {}) => ({ key: 'Types', kind: 'category', categories: ['a', 'b'], codes: Uint8Array.of(0, 1, 1, 0), _isUserDefined: true, _userDefinedId: 'user_1', ...extra });
  const grouping = await read(mine());
  assert.equal(isGrouping(grouping, [0, 1]), true);
  const { values, ...column } = grouping.columns[0];
  assert.deepEqual([column, grouping.categories], [{ key: 'Types', modality: null, user: 'user_1' }, ['a', 'b']]);
  // What a saved AnnData compares it with: the codes as 32-bit integers, −1 for no category.
  const digestOf = codes => sha256Hex(new Uint8Array(Int32Array.from(codes).buffer));
  assert.equal(values, await digestOf([0, 1, 1, 0]));
  assert.equal((await read(mine({ key: 'Kinds', categories: ['A', 'B'] }))).columns[0].values, values);
  assert.equal((await read(mine({ codes: Uint8Array.of(0, 1, 0, 0) }))).columns[0].values, await digestOf([0, 1, 0, 0]));
  // Some of the cells open: a cell that is not open is in no category.
  const some = createCellIdentity({ nObs: 4, kept: Uint32Array.of(1, 3) });
  assert.equal((await read(mine({ codes: Uint8Array.of(1, 0) }), some)).columns[0].values, await digestOf([-1, 1, -1, 0]));
  // A column of the dataset is the dataset's own.
  assert.deepEqual((await read(cellType())).columns, [{ key: 'cell_type', modality: null }]);
});

test('a record that cannot be read or drawn orders nothing and says why; a stopped read stops', async () => {
  // Each defect said by its key beside the words, and the words naming the record.
  const defectOf = async value => {
    const decided = await dendrogramOrderOf(groupingOf(cellType()), [0, 1, 2, 3], { readUns: plantedReader({ '': { dendrogram_cell_type: value } }).readUns, computed: null });
    assert.equal(decided.reason, 'unreadable');
    assert.ok(decided.problem.includes('dendrogram_cell_type'), decided.problem);
    return decided.defect;
  };
  assert.equal(await defectOf({ $array: Float64Array.of(1), shape: [1] }), 'not-a-record');
  assert.equal(await defectOf(scanpyValue({ groupby: ['cell_type', 'batch'] })), 'groupby');
  assert.equal(await defectOf(scanpyValue({ leaves: [0, 3, 3, 2] })), 'leaf-places');
  assert.equal(await defectOf(scanpyValue({ linkage: [0, 3, 0.4, 2, 1, 2, 0.8, 2] })), 'linkage-shape');
  assert.equal(await defectOf(scanpyValue({ linkage: [0, 3, 0.4, 2, 0, 2, 0.8, 2, 4, 5, 1.5, 4] })), 'linkage-twice');
  assert.equal(await defectOf(scanpyValue({ linkage: [0, 3, 0.4, 2, 1, 2, NaN, 2, 4, 5, 1.5, 4] })), 'linkage-height');
  assert.equal(await defectOf(scanpyValue({ linkage: [0, 3, 0.4, 2, 1, 2, 0.8, 3, 4, 5, 1.5, 4] })), 'linkage-size');
  // Leaves that are not the linkage's order: its tree would cross them.
  assert.equal(await defectOf(scanpyValue({ leaves: [3, 0, 1, 2] })), 'leaf-order');
  const failing = { readUns: async () => { throw new Error('The store is gone.'); }, computed: null };
  const unread = await dendrogramOrderOf(groupingOf(cellType()), [0, 1], failing);
  assert.equal(unread.defect, 'unread');
  assert.ok(unread.problem.includes('The store is gone.'), 'the store\'s own words are kept');
  const stopped = new AbortController();
  stopped.abort();
  const stop = Object.assign(new Error('stopped'), { name: 'AbortError' });
  const cancelled = { readUns: async () => { throw stop; }, computed: null, signal: stopped.signal };
  await assert.rejects(dendrogramOrderOf(groupingOf(cellType()), [0, 1], cancelled), error => error === stop);
});

// ---------------------------------------------------------------------------
// The plots.

/** A dot plot summary of two genes over the four groups, each gene's means a ramp that clusters them otherwise. */
function dotSummary() {
  const genes = ['G1', 'G2'];
  const groups = ['B', 'T', 'NK', 'Mono'];
  const means = [1, 2, 3, 4, 4, 3, 2, 1];
  const cells = genes.length * groups.length;
  return {
    groupBy: 'cell_type', blocks: [blockOf(genes, { counts: false })], bins: 1, cells: 'all', cutoff: 0,
    genes, geneSets: [{ name: 'Set', start: 0, end: 2 }], groups, split: null, sizes: [10, 10, 10, 10],
    range: new Float64Array(4), histogram: new Uint32Array(cells),
    sum: Float64Array.from(means, mean => mean * 10), expressing: new Uint32Array(cells).fill(10), sumExpressing: Float64Array.from(means, mean => mean * 10),
    measured: new Uint32Array(cells).fill(10), unmatched: [], unreadGroups: [], fields: [], fieldMatrix: null, shared: [],
    grouping: groupingOf(cellType()), groupCategories: [0, 1, 2, 3],
  };
}

const DISPLAY = { plot: 'dot', swapAxes: false, scale: 'none', meanOnlyExpressing: false, colorMap: 'Reds', maxDotSize: 'auto', groupOrder: 'dendrogram' };

test('the dot plot orders its groups by the dendrogram and says so, or says why not and clusters them as without one', async () => {
  const ui = Object.create(DotplotUI.prototype);
  ui._resultContainer = null;
  const field = cellType();
  ui.dataLayer = { ...CATEGORY_LISTING, state: { obsData: { fields: [field] } } };
  const reader = plantedReader({ '': { dendrogram_cell_type: scanpyValue() } });
  ui.comparisonModule = { computedResults: () => ({ readUns: reader.readUns, value: () => null }) };
  const summary = dotSummary();
  ui._lastResult = { summary, data: null, dendrogram: null };
  const ordered = await ui._rebuildForDisplay(DISPLAY);
  assert.deepEqual(ordered.data.groups, ['B', 'Mono', 'T', 'NK']);
  const said = ui._resultSay(ordered);
  assert.deepEqual(said.facts, [dendrogramOrderFact(ordered.dendrogram, '')], 'the line says the order the groups took');
  assert.equal(ordered.dendrogram.problem, null);
  // As in the field: the dendrogram is not read.
  const reads = reader.reads.length;
  assert.deepEqual((await ui._rebuildForDisplay({ ...DISPLAY, groupOrder: 'field' })).data.groups, ['B', 'T', 'NK', 'Mono']);
  assert.equal(reader.reads.length, reads);
  // Its field listed in another order since: the groups follow it, drawn and tabled, the groups' own numbers as they were.
  field._categoryOrder = [3, 2, 1, 0];
  assert.deepEqual((await ui._rebuildForDisplay({ ...DISPLAY, groupOrder: 'field' })).data.groups, ['Mono', 'NK', 'T', 'B']);
  assert.deepEqual((await ui._rebuildForDisplay({ ...DISPLAY, groupOrder: 'size' })).data.groups, ['Mono', 'NK', 'T', 'B'], 'groups of as many cells too');
  ui._requireOptions = () => DISPLAY;
  assert.deepEqual([...new Set(ui.tableFile().csv.split('\n').slice(1).map(line => line.split(',')[0]))], ['Mono', 'NK', 'T', 'B']);
  assert.deepEqual((await ui._rebuildForDisplay(DISPLAY)).data.groups, ['B', 'Mono', 'T', 'NK'], 'the dendrogram\'s order is its own');
  field._categoryOrder = null;
  // Its categories merged since: the groups are clustered by the genes' means, as without one, and the line says why.
  const clustered = (await dotplotGroupOrder(summary, DISPLAY, null, [0, 1, 2, 3])).map(group => summary.groups[group]);
  summary.grouping = groupingOf({ key: 'cell_type (merged)', categories: ['B', 'T + NK', 'Mono'], _sourceField: { sourceKey: 'cell_type' } });
  summary.groupCategories = [0, 1, 1, 2];
  const fallen = await ui._rebuildForDisplay(DISPLAY);
  assert.deepEqual(fallen.data.groups, clustered);
  assert.notDeepEqual(clustered, ['B', 'Mono', 'T', 'NK']);
  assert.deepEqual([fallen.dendrogram.reason, fallen.dendrogram.recorded, fallen.dendrogram.now], ['stale', 4, 3]);
  const why = ui._resultSay(fallen);
  assert.deepEqual(why.facts.map(({ tone }) => tone), ['warning']);
  assert.ok(why.facts[0].value.includes(fallen.dendrogram.problem), why.facts[0].value);
});

test('the heatmap\'s groups take the dendrogram\'s order and tree, and keep their own clustering without one', async () => {
  const reader = plantedReader({ '': { dendrogram_cell_type: scanpyValue() } });
  // Columns Mono, T, B (places 3, 1, 0): the dendrogram orders them B, Mono, T.
  const decided = await dendrogramOrderOf(groupingOf(cellType()), [3, 1, 0], { readUns: reader.readUns, computed: null });
  const matrix = { values: Float32Array.of(1, 2, 3, 3, 1, 2), nRows: 2, nCols: 3 };
  const engine = new ClusteringEngine();
  const given = await engine.clusterMatrix({ matrix, clusterGenes: false, clusterGroups: true, colTree: decided, memoryBudgetBytes: 2 ** 20 });
  assert.deepEqual(given.colOrder, [2, 0, 1]);
  const root = given.colDendrogram;
  assert.deepEqual([root.height, root.left.height, root.left.left.id, root.left.right.id, root.right.id], [1.5, 0.4, 2, 0, 1]);
  // Groups not clustered: the tree is not taken.
  assert.deepEqual((await engine.clusterMatrix({ matrix, clusterGenes: false, clusterGroups: false, colTree: decided, memoryBudgetBytes: 2 ** 20 })).colOrder, [0, 1, 2]);
  // A tree that does not order every column is refused.
  await assert.rejects(engine.clusterMatrix({ matrix: { values: new Float32Array(8), nRows: 2, nCols: 4 }, clusterGenes: false, clusterGroups: true, colTree: decided, memoryBudgetBytes: 2 ** 20 }), { code: 'clustering-column-tree' });
});

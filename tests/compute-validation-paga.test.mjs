/**
 * The method `paga` (`assets/js/app/compute/methods/paga.js`,
 * `kernels/paga.js`), held to scanpy's `tl.paga` (model v1.2, run as a black
 * box by `scripts/generate-palantir-reference.py`: its PAGA needs igraph) on
 * Pancreas, on both graphs PAGA can count: the 15 exact neighbours'
 * directed `distances` of the trajectory reference, and the file's stored
 * connectivities, whose entries stand in for distances. The connectivities
 * are compared number for number, the tree where no tie decides it, the
 * sizes and the pairs at the overlay's thresholds as they are. The program
 * itself is held by `numerics-trajectory`; this file holds the method: its
 * recipe, the elements it writes as scanpy writes them, its summary, and a
 * run of it on a page, with what it needs made first.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { keysAt } from '../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { createResolver } from '../assets/js/app/compute/resolve.js';
import { COUNTING, PAGA_KERNEL } from '../assets/js/app/compute/kernels/paga.js';
import { openDatasetStore } from '../assets/js/data/anndata/open.js';
import { AnnDataReader } from '../assets/js/data/anndata/reader.js';
import { exampleCounted } from '../assets/js/numerics/programs/paga.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { siblingRoot, skipAbsentSibling } from '../scripts/shared-files.mjs';
import { computeInline } from './helpers/compute-inline.mjs';
import { DATASET_KEY, GROUPS, openComputePage, readElement } from './helpers/compute-page.mjs';
import { graphOnCells } from './helpers/graph-on-cells.mjs';

const METHOD = methodOf('paga');
const DEFAULTS = METHOD.options.defaults();
const FIXTURES = new URL('./fixtures/compute/trajectory-reference/', import.meta.url);
const PALANTIR = JSON.parse(readFileSync(new URL('palantir.json', FIXTURES), 'utf8'));
const TRAJECTORY = JSON.parse(readFileSync(new URL('trajectory.json', FIXTURES), 'utf8'));
const DATASETS_ROOT = siblingRoot('cellucid-datasets');
const TYPES = { f32: Float32Array, i32: Int32Array, u16: Uint16Array };

/** An array of the trajectory reference (`{file, type}`), as its typed array. */
function fixtureArray({ file, type }) {
  const bytes = readFileSync(new URL(file, FIXTURES));
  return new TYPES[type](bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

/**
 * A run of PAGA alone on a labeling and a graph handed over, computed in
 * this thread as the page computes it: `distances` says whether the graph is
 * a neighbors result's distances.
 */
function pagaRun({ codes, graph, categories, key = 'clusters', distances = true, options = {} }) {
  const params = { ...DEFAULTS, ...options };
  const shape = { cells: codes.length, entriesMost: graph.indices.length, labeling: { key, categories: categories.length }, distances };
  const resolved = PAGA_KERNEL.resolve(params, shape);
  const [made] = computeInline([{
    method: METHOD, params, resolved, shape,
    keys: keysAt(METHOD, { params: { ...params, ...resolved.params } }).written,
    inputs: { groups: { key, columns: null }, graph: { key: distances ? 'distances' : 'connectivities', columns: null } },
    arrays: { groups: { codes }, graph: { indptr: graph.indptr, indices: graph.indices, data: graph.data } },
    answers: { groups: { codes: { categories } } },
  }]);
  return { made, resolved };
}

/** The record a run wrote (`uns['paga']`) as a dense matrix of connectivities, the tree's edges and its sizes. */
function writtenOf(made) {
  const record = made.elements.find(element => element.key === 'paga');
  const sizes = made.elements.find(element => element.key.endsWith('_sizes'));
  const { connectivities, connectivities_tree: tree } = record.value;
  const [n] = connectivities.$sparse.shape;
  const dense = Array.from({ length: n }, () => new Float64Array(n));
  const { indptr, indices, data } = connectivities.$sparse;
  for (let i = 0; i < n; i++) for (let e = indptr[i]; e < indptr[i + 1]; e++) dense[i][indices[e]] = data[e];
  const edges = [];
  for (let i = 0; i < n; i++) for (let e = tree.$sparse.indptr[i]; e < tree.$sparse.indptr[i + 1]; e++) edges.push([i, tree.$sparse.indices[e], tree.$sparse.data[e]]);
  return { record, n, dense, edges, sizes: Array.from(sizes.value.$array) };
}

/** A folder on this disk as a person picks it. */
function pickedFolder(dir) {
  const files = new Map();
  const walk = (at, relative) => {
    for (const name of readdirSync(at)) {
      const full = path.join(at, name);
      const inside = relative === '' ? name : `${relative}/${name}`;
      if (statSync(full).isDirectory()) walk(full, inside);
      else files.set(inside, new File([readFileSync(full)], name));
    }
  };
  walk(dir, '');
  return { files, rootName: path.basename(dir) };
}

/**
 * Pancreas as the reference read it: its `clusters` (codes in the reader's
 * order and in original order, the categories) and its stored graph in the
 * reader's order. Null where cellucid-datasets is not checked out.
 */
async function pancreas(t) {
  if (DATASETS_ROOT === null) return null;
  const opened = await openDatasetStore({ source: pickedFolder(path.join(DATASETS_ROOT, 'anndata', 'pancreas.zarr')) }, { decodedChunkCacheBytes: 1 << 26 });
  const reader = new AnnDataReader();
  await reader.open(opened.root, { format: opened.readerFormat, name: opened.name, link: opened.link ?? null });
  t.after(() => reader.close());
  const clusters = await reader.getObsField(PALANTIR.paga.groups.key);
  const positions = (await reader.getObsField('cellucid_original_position')).values;
  const codes = Int32Array.from(clusters.codes);
  const original = new Int32Array(codes.length);
  for (let row = 0; row < codes.length; row++) original[Number(positions[row])] = codes[row];
  const stored = await graphOnCells(reader, 'connectivities');
  return {
    categories: [...clusters.categories], codes, original,
    stored: { indptr: Int32Array.from(stored.indptr), indices: stored.indices, data: Float32Array.from(stored.data) },
  };
}

test('paga is the method whose kernel this file validates', () => {
  assert.equal(METHOD.kernel, PAGA_KERNEL);
  assert.equal(METHOD.family, 'trajectory');
});

test('paga: its recipe records the groups it ran by, the model, the graph counted, the layout and the seed', () => {
  const shape = labeling => ({ cells: 100, entriesMost: 900, labeling, distances: true });
  assert.deepEqual(PAGA_KERNEL.resolve({ ...DEFAULTS, random_state: 4 }, shape({ key: 'clusters', categories: 8 })), {
    params: { groups: 'clusters', model: 'v1.2', counted: COUNTING.directed, layout: 'fr', dimensions: 2, threshold: 0.01, iterations: 500 }, seed: 4, columns: {},
  });
  assert.equal(PAGA_KERNEL.resolve(DEFAULTS, { ...shape({ key: 'leiden', categories: 3 }), distances: false }).params.counted, COUNTING.symmetric);
  // A labeling a step of the run makes is planned before its categories are known: the recipe is the same.
  assert.deepEqual(PAGA_KERNEL.resolve(DEFAULTS, shape({ key: 'leiden', categories: null })).params.groups, 'leiden');
  // The keys scanpy writes: the record, and the sizes under the groups' key, both moving with a number or a name.
  const at = (params, number = 1) => keysAt(METHOD, { params: { ...DEFAULTS, ...params, ...PAGA_KERNEL.resolve({ ...DEFAULTS, ...params }, shape({ key: 'cell_type', categories: 4 })).params }, number }).written;
  assert.deepEqual(at({}), { paga: 'paga', sizes: 'cell_type_sizes' });
  assert.deepEqual(at({}, 2), { paga: 'paga_2', sizes: 'cell_type_sizes_2' });
  assert.deepEqual(at({ key_added: 'raw' }), { paga: 'paga_raw', sizes: 'cell_type_sizes_raw' });
  assert.throws(() => PAGA_KERNEL.resolve(DEFAULTS, { cells: 10, entriesMost: 9, labeling: null, distances: true }), /by the groups of a labeling/);
  assert.throws(() => PAGA_KERNEL.resolve(DEFAULTS, { cells: 10, entriesMost: 9, labeling: { key: 'a', categories: 2 } }), /its distances or as itself/);
});

test('paga against scanpy on Pancreas: the connectivities number for number on the neighbours\' distances and on the stored graph, the tree where no tie decides, the sizes and the pairs at each threshold', async t => {
  const data = await pancreas(t);
  if (skipAbsentSibling(t, data !== null, 'cellucid-datasets is not checked out beside this repository')) return;
  assert.deepEqual(data.categories, PALANTIR.paga.groups.categories);
  const knn = TRAJECTORY.datasets.pancreas.knn15.distances;
  const runs = {
    knn15: { codes: data.original, graph: { indptr: fixtureArray(knn.indptr), indices: Int32Array.from(fixtureArray(knn.indices)), data: fixtureArray(knn.data) }, distances: true },
    stored: { codes: data.codes, graph: data.stored, distances: false },
  };
  for (const [name, run] of Object.entries(runs)) {
    const reference = PALANTIR.paga.graphs[name];
    const { made } = pagaRun({ ...run, categories: data.categories });
    const written = writtenOf(made);
    assert.equal(written.n, data.categories.length);
    written.dense.forEach((row, i) => row.forEach((value, j) => {
      assert.equal(value, reference.connectivities[i][j], `${name}: the connectivity of ${data.categories[i]} and ${data.categories[j]}`);
    }));
    assert.deepEqual(written.sizes, reference.sizes, `${name}: each group's cells`);
    // The weights of a maximum spanning tree are one multiset whatever breaks a tie; its edges are one set where no tie decides.
    const referenceEdges = [];
    reference.tree.forEach((row, i) => row.forEach((value, j) => { if (value !== 0) referenceEdges.push([Math.min(i, j), Math.max(i, j), value]); }));
    const byPair = edges => edges.map(([a, b]) => `${Math.min(a, b)}-${Math.max(a, b)}`).sort();
    assert.deepEqual(written.edges.map(([, , w]) => w).sort(), referenceEdges.map(([, , w]) => w).sort(), `${name}: the tree's connectivities`);
    const upper = written.dense.flatMap((row, i) => Array.from(row.subarray(i + 1)).filter(value => value > 0));
    const tied = new Set(upper.filter((value, at) => upper.indexOf(value) !== at));
    const untied = edges => byPair(edges.filter(([, , w]) => !tied.has(w)));
    assert.deepEqual(untied(written.edges), untied(referenceEdges), `${name}: the tree's edges that no tie decides`);
    assert.equal(written.edges.length, reference.treeEdges);
    for (const threshold of PALANTIR.paga.thresholds) {
      assert.equal(upper.filter(value => value >= threshold).length, reference.pairsAtLeast[String(threshold)], `${name}: the pairs at ${threshold} or more`);
    }
    assert.equal(made.summary.edges, reference.pairsAtLeast['0.01']);
    assert.equal(made.summary.tree_edges, reference.treeEdges);
    assert.equal(made.summary.distances, run.distances);
    assert.equal(made.summary.cells, TRAJECTORY.datasets.pancreas.cells);
  }
});

test('paga writes scanpy\'s record of the groups, with their layout, the categories its rows are, and the sizes under the groups\' key', () => {
  const graph = exampleCounted(makeStream(5), { n: 300, groups: 5, neighbors: 7, ungrouped: 6, spare: 0 });
  // Five groups of cells and a sixth category with none.
  const categories = ['Ductal', 'Alpha', 'Beta', 'Delta', 'Epsilon', 'Unused'];
  const { made, resolved } = pagaRun({ codes: graph.codes, graph, categories, key: 'clusters' });
  assert.deepEqual(made.elements.map(element => [element.slot, element.key, element.role]), [['uns', 'paga', 'final'], ['uns', 'clusters_sizes', 'final']]);
  const { record, n, dense, edges, sizes } = writtenOf(made);
  assert.equal(n, categories.length, 'one row a category, one with no cell too');
  assert.deepEqual(Object.keys(record.value), ['connectivities', 'connectivities_tree', 'groups', 'pos']);
  assert.equal(record.value.groups, 'clusters');
  assert.deepEqual(record.value.connectivities.$sparse.shape, [6, 6]);
  assert.equal(record.value.connectivities.$sparse.format, 'csr');
  assert.deepEqual(record.value.pos.shape, [6, 2]);
  assert.equal(record.value.pos.$array.length, 12);
  assert.ok(Array.from(record.value.pos.$array).every(Number.isFinite));
  // Both are by the categories the labeling had, in order: what every writer holds the object's column against.
  for (const element of made.elements) assert.deepEqual(element.labeling, { key: 'clusters', categories });
  // Symmetric, no diagonal, at most 1; the category with no cell joined to none.
  dense.forEach((row, i) => row.forEach((value, j) => {
    assert.equal(value, dense[j][i]);
    assert.ok(value >= 0 && value <= 1);
    if (i === j || i === 5 || j === 5) assert.equal(value, 0);
  }));
  assert.ok(edges.every(([a, b]) => a < b), 'each tree edge once, in the row of its smaller group');
  assert.equal(edges.length, 4, 'a tree through the five groups with cells');
  assert.deepEqual(sizes, [59, 59, 59, 59, 58, 0]);
  assert.deepEqual(made.summary, { cells: 294, groups: 6, pairs: made.summary.pairs, edges: made.summary.edges, tree_edges: 4, ungrouped: 6, distances: true });
  assert.deepEqual(METHOD.notes(made.summary), ['6 cells in no category are left out: no edge to or from a cell in no category is counted.']);
  assert.equal(resolved.params.counted, COUNTING.directed);
  // Counted from the connectivities alone, the summary and the notes say so.
  const symmetric = pagaRun({ codes: graph.codes, graph, categories, distances: false }).made;
  assert.equal(symmetric.summary.distances, false);
  assert.match(METHOD.notes(symmetric.summary)[0], /no distances beside it/);
});

test('paga on a page: a stored graph alone counted both ways by the clusters\' names, and with no graph and no field to group by, neighbors and Leiden clusters made first, the groups read once they are made', async t => {
  // A stored graph with no distances beside it; the stored leiden, a clustering, by its name.
  const stored = await openComputePage(t, { dataset: { graph: true, labels: true } });
  const price = await stored.compute.priceRun('compute.paga', {});
  assert.deepEqual(price.steps.map(step => [step.method, step.why]), [['paga', 'asked']]);
  const outcome = await stored.act('compute.paga', {});
  assert.equal(outcome.groups, 2);
  assert.equal(outcome.distances, false);
  assert.deepEqual(outcome.arrays, [{ slot: 'uns', key: 'paga' }, { slot: 'uns', key: 'leiden_sizes' }]);
  const sizes = await readElement(stored, outcome.result, 'uns', 'leiden_sizes');
  assert.deepEqual(Array.from(Object.values(sizes.parts)[0]), [stored.n / 2, stored.n / 2]);

  // A stored graph with its distances beside it (its record names them): the distances are counted, as scanpy does.
  const distances = await openComputePage(t, { dataset: { graph: true, distances: true, labels: true } });
  const counted = await distances.act('compute.paga', {});
  assert.equal(counted.distances, true);
  const planted = Array.from({ length: distances.n }, (_, cell) => [1, GROUPS.length].map(step => cell + step).filter(other => other < distances.n));
  const { made: inline } = pagaRun({
    codes: Int32Array.from({ length: distances.n }, (_, cell) => cell % 2), graph: graphOf(planted), categories: ['0', '1'], key: 'leiden',
  });
  const record = await readElement(distances, counted.result, 'uns', 'paga');
  const expected = inline.elements[0].value.connectivities.$sparse;
  assert.deepEqual(record.literals.value.groups, 'leiden');
  assert.equal(expected.indptr[2], 2, 'the two clusters are joined');
  assert.deepEqual(Array.from(record.parts['connectivities/indices']), Array.from(expected.indices.subarray(0, expected.indptr[2])));
  assert.deepEqual(Array.from(record.parts['connectivities/data']), Array.from(expected.data.subarray(0, expected.indptr[2])), 'the connectivities of the distances the file stores');

  // No graph and no categorical field: neighbors, then clusters of them, then PAGA by those clusters of the distances
  // made with the graph.
  const bare = await openComputePage(t, { dataset: { categorical: false } });
  const before = await bare.compute.priceRun('compute.paga', {});
  assert.deepEqual(before.steps.map(step => [step.method, step.why]), [['neighbors', 'needs'], ['leiden', 'needs'], ['paga', 'asked']], 'one neighbors run for both');
  const made = await bare.act('compute.paga', {});
  const leiden = bare.computed.value().results.find(result => result.method === 'leiden');
  const clusters = leiden.elements.find(element => element.slot === 'obs').about.categories;
  assert.equal(made.groups, clusters.length, 'PAGA is by every cluster Leiden made, read once it was stored');
  assert.equal(made.distances, true);
  assert.ok(made.groups >= GROUPS.length);
});

test('paga by a modality\'s grouping is that modality\'s own, as scanpy run on the modality writes it: its record and sizes in its uns, by its own column, which the overlay\'s reader holds it to', async t => {
  const page = await openComputePage(t, { dataset: { n: 480, graph: true, adt: 400, modalityGroups: true } });
  const field = page.state.obsData.fields.find(each => (each._originalKey ?? each.key) === 'hto:cell_type');
  assert.ok(field !== undefined, page.state.obsData.fields.map(each => each.key).join(', '));
  const outcome = await page.act('compute.paga', { groups: 'hto:cell_type' });
  // sc.tl.paga(mdata['hto'], groups='cell_type'): uns['paga'] and uns['cell_type_sizes'] of the modality, nothing renamed.
  assert.deepEqual(outcome.arrays, [{ slot: 'uns', key: 'paga', modality: 'hto' }, { slot: 'uns', key: 'cell_type_sizes', modality: 'hto' }]);
  assert.deepEqual(outcome.notes.filter(note => note.includes('is named')), []);
  const result = page.computed.value().results.find(each => each.id === outcome.result);
  for (const element of result.elements) assert.deepEqual([element.modality, element.about.groups, element.about.categories], ['hto', 'cell_type', [...GROUPS]]);
  const record = await readElement(page, outcome.result, 'uns', 'paga', 'hto');
  assert.equal(record.literals.value.groups, 'cell_type');
  // The overlay's reader: listed as the modality's, by its column, and read with its sizes under scanpy's key.
  const listed = (await page.adapter.listAbstractions()).filter(entry => entry.computed);
  assert.deepEqual(listed.map(entry => [entry.key, entry.modality, entry.groups, entry.problem]), [['paga', 'hto', 'cell_type', null]]);
  const read = await page.adapter.readPaga('paga', { modality: 'hto' });
  assert.deepEqual(Array.from(read.sizes), GROUPS.map(() => page.n / GROUPS.length));
  // Made again from its recipe, it is the same modality's, by the same column.
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const [again] = await resolver.recipePlans({ id: result.id, recipe: result.recipe }, () => null);
  assert.deepEqual([again.modality, again.shape.labeling.key], ['hto', 'cell_type']);
  // A UMAP started from it reads it of the modality, its cells' groups by the modality's column.
  const umap = await page.act('compute.umap', { init_pos: 'paga', maxiter: 20 });
  assert.deepEqual({ groups: umap.start_groups, ungrouped: umap.start_ungrouped }, { groups: GROUPS.length, ungrouped: 0 });
  assert.deepEqual(umap.arrays.map(array => array.modality), ['hto', 'hto']);
});

test('paga by the grouping of a modality that measured some of the cells counts those cells alone, on the cells asked, with the graph it makes first', async t => {
  const page = await openComputePage(t, { dataset: { n: 480, adt: 400, modalityGroups: 'adt' } });
  const price = await page.compute.priceRun('compute.paga', { groups: 'adt:cell_type' });
  assert.deepEqual(price.steps.map(step => [step.method, step.why]), [['neighbors', 'needs'], ['paga', 'asked']]);
  const outcome = await page.act('compute.paga', { groups: 'adt:cell_type' });
  assert.deepEqual(outcome.arrays, [{ slot: 'uns', key: 'paga', modality: 'adt' }, { slot: 'uns', key: 'cell_type_sizes', modality: 'adt' }]);
  // A cell the modality did not measure is in no group of its column: left out, as scanpy on the modality never sees it.
  assert.deepEqual([outcome.cells, outcome.ungrouped], [400, 80]);
  const [neighbors, paga] = ['neighbors', 'paga'].map(method => page.computed.value().results.find(result => result.method === method));
  assert.deepEqual([neighbors.recipe.scope.n, paga.recipe.scope.n], [480, 480], 'one set of cells, the graph\'s');
  const read = await page.adapter.readPaga('paga', { modality: 'adt' });
  assert.equal(read.problem, null);
  assert.equal(Array.from(read.sizes).reduce((sum, size) => sum + size, 0), 400);
});

test('paga on a modality\'s graph counts the distances its record names in the modality, as on a graph stored at the root', async t => {
  const modal = await openComputePage(t, { dataset: { n: 480, graph: true, distances: true, labels: true, adt: 400, modalityGraph: true } });
  const plans = await modal.compute.priceRun('compute.paga', { graph: 'hto:connectivities' });
  assert.deepEqual(plans.steps.map(step => [step.method, step.why]), [['paga', 'asked']]);
  const outcome = await modal.act('compute.paga', { graph: 'hto:connectivities' });
  assert.equal(outcome.distances, true);
  const result = modal.computed.value().results.find(each => each.id === outcome.result);
  assert.deepEqual(result.recipe.inputs.find(input => input.role === 'graph'), {
    role: 'graph', slot: 'obsp', key: 'hto:distances', modality: null, from: { file: DATASET_KEY }, columns: null, directed: true,
  });
  // The same graph and distances at the root: the same graph of groups.
  const root = await openComputePage(t, { dataset: { n: 480, graph: true, distances: true, labels: true, adt: 400 } });
  const rooted = await root.act('compute.paga', { graph: 'connectivities' });
  const parts = async (page, id) => (await readElement(page, id, 'uns', 'paga')).parts;
  assert.deepEqual(await parts(modal, outcome.result), await parts(root, rooted.result));
});

/** A directed graph whose row `cell` lists `rows[cell]`, a weight of 1 each. */
function graphOf(rows) {
  const indptr = new Int32Array(rows.length + 1);
  rows.forEach((row, cell) => { indptr[cell + 1] = indptr[cell] + row.length; });
  return { indptr, indices: Int32Array.from(rows.flat()), data: new Float32Array(indptr[rows.length]).fill(1) };
}

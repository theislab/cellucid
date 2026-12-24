/**
 * The method `leiden` (`assets/js/app/compute/methods/leiden.js`,
 * `kernels/leiden.js`), held to planted groups, to another implementation's
 * clusters of the same graph (networkx's Louvain) and to numbers computed
 * here independently. The program it runs is held by `numerics-leiden`;
 * this file holds the method: what its recipe records, the column it writes
 * and its `uns` record as scanpy writes it, and its summary.
 *
 * A refinement (`restrict_to`, sub-clustering) is held to networkx's Louvain
 * on the subgraph scanpy's `restrict_adjacency` cuts, to the column scanpy's
 * `rename_groups` writes of it, and to the program's own clusters of that
 * subgraph handed over whole; then on a page: its name, its colors, a
 * refinement of what it refined in place, Undo, and what a replay meets.
 *
 * scanpy's own Leiden is not a reference here: it runs igraph or leidenalg,
 * which are GPL. Its record is the one its documentation states:
 * `uns[key]['params']` with `resolution`, `random_state` and `n_iterations`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { LEIDEN_KERNEL } from '../assets/js/app/compute/kernels/leiden.js';
import { keysAt, refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { plainSentence } from '../assets/js/app/actions/targets/names.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { indexOf } from '../assets/js/app/compute/computed-value.js';
import { getNotificationCenter } from '../assets/js/app/notification-center.js';
import { replayPlanOf } from '../assets/js/app/history/replay.js';
import { createColorsDomain } from '../assets/js/app/state/domains/colors.js';
import { categoricalStorageForCount } from '../assets/js/data/categorical-storage-contract.js';
import { categoryPaletteColor } from '../assets/js/data/palettes.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { LEIDEN } from '../assets/js/numerics/programs/leiden.js';
import { CODES_SUBSET } from '../assets/js/numerics/programs/codes-subset.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { computeInline } from './helpers/compute-inline.mjs';
import { adjustedRand, graphOfEdges, inducedGraph, modularityOf } from './helpers/cluster-quality.mjs';
import { GROUPS, openComputePage, ownCopyOf } from './helpers/compute-page.mjs';
import { elementOf, resolvedMethod, runOnLatent } from './helpers/compute-run.mjs';
import { graphReference, unpacked } from './helpers/numerics-fixtures.mjs';

const REFERENCE = graphReference().layout;
const METHOD = methodOf('leiden');
const DEFAULTS = METHOD.options.defaults();
const LATENT = unpacked(REFERENCE.latent.values);
const WIDTH = REFERENCE.latent.d;
const CELLS = LATENT.length / WIDTH;
const PLANTED = unpacked(REFERENCE.planted);
/** The keys of the record scanpy's Leiden writes (its documentation: "adata.uns[key_added]['params']"). */
const SCANPY_RECORD_PARAMS = ['n_iterations', 'random_state', 'resolution'];

/** The summary numbers a recipe answers, in the method's order. */
const answered = params => METHOD.summary.filter(entry => entry.when === null || entry.when(params)).map(entry => entry.key);

/** The cells of each category, and of none, counted from a categorical's codes. */
function sizesOf(column) {
  const sizes = new Array(column.categories.length).fill(0);
  let none = 0;
  for (const code of column.codes) {
    if (code === -1) none++;
    else sizes[code]++;
  }
  return { sizes, none };
}

test('leiden is the method whose kernel this file validates', () => {
  assert.equal(METHOD.kernel, LEIDEN_KERNEL);
});

test('leiden: its recipe records the resolution, the iterations, the quality it is the best of, and the seed', () => {
  assert.deepEqual(LEIDEN_KERNEL.resolve({ ...DEFAULTS, resolution: 0.5, n_iterations: 3, random_state: 8 }, { cells: 100 }), {
    params: { resolution: 0.5, n_iterations: 3, quality: 'modularity', randomness: 0.01, weighted: true }, seed: 8, columns: {},
  });
  // What the clustering program cannot compute is refused before anything is read.
  assert.throws(() => LEIDEN_KERNEL.resolve({ ...DEFAULTS, resolution: 0 }, { cells: 100 }), { code: 'leiden-resolutions' });
  assert.throws(() => LEIDEN_KERNEL.resolve({ ...DEFAULTS, n_iterations: 0 }, { cells: 100 }), { code: 'leiden-iterations' });
});

test('leiden: after neighbors of the same latent it writes a categorical of clusters by falling size and scanpy\'s record, as good as Louvain\'s', () => {
  const resolutions = REFERENCE.louvain.map(run => run.resolution);
  const { run, made: [neighbors, ...clusterings] } = runOnLatent(LATENT, WIDTH, resolutions.map(resolution => ['leiden', { resolution }]), { n_neighbors: REFERENCE.nNeighbors });
  const graph = elementOf(neighbors, 'obsp', 'connectivities').sparse;
  resolutions.forEach((resolution, at) => {
    const made = clusterings[at];
    // A resolution other than 1 is a column of its own name.
    const key = resolution === 1 ? 'leiden' : `leiden_r${resolution}`;
    assert.deepEqual(made.elements.map(element => [element.slot, element.key, element.role]), [['obs', key, 'final'], ['uns', key, 'final']]);

    const { column } = elementOf(made, 'obs', key);
    assert.equal(column.kind, 'categorical');
    assert.equal(column.ordered, false);
    assert.equal(column.codes.length, CELLS);
    const { sizes, none } = sizesOf(column);
    assert.deepEqual(column.categories, sizes.map((_, cluster) => String(cluster)), 'the categories are 0, 1, … as text, scanpy\'s');
    assert.equal(none, 0, 'every cell of a graph with no lone cell is in a cluster');
    assert.ok(sizes.every((size, cluster) => size > 0 && (cluster === 0 || size <= sizes[cluster - 1])), `the clusters are numbered by falling size (${sizes.join(', ')})`);

    const record = elementOf(made, 'uns', key).value;
    assert.deepEqual(Object.keys(record), ['params']);
    assert.deepEqual(Object.keys(record.params).sort(), SCANPY_RECORD_PARAMS);
    assert.deepEqual(record.params, { resolution, random_state: 0, n_iterations: 2 });

    // The summary, counted here from the column, and its modularity from the definition.
    assert.deepEqual(Object.keys(made.summary), answered(run[at + 1].resolved.params));
    assert.deepEqual({ ...made.summary, modularity: null }, { cells: CELLS, clusters: sizes.length, modularity: null, largest: sizes[0], smallest: sizes.at(-1), edgeless: 0 });
    const modularity = modularityOf(graph, column.codes, resolution);
    assert.ok(Math.abs(made.summary.modularity - modularity) < 1e-12, `resolution ${resolution}: the summary says ${made.summary.modularity}, the labels give ${modularity}`);
    assert.deepEqual(METHOD.notes(made.summary), []);

    // Against networkx's Louvain run to convergence on scanpy's graph of the same latent, and against the groups planted.
    const louvain = REFERENCE.louvain[at];
    assert.ok(made.summary.modularity > louvain.modularity - 1e-3, `resolution ${resolution}: modularity ${made.summary.modularity} against Louvain's ${louvain.modularity}`);
    if (resolution === 1) assert.ok(adjustedRand(column.codes, PLANTED) > 0.95, `adjusted Rand index ${adjustedRand(column.codes, PLANTED)} against the planted groups`);
  });
});

test('leiden: on a graph handed over, a cell with no edge is in no cluster, and each cell\'s weight to itself is read apart', () => {
  // Two triangles joined by one edge, two cells with no edge, and a cell joined only to itself.
  const cells = 9;
  const edges = [[0, 1, 1], [0, 2, 1], [1, 2, 1], [3, 4, 1], [3, 5, 1], [4, 5, 1], [2, 3, 0.05]];
  const graph = graphOfEdges(cells, edges);
  const diagonal = new Float32Array(cells);
  diagonal[8] = 2;
  const entry = resolvedMethod('leiden', {}, { cells, entriesMost: graph.indices.length }, {
    arrays: { graph: { indptr: graph.indptr, indices: graph.indices, data: graph.data, diagonal } },
  });
  const [made] = computeInline([entry]);
  assert.deepEqual(made.chain.fills.map(fill => `${fill.role}.${fill.part}`), ['graph.indptr', 'graph.indices', 'graph.data', 'graph.diagonal', 'restrict.codes'], 'no categories are named: the labeling is handed over empty');
  const { column } = elementOf(made, 'obs', 'leiden');
  assert.deepEqual(Array.from(column.codes), [0, 0, 0, 1, 1, 1, -1, -1, -1], 'a categorical\'s missing value for a cell in no cluster');
  assert.deepEqual(column.categories, ['0', '1']);
  assert.deepEqual({ ...made.summary, modularity: null }, { cells: 6, clusters: 2, modularity: null, largest: 3, smallest: 3, edgeless: 3 });
  assert.equal(METHOD.notes(made.summary).length, 1);
});

/** The labeling the fixture's refinements refine: its planted groups joined two by two. */
const COARSE = { names: REFERENCE.coarse.categories, codes: Int32Array.from(unpacked(REFERENCE.coarse.codes)) };

/**
 * The categories `chosen` of a labeling placed on a scope of every cell, as the plan places them (`resolve.js`
 * `placedCategories`): their codes and cells in the order named, and every category of the field.
 */
function placed(field, { names, codes }, chosen) {
  const at = chosen.map(name => names.indexOf(name));
  return { field, categories: [...chosen], codes: at, cells: at.map(code => codes.filter(each => each === code).length), all: [...names] };
}

/**
 * A refinement as a run makes one: `options` (a `restrict_to` among them) resolved against the labeling's placing,
 * its graph `graph` handed over (or `feeds`), the labeling's codes and categories filled.
 */
function refinementEntry(options, { cells, labeling, field = 'cell_type', graph = null, feeds = {}, entriesMost = null }) {
  const params = { ...DEFAULTS, ...options };
  const shape = { cells, entriesMost: entriesMost ?? graph?.indices.length ?? null, categories: params.restrict_to === null ? null : placed(field, labeling, params.restrict_to.categories) };
  const resolved = METHOD.kernel.resolve(params, shape);
  return {
    method: METHOD, params, resolved, shape, feeds,
    keys: keysAt(METHOD, { params: { ...params, ...resolved.params } }).written,
    inputs: { graph: { key: 'connectivities', columns: null }, restrict: { key: field, columns: null } },
    arrays: { ...(graph === null ? {} : { graph: { ...graph, diagonal: new Float32Array(cells) } }), restrict: { codes: labeling.codes } },
    answers: { restrict: { codes: { categories: [...labeling.names] } } },
  };
}

/** The rows a refinement clusters: the cells of the categories refined, ascending. */
const rowsOf = ({ names, codes }, chosen) => Int32Array.from({ length: codes.length }, (_, row) => row).filter(row => chosen.includes(names[codes[row]]));

test('leiden restricted to some categories: their clusters are of the subgraph they induce, as good as Louvain\'s there, the program\'s own of that subgraph, in scanpy\'s labels; every other cell keeps its category', () => {
  const { run: [neighborsEntry], made: [neighbors] } = runOnLatent(LATENT, WIDTH, [], { n_neighbors: REFERENCE.nNeighbors });
  const graph = elementOf(neighbors, 'obsp', 'connectivities').sparse;
  for (const reference of REFERENCE.restricted) {
    const chosen = reference.categories;
    const prefix = `${chosen.join('-')},`;
    const entry = refinementEntry({ restrict_to: { field: 'coarse', categories: chosen } }, {
      cells: CELLS, labeling: COARSE, field: 'coarse', feeds: { graph: { method: 0, output: 'connectivities' } }, entriesMost: graph.indices.length,
    });
    const [, made] = computeInline([neighborsEntry, entry]);
    assert.deepEqual(made.chain.steps.map(at => made.chain.fills.filter(fill => fill.step === at).map(fill => `${fill.role}.${fill.part}`)), [['restrict.codes'], []],
      'the labeling\'s codes are filled for the subset, the graph is the neighbors\' own, linked');
    assert.deepEqual(made.elements.map(element => [element.slot, element.key]), [['obs', 'leiden_R'], ['uns', 'leiden_R']], 'scanpy\'s key, whatever the labeling');
    assert.deepEqual(elementOf(made, 'uns', 'leiden_R').value, { params: { resolution: 1, random_state: 0, n_iterations: 2 } });
    const { column } = elementOf(made, 'obs', 'leiden_R');
    const rows = rowsOf(COARSE, chosen);
    assert.equal(rows.length, reference.cells, 'the cells scanpy\'s restrict_adjacency keeps');

    // The program's own clusters of the subgraph given whole: the same labels, the same quality.
    const induced = inducedGraph(graph, rows);
    const whole = runInline(LEIDEN, { params: { resolutions: [1], iterations: 2, randomness: 0.01, seed: 0, subset: false }, inputs: { ...induced, selfWeight: new Float32Array(0), subset: new Int32Array(0) } });
    const first = column.categories.indexOf(`${prefix}0`);
    assert.deepEqual(Array.from(rows, row => column.codes[row] - first), Array.from(whole.outputs.labels), 'a refined cell\'s cluster is the program\'s of the subgraph handed over whole');
    assert.equal(made.summary.modularity, whole.summary.quality0);

    // Every other cell keeps its category; a refined one is in `<categories refined>,<k>`, as scanpy's rename_groups writes.
    const label = row => column.categories[column.codes[row]];
    const refined = new Set(rows);
    for (let row = 0; row < CELLS; row++) {
      const scanpy = reference.scanpyColumn[row];
      if (refined.has(row)) assert.ok(label(row).startsWith(prefix) && scanpy.startsWith(prefix), `cell ${row}: ${label(row)} and scanpy's ${scanpy}`);
      else assert.equal(label(row), scanpy, `cell ${row} keeps its category`);
    }
    // The labeling's categories in their order, the clusters by falling size in the place of the first refined.
    const clusters = made.summary.clusters;
    const kept = COARSE.names.filter(name => !chosen.includes(name));
    const firstRefined = COARSE.names.findIndex(name => chosen.includes(name));
    assert.deepEqual(column.categories, [...kept.slice(0, firstRefined), ...Array.from({ length: clusters }, (_, k) => `${prefix}${k}`), ...kept.slice(firstRefined)]);
    const { sizes, none } = sizesOf(column);
    const subSizes = sizes.slice(first, first + clusters);
    assert.equal(none, 0);
    assert.ok(subSizes.every((size, k) => k === 0 || size <= subSizes[k - 1]), `the clusters by falling size (${subSizes.join(', ')})`);

    // The summary: of the subgraph, its modularity from the definition, and as good as Louvain's run to convergence there.
    assert.deepEqual(Object.keys(made.summary), answered(entry.resolved.params));
    assert.deepEqual({ ...made.summary, modularity: null }, { cells: rows.length, clusters, modularity: null, largest: subSizes[0], smallest: subSizes.at(-1), kept: 0 });
    const ownLabels = Int32Array.from(rows, row => column.codes[row] - first);
    assert.ok(Math.abs(modularityOf(induced, ownLabels, 1) - made.summary.modularity) < 1e-12);
    assert.ok(made.summary.modularity > reference.modularity - 1e-3, `${chosen.join('-')}: modularity ${made.summary.modularity} against Louvain's ${reference.modularity}`);
    // The clusters keep within the planted groups as Louvain's do.
    const planted = Int32Array.from(rows, row => PLANTED[row]);
    const louvain = unpacked(reference.labels);
    assert.ok(Math.abs(adjustedRand(planted, louvain) - reference.adjustedRand) < 1e-12);
    assert.ok(adjustedRand(planted, ownLabels) > reference.adjustedRand - 0.1, `adjusted Rand index ${adjustedRand(planted, ownLabels)} against the planted groups, Louvain's ${reference.adjustedRand}`);
    assert.deepEqual(METHOD.notes(made.summary), []);
  }
});

/** Two triangles (cells 0–2 and 4–6) joined by one edge, of a labeling whose category 'b' holds cells 0–3 and 'c' cells 4–6, and two cells of none. */
const TRIANGLES = {
  graph: graphOfEdges(9, [[0, 1, 1], [0, 2, 1], [1, 2, 1], [4, 5, 1], [4, 6, 1], [5, 6, 1], [2, 4, 0.05], [3, 7, 1]]),
  labeling: { names: ['a', 'b', 'c'], codes: Int32Array.of(1, 1, 1, 1, 2, 2, 2, -1, -1) },
};

/** A refinement of the triangles' labeling: its column, its summary and its notes. */
function refineTriangles(options, { labeling = TRIANGLES.labeling } = {}) {
  const [made] = computeInline([refinementEntry(options, { cells: 9, labeling, graph: TRIANGLES.graph })]);
  return { column: elementOf(made, 'obs', 'leiden_R').column, summary: made.summary, notes: METHOD.notes(made.summary), made };
}

test('leiden restricted: a refined cell with no edge to another refined cell keeps its category, and cells of none stay none', () => {
  // Cell 3 is of 'b' and joined only to cell 7, of no category: in the subgraph of 'b' it has no edge.
  const one = refineTriangles({ restrict_to: { field: 'cell_type', categories: ['b'] } });
  assert.deepEqual(one.column.categories, ['a', 'b,0', 'b', 'c']);
  assert.deepEqual(Array.from(one.column.codes), [1, 1, 1, 2, 3, 3, 3, -1, -1]);
  assert.deepEqual(one.summary, { cells: 3, clusters: 1, modularity: one.summary.modularity, largest: 3, smallest: 3, kept: 1 });
  assert.equal(one.notes.length, 1);
  // Both together, named 'c' first: scanpy's labels join them in the order named; the clusters stand where 'b' stood.
  const both = refineTriangles({ restrict_to: { field: 'cell_type', categories: ['c', 'b'] } });
  assert.deepEqual(both.column.categories, ['a', 'c-b,0', 'c-b,1', 'b']);
  assert.deepEqual(Array.from(both.column.codes), [1, 1, 1, 3, 2, 2, 2, -1, -1]);
  assert.equal(both.summary.kept, 1);
  // No refined cell joined to another, of a category of several cells or of one: no cluster to tell.
  for (const [category, codes] of [['b', [1, 2, 2, 1, 2, 1, 2, 0, 0]], ['a', [1, 1, 1, 1, 2, 2, 2, -1, 0]]]) {
    assert.throws(() => refineTriangles({ restrict_to: { field: 'cell_type', categories: [category] } }, { labeling: { names: ['a', 'b', 'c'], codes: Int32Array.from(codes) } }),
      error => error instanceof KernelRefusal && error.code === 'no-neighbors' && refusalSentence(METHOD, error).length > 0);
  }
  // Every category refined, among cells of none.
  const every = refineTriangles({ restrict_to: { field: 'cell_type', categories: ['a', 'b', 'c'] } }, { labeling: { names: ['a', 'b', 'c'], codes: Int32Array.of(0, 1, 1, 1, 2, 2, 2, -1, 0) } });
  assert.deepEqual(every.column.categories, ['a-b-c,0', 'a-b-c,1', 'a', 'b']);
  assert.deepEqual(Array.from(every.column.codes), [0, 0, 0, 3, 1, 1, 1, -1, 2]);
  assert.equal(every.summary.kept, 2);
});

test('leiden restricted: its recipe records the categories as stored, its name is scanpy\'s leiden_R, and its words say the refinement', () => {
  const shape = { cells: 9, categories: placed('cell_type', TRIANGLES.labeling, ['c', 'b']) };
  const params = { ...DEFAULTS, resolution: 0.6, restrict_to: { field: 'cell_type', categories: ['c', 'b'] } };
  const resolved = LEIDEN_KERNEL.resolve(params, shape);
  assert.deepEqual(resolved.params, { resolution: 0.6, n_iterations: 2, quality: 'modularity', randomness: 0.01, weighted: true, restrict_to: { field: 'cell_type', categories: ['c', 'b'] } });
  // A legend label stands for its stored category: the recipe holds the stored one, under the field's stored key.
  const renamed = LEIDEN_KERNEL.resolve({ ...params, restrict_to: { field: 'Cell type', categories: ['C cells'] } }, { cells: 9, categories: { ...placed('cell_type', TRIANGLES.labeling, ['c']), field: 'cell_type' } });
  assert.deepEqual(renamed.params.restrict_to, { field: 'cell_type', categories: ['c'] });
  // Every cell: the recipe is a refinement's no longer, and holds nothing of one.
  assert.equal(Object.hasOwn(LEIDEN_KERNEL.resolve({ ...DEFAULTS }, { cells: 9 }).params, 'restrict_to'), false);

  const recipe = { ...params, ...resolved.params };
  assert.equal(METHOD.name.base(recipe), 'leiden_R');
  assert.equal(METHOD.name.base(params), 'leiden_R', 'at any resolution');
  assert.equal(METHOD.name.base({ ...params, restrict_to: null }), 'leiden_r0.6');
  assert.equal(METHOD.describe(recipe, { name: 'leiden_R', clusters: 4, cells: 18_204 }), 'Split 2 categories');
  assert.equal(METHOD.code(recipe, { graph: { key: 'connectivities' } }),
    'sc.tl.leiden(adata, resolution=0.6, restrict_to=("cell_type", ["c", "b"]), n_iterations=2, flavor="igraph", directed=False, random_state=0, obsp="connectivities", key_added="leiden_R")');
});

test('leiden restricted: a labeling that holds a category a cluster would be named is refused before anything is read', () => {
  const labeling = { names: ['b', 'b,0', 'c'], codes: Int32Array.of(0, 0, 0, 0, 2, 2, 2, 1, 1) };
  const refuse = () => LEIDEN_KERNEL.resolve({ ...DEFAULTS, restrict_to: { field: 'cell_type', categories: ['b'] } }, { cells: 9, categories: placed('cell_type', labeling, ['b']) });
  assert.throws(refuse, error => error instanceof KernelRefusal && error.code === 'label-taken' && error.facts.label === 'b,0');
  try {
    refuse();
  } catch (error) {
    assert.match(plainSentence(refusalSentence(METHOD, error)), /"cell_type" already has a category named "b,0"/);
  }
  // A category of another prefix, or a number written otherwise, is no cluster's name.
  for (const names of [['b', 'b,x', 'c'], ['b', 'b,01', 'c'], ['b', 'bb,0', 'c']]) {
    assert.doesNotThrow(() => LEIDEN_KERNEL.resolve({ ...DEFAULTS, restrict_to: { field: 'cell_type', categories: ['b'] } }, { cells: 9, categories: placed('cell_type', { ...labeling, names }, ['b']) }));
  }
  // The cells its subset was planned for are the cells the codes hold: a run on other codes is refused, not cut short.
  assert.throws(() => runInline(CODES_SUBSET, { params: { chosen: [1], cells: 3 }, inputs: { codes: TRIANGLES.labeling.codes } }), { code: 'codes-subset-more-cells' });
  assert.throws(() => runInline(CODES_SUBSET, { params: { chosen: [1], cells: 5 }, inputs: { codes: TRIANGLES.labeling.codes } }), { code: 'codes-subset-cell-count' });
});

/**
 * A compute page whose fields are read as the page's loader reads them: a categorical as its codes and categories;
 * the notices of a read kept in place of cards no page here draws.
 */
function readsFields(t, page) {
  const notifications = getNotificationCenter();
  const kept = { loading: notifications.loading, complete: notifications.complete, fail: notifications.fail };
  Object.assign(notifications, { loading: () => 'loading', complete: () => {}, fail: () => {} });
  t.after(() => Object.assign(notifications, kept));
  page.state.setFieldLoader(async descriptor => {
    const read = await page.adapter.getObsFieldData(descriptor.key);
    if (read.kind !== 'category') return { values: new (read.dtype === 'float64' ? Float64Array : Float32Array)(read.data) };
    return { codes: new (categoricalStorageForCount(read.categories.length, descriptor.key).TypedArrayClass)(read.data), categories: read.categories };
  });
  return page;
}

/** The field the page lists the obs column `key` as, its values read and its colors made. */
async function loadedField(page, key) {
  const index = page.state.getFields().findIndex(each => (each._originalKey ?? each.key) === key);
  await page.state.ensureFieldLoaded(index, { silent: true });
  const field = page.state.getFields()[index];
  page.state.ensureCategoryMetadata(field);
  return field;
}

/** The colors the view shows the categories of the obs column `key` in now, by label, as `#rrggbb`. */
async function shownColors(page, key) {
  const field = await loadedField(page, key);
  const own = field._categoryColors;
  const hex = at => `#${[0, 1, 2].map(c => own[3 * at + c].toString(16).padStart(2, '0')).join('')}`;
  return Object.fromEntries(field.categories.map((label, at) => [String(label), hex(at)]));
}

test('leiden restricted on a page: leiden_R in the colors of the categories it keeps, refined again in place, Undo, and a category that is no longer there', async t => {
  const page = await openComputePage(t);
  const { history, compute } = page;
  readsFields(t, page);
  const colorsDomain = createColorsDomain({ state: page.state, viewer: page.viewer, refreshUi: () => {} });
  const [alpha, beta] = GROUPS;
  // Okabe–Ito chosen for the field, then beta shown in a color of the person's own: the refinement keeps both.
  const cellType = await loadedField(page, 'cell_type');
  page.state.setCategoryPalette(cellType, 'okabe-ito');
  page.state.setCategoryStates(cellType, { visibility: [], colors: [{ index: cellType.categories.indexOf(beta), rgb: [0x12 / 255, 0x34 / 255, 0x56 / 255] }] });
  const parent = await shownColors(page, 'cell_type');
  assert.equal(parent[beta], '#123456');

  const first = await page.act('compute.leiden', { restrict_to: { field: 'cell_type', categories: [alpha] } });
  assert.equal(first.name, 'leiden_R');
  const firstColors = await shownColors(page, 'leiden_R');
  const subLabels = Object.keys(firstColors).filter(label => label.startsWith(`${alpha},`));
  assert.ok(subLabels.length >= 2, `${alpha} is split (${subLabels.join(', ')})`);
  for (const kept of GROUPS.slice(1)) assert.equal(firstColors[kept], parent[kept], `${kept} keeps its color`);
  assert.equal(new Set(Object.values(firstColors)).size, Object.keys(firstColors).length, 'the new clusters take colors of their own');
  // The new clusters take the chosen palette's colors, and the labeling keeps its name (its legend's Palette menu).
  const okabe = new Set(Array.from({ length: 40 }, (_, at) => `#${categoryPaletteColor('okabe-ito', at).map(c => Math.round(c * 255).toString(16).padStart(2, '0')).join('')}`));
  for (const label of subLabels) assert.ok(okabe.has(firstColors[label]), `${label} in an Okabe–Ito color, not ${firstColors[label]}`);
  // They are the colors domain's, which the computation's step touches: its Undo and a session hold them.
  const recorded = colorsDomain.capture().views[0].find(entry => entry.field.key === 'leiden_R');
  assert.ok(recorded.colors.some(({ category, color }) => category === beta && color === '#123456'), JSON.stringify(recorded));
  assert.equal(recorded.colormap, 'okabe-ito');

  // Refined again: its first cluster split, under the same name; the result it refines leaves the mounted set and is
  // the new one's input.
  const [refinedLabel] = subLabels;
  const second = await page.act('compute.leiden', { restrict_to: { field: 'leiden_R', categories: [refinedLabel] }, resolution: 2 });
  assert.equal(second.name, 'leiden_R');
  const value = page.computed.value();
  assert.equal(indexOf(value).byKey.get('obs/leiden_R').result.id, second.result);
  assert.ok(!indexOf(value).byId.has(first.result) && Object.hasOwn(value.inputs, first.result), 'the refined result is kept as the input it is');
  const secondColors = await shownColors(page, 'leiden_R');
  for (const label of Object.keys(firstColors).filter(each => each !== refinedLabel)) assert.equal(secondColors[label], firstColors[label], `${label} keeps its color`);
  assert.ok(Object.keys(secondColors).some(label => label.startsWith(`${refinedLabel},`)));
  assert.deepEqual(history.stale().map(entry => entry.step.id), [], 'a refinement in place is no step out of date');
  assert.deepEqual(compute.results().map(row => [row.result, row.state]), [['obsp/connectivities', 'ready'], ['obs/leiden_R', 'ready']]);

  // Undo brings the first refinement back; Redo the second.
  await history.undo();
  assert.equal(indexOf(page.computed.value()).byKey.get('obs/leiden_R').result.id, first.result);
  await history.redo();
  assert.equal(indexOf(page.computed.value()).byKey.get('obs/leiden_R').result.id, second.result);

  // A category the labeling no longer holds (a replay on another dataset, a category renamed away) is refused, by name.
  await assert.rejects(page.act('compute.leiden', { restrict_to: { field: 'cell_type', categories: ['epsilon'] } }), { code: 'no-such-category' });
  // One of the person's own, in colors of its own: its refinement keeps them too.
  const mine = await ownCopyOf(page, 'cell_type', { name: 'mine' });
  page.state.setCategoryStates(mine, { visibility: [], colors: [{ index: mine.categories.indexOf(beta), rgb: [0x65 / 255, 0x43 / 255, 0x21 / 255] }] });
  await page.act('compute.leiden', { restrict_to: { field: 'mine', categories: [alpha] }, key_added: 'mine_R' });
  assert.equal((await shownColors(page, 'mine_R'))[beta], '#654321');
  // Keep both writes the refinement beside it.
  const beside = await page.act('compute.leiden', { restrict_to: { field: 'cell_type', categories: [beta] }, if_exists: 'keep' });
  assert.equal(beside.name, 'leiden_R_2');
});

test('leiden restricted on a page: replayed where a category refined is not, refused by its name; refining cells outside the scope, refused; a modality\'s labeling, refined', async t => {
  const source = readsFields(t, await openComputePage(t));
  await source.act('compute.leiden', { restrict_to: { field: 'cell_type', categories: [GROUPS[0]] } });
  // None of the categories refined among the cells it is computed on.
  await assert.rejects(source.act('compute.leiden', { restrict_to: { field: 'cell_type', categories: [GROUPS[0]] }, cells: { field: 'cell_type', categories: [GROUPS[1]] } }),
    { code: 'category-no-cells' });
  // Replayed on a dataset whose labeling has no category of that name: the step is not applied, and names it.
  const plan = replayPlanOf(source.history.snapshot());
  const other = readsFields(t, await openComputePage(t, { dataset: { groups: ['epsilon', ...GROUPS.slice(1)] } }));
  const { report } = await other.history.replay({ ...plan, name: 'Elsewhere' });
  const refining = report.find(entry => entry.label.startsWith('Split '));
  assert.equal(refining.outcome, 'unmatched');
  assert.deepEqual(refining.missing, { kind: 'category', name: GROUPS[0], field: 'cell_type' });

  // A modality's labeling (`hto:cell_type`): refined under scanpy's key, the recipe naming the field as the page lists it.
  const mudata = readsFields(t, await openComputePage(t, { dataset: { adt: 200, modalityGroups: true } }));
  const refined = await mudata.act('compute.leiden', { restrict_to: { field: 'hto:cell_type', categories: [GROUPS[2]] } });
  assert.equal(refined.name, 'leiden_R');
  const recipe = indexOf(mudata.computed.value()).byId.get(refined.result).recipe;
  assert.deepEqual(recipe.params.restrict_to, { field: 'hto:cell_type', categories: [GROUPS[2]] });
  assert.ok(refined.clusters >= 1 && refined.kept >= 0);
});

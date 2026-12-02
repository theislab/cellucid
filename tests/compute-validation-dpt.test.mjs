/**
 * The method `dpt` (`assets/js/app/compute/methods/dpt.js`,
 * `kernels/dpt.js`) and its programs (`numerics/programs/root-of-category.js`,
 * `diffusion-pseudotime.js`), held to what scanpy's `tl.dpt` computes:
 *
 * - each cell's pseudotime equal, bit for bit, to scanpy's `_get_dpt_row`
 *   and `_set_pseudotime` written out here in float64 on the same
 *   eigenpairs (scanpy's own on the PBMC), and correlated with scanpy's
 *   float32 numbers at Pearson 0.999 or more on the cells reached;
 * - the root the earliest-cell rule finds is the cell the reference found: on the
 *   PBMC (every cell a candidate) and on Pancreas (the earliest Ductal
 *   cell), on scanpy's diffusion map and on Cellucid's own;
 * - on Pancreas, from Cellucid's diffusion map of the stored graph through
 *   the method's run (the map made in the same run and linked): its two
 *   cells with no edge are unreached and counted, the clusters' medians
 *   follow the developmental order, and the share of cells whose RNA
 *   velocity points up the pseudotime's gradient is at least 0.61
 *   (against scanpy's 0.637 from the same root);
 * - what the method writes (`dpt_pseudotime`, `uns['iroot']` as the root's
 *   original position), says and refuses.
 *
 * References: `tests/fixtures/compute/trajectory-reference/`
 * (`scripts/generate-trajectory-reference.py`, scanpy 1.11.5). Pancreas is
 * read from `cellucid-datasets` as the app reads it; its cases are skipped
 * where that repository is not checked out.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { DPT_KERNEL } from '../assets/js/app/compute/kernels/dpt.js';
import { refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { openDatasetStore } from '../assets/js/data/anndata/open.js';
import { AnnDataReader } from '../assets/js/data/anndata/reader.js';
import { fillGraph, fillObsmRows, fillObsValues, graphShape } from '../assets/js/data/anndata/reader/compute-reads.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { DIFFUSION_PSEUDOTIME } from '../assets/js/numerics/programs/diffusion-pseudotime.js';
import { GRAPH_ORDER } from '../assets/js/numerics/programs/graph-order.js';
import { ROOT_OF_CATEGORY, ROOT_RULES, exampleDiffusion } from '../assets/js/numerics/programs/root-of-category.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { UNSCALED_FROM } from '../assets/js/numerics/trajectory-rules.js';
import { siblingRoot } from '../scripts/shared-files.mjs';
import { computeInline } from './helpers/compute-inline.mjs';
import { elementOf, resolvedMethod } from './helpers/compute-run.mjs';
import { graphTargets, releaseTargets, target } from './helpers/compute-reads.mjs';
import { VELOCITY_BARS, velocityCheck } from './helpers/velocity-check.mjs';
import { GROUPS, openComputePage } from './helpers/compute-page.mjs';

const METHOD = methodOf('dpt');
const FIXTURES = new URL('./fixtures/compute/trajectory-reference/', import.meta.url);
const INDEX = JSON.parse(readFileSync(new URL('trajectory.json', FIXTURES), 'utf8'));
const DATASETS_ROOT = siblingRoot('cellucid-datasets');
/** The bar against scanpy's float32 pseudotime; the velocity check's is `VELOCITY_BARS.dpt`. */
const PEARSON_BAR = 0.999;

/** A fixture's array, by its entry in the index. */
function typed({ file, type }) {
  const bytes = readFileSync(new URL(file, FIXTURES));
  const Type = { f32: Float32Array, f64: Float64Array, i32: Int32Array, u16: Uint16Array }[type];
  return new Type(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

/** A graph of the fixtures, as the reader hands one over. */
function fixtureGraph(entry) {
  return { indptr: typed(entry.indptr), indices: Int32Array.from(typed(entry.indices)), data: typed(entry.data) };
}

/**
 * scanpy's diffusion pseudotime from `root`, written out from `_get_dpt_row`
 * and `_set_pseudotime` (scanpy 1.11.5, `tl/_dpt.py`) in float64: the
 * scaled components' terms summed in column order, the unscaled ones' apart
 * and added; a cell of another connected part unreached (NaN here, infinity
 * there); each over the largest finite one.
 */
function scanpyPseudotime(basis, evals, width, dcs, root, label) {
  const n = basis.length / width;
  const out = new Float64Array(n);
  let largest = 0;
  for (let i = 0; i < n; i++) {
    if (i !== root && (label[root] < 0 || label[i] !== label[root])) {
      out[i] = NaN;
      continue;
    }
    let row = 0;
    for (let j = 0; j < dcs; j++) {
      if (!(evals[j] < UNSCALED_FROM)) continue;
      const term = (evals[j] / (1 - evals[j])) * (basis[root * width + j] - basis[i * width + j]);
      row += term * term;
    }
    let unscaled = 0;
    for (let k = 0; k < dcs; k++) {
      if (!(evals[k] >= UNSCALED_FROM)) continue;
      unscaled += (basis[root * width + k] - basis[i * width + k]) ** 2;
    }
    out[i] = i === root ? 0 : Math.sqrt(row + unscaled);
    if (out[i] > largest) largest = out[i];
  }
  return out.map(value => value / largest);
}

/** Pearson's correlation over the cells where both are numbers. */
function pearson(a, b) {
  const both = [];
  for (let i = 0; i < a.length; i++) if (Number.isFinite(a[i]) && Number.isFinite(b[i])) both.push(i);
  const mean = values => both.reduce((sum, i) => sum + values[i], 0) / both.length;
  const [ma, mb] = [mean(a), mean(b)];
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (const i of both) {
    ab += (a[i] - ma) * (b[i] - mb);
    aa += (a[i] - ma) ** 2;
    bb += (b[i] - mb) ** 2;
  }
  return ab / Math.sqrt(aa * bb);
}

/** Each cell's connected part, as `graph-order` labels it. */
function partsOf(graph) {
  const n = graph.indptr.length - 1;
  return runInline(GRAPH_ORDER, { params: {}, inputs: { indptr: graph.indptr, indices: graph.indices, selfWeight: graph.diagonal ?? new Float32Array(n) } }).outputs.label;
}

/** The root the rule finds on a map: of `codes`' category `category`, over the graph's parts. */
function rootOn(map, evals, width, codes, category, label) {
  return runInline(ROOT_OF_CATEGORY, { params: { category, cell: -1, width }, inputs: { codes, label, diffmap: map, evals } });
}

/** A dataset folder of `cellucid-datasets` open in a reader of this thread. */
async function folderReader(t, folder) {
  const files = new Map();
  const walk = (at, relative) => {
    for (const name of readdirSync(at)) {
      const full = path.join(at, name);
      const inside = relative === '' ? name : `${relative}/${name}`;
      if (statSync(full).isDirectory()) walk(full, inside);
      else files.set(inside, new File([readFileSync(full)], name));
    }
  };
  walk(folder, '');
  const opened = await openDatasetStore({ source: { files, rootName: path.basename(folder) } }, { decodedChunkCacheBytes: 1 << 26 });
  const reader = new AnnDataReader();
  await reader.open(opened.root, { format: opened.readerFormat, name: opened.name, link: opened.link ?? null });
  t.after(() => reader.close());
  return reader;
}

/** What the velocity check reads of Pancreas, as the app reads it: its stored graph, clusters, UMAP and velocity in it. */
async function pancreas(t) {
  t.after(releaseTargets);
  const reader = await folderReader(t, path.join(DATASETS_ROOT, 'anndata', 'pancreas.zarr'));
  const dataset = INDEX.datasets.pancreas;
  const n = dataset.cells;
  const shape = await graphShape(reader, dataset.graph.key);
  const given = graphTargets(shape.n, shape.nnzBound, { diagonal: true });
  await fillGraph(reader, dataset.graph.key, { targets: given.targets, signal: new AbortController().signal });
  const read = async (fill, key, type, width, options = {}) => {
    const into = target(type, n * width, width);
    const answer = await fill(reader, key, { target: into.handoff, signal: new AbortController().signal, ...options });
    return { values: await into.taken(), answer };
  };
  const clusters = await read(fillObsValues, dataset.groups.key, 'i32', 1, { as: 'codes' });
  assert.deepEqual(clusters.answer.categories, dataset.groups.categories);
  return {
    dataset, n, graph: await given.taken(), codes: clusters.values,
    umap: (await read(fillObsmRows, 'X_umap', 'f32', 2)).values,
    velocity: (await read(fillObsmRows, 'velocity_umap', 'f32', 2)).values,
  };
}

test('dpt is the method whose kernel this file validates', () => {
  assert.equal(METHOD.kernel, DPT_KERNEL);
  assert.deepEqual(DPT_KERNEL.programs.map(program => program.id), ['graph-order', 'diffusion-pseudotime']);
});

test('dpt: its recipe records the components read and the root by its field\'s stored key and stored category; more components than the map holds are refused', () => {
  const root = { field: 'clusters', category: 'Ductal (renamed)', cell: null };
  const placed = { field: 'clusters', category: 'Ductal', code: 0, row: -1, cells: 3 };
  const { params, seed, columns } = DPT_KERNEL.resolve({ ...METHOD.options.defaults(), root, n_dcs: 6 }, { cells: 40, result: { roles: ['components', 'evals'], widths: { components: 15 } }, cell: placed });
  assert.deepEqual(params, { n_dcs: 6, root: { field: 'clusters', category: 'Ductal', cell: null } });
  assert.equal(seed, null);
  assert.deepEqual(columns, {});
  assert.throws(() => DPT_KERNEL.resolve({ ...METHOD.options.defaults(), root, n_dcs: 16 }, { cells: 40, result: { roles: ['components'], widths: { components: 15 } }, cell: placed }), error => {
    assert.ok(error instanceof KernelRefusal);
    assert.equal(refusalSentence(METHOD, error), 'The diffusion map holds 15 components, fewer than the 16 diffusion components asked for.');
    return true;
  });
  // The root is required: the defaults are a draft, and a dispatch without one is refused with the option's words.
  assert.equal(METHOD.options.validate(METHOD.options.defaults(), undefined, null, { draft: true }).valid, true);
  assert.match(METHOD.options.validate(METHOD.options.defaults()).errors[0], /^Root is needed/);
});

test('dpt: from the PBMC\'s root on scanpy\'s eigenpairs, each pseudotime is scanpy\'s _get_dpt_row bit for bit, and the rule finds the reference\'s root', () => {
  const dataset = INDEX.datasets.pbmc;
  const n = dataset.cells;
  const width = dataset.diffmap.components;
  const map = typed(dataset.diffmap.X_diffmap);
  const evals = Float64Array.from(dataset.diffmap.evals);
  const label = partsOf(fixtureGraph(dataset.graph.connectivities));
  const everyone = new Int32Array(n);
  // No labeling: every cell a candidate, the end farther from the candidates' median.
  const found = rootOn(map, evals, width, everyone, 0, label);
  assert.equal(found.outputs.root[0], dataset.root.cell);
  assert.equal(found.summary.rule, ROOT_RULES.earliest);
  assert.equal(found.summary.column, dataset.root.component);
  const run = runInline(DIFFUSION_PSEUDOTIME, { params: { category: 0, cell: -1, width, dcs: dataset.dpt.nDcs }, inputs: { codes: everyone, label, diffmap: map, evals } });
  assert.equal(run.summary.root, dataset.root.cell);
  assert.equal(run.summary.unreached, dataset.dpt.unreached);
  const expected = scanpyPseudotime(map, evals, width, dataset.dpt.nDcs, dataset.root.cell, label);
  assert.deepEqual(run.outputs.pseudotime, Float32Array.from(expected));
  assert.ok(pearson(run.outputs.pseudotime, typed(dataset.dpt.pseudotime)) >= PEARSON_BAR);
});

test('dpt: on the PBMC from Cellucid\'s own diffusion map, the same root and scanpy\'s pseudotime at Pearson 0.999', () => {
  const dataset = INDEX.datasets.pbmc;
  const n = dataset.cells;
  const graph = { ...fixtureGraph(dataset.graph.connectivities), diagonal: new Float32Array(n) };
  const made = madeFromGraph(graph, new Int32Array(n), { field: 'everyone', category: 'all', code: 0, row: -1, cells: n });
  assert.equal(made.summary.root_cell, dataset.root.cell);
  assert.equal(made.summary.unreached, 0);
  const pseudotime = elementOf(made, 'obs', 'dpt_pseudotime').column.values;
  assert.ok(pearson(pseudotime, typed(dataset.dpt.pseudotime)) >= PEARSON_BAR);
});

/**
 * DPT through its method on a graph handed over as the reader hands one, the
 * diffusion map made first in the same run and linked: the run of a
 * dataset with neither. `placed`: the root as a plan places it.
 */
function madeFromGraph(graph, codes, placed, options = {}) {
  const cells = graph.indptr.length - 1;
  const shape = { cells, entriesMost: graph.indices.length };
  const diffmap = resolvedMethod('diffmap', {}, shape);
  const root = { field: placed.field, category: placed.category, cell: placed.row < 0 ? null : placed.row };
  const dpt = resolvedMethod('dpt', { root, ...options }, { ...shape, cell: placed, originals: null, result: { roles: ['components', 'evals'], widths: { components: diffmap.resolved.params.n_comps } } }, {
    feeds: { diffmap: { method: 0, output: 'components' } },
  });
  const [, made] = computeInline([
    { ...diffmap, arrays: { graph } },
    { ...dpt, arrays: { graph, root: { codes } } },
  ]);
  return made;
}

test('dpt: on Pancreas\'s stored graph from its own diffusion map, the earliest Ductal cell is the reference\'s; two cells unreached; the clusters in developmental order; velocity up the gradient for at least 0.61 of the cells', async t => {
  if (DATASETS_ROOT === null) {
    t.skip('cellucid-datasets is not checked out beside this repository');
    return;
  }
  const read = await pancreas(t);
  const { dataset } = read;
  const ductal = dataset.groups.categories.indexOf(dataset.root.category);
  // On scanpy's diffusion map, the rule finds scanpy's root.
  const label = partsOf(read.graph);
  const scanpy = rootOn(typed(dataset.diffmap.X_diffmap), Float64Array.from(dataset.diffmap.evals), dataset.diffmap.components, read.codes, ductal, label);
  assert.equal(scanpy.outputs.root[0], dataset.root.cell);

  const made = madeFromGraph(read.graph, read.codes, { field: dataset.groups.key, category: dataset.root.category, code: ductal, row: -1, cells: dataset.groups.sizes[ductal] });
  assert.equal(made.summary.root_cell, dataset.root.cell, 'the rule reads no sign: Cellucid\'s map finds the same cell');
  assert.deepEqual({ ...made.summary, root_cell: null }, { cells: dataset.cells, root_cell: null, reached: dataset.cells - 2, unreached: 2 });
  assert.deepEqual(METHOD.notes(made.summary), ['2 cells are in no connected part of the graph with the root, and have no pseudotime.']);
  assert.deepEqual(made.elements.map(element => [element.slot, element.key, element.role]), [['obs', 'dpt_pseudotime', 'final'], ['uns', 'iroot', 'final']]);
  assert.equal(elementOf(made, 'uns', 'iroot').cell, dataset.root.cell);
  const pseudotime = elementOf(made, 'obs', 'dpt_pseudotime').column.values;
  for (const cell of dataset.spectral.leftOut) assert.ok(Number.isNaN(pseudotime[cell]), `cell ${cell} has no edge and no pseudotime`);
  assert.equal(pseudotime[dataset.root.cell], 0);
  const agreement = pearson(pseudotime, typed(dataset.dpt.pseudotime));
  assert.ok(agreement >= PEARSON_BAR);

  // The check itself gives scanpy's pseudotime the reference's share, so it is the reference's check.
  const reference = velocityCheck(typed(dataset.dpt.pseudotime), read);
  assert.ok(Math.abs(reference.share - dataset.dpt.runs[0].sharePositive) < 0.002, `scanpy's share ${reference.share}`);
  const check = velocityCheck(pseudotime, read);
  assert.ok(check.ordered, `the clusters' medians ${JSON.stringify(check.medians)}`);
  assert.ok(check.share >= VELOCITY_BARS.dpt, `velocity up the gradient for ${check.share} of ${check.cells} cells`);
  t.diagnostic(`Pancreas: Pearson ${agreement.toFixed(6)} against scanpy; velocity share ${check.share.toFixed(4)} of ${check.cells} cells (scanpy's ${reference.share.toFixed(4)})`);
});

test('dpt: from a cell named outright, which is the root whatever its category\'s rule; its own part alone reached', () => {
  const dataset = INDEX.datasets.pbmc;
  const n = dataset.cells;
  const graph = { ...fixtureGraph(dataset.graph.connectivities), diagonal: new Float32Array(n) };
  const made = madeFromGraph(graph, new Int32Array(n), { field: 'everyone', category: 'all', code: 0, row: 17, cells: n }, { n_dcs: 4 });
  assert.equal(made.summary.root_cell, 17);
  assert.equal(elementOf(made, 'uns', 'iroot').cell, 17);
  assert.equal(elementOf(made, 'obs', 'dpt_pseudotime').column.values[17], 0);
  assert.equal(METHOD.describe({ ...METHOD.options.defaults(), root: { field: 'everyone', category: 'all', cell: 17 } }, made.summary), 'Computed DPT from cell 17 of all (everyone): 11,769 cells reached');
  assert.equal(METHOD.describe({ ...METHOD.options.defaults(), root: { field: 'clusters', category: 'Ductal', cell: null } }, { root_cell: 561, reached: 3694 }), 'Computed DPT from cell 561, the earliest of Ductal (clusters): 3,694 cells reached');
  assert.equal(METHOD.describe({ ...METHOD.options.defaults(), root: { field: 'clusters', category: 'Ductal', cell: null } }, null), 'Computed DPT from the earliest cell of Ductal (clusters)');
});

test('dpt: a root with no edge reaches no other cell, and says so', () => {
  const graph = { indptr: Int32Array.of(0, 0, 1, 2), indices: Int32Array.of(2, 1), data: Float32Array.of(1, 1) };
  const width = 3;
  const map = Float32Array.of(NaN, NaN, NaN, 0.5, 0.1, 0.2, 0.5, -0.1, -0.2);
  const run = runInline(DIFFUSION_PSEUDOTIME, {
    params: { category: 0, cell: 0, width, dcs: 3 },
    inputs: { codes: Int32Array.of(0, 1, 1), label: partsOf({ ...graph, diagonal: new Float32Array(3) }), diffmap: map, evals: Float64Array.of(1, 0.9, 0.8) },
  });
  assert.deepEqual([...run.outputs.pseudotime].map(value => (Number.isNaN(value) ? null : value)), [0, null, null]);
  assert.deepEqual({ reached: run.summary.reached, unreached: run.summary.unreached }, { reached: 1, unreached: 2 });
  assert.deepEqual(METHOD.notes({ cells: 3, root_cell: 0, reached: 1, unreached: 2 }), ['The root has no edge to another cell: no other cell is reached, and only the root has a pseudotime (0).']);
});

test('dpt: a root whose connected part none of the components read varies on is refused in the method\'s words, from the program and through the page\'s run, where scanpy divides by 0', async t => {
  // A second part that lies at one point of every component: its stationary column alone holds it.
  const planted = exampleDiffusion(makeStream(5), { n: 120, width: 4, groups: 2, apart: 50 });
  const root = planted.label.indexOf(1);
  assert.throws(
    () => runInline(DIFFUSION_PSEUDOTIME, { params: { category: 0, cell: root, width: 4, dcs: 3 }, inputs: planted }),
    error => error instanceof KernelRefusal && error.code === 'root-part-at-one-point' && error.facts.cells === 50 && error.facts.components === 3
      && refusalSentence(METHOD, error).length > 0,
  );
  // The first part varies: its pseudotime is made, its root at 0 and its farthest cell at 1.
  const made = runInline(DIFFUSION_PSEUDOTIME, { params: { category: 0, cell: planted.label.indexOf(0), width: 4, dcs: 3 }, inputs: planted });
  assert.equal(Math.max(...Array.from(made.outputs.pseudotime).filter(Number.isFinite)), 1);

  // On a page whose four groups are four parts of the graph, the map's first two components are the first parts': from
  // the last group's earliest cell, the run, its program on the pool's workers, is refused in those words, and its
  // diffusion map made first is what lands.
  const page = await openComputePage(t);
  const field = page.state.obsData.fields.find(each => (each._originalKey ?? each.key) === 'cell_type');
  Object.assign(field, { categories: [...GROUPS], codes: Int8Array.from({ length: page.n }, (_, cell) => cell % GROUPS.length), loaded: true });
  const refused = await page.act('compute.dpt', { root: { field: 'cell_type', category: GROUPS[3], cell: null }, n_dcs: 2 }).then(() => null, error => error);
  assert.equal(refused?.name, 'ActionRefused', String(refused));
  assert.equal(refused.code, 'bad-params');
  assert.equal(refused.message, refusalSentence(METHOD, new KernelRefusal('root-part-at-one-point', { cells: page.n / GROUPS.length, components: 2 })));
  assert.deepEqual(page.computed.value().results.map(result => result.method), ['neighbors', 'diffmap']);
});

test('dpt on a path: the earliest cell of its first cells is its end, whatever the components\' signs; the pseudotime rises along it', () => {
  // A path of 60 cells, each joined to the next, its two ends each with a weight to itself so every cell has the same
  // degree (the diffusion map's vectors are then the path's cosines, at their extremes at its ends); its first 10
  // cells one category, the rest another.
  const n = 60;
  const edges = Array.from({ length: n - 1 }, (_, i) => [i, i + 1]);
  const indptr = new Int32Array(n + 1);
  const rows = Array.from({ length: n }, () => []);
  for (const [i, j] of edges) {
    rows[i].push(j);
    rows[j].push(i);
  }
  rows.forEach((row, i) => { indptr[i + 1] = indptr[i] + row.length; });
  const graph = { indptr, indices: Int32Array.from(rows.flatMap(row => row.sort((a, b) => a - b))), data: new Float32Array(2 * edges.length).fill(1), diagonal: Float32Array.from({ length: n }, (_, i) => (i === 0 || i === n - 1 ? 1 : 0)) };
  const codes = Int32Array.from({ length: n }, (_, i) => (i < 10 ? 0 : 1));
  const made = madeFromGraph(graph, codes, { field: 'part', category: 'start', code: 0, row: -1, cells: 10 }, { n_dcs: 5 });
  assert.equal(made.summary.root_cell, 0);
  const pseudotime = elementOf(made, 'obs', 'dpt_pseudotime').column.values;
  for (let i = 1; i < n; i++) assert.ok(pseudotime[i] > pseudotime[i - 1], `cell ${i} lies past cell ${i - 1}`);
  assert.equal(pseudotime[n - 1], 1);
  // The same map with every component negated: the same root.
  const width = 6;
  const label = partsOf(graph);
  const map = Float32Array.from({ length: n * width }, (_, at) => Math.cos((Math.PI * (at % width) * (Math.floor(at / width) + 0.5)) / n));
  const evals = Float64Array.from({ length: width }, (_, j) => Math.cos((Math.PI * j) / n));
  const negated = map.map(value => -value);
  assert.equal(rootOn(map, evals, width, codes, 0, label).outputs.root[0], 0);
  assert.equal(rootOn(negated, evals, width, codes, 0, label).outputs.root[0], 0);
  // The category at the other end is rooted at that end.
  const end = Int32Array.from({ length: n }, (_, i) => (i >= n - 10 ? 0 : 1));
  assert.equal(rootOn(map, evals, width, end, 0, label).outputs.root[0], n - 1);
  assert.equal(rootOn(negated, evals, width, end, 0, label).outputs.root[0], n - 1);
});

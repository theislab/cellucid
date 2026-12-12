/**
 * The method `embedding-density` (`assets/js/app/compute/methods/embedding-density.js`,
 * `kernels/embedding-density.js`), held to scanpy's `tl.embedding_density`:
 * scipy's exact `gaussian_kde` at each cell, scaled to [0, 1] over every
 * cell or within each group. Its program is held by the comparison
 * (`numerics-programs`: one result in one thread and on gangs); this file
 * holds the method: what its recipe records, the elements it writes with
 * scanpy's keys and record, its summary and notes, and its numbers against
 * the exact density:
 *
 * - Pancreas's stored `X_umap` and `X_umap_3d` (3,696 cells, as the app
 *   reads them; skipped where `cellucid-datasets` is not checked out), over
 *   every cell and by `clusters`;
 * - the planted synthetic set (300 cells of three groups and a copy of one
 *   cell) in 2 and 3 dimensions, over every cell and by group;
 * - the t-SNE a run makes of Pancreas's `X_pca`, by `clusters`: compact
 *   clusters, a small one (Delta, 70 cells) with its cells crowded near its
 *   densest, whose order a coarser grid swaps; its exact density is scipy's
 *   rule written here (`exactDensity`), held to scipy's own on Pancreas's
 *   stored embeddings first;
 *
 * each within the bars of the binned estimate (developer doc 40, the
 * embedding density): a rank correlation of at least 0.9999 and a largest
 * error of at most 0.01 on the [0, 1] scale over every cell, 0.9995 and
 * 0.015 within each group;
 * - a cell of no group, a cell not finite, and a group too small or too
 *   flat for a kernel have no density, and the notes say so;
 * - on a page, as a person runs it: the embedding left to Automatic or
 *   named, sized from its rows when it is planned, the same bytes as the
 *   kernel's, made again alike from its recipe, and an obsm array that is
 *   no embedding refused in the option's words.
 *
 * References: `tests/fixtures/compute/embedding-reference/`
 * (`scripts/generate-embedding-reference.py`, scipy's `gaussian_kde` through
 * scanpy 1.11.5's rule).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { EMBEDDING_DENSITY_KERNEL } from '../assets/js/app/compute/kernels/embedding-density.js';
import { keysAt, referenceCall, referenceOf } from '../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { finished } from '../assets/js/numerics/programs/embedding-density.js';
import { exampleLatent } from '../assets/js/numerics/programs/neighbor-exact.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { computeInline } from './helpers/compute-inline.mjs';
import { elementOf, resolvedMethod } from './helpers/compute-run.mjs';
import { GROUPS, LATENT, openComputePage, plantedLatent, readElement, stepsOf } from './helpers/compute-page.mjs';
import { datasetReader, readCodes, readRows } from './helpers/dataset-folder.mjs';
import { EMBEDDING_REFERENCE, embeddingArray } from './helpers/embedding-reference.mjs';
import { spearman } from './helpers/statistics.mjs';

const METHOD = methodOf('embedding-density');

/** The bars of the binned estimate against the exact one, on the [0, 1] scale (developer doc 40, the embedding density). */
const WHOLE = Object.freeze({ rho: 0.9999, error: 0.01 });
const BY_GROUP = Object.freeze({ rho: 0.9995, error: 0.015 });

/**
 * The density of `embedding` (rows of `dims`) as a run computes it, the
 * cells grouped by `codes` (−1: none) under `categories` where given.
 */
function densityOf(embedding, dims, { codes = null, categories = null, key = dims === 2 ? 'X_umap' : 'X_umap_3d', options = {} } = {}) {
  const cells = embedding.length / dims;
  const params = { ...METHOD.options.defaults(), basis: key, groupby: codes === null ? null : 'clusters', ...options };
  const shape = { cells, embeddings: { embedding: { key, dims } }, labelings: { groups: codes === null ? null : { key: 'clusters', categories: categories.length } } };
  shape.sized = finished(EMBEDDING_DENSITY_KERNEL.sizedBy.sizes(shape, { embedding, groups: codes }));
  const resolved = METHOD.kernel.resolve(params, shape);
  const entry = {
    method: METHOD, params, resolved, shape, feeds: {},
    keys: keysAt(METHOD, { params: { ...params, ...resolved.params } }).written,
    inputs: { embedding: { key, columns: null }, groups: { key: codes === null ? null : 'clusters', columns: null } },
    arrays: { embedding: { values: embedding }, groups: { codes: codes ?? new Int32Array(0) } },
    answers: codes === null ? {} : { groups: { codes: { categories } } },
  };
  const [made] = computeInline([entry]);
  return { ...made, resolved };
}

/** How a density measures against the exact one over the cells `inside` holds: its rank correlation and largest error. */
function measured(density, reference, inside = () => true) {
  const mine = [];
  const theirs = [];
  for (let cell = 0; cell < reference.length; cell++) {
    if (!inside(cell)) continue;
    mine.push(density[cell]);
    theirs.push(reference[cell]);
  }
  let error = 0;
  for (let at = 0; at < mine.length; at++) error = Math.max(error, Math.abs(mine[at] - theirs[at]));
  return { rho: spearman(mine, theirs), error };
}

/** The density over every cell and by group (of the embedding `key`) against the references, within the bars. */
function assertAgainstExact({ embedding, dims, codes, categories, whole, byGroup, what, key = dims === 2 ? 'X_umap' : 'X_umap_3d' }) {
  const basis = key.replace(/^X_/, '');
  const over = densityOf(embedding, dims, { key });
  const density = elementOf(over, 'obs', `${basis}_density`).column.values;
  const all = measured(density, whole);
  assert.ok(all.rho >= WHOLE.rho && all.error <= WHOLE.error, `${what} over every cell: ρ ${all.rho}, largest error ${all.error}`);
  const grouped = densityOf(embedding, dims, { codes, categories, key });
  const values = elementOf(grouped, 'obs', `${basis}_density_clusters`).column.values;
  for (let group = 0; group < categories.length; group++) {
    const { rho, error } = measured(values, byGroup, cell => codes[cell] === group);
    assert.ok(rho >= BY_GROUP.rho && error <= BY_GROUP.error, `${what}, ${categories[group]}: ρ ${rho}, largest error ${error}`);
  }
  return { over, grouped };
}

/**
 * scipy's `gaussian_kde` at each cell, as scanpy's `tl.embedding_density`
 * computes it, scaled to [0, 1] within each group of `codes` (all one
 * group where null): the kernel the group's covariance times Scott's factor
 * squared, every pair summed exactly, in float64.
 *
 * @param {ArrayLike<number>} rows - `dims` values a cell
 * @param {number} dims
 * @param {ArrayLike<number>|null} codes
 */
function exactDensity(rows, dims, codes) {
  const n = rows.length / dims;
  const density = new Float64Array(n);
  const groups = new Map();
  for (let cell = 0; cell < n; cell++) {
    const code = codes === null ? 0 : codes[cell];
    if (!groups.has(code)) groups.set(code, []);
    groups.get(code).push(cell);
  }
  for (const members of groups.values()) {
    const m = members.length;
    const mean = new Float64Array(dims);
    for (const cell of members) for (let a = 0; a < dims; a++) mean[a] += rows[cell * dims + a] / m;
    const kernel = new Float64Array(dims * dims);
    for (const cell of members) {
      for (let a = 0; a < dims; a++) {
        for (let b = 0; b < dims; b++) kernel[a * dims + b] += (rows[cell * dims + a] - mean[a]) * (rows[cell * dims + b] - mean[b]);
      }
    }
    const scott = m ** (-2 / (dims + 4));
    for (let at = 0; at < kernel.length; at++) kernel[at] *= scott / (m - 1);
    // Its Cholesky factor L (kernel = L Lᵀ): a cell is whitened by solving L w = x.
    const lower = new Float64Array(dims * dims);
    for (let i = 0; i < dims; i++) {
      for (let j = 0; j <= i; j++) {
        let sum = kernel[i * dims + j];
        for (let k = 0; k < j; k++) sum -= lower[i * dims + k] * lower[j * dims + k];
        lower[i * dims + j] = i === j ? Math.sqrt(sum) : sum / lower[j * dims + j];
      }
    }
    const whitened = new Float64Array(m * dims);
    members.forEach((cell, at) => {
      for (let i = 0; i < dims; i++) {
        let value = rows[cell * dims + i];
        for (let k = 0; k < i; k++) value -= lower[i * dims + k] * whitened[at * dims + k];
        whitened[at * dims + i] = value / lower[i * dims + i];
      }
    });
    const sums = new Float64Array(m);
    for (let i = 0; i < m; i++) {
      for (let j = 0; j < m; j++) {
        let squared = 0;
        for (let a = 0; a < dims; a++) squared += (whitened[i * dims + a] - whitened[j * dims + a]) ** 2;
        sums[i] += Math.exp(-squared / 2);
      }
    }
    let least = Infinity;
    let most = -Infinity;
    for (const sum of sums) {
      least = Math.min(least, sum);
      most = Math.max(most, sum);
    }
    members.forEach((cell, at) => { density[cell] = (sums[at] - least) / (most - least); });
  }
  return density;
}

/** The largest difference between two arrays. */
const largestDifference = (left, right) => left.reduce((most, value, at) => Math.max(most, Math.abs(value - right[at])), 0);

test('embedding-density is the method whose kernel this file validates', () => {
  assert.equal(METHOD.kernel, EMBEDDING_DENSITY_KERNEL);
});

test('embedding-density: its recipe records the embedding read, its groups, its dimensions, the grid points to a width and the cut', () => {
  const shape = { cells: 900, embeddings: { embedding: { key: 'X_tsne', dims: 3 } }, labelings: { groups: { key: 'sample', categories: 4 } }, sized: null };
  const { params, seed, columns } = EMBEDDING_DENSITY_KERNEL.resolve({ ...METHOD.options.defaults(), groupby: 'sample' }, shape);
  assert.deepEqual(params, { basis: 'X_tsne', groupby: 'sample', dimensions: 3, per_width: 5, cut: 4 });
  assert.equal(seed, null);
  assert.deepEqual(columns, {});
  // scanpy's names: the embedding without its prefix, the groups after it, the record beside it.
  const keys = given => keysAt(METHOD, { params: { ...METHOD.options.defaults(), ...given } }).written;
  assert.deepEqual(keys({ basis: 'X_umap', groupby: null }), { density: 'umap_density', params: 'umap_density_params' });
  assert.deepEqual(keys({ basis: 'X_umap_3d', groupby: 'clusters' }), { density: 'umap_3d_density_clusters', params: 'umap_3d_density_clusters_params' });
  assert.deepEqual(keys({ basis: 'spatial', groupby: 'rna:cell_type' }), { density: 'spatial_density_rna_cell_type', params: 'spatial_density_rna_cell_type_params' });
  assert.deepEqual(keys({ basis: 'X_umap', groupby: null, key_added: 'crowding' }), { density: 'crowding', params: 'crowding_params' });
});

test('embedding-density: on the planted set in 2 and 3 dimensions, over every cell and by group, within the bars of the exact density', () => {
  const dataset = EMBEDDING_REFERENCE.datasets.synthetic;
  const latent = embeddingArray(dataset.latent);
  const codes = Int32Array.from(embeddingArray(dataset.labels));
  const width = latent.length / dataset.cells;
  const categories = dataset.groups.map((_, group) => `group${group}`);
  for (const dims of [2, 3]) {
    const reference = dataset.density[`dims${dims}`];
    const embedding = Float32Array.from({ length: dataset.cells * dims }, (_, at) => latent[Math.floor(at / dims) * width + (at % dims)]);
    const { grouped } = assertAgainstExact({
      embedding, dims, codes, categories, whole: embeddingArray(reference.whole), byGroup: embeddingArray(reference.byGroup), what: `synthetic ${dims}D`,
    });
    // scanpy's record beside it: the groups it is by, and the components read, counted from 1.
    const record = elementOf(grouped, 'uns', dims === 2 ? 'umap_density_clusters_params' : 'umap_3d_density_clusters_params').value;
    assert.equal(record.covariate, 'clusters');
    assert.ok(record.components instanceof Int32Array, 'components are integers, as scanpy writes them');
    assert.deepEqual(Array.from(record.components), reference.components);
    if (dims === 2) assert.deepEqual(Array.from(record.components), reference.scanpyRecord.components);
    assert.deepEqual(METHOD.notes(grouped.summary), []);
    assert.equal(grouped.summary.groups, categories.length);
  }
});

test('embedding-density: on Pancreas\'s stored X_umap and X_umap_3d as the app reads them, over every cell and by cluster, within the bars', async t => {
  const reader = await datasetReader(t, 'pancreas.zarr');
  if (reader === null) return;
  const dataset = EMBEDDING_REFERENCE.datasets.pancreas;
  const { codes, categories } = await readCodes(reader, dataset.groups.key, dataset.cells);
  assert.deepEqual([...categories], dataset.groups.categories);
  for (const reference of Object.values(dataset.density)) {
    const dims = reference.components.length;
    const embedding = await readRows(reader, reference.key, dataset.cells, dims);
    const { over, grouped } = assertAgainstExact({
      embedding, dims, codes: Int32Array.from(codes), categories: [...categories], whole: embeddingArray(reference.whole), byGroup: embeddingArray(reference.byGroup),
      what: `Pancreas ${reference.key}`,
    });
    assert.deepEqual({ ...over.summary, nodes: null }, { cells: dataset.cells, without: 0, groups: 1, singular: 0, nodes: null });
    assert.deepEqual({ ...grouped.summary, nodes: null }, { cells: dataset.cells, without: 0, groups: categories.length, singular: 0, nodes: null });
  }
});

test('embedding-density: on the t-SNE a run makes of Pancreas, whose small Delta cluster crowds near its densest, over every cell and by cluster, within the bars', async t => {
  const reader = await datasetReader(t, 'pancreas.zarr');
  if (reader === null) return;
  const dataset = EMBEDDING_REFERENCE.datasets.pancreas;
  const { cells } = dataset;
  const { codes: stored, categories } = await readCodes(reader, dataset.groups.key, cells);
  const codes = Int32Array.from(stored);
  // The exact density written here is scipy's on Pancreas's stored embeddings, over every cell and by cluster.
  for (const reference of Object.values(dataset.density)) {
    const dims = reference.components.length;
    const rows = await readRows(reader, reference.key, cells, dims);
    assert.ok(largestDifference(exactDensity(rows, dims, null), embeddingArray(reference.whole)) < 1e-6, `${reference.key} over every cell`);
    assert.ok(largestDifference(exactDensity(rows, dims, codes), embeddingArray(reference.byGroup)) < 1e-6, `${reference.key} by cluster`);
  }
  // The t-SNE as a run makes it: its own neighbors of X_pca first, at its defaults.
  const width = dataset.latent.columns;
  const latent = await readRows(reader, dataset.latent.key, cells, width);
  const TSNE = methodOf('tsne');
  const own = TSNE.inputs.find(input => input.role === 'graph').makes.sets(TSNE.options.defaults(), cells);
  const neighbors = resolvedMethod('neighbors', own, { cells, width });
  const tsne = resolvedMethod('tsne', {}, { cells, width, entriesMost: null, distances: true }, {
    feeds: { graph: { method: 0, output: 'distances' } }, graph: neighbors.keys.distances,
  });
  const [, made] = computeInline([{ ...neighbors, arrays: { rep: { values: latent } } }, { ...tsne, arrays: { rep: { values: latent } } }]);
  const layout = Float32Array.from(elementOf(made, 'obsm', 'X_tsne').array.values);
  assertAgainstExact({
    embedding: layout, dims: 2, codes, categories: [...categories], key: 'X_tsne',
    whole: exactDensity(layout, 2, null), byGroup: exactDensity(layout, 2, codes), what: 'Pancreas X_tsne',
  });
});

test('embedding-density: a cell of no group, one not finite, and the cells of a group too small or on a line have no density; the notes say so', () => {
  const rng = makeStream(11);
  const n = 240;
  const embedding = exampleLatent(rng, n, 2);
  // Group 0 and 1 by turns, every tenth cell in none, two cells in group 2, group 3 on a line, one cell not finite.
  const codes = Int32Array.from({ length: n }, (_, cell) => (cell % 10 === 0 ? -1 : cell % 2));
  codes[1] = 2;
  codes[3] = 2;
  for (const cell of [5, 7, 9, 11, 13]) {
    codes[cell] = 3;
    embedding[cell * 2 + 1] = 3 * embedding[cell * 2] + 1;
  }
  embedding[21 * 2] = NaN;
  const made = densityOf(embedding, 2, { codes, categories: ['a', 'b', 'pair', 'line'] });
  const density = elementOf(made, 'obs', 'umap_density_clusters').column.values;
  for (let cell = 0; cell < n; cell++) {
    const none = codes[cell] < 0 || codes[cell] >= 2 || cell === 21;
    assert.equal(Number.isNaN(density[cell]), none, `cell ${cell} of group ${codes[cell]}`);
    if (!none) assert.ok(density[cell] >= 0 && density[cell] <= 1, `cell ${cell}: ${density[cell]}`);
  }
  // Each group with a density spans [0, 1].
  for (const group of [0, 1]) {
    const values = [...density].filter((_, cell) => codes[cell] === group && cell !== 21);
    assert.equal(Math.min(...values), 0);
    assert.equal(Math.max(...values), 1);
  }
  const without = density.filter(Number.isNaN).length;
  assert.deepEqual({ ...made.summary, nodes: null }, { cells: n - without, without, groups: 2, singular: 2, nodes: null });
  // A note for each: the groups with none, then the cells with none, each saying how many.
  const notes = METHOD.notes(made.summary);
  assert.equal(notes.length, 2);
  assert.ok(notes[0].includes(String(made.summary.singular)) && notes[1].includes(String(without)));
});

test('embedding-density: its lines are scanpy\'s for an embedding of 2 columns, and its rule in scipy for one of 3, which it then stands for', () => {
  const lines = params => METHOD.code({ ...METHOD.options.defaults(), dimensions: 2, ...params });
  const standsFor = dimensions => referenceCall(referenceOf(METHOD, { ...METHOD.options.defaults(), dimensions }));
  assert.equal(standsFor(2), 'sc.tl.embedding_density');
  assert.equal(standsFor(3), 'scipy.stats.gaussian_kde');
  assert.equal(lines({ basis: 'X_umap' }), 'sc.tl.embedding_density(adata, basis="umap")');
  assert.equal(lines({ basis: 'X_umap', groupby: 'clusters' }), 'sc.tl.embedding_density(adata, basis="umap", groupby="clusters")');
  assert.equal(lines({ basis: 'spatial' }), 'adata.obsm["X_spatial"] = adata.obsm["spatial"]\nsc.tl.embedding_density(adata, basis="spatial")');
  const solid = lines({ basis: 'X_umap_3d', dimensions: 3, groupby: 'clusters' });
  assert.ok(solid.includes(`${standsFor(3)}(points)(points)`) && !solid.includes(standsFor(2)));
  assert.ok(solid.includes('adata.obs["umap_3d_density_clusters"] = density'));
});

test('embedding-density on a page: Automatic reads the dataset\'s embedding, the run is sized from its rows, the bytes are the kernel\'s, and its recipe plans it again alike', async t => {
  const page = await openComputePage(t);
  const { n } = page;
  const field = page.state.obsData.fields.find(each => (each._originalKey ?? each.key) === 'cell_type');
  Object.assign(field, { categories: [...GROUPS], codes: Int8Array.from({ length: n }, (_, cell) => cell % GROUPS.length), loaded: true });
  const outcome = await page.act('compute.embedding-density', { groupby: 'cell_type' });
  await page.compute.queue.whenIdle();
  // One step, naming the embedding it read, its groups and its cells.
  const labels = stepsOf(page.history).map(([label]) => label);
  assert.equal(labels.length, 1);
  assert.ok(['X_umap_2d', 'cell_type', String(n)].every(fact => labels[0].includes(fact)), labels[0]);
  assert.deepEqual(outcome.arrays, [{ slot: 'obs', key: 'umap_2d_density_cell_type' }, { slot: 'uns', key: 'umap_2d_density_cell_type_params' }]);
  const values = (await readElement(page, outcome.result, 'obs', 'umap_2d_density_cell_type')).parts.values;
  // scanpy's record as the computed store keeps it (what a session and the writers write): components are integers,
  // as scanpy writes them and its pl.embedding_density reads them.
  const record = await readElement(page, outcome.result, 'uns', 'umap_2d_density_cell_type_params');
  assert.ok(record.parts.components instanceof Int32Array, `components are kept as ${record.parts.components?.constructor.name}`);
  assert.deepEqual(Array.from(record.parts.components), [1, 2]);
  assert.equal(record.literals.value.covariate, 'cell_type');
  // The planted dataset's X_umap_2d: the latent's first two columns.
  const latent = plantedLatent({ n });
  const embedding = Float32Array.from({ length: n * 2 }, (_, at) => latent[(at >> 1) * LATENT.width + (at & 1)]);
  const codes = Int32Array.from({ length: n }, (_, cell) => cell % GROUPS.length);
  const direct = elementOf(densityOf(embedding, 2, { codes, categories: [...GROUPS], key: 'X_umap_2d', options: { groupby: 'cell_type' } }), 'obs', 'umap_2d_density_cell_type').column.values;
  assert.deepEqual(Array.from(values), Array.from(direct));
  // What an agent reads of it: each group's spread on its own [0, 1] scale, a row a group, from the values written.
  const read = await page.act('compute.result', { result: 'obs/umap_2d_density_cell_type' });
  const byGroup = read.tables.find(table => table.id === 'by-group');
  assert.deepEqual(byGroup.columns, ['group', 'cells', 'mean', 'median', 'q25', 'q75', 'without_value']);
  assert.deepEqual(byGroup.rows.map(row => row[0]).sort(), [...GROUPS].sort());
  for (const row of byGroup.rows) {
    const own = Array.from(values).filter((_, cell) => GROUPS[cell % GROUPS.length] === row[0]);
    assert.equal(row[1], own.length, `${row[0]}: its cells`);
    assert.ok(row[4] >= 0 && row[3] >= row[4] && row[5] >= row[3] && row[5] <= 1, `${row[0]}: its quartiles within its [0, 1]`);
    assert.equal(row[6], own.filter(value => !Number.isFinite(value)).length, `${row[0]}: its cells with no density`);
  }

  // Made again from its recipe: the same embedding and groups, sized from their rows again.
  const { createResolver } = await import('../assets/js/app/compute/resolve.js');
  const { indexOf } = await import('../assets/js/app/compute/computed-value.js');
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => 'planted', stateOf: () => 'ready' });
  const result = indexOf(page.computed.value()).byId.get(outcome.result);
  const [again] = await resolver.recipePlans({ id: result.id, recipe: result.recipe }, () => null);
  const [priced] = await resolver.runPlans(METHOD, { ...METHOD.options.defaults(), groupby: 'cell_type' }, { pricing: true });
  assert.deepEqual(again.shape.embeddings, { embedding: { key: 'X_umap_2d', dims: 2 } });
  assert.deepEqual(again.shape.sized, priced.shape.sized);
  assert.equal(again.shape.sized.frames.length, GROUPS.length * 15);
  // A plan whose embedding was not in this browser when it was made is sized when its chain opens, alike.
  const opened = await resolver.sizedPlan({ ...priced, shape: { ...priced.shape, sized: null } }, null);
  assert.deepEqual(opened.shape.sized, priced.shape.sized);
  assert.equal(await resolver.sizedPlan(priced, null), priced, 'a plan sized already is the plan');

  // An obsm array of 8 columns is no embedding of 2 or 3, and one that is not there is none: each refused as such,
  // naming what it was asked and the dataset's embedding.
  await assert.rejects(resolver.runPlans(METHOD, { ...METHOD.options.defaults(), basis: LATENT.key }, { pricing: true }),
    error => error.code === 'unusable' && error.message.includes(LATENT.key) && error.message.includes('X_umap_2d'));
  await assert.rejects(resolver.runPlans(METHOD, { ...METHOD.options.defaults(), basis: 'X_none' }, { pricing: true }),
    error => error.code === 'no-target' && error.message.includes('X_none'));
});

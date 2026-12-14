/**
 * The method `layout-quality` (`assets/js/app/compute/methods/layout-quality.js`,
 * `kernels/layout-quality.js`, over the programs
 * `numerics/programs/layout-neighbors.js` and `kept-share.js`), run as the
 * page runs it on Pancreas's `X_umap` (2 dimensions) and `X_umap_3d` (3),
 * read by the app's reader, held to
 * `fixtures/compute/graph-tools-reference.json`
 * (`scripts/generate-graph-tools-reference.py`): each cell's share kept, torn
 * and crushed equal to what numpy computes by their definitions from each
 * cell's 14 nearest in `X_pca` (the graph the method is handed) and its
 * nearest in the layout found exactly, which scikit-learn's brute force finds
 * too; and the two compared in one run (`basis2`), each judged against the
 * same nearest cells and each cell's difference equal to numpy's
 * difference of the two float32 shares.
 *
 * And the method's recipe, its keys (scanpy's way of naming what is of a
 * basis: `umap_quality` of `X_umap`, `umap_vs_umap_3d_quality` of the
 * two), its refusals of a graph with no distances and of a layout compared
 * with itself, and what it makes first; and on a page, as a person runs it:
 * the second layout none by default, left to Automatic the first's other
 * dimension (refused, naming the layouts, where the dataset holds none),
 * named, each read and recorded so, and made again alike from its recipe.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { plainSentence } from '../assets/js/app/actions/targets/names.js';
import { keysAt, makerParams, refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { dense } from './helpers/anndata-store.mjs';
import { computeInline } from './helpers/compute-inline.mjs';
import { LATENT, openComputePage, plantedLatent, readElement, stepsOf } from './helpers/compute-page.mjs';
import { datasetReader, readRows } from './helpers/dataset-folder.mjs';
import { unpacked } from './helpers/numerics-fixtures.mjs';

const REFERENCE = JSON.parse(readFileSync(new URL('./fixtures/compute/graph-tools-reference.json', import.meta.url), 'utf8'));
const METHOD = methodOf('layout-quality');
const DEFAULTS = METHOD.options.defaults();

/** The two values the same double (NaN equal to NaN). */
const same = (a, b) => Object.is(a, b);

/**
 * The graph of each cell's nearest in the latent space as the method is handed it: each row its cells nearest first,
 * a distance a place (the program orders a row by its distances, so their ranks say the order).
 */
function heldGraph(held, cells, k) {
  const indptr = Int32Array.from({ length: cells + 1 }, (_, cell) => cell * k);
  const indices = Int32Array.from(held);
  const data = Float32Array.from({ length: cells * k }, (_, at) => at % k);
  return { indptr, indices, data };
}

/**
 * A run of layout quality on `layout` (`{key, values, dims}`), and on `compared` beside it where one is given,
 * computed in this thread as the page computes it.
 */
function layoutRun(options, layout, graph, cells = REFERENCE.cells, compared = null) {
  const params = { ...DEFAULTS, ...options, ...(compared === null ? {} : { basis2: compared.key }) };
  const read = compared === null ? { embedding: layout } : { embedding: layout, compared };
  const shape = {
    cells, entriesMost: graph.indices.length, distances: true,
    embeddings: Object.fromEntries(Object.entries(read).map(([role, { key, dims }]) => [role, { key, dims }])),
  };
  const resolved = METHOD.kernel.resolve(params, shape);
  const [made] = computeInline([{
    method: METHOD, params, resolved, shape,
    keys: keysAt(METHOD, { params: { ...params, ...resolved.params } }).written,
    inputs: {
      ...Object.fromEntries(Object.entries(read).map(([role, { key }]) => [role, { key, columns: null }])),
      graph: { key: 'layout_quality_neighbors_distances', columns: null },
    },
    arrays: { ...Object.fromEntries(Object.entries(read).map(([role, { values }]) => [role, { values }])), graph },
  }]);
  return made;
}

/** The values of the element a run made under `key`. */
const valuesOf = (made, key) => made.elements.find(each => each.key === key).column.values;

test('layout quality is the method whose kernel this file validates', () => {
  assert.equal(METHOD.family, 'quality');
});

test('layout quality: its recipe records the layout, its dimensions, the neighbors and Split; its keys are of the basis, as scanpy names one', () => {
  const shape = (key, dims, rest = {}) => ({ cells: 500, entriesMost: 7000, distances: true, embeddings: { embedding: { key, dims } }, ...rest });
  assert.deepEqual(METHOD.kernel.resolve(DEFAULTS, shape('X_umap', 2)), {
    params: { basis: 'X_umap', dimensions: 2, basis2: false, n_neighbors: 15, split: false }, seed: null, columns: {},
  });
  const keys = (key, dims, options = {}, number = 1) => keysAt(METHOD, { params: { ...DEFAULTS, ...options, ...METHOD.kernel.resolve({ ...DEFAULTS, ...options }, shape(key, dims)).params }, number }).written;
  assert.deepEqual(keys('X_umap', 2), { quality: 'umap_quality' });
  assert.deepEqual(keys('X_umap_2d', 2, { split: true }), { quality: 'umap_2d_quality', torn: 'umap_2d_torn', crushed: 'umap_2d_crushed' });
  assert.deepEqual(keys('scvi_umap', 3, { split: true }, 2), { quality: 'scvi_umap_quality_2', torn: 'scvi_umap_torn_2', crushed: 'scvi_umap_crushed_2' });
  assert.deepEqual(keys('X_umap', 2, { key_added: 'mine' }), { quality: 'umap_quality_mine' });
  // A second layout: its key and dimensions recorded as the plan read it (an Automatic one as the layout it took), its
  // keys the second basis's and the two's, each beside the first's; none read is no second.
  const two = shape('X_umap', 2, { embeddings: { embedding: { key: 'X_umap', dims: 2 }, compared: { key: 'X_umap_3d', dims: 3 } } });
  const comparedParams = METHOD.kernel.resolve({ ...DEFAULTS, basis2: null }, two).params;
  assert.deepEqual(comparedParams, { basis: 'X_umap', dimensions: 2, basis2: 'X_umap_3d', dimensions2: 3, n_neighbors: 15, split: false });
  const keysOf = (options, number = 1) => keysAt(METHOD, { params: { ...DEFAULTS, ...options, ...METHOD.kernel.resolve({ ...DEFAULTS, ...options }, two).params }, number }).written;
  assert.deepEqual(keysOf({ basis2: null }), { quality: 'umap_quality', compared_quality: 'umap_3d_quality', versus: 'umap_vs_umap_3d_quality' });
  assert.deepEqual(keysOf({ basis2: 'X_umap_3d', split: true, key_added: 'mine' }, 2), {
    quality: 'umap_quality_mine_2', torn: 'umap_torn_mine_2', crushed: 'umap_crushed_mine_2',
    compared_quality: 'umap_3d_quality_mine_2', versus: 'umap_vs_umap_3d_quality_mine_2', compared_torn: 'umap_3d_torn_mine_2', compared_crushed: 'umap_3d_crushed_mine_2',
  });
  assert.equal(METHOD.kernel.resolve({ ...DEFAULTS, basis2: false }, shape('X_umap', 2, { embeddings: { embedding: { key: 'X_umap', dims: 2 }, compared: null } })).params.basis2, false);
  // A layout compared with itself is refused in the method's words.
  assert.throws(() => METHOD.kernel.resolve({ ...DEFAULTS, basis2: 'X_umap' }, shape('X_umap', 2, { embeddings: { embedding: { key: 'X_umap', dims: 2 }, compared: { key: 'X_umap', dims: 2 } } })), error => {
    assert.ok(error instanceof KernelRefusal && error.code === 'same-layout');
    assert.match(plainSentence(refusalSentence(METHOD, error)), /compared with itself/);
    return true;
  });
  // Its own neighbors, made first where there are none of that size: n_neighbors as asked, under their own name.
  const graph = METHOD.inputs.find(input => input.role === 'graph');
  const made = makerParams(methodOf('neighbors'), graph, { ...DEFAULTS, n_neighbors: 31, random_state: 4, cells: 'all' }, 500);
  assert.equal(made.n_neighbors, 31);
  assert.equal(made.key_added, 'layout_quality_neighbors');
  assert.equal(made.random_state, 4);
  // A graph of weights with no distances beside it is refused in the method's words.
  assert.throws(() => METHOD.kernel.resolve(DEFAULTS, shape('X_umap', 2, { distances: false })), error => {
    assert.ok(error instanceof KernelRefusal && error.code === 'no-distances');
    assert.match(plainSentence(refusalSentence(METHOD, error)), /neighbors' distances/);
    return true;
  });
});

test('layout quality against the exact search on Pancreas: each cell\'s share, torn and crushed in 2 and 3 dimensions, as numpy and scikit-learn find them', async t => {
  const reader = await datasetReader(t, REFERENCE.folder);
  if (reader === null) return;
  const { layout } = REFERENCE;
  const graph = heldGraph(unpacked(layout.held), REFERENCE.cells, layout.nearest);
  for (const [key, reference] of Object.entries(layout.layouts)) {
    const values = await readRows(reader, key, REFERENCE.cells, reference.dims);
    const name = key.slice(2);
    for (const split of [false, true]) {
      const made = layoutRun({ n_neighbors: layout.nearest + 1, split }, { key, dims: reference.dims, values }, graph);
      const roles = split ? ['quality', 'torn', 'crushed'] : ['quality'];
      for (const role of roles) {
        const element = made.elements.find(each => each.key === `${name}_${role}`);
        const want = unpacked(reference[role === 'quality' ? 'share' : role]);
        for (let cell = 0; cell < want.length; cell++) {
          assert.ok(same(element.column.values[cell], want[cell]), `${key} ${role}, split ${split}: cell ${cell}, ${element.column.values[cell]} where numpy has ${want[cell]}`);
        }
      }
      // The summary's share is every cell's kept over every cell's listed: here each list holds the 14 nearest.
      const kept = unpacked(reference.share).reduce((sum, value) => sum + Math.round(value * layout.nearest), 0);
      assert.equal(made.summary.share, kept / (REFERENCE.cells * layout.nearest), `${key}: the share kept over all cells`);
      assert.equal(made.summary.cells, REFERENCE.cells);
      assert.equal(made.summary.unplaced, 0);
    }
  }
});

test('two layouts compared on Pancreas, X_umap against X_umap_3d: each judged against the same nearest cells as alone, and each cell\'s difference numpy\'s', async t => {
  const reader = await datasetReader(t, REFERENCE.folder);
  if (reader === null) return;
  const { layout } = REFERENCE;
  const { basis, basis2 } = layout.versus;
  const graph = heldGraph(unpacked(layout.held), REFERENCE.cells, layout.nearest);
  const read = async key => ({ key, dims: layout.layouts[key].dims, values: await readRows(reader, key, REFERENCE.cells, layout.layouts[key].dims) });
  const [first, second] = [await read(basis), await read(basis2)];
  const [name, name2] = [basis.slice(2), basis2.slice(2)];
  for (const split of [false, true]) {
    const options = { n_neighbors: layout.nearest + 1, split };
    const made = layoutRun(options, first, graph, REFERENCE.cells, second);
    // Each layout's columns are what a run of it alone writes, every byte: the one search of the latent serves both.
    const alone = [layoutRun(options, first, graph), layoutRun(options, second, graph)];
    for (const [at, own] of [name, name2].entries()) {
      for (const role of split ? ['quality', 'torn', 'crushed'] : ['quality']) {
        assert.deepEqual(Array.from(valuesOf(made, `${own}_${role}`)), Array.from(valuesOf(alone[at], `${own}_${role}`)), `${own}_${role}, split ${split}`);
      }
    }
    const want = unpacked(layout.versus.difference);
    const difference = valuesOf(made, `${name}_vs_${name2}_quality`);
    assert.ok(difference instanceof Float32Array);
    for (let cell = 0; cell < want.length; cell++) {
      assert.ok(same(difference[cell], want[cell]), `cell ${cell}: ${difference[cell]} where numpy has ${want[cell]}`);
    }
    // The summary: the first's numbers as a run of it alone, the second's under compared_.
    assert.deepEqual(Object.fromEntries(Object.entries(made.summary).filter(([key]) => !key.startsWith('compared_'))), alone[0].summary);
    assert.deepEqual(Object.fromEntries(Object.entries(made.summary).filter(([key]) => key.startsWith('compared_')).map(([key, value]) => [key.slice('compared_'.length), value])), alone[1].summary);
  }
});

test('layout quality on a page: the second layout none by default, Automatic\'s the first\'s other dimension, named, each read and recorded as such, and made again alike', async t => {
  const n = 480;
  const latent = plantedLatent({ n });
  // The planted dataset's X_umap_2d is the latent's first two columns: its other dimension, the first three.
  const solid = Float32Array.from({ length: n * 3 }, (_, at) => latent[Math.floor(at / 3) * LATENT.width + (at % 3)]);
  // A layout of another basis in 2 dimensions alone: its columns 2 and 3.
  const flat = Float32Array.from({ length: n * 2 }, (_, at) => latent[(at >> 1) * LATENT.width + 2 + (at & 1)]);
  const page = await openComputePage(t, { dataset: { graph: true, distances: true, obsm: { X_umap_3d: dense(solid, [n, 3]), X_tsne: dense(flat, [n, 2]) } } });
  const act = params => page.act('compute.layout-quality', { basis: 'X_umap_2d', ...params });
  // None by default: one layout, nothing of a second read or written.
  const alone = await act({});
  await page.compute.queue.whenIdle();
  assert.deepEqual(alone.arrays, [{ slot: 'obs', key: 'umap_2d_quality' }]);
  const { indexOf } = await import('../assets/js/app/compute/computed-value.js');
  // The run that compares writes umap_2d_quality again in its place (Replace): what this one made is kept here.
  const aloneResult = indexOf(page.computed.value()).byId.get(alone.result);
  const aloneValues = Array.from((await readElement(page, alone.result, 'obs', 'umap_2d_quality')).parts.values);
  // Left to Automatic: the first's basis in its other dimension, said in the step and written under both names.
  const compared = await act({ basis2: null, split: true });
  await page.compute.queue.whenIdle();
  assert.deepEqual(compared.arrays.map(each => each.key).sort(), [
    'umap_2d_crushed', 'umap_2d_quality', 'umap_2d_torn', 'umap_2d_vs_umap_3d_quality', 'umap_3d_crushed', 'umap_3d_quality', 'umap_3d_torn',
  ]);
  // Both layouts it compared are its recipe's (its step's parameters); its label is one line.
  assert.deepEqual([compared.resolved?.basis, compared.resolved?.basis2], ['X_umap_2d', 'X_umap_3d']);
  const [first, second, difference] = await Promise.all(['umap_2d_quality', 'umap_3d_quality', 'umap_2d_vs_umap_3d_quality']
    .map(async key => (await readElement(page, compared.result, 'obs', key)).parts.values));
  assert.deepEqual(Array.from(difference), Array.from(first, (value, cell) => Math.fround(value - second[cell])));
  // The first layout's share is what the run of it alone wrote: the same neighbors, the same search.
  assert.deepEqual(Array.from(first), aloneValues);

  // Its recipe records the layout Automatic took; made again from it, the plan reads the same two.
  const { createResolver } = await import('../assets/js/app/compute/resolve.js');
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => 'planted', stateOf: () => 'ready' });
  const result = indexOf(page.computed.value()).byId.get(compared.result);
  assert.equal(result.recipe.params.basis2, 'X_umap_3d');
  assert.deepEqual(result.recipe.inputs.filter(input => input.slot === 'obsm').map(input => [input.role, input.key]), [['embedding', 'X_umap_2d'], ['compared', 'X_umap_3d']]);
  const plansOf = async (method, params) => (await resolver.runPlans(method, params, { pricing: true })).at(-1);
  const [again] = (await resolver.recipePlans({ id: result.id, recipe: result.recipe }, () => null)).slice(-1);
  assert.deepEqual(again.shape.embeddings, { embedding: { key: 'X_umap_2d', dims: 2 }, compared: { key: 'X_umap_3d', dims: 3 } });
  // None, chosen: the plan reads no second layout, its recipe says so in its words, and made again it reads none.
  const none = await plansOf(METHOD, { ...DEFAULTS, basis: 'X_umap_2d', basis2: false });
  assert.deepEqual(none.shape.embeddings, { embedding: { key: 'X_umap_2d', dims: 2 }, compared: null });
  assert.equal(none.inputs.compared.key, null);
  const [noneAgain] = (await resolver.recipePlans({ id: aloneResult.id, recipe: aloneResult.recipe }, () => null)).slice(-1);
  assert.deepEqual(noneAgain.shape.embeddings, { embedding: { key: 'X_umap_2d', dims: 2 }, compared: null });
  // Named: read as named; the 3D layout judged, its Automatic second is the 2D one.
  assert.deepEqual((await plansOf(METHOD, { ...DEFAULTS, basis: 'X_umap_3d', basis2: null })).shape.embeddings,
    { embedding: { key: 'X_umap_3d', dims: 3 }, compared: { key: 'X_umap_2d', dims: 2 } });
  // A layout with no other dimension here is refused in the option's words, naming the layouts there are; named, a
  // second of the same dimension is read as any other.
  await assert.rejects(plansOf(METHOD, { ...DEFAULTS, basis: 'X_tsne', basis2: null }), error => {
    assert.equal(error.code, 'no-input');
    assert.ok(['Second layout', 'X_tsne', 'X_umap_3d', 'None'].every(word => error.message.includes(word)), error.message);
    return true;
  });
  assert.deepEqual((await plansOf(METHOD, { ...DEFAULTS, basis: 'X_tsne', basis2: 'X_umap_2d' })).shape.embeddings,
    { embedding: { key: 'X_tsne', dims: 2 }, compared: { key: 'X_umap_2d', dims: 2 } });
  const { otherDimensionEmbedding } = await import('../assets/js/app/compute/candidates.js');
  assert.equal(otherDimensionEmbedding(page.state, 'X_umap_2d')?.key, 'X_umap_3d');
});

test('layout quality: the layout of the other dimension is the one of the same basis, whatever its token says of 2 dimensions', async () => {
  const { otherDimensionEmbedding } = await import('../assets/js/app/compute/candidates.js');
  const state = obsm => ({ getMappingCandidates: () => ({ obsm: obsm.map(([key, width]) => ({ key, width, storage: 'dense', usable: true, shape: [10, width] })) }) });
  const pancreas = state([['X_pca', 50], ['X_umap', 2], ['X_umap_1d', 1], ['X_umap_3d', 3], ['velocity_umap', 2], ['velocity_umap_3d', 3]]);
  assert.equal(otherDimensionEmbedding(pancreas, 'X_umap')?.key, 'X_umap_3d');
  assert.equal(otherDimensionEmbedding(pancreas, 'X_umap_3d')?.key, 'X_umap');
  assert.equal(otherDimensionEmbedding(pancreas, 'velocity_umap')?.key, 'velocity_umap_3d');
  const suo = state([['X_umap_1d', 1], ['X_umap_2d', 2], ['X_umap_3d', 3], ['X_tsne', 2]]);
  assert.equal(otherDimensionEmbedding(suo, 'X_umap_2d')?.key, 'X_umap_3d');
  assert.equal(otherDimensionEmbedding(suo, 'X_umap_3d')?.key, 'X_umap_2d');
  assert.equal(otherDimensionEmbedding(suo, 'X_tsne'), null, 'a layout in one dimension only has none');
  assert.equal(otherDimensionEmbedding(suo, 'X_missing'), null);
});

test('layout quality of a layout with no position: the numbers finite, every value missing, a note saying why', () => {
  const graph = heldGraph(Uint16Array.of(1, 0), 2, 1);
  const made = layoutRun({ n_neighbors: 2, split: true }, { key: 'X_umap', dims: 2, values: Float32Array.of(NaN, 0, 1, NaN) }, graph, 2);
  assert.deepEqual(made.summary, { cells: 0, unplaced: 2, share: 0, torn: 0, crushed: 0 });
  assert.ok(Array.from(made.elements.find(each => each.key === 'umap_quality').column.values).every(Number.isNaN));
  assert.match(METHOD.notes(made.summary).join(' '), /No cell is counted/);
});

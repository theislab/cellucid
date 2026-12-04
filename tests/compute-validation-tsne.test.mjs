/**
 * The method `tsne` (`assets/js/app/compute/methods/tsne.js`,
 * `kernels/tsne.js`), held to scanpy's `tl.tsne` for its keys and record and
 * to openTSNE's layout of the same data for its numbers. Its programs are
 * held by `numerics-tsne` (the layout), `numerics-neighbors` (the
 * affinities) and the comparison of their examples; this file holds the
 * method:
 *
 * - its rules on few cells: the perplexity at most a third of the other
 *   cells, and its own neighbors three times the perplexity, every cell
 *   where that is fewer;
 * - what its recipe records, and what it refuses before anything is read;
 * - on Pancreas's stored `X_pca` (skipped where `cellucid-datasets` is not
 *   checked out), through its own neighbors as a run makes them: the exact
 *   KL divergence under openTSNE's affinities no higher than openTSNE's
 *   mean over seeds plus two standard deviations, and the share of each
 *   cell's 15 nearest latent cells kept no lower than its mean less two;
 *   the summary's own kept share the same measure;
 * - a layout that outgrows the grid laid out for it made again with more
 *   room, to the same bytes;
 * - on a page, as a person runs it: its own neighbors made first, read again
 *   while only the layout's options change and made again when the
 *   perplexity does; the file's own `tsne_neighbors` read as stored; a
 *   graph with no distances refused in the method's words; the grid made
 *   again through the run.
 *
 * References: `tests/fixtures/compute/embedding-reference/`
 * (`scripts/generate-embedding-reference.py`: openTSNE 1.0.4's affinities,
 * its layouts over five seeds and their measures). The bars are read from
 * the fixture.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { TSNE_KERNEL, gridRoom, perplexityNeighbors, perplexityOn } from '../assets/js/app/compute/kernels/tsne.js';
import { isOwnResult, methodOf, requiresSentence } from '../assets/js/app/compute/methods/index.js';
import { fftLengthAtLeast } from '../assets/js/numerics/fft.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { array, categorical, dense, mapping, minimalAnnData, sparse } from './helpers/anndata-store.mjs';
import { computeInline } from './helpers/compute-inline.mjs';
import { LATENT, idOf, openComputePage, plantedLatent, readElement, stepsOf } from './helpers/compute-page.mjs';
import { elementOf, resolvedMethod } from './helpers/compute-run.mjs';
import { datasetReader, readRows } from './helpers/dataset-folder.mjs';
import { EMBEDDING_REFERENCE, embeddingArray, embeddingGraph } from './helpers/embedding-reference.mjs';
import { keptShare, tsneKL } from './helpers/layout-quality.mjs';
import { pickedFolder } from './helpers/mounted-twins.mjs';

const METHOD = methodOf('tsne');
const DEFAULTS = METHOD.options.defaults();
const resolve = (options, shape = { cells: 1000, width: 8, distances: true }) => TSNE_KERNEL.resolve({ ...DEFAULTS, ...options }, shape);
/** What the method sets of the neighbors it makes first, at its options and the scope's cells. */
const ownNeighbors = (options, cells) => METHOD.inputs.find(input => input.role === 'graph').makes.sets({ ...DEFAULTS, ...options }, cells);

/** The bars of a t-SNE of `dataset` against openTSNE's over its seeds: the exact KL's mean + 2 sd, the kept share's mean − 2 sd. */
function barsOf(dataset) {
  const { klExact, keptShare: kept } = EMBEDDING_REFERENCE.datasets[dataset].tsne;
  return { kl: klExact.mean + 2 * klExact.sd, kept: kept.mean - 2 * kept.sd };
}

/**
 * A t-SNE of `latent` (`cells` rows of `width`) as a run makes it: its own
 * neighbors first, their distances linked to its affinities.
 */
function tsneOn(latent, cells, width, options = {}, shape = {}) {
  const neighbors = resolvedMethod('neighbors', ownNeighbors(options, cells), { cells, width });
  const entry = resolvedMethod('tsne', options, { cells, width, entriesMost: null, distances: true, ...shape }, {
    feeds: { graph: { method: 0, output: 'distances' } }, graph: neighbors.keys.distances,
  });
  const [, made] = computeInline([{ ...neighbors, arrays: { rep: { values: latent } } }, { ...entry, arrays: { rep: { values: latent } } }]);
  return { made, positions: elementOf(made, 'obsm', 'X_tsne').array.values };
}

test('tsne is the method whose kernel this file validates', () => {
  assert.equal(METHOD.kernel, TSNE_KERNEL);
});

test('t-SNE\'s perplexity and neighbours on few cells: lowered to a third of the other cells only where it is more than them, as openTSNE lowers it', () => {
  // openTSNE's own effective perplexity on R1's planted subsets: 25 cells take 8, 40 cells keep 30.
  for (const name of ['synthetic25', 'synthetic40', 'synthetic', 'pancreas']) {
    const { cells, tsne } = EMBEDDING_REFERENCE.datasets[name];
    assert.equal(perplexityOn(tsne.perplexity, cells), tsne.effectivePerplexity, name);
    // openTSNE reads k others, the cell itself not counted.
    assert.equal(perplexityNeighbors(tsne.perplexity, cells) - 1, tsne.k, name);
  }
  assert.equal(perplexityOn(30, 561947), 30);
  assert.equal(perplexityNeighbors(30, 561947), 91);
  assert.equal(perplexityNeighbors(12.5, 1000), 38);
  for (let cells = 2; cells < 400; cells++) {
    const perplexity = perplexityOn(50, cells);
    // Kept wherever the other cells are at least the perplexity; else a third of them, which they then hold.
    assert.ok(cells - 1 >= 50 ? perplexity === 50 : perplexity === (cells - 1) / 3, `${cells} cells: ${perplexity}`);
    assert.equal(perplexityNeighbors(50, cells), Math.min(cells, 151), `${cells} cells`);
  }
  // A perplexity under a third reads no neighbour: 0, which t-SNE refuses.
  assert.equal(perplexityOn(0.2, 1000), 0);
  // Its own neighbors, made first: three times the perplexity and the cell, under a name scanpy's t-SNE does not take.
  assert.deepEqual(ownNeighbors({}, 561947), { n_neighbors: 91, key_added: 'tsne_neighbors' });
  assert.deepEqual(ownNeighbors({ perplexity: 50 }, 100), { n_neighbors: 100, key_added: 'tsne_neighbors' });
  assert.deepEqual(ownNeighbors({}, 1), { n_neighbors: 2, key_added: 'tsne_neighbors' }, 'one cell is refused by t-SNE itself');
  assert.equal(requiresSentence(METHOD), 'Computes neighbors of its own first, and reuses them while they fit.');
});

test('tsne: its recipe records openTSNE\'s optimiser, the perplexity the cells hold, and the search of the layout\'s nearest; what it cannot compute is refused first', () => {
  const { params, seed, columns } = resolve({});
  assert.deepEqual(params, {
    perplexity: 30, perplexity_used: 30, early_exaggeration: 12, early_exaggeration_iter: 250, exaggeration: 1, n_iter: 500, learning_rate: null,
    momentum: 0.8, start_std: 1e-4, boxes_least: 50, box_width: 1, kl_every: 50, perplexity_steps: 200, perplexity_tolerance: 1e-8, dimensions: 8,
    kept_neighbors: 15, kept_exact: true,
  });
  // An exact search of the layout's nearest draws nothing; an approximate one draws from the seed.
  assert.equal(seed, null);
  assert.deepEqual(columns, {});
  const large = resolve({ random_state: 4 }, { cells: 600_000, width: 24, distances: true });
  assert.equal(large.seed, 4);
  assert.equal(large.params.kept_exact, false);
  assert.deepEqual(Object.keys(large.params).filter(key => key.startsWith('kept_')), [
    'kept_neighbors', 'kept_exact', 'kept_trees', 'kept_columns_searched', 'kept_columns_joined', 'kept_leaf_size', 'kept_rounds', 'kept_delta',
  ]);
  assert.equal(resolve({}, { cells: 25, width: 4, distances: true }).params.perplexity_used, 8);
  assert.equal(resolve({}, { cells: 40, width: 4, distances: true }).params.perplexity_used, 30);
  assert.equal(resolve({ learning_rate: 200 }).params.learning_rate, 200);
  // The grid's room is no part of the recipe: no byte depends on it.
  assert.ok(!Object.keys(params).some(key => key.includes('room') || key === 'boxes_most'));
  const refusal = (options, shape) => {
    try {
      resolve(options, shape);
    } catch (error) {
      return error instanceof KernelRefusal ? [error.code, { ...error.facts }] : error.message;
    }
    return null;
  };
  assert.deepEqual(refusal({}, { cells: 1000, width: 8, distances: false }), ['no-distances', {}]);
  assert.deepEqual(refusal({}, { cells: 1, width: 8, distances: true }), ['too-few-cells', { cells: 1 }]);
  assert.deepEqual(refusal({ perplexity: 0.2 }), ['no-neighbors-read', { perplexity: 0.2 }]);
  // Each code the kernel refuses by is worded by the method.
  for (const [code, facts] of [['no-distances', {}], ['too-few-cells', { cells: 1 }], ['no-neighbors-read', { perplexity: 0.2 }], ['tsne-grid', { boxes: 72, boxesMost: 64, iteration: 9 }]]) {
    assert.ok(typeof METHOD.refusals[code]?.(facts) === 'string' && METHOD.refusals[code](facts).length > 0, code);
  }
  assert.throws(() => resolve({ n_iter: 10, early_exaggeration_iter: 5, early_exaggeration: 0 }), /earlyExaggeration is 0/);
});

test('tsne: the grid\'s room is a rule of the cells and the iterations, never under the grid\'s fewest boxes, a length the FFT takes', () => {
  let before = 0;
  for (const cells of [2, 300, 3696, 50_000, 561_947, 2_000_000]) {
    const room = gridRoom(cells, 500);
    assert.ok(room >= 50 && room === fftLengthAtLeast(room) && room >= before, `${cells} cells: ${room}`);
    before = room;
  }
  // Over every span measured at openTSNE's 500 iterations, with room to spare (developer doc 40).
  for (const [cells, boxes] of [[3696, 125], [50_000, 192], [561_947, 216]]) assert.ok(gridRoom(cells, 500) > boxes, `${cells} cells: ${gridRoom(cells, 500)} boxes for ${boxes}`);
  assert.ok(gridRoom(561_947, 2000) > gridRoom(561_947, 500), 'more iterations spread the layout further');
  // The chain lays the grid out at the room and prices it at the span the rule expects, under the room's margin; one
  // made again is priced at the grid it needed.
  const layoutParams = shape => TSNE_KERNEL.chain(resolve({}, shape), shape).steps.find(step => step.program.id === 'tsne-layout').params;
  const suo = layoutParams({ cells: 561_947, width: 24, distances: true, entriesMost: 561_947 * 90 });
  assert.deepEqual([suo.boxesMost, suo.boxesPriced], [gridRoom(561_947, 500), 225]);
  const remade = layoutParams({ cells: 561_947, width: 24, distances: true, entriesMost: 561_947 * 90, room: { boxes: 480, remade: 1, iteration: 600 } });
  assert.deepEqual([remade.boxesMost, remade.boxesPriced], [480, 240]);
});

test('tsne: on Pancreas\'s X_pca through its own neighbors, the exact KL and the kept share are within openTSNE\'s spread over seeds; it writes scanpy\'s keys and record', async t => {
  const reader = await datasetReader(t, 'pancreas.zarr');
  if (reader === null) return;
  const reference = EMBEDDING_REFERENCE.datasets.pancreas;
  const { cells } = reference;
  const width = reference.latent.columns;
  const latent = await readRows(reader, reference.latent.key, cells, width);
  const { made, positions } = tsneOn(latent, cells, width);
  const bars = barsOf('pancreas');
  const kl = tsneKL(embeddingGraph(reference.tsne.P), positions, 2);
  const kept = keptShare(embeddingArray(reference.latentNeighbors), EMBEDDING_REFERENCE.keptShare.neighbors, positions, 2);
  assert.ok(kl <= bars.kl, `exact KL ${kl} over the bar ${bars.kl}`);
  assert.ok(kept >= bars.kept, `kept share ${kept} under the bar ${bars.kept}`);
  // The summary's kept share is the same measure, of its own neighbors and its own search of the layout.
  assert.ok(Math.abs(made.summary.kept_share - kept) < 1e-3, `the summary's ${made.summary.kept_share} against ${kept}`);
  const { summary } = made;
  assert.deepEqual([summary.cells, summary.iterations, summary.perplexity, summary.non_finite, summary.cells_few_neighbors, summary.cells_tied_nearest, summary.grid_remade, summary.perplexity_lowered], [cells, 750, 30, 0, 0, 0, 0, false]);
  assert.deepEqual(summary.kl_iterations, Array.from({ length: 15 }, (_, at) => 50 * (at + 1)));
  assert.equal(summary.kl_by_iteration.at(-1), summary.kl);
  // The estimate near the exact divergence, and falling once the exaggeration ends.
  assert.ok(Math.abs(summary.kl - kl) < 0.02, `the estimate ${summary.kl} against the exact ${kl}`);
  assert.ok(summary.kl_by_iteration.slice(5).every((value, at, after) => at === 0 || value <= after[at - 1]));
  assert.deepEqual(METHOD.notes(summary), []);
  assert.deepEqual(made.elements.map(element => [element.slot, element.key, element.role]), [['obsm', 'X_tsne', 'final'], ['uns', 'tsne', 'final']]);
  // scanpy's record, but for the machine's threads (n_jobs).
  assert.deepEqual(elementOf(made, 'uns', 'tsne').value, { params: { perplexity: 30, early_exaggeration: 12, learning_rate: 'auto', metric: 'euclidean', use_rep: 'X_latent' } });
});

test('tsne: a layout that outgrows its grid\'s room is refused, and made again with room for twice the boxes it needed until it fits, to the same bytes', () => {
  const reference = EMBEDDING_REFERENCE.datasets.synthetic;
  const latent = embeddingArray(reference.latent);
  const { cells } = reference;
  const width = latent.length / cells;
  // A learning rate far over the cells spreads the layout past the rule's room within a few iterations, and on.
  const options = { learning_rate: 20_000, early_exaggeration_iter: 20, n_iter: 40 };
  /** The run's loop (`run.js`): made again on the room its kernel says, until it is refused no more. */
  const refusals = [];
  let shape = { cells };
  let made = null;
  while (made === null) {
    try {
      made = tsneOn(latent, cells, width, options, shape.room === undefined ? {} : { room: shape.room });
    } catch (error) {
      assert.ok(error instanceof KernelRefusal && error.code === 'tsne-grid', String(error));
      refusals.push({ ...error.facts });
      const { boxes, boxesMost, iteration } = error.facts;
      assert.ok(boxes > boxesMost, `${boxes} boxes needed, room for ${boxesMost}`);
      assert.equal(boxesMost, shape.room?.boxes ?? gridRoom(cells, options.n_iter));
      shape = TSNE_KERNEL.roomFor(error, shape);
      assert.deepEqual(shape.room, { boxes: fftLengthAtLeast(2 * boxes), remade: refusals.length, iteration });
    }
  }
  assert.ok(refusals.length >= 1);
  // Each time it is refused, at a later iteration than before: the loop ends.
  assert.ok(refusals.every((each, at) => at === 0 || each.iteration > refusals[at - 1].iteration), JSON.stringify(refusals));
  assert.equal(made.made.summary.grid_remade, refusals.length);
  // The summary's count is said in a note of its own: one more than the same layout made once.
  assert.equal(METHOD.notes(made.made.summary).length, METHOD.notes({ ...made.made.summary, grid_remade: 0 }).length + 1);
  const roomy = tsneOn(latent, cells, width, options, { room: { boxes: 4 * made.made.summary.grid_boxes, remade: 0, iteration: -1 } }).positions;
  assert.deepEqual(Array.from(new Uint32Array(made.positions.buffer)), Array.from(new Uint32Array(roomy.buffer)), 'no byte depends on the room');
  // A refusal of anything else, or one no later than the last, is the run's to say.
  const last = new KernelRefusal('tsne-grid', refusals.at(-1));
  assert.equal(TSNE_KERNEL.roomFor(new KernelRefusal('too-few-cells', { cells: 1 }), { cells }), null);
  assert.equal(TSNE_KERNEL.roomFor(last, shape), null);
});

test('tsne: its lines call scanpy\'s tl.tsne with the closest settings and say what differs', () => {
  const lines = METHOD.code({ ...DEFAULTS, perplexity_used: 30 }, { rep: { key: 'X_pca', columns: [0, 30] } }).split('\n');
  assert.equal(lines.at(-1), 'sc.tl.tsne(adata, use_rep="X_pca", n_pcs=30, perplexity=30, early_exaggeration=12, learning_rate="auto", random_state=0)');
  // Before the call, a comment of what differs: the iterations this one ran, and the neighbors it read.
  assert.ok(lines[0].startsWith('#') && lines[0].includes('750') && lines[0].includes('tsne_neighbors'));
  assert.match(METHOD.code({ ...DEFAULTS, learning_rate: 800, key_added: 'X_mine' }), /learning_rate=800, random_state=0, key_added="X_mine"\)$/);
});

/** Each planted cell's `k` nearest others by distance (ties to the smaller cell), as a neighbors result's distances hold them. */
function nearestOf(latent, n, width, k) {
  const indptr = new Int32Array(n + 1);
  const indices = new Int32Array(n * k);
  const data = new Float32Array(n * k);
  const order = Array.from({ length: n }, (_, j) => j);
  for (let i = 0; i < n; i++) {
    const distance = order.map(j => {
      let sum = 0;
      for (let c = 0; c < width; c++) {
        const difference = latent[i * width + c] - latent[j * width + c];
        sum += difference * difference;
      }
      return Math.sqrt(sum);
    });
    order.filter(j => j !== i).sort((a, b) => distance[a] - distance[b] || a - b).slice(0, k).forEach((j, at) => {
      indices[i * k + at] = j;
      data[i * k + at] = distance[j];
    });
    indptr[i + 1] = (i + 1) * k;
  }
  return { indptr, indices, data };
}

/** A value of an `uns` record as a store holds it: a mapping of strings, numbers and mappings. */
function unsNode(value) {
  if (typeof value === 'string') return array([value], { dtype: '|O', shape: [], attrs: { 'encoding-type': 'string', 'encoding-version': '0.2.0' } });
  if (typeof value === 'number') return array(Float64Array.of(value), { dtype: '<f8', shape: [], attrs: { 'encoding-type': 'numeric-scalar', 'encoding-version': '0.2.0' } });
  return mapping(Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, unsNode(entry)])));
}

/**
 * The planted dataset as saved after t-SNE ran on it: t-SNE's own neighbors
 * at `options` (of its latent, on every cell), each element as the
 * neighbors kernel makes it (its graphs and its record, which a saved copy
 * writes as they are), beside its latent space and a second one (`X_pca`).
 */
function savedWithOwnNeighbors(n, options = {}) {
  const latent = plantedLatent({ n });
  const entry = resolvedMethod('neighbors', ownNeighbors(options, n), { cells: n, width: LATENT.width });
  const [made] = computeInline([{ ...entry, inputs: { ...entry.inputs, rep: { key: LATENT.key, columns: null } }, arrays: { rep: { values: latent } } }]);
  const graphOf = key => {
    const { indptr, indices, data, shape } = elementOf(made, 'obsp', key).sparse;
    return { indptr, indices: indices.subarray(0, indptr[n]), data: data.subarray(0, indptr[n]), shape };
  };
  const distances = graphOf('tsne_neighbors_distances');
  const tree = minimalAnnData({
    nObs: n,
    obs: { cell_type: categorical(Int8Array.from({ length: n }, (_, cell) => cell % 4), ['alpha', 'beta', 'gamma', 'delta']) },
    obsm: mapping({
      X_umap_2d: dense(Float32Array.from({ length: n * 2 }, (_, at) => latent[(at >> 1) * LATENT.width + (at & 1)]), [n, 2]),
      [LATENT.key]: dense(latent, [n, LATENT.width]),
      X_pca: dense(latent.slice(), [n, LATENT.width]),
    }),
    extra: {
      obsp: mapping({ tsne_neighbors_distances: sparse(distances), tsne_neighbors_connectivities: sparse(graphOf('tsne_neighbors_connectivities')) }),
      uns: mapping({ tsne_neighbors: unsNode(elementOf(made, 'uns', 'tsne_neighbors').value) }),
    },
  });
  return { source: pickedFolder(tree, 'planted.zarr'), distances: { indptr: distances.indptr, indices: distances.indices, data: distances.data } };
}

/** The layout's options a page's runs here take: few iterations, so each run is short. */
const SHORT = Object.freeze({ early_exaggeration_iter: 10, n_iter: 20 });

test('tsne on a page: its own neighbors made first, read again while only the layout changes, made again when the perplexity does', async t => {
  const page = await openComputePage(t);
  const { n } = page;
  const first = await page.act('compute.tsne', { ...SHORT });
  await page.compute.queue.whenIdle();
  assert.deepEqual(stepsOf(page.history).map(([label]) => label.split(':')[0]), ['Computed neighbors (91 neighbors)', 'Computed t-SNE at perplexity 30']);
  assert.deepEqual(first.arrays, [{ slot: 'obsm', key: 'X_tsne' }, { slot: 'uns', key: 'tsne' }]);
  const neighbors = idOf(page, 'obsp/tsne_neighbors_distances');
  assert.equal(idOf(page, 'uns/tsne_neighbors'), neighbors);
  const positions = (await readElement(page, first.result, 'obsm', 'X_tsne')).parts.values;
  assert.equal(positions.length, n * 2);
  assert.ok(positions.every(Number.isFinite));
  // What an agent reads of it: the final divergence and the share of each cell's nearest kept, as numbers, and the
  // divergence by iteration as its plot's table; the details draw that list in the plot, not again among the numbers.
  const read = await page.act('compute.result', { result: 'obsm/X_tsne' });
  assert.ok(read.summary.kl > 0 && Number.isFinite(read.summary.kl), 'its final KL divergence');
  assert.ok(read.summary.kept_share > 0 && read.summary.kept_share <= 1, 'its kept share');
  const byIteration = read.tables.find(table => table.id === 'by-iteration');
  assert.deepEqual(byIteration.columns, ['iteration', 'kl_by_iteration']);
  assert.deepEqual(byIteration.rows.map(row => row[0]), read.summary.kl_iterations);
  assert.equal(byIteration.rows.at(-1)[1], read.summary.kl_by_iteration.at(-1));
  const shown = page.compute.result('obsm/X_tsne');
  assert.deepEqual(shown.summaryRows.filter(row => Array.isArray(row.value)), [], 'no list of its own beside the plot that draws it');
  assert.ok(shown.summaryRows.some(row => row.key === 'kl'));

  // Only the layout's options changed: its own neighbors are read again, no neighbors step is made.
  const again = await page.act('compute.tsne', { ...SHORT, n_iter: 25, if_exists: 'keep' });
  await page.compute.queue.whenIdle();
  assert.equal(stepsOf(page.history).length, 3);
  assert.equal(idOf(page, 'obsp/tsne_neighbors_distances'), neighbors);
  assert.equal(again.iterations, 35);

  // Another perplexity reads other neighbors: made again under the same name, in place of the first.
  await page.act('compute.tsne', { ...SHORT, perplexity: 10 });
  await page.compute.queue.whenIdle();
  const labels = stepsOf(page.history).map(([label]) => label.split(':')[0]);
  assert.deepEqual(labels.slice(3), ['Computed neighbors (31 neighbors)', 'Computed t-SNE at perplexity 10']);
  assert.notEqual(idOf(page, 'obsp/tsne_neighbors_distances'), neighbors);
});

test('tsne on a page with no graph mapped: its own neighbors never become the dataset\'s graph, so a UMAP after it makes neighbors of its own default', async t => {
  const page = await openComputePage(t);
  assert.equal(page.state.getDataMapping().knn, null);
  const made = await page.act('compute.tsne', { ...SHORT });
  await page.compute.queue.whenIdle();
  const own = page.computed.value().results.find(result => result.method === 'neighbors');
  assert.equal(isOwnResult(own), true);
  assert.equal(isOwnResult(page.computed.value().results.find(result => result.id === made.result)), false);
  assert.equal(page.state.getDataMapping().knn, null, 't-SNE\'s neighbors are not the dataset\'s graph');
  // Offered as any graph is: a person may still use it.
  const row = { elements: own.elements.map(element => ({ ...element, lands: element.structure === 'obsp.connectivities' ? 'graph' : null })) };
  assert.ok(page.compute.showActions(row).some(action => action.label === 'Use as graph' && action.params.knn === 'tsne_neighbors_connectivities'));
  await page.act('compute.umap', { maxiter: 5 });
  await page.compute.queue.whenIdle();
  assert.deepEqual(stepsOf(page.history).map(([label]) => label.split(':')[0]).slice(2), ['Computed neighbors (15 neighbors)', 'Computed UMAP in 2D']);
  assert.equal(page.state.getDataMapping().knn, 'connectivities');
  const umap = page.computed.value().results.find(result => result.method === 'umap');
  assert.equal(umap.recipe.inputs.find(input => input.role === 'graph').key, 'connectivities');
});

test('tsne on a page: the file\'s own tsne_neighbors are read as stored, a graph with no distances is refused in its words, and a layout past its grid is made again by the run', async t => {
  const n = 240;
  const { source, distances } = savedWithOwnNeighbors(n);
  const page = await openComputePage(t, { source });
  const outcome = await page.act('compute.tsne', { ...SHORT });
  await page.compute.queue.whenIdle();
  // Its own neighbors are the file's: no neighbors step, the stored distances read as they are.
  assert.deepEqual(stepsOf(page.history).map(([label]) => label.split(':')[0]), ['Computed t-SNE at perplexity 30']);
  const result = page.computed.value().results.find(each => each.id === outcome.result);
  const graph = result.recipe.inputs.find(input => input.role === 'graph');
  assert.deepEqual([graph.key, graph.from], ['tsne_neighbors_distances', { file: 'planted' }]);
  // The same bytes as the kernel's on the stored distances.
  const latent = plantedLatent({ n });
  const entry = resolvedMethod('tsne', SHORT, { cells: n, width: LATENT.width, entriesMost: distances.indices.length, distances: true }, { graph: 'tsne_neighbors_distances' });
  const [direct] = computeInline([{ ...entry, arrays: { graph: distances, rep: { values: latent } } }]);
  const stored = (await readElement(page, outcome.result, 'obsm', 'X_tsne')).parts.values;
  assert.deepEqual(Array.from(stored), Array.from(elementOf(direct, 'obsm', 'X_tsne').array.values));

  // Connectivities with no distances beside them hold none to compute affinities from.
  const graphOnly = await openComputePage(t, { dataset: { graph: true } });
  // Refused by its kernel's code, in the method's own words for it.
  await assert.rejects(graphOnly.act('compute.tsne', { ...SHORT, graph: 'connectivities' }), error => error.message === METHOD.refusals['no-distances']({}));

  // A learning rate far over the cells spreads the layout past the rule's room: the run makes it again with more.
  const spread = await page.act('compute.tsne', { learning_rate: 20_000, early_exaggeration_iter: 20, n_iter: 40, key_added: 'X_spread' });
  await page.compute.queue.whenIdle();
  assert.ok(spread.grid_remade >= 1, `made again ${spread.grid_remade} times`);
  const once = entry => computeInline([{ ...entry, arrays: { graph: distances, rep: { values: latent } } }])[0];
  const options = { learning_rate: 20_000, early_exaggeration_iter: 20, n_iter: 40 };
  const roomy = once(resolvedMethod('tsne', options, { cells: n, width: LATENT.width, entriesMost: distances.indices.length, distances: true, room: { boxes: 1000, remade: 0, iteration: -1 } }, { graph: 'tsne_neighbors_distances' }));
  const made = (await readElement(page, spread.result, 'obsm', 'X_spread')).parts.values;
  assert.deepEqual(Array.from(made), Array.from(elementOf(roomy, 'obsm', 'X_tsne').array.values), 'the same bytes as one laid out with room enough');
});

test('tsne on a copy saved after it ran: its own neighbors are read again where made as asked; another perplexity, latent, scope or seed is refused, the file\'s name never replaced', async t => {
  const n = 240;
  const { source } = savedWithOwnNeighbors(n);
  const page = await openComputePage(t, { source });
  // As asked: the saved neighbors are read, nothing is made first.
  await page.act('compute.tsne', { ...SHORT });
  await page.compute.queue.whenIdle();
  assert.equal(stepsOf(page.history).length, 1);
  assert.ok(!page.computed.value().results.some(result => result.method === 'neighbors'));
  // Each option the saved neighbors were made at, asked otherwise: refused before anything is computed, the file's key kept.
  const field = page.state.obsData.fields.find(each => (each._originalKey ?? each.key) === 'cell_type');
  Object.assign(field, { categories: ['alpha', 'beta', 'gamma', 'delta'], codes: Int8Array.from({ length: n }, (_, cell) => cell % 4), loaded: true });
  for (const asked of [{ perplexity: 10 }, { use_rep: 'X_pca' }, { n_pcs: 4 }, { cells: { field: 'cell_type', categories: ['alpha', 'beta'] } }]) {
    await assert.rejects(page.act('compute.tsne', { ...SHORT, ...asked }), error => error.code === 'unusable', JSON.stringify(asked));
    await page.compute.queue.whenIdle();
    assert.equal(stepsOf(page.history).length, 1, JSON.stringify(asked));
    assert.ok(!page.computed.value().results.some(result => result.method === 'neighbors'), JSON.stringify(asked));
  }
  // Named outright, the same neighbors are read as they are at another perplexity.
  await page.act('compute.tsne', { ...SHORT, perplexity: 10, graph: 'tsne_neighbors_connectivities' });
  await page.compute.queue.whenIdle();
  assert.equal(stepsOf(page.history).length, 2);
});

test('tsne: the cells whose perplexity is out of reach are counted by why: fewer neighbors than it asks, or more tied at their nearest (copies, a perplexity under 1)', () => {
  const run = (latent, cells, width, options, graph = null) => {
    if (graph === null) return tsneOn(latent, cells, width, { ...SHORT, ...options }).made.summary;
    const entry = resolvedMethod('tsne', { ...SHORT, ...options }, { cells, width, entriesMost: graph.indices.length, distances: true }, { graph: 'mine' });
    return computeInline([{ ...entry, arrays: { graph, rep: { values: latent } } }])[0].summary;
  };
  const latent = plantedLatent({ n: 120 });
  // A graph of 5 neighbors a cell, at a perplexity of 10: fewer neighbors than it asks, every cell.
  const few = run(latent, 120, LATENT.width, { perplexity: 10 }, nearestOf(latent, 120, LATENT.width, 5));
  assert.deepEqual([few.cells_few_neighbors, few.cells_tied_nearest, few.perplexity_lowered], [120, 0, false]);
  // 40 cells, 20 of them copies of one: each copy has 19 twins at its nearest distance, more than a perplexity of 10
  // (and a cell whose nearest is the copied place has all 20 tied there).
  const copies = Float32Array.from(plantedLatent({ n: 40 }));
  for (let cell = 1; cell < 20; cell++) copies.copyWithin(cell * LATENT.width, 0, LATENT.width);
  const tied = run(copies, 40, LATENT.width, { perplexity: 10 });
  assert.deepEqual([tied.cells_few_neighbors, tied.perplexity, tied.perplexity_lowered], [0, 10, false]);
  assert.ok(tied.cells_tied_nearest >= 20 && tied.cells_tied_nearest < 40, `${tied.cells_tied_nearest} cells tied`);
  // 3 cells at 30: lowered to two thirds, under 1, which no entropy reaches.
  const three = run(plantedLatent({ n: 3 }), 3, LATENT.width, {});
  assert.deepEqual([three.perplexity, three.perplexity_lowered, three.cells_few_neighbors, three.cells_tied_nearest], [2 / 3, true, 0, 3]);
  // Each count, and the lowered perplexity, is said in a note of its own.
  for (const summary of [few, tied, three]) {
    const said = [summary.perplexity_lowered, summary.cells_few_neighbors > 0, summary.cells_tied_nearest > 0].filter(Boolean).length;
    assert.equal(METHOD.notes(summary).length, said);
  }
});

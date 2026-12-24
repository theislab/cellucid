/**
 * The method `draw-graph` (`assets/js/app/compute/methods/draw-graph.js`,
 * `kernels/draw-graph.js`), scanpy's `tl.draw_graph(layout='fa')`, held to
 * `fa2_modified` (scanpy's ForceAtlas2) and to what scanpy writes. The
 * layout program is held by `numerics-forceatlas2`, the starts by
 * `numerics-umap`; this file holds the method:
 *
 * - what its recipe records, and what it refuses before anything is read;
 * - its principal-component start is the references' start (the latent's
 *   first two components in its own units) to the float32 it is kept as;
 * - the bar (developer doc 40, ForceAtlas2): on Pancreas's stored graph
 *   (skipped where `cellucid-datasets` is not checked out), from that
 *   start, at its default θ, the share of each cell's 15 nearest latent
 *   neighbours its layout keeps is no lower than `fa2_modified`'s with the
 *   exact repulsion, from the references' five jittered starts, less two of
 *   their standard deviations, read from `forceatlas2.json`
 *   (`exact.jittered`). The planted set's 300 cells are too few to bar a
 *   run's share against its references', so it holds the start and what a
 *   run writes;
 * - scanpy's keys and record in 2 and 3 dimensions, its summary and notes,
 *   a cell whose start is not finite, a PAGA start, its lines and its
 *   refusal's words.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { DRAW_GRAPH_KERNEL } from '../assets/js/app/compute/kernels/draw-graph.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { exampleGraph } from '../assets/js/numerics/programs/graph-input.js';
import { LATENT_START } from '../assets/js/numerics/programs/latent-start.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { computeInline } from './helpers/compute-inline.mjs';
import { elementOf, resolvedMethod } from './helpers/compute-run.mjs';
import { datasetReader, readGraph, readRows } from './helpers/dataset-folder.mjs';
import { EMBEDDING_REFERENCE, FORCEATLAS2_REFERENCE, embeddingArray, embeddingGraph } from './helpers/embedding-reference.mjs';
import { keptShare } from './helpers/layout-quality.mjs';

const METHOD = methodOf('draw-graph');
const DEFAULTS = METHOD.options.defaults();
const resolve = (options, shape = { cells: 1000, width: 8 }) => DRAW_GRAPH_KERNEL.resolve({ ...DEFAULTS, ...options }, shape);
/** The neighbours a layout keeps are counted at, as the references count them. */
const K = 15;

/** The exact-run bar of a dataset (`forceatlas2.json`): the exact runs' kept share from jittered starts, less two sd. */
function barOf(name) {
  const { mean, sd } = FORCEATLAS2_REFERENCE.datasets[name].exact.jittered.keptShare;
  return mean - 2 * sd;
}

/** The method on `latent` (`width` columns a cell) and `graph`, at `options`, through its whole chain. */
function drawn(latent, width, graph, options = {}) {
  const cells = latent.length / width;
  const entry = resolvedMethod('draw-graph', options, { cells, width, entriesMost: graph.indices.length });
  const [made] = computeInline([{ ...entry, arrays: { graph, rep: { values: latent } } }]);
  return made;
}

/** The layout a run made, its key by its dimensions. */
const layoutOf = (made, dim = 2) => elementOf(made, 'obsm', dim === 3 ? 'X_draw_graph_fa_3d' : 'X_draw_graph_fa').array.values;

/**
 * The app's principal-component start of `latent` (`width` columns a cell)
 * is the start of the references' dataset `name`, to the float32 both are
 * kept as.
 */
function assertReferenceStart(name, latent, width) {
  const start = runInline(LATENT_START, { params: { d: width, dim: 2, least: 2 }, inputs: { latent } }).outputs.start;
  const theirs = embeddingArray(FORCEATLAS2_REFERENCE.datasets[name].start.values);
  let most = 0;
  let size = 0;
  for (let t = 0; t < theirs.length; t++) {
    most = Math.max(most, Math.abs(start[t] - theirs[t]));
    size = Math.max(size, Math.abs(theirs[t]));
  }
  assert.ok(most <= 4 * 2 ** -24 * size, `${name}: the start is ${most} from the references' (largest value ${size})`);
}

test('draw-graph is the method whose kernel this file validates', () => {
  assert.equal(METHOD.kernel, DRAW_GRAPH_KERNEL);
});

test('draw-graph: its recipe records the forces, θ, the tree and the start, and refuses what the programs cannot compute', () => {
  const { params, seed, columns } = resolve({ random_state: 4 });
  assert.deepEqual(params, {
    n_components: 2, init_pos: 'pca', maxiter: 500, scaling_ratio: 2, gravity: 1, theta: 0.7, tolerance: 1, tree_levels: 16, tree_leaf_points: 16, dimensions: 8,
  });
  assert.equal(seed, 4);
  assert.deepEqual(columns, {});
  assert.equal(resolve({ n_components: 3 }).params.tree_levels, 10, 'the octree\'s depth in 3D');
  const spectral = resolve({ init_pos: 'spectral' }).params;
  assert.deepEqual([spectral.start_block, spectral.start_degree, spectral.start_rounds, spectral.start_small_segment], [8, 20, 10, 160]);
  const paga = resolve({ init_pos: 'paga', n_components: 3 }).params;
  assert.deepEqual([paga.paga_iterations, paga.paga_threshold, paga.dimensions], [500, 0.01, undefined]);
  assert.throws(() => resolve({ init_pos: 'random' }), { code: 'layout-start-unknown' });
  assert.throws(() => resolve({ n_components: 4 }), { code: 'forceatlas2-dimensions' });
  assert.throws(() => resolve({ maxiter: 0 }), { code: 'forceatlas2-iterations' });
  assert.throws(() => resolve({ scaling_ratio: 0 }), { code: 'forceatlas2-scaling' });
  assert.throws(() => resolve({ theta: -1 }), { code: 'forceatlas2-theta' });
  // The forces scanpy fixes are options with scanpy's values; θ's default is this method's (developer doc 40, ForceAtlas2).
  assert.deepEqual([DEFAULTS.scaling_ratio, DEFAULTS.gravity, DEFAULTS.theta, DEFAULTS.maxiter], [2, 1, 0.7, 500]);
});

test('draw-graph: on the planted set its start is the references\' and its layout places every cell', () => {
  const dataset = EMBEDDING_REFERENCE.datasets.synthetic;
  const latent = embeddingArray(dataset.latent);
  const width = dataset.latent.shape[1];
  assertReferenceStart('synthetic', latent, width);
  const made = drawn(latent, width, embeddingGraph(dataset.graph.connectivities));
  assert.equal(made.summary.cells, dataset.cells);
  assert.equal(made.summary.iterations, FORCEATLAS2_REFERENCE.datasets.synthetic.iterations, 'the references\' iterations are the default');
  assert.ok(layoutOf(made).every(Number.isFinite));
});

test('draw-graph: on Pancreas\'s stored graph, from the references\' start, it keeps the latent\'s neighbours to the exact-run bar, and writes scanpy\'s keys and record', async t => {
  const reader = await datasetReader(t, 'pancreas.zarr');
  if (reader === null) return;
  const dataset = EMBEDDING_REFERENCE.datasets.pancreas;
  const { cells } = dataset;
  const width = dataset.latent.columns;
  const latent = await readRows(reader, dataset.latent.key, cells, width);
  const graph = await readGraph(reader, FORCEATLAS2_REFERENCE.datasets.pancreas.graph.key);
  assertReferenceStart('pancreas', latent, width);
  const made = drawn(latent, width, graph);
  const reference = FORCEATLAS2_REFERENCE.datasets.pancreas;
  assert.equal(made.summary.iterations, reference.iterations, 'the references\' iterations are the default');
  const share = keptShare(embeddingArray(dataset.latentNeighbors), K, layoutOf(made), 2);
  t.diagnostic(`kept share ${share}, bar ${barOf('pancreas')}`);
  assert.ok(share >= barOf('pancreas'), `kept share ${share} against the bar ${barOf('pancreas')} (fa2_modified exact ${reference.exact.keptShare}, at θ 1.2 ${reference.keptShare})`);
  // scanpy's keys and record (`tl.draw_graph`: uns['draw_graph'] = {params: {layout, random_state}}).
  assert.deepEqual(made.elements.map(element => [element.slot, element.key, element.role]), [['obsm', 'X_draw_graph_fa', 'final'], ['uns', 'draw_graph', 'final']]);
  assert.deepEqual(elementOf(made, 'uns', 'draw_graph').value, { params: { layout: 'fa', random_state: 0 } });
  const { array } = elementOf(made, 'obsm', 'X_draw_graph_fa');
  assert.deepEqual(array.shape, [cells, 2]);
  assert.ok(array.values instanceof Float32Array && array.values.every(Number.isFinite));
  // Its summary: the movement by iteration falls, and the last is the summary's movement.
  const { movement_by_iteration: moved, movement_iterations: at, ...summary } = made.summary;
  assert.deepEqual({ ...summary, movement: null }, { cells, iterations: 500, dimensions: 2, non_finite: 0, movement: null });
  // Every tenth iteration's movement and the last's: fifty numbers, the last the summary's movement.
  assert.deepEqual(at, Array.from({ length: 50 }, (_, index) => 10 * (index + 1)));
  assert.equal(moved.length, 50);
  assert.equal(summary.movement, moved[49]);
  assert.ok(moved[49] < moved[0] / 10, `the layout settles: ${moved[0]} at iteration 10, ${moved[49]} at the last`);
  assert.deepEqual(METHOD.notes(made.summary), []);
});

test('draw-graph: in three dimensions a result of its own name, a name given is the key of both, and a seed other than 0 is recorded', () => {
  const rng = makeStream(3);
  const graph = exampleGraph(rng, { n: 200, groups: 3, degree: 6 });
  const latent = Float32Array.from({ length: 200 * 5 }, () => rng.unit() * 4 - 2);
  const deep = drawn(latent, 5, graph, { n_components: 3, maxiter: 40 });
  assert.deepEqual(deep.elements.map(element => [element.slot, element.key]), [['obsm', 'X_draw_graph_fa_3d'], ['uns', 'draw_graph_3d']]);
  assert.deepEqual(elementOf(deep, 'obsm', 'X_draw_graph_fa_3d').array.shape, [200, 3]);
  assert.equal(deep.summary.dimensions, 3);
  const named = drawn(latent, 5, { ...graph, diagonal: new Float32Array(200) }, { key_added: 'X_mine', init_pos: 'spectral', random_state: 7, maxiter: 40 });
  assert.deepEqual(named.elements.map(element => [element.slot, element.key]), [['obsm', 'X_mine'], ['uns', 'X_mine']]);
  assert.deepEqual(elementOf(named, 'uns', 'X_mine').value, { params: { layout: 'fa', random_state: 7 } });
  assert.equal(typeof named.summary.start_residual, 'number', 'a spectral start says its solve');
});

test('draw-graph: a cell whose latent row is not finite has no position and moves no other; the summary and a note say so', () => {
  const rng = makeStream(5);
  const graph = exampleGraph(rng, { n: 300, groups: 3, degree: 5 });
  const latent = Float32Array.from({ length: 300 * 4 }, () => rng.unit() * 4 - 2);
  latent[3 * 4] = NaN;
  latent[250 * 4 + 2] = Infinity;
  const made = drawn(latent, 4, graph, { maxiter: 30 });
  const values = layoutOf(made);
  for (let cell = 0; cell < 300; cell++) {
    const placed = [values[2 * cell], values[2 * cell + 1]];
    if (cell === 3 || cell === 250) assert.ok(placed.every(Number.isNaN), `cell ${cell} is a row of NaN`);
    else assert.ok(placed.every(Number.isFinite), `cell ${cell} is placed`);
  }
  assert.equal(made.summary.non_finite, 2);
  assert.equal(made.summary.cells, 298);
  // The cells with no start are a note of their own, which counts them; a layout still moving after thirty
  // iterations is another.
  const notes = METHOD.notes(made.summary);
  assert.equal(notes.length, METHOD.notes({ ...made.summary, non_finite: 0 }).length + 1, 'the cells with no start are noted');
  assert.ok(notes.some(note => note.startsWith('2 cells ')), 'the note counts them');
  assert.ok(made.summary.movement > 0.01);
  assert.equal(notes.length, METHOD.notes({ ...made.summary, movement: 0 }).length + 1, 'the movement left is noted');
});

test('draw-graph: a PAGA start in 2 and 3 dimensions writes a layout of every cell and says how it started', () => {
  const cells = 300;
  const groups = 5;
  const graph = exampleGraph(makeStream(2), { n: cells, groups, degree: 5 });
  const codes = Int32Array.from({ length: cells }, (_, cell) => (cell === 7 ? -1 : cell % groups));
  const record = {
    codes,
    edgeA: Uint32Array.from({ length: groups - 1 }, (_, at) => at),
    edgeB: Uint32Array.from({ length: groups - 1 }, (_, at) => at + 1),
    edgeW: Float32Array.from({ length: groups - 1 }, (_, at) => 0.2 + 0.1 * at),
  };
  for (const [dim, pos] of [[2, Float64Array.of(0, 0, 3, 0, 6, 1, 9, 3, 12, 6)], [3, null]]) {
    const shape = { cells, entriesMost: graph.indices.length, result: { roles: ['paga'], abstractions: { paga: { groups, edges: groups - 1, dimensions: pos === null ? null : 2 } } } };
    const entry = resolvedMethod('draw-graph', { init_pos: 'paga', n_components: dim, maxiter: 40 }, shape);
    const [made] = computeInline([{ ...entry, arrays: { graph, paga: { ...record, ...(pos === null ? {} : { pos }) } } }]);
    assert.ok(layoutOf(made, dim).every(Number.isFinite), `${dim}D: every cell placed`);
    assert.deepEqual(
      { groups: made.summary.start_groups, ungrouped: made.summary.start_ungrouped, laid: made.summary.start_laid_out },
      { groups, ungrouped: 1, laid: pos === null },
    );
    // The cell in no group is a note, which counts it.
    const notes = METHOD.notes(made.summary);
    assert.equal(notes.length, METHOD.notes({ ...made.summary, start_ungrouped: 0 }).length + 1, `${dim}D: the cell in no group is noted`);
    assert.ok(notes.some(note => note.startsWith('1 cell ')), `${dim}D: the note counts it`);
  }
});

test('draw-graph: its lines call scanpy\'s draw_graph from the start it ran from, and say what scanpy fixes', () => {
  const lines = METHOD.code(DEFAULTS);
  assert.ok(lines.includes('adata.obsm["X_draw_graph_start"] = latent @ vectors'), lines);
  assert.ok(lines.includes('sc.tl.draw_graph(adata, layout="fa", init_pos="X_draw_graph_start", maxiter=500, random_state=0)'), lines);
  // A force that differs from the one scanpy's call fixes is one comment line, naming scanpy's value and this one's;
  // at scanpy's own forces there is none.
  const comments = code => code.split('\n').filter(line => line.startsWith('#'));
  const added = comments(lines).filter(line => !comments(METHOD.code({ ...DEFAULTS, theta: 1.2 })).includes(line));
  assert.equal(added.length, 1, lines);
  assert.ok(added[0].includes('barnesHutTheta=1.2') && added[0].includes('theta=0.7'), added[0]);
  const deep = METHOD.code({ ...DEFAULTS, n_components: 3 });
  assert.ok(deep.includes('key_added_ext="fa_3d"') && deep.includes('adata.uns["draw_graph_3d"] = adata.uns.pop("draw_graph")'), deep);
  const paga = METHOD.code({ ...DEFAULTS, init_pos: 'paga', init_paga: 'uns/paga_2', n_components: 3 });
  assert.ok(paga.includes('adata.uns["paga"] = adata.uns["paga_2"]') && paga.includes('init_pos="paga"'), 'scanpy\'s PAGA start, in its 2 dimensions');
  const named = METHOD.code({ ...DEFAULTS, key_added: 'mine', init_pos: 'spectral' });
  assert.ok(named.includes('spectral_layout(') && named.includes('key_added_ext="mine"') && named.includes('adata.obsm["mine"] = adata.obsm.pop("X_draw_graph_mine")') && named.includes('adata.uns["mine"] = adata.uns.pop("draw_graph")'), named);
});

test('draw-graph: forces past what a number holds are refused in words that say the iteration', () => {
  // The program counts its iterations from 0; the words count them from 1, and name the option to lower.
  const words = refusalSentence(METHOD, new KernelRefusal('forces-past-double', { iteration: 41 }));
  assert.ok(/\b42\b/.test(words) && !/\b41\b/.test(words), words);
  assert.ok(words.toLowerCase().includes(METHOD.options.entry('scaling_ratio').label.toLowerCase()), words);
});

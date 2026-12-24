/**
 * The method `bbknn` (`assets/js/app/compute/methods/bbknn.js`,
 * `kernels/bbknn.js`), held to the Python package bbknn (1.6.0, its exact
 * search `computation="cKDTree"`): each cell's neighbours in every batch,
 * the weights of the graph and the edges left after trimming, on a planted
 * set, on a batch beside one of just as many cells as are asked of it, and on
 * the Pancreas's components with planted batches; and, in a batch large enough to be searched in partitions, to every pair of cells
 * compared here. The programs it runs are compared across executors by
 * `numerics-programs.test.mjs`.
 *
 * bbknn takes any of several cells at one distance where its list ends among
 * them; ours takes the smaller. So a list is compared by its distances, and
 * by its cells where the two agree; the graph wherever both cells' lists do.
 *
 * References: `tests/fixtures/compute/integration-reference/`
 * (`scripts/generate-integration-reference.py`).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { BBKNN } from '../assets/js/app/compute/methods/bbknn.js';
import { refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { exampleLatent } from '../assets/js/numerics/programs/neighbor-exact.js';
import { SHARE_WANTED } from '../assets/js/numerics/programs/set-search.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { computeInline } from './helpers/compute-inline.mjs';
import { elementOf } from './helpers/compute-run.mjs';
import { datasetReader, readRows } from './helpers/dataset-folder.mjs';
import { INTEGRATION_REFERENCE, integrationArray, integrationGraph, movedPancreas } from './helpers/integration-reference.mjs';
import { exampleEntry } from './helpers/kernel-examples.mjs';
import { RECALL_BAR } from '../assets/js/numerics/facts/neighbor-search.js';

const REFERENCE = INTEGRATION_REFERENCE.bbknn;

/** The bars of `compute-validation-neighbors`: the same two numbers, computed the same way. */
const DISTANCE_BAR = 4e-6;
const WEIGHT_BAR = 2e-5;

/** A latent space with its batches, sized as a plan sizes it. */
function shapeOf(cells, width, codes, categories) {
  const shape = { cells, width, labelings: { batch: { key: 'batch', categories: categories.length } } };
  const sizes = BBKNN.kernel.sizedBy.sizes(shape, { batch: codes }, { batch: categories });
  let step;
  do step = sizes.next(); while (step.done !== true);
  return { ...shape, sized: step.value };
}

const named = count => Array.from({ length: count }, (_, at) => `batch ${at}`);

/** The method run on a latent space whose cells are of batches `codes`. */
function bbknnOf(values, width, codes, options = {}, categories = named(Math.max(...new Set(codes)) + 1)) {
  const entry = exampleEntry(BBKNN, {
    params: { batch_key: 'batch', ...options },
    run: () => ({
      shape: shapeOf(codes.length, width, codes, categories),
      inputs: { rep: { key: 'X_pca', parts: { values } }, batch: { key: 'batch', parts: { codes }, answers: { codes: { categories } } } },
    }),
  });
  const [made] = computeInline([entry]);
  return {
    ...made, entry,
    distances: elementOf(made, 'obsp', 'bbknn_distances').sparse,
    connectivities: elementOf(made, 'obsp', 'bbknn_connectivities').sparse,
    record: elementOf(made, 'uns', 'bbknn').value,
  };
}

/** A sparse matrix's rows, each its columns with their values. */
const rowsOf = ({ indptr, indices, data }) => Array.from({ length: indptr.length - 1 }, (_, row) => new Map(
  Array.from(indices.subarray(indptr[row], indptr[row + 1]), (column, at) => [column, data?.[indptr[row] + at] ?? 1])
));

const sameColumns = (left, right) => left.size === right.size && [...left.keys()].every(column => right.has(column));

/**
 * Hold a run's lists and weights to bbknn's, and answer the cells whose
 * whole row of the graph is bbknn's: `told`, of which every one is one where
 * no distance ties.
 */
function assertGraph(made, run, what) {
  const { neighbors } = run;
  const indices = integrationArray(run.indices);
  const distances = integrationArray(run.distances);
  const ours = rowsOf(made.distances);
  const cells = ours.length;
  const listed = ours.map((mine, cell) => {
    const theirs = new Map();
    // bbknn lists a cell among its own neighbours, at no distance; of a cell with as many copies in its batch as are
    // asked for, it can list the copies alone: the first of them stands in the cell's place.
    for (let e = cell * neighbors; e < (cell + 1) * neighbors; e++) if (indices[e] !== cell) theirs.set(indices[e], distances[e]);
    const ascending = Array.from(theirs.values()).sort((a, b) => a - b).slice(1 - neighbors);
    const held = Array.from(mine.values()).sort((a, b) => a - b);
    assert.equal(held.length, neighbors - 1, `${what}: cell ${cell} has ${neighbors - 1} other cells`);
    held.forEach((distance, at) => assert.ok(Math.abs(distance - ascending[at]) <= DISTANCE_BAR * ascending[at], `${what}: cell ${cell}'s distance ${at} is ${distance}, bbknn's ${ascending[at]}`));
    return sameColumns(mine, theirs);
  });

  const graph = rowsOf(made.connectivities);
  const theirs = rowsOf(integrationGraph(run.connectivities));
  let compared = 0;
  for (let cell = 0; cell < cells; cell++) {
    for (const [other, weight] of graph[cell]) {
      if (!listed[cell] || !listed[other]) continue;
      compared++;
      assert.ok(theirs[cell].has(other), `${what}: ${cell} and ${other} are joined here and not by bbknn`);
      assert.ok(Math.abs(weight - theirs[cell].get(other)) <= WEIGHT_BAR, `${what}: the weight of ${cell} and ${other} is ${weight}, bbknn's ${theirs[cell].get(other)}`);
    }
    for (const other of theirs[cell].keys()) assert.ok(!listed[cell] || !listed[other] || graph[cell].has(other), `${what}: bbknn joins ${cell} and ${other}`);
  }
  assert.ok(compared > 0);
  return graph.map((row, cell) => sameColumns(row, theirs[cell]));
}

/** Hold the edges a run left to those bbknn left, wherever both cells' rows were the same before; answers how many were compared. */
function assertTrimmed(made, trimmed, told, what) {
  const ours = rowsOf(made.connectivities);
  const theirs = rowsOf({ indptr: integrationArray(trimmed.indptr), indices: integrationArray(trimmed.indices) });
  let compared = 0;
  for (let cell = 0; cell < ours.length; cell++) {
    if (!told[cell]) continue;
    const both = row => Array.from(row.keys()).filter(other => told[other]).sort((a, b) => a - b);
    assert.deepEqual(both(ours[cell]), both(theirs[cell]), `${what}: the edges cell ${cell} keeps`);
    compared += both(ours[cell]).length;
  }
  return compared;
}

for (const [set, withins, title] of [
  ['planted', [3, 5], 'copies of a cell among them'],
  ['pair', [3], 'one batch of just as many cells as are asked of it'],
]) {
  test(`bbknn: each cell's neighbors in every batch, the weights and the edges left after trimming are bbknn's, ${title}`, () => {
    const { cells, components, latent, codes, levels, batchCells } = REFERENCE[set];
    const values = integrationArray(latent);
    const batch = integrationArray(codes);
    const runs = REFERENCE.runs.filter(run => run.set === set);
    assert.deepEqual(runs.map(run => run.withinBatch), withins);
    if (set === 'pair') assert.equal(Math.min(...batchCells), withins[0]);
    for (const run of runs) {
      const what = `${run.withinBatch} in each of ${levels} batches`;
      const options = { neighbors_within_batch: run.withinBatch };
      const whole = bbknnOf(values, components, batch, { ...options, trim: 0 });
      const told = assertGraph(whole, run, what);
      const alike = told.filter(Boolean).length;
      if (set === 'planted') assert.ok(alike > 0.7 * cells, `only a cell near one of the twelve copies may join another of them: ${alike} of ${cells} rows are bbknn's`);
      else assert.equal(alike, cells, 'no two cells tie, so every row is bbknn\'s');
      assert.equal(whole.summary.edges_trimmed, 0);
      for (const trimmed of run.trimmed) {
        const made = bbknnOf(values, components, batch, { ...options, trim: trimmed.default ? null : trimmed.trim });
        assert.ok(assertTrimmed(made, trimmed, told, `${what}, trimmed to ${trimmed.trim}`) > 0);
        assert.equal(made.record.params.bbknn.trim, trimmed.trim, 'Automatic is ten for each neighbor');
        assert.equal(made.summary.edges + made.summary.edges_trimmed, whole.summary.edges, 'an edge is left or counted as trimmed');
        assert.equal(made.summary.edges, made.connectivities.indices.length / 2);
      }
    }
  });
}

test('bbknn: on the Pancreas\'s components, moved batch by batch, every list, weight and edge is bbknn\'s', async t => {
  const reader = await datasetReader(t, 'pancreas.zarr');
  if (reader === null) return;
  const { components, codes } = INTEGRATION_REFERENCE.pancreas;
  const batch = integrationArray(codes);
  const values = movedPancreas(await readRows(reader, 'X_pca', batch.length, components));
  const [run] = REFERENCE.runs.filter(each => each.set === 'pancreas');
  const options = { neighbors_within_batch: run.withinBatch };
  const whole = bbknnOf(values, components, batch, { ...options, trim: 0 });
  const told = assertGraph(whole, run, 'Pancreas');
  assert.ok(told.every(Boolean), 'no two cells tie, so every row is bbknn\'s');
  assert.equal(whole.connectivities.indices.length, run.connectivities.entries);
  for (const trimmed of run.trimmed) {
    const made = bbknnOf(values, components, batch, { ...options, trim: trimmed.trim });
    assert.equal(assertTrimmed(made, trimmed, told, `Pancreas, trimmed to ${trimmed.trim}`), trimmed.entries);
  }
});

test('bbknn: its record says what scanpy reads of a neighbor graph, and what made it', () => {
  const batch = Int32Array.from({ length: 200 }, (_, cell) => cell % 2);
  const values = exampleLatent(makeStream(3), 200, 6);
  const { record, summary } = bbknnOf(values, 6, batch);
  assert.deepEqual(record, {
    connectivities_key: 'bbknn_connectivities', distances_key: 'bbknn_distances',
    params: { n_neighbors: 6, method: 'umap', metric: 'euclidean', n_pcs: 6, use_rep: 'X_pca', bbknn: { batch_key: 'batch', neighbors_within_batch: 3, trim: 60, computation: 'exact' } },
  });
  assert.deepEqual(Object.keys(summary), BBKNN.summary.map(entry => entry.key));
  // The first columns alone are the latent space of those columns.
  const narrow = Float32Array.from({ length: 200 * 4 }, (_, at) => values[Math.floor(at / 4) * 6 + (at % 4)]);
  const first = bbknnOf(values, 6, batch, { n_pcs: 4 });
  const alone = bbknnOf(narrow, 4, batch);
  assert.deepEqual(first.connectivities, alone.connectivities);
  assert.equal(first.record.params.n_pcs, 4);
});

/** Each cell's `k` nearest others of a batch by squared distance, every pair compared: the distance of the last. */
function reachOf(latent, width, cell, others, k) {
  const held = new Float64Array(k).fill(Infinity);
  for (const other of others) {
    if (other === cell) continue;
    let sum = 0;
    for (let t = 0; t < width; t++) sum += (latent[cell * width + t] - latent[other * width + t]) ** 2;
    if (sum >= held[k - 1]) continue;
    let at = k - 1;
    while (at > 0 && held[at - 1] > sum) held[at] = held[--at];
    held[at] = sum;
  }
  return Math.sqrt(held[k - 1]);
}

test('bbknn: a batch of thousands beside one of a few: the recall it reports is the one every pair compared gives', () => {
  const width = 12;
  const large = 6000;
  const small = 60;
  const cells = large + small;
  // No groups to follow: the hardest case for partitions, whose neighbours lie in many.
  const rng = makeStream(8);
  const values = Float32Array.from({ length: cells * width }, () => rng.unit() + rng.unit());
  const codes = Int32Array.from({ length: cells }, (_, cell) => (cell % 101 === 0 && cell / 101 < small ? 1 : 0));
  const { summary, distances, entry, record } = bbknnOf(values, width, codes, { neighbors_within_batch: 4, trim: 0 }, ['large', 'small', 'held by no cell']);
  const { batches } = entry.shape.sized;
  assert.deepEqual(batches.map(batch => batch.name), ['large', 'small'], 'a category no cell holds is no batch');
  assert.equal(summary.neighbors, 8);
  assert.equal(summary.exact, false);
  assert.equal(record.params.bbknn.computation, 'partitions');
  const members = batches.map(({ code }) => Array.from({ length: cells }, (_, cell) => cell).filter(cell => codes[cell] === code));
  let found = 0;
  let asked = 0;
  for (let cell = 0; cell < cells; cell += 7) {
    members.forEach((others, batch) => {
      const own = codes[cell] === batches[batch].code;
      const k = own ? 3 : 4;
      const reach = reachOf(values, width, cell, others, k) * (1 + 1e-6);
      let here = 0;
      for (let e = distances.indptr[cell]; e < distances.indptr[cell + 1]; e++) if (codes[distances.indices[e]] === batches[batch].code && distances.data[e] <= reach) here++;
      if (batch === 1) assert.equal(here, k, 'the small batch is compared whole');
      found += here;
      asked += k;
    });
  }
  const recall = found / asked;
  assert.ok(recall >= SHARE_WANTED - 0.005, `it finds ${recall} of them`);
  assert.ok(Math.abs(summary.recall_mean - recall) < 0.01, `it says a recall of ${summary.recall_mean}; every seventh cell's is ${recall}`);
  assert.ok(summary.recall_p01 >= RECALL_BAR.firstPercentile, `all but one cell in a hundred find most of theirs: ${summary.recall_p01}`);
});

test('bbknn: a cell with a value that is not finite has no neighbors, is no one\'s, and is counted', () => {
  const width = 5;
  const batch = Int32Array.from({ length: 240 }, (_, cell) => cell % 3);
  const values = exampleLatent(makeStream(4), 240, width);
  values[10 * width] = NaN;
  values[11 * width + 4] = -Infinity;
  const { summary, distances, connectivities } = bbknnOf(values, width, batch);
  assert.equal(summary.non_finite, 2);
  assert.equal(summary.cells, 238);
  for (const matrix of [distances, connectivities]) {
    for (const cell of [10, 11]) assert.equal(matrix.indptr[cell + 1] - matrix.indptr[cell], 0);
    assert.ok(!Array.from(matrix.indices).some(column => column === 10 || column === 11));
  }
  assert.deepEqual(BBKNN.notes(summary), ['2 cells with a latent value that is not finite have no neighbors.']);
  assert.deepEqual(BBKNN.notes({ ...summary, non_finite: 0 }), []);
});

test('bbknn: what it cannot join it refuses, and says what to do', () => {
  const refusalOf = (codes, categories, options = {}, width = 3) => {
    const shape = shapeOf(codes.length, width, Int32Array.from(codes), categories);
    try {
      const resolved = BBKNN.kernel.resolve({ ...BBKNN.options.defaults(), batch_key: 'donor', ...options }, shape);
      BBKNN.kernel.chain(resolved, shape);
    } catch (error) {
      assert.ok(error instanceof KernelRefusal, error.stack);
      return [error.code, refusalSentence(BBKNN, error)];
    }
    return null;
  };
  const [unnamed, unnamedWords] = refusalOf([0, 0, 0, 1, 1, 1, -1, -1], ['A', 'B']);
  assert.equal(unnamed, 'cells-without-batch');
  assert.match(unnamedWords, /^2 cells have no batch/);
  assert.equal(refusalOf([1, 1, 1, 1], ['A', 'B'])[0], 'one-batch');
  // As bbknn: a batch of fewer cells than each cell is given neighbours of it.
  const [few, fewWords] = refusalOf([0, 0, 0, 0, 1, 1], ['A', 'B']);
  assert.equal(few, 'batch-too-small');
  assert.match(fewWords, /'?B'?.* holds 2 cells here, and each batch needs at least 3/);
  assert.equal(refusalOf([0, 0, 0, 1, 1, 1], ['A', 'B']), null, 'a batch of exactly as many is taken');
  assert.equal(refusalOf([0, 0, 0, 1, 1, 1], ['A', 'B'], { n_pcs: 4 })[0], 'too-few-columns');
  // More edges than a graph can count, said before anything is read.
  const shape = { cells: 40_000_000, width: 50, labelings: { batch: { key: 'donor', categories: 20 } }, sized: null };
  const resolved = BBKNN.kernel.resolve({ ...BBKNN.options.defaults(), batch_key: 'donor' }, shape);
  assert.throws(() => BBKNN.kernel.chain(resolved, shape), error => error.code === 'too-many-neighbors' && /ask for fewer in each batch/.test(refusalSentence(BBKNN, error)));
});

test('bbknn: its lines run bbknn with the columns it compared and the search it is held to', () => {
  const params = { ...BBKNN.options.defaults(), batch_key: 'donor', dimensions: 30, cells: 'all', key_added: null };
  assert.equal(BBKNN.code(params, { rep: { slot: 'obsm', key: 'X_pca' } }), [
    'import bbknn',
    'bbknn.bbknn(adata, batch_key="donor", neighbors_within_batch=3, use_rep="X_pca", n_pcs=30, computation="cKDTree", key_added="bbknn")',
  ].join('\n'));
  assert.match(BBKNN.code({ ...params, trim: 0, key_added: 'joined' }), /trim=0, .*key_added="joined"\)$/);
  assert.equal(BBKNN.describe(params, { batches: 10 }), 'BBKNN: 10 batches joined');
  assert.equal(BBKNN.sentence(params, { cells: 1200, batches: 10 }), 'Computed BBKNN neighbors across donor (3 in each batch): 1,200 cells, 10 batches');
});

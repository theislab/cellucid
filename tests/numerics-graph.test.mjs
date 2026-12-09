/**
 * The neighbour graph's weights (`assets/js/numerics/programs/neighbor-weights.js`):
 * what the bytes are, where `tests/numerics-programs.test.mjs` holds that
 * they are the same bytes whoever computes them.
 *
 * - On the same neighbour lists the weights are umap-learn's
 *   `fuzzy_simplicial_set` within one float32 step, entry for entry, for
 *   several `n_neighbors`, copies of a cell included.
 * - From a latent space, the exact search and the weights give what scanpy's
 *   `pp.neighbors` writes: `obsp['distances']` (each row in the order of the
 *   list) and `obsp['connectivities']`.
 * - The matrix is exactly symmetric with ascending columns, no diagonal and
 *   no stored zero, on full lists, on lists cut short and on what the
 *   approximate search writes.
 * - Cases small enough to work out by hand.
 * - The other kernels of the table: Palantir's adaptive kernel (each cell's
 *   scale the distance to a named neighbour, `exp(−d / σ)`, the kernel plus
 *   its transpose) and the distance kernel (a distance of 0 an edge), by
 *   hand, on copies of a cell and on rows cut short; the same symmetry; a
 *   kernel's parameters refused where they are not its own. Palantir's own
 *   numbers are held in the validation of its diffusion map
 *   (`compute-validation-palantir-diffmap.test.mjs`: its eigenvalues and
 *   multiscale space on Pancreas, within the black box's spread over its
 *   seeds).
 * - The weights of query cells on a reference (`query-weights.js`):
 *   umap-learn's `transform` arithmetic (`ρ = 0`, `σ` from the second
 *   neighbour, the floor from every distance's mean) written out in float64
 *   here, within one float32 step, on planted lists of several widths;
 *   cases by hand (`σ` in closed form, a neighbour at distance 0, a row all
 *   at distance 0, the floor, a strength that underflows, a row that cannot
 *   reach the target); the transform's graph the weights over 0 in the
 *   lists' order behind the reference's empty rows; its refusals. That the
 *   `umap` kernel's search moved to `umap-strength.js` with no byte of it
 *   changed is the kernel's tests here and its examples' bytes.
 * - t-SNE's perplexity kernel, which reads a graph of distances: each
 *   cell's conditionals at the perplexity's entropy, by hand, far from every
 *   other cell included; the graph a run of the weights writes read as a
 *   stored one; the perplexity's searches against scib's.
 * - The LISI program on that graph, by hand: categories of equal weight, one
 *   category, a row of one, no neighbour, neighbours of no category; one
 *   result however a row is ordered; its refusals.
 *
 * openTSNE's P from the same distances and scib's LISI cell for cell are
 * `numerics-graph-references.test.mjs`'s.
 *
 * References: `fixtures/numerics/graph-reference.json`
 * (`scripts/generate-numerics-fixtures.py`) and
 * `fixtures/compute/embedding-reference/` (`scripts/generate-embedding-reference.py`).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { runInline } from '../assets/js/numerics/engine/inline.js';
import { NEIGHBOR_GRAPH_WEIGHTS, NEIGHBOR_WEIGHTS, exampleGraph } from '../assets/js/numerics/programs/neighbor-weights.js';
import { PERPLEXITY_FOUND, PERPLEXITY_FOUND_LENGTH, PERPLEXITY_SEARCHES, PERPLEXITY_SIDE, perplexityPrecision } from '../assets/js/numerics/perplexity.js';
import { LISI } from '../assets/js/numerics/programs/lisi.js';
import { NEIGHBOR_EXACT } from '../assets/js/numerics/programs/neighbor-exact.js';
import { NEIGHBOR_SEARCH } from '../assets/js/numerics/programs/neighbor-search.js';
import { QUERY_WEIGHTS, exampleQueryLists } from '../assets/js/numerics/programs/query-weights.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { twin } from './helpers/numerics-twin.mjs';
import { EMBEDDING_REFERENCE, embeddingArray, embeddingGraph } from './helpers/embedding-reference.mjs';
import { entriesOf, lisiOf, referenceAffinities, scibSearch } from './helpers/graph-references.mjs';
import { assertCostsRise, assertSymmetricGraph, costOf, float32Steps, graphReference, unpacked, unpackedMatrix } from './helpers/numerics-fixtures.mjs';

const REFERENCE = graphReference().weights;

const weightsOf = (inputs, nNeighbors, kernel = 'umap', more = {}) => runInline(NEIGHBOR_WEIGHTS, { params: { nNeighbors, kernel, ...more }, inputs });

/** The first `k` columns of lists `width` wide. */
function narrowed(lists, width, k) {
  const n = lists.knnIndices.length / width;
  const knnIndices = new Int32Array(n * k);
  const knnDistances = new Float32Array(n * k);
  for (let i = 0; i < n; i++) {
    knnIndices.set(lists.knnIndices.subarray(i * width, i * width + k), i * k);
    knnDistances.set(lists.knnDistances.subarray(i * width, i * width + k), i * k);
  }
  return { knnIndices, knnDistances };
}

test('on the same lists the weights are umap-learn\'s within one float32 step', () => {
  const width = REFERENCE.lists.k;
  const lists = { knnIndices: Int32Array.from(unpacked(REFERENCE.lists.knnIndices)), knnDistances: unpacked(REFERENCE.lists.knnDistances) };
  assert.equal(REFERENCE.umapLearn.length, 3);
  for (const reference of REFERENCE.umapLearn) {
    const expected = unpackedMatrix(reference);
    const { outputs, summary } = weightsOf(narrowed(lists, width, reference.nNeighbors - 1), reference.nNeighbors);
    const what = `n_neighbors ${reference.nNeighbors}`;
    assertSymmetricGraph(outputs, what);
    assert.deepEqual(outputs.indptr, expected.indptr, `${what}: the rows`);
    assert.deepEqual(outputs.indices, expected.indices, `${what}: the columns`);
    assert.equal(summary.entries, expected.data.length);
    let most = 0;
    for (let e = 0; e < expected.data.length; e++) most = Math.max(most, float32Steps(outputs.data[e], expected.data[e]));
    assert.ok(most <= 1, `${what}: a weight is ${most} float32 steps from umap-learn's`);
  }
});

test('from a latent space, the exact search and the weights give what scanpy pp.neighbors writes', () => {
  const { nNeighbors, latent } = REFERENCE.scanpy;
  const k = nNeighbors - 1;
  const lists = runInline(NEIGHBOR_EXACT, { params: { d: latent.d, k }, inputs: { latent: unpacked(latent.values) }, kernels: twin }).outputs;
  const { outputs } = weightsOf(lists, nNeighbors);

  // obsp['distances']: every row holds its neighbours nearest first, as scanpy leaves them.
  const distances = unpackedMatrix(REFERENCE.scanpy.distances);
  assert.equal(REFERENCE.scanpy.distancesSortedByColumn, false);
  assert.deepEqual(outputs.distancesIndptr, distances.indptr);
  assert.deepEqual(outputs.distancesIndices, distances.indices);
  for (let e = 0; e < distances.data.length; e++) {
    assert.ok(Math.abs(outputs.distancesData[e] - distances.data[e]) <= 4e-6 * distances.data[e], `distance ${e}: ${outputs.distancesData[e]} is not ${distances.data[e]}`);
  }

  // obsp['connectivities']: scanpy's own distances differ from the kernel's in their last float32 bits, the weights with them.
  const connectivities = unpackedMatrix(REFERENCE.scanpy.connectivities);
  assertSymmetricGraph(outputs, 'connectivities');
  assert.deepEqual(outputs.indptr, connectivities.indptr);
  assert.deepEqual(outputs.indices, connectivities.indices);
  for (let e = 0; e < connectivities.data.length; e++) {
    assert.ok(Math.abs(outputs.data[e] - connectivities.data[e]) <= 2e-5, `weight ${e}: ${outputs.data[e]} is not ${connectivities.data[e]}`);
  }
});

test('graphs small enough to work out by hand', () => {
  // Two cells: each is the other's nearest, so each strength is 1 and so is the union.
  const pair = weightsOf({ knnIndices: Int32Array.of(1, 0), knnDistances: Float32Array.of(4, 4) }, 2).outputs;
  assert.deepEqual([...pair.indptr], [0, 1, 2]);
  assert.deepEqual([...pair.indices], [1, 0]);
  assert.deepEqual([...pair.data], [1, 1]);
  assert.deepEqual([...pair.distancesData], [2, 2]);

  // Three cells on a line at 0, 1 and 3. A cell's nearest neighbour has strength 1; its strengths
  // sum to log2(3), so its farther neighbour has log2(3) − 1 (to the bisection's tolerance).
  const line = weightsOf({ knnIndices: Int32Array.of(1, 2, 0, 2, 1, 0), knnDistances: Float32Array.of(1, 9, 1, 4, 4, 9) }, 3).outputs;
  const far = Math.log2(3) - 1;
  assert.deepEqual([...line.indptr], [0, 2, 4, 6]);
  assert.deepEqual([...line.indices], [1, 2, 0, 2, 0, 1]);
  // Cells 0 and 1 are each other's nearest: 1 + 1 − 1.
  assert.equal(line.data[0], 1);
  // Cells 0 and 2 are each other's farther neighbour: a + a − a·a.
  assert.ok(Math.abs(line.data[1] - (2 * far - far * far)) < 4e-5, `${line.data[1]}`);
  // Cell 1 is the nearest of cell 2, cell 2 the farther of cell 1: 1 + a − a, in float32.
  assert.ok(float32Steps(line.data[3], 1) <= 1);
  assert.deepEqual([...line.distancesIndices], [1, 2, 0, 2, 1, 0]);
  assert.deepEqual([...line.distancesData], [1, 3, 1, 2, 2, 3]);

  // Four cells at 0, 1, 2 and 10 on a line, two neighbours each: the far cell lists 2 and 1, and none lists it.
  const tail = weightsOf({ knnIndices: Int32Array.of(1, 2, 0, 2, 1, 0, 2, 1), knnDistances: Float32Array.of(1, 4, 1, 1, 1, 4, 64, 81) }, 3).outputs;
  assert.deepEqual([...tail.indptr], [0, 2, 5, 8, 10]);
  assert.deepEqual([...tail.indices], [1, 2, 0, 2, 3, 0, 1, 3, 1, 2]);
  // Cell 3's nearest (cell 2) has strength 1, its second (cell 1) what is left of log2(3).
  assert.equal(tail.data[7], 1);
  assert.ok(Math.abs(tail.data[4] - far) < 2e-5, `${tail.data[4]} is not ${far}`);
  assert.equal(tail.data[8], tail.data[4]);
  // Cells 0 and 2 list each other second: each strength is log2(3) − 1, the union a + a − a·a.
  assert.ok(Math.abs(tail.data[1] - (2 * far - far * far)) < 4e-5);
});

test('a row cut short is weighed by the neighbours it has, and a cell no list holds has no row', () => {
  const example = NEIGHBOR_WEIGHTS.examples.find(({ name }) => name.includes('short rows'));
  const inputs = example.inputs(makeStream(1));
  const k = example.params.nNeighbors - 1;
  const { outputs, summary } = weightsOf(inputs, example.params.nNeighbors);
  assertSymmetricGraph(outputs, 'short rows');
  const n = outputs.indptr.length - 1;
  let listed = 0;
  let shortRows = 0;
  let alone = 0;
  for (let i = 0; i < n; i++) {
    let count = 0;
    while (count < k && inputs.knnIndices[i * k + count] >= 0) count++;
    listed += count;
    if (count < k) shortRows++;
    assert.equal(outputs.distancesIndptr[i + 1] - outputs.distancesIndptr[i], count, `row ${i} of the distances holds its list`);
    // Every list entry is an edge: the union keeps each direction a list holds.
    for (let c = 0; c < count; c++) {
      const j = inputs.knnIndices[i * k + c];
      assert.ok(outputs.indices.subarray(outputs.indptr[i], outputs.indptr[i + 1]).includes(j), `(${i}, ${j}) is an edge`);
    }
    if (outputs.indptr[i + 1] === outputs.indptr[i]) alone++;
  }
  assert.ok(shortRows >= 5 && alone >= 1, 'the example holds short rows and a cell with no edge');
  assert.equal(summary.listed, listed);
  for (const weight of outputs.data) assert.ok(weight <= 1);
});

test('the weights of what the approximate search writes, rows that are not finite included', () => {
  // A query example's lists point into the reference's rows, not its own: QUERY_WEIGHTS holds those (its own test).
  for (const example of NEIGHBOR_SEARCH.examples.filter((example) => !(example.params.queries > 0))) {
    const lists = runInline(NEIGHBOR_SEARCH, { params: example.params, inputs: example.inputs(makeStream(1)), kernels: twin });
    if (lists.outputs.knnIndices.length === 0) continue;
    const { outputs, summary } = weightsOf(lists.outputs, example.params.k + 1);
    assertSymmetricGraph(outputs, example.name);
    assert.equal(summary.cells, lists.outputs.knnIndices.length / example.params.k);
    assert.equal(summary.listed, lists.outputs.knnIndices.filter(j => j >= 0).length);
  }
});

const queryWeightsOf = (inputs, k, references) => runInline(QUERY_WEIGHTS, { params: { k, references }, inputs, guard: true });

/**
 * umap-learn's weights of query cells, written out here in float64 from
 * `UMAP.transform` (umap-learn 0.5.12): `smooth_knn_dist(dists, k,
 * local_connectivity=0)`, so `ρ = 0`, the sum from the second column, the
 * floor a thousandth of `np.mean(dists)` where `ρ` is 0, `σ` stored as
 * float32; then `compute_membership_strengths(…, bipartite=True)`, 1 where
 * `d − ρ ≤ 0`, else `exp(−(d − ρ) / σ)` in float32. A row holds its listed
 * distances (not squared); umap-learn's rows are all full, and a shorter row
 * here is summed over what it holds.
 */
function umapLearnTransformWeights(rows, k) {
  let sum = 0;
  let count = 0;
  for (const row of rows) for (const d of row) {
    sum += d;
    count++;
  }
  const floor = 1e-3 * (count > 0 ? sum / count : 0);
  const target = Math.log2(k);
  return rows.map(row => {
    let lo = 0;
    let hi = Infinity;
    let mid = 1;
    for (let step = 0; step < 64; step++) {
      let psum = 0;
      for (let j = 1; j < row.length; j++) psum += row[j] > 0 ? Math.exp(-(row[j] / mid)) : 1;
      if (Math.abs(psum - target) < 1e-5) break;
      if (psum > target) {
        hi = mid;
        mid = (lo + hi) / 2;
      } else {
        lo = mid;
        mid = hi === Infinity ? mid * 2 : (lo + hi) / 2;
      }
    }
    let sigma = Math.fround(mid);
    if (sigma < floor) sigma = Math.fround(floor);
    return row.map(d => (d <= 0 ? 1 : Math.fround(Math.exp(-Math.fround(d / sigma)))));
  });
}

/** The rows of a query's lists as their distances (not squared), each up to its first −1. */
function distanceRows({ knnIndices, knnDistances }, k) {
  const rows = [];
  for (let row = 0; row < knnIndices.length; row += k) {
    const distances = [];
    for (let e = row; e < row + k && knnIndices[e] >= 0; e++) distances.push(Math.fround(Math.sqrt(knnDistances[e])));
    rows.push(distances);
  }
  return rows;
}

/** The transform's graph holds the reference's empty rows, then each query row's weights over 0 in the lists' order, with their bits. */
function assertTransformGraph(lists, k, references, { weights, indptr, indices, data }, what) {
  const n = lists.knnIndices.length / k;
  assert.equal(indptr.length, references + n + 1, `${what}: a row pointer a reference and a query cell, and the closing one`);
  for (let i = 0; i <= references; i++) assert.equal(indptr[i], 0, `${what}: reference row ${i} is empty`);
  let out = 0;
  for (let q = 0; q < n; q++) {
    assert.equal(indptr[references + q], out, `${what}: query row ${q} begins after the one before`);
    for (let e = q * k; e < (q + 1) * k; e++) {
      if (lists.knnIndices[e] < 0) {
        assert.equal(weights[e], 0, `${what}: past the end of row ${q} the weight is 0`);
        continue;
      }
      if (!(weights[e] > 0)) continue;
      assert.equal(indices[out], lists.knnIndices[e], `${what}: entry ${out} is the neighbour of the lists`);
      assert.ok(Object.is(data[out], weights[e]), `${what}: entry ${out} holds the weight's bits`);
      out++;
    }
  }
  assert.equal(indptr[references + n], out);
  assert.equal(indices.length, out);
  assert.equal(data.length, out);
}

test('the weights of query cells are umap-learn\'s transform arithmetic within one float32 step, and the graph the transform reads', () => {
  const rng = makeStream(7);
  let compared = 0;
  for (const [k, references, queries, copies, fewer, empty] of [[1, 50, 80, 3, 0, 0], [2, 60, 90, 4, 0, 2], [5, 200, 300, 9, 6, 3], [15, 900, 700, 20, 9, 4], [30, 400, 250, 6, 5, 2], [12, 7, 40, 2, 0, 0]]) {
    const lists = exampleQueryLists(rng, { references, queries, d: 5, k, copies, fewer, empty });
    const what = `k ${k}, ${references} reference cells`;
    const { outputs, summary } = queryWeightsOf(lists, k, references);
    const expected = umapLearnTransformWeights(distanceRows(lists, k), k);
    let most = 0;
    expected.forEach((row, q) => row.forEach((w, c) => {
      most = Math.max(most, float32Steps(outputs.weights[q * k + c], w));
      compared++;
    }));
    assert.ok(most <= 1, `${what}: a weight is ${most} float32 steps from umap-learn's`);
    assertTransformGraph(lists, k, references, outputs, what);
    assert.equal(summary.cells, queries);
    assert.equal(summary.listed, expected.reduce((total, row) => total + row.length, 0));
    assert.equal(summary.entries, outputs.indices.length);
    // Each weight is of (0, 1]: no neighbour of a query is nearer than distance 0.
    for (const w of outputs.data) assert.ok(w > 0 && w <= 1);
  }
  assert.ok(compared > 19_000);
});

test('the weights of query cells by hand: sigma in closed form, a neighbour at distance 0, a row all at distance 0, the floor', () => {
  // k = 3: the second and third neighbours at one distance d sum to log2(3) where 2·exp(−d/σ) = log2(3); the first, at
  // distance a, weighs exp(−a/σ). A second query of the same distances behind a first one at 0 weighs 1 there.
  const d = 2;
  const sigma = d / Math.log(2 / Math.log2(3));
  const lists = { knnIndices: Int32Array.of(0, 1, 2, 3, 1, 2), knnDistances: Float32Array.of(1, d * d, d * d, 0, d * d, d * d) };
  const { outputs, summary } = queryWeightsOf(lists, 3, 4);
  for (const [e, expected] of [[0, Math.exp(-1 / sigma)], [1, 0.5 * Math.log2(3)], [2, 0.5 * Math.log2(3)], [3, 1], [4, 0.5 * Math.log2(3)], [5, 0.5 * Math.log2(3)]]) {
    assert.ok(Math.abs(outputs.weights[e] - expected) < 1e-5, `entry ${e}: ${outputs.weights[e]} is not ${expected}`);
  }
  assert.equal(outputs.weights[3], 1);
  assert.equal(summary.meanDistance, (1 + 4 * d) / 6);
  assert.equal(summary.cellsAtStepLimit, 0);

  // Every neighbour at distance 0: each weight is 1 and no sigma is searched.
  const copies = queryWeightsOf({ knnIndices: Int32Array.of(4, 5, 6), knnDistances: Float32Array.of(0, 0, 0) }, 3, 7);
  assert.deepEqual([...copies.outputs.weights], [1, 1, 1]);
  assert.equal(copies.summary.sigmaSteps, 0);
  assert.deepEqual([...copies.outputs.indptr], [0, 0, 0, 0, 0, 0, 0, 0, 3]);

  // The floor: a row whose sum reaches the target only at a tiny sigma takes a thousandth of every distance's mean.
  // Its second neighbour at 0 weighs 1 and its third, at a distance t, makes 1 + exp(−t/σ) = log2(3) at σ = t / 0.536;
  // beside a far row that makes the mean large, σ is the floor instead, and the third weighs exp(−t / floor).
  const t = 1e-4;
  const floored = queryWeightsOf({ knnIndices: Int32Array.of(0, 1, 2, 0, 1, 2), knnDistances: Float32Array.of(0, 0, t * t, 1e4, 1e4, 1e4) }, 3, 3);
  const floor = Math.fround(1e-3 * floored.summary.meanDistance);
  assert.ok(t / Math.log(1 / (Math.log2(3) - 1)) < floor, 'the search would land under the floor');
  assert.equal(floored.outputs.weights[2], Math.fround(Math.exp(-Math.fround(Math.fround(t) / floor))));
});

test('the weights of query cells: a strength that underflows leaves the graph, a row that cannot reach the target runs out', () => {
  // Three neighbours at distance 0 sum past log2(4) = 2 at any sigma: the search stops at its first sigma, 1, where the
  // fourth, at 200, weighs exp(−200), which is 0 in float32: the weights keep it, the graph does not.
  const far = queryWeightsOf({ knnIndices: Int32Array.of(0, 1, 2, 3), knnDistances: Float32Array.of(0, 0, 0, 200 * 200) }, 4, 5);
  assert.deepEqual([...far.outputs.weights], [1, 1, 1, 0]);
  assert.deepEqual([...far.outputs.indices], [0, 1, 2]);
  assert.equal(far.summary.entries, 3);
  assert.equal(far.summary.listed, 4);

  // k = 2: the sum holds the second neighbour alone, under log2(2) = 1 at every finite sigma: the search doubles sigma
  // until exp(−d/σ) is within its tolerance of 1, and every weight of the row is within it too.
  const two = queryWeightsOf({ knnIndices: Int32Array.of(0, 1, 1, 0), knnDistances: Float32Array.of(1, 4, 9, 16) }, 2, 2);
  for (const w of two.outputs.weights) assert.ok(w < 1 && 1 - w < 1e-5, `${w}`);
  assert.equal(two.summary.cellsAtStepLimit, 0);

  // A row cut short to one neighbour has an empty sum, which never reaches log2(3): its search runs out, doubling sigma
  // each step, and its one weight is 1 in float32. A row with none has no entry.
  const short = queryWeightsOf({ knnIndices: Int32Array.of(2, -1, -1, -1, -1, -1), knnDistances: Float32Array.of(9, Infinity, Infinity, Infinity, Infinity, Infinity) }, 3, 3);
  assert.deepEqual([...short.outputs.indptr], [0, 0, 0, 0, 1, 1]);
  assert.deepEqual([...short.outputs.weights], [1, 0, 0, 0, 0, 0]);
  assert.equal(short.summary.cellsAtStepLimit, 1);
});

test('the weights of query cells refuse lists that are not of a reference\'s cells', () => {
  const lists = { knnIndices: Int32Array.of(0, 3), knnDistances: Float32Array.of(1, 4) };
  assert.throws(() => queryWeightsOf(lists, 2, 3), /name a cell past the reference's 3 cells/);
  assert.throws(() => queryWeightsOf(lists, 0, 4), /k is 0/);
  assert.throws(() => queryWeightsOf(lists, 2, -1), /references is -1/);
  assert.throws(() => queryWeightsOf({ knnIndices: Int32Array.of(0, 1, 2), knnDistances: Float32Array.of(1, 1, 1) }, 2, 4), /not rows of 2/);
});

/** Every entry of a graph of weights or of distances has its mirror with the same bits, columns ascending, no diagonal. */
function assertMirrored({ indptr, indices, data }, what) {
  const n = indptr.length - 1;
  const at = new Map();
  for (let i = 0; i < n; i++) {
    for (let e = indptr[i]; e < indptr[i + 1]; e++) {
      assert.ok(indices[e] !== i && (e === indptr[i] || indices[e - 1] < indices[e]), `${what}: row ${i} ascends with no diagonal`);
      assert.ok(data[e] >= 0 && Number.isFinite(data[e]), `${what}: (${i}, ${indices[e]}) holds ${data[e]}`);
      at.set(`${i} ${indices[e]}`, data[e]);
    }
  }
  for (const [key, value] of at) {
    const [i, j] = key.split(' ');
    assert.ok(Object.is(at.get(`${j} ${i}`), value), `${what}: (${i}, ${j}) and its mirror hold the same bits`);
  }
}

test('the adaptive kernel by hand: a scale a cell, exp(-d / scale), the kernel plus its transpose', () => {
  // Four cells at 0, 1, 3 and 7 on a line, three neighbours each, the scale the second neighbour's distance.
  const at = [0, 1, 3, 7];
  const lists = [[1, 2, 3], [0, 2, 3], [1, 0, 3], [2, 1, 0]];
  const knnIndices = Int32Array.from(lists.flat());
  const knnDistances = Float32Array.from(lists.flatMap((row, i) => row.map(j => (at[i] - at[j]) ** 2)));
  const { outputs, summary } = weightsOf({ knnIndices, knnDistances }, 4, 'adaptive', { scaleNeighbor: 2 });
  const scale = lists.map((row, i) => Math.abs(at[i] - at[row[1]]));
  const strength = (i, j) => Math.fround(Math.exp(-Math.fround(Math.abs(at[i] - at[j]) / scale[i])));
  assertSymmetricGraph(outputs, 'adaptive');
  assert.deepEqual([...outputs.indptr], [0, 3, 6, 9, 12]);
  assert.equal(summary.listed, 12);
  assert.equal(outputs.distancesIndptr.length, 0, 'the adaptive kernel writes no distances matrix');
  for (let i = 0; i < 4; i++) {
    for (let e = outputs.indptr[i]; e < outputs.indptr[i + 1]; e++) {
      const j = outputs.indices[e];
      const expected = Math.fround(strength(i, j) + strength(j, i));
      assert.ok(float32Steps(outputs.data[e], expected) <= 1, `(${i}, ${j}): ${outputs.data[e]} is not ${expected}`);
    }
  }
});

test('the adaptive kernel: a pair at distance 0 is no edge, a scale of 0 weighs every other entry 0, and a row cut short takes its farthest', () => {
  // Cells 0, 1 and 2 are copies and cell 3 lies 5 away; the scale is the second neighbour, 0 for each copy. Cell 3's
  // list holds one neighbour, fewer than the scale's: its scale is that one's distance.
  const knnIndices = Int32Array.of(1, 2, 3, 0, 2, 3, 0, 1, 3, 0, -1, -1);
  const knnDistances = Float32Array.of(0, 0, 25, 0, 0, 25, 0, 0, 25, 25, Infinity, Infinity);
  const { outputs } = weightsOf({ knnIndices, knnDistances }, 4, 'adaptive', { scaleNeighbor: 2 });
  assertSymmetricGraph(outputs, 'copies');
  const row = i => [...outputs.indices.subarray(outputs.indptr[i], outputs.indptr[i + 1])];
  // Copies are no edge of each other, as Palantir's kernel leaves a distance of 0 out; a copy weighs cell 3 0 (a scale
  // of 0, a distance of 5). Cell 3 weighs cell 0 exp(-5 / 5), the pair's one entry; cells 1 and 2, which only list
  // cell 3, weigh it 0: no entry.
  assert.deepEqual([row(0), row(1), row(2), row(3)], [[3], [], [], [0]]);
  assert.equal(outputs.data[outputs.indptr[0]], Math.fround(Math.exp(-1)));
  assert.equal(outputs.data[outputs.indptr[3]], outputs.data[outputs.indptr[0]]);
});

test('the distance kernel: each pair its distance, a distance of 0 an edge, the same bits in both rows', () => {
  for (const example of NEIGHBOR_WEIGHTS.examples.filter(({ params }) => params.kernel === 'distance')) {
    const inputs = example.inputs(makeStream(1));
    const { outputs } = weightsOf(inputs, example.params.nNeighbors, 'distance');
    assertMirrored(outputs, example.name);
    const k = example.params.nNeighbors - 1;
    let zeros = 0;
    for (let i = 0; i < inputs.knnIndices.length / k; i++) {
      for (let c = 0; c < k && inputs.knnIndices[i * k + c] >= 0; c++) {
        const j = inputs.knnIndices[i * k + c];
        const d = Math.fround(Math.sqrt(inputs.knnDistances[i * k + c]));
        const row = outputs.indices.subarray(outputs.indptr[i], outputs.indptr[i + 1]);
        const e = outputs.indptr[i] + row.indexOf(j);
        assert.ok(row.includes(j), `${example.name}: (${i}, ${j}) is an edge`);
        assert.ok(outputs.data[e] <= d, `${example.name}: (${i}, ${j}) is at most its listed distance`);
        if (d === 0) zeros++;
      }
    }
    if (example.name.includes('of 0 kept')) assert.ok(zeros > 0 && outputs.data.includes(0), 'the example holds distances of 0, kept as edges');
  }
});

test('every kernel\'s graph is symmetric, and a kernel\'s parameters are its own', () => {
  for (const program of [NEIGHBOR_WEIGHTS, NEIGHBOR_GRAPH_WEIGHTS]) {
    for (const example of program.examples) {
      const { outputs } = runInline(program, { params: example.params, inputs: example.inputs(makeStream(1)) });
      assertMirrored(outputs, example.name);
    }
  }
  const lists = { knnIndices: Int32Array.of(1, 0), knnDistances: Float32Array.of(1, 1) };
  assert.throws(() => weightsOf(lists, 2, 'gaussian'), /kernel is gaussian, not one of umap, adaptive, distance\./);
  assert.throws(() => weightsOf(lists, 2, 'adaptive'), /scaleNeighbor is null, not a whole number from 1 to 1/);
  assert.throws(() => weightsOf(lists, 2, 'adaptive', { scaleNeighbor: 2 }), /scaleNeighbor is 2/);
  assert.throws(() => weightsOf(lists, 2, 'umap', { scaleNeighbor: 1 }), /the umap kernel takes none/);
  assert.throws(() => weightsOf(lists, 2, 'umap', { perplexity: 30 }), /perplexity is the perplexity kernel's own; the umap kernel takes none/);
  assert.throws(() => weightsOf(lists, 2, 'perplexity', { perplexity: 30 }), /reads a graph of distances \(program 'neighbor-graph-weights'\)/);
  const graph = { neighborsIndptr: Int32Array.of(0, 1, 2), neighborsIndices: Int32Array.of(1, 0), neighborsDistances: Float32Array.of(1, 1) };
  const graphWeights = params => runInline(NEIGHBOR_GRAPH_WEIGHTS, { params, inputs: graph });
  assert.throws(() => graphWeights({ kernel: 'umap', nNeighbors: 2 }), /reads the lists \(program 'neighbor-weights'\), not one of perplexity/);
  assert.throws(() => graphWeights({ kernel: 'perplexity', perplexity: 30, nNeighbors: 2 }), /nNeighbors is the umap, adaptive, distance kernels' own; the perplexity kernel takes none/);
  for (const perplexity of [0, -1, NaN, Infinity, null]) assert.throws(() => graphWeights({ kernel: 'perplexity', perplexity }), /perplexity is .*, not a number over 0/);
  assert.equal(graphWeights({ kernel: 'perplexity', perplexity: 30 }).outputs.data.length, 2, 'a perplexity over what the rows hold is computed');
});

test('the perplexity kernel by hand: each cell\'s conditionals hold the perplexity\'s entropy, far from every other cell too', () => {
  // Cell 0 lists five cells about 300 away (exp(−d²) underflows at any precision near 1), which list only each
  // other: its pairs hold its conditionals alone, p_j|0 = 2m · P_0j, m the six cells with a neighbour.
  const far = [300, 300.5, 301, 302.25, 304];
  const near = [[0.5, 0.75, 1, 1.5], [0.5, 0.6, 0.9, 1.25], [0.75, 0.6, 0.8, 1.1], [1, 0.9, 0.8, 0.7], [1.5, 1.25, 1.1, 0.7]];
  const neighborsIndptr = Int32Array.of(0, 5, 9, 13, 17, 21, 25);
  const neighborsIndices = Int32Array.from([1, 2, 3, 4, 5, ...[1, 2, 3, 4, 5].flatMap(i => [1, 2, 3, 4, 5].filter(j => j !== i))]);
  const neighborsDistances = Float32Array.from([...far, ...near.flat()]);
  for (const perplexity of [1.5, 2, 3.5]) {
    const { outputs, summary } = runInline(NEIGHBOR_GRAPH_WEIGHTS, { params: { kernel: 'perplexity', perplexity }, inputs: { neighborsIndptr, neighborsIndices, neighborsDistances } });
    assert.deepEqual([summary.cellsFewNeighbors, summary.cellsTiedNearest], [0, 0]);
    const p = [...outputs.data.subarray(outputs.indptr[0], outputs.indptr[1])].map(value => 12 * value);
    assert.deepEqual([...outputs.indices.subarray(outputs.indptr[0], outputs.indptr[1])], [1, 2, 3, 4, 5]);
    const entropy = -p.reduce((sum, value) => sum + value * Math.log(value), 0);
    assert.ok(Math.abs(p.reduce((sum, value) => sum + value, 0) - 1) < 1e-6, `perplexity ${perplexity}: the conditionals sum to 1`);
    // The float32 rounding of each weight, not the bisection, bounds what is recovered.
    assert.ok(Math.abs(entropy - Math.log(perplexity)) < 1e-6, `perplexity ${perplexity}: entropy ${entropy}, not ${Math.log(perplexity)}`);
    for (let at = 1; at < p.length; at++) assert.ok(p[at] < p[at - 1], 'a farther neighbour weighs less');
  }
  // A cell whose neighbours are all at one distance weighs them alike and takes no step; a perplexity no row can hold
  // ends every bisection at its limit, as near uniform as the precision makes it.
  const even = runInline(NEIGHBOR_GRAPH_WEIGHTS, { params: { kernel: 'perplexity', perplexity: 1.5 }, inputs: { neighborsIndptr: Int32Array.of(0, 2, 3, 4), neighborsIndices: Int32Array.of(1, 2, 0, 0), neighborsDistances: Float32Array.of(2, 2, 2, 2) } });
  assert.equal(even.summary.perplexitySteps, 0);
  // Cell 0 gives each of its two 1/2, each of the others gives cell 0 all of its: (1/2 + 1) / 2m, m = 3.
  assert.deepEqual([...even.outputs.data], [0.25, 0.25, 0.25, 0.25]);
  const over = runInline(NEIGHBOR_GRAPH_WEIGHTS, { params: { kernel: 'perplexity', perplexity: 9 }, inputs: { neighborsIndptr, neighborsIndices, neighborsDistances } });
  assert.deepEqual([over.summary.cellsFewNeighbors, over.summary.cellsTiedNearest], [6, 0], 'more perplexity than neighbours: below the target at every precision');
  assert.equal(over.summary.perplexitySteps, 6 * PERPLEXITY_SEARCHES.openTSNE.steps);
  // The other side: a cell with five neighbours tied at its nearest distance holds an entropy of at least log 5 at
  // any precision, over a perplexity of 2's target; a perplexity under 1 asks an entropy under 0 of every cell.
  const tied = runInline(NEIGHBOR_GRAPH_WEIGHTS, {
    params: { kernel: 'perplexity', perplexity: 2 },
    inputs: { neighborsIndptr: Int32Array.of(0, 6, 7, 8, 9, 10, 11, 12), neighborsIndices: Int32Array.of(1, 2, 3, 4, 5, 6, 0, 0, 0, 0, 0, 0), neighborsDistances: Float32Array.of(0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1) },
  });
  assert.deepEqual([tied.summary.cellsFewNeighbors, tied.summary.cellsTiedNearest], [0, 1]);
  const under = runInline(NEIGHBOR_GRAPH_WEIGHTS, { params: { kernel: 'perplexity', perplexity: 0.5 }, inputs: { neighborsIndptr, neighborsIndices, neighborsDistances } });
  assert.deepEqual([under.summary.cellsFewNeighbors, under.summary.cellsTiedNearest], [0, 6]);
});

test('the perplexity kernel reads the distances a run of the weights writes as it reads a stored graph', () => {
  // The planted set's exact 90 neighbours, searched and weighed by UMAP's kernel as a neighbors step does: its
  // distances matrix, rows nearest first, read by the perplexity kernel.
  const { tsne, P } = referenceAffinities('synthetic');
  const set = EMBEDDING_REFERENCE.datasets.synthetic;
  const [n, d] = set.latent.shape;
  // t-SNE's neighbours at perplexity 30 on 300 cells: 3 × 30 others.
  const nNeighbors = tsne.k + 1;
  const lists = runInline(NEIGHBOR_EXACT, { params: { d, k: nNeighbors - 1 }, inputs: { latent: Float32Array.from(embeddingArray(set.latent)) }, kernels: twin }).outputs;
  const made = weightsOf(lists, nNeighbors).outputs;
  const affinities = inputs => runInline(NEIGHBOR_GRAPH_WEIGHTS, { params: { kernel: 'perplexity', perplexity: tsne.effectivePerplexity }, inputs }).outputs;
  const run = affinities({ neighborsIndptr: made.distancesIndptr, neighborsIndices: made.distancesIndices, neighborsDistances: made.distancesData });

  // The same rows as the reader hands a stored graph over, columns ascending: the same bytes.
  const stored = { neighborsIndptr: made.distancesIndptr, neighborsIndices: new Int32Array(made.distancesIndices.length), neighborsDistances: new Float32Array(made.distancesData.length) };
  for (let i = 0; i < n; i++) {
    const first = made.distancesIndptr[i];
    const order = [...made.distancesIndices.subarray(first, made.distancesIndptr[i + 1]).keys()].sort((a, b) => made.distancesIndices[first + a] - made.distancesIndices[first + b]);
    order.forEach((at, e) => {
      stored.neighborsIndices[first + e] = made.distancesIndices[first + at];
      stored.neighborsDistances[first + e] = made.distancesData[first + at];
    });
  }
  const read = affinities(stored);
  for (const name of ['indptr', 'indices', 'data']) assert.deepEqual(read[name], run[name], `${name}: the same bytes`);

  // openTSNE's P, where the cells' neighbours are the same: scikit-learn's search breaks a tie at a row's last
  // distance (the planted pair at distance 0) towards the larger cell, this one towards the smaller.
  const reference = embeddingGraph(tsne.neighbors);
  const differ = new Set();
  for (let i = 0; i < n; i++) {
    const mine = new Set(made.distancesIndices.subarray(made.distancesIndptr[i], made.distancesIndptr[i + 1]));
    if (reference.indices.subarray(reference.indptr[i], reference.indptr[i + 1]).some(j => !mine.has(j))) differ.add(i);
  }
  assert.ok(differ.size <= 2, `${[...differ]}: rows whose neighbours differ`);
  for (const i of differ) {
    const at = made.distancesIndptr[i + 1] - 1;
    assert.deepEqual(set.pairAtDistance0.includes(made.distancesIndices[at]), true, `row ${i} differs at a tie between the planted pair`);
  }
  const mine = entriesOf(run);
  const theirs = entriesOf(P);
  let compared = 0;
  for (const key of new Set([...mine.keys(), ...theirs.keys()])) {
    if (key.split(' ').some(cell => differ.has(Number(cell)))) continue;
    // The search's float32 distances and scikit-learn's differ in their last bits.
    const [a, b] = [mine.get(key) ?? 0, theirs.get(key) ?? 0];
    assert.ok(Math.abs(a - b) <= 1e-5 * Math.max(a, b), `${key}: ${a} is not ${b}`);
    compared++;
  }
  assert.ok(compared > 0.99 * theirs.size);
});

test('a share of the cells never costs more than a larger share', () => {
  const cells = 561947;
  assertCostsRise([0.1, 0.25, 0.5, 1].map(share => {
    const n = Math.round(cells * share);
    return costOf(NEIGHBOR_WEIGHTS, { nNeighbors: 15, kernel: 'umap' }, { knnIndices: n * 14, knnDistances: n * 14 });
  }), 'neighbor-weights');
  for (const [kernel, more] of [['adaptive', { scaleNeighbor: 10 }], ['distance', {}]]) {
    assertCostsRise([0.1, 0.25, 0.5, 1].map(share => {
      const n = Math.round(cells * share);
      return costOf(NEIGHBOR_WEIGHTS, { nNeighbors: 30, kernel, ...more }, { knnIndices: n * 29, knnDistances: n * 29 });
    }), `neighbor-weights, ${kernel}`);
  }
  assertCostsRise([0.1, 0.25, 0.5, 1].map(share => {
    const n = Math.round(cells * share);
    return costOf(NEIGHBOR_GRAPH_WEIGHTS, { kernel: 'perplexity', perplexity: 30 }, { neighborsIndptr: n + 1, neighborsIndices: n * 90, neighborsDistances: n * 90 });
  }), 'neighbor-graph-weights, perplexity');
  // Reference mapping at Suo's split: a share of the query cells on the whole reference, and the query on a share of
  // the reference.
  assertCostsRise([0.1, 0.25, 0.5, 1].map(share => {
    const n = Math.round(280_848 * share);
    return costOf(QUERY_WEIGHTS, { k: 15, references: 281_099 }, { knnIndices: n * 15, knnDistances: n * 15 });
  }), 'query-weights, a share of the query');
  assertCostsRise([0.1, 0.25, 0.5, 1].map(share => costOf(QUERY_WEIGHTS, { k: 15, references: Math.round(281_099 * share) }, { knnIndices: 280_848 * 15, knnDistances: 280_848 * 15 })), 'query-weights, a share of the reference');
  assertCostsRise([0.1, 0.25, 0.5, 1].map(share => {
    const n = Math.round(cells * share);
    return costOf(LISI, { perplexity: 30, batchClasses: 25, labelClasses: 69 }, { neighborsIndptr: n + 1, neighborsIndices: n * 90, neighborsDistances: n * 90, batch: n, labels: n });
  }), 'lisi');
});

test('the perplexity\'s search: the squaring search handed √c weighs as the plain one handed c, and each steps as its reference', () => {
  // Whole numbers whose squares float32 holds exactly: the costs the two searches read are the same numbers.
  const roots = Float32Array.of(1, 2, 2, 3, 5, 7, 8, 11, 12, 13);
  const costs = Float32Array.from(roots, root => root * root);
  for (const [name, search] of Object.entries(PERPLEXITY_SEARCHES)) {
    for (const perplexity of [1.5, 3, 6, 20]) {
      const squared = new Float64Array(PERPLEXITY_FOUND_LENGTH);
      const plain = new Float64Array(PERPLEXITY_FOUND_LENGTH);
      const beta = perplexityPrecision(roots, 0, roots.length, true, Math.log(perplexity), search, squared);
      assert.equal(perplexityPrecision(costs, 0, costs.length, false, Math.log(perplexity), search, plain), beta, `${name} at ${perplexity}`);
      assert.deepEqual(plain, squared, `${name} at ${perplexity}: what it found`);
      const side = perplexity >= roots.length ? PERPLEXITY_SIDE.below : PERPLEXITY_SIDE.reached;
      assert.equal(plain[PERPLEXITY_FOUND.side], side, `${name} at ${perplexity}: the side`);
      if (side === PERPLEXITY_SIDE.reached) assert.ok(Math.abs(plain[PERPLEXITY_FOUND.entropy] - Math.log(perplexity)) <= search.tolerance, `${name} at ${perplexity}`);
      else assert.equal(plain[PERPLEXITY_FOUND.steps], search.steps);
    }
  }
  // harmony's search is scib's: from 1, doubled or halved until bracketed, then bisected; Newton's steps reach the
  // target in fewer evaluations.
  const found = new Float64Array(PERPLEXITY_FOUND_LENGTH);
  const scib = scibSearch(Array.from(costs), Math.log(3));
  assert.equal(perplexityPrecision(costs, 0, costs.length, false, Math.log(3), PERPLEXITY_SEARCHES.harmony, found), scib.beta);
  assert.equal(found[PERPLEXITY_FOUND.steps], scib.evaluations);
  perplexityPrecision(costs, 0, costs.length, false, Math.log(3), PERPLEXITY_SEARCHES.openTSNE, found);
  assert.ok(found[PERPLEXITY_FOUND.steps] < scib.evaluations);
});

test('the LISI by hand: categories of equal weight, one category, a row of one, no neighbour, neighbours of no category', () => {
  // Batches of cells 0 … 7: 0, 1, 0, 1, none, none, 0, none.
  // Cell 0's four neighbours at one distance, two of each batch: p = 1/4 each, masses 1/2, Simpson 1/2, LISI 2.
  // Cell 1's two neighbours are of one batch, at two distances: LISI 1. Cell 2 lists one neighbour: −1 (scib's mark
  // of an entropy of 0). Cell 3 lists none: NaN. Cell 4's neighbours are of no batch: NaN. Cell 5's two neighbours at
  // one distance, one of no batch: its one batch holds all the mass of the neighbours that have one, LISI 1 (not the 4
  // of a mass of 1/2 left unrenormalised). Cell 6's two at one
  // distance, one of each batch: 2. Cell 7's two are of one batch: 1.
  const neighborsIndptr = Int32Array.of(0, 4, 6, 7, 7, 9, 11, 13, 15);
  const neighborsIndices = Int32Array.of(1, 2, 3, 6, 0, 2, 0, 5, 7, 0, 4, 0, 1, 6, 0);
  const neighborsDistances = Float32Array.of(2, 2, 2, 2, 1, 1.5, 0.5, 1, 2, 1, 1, 1, 1, 1, 3);
  const codes = Int32Array.of(0, 1, 0, 1, -1, -1, 0, -1, ...new Array(8).fill(0));
  const { lisi, summary } = lisiOf({ neighborsIndptr, neighborsIndices, neighborsDistances }, 2, [2, 1], codes);
  assert.deepEqual([...lisi.subarray(0, 8)], [2, 1, -1, NaN, NaN, 1, 2, 1]);
  assert.deepEqual([...lisi.subarray(8)], [1, 1, -1, NaN, 1, 1, 1, 1], 'one category: 1 wherever a neighbour holds it');
  assert.deepEqual([summary.cellsNoEntropy, summary.weighed, summary.entries], [1, 7, 15]);
});

test('the LISI is one result however a row is ordered and whichever labelings run beside it', () => {
  const rng = makeStream(5);
  const n = 400;
  const graph = exampleGraph(rng, { n, d: 4, k: 30, duplicates: 6, fewer: 7, empty: 2 });
  const codes = Int32Array.from({ length: 2 * n }, (_, at) => (at % 17 === 0 ? -1 : rng.below(at < n ? 3 : 9)));
  const both = lisiOf(graph, 10, [3, 9], codes).lisi;
  for (const [l, classes] of [[0, 3], [1, 9]]) {
    const alone = lisiOf(graph, 10, [classes], codes.slice(l * n, (l + 1) * n)).lisi;
    assert.deepEqual(alone, both.slice(l * n, (l + 1) * n), `labeling ${l} alone`);
  }
  // Each row in ascending column order, as the reader hands a stored graph over.
  const stored = { neighborsIndptr: graph.neighborsIndptr, neighborsIndices: graph.neighborsIndices.slice(), neighborsDistances: graph.neighborsDistances.slice() };
  for (let i = 0; i < n; i++) {
    const first = graph.neighborsIndptr[i];
    const order = [...graph.neighborsIndices.subarray(first, graph.neighborsIndptr[i + 1]).keys()].sort((a, b) => graph.neighborsIndices[first + a] - graph.neighborsIndices[first + b]);
    order.forEach((at, e) => {
      stored.neighborsIndices[first + e] = graph.neighborsIndices[first + at];
      stored.neighborsDistances[first + e] = graph.neighborsDistances[first + at];
    });
  }
  assert.deepEqual(lisiOf(stored, 10, [3, 9], codes).lisi, both);
});

test('the LISI refuses what is no graph of distances or no labeling of its cells', () => {
  const graph = { neighborsIndptr: Int32Array.of(0, 1, 2), neighborsIndices: Int32Array.of(1, 0), neighborsDistances: Float32Array.of(1, 1) };
  const two = Int32Array.of(0, 1);
  const run = (params, inputs) => runInline(LISI, { params: { perplexity: 2, batchClasses: 2, labelClasses: null, ...params }, inputs: { ...graph, batch: two, labels: new Int32Array(0), ...inputs } });
  // Each refusal names what it refuses.
  const refused = (params, inputs, name) => assert.throws(() => run(params, inputs), error => error instanceof RangeError && error.message.includes(name), name);
  assert.deepEqual(run({}, {}).outputs.batchLisi, Float32Array.of(-1, -1), 'a cell of one neighbour: −1');
  for (const perplexity of [0, -1, NaN, Infinity, null]) refused({ perplexity }, {}, 'perplexity');
  for (const batchClasses of [1.5, -1, null]) refused({ batchClasses }, {}, 'batchClasses');
  refused({ labelClasses: 2.5 }, {}, 'labelClasses');
  refused({ labelClasses: 2 }, {}, 'labels');
  refused({}, { labels: two }, 'labels');
  refused({}, { batch: Int32Array.of(0) }, 'batch');
  refused({}, { batch: Int32Array.of(0, 2) }, 'category');
  refused({ labelClasses: 1 }, { labels: Int32Array.of(0, 1) }, 'category');
  refused({}, { neighborsIndices: Int32Array.of(1) }, 'column');
  // A row that lists a cell twice (or itself) lists more than the other cells: no graph of distances.
  refused({}, { neighborsIndptr: Int32Array.of(0, 2, 3), neighborsIndices: Int32Array.of(1, 1, 0), neighborsDistances: Float32Array.of(1, 1, 1) }, 'row');
  // Cells none of whose weighed neighbours has a category: no cell has a LISI of that labeling, which is refused by
  // code, naming the labeling (a median of no cell says nothing).
  const three = { neighborsIndptr: Int32Array.of(0, 2, 4, 6), neighborsIndices: Int32Array.of(1, 2, 0, 2, 0, 1), neighborsDistances: Float32Array.of(1, 2, 1, 3, 2, 3) };
  const none = Int32Array.of(-1, -1, -1);
  const lisiNone = (params, inputs, labeling) => assert.throws(
    () => runInline(LISI, { params: { perplexity: 1.5, batchClasses: 2, labelClasses: null, ...params }, inputs: { ...three, batch: Int32Array.of(0, 1, 0), labels: new Int32Array(0), ...inputs } }),
    error => error instanceof KernelRefusal && error.code === 'lisi-none' && error.facts.labeling === labeling,
  );
  lisiNone({}, { batch: none }, 'batch');
  lisiNone({ labelClasses: 3 }, { labels: none }, 'labels');
});

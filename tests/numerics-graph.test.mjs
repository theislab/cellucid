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
 * - t-SNE's perplexity kernel, which reads a graph of distances: openTSNE's
 *   P from the same distances, on Pancreas and on the planted sets (a pair
 *   at distance 0, a group smaller than the neighbours, fewer cells than
 *   them, a perplexity lowered on 25 cells); each cell's conditionals at the
 *   perplexity's entropy, by hand, far from every other cell included; the
 *   graph a run of the weights writes read as a stored one.
 *
 * References: `fixtures/numerics/graph-reference.json`
 * (`scripts/generate-numerics-fixtures.py`) and
 * `fixtures/compute/embedding-reference/` (`scripts/generate-embedding-reference.py`).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { runInline } from '../assets/js/numerics/engine/inline.js';
import { NEIGHBOR_GRAPH_WEIGHTS, NEIGHBOR_WEIGHTS, PERPLEXITY_BISECTION } from '../assets/js/numerics/programs/neighbor-weights.js';
import { NEIGHBOR_EXACT } from '../assets/js/numerics/programs/neighbor-exact.js';
import { NEIGHBOR_SEARCH } from '../assets/js/numerics/programs/neighbor-search.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { twin } from './helpers/numerics-twin.mjs';
import { EMBEDDING_REFERENCE, embeddingArray, embeddingGraph } from './helpers/embedding-reference.mjs';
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
  for (const example of NEIGHBOR_SEARCH.examples) {
    const lists = runInline(NEIGHBOR_SEARCH, { params: example.params, inputs: example.inputs(makeStream(1)), kernels: twin });
    if (lists.outputs.knnIndices.length === 0) continue;
    const { outputs, summary } = weightsOf(lists.outputs, example.params.k + 1);
    assertSymmetricGraph(outputs, example.name);
    assert.equal(summary.cells, lists.outputs.knnIndices.length / example.params.k);
    assert.equal(summary.listed, lists.outputs.knnIndices.filter(j => j >= 0).length);
  }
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

/** openTSNE's P and its distances, of a set of the embedding references, as the kernel takes and gives them. */
function referenceAffinities(name) {
  const { tsne } = EMBEDDING_REFERENCE.datasets[name];
  const neighbors = embeddingGraph(tsne.neighbors);
  return {
    tsne,
    inputs: { neighborsIndptr: Int32Array.from(neighbors.indptr), neighborsIndices: neighbors.indices, neighborsDistances: Float32Array.from(neighbors.data) },
    P: embeddingGraph(tsne.P),
  };
}

/** The entries of a graph by `row column`, a stored zero left out (it weighs nothing). */
function entriesOf({ indptr, indices, data }) {
  const entries = new Map();
  for (let i = 0; i + 1 < indptr.length; i++) for (let e = indptr[i]; e < indptr[i + 1]; e++) if (data[e] !== 0) entries.set(`${i} ${indices[e]}`, data[e]);
  return entries;
}

test('the perplexity kernel gives openTSNE\'s P on the same distances', () => {
  for (const name of Object.keys(EMBEDDING_REFERENCE.datasets)) {
    const { tsne, inputs, P } = referenceAffinities(name);
    const { outputs, summary } = runInline(NEIGHBOR_GRAPH_WEIGHTS, { params: { kernel: 'perplexity', perplexity: tsne.effectivePerplexity }, inputs });
    assertSymmetricGraph(outputs, name);
    assert.deepEqual([summary.cellsFewNeighbors, summary.cellsTiedNearest], [0, 0], `${name}: every cell reaches the perplexity`);
    const mine = entriesOf(outputs);
    const theirs = entriesOf(P);
    // openTSNE stores the pairs that underflow float32 as zeros (the planted set's small group); neither holds a weight
    // the other does not.
    assert.deepEqual([...mine.keys()].sort(), [...theirs.keys()].sort(), `${name}: the same pairs`);
    let total = 0;
    let largest = 0;
    let most = 0;
    let apart = 0;
    let moved = 0;
    for (const [key, value] of theirs) {
      total += mine.get(key);
      largest = Math.max(largest, value);
      most = Math.max(most, Math.abs(mine.get(key) - value));
      moved += Math.abs(mine.get(key) - value);
      // Two precisions whose entropies are each within the tolerance of the target weigh an entry alike to about a
      // millionth of it.
      if (Math.abs(mine.get(key) - value) > 1e-6 * value) apart++;
    }
    assert.ok(Math.abs(total - 1) < 1e-6, `${name}: P sums to ${total}`);
    if (name !== 'pancreas') {
      assert.equal(apart, 0, `${name}: every entry within a millionth of openTSNE's`);
      continue;
    }
    // On Pancreas openTSNE leaves three cells' conditionals 4e-6 to 2e-4 off the entropy it bisects for, where this
    // kernel holds every cell within the tolerance (the test after this one): their pairs move, by a share of P too
    // small to move a layout.
    assert.ok(apart <= theirs.size / 500, `${name}: ${apart} entries are more than a millionth from openTSNE's`);
    assert.ok(most <= 5e-5 * largest, `${name}: an entry moved ${most}, ${most / largest} of the largest`);
    assert.ok(moved <= 1e-7, `${name}: P moved ${moved} in all`);
  }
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
  assert.equal(over.summary.perplexitySteps, 6 * PERPLEXITY_BISECTION.steps);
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
});

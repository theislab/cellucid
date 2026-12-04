/**
 * The ForceAtlas2 layout (`assets/js/numerics/programs/forceatlas2.js`).
 *
 * - The rule: with the exact repulsion (θ = 0, the direct sum), its first
 *   steps from the references' starts are `fa2_modified`'s (scanpy's
 *   ForceAtlas2, `scripts/generate-embedding-reference.py --forceatlas2`)
 *   after 1, 2, 3 and 10 iterations, on the planted set and on Pancreas.
 * - The forces: a star's leaves rest on the ring where the paper's forces
 *   balance, and move towards it from either side, in 2D and 3D.
 * - The picture: two parts of a planted graph come apart from one cloud.
 * - Rows with no place: NaN, pushing and pulling nothing; with no edge, the
 *   others are laid out as without them, bit for bit.
 * - The movement is each iteration's mean step over the layout's size.
 * - What is refused, by name, and forces past a double, by their code.
 *
 * The same bits on gangs, transports and engines: the program's examples
 * (`numerics-programs.test.mjs` and the determinism specs). The kept share
 * against `fa2_modified`'s on Pancreas is the method's validation.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { runInline } from '../assets/js/numerics/engine/inline.js';
import { FORCEATLAS2 } from '../assets/js/numerics/programs/forceatlas2.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { TREE_LEAF_POINTS, TREE_LEVELS } from '../assets/js/numerics/space-tree.js';
import { datasetReader, readGraph } from './helpers/dataset-folder.mjs';
import { EMBEDDING_REFERENCE, FORCEATLAS2_REFERENCE, embeddingArray, embeddingGraph } from './helpers/embedding-reference.mjs';

/** scanpy's settings (`tl.draw_graph`), the recipe's tree. */
const SETTINGS = { scaling: 2, gravity: 1, tolerance: 1, theta: 1.2 };

function layout(start, graph, { dim = 2, iterations, ...settings }) {
  return runInline(FORCEATLAS2, {
    params: { dim, iterations, ...SETTINGS, levels: TREE_LEVELS[dim], leafPoints: TREE_LEAF_POINTS, ...settings },
    inputs: { start, indptr: graph.indptr, indices: graph.indices, data: graph.data },
  });
}

/** The root mean square of a 2D layout's distances to the origin. */
function rmsRadius(positions) {
  let sum = 0;
  for (let t = 0; t < positions.length; t++) sum += positions[t] * positions[t];
  return Math.sqrt(sum / (positions.length / 2));
}

/**
 * The largest distance of the exact layout after each of the reference's
 * steps from `fa2_modified`'s, over the size of the reference's layout
 * (float32, as both are kept). Measured: the planted set 0 at steps 1 to 3
 * and 9e-10 at its tenth; Pancreas 1e-7 at steps 1 to 3 (float32's own
 * rounding) and 1.4e-4 at its tenth, where the steps after the seventh grow
 * the last bits of a sum made in the tree's order, not the reference's
 * (the global speeds of all ten steps are the same doubles; developer doc
 * 40). The bars are about ten times those.
 */
const STEP_BARS = { synthetic: { 1: 1e-9, 2: 1e-9, 3: 1e-9, 10: 1e-8 }, pancreas: { 1: 1e-6, 2: 1e-6, 3: 1e-6, 10: 1e-3 } };

function assertFirstSteps(name, graph) {
  const reference = FORCEATLAS2_REFERENCE.datasets[name];
  const start = embeddingArray(reference.start.values);
  for (const step of reference.exact.steps) {
    const expected = embeddingArray(step.layout);
    const { positions } = layout(start, graph, { iterations: step.iterations, theta: 0 }).outputs;
    let most = 0;
    for (let t = 0; t < expected.length; t += 2) most = Math.max(most, Math.hypot(positions[t] - expected[t], positions[t + 1] - expected[t + 1]));
    const off = most / rmsRadius(expected);
    assert.ok(off <= STEP_BARS[name][step.iterations], `${name}, ${step.iterations} iterations: ${off} of the layout's size from fa2_modified's`);
  }
}

test("ForceAtlas2's exact first steps are fa2_modified's, on the planted set and on Pancreas", async t => {
  assertFirstSteps('synthetic', embeddingGraph(EMBEDDING_REFERENCE.datasets.synthetic.graph.connectivities));
  const reader = await datasetReader(t, 'pancreas.zarr');
  if (reader === null) return;
  assertFirstSteps('pancreas', await readGraph(reader, FORCEATLAS2_REFERENCE.datasets.pancreas.graph.key));
});

/** A symmetric graph from its edges `[i, j, w]`, columns ascending. */
function graphOf(n, edges) {
  const rows = Array.from({ length: n }, () => new Map());
  for (const [i, j, w] of edges) {
    rows[i].set(j, w);
    rows[j].set(i, w);
  }
  const indptr = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) indptr[i + 1] = indptr[i] + rows[i].size;
  const indices = new Int32Array(indptr[n]);
  const data = new Float32Array(indptr[n]);
  rows.forEach((row, i) => [...row.keys()].sort((a, b) => a - b).forEach((j, at) => {
    indices[indptr[i] + at] = j;
    data[indptr[i] + at] = row.get(j);
  }));
  return { indptr, indices, data };
}

/** The centre of rows `rows` of a 2D layout. */
function centreOf(positions, rows) {
  let x = 0;
  let y = 0;
  for (const i of rows) {
    x += positions[2 * i];
    y += positions[2 * i + 1];
  }
  return [x / rows.length, y / rows.length];
}

test('two parts of a planted graph come apart from one cloud', () => {
  const rng = makeStream(11);
  // Two groups of 60, each vertex joined to six of its own group: one cloud at the start.
  const size = 60;
  const edges = [];
  for (let i = 0; i < 2 * size; i++) {
    const group = i < size ? 0 : size;
    for (let e = 0; e < 6; e++) {
      const j = group + rng.below(size);
      if (j !== i) edges.push([i, j, Math.fround(0.2 + 0.8 * rng.unit())]);
    }
  }
  const cloud = Float32Array.from({ length: 4 * size }, () => rng.unit() * 10 - 5);
  for (const theta of [0, 1.2]) {
    const { positions } = layout(cloud, graphOf(2 * size, edges), { iterations: 300, theta }).outputs;
    const centres = [centreOf(positions, [...Array(size).keys()]), centreOf(positions, [...Array(size).keys()].map(i => i + size))];
    for (let i = 0; i < 2 * size; i++) {
      const [own, other] = i < size ? centres : [centres[1], centres[0]];
      const there = [positions[2 * i], positions[2 * i + 1]];
      assert.ok(Math.hypot(there[0] - own[0], there[1] - own[1]) < Math.hypot(there[0] - other[0], there[1] - other[1]), `θ ${theta}: vertex ${i} lies nearer its own part's centre`);
    }
  }
});

/**
 * A star of `leaves` leaves on a ring of radius `radius` around its hub at
 * the origin, in the plane of the first two axes, every edge of weight `w`.
 */
function star(leaves, radius, w, dim) {
  const start = new Float32Array(dim * (leaves + 1));
  for (let leaf = 0; leaf < leaves; leaf++) {
    start[dim * (leaf + 1)] = radius * Math.cos((2 * Math.PI * leaf) / leaves);
    start[dim * (leaf + 1) + 1] = radius * Math.sin((2 * Math.PI * leaf) / leaves);
  }
  return { start, graph: graphOf(leaves + 1, Array.from({ length: leaves }, (_, leaf) => [0, leaf + 1, w])) };
}

test("a star's leaves rest on the ring where the paper's forces balance, and move towards it from either side", () => {
  // On a ring of radius r about a hub of degree L, a leaf (degree 1) is pushed out by the hub, k_r · 2 (L + 1) / r
  // (Eq. 2), and by the other leaves, whose pushes k_r · 2 · 2 / d add to (L − 1) / (2r) of k_r · 4 along the radius
  // on a ring; it is pulled in by its edge, w r (Eq. 1, 6), and by gravity, k_g · 2 (Eq. 4). They balance where
  // w r² + 2 k_g r = 4 k_r L.
  const leaves = 12;
  for (const dim of [2, 3]) {
    for (const [scaling, gravity, w] of [[2, 1, 1], [1.5, 0.5, 0.25]]) {
      const ring = (-2 * gravity + Math.sqrt(4 * gravity * gravity + 16 * w * scaling * leaves)) / (2 * w);
      const offRing = (positions, what) => {
        let most = 0;
        for (let leaf = 1; leaf <= leaves; leaf++) {
          let r2 = 0;
          for (let axis = 0; axis < dim; axis++) r2 += (positions[dim * leaf + axis] - positions[axis]) ** 2;
          most = Math.max(most, Math.abs(Math.sqrt(r2) / ring - 1));
        }
        assert.ok(Number.isFinite(most), what);
        return most;
      };
      for (const from of [1, 0.5, 2]) {
        const { start, graph } = star(leaves, ring * from, w, dim);
        const settings = { dim, scaling, gravity, theta: 0 };
        const what = `${dim}D, k_r ${scaling}, k_g ${gravity}, w ${w}, from ${from} of the ring`;
        const early = offRing(layout(start, graph, { ...settings, iterations: 50 }).outputs.positions, what);
        const late = offRing(layout(start, graph, { ...settings, iterations: 200 }).outputs.positions, what);
        // Measured: at most 0.0021 off from the ring itself; from half or twice its radius, 0.08 to 0.38 after 50 iterations.
        if (from === 1) assert.ok(early <= 0.005 && late <= 0.005, `${what}: ${early} and ${late} off the ring`);
        else assert.ok(late < early && early < Math.abs(from - 1), `${what}: ${Math.abs(from - 1)}, then ${early}, then ${late} off the ring`);
      }
    }
  }
});

test('a row with no place is NaN and moves nothing; with no edge, the others are laid out as without it', () => {
  const rng = makeStream(5);
  const n = 150;
  const edges = [];
  for (let i = 0; i < n; i++) for (let e = 0; e < 4; e++) edges.push([i, rng.below(n), 0.5]);
  const kept = edges.filter(([i, j]) => i !== j);
  const start = Float32Array.from({ length: 2 * n }, () => rng.unit() * 20 - 10);
  for (const dim of [2, 3]) {
    const within = dim === 2 ? start : Float32Array.from({ length: 3 * n }, (_, t) => start[(t * 7) % (2 * n)] + (t % 3));
    const alone = layout(within, graphOf(n, kept), { dim, iterations: 20 });
    // Two rows more, with no place and no edge: the others' bits do not change.
    const more = new Float32Array(dim * (n + 2));
    more.set(within);
    more[dim * n] = NaN;
    more[dim * (n + 1) + dim - 1] = Infinity;
    const placedLess = layout(more, graphOf(n + 2, kept), { dim, iterations: 20 });
    assert.deepEqual(placedLess.outputs.positions.subarray(0, dim * n), alone.outputs.positions, `${dim}D: the others' layout`);
    assert.ok(placedLess.outputs.positions.subarray(dim * n).every(Number.isNaN), `${dim}D: the rows with no place are NaN`);
    assert.equal(placedLess.summary.nonFinite, 2);
    assert.equal(placedLess.summary.placed, n);
    // A row with no place that has edges: it pulls nothing, and every other row stays finite.
    const pulled = within.slice();
    pulled[dim * 3] = NaN;
    const { positions } = layout(pulled, graphOf(n, kept), { dim, iterations: 20 }).outputs;
    for (let i = 0; i < n; i++) {
      for (let axis = 0; axis < dim; axis++) assert.equal(Number.isNaN(positions[dim * i + axis]), i === 3, `${dim}D: row ${i}`);
    }
    // Forces past what a double holds are refused, by their code, at the iteration they reach it.
    assert.throws(() => layout(within, graphOf(n, kept), { dim, iterations: 6, scaling: 1e300 }), error => error instanceof KernelRefusal && error.code === 'forces-past-double' && error.facts.iteration === 0);
  }
});

test("the movement is each iteration's mean step over the layout's root mean square distance to the origin", () => {
  const reference = FORCEATLAS2_REFERENCE.datasets.synthetic;
  const graph = embeddingGraph(EMBEDDING_REFERENCE.datasets.synthetic.graph.connectivities);
  const start = embeddingArray(reference.start.values);
  const last = layout(start, graph, { iterations: 12 });
  const before = layout(start, graph, { iterations: 11 });
  assert.deepEqual(before.outputs.movement, last.outputs.movement.subarray(0, 11), 'the movement of the iterations both ran');
  const now = last.outputs.positions;
  const then = before.outputs.positions;
  let steps = 0;
  for (let t = 0; t < now.length; t += 2) steps += Math.hypot(now[t] - then[t], now[t + 1] - then[t + 1]);
  const expected = steps / (now.length / 2) / rmsRadius(now);
  // The positions are kept as float32, the movement from their float64.
  assert.ok(Math.abs(last.outputs.movement[11] - expected) <= 1e-5 * expected, `the last iteration's ${last.outputs.movement[11]} against ${expected}`);
  assert.equal(last.summary.movement, last.outputs.movement[11]);
});

test('what is no layout is refused, by name', () => {
  const graph = { indptr: Int32Array.of(0, 0), indices: new Int32Array(0), data: new Float32Array(0) };
  const start = Float32Array.of(1, 2);
  for (const [settings, words] of [
    [{ dim: 4 }, /2 or 3 dimensions/],
    [{ iterations: 0 }, /iterations is 0/],
    [{ scaling: 0 }, /scaling is 0/],
    [{ gravity: -1 }, /gravity is -1/],
    [{ tolerance: Infinity }, /tolerance is Infinity/],
    [{ theta: NaN }, /theta is NaN/],
    [{ levels: 17 }, /levels is 17/],
    [{ leafPoints: 0 }, /leafPoints is 0/],
  ]) {
    assert.throws(() => layout(start, graph, { iterations: 1, ...settings }), error => /Program 'forceatlas2'/.test(error.message) && words.test(error.message), JSON.stringify(settings));
  }
  assert.throws(() => layout(Float32Array.of(1, 2, 3), graph, { iterations: 1 }), /the start holds 3 values, not 2 for each of the graph's 1 vertex/);
});

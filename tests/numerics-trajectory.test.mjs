/**
 * The trajectory's graph programs: what their bytes are, where
 * `tests/numerics-programs.test.mjs` holds that they are the same bytes
 * whoever computes them.
 *
 * The locality order (`assets/js/numerics/programs/graph-order.js`):
 *
 * - Cases worked out by hand: two cliques and isolated vertices, a path, a
 *   star, a cycle, one vertex with and without a weight of its own, none.
 *   Each segment is the order a breadth-first search from its smallest
 *   vertex visits it.
 * - On any graph: `perm` and `inv` are inverse permutations; each segment is
 *   one connected component, whole, its rows contiguous; segments fall in
 *   size, equal sizes by their smallest vertex; the isolated vertices are
 *   last, ascending; every edge lies inside a segment; `label` names each
 *   vertex's segment.
 * - Locality: a path's edges span at most two rows, and a grid whose
 *   vertices are numbered at random comes out with a bandwidth of a few
 *   times its width, where the numbering it was handed spreads its edges
 *   over the whole range.
 * - The order is the graph's alone: the same graph renumbered gives
 *   segments of the same sizes in the same places.
 *
 * The groups' graph (`assets/js/numerics/programs/paga.js`) and what it is
 * made with (`union-find.js`, `force-layout.js`):
 *
 * - Disjoint sets: a join is refused within a set, the larger set roots
 *   the join, equal sizes the smaller root.
 * - The layout: two nodes joined by an edge of weight `w` come to rest at
 *   `k·w^(−1/3)` apart; a layout is the same bits whatever span its
 *   iterations are run in; two nodes at one place are pushed apart.
 * - PAGA by hand: two and three groups counted from a directed graph, its
 *   expected edges and connectivities worked out here; a category with no
 *   cell, cells with no group; ties in the tree go to the smaller pair; the
 *   tree is a forest where the groups are not all joined; the same numbers
 *   for the cells renumbered; a share of the cells never costs more.
 *
 * The leading eigenpairs of a graph's operator
 * (`assets/js/numerics/programs/graph-eigen.js`), with the locality order
 * `graph-order` makes:
 *
 * - Against the dense eigen problem of the whole operator (`sym-eigen.js`),
 *   both normalisations, with and without weights of the vertices' own, by
 *   the iteration and by the dense solve of each connected part: the
 *   eigenvalues to 10⁻¹², each vector an eigenvector (residual of its
 *   float32 values) of length 1, the sign rule, NaN on a vertex in no part.
 * - Closed forms: a path's eigenvalues `cos(πj/(n − 1))`, a cycle's
 *   `cos(2πj/n)` each twice, a complete graph's `1` and `−1/(n − 1)`, a
 *   star's `1` and `0` with its `−1` never answered.
 * - Components: each part's own eigenvalue 1 with its vector on that part
 *   alone and 0 elsewhere, in the order of the parts' sizes; more pairs asked
 *   than the graph holds answer NaN.
 * - The work is fixed: the products a run makes follow its rounds and the
 *   degree rule, whatever the graph; the filter's degree is cut where it
 *   would amplify more than the rule allows.
 * - The same graph renumbered gives the same eigenvalues and vectors (to the
 *   iteration's accuracy), each vector moved with its vertex.
 *
 * The shortest paths (`assets/js/numerics/programs/shortest-paths.js`):
 *
 * - Every pair against Floyd and Warshall's recurrence on lengths whose
 *   sums are exact, and every row against a binary heap's search
 *   (`tests/helpers/heap-dijkstra.mjs`) bit for bit on any lengths: lengths
 *   of 0, vertices no path reaches, one vertex, a source repeated, a least
 *   length far below the longest (the width over it). The search is the
 *   WebAssembly kernel's, and its twin gives the same bytes on every case.
 * - The distances are the graph's alone: in the order `graph-order` makes,
 *   in the file's order and in any other, and with `D` cut in any number of
 *   rows a block, the same bytes; the summary is the count, sum and sum of
 *   squares of the finite distances.
 * - A search answers `AGAIN` before it has reached 2¹⁶ more vertices, so a
 *   stop or a lending reaches its worker within a step.
 * - Lengths that are no length, a source that is no vertex and an order of
 *   another graph are refused.
 *
 * Palantir's programs (`waypoints.js`, `palantir-order.js`,
 * `palantir-fates.js`):
 *
 * - The space and the waypoints: each column scaled to [0, 1] exactly, a
 *   column of one value 0 and no boundary, sampling none, the count a
 *   column taken over the columns that vary; max–min sampling against a search written out
 *   here (on evenly spaced values: the ends, then the halves); the start
 *   the boundary cell nearest the root, or the root; a row with no
 *   coordinates never a waypoint; the boundary cells by the unscaled
 *   values, past a float32 tie the scaled space makes; each named
 *   category's cell by Palantir's `early_cell` rule written out here.
 * - The pseudotime against Palantir's refinement written out here, every
 *   cell at once from `D`: the bandwidth (Silverman's rule), the weights,
 *   the perspectives, the stop; a part the start does not reach has none.
 * - The fates against the chain written out here (its neighbours, scales,
 *   edges and absorption, solved densely): the fates and the entropy; a
 *   named category's cell at an end, else its latest; a state from which no
 *   terminal state is reached and the cells only it weighs on have none;
 *   fewer than two terminal states keep the outputs' shape.
 * - End to end, through the neighbour search, the graph and the shortest
 *   paths: a planted Y's pseudotime follows its arc length, each arm's
 *   cells lead to their own arm, the entropy is highest on the stem, and
 *   the terminal states found are the arms' ends; on Palantir's own
 *   multiscale spaces of Pancreas (`trajectory-reference/palantir.json`),
 *   Palantir's four terminal cells, each its own category, are the cells at
 *   an end the rule takes, and the pseudotime, the leading fate and the
 *   entropy agree with Palantir's own runs within Palantir's spread from
 *   seed to seed. That test holds the programs on Palantir's spaces; the
 *   method's own chain, its diffusion maps and its rule on the categories,
 *   is held to the same bars in `compute-validation-palantir`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { readFileSync } from 'node:fs';

import { rowsInput } from '../assets/js/numerics/engine/handoff.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { FORCE_LAYOUT_ITERATIONS, forceLayoutIterate, forceLayoutSpacing, forceLayoutStart, forceLayoutTemperature } from '../assets/js/numerics/force-layout.js';
import { symmetricEigen, symmetricEigenValuesAt, symmetricEigenWorkLength } from '../assets/js/numerics/linalg/sym-eigen.js';
import { GRAPH_EIGEN, chebyshevDegree, productsMost } from '../assets/js/numerics/programs/graph-eigen.js';
import { exampleGraph } from '../assets/js/numerics/programs/graph-input.js';
import { GRAPH_ORDER, patternOfEdges } from '../assets/js/numerics/programs/graph-order.js';
import { PAGA, PAGA_THRESHOLD, exampleCounted, graphOf } from '../assets/js/numerics/programs/paga.js';
import { buffersOf, checkedStreams, outputCutOf, rowsCut, shapeOf, workOf } from '../assets/js/numerics/program.js';
import { NEIGHBOR_EXACT } from '../assets/js/numerics/programs/neighbor-exact.js';
import { NEIGHBOR_WEIGHTS } from '../assets/js/numerics/programs/neighbor-weights.js';
import { PALANTIR_FATES } from '../assets/js/numerics/programs/palantir-fates.js';
import { PALANTIR_ORDER, examplePlanted } from '../assets/js/numerics/programs/palantir-order.js';
import { WAYPOINTS } from '../assets/js/numerics/programs/waypoints.js';
import { ORDERED_GRAPH } from '../assets/js/numerics/programs/ordered-graph.js';
import { SHORTEST_PATHS } from '../assets/js/numerics/programs/shortest-paths.js';
import { below, draw, key3, makeStream } from '../assets/js/numerics/rng.js';
import { unionFindJoin, unionFindReset, unionFindRoot } from '../assets/js/numerics/union-find.js';
import { floydWarshallDistances, heapDistances } from './helpers/heap-dijkstra.mjs';
import { assertCostsRise, costOf } from './helpers/numerics-fixtures.mjs';
import { twin } from './helpers/numerics-twin.mjs';

/** The app's WebAssembly kernels, the 32-bit build. */
const KERNELS = new WebAssembly.Module(readFileSync(new URL('../assets/wasm/numerics.wasm', import.meta.url)));

/** The order of a graph's pattern, guarded and reversed (a unit that broke the protocol would fail or differ). */
function orderOf({ indptr, indices }, selfWeight = new Float32Array(0)) {
  const inputs = { indptr, indices, selfWeight };
  const run = runInline(GRAPH_ORDER, { params: {}, inputs, guard: true });
  const reversed = runInline(GRAPH_ORDER, { params: {}, inputs, order: 'reverse' });
  for (const name of Object.keys(run.outputs)) assert.deepEqual(reversed.outputs[name], run.outputs[name], `${name}: the same reversed`);
  return run;
}

/** Every invariant of an order (module overview), checked against the graph it orders. */
function assertOrder({ indptr, indices }, selfWeight, { outputs, summary }) {
  const n = indptr.length - 1;
  const { perm, inv, label, segStart } = outputs;
  assert.equal(perm.length, n);
  assert.equal(segStart.length, summary.segments + 1);
  const seen = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    assert.equal(seen[perm[p]], 0, `vertex ${perm[p]} once`);
    seen[perm[p]] = 1;
    assert.equal(inv[perm[p]], p, `inv inverts perm at ${p}`);
  }
  const hasSelf = v => selfWeight.length > 0 && selfWeight[v] > 0;
  const placed = segStart[summary.segments];
  assert.equal(n - placed, summary.isolated);
  // The isolated: no edge and no weight of their own, ascending, label -1.
  for (let p = placed; p < n; p++) {
    const v = perm[p];
    assert.equal(indptr[v + 1] - indptr[v], 0, `isolated vertex ${v} has no edge`);
    assert.ok(!hasSelf(v), `isolated vertex ${v} has no weight of its own`);
    assert.equal(label[v], -1);
    if (p > placed) assert.ok(perm[p - 1] < v, 'the isolated ascend');
  }
  let largest = 0;
  for (let s = 0; s < summary.segments; s++) {
    const first = segStart[s];
    const end = segStart[s + 1];
    const size = end - first;
    assert.ok(size >= 1);
    largest = Math.max(largest, size);
    if (s > 0) {
      const before = segStart[s] - segStart[s - 1];
      let smallest = n;
      let smallestBefore = n;
      for (let p = first; p < end; p++) smallest = Math.min(smallest, perm[p]);
      for (let p = segStart[s - 1]; p < first; p++) smallestBefore = Math.min(smallestBefore, perm[p]);
      assert.ok(before > size || (before === size && smallestBefore < smallest), `segment ${s} follows a larger one, or an equal one with a smaller vertex`);
    }
    // One component, whole: a search from its first row reaches its rows and no others.
    const reached = new Set([perm[first]]);
    const queue = [perm[first]];
    while (queue.length > 0) {
      const v = queue.pop();
      assert.equal(label[v], s);
      for (let e = indptr[v]; e < indptr[v + 1]; e++) {
        const w = indices[e];
        assert.ok(inv[w] >= first && inv[w] < end, `the edge (${v}, ${w}) lies inside segment ${s}`);
        if (!reached.has(w)) {
          reached.add(w);
          queue.push(w);
        }
      }
    }
    assert.equal(reached.size, size, `segment ${s} is one component`);
  }
  assert.equal(summary.largest, largest);
}

/** The largest distance in the order of an edge's two rows. */
function bandwidthOf({ indptr, indices }, inv) {
  let most = 0;
  for (let v = 0; v < indptr.length - 1; v++) for (let e = indptr[v]; e < indptr[v + 1]; e++) most = Math.max(most, Math.abs(inv[v] - inv[indices[e]]));
  return most;
}

/** A graph renumbered: vertex v becomes `to[v]`. */
function renumbered({ indptr, indices }, to) {
  const n = indptr.length - 1;
  const edges = [];
  for (let v = 0; v < n; v++) for (let e = indptr[v]; e < indptr[v + 1]; e++) edges.push([to[v], to[indices[e]]]);
  return patternOfEdges(n, edges);
}

/** A random permutation of n from a seeded stream. */
function shuffled(n, seed) {
  const rng = makeStream(seed);
  const to = Int32Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = rng.below(i + 1);
    [to[i], to[j]] = [to[j], to[i]];
  }
  return to;
}

test('two cliques, isolated vertices and a vertex with only its own weight, by hand', () => {
  // A clique of 4 (vertices 1, 3, 5, 7), a clique of 3 (0, 6, 8), vertex 2 alone with a weight, 4 and 9 alone.
  const graph = patternOfEdges(10, [[1, 3], [1, 5], [1, 7], [3, 5], [3, 7], [5, 7], [0, 6], [0, 8], [6, 8]]);
  const selfWeight = new Float32Array(10);
  selfWeight[2] = 0.5;
  const run = orderOf(graph, selfWeight);
  assertOrder(graph, selfWeight, run);
  assert.deepEqual(run.summary, { segments: 3, largest: 4, isolated: 2 });
  assert.deepEqual([...run.outputs.segStart], [0, 4, 7, 8]);
  assert.deepEqual([...run.outputs.perm.subarray(7)], [2, 4, 9]);
  assert.deepEqual([...run.outputs.label], [1, 0, 2, 0, -1, 0, 1, 0, 1, -1]);
  // Without the weight, vertex 2 is isolated too.
  const bare = orderOf(graph);
  assert.deepEqual(bare.summary, { segments: 2, largest: 4, isolated: 3 });
  assert.deepEqual([...bare.outputs.perm.subarray(7)], [2, 4, 9]);
});

test('a path is laid out as two arms from its smallest vertex: each edge spans at most two rows', () => {
  const n = 40;
  const to = shuffled(n, 3);
  const edges = [];
  for (let i = 1; i < n; i++) edges.push([to[i - 1], to[i]]);
  const graph = patternOfEdges(n, edges);
  const run = orderOf(graph);
  assertOrder(graph, new Float32Array(0), run);
  assert.equal(run.outputs.perm[0], 0, 'the search starts at the smallest vertex');
  assert.ok(bandwidthOf(graph, run.outputs.inv) <= 2);
});

test('a star, a cycle, one vertex and none', () => {
  const star = patternOfEdges(7, [[3, 0], [3, 1], [3, 2], [3, 4], [3, 5], [3, 6]]);
  const starOrder = orderOf(star);
  assertOrder(star, new Float32Array(0), starOrder);
  // The search starts at the smallest vertex, a leaf, reaches the hub, then the other leaves in ascending order.
  assert.deepEqual([...starOrder.outputs.perm], [0, 3, 1, 2, 4, 5, 6]);

  const cycle = patternOfEdges(9, Array.from({ length: 9 }, (_, i) => [i, (i + 1) % 9]));
  const cycleOrder = orderOf(cycle);
  assertOrder(cycle, new Float32Array(0), cycleOrder);
  assert.equal(bandwidthOf(cycle, cycleOrder.outputs.inv), 2, 'a cycle laid out as two arms');

  const lone = orderOf({ indptr: new Int32Array(2), indices: new Int32Array(0) });
  assert.deepEqual(lone.summary, { segments: 0, largest: 0, isolated: 1 });
  assert.deepEqual([...lone.outputs.label], [-1]);
  const own = orderOf({ indptr: new Int32Array(2), indices: new Int32Array(0) }, Float32Array.of(1));
  assert.deepEqual(own.summary, { segments: 1, largest: 1, isolated: 0 });
  assert.deepEqual([...own.outputs.segStart], [0, 1]);
  const none = orderOf({ indptr: new Int32Array(1), indices: new Int32Array(0) });
  assert.deepEqual(none.summary, { segments: 0, largest: 0, isolated: 0 });
  assert.deepEqual([...none.outputs.segStart], [0]);
});

test('every invariant on planted graphs with vertices alone, entries past the graph and many components', () => {
  for (const [seed, of] of [[1, { n: 900, groups: 5, degree: 4, alone: 12, spare: 7 }], [2, { n: 3000, groups: 40, degree: 1, alone: 30 }], [3, { n: 70000, groups: 9, degree: 5, alone: 9 }]]) {
    const graph = exampleGraph(makeStream(seed), of);
    const selfWeight = new Float32Array(of.n);
    // Half the vertices alone carry a weight of their own.
    for (let v = of.n - of.alone; v < of.n; v += 2) selfWeight[v] = 1;
    const run = runInline(GRAPH_ORDER, { params: {}, inputs: { indptr: graph.indptr, indices: graph.indices, selfWeight } });
    assertOrder(graph, selfWeight, run);
    let isolated = 0;
    for (let v = 0; v < of.n; v++) if (graph.indptr[v + 1] === graph.indptr[v] && selfWeight[v] === 0) isolated++;
    assert.equal(run.summary.isolated, isolated);
    assert.ok(run.summary.segments > 1);
  }
});

test('a grid numbered at random is laid out with a bandwidth of a few times its width', () => {
  // A breadth-first level of a grid `width` wide holds at most two vertices of each column, and an edge joins a level
  // to itself or to the next: no edge spans more than four widths of rows.
  const width = 30;
  const height = 60;
  const n = width * height;
  const to = shuffled(n, 9);
  const edges = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x > 0) edges.push([to[y * width + x - 1], to[y * width + x]]);
      if (y > 0) edges.push([to[(y - 1) * width + x], to[y * width + x]]);
    }
  }
  const graph = patternOfEdges(n, edges);
  const identity = Int32Array.from({ length: n }, (_, i) => i);
  assert.ok(bandwidthOf(graph, identity) > n / 2, 'the numbering it is handed spreads its edges');
  const run = orderOf(graph);
  assertOrder(graph, new Float32Array(0), run);
  assert.ok(bandwidthOf(graph, run.outputs.inv) <= 4 * width, `bandwidth ${bandwidthOf(graph, run.outputs.inv)}`);
});

test('the order is the graph\'s alone: renumbered, segments of the same sizes in the same places', () => {
  const graph = exampleGraph(makeStream(4), { n: 600, groups: 6, degree: 3, alone: 5 });
  const run = orderOf(graph);
  const again = orderOf(renumbered(graph, shuffled(600, 5)));
  assert.deepEqual(again.summary, run.summary);
  assert.deepEqual(again.outputs.segStart, run.outputs.segStart);
});

test('a share of the cells never costs more than a larger share', () => {
  const cells = 561947;
  assertCostsRise([0.1, 0.25, 0.5, 1].map(share => {
    const n = Math.round(cells * share);
    return costOf(GRAPH_ORDER, {}, { indptr: n + 1, indices: n * 22, selfWeight: 0 });
  }), 'graph-order');
});

// ---------------------------------------------------------------------------
// The groups' graph: disjoint sets, the layout, PAGA
// ---------------------------------------------------------------------------

test('disjoint sets: a join within a set is refused, the larger set roots a join, equal sizes the smaller root', () => {
  const parent = new Int32Array(6);
  const size = new Int32Array(6);
  unionFindReset(parent, size, 6);
  assert.deepEqual(Array.from({ length: 6 }, (_, v) => unionFindRoot(parent, v)), [0, 1, 2, 3, 4, 5]);
  assert.equal(unionFindJoin(parent, size, 4, 2), true);
  assert.equal(unionFindRoot(parent, 4), 2, 'equal sizes: the smaller root');
  assert.equal(unionFindJoin(parent, size, 0, 4), true);
  assert.equal(unionFindRoot(parent, 0), 2, 'the larger set roots the join');
  assert.equal(unionFindJoin(parent, size, 2, 0), false, 'one set already');
  assert.equal(unionFindJoin(parent, size, 5, 3), true);
  assert.equal(unionFindJoin(parent, size, 3, 0), true);
  assert.equal(size[unionFindRoot(parent, 5)], 5);
  assert.deepEqual(Array.from({ length: 6 }, (_, v) => unionFindRoot(parent, v)), [2, 1, 2, 2, 2, 2]);
});

test('the layout: two nodes of an edge of weight w rest k·w^(-1/3) apart, the same bits in any spans, and nodes at one place pushed apart', () => {
  const last = forceLayoutTemperature(FORCE_LAYOUT_ITERATIONS - 1, FORCE_LAYOUT_ITERATIONS);
  for (const w of [1, 0.25, 0.02]) {
    for (const dimensions of [2, 3]) {
      const pos = new Float64Array(2 * dimensions);
      forceLayoutStart(pos, 2, dimensions, 7);
      forceLayoutIterate(pos, new Float64Array(2 * dimensions), 2, dimensions, Int32Array.of(0), Int32Array.of(1), Float64Array.of(w), 1, 0, FORCE_LAYOUT_ITERATIONS, FORCE_LAYOUT_ITERATIONS);
      const d = Math.hypot(...Array.from({ length: dimensions }, (_, axis) => pos[axis] - pos[dimensions + axis]));
      // Each node moves at most the temperature an iteration: near rest the two swing by no more than twice the last.
      assert.ok(Math.abs(d - forceLayoutSpacing(2) * w ** (-1 / 3)) <= 4 * last, `w ${w} in ${dimensions}D: ${d} apart`);
    }
  }
  // Iterations run in spans (a program's steps between checkpoints) give the same bits as in one.
  const nodes = 9;
  const [a, b, w] = [Int32Array.of(0, 1, 2, 3, 5, 7), Int32Array.of(1, 2, 3, 4, 6, 8), Float64Array.of(1, 0.5, 0.2, 0.9, 0.05, 1)];
  const whole = new Float64Array(nodes * 2);
  const spans = new Float64Array(nodes * 2);
  forceLayoutStart(whole, nodes, 2, 3);
  forceLayoutStart(spans, nodes, 2, 3);
  forceLayoutIterate(whole, new Float64Array(nodes * 2), nodes, 2, a, b, w, 6, 0, 40, 40);
  for (let from = 0; from < 40; from += 7) forceLayoutIterate(spans, new Float64Array(nodes * 2), nodes, 2, a, b, w, 6, from, Math.min(40, from + 7), 40);
  assert.deepEqual(spans, whole);
  // Two nodes at one place are pushed apart along the first axis.
  const together = Float64Array.of(0.5, 0.5, 0.5, 0.5);
  forceLayoutIterate(together, new Float64Array(4), 2, 2, new Int32Array(0), new Int32Array(0), new Float64Array(0), 0, 0, 1, 10);
  assert.deepEqual(Array.from(together), [0.6, 0.5, 0.4, 0.5]);
});

/** PAGA of a labeling and a graph given by hand (`graphOf`), guarded and reversed, with its connectivities dense. */
function pagaOf(codes, rows, groups, params = {}) {
  const inputs = graphOf(codes, rows);
  const all = { groups, dimensions: 2, iterations: 30, threshold: PAGA_THRESHOLD, seed: 0, ...params };
  const run = runInline(PAGA, { params: all, inputs, guard: true });
  const reversed = runInline(PAGA, { params: all, inputs, order: 'reverse' });
  for (const name of Object.keys(run.outputs)) assert.deepEqual(reversed.outputs[name], run.outputs[name], `${name}: the same reversed`);
  const { connIndptr, connIndices, connData, treeIndptr, treeIndices, treeData, sizes } = run.outputs;
  const dense = Array.from({ length: groups }, () => Array(groups).fill(0));
  for (let i = 0; i < groups; i++) for (let e = connIndptr[i]; e < connIndptr[i + 1]; e++) dense[i][connIndices[e]] = connData[e];
  const tree = [];
  for (let i = 0; i < groups; i++) for (let e = treeIndptr[i]; e < treeIndptr[i + 1]; e++) tree.push([i, treeIndices[e], treeData[e]]);
  return { run, dense, tree, sizes: Array.from(sizes) };
}

test('PAGA by hand: two groups counted from a directed graph, their expected edges and connectivity', () => {
  // Group 0 is cells 0–2, group 1 cells 3–4; edges 0→1, 0→4, 1→0, 2→3, 3→2, 4→3.
  const { run, dense, tree, sizes } = pagaOf([0, 0, 0, 1, 1], [[1, 4], [0], [3], [2], [3]], 2);
  // es_0 = 4 (0→1, 0→4, 1→0, 2→3), es_1 = 2; e_01 = 2, e_10 = 1, so v = 3; expected (4·2 + 2·3) / (5 − 1) = 3.5.
  assert.deepEqual(dense, [[0, 3 / 3.5], [3 / 3.5, 0]]);
  assert.deepEqual(tree, [[0, 1, 3 / 3.5]]);
  assert.deepEqual(sizes, [3, 2]);
  assert.deepEqual(run.summary, { cells: 5, grouped: 5, ungrouped: 0, counted: 6, directed: 2, pairs: 1, edges: 1, treeEdges: 1, groups: 2 });
  // A connectivity is at most 1: more edges than expected by chance.
  const capped = pagaOf([0, 0, 1, 1], [[2, 3], [2, 3], [0, 1], [0, 1]], 2);
  assert.deepEqual(capped.dense, [[0, 1], [1, 0]]);
});

test('PAGA by hand: three groups, a category with no cell, cells with no group and their edges left out', () => {
  // Groups 0 = {0, 1}, 1 = {2, 3}, 3 = {4}; 2 has no cell; cells 5 and 6 have none. Edges to or from 5 and 6 count nowhere.
  const rows = [[1, 2, 5], [0], [3, 1], [2, 4], [3, 6], [0, 2], [4]];
  const { dense, tree, sizes, run } = pagaOf([0, 0, 1, 1, 3, -1, -1], rows, 4);
  // es: 0 → 3 (0→1, 0→2, 1→0); 1 → 4 (2→3, 2→1, 3→2, 3→4); 3 → 1 (4→3). n = 5.
  // e_01 = 1, e_10 = 1 → v 2, expected (3·2 + 4·2)/4 = 3.5; e_13 = 1, e_31 = 1 → v 2, expected (4·1 + 1·2)/4 = 1.5 → 1.
  const expected = [[0, 2 / 3.5, 0, 0], [2 / 3.5, 0, 0, 1], [0, 0, 0, 0], [0, 1, 0, 0]];
  assert.deepEqual(dense, expected);
  assert.deepEqual(sizes, [2, 2, 0, 1]);
  assert.deepEqual(tree, [[0, 1, 2 / 3.5], [1, 3, 1]], 'a forest: the category with no cell stays alone');
  assert.equal(run.summary.ungrouped, 2);
  assert.equal(run.summary.counted, 8);
  assert.equal(run.outputs.pos.length, 8, 'every category has a place, the one with no cell too');
  assert.ok(Array.from(run.outputs.pos).every(Number.isFinite));
});

test('PAGA by hand: equal connectivities are taken into the tree by the smaller pair first, and only joins are taken', () => {
  // Every pair of four groups at 1: the tree is the star of the smallest group.
  const star = pagaOf([0, 1, 2, 3], [[1, 2, 3], [0, 2, 3], [0, 1, 3], [0, 1, 2]], 4);
  assert.ok(star.dense.every((row, i) => row.every((value, j) => value === (i === j ? 0 : 1))));
  assert.deepEqual(star.tree.map(([a, b]) => [a, b]), [[0, 1], [0, 2], [0, 3]]);
  // Against Kruskal's written here over the dense connectivities, by falling connectivity, equal ones by the smaller
  // pair: groups so mixed that many pairs are capped at 1, and the strongest pair taken never closes a cycle.
  // Twelve groups (cell c in group c mod 12) in a ring of strong links, each cell to the next of its own group and to
  // a cell of the next group, and every fifth also to a cell drawn anywhere.
  const rng = makeStream(6);
  const rows = Array.from({ length: 300 }, (_, cell) => {
    const row = new Set([(cell + 12) % 300, (cell + 1) % 300]);
    if (cell % 5 === 0) row.add(rng.below(300));
    row.delete(cell);
    return [...row].sort((x, y) => x - y);
  });
  const { dense, tree } = pagaOf(Array.from({ length: 300 }, (_, cell) => cell % 12), rows, 12, { iterations: 3 });
  const pairs = [];
  dense.forEach((row, i) => row.forEach((value, j) => { if (j > i && value > 0) pairs.push([i, j, value]); }));
  assert.ok(pairs.filter(([, , value]) => value === 1).length >= 12, 'the ring\'s pairs tied at 1, one of which would close it');
  pairs.sort((x, y) => y[2] - x[2] || x[0] - y[0] || x[1] - y[1]);
  const set = Array.from({ length: 12 }, (_, v) => v);
  const root = v => (set[v] === v ? v : root(set[v]));
  const kruskal = pairs.filter(([a, b]) => {
    const [ra, rb] = [root(a), root(b)];
    if (ra === rb) return false;
    set[Math.max(ra, rb)] = Math.min(ra, rb);
    return true;
  }).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  assert.deepEqual(tree, kruskal);
});

test('PAGA: one group, no group, no cell; the same numbers for the cells renumbered', () => {
  assert.deepEqual(pagaOf([0, 0, 0], [[1, 2], [0], [1]], 1).run.summary, { cells: 3, grouped: 3, ungrouped: 0, counted: 4, directed: 0, pairs: 0, edges: 0, treeEdges: 0, groups: 1 });
  assert.deepEqual(pagaOf([-1, -1], [[1], [0]], 0).run.outputs.connIndptr, Int32Array.of(0));
  assert.deepEqual(pagaOf([], [], 3).sizes, [0, 0, 0]);
  // The cells in another order, the graph with them: the same groups' graph.
  const graph = exampleCounted(makeStream(8), { n: 400, groups: 6, neighbors: 7, ungrouped: 5, spare: 0 });
  const rows = Array.from({ length: 400 }, (_, cell) => Array.from(graph.indices.subarray(graph.indptr[cell], graph.indptr[cell + 1])));
  const order = shuffled(400, 9);
  const at = new Int32Array(400);
  order.forEach((cell, place) => { at[cell] = place; });
  const moved = Array.from({ length: 400 }, (_, place) => rows[order[place]].map(cell => at[cell]).sort((x, y) => x - y));
  const before = pagaOf(Array.from(graph.codes), rows, 6, { iterations: 5 });
  const after = pagaOf(Array.from(order, cell => graph.codes[cell]), moved, 6, { iterations: 5 });
  assert.deepEqual(after.dense, before.dense);
  assert.deepEqual(after.tree, before.tree);
  assert.deepEqual(after.run.outputs.pos, before.run.outputs.pos, 'placed by the groups alone');
});

test('PAGA: a code outside the labeling\'s categories is refused by name', () => {
  assert.throws(() => runInline(PAGA, { params: { groups: 2, dimensions: 2, iterations: 3, threshold: PAGA_THRESHOLD, seed: 0 }, inputs: graphOf([0, 2], [[1], [0]]) }), /cell 1 is in group 2; the labeling has 2 categories/);
});

test('PAGA: a share of the cells never costs more than a larger share', () => {
  const cells = 1_200_000;
  assertCostsRise([0.1, 0.25, 0.5, 1].map(share => {
    const n = Math.round(cells * share);
    return costOf(PAGA, { groups: 69, dimensions: 2, iterations: FORCE_LAYOUT_ITERATIONS, threshold: PAGA_THRESHOLD, seed: 0 }, { codes: n, indptr: n + 1, indices: n * 15, data: n * 15 });
  }), 'paga');
});

// ---------------------------------------------------------------------------
// graph-eigen
// ---------------------------------------------------------------------------

/** The recipe a diffusion map runs at (`app/compute/kernels/diffmap.js`), for `k` pairs. */
const recipe = (k, more = {}) => ({ normalise: 'density', k, block: k + 9, degree: 20, rounds: 8, seed: 0, smallSegment: 160, ...more });

/** Weights of (0, 1] on a pattern, the same from either end of an edge (1 where `unit`). */
function weightsOn({ indptr, indices }, unit = false) {
  const data = new Float32Array(indices.length);
  for (let v = 0; v < indptr.length - 1; v++) {
    for (let e = indptr[v]; e < indptr[v + 1]; e++) {
      const low = Math.min(v, indices[e]);
      const high = Math.max(v, indices[e]);
      data[e] = unit ? 1 : Math.fround(0.15 + ((low * 31 + high * 17) % 23) / 27);
    }
  }
  return { indptr, indices, data };
}

/** The eigenpairs of a graph: graph-order then graph-eigen, as a diffusion map chains them, guarded and reversed. */
function eigenOf(graph, params, selfWeight = new Float32Array(0)) {
  const order = runInline(GRAPH_ORDER, { params: {}, inputs: { indptr: graph.indptr, indices: graph.indices, selfWeight } }).outputs;
  const n = graph.indptr.length - 1;
  // A linked input holds its declared length: graph-order's segment starts, then zeros.
  const segStart = new Int32Array(n + 1);
  segStart.set(order.segStart);
  const inputs = { ...graph, selfWeight, perm: order.perm, inv: order.inv, label: order.label, segStart };
  const run = runInline(GRAPH_EIGEN, { params, inputs, guard: n <= 400 });
  const reversed = runInline(GRAPH_EIGEN, { params, inputs, order: 'reverse' });
  for (const name of Object.keys(run.outputs)) assert.deepEqual(reversed.outputs[name], run.outputs[name], `${name}: the same reversed`);
  return run;
}

/** The operator of a graph as a dense matrix, in float64 (module overview of graph-eigen), and each vertex's r. */
function denseOperator({ indptr, indices, data }, normalise, selfWeight = new Float32Array(0)) {
  const n = indptr.length - 1;
  const own = v => (selfWeight.length > 0 ? selfWeight[v] : 0);
  const q = new Float64Array(n);
  for (let v = 0; v < n; v++) {
    let sum = 0;
    for (let e = indptr[v]; e < indptr[v + 1]; e++) sum += data[e];
    q[v] = sum + own(v);
  }
  const r = new Float64Array(n);
  for (let v = 0; v < n; v++) {
    if (!(q[v] > 0)) continue;
    if (normalise === 'symmetric') {
      r[v] = 1 / Math.sqrt(q[v]);
      continue;
    }
    let sum = 0;
    for (let e = indptr[v]; e < indptr[v + 1]; e++) sum += data[e] / q[indices[e]];
    r[v] = 1 / (q[v] * Math.sqrt((sum + own(v) / q[v]) / q[v]));
  }
  const A = new Float64Array(n * n);
  for (let v = 0; v < n; v++) {
    for (let e = indptr[v]; e < indptr[v + 1]; e++) A[v * n + indices[e]] = r[v] * data[e] * r[indices[e]];
    A[v * n + v] += r[v] * own(v) * r[v];
  }
  return A;
}

/** The eigenvalues of a dense symmetric matrix, falling. */
function eigenvaluesOf(A, n) {
  const work = new Float64Array(symmetricEigenWorkLength(n));
  symmetricEigen(A, n, work);
  return Array.from(work.subarray(symmetricEigenValuesAt(n), symmetricEigenValuesAt(n) + n));
}

/**
 * Every invariant of an answer against the dense operator: each column with a pair is an eigenvector of its value
 * (`‖Av − λv‖` within `residual`, its float32 values), of length 1, its largest entry positive, NaN on a vertex in
 * none; a column without a pair NaN throughout. The sign is decided on the float64 vector, so where the largest
 * entries of the two signs are equal to within float32 rounding (a path's ends) either may be the positive one.
 */
function assertEigenvectors(graph, A, { outputs }, k, { residual = 1e-6, isolated = [] } = {}) {
  const n = graph.indptr.length - 1;
  const { vectors, values, segmentOf } = outputs;
  for (const v of isolated) for (let j = 0; j < k; j++) assert.ok(Number.isNaN(vectors[v * k + j]), `vertex ${v} in no part is NaN`);
  for (let j = 0; j < k; j++) {
    if (segmentOf[j] < 0) {
      assert.ok(Number.isNaN(values[j]));
      for (let v = 0; v < n; v++) assert.ok(Number.isNaN(vectors[v * k + j]), `column ${j} holds no pair`);
      continue;
    }
    let norm = 0;
    let off = 0;
    let positive = 0;
    let negative = 0;
    for (let v = 0; v < n; v++) {
      const x = vectors[v * k + j];
      if (Number.isNaN(x)) continue;
      norm += x * x;
      let y = 0;
      for (let u = 0; u < n; u++) if (!Number.isNaN(vectors[u * k + j])) y += A[v * n + u] * vectors[u * k + j];
      off += (y - values[j] * x) ** 2;
      positive = Math.max(positive, x);
      negative = Math.max(negative, -x);
    }
    assert.ok(Math.abs(norm - 1) < 1e-6, `column ${j} has length 1 (${norm})`);
    assert.ok(Math.sqrt(off) < residual, `column ${j} is an eigenvector of ${values[j]}: residual ${Math.sqrt(off)}`);
    assert.ok(positive >= negative * (1 - 2 ** -20), `column ${j}'s largest entry is positive (${positive} against ${-negative})`);
  }
}

test('graph-eigen: the dense operator\'s eigenvalues, by the iteration and by the dense solve, both normalisations', () => {
  for (const [seed, normalise, own] of [[11, 'density', false], [12, 'symmetric', false], [13, 'density', true], [14, 'symmetric', true]]) {
    const graph = exampleGraph(makeStream(seed), { n: 300, groups: 1, degree: 6, spare: 5 });
    const n = 300;
    const selfWeight = own ? Float32Array.from({ length: n }, (_, v) => (v % 5 === 0 ? 0.3 : 0)) : new Float32Array(0);
    const order = runInline(GRAPH_ORDER, { params: {}, inputs: { indptr: graph.indptr, indices: graph.indices, selfWeight } });
    // A planted graph of one group may still leave a vertex alone; the reference is the operator on every vertex.
    const isolated = Array.from(order.outputs.perm.subarray(order.outputs.segStart[order.summary.segments]));
    const A = denseOperator(graph, normalise, selfWeight);
    const truth = eigenvaluesOf(A, n);
    const k = 6;
    for (const smallSegment of [8, 400]) {
      const run = eigenOf(graph, recipe(k, { normalise, smallSegment }), selfWeight);
      const what = `${normalise}${own ? ' with own weights' : ''}, ${smallSegment === 8 ? 'iterated' : 'solved whole'}`;
      assert.equal(run.summary.iterated, smallSegment === 8 ? 1 : 0, what);
      for (let j = 0; j < k; j++) assert.ok(Math.abs(run.outputs.values[j] - truth[j]) < 1e-12, `${what}: eigenvalue ${j} ${run.outputs.values[j]} against ${truth[j]}`);
      assertEigenvectors(graph, A, run, k, { isolated });
    }
  }
});

test('graph-eigen: closed forms of a path, a cycle, a complete graph and a star', () => {
  const k = 5;
  const symmetric = { normalise: 'symmetric', smallSegment: 8 };
  // A path's normalised adjacency: cos(πj/(n − 1)).
  const path = weightsOn(patternOfEdges(200, Array.from({ length: 199 }, (_, v) => [v, v + 1])), true);
  const onPath = eigenOf(path, recipe(k, symmetric));
  for (let j = 0; j < k; j++) assert.ok(Math.abs(onPath.outputs.values[j] - Math.cos((Math.PI * j) / 199)) < 1e-12, `path eigenvalue ${j}`);
  assertEigenvectors(path, denseOperator(path, 'symmetric'), onPath, k);
  // A cycle's: cos(2πj/n), each but the first twice; a regular graph's two normalisations are one operator.
  const cycle = weightsOn(patternOfEdges(120, Array.from({ length: 120 }, (_, v) => [v, (v + 1) % 120])), true);
  for (const normalise of ['symmetric', 'density']) {
    const onCycle = eigenOf(cycle, recipe(k, { normalise, smallSegment: 8 }));
    const expected = [1, Math.cos((2 * Math.PI) / 120), Math.cos((2 * Math.PI) / 120), Math.cos((4 * Math.PI) / 120), Math.cos((4 * Math.PI) / 120)];
    for (let j = 0; j < k; j++) assert.ok(Math.abs(onCycle.outputs.values[j] - expected[j]) < 1e-12, `cycle eigenvalue ${j} (${normalise})`);
    assertEigenvectors(cycle, denseOperator(cycle, normalise), onCycle, k);
  }
  // A complete graph's: 1, then −1/(n − 1) for every other.
  const n = 60;
  const complete = weightsOn(patternOfEdges(n, Array.from({ length: n * (n - 1) / 2 }, (_, at) => {
    let i = 0;
    let rest = at;
    while (rest >= n - 1 - i) rest -= n - 1 - i++;
    return [i, i + 1 + rest];
  })), true);
  const onComplete = eigenOf(complete, recipe(k, { normalise: 'density', smallSegment: 8 }));
  assert.ok(Math.abs(onComplete.outputs.values[0] - 1) < 1e-12);
  for (let j = 1; j < k; j++) assert.ok(Math.abs(onComplete.outputs.values[j] + 1 / (n - 1)) < 1e-12, `complete graph eigenvalue ${j}`);
  // A star's: 1, 0 for every leaf but one, and −1, which the largest pairs never reach.
  const star = weightsOn(patternOfEdges(81, Array.from({ length: 80 }, (_, v) => [40, v === 40 ? 80 : v])), true);
  const onStar = eigenOf(star, recipe(k, { normalise: 'density', smallSegment: 8 }));
  assert.ok(Math.abs(onStar.outputs.values[0] - 1) < 1e-12);
  for (let j = 1; j < k; j++) assert.ok(Math.abs(onStar.outputs.values[j]) < 1e-12, `star eigenvalue ${j} is 0`);
});

test('graph-eigen: each connected part its own eigenvalue 1 on its rows alone, in the order of their sizes; a vertex in none NaN', () => {
  // Two cliques (7 and 5), a path of 300, a vertex with only its own weight and two with nothing.
  const n = 315;
  const to = Int32Array.from({ length: n }, (_, i) => (i * 101) % n);
  const edges = [];
  for (let i = 0; i < 7; i++) for (let j = i + 1; j < 7; j++) edges.push([to[i], to[j]]);
  for (let i = 7; i < 12; i++) for (let j = i + 1; j < 12; j++) edges.push([to[i], to[j]]);
  for (let i = 13; i < 312; i++) edges.push([to[i], to[i + 1]]);
  const graph = weightsOn(patternOfEdges(n, edges));
  const selfWeight = new Float32Array(n);
  selfWeight[to[12]] = 2;
  const k = 7;
  const run = eigenOf(graph, recipe(k, { smallSegment: 8 }), selfWeight);
  assert.deepEqual(run.summary, { ...run.summary, segments: 4, isolated: 2, iterated: 1, pairs: k });
  assert.deepEqual(Array.from(run.outputs.values.subarray(0, 4)), [1, 1, 1, 1], 'four parts, four eigenvalues 1');
  // The parts by falling size: the path (0), the clique of 7 (1), of 5 (2), the vertex alone with its weight (3).
  assert.deepEqual(Array.from(run.outputs.segmentOf.subarray(0, 4)), [0, 1, 2, 3]);
  const partOf = new Int32Array(n).fill(-1);
  for (let i = 0; i < 7; i++) partOf[to[i]] = 1;
  for (let i = 7; i < 12; i++) partOf[to[i]] = 2;
  partOf[to[12]] = 3;
  for (let i = 13; i < 313; i++) partOf[to[i]] = 0;
  for (let j = 0; j < 4; j++) {
    for (let v = 0; v < n; v++) {
      const x = run.outputs.vectors[v * k + j];
      if (partOf[v] < 0) assert.ok(Number.isNaN(x));
      else if (partOf[v] === j) assert.ok(x > 0, `the stationary vector of part ${j} is positive on it`);
      else assert.equal(x, 0, `the stationary vector of part ${j} is 0 off it`);
    }
  }
  assertEigenvectors(graph, denseOperator(graph, 'density', selfWeight), run, k, { isolated: [to[313], to[314]] });
  // More pairs asked than the graph holds: the rest are NaN.
  const tiny = weightsOn(patternOfEdges(5, [[0, 1], [1, 2], [3, 4]]));
  const few = eigenOf(tiny, recipe(7, { smallSegment: 8 }));
  assert.equal(few.summary.pairs, 5);
  assert.deepEqual(Array.from(few.outputs.segmentOf), [0, 1, 0, 1, 0, -1, -1]);
  assertEigenvectors(tiny, denseOperator(tiny, 'density'), few, 7);
});

test('graph-eigen: the work is fixed by the rounds and the degree rule, whatever the graph', () => {
  assert.equal(productsMost(8, 20), 161);
  // The degree rule: the filter stops before it amplifies the top more than 2^24 over the cut, and a cut at the lower
  // bound has no interval to damp.
  assert.equal(chebyshevDegree(0.99, 20).degree, 20);
  const steep = chebyshevDegree(-0.9, 20);
  assert.ok(steep.degree > 1 && steep.degree < 20, `a cut far from the top is filtered by a lower degree (${steep.degree})`);
  assert.equal(chebyshevDegree(-1, 20).degree, 1);
  for (const seed of [21, 22]) {
    const graph = exampleGraph(makeStream(seed), { n: 400, groups: 1, degree: 7 });
    const run = eigenOf(graph, recipe(4, { smallSegment: 8 }));
    assert.ok(run.summary.products <= productsMost(8, 20) && run.summary.products >= 9, `${run.summary.products} products`);
  }
});

test('graph-eigen: the same graph renumbered gives the same pairs, each vector moved with its vertex', () => {
  const graph = exampleGraph(makeStream(31), { n: 500, groups: 1, degree: 6 });
  const to = shuffled(500, 32);
  const edges = [];
  const weights = new Map();
  for (let v = 0; v < 500; v++) {
    for (let e = graph.indptr[v]; e < graph.indptr[v + 1]; e++) {
      edges.push([to[v], to[graph.indices[e]]]);
      weights.set(to[v] * 500 + to[graph.indices[e]], graph.data[e]);
    }
  }
  const pattern = patternOfEdges(500, edges);
  const data = Float32Array.from(pattern.indices, (u, e) => {
    let v = 0;
    while (pattern.indptr[v + 1] <= e) v++;
    return weights.get(v * 500 + u);
  });
  const k = 5;
  const run = eigenOf(graph, recipe(k, { smallSegment: 8 }));
  const moved = eigenOf({ ...pattern, data }, recipe(k, { smallSegment: 8 }));
  for (let j = 0; j < k; j++) {
    assert.ok(Math.abs(run.outputs.values[j] - moved.outputs.values[j]) < 1e-12, `eigenvalue ${j}`);
    let most = 0;
    for (let v = 0; v < 500; v++) most = Math.max(most, Math.abs(run.outputs.vectors[v * k + j] - moved.outputs.vectors[to[v] * k + j]));
    assert.ok(most < 1e-5, `vector ${j} moved with its vertices (${most})`);
  }
});

test('graph-eigen: a share of the cells never costs more than a larger share', () => {
  const cells = 561947;
  assertCostsRise([0.1, 0.25, 0.5, 1].map(share => {
    const n = Math.round(cells * share);
    return costOf(GRAPH_EIGEN, recipe(15), { indptr: n + 1, indices: n * 22, data: n * 22, selfWeight: 0, perm: n, inv: n, label: n, segStart: n + 1 });
  }), 'graph-eigen');
});

/** A symmetric graph of lengths from its edges `[i, j, length]`, columns ascending; a repeated edge keeps its last. */
function graphOfEdges(n, edges) {
  /** @type {Array<Map<number, number>>} */
  const rows = Array.from({ length: n }, () => new Map());
  for (const [i, j, length] of edges) {
    rows[i].set(j, Math.fround(length));
    rows[j].set(i, Math.fround(length));
  }
  const indptr = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) indptr[i + 1] = indptr[i] + rows[i].size;
  const indices = new Int32Array(indptr[n]);
  const data = new Float32Array(indptr[n]);
  for (let i = 0; i < n; i++) {
    [...rows[i].keys()].sort((left, right) => left - right).forEach((j, at) => {
      indices[indptr[i] + at] = j;
      data[indptr[i] + at] = /** @type {number} */ (rows[i].get(j));
    });
  }
  return { indptr, indices, data };
}

/** Random edges among n vertices, their lengths from `lengthOf(rng)`; the last `alone` vertices have none. */
function randomEdges(rng, n, count, lengthOf, alone = 0) {
  const edges = [];
  const joined = n - alone;
  for (let e = 0; e < count && joined > 1; e++) {
    const i = rng.below(joined);
    const j = rng.below(joined);
    if (i !== j) edges.push([i, j, lengthOf(rng)]);
  }
  return edges;
}

/** The cut of the shortest paths' output stream `D`, `blockRows` rows a block (unless said, the default). */
const rowsCutOf = (graph, sources, blockRows) => outputCutOf(SHORTEST_PATHS, 'D', {}, { rowStart: graph.indptr.length, sources: sources.length }, { blockRows });

/** The shortest paths' graph: `graph` laid out in an order by `ordered-graph`, and where its vertices lie in it. */
function inOrder(graph, { perm, inv }) {
  const { rowStart, column, weight } = runInline(ORDERED_GRAPH, { params: {}, inputs: { ...graph, perm, inv }, guard: true }).outputs;
  return { rowStart, column, weight, inv };
}

/**
 * The distances of a graph from its sources, in graph-order's order unless another is handed, `D` cut `blockRows`
 * rows a block: the binary's, checked guarded, and the same bytes from the kernels' twin with the units reversed.
 */
function pathsOf(graph, sources, { order = null, blockRows = 3 } = {}) {
  const inputs = { ...inOrder(graph, order ?? orderOf(graph).outputs), sources: Int32Array.from(sources), D: rowsCutOf(graph, sources, blockRows) };
  const params = {};
  const run = runInline(SHORTEST_PATHS, { params, inputs, kernels: KERNELS, guard: true });
  const reversed = runInline(SHORTEST_PATHS, { params, inputs, kernels: twin, order: 'reverse' });
  assert.deepEqual(reversed.outputs.D, run.outputs.D, 'the twin\'s distances, reversed');
  assert.deepEqual(reversed.summary, run.summary, 'the twin\'s summary, reversed');
  return run;
}

/** Each source's row of `D` is the heap's distances, as float32, bit for bit. */
function assertHeapRows(graph, sources, D) {
  const n = graph.indptr.length - 1;
  sources.forEach((source, row) => {
    const expected = Float32Array.from(heapDistances(graph, source));
    assert.deepEqual(D.subarray(row * n, (row + 1) * n), expected, `the row of source ${source} (row ${row}) is the heap's`);
  });
}

/** The identity order of n vertices. */
function identityOrder(n) {
  const perm = Int32Array.from({ length: n }, (_, i) => i);
  return { perm, inv: perm.slice() };
}

test('shortest paths: every pair is Floyd and Warshall\'s where the sums are exact, lengths of 0 and vertices no path reaches among them', () => {
  const rng = makeStream(21);
  for (const [n, count, alone] of [[40, 70, 3], [60, 50, 0], [25, 200, 5]]) {
    // Multiples of 1/8 up to 5: every sum of a path is exact, so any association gives the same bits.
    const graph = graphOfEdges(n, randomEdges(rng, n, count, r => r.below(41) / 8, alone));
    const sources = Array.from({ length: n }, (_, i) => i);
    const { outputs } = pathsOf(graph, sources);
    const every = floydWarshallDistances(graph);
    assert.deepEqual(outputs.D, Float32Array.from(every), `${n} vertices: every pair`);
    assertHeapRows(graph, sources, outputs.D);
    assert.ok(outputs.D.some(value => value === Infinity), 'some vertex is out of reach');
  }
});

test('shortest paths: the heap\'s bits on any lengths, a least length far below the longest and lengths of 0', () => {
  const rng = makeStream(22);
  const cases = [
    { name: 'lengths of (0, 1]', lengthOf: r => r.unit() },
    { name: 'a few lengths 0, the rest anywhere in nine decades', lengthOf: r => (r.below(9) === 0 ? 0 : 10 ** (r.below(9) - 4) * (1 + r.unit())) },
    { name: 'a least length 10⁻³⁰ of the longest: the width is the longest over the most buckets a turn', lengthOf: r => (r.below(6) === 0 ? 1e-30 * (1 + r.unit()) : 1 + r.unit()) },
    { name: 'every length 0', lengthOf: () => 0 },
  ];
  for (const { name, lengthOf } of cases) {
    const n = 300;
    const graph = graphOfEdges(n, randomEdges(rng, n, 700, lengthOf, 6));
    const sources = [0, 7, 299, 7, 150, 296];
    const { outputs } = pathsOf(graph, sources);
    assertHeapRows(graph, sources, outputs.D);
    assert.deepEqual(outputs.D.subarray(n, 2 * n), outputs.D.subarray(3 * n, 4 * n), `${name}: a source repeated has the same row`);
  }
});

test('shortest paths by hand: a chain of lengths 0 and 1, two components, one vertex, no source', () => {
  // 0 —0— 1 —1— 2 —0— 3, and 4 —2.5— 5 apart.
  const graph = graphOfEdges(6, [[0, 1, 0], [1, 2, 1], [2, 3, 0], [4, 5, 2.5]]);
  const { outputs, summary } = pathsOf(graph, [0, 3, 5]);
  assert.deepEqual([...outputs.D], [0, 0, 1, 1, Infinity, Infinity, 1, 1, 0, 0, Infinity, Infinity, Infinity, Infinity, Infinity, Infinity, 2.5, 0]);
  assert.deepEqual(summary, { finite: 10, sum: 6.5, sumSquares: 10.25 });
  const one = pathsOf({ indptr: new Int32Array(2), indices: new Int32Array(0), data: new Float32Array(0) }, [0, 0]);
  assert.deepEqual([...one.outputs.D], [0, 0]);
  // No source: no row, and a summary of nothing.
  const none = pathsOf(graph, []);
  assert.equal(none.outputs.D.length, 0);
  assert.deepEqual(none.summary, { finite: 0, sum: 0, sumSquares: 0 });
});

test('shortest paths are the graph\'s alone: any order, any cut of their rows, the same bytes; the summary sums the finite distances', () => {
  const rng = makeStream(23);
  const n = 2000;
  const graph = exampleGraph(rng, { n, groups: 6, degree: 5, alone: 9, spare: 4, weightMost: 3 });
  const sources = [3, 1999, 0, 3, 1500, 777, 1995];
  const ordered = pathsOf(graph, sources, { blockRows: 2 });
  for (const [name, order] of [['the file\'s order', identityOrder(n)], ['a shuffled order', (() => {
    const perm = shuffled(n, 9);
    const inv = new Int32Array(n);
    for (let p = 0; p < n; p++) inv[perm[p]] = p;
    return { perm, inv };
  })()]]) {
    assert.deepEqual(pathsOf(graph, sources, { order, blockRows: 2 }).outputs.D, ordered.outputs.D, name);
  }
  for (const blockRows of [1, 3, 7, 100]) assert.deepEqual(pathsOf(graph, sources, { blockRows }).outputs.D, ordered.outputs.D, `${blockRows} rows a block`);
  assertHeapRows(graph, sources, ordered.outputs.D);
  let finite = 0;
  let sum = 0;
  let sumSquares = 0;
  for (let row = 0; row < sources.length; row++) {
    let rowSum = 0;
    let rowSquares = 0;
    for (let v = 0; v < n; v++) {
      const value = ordered.outputs.D[row * n + v];
      if (value === Infinity) continue;
      finite++;
      rowSum += value;
      rowSquares += value * value;
    }
    sum += rowSum;
    sumSquares += rowSquares;
  }
  assert.equal(ordered.summary.finite, finite);
  assert.equal(ordered.summary.sum, sum);
  assert.equal(ordered.summary.sumSquares, sumSquares);
  // The default cut: one block here.
  assert.deepEqual(runInline(SHORTEST_PATHS, { params: {}, inputs: { ...inOrder(graph, orderOf(graph).outputs), sources: Int32Array.from(sources) }, kernels: KERNELS }).outputs.D, ordered.outputs.D, 'the default cut');
});

test('a search answers AGAIN before it reaches 2¹⁶ more vertices: a stop reaches its worker within a step', () => {
  const n = 300_000;
  const graph = graphOfEdges(n, Array.from({ length: n - 1 }, (_, i) => [i, i + 1, 1 + (i % 3)]));
  const reachedAfter = [];
  const paths = SHORTEST_PATHS.phases.paths;
  const watched = Object.freeze({
    ...SHORTEST_PATHS,
    phases: Object.freeze({
      ...SHORTEST_PATHS.phases,
      paths: Object.freeze({
        ...paths,
        run(c, u, a) {
          const answer = paths.run(c, u, a);
          let reached = 0;
          for (let v = 0; v < n; v++) if (c.v.dist[v] !== Infinity) reached++;
          reachedAfter.push(reached);
          return answer;
        },
      }),
    }),
  });
  const { outputs } = runInline(watched, { params: {}, inputs: { ...inOrder(graph, identityOrder(n)), sources: Int32Array.of(n >> 1) }, kernels: KERNELS });
  assert.ok(reachedAfter.length > n / 2 ** 16, `${reachedAfter.length} steps`);
  for (let at = 0; at < reachedAfter.length; at++) assert.ok(reachedAfter[at] - (reachedAfter[at - 1] ?? 0) <= 2 ** 16 + 2, `step ${at} reached ${reachedAfter[at] - (reachedAfter[at - 1] ?? 0)} vertices`);
  assert.equal(reachedAfter.at(-1), n);
  assert.equal(outputs.D[0], heapDistances(graph, n >> 1)[0]);
});

test('shortest paths refuse lengths that are no length, a source that is no vertex and another graph\'s order', () => {
  const graph = graphOfEdges(4, [[0, 1, 1], [1, 2, 2], [2, 3, 1]]);
  const order = identityOrder(4);
  const laid = inOrder(graph, order);
  const run = inputs => runInline(SHORTEST_PATHS, { params: {}, inputs: { ...laid, sources: Int32Array.of(0), ...inputs }, kernels: KERNELS });
  for (const bad of [-1, NaN, Infinity]) {
    const weight = laid.weight.slice();
    weight[2] = bad;
    assert.throws(() => run({ weight }), /1 edge of the graph has no length/, String(bad));
  }
  assert.throws(() => run({ sources: Int32Array.of(4) }), /source 0 is vertex 4, and the graph has 4 vertices/);
  assert.throws(() => run({ sources: Int32Array.of(-1) }), /source 0 is vertex -1/);
  assert.throws(() => run({ inv: Int32Array.of(0, 1, 2) }), /inv holds 3 vertices/);
  assert.throws(() => run({ weight: laid.weight.subarray(1) }), /6 columns and 5 lengths/);
  assert.throws(() => inOrder(graph, { ...order, perm: Int32Array.of(0, 1, 2) }), /perm and inv hold 3 vertices and 4 vertices/);
});

test('shortest paths: a share of the cells never costs more than a larger share', () => {
  const cells = 561947;
  assertCostsRise([0.1, 0.25, 0.5, 1].map(share => {
    const n = Math.round(cells * share);
    return costOf(SHORTEST_PATHS, {}, { rowStart: n + 1, column: n * 47, weight: n * 47, sources: 1201, inv: n });
  }), 'shortest-paths');
  assertCostsRise([0.1, 0.25, 0.5, 1].map(share => {
    const n = Math.round(cells * share);
    return costOf(ORDERED_GRAPH, {}, { indptr: n + 1, indices: n * 47, data: n * 47, perm: n, inv: n });
  }), 'ordered-graph');
});

// ---------------------------------------------------------------------------------------------------------------
// Palantir's programs: the waypoints, the pseudotime, the fates.
// ---------------------------------------------------------------------------------------------------------------

/** `actual` is `expected` within `tolerance`. */
const close = (actual, expected, tolerance, what) => assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: ${actual} is not ${expected}`);

/** A run guarded, and the same run reversed: the same outputs (a unit that broke the protocol would fail or differ). */
function guardedRun(program, params, inputsOf) {
  const run = runInline(program, { params, inputs: inputsOf(), guard: true });
  const reversed = runInline(program, { params, inputs: inputsOf(), order: 'reverse' });
  for (const name of Object.keys(run.outputs)) assert.deepEqual(reversed.outputs[name], run.outputs[name], `${program.id} ${name}: the same reversed`);
  return run;
}

/**
 * Waypoints written out (the module overview of `waypoints.js`): the space, the boundary cells by the unscaled values,
 * each named category's cell by Palantir's `early_cell` (each column's argmax, then its argmin, the first that is of
 * the category), the start, max–min sampling, the list.
 */
function waypointsByHand(ms, dims, { waypoints, seed, root, useEarlyCellAsStart, terminal, named }) {
  const n = ms.length / dims;
  const cell = i => [...ms.subarray(i * dims, (i + 1) * dims)].every(Number.isFinite);
  const cells = Array.from({ length: n }, (_, i) => i).filter(cell);
  const space = new Float32Array(n * dims).fill(NaN);
  const ends = [];
  const varying = [];
  for (let l = 0; l < dims; l++) {
    const values = cells.map(i => ms[i * dims + l]);
    const least = Math.min(...values);
    const span = Math.max(...values) - least;
    for (const i of cells) space[i * dims + l] = Math.fround(span > 0 ? (ms[i * dims + l] - least) / span : 0);
    // A column of one value places no cell: no boundary, no sampling.
    if (!(span > 0)) continue;
    varying.push(l);
    let smallest = cells[0];
    let largest = cells[0];
    for (const i of cells) {
      if (ms[i * dims + l] < ms[smallest * dims + l]) smallest = i;
      if (ms[i * dims + l] > ms[largest * dims + l]) largest = i;
    }
    ends.push(smallest, largest);
  }
  const endCells = Array.from({ length: named }, (_, j) => {
    for (let k = 0; k < ends.length; k += 2) {
      for (const cell of [ends[k + 1], ends[k]]) if (terminal[cell] === j) return cell;
    }
    return -1;
  });
  let start = root;
  if (!useEarlyCellAsStart) {
    let best = Infinity;
    for (const b of ends) {
      let squared = 0;
      for (let l = 0; l < dims; l++) squared += (space[b * dims + l] - space[root * dims + l]) ** 2;
      if (squared < best || (squared === best && b < start)) [best, start] = [squared, b];
    }
  }
  const chosen = new Set(ends);
  const perColumn = Math.floor(Math.max(waypoints, 3, varying.length) / varying.length);
  for (const l of varying) {
    let pick = below(draw(key3(seed, l, 0), 0), n);
    while (!cell(pick)) pick = (pick + 1) % n;
    const least = new Float64Array(n).fill(Infinity);
    for (let round = 0; round < perColumn; round++) {
      chosen.add(pick);
      let far = -1;
      for (const i of cells) {
        least[i] = Math.min(least[i], Math.abs(space[i * dims + l] - space[pick * dims + l]));
        if (far < 0 || least[i] > least[far]) far = i;
      }
      pick = far;
    }
  }
  chosen.delete(start);
  return { space, waypoints: [start, ...[...chosen].sort((a, b) => a - b)], start, endCells };
}

test('waypoints: the space scaled column by column, the start, max–min sampling, the list and the named categories\' cells at an end, as written out', () => {
  for (const example of WAYPOINTS.examples) {
    const { params } = example;
    const inputs = () => example.inputs(makeStream(1));
    const run = guardedRun(WAYPOINTS, params, inputs);
    const { ms, early, terminal } = inputs();
    const expected = waypointsByHand(ms, params.dims, { ...params, root: early[0], terminal });
    assert.deepEqual(run.outputs.space, expected.space, `${example.name}: the space`);
    assert.deepEqual([...run.outputs.waypoints], expected.waypoints, `${example.name}: the waypoints`);
    assert.deepEqual([...run.outputs.endCells], expected.endCells, `${example.name}: the named categories' cells`);
    assert.equal(run.summary.noEndCell, expected.endCells.filter(cell => cell < 0).length);
    assert.equal(run.summary.start, expected.start);
    assert.equal(run.summary.waypoints, expected.waypoints.length);
    // Each cell at an end is a waypoint: the shortest paths start from it.
    for (const cell of run.outputs.endCells) if (cell >= 0) assert.ok(run.outputs.waypoints.includes(cell), `${example.name}: cell ${cell} is a waypoint`);
  }
  // Past the scaled space's float32 tie at column 0's largest value, the unscaled values take the larger row, which
  // is of no category, and category 0 takes column 1's largest cell; category 1 is at a smallest only; 2 at no end.
  const named = WAYPOINTS.examples.find(example => example.params.named === 3);
  const { ms, terminal } = named.inputs(makeStream(1));
  const n = terminal.length;
  const scaled = guardedRun(WAYPOINTS, named.params, () => named.inputs(makeStream(1))).outputs;
  assert.equal(scaled.space[(n - 3) * 3], scaled.space[(n - 4) * 3], 'the scaled space ties the two largest of column 0');
  assert.ok(ms[(n - 3) * 3] > ms[(n - 4) * 3]);
  assert.equal(terminal[scaled.endCells[0]], 0);
  assert.notEqual(scaled.endCells[0], n - 4);
  assert.equal(terminal[scaled.endCells[1]], 1);
  assert.equal(scaled.endCells[2], -1);
});

test('waypoints: on evenly spaced values, the ends and then the halves; rows with no coordinates never sampled', () => {
  // 257 values on [0, 1]: each round takes the cell farthest from those taken, an end, or the middle of the widest
  // gap between two taken cells (the smaller row of two middles or of equal distances).
  const n = 257;
  const ms = Float32Array.from({ length: n }, (_, i) => i / 256);
  const run = guardedRun(WAYPOINTS, { dims: 1, waypoints: 6, seed: 4, useEarlyCellAsStart: true, named: 0 }, () => ({ ms, early: Int32Array.of(64), terminal: new Int32Array(0) }));
  const picks = [below(draw(key3(4, 0, 0), 0), n)];
  while (picks.length < 6) {
    const taken = [...picks].sort((a, b) => a - b);
    const candidates = [[taken[0], 0], [n - 1 - taken.at(-1), n - 1]];
    for (let k = 0; k + 1 < taken.length; k++) {
      const middle = (taken[k] + taken[k + 1]) >> 1;
      candidates.push([middle - taken[k], middle]);
    }
    candidates.sort((x, y) => y[0] - x[0] || x[1] - y[1]);
    picks.push(candidates[0][1]);
  }
  const expected = [...new Set([...picks, 0, n - 1])].filter(i => i !== 64).sort((a, b) => a - b);
  assert.deepEqual([...run.outputs.waypoints], [64, ...expected]);
  assert.ok(expected.includes(0) && expected.includes(n - 1), 'the ends');
  // Rows with no coordinates are NaN in the space, no boundary and never a waypoint; a root among them is refused.
  const holes = Float32Array.from(ms);
  for (const row of [0, 1, 256]) holes[row] = NaN;
  const holed = guardedRun(WAYPOINTS, { dims: 1, waypoints: 9, seed: 0, useEarlyCellAsStart: false, named: 0 }, () => ({ ms: holes, early: Int32Array.of(100), terminal: new Int32Array(0) }));
  assert.ok([...holed.outputs.waypoints].every(i => ![0, 1, 256].includes(i)));
  assert.ok([0, 1, 256].every(i => Number.isNaN(holed.outputs.space[i])));
  assert.equal(holed.outputs.space[2], 0);
  assert.equal(holed.outputs.space[255], 1);
  assert.throws(() => runInline(WAYPOINTS, { params: { dims: 1, waypoints: 9, seed: 0, useEarlyCellAsStart: false, named: 0 }, inputs: { ms: holes, early: Int32Array.of(1), terminal: new Int32Array(0) } }), /the root \(cell 1\) has no coordinates in the space/);
  assert.throws(() => runInline(WAYPOINTS, { params: { dims: 1, waypoints: 9, seed: 0, useEarlyCellAsStart: true, named: 0 }, inputs: { ms: new Float32Array(3).fill(NaN), early: Int32Array.of(0), terminal: new Int32Array(0) } }), /no cell of the 3 cells has coordinates/);
});

/** Palantir's refinement written out (the module overview of `palantir-order.js`), every cell at once from `D`. */
function orderByHand(D, sources, n, maxIterations) {
  const rows = sources.length;
  let count = 0;
  let sum = 0;
  let sumSquares = 0;
  const near = new Float64Array(n).fill(Infinity);
  for (let r = 0; r < rows; r++) {
    for (let i = 0; i < n; i++) {
      const d = D[r * n + i];
      if (!(d < Infinity)) continue;
      count++;
      sum += d;
      sumSquares += d * d;
      near[i] = Math.min(near[i], d);
    }
  }
  const mean = sum / count;
  const bandwidth = count === 0 ? 0 : 1.06 * Math.sqrt(Math.max(0, sumSquares / count - mean * mean)) * count ** -0.2;
  let tau = Float64Array.from({ length: n }, (_, i) => (D[i] < Infinity ? D[i] : NaN));
  let iterations = 0;
  for (let t = 1; t < maxIterations; t++) {
    const next = new Float64Array(n).fill(NaN);
    for (let i = 0; i < n; i++) {
      if (!Number.isFinite(tau[i])) continue;
      let weights = 0;
      let weighted = 0;
      for (let r = 0; r < rows; r++) {
        const d = D[r * n + i];
        if (!(d < Infinity)) continue;
        const e = d === near[i] ? 1 : Math.exp(-(d * d - near[i] * near[i]) / (2 * bandwidth * bandwidth));
        const tw = r === 0 ? 0 : tau[sources[r]];
        weights += e;
        weighted += e * (r > 0 && tau[i] < tw ? tw - d : tw + d);
      }
      next[i] = weighted / weights;
    }
    const kept = [...tau.keys()].filter(i => Number.isFinite(next[i]));
    const correlation = pearsonOf(kept.map(i => tau[i]), kept.map(i => next[i]));
    tau = next;
    iterations++;
    if (correlation > 0.9999) break;
  }
  const finite = [...tau].filter(Number.isFinite);
  const least = Math.min(...finite);
  const span = Math.max(...finite) - least;
  return { pseudotime: tau.map(v => (Number.isFinite(v) ? (span > 0 ? (v - least) / span : 0) : NaN)), iterations, bandwidth, near };
}

/** Pearson's correlation of two lists. */
function pearsonOf(x, y) {
  const mx = x.reduce((a, b) => a + b, 0) / x.length;
  const my = y.reduce((a, b) => a + b, 0) / y.length;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < x.length; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  return sxy / Math.sqrt(sxx * syy);
}

/** Spearman's correlation of two lists over the places both hold a number (ties ranked by their mean place). */
function spearmanOf(a, b) {
  const kept = [...a.keys()].filter(i => Number.isFinite(a[i]) && Number.isFinite(b[i]));
  const ranked = values => {
    const order = [...values.keys()].sort((x, y) => values[x] - values[y]);
    const ranks = new Float64Array(values.length);
    for (let i = 0; i < order.length;) {
      let j = i;
      while (j + 1 < order.length && values[order[j + 1]] === values[order[i]]) j++;
      for (let k = i; k <= j; k++) ranks[order[k]] = (i + j) / 2;
      i = j + 1;
    }
    return [...ranks];
  };
  return pearsonOf(ranked(kept.map(i => a[i])), ranked(kept.map(i => b[i])));
}

/** `D` of a planted Y as `palantir-order` and `palantir-fates` read it, `blockRows` rows a block. */
const streamOf = ({ values, sources, n }, blockRows) => rowsInput(values, { rows: sources.length, row: n, blockRows }, { head: 'DHead', rows: 'DRows' });

test('palantir-order: the bandwidth, the weights, the perspectives and the stop, as written out; a part the start does not reach has none', () => {
  for (const [of, maxIterations] of [[{ n: 1500, waypoints: 60 }, 25], [{ n: 700, waypoints: 25, apart: 90 }, 25], [{ n: 300, waypoints: 12 }, 1]]) {
    const planted = examplePlanted(makeStream(7), of);
    const run = guardedRun(PALANTIR_ORDER, { maxIterations }, () => ({ sources: planted.sources, D: streamOf(planted, 5) }));
    const expected = orderByHand(planted.values, planted.sources, planted.n, maxIterations);
    assert.equal(run.summary.iterations, expected.iterations);
    close(run.summary.bandwidth, expected.bandwidth, 1e-12 * expected.bandwidth, 'the bandwidth');
    assert.equal(run.outputs.bandwidth[0], run.summary.bandwidth);
    assert.deepEqual(run.outputs.nearest, expected.near);
    for (let i = 0; i < planted.n; i++) {
      if (Number.isNaN(expected.pseudotime[i])) assert.ok(Number.isNaN(run.outputs.pseudotime[i]), `cell ${i} has none`);
      else close(run.outputs.pseudotime[i], expected.pseudotime[i], 1e-6, `cell ${i}`);
    }
    assert.equal(run.summary.reached, of.n);
    assert.equal(run.outputs.pseudotime[planted.sources[0]], 0, 'the start is at 0');
    // The planted arc length is the pseudotime's order.
    assert.ok(spearmanOf(run.outputs.pseudotime, planted.time) > 0.99);
  }
});

/** The chain, the terminal states and the fates written out (the module overview of `palantir-fates.js`), solved densely. */
function fatesByHand(inputs, { dims, knn, named }) {
  const { space, sources, pseudotime, nearest, bandwidth, terminal, endCells, values } = inputs;
  const n = pseudotime.length;
  const cells = [...sources];
  const terminals = [];
  let latestTerminals = 0;
  for (let j = 0; j < named; j++) {
    // The category's cell at an end where the start reaches it, else its latest.
    const atEnd = endCells[j] >= 0 && Number.isFinite(pseudotime[endCells[j]]);
    let latest = atEnd ? endCells[j] : -1;
    if (!atEnd) for (let i = 0; i < n; i++) if (terminal[i] === j && Number.isFinite(pseudotime[i]) && (latest < 0 || pseudotime[i] > pseudotime[latest])) latest = i;
    if (!atEnd && latest >= 0) latestTerminals++;
    if (latest < 0) terminals.push(-1);
    else {
      if (!cells.includes(latest)) cells.push(latest);
      terminals.push(cells.indexOf(latest));
    }
  }
  const states = cells.length;
  const time = cells.map(c => pseudotime[c]);
  const at = (i, l) => space[cells[i] * dims + l];
  const reached = [...cells.keys()].filter(i => Number.isFinite(time[i]));
  const take = Math.min(knn - 1, states - 1);
  const neighbours = [];
  const scale = [];
  for (let i = 0; i < states; i++) {
    const others = reached.filter(j => j !== i).map(j => {
      let squared = 0;
      for (let l = 0; l < dims; l++) squared += (at(j, l) - at(i, l)) ** 2;
      return [squared, j];
    }).sort((x, y) => x[0] - y[0] || x[1] - y[1]).slice(0, take).map(([squared, j]) => [Math.sqrt(squared), j]);
    neighbours.push(Number.isFinite(time[i]) ? others : []);
    const rank = Math.min(others.length, Math.max(1, Math.min(Math.floor(knn / 3) - 1, 30)));
    scale.push(others.length > 0 ? others[rank - 1][0] : 0);
  }
  const P = Array.from({ length: states }, () => new Float64Array(states));
  for (let i = 0; i < states; i++) {
    let sum = 0;
    for (const [z, j] of neighbours[i]) {
      if (!(z > 0) || !(time[j] >= time[i] - scale[i])) continue;
      const affinity = Math.exp(-(z * z) / (scale[i] ** 2) * 0.5 - (z * z) / (scale[j] ** 2) * 0.5);
      P[i][j] = affinity;
      sum += affinity;
    }
    for (let j = 0; j < states; j++) P[i][j] /= sum || 1;
  }
  const b = named;
  const isTerminal = i => terminals.includes(i);
  const reaches = new Set(terminals.filter(t => t >= 0));
  for (let grew = true; grew;) {
    grew = false;
    for (let i = 0; i < states; i++) if (!reaches.has(i) && [...reaches].some(t => P[i][t] > 0)) [grew] = [reaches.add(i)];
  }
  const transient = reached.filter(i => reaches.has(i) && !isTerminal(i));
  // (I − Q)·B = R by Gaussian elimination with partial pivoting, on the transient states in any order.
  const m = transient.length;
  const A = transient.map(i => [...transient.map(j => (i === j ? 1 : 0) - P[i][j]), ...terminals.map(t => (t >= 0 ? P[i][t] : 0))]);
  for (let k = 0; k < m; k++) {
    let pivot = k;
    for (let r = k + 1; r < m; r++) if (Math.abs(A[r][k]) > Math.abs(A[pivot][k])) pivot = r;
    [A[k], A[pivot]] = [A[pivot], A[k]];
    for (let r = 0; r < m; r++) {
      if (r === k) continue;
      const factor = A[r][k] / A[k][k];
      for (let c = k; c < m + b; c++) A[r][c] -= factor * A[k][c];
    }
  }
  const fateOf = cells.map(() => new Float64Array(b).fill(NaN));
  transient.forEach((i, r) => terminals.forEach((t, j) => { fateOf[i][j] = Math.max(0, A[r][m + j] / A[r][r]); }));
  terminals.forEach((t, j) => { if (t >= 0) { fateOf[t].fill(0); fateOf[t][j] = 1; } });
  const fates = new Float64Array(n * b).fill(NaN);
  const entropy = new Float64Array(n).fill(NaN);
  const h = 0.5 / (bandwidth[0] ** 2);
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(pseudotime[i])) continue;
    let weight = 0;
    const sums = new Float64Array(b);
    for (let r = 0; r < sources.length; r++) {
      const d = values[r * n + i];
      if (!(d < Infinity) || (b > 0 && !Number.isFinite(fateOf[r][0]))) continue;
      const e = d === nearest[i] ? 1 : Math.exp((nearest[i] ** 2 - d * d) * h);
      weight += e;
      for (let j = 0; j < b; j++) sums[j] += e * fateOf[r][j];
    }
    if (!(weight > 0)) continue;
    let total = 0;
    for (let j = 0; j < b; j++) total += (fates[i * b + j] = sums[j] / weight);
    if (total > 0) entropy[i] = -[...fates.subarray(i * b, (i + 1) * b)].reduce((acc, f) => acc + (f > 0 ? (f / total) * Math.log(f / total) : 0), 0);
  }
  return { fates, entropy, terminals: terminals.map(t => (t >= 0 ? cells[t] : -1)), deadEnds: reached.filter(i => !reaches.has(i)).length, latestTerminals };
}

/**
 * A planted Y's inputs to `palantir-fates`, its pseudotime its arc length, `named` categories as `palantir-fates`'s
 * examples make them, and each one's cell at an end as `ends` says: `waypoint` its first waypoint, `unreached` its
 * first cell the start does not reach, else none.
 */
function fatesInputsOf(of, named = [], blockRows = 4, ends = []) {
  const planted = examplePlanted(makeStream(3), of);
  const { n } = planted;
  const nearest = new Float64Array(n).fill(Infinity);
  for (let r = 0; r < planted.sources.length; r++) for (let i = 0; i < n; i++) nearest[i] = Math.min(nearest[i], planted.values[r * n + i]);
  const terminal = new Int32Array(named.length > 0 ? n : 0).fill(-1);
  named.forEach((past, j) => {
    for (let i = 0; i < n; i++) if (past > 1 ? i >= of.n : i < of.n && planted.time[i] > past && (i % 2 === 0) === (j === 0)) terminal[i] = j;
  });
  const endCells = Int32Array.from(named, (past, j) => {
    const among = ends[j] === 'waypoint' ? [...planted.sources] : ends[j] === 'unreached' ? Array.from({ length: n - of.n }, (_, k) => of.n + k) : [];
    return among.find(cell => terminal[cell] === j) ?? -1;
  });
  return {
    values: planted.values,
    time: planted.time,
    inputs: () => ({
      space: planted.space, sources: planted.sources, pseudotime: Float32Array.from(planted.time), nearest, bandwidth: Float64Array.of(0.04), terminal, endCells,
      D: streamOf(planted, blockRows),
    }),
  };
}

test('palantir-fates: the chain, the absorption, the fates and the entropy, as written out and solved densely', () => {
  const cases = [
    [{ n: 900, waypoints: 70 }, [0.93, 0.95], 15, ['waypoint', 'none']],
    [{ n: 400, waypoints: 30, apart: 40 }, [0.9, 1.01, 0.97], 9, ['waypoint', 'unreached', 'none']],
    [{ n: 200, waypoints: 15 }, [0.9, 0.9], 6, ['none', 'none']],
  ];
  for (const [of, named, knn, ends] of cases) {
    const made = fatesInputsOf(of, named, 4, ends);
    const params = { dims: 2, knn, named: named.length };
    const run = guardedRun(PALANTIR_FATES, params, made.inputs);
    const expected = fatesByHand({ ...made.inputs(), values: made.values }, params);
    assert.deepEqual([...run.outputs.terminals], expected.terminals);
    assert.equal(run.summary.latestTerminals, expected.latestTerminals);
    const { endCells, pseudotime } = made.inputs();
    for (const [j, cell] of endCells.entries()) if (cell >= 0 && Number.isFinite(pseudotime[cell])) assert.equal(run.outputs.terminals[j], cell, `category ${j}: its cell at an end`);
    assert.equal(run.summary.deadEnds, expected.deadEnds);
    assert.equal(run.outputs.fates.length, expected.fates.length);
    for (let k = 0; k < expected.fates.length; k++) {
      if (Number.isNaN(expected.fates[k])) assert.ok(Number.isNaN(run.outputs.fates[k]), `fate ${k} is none`);
      else close(run.outputs.fates[k], expected.fates[k], 1e-6, `fate ${k}`);
    }
    for (let i = 0; i < expected.entropy.length; i++) {
      if (Number.isNaN(expected.entropy[i])) assert.ok(Number.isNaN(run.outputs.entropy[i]), `cell ${i}'s entropy is none`);
      else close(run.outputs.entropy[i], expected.entropy[i], 1e-5, `cell ${i}'s entropy`);
    }
  }
});

test('palantir-fates: fewer than two terminal states keep the outputs\' shape; a category none of whose cells is reached has no state', () => {
  const one = fatesInputsOf({ n: 300, waypoints: 20 }, [0.95]);
  const single = guardedRun(PALANTIR_FATES, { dims: 2, knn: 9, named: 1 }, one.inputs);
  assert.equal(single.outputs.fates.length, 300);
  assert.ok([...single.outputs.entropy].every(h => h === 0 || Number.isNaN(h)) && single.outputs.entropy.some(h => h === 0), 'one fate: an entropy of 0');
  const none = guardedRun(PALANTIR_FATES, { dims: 2, knn: 9, named: 0 }, () => ({ ...fatesInputsOf({ n: 1, waypoints: 1 }).inputs() }));
  assert.equal(none.summary.terminals, 0);
  assert.equal(none.outputs.fates.length, 0);
  assert.ok(Number.isNaN(none.outputs.entropy[0]), 'no fate: no entropy');
  const lost = guardedRun(PALANTIR_FATES, { dims: 2, knn: 9, named: 2 }, fatesInputsOf({ n: 300, waypoints: 20, apart: 30 }, [0.9, 1.01]).inputs);
  assert.equal(lost.outputs.terminals[1], -1);
  assert.equal(lost.summary.unreachedTerminals, 1);
  for (let i = 0; i < 300; i++) assert.equal(lost.outputs.fates[2 * i + 1], 0, `cell ${i}: no fate to a terminal state never reached`);
  for (let i = 300; i < 330; i++) assert.ok(Number.isNaN(lost.outputs.entropy[i]), `cell ${i}, not reached: none`);
  // A cell at an end that is not of its category is refused.
  const wrong = fatesInputsOf({ n: 300, waypoints: 20 }, [0.9, 0.9]).inputs();
  wrong.endCells[0] = [...wrong.terminal.keys()].find(i => wrong.terminal[i] === 1);
  assert.throws(() => runInline(PALANTIR_FATES, { params: { dims: 2, knn: 9, named: 2 }, inputs: wrong }), /the end cell of terminal category 0 is \d+, not one of its cells/);
});

/**
 * Palantir's chain as the method runs it, in one thread: the waypoints, the exact neighbours on the space, the graph of
 * their distances, its order, the shortest paths, the pseudotime, the fates.
 */
function palantirOf(ms, dims, { root, knn = 30, waypoints = 1200, seed = 0, maxIterations = 25, terminal = new Int32Array(0), named = 0 }) {
  const wp = runInline(WAYPOINTS, { params: { dims, waypoints, seed, useEarlyCellAsStart: false, named }, inputs: { ms, early: Int32Array.of(root), terminal } });
  const { space, waypoints: sources, endCells } = wp.outputs;
  const n = space.length / dims;
  const lists = runInline(NEIGHBOR_EXACT, { params: { d: dims, k: knn - 1 }, inputs: { latent: space }, kernels: KERNELS }).outputs;
  const graph = runInline(NEIGHBOR_WEIGHTS, { params: { nNeighbors: knn, kernel: 'distance' }, inputs: lists }).outputs;
  const locality = runInline(GRAPH_ORDER, { params: {}, inputs: { indptr: graph.indptr, indices: graph.indices, selfWeight: new Float32Array(0) } }).outputs;
  const D = runInline(SHORTEST_PATHS, { params: {}, inputs: { ...inOrder({ indptr: graph.indptr, indices: graph.indices, data: graph.data }, locality), sources }, kernels: KERNELS }).outputs.D;
  const planted = { values: D, sources, n };
  const order = runInline(PALANTIR_ORDER, { params: { maxIterations }, inputs: { sources, D: streamOf(planted, 64) } });
  const fates = runInline(PALANTIR_FATES, {
    params: { dims, knn, named },
    inputs: { space, sources, pseudotime: order.outputs.pseudotime, nearest: order.outputs.nearest, bandwidth: order.outputs.bandwidth, terminal, endCells, D: streamOf(planted, 64) },
  });
  return { waypoints: wp, order, fates };
}

/** Each cell's leading fate (−1 for none), of `b` fates a cell. */
const leadingOf = (fates, b) => Array.from({ length: fates.length / Math.max(1, b) }, (_, i) => {
  let lead = -1;
  for (let j = 0; j < b; j++) if (fates[i * b + j] > (lead < 0 ? -Infinity : fates[i * b + lead])) lead = j;
  return lead;
});

test('a planted Y end to end: the pseudotime follows the arc length, each arm leads to its own end, the entropy is highest on the stem, the ends found', () => {
  // A stem and two arms in 3D, 600 cells, the stem along the first column and each arm along one of the others, so
  // that every column of the space holds a part of the trajectory (as a diffusion map's do); the stem's start the root.
  const rng = makeStream(12);
  const n = 600;
  const ms = new Float32Array(n * 3);
  const arc = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    arc[i] = t;
    const place = [Math.min(t, 0.4), 0, 0];
    if (t > 0.4) place[i % 2 === 0 ? 1 : 2] = t - 0.4;
    for (let l = 0; l < 3; l++) ms[3 * i + l] = Math.fround(place[l] + 0.005 * rng.unit());
  }
  const terminal = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) if (arc[i] > 0.95) terminal[i] = i % 2 === 0 ? 0 : 1;
  const named = palantirOf(ms, 3, { root: 0, waypoints: 150, terminal, named: 2 });
  const follows = spearmanOf(named.order.outputs.pseudotime, arc);
  assert.ok(follows >= 0.99, `the pseudotime follows the arc length: Spearman ${follows} (${JSON.stringify(named.order.summary)})`);
  const lead = leadingOf(named.fates.outputs.fates, 2);
  for (const [arm, side] of [[0, 0], [1, 1]]) {
    const cells = [...arc.keys()].filter(i => arc[i] > 0.45 && i % 2 === side);
    const own = cells.filter(i => lead[i] === arm).length / cells.length;
    assert.ok(own >= 0.99, `arm ${arm}: ${own} of its cells lead to its own end`);
  }
  const median = values => values.sort((a, b) => a - b)[values.length >> 1];
  const entropy = named.fates.outputs.entropy;
  const stem = median([...arc.keys()].filter(i => arc[i] < 0.35).map(i => entropy[i]));
  for (const side of [0, 1]) assert.ok(stem > median([...arc.keys()].filter(i => arc[i] > 0.6 && i % 2 === side).map(i => entropy[i])), 'the stem\'s entropy is the highest');
  // Found by the chain, where its neighbourhoods are narrow enough for the walk to drift along the arms: their ends.
  const found = palantirOf(ms, 3, { root: 0, waypoints: 300, knn: 10 });
  assert.equal(found.fates.summary.terminals, 2, JSON.stringify(found.fates.summary));
  assert.deepEqual([...found.fates.outputs.terminals].map(i => [i % 2, arc[i] > 0.99]).sort(), [[0, true], [1, true]]);
});

const PALANTIR_FIXTURES = new URL('./fixtures/compute/trajectory-reference/', import.meta.url);
const PALANTIR = JSON.parse(readFileSync(new URL('palantir.json', PALANTIR_FIXTURES), 'utf8')).palantir;
const palantirArray = file => {
  const bytes = readFileSync(new URL(file, PALANTIR_FIXTURES));
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
};

test('on Palantir\'s own multiscale spaces of Pancreas, Palantir\'s terminal cells are at ends, and the pseudotime, the leading fate and the entropy agree with Palantir\'s runs within its spread from seed to seed', () => {
  const { agreement, terminalStates, root } = PALANTIR;
  const names = ['Alpha', 'Beta', 'Delta', 'Epsilon'];
  const n = PALANTIR.runs[0].cells;
  // Each named category one cell, Palantir's terminal cell of it (the fixture holds no cluster codes): the rule takes
  // it only where a column of the space ends in it, so it is taken at an end, not as the category's latest cell.
  const terminal = new Int32Array(n).fill(-1);
  names.forEach((name, j) => { terminal[terminalStates[name]] = j; });
  const bar = ({ mean, sd }) => mean - 2 * sd;
  for (const run of PALANTIR.runs) {
    const set = PALANTIR.diffusion.sets.find(made => made.seed === run.seed);
    const { file, shape } = set.DM_EigenVectors_multiscaled;
    const { waypoints, order, fates } = palantirOf(palantirArray(file), shape[1], { root: root.cell, seed: run.seed, knn: PALANTIR.knn, waypoints: PALANTIR.numWaypoints, maxIterations: PALANTIR.maxIterations, terminal, named: 4 });
    assert.deepEqual([...waypoints.outputs.endCells], names.map(name => terminalStates[name]));
    assert.equal(fates.summary.latestTerminals, 0);
    assert.deepEqual([...fates.outputs.terminals], names.map(name => terminalStates[name]));
    const pseudotime = spearmanOf(order.outputs.pseudotime, palantirArray(run.pseudotime.file));
    assert.ok(pseudotime >= bar(agreement.pseudotimeSpearman), `seed ${run.seed}: the pseudotime's Spearman ${pseudotime}`);
    const theirs = leadingOf(palantirArray(run.fates.file), 4);
    const ours = leadingOf(fates.outputs.fates, 4);
    const leading = ours.filter((lead, i) => lead === theirs[i]).length / n;
    assert.ok(leading >= bar(agreement.leadingFateAgreement), `seed ${run.seed}: the leading fate agrees for ${leading} of the cells`);
    const entropy = spearmanOf(fates.outputs.entropy, palantirArray(run.entropy.file));
    assert.ok(entropy >= bar(agreement.entropySpearman), `seed ${run.seed}: the entropy's Spearman ${entropy}`);
  }
});

/** The price's counts of a program that reads `D` (rows of the waypoints, a column a cell), at `n` cells. */
function costOfReading(program, params, inputLengths, rows, n) {
  const streams = checkedStreams(program, { D: rowsCut({ rows, row: n }) });
  const S = shapeOf(program, params, inputLengths, streams, { D: 2 });
  const bytes = Object.values(buffersOf(program, S)).filter(spec => spec.over === null).reduce((sum, spec) => sum + spec.bytes, 0);
  return { bytes, work: workOf(program, S, params).reduce((sum, { count }) => sum + count, 0) };
}

test('Palantir\'s programs: a share of the cells never costs more than a larger share', () => {
  const cells = 561947;
  const shares = [0.1, 0.25, 0.5, 1].map(share => Math.round(cells * share));
  assertCostsRise(shares.map(n => costOf(WAYPOINTS, { dims: 8, waypoints: 1200, seed: 0, useEarlyCellAsStart: false, named: 4 }, { ms: n * 8, early: 1, terminal: n })), 'waypoints');
  assertCostsRise(shares.map(n => costOfReading(PALANTIR_ORDER, { maxIterations: 25 }, { sources: 1217 }, 1217, n)), 'palantir-order');
  assertCostsRise(shares.map(n => costOfReading(PALANTIR_FATES, { dims: 8, knn: 30, named: 4 }, { space: n * 8, sources: 1217, pseudotime: n, nearest: n, bandwidth: 1, terminal: n, endCells: 4 }, 1217, n)), 'palantir-fates');
});

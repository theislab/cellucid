/**
 * Leiden clusters (`assets/js/numerics/programs/leiden.js`): what the labels
 * are, where `tests/numerics-programs.test.mjs` holds that they are the same
 * bytes whoever computes them.
 *
 * - Graphs whose best clusters are known: cliques joined by one edge, a ring
 *   of cliques at resolutions that join them all, keep each, and split each.
 * - The quality the program reports is the modularity of its labels,
 *   computed here from the definition.
 * - On a graph of planted groups the clusters are as good as the references
 *   available without GPL software: networkx's Louvain communities
 *   (modularity, at three resolutions) and the planted groups themselves
 *   (adjusted Rand index, beside Louvain's and scikit-learn's spectral
 *   clustering's).
 * - A ladder's clusters at a resolution are that resolution's clusters
 *   alone; a subset's are its induced subgraph's; a vertex with no edge is
 *   in no cluster; a vertex's own weight counts in the quality.
 * - The subset of a refinement (`codes-subset`): the rows of the categories
 *   chosen, ascending, with the codes as they were read.
 * - The search of the plot's Cut and Separate (`leiden-search.js`): each rung
 *   is Leiden at that resolution alone, judged as a person would judge it
 *   (each side's majority label and its share); the answer is the lowest
 *   rung that splits the sides cleanly, then the lowest of a second ladder
 *   inside its bracket; a split under the share does not count, sides that
 *   never split answer none, a vertex with no edge is a label of its own.
 *
 * References: `fixtures/numerics/graph-reference.json`
 * (`scripts/generate-numerics-fixtures.py`).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { runInline } from '../assets/js/numerics/engine/inline.js';
import { NEIGHBOR_WEIGHTS } from '../assets/js/numerics/programs/neighbor-weights.js';
import { exampleGraph } from '../assets/js/numerics/programs/graph-input.js';
import { CODES_SUBSET } from '../assets/js/numerics/programs/codes-subset.js';
import { LEIDEN } from '../assets/js/numerics/programs/leiden.js';
import { LEIDEN_SEARCH, refineRungs } from '../assets/js/numerics/programs/leiden-search.js';
import { NEIGHBOR_EXACT } from '../assets/js/numerics/programs/neighbor-exact.js';
import { shapeOf, workOf } from '../assets/js/numerics/program.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { twin } from './helpers/numerics-twin.mjs';
import { adjustedRand, graphOfEdges, inducedGraph, modularityOf } from './helpers/cluster-quality.mjs';
import { assertCostsRise, costOf, graphReference, unpacked } from './helpers/numerics-fixtures.mjs';

const NONE = { selfWeight: new Float32Array(0), subset: new Int32Array(0) };

/** The clusters of `graph` at `resolutions`; the run's labels cut into one array a resolution. */
function clustersOf(graph, resolutions, { iterations = 2, seed = 0, selfWeight = NONE.selfWeight, subset = null } = {}) {
  const { outputs, summary } = runInline(LEIDEN, {
    params: { resolutions, iterations, randomness: 0.01, seed, subset: subset !== null },
    inputs: { ...graph, selfWeight, subset: subset ?? NONE.subset },
  });
  const m = summary.vertices;
  return { summary, labels: resolutions.map((_, at) => outputs.labels.subarray(at * m, (at + 1) * m)) };
}

/** Cliques of `size` vertices, clique c joined to the next by one edge (`ring`: the last to the first too). */
function cliques(count, size, ring) {
  const edges = [];
  for (let c = 0; c < count; c++) {
    for (let i = 0; i < size; i++) {
      for (let j = i + 1; j < size; j++) edges.push([c * size + i, c * size + j, 1]);
    }
    if (c + 1 < count || (ring && count > 2)) edges.push([c * size + size - 1, ((c + 1) % count) * size, 1]);
  }
  return graphOfEdges(count * size, edges);
}

test('cliques joined by one edge are the clusters, the larger first', () => {
  // A clique of 4 (vertices 0-3) and one of 6 (vertices 4-9), joined by the edge 3-4.
  const edges = [[3, 4, 1]];
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) edges.push([i, j, 1]);
  for (let i = 4; i < 10; i++) for (let j = i + 1; j < 10; j++) edges.push([i, j, 1]);
  const { labels, summary } = clustersOf(graphOfEdges(10, edges), [1]);
  assert.deepEqual([...labels[0]], [1, 1, 1, 1, 0, 0, 0, 0, 0, 0]);
  assert.equal(summary.clusters0, 2);
  // 2m = 44; inside 12 + 30; strengths 13 and 31: Q = 42/44 − (13² + 31²)/44².
  assert.ok(Math.abs(summary.quality0 - (42 / 44 - (13 * 13 + 31 * 31) / (44 * 44))) < 1e-15);

  // Two cliques of the same size: the one that holds the first vertex is 0.
  const even = clustersOf(cliques(2, 5, false), [1]);
  assert.deepEqual([...even.labels[0]], [0, 0, 0, 0, 0, 1, 1, 1, 1, 1]);
});

test('a ring of cliques: one cluster, the cliques, or every vertex, by the resolution', () => {
  const ring = cliques(8, 5, true);
  const { labels, summary } = clustersOf(ring, [0.02, 1, 20]);
  assert.equal(summary.clusters0, 1, 'a low resolution joins the ring');
  assert.ok(labels[0].every(label => label === 0));
  assert.equal(summary.clusters1, 8, 'resolution 1 keeps each clique');
  for (let vertex = 0; vertex < 40; vertex++) assert.equal(labels[1][vertex], Math.floor(vertex / 5));
  assert.equal(summary.clusters2, 40, 'a high resolution leaves every vertex alone');
  assert.deepEqual([...labels[2]], Array.from({ length: 40 }, (_, vertex) => vertex));
  // The cliques at resolution 1: 2m = 176, 20 inside each clique, strength 22 each.
  assert.ok(Math.abs(summary.quality1 - (160 / 176 - (8 * 22 * 22) / (176 * 176))) < 1e-15);
});

test('the reported quality is the modularity of the labels, on every example', () => {
  for (const example of LEIDEN.examples) {
    const inputs = example.inputs(makeStream(1));
    const { outputs, summary } = runInline(LEIDEN, { params: example.params, inputs });
    const n = inputs.indptr.length - 1;
    const graph = { indptr: inputs.indptr, indices: inputs.indices.subarray(0, inputs.indptr[n]), data: inputs.data.subarray(0, inputs.indptr[n]) };
    const scope = example.params.subset ? inputs.subset : Int32Array.from({ length: n }, (_, vertex) => vertex);
    example.params.resolutions.forEach((resolution, at) => {
      const ofGraph = new Int32Array(n).fill(-1);
      const labels = outputs.labels.subarray(at * scope.length, (at + 1) * scope.length);
      scope.forEach((vertex, p) => { ofGraph[vertex] = labels[p]; });
      // Vertices outside the subset are not of its subgraph; inside it, a vertex with no edge has label −1.
      const expected = modularityOf(example.params.subset ? withoutOutside(graph, scope) : graph, ofGraph, resolution, inputs.selfWeight.length > 0 ? inputs.selfWeight : null);
      assert.ok(Math.abs(summary[`quality${at}`] - expected) < 1e-12, `${example.name}, resolution ${resolution}: ${summary[`quality${at}`]} is not ${expected}`);
      assert.equal(summary[`clusters${at}`], new Set(labels.filter(label => label >= 0)).size);
      assert.equal(summary.edgeless, labels.filter(label => label < 0).length);
      // Labels by falling size.
      const sizes = [];
      for (const label of labels) if (label >= 0) sizes[label] = (sizes[label] ?? 0) + 1;
      for (let label = 1; label < sizes.length; label++) assert.ok(sizes[label] <= sizes[label - 1], `${example.name}: label ${label} is no larger than the one before`);
    });
  }
});

/** `graph` with every entry to or from a vertex outside `scope` taken out. */
function withoutOutside(graph, scope) {
  const n = graph.indptr.length - 1;
  const inside = new Uint8Array(n);
  scope.forEach(vertex => { inside[vertex] = 1; });
  const edges = [];
  for (let i = 0; i < n; i++) {
    for (let e = graph.indptr[i]; e < graph.indptr[i + 1]; e++) {
      if (inside[i] && inside[graph.indices[e]] && graph.indices[e] > i) edges.push([i, graph.indices[e], graph.data[e]]);
    }
  }
  return graphOfEdges(n, edges);
}

test('on planted groups the clusters are as good as Louvain\'s, and as true', () => {
  const reference = graphReference().layout;
  const latent = unpacked(reference.latent.values);
  const planted = unpacked(reference.planted);
  const k = reference.nNeighbors - 1;
  const lists = runInline(NEIGHBOR_EXACT, { params: { d: reference.latent.d, k }, inputs: { latent }, kernels: twin }).outputs;
  const { indptr, indices, data } = runInline(NEIGHBOR_WEIGHTS, { params: { nNeighbors: reference.nNeighbors, kernel: 'umap' }, inputs: lists }).outputs;
  const graph = { indptr, indices, data };

  // The helpers themselves, against the libraries: scikit-learn's index and networkx's modularity of Louvain's labels.
  for (const louvain of reference.louvain) {
    const labels = unpacked(louvain.labels);
    assert.ok(Math.abs(adjustedRand(planted, labels) - louvain.adjustedRand) < 1e-12, `the adjusted Rand index at resolution ${louvain.resolution}`);
    assert.ok(Math.abs(modularityOf(graph, labels, louvain.resolution) - louvain.modularity) < 1e-5, `the modularity at resolution ${louvain.resolution}`);
  }
  assert.ok(Math.abs(adjustedRand(planted, unpacked(reference.spectral.labels)) - reference.spectral.adjustedRand) < 1e-12);

  const resolutions = reference.louvain.map(({ resolution }) => resolution);
  const { labels, summary } = clustersOf(graph, resolutions);
  reference.louvain.forEach((louvain, at) => {
    const quality = modularityOf(graph, labels[at], louvain.resolution);
    assert.ok(Math.abs(summary[`quality${at}`] - quality) < 1e-12);
    assert.ok(quality >= louvain.modularity - 0.002, `resolution ${louvain.resolution}: modularity ${quality.toFixed(4)} against Louvain's ${louvain.modularity.toFixed(4)}`);
  });
  const atOne = resolutions.indexOf(1);
  const found = adjustedRand(planted, labels[atOne]);
  assert.ok(
    found >= reference.louvain[atOne].adjustedRand - 0.02,
    `adjusted Rand index ${found.toFixed(4)} with the planted groups, against Louvain's ${reference.louvain[atOne].adjustedRand.toFixed(4)} and spectral clustering's ${reference.spectral.adjustedRand.toFixed(4)}`
  );
});

test('a resolution gives the same clusters alone and in a ladder', () => {
  const graph = exampleGraph(makeStream(8), { n: 500, groups: 6, degree: 5 });
  const ladder = clustersOf(graph, [0.4, 1, 1.7, 3], { seed: 9 });
  [0.4, 1, 1.7, 3].forEach((resolution, at) => {
    const alone = clustersOf(graph, [resolution], { seed: 9 });
    assert.deepEqual(ladder.labels[at], alone.labels[0], `resolution ${resolution}`);
    assert.equal(ladder.summary[`quality${at}`], alone.summary.quality0);
  });
});

test('a subset is clustered as the subgraph it induces; a vertex with no edge in it is in no cluster', () => {
  const graph = exampleGraph(makeStream(5), { n: 400, groups: 4, degree: 4 });
  const n = 400;
  const entries = { indptr: graph.indptr, indices: graph.indices.subarray(0, graph.indptr[n]), data: graph.data.subarray(0, graph.indptr[n]) };
  // Two of the four groups, and a few vertices of a third whose neighbours are mostly outside.
  const subset = Int32Array.from({ length: n }, (_, vertex) => vertex).filter(vertex => vertex % 4 < 2 || vertex % 44 === 3);
  const ofSubset = clustersOf(graph, [1, 0.3], { subset });
  const ofInduced = clustersOf(inducedGraph(entries, subset), [1, 0.3]);
  assert.equal(ofSubset.summary.vertices, subset.length);
  assert.deepEqual(ofSubset.labels, ofInduced.labels);
  assert.deepEqual(ofSubset.summary, ofInduced.summary);
  assert.ok(ofSubset.summary.edgeless > 0, 'the subset holds vertices with no edge inside it');
  subset.forEach((vertex, p) => {
    let edges = 0;
    for (let e = graph.indptr[vertex]; e < graph.indptr[vertex + 1]; e++) if (subset.includes(graph.indices[e])) edges++;
    assert.equal(ofSubset.labels[0][p] < 0, edges === 0, `vertex ${vertex}`);
  });
});

test('a vertex\'s own weight counts in its strength and in the quality, and moves nothing by itself', () => {
  const pair = cliques(2, 5, false);
  // No weights of their own: the two cliques. A weight on every vertex changes each strength alike: the same clusters.
  const even = clustersOf(pair, [1], { selfWeight: new Float32Array(10).fill(1.5) });
  assert.deepEqual([...even.labels[0]], [0, 0, 0, 0, 0, 1, 1, 1, 1, 1]);
  assert.ok(Math.abs(even.summary.quality0 - modularityOf(pair, even.labels[0], 1, new Float32Array(10).fill(1.5))) < 1e-15);
  // One vertex whose own weight is most of the graph's: by chance alone it would hold most of every
  // cluster's weight, so it is best left alone, and the reported quality says what that is worth.
  const selfWeight = new Float32Array(10);
  selfWeight[2] = 500;
  const heavy = clustersOf(pair, [1], { selfWeight });
  assert.equal(heavy.labels[0].filter(label => label === heavy.labels[0][2]).length, 1, 'the heavy vertex is alone');
  const quality = modularityOf(pair, heavy.labels[0], 1, selfWeight);
  assert.ok(Math.abs(heavy.summary.quality0 - quality) < 1e-15);
  assert.ok(quality > modularityOf(pair, [0, 0, 0, 0, 0, 1, 1, 1, 1, 1], 1, selfWeight), 'which is worth more than the two cliques');
});

test('more iterations never lower the quality', () => {
  const graph = exampleGraph(makeStream(21), { n: 600, groups: 7, degree: 5 });
  let before = -Infinity;
  for (const iterations of [1, 2, 4]) {
    const { summary } = clustersOf(graph, [1], { iterations });
    assert.ok(summary.quality0 >= before - 1e-12, `${iterations} iterations: ${summary.quality0} after ${before}`);
    before = summary.quality0;
  }
});

test('a share of the cells never costs more than a larger share, nor a subset more than the whole', () => {
  const cells = 561947;
  const params = { resolutions: [1], iterations: 2, randomness: 0.01, seed: 0, subset: false };
  assertCostsRise([0.1, 0.25, 0.5, 1].map(share => {
    const n = Math.round(cells * share);
    return costOf(LEIDEN, params, { indptr: n + 1, indices: n * 28, data: n * 28, selfWeight: 0, subset: 0 });
  }), 'leiden');
  const whole = costOf(LEIDEN, params, { indptr: cells + 1, indices: cells * 28, data: cells * 28, selfWeight: 0, subset: 0 });
  const part = costOf(LEIDEN, { ...params, subset: true }, { indptr: cells + 1, indices: cells * 28, data: cells * 28, selfWeight: 0, subset: 20000 });
  assert.ok(part.work < whole.work && part.bytes <= whole.bytes);
});

test('an entry walked is stated longer where a processor\'s cache does not hold the graph, a search\'s rungs as a ladder\'s', () => {
  const ladder = { resolutions: [0.5, 1, 2], iterations: 2, randomness: 0.01, seed: 0, subset: false };
  const walked = (program, params, n, more = {}) => {
    const S = shapeOf(program, params, { indptr: n + 1, indices: n * 22, data: n * 22, selfWeight: 0, subset: 0, ...more });
    return workOf(program, S, params).find(({ phase }) => phase === 'iterate').count / (2 * 3 * n * 22);
  };
  // Graphs a cache holds: an entry is one count. Past it, more of the walk is in memory the larger the graph, by a share of a count.
  assert.deepEqual([5_000, 50_000].map(n => walked(LEIDEN, ladder, n)), [1, 1]);
  const [large, larger, whole] = [200_000, 560_000, 5_000_000].map(n => walked(LEIDEN, ladder, n));
  assert.ok(1 < large && large < larger && larger < whole && whole < 2, [large, larger, whole].join(' '));
  const search = { ladder: ladder.resolutions, refine: 0, share: 0.6, iterations: 2, randomness: 0.01, seed: 0, subset: false };
  assert.equal(walked(LEIDEN_SEARCH, search, 560_000, { left: 10, right: 10 }), larger);
});

test('the subset of a refinement is the rows of the categories chosen, ascending, the codes beside it as they were read', () => {
  for (const example of CODES_SUBSET.examples) {
    const { codes } = example.inputs(makeStream(0));
    const { outputs, summary } = runInline(CODES_SUBSET, { params: example.params, inputs: { codes } });
    const rows = Array.from(codes.keys()).filter(row => example.params.chosen.includes(codes[row]));
    assert.deepEqual(Array.from(outputs.subset), rows, example.name);
    assert.deepEqual(outputs.parent, codes, `${example.name}: the codes as read`);
    assert.deepEqual(summary, { cells: rows.length });
  }
  // The leiden step of a refinement reads that subset: the clusters of the subgraph it induces.
  const graph = exampleGraph(makeStream(3), { n: 120, groups: 3, degree: 5 });
  const codes = Int32Array.from({ length: 120 }, (_, row) => row % 3);
  const { outputs } = runInline(CODES_SUBSET, { params: { chosen: [0, 2], cells: 80 }, inputs: { codes } });
  assert.deepEqual(clustersOf(graph, [1], { subset: outputs.subset }).labels[0], clustersOf(inducedGraph({ indptr: graph.indptr, indices: graph.indices, data: graph.data }, outputs.subset), [1]).labels[0]);
});

/** A search on `graph` (`leiden-search`), its sides lists of vertices; its answer and each rung tested. */
function searchOf(graph, { ladder, refine = 0, share = 0.6, left, right, subset = null, seed = 0 }) {
  const { summary } = runInline(LEIDEN_SEARCH, {
    params: { ladder, refine, share, iterations: 2, randomness: 0.01, seed, subset: subset !== null },
    inputs: { ...graph, selfWeight: NONE.selfWeight, subset: subset ?? NONE.subset, left: Int32Array.from(left), right: Int32Array.from(right) },
  });
  const rungs = Array.from({ length: summary.tested }, (_, i) => ({
    resolution: summary[`resolution${i}`], clusters: summary[`clusters${i}`], left: summary[`left${i}`], right: summary[`right${i}`], clean: summary[`clean${i}`],
  }));
  return { found: Number.isNaN(summary.found) ? null : summary.found, rungs };
}

/** A side judged by hand: its majority label among `labels` at its positions (−1 counted, ties to the smaller), and its share. */
function majority(labels, positions) {
  const counts = new Map();
  for (const p of positions) counts.set(labels[p], (counts.get(labels[p]) ?? 0) + 1);
  const [label, most] = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
  return { label, share: most / positions.length };
}

/** The second ladder's rungs inside `(lo, hi)`. */
const rungsInside = (lo, hi, count) => {
  const into = new Float64Array(count);
  refineRungs(lo, hi, count, into);
  return [...into];
};

/** Each rung of a search judged by hand from Leiden's labels at that resolution alone. */
function judgedByHand(graph, rungs, { left, right, subset = null, share = 0.6, seed = 0 }) {
  const at = vertex => (subset === null ? vertex : subset.indexOf(vertex));
  return rungs.map(({ resolution }) => {
    const { labels, summary } = clustersOf(graph, [resolution], { subset, seed });
    const l = majority(labels[0], left.map(at));
    const r = majority(labels[0], right.map(at));
    return { resolution, clusters: summary.clusters0, left: l.share, right: r.share, clean: l.label !== r.label && l.share >= share && r.share >= share ? 1 : 0 };
  });
}

const range = (from, to) => Array.from({ length: to - from }, (_, at) => from + at);

test('a search is Leiden at each rung judged by its sides: the lowest clean rung, then the lowest of a second ladder inside its bracket', () => {
  // Six cliques of six in a chain; the four first are clustered, the sides the first and the fourth clique.
  const graph = cliques(6, 6, false);
  const subset = Int32Array.from(range(0, 24));
  const sides = { left: range(0, 6), right: range(18, 24), subset };
  const ladder = [0.005, 0.01, 0.5, 2];
  const { found, rungs } = searchOf(graph, { ladder, refine: 5, ...sides });
  assert.deepEqual(rungs, judgedByHand(graph, rungs, sides), 'every rung is the run of its resolution alone, judged');
  const top = rungs.findIndex(rung => rung.clean === 1);
  assert.ok(top > 0, 'the chain is one cluster at the lowest rungs and splits further up');
  assert.deepEqual(rungs.slice(0, ladder.length).map(rung => rung.resolution), ladder);
  // The second ladder: its rungs inside the bracket from the rung below the lowest clean one, and its lowest clean one found.
  const inside = rungs.slice(ladder.length);
  assert.deepEqual(inside.map(rung => rung.resolution), rungsInside(ladder[top - 1], ladder[top], 5));
  const lowest = inside.find(rung => rung.clean === 1);
  assert.equal(found, lowest === undefined ? ladder[top] : lowest.resolution);
  assert.ok(found > ladder[top - 1] && found <= ladder[top]);
  // The lowest rung of the first ladder splitting already: that one, and no second ladder.
  const early = searchOf(graph, { ladder: [0.5, 2], refine: 5, ...sides });
  assert.equal(early.found, 0.5);
  assert.equal(early.rungs.length, 2);
});

test('a split whose majority holds less than the share of its side does not count; at a lower share it does', () => {
  const graph = cliques(6, 6, false);
  const subset = Int32Array.from(range(0, 36));
  // The left side two vertices of each of the first two cliques and one of the last: its majority holds 2 in 5.
  const sides = { left: [0, 1, 6, 7, 30], right: range(30, 36), subset };
  const ladder = [0.01, 0.5, 2];
  const strict = searchOf(graph, { ladder, refine: 3, ...sides });
  assert.equal(strict.found, null);
  assert.ok(strict.rungs.some(rung => rung.left === 0.4 && rung.right === 1), 'the sides split at some rung, under the share');
  assert.deepEqual(strict.rungs, judgedByHand(graph, strict.rungs, sides));
  const loose = searchOf(graph, { ladder, refine: 3, share: 0.4, ...sides });
  assert.notEqual(loose.found, null);
  assert.deepEqual(loose.rungs, judgedByHand(graph, loose.rungs, { ...sides, share: 0.4 }));
});

test('sides that never split cleanly answer none; sides of one vertex each are judged as any', () => {
  // One clique: one cluster, until a resolution so high that every vertex is alone, and each side scatters.
  const graph = cliques(2, 8, false);
  const clique = Int32Array.from(range(0, 8));
  const never = searchOf(graph, { ladder: [0.1, 1, 3], refine: 4, left: [0, 1, 2], right: [5, 6, 7], subset: clique });
  assert.equal(never.found, null);
  assert.deepEqual(never.rungs.map(rung => [rung.clusters, rung.left, rung.right, rung.clean]), [[1, 1, 1, 0], [1, 1, 1, 0], [8, 1 / 3, 1 / 3, 0]]);
  const both = Int32Array.from(range(0, 16));
  const single = searchOf(graph, { ladder: [0.001, 1], refine: 2, left: [0], right: [15], subset: both });
  assert.deepEqual(single.rungs, judgedByHand(graph, single.rungs, { left: [0], right: [15], subset: both }));
  assert.ok(single.rungs.every(rung => rung.left === 1 && rung.right === 1));
  assert.notEqual(single.found, null);
});

test('a vertex with no edge in what is clustered is a label of its own, and every vertex is clustered where no subset is', () => {
  const graph = cliques(6, 6, false);
  // The first clique, and the middle vertex of each of the last three: none of those has an edge inside the subset.
  const subset = Int32Array.from([...range(0, 6), 20, 26, 32]);
  const { found, rungs } = searchOf(graph, { ladder: [0.01, 1], refine: 2, left: [20, 26, 32], right: range(0, 6), subset });
  assert.equal(found, 0.01, 'the vertices with no edge are one label, the clique another, from the lowest rung');
  assert.deepEqual(rungs, judgedByHand(graph, rungs, { left: [20, 26, 32], right: range(0, 6), subset }));
  // Separate: every vertex, the first and the last clique.
  const separate = searchOf(graph, { ladder: [0.005, 1, 2], left: range(0, 6), right: range(30, 36) });
  assert.deepEqual(separate.rungs, judgedByHand(graph, separate.rungs, { left: range(0, 6), right: range(30, 36) }));
  assert.equal(separate.found, separate.rungs.find(rung => rung.clean === 1)?.resolution ?? null);
});

test('a second ladder\'s rungs lie apart inside their bracket, at the fewest digits that keep them so', () => {
  const ladder = [0.1, 0.2, 0.3, 0.5, 0.75, 1, 1.5, 2, 3, 5];
  for (let at = 1; at < ladder.length; at++) {
    const [lo, hi] = [ladder[at - 1], ladder[at]];
    const rungs = rungsInside(lo, hi, 8);
    assert.equal(rungs.length, 8);
    rungs.forEach((rung, k) => {
      assert.ok(rung > lo && rung < hi && (k === 0 || rung > rungs[k - 1]), `${rung} in (${lo}, ${hi})`);
      // Rounded, each stays within a ninth of the bracket of its even place.
      assert.ok(Math.abs(rung - (lo + ((hi - lo) * (k + 1)) / 9)) < (hi - lo) / 9 / 2, `${rung} near its place in (${lo}, ${hi})`);
    });
  }
  assert.deepEqual(rungsInside(0.1, 0.2, 8), [0.11, 0.12, 0.13, 0.14, 0.16, 0.17, 0.18, 0.19]);
  assert.deepEqual(rungsInside(1, 1.5, 8), [1.06, 1.11, 1.17, 1.22, 1.28, 1.33, 1.39, 1.44]);
});

test('a search with a side of no vertex, a vertex not clustered, a ladder that does not rise or a share out of (0, 1] is refused', () => {
  const graph = cliques(2, 4, false);
  const subset = Int32Array.from(range(0, 4));
  const search = (params, left, right) => () => runInline(LEIDEN_SEARCH, {
    params: { ladder: [0.5, 1], refine: 0, share: 0.6, iterations: 2, randomness: 0.01, seed: 0, subset: true, ...params },
    inputs: { ...graph, selfWeight: NONE.selfWeight, subset, left: Int32Array.from(left), right: Int32Array.from(right) },
  });
  assert.throws(search({}, [], [1]), { code: 'leiden-search-side-empty' });
  assert.throws(search({}, [0], [6]), { code: 'leiden-search-side-vertex-unclustered' });
  assert.throws(search({ ladder: [1, 0.5] }, [0], [1]), { code: 'leiden-search-ladder' });
  assert.throws(search({ share: 0 }, [0], [1]), { code: 'leiden-search-share' });
  assert.throws(search({ share: 1.2 }, [0], [1]), { code: 'leiden-search-share' });
});

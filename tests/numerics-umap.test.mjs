/**
 * UMAP's programs: the layout (`assets/js/numerics/programs/umap-layout.js`)
 * and its three starts (`latent-start.js`, `spectral-start.js` over
 * `graph-eigen.js`'s answer of each connected part, `paga-start.js`): what
 * their bytes are, where `tests/numerics-programs.test.mjs` holds that they
 * are the same bytes whoever computes them.
 *
 * - The curve parameters are umap-learn's `find_ab_params`.
 * - The principal-component start is the latent's first principal
 *   components, and every start is stretched as umap-learn stretches one.
 * - An epoch is the forces of the paper: a graph of two vertices worked out
 *   here with `det-math.js`'s power, and the number of firings a schedule
 *   has. The learning rate starts at `alpha`: a firing moves its cell by
 *   its share, and a smaller one leaves the cells nearer their start.
 * - The layout keeps the latent's neighbours as well as umap-learn's own
 *   layout of the same graph from the same start: trustworthiness at 15
 *   within 0.005, for `min_dist` 0.5 and 0.1 and in three dimensions.
 * - Each connected part's own eigenpairs (`answer: 'segments'`) are
 *   eigenpairs of the part's operator, worked out here from the graph.
 * - A spectral start maps each part's eigenvectors onto the box its
 *   principal-component starts span, and leaves every other cell where that
 *   start put it; a PAGA start places each cell in the box scanpy's rule
 *   gives, from the record's places or from a layout of the groups in the
 *   layout's dimensions, which is PAGA's own layout of the record.
 *
 * References: `fixtures/numerics/graph-reference.json`
 * (`scripts/generate-numerics-fixtures.py`).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { forceLayoutIterate, forceLayoutStart } from '../assets/js/numerics/force-layout.js';
import { tablePow } from '../assets/js/numerics/det-math.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { GRAPH_EIGEN } from '../assets/js/numerics/programs/graph-eigen.js';
import { GRAPH_ORDER, patternOfEdges } from '../assets/js/numerics/programs/graph-order.js';
import { LATENT_START } from '../assets/js/numerics/programs/latent-start.js';
import { NEIGHBOR_WEIGHTS } from '../assets/js/numerics/programs/neighbor-weights.js';
import { exampleGraph } from '../assets/js/numerics/programs/graph-input.js';
import { NEIGHBOR_EXACT } from '../assets/js/numerics/programs/neighbor-exact.js';
import { PAGA_START } from '../assets/js/numerics/programs/paga-start.js';
import { PAGA, exampleCounted } from '../assets/js/numerics/programs/paga.js';
import { SPECTRAL_START, spectralLeast } from '../assets/js/numerics/programs/spectral-start.js';
import { UMAP_LAYOUT, umapCurve } from '../assets/js/numerics/programs/umap-layout.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { below, draw, key3, makeStream, unit } from '../assets/js/numerics/rng.js';
import { twin } from './helpers/numerics-twin.mjs';
import { trustworthiness } from './helpers/layout-quality.mjs';
import { assertCostsRise, costOf, graphReference, unpacked } from './helpers/numerics-fixtures.mjs';

const REFERENCE = graphReference().layout;
const LATENT = unpacked(REFERENCE.latent.values);
const D = REFERENCE.latent.d;
const CELLS = LATENT.length / D;
/** The share of trustworthiness a layout may be under umap-learn's. */
const TRUST_MARGIN = 0.005;

/** The app's own graph of the reference latent: the exact search, then the weights. */
let graphOfLatent = null;
function ownGraph() {
  if (graphOfLatent === null) {
    const k = REFERENCE.nNeighbors - 1;
    const lists = runInline(NEIGHBOR_EXACT, { params: { d: D, k }, inputs: { latent: LATENT }, kernels: twin }).outputs;
    const { indptr, indices, data } = runInline(NEIGHBOR_WEIGHTS, { params: { nNeighbors: REFERENCE.nNeighbors, kernel: 'umap' }, inputs: lists }).outputs;
    graphOfLatent = { indptr, indices, data };
  }
  return graphOfLatent;
}

/** The principal-component start of a latent of `d` columns in `dim` dimensions. */
const startOf = (latent, d, dim) => runInline(LATENT_START, { params: { d, dim }, inputs: { latent } }).outputs.start;

/** The layout of the reference latent's graph from its principal-component start. */
const layoutOf = (params, graph) => runInline(UMAP_LAYOUT, {
  params: { alpha: 1, gamma: 1, negatives: 5, seed: 0, ...params }, inputs: { start: startOf(LATENT, D, params.dim), ...graph },
});

test('the curve of a min_dist and a spread is umap-learn\'s', () => {
  assert.ok(REFERENCE.curves.length >= 6);
  for (const { spread, minDist, a, b } of REFERENCE.curves) {
    const curve = umapCurve(spread, minDist);
    assert.ok(Math.abs(curve.a - a) <= 1e-5 * a, `a for min_dist ${minDist}, spread ${spread}: ${curve.a} is not ${a}`);
    assert.ok(Math.abs(curve.b - b) <= 1e-5 * b, `b for min_dist ${minDist}, spread ${spread}: ${curve.b} is not ${b}`);
  }
  assert.throws(() => umapCurve(0, 0.5), RangeError);
  assert.throws(() => umapCurve(1, 3), RangeError);
});

test('the principal-component start is the first principal components, each stretched to [0, 10]', () => {
  const { a, b } = umapCurve(1, 0.5);
  const { outputs, summary } = layoutOf({ dim: 2, epochs: 1, a, b }, ownGraph());
  const expected = unpacked(REFERENCE.start);
  assert.equal(summary.placed, CELLS);
  assert.equal(outputs.positions.length, expected.length);
  let most = 0;
  for (let i = 0; i < expected.length; i++) most = Math.max(most, Math.abs(outputs.positions[i] - expected[i]));
  assert.ok(most <= 2e-5, `a start coordinate is ${most} from the reference's`);
  assert.equal(Math.min(...outputs.positions), 0);
  assert.equal(Math.max(...outputs.positions), 10);
});

test('one epoch of two joined vertices is the paper\'s forces, with det-math\'s power', () => {
  const a = 0.6;
  const b = 1.3;
  const epochs = 10;
  const seed = 5;
  const negatives = 4;
  // Two cells apart along the first axis only: stretched, the start is (0, 0) and (10, 0).
  const inputs = { start: Float32Array.of(1, 4, 3, 4), indptr: Int32Array.of(0, 1, 2), indices: Int32Array.of(1, 0), data: Float32Array.of(0.5, 0.5) };
  const start = [0, 0, 10, 0];
  const clip = value => Math.max(-4, Math.min(4, value));
  // The learning rate starts at `alpha` and falls to 0 over the epochs: at the first of two epochs it is half of it.
  for (const alpha of [1, 0.25]) {
    const { outputs, summary } = runInline(UMAP_LAYOUT, { params: { dim: 2, epochs: 2, a, b, alpha, gamma: 1, negatives, seed }, inputs });
    const rate = alpha * (1 - 1 / 2);
    const expected = [];
    for (let v = 0; v < 2; v++) {
      const other = 1 - v;
      const dx = start[2 * v] - start[2 * other];
      const d2 = dx * dx;
      const power = tablePow(d2, b);
      // The pull of the edge, twice, then each push that is not the vertex itself: all from the start.
      let step = clip(((-2 * a * b * power) / (d2 * (a * power + 1))) * dx) * 2 * rate;
      for (let i = 0; i < negatives; i++) {
        if (below(draw(key3(seed, v, 1), i), 2) === v) continue;
        step += clip((2 * b) / ((0.001 + d2) * (a * power + 1)) * dx) * rate;
      }
      expected.push(Math.fround(start[2 * v] + step), 0);
    }
    assert.deepEqual([...outputs.positions], expected, `alpha ${alpha}`);
    assert.equal(summary.firings, 2, 'the one edge fires once from each of its ends: its weight is the largest');
    assert.equal(summary.weightMost, 0.5);
    assert.ok(outputs.positions[0] > 0 && outputs.positions[2] < 10, 'the edge pulls its ends together');
  }
});

test('a smaller alpha moves the cells less in the first epochs, and another alpha is another layout', () => {
  const { a, b } = umapCurve(1, 0.5);
  const at = (alpha, epochs) => layoutOf({ dim: 2, epochs, a, b, alpha }, ownGraph()).outputs.positions;
  const start = at(1, 1);
  assert.deepEqual([...at(0.25, 1)], [...start], 'the start does not depend on it');
  /** How far each cell is from its start, summed. */
  const moved = positions => {
    let sum = 0;
    for (let cell = 0; cell < CELLS; cell++) sum += Math.hypot(positions[2 * cell] - start[2 * cell], positions[2 * cell + 1] - start[2 * cell + 1]);
    return sum;
  };
  // Every firing moves its cell by its forces times the rate (the two joined vertices above, to the bit): with a
  // quarter of the rate the cells are nearer their start after each of the first epochs.
  for (const epochs of [2, 3, 5, 9]) {
    const [slow, fast] = [moved(at(0.25, epochs)), moved(at(1, epochs))];
    assert.ok(slow > 0 && slow < fast, `after ${epochs - 1} epochs the cells moved ${slow} with alpha 0.25 and ${fast} with 1`);
  }
  assert.notDeepEqual([...at(0.25, 30)], [...at(1, 30)]);
  // A learning rate is above 0.
  for (const alpha of [0, -1, NaN, Infinity, undefined]) assert.throws(() => at(alpha, 2), RangeError, String(alpha));
});

test('an entry fires about epochs times its share of the largest weight, and never under one firing', () => {
  const rng = makeStream(4);
  const graph = exampleGraph(rng, { n: 150, degree: 5, alone: 3, weightMost: 6 });
  const start = Float32Array.from({ length: 150 * 2 }, () => rng.unit() * 4);
  const epochs = 23;
  const { a, b } = umapCurve(1, 0.5);
  const { summary } = runInline(UMAP_LAYOUT, { params: { dim: 2, epochs, a, b, alpha: 1, gamma: 1, negatives: 2, seed: 0 }, inputs: { start, ...graph } });
  const entries = graph.indptr[150];
  let most = 0;
  for (let e = 0; e < entries; e++) most = Math.max(most, graph.data[e]);
  let expected = 0;
  let never = 0;
  for (let e = 0; e < entries; e++) {
    const share = graph.data[e] * (1 / most);
    if (share < 1 / epochs) never++;
    else expected += Math.floor((epochs - 1) * share);
  }
  assert.ok(never > 0, 'the example holds weights too small to fire');
  assert.equal(summary.firings, expected);
  assert.equal(summary.weightMost, most);

  // A graph whose every weight but one is too small: only that edge moves anything.
  const faint = { indptr: Int32Array.of(0, 2, 3, 4, 4), indices: Int32Array.of(1, 2, 0, 0), data: Float32Array.of(1, 1e-3, 1, 1e-3) };
  const still = runInline(UMAP_LAYOUT, { params: { dim: 2, epochs: 50, a, b, alpha: 1, gamma: 0, negatives: 2, seed: 0 }, inputs: { start: start.subarray(0, 8), ...faint } });
  const begun = runInline(UMAP_LAYOUT, { params: { dim: 2, epochs: 1, a, b, alpha: 1, gamma: 0, negatives: 2, seed: 0 }, inputs: { start: start.subarray(0, 8), ...faint } });
  assert.deepEqual([...still.outputs.positions.subarray(4)], [...begun.outputs.positions.subarray(4)], 'vertices 2 and 3 stay at their start');
  assert.notDeepEqual([...still.outputs.positions.subarray(0, 4)], [...begun.outputs.positions.subarray(0, 4)]);
});

test('the reference layout\'s trustworthiness is scikit-learn\'s', () => {
  const layout = unpacked(REFERENCE.umapLearn.layout);
  const own = trustworthiness(LATENT, D, layout, 2, 15);
  assert.ok(Math.abs(own - REFERENCE.umapLearn.layoutTrustworthiness) < 1e-6, `${own} is not ${REFERENCE.umapLearn.layoutTrustworthiness}`);
});

for (const run of REFERENCE.umapLearn.runs) {
  test(`${run.dim} dimensions, min_dist ${run.minDist}: the layout keeps neighbours as well as umap-learn's`, () => {
    const { a, b } = umapCurve(1, run.minDist);
    const { outputs, summary } = layoutOf({ dim: run.dim, epochs: 300, a, b }, ownGraph());
    const trust = trustworthiness(LATENT, D, outputs.positions, run.dim, 15);
    assert.ok(summary.firings > 0);
    assert.ok(outputs.positions.every(Number.isFinite));
    assert.ok(trust > run.trustworthinessOfStart, `the layout (${trust}) improves on its start (${run.trustworthinessOfStart})`);
    assert.ok(
      trust >= run.trustworthinessDefaultEpochs - TRUST_MARGIN,
      `trustworthiness ${trust.toFixed(4)} against umap-learn's ${run.trustworthinessDefaultEpochs.toFixed(4)} (its default epochs) and ${run.trustworthiness300Epochs.toFixed(4)} (300 epochs)`
    );
  });
}

test('a share of the cells never costs more than a larger share, whichever the start', () => {
  const cells = 561947;
  const { a, b } = umapCurve(1, 0.5);
  const shares = [0.1, 0.25, 0.5, 1].map(share => Math.round(cells * share));
  assertCostsRise(shares.map(n => costOf(UMAP_LAYOUT, { dim: 2, epochs: 300, a, b, alpha: 1, gamma: 1, negatives: 5, seed: 0 }, { start: n * 2, indptr: n + 1, indices: n * 28, data: n * 28 })), 'umap-layout');
  assertCostsRise(shares.map(n => costOf(LATENT_START, { d: 24, dim: 3 }, { latent: n * 24 })), 'latent-start');
  assertCostsRise(shares.map(n => costOf(SPECTRAL_START, { dim: 2, components: 2 }, { vectors: n * 3, label: n, segStart: n + 1, start: n * 2 })), 'spectral-start');
  assertCostsRise(shares.map(n => costOf(GRAPH_EIGEN, {
    normalise: 'symmetric', answer: 'segments', k: 3, block: 8, degree: 20, rounds: 10, smallSegment: 160, seed: 0,
  }, { indptr: n + 1, indices: n * 28, data: n * 28, selfWeight: n, perm: n, inv: n, label: n, segStart: n + 1 })), 'graph-eigen, a spectral start\'s');
  assertCostsRise(shares.map(n => costOf(PAGA_START, { dim: 3, groups: 69, iterations: 500, threshold: 0.01, seed: 0 }, {
    codes: n, edgeA: 400, edgeB: 400, edgeW: 400, pos: 0,
  })), 'paga-start');
});

test('the principal-component start leaves a row that is not finite out of the components and gives it none; a latent of fewer columns than its dimensions is refused', () => {
  const latent = LATENT.slice();
  latent[5 * D + 3] = NaN;
  latent[17 * D] = -Infinity;
  const { outputs, summary } = runInline(LATENT_START, { params: { d: D, dim: 3 }, inputs: { latent } });
  assert.equal(summary.placed, CELLS - 2);
  for (const cell of [5, 17]) for (let axis = 0; axis < 3; axis++) assert.ok(Number.isNaN(outputs.start[cell * 3 + axis]));
  // The other rows' components are those of the finite rows alone: the same as the latent without the two rows.
  const kept = [];
  for (let cell = 0; cell < CELLS; cell++) if (cell !== 5 && cell !== 17) kept.push(...LATENT.subarray(cell * D, (cell + 1) * D));
  const alone = startOf(Float32Array.from(kept), D, 3);
  let at = 0;
  for (let cell = 0; cell < CELLS; cell++) {
    if (cell === 5 || cell === 17) continue;
    for (let axis = 0; axis < 3; axis++) assert.equal(outputs.start[cell * 3 + axis], alone[at * 3 + axis]);
    at++;
  }
  // As scikit-learn's PCA refuses more components than features: a start along an axis the latent has none for
  // would be one value for every cell, a plane no layout leaves.
  for (const [d, dim] of [[2, 3], [1, 2], [1, 3]]) {
    assert.throws(
      () => startOf(LATENT.filter((_, i) => i % D < d), d, dim),
      error => error instanceof KernelRefusal && error.code === 'latent-too-narrow' && error.facts.columns === d && error.facts.dimensions === dim,
    );
  }
  // One component of one column is the column centred (a spectral start's, of a latent of one column).
  const column = LATENT.filter((_, i) => i % D === 0);
  const mean = column.reduce((sum, value) => sum + value, 0) / CELLS;
  const one = startOf(column, 1, 1);
  const sign = Math.sign(one[0] * (column[0] - mean));
  for (let cell = 0; cell < CELLS; cell++) assert.ok(Math.abs(one[cell] - sign * (column[cell] - mean)) <= 1e-5 * (1 + Math.abs(column[cell])), `cell ${cell}`);
  assert.equal(runInline(LATENT_START, { params: { d: 3, dim: 2 }, inputs: { latent: new Float32Array(0) } }).summary.placed, 0);
});

/**
 * Each connected part's pairs (`graph-eigen`, `answer: 'segments'`) on a
 * graph of parts: for each vertex its own part's vectors, each an
 * eigenvector of the part's operator worked out here from the rows, of
 * length 1 over the part and orthogonal to the part's others; NaN past the
 * pairs a part holds and on a vertex in none.
 */
function partsOf(graph, selfWeight, params) {
  const n = graph.indptr.length - 1;
  const order = runInline(GRAPH_ORDER, { params: {}, inputs: { indptr: graph.indptr, indices: graph.indices, selfWeight } }).outputs;
  const segStart = new Int32Array(n + 1);
  segStart.set(order.segStart);
  const run = runInline(GRAPH_EIGEN, { params, inputs: { ...graph, selfWeight, perm: order.perm, inv: order.inv, label: order.label, segStart } });
  return { order, run };
}

test('graph-eigen answers each connected part its own eigenpairs, each an eigenvector of the part\'s normalised adjacency', () => {
  const rng = makeStream(9);
  // Parts of 260, 40, 7, 3 and 2 vertices, and two with no edge.
  const sizes = [260, 40, 7, 3, 2];
  const n = sizes.reduce((sum, size) => sum + size, 0) + 2;
  const edges = [];
  let first = 0;
  for (const size of sizes) {
    for (let i = 1; i < size; i++) edges.push([first + i - 1, first + i]);
    for (let i = 0; i < 2 * size; i++) {
      const [u, v] = [first + rng.below(size), first + rng.below(size)];
      // A graph's rows hold no entry of a vertex to itself: its own weight is handed apart (`selfWeight`).
      if (u !== v) edges.push([u, v]);
    }
    first += size;
  }
  const pattern = patternOfEdges(n, edges);
  // A weight of each pair, the same from either end: the graph is symmetric.
  const data = new Float32Array(pattern.indices.length);
  for (let v = 0; v < n; v++) {
    for (let e = pattern.indptr[v]; e < pattern.indptr[v + 1]; e++) {
      const u = pattern.indices[e];
      data[e] = 0.1 + unit(draw(key3(9, Math.min(u, v), Math.max(u, v)), 0));
    }
  }
  const graph = { ...pattern, data };
  const selfWeight = Float32Array.from({ length: n }, (_, v) => (v % 9 === 0 ? 0.5 : 0));
  const k = 4;
  const { order, run } = partsOf(graph, selfWeight, { normalise: 'symmetric', answer: 'segments', k, block: 8, degree: 20, rounds: 10, smallSegment: 50, seed: 0 });
  const { vectors, values, segmentOf } = run.outputs;
  const strength = Float64Array.from({ length: n }, (_, v) => {
    let sum = selfWeight[v];
    for (let e = graph.indptr[v]; e < graph.indptr[v + 1]; e++) sum += graph.data[e];
    return sum;
  });
  const r = Float64Array.from(strength, d => (d > 0 ? 1 / Math.sqrt(d) : 0));
  for (let part = 0; part < sizes.length; part++) {
    const members = [];
    for (let v = 0; v < n; v++) if (order.label[v] === part) members.push(v);
    assert.equal(members.length, sizes[part], 'the parts by size, largest first');
    const pairs = Math.min(k, members.length);
    for (const v of members) for (let j = pairs; j < k; j++) assert.ok(Number.isNaN(vectors[v * k + j]), `part ${part}: no pair ${j}`);
    for (let j = 0; j < pairs; j++) {
      const x = v => vectors[v * k + j];
      let norm = 0;
      for (const v of members) norm += x(v) ** 2;
      // Its value is its Rayleigh quotient on the part's rows: then its residual.
      let quotient = 0;
      const product = new Map();
      for (const v of members) {
        let sum = selfWeight[v] * r[v] * x(v);
        for (let e = graph.indptr[v]; e < graph.indptr[v + 1]; e++) sum += graph.data[e] * r[graph.indices[e]] * x(graph.indices[e]);
        product.set(v, r[v] * sum);
        quotient += x(v) * r[v] * sum;
      }
      let residual = 0;
      for (const v of members) residual += (product.get(v) - quotient * x(v)) ** 2;
      assert.ok(Math.abs(norm - 1) < 1e-5, `part ${part}, pair ${j}: length ${norm}`);
      assert.ok(Math.sqrt(residual) < 1e-5, `part ${part}, pair ${j}: residual ${Math.sqrt(residual)}`);
      if (j === 0) assert.ok(Math.abs(quotient - 1) < 1e-6, `part ${part}: its first pair is its trivial one`);
      for (let other = 0; other < j; other++) {
        let dot = 0;
        for (const v of members) dot += x(v) * vectors[v * k + other];
        assert.ok(Math.abs(dot) < 1e-5, `part ${part}: pairs ${other} and ${j} are orthogonal (${dot})`);
      }
      if (part === 0) assert.ok(Math.abs(values[j] - quotient) < 1e-6, `the values are the largest part's: ${values[j]} and ${quotient}`);
    }
  }
  for (let v = n - 2; v < n; v++) for (let j = 0; j < k; j++) assert.ok(Number.isNaN(vectors[v * k + j]), `vertex ${v} with no edge`);
  assert.deepEqual([...segmentOf], [0, 0, 0, 0]);
  assert.equal(run.summary.pairs, sizes.reduce((sum, size) => sum + Math.min(k, size), 0));
  assert.ok(run.summary.residual < 1e-5);
  // A connected graph: the parts' answer is the top answer's columns.
  const one = exampleGraph(makeStream(3), { n: 500, groups: 1, degree: 6 });
  const params = { normalise: 'symmetric', k: 3, block: 8, degree: 20, rounds: 4, smallSegment: 50, seed: 0 };
  const top = partsOf(one, new Float32Array(0), params).run;
  const own = partsOf(one, new Float32Array(0), { ...params, answer: 'segments' }).run;
  assert.equal(top.summary.segments, 1);
  assert.deepEqual(own.outputs.vectors, top.outputs.vectors);
  assert.deepEqual(own.outputs.values, top.outputs.values);
  assert.throws(() => partsOf(one, new Float32Array(0), { ...params, answer: 'all' }), /answer is 'all'/);
});

test('a spectral start maps each part\'s eigenvectors onto the box its principal-component starts span, about the latent\'s centre as deep as its widest box along an axis the latent lacks, and leaves every other cell at that start', () => {
  const rng = makeStream(12);
  for (const dim of [2, 3]) for (let components = 1; components <= dim; components++) {
    const least = spectralLeast(dim);
    // Parts of 90, 30, `least` and `least - 1` vertices, one vertex with no edge.
    const sizes = [90, 30, least, least - 1];
    const n = sizes.reduce((sum, size) => sum + size, 0) + 1;
    const label = new Int32Array(n).fill(-1);
    const segStart = new Int32Array(sizes.length + 1);
    let first = 0;
    sizes.forEach((size, part) => {
      for (let at = 0; at < size; at++) label[(first + at) * 7 % n] = part;
      first += size;
      segStart[part + 1] = first;
    });
    const vectors = Float32Array.from({ length: n * (dim + 1) }, () => rng.unit() * 2 - 1);
    // The start of `components` columns: one principal component a column, as many as the latent has up to `dim`.
    const start = Float32Array.from({ length: n * components }, () => rng.unit() * 20 - 5);
    // The second part's last axis holds one value; a cell of it has no finite start.
    for (let v = 0; v < n; v++) if (label[v] === 1) vectors[v * (dim + 1) + dim] = 0.25;
    const unstarted = label.indexOf(1);
    start[unstarted * components] = NaN;
    const { outputs, summary } = runInline(SPECTRAL_START, { params: { dim, components }, inputs: { vectors, label, segStart, start } });
    const { placed } = outputs;
    const what = `${dim} dimensions from ${components} components`;
    assert.deepEqual(summary, { segments: 4, parts: 3, spectral: 90 + 30 + least, kept: least - 1 + 1 });
    const startAt = (v, axis) => (axis < components ? start[v * components + axis] : 0);
    for (let part = 0; part < 4; part++) {
      const members = [];
      for (let v = 0; v < n; v++) if (label[v] === part) members.push(v);
      const finite = members.filter(v => [...start.subarray(v * components, (v + 1) * components)].every(Number.isFinite));
      const boxOf = axis => [Math.min(...finite.map(v => start[v * components + axis])), Math.max(...finite.map(v => start[v * components + axis]))];
      const widest = Math.max(...Array.from({ length: components }, (_, axis) => boxOf(axis)[1] - boxOf(axis)[0]));
      for (let axis = 0; axis < dim; axis++) {
        if (part === 3) {
          for (const v of members) assert.equal(placed[v * dim + axis], startAt(v, axis), `${what}: a part too small keeps its start, at the centre along an axis the latent lacks`);
          continue;
        }
        const [least2, most] = axis < components ? boxOf(axis) : [-widest / 2, widest / 2];
        const values = members.map(v => vectors[v * (dim + 1) + axis + 1]);
        const low = Math.min(...values);
        const high = Math.max(...values);
        for (const v of members) {
          const expected = high > low ? least2 + ((vectors[v * (dim + 1) + axis + 1] - low) * (most - least2)) / (high - low) : least2 + (most - least2) / 2;
          assert.equal(placed[v * dim + axis], Math.fround(expected), `${what}: part ${part}, cell ${v}, axis ${axis}`);
        }
        const spans = members.map(v => placed[v * dim + axis]);
        if (high > low) {
          assert.equal(Math.min(...spans), Math.fround(least2));
          assert.equal(Math.max(...spans), Math.fround(most));
          assert.ok(most > least2, `${what}: part ${part} spreads along axis ${axis}`);
        }
      }
    }
    const alone = label.indexOf(-1);
    for (let axis = 0; axis < dim; axis++) assert.equal(placed[alone * dim + axis], startAt(alone, axis), `${what}: a vertex with no edge keeps its start`);
    // A part none of whose cells has a finite start has no place, along every axis; nor has a vertex with no edge and
    // no start.
    const blind = start.slice();
    for (let v = 0; v < n; v++) if (label[v] === 2) blind.fill(Infinity, v * components, (v + 1) * components);
    blind.fill(NaN, alone * components, (alone + 1) * components);
    const none = runInline(SPECTRAL_START, { params: { dim, components }, inputs: { vectors, label, segStart, start: blind } }).outputs.placed;
    for (let v = 0; v < n; v++) {
      if (label[v] === 2 || v === alone) for (let axis = 0; axis < dim; axis++) assert.ok(Number.isNaN(none[v * dim + axis]), `${what}: no place`);
    }
  }
  assert.throws(() => runInline(SPECTRAL_START, { params: { dim: 2, components: 3 }, inputs: { vectors: new Float32Array(0), label: new Int32Array(0), segStart: Int32Array.of(0), start: new Float32Array(0) } }), /components is 3/);
});

test('a PAGA start places each cell in the box half the way to its group\'s nearest group, from the record\'s places or from a layout of the groups', () => {
  const groups = 5;
  // Group 0 is joined to 1 and 2 (more to 2), 1 to 3, 3 and 4 equally to 1 and ... 4 to none.
  const edgeA = Uint32Array.of(0, 0, 1, 2);
  const edgeB = Uint32Array.of(1, 2, 3, 3);
  const edgeW = Float32Array.of(0.3, 0.6, 0.2, 0.2);
  const nearest = [2, 0, 0, 1, -1];
  const codes = Int32Array.from({ length: 60 }, (_, cell) => (cell % 13 === 0 ? -1 : cell % groups));
  const pos = Float64Array.of(0, 0, 4, 1, -2, 3, 6, -1, 9, 9);
  const seed = 3;
  const params = { dim: 2, groups, iterations: 50, threshold: 0.01, seed };
  const run = runInline(PAGA_START, { params, inputs: { codes, edgeA, edgeB, edgeW, pos } });
  const placeOf = (places, dim) => (cell, axis) => {
    const group = codes[cell];
    if (group < 0) {
      let sum = 0;
      for (let g = 0; g < groups; g++) sum += places[g * dim + axis];
      return sum / groups;
    }
    if (nearest[group] < 0) return places[group * dim + axis];
    const delta = places[group * dim + axis] - places[nearest[group] * dim + axis];
    return places[group * dim + axis] - 0.5 * delta + unit(draw(key3(seed, cell, axis), 0)) * delta;
  };
  const expected = placeOf(pos, 2);
  for (let cell = 0; cell < codes.length; cell++) {
    for (let axis = 0; axis < 2; axis++) assert.equal(run.outputs.placed[cell * 2 + axis], Math.fround(expected(cell, axis)), `cell ${cell}, axis ${axis}`);
  }
  assert.deepEqual(run.summary, { groups, grouped: codes.filter(code => code >= 0).length, ungrouped: codes.filter(code => code < 0).length, laidOut: 0 });
  // Without places, or in three dimensions: the groups laid out by force-layout.js over the pairs at the threshold.
  for (const dim of [2, 3]) {
    const laid = runInline(PAGA_START, { params: { ...params, dim, threshold: 0.25 }, inputs: { codes, edgeA, edgeB, edgeW, pos: new Float64Array(0) } });
    const places = new Float64Array(groups * dim);
    forceLayoutStart(places, groups, dim, seed);
    // The pairs at or above 0.25: (0, 1) and (0, 2).
    forceLayoutIterate(places, new Float64Array(groups * dim), groups, dim, Int32Array.of(0, 0), Int32Array.of(1, 2), Float64Array.of(edgeW[0], edgeW[1]), 2, 0, 50, 50);
    const at = placeOf(places, dim);
    for (let cell = 0; cell < codes.length; cell++) {
      for (let axis = 0; axis < dim; axis++) assert.equal(laid.outputs.placed[cell * dim + axis], Math.fround(at(cell, axis)), `${dim}D: cell ${cell}, axis ${axis}`);
    }
    assert.equal(laid.summary.laidOut, 1);
  }
  assert.throws(() => runInline(PAGA_START, { params: { ...params, dim: 3 }, inputs: { codes, edgeA, edgeB, edgeW, pos } }), /pos holds 10 values: 3 for each of 5 groups/);
});

test('a PAGA start lays a record out where PAGA lays the record it writes out, in two and three dimensions, by its float32 connectivities', () => {
  // A neighbor graph of 7 groups whose connectivities PAGA computes in float64 and a record holds as float32.
  const groups = 7;
  const { codes, ...graph } = exampleCounted(makeStream(12), { n: 420, groups, neighbors: 9, ungrouped: 0, spare: 0 });
  const pagaOf = (dimensions, threshold) => runInline(PAGA, { params: { groups, dimensions, iterations: 80, threshold, seed: 6 }, inputs: { codes, ...graph } });
  const { connIndptr, connIndices, connData } = pagaOf(2, 0.01).outputs;
  const pairs = [];
  for (let a = 0; a < groups; a++) for (let e = connIndptr[a]; e < connIndptr[a + 1]; e++) if (connIndices[e] > a) pairs.push([a, connIndices[e], connData[e]]);
  // The record as a start reads it (`paga-record.js`): the upper triangle, its connectivities as float32.
  const record = { codes, edgeA: Uint32Array.from(pairs, pair => pair[0]), edgeB: Uint32Array.from(pairs, pair => pair[1]), edgeW: Float32Array.from(pairs, pair => pair[2]) };
  const unlike = pairs.filter(([, , w]) => Math.fround(w) !== w);
  assert.ok(unlike.length >= 3, 'connectivities that float32 holds as other numbers');
  // Thresholds: the weakest connectivity (every pair); the weakest whose float32 is under it, a pair laid out in neither
  // layout; the strongest float32 (the strongest pairs alone).
  const weights = pairs.map(([, , w]) => w).sort((x, y) => x - y);
  const under = weights.find(w => Math.fround(w) < w);
  assert.ok(under < weights[weights.length - 1], 'a pair under the threshold beside pairs over it');
  for (const dim of [2, 3]) {
    const places = new Set();
    for (const threshold of [weights[0], under, Math.fround(weights[weights.length - 1])]) {
      const laid = pagaOf(dim, threshold);
      assert.equal(laid.summary.edges, pairs.filter(([, , w]) => Math.fround(w) >= threshold).length, 'the pairs counted are those laid out');
      const start = pos => runInline(PAGA_START, { params: { dim, groups, iterations: 80, threshold, seed: 6 }, inputs: { ...record, pos } });
      const own = start(new Float64Array(0));
      assert.equal(own.summary.laidOut, 1);
      // A start places its cells by the groups' places: laid out by it, or PAGA's handed over, the same bytes.
      assert.deepEqual(own.outputs.placed, start(laid.outputs.pos).outputs.placed, `${dim}D, threshold ${threshold}`);
      places.add(own.outputs.placed.join());
    }
    assert.equal(places.size, 3, `${dim}D: each threshold lays out other edges`);
  }
});

test('a start row that is not finite has no place and moves no other vertex, whatever it holds', () => {
  const { a, b } = umapCurve(1, 0.5);
  const rng = makeStream(6);
  const graph = exampleGraph(rng, { n: 300, degree: 4, weightMost: 37.5 });
  const start = Float32Array.from({ length: 300 * 3 }, () => rng.unit() * 6 - 3);
  const nan = start.slice();
  const held = start.slice();
  const rows = { 17: [2, NaN], 120: [0, -Infinity], 299: [0, Infinity] };
  for (const [row, [axis, value]] of Object.entries(rows)) {
    held[Number(row) * 3 + axis] = value;
    nan.fill(NaN, Number(row) * 3, Number(row) * 3 + 3);
  }
  const layout = inputs => runInline(UMAP_LAYOUT, { params: { dim: 3, epochs: 9, a, b, alpha: 1, gamma: 1, negatives: 3, seed: 7 }, inputs: { start: inputs, ...graph } });
  const made = layout(held);
  for (let cell = 0; cell < 300; cell++) {
    const values = [...made.outputs.positions.subarray(cell * 3, cell * 3 + 3)];
    if (Object.hasOwn(rows, cell)) assert.ok(values.every(Number.isNaN), `row ${cell} is NaN throughout`);
    else assert.ok(values.every(Number.isFinite), `row ${cell} is finite`);
  }
  assert.equal(made.summary.nonFinite, 3);
  // An infinity is no other start than a NaN: the same bytes as the rows NaN throughout.
  assert.deepEqual(Buffer.from(made.outputs.positions.buffer), Buffer.from(layout(nan).outputs.positions.buffer));
});

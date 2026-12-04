/**
 * What the t-SNE layout's bytes are (`numerics/programs/tsne-layout.js`):
 * its repulsion and Z against the exact sums over every pair, and their
 * error falling as the boxes narrow; a planted set's groups apart and its
 * divergence and kept share within openTSNE's spread over seeds; rows of
 * the start with no place; the locality order serving only memory; the
 * grid's buffers deciding no byte; the learning rate's rule; the divergence
 * by iteration. Its examples' bytes on gangs and transports are
 * `numerics-programs`'.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { runInline } from '../assets/js/numerics/engine/inline.js';
import { exampleGraph, exampleOrder } from '../assets/js/numerics/programs/graph-input.js';
import { GRAPH_ORDER } from '../assets/js/numerics/programs/graph-order.js';
import { ORDERED_GRAPH } from '../assets/js/numerics/programs/ordered-graph.js';
import { TSNE_LAYOUT } from '../assets/js/numerics/programs/tsne-layout.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { EMBEDDING_REFERENCE, embeddingArray, embeddingGraph } from './helpers/embedding-reference.mjs';
import { keptShare, nearestNeighbours, tsneKL } from './helpers/layout-quality.mjs';

/** The method's parameters (openTSNE's), which a case changes. */
const RECIPE = Object.freeze({
  iterations: 750, exaggerated: 250, earlyExaggeration: 12, exaggeration: 1, learningRate: 'auto', momentum: 0.8, startStd: 1e-4,
  boxesLeast: 50, boxWidth: 1, boxesMost: 400, klEvery: 50,
});

/** The identity order of `n` cells. */
function ownOrder(n) {
  const perm = Int32Array.from({ length: n }, (_, i) => i);
  return { perm, inv: perm.slice() };
}

/** A run of the layout over P in the cells' own order. */
const layOut = (params, P, start) => runInline(TSNE_LAYOUT, { params: { ...RECIPE, ...params }, inputs: { ...P, start, ...ownOrder(P.indptr.length - 1) } });

/** P on `n` planted cells: a symmetric graph whose float32 weights sum to 1. */
function plantedP(rng, n) {
  const graph = exampleGraph(rng, { n, groups: 5, degree: 8 });
  let total = 0;
  for (let e = 0; e < graph.indptr[n]; e++) total += graph.data[e];
  const data = Float32Array.from(graph.data.subarray(0, graph.indptr[n]), w => w / total);
  return { indptr: graph.indptr, indices: graph.indices.subarray(0, graph.indptr[n]), data };
}

/** `n` cells in five groups a span of about `span` wide, as a t-SNE's are midway. */
function plantedStart(rng, n, span) {
  const start = new Float32Array(2 * n);
  for (let i = 0; i < n; i++) {
    const group = i % 5;
    start[2 * i] = (group / 5 - 0.5) * span + (rng.unit() - 0.5) * span * 0.1;
    start[2 * i + 1] = (((group * 2) % 5) / 5 - 0.5) * span + (rng.unit() - 0.5) * span * 0.1;
  }
  return start;
}

/** The exact repulsion of a layout, `(1/Z) Σ_j w_ij² (y_i − y_j)`, and Z. */
function exactRepulsion(y, n) {
  let z = 0;
  const sums = new Float64Array(2 * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const d1 = y[2 * i] - y[2 * j];
      const d2 = y[2 * i + 1] - y[2 * j + 1];
      const w = 1 / (1 + d1 * d1 + d2 * d2);
      z += w;
      sums[2 * i] += w * w * d1;
      sums[2 * i + 1] += w * w * d2;
    }
  }
  return { z, force: sums.map(value => value / z) };
}

/** Each axis's values less their mean. */
function centred(values) {
  const n = values.length / 2;
  const out = Float64Array.from(values);
  for (let axis = 0; axis < 2; axis++) {
    let mean = 0;
    for (let i = 0; i < n; i++) mean += values[2 * i + axis] / n;
    for (let i = 0; i < n; i++) out[2 * i + axis] -= mean;
  }
  return out;
}

/** ‖a − b‖ / ‖b‖. */
function relativeError(a, b) {
  let error = 0;
  let size = 0;
  for (let k = 0; k < a.length; k++) {
    error += (a[k] - b[k]) ** 2;
    size += b[k] ** 2;
  }
  return Math.sqrt(error / size);
}

/**
 * The repulsion one iteration makes and the Z its divergence uses, at a box
 * width, on a layout (`layout`, scaled by 1): with no affinity, momentum 0
 * and gains of 1.2 (the first iteration's), the step is `1.2 · rate ·
 * repulsion` less its mean (the layout is moved to mean 0); the divergence
 * at the start is the exact one but for log Z.
 */
function repulsionAt(boxWidth, layout, P) {
  const n = layout.length / 2;
  const rate = 1000;
  const empty = { indptr: new Int32Array(n + 1), indices: new Int32Array(0), data: new Float32Array(0) };
  let mean = 0;
  for (let i = 0; i < n; i++) mean += layout[2 * i] / n;
  let variance = 0;
  for (let i = 0; i < n; i++) variance += (layout[2 * i] - mean) ** 2 / n;
  const params = { iterations: 0, exaggerated: 0, momentum: 0, learningRate: rate, boxWidth, startStd: Math.sqrt(variance) };
  const before = layOut(params, empty, layout).outputs.positions;
  const after = layOut({ ...params, iterations: 1 }, empty, layout).outputs.positions;
  const exact = exactRepulsion(before, n);
  const step = Float64Array.from(after, (value, k) => value - before[k]);
  const expected = centred(exact.force.map(force => 1.2 * rate * force));
  const divergence = layOut(params, P, layout);
  return { error: relativeError(step, expected), zError: Math.abs(divergence.summary.kl - tsneKL(P, divergence.outputs.positions, 2)) };
}

test('the repulsion and Z on openTSNE\'s Pancreas layout against the exact sums over every pair: within the bars at a box a unit wide, the error falling as the boxes narrow', () => {
  const reference = EMBEDDING_REFERENCE.datasets.pancreas.tsne;
  const P = embeddingGraph(reference.P);
  const layout = embeddingArray(reference.runs[0].layout);
  const coarse = repulsionAt(1, layout, P);
  const fine = repulsionAt(0.5, layout, P);
  assert.ok(coarse.error <= 0.05, `the repulsion's relative error at one box a unit: ${coarse.error}`);
  assert.ok(coarse.zError <= 0.01, `|Δ log Z| at one box a unit: ${coarse.zError}`);
  assert.ok(fine.error * 6 <= coarse.error, `halving the box: ${coarse.error} to ${fine.error}`);
  assert.ok(fine.zError * 6 <= coarse.zError, `halving the box, |Δ log Z|: ${coarse.zError} to ${fine.zError}`);
});

test('a planted set\'s groups lie apart, and its divergence and kept share are within openTSNE\'s spread over seeds', () => {
  const reference = EMBEDDING_REFERENCE.datasets.synthetic;
  const P = embeddingGraph(reference.tsne.P);
  const start = embeddingArray(reference.tsne.runs[0].start);
  const labels = embeddingArray(reference.labels);
  const { outputs, summary } = layOut({}, P, start);
  const { klExact, keptShare: kept } = reference.tsne;
  const exact = tsneKL(P, outputs.positions, 2);
  assert.ok(exact <= klExact.mean + 2 * klExact.sd, `exact KL ${exact}, openTSNE ${klExact.mean} ± ${klExact.sd}`);
  assert.ok(Math.abs(summary.kl - exact) <= 0.01, `the estimate ${summary.kl} against the exact ${exact}`);
  const share = keptShare(embeddingArray(reference.latentNeighbors), 15, outputs.positions, 2);
  assert.ok(share >= kept.mean - 2 * kept.sd, `kept share ${share}, openTSNE ${kept.mean} ± ${kept.sd}`);
  // Each cell's nearest cell in the layout is of its own group.
  const n = labels.length;
  const nearest = nearestNeighbours(outputs.positions, n, 2, 1);
  let own = 0;
  for (let i = 0; i < n; i++) if (labels[nearest[i]] === labels[i]) own++;
  assert.ok(own / n >= 0.98, `${own} of ${n} cells' nearest is of their group`);
});

test('rows of the start with no place: NaN throughout, the same bytes as NaN rows, and every other cell placed', () => {
  const rng = makeStream(3);
  const n = 160;
  const P = plantedP(rng, n);
  const start = plantedStart(rng, n, 1);
  const unplaced = [7, 50, 159];
  const withInfinities = Float32Array.from(start);
  withInfinities[2 * 7] = Infinity;
  withInfinities[2 * 50 + 1] = -Infinity;
  withInfinities[2 * 159] = NaN;
  const withNaN = Float32Array.from(start);
  for (const i of unplaced) withNaN.fill(NaN, 2 * i, 2 * i + 2);
  const params = { iterations: 30, exaggerated: 10, boxesLeast: 8 };
  const a = layOut(params, P, withInfinities);
  const b = layOut(params, P, withNaN);
  assert.deepEqual(new Uint8Array(a.outputs.positions.buffer), new Uint8Array(b.outputs.positions.buffer));
  assert.deepEqual(new Uint8Array(a.outputs.kl.buffer), new Uint8Array(b.outputs.kl.buffer));
  assert.equal(a.summary.placed, n - 3);
  assert.equal(a.summary.nonFinite, 3);
  for (let i = 0; i < n; i++) {
    const placed = Number.isFinite(a.outputs.positions[2 * i]) && Number.isFinite(a.outputs.positions[2 * i + 1]);
    assert.equal(placed, !unplaced.includes(i), `cell ${i}`);
  }
});

test('the locality order serves memory only: a layout over P in another order is the same layout, read back in the cells\' order', () => {
  const rng = makeStream(9);
  const n = 300;
  const P = plantedP(rng, n);
  const start = plantedStart(rng, n, 1);
  const params = { ...RECIPE, iterations: 20, exaggerated: 10, boxesLeast: 8 };
  const own = runInline(TSNE_LAYOUT, { params, inputs: { ...P, start, ...ownOrder(n) } });
  // The graph's own locality order, and a shuffle.
  const order = runInline(GRAPH_ORDER, { params: {}, inputs: { indptr: P.indptr, indices: P.indices, selfWeight: new Float32Array(0) } }).outputs;
  for (const { perm, inv } of [{ perm: order.perm, inv: order.inv }, exampleOrder(rng, n)]) {
    const laid = runInline(ORDERED_GRAPH, { params: {}, inputs: { ...P, perm, inv } }).outputs;
    const ordered = runInline(TSNE_LAYOUT, { params, inputs: { indptr: laid.rowStart, indices: laid.column, data: laid.weight, start, perm, inv } });
    let most = 0;
    for (let k = 0; k < 2 * n; k++) most = Math.max(most, Math.abs(ordered.outputs.positions[k] - own.outputs.positions[k]));
    let span = 0;
    for (let k = 0; k < 2 * n; k++) span = Math.max(span, Math.abs(own.outputs.positions[k]));
    assert.ok(most <= 1e-6 * span, `the layouts differ by ${most} in a span of ${span}`);
    assert.ok(Math.abs(ordered.summary.kl - own.summary.kl) <= 1e-9, `${ordered.summary.kl} against ${own.summary.kl}`);
  }
});

test('the grid\'s buffers decide no byte: room for more boxes gives the same bytes, and a grid past the room refuses the run with the boxes it needs', () => {
  const example = TSNE_LAYOUT.examples[0];
  const inputs = () => example.inputs(makeStream(1));
  const run = boxesMost => runInline(TSNE_LAYOUT, { params: { ...example.params, boxesMost }, inputs: inputs() });
  const tight = run(8);
  const roomy = run(30);
  assert.equal(tight.summary.boxesWidest, 8);
  assert.deepEqual(new Uint8Array(roomy.outputs.positions.buffer), new Uint8Array(tight.outputs.positions.buffer));
  assert.deepEqual(new Uint8Array(roomy.outputs.kl.buffer), new Uint8Array(tight.outputs.kl.buffer));
  assert.throws(() => run(6), error => error.name === 'KernelRefusal' && error.code === 'tsne-grid'
    && error.facts.boxes === 8 && error.facts.boxesMost === 6 && error.facts.iteration > 0);
});

test('the learning rate \'auto\' is the placed cells over the exaggeration, in each phase', () => {
  const rng = makeStream(4);
  const n = 120;
  const P = plantedP(rng, n);
  const start = plantedStart(rng, n, 1);
  start.fill(NaN, 0, 2);
  const placed = n - 1;
  const params = { iterations: 12, boxesLeast: 8 };
  const same = (a, b) => assert.deepEqual(new Uint8Array(a.outputs.positions.buffer), new Uint8Array(b.outputs.positions.buffer));
  // Every iteration at the early exaggeration, then every one at the later.
  same(layOut({ ...params, exaggerated: 12, earlyExaggeration: 4 }, P, start), layOut({ ...params, exaggerated: 12, earlyExaggeration: 4, learningRate: placed / 4 }, P, start));
  same(layOut({ ...params, exaggerated: 0, exaggeration: 2 }, P, start), layOut({ ...params, exaggerated: 0, exaggeration: 2, learningRate: placed / 2 }, P, start));
});

test('the divergence by iteration: every klEvery iterations on the layout as it stands, and on the last; the summary\'s the last', () => {
  const rng = makeStream(6);
  const P = plantedP(rng, 100);
  const start = plantedStart(rng, 100, 1);
  for (const [iterations, klEvery, at] of [[10, 4, [4, 8, 10]], [12, 4, [4, 8, 12]], [0, 50, [0]], [3, 50, [3]]]) {
    const { outputs, summary } = layOut({ iterations, exaggerated: Math.min(iterations, 2), klEvery, boxesLeast: 8 }, P, start);
    const kl = Array.from(outputs.kl);
    assert.deepEqual(kl.filter((_, k) => k % 2 === 0), at, `${iterations} iterations, every ${klEvery}`);
    assert.equal(kl[kl.length - 1], summary.kl);
    assert.ok(kl.every(Number.isFinite));
  }
  // Iteration 0's divergence is the start's, but for the interpolated Z.
  const atStart = layOut({ iterations: 0, exaggerated: 0, boxesLeast: 8 }, P, start);
  assert.ok(Math.abs(atStart.summary.kl - tsneKL(P, atStart.outputs.positions, 2)) <= 1e-3);
});

/**
 * What the t-SNE layout's bytes are (`numerics/programs/tsne-layout.js`):
 * its repulsion and Z against the exact sums over every pair, and their
 * error falling as the boxes narrow; a planted set's groups apart and its
 * divergence and kept share within openTSNE's spread over seeds; rows of
 * the start with no place; the locality order serving only memory; the
 * grid's buffers deciding no byte; the learning rate's rule; the divergence
 * by iteration.
 *
 * How faithful a layout is (`numerics/programs/kept-share.js`): each cell's
 * kept share, torn and crushed against their definitions written out with
 * sets, on graphs whose rows are unsorted, one way, shorter than `k`, hold
 * the cell itself and distances that are not numbers, on layouts with cells
 * of no place and lists of the exact nearest and of gaps; the summary their
 * sums; what it refuses. And t-SNE's kept share the exact one of its own
 * neighbours and its layout, past the size where its layout's nearest were
 * once searched approximately.
 *
 * Their examples' bytes on gangs and transports are `numerics-programs`'.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { runInline } from '../assets/js/numerics/engine/inline.js';
import { exampleGraph, exampleOrder } from '../assets/js/numerics/programs/graph-input.js';
import { GRAPH_ORDER } from '../assets/js/numerics/programs/graph-order.js';
import { KEPT_SHARE, TORN_REACH } from '../assets/js/numerics/programs/kept-share.js';
import { LAYOUT_NEIGHBORS } from '../assets/js/numerics/programs/layout-neighbors.js';
import { EXACT_BELOW_CELLS } from '../assets/js/numerics/programs/neighbor-search.js';
import { ORDERED_GRAPH } from '../assets/js/numerics/programs/ordered-graph.js';
import { TSNE_LAYOUT } from '../assets/js/numerics/programs/tsne-layout.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { computeInline } from './helpers/compute-inline.mjs';
import { elementOf, resolvedMethod } from './helpers/compute-run.mjs';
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
 * width, on a layout (`layout`, scaled by 1): with one pair held by an
 * affinity that moves neither (a layout with none is refused), momentum 0
 * and gains of 1.2 (the first iteration's), the step is `1.2 · rate ·
 * repulsion` less its mean (the layout is moved to mean 0); the divergence
 * at the start is the exact one but for log Z.
 */
function repulsionAt(boxWidth, layout, P) {
  const n = layout.length / 2;
  const rate = 1000;
  const unheld = { indptr: new Int32Array(n + 1).fill(2, 2).fill(1, 1, 2), indices: Int32Array.of(1, 0), data: new Float32Array(2).fill(1e-30) };
  let mean = 0;
  for (let i = 0; i < n; i++) mean += layout[2 * i] / n;
  let variance = 0;
  for (let i = 0; i < n; i++) variance += (layout[2 * i] - mean) ** 2 / n;
  const params = { iterations: 0, exaggerated: 0, momentum: 0, learningRate: rate, boxWidth, startStd: Math.sqrt(variance) };
  const before = layOut(params, unheld, layout).outputs.positions;
  const after = layOut({ ...params, iterations: 1 }, unheld, layout).outputs.positions;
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
    const laid = runInline(ORDERED_GRAPH, { params: {}, inputs: { ...P, selfWeight: new Float32Array(0), perm, inv } }).outputs;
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

/** Whether row `i` of a layout of `dim` values a row is finite throughout. */
const isPlaced = (positions, dim, i) => Array.from({ length: dim }, (_, t) => positions[i * dim + t]).every(Number.isFinite);

/**
 * Each cell's kept share, torn and crushed (NaN where it does not count), and their sums, written out from the
 * definitions (`kept-share.js`) with sets: `H` the `k` nearest steps of the cell's row to placed cells, `L` the cells
 * of the first `|H|` places of its list, `L3` of the first `3|H|`, `R2` the cells of its row and of their rows.
 */
function keptByDefinition({ indptr, indices, data, near, positions }, { k, dim, split }) {
  const n = indptr.length - 1;
  const listed = split ? TORN_REACH * k : k;
  const steps = i => {
    const out = [];
    for (let e = indptr[i]; e < indptr[i + 1]; e++) if (indices[e] !== i && !Number.isNaN(data[e])) out.push([data[e], indices[e]]);
    return out;
  };
  const cells = { share: new Float32Array(n), torn: new Float32Array(n), crushed: new Float32Array(n) };
  const sums = { cells: 0, kept: 0, listed: 0, held: 0, torn: 0, crushed: 0 };
  for (let i = 0; i < n; i++) {
    cells.share[i] = cells.torn[i] = cells.crushed[i] = NaN;
    if (!isPlaced(positions, dim, i)) continue;
    const H = steps(i).filter(([, j]) => isPlaced(positions, dim, j)).sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, k).map(([, j]) => j);
    const places = Array.from(near.subarray(i * listed, (i + 1) * listed));
    const L = places.slice(0, H.length).filter(j => j >= 0);
    if (L.length === 0) continue;
    const inH = new Set(H);
    const kept = L.filter(j => inH.has(j)).length;
    cells.share[i] = Math.fround(kept / L.length);
    Object.assign(sums, { cells: sums.cells + 1, kept: sums.kept + kept, listed: sums.listed + L.length });
    if (!split) continue;
    const L3 = new Set(places.slice(0, TORN_REACH * H.length));
    const R2 = new Set(steps(i).flatMap(([, m]) => [m, ...steps(m).map(([, j]) => j)]));
    const torn = H.filter(j => !L3.has(j)).length;
    const crushed = L.filter(j => !R2.has(j)).length;
    cells.torn[i] = Math.fround(torn / H.length);
    cells.crushed[i] = Math.fround(crushed / L.length);
    Object.assign(sums, { held: sums.held + H.length, torn: sums.torn + torn, crushed: sums.crushed + crushed });
  }
  return { cells, sums: split ? sums : { cells: sums.cells, kept: sums.kept, listed: sums.listed } };
}

/**
 * A graph of distances as a neighbors result may hold one: each cell's row its nearest few in a latent, in no order,
 * one way, a few rows short or empty, a cell listing itself, a few distances that are not numbers; and a layout of a
 * few cells of no place.
 */
function plantedKept(rng, { n, k, dim }) {
  const latent = Float32Array.from({ length: n * 3 }, (_, t) => (Math.floor(t / 3) % 5) * (t % 3 === 0 ? 4 : 0) + rng.unit());
  const indptr = new Int32Array(n + 1);
  const indices = [];
  const data = [];
  for (let i = 0; i < n; i++) {
    const length = i % 23 === 0 ? 0 : i % 7 === 0 ? 1 + rng.below(k) : k + 2 + rng.below(6);
    const order = Array.from({ length: n }, (_, j) => j).filter(j => j !== i);
    const distance = j => Math.fround(Math.hypot(...[0, 1, 2].map(t => latent[i * 3 + t] - latent[j * 3 + t])));
    const row = order.sort((a, b) => distance(a) - distance(b) || a - b).slice(0, length);
    if (i % 11 === 0 && row.length > 0) row[rng.below(row.length)] = i;
    for (const j of row.reverse()) {
      indices.push(j);
      data.push(i % 13 === 0 && rng.below(2) === 0 ? NaN : j === i ? 0 : distance(j));
    }
    indptr[i + 1] = indices.length;
  }
  const positions = Float32Array.from({ length: n * dim }, (_, t) => latent[Math.floor(t / dim) * 3 + (t % dim)] + rng.unit());
  for (const i of [3, 50, n - 2]) positions[i * dim + 1] = i % 2 === 0 ? NaN : Infinity;
  return { indptr, indices: Int32Array.from(indices), data: Float32Array.from(data), positions };
}

test('each cell\'s kept share, torn and crushed are their definitions, and the summary their sums: lists of the exact nearest and lists with gaps', () => {
  const rng = makeStream(12);
  for (const [n, k, dim] of [[420, 6, 2], [260, 4, 3]]) {
    const graph = plantedKept(rng, { n, k, dim });
    for (const split of [false, true]) {
      const listed = split ? TORN_REACH * k : k;
      const exact = runInline(LAYOUT_NEIGHBORS, { params: { k: listed, dim }, inputs: { positions: graph.positions } }).outputs.near;
      const gaps = Int32Array.from(exact, (j, at) => (at % 5 === 2 ? -1 : at % 9 === 4 ? rng.below(n) : j));
      for (const [lists, near] of [['the exact nearest', exact], ['lists with gaps', gaps]]) {
        const inputs = { ...graph, near };
        const { outputs, summary } = runInline(KEPT_SHARE, { params: { k, dim, split }, inputs, guard: true });
        const expected = keptByDefinition(inputs, { k, dim, split });
        const what = `${dim}D, k ${k}, ${split ? 'split' : 'the share alone'}, ${lists}`;
        assert.deepEqual(outputs.share, expected.cells.share, `${what}: the share`);
        assert.deepEqual(outputs.torn, split ? expected.cells.torn : new Float32Array(0), `${what}: torn`);
        assert.deepEqual(outputs.crushed, split ? expected.cells.crushed : new Float32Array(0), `${what}: crushed`);
        assert.deepEqual(summary, expected.sums, `${what}: the summary`);
        assert.ok(expected.sums.cells > n / 2 && (!split || (expected.sums.torn > 0 && expected.sums.crushed > 0)), `${what}: the case counts cells, torn and crushed`);
      }
    }
  }
});

test('the kept share refuses lists that are not k (3k with split) a cell, each by its rule', () => {
  const inputs = { indptr: Int32Array.of(0, 0, 0), indices: new Int32Array(0), data: new Float32Array(0), near: new Int32Array(6), positions: new Float32Array(4) };
  const run = params => () => runInline(KEPT_SHARE, { params: { k: 3, dim: 2, split: false, ...params }, inputs });
  // Lists of the length asked, which hold no neighbor of a cell: no cell is compared.
  assert.throws(run({}), { name: 'KernelRefusal', code: 'no-cell-compared' });
  for (const [params, code] of [
    [{ split: true }, 'kept-share-lists-length'],
    [{ k: 2 }, 'kept-share-lists-length'],
    [{ dim: 3 }, 'kept-share-layout-length'],
    [{ split: 1 }, 'kept-share-split'],
    [{ k: 0 }, 'kept-share-k'],
  ]) assert.throws(run(params), { code }, JSON.stringify(params));
  assert.throws(() => runInline(KEPT_SHARE, { params: { k: 1, dim: 2, split: true }, inputs }), { code: 'no-cell-compared' });
});

test(`t-SNE's kept share is the exact share of its own neighbours and its layout, past ${EXACT_BELOW_CELLS} cells too`, () => {
  const rng = makeStream(14);
  const cells = EXACT_BELOW_CELLS + 400;
  const width = 6;
  const latent = Float32Array.from({ length: cells * width }, (_, t) => (Math.floor(t / width) % 6) * (t % width === 0 ? 5 : 0) + rng.unit());
  const neighbors = resolvedMethod('neighbors', { n_neighbors: 16 }, { cells, width });
  const tsne = resolvedMethod('tsne', { perplexity: 5, early_exaggeration_iter: 6, n_iter: 6 }, { cells, width, entriesMost: null, distances: true }, {
    feeds: { graph: { method: 0, output: 'distances' } }, graph: neighbors.keys.distances,
  });
  const [ownNeighbors, made] = computeInline([{ ...neighbors, arrays: { rep: { values: latent } } }, { ...tsne, arrays: { rep: { values: latent } } }]);
  const { sparse } = elementOf(ownNeighbors, 'obsp', neighbors.keys.distances);
  const positions = elementOf(made, 'obsm', 'X_tsne').array.values;
  const K = 15;
  const { sums } = keptByDefinition({ ...sparse, near: nearestNeighbours(positions, cells, 2, K), positions }, { k: K, dim: 2, split: false });
  assert.equal(made.summary.kept_share, sums.kept / sums.listed);
});

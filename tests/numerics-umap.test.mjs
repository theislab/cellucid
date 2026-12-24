/**
 * UMAP's programs: the layout (`assets/js/numerics/programs/umap-layout.js`)
 * and its three starts (`latent-start.js`, `spectral-start.js` over
 * `graph-eigen.js`'s answer of each connected part, `paga-start.js`): what
 * their bytes are, where `tests/numerics-programs.test.mjs` holds that they
 * are the same bytes whoever computes them.
 *
 * - The curve parameters are umap-learn's `find_ab_params`.
 * - The principal-component start is the latent's first principal
 *   components, of its covariance about its mean (a latent far from its
 *   origin keeps its small variances), and every start is stretched as
 *   umap-learn stretches one. Its rank is the components above float32's
 *   rounding of the rows: a start of the components alone is refused past
 *   it; a start that places the other axes writes 0 there.
 * - An epoch is the forces of the paper: a graph of two vertices worked out
 *   here with `det-math.js`'s power, and the number of firings a schedule
 *   has. The learning rate starts at `alpha`: a firing moves its cell by
 *   its share, and a smaller one leaves the cells nearer their start.
 * - The layout keeps the latent's neighbours as well as umap-learn's own
 *   layout of the same graph from the same start: trustworthiness at 15
 *   within 0.005, for `min_dist` 0.5 and 0.1 and in three dimensions.
 * - The transform (umap-learn's `transform`) holds its fixed vertices as
 *   the start holds them, to the bit; starts each new vertex at its
 *   neighbours' weighted mean, or at a neighbour of weight 1; moves a new
 *   vertex by an edge's pull once and by pushes from fixed vertices alone,
 *   worked out here for two firings; so each new vertex's place is a
 *   function of its own entries and the fixed vertices; and its bytes are
 *   the same on gangs of 1 and 8 over both transports.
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
import { symmetricEigen, symmetricEigenValuesAt, symmetricEigenWorkLength } from '../assets/js/numerics/linalg/sym-eigen.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { GRAPH_EIGEN } from '../assets/js/numerics/programs/graph-eigen.js';
import { GRAPH_ORDER, patternOfEdges } from '../assets/js/numerics/programs/graph-order.js';
import { ORDERED_GRAPH } from '../assets/js/numerics/programs/ordered-graph.js';
import { LATENT_START } from '../assets/js/numerics/programs/latent-start.js';
import { NEIGHBOR_WEIGHTS } from '../assets/js/numerics/programs/neighbor-weights.js';
import { exampleGraph } from '../assets/js/numerics/programs/graph-input.js';
import { NEIGHBOR_EXACT } from '../assets/js/numerics/programs/neighbor-exact.js';
import { PAGA_START } from '../assets/js/numerics/programs/paga-start.js';
import { PAGA, exampleCounted } from '../assets/js/numerics/programs/paga.js';
import { SPECTRAL_START, spectralLeast } from '../assets/js/numerics/programs/spectral-start.js';
import { TRANSFORM_ALPHA, UMAP_LAYOUT, exampleTransform, umapCurve } from '../assets/js/numerics/programs/umap-layout.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { below, draw, key3, makeStream, unit } from '../assets/js/numerics/rng.js';
import { runOnGang, startNodeGang } from './helpers/node-gang.mjs';
import { twin } from './helpers/numerics-twin.mjs';
import { trustworthiness } from './helpers/layout-quality.mjs';
import { assertCostsRise, costOf, graphReference, unpacked } from './helpers/numerics-fixtures.mjs';
import { TRANSFORM_EPOCHS } from '../assets/js/numerics/facts/umap-layout.js';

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
const startOf = (latent, d, dim) => runInline(LATENT_START, { params: { d, dim, least: dim }, inputs: { latent } }).outputs.start;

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
  // A transform of a share of the new cells onto every fixed one.
  const fixed = 281099;
  assertCostsRise(shares.map(n => costOf(UMAP_LAYOUT, { mode: 'transform', fixed, dim: 2, epochs: 100, a, b, alpha: TRANSFORM_ALPHA, gamma: 1, negatives: 5, seed: 0 }, {
    start: fixed * 2, indptr: fixed + n + 1, indices: n * 15, data: n * 15,
  })), 'umap-layout, a transform');
  assertCostsRise(shares.map(n => costOf(LATENT_START, { d: 24, dim: 3, least: 3 }, { latent: n * 24 })), 'latent-start');
  assertCostsRise(shares.map(n => costOf(SPECTRAL_START, { dim: 2, components: 2 }, { vectors: n * 3, label: n, segStart: n + 1, start: n * 2, rank: 1 })), 'spectral-start');
  assertCostsRise(shares.map(n => costOf(GRAPH_EIGEN, {
    normalise: 'symmetric', answer: 'segments', k: 3, block: 8, degree: 20, rounds: 10, smallSegment: 160, seed: 0,
  }, { rowStart: n + 1, column: n * 28, weight: n * 28, rowSelf: n, perm: n, inv: n, label: n, segStart: n + 1 })), 'graph-eigen, a spectral start\'s');
  assertCostsRise(shares.map(n => costOf(PAGA_START, { dim: 3, groups: 69, iterations: 500, threshold: 0.01, seed: 0 }, {
    codes: n, edgeA: 400, edgeB: 400, edgeW: 400, pos: 0,
  })), 'paga-start');
});

test('the principal-component start leaves a row that is not finite out of the components and gives it none; a latent of fewer columns than its dimensions is refused', () => {
  const latent = LATENT.slice();
  latent[5 * D + 3] = NaN;
  latent[17 * D] = -Infinity;
  const { outputs, summary } = runInline(LATENT_START, { params: { d: D, dim: 3, least: 3 }, inputs: { latent } });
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
  assert.equal(runInline(LATENT_START, { params: { d: 3, dim: 2, least: 2 }, inputs: { latent: new Float32Array(0) } }).summary.placed, 0);
});

/** The span of a start of `dim` columns along `axis`. */
function spanOf(values, dim, axis) {
  let least = Infinity;
  let most = -Infinity;
  for (let at = axis; at < values.length; at += dim) {
    least = Math.min(least, values[at]);
    most = Math.max(most, values[at]);
  }
  return most - least;
}

/**
 * The variances along a latent's principal axes, falling, worked out here
 * in float64: its covariance about the mean taken first, each product of
 * two values less their means, solved by `sym-eigen.js`.
 */
function eigenvaluesOf(latent, d) {
  const n = latent.length / d;
  const mean = new Float64Array(d);
  for (let i = 0; i < n; i++) for (let t = 0; t < d; t++) mean[t] += latent[i * d + t] / n;
  const work = new Float64Array(symmetricEigenWorkLength(d));
  for (let i = 0; i < n; i++) {
    for (let t = 0; t < d; t++) for (let o = 0; o < d; o++) work[t * d + o] += ((latent[i * d + t] - mean[t]) * (latent[i * d + o] - mean[o])) / (n - 1);
  }
  symmetricEigen(work, d, work);
  return Array.from(work.subarray(symmetricEigenValuesAt(d), symmetricEigenValuesAt(d) + d));
}

test('the principal-component start\'s rank is the directions the cells spread along: a latent stored as (x, y, 0), far from its origin or not, has rank 2, a start of its components alone in 3 dimensions is refused with it, and a start that places the third axis otherwise has 0 there', () => {
  const rng = makeStream(21);
  const gauss = () => {
    const u = Math.max(rng.unit(), 2 ** -53);
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng.unit());
  };
  const n = 600;
  for (const offset of [0, 1000, 1e6]) {
    // Spatial coordinates stored as (x, y, 0), and a fourth column of 0: four columns, two directions.
    const planted = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) planted.set([offset + 300 * gauss(), 0, offset + 200 * gauss(), 0], i * 4);
    const what = `(x, 0, y, 0) at ${offset}`;
    const placed = runInline(LATENT_START, { params: { d: 4, dim: 3, least: 0 }, inputs: { latent: planted } });
    assert.deepEqual([placed.summary.rank, placed.outputs.rank[0]], [2, 2], `${what}: its rank`);
    for (let i = 0; i < n; i++) assert.equal(placed.outputs.start[i * 3 + 2], 0, `${what}: the third axis, past the rank, at the centre`);
    assert.ok(spanOf(placed.outputs.start, 3, 1) > 0.5 * spanOf(placed.outputs.start, 3, 0), `${what}: the second axis is the y the cells spread along`);
    assert.throws(
      () => runInline(LATENT_START, { params: { d: 4, dim: 3, least: 3 }, inputs: { latent: planted } }),
      error => error instanceof KernelRefusal && error.code === 'latent-rank' && error.facts.columns === 4 && error.facts.rank === 2 && error.facts.dimensions === 3,
      `${what}: a PCA start in 3 dimensions`,
    );
    assert.equal(runInline(LATENT_START, { params: { d: 4, dim: 2, least: 2 }, inputs: { latent: planted } }).summary.rank, 2, `${what}: in 2 dimensions it is started`);
    // A third direction a thousandth of the others, far from the origin: a component, of the variance the covariance
    // about the mean gives it. Sums of the rows' own products lose it to cancellation there (the decision record). At
    // a million, float32 holds a value to 0.0625, under that spread: the case is of the two nearer offsets.
    if (offset === 1e6) continue;
    const thin = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) thin.set([offset + gauss(), offset + gauss(), offset + 1e-3 * gauss()], i * 3);
    const run = runInline(LATENT_START, { params: { d: 3, dim: 3, least: 3 }, inputs: { latent: thin } });
    assert.equal(run.summary.rank, 3, `(x, y, z/1000) at ${offset}: its rank`);
    const variances = eigenvaluesOf(thin, 3);
    for (let axis = 0; axis < 3; axis++) {
      let variance = 0;
      for (let i = 0; i < n; i++) variance += run.outputs.start[i * 3 + axis] ** 2 / (n - 1);
      assert.ok(Math.abs(variance - variances[axis]) <= 1e-5 * variances[axis], `(x, y, z/1000) at ${offset}: axis ${axis}'s variance ${variance} is not ${variances[axis]}`);
    }
  }
  // Every cell at one place spreads along no direction: a start of its components alone is refused, one that places
  // the axes otherwise is at the centre; a cell alone, or none, can spread along none and is started.
  const one = new Float32Array(12 * 3).fill(2.5);
  assert.throws(() => runInline(LATENT_START, { params: { d: 3, dim: 2, least: 2 }, inputs: { latent: one } }), error => error.code === 'latent-rank' && error.facts.rank === 0);
  assert.deepEqual([...runInline(LATENT_START, { params: { d: 3, dim: 2, least: 0 }, inputs: { latent: one } }).outputs.start], new Array(24).fill(0));
  assert.equal(runInline(LATENT_START, { params: { d: 3, dim: 2, least: 2 }, inputs: { latent: Float32Array.of(1, 2, 3) } }).summary.rank, 0);
  // Three cells spread along at most two directions: in three dimensions they are started, whatever the start.
  assert.equal(runInline(LATENT_START, { params: { d: 3, dim: 3, least: 3 }, inputs: { latent: Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0) } }).summary.rank, 2);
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
  const laid = runInline(ORDERED_GRAPH, { params: {}, inputs: { ...graph, selfWeight, perm: order.perm, inv: order.inv } }).outputs;
  const run = runInline(GRAPH_EIGEN, { params, inputs: { ...laid, perm: order.perm, inv: order.inv, label: order.label, segStart } });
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
  assert.throws(() => partsOf(one, new Float32Array(0), { ...params, answer: 'all' }), { code: 'graph-eigen-answer' });
});

test('a spectral start maps each part\'s eigenvectors onto the box its principal-component starts span, about the latent\'s centre as deep as its widest box along an axis the latent lacks (by its columns or by its rank), and leaves every other cell at that start', () => {
  const rng = makeStream(12);
  // Each latent of `components` columns taken, of a rank under them, as many, or more (a latent wider than the start).
  const cases = [2, 3].flatMap(dim => Array.from({ length: dim }, (_, at) => at + 1).flatMap(components => (
    Array.from({ length: components + 1 }, (_, at) => ({ dim, components, rank: at + 1 })))));
  for (const { dim, components, rank } of cases) {
    // The axes of the start: past them, `latent-start.js` writes the latent's centre, 0.
    const axes = Math.min(rank, components);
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
    const start = Float32Array.from({ length: n * components }, (_, at) => (at % components < axes ? rng.unit() * 20 - 5 : 0));
    // The second part's last axis holds one value; a cell of it has no finite start.
    for (let v = 0; v < n; v++) if (label[v] === 1) vectors[v * (dim + 1) + dim] = 0.25;
    const unstarted = label.indexOf(1);
    start[unstarted * components] = NaN;
    const inputs = { vectors, label, segStart, start, rank: Int32Array.of(rank) };
    const { outputs, summary } = runInline(SPECTRAL_START, { params: { dim, components }, inputs });
    const { placed } = outputs;
    const what = `${dim} dimensions from ${components} components of a latent of rank ${rank}`;
    assert.deepEqual(summary, { segments: 4, parts: 3, spectral: 90 + 30 + least, kept: least - 1 + 1 });
    const startAt = (v, axis) => (axis < components ? start[v * components + axis] : 0);
    for (let part = 0; part < 4; part++) {
      const members = [];
      for (let v = 0; v < n; v++) if (label[v] === part) members.push(v);
      const finite = members.filter(v => [...start.subarray(v * components, (v + 1) * components)].every(Number.isFinite));
      const boxOf = axis => [Math.min(...finite.map(v => start[v * components + axis])), Math.max(...finite.map(v => start[v * components + axis]))];
      const widest = Math.max(...Array.from({ length: axes }, (_, axis) => boxOf(axis)[1] - boxOf(axis)[0]));
      for (let axis = 0; axis < dim; axis++) {
        if (part === 3) {
          for (const v of members) assert.equal(placed[v * dim + axis], startAt(v, axis), `${what}: a part too small keeps its start, at the centre along an axis the latent lacks`);
          continue;
        }
        const [least2, most] = axis < axes ? boxOf(axis) : [-widest / 2, widest / 2];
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
    const none = runInline(SPECTRAL_START, { params: { dim, components }, inputs: { ...inputs, start: blind } }).outputs.placed;
    for (let v = 0; v < n; v++) {
      if (label[v] === 2 || v === alone) for (let axis = 0; axis < dim; axis++) assert.ok(Number.isNaN(none[v * dim + axis]), `${what}: no place`);
    }
  }
  assert.throws(() => runInline(SPECTRAL_START, { params: { dim: 2, components: 3 }, inputs: { vectors: new Float32Array(0), label: new Int32Array(0), segStart: Int32Array.of(0), start: new Float32Array(0), rank: Int32Array.of(2) } }), { code: 'spectral-start-components' });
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
  assert.throws(() => runInline(PAGA_START, { params: { ...params, dim: 3 }, inputs: { codes, edgeA, edgeB, edgeW, pos } }), { code: 'paga-start-pos-length' });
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

/** A transform's run of `epochs` epochs over `inputs` (`exampleTransform`'s), its parameters `params`'s. */
const transformOf = (inputs, fixed, params) => runInline(UMAP_LAYOUT, {
  params: { mode: 'transform', fixed, dim: 2, a: 0.6, b: 1.3, alpha: TRANSFORM_ALPHA, gamma: 1, negatives: 5, seed: 0, ...params }, inputs, guard: true,
});

/** Whether row `i` of `values` (`dim` a row) is finite throughout. */
const finiteRow = (values, i, dim) => [...values.subarray(i * dim, (i + 1) * dim)].every(Number.isFinite);

test('a transform holds its fixed vertices as the start holds them, and starts each new one at its neighbours\' weighted mean, or at a neighbour of weight 1', () => {
  for (const dim of [2, 3]) {
    const fixed = 260;
    const inputs = exampleTransform(makeStream(3 + dim), { fixed, moved: 180, dim, k: 8, exact: 3, alone: 2 });
    // Fixed vertices with no place: every neighbour of the fourth new vertex, and two more.
    for (let e = inputs.indptr[fixed + 3]; e < inputs.indptr[fixed + 4]; e++) inputs.start[inputs.indices[e] * dim] = NaN;
    inputs.start[7 * dim + dim - 1] = -Infinity;
    inputs.start[200 * dim] = Infinity;
    const { indptr, indices, data, start } = inputs;
    const n = indptr.length - 1;
    const expected = new Float32Array(n * dim).fill(NaN);
    let fixedUnplaced = 0;
    for (let i = 0; i < fixed; i++) {
      if (finiteRow(start, i, dim)) expected.set(start.subarray(i * dim, (i + 1) * dim), i * dim);
      else fixedUnplaced++;
    }
    let unplaced = 0;
    for (let i = fixed; i < n; i++) {
      const usable = [];
      for (let e = indptr[i]; e < indptr[i + 1]; e++) if (data[e] > 0 && finiteRow(start, indices[e], dim)) usable.push(e);
      const one = usable.find(e => data[e] === 1);
      if (one !== undefined) {
        expected.set(start.subarray(indices[one] * dim, (indices[one] + 1) * dim), i * dim);
        continue;
      }
      const total = usable.reduce((sum, e) => sum + data[e], 0);
      if (total === 0) {
        unplaced++;
        continue;
      }
      for (let axis = 0; axis < dim; axis++) expected[i * dim + axis] = usable.reduce((sum, e) => sum + data[e] * start[indices[e] * dim + axis], 0) / total;
    }
    assert.equal(unplaced, 3, `${dim}D: the two new vertices joined to none and the one whose every neighbour has no place`);
    const first = data[indptr[fixed]];
    assert.equal(first, 1, `${dim}D: a new vertex at a fixed one is joined to it with a weight of 1`);

    const begun = transformOf(inputs, fixed, { dim, epochs: 1 });
    assert.deepEqual(Buffer.from(begun.outputs.positions.buffer), Buffer.from(expected.buffer), `${dim}D: the start`);
    assert.deepEqual(begun.summary, { vertices: n - fixed, placed: n - fixed - unplaced, nonFinite: unplaced, fixed, fixedNonFinite: fixedUnplaced, epochs: 1, firings: 0, weightMost: 1 });
    // After the epochs, written into either snapshot: the fixed vertices hold their bytes, the new ones with a place have
    // moved and have one still, and those with none have none.
    for (const epochs of [12, 13]) {
      const { outputs, summary } = transformOf(inputs, fixed, { dim, epochs });
      const positions = outputs.positions;
      assert.deepEqual(Buffer.from(positions.buffer, 0, fixed * dim * 4), Buffer.from(expected.buffer, 0, fixed * dim * 4), `${dim}D, ${epochs} epochs: the fixed vertices`);
      let moved = 0;
      for (let i = fixed; i < n; i++) {
        assert.equal(finiteRow(positions, i, dim), finiteRow(expected, i, dim), `${dim}D, ${epochs} epochs: vertex ${i}`);
        if (positions.subarray(i * dim, (i + 1) * dim).some((value, axis) => value !== expected[i * dim + axis])) moved++;
      }
      assert.ok(moved > (n - fixed) / 2, `${dim}D, ${epochs} epochs: ${moved} new vertices moved`);
      assert.ok(summary.firings > 0);
    }
  }
});

test('a transform\'s firing pulls its vertex once toward the fixed end, and pushes it from fixed vertices alone, at the rate the epochs start at', () => {
  const a = 0.6;
  const b = 1.3;
  const negatives = 4;
  // Three fixed vertices; the new vertex 3 is joined to the first two with one weight, so it starts halfway between.
  const fixedAt = [0, 0, 4, 0, 1, 3];
  const inputs = { start: Float32Array.from(fixedAt), indptr: Int32Array.of(0, 0, 0, 0, 2), indices: Int32Array.of(0, 1), data: Float32Array.of(0.5, 0.5) };
  const clip = value => Math.max(-4, Math.min(4, value));
  for (const seed of [0, 9]) {
    const { outputs, summary } = transformOf(inputs, 3, { epochs: 2, a, b, negatives, seed });
    // The first of two epochs, at half the rate it starts at. Each firing from the place the one before left.
    const rate = TRANSFORM_ALPHA * (1 - 1 / 2);
    let [x, y] = [2, 0];
    let drawn = 0;
    for (const end of [0, 1]) {
      const toward = (ox, oy) => {
        const [dx, dy] = [x - ox, y - oy];
        return { dx, dy, d2: dx * dx + dy * dy };
      };
      const pull = toward(fixedAt[2 * end], fixedAt[2 * end + 1]);
      const pullPower = tablePow(pull.d2, b);
      const pullForce = (-2 * a * b * pullPower) / (pull.d2 * (a * pullPower + 1));
      let sx = clip(pullForce * pull.dx) * rate;
      let sy = clip(pullForce * pull.dy) * rate;
      for (let i = 0; i < negatives; i++) {
        const other = below(draw(key3(seed, 3, 1), drawn++), 3);
        const push = toward(fixedAt[2 * other], fixedAt[2 * other + 1]);
        const power = tablePow(push.d2, b);
        const force = (2 * b) / ((0.001 + push.d2) * (a * power + 1));
        sx += clip(force * push.dx) * rate;
        sy += clip(force * push.dy) * rate;
      }
      x += sx;
      y += sy;
    }
    assert.deepEqual([...outputs.positions], [...fixedAt, Math.fround(x), Math.fround(y)], `seed ${seed}`);
    assert.equal(summary.firings, 2, 'each of the two entries fires: their weight is the largest');
  }
});

test('a new vertex\'s place is a function of its own entries and the fixed vertices: the others\' entries do not move it, and an entry to a new vertex counts for nothing', () => {
  const fixed = 300;
  const inputs = exampleTransform(makeStream(8), { fixed, moved: 400, dim: 2, k: 10 });
  const n = inputs.indptr.length - 1;
  // Every other new vertex joined to other fixed vertices, with the same weights (so the same largest weight).
  const other = { ...inputs, indices: inputs.indices.slice() };
  for (let i = fixed + 1; i < n; i += 2) for (let e = inputs.indptr[i]; e < inputs.indptr[i + 1]; e++) other.indices[e] = (inputs.indices[e] + 37) % fixed;
  const { a, b } = umapCurve(1, 0.5);
  const params = { epochs: 30, a, b };
  const one = transformOf(inputs, fixed, params).outputs.positions;
  const two = transformOf(other, fixed, params).outputs.positions;
  for (let i = fixed; i < n; i++) {
    const same = one[2 * i] === two[2 * i] && one[2 * i + 1] === two[2 * i + 1];
    assert.equal(same, (i - fixed) % 2 === 0, `new vertex ${i}`);
  }
  // The nearest entry of every third new vertex turned to another new vertex places every vertex as that entry of
  // weight 0 does: it starts, pulls and weighs nothing.
  const toNew = { ...inputs, indices: inputs.indices.slice() };
  const zeroed = { ...inputs, data: inputs.data.slice() };
  for (let i = fixed; i < n; i += 3) {
    toNew.indices[inputs.indptr[i]] = fixed + ((i - fixed + 1) % (n - fixed));
    zeroed.data[inputs.indptr[i]] = 0;
  }
  assert.deepEqual(transformOf(toNew, fixed, params).outputs.positions, transformOf(zeroed, fixed, params).outputs.positions);
});

test('a transform\'s bytes are the same in one thread and on gangs of 1 and 8 over both transports, in two and three dimensions', async () => {
  const gang = startNodeGang(8);
  try {
    for (const dim of [2, 3]) {
      // Units of 64 new vertices: more units than workers.
      const fixed = 2000;
      const inputs = exampleTransform(makeStream(11), { fixed, moved: 4000, dim, k: 15, exact: 4, alone: 3, spare: 5 });
      const { a, b } = umapCurve(1, 0.5);
      const params = { mode: 'transform', fixed, dim, epochs: 6, a, b, alpha: TRANSFORM_ALPHA, gamma: 1, negatives: 5, seed: 2 };
      const one = runInline(UMAP_LAYOUT, { params, inputs, guard: true });
      assert.ok(one.summary.firings > 0);
      for (const transport of ['shared', 'handed']) {
        for (const members of [1, 8]) {
          const made = await runOnGang(gang, UMAP_LAYOUT, { params, inputs, members, transport });
          assert.deepEqual(Buffer.from(made.outputs.positions.buffer, made.outputs.positions.byteOffset, made.outputs.positions.byteLength), Buffer.from(one.outputs.positions.buffer), `${dim}D, ${members} workers, ${transport}`);
          assert.deepEqual(made.summary, one.summary);
        }
      }
    }
  } finally {
    await gang.close();
  }
});

test('a transform names its fixed vertices, from one to the graph\'s, and its start holds them alone; a layout holds none', () => {
  const inputs = exampleTransform(makeStream(2), { fixed: 20, moved: 10, dim: 2, k: 4 });
  const run = (params, given = inputs) => runInline(UMAP_LAYOUT, {
    params: { dim: 2, epochs: 3, a: 0.6, b: 1.3, alpha: TRANSFORM_ALPHA, gamma: 1, negatives: 5, seed: 0, ...params }, inputs: given,
  });
  assert.equal(run({ mode: 'transform', fixed: 20 }).summary.placed, 10);
  for (const fixed of [0, 31, 2.5, undefined]) assert.throws(() => run({ mode: 'transform', fixed }), { code: 'umap-layout-transform-fixed' }, String(fixed));
  assert.throws(() => run({ mode: 'transform', fixed: 15 }), { code: 'umap-layout-start-length' });
  assert.throws(() => run({ mode: 'layout', fixed: 20 }), { code: 'umap-layout-layout-fixed' });
  assert.throws(() => run({ mode: 'stretch' }), { code: 'umap-layout-mode' });
  assert.throws(() => run({}), { code: 'umap-layout-start-length' });
  // Every vertex fixed: nothing moves.
  const still = exampleTransform(makeStream(2), { fixed: 20, moved: 0, dim: 2, k: 4 });
  assert.deepEqual(run({ mode: 'transform', fixed: 20 }, still).outputs.positions, still.start);
});

/**
 * The reference latent's cells split in two: the even ones fixed where
 * umap-learn's layout of every cell put them, the odd ones new, each joined
 * to its 15 nearest fixed cells in the latent with the weights umap-learn's
 * transform gives them (its `smooth_knn_dist` with a local connectivity of
 * 0, a float64 rendering here: σ by bisection to log2 15 over the second to
 * the last neighbour, floored at 1e-3 of the mean distance).
 */
function transformOfReference() {
  const k = REFERENCE.nNeighbors;
  const fixedCells = [];
  const newCells = [];
  for (let cell = 0; cell < CELLS; cell++) (cell % 2 ? newCells : fixedCells).push(cell);
  const distance = (i, j) => {
    let sum = 0;
    for (let t = 0; t < D; t++) sum += (LATENT[i * D + t] - LATENT[j * D + t]) ** 2;
    return Math.sqrt(sum);
  };
  const lists = newCells.map(cell => fixedCells.map((other, f) => [distance(cell, other), f]).sort((x, y) => x[0] - y[0] || x[1] - y[1]).slice(0, k));
  const meanDistance = lists.flat().reduce((sum, [d]) => sum + d, 0) / (newCells.length * k);
  const n = CELLS;
  const indptr = new Int32Array(n + 1);
  const indices = new Int32Array(newCells.length * k);
  const data = new Float32Array(newCells.length * k);
  lists.forEach((list, q) => {
    let [low, high, sigma] = [0, Infinity, 1];
    for (let step = 0; step < 64; step++) {
      const sum = list.slice(1).reduce((total, [d]) => total + Math.exp(-d / sigma), 0);
      if (Math.abs(sum - Math.log2(k)) < 1e-5) break;
      if (sum > Math.log2(k)) [high, sigma] = [sigma, (low + sigma) / 2];
      else [low, sigma] = [sigma, high === Infinity ? sigma * 2 : (sigma + high) / 2];
    }
    sigma = Math.max(sigma, 1e-3 * meanDistance);
    list.forEach(([d, f], j) => {
      indices[q * k + j] = f;
      data[q * k + j] = Math.exp(-d / sigma);
    });
    indptr[fixedCells.length + q + 1] = (q + 1) * k;
  });
  const layout = unpacked(REFERENCE.umapLearn.layout);
  const start = Float32Array.from(fixedCells.flatMap(cell => [layout[2 * cell], layout[2 * cell + 1]]));
  const truth = Float32Array.from(newCells.flatMap(cell => [layout[2 * cell], layout[2 * cell + 1]]));
  return { inputs: { start, indptr, indices, data }, fixed: fixedCells.length, lists, truth };
}

/** The share of each new cell's nearest fixed cells in the latent (`lists`) that are among its nearest on `placed`. */
function keptShare({ inputs, lists }, placed) {
  const { start } = inputs;
  let kept = 0;
  lists.forEach((list, q) => {
    const near = new Set(Array.from({ length: start.length / 2 }, (_, f) => [Math.hypot(placed[2 * q] - start[2 * f], placed[2 * q + 1] - start[2 * f + 1]), f])
      .sort((x, y) => x[0] - y[0] || x[1] - y[1]).slice(0, list.length).map(([, f]) => f));
    kept += list.filter(([, f]) => near.has(f)).length / list.length;
  });
  return kept / lists.length;
}

test('the transform keeps new cells\' neighbours as well as umap-learn\'s layout of every cell does, and its epochs improve on its start', () => {
  const run = transformOfReference();
  const { a, b } = umapCurve(1, 0.5);
  const placedAfter = epochs => runInline(UMAP_LAYOUT, {
    params: { mode: 'transform', fixed: run.fixed, dim: 2, epochs, a, b, alpha: TRANSFORM_ALPHA, gamma: 1, negatives: 5, seed: 0 }, inputs: run.inputs,
  }).outputs.positions.subarray(run.fixed * 2);
  const truth = keptShare(run, run.truth);
  const begun = keptShare(run, placedAfter(1));
  // umap-learn's 30 epochs above 10,000 new cells, and the transform's own count.
  const kept = [30, TRANSFORM_EPOCHS].map(epochs => keptShare(run, placedAfter(epochs)));
  assert.ok(kept[0] > begun && kept[1] > kept[0], `the start keeps ${begun.toFixed(4)}, 30 epochs ${kept[0].toFixed(4)}, ${TRANSFORM_EPOCHS} epochs ${kept[1].toFixed(4)}`);
  assert.ok(kept[1] >= truth - TRUST_MARGIN, `${TRANSFORM_EPOCHS} epochs keep ${kept[1].toFixed(4)} of the neighbours, umap-learn's layout of every cell ${truth.toFixed(4)}`);
});

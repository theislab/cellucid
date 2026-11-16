/**
 * The UMAP layout (`assets/js/numerics/programs/umap-layout.js`): what its
 * bytes are, where `tests/numerics-programs.test.mjs` holds that they are
 * the same bytes whoever computes them.
 *
 * - The curve parameters are umap-learn's `find_ab_params`.
 * - The start is the latent's first principal components, stretched as
 *   umap-learn stretches a start.
 * - An epoch is the forces of the paper: a graph of two vertices worked out
 *   here with `det-math.js`'s power, and the number of firings a schedule
 *   has. The learning rate starts at `alpha`: a firing moves its cell by
 *   its share, and a smaller one leaves the cells nearer their start.
 * - The layout keeps the latent's neighbours as well as umap-learn's own
 *   layout of the same graph from the same start: trustworthiness at 15
 *   within 0.005, for `min_dist` 0.5 and 0.1 and in three dimensions.
 *
 * References: `fixtures/numerics/graph-reference.json`
 * (`scripts/generate-numerics-fixtures.py`).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { tablePow } from '../assets/js/numerics/det-math.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { FUZZY_GRAPH } from '../assets/js/numerics/programs/fuzzy-graph.js';
import { exampleGraph } from '../assets/js/numerics/programs/graph-input.js';
import { NEIGHBOR_EXACT } from '../assets/js/numerics/programs/neighbor-exact.js';
import { UMAP_LAYOUT, umapCurve } from '../assets/js/numerics/programs/umap-layout.js';
import { below, draw, key3, makeStream } from '../assets/js/numerics/rng.js';
import { twin } from '../assets/js/numerics/wasm/neighbors-twin.js';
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
    const { indptr, indices, data } = runInline(FUZZY_GRAPH, { params: { nNeighbors: REFERENCE.nNeighbors }, inputs: lists }).outputs;
    graphOfLatent = { indptr, indices, data };
  }
  return graphOfLatent;
}

const layoutOf = (params, inputs) => runInline(UMAP_LAYOUT, { params: { d: D, alpha: 1, gamma: 1, negatives: 5, seed: 0, ...params }, inputs });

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

test('the start is the first principal components, each stretched to [0, 10]', () => {
  const { a, b } = umapCurve(1, 0.5);
  const { outputs, summary } = layoutOf({ dim: 2, epochs: 1, a, b }, { latent: LATENT, ...ownGraph() });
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
  // Two cells apart in the first of two latent dimensions only: the start is (0, 0) and (10, 0).
  const inputs = { latent: Float32Array.of(1, 4, 3, 4), indptr: Int32Array.of(0, 1, 2), indices: Int32Array.of(1, 0), data: Float32Array.of(0.5, 0.5) };
  const start = [0, 0, 10, 0];
  const clip = value => Math.max(-4, Math.min(4, value));
  // The learning rate starts at `alpha` and falls to 0 over the epochs: at the first of two epochs it is half of it.
  for (const alpha of [1, 0.25]) {
    const { outputs, summary } = runInline(UMAP_LAYOUT, { params: { d: 2, dim: 2, epochs: 2, a, b, alpha, gamma: 1, negatives, seed }, inputs });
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
  const inputs = { latent: LATENT, ...ownGraph() };
  const at = (alpha, epochs) => layoutOf({ dim: 2, epochs, a, b, alpha }, inputs).outputs.positions;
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
  const latent = Float32Array.from({ length: 150 * 3 }, () => rng.unit() * 4);
  const epochs = 23;
  const { a, b } = umapCurve(1, 0.5);
  const { summary } = runInline(UMAP_LAYOUT, { params: { d: 3, dim: 2, epochs, a, b, alpha: 1, gamma: 1, negatives: 2, seed: 0 }, inputs: { latent, ...graph } });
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
  const still = runInline(UMAP_LAYOUT, { params: { d: 3, dim: 2, epochs: 50, a, b, alpha: 1, gamma: 0, negatives: 2, seed: 0 }, inputs: { latent: latent.subarray(0, 12), ...faint } });
  const startOf = runInline(UMAP_LAYOUT, { params: { d: 3, dim: 2, epochs: 1, a, b, alpha: 1, gamma: 0, negatives: 2, seed: 0 }, inputs: { latent: latent.subarray(0, 12), ...faint } });
  assert.deepEqual([...still.outputs.positions.subarray(4)], [...startOf.outputs.positions.subarray(4)], 'vertices 2 and 3 stay at their start');
  assert.notDeepEqual([...still.outputs.positions.subarray(0, 4)], [...startOf.outputs.positions.subarray(0, 4)]);
});

test('the reference layout\'s trustworthiness is scikit-learn\'s', () => {
  const layout = unpacked(REFERENCE.umapLearn.layout);
  const own = trustworthiness(LATENT, D, layout, 2, 15);
  assert.ok(Math.abs(own - REFERENCE.umapLearn.layoutTrustworthiness) < 1e-6, `${own} is not ${REFERENCE.umapLearn.layoutTrustworthiness}`);
});

for (const run of REFERENCE.umapLearn.runs) {
  test(`${run.dim} dimensions, min_dist ${run.minDist}: the layout keeps neighbours as well as umap-learn's`, () => {
    const { a, b } = umapCurve(1, run.minDist);
    const { outputs, summary } = layoutOf({ dim: run.dim, epochs: 300, a, b }, { latent: LATENT, ...ownGraph() });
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

test('a share of the cells never costs more than a larger share', () => {
  const cells = 561947;
  const { a, b } = umapCurve(1, 0.5);
  assertCostsRise([0.1, 0.25, 0.5, 1].map(share => {
    const n = Math.round(cells * share);
    return costOf(UMAP_LAYOUT, { d: 24, dim: 2, epochs: 300, a, b, alpha: 1, gamma: 1, negatives: 5, seed: 0 }, { latent: n * 24, indptr: n + 1, indices: n * 28, data: n * 28 });
  }), 'umap-layout');
});

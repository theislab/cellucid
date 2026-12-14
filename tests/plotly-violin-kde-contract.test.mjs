/**
 * The violin kernel density estimate (`makeKDE`) as Cellucid's Plotly ships
 * it (`scripts/plotly-patches/violin-kde.mjs`, which the build applies to the
 * pristine upstream bundle). The patch reads the density at the grid points
 * from a table the trace carries (`_precomputedKDE`, summed on the analysis
 * workers by assets/js/app/analysis/plots/plotly-violin-density.js with the
 * same arithmetic), only when its bandwidth and sample size are Plotly's own
 * and only for the grid points in order; the last test holds it. Otherwise
 * it sums the kernel. Upstream evaluates the Gaussian kernel once per sample
 * value for every density point: hundreds of millions of `Math.exp` calls for
 * a one-million-cell violin (developer doc 37 has the time). When runs of equal
 * values make up at least half the sample, the patch evaluates it once per
 * run and skips values 39 or more bandwidths away, whose kernel
 * `exp(-0.5 x^2) / sqrt(2 pi)` is exactly 0, while still adding every term
 * in the original order; other samples keep the upstream loop.
 *
 * The contract is bit-identity with upstream's `makeKDE`, the text the build
 * replaces: every density value, compared with `Object.is`, over the inputs
 * Plotly hands it (sorted samples, which is what violin `calc` and hover
 * pass) and over inputs it never does (unsorted, signed zeros, NaN, zero or
 * infinite bandwidth), where the patch must fall back to the plain ordered
 * sum.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { KERNEL, PATCHED_MAKE_KDE, UPSTREAM_MAKE_KDE } from '../scripts/plotly-patches/violin-kde.mjs';

/** A `makeKDE` text compiled in its module's scope: the kernel it closes over, and the helpers object `e`. */
function compile(source) {
  return new Function(`var ${KERNEL};var e={};${source};return e.makeKDE;`)();
}

const upstream = compile(UPSTREAM_MAKE_KDE);
const vendored = compile(PATCHED_MAKE_KDE);

function lcg(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** Upstream violin `calc` grid, widened far past the tails. */
function evaluationPoints(values, bandwidth, reach = 60) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const value of values) {
    if (value < lo) lo = value;
    if (value > hi) hi = value;
  }
  if (!Number.isFinite(lo)) return [0, 1, -1];
  lo -= reach * bandwidth;
  hi += reach * bandwidth;
  const count = Math.ceil((hi - lo) / (bandwidth / 3));
  const step = (hi - lo) / count;
  const points = [];
  for (let k = 0, at = lo; at < hi + step / 2; k++, at += step) points.push(at);
  return points;
}

function assertBitIdentical(values, bandwidth, label, points = null) {
  const reference = upstream({ bandwidth }, null, values);
  const patched = vendored({ bandwidth }, null, values);
  const at = points ?? evaluationPoints(values, bandwidth);
  let mismatches = 0;
  let first = null;
  for (const t of at) {
    const expected = reference(t);
    const actual = patched(t);
    if (!Object.is(expected, actual)) {
      mismatches++;
      first ??= { t, expected, actual };
    }
  }
  assert.equal(
    mismatches,
    0,
    `${label}: ${mismatches} of ${at.length} densities differ; first ${JSON.stringify(first)}`
  );
}

function quantizedSample(n, zeroFraction, random) {
  const values = new Array(n);
  for (let i = 0; i < n; i++) {
    values[i] = random() < zeroFraction
      ? 0
      : Math.fround(Math.round(random() * 254) * (3.7 / 254));
  }
  return values;
}

function normalSample(n, random) {
  const values = new Array(n);
  for (let i = 0; i < n; i++) {
    const u = Math.max(random(), 1e-12);
    values[i] = Math.fround(Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random()));
  }
  return values;
}

const ascending = values => [...values].sort((a, b) => a - b);

test('sorted quantized expression densities are bit-identical to upstream', () => {
  const random = lcg(11);
  for (const zeroFraction of [0, 0.5, 0.9]) {
    const values = ascending(quantizedSample(30_000, zeroFraction, random));
    for (const bandwidth of [0.01, 0.08, 0.6]) {
      assertBitIdentical(values, bandwidth, `quantized z=${zeroFraction} bw=${bandwidth}`);
    }
  }
});

test('sorted continuous densities are bit-identical to upstream, tails included', () => {
  const random = lcg(23);
  const values = ascending(normalSample(30_000, random));
  for (const bandwidth of [0.02, 0.3, 5]) {
    assertBitIdentical(values, bandwidth, `continuous bw=${bandwidth}`);
  }
  // A bandwidth far below the spacing leaves most values outside every window.
  assertBitIdentical(ascending(normalSample(1_500, random)), 2e-3, 'continuous bw=2e-3');
});

test('tie-heavy continuous samples take the run path and match upstream', () => {
  const random = lcg(31);
  const values = normalSample(20_000, random).map((v, i) => (i % 5 < 3 ? 0 : Math.abs(v)));
  values[0] = 30;
  assertBitIdentical(ascending(values), 0.05, 'zero-inflated continuous');
  assertBitIdentical(ascending(values), 0.02, 'zero-inflated continuous, narrow');
});

test('unsorted samples fall back to the plain ordered sum', () => {
  const random = lcg(5);
  assertBitIdentical(quantizedSample(10_000, 0.6, random), 0.05, 'unsorted quantized');
  assertBitIdentical(normalSample(10_000, random), 0.05, 'unsorted continuous');
});

test('edge samples match upstream exactly', () => {
  assertBitIdentical([5], 0.1, 'single value');
  assertBitIdentical([-0, 0, 0, -0, 1, 1, 2], 0.3, 'signed zeros');
  assertBitIdentical([-1e300, 0, 1e300], 1, 'extreme magnitudes', [-1e300, 0, 1e300, 1]);
  assertBitIdentical([0, 1, NaN, 2], 0.3, 'NaN member', [-1, 0, 0.5, 1, 2, 3]);
  assertBitIdentical([1, 1, 1], 0, 'zero bandwidth', [0, 1, 2]);
  assertBitIdentical([1, 2, 3], Infinity, 'infinite bandwidth', [0, 1, 2]);
  assertBitIdentical([], 0.5, 'empty sample', [0, 1]);
});

test('precomputed grid densities are read back in order, and only when they match', async () => {
  const { plotlyViolinSteps, plotlyViolinDensitySteps } = await import(
    '../assets/js/app/analysis/plots/plotly-violin-density.js'
  );
  const { finishSteps } = await import('../assets/js/app/analysis/shared/concurrency-utils.js');
  const random = lcg(47);
  const values = quantizedSample(8_000, 0.6, random).concat(normalSample(3_000, random));
  const { calc, grid, kernel } = finishSteps(plotlyViolinSteps(values));
  const { t, v } = finishSteps(plotlyViolinDensitySteps(kernel, grid, 0, grid.count));
  const sorted = Array.from(calc.sorted);
  const reference = upstream({ bandwidth: grid.bandwidth }, null, sorted);
  // The transcribed kernel sum is the vendored one, bit for bit, at every
  // point: the grid's, and a grid shifted off it.
  const shifted = finishSteps(plotlyViolinDensitySteps(kernel, { ...grid, start: grid.start + 0.013 }, 0, grid.count));
  for (let k = 0; k < t.length; k++) {
    assert.ok(Object.is(v[k], reference(t[k])), `grid point ${k}`);
    assert.ok(Object.is(shifted.v[k], reference(shifted.t[k])), `off-grid point ${k}`);
  }

  const table = { bandwidth: grid.bandwidth, count: sorted.length, t, v: new Float64Array(v.length).fill(-1) };
  const trace = { _input: { _precomputedKDE: table } };
  const fromTable = vendored({ bandwidth: grid.bandwidth }, trace, sorted);
  for (let k = 0; k < t.length; k++) {
    assert.equal(fromTable(t[k]), -1, `grid point ${k} is read from the table`);
  }
  // A point that is not the next grid point is summed.
  const offGrid = vendored({ bandwidth: grid.bandwidth }, trace, sorted);
  assert.ok(Object.is(offGrid(t[3]), reference(t[3])));
  // A table for another bandwidth or another sample size is never read.
  for (const mismatch of [
    vendored({ bandwidth: grid.bandwidth * 1.5 }, trace, sorted),
    vendored({ bandwidth: grid.bandwidth }, trace, sorted.slice(1)),
  ]) {
    assert.notEqual(mismatch(t[0]), -1);
  }
});

/**
 * The kernel density a violin draws, computed exactly as the vendored Plotly
 * (2.27.0, violin `calc`, with the local `makeKDE` patch) computes it from raw
 * values, so that Plotly is handed the density instead of summing it.
 *
 * Plotly's violin `calc` evaluates a Gaussian kernel density at a grid of
 * points spanning the data: one kernel term per value per grid point, about
 * 400 million for a million distinct values, a freeze of seconds (measured:
 * 37_decisions_analysis.md). Every step is mirrored here operation for
 * operation — the box `calc` entry over the same ascending order
 * (plotly-box-statistics.js), the bandwidth (Silverman's rule as Plotly applies
 * it), the span (the values' own range) and its range cleaning, the grid
 * accumulation, and the (patched, bit-identical-to-upstream) kernel sum — so
 * every density value is the same double. The vendored bundle carries a second local patch: `makeKDE`
 * returns these precomputed values for the grid points it is asked for, in
 * order, when the trace carries them and the bandwidth and sample size are the
 * ones Plotly computed itself; any other point (a hover) is summed as Plotly does.
 * tests/plotly-violin-kde-contract.test.mjs and
 * tests/browser/analysis-violin-kde-identity.spec.mjs hold it to that.
 *
 * The work is written as steps (`shared/concurrency-utils.js` `Steps`): a
 * violin is planned (`plotlyViolinSteps`: its box entry, grid and kernel) and
 * its grid summed (`plotlyViolinDensitySteps`, one grid point a step), whole
 * on an analysis worker or in slices on the page's thread.
 *
 * @module plots/plotly-violin-density
 */

import { plotlyBoxCalcSteps } from './plotly-box-statistics.js';

/** Plotly `FP_SAFE`: the range a linear axis is clamped to. */
const FP_SAFE = 1e-4 * Number.MAX_VALUE;

/** Values one step of a pass over the values covers (as plotly-box-statistics.js). */
const VIOLIN_STEP = 16_384;

/** Plotly violin kernel: `1/Math.sqrt(2*Math.PI)*Math.exp(-.5*t*t)`. */
function kernel(t) {
  return 1 / Math.sqrt(2 * Math.PI) * Math.exp(-0.5 * t * t);
}

/**
 * @typedef {Object} ViolinGrid
 * @property {number} bandwidth
 * @property {number} count - Grid points (0 when the violin is a single value)
 * @property {number} start - First grid point
 * @property {number} step - Grid spacing
 */

/**
 * The bandwidth and evaluation grid Plotly's violin `calc` derives from a box
 * entry (`spanmode: 'hard'`, no explicit bandwidth): Silverman's rule over the
 * entry's sample deviation and quartiles, the span (the values' own range,
 * `plot-factory.js`) cleaned as a linear axis range, and the grid counted as
 * Plotly's loop steps through it.
 *
 * @param {number} n - Values the entry was computed from
 * @param {import('./plotly-box-statistics.js').PlotlyBoxEntry} box
 * @returns {ViolinGrid}
 */
function violinGridOf(n, box) {
  const spread = box.max - box.min;
  if (!spread) return { bandwidth: 0, count: 0, start: box.min, step: 0 };
  const bandwidth = Math.max(
    1.059 * Math.min(box.sampleSd, (box.q3 - box.q1) / 1.349) * Math.pow(n, -0.2),
    spread / 100
  );
  const span = [box.min, box.max];
  for (let i = 0; i < 2; i++) {
    if (span[i] < -FP_SAFE) span[i] = -FP_SAFE;
    else if (span[i] > FP_SAFE) span[i] = FP_SAFE;
  }
  if (span[0] === span[1]) {
    const widen = Math.max(1, Math.abs(1e-6 * span[0]));
    span[0] -= widen;
    span[1] += widen;
  }
  const width = span[1] - span[0];
  const slots = Math.ceil(width / (bandwidth / 3));
  const step = width / slots;
  if (!Number.isFinite(step) || !Number.isFinite(slots)) {
    throw new RangeError('The violin span is not finite');
  }
  let count = 0;
  for (let t = span[0]; t < span[1] + step / 2; t += step) count++;
  return { bandwidth, count, start: span[0], step };
}

/**
 * @typedef {Object} ViolinKernel
 * @property {Float64Array} support - The ascending values, or each run of
 *   equal values once
 * @property {Float64Array|null} counts - Each run's length, or null for every
 *   value summed once
 * @property {boolean} windowed - Whether runs 39 or more bandwidths away are skipped
 * @property {number} bandwidth
 * @property {number} n - Values the density is over
 */

/**
 * The patched `makeKDE` of the vendored bundle, transcribed: a kernel sum over
 * ascending values that evaluates the kernel once per run of equal values and
 * skips runs 39 or more bandwidths away, whose kernel is exactly 0, when runs
 * are at most half the sample; otherwise the plain ordered sum.
 *
 * @param {Float64Array} sorted
 * @param {number} bandwidth
 * @returns {import('../shared/concurrency-utils.js').Steps<ViolinKernel>}
 */
function* violinKernelSteps(sorted, bandwidth) {
  const n = sorted.length;
  let runs = 0;
  for (let from = 0; from < n; from += VIOLIN_STEP) {
    const to = Math.min(n, from + VIOLIN_STEP);
    for (let i = from; i < to; i++) {
      if (i === 0 || sorted[i] !== sorted[i - 1]) runs++;
    }
    yield;
  }
  if (2 * runs > n) return { support: sorted, counts: null, windowed: false, bandwidth, n };
  let windowed = bandwidth > 0 && bandwidth < Infinity;
  const support = new Float64Array(runs);
  const counts = new Float64Array(runs);
  let run = -1;
  for (let from = 0; from < n; from += VIOLIN_STEP) {
    const to = Math.min(n, from + VIOLIN_STEP);
    for (let i = from; i < to; i++) {
      const v = sorted[i];
      if (run >= 0 && v === sorted[i - 1]) {
        counts[run]++;
        continue;
      }
      if (run >= 0 && !(v > support[run])) windowed = false;
      support[++run] = v;
      counts[run] = 1;
    }
    yield;
  }
  return { support, counts, windowed, bandwidth, n };
}

/**
 * The density at `t`, summed as the patched `makeKDE` sums it.
 * @param {ViolinKernel} kernelOf
 * @param {number} t
 */
function densityAt({ support, counts, windowed, bandwidth, n }, t) {
  const scale = 1 / (n * bandwidth);
  let e = 0;
  if (counts === null) {
    for (let i = 0; i < n; i++) e += kernel((t - support[i]) / bandwidth);
    return scale * e;
  }
  const runs = support.length;
  let l = 0;
  let h = runs;
  if (windowed) {
    for (let m = runs; l < m;) {
      const x = (l + m) >> 1;
      if ((t - support[x]) / bandwidth < 39) m = x;
      else l = x + 1;
    }
    let x = l;
    for (let m = runs; x < m;) {
      const y = (x + m) >> 1;
      if ((t - support[y]) / bandwidth > -39) x = y + 1;
      else m = y;
    }
    h = x;
  }
  for (; l < h; l++) {
    const term = kernel((t - support[l]) / bandwidth);
    if (term !== 0) for (let y = counts[l]; y > 0; y--) e += term;
  }
  return scale * e;
}

/**
 * @typedef {Object} ViolinPlan
 * @property {import('./plotly-box-statistics.js').PlotlyBoxCalc} calc - The
 *   values in Plotly's order and its box calc's entry
 * @property {ViolinGrid} grid
 * @property {ViolinKernel|null} kernel - Null for a violin of one value, which
 *   has no grid
 */

/**
 * Everything Plotly's violin calc derives from the values before it sums its
 * density: the box entry, the grid and the kernel the grid is summed with.
 *
 * @param {ArrayLike<number>} values - At least one finite number
 * @returns {import('../shared/concurrency-utils.js').Steps<ViolinPlan>}
 */
export function* plotlyViolinSteps(values) {
  const calc = yield* plotlyBoxCalcSteps(values);
  const grid = violinGridOf(calc.sorted.length, calc.box);
  const kernelOf = grid.count === 0 ? null : yield* violinKernelSteps(calc.sorted, grid.bandwidth);
  return { calc, grid, kernel: kernelOf };
}

/**
 * Grid points `from … to - 1` of a violin's grid and the density at each,
 * accumulated exactly as Plotly's violin `calc` steps through its grid, one
 * grid point a step.
 *
 * @param {ViolinKernel} kernelOf
 * @param {ViolinGrid} grid
 * @param {number} from
 * @param {number} to
 * @returns {import('../shared/concurrency-utils.js').Steps<{t: Float64Array, v: Float64Array}>}
 */
export function* plotlyViolinDensitySteps(kernelOf, grid, from, to) {
  const end = Math.min(to, grid.count);
  const size = Math.max(0, end - from);
  const t = new Float64Array(size);
  const v = new Float64Array(size);
  let point = grid.start;
  for (let k = 0; k < end; k++, point += grid.step) {
    if (k < from) continue;
    t[k - from] = point;
    v[k - from] = densityAt(kernelOf, point);
    yield;
  }
  return { t, v };
}

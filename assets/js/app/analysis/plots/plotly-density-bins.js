/**
 * The density grid a scatter plot draws over a large page, made where it may
 * take its time: the grid the vendored Plotly (2.27.0) bins of the page's
 * points for a `histogram2dcontour`, which the scatter type hands Plotly as a
 * ready-made `contour` of the same grid (`types/scatterplot.js`).
 *
 * Handed every point, Plotly's `histogram2dcontour` sorts each axis's values
 * (`Lib.distinctVals`, for its automatic bin size), takes their spread and
 * assigns every point to a bin on the page's thread, in the draw and again in
 * an image's copy of the plot, far past a frame on a large page (developer
 * doc 40, a plot's picture). This module does the same arithmetic, operation for
 * operation, on an analysis worker or in slices (`Steps`), and a `contour`
 * of its grid draws what the `histogram2dcontour` drew, since Plotly makes
 * the one of the other: the contour's levels and colours come from the grid.
 *
 * - The pairs drawn: both values numbers (`isFiniteNumber`), above 0 on a log
 *   axis, in page order.
 * - Each axis's bins (`histogram2d` calc, `calcAllAutoBins`, `Axes.autoBin`,
 *   `autoShiftNumericBins`): the size from the values' spread and their
 *   smallest gap, rounded to a tick step (`Axes.autoTicks`), the first edge at
 *   a tick (`Axes.tickFirst`) a step down, moved half a step where values sit
 *   on the edges or are all whole, then one more step out at each end for a
 *   contour (so it closes at zero).
 * - The grid: each bin's count of the pairs (`Lib.findBin` on both axes), the
 *   centre of its first bin and its step (`x0`, `dx`), as the heatmap calc
 *   places the contour's grid.
 *
 * On a log axis the bins are those of the values' logarithms (Plotly's
 * `c2l`), each bin's centre handed back as a value (`xCentres`): Plotly's own
 * `histogram2dcontour` bins a log axis's values against edges written as
 * logarithms, which leaves it no bin (and its draw failing) or bins of mixed
 * units, so a log axis's density is the one Plotly draws of the logarithms on a
 * linear axis, placed on the log axis.
 * tests/browser/analysis-scatter-density-identity.spec.mjs draws both in each
 * engine and compares the grids, the levels and the bins' positions, and on
 * linear axes the pixels.
 *
 * @module plots/plotly-density-bins
 */

import { isFiniteNumber, mean } from '../shared/number-utils.js';
import { plotlyFindBin } from './plotly-histogram-bins.js';
import { finishSteps } from '../shared/concurrency-utils.js';

/** Values one step of the work covers: where the thread may be handed back. */
const DENSITY_STEP = 8192;

/** Plotly's `BADNUM`: no number. */
const BADNUM = undefined;

/** Plotly's `FP_SAFE`: the largest value its axes take as a number. */
const FP_SAFE = 1e-3 * Number.MAX_VALUE;

/** `fast-isnumeric` for what a calc holds: a number that is not NaN or infinite. */
function isNumeric(value) {
  return typeof value === 'number' && value - value < 1;
}

/** Plotly's `Lib.cleanNumber` of a number (an axis's `r2c`, `d2c` and `r2l` on a linear axis). */
function cleanNumber(value) {
  return isNumeric(value) ? Number(value) : BADNUM;
}

/** Plotly's `Lib.ensureNumber` (a linear axis's `c2r`). */
function ensureNumber(value) {
  if (!isNumeric(value)) return BADNUM;
  const number = Number(value);
  return number > FP_SAFE || number < -FP_SAFE ? BADNUM : number;
}

/** Plotly's `Lib.increment`: `x + delta`, rounded to `delta`'s precision where the sum shows a rounding error. */
function plotlyIncrement(x, delta) {
  if (!delta) return x;
  const scale = 1 / Math.abs(delta);
  let sum = scale > 1 ? (scale * x + scale * delta) / scale : x + delta;
  const digits = String(sum).length;
  if (digits > 16) {
    const deltaDigits = String(delta).length;
    if (digits >= String(x).length + deltaDigits) {
      const rounded = parseFloat(String(sum)).toPrecision(12);
      if (rounded.indexOf('e+') === -1) sum = +rounded;
    }
  }
  return sum;
}

/**
 * Plotly's `Lib.roundUp`: the first of the ascending `steps` above `value`,
 * or (`reverse`) the last at or below it, by its own bisection.
 */
function roundUp(value, steps, reverse) {
  let low = 0;
  let high = steps.length - 1;
  let guard = 0;
  const up = reverse ? 0 : 1;
  const down = reverse ? 1 : 0;
  const round = reverse ? Math.ceil : Math.floor;
  while (low < high && guard++ < 100) {
    const middle = round((low + high) / 2);
    if (steps[middle] <= value) low = middle + up;
    else high = middle - down;
  }
  return steps[low];
}

/** The ticks a linear axis rounds an automatic step to (`roundBase10`). */
const ROUND_BASE_10 = [2, 5, 10];
/** What the smallest gap between values is rounded down to, in its decade. */
const GAP_ROUNDING = [0.9, 1.9, 4.9, 9.9];
/** `Lib.findBin`'s tolerance, and the share of a range `Axes.tickFirst` reaches past its start. */
const TICK_FIRST_REACH = 1e-4;

/**
 * Plotly's tick step of a linear axis for a rough step (`Axes.autoTicks`,
 * its linear branch): the step rounded up to 2, 5 or 10 of its decade.
 */
function autoTickStep(rough) {
  const base = Math.pow(10, Math.floor(Math.log(rough) / Math.LN10));
  const step = base * roundUp(rough / base, ROUND_BASE_10);
  return step === 0 ? 1 : step;
}

/** The first tick an automatic linear axis counts from (`Axes.autoTicks`). */
const TICK_0 = 0;

/** Plotly's first tick of a linear axis of `range` from `TICK_0` by `step` (`Axes.tickFirst`). */
function tickFirst(range, step) {
  const reversed = range[1] < range[0];
  const round = reversed ? Math.floor : Math.ceil;
  const reach = (range[1] - range[0]) * TICK_FIRST_REACH;
  return round((range[0] - reach - TICK_0) / step) * step + TICK_0;
}

/**
 * The automatic bins of one linear axis's values (`Axes.autoBin` with no size
 * or count asked, a 2-D histogram's).
 *
 * @param {Float64Array} values - The values, in page order
 * @returns {import('../shared/concurrency-utils.js').Steps<{start: any, end: any, size: number}>}
 */
function* autoBinSteps(values) {
  let dataMin = values[0];
  let dataMax = values[0];
  for (let from = 1; from < values.length; from += DENSITY_STEP) {
    const to = Math.min(values.length, from + DENSITY_STEP);
    for (let i = from; i < to; i++) {
      dataMin = Math.min(dataMin, values[i]);
      dataMax = Math.max(dataMax, values[i]);
    }
    yield;
  }
  // The rough size: two standard deviations over the fourth root of the count, never under the smallest gap
  // between values rounded down in its decade (`Lib.distinctVals`, `Lib.stdev`).
  const sorted = Float64Array.from(values).sort();
  yield;
  const last = sorted.length - 1;
  let minDiff = sorted[last] - sorted[0] || 1;
  const apart = minDiff / (last || 1) / 1e4;
  let previous = sorted[0];
  for (let from = 1; from <= last; from += DENSITY_STEP) {
    const to = Math.min(last + 1, from + DENSITY_STEP);
    for (let i = from; i < to; i++) {
      const gap = sorted[i] - previous;
      if (gap > apart) {
        minDiff = Math.min(minDiff, gap);
        previous = sorted[i];
      }
    }
    yield;
  }
  const decade = Math.pow(10, Math.floor(Math.log(minDiff) / Math.LN10));
  const smallest = decade * roundUp(minDiff / decade, GAP_ROUNDING, true);
  let sum = 0;
  for (let from = 0; from < values.length; from += DENSITY_STEP) {
    const to = Math.min(values.length, from + DENSITY_STEP);
    for (let i = from; i < to; i++) sum += values[i];
    yield;
  }
  const mean = sum / values.length;
  let squares = 0;
  for (let from = 0; from < values.length; from += DENSITY_STEP) {
    const to = Math.min(values.length, from + DENSITY_STEP);
    for (let i = from; i < to; i++) squares += Math.pow(values[i] - mean, 2);
    yield;
  }
  let rough = Math.max(smallest, 2 * Math.sqrt(squares / values.length) / Math.pow(values.length, 0.25));
  if (!isNumeric(rough)) rough = 1;
  // The dummy axis the bins are ticks of, over the values.
  const range = [ensureNumber(dataMin), ensureNumber(dataMax)];
  const size = autoTickStep(rough);
  let start = plotlyIncrement(tickFirst(range, size), -size);
  start = yield* shiftedStartSteps(start, values, size, dataMin, dataMax);
  const end = start + (1 + Math.floor((dataMax - start) / size)) * size;
  return { start: ensureNumber(start), end: ensureNumber(end), size };
}

/**
 * The first edge moved where the values would sit on edges
 * (`autoShiftNumericBins`): all whole, half a unit down; most within 1% of an
 * edge and few in the middles, half a step.
 */
function* shiftedStartSteps(start, values, size, dataMin, dataMax) {
  const nearEdge = value => (1 + 100 * (value - start) / size) % 100 < 2;
  let edges = 0;
  let middles = 0;
  let whole = 0;
  let blank = 0;
  for (let from = 0; from < values.length; from += DENSITY_STEP) {
    const to = Math.min(values.length, from + DENSITY_STEP);
    for (let i = from; i < to; i++) {
      const value = values[i];
      if (value % 1 === 0) whole++;
      else if (!isNumeric(value)) blank++;
      if (nearEdge(value)) edges++;
      if (nearEdge(value + size / 2)) middles++;
    }
    yield;
  }
  const counted = values.length - blank;
  if (whole === counted) {
    if (size < 1) return dataMin - 0.5 * size;
    const lowered = start - 0.5;
    return lowered + size < dataMin ? lowered + size : lowered;
  }
  if (middles < 0.1 * counted && (edges > 0.3 * counted || nearEdge(dataMin) || nearEdge(dataMax))) {
    const half = size / 2;
    return start + (start + half < dataMin ? half : -half);
  }
  return start;
}

/**
 * One axis of a `histogram2dcontour`'s grid from its bins: the edges counted
 * as Plotly steps them (`Axes.tickIncrement`), the centre of the first bin and
 * the step.
 */
function gridAxis(bins) {
  // A contour's bins reach one step further each way (`calcAllAutoBins`).
  const start = ensureNumber(plotlyIncrement(cleanNumber(bins.start), -bins.size));
  const end = ensureNumber(plotlyIncrement(cleanNumber(bins.end), bins.size));
  const first = cleanNumber(start);
  const stop = cleanNumber(end) + (first - plotlyIncrement(first, bins.size)) / 1e6;
  let count = 0;
  let edge = first;
  for (; edge < stop; count++) {
    const next = plotlyIncrement(edge, bins.size);
    // A step too small to move an edge that far out: Plotly's own loop would never end; the edges end here.
    if (!(next > edge)) break;
    edge = next;
  }
  const step = (edge - first) / count;
  return { start, size: bins.size, count, centre: ensureNumber(first + step / 2), step };
}

/** Plotly's `c2l` of a log axis: a value's logarithm. */
const toLog = value => Math.log(value) / Math.LN10;

/** The values of the centres of a log axis's bins of logarithms (the heatmap calc's `x0 + dx * i`). */
function logCentres(axis) {
  return Float64Array.from({ length: axis.count }, (_, i) => Math.pow(10, axis.centre + axis.step * i));
}

/** The logarithms of `values`, as steps. */
function* logsSteps(values) {
  const logs = new Float64Array(values.length);
  for (let from = 0; from < values.length; from += DENSITY_STEP) {
    const to = Math.min(values.length, from + DENSITY_STEP);
    for (let i = from; i < to; i++) logs[i] = toLog(values[i]);
    yield;
  }
  return logs;
}

/**
 * @typedef {Object} ScatterDensity
 * @property {number} count - Pairs drawn
 * @property {number} xMin - The smallest x of the pairs drawn (NaN with none)
 * @property {number} xMax
 * @property {{x: Float64Array, y: Float64Array}} sample - Every `step`-th pair, `step` the whole part of
 *   `count / min(sampleSize, count)`: the points drawn over the density
 * @property {{z: Float64Array, columns: number, rows: number, x0: number, dx: number, y0: number, dy: number,
 *   xCentres: Float64Array|null, yCentres: Float64Array|null}|null} grid - Each bin's count, row by row
 *   (`z[row * columns + column]`), the contour's origin and step on each linear axis, and the values of
 *   the bins' centres on each log axis (its origin and step then those of the logarithms); null below
 *   `gridMinPairs` pairs
 * @property {{xMean: number, ssX: number, sse: number}|null} fit - The trend line's confidence band's sums
 *   (`regressionSums`), when a fit was given
 */

/**
 * A scatter page's density grid, the sample drawn over it, and the sums of
 * its trend line's band, as steps (module overview).
 *
 * @param {ArrayLike<number>} xValues
 * @param {ArrayLike<number>} yValues
 * @param {{logX: boolean, logY: boolean, sampleSize: number, gridMinPairs: number,
 *   fit: {slope: number, intercept: number}|null}} options - `gridMinPairs`: the fewest pairs drawn as a density
 * @returns {import('../shared/concurrency-utils.js').Steps<ScatterDensity>}
 */
export function* scatterDensitySteps(xValues, yValues, { logX, logY, sampleSize, gridMinPairs, fit }) {
  const length = Math.min(xValues.length, yValues.length);
  const xs = new Float64Array(length);
  const ys = new Float64Array(length);
  let count = 0;
  let xMin = Infinity;
  let xMax = -Infinity;
  for (let from = 0; from < length; from += DENSITY_STEP) {
    const to = Math.min(length, from + DENSITY_STEP);
    for (let i = from; i < to; i++) {
      const x = xValues[i];
      const y = yValues[i];
      if (!isFiniteNumber(x) || !isFiniteNumber(y) || (logX && x <= 0) || (logY && y <= 0)) continue;
      xs[count] = x;
      ys[count] = y;
      count++;
      if (x < xMin) xMin = x;
      if (x > xMax) xMax = x;
    }
    yield;
  }
  const pairsX = xs.subarray(0, count);
  const pairsY = ys.subarray(0, count);
  if (count === 0) return { count, xMin: NaN, xMax: NaN, sample: { x: new Float64Array(0), y: new Float64Array(0) }, grid: null, fit: null };
  const step = Math.max(1, Math.floor(count / Math.min(sampleSize, count)));
  const taken = Math.ceil(count / step);
  const sample = { x: new Float64Array(taken), y: new Float64Array(taken) };
  for (let k = 0, j = 0; j < count; j += step, k++) {
    sample.x[k] = pairsX[j];
    sample.y[k] = pairsY[j];
  }
  const band = fit === null ? null : yield* regressionSumsSteps(pairsX, pairsY, fit);
  if (count < gridMinPairs) return { count, xMin, xMax, sample, grid: null, fit: band };
  const binnedX = logX ? yield* logsSteps(pairsX) : pairsX;
  const binnedY = logY ? yield* logsSteps(pairsY) : pairsY;
  const columns = gridAxis(yield* autoBinSteps(binnedX));
  const rows = gridAxis(yield* autoBinSteps(binnedY));
  const z = new Float64Array(Math.max(0, rows.count * columns.count));
  for (let from = 0; from < count; from += DENSITY_STEP) {
    const to = Math.min(count, from + DENSITY_STEP);
    for (let i = from; i < to; i++) {
      const column = plotlyFindBin(binnedX[i], columns.start, columns.size);
      const row = plotlyFindBin(binnedY[i], rows.start, rows.size);
      if (column >= 0 && column < columns.count && row >= 0 && row < rows.count) z[row * columns.count + column]++;
    }
    yield;
  }
  return {
    count,
    xMin,
    xMax,
    sample,
    grid: {
      z, columns: columns.count, rows: rows.count,
      x0: columns.centre, dx: columns.step,
      y0: rows.centre, dy: rows.step,
      xCentres: logX ? logCentres(columns) : null,
      yCentres: logY ? logCentres(rows) : null,
    },
    fit: band,
  };
}

/**
 * The sums a trend line's 95% band is drawn from (`types/scatterplot.js`): the
 * pairs' mean x, their spread of x about it, and the squared residuals about
 * the line.
 */
function* regressionSumsSteps(xs, ys, { slope, intercept }) {
  const xMean = mean(xs);
  yield;
  let ssX = 0;
  let sse = 0;
  for (let from = 0; from < xs.length; from += DENSITY_STEP) {
    const to = Math.min(xs.length, from + DENSITY_STEP);
    for (let i = from; i < to; i++) {
      ssX += (xs[i] - xMean) * (xs[i] - xMean);
      const residual = ys[i] - (slope * xs[i] + intercept);
      sse += residual * residual;
    }
    yield;
  }
  return { xMean, ssX, sse };
}

/**
 * `regressionSumsSteps` run whole, on the calling thread: the sums of a
 * trend line's band over the pairs `xs`, `ys`.
 *
 * @param {ArrayLike<number>} xs
 * @param {ArrayLike<number>} ys
 * @param {{slope: number, intercept: number}} fit
 * @returns {{xMean: number, ssX: number, sse: number}}
 */
export function regressionSums(xs, ys, fit) {
  return finishSteps(regressionSumsSteps(xs, ys, fit));
}

/**
 * `scatterDensitySteps` run whole, on the calling thread (an analysis worker's).
 *
 * @param {ArrayLike<number>} xValues
 * @param {ArrayLike<number>} yValues
 * @param {Parameters<typeof scatterDensitySteps>[2]} options
 * @returns {ScatterDensity}
 */
export function scatterDensity(xValues, yValues, options) {
  return finishSteps(scatterDensitySteps(xValues, yValues, options));
}

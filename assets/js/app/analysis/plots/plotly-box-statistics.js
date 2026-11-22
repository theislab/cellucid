/**
 * The calcdata entry the vendored Plotly's raw-value box `calc` (2.27.0,
 * `quartilemethod: 'linear'`) builds for one box or violin, computed exactly as
 * that calc computes it, so that Plotly is handed the entry instead of the
 * values (`_precomputedBox`; see the header of assets/external/plotly.min.js).
 *
 * Handed raw values, Plotly's box `calc` builds a point record per value, bins
 * the records and sorts them through a comparator, all in the draw's task: a
 * hold that grows with the page (hundreds of milliseconds for a million values;
 * measured: 37_decisions_analysis.md). The violin calc runs the same box calc
 * first. Handed the entry, the bundle's calc takes it as it is: the same
 * quartiles, fences, mean, standard deviations, notch span, minimum and
 * maximum, so the same box, whiskers, notches, hover rows and autorange, and
 * the records of only the points drawn, with a stack of identical outliers
 * drawn with at most `COINCIDENT_OUTLIER_COPIES` copies (see there).
 *
 * The arithmetic mirrors Plotly's `Lib.interp`, `Lib.findBin`, `Lib.mean` and
 * `Lib.stdev` operation for operation, over the same ascending order, so every
 * number is the same double. tests/analysis-box-statistics-identity.test.mjs
 * and tests/browser/analysis-box-statistics-identity.spec.mjs hold it to that.
 *
 * The work is written as steps (`plotlyBoxCalcSteps`, `shared/concurrency-utils.js`
 * `Steps`): an analysis worker runs them whole, the page's thread in slices.
 *
 * @module plots/plotly-box-statistics
 */

import { sortedAscending } from '../../../numerics/numeric-order.js';
import { finishSteps } from '../shared/concurrency-utils.js';

/** Plotly `Lib.findBin` tolerance. */
const FIND_BIN_ROUNDING = 1e-9;

/**
 * Values one step of a pass covers: where the page's thread may be handed
 * back within a pass over the values.
 */
const BOX_STEP = 16_384;

/**
 * Plotly `Lib.interp`.
 * @param {Float64Array} sorted
 * @param {number} fraction
 */
function interp(sorted, fraction) {
  const n = fraction * sorted.length - 0.5;
  if (n < 0) return sorted[0];
  if (n > sorted.length - 1) return sorted[sorted.length - 1];
  const frac = n % 1;
  return frac * sorted[Math.ceil(n)] + (1 - frac) * sorted[Math.floor(n)];
}

/**
 * Plotly `Lib.findBin` over a sorted array of bin edges.
 * @param {number} value
 * @param {Float64Array} edges
 * @param {boolean} [strict]
 */
function findBin(value, edges, strict = false) {
  let low = 0;
  let high = edges.length;
  let steps = 0;
  const slope = high > 1 ? (edges[high - 1] - edges[0]) / (high - 1) : 1;
  let compare;
  if (slope >= 0) compare = strict ? (a, b) => a < b : (a, b) => a <= b;
  else compare = strict ? (a, b) => a >= b : (a, b) => a > b;
  const target = value + slope * FIND_BIN_ROUNDING * (strict ? -1 : 1) * (slope >= 0 ? 1 : -1);
  while (low < high && steps++ < 100) {
    const middle = Math.floor((low + high) / 2);
    if (compare(edges[middle], target)) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

/**
 * The first position of ascending values at which `isAtOrPast` holds (the
 * length when it holds nowhere); it must hold from some position on.
 * @param {Float64Array} sorted
 * @param {(value: number) => boolean} isAtOrPast
 */
function firstPosition(sorted, isAtOrPast) {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (isAtOrPast(sorted[middle])) high = middle;
    else low = middle + 1;
  }
  return low;
}

/**
 * Finite values in the order Plotly's stable comparator sort leaves them:
 * ascending, with ties in input order. Among numbers only the signed zeros are
 * distinguishable ties, so the zero run is rewritten in input order after an
 * ordinary numeric sort (which places -0 before +0). The numeric sort is
 * `sortedAscending`, which orders exactly as the native sort does; it is one
 * step, being one call.
 *
 * @param {ArrayLike<number>} values - Finite numbers
 * @returns {import('../shared/concurrency-utils.js').Steps<Float64Array>}
 */
function* sortLikePlotlySteps(values) {
  const sorted = sortedAscending(values);
  yield;
  const zeroStart = firstPosition(sorted, value => value >= 0);
  const zeroEnd = firstPosition(sorted, value => value > 0);
  let write = zeroStart;
  for (let from = 0; from < values.length && write < zeroEnd; from += BOX_STEP) {
    const to = Math.min(values.length, from + BOX_STEP);
    for (let i = from; i < to && write < zeroEnd; i++) {
      if (values[i] === 0) sorted[write++] = values[i];
    }
    yield;
  }
  return sorted;
}

/**
 * How many copies of one outlier value are drawn.
 *
 * Outliers are drawn without jitter, on the box's own axis line, so every copy
 * of a value lands on the same spot: a zero-inflated gene whose quartiles are
 * all zero makes every expressing cell an outlier, and Plotly draws one SVG
 * element per point — 170,000 elements for a one-million-cell page, and the
 * main-thread work of drawing them (measured: 37_decisions_analysis.md). Past a handful of copies a stack is visually
 * complete: each copy is drawn at marker opacity 0.8, so 16 copies leave the
 * stack's interior 0.2^16 short of opaque, far below one 8-bit color step.
 * Only the anti-aliased rim keeps converging with more copies: a rim pixel a
 * quarter covered is already 97% of the way to its limit. Only identical
 * values are merged — distinct values are never moved or
 * dropped — so every drawn position, the hover text, the minimum and maximum
 * and the autorange are those of the full point list.
 */
export const COINCIDENT_OUTLIER_COPIES = 16;

/**
 * The positions, in the ascending values, of the outliers a box draws: those
 * outside the fences, at most `COINCIDENT_OUTLIER_COPIES` copies of each value.
 *
 * @param {Float64Array} sorted
 * @param {number} lowerfence
 * @param {number} upperfence
 * @returns {import('../shared/concurrency-utils.js').Steps<Uint32Array>}
 */
function* drawnOutliersSteps(sorted, lowerfence, upperfence) {
  const below = firstPosition(sorted, value => !(value < lowerfence));
  const above = Math.max(below, firstPosition(sorted, value => value > upperfence));
  const outliers = new Uint32Array(below + sorted.length - above);
  let count = 0;
  for (const [start, end] of [[0, below], [above, sorted.length]]) {
    let run = 0;
    for (let from = start; from < end; from += BOX_STEP) {
      const to = Math.min(end, from + BOX_STEP);
      for (let i = from; i < to; i++) {
        run = i > start && sorted[i] === sorted[i - 1] ? run + 1 : 0;
        if (run < COINCIDENT_OUTLIER_COPIES) outliers[count++] = i;
      }
      yield;
    }
  }
  return count === outliers.length ? outliers : outliers.slice(0, count);
}

/**
 * @typedef {Object} PlotlyBoxEntry
 * @property {number} min
 * @property {number} max
 * @property {number} mean
 * @property {number} sd - Before Plotly multiplies it by the trace's `sdmultiple`
 * @property {number} sampleSd - The sample standard deviation a violin's
 *   bandwidth is taken from (`Lib.stdev(values, count - 1, mean)`)
 * @property {number} med
 * @property {number} q1
 * @property {number} q3
 * @property {number} lf
 * @property {number} uf
 * @property {number} lo
 * @property {number} uo
 * @property {number} ln
 * @property {number} un
 * @property {number[]} extremes - The values the raw calc's autorange reduces
 *   to on the axes a box is drawn on: the smallest, the smallest positive (a
 *   log axis leaves out the others) and the largest
 * @property {Uint32Array} outliers - Positions in the ascending values of the
 *   outliers the trace draws when it draws outliers (`plotlyBoxPointRecords`)
 */

/**
 * @typedef {Object} PlotlyBoxCalc
 * @property {Float64Array} sorted - Every value, ascending as Plotly orders them
 * @property {PlotlyBoxEntry} box - The calcdata entry Plotly's box calc builds
 */

/**
 * The entry Plotly's raw-value box calc builds from values in its own order.
 * @param {Float64Array} sorted
 * @returns {import('../shared/concurrency-utils.js').Steps<PlotlyBoxEntry>}
 */
function* boxEntrySteps(sorted) {
  const count = sorted.length;
  let sum = 0;
  for (let from = 0; from < count; from += BOX_STEP) {
    const to = Math.min(count, from + BOX_STEP);
    for (let i = from; i < to; i++) sum = sum + sorted[i];
    yield;
  }
  const mean = sum / count;
  let squares = 0;
  for (let from = 0; from < count; from += BOX_STEP) {
    const to = Math.min(count, from + BOX_STEP);
    for (let i = from; i < to; i++) squares = squares + Math.pow(sorted[i] - mean, 2);
    yield;
  }
  const med = interp(sorted, 0.5);
  const q1 = interp(sorted, 0.25);
  const q3 = interp(sorted, 0.75);
  const lf = Math.min(q1, sorted[Math.min(findBin(2.5 * q1 - 1.5 * q3, sorted, true) + 1, count - 1)]);
  const uf = Math.max(q3, sorted[Math.max(findBin(2.5 * q3 - 1.5 * q1, sorted), 0)]);
  const notchspan = 1.57 * (q3 - q1) / Math.sqrt(count);
  const positive = firstPosition(sorted, value => value > 0);
  return {
    min: sorted[0],
    max: sorted[count - 1],
    mean,
    sd: Math.sqrt(squares / count),
    sampleSd: Math.sqrt(squares / (count - 1 || count)),
    med,
    q1,
    q3,
    lf,
    uf,
    lo: 4 * q1 - 3 * q3,
    uo: 4 * q3 - 3 * q1,
    ln: med - notchspan,
    un: med + notchspan,
    extremes: positive > 0 && positive < count - 1
      ? [sorted[0], sorted[positive], sorted[count - 1]]
      : [sorted[0], sorted[count - 1]],
    outliers: yield* drawnOutliersSteps(sorted, lf, uf)
  };
}

/**
 * The values in Plotly's order and the entry its raw-value box calc builds
 * from them, as steps.
 *
 * @param {ArrayLike<number>} values - At least one finite number
 * @returns {import('../shared/concurrency-utils.js').Steps<PlotlyBoxCalc>}
 */
export function* plotlyBoxCalcSteps(values) {
  if (values.length === 0) {
    throw new RangeError('A box needs at least one value');
  }
  const sorted = yield* sortLikePlotlySteps(values);
  return { sorted, box: yield* boxEntrySteps(sorted) };
}

/**
 * `plotlyBoxCalcSteps` run whole, on the calling thread.
 *
 * @param {ArrayLike<number>} values - At least one finite number
 * @returns {PlotlyBoxCalc}
 */
export function plotlyBoxCalc(values) {
  return finishSteps(plotlyBoxCalcSteps(values));
}

/**
 * The point records a trace's entry carries, as Plotly's box calc would
 * filter them for drawing: the outliers' records (value and position in the
 * values the trace carries) when it draws outliers, and none otherwise; a
 * trace drawing every value hands its values to the point layer as one array
 * instead (the bundle's `_cellucidVals`). Plotly writes drawing state onto its
 * records, so every trace gets records of its own.
 *
 * @param {PlotlyBoxCalc} calc
 * @param {'outliers'|'all'|'none'} points
 * @returns {Array<{v: number, i: number}>}
 */
export function plotlyBoxPointRecords({ sorted, box }, points) {
  if (points === 'all' || points === 'none') return [];
  if (points !== 'outliers') throw new RangeError('A box draws its outliers, every value or no points');
  const records = new Array(box.outliers.length);
  for (let k = 0; k < records.length; k++) {
    const i = box.outliers[k];
    records[k] = { v: sorted[i], i };
  }
  return records;
}

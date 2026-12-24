/**
 * A histogram sample that the vendored Plotly (2.27.0, histogram `calc`) bins
 * into exactly the histogram it draws from every raw value.
 *
 * Handed one million raw values, Plotly's histogram `calc` assigns each one to
 * a bin and records it there — a per-value pass on the main thread that grows
 * with the page (measured: 37_decisions_analysis.md). With
 * explicit bins (`xbins.start` and `xbins.size`) Plotly assigns a value `v` to
 * bin `floor((v - start) / size + 1e-9)` (`Lib.findBin`); this module groups
 * the values by that same expression and hands Plotly, per occupied bin, at
 * most three of the bin's own values with `histfunc: 'sum'` weights:
 *
 * - the bin's first value in input order, weighted by the bin's count;
 * - the bin's smallest and largest values, weighted 0 (omitted when they are
 *   the first value).
 *
 * Every representative is a real value of its bin, so Plotly assigns it to the
 * same bin by the same expression, and summing the weights gives the same
 * integer count per bin and the same total, hence the same bar heights under
 * every `histnorm` and `cumulative` setting. The bin-range hover labels depend
 * on the data through three things only — the smallest distance from a value
 * to its bin's lower edge, the smallest distance to its upper edge, and
 * whether every bin holds a single repeated value (then the label is the
 * bin's first value) — and the first, smallest and largest values of each bin
 * reproduce all three. tests/analysis-histogram-bins-identity.test.mjs and
 * tests/browser/analysis-histogram-bins-identity.spec.mjs hold the drawn
 * histogram to Plotly's raw-value one.
 *
 * @module plots/plotly-histogram-bins
 */

import { finiteNumbers } from '../shared/number-utils.js';
import { finishSteps } from '../shared/concurrency-utils.js';

/** Plotly `Lib.findBin` rounding tolerance for explicit bins. */
const FIND_BIN_ROUNDING = 1e-9;

/**
 * The bin Plotly assigns `value` to among bins from `start` of width `size`
 * (`Lib.findBin` of `{start, size}` bins): negative or past the last for a
 * value outside them.
 *
 * @param {number} value
 * @param {number} start
 * @param {number} size
 */
export function plotlyFindBin(value, start, size) {
  return Math.floor((value - start) / size + FIND_BIN_ROUNDING);
}

/**
 * A histogram's bins: `nbins` equal ones that hold every value from `min` to
 * `max`. A bin of Plotly's holds its lower edge and not its upper one, and a
 * value on the last edge is in no bin: its cells would be drawn nowhere, nor
 * counted in a percentage. So a bin is wider than `(max - min) / nbins` by a
 * share just past what `plotlyFindBin` forgives on the last edge and just
 * short of it on every edge before: the largest value falls inside the last
 * bin, and a value on another edge stays in the bin that starts there.
 *
 * @param {number} min
 * @param {number} max
 * @param {number} nbins
 * @returns {{start: number, end: number, size: number}} The trace's `xbins`; a `size` of 0 when `min` is `max`
 */
export function histogramBins(min, max, nbins) {
  return { start: min, end: max, size: ((max - min) / nbins) * (1 + FIND_BIN_ROUNDING / (nbins - 0.5)) };
}

/** Bins counted in flat arrays; the histogram draws at most 100. */
const DIRECT_BINS = 1024;

/**
 * Values one step of the work covers (`histogramSampleSteps`): where the
 * page's thread may be handed back, small against a slice and large against
 * what a pause costs.
 */
const HISTOGRAM_STEP = 4096;

/**
 * The representative sample of finite values for explicit bins, as steps.
 *
 * @param {ArrayLike<number>} values - Finite numbers
 * @param {{start: number, size: number}} bins - The trace's `xbins`
 * @returns {import('../shared/concurrency-utils.js').Steps<{x: Float64Array, y: Float64Array}>} Values and `sum` weights
 */
function* plotlyHistogramSampleSteps(values, bins) {
  const { start, size } = bins;
  if (!Number.isFinite(start) || !(size > 0) || !Number.isFinite(size)) {
    throw new RangeError('Histogram bins need a finite start and a positive finite size');
  }
  // Bins 0 … DIRECT_BINS - 1 (every bin a histogram here draws) are counted in
  // flat arrays; any other bin is kept in a map.
  const count = new Float64Array(DIRECT_BINS);
  const first = new Float64Array(DIRECT_BINS);
  const min = new Float64Array(DIRECT_BINS);
  const max = new Float64Array(DIRECT_BINS);
  /** @type {Map<number, {first: number, min: number, max: number, count: number}>} */
  const others = new Map();
  for (let from = 0; from < values.length; from += HISTOGRAM_STEP) {
    const to = Math.min(values.length, from + HISTOGRAM_STEP);
    for (let i = from; i < to; i++) {
      const value = values[i];
      const bin = plotlyFindBin(value, start, size);
      if (bin >= 0 && bin < DIRECT_BINS) {
        if (count[bin] === 0) {
          first[bin] = value;
          min[bin] = value;
          max[bin] = value;
        } else {
          if (value < min[bin]) min[bin] = value;
          if (value > max[bin]) max[bin] = value;
        }
        count[bin]++;
        continue;
      }
      const group = others.get(bin);
      if (group === undefined) {
        others.set(bin, { first: value, min: value, max: value, count: 1 });
      } else {
        group.count++;
        if (value < group.min) group.min = value;
        if (value > group.max) group.max = value;
      }
    }
    yield;
  }
  const x = [];
  const y = [];
  const emit = (binFirst, binMin, binMax, binCount) => {
    x.push(binFirst);
    y.push(binCount);
    if (!Object.is(binMin, binFirst)) {
      x.push(binMin);
      y.push(0);
    }
    if (!Object.is(binMax, binFirst) && !Object.is(binMax, binMin)) {
      x.push(binMax);
      y.push(0);
    }
  };
  for (let bin = 0; bin < DIRECT_BINS; bin++) {
    if (count[bin] > 0) emit(first[bin], min[bin], max[bin], count[bin]);
  }
  for (const group of others.values()) {
    emit(group.first, group.min, group.max, group.count);
  }
  return { x: Float64Array.from(x), y: Float64Array.from(y) };
}

/**
 * @typedef {Object} HistogramSamples
 * @property {number} min - Smallest finite value over every page
 * @property {number} max - Largest finite value over every page
 * @property {number} size - Bin width (`histogramBins`)
 * @property {Array<{x: Float64Array, y: Float64Array}|null>} samples - Per page;
 *   null for a page with no finite value or when the bins have no width
 */

/**
 * The shared bins of a histogram's pages and each page's representative
 * sample: everything the histogram traces carry, as steps. Run by an
 * analysis worker for large pages and in slices on the page's thread for
 * small ones (`types/histogram.js`).
 *
 * @param {ArrayLike<number>[]} pages - Each page's values
 * @param {number} nbins
 * @returns {import('../shared/concurrency-utils.js').Steps<HistogramSamples>}
 */
export function* histogramSampleSteps(pages, nbins) {
  let min = Infinity;
  let max = -Infinity;
  const finitePages = [];
  for (const values of pages) {
    finitePages.push(finiteNumbers(values));
    yield;
  }
  for (const values of finitePages) {
    for (let from = 0; from < values.length; from += HISTOGRAM_STEP) {
      const to = Math.min(values.length, from + HISTOGRAM_STEP);
      for (let i = from; i < to; i++) {
        const v = values[i];
        if (v < min) min = v;
        if (v > max) max = v;
      }
      yield;
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    throw Object.assign(new RangeError('Plot range requires at least one finite numeric value'), { code: 'plot-range-no-values' });
  }
  const { size } = histogramBins(min, max, nbins);
  const binned = size > 0 && Number.isFinite(size);
  const samples = [];
  for (const values of finitePages) {
    samples.push(values.length > 0 && binned ? yield* plotlyHistogramSampleSteps(values, { start: min, size }) : null);
  }
  return { min, max, size, samples };
}

/**
 * `histogramSampleSteps` run whole, on the calling thread.
 *
 * @param {ArrayLike<number>[]} pages
 * @param {number} nbins
 * @returns {HistogramSamples}
 */
export function histogramSamples(pages, nbins) {
  return finishSteps(histogramSampleSteps(pages, nbins));
}

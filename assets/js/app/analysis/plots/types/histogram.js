/**
 * Histogram for Page Analysis
 *
 * Displays binned distribution of continuous values across pages.
 * Refactored to use PlotFactory for reduced code duplication.
 *
 * Its pages are `[{pageName, values}]`. Beside the options a person sets, a
 * caller may draw reference lines (a threshold): `referenceLines: [{x,
 * label}]`, each a vertical dashed line at `x` whose hover says its label
 * and value. Without them it draws as it always has.
 */

import { BasePlot, hoverStyle } from '../plot-base.js';
import { PlotFactory } from '../plot-factory.js';
import { PlotRegistry } from '../../shared/plot-registry-utils.js';
import { addReferenceLines, referenceLineTraces, requireReferenceLines } from '../reference-lines.js';
import { escapeHtml } from '../../../utils/dom-utils.js';
import { histogramBins, histogramSampleSteps, histogramSamples } from '../plotly-histogram-bins.js';
import { adoptFiniteNumbers } from '../../shared/number-utils.js';
import { finishEachInSlices } from '../../shared/concurrency-utils.js';
import { getComputeManager } from '../../operations/compute-manager.js';
import { OperationType } from '../../operations/operations.js';

/**
 * Values (over all pages) from which a histogram's bins and samples are
 * computed by an analysis worker before it is drawn; below it the page's
 * thread computes them in slices (`histogramSampleSteps`).
 */
const WORKER_MIN_VALUES = 200_000;

/**
 * Bins and samples already computed, per first page-values array: the arrays
 * and bin count they were computed for, and the result. Page-data arrays are
 * never edited once published, and the map holds them weakly.
 * @type {WeakMap<ArrayLike<number>, Array<{arrays: ArrayLike<number>[], nbins: number, result: import('../plotly-histogram-bins.js').HistogramSamples}>>}
 */
const samplesCache = new WeakMap();

function cachedSamples(pageData, nbins) {
  if (pageData.length === 0) return null;
  const entries = samplesCache.get(pageData[0].values) ?? [];
  const entry = entries.find(candidate => (
    candidate.nbins === nbins &&
    candidate.arrays.length === pageData.length &&
    candidate.arrays.every((values, i) => values === pageData[i].values)
  ));
  return entry?.result ?? null;
}

/** The bins and samples of these pages: those computed already, or made here. */
function samplesOf(pageData, nbins) {
  return cachedSamples(pageData, nbins) ?? histogramSamples(pageData.map(pd => pd.values), nbins);
}

/**
 * Compute a histogram's bins and samples before it is drawn: the same
 * `histogramSampleSteps` wherever they run, on an analysis worker for large
 * pages, else on the page's thread in slices, handed back before the first
 * (the task that asked for the plot may have run long already) and before
 * the draw.
 *
 * @param {Object[]} pageData
 * @param {number} nbins
 * @param {AbortSignal|null} [signal] - Cancels the worker task and the slices
 */
async function ensureHistogramSamples(pageData, nbins, signal = null) {
  if (pageData.length === 0 || cachedSamples(pageData, nbins) !== null) return;
  let total = 0;
  for (const pd of pageData) total += pd.values.length;
  if (total < WORKER_MIN_VALUES) {
    const [result] = await finishEachInSlices(
      [pageData],
      pages => histogramSampleSteps(pages.map(pd => pd.values), nbins),
      { isDone: pages => cachedSamples(pages, nbins) !== null, signal }
    );
    if (result !== undefined) keepSamples(pageData, nbins, result);
    return;
  }
  const manager = getComputeManager();
  await manager.init();
  const { _compute, finite, ...result } = await manager.execute(
    OperationType.COMPUTE_HISTOGRAM_SAMPLES,
    {
      pages: pageData.map(pd => (ArrayBuffer.isView(pd.values) ? pd.values : Float64Array.from(pd.values))),
      nbins
    },
    { transfer: false, signal }
  );
  pageData.forEach((pd, index) => {
    adoptFiniteNumbers(pd.values, finite[index].finiteCount, finite[index].finite);
  });
  keepSamples(pageData, nbins, result);
}

/** Keep the bins and samples computed for these pages, unless a run beside this one kept them first. */
function keepSamples(pageData, nbins, result) {
  if (cachedSamples(pageData, nbins) !== null) return;
  const key = pageData[0].values;
  const entries = samplesCache.get(key) ?? [];
  entries.push({ arrays: pageData.map(pd => pd.values), nbins, result });
  samplesCache.set(key, entries);
}

/**
 * The vertical reference lines of `options` (`referenceLines: [{x, label}]`).
 * @param {Object} options
 * @returns {import('../reference-lines.js').ReferenceLine[]}
 */
function referenceLinesOf(options) {
  const lines = options.referenceLines;
  if (lines !== undefined && !Array.isArray(lines)) throw new TypeError('Histogram referenceLines must be an array');
  return requireReferenceLines(lines?.map(line => ({ axis: 'x', value: line?.x, label: line?.label })), 'histogram');
}

/** A bar's height as its hover says it, by `histnorm`: a share of 100 or of 1; the others as they are. */
const HOVER_HEIGHTS = { percent: '%{y:.1f}%', probability: '%{y:.3~f}' };

const histogramDefinition = {
  id: 'histogram',
  name: 'Histogram',
  description: 'Compare binned value distributions across pages',
  supportedTypes: ['continuous'],
  // What one mark stands for (`plot-picture.js` `marksOf`): an edge bar holds as few as one cell's value.
  marks: 'cells',
  supportedLayouts: ['side-by-side', 'overlay', 'stacked'],

  // What a person can write of its axes (`plot-name-options.js`).
  axes: { x: 'limits', y: 'limits' },

  defaultOptions: {
    nbins: 20,
    histnorm: '',
    cumulative: false,
    barmode: 'overlay',
    opacity: 0.7,
    logX: false,
    logY: false
  },

  optionSchema: {
    nbins: { type: 'range', label: 'Bins', min: 5, max: 100, step: 5 },
    histnorm: {
      type: 'select',
      label: 'Normalize',
      options: [
        { value: '', label: 'Count' },
        { value: 'percent', label: 'Percent' },
        { value: 'probability', label: 'Probability' },
        { value: 'density', label: 'Density' }
      ]
    },
    barmode: {
      type: 'select',
      label: 'Mode',
      options: [
        { value: 'overlay', label: 'Overlay' },
        { value: 'stack', label: 'Stacked' },
        { value: 'group', label: 'Grouped' }
      ]
    },
    logX: { type: 'checkbox', label: 'Log X' },
    logY: { type: 'checkbox', label: 'Log Y' },
    cumulative: { type: 'checkbox', label: 'Cumulative' }
  },

  buildTraces(pageData, options, layoutEngine) {
    const { nbins = 20, histnorm = '', cumulative = false, barmode = 'overlay', opacity = 0.7 } = options;
    const { min: globalMin, max: globalMax, samples } = samplesOf(pageData, nbins);
    const xbins = histogramBins(globalMin, globalMax, nbins);

    const traces = PlotFactory.createTraces({
      pageData,
      options,
      layoutEngine,
      filterNumeric: true,
      minValues: 1,
      traceBuilder: (pd, color, i, opts) => {
        const safePageName = escapeHtml(BasePlot.nameOfPage(pd));
        const trace = {
          type: 'histogram',
          name: safePageName,
          nbinsx: nbins,
          histnorm,
          cumulative: { enabled: cumulative },
          marker: { color, line: { color: 'rgba(0,0,0,0.1)', width: 0.5 } },
          opacity: barmode === 'overlay' ? opacity : 1,
          hovertemplate: `${safePageName}<br>%{x}: ${HOVER_HEIGHTS[histnorm] ?? '%{y}'}<extra></extra>`,
          hoverlabel: hoverStyle()
        };

        trace.xbins = { ...xbins };

        const sample = samples[i];
        if (sample !== null) {
          // Explicit bins: hand Plotly a few values of each bin with summed
          // weights instead of every value. It draws the same bars, heights
          // and hover labels (see plotly-histogram-bins.js).
          trace.x = sample.x;
          trace.y = sample.y;
          trace.histfunc = 'sum';
        } else {
          trace.x = Array.from(pd.values);
        }

        return trace;
      }
    });
    traces.push(...referenceLineTraces(referenceLinesOf(options)));
    return traces;
  },

  buildLayout(pageData, options) {
    const { barmode = 'overlay' } = options;
    const layout = PlotFactory.createLayout({ pageData, options, custom: { barmode } });
    PlotFactory.configureHistogramAxes(layout, { pageData, options });
    addReferenceLines(layout, referenceLinesOf(options));
    return layout;
  },

  /**
   * `run.signal` (the detailed analysis's job) cancels the worker tasks the
   * plot computes its statistics with; nothing partial is kept.
   */
  async render(pageData, options, container, layoutEngine, run = {}) {
    await ensureHistogramSamples(pageData, options.nbins ?? 20, run.signal ?? null);
    return PlotFactory.render({ definition: this, pageData, options, container, layoutEngine });
  },

  exportCSV(pageData, options) {
    return PlotFactory.exportHistogramCSV(pageData, samplesOf(pageData, options.nbins ?? 20), options);
  }
};

PlotRegistry.register(histogramDefinition);
export default histogramDefinition;

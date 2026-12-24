/**
 * Box Plot for Page Analysis
 *
 * Displays distribution of continuous values across pages using box-and-whisker plots.
 * Refactored to use PlotFactory for reduced code duplication.
 *
 * The boxes stand in the pages' order. A caller may outline some of them,
 * `emphasis: [pageName]` (a pseudotime's root group): drawn in the text's
 * ink with a heavier line. Without it every box draws as it always has.
 *
 * Several boxes may stand at one name, in series side by side
 * (`PlotFactory.createDistributionTraces`).
 */

import { getPlotTheme } from '../../shared/plot-theme.js';

import { PlotFactory } from '../plot-factory.js';
import { PlotRegistry } from '../../shared/plot-registry-utils.js';
import { adoptFiniteNumbers, finiteNumbers } from '../../shared/number-utils.js';
import { finishEachInSlices } from '../../shared/concurrency-utils.js';
import { plotlyBoxCalc, plotlyBoxCalcSteps } from '../plotly-box-statistics.js';
import { getComputeManager } from '../../operations/compute-manager.js';
import { OperationType } from '../../operations/operations.js';
import { ContractError } from '../../../../utils/errors.js';
import { BRACKET_DEFAULTS, BRACKET_OPTIONS, bracketed } from '../sample-brackets.js';
import { AXES_BY_ORIENTATION } from '../../shared/plot-name-options.js';

/**
 * Finite values from which a page's box is computed by an analysis worker.
 * Below it the page's thread computes it in slices (`plotlyBoxCalcSteps`),
 * which hold the thread no longer than a slice and one step whatever the
 * page's size, so the bound decides only where the work runs: under it the
 * page's share takes about as long as handing the page to a worker and back
 * (measured: 37_decisions_analysis.md).
 */
export const WORKER_MIN_VALUES = 100_000;

/**
 * Box calcs already computed, per page-values array: the values in Plotly's
 * order and the entry its box calc builds from them (`plotlyBoxCalc`). They
 * depend on the values alone (the points drawn, the notches and the mean are
 * read from the same entry), while the plot is redrawn for every option
 * change. Page-data arrays are never edited once published, and the map holds
 * them weakly.
 * @type {WeakMap<ArrayLike<number>, import('../plotly-box-statistics.js').PlotlyBoxCalc>}
 */
const boxCalcCache = new WeakMap();

/** Keep a page's box calc, unless a run beside this one kept it first. */
function keepBoxCalc(pageValues, calc) {
  if (!boxCalcCache.has(pageValues)) boxCalcCache.set(pageValues, calc);
}

/**
 * The box calc of a page's finite values, computed on this thread unless
 * `ensureBoxCalcs` already computed it.
 * @param {ArrayLike<number>} pageValues - A page's `values`, as published
 * @returns {import('../plotly-box-statistics.js').PlotlyBoxCalc}
 */
function boxCalcOf(pageValues) {
  let calc = boxCalcCache.get(pageValues);
  if (calc === undefined) {
    calc = plotlyBoxCalc(finiteNumbers(pageValues));
    boxCalcCache.set(pageValues, calc);
  }
  return calc;
}

/**
 * A page's box calc as steps: its finite values (one pass, one step), then
 * their calc; null for a page with no finite value.
 * @param {ArrayLike<number>} pageValues
 * @returns {import('../../shared/concurrency-utils.js').Steps<import('../plotly-box-statistics.js').PlotlyBoxCalc|null>}
 */
function* pageBoxCalcSteps(pageValues) {
  const finite = finiteNumbers(pageValues);
  yield;
  return finite.length === 0 ? null : yield* plotlyBoxCalcSteps(finite);
}

/**
 * Compute every page's box before the plot is drawn: a large page's on the
 * analysis workers, the rest here in slices of one series, the page's thread
 * handed back before the first slice (the task that asked for the plot may
 * have run long already) and before the draw. Each is the same
 * `plotlyBoxCalcSteps` wherever it runs.
 *
 * @param {Object[]} pageData
 * @param {AbortSignal|null} [signal] - Cancels the worker tasks and the slices
 */
async function ensureBoxCalcs(pageData, signal = null) {
  const pending = pageData.filter(pd => !boxCalcCache.has(pd.values));
  const small = pending.filter(pd => pd.values.length < WORKER_MIN_VALUES);
  const large = pending.filter(pd => pd.values.length >= WORKER_MIN_VALUES);
  const calcApart = async pd => {
    const manager = getComputeManager();
    await manager.init();
    // The worker filters the page too and hands back its finite values, so
    // this thread never scans it.
    const { calc, finiteCount, finite } = await manager.execute(
      OperationType.COMPUTE_BOX_STATISTICS,
      { values: ArrayBuffer.isView(pd.values) ? pd.values : Float64Array.from(pd.values) },
      { transfer: !ArrayBuffer.isView(pd.values), signal }
    );
    adoptFiniteNumbers(pd.values, finiteCount, finite);
    if (calc !== null) keepBoxCalc(pd.values, calc);
  };
  // The workers compute the large pages while this thread computes the rest.
  await Promise.all([
    finishEachInSlices(small, pd => pageBoxCalcSteps(pd.values), { isDone: pd => boxCalcCache.has(pd.values), signal })
      .then(calcs => small.forEach((pd, index) => {
        if (calcs[index] != null) keepBoxCalc(pd.values, calcs[index]);
      })),
    ...large.map(calcApart)
  ]);
}

const boxplotDefinition = {
  id: 'boxplot',
  name: 'Box plot',
  description: 'Compare continuous value distributions across pages',
  supportedTypes: ['continuous'],
  // What one mark stands for (`plot-picture.js` `marksOf`): a whisker's end and an outlier are single cells' values, unless each is a sample's.
  marks: 'cells',
  // The parts a group is split into stand side by side, each in its own color (`PlotFactory.createDistributionTraces`).
  drawsSeries: true,
  supportedLayouts: ['side-by-side', 'grouped', 'overlay'],

  // What a person can write of its axes (`plot-name-options.js`).
  axes: AXES_BY_ORIENTATION,
  ...bracketed('box'),

  defaultOptions: {
    orientation: 'vertical',
    showPoints: 'auto',
    jitter: 30,
    markerSize: 4,
    notched: false,
    showMean: false,
    logScale: false,
    showGrid: true,
    boxWidth: 60,
    ...BRACKET_DEFAULTS
  },

  optionSchema: {
    orientation: {
      type: 'select',
      label: 'Orientation',
      options: [
        { value: 'vertical', label: 'Vertical' },
        { value: 'horizontal', label: 'Horizontal' }
      ]
    },
    showPoints: {
      type: 'select',
      label: 'Points',
      options: [
        { value: 'auto', label: 'Auto' },
        { value: 'none', label: 'None' },
        { value: 'outliers', label: 'Outliers' },
        { value: 'all', label: 'All' }
      ]
    },
    jitter: {
      type: 'range',
      label: 'Jitter',
      min: 0,
      max: 100,
      step: 10,
      showWhen: (opts) => opts.showPoints === 'all'
    },
    markerSize: {
      type: 'range',
      label: 'Point size',
      min: 2,
      max: 12,
      step: 1,
      showWhen: (opts) => opts.showPoints !== 'none'
    },
    boxWidth: {
      type: 'range',
      label: 'Box width',
      min: 20,
      max: 100,
      step: 10
    },
    logScale: { type: 'checkbox', label: 'Log scale' },
    notched: { type: 'checkbox', label: 'Notches' },
    showMean: { type: 'checkbox', label: 'Show mean ± SD' },
    showGrid: { type: 'checkbox', label: 'Grid lines' },
    ...BRACKET_OPTIONS
  },

  buildTraces(pageData, options, layoutEngine) {
    const emphasis = options.emphasis ?? [];
    if (!Array.isArray(emphasis) || emphasis.some(name => typeof name !== 'string')) {
      throw new ContractError('box-plot-emphasis', 'A box plot\'s emphasis is a list of page names');
    }
    const ink = emphasis.length === 0 ? null : getPlotTheme().text;
    return PlotFactory.createDistributionTraces({
      pageData,
      options,
      layoutEngine,
      filterNumeric: true,
      minValues: 1,
      traceBuilder: (pd, color, i, opts) => {
        const trace = PlotFactory.buildDistributionTrace({ type: 'box', pd, color, options: opts, boxCalc: boxCalcOf(pageData[i].values) });
        return emphasis.includes(pd.pageName) ? { ...trace, line: { color: ink, width: 3 } } : trace;
      }
    });
  },

  buildLayout(pageData, options) {
    const layout = PlotFactory.createLayout({ pageData, options });
    PlotFactory.configureDistributionAxes(layout, { pageData, options });
    layout.boxmode = 'group';
    return layout;
  },

  /**
   * `run.signal` (the detailed analysis's job) cancels the worker tasks and
   * the slices the plot computes its statistics with; nothing partial is kept.
   */
  async render(pageData, options, container, layoutEngine, run = {}) {
    await ensureBoxCalcs(pageData, run.signal ?? null);
    return PlotFactory.render({ definition: this, pageData, options, container, layoutEngine });
  },

  exportCSV(pageData, options) {
    return PlotFactory.exportDistributionCSV(pageData, { metadata: { plotType: 'boxplot' } });
  }
};

PlotRegistry.register(boxplotDefinition);
export default boxplotDefinition;

/**
 * Violin Plot for Page Analysis
 *
 * Displays distribution of continuous values using kernel density estimation,
 * providing a richer view of the data distribution than box plots.
 * Refactored to use PlotFactory for reduced code duplication.
 *
 * Several violins may stand at one name, in series
 * (`PlotFactory.createDistributionTraces`): two as the halves of one violin,
 * more side by side.
 */

import { PlotFactory } from '../plot-factory.js';
import { PlotRegistry } from '../../shared/plot-registry-utils.js';
import { adoptFiniteNumbers, finiteNumbers } from '../../shared/number-utils.js';
import { evenRanges, finishEachInSlices, finishSteps } from '../../shared/concurrency-utils.js';
import { plotlyViolinDensitySteps, plotlyViolinSteps } from '../plotly-violin-density.js';
import { getComputeManager } from '../../operations/compute-manager.js';
import { OperationType } from '../../operations/operations.js';
import { BRACKET_DEFAULTS, BRACKET_OPTIONS, GROUP_GAP, bracketed } from '../sample-brackets.js';
import { AXES_BY_ORIENTATION } from '../../shared/plot-name-options.js';

/**
 * Finite values from which a page's violin is planned (its box calc, grid and
 * kernel, `plotlyViolinSteps`) by an analysis worker. Below it the page's
 * thread plans it in slices, which hold the thread no longer than a slice and
 * one step whatever the page's size, so the bound decides only where the work
 * runs: under it the page's plan takes about as long as handing the page to a
 * worker and back (measured: 37_decisions_analysis.md).
 */
export const WORKER_MIN_VALUES = 100_000;

/**
 * Kernel terms (grid points times the values or runs summed at each) from
 * which a violin's grid is summed by the analysis workers, split by grid
 * point. Below it the page's thread sums it in slices, one grid point a step:
 * from about this many terms the workers finish first (measured:
 * 37_decisions_analysis.md).
 */
const PARALLEL_MIN_KERNEL_TERMS = 100_000;

/**
 * @typedef {Object} ViolinInput
 * @property {import('../plotly-box-statistics.js').PlotlyBoxCalc} calc - The
 *   values in Plotly's order and its box calc's entry
 * @property {{bandwidth: number, count: number, t: Float64Array, v: Float64Array}|null} kde -
 *   The density Plotly's violin calc would sum at its grid (null for a violin
 *   of one value, which has none), with the bandwidth and sample size it is for
 */

/**
 * Violin inputs already computed, per page-values array. They depend on the
 * values alone — the violin options change how it is drawn, not what it is.
 * Page-data arrays are never edited once published, and the map holds them
 * weakly.
 * @type {WeakMap<ArrayLike<number>, ViolinInput>}
 */
const violinInputCache = new WeakMap();

/** Keep a page's violin input, unless a run beside this one kept it first. */
function keepViolinInput(pageValues, input) {
  if (!violinInputCache.has(pageValues)) violinInputCache.set(pageValues, input);
}

/**
 * A violin's input from its plan and the density summed over its grid.
 * @param {import('../plotly-violin-density.js').ViolinPlan} plan
 * @param {{t: Float64Array, v: Float64Array}|null} density
 * @returns {ViolinInput}
 */
function violinInputOf({ calc, grid }, density) {
  return {
    calc,
    kde: density === null ? null : { bandwidth: grid.bandwidth, count: calc.sorted.length, t: density.t, v: density.v }
  };
}

/**
 * A page's violin plan as steps: its finite values (one pass, one step), then
 * their plan; null for a page with no finite value.
 * @param {ArrayLike<number>} pageValues
 * @returns {import('../../shared/concurrency-utils.js').Steps<import('../plotly-violin-density.js').ViolinPlan|null>}
 */
function* pageViolinPlanSteps(pageValues) {
  const finite = finiteNumbers(pageValues);
  yield;
  return finite.length === 0 ? null : yield* plotlyViolinSteps(finite);
}

/**
 * A plan's whole grid summed, as steps (one grid point a step).
 * @param {import('../plotly-violin-density.js').ViolinPlan} plan - With a kernel
 */
function gridSteps({ kernel, grid }) {
  return plotlyViolinDensitySteps(kernel, grid, 0, grid.count);
}

/** The kernel terms summing a plan's grid takes. */
function kernelTermsOf({ kernel, grid }) {
  return grid.count * kernel.support.length;
}

/**
 * A page's violin input, computed on this thread unless `ensureViolinInputs`
 * already computed it.
 * @param {ArrayLike<number>} pageValues - A page's `values`, as published,
 *   holding a finite value
 * @returns {ViolinInput}
 */
function violinInputFor(pageValues) {
  let input = violinInputCache.get(pageValues);
  if (input === undefined) {
    const plan = finishSteps(pageViolinPlanSteps(pageValues));
    if (plan === null) throw new RangeError('A violin needs a finite value');
    input = violinInputOf(plan, plan.kernel === null ? null : finishSteps(gridSteps(plan)));
    violinInputCache.set(pageValues, input);
  }
  return input;
}

/**
 * A plan's grid summed by the analysis workers, split by grid point: each
 * point is the same arithmetic Plotly's violin calc performs, so the density
 * Plotly reads back is the one it would have summed itself.
 *
 * @param {import('../plotly-violin-density.js').ViolinPlan} plan - With a kernel
 * @param {ReturnType<typeof getComputeManager>} manager
 * @param {AbortSignal|null} signal
 * @returns {Promise<{t: Float64Array, v: Float64Array}>}
 */
async function gridOnWorkers({ kernel, grid }, manager, signal) {
  const workers = manager.getStatus().worker.stats?.poolSize ?? 1;
  const ranges = evenRanges(grid.count, workers);
  const parts = await Promise.all(ranges.map(([from, to]) => manager.execute(
    OperationType.COMPUTE_VIOLIN_DENSITY,
    { kernel, grid, from, to },
    { transfer: false, signal }
  )));
  const density = { t: new Float64Array(grid.count), v: new Float64Array(grid.count) };
  parts.forEach((part, index) => {
    density.t.set(part.t, ranges[index][0]);
    density.v.set(part.v, ranges[index][0]);
  });
  return density;
}

/**
 * Compute every page's violin before the plot is drawn, in two parts that
 * each run where they are cheaper: the plan (a large page's on an analysis
 * worker, which hands back the page's finite values too, so this thread never
 * scans it; the rest here), then the grid's sum (a large one on the workers,
 * split by grid point; the rest here). This thread's share runs in slices of
 * one series a part, the thread handed back before the first slice (the task
 * that asked for the plot may have run long already) and before the draw.
 *
 * @param {Object[]} pageData
 * @param {AbortSignal|null} [signal] - Cancels the worker tasks and the slices
 */
async function ensureViolinInputs(pageData, signal = null) {
  const pending = pageData.filter(pd => !violinInputCache.has(pd.values));
  if (pending.length === 0) return;
  const small = pending.filter(pd => pd.values.length < WORKER_MIN_VALUES);
  const large = pending.filter(pd => pd.values.length >= WORKER_MIN_VALUES);
  const isDone = pd => violinInputCache.has(pd.values);
  const planApart = async pd => {
    const manager = getComputeManager();
    await manager.init();
    const { plan, finiteCount, finite } = await manager.execute(
      OperationType.COMPUTE_VIOLIN_PLAN,
      { values: ArrayBuffer.isView(pd.values) ? pd.values : Float64Array.from(pd.values) },
      { transfer: !ArrayBuffer.isView(pd.values), signal }
    );
    adoptFiniteNumbers(pd.values, finiteCount, finite);
    return { pd, plan };
  };
  // The workers plan the large pages while this thread plans the rest.
  const [pagePlans, plannedApart] = await Promise.all([
    finishEachInSlices(small, pd => pageViolinPlanSteps(pd.values), { isDone, signal }),
    Promise.all(large.map(planApart))
  ]);
  const planned = [...small.map((pd, index) => ({ pd, plan: pagePlans[index] ?? null })), ...plannedApart];
  const withGrid = [];
  for (const { pd, plan } of planned) {
    if (plan === null) continue;
    if (plan.kernel === null) keepViolinInput(pd.values, violinInputOf(plan, null));
    else withGrid.push({ pd, plan });
  }
  const summedHere = withGrid.filter(({ plan }) => kernelTermsOf(plan) < PARALLEL_MIN_KERNEL_TERMS);
  const summedApart = withGrid.filter(({ plan }) => kernelTermsOf(plan) >= PARALLEL_MIN_KERNEL_TERMS);
  const manager = getComputeManager();
  if (summedApart.length > 0) await manager.init();
  await Promise.all([
    finishEachInSlices(summedHere, ({ plan }) => gridSteps(plan), { isDone: ({ pd }) => isDone(pd), signal })
      .then(densities => summedHere.forEach(({ pd, plan }, index) => {
        if (densities[index] !== undefined) keepViolinInput(pd.values, violinInputOf(plan, densities[index]));
      })),
    ...summedApart.map(async ({ pd, plan }) => {
      keepViolinInput(pd.values, violinInputOf(plan, await gridOnWorkers(plan, manager, signal)));
    })
  ]);
}

const violinplotDefinition = {
  id: 'violinplot',
  name: 'Violin plot',
  description: 'Compare value distributions with density visualization',
  supportedTypes: ['continuous'],
  // What one mark stands for (`plot-picture.js` `marksOf`): its points and the ends of its shape are single cells' values, unless each is a sample's.
  marks: 'cells',
  // The parts a group is split into stand side by side, each in its own color (`PlotFactory.createDistributionTraces`).
  drawsSeries: true,
  supportedLayouts: ['side-by-side', 'grouped', 'overlay'],

  // What a person can write of its axes (`plot-name-options.js`).
  axes: AXES_BY_ORIENTATION,
  ...bracketed('violin'),

  defaultOptions: {
    orientation: 'vertical',
    showBox: true,
    showMeanLine: false,
    showPoints: 'auto',
    side: 'both',
    logScale: false,
    showGrid: true,
    markerSize: 3,
    violinWidth: 80,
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
    side: {
      type: 'select',
      label: 'Violin side',
      options: [
        { value: 'both', label: 'Both sides' },
        { value: 'positive', label: 'Right only' },
        { value: 'negative', label: 'Left only' }
      ]
    },
    violinWidth: {
      type: 'range',
      label: 'Width',
      min: 40,
      max: 100,
      step: 10
    },
    showBox: { type: 'checkbox', label: 'Box inside' },
    showMeanLine: { type: 'checkbox', label: 'Mean line' },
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
    markerSize: {
      type: 'range',
      label: 'Point size',
      min: 2,
      max: 10,
      step: 1,
      showWhen: (opts) => opts.showPoints !== 'none'
    },
    logScale: { type: 'checkbox', label: 'Log scale' },
    showGrid: { type: 'checkbox', label: 'Grid lines' },
    ...BRACKET_OPTIONS
  },

  buildTraces(pageData, options, layoutEngine) {
    return PlotFactory.createDistributionTraces({
      pageData,
      options,
      layoutEngine,
      asHalves: true,
      filterNumeric: true,
      // Two cells have a violin at least; a group's only sample is drawn all the same, as its point.
      minValues: pageData.some(pd => pd.samples !== undefined) ? 1 : 2,
      traceBuilder: (pd, color, i, opts) => {
        const { calc, kde } = violinInputFor(pageData[i].values);
        return PlotFactory.buildDistributionTrace({ type: 'violin', pd, color, options: opts, boxCalc: calc, kde });
      }
    });
  },

  buildLayout(pageData, options) {
    const layout = PlotFactory.createLayout({ pageData, options });
    PlotFactory.configureDistributionAxes(layout, { pageData, options });
    layout.violinmode = PlotFactory.seriesOf(pageData).length > 2 ? 'group' : 'overlay';
    layout.violingap = GROUP_GAP.violin;
    layout.violingroupgap = 0.2;
    return layout;
  },

  /**
   * `run.signal` (the detailed analysis's job) cancels the worker tasks and
   * the slices the plot computes its statistics with; nothing partial is kept.
   */
  async render(pageData, options, container, layoutEngine, run = {}) {
    await ensureViolinInputs(pageData, run.signal ?? null);
    return PlotFactory.render({ definition: this, pageData, options, container, layoutEngine });
  },

  exportCSV(pageData, options) {
    return PlotFactory.exportDistributionCSV(pageData, { metadata: { plotType: 'violinplot' } });
  }
};

PlotRegistry.register(violinplotDefinition);
export default violinplotDefinition;

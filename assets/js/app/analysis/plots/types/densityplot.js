/**
 * Density Plot Type
 *
 * Kernel density estimation for continuous variables.
 * Supports overlay mode for comparing multiple pages on the same axes.
 * Refactored to use PlotFactory for reduced code duplication.
 */

import { PlotFactory, PlotRegistry, BasePlot, COMMON_HOVER_STYLE } from '../plot-factory.js';
import { PLOTLY_2D_SCATTER_TRACE_TYPE } from '../plotly-loader.js';
import { adoptFiniteNumbers, finiteNumbers, mean } from '../../shared/number-utils.js';
import { finishEachInSlices } from '../../shared/concurrency-utils.js';
import {
  curveOf,
  densityCurveOrPlan,
  densitySteps,
  getBandwidthMultiplier
} from '../density-curve.js';
import { getComputeManager } from '../../operations/compute-manager.js';
import { OperationType } from '../../operations/operations.js';
import { escapeHtml } from '../../../utils/dom-utils.js';

/**
 * Kernel terms from which a page's curve is summed by the analysis workers,
 * split by evaluation point. Below it the page's thread sums it in slices
 * (`densitySteps`), which hold the thread no longer than a slice whatever the
 * sum's size, so the bound decides only where the sum runs, never whether a
 * frame is kept: a sum under it takes the page about a frame's time in all
 * and starts no worker, a larger one is shared out
 * (measured: 37_decisions_analysis.md).
 */
export const PARALLEL_MIN_KERNEL_TERMS = 1_000_000;

/**
 * Density curves already computed, per page-values array and bandwidth
 * multiplier. A curve depends on nothing else, while the plot is redrawn for
 * every option change — fill, mean line, log axes — and once more for CSV
 * export; without it each redraw would re-run the kernel sum, a full pass of
 * 100 kernel evaluations per cell. Page-data arrays are never edited once
 * published, and the map holds them weakly.
 * @type {WeakMap<ArrayLike<number>, Map<number, {x: number[], y: number[]}>>}
 */
const densityCurveCache = new WeakMap();

/**
 * Values in a page from which its density is also planned by an analysis
 * worker: filtering, the mean, the range, the bandwidth's spread and the
 * support count are passes over every value, and the page's thread takes the
 * first four each as one step (`densitySteps`).
 */
export const WORKER_MIN_VALUES = 200_000;

/**
 * Each page's mean, as `ensurePageDensities` computed it for the mean line.
 * @type {WeakMap<ArrayLike<number>, number>}
 */
const pageMeans = new WeakMap();

/** @returns {Map<number, {x: number[], y: number[]}>} */
function curvesFor(pageValues) {
  let curves = densityCurveCache.get(pageValues);
  if (curves === undefined) {
    curves = new Map();
    densityCurveCache.set(pageValues, curves);
  }
  return curves;
}

/**
 * The density curve of a page's finite values, summed on this thread unless
 * `ensurePageDensities` already computed it.
 * @param {ArrayLike<number>} pageValues - A page's `values`, as published
 * @param {number} bandwidthMult
 * @returns {{x: number[], y: number[]}}
 */
function pageDensity(pageValues, bandwidthMult) {
  const curves = curvesFor(pageValues);
  let curve = curves.get(bandwidthMult);
  if (curve === undefined) {
    curve = densityCurveOrPlan(pageValues, bandwidthMult, Infinity).curve;
    curves.set(bandwidthMult, curve);
  }
  return curve;
}

/**
 * Compute every page's density curve before the plot is drawn. A large page's
 * kernel sum (a hundred evaluations per distinct value: about a second on the
 * main thread for a million distinct values; measured:
 * 37_decisions_analysis.md) is split by evaluation point
 * across the analysis workers; each point is the same terms in the same order
 * wherever it is summed, so the curve is identical to the one-thread sum. The
 * rest is summed here in slices: the page's thread is handed back before the
 * first slice (the task that asked for the plot may have run long already),
 * between slices, and before the draw.
 *
 * @param {Array<{values: ArrayLike<number>}>} pageData
 * @param {number} bandwidthMult
 * @param {AbortSignal|null} [signal] - Cancels the worker tasks and the slices
 */
async function ensurePageDensities(pageData, bandwidthMult, signal = null) {
  const work = [];
  const pending = pageData.filter(pd => !curvesFor(pd.values).has(bandwidthMult));
  const small = pending.filter(pd => pd.values.length < WORKER_MIN_VALUES);
  const planned = pending
    .filter(pd => pd.values.length >= WORKER_MIN_VALUES)
    .map(pd => ({ curves: curvesFor(pd.values), pd }));
  const shares = await finishEachInSlices(
    small,
    pd => densitySteps(pd.values, bandwidthMult, PARALLEL_MIN_KERNEL_TERMS),
    { isDone: pd => curvesFor(pd.values).has(bandwidthMult), signal }
  );
  small.forEach((pd, index) => {
    if (shares[index] === undefined) return;
    const { mean: pageMean, curve, plan } = shares[index];
    const curves = curvesFor(pd.values);
    pageMeans.set(pd.values, pageMean);
    if (curve !== undefined) {
      if (!curves.has(bandwidthMult)) curves.set(bandwidthMult, curve);
    } else {
      work.push({ curves, plan });
    }
  });
  if (work.length === 0 && planned.length === 0) return;

  const manager = getComputeManager();
  await manager.init();
  // A large page is planned (filtered, its bandwidth and grid chosen, its
  // support counted) by a worker too, so no pass over it runs here.
  await Promise.all(planned.map(async ({ curves, pd }) => {
    const { mean: pageMean, curve, plan, finiteCount, finite } = await manager.execute(
      OperationType.COMPUTE_DENSITY_PLAN,
      {
        values: ArrayBuffer.isView(pd.values) ? pd.values : Float64Array.from(pd.values),
        bandwidthMult,
        maxKernelTerms: PARALLEL_MIN_KERNEL_TERMS
      },
      { transfer: false, signal }
    );
    adoptFiniteNumbers(pd.values, finiteCount, finite);
    pageMeans.set(pd.values, pageMean);
    if (curve !== undefined) {
      if (!curves.has(bandwidthMult)) curves.set(bandwidthMult, curve);
    } else {
      work.push({ curves, plan });
    }
  }));
  if (work.length === 0) return;

  const workers = manager.getStatus().worker.stats?.poolSize ?? 1;
  await Promise.all(work.map(async ({ curves, plan }) => {
    const xs = Float64Array.from(plan.x);
    const slices = Math.max(1, Math.min(workers, xs.length));
    const size = Math.ceil(xs.length / slices);
    const parts = await Promise.all(Array.from({ length: slices }, (_, slice) => (
      manager.execute(
        OperationType.COMPUTE_KERNEL_DENSITY,
        {
          support: plan.support,
          weights: plan.weights,
          xs: xs.slice(slice * size, (slice + 1) * size),
          bandwidth: plan.h,
          count: plan.n
        },
        { transfer: false, signal }
      )
    )));
    const density = new Float64Array(xs.length);
    parts.forEach((part, slice) => density.set(part.density, slice * size));
    if (!curves.has(bandwidthMult)) curves.set(bandwidthMult, curveOf(plan, density));
  }));
}

const densityplotDefinition = {
  id: 'densityplot',
  name: 'Density plot',
  description: 'Smoothed distribution curve',
  supportedTypes: ['continuous'],
  // What one mark stands for (`plot-picture.js` `marksOf`): a curve's tails follow single cells' values.
  marks: 'cells',
  supportedLayouts: ['overlay', 'side-by-side'],

  defaultOptions: {
    fillOpacity: 30,
    bandwidth: 'auto',
    showMean: true,
    logX: false,
    logY: false
  },

  optionSchema: {
    fillOpacity: { type: 'range', label: 'Fill', min: 0, max: 100, step: 10 },
    bandwidth: {
      type: 'select',
      label: 'Bandwidth',
      options: [
        { value: 'auto', label: 'Auto' },
        { value: 'narrow', label: 'Narrow' },
        { value: 'wide', label: 'Wide' }
      ]
    },
    logX: { type: 'checkbox', label: 'Log X' },
    logY: { type: 'checkbox', label: 'Log Y' },
    showMean: { type: 'checkbox', label: 'Mean line' }
  },

  buildTraces(pageData, options, layoutEngine) {
    const bandwidthMult = getBandwidthMultiplier(options.bandwidth);
    const fillOpacity = (options.fillOpacity || 30) / 100;

    return PlotFactory.createTraces({
      pageData, options, layoutEngine, filterNumeric: true, minValues: 1,
      traceBuilder: (pd, color, i, _opts) => {
        const { x, y } = pageDensity(pageData[i].values, bandwidthMult);
        if (x.length === 0) return null;

        // Cross-browser SVG density curve.
        return {
          type: PLOTLY_2D_SCATTER_TRACE_TYPE,
          mode: 'lines',
          x, y,
          name: escapeHtml(pd.pageName),
          line: { color, width: 2, shape: 'spline' },
          fill: 'tozeroy',
          fillcolor: PlotFactory.hexToRgba(color, fillOpacity),
          hovertemplate: `${escapeHtml(pd.pageName)}<br>Value: %{x:.2f}<br>Density: %{y:.4f}<extra></extra>`,
          hoverlabel: COMMON_HOVER_STYLE
        };
      }
    });
  },

  buildLayout(pageData, options, layoutEngine) {
    const layout = PlotFactory.createLayout({ pageData, options });
    // Dataset-supplied field name reaching a markup-parsing axis title.
    const variableName = escapeHtml(BasePlot.getValueLabel(pageData));

    layout.xaxis = { title: variableName, automargin: true, type: options.logX ? 'log' : 'linear' };
    layout.yaxis = { title: 'Density', zeroline: true, rangemode: 'tozero', type: options.logY ? 'log' : 'linear' };

    // Add mean lines as shapes
    if (options.showMean) {
      layout.shapes = [];
      pageData.forEach((pd, i) => {
        let meanVal = pageMeans.get(pd.values);
        if (meanVal === undefined) {
          const values = finiteNumbers(pd.values);
          meanVal = values.length === 0 ? NaN : mean(values);
        }
        if (Number.isNaN(meanVal)) return;
        const color = BasePlot.colorOfPage(pd, layoutEngine, i);
        layout.shapes.push({
          type: 'line',
          x0: meanVal, x1: meanVal, y0: 0, y1: 1,
          yref: 'paper',
          line: { color, width: 2, dash: 'dash' }
        });
      });
    }

    return layout;
  },

  /**
   * `run.signal` (the detailed analysis's job) cancels the worker tasks the
   * plot computes its statistics with; nothing partial is kept.
   */
  async render(pageData, options, container, layoutEngine, run = {}) {
    await ensurePageDensities(pageData, getBandwidthMultiplier(options.bandwidth), run.signal ?? null);
    return PlotFactory.render({ definition: this, pageData, options, container, layoutEngine });
  },

  async update(figure, pageData, options, layoutEngine) {
    await ensurePageDensities(pageData, getBandwidthMultiplier(options.bandwidth));
    return PlotFactory.update({ definition: this, figure, pageData, options, layoutEngine });
  },

  exportCSV(pageData, options) {
    const bandwidthMult = getBandwidthMultiplier(options.bandwidth);
    const rows = [];

    for (const pd of pageData) {
      const { x, y } = pageDensity(pd.values, bandwidthMult);
      if (x.length === 0) continue;

      for (let i = 0; i < x.length; i++) {
        rows.push({ page: pd.pageName, x: x[i].toFixed(4), density: y[i].toFixed(6) });
      }
    }

    return {
      rows,
      columns: ['page', 'x', 'density'],
      metadata: { plotType: 'densityplot', pageCount: pageData.length, bandwidth: options.bandwidth, exportDate: new Date().toISOString() }
    };
  }
};

PlotRegistry.register(densityplotDefinition);
export default densityplotDefinition;

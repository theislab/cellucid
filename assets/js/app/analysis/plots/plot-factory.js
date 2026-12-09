/**
 * Plot Factory for Analysis Module
 *
 * Provides shared infrastructure for building Plotly plots,
 * eliminating ~70% of duplicated code across plot types.
 *
 * This module provides:
 * - Unified render/update pipeline
 * - Trace building helpers for common patterns
 * - Layout configuration utilities
 * - Standard CSV export formats
 * - Axis configuration for distribution plots
 *
 * Plot types can use PlotFactory methods to reduce boilerplate
 * while maintaining flexibility for custom implementations.
 */

import { BasePlot, COMMON_HOVER_STYLE, createMinimalPlotly, getPlotlyConfig } from './plot-base.js';
import { PlotHelpers } from '../core/plugin-contract.js';
import { finiteNumbers, mean, std } from '../shared/number-utils.js';
import { selectSorted } from '../operations/math-utils.js';
import { applyLegendPosition } from '../shared/legend-utils.js';
import { getPlotTheme } from '../shared/plot-theme.js';
import { escapeHtml } from '../../utils/dom-utils.js';
import { plotlyBoxPointRecords } from './plotly-box-statistics.js';
import { POINT_LAYER, plottedWithPoints } from './point-layer.js';
import { fitToSize } from './size-fit.js';
import { textHeight, textWidth } from './text-measure.js';
import { bytesOfHex } from '../../../utils/hex-color.js';
import { isCancellation } from '../../../utils/abort.js';
import { categoryCountsSteps, hasCategoryCounts } from '../shared/category-counts.js';
import { finishEachInSlices } from '../shared/concurrency-utils.js';
import { yieldToMacrotask } from '../../../utils/yield-macrotask.js';

/** A horizontal legend entry: its marker, and the room after its text, in px. */
const LEGEND_ENTRY_CHROME = 46;
/** The smallest plot area a legend above it may leave, in px. */
const LEGEND_MIN_PLOT_HEIGHT = 100;

/** The size a plot is drawn at, in CSS px: its graph div's box. */
function viewportOf(element) {
  return { width: element?.clientWidth ?? 0, height: element?.clientHeight ?? 0 };
}

// Tick-label metrics, in multiples of the tick font size.
//
// Plotly measures text after it draws it; a layout has to decide how many
// labels to ask for before that. These ratios are the conservative estimate the
// fit uses: the plot theme's family (`--font-sans`, Inter) at the analysis tick
// sizes averages a little under 0.6em per character, and a line of tick text occupies about 1.3em.
const TICK_CHARACTER_WIDTH_RATIO = 0.58;
const TICK_LINE_HEIGHT_RATIO = 1.3;
const TICK_LABEL_GAP = 6;

// The fewest labels a thinned categorical axis is drawn with. Below two there
// is no axis left to read: one label names a single band and says nothing about
// how far the categories extend, which reads as a broken plot rather than as a
// crowded one. See `fitCategoricalTickLabels` for why two always have room.
const MIN_ANCHORED_TICK_LABELS = 2;

// =============================================================================
// PLOT REGISTRY
// =============================================================================

export { PlotRegistry } from '../shared/plot-registry-utils.js';

// =============================================================================
// CORE PLOT FACTORY
// =============================================================================

/**
 * PlotFactory - Shared plot rendering infrastructure
 *
 * Eliminates duplicated code across plot types by providing:
 * 1. Standard render/update pipelines
 * 2. Trace building helpers
 * 3. Layout configuration utilities
 * 4. CSV export templates
 */
export class PlotFactory {

  // ===========================================================================
  // RENDER PIPELINE
  // ===========================================================================

  /**
   * Count the labels of a categorical plot's pages before its draw
   * (`countsCategories` on its definition: the bar, pie and heatmap plots), in
   * slices of the page's thread, so the draw reads kept counts
   * (`shared/category-counts.js`). A page the data layer published comes with
   * its counts; one made otherwise (a picture's own pages) is counted here
   * once, and never in the draw's frame.
   *
   * @param {Object} definition
   * @param {Object[]} pageData
   */
  static async countCategoriesBeforeDraw(definition, pageData) {
    if (definition.countsCategories !== true || !Array.isArray(pageData)) return;
    const uncounted = [...new Set(pageData.map(page => page?.values)
      .filter(values => values != null && typeof values.length === 'number' && !hasCategoryCounts(values)))];
    if (uncounted.length > 0) await finishEachInSlices(uncounted, categoryCountsSteps, { isDone: hasCategoryCounts });
  }

  /**
   * Give a plot the margins Plotly's automatic margins come to, before its
   * draw. Plotly finds the room its axes' labels and its legend push for
   * only once it has drawn the whole plot, and then draws it all again in
   * those margins: a plot of many traces (the composition bars' cell types)
   * spends most of its draw on the second pass, and so does the copy an image
   * is taken of. A plot type whose draw is that heavy gives a light figure of
   * the same axes (`marginFigure` on its definition: a trace or two, no
   * legend); it is drawn off the page at the plot's size and its margins are
   * the plot's (the top the larger of the two, for the legend above). The
   * plot then draws once, in the margins it would have come to: the same
   * picture. Were the light figure's margins short of the plot's, Plotly
   * would still push them out and draw again, as it does without them.
   *
   * @param {Object} Plotly
   * @param {Object} definition
   * @param {Object[]} traces
   * @param {Object} layout - Given its margins
   * @param {{width: number, height: number}} viewport
   * @param {Object} config
   */
  static async settleMargins(Plotly, definition, traces, layout, viewport, config) {
    if (typeof definition.marginFigure !== 'function' || !(viewport.width > 0) || !(viewport.height > 0)) return;
    const light = definition.marginFigure(traces, layout);
    if (light === null) return;
    const host = document.createElement('div');
    host.style.cssText = `position: fixed; left: -100000px; top: 0; width: ${viewport.width}px; height: ${viewport.height}px; contain: strict;`;
    host.setAttribute('aria-hidden', 'true');
    document.body.append(host);
    try {
      await Plotly.newPlot(host, light.traces, { ...layout, showlegend: false, ...light.layout }, config);
      const { l, r, t, b } = host._fullLayout._size;
      layout.margin = { ...layout.margin, l, r, b, t: Math.max(layout.margin?.t ?? 0, t) };
    } finally {
      Plotly.purge(host);
      host.remove();
    }
    // The light figure's draw is a task of its own, the plot's another.
    await yieldToMacrotask();
  }

  /**
   * Standard render pipeline for all plot types
   *
   * Usage:
   * ```
   * async render(pageData, options, container, layoutEngine) {
   *   return PlotFactory.render({
   *     definition: this,
   *     pageData, options, container, layoutEngine
   *   });
   * }
   * ```
   *
   * @param {Object} config - Render configuration
   * @param {Object} config.definition - Plot definition with buildTraces/buildLayout
   * @param {Object[]} config.pageData - Page data array
   * @param {Object} config.options - Plot options
   * @param {HTMLElement} config.container - Container element
   * @param {Object} [config.layoutEngine] - Layout engine instance
   * @returns {Promise<Object>} Plotly figure reference
   */
  static async render({ definition, pageData, options, container, layoutEngine }) {
    await PlotFactory.countCategoriesBeforeDraw(definition, pageData);
    // A plot type may lay itself out for the size it is drawn at (`viewport`),
    // and is laid out again whenever that size changes (`size-fit.js`).
    const viewport = viewportOf(container);
    const traces = definition.buildTraces(pageData, options, layoutEngine, viewport);
    const layout = PlotFactory.layoutForTraces(definition, traces, pageData, options, layoutEngine, viewport);
    // A plot whose every category must be named (a dot plot's genes and
    // groups) sizes its own labels instead (`fitTickLabels: false`).
    if (definition.fitTickLabels !== false) PlotFactory.fitCategoricalTickLabels(layout, traces, container);
    applyLegendPosition(layout, options?.legendPosition);
    PlotFactory.fitLegendAbove(layout, traces, viewport, options?.legendPosition);
    const config = getPlotlyConfig();
    // The figure is built in one task and drawn in the next: a large one (a dot plot of many groups and genes, with
    // their hover texts) and its draw would otherwise hold the page's thread as one.
    await yieldToMacrotask();

    let figure;
    try {
      const Plotly = await createMinimalPlotly();
      await PlotFactory.settleMargins(Plotly, definition, traces, layout, viewport, config);
      figure = await plottedWithPoints(container, () => Plotly.newPlot(container, traces, layout, config));
    } catch (err) {
      // A cancellation (the page left while Plotly loaded) is no failure: it is passed on as it is.
      if (isCancellation(err)) throw err;
      console.error(`[${definition.id}] Render error:`, err);
      throw new Error(`Failed to render ${definition.name}: ${err.message}`);
    }
    return fitToSize(figure, () => PlotFactory.update({ definition, figure, pageData, options, layoutEngine }));
  }

  /**
   * Standard update pipeline
   *
   * @param {Object} config - Update configuration
   * @param {Object} config.definition - Plot definition
   * @param {Object} config.figure - Existing Plotly figure
   * @param {Object[]} config.pageData - Page data array
   * @param {Object} config.options - Plot options
   * @param {Object} [config.layoutEngine] - Layout engine instance
   * @returns {Promise<Object>} Updated Plotly figure
  */
  static async update({ definition, figure, pageData, options, layoutEngine }) {
    await PlotFactory.countCategoriesBeforeDraw(definition, pageData);
    const viewport = viewportOf(figure);
    const traces = definition.buildTraces(pageData, options, layoutEngine, viewport);
    const layout = PlotFactory.layoutForTraces(definition, traces, pageData, options, layoutEngine, viewport);
    if (definition.fitTickLabels !== false) PlotFactory.fitCategoricalTickLabels(layout, traces, figure);
    applyLegendPosition(layout, options?.legendPosition);
    PlotFactory.fitLegendAbove(layout, traces, viewport, options?.legendPosition);
    const Plotly = await createMinimalPlotly();
    const config = getPlotlyConfig();
    await PlotFactory.settleMargins(Plotly, definition, traces, layout, viewport, config);

    // Plotly.react can render blank when switching trace types (notably between
    // WebGL and non-WebGL heatmaps). Select a clean render before execution when
    // the trace types differ.
    const existingTraces = Array.isArray(figure?.data) ? figure.data : null;
    const nextTraces = Array.isArray(traces) ? traces : null;

    let mustFullRender = false;
    if (existingTraces && nextTraces) {
      const n = Math.min(existingTraces.length, nextTraces.length);
      for (let i = 0; i < n; i++) {
        const prevType = existingTraces[i]?.type;
        const nextType = nextTraces[i]?.type;
        if (prevType && nextType && prevType !== nextType) {
          mustFullRender = true;
          break;
        }
      }
    }

    fitToSize(figure, () => PlotFactory.update({ definition, figure, pageData, options, layoutEngine }));
    if (mustFullRender) {
      if (typeof Plotly.purge !== 'function') {
        throw new Error('Plotly.purge is required when the trace type changes');
      }
      Plotly.purge(figure);
      return plottedWithPoints(figure, () => Plotly.newPlot(figure, traces, layout, config));
    }

    return plottedWithPoints(figure, () => Plotly.react(figure, traces, layout, config));
  }

  // ===========================================================================
  // LEGEND FITTING
  // ===========================================================================

  /**
   * Make room for the automatic legend above the plot, or leave it out.
   *
   * The base layout draws the legend as rows above the plot area, in a top
   * margin of fixed height; entries that wrap to more rows than the margin
   * holds would be drawn over the plot's axis labels. The rows are counted from
   * the measured entries at the drawn width and the margin is made their
   * height; when that would squeeze the plot below `LEGEND_MIN_PLOT_HEIGHT`,
   * the legend is left out of the automatic placement (as the volcano
   * plot's is), and choosing a position still shows it.
   *
   * @param {Object} layout - Mutated in place
   * @param {Object[]} traces
   * @param {{width: number, height: number}} viewport
   * @param {string|undefined|null} legendPosition
   */
  static fitLegendAbove(layout, traces, viewport, legendPosition) {
    const legend = layout?.legend;
    if (
      (legendPosition ?? 'auto') !== 'auto' ||
      layout.showlegend === false ||
      legend?.orientation !== 'h' ||
      !(legend.y >= 1) ||
      !(viewport.width > 0) || !(viewport.height > 0) ||
      !Array.isArray(traces)
    ) {
      return layout;
    }
    const names = traces
      .filter(trace => trace?.showlegend !== false && typeof trace?.name === 'string' && trace.name.length > 0)
      .map(trace => trace.name);
    if (names.length === 0) return layout;
    const font = {
      size: legend.font?.size ?? getPlotTheme().legendFontSize,
      family: legend.font?.family ?? layout.font?.family ?? getPlotTheme().fontFamily
    };
    const margin = layout.margin ?? {};
    const available = viewport.width - (margin.l ?? 0) - (margin.r ?? 0);
    let rows = 1;
    let used = 0;
    for (const name of names) {
      const entry = textWidth(name, font) + LEGEND_ENTRY_CHROME;
      if (used > 0 && used + entry > available) {
        rows++;
        used = 0;
      }
      used += entry;
    }
    const legendHeight = Math.ceil(rows * Math.max(19, textHeight(1, font.size) + 6)) + 8;
    const top = Math.max(margin.t ?? 0, legendHeight + 8);
    if (viewport.height - top - (margin.b ?? 0) < LEGEND_MIN_PLOT_HEIGHT) {
      layout.showlegend = false;
    } else {
      layout.margin = { ...margin, t: top };
    }
    return layout;
  }

  // ===========================================================================
  // TICK LABEL FITTING
  // ===========================================================================

  /**
   * Thin categorical tick labels to the number the rendered box can show.
   *
   * A category axis draws every category it is given, however many there are
   * and however wide the box is. The same names overlap in a narrow box and
   * not in a wide one (measured through the real renderer:
   * 37_decisions_analysis.md) — so the crowding is a property of the drawn
   * box, and it is a defect rather than a limit, because a box that cannot
   * show eighteen labels can still show six of them legibly. Rotation does not solve it:
   * `tickangle: -45` changes the direction labels collide in, not whether they
   * do.
   *
   * How many labels fit is a property of the drawn box, not of the data, so the
   * decision belongs here — in the pipeline that holds the sized container —
   * rather than in `buildLayout`, which never sees it. Labels are dropped, never
   * rewritten, so the ones that remain still name real categories; the first and
   * the last are always kept so the axis stays anchored at both ends.
   *
   * Anchoring both ends outranks the capacity when the two disagree, which they
   * do at the narrow end of the range: an axis one category short of the
   * rotation threshold in `configureCategoricalAxes` stays upright, and its
   * longest name can need a slot wider than half the sidebar's box — a
   * capacity of one, which cannot anchor two ends. Two is drawn instead, and
   * the geometry is why that is free rather than a compromise: the capacity
   * tiles slots of the widest label across the whole axis, while the thinner
   * draws at category positions, so a pair at the ends of an n-band axis sits
   * (n−1)/n of the box apart, far more than two short names need to clear each
   * other (worked example: 37_decisions_analysis.md). Only a box narrower than
   * one label can still collide, and that box has no readable outcome to
   * choose between.
   *
   * A container without a measurable box (a test double, or a host not yet in
   * the document) leaves the layout exactly as the plot type built it.
   *
   * @param {Object} layout - Plotly layout, mutated in place.
   * @param {Object[]} traces - The traces about to be drawn.
   * @param {HTMLElement} container - The sized host Plotly will draw into.
   * @returns {Object} The same layout reference.
   */
  static fitCategoricalTickLabels(layout, traces, container) {
    const width = container?.clientWidth;
    const height = container?.clientHeight;
    if (
      !Number.isFinite(width) || width <= 0 ||
      !Number.isFinite(height) || height <= 0 ||
      layout === null || typeof layout !== 'object' ||
      !Array.isArray(traces)
    ) {
      return layout;
    }

    const theme = getPlotTheme();
    const margin = (layout.margin !== null && typeof layout.margin === 'object')
      ? layout.margin
      : {};
    const marginOf = key => (
      Number.isFinite(margin[key]) ? margin[key] : 0
    );

    for (const [axisKey, coordinate] of [['xaxis', 'x'], ['yaxis', 'y']]) {
      const axis = layout[axisKey];
      if (axis === null || typeof axis !== 'object') continue;
      if (axis.visible === false || axis.showticklabels === false) continue;

      const ticks = PlotFactory.categoricalAxisTicks(traces, coordinate, axis);
      if (ticks === null) continue;
      const labels = ticks.values;

      const fontSize = Number.isFinite(axis.tickfont?.size)
        ? axis.tickfont.size
        : theme.tickFontSize;
      const capacity = axisKey === 'xaxis'
        ? PlotFactory.horizontalTickCapacity({
          available: width - marginOf('l') - marginOf('r'),
          labels,
          fontSize,
          tickangle: axis.tickangle
        })
        : PlotFactory.verticalTickCapacity({
          available: height - marginOf('t') - marginOf('b'),
          fontSize
        });

      const drawn = Math.max(MIN_ANCHORED_TICK_LABELS, capacity);
      if (labels.length <= drawn) continue;

      const kept = PlotFactory.spreadTickIndices(labels.length, drawn);
      axis.tickmode = 'array';
      // `tickvals` addresses category coordinates and must stay exactly the
      // strings the trace publishes; `ticktext` is what is drawn, and an axis
      // that already shortened its own labels keeps those shortened forms. Both
      // arrays are thinned by the same indices so they cannot fall out of step.
      axis.tickvals = kept.map(index => ticks.values[index]);
      axis.ticktext = kept.map(index => ticks.text[index]);
    }

    return layout;
  }

  /**
   * The category coordinates an axis will draw, with the text drawn for each.
   *
   * Bar and heatmap traces publish one entry per category; box and violin
   * traces publish one per observation, so repeats are collapsed. An axis that
   * already selected its own ticks is answered with that selection — values and
   * displayed text both — so a label it deliberately shortened stays shortened
   * when this thins the selection further; one in an order of its own
   * (`categoryarray`) with its categories in that order.
   *
   * @param {Object[]} traces
   * @param {'x'|'y'} coordinate
   * @param {Object} axis
   * @returns {{values: string[], text: string[]}|null} Null when not categorical.
   */
  static categoricalAxisTicks(traces, coordinate, axis) {
    if (axis.tickmode === 'array') {
      const values = axis.tickvals;
      const text = axis.ticktext;
      if (
        !Array.isArray(values) ||
        !values.every(value => typeof value === 'string') ||
        !Array.isArray(text) ||
        text.length !== values.length
      ) {
        return null;
      }
      return { values, text };
    }
    // An axis in an order of its own (`categoryarray`) is drawn in that order, not the traces'.
    if (axis.categoryorder === 'array' && Array.isArray(axis.categoryarray) && axis.categoryarray.every(value => typeof value === 'string')) {
      return { values: axis.categoryarray, text: axis.categoryarray };
    }

    let best = null;
    for (const trace of traces) {
      const values = trace?.[coordinate];
      if (!Array.isArray(values) || values.length === 0) continue;
      if (!values.every(value => typeof value === 'string')) continue;
      const distinct = [...new Set(values)];
      if (best === null || distinct.length > best.length) best = distinct;
    }
    return best === null ? null : { values: best, text: best };
  }

  /**
   * How many labels fit along a horizontal axis.
   *
   * Upright labels need their own width plus a gap. Rotated ones need enough
   * spacing that the perpendicular distance between neighbors clears a line of
   * text — `spacing × sin(angle)` — which is why rotating buys room but does not
   * make the axis unbounded.
   *
   * @param {{available: number, labels: string[], fontSize: number, tickangle: number|undefined}} config
   * @returns {number} At least one.
   */
  static horizontalTickCapacity({ available, labels, fontSize, tickangle }) {
    const characterWidth = fontSize * TICK_CHARACTER_WIDTH_RATIO;
    const lineHeight = fontSize * TICK_LINE_HEIGHT_RATIO;
    const angle = Number.isFinite(tickangle) ? Math.abs(tickangle) % 180 : 0;
    const spacing = angle === 0
      ? (Math.max(...labels.map(label => label.length)) * characterWidth) +
        TICK_LABEL_GAP
      : (lineHeight / Math.sin(angle * Math.PI / 180)) + TICK_LABEL_GAP;
    return Math.max(1, Math.floor(available / spacing));
  }

  /**
   * How many labels fit down a vertical axis. Vertical tick text is upright, so
   * one line of text plus a gap is the whole budget.
   *
   * @param {{available: number, fontSize: number}} config
   * @returns {number} At least one.
   */
  static verticalTickCapacity({ available, fontSize }) {
    const spacing = (fontSize * TICK_LINE_HEIGHT_RATIO) + TICK_LABEL_GAP;
    return Math.max(1, Math.floor(available / spacing));
  }

  /**
   * The categories of an axis of `length` to label when `count` labels fit
   * along it: as many as can be kept, at most `count`, first and last
   * included, evenly spread, and no two closer than the spacing `count`
   * labels take (`length / count` categories: the axis's width over the
   * labels that fit it, in category bands).
   *
   * The gaps are whole categories, so they are a whole step at least that
   * spacing: a fractional step rounded would leave gaps of one category
   * between some pairs (50 categories with room for 28 labels: a step of
   * 1.81 rounds to gaps of 1 and 2), and those labels, half as far apart as
   * the room each needs, overlap. With that step the first and last are kept
   * and the others spread between them, every gap that step or one more.
   * Stepping from zero alone would leave the far end of the axis unlabeled,
   * and appending the last index to a stepped run puts two labels next to
   * each other.
   *
   * A request for a single index cannot include both ends, so it answers with
   * the first and nothing else. `fitCategoricalTickLabels` never asks for fewer
   * than `MIN_ANCHORED_TICK_LABELS`, exactly so that an axis is never left with
   * one end named and the other silent.
   *
   * @param {number} length
   * @param {number} count
   * @returns {number[]}
   */
  static spreadTickIndices(length, count) {
    if (count <= 1) return [0];
    if (count >= length) return Array.from({ length }, (_, index) => index);
    const step = Math.ceil(length / count);
    const kept = Math.floor((length - 1) / step) + 1;
    const indices = new Array(kept);
    for (let i = 0; i < kept; i++) indices[i] = Math.round((i * (length - 1)) / (kept - 1));
    return indices;
  }

  /**
   * The layout a set of traces should be drawn with.
   *
   * Degenerate input - a page with no finite values, or fewer points than the
   * plot needs (a violin needs two) - makes every trace builder return null.
   * Drawing the normal layout then leaves bare axes around nothing, which reads
   * as a broken plot rather than as "there is nothing to show". Say so instead.
   *
   * @param {Object} definition
   * @param {Object[]} traces
   * @param {Object[]} pageData
   * @param {Object} options
   * @param {Object} [layoutEngine]
   * @param {Object} [viewport]
   * @returns {Object} Plotly layout object
   */
  static layoutForTraces(definition, traces, pageData, options, layoutEngine, viewport) {
    if (Array.isArray(traces) && traces.length === 0) {
      return PlotFactory.createEmptyStateLayout('No values to plot');
    }
    return definition.buildLayout(pageData, options, layoutEngine, viewport);
  }

  // ===========================================================================
  // TRACE BUILDING HELPERS
  // ===========================================================================

  /**
   * Create traces array by iterating over pageData with standard processing
   *
   * This is the most common pattern - loop over pages, get color and filtered values,
   * then call a trace builder function.
   *
   * @param {Object} config - Configuration
   * @param {Object[]} config.pageData - Page data array
   * @param {Object} config.options - Plot options
   * @param {Object} config.layoutEngine - Layout engine instance
   * @param {Function} config.traceBuilder - (pd, color, index, options) => trace object or null
   * @param {boolean} [config.filterNumeric=true] - Whether to pre-filter numeric values
   * @param {number} [config.minValues=0] - Minimum values required (0 = allow empty)
   * @returns {Object[]} Array of Plotly trace objects
   */
  static createTraces({ pageData, options, layoutEngine, traceBuilder, filterNumeric = false, minValues = 0 }) {
    const traces = [];

    for (let i = 0; i < pageData.length; i++) {
      const pd = pageData[i];
      const color = BasePlot.colorOfPage(pd, layoutEngine, i);

      // Optionally pre-filter to finite values. A page whose values are all
      // finite is passed through as is — typed, not copied into a boxed
      // array — and a builder that hands values to Plotly converts them there.
      let values = pd.values;
      if (filterNumeric) {
        values = finiteNumbers(pd.values);
        if (values.length < minValues) continue;
      }

      // Call the custom trace builder
      const trace = traceBuilder(
        { ...pd, values },
        color,
        i,
        options
      );

      if (trace) {
        // Handle trace or array of traces
        if (Array.isArray(trace)) {
          traces.push(...trace);
        } else {
          traces.push(trace);
        }
      }
    }

    return traces;
  }

  /**
   * Build a distribution trace (box, violin) from its page's precomputed box
   * calc.
   *
   * Plotly is handed the calcdata entry its raw-value box calc would build from
   * the values (`_precomputedBox`; plotly-box-statistics.js and the header of
   * assets/external/plotly.min.js), so its calc never runs over the values in
   * the draw's task: the same box, whiskers, notches, mean, hover rows and
   * autorange for every option, with the records of only the points drawn. A
   * violin also carries the density Plotly would sum at its grid
   * (`_precomputedKDE`, plotly-violin-density.js). The values ride as one array
   * in Plotly's own order, at the page's name stated once (`x0`/`y0`), which
   * is what the bundle checks the entry against.
   *
   * @param {Object} config - Configuration
   * @param {string} config.type - Plotly trace type ('box', 'violin')
   * @param {Object} config.pd - Page data
   * @param {string} config.color - Page color
   * @param {Object} config.options - Plot options
   * @param {import('./plotly-box-statistics.js').PlotlyBoxCalc} config.boxCalc -
   *   The page's finite values in Plotly's order and the entry its box calc
   *   builds from them
   * @param {{bandwidth: number, count: number, t: Float64Array, v: Float64Array}|null} [config.kde] -
   *   A violin's density at its grid, with the bandwidth and sample size it is
   *   for (null for a violin of one value)
   * @returns {Object} Plotly trace object
   */
  static buildDistributionTrace({ type, pd, color, options, boxCalc, kde = null }) {
    const {
      orientation = 'vertical',
      showPoints = 'outliers',
      jitter = 30,
      markerSize = 4
    } = options;
    if (!(boxCalc?.sorted instanceof Float64Array) || boxCalc.sorted.length === 0) {
      throw new TypeError('A box or violin trace is built from its page\'s box calc');
    }

    const isVertical = orientation === 'vertical';
    const jitterValue = showPoints === 'all' ? jitter / 100 : 0;

    // Page names are user/session supplied. Plotly parses its HTML subset in the
    // legend name and in category axis tick labels, so escape before display.
    const safePageName = escapeHtml(pd.pageName);
    const valueAxis = isVertical ? 'y' : 'x';
    const positionAxis = isVertical ? 'x' : 'y';

    const trace = {
      type,
      name: safePageName,
      [`${positionAxis}0`]: safePageName,
      [valueAxis]: boxCalc.sorted,
      _precomputedBox: {
        sorted: boxCalc.sorted,
        box: boxCalc.box,
        pts: plotlyBoxPointRecords(boxCalc, showPoints)
      },
      marker: {
        color,
        size: markerSize,
        opacity: 0.8,
        line: { width: 0 }
      },
      line: { color, width: 2 },
      fillcolor: color + '25',
      hoverinfo: 'y+name',
      hoverlabel: COMMON_HOVER_STYLE
    };
    if (kde !== null) trace._precomputedKDE = kde;

    if (!isVertical) {
      trace.orientation = 'h';
    }

    // Points are laid out by Plotly and drawn as one image per box or violin
    // (point-layer.js), never as one SVG path per point.
    if (showPoints !== 'none') {
      trace._cellucidPointLayer = POINT_LAYER;
    }

    // Box-specific options
    if (type === 'box') {
      trace.boxpoints = showPoints === 'none' ? false : showPoints;
      trace.jitter = jitterValue;
      trace.pointpos = 0;
      trace.notched = options.notched || false;
      trace.boxmean = options.showMean ? 'sd' : false;
      trace.width = (options.boxWidth || 60) / 100;
    }

    // Violin-specific options
    if (type === 'violin') {
      trace.points = showPoints === 'none' ? false : showPoints;
      trace.jitter = showPoints === 'all' ? 0.1 : 0;
      trace.pointpos = 0;
      trace.side = options.side || 'both';
      trace.spanmode = 'soft';
      trace.meanline = { visible: options.showMeanLine || false };
      trace.box = { visible: options.showBox !== false };
      trace.scalemode = 'count';
      trace.width = (options.violinWidth || 80) / 100;
      trace.fillcolor = color + '60';
    }

    return trace;
  }

  // ===========================================================================
  // LAYOUT CONFIGURATION
  // ===========================================================================

  /**
   * Create base layout with common configuration
   *
   * @param {Object} config - Layout configuration
   * @param {Object[]} config.pageData - Page data array
   * @param {Object} config.options - Plot options
   * @param {Object} [config.custom] - Custom layout properties
   * @returns {Object} Plotly layout object
   */
  static createLayout({ pageData, options, custom = {} }) {
    const layout = BasePlot.createLayout({
      showLegend: (options.showLegend ?? true) && pageData.length > 1,
      ...custom
    });

    return layout;
  }

  /**
   * Configure axes for distribution plots (boxplot, violin, histogram)
   *
   * @param {Object} layout - Plotly layout object (mutated)
   * @param {Object} config - Configuration
   * @param {Object[]} config.pageData - Page data array
   * @param {Object} config.options - Plot options
   * @param {string} [config.valueAxisLabel] - Label for value axis (default from pageData)
   * @returns {Object} Modified layout object
   */
  static configureDistributionAxes(layout, { pageData, options, valueAxisLabel }) {
    const {
      orientation = 'vertical',
      logScale = false,
      showGrid = true
    } = options;

    const variableName = valueAxisLabel === undefined
      ? BasePlot.getValueLabel(pageData)
      : valueAxisLabel;
    if (typeof variableName !== 'string' || variableName.length === 0) {
      throw new TypeError('Distribution axis label must be a non-empty string');
    }
    const theme = getPlotTheme();
    const gridColor = showGrid ? theme.grid : 'transparent';
    const isVertical = orientation === 'vertical';
    // Axis titles are parsed for Plotly's HTML subset; the variable name is an
    // obs/var field name from the dataset, so escape it before display.
    const safeVariableName = escapeHtml(variableName);

    // The pages' axis is of their names, numbers or not: Plotly makes an axis whose names are all numbers a
    // linear one, and the pages would stand at those numbers.
    if (isVertical) {
      layout.xaxis = {
        title: '',
        type: 'category',
        automargin: true,
        showgrid: false
      };
      layout.yaxis = {
        title: safeVariableName,
        zeroline: false,
        type: logScale ? 'log' : 'linear',
        showgrid: showGrid,
        gridcolor: gridColor
      };
    } else {
      layout.xaxis = {
        title: safeVariableName,
        zeroline: false,
        type: logScale ? 'log' : 'linear',
        showgrid: showGrid,
        gridcolor: gridColor
      };
      layout.yaxis = {
        title: '',
        type: 'category',
        automargin: true,
        showgrid: false
      };
      layout.margin = { l: 100, r: 20, t: 30, b: 50 };
    }

    return layout;
  }

  /**
   * Configure axes for histogram plots
   *
   * @param {Object} layout - Plotly layout object (mutated)
   * @param {Object} config - Configuration
   * @param {Object[]} config.pageData - Page data array
   * @param {Object} config.options - Plot options
   * @returns {Object} Modified layout object
   */
  static configureHistogramAxes(layout, { pageData, options }) {
    const { logX = false, logY = false, histnorm = '' } = options;

    // Dataset-supplied field name reaching a markup-parsing axis title.
    const variableName = escapeHtml(BasePlot.getValueLabel(pageData));

    layout.xaxis = {
      title: variableName,
      automargin: true,
      type: logX ? 'log' : 'linear'
    };

    let yLabel = 'Count';
    if (histnorm === 'percent') yLabel = 'Percent';
    else if (histnorm === 'probability') yLabel = 'Probability';
    else if (histnorm === 'density') yLabel = 'Density';

    layout.yaxis = {
      title: yLabel,
      zeroline: true,
      type: logY ? 'log' : 'linear'
    };

    return layout;
  }

  /**
   * Configure axes for categorical bar plots
   *
   * @param {Object} layout - Plotly layout object (mutated)
   * @param {Object} config - Configuration
   * @param {string[]} config.categories - Category names
   * @param {Object} config.options - Plot options
   * @returns {Object} Modified layout object
   */
  static configureCategoricalAxes(layout, { categories, options }) {
    const { orientation = 'vertical', logScale = false, normalize = false } = options;
    const axisLabel = normalize ? 'Percentage (%)' : 'Count';

    // The categories' axis is of their names, numbers or not (clusters "0", "1", …): Plotly makes an axis whose
    // names are all numbers a linear one, and the bars would stand at those numbers, not in their order.
    if (orientation === 'vertical') {
      layout.xaxis = {
        title: '',
        type: 'category',
        tickangle: categories.length > 8 ? -45 : 0,
        automargin: true
      };
      layout.yaxis = {
        title: axisLabel,
        type: logScale ? 'log' : 'linear'
      };
    } else {
      layout.xaxis = {
        title: axisLabel,
        type: logScale ? 'log' : 'linear'
      };
      layout.yaxis = {
        title: '',
        type: 'category',
        automargin: true
      };
      layout.margin = { l: 100, r: 20, t: 30, b: 50 };
    }

    return layout;
  }

  // ===========================================================================
  // CSV EXPORT HELPERS
  // ===========================================================================

  /**
   * Export distribution statistics (for boxplot, violinplot)
   *
   * @param {Object[]} pageData - Page data array
   * @param {Object} [options] - Export options
   * @returns {Object} { rows, columns, metadata }
   */
  static exportDistributionCSV(pageData, options = {}) {
    const rows = [];
    const columns = ['page', 'n', 'min', 'q1', 'median', 'q3', 'max', 'mean', 'std', 'iqr'];

    for (const pd of pageData) {
      const values = finiteNumbers(pd.values);

      if (values.length === 0) {
        rows.push({
          page: pd.pageName,
          n: 0,
          min: null, q1: null, median: null, q3: null, max: null,
          mean: null, std: null, iqr: null
        });
        continue;
      }

      // Every order statistic — the median's two middle positions included —
      // comes from one linear-time selection over the page.
      const n = values.length;
      const middle = Math.floor(n / 2);
      const [minVal, q1, q3, maxVal, lowerMiddle, upperMiddle] = selectSorted(values, [
        0, Math.floor(n * 0.25), Math.floor(n * 0.75), n - 1,
        n % 2 === 0 ? middle - 1 : middle, middle
      ]);
      const medianVal = n % 2 === 0
        ? (lowerMiddle + upperMiddle) / 2
        : upperMiddle;
      const meanVal = mean(values);
      const stdVal = std(values);
      const iqr = q3 - q1;

      rows.push({
        page: pd.pageName,
        n,
        min: minVal.toFixed(4),
        q1: q1.toFixed(4),
        median: medianVal.toFixed(4),
        q3: q3.toFixed(4),
        max: maxVal.toFixed(4),
        mean: meanVal.toFixed(4),
        std: stdVal.toFixed(4),
        iqr: iqr.toFixed(4)
      });
    }

    return {
      rows,
      columns,
      metadata: {
        pageCount: pageData.length,
        variable: pageData.length === 0 ? 'Value' : BasePlot.getValueLabel(pageData),
        exportDate: new Date().toISOString(),
        ...options.metadata
      }
    };
  }

  /**
   * Export categorical counts (for barplot, pieplot)
   *
   * @param {Object[]} pageData - Page data array
   * @param {Object} [options] - Export options
   * @param {string[]} [options.categories] - Sorted category list
   * @returns {Object} { rows, columns, metadata }
   */
  static exportCategoricalCSV(pageData, options = {}) {
    let { categories } = options;

    // If categories not provided, derive from data
    if (!categories) {
      categories = PlotHelpers.sortCategories(
        PlotFactory.mergedCategoryCounts(pageData),
        options.sortBy || 'count'
      );
    }

    const rows = [];
    const columns = ['category'];

    // Add columns for each page
    for (const pd of pageData) {
      columns.push(`${pd.pageName}_count`);
      columns.push(`${pd.pageName}_percent`);
    }

    // Build rows
    for (const category of categories) {
      const row = { category };

      for (const pd of pageData) {
        const counts = PlotHelpers.countCategories(pd.values);
        const count = counts.get(category) || 0;
        const total = pd.cellCount || pd.values.length;
        const percent = total > 0 ? (count / total * 100) : 0;

        row[`${pd.pageName}_count`] = count;
        row[`${pd.pageName}_percent`] = percent.toFixed(2);
      }

      rows.push(row);
    }

    return {
      rows,
      columns,
      metadata: {
        categoryCount: categories.length,
        pageCount: pageData.length,
        exportDate: new Date().toISOString(),
        ...options.metadata
      }
    };
  }

  /**
   * Export histogram bins
   *
   * @param {Object[]} pageData - Page data array
   * @param {Object} options - Options including nbins
   * @returns {Object} { rows, columns, metadata }
   */
  static exportHistogramCSV(pageData, options = {}) {
    const { nbins = 20 } = options;
    const { min: globalMin, max: globalMax } = BasePlot.getGlobalRange(pageData);

    if (!isFinite(globalMin) || !isFinite(globalMax)) {
      return { rows: [], columns: ['bin'], metadata: { error: 'No valid numeric data' } };
    }

    const binSize = (globalMax - globalMin) / nbins;
    const rows = [];
    const columns = ['bin_start', 'bin_end', 'bin_label'];

    // Add columns for each page
    for (const pd of pageData) {
      columns.push(`${pd.pageName}_count`);
      columns.push(`${pd.pageName}_percent`);
    }

    // Compute bins for each page
    const pageBins = new Map();
    for (const pd of pageData) {
      const bins = new Array(nbins).fill(0);
      const numericValues = finiteNumbers(pd.values);

      for (const v of numericValues) {
        let binIdx = Math.floor((v - globalMin) / binSize);
        if (binIdx >= nbins) binIdx = nbins - 1;
        if (binIdx < 0) binIdx = 0;
        bins[binIdx]++;
      }

      pageBins.set(pd.pageName, { bins, total: numericValues.length });
    }

    // Build rows
    for (let i = 0; i < nbins; i++) {
      const binStart = globalMin + i * binSize;
      const binEnd = globalMin + (i + 1) * binSize;

      const row = {
        bin_start: binStart.toFixed(4),
        bin_end: binEnd.toFixed(4),
        bin_label: `${binStart.toFixed(2)} - ${binEnd.toFixed(2)}`
      };

      for (const pd of pageData) {
        const { bins, total } = pageBins.get(pd.pageName);
        const count = bins[i];
        const percent = total > 0 ? (count / total * 100) : 0;

        row[`${pd.pageName}_count`] = count;
        row[`${pd.pageName}_percent`] = percent.toFixed(2);
      }

      rows.push(row);
    }

    return {
      rows,
      columns,
      metadata: {
        plotType: 'histogram',
        binCount: nbins,
        binSize,
        globalMin,
        globalMax,
        pageCount: pageData.length,
        exportDate: new Date().toISOString()
      }
    };
  }

  // ===========================================================================
  // UTILITY FUNCTIONS
  // ===========================================================================

  /**
   * Get sorted categories from page data
   *
   * @param {Object[]} pageData - Page data array
   * @param {string} [sortBy='count'] - Sort method
   * @returns {string[]} Sorted category array
   */
  static getSortedCategories(pageData, sortBy = 'count') {
    return PlotHelpers.sortCategories(PlotFactory.mergedCategoryCounts(pageData), sortBy);
  }

  /**
   * Category counts over every page, in first-occurrence order across the
   * pages — merged from each page's counts, so no value is read twice.
   *
   * @param {Object[]} pageData - Page data array
   * @returns {Map<string, number>}
   */
  static mergedCategoryCounts(pageData) {
    const globalCounts = new Map();
    for (const pd of pageData) {
      for (const [value, count] of PlotHelpers.countCategories(pd.values)) {
        globalCounts.set(value, (globalCounts.get(value) || 0) + count);
      }
    }
    return globalCounts;
  }

  /**
   * Convert hex color to rgba
   *
   * @param {string} hex - Hex color string
   * @param {number} alpha - Alpha value (0-1)
   * @returns {string} RGBA color string
   */
  static hexToRgba(hex, alpha) {
    const [r, g, b] = bytesOfHex(hex) ?? [100, 100, 100];
    return `rgba(${r},${g},${b},${alpha})`;
  }

  /**
   * Create an empty state layout
   *
   * @param {string} message - Message to display
   * @returns {Object} Layout with annotation
   */
  static createEmptyStateLayout(message) {
    const theme = getPlotTheme();
    const layout = BasePlot.createLayout({ showLegend: false });
    // Axes over no data are misread as a broken plot, and the sidebar preview
    // is only ~200px wide, so the message has to fit at the theme's own body
    // size rather than at a larger hard-coded one.
    layout.xaxis = { visible: false };
    layout.yaxis = { visible: false };
    layout.margin = { l: 8, r: 8, t: 8, b: 8 };
    layout.annotations = [{
      text: message,
      x: 0.5,
      y: 0.5,
      xref: 'paper',
      yref: 'paper',
      xanchor: 'center',
      yanchor: 'middle',
      showarrow: false,
      font: {
        family: theme.fontFamily,
        size: theme.fontSize,
        color: theme.textMuted
      }
    }];
    return layout;
  }
}

// =============================================================================
// EXPORTS
// =============================================================================

// Re-export commonly used items for convenience
export { BasePlot, COMMON_HOVER_STYLE, createMinimalPlotly, getPlotlyConfig, PlotHelpers };

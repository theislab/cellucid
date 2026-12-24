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

import { BasePlot, hoverStyle } from './plot-base.js';
import { createMinimalPlotly, getPlotlyConfig } from './plotly-loader.js';
import { PlotHelpers } from '../core/plugin-contract.js';
import { finiteNumbers, mean, std } from '../shared/number-utils.js';
import { selectSorted } from '../operations/math-utils.js';
import { applyLegendPosition } from '../shared/legend-utils.js';
import { getPlotTheme, inThemeOf } from '../shared/plot-theme.js';
import { plotCategoryKey } from './category-key.js';
import { escapeHtml, unescapeHtml } from '../../utils/dom-utils.js';
import { namesWithin } from './text-measure.js';
import { plotlyFindBin } from './plotly-histogram-bins.js';
import { POINT_LAYER, plottedWithPoints } from './point-layer.js';
import { SAMPLES_AS_SHAPES, pointsOfPage } from './sample-points.js';
import { onPlot } from './plot-calls.js';
import { fitToSize } from './size-fit.js';
import { keepView } from './plot-view.js';
import { boxOfPlot, nameAxes, titleOver, withSubtitle } from './plot-names.js';
import { fitLegendAbove } from './legend-room.js';
import { drawnWithTitlesWithin, titlesOf } from './axis-titles.js';
import { withAlpha } from '../shared/color-utils.js';
import { ContractError } from '../../../utils/errors.js';
import { formatCount } from '../../../utils/format-units.js';
import { isCancellation } from '../../../utils/abort.js';
import { categoryCountsSteps, hasCategoryCounts } from '../shared/category-counts.js';
import { finishEachInSlices } from '../shared/concurrency-utils.js';
import { yieldToMacrotask } from '../../../utils/yield-macrotask.js';

/** The margin above a plot whose axis names its marks: half a line of its topmost tick, in px. */
const NO_LEGEND_TOP = 12;

/** How much of its color a box is filled with, and a violin: the line, the median and the points are read over it. */
const BOX_FILL = 0x25 / 0xff;
const VIOLIN_FILL = 0x60 / 0xff;

/** How far from the middle of a violin of two halves its points begin, of a half's width: a point is read as its own half's. */
const HALF_POINTS_FROM = 0.1;
/**
 * What Plotly leaves between a label that pushes a margin out and the
 * figure's edge, in px: this, or the narrowest margin the figure was given
 * where that is less (`Plots.autoMargin`).
 */
export const LABEL_PAD = 12;

/**
 * A layout whose axes' titles are in the theme's font: an axis a plot type
 * makes with its title's words only would have them a fifth larger than the
 * rest of its text, as Plotly draws a title it is told no size of.
 *
 * @param {Object} layout - Mutated in place
 */
function withTitleFonts(layout) {
  const { titleFontSize: size, text: color } = getPlotTheme();
  for (const [key, axis] of Object.entries(layout)) {
    if (!/^[xy]axis\d*$/.test(key) || !axis?.title) continue;
    const title = typeof axis.title === 'string' ? { text: axis.title } : axis.title;
    axis.title = { ...title, font: { size, color, ...title.font } };
  }
  return layout;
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
/** Between the lines of two turned names: what the tick labels beside the plot, drawn at any width, take from the axis. */
const TURNED_LABEL_GAP = 2;
/** The most of the plot's height (its width, for names beside it) the names of an axis take from the marks. */
export const NAMES_SHARE = 0.4;

// The fewest labels a thinned categorical axis is drawn with. Below two there
// is no axis left to read: one label names a single band and says nothing about
// how far the categories extend, which reads as a broken plot rather than as a
// crowded one. See `fitCategoricalTickLabels` for why two always have room.
const MIN_ANCHORED_TICK_LABELS = 2;

// =============================================================================
// CORE PLOT FACTORY
// =============================================================================

/** What is written over each plot's marks, drawn for the series its legend shows now. @type {WeakMap<HTMLElement, () => Promise<void>>} */
const writtenAgain = new WeakMap();

/** Follow a drawn plot's legend: a series switched off or on moves the others, and what is written over them goes with them. */
function followLegend(figure) {
  figure.on?.('plotly_restyle', () => {
    // A call on the plot of its own (`plot-calls.js`), after the one that switched the series.
    void onPlot(figure, async () => { await writtenAgain.get(figure)?.(); }).catch(error => {
      console.error('[plot-factory] What is written over the marks could not follow the legend:', error);
    });
  });
}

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
   * is taken of. A plot type whose draw is that heavy, or that writes marks
   * of so many px over its plot area (`sample-brackets.js`), gives a light
   * figure of the same axes (`marginFigure` on its definition: no legend, and
   * of each trace no more than its ends; null for none); it is drawn off the page at the plot's size and its margins are
   * the plot's (the top the larger of the two, for the legend above, whose
   * rows are counted again in the width they leave), and so are its axes'
   * titles, broken where they ran past it (`axis-titles.js`).
   * The plot then draws once, in the margins it would have come to: the same
   * picture. Were the light figure's margins short of the plot's, Plotly
   * would still push them out and draw again, as it does without them: so a
   * type with a light figure starts from margins of `LABEL_PAD` or more, or
   * the plot's labels are padded by more than the light figure's were.
   *
   * @param {Object} Plotly
   * @param {Object} definition
   * @param {Object[]} traces
   * @param {Object} layout - Given its margins and titles
   * @param {{width: number, height: number}} viewport
   * @param {Object} config
   * @param {{element: HTMLElement, pageData: any, options: Object, bare: number}} plot - The element it is drawn in,
   *   what it is drawn of and with, and the room above it without a legend
   */
  static async settleMargins(Plotly, definition, traces, layout, viewport, config, { element, pageData, options, bare }) {
    if (typeof definition.marginFigure !== 'function' || !(viewport.width > 0) || !(viewport.height > 0)) return;
    const light = definition.marginFigure(traces, { pageData, options });
    if (light === null) return;
    const host = document.createElement('div');
    host.style.cssText = `position: fixed; left: -100000px; top: 0; width: ${viewport.width}px; height: ${viewport.height}px; contain: strict;`;
    host.setAttribute('aria-hidden', 'true');
    document.body.append(host);
    try {
      const titles = titlesOf(layout);
      await drawnWithTitlesWithin(Plotly, host, titles, () => (
        Plotly.newPlot(host, light.traces, { ...layout, showlegend: false, ...light.layout }, config)
      ));
      for (const axis of Object.keys(titles)) layout[axis] = { ...layout[axis], title: host.layout[axis].title };
      const { l, r, t, b } = host._fullLayout._size;
      layout.margin = { ...layout.margin, l, r, b, t: Math.max(layout.margin?.t ?? 0, t) };
      inThemeOf(element, () => fitLegendAbove(layout, traces, viewport, options?.legendPosition, bare));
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
  static render({ definition, pageData, options, container, layoutEngine }) {
    // Built and drawn as one call on the plot (`plot-calls.js`), at the size the container has then. What a resize
    // lays out again is the draw asked last, from when it is asked, as for `update`.
    const drawn = onPlot(container, () => PlotFactory.drawNew({ definition, pageData, options, container, layoutEngine }));
    fitToSize(container, () => PlotFactory.update({ definition, figure: container, pageData, options, layoutEngine }));
    return drawn;
  }

  /**
   * A plot's traces and layout for the element it is drawn in: at its size, less what the title written on it takes
   * (`plot-names.js`), and in its theme.
   *
   * @returns {{traces: Object[], layout: Object, config: Object, viewport: {width: number, height: number, onPaper: boolean}, bare: number}}
   *   `viewport`: the box under the title; `bare`: the room above the plot without a legend
   */
  static built({ definition, pageData, options, element, layoutEngine }) {
    return inThemeOf(element, () => {
      // A plot type may lay itself out for the size it is drawn at (`viewport`),
      // and is laid out again whenever that size changes (`size-fit.js`).
      const viewport = boxOfPlot(element, withSubtitle(definition, pageData, options));
      const traces = definition.buildTraces(pageData, options, layoutEngine, viewport);
      const layout = PlotFactory.layoutForTraces(definition, traces, pageData, options, layoutEngine, viewport);
      nameAxes(layout, definition, options, pageData);
      // A plot whose every category must be named (a dot plot's genes and
      // groups) sizes its own labels instead (`fitTickLabels`).
      if (definition.fitTickLabels?.(pageData, options) !== false) PlotFactory.fitCategoricalTickLabels(layout, traces, viewport);
      applyLegendPosition(layout, options?.legendPosition);
      const bare = layout.margin?.t ?? 0;
      fitLegendAbove(layout, traces, viewport, options?.legendPosition);
      return { traces, layout, config: getPlotlyConfig(), viewport, bare };
    });
  }

  /**
   * The last done to a layout, once its margins and the series its legend shows are known: what the plot type writes
   * over its marks (`finishLayout` of its definition, false for nothing), and the title over it all.
   */
  static finishOver({ definition, pageData, options, traces, layout, viewport, element }) {
    const margin = { ...layout.margin };
    if (definition.finishLayout?.(layout, { pageData, options, traces, viewport }) === true) {
      writtenAgain.set(element, async () => {
        const next = { ...element.layout, margin };
        inThemeOf(element, () => definition.finishLayout(next, { pageData, options, traces: element.data, viewport }));
        const Plotly = await createMinimalPlotly();
        await Plotly.relayout(element, { shapes: next.shapes, annotations: next.annotations, 'xaxis.domain': next.xaxis.domain, 'yaxis.domain': next.yaxis.domain });
      });
    } else writtenAgain.delete(element);
    titleOver(layout, withSubtitle(definition, pageData, options), element);
  }

  /** `render`'s work, made as one call on the container, which the render slot makes new for each drawing. */
  static async drawNew({ definition, pageData, options, container, layoutEngine }) {
    await PlotFactory.countCategoriesBeforeDraw(definition, pageData);
    const { traces, layout, config, viewport, bare } = PlotFactory.built({ definition, pageData, options, element: container, layoutEngine });
    // The figure is built in one task and drawn in the next: a large one (a dot plot of many groups and genes, with
    // their hover texts) and its draw would otherwise hold the page's thread as one.
    await yieldToMacrotask();

    let figure;
    try {
      const Plotly = await createMinimalPlotly();
      await PlotFactory.settleMargins(Plotly, definition, traces, layout, viewport, config, { element: container, pageData, options, bare });
      inThemeOf(container, () => PlotFactory.finishOver({ definition, pageData, options, traces, layout, viewport, element: container }));
      figure = await plottedWithPoints(container, () => drawnWithTitlesWithin(Plotly, container, titlesOf(layout), () => Plotly.newPlot(container, traces, layout, config)));
    } catch (err) {
      // A cancellation (the page left while Plotly loaded) is no failure: it is passed on as it is.
      if (isCancellation(err)) throw err;
      console.error(`[${definition.id}] Render error:`, err);
      throw Object.assign(new Error(`Failed to render ${definition.name}: ${err.message}`, { cause: err }), { code: 'plot-render-failed' });
    }
    followLegend(container);
    return figure;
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
  static update({ definition, figure, pageData, options, layoutEngine }) {
    // What a resize lays out again is the update asked last, from when it is asked: its call on the plot
    // (`plot-calls.js`) runs after the calls asked before it, so the plot ends as the last one asked draws it.
    fitToSize(figure, () => PlotFactory.update({ definition, figure, pageData, options, layoutEngine }));
    return onPlot(figure, () => PlotFactory.drawAgain({ definition, figure, pageData, options, layoutEngine }));
  }

  /** `update`'s work, made as one call on the plot: built at the size the plot has when it runs. */
  static async drawAgain({ definition, figure, pageData, options, layoutEngine }) {
    await PlotFactory.countCategoriesBeforeDraw(definition, pageData);
    const { traces, layout, config, viewport, bare } = PlotFactory.built({ definition, pageData, options, element: figure, layoutEngine });
    // Built in one task and drawn in the next, as `drawNew` draws: the draw's slices count from its entry
    // (`scripts/plotly-patches/draw-slices.mjs`), so the building is no part of the draw's first task.
    await yieldToMacrotask();
    const Plotly = await createMinimalPlotly();
    await PlotFactory.settleMargins(Plotly, definition, traces, layout, viewport, config, { element: figure, pageData, options, bare });
    const drawn = keepView(figure, { traces, layout });
    inThemeOf(figure, () => PlotFactory.finishOver({ definition, pageData, options, traces, layout, viewport, element: figure }));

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

    if (mustFullRender) {
      if (typeof Plotly.purge !== 'function') {
        throw Object.assign(new Error('Plotly.purge is required when the trace type changes'), { code: 'plotly-purge-missing' });
      }
      Plotly.purge(figure);
    }

    const again = await plottedWithPoints(figure, () => drawnWithTitlesWithin(Plotly, figure, titlesOf(layout), () => Plotly[mustFullRender ? 'newPlot' : 'react'](figure, traces, layout, config)));
    drawn();
    // A plot drawn anew has lost its listeners; one drawn again has them still.
    if (mustFullRender) followLegend(figure);
    return again;
  }

  // ===========================================================================
  // TICK LABEL FITTING
  // ===========================================================================

  /**
   * Fit the names on a categorical axis to the box the plot is drawn in.
   *
   * A category axis draws every category it is given, however many there are
   * and however wide the box is: the same names overlap in a narrow box and
   * not in a wide one (37_decisions_analysis.md), and long ones take the
   * room the marks need. How many fit is a property of the drawn box, not of
   * the data, so the decision belongs here, for every plot type alike,
   * rather than in each one's `buildLayout`.
   *
   * Names along the x axis that do not fit as the plot type drew them are
   * turned, half and then fully; a name longer than its share of the box is
   * cut in what is drawn (`ticktext`; the coordinate stays the category's,
   * and what a mark says under the pointer names it in full); and only where
   * a line of text a name is still too much are names dropped. The first and
   * the last are always kept, so the axis stays anchored at both ends, even
   * in a box with room for one: names stand at their categories, so two at
   * the ends of an axis of n are (n-1)/n of the box apart, more than two
   * short names need. A file has no pointer, so it says how many of an
   * axis's names it has (`layout.meta.cellucidNote`, `plot-file.js`).
   *
   * A box of no size (a host not yet in the document) leaves the layout
   * exactly as the plot type built it.
   *
   * @param {Object} layout - Plotly layout, mutated in place.
   * @param {Object[]} traces - The traces about to be drawn.
   * @param {{width: number, height: number, onPaper?: boolean}} box - The box the plot is laid out in, in px.
   * @returns {Object} The same layout reference.
   */
  static fitCategoricalTickLabels(layout, traces, { width, height, onPaper = false }) {
    if (
      !(width > 0) || !(height > 0) ||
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
      if (ticks === null || ticks.values.length === 0) continue;

      const fontSize = Number.isFinite(axis.tickfont?.size)
        ? axis.tickfont.size
        : theme.tickFontSize;
      const across = axisKey === 'xaxis';
      const available = across ? width - marginOf('l') - marginOf('r') : height - marginOf('t') - marginOf('b');
      const own = Number.isFinite(axis.tickangle) ? axis.tickangle : 0;
      let tickangle = own;
      let text = ticks.text;
      let capacity = 0;
      for (const angle of across ? [own, ...[-45, -90].filter(turned => Math.abs(turned) > Math.abs(own))] : [own]) {
        tickangle = angle;
        // Upright, a name's length is held by its slot; turned, or beside the plot, it is taken from the marks.
        const reach = across ? Math.sin(Math.abs(angle) * Math.PI / 180) : 1;
        const room = (across ? height : width) * NAMES_SHARE;
        text = reach === 0 ? ticks.text : PlotFactory.namesInRoom(ticks.text, { family: axis.tickfont?.family ?? theme.fontFamily, size: fontSize }, room / reach);
        capacity = across
          ? PlotFactory.horizontalTickCapacity({ available, labels: text, fontSize, tickangle: angle })
          : PlotFactory.verticalTickCapacity({ available, fontSize });
        if (ticks.values.length <= capacity) break;
      }

      const kept = PlotFactory.spreadTickIndices(ticks.values.length, Math.max(MIN_ANCHORED_TICK_LABELS, capacity));
      if (onPaper) {
        // Of every category there is: a plot type may have chosen some of its names already.
        const all = PlotFactory.categoricalAxisTicks(traces, coordinate, { ...axis, tickmode: undefined })?.values.length ?? ticks.values.length;
        if (kept.length < all) {
          const note = `${formatCount(kept.length)} of ${formatCount(all)} names fit ${across ? 'below the plot' : 'beside the plot'}`;
          layout.meta = { ...layout.meta, cellucidNote: layout.meta?.cellucidNote === undefined ? note : `${layout.meta.cellucidNote} · ${note}` };
        }
      }
      if (kept.length === ticks.values.length && text === ticks.text && tickangle === own) continue;
      // Turned names are listed even where every one fits: Plotly, left to choose, drops every second one sooner.
      if (tickangle !== own) axis.tickangle = tickangle;

      axis.tickmode = 'array';
      // `tickvals` addresses category coordinates and must stay exactly the
      // strings the trace publishes; `ticktext` is what is drawn. Both are
      // thinned by the same indices so they cannot fall out of step.
      axis.tickvals = kept.map(index => ticks.values[index]);
      axis.ticktext = kept.map(index => text[index]);
    }

    return layout;
  }

  /**
   * An axis's names, each within `room` px (`namesWithin`); the list itself
   * when none is longer. They are markup (`escapeHtml`): what is measured and
   * cut is what they read as.
   *
   * @param {string[]} names
   * @param {{family: string, size: number}} font
   * @param {number} room
   * @returns {string[]}
   */
  static namesInRoom(names, font, room) {
    const read = names.map(unescapeHtml);
    const within = namesWithin(read, font, room);
    return within.every((name, at) => name === read[at]) ? names : within.map(escapeHtml);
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
   * text and a gap — `spacing × sin(angle)` — which is why rotating buys room but does not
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
      : (lineHeight + TURNED_LABEL_GAP) / Math.sin(angle * Math.PI / 180);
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
   * as a broken plot rather than as "there is nothing to show". Say so instead,
   * in the words of data that has its own (`emptyText`).
   *
   * @param {Object} definition
   * @param {Object[]} traces
   * @param {Object[]|{emptyText?: string}} pageData
   * @param {Object} options
   * @param {Object} [layoutEngine]
   * @param {Object} [viewport]
   * @returns {Object} Plotly layout object
   */
  static layoutForTraces(definition, traces, pageData, options, layoutEngine, viewport) {
    if (Array.isArray(traces) && traces.length === 0) {
      return PlotFactory.createEmptyStateLayout(('emptyText' in pageData ? pageData.emptyText : undefined) ?? 'No values to plot');
    }
    return withTitleFonts(definition.buildLayout(pageData, options, layoutEngine, viewport));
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
   * @param {number[]} [config.order] - The pages' indices in the order their traces are drawn (the pages' own when left out)
   * @returns {Object[]} Array of Plotly trace objects
   */
  static createTraces({ pageData, options, layoutEngine, traceBuilder, filterNumeric = false, minValues = 0, order = [...pageData.keys()] }) {
    const traces = [];

    for (const i of order) {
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
   * The series of the pages of a plot that draws several marks at one name
   * (a box or a violin a page): pages of one `pageName`, each with its
   * `series` (before and after a correction, the two conditions a cell type
   * is split by). The names in the order they first come, [] when no page
   * has one.
   *
   * @param {Object[]} pageData
   * @returns {string[]}
   */
  static seriesOf(pageData) {
    const names = [...new Set(pageData.map(pd => pd.series).filter(series => series !== undefined))];
    if (names.length > 0 && pageData.some(pd => typeof pd.series !== 'string' || pd.series === '')) {
      throw new ContractError('plot-series', 'Every page of a plot names its series, or none does');
    }
    return names;
  }

  /**
   * The traces of a box or violin plot, one a page with enough values. Pages
   * in series (`seriesOf`) draw a series after another, so the marks at a
   * name stand in the series' order whichever a name lacks, one color and one
   * legend entry a series, side by side as wide as there is room for, or,
   * two violins, as the two halves of one (`asHalves`).
   *
   * @param {Object} config - `createTraces`'s, with
   * @param {(pd: Object, color: string, index: number, options: Object) => Object} config.traceBuilder
   * @param {boolean} [config.asHalves=false]
   * @returns {Object[]}
   */
  static createDistributionTraces({ pageData, layoutEngine, traceBuilder, asHalves = false, ...config }) {
    const names = PlotFactory.seriesOf(pageData);
    if (names.length === 0) return PlotFactory.createTraces({ pageData, layoutEngine, traceBuilder, ...config });
    const at = pageData.map(pd => names.indexOf(pd.series));
    const halves = asHalves && names.length === 2;
    /** The series a legend entry stands for already. */
    const listed = new Set();
    return PlotFactory.createTraces({
      pageData, layoutEngine, ...config,
      order: [...pageData.keys()].sort((a, b) => at[a] - at[b] || a - b),
      traceBuilder: (pd, _color, index, options) => {
        const series = at[index];
        const trace = traceBuilder(pd, BasePlot.colorOfPage({ pageColor: pd.pageColor }, layoutEngine, series), index, options);
        const name = escapeHtml(pd.series);
        // A width of its own would put every mark at the name's middle, one over the other.
        // Two halves: each has its points on its own side, where they would mix along the middle; and two outlines run
        // along it, thin, so that neither covers the other's.
        const spread = trace.jitter / 2;
        Object.assign(trace, { name, legendgroup: name, showlegend: !listed.has(name), width: 0 }, halves
          ? {
            side: series === 0 ? 'negative' : 'positive', line: { ...trace.line, width: 1 },
            jitter: spread, pointpos: (series === 0 ? -1 : 1) * (HALF_POINTS_FROM + spread),
          }
          : { offsetgroup: name });
        // Violins of one scale group are as wide as they have cells: each is a group of its own, as without series.
        if (trace.type === 'violin') trace.scalegroup = String(index);
        listed.add(name);
        return trace;
      }
    });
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
   * is what the bundle checks the entry against. The entry holds no record of
   * a point but an outlier's, so the few points of samples, a shape each, are
   * left to Plotly's own calc over their values.
   *
   * Points left to the plot (`auto`) are a box's outliers and none of a
   * violin where the values are cells', and every one where each is a
   * sample's (`stats/sample-means.js`), which the point says when it is
   * pointed at.
   *
   * @param {Object} config - Configuration
   * @param {string} config.type - Plotly trace type ('box', 'violin')
   * @param {Object} config.pd - Page data; `samples`: whose value each is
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
      jitter = 30,
      markerSize = 4
    } = options;
    const samples = pd.samples ?? null;
    const chosen = options.showPoints ?? 'auto';
    const showPoints = chosen !== 'auto' ? chosen : samples !== null ? 'all' : type === 'box' ? 'outliers' : 'none';
    if (!(boxCalc?.sorted instanceof Float64Array) || boxCalc.sorted.length === 0) {
      throw new ContractError('box-trace-calc', 'A box or violin trace is built from its page\'s box calc');
    }

    const isVertical = orientation === 'vertical';
    const jitterValue = showPoints === 'all' ? jitter / 100 : 0;
    const asShapes = samples !== null && showPoints !== 'none' && samples.names.length <= SAMPLES_AS_SHAPES;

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
      ...(asShapes ? {} : { _precomputedBox: { sorted: boxCalc.sorted, box: boxCalc.box } }),
      marker: {
        color,
        size: markerSize,
        opacity: 0.8,
        line: { width: 0 }
      },
      line: { color, width: 2 },
      fillcolor: withAlpha(color, BOX_FILL),
      hoverinfo: 'y+name',
      hoverlabel: hoverStyle()
    };
    if (kde !== null) trace._precomputedKDE = kde;

    if (!isVertical) {
      trace.orientation = 'h';
    }

    // Cells are laid out by Plotly and drawn as one image per box or violin
    // (point-layer.js), never as one SVG path per point: samples are few.
    if (showPoints !== 'none') {
      if (samples !== null) Object.assign(trace, pointsOfPage(pd, { color, size: markerSize, axis: valueAxis }));
      if (!asShapes) trace._cellucidPointLayer = POINT_LAYER;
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
      trace.jitter = showPoints !== 'all' ? 0 : samples === null ? 0.1 : jitterValue;
      trace.pointpos = 0;
      trace.side = options.side || 'both';
      // The density over the values' own range, as scanpy's violins (`cut=0`):
      // values never below zero draw no violin below zero (`plotly-violin-density.js`).
      trace.spanmode = 'hard';
      trace.meanline = { visible: options.showMeanLine || false };
      trace.box = { visible: options.showBox !== false };
      trace.scalemode = 'count';
      trace.width = (options.violinWidth || 80) / 100;
      trace.fillcolor = withAlpha(color, VIOLIN_FILL);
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

    // The axis names every mark: a legend would say each name again, and its room is the plot's. Series are what
    // the axis does not name.
    layout.showlegend = PlotFactory.seriesOf(pageData).length > 0;
    if (!layout.showlegend) layout.margin = { ...layout.margin, t: NO_LEGEND_TOP };

    const variableName = valueAxisLabel === undefined
      ? BasePlot.getValueLabel(pageData)
      : valueAxisLabel;
    if (typeof variableName !== 'string' || variableName.length === 0) {
      throw new ContractError('distribution-axis-label', 'Distribution axis label must be a non-empty string');
    }
    const theme = getPlotTheme();
    const gridColor = showGrid ? theme.grid : 'transparent';
    const isVertical = orientation === 'vertical';
    // Axis titles are parsed for Plotly's HTML subset; the variable name is an
    // obs/var field name from the dataset, so escape it before display.
    const safeVariableName = escapeHtml(variableName);

    // The pages' axis is of their names, numbers or not: Plotly makes an axis whose names are all numbers a
    // linear one, and the pages would stand at those numbers. The axis is in the pages' own order, which that of
    // their traces need not be (`createDistributionTraces`), and, of series, as wide as a whole band at each end:
    // Plotly's own range cuts the outer half of the first and the last violin.
    const names = [...new Set(pageData.map(pd => escapeHtml(pd.pageName)))];
    const inOrder = {
      categoryorder: 'array', categoryarray: names,
      ...(layout.showlegend ? { range: [-0.5, names.length - 0.5] } : {}),
    };
    if (isVertical) {
      layout.xaxis = {
        title: '',
        type: 'category',
        ...inOrder,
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
        ...inOrder,
        automargin: true,
        showgrid: false
      };
      layout.margin = { l: 100, r: 20, t: layout.margin.t, b: 50 };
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
          page: BasePlot.nameOfPage(pd),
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
        page: BasePlot.nameOfPage(pd),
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
      categories = PlotFactory.getSortedCategories(pageData, options.sortBy || 'count');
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
   * Export histogram bins: the bars as drawn, the counts taken from the samples the traces carry
   *
   * @param {Object[]} pageData - Page data array
   * @param {import('./plotly-histogram-bins.js').HistogramSamples} binned - The pages' bins and samples
   * @param {Object} options - Options including nbins
   * @returns {Object} { rows, columns, metadata }
   */
  static exportHistogramCSV(pageData, { min, max, size, samples }, { nbins = 20 } = {}) {
    // Values that are all the same have one bin of no width.
    const binCount = size > 0 ? nbins : 1;
    const columns = ['bin_start', 'bin_end'];
    const pages = pageData.map((pd, page) => {
      columns.push(`${pd.pageName}_count`, `${pd.pageName}_percent`);
      const total = finiteNumbers(pd.values).length;
      const counts = new Array(binCount).fill(0);
      const sample = samples[page];
      if (sample === null) counts[0] = total;
      else sample.x.forEach((value, i) => { counts[plotlyFindBin(value, min, size)] += sample.y[i]; });
      return { name: pd.pageName, counts, total };
    });

    const rows = Array.from({ length: binCount }, (_, bin) => {
      const start = min + bin * size;
      const row = { bin_start: start, bin_end: Math.min(max, start + size) };
      for (const { name, counts, total } of pages) {
        row[`${name}_count`] = counts[bin];
        row[`${name}_percent`] = (total > 0 ? (counts[bin] / total) * 100 : 0).toFixed(2);
      }
      return row;
    });

    return {
      rows,
      columns,
      metadata: {
        plotType: 'histogram',
        binCount,
        binSize: size,
        globalMin: min,
        globalMax: max,
        pageCount: pageData.length,
        exportDate: new Date().toISOString()
      }
    };
  }

  // ===========================================================================
  // UTILITY FUNCTIONS
  // ===========================================================================

  /**
   * Get sorted categories from page data. Under `none`, the pages of a
   * categorical field list them as its legend does (their `categoryKey`).
   *
   * @param {Object[]} pageData - Page data array
   * @param {string} [sortBy='count'] - Sort method
   * @returns {string[]} Sorted category array
   */
  static getSortedCategories(pageData, sortBy = 'count') {
    const sorted = PlotHelpers.sortCategories(PlotFactory.mergedCategoryCounts(pageData), sortBy);
    if (sortBy !== 'none' || !pageData.every(pd => Array.isArray(pd.categoryKey))) return sorted;
    const places = new Map([...plotCategoryKey(pageData).keys()].map((value, place) => [value, place]));
    return sorted.sort((a, b) => places.get(String(a)) - places.get(String(b)));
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

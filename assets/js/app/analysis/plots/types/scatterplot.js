/**
 * Scatter Plot for Correlation Analysis
 *
 * Visualizes correlation between two continuous variables:
 * - Points colored by page
 * - Optional trend lines with regression
 * - R² and correlation statistics
 * - Density contours for large datasets
 * Refactored to use BasePlot utilities for consistency.
 *
 * Its pages are `[{pageName, xValues, yValues, xLabel, yLabel}]`, a page
 * may name each point (`pointNames`, said on hover). Beside the options a
 * person sets, a caller may ask for (each off when absent):
 * - `pointLayer: true`: every point drawn, as one image a trace
 *   (`point-layer.js`) instead of one SVG path a point or density contours
 *   over a sample, so tens of thousands of genes or every cell draw and
 *   hover as fast as a few. The page's values are handed to the layer as
 *   they are (typed arrays, a point a value, those with no pixel left out by
 *   the layer); Plotly is given only the range of each axis and of the
 *   colors, so it holds no record a point and this thread loops over none
 *   (`names` alone are made safe here, one a point);
 * - `curves: [{x, y, name}]`: lines drawn over the points (a fitted trend);
 * - `referenceLines: [{axis: 'x'|'y', value, label}]`: dashed lines across
 *   the plot (`reference-lines.js`);
 * - `colorValues: {values, label}`: the points of a one-page plot colored by
 *   a continuous value on a color scale, with its color bar.
 */

import { PlotRegistry, BasePlot, COMMON_HOVER_STYLE, createMinimalPlotly, getPlotlyConfig } from '../plot-factory.js';
import { PLOTLY_2D_SCATTER_TRACE_TYPE } from '../plotly-loader.js';
import { getFiniteMinMax, isFiniteNumber, mean } from '../../shared/number-utils.js';
import { applyLegendPosition } from '../../shared/legend-utils.js';
import { getPlotTheme } from '../../shared/plot-theme.js';
import { generateCategoryColors } from '../../shared/color-utils.js';
import { escapeHtml } from '../../../utils/dom-utils.js';
import { isCancellation } from '../../../../utils/abort.js';
import { textHeight, textWidth } from '../text-measure.js';
import { fitToSize } from '../size-fit.js';
import { POINT_LAYER, plottedWithPoints } from '../point-layer.js';
import { scatterExtent } from '../point-layout.js';
import { addReferenceLines, referenceLineTraces, requireReferenceLines } from '../reference-lines.js';

/** @typedef {import('../layout-engine.js').LayoutEngine} LayoutEngine */

/** The statistics boxes' text and frame, in px. */
const STATS_FONT_SIZE = 10;
const STATS_BORDER_PAD = 4;
const STATS_BORDER_WIDTH = 1;
/** Room between two boxes, and between a box and the legend. */
const STATS_GAP = 6;
/** The plot's margins (`layout.margin`). */
const SCATTER_MARGIN = Object.freeze({ l: 60, r: 20, t: 30, b: 50 });
/** Plotly's vertical legend: each entry's height, and what a legend adds to its text. */
const LEGEND_ENTRY_HEIGHT = 19;
const LEGEND_FRAME_HEIGHT = 11;
const LEGEND_FRAME_WIDTH = 52;
const LEGEND_FONT_SIZE = 10;

/** Width and height of one framed annotation of `lines`, in px. */
function framedSize(lines, theme) {
  const width = Math.max(...lines.map(line => textWidth(line.text, {
    size: STATS_FONT_SIZE, family: theme.fontFamily, weight: line.bold ? 'bold' : 'normal'
  })));
  const frame = 2 * (STATS_BORDER_PAD + STATS_BORDER_WIDTH);
  return { width: Math.ceil(width) + frame, height: Math.ceil(textHeight(lines.length, STATS_FONT_SIZE)) + frame };
}

/**
 * Where the legend sits in the plot area, as a box in px from its top-left,
 * or null when it is outside it or not drawn.
 */
function legendBox(layout, entries, plotWidth, plotHeight) {
  if (layout.showlegend !== true || entries.length === 0) return null;
  const legend = layout.legend ?? {};
  if (legend.orientation === 'h' || legend.x > 1 || legend.x < 0 || legend.y > 1 || legend.y < 0) return null;
  const width = Math.max(...entries.map(name => textWidth(name, { size: LEGEND_FONT_SIZE, family: getPlotTheme().fontFamily })))
    + LEGEND_FRAME_WIDTH;
  // Plotly scrolls a legend taller than the plot area within it.
  const height = Math.min(plotHeight, LEGEND_FRAME_HEIGHT + entries.length * LEGEND_ENTRY_HEIGHT);
  const left = legend.xanchor === 'right' ? plotWidth - width : legend.xanchor === 'center' ? (plotWidth - width) / 2 : 0;
  const top = legend.yanchor === 'top' ? 0 : legend.yanchor === 'bottom' ? plotHeight - height : (plotHeight - height) / 2;
  return { left, top, right: left + width, bottom: top + height };
}

function boxesMeet(a, b) {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/**
 * Lay out the statistics of each page in the plot area, in px, so that no
 * box lands on another or on the legend at any size of the plot: one box per
 * page, stacked in the top corner the legend leaves free, else side by side,
 * else one compact box of R² values (each in its page's color). When none
 * of them fits beside an automatic legend, the legend gives way (it is
 * dropped only from the automatic placement, as the volcano plot's is);
 * where not even the compact box fits, the statistics are left to the
 * expanded view and its table.
 *
 * @param {Array<{color: string, lines: Array<{text: string, bold?: boolean}>, compact: string}>} stats
 * @param {Object} layout - The finished layout; `showlegend` may be turned off
 * @param {string[]} legendEntries - The names the legend lists
 * @param {{width: number, height: number}} viewport
 * @param {boolean} legendIsAutomatic
 * @returns {Object[]} The annotations
 */
function placeStatistics(stats, layout, legendEntries, viewport, legendIsAutomatic) {
  if (stats.length === 0) return [];
  if (!(viewport.width > 0) || !(viewport.height > 0)) {
    throw new RangeError('Scatter plot container must have a positive size to place its statistics');
  }
  const theme = getPlotTheme();
  const plotWidth = viewport.width - SCATTER_MARGIN.l - SCATTER_MARGIN.r;
  const plotHeight = viewport.height - SCATTER_MARGIN.t - SCATTER_MARGIN.b;
  const sizes = stats.map(entry => framedSize(entry.lines, theme));
  const boxAnnotation = (entry, size, left, top) => ({
    text: entry.lines.map(line => (line.bold ? `<b>${line.text}</b>` : line.text)).join('<br>'),
    x: 0, y: 1, xref: 'paper', yref: 'paper', xanchor: 'left', yanchor: 'top',
    xshift: left, yshift: -top,
    align: 'left',
    showarrow: false,
    font: { family: theme.fontFamily, size: STATS_FONT_SIZE, color: entry.color },
    bgcolor: theme.legend.bg,
    borderpad: STATS_BORDER_PAD,
    bordercolor: entry.color,
    borderwidth: STATS_BORDER_WIDTH
  });
  const arrangements = () => {
    const legend = legendBox(layout, legendEntries, plotWidth, plotHeight);
    // The top corner away from a legend on the left.
    const fromRight = legend !== null && legend.left === 0 && legend.right < plotWidth;
    const at = (left, width) => (fromRight ? plotWidth - left - width : left);
    const fits = boxes => boxes.every(box => (
      box.left >= 0 && box.top >= 0 && box.right <= plotWidth && box.bottom <= plotHeight &&
      (legend === null || !boxesMeet(box, {
        left: legend.left - STATS_GAP, right: legend.right + STATS_GAP, top: legend.top - STATS_GAP, bottom: legend.bottom + STATS_GAP
      }))
    ));
    const placed = [];
    // One column of boxes.
    let top = 0;
    const column = sizes.map(size => {
      const left = at(0, size.width);
      const box = { left, top, right: left + size.width, bottom: top + size.height };
      top += size.height + STATS_GAP;
      return box;
    });
    placed.push(column);
    // One row of boxes.
    let left = 0;
    placed.push(sizes.map(size => {
      const boxLeft = at(left, size.width);
      left += size.width + STATS_GAP;
      return { left: boxLeft, top: 0, right: boxLeft + size.width, bottom: size.height };
    }));
    for (const boxes of placed) {
      if (fits(boxes)) return stats.map((entry, index) => boxAnnotation(entry, sizes[index], boxes[index].left, boxes[index].top));
    }
    // One compact box: each page's R² in its color.
    const compactLines = stats.map(entry => ({ text: entry.compact }));
    const compact = framedSize(compactLines, theme);
    const compactLeft = at(0, compact.width);
    if (fits([{ left: compactLeft, top: 0, right: compactLeft + compact.width, bottom: compact.height }])) {
      return [{
        ...boxAnnotation({ lines: compactLines, color: theme.legend.border }, compact, compactLeft, 0),
        text: stats.map(entry => `<span style="color:${entry.color}">${entry.compact}</span>`).join('<br>'),
        font: { family: theme.fontFamily, size: STATS_FONT_SIZE, color: theme.text }
      }];
    }
    return null;
  };
  let annotations = arrangements();
  if (annotations === null && legendIsAutomatic && layout.showlegend === true) {
    layout.showlegend = false;
    annotations = arrangements();
  }
  return annotations ?? [];
}

/** The color scale of `colorValues`. */
const COLOR_VALUES_SCALE = 'Viridis';

/**
 * The pairs of a page Plotly draws as SVG points: both values numbers, and
 * above 0 on a log axis, with each one's name (made safe for the hover box,
 * which Plotly parses for its HTML subset) and color value.
 */
function finitePairs(xVals, yVals, logScaleX, logScaleY, names, colorSource) {
  const xData = [];
  const yData = [];
  const nameData = names === null ? null : [];
  const colorScaleData = colorSource === null ? null : [];
  for (let j = 0; j < Math.min(xVals.length, yVals.length); j++) {
    const x = xVals[j];
    const y = yVals[j];
    if (isFiniteNumber(x) && isFiniteNumber(y)) {
      if ((logScaleX && x <= 0) || (logScaleY && y <= 0)) continue;
      xData.push(x);
      yData.push(y);
      if (nameData !== null) nameData.push(escapeHtml(String(names[j] ?? '')));
      if (colorScaleData !== null) colorScaleData.push(colorSource[j]);
    }
  }
  return { xData, yData, nameData, colorScaleData };
}

/** A point's hover: its name, its page, its two values and its color value, each said as Plotly's template formats them. */
function hoverTemplate(pageResult, safePageName, named, colorValues) {
  return (named ? '<b>%{text}</b><br>' : '') +
    `${safePageName}<br>` +
    `${escapeHtml(axisLabel(pageResult, 'x'))}: %{x:.2f}<br>` +
    `${escapeHtml(axisLabel(pageResult, 'y'))}: %{y:.2f}` +
    (colorValues === null ? '' : `<br>${escapeHtml(colorValues.label)}: %{marker.color:.2f}`) +
    '<extra></extra>';
}

/** The color bar of `colorValues`. */
function colorBarOf(colorValues, theme) {
  return {
    title: { text: escapeHtml(colorValues.label), font: { family: theme.fontFamily, size: 10, color: theme.text } },
    thickness: 10,
    outlinewidth: 0,
    tickfont: { family: theme.fontFamily, size: 10, color: theme.textMuted }
  };
}

/**
 * A page drawn by the point layer: its positions handed to the layer as they
 * are (`_cellucidPoints`), and Plotly's trace only what Plotly reads of the
 * whole page: the range of each axis (two points its autorange takes as it
 * would every point), the color values (which the layer paints from too) and
 * their range (its color bar, and a hovered point's value), and the names (a
 * hovered point's).
 */
function pointLayerTrace({ pageResult, xVals, yVals, names, extent, colorValues, color, safePageName, pointSize, pointOpacity, theme }) {
  // Plotly widens a range of one value by a half each way.
  const [c0, c1] = extent.color ?? [0, 0];
  const colorRange = c0 === c1 ? [c0 - 0.5, c1 + 0.5] : [c0, c1];
  return {
    type: PLOTLY_2D_SCATTER_TRACE_TYPE,
    mode: 'markers',
    name: safePageName,
    x: extent.x,
    y: extent.y,
    ...(names === null ? {} : { text: Array.from(names, name => escapeHtml(String(name ?? ''))) }),
    _cellucidPointLayer: POINT_LAYER,
    _cellucidPoints: { x: xVals, y: yVals },
    marker: {
      color: colorValues === null ? color : colorValues.values,
      ...(colorValues === null ? {} : {
        cmin: colorRange[0],
        cmax: colorRange[1],
        colorscale: COLOR_VALUES_SCALE,
        showscale: true,
        colorbar: colorBarOf(colorValues, theme)
      }),
      size: pointSize,
      opacity: pointOpacity,
      line: { width: 0 }
    },
    hovertemplate: hoverTemplate(pageResult, safePageName, names !== null, colorValues),
    hoverlabel: COMMON_HOVER_STYLE
  };
}

/**
 * The caller's drawing options of `options`, checked (see the module).
 * @param {Object} options
 * @param {Object[]} pageResults
 */
function drawingOptionsOf(options, pageResults) {
  const { pointLayer = false, curves = [], colorValues = null } = options;
  if (typeof pointLayer !== 'boolean') throw new TypeError('Scatter plot pointLayer must be a boolean');
  if (!Array.isArray(curves) || curves.some(curve => (
    !ArrayBuffer.isView(curve?.x) && !Array.isArray(curve?.x)) || (!ArrayBuffer.isView(curve.y) && !Array.isArray(curve.y)) ||
    curve.x.length !== curve.y.length || typeof curve.name !== 'string' || curve.name.length === 0)) {
    throw new TypeError('A scatter plot curve is {x, y: equal-length arrays, name: text}');
  }
  if (colorValues !== null) {
    if ((!ArrayBuffer.isView(colorValues?.values) && !Array.isArray(colorValues?.values)) ||
      typeof colorValues.label !== 'string' || colorValues.label.length === 0) {
      throw new TypeError('Scatter plot colorValues is {values: one number a point, label: text}');
    }
    if (pageResults.length !== 1 || colorValues.values.length !== pageResults[0].xValues?.length) {
      throw new RangeError('Scatter plot colorValues colors the points of a one-page plot, one value a point');
    }
  }
  return { pointLayer, curves, colorValues, referenceLines: requireReferenceLines(options.referenceLines, 'scatter plot') };
}

// Correlation plots use Plotly's SVG Cartesian trace in every browser. The main
// Cellucid renderer owns the page's WebGL context; Plotly must not allocate a
// second context or replace scientific output with its WebGL-failure overlay.
const scatterPlotDefinition = {
  id: 'scatterplot',
  name: 'Scatter plot',
  description: 'Correlation between two continuous variables',
  supportedTypes: ['correlation', 'continuous_pair'],
  supportedLayouts: ['overlay', 'side-by-side'],

  defaultOptions: {
    showTrendline: true,
    showR2: true,
    showConfidenceInterval: false,
    pointSize: 5,
    pointOpacity: 0.6,
    colorByPage: true,
    showDensity: false,
    densityThreshold: 1000,
    logScaleX: false,
    logScaleY: false,
    showGrid: true
  },

  optionSchema: {
    showTrendline: {
      type: 'checkbox',
      label: 'Show trend line'
    },
    showR2: {
      type: 'checkbox',
      label: 'Show R² statistics'
    },
    showConfidenceInterval: {
      type: 'checkbox',
      label: 'Show 95% CI',
      showWhen: (opts) => opts.showTrendline
    },
    pointSize: {
      type: 'range',
      label: 'Point size',
      min: 2,
      max: 12,
      step: 1
    },
    pointOpacity: {
      type: 'range',
      label: 'Point opacity',
      min: 0.1,
      max: 1,
      step: 0.1
    },
    showDensity: {
      type: 'checkbox',
      label: 'Show density contours'
    },
    logScaleX: {
      type: 'checkbox',
      label: 'Log scale X'
    },
    logScaleY: {
      type: 'checkbox',
      label: 'Log scale Y'
    },
    showGrid: {
      type: 'checkbox',
      label: 'Show grid'
    }
  },

  /**
   * Render scatter plot
   * @param {Object[]} correlationData - Array of correlation results per page
   * @param {Object} options - Plot options
   * @param {HTMLElement} container - Container element
   * @param {LayoutEngine} layoutEngine - Layout engine instance
   * @returns {Promise<Object>} Plotly figure reference
   */
  async render(correlationData, options, container, layoutEngine) {
    const {
      showTrendline = true,
      showR2 = true,
      showConfidenceInterval = false,
      pointSize = 5,
      pointOpacity = 0.6,
      showDensity = false,
      densityThreshold = 1000,
      logScaleX = false,
      logScaleY = false,
      showGrid = true
    } = options;

    // Handle different input formats
    const pageResults = Array.isArray(correlationData) ? correlationData : [correlationData];
    const drawing = drawingOptionsOf(options, pageResults);

    if (pageResults.length === 0 || !pageResults[0].xValues) {
      const theme = getPlotTheme();
      // Show empty state
      const layout = BasePlot.createLayout({ showLegend: false });
      layout.annotations = [{
        text: 'No correlation data available',
        x: 0.5,
        y: 0.5,
        xref: 'paper',
        yref: 'paper',
        showarrow: false,
        font: { size: 14, color: theme.textMuted }
      }];
      const Plotly = await createMinimalPlotly();
      return Plotly.newPlot(container, [], layout, getPlotlyConfig());
    }

    const traces = [];
    const stats = [];
    const theme = getPlotTheme();
    // One color per category across every page, and one legend entry each.
    const allCategories = new Set();
    for (const pageResult of pageResults) {
      if (pageResult.colorValues && pageResult.colorValues.length > 0 && pageResult.colorVariable) {
        for (const value of pageResult.colorValues) allCategories.add(value ?? 'Unknown');
      }
    }
    const sharedCategoryColors = generateCategoryColors([...allCategories].filter(c => c != null).sort());
    const listedCategories = new Set();

    // Determine if we should show density instead of points; the point
    // layer draws every point.
    const totalPoints = pageResults.reduce((sum, pr) => sum + (pr.xValues?.length || 0), 0);
    const useDensity = !drawing.pointLayer && (showDensity || totalPoints > densityThreshold);

    /** The trend line of a page whose fit the caller gave (`slope`, `intercept`), over `xRange`; its band from the pairs. */
    const addTrend = (pageResult, xRange, pairsOf, color, safePageName) => {
      if (!showTrendline || pageResult.slope === undefined) return;
      const [xMin, xMax] = xRange;
      traces.push({
        type: PLOTLY_2D_SCATTER_TRACE_TYPE,
        mode: 'lines',
        name: `Trend (${safePageName})`,
        x: xRange,
        y: xRange.map(x => pageResult.slope * x + pageResult.intercept),
        showlegend: false,
        line: {
          color: color,
          width: 2,
          dash: 'solid'
        },
        hoverinfo: 'none'
      });
      if (!showConfidenceInterval) return;
      const { xData, yData } = pairsOf();
      const { ciLower, ciUpper } = computeConfidenceBand(xData, yData, pageResult.slope, pageResult.intercept);
      const xPoints = [];
      const nPoints = 50;
      for (let j = 0; j <= nPoints; j++) {
        xPoints.push(xMin + (xMax - xMin) * (j / nPoints));
      }
      const upperY = xPoints.map((x) => ciUpper(x));
      const lowerY = xPoints.map((x) => ciLower(x));
      traces.push({
        type: PLOTLY_2D_SCATTER_TRACE_TYPE,
        mode: 'lines',
        x: [...xPoints, ...xPoints.reverse()],
        y: [...upperY, ...lowerY.reverse()],
        fill: 'toself',
        fillcolor: color + '20',
        line: { width: 0 },
        showlegend: false,
        hoverinfo: 'none'
      });
    };
    /** The R² box of a page of `n` drawn points, or the words of a variable constant in it. */
    const addStatistics = (pageResult, n, color, safePageName) => {
      if (showR2 && pageResult.r !== undefined && Number.isFinite(pageResult.r)) {
        const rSquared = pageResult.rSquared !== undefined ? pageResult.rSquared : pageResult.r * pageResult.r;
        const pValue = pageResult.pValue;
        const significance = pValue < 0.001 ? '***' : pValue < 0.01 ? '**' : pValue < 0.05 ? '*' : '';
        stats.push({
          color,
          lines: [
            { text: safePageName, bold: true },
            { text: `R² = ${rSquared.toFixed(3)}${significance}` },
            { text: `r = ${pageResult.r.toFixed(3)}` },
            { text: `n = ${n}` }
          ],
          compact: `R² = ${rSquared.toFixed(3)}${significance}`
        });
      } else if (showR2 && pageResult.constant) {
        // A variable constant in the page: no correlation, said so.
        const constantName = pageResult.constant === 'both'
          ? 'Both variables'
          : axisLabel(pageResult, pageResult.constant);
        stats.push({
          color,
          lines: [
            { text: safePageName, bold: true },
            { text: 'r undefined' },
            { text: `${escapeHtml(String(constantName))} ${pageResult.constant === 'both' ? 'are' : 'is'} constant here` },
            { text: `n = ${n}` }
          ],
          compact: 'r undefined'
        });
      }
    };

    for (let i = 0; i < pageResults.length; i++) {
      const pageResult = pageResults[i];

      if (!pageResult.xValues || !pageResult.yValues) continue;

      const color = BasePlot.colorOfPage(pageResult, layoutEngine, i);
      // Trace names reach the legend and hover box, both of which Plotly parses
      // for its HTML subset. Page names are user/session supplied.
      const safePageName = escapeHtml(pageResult.pageName ?? '');
      const xVals = pageResult.xValues;
      const yVals = pageResult.yValues;

      const names = Array.isArray(pageResult.pointNames) ? pageResult.pointNames : null;
      const colorSource = drawing.colorValues?.values ?? null;

      if (drawing.pointLayer && !(pageResult.colorValues && pageResult.colorValues.length > 0 && pageResult.colorVariable)) {
        // Every point as one image from the page's values (`point-layer.js`): Plotly holds the axes' and colors' ranges.
        const extent = scatterExtent({ x: xVals, y: yVals, color: colorSource, logX: logScaleX, logY: logScaleY });
        if (extent.count === 0) continue;
        traces.push(pointLayerTrace({ pageResult, xVals, yVals, names, extent, colorValues: drawing.colorValues, color, safePageName, pointSize, pointOpacity, theme }));
        addTrend(pageResult, extent.x, () => finitePairs(xVals, yVals, logScaleX, logScaleY, null, null), color, safePageName);
        addStatistics(pageResult, extent.count, color, safePageName);
        continue;
      }

      // Filter to valid pairs for display (avoid allocating per-point objects)
      const { xData, yData, nameData, colorScaleData } = finitePairs(xVals, yVals, logScaleX, logScaleY, names, colorSource);

      if (xData.length === 0) continue;

      // Check if we have colorBy data
      const hasColorBy = pageResult.colorValues && pageResult.colorValues.length > 0 && pageResult.colorVariable;
      // Get aligned color data (must match xData/yData after filtering)
      let colorData = null;
      if (hasColorBy) {
        const colorVals = pageResult.colorValues;
        colorData = [];
        for (let j = 0; j < Math.min(xVals.length, yVals.length); j++) {
          const x = xVals[j];
          const y = yVals[j];
          if (isFiniteNumber(x) && isFiniteNumber(y)) {
            if ((logScaleX && x <= 0) || (logScaleY && y <= 0)) continue;
            colorData.push(colorVals[j] ?? 'Unknown');
          }
        }
      }

      if (useDensity && xData.length > densityThreshold && !hasColorBy) {
        // Use density plot for large datasets (only when not coloring by category)
            traces.push({
          type: 'histogram2dcontour',
          name: safePageName,
          x: xData,
          y: yData,
          colorscale: [[0, 'rgba(255,255,255,0)'], [1, color]],
          showscale: false,
          contours: {
            showlines: false
          },
          ncontours: 10,
          hoverinfo: 'none'
        });

        // Add sparse SVG scatter points on top of the density layer.
        const sampleSize = Math.min(500, xData.length);
        const step = Math.max(1, Math.floor(xData.length / sampleSize));
        const sampledX = [];
        const sampledY = [];
        for (let j = 0; j < xData.length; j += step) {
          sampledX.push(xData[j]);
          sampledY.push(yData[j]);
        }

        traces.push({
          type: PLOTLY_2D_SCATTER_TRACE_TYPE,
          mode: 'markers',
          name: safePageName,
          x: sampledX,
          y: sampledY,
          showlegend: false,
          marker: {
            color: color,
            size: pointSize * 0.8,
            opacity: pointOpacity * 0.5,
            line: { width: 0 }
          },
          hoverinfo: 'x+y'
        });
      } else if (hasColorBy && colorData) {
        // Color by categorical variable - create separate trace per category
        const categories = [...new Set(colorData)].filter(c => c != null).sort();
        const categoryColors = sharedCategoryColors;

        for (const cat of categories) {
          const catX = [];
          const catY = [];
          for (let j = 0; j < xData.length; j++) {
            if (colorData[j] === cat) {
              catX.push(xData[j]);
              catY.push(yData[j]);
            }
          }

          if (catX.length === 0) continue;
          const firstOfCategory = !listedCategories.has(cat);

          traces.push({
            type: PLOTLY_2D_SCATTER_TRACE_TYPE,
            mode: 'markers',
            // Rendered in the legend; `legendgroup` is an internal grouping key
            // that Plotly never draws, so it keeps the raw value.
            name: escapeHtml(cat),
            legendgroup: cat,
            showlegend: firstOfCategory,
            x: catX,
            y: catY,
              marker: {
                color: categoryColors.get(cat) || color,
                size: pointSize,
                opacity: pointOpacity,
                line: { width: 0 }
              },
            hovertemplate: `${escapeHtml(axisLabel(pageResult, 'x'))}: %{x:.2f}<br>` +
              `${escapeHtml(axisLabel(pageResult, 'y'))}: %{y:.2f}<br>` +
              `${escapeHtml(pageResult.colorVariable)}: ${escapeHtml(cat)}<extra></extra>`,
            hoverlabel: COMMON_HOVER_STYLE
          });
          listedCategories.add(cat);
        }
      } else {
        // Regular cross-browser SVG scatter plot.
        const colorValues = drawing.colorValues;
        traces.push({
          type: PLOTLY_2D_SCATTER_TRACE_TYPE,
          mode: 'markers',
          name: safePageName,
          x: xData,
          y: yData,
          ...(nameData === null ? {} : { text: nameData }),
          marker: {
            color: colorValues === null ? color : colorScaleData,
            ...(colorValues === null ? {} : { colorscale: COLOR_VALUES_SCALE, showscale: true, colorbar: colorBarOf(colorValues, theme) }),
            size: pointSize,
            opacity: pointOpacity,
            line: { width: 0 }
          },
          hovertemplate: hoverTemplate(pageResult, safePageName, nameData !== null, colorValues),
          hoverlabel: COMMON_HOVER_STYLE
        });
      }

      const { min: xMin, max: xMax } = getFiniteMinMax(xData);
      addTrend(pageResult, [xMin, xMax], () => ({ xData, yData }), color, safePageName);
      addStatistics(pageResult, xData.length, color, safePageName);
    }

    if (traces.length > 0) {
      for (const curve of drawing.curves) {
        traces.push({
          type: PLOTLY_2D_SCATTER_TRACE_TYPE,
          mode: 'lines',
          name: escapeHtml(curve.name),
          x: Array.from(curve.x),
          y: Array.from(curve.y),
          showlegend: false,
          line: { color: theme.text, width: 2 },
          hovertemplate: `${escapeHtml(curve.name)}<extra></extra>`,
          hoverlabel: COMMON_HOVER_STYLE
        });
      }
      traces.push(...referenceLineTraces(drawing.referenceLines));
    }

    // Build layout using BasePlot utility
    const layout = BasePlot.createLayout({
      showLegend: pageResults.length > 1
    });

    // Get variable names from first result. These are obs/var field names from
    // the dataset and axis titles are parsed for Plotly's HTML subset.
    const xVariable = escapeHtml(axisLabel(pageResults[0], 'x'));
    const yVariable = escapeHtml(axisLabel(pageResults[0], 'y'));

    layout.xaxis = {
      title: {
        text: xVariable,
        font: { family: theme.fontFamily, size: 12, color: theme.text }
      },
      type: logScaleX ? 'log' : 'linear',
      showgrid: showGrid,
      gridcolor: theme.grid,
      zeroline: false,
      tickfont: { size: 10, color: theme.textMuted }
    };

    layout.yaxis = {
      title: {
        text: yVariable,
        font: { family: theme.fontFamily, size: 12, color: theme.text }
      },
      type: logScaleY ? 'log' : 'linear',
      showgrid: showGrid,
      gridcolor: theme.grid,
      zeroline: false,
      tickfont: { size: 10, color: theme.textMuted }
    };

    layout.legend = {
      x: 1,
      y: 1,
      xanchor: 'right',
      yanchor: 'top',
      bgcolor: theme.legend.bg,
      bordercolor: theme.legend.border,
      borderwidth: 1,
      font: { size: 10 }
    };

    layout.margin = { ...SCATTER_MARGIN };
    addReferenceLines(layout, drawing.referenceLines);
    applyLegendPosition(layout, options.legendPosition);
    const legendEntries = traces
      .filter(trace => trace.showlegend !== false && trace.type !== 'histogram2dcontour')
      .map(trace => trace.name);
    const legendShown = layout.showlegend;
    // The statistics are placed for the size the plot is drawn at, and again
    // whenever it is resized (`size-fit.js`).
    const statisticsFor = element => {
      const sized = { ...layout, showlegend: legendShown };
      const annotations = placeStatistics(
        stats,
        sized,
        legendEntries,
        { width: element.clientWidth, height: element.clientHeight },
        (options.legendPosition ?? 'auto') === 'auto'
      );
      return { annotations, showlegend: sized.showlegend };
    };
    Object.assign(layout, statisticsFor(container));

    // Render with Plotly
    const config = getPlotlyConfig();
    config.scrollZoom = true;

    try {
      const Plotly = await createMinimalPlotly();
      const figure = await plottedWithPoints(container, () => Plotly.newPlot(container, traces, layout, config));
      return fitToSize(figure, () => plottedWithPoints(figure, () => Plotly.relayout(figure, statisticsFor(figure))));
    } catch (err) {
      // A cancellation (the page left while Plotly loaded) is no failure: it is passed on as it is.
      if (isCancellation(err)) throw err;
      console.error('[ScatterPlot] Render error:', err);
      throw new Error(`Failed to render scatter plot: ${err.message}`);
    }
  },

  /**
   * Update existing plot using Plotly.react for efficient updates
   * @param {Object} figure - Existing Plotly figure
   * @param {Object[]} correlationData - Correlation data
   * @param {Object} _options - Plot options; the update reads none
   * @param {LayoutEngine} layoutEngine - Layout engine instance
   * @returns {Promise<Object>} Updated Plotly figure
   */
  async update(figure, correlationData, _options, layoutEngine) {
    const Plotly = await createMinimalPlotly();
    if (typeof Plotly.purge !== 'function') {
      throw new TypeError('Scatter plot update requires Plotly.purge');
    }
    Plotly.purge(figure);

    return this.render(correlationData, _options, figure, layoutEngine);
  },

  /**
   * Export plot data as CSV
   * Exports correlation statistics and point data
   * @param {Object[]} correlationData - Correlation data
   * @param {Object} options - Plot options
   * @returns {Object} { rows, columns, metadata }
   */
  exportCSV(correlationData, options) {
    const pageResults = Array.isArray(correlationData) ? correlationData : [correlationData];
    const rows = [];

    // Summary statistics table
    const statsRows = [];
    const statsColumns = ['page', 'r', 'r_squared', 'p_value', 'slope', 'intercept', 'n'];

    for (const pr of pageResults) {
      if (!pr.xValues || !pr.yValues) continue;

      const rSquared = pr.rSquared !== undefined ? pr.rSquared : (pr.r ? pr.r * pr.r : null);
      statsRows.push({
        page: pr.pageName,
        r: pr.r?.toFixed(4) ?? 'N/A',
        r_squared: rSquared?.toFixed(4) ?? 'N/A',
        p_value: pr.pValue ?? 'N/A',
        slope: pr.slope?.toFixed(4) ?? 'N/A',
        intercept: pr.intercept?.toFixed(4) ?? 'N/A',
        n: pr.xValues?.length || 0
      });
    }

    // Point data table
    const pointColumns = ['page', 'x', 'y', 'cell_index'];
    for (const pr of pageResults) {
      if (!pr.xValues || !pr.yValues) continue;

      for (let i = 0; i < Math.min(pr.xValues.length, pr.yValues.length); i++) {
        rows.push({
          page: pr.pageName,
          x: pr.xValues[i],
          y: pr.yValues[i],
          cell_index: pr.cellIndices?.[i] ?? i
        });
      }
    }

    return {
      rows,
      columns: pointColumns,
      summaryRows: statsRows,
      summaryColumns: statsColumns,
      metadata: {
        plotType: 'scatterplot',
        xVariable: axisLabel(pageResults[0], 'x'),
        yVariable: axisLabel(pageResults[0], 'y'),
        pageCount: pageResults.length,
        exportDate: new Date().toISOString()
      }
    };
  }
};

/**
 * What an axis's values are, as the correlation read them
 * (`MultiVariableAnalysis.correlationAnalysis`: `xLabel`/`yLabel`, a gene's
 * values with their units, `geneValueLabel`).
 *
 * @param {{xLabel: string, yLabel: string}} pageResult
 * @param {'x'|'y'} axis
 * @returns {string}
 */
function axisLabel(pageResult, axis) {
  const label = pageResult?.[`${axis}Label`];
  if (typeof label !== 'string' || label.length === 0) {
    throw new TypeError(`A correlation page names what the values on its ${axis} axis are (${axis}Label)`);
  }
  return label;
}

/**
 * Compute the 95% confidence band of a linear regression
 */
function computeConfidenceBand(xData, yData, slope, intercept) {
  const n = xData.length;
  if (n < 3) {
    return {
      ciLower: () => NaN,
      ciUpper: () => NaN
    };
  }

  const xMean = mean(xData);
  const ssX = xData.reduce((a, b) => a + (b - xMean) * (b - xMean), 0);

  // Residual standard error
  const yPred = xData.map(x => slope * x + intercept);
  const residuals = yData.map((y, i) => y - yPred[i]);
  const sse = residuals.reduce((a, b) => a + b * b, 0);
  const se = Math.sqrt(sse / (n - 2));

  // The t-value of a 95% interval with a large n.
  const tValue = 1.96;

  return {
    ciLower: (x) => {
      const seY = se * Math.sqrt(1/n + ((x - xMean) * (x - xMean)) / ssX);
      return slope * x + intercept - tValue * seY;
    },
    ciUpper: (x) => {
      const seY = se * Math.sqrt(1/n + ((x - xMean) * (x - xMean)) / ssX);
      return slope * x + intercept + tValue * seY;
    }
  };
}

// Register the plot type
PlotRegistry.register(scatterPlotDefinition);

export default scatterPlotDefinition;

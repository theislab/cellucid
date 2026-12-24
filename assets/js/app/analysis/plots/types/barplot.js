/**
 * Bar Plot for Page Analysis
 *
 * Displays categorical distributions across pages as grouped or stacked bars.
 * Refactored to use PlotFactory for reduced code duplication.
 *
 * A page is `{pageName, values}`, its bars the counts of its values; or it
 * gives its bars: `{pageName, categories, heights, heightsLabel}` (every
 * page then gives them), drawn as given (`sortBy: 'none'` keeps their
 * order), the value axis titled `heightsLabel`. Such a page may carry a
 * line over its bars on a second value axis, `line: {values, name}`, one
 * value a category (a cumulative share). A caller may mark categories,
 * `markers: [{category, label}]`: a dashed line through the bar, labelled
 * above the plot. Without these it draws as it always has. A mark is placed
 * by its bar's position: Plotly reads a name that looks like a number (the
 * resolution "1") as a position on a category axis, not as the name.
 */

import { PlotFactory } from '../plot-factory.js';
import { PlotRegistry } from '../../shared/plot-registry-utils.js';
import { PlotHelpers } from '../../core/plugin-contract.js';
import { hoverStyle } from '../plot-base.js';
import { PLOTLY_2D_SCATTER_TRACE_TYPE } from '../plotly-loader.js';
import { getPlotTheme } from '../../shared/plot-theme.js';
import { escapeHtml } from '../../../utils/dom-utils.js';
import { formatCount, formatPercent, formatSignificant } from '../../../../utils/format-units.js';
import { ContractError } from '../../../../utils/errors.js';
import { namesWithin, widestOf } from '../text-measure.js';
import { AXES_BY_ORIENTATION } from '../../shared/plot-name-options.js';

/**
 * Whether the pages give their bars (`categories` and `heights`) rather than
 * values to count; every page does one or the other.
 * @param {Object[]} pageData
 */
function givesBars(pageData) {
  const given = pageData.filter(pd => pd.heights !== undefined);
  if (given.length === 0) return false;
  if (given.length !== pageData.length) {
    throw new ContractError('bar-plot-bars-some-pages', 'Every bar plot page gives its bars (categories and heights), or none does');
  }
  for (const pd of pageData) {
    if (!Array.isArray(pd.categories) || (!Array.isArray(pd.heights) && !ArrayBuffer.isView(pd.heights)) ||
      pd.categories.length !== pd.heights.length || typeof pd.heightsLabel !== 'string' || pd.heightsLabel.length === 0) {
      throw new ContractError('bar-plot-bars', 'A bar plot page that gives its bars has categories, heights of the same length, and heightsLabel');
    }
    if (pd.line !== undefined && ((!Array.isArray(pd.line?.values) && !ArrayBuffer.isView(pd.line?.values)) ||
      pd.line.values.length !== pd.categories.length || typeof pd.line.name !== 'string' || pd.line.name.length === 0)) {
      throw new ContractError('bar-plot-line', "A bar plot page's line is {values: one a category, name: text}");
    }
  }
  return true;
}

/** Each category's bar height on a page that gives its bars. */
function heightsOf(pd) {
  const heights = new Map();
  pd.categories.forEach((category, i) => heights.set(category, (heights.get(category) ?? 0) + pd.heights[i]));
  return heights;
}

/** The categories drawn, in their order: of the counts, or of the bars given. */
function sortedCategoriesOf(pageData, sortBy) {
  if (!givesBars(pageData)) return PlotFactory.getSortedCategories(pageData, sortBy);
  const merged = new Map();
  for (const pd of pageData) {
    for (const [category, height] of heightsOf(pd)) merged.set(category, (merged.get(category) ?? 0) + height);
  }
  return PlotHelpers.sortCategories(merged, sortBy);
}

/**
 * Whether each category is one page's alone (a field grouped by itself: each group is one category). Places kept
 * beside each other would then stand empty, each bar a sliver out of its middle: they are drawn over one another
 * instead, and a page draws nothing where it has no bar, whose zero would lie on the other's number.
 */
function eachInItsPlace(pageData) {
  if (pageData.length < 2) return false;
  const given = givesBars(pageData);
  const taken = new Set();
  return pageData.every(pd => [...(given ? heightsOf(pd) : PlotHelpers.countCategories(pd.values))].every(([category, height]) => {
    if (height === 0) return true;
    if (taken.has(category)) return false;
    taken.add(category);
    return true;
  }));
}

/** The markers of `options`, checked. */
function markersOf(options) {
  const markers = options.markers ?? [];
  if (!Array.isArray(markers) || markers.some(marker => (
    marker?.category === undefined || marker.category === null ||
    typeof marker.label !== 'string' || marker.label.length === 0))) {
    throw new ContractError('bar-plot-marker', 'A bar plot marker is {category, label: text}');
  }
  return markers;
}

/** What the names beside bars that lie take of the plot's width at most, and the room between them and the bars in px. */
const ROW_NAMES_SHARE = 0.45;
const ROW_NAMES_GAP = 10;

/**
 * Name the bars that lie, as many as the plot's height has room for, the
 * first and the last among them (`spreadTickIndices`): each name whole where the plot has room for it
 * beside the bars, else cut where the names are alike (`namesWithin`).
 * Escaped after the cut: Plotly parses tick text for its HTML subset, and
 * `tickvals` match the trace's own.
 *
 * @param {Object} layout
 * @param {ReadonlyArray<unknown>} categories
 * @param {{width: number, height: number}} viewport - The plot's size in px
 */
function nameRows(layout, categories, { width, height }) {
  const theme = getPlotTheme();
  const font = { family: theme.fontFamily, size: theme.tickFontSize };
  const room = PlotFactory.verticalTickCapacity({ available: height - layout.margin.t - layout.margin.b, fontSize: font.size });
  const named = PlotFactory.spreadTickIndices(categories.length, Math.max(2, Math.min(categories.length, room))).map(index => categories[index]);
  const names = namesWithin(named.map(String), font, width * ROW_NAMES_SHARE);
  Object.assign(layout.yaxis, { tickmode: 'array', tickvals: named.map(name => escapeHtml(name)), ticktext: names.map(name => escapeHtml(name)) });
  layout.margin.l = Math.ceil(widestOf(names, font)) + ROW_NAMES_GAP;
}

const barplotDefinition = {
  id: 'barplot',
  name: 'Bar plot',
  description: 'Compare categorical distributions across pages',
  supportedTypes: ['categorical'],
  // Its pages' labels are counted before the draw (`PlotFactory.countCategoriesBeforeDraw`).
  countsCategories: true,
  // What one mark stands for (`plot-picture.js` `marksOf`): a bar is a category's count of cells.
  marks: 'groups',
  supportedLayouts: ['side-by-side', 'grouped', 'stacked', 'overlay'],

  // What a person can write of its axes (`plot-name-options.js`).
  axes: AXES_BY_ORIENTATION,

  defaultOptions: {
    orientation: 'vertical',
    showValues: false,
    sortBy: 'count',
    normalize: false,
    barMode: 'group',
    showLegend: true,
    logScale: false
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
    sortBy: {
      type: 'select',
      label: 'Sort by',
      options: [
        { value: 'count', label: 'Count' },
        { value: 'name', label: 'Name' },
        { value: 'none', label: 'As in the legend' }
      ]
    },
    normalize: { type: 'checkbox', label: 'Percentages' },
    logScale: { type: 'checkbox', label: 'Log scale' },
    showValues: { type: 'checkbox', label: 'Value labels' },
    barMode: {
      type: 'select',
      label: 'Arrangement',
      options: [
        { value: 'group', label: 'Grouped' },
        { value: 'stack', label: 'Stacked' },
        { value: 'overlay', label: 'Overlay' }
      ]
    }
  },

  buildTraces(pageData, options, layoutEngine) {
    const { orientation = 'vertical', showValues = false, sortBy = 'count', normalize = false } = options;
    const given = givesBars(pageData);
    const sortedCategories = sortedCategoriesOf(pageData, sortBy);
    const absent = eachInItsPlace(pageData) ? null : 0;
    // Category names come from the dataset and land on a Plotly category axis,
    // which parses Plotly's HTML subset. Keep the raw list for count lookups and
    // escape a parallel copy for display.
    const displayCategories = sortedCategories.map(cat => escapeHtml(cat));

    const traces = PlotFactory.createTraces({
      pageData, options, layoutEngine,
      traceBuilder: (pd, color, i, opts) => {
        const pageCounts = given ? heightsOf(pd) : PlotHelpers.countCategories(pd.values);
        const total = given
          ? [...pageCounts.values()].reduce((sum, height) => sum + height, 0)
          : pd.cellCount || pd.values.length;
        const values = sortedCategories.map(cat => pageCounts.get(cat) || absent);
        const displayValues = normalize ? values.map(v => v === null ? null : total > 0 ? (v / total) * 100 : 0) : values;
        const safePageName = escapeHtml(String(pd.pageName || ''));

        const trace = {
          name: safePageName,
          type: 'bar',
          marker: { color, line: { color: 'rgba(0,0,0,0.1)', width: 0.5 } },
          // The axis may draw a name cut (`fitCategoricalTickLabels`): the bar says it in full.
          customdata: displayCategories,
          hovertemplate: normalize
            ? `${safePageName}<br>%{customdata}: %{${orientation === 'vertical' ? 'y' : 'x'}:.1f}%<extra></extra>`
            : `${safePageName}<br>%{customdata}: %{${orientation === 'vertical' ? 'y' : 'x'}:,}<extra></extra>`,
          hoverlabel: hoverStyle()
        };

        if (orientation === 'vertical') {
          trace.x = displayCategories;
          trace.y = displayValues;
        } else {
          trace.x = displayValues;
          trace.y = displayCategories;
          trace.orientation = 'h';
        }

        if (showValues) {
          // In full, as the axis would say it: the label is there to be read off, and a file has no pointer.
          trace.text = displayValues.map(v => v === null ? '' : normalize ? formatPercent(v, 1) : Number.isInteger(v) ? formatCount(v) : formatSignificant(v));
          trace.textposition = 'outside';
          trace.textfont = { size: 9 };
          // The longest bar ends near the plot's edge: its number runs on into the margin.
          trace.cliponaxis = false;
        }

        if (pd.line === undefined) return trace;
        // The page's line, at its bars, on the second value axis.
        const lineOf = new Map(pd.categories.map((category, at) => [category, pd.line.values[at]]));
        const lineValues = sortedCategories.map(cat => lineOf.get(cat) ?? null);
        const lineName = escapeHtml(pd.line.name);
        const line = {
          type: PLOTLY_2D_SCATTER_TRACE_TYPE,
          mode: 'lines+markers',
          name: lineName,
          showlegend: false,
          line: { color, width: 2 },
          marker: { color, size: 4, line: { width: 0 } },
          customdata: displayCategories,
          hovertemplate: `${lineName}<br>%{customdata}: %{${orientation === 'vertical' ? 'y' : 'x'}:.3~g}<extra></extra>`,
          hoverlabel: hoverStyle()
        };
        if (orientation === 'vertical') Object.assign(line, { x: displayCategories, y: lineValues, yaxis: 'y2' });
        else Object.assign(line, { x: lineValues, y: displayCategories, xaxis: 'x2' });
        return [trace, line];
      }
    });
    return traces;
  },

  buildLayout(pageData, options, _layoutEngine, viewport) {
    const { sortBy = 'count', barMode = 'group', orientation = 'vertical', normalize = false } = options;
    const sortedCategories = sortedCategoriesOf(pageData, sortBy);
    const layout = PlotFactory.createLayout({ pageData, options, custom: { barmode: barMode === 'group' && eachInItsPlace(pageData) ? 'overlay' : barMode } });
    PlotFactory.configureCategoricalAxes(layout, { categories: sortedCategories, options });
    if (orientation === 'horizontal' && viewport?.width > 0 && viewport?.height > 0) nameRows(layout, sortedCategories, viewport);
    if (!givesBars(pageData)) return layout;
    const theme = getPlotTheme();
    const valueAxis = orientation === 'vertical' ? 'yaxis' : 'xaxis';
    if (!normalize) layout[valueAxis].title = escapeHtml(pageData[0].heightsLabel);
    const line = pageData.find(pd => pd.line !== undefined)?.line ?? null;
    if (line !== null) {
      const lineAxis = orientation === 'vertical'
        ? { overlaying: 'y', side: 'right' }
        : { overlaying: 'x', side: 'top' };
      // The line's own axis, in the theme's words and ticks; the plot keeps room for it at every width (automargin),
      // and the names along the bars are fitted to what a tick of four characters and the title leave them.
      if (orientation === 'vertical') layout.margin.r = Math.max(layout.margin.r, Math.ceil(theme.titleFontSize * 1.3 + theme.tickFontSize * 4 * 0.58 + 8));
      layout[`${valueAxis}2`] = {
        ...lineAxis,
        title: { text: escapeHtml(line.name), font: { family: theme.fontFamily, size: theme.titleFontSize, color: theme.text } },
        tickfont: { family: theme.fontFamily, size: theme.tickFontSize, color: theme.textMuted },
        rangemode: 'tozero', showgrid: false, zeroline: false, automargin: true,
      };
    }
    const markers = markersOf(options);
    if (markers.length > 0) {
      const across = orientation === 'vertical';
      const names = sortedCategories.map(String);
      // A category with no bar has no place to mark.
      const placed = markers.map(marker => ({ label: marker.label, at: names.indexOf(String(marker.category)) })).filter(({ at }) => at >= 0);
      layout.shapes = [...(layout.shapes ?? []), ...placed.map(({ at }) => ({
        type: 'line',
        ...(across
          ? { xref: 'x', yref: 'paper', x0: at, x1: at, y0: 0, y1: 1 }
          : { xref: 'paper', yref: 'y', x0: 0, x1: 1, y0: at, y1: at }),
        line: { width: 1, dash: 'dash', color: theme.textMuted }
      }))];
      layout.annotations = [...(layout.annotations ?? []), ...placed.map(({ label, at }) => ({
        text: escapeHtml(label),
        showarrow: false,
        font: { family: theme.fontFamily, size: 10, color: theme.text },
        ...(across
          ? { xref: 'x', yref: 'paper', x: at, y: 1, yanchor: 'bottom' }
          : { xref: 'paper', yref: 'y', x: 1, y: at, xanchor: 'left' })
      }))];
    }
    return layout;
  },

  async render(pageData, options, container, layoutEngine) {
    return PlotFactory.render({ definition: this, pageData, options, container, layoutEngine });
  },

  exportCSV(pageData, options) {
    const { sortBy = 'count' } = options;
    const categories = sortedCategoriesOf(pageData, sortBy);
    if (givesBars(pageData)) {
      const columns = ['category', ...pageData.map(pd => `${pd.pageName}_${pd.heightsLabel}`)];
      const heights = pageData.map(heightsOf);
      return {
        rows: categories.map(category => Object.fromEntries([
          ['category', category],
          ...pageData.map((pd, i) => [`${pd.pageName}_${pd.heightsLabel}`, heights[i].get(category) ?? 0])
        ])),
        columns,
        metadata: { plotType: 'barplot', categoryCount: categories.length, pageCount: pageData.length, exportDate: new Date().toISOString() }
      };
    }
    return PlotFactory.exportCategoricalCSV(pageData, {
      categories,
      metadata: { plotType: 'barplot' }
    });
  }
};

PlotRegistry.register(barplotDefinition);
export default barplotDefinition;

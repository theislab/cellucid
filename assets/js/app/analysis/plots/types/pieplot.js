/**
 * Pie/Donut Chart Plot Type
 *
 * Shows proportions within a single page or side-by-side for multiple pages.
 * Supports donut variant for better readability.
 * Refactored to use PlotFactory for reduced code duplication.
 *
 * A page's values are the labels of a field's categories, and it carries the
 * field's key (`categoryKey`, `../category-key.js`): each slice is drawn in
 * the color and under the name the field's legend gives its category; the
 * slice of the categories past `maxCategories` ("Other") in the theme's
 * muted ink. The pies of several pages are cut into the same slices in the
 * same order (`pieSlices`), so one legend names them all and "Other" is the
 * same categories in each.
 */

import { PlotFactory } from '../plot-factory.js';
import { PlotRegistry } from '../../shared/plot-registry-utils.js';
import { BasePlot, hoverStyle } from '../plot-base.js';
import { PlotHelpers } from '../../core/plugin-contract.js';
import { getPlotTheme } from '../../shared/plot-theme.js';
import { escapeHtml } from '../../../utils/dom-utils.js';
import { keyEntryOf, plotCategoryKey } from '../category-key.js';

/** The slice of the categories past `maxCategories`. */
const OTHER = Symbol('other');

/** The size of the text on the slices, in pixels. */
const PIE_TEXT_SIZE = 10;

/**
 * The slices of the pages' pies, the same ones in the same order in each:
 * the largest first (`sortByValue`), by the mean of a category's shares, each
 * page weighing the same whatever its cells; else the order of the field's
 * legend. Of more than `maxCategories`, the smallest are one slice, `OTHER`.
 *
 * @param {Object[]} pageData
 * @param {{maxCategories: number, sortByValue: boolean}} options
 * @returns {{slices: Array<{label: unknown, name: string}>, key: ReturnType<typeof plotCategoryKey>, counts: number[][]}}
 *   `counts[page][slice]`: the page's cells in a slice
 */
function pieSlices(pageData, { maxCategories, sortByValue }) {
  const key = plotCategoryKey(pageData);
  const pages = pageData.map(pd => PlotHelpers.countCategories(pd.values));
  const shares = new Map();
  for (const page of pages) {
    const total = sum(page.values());
    for (const [label, count] of page) shares.set(label, (shares.get(label) ?? 0) + count / total);
  }
  const bySize = [...shares.keys()].sort((a, b) => shares.get(b) - shares.get(a));
  const kept = bySize.length > maxCategories ? bySize.slice(0, maxCategories - 1) : bySize;
  const rest = bySize.slice(kept.length);
  if (!sortByValue) {
    const legend = [...key.values()];
    const place = new Map(kept.map(label => [label, legend.indexOf(keyEntryOf(key, label))]));
    kept.sort((a, b) => place.get(a) - place.get(b));
  }
  const slices = kept.map(label => ({ label, name: keyEntryOf(key, label).name }));
  if (rest.length > 0) slices.push({ label: OTHER, name: 'Other' });
  const counts = pages.map(page => slices.map(({ label }) => (
    label === OTHER ? sum(rest.map(other => page.get(other) ?? 0)) : page.get(label) ?? 0
  )));
  return { slices, key, counts };
}

const sum = values => [...values].reduce((total, value) => total + value, 0);

/** The part of the figure each page's pie stands in, its title within: up to three in a row. */
function pieDomains(count) {
  const cols = Math.min(count, 3);
  const rows = Math.ceil(count / cols);
  const xGap = 0.05;
  const yGap = 0.08;
  const width = (1 - xGap * (cols - 1)) / cols;
  const height = (1 - yGap * (rows - 1)) / rows;
  return Array.from({ length: count }, (_, index) => {
    const x = (index % cols) * (width + xGap);
    const y = (rows - 1 - Math.floor(index / cols)) * (height + yGap);
    return { x: [x, x + width], y: [y, y + height] };
  });
}

const pieplotDefinition = {
  id: 'pieplot',
  name: 'Pie / Donut',
  description: 'Proportions within pages',
  supportedTypes: ['categorical'],
  // Its pages' labels are counted before the draw (`PlotFactory.countCategoriesBeforeDraw`).
  countsCategories: true,
  // What one mark stands for (`plot-picture.js` `marksOf`): a slice is a category's count of cells.
  marks: 'groups',
  /** The categories of the pages' field it draws in their legend's colors, by their names: those with a slice of their own. */
  categoriesDrawn: (pageData, options) => pieSlices(pageData, options).slices.filter(({ label }) => label !== OTHER).map(({ name }) => name),
  supportedLayouts: ['side-by-side', 'grid'],

  // The legend names every slice, so the slices carry their shares alone unless a person asks for the names too.
  defaultOptions: { donut: true, showPercent: true, showLabels: false, maxCategories: 10, sortByValue: true },

  optionSchema: {
    donut: { type: 'checkbox', label: 'Donut style' },
    showPercent: { type: 'checkbox', label: 'Show percentages' },
    showLabels: { type: 'checkbox', label: 'Show category labels' },
    maxCategories: { type: 'range', label: 'Max categories', min: 3, max: 20, step: 1 },
    sortByValue: { type: 'checkbox', label: 'Sort by value' }
  },

  buildTraces(pageData, options) {
    const theme = getPlotTheme();
    const { slices, key, counts } = pieSlices(pageData, options);
    const domains = pieDomains(pageData.length);
    // Slice labels are dataset category values; Plotly parses its HTML subset
    // in slice text, the legend, and the `%{label}` hover substitution.
    const labels = slices.map(slice => escapeHtml(slice.name));
    const colors = slices.map(({ label }) => (label === OTHER ? theme.textMuted : keyEntryOf(key, label).color));

    return pageData.map((pd, index) => {
      const name = escapeHtml(pd.pageName ?? '');
      return {
        type: 'pie',
        labels,
        values: counts[index],
        name,
        // A title of the trace's own: Plotly keeps its place above the pie at every size.
        title: { text: `<b>${name}</b>`, position: 'top center', font: { family: theme.fontFamily, size: theme.legendFontSize, color: theme.textStrong } },
        hole: options.donut ? 0.4 : 0,
        domain: domains[index],
        sort: false,
        direction: 'clockwise',
        textinfo: options.showPercent && options.showLabels ? 'label+percent'
          : options.showPercent ? 'percent' : options.showLabels ? 'label' : 'none',
        textposition: 'inside',
        insidetextorientation: options.showLabels ? 'auto' : 'horizontal',
        // No color: Plotly writes on each slice in black or white, whichever its color lets one read.
        textfont: { family: theme.fontFamily, size: PIE_TEXT_SIZE },
        marker: { colors, line: { width: 1, color: theme.plotBg } },
        hovertemplate: `%{label}: %{value} (%{percent})<extra>${name}</extra>`,
        hoverlabel: hoverStyle(),
        // Plotly names a label once, however many pies hold it.
        showlegend: true
      };
    });
  },

  buildLayout() {
    const layout = BasePlot.createLayout({ showLegend: true });
    layout.margin = { l: 20, r: 20, t: 20, b: 20 };
    // A slice too small for its text at a size one can read has none: the legend names it, a hover counts it.
    layout.uniformtext = { minsize: PIE_TEXT_SIZE - 1, mode: 'hide' };
    // No explicit `layout.height`: the render slot owns the box. A pixel height
    // here overflows the sidebar preview (painting over the Expand button and
    // swallowing its clicks) and leaves a dead band in the expanded overlay,
    // because Plotly stops autosizing as soon as a height is given.
    return layout;
  },

  async render(pageData, options, container, layoutEngine) {
    return PlotFactory.render({ definition: this, pageData, options, container, layoutEngine });
  },

  exportCSV(pageData, options) {
    const { slices, counts } = pieSlices(pageData, options);
    const rows = pageData.flatMap((pd, page) => {
      const total = sum(counts[page]);
      return slices.map(({ name }, slice) => ({
        page: pd.pageName, category: name, count: counts[page][slice], percent: (total > 0 ? (counts[page][slice] / total) * 100 : 0).toFixed(2)
      }));
    });
    return { rows, columns: ['page', 'category', 'count', 'percent'], metadata: { plotType: 'pieplot', pageCount: pageData.length, maxCategories: options.maxCategories, exportDate: new Date().toISOString() } };
  }
};

PlotRegistry.register(pieplotDefinition);
export default pieplotDefinition;

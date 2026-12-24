/**
 * Heatmap Plot Type
 *
 * Matrix view comparing multiple categorical variables across pages.
 * Shows category counts as a color-coded grid.
 * Refactored to use PlotFactory for reduced code duplication.
 */

import { PlotFactory } from '../plot-factory.js';
import { PlotRegistry } from '../../shared/plot-registry-utils.js';
import { PlotHelpers } from '../../core/plugin-contract.js';
import { BasePlot, hoverStyle } from '../plot-base.js';
import { colorBarOf } from '../color-bar.js';
import { gridAxis, gridFrame, leastGrid } from '../grid-frame.js';
import { plotColorScale } from '../../shared/plot-theme.js';
import { escapeHtml } from '../../../utils/dom-utils.js';
import { setOwnDataProperty } from '../../../../utils/exact-record.js';
import { formatCount, formatPercent, formatSignificant } from '../../../../utils/format-units.js';

/**
 * The table the heatmap draws: each category's count in each page, or its
 * share of the row, the column or the whole, with what the color bar says and,
 * where the values are shown, what each cell writes.
 * The counts are those each page was published with (no cell is visited on
 * a redraw), and shares of nothing are counts of 0.
 *
 * @param {Object[]} pageData
 * @param {{colorscale: string, normalize: 'none'|'row'|'column'|'total', sortRows: boolean, showValues: boolean}} options
 */
function tableOf(pageData, { colorscale, normalize, sortRows, showValues }) {
  const counts = pageData.map(pd => PlotHelpers.countCategories(pd.values));
  const categories = PlotFactory.getSortedCategories(pageData, sortRows ? 'count' : 'none');
  const pages = pageData.map(pd => pd.pageName);
  const cells = categories.map(category => counts.map(page => page.get(category) || 0));
  const sum = numbers => numbers.reduce((total, each) => total + each, 0);
  const columns = pages.map((_, page) => sum(cells.map(row => row[page])));
  const all = sum(columns);
  const values = cells.map(row => row.map((count, page) => {
    const of = normalize === 'row' ? sum(row) : normalize === 'column' ? columns[page] : normalize === 'total' ? all : 0;
    return of > 0 ? (count / of) * 100 : count;
  }));
  const bar = colorBarOf(colorscale, { zauto: true }, values, normalize === 'none' ? formatCount : value => formatSignificant(value, 2));
  const words = normalize === 'none' ? count => PlotHelpers.formatNumber(count, 0) : share => formatPercent(share, 1);
  return { counts: cells, categories, pages, values, written: showValues ? values.map(row => row.map(words)) : null, bar, title: normalize === 'none' ? 'Count' : '%' };
}

/** The table as its frame knows it (`grid-frame.js`). */
const gridOf = ({ categories, pages, bar, title, written }) => ({
  rows: { names: categories, all: true },
  columns: { names: pages, all: true },
  trees: { above: false, beside: false },
  scales: [{ title, ticks: bar.ticks }],
  values: written,
});

const heatmapDefinition = {
  id: 'heatmap',
  name: 'Heatmap',
  description: 'Matrix view of category distributions',
  supportedTypes: ['categorical'],
  // Its pages' labels are counted before the draw (`PlotFactory.countCategoriesBeforeDraw`).
  countsCategories: true,
  // What one mark stands for (`plot-picture.js` `marksOf`): a cell of the matrix is a count of a category.
  marks: 'groups',
  supportedLayouts: ['single'],
  supportsLegend: false,
  // Its frame names its axes for the box (`grid-frame.js`).
  fitTickLabels: () => false,

  // What a person can write of its axes (`plot-name-options.js`).
  axes: { x: 'name', y: 'name' },
  writesAxisNames: () => true,

  defaultOptions: { colorscale: 'Blues', showValues: true, normalize: 'row', sortRows: true },

  optionSchema: {
    colorscale: {
      type: 'select', label: 'Colors',
      options: [
        { value: 'Blues', label: 'Blues' }, { value: 'Reds', label: 'Reds' },
        { value: 'Greens', label: 'Greens' }, { value: 'Viridis', label: 'Viridis' },
        { value: 'YlOrRd', label: 'Yellow-Red' }, { value: 'RdBu', label: 'Blue-Red' }
      ]
    },
    normalize: {
      type: 'select', label: 'Normalize',
      options: [
        { value: 'none', label: 'Raw counts' }, { value: 'row', label: 'By row (%)' },
        { value: 'column', label: 'By column (%)' }, { value: 'total', label: 'By total (%)' }
      ]
    },
    showValues: { type: 'checkbox', label: 'Show values where they fit' },
    sortRows: { type: 'checkbox', label: 'Sort categories' }
  },

  buildTraces(pageData, options, _layoutEngine, viewport) {
    const { colorscale } = options;
    const table = tableOf(pageData, options);
    const { colorbars: [colorbar], values } = gridFrame(gridOf(table), viewport);

    // Plotly's SVG heatmap, with or without the values: its WebGL one
    // (`heatmapgl`) draws no category axis and smooths the cells into one
    // another.
    // Axis coordinates double as tick labels and as the `%{x}` / `%{y}` hover
    // substitutions, both of which Plotly parses for its HTML subset. Page names
    // and category values are untrusted, so display escaped copies while the raw
    // lists stay behind for count lookups and CSV export.
    return [{
      type: 'heatmap',
      z: table.values,
      x: table.pages.map(name => escapeHtml(name)),
      y: table.categories.map(cat => escapeHtml(cat)),
      ...values,
      colorscale: plotColorScale(colorscale),
      ...table.bar.middle,
      showscale: colorbar !== null,
      colorbar,
      hovertemplate: '%{y}<br>%{x}: %{z:.1f}<extra></extra>',
      hoverlabel: hoverStyle()
    }];
  },

  buildLayout(pageData, options, _layoutEngine, viewport) {
    const layout = BasePlot.createLayout({ showLegend: false });
    const table = tableOf(pageData, options);
    const frame = gridFrame(gridOf(table), viewport);
    // Pages and categories by their names, numbers or not: Plotly makes an axis whose names are all numbers a linear one.
    layout.xaxis = gridAxis(table.pages, frame.columns, frame.cells.x);
    layout.yaxis = { ...gridAxis(table.categories, frame.rows, frame.cells.y), autorange: 'reversed' };
    layout.margin = frame.margin;
    if (viewport.onPaper === true && frame.note !== null) layout.meta = { cellucidNote: frame.note };
    return layout;
  },

  /** The box that names every category and page (`plot-file.js`). */
  leastSize(pageData, box, options) {
    return leastGrid(gridOf(tableOf(pageData, options)), box);
  },

  async render(pageData, options, container, layoutEngine) {
    return PlotFactory.render({ definition: this, pageData, options, container, layoutEngine });
  },

  exportCSV(pageData, options) {
    const { normalize } = options;
    const { counts, values, categories, pages } = tableOf(pageData, options);
    const columns = ['category', ...pages.map(n => `${n}_count`), ...pages.map(n => `${n}_normalized`)];
    const rows = categories.map((category, i) => {
      const row = { category };
      pages.forEach((page, j) => {
        setOwnDataProperty(row, `${page}_count`, counts[i][j]);
        setOwnDataProperty(row, `${page}_normalized`, values[i][j].toFixed(2));
      });
      return row;
    });

    return { rows, columns, metadata: { plotType: 'heatmap', normalize, categoryCount: categories.length, pageCount: pageData.length, exportDate: new Date().toISOString() } };
  }
};

PlotRegistry.register(heatmapDefinition);
export default heatmapDefinition;

/**
 * The changes of genes, or sets, in several comparisons: a row a gene, a
 * column a comparison, the color its change on one scale for all, centered at
 * no change. Stars are each comparison's own adjusted p. A cell that is gray
 * with a dash was not tested, which is not "no change", and its hover says
 * why. The line above says what the marks are, on the page and in a file.
 *
 * Its frame is that of every plot of rows and columns (`../grid-frame.js`),
 * its trees those of the marker heatmap (`../grid-trees.js`).
 */

import { PlotFactory } from '../plot-factory.js';
import { PlotRegistry } from '../../shared/plot-registry-utils.js';
import { BasePlot, hoverStyle } from '../plot-base.js';
import { colorBarOf } from '../color-bar.js';
import { gridAxis, gridFrame, leastGrid } from '../grid-frame.js';
import { drawTrees, followTrees, treeAxes } from '../grid-trees.js';
import { TOOLBAR_ROOM, linesWithin, textHeight, textWidth } from '../text-measure.js';
import { getPlotTheme, plotColorScale } from '../../shared/plot-theme.js';
import { LEVELS } from '../../stats/significance.js';
import { escapeHtml } from '../../../utils/dom-utils.js';
import { setOwnDataProperty } from '../../../../utils/exact-record.js';
import { formatPValue } from '../../../../utils/format-units.js';
import { ContractError } from '../../../../utils/errors.js';

/**
 * @typedef {Object} ComparisonHeatmapData
 * @property {import('../../compare/compared-heatmap.js').ComparedHeatmap} heatmap
 * @property {string[]} rows - What each gene is called
 * @property {string[]} columns - What each comparison is called
 * @property {string} axis - What number the color is
 * @property {string} short - As a hover names it
 * @property {{rows: Object|null, columns: Object|null}} trees - Their trees, their leaves' places in the order drawn; null: none
 * @property {number[]} breaks - The rows a line stands above
 * @property {string} emptyText - Said in its place where it has no row
 */

const COLORS = 'RdBu';
const DASH = '–';
/** A cell not tested: a gray that is none of the scale's, whose middle is nearly white, and its dash. */
const UNTESTED = '#c3c8cf';
const UNTESTED_MARK = '#374151';
/** The size of the line above the marks, and what it leaves to the edge of the box and to the marks, in px. */
const KEY_SIZE = 10;
const KEY_EDGE = 4;
/** A row's height in the panel, in px: its name in the largest size, and what sets it off the next. */
const ROW = 13;
/** The least of a panel this plot takes, in px. */
const LEAST_HEIGHT = 240;

/** @param {any} data @returns {ComparisonHeatmapData} */
function requireHeatmap(data) {
  const { heatmap, rows, columns } = data ?? {};
  if (!Array.isArray(heatmap?.change) || heatmap.change.length !== rows?.length || heatmap.change.some(row => row.length !== columns?.length)) {
    throw new ContractError('comparison-heatmap-data', 'A heatmap of comparisons has a name for each of its rows and columns (compare/compared-heatmap.js comparedHeatmap)');
  }
  return data;
}

const isAny = (heatmap, read) => heatmap.change.some((row, r) => row.some((_, c) => read(r, c)));
const isUntested = heatmap => (r, c) => heatmap.why[r][c] !== null;

/** What stands above the marks, a part a mark, given whether the cells have room for them. */
function keyParts(heatmap, isWritten) {
  const stars = isAny(heatmap, (r, c) => heatmap.stars[r][c] !== '');
  const untested = isAny(heatmap, isUntested(heatmap));
  return [
    ...(!stars ? [] : isWritten ? [`Adj. p ${LEVELS.map(({ stars: mark, most }) => `${mark} ≤ ${most}`).join(', ')}`] : ['Larger: with stars']),
    ...(!untested ? [] : [`${isWritten ? DASH : 'Gray'} not tested`]),
  ];
}

/** Those parts in one line, or from a line each where one has no room for all. */
function keyLines(parts, font, room) {
  const whole = parts.join(' · ');
  return whole === '' ? [] : textWidth(whole, font) <= room ? [whole] : parts.flatMap(part => linesWithin(part, font, room).map(line => line.trim()));
}

/** The plot at a size: its frame under the room of the line above, and that line. @param {ComparisonHeatmapData} data @param {{width: number, height: number, onPaper?: boolean}} box */
function framed({ heatmap, rows, columns, axis, trees }, box) {
  const { change, stars, limit } = heatmap;
  const range = { zauto: false, zmin: -limit, zmax: limit };
  const words = change.map((row, r) => row.map((_, c) => (isUntested(heatmap)(r, c) ? DASH : stars[r][c])));
  const grid = {
    rows: { names: rows, all: true }, columns: { names: columns, all: true },
    trees: { above: trees.columns !== null, beside: trees.rows !== null },
    scales: [{ title: axis, ticks: colorBarOf(COLORS, range, change).ticks }], values: words,
  };
  const font = { family: getPlotTheme().fontFamily, size: KEY_SIZE };
  const linesOf = isWritten => keyLines(keyParts(heatmap, isWritten), font, box.width - 2 * KEY_EDGE);
  const count = Math.max(linesOf(true).length, linesOf(false).length);
  // On the page the first lines stand in the room the toolbar has when the pointer is there.
  const keyRoom = count === 0 ? 0 : Math.max(0, Math.ceil(textHeight(count, KEY_SIZE)) + 2 * KEY_EDGE - (box.onPaper === true ? 0 : TOOLBAR_ROOM));
  return { grid, range, words, font, keyRoom, linesOf };
}

const comparisonHeatmapDefinition = {
  id: 'comparison-heatmap',
  name: 'Heatmap of comparisons',
  description: 'The changes of genes or sets in several comparisons',
  supportedTypes: ['compare'],
  // A cell is a gene's test in one comparison (`plot-picture.js` `marksOf`).
  marks: 'groups',
  supportedLayouts: ['single'],
  supportsLegend: false,
  // Its frame names its axes for the box (`grid-frame.js`).
  fitTickLabels: () => false,
  // What a person can write of its axes (`plot-name-options.js`).
  axes: { x: 'name', y: 'name' },
  writesAxisNames: () => true,
  defaultOptions: {},
  optionSchema: {},

  /** @param {ComparisonHeatmapData} data */
  buildTraces(data, _options, _layoutEngine, viewport) {
    const { heatmap, rows, columns, short, trees } = requireHeatmap(data);
    if (rows.length === 0) return [];
    const { grid, range, keyRoom } = framed(data, viewport);
    const frame = gridFrame(grid, { ...viewport, height: viewport.height - keyRoom });
    const { colorbars: [colorbar] } = frame;
    // A square without a number says nothing of its own (Plotly would say 0.00), so the pointer reads the trace that has it.
    const shown = { ...frame.values, x: columns.map(escapeHtml), y: rows.map(escapeHtml), hoverlabel: hoverStyle(), hoverongaps: false };
    // Plotly writes a square's words without its number too: each trace writes its own squares' alone.
    const written = isOwn => (frame.values === null ? {} : { text: frame.values.text.map((row, r) => row.map((words, c) => (isOwn(r, c) ? words : ''))) });
    const untested = isUntested(heatmap);
    const reasonFont = { family: getPlotTheme().fontFamily, size: KEY_SIZE + 2 };
    const reasonWords = reason => linesWithin(reason, reasonFont, Math.max(120, viewport.width - 40)).map(escapeHtml).join('<br>');
    return [
      // The cells not tested lie under the others, which are empty there: Plotly draws no cell without a number.
      {
        ...shown, ...written(untested), ...(frame.values === null ? {} : { textfont: { ...frame.values.textfont, color: UNTESTED_MARK } }), type: 'heatmap', z: heatmap.why.map(row => row.map(why => (why === null ? null : 1))),
        customdata: heatmap.why.map(row => row.map(why => (why === null ? '' : reasonWords(why)))),
        colorscale: [[0, UNTESTED], [1, UNTESTED]], zmin: 0, zmax: 1, showscale: false,
        hovertemplate: '<b>%{y}</b><br>%{x}<br>Not tested<br>%{customdata}<extra></extra>',
      },
      {
        ...shown, ...written((r, c) => !untested(r, c)), type: 'heatmap', z: heatmap.change.map(row => row.map(value => (Number.isNaN(value) ? null : value))),
        customdata: heatmap.adjustedP.map((row, r) => row.map(p => [formatPValue(p), `Significant in ${heatmap.shared[r]} of ${columns.length}`])),
        colorscale: plotColorScale(COLORS), ...range, showscale: colorbar !== null, colorbar,
        hovertemplate: `<b>%{y}</b><br>%{x}<br>${escapeHtml(short)}: %{z:.2f}<br>Adj. p: %{customdata[0]}<br>%{customdata[1]}<extra></extra>`,
      },
      ...drawTrees({ above: frame.trees.above ? trees.columns : null, beside: frame.trees.beside ? trees.rows : null }),
    ];
  },

  /** @param {ComparisonHeatmapData} data */
  buildLayout(data, _options, _layoutEngine, viewport) {
    const { rows, columns, trees, breaks } = requireHeatmap(data);
    const { grid, font, keyRoom, linesOf } = framed(data, viewport);
    const frame = gridFrame(grid, { ...viewport, height: viewport.height - keyRoom });
    const layout = BasePlot.createLayout({ showLegend: false });
    layout.xaxis = gridAxis(columns, frame.columns, frame.cells.x);
    layout.yaxis = { ...gridAxis(rows, frame.rows, frame.cells.y), autorange: 'reversed' };
    layout.margin = { ...frame.margin, t: frame.margin.t + keyRoom };
    Object.assign(layout, treeAxes({ above: frame.trees.above ? trees.columns : null, beside: frame.trees.beside ? trees.rows : null }, frame.cells, { across: columns.length, down: rows.length }));
    // Between the genes of as many comparisons and those of fewer, a line of the background.
    layout.shapes = breaks.map(row => ({ type: 'line', x0: -0.5, x1: columns.length - 0.5, y0: row - 0.5, y1: row - 0.5, line: { width: 2, color: getPlotTheme().plotBg } }));
    const lines = linesOf(frame.values !== null);
    if (lines.length > 0) {
      layout.annotations = [{
        x: 0, y: 1, xref: 'paper', yref: 'paper', xanchor: 'left', yanchor: 'top', xshift: KEY_EDGE - layout.margin.l, yshift: layout.margin.t - KEY_EDGE,
        text: lines.map(escapeHtml).join('<br>'), align: 'left', showarrow: false, font: { ...font, color: getPlotTheme().textMuted },
      }];
    }
    if (viewport.onPaper === true && frame.note !== null) layout.meta = { cellucidNote: frame.note };
    return layout;
  },

  /** The box that names every gene and comparison (`plot-file.js`). @param {ComparisonHeatmapData} data */
  leastSize(data, box) {
    if (data.rows.length === 0) return { width: box.width, height: box.height };
    const { grid, keyRoom } = framed(requireHeatmap(data), box);
    const { width, height } = leastGrid(grid, { ...box, height: Math.max(1, box.height - keyRoom) });
    return { width, height: height + keyRoom };
  },

  /** The height that gives each gene its line in a panel (`ui/components/plot-room.js`). @param {ComparisonHeatmapData} data */
  panelRoom(data, box) {
    if (data.rows.length === 0) return { height: LEAST_HEIGHT };
    const { grid, keyRoom } = framed(requireHeatmap(data), { ...box, height: Infinity });
    const { margin, trees, plot } = gridFrame(grid, { ...box, height: 1e4 });
    const treeRoom = trees.above ? 1e4 - margin.t - margin.b - plot.height : 0;
    return { height: Math.max(LEAST_HEIGHT, Math.ceil(keyRoom + margin.t + margin.b + treeRoom + data.rows.length * ROW)) };
  },

  async render(data, options, container, layoutEngine) {
    const figure = await PlotFactory.render({ definition: this, pageData: data, options, container, layoutEngine });
    followTrees(figure);
    return figure;
  },

  /** The cells as drawn, a row a gene. @param {ComparisonHeatmapData} data */
  exportCSV(data) {
    const { heatmap, rows, columns } = requireHeatmap(data);
    const columnsOf = columns.flatMap(name => [`${name}_change`, `${name}_adjusted_p`]);
    return {
      columns: ['name', 'significant_in', ...columnsOf],
      rows: rows.map((name, r) => {
        const row = { name, significant_in: heatmap.shared[r] };
        columns.forEach((column, c) => {
          const isTested = heatmap.why[r][c] === null;
          setOwnDataProperty(row, `${column}_change`, isTested ? heatmap.change[r][c] : null);
          setOwnDataProperty(row, `${column}_adjusted_p`, isTested ? heatmap.adjustedP[r][c] : null);
        });
        return row;
      }),
      metadata: { plotType: 'comparison-heatmap', exportDate: new Date().toISOString() },
    };
  },
};

PlotRegistry.register(comparisonHeatmapDefinition);
export default comparisonHeatmapDefinition;

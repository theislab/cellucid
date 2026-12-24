/**
 * The room of a legend above its plot.
 *
 * The base layout draws the legend as rows above the plot area, and Plotly
 * lays its entries out only when it draws: a margin that holds fewer rows than
 * it comes to leaves the legend, with its background, over the marks. The rows
 * are therefore set and counted before the draw (`legendRows`), and the margin
 * is made their height (`fitLegendAbove`).
 *
 * On a page, a plot too low for its rows is drawn without them: its marks say
 * their names under the pointer, and the expanded plot has the room. A file
 * has no pointer, so it is as high as its legend needs (`heightForLegend`,
 * `plot-file.js`).
 *
 * @module plots/legend-room
 */

import { unescapeHtml } from '../../utils/dom-utils.js';
import { getPlotTheme } from '../shared/plot-theme.js';
import { textHeight, textWidth, widestOf } from './text-measure.js';

/** What Plotly draws before an entry's text: its mark, 30 px, and 5 px on each side of it; and a pixel for how it measures text. */
const ENTRY_MARK = 41;
/** Plotly's room between two entries of a row, in px. */
const ENTRY_GAP = 5;
/** Plotly's room over and under the rows of a legend, in px. */
const ROWS_PAD = 5;
/** The smallest plot area a legend above it may leave, in px. */
const LEAST_PLOT_HEIGHT = 100;
/** The plot area Plotly keeps whatever its margins ask, in px: where they ask for more, the legend stands over the marks. */
const KEPT_PLOT_HEIGHT = 64;

/** Where the buttons of the plot's toolbar end, in px from its top (`_analysis.css`): a name under one could not be pressed. */
const TOOLBAR_FOOT = 20;

/** The share of a figure's height Plotly gives a legend above the plot at most: a higher one it cuts, with a scroll bar. */
const MOST_OF_HEIGHT = 0.5;

/** Whether a layout draws its legend as rows above the plot area, where the base layout puts it. */
const standsAbove = layout => layout.showlegend !== false && layout.legend?.orientation === 'h' && layout.legend.y >= 1;

/** How far below the plot the names of its axis reach once they are turned (`fitCategoricalTickLabels`), in px; 0 for others. */
function turnedNamesHeight(axis, family) {
  if (!Array.isArray(axis?.ticktext) || !(Math.abs(axis.tickangle) > 0)) return 0;
  const font = { size: axis.tickfont?.size ?? getPlotTheme().tickFontSize, family: axis.tickfont?.family ?? family };
  return widestOf(axis.ticktext.map(unescapeHtml), font) * Math.sin(Math.abs(axis.tickangle) * Math.PI / 180);
}

/** The names in the legend of `traces`: each trace's, and of pies each slice's, once however many pies hold it. */
function entryNames(traces) {
  const listed = traces.filter(trace => trace?.showlegend !== false);
  return [
    ...listed.filter(({ type, name }) => type !== 'pie' && typeof name === 'string' && name.length > 0).map(({ name }) => name),
    ...new Set(listed.flatMap(({ type, labels }) => (type === 'pie' ? labels : []))),
  ].map(unescapeHtml);
}

/**
 * The rows a legend's entries take: one while they fit side by side, else
 * columns, each as wide as the widest entry.
 *
 * @param {ReadonlyArray<number>} widths - Each entry's width, its mark included
 * @param {number} room - The plot area's width
 * @returns {number}
 */
function legendRows(widths, room) {
  if (widths.reduce((sum, width) => sum + width + ENTRY_GAP, 0) <= room) return 1;
  return Math.ceil(widths.length / Math.max(1, Math.floor(room / (Math.max(...widths) + ENTRY_GAP))));
}

/**
 * Make room for the automatic legend above the plot, or leave it out: where
 * its rows would squeeze the plot too low it is left out of the automatic
 * placement (choosing a position still shows it), and the layout keeps the
 * room it lacked (`heightForLegend`). Entries that take several rows stand in
 * columns, whether or not Plotly has them in groups (`legendgroup`).
 *
 * @param {Object} layout - Mutated in place
 * @param {Object[]} traces
 * @param {{width: number, height: number}} viewport
 * @param {string|undefined|null} legendPosition
 * @param {number|null} [settledTop] - The room above the plot without a legend, once the layout's margins are the
 *   drawn ones (`PlotFactory.settleMargins`)
 */
export function fitLegendAbove(layout, traces, viewport, legendPosition, settledTop = null) {
  if ((legendPosition ?? 'auto') !== 'auto' || !standsAbove(layout) || !(viewport.width > 0) || !(viewport.height > 0)) return layout;
  const names = entryNames(traces);
  if (names.length === 0) return layout;
  const theme = getPlotTheme();
  const { legend } = layout;
  const family = layout.font?.family ?? theme.fontFamily;
  const font = { size: legend.font?.size ?? theme.legendFontSize, family: legend.font?.family ?? family };
  const margin = layout.margin ?? {};
  const bare = settledTop ?? margin.t ?? 0;
  const widths = names.map(name => textWidth(name, font) + ENTRY_MARK);
  const rows = legendRows(widths, viewport.width - (margin.l ?? 0) - (margin.r ?? 0));
  const under = Math.max(margin.b ?? 0, turnedNamesHeight(layout.xaxis, family));
  // It stands a share of the plot area's height above the marks, so further up the higher the plot.
  const rise = (legend.y - 1) * Math.max(0, viewport.height - bare - under);
  const top = Math.max(bare, Math.ceil(rows * (Math.max(16, textHeight(1, font.size)) + 3) + ROWS_PAD + rise + TOOLBAR_FOOT));
  // A pie has no axis that names its slices: its legend may leave it what Plotly keeps.
  const least = settledTop === null && !traces.every(({ type }) => type === 'pie') ? LEAST_PLOT_HEIGHT : KEPT_PLOT_HEIGHT;
  const lacks = top > bare && (viewport.height * MOST_OF_HEIGHT < top || viewport.height - top - under < least);
  if (lacks) {
    layout.showlegend = false;
    layout.meta = { ...layout.meta, cellucidLegendRoom: top };
  } else {
    layout.legend = { ...legend, tracegroupgap: 0, ...(rows === 1 ? {} : { entrywidth: Math.ceil(Math.max(...widths)) - ENTRY_MARK + 1 }) };
  }
  layout.margin = { ...margin, t: lacks ? bare : top };
  return layout;
}

/**
 * The height, in px, at which a drawn plot holds the legend above it, where
 * its own does not: it was drawn without (`fitLegendAbove`), or what stands
 * under the plot area took the room the legend had. Null when it lacks none.
 *
 * @param {HTMLElement} plot - A drawn plot
 * @returns {number|null}
 */
export function heightForLegend(plot) {
  const { layout, _fullLayout: drawn } = /** @type {any} */ (plot);
  const leftOut = layout.meta?.cellucidLegendRoom;
  if (leftOut === undefined && !standsAbove(layout)) return null;
  const under = drawn._size.b;
  if (leftOut === undefined && drawn.height - layout.margin.t - under >= KEPT_PLOT_HEIGHT) return null;
  const room = leftOut ?? layout.margin.t;
  return Math.ceil(Math.max(room / MOST_OF_HEIGHT, room + under + LEAST_PLOT_HEIGHT));
}

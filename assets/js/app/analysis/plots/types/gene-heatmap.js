/**
 * Gene Heatmap Plot Type
 *
 * Expression heatmap for marker genes panel.
 * Shows groups (rows) vs genes (columns) for better sidebar readability.
 *
 * Features:
 * - Cell hover with detailed stats
 * - Color scale customization
 * - Value annotations
 *
 * A caller that draws another matrix (a graph of groups, fates by group,
 * gene trends; `app/compute/diagnostics.js`) gives it as the matrix, drawn
 * as given: `valueLabel` titles the color bar in place of the expression's
 * words and `emptyText` says what a matrix of nothing (null) is. Two
 * options draw on it, each off by default so every other heatmap draws as
 * it did: `marks: [{row, column}]`, a dot at each of those places (a row of
 * `groupNames`, a column of `genes`: a tree's edges), and `scale:
 * 'row-range'`, each drawn row scaled to its own range (a gene's trend).
 *
 * `scrollRows: true` draws a matrix of any number of genes, every one of
 * them reached (`../row-window.js`): its rows (`genes`) run down the plot in
 * `matrix.order` (the rows drawn, in order; every row without it), its
 * columns (`groupNames`) across, a window of the rows at a time at the
 * resolution the plot has room for. The window opens on the first rows,
 * each tall enough for its name; the wheel and the arrow, page, Home and End
 * keys scroll it, Ctrl with the wheel (a pinch) and the plus and minus keys
 * zoom it about the pointer or its middle, and a drag over rows zooms to
 * them (Plotly's zoom, its double click back to the first rows). Where the
 * window holds more rows than the plot has pixel rows (or than a frame's
 * cells allow, `DRAWN_CELLS`), a band is the mean of a run of them. A line above the plot says which rows it shows (and how
 * many a band holds), `rowOrderLabel` titles the row axis with their order,
 * and a bar on the right says where the window is in the whole: what the
 * screen shows and an image of it say alike. The window is page chrome:
 * kept by the drawn figure, never recorded.
 *
 * @module plots/types/gene-heatmap
 */

import { PlotFactory } from '../plot-factory.js';
import { PlotRegistry } from '../../shared/plot-registry-utils.js';
import { BasePlot, hoverStyle } from '../plot-base.js';
import { getPlotTheme, plotColorScale } from '../../shared/plot-theme.js';
import { setOwnDataProperty } from '../../../../utils/exact-record.js';
import { escapeHtml } from '../../../utils/dom-utils.js';
import { geneValueLabel } from '../../../../data/expression-words.js';
import { formatCount, formatFixed } from '../../../../utils/format-units.js';
import {
  bandEdges, bandGrid, clampRowWindow, columnEdges, defaultRowWindow, drawnCount, drawnRows,
  ensureLevels, levelsOf, needsLevels, rowsPerBand, windowRows,
} from '../row-window.js';
import { colorBarOf, colorRangeOf } from '../color-bar.js';
import { gridAxis, gridFrame, leastGrid } from '../grid-frame.js';
import { boxOfPlot } from '../plot-names.js';
import { cutToRoom, namesWithin } from '../text-measure.js';
import { drawTrees, followTrees, treeAxes } from '../grid-trees.js';
import { drawnWith, rangeFromOptions } from '../plot-view.js';
import { ContractError } from '../../../../utils/errors.js';
import { inNextFrame } from '../../../../utils/next-frame.js';

/**
 * The colors a heatmap drawn with `transform` has: the ones chosen, else
 * (`auto`) blue to red about 0 for z-scores, which have two sides, and the
 * Dot plot's light to dark for means, which have one.
 *
 * @param {string} colorscale - `auto` or a name `plotColorScale` knows
 * @param {'none'|'zscore'|'log1p'} transform
 * @returns {string}
 */
function heatmapScaleOf(colorscale, transform) {
  if (colorscale !== 'auto') return colorscale;
  return transform === 'zscore' ? 'RdBu' : 'Reds';
}

// -------------------------------------------------------------------------
// A heatmap that scrolls its rows (`scrollRows`)

/**
 * The cells a draw holds at most: Plotly's work of a heatmap's draw grows
 * with its cells, and a draw of this many stays within the 50 ms a frame may
 * take (measured: developer doc 40, the trajectory on the page: gene trends' diagnostic). Where a band a
 * pixel row would hold more (many bins on a large plot), the bands are
 * longer: coarser, every row still in one of them and reached by zooming.
 */
const DRAWN_CELLS = 150_000;
/** The longest a row's name is drawn beside it, in characters (the hover names it whole). */
const ROW_NAME_CHARS = 14;
/** The size of the rows' names and of the columns' names, in px. */
const SCROLLED_TICK_PX = 9;
/** The room above the plot for the line that says which rows it shows, and its size, in px. */
const STATUS_ROOM_PX = 20;
const STATUS_TEXT_PX = 10;
/** The room under the plot: the columns' names, then the color bar with its title and its numbers, in px. */
const UNDER_ROOM_PX = 74;
/** The height of the columns' names under the plot, which the color bar stands below, in px. */
const COLUMN_NAMES_PX = 18;
/** The room right of the plot for the bar that says where the window is, and the bar's place in it, in px. */
const RIGHT_ROOM_PX = 12;
const WINDOW_BAR_PX = [4, 8];
/** The room an axis's title takes past its names, in px. */
const AXIS_TITLE_ROOM_PX = 16;
/** The least distance between two rank numbers on the row axis, in px. */
const RANK_TICK_SPACING_PX = 28;
/** The least room a column's name takes, past its own width, in px. */
const COLUMN_TICK_GAP_PX = 10;
/** A plot's average character width, in multiples of its font size (`plot-factory.js` takes the same). */
const CHARACTER_WIDTH_RATIO = 0.58;

/** Each matrix's longest drawn row name, cut as drawn, in characters. @type {WeakMap<Object, number>} */
const longestRowNames = new WeakMap();

/** A matrix's order of its rows: each a row of it, none twice. */
function requireOrder(matrix) {
  const { order, nRows } = matrix;
  if (order === undefined) return;
  if (!(order instanceof Int32Array) && !Array.isArray(order)) throw new ContractError('heatmap-row-order', 'A heatmap\'s row order is an Int32Array or an array of rows');
  const seen = new Uint8Array(nRows);
  for (let at = 0; at < order.length; at++) {
    const row = order[at];
    if (!Number.isSafeInteger(row) || row < 0 || row >= nRows || seen[row] === 1) {
      throw Object.assign(new RangeError('A heatmap\'s row order names each of its rows at most once'), { code: 'heatmap-row-order-twice' });
    }
    seen[row] = 1;
  }
}

/** The length of the longest name of a drawn row, as drawn (cut at `ROW_NAME_CHARS`). */
function longestRowName(matrix) {
  let longest = longestRowNames.get(matrix);
  if (longest !== undefined) return longest;
  const order = drawnRows(matrix);
  longest = 0;
  for (let position = 0, count = drawnCount(matrix); position < count && longest < ROW_NAME_CHARS; position++) {
    longest = Math.max(longest, matrix.genes[order === null ? position : order[position]].length);
  }
  longest = Math.min(ROW_NAME_CHARS, longest);
  longestRowNames.set(matrix, longest);
  return longest;
}

/** The room of an axis's title, in px: none for one without. */
const axisTitleRoom = title => (title === '' ? 0 : AXIS_TITLE_ROOM_PX);

/** What a heatmap that scrolls its rows says of its axes: what is written on it, else what its rows stand by; '' for nothing. */
const scrolledTitles = ({ rowOrderLabel }, viewport) => ({
  x: viewport?.axisNames?.x ?? '',
  y: viewport?.axisNames?.y || (typeof rowOrderLabel === 'string' ? rowOrderLabel : ''),
});

/**
 * Where a heatmap that scrolls its rows draws, in px: its margins, fixed so
 * the plot keeps its place as the rows in view change, and the plot's own
 * room (one pixel at least).
 *
 * @param {Object} data
 * @param {{width: number, height: number}|undefined} viewport
 */
function scrolledFrame(data, viewport) {
  const nameRoom = Math.ceil(Math.max(longestRowName(data.matrix), String(drawnCount(data.matrix)).length + 2) * CHARACTER_WIDTH_RATIO * SCROLLED_TICK_PX) + 8;
  const titles = scrolledTitles(data, viewport);
  const margin = { l: nameRoom + axisTitleRoom(titles.y), r: RIGHT_ROOM_PX, t: STATUS_ROOM_PX, b: UNDER_ROOM_PX + axisTitleRoom(titles.x), pad: 0 };
  const width = Math.max(1, (viewport?.width ?? 0) - margin.l - margin.r);
  const height = Math.max(1, (viewport?.height ?? 0) - margin.t - margin.b);
  // The bands drawn at most: a pixel row each, and no more cells than Plotly draws within a frame.
  const groups = columnEdges(data.matrix.nCols, width).length - 1;
  const bands = Math.max(1, Math.min(Math.floor(height), Math.floor(DRAWN_CELLS / Math.max(1, groups))));
  return { margin, width, height, bands, titles };
}

/** The window a scrolled heatmap draws: the one asked (`options.rowWindow`), else the first rows, each named. */
function windowOf(data, options, frame) {
  const count = drawnCount(data.matrix);
  const asked = options.rowWindow ?? null;
  if (asked !== null && (typeof asked !== 'object' || !Number.isFinite(asked.top) || !Number.isFinite(asked.span))) {
    throw new ContractError('heatmap-row-window', 'A heatmap\'s row window is {top, span}, two finite numbers');
  }
  return asked === null ? defaultRowWindow(count, frame.height) : clampRowWindow(asked, count);
}

/** What the plot shows, in words: the rows in view of all, and how many a band holds where it is more than one. */
function windowWords(window, count, most) {
  if (count === 0) return 'No genes';
  const { first, last } = windowRows(window, count);
  const per = rowsPerBand(window, count, most);
  return `Genes ${formatCount(first + 1)}–${formatCount(last)} of ${formatCount(count)}${per > 1 ? ` · ${formatCount(per)} a row` : ''}`;
}

/** A step of rank numbers no closer than `spacing` rows: 1, 2 or 5 times a power of ten. */
function rankStep(spacing) {
  const power = 10 ** Math.floor(Math.log10(Math.max(1, spacing)));
  for (const factor of [1, 2, 5, 10]) if (factor * power >= spacing) return factor * power;
  return 10 * power;
}

/**
 * The traces of a heatmap that scrolls its rows: the bands of its window
 * (`row-window.js`) over the column groups, on axes of drawn positions (a
 * row `p` spans `p` to `p + 1`) and column positions; the hover names each
 * band's row (or its rows' ranks) and its column.
 */
function scrolledTraces(data, options, viewport, colorRange, scale) {
  const theme = getPlotTheme();
  const { matrix } = data;
  const frame = scrolledFrame(data, viewport);
  const window = windowOf(data, options, frame);
  const count = drawnCount(matrix);
  const order = drawnRows(matrix);
  const rows = bandEdges(window, count, frame.bands);
  const columns = columnEdges(matrix.nCols, frame.width);
  const grid = bandGrid(matrix, scale, rows, columns, levelsOf(matrix, scale));
  const columnNames = Array.from({ length: columns.length - 1 }, (_, group) => {
    const first = matrix.groupNames[columns[group]];
    const last = Math.min(matrix.nCols, columns[group + 1]) - 1;
    return escapeHtml(last === columns[group] ? first : `${first}–${matrix.groupNames[last]}`);
  });
  const rowNames = new Array(grid.length);
  for (let band = 0; band < grid.length; band++) {
    const start = rows[band];
    const end = Math.min(count, rows[band + 1]);
    const name = end - start === 1
      ? escapeHtml(matrix.genes[order === null ? start : order[start]])
      : `genes ${formatCount(start + 1)}–${formatCount(end)} (mean)`;
    rowNames[band] = new Array(columnNames.length).fill(name);
  }
  const colorscale = heatmapScaleOf(options.colorscale, matrix.transform);
  const { middle, ticks } = colorBarOf(colorscale, colorRange, grid);
  return [{
    type: 'heatmap',
    z: grid,
    x: Array.from(columns),
    y: Array.from(rows),
    text: rowNames,
    // One array of the column groups' names for every band: the hover reads its column of it.
    customdata: grid.map(() => columnNames),
    colorscale: plotColorScale(colorscale),
    reversescale: options.reverseColorscale,
    ...colorRange,
    ...middle,
    showscale: true,
    colorbar: {
      orientation: 'h',
      thickness: 10,
      len: 0.9,
      x: 0.5,
      xanchor: 'center',
      // Under the columns' names by pixels, not by a share of the plot: an image of it is laid out again larger.
      y: 0,
      yanchor: 'top',
      ypad: COLUMN_NAMES_PX + axisTitleRoom(frame.titles.x),
      tickangle: 0,
      ...ticks,
      tickfont: { family: theme.fontFamily, size: SCROLLED_TICK_PX, color: theme.textMuted },
      title: {
        text: escapeHtml(typeof data.valueLabel === 'string' ? data.valueLabel : 'Value'),
        side: 'top',
        font: { family: theme.fontFamily, size: STATUS_TEXT_PX, color: theme.text }
      }
    },
    ...hoverOf('<b>%{text}</b><br>%{customdata}', linesOf(grid, null))
  }];
}

/**
 * The layout of a heatmap that scrolls its rows: the row axis over the
 * window (its rows named where each has the room, else ranks), the columns'
 * names spread across, the line above saying what is shown, and the bar on
 * the right where the window is.
 */
function scrolledLayout(data, options, viewport) {
  const theme = getPlotTheme();
  const { matrix } = data;
  const frame = scrolledFrame(data, viewport);
  const window = windowOf(data, options, frame);
  const count = drawnCount(matrix);
  const order = drawnRows(matrix);
  const layout = BasePlot.createLayout({ showLegend: false });
  const tickfont = { family: theme.fontFamily, size: SCROLLED_TICK_PX, color: theme.text };
  const nameRoom = ROW_NAME_CHARS * CHARACTER_WIDTH_RATIO * SCROLLED_TICK_PX;

  const columnRoom = Math.ceil(Math.max(...matrix.groupNames.map(name => Math.min(ROW_NAME_CHARS, name.length)), 1) * CHARACTER_WIDTH_RATIO * SCROLLED_TICK_PX) + COLUMN_TICK_GAP_PX;
  const columnTicks = PlotFactory.spreadTickIndices(matrix.nCols, Math.max(2, Math.floor(frame.width / columnRoom)));
  const columnNames = namesWithin(matrix.groupNames, tickfont, nameRoom);
  const titleOf = (title, room) => {
    const font = { family: theme.fontFamily, size: STATUS_TEXT_PX };
    return title === '' ? '' : { text: escapeHtml(cutToRoom(title, font, room)), font: { ...font, color: theme.text }, standoff: 2 };
  };
  layout.xaxis = {
    title: titleOf(frame.titles.x, frame.width),
    range: [0, matrix.nCols],
    fixedrange: true,
    automargin: false,
    showgrid: false,
    zeroline: false,
    tickangle: 0,
    tickfont,
    tickmode: 'array',
    tickvals: columnTicks.map(column => column + 0.5),
    ticktext: columnTicks.map(column => escapeHtml(columnNames[column]))
  };

  // A row named where it is tall enough for its name; ranks at round numbers otherwise.
  const { first, last } = windowRows(window, count);
  const rowPixels = window.span > 0 ? frame.height / window.span : 0;
  let rowTicks;
  if (rowPixels >= SCROLLED_TICK_PX + 2) {
    const positions = Array.from({ length: last - first }, (_, at) => first + at);
    rowTicks = {
      tickvals: positions.map(position => position + 0.5),
      ticktext: namesWithin(positions.map(position => matrix.genes[order === null ? position : order[position]]), tickfont, nameRoom).map(escapeHtml)
    };
  } else {
    const step = rankStep(RANK_TICK_SPACING_PX / Math.max(rowPixels, 1e-9));
    const ranks = [];
    for (let rank = Math.max(step, Math.ceil((window.top + 1) / step) * step); rank <= window.top + window.span; rank += step) ranks.push(rank);
    rowTicks = { tickvals: ranks.map(rank => rank - 0.5), ticktext: ranks.map(rank => formatCount(rank)) };
  }
  layout.yaxis = {
    title: titleOf(frame.titles.y, frame.height),
    range: [window.top + window.span, window.top],
    automargin: false,
    showgrid: false,
    zeroline: false,
    tickfont,
    tickmode: 'array',
    ...rowTicks
  };
  layout.dragmode = 'zoom';
  layout.margin = frame.margin;
  layout.annotations = [{
    xref: 'paper', yref: 'paper', x: 0, y: 1, xanchor: 'left', yanchor: 'bottom',
    // From the figure's left edge: the line has the figure's width, not the plot's.
    xshift: 4 - frame.margin.l, yshift: 2,
    showarrow: false,
    text: escapeHtml(windowWords(window, count, frame.bands)),
    font: { family: theme.fontFamily, size: STATUS_TEXT_PX, color: theme.text }
  }];
  if (window.span < count) {
    // The window's place in the whole (paper runs up from the plot's foot), two pixels tall at least.
    const least = Math.min(1, 2 / frame.height);
    let y0 = 1 - (window.top + window.span) / count;
    let y1 = 1 - window.top / count;
    if (y1 - y0 < least) {
      y0 = Math.max(0, Math.min(1 - least, (y0 + y1 - least) / 2));
      y1 = y0 + least;
    }
    layout.shapes = [{
      type: 'rect', xref: 'paper', yref: 'paper', xsizemode: 'pixel', xanchor: 1,
      x0: WINDOW_BAR_PX[0], x1: WINDOW_BAR_PX[1], y0, y1,
      fillcolor: theme.textMuted, line: { width: 0 }, opacity: 0.6, layer: 'above'
    }];
  }
  return layout;
}

/** The scale a scrolled heatmap draws its rows at. */
const scaleOf = options => options.scale ?? 'none';

/** A line's height for a wheel that counts lines, in px (the browsers' own for a line of text). */
const WHEEL_LINE_PX = 16;
/** How much a pixel of the wheel with Ctrl (a pinch) zooms: the span is multiplied by e to the pixels times this. */
const WHEEL_ZOOM_PER_PX = 0.002;

/**
 * Let a drawn heatmap that scrolls its rows be scrolled and zoomed: the
 * wheel (with Ctrl, a pinch: zoom about the pointer), the keys while it has
 * the focus, and Plotly's own zoom over the row axis, each moving the window
 * and drawing it again at its resolution. Draws are one at a time and one a
 * frame, the latest window wins; levels a draw needs are built first, in
 * slices (`ensureLevels`). A wheel the window cannot follow (at the first or
 * last row) is left to the page, so the page scrolls on.
 *
 * @param {HTMLElement & {on?: Function}} figure - The Plotly graph div
 * @param {Object} definition
 * @param {Object} data
 * @param {Object} options
 * @param {Object|null} layoutEngine
 */
function followRowWindow(figure, definition, data, options, layoutEngine) {
  /**
   * The window drawn (null: the first rows), the one being drawn (shown before its draw ends: Plotly gives the page
   * back between its steps) and the one asked next.
   */
  const state = { drawn: options.rowWindow ?? null, drawingWindow: null, wanted: null, drawing: false };
  const count = () => drawnCount(data.matrix);
  const frame = () => scrolledFrame(data, boxOfPlot(figure, options));
  // A key while a window is drawn moves from that window: its rows may already show.
  const now = () => state.wanted ?? state.drawingWindow ?? state.drawn ?? defaultRowWindow(count(), frame().height);
  const describe = () => {
    const { height, bands } = frame();
    const words = windowWords(state.drawn ?? defaultRowWindow(count(), height), count(), bands);
    const order = typeof data.rowOrderLabel === 'string' && data.rowOrderLabel.length > 0 ? `, ${data.rowOrderLabel}` : '';
    figure.setAttribute('aria-label', `Heatmap: ${words}${order}. Arrow, Page Up and Page Down, Home and End keys scroll; plus and minus zoom.`);
  };
  const drawWanted = async () => {
    state.drawing = true;
    try {
      while (state.wanted !== null) {
        await new Promise(resolve => { inNextFrame(() => resolve(undefined)); });
        if (!figure.isConnected || state.wanted === null) return;
        const next = state.wanted;
        state.wanted = null;
        // From here until it is drawn, the window keys move from (`now`), its levels built first.
        state.drawingWindow = next;
        try {
          if (needsLevels(next, count(), frame().bands)) await ensureLevels(data.matrix, scaleOf(options));
          if (!figure.isConnected) continue;
          await PlotFactory.update({ definition, figure, pageData: data, options: { ...options, rowWindow: next }, layoutEngine });
          state.drawn = next;
          // The rows shown are the ones a file of this plot shows (`plot-view.js`).
          drawnWith(figure, { rowWindow: next });
          describe();
        } finally {
          if (state.drawingWindow === next) state.drawingWindow = null;
        }
      }
    } catch (error) {
      // No call of the page waits for a window's draw: a failure is said where a plot's own redraw says one.
      console.error('[gene-heatmap] The heatmap could not draw the rows asked:', error);
    } finally {
      state.drawing = false;
    }
  };
  /** Ask for a window (held inside the rows); false when it is the one shown or asked already, unless `again`. */
  const move = (asked, again = false) => {
    const before = now();
    const next = clampRowWindow(asked, count());
    if (!again && Math.abs(next.top - before.top) < 1e-9 && Math.abs(next.span - before.span) < 1e-9) return false;
    state.wanted = next;
    if (!state.drawing) void drawWanted();
    return true;
  };
  /** Zoom by `factor` about a share of the plot's height (0 its top, 1 its foot). */
  const zoom = (factor, at) => {
    const window = now();
    const anchor = window.top + at * window.span;
    const span = Math.min(count(), Math.max(1, window.span * factor));
    return move({ top: anchor - at * span, span });
  };

  rangeFromOptions(figure, 'yaxis');
  figure.tabIndex = 0;
  figure.setAttribute('role', 'region');
  figure.setAttribute('aria-roledescription', 'scrolling heatmap');
  describe();
  figure.addEventListener('wheel', event => {
    const { height, margin } = frame();
    const pixels = event.deltaY * (event.deltaMode === 1 ? WHEEL_LINE_PX : event.deltaMode === 2 ? height : 1);
    if (pixels === 0) return;
    if (event.ctrlKey) {
      // A pinch, or Ctrl with the wheel: the page's own zoom is never wanted over the heatmap.
      event.preventDefault();
      const at = Math.min(1, Math.max(0, (event.clientY - figure.getBoundingClientRect().top - margin.t) / height));
      zoom(Math.exp(pixels * WHEEL_ZOOM_PER_PX), at);
      return;
    }
    const window = now();
    if (move({ top: window.top + (pixels / height) * window.span, span: window.span })) event.preventDefault();
  }, { passive: false });
  figure.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const window = now();
    // A key's step: one band (a row where every row is drawn); a page is the window less one band.
    const band = Math.max(1, window.span / frame().bands);
    const page = Math.max(band, window.span - band);
    const moves = {
      ArrowDown: () => move({ top: window.top + band, span: window.span }),
      ArrowUp: () => move({ top: window.top - band, span: window.span }),
      PageDown: () => move({ top: window.top + page, span: window.span }),
      PageUp: () => move({ top: window.top - page, span: window.span }),
      Home: () => move({ top: 0, span: window.span }),
      End: () => move({ top: count(), span: window.span }),
      '+': () => zoom(0.5, 0.5),
      '=': () => zoom(0.5, 0.5),
      '-': () => zoom(2, 0.5),
    };
    const action = moves[event.key];
    if (action === undefined) return;
    event.preventDefault();
    action();
  });
  // Plotly's zoom over the row axis (a drag, its zoom buttons) asks for the rows it shows; its reset for the first
  // rows. Plotly has stretched the bands it drew either way: the window is drawn again at its resolution.
  figure.on?.('plotly_relayout', event => {
    if (event?.['yaxis.autorange'] === true) {
      move(defaultRowWindow(count(), frame().height), true);
      return;
    }
    const range = Array.isArray(event?.['yaxis.range']) ? event['yaxis.range'] : [event?.['yaxis.range[0]'], event?.['yaxis.range[1]']];
    if (!Number.isFinite(range[0]) || !Number.isFinite(range[1])) return;
    const top = Math.min(range[0], range[1]);
    move({ top, span: Math.max(range[0], range[1]) - top }, true);
  });
}

/**
 * Whether the heatmap draws the tree of an axis (`'row'`: the genes, `'col'`:
 * the groups): asked for, and that axis clustered. Each axis is clustered on
 * its own, so the other's tree is null; the traces and the layout both ask
 * here, and draw and make room for the same trees.
 *
 * @param {Object|null} clustering
 * @param {Object} options
 * @param {'row'|'col'} axis
 * @returns {boolean}
 */
function drawsTree(clustering, options, axis) {
  if (clustering === null) return false;
  const [asked, tree] = axis === 'row'
    ? [options.showRowDendrogram, clustering.rowDendrogram]
    : [options.showColDendrogram, clustering.colDendrogram];
  return asked === true && tree !== null && tree !== undefined;
}

/**
 * The matrix as it is drawn, groups down and genes across, each value null
 * where there is none (Plotly leaves such a cell empty, and its colors are
 * not stretched by it), with its colors and what their bar says of it.
 *
 * @param {Object} data
 * @param {Object} options
 * @param {ReturnType<typeof colorRangeOf>} colorRange
 * @returns {{z: Array<Array<number|null>>, middle: Object, ticks: {ticktext?: string[]}, label: string, colorscale: string}}
 */
function drawnMatrix(data, options, colorRange) {
  const { values, nRows, nCols, transform } = data.matrix;
  const z = Array.from({ length: nCols }, (_, group) => {
    const row = Array.from({ length: nRows }, (_, gene) => values[gene * nCols + group]);
    if (options.scale !== 'row-range') return row.map(value => (Number.isFinite(value) ? value : null));
    // Scaled to its own range, a row's least finite value is 0 and its largest 1; a row of one value is 0.
    const finite = row.filter(Number.isFinite);
    const low = finite.reduce((least, value) => Math.min(least, value), Infinity);
    const span = finite.reduce((most, value) => Math.max(most, value), -Infinity) - low;
    return row.map(value => (Number.isFinite(value) ? (value - low) / (span > 0 ? span : 1) : null));
  });
  // What the colors are, with the units of the means the run read (`data.values`, the result's values record:
  // "z-score · log1p(norm.)").
  const label = typeof data.valueLabel === 'string'
    ? data.valueLabel
    : geneValueLabel(transform === 'zscore' ? 'z-score' : (transform === 'log1p' ? 'log(1 + x)' : 'Mean'), data.values ?? null);
  const colorscale = heatmapScaleOf(options.colorscale, transform);
  return { z, ...colorBarOf(colorscale, colorRange, z), label, colorscale };
}

/**
 * What the squares say under their names when pointed at, for a trace's
 * `hovertext`: their value, "none" for one that has none, then the data's own
 * facts (`data.facts`), a line each. A group's words are made when the pointer
 * first reaches it: words for every square of a large heatmap take longer than
 * its drawing. Null where every square has a value and the data no facts: the
 * template then writes the value (`hoverOf`).
 *
 * @param {Array<Array<number|null>>} z
 * @param {((gene: number, group: number) => string[])|null} facts
 * @returns {string[][]|null}
 */
function linesOf(z, facts) {
  if (facts === null && !z.some(row => row.includes(null))) return null;
  const wordsOf = (row, group) => row.map((value, gene) => [
    `Value: ${value === null ? 'none' : formatFixed(value)}`, ...(facts?.(gene, group) ?? [])
  ].map(escapeHtml).join('<br>'));
  return Object.defineProperties([], Object.fromEntries(z.map((row, group) => {
    /** @type {string[]|null} */
    let words = null;
    return [group, { enumerable: true, get: () => (words ??= wordsOf(row, group)) }];
  })));
}

/** A trace's hover: the names (a template's lines), then what `linesOf` says: the template would write a value that is not there as 0.00. */
const hoverOf = (names, lines) => ({
  ...(lines === null ? {} : { hovertext: lines }),
  hovertemplate: `${names}<br>${lines === null ? 'Value: %{z:.2f}' : '%{hovertext}'}<extra></extra>`,
  hoverlabel: hoverStyle()
});

/** A heatmap as its frame knows it: every group is named in a file, genes as many as it has room for (`grid-frame.js`). */
function gridOf(data, options, { z, ticks, label }) {
  const clustering = data.clustering ?? null;
  return {
    rows: { names: data.matrix.groupNames, all: data.rowsInOrder !== true },
    columns: { names: data.matrix.genes, all: false },
    trees: { above: drawsTree(clustering, options, 'row'), beside: drawsTree(clustering, options, 'col') },
    scales: [{ title: label, ticks }],
    // A cell of no value stays empty.
    values: options.showValues === true ? z.map(row => row.map(value => (value === null ? '' : value.toFixed(2)))) : null,
  };
}

const geneHeatmapDefinition = {
  id: 'gene-heatmap',
  name: 'Gene heatmap',
  description: 'Expression heatmap for marker genes',
  supportedTypes: ['expression_matrix'],
  // What one mark stands for (`plot-picture.js` `marksOf`): a cell of the matrix is a gene's mean in a group.
  marks: 'groups',
  supportedLayouts: ['single'],
  supportsLegend: false,
  // Its frame names its axes for the box (`grid-frame.js`).
  fitTickLabels: () => false,

  // What a person can write of its axes (`plot-name-options.js`).
  axes: { x: 'name', y: 'name' },
  writesAxisNames: () => true,

  defaultOptions: {
    colorscale: 'auto',
    transform: 'auto',
    showValues: false,
    reverseColorscale: false,
    rangeMode: 'auto',
    zmin: -3,
    zmax: 3,
    // Internal flag for modal option visibility; set by UI depending on whether
    // clustering/dendrogram data is available for this figure.
    hasClustering: false,
    showRowDendrogram: true,
    showColDendrogram: true,
    // Clustering of the marker heatmap (re-clustered by GenesPanelUI, never
    // by testing again).
    clusterGenes: true,
    clusterGroups: true,
    distance: 'correlation',
    linkage: 'average'
  },

  optionSchema: {
    transform: {
      type: 'select',
      label: 'Transform',
      options: [
        { value: 'auto', label: 'Automatic' },
        { value: 'zscore', label: 'z-score' },
        { value: 'log1p', label: 'log(1 + x)' },
        { value: 'none', label: 'Mean' }
      ]
    },
    clusterGenes: {
      type: 'checkbox',
      label: 'Cluster genes',
      showWhen: (opts) => opts?.hasClustering === true
    },
    clusterGroups: {
      type: 'checkbox',
      label: 'Cluster groups',
      showWhen: (opts) => opts?.hasClustering === true
    },
    distance: {
      type: 'select',
      label: 'Distance',
      options: [
        { value: 'correlation', label: 'Correlation' },
        { value: 'euclidean', label: 'Euclidean' },
        { value: 'cosine', label: 'Cosine' }
      ],
      showWhen: (opts) => opts?.hasClustering === true
    },
    linkage: {
      type: 'select',
      label: 'Linkage',
      options: [
        { value: 'average', label: 'Average' },
        { value: 'complete', label: 'Complete' },
        { value: 'single', label: 'Single' }
      ],
      showWhen: (opts) => opts?.hasClustering === true
    },
    showRowDendrogram: {
      type: 'checkbox',
      label: 'Show gene dendrogram',
      showWhen: (opts) => opts?.hasClustering === true
    },
    showColDendrogram: {
      type: 'checkbox',
      label: 'Show group dendrogram',
      showWhen: (opts) => opts?.hasClustering === true
    },
    colorscale: {
      type: 'select',
      label: 'Colors',
      options: [
        { value: 'auto', label: 'Automatic' },
        { value: 'RdBu', label: 'Blue-Red (diverging)' },
        { value: 'Reds', label: 'Reds' },
        { value: 'Viridis', label: 'Viridis' },
        { value: 'Blues', label: 'Blues' },
        { value: 'YlOrRd', label: 'Yellow-Red' },
        { value: 'Greens', label: 'Greens' }
      ]
    },
    showValues: { type: 'checkbox', label: 'Show values where they fit' },
    reverseColorscale: { type: 'checkbox', label: 'Reverse colors' },
    rangeMode: {
      type: 'select',
      label: 'Color range',
      options: [
        { value: 'auto', label: 'Auto' },
        { value: 'zscore', label: 'z-score default (−3 to 3)' },
        { value: 'fixed', label: 'Fixed (zmin/zmax)' }
      ]
    },
    zmin: {
      type: 'range',
      label: 'Color min (zmin)',
      min: -6,
      max: 6,
      step: 0.1,
      showWhen: (opts) => opts?.rangeMode === 'fixed'
    },
    zmax: {
      type: 'range',
      label: 'Color max (zmax)',
      min: -6,
      max: 6,
      step: 0.1,
      showWhen: (opts) => opts?.rangeMode === 'fixed'
    }
  },

  /**
   * Build traces for the heatmap
   *
   * @param {Object} data - Expression matrix data
   * @param {Object} options - Plot options
   * @returns {Object[]} Plotly traces
   */
  buildTraces(data, options, layoutEngine, viewport) {
    const {
      showValues,
      reverseColorscale,
      rangeMode,
      zmin,
      zmax
    } = options;
    if (typeof options.colorscale !== 'string' || options.colorscale.length === 0) {
      throw new ContractError('heatmap-colorscale', 'Heatmap colorscale must be a non-empty string');
    }
    if (typeof showValues !== 'boolean' || typeof reverseColorscale !== 'boolean') {
      throw new ContractError('heatmap-display-options', 'Heatmap display options must be booleans');
    }
    if (!['auto', 'zscore', 'fixed'].includes(rangeMode)) {
      throw Object.assign(new RangeError(`Unknown heatmap rangeMode: ${String(rangeMode)}`), { code: 'heatmap-range-mode' });
    }

    const { values, genes, groupNames, nRows, nCols } = data.matrix;
    const transform = data.matrix.transform;
    if (!['none', 'zscore', 'log1p'].includes(transform)) {
      throw Object.assign(new RangeError(`Unknown heatmap matrix transform: ${String(transform)}`), { code: 'heatmap-transform' });
    }
    if (!Number.isSafeInteger(nRows) || nRows < 1 || !Number.isSafeInteger(nCols) || nCols < 1) {
      throw Object.assign(new RangeError('Heatmap matrix dimensions must be positive integers'), { code: 'heatmap-dimensions' });
    }
    if ((!Array.isArray(values) && !ArrayBuffer.isView(values)) || values.length !== nRows * nCols) {
      throw new ContractError('heatmap-values-length', 'Heatmap matrix values must match nRows × nCols exactly');
    }
    if (!Array.isArray(genes) || genes.length !== nRows || genes.some(gene => typeof gene !== 'string')) {
      throw new ContractError('heatmap-genes', 'Heatmap genes must contain one string for every matrix row');
    }
    if (
      !Array.isArray(groupNames) ||
      groupNames.length !== nCols ||
      groupNames.some(group => typeof group !== 'string')
    ) {
      throw new ContractError('heatmap-group-names', 'Heatmap groupNames must contain one string for every matrix column');
    }
    const clustering = data.clustering === undefined ? null : data.clustering;
    if (clustering !== null && (typeof clustering !== 'object' || Array.isArray(clustering))) {
      throw new ContractError('heatmap-clustering', 'Heatmap clustering must be an object or null');
    }
    const showRowDendrogram = options.showRowDendrogram;
    const showColDendrogram = options.showColDendrogram;
    if (typeof showRowDendrogram !== 'boolean' || typeof showColDendrogram !== 'boolean') {
      throw new ContractError('heatmap-dendrogram-options', 'Heatmap dendrogram display options must be booleans');
    }

    // Absent from a caller's own options (the marker panel's), each is off.
    const scale = options.scale ?? 'none';
    if (scale !== 'none' && scale !== 'row-range') {
      throw Object.assign(new RangeError(`Unknown heatmap scale: ${String(scale)}`), { code: 'heatmap-scale' });
    }
    const marks = options.marks ?? [];
    if (!Array.isArray(marks) || marks.some(mark => !Number.isSafeInteger(mark?.row) || mark.row < 0 || mark.row >= nCols
      || !Number.isSafeInteger(mark.column) || mark.column < 0 || mark.column >= nRows)) {
      throw new ContractError('heatmap-mark', 'A heatmap mark is {row: a group, column: a gene}, each a place of the matrix');
    }
    const colorRange = colorRangeOf(rangeMode, zmin, zmax);
    if (options.scrollRows === true) {
      if (marks.length > 0 || clustering !== null || showValues) {
        throw new ContractError('heatmap-scroll-overlays', 'A heatmap that scrolls its rows draws no marks, dendrograms or values');
      }
      requireOrder(data.matrix);
      return scrolledTraces(data, options, viewport, colorRange, scale);
    }
    if (options.scrollRows !== undefined && options.scrollRows !== false) throw new ContractError('heatmap-scroll-rows', 'Heatmap scrollRows must be a boolean');
    if (data.matrix.order !== undefined) throw new ContractError('heatmap-row-order-without-scroll', 'A heatmap draws an order of its rows only when it scrolls them (scrollRows)');

    const { z, ticks, middle, label, colorscale } = drawnMatrix(data, options, colorRange);
    const { colorbars: [colorbar], trees, values: written } = gridFrame(gridOf(data, options, { z, ticks, label }), viewport);
    const theme = getPlotTheme();
    const traces = [];

    // Plotly's SVG heatmap: its WebGL one (`heatmapgl`) draws no category
    // axis and smooths the cells into one another.
    const traceType = 'heatmap';

    const trace = {
      type: traceType,
      z,
      // Gene and group names are dataset-supplied. They are the category
      // coordinates, so they become axis tick labels and the `%{x}` / `%{y}`
      // hover substitutions, all of which Plotly parses for its HTML subset.
      // `buildLayout` escapes its tickvals the same way so the two agree.
      x: genes.map(gene => escapeHtml(gene)),
      y: groupNames.map(group => escapeHtml(group)),
      colorscale: plotColorScale(colorscale),
      reversescale: reverseColorscale,
      ...colorRange,
      ...middle,
      showscale: colorbar !== null,
      colorbar,
      ...hoverOf('<b>%{x}</b><br>Group: %{y}', linesOf(z, data.facts ?? null)),
      ...written
    };

    traces.push(trace);

    if (marks.length > 0) {
      // A dot at each place marked, on the heatmap's own category axes: the ink ringed in the plot's background, so
      // it stands out of the lightest cell and the darkest alike.
      traces.push({
        type: 'scatter',
        mode: 'markers',
        x: marks.map(mark => escapeHtml(genes[mark.column])),
        y: marks.map(mark => escapeHtml(groupNames[mark.row])),
        marker: { size: 6, color: theme.text, line: { width: 1.5, color: theme.plotBg } },
        hoverinfo: 'skip',
        showlegend: false
      });
    }

    traces.push(...drawTrees({
      above: trees.above ? { root: clustering.rowDendrogram, order: clustering.rowOrder } : null,
      beside: trees.beside ? { root: clustering.colDendrogram, order: clustering.colOrder } : null,
    }));

    return traces;
  },

  /**
   * Build layout for the heatmap
   *
   * @param {Object} data - Expression matrix data
   * @param {Object} options - Plot options
   * @returns {Object} Plotly layout
   */
  buildLayout(data, options, layoutEngine, viewport) {
    if (options.scrollRows === true) return scrolledLayout(data, options, viewport);
    const layout = BasePlot.createLayout({ showLegend: false });
    const { genes, groupNames } = data.matrix;
    const frame = gridFrame(gridOf(data, options, drawnMatrix(data, options, colorRangeOf(options.rangeMode, options.zmin, options.zmax))), viewport);
    const { x, y } = frame.cells;
    const { clustering } = data;

    // Genes and groups by their names, numbers or not (Leiden's "0", "1", …): Plotly makes an axis whose names are
    // all numbers a linear one, and the matrix, given in its own order, would be drawn at those numbers.
    layout.xaxis = gridAxis(genes, frame.columns, x);
    layout.yaxis = { ...gridAxis(groupNames, frame.rows, y), autorange: 'reversed' };
    layout.margin = frame.margin;
    if (viewport?.onPaper === true && frame.note !== null) layout.meta = { cellucidNote: frame.note };

    Object.assign(layout, treeAxes({
      above: frame.trees.above ? { root: clustering.rowDendrogram } : null, beside: frame.trees.beside ? { root: clustering.colDendrogram } : null,
    }, frame.cells, { across: genes.length, down: groupNames.length }));

    return layout;
  },

  /** The box that names every group, and holds the color bar and the trees (`plot-file.js`). */
  leastSize(data, box, options) {
    if (data.matrix === null || options.scrollRows === true) return { width: 0, height: 0 };
    return leastGrid(gridOf(data, options, drawnMatrix(data, options, colorRangeOf(options.rangeMode, options.zmin, options.zmax))), box);
  },

  /**
   * Render the heatmap
   */
  async render(data, options, container, layoutEngine) {
    // A result with no gene passing the filters has no matrix: every path
    // that draws it (the expanded view, a redraw after a plot option, the
    // preview) shows that, in the one place the heatmap is drawn.
    if (data?.matrix === null) {
      const empty = container.ownerDocument.createElement('p');
      empty.className = 'empty-state';
      empty.textContent = typeof data.emptyText === 'string' ? data.emptyText : 'No genes pass the filters.';
      container.replaceChildren(empty);
      return null;
    }
    const figure = await PlotFactory.render({
      definition: this,
      pageData: data,
      options,
      container,
      layoutEngine
    });
    if (options.scrollRows === true) followRowWindow(figure, this, data, options, layoutEngine);
    else followTrees(figure);
    return figure;
  },

  /**
   * Export heatmap data to CSV
   */
  exportCSV(data, options) {
    const { matrix } = data;
    if (matrix === null) {
      // No gene passes the filters: a table of no genes.
      return {
        rows: [],
        columns: ['gene'],
        metadata: { plotType: 'gene-heatmap', transform: null, geneCount: 0, groupCount: 0, exportDate: new Date().toISOString() },
      };
    }
    const { genes, groupNames, values, nCols, transform } = matrix;

    const rows = [];
    const columns = ['gene', ...groupNames];
    // The rows a heatmap that scrolls them draws, in its order; every row otherwise.
    const order = drawnRows(matrix);
    const count = drawnCount(matrix);

    for (let position = 0; position < count; position++) {
      const r = order === null ? position : order[position];
      const row = { gene: genes[r] };
      for (let c = 0; c < nCols; c++) {
        setOwnDataProperty(
          row,
          groupNames[c],
          values[r * nCols + c].toFixed(4)
        );
      }
      rows.push(row);
    }

    return {
      rows,
      columns,
      metadata: {
        plotType: 'gene-heatmap',
        transform,
        geneCount: count,
        groupCount: nCols,
        exportDate: new Date().toISOString()
      }
    };
  }
};

PlotRegistry.register(geneHeatmapDefinition);
export default geneHeatmapDefinition;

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

import { PlotFactory, PlotRegistry, BasePlot, COMMON_HOVER_STYLE, createMinimalPlotly } from '../plot-factory.js';
import { getPlotTheme } from '../../shared/plot-theme.js';
import { setOwnDataProperty } from '../../../../utils/exact-record.js';
import { escapeHtml } from '../../../utils/dom-utils.js';
import { geneValueLabel } from '../../../../data/expression-transform.js';
import { formatCount } from '../../../../utils/format-units.js';
import {
  bandEdges, bandGrid, clampRowWindow, columnEdges, defaultRowWindow, drawnCount, drawnRows,
  ensureLevels, levelsOf, needsLevels, rowsPerBand, windowRows,
} from '../row-window.js';

function truncateLabel(label, maxLen) {
  if (typeof label !== 'string') {
    throw new TypeError('Heatmap labels must be strings');
  }
  if (!Number.isSafeInteger(maxLen) || maxLen < 2) {
    throw new RangeError('Heatmap label length must be an integer of at least 2');
  }
  if (label.length <= maxLen) return label;
  if (maxLen <= 1) return '…';
  const keep = maxLen - 1;
  const head = Math.ceil(keep / 2);
  const tail = Math.floor(keep / 2);
  return label.slice(0, head) + '…' + label.slice(label.length - tail);
}

/**
 * Build the sparse tick configuration for a heatmap axis.
 *
 * `labels` are the raw dataset strings. Truncation runs on the raw label so the
 * visible length stays correct, and every emitted string is escaped afterwards:
 * `ticktext` is parsed for Plotly's HTML subset, and `tickvals` has to match the
 * escaped category coordinates the trace publishes.
 *
 * @param {string[]} labels
 * @param {number} maxTicks
 * @param {number|null} [truncateLen]
 * @returns {Object} Plotly axis tick configuration
 */
function buildSparseTicks(labels, maxTicks, truncateLen = null) {
  if (!Array.isArray(labels) || labels.some(label => typeof label !== 'string')) {
    throw new TypeError('Heatmap tick labels must be an array of strings');
  }
  if (!Number.isSafeInteger(maxTicks) || maxTicks < 2) {
    throw new RangeError('Heatmap maximum tick count must be an integer of at least 2');
  }
  if (truncateLen !== null && (!Number.isSafeInteger(truncateLen) || truncateLen < 2)) {
    throw new RangeError('Heatmap tick truncation length must be null or an integer of at least 2');
  }
  const items = labels;
  const n = labels.length;
  if (n === 0) return {};

  if (n <= maxTicks) {
    return truncateLen
      ? {
          tickmode: 'array',
          tickvals: items.map((l) => escapeHtml(l)),
          ticktext: items.map((l) => escapeHtml(truncateLabel(l, truncateLen)))
        }
      : {};
  }

  // Both ends named and no two labels closer than `maxTicks` of them leave room for (`spreadTickIndices`).
  const selected = PlotFactory.spreadTickIndices(n, maxTicks).map(index => items[index]);

  return {
    tickmode: 'array',
    tickvals: selected.map((l) => escapeHtml(l)),
    ticktext: selected.map((l) => escapeHtml(truncateLen ? truncateLabel(l, truncateLen) : l))
  };
}

/** The color range a heatmap is drawn over: its values', the z-score's usual, or the one given. */
function colorRangeOf(rangeMode, zmin, zmax) {
  if (rangeMode === 'auto') return { zauto: true };
  if (rangeMode === 'zscore') return { zauto: false, zmin: -3, zmax: 3 };
  if (!Number.isFinite(zmin) || !Number.isFinite(zmax)) {
    throw new TypeError('Fixed heatmap range requires finite zmin and zmax');
  }
  if (zmin >= zmax) {
    throw new RangeError('Fixed heatmap range requires zmin less than zmax');
  }
  return { zauto: false, zmin, zmax };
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
/** The room left of the row axis for its title (the rows' order), in px. */
const ROW_TITLE_ROOM_PX = 16;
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
  if (!(order instanceof Int32Array) && !Array.isArray(order)) throw new TypeError('A heatmap\'s row order is an Int32Array or an array of rows');
  const seen = new Uint8Array(nRows);
  for (let at = 0; at < order.length; at++) {
    const row = order[at];
    if (!Number.isSafeInteger(row) || row < 0 || row >= nRows || seen[row] === 1) {
      throw new RangeError('A heatmap\'s row order names each of its rows at most once');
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
  const title = typeof data.rowOrderLabel === 'string' && data.rowOrderLabel.length > 0 ? ROW_TITLE_ROOM_PX : 0;
  const margin = { l: nameRoom + title, r: RIGHT_ROOM_PX, t: STATUS_ROOM_PX, b: UNDER_ROOM_PX, pad: 0 };
  const width = Math.max(1, (viewport?.width ?? 0) - margin.l - margin.r);
  const height = Math.max(1, (viewport?.height ?? 0) - margin.t - margin.b);
  // The bands drawn at most: a pixel row each, and no more cells than Plotly draws within a frame.
  const groups = columnEdges(data.matrix.nCols, width).length - 1;
  const bands = Math.max(1, Math.min(Math.floor(height), Math.floor(DRAWN_CELLS / Math.max(1, groups))));
  return { margin, width, height, bands };
}

/** The window a scrolled heatmap draws: the one asked (`options.rowWindow`), else the first rows, each named. */
function windowOf(data, options, frame) {
  const count = drawnCount(data.matrix);
  const asked = options.rowWindow ?? null;
  if (asked !== null && (typeof asked !== 'object' || !Number.isFinite(asked.top) || !Number.isFinite(asked.span))) {
    throw new TypeError('A heatmap\'s row window is {top, span}, two finite numbers');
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
  return [{
    type: 'heatmap',
    z: grid,
    x: Array.from(columns),
    y: Array.from(rows),
    text: rowNames,
    // One array of the column groups' names for every band: the hover reads its column of it.
    customdata: grid.map(() => columnNames),
    colorscale: options.colorscale,
    reversescale: options.reverseColorscale,
    ...colorRange,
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
      ypad: COLUMN_NAMES_PX,
      tickangle: 0,
      nticks: 4,
      tickfont: { family: theme.fontFamily, size: SCROLLED_TICK_PX, color: theme.textMuted },
      title: {
        text: escapeHtml(typeof data.valueLabel === 'string' ? data.valueLabel : 'Value'),
        side: 'top',
        font: { family: theme.fontFamily, size: STATUS_TEXT_PX, color: theme.text }
      }
    },
    hovertemplate: '<b>%{text}</b><br>%{customdata}<br>Value: %{z:.2f}<extra></extra>',
    hoverlabel: COMMON_HOVER_STYLE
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

  const columnRoom = Math.ceil(Math.max(...matrix.groupNames.map(name => Math.min(ROW_NAME_CHARS, name.length)), 1) * CHARACTER_WIDTH_RATIO * SCROLLED_TICK_PX) + COLUMN_TICK_GAP_PX;
  const columnTicks = PlotFactory.spreadTickIndices(matrix.nCols, Math.max(2, Math.floor(frame.width / columnRoom)));
  layout.xaxis = {
    title: '',
    range: [0, matrix.nCols],
    fixedrange: true,
    automargin: false,
    showgrid: false,
    zeroline: false,
    tickangle: 0,
    tickfont,
    tickmode: 'array',
    tickvals: columnTicks.map(column => column + 0.5),
    ticktext: columnTicks.map(column => escapeHtml(truncateLabel(matrix.groupNames[column], ROW_NAME_CHARS)))
  };

  // A row named where it is tall enough for its name; ranks at round numbers otherwise.
  const { first, last } = windowRows(window, count);
  const rowPixels = window.span > 0 ? frame.height / window.span : 0;
  let rowTicks;
  if (rowPixels >= SCROLLED_TICK_PX + 2) {
    const positions = Array.from({ length: last - first }, (_, at) => first + at);
    rowTicks = {
      tickvals: positions.map(position => position + 0.5),
      ticktext: positions.map(position => escapeHtml(truncateLabel(matrix.genes[order === null ? position : order[position]], ROW_NAME_CHARS)))
    };
  } else {
    const step = rankStep(RANK_TICK_SPACING_PX / Math.max(rowPixels, 1e-9));
    const ranks = [];
    for (let rank = Math.max(step, Math.ceil((window.top + 1) / step) * step); rank <= window.top + window.span; rank += step) ranks.push(rank);
    rowTicks = { tickvals: ranks.map(rank => rank - 0.5), ticktext: ranks.map(rank => formatCount(rank)) };
  }
  const orderLabel = typeof data.rowOrderLabel === 'string' && data.rowOrderLabel.length > 0 ? data.rowOrderLabel : null;
  layout.yaxis = {
    title: orderLabel === null ? '' : { text: escapeHtml(orderLabel), font: { family: theme.fontFamily, size: STATUS_TEXT_PX, color: theme.text }, standoff: 2 },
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

/** What each drawn heatmap that scrolls its rows draws, and the window it shows. @type {WeakMap<HTMLElement, Object>} */
const followed = new WeakMap();

/**
 * Let a drawn heatmap that scrolls its rows be scrolled and zoomed: the
 * wheel (with Ctrl, a pinch: zoom about the pointer), the keys while it has
 * the focus, and Plotly's own zoom over the row axis, each moving the window
 * and drawing it again at its resolution. Draws are one at a time and one a
 * frame, the latest window wins; levels a draw needs are built first, in
 * slices (`ensureLevels`). A wheel the window cannot follow (at the first or
 * last row) is left to the page, so the page scrolls on. A figure drawn
 * again with other data opens on its first rows again.
 *
 * @param {HTMLElement & {on?: Function}} figure - The Plotly graph div
 * @param {Object} definition
 * @param {Object} data
 * @param {Object} options
 * @param {Object|null} layoutEngine
 */
function followRowWindow(figure, definition, data, options, layoutEngine) {
  const known = followed.get(figure);
  if (known !== undefined) {
    Object.assign(known, { data, options, layoutEngine, drawn: null, drawingWindow: null, wanted: null });
    known.describe();
    return;
  }
  /**
   * What it draws; the window drawn (null: the first rows), the one being drawn (shown before its draw ends: Plotly
   * gives the page back between its steps) and the one asked next.
   */
  const state = { data, options, layoutEngine, drawn: null, drawingWindow: null, wanted: null, drawing: false, describe: () => {} };
  followed.set(figure, state);
  const count = () => drawnCount(state.data.matrix);
  const frame = () => scrolledFrame(state.data, { width: figure.clientWidth, height: figure.clientHeight });
  // A key while a window is drawn moves from that window: its rows may already show.
  const now = () => state.wanted ?? state.drawingWindow ?? state.drawn ?? defaultRowWindow(count(), frame().height);
  state.describe = () => {
    const { height, bands } = frame();
    const words = windowWords(state.drawn ?? defaultRowWindow(count(), height), count(), bands);
    const order = typeof state.data.rowOrderLabel === 'string' && state.data.rowOrderLabel.length > 0 ? `, ${state.data.rowOrderLabel}` : '';
    figure.setAttribute('aria-label', `Heatmap: ${words}${order}. Arrow, Page Up and Page Down, Home and End keys scroll; plus and minus zoom.`);
  };
  const drawWanted = async () => {
    state.drawing = true;
    try {
      while (state.wanted !== null) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        if (!figure.isConnected || state.wanted === null) return;
        const next = state.wanted;
        state.wanted = null;
        // From here until it is drawn, the window keys move from (`now`), its levels built first.
        state.drawingWindow = next;
        try {
          const { data: page, options: drawnWith, layoutEngine: engine } = state;
          if (needsLevels(next, count(), frame().bands)) await ensureLevels(page.matrix, scaleOf(drawnWith));
          if (!figure.isConnected || state.data !== page) continue;
          await PlotFactory.update({ definition, figure, pageData: page, options: { ...drawnWith, rowWindow: next }, layoutEngine: engine });
          state.drawn = next;
          state.describe();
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

  figure.tabIndex = 0;
  figure.setAttribute('role', 'region');
  figure.setAttribute('aria-roledescription', 'scrolling heatmap');
  state.describe();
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
 * The range of a tree's axis that puts its leaves (0 … `count` - 1, the
 * drawn order) at the places of the heatmap's category axis: category k
 * stands at k, its cell from k - 1/2 to k + 1/2.
 *
 * @param {number} count
 * @returns {[number, number]}
 */
function treePlaces(count) {
  return [-0.5, count - 0.5];
}

/** The tree axes and the heatmap axes they are drawn along. */
const TREE_AXES = Object.freeze([['xaxis2', 'xaxis'], ['yaxis3', 'yaxis']]);
/** Each drawn heatmap's listener that keeps its trees on its axes. @type {WeakMap<HTMLElement, Function>} */
const treeFollowers = new WeakMap();

/**
 * Keep a drawn heatmap's trees on its axes: the heatmap zoomed or reset (a
 * drag, the zoom buttons), each tree's axis is set to the places its
 * heatmap axis shows. Plotly matches only axes of one type, and a tree's
 * axis is of numbers, the heatmap's of categories. Listened to anew at each
 * draw: a draw that starts the plot again (`Plotly.purge`) lets its
 * listeners go.
 *
 * @param {HTMLElement & {on?: Function, removeListener?: Function, _fullLayout?: Object}} figure - The Plotly graph div
 */
function followTrees(figure) {
  const before = treeFollowers.get(figure);
  if (before !== undefined) figure.removeListener?.('plotly_relayout', before);
  const follow = () => {
    const layout = figure._fullLayout;
    const moves = {};
    for (const [tree, along] of TREE_AXES) {
      const range = layout?.[along]?.range;
      const at = layout?.[tree]?.range;
      if (!Array.isArray(range) || !Array.isArray(at)) continue;
      if (at[0] !== range[0] || at[1] !== range[1]) moves[`${tree}.range`] = [range[0], range[1]];
    }
    // Setting a tree's axis is a relayout of its own, which finds the trees in place.
    if (Object.keys(moves).length === 0) return;
    createMinimalPlotly().then(Plotly => Plotly.relayout(figure, moves)).catch(error => {
      console.error('[gene-heatmap] The trees could not follow the heatmap\'s zoom:', error);
    });
  };
  treeFollowers.set(figure, follow);
  figure.on?.('plotly_relayout', follow);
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

  defaultOptions: {
    colorscale: 'RdBu',
    transform: 'zscore',
    showValues: false,
    reverseColorscale: true,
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
    clusterRows: true,
    clusterCols: true,
    distance: 'correlation',
    linkage: 'average'
  },

  optionSchema: {
    transform: {
      type: 'select',
      label: 'Transform',
      options: [
        { value: 'zscore', label: 'z-score' },
        { value: 'log1p', label: 'log(1 + x)' },
        { value: 'none', label: 'None' }
      ]
    },
    clusterRows: {
      type: 'checkbox',
      label: 'Cluster genes',
      showWhen: (opts) => opts?.hasClustering === true
    },
    clusterCols: {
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
        { value: 'RdBu', label: 'Red-Blue (diverging)' },
        { value: 'Viridis', label: 'Viridis' },
        { value: 'Blues', label: 'Blues' },
        { value: 'YlOrRd', label: 'Yellow-Red' },
        { value: 'Greens', label: 'Greens' }
      ]
    },
    showValues: { type: 'checkbox', label: 'Show values' },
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
      colorscale,
      showValues,
      reverseColorscale,
      rangeMode,
      zmin,
      zmax
    } = options;
    if (typeof colorscale !== 'string' || colorscale.length === 0) {
      throw new TypeError('Heatmap colorscale must be a non-empty string');
    }
    if (typeof showValues !== 'boolean' || typeof reverseColorscale !== 'boolean') {
      throw new TypeError('Heatmap display options must be booleans');
    }
    if (!['auto', 'zscore', 'fixed'].includes(rangeMode)) {
      throw new RangeError(`Unknown heatmap rangeMode: ${String(rangeMode)}`);
    }

    const theme = getPlotTheme();

    const { values, genes, groupNames, nRows, nCols } = data.matrix;
    const transform = data.matrix.transform;
    if (!['none', 'zscore', 'log1p'].includes(transform)) {
      throw new RangeError(`Unknown heatmap matrix transform: ${String(transform)}`);
    }
    if (!Number.isSafeInteger(nRows) || nRows < 1 || !Number.isSafeInteger(nCols) || nCols < 1) {
      throw new RangeError('Heatmap matrix dimensions must be positive integers');
    }
    if ((!Array.isArray(values) && !ArrayBuffer.isView(values)) || values.length !== nRows * nCols) {
      throw new TypeError('Heatmap matrix values must match nRows × nCols exactly');
    }
    if (!Array.isArray(genes) || genes.length !== nRows || genes.some(gene => typeof gene !== 'string')) {
      throw new TypeError('Heatmap genes must contain one string for every matrix row');
    }
    if (
      !Array.isArray(groupNames) ||
      groupNames.length !== nCols ||
      groupNames.some(group => typeof group !== 'string')
    ) {
      throw new TypeError('Heatmap groupNames must contain one string for every matrix column');
    }
    const clustering = data.clustering === undefined ? null : data.clustering;
    if (clustering !== null && (typeof clustering !== 'object' || Array.isArray(clustering))) {
      throw new TypeError('Heatmap clustering must be an object or null');
    }
    const showRowDendrogram = options.showRowDendrogram;
    const showColDendrogram = options.showColDendrogram;
    if (typeof showRowDendrogram !== 'boolean' || typeof showColDendrogram !== 'boolean') {
      throw new TypeError('Heatmap dendrogram display options must be booleans');
    }

    // Absent from a caller's own options (the marker panel's), each is off.
    const scale = options.scale ?? 'none';
    if (scale !== 'none' && scale !== 'row-range') {
      throw new RangeError(`Unknown heatmap scale: ${String(scale)}`);
    }
    const marks = options.marks ?? [];
    if (!Array.isArray(marks) || marks.some(mark => !Number.isSafeInteger(mark?.row) || mark.row < 0 || mark.row >= nCols
      || !Number.isSafeInteger(mark.column) || mark.column < 0 || mark.column >= nRows)) {
      throw new TypeError('A heatmap mark is {row: a group, column: a gene}, each a place of the matrix');
    }
    const colorRange = colorRangeOf(rangeMode, zmin, zmax);
    if (options.scrollRows === true) {
      if (marks.length > 0 || clustering !== null || showValues) {
        throw new TypeError('A heatmap that scrolls its rows draws no marks, dendrograms or values');
      }
      requireOrder(data.matrix);
      return scrolledTraces(data, options, viewport, colorRange, scale);
    }
    if (options.scrollRows !== undefined && options.scrollRows !== false) throw new TypeError('Heatmap scrollRows must be a boolean');
    if (data.matrix.order !== undefined) throw new TypeError('A heatmap draws an order of its rows only when it scrolls them (scrollRows)');

    // Convert Float32Array to 2D array for Plotly.
    // Display is transposed: groups (rows) x genes (cols).
    // Avoid allocating `text` when not needed (large heatmaps).
    const z = new Array(nCols);
    const text = showValues ? new Array(nCols) : null;

    for (let g = 0; g < nCols; g++) {
      const row = new Array(nRows);
      const textRow = showValues ? new Array(nRows) : null;
      // Scaled to its own range, a row's least finite value is 0 and its largest 1; a row of one value is 0.
      let least = 0;
      let span = 1;
      if (scale === 'row-range') {
        let low = Infinity;
        let high = -Infinity;
        for (let r = 0; r < nRows; r++) {
          const v = values[r * nCols + g];
          if (v < low) low = v;
          if (v > high) high = v;
        }
        least = Number.isFinite(low) ? low : 0;
        span = high > low ? high - low : 1;
      }

      for (let r = 0; r < nRows; r++) {
        const v = scale === 'row-range' ? (values[r * nCols + g] - least) / span : values[r * nCols + g];
        const finite = Number.isFinite(v);
        // Plotly treats `null` as missing (renders as empty cell and doesn't
        // distort autoscaling).
        row[r] = finite ? v : null;
        if (showValues && textRow) {
          textRow[r] = finite ? v.toFixed(2) : '';
        }
      }

      z[g] = row;
      if (showValues && text && textRow) {
        text[g] = textRow;
      }
    }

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
      colorscale,
      reversescale: reverseColorscale,
      ...colorRange,
      showscale: true,
      colorbar: {
        orientation: 'h',
        thickness: 10,
        len: 0.9,
        x: 0.5,
        xanchor: 'center',
        y: -0.25,
        yanchor: 'top',
        // Upright ticks, a few of them: a narrow preview otherwise turns them.
        tickangle: 0,
        nticks: 4,
        tickfont: {
          family: theme.fontFamily,
          size: 9,
          color: theme.textMuted
        },
        title: {
          // What the colors are, with the units of the means the run read
          // (`data.values`, the result's values record: "z-score · log1p(norm.)").
          text: escapeHtml(typeof data.valueLabel === 'string'
            ? data.valueLabel
            : geneValueLabel(transform === 'zscore' ? 'z-score' : (transform === 'log1p' ? 'log(1 + x)' : 'Expression'), data.values ?? null)),
          side: 'top',
          font: {
            family: theme.fontFamily,
            size: 10,
            color: theme.text
          }
        }
      },
      hovertemplate: '<b>%{x}</b><br>' +
        'Group: %{y}<br>' +
        'Value: %{z:.2f}<extra></extra>',
      hoverlabel: COMMON_HOVER_STYLE
    };

    if (showValues) {
      trace.text = text;
      trace.texttemplate = '%{text}';
      trace.textfont = {
        family: theme.fontFamily,
        size: Math.min(10, Math.max(6, 100 / Math.max(1, nCols)))
      };
    }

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

    const pushDendrogramTraces = (dendrogram, order, axisName) => {
      if (!dendrogram || typeof dendrogram !== 'object') {
        throw new TypeError(`Heatmap ${axisName} dendrogram root is required`);
      }
      if (!Array.isArray(order) || order.length === 0) {
        throw new TypeError(`Heatmap ${axisName} dendrogram order is required`);
      }
      if (new Set(order).size !== order.length) {
        throw new TypeError(`Heatmap ${axisName} dendrogram order must contain unique leaf IDs`);
      }

      const leafPos = new Map();
      for (let i = 0; i < order.length; i++) {
        leafPos.set(order[i], i);
      }

      const xs = [];
      const ys = [];

      // Post-order over an explicit stack: a dendrogram can be a chain as
      // deep as its leaf count (single linkage), deeper than the call stack.
      const placed = new Map();
      const place = node => {
        if (!node || typeof node !== 'object') {
          throw new TypeError(`Heatmap ${axisName} dendrogram contains an invalid node`);
        }
        if (!node.isLeaf) return null;
        if (!leafPos.has(node.id)) {
          throw new RangeError(
            `Heatmap ${axisName} dendrogram leaf ${String(node.id)} is absent from its order`
          );
        }
        return { x: leafPos.get(node.id), y: 0 };
      };
      const stack = [dendrogram];
      while (stack.length > 0) {
        const node = stack[stack.length - 1];
        const leaf = place(node);
        if (leaf !== null) {
          placed.set(node, leaf);
          stack.pop();
          continue;
        }
        if (!Number.isFinite(node.height) || node.height < 0) {
          throw new TypeError(`Heatmap ${axisName} dendrogram heights must be finite and non-negative`);
        }
        const left = placed.get(node.left) ?? (place(node.left) || null);
        if (left === null) {
          stack.push(node.left);
          continue;
        }
        placed.set(node.left, left);
        const right = placed.get(node.right) ?? (place(node.right) || null);
        if (right === null) {
          stack.push(node.right);
          continue;
        }
        placed.set(node.right, right);
        stack.pop();
        const y = node.height;

        // vertical left
        xs.push(left.x, left.x, null);
        ys.push(left.y, y, null);
        // vertical right
        xs.push(right.x, right.x, null);
        ys.push(right.y, y, null);
        // horizontal
        xs.push(left.x, right.x, null);
        ys.push(y, y, null);

        placed.set(node, { x: (left.x + right.x) / 2, y });
      }

      if (axisName === 'row') {
        traces.push({
          type: 'scatter',
          mode: 'lines',
          x: xs,
          y: ys,
          xaxis: 'x2',
          yaxis: 'y2',
          line: { color: theme.axisLine, width: 1 },
          hoverinfo: 'skip',
          showlegend: false
        });
      } else {
        // col dendrogram: swap axes (distance on x, order position on y)
        traces.push({
          type: 'scatter',
          mode: 'lines',
          x: ys,
          y: xs,
          xaxis: 'x3',
          yaxis: 'y3',
          line: { color: theme.axisLine, width: 1 },
          hoverinfo: 'skip',
          showlegend: false
        });
      }
    };

    if (showRowDendrogram && clustering !== null) {
      pushDendrogramTraces(clustering.rowDendrogram, clustering.rowOrder, 'row');
    }
    if (showColDendrogram && clustering !== null) {
      pushDendrogramTraces(clustering.colDendrogram, clustering.colOrder, 'col');
    }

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
    const theme = getPlotTheme();
    const layout = BasePlot.createLayout({ showLegend: false });

    const { genes, groupNames } = data.matrix;
    const nGenes = genes.length;
    const nGroups = groupNames.length;

    // Determine if we need to rotate labels
    const maxGeneLen = genes.reduce((max, gene) => {
      if (typeof gene !== 'string') {
        throw new TypeError('Heatmap gene labels must be strings');
      }
      return Math.max(max, gene.length);
    }, 0);
    const rotateLabels = nGenes > 8 || maxGeneLen > 10;
    const tickAngle = rotateLabels ? -35 : 0;
    const xTickFontSize = Math.min(10, Math.max(6, Math.floor(220 / Math.max(10, nGenes))));
    const yTickFontSize = Math.min(10, Math.max(7, Math.floor(160 / Math.max(4, nGroups))));

    const clustering = data.clustering === undefined ? null : data.clustering;
    const showRowDendrogram =
      options.showRowDendrogram === true &&
      clustering !== null &&
      clustering.rowDendrogram !== undefined &&
      clustering.rowOrder !== undefined;
    const showColDendrogram =
      options.showColDendrogram === true &&
      clustering !== null &&
      clustering.colDendrogram !== undefined &&
      clustering.colOrder !== undefined;

    const dendroFrac = 0.18;
    // Row dendrogram is drawn above the heatmap (aligned to x).
    const topFrac = showRowDendrogram ? dendroFrac : 0;
    // Column dendrogram is drawn to the RIGHT of the heatmap (aligned to y).
    const rightFrac = showColDendrogram ? dendroFrac : 0;

    // Genes and groups by their names, numbers or not (Leiden's "0", "1", …): Plotly makes an axis whose names are
    // all numbers a linear one, and the matrix, given in its own order, would be drawn at those numbers.
    layout.xaxis = {
      title: '',
      type: 'category',
      tickangle: tickAngle,
      automargin: true,
      tickfont: {
        family: theme.fontFamily,
        size: xTickFontSize,
        color: theme.text
      },
      side: 'bottom',
      fixedrange: false,
      domain: [0, 1 - rightFrac],
      ...buildSparseTicks(genes, 40, 14)
    };

    layout.yaxis = {
      title: '',
      type: 'category',
      automargin: true,
      tickfont: {
        family: theme.fontFamily,
        size: yTickFontSize,
        color: theme.text
      },
      autorange: 'reversed', // First group at top
      fixedrange: false,
      domain: [0, 1 - topFrac]
    };

    // A tree's leaves stand at the places of the heatmap axis it is drawn along (`treePlaces`), and follow its zoom
    // (`followTrees`): only the heatmap's own axes zoom.
    if (showRowDendrogram) {
      layout.xaxis2 = {
        domain: [0, 1 - rightFrac],
        range: treePlaces(nGenes),
        fixedrange: true,
        showticklabels: false,
        showgrid: false,
        zeroline: false
      };
      layout.yaxis2 = {
        domain: [1 - topFrac, 1],
        fixedrange: true,
        showticklabels: false,
        showgrid: false,
        zeroline: false
      };
    }

    if (showColDendrogram) {
      layout.xaxis3 = {
        domain: [1 - rightFrac, 1],
        fixedrange: true,
        showticklabels: false,
        showgrid: false,
        zeroline: false
      };
      layout.yaxis3 = {
        domain: [0, 1 - topFrac],
        // The groups' axis runs down (reversed), and so does its tree's.
        range: treePlaces(nGroups).reverse(),
        fixedrange: true,
        showticklabels: false,
        showgrid: false,
        zeroline: false
      };
    }

    // Adjust margins based on content
    const groupLabelWidth = Math.max(
      40,
      groupNames.reduce((max, group) => {
        if (typeof group !== 'string') {
          throw new TypeError('Heatmap group labels must be strings');
        }
        return Math.max(max, Math.min(22, group.length) * 6);
      }, 0)
    );
    layout.margin = {
      l: Math.min(220, Math.max(60, groupLabelWidth)),
      r: 20,
      t: 30,
      // Extra space for rotated gene labels + horizontal colorbar.
      b: rotateLabels ? 140 : 110
    };

    return layout;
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
   * Update an existing heatmap
   */
  async update(figure, data, options, layoutEngine) {
    if (data?.matrix === null) return this.render(data, options, figure, layoutEngine);
    const updated = await PlotFactory.update({
      definition: this,
      figure,
      pageData: data,
      options,
      layoutEngine
    });
    if (options.scrollRows === true) followRowWindow(figure, this, data, options, layoutEngine);
    else followTrees(figure);
    return updated;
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

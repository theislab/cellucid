/**
 * Curves of a value along a common axis: one a group, in the group's color,
 * its name written beside it.
 *
 * Data: `{x, curves: [{name, color, y, said}], xLabel, yLabel}`: `x`, the
 * places every curve has a value at; `curves`, the one to name first, first,
 * and drawn over the others; `y`, a value a place, NaN where there is none
 * (the line breaks); `said`, what the pointer reads at each place.
 *
 * No legend: past eight colors a list beside the plot names no curve, so each
 * is named on the plot, as many as have room clear of every curve, line and
 * name, where it runs farthest from the others, a dash of its color before the
 * name; the pointer names every one. Past `CURVES_EVEN` curves those named
 * stand out and the others recede.
 *
 * Options: `log`, a logarithmic y axis (a ratio: twice and half lie as far
 * from 1); `referenceLines` (`reference-lines.js`).
 *
 * @module plots/types/line-plot
 */

import { BasePlot, hoverStyle } from '../plot-base.js';
import { PlotFactory } from '../plot-factory.js';
import { PlotRegistry } from '../../shared/plot-registry-utils.js';
import { PLOTLY_2D_SCATTER_TRACE_TYPE } from '../plotly-loader.js';
import { getPlotTheme } from '../../shared/plot-theme.js';
import { escapeHtml } from '../../../utils/dom-utils.js';
import { addReferenceLines, referenceLineTraces, requireReferenceLines } from '../reference-lines.js';
import { textHeight, textWidth } from '../text-measure.js';
import { formatSignificant } from '../../../../utils/format-units.js';

/** @typedef {{name: string, color: string, y: ArrayLike<number>, said: string[]}} Curve */
/** @typedef {{x: ArrayLike<number>, curves: Curve[], xLabel: string, yLabel: string}} Curves */

/** The most curves drawn alike: of more, the named ones stand out. */
const CURVES_EVEN = 8;
/** The room of the plot one name takes for itself where there are more, in px²: five on a preview, every one of thirty on an expanded plot. */
const NAME_ROOM = 9000;
const NAME_FONT_SIZE = 10;
/** The key before a name: a dash in its curve's color. */
const NAME_KEY = '— ';
/** What stays free around a name, and how far from its curve it may stand, the nearest first, in px. */
const NAME_CLEAR = 2;
const NAME_AWAY = Object.freeze([4, 10, 18, 28]);
/** The cells the plot is divided into to find room for a name, in px. */
const CELL = 2;
/** The plot's margins. */
const MARGIN = Object.freeze({ l: 48, r: 14, t: 12, b: 40 });
/** What stays free above and below the curves, as a share of their height. */
const Y_ROOM = 0.06;
/** The ticks of a logarithmic axis, in each tenfold: as many as there is height for. */
const LOG_TICKS = Object.freeze([[1, 1.5, 2, 3, 4, 6, 8], [1, 2, 5], [1, 3], [1]]);
const LOG_TICK_ROOM = 18;

const hasValue = (value, log) => Number.isFinite(value) && (!log || value > 0);

/** The y axis from the lowest to the highest value drawn and every reference line, with room beyond; in log10 on a logarithmic axis. */
function yRangeOf(curves, lines, log) {
  let [least, most] = [Infinity, -Infinity];
  const take = value => {
    if (!hasValue(value, log)) return;
    const at = log ? Math.log10(value) : value;
    least = Math.min(least, at);
    most = Math.max(most, at);
  };
  for (const { y } of curves) for (let i = 0; i < y.length; i++) take(y[i]);
  for (const line of lines) if (line.axis === 'y') take(line.value);
  const room = (most - least || 1) * Y_ROOM;
  return [least - room, most + room];
}

/** The ticks of a logarithmic axis over `range` (in log10) with room for `count` of them: the fullest of `LOG_TICKS` that fits. */
function logTicks([from, to], count) {
  const inRange = of => {
    const ticks = [];
    for (let ten = Math.floor(from); ten <= Math.ceil(to); ten++) {
      for (const part of of) {
        const value = part * 10 ** ten;
        if (Math.log10(value) >= from && Math.log10(value) <= to) ticks.push(Number(value.toPrecision(2)));
      }
    }
    return ticks;
  };
  return LOG_TICKS.map(inRange).find(ticks => ticks.length <= count) ?? inRange(LOG_TICKS.at(-1));
}

/** Where the curves are drawn in a plot of `viewport`: the axes' ranges, and the plot's own size in px. */
function frameOf({ x, curves }, { log, referenceLines }, viewport) {
  const lines = requireReferenceLines(referenceLines, 'line plot');
  return {
    log: log === true, xRange: [0, x[x.length - 1]], yRange: yRangeOf(curves, lines, log === true), across: lines.filter(line => line.axis === 'y').map(line => line.value),
    width: Math.max(1, viewport.width - MARGIN.l - MARGIN.r), height: Math.max(1, viewport.height - MARGIN.t - MARGIN.b),
    names: curves.length <= CURVES_EVEN ? curves.length : Math.max(1, Math.floor((viewport.width * viewport.height) / NAME_ROOM)),
  };
}

/**
 * Where a plot of `width` × `height` px is free of `points` (px, those not
 * finite passed over): of a box by its middle and size, whether it lies in the
 * plot and none of them in it. The cells that hold one are summed from the
 * corner, so a box is asked for in four reads however many curves there are.
 *
 * @param {Iterable<[number, number]>} points
 */
function roomBeside(points, { width, height }) {
  const [columns, rows] = [Math.ceil(width / CELL), Math.ceil(height / CELL)];
  const sums = new Int32Array((columns + 1) * (rows + 1));
  for (const [x, y] of points) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const [column, row] = [Math.min(columns - 1, Math.max(0, Math.floor(x / CELL))), Math.min(rows - 1, Math.max(0, Math.floor(y / CELL)))];
    sums[(row + 1) * (columns + 1) + column + 1] = 1;
  }
  for (let row = 1; row <= rows; row++) {
    for (let column = 1; column <= columns; column++) {
      const at = row * (columns + 1) + column;
      sums[at] += sums[at - 1] + sums[at - columns - 1] - sums[at - columns - 2];
    }
  }
  return ({ x, y, width: wide, height: tall }) => {
    const [left, right, top, bottom] = [x - wide / 2, x + wide / 2, y - tall / 2, y + tall / 2];
    if (left < 0 || top < 0 || right > width || bottom > height) return false;
    const [c0, c1, r0, r1] = [Math.floor(left / CELL), Math.ceil(right / CELL), Math.floor(top / CELL), Math.ceil(bottom / CELL)];
    const sum = (row, column) => sums[Math.min(rows, row) * (columns + 1) + Math.min(columns, column)];
    return sum(r1, c1) - sum(r0, c1) - sum(r1, c0) + sum(r0, c0) === 0;
  };
}

/** The first box of `size` that `fits` above or below one of a curve's `anchors` (px), over its middle, else to a side of it, with no other curve between the two unless it may lie `across` one: null where none does. */
function placeBeside(anchors, size, across, fits) {
  for (const anchor of anchors) {
    for (const away of NAME_AWAY) {
      for (const side of [-1, 1]) {
        for (const aside of [0, 0.5, -0.5]) {
          const box = { ...size, x: anchor.x + aside * size.width, y: anchor.y + side * (away + size.height / 2) };
          if ((across || !anchor.others.some(y => (y - anchor.y) * (y - box.y) < 0)) && fits(box)) return { anchor, box };
        }
      }
    }
  }
  return null;
}

/**
 * The names beside their curves: each beside the place its curve runs farthest
 * from every other where there is room for it, clear of every curve, reference
 * line and name placed before; of each curve named, by its place among them,
 * the annotation. A line in the curve's color leads to it, across another curve
 * only where a few run so close together that a name has no other place.
 *
 * @param {Curves} data
 * @param {ReturnType<typeof frameOf>} frame
 * @returns {Map<number, Object>}
 */
function namesOf({ x, curves }, { xRange, yRange, log, across: lines, width, height, names }) {
  const theme = getPlotTheme();
  const font = { family: theme.fontFamily, size: NAME_FONT_SIZE };
  const across = value => ((value - xRange[0]) / (xRange[1] - xRange[0])) * width;
  const down = value => (hasValue(value, log) ? (1 - ((log ? Math.log10(value) : value) - yRange[0]) / (yRange[1] - yRange[0])) * height : NaN);
  const places = curves.map(({ y }) => Array.from(x, (_, i) => down(y[i])));
  // A curve covers what lies along it, not only the places it has values at.
  function* covered() {
    for (const of of places) {
      for (let i = 0; i < of.length; i++) {
        const [x0, x1, y0, y1] = [across(x[i]), across(x[i + 1] ?? x[i]), of[i], of[i + 1] ?? NaN];
        yield /** @type {[number, number]} */ ([x0, y0]);
        const parts = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / CELL) || 0;
        for (let part = 1; part < parts; part++) yield /** @type {[number, number]} */ ([x0 + ((x1 - x0) * part) / parts, y0 + ((y1 - y0) * part) / parts]);
      }
    }
    for (const line of lines) for (let left = 0; left < width; left += CELL) yield /** @type {[number, number]} */ ([left, down(line)]);
  }
  const free = roomBeside(covered(), { width, height });
  /** @type {Array<{x: number, y: number, width: number, height: number}>} */
  const taken = [];
  const apart = box => taken.every(other => Math.abs(other.x - box.x) >= (other.width + box.width) / 2 || Math.abs(other.y - box.y) >= (other.height + box.height) / 2);
  /** @type {Map<number, Object>} */
  const placed = new Map();
  const passes = curves.length <= CURVES_EVEN ? [false, true] : [false];
  for (const [own, curve, over] of passes.flatMap(over => curves.map((curve, own) => /** @type {[number, Curve, boolean]} */ ([own, curve, over])))) {
    if (placed.size === names) break;
    if (placed.has(own)) continue;
    const anchors = Array.from(x, (value, at) => {
      const y = places[own][at];
      const others = places.filter((of, other) => other !== own && Number.isFinite(of[at])).map(of => of[at]);
      return { at, x: across(value), y, others, clear: others.reduce((least, other) => Math.min(least, Math.abs(other - y)), height) };
    }).filter(({ y }) => Number.isFinite(y)).sort((a, b) => b.clear - a.clear || a.at - b.at);
    const size = { width: Math.ceil(textWidth(`${NAME_KEY}${curve.name}`, font)) + 2 * NAME_CLEAR, height: Math.ceil(textHeight(1, NAME_FONT_SIZE)) + 2 * NAME_CLEAR };
    const found = placeBeside(anchors, size, over, box => free(box) && apart(box));
    if (found === null) continue;
    taken.push(found.box);
    const { anchor: { at, x: left, y: top }, box } = found;
    placed.set(own, {
      x: x[at], y: log ? Math.log10(curve.y[at]) : curve.y[at], xref: 'x', yref: 'y',
      text: `<span style="color:${escapeHtml(curve.color)}"><b>${NAME_KEY}</b></span>${escapeHtml(curve.name)}`,
      showarrow: true, arrowhead: 0, arrowwidth: 1, arrowcolor: curve.color, standoff: 0, ax: box.x - left, ay: box.y - top,
      font: { ...font, color: theme.text }, borderpad: 0,
    });
  }
  return placed;
}

const linePlotDefinition = {
  id: 'lineplot',
  name: 'Line plot',
  description: 'Curves of a value along a common axis, one a group',
  supportedTypes: ['curves'],
  // A curve is a group's.
  marks: 'groups',
  supportedLayouts: ['single'],
  supportsLegend: false,
  fitTickLabels: () => false,
  // What a person can write of its axes (`plot-name-options.js`).
  axes: { x: 'name', y: 'name' },
  defaultOptions: { log: false },
  optionSchema: { log: { type: 'checkbox', label: 'Log Y' } },

  /** @param {Curves} data */
  buildTraces(data, options, _layoutEngine, viewport) {
    const { x, curves } = data;
    const named = curves.length <= CURVES_EVEN ? null : namesOf(data, frameOf(data, options, viewport));
    const lines = curves.map((curve, index) => ({ curve, stands: named === null || named.has(index) })).filter(({ curve }) => Array.from(curve.y).some(value => hasValue(value, options.log)));
    if (lines.length === 0) return [];
    return [
      ...lines.reverse().map(({ curve, stands }) => ({
        type: PLOTLY_2D_SCATTER_TRACE_TYPE, mode: 'lines+markers', name: escapeHtml(curve.name), showlegend: false, connectgaps: false,
        x: Array.from(x), y: Array.from(curve.y, value => (hasValue(value, options.log) ? value : null)),
        line: { color: curve.color, width: stands ? 2 : 1 }, marker: { color: curve.color, size: stands ? 4 : 2 }, opacity: stands ? 1 : 0.5,
        text: curve.said.map(escapeHtml), hovertemplate: `<b>${escapeHtml(curve.name)}</b><br>%{text}<extra></extra>`, hoverlabel: hoverStyle(),
      })),
      ...referenceLineTraces(requireReferenceLines(options.referenceLines, 'line plot')),
    ];
  },

  /** @param {Curves} data */
  buildLayout(data, options, _layoutEngine, viewport) {
    const theme = getPlotTheme();
    const layout = BasePlot.createLayout({ showLegend: false });
    const tick = { family: theme.fontFamily, size: 9, color: theme.textMuted };
    const title = { family: theme.fontFamily, size: 10, color: theme.text };
    const lines = requireReferenceLines(options.referenceLines, 'line plot');
    const frame = frameOf(data, options, viewport);
    const { log, xRange, yRange, height } = frame;
    layout.margin = { ...MARGIN };
    const axis = { zeroline: false, gridcolor: theme.grid, tickfont: tick, automargin: false };
    layout.xaxis = { ...axis, type: 'linear', range: xRange, showgrid: false, nticks: 6, title: { text: escapeHtml(data.xLabel), font: title, standoff: 6 } };
    const ticks = log ? logTicks(yRange, Math.floor(height / LOG_TICK_ROOM)) : [];
    layout.yaxis = {
      ...axis, type: log ? 'log' : 'linear', range: yRange, title: { text: escapeHtml(data.yLabel), font: title, standoff: 4 },
      ...(log ? { tickmode: 'array', tickvals: ticks, ticktext: ticks.map(value => formatSignificant(value)) } : { nticks: 6 }),
    };
    addReferenceLines(layout, lines);
    layout.annotations = [...namesOf(data, frame).values()];
    return layout;
  },

  async render(data, options, container, layoutEngine) {
    return PlotFactory.render({ definition: this, pageData: data, options, container, layoutEngine });
  },

  /** A row a curve and place. */
  exportCSV({ x, curves, xLabel, yLabel }) {
    return {
      rows: curves.flatMap(({ name, y }) => Array.from(x, (place, i) => ({ name, [xLabel]: place, [yLabel]: y[i] }))),
      columns: ['name', xLabel, yLabel],
      metadata: { plotType: 'lineplot', exportDate: new Date().toISOString() },
    };
  },
};

PlotRegistry.register(linePlotDefinition);
export default linePlotDefinition;

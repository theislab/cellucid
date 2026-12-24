/**
 * Two comparisons against each other: each gene, or set, at its change in the
 * first (across) and in the second (up), colored by where it is significant
 * (`compare/compared-pair.js` `PAIR_KINDS`), with how many of each kind in
 * the legend above. Lines stand at no change, and on the diagonal where the
 * two axes are the same number. The strongest are named beside their points,
 * and those a person names. An axis says its comparison and the number, in
 * two lines where one has no room for both.
 *
 * Both axes are as wide as the significant points need, or as asked: a point
 * past one stands at its end, as a triangle that points outwards, and its
 * hover has its own numbers. So stands a gene one side does not express, whose
 * change of cells is a ratio over almost nothing: the axes would be as wide as
 * those, and every other gene a dot in the middle.
 */

import { fitToSize } from '../size-fit.js';
import { PlotRegistry } from '../../shared/plot-registry-utils.js';
import { BasePlot, hoverStyle } from '../plot-base.js';
import { PLOTLY_2D_SCATTER_TRACE_TYPE, createMinimalPlotly, getPlotlyConfig } from '../plotly-loader.js';
import { getPlotTheme, inThemeOf } from '../../shared/plot-theme.js';
import { escapeHtml } from '../../../utils/dom-utils.js';
import { POINT_LAYER, plottedWithPoints } from '../point-layer.js';
import { onPlot } from '../plot-calls.js';
import { keepView } from '../plot-view.js';
import { scatterExtent } from '../point-layout.js';
import { nameAnnotations, namesNote } from '../gene-names.js';
import { boxOfPlot, titleOver } from '../plot-names.js';
import { fitLegendAbove } from '../legend-room.js';
import { cutToRoom, textWidth } from '../text-measure.js';
import { PAIR_KINDS } from '../../compare/compared-pair.js';
import { formatCount } from '../../../../utils/format-units.js';
import { yieldToMacrotask } from '../../../../utils/yield-macrotask.js';
import { ContractError } from '../../../../utils/errors.js';

/**
 * @typedef {Object} ComparisonPairData
 * @property {import('../../compare/compared-pair.js').ComparedPair} pair
 * @property {{x: string, y: string}} axes - What number each axis is
 * @property {{x: string, y: string}} short - The number of each, as a hover names it
 * @property {{first: string, second: string}} names - What the two comparisons are called
 * @property {boolean} sameNumber - The two axes are one number: one length for both, and a diagonal
 * @property {number[]} named - The points to name, the first ones first
 * @property {string[]} absent - Names asked for that are no point
 * @property {number} limit - Where both axes end; 0: as the significant points need
 * @property {[number, number]} farthest - The size of change, across and up, from which on an axis left to itself does not follow its points
 */

/** The colors of the kinds: told apart by a color-blind reader, and the ones significant in neither gray. */
const KIND_COLORS = Object.freeze({ alike: '#009e73', opposite: '#d55e00', first: '#0072b2', second: '#cc79a7', neither: '#9ca3af' });
/** Beside the marks, in px: an axis's numbers and its title in two lines; and under them with a title of one line. */
const MARGIN = Object.freeze({ left: 64, right: 12, bottom: 58 });
const BOTTOM_ONE_LINE = 42;
/** The room above the marks, in px, without a legend: on the page the line of the names stands there. */
const MARGIN_TOP = Object.freeze({ page: 30, paper: 10 });
/** What the line of the names takes between the legend and the marks, in px. */
const NOTE_ROOM = 16;
/** What Plotly draws before a legend entry's text, in px. */
const ENTRY_MARK = 41;
/** The axes past their limit, for the marks that stand at it. */
const ROOM = 1.05;
const TITLE_SIZE = 12;
const NOTE_SIZE = 10;

/** Each kind with its count, as the legend says it: a comparison's name gives way where the whole has no room. */
function legendWords({ first, second }, counts, font, room) {
  const only = (name, count) => `Only ${cutToRoom(name, font, room - textWidth(`Only  (${count})`, font))} (${count})`;
  const [alike, opposite, inFirst, inSecond, neither] = counts.map(count => formatCount(count));
  return { alike: `Both, alike (${alike})`, opposite: `Both, opposite (${opposite})`, first: only(first, inFirst), second: only(second, inSecond), neither: `Neither (${neither})` };
}

/** @param {any} data @returns {ComparisonPairData} */
function requirePair(data) {
  if (data?.pair === undefined || !(data.pair.x instanceof Float64Array) || data.pair.x.length !== data.pair.names.length) {
    throw new ContractError('comparison-pair-data', 'A plot of two comparisons is of their points (compare/compared-pair.js comparedPair)');
  }
  return data;
}

/** Where an axis ends: as asked, else past every significant point short of `farthest`, else past every such point; 1 where nothing changes. */
function limitOf(values, kind, asked, farthest) {
  if (asked > 0) return asked;
  let [all, significant] = [0, 0];
  values.forEach((value, at) => {
    const size = Math.abs(value);
    if (size >= farthest) return;
    if (size > all) all = size;
    if (kind[at] !== PAIR_KINDS.indexOf('neither') && size > significant) significant = size;
  });
  return (significant || all || 1) * 1.05;
}

/**
 * @param {ComparisonPairData} data
 * @param {{pointSize: number}} options
 * @param {{width: number, height: number, onPaper: boolean, axisNames?: {x: string, y: string}}} viewport
 */
export function buildComparisonPairFigure(data, { pointSize }, viewport) {
  const { pair, axes, short, names: called, sameNumber, named, absent, limit, farthest } = requirePair(data);
  const theme = getPlotTheme();
  const config = { ...getPlotlyConfig(), scrollZoom: true };
  const own = [limitOf(pair.x, pair.kind, limit, farthest[0]), limitOf(pair.y, pair.kind, limit, farthest[1])];
  const [xLimit, yLimit] = sameNumber ? [Math.max(...own), Math.max(...own)] : own;
  const clamp = (value, end) => Math.max(-end, Math.min(end, value));
  const isPast = at => Math.abs(pair.x[at]) > xLimit || Math.abs(pair.y[at]) > yLimit;

  // The points significant in neither lie under the others: drawn first.
  const order = [...pair.kind.keys()].sort((a, b) => pair.kind[b] - pair.kind[a] || a - b);
  const hover = `<b>%{text}</b><br>${escapeHtml(called.first)}: %{customdata[0]:.2f} ${escapeHtml(short.x)}, adj. p %{customdata[1]:.2~e}<br>` +
    `${escapeHtml(called.second)}: %{customdata[2]:.2f} ${escapeHtml(short.y)}, adj. p %{customdata[3]:.2~e}<extra></extra>`;
  const layout = BasePlot.createLayout({ showLegend: true });
  const legendFont = { family: layout.legend.font?.family ?? theme.fontFamily, size: layout.legend.font?.size ?? theme.legendFontSize };
  const words = legendWords(called, pair.counts, legendFont, viewport.width - MARGIN.right - ENTRY_MARK);
  const pointsOf = places => ({
    text: places.map(at => escapeHtml(pair.names[at])),
    customdata: places.map(at => [pair.x[at], pair.adjustedX[at], pair.y[at], pair.adjustedY[at]]),
  });
  const colorscale = PAIR_KINDS.map((kind, at) => [at / (PAIR_KINDS.length - 1), KIND_COLORS[kind]]);
  const inside = order.filter(at => !isPast(at));
  const x = Float32Array.from(inside, at => pair.x[at]);
  const y = Float32Array.from(inside, at => pair.y[at]);
  // Every marker drawn as one image from the values themselves (`point-layer.js`), as the volcano's.
  const extent = scatterExtent({ x, y, color: null, logX: false, logY: false });
  const past = order.filter(isPast);
  /** @type {Object[]} */
  const traces = [
    {
      type: PLOTLY_2D_SCATTER_TRACE_TYPE, mode: 'markers', name: 'Points',
      x: extent.count === 0 ? [] : extent.x, y: extent.count === 0 ? [] : extent.y, ...pointsOf(inside),
      meta: { cellucid: 'comparison-pair' },
      _cellucidPointLayer: POINT_LAYER, _cellucidPoints: { x, y },
      marker: { color: Uint8Array.from(inside, at => pair.kind[at]), cmin: 0, cmax: PAIR_KINDS.length - 1, colorscale, showscale: false, size: pointSize, opacity: 0.85, line: { width: 0 } },
      hovertemplate: hover, hoverlabel: hoverStyle(), showlegend: false,
    },
    {
      type: PLOTLY_2D_SCATTER_TRACE_TYPE, mode: 'markers', name: 'Past an axis',
      x: past.map(at => clamp(pair.x[at], xLimit)), y: past.map(at => clamp(pair.y[at], yLimit)), ...pointsOf(past),
      marker: {
        color: past.map(at => KIND_COLORS[PAIR_KINDS[pair.kind[at]]]), size: pointSize + 2, opacity: 1,
        symbol: past.map(at => (Math.abs(pair.x[at]) > xLimit ? (pair.x[at] > 0 ? 'triangle-right' : 'triangle-left') : pair.y[at] > 0 ? 'triangle-up' : 'triangle-down')),
      },
      hovertemplate: hover, hoverlabel: hoverStyle(), showlegend: false,
    },
    // The legend's entries: a trace of no point each, as the points are one trace; none can be switched off.
    ...PAIR_KINDS.map(kind => ({
      type: PLOTLY_2D_SCATTER_TRACE_TYPE, mode: 'markers', name: escapeHtml(words[kind]),
      x: [null], y: [null], marker: { color: KIND_COLORS[kind], size: pointSize, opacity: 0.85 }, hoverinfo: 'skip',
    })),
  ];

  const isNoted = named.length > 0 || absent.length > 0;
  const noteRoom = isNoted && !viewport.onPaper ? NOTE_ROOM : 0;
  const titleFont = { family: theme.fontFamily, size: TITLE_SIZE, color: theme.text };
  const width = viewport.width - MARGIN.left - MARGIN.right;
  const { x: xNamed = '', y: yNamed = '' } = viewport.axisNames ?? {};
  const across = xNamed || `${called.first}, ${axes.x}`;
  const isOneLine = xNamed !== '' || textWidth(across, titleFont) <= width;
  const bottom = isOneLine ? BOTTOM_ONE_LINE : MARGIN.bottom;
  layout.margin = { l: MARGIN.left, r: MARGIN.right, t: viewport.onPaper ? MARGIN_TOP.paper : MARGIN_TOP.page, b: bottom };
  fitLegendAbove(layout, traces, { width: viewport.width, height: viewport.height - noteRoom }, 'auto');
  if (layout.showlegend !== false) layout.margin.t += noteRoom;
  const height = viewport.height - layout.margin.t - bottom;
  // From the plot's left edge, above the line of the names.
  layout.legend = { ...layout.legend, itemclick: false, itemdoubleclick: false, x: -MARGIN.left / width, xanchor: 'left', y: 1 + (noteRoom + 4) / height, yanchor: 'bottom' };
  const axis = (lines, room, end) => ({
    title: { text: lines.map(line => escapeHtml(cutToRoom(line, titleFont, Math.max(0, room)))).join('<br>'), font: titleFont, standoff: 6 },
    range: [-end * ROOM, end * ROOM], zeroline: true, zerolinecolor: theme.axisLine, zerolinewidth: 1,
    showgrid: true, gridcolor: theme.grid, tickfont: { size: 10, color: theme.textMuted }, automargin: false,
  });
  layout.xaxis = axis(isOneLine ? [across] : [called.first, axes.x], width, xLimit);
  layout.yaxis = axis(yNamed === '' ? [called.second, axes.y] : [yNamed], height, yLimit);
  if (sameNumber) {
    layout.shapes = [{ type: 'line', x0: -xLimit, y0: -yLimit, x1: xLimit, y1: yLimit, layer: 'below', line: { width: 1, dash: 'dash', color: theme.textMuted } }];
  }

  layout.annotations = nameAnnotations(
    {
      genes: pair.names, names: named, x: Float64Array.from(pair.x, value => clamp(value, xLimit)), y: Float64Array.from(pair.y, value => clamp(value, yLimit)),
      muted: at => PAIR_KINDS[pair.kind[at]] === 'neither', radius: pointSize / 2,
    },
    { xRange: [-xLimit * ROOM, xLimit * ROOM], yRange: [-yLimit * ROOM, yLimit * ROOM], width, height },
  );
  const note = namesNote({ named: layout.annotations.length, asked: named.length, absent }, { family: theme.fontFamily, size: NOTE_SIZE }, viewport.width - 16);
  if (note !== '') {
    layout.meta = { ...layout.meta, cellucidNote: note };
    if (!viewport.onPaper) {
      layout.annotations.push({
        x: 0, y: 1, xref: 'paper', yref: 'paper', xanchor: 'left', yanchor: 'bottom', xshift: 8 - MARGIN.left, yshift: 2,
        text: escapeHtml(note), showarrow: false, font: { family: theme.fontFamily, size: NOTE_SIZE, color: theme.textMuted },
      });
    }
  }
  return { traces, layout, config };
}

/** The figure for the element it is drawn in: at the size that has now, in its theme, the title written on it over it. */
function pairIn(element, data, options) {
  const { clientWidth: width, clientHeight: height } = element;
  if (!(width > 0) || !(height > 0)) throw Object.assign(new RangeError('A plot of two comparisons needs a container with a size'), { code: 'comparison-pair-container-size' });
  return inThemeOf(element, () => {
    const figure = buildComparisonPairFigure(data, options, boxOfPlot(element, options));
    titleOver(figure.layout, options, element);
    return figure;
  });
}

const comparisonPairDefinition = {
  id: 'comparison-pair',
  name: 'Comparison against comparison',
  description: 'The changes of genes or sets in one comparison against those in another',
  supportedTypes: ['compare'],
  // A point is a gene's test in two comparisons (`plot-picture.js` `marksOf`).
  marks: 'groups',
  supportedLayouts: ['single'],
  // What a person can write of its axes (`plot-name-options.js`).
  axes: { x: 'name', y: 'name' },
  writesAxisNames: () => true,
  defaultOptions: { pointSize: 6 },
  optionSchema: { pointSize: { type: 'range', label: 'Point size', min: 3, max: 12, step: 1 } },

  /** @param {ComparisonPairData} data @param {any} options @param {HTMLElement} container */
  render(data, options, container) {
    // Built and drawn as one call on the plot, at the size the container has then (`plot-calls.js`).
    const drawn = onPlot(container, async () => {
      const Plotly = await createMinimalPlotly();
      const figure = pairIn(container, data, options);
      await yieldToMacrotask();
      return plottedWithPoints(container, () => Plotly.newPlot(container, figure.traces, figure.layout, figure.config));
    });
    fitToSize(container, () => this.update(container, data, options));
    return drawn;
  },

  /** @param {any} figure @param {ComparisonPairData} data @param {any} options */
  update(figure, data, options) {
    fitToSize(figure, () => this.update(figure, data, options));
    return onPlot(figure, async () => {
      const Plotly = await createMinimalPlotly();
      const next = pairIn(figure, data, options);
      await yieldToMacrotask();
      keepView(figure, next);
      return plottedWithPoints(figure, () => Plotly.react(figure, next.traces, next.layout, next.config));
    });
  },

  /** The points as drawn, a row each: those both tested. @param {ComparisonPairData} data */
  exportCSV(data) {
    const { pair, axes, names } = requirePair(data);
    return {
      rows: pair.names.map((name, at) => ({
        name, first_change: pair.x[at], first_adjusted_p: pair.adjustedX[at], second_change: pair.y[at], second_adjusted_p: pair.adjustedY[at], significant: PAIR_KINDS[pair.kind[at]],
      })),
      columns: ['name', 'first_change', 'first_adjusted_p', 'second_change', 'second_adjusted_p', 'significant'],
      metadata: { plotType: 'comparison-pair', first: names.first, second: names.second, across: axes.x, up: axes.y, exportDate: new Date().toISOString() },
    };
  },
};

PlotRegistry.register(comparisonPairDefinition);

export default comparisonPairDefinition;

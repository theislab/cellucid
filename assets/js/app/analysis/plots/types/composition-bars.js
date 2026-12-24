/**
 * Stacked bars of cell-type composition: one bar per sample (or per
 * condition), one segment per cell type, as proportions or cell counts.
 *
 * With samples, the **Plot** option switches to the per-sample points:
 * `data.strips`, over a box a condition (`composition-strips.js`), or
 * `data.along`, over the number the shares are followed along
 * (`../sample-points.js`).
 *
 * Data (built by `ui/analysis-types/composition-ui.js`), `data.bars`:
 *   types        cell-type names, bottom segment first
 *   typeColors   each type's color (the field's palette)
 *   bars         [{label, group}] one per bar, those of a condition side by
 *                side; `group` is the condition ('' without one), named
 *                under its bars where they have a name of their own
 *   values       Float64Array `values[type * bars + bar]`
 *   proportions  whether `values` are proportions (else cell counts)
 *
 * @module plots/types/composition-bars
 */

import { LABEL_PAD, PlotFactory } from '../plot-factory.js';
import { PlotRegistry } from '../../shared/plot-registry-utils.js';
import { BasePlot, hoverStyle } from '../plot-base.js';
import { getPlotTheme } from '../../shared/plot-theme.js';
import { escapeHtml, unescapeHtml } from '../../../utils/dom-utils.js';
import { leastNameSize } from '../plot-paper.js';
import { heightOverNumber, layoutOverNumber, rowsOverNumber, samplesOverNumber } from '../sample-points.js';
import { cutToRoom, linesWithin, nameSlot, textHeight, textWidth, widestOf } from '../text-measure.js';
import compositionStrips from './composition-strips.js';

const showsStrips = (data, options) => options.view === 'strips' && data.strips !== null;
/** Whether the samples are drawn over the number followed. */
export const showsAlong = (data, options) => options.view === 'strips' && (data.along ?? null) !== null;

/** The names' sizes, in px: the largest, and the smallest on the page. */
const LARGEST_NAME = 10;
const SMALLEST_NAME = 8;
/** A panel's height, in px, where the plot fills the room it has. */
const PANEL_HEIGHT = 260;
/** The most of the plot's height the conditions' names take. */
const CONDITION_SHARE = 0.2;
/** Between the bars and their names, and between names, in px. */
const NAME_GAP = 6;
/** What sets the bars' names under the axis, clear of the lowest value beside it, in px. */
const BAR_NAME_GAP = 4;
/** What the value axis takes beside the names of its ticks, its title, in px. */
const VALUE_TITLE_ROOM = 34;

/** What a bar is called whole: its condition too, where that says more. */
const fullName = ({ group, label }) => (group === '' || group === label ? label : `${group} · ${label}`);

/** The bars of each condition: its name, its first bar and its last. */
function conditionRuns(bars) {
  const runs = [];
  bars.forEach(({ group }, bar) => {
    if (runs.at(-1)?.name === group) runs.at(-1).to = bar;
    else runs.push({ name: group, from: bar, to: bar });
  });
  return runs;
}

/** The conditions' names across their bars, on as many lines as it takes, or null where one is wider than its bars or higher than its share. */
function namesAcross(runs, band, room, smallest) {
  for (let size = LARGEST_NAME; size >= smallest; size--) {
    const font = { family: getPlotTheme().fontFamily, size };
    const lines = runs.map(({ name, from, to }) => linesWithin(name, font, (to + 1 - from) * band - NAME_GAP));
    const deep = Math.ceil(textHeight(Math.max(...lines.map(({ length }) => length)), size));
    if (deep <= room && lines.every((each, run) => widestOf(each, font) + NAME_GAP <= (runs[run].to + 1 - runs[run].from) * band)) return { font, lines, deep };
  }
  return null;
}

/** Whether the bars are named by something else than their condition, which then stands under them. */
const namesConditions = ({ bars }) => bars.bars.some(bar => fullName(bar) !== bar.label);

/**
 * Name the conditions under their bars' names, a line between two: across
 * where each fits the width of its bars, else all running down, cut to their
 * share of the plot's height, and as many as stand side by side. A bar says its
 * condition whole. What a person wrote of the axis stands under them.
 */
function nameConditions(layout, data, viewport) {
  const { width, height } = viewport;
  const theme = getPlotTheme();
  const { xaxis } = layout;
  // How the bars' names will stand is known here: the conditions' come under them.
  PlotFactory.fitCategoricalTickLabels(layout, [], { clientWidth: width, clientHeight: height });
  const lean = Math.abs(xaxis.tickangle) * Math.PI / 180;
  const names = Math.sin(lean) * widestOf(xaxis.ticktext.map(unescapeHtml), xaxis.tickfont) + Math.cos(lean) * nameSlot(xaxis.tickfont);
  const below = Math.ceil(names) + 2 * NAME_GAP;

  const most = data.proportions ? '100%' : Math.max(0, ...data.values).toLocaleString('en');
  const band = (width - layout.margin.l - layout.margin.r - VALUE_TITLE_ROOM - textWidth(most, layout.yaxis.tickfont)) / data.bars.length;
  const runs = conditionRuns(data.bars);
  const across = namesAcross(runs, band, height * CONDITION_SHARE, leastNameSize(viewport, SMALLEST_NAME));
  const font = { ...(across?.font ?? { family: theme.fontFamily, size: LARGEST_NAME }), color: theme.text };
  const shown = across?.lines.map(lines => lines.map(escapeHtml).join('<br>'))
    ?? PlotFactory.namesInRoom(runs.map(({ name }) => escapeHtml(name)), font, height * CONDITION_SHARE);
  const deep = across?.deep ?? Math.ceil(widestOf(shown.map(unescapeHtml), font));
  let free = -Infinity;
  layout.annotations = runs.flatMap(({ from, to }, run) => {
    const middle = (from + to) / 2;
    if (across === null && middle * band < free) return [];
    free = middle * band + nameSlot(font);
    return [{ xref: 'x', x: middle, xanchor: 'center', yref: 'paper', y: 0, yanchor: 'top', yshift: -below, textangle: across === null ? -90 : 0, showarrow: false, borderpad: 0, text: shown[run], font }];
  });
  // From the axis on, but not through names that lean over it.
  const start = xaxis.tickangle % 90 === 0 ? 0 : -below;
  layout.shapes = runs.slice(1).map(({ from }) => ({
    type: 'line', xref: 'x', x0: from - 0.5, x1: from - 0.5, yref: 'paper', ysizemode: 'pixel', yanchor: 0, y0: start, y1: -(below + deep), line: { color: theme.axisLine, width: 1 },
  }));
  // The room below is known; Plotly still finds what a leaning name needs at a side.
  xaxis.automargin = 'width';
  layout.margin.b = below + deep + NAME_GAP;
  if (!viewport.axisNames?.x) return;
  const titled = { family: theme.fontFamily, size: theme.titleFontSize, color: theme.text };
  const text = escapeHtml(cutToRoom(viewport.axisNames.x, titled, width - layout.margin.l - layout.margin.r - VALUE_TITLE_ROOM));
  layout.annotations.push({ xref: 'paper', x: 0.5, xanchor: 'center', yref: 'paper', y: 0, yanchor: 'top', yshift: -layout.margin.b, showarrow: false, borderpad: 0, text, font: titled });
  layout.margin.b += Math.ceil(textHeight(1, titled.size)) + NAME_GAP;
}

const compositionBarsDefinition = {
  id: 'composition-bars',
  name: 'Composition bars',
  description: 'Cell-type proportions per sample or condition, as stacked bars',
  supportedTypes: ['composition'],
  // What one mark stands for (`plot-picture.js` `marksOf`): a bar is a cell type's share, a point a sample's.
  marks: 'groups',
  supportedLayouts: ['single'],
  supportsLegend: true,

  // The legend's place (or none) is the shared Legend option every plot
  // with a legend has.
  // What a person can write of its axes (`plot-name-options.js`).
  axes: { x: 'name', y: 'limits' },
  writesAxisNames: (data, options) => showsAlong(data, options) || (!showsStrips(data, options) && namesConditions(data)),

  defaultOptions: { view: 'bars' },

  // Said to who asks for an option it has not (`requirePlotOptions`).
  moreOptionsIn: 'Bars that lie (horizontal) or have their numbers written on them are in Detailed, which counts the cells of a field.',
  optionSchema: {
    view: {
      type: 'select',
      label: 'Plot',
      options: [
        { value: 'bars', label: 'Stacked bars' },
        { value: 'strips', label: 'Per sample' }
      ]
    }
  },

  /** The room of a panel (`ui/components/plot-room.js`): what the panels over a number take, or a height the shares are read at. */
  panelRoom: (data, { width }, options) => ({ height: showsAlong(data, options) ? heightOverNumber(data.along, width) : PANEL_HEIGHT }),

  /** The least the panels over a number are drawn at (`plot-file.js`); the bars and the boxes fill any box. */
  leastSize: (data, asked, options) => (showsAlong(data, options) ? { width: asked.width, height: heightOverNumber(data.along, asked.width) } : asked),

  buildTraces(composition, options) {
    if (showsAlong(composition, options)) return samplesOverNumber(composition.along);
    if (showsStrips(composition, options)) return compositionStrips.buildTraces(composition.strips);
    const data = composition.bars;
    const barCount = data.bars.length;
    if (barCount === 0 || data.types.length === 0) return [];
    // A bar stands at its place, not at its name: two conditions may have samples of one name.
    const x = data.bars.map((_, bar) => String(bar));
    // The axis may draw a bar's name cut (`fitCategoricalTickLabels`): the bar says it in full.
    const customdata = data.bars.map(bar => escapeHtml(fullName(bar)));
    return data.types.map((type, typeIndex) => {
      const y = Array.from({ length: barCount }, (_, bar) => data.values[typeIndex * barCount + bar]);
      return {
        type: 'bar',
        name: escapeHtml(type),
        x,
        y,
        customdata,
        marker: { color: data.typeColors[typeIndex], line: { width: 0 } },
        hovertemplate: data.proportions
          ? `${escapeHtml(type)}<br>%{customdata}: %{y:.1%}<extra></extra>`
          : `${escapeHtml(type)}<br>%{customdata}: %{y:,} cells<extra></extra>`,
        hoverlabel: hoverStyle()
      };
    });
  },

  /**
   * The light figure Plotly's automatic margins are read from before the
   * bars are drawn (`PlotFactory.settleMargins`): the same bar axis and one
   * bar a sample of its total, so the same value axis.
   */
  marginFigure(traces) {
    if (traces.length === 0 || traces.some(trace => trace.type !== 'bar')) return null;
    const totals = new Array(traces[0].y.length).fill(0);
    for (const trace of traces) trace.y.forEach((value, bar) => { totals[bar] += value; });
    return { traces: [{ type: 'bar', x: traces[0].x, y: totals, showlegend: false, hoverinfo: 'skip' }], layout: {} };
  },

  buildLayout(composition, options, _layoutEngine, viewport) {
    if (showsAlong(composition, options)) return layoutOverNumber(composition.along, viewport);
    if (showsStrips(composition, options)) return compositionStrips.buildLayout(composition.strips);
    const data = composition.bars;
    const theme = getPlotTheme();
    const layout = BasePlot.createLayout({ showLegend: true });
    layout.barmode = 'stack';
    layout.bargap = 0.15;
    const many = data.bars.length > 12;
    // Categories: Plotly makes an axis whose places are all numbers a linear one.
    layout.xaxis = {
      type: 'category',
      automargin: true,
      tickmode: 'array',
      tickvals: data.bars.map((_, bar) => String(bar)),
      ticktext: data.bars.map(bar => escapeHtml(bar.label)),
      tickangle: data.bars.length > 8 ? -90 : 0,
      ticks: 'outside',
      ticklen: BAR_NAME_GAP,
      tickcolor: 'rgba(0, 0, 0, 0)',
      tickfont: { family: theme.fontFamily, size: many ? leastNameSize(viewport, SMALLEST_NAME) : LARGEST_NAME, color: theme.text }
    };
    layout.yaxis = {
      title: { text: escapeHtml(viewport?.axisNames?.y || `${data.proportions ? 'Proportion of cells' : 'Cells'}${data.among}`), font: { size: 11, color: theme.text } },
      tickformat: data.proportions ? '.0%' : ',d',
      range: data.proportions ? [0, 1] : undefined,
      automargin: true,
      gridcolor: theme.grid,
      tickfont: { family: theme.fontFamily, size: 10, color: theme.text }
    };
    // Above the bars, in rows: beside them it would take the sidebar's
    // whole width.
    layout.legend = {
      orientation: 'h',
      x: 0,
      xanchor: 'left',
      y: 1.02,
      yanchor: 'bottom',
      traceorder: 'normal',
      font: { family: theme.fontFamily, size: 10, color: theme.legend.text },
      bgcolor: theme.legend.bg
    };
    layout.margin = { l: LABEL_PAD, r: LABEL_PAD, t: LABEL_PAD, b: LABEL_PAD };
    if (viewport?.width > 0 && namesConditions(composition)) nameConditions(layout, data, viewport);
    return layout;
  },

  async render(data, options, container, layoutEngine) {
    return PlotFactory.render({ definition: this, pageData: data, options, container, layoutEngine });
  },

  exportCSV(composition, options) {
    if (showsAlong(composition, options)) {
      const { value } = composition.along;
      return { ...rowsOverNumber(composition.along, { panel: 'cell_type', value: value.share ? 'proportion' : 'log2_ratio' }), metadata: { plotType: 'composition-along', exportDate: new Date().toISOString() } };
    }
    if (showsStrips(composition, options)) return compositionStrips.exportCSV(composition.strips);
    const data = composition.bars;
    const columns = ['bar', 'condition', 'cell_type', data.proportions ? 'proportion' : 'cells'];
    const rows = [];
    data.bars.forEach((bar, barIndex) => {
      data.types.forEach((type, typeIndex) => {
        rows.push({
          bar: bar.label,
          condition: bar.group,
          cell_type: type,
          [columns[3]]: data.values[typeIndex * data.bars.length + barIndex]
        });
      });
    });
    return { rows, columns, metadata: { plotType: 'composition-bars', exportDate: new Date().toISOString() } };
  }
};

PlotRegistry.register(compositionBarsDefinition);
export default compositionBarsDefinition;

/**
 * The running enrichment score of one gene set down one ranking (Subramanian
 * et al. 2005, the figure `fgsea::plotEnrichment` draws): the score as it
 * walks the genes from the highest to the lowest, where the set's genes stand,
 * those of the leading edge in the score's color, and what the genes are
 * ranked by.
 *
 * Data: `{name, column, up, down, valueLabel, nes, adjusted, pending, es, edge, at, sum,
 * places, genes, values}` (`analysis/enrichment/enrichment-table.js` `curveOf`
 * with the set's numbers): `edge`, how many genes the leading edge has;
 * `places`, where the set's genes stand; `values`, one a gene ranked;
 * `credit`, whose set it is, at the figure's foot (optional).
 *
 * @module plots/types/running-score
 */

import { PlotFactory } from '../plot-factory.js';
import { PlotRegistry } from '../../shared/plot-registry-utils.js';
import { BasePlot, hoverStyle } from '../plot-base.js';
import { PLOTLY_2D_SCATTER_TRACE_TYPE } from '../plotly-loader.js';
import { getPlotTheme, SIDE_PLOT_COLORS } from '../../shared/plot-theme.js';
import { escapeHtml } from '../../../utils/dom-utils.js';
import { CREDIT_ROOM, creditAnnotation, cutToRoom, textHeight, widestOf } from '../text-measure.js';
import { formatCount, formatCountOf, formatPValue, formatSignificant } from '../../../../utils/format-units.js';

/** The parts of the height, from the bottom: the values ranked by, the genes, the score. */
const VALUES = Object.freeze([0, 0.24]);
const GENES = Object.freeze([0.29, 0.37]);
const SCORE = Object.freeze([0.4, 1]);
/** The most points the ranked values are drawn with: past them a screen shows no other line. */
const VALUE_POINTS = 2000;

/** Which of the set's genes, by their order in the ranking, are in the leading edge: the first ones of a high score, the last of a low one. */
const isInEdge = ({ es, edge, places }) => index => (es > 0 ? index < edge : index >= places.length - edge);

const runningScoreDefinition = {
  id: 'running-score',
  name: 'Running score',
  description: 'The running enrichment score of a gene set down a ranking',
  supportedTypes: ['gene_set_result'],
  // A mark is a gene.
  marks: 'groups',
  supportedLayouts: ['single'],
  supportsLegend: false,
  fitTickLabels: () => false,
  // What a person can write of its axes (`plot-name-options.js`).
  axes: { x: 'name', y: 'name' },

  defaultOptions: {},
  optionSchema: {},

  buildTraces(data) {
    const theme = getPlotTheme();
    const color = SIDE_PLOT_COLORS[data.es < 0 ? 'down' : 'up'];
    const inEdge = isInEdge(data);
    const base = { type: PLOTLY_2D_SCATTER_TRACE_TYPE, showlegend: false, hoverlabel: hoverStyle() };
    const lines = wanted => {
      const kept = Array.from(data.places).filter((_, index) => inEdge(index) === wanted);
      return { x: kept.flatMap(place => [place + 1, place + 1, null]), y: kept.flatMap(() => [0, 1, null]) };
    };
    const genes = data.values.length;
    const step = Math.max(1, Math.floor(genes / VALUE_POINTS));
    const read = Array.from({ length: Math.ceil(genes / step) }, (_, at) => at * step);
    if (read.at(-1) !== genes - 1) read.push(genes - 1);
    return [
      {
        ...base, mode: 'lines', x: read.map(place => place + 1), y: read.map(place => data.values[place]), yaxis: 'y3',
        fill: 'tozeroy', fillcolor: theme.axisLine, line: { width: 1, color: theme.textMuted }, hoverinfo: 'skip',
      },
      ...[false, true].map(wanted => ({ ...base, mode: 'lines', ...lines(wanted), yaxis: 'y2', line: { width: 1, color: wanted ? color : theme.textMuted }, hoverinfo: 'skip' })),
      { ...base, mode: 'lines', x: Array.from(data.at), y: Array.from(data.sum), line: { width: 2, color }, hoverinfo: 'skip' },
      // What the pointer finds: the set's genes, on the score's line.
      {
        ...base, mode: 'markers', x: Array.from(data.places, place => place + 1), y: Array.from(data.places, (_, index) => data.sum[2 * index + 2]),
        marker: { size: 5, opacity: data.places.length > 150 ? 0 : 1, color: Array.from(data.places, (_, index) => (inEdge(index) ? color : theme.textMuted)) },
        text: data.genes.map((gene, index) => `<b>${escapeHtml(gene)}</b><br>rank ${formatCount(data.places[index] + 1)} · ${escapeHtml(data.valueLabel)} ${formatSignificant(data.values[data.places[index]])}${inEdge(index) ? '<br>in the leading edge' : ''}`),
        hovertemplate: '%{text}<extra></extra>',
      },
    ];
  },

  buildLayout(data, _options, _layoutEngine, viewport) {
    const theme = getPlotTheme();
    const layout = BasePlot.createLayout({ showLegend: false });
    const tick = { family: theme.fontFamily, size: 9, color: theme.textMuted };
    const title = { family: theme.fontFamily, size: 10, color: theme.text };
    const margin = { l: 48, r: 14, t: 42, b: 34 + (data.credit ? CREDIT_ROOM : 0) };
    const room = viewport.width - margin.l - margin.r;
    const strong = { family: theme.fontFamily, size: 12, color: theme.textStrong };
    const genes = data.values.length;
    layout.margin = margin;
    layout.xaxis = {
      type: 'linear', range: [0, genes + 1], showgrid: false, zeroline: false, tickfont: tick, nticks: 5, anchor: 'y3', automargin: false, fixedrange: true,
      title: { text: `Rank of ${formatCountOf(genes, 'gene')}`, font: title, standoff: 4 },
    };
    const axis = { zeroline: true, zerolinecolor: theme.axisLine, gridcolor: theme.grid, tickfont: tick, automargin: false, fixedrange: true };
    layout.yaxis = { ...axis, domain: SCORE, nticks: 5, title: { text: 'Running score', font: title, standoff: 4 } };
    layout.yaxis2 = { domain: GENES, range: [0, 1], visible: false, fixedrange: true };
    layout.yaxis3 = { ...axis, domain: VALUES, nticks: 3, title: { text: escapeHtml(data.valueLabel), font: title, standoff: 4 } };
    const said = `NES ${formatSignificant(data.nes)} · adjusted p ${formatPValue(data.adjusted)}${data.pending ? ' (refining)' : ''} · leading edge ${formatCountOf(data.edge, 'gene')}`;
    // Written from its anchor (`align`): an exported figure is read in the fonts its reader has, narrower or wider than these.
    const at = { xref: 'paper', yref: 'paper', showarrow: false };
    const line = textHeight(1, strong.size);
    layout.annotations = [
      { ...at, x: 0, y: 1, xanchor: 'left', align: 'left', yanchor: 'bottom', yshift: 8 + line, text: escapeHtml(cutToRoom(`${data.name}, ${data.column}`, strong, room)), font: strong },
      { ...at, x: 0, y: 1, xanchor: 'left', align: 'left', yanchor: 'bottom', yshift: 4, text: escapeHtml(cutToRoom(said, title, room)), font: title },
      ...(data.credit ? [creditAnnotation(data.credit, theme, { width: viewport.width, margin })] : []),
    ];
    // Which end of the ranking is which, where both have room under the ranked values' line.
    if (widestOf([data.up, data.down], tick) * 2 + 20 < room) {
      layout.annotations.push(
        { ...at, x: 0, y: VALUES[0], xanchor: 'left', align: 'left', yanchor: 'bottom', text: escapeHtml(data.up), font: { ...tick, color: theme.text } },
        { ...at, x: 1, y: VALUES[1], xanchor: 'right', align: 'right', yanchor: 'top', text: escapeHtml(data.down), font: { ...tick, color: theme.text } },
      );
    }
    // The score's farthest point from 0, which is the enrichment score.
    const peak = data.at[data.sum.indexOf(data.es)];
    layout.shapes = peak === undefined ? [] : [
      { type: 'line', xref: 'x', yref: 'y', x0: peak, x1: peak, y0: 0, y1: data.es, line: { width: 1, dash: 'dot', color: theme.textMuted } },
    ];
    return layout;
  },

  async render(data, options, container, layoutEngine) {
    return PlotFactory.render({ definition: this, pageData: data, options, container, layoutEngine });
  },

  /** The set's genes where they stand, with the score after each. */
  exportCSV(data) {
    const inEdge = isInEdge(data);
    return {
      rows: data.genes.map((gene, index) => ({
        gene, rank: data.places[index] + 1, value: data.values[data.places[index]], running_score: data.sum[2 * index + 2], leading_edge: inEdge(index),
      })),
      columns: ['gene', 'rank', 'value', 'running_score', 'leading_edge'],
      metadata: { plotType: 'running-score', exportDate: new Date().toISOString() },
    };
  },
};

PlotRegistry.register(runningScoreDefinition);
export default runningScoreDefinition;

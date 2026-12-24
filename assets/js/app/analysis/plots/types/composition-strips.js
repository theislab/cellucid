/**
 * Per-type proportions of every sample, as points over a box per
 * condition: what a composition test compares, one point per replicate.
 * Drawn by the composition plot (`composition-bars.js`) when its Plot
 * option is Per sample, and by the plot of clones (`clones-plot.js`), whose
 * samples have another number in each group.
 *
 * Data (built by `ui/analysis-types/composition-ui.js`, `clones-ui.js`):
 *   types            cell-type names, in plot order
 *   conditions       condition names
 *   conditionColors  each condition's color
 *   points           {type: Int32Array, condition: Int32Array, value: Float64Array, cells: Uint32Array, label: string[]}
 *   significance     per type, '' or a mark (*, **, ***) from its adjusted p
 *   against          null, or with a reference {reference: its condition,
 *                    marks: per condition and type, '' or a mark, over that
 *                    condition's box}
 *   value            what the points are, where they are no proportions of a composition ({@link PROPORTION})
 *
 * @module plots/types/composition-strips
 */

import { BasePlot } from '../plot-base.js';
import { samplesOverBox } from '../sample-points.js';
import { getPlotTheme } from '../../shared/plot-theme.js';
import { escapeHtml } from '../../../utils/dom-utils.js';

/**
 * @typedef {Object} StripValue - What the points are
 * @property {string} [title] - The axis's; without it, the proportion of the cells the types are among
 * @property {string} format - Plotly's, where a point is pointed at
 * @property {string} ticks - Plotly's, of the axis
 * @property {boolean} log - Whether the axis is one of ratios: no point is 0
 * @property {((point: number) => string)} [said] - A point's value in words, where its number would mislead
 */

/** @type {StripValue} */
const PROPORTION = Object.freeze({ format: '.1%', ticks: '.0%', log: false });

/** The share of a type's room left between it and the next, and of a box's: the marks over the boxes keep to the same. */
const BOX_GAP = 0.3;

/**
 * The marks of each condition's comparison with the reference, as text over
 * its box: traces of the box's own group, so that a condition taken out in
 * the legend takes its marks along and the rest stay over their boxes.
 */
function againstTraces({ against, conditions, conditionColors, points, types }) {
  if (against === null) return [];
  const { fontFamily } = getPlotTheme();
  const highest = conditions.map(() => new Float64Array(types.length).fill(NaN));
  points.value.forEach((value, at) => {
    const of = highest[points.condition[at]];
    if (!(value <= of[points.type[at]])) of[points.type[at]] = value;
  });
  return conditions.map((_, condition) => ({
    type: 'scatter',
    mode: 'text',
    x: types.map(type => escapeHtml(type)),
    y: Array.from(highest[condition], (value, type) => (against.marks[condition][type] === '' ? null : value)),
    text: against.marks[condition],
    textposition: 'top center',
    textfont: { family: fontFamily, size: 11, color: conditionColors[condition] },
    offsetgroup: `condition-${condition}`,
    legendgroup: `condition-${condition}`,
    showlegend: false,
    hoverinfo: 'skip',
    cliponaxis: false
  }));
}

const compositionStrips = {
  buildTraces(data) {
    const { points, value: { format, said } = PROPORTION } = data;
    if (points.value.length === 0) return [];
    const boxes = data.conditions.map((condition, conditionIndex) => {
      const own = [];
      points.condition.forEach((of, i) => {
        if (of === conditionIndex) own.push({ sample: points.label[i], group: condition, value: points.value[i], cells: points.cells[i], place: data.types[points.type[i]], ...(said === undefined ? {} : { said: said(i) }) });
      });
      return samplesOverBox({
        points: own, name: data.against?.reference === conditionIndex ? `${condition} (reference)` : condition, key: `condition-${conditionIndex}`,
        color: data.conditionColors[conditionIndex], format,
      });
    });
    return [...boxes, ...againstTraces(data)];
  },

  buildLayout(data) {
    const theme = getPlotTheme();
    const { value = PROPORTION } = data;
    // One condition needs no name.
    const layout = BasePlot.createLayout({ showLegend: data.conditions.length > 1 || data.value === undefined });
    layout.boxmode = 'group';
    layout.boxgap = BOX_GAP;
    layout.scattermode = 'group';
    layout.scattergap = BOX_GAP;
    // The cell types by their names, numbers or not (Plotly makes an axis whose names are all numbers a linear one),
    // in their own order: Plotly's would be the order the points first name them.
    layout.xaxis = {
      type: 'category',
      categoryorder: 'array',
      categoryarray: data.types.map(type => escapeHtml(type)),
      automargin: true,
      tickangle: data.types.length > 6 ? -60 : 0,
      tickfont: { family: theme.fontFamily, size: 10, color: theme.text }
    };
    layout.yaxis = {
      title: {
        text: escapeHtml(value.title ?? `Proportion of cells${data.among} per sample`),
        font: { size: 11, color: theme.text }
      },
      tickformat: value.ticks,
      ...(value.log ? { type: 'log', dtick: 1 } : { rangemode: 'tozero' }),
      automargin: true,
      gridcolor: theme.grid,
      tickfont: { family: theme.fontFamily, size: 10, color: theme.text }
    };
    // Significance marks above each type.
    layout.annotations = data.types.flatMap((type, index) => (data.significance[index]
      ? [{
        x: escapeHtml(type), xref: 'x', y: 1, yref: 'paper', yanchor: 'bottom', showarrow: false,
        text: data.significance[index],
        font: { family: theme.fontFamily, size: 11, color: theme.textStrong }
      }]
      : []));
    layout.legend = {
      orientation: 'h', x: 0, xanchor: 'left', y: 1.08, yanchor: 'bottom',
      font: { family: theme.fontFamily, size: 10, color: theme.legend.text }, bgcolor: theme.legend.bg
    };
    layout.margin = { l: 10, r: 10, t: 20, b: 10 };
    return layout;
  },

  exportCSV(data) {
    const columns = ['cell_type', 'condition', 'sample', 'proportion', 'cells'];
    const rows = [];
    for (let i = 0; i < data.points.value.length; i++) {
      rows.push({
        cell_type: data.types[data.points.type[i]],
        condition: data.conditions[data.points.condition[i]],
        sample: data.points.label[i],
        proportion: data.points.value[i],
        cells: data.points.cells[i]
      });
    }
    return { rows, columns, metadata: { plotType: 'composition-strips', exportDate: new Date().toISOString() } };
  }
};

export default compositionStrips;

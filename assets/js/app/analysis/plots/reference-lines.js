/**
 * Reference lines on a cartesian plot (a threshold, a cut-off): a dashed
 * line across the plot at a value of one axis, whose hover says its label
 * and value. Used by the histogram and the scatter plot.
 *
 * The line is a layout shape, which Plotly places in data coordinates on a
 * linear or log axis. Plotly does not hover shapes, so each line also gets a trace
 * of invisible points along it, on a hidden 0–1 axis across the other
 * direction (`xaxis2`/`yaxis2` over the plot): the plot's extent along that
 * direction is not known before Plotly lays it out (a histogram's bar
 * heights), and the points span it whatever it is, close enough that a hover
 * anywhere along the line finds one.
 *
 * @module plots/reference-lines
 */

import { PLOTLY_2D_SCATTER_TRACE_TYPE } from './plotly-loader.js';
import { getPlotTheme } from '../shared/plot-theme.js';
import { escapeHtml } from '../../utils/dom-utils.js';
import { hoverStyle } from './plot-base.js';
import { ContractError } from '../../../utils/errors.js';

/** Points along a line: a few px apart on a plot of any height, within Plotly's hover distance (20 px). */
const HOVER_POINTS = 101;

/**
 * @typedef {{axis: 'x'|'y', value: number, label: string}} ReferenceLine
 */

/**
 * Lines checked: each across the plot at `value` of its axis, named by `label`.
 * @param {unknown} lines
 * @param {string} owner - The plot type, for a refusal
 * @returns {ReferenceLine[]}
 */
export function requireReferenceLines(lines, owner) {
  if (lines === undefined) return [];
  if (!Array.isArray(lines)) throw new ContractError('reference-lines-list', `${owner} referenceLines must be an array`);
  for (const line of lines) {
    if ((line?.axis !== 'x' && line?.axis !== 'y') || !Number.isFinite(line.value) ||
      typeof line.label !== 'string' || line.label.length === 0) {
      throw new ContractError('reference-line', `A ${owner} reference line is {axis: 'x' or 'y', value: a finite number, label: text}`);
    }
  }
  return lines;
}

/**
 * The hover traces of `lines`: one a line, its points along it.
 * @param {ReferenceLine[]} lines
 * @returns {Object[]}
 */
export function referenceLineTraces(lines) {
  const along = Array.from({ length: HOVER_POINTS }, (_, i) => i / (HOVER_POINTS - 1));
  return lines.map(line => {
    const at = along.map(() => line.value);
    const vertical = line.axis === 'x';
    return {
      type: PLOTLY_2D_SCATTER_TRACE_TYPE,
      mode: 'markers',
      x: vertical ? at : along,
      y: vertical ? along : at,
      ...(vertical ? { yaxis: 'y2' } : { xaxis: 'x2' }),
      showlegend: false,
      marker: { size: 8, opacity: 0 },
      hovertemplate: `${escapeHtml(line.label)}: %{${line.axis}}<extra></extra>`,
      hoverlabel: hoverStyle()
    };
  });
}

/**
 * Add the shapes of `lines` to `layout`, and the hidden axes their hover
 * traces sit on.
 * @param {Object} layout - Mutated
 * @param {ReferenceLine[]} lines
 */
export function addReferenceLines(layout, lines) {
  if (lines.length === 0) return;
  layout.shapes = [...(layout.shapes ?? []), ...lines.map(line => (line.axis === 'x'
    ? { type: 'line', xref: 'x', yref: 'paper', x0: line.value, x1: line.value, y0: 0, y1: 1 }
    : { type: 'line', xref: 'paper', yref: 'y', x0: 0, x1: 1, y0: line.value, y1: line.value }
  )).map(shape => ({ ...shape, line: { width: 1, dash: 'dash', color: getPlotTheme().textMuted } }))];
  const hidden = { range: [0, 1], visible: false, fixedrange: true };
  if (lines.some(line => line.axis === 'x')) layout.yaxis2 = { overlaying: 'y', ...hidden };
  if (lines.some(line => line.axis === 'y')) layout.xaxis2 = { overlaying: 'x', ...hidden };
}

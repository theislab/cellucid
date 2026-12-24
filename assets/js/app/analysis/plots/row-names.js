/**
 * The names of a plot's rows written above their marks, for a plot too
 * narrow to name them beside: a trace of text at the plot's left edge, in the
 * layout's color. A name longer than its room is cut, and whole in the mark's
 * hover.
 *
 * @module plots/row-names
 */

import { PLOTLY_2D_SCATTER_TRACE_TYPE } from './plotly-loader.js';
import { namesWithin } from './text-measure.js';
import { escapeHtml } from '../../utils/dom-utils.js';

/** A row's height with its name above its marks, in px. */
export const ROW_UNDER_NAME = 27;
/** Where the marks of a row under its name stand, in rows below its middle. */
export const MARKS_UNDER_NAME = 0.2;

/**
 * @param {string[]} names - By row
 * @param {{font: {family: string, size: number}, x: number, room: number}} where - `x` of the plot's left edge; `room` for a name, in px
 * @returns {Object} A Plotly trace
 */
export function rowNamesTrace(names, { font, x, room }) {
  return {
    type: PLOTLY_2D_SCATTER_TRACE_TYPE, mode: 'text',
    x: names.map(() => x), y: names.map((_, row) => row - 0.24),
    text: namesWithin(names, font, room).map(escapeHtml),
    textposition: 'middle right', textfont: font, cliponaxis: false, hoverinfo: 'skip', showlegend: false,
  };
}

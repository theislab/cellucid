/**
 * Whether a plot is drawn for paper, its PNG, SVG or PDF file (`plot-file.js`), or
 * for the page, where a person points at it and its toolbar stands over its
 * top: a plot type lays out on paper without the page's own room and notes,
 * and writes no name smaller than a journal takes.
 *
 * @module plots/plot-paper
 */

/** The class of the element a plot's file is drawn in. */
export const PAPER_PLOT_CLASS = 'analysis-paper-plot';

/** @param {HTMLElement} container - The element a plot is drawn in */
export const isOnPaper = container => container?.classList?.contains(PAPER_PLOT_CLASS) === true;

/** The smallest text on paper, in px: 5.25 pt there (`PLOT_FILE_PX_PER_INCH`, `shared/plot-file-size.js`), where journals take 5 at least. */
const LEAST_PAPER_TEXT = 9;

/**
 * The smallest size a plot makes its names to fit them, in px.
 *
 * @param {{onPaper?: boolean}|undefined} viewport - The box the plot is drawn in
 * @param {number} onPage - The smallest on the page, where a larger window or the pointer says a name too
 * @returns {number}
 */
export const leastNameSize = (viewport, onPage) => (viewport?.onPaper === true ? Math.max(LEAST_PAPER_TEXT, onPage) : onPage);

/**
 * @fileoverview How large a view's SVG or PDF is at most, known before it is
 * made: what grows with a dataset is a circle a cell and a line an edge, each
 * of a few dozen bytes, and the rest of a figure is small beside them.
 *
 * @module app/exports/figure/vector-size
 */

/**
 * The most bytes a mark of the figure writers takes in each file: an SVG's as
 * its longest text (`renderers/svg-point-markup.js`, `svg-edge-markup.js`), a
 * PDF's as packed. A fading edge is one of a 3-D view, whose ends differ in
 * opacity.
 */
const MARK_BYTES = Object.freeze({
  svg: Object.freeze({ cells: 90, highlighted: 220, edges: 90, fadingEdges: 420 }),
  pdf: Object.freeze({ cells: 62, highlighted: 120, edges: 35, fadingEdges: 80 }),
});
/** Axes, legend, title and the letters of a PDF. */
const REST_BYTES = 100_000;

/**
 * @param {string} file - 'svg' or 'pdf'
 * @param {{strategy: string, keep: number}} points - how the file draws them; `keep`: how many optimized-vector does
 * @param {Array<{cells: number, highlighted: number, edges: number, fadingEdges: number}>} views - what each view shows
 * @returns {number|null} `null` for hybrid: its cells are one picture, whose size its content makes
 */
export function vectorFileBytes(file, { strategy, keep }, views) {
  if (strategy === 'hybrid') return null;
  const bytes = MARK_BYTES[file];
  const most = strategy === 'optimized-vector' ? keep : Infinity;
  return views.reduce((sum, view) => {
    const cells = Math.min(view.cells, most);
    return sum + cells * bytes.cells + Math.min(view.highlighted, cells) * bytes.highlighted + view.edges * bytes.edges + view.fadingEdges * bytes.fadingEdges;
  }, REST_BYTES);
}

/**
 * @fileoverview The cells a figure draws: every cell its view shows, in the
 * order and the layers the pane draws them, and their highlights among them
 * (`markSequence`).
 *
 * A figure has no level of detail. The screen draws fewer cells, larger, to
 * keep a moving picture fluent (`rendering/high-perf/lod-levels.js`); a
 * figure stands still, so it draws them all at their own size, and a figure
 * of a view is the same one whatever Level of detail is.
 *
 * @module ui/modules/figure-export/utils/drawn-cells
 */

import { CELL_LAYER_RANKS, UNREAD_ALPHA_BYTE, cellLayerRank, colorLayersOf } from '../../../../../rendering/alpha-visibility.js';
import { unreadCellColor, zeroCellColor } from '../../../../../rendering/read-cell-layer.js';
import { allocateLargeArray } from '../../../../../utils/large-arrays.js';

/**
 * The flat gray (0–255) a figure that emphasizes its highlighted cells draws
 * every other cell in, in each format (`packBuffers`, `svg-point-markup.js`)
 * and in its legend (`highlight-legend.js` `emphasizedLegendModel`).
 */
export const SELECTION_MUTED_RGB = 160;

/**
 * Assert one view's full-detail draw order: null (the view draws in source
 * order) or a Uint32Array holding every source index once, in the order the
 * renderer stores and draws the view's points (`getViewDrawOrder`).
 *
 * @param {unknown} drawOrder
 * @param {{ pointCount: number, label?: string }} options
 * @returns {Uint32Array|null}
 */
export function assertDrawOrder(drawOrder, { pointCount, label = 'Figure export draw order' }) {
  if (drawOrder === null) return null;
  if (!(drawOrder instanceof Uint32Array) || drawOrder.length !== pointCount) {
    throw new TypeError(`${label} must be null or a Uint32Array of ${pointCount} source indices.`);
  }
  return drawOrder;
}

/**
 * The source indices a figure draws, in the order the pane draws them: the
 * pane's draw order, or null for every point in source order. Order matters
 * wherever points overlap, so every point pass iterates this, and what draws
 * the cells as shapes iterates `markSequence`, which is made of it.
 *
 * With `colors` layering the cells (`cellLayerRank`, `alpha-visibility.js`),
 * the layers come bottom first, each in that order, as the pane draws them a
 * layer at a time: the cells not read, the gray beneath, the colored cells,
 * and over them each raised group.
 *
 * @param {Uint32Array|null} drawOrder
 * @param {Uint8Array|null} [colors]
 * @returns {Uint32Array|null}
 */
export function drawnSequence(drawOrder, colors = null) {
  if (colors === null || !colorLayersOf(colors).layered) return drawOrder;
  const count = drawOrder === null ? colors.length >>> 2 : drawOrder.length;
  const next = new Uint32Array(CELL_LAYER_RANKS + 1);
  for (let cell = 0; cell < count; cell++) next[cellLayerRank(colors[cell * 4 + 3]) + 1]++;
  for (let rank = 1; rank <= CELL_LAYER_RANKS; rank++) next[rank] += next[rank - 1];
  const layered = allocateLargeArray(Uint32Array, count);
  for (let k = 0; k < count; k++) {
    const cell = drawOrder === null ? k : drawOrder[k];
    layered[next[cellLayerRank(colors[cell * 4 + 3])]++] = cell;
  }
  return layered;
}

/** The depths a pane's depth buffer tells apart (24 bits), and one of the two digits they are sorted by. */
const DEPTH_STEPS = 0xffffff;
const DEPTH_DIGIT_BITS = 12;
const DEPTH_DIGIT_MASK = (1 << DEPTH_DIGIT_BITS) - 1;

/**
 * The points of `depths` from the farthest to the nearest: a stable radix
 * sort, O(n) at every count, so points of one depth keep their order. It
 * tells apart the depths a pane's depth buffer does: perspective puts a whole
 * embedding within a hundredth of the depth range, where a coarser order
 * would be none.
 *
 * @param {Float32Array} depths - NDC depths, -1 (near) to 1 (far)
 * @returns {Uint32Array} indices into `depths`
 */
function backToFront(depths) {
  const count = depths.length;
  const keys = new Uint32Array(count);
  const low = new Uint32Array(DEPTH_DIGIT_MASK + 2);
  const high = new Uint32Array(DEPTH_DIGIT_MASK + 2);
  for (let k = 0; k < count; k++) {
    const key = Math.round(Math.min(1, Math.max(0, (1 - depths[k]) * 0.5)) * DEPTH_STEPS);
    keys[k] = key;
    low[(key & DEPTH_DIGIT_MASK) + 1]++;
    high[(key >>> DEPTH_DIGIT_BITS) + 1]++;
  }
  for (let digit = 1; digit <= DEPTH_DIGIT_MASK; digit++) {
    low[digit] += low[digit - 1];
    high[digit] += high[digit - 1];
  }
  const byLow = new Uint32Array(count);
  for (let k = 0; k < count; k++) byLow[low[keys[k] & DEPTH_DIGIT_MASK]++] = k;
  const order = new Uint32Array(count);
  for (let j = 0; j < count; j++) {
    const k = byLow[j];
    order[high[keys[k] >>> DEPTH_DIGIT_BITS]++] = k;
  }
  return order;
}

/**
 * The marks of a figure that draws its cells as shapes, in the order they are
 * painted: a cell's dot, and a highlighted cell's highlight. The vector SVGs
 * and the preview's sketch paint in this order, so that what covers what is
 * what covers it on the screen and in a PNG.
 *
 * Without depth (`depthOf` null: a 1-D or 2-D view), the layers stand over
 * each other as `rendering/pane-layers.js` says: every dot in
 * `drawnSequence`, then every highlight in the pane's draw order.
 *
 * With depth, the dots of the cells not read come first, as the pane draws
 * them without depth writes, and all other marks follow from the farthest to
 * the nearest, a highlight at its own depth, where the pane tests it. Of one
 * depth the later layer is over the earlier.
 *
 * @param {object} cells
 * @param {number} cells.count
 * @param {Uint32Array|null} cells.drawOrder - the pane's (`assertDrawOrder`)
 * @param {Uint8Array|null} cells.colors - RGBA8, the alpha byte the cell's
 *   layer; null: every cell in one layer
 * @param {(cell: number) => boolean} cells.isShown
 * @param {((cell: number) => boolean)|null} cells.isHighlighted
 * @param {((cell: number, highlight: boolean) => number)|null} cells.depthOf -
 *   the depth (-1 near, 1 far) a mark is drawn at, NaN for one that is not drawn
 * @returns {Uint32Array} a cell's index for its dot, `count` + its index for its highlight
 */
export function markSequence({ count, drawOrder, colors, isShown, isHighlighted, depthOf }) {
  const cells = drawnSequence(drawOrder, colors);
  // How many marks each cell has: none, its dot, or its dot and its highlight.
  // Asked once, in the file's order; the walks below jump about in it.
  const marksOf = allocateLargeArray(Uint8Array, count);
  let dots = 0;
  let highlights = 0;
  for (let cell = 0; cell < count; cell++) {
    if (!isShown(cell)) continue;
    dots++;
    marksOf[cell] = 1;
    if (isHighlighted === null || !isHighlighted(cell)) continue;
    highlights++;
    marksOf[cell] = 2;
  }
  const marks = allocateLargeArray(Uint32Array, dots + highlights);
  let listed = 0;
  for (let k = 0; k < count; k++) {
    const cell = cells === null ? k : cells[k];
    if (marksOf[cell] > 0) marks[listed++] = cell;
  }
  if (highlights > 0) {
    for (let k = 0; k < count; k++) {
      const cell = drawOrder === null ? k : drawOrder[k];
      if (marksOf[cell] === 2) marks[listed++] = count + cell;
    }
  }
  if (depthOf === null) return marks;

  const depths = allocateLargeArray(Float32Array, marks.length);
  let drawn = 0;
  // The cells not read lead `drawnSequence`.
  let under = 0;
  for (const mark of marks) {
    const highlight = mark >= count;
    const cell = highlight ? mark - count : mark;
    const depth = depthOf(cell, highlight);
    if (Number.isNaN(depth)) continue;
    if (!highlight && colors !== null && colors[cell * 4 + 3] === UNREAD_ALPHA_BYTE) under++;
    marks[drawn] = mark;
    depths[drawn++] = depth;
  }
  const sequence = allocateLargeArray(Uint32Array, drawn);
  sequence.set(marks.subarray(0, under));
  const order = backToFront(depths.subarray(under, drawn));
  for (let k = 0; k < order.length; k++) sequence[under + k] = marks[under + order[k]];
  return sequence;
}

/**
 * How a figure draws the layers of its cells (`rendering/read-cell-layer.js`)
 * when they are more than one: the color the gray of the cells
 * with no value is drawn in and the color the cells not read are drawn in
 * (both from what they lie on in the figure, `groundUnderCells`:
 * `zeroCellColor`, `unreadCellColor`, channels 0..1), and, while some cells are not read, the
 * read cells' size over the others' (`readScale`, 1 when every cell is read).
 *
 * @typedef {{readScale: number, unreadColor: number[], zeroColor: number[]}} FigurePointLayers
 */

/**
 * Check a figure's point layers (`FigurePointLayers`), or null (every cell
 * read, drawn at one size).
 *
 * @param {unknown} layers
 * @param {string} label
 * @returns {FigurePointLayers|null}
 */
export function requireFigurePointLayers(layers, label) {
  if (layers === null) return null;
  if (
    typeof layers !== 'object'
    || !(Number.isFinite(layers.readScale) && layers.readScale >= 1)
    || !Array.isArray(layers.unreadColor)
    || layers.unreadColor.length !== 3
    || !layers.unreadColor.every(channel => channel >= 0 && channel <= 1)
    || !Array.isArray(layers.zeroColor)
    || layers.zeroColor.length !== 3
    || !layers.zeroColor.every(channel => channel >= 0 && channel <= 1)
  ) {
    throw new TypeError(`${label} must be null or {readScale >= 1, unreadColor, zeroColor: three channels 0..1 each}.`);
  }
  return layers;
}

/**
 * A panel's point layers as its figure draws them (`FigurePointLayers`), or
 * null when every cell of `colors` is drawn as usual: the colors of the
 * gray beneath and of the cells not read made from what they lie on, the
 * figure's own paper or a tissue's image, and the read cells' size (`scientificState.readScale`).
 *
 * @param {Uint8Array|null} colors
 * @param {number} readScale
 * @param {ArrayLike<number>} ground - `groundUnderCells`: sRGB, channels 0..1
 * @returns {FigurePointLayers|null}
 */
export function figurePointLayersOf(colors, readScale, ground) {
  if (colors === null || !colorLayersOf(colors).layered) return null;
  return requireFigurePointLayers({
    readScale,
    unreadColor: Array.from(unreadCellColor(ground)),
    zeroColor: Array.from(zeroCellColor(ground)),
  }, 'Figure point layers');
}

/**
 * @fileoverview What a view draws of the highlighted cells.
 *
 * A highlighted cell is drawn where its view draws the cell: not one its
 * filters hide, not one the view's embedding gives no place (a map computed
 * on some of the cells, `data/unplaced-cells.js`), not one the level of
 * detail leaves out. Whatever says how many highlighted cells a picture shows
 * (a figure's badge and legend, the notes of a picture) counts them here, of
 * the arrays that view is drawn from.
 *
 * @module rendering/highlighted-cells
 */

import { isUnplacedCell, unplacedCountOf } from '../data/unplaced-cells.js';
import { MIN_VISIBLE_ALPHA_BYTE, POINT_VISIBILITY_THRESHOLD } from './alpha-visibility.js';

/**
 * @typedef {object} HighlightedCellsDrawn
 * @property {number} highlighted - every highlighted cell
 * @property {number} drawn - those the view draws
 * @property {number} unplaced - those its embedding gives no place
 * @property {number} hidden - those with a place that its filters hide
 */

/**
 * Count the highlighted cells of one view by what becomes of them; what is
 * neither drawn, unplaced nor hidden is left out by the level of detail.
 *
 * @param {object} view
 * @param {Uint8Array|null} view.highlightArray - the highlight's intensity, one byte a cell
 * @param {Uint8Array|null} view.transparency - the view's visibility (null: every cell shown)
 * @param {Float32Array|null} [view.positions] - the positions it draws (null: every cell has a place)
 * @param {number} [view.dimension] - their coordinates a cell
 * @param {{ indices: Uint32Array }|null} [view.lodMembership] - the level of detail drawn (null: every cell)
 * @returns {HighlightedCellsDrawn}
 */
export function highlightedCellsDrawn({ highlightArray, transparency, positions = null, dimension = 0, lodMembership = null }) {
  const counts = { highlighted: 0, drawn: 0, unplaced: 0, hidden: 0 };
  if (!(highlightArray instanceof Uint8Array)) return counts;
  // Read only where some cell has no place.
  const places = positions !== null && unplacedCountOf(positions, dimension) > 0 ? positions : null;
  const isHighlighted = cell => (highlightArray[cell] ?? 0) >= MIN_VISIBLE_ALPHA_BYTE;
  const isUnplaced = cell => places !== null && isUnplacedCell(places, dimension, cell);
  const isHidden = cell => transparency !== null && (transparency[cell] ?? 0) < POINT_VISIBILITY_THRESHOLD;
  for (let cell = 0; cell < highlightArray.length; cell++) {
    if (!isHighlighted(cell)) continue;
    counts.highlighted++;
    if (isUnplaced(cell)) counts.unplaced++;
    else if (isHidden(cell)) counts.hidden++;
    else counts.drawn++;
  }
  if (lodMembership !== null && counts.drawn > 0) {
    counts.drawn = 0;
    for (const cell of lodMembership.indices) {
      if (isHighlighted(cell) && !isUnplaced(cell) && !isHidden(cell)) counts.drawn++;
    }
  }
  return counts;
}

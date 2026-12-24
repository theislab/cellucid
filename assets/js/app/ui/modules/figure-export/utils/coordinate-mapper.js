/**
 * @fileoverview Coordinate mapping utilities for figure export.
 *
 * Whether any cell is drawn at all is a pass over the cells, run in the
 * figure-export worker (`sourceHasDrawnCells`). What the plot's edges show in
 * the file's coordinates is the axes' (`computeSourceAxisBounds` in
 * `components/axes-builder.js`).
 *
 * @module ui/modules/figure-export/utils/coordinate-mapper
 */

import { requirePositionArray } from '../../../../../data/position-layout.js';
import { figureSourceRect, projectIntoSource } from './plot-fit.js';
import { POINT_VISIBILITY_THRESHOLD } from '../../../../../rendering/alpha-visibility.js';

/**
 * Whether a figure of the pane draws any cell: one visible cell
 * that projects inside the view or the framing crop (`projectIntoSource`).
 * Stops at the first.
 *
 * @param {object} options
 * @param {Float32Array|null} options.positions - normalized positions (n*dimension)
 * @param {1|2|3} options.dimension - components per position
 * @param {Uint8Array|null} [options.transparency] - per-point visibility (0 or 1)
 * @param {Float32Array} options.mvpMatrix
 * @param {number} options.viewportWidth
 * @param {number} options.viewportHeight
 * @param {number} options.coveredLeft
 * @param {object|null} [options.crop]
 * @returns {boolean}
 */
export function sourceHasDrawnCells({
  positions,
  dimension,
  transparency = null,
  mvpMatrix,
  viewportWidth,
  viewportHeight,
  coveredLeft,
  crop = null,
}) {
  if (!positions || !mvpMatrix) return false;
  const source = figureSourceRect({ renderState: { viewportWidth, viewportHeight, coveredLeft }, crop });
  const n = requirePositionArray(
    positions,
    dimension,
    'Figure-export positions',
    { allowEmpty: true }
  );
  const local = new Float64Array(3);
  for (let i = 0; i < n; i++) {
    const rawAlpha = transparency ? (transparency[i] ?? 1.0) : 1.0;
    const alpha = Number.isFinite(rawAlpha) ? rawAlpha : 1.0;
    if (alpha < POINT_VISIBILITY_THRESHOLD) continue;
    const ix = i * dimension;
    const x = positions[ix];
    const y = dimension > 1 ? positions[ix + 1] : 0;
    const z = dimension > 2 ? positions[ix + 2] : 0;
    if (projectIntoSource(mvpMatrix, source, x, y, z, local)) return true;
  }
  return false;
}

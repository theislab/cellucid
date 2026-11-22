/**
 * Cells an embedding does not place (NaN in every axis, the readers' mark:
 * `data/unplaced-cells.js`), on the GPU. In a view of that embedding they
 * are not drawn, picked, selected or joined by an edge, and NaN never
 * reaches the GPU: a position store, an edge position texture or a smoke
 * splat holds `UNPLACED_GPU_POSITION` for them (`positionsForGpu`, made only
 * for a geometry that has unplaced cells, for the upload alone), and every
 * vertex shader that reads a cell's position rejects it before rasterization
 * (`UNPLACED_GLSL`): no per-frame work beyond the compare, and nothing per
 * cell is kept.
 *
 * @module rendering/unplaced-positions
 */

import { allocateLargeArray } from '../utils/large-arrays.js';
import { unplacedCountOf } from '../data/unplaced-cells.js';

/**
 * What a cell the embedding does not place holds on the GPU: finite, and far
 * beyond any coordinate an embedding or its transform produces.
 */
export const UNPLACED_GPU_POSITION = 3.0e38;

/**
 * GLSL: whether a position read from a store is an unplaced cell's
 * (`UNPLACED_GPU_POSITION`).
 */
export const UNPLACED_GLSL = `
// A cell its embedding does not place (rendering/unplaced-positions.js):
// rejected before rasterization.
bool isUnplacedPosition(vec3 position) { return abs(position.x) > 1.0e38; }
`;

/**
 * The positions to upload: `positions` itself when every cell is placed,
 * else a copy (for the upload alone) with `UNPLACED_GPU_POSITION` in every
 * axis of an unplaced cell.
 *
 * @param {Float32Array} positions
 * @param {number} dimension
 * @returns {Float32Array}
 */
export function positionsForGpu(positions, dimension) {
  return rowsForGpu(positions, dimension, UNPLACED_GPU_POSITION);
}

/**
 * The vectors to upload (`components` values a cell): `vectors` itself when
 * every row is finite, else a copy (for the upload alone) with a zero vector
 * for a cell its embedding does not place (NaN components): no motion.
 *
 * @param {Float32Array} vectors
 * @param {number} components
 * @returns {Float32Array}
 */
export function vectorsForGpu(vectors, components) {
  return rowsForGpu(vectors, components, 0);
}

function rowsForGpu(rows, width, standIn) {
  if (unplacedCountOf(rows, width) === 0) return rows;
  const out = allocateLargeArray(Float32Array, rows.length);
  out.set(rows);
  for (let at = 0; at < out.length; at += width) {
    const x = out[at];
    if (x !== x) out.fill(standIn, at, at + width);
  }
  return out;
}

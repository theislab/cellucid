/**
 * Cell position layout.
 *
 * A dataset's cell positions are one Float32Array holding exactly as many
 * components per cell as the embedding has: `x` for a 1-D embedding, `x y`
 * for 2-D and `x y z` for 3-D. The component count is the dimension level of
 * the view that shows the embedding, so every owner that knows which
 * embedding it holds also knows how to read the array; nothing pads a 1-D or
 * 2-D embedding out to three components, on the CPU or on the GPU.
 *
 * The axes an embedding does not have are exactly zero. The GPU gets that for
 * free: the position attribute is fed with `dimension` components into a
 * `vec3` shader input, and WebGL supplies 0 for the missing y and z. CPU
 * owners that need a 3-D point read it through `readPositionXYZ`, which
 * writes the same zeros without allocating.
 */

import { formatCountOf } from '../utils/format-units.js';
import { displayTransform } from './display-transform.js';
import { markProvenCellRows, publishUnplacedCount } from './unplaced-cells.js';

const POSITION_BYTES_PER_COMPONENT = Float32Array.BYTES_PER_ELEMENT;

/**
 * @param {unknown} dimension
 * @param {string} [label]
 * @returns {1|2|3}
 */
function requirePositionDimension(dimension, label = 'Position dimension') {
  if (dimension !== 1 && dimension !== 2 && dimension !== 3) {
    throw new RangeError(`${label} must be exactly 1, 2, or 3.`);
  }
  return dimension;
}

/**
 * Validate one position array against its dimension and return its point count.
 *
 * @param {unknown} positions
 * @param {number} dimension - Components per cell (1, 2 or 3).
 * @param {string} [label]
 * @param {{ allowEmpty?: boolean, pointCount?: number|null }} [options]
 * @returns {number} Point count.
 */
export function requirePositionArray(
  positions,
  dimension,
  label = 'Positions',
  { allowEmpty = false, pointCount = null } = {}
) {
  const exactDimension = requirePositionDimension(dimension, `${label} dimension`);
  if (
    !(positions instanceof Float32Array) ||
    positions.length % exactDimension !== 0 ||
    (!allowEmpty && positions.length === 0)
  ) {
    throw new TypeError(
      `${label} must be a ${allowEmpty ? '' : 'non-empty '}Float32Array with ` +
      `exactly ${formatCountOf(exactDimension, 'value')} per point.`
    );
  }
  const count = positions.length / exactDimension;
  if (pointCount !== null && count !== pointCount) {
    throw new RangeError(
      `${label} must contain exactly ${formatCountOf(pointCount * exactDimension, 'value')} ` +
      `(${formatCountOf(pointCount, 'point')} of ${exactDimension}); received ${positions.length}.`
    );
  }
  return count;
}

/**
 * Write one cell's 3-D position into `out`, with zero for the axes the
 * embedding does not have.
 *
 * @param {Float32Array} positions
 * @param {number} dimension
 * @param {number} index - Cell index.
 * @param {Float32Array|number[]} out - Receives x, y, z at 0..2.
 * @returns {Float32Array|number[]} `out`.
 */
export function readPositionXYZ(positions, dimension, index, out) {
  const base = index * dimension;
  out[0] = positions[base];
  out[1] = dimension > 1 ? positions[base + 1] : 0;
  out[2] = dimension > 2 ? positions[base + 2] : 0;
  return out;
}

/**
 * Per-axis bounds of one published positions array, scanned once.
 *
 * A published positions array is never written (a changed embedding is a new
 * array), so its bounds are a pure function of the array and its dimension.
 * The viewer, the projectile system, the renderer and every snapshot of the
 * same geometry share one scan: a full pass over a 10,000,000-cell 2-D array
 * is a noticeable pause (measured: 28_decisions_rendering_layers.md).
 */
const POSITION_BOUNDS = new WeakMap();

/**
 * Float32 arrays already proven finite in every value (`assertFiniteFloat32Array`
 * of the viewer contracts: centroids; `requireFinitePositions`: generated cells): scanned once. Cell positions and
 * vectors may hold an unplaced cell's NaN row and carry their own proof
 * (`isProvenCellRows`, `unplaced-positions.js`).
 */
const PROVEN_FINITE_FLOAT32_ARRAYS = new WeakSet();

/** Whether a Float32 array was already proven finite. */
export function isProvenFiniteFloat32Array(array) {
  return PROVEN_FINITE_FLOAT32_ARRAYS.has(array);
}

/** Record a Float32 array as proven finite (it is never written after publication). */
export function markProvenFiniteFloat32Array(array) {
  PROVEN_FINITE_FLOAT32_ARRAYS.add(array);
}

/** @param {Float32Array} positions - Proven finite: every cell is placed. */
function markFinitePositions(positions) {
  markProvenFiniteFloat32Array(positions);
  markProvenCellRows(positions);
  publishUnplacedCount(positions, 0);
}

/**
 * Require positions that place every cell (generated ones): each value
 * finite. An array is scanned once, by its first owner to ask.
 *
 * @param {Float32Array} positions
 * @param {string} label
 * @returns {Float32Array}
 */
export function requireFinitePositions(positions, label) {
  if (isProvenFiniteFloat32Array(positions)) return positions;
  for (let index = 0; index < positions.length; index += 1) {
    if (!Number.isFinite(positions[index])) {
      throw Object.assign(new RangeError(`${label} value ${index} must be finite.`), { code: 'position-not-finite' });
    }
  }
  markFinitePositions(positions);
  return positions;
}

/**
 * Publish positions whose maker proved them finite and bounded them in its own
 * thread (`requireFinitePositions`, `readPositionBounds`), so the page scans
 * them for neither.
 *
 * @param {Float32Array} positions
 * @param {number} dimension
 * @param {{min: ArrayLike<number>, max: ArrayLike<number>}} bounds - Three components each
 */
export function publishFinitePositions(positions, dimension, bounds) {
  publishPositionBounds(positions, dimension, bounds);
  markFinitePositions(positions);
}

/**
 * Publish the bounds of a positions array whose maker already scanned it
 * (the reader worker checks, normalizes and bounds an embedding in one pass,
 * `data/embedding-payload.js`), so no one scans it again: the bounds are
 * what `readPositionBounds` would compute, and every value was checked
 * finite where the array was made.
 *
 * @param {Float32Array} positions
 * @param {number} dimension
 * @param {{min: ArrayLike<number>, max: ArrayLike<number>}} bounds - Three components each
 */
export function publishPositionBounds(positions, dimension, bounds) {
  requirePositionArray(positions, dimension, 'Bounds positions');
  const min = [0, 0, 0];
  const max = [0, 0, 0];
  for (let axis = 0; axis < 3; axis++) {
    min[axis] = bounds.min[axis];
    max[axis] = bounds.max[axis];
    if (!Number.isFinite(min[axis]) || !Number.isFinite(max[axis]) || min[axis] > max[axis] ||
        (axis >= dimension && (min[axis] !== 0 || max[axis] !== 0))) {
      throw new RangeError('Published position bounds must be finite, ordered, and zero on absent axes.');
    }
  }
  POSITION_BOUNDS.set(positions, {
    dimension,
    bounds: Object.freeze({ min: Object.freeze(min), max: Object.freeze(max) }),
  });
  // Checked where it was made: every cell finite, or NaN in every axis (a
  // cell the embedding does not place) — not "finite".
  markProvenCellRows(positions);
}

/**
 * Exact per-axis minimum and maximum of a positions array, with zero for the
 * axes the embedding does not have, over the cells the embedding places.
 *
 * @param {Float32Array} positions - Non-empty, `dimension` components a point.
 * @param {number} dimension
 * @returns {Readonly<{min: readonly number[], max: readonly number[]}>}
 *   Three components each.
 */
export function readPositionBounds(positions, dimension) {
  requirePositionArray(positions, dimension, 'Bounds positions');
  const cached = POSITION_BOUNDS.get(positions);
  if (cached !== undefined && cached.dimension === dimension) {
    return cached.bounds;
  }
  const min = [0, 0, 0];
  const max = [0, 0, 0];
  for (let axis = 0; axis < dimension; axis++) {
    // Seeded by +/-Infinity, so an unplaced cell's NaN (which fails every
    // comparison, `unplaced-positions.js`) is left out wherever it is.
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = axis; i < positions.length; i += dimension) {
      const v = positions[i];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    // No placed cell: a point at the origin.
    min[axis] = lo <= hi ? lo : 0;
    max[axis] = lo <= hi ? hi : 0;
  }
  const bounds = Object.freeze({
    min: Object.freeze(min),
    max: Object.freeze(max),
  });
  POSITION_BOUNDS.set(positions, { dimension, bounds });
  return bounds;
}

/** Positions array -> its reach, read once like its bounds. */
const POSITION_REACH = new WeakMap();

/**
 * How far from the origin a positions array reaches: the largest distance of
 * a cell the embedding places, the radius of the ball around the origin that
 * holds every one. 0 when it places none.
 *
 * @param {Float32Array} positions - `dimension` components a point
 * @param {number} dimension
 * @returns {number}
 */
export function readPositionReach(positions, dimension) {
  requirePositionArray(positions, dimension, 'Reach positions', { allowEmpty: true });
  const known = POSITION_REACH.get(positions);
  if (known !== undefined && known.dimension === dimension) return known.reach;
  let farthest = 0;
  for (let at = 0; at < positions.length; at += dimension) {
    let squared = 0;
    for (let axis = 0; axis < dimension; axis++) squared += positions[at + axis] * positions[at + axis];
    // A cell the embedding does not place is NaN, which fails the comparison.
    if (squared > farthest) farthest = squared;
  }
  const reach = Math.sqrt(farthest);
  POSITION_REACH.set(positions, { dimension, reach });
  return reach;
}

/**
 * Bytes one position store of `pointCount` cells occupies.
 *
 * @param {number} pointCount
 * @param {number} dimension
 * @returns {number}
 */
export function positionByteLength(pointCount, dimension) {
  return pointCount * dimension * POSITION_BYTES_PER_COMPONENT;
}

/**
 * Center and scale positions in place so the largest axis range spans [-1, 1].
 *
 * `dimension` is the number of components each cell holds (above). An axis
 * the embedding does not have is exactly zero, so it contributes a zero range and a zero center: normalizing a 2-D array
 * gives bit-for-bit the x and y a zero-padded XYZ copy would have received.
 *
 * @param {Float32Array} positions
 * @param {1|2|3} [dimension=3]
 * @returns {import('./display-transform.js').DisplayTransform}
 */
export function normalizePositions(positions, dimension = 3) {
  if (dimension !== 1 && dimension !== 2 && dimension !== 3) {
    throw new RangeError('normalizePositions dimension must be exactly 1, 2, or 3.');
  }
  if (!positions || positions.length === 0) {
    return displayTransform([0, 0, 0], 1);
  }
  if (positions.length % dimension !== 0) {
    throw new RangeError(
      `normalizePositions received ${formatCountOf(positions.length, 'value')}, which is not a whole number of ${dimension}-component points.`
    );
  }
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let axis = 0; axis < dimension; axis++) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = axis; i < positions.length; i += dimension) {
      const v = positions[i];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    min[axis] = lo;
    max[axis] = hi;
  }
  for (let axis = dimension; axis < 3; axis++) {
    min[axis] = 0;
    max[axis] = 0;
  }

  const centerX = 0.5 * (min[0] + max[0]);
  const centerY = 0.5 * (min[1] + max[1]);
  const centerZ = 0.5 * (min[2] + max[2]);
  const center = [centerX, centerY, centerZ];

  const rangeX = max[0] - min[0];
  const rangeY = max[1] - min[1];
  const rangeZ = max[2] - min[2];
  let maxRange = Math.max(rangeX, rangeY, rangeZ);
  if (maxRange === 0) maxRange = 1.0;
  const scale = 2.0 / maxRange;

  for (let axis = 0; axis < dimension; axis++) {
    const c = center[axis];
    for (let i = axis; i < positions.length; i += dimension) {
      positions[i] = (positions[i] - c) * scale;
    }
  }

  return displayTransform(center, scale);
}

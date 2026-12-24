/**
 * @module rendering/point-size-scale
 *
 * The one point-size scale: the slider curve, its bounds, and the size a
 * dataset opens at.
 *
 * One number is the base of the logarithmic slider curve and the bound of the
 * viewer's `setPointSize`. Two copies of it would be one copy too many when it
 * is load-bearing at both ends: lowering the reachable minimum in the UI
 * without lowering the viewer's bound makes the slider throw at its own new
 * low end, and there is no version of that failure a user can act on.
 *
 * ## Why the slider runs below zero
 *
 * A slider position is not a percentage here, it is the exponent of a curve:
 * position 0 is `POINT_SIZE_AT_SLIDER_ZERO`, position 100 is
 * `MAXIMUM_POINT_SIZE`, and every position in between is the geometric
 * interpolation. Reaching smaller points by re-basing the curve — making
 * position 0 mean 0.05 — would leave every position meaning something new, and
 * positions are exactly what gets stored: the session serializer records the raw
 * slider string for every range control, validated only against the element's
 * live bounds, with no migration hook. A session carrying `17` would silently
 * stop meaning 0.75 and start meaning 0.2.
 *
 * Extending the domain below zero instead leaves the curve alone, and the reach
 * below 0.25 is added where there was none. The top anchor is the sprite cap
 * (`MAXIMUM_POINT_SIZE`).
 *
 * ## Why a dataset gets a size rather than a constant
 *
 * A dataset opens at the size whose discs, together, cover the data's area
 * once (`STARTING_INK_SHARE`). The coverage is held, not the size: four times
 * the cells, half the dot. A single shipped default cannot be right for both a
 * 3,696-cell trajectory and an 18-million-cell atlas — at 0.75 the first is
 * nearly invisible and the second is a solid mass — so the default is derived
 * instead of fixed.
 *
 * Coverage is counted in the embedding's own space, which makes it the same
 * on every screen and from every camera the dataset opens with: with
 * perspective size scaling a point of size `p` is `p / 100` world units wide
 * (`pointScaleFor`, rendering/point-sprite.js), and the positions are scaled
 * so their longest axis spans [-1, 1] (`normalizePositions`,
 * data/position-layout.js), a square of 4. A camera that frames the data
 * closer enlarges the cells and the data's area alike.
 *
 * A view that shows a tissue of spots draws them as wide as the file says they
 * are (`pointSizeSliderPositionForWidth`), so the tissue shows between them.
 */

import { POINT_SPRITE_MAX_PX } from './point-sprite.js';
import { ContractError } from '../utils/errors.js';

/** The point size at slider position 0. The curve's anchor, not its minimum. */
const POINT_SIZE_AT_SLIDER_ZERO = 0.25;

/**
 * The point size at slider position 100: the largest sprite a cell is drawn
 * at (`POINT_SPRITE_MAX_PX`, rendering/point-sprite.js). A size above it draws
 * the cap for every cell nearer the camera than the perspective scale (all of
 * them in practice), so slider travel past it would be dead and its readout
 * untrue: the top of the slider is the cap itself. (The bottom differs: a size under the
 * 0.5-pixel floor is lifted back above it by perspective size scaling as the
 * camera nears, so that reach is live.)
 */
export const MAXIMUM_POINT_SIZE = POINT_SPRITE_MAX_PX;

/** The lowest slider position. Negative on purpose — see the module docstring. */
export const POINT_SIZE_SLIDER_MINIMUM = -24;

/** The highest slider position. */
export const POINT_SIZE_SLIDER_MAXIMUM = 100;

/** The slider's step, in slider positions. */
const POINT_SIZE_SLIDER_STEP = 0.5;

/**
 * The data's area, in world units squared: positions are scaled so their
 * longest axis spans [-1, 1] (`normalizePositions`, data/position-layout.js).
 */
const DATA_SQUARE_AREA = 4;

/** A point's perspective width in world units, per unit of point size (`pointScaleFor`). */
const WORLD_WIDTH_PER_POINT_SIZE = 0.01;

/**
 * How many times the cells' discs, summed, cover the data's square at the
 * size a dataset opens with: once, so a UMAP's clusters stand apart with the
 * background between its cells, where more coverage merged them into one
 * blob (developer docs 35_decisions_interface, Startup).
 */
const STARTING_INK_SHARE = 1;

/**
 * The largest size the automatic curve may choose.
 *
 * Constant coverage is the right law in the middle of the range and the wrong
 * one at the small end: it answers 20.6 for a hundred and twenty cells, which
 * is arithmetically the same coverage and visually a field of overlapping
 * discs with the background hidden behind them. Past this size a point has
 * stopped being a mark for a cell and become a shape in its own right.
 *
 * It bounds only the automatic choice. The slider still reaches
 * `MAXIMUM_POINT_SIZE`, because a person asking for a 160-pixel point has a
 * reason and is looking at the result.
 *
 * The curve reaches it at about 800 cells; the smallest dataset anyone ships
 * (3,696 cells) asks for 3.7. So no dataset of a few thousand cells or more is
 * affected by this bound at all — it only stops the toy end running away (120
 * cells would ask for 20.6).
 */
const MAXIMUM_AUTOMATIC_POINT_SIZE = 8;

const POINT_SIZE_SPAN = MAXIMUM_POINT_SIZE / POINT_SIZE_AT_SLIDER_ZERO;

function requireFinite(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ContractError('point-size-number', `${label} must be one finite number.`);
  }
  return value;
}

/**
 * The point size at one slider position.
 *
 * Defined for every finite position so the bounds themselves can be derived
 * from it; callers that accept user input validate the range first.
 *
 * @param {number} position
 * @returns {number}
 */
export function sliderPositionToPointSize(position) {
  requireFinite(position, 'Point size slider position');
  return POINT_SIZE_AT_SLIDER_ZERO
    * Math.pow(POINT_SIZE_SPAN, position / 100);
}

/**
 * The slider position that renders one point size.
 *
 * @param {number} size
 * @returns {number}
 */
export function pointSizeToSliderPosition(size) {
  requireFinite(size, 'Point size');
  if (size < MINIMUM_POINT_SIZE || size > MAXIMUM_POINT_SIZE) {
    throw Object.assign(new RangeError(
      `Point size must be between ${formatPointSize(MINIMUM_POINT_SIZE)} `
      + `and ${MAXIMUM_POINT_SIZE}.`
    ), { code: 'point-size-range' });
  }
  return (
    Math.log(size / POINT_SIZE_AT_SLIDER_ZERO) / Math.log(POINT_SIZE_SPAN)
  ) * 100;
}

/** The smallest point size the slider can reach. */
export const MINIMUM_POINT_SIZE =
  sliderPositionToPointSize(POINT_SIZE_SLIDER_MINIMUM);

/**
 * Render one point size the way the sidebar displays it.
 *
 * Three decimals below 0.1 so the bottom of the range reads as distinct values
 * rather than as a row of zeroes.
 *
 * @param {number} size
 * @returns {string}
 */
export function formatPointSize(size) {
  requireFinite(size, 'Point size');
  if (size < 0.1) return size.toFixed(3);
  return size < 10 ? size.toFixed(2) : size.toFixed(1);
}

/**
 * The slider position at which a point is `width` wide in the space a view
 * draws, to the slider's nearest step and within its reach.
 *
 * @param {number} width
 * @returns {number}
 */
export function pointSizeSliderPositionForWidth(width) {
  if (!(requireFinite(width, 'The width of a spot') > 0)) throw new ContractError('point-size-number', 'The width of a spot must be positive.');
  const size = Math.min(MAXIMUM_POINT_SIZE, Math.max(MINIMUM_POINT_SIZE, width / WORLD_WIDTH_PER_POINT_SIZE));
  return Math.round(pointSizeToSliderPosition(size) / POINT_SIZE_SLIDER_STEP) * POINT_SIZE_SLIDER_STEP;
}

/**
 * The slider position a dataset of this many cells should open at.
 *
 * Snapped to the slider's own step, so the position published here is exactly
 * the position the control validates on its next read, and clamped to the
 * reachable domain so a very small or very large dataset lands on the end of the
 * curve rather than off it.
 *
 * @param {number} cellCount
 * @returns {number}
 */
export function pointSizeSliderPositionForCellCount(cellCount) {
  if (!Number.isSafeInteger(cellCount) || cellCount <= 0) {
    throw Object.assign(new RangeError(
      'Automatic point size requires one positive safe integer cell count.'
    ), { code: 'cell-count' });
  }
  // cellCount · π/4 · (size · WORLD_WIDTH_PER_POINT_SIZE)² = share · square.
  const size = Math.sqrt(
    (4 * STARTING_INK_SHARE * DATA_SQUARE_AREA) / (Math.PI * cellCount)
  ) / WORLD_WIDTH_PER_POINT_SIZE;
  const reachable = Math.min(
    MAXIMUM_AUTOMATIC_POINT_SIZE,
    Math.max(MINIMUM_POINT_SIZE, size)
  );
  const snapped =
    Math.round(pointSizeToSliderPosition(reachable) / POINT_SIZE_SLIDER_STEP)
    * POINT_SIZE_SLIDER_STEP;
  // Snapping rounds to the nearer step, which can land just above the ceiling.
  // A bound that the value it bounds can exceed is not a bound, so the ceiling
  // is expressed as a position and the snap is held under it.
  const ceilingPosition =
    Math.floor(
      pointSizeToSliderPosition(MAXIMUM_AUTOMATIC_POINT_SIZE)
      / POINT_SIZE_SLIDER_STEP
    ) * POINT_SIZE_SLIDER_STEP;
  return Math.min(
    POINT_SIZE_SLIDER_MAXIMUM,
    ceilingPosition,
    Math.max(POINT_SIZE_SLIDER_MINIMUM, snapped)
  );
}

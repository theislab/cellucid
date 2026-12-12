/**
 * @fileoverview What float32 holds of a value. Rounding to the nearest
 * float32 moves a value by at most 2⁻²⁴ of it, so a row of float32 values
 * is within 2⁻²⁴ of its length of the row it stands for, and the rounding
 * adds at most 2⁻⁴⁸ of the rows' mean squared length to the variance
 * along any direction. A spread under that share holds nothing the
 * rounding could not have made.
 *
 * @module numerics/float32-rounding
 */

/** The most share of a value float32's rounding moves it by. */
const FLOAT32_ROUNDING = 2 ** -24;

/** The most share of a squared value (a variance, a mean square) float32's rounding moves it by. */
export const FLOAT32_ROUNDING_SQUARED = FLOAT32_ROUNDING * FLOAT32_ROUNDING;

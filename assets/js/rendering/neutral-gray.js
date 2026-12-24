/**
 * @fileoverview The grays a cell is drawn in when no color of its field is:
 * the gray of a cell no field colors, which the color managers fill a
 * dataset's colors with and the read-cell layer makes the gray for 0 from,
 * and the darker one of a category left unticked while its filter is off.
 *
 * @module rendering/neutral-gray
 */

/**
 * Light gray default when no field is selected (0-255).
 * Used by the categorical and continuous colors and by the gray for 0
 * (`rendering/read-cell-layer.js`, which makes it from the background).
 */
export const NEUTRAL_GRAY_UINT8 = 211;

/** The gray of an unticked category's cells while the field's filter is off, when they are drawn (0-255). */
export const UNTICKED_GRAY_UINT8 = 128;

/**
 * Fill an RGBA8 color array with opaque neutral gray, one 32-bit word a cell.
 *
 * Color arrays start on a 4-byte boundary (the renderer requires it), so the
 * fill is one typed-array `fill` instead of four byte stores a cell; the word
 * is built from its own bytes, so platform byte order is moot.
 *
 * @param {Uint8Array} colors - RGBA8, word-aligned.
 * @returns {Uint8Array} `colors`.
 */
export function fillNeutralGray(colors) {
  if (colors.byteOffset % 4 !== 0 || colors.length % 4 !== 0) {
    throw new TypeError('Neutral gray fill requires a word-aligned RGBA8 array.');
  }
  const word = new Uint32Array(
    Uint8Array.of(NEUTRAL_GRAY_UINT8, NEUTRAL_GRAY_UINT8, NEUTRAL_GRAY_UINT8, 255).buffer
  )[0];
  new Uint32Array(colors.buffer, colors.byteOffset, colors.length >>> 2).fill(word);
  return colors;
}

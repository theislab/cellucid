/**
 * Colors made of a page's or a group's own: the lighter one of "Rest of
 * <Page>", and the see-through one of a plot's fill.
 *
 * @module shared/color-utils
 */

import { ContractError } from '../../../utils/errors.js';
import { bytesOfHex, hexOfBytes } from '../../../utils/hex-color.js';

/** `rgb(r,g,b)` or `rgba(r,g,b,a)`, its channels and its alpha as they are written. */
const CHANNELS = /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*(?:,\s*(?:0|1|0?\.\d+|1\.0+)\s*)?\)$/i;

/**
 * A color seen through, in every form one comes to a plot in: a page's is
 * hex text (`#rrggbb`), a category's as its field gives it (`rgb(r,g,b)`,
 * `fieldCategoryCss`), a theme's as the style sheet resolves it. Digits set
 * behind a color make one of hex text alone: a fill is made here, so that it
 * never hides the line drawn over it because of what its group is of.
 *
 * @param {string} color - Its own alpha, where it has one, is replaced
 * @param {number} alpha - 0..1
 * @returns {string} `rgba(r, g, b, alpha)`
 */
export function withAlpha(color, alpha) {
  if (!(alpha >= 0 && alpha <= 1)) throw new RangeError(`An alpha must be from 0 to 1, not ${alpha}`);
  const channels = bytesOfHex(color) ?? CHANNELS.exec(color)?.slice(1, 4).map(Number) ?? null;
  if (channels === null || channels.some(channel => channel > 255)) {
    throw new ContractError('plot-color-form', `A plot's color must be hex text or rgb(r,g,b), not ${JSON.stringify(color)}`);
  }
  return `rgba(${channels.join(', ')}, ${alpha})`;
}

/**
 * Mix two hex colors.
 * @param {string} hexA
 * @param {string} hexB
 * @param {number} t - 0..1, where 0 => A, 1 => B
 * @returns {string}
 */
function mixHex(hexA, hexB, t) {
  const a = bytesOfHex(hexA);
  const b = bytesOfHex(hexB);
  if (!a || !b) return typeof hexA === 'string' ? hexA : '#888888';
  const tt = Number.isFinite(t) ? Math.max(0, Math.min(1, t)) : 0.5;
  const mix = channel => Math.round(a[channel] + (b[channel] - a[channel]) * tt);
  return hexOfBytes(mix(0), mix(1), mix(2));
}

/**
 * Derive a visually-related "rest-of" color from a base color.
 * Default strategy: mix base with white.
 * @param {string} baseHex
 * @param {Object} [options]
 * @param {number} [options.mix=0.55] - 0..1 mix ratio toward white
 * @returns {string}
 */
export function deriveRestOfColor(baseHex, options = {}) {
  const { mix = 0.55 } = options;
  return mixHex(baseHex, '#ffffff', mix);
}

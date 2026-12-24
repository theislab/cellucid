/**
 * @fileoverview A scale's colors on a figure's canvas: the legend's color bar
 * and the speed ramps of a vector field's key.
 *
 * Each column of device pixels is filled with its one color. A canvas gradient
 * is never used for a scale: an engine may round it by one here and there, its
 * alpha too (WebKit on a Mac), and then two pictures of one figure differ, the
 * bar's colors are not the cells' and an opaque bar is see-through in places
 * (36_decisions_figure_export.md, `figure-scale-colors-by-column`).
 *
 * @module ui/modules/figure-export/utils/color-ramp
 */

import { ContractError } from '../../../../../utils/errors.js';
import { bytesOfHex } from '../../../../../utils/hex-color.js';

/** The channels (0 to 255) of a stop's color: `rgb(r, g, b)`, as the colormaps write theirs, or hex. */
function channelsOf(color) {
  const written = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/.exec(color);
  const channels = written === null ? bytesOfHex(color) : written.slice(1).map(Number);
  if (channels === null) throw new ContractError('color-ramp-stop', `A color ramp's stop is rgb(r, g, b) or hex, not "${color}".`);
  return channels;
}

/**
 * The color of a ramp at `t`, between the stops around it.
 *
 * @param {ReadonlyArray<{offset: number, channels: number[]}>} stops - at least one, by offset
 * @param {number} t - 0 to 1
 * @returns {string} CSS
 */
function colorAt(stops, t) {
  const after = stops.findIndex(stop => stop.offset > t);
  const above = stops[after === -1 ? stops.length - 1 : after];
  const below = after === -1 ? above : stops[Math.max(0, after - 1)];
  const share = above.offset > below.offset ? (t - below.offset) / (above.offset - below.offset) : 0;
  return `rgb(${below.channels.map((channel, index) => Math.round(channel + (above.channels[index] - channel) * share)).join(', ')})`;
}

/**
 * Fill a rectangle with a ramp from its left edge to its right one.
 *
 * @param {CanvasRenderingContext2D} ctx - neither rotated nor skewed
 * @param {{x: number, y: number, width: number, height: number}} rect
 * @param {ReadonlyArray<{offset: number, color: string}>} stops - by offset, 0 to 1; none draws nothing
 */
export function fillColorRamp(ctx, { x, y, width, height }, stops) {
  if (stops.length === 0) return;
  const colors = stops.map(({ offset, color }) => ({ offset, channels: channelsOf(color) }));
  const { a, d, e, f } = ctx.getTransform();
  const [left, right, top, bottom] = [a * x + e, a * (x + width) + e, d * y + f, d * (y + height) + f];
  ctx.save();
  // In device pixels, so that no two columns share one.
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  for (let column = Math.floor(left); column < right; column++) {
    const [from, to] = [Math.max(left, column), Math.min(right, column + 1)];
    ctx.fillStyle = colorAt(colors, Math.min(1, Math.max(0, (column + 0.5 - left) / (right - left))));
    ctx.fillRect(from, top, to - from, bottom - top);
  }
  ctx.restore();
}

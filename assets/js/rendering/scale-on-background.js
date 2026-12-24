/**
 * Where a color scale starts on a background, while the cells with no value
 * are drawn gray (`read-cell-layer.js`).
 *
 * A scale is made for its values, not for what lies behind it: Magma starts
 * at black, Reds at a pale pink, and on a background as dark, or as light, a
 * cell with a little of a gene was harder to see than one with none. So a
 * scale starts at the first of its own colors that stands out from the
 * background more than the gray for 0 does (`SCALE_START_MARGIN`), and ends
 * where it always does; a diverging one starts and ends there, as far from
 * each end, so its middle stays its middle. Its values, its ticks and its
 * range are not touched.
 *
 * How much a color stands out is asked of the smallest dot, one pixel wide:
 * the eye blurs it into the background until little but its light is left,
 * so what stands out there does at every size. The blur is S-CIELAB's
 * (Zhang and Wandell 1997).
 *
 * @module rendering/scale-on-background
 */

import { colormapPart, colormapSteps } from '../data/palettes.js';
import { zeroCellColor } from './read-cell-layer.js';
import { srgbToLinear } from './shade-math.js';

/** How many times as much as the gray for 0 the start of a scale stands out: enough for a dot of any size, where the eye weighs a color otherwise. */
const SCALE_START_MARGIN = 1.25;

/** The least of a scale that still shows it: one that starts well only past this, on a paper of an odd color, stays whole. */
const LEAST_SCALE_SHARE = 1 / 3;

/** Linear sRGB to CIE XYZ (D65), a row each. */
const XYZ_OF_RGB = Object.freeze([
  [0.4124564, 0.3575761, 0.1804375],
  [0.2126729, 0.7151522, 0.0721750],
  [0.0193339, 0.1191920, 0.9503041],
]);

/** The XYZ of white. */
const WHITE_XYZ = XYZ_OF_RGB.map(row => row[0] + row[1] + row[2]);

/**
 * What is left of a one-pixel dot at its middle, once the eye has blurred it
 * into its background: linear sRGB of the difference to CIE XYZ of what is
 * seen of it. S-CIELAB's three filters at 47 pixels a degree, each on its
 * own channel (light, red to green, blue to yellow), in one matrix; how it
 * is made is in the developer documentation, page 28.
 */
const SEEN_XYZ_OF_RGB = Object.freeze([
  [0.032703, 0.048175, 0.009460],
  [0.042546, 0.107941, -0.001000],
  [0.040920, 0.104111, 0.017160],
]);

const timesRow = (row, rgb) => row[0] * rgb[0] + row[1] * rgb[1] + row[2] * rgb[2];

/** CIE L*a*b* of an XYZ. */
function labOfXyz(xyz) {
  const [x, y, z] = xyz.map((value, i) => {
    const share = Math.max(0, value / WHITE_XYZ[i]);
    return share > 216 / 24389 ? Math.cbrt(share) : ((24389 / 27) * share + 16) / 116;
  });
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/**
 * How much a one-pixel dot of color `rgb` stands out on `background` (both
 * sRGB, channels 0..1): the CIE L*a*b* distance of what the eye sees there
 * from the background.
 *
 * @param {ArrayLike<number>} rgb
 * @param {ArrayLike<number>} background
 * @returns {number}
 */
export function dotContrast(rgb, background) {
  const under = Array.from(background, srgbToLinear);
  const difference = under.map((light, channel) => srgbToLinear(rgb[channel]) - light);
  const base = XYZ_OF_RGB.map(row => timesRow(row, under));
  const seen = SEEN_XYZ_OF_RGB.map((row, i) => base[i] + timesRow(row, difference));
  const from = labOfXyz(base);
  const to = labOfXyz(seen);
  return Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
}

/**
 * The part of `colormap` that cells are drawn in on `background` (sRGB,
 * channels 0..1) while those with no value are gray: itself where it starts
 * well enough, or where too little of it would be left (`LEAST_SCALE_SHARE`).
 *
 * @template {(typeof import('../data/palettes.js').CONTINUOUS_COLORMAPS)[number]} T
 * @param {T} colormap
 * @param {ArrayLike<number>} background
 * @returns {T}
 */
export function colormapOnBackground(colormap, background) {
  const steps = colormapSteps(colormap);
  const least = SCALE_START_MARGIN * dotContrast(zeroCellColor(background), background);
  const standsOut = step => dotContrast(colormap.sample(step / steps), background) >= least;
  for (let from = 0; ; from++) {
    const to = colormap.diverging ? steps - from : steps;
    if (to - from < LEAST_SCALE_SHARE * steps) return colormap;
    if (standsOut(from) && (!colormap.diverging || standsOut(to))) return colormapPart(colormap, from, to);
  }
}

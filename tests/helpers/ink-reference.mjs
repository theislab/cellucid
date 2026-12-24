/**
 * The density ink's resolve on the CPU, in float64: the typical density of a
 * pane over its blocks, the ink's `k`, and each pixel's premultiplied colour
 * (`assets/js/rendering/ink/ink-shaders.js` is the GPU's). The k rule's
 * contract checks this against closed forms; the ink's browser spec checks
 * the GPU's frame against it.
 *
 * A field is the targets' sums per pixel of a `width` × `height` frame, row
 * by row from the bottom (the GPU's order): `coloured` four numbers a pixel
 * (Σ w·sample, Σ w; the sample a colour in linear light, or for the mix of
 * values a position on the colour map in its first channel), `lower` two
 * (Σ w beneath, Σ w not read).
 */
import { INK_BLOCK_CSS_PX, TYPICAL_INK } from '../../assets/js/rendering/ink/ink-shaders.js';

/** sRGB display value to linear light, as the ink's `linearOf`. */
export function linearOf(channel) {
  return channel < 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

/** Linear light to an sRGB display value, as the ink's `displayOf`. */
export function displayOf(channel) {
  const c = Math.min(1, Math.max(0, channel));
  return c < 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
}

/**
 * A pane's typical density on a 1× screen, where a texel is a CSS pixel: over
 * blocks of `INK_BLOCK_CSS_PX` a side (the last ones cut by the pane's edge), the blocks' mean densities' geometric
 * mean weighted by their cells; null for a pane with no ink.
 *
 * @param {{width: number, coloured: ArrayLike<number>, lower: ArrayLike<number>,
 *   region: [number, number, number, number], readShare: number}} field
 * @returns {number|null}
 */
export function inkTypicalDensity({ width, coloured, lower, region, readShare }) {
  const [x0, y0, regionWidth, regionHeight] = region;
  let total = 0;
  let weightedLog = 0;
  for (let by = 0; by < regionHeight; by += INK_BLOCK_CSS_PX) {
    for (let bx = 0; bx < regionWidth; bx += INK_BLOCK_CSS_PX) {
      let sum = 0;
      let texels = 0;
      for (let y = by; y < Math.min(by + INK_BLOCK_CSS_PX, regionHeight); y++) {
        for (let x = bx; x < Math.min(bx + INK_BLOCK_CSS_PX, regionWidth); x++) {
          const at = (y0 + y) * width + (x0 + x);
          sum += (coloured[at * 4 + 3] + lower[at * 2]) * readShare + lower[at * 2 + 1];
          texels++;
        }
      }
      if (sum > 0) {
        total += sum;
        weightedLog += sum * Math.log(sum / texels);
      }
    }
  }
  return total > 0 ? Math.exp(weightedLog / total) : null;
}

/** The colour map of `stops` at `t`, linear between evenly spaced stops (`data/palettes.js`). */
export function colorMapAt(stops, t) {
  const last = stops.length - 1;
  const x = Math.min(1, Math.max(0, t)) * last;
  const below = Math.min(Math.floor(x), last);
  const above = Math.min(below + 1, last);
  return [0, 1, 2].map(c => stops[below][c] + (stops[above][c] - stops[below][c]) * (x - below));
}

/** The ink's k for a typical density at `strength`. */
export function inkK(typical, strength) {
  return typical === null ? 0 : (strength * -Math.log(1 - TYPICAL_INK)) / typical;
}

/**
 * The pane's resolved ink, premultiplied RGBA in 0..1 a pixel (row by row
 * from the bottom, the pane's own width), as composited over transparent.
 *
 * @param {{width: number, coloured: ArrayLike<number>, lower: ArrayLike<number>,
 *   region: [number, number, number, number], readShare: number, strength: number,
 *   zeroColor: number[], unreadColor: number[], neutralInk: number[]|null,
 *   mix: 'colors'|'values', colorMap: number[][]|null}} field
 * @returns {Float64Array}
 */
export function resolveInk(field) {
  const { width, coloured, lower, region, strength, zeroColor, unreadColor, neutralInk, mix, colorMap } = field;
  const k = inkK(inkTypicalDensity(field), strength);
  const [x0, y0, regionWidth, regionHeight] = region;
  const out = new Float64Array(regionWidth * regionHeight * 4);
  for (let y = 0; y < regionHeight; y++) {
    for (let x = 0; x < regionWidth; x++) {
      const at = (y0 + y) * width + (x0 + x);
      const weight = coloured[at * 4 + 3];
      const unread = 1 - Math.exp(-k * lower[at * 2 + 1]);
      const beneath = 1 - Math.exp(-k * lower[at * 2]);
      const ink = 1 - Math.exp(-k * weight);
      const mean = [0, 1, 2].map(c => (weight > 0 ? coloured[at * 4 + c] / weight : 0));
      const colour = neutralInk ?? (mix === 'values' ? colorMapAt(colorMap, mean[0]) : mean.map(displayOf));
      const o = (y * regionWidth + x) * 4;
      let alpha = unread;
      for (let c = 0; c < 3; c++) {
        let value = unreadColor[c] * unread;
        value = zeroColor[c] * beneath + value * (1 - beneath);
        out[o + c] = colour[c] * ink + value * (1 - ink);
      }
      alpha = beneath + alpha * (1 - beneath);
      out[o + 3] = ink + alpha * (1 - ink);
    }
  }
  return out;
}

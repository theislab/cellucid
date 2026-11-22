/**
 * Lays out and rasterizes the points of one box or violin into a PNG
 * (plots/point-layer.js): their positions as Plotly computes them
 * (point-layout.js), their plot pixels, and the image.
 *
 * Every point is a disc of one color drawn at the marker opacity, as Plotly's
 * SVG marker is, so the layer's alpha at a pixel is `1 - Π(1 - opacity ×
 * coverage)` over the points covering it and its color is the marker color.
 * A disc's coverage of a pixel is measured on an 8 × 8 grid of samples, with
 * the disc's center taken at the middle of its 1/8-pixel cell.
 *
 * Requests (point-layer.js), each answered `{id, …}` or `{id, error}`:
 * - a box or violin: `{id, vals, layout, xAxis, yAxis, horizontal, width,
 *   height, scale, radius, rgb: [r, g, b], alpha}`, answered `{blob,
 *   positions}`;
 * - a scatter's markers from their values, which Plotly never holds:
 *   `{id, kind: 'scatter', x, y, color, colorScale, rgb, alpha,
 *   xAxis, yAxis, width, height, scale, radius}`, answered `{blob, index}`
 *   (the hover's `hoverIndex`): each marker at Plotly's pixel
 *   (`axisToPixels`) in Plotly's color of its value (`plotlyScaleColor`, or
 *   `rgb`), at its alpha times `alpha`.
 *
 * @module plots/point-raster-worker
 */

/* eslint-env worker */

import { axisToPixels, hoverIndex, layoutPoints, plotlyScaleColor } from './point-layout.js';

const SUBPIXEL = 8;
const SAMPLES = 8;

/**
 * Coverage masks of a disc of `radius` device pixels for each 1/8-pixel
 * position of its center: `masks[(sy * SUBPIXEL + sx)]` holds `side × side`
 * coverages of the pixels from `-reach` to `reach` around the pixel holding
 * the center.
 *
 * @param {number} radius
 */
function discMasks(radius) {
  const reach = Math.ceil(radius) + 1;
  const side = 2 * reach + 1;
  const masks = [];
  const r2 = radius * radius;
  for (let sy = 0; sy < SUBPIXEL; sy++) {
    for (let sx = 0; sx < SUBPIXEL; sx++) {
      const cx = (sx + 0.5) / SUBPIXEL;
      const cy = (sy + 0.5) / SUBPIXEL;
      const mask = new Float32Array(side * side);
      for (let py = 0; py < side; py++) {
        for (let px = 0; px < side; px++) {
          let inside = 0;
          for (let a = 0; a < SAMPLES; a++) {
            const dy = py - reach + (a + 0.5) / SAMPLES - cy;
            for (let b = 0; b < SAMPLES; b++) {
              const dx = px - reach + (b + 0.5) / SAMPLES - cx;
              if (dx * dx + dy * dy <= r2) inside++;
            }
          }
          mask[py * side + px] = inside / (SAMPLES * SAMPLES);
        }
      }
      masks.push(mask);
    }
  }
  return { masks, reach, side };
}

/**
 * @param {{xs: Float32Array, ys: Float32Array, width: number, height: number, scale: number, radius: number, rgb: number[], alpha: number}} request
 * @returns {{width: number, height: number, pixels: Uint8ClampedArray}} Straight RGBA
 */
export function rasterizePoints({ xs, ys, width, height, scale, radius, rgb, alpha }) {
  const w = Math.max(1, Math.ceil(width * scale));
  const h = Math.max(1, Math.ceil(height * scale));
  const transmit = new Float32Array(w * h).fill(1);
  if (radius > 0 && alpha > 0) {
    const { masks, reach, side } = discMasks(radius * scale);
    // Each mask's covered pixels, as offsets into the image row by row and
    // their 1 - alpha * coverage factors, for discs wholly inside the image.
    const inner = masks.map(mask => {
      const offsets = [];
      const factors = [];
      for (let py = 0; py < side; py++) {
        for (let px = 0; px < side; px++) {
          const coverage = mask[py * side + px];
          if (coverage > 0) {
            offsets.push(py * w + px);
            factors.push(1 - alpha * coverage);
          }
        }
      }
      return { offsets: Int32Array.from(offsets), factors: Float32Array.from(factors) };
    });
    for (let i = 0; i < xs.length; i++) {
      const x = xs[i] * scale;
      const y = ys[i] * scale;
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      const cell = Math.min(SUBPIXEL - 1, Math.floor((y - iy) * SUBPIXEL)) * SUBPIXEL +
        Math.min(SUBPIXEL - 1, Math.floor((x - ix) * SUBPIXEL));
      const top = iy - reach;
      const left = ix - reach;
      if (left >= 0 && top >= 0 && left + side <= w && top + side <= h) {
        const { offsets, factors } = inner[cell];
        const origin = top * w + left;
        for (let k = 0; k < offsets.length; k++) transmit[origin + offsets[k]] *= factors[k];
        continue;
      }
      const mask = masks[cell];
      const y0 = Math.max(0, top);
      const y1 = Math.min(h, top + side);
      const x0 = Math.max(0, left);
      const x1 = Math.min(w, left + side);
      for (let py = y0; py < y1; py++) {
        const maskRow = (py - top) * side - left;
        const row = py * w;
        for (let px = x0; px < x1; px++) {
          const coverage = mask[maskRow + px];
          if (coverage > 0) transmit[row + px] *= Math.fround(1 - alpha * coverage);
        }
      }
    }
  }
  const pixels = new Uint8ClampedArray(w * h * 4);
  const [red, green, blue] = rgb;
  for (let p = 0, q = 0; p < transmit.length; p++, q += 4) {
    const a = 1 - transmit[p];
    if (a <= 0) continue;
    pixels[q] = red;
    pixels[q + 1] = green;
    pixels[q + 2] = blue;
    pixels[q + 3] = Math.round(a * 255);
  }
  return { width: w, height: h, pixels };
}

/**
 * Points of several colors, drawn one over another in order (a scatter
 * trace's markers): each is a disc of `radius` in `palette[colorIndex[i]]`
 * (`[r, g, b, alpha]`), composed source-over as the SVG markers are.
 *
 * @param {{xs: Float32Array, ys: Float32Array, colorIndex: Uint8Array|Uint16Array|Uint32Array, palette: number[][], width: number, height: number, scale: number, radius: number}} request
 * @returns {{width: number, height: number, pixels: Uint8ClampedArray}} Straight RGBA
 */
function rasterizeColoredPoints({ xs, ys, colorIndex, palette, width, height, scale, radius }) {
  const w = Math.max(1, Math.ceil(width * scale));
  const h = Math.max(1, Math.ceil(height * scale));
  // Premultiplied color and the light still passing through, per pixel.
  const red = new Float32Array(w * h);
  const green = new Float32Array(w * h);
  const blue = new Float32Array(w * h);
  const transmit = new Float32Array(w * h).fill(1);
  if (radius > 0) {
    const { masks, reach, side } = discMasks(radius * scale);
    for (let i = 0; i < xs.length; i++) {
      const x = xs[i] * scale;
      const y = ys[i] * scale;
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const [r, g, b, alpha] = palette[colorIndex[i]];
      if (!(alpha > 0)) continue;
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      const mask = masks[
        Math.min(SUBPIXEL - 1, Math.floor((y - iy) * SUBPIXEL)) * SUBPIXEL +
        Math.min(SUBPIXEL - 1, Math.floor((x - ix) * SUBPIXEL))
      ];
      const top = iy - reach;
      const left = ix - reach;
      const y0 = Math.max(0, top);
      const y1 = Math.min(h, top + side);
      const x0 = Math.max(0, left);
      const x1 = Math.min(w, left + side);
      for (let py = y0; py < y1; py++) {
        const maskRow = (py - top) * side - left;
        const row = py * w;
        for (let px = x0; px < x1; px++) {
          const coverage = mask[maskRow + px];
          if (!(coverage > 0)) continue;
          const a = alpha * coverage;
          const keep = 1 - a;
          const at = row + px;
          red[at] = red[at] * keep + r * a;
          green[at] = green[at] * keep + g * a;
          blue[at] = blue[at] * keep + b * a;
          transmit[at] *= keep;
        }
      }
    }
  }
  const pixels = new Uint8ClampedArray(w * h * 4);
  for (let p = 0, q = 0; p < transmit.length; p++, q += 4) {
    const a = 1 - transmit[p];
    if (a <= 0) continue;
    pixels[q] = Math.round(red[p] / a);
    pixels[q + 1] = Math.round(green[p] / a);
    pixels[q + 2] = Math.round(blue[p] / a);
    pixels[q + 3] = Math.round(a * 255);
  }
  return { width: w, height: h, pixels };
}

/**
 * A scatter's markers from their values: laid out at Plotly's pixels,
 * colored as Plotly colors them, drawn in order.
 *
 * @param {Object} request - `scatter` (module overview)
 */
function rasterizeValues({ x, y, color, colorScale, rgb, alpha, xAxis, yAxis, width, height, scale, radius }) {
  const toX = axisToPixels(xAxis);
  const toY = axisToPixels(yAxis);
  const length = Math.min(x.length, y.length);
  const xs = new Float64Array(length);
  const ys = new Float64Array(length);
  const colorIndex = new Uint32Array(length);
  /** @type {number[][]} */
  const palette = [];
  const paletteOf = new Map();
  for (let i = 0; i < length; i++) {
    xs[i] = toX(x[i]);
    ys[i] = toY(y[i]);
    const [r, g, b, a] = color === null ? [...rgb, 1] : plotlyScaleColor(color[i], colorScale);
    // One entry a color: its channels and its alpha in hundredths (tinycolor's), packed.
    const key = ((r * 256 + g) * 256 + b) * 101 + Math.round(a * 100);
    let at = paletteOf.get(key);
    if (at === undefined) {
      at = palette.length;
      palette.push([r, g, b, a * alpha]);
      paletteOf.set(key, at);
    }
    colorIndex[i] = at;
  }
  return { image: rasterizeColoredPoints({ xs, ys, colorIndex, palette, width, height, scale, radius }), index: hoverIndex(xs, ys, width, height) };
}

if (typeof self !== 'undefined' && typeof self.postMessage === 'function' && typeof window === 'undefined') {
  self.onmessage = async ({ data }) => {
    const { id } = data;
    try {
      let positions = null;
      let index = null;
      let image;
      if (data.kind === 'scatter') {
        ({ image, index } = rasterizeValues(data));
      } else {
        const { vals, layout, xAxis, yAxis, horizontal } = data;
        positions = layoutPoints({ ...layout, vals });
        const toX = axisToPixels(xAxis);
        const toY = axisToPixels(yAxis);
        const xs = new Float32Array(vals.length);
        const ys = new Float32Array(vals.length);
        for (let i = 0; i < vals.length; i++) {
          xs[i] = toX(horizontal ? vals[i] : positions[i]);
          ys[i] = toY(horizontal ? positions[i] : vals[i]);
        }
        image = rasterizePoints({ ...data, xs, ys });
      }
      const { width, height, pixels } = image;
      const canvas = new OffscreenCanvas(width, height);
      canvas.getContext('2d').putImageData(new ImageData(pixels, width, height), 0, 0);
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      const moved = [...(positions === null ? [] : [positions.buffer]), ...(index === null ? [] : [index.starts.buffer, index.markers.buffer])];
      self.postMessage({ id, blob, positions, index }, moved);
    } catch (error) {
      self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
    }
  };
}

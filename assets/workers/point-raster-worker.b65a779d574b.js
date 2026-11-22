// assets/js/app/analysis/plots/point-layout.js
function plotlyPseudoRandom() {
  let state = 2e9;
  const next = () => {
    const previous = state;
    state = (69069 * state + 1) % 4294967296;
    return Math.abs(state - previous) < 429496729 ? next() : state / 4294967296;
  };
  return next;
}
function layoutPoints(input) {
  const { vals, min, max, q1, q3, lf, uf, pos, jitter, pointpos, bPos, bdPos, mode, drawsBefore } = input;
  const count = vals.length;
  const span = Math.max((max - min) / 10, q3 - q1);
  const eps = 1e-9 * span;
  const scale = 0.01 * span;
  const spread = new Float64Array(count);
  let largest = 0;
  let factor = 0;
  if (jitter) {
    if (span === 0) {
      largest = 1;
      spread.fill(1);
    } else {
      for (let i = 0; i < count; i++) {
        const d = Math.max(0, i - 5);
        let low = vals[d];
        const g = Math.min(count - 1, i + 5);
        let high = vals[g];
        if (mode !== "all") {
          if (vals[i] < lf) high = Math.min(high, lf);
          else low = Math.max(low, uf);
        }
        let m = Math.sqrt(scale * (g - d) / (high - low + eps)) || 0;
        m = Math.max(0, Math.min(1, Math.abs(m)));
        spread[i] = m;
        largest = Math.max(m, largest);
      }
    }
    factor = 2 * jitter / (largest || 1);
  }
  const random = plotlyPseudoRandom();
  if (jitter) for (let i = 0; i < drawsBefore; i++) random();
  const positions = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const offset = jitter ? factor * spread[i] * (random() - 0.5) : 0;
    positions[i] = pos + bPos + bdPos * (pointpos + offset);
  }
  return positions;
}
function axisToPixels({ type, m, b }) {
  const round2 = (v) => Math.round(v * 100) / 100;
  if (type === "log") {
    return (v) => v > 0 ? round2(b + m * (Math.log(v) / Math.LN10)) : NaN;
  }
  if (type === "linear" || type === "category" || type === "-") {
    return (v) => Number.isFinite(v) ? round2(b + m * v) : NaN;
  }
  throw new RangeError(`Points cannot be laid out on a ${type} axis`);
}
function plotlyScaleColor(value, { domain, rgba }) {
  if (!(typeof value === "number" && value - value < 1)) return [68, 68, 68, 1];
  const k = domain.length - 1;
  let lo = 1;
  let hi = k;
  while (lo < hi) {
    const mid = lo + hi >>> 1;
    if (value < domain[mid]) hi = mid;
    else lo = mid + 1;
  }
  const j = lo - 1;
  const d0 = domain[j];
  let span = domain[j + 1] - d0;
  span = span || 1 / span;
  const t = Math.max(0, Math.min(1, (value - d0) / span));
  const channel = (c) => {
    const n = Math.min(255, Math.max(0, c));
    return Math.round(Math.min(255, Math.max(Math.abs(n - 255) < 1e-6 ? 255 : n % 255 / 255 * 255, 0)));
  };
  const at = 4 * j;
  const mix = (c) => rgba[at + c] * (1 - t) + rgba[at + 4 + c] * t;
  const mixed = mix(3);
  const alpha = Number.isNaN(mixed) || mixed < 0 || mixed > 1 ? 1 : mixed;
  return [channel(mix(0)), channel(mix(1)), channel(mix(2)), alpha === 1 ? 1 : Math.round(100 * alpha) / 100];
}
var HOVER_CELL = 16;
function hoverIndex(xs, ys, width, height) {
  const columns = Math.max(1, Math.ceil(width / HOVER_CELL));
  const rows = Math.max(1, Math.ceil(height / HOVER_CELL));
  const cellOf = new Int32Array(xs.length);
  const starts = new Int32Array(columns * rows + 1);
  for (let i = 0; i < xs.length; i++) {
    if (!Number.isFinite(xs[i]) || !Number.isFinite(ys[i])) {
      cellOf[i] = -1;
      continue;
    }
    const column = Math.min(columns - 1, Math.max(0, Math.floor(xs[i] / HOVER_CELL)));
    const row = Math.min(rows - 1, Math.max(0, Math.floor(ys[i] / HOVER_CELL)));
    const cell = row * columns + column;
    cellOf[i] = cell;
    starts[cell + 1]++;
  }
  for (let cell = 0; cell < columns * rows; cell++) starts[cell + 1] += starts[cell];
  const next = starts.slice(0, columns * rows);
  const markers = new Int32Array(starts[columns * rows]);
  for (let i = 0; i < xs.length; i++) if (cellOf[i] >= 0) markers[next[cellOf[i]]++] = i;
  return { columns, rows, starts, markers };
}

// assets/js/app/analysis/plots/point-raster-worker.js
var SUBPIXEL = 8;
var SAMPLES = 8;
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
function rasterizePoints({ xs, ys, width, height, scale, radius, rgb, alpha }) {
  const w = Math.max(1, Math.ceil(width * scale));
  const h = Math.max(1, Math.ceil(height * scale));
  const transmit = new Float32Array(w * h).fill(1);
  if (radius > 0 && alpha > 0) {
    const { masks, reach, side } = discMasks(radius * scale);
    const inner = masks.map((mask) => {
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
      const cell = Math.min(SUBPIXEL - 1, Math.floor((y - iy) * SUBPIXEL)) * SUBPIXEL + Math.min(SUBPIXEL - 1, Math.floor((x - ix) * SUBPIXEL));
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
function rasterizeColoredPoints({ xs, ys, colorIndex, palette, width, height, scale, radius }) {
  const w = Math.max(1, Math.ceil(width * scale));
  const h = Math.max(1, Math.ceil(height * scale));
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
      const mask = masks[Math.min(SUBPIXEL - 1, Math.floor((y - iy) * SUBPIXEL)) * SUBPIXEL + Math.min(SUBPIXEL - 1, Math.floor((x - ix) * SUBPIXEL))];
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
function rasterizeValues({ x, y, color, colorScale, rgb, alpha, xAxis, yAxis, width, height, scale, radius }) {
  const toX = axisToPixels(xAxis);
  const toY = axisToPixels(yAxis);
  const length = Math.min(x.length, y.length);
  const xs = new Float64Array(length);
  const ys = new Float64Array(length);
  const colorIndex = new Uint32Array(length);
  const palette = [];
  const paletteOf = /* @__PURE__ */ new Map();
  for (let i = 0; i < length; i++) {
    xs[i] = toX(x[i]);
    ys[i] = toY(y[i]);
    const [r, g, b, a] = color === null ? [...rgb, 1] : plotlyScaleColor(color[i], colorScale);
    const key = ((r * 256 + g) * 256 + b) * 101 + Math.round(a * 100);
    let at = paletteOf.get(key);
    if (at === void 0) {
      at = palette.length;
      palette.push([r, g, b, a * alpha]);
      paletteOf.set(key, at);
    }
    colorIndex[i] = at;
  }
  return { image: rasterizeColoredPoints({ xs, ys, colorIndex, palette, width, height, scale, radius }), index: hoverIndex(xs, ys, width, height) };
}
if (typeof self !== "undefined" && typeof self.postMessage === "function" && typeof window === "undefined") {
  self.onmessage = async ({ data }) => {
    const { id } = data;
    try {
      let positions = null;
      let index = null;
      let image;
      if (data.kind === "scatter") {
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
      canvas.getContext("2d").putImageData(new ImageData(pixels, width, height), 0, 0);
      const blob = await canvas.convertToBlob({ type: "image/png" });
      const moved = [...positions === null ? [] : [positions.buffer], ...index === null ? [] : [index.starts.buffer, index.markers.buffer]];
      self.postMessage({ id, blob, positions, index }, moved);
    } catch (error) {
      self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
    }
  };
}
export {
  rasterizePoints
};
//# sourceMappingURL=point-raster-worker.b65a779d574b.js.map

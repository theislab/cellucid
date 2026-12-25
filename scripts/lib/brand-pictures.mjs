/**
 * What `generate-brand-files.mjs` draws with: outlines as SVG path data, and
 * PNG and ICO files of those outlines with no browser and no image library,
 * so that every machine makes the same pixels.
 *
 * An outline is a list of closed contours, each a list of cubic curves
 * `[x0, y0, x1, y1, x2, y2, x3, y3]`. A pixel's coverage is taken on 32 lines
 * across it, each with exact ends, which is what a browser shows of the same
 * file to within a few levels of 255.
 */

import { deflateSync, inflateSync } from 'node:zlib';

/** A coordinate as it is written: at most two decimals, never `-0`. */
const written = value => String(Math.round(value * 100) / 100 + 0);

/**
 * A closed contour through `nodes`. A node is `[x, y, direction, before,
 * after]`: a point the curve passes, its direction there in degrees (0 to the
 * right, 90 down), and how far the handles before and after it reach.
 */
export function contourOf(nodes) {
  const handle = ([x, y, direction, before, after], side) => {
    const angle = direction * Math.PI / 180;
    const reach = side === 'after' ? after : -before;
    return [x + Math.cos(angle) * reach, y + Math.sin(angle) * reach];
  };
  return nodes.map((node, index) => {
    const next = nodes[(index + 1) % nodes.length];
    return [node[0], node[1], ...handle(node, 'after'), ...handle(next, 'before'), next[0], next[1]]
      .map(value => Math.round(value * 1e4) / 1e4);
  });
}

/** The contours of path data made of `M`, `C` and `Z` with absolute numbers. */
export function contoursOf(pathData) {
  return pathData.split('Z').filter(text => text.trim() !== '').map(text => {
    const [start, ...curves] = text.replace(/^\s*M/, '').split('C').map(part => part.match(/-?[\d.]+/g).map(Number));
    if (start.length !== 2 || curves.some(curve => curve.length !== 6)) throw new Error(`Not a contour of M, C and Z: ${text.slice(0, 60)}`);
    let [x, y] = start;
    return curves.map(curve => {
      const cubic = [x, y, ...curve];
      [x, y] = curve.slice(4);
      return cubic;
    });
  });
}

/** `contours` made `scale` times as large, then moved by `x` and `y`. */
export function placed(contours, scale, x = 0, y = 0) {
  return contours.map(contour => contour.map(cubic => cubic.map((value, index) => value * scale + (index % 2 === 0 ? x : y))));
}

/** The path data of `contours`. */
export function pathData(contours) {
  return contours.map(contour => {
    const [[x, y]] = contour;
    return `M${written(x)} ${written(y)}${contour.map(cubic => `C${cubic.slice(2).map(written).join(' ')}`).join('')}Z`;
  }).join('');
}

/** The box `contours` fill: `{left, top, right, bottom}`. */
export function boxOf(contours) {
  const points = contours.flatMap(polygonOf);
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

/** A contour as the corners of a polygon. */
function polygonOf(contour) {
  const steps = 48;
  return contour.flatMap(([x0, y0, x1, y1, x2, y2, x3, y3]) => Array.from({ length: steps }, (_, step) => {
    const t = step / steps;
    const [a, b, c, d] = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3];
    return [a * x0 + b * x1 + c * x2 + d * x3, a * y0 + b * y1 + c * y2 + d * y3];
  }));
}

const LINES = 32;

/**
 * How much of each pixel `contours` cover, 0 to 1, on a picture of `width` by
 * `height`. A contour that runs the other way round is a hole in the one
 * around it.
 */
export function coverageOf(contours, { width, height }) {
  const crossings = Array.from({ length: height * LINES }, () => []);
  for (const polygon of contours.map(polygonOf)) {
    polygon.forEach(([x0, y0], index) => {
      const [x1, y1] = polygon[(index + 1) % polygon.length];
      if (y0 === y1) return;
      const [top, bottom] = [Math.min(y0, y1), Math.max(y0, y1)];
      const first = Math.max(0, Math.ceil(top * LINES - 0.5));
      for (let line = first; line < crossings.length && (line + 0.5) / LINES < bottom; line += 1) {
        const y = (line + 0.5) / LINES;
        crossings[line].push([x0 + (x1 - x0) * (y - y0) / (y1 - y0), y1 > y0 ? 1 : -1]);
      }
    });
  }
  const coverage = new Float64Array(width * height);
  crossings.forEach((line, index) => {
    const row = Math.floor(index / LINES) * width;
    line.sort((a, b) => a[0] - b[0]);
    let winding = 0;
    line.forEach(([x, turn], at) => {
      winding += turn;
      if (winding === 0) return;
      const from = Math.max(0, x);
      const to = Math.min(width, line[at + 1][0]);
      for (let column = Math.floor(from); column < to; column += 1) {
        coverage[row + column] += (Math.min(to, column + 1) - Math.max(from, column)) / LINES;
      }
    });
  });
  return coverage;
}

/** The three channels of `#rrggbb`. */
const channelsOf = color => [1, 3, 5].map(at => Number.parseInt(color.slice(at, at + 2), 16));

/**
 * The pixels (colors and opacity, 8 bits each) of `layers` over one another
 * on a clear ground of `width` by `height`: each `{coverage, color}`.
 */
export function pixelsOf(layers, { width, height }) {
  const pixels = new Uint8Array(width * height * 4);
  const colors = layers.map(layer => channelsOf(layer.color));
  const color = [0, 0, 0];
  for (let at = 0; at < width * height; at += 1) {
    color.fill(0);
    let opacity = 0;
    for (const [index, { coverage }] of layers.entries()) {
      const share = Math.min(1, coverage[at]);
      if (share === 0) continue;
      const over = colors[index];
      const next = share + opacity * (1 - share);
      for (let channel = 0; channel < 3; channel += 1) color[channel] = (over[channel] * share + color[channel] * opacity * (1 - share)) / next;
      opacity = next;
    }
    for (let channel = 0; channel < 3; channel += 1) pixels[at * 4 + channel] = Math.round(color[channel]);
    pixels[at * 4 + 3] = Math.round(opacity * 255);
  }
  return pixels;
}

const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  return value;
});

function chunk(name, data) {
  const bytes = Buffer.alloc(12 + data.length);
  bytes.writeUInt32BE(data.length, 0);
  bytes.write(name, 4, 'latin1');
  bytes.set(data, 8);
  let crc = 0xffffffff;
  for (const byte of bytes.subarray(4, 8 + data.length)) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff];
  bytes.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 8 + data.length);
  return bytes;
}

/** The prediction of a byte from the one left of it, the one above and the corner between (PNG's fourth filter). */
function predicted(left, up, corner) {
  const byLeft = Math.abs(up - corner);
  const byUp = Math.abs(left - corner);
  const byCorner = Math.abs(left + up - 2 * corner);
  if (byLeft <= byUp && byLeft <= byCorner) return left;
  return byUp <= byCorner ? up : corner;
}

/**
 * A PNG file of `pixels` (as `pixelsOf` gives them), `width` by `height`. One
 * with no clear pixel is written without opacity: a phone draws black or white
 * behind an app icon that has it.
 */
export function pngOf(pixels, { width, height }) {
  const opaque = pixels.every((value, index) => index % 4 !== 3 || value === 255);
  const channels = opaque ? 3 : 4;
  const stride = width * channels;
  const raw = Buffer.alloc(stride * height);
  for (let at = 0; at < width * height; at += 1) raw.set(pixels.subarray(at * 4, at * 4 + channels), at * channels);
  const filtered = Buffer.alloc((stride + 1) * height);
  for (let row = 0; row < height; row += 1) {
    filtered[row * (stride + 1)] = 4;
    for (let at = 0; at < stride; at += 1) {
      const left = at < channels ? 0 : raw[row * stride + at - channels];
      const up = row === 0 ? 0 : raw[(row - 1) * stride + at];
      const corner = row === 0 || at < channels ? 0 : raw[(row - 1) * stride + at - channels];
      filtered[row * (stride + 1) + 1 + at] = raw[row * stride + at] - predicted(left, up, corner);
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, opaque ? 2 : 6], 8);
  return Buffer.concat([PNG_START, chunk('IHDR', head), chunk('IDAT', deflateSync(filtered, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/** What `pngOf` wrote: `{width, height, pixels}`, the pixels with their opacity; null for any other file. */
export function pixelsOfPng(bytes) {
  // Its three chunks and nothing else: 45 bytes and the packed pixels, whose number of bytes stands at 33.
  if (!bytes.subarray(0, 8).equals(PNG_START) || bytes.toString('latin1', 37, 41) !== 'IDAT' || bytes.length !== 57 + bytes.readUInt32BE(33)) return null;
  const [width, height] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  const channels = { 2: 3, 6: 4 }[bytes[25]];
  if (channels === undefined || bytes[24] !== 8 || bytes[28] !== 0) return null;
  const stride = width * channels;
  const filtered = inflateSync(bytes.subarray(41, 41 + bytes.readUInt32BE(33)));
  const raw = Buffer.alloc(stride * height);
  for (let row = 0; row < height; row += 1) {
    if (filtered[row * (stride + 1)] !== 4) return null;
    for (let at = 0; at < stride; at += 1) {
      const left = at < channels ? 0 : raw[row * stride + at - channels];
      const up = row === 0 ? 0 : raw[(row - 1) * stride + at];
      const corner = row === 0 || at < channels ? 0 : raw[(row - 1) * stride + at - channels];
      raw[row * stride + at] = filtered[row * (stride + 1) + 1 + at] + predicted(left, up, corner);
    }
  }
  const pixels = new Uint8Array(width * height * 4).fill(255);
  for (let at = 0; at < width * height; at += 1) pixels.set(raw.subarray(at * channels, (at + 1) * channels), at * 4);
  return { width, height, pixels };
}

/** An ICO file that holds `pngs`, one for each of `sides`. */
export function icoOf(pngs, sides) {
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(pngs.length, 4);
  let at = head.length;
  pngs.forEach((png, index) => {
    const entry = 6 + 16 * index;
    head.set([sides[index] % 256, sides[index] % 256, 0, 0, 1, 0, 32, 0], entry);
    head.writeUInt32LE(png.length, entry + 8);
    head.writeUInt32LE(at, entry + 12);
    at += png.length;
  });
  return Buffer.concat([head, ...pngs]);
}

/** The PNG files an ICO file holds. */
export function pngsOfIco(bytes) {
  return Array.from({ length: bytes.readUInt16LE(4) }, (_, index) => {
    const entry = 6 + 16 * index;
    const at = bytes.readUInt32LE(entry + 12);
    return bytes.subarray(at, at + bytes.readUInt32LE(entry + 8));
  });
}

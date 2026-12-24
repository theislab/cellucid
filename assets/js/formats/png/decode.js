/**
 * PNG images (`.png`, W3C PNG, third edition) decoded to 8-bit pixels: the
 * pictures of a slide a folder keeps beside its matrix (Space Ranger's
 * `spatial/tissue_hires_image.png`). A browser's own decoder is not asked:
 * it answers through a canvas, which gives other bytes than the file's where
 * a pixel is not opaque or the file names a color space.
 *
 * Every color type and bit depth is read; an interlaced image is refused.
 * The pixels are the file's own numbers, one color for a gray image, three
 * for one of colors or of a palette, four with an opacity: values of fewer
 * than 8 bits spread over 0 to 255, those of 16 bits rounded to 8, the
 * opacity of a gray image left out. The compressed pixels carry a checksum,
 * which is checked (`formats/io/inflate.js`).
 *
 * The decode pool runs it (`formats/io/decode-pool.js`), so this module
 * depends on nothing a worker cannot load.
 *
 * @module formats/png/decode
 */

import { allocateTypedArray } from '../../utils/large-arrays.js';
import { inflate } from '../io/inflate.js';

/** A PNG image that is damaged or not one Cellucid reads. */
export class PngError extends Error {
  /**
   * @param {string} code - The rule of the format broken, or what is not read: `png-…`
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.name = 'PngError';
    this.code = code;
  }
}

const SIGNATURE = Object.freeze([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The bytes that say an image's size and kind: the signature and the first chunk's (`IHDR`). */
export const PNG_HEAD_BYTES = 29;

/** By color type: the values a pixel is stored as, the colors it is decoded to, the bit depths there are. */
const COLOR_TYPES = Object.freeze({
  0: Object.freeze({ stored: 1, colors: 1, depths: [1, 2, 4, 8, 16] }),
  2: Object.freeze({ stored: 3, colors: 3, depths: [8, 16] }),
  3: Object.freeze({ stored: 1, colors: 3, depths: [1, 2, 4, 8] }),
  4: Object.freeze({ stored: 2, colors: 1, depths: [8, 16] }),
  6: Object.freeze({ stored: 4, colors: 4, depths: [8, 16] }),
});
const PALETTE = 3;

/**
 * @typedef {Object} PngHead
 * @property {number} width
 * @property {number} height
 * @property {1|3|4} colors - The colors of a decoded pixel
 * @property {number} depth - Bits a stored value
 * @property {number} type - The color type
 * @property {boolean} interlaced
 */

/**
 * The size and kind of an image, from its first `PNG_HEAD_BYTES` bytes; null
 * for bytes that are no PNG image's.
 *
 * @param {Uint8Array} bytes
 * @returns {PngHead|null}
 */
export function pngHeadOf(bytes) {
  if (bytes.length < PNG_HEAD_BYTES || SIGNATURE.some((byte, i) => bytes[i] !== byte) || chunkName(bytes, 12) !== 'IHDR') return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const [width, height, depth, type, interlace] = [view.getUint32(16), view.getUint32(20), bytes[24], bytes[25], bytes[28]];
  const kind = COLOR_TYPES[type];
  if (kind === undefined || !kind.depths.includes(depth) || width === 0 || height === 0) return null;
  return { width, height, colors: kind.colors, depth, type, interlaced: interlace !== 0 };
}

function chunkName(bytes, at) {
  return String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
}

/** The palette and the compressed pixels of a file, its chunks walked to the last. */
function chunksOf(bytes, label) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const packed = [];
  let palette = null;
  for (let at = SIGNATURE.length; ;) {
    if (at + 12 > bytes.length) throw new PngError('png-cut-short', `${label} ends before its last chunk: the file is cut short.`);
    const [length, name] = [view.getUint32(at), chunkName(bytes, at + 4)];
    if (name === 'IEND') break;
    const data = bytes.subarray(at + 8, at + 8 + length);
    if (name === 'PLTE') palette = data;
    else if (name === 'IDAT') packed.push(data);
    at += 12 + length;
  }
  const joined = allocateTypedArray(Uint8Array, packed.reduce((sum, part) => sum + part.length, 0), 'A PNG image');
  let at = 0;
  for (const part of packed) {
    joined.set(part, at);
    at += part.length;
  }
  return { palette, packed: joined };
}

/**
 * Take the filter off every row, in place: a row's first byte names what was
 * subtracted from each of its bytes, the byte of the pixel before it
 * (`left`), of the row above (`up`), their mean, or the one of the three
 * nearest to `left + up - corner` (Paeth).
 *
 * @param {Uint8Array} rows - Each row its filter byte, then `stride` bytes
 * @param {number} stride
 * @param {number} step - Bytes from one pixel to the next, at least one
 */
function unfilterRows(rows, height, stride, step, label) {
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1) + 1;
    const end = start + stride;
    const filter = rows[start - 1];
    // Above the first row, and left of the first pixel, the bytes are 0.
    const above = y === 0 ? null : start - (stride + 1);
    const first = Math.min(end, start + step);
    if (filter === 1) {
      for (let i = first; i < end; i++) rows[i] += rows[i - step];
    } else if (filter === 2) {
      if (above !== null) for (let i = start, up = above; i < end; i++, up++) rows[i] += rows[up];
    } else if (filter === 3) {
      for (let i = start; i < end; i++) {
        const left = i < first ? 0 : rows[i - step];
        const up = above === null ? 0 : rows[above + i - start];
        rows[i] += (left + up) >> 1;
      }
    } else if (filter === 4) {
      // With nothing above, or nothing to the left, the nearest is the one there is.
      if (above === null) {
        for (let i = first; i < end; i++) rows[i] += rows[i - step];
        continue;
      }
      for (let i = start, up = above; i < first; i++, up++) rows[i] += rows[up];
      for (let i = first, up = above + step; i < end; i++, up++) {
        const a = rows[i - step];
        const b = rows[up];
        const c = rows[up - step];
        const toA = Math.abs(b - c);
        const toB = Math.abs(a - c);
        const toC = Math.abs(a + b - 2 * c);
        rows[i] += toA <= toB && toA <= toC ? a : toB <= toC ? b : c;
      }
    } else if (filter !== 0) {
      throw new PngError('png-filter', `${label} is damaged: row ${y + 1} names a filter there is none of (${filter}).`);
    }
  }
}

/** One stored value of a row as 0 to 255 (its place in the palette, for one of a palette). */
function valueReader(rows, depth, type) {
  if (depth === 8) return (start, i) => rows[start + i];
  if (depth === 16) return (start, i) => Math.round((rows[start + 2 * i] * 256 + rows[start + 2 * i + 1]) / 257);
  const [perByte, most] = [8 / depth, (1 << depth) - 1];
  const spread = type === PALETTE ? 1 : 255 / most;
  return (start, i) => ((rows[start + Math.floor(i / perByte)] >> (8 - depth * (1 + (i % perByte)))) & most) * spread;
}

/**
 * The pixels of an image, rows from the top, `colors` bytes a pixel
 * (`pngHeadOf`).
 *
 * @param {{bytes: Uint8Array, label: string}} image - The whole file, and what messages call it
 * @returns {Promise<{pixels: Uint8Array}>}
 */
export async function decodePng({ bytes, label }) {
  const head = pngHeadOf(bytes);
  if (head === null) throw new PngError('png-head', `${label} is not a PNG image.`);
  if (head.interlaced) throw new PngError('png-interlaced', `${label} is an interlaced PNG image, which Cellucid does not read: save it without interlacing.`);
  const { width, height, colors, depth, type } = head;
  const { stored } = COLOR_TYPES[type];
  const { palette, packed } = chunksOf(bytes, label);
  if (type === PALETTE && palette === null) throw new PngError('png-palette', `${label} is damaged: it has no palette.`);
  const stride = Math.ceil(width * stored * depth / 8);
  const rows = await inflate(packed, { expectedSize: (stride + 1) * height, label });
  unfilterRows(rows, height, stride, Math.max(1, stored * depth / 8), label);
  const pixels = allocateTypedArray(Uint8Array, width * height * colors, 'A PNG image');
  if (depth === 8 && stored === colors && type !== PALETTE) {
    for (let y = 0; y < height; y++) pixels.set(rows.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), y * stride);
    return { pixels };
  }
  const value = valueReader(rows, depth, type);
  for (let y = 0, at = 0; y < height; y++) {
    const start = y * (stride + 1) + 1;
    for (let x = 0; x < width; x++) {
      for (let color = 0; color < colors; color++) {
        pixels[at++] = type === PALETTE ? palette[value(start, x) * 3 + color] : value(start, x * stored + color);
      }
    }
  }
  return { pixels };
}

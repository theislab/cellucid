/**
 * PNG files written from known values by the format's rules: an encoder of
 * every color type, bit depth and filter, which an image library's own does
 * not offer.
 */
import { deflateSync } from 'node:zlib';

/** Values a pixel, by color type: gray, colors, palette, gray and opacity, colors and opacity. */
export const STORED = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function chunk(name, data) {
  const bytes = Buffer.alloc(12 + data.length);
  bytes.writeUInt32BE(data.length, 0);
  bytes.write(name, 4, 'latin1');
  bytes.set(data, 8);
  return bytes;
}

/** The predictions of a byte from the one left of it, the one above and the corner between, by filter. */
const PREDICTIONS = [
  () => 0,
  left => left,
  (_, up) => up,
  (left, up) => Math.floor((left + up) / 2),
  (left, up, corner) => {
    const distances = [left, up, corner].map(value => Math.abs(left + up - corner - value));
    return [left, up, corner][distances.indexOf(Math.min(...distances))];
  },
];

/**
 * A PNG file of `values` (whole numbers of `depth` bits, `STORED[type]` a
 * pixel, rows from the top), its rows under each filter in turn.
 *
 * @param {ArrayLike<number>} values
 * @param {{width: number, height: number, type?: number, depth?: number, palette?: Uint8Array|null, interlace?: number,
 *   filterOf?: (row: number) => number}} image
 * @returns {Uint8Array}
 */
export function pngOf(values, { width, height, type = 2, depth = 8, palette = null, interlace = 0, filterOf = row => row % 5 }) {
  const across = width * STORED[type];
  const stride = Math.ceil(across * depth / 8);
  const step = Math.max(1, STORED[type] * depth / 8);
  const raw = Buffer.alloc(stride * height);
  Array.prototype.forEach.call(values, (value, index) => {
    const bit = Math.floor(index / across) * stride * 8 + (index % across) * depth;
    if (depth === 16) raw.writeUInt16BE(value, bit / 8);
    else raw[Math.floor(bit / 8)] |= value << (8 - depth - (bit % 8));
  });
  const filtered = Buffer.alloc((stride + 1) * height);
  for (let row = 0; row < height; row++) {
    const filter = filterOf(row);
    filtered[row * (stride + 1)] = filter;
    for (let at = 0; at < stride; at++) {
      const left = at < step ? 0 : raw[row * stride + at - step];
      const up = row === 0 ? 0 : raw[(row - 1) * stride + at];
      const corner = row === 0 || at < step ? 0 : raw[(row - 1) * stride + at - step];
      filtered[row * (stride + 1) + 1 + at] = raw[row * stride + at] - (PREDICTIONS[filter] ?? PREDICTIONS[0])(left, up, corner);
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([depth, type, 0, 0, interlace], 8);
  const packed = deflateSync(filtered);
  return new Uint8Array(Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head),
    chunk('tEXt', Buffer.from('Comment\0a slide')),
    ...(palette === null ? [] : [chunk('PLTE', palette)]),
    // The pixels cut in two, as an encoder writes them.
    chunk('IDAT', packed.subarray(0, 20)),
    chunk('IDAT', packed.subarray(20)),
    chunk('IEND', Buffer.alloc(0)),
  ]));
}

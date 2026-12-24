/**
 * @fileoverview A PNG as a PDF holds it: its colors as one packed picture and
 * its opacity, where it has any, as another.
 *
 * A PDF packs a picture by the PNG's own filters, so one without opacity goes
 * over as it is. One with opacity has it between its colors: it is unpacked,
 * the two are parted, and each is packed again, no value of either changed.
 *
 * A picture whose pixels are cells to be seen one by one (a heatmap's) has
 * each made many of the same color: readers soften a picture of few pixels
 * across a page or place its cells by rounding, whatever the file asks.
 *
 * A clear pixel beside a visible one has that one's color. Readers smooth the
 * colors and the opacity to their own pixels apart, and the black a canvas
 * leaves under a clear pixel would be a dark edge about what is drawn.
 *
 * @module app/exports/figure/pdf/png-picture
 */

import { packed, unpacked } from './pdf-objects.js';

/** What a PNG's color type holds a pixel: its colors, and whether an opacity follows. */
const COLOR_TYPES = Object.freeze({ 0: { colors: 1, opacity: false }, 2: { colors: 3, opacity: false }, 4: { colors: 1, opacity: true }, 6: { colors: 3, opacity: true } });

/** The parts of a PNG file by name. */
function chunksOf(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks = [];
  for (let at = 8; at < bytes.length;) {
    const length = view.getUint32(at);
    chunks.push({ name: String.fromCharCode(...bytes.subarray(at + 4, at + 8)), data: bytes.subarray(at + 8, at + 8 + length) });
    at += length + 12;
  }
  return chunks;
}

/** Undoes a PNG's row filters in place; each row starts with its filter's number. */
function unfilter(rows, stride, height, step) {
  for (let y = 0; y < height; y += 1) {
    const start = y * (stride + 1);
    const filter = rows[start];
    const row = start + 1;
    const above = row - stride - 1;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= step ? rows[row + x - step] : 0;
      const up = y > 0 ? rows[above + x] : 0;
      if (filter === 1) rows[row + x] += left;
      else if (filter === 2) rows[row + x] += up;
      else if (filter === 3) rows[row + x] += (left + up) >> 1;
      else if (filter === 4) {
        const corner = x >= step && y > 0 ? rows[above + x - step] : 0;
        const toLeft = Math.abs(up - corner);
        const toUp = Math.abs(left - corner);
        const toCorner = Math.abs(left + up - 2 * corner);
        rows[row + x] += toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner;
      }
    }
  }
}

/**
 * @typedef {object} PdfPicture
 * @property {number} width
 * @property {number} height
 * @property {string} colorSpace
 * @property {Uint8Array} colors - Packed
 * @property {string} how - The entries that say how `colors` are packed beyond zlib
 * @property {Uint8Array|null} opacity - Packed, a byte a pixel; `null`: opaque everywhere
 */

/** Each pixel of `values` (`parts` bytes each) as `across` by `down` pixels of it. */
function enlarged(values, parts, width, height, across, down) {
  if (across === 1 && down === 1) return values;
  const stride = width * across * parts;
  const wide = new Uint8Array(stride * height * down);
  for (let y = 0; y < height; y += 1) {
    const row = y * down * stride;
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * parts;
      for (let i = 0; i < across; i += 1) for (let part = 0; part < parts; part += 1) wide[row + (x * across + i) * parts + part] = values[at + part];
    }
    for (let i = 1; i < down; i += 1) wide.copyWithin(row + i * stride, row, row + stride);
  }
  return wide;
}

/** How many pixels about a visible one take its color: a picture is seen at as little as an eighth of its size. */
const COLOR_REACH = 8;

/** Gives each clear pixel within `COLOR_REACH` of a visible one the color of the nearest, in place. */
function colorBesideVisible(colors, opacity, parts, width, height) {
  // How far off the visible pixel is whose color a pixel has, counted from 1; 0: none yet.
  const steps = new Uint8Array(opacity.length);
  for (let pixel = 0; pixel < opacity.length; pixel += 1) steps[pixel] = opacity[pixel] > 0 ? 1 : 0;
  const carry = (first, stride, count) => {
    for (let i = 1, pixel = first + stride; i < count; i += 1, pixel += stride) {
      const before = steps[pixel - stride];
      if (before === 0 || before > COLOR_REACH || (steps[pixel] !== 0 && steps[pixel] <= before + 1)) continue;
      steps[pixel] = before + 1;
      for (let part = 0; part < parts; part += 1) colors[pixel * parts + part] = colors[(pixel - stride) * parts + part];
    }
  };
  for (let y = 0; y < height; y += 1) {
    carry(y * width, 1, width);
    carry(y * width + width - 1, -1, width);
  }
  for (let x = 0; x < width; x += 1) {
    carry(x, width, height);
    carry((height - 1) * width + x, -width, height);
  }
}

/**
 * @param {Uint8Array} bytes - A PNG of 8 bits a value, not interlaced, as a canvas writes it
 * @param {{width: number, height: number}|null} [cells] - Where its pixels are cells: how many pixels it is to have at
 *   least, across and down
 * @returns {Promise<PdfPicture>}
 */
export async function pdfPicture(bytes, cells = null) {
  const chunks = chunksOf(bytes);
  const header = chunks[0].data;
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const width = view.getUint32(0);
  const height = view.getUint32(4);
  const type = COLOR_TYPES[header[9]];
  if (header[8] !== 8 || type === undefined || header[12] !== 0) {
    throw new Error(`A picture of the figure is a PNG of ${header[8]} bits and color type ${header[9]}, which no canvas writes`);
  }
  const colorSpace = type.colors === 3 ? '/DeviceRGB' : '/DeviceGray';
  const data = chunks.filter(({ name }) => name === 'IDAT').map(chunk => chunk.data);
  const joined = new Uint8Array(data.reduce((size, part) => size + part.length, 0));
  data.reduce((at, part) => { joined.set(part, at); return at + part.length; }, 0);
  const [across, down] = cells === null ? [1, 1] : [Math.max(1, Math.ceil(cells.width / width)), Math.max(1, Math.ceil(cells.height / height))];
  if (!type.opacity && across === 1 && down === 1) {
    return { width, height, colorSpace, colors: joined, how: ` /DecodeParms <</Predictor 15 /Colors ${type.colors} /BitsPerComponent 8 /Columns ${width}>>`, opacity: null };
  }
  const step = type.colors + (type.opacity ? 1 : 0);
  const stride = width * step;
  const rows = await unpacked(joined);
  unfilter(rows, stride, height, step);
  const colors = new Uint8Array(width * height * type.colors);
  const opacity = new Uint8Array(width * height);
  let clear = false;
  for (let y = 0, pixel = 0; y < height; y += 1) {
    for (let x = 0, at = y * (stride + 1) + 1; x < width; x += 1, at += step, pixel += 1) {
      for (let i = 0; i < type.colors; i += 1) colors[pixel * type.colors + i] = rows[at + i];
      opacity[pixel] = type.opacity ? rows[at + type.colors] : 255;
      if (opacity[pixel] !== 255) clear = true;
    }
  }
  const size = { width: width * across, height: height * down };
  const manyColors = enlarged(colors, type.colors, width, height, across, down);
  const manyOpacities = clear ? enlarged(opacity, 1, width, height, across, down) : null;
  if (clear) colorBesideVisible(manyColors, manyOpacities, type.colors, size.width, size.height);
  return { ...size, colorSpace, colors: await packed(manyColors), how: '', opacity: clear ? await packed(manyOpacities) : null };
}

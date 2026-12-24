/**
 * The typical color of a tissue's images under its cells: what the gray of
 * the cells with no value is made from where cells lie on a photograph
 * (`read-cell-layer.js`), as it is made from the background elsewhere.
 *
 * It is the median of the images' colors at the cells, so the bare glass
 * around a section does not count. Each image is read from a small copy of
 * its coarsest stored size, which every pane that shows the image reads
 * first: the color is the same at every zoom, and costs no reading.
 *
 * @module rendering/tissue-tone
 */

/** The longest side of the copy kept of an image. */
const COPY_SIDE = 128;

/** Cells asked at most, spread evenly over all: a median of thousands does not move with more. */
const TONE_CELLS = 8192;

/** @typedef {Readonly<{step: number, columns: number, rows: number, rgb: Uint8Array}>} SmallCopy `step`: pixels of the image a pixel of the copy stands for */

/**
 * One pixel of an image in each square of `step` a side.
 *
 * @param {Uint8Array} pixels - RGBA bytes, rows from the top
 * @param {number} width
 * @param {number} height
 * @returns {SmallCopy}
 */
export function smallCopyOf(pixels, width, height) {
  const step = Math.ceil(Math.max(width, height) / COPY_SIDE);
  const [columns, rows] = [width, height].map(side => Math.ceil(side / step));
  const rgb = new Uint8Array(columns * rows * 3);
  const inside = (index, side) => Math.min(side - 1, index * step + (step >> 1));
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const from = (inside(row, height) * width + inside(column, width)) * 4;
      rgb.set(pixels.subarray(from, from + 3), (row * columns + column) * 3);
    }
  }
  return Object.freeze({ step, columns, rows, rgb });
}

/**
 * The median color, channel by channel, of the images at the cells that lie
 * on one of them; null where none does.
 *
 * @param {ReadonlyArray<{image: import('./tissue-image-tiles.js').PlacedImage, copy: SmallCopy}>} images - those read
 * @param {{positions: Float32Array, dimension: number}} cells - in the space the images are placed in
 * @returns {readonly [number, number, number]|null} sRGB, channels 0..1
 */
export function toneUnderCells(images, { positions, dimension }) {
  const cells = Math.floor(positions.length / dimension);
  const asked = Math.min(cells, TONE_CELLS);
  const counts = [0, 1, 2].map(() => new Uint32Array(256));
  let found = 0;
  for (let k = 0; k < asked; k++) {
    const at = Math.floor(((k + 0.5) * cells) / asked) * dimension;
    for (const { image: { corner, unit, levels: [{ perUnit }] }, copy } of images) {
      const column = Math.floor((((positions[at] - corner[0]) / unit[0]) * perUnit) / copy.step);
      const row = Math.floor((((positions[at + 1] - corner[1]) / unit[1]) * perUnit) / copy.step);
      // (A cell with no place compares false.)
      if (!(column >= 0 && column < copy.columns && row >= 0 && row < copy.rows)) continue;
      const from = (row * copy.columns + column) * 3;
      counts.forEach((count, channel) => { count[copy.rgb[from + channel]] += 1; });
      found += 1;
      break;
    }
  }
  if (found === 0) return null;
  return /** @type {[number, number, number]} */ (counts.map(count => {
    let value = 0;
    for (let below = count[0]; below * 2 < found; below += count[value]) value += 1;
    return value / 255;
  }));
}

/**
 * The round marks of an image, measured from its pixels (in the page): what a
 * reader compares, whatever drew each of them (a plot's own dots are an image
 * of the point layer, its size key's are SVG).
 */

/** What a pixel differs from the ground by. */
const inkOf = (data, at, ground) => Math.abs(data[at] - ground[0]) + Math.abs(data[at + 1] - ground[1]) + Math.abs(data[at + 2] - ground[2]);

/** The least ink of a pixel that is part of a mark. */
const LEAST_INK = 60;

/** The part of a mark's radius looked at for holes: inside the soft edge of its pixels. */
const INSIDE = 0.6;

/** Whether the ground shows inside a mark, given its box and its middle's ink. */
function isHollow({ data, width }, ground, { left, right, top, bottom, full }) {
  const [x0, y0, reach] = [(left + right) / 2, (top + bottom) / 2, INSIDE * (right - left + bottom - top + 2) / 4];
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      if (Math.hypot(x - x0, y - y0) <= reach && inkOf(data, (y * width + x) * 4, ground) <= full - LEAST_INK) return true;
    }
  }
  return false;
}

/**
 * Every filled round mark of an image, by whether it has a color: a colored
 * plot's dots do, and a gray key's have none.
 *
 * @param {Blob} image
 * @param {number} scale - The image's pixels for a CSS pixel
 * @param {number} least - The smallest diameter looked for, in CSS px
 * @returns {Promise<{colored: Array<{diameter: number, color: number[]}>, gray: Array<{diameter: number, color: number[]}>}>}
 *   Each mark's diameter in CSS px and the color of its middle
 */
export async function drawnDots(image, scale, least) {
  const bitmap = await createImageBitmap(image);
  const { width, height } = bitmap;
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0);
  const image2d = context.getImageData(0, 0, width, height);
  const { data } = image2d;
  const ground = [data[0], data[1], data[2]];
  const seen = new Uint8Array(width * height);
  const found = { colored: [], gray: [] };
  for (let start = 0; start < seen.length; start++) {
    if (seen[start] || inkOf(data, start * 4, ground) < LEAST_INK) continue;
    // One mark: every pixel of ink that touches it.
    const pixels = [start];
    seen[start] = 1;
    let [left, right, top, bottom] = [width, 0, height, 0];
    for (let at = 0; at < pixels.length; at++) {
      const x = pixels[at] % width;
      const y = (pixels[at] - x) / width;
      [left, right, top, bottom] = [Math.min(left, x), Math.max(right, x), Math.min(top, y), Math.max(bottom, y)];
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        const next = ny * width + nx;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height || seen[next] || inkOf(data, next * 4, ground) < LEAST_INK) continue;
        seen[next] = 1;
        pixels.push(next);
      }
    }
    const [wide, high] = [right - left + 1, bottom - top + 1];
    if (Math.abs(wide - high) > Math.max(2, 0.1 * wide) || Math.max(wide, high) < least * scale) continue;
    const middle = (((top + bottom) >> 1) * width + ((left + right) >> 1)) * 4;
    // Round: a letter or a square of that size has less or more ink than a disc.
    const diameter = (wide + high) / 2;
    if (Math.abs(2 * Math.sqrt(pixels.length / Math.PI) - diameter) > Math.max(1, 0.06 * diameter)) continue;
    const color = [data[middle], data[middle + 1], data[middle + 2]];
    const colored = Math.max(...color) - Math.min(...color) > 60;
    // Gray as the labels are: a small letter as wide as high (an "e") can have a disc's ink, but it is hollow.
    const full = inkOf(data, middle, ground);
    if (!colored && (full < LEAST_INK || isHollow(image2d, ground, { left, right, top, bottom, full }))) continue;
    found[colored ? 'colored' : 'gray'].push({ diameter: diameter / scale, color });
  }
  return found;
}

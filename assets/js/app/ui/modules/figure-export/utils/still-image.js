/**
 * @fileoverview A still the viewer draws for a figure (the smoke cloud, the
 * images of a tissue) as an image a canvas takes.
 *
 * @module ui/modules/figure-export/utils/still-image
 */

/**
 * A still's bytes as an image: rows from the top, and straight colour, as
 * `ImageData` holds it. Over a paper every pixel is opaque.
 *
 * @param {Uint8Array} still - `width` × `height` RGBA pixels, premultiplied, rows from the bottom
 * @param {number} width
 * @param {number} height
 * @param {boolean} opaque
 * @returns {ImageData}
 */
export function stillImage(still, width, height, opaque) {
  const image = new ImageData(width, height);
  const out = image.data;
  const rowBytes = width * 4;
  for (let row = 0; row < height; row++) {
    const from = (height - 1 - row) * rowBytes;
    out.set(still.subarray(from, from + rowBytes), row * rowBytes);
  }
  for (let at = 0; at < out.length; at += 4) {
    const alpha = opaque ? 255 : out[at + 3];
    out[at + 3] = alpha;
    if (alpha === 0 || alpha === 255) continue;
    for (let channel = 0; channel < 3; channel++) {
      out[at + channel] = Math.round((out[at + channel] * 255) / alpha);
    }
  }
  return image;
}

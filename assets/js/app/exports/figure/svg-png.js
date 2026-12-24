/**
 * @fileoverview An SVG made a PNG by the browser, for a plot's file and the
 * figure page's.
 *
 * As Plotly's own `svgToImg` makes it (a canvas of the PNG's pixels, read
 * back frequently, the SVG drawn over it whole, encoded as a PNG by the
 * canvas's own encoder), with the SVG loaded from a data URL, the way Plotly
 * loads it in Safari. Plotly loads it from a Blob URL in other engines, and
 * Firefox parses an SVG image from a Blob URL on the page's thread, past a
 * frame for a plot carrying a point layer's PNG (developer doc 40, a plot's
 * picture). One way, every engine. The PNG is taken as a Blob (`toBlob`): the
 * bytes Plotly's data URL holds, with no base64 text made and read back, and
 * encoded off the page's thread where the engine can.
 *
 * @module app/exports/figure/svg-png
 */

/**
 * @param {string} svg
 * @param {{width: number, height: number}} pixels - The PNG's
 * @returns {Promise<Blob>} The PNG
 */
export async function pngOfSvg(svg, { width, height }) {
  const image = new Image();
  const loaded = new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = () => reject(new Error('The figure\'s SVG did not load as an image'));
  });
  image.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  await loaded;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d', { willReadFrequently: true }).drawImage(image, 0, 0, width, height);
  return new Promise((resolve, reject) => {
    canvas.toBlob(png => (png === null ? reject(new Error('The figure did not encode as a PNG')) : resolve(png)), 'image/png');
  });
}

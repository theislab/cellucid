/**
 * @fileoverview A run of text the PDF's fonts have no glyphs for, drawn by
 * the browser in the fonts of the machine it runs on.
 *
 * @module app/exports/figure/pdf/run-picture
 */

/** Pixels an em of the run is drawn in: 1,800 an inch where the text is 7 pt. */
const EM = 176;
/** The widest picture every engine draws. */
const WIDEST = 16_384;
/** What the run is drawn in: the family the figure names, then whatever the machine has for the characters. */
const FAMILIES = Object.freeze({ sans: 'Arial, Helvetica, sans-serif', serif: '"Times New Roman", Times, serif' });

/**
 * @param {string} run
 * @param {import('./pdf-text.js').FaceName} face
 * @returns {import('./pdf-text.js').DrawnRun}
 */
export function pictureOfRun(run, face) {
  const [family, weight = 'normal'] = face.split('-');
  const canvas = new OffscreenCanvas(1, 1);
  const context = /** @type {OffscreenCanvasRenderingContext2D} */ (canvas.getContext('2d', { willReadFrequently: true }));
  const measured = size => {
    context.font = `${weight} ${size}px ${FAMILIES[family]}`;
    const { width, actualBoundingBoxLeft: left, actualBoundingBoxRight: right, actualBoundingBoxAscent: up, actualBoundingBoxDescent: down } = context.measureText(run);
    // A pixel more on every side, for the edges a rasterizer softens.
    return { width, left: Math.ceil(left) + 1, up: Math.ceil(up) + 1, across: Math.ceil(left) + Math.ceil(right) + 2, high: Math.ceil(up) + Math.ceil(down) + 2 };
  };
  let size = EM;
  let box = measured(size);
  if (box.across > WIDEST) {
    size = Math.floor((EM * WIDEST) / box.across);
    box = measured(size);
  }
  const [width, height] = [Math.max(1, box.across), Math.max(1, box.high)];
  canvas.width = width;
  canvas.height = height;
  measured(size);
  context.fillText(run, box.left, box.up);
  const { data } = context.getImageData(0, 0, width, height);
  const opacity = new Uint8Array(width * height);
  const colors = new Uint8Array(width * height * 3);
  // Drawn in black, a run that is not black has colors of its own: an emoji.
  let colored = false;
  for (let i = 0; i < opacity.length; i += 1) {
    opacity[i] = data[i * 4 + 3];
    for (let channel = 0; channel < 3; channel += 1) {
      colors[i * 3 + channel] = data[i * 4 + channel];
      if (data[i * 4 + channel] !== 0) colored = true;
    }
  }
  return {
    width: box.width / size,
    box: { left: -box.left / size, top: -box.up / size, width: width / size, height: height / size },
    picture: { width, height, opacity, colors: colored ? colors : null },
  };
}

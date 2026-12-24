/**
 * @fileoverview The images of a tissue in a figure: the photograph of each
 * section, under the cells, as the screen draws it
 * (`rendering/tissue-images.js`).
 *
 * The figure carries the images a view shows with the function that draws
 * them (`figureTissueImagesOf`), since the viewer's own graphics context
 * holds them. They are drawn at the plot's pixels, each part from the stored
 * size that suits them, so a figure of a high DPI reads a finer picture than
 * the screen did. An SVG holds them as an image under its shapes.
 *
 * @module ui/modules/figure-export/components/tissue-image-figure
 */

import { drawnWithGraphics } from '../../../../../rendering/graphics-return.js';
import { ContractError } from '../../../../../utils/errors.js';
import { paneNdcTransform } from '../utils/plot-fit.js';
import { stillImage } from '../utils/still-image.js';

/**
 * The images a view shows, as a figure carries them (`data.tissueImages`).
 *
 * @typedef {Readonly<{
 *   strength: number,
 *   maxSide: number,
 *   tone: readonly [number, number, number]|null,
 *   draw: (still: {mvpMatrix: ArrayLike<number>, ndcTransform: number[], width: number, height: number, signal: AbortSignal|null}) => Promise<Uint8Array>,
 * }>} FigureTissueImages
 *   `strength`: how strong they are drawn, 0 to 1; `maxSide`: the most pixels
 *   a still is wide or high on this device; `tone`: their typical color
 *   under the cells (`rendering/tissue-tone.js`), that the gray of the cells
 *   with no value is made from; `draw`: the still (`viewer.drawTissueStill`)
 */

const TISSUE_IMAGE_KEYS = Object.freeze(['draw', 'maxSide', 'strength', 'tone']);

/**
 * The images under a view's cells now, as a figure carries them; null when
 * it shows none.
 *
 * @param {object} viewer
 * @param {string} viewId
 * @returns {FigureTissueImages|null}
 */
export function figureTissueImagesOf(viewer, viewId) {
  const presented = viewer.getPresentedTissueImages(viewId);
  if (presented === null) return null;
  const { shown, maxSide, tone } = presented;
  return Object.freeze({ strength: shown.strength, maxSide, tone, draw: still => viewer.drawTissueStill(shown, still) });
}

/**
 * Whether `images` is null or a tissue's images as a figure carries them
 * (`FigureTissueImages`); throws naming `context` when it is neither.
 *
 * @param {unknown} images
 * @param {string} context
 */
export function assertFigureTissueImages(images, context) {
  if (images === null) return;
  if (typeof images !== 'object' || Object.keys(images).sort().join(',') !== TISSUE_IMAGE_KEYS.join(',')
    || !(images.strength > 0 && images.strength <= 1) || !Number.isSafeInteger(images.maxSide) || images.maxSide < 1 || typeof images.draw !== 'function'
    || !(images.tone === null || (images.tone.length === 3 && images.tone.every(channel => channel >= 0 && channel <= 1)))) {
    throw new ContractError('figure-tissue-images', `${context} must be null or exactly {draw, maxSide, strength, tone}.`);
  }
}

/**
 * The images on a plot's pixels: `deviceWidth` × `deviceHeight`, or, past
 * the largest target the GPU makes, as near them as it goes, to be scaled up
 * by whoever places it (`exact` false). The viewer's own graphics draw them:
 * reset by the browser meanwhile, they are drawn again once it gives them
 * back, the same images at the same places.
 *
 * @param {object} options
 * @param {FigureTissueImages} options.images
 * @param {{mvpMatrix: ArrayLike<number>}} options.renderState - the view's
 * @param {import('../utils/plot-fit.js').FigureSource} options.source - what of the pane the plot shows
 * @param {number} options.deviceWidth
 * @param {number} options.deviceHeight
 * @param {AbortSignal|null} options.signal
 * @returns {Promise<{raster: ImageBitmap, exact: boolean}>} the caller closes the raster
 */
export async function drawPlotTissueImages({ images, renderState, source, deviceWidth, deviceHeight, signal }) {
  const scale = Math.min(1, images.maxSide / Math.max(deviceWidth, deviceHeight));
  const width = Math.max(1, Math.floor(deviceWidth * scale));
  const height = Math.max(1, Math.floor(deviceHeight * scale));
  const still = await drawnWithGraphics(
    () => images.draw({ mvpMatrix: renderState.mvpMatrix, ndcTransform: paneNdcTransform(source), width, height, signal }),
    signal
  );
  return { raster: await createImageBitmap(stillImage(still, width, height, false)), exact: scale === 1 };
}

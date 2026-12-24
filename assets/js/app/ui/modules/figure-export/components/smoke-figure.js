/**
 * @fileoverview The volumetric smoke cloud of a figure: the cloud a view
 * shows, drawn as the screen draws it (`rendering/smoke-cloud/`).
 *
 * In the Smoke render mode a view shows its backdrop, its grid and one
 * cloud: a density of its visible cells in their colours, marched on the
 * GPU. It draws no points, connectivity edges, highlight rings, centroid
 * points, vector field or PAGA graph, so a figure of it holds none of them
 * either (the engine's snapshot, `getViewSnapshot`); the colour legend, the
 * axes, the centroid labels and the figure's own annotations stay.
 *
 * - **The capture** (`figureSmokeOf`, in the engine's atomic snapshot): the
 *   camera, the procedural time and the settings of the cloud on screen, held
 *   by the viewer, which alone can draw it (its volume is a texture of the
 *   page's own context). The figure carries the drawing as a function.
 * - **The drawing** (`drawPlotSmoke`, through `requestPlotPoints`, in place
 *   of the point pass): the viewer marches the same cloud at the plot's
 *   pixels (`viewer.drawSmokeStill`), over the figure's paper where nothing
 *   lies beneath it, else over nothing. The PNG, the Hybrid strategy and
 *   the preview draw it; a strategy that writes circles cannot
 *   (`app/exports/figure/vector-fidelity.js`).
 * - **The cloud changes** while a figure of it is made: it is not copied, so
 *   what is there to be drawn is another cloud, or, the graphics reset, none
 *   yet. The figure is then taken again, whole, of the views as they are now
 *   (`whileSmokeHolds`).
 *
 * @module ui/modules/figure-export/components/smoke-figure
 */

import { drawnWithGraphics } from '../../../../../rendering/graphics-return.js';
import { ContractError } from '../../../../../utils/errors.js';
import { paneNdcTransform } from '../utils/plot-fit.js';
import { stillImage } from '../utils/still-image.js';

/**
 * The cloud a view shows, as a figure carries it (`data.smoke`).
 *
 * @typedef {Readonly<{
 *   maxSide: number,
 *   draw: (still: {width: number, height: number, ndcTransform: number[], paper: ArrayLike<number>|null}) => Uint8Array,
 * }>} FigureSmoke
 *   `maxSide`: the most pixels a still is wide or high on this device;
 *   `draw`: the still, RGBA bytes with rows from the bottom
 *   (`viewer.drawSmokeStill`)
 */

const SMOKE_KEYS = Object.freeze(['draw', 'maxSide']);

/**
 * The cloud the view on screen shows now, as a figure carries it; null when
 * it shows its cells as points.
 *
 * @param {object} viewer
 * @returns {FigureSmoke|null}
 */
export function figureSmokeOf(viewer) {
  const smoke = viewer.getPresentedSmoke();
  if (smoke === null) return null;
  return Object.freeze({
    maxSide: smoke.maxSide,
    draw: still => viewer.drawSmokeStill({ smoke, ...still }),
  });
}

/**
 * Whether `smoke` is null or a cloud as a figure carries it (`FigureSmoke`);
 * throws naming `context` when it is neither.
 *
 * @param {unknown} smoke
 * @param {string} context
 */
export function assertFigureSmoke(smoke, context) {
  if (smoke === null) return;
  if (typeof smoke !== 'object' || Object.keys(smoke).sort().join(',') !== SMOKE_KEYS.join(',')
    || !Number.isSafeInteger(smoke.maxSide) || smoke.maxSide < 1 || typeof smoke.draw !== 'function') {
    throw new ContractError('figure-smoke', `${context} must be null or exactly {draw, maxSide}.`);
  }
}

/**
 * Whether a drawing failed because the cloud it was to draw is no longer
 * there: changed since, or not yet made again after a reset of the graphics.
 *
 * @param {any} error
 */
export const isSmokeGone = error => error?.code === 'smoke-still-outdated' || error?.code === 'smoke-not-ready';

/**
 * What `take` makes of the views in one go, taken again when the cloud it
 * draws is no longer the one it took.
 *
 * @template T
 * @param {() => Promise<T>} take
 * @returns {Promise<T>}
 */
export async function whileSmokeHolds(take) {
  for (;;) {
    try {
      return await take();
    } catch (error) {
      if (!isSmokeGone(error)) throw error;
    }
  }
}

/**
 * The cloud on a plot's pixels: `deviceWidth` × `deviceHeight`, or, past the
 * largest target the GPU makes, as near them as it goes, to be scaled up by
 * whoever places it (`exact` false).
 *
 * @param {object} options
 * @param {FigureSmoke} options.smoke
 * @param {import('../utils/plot-fit.js').FigureSource} options.source - what of the pane the plot shows
 * @param {number} options.deviceWidth
 * @param {number} options.deviceHeight
 * @param {ArrayLike<number>|null} options.paper - what lies beneath (`pointPassPaper`)
 * @param {AbortSignal|null} options.signal
 * @returns {Promise<{raster: ImageBitmap, exact: boolean}>} the caller closes the raster
 */
export async function drawPlotSmoke({ smoke, source, deviceWidth, deviceHeight, paper, signal }) {
  const scale = Math.min(1, smoke.maxSide / Math.max(deviceWidth, deviceHeight));
  const width = Math.max(1, Math.floor(deviceWidth * scale));
  const height = Math.max(1, Math.floor(deviceHeight * scale));
  const still = await drawnWithGraphics(() => smoke.draw({ width, height, ndcTransform: paneNdcTransform(source), paper }), signal);
  const raster = await createImageBitmap(stillImage(still, width, height, paper !== null));
  return { raster, exact: scale === 1 };
}

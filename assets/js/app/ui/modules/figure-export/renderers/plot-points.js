/**
 * @fileoverview A plot's points as every drawer of a figure draws them: the
 * one point pass (`rasterizePoints`, in the export's worker or on the page).
 * The PNG, the Hybrid SVG and the preview's density ink ask for a plot's
 * points through `requestPlotPoints`, so a plot of the same view at the same
 * pixels is the same pixels in each; where it lands and its frame are
 * `plot-panel.js`.
 *
 * @module ui/modules/figure-export/renderers/plot-points
 */

import { figureSourceRect, planPlotRaster, sourceRect01 } from '../utils/plot-fit.js';
import { openFigureExportWorkerSession, pointPassPaper, pointRasterArgs } from '../utils/figure-export-worker-client.js';
import { scalePointDiameterToRaster } from '../utils/point-size.js';
import { figurePointLayersOf } from '../utils/lod-membership.js';
import { throwIfFigureExportAborted } from '../figure-export-contract.js';
import { rgb01OfHex } from '../../../../../utils/hex-color.js';

/**
 * The render state a view's points are drawn with in a figure: the view's,
 * with the figure's own paper as the background and the fog's colour where
 * the figure has one of its own (white or a custom colour). The viewer's
 * background and a transparent figure keep the view's.
 *
 * @param {object} renderState - a view's render state, as the payload holds it
 * @param {string} background - the figure's background choice
 * @param {string} backgroundColor - the figure's background as `#rrggbb`
 * @returns {object}
 */
export function figurePaperRenderState(renderState, background, backgroundColor) {
  if (background === 'viewer' || background === 'transparent') return renderState;
  const rgb = rgb01OfHex(backgroundColor);
  if (rgb === null) {
    throw new TypeError('A figure\'s background colour must be an exact #rrggbb colour.');
  }
  return { ...renderState, fogColor: new Float32Array(rgb), bgColor: new Float32Array(rgb) };
}

/**
 * Whether a view's data holds centroid points a figure can draw: positions
 * and one colour each.
 *
 * @param {object} data - a payload view's `data`
 */
function hasCentroidPoints(data) {
  return data.centroidPositions instanceof Float32Array
    && data.centroidPositions.length > 0
    && data.centroidColors instanceof Uint8Array
    && data.centroidColors.length === (data.centroidPositions.length / 3) * 4;
}

/**
 * A plot's points drawn by the one point pass, at `deviceWidth` ×
 * `deviceHeight` pixels: the view's source (the pane, or the framing crop)
 * fills them (`planPlotRaster`), with the view's look, its draw order, its
 * cells not read, the highlighted cells and, where asked, the centroids as
 * points, over the figure's paper where nothing lies beneath the points
 * (`pointPassPaper`).
 *
 * @param {ReturnType<typeof import('../utils/figure-export-worker-client.js').openFigureExportWorkerSession>} session
 * @param {object} options
 * @param {object} options.view - a payload view (`renderState`, `data`, `scientificState`)
 * @param {number} options.deviceWidth - the plot's width in the drawing's pixels
 * @param {number} options.deviceHeight
 * @param {number} options.zoomLimit - the largest zoom the GPU's sprites allow (`spriteZoomLimit`, asked once
 *   of the session for every plot it draws)
 * @param {object|null} options.crop - the framing crop, or null for the pane
 * @param {string} options.background - the figure's background choice
 * @param {string} options.backgroundColor - its colour, `#rrggbb`
 * @param {object|null} options.referenceGrid - the reference layer drawn beneath, or null
 * @param {Uint8Array|null} options.highlightArray
 * @param {boolean} options.emphasizeSelection
 * @param {number} options.selectionMutedOpacity
 * @param {boolean} options.includeCentroidPoints - the centroids are drawn as points
 * @param {AbortSignal|null} [options.signal]
 * @returns {Promise<{raster: ImageBitmap, exact: boolean, centroidPointsRasterized: boolean}>} `exact`: the
 *   raster is the plot's pixels one to one; false only when the view is zoomed past the GPU's sprite range and
 *   the raster is drawn at a smaller size, to be scaled up to the plot (`planPlotRaster`). The caller closes the
 *   raster.
 */
export async function requestPlotPoints(session, {
  view,
  deviceWidth,
  deviceHeight,
  zoomLimit,
  crop,
  background,
  backgroundColor,
  referenceGrid,
  highlightArray,
  emphasizeSelection,
  selectionMutedOpacity,
  includeCentroidPoints,
  signal = null,
}) {
  const { data, scientificState } = view;
  const renderState = figurePaperRenderState(view.renderState, background, backgroundColor);
  const source = figureSourceRect({ renderState, crop });
  const plan = planPlotRaster({ source, deviceWidth, deviceHeight, zoomLimit });
  const centroidPointsRasterized = includeCentroidPoints && hasCentroidPoints(data);
  const raster = await session.request('rasterizePoints', pointRasterArgs(session, {
    positions: data.positions,
    dimension: scientificState.dimensionLevel,
    colors: data.colors,
    transparency: data.transparency,
    renderState,
    lodMembership: scientificState.lodMembership,
    // The order the pane draws at full detail (a reduced level draws a
    // prefix of it, `lodMembership.indices`).
    drawOrder: scientificState.drawOrder,
    outputWidthPx: plan.width,
    outputHeightPx: plan.height,
    viewRect01: sourceRect01(source),
    pointSizePx: scalePointDiameterToRaster(renderState.pointSize * scientificState.lodSizeMultiplier, plan.zoom),
    // The viewer draws centroids four times the base point size, without
    // the level of detail's multiplier.
    overlayPoints: centroidPointsRasterized
      ? {
        positions: data.centroidPositions,
        colors: data.centroidColors,
        pointSizePx: scalePointDiameterToRaster(renderState.pointSize * 4, plan.zoom),
      }
      : null,
    highlightArray,
    emphasizeSelection,
    selectionMutedOpacity,
    pointLayers: figurePointLayersOf(data.colors, scientificState.pointLayers, renderState.bgColor),
    paper: pointPassPaper({ renderState, background, referenceGrid }),
  }));
  try {
    throwIfFigureExportAborted(signal);
  } catch (error) {
    raster.close();
    throw error;
  }
  return { raster, exact: plan.exact, centroidPointsRasterized };
}

/**
 * A plot's points (`requestPlotPoints`) drawn in a session of their own:
 * one view's points outside a figure's render (the preview's).
 *
 * @param {Omit<Parameters<typeof requestPlotPoints>[1], 'zoomLimit'>} options
 * @returns {ReturnType<typeof requestPlotPoints>}
 */
export async function requestPlotPointsAlone(options) {
  const session = openFigureExportWorkerSession({ signal: options.signal ?? null });
  try {
    const zoomLimit = await session.request('spriteZoomLimit', {});
    throwIfFigureExportAborted(options.signal ?? null);
    return await requestPlotPoints(session, { ...options, zoomLimit });
  } finally {
    session.close();
  }
}

/**
 * @fileoverview A plot's points as every drawer of a figure draws them: the
 * one point pass (`rasterizePoints`, in the export's worker or on the page),
 * or the viewer's smoke cloud for a view that shows it in place of its points
 * (`components/smoke-figure.js`). The PNG, the Hybrid SVG and the preview of
 * the density ink and the cloud ask for a plot's points through
 * `requestPlotPoints`, so a plot of the same view at the same pixels is the
 * same pixels in each; where it lands and its frame are `plot-panel.js`.
 *
 * @module ui/modules/figure-export/renderers/plot-points
 */

import { figureSourceRect, planPlotRaster, sourceRect01, spriteZoomLimit } from '../utils/plot-fit.js';
import { openFigureExportWorkerSession, pointPassPaper, pointRasterArgs } from '../utils/figure-export-worker-client.js';
import { centroidPointSize, scalePointDiameterToRaster } from '../utils/point-size.js';
import { groundUnderCells } from '../../../../../rendering/read-cell-layer.js';
import { figurePointLayersOf } from '../utils/drawn-cells.js';
import { throwIfFigureExportAborted } from '../figure-export-contract.js';
import { figurePaperRenderState } from '../utils/figure-ink.js';
import { rasterEdgesOf } from '../components/connectivity-figure.js';
import { drawPlotSmoke } from '../components/smoke-figure.js';
import { closePlotPoints } from './plot-panel.js';

/** @typedef {import('./plot-panel.js').PlotPoints} PlotPoints */

/**
 * Whether a view's data holds centroid points a figure can draw: positions
 * and one colour each.
 *
 * @param {object} data - a payload view's `data`
 */
export function hasCentroidPoints(data) {
  return data.centroidPositions instanceof Float32Array
    && data.centroidPositions.length > 0
    && data.centroidColors instanceof Uint8Array
    && data.centroidColors.length === (data.centroidPositions.length / 3) * 4;
}

/**
 * A plot's points drawn by the one point pass, at `deviceWidth` ×
 * `deviceHeight` pixels: the view's source (the pane, or the framing crop)
 * fills them (`planPlotRaster`), with the view's look, its draw order, its
 * cells not read, the highlighted cells, the connectivity edges it draws and,
 * where asked, the centroids as points, over the figure's paper where nothing
 * lies beneath the points (`pointPassPaper`). They come as one raster, or
 * as two where the page draws a layer between them (`pageLayers`). A view that
 * shows the smoke cloud is drawn as the cloud alone.
 *
 * @param {ReturnType<typeof import('../utils/figure-export-worker-client.js').openFigureExportWorkerSession>|null} session
 *   null only for a view that shows the smoke cloud, which the viewer draws
 * @param {object} options
 * @param {object} options.view - a payload view (`renderState`, `data`, `scientificState`)
 * @param {number} options.deviceWidth - the plot's width in the drawing's pixels
 * @param {number} options.deviceHeight
 * @param {number|null} options.gpuPointSizeMax - the largest point the export's GPU draws (`gpuPointSizeMax`,
 *   asked once of the session for every plot it draws): with the pane's cap it bounds the raster's zoom
 *   (`spriteZoomLimit`); unread for the smoke cloud
 * @param {object|null} options.crop - the framing crop, or null for the pane
 * @param {string} options.background - the figure's background choice
 * @param {string} options.backgroundColor - its colour, `#rrggbb`
 * @param {object|null} options.referenceGrid - the reference layer drawn beneath, or null
 * @param {Uint8Array|null} options.highlightArray
 * @param {boolean} options.emphasizeSelection
 * @param {number} options.selectionMutedOpacity
 * @param {boolean} options.includeCentroidPoints - the centroids are drawn as points
 * @param {ReadonlyArray<import('../../../../../rendering/pane-layers.js').FigureLayer>} options.pageLayers - the layers the drawer draws over this plot itself
 *   (`pageLayersOf`)
 * @param {AbortSignal|null} [options.signal]
 * @returns {Promise<PlotPoints>} The caller closes the rasters (`closePlotPoints`).
 */
export async function requestPlotPoints(session, {
  view,
  deviceWidth,
  deviceHeight,
  gpuPointSizeMax,
  crop,
  background,
  backgroundColor,
  referenceGrid,
  highlightArray,
  emphasizeSelection,
  selectionMutedOpacity,
  includeCentroidPoints,
  pageLayers,
  signal = null,
}) {
  const { data, scientificState } = view;
  const renderState = figurePaperRenderState(view.renderState, background, backgroundColor);
  const source = figureSourceRect({ renderState, crop });
  const paper = data.tissueImages === null ? pointPassPaper({ renderState, background, referenceGrid }) : null;
  if (data.smoke !== null) {
    const { raster, exact } = await drawPlotSmoke({ smoke: data.smoke, source, deviceWidth, deviceHeight, paper, signal });
    return unlessAborted({ rasters: [{ layer: 'cells', raster }], exact }, signal);
  }
  const zoomLimit = spriteZoomLimit(gpuPointSizeMax, renderState.pointSizeMax);
  const plan = planPlotRaster({ source, deviceWidth, deviceHeight, zoomLimit });
  const rasters = await session.request('rasterizePoints', pointRasterArgs(session, {
    positions: data.positions,
    dimension: scientificState.dimensionLevel,
    colors: data.colors,
    transparency: data.transparency,
    renderState,
    // The order the pane draws its cells in.
    drawOrder: scientificState.drawOrder,
    outputWidthPx: plan.width,
    outputHeightPx: plan.height,
    viewRect01: sourceRect01(source),
    pointSizePx: scalePointDiameterToRaster(renderState.pointSize, plan.zoom),
    overlayPoints: includeCentroidPoints && hasCentroidPoints(data)
      ? {
        positions: data.centroidPositions,
        colors: data.centroidColors,
        pointSizePx: scalePointDiameterToRaster(centroidPointSize(renderState), plan.zoom),
      }
      : null,
    highlightArray,
    edges: rasterEdgesOf(data.edges),
    emphasizeSelection,
    selectionMutedOpacity,
    pointLayers: figurePointLayersOf(data.colors, scientificState.readScale, groundUnderCells(renderState.bgColor, data.tissueImages)),
    paper,
    pageLayers,
  }));
  return unlessAborted({ rasters, exact: plan.exact }, signal);
}

/** `points`, or their rasters closed and the abort thrown once the export was stopped. */
function unlessAborted(points, signal) {
  try {
    throwIfFigureExportAborted(signal);
  } catch (error) {
    closePlotPoints(points);
    throw error;
  }
  return points;
}

/**
 * A plot's points (`requestPlotPoints`) drawn in a session of their own:
 * one view's points outside a figure's render (the preview's). The smoke
 * cloud needs no session, the viewer draws it: it is drawn in this same turn,
 * before a setting can change what the view was read with.
 *
 * @param {Omit<Parameters<typeof requestPlotPoints>[1], 'gpuPointSizeMax'>} options
 * @returns {ReturnType<typeof requestPlotPoints>}
 */
export async function requestPlotPointsAlone(options) {
  if (options.view.data.smoke !== null) return requestPlotPoints(null, { ...options, gpuPointSizeMax: null });
  const session = openFigureExportWorkerSession({ signal: options.signal ?? null });
  try {
    const gpuPointSizeMax = await session.request('gpuPointSizeMax', {});
    throwIfFigureExportAborted(options.signal ?? null);
    return await requestPlotPoints(session, { ...options, gpuPointSizeMax });
  } finally {
    session.close();
  }
}

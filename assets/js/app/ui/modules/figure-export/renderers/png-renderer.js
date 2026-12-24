/**
 * @fileoverview PNG renderer for figure export.
 *
 * PURPOSE:
 * Renders publication-quality PNG figures with the same 3D-shaded appearance
 * as the interactive viewer. Supports single-view and multi-view grid layouts.
 *
 * ARCHITECTURE:
 * - Uses Canvas2D surface for layout, background, frame, title, axes, legend
 * - The figure-export worker draws the points with the WebGL2 rasterizer
 *   (preserves 3D sphere shading with lighting/fog; on the page where a
 *   worker has no WebGL2), computes the axis bounds, and encodes the composed
 *   frame; the page composes
 * - Fails visibly if the exact WebGL2 point pass cannot be produced
 *
 * LAYOUT SYSTEM (IMPORTANT):
 * Every rectangle comes from `utils/layout.js`. A plot takes its view's
 * aspect (or the framing crop's) and the view fills it: never letterboxed.
 * The Figure Export panel's size is the figure's (sizeOf "figure"):
 * payload.width in figure pixels (1/96 inch, from the panel's millimetres,
 * `app/exports/figure/figure-size.js`) and payload.height, or null for its own
 * (`fillSingleViewFigure`, `fillGridFigure`).
 * A picture's is the box of its plots (sizeOf "plot"): for a single view the PLOT's bounding box, the plot the largest rectangle of the
 * view's aspect inside it, and the PNG EXPANDED to hold legend, axes, and
 * title around it; for a grid the figure's size, grown where its legends or
 * a readable panel need more (`computeGridFigureLayout`). A legend is as large
 * as its entries need; a figure larger than the browser's canvas can draw is
 * refused before rendering (`utils/figure-canvas.js`), never cut.
 *
 * DPI SCALING:
 * - DPI affects pixel density, not the logical layout
 * - A 1200x900 plot at 300 DPI produces a 3750x2812 pixel PNG
 * - All layout calculations use logical coordinates, then scaled for output
 *
 * POINT RENDERING:
 * WebGL2 reproduces the active viewer shader; annotations use Canvas2D.
 *
 * MAIN THREAD:
 * Every per-cell pass (bounds, packing, the GL point pass) and the PNG encode
 * run in the worker (`utils/figure-export-worker.js`); the composed canvas
 * crosses as its pixels (`pagePixelsInBands`) and is encoded with
 * `OffscreenCanvas.convertToBlob`, the same encoder `toBlob` uses.
 *
 * METADATA:
 * PNG files include UTF-8 iTXt chunks with dataset info, export timestamp,
 * and JSON-encoded metadata for programmatic access.
 *
 * @module ui/modules/figure-export/renderers/png-renderer
 */

import { FIGURE_LAYERS } from '../../../../../rendering/pane-layers.js';
import { drawCanvasAxes } from '../components/axes-builder.js';
import { figureDrawsBackdropLook, renderBackdropLookForPlot } from '../components/backdrop-look-export.js';
import { drawCanvasCentroidLabels } from '../components/centroid-overlay.js';
import { drawCanvasLegend } from '../components/legend-builder.js';
import { drawCanvasScaleBar } from '../components/scale-bar.js';
import { drawCanvasOrientationIndicator } from '../components/orientation-indicator.js';
import { drawCanvasPagaOf } from '../components/paga-figure.js';
import { drawPlotTissueImages } from '../components/tissue-image-figure.js';
import { buildReferenceGridModel, drawCanvasReferenceGrid } from '../components/reference-grid.js';
import { drawCanvasVectorFieldOf } from '../components/vector-field-figure.js';
import { assertFigureExportPayload, throwIfFigureExportAborted } from '../figure-export-contract.js';
import { browserDrawsCanvas, createFigureCanvas } from '../utils/figure-canvas.js';
import {
  openFigureExportWorkerSession,
  pagePixelsInBands,
  requestDrawnCells,
  requestPngEncoding,
} from '../utils/figure-export-worker-client.js';
import {
  buildProvenanceDescription,
  buildProvenanceJson,
  readProvenanceSourceFile,
  readProvenanceViews,
  unanimousFieldKey,
} from '../utils/figure-provenance.js';
import { computeFigureLayout } from '../utils/layout.js';
import { figureSourceRect } from '../utils/plot-fit.js';
import { drawCanvasSelectionBadge } from '../utils/selection-badge.js';
import { figurePlotsOf, figureStyleOf, sharedFigureLegend } from './figure-plots.js';
import {
  closePlotPoints,
  drawCanvasPlotFrame,
  drawPlotPoints,
  drawRasterAtDevicePixels,
  pageLayersOf,
  plotRasterAt,
  snapPlotRectToDevicePixels,
} from './plot-panel.js';
import { requestPlotPoints } from './plot-points.js';

	/**
	 * The exact UTF-8 `iTXt` chunk map embedded into the exported PNG.
	 *
	 * Exported because it is the PNG's provenance claim: it can then be checked
	 * against the SVG's, which is the only way to know the two formats of one
	 * export say the same thing.
	 *
	 * @param {any} meta
	 * @param {any} payload
	 * @returns {Record<string, string>}
	 */
	export function buildPngTextMetadata(meta, payload) {
	  const dataset = meta?.datasetName || meta?.datasetId || '';
	  const exportedAt = String(meta?.exportedAt || new Date().toISOString());
	  const website = 'https://cellucid.com';

	  const sourceFile = readProvenanceSourceFile(meta);

	  // Every exported panel is described; `Color Field` is only claimed when all
	  // of them really carry the same field.
	  const description = buildProvenanceDescription(meta);
	  const colorField = unanimousFieldKey(readProvenanceViews(meta));
	  const comment = buildProvenanceJson(meta, payload, 'png');

	  return {
	    Software: 'Cellucid (cellucid.com)',
	    Website: website,
	    'Creation Time': exportedAt,
	    ...(dataset ? { Dataset: String(dataset) } : {}),
	    ...(meta?.datasetId ? { 'Dataset ID': String(meta.datasetId) } : {}),
	    ...(colorField ? { 'Color Field': colorField } : {}),
	    ...(sourceFile ? { 'Source File': String(sourceFile) } : {}),
	    ...(description ? { Description: String(description) } : {}),
	    ...(comment ? { Comment: String(comment) } : {}),
	  };
	}

/** Draw `draw()` cut to `rect`, or uncut without one. */
function drawClipped(ctx, rect, draw) {
  if (rect === null) {
    draw();
    return;
  }
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.width, rect.height);
  ctx.clip();
  draw();
  ctx.restore();
}

/** One line of text in the figure's font. */
function drawText(ctx, text, { x, y, sizePx, fontFamily, color, align = 'left', baseline = 'alphabetic' }) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.font = `${sizePx}px ${fontFamily}`;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.fillText(text, x, y);
  ctx.restore();
}

/** A legend (`FigureLegend`). */
function drawPngLegend(ctx, { legendRect, legendPlan, model }, style) {
  drawCanvasLegend({
    ctx,
    legendRect,
    legendPlan,
    model,
    fontFamily: style.fontFamily,
    backgroundFill: style.legendFill,
    ink: style.ink,
  });
}

/**
 * Everything a plot's drawing waits for, gathered before the first draw:
 * whether it draws a cell and its point frame from the worker, and its
 * backdrop look. The figure is then composed in one task, as one
 * uninterrupted run of canvas commands: a composition split across tasks is
 * flushed in pieces, and the browser rasterizes antialiased rules
 * differently in pieces than in one run.
 *
 * @param {ReturnType<typeof openFigureExportWorkerSession>} session
 * @param {CanvasRenderingContext2D} ctx - scaled to figure pixels
 * @param {import('./figure-plots.js').FigurePlot} plot
 * @param {{style: import('./figure-plots.js').FigureStyle, gpuPointSizeMax: number|null, signal: AbortSignal|null}} figure
 */
async function preparePlot(session, ctx, { view, dimension, plotRect }, { style, gpuPointSizeMax, signal }) {
  const { data, renderState } = view;
  const { crop, referenceGrid, referenceGridSurface } = style;
  const hasVisibleCells = await requestDrawnCells(session, {
    positions: data.positions,
    dimension,
    transparency: data.transparency,
    renderState,
    crop,
  });
  throwIfFigureExportAborted(signal);

  // The plot's device pixels: the look's raster and the points' are made at
  // exactly that size and copied one to one (`snapPlotRectToDevicePixels`).
  const deviceRect = snapPlotRectToDevicePixels(ctx, plotRect);
  let lookRaster = null;
  if (figureDrawsBackdropLook(referenceGrid, referenceGridSurface, renderState)) {
    lookRaster = await renderBackdropLookForPlot({
      renderState,
      plotRect,
      crop,
      width: deviceRect.width,
      height: deviceRect.height,
      signal,
    });
    throwIfFigureExportAborted(signal);
  }

  const points = await requestPlotPoints(session, {
    view,
    deviceWidth: deviceRect.width,
    deviceHeight: deviceRect.height,
    gpuPointSizeMax,
    crop,
    background: style.background,
    backgroundColor: style.backgroundColor,
    referenceGrid,
    highlightArray: style.highlightArray,
    emphasizeSelection: style.emphasizeSelection,
    selectionMutedOpacity: style.selectionMutedOpacity,
    includeCentroidPoints: data.centroidFlags.points,
    pageLayers: pageLayersOf(data),
    signal,
  });
  // Drawn last: what fails or is stopped before it leaves no raster behind.
  let tissue = null;
  if (data.tissueImages !== null) {
    try {
      tissue = await drawPlotTissueImages({
        images: data.tissueImages,
        renderState,
        source: figureSourceRect({ renderState, crop }),
        deviceWidth: deviceRect.width,
        deviceHeight: deviceRect.height,
        signal,
      });
    } catch (error) {
      closePlotPoints(points);
      throw error;
    }
  }
  return { hasVisibleCells, lookRaster, deviceRect, points, tissue };
}

/** Release what a plot was drawn from. */
function closePlotRasters({ points, tissue }) {
  closePlotPoints(points);
  tissue?.raster.close();
}

/**
 * One plot of the figure: what lies behind its cells, its layers from the
 * lowest to the highest (`FIGURE_LAYERS`), its frame, and what stands around
 * it, each part cut to its panel in a grid.
 *
 * @param {CanvasRenderingContext2D} ctx - scaled to figure pixels
 * @param {import('./figure-plots.js').FigurePlot} plot
 * @param {Awaited<ReturnType<typeof preparePlot>>} prepared
 * @param {{style: import('./figure-plots.js').FigureStyle}} figure
 */
function drawPngPlot(ctx, plot, { hasVisibleCells, lookRaster, deviceRect, points, tissue }, { style }) {
  const { view, dimension, plotRect, panelRect, orientation, badge, scaleBar } = plot;
  const { data, renderState } = view;
  const { background, backgroundColor, crop, fontFamily, fontSizePx, haloColor, ink } = style;

  /** @type {Record<import('../../../../../rendering/pane-layers.js').FigureLayer, () => void>} */
  const layers = {
    'tissue-image': () => {
      if (tissue !== null) drawPlotPoints(ctx, tissue.raster, deviceRect, tissue.exact);
    },
    // The point pass draws these three (`points`).
    cells: () => {},
    highlights: () => {},
    edges: () => {},
    // The vector field the view shows, as arrows on a grid.
    'vector-field': () => drawCanvasVectorFieldOf(ctx, {
      data, dimension, renderState, plotRect, crop, ink, fontFamily, fontSizePx, haloColor,
      // Its key is the legend's rows; only a figure without a legend draws it in the plot.
      inPlotKey: !plot.vectorKeyInLegend,
    }),
    paga: () => drawCanvasPagaOf(ctx, {
      data, renderState, plotRect, crop, background, backgroundColor, ink, fontFamily, fontSizePx,
      inPlotKey: !plot.pagaKeyInLegend,
    }),
    // Their points are in the point pass.
    centroids: () => drawCanvasCentroidLabels({
      ctx,
      labels: plot.centroidLabels.labels,
      fontFamily,
      labelFontSizePx: style.centroidLabelFontSizePx,
      labelColor: ink.text,
      haloColor,
    }),
  };
  drawClipped(ctx, plotRect, () => {
    drawCanvasReferenceGrid({
      ctx,
      model: buildReferenceGridModel({
        appearance: style.referenceGrid,
        renderState,
        plotRect,
        crop,
        surface: style.referenceGridSurface,
      }),
    });
    if (lookRaster !== null) drawRasterAtDevicePixels(ctx, lookRaster, deviceRect);
    for (const layer of FIGURE_LAYERS) {
      const raster = plotRasterAt(points, layer);
      if (raster !== null) drawPlotPoints(ctx, raster, deviceRect, points.exact);
      layers[layer]();
    }
  });
  drawCanvasPlotFrame(ctx, plotRect, ink.frame);

  // The annotations are drawn after the layers, so no cloud of cells covers them.
  if (scaleBar !== null) drawClipped(ctx, plotRect, () => drawCanvasScaleBar(ctx, scaleBar, { fontFamily, fontSizePx, color: ink.text, haloColor }));
  if (orientation !== null) drawClipped(ctx, panelRect, () => drawCanvasOrientationIndicator({ ctx, ...orientation, fontFamily, ink }));
  if (!hasVisibleCells) {
    drawClipped(ctx, plotRect, () => drawText(ctx, 'No visible cells', {
      x: plotRect.x + plotRect.width / 2,
      y: plotRect.y + plotRect.height / 2,
      sizePx: fontSizePx,
      fontFamily,
      color: ink.mutedText,
      align: 'center',
      baseline: 'middle',
    }));
  } else if (plot.axes !== null) {
    // The rulers of what the plot shows, as the layout planned them.
    drawClipped(ctx, panelRect, () => drawCanvasAxes({ ctx, plotRect, axes: plot.axes, fontFamily, color: ink.text }));
  }
  if (badge !== null) {
    drawClipped(ctx, panelRect, () => drawCanvasSelectionBadge(ctx, badge, fontFamily, fontSizePx, ink));
  }
  if (plot.legend !== null) drawClipped(ctx, panelRect, () => drawPngLegend(ctx, plot.legend, style));
  if (plot.label !== null) {
    const { text, x, y } = plot.label;
    drawClipped(ctx, panelRect, () => drawText(ctx, text, { x, y, sizePx: fontSizePx, fontFamily, color: ink.text }));
  }
}

/**
 * Render figure to PNG blob.
 *
 * IMPORTANT: payload.width is the width the figure fills (payload.height
 * null), or with payload.height a box: for a single view the desired PLOT
 * CONTENT size, for a grid the figure's size. The PNG is LARGER
 * where legend, axes, and title need it (see LAYOUT SYSTEM above), and is
 * refused, with one sentence, when the browser cannot draw a canvas that
 * large.
 *
 * @param {object} options
 * @param {any} options.payload
 * @param {AbortSignal|null} [options.signal]
 * @returns {Promise<Blob>}
 */
export async function renderFigureToPngBlob({ payload, signal = null }) {
  throwIfFigureExportAborted(signal);
  assertFigureExportPayload(payload);
  if (payload.format !== 'png') {
    throw new TypeError('PNG renderer requires payload.format exactly "png".');
  }
  const { dpi, meta, options } = payload;
  if (!Number.isInteger(dpi) || dpi < 72) {
    throw new TypeError('PNG export DPI must be an integer of at least 72');
  }
  const style = figureStyleOf(payload);
  // The SVG's own layout (`computeFigureLayout`): the figure's size, every
  // rectangle, each plot's axes and each legend's plan.
  const layout = computeFigureLayout(payload);
  const { totalWidth, totalHeight, titleRect, titleFontPx } = layout.single ?? layout.grid;
  const plots = figurePlotsOf(payload, layout, style);
  const sharedLegend = sharedFigureLegend(payload, layout);

  const scale = dpi / 96;
  const devicePixels = ({ single, grid }) => ({
    width: Math.max(1, Math.round((single ?? grid).totalWidth * scale)),
    height: Math.max(1, Math.round((single ?? grid).totalHeight * scale)),
  });

  // The browser's own canvas limit is the only limit on a figure's size: past
  // it the export is refused before anything is rendered, never cut.
  const canvas = createFigureCanvas({
    ...devicePixels(layout),
    legendCategoriesIfTooLarge: () => {
      if (!options.includeLegend) return null;
      const bare = devicePixels(computeFigureLayout(payload, { includeLegend: false }));
      if (!browserDrawsCanvas(bare.width, bare.height)) return null;
      const models = [sharedLegend, ...plots.map(plot => plot.legend)].map(legend => legend?.model ?? null);
      return Math.max(0, ...models.map(model => (model?.kind === 'category' ? model.categories.length : 0)));
    },
  });

  const ctx = /** @type {CanvasRenderingContext2D|null} */ (canvas.getContext('2d', { alpha: true }));
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  const session = openFigureExportWorkerSession({ signal });
  /** @type {Array<Awaited<ReturnType<typeof preparePlot>>>} */
  const prepared = [];
  try {
    // Read once from the export's GL context: every raster plan needs it.
    const gpuPointSizeMax = await session.request('gpuPointSizeMax', {});
    throwIfFigureExportAborted(signal);
    ctx.save();
    ctx.scale(scale, scale);

    for (const plot of plots) {
      prepared.push(await preparePlot(session, ctx, plot, { style, gpuPointSizeMax, signal }));
    }

    // ── The composition: one synchronous run of canvas commands. ──────────
    if (style.background !== 'transparent') {
      ctx.fillStyle = style.backgroundColor;
      ctx.fillRect(0, 0, totalWidth, totalHeight);
    }
    if (titleRect !== null) {
      drawText(ctx, payload.title.trim(), {
        x: titleRect.x + titleRect.width / 2,
        y: titleRect.y + titleFontPx,
        sizePx: titleFontPx,
        fontFamily: style.fontFamily,
        color: style.ink.text,
        align: 'center',
      });
    }
    plots.forEach((plot, index) => {
      drawPngPlot(ctx, plot, prepared[index], { style });
    });
    if (sharedLegend !== null) drawPngLegend(ctx, sharedLegend, style);
    ctx.restore();
    for (const each of prepared.splice(0)) closePlotRasters(each);

    // The composed figure crosses to the worker as its pixels, read in bands
    // of rows (`pagePixelsInBands`: no read is a long task); the canvas's own
    // buffer is released before the encode, which is the slow part.
    const pixels = await pagePixelsInBands(canvas, { opaque: style.background !== 'transparent', signal });
    canvas.width = 0;
    canvas.height = 0;
    throwIfFigureExportAborted(signal);
    const annotatedBlob = await requestPngEncoding(session, pixels, {
      text: buildPngTextMetadata(meta, payload),
      dpi,
    });
    throwIfFigureExportAborted(signal);
    return annotatedBlob;
  } finally {
    for (const each of prepared) closePlotRasters(each);
    session.close();
  }
}

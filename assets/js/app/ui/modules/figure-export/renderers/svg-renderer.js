/**
 * @fileoverview SVG renderer for figure export.
 *
 * PURPOSE:
 * Generates publication-quality SVG figures that can be edited in vector
 * graphics software (Illustrator, Inkscape, etc.) for journal submissions.
 *
 * ARCHITECTURE:
 * - Generates SVG as a string (no DOM manipulation) for performance
 * - Supports three explicit export strategies based on editability needs
 * - Maintains vector annotations (axes, legend, title) even in hybrid mode
 *
 * EXPORT STRATEGIES:
 *
 * 1. FULL-VECTOR ('full-vector'):
 *    - All points as SVG <circle> elements
 *    - Best for: Small datasets (<50k points), maximum editability
 *    - Warning: Can produce very large files and slow rendering
 *
 * 2. OPTIMIZED-VECTOR ('optimized-vector'):
 *    - Density-preserving point reduction (viewport-space grid sampling)
 *    - Preserves visual appearance while reducing file size
 *    - Best for: Medium datasets (50k-200k points)
 *
 * 3. HYBRID ('hybrid'):
 *    - Points rasterized as embedded PNG using WebGL shaders
 *    - Annotations remain vector (editable text, crisp at any zoom)
 *    - Best for: Large datasets (>200k) or when 3D shading is important
 *    - Produces WYSIWYG output matching the viewer's 3D appearance
 *
 * LAYOUT SYSTEM (IMPORTANT):
 * Every rectangle comes from `utils/layout.js`. A plot takes its view's
 * aspect (or the framing crop's) and the view fills it: never letterboxed.
 * The Figure Export panel's size is the figure's (sizeOf "figure"):
 * payload.width in figure pixels (1/96 inch, from the panel's millimetres,
 * `app/exports/figure/figure-size.js`) and payload.height, or null for its own
 * (`fillSingleViewFigure`, `fillGridFigure`).
 * A picture's is the box of its plots (sizeOf "plot"): for a single view the PLOT's bounding box, the plot the largest rectangle of the
 * view's aspect inside it, and the SVG EXPANDED to hold legend, axes, and
 * title around it; for a grid the figure's size, grown where its legends or
 * a readable panel need more (`computeGridFigureLayout`). A legend is as large
 * as its entries need, and every entry is written whole.
 *
 * METADATA:
 * SVG files include RDF/Dublin Core metadata with dataset info, export
 * timestamp, and description for archival purposes.
 *
 * CROSS-BROWSER NOTES:
 * - SVG generated as string, no DOM dependencies
 * - Embedded images use base64 data URLs for portability
 * - The requested font-family string is preserved verbatim
 *
 * MAIN THREAD:
 * The page writes the annotations. The figure-export worker
 * (`utils/figure-export-worker.js`) writes the points' and the edges' markup
 * as Blobs (`svg-point-markup.js`, `svg-edge-markup.js`), computes the axis
 * bounds, and draws and encodes the Hybrid point raster and the backdrop-look
 * image, so no pass over the cells or the edges and no encode runs on the
 * page, and the file is assembled from Blob parts without ever being one
 * string.
 *
 * @module ui/modules/figure-export/renderers/svg-renderer
 */

import { FIGURE_LAYERS } from '../../../../../rendering/pane-layers.js';
import { groundUnderCells } from '../../../../../rendering/read-cell-layer.js';
import { NO_DEPTH_MAX_DIMENSION } from '../../../../../rendering/shaders/high-perf-shaders.js';
import { fnv1a32 } from '../../../../../utils/fnv1a.js';
import { mmOfFigurePx } from '../../../../exports/figure/figure-size.js';
import { escapeXml } from '../../../../utils/dom-utils.js';
import { renderSvgAxes } from '../components/axes-builder.js';
import {
  figureDrawsBackdropLook,
  renderBackdropLookForPlot,
  renderSvgBackdropLookImage,
} from '../components/backdrop-look-export.js';
import { renderSvgCentroidLabels } from '../components/centroid-overlay.js';
import { renderSvgLegend } from '../components/legend-builder.js';
import { renderSvgScaleBar } from '../components/scale-bar.js';
import { renderSvgOrientationIndicator } from '../components/orientation-indicator.js';
import { pagaSvgOf } from '../components/paga-figure.js';
import { buildReferenceGridModel, renderSvgReferenceGrid } from '../components/reference-grid.js';
import { drawPlotTissueImages } from '../components/tissue-image-figure.js';
import { vectorFieldSvgOf } from '../components/vector-field-figure.js';
import { assertFigureExportPayload, throwIfFigureExportAborted } from '../figure-export-contract.js';
import {
  openFigureExportWorkerSession,
  pagePixels,
  pointPassRenderState,
  requestDrawnCells,
  requestPngDataUrl,
  shareEdges,
} from '../utils/figure-export-worker-client.js';
import { figurePaperRenderState } from '../utils/figure-ink.js';
import {
  buildProvenanceDescription,
  buildProvenanceJson,
  readProvenanceSourceFile,
  readProvenanceViews,
  unanimousFieldKey,
} from '../utils/figure-provenance.js';
import { computeFigureLayout } from '../utils/layout.js';
import { figurePointLayersOf } from '../utils/drawn-cells.js';
import { figureSourceRect } from '../utils/plot-fit.js';
import { centroidPointSize } from '../utils/point-size.js';
import { renderSvgSelectionBadge } from '../utils/selection-badge.js';
import { figurePlotsOf, figureStyleOf, sharedFigureLegend } from './figure-plots.js';
import { closePlotPoints, pageLayersOf, svgPlotFrame } from './plot-panel.js';
import { hasCentroidPoints, requestPlotPoints } from './plot-points.js';

/** The resolution of a Hybrid SVG's points, in dots per inch at the figure's size. */
const HYBRID_RASTER_DPI = 300;
/** CSS pixels per inch: the SVG's own unit. */
const CSS_PX_PER_INCH = 96;
/** The pixels of a backdrop look's image, per figure pixel. */
const LOOK_RASTER_SCALE = 2;

	function buildSvgMetadata(meta, payload) {
	  const dataset = meta?.datasetName || meta?.datasetId || '';
	  const exportedAt = String(meta?.exportedAt || new Date().toISOString());
	  const website = 'https://cellucid.com';
	  const sourceFile = readProvenanceSourceFile(meta);

	  // Every exported panel is described; `colorField` is only claimed when all
	  // of them really carry the same field.
	  const description = buildProvenanceDescription(meta);
	  const colorField = unanimousFieldKey(readProvenanceViews(meta));
	  const json = buildProvenanceJson(meta, payload, 'svg');

	  return `<metadata>
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
           xmlns:dc="http://purl.org/dc/elements/1.1/"
           xmlns:cellucid="https://cellucid.com/ns#">
    <rdf:Description rdf:about="">
      <dc:creator>Cellucid</dc:creator>
      <dc:publisher>cellucid.com</dc:publisher>
      <dc:relation>${escapeXml(website)}</dc:relation>
      <dc:date>${escapeXml(exportedAt)}</dc:date>
      ${dataset ? `<dc:source>${escapeXml(dataset)}</dc:source>` : ''}
      ${meta?.datasetId ? `<dc:identifier>${escapeXml(String(meta.datasetId))}</dc:identifier>` : ''}
      ${description ? `<dc:description>${escapeXml(description)}</dc:description>` : ''}
      ${colorField ? `<cellucid:colorField>${escapeXml(colorField)}</cellucid:colorField>` : ''}
      ${sourceFile ? `<cellucid:sourceFile>${escapeXml(String(sourceFile))}</cellucid:sourceFile>` : ''}
      <cellucid:json>${escapeXml(json)}</cellucid:json>
    </rdf:Description>
  </rdf:RDF>
</metadata>`;
	}

/** What a figure embeds as pixels is drawn at: 300 dpi at the figure's size. */
function embeddedPixelsOf({ width, height }) {
  const scale = HYBRID_RASTER_DPI / CSS_PX_PER_INCH;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/**
 * A raster of a plot as an `<image>` over its rectangle, encoded in the
 * worker: one to one, or scaled up to `placement` where it was drawn smaller
 * than its plot.
 *
 * @param {ReturnType<typeof openFigureExportWorkerSession>} session
 * @param {ImageBitmap} raster
 * @param {{x: number, y: number, width: number, height: number}} plotRect
 * @param {{width: number, height: number}|null} placement
 */
async function embeddedImage(session, raster, plotRect, placement) {
  const pixels = pagePixels(raster);
  const dataUrl = await session.request('encodeRasterPngDataUrl', { pixels, placement }, [pixels.data.buffer]);
  return `<image x="${plotRect.x}" y="${plotRect.y}" width="${plotRect.width}" height="${plotRect.height}" href="${dataUrl}" preserveAspectRatio="none"/>`;
}

/** The images of the tissue a plot shows, as one `<image>` under its cells (`components/tissue-image-figure.js`). */
async function tissueImageMarkup(session, { view, plotRect }, crop, signal) {
  const { width: deviceWidth, height: deviceHeight } = embeddedPixelsOf(plotRect);
  const { raster, exact } = await drawPlotTissueImages({
    images: view.data.tissueImages,
    renderState: view.renderState,
    source: figureSourceRect({ renderState: view.renderState, crop }),
    deviceWidth,
    deviceHeight,
    signal,
  });
  try {
    return await embeddedImage(session, raster, plotRect, exact ? null : { width: deviceWidth, height: deviceHeight });
  } finally {
    raster.close();
  }
}

/**
 * A Hybrid panel's points as `<image>` markup: the one point pass
 * (`requestPlotPoints`), drawn at 300 dpi at the figure's size, as a 300 DPI
 * PNG is (the resolution journals ask of images, not a fixed 2× of the
 * screen), and stretched over the plot rectangle by the SVG. One image, or
 * two where the SVG draws the vector field or the PAGA graph between them.
 *
 * @param {ReturnType<typeof openFigureExportWorkerSession>} session
 * @param {Omit<Parameters<typeof requestPlotPoints>[1], 'deviceWidth'|'deviceHeight'> & {plotRect: {width: number, height: number}}} options
 * @returns {Promise<Partial<Record<import('../../../../../rendering/pane-layers.js').FigureLayer, string>>>}
 *   each image under the lowest layer it holds, where it is written
 */
async function rasterizePlotToImages(session, { plotRect, ...options }) {
  const { width: deviceWidth, height: deviceHeight } = embeddedPixelsOf(plotRect);
  const points = await requestPlotPoints(session, { ...options, deviceWidth, deviceHeight });
  // One to one, unless it was zoomed past the GPU's sprite range
  // (`planPlotRaster`) and is scaled up to the plot's pixels here.
  const placement = points.exact ? null : { width: deviceWidth, height: deviceHeight };
  const images = {};
  try {
    for (const { layer, raster } of points.rasters) {
      images[layer] = await embeddedImage(session, raster, plotRect, placement);
    }
  } finally {
    closePlotPoints(points);
  }
  return images;
}

/**
 * The point markup of a Full or Optimized Vector panel, written in the worker.
 *
 * @param {ReturnType<typeof openFigureExportWorkerSession>} session
 * @param {object} options - `writeSvgPointMarkup` options
 * @returns {Promise<{cells: Blob, centroids: Blob}>}
 */
function requestSvgPointMarkup(session, {
  positions,
  colors,
  transparency,
  drawOrder,
  highlightArray,
  renderState,
  fogRenderState,
  ...rest
}) {
  return session.request('svgPointMarkup', {
    ...rest,
    positions: session.share(positions),
    colors: session.share(colors),
    transparency: session.share(transparency),
    drawOrder: session.share(drawOrder),
    highlightArray: session.share(highlightArray),
    renderState: pointPassRenderState(renderState),
    fogRenderState: pointPassRenderState(fogRenderState),
  });
}

/**
 * The markup of a panel's connectivity edges, written in the worker.
 *
 * @param {ReturnType<typeof openFigureExportWorkerSession>} session
 * @param {object} options - `writeSvgEdgeMarkup` options
 * @returns {Promise<Blob>}
 */
function requestSvgEdgeMarkup(session, { edges, positions, renderState, ...rest }) {
  return session.request('svgEdgeMarkup', {
    ...rest,
    edges: shareEdges(session, edges),
    positions: session.share(positions),
    renderState: pointPassRenderState(renderState),
  });
}

/**
 * The SVG file from its parts: strings and the worker's point-markup Blobs.
 * Adjacent strings are joined first, so the bytes are exactly those of the
 * whole document encoded at once.
 */
function svgBlobFromParts(parts) {
  const blobParts = [];
  let text = [];
  for (const part of parts) {
    if (typeof part === 'string') {
      text.push(part);
      continue;
    }
    if (text.length > 0) blobParts.push(text.join(''));
    text = [];
    blobParts.push(part);
  }
  if (text.length > 0) blobParts.push(text.join(''));
  return new Blob(blobParts, { type: 'image/svg+xml' });
}

/** A length in figure pixels as millimetres, to a thousandth (a micrometre). */
function svgLengthMm(px) {
  return Number(mmOfFigurePx(px).toFixed(3));
}

/** `body` cut to the clip path `clipId`. */
function clippedTo(clipId, body) {
  return `<g clip-path="url(#${clipId})">${body}</g>`;
}

/** A legend (`FigureLegend`): its gradients' definitions, then its drawing, cut to `clipId` where one is given. */
function svgLegendParts({ legendRect, legendPlan, model, idPrefix }, style, clipId = null) {
  const { svg, defs } = renderSvgLegend({
    legendRect,
    legendPlan,
    model,
    fontFamily: style.fontFamily,
    idPrefix,
    backgroundFill: style.legendFill,
    ink: style.ink,
  });
  return [defs, clipId === null || svg === '' ? svg : clippedTo(clipId, svg)];
}

/** What lies behind a plot's cells: the paper's reference grid and the backdrop look, as the screen draws them. */
async function svgReferenceLayer(session, { key, view, plotRect }, style, signal) {
  const { renderState } = view;
  const { crop, referenceGrid, referenceGridSurface } = style;
  const grid = renderSvgReferenceGrid(buildReferenceGridModel({
    appearance: referenceGrid,
    renderState,
    plotRect,
    crop,
    surface: referenceGridSurface,
  }), `reference_layer_${key}`);
  if (!figureDrawsBackdropLook(referenceGrid, referenceGridSurface, renderState)) return [grid];
  const lookRaster = await renderBackdropLookForPlot({
    renderState,
    plotRect,
    crop,
    width: Math.max(1, Math.round(plotRect.width * LOOK_RASTER_SCALE)),
    height: Math.max(1, Math.round(plotRect.height * LOOK_RASTER_SCALE)),
    signal,
  });
  throwIfFigureExportAborted(signal);
  const lookDataUrl = await requestPngDataUrl(session, pagePixels(lookRaster));
  throwIfFigureExportAborted(signal);
  return [grid, renderSvgBackdropLookImage(lookDataUrl, plotRect)];
}

/**
 * One plot of the figure: its paper, its layers from the lowest to the
 * highest (`FIGURE_LAYERS`), its frame, and what stands around it, each part
 * cut to its panel in a grid.
 *
 * @param {ReturnType<typeof openFigureExportWorkerSession>} session
 * @param {import('./figure-plots.js').FigurePlot} plot
 * @param {object} figure - what every plot of the figure is drawn with
 * @param {import('./figure-plots.js').FigureStyle} figure.style
 * @param {any} figure.options - the payload's options
 * @param {any} figure.meta - the payload's meta
 * @param {number|null} figure.gpuPointSizeMax - for the Hybrid's raster
 * @param {AbortSignal|null} figure.signal
 * @returns {Promise<Array<string|Blob>>} the markup, in parts
 */
async function svgPlotOf(session, plot, { style, options, meta, gpuPointSizeMax, signal }) {
  const { key, view, dimension, plotRect, panelRect, orientation, badge, scaleBar } = plot;
  const { data, renderState, scientificState } = view;
  const { background, backgroundColor, crop, fontFamily, fontSizePx, haloColor, ink } = style;
  const { strategy } = options;
  const plotClip = `clip_${key}`;
  const panelClip = `panel_clip_${key}`;
  const clipPath = (id, { x, y, width, height }) => (
    `<clipPath id="${id}"><rect x="${x}" y="${y}" width="${width}" height="${height}"/></clipPath>`
  );
  const inPanel = body => (panelRect === null || body === '' ? body : clippedTo(panelClip, body));

  const parts = [
    `<defs>${clipPath(plotClip, plotRect)}${panelRect === null ? '' : clipPath(panelClip, panelRect)}</defs>`,
  ];
  // The plot's paper; its frame is written after the cells.
  if (background !== 'transparent') {
    parts.push(`<rect x="${plotRect.x}" y="${plotRect.y}" width="${plotRect.width}" height="${plotRect.height}" fill="${escapeXml(backgroundColor)}"/>`);
  }
  const hasVisibleCells = await requestDrawnCells(session, {
    positions: data.positions,
    dimension,
    transparency: data.transparency,
    renderState,
    crop,
  });
  throwIfFigureExportAborted(signal);

  // The Hybrid's point pass draws the cells, the highlights, the edges and
  // the centroids' points; the other strategies write each as shapes.
  const images = strategy !== 'hybrid' ? null : await rasterizePlotToImages(session, {
    view,
    plotRect,
    gpuPointSizeMax,
    crop,
    background,
    backgroundColor,
    referenceGrid: style.referenceGrid,
    highlightArray: style.highlightArray,
    emphasizeSelection: style.emphasizeSelection,
    selectionMutedOpacity: style.selectionMutedOpacity,
    includeCentroidPoints: data.centroidFlags.points,
    pageLayers: pageLayersOf(data),
    signal,
  });
  throwIfFigureExportAborted(signal);
  // A sculpted point fogs toward the fog color: here, the paper. Each
  // panel has its own fog anchors.
  const fogRenderState = figurePaperRenderState(renderState, background, backgroundColor);
  const shapes = images !== null ? null : await requestSvgPointMarkup(session, {
    strategy,
    positions: data.positions,
    dimension,
    colors: data.colors,
    transparency: data.transparency,
    // The order the pane draws its cells in.
    drawOrder: scientificState.drawOrder,
    renderState,
    fogRenderState,
    pointLayers: figurePointLayersOf(data.colors, scientificState.readScale, groundUnderCells(fogRenderState.bgColor, data.tissueImages)),
    highlightArray: style.highlightArray,
    emphasizeSelection: style.emphasizeSelection,
    selectionMutedOpacity: style.selectionMutedOpacity,
    plotRect,
    crop,
    pointDiameterViewportPx: renderState.pointSize,
    // Where the pane tests its cells against depth, however it is navigated.
    sortByDepth: options.depthSort3d && dimension > NO_DEPTH_MAX_DIMENSION,
    targetCount: options.optimizedTargetCount,
    seed: fnv1a32(String(meta?.datasetId || meta?.datasetName || view.id)),
    centroids: !data.centroidFlags.points || !hasCentroidPoints(data) ? null : {
      positions: data.centroidPositions,
      colors: data.centroidColors,
      pointDiameterViewportPx: centroidPointSize(renderState),
      // The color of the text, as on the screen (`centroidOutlineColorFor`): on a dark
      // figure a near-black ring around a colored disc disappears entirely.
      outline: ink.text,
      idPrefix: `centroid_${key}`,
    },
  });
  throwIfFigureExportAborted(signal);
  /** @type {Record<import('../../../../../rendering/pane-layers.js').FigureLayer, () => string|Blob|Array<string|Blob>|Promise<string|Blob>>} */
  const layers = {
    'tissue-image': () => (data.tissueImages === null ? '' : tissueImageMarkup(session, plot, crop, signal)),
    cells: () => shapes?.cells ?? '',
    // Written with the cells: in 3-D each at its own depth among them.
    highlights: () => '',
    edges: () => (images !== null || data.edges === null ? '' : requestSvgEdgeMarkup(session, {
      edges: data.edges,
      positions: data.positions,
      dimension,
      renderState,
      plotRect,
      crop,
      idPrefix: `edges_${key}`,
    })),
    // The vector field the view shows, as arrows on a grid.
    'vector-field': () => vectorFieldSvgOf({
      data, dimension, renderState, plotRect, crop, ink, fontFamily, fontSizePx, haloColor,
      // Its key is the legend's rows; only a figure without a legend draws it in the plot.
      inPlotKey: !plot.vectorKeyInLegend,
    }),
    paga: () => pagaSvgOf({
      data, renderState, plotRect, crop, background, backgroundColor, ink, fontFamily, fontSizePx,
      inPlotKey: !plot.pagaKeyInLegend,
    }),
    centroids: () => [shapes?.centroids ?? '', renderSvgCentroidLabels({
      labels: plot.centroidLabels.labels,
      fontFamily,
      labelFontSizePx: style.centroidLabelFontSizePx,
      labelColor: ink.text,
      haloColor,
    })],
  };
  parts.push(`<g clip-path="url(#${plotClip})">`, ...await svgReferenceLayer(session, plot, style, signal));
  for (const layer of FIGURE_LAYERS) {
    parts.push(images?.[layer] ?? '', ...[await layers[layer]()].flat());
    throwIfFigureExportAborted(signal);
  }
  parts.push('</g>', svgPlotFrame(plotRect, ink.frame));

  // The annotations are written after the layers, so no cloud of cells covers them.
  if (scaleBar !== null) parts.push(clippedTo(plotClip, renderSvgScaleBar(scaleBar, { fontFamily, fontSizePx, color: ink.text, haloColor })));
  if (orientation !== null) parts.push(inPanel(renderSvgOrientationIndicator({ ...orientation, fontFamily, ink })));
  if (!hasVisibleCells) {
    parts.push(clippedTo(plotClip,
      `<text x="${plotRect.x + plotRect.width / 2}" y="${plotRect.y + plotRect.height / 2}" ` +
      `text-anchor="middle" dominant-baseline="middle" font-family="${escapeXml(fontFamily)}" ` +
      `font-size="${fontSizePx}" fill="${ink.mutedText}">No visible cells</text>`));
  } else if (plot.axes !== null) {
    // The rulers of what the plot shows, as the layout planned them.
    parts.push(inPanel(renderSvgAxes({ plotRect, axes: plot.axes, fontFamily, color: ink.text })));
  }
  if (badge !== null) parts.push(inPanel(renderSvgSelectionBadge(badge, fontFamily, fontSizePx, ink)));
  if (plot.legend !== null) parts.push(...svgLegendParts(plot.legend, style, panelRect === null ? null : panelClip));
  if (plot.label !== null) {
    parts.push(inPanel(
      `<text x="${plot.label.x}" y="${plot.label.y}" font-family="${escapeXml(fontFamily)}" ` +
      `font-size="${fontSizePx}" fill="${ink.text}">${escapeXml(plot.label.text)}</text>`));
  }
  return parts;
}

/**
 * Render figure to SVG blob.
 *
 * IMPORTANT: payload.width is the width the figure fills (payload.height
 * null), or with payload.height a box: for a single view the desired PLOT
 * CONTENT size, for a grid the figure's size. The SVG is LARGER
 * where legend, axes, and title need it (see LAYOUT SYSTEM above).
 *
 * @param {object} options
 * @param {any} options.payload
 * @param {AbortSignal|null} [options.signal]
 * @returns {Promise<Blob>}
 */
export async function renderFigureToSvgBlob({ payload, signal = null }) {
  throwIfFigureExportAborted(signal);
  assertFigureExportPayload(payload);
  if (payload.format !== 'svg') {
    throw new TypeError('SVG renderer requires payload.format exactly "svg".');
  }
  const { meta, options } = payload;
  const style = figureStyleOf(payload);
  // The PNG's own layout (`computeFigureLayout`): the figure's size, every
  // rectangle, each plot's axes and each legend's plan.
  const layout = computeFigureLayout(payload);
  const { totalWidth, totalHeight, titleRect, titleFontPx } = layout.single ?? layout.grid;
  const plots = figurePlotsOf(payload, layout, style);

  const session = openFigureExportWorkerSession({ signal });
  try {
    // Read once from the export's GL context: every Hybrid plot's raster plan needs it.
    const gpuPointSizeMax = options.strategy === 'hybrid' ? await session.request('gpuPointSizeMax', {}) : null;
    throwIfFigureExportAborted(signal);
    const parts = [
      // Its size in millimetres (the figure pixel is 1/96 inch): an editor opens it at its
      // printed size, where a bare pixel size is read as 1/96 inch by some and 1/72 by others.
      `<svg xmlns="http://www.w3.org/2000/svg" width="${svgLengthMm(totalWidth)}mm" height="${svgLengthMm(totalHeight)}mm" viewBox="0 0 ${totalWidth} ${totalHeight}">`,
      buildSvgMetadata(meta, payload),
    ];
    if (style.background !== 'transparent') {
      parts.push(`<rect x="0" y="0" width="${totalWidth}" height="${totalHeight}" fill="${escapeXml(style.backgroundColor)}"/>`);
    }
    if (titleRect !== null) {
      parts.push(
        `<text x="${titleRect.x + titleRect.width / 2}" y="${titleRect.y + titleFontPx}" text-anchor="middle" font-family="${escapeXml(style.fontFamily)}" font-size="${titleFontPx}" fill="${style.ink.text}">${escapeXml(payload.title.trim())}</text>`
      );
    }
    for (const plot of plots) {
      parts.push(...await svgPlotOf(session, plot, { style, options, meta, gpuPointSizeMax, signal }));
    }
    const sharedLegend = sharedFigureLegend(payload, layout);
    if (sharedLegend !== null) parts.push(...svgLegendParts(sharedLegend, style));
    parts.push('</svg>');
    throwIfFigureExportAborted(signal);
    return svgBlobFromParts(parts);
  } finally {
    session.close();
  }
}

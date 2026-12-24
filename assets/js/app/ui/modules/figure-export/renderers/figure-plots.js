/**
 * @fileoverview What a figure draws, read once from its payload and its
 * layout for both renderers: the style every part is drawn in
 * (`figureStyleOf`) and its plots (`figurePlotsOf`), one for each view, with
 * where each stands and what stands around it. A figure of one view and a
 * grid of panels are the same list, so `png-renderer.js` and
 * `svg-renderer.js` each draw a plot in one function.
 *
 * @module ui/modules/figure-export/renderers/figure-plots
 */

import { assertCameraState } from '../../../../../rendering/camera-state-contract.js';
import { fnv1a32 } from '../../../../../utils/fnv1a.js';
import { hexOfRgb01 } from '../../../../../utils/hex-color.js';
import { centroidLabelsOf } from '../components/centroid-overlay.js';
import { orientationBox, orientationFontSize } from '../components/orientation-indicator.js';
import { resolveReferenceGridSurface } from '../components/reference-grid.js';
import { planFigureScaleBar, scaleBarBox } from '../components/scale-bar.js';
import { resolveFigureInk } from '../utils/figure-ink.js';
import { panelTitle } from '../utils/panel-label.js';
import { createPlotPlacement } from '../utils/plot-fit.js';
import { buildSelectionBadge } from '../utils/selection-badge.js';
import { highlightedCellsDrawn } from '../../../../../rendering/highlighted-cells.js';

/**
 * @typedef {object} FigureStyle
 * @property {string} background - the background choice (`white`, `viewer`, `custom`, `transparent`)
 * @property {string} backgroundColor - the paper, `#rrggbb`
 * @property {import('../utils/figure-ink.js').FigureInk} ink - the annotations' ink, readable on the paper
 * @property {string} haloColor - the outline that keeps a label readable over the cells
 * @property {string} legendFill - what a legend's box is filled with
 * @property {string} fontFamily
 * @property {number} fontSizePx
 * @property {number} centroidLabelFontSizePx
 * @property {object|null} crop - the framing crop
 * @property {object|null} referenceGrid - the reference layer drawn behind the cells of every panel, as on screen
 * @property {ReturnType<typeof resolveReferenceGridSurface>} referenceGridSurface
 * @property {boolean} emphasizeSelection - the cells not highlighted are muted, and there are highlighted ones
 * @property {number} selectionMutedOpacity
 * @property {Uint8Array|null} highlightArray
 */

/**
 * @param {any} payload - an export payload (`figure-export-contract.js`)
 * @returns {FigureStyle}
 */
export function figureStyleOf(payload) {
  const { options, selection, views } = payload;
  const { background, referenceGrid } = options;
  const viewerBackground = hexOfRgb01(views[0].renderState.bgColor);
  if (viewerBackground === null) {
    throw new Error('A figure\'s render state has no exact viewer background color.');
  }
  const backgroundColor = background === 'custom'
    ? options.backgroundColor
    : (background === 'viewer' ? viewerBackground : '#ffffff');
  const ink = resolveFigureInk({ background, backgroundColor });
  return {
    background,
    backgroundColor,
    ink,
    haloColor: background === 'transparent' ? ink.halo : backgroundColor,
    legendFill: background === 'transparent' ? 'transparent' : backgroundColor,
    fontFamily: options.fontFamily,
    fontSizePx: options.fontSizePx,
    centroidLabelFontSizePx: options.centroidLabelFontSizePx,
    crop: options.crop,
    referenceGrid,
    referenceGridSurface: resolveReferenceGridSurface({ appearance: referenceGrid, background, backgroundColor }),
    emphasizeSelection: options.emphasizeSelection && selection.totalCount > 0,
    selectionMutedOpacity: options.selectionMutedOpacity,
    highlightArray: selection.highlightArray,
  };
}

/**
 * A legend as the renderers draw it: its box, what the layout planned in it,
 * its field's model, and the prefix of the ids its gradients take, unique in
 * the figure (two color bars sharing one id would both show the first ramp).
 *
 * @typedef {{legendRect: object, legendPlan: object, model: object|null, idPrefix: string}} FigureLegend
 */

/**
 * @typedef {object} FigurePlot
 * @property {string} key - names the plot's ids in the SVG: `single`, or the panel's place in the grid
 * @property {any} view - its payload view
 * @property {1|2|3} dimension
 * @property {{x: number, y: number, width: number, height: number}} plotRect
 * @property {object|null} panelRect - what everything around a grid's plot is cut to; null for one view
 * @property {object|null} axes - the axes as the layout planned them
 * @property {boolean} vectorKeyInLegend
 * @property {boolean} pagaKeyInLegend
 * @property {PlotCorners['orientation']} orientation
 * @property {PlotCorners['badge']} badge
 * @property {FigureLegend|null} legend
 * @property {PlotCorners['scaleBar']} scaleBar
 * @property {ReturnType<typeof centroidLabelsOf>} centroidLabels - the names over its groups, where they stand; none while the view shows none
 * @property {{text: string, x: number, y: number}|null} label - a panel's letter and name; null for one view
 */

/** The prefix of the ids a figure's legends take, from the dataset it is of. */
function legendIdPrefix(meta) {
  return `legend_${fnv1a32(String(meta?.datasetId || meta?.datasetName || 'cellucid'))}`;
}

/**
 * What a figure writes over a plot's cells, in its corners, as the files and the panel's preview draw it.
 *
 * @typedef {object} PlotCorners
 * @property {(Parameters<typeof orientationBox>[0] & {viewMatrix: Float32Array})|null} orientation - the badge of the
 *   sides a 3-D view is seen from; null without one
 * @property {ReturnType<typeof buildSelectionBadge>} badge - how many highlighted cells it shows; null without one
 * @property {ReturnType<typeof planFigureScaleBar>} scaleBar - null where the view shows no tissue
 */

/**
 * @param {object} plot
 * @param {{x: number, y: number, width: number, height: number}} plot.plotRect
 * @param {any} plot.renderState
 * @param {object|null} plot.crop
 * @param {number} plot.fontSizePx
 * @param {{cameraState: any, embeddingName: string|null}|null} plot.orientation - null for a plot without the badge
 * @param {number} plot.highlighted - The highlighted cells to count in it; 0 for no badge
 * @param {number|null} plot.micrometerLength
 * @param {{pagaKey: boolean, vectorKey: boolean}} plot.inPlot - The keys that stand in the plot, for want of a legend
 * @returns {PlotCorners}
 */
export function plotCornersOf({ plotRect, renderState, crop, fontSizePx, orientation, highlighted, micrometerLength, inPlot }) {
  return {
    orientation: orientation === null ? null : {
      ...orientation,
      plotRect,
      plotScale: createPlotPlacement({ renderState, plotRect, crop }).scale,
      viewMatrix: renderState.viewMatrix,
      fontSize: orientationFontSize(fontSizePx),
    },
    badge: buildSelectionBadge({ count: highlighted, plotRect, fontSizePx }),
    scaleBar: planFigureScaleBar({ micrometerLength, renderState, plotRect, crop, fontSizePx, inPlot }),
  };
}

/**
 * The boxes the corners take: no name over a group stands under one.
 *
 * @param {PlotCorners} corners
 * @param {number} fontSizePx
 * @returns {import('../../../../../utils/label-places.js').Box[]}
 */
export function cornerBoxes({ orientation, badge, scaleBar }, fontSizePx) {
  return [
    orientation === null ? null : orientationBox(orientation),
    badge === null ? null : { left: badge.x, top: badge.y, right: badge.x + badge.width, bottom: badge.y + badge.height },
    scaleBar === null ? null : scaleBarBox(scaleBar, fontSizePx),
  ].filter(box => box !== null);
}

/**
 * The figure's plots, in the order of its views.
 *
 * @param {any} payload
 * @param {ReturnType<typeof import('../utils/layout.js').computeFigureLayout>} layout
 * @param {FigureStyle} style
 * @returns {FigurePlot[]}
 */
export function figurePlotsOf(payload, { single, grid }, style) {
  const { meta, options, selection, views } = payload;
  const { crop, fontSizePx } = options;
  return views.map((view, index) => {
    const { data, renderState, scientificState } = view;
    const pane = single ?? grid.panes[index];
    const { plotRect } = pane;
    const dimension = scientificState.dimensionLevel;
    const cameraState = assertCameraState(view.cameraState, `Figure camera state for "${view.id}"`);
    const legendModel = single === null
      ? pane.legendModel
      : (options.includeLegend ? scientificState.legendModel : null);
    const corners = plotCornersOf({
      plotRect, renderState, crop, fontSizePx,
      // A 3-D view seen from any side says from which.
      orientation: !options.showOrientation || dimension <= 2 || cameraState.navigationMode === 'planar'
        ? null
        : { cameraState, embeddingName: scientificState.embedding.name },
      // Counted from the plot's own snapshot: each view has its own filters.
      highlighted: style.emphasizeSelection
        ? highlightedCellsDrawn({ highlightArray: selection.highlightArray, transparency: data.transparency, positions: data.positions, dimension }).drawn
        : 0,
      micrometerLength: scientificState.micrometerLength,
      inPlot: { pagaKey: data.paga !== null && !pane.pagaKeyInLegend, vectorKey: data.vectorField !== null && !pane.vectorKeyInLegend },
    });
    return {
      key: single === null ? String(index) : 'single',
      view,
      dimension,
      plotRect,
      panelRect: single === null ? pane.panelRect : null,
      axes: pane.axes,
      vectorKeyInLegend: pane.vectorKeyInLegend,
      pagaKeyInLegend: pane.pagaKeyInLegend,
      ...corners,
      centroidLabels: !data.centroidFlags.labels ? { labels: [], leftOut: 0 } : centroidLabelsOf({
        positions: data.centroidPositions,
        colors: data.centroidColors,
        labelTexts: data.centroidLabelTexts,
        labelCells: data.centroidLabelCells,
        renderState,
        plotRect,
        crop,
        fontFamily: options.fontFamily,
        labelFontSizePx: options.centroidLabelFontSizePx,
        taken: cornerBoxes(corners, fontSizePx),
      }),
      legend: pane.legendRect === null
        ? null
        : {
          legendRect: pane.legendRect,
          legendPlan: pane.legendPlan,
          model: legendModel,
          idPrefix: single === null ? `${legendIdPrefix(meta)}_panel${index}` : legendIdPrefix(meta),
        },
      label: single === null ? { text: panelTitle(view, index, views), x: pane.labelX, y: pane.labelY } : null,
    };
  });
}

/**
 * The one legend a grid's panels share, or null.
 *
 * @param {any} payload
 * @param {ReturnType<typeof import('../utils/layout.js').computeFigureLayout>} layout
 * @returns {FigureLegend|null}
 */
export function sharedFigureLegend(payload, { grid }) {
  if (grid === null || grid.sharedLegendRect === null) return null;
  return {
    legendRect: grid.sharedLegendRect,
    legendPlan: grid.sharedLegendPlan,
    model: grid.sharedLegend.model,
    idPrefix: legendIdPrefix(payload.meta),
  };
}

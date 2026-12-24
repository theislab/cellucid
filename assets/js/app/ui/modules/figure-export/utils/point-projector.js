/**
 * @fileoverview Hot-path point projection helper for figure export.
 *
 * PURPOSE:
 * Projects 3D points to 2D viewport coordinates for Canvas2D rendering.
 * This is the explicitly selected vector-projection renderer.
 *
 * PERFORMANCE DESIGN:
 * - Zero per-point allocations (all arrays pre-allocated)
 * - Manual mat4 × vec4 multiply (glMatrix-compatible column-major layout)
 * - The marks in the order they are painted, O(n), by depth where asked
 *   (`markSequence` in `drawn-cells.js`)
 * - Early culling of clipped points
 *
 * TRANSPARENCY HANDLING:
 * - The caller names what the colors' alpha byte is (`colorAlpha`,
 *   `requireColorAlphaMeaning`): the cells' layer (visibility is then the
 *   Uint8 transparency, 0 or 1, every cell shown without one) or a marker's
 *   own opacity (0..255; a transparency, when given, takes precedence)
 * - Points with alpha < 0.01 are skipped for performance
 *
 * ORDER:
 * A flat view's points come in the pane's draw order and layers, their
 * highlights over all of them. A 3-D view's come back to front, so that a
 * near point covers a far one as the pane's depth test has it, whatever their
 * layers: a cell with no value stands in front of the colored cells behind
 * it, and a highlight is covered by the cells nearer than its own.
 *
 * PLACEMENT:
 * The plot rectangle has the view's aspect (or the framing crop's), and the
 * view fills it exactly (`createPlotPlacement`, `projectIntoSource` in
 * `plot-fit.js`): the same placement every figure layer uses.
 *
 * SIZE:
 * Each point's radius is the sprite the viewer draws it as, at its own depth
 * (`createViewportPointDiameter` in `point-size.js`: size attenuation makes a
 * near point larger than a far one), times the plot's scale.
 *
 * @module ui/modules/figure-export/utils/point-projector
 */

import { requirePositionArray } from '../../../../../data/position-layout.js';
import {
  BENEATH_ALPHA_BYTE,
  MIN_VISIBLE_ALPHA_BYTE,
  POINT_VISIBILITY_THRESHOLD,
  UNREAD_ALPHA_BYTE,
  requireColorAlphaMeaning,
} from '../../../../../rendering/alpha-visibility.js';
import { createPlotPlacement, projectIntoSource } from './plot-fit.js';
import { createDrawnDepth, createViewportPointDiameter } from './point-size.js';
import {
  assertDrawOrder,
  markSequence,
  requireFigurePointLayers,
} from './drawn-cells.js';

/**
 * @typedef {object} RenderStateLike
 * @property {Float32Array} mvpMatrix
 * @property {Float32Array} viewMatrix
 * @property {Float32Array} modelMatrix
 * @property {Float32Array} lightDir
 * @property {number} fov
 * @property {number} sizeAttenuation
 * @property {number} viewportWidth
 * @property {number} viewportHeight
 */

/**
 * @typedef {object} PlotRect
 * @property {number} x
 * @property {number} y
 * @property {number} width
 * @property {number} height
 */

/**
 * Iterate visible points, and the highlights of the highlighted ones, in the
 * order they are painted (`markSequence`), and call a callback for each with
 * plot-space coordinates.
 *
 * @param {object} options
 * @param {Float32Array|null} options.positions - length = n*dimension
 * @param {1|2|3} options.dimension - components per position (axes the
 *   embedding does not have are zero)
 * @param {Uint8Array|null} options.colors - length = n*4 (RGBA)
 * @param {'layer'|'opacity'} options.colorAlpha - What the colors' alpha
 *   byte is (`requireColorAlphaMeaning`): the cells' layer, drawn beneath
 *   first, or a marker's opacity.
 * @param {Uint8Array|null} [options.transparency] - optional length = n (0 or 1)
 * @param {RenderStateLike} options.renderState
 * @param {PlotRect} options.plotRect
 * @param {number} options.pointDiameterViewportPx - the points' `u_pointSize`
 *   (the pane's point size); each point's radius is the sprite the viewer draws at its depth, in plot units
 * @param {Uint32Array|null} [options.drawOrder] - The pane's draw order
 *   (`assertDrawOrder`); null draws in source order.
 * @param {{ enabled?: boolean; x?: number; y?: number; width?: number; height?: number } | null} [options.crop] - optional framing crop in normalized viewport coords
 * @param {boolean} [options.sortByDepth] - if true, draw back to front
 * @param {import('./drawn-cells.js').FigurePointLayers|null} [options.pointLayers] -
 *   While some cells are not read: they come first in their own color at
 *   `pointDiameterViewportPx` (before every depth-sorted cell, as the pane
 *   draws them without depth writes), the cells read at
 *   `pointDiameterViewportPx * readScale`.
 * @param {Uint8Array|null} [options.highlightArray] - per cell, at least
 *   `MIN_VISIBLE_ALPHA_BYTE` while it is highlighted; with `onHighlight`
 * @param {(x: number, y: number, r: number, g: number, b: number, a: number, radius: number, index: number, depth: number) => void} options.onPoint -
 *   `depth`: the depth (-1 near, 1 far) the pane draws the point at
 * @param {(x: number, y: number, radius: number, index: number) => void} [options.onHighlight] -
 *   the highlight of point `index`, whose dot has `radius`
 * @returns {{ drawn: number, skipped: number }}
 */
export function forEachProjectedPoint({
  positions,
  dimension,
  colors,
  colorAlpha,
  transparency = null,
  renderState,
  plotRect,
  pointDiameterViewportPx,
  drawOrder = null,
  crop = null,
  sortByDepth = false,
  pointLayers = null,
  highlightArray = null,
  onPoint,
  onHighlight
}) {
  const alphaIsOpacity = requireColorAlphaMeaning(colorAlpha, 'Figure-export projected colors') === 'opacity';
  const layers = alphaIsOpacity ? null : requireFigurePointLayers(pointLayers, 'Figure-export projected point layers');
  const unreadRgb = layers === null ? null : layers.unreadColor.map(channel => Math.round(channel * 255));
  const zeroRgb = layers === null ? null : layers.zeroColor.map(channel => Math.round(channel * 255));
  if (!(typeof pointDiameterViewportPx === 'number' && Number.isFinite(pointDiameterViewportPx) && pointDiameterViewportPx > 0)) {
    throw new RangeError('Figure-export point diameter must be a finite positive number.');
  }
  const readDiameter = pointDiameterViewportPx * (layers === null ? 1 : layers.readScale);
  const isUnread = i => layers !== null && colors[i * 4 + 3] === UNREAD_ALPHA_BYTE;
  // The gray of the cells with no value is drawn in the figure's own (`zeroCellColor`).
  const isZero = i => zeroRgb !== null && colors[i * 4 + 3] === BENEATH_ALPHA_BYTE;
  if (!positions || !colors || !renderState?.mvpMatrix) {
    return { drawn: 0, skipped: 0 };
  }
  // A point's opacity, 0 to 1: its transparency, else (a marker's) its alpha
  // byte, else shown.
  const opacityOf = i => {
    const raw = transparency ? (transparency[i] ?? 1.0) : (alphaIsOpacity ? colors[i * 4 + 3] / 255 : 1.0);
    return Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 1.0;
  };

  const positionCount = requirePositionArray(
    positions,
    dimension,
    'Figure-export projected positions',
    { allowEmpty: true }
  );
  const n = Math.min(positionCount, Math.floor(colors.length / 4));
  assertDrawOrder(drawOrder, { pointCount: positionCount });
  const mvp = renderState.mvpMatrix;
  const { source, viewportToPlot } = createPlotPlacement({ renderState, plotRect, crop });
  const origin = viewportToPlot(source.x, source.y);
  const plotX0 = origin.x;
  const plotY0 = origin.y;
  const scaleX = plotRect.width / source.width;
  const scaleY = plotRect.height / source.height;
  // The radius (plot units) of a point drawn with `u_pointSize` = `pointSize`.
  const diameterAt = createViewportPointDiameter(renderState);
  const radiusAt = (x, y, z, pointSize) => diameterAt(x, y, z, pointSize) * scaleX * 0.5;

  // A projected point: its model position in `at`, its source-local x, y
  // (viewport pixels) and NDC depth in `local`; false outside the source.
  const at = [0, 0, 0];
  const local = new Float64Array(3);
  const project = i => {
    const ix = i * dimension;
    at[0] = positions[ix];
    at[1] = dimension > 1 ? positions[ix + 1] : 0;
    at[2] = dimension > 2 ? positions[ix + 2] : 0;
    return projectIntoSource(mvp, source, at[0], at[1], at[2], local);
  };
  // The depth the point projected last is drawn at.
  const drawnDepth = alphaIsOpacity ? null : createDrawnDepth(renderState, colors);
  const depthOfDot = i => (drawnDepth === null ? local[2] : drawnDepth(i, at[0], at[1], at[2], readDiameter, local[2]));

  const sequence = markSequence({
    count: n,
    drawOrder,
    colors: alphaIsOpacity ? null : colors,
    isShown: i => opacityOf(i) >= POINT_VISIBILITY_THRESHOLD,
    isHighlighted: highlightArray === null ? null : i => highlightArray[i] >= MIN_VISIBLE_ALPHA_BYTE,
    depthOf: !sortByDepth ? null : (i, highlight) => (project(i) ? (highlight ? local[2] : depthOfDot(i)) : NaN),
  });

  let written = 0;
  for (const mark of sequence) {
    const highlight = mark >= n;
    const i = highlight ? mark - n : mark;
    if (!project(i)) continue;
    const px = plotX0 + local[0] * scaleX;
    const py = plotY0 + local[1] * scaleY;
    const unread = isUnread(i);
    const radius = radiusAt(at[0], at[1], at[2], unread ? pointDiameterViewportPx : readDiameter);
    if (highlight) {
      onHighlight(px, py, radius, i);
      continue;
    }
    const alpha = opacityOf(i);
    const j = i * 4;
    const own = unread ? unreadRgb : isZero(i) ? zeroRgb : null;
    if (own !== null) onPoint(px, py, own[0], own[1], own[2], alpha, radius, i, depthOfDot(i));
    else onPoint(px, py, colors[j], colors[j + 1], colors[j + 2], alpha, radius, i, depthOfDot(i));
    written++;
  }

  return { drawn: written, skipped: Math.max(0, n - written) };
}

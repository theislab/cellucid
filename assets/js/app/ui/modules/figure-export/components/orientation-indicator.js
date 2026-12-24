/**
 * @fileoverview 3D orientation indicator for figure export (SVG + Canvas).
 *
 * For 3D exports, showing camera orientation improves reproducibility.
 * This component renders a small axis triad (X, Y, Z: the embedding's own
 * axes), the embedding it shows ("UMAP": a 3-D figure has no axis titles to
 * name it) and (when available) orbit/freefly angles in the plot corner,
 * without touching the main render loop. A name wider than the badge widens
 * it, so nothing is cut. The SVG and the canvas draw one layout (`placeBadge`,
 * `axisMarks`).
 *
 * The badge is written at the figure's text size, smaller only where the plot
 * is small: there it takes a quarter of the plot's shorter side, so a grid
 * panel is not covered by a badge sized for a whole figure. Where the plot is
 * drawn larger than the pane it was taken from (`plotScale`, plot px per
 * viewport px, `createPlotPlacement`), it grows with the plot, as the points do.
 *
 * @module ui/modules/figure-export/components/orientation-indicator
 */

import { escapeXml } from '../../../../utils/dom-utils.js';
import { clamp } from '../../../../utils/number-utils.js';
import { assertCameraState } from '../../../../../rendering/camera-state-contract.js';
import { LIGHT_INK } from '../utils/figure-ink.js';
import { estimateTextWidth } from '../../../../../utils/text-measure.js';
import { ContractError } from '../../../../../utils/errors.js';

/**
 * @typedef {object} PlotRect
 * @property {number} x
 * @property {number} y
 * @property {number} width
 * @property {number} height
 */

function toDegrees(rad) {
  return (Number(rad) * 180) / Math.PI;
}

function normalizeDegrees(deg) {
  let d = Number(deg);
  if (!Number.isFinite(d)) return 0;
  while (d <= -180) d += 360;
  while (d > 180) d -= 360;
  return d;
}

/**
 * Transform a world-space direction vector by the rotation part of a view matrix.
 * @param {Float32Array} viewMatrix - column-major mat4
 * @param {[number, number, number]} v - direction vector (x,y,z)
 * @returns {[number, number, number]} camera-space direction
 */
function transformDirection(viewMatrix, v) {
  const m = viewMatrix;
  const x = v[0];
  const y = v[1];
  const z = v[2];
  // Column-major mat4 × vec4(x,y,z,0) (ignore translation)
  return [
    m[0] * x + m[4] * y + m[8] * z,
    m[1] * x + m[5] * y + m[9] * z,
    m[2] * x + m[6] * y + m[10] * z,
  ];
}

function length2(x, y) {
  return Math.sqrt(x * x + y * y) || 1;
}

/**
 * Cross-browser rounded rectangle path helper.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x
 * @param {number} y
 * @param {number} w
 * @param {number} h
 * @param {number} r
 */
function beginRoundRectPath(ctx, x, y, w, h, r) {
  const rr = clamp(r, 0, Math.min(w, h) / 2);
  if (typeof ctx.roundRect === 'function') {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, rr);
    return;
  }
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** The most of a plot's shorter side the badge takes to be written at the figure's text size. */
const BADGE_PLOT_SHARE = 0.25;

/**
 * The badge in a plot: how far it is scaled (figure px per px it is laid out
 * in), and its layout in the plot's rectangle at that scale, from its own
 * top-left corner, drawn under `translate(plotRect.x, plotRect.y)
 * scale(scale)`; null where the plot is too small for one.
 *
 * @param {object} options - `badgeLayout`'s, with
 * @param {PlotRect} options.plotRect
 * @param {number} options.plotScale - plot px per viewport px
 */
function placeBadge({ plotRect, plotScale, ...options }) {
  if (typeof plotScale !== 'number' || !Number.isFinite(plotScale) || plotScale <= 0) {
    throw new ContractError('orientation-plot-scale', 'Orientation indicator plotScale must be a finite positive number.');
  }
  const layoutAt = scale => badgeLayout({
    plotRect: { x: 0, y: 0, width: plotRect.width / scale, height: plotRect.height / scale }, ...options,
  });
  const whole = layoutAt(1);
  const fitting = whole === null ? 0 : (BADGE_PLOT_SHARE * Math.min(plotRect.width, plotRect.height)) / whole.height;
  const scale = Math.max(plotScale, Math.min(1, fitting));
  const badge = layoutAt(scale);
  return badge === null ? null : { scale, ...badge };
}

/**
 * The box the badge takes in a plot, in the plot's px; null where the plot is too small for one.
 *
 * @param {Parameters<typeof placeBadge>[0]} options
 * @returns {import('../../../../../utils/label-places.js').Box|null}
 */
export function orientationBox(options) {
  const badge = placeBadge(options);
  if (badge === null) return null;
  const left = options.plotRect.x + badge.x * badge.scale;
  const top = options.plotRect.y + badge.y * badge.scale;
  return { left, top, right: left + badge.width * badge.scale, bottom: top + badge.height * badge.scale };
}

/**
 * @param {any} cameraState
 */
function getAngleLines(cameraState) {
  const exactState = assertCameraState(cameraState, 'Orientation-indicator camera state');
  const nav = exactState.navigationMode;
  if (nav === 'orbit') {
    const theta = exactState.orbit.theta;
    const phi = exactState.orbit.phi;
    const az = normalizeDegrees(toDegrees(theta));
    const el = clamp(normalizeDegrees(90 - toDegrees(phi)), -90, 90);
    return [`az ${az.toFixed(0)}°`, `el ${el.toFixed(0)}°`];
  }
  if (nav === 'free') {
    const yaw = exactState.freefly.yaw;
    const pitch = exactState.freefly.pitch;
    const az = normalizeDegrees(toDegrees(yaw));
    const el = clamp(normalizeDegrees(toDegrees(pitch)), -90, 90);
    return [`yaw ${az.toFixed(0)}°`, `pit ${el.toFixed(0)}°`];
  }
  return [];
}

/**
 * The badge laid out in a plot's rectangle (`placeBadge`): its box, the triad's centre and radius, and its text lines (the embedding's
 * name, then the angles) with their baseline; null where the plot is too
 * small for one. The triad is centred between the badge's top and its text,
 * as large as leaves room for an axis letter on any side. The name's line is
 * added below that room, so the triad is as large with it as without.
 */
function badgeLayout({ plotRect, fontSize, sizePx, marginPx, padPx, cameraState, embeddingName }) {
  const fs = clamp(Math.round(Number(fontSize) || 11), 6, 48);
  const margin = clamp(Math.round(Number.isFinite(marginPx) ? marginPx : (fs * 0.9)), 8, 18);
  const maxSize = Math.floor(Math.min(plotRect.width, plotRect.height) - margin * 2);
  if (!Number.isFinite(maxSize) || maxSize < 50) return null;

  const suggestedSize = Number.isFinite(sizePx) ? sizePx : (fs * 7);
  const size = clamp(Math.round(suggestedSize), 76, Math.min(160, maxSize));
  const pad = clamp(Math.round(Number.isFinite(padPx) ? padPx : (fs * 0.7)), 6, Math.max(6, Math.round(size * 0.18)));
  const named = typeof embeddingName === 'string' && embeddingName.trim() !== '';
  const lines = [...(named ? [embeddingName.trim()] : []), ...getAngleLines(cameraState)];
  const lineH = Math.max(10, Math.round(fs * 1.15));
  const height = size + (named ? lineH : 0);
  const textWidth = Math.max(0, ...lines.map(line => estimateTextWidth(line, fs)));
  const width = Math.max(size, Math.ceil(textWidth + pad * 2));
  const x = plotRect.x + plotRect.width - width - margin;
  const y = plotRect.y + margin;
  // Capitals and digits rise three quarters of the font size over their baseline.
  const textBlockH = lines.length ? ((lines.length - 1) * lineH + fs * 0.75) : 0;
  const triadRoom = height - pad - textBlockH;
  const labelPad = clamp(Math.round(fs * 0.55), 5, 10);
  const labelReach = labelPad + fs * 0.4 + pad / 3;
  return {
    fs,
    x,
    y,
    width,
    height,
    cx: x + width / 2,
    cy: y + triadRoom / 2,
    radius: Math.max(10, Math.min(size * 0.38, triadRoom / 2 - labelReach)),
    labelPad,
    axisStrokeWidth: Math.max(2, Math.round(fs / 5)),
    cornerR: clamp(Math.round(fs * 0.55), 6, 10),
    lines,
    lineH,
    baseY: y + height - pad,
  };
}

/**
 * The triad's three axes as they are drawn, the one pointing furthest away
 * first: each its color, opacity (a depth cue), end, and letter with where it
 * stands and which of its sides stands there.
 *
 * @param {Float32Array} viewMatrix
 * @param {{cx: number, cy: number, radius: number, labelPad: number}} badge
 * @returns {Array<{name: string, color: string, opacity: number, x2: number, y2: number, lx: number, ly: number, side: 'start'|'middle'|'end'}>}
 */
function axisMarks(viewMatrix, { cx, cy, radius, labelPad }) {
  return [
    { name: 'X', v: transformDirection(viewMatrix, [1, 0, 0]), color: '#ef4444' },
    { name: 'Y', v: transformDirection(viewMatrix, [0, 1, 0]), color: '#22c55e' },
    { name: 'Z', v: transformDirection(viewMatrix, [0, 0, 1]), color: '#3b82f6' },
  ]
    .sort((a, b) => (b.v[2] || 0) - (a.v[2] || 0))
    .map(({ name, v, color }) => {
      const length = length2(v[0], v[1]);
      const ux = v[0] / length;
      const uy = -v[1] / length;
      return {
        name,
        color,
        opacity: clamp(0.35 + (1 - (v[2] + 1) / 2) * 0.65, 0.35, 1),
        x2: cx + ux * radius,
        y2: cy + uy * radius,
        lx: cx + ux * (radius + labelPad),
        ly: cy + uy * (radius + labelPad),
        side: ux > 0.25 ? 'start' : (ux < -0.25 ? 'end' : 'middle'),
      };
    });
}

/**
 * The size of the badge's text in a figure whose base text is
 * `baseFontSizePx`, a little under it as the ticks' is, as the PNG, the SVG
 * and the preview each draw it.
 *
 * @param {number} baseFontSizePx
 * @returns {number}
 */
export function orientationFontSize(baseFontSizePx) {
  return clamp(Math.round(baseFontSizePx * 0.9), 6, 22);
}

/**
 * Render a compact SVG orientation widget.
 *
 * @param {object} options
 * @param {PlotRect} options.plotRect
 * @param {number} options.plotScale - plot px per viewport px (`createPlotPlacement`)
 * @param {Float32Array} options.viewMatrix
 * @param {any} options.cameraState
 * @param {string} [options.fontFamily]
 * @param {number} [options.fontSize] - scaled with the badge (`placeBadge`)
 * @param {string|null} [options.embeddingName] - the embedding shown ("UMAP"), named above the angles
 * @returns {string}
 */
export function renderSvgOrientationIndicator({
  plotRect: figurePlotRect,
  plotScale,
  viewMatrix,
  cameraState,
  fontFamily = 'Arial, Helvetica, sans-serif',
  fontSize = 11,
  sizePx = null,
  marginPx = null,
  padPx = null,
  embeddingName = null,
  ink = LIGHT_INK
}) {
  const textColor = ink.surfaceInk;
  if (!figurePlotRect || !viewMatrix) return '';
  const badge = placeBadge({ plotRect: figurePlotRect, plotScale, fontSize, sizePx, marginPx, padPx, cameraState, embeddingName });
  if (badge === null) return '';
  const { scale, fs, x, y, width, height, cx, cy, axisStrokeWidth, cornerR, lines, lineH, baseY } = badge;

  const parts = [];
  parts.push(
    `<g transform="translate(${figurePlotRect.x} ${figurePlotRect.y}) scale(${scale})" ` +
    `font-family="${escapeXml(fontFamily)}" font-size="${fs}" fill="${escapeXml(textColor)}">`
  );
  parts.push(`<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${cornerR}" fill="${ink.surface}" fill-opacity="0.85" stroke="${ink.frame}" stroke-width="1"/>`);

  for (const axis of axisMarks(viewMatrix, badge)) {
    parts.push(`<line x1="${cx}" y1="${cy}" x2="${axis.x2}" y2="${axis.y2}" stroke="${axis.color}" stroke-width="${axisStrokeWidth}" stroke-linecap="round" opacity="${axis.opacity.toFixed(3)}"/>`);
    parts.push(`<text x="${axis.lx}" y="${axis.ly}" text-anchor="${axis.side}" dominant-baseline="middle" fill="${axis.color}" font-weight="600" opacity="${axis.opacity.toFixed(3)}" stroke="none">${axis.name}</text>`);
  }

  for (let i = 0; i < lines.length; i++) {
    const textY = baseY - (lines.length - 1 - i) * lineH;
    parts.push(`<text x="${cx}" y="${textY}" text-anchor="middle" fill="${ink.surfaceInk}" stroke="none">${escapeXml(lines[i])}</text>`);
  }

  parts.push(`</g>`);
  return parts.join('');
}

/**
 * Draw a compact orientation widget on Canvas2D.
 *
 * @param {object} options
 * @param {CanvasRenderingContext2D} options.ctx
 * @param {PlotRect} options.plotRect
 * @param {number} options.plotScale - plot px per viewport px (`createPlotPlacement`)
 * @param {Float32Array} options.viewMatrix
 * @param {any} options.cameraState
 * @param {string} [options.fontFamily]
 * @param {number} [options.fontSize] - scaled with the badge (`placeBadge`)
 * @param {string|null} [options.embeddingName] - the embedding shown ("UMAP"), named above the angles
 */
export function drawCanvasOrientationIndicator({
  ctx,
  plotRect: figurePlotRect,
  plotScale,
  viewMatrix,
  cameraState,
  fontFamily = 'Arial, Helvetica, sans-serif',
  fontSize = 11,
  sizePx = null,
  marginPx = null,
  padPx = null,
  embeddingName = null,
  ink = LIGHT_INK
}) {
  if (!ctx || !figurePlotRect || !viewMatrix) return;
  const badge = placeBadge({ plotRect: figurePlotRect, plotScale, fontSize, sizePx, marginPx, padPx, cameraState, embeddingName });
  if (badge === null) return;
  const { scale, fs, x, y, width, height, cx, cy, axisStrokeWidth, cornerR, lines, lineH, baseY } = badge;

  ctx.save();
  ctx.translate(figurePlotRect.x, figurePlotRect.y);
  ctx.scale(scale, scale);
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = ink.surface;
  ctx.strokeStyle = ink.frame;
  ctx.lineWidth = 1;
  beginRoundRectPath(ctx, x, y, width, height, cornerR);
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.stroke();

  for (const axis of axisMarks(viewMatrix, badge)) {
    ctx.globalAlpha = axis.opacity;
    ctx.strokeStyle = axis.color;
    ctx.lineWidth = axisStrokeWidth;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(axis.x2, axis.y2);
    ctx.stroke();
    ctx.fillStyle = axis.color;
    ctx.font = `600 ${fs}px ${fontFamily}`;
    ctx.textAlign = axis.side === 'middle' ? 'center' : (axis.side === 'start' ? 'left' : 'right');
    ctx.textBaseline = 'middle';
    ctx.fillText(axis.name, axis.lx, axis.ly);
  }

  ctx.globalAlpha = 1;
  ctx.fillStyle = ink.surfaceInk;
  ctx.font = `${fs}px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  for (let i = 0; i < lines.length; i++) {
    const textY = baseY - (lines.length - 1 - i) * lineH;
    ctx.fillText(lines[i], cx, textY);
  }

  ctx.restore();
}

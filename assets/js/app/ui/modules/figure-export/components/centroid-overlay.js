/**
 * @fileoverview The centroids of a figure outside its point pass: their
 * labels, in every format, and their discs in the preview's sketch.
 *
 * The viewer draws the centroids as a point layer of their own (larger) and
 * their labels over the whole pane. A figure draws the discs with its cells
 * (`renderers/plot-points.js`, `renderers/svg-point-markup.js`) and the
 * labels here, after every disc, with the same projection. A label stands over
 * its centroid, or where another is, as near as it finds room, a line leading
 * to its cells when it is away from them: the one placement of names
 * (`utils/label-places.js`) that the page's labels have too
 * (`rendering/centroid-labels.js`). One that finds none is left out, and
 * counted (`centroidLabelsOf`).
 *
 * This module is intentionally small and pure: it does not query global DOM
 * state and relies on the caller to provide centroid buffers + label strings.
 *
 * @module ui/modules/figure-export/components/centroid-overlay
 */

import { escapeXml } from '../../../../utils/dom-utils.js';
import { LABEL_LINE_WIDTH, labelBox, nameRoom, placeLabels } from '../../../../../utils/label-places.js';
import { shortNames } from '../../../../../utils/short-names.js';
import { textMeasureIn } from '../../../../../utils/text-measure.js';
import { forEachProjectedPoint } from '../utils/point-projector.js';
import { centroidPointSize } from '../utils/point-size.js';
import { CENTROID_OUTLINE_SHARE } from '../../../../../rendering/shaders/centroid-shaders.js';

/**
 * @typedef {object} CentroidLabelView
 * @property {Float32Array|null} positions
 * @property {Uint8Array|null} colors
 * @property {string[]} labelTexts
 * @property {number[]} labelCells - How many cells each one names: the most are placed first
 * @property {any} renderState
 * @property {{x: number, y: number, width: number, height: number}} plotRect
 * @property {{enabled?: boolean, x?: number, y?: number, width?: number, height?: number}|null} crop
 * @property {string} fontFamily
 * @property {number} labelFontSizePx
 * @property {ReadonlyArray<import('../../../../../utils/label-places.js').Box>} taken - What stands over the plot's cells already
 *
 * @typedef {{text: string} & import('../../../../../utils/label-places.js').LabelPlace} PlacedLabel
 */

/**
 * The labels of a view's centroids and where they stand, in plot units: of
 * every shown centroid in the plot that has a text, a long one cut as on the
 * page (`nameRoom`).
 *
 * @param {CentroidLabelView} view
 * @returns {{labels: PlacedLabel[], leftOut: number}} `leftOut`: how many find no room
 */
export function centroidLabelsOf({ positions, colors, labelTexts, labelCells, renderState, plotRect, crop, fontFamily, labelFontSizePx, taken }) {
  /** @type {Array<{text: string, x: number, y: number, cells: number}>} */
  const shown = [];
  if (!positions || !colors || !renderState?.mvpMatrix) return { labels: [], leftOut: 0 };
  const measureText = textMeasureIn(fontFamily);
  const measure = text => measureText(text, labelFontSizePx);
  const names = shortNames(labelTexts, nameRoom(labelFontSizePx, plotRect.width), measure);
  forEachProjectedPoint({
    positions,
    // Centroids are XYZ triples in every dimension.
    dimension: 3,
    colors,
    // A centroid's alpha byte is its opacity (0: its category is hidden).
    colorAlpha: 'opacity',
    renderState,
    plotRect,
    pointDiameterViewportPx: centroidPointSize(renderState),
    crop,
    onPoint: (x, y, r, g, b, a, radius, index) => {
      const text = names[index];
      if (text) shown.push({ text, x, y, cells: labelCells[index] });
    },
  });
  shown.sort((a, b) => b.cells - a.cells);
  const places = placeLabels(shown.map(({ text, x, y }) => labelBox({ x, y }, measure(text), labelFontSizePx)), null, {
    left: plotRect.x, top: plotRect.y, right: plotRect.x + plotRect.width, bottom: plotRect.y + plotRect.height,
  }, taken);
  const labels = shown.flatMap(({ text }, at) => {
    const place = places[at];
    return place === null ? [] : [{ text, ...place }];
  });
  return { labels, leftOut: shown.length - labels.length };
}

/**
 * Render the centroids' labels as SVG markup (plot-space coordinates).
 *
 * @param {{labels: PlacedLabel[], fontFamily: string, labelFontSizePx: number, labelColor: string, haloColor: string}} drawn - The labels as `centroidLabelsOf` places them
 * @returns {string}
 */
export function renderSvgCentroidLabels({ labels, fontFamily, labelFontSizePx: labelSize, labelColor, haloColor }) {
  const haloW = Math.max(1.5, Math.round(labelSize * 0.28));

  if (labels.length === 0) return '';
  const parts = [];
  // The lines first, under every name.
  const lines = labels.map(({ line }) => (line === null ? '' : `M${line.from.x.toFixed(2)} ${line.from.y.toFixed(2)}L${line.to.x.toFixed(2)} ${line.to.y.toFixed(2)}`)).join('');
  if (lines !== '') {
    const width = LABEL_LINE_WIDTH * labelSize;
    for (const [color, wide] of [[haloColor, width + haloW], [labelColor, width]]) {
      parts.push(`<path d="${lines}" stroke="${escapeXml(color)}" stroke-width="${wide.toFixed(2)}" fill="none"/>`);
    }
  }
  for (const { text, x, y } of labels) {
    const place = `x="${x.toFixed(2)}" y="${y.toFixed(2)}" font-size="${labelSize}" text-anchor="middle" dy="0.35em"`;
    // Draw a halo for readability, then the label on top.
    parts.push(
      `<text ${place} stroke="${escapeXml(haloColor)}" stroke-width="${haloW}" stroke-linejoin="round" fill="none">${escapeXml(text)}</text>`,
      `<text ${place} fill="${escapeXml(labelColor)}">${escapeXml(text)}</text>`
    );
  }
  return `<g font-family="${escapeXml(fontFamily)}" fill="${escapeXml(labelColor)}">${parts.join('')}</g>`;
}

/**
 * Fill one disc, its outline inside it as the screen draws it.
 *
 * @param {CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D} ctx
 * @param {import('../utils/centroid-discs.js').CentroidDisc} disc
 * @param {string} outline
 */
function fillDisc(ctx, { x, y, radius, rgb }, outline) {
  const outlineW = radius * CENTROID_OUTLINE_SHARE;
  ctx.fillStyle = `rgb(${rgb.join(',')})`;
  ctx.strokeStyle = outline;
  ctx.lineWidth = outlineW;
  ctx.beginPath();
  ctx.arc(x, y, radius - outlineW / 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

/**
 * Draw the centroids' discs of the preview's sketch on a Canvas2D context
 * (plot-space coordinates), each cut where a nearer cell's dot lies over it.
 *
 * @param {CanvasRenderingContext2D} ctx - scaled and moved, not turned
 * @param {ReadonlyArray<import('../utils/centroid-discs.js').CentroidDisc>} discs - `centroidDiscsOf`
 * @param {string} outline - the color of their outline, the figure's text ink (`#rrggbb`)
 */
export function drawCanvasCentroidDiscs(ctx, discs, outline) {
  for (const disc of discs) {
    const { x, y, radius, opacity, covers } = disc;
    ctx.save();
    ctx.globalAlpha *= opacity;
    if (covers.length === 0) {
      fillDisc(ctx, disc, outline);
    } else {
      // Cut on a canvas of its own, on the same pixels, so that what the
      // figure shows beneath the disc stays.
      const { a: scaleX, d: scaleY, e: moveX, f: moveY } = ctx.getTransform();
      const left = Math.floor((x - radius) * scaleX + moveX);
      const top = Math.floor((y - radius) * scaleY + moveY);
      const cut = new OffscreenCanvas(Math.ceil(2 * radius * scaleX) + 1, Math.ceil(2 * radius * scaleY) + 1);
      const cutCtx = /** @type {OffscreenCanvasRenderingContext2D} */ (cut.getContext('2d'));
      cutCtx.setTransform(scaleX, 0, 0, scaleY, moveX - left, moveY - top);
      fillDisc(cutCtx, disc, outline);
      cutCtx.globalCompositeOperation = 'destination-out';
      cutCtx.beginPath();
      for (let k = 0; k < covers.length; k += 3) {
        cutCtx.moveTo(covers[k] + covers[k + 2], covers[k + 1]);
        cutCtx.arc(covers[k], covers[k + 1], covers[k + 2], 0, Math.PI * 2);
      }
      cutCtx.fill();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(cut, left, top);
    }
    ctx.restore();
  }
}

/**
 * Draw the centroids' labels on a Canvas2D context (plot-space coordinates).
 *
 * @param {{ctx: CanvasRenderingContext2D, labels: PlacedLabel[], fontFamily: string, labelFontSizePx: number, labelColor: string, haloColor: string}} drawn -
 *   The labels as `centroidLabelsOf` places them
 */
export function drawCanvasCentroidLabels({ ctx, labels, fontFamily, labelFontSizePx: labelSize, labelColor, haloColor }) {
  const strokeW = Math.max(1, Math.round(labelSize * 0.28));

  ctx.save();
  ctx.font = `${labelSize}px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.lineWidth = strokeW;
  ctx.strokeStyle = haloColor;
  ctx.fillStyle = labelColor;
  // The lines first, under every name, in the halo and the ink of the names.
  ctx.beginPath();
  for (const { line } of labels) {
    if (line === null) continue;
    ctx.moveTo(line.from.x, line.from.y);
    ctx.lineTo(line.to.x, line.to.y);
  }
  for (const [color, width] of [[haloColor, LABEL_LINE_WIDTH * labelSize + strokeW], [labelColor, LABEL_LINE_WIDTH * labelSize]]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }
  // Halo + fill.
  ctx.lineWidth = strokeW;
  ctx.strokeStyle = haloColor;
  for (const { text, x, y } of labels) {
    ctx.strokeText(text, x, y + labelSize * 0.35);
    ctx.fillText(text, x, y + labelSize * 0.35);
  }
  ctx.restore();
}

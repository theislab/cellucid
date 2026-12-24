/**
 * @fileoverview The scale bar of a tissue in a figure: the bar the view
 * shows (`rendering/scale-bars.js`), of a length that is round at the
 * figure's own size, over the plot's bottom edge.
 *
 * It stands in the bottom left corner. The keys of the overlays, which a
 * figure without a legend draws in the plot, come first in theirs (the PAGA
 * graph's bottom left, the vector field's bottom right): the bar then takes
 * the free corner, or the middle.
 *
 * One plan, two drawers: the SVG and the canvas draw `planFigureScaleBar`'s
 * numbers, its text at an estimated width, and measure nothing, so the two
 * formats agree.
 *
 * @module ui/modules/figure-export/components/scale-bar
 */

import { escapeXml } from '../../../../utils/dom-utils.js';
import { SCALE_BAR_SHARE, flatUnitLength, scaleBarOf } from '../../../../../rendering/scale-bars.js';
import { createPlotPlacement } from '../utils/plot-fit.js';
import { estimateTextWidth } from '../../../../../utils/text-measure.js';

/** How far the bar stands from the plot's edges, and how thick it is, in font sizes. */
const INSET = 1;
const THICKNESS = 0.25;
/** The room between the text's baseline and the bar, in font sizes. */
const GAP = 0.4;

/**
 * @typedef {object} FigureScaleBar
 * @property {string} text - "500 µm"
 * @property {number} x - the bar's left end
 * @property {number} y - its top
 * @property {number} length
 * @property {number} thickness
 * @property {number} textX - the middle of the text
 * @property {number} textY - its baseline
 */

/**
 * @param {object} options
 * @param {number|null} options.micrometerLength - of a micrometer in the drawn space; null for a view without a bar
 * @param {object} options.renderState
 * @param {{x: number, y: number, width: number, height: number}} options.plotRect
 * @param {object|null} options.crop
 * @param {number} options.fontSizePx
 * @param {{pagaKey: boolean, vectorKey: boolean}} options.inPlot - the keys drawn in the plot's corners
 * @returns {FigureScaleBar|null}
 */
export function planFigureScaleBar({ micrometerLength, renderState, plotRect, crop, fontSizePx, inPlot }) {
  if (micrometerLength === null) return null;
  const { scale } = createPlotPlacement({ renderState, plotRect, crop });
  const unit = flatUnitLength(renderState.mvpMatrix, renderState.viewportWidth, renderState.viewportHeight) * scale;
  const bar = scaleBarOf(unit * micrometerLength, Math.min(plotRect.width, plotRect.height) * SCALE_BAR_SHARE);
  if (bar === null) return null;
  const inset = fontSizePx * INSET;
  const thickness = fontSizePx * THICKNESS;
  // Its text may be the wider of the two: what stands in the corner is both.
  const width = Math.max(bar.length, estimateTextWidth(bar.text, fontSizePx));
  const room = plotRect.width - width;
  const left = plotRect.x + (!inPlot.pagaKey ? inset : inPlot.vectorKey ? room / 2 : room - inset);
  const x = left + (width - bar.length) / 2;
  const y = plotRect.y + plotRect.height - inset - thickness;
  return { text: bar.text, x, y, length: bar.length, thickness, textX: x + bar.length / 2, textY: y - fontSizePx * GAP };
}

/**
 * The box a bar and its length take in the plot.
 *
 * @param {NonNullable<ReturnType<typeof planFigureScaleBar>>} bar
 * @param {number} fontSizePx
 * @returns {import('../../../../../utils/label-places.js').Box}
 */
export function scaleBarBox({ text, x, y, length, thickness, textX, textY }, fontSizePx) {
  const half = estimateTextWidth(text, fontSizePx) / 2;
  return { left: Math.min(x, textX - half), right: Math.max(x + length, textX + half), top: textY - fontSizePx, bottom: y + thickness };
}

/**
 * The bar as SVG markup, its halo beneath it as the centroid labels have one.
 *
 * @param {FigureScaleBar} bar
 * @param {{fontFamily: string, fontSizePx: number, color: string, haloColor: string}} style
 * @returns {string}
 */
export function renderSvgScaleBar(bar, { fontFamily, fontSizePx, color, haloColor }) {
  const halo = fontSizePx * 0.25;
  return (
    `<g class="cellucid-scale-bar" fill="${color}">` +
    `<rect x="${bar.x}" y="${bar.y}" width="${bar.length}" height="${bar.thickness}" stroke="${haloColor}" stroke-width="${halo / 2}" paint-order="stroke"/>` +
    `<text x="${bar.textX}" y="${bar.textY}" text-anchor="middle" font-family="${escapeXml(fontFamily)}" font-size="${fontSizePx}" ` +
    `stroke="${haloColor}" stroke-width="${halo}" stroke-linejoin="round" paint-order="stroke">${escapeXml(bar.text)}</text>` +
    '</g>'
  );
}

/**
 * The bar drawn on a Canvas2D context, as `renderSvgScaleBar` writes it.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {FigureScaleBar} bar
 * @param {{fontFamily: string, fontSizePx: number, color: string, haloColor: string}} style
 */
export function drawCanvasScaleBar(ctx, bar, { fontFamily, fontSizePx, color, haloColor }) {
  const halo = fontSizePx * 0.25;
  ctx.save();
  ctx.fillStyle = color;
  ctx.strokeStyle = haloColor;
  ctx.lineJoin = 'round';
  ctx.lineWidth = halo / 2;
  ctx.strokeRect(bar.x, bar.y, bar.length, bar.thickness);
  ctx.fillRect(bar.x, bar.y, bar.length, bar.thickness);
  ctx.font = `${fontSizePx}px ${fontFamily}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.lineWidth = halo;
  ctx.strokeText(bar.text, bar.textX, bar.textY);
  ctx.fillText(bar.text, bar.textX, bar.textY);
  ctx.restore();
}

/**
 * @fileoverview The "n = N selected" badge drawn over an exported plot.
 *
 * WHY THIS IS SHARED:
 * The badge is a count claim about the plot it sits on, so each plot counts
 * its own snapshot (`highlightedCellsDrawn`, `rendering/highlighted-cells.js`:
 * highlighted, shown by that view's own filters, and placed by its embedding):
 * the active view's count would be wrong for every other panel of a grid. A
 * figure draws every cell its view shows, so the count is of the page's cells
 * there whatever level of detail the screen draws at.
 *
 * The geometry lives here too, so the SVG rectangle and the Canvas rectangle
 * are the same rectangle, and so do the two drawers of it
 * (`renderSvgSelectionBadge`, `drawCanvasSelectionBadge`), which the PNG, the
 * SVG and the export preview all call, so no format draws other corners or
 * another rectangle.
 *
 * @module ui/modules/figure-export/utils/selection-badge
 */

import { formatCount } from '../../../../../utils/format-units.js';
import { escapeXml } from '../../../../utils/dom-utils.js';

/** Inset of the badge from the top-left corner of the plot (px). */
const BADGE_INSET = 8;

/** Padding between the badge border and its text (px). */
const BADGE_PADDING = 6;

/** Narrowest badge that still fits a short count (px). */
const BADGE_MIN_WIDTH = 90;

/**
 * Text and geometry for one selection badge, or null when nothing is selected.
 *
 * @param {object} options
 * @param {number} options.count
 * @param {{ x: number; y: number; width: number; height: number }} options.plotRect
 * @param {number} options.fontSizePx
 * @returns {{
 *   label: string;
 *   x: number;
 *   y: number;
 *   width: number;
 *   height: number;
 *   textX: number;
 *   textY: number;
 * }|null}
 */
export function buildSelectionBadge({ count, plotRect, fontSizePx }) {
  if (!Number.isSafeInteger(count) || count <= 0) return null;

  const label = `n = ${formatCount(count)} selected`;
  const height = Math.max(16, Math.round(fontSizePx * 1.35));
  const width = Math.min(
    Math.max(1, plotRect.width - BADGE_INSET * 2),
    Math.max(
      BADGE_MIN_WIDTH,
      Math.round(label.length * (fontSizePx * 0.62) + BADGE_PADDING * 2)
    )
  );
  const x = plotRect.x + BADGE_INSET;
  const y = plotRect.y + BADGE_INSET;

  return {
    label,
    x,
    y,
    width,
    height,
    textX: x + BADGE_PADDING,
    textY: y + height - BADGE_PADDING,
  };
}

/**
 * The badge as SVG markup.
 *
 * @param {NonNullable<ReturnType<typeof buildSelectionBadge>>} badge
 * @param {string} fontFamily
 * @param {number} fontSize
 * @param {import('./figure-ink.js').FigureInk} ink
 * @returns {string}
 */
export function renderSvgSelectionBadge(badge, fontFamily, fontSize, ink) {
  return (
    `<g font-family="${escapeXml(fontFamily)}" font-size="${fontSize}" fill="${ink.surfaceInk}">` +
    `<rect x="${badge.x}" y="${badge.y}" width="${badge.width}" height="${badge.height}" fill="${ink.surface}" fill-opacity="0.85" stroke="${ink.frame}" stroke-width="1"/>` +
    `<text x="${badge.textX}" y="${badge.textY}" stroke="none">${escapeXml(badge.label)}</text>` +
    `</g>`
  );
}

/**
 * The badge drawn on a Canvas2D context, as `renderSvgSelectionBadge` writes it.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {NonNullable<ReturnType<typeof buildSelectionBadge>>} badge
 * @param {string} fontFamily
 * @param {number} fontSize
 * @param {import('./figure-ink.js').FigureInk} ink
 */
export function drawCanvasSelectionBadge(ctx, badge, fontFamily, fontSize, ink) {
  ctx.save();
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = ink.surface;
  ctx.fillRect(badge.x, badge.y, badge.width, badge.height);
  ctx.globalAlpha = 1;
  ctx.strokeStyle = ink.frame;
  ctx.lineWidth = 1;
  ctx.strokeRect(badge.x, badge.y, badge.width, badge.height);
  ctx.fillStyle = ink.surfaceInk;
  ctx.font = `${fontSize}px ${fontFamily}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(badge.label, badge.textX, badge.textY);
  ctx.restore();
}

/**
 * Sidebar sizing constants & helpers.
 *
 * Centralized here to keep sidebar width behavior consistent across features
 * (sidebar resize, floating panels that mimic sidebar modules, etc.).
 */

import { clamp } from './utils/number-utils.js';
import { ContractError } from '../utils/errors.js';

export const SIDEBAR_MIN_WIDTH_PX = 280;
export const SIDEBAR_MAX_WIDTH_PX = 560; // 2x the minimum width

/**
 * The window widths the stylesheet lays the sidebar out by
 * (`layouts/_responsive.css`), as media queries, asked when a decision is
 * made (`utils/media-query.js`). Up to `SIDEBAR_COMPACT_QUERY` the resize
 * handle is hidden and the sidebar takes the width the screen gives it; up to
 * `PHONE_LAYOUT_QUERY` the open sidebar is a sheet over the whole screen.
 */
export const SIDEBAR_COMPACT_QUERY = '(max-width: 900px)';
export const PHONE_LAYOUT_QUERY = '(max-width: 720px)';

/**
 * Clamp a width to the sidebar's resize limits.
 * @param {number} widthPx
 * @returns {number}
 */
export function clampSidebarWidthPx(widthPx) {
  if (typeof widthPx !== 'number' || !Number.isFinite(widthPx)) {
    throw new ContractError('sidebar-width', 'Sidebar width must be a finite number.');
  }
  return clamp(widthPx, SIDEBAR_MIN_WIDTH_PX, SIDEBAR_MAX_WIDTH_PX);
}

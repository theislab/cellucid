/**
 * @fileoverview The ink of what stands on a plot: the categories' names, the
 * scale bar and the centroids' outline on the screen, and every text and line
 * of a figure (`app/ui/modules/figure-export/utils/figure-ink.js`). The plot's
 * background is chosen apart from the page's theme, so the ink follows the
 * background: dark on a light one, light on a dark one, and a view and its
 * figure are written alike.
 *
 * @module rendering/plot-ink
 */

/** The ink on a light background and on a dark one (`#rrggbb`). */
export const PLOT_INK = Object.freeze({ onLight: '#111111', onDark: '#f3f4f6' });

/** Backgrounds at or above this luma (Rec. 709, of the sRGB channels) are light. */
const LIGHT_BACKGROUND_LUMA = 0.5;

/**
 * Whether what stands on `background` is written in dark ink.
 *
 * @param {ArrayLike<number>} background - RGB, 0 to 1
 * @returns {boolean}
 */
export function isLightBackground(background) {
  return 0.2126 * background[0] + 0.7152 * background[1] + 0.0722 * background[2] >= LIGHT_BACKGROUND_LUMA;
}

/**
 * The ink over `background`.
 *
 * @param {ArrayLike<number>} background - RGB, 0 to 1
 * @returns {string} `#rrggbb`
 */
export function plotInkFor(background) {
  return isLightBackground(background) ? PLOT_INK.onLight : PLOT_INK.onDark;
}

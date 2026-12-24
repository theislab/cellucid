/**
 * @fileoverview The ink a figure writes its annotations in.
 *
 * WHY THIS EXISTS
 * No annotation the export draws — title, axis ticks, axis labels, panel
 * letters, legend text, the plot frame, the selection badge, the "No visible
 * cells" notice — is hard-coded near-black on a near-white frame, which is
 * correct on white paper and unreadable on anything else. The viewer's
 * `Grid (dark)` and `Black` backgrounds are ordinary choices, and `Background:
 * Viewer` carries them into the figure, so a fixed ink would leave a title
 * and axis numbers the reader cannot see.
 *
 * Ink is therefore derived from the figure's own background rather than
 * assumed. The two palettes are the same gray family the export uses
 * (`#111`, `#6b7280`, `#e5e7eb`), mirrored across the luminance midpoint.
 *
 * A transparent figure keeps the light palette: it will be placed on a page
 * whose color this file cannot know, and paper is the safe assumption — the
 * same assumption the centroid-label halo already makes.
 *
 * @module ui/modules/figure-export/utils/figure-ink
 */

import { rgb01OfHex } from '../../../../../utils/hex-color.js';
import { ContractError } from '../../../../../utils/errors.js';
import { PLOT_INK, isLightBackground } from '../../../../../rendering/plot-ink.js';

/**
 * @typedef {object} FigureInk
 * @property {'light'|'dark'} scheme
 * @property {string} text - titles, tick labels, panel letters, legend entries
 * @property {string} mutedText - secondary notices and hidden-category marks
 * @property {string} frame - plot border, legend border, hairlines
 * @property {string} surface - opaque chips drawn over the plot (badge, gizmo)
 * @property {string} surfaceInk - text drawn on `surface`
 * @property {string} halo - the outline that keeps labels legible over points
 */

const LIGHT_INK = Object.freeze({
  scheme: 'light',
  text: PLOT_INK.onLight,
  mutedText: '#6b7280',
  frame: '#e5e7eb',
  surface: '#ffffff',
  surfaceInk: PLOT_INK.onLight,
  halo: '#ffffff',
});

const DARK_INK = Object.freeze({
  scheme: 'dark',
  text: PLOT_INK.onDark,
  mutedText: '#9ca3af',
  frame: '#374151',
  surface: '#111827',
  surfaceInk: PLOT_INK.onDark,
  halo: '#111827',
});

/**
 * The ink palette for one figure.
 *
 * @param {object} options
 * @param {string} options.background - the export background mode
 * @param {string} options.backgroundColor - exact #RRGGBB paper color
 * @returns {FigureInk}
 */
export function resolveFigureInk({ background, backgroundColor }) {
  if (background === 'transparent') return LIGHT_INK;
  const rgb = rgb01OfHex(backgroundColor);
  if (rgb === null) {
    throw new ContractError('figure-ink-background',
      'Figure ink requires an exact #RRGGBB background color.'
    );
  }
  return isLightBackground(rgb) ? LIGHT_INK : DARK_INK;
}

export { LIGHT_INK };

/**
 * The paper a figure has of its own, white or a custom colour (sRGB, 0..1);
 * null for one on the viewer's background or on none (transparent).
 *
 * @param {string} background - the figure's background choice
 * @param {string} backgroundColor - the custom colour, `#rrggbb`; not read for white
 * @returns {Float32Array|null}
 */
export function ownFigurePaper(background, backgroundColor) {
  if (background === 'viewer' || background === 'transparent') return null;
  const rgb = rgb01OfHex(background === 'white' ? '#ffffff' : backgroundColor);
  if (rgb === null) {
    throw new ContractError('figure-ink-background', 'A figure\'s background color must be an exact #rrggbb color.');
  }
  return new Float32Array(rgb);
}

/**
 * The render state a view's points are drawn with in a figure: the view's,
 * with the figure's own paper (`ownFigurePaper`) as the background and the
 * fog's colour where it has one.
 *
 * @param {object} renderState - a view's render state, as the payload holds it
 * @param {string} background
 * @param {string} backgroundColor
 * @returns {object}
 */
export function figurePaperRenderState(renderState, background, backgroundColor) {
  const paper = ownFigurePaper(background, backgroundColor);
  return paper === null ? renderState : { ...renderState, fogColor: paper, bgColor: paper };
}

/**
 * @fileoverview What a figure cannot draw of the density ink.
 *
 * The density ink (`rendering/ink/`, the shader quality `ink`) is not a set
 * of discs: each cell's ink is summed into a density and the density is
 * resolved against the pane's typical one. The PNG and the Hybrid SVG draw
 * it through the screen's own passes (`webgl-point-rasterizer.js`); the two
 * SVG strategies that write each point as a circle (`svg-point-markup.js`)
 * have no circle that is the ink, so a figure in the look with either of
 * them is blocked before anything renders, with the way out named, and the
 * payload contract refuses one (`figure-export-contract.js`).
 *
 * @module app/exports/figure/ink-fidelity
 */

import { SHADER_QUALITY_TRAITS } from '../../../rendering/shader-quality.js';

/** The SVG strategies that write every drawn point as a circle. */
export const VECTOR_POINT_STRATEGIES = Object.freeze(['full-vector', 'optimized-vector']);

/** Reader-facing names of those strategies, as the strategy control shows them. */
const STRATEGY_LABELS = Object.freeze({
  'full-vector': 'Full vector',
  'optimized-vector': 'Optimized vector',
});

/**
 * The blocker a figure in the density ink raises with an SVG strategy that
 * writes circles; none for any other look or strategy (PNG has none).
 *
 * @param {object} options
 * @param {string|null} options.shaderQuality - The quality the viewer draws
 *   the view with (its presented render state); null when unknown.
 * @param {string|null} options.strategy - The SVG strategy the figure is
 *   written with, null for a PNG.
 * @returns {{ title: string; detail: string }[]}
 */
export function buildInkFidelityWarnings({ shaderQuality, strategy }) {
  if (!SHADER_QUALITY_TRAITS[shaderQuality ?? '']?.ink) return [];
  if (!VECTOR_POINT_STRATEGIES.includes(strategy ?? '')) return [];
  return [{
    title: 'Density ink cannot be drawn as vector circles',
    detail:
      `The view is drawn in Density ink, a density summed over the cells, which the ${STRATEGY_LABELS[strategy]} `
      + 'SVG strategy, writing each cell as a circle, cannot draw. Choose the Hybrid strategy or PNG, '
      + 'which draw the ink exactly as the screen does, or another shader quality.',
  }];
}

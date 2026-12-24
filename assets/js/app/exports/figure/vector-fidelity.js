/**
 * @fileoverview What a vector file that writes circles cannot draw.
 *
 * Two of a view's looks are not sets of discs. The density ink
 * (`rendering/ink/`, the shader quality `ink`) sums each cell's ink into a
 * density and resolves it against the pane's typical one; the smoke cloud
 * (`rendering/smoke-cloud/`, the Smoke render mode) is a volume marched ray
 * by ray. The PNG and the Hybrid strategy draw both through the screen's own
 * passes; the two strategies of an SVG or a PDF that write each point as a circle
 * (`svg-point-markup.js`) have no circle that is either, so a figure of one
 * with them is blocked before anything renders, with the way out named, and
 * the payload contract refuses one (`figure-export-contract.js`).
 *
 * @module app/exports/figure/vector-fidelity
 */

import { SHADER_QUALITY_TRAITS } from '../../../rendering/shader-quality.js';

/** The strategies of an SVG or a PDF that write every drawn point as a circle. */
export const VECTOR_POINT_STRATEGIES = Object.freeze(['full-vector', 'optimized-vector']);

/** Reader-facing names of those strategies, as the strategy control shows them. */
const STRATEGY_LABELS = Object.freeze({
  'full-vector': 'Full vector',
  'optimized-vector': 'Optimized vector',
});

/**
 * The blocker a figure of the smoke cloud or in the density ink raises with
 * a strategy that writes circles; none for any other look or strategy
 * (PNG has none).
 *
 * @param {object} options
 * @param {boolean} options.smoke - Whether the view shows the smoke cloud.
 * @param {string|null} options.shaderQuality - The quality the viewer draws
 *   the view with (its presented render state); null when unknown.
 * @param {string|null} options.strategy - The strategy the SVG or PDF
 *   is written with, null for a PNG.
 * @returns {{ title: string; detail: string }[]}
 */
export function buildVectorFidelityWarnings({ smoke, shaderQuality, strategy }) {
  if (!VECTOR_POINT_STRATEGIES.includes(strategy ?? '')) return [];
  if (smoke) {
    return [{
      title: 'The smoke cloud cannot be drawn as vector circles',
      detail:
        `The view is drawn as a volumetric smoke cloud, which the ${STRATEGY_LABELS[strategy]} strategy, `
        + 'writing each cell as a circle, cannot draw. Choose the Hybrid strategy or PNG, which draw the cloud '
        + 'as the screen does, or set "Render mode" to Points.',
    }];
  }
  if (!SHADER_QUALITY_TRAITS[shaderQuality ?? '']?.ink) return [];
  return [{
    title: 'Density ink cannot be drawn as vector circles',
    detail:
      `The view is drawn in Density ink, a density summed over the cells, which the ${STRATEGY_LABELS[strategy]} `
      + 'strategy, writing each cell as a circle, cannot draw. Choose the Hybrid strategy or PNG, '
      + 'which draw the ink exactly as the screen does, or another shader quality.',
  }];
}

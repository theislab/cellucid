/**
 * The 3-D lighting and the fog of a view while the person has set none: what a
 * view of its dimension opens with. A 1-D or 2-D view has no depth for a depth
 * cue to show: its cells are flat dots of the legend's colors, where fog would
 * thin every one of them alike. In a 3-D view both say which cells are near.
 *
 * The renderer draws each view so (`viewer.setLightingStrength(null)`,
 * `viewer.setFogDensity(null)`), and the two sliders show what the view worked
 * in is drawn with (`app/ui/modules/render-controls.js`), so a view switched
 * to another dimension takes that one's, whatever the other views show.
 *
 * @module rendering/opening-depth-cues
 */

/**
 * The preference of either cue while the person has set none. A session, a
 * history step and `setting.set` record it in place of a strength
 * (`#lighting-strength` and `#fog-density`, `data-session-preference-unchosen`),
 * so a switch of dimension changes no setting. `index.html` restates it;
 * `tests/render-controls-exact-contract.test.mjs` holds the two equal.
 */
export const FOLLOWS_DIMENSION = 'dimension';

/** The lighting a 3-D view opens with, 0 to 1. */
const SPATIAL_OPENING_LIGHTING = 0.6;

/** The fog a 3-D view opens with, 0 to 1. */
const SPATIAL_OPENING_FOG = 0.5;

/**
 * @param {1|2|3|null} dimension A view's dimension, null on no layout.
 * @returns {number} The lighting strength it opens with, 0 to 1.
 */
export function openingLighting(dimension) {
  return dimension === 3 ? SPATIAL_OPENING_LIGHTING : 0;
}

/**
 * @param {1|2|3|null} dimension A view's dimension, null on no layout.
 * @returns {number} The fog density it opens with, 0 to 1.
 */
export function openingFog(dimension) {
  return dimension === 3 ? SPATIAL_OPENING_FOG : 0;
}

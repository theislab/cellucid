/**
 * @fileoverview The layers of a pane, from the lowest to the highest: what is
 * drawn over what, on the screen and in every figure.
 *
 * Over its backdrop (the clear color, the studio or a backdrop look, the
 * reference grid) a pane draws:
 *
 * - `tissue-image`: the images of a tissue's sections, in the plane of its
 *   cells;
 * - `cells`: the points;
 * - `highlights`: the rings of the highlighted cells;
 * - `edges`: the connectivity edges;
 * - `vector-field`: the vector field (in a figure, arrows on a grid);
 * - `paga`: the PAGA graph;
 * - `cell-marker`: the marks around the cells a form or a result names;
 * - `centroids`: the centroids' points, under their labels;
 * - `projectiles`: the projectiles in flight;
 * - `orbit-anchor`: the compass of the orbit mode.
 *
 * The screen walks `PANE_LAYERS` (`viewer.js` `drawPane`); the overlays name
 * the layer they are (`overlays/overlay-manager.js`). A figure walks
 * `FIGURE_LAYERS` in each of its drawers, with one drawing for each layer: the
 * point pass, the PNG, the SVG and the preview
 * (`app/ui/modules/figure-export/`: `utils/webgl-point-rasterizer.js`,
 * `renderers/png-renderer.js`, `renderers/svg-renderer.js`,
 * `figure-export-ui.js`). A pane that shows the smoke cloud draws it in place
 * of the tissue's image, the cells and every layer over them; the centroids'
 * labels stay.
 *
 * In 3-D the rings, the edges and the centroids are tested against the depth
 * of what is drawn before them, so a cell in front of one covers it; the
 * overlays are not. A figure that draws shapes has no depth to test: it takes
 * the cells and the rings in one sequence and cuts the centroids
 * (`utils/drawn-cells.js` `markSequence`, `utils/centroid-discs.js`).
 *
 * @module rendering/pane-layers
 */

/** @typedef {'tissue-image'|'cells'|'highlights'|'edges'|'vector-field'|'paga'|'centroids'} FigureLayer */
/** @typedef {FigureLayer|'cell-marker'|'projectiles'|'orbit-anchor'} PaneLayer */

/** @type {ReadonlyArray<PaneLayer>} */
export const PANE_LAYERS = Object.freeze([
  'tissue-image',
  'cells',
  'highlights',
  'edges',
  'vector-field',
  'paga',
  'cell-marker',
  'centroids',
  'projectiles',
  'orbit-anchor',
]);

/** What points at a cell or steers the view, which no figure carries. */
const SCREEN_ONLY_LAYERS = Object.freeze(['cell-marker', 'projectiles', 'orbit-anchor']);

/** The layers a figure draws, in the same order. */
export const FIGURE_LAYERS = /** @type {ReadonlyArray<FigureLayer>} */ (
  Object.freeze(PANE_LAYERS.filter(layer => !SCREEN_ONLY_LAYERS.includes(layer)))
);

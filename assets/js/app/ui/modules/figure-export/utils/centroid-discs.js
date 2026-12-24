/**
 * @fileoverview The centroids of a figure that draws them as shapes: where
 * each disc lies, and which cells' dots cover it.
 *
 * A pane tests its centroids against the depth of its cells (`centroids` in
 * `rendering/pane-layers.js`), and draws them over the edges, the vector
 * field and the PAGA graph. Shapes hold no depth, so a disc keeps its place
 * over those layers and is cut where a nearer cell's dot lies: the vector
 * SVGs mask it (`renderers/svg-point-markup.js`), the preview's sketch erases
 * them from it (`components/centroid-overlay.js`).
 *
 * @module ui/modules/figure-export/utils/centroid-discs
 */

import { forEachProjectedPoint } from './point-projector.js';

/**
 * @typedef {object} CentroidDisc
 * @property {number} x - plot units
 * @property {number} y
 * @property {number} radius - its outline included
 * @property {[number, number, number]} rgb - 0 to 255
 * @property {number} opacity - 0 to 1
 * @property {number} depth - -1 near, 1 far
 * @property {number[]} covers - x, y and radius of every dot that lies over it (`coverCentroidDiscs`)
 */

/**
 * The centroids a view shows as discs, back to front.
 *
 * @param {object} options
 * @param {Float32Array} options.positions - XYZ triples in every dimension
 * @param {Uint8Array} options.colors - RGBA8, the alpha byte its opacity (0: its category is hidden)
 * @param {any} options.renderState
 * @param {{x: number, y: number, width: number, height: number}} options.plotRect
 * @param {number} options.pointDiameterViewportPx - the centroids' `u_pointSize`
 *   (`centroidPointSize`): each disc is the sprite the viewer draws at its
 *   depth (`createViewportPointDiameter`), in plot units
 * @param {object|null} options.crop
 * @returns {CentroidDisc[]}
 */
export function centroidDiscsOf({ positions, colors, renderState, plotRect, pointDiameterViewportPx, crop }) {
  /** @type {CentroidDisc[]} */
  const discs = [];
  forEachProjectedPoint({
    positions,
    dimension: 3,
    colors,
    colorAlpha: 'opacity',
    renderState,
    plotRect,
    pointDiameterViewportPx,
    crop,
    // The pane tests its centroids against each other in every dimension.
    sortByDepth: true,
    onPoint: (x, y, r, g, b, opacity, radius, index, depth) => {
      discs.push({ x, y, radius, rgb: [r, g, b], opacity, depth, covers: [] });
    },
  });
  return discs;
}

/**
 * Note a cell's dot with every disc it lies over: one nearer than the disc,
 * and reaching it.
 *
 * @param {ReadonlyArray<CentroidDisc>} discs
 * @param {number} x
 * @param {number} y
 * @param {number} radius
 * @param {number} depth - the depth the pane draws the cell at
 */
export function coverCentroidDiscs(discs, x, y, radius, depth) {
  for (const disc of discs) {
    if (depth < disc.depth && Math.hypot(x - disc.x, y - disc.y) < radius + disc.radius) disc.covers.push(x, y, radius);
  }
}

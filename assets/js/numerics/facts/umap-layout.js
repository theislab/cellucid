/**
 * @fileoverview What the program `../programs/umap-layout.js` and the page's
 * start both read: the start holds it without the program.
 *
 * @module numerics/facts/umap-layout
 */

/**
 * The epochs a transform runs, at every size: umap-learn's transform runs
 * 100 up to 10,000 new vertices and 30 above, and 100 placed new cells as
 * well as 30 or better wherever both were measured, at a cost the rest of a
 * mapping dwarfs (developer doc 40, reference mapping).
 */
export const TRANSFORM_EPOCHS = 100;

/**
 * The most times its `spread` a layout's `min_dist` may be for its curve
 * (`umapCurve`) to be one the epochs compute (`curveComputed`): `b` grows
 * with it, and passes `B_MOST` soon after.
 */
export const MIN_DIST_SPREADS_MOST = 1.8;

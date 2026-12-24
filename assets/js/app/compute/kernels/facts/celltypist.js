/**
 * @fileoverview What the kernel `../celltypist.js` and the method's form and
 * words both read of a recipe. It imports no program, so the page's start
 * holds it without the engine; it is this method's alone, so a change of it
 * makes no other method's kept results again.
 *
 * @module app/compute/kernels/facts/celltypist
 */

/** The choice of a label a probability match makes, and of whose confidence is written, in CellTypist's words. */
export const PROBABILITY_MATCH = 'prob match';

/** The values of a recipe of a matrix of logged values, whose totals the run finds. */
export const LOGGED = 'logged';

/** What the cells a model is trained on add up to, before the log. */
export const MODEL_TOTAL = 1e4;

/** How near two totals are one, as a share of the larger: CellTypist's 1 in 10,000. */
const ONE_TOTAL = 1e-4;

/** Whether two totals are one, but for the rounding of the values they are summed of. */
export const near = (a, b) => Math.abs(a - b) <= ONE_TOTAL * Math.max(a, b);

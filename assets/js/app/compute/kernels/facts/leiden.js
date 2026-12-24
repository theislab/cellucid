/**
 * @fileoverview What the kernel `../leiden.js` and the method's form and
 * words both read of a recipe. It imports no program, so the page's start
 * holds it without the engine; it is this method's alone, so a change of it
 * makes no other method's kept results again.
 *
 * @module app/compute/kernels/facts/leiden
 */

/** Whether a method's params (asked, or a recipe's) refine some categories of a labeling. */
export const isRestricted = params => params.restrict_to !== undefined && params.restrict_to !== null;

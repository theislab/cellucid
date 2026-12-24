/**
 * @fileoverview What the kernel `../value-axes.js` and the method's form and
 * words both read of a recipe. It imports no program, so the page's start
 * holds it without the engine; it is this method's alone, so a change of it
 * makes no other method's kept results again.
 *
 * @module app/compute/kernels/facts/value-axes
 */

/** The two axes: each an input of the run, an option that names it, and a column of what it writes. */
export const AXES = Object.freeze(['x', 'y']);

/** The parameter a recipe keeps an axis's values record in. */
export const valuesKey = axis => `${axis}_values`;

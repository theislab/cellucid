/**
 * @fileoverview What the kernel `../label-propagation.js` and the method's form and
 * words both read of a recipe. It imports no program, so the page's start
 * holds it without the engine; it is this method's alone, so a change of it
 * makes no other method's kept results again.
 *
 * @module app/compute/kernels/facts/label-propagation
 */

/** scikit-learn's `LabelSpreading` stop: its `tol` and `max_iter`, every recipe alike. */
export const SPREADING = Object.freeze({ tol: 1e-3, maxIter: 30 });

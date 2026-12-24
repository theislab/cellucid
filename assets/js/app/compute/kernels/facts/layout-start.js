/**
 * @fileoverview What the kernel `../layout-start.js` and the forms and words
 * of the layouts both read of a recipe. It imports no program, so the page's start
 * holds it without the engine; it is the layouts' alone, so a change of it
 * makes no other method's kept results again.
 *
 * @module app/compute/kernels/facts/layout-start
 */

/** The starts a layout may take (`init_pos`, scanpy's name), by name. */
export const LAYOUT_STARTS = Object.freeze({ pca: 'pca', spectral: 'spectral', paga: 'paga' });

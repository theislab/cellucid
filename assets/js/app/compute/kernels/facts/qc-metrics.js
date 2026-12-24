/**
 * @fileoverview What the kernel `../qc-metrics.js` and the method's form and
 * words both read of a recipe. It imports no program, so the page's start
 * holds it without the engine; it is this method's alone, so a change of it
 * makes no other method's kept results again.
 *
 * @module app/compute/kernels/facts/qc-metrics
 */

/** The gene families a QC can count, by scanpy's names, in the order of the method's choices. */
export const QC_FAMILIES = Object.freeze(['mt', 'ribo', 'hb']);

/** The shares of the largest values a QC can write, in the order of the method's choices. */
export const PERCENT_TOPS = Object.freeze(['20', '50', '100', '200', '500']);

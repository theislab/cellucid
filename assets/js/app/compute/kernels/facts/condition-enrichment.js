/**
 * @fileoverview What the kernel `../condition-enrichment.js` and the method's form and
 * words both read of a recipe. It imports no program, so the page's start
 * holds it without the engine; it is this method's alone, so a change of it
 * makes no other method's kept results again.
 *
 * @module app/compute/kernels/facts/condition-enrichment
 */

/** Whether a recipe tests across samples (a sample field named), or gives the log-ratio of the two conditions (none). */
export const testsSamples = params => typeof params.sample_key === 'string';

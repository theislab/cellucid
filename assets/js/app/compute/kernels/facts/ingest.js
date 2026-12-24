/**
 * @fileoverview What the kernel `../ingest.js` and the method's form and
 * words both read of a recipe. It imports no program, so the page's start
 * holds it without the engine; it is this method's alone, so a change of it
 * makes no other method's kept results again.
 *
 * @module app/compute/kernels/facts/ingest
 */

/**
 * How many neighbours a query cell is mapped by where neither the options nor the reference's graph says: scanpy's
 * ingest takes the `n_neighbors` of the reference's graph, whose own default is 15.
 */
export const INGEST_NEIGHBORS = 15;

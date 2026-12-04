/**
 * @fileoverview How Palantir's two methods (`palantir-diffmap` on the
 * latent, `palantir` on the multiscale space) search their neighbors: the
 * distance, and what Palantir's `knn` counts. The search itself is recorded
 * and run as every method's is (`./neighbors.js` `searchRecipe`, `searchOf`).
 *
 * A module of its own so neither method's code fingerprint covers the
 * other's kernel: a change to the fates makes no diffusion map again.
 *
 * @module app/compute/kernels/palantir-knn
 */

/** The distance cells are compared by: Palantir's, the one choice. */
export const PALANTIR_METRIC = 'euclidean';

/**
 * The other cells a cell's list holds: `knn` counts the cell itself, as
 * Palantir's scanpy neighbors do.
 *
 * @param {{knn: number}} params - A method's options, or a recipe's `params`
 * @returns {number}
 */
export const listedOf = params => params.knn - 1;

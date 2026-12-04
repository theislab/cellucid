/**
 * @fileoverview The recipe constants of the leading eigenpairs of a neighbor
 * graph (`numerics/programs/graph-eigen.js`) that more than one method's
 * kernel takes. Each is recorded in the recipe of the result it made.
 *
 * A module of its own so a kernel's code fingerprint covers the constants
 * and no other method's kernel.
 *
 * @module app/compute/kernels/eigen-recipe
 */

/**
 * The rows at most of a connected part solved whole rather than by the
 * iteration: where one thread's two costs cross (developer doc 40, the
 * trajectory's numerics).
 */
export const SMALL_SEGMENT = 160;

/**
 * The iteration of a diffusion map (`diffmap`, and Palantir's): the block's
 * columns beyond the components asked for, the filter's degree and the
 * rounds. A fixed amount of work at every size, so a share never costs more
 * than a larger share. On Palantir's operator it reaches Palantir's
 * eigenvalues and vectors within Palantir's own seed-to-seed spread
 * (developer doc 40, the trajectory's numerics, has the measurements behind
 * each).
 */
export const DIFFUSION_EIGEN = Object.freeze({ oversampling: 9, degree: 20, rounds: 8 });

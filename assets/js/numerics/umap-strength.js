/**
 * @fileoverview UMAP's membership strength of a neighbour: the scale search
 * two programs share, the neighbour graph's `umap` kernel
 * (`programs/neighbor-weights.js`, umap-learn's `fuzzy_simplicial_set` of a
 * cell's own neighbours) and the weights of new cells on a reference
 * (`programs/query-weights.js`, umap-learn's `transform`).
 *
 * The arithmetic follows umap-learn (`smooth_knn_dist`,
 * `compute_membership_strengths`; BSD-3-Clause; no code of it is used). A
 * cell's neighbours, at distances `d` (not squared) nearest first, are
 * weighed `exp(−(d − ρ) / σ)`, 1 at `ρ` or nearer:
 *
 * - **`ρ`** is the caller's: the distance to the nearest neighbour that is
 *   not at distance 0 in a cell's own graph (local connectivity 1), and 0
 *   in a transform (umap-learn's `local_connectivity − 1`).
 * - **`σ`** is found by bisection (`umapSigma`) so that the terms of the
 *   neighbours the caller names sum to the target `log2(k)` (`umapTarget`):
 *   from `σ = 1`, doubled while the sum is under the target and no `σ` over
 *   it has been seen, else moved to the middle of the bracket, at most
 *   `UMAP_SIGMA_STEPS` evaluations, ending at the first within
 *   `UMAP_SIGMA_TOLERANCE`. The sum is in float64 of the float32
 *   distances, `σ` rounded once to float32 where it is found. Which
 *   neighbours the sum counts is the caller's too: every one in a cell's
 *   own graph (its list does not hold the cell, which umap-learn's first
 *   column is), all but the first in a transform (umap-learn's loop starts
 *   at its second column whatever that column holds).
 * - **A floor**: `σ` is never under the caller's floor, a thousandth
 *   (`UMAP_SIGMA_MEAN_SHARE`) of a mean distance: the cell's own in its
 *   graph (`ρ > 0`), every distance of the run in a transform (`ρ = 0`).
 * - **A strength** (`umapMembership`) is computed in float32 as umap-learn
 *   computes it: the difference, the quotient and the exponential each
 *   rounded to float32.
 *
 * The functions make nothing (a program's unit calls them: engine rule 9):
 * a row is read in place, and the evaluations a search took are left in a
 * `found` of `UMAP_SIGMA_FOUND_LENGTH` float64 values the caller hands.
 *
 * @module numerics/umap-strength
 */

import { exp, log } from './det-math.js';

/** Evaluations of the sum the search makes at most (umap-learn's `n_iter`). */
export const UMAP_SIGMA_STEPS = 64;
/** The search ends when the sum is within this of the target (umap-learn's `SMOOTH_K_TOLERANCE`). */
const UMAP_SIGMA_TOLERANCE = 1e-5;
/** `σ` is at least this share of a mean distance (umap-learn's `MIN_K_DIST_SCALE`). */
export const UMAP_SIGMA_MEAN_SHARE = 1e-3;
/** The largest float32: the bisection's upper end until one is found (umap-learn's `NPY_FLOATMAX`). */
const LARGEST_FLOAT32 = 3.4028234663852886e38;
const LN2 = log(2);

/** Where `umapSigma` leaves what it found beside `σ`, in the `found` it is handed: the evaluations it took. */
export const UMAP_SIGMA_FOUND = Object.freeze({ steps: 0 });

/** The float64 values a `found` holds. */
export const UMAP_SIGMA_FOUND_LENGTH = 1;

/**
 * The sum the search aims at for `k` neighbours: `log2(k)`, `k` counting the
 * cell itself in a cell's own graph (scanpy's `n_neighbors`) and the
 * reference cells listed in a transform.
 *
 * @param {number} k
 * @returns {number}
 */
export const umapTarget = k => log(k) / LN2;

/**
 * The scale `σ` of the entries `[first, end)` of `distance` (float32
 * distances, not squared) past `rho`, at the sum `target` (`umapTarget`),
 * no less than `floor`: float32. A search that runs its steps out answers
 * the last `σ` it tried (the sum cannot reach the target: too few entries,
 * or too many within `rho`). Leaves its evaluations in `found`
 * (`UMAP_SIGMA_FOUND`): `UMAP_SIGMA_STEPS` where it ran out.
 *
 * @param {Float32Array} distance
 * @param {number} first
 * @param {number} end
 * @param {number} target
 * @param {number} rho
 * @param {number} floor
 * @param {Float64Array} found
 * @returns {number} σ
 */
export function umapSigma(distance, first, end, target, rho, floor, found) {
  let low = 0;
  let high = LARGEST_FLOAT32;
  let middle = 1;
  let step = 0;
  for (; step < UMAP_SIGMA_STEPS; step++) {
    let total = 0;
    for (let e = first; e < end; e++) {
      const beyond = Math.fround(distance[e] - rho);
      total += beyond > 0 ? exp(-(beyond / middle)) : 1;
    }
    if (Math.abs(total - target) < UMAP_SIGMA_TOLERANCE) break;
    if (total > target) {
      high = middle;
      middle = (low + high) / 2;
    } else {
      low = middle;
      if (high >= LARGEST_FLOAT32) middle *= 2;
      else middle = (low + high) / 2;
    }
  }
  found[UMAP_SIGMA_FOUND.steps] = step;
  const sigma = Math.fround(middle);
  return sigma < floor ? Math.fround(floor) : sigma;
}

/**
 * The strength of a neighbour at distance `d` (float32, not squared) of a
 * cell of `rho` and `sigma` (`umapSigma`): 1 at `rho` or nearer, else
 * `exp(−(d − rho) / sigma)`, in float32.
 *
 * @param {number} d
 * @param {number} rho
 * @param {number} sigma
 * @returns {number}
 */
export function umapMembership(d, rho, sigma) {
  const beyond = Math.fround(d - rho);
  return beyond > 0 ? Math.fround(exp(-Math.fround(beyond / sigma))) : 1;
}

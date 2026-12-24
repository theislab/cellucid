/**
 * @fileoverview Several rankings of the same rows made one: robust rank
 * aggregation (Kolde et al. 2012), as LIANA's `rank_aggregate` takes it
 * (`method='rra'`; BSD-3-Clause; written here from the paper, no code of it
 * is used).
 *
 * - **A row's place in a ranking** is its rank over the largest rank, 0 to
 *   1: rows of equal scores share the average of their ranks, and a row with
 *   no score (NaN) has the worst score any row has.
 * - **A row's combined rank** asks of its `k` places, in order, how likely
 *   the i-th smallest of `k` even draws of [0, 1] is to be so small: the
 *   i-th order statistic is Beta(i, k − i + 1). It is the least of those
 *   chances times `k`, never above 1. A row near the top of most rankings
 *   scores low even where one of them puts it last.
 *
 * Run over a table by `programs/rank-aggregate.js`.
 *
 * @module numerics/rank-aggregate
 */

import { ascendingOrderInto, ranksWithTies } from './numeric-order.js';
import { betaRegularized } from './special.js';

/**
 * Each row's place in one ranking of `scores[from … from + rows)`, into
 * `places[placesAt … placesAt + rows)`.
 *
 * @param {ArrayLike<number>} scores
 * @param {number} from
 * @param {number} rows
 * @param {boolean} largestFirst - The largest score ranks first
 * @param {Float64Array} places
 * @param {number} placesAt
 * @param {{values: Float64Array, order: Uint32Array, keys: Uint32Array}} work - `rows` values, and what
 *   `ascendingOrderScratch(rows)` says
 */
export function rankPlacesInto(scores, from, rows, largestFirst, places, placesAt, { values, order, keys }) {
  if (rows === 0) return;
  let worst = -Infinity;
  let missing = 0;
  for (let row = 0; row < rows; row++) {
    const value = largestFirst ? -scores[from + row] : scores[from + row];
    values[row] = value;
    if (value !== value) missing++;
    else if (value > worst) worst = value;
  }
  if (missing > 0) for (let row = 0; row < rows; row++) if (values[row] !== values[row]) values[row] = worst;
  ascendingOrderInto(values, 0, rows, order, keys);
  ranksWithTies(values, order, 0, rows, places, placesAt);
  const largest = places[placesAt + order[rows - 1]];
  for (let row = 0; row < rows; row++) places[placesAt + row] /= largest;
}

/**
 * The combined rank of a row whose places are `places[0 … k)`, which are
 * left ascending.
 *
 * @param {Float64Array} places
 * @param {number} k - 1 or more
 * @returns {number}
 */
export function robustRank(places, k) {
  for (let i = 1; i < k; i++) {
    const place = places[i];
    let at = i - 1;
    for (; at >= 0 && places[at] > place; at--) places[at + 1] = places[at];
    places[at + 1] = place;
  }
  let least = 1;
  for (let i = 0; i < k; i++) {
    const chance = betaRegularized(places[i], 1 - places[i], i + 1, k - i);
    if (chance < least) least = chance;
  }
  return Math.min(1, least * k);
}

/**
 * @fileoverview The negative binomial distribution of counts, by its mean
 * and its size (the variance is `mean + mean² / size`, as R's `nbinom` with
 * `mu` and `size`): fitted to counts by maximum likelihood, and its
 * quantiles. A count of a hashtag in the cells that do not carry it is read
 * so (`programs/hashtags.js`).
 *
 * The mean of the best fit is the counts' own. Its size is the root of the
 * likelihood's slope, which has one where the counts vary more than a
 * Poisson's do; where they do not, the likelihood rises for ever with the
 * size, and the fit is a Poisson: a size of `POISSON_SIZE` times the mean,
 * from which no quantile tells it.
 *
 * Nothing here allocates: a kernel program's unit calls it.
 *
 * @module numerics/negative-binomial
 */

import { log1p } from './det-math.js';
import { betaRegularized, logmdigamma } from './special.js';

/** How many times the mean the size of a fit is at the most: the variance is then the mean to a part in a billion. */
const POISSON_SIZE = 2 ** 30;

/** The size is known to this part of itself: far under what moves a quantile, a whole number. */
const SIZE_TOLERANCE = 1e-12;

/** A cumulative probability this part under the one asked has reached it: R's own allowance (`qnbinom`). */
const REACHED = 1 - 64 * 2 ** -52;

/** Past the last of the ascending `sorted[from … count)` that is no more than `value`, by doubling steps from `from`. */
function runEnd(sorted, from, count, value) {
  let step = 1;
  let low = from;
  while (low + step < count && sorted[low + step] <= value) {
    low += step;
    step *= 2;
  }
  let high = Math.min(count, low + step);
  while (low + 1 < high) {
    const middle = (low + high) >>> 1;
    if (sorted[middle] <= value) low = middle;
    else high = middle;
  }
  return high;
}

/**
 * The likelihood's slope in the size, over the number of counts: the mean of
 * `ψ(x + size) − ψ(size)` less `log(1 + mean / size)`, each `ψ` as its
 * distance from a logarithm, so what is taken from what is small.
 */
function slopeAt(size, sorted, count, mean) {
  const atSize = logmdigamma(size);
  let sum = 0;
  for (let from = 0; from < count;) {
    const value = sorted[from];
    const end = runEnd(sorted, from, count, value);
    if (value > 0) sum += (end - from) * (log1p(value / size) - logmdigamma(value + size) + atSize);
    from = end;
  }
  return sum / count - log1p(mean / size);
}

/**
 * The size of the negative binomial most likely to give the counts
 * `sorted[0 … count)`, ascending, whose mean is `mean`, above 0.
 *
 * @param {ArrayLike<number>} sorted
 * @param {number} count
 * @param {number} mean
 * @returns {number}
 */
export function negativeBinomialSize(sorted, count, mean) {
  let squares = 0;
  for (let i = 0; i < count; i++) {
    const from = sorted[i] - mean;
    squares += from * from;
  }
  const most = POISSON_SIZE * mean;
  const spread = squares / count - mean;
  if (!(spread > 0)) return most;
  // From the size the variance says, by doubling to one on each side of the root: the slope is above 0 under it.
  let low = Math.min(most, (mean * mean) / spread);
  let high = low;
  if (slopeAt(low, sorted, count, mean) > 0) {
    do {
      low = high;
      high *= 2;
      if (high >= most) return most;
    } while (slopeAt(high, sorted, count, mean) > 0);
  } else {
    do {
      high = low;
      low /= 2;
    } while (!(slopeAt(low, sorted, count, mean) > 0));
  }
  while (high - low > SIZE_TOLERANCE * high) {
    const middle = low + (high - low) / 2;
    if (middle <= low || middle >= high) break;
    if (slopeAt(middle, sorted, count, mean) > 0) low = middle;
    else high = middle;
  }
  return low + (high - low) / 2;
}

/** The probability of a count of `most` or fewer. */
function cumulative(most, mean, size) {
  const whole = size + mean;
  return betaRegularized(size / whole, mean / whole, size, most + 1);
}

/**
 * The least count whose cumulative probability is `share` or more, as R's
 * `qnbinom(share, size, mu)`.
 *
 * @param {number} share - Above 0 and below 1
 * @param {number} mean - Above 0
 * @param {number} size - Above 0
 * @returns {number}
 */
export function negativeBinomialQuantile(share, mean, size) {
  const asked = share * REACHED;
  if (cumulative(0, mean, size) >= asked) return 0;
  // `low` is under the quantile, `high` at it or past it.
  let low = 0;
  let high = Math.max(1, Math.ceil(mean));
  while (cumulative(high, mean, size) < asked) {
    low = high;
    high *= 2;
  }
  while (low + 1 < high) {
    const middle = low + Math.floor((high - low) / 2);
    if (cumulative(middle, mean, size) >= asked) high = middle;
    else low = middle;
  }
  return high;
}

/**
 * @fileoverview The first stage of preranked GSEA: random sets of each size,
 * against which a set's enrichment score is normalised and its p-value first
 * taken, and which sets that p-value is too coarse for, as fgsea's
 * `fgseaMultilevel` decides.
 *
 * Each draw is one random set as large as the largest asked about, in a
 * random order, whose first genes are a random set of every smaller size. A
 * set is compared with the draws of its size on the side of its score: those
 * not below 0 for a score above 0, those not above 0 otherwise.
 *
 * - NES: the score over the mean of the draws on its side.
 * - p: one more than the draws as extreme, over one more than the draws on
 *   its side.
 * - `log2err`: the standard deviation of log2 p, by the variance of the
 *   logarithm of a uniform sample's order statistic.
 * - A score with fewer than `LEAST_ON_SIDE` draws on its side has neither.
 *
 * @module numerics/enrichment/first-stage
 */

import { log2 } from '../det-math.js';
import { sortInPlace } from '../order-stats.js';
import { fQuantile, trigamma } from '../special.js';
import { MersenneTwister, drawPlaces } from './mt19937.js';

/** ln 2, the double nearest it. */
const LN2 = 0.6931471805599453;

/** The draws on a score's side under which its mean and p-value cannot be taken (fgsea's rule). */
const LEAST_ON_SIDE = 10;

/**
 * The first stage of one ranking and a library's sets.
 *
 * @param {{
 *   weights: ArrayLike<number>,
 *   sizes: ArrayLike<number>,
 *   scores: ArrayLike<number>,
 *   draws: number,
 *   sampleSize: number,
 *   seed: number,
 * }} run - `weights`: the ranking's, by place (`ranking.js`); `sizes` and
 *   `scores`: each set's genes in the ranking and enrichment score;
 *   `draws`: random sets; `sampleSize`: the second stage's, whose expected
 *   error decides which sets go there
 * @returns {{
 *   atMost: Int32Array, atLeast: Int32Array, notAbove: Int32Array, notBelow: Int32Array,
 *   nes: Float64Array, p: Float64Array, log2err: Float64Array, sideShare: Float64Array, refine: Uint8Array,
 * }} A set a place. Of the draws of its size: `atMost` and `atLeast` its
 *   score, `notAbove` and `notBelow` 0. `log2err`: the standard deviation of
 *   log2 p; `sideShare`: the share of random sets on its side; `refine`: 1
 *   where the second stage would tell p better (`multilevel.js` `multilevelP`).
 *   `nes`, `p` and `log2err` are NaN, and `refine` 0, where too few draws
 *   are on its side.
 */
export function firstStage({ weights, sizes, scores, draws, sampleSize, seed }) {
  const genes = weights.length;
  const sets = sizes.length;
  const distinct = Int32Array.from(new Set(Array.from(sizes))).sort();
  const sizeAt = new Map(Array.from(distinct, (size, i) => [size, i]));
  const setSize = Int32Array.from({ length: sets }, (_, set) => sizeAt.get(sizes[set]));
  const largest = distinct.length > 0 ? distinct[distinct.length - 1] : 0;

  const atMost = new Int32Array(sets);
  const atLeast = new Int32Array(sets);
  // By size: the draws not above and not below 0, and the sums of their scores.
  const low = new Int32Array(distinct.length);
  const high = new Int32Array(distinct.length);
  const lowSum = new Float64Array(distinct.length);
  const highSum = new Float64Array(distinct.length);

  const generator = new MersenneTwister(seed);
  const taken = new Uint8Array(genes);
  const drawn = new Int32Array(largest);
  const places = new Int32Array(largest);
  const drawScores = new Float64Array(distinct.length);
  for (let draw = 0; draw < draws; draw++) {
    drawPlaces(generator, genes, largest, taken, drawn);
    let held = 0;
    for (let i = 0; i < distinct.length; i++) {
      held = mergeInto(places, held, drawn, distinct[i]);
      const score = drawScore(places, held, weights);
      drawScores[i] = score;
      if (score <= 0) {
        low[i]++;
        lowSum[i] += score;
      }
      if (score >= 0) {
        high[i]++;
        highSum[i] += score;
      }
    }
    for (let set = 0; set < sets; set++) {
      const score = drawScores[setSize[set]];
      if (score <= scores[set]) atMost[set]++;
      if (score >= scores[set]) atLeast[set]++;
    }
  }

  const nes = new Float64Array(sets).fill(NaN);
  const p = new Float64Array(sets).fill(NaN);
  const log2err = new Float64Array(sets).fill(NaN);
  const sideShare = new Float64Array(sets);
  const refine = new Uint8Array(sets);
  const coarse = coarseUpTo(draws, sampleSize);
  for (let set = 0; set < sets; set++) {
    const isHigh = scores[set] > 0;
    const size = setSize[set];
    const side = isHigh ? high[size] : low[size];
    const extreme = isHigh ? atLeast[set] : atMost[set];
    sideShare[set] = (side + 1) / (draws + 1);
    if (side < LEAST_ON_SIDE) continue;
    nes[set] = scores[set] / Math.abs((isHigh ? highSum[size] : lowSum[size]) / side);
    p[set] = (extreme + 1) / (side + 1);
    log2err[set] = log2Error(extreme + 1, draws);
    if (extreme <= coarse) refine[set] = 1;
  }
  return {
    atMost, atLeast, notAbove: Int32Array.from(setSize, size => low[size]), notBelow: Int32Array.from(setSize, size => high[size]),
    nes, p, log2err, sideShare, refine,
  };
}

/**
 * A random set's enrichment score by the arithmetic fgsea scores its draws
 * with: the running sum in steps of one gene outside the set, a trough
 * measured from the ranking's other end. It is `enrichmentScore`'s but for
 * its last bits, by which a draw that scores as a set does falls on fgsea's
 * side of it.
 *
 * @param {Int32Array} places - Ascending
 * @param {number} size
 * @param {ArrayLike<number>} weights - The ranking's, by place
 * @returns {number}
 */
function drawScore(places, size, weights) {
  let sum = 0;
  for (let i = 0; i < size; i++) sum += weights[places[i]];
  const others = weights.length - size;
  const even = sum === 0;
  if (even) sum = size;
  const up = others / sum;
  let held = 0;
  let highest = 0;
  let deepest = 0;
  for (let i = 0; i < size; i++) {
    const passed = places[i] - i;
    const depth = (sum - held) * up - (others - passed);
    if (depth > deepest) deepest = depth;
    held += even ? 1 : weights[places[i]];
    const height = held * up - passed;
    if (height > highest) highest = height;
  }
  return highest === deepest ? 0 : highest > deepest ? highest / others : -deepest / others;
}

/** The standard deviation of log2 of the `rank`-th smallest of `count` uniform numbers. */
const log2Error = (rank, count) => Math.sqrt(trigamma(rank) - trigamma(count + 1)) / LN2;

/**
 * The expected standard deviation of log2 of a second-stage p-value: one
 * level's median for each halving down to `p` (fgsea's `multilevelError`).
 *
 * @param {number} p - In (0, 1]
 * @param {number} sampleSize - Odd
 * @returns {number}
 */
export const multilevelError = (p, sampleSize) =>
  Math.sqrt(Math.floor(1 - log2(p))) * log2Error((sampleSize + 1) / 2, sampleSize);

/** Puts `drawn`'s places from `held` to `size` among the first `held` of `places`, ascending; answers `size`. */
function mergeInto(places, held, drawn, size) {
  sortInPlace(drawn, held, size);
  let from = held - 1;
  let fresh = size - 1;
  for (let write = size - 1; fresh >= held; write--) {
    places[write] = from >= 0 && places[from] > drawn[fresh] ? places[from--] : drawn[fresh--];
  }
  return size;
}

/**
 * The most draws as extreme with which a first p-value is coarser than the
 * second stage's is expected to be: half the wider side of its 95 %
 * Clopper–Pearson interval on the log2 scale, against `multilevelError`.
 * The interval narrows faster than the second stage's error with every draw
 * more, so the sets under the answer are the coarse ones.
 *
 * @param {number} draws
 * @param {number} sampleSize
 * @returns {number} −1 for none
 */
function coarseUpTo(draws, sampleSize) {
  let extreme = -1;
  for (;;) {
    const m = extreme + 1;
    if (m >= draws) return extreme;
    const p = (m + 1) / (draws + 1);
    const centre = log2(p);
    const below = m === 0 ? Infinity : centre - log2(betaQuantile(0.025, m, draws - m + 1));
    const above = log2(betaQuantile(0.975, m + 1, draws - m)) - centre;
    if (!(multilevelError(p, sampleSize) < 0.5 * Math.max(below, above))) return extreme;
    extreme = m;
  }
}

/** The beta distribution's quantile, from the F distribution's: B = aF / (b + aF) with 2a and 2b degrees of freedom. */
function betaQuantile(p, a, b) {
  const scaled = a * fQuantile(p, 2 * a, 2 * b, false);
  return scaled / (b + scaled);
}

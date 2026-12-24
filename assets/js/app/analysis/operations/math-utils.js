/**
 * Shared Mathematical Utilities for Compute Module
 *
 * Centralizes all mathematical and statistical helper functions used by:
 * - worker-tasks.js
 * - operation-handlers.js
 *
 * This eliminates code duplication and ensures consistent implementations.
 * The special functions behind every p-value live in `numerics/special.js`
 * and the elementary functions in `numerics/det-math.js`, so each number
 * here is the same bits in every engine.
 */

import { expOfNonPositive, log2 } from '../../../numerics/det-math.js';
import { normalSurvival, tTwoSidedP } from '../../../numerics/special.js';
import { ascendingOrder, ranksWithTies, sortedAscending, sortedAscendingSteps } from '../../../numerics/numeric-order.js';
import { finishSteps } from '../shared/concurrency-utils.js';
import { neumaierStep } from '../../../numerics/scores/column-moments.js';
import { ExactRankSum } from './exact-rank-sum.js';

// ============================================================================
// Basic Statistical Functions
// ============================================================================

/**
 * The mean of an array's values less a pivot: their compensated sum
 * (Neumaier's improved Kahan summation, left to right) over their count.
 * The sum is exact to the last bit or two whatever the values' spread of
 * magnitudes, and adding a zero leaves the running sum and its compensation
 * as they are, so the sparse gene kernels, which add only the non-zero
 * entries in the same order, get the same double (`gene-statistics.js`). A
 * constant array's is its value less the pivot exactly. Every value is taken
 * as given (callers pass finite values).
 *
 * @param {ArrayLike<number>} values
 * @param {number} pivot
 * @returns {number} NaN when empty
 */
function compensatedMean(values, pivot) {
  const n = values.length;
  if (n === 0) return NaN;
  let sum = 0;
  let compensation = 0;
  let low = Infinity;
  let high = -Infinity;
  for (let i = 0; i < n; i++) {
    const raw = values[i];
    const value = raw - pivot;
    const total = sum + value;
    compensation += neumaierStep(sum, value, total);
    sum = total;
    if (raw < low) low = raw;
    if (raw > high) high = raw;
  }
  // `+ 0`: a constant of zeros, some of them -0, has the mean 0.
  return low === high ? (low - pivot) + 0 : (sum + compensation) / n;
}

/**
 * The mean and centered sum of squares of an array, about a pivot: the
 * values less the pivot are averaged (`compensatedMean`) and squared about
 * that, so values far from zero but close to each other (1e8 apart by 1e-3:
 * a timestamp, a count with an offset) keep every digit of their spread when
 * the pivot is one of them — the pivot's own rounding never enters a
 * difference of two means or a spread, as SciPy's `f_oneway` shifts by the
 * data's mean. `shifted` is the mean less the pivot; `mean` the mean itself.
 * `M2` is exactly 0 for a constant array, so rounding never gives a constant
 * a spread.
 *
 * @param {ArrayLike<number>} values
 * @param {number} [pivot=0] - A value near the data (the first value of a test's data)
 * @returns {{n: number, mean: number, shifted: number, m2: number}} NaN moments when empty
 */
export function centredMoments(values, pivot = 0) {
  const n = values.length;
  if (n === 0) return { n, mean: NaN, shifted: NaN, m2: NaN };
  const shifted = compensatedMean(values, pivot);
  let m2 = 0;
  for (let i = 0; i < n; i++) {
    const deviation = (values[i] - pivot) - shifted;
    m2 += deviation * deviation;
  }
  return { n, mean: pivot + shifted, shifted, m2 };
}

/**
 * Calculate mean of an array (`compensatedMean`, no pivot).
 *
 * @param {ArrayLike<number>} arr - Array of numeric values
 * @returns {number} Mean value, or NaN if empty
 */
export function mean(arr) {
  if (!arr || arr.length === 0) return NaN;
  return compensatedMean(arr, 0);
}

/**
 * Calculate variance of an array (`centredMoments`: about its compensated
 * mean, so an offset costs its spread only the mean's last bit).
 *
 * @param {ArrayLike<number>} arr - Array of numeric values
 * @param {number} [ddof=0] - Delta degrees of freedom (0 for population, 1 for sample)
 * @returns {number} Variance, or NaN if insufficient data
 */
export function variance(arr, ddof = 0) {
  if (!arr || arr.length <= ddof) return NaN;
  return centredMoments(arr).m2 / (arr.length - ddof);
}

/**
 * Calculate standard deviation of an array.
 *
 * @param {number[]} arr - Array of numeric values
 * @param {number} [ddof=0] - Delta degrees of freedom (0 for population, 1 for sample)
 * @returns {number} Standard deviation
 */
export function std(arr, ddof = 0) {
  return Math.sqrt(variance(arr, ddof));
}

/**
 * Sample mean and sample variance (ddof = 1) in one pair of passes about a
 * pivot (`centredMoments`). Callers that need both moments (Welch's t-test
 * and its display wrapper) go through here so that a comparison walks each
 * group twice, not four times; a comparison passes both groups one pivot and
 * subtracts the `shifted` means, so a large common offset never costs digits.
 *
 * @param {ArrayLike<number>} values
 * @param {number} [pivot=0]
 * @returns {{mean: number, shifted: number, variance: number, n: number}}
 *   `NaN` moments when fewer than two values are present.
 */
export function sampleMoments(values, pivot = 0) {
  const n = values.length;
  if (n < 2) return { mean: n === 1 ? values[0] : NaN, shifted: n === 1 ? values[0] - pivot : NaN, variance: NaN, n };
  const moments = centredMoments(values, pivot);
  return { mean: moments.mean, shifted: moments.shifted, variance: moments.m2 / (n - 1), n };
}

// ============================================================================
// Distinct Values and Ranks
// ============================================================================

/**
 * Largest number of distinct values a rank kernel will tabulate before it
 * switches to sorting. Count-derived expression (raw counts, or normalized
 * counts of a sparse matrix) carries few distinct values per gene even across
 * half a million cells, and there the tabulated form is exact and far cheaper
 * than any sort. `worker-tasks.js` bounds
 * its own per-value marker tabulation with the same constant.
 */
export const MAX_TABULATED_DISTINCT_VALUES = 4096;

/** Values one step of a tabulation covers (`selectSortedSteps`). */
const TABULATE_STEP = 16_384;

/** Open-addressing slots: a power of two at most half full at the bound. */
const DISTINCT_INDEX_SLOTS = 8192;
const DISTINCT_INDEX_MASK = DISTINCT_INDEX_SLOTS - 1;
const hashScratch = new Float64Array(1);
const hashWords = new Uint32Array(hashScratch.buffer);

/**
 * Dense numbering of the distinct values of a sample, in first-seen order.
 *
 * This is the lookup every tabulating kernel performs once per cell, so it is
 * an open-addressing table over the value's IEEE-754 bits rather than a `Map`:
 * a `Map` keyed by heap numbers spends tens of nanoseconds per lookup, which
 * makes the lookup — not the statistic — the cost of a rank test on a large
 * gene (measured: 37_decisions_analysis.md).
 * Keys are compared with `===`, and `+0` and `-0` hash alike, so two values
 * share a number exactly when `Map` (SameValueZero) would have given them one
 * key. Callers pass finite values only.
 */
export class DistinctValueIndex {
  constructor() {
    this._keys = new Float64Array(DISTINCT_INDEX_SLOTS);
    this._numbers = new Int32Array(DISTINCT_INDEX_SLOTS).fill(-1);
    /** The slot each number occupies, so `clear` touches only used slots. */
    this._slots = new Uint16Array(MAX_TABULATED_DISTINCT_VALUES);
    /** Distinct values by number, in first-seen order. */
    this.values = new Float64Array(MAX_TABULATED_DISTINCT_VALUES);
    this.size = 0;
  }

  /**
   * Forget every value, in time proportional to how many were numbered: a
   * kernel that tabulates a handful of values per gene reuses one index
   * instead of allocating and clearing its 8,192 slots for every gene.
   */
  clear() {
    const numbers = this._numbers;
    const slots = this._slots;
    for (let number = 0; number < this.size; number++) numbers[slots[number]] = -1;
    this.size = 0;
  }

  /**
   * The value's number, assigning the next one on first sight, or -1 when a
   * new value would exceed `MAX_TABULATED_DISTINCT_VALUES`.
   * @param {number} value
   * @returns {number}
   */
  numberOf(value) {
    hashScratch[0] = value + 0;
    let slot = (
      Math.imul(hashWords[0] ^ Math.imul(hashWords[1], 0x9e3779b1), 0x85ebca77)
        >>> 19
    ) & DISTINCT_INDEX_MASK;
    const keys = this._keys;
    const numbers = this._numbers;
    for (;;) {
      const number = numbers[slot];
      if (number === -1) {
        if (this.size === MAX_TABULATED_DISTINCT_VALUES) return -1;
        const assigned = this.size++;
        keys[slot] = value;
        numbers[slot] = assigned;
        this._slots[assigned] = slot;
        this.values[assigned] = value;
        return assigned;
      }
      if (keys[slot] === value) return number;
      slot = (slot + 1) & DISTINCT_INDEX_MASK;
    }
  }

  /**
   * Value numbers in ascending order of the values they stand for: the values
   * sorted, then each looked up, for a sort of the numbers would call a
   * comparator some ten times a value.
   * @returns {Uint16Array}
   */
  ascendingNumbers() {
    const sorted = sortedAscending(this.values.subarray(0, this.size));
    const order = new Uint16Array(this.size);
    for (let i = 0; i < order.length; i++) order[i] = this.numberOf(sorted[i]);
    return order;
  }
}

/**
 * Number every value of `values` by its distinct value, or `null` past the
 * tabulation bound. Abandons at the first value past the bound, so the wasted
 * work on a high-cardinality input is bounded by the bound and not the sample.
 *
 * @param {ArrayLike<number>} values
 * @returns {{index: DistinctValueIndex, numbers: Uint16Array, counts: Float64Array}|null}
 */
function tabulateValueNumbers(values) {
  const index = new DistinctValueIndex();
  const numbers = new Uint16Array(values.length);
  const counts = new Float64Array(MAX_TABULATED_DISTINCT_VALUES);
  for (let i = 0; i < values.length; i++) {
    const number = index.numberOf(values[i]);
    if (number === -1) return null;
    numbers[i] = number;
    counts[number] += 1;
  }
  return { index, numbers, counts };
}

/**
 * Count every distinct value of `values`, or `null` past the tabulation bound
 * — `tabulateValueNumbers` without the per-value numbering an order statistic
 * does not read.
 *
 * @param {ArrayLike<number>} values
 * @returns {import('../shared/concurrency-utils.js').Steps<{index: DistinctValueIndex, counts: Float64Array}|null>}
 */
function* tabulateValueCountsSteps(values) {
  const index = new DistinctValueIndex();
  const counts = new Float64Array(MAX_TABULATED_DISTINCT_VALUES);
  for (let from = 0; from < values.length; from += TABULATE_STEP) {
    if (!countDistinct(values, index, counts, from, Math.min(values.length, from + TABULATE_STEP))) return null;
    yield;
  }
  return { index, counts };
}

/** `values[from, to)` counted by their numbers; false at the first one past the tabulation bound. */
function countDistinct(values, index, counts, from, to) {
  for (let i = from; i < to; i++) {
    const number = index.numberOf(values[i]);
    if (number === -1) return false;
    counts[number] += 1;
  }
  return true;
}

/** Buckets of `selectByBucketSteps`, at most: as many as 16 bits number. */
const BUCKET_BITS = 16;

/**
 * A float32 number's bits as an integer in the numbers' order (-0 one below
 * +0): a negative's grow as it falls, so all but its sign are turned about.
 */
const orderedBits = bits => (bits < 0 ? bits ^ 0x7fffffff : bits);

/** `values[from, to)` as float32 numbers into `rounded`. */
function roundInto(rounded, values, from, to) {
  if (ArrayBuffer.isView(values)) rounded.set(/** @type {Float64Array} */ (values).subarray(from, to), from);
  else for (let i = from; i < to; i++) rounded[i] = values[i];
}

/** The least and the greatest of `orderedBits` over `bits[from, to)` and `range`. */
function widenRange(range, bits, from, to) {
  let [least, greatest] = range;
  for (let i = from; i < to; i++) {
    const key = orderedBits(bits[i]);
    if (key < least) least = key;
    if (key > greatest) greatest = key;
  }
  range[0] = least;
  range[1] = greatest;
}

/** The values whose float32 bits are `bits[from, to)`, counted by bucket: how far each is from the least, less its last `shift` bits. */
function countBuckets(bits, least, shift, counts, from, to) {
  for (let i = from; i < to; i++) counts[((orderedBits(bits[i]) - least) | 0) >>> shift]++;
}

/** Those of `values[from, to)` whose bucket has a place in `near` (`places[bucket]`, −1 for none), each at its bucket's next. */
function gatherBuckets(values, bits, least, shift, places, near, from, to) {
  for (let i = from; i < to; i++) {
    const bucket = ((orderedBits(bits[i]) - least) | 0) >>> shift;
    const place = places[bucket];
    if (place === -1) continue;
    near[place] = values[i];
    places[bucket] = place + 1;
  }
}

/**
 * Values at given positions of the ascending order of `values`, with only
 * the values near each position sorted: every value is counted in a bucket
 * by the upper bits of its float32 number, and the value at a position is
 * one of the bucket the counts reach there. Rounding to float32 only picks
 * the bucket (it never turns two values about); what is sorted and given is
 * the value as it stands.
 *
 * @param {ArrayLike<number>} values
 * @param {ArrayLike<number>} positions
 * @returns {import('../shared/concurrency-utils.js').Steps<number[]>}
 */
function* selectByBucketSteps(values, positions) {
  const n = values.length;
  let rounded = values;
  if (!(rounded instanceof Float32Array)) {
    rounded = new Float32Array(n);
    for (let from = 0; from < n; from += TABULATE_STEP) {
      roundInto(rounded, values, from, Math.min(n, from + TABULATE_STEP));
      yield;
    }
  }
  const bits = new Int32Array(rounded.buffer, rounded.byteOffset, n);
  const range = Int32Array.of(0x7fffffff, -0x80000000);
  for (let from = 0; from < n; from += TABULATE_STEP) {
    widenRange(range, bits, from, Math.min(n, from + TABULATE_STEP));
    yield;
  }
  const [least, greatest] = range;
  const shift = Math.max(0, 32 - BUCKET_BITS - Math.clz32(greatest - least));
  const counts = new Uint32Array(1 << BUCKET_BITS);
  for (let from = 0; from < n; from += TABULATE_STEP) {
    countBuckets(bits, least, shift, counts, from, Math.min(n, from + TABULATE_STEP));
    yield;
  }

  // The bucket each position falls in, the values below it, and where its own are gathered.
  const places = new Int32Array(1 << BUCKET_BITS).fill(-1);
  const ascending = Array.from(positions, (_, i) => i).sort((a, b) => positions[a] - positions[b]);
  const runs = [];
  let gathered = 0;
  for (let k = 0, bucket = 0, below = 0; k < ascending.length && bucket < counts.length;) {
    const end = below + counts[bucket];
    if (positions[ascending[k]] < end) {
      const run = { below, start: gathered, size: counts[bucket], asked: [] };
      while (k < ascending.length && positions[ascending[k]] < end) run.asked.push(ascending[k++]);
      places[bucket] = gathered;
      gathered += run.size;
      runs.push(run);
    }
    below = end;
    bucket++;
  }
  const near = new Float64Array(gathered);
  for (let from = 0; from < n; from += TABULATE_STEP) {
    gatherBuckets(values, bits, least, shift, places, near, from, Math.min(n, from + TABULATE_STEP));
    yield;
  }

  const selected = new Array(positions.length);
  for (const { below, start, size, asked } of runs) {
    const sorted = yield* sortedAscendingSteps(near.subarray(start, start + size));
    for (const i of asked) selected[i] = sorted[positions[i] - below];
  }
  return selected;
}

/**
 * Values at given positions of the ascending order of `values`.
 *
 * This is what an order statistic — a minimum, a median, a quartile — needs: a
 * handful of positions. Values with few distinct numbers are read from a
 * counted tabulation, the others from the sorted values around them
 * (`selectByBucketSteps`).
 * Every copy of a value is the same number, so reading position `p` from
 * either gives the same result.
 *
 * `values` must already be free of non-finite entries; every caller filters
 * first. `positions` must be within `[0, values.length)`.
 *
 * @param {ArrayLike<number>} values
 * @param {ArrayLike<number>} positions - 0-based positions in ascending order
 * @returns {number[]} One value per requested position, in the requested order
 */
export function selectSorted(values, positions) {
  return finishSteps(selectSortedSteps(values, positions));
}

/**
 * `selectSorted` as steps, for a column on the page's thread.
 *
 * @param {ArrayLike<number>} values
 * @param {ArrayLike<number>} positions
 * @returns {import('../shared/concurrency-utils.js').Steps<number[]>}
 */
export function* selectSortedSteps(values, positions) {
  const requested = positions.length;
  const selected = new Array(requested);
  if (requested === 0) return selected;

  const tabulated = yield* tabulateValueCountsSteps(values);
  if (tabulated === null) return yield* selectByBucketSteps(values, positions);

  const { index, counts } = tabulated;
  const ascending = index.ascendingNumbers();
  const cumulative = new Float64Array(ascending.length);
  let running = 0;
  for (let i = 0; i < ascending.length; i++) {
    running += counts[ascending[i]];
    cumulative[i] = running;
  }

  let negativeZeros = -1;
  for (let i = 0; i < requested; i++) {
    const position = positions[i];
    // First distinct value whose cumulative count passes this position.
    let low = 0;
    let high = ascending.length - 1;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (cumulative[mid] <= position) low = mid + 1;
      else high = mid;
    }
    let value = index.values[ascending[low]];
    if (value === 0) {
      // -0 and +0 share one tabulated value; a sorted copy holds every -0
      // before every +0, so the position within the zero block decides.
      if (negativeZeros === -1) {
        negativeZeros = 0;
        for (let k = 0; k < values.length; k++) {
          if (values[k] === 0 && 1 / values[k] < 0) negativeZeros++;
        }
      }
      const blockStart = low === 0 ? 0 : cumulative[low - 1];
      value = position < blockStart + negativeZeros ? -0 : 0;
    }
    selected[i] = value;
  }
  return selected;
}

/**
 * Compute ranks with proper handling of ties (average rank method).
 *
 * @param {ArrayLike<number>} values - Finite values to rank
 * @returns {Float64Array} Ranks (1-based, fractional for ties)
 */
export function computeRanks(values) {
  return computeRanksWithTies(values).ranks;
}

/**
 * Average ranks together with the tie term `sum(t^3 - t)` over tie blocks.
 *
 * A value occupying 1-based ranks `r+1 … r+count` has average rank
 * `r + (count + 1) / 2`. Rank blocks are integers or exact halves and stay far
 * below 2^53 for any dataset that fits in memory, so this closed form is not an
 * approximation of averaging the individual ranks — it is the same number.
 *
 * The tie term is summed over the distinct values in the order they first
 * occur in `values` (the order a `Map` keyed by value enumerates them). A block
 * of more than about 208,000 equal values has a `t^3` past 2^53, where the
 * order of the additions decides the rounding; summing in first-occurrence
 * order keeps the term the same number however the blocks were found.
 *
 * Values with at most `MAX_TABULATED_DISTINCT_VALUES` distinct numbers are
 * ranked from their counts, in linear time and with no sort; others from
 * their ascending order, by the walk every rank of the app takes
 * (`numeric-order.js` `ranksWithTies`). Both give the same ranks and term.
 *
 * Values must be finite. -0 and +0 are one tied value, as `===` has them.
 *
 * @param {ArrayLike<number>} values
 * @returns {{ranks: Float64Array, tieTerm: number}}
 */
export function computeRanksWithTies(values) {
  const n = values.length;
  if (n === 0) return { ranks: new Float64Array(0), tieTerm: 0 };

  const tabulated = tabulateValueNumbers(values);
  if (tabulated !== null) {
    const { index, numbers, counts } = tabulated;
    const ascending = index.ascendingNumbers();
    const averageRank = new Float64Array(ascending.length);
    let ranked = 0;
    for (let i = 0; i < ascending.length; i++) {
      const number = ascending[i];
      const count = counts[number];
      averageRank[number] = ranked + (count + 1) / 2;
      ranked += count;
    }
    const ranks = new Float64Array(n);
    for (let i = 0; i < n; i++) ranks[i] = averageRank[numbers[i]];
    // Value numbers are assigned in first-occurrence order.
    let tieTerm = 0;
    for (let number = 0; number < index.size; number++) {
      const count = counts[number];
      if (count > 1) tieTerm += count * count * count - count;
    }
    return { ranks, tieTerm };
  }

  // More distinct values than the tabulation bound: the ranks and the tie
  // term from the linear-time ascending permutation, by the one walk of an
  // order (`numeric-order.js` `ranksWithTies`, the tie term in the same
  // first-occurrence order).
  const ranks = new Float64Array(n);
  const tieTerm = ranksWithTies(values, ascendingOrder(values), 0, n, ranks, 0);
  return { ranks, tieTerm };
}

// ============================================================================
// Statistical Tests
// ============================================================================

/** R's rule for the exact rank-sum test of two samples: both hold fewer values than this. */
const EXACT_RANK_SUM_BELOW = 50;

/** The null distribution of an exact rank-sum test, one comparison at a time. */
const exactNull = new ExactRankSum();

/**
 * The two-sided p-value of a Mann-Whitney U statistic by the normal with the
 * ties' variance and a continuity correction, as R's `wilcox.test` gives it
 * where a sample holds 50 values or more.
 *
 * @param {number} n1 - First sample size
 * @param {number} n2 - Second sample size
 * @param {number} statistic - U statistic (either tail)
 * @param {number} tieTerm - Σ(t³ − t) over the tie blocks of both
 * @returns {number}
 */
function mannWhitneyNormalPValue(n1, n2, statistic, tieTerm) {
  const n = n1 + n2;
  const variance = (n1 * n2 / 12) * (n + 1 - tieTerm / (n * (n - 1)));
  // Every value tied: the statistic is its mean, whatever the groups.
  if (!(variance > 0)) return 1;
  const z = Math.max(0, (Math.abs(statistic - (n1 * n2) / 2) - 0.5) / Math.sqrt(variance));
  return Math.min(1, Math.max(0, 2 * normalSurvival(z)));
}

/**
 * Running rank sum of the first sample and tie term, fed one tie block at a
 * time in ascending value order.
 *
 * A tie block is every copy of one value across both samples. `countA *
 * avgRank` replaces `countA` repeated additions of `avgRank`; both are exact in
 * IEEE-754 doubles because rank blocks are integers or exact halves and the
 * products and sums stay far below 2^53 for any dataset that fits in memory.
 * For an exact p-value the blocks go on to the null distribution (`exact`,
 * begun by the caller).
 */
export class TwoSampleRankSum {
  /** @param {ExactRankSum|null} exact */
  constructor(exact) {
    this.exact = exact;
    this.rankSumA = 0;
    this.tieTerm = 0;
    this.ranked = 0;
  }

  /**
   * @param {number} countA - Copies of the block's value in the first sample
   * @param {number} countB - Copies in the second sample
   */
  addBlock(countA, countB) {
    const tieCount = countA + countB;
    if (this.exact !== null) this.exact.addBlock(tieCount);
    if (tieCount > 1) {
      this.tieTerm += tieCount * tieCount * tieCount - tieCount;
    }
    // Ranks are 1-based: this block occupies ranks `ranked+1 … ranked+tieCount`.
    this.rankSumA += countA * (this.ranked + (tieCount + 1) / 2);
    this.ranked += tieCount;
  }
}

/**
 * Feed the tie blocks of both samples by counting distinct values, or return
 * `false` when the pooled sample carries more distinct values than the
 * tabulation bound (nothing has been fed then).
 *
 * Counting abandons as soon as the bound is crossed, so the wasted work on a
 * high-cardinality input is bounded by the bound itself and not by the sample
 * size.
 *
 * @param {ArrayLike<number>} group1
 * @param {ArrayLike<number>} group2
 * @param {TwoSampleRankSum} sums
 * @returns {boolean}
 */
function tabulateTwoSampleBlocks(group1, group2, sums) {
  const index = new DistinctValueIndex();
  const countA = new Float64Array(MAX_TABULATED_DISTINCT_VALUES);
  const countB = new Float64Array(MAX_TABULATED_DISTINCT_VALUES);

  for (let i = 0; i < group1.length; i++) {
    const number = index.numberOf(group1[i]);
    if (number === -1) return false;
    countA[number] += 1;
  }
  for (let i = 0; i < group2.length; i++) {
    const number = index.numberOf(group2[i]);
    if (number === -1) return false;
    countB[number] += 1;
  }

  const ascending = index.ascendingNumbers();
  for (let block = 0; block < ascending.length; block++) {
    sums.addBlock(countA[ascending[block]], countB[ascending[block]]);
  }
  return true;
}

/**
 * Feed the tie blocks of both samples by sorting each and merging them.
 *
 * Used when the pooled sample has too many distinct values to tabulate. Each
 * sample is sorted in linear time (`sortedAscending`) and the two sorted runs
 * are merged block by block, so no comparator runs per comparison and no
 * per-block table is kept.
 *
 * @param {ArrayLike<number>} group1
 * @param {ArrayLike<number>} group2
 * @param {TwoSampleRankSum} sums
 */
function mergeTwoSampleBlocks(group1, group2, sums) {
  const n1 = group1.length;
  const n2 = group2.length;
  const sortedA = sortedAscending(group1);
  const sortedB = sortedAscending(group2);
  let indexA = 0;
  let indexB = 0;

  while (indexA < n1 || indexB < n2) {
    const value = indexA < n1 && (indexB >= n2 || sortedA[indexA] <= sortedB[indexB])
      ? sortedA[indexA]
      : sortedB[indexB];

    let blockA = 0;
    while (indexA < n1 && sortedA[indexA] === value) {
      blockA++;
      indexA++;
    }
    let blockB = 0;
    while (indexB < n2 && sortedB[indexB] === value) {
      blockB++;
      indexB++;
    }
    sums.addBlock(blockA, blockB);
  }
}

/**
 * Mann-Whitney U test (Wilcoxon rank-sum test).
 * Non-parametric test for comparing two independent samples. As R 4.6's
 * `wilcox.test`: exact, ties or not, where both samples hold fewer than 50
 * values, else the normal with the ties' variance and a continuity
 * correction.
 *
 * @param {ArrayLike<number>} group1 - First group of values
 * @param {ArrayLike<number>} group2 - Second group of values
 * @returns {{statistic: number, pValue: number, pValueMethod: 'exact'|'asymptotic', u1: number, u2: number}} Test statistic and p-value
 */
export function mannWhitneyU(group1, group2) {
  const n1 = group1.length;
  const n2 = group2.length;

  if (n1 === 0 || n2 === 0) {
    return {
      statistic: NaN,
      pValue: NaN,
      pValueMethod: 'asymptotic',
      u1: NaN,
      u2: NaN
    };
  }

  // Rank-sum for group 1 with tie handling, walked one tie block at a time in
  // ascending value order — exactly the blocks an index sort of the pooled
  // sample produces, so the ranks, the rank sum and the tie term are the same
  // numbers.
  const exact = n1 < EXACT_RANK_SUM_BELOW && n2 < EXACT_RANK_SUM_BELOW ? exactNull : null;
  exact?.begin();
  const sums = new TwoSampleRankSum(exact);
  if (!tabulateTwoSampleBlocks(group1, group2, sums)) {
    mergeTwoSampleBlocks(group1, group2, sums);
  }
  const R1 = sums.rankSumA;
  const U1 = R1 - (n1 * (n1 + 1)) / 2;
  const U2 = n1 * n2 - U1;
  const U = Math.min(U1, U2);

  return {
    statistic: U,
    pValue: exact === null ? mannWhitneyNormalPValue(n1, n2, U, sums.tieTerm) : exact.test(n1, R1).pValue,
    pValueMethod: exact === null ? 'asymptotic' : 'exact',
    u1: U1,
    u2: U2
  };
}

/**
 * Welch's t-test from precomputed sample moments.
 *
 * @param {number} mean1 - First sample mean (or both means less one pivot:
 *   only their difference enters t)
 * @param {number} variance1 - First sample variance (ddof=1)
 * @param {number} n1 - First sample size
 * @param {number} mean2 - Second sample mean
 * @param {number} variance2 - Second sample variance (ddof=1)
 * @param {number} n2 - Second sample size
 * @returns {{statistic: number, pValue: number, df: number}} Test statistic, p-value, and degrees of freedom
 */
export function welchTTestFromMoments(mean1, variance1, n1, mean2, variance2, n2) {
  if (
    n1 < 2 ||
    n2 < 2 ||
    !Number.isFinite(mean1) ||
    !Number.isFinite(mean2) ||
    !Number.isFinite(variance1) ||
    !Number.isFinite(variance2) ||
    variance1 < 0 ||
    variance2 < 0
  ) {
    return { statistic: NaN, pValue: NaN, df: NaN };
  }

  const se = Math.sqrt(variance1 / n1 + variance2 / n2);
  if (se === 0) {
    const difference = mean1 - mean2;
    if (difference === 0) {
      return {
        statistic: 0,
        pValue: 1,
        df: n1 + n2 - 2
      };
    }
    return {
      statistic: difference < 0 ? -Infinity : Infinity,
      pValue: 0,
      df: n1 + n2 - 2
    };
  }

  const t = (mean1 - mean2) / se;

  // Welch-Satterthwaite degrees of freedom
  const share1 = variance1 / n1;
  const share2 = variance2 / n2;
  const num = (share1 + share2) * (share1 + share2);
  const denom = (share1 * share1) / (n1 - 1) + (share2 * share2) / (n2 - 1);
  const df = num / denom;

  const pValue = tTwoSidedP(t, df);

  return { statistic: t, pValue, df };
}

// This module focuses on mathematical computations only; interface number
// formatting lives in ui/components/display-format.js.

// ============================================================================
// Value Filtering Utilities
// ============================================================================

/**
 * Check if a value is a valid number (not NaN, not null, not undefined).
 *
 * @param {*} value - Value to check
 * @returns {boolean} True if value is a valid number
 */
export function isValidNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Centered second moments of the finite (x, y) pairs, computed in two passes.
 *
 * The one-pass form `n·Σx² − (Σx)²` cancels catastrophically: for a constant
 * variable whose value is not exactly representable (0.1, 23.4, …) it comes
 * out as a tiny negative number, so its square root is NaN, and with a large
 * offset it loses every significant digit. Centering on the mean first keeps
 * the sums non-negative and exact for a constant variable, which is detected
 * from its range and reported with a sum of squares of exactly zero.
 *
 * @param {ArrayLike<number>} xs
 * @param {ArrayLike<number>} ys
 * @returns {{ n: number, meanX: number, meanY: number, sxx: number, syy: number, sxy: number }}
 */
export function pairedCentredMoments(xs, ys) {
  const length = Math.min(xs.length, ys.length);
  let n = 0;
  let sumX = 0;
  let sumY = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < length; i++) {
    const x = xs[i];
    const y = ys[i];
    if (!isValidNumber(x) || !isValidNumber(y)) continue;
    n++;
    sumX += x;
    sumY += y;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (n === 0) {
    return { n: 0, meanX: NaN, meanY: NaN, sxx: 0, syy: 0, sxy: 0 };
  }
  const xConstant = minX === maxX;
  const yConstant = minY === maxY;
  const meanX = xConstant ? minX : sumX / n;
  const meanY = yConstant ? minY : sumY / n;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  if (!xConstant || !yConstant) {
    for (let i = 0; i < length; i++) {
      const x = xs[i];
      const y = ys[i];
      if (!isValidNumber(x) || !isValidNumber(y)) continue;
      const dx = xConstant ? 0 : x - meanX;
      const dy = yConstant ? 0 : y - meanY;
      sxx += dx * dx;
      syy += dy * dy;
      sxy += dx * dy;
    }
  }
  return { n, meanX, meanY, sxx, syy, sxy };
}

/**
 * Pearson coefficient from centered moments, clamped to [-1, 1] against
 * final-bit round-off; NaN when either variable has no variance: a constant
 * says nothing about a correlation (SciPy returns NaN with a
 * `ConstantInputWarning`), and r = 0 would read as evidence of none.
 *
 * @param {{ sxx: number, syy: number, sxy: number }} moments
 * @returns {number}
 */
export function pearsonFromCentredMoments({ sxx, syy, sxy }) {
  if (!(sxx > 0) || !(syy > 0)) return NaN;
  const r = sxy / Math.sqrt(sxx * syy);
  return Math.max(-1, Math.min(1, r));
}

/**
 * Pearson correlation of the finite (x, y) pairs (NaN for a constant variable).
 *
 * @param {ArrayLike<number>} xs
 * @param {ArrayLike<number>} ys
 * @returns {number}
 */
export function pearsonCorrelation(xs, ys) {
  return pearsonFromCentredMoments(pairedCentredMoments(xs, ys));
}

/**
 * Pseudocount added to both means of a log2 fold change.
 */
export const LOG2_FOLD_CHANGE_PSEUDOCOUNT = 0.01;

/**
 * log2 fold change of two group means.
 *
 * For non-negative expression this is exactly
 * `log2((meanA + pseudocount) / (meanB + pseudocount))`. Scaled or z-scored
 * expression can be negative, where that ratio has no meaning: it is NaN when
 * the means straddle `-pseudocount`, and its sign inverts when both are
 * negative. Such data are first shifted by the minimum of the compared cells,
 * so the ratio is taken between non-negative means, the result is always
 * finite, and its sign is always the sign of `meanA - meanB`.
 *
 * @param {number} meanA
 * @param {number} meanB
 * @param {number} minimum - Minimum value over the cells of both groups.
 * @param {number} [pseudocount=LOG2_FOLD_CHANGE_PSEUDOCOUNT]
 * @returns {number}
 */
export function log2FoldChangeOfMeans(
  meanA,
  meanB,
  minimum,
  pseudocount = LOG2_FOLD_CHANGE_PSEUDOCOUNT
) {
  if (
    !Number.isFinite(meanA)
    || !Number.isFinite(meanB)
    || !Number.isFinite(minimum)
  ) {
    throw new RangeError('Fold change requires finite means and minimum');
  }
  if (!Number.isFinite(pseudocount) || pseudocount <= 0) {
    throw new RangeError('Fold change pseudocount must be a positive finite number');
  }
  const shift = minimum < 0 ? -minimum : 0;
  return log2(
    (meanA + shift + pseudocount) / (meanB + shift + pseudocount)
  );
}

/**
 * Gaussian kernel density at each evaluation point, from a weighted support.
 *
 * `density[i] = sum_k weights[k] * phi((xs[i] - support[k]) / bandwidth) / (count * bandwidth)`,
 * summed over the support in order (`addKernelTerms`). The density plot sums
 * a large page in disjoint slices of `xs` across the analysis workers, and a
 * small one on the page's thread in runs of the support between which the
 * thread is handed back (`plots/density-curve.js` `densitySteps`); every
 * point's sum is the same terms added in the same order either way, so the
 * curve is the same to the last bit wherever it ran. Its exponential is
 * `expOfNonPositive`, as the argument `−u²/2` is never above 0: `exp`'s bits
 * at `Math.exp`'s cost.
 *
 * @param {ArrayLike<number>} support - Distinct values, or every value
 * @param {ArrayLike<number>|null} weights - Multiplicity of each support
 *   value, or null when every value is counted once
 * @param {ArrayLike<number>} xs - Evaluation points
 * @param {number} bandwidth - Kernel bandwidth
 * @param {number} count - Number of values the support stands for
 * @returns {Float64Array} One density per evaluation point
 */
export function kernelDensityAt(support, weights, xs, bandwidth, count) {
  const density = new Float64Array(xs.length);
  for (let i = 0; i < xs.length; i++) {
    density[i] = addKernelTerms(0, xs[i], support, weights, bandwidth, 0, support.length) / (count * bandwidth);
  }
  return density;
}

/**
 * `sum` plus the kernel terms of `support[from, to)` at the point `xi`, added
 * one after another in support order: a point's whole sum is this over the
 * whole support, or over consecutive runs of it with each run's result
 * carried into the next, with the same bits.
 *
 * @param {number} sum - The terms of the support before `from`, or 0
 * @param {number} xi - The evaluation point
 * @param {ArrayLike<number>} support
 * @param {ArrayLike<number>|null} weights - As `kernelDensityAt`'s
 * @param {number} bandwidth
 * @param {number} from
 * @param {number} to
 * @returns {number}
 */
export function addKernelTerms(sum, xi, support, weights, bandwidth, from, to) {
  if (weights === null) {
    // Unit weights: `1 * term` is `term`, exactly.
    for (let k = from; k < to; k++) {
      const u = (xi - support[k]) / bandwidth;
      sum += expOfNonPositive(-0.5 * u * u) / Math.sqrt(2 * Math.PI);
    }
  } else {
    for (let k = from; k < to; k++) {
      const u = (xi - support[k]) / bandwidth;
      sum += weights[k] * (expOfNonPositive(-0.5 * u * u) / Math.sqrt(2 * Math.PI));
    }
  }
  return sum;
}

/**
 * @fileoverview A gene column's moments as the analyses and the scores take
 * them: the mean of its finite values by a compensated sum, its centred sum
 * of squares in a second pass, its non-zero and finite counts, and whether
 * it is constant.
 *
 * A column is handed as a *sample* `{length, indices, values}`: the stored
 * entries of `length` values, `indices` strictly ascending, every position
 * not listed a zero. A value that is not finite is left out (a missing
 * measurement); a zero adds nothing.
 *
 * - **The mean** is a Neumaier-compensated sum of the non-zero finite values
 *   in position order (`neumaierStep`), `(sum + compensation) / n` over the
 *   `n` finite values; a constant column's mean is its value exactly (0 when
 *   every value is zero), so it has no spread at all.
 * - **The centred sum of squares** is `Σ(v − mean)²` over the non-zero
 *   finite values in position order, plus the zeros' `zeros · mean²` in one
 *   product; exactly 0 for a constant column.
 *
 * These are not the pass's moments (`../pass/moments.js`: plain sums,
 * scanpy's formula): they are the analyses' (differential expression, the
 * module score's bins, the mean z-score), and the scores computed from a
 * pass take them too, so a score has the same bits from a column and from a
 * pass.
 *
 * The same sums are kept **incrementally** in a state of
 * `MOMENT_STATE_WIDTH` numbers a gene (`addMomentEntry`, then
 * `momentStateMean`), fed a gene's entries in ascending position in as many
 * pieces as a pass cuts them into: the compensated sum is sequential, so the
 * loop cut in pieces gives the bits of the whole loop. A state of zeros is an
 * empty one, as a program's state starts.
 *
 * @module numerics/scores/column-moments
 */

/**
 * One step of Neumaier's compensated sum: the compensation `value` adds
 * when `sum + value` is rounded to `total`.
 *
 * @param {number} sum - The running sum before the value
 * @param {number} value
 * @param {number} total - `sum + value`
 * @returns {number}
 */
export function neumaierStep(sum, value, total) {
  return Math.abs(sum) >= Math.abs(value) ? (sum - total) + value : (value - total) + sum;
}

/**
 * Whether a column of `n` finite values, `zeros` of them zero, is constant:
 * every value zero, or none zero and the least non-zero value the largest.
 *
 * @param {number} n
 * @param {number} zeros
 * @param {number} minimum - Least non-zero finite value (Infinity for none)
 * @param {number} maximum - Largest non-zero finite value
 * @returns {boolean}
 */
function isConstantColumn(n, zeros, minimum, maximum) {
  return zeros === n || (zeros === 0 && minimum === maximum);
}

/**
 * The mean of a column's finite values from its compensated sum: NaN with
 * none, the value itself for a constant column.
 *
 * @param {number} sum
 * @param {number} compensation
 * @param {number} n - Finite values
 * @param {number} zeros - Of them zero
 * @param {number} minimum - Least non-zero finite value
 * @param {number} maximum - Largest non-zero finite value
 * @returns {number}
 */
function columnMean(sum, compensation, n, zeros, minimum, maximum) {
  if (n === 0) return NaN;
  if (isConstantColumn(n, zeros, minimum, maximum)) return zeros === n ? 0 : minimum;
  return (sum + compensation) / n;
}

/**
 * The error a sample whose indices are not strictly ascending within its
 * length raises, named for `owner`.
 *
 * @param {string} owner
 * @returns {RangeError}
 */
export function sampleOrderError(owner) {
  return Object.assign(new RangeError(`${owner}: sample indices must be strictly ascending and within its length`), { code: 'sample-index-order' });
}

/**
 * What a moment or a two-sample test needs of one sample, in one pass: the
 * finite count, the compensated sum of the finite values in position order,
 * their minimum (0 when a zero is among them), and the non-zero count.
 *
 * @param {{length: number, indices: ArrayLike<number>, values: ArrayLike<number>}} sample
 * @param {string} owner - Names the sample in an error
 * @returns {{n: number, zeros: number, nonZero: number, mean: number, constant: boolean, minimum: number}}
 */
export function describeSample(sample, owner) {
  const { length, indices, values } = sample;
  let nonFinite = 0;
  let nonZero = 0;
  let sum = 0;
  let compensation = 0;
  let minimum = Infinity;
  let maximum = -Infinity;
  let previous = -1;
  for (let k = 0; k < indices.length; k++) {
    const position = indices[k];
    if (position <= previous || position >= length) throw sampleOrderError(owner);
    previous = position;
    const value = values[k];
    if (!Number.isFinite(value)) {
      nonFinite++;
      continue;
    }
    if (value === 0) continue;
    nonZero++;
    const total = sum + value;
    compensation += neumaierStep(sum, value, total);
    sum = total;
    if (value < minimum) minimum = value;
    if (value > maximum) maximum = value;
  }
  const n = length - nonFinite;
  const zeros = n - nonZero;
  const constant = isConstantColumn(n, zeros, minimum, maximum);
  const mean = columnMean(sum, compensation, n, zeros, minimum, maximum);
  if (zeros > 0 && minimum > 0) minimum = 0;
  return { n, zeros, nonZero, mean, constant, minimum };
}

/**
 * `Σ(v − mean)²` over the non-zero finite entries of `values` and `zeros`
 * zeros (`zeros · mean²`, one rounding).
 *
 * @param {ArrayLike<number>} values
 * @param {number} zeros
 * @param {number} mean
 * @returns {number}
 */
function sumOfSquaresAbout(values, zeros, mean) {
  let squares = 0;
  for (let k = 0; k < values.length; k++) squares = addSquareAbout(squares, values[k], mean);
  return finishSquares(squares, zeros, mean);
}

/**
 * The running `Σ(v − mean)²` with one more value: a zero or a value that is
 * not finite adds nothing (the zeros are added once, `finishSquares`).
 *
 * @param {number} squares
 * @param {number} value
 * @param {number} mean
 * @returns {number}
 */
function addSquareAbout(squares, value, mean) {
  if (value === 0 || !Number.isFinite(value)) return squares;
  return squares + (value - mean) * (value - mean);
}

/**
 * The centred sum of squares from the non-zero values' and the zeros'.
 *
 * @param {number} squares - `Σ(v − mean)²` over the non-zero finite values
 * @param {number} zeros
 * @param {number} mean
 * @returns {number}
 */
function finishSquares(squares, zeros, mean) {
  return squares + zeros * (mean * mean);
}

/**
 * A sample's centred sum of squares about the mean `describeSample` gave:
 * exactly 0 for a constant sample.
 *
 * @param {{values: ArrayLike<number>}} sample
 * @param {{zeros: number, mean: number, constant: boolean}} described
 * @returns {number}
 */
export function sampleSumOfSquares(sample, described) {
  return described.constant ? 0 : sumOfSquaresAbout(sample.values, described.zeros, described.mean);
}

/**
 * The numbers a gene's incremental moments are kept in: the compensated
 * sum and its compensation, the values that are not finite, the non-zero
 * finite values, the least and the largest of those, and the running
 * `Σ(v − mean)²` of a second pass (`addSquareEntry`).
 */
export const MOMENT_STATE_WIDTH = 7;

const SUM = 0;
const COMPENSATION = 1;
const NON_FINITE = 2;
const NON_ZERO = 3;
const LEAST = 4;
const LARGEST = 5;
const SQUARES = 6;

/**
 * Add one stored entry's value to the gene state at `state[at …]`, in
 * ascending position after every entry added before it: `describeSample`'s
 * step. A zero adds nothing; a value that is not finite is counted.
 *
 * @param {Float64Array} state
 * @param {number} at
 * @param {number} value
 */
export function addMomentEntry(state, at, value) {
  if (!Number.isFinite(value)) {
    state[at + NON_FINITE] += 1;
    return;
  }
  if (value === 0) return;
  const sum = state[at + SUM];
  const total = sum + value;
  state[at + COMPENSATION] += neumaierStep(sum, value, total);
  state[at + SUM] = total;
  // A state of zeros holds no value yet: its first one is its least and its largest.
  if (state[at + NON_ZERO] === 0 || value < state[at + LEAST]) state[at + LEAST] = value;
  if (state[at + NON_ZERO] === 0 || value > state[at + LARGEST]) state[at + LARGEST] = value;
  state[at + NON_ZERO] += 1;
}

/** The finite values of a gene state over `length` positions. @param {Float64Array} state @param {number} at @param {number} length */
export const momentStateCount = (state, at, length) => length - state[at + NON_FINITE];

/** Whether a gene state over `length` positions is a constant column. @param {Float64Array} state @param {number} at @param {number} length */
function momentStateConstant(state, at, length) {
  const n = momentStateCount(state, at, length);
  const nonZero = state[at + NON_ZERO];
  return isConstantColumn(n, n - nonZero, nonZero === 0 ? Infinity : state[at + LEAST], nonZero === 0 ? -Infinity : state[at + LARGEST]);
}

/**
 * The mean of a gene state over `length` positions: `describeSample`'s
 * mean of the same entries.
 *
 * @param {Float64Array} state
 * @param {number} at
 * @param {number} length
 * @returns {number}
 */
export function momentStateMean(state, at, length) {
  const n = momentStateCount(state, at, length);
  const nonZero = state[at + NON_ZERO];
  return columnMean(state[at + SUM], state[at + COMPENSATION], n, n - nonZero,
    nonZero === 0 ? Infinity : state[at + LEAST], nonZero === 0 ? -Infinity : state[at + LARGEST]);
}

/**
 * The second pass of a gene state: one stored entry's value, in ascending
 * position, about the gene's mean (`momentStateMean`).
 *
 * @param {Float64Array} state
 * @param {number} at
 * @param {number} value
 * @param {number} mean
 */
export function addSquareEntry(state, at, value, mean) {
  state[at + SQUARES] = addSquareAbout(state[at + SQUARES], value, mean);
}

/**
 * The centred sum of squares of a gene state over `length` positions, once
 * its second pass is through: `sampleSumOfSquares` of the same entries.
 *
 * @param {Float64Array} state
 * @param {number} at
 * @param {number} length
 * @returns {number}
 */
export function momentStateSquares(state, at, length) {
  if (momentStateConstant(state, at, length)) return 0;
  const n = momentStateCount(state, at, length);
  return finishSquares(state[at + SQUARES], n - state[at + NON_ZERO], momentStateMean(state, at, length));
}

/**
 * The standard deviation (ddof 1) of a column of `n` finite values from its
 * centred sum of squares: NaN under two values, exactly 0 for a constant
 * column.
 *
 * @param {number} m2
 * @param {number} n
 * @returns {number}
 */
export function columnStd(m2, n) {
  return n < 2 ? NaN : Math.sqrt(m2 / (n - 1));
}

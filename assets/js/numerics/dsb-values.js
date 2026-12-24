/**
 * @fileoverview The value of a protein's count normalized by dsb (Mulè,
 * Martins & Tsang 2022): how many standard deviations of the empty droplets
 * its logarithm lies above their mean, less what the cell's own technical
 * noise adds,
 *
 *     (log(count + 10) − mean) / sd − slope · noise
 *
 * with a `mean`, a `sd` and a `slope` a protein and a `noise` a cell. One
 * spelling, in float64 and rounded to float32 once, so the browser, Python
 * and R make the same values of the same numbers.
 *
 * A count of 0 has a value too: these values are never sparse.
 *
 * Every function writes into arrays its caller owns and allocates nothing.
 *
 * @module numerics/dsb-values
 */

import { log } from './det-math.js';

/** What is added to a count before its logarithm: dsb's own, which keeps low counts from spreading. */
export const DSB_PSEUDOCOUNT = 10;

/** Counts under this have their logarithm kept. */
const KEPT_LOGS = 4096;
/** `log(count + 10)` of 0, 1, 2, …, made with the module: a run makes nothing that outlives it. */
const LOGS = Float64Array.from({ length: KEPT_LOGS }, (_, count) => log(count + DSB_PSEUDOCOUNT));

/**
 * `log(count + 10)`; a count is a small whole number, and a panel's entries
 * are many of the same few.
 *
 * @param {number} count
 * @returns {number}
 */
const logOf = count => (count >= 0 && count < KEPT_LOGS && Math.trunc(count) === count ? LOGS[count] : log(count + DSB_PSEUDOCOUNT));

/**
 * How far the logarithm of `count` lies above that of a count of 0: what a
 * protein's empty droplets are summed as, so a droplet without the protein
 * adds nothing.
 *
 * @param {number} count
 * @returns {number}
 */
export const dsbAbove = count => logOf(count) - LOGS[0];

/**
 * The mean and the standard deviation of `log(count + 10)` over some
 * droplets, of the sum of `dsbAbove` and of its squares.
 *
 * @param {number} sum
 * @param {number} squares
 * @param {number} droplets - 2 or more
 * @returns {{mean: number, sd: number}} `sd` 0 where every droplet has the protein alike
 */
export function dsbBackground(sum, squares, droplets) {
  return { mean: LOGS[0] + sum / droplets, sd: Math.sqrt(Math.max(0, squares - (sum * sum) / droplets) / (droplets - 1)) };
}

/**
 * A count without the background of the empty droplets: its logarithm's
 * distance above their mean, in their standard deviations.
 *
 * @param {number} count
 * @param {number} mean
 * @param {number} sd
 * @returns {number}
 */
export function dsbCorrected(count, mean, sd) {
  return (logOf(count) - mean) / sd;
}

/**
 * The normalized value of `count` of a protein in a cell, as a float32.
 *
 * @param {number} count
 * @param {number} mean
 * @param {number} sd
 * @param {number} slope - 0 where no noise is removed
 * @param {number} noise - The cell's; NaN for a cell with no value
 * @returns {number}
 */
export function dsbValue(count, mean, sd, slope, noise) {
  return Math.fround((logOf(count) - mean) / sd - slope * noise);
}

/**
 * What makes the values of some counts: a mean, a standard deviation and a
 * slope a protein, and a noise a cell.
 *
 * @typedef {Readonly<{mean: ArrayLike<number>, sd: ArrayLike<number>, slope: ArrayLike<number>}>} DsbProteins
 */

/**
 * The counts of one protein, a value a cell, made its values in place:
 * `values[k]` is of the cell of noise `noise[first + k]`. A cell not read
 * (NaN) stays so.
 *
 * @param {Float32Array} values
 * @param {number} first
 * @param {DsbProteins} proteins
 * @param {number} protein
 * @param {ArrayLike<number>} noise
 */
export function dsbColumn(values, first, { mean, sd, slope }, protein, noise) {
  const [center, spread, follows] = [mean[protein], sd[protein], slope[protein]];
  for (let k = 0; k < values.length; k++) values[k] = dsbValue(values[k], center, spread, follows, noise[first + k]);
}

/**
 * The counts of one cell, a value a protein from `first` on, made its values
 * in place.
 *
 * @param {Float32Array} values
 * @param {number} from
 * @param {number} to
 * @param {number} first - The protein of `values[from]`
 * @param {DsbProteins} proteins
 * @param {number} noise - The cell's
 */
export function dsbRow(values, from, to, first, { mean, sd, slope }, noise) {
  for (let k = from, protein = first; k < to; k++, protein++) values[k] = dsbValue(values[k], mean[protein], sd[protein], slope[protein], noise);
}

/** The `at`-th of `list` from `first` on; of no list, the number itself. */
const placeOf = (list, first, at) => (list === null ? first + at : list[first + at]);

/**
 * A block of counts in the form a matrix pass reads (`pass/entries.js`:
 * each major's entries, ascending, none of them 0) made the block of the
 * values: every minor of every major has one, a count of 0 too, so the
 * block's arrays hold `majors · minors` entries at least. In place, from the
 * last major back, so no entry is written over before it is read. A value
 * of exactly 0 is no entry, as in every block.
 *
 * @param {{ptr: Int32Array, minor: Int32Array, val: Float32Array}} block
 * @param {{majors: number, minors: number, byProtein: boolean, rows: ArrayLike<number>|null, proteins: ArrayLike<number>|null, first: number}} where -
 *   `byProtein`: its majors are the proteins; `rows`, `proteins`: which noise a cell of the pass and which background
 *   a protein of it has (null: its own place); `first`: the pass's place of the block's first major
 * @param {DsbProteins} background
 * @param {ArrayLike<number>} noise
 * @returns {number} The entries of the block
 */
export function dsbBlock({ ptr, minor, val }, { majors, minors, byProtein, rows, proteins, first }, { mean, sd, slope }, noise) {
  let zeros = 0;
  for (let k = majors - 1; k >= 0; k--) {
    const start = ptr[k];
    let entry = ptr[k + 1] - 1;
    for (let j = minors - 1; j >= 0; j--) {
      const count = entry >= start && minor[entry] === j ? val[entry--] : 0;
      const protein = byProtein ? placeOf(proteins, first, k) : placeOf(proteins, 0, j);
      const row = byProtein ? placeOf(rows, 0, j) : placeOf(rows, first, k);
      const value = dsbValue(count, mean[protein], sd[protein], slope[protein], noise[row]);
      if (value === 0) zeros++;
      minor[k * minors + j] = j;
      val[k * minors + j] = value;
    }
    ptr[k + 1] = (k + 1) * minors;
  }
  if (zeros === 0) return majors * minors;
  let kept = 0;
  for (let k = 0; k < majors; k++) {
    for (let at = k * minors; at < (k + 1) * minors; at++) {
      if (val[at] === 0) continue;
      minor[kept] = minor[at];
      val[kept++] = val[at];
    }
    ptr[k + 1] = kept;
  }
  return kept;
}

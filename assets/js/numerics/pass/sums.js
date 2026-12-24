/**
 * @fileoverview The per-cell sums of a matrix: a cell's total over its
 * genes and how many of its genes hold a value. One sequence of additions
 * whichever way the matrix is read: a float64 sum from +0, ascending
 * selected gene, an entry whose value is not finite left out (a missing
 * value adds nothing).
 *
 * Read by cells, a row is in hand and is summed at once (`sumOfRow`,
 * `nonzeroOfRow`). Read by genes, each gene adds its entries to the cells it
 * has (`addGeneToCells`), the genes in ascending order: the same additions
 * in the same order, so a matrix stored by rows and the same matrix stored
 * by genes give the same bits. A cell with no entry adds nothing (+0 plus a
 * sum is that sum), so skipping empty cells is the same sequence.
 *
 * What is summed is each value, or its `log1p` (`addLogsToCells`,
 * `sumOfRowLogs`: what a centered log ratio is made of,
 * `../expression-values.js` `clrSize`), by the same rule.
 *
 * @module numerics/pass/sums
 */

import { log1p } from '../det-math.js';

/**
 * One gene's entries `[from, to)` added to the cells they belong to:
 * `sums[minor[e] − first] += val[e]`, and `nonzero[minor[e] − first]`
 * counts the entry, for every entry whose value is finite and not zero.
 * `first` is the pass row element 0 of both arrays is: 0 (the default) for
 * arrays of every row, the first of a worker's rows where it holds its own
 * rows alone (owned state: `../program.js` `ownedOf`). Answers how many of
 * the entries held no finite value and so added nothing.
 *
 * @param {Float64Array} sums - By pass row, from row `first`
 * @param {Uint32Array|Int32Array|null} nonzero - By pass row, from row `first`, or null when no count is wanted
 * @param {ArrayLike<number>} minor - Pass rows, ascending
 * @param {ArrayLike<number>} val
 * @param {number} from
 * @param {number} to
 * @param {number} [first]
 * @returns {number} The entries of no finite value
 */
export function addGeneToCells(sums, nonzero, minor, val, from, to, first = 0) {
  let missing = 0;
  for (let e = from; e < to; e++) {
    const value = val[e];
    if (value - value !== 0) {
      missing++;
      continue;
    }
    if (value === 0) continue;
    const row = minor[e] - first;
    sums[row] += value;
    if (nonzero !== null) nonzero[row]++;
  }
  return missing;
}

/** Whole numbers under this have their `log1p` kept. */
const KEPT_LOGS = 4096;
/** `log1p` of 0, 1, 2, …, made with the module: a run makes nothing that outlives it. */
const LOGS = Float64Array.from({ length: KEPT_LOGS }, (_, count) => log1p(count));

/**
 * `log1p` of one value. A count is a small whole number, and a panel's
 * entries are many of the same few: those are looked up, the same bits.
 */
function logOf(value) {
  return value >= 0 && value < KEPT_LOGS && Math.trunc(value) === value ? LOGS[value] : log1p(value);
}

/**
 * `addGeneToCells`, of the `log1p` of each value.
 *
 * @type {typeof addGeneToCells}
 */
export function addLogsToCells(sums, nonzero, minor, val, from, to, first = 0) {
  let missing = 0;
  for (let e = from; e < to; e++) {
    const value = val[e];
    if (value - value !== 0) {
      missing++;
      continue;
    }
    if (value === 0) continue;
    const row = minor[e] - first;
    sums[row] += logOf(value);
    if (nonzero !== null) nonzero[row]++;
  }
  return missing;
}

/**
 * The sum of one row's entries `[from, to)`, ascending gene, from +0, the
 * values that are not finite left out.
 *
 * @param {ArrayLike<number>} val
 * @param {number} from
 * @param {number} to
 * @returns {number}
 */
export function sumOfRow(val, from, to) {
  let sum = 0;
  for (let e = from; e < to; e++) {
    const value = val[e];
    if (value - value === 0) sum += value;
  }
  return sum;
}

/**
 * `sumOfRow`, of the `log1p` of each value.
 *
 * @type {typeof sumOfRow}
 */
export function sumOfRowLogs(val, from, to) {
  let sum = 0;
  for (let e = from; e < to; e++) {
    const value = val[e];
    if (value - value === 0 && value !== 0) sum += logOf(value);
  }
  return sum;
}

/**
 * How many of one row's entries `[from, to)` hold a finite value that is
 * not zero.
 *
 * @param {ArrayLike<number>} val
 * @param {number} from
 * @param {number} to
 * @returns {number}
 */
export function nonzeroOfRow(val, from, to) {
  let count = 0;
  for (let e = from; e < to; e++) {
    const value = val[e];
    if (value - value === 0 && value !== 0) count++;
  }
  return count;
}

/**
 * A cell's total as a model of its counts reads one it is given (PCA's
 * analytic Pearson residuals): the total where it is finite and not
 * negative, else none (NaN: a cell whose total is not known).
 *
 * @param {number} total
 * @returns {number}
 */
export const knownTotal = total => (total >= 0 && total - total === 0 ? total : NaN);

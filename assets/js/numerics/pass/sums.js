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
 * @module numerics/pass/sums
 */

/**
 * One gene's entries `[from, to)` added to the cells they belong to:
 * `sums[minor[e]] += val[e]`, and `nonzero[minor[e]]` counts the entry,
 * for every entry whose value is finite and not zero.
 *
 * @param {Float64Array} sums - By pass row
 * @param {Uint32Array|Int32Array|null} nonzero - By pass row, or null when no count is wanted
 * @param {ArrayLike<number>} minor - Pass rows, ascending
 * @param {ArrayLike<number>} val
 * @param {number} from
 * @param {number} to
 */
export function addGeneToCells(sums, nonzero, minor, val, from, to) {
  for (let e = from; e < to; e++) {
    const value = val[e];
    if (value - value !== 0 || value === 0) continue;
    sums[minor[e]] += value;
    if (nonzero !== null) nonzero[minor[e]]++;
  }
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
 * A cell's total as a model of its counts reads it (the analytic Pearson
 * residuals, the binomial deviance): the total where it is finite and not
 * negative, else none (NaN: a cell whose total is not known).
 *
 * @param {number} total
 * @returns {number}
 */
export const knownTotal = total => (total >= 0 && total - total === 0 ? total : NaN);

/**
 * @fileoverview The LU decomposition of a square matrix with partial
 * pivoting, `P·A = L·U` (Golub & Van Loan, "Matrix Computations", §3.4,
 * the right-looking outer-product form), and the solve of `A·X = B` from
 * it: the absorbing probabilities of a Markov chain's transient states
 * (Palantir's fates, `programs/palantir-fates.js`).
 *
 * Made for an answer that is the same bits in every engine: only
 * `+ − × ÷`, each column eliminated in order, each row updated left to
 * right. The pivot of a column is the entry of largest magnitude on or
 * below its diagonal, ties to the smaller row, so the choice is the
 * data's alone.
 *
 * Everything lies in one work the caller hands (`luWorkLength`): the
 * matrix, row-major, which the factors overwrite (`U` on and above the
 * diagonal, `L`'s multipliers below it, `L`'s unit diagonal implied), and
 * the row each step swapped in. A decomposition makes nothing, so a unit of
 * a program factors in its scratch; and it is made a range of columns at a
 * time (`luFactor`), so a long one is a unit's steps with a checkpoint
 * between them (`../engine/README.md`, "What a unit is handed").
 *
 * @module numerics/linalg/lu
 */

import { formatCountOf } from '../../utils/format-units.js';

/**
 * The values the work of an LU decomposition of an `n × n` matrix takes:
 * the matrix (`n²`, row-major, at 0) and the pivots (`n`, at
 * `luPivotsAt(n)`: step `k` swapped row `k` with the row held there).
 *
 * @param {number} n
 * @returns {number}
 */
export function luWorkLength(n) {
  return n * n + n;
}

/** Where the work of an `n × n` decomposition holds its pivots. @param {number} n */
const luPivotsAt = n => n * n;

/**
 * The multiply-adds that eliminating columns `[from, to)` of an `n × n`
 * matrix makes: `Σ (n − k − 1)²`, what a caller cuts the decomposition
 * into steps by.
 *
 * @param {number} n
 * @param {number} from
 * @param {number} to
 * @returns {number}
 */
export function luWorkOf(n, from, to) {
  let work = 0;
  for (let k = from; k < to; k++) work += (n - k - 1) * (n - k - 1);
  return work;
}

/**
 * @param {Float64Array} work
 * @param {number} n
 */
function requireWork(work, n) {
  if (!Number.isSafeInteger(n) || n < 0) throw Object.assign(new RangeError(`A square matrix's order is a whole number of 0 or more, not ${String(n)}.`), { code: 'lu-order' });
  const length = luWorkLength(n);
  if (!(work instanceof Float64Array) || work.length < length) {
    throw Object.assign(new RangeError(`The work of an LU decomposition of order ${n} takes ${formatCountOf(length, 'value')}.`), { code: 'lu-work-length' });
  }
}

/**
 * Eliminate columns `[from, to)` of the matrix in `work` (row-major, its
 * first `n²` values), every column before `from` already eliminated: for
 * each column, the row of its largest entry on or below the diagonal is
 * swapped into place (whole rows, so the multipliers already made move
 * with their row), the multipliers below the diagonal are made, and the
 * rows below are updated. Columns `[0, n)` in one call or in any ranges in
 * order give the same bits.
 *
 * A column whose entries on and below the diagonal are all 0 has no pivot:
 * it is left as it is (its multipliers 0), and counted. The matrix is then
 * singular, and a solve from it answers what dividing by 0 makes.
 *
 * @param {Float64Array} work - At least `luWorkLength(n)` values
 * @param {number} n
 * @param {number} [from]
 * @param {number} [to]
 * @returns {number} The columns of `[from, to)` that had no pivot
 */
export function luFactor(work, n, from = 0, to = n) {
  requireWork(work, n);
  if (!(Number.isSafeInteger(from) && Number.isSafeInteger(to) && from >= 0 && from <= to && to <= n)) {
    throw Object.assign(new RangeError(`Columns ${String(from)} to ${String(to)} are no range of a matrix of order ${n}.`), { code: 'lu-columns' });
  }
  const pivots = luPivotsAt(n);
  let singular = 0;
  for (let k = from; k < to; k++) {
    const diagonal = k * n + k;
    let pivot = k;
    let largest = Math.abs(work[diagonal]);
    for (let i = k + 1; i < n; i++) {
      const magnitude = Math.abs(work[i * n + k]);
      if (magnitude > largest) {
        largest = magnitude;
        pivot = i;
      }
    }
    work[pivots + k] = pivot;
    if (pivot !== k) {
      for (let j = 0, top = k * n, other = pivot * n; j < n; j++) {
        const kept = work[top + j];
        work[top + j] = work[other + j];
        work[other + j] = kept;
      }
    }
    if (largest === 0) {
      singular++;
      continue;
    }
    const head = work[diagonal];
    for (let i = k + 1; i < n; i++) {
      const row = i * n;
      const factor = work[row + k] / head;
      work[row + k] = factor;
      if (factor === 0) continue;
      for (let j = k + 1, top = k * n; j < n; j++) work[row + j] -= factor * work[top + j];
    }
  }
  return singular;
}

/**
 * Solve `A·X = B` from the decomposition in `work` (`luFactor` of every
 * column): `B` is `n × columns`, row-major, overwritten by `X`. The rows of
 * `B` are swapped as the decomposition swapped them, then `L·Y = P·B` is
 * solved down the rows and `U·X = Y` up them, a row of `B` at a time, each
 * row's sum in ascending column of the factors.
 *
 * @param {Float64Array} work - The decomposition (`luFactor`)
 * @param {number} n
 * @param {Float64Array} b - At least `n · columns` values
 * @param {number} columns
 */
export function luSolve(work, n, b, columns) {
  requireWork(work, n);
  if (!Number.isSafeInteger(columns) || columns < 0) throw Object.assign(new RangeError(`A solve's right-hand sides are a whole number of 0 or more, not ${String(columns)}.`), { code: 'lu-right-hand-sides' });
  if (!(b instanceof Float64Array) || b.length < n * columns) throw Object.assign(new RangeError(`The right-hand sides of order ${n} hold ${formatCountOf(n * columns, 'value')}.`), { code: 'lu-right-hand-length' });
  const pivots = luPivotsAt(n);
  for (let k = 0; k < n; k++) {
    const pivot = work[pivots + k];
    if (pivot === k) continue;
    for (let c = 0, top = k * columns, other = pivot * columns; c < columns; c++) {
      const kept = b[top + c];
      b[top + c] = b[other + c];
      b[other + c] = kept;
    }
  }
  for (let i = 1; i < n; i++) {
    const row = i * columns;
    for (let k = 0; k < i; k++) {
      const factor = work[i * n + k];
      if (factor === 0) continue;
      for (let c = 0, from = k * columns; c < columns; c++) b[row + c] -= factor * b[from + c];
    }
  }
  for (let i = n - 1; i >= 0; i--) {
    const row = i * columns;
    for (let k = i + 1; k < n; k++) {
      const factor = work[i * n + k];
      if (factor === 0) continue;
      for (let c = 0, from = k * columns; c < columns; c++) b[row + c] -= factor * b[from + c];
    }
    const head = work[i * n + i];
    for (let c = 0; c < columns; c++) b[row + c] /= head;
  }
}

/**
 * @fileoverview The eigenvalues and eigenvectors of a small symmetric
 * matrix, by cyclic Jacobi rotations (Jacobi 1846; the rotation's stable
 * formulas as in Golub & Van Loan, "Matrix Computations", §8.5).
 *
 * Made for matrices of tens of rows (the covariance of a latent space), and
 * for an answer that is the same bits in every engine:
 *
 * - only `+ − × ÷` and `Math.sqrt`;
 * - the pairs are rotated in one fixed order, row by row, until a sweep
 *   leaves the matrix diagonal to the last bit a double holds;
 * - the pairs are ordered by falling eigenvalue, equal values by the column
 *   they were found in;
 * - an eigenvector is known only up to its sign: the component of largest
 *   magnitude is made positive, the first one where several are as large.
 *
 * @module numerics/linalg/sym-eigen
 */

import { formatCountOf } from '../../utils/format-units.js';

/** The off-diagonal part is zero to the last bit when its squares sum to less than this share of the matrix's. */
const CONVERGED_SHARE = 2 ** -104;

/**
 * Sweeps after which the iteration ends whatever is left. Jacobi's method
 * converges quadratically, in about ten sweeps for any matrix of this kind;
 * the bound only makes the loop finite for a matrix that holds a value that
 * is not finite.
 */
const SWEEPS_MOST = 64;

/**
 * The eigenpairs of the symmetric `n × n` matrix `matrix` (row-major; its
 * upper triangle is read, the lower is taken to mirror it).
 *
 * @param {ArrayLike<number>} matrix - `n · n` values
 * @param {number} n
 * @returns {{values: Float64Array, vectors: Float64Array}} `values[k]` falling;
 *   eigenvector `k` is `vectors[k · n … k · n + n)`, of length 1
 */
export function symmetricEigen(matrix, n) {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`A matrix's rows are a whole number of 0 or more, not ${String(n)}.`);
  if (matrix.length !== n * n) {
    throw new RangeError(`A symmetric matrix of ${formatCountOf(n, 'row')} holds ${formatCountOf(n * n, 'value')}, not ${matrix.length}.`);
  }
  const a = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = i; j < n; j++) {
      a[i * n + j] = matrix[i * n + j];
      a[j * n + i] = matrix[i * n + j];
    }
  }
  // Column k of v is the k-th eigenvector once a is diagonal.
  const v = new Float64Array(n * n);
  for (let i = 0; i < n; i++) v[i * n + i] = 1;

  let total = 0;
  for (let i = 0; i < n * n; i++) total += a[i] * a[i];
  for (let sweep = 0; sweep < SWEEPS_MOST; sweep++) {
    let off = 0;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) off += a[i * n + j] * a[i * n + j];
    }
    if (!(2 * off > CONVERGED_SHARE * total)) break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = a[p * n + q];
        if (apq === 0) continue;
        // The rotation that makes a[p][q] zero: t is the smaller root of t² + 2·θ·t − 1 = 0.
        const theta = (a[q * n + q] - a[p * n + p]) / (2 * apq);
        const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k * n + p];
          const akq = a[k * n + q];
          a[k * n + p] = c * akp - s * akq;
          a[k * n + q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p * n + k];
          const aqk = a[q * n + k];
          a[p * n + k] = c * apk - s * aqk;
          a[q * n + k] = s * apk + c * aqk;
        }
        // What the two rotations leave of the pair is rounding: it is zero by construction.
        a[p * n + q] = 0;
        a[q * n + p] = 0;
        for (let k = 0; k < n; k++) {
          const vkp = v[k * n + p];
          const vkq = v[k * n + q];
          v[k * n + p] = c * vkp - s * vkq;
          v[k * n + q] = s * vkp + c * vkq;
        }
      }
    }
  }

  const order = Array.from({ length: n }, (_, k) => k).sort((left, right) => a[right * n + right] - a[left * n + left] || left - right);
  const values = new Float64Array(n);
  const vectors = new Float64Array(n * n);
  order.forEach((column, k) => {
    values[k] = a[column * n + column];
    let largest = 0;
    for (let i = 0; i < n; i++) {
      if (Math.abs(v[i * n + column]) > Math.abs(largest)) largest = v[i * n + column];
    }
    const sign = largest < 0 ? -1 : 1;
    for (let i = 0; i < n; i++) vectors[k * n + i] = sign * v[i * n + column];
  });
  return { values, vectors };
}

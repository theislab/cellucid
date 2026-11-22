/**
 * @fileoverview The eigenvalues and eigenvectors of a small symmetric
 * matrix: Householder tridiagonalisation, then the implicit QL method with
 * shifts on the tridiagonal matrix (Wilkinson & Reinsch, "Handbook for
 * Automatic Computation II: Linear Algebra", procedures `tred2` and `tql2`,
 * as EISPACK publishes them; the statements follow JAMA's public-domain
 * port).
 *
 * Made for matrices of tens to hundreds of rows (the covariance of a latent
 * space, the Rayleigh–Ritz matrix of a randomized PCA), and for an answer
 * that is the same bits in every engine:
 *
 * - only `+ − × ÷` and `Math.sqrt`, with the library's scaled `hypot`
 *   (`householder-qr.js`) where the algorithm takes one;
 * - the reflections and rotations in one fixed order;
 * - the pairs are ordered by falling eigenvalue, equal values by the column
 *   they were found in;
 * - an eigenvector is known only up to its sign: the component of largest
 *   magnitude is made positive, the first one where several are as large.
 *
 * @module numerics/linalg/sym-eigen
 */

import { formatCountOf } from '../../utils/format-units.js';
import { hypot } from './householder-qr.js';

/** An off-diagonal element is zero once it is below this share of the largest |d| + |e| met. */
const EPSILON = 2 ** -52;

/**
 * QL steps after which one eigenvalue is taken as it is. The method
 * converges in a few steps an eigenvalue for any matrix of this kind; the
 * bound only makes the loop finite for a matrix that holds a value that is
 * not finite.
 */
const STEPS_MOST = 30;

/**
 * The values the work of `symmetricEigen` takes for a matrix of `n` rows,
 * laid in this order: the matrix, reduced in place and then the
 * eigenvectors answered (`n × n`, at 0: a caller may build the matrix
 * there, row-major), the reduction's transpose rotated into the vectors
 * (`n × n`), the diagonal (`n`), the subdiagonal (`n`), the eigenvalues
 * answered (`n`, at `symmetricEigenValuesAt`) and the columns in the order
 * answered (`n`). A work for more rows serves fewer.
 *
 * @param {number} n
 * @returns {number}
 */
export function symmetricEigenWorkLength(n) {
  return 2 * n * n + 4 * n;
}

/** Where `symmetricEigen` of a matrix of `n` rows leaves the eigenvalues in its work (the vectors lie at 0). */
export const symmetricEigenValuesAt = n => 2 * n * n + 2 * n;

/**
 * The eigenpairs of the symmetric `n × n` matrix `matrix` (row-major; its
 * upper triangle is read, the lower is taken to mirror it).
 *
 * It answers in its work, and makes nothing: a unit of a program solves in
 * its scratch (`../engine/README.md`, the rules a unit obeys).
 *
 * @param {ArrayLike<number>} matrix - At least `n · n` values, of which the first are the matrix: memory apart from
 *   the work, or the work itself (its first `n · n` values), which is then reduced in place
 * @param {number} n
 * @param {Float64Array} work - At least `symmetricEigenWorkLength(n)` values. On return eigenvalue `k` (falling) lies
 *   at `symmetricEigenValuesAt(n) + k`, and its eigenvector, of length 1, at `k · n … k · n + n` of the work, until it
 *   is handed to another solution
 */
export function symmetricEigen(matrix, n, work) {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`A matrix's rows are a whole number of 0 or more, not ${String(n)}.`);
  if (matrix.length < n * n) {
    throw new RangeError(`A symmetric matrix of ${formatCountOf(n, 'row')} holds ${formatCountOf(n * n, 'value')}, not ${matrix.length}.`);
  }
  const length = symmetricEigenWorkLength(n);
  if (!(work instanceof Float64Array) || work.length < length) {
    throw new RangeError(`The work of the eigenpairs of a matrix of ${formatCountOf(n, 'row')} takes ${formatCountOf(length, 'value')}.`);
  }
  // Where each part lies in the work (`symmetricEigenWorkLength`).
  const V = 0;
  const W = n * n;
  const d = 2 * n * n;
  const e = d + n;
  const values = symmetricEigenValuesAt(n);
  const order = values + n;
  // V holds the matrix, then the orthogonal matrix of the reduction: V[i][j] is work[V + i · n + j]. Each element read
  // of the upper triangle is written back where it lies, and its mirror below, which no later step of the copy reads:
  // so the copy is the same where the matrix is the work itself.
  for (let i = 0; i < n; i++) {
    for (let j = i; j < n; j++) {
      const value = matrix[i * n + j];
      work[V + i * n + j] = value;
      work[V + j * n + i] = value;
    }
  }
  work.fill(0, d, d + n);
  work.fill(0, e, e + n);
  if (n > 0) tridiagonalise(work, V, d, e, n);
  // The QL rotations act on columns of V; held as rows of W (W = Vᵀ) they walk memory in order.
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < n; k++) work[W + i * n + k] = work[V + k * n + i];
  }
  diagonalise(work, W, d, e, n);

  // The columns by falling value, equal values by column (each column goes before the earlier ones of a smaller
  // value only), sorted by insertion in the work. V is free now: the vectors are answered over it.
  for (let k = 0; k < n; k++) {
    let at = k;
    while (at > 0 && work[d + k] > work[d + work[order + at - 1]]) {
      work[order + at] = work[order + at - 1];
      at--;
    }
    work[order + at] = k;
  }
  for (let k = 0; k < n; k++) {
    const column = work[order + k];
    work[values + k] = work[d + column];
    let largest = 0;
    for (let i = 0; i < n; i++) {
      if (Math.abs(work[W + column * n + i]) > Math.abs(largest)) largest = work[W + column * n + i];
    }
    const sign = largest < 0 ? -1 : 1;
    for (let i = 0; i < n; i++) work[V + k * n + i] = sign * work[W + column * n + i];
  }
}

/**
 * `tred2`: reduce the symmetric matrix in `V` to tridiagonal form by
 * Householder reflections, row `n − 1` first; on return `d` is the diagonal,
 * `e[1 … n)` the subdiagonal (`e[0]` is 0), and `V` the orthogonal matrix
 * that reduced it. Each is where it lies in the work `w` (`V`, `d` and `e`
 * are offsets of it).
 */
function tridiagonalise(w, V, d, e, n) {
  for (let j = 0; j < n; j++) w[d + j] = w[V + (n - 1) * n + j];
  for (let i = n - 1; i > 0; i--) {
    // Scale the row to avoid underflow and overflow in the squares.
    let scale = 0;
    let h = 0;
    for (let k = 0; k < i; k++) scale += Math.abs(w[d + k]);
    if (scale === 0) {
      w[e + i] = w[d + i - 1];
      for (let j = 0; j < i; j++) {
        w[d + j] = w[V + (i - 1) * n + j];
        w[V + i * n + j] = 0;
        w[V + j * n + i] = 0;
      }
    } else {
      // The Householder vector.
      for (let k = 0; k < i; k++) {
        w[d + k] /= scale;
        h += w[d + k] * w[d + k];
      }
      let f = w[d + i - 1];
      let g = Math.sqrt(h);
      if (f > 0) g = -g;
      w[e + i] = scale * g;
      h -= f * g;
      w[d + i - 1] = f - g;
      for (let j = 0; j < i; j++) w[e + j] = 0;
      // The similarity transformation applied to the rows and columns still to reduce.
      for (let j = 0; j < i; j++) {
        f = w[d + j];
        w[V + j * n + i] = f;
        g = w[e + j] + w[V + j * n + j] * f;
        for (let k = j + 1; k <= i - 1; k++) {
          g += w[V + k * n + j] * w[d + k];
          w[e + k] += w[V + k * n + j] * f;
        }
        w[e + j] = g;
      }
      f = 0;
      for (let j = 0; j < i; j++) {
        w[e + j] /= h;
        f += w[e + j] * w[d + j];
      }
      const hh = f / (h + h);
      for (let j = 0; j < i; j++) w[e + j] -= hh * w[d + j];
      for (let j = 0; j < i; j++) {
        f = w[d + j];
        g = w[e + j];
        for (let k = j; k <= i - 1; k++) w[V + k * n + j] -= f * w[e + k] + g * w[d + k];
        w[d + j] = w[V + (i - 1) * n + j];
        w[V + i * n + j] = 0;
      }
    }
    w[d + i] = h;
  }
  // Accumulate the transformations.
  for (let i = 0; i < n - 1; i++) {
    w[V + (n - 1) * n + i] = w[V + i * n + i];
    w[V + i * n + i] = 1;
    const h = w[d + i + 1];
    if (h !== 0) {
      for (let k = 0; k <= i; k++) w[d + k] = w[V + k * n + i + 1] / h;
      for (let j = 0; j <= i; j++) {
        let g = 0;
        for (let k = 0; k <= i; k++) g += w[V + k * n + i + 1] * w[V + k * n + j];
        for (let k = 0; k <= i; k++) w[V + k * n + j] -= g * w[d + k];
      }
    }
    for (let k = 0; k <= i; k++) w[V + k * n + i + 1] = 0;
  }
  for (let j = 0; j < n; j++) {
    w[d + j] = w[V + (n - 1) * n + j];
    w[V + (n - 1) * n + j] = 0;
  }
  w[V + (n - 1) * n + n - 1] = 1;
  w[e + 0] = 0;
}

/**
 * `tql2`: the eigenvalues of the tridiagonal matrix (`d`, `e`) by the
 * implicit QL method with Wilkinson's shift, and the rotations applied to
 * the rows of `W` (the reduction's transpose), so that on return row `k`
 * of `W` is the eigenvector of `d[k]` (unordered). Each is where it lies in
 * the work `w` (`W`, `d` and `e` are offsets of it).
 */
function diagonalise(w, W, d, e, n) {
  for (let i = 1; i < n; i++) w[e + i - 1] = w[e + i];
  if (n > 0) w[e + n - 1] = 0;
  let f = 0;
  let largest = 0;
  for (let l = 0; l < n; l++) {
    // The first negligible subdiagonal element at or after l (w[e + n − 1] is 0: one is always found).
    largest = Math.max(largest, Math.abs(w[d + l]) + Math.abs(w[e + l]));
    let m = l;
    while (m < n - 1 && !(Math.abs(w[e + m]) <= EPSILON * largest)) m++;
    if (m > l) {
      let steps = 0;
      do {
        steps++;
        // The shift.
        let g = w[d + l];
        let p = (w[d + l + 1] - g) / (2 * w[e + l]);
        let r = hypot(p, 1);
        if (p < 0) r = -r;
        w[d + l] = w[e + l] / (p + r);
        w[d + l + 1] = w[e + l] * (p + r);
        const dl1 = w[d + l + 1];
        let h = g - w[d + l];
        for (let i = l + 2; i < n; i++) w[d + i] -= h;
        f += h;
        // The implicit QL transformation.
        p = w[d + m];
        let c = 1;
        let c2 = c;
        let c3 = c;
        const el1 = w[e + l + 1];
        let s = 0;
        let s2 = 0;
        for (let i = m - 1; i >= l; i--) {
          c3 = c2;
          c2 = c;
          s2 = s;
          g = c * w[e + i];
          h = c * p;
          r = hypot(p, w[e + i]);
          w[e + i + 1] = s * r;
          s = w[e + i] / r;
          c = p / r;
          p = c * w[d + i] - s * g;
          w[d + i + 1] = h + s * (c * g + s * w[d + i]);
          // Rows i and i + 1 of W are columns i and i + 1 of the vectors.
          const below = (i + 1) * n;
          const at = i * n;
          for (let k = 0; k < n; k++) {
            h = w[W + below + k];
            w[W + below + k] = s * w[W + at + k] + c * h;
            w[W + at + k] = c * w[W + at + k] - s * h;
          }
        }
        p = (-s * s2 * c3 * el1 * w[e + l]) / dl1;
        w[e + l] = s * p;
        w[d + l] = c * p;
      } while (Math.abs(w[e + l]) > EPSILON * largest && steps < STEPS_MOST);
    }
    w[d + l] += f;
    w[e + l] = 0;
  }
}

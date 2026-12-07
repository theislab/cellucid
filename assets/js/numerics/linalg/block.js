/**
 * @fileoverview The pieces of a block eigen iteration that do not know its
 * operator, shared by every program that finds the leading eigenpairs of a
 * symmetric operator over a block of vectors: PCA's randomized block Krylov
 * iteration over genes (`programs/pca-krylov.js`) and a graph's
 * Chebyshev-filtered subspace iteration over cells. The operator's product
 * and the driver (how the block is filtered between Rayleigh–Ritz steps)
 * are each program's own; so is the orthonormalisation by Householder QR,
 * which only PCA's few thousand rows can afford in one unit.
 *
 * A block is `rows × width` values, row-major, at an offset of a typed
 * array. The pieces are of two kinds:
 *
 * - **Row pieces**, which a program's unit runs over its run of rows
 *   `[from, to)`: the parts of a projection `Aᵀ·M` (`projectRows`), and the
 *   products `M −= A·C` (`subtractRows`) and `Y += A·C` (`addRows`) with a
 *   small matrix `C`. Every value of a part is one sum over the rows in
 *   ascending order, and an entry of `A` that is 0 adds nothing (a dead
 *   column of a basis adds no term, even against a value that is not
 *   finite). The sign rule's part, the largest `|value|` of each column and
 *   the key of its row (`largestOfRows`), is a row piece as well.
 * - **Folds and small matrices**, which a unit of one runs once the parts
 *   are made: the parts summed in part order (`foldParts`, `sumOfParts`;
 *   `largestKeyOf`), the Rayleigh–Ritz step on the projected matrix
 *   (`rayleighRitz`, `ritzRank`, `ritzVectors`, on `sym-eigen.js`), and the
 *   rotation that orthonormalises a block from its Gram matrix
 *   (`svqbRotation`: Stathopoulos & Wu 2002, "SVQB").
 *
 * So a sum over a block's rows is the parts of its row groups (a unit
 * each) folded in group order: one fixed order, whichever worker made which
 * part, so the answer is the same bits on any gang (`../README.md`,
 * "Invariants"). Deflation against locked columns `U` is these pieces in
 * turn: the parts of `UᵀM` by groups, folded, `M −= U·(UᵀM)`, and again.
 *
 * Only `+ − × ÷` and `Math.sqrt`. Nothing here makes an array: a unit
 * calls them over the run's buffers and its scratch.
 *
 * @module numerics/linalg/block
 */

import { formatCountOf } from '../../utils/format-units.js';
import { symmetricEigen, symmetricEigenValuesAt, symmetricEigenWorkLength } from './sym-eigen.js';

/**
 * A direction is dead once its size falls below this share of the size it
 * is measured against: a column's norm after a backward-stable
 * orthogonalisation against its norm before (PCA's Householder QR), a Ritz
 * value against the first.
 */
export const DEAD_BELOW = 2 ** -30;

/**
 * A direction of a block is dead once its Gram matrix's eigenvalue falls
 * below this share of the largest (a norm under `2^−20` of the largest).
 * The Gram matrix squares a block's condition, and its eigenvalues are
 * known only to about `2^−52` of the largest, whatever the rows: a
 * direction under `2^−40` is that rounding, and orthonormalising it would
 * make a column of noise (measured: developer doc 40, the trajectory's
 * numerics).
 */
const GRAM_DEAD_BELOW = 2 ** -40;

/**
 * The parts of `Aᵀ·M` over the rows `[from, to)`: `out[at + i·q + j]` is
 * `Σ_r A[a + r·p + i] · M[m + r·q + j]`, the rows ascending; `p × q` values
 * written, zero where no row adds a term.
 *
 * @param {Float64Array} A - `p` columns a row, from offset `a`
 * @param {number} a
 * @param {number} p
 * @param {Float64Array} M - `q` columns a row, from offset `m`
 * @param {number} m
 * @param {number} q
 * @param {number} from
 * @param {number} to
 * @param {Float64Array} out
 * @param {number} at
 */
export function projectRows(A, a, p, M, m, q, from, to, out, at) {
  out.fill(0, at, at + p * q);
  for (let r = from; r < to; r++) {
    const ar = a + r * p;
    const mr = m + r * q;
    for (let i = 0; i < p; i++) {
      const value = A[ar + i];
      if (value === 0) continue;
      const o = at + i * q;
      for (let j = 0; j < q; j++) out[o + j] += value * M[mr + j];
    }
  }
}

/**
 * `M −= A·C` over the rows `[from, to)`: each `M[m + r·q + j]` less
 * `A[a + r·p + i] · C[c + i·q + j]` for `i` ascending, one term at a time.
 *
 * @param {Float64Array} M - `q` columns a row, from offset `m`
 * @param {number} m
 * @param {number} q
 * @param {Float64Array} A - `p` columns a row, from offset `a`
 * @param {number} a
 * @param {number} p
 * @param {Float64Array} C - `p × q`, row-major, from offset `c`
 * @param {number} c
 * @param {number} from
 * @param {number} to
 */
export function subtractRows(M, m, q, A, a, p, C, c, from, to) {
  for (let r = from; r < to; r++) {
    const ar = a + r * p;
    const mr = m + r * q;
    for (let i = 0; i < p; i++) {
      const value = A[ar + i];
      if (value === 0) continue;
      const ci = c + i * q;
      for (let j = 0; j < q; j++) M[mr + j] -= value * C[ci + j];
    }
  }
}

/**
 * `Y += A·C` over the rows `[from, to)`: each `Y[y + r·q + j]` plus
 * `A[a + r·p + i] · C[c + i·q + j]` for `i` ascending, one term at a time.
 * Over rows the caller zeroed, it is the rotation `Y = A·C`; over several
 * blocks of a basis in turn, the Ritz vectors on the whole basis.
 *
 * @param {Float64Array} Y - `q` columns a row, from offset `y`
 * @param {number} y
 * @param {number} q
 * @param {Float64Array} A - `p` columns a row, from offset `a`
 * @param {number} a
 * @param {number} p
 * @param {Float64Array} C - `p × q`, row-major, from offset `c`
 * @param {number} c
 * @param {number} from
 * @param {number} to
 */
export function addRows(Y, y, q, A, a, p, C, c, from, to) {
  for (let r = from; r < to; r++) {
    const ar = a + r * p;
    const yr = y + r * q;
    for (let i = 0; i < p; i++) {
      const value = A[ar + i];
      if (value === 0) continue;
      const ci = c + i * q;
      for (let j = 0; j < q; j++) Y[yr + j] += value * C[ci + j];
    }
  }
}

/**
 * The sum of part `x` of `count` parts laid `stride` apart: `parts[x]` first,
 * then `parts[stride + x]`, and on, from 0.
 *
 * @param {ArrayLike<number>} parts
 * @param {number} count
 * @param {number} stride
 * @param {number} x
 * @returns {number}
 */
export function sumOfParts(parts, count, stride, x) {
  let total = 0;
  for (let part = 0; part < count; part++) total += parts[part * stride + x];
  return total;
}

/**
 * `out[x] = sumOfParts(parts, count, stride, x)` for each `x` of `[from, to)`:
 * the parts of a sum over rows (a unit each, `stride` values apart) folded
 * in part order.
 *
 * @param {ArrayLike<number>} parts
 * @param {number} count
 * @param {number} stride
 * @param {number} from
 * @param {number} to
 * @param {Float64Array} out
 */
export function foldParts(parts, count, stride, from, to, out) {
  for (let x = from; x < to; x++) out[x] = sumOfParts(parts, count, stride, x);
}

/**
 * The sign rule's part of the rows `[from, to)`: for each of the `width`
 * columns of `M` (`width` values a row, from offset `m`), the largest
 * `|value|` at `best[at + j]` and its row's key at `best[at + width + j]`
 * (`2 · width` values written). A row's key is `keys[r]`, or the row itself
 * where there are no keys; of equal sizes the smaller key is taken. A
 * column with no number keeps size −1, smaller than any.
 *
 * @param {Float64Array} M
 * @param {number} m
 * @param {number} width
 * @param {number} from
 * @param {number} to
 * @param {ArrayLike<number>|null} keys - Each row's key, ascending or not (a cell's original position where rows are
 *   reordered); null: the row
 * @param {Float64Array} best
 * @param {number} at
 */
export function largestOfRows(M, m, width, from, to, keys, best, at) {
  for (let j = 0; j < width; j++) {
    best[at + j] = -1;
    best[at + width + j] = 0;
  }
  for (let r = from; r < to; r++) {
    const key = keys === null ? r : keys[r];
    const row = m + r * width;
    for (let j = 0; j < width; j++) {
      const size = Math.abs(M[row + j]);
      if (size > best[at + j] || (size === best[at + j] && key < best[at + width + j])) {
        best[at + j] = size;
        best[at + width + j] = key;
      }
    }
  }
}

/**
 * The key of column `j`'s largest `|value|` over `count` parts of
 * `largestOfRows` (each `2 · width` values, laid one after another), the
 * smaller key of equal sizes; −1 where no part holds a number. A program
 * makes the value at that key positive: the sign rule (scikit-learn's for
 * PCA), the same answer whichever rows each part covered.
 *
 * @param {ArrayLike<number>} best
 * @param {number} count
 * @param {number} width
 * @param {number} j
 * @param {number} [at] - Where the first part lies in `best`
 * @returns {number}
 */
export function largestKeyOf(best, count, width, j, at = 0) {
  let size = -1;
  let key = -1;
  for (let part = 0; part < count; part++) {
    const s = best[at + part * 2 * width + j];
    const k = best[at + part * 2 * width + width + j];
    if (s > size || (s === size && s >= 0 && k < key)) {
      size = s;
      key = k;
    }
  }
  return key;
}

/**
 * The Rayleigh–Ritz step: the eigenpairs of the projected matrix `T`
 * (`m × m`, row-major) on its live columns (`live[x]` 1), solved in `work`
 * (`symmetricEigen`). Two columns of one block of `block` columns (made by
 * one product) meet in the average of `T` and its transpose; columns of two
 * blocks in the upper triangle, the earlier block's projection of the later
 * one, which is all a Krylov basis computes of it. Answers how many columns
 * live (`size`): `columns[x]` is the `x`-th, eigenvalue `c` (falling) lies at
 * `symmetricEigenValuesAt(size) + c` of the work and its vector, over the
 * live columns, at `c · size`.
 *
 * @param {Float64Array} T
 * @param {number} m
 * @param {number} block - Columns a block: `m` where the whole matrix is one block's (a subspace iteration's)
 * @param {ArrayLike<number>} live
 * @param {Int32Array} columns - At least `m` values
 * @param {Float64Array} work - At least `symmetricEigenWorkLength(m)` values
 * @param {number} [at] - Where `T` starts in its array
 * @param {number} [liveAt] - Where `live` starts in its array
 * @returns {number}
 */
export function rayleighRitz(T, m, block, live, columns, work, at = 0, liveAt = 0) {
  let size = 0;
  for (let x = 0; x < m; x++) if (live[liveAt + x] === 1) columns[size++] = x;
  // The matrix is built where the eigen problem reduces it (the work's first size², row-major), and its vectors are
  // answered over it.
  for (let x = 0; x < size; x++) {
    for (let y = x; y < size; y++) {
      const a = columns[x];
      const b = columns[y];
      const value = Math.floor(a / block) === Math.floor(b / block) ? (T[at + a * m + b] + T[at + b * m + a]) / 2 : T[at + a * m + b];
      work[x * size + y] = value;
      work[y * size + x] = value;
    }
  }
  symmetricEigen(work, size, work);
  return size;
}

/**
 * How many of the first `count` pairs of a Rayleigh–Ritz step of `size`
 * live columns (`rayleighRitz`) hold a direction of a positive
 * semidefinite operator: those, from the first, whose eigenvalue is above
 * `DEAD_BELOW` of the first (none where the first is not above 0). Those
 * after them are noise of the arithmetic, and a program writes them as 0.
 *
 * @param {Float64Array} work
 * @param {number} size
 * @param {number} count
 * @returns {number}
 */
export function ritzRank(work, size, count) {
  const values = symmetricEigenValuesAt(size);
  let rank = 0;
  while (rank < Math.min(count, size) && work[values] > 0 && work[values + rank] > DEAD_BELOW * work[values]) rank++;
  return rank;
}

/**
 * The first `count` vectors of a Rayleigh–Ritz step of `size` live columns
 * (`rayleighRitz`) on the basis: `W[columns[x] · width + c]` is vector `c`'s
 * entry on live column `x`. Entries on dead columns, and of vectors from
 * `count` on, are left as they are.
 *
 * @param {Float64Array} work
 * @param {number} size
 * @param {Int32Array} columns
 * @param {number} count
 * @param {Float64Array} W - A row a column of the basis, `width` values a row
 * @param {number} width
 * @param {number} [at] - Where `W` starts in its array
 */
export function ritzVectors(work, size, columns, count, W, width, at = 0) {
  for (let c = 0; c < count; c++) {
    for (let x = 0; x < size; x++) W[at + columns[x] * width + c] = work[c * size + x];
  }
}

/**
 * The values the work of `svqbRotation` takes for a block of `width`
 * columns: the eigen problem's (`symmetricEigenWorkLength`), then each
 * column's scale (`width`). A work for more columns serves fewer.
 *
 * @param {number} width
 * @returns {number}
 */
export function svqbWorkLength(width) {
  return symmetricEigenWorkLength(width) + width;
}

/**
 * The rotation that orthonormalises a block `B` of `width` columns from its
 * Gram matrix `G = BᵀB` (`width × width`, row-major, its upper triangle
 * read): `B·S` has orthonormal columns (Stathopoulos & Wu 2002, "SVQB").
 * With `D` each column's inverse norm (0 for a zero column), the scaled
 * Gram `D·G·D` is solved (`symmetricEigen`, pairs by falling value), and
 * `S = D·U·Λ^{-1/2}` over its live directions: those whose eigenvalue is
 * above `GRAM_DEAD_BELOW` of the largest, a prefix of the pairs. A dead
 * direction's column of `S` is 0, so `B·S` holds the live directions first
 * and zeros after them. Answers how many live.
 *
 * The scaled Gram's condition is at most the block's squared: one rotation
 * leaves `(B·S)ᵀ(B·S) − I` at about that times the unit roundoff, and a
 * second rotation, from the Gram of `B·S`, leaves it at the roundoff.
 *
 * @param {ArrayLike<number>} G
 * @param {number} width
 * @param {Float64Array} work - At least `svqbWorkLength(width)` values
 * @param {Float64Array} S - `width × width` values written, row-major
 * @returns {number}
 */
export function svqbRotation(G, width, work, S) {
  if (G.length < width * width) {
    throw new RangeError(`The Gram matrix of a block of ${formatCountOf(width, 'column')} holds ${formatCountOf(width * width, 'value')}, not ${G.length}.`);
  }
  const length = svqbWorkLength(width);
  if (!(work instanceof Float64Array) || work.length < length) {
    throw new RangeError(`The work of the rotation of a block of ${formatCountOf(width, 'column')} takes ${formatCountOf(length, 'value')}.`);
  }
  const scale = symmetricEigenWorkLength(width);
  for (let i = 0; i < width; i++) {
    const square = G[i * width + i];
    work[scale + i] = square > 0 ? 1 / Math.sqrt(square) : 0;
  }
  // The scaled Gram is built where the eigen problem reduces it.
  for (let i = 0; i < width; i++) {
    for (let j = i; j < width; j++) {
      const value = work[scale + i] * G[i * width + j] * work[scale + j];
      work[i * width + j] = value;
      work[j * width + i] = value;
    }
  }
  symmetricEigen(work, width, work);
  const values = symmetricEigenValuesAt(width);
  const largest = work[values];
  let live = 0;
  while (live < width && largest > 0 && work[values + live] > GRAM_DEAD_BELOW * largest) live++;
  for (let c = 0; c < width; c++) {
    const inverse = c < live ? 1 / Math.sqrt(work[values + c]) : 0;
    for (let i = 0; i < width; i++) S[i * width + c] = c < live ? work[scale + i] * work[c * width + i] * inverse : 0;
  }
  return live;
}

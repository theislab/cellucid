/**
 * @fileoverview The thin QR decomposition of a tall matrix by Householder
 * reflections (Householder 1958; the reflector and its application as in
 * Golub & Van Loan, "Matrix Computations", §5.1–5.2), and the scaled
 * `hypot` the library's small solvers use.
 *
 * Made for an answer that is the same bits in every engine: only
 * `+ − × ÷` and `Math.sqrt`, the columns reflected in order, each sum in
 * ascending row. `Math.hypot` is not used: the standard leaves its result
 * to the engine.
 *
 * @module numerics/linalg/householder-qr
 */

import { formatCountOf } from '../../utils/format-units.js';

/**
 * `√(a² + b²)` without overflow or underflow on the way: the larger
 * magnitude `r` times `√(1 + (s/r)²)`, with `s` the smaller.
 *
 * @param {number} a
 * @param {number} b
 * @returns {number}
 */
export function hypot(a, b) {
  const x = Math.abs(a);
  const y = Math.abs(b);
  const r = x > y ? x : y;
  if (r === 0) return 0;
  const s = (x > y ? y : x) / r;
  return r * Math.sqrt(1 + s * s);
}

/**
 * The values the work of `householderQr` takes for a matrix of
 * `rows × cols`, laid in this order: the column-major working copy
 * (`rows × cols`, each reflector laid over its column), each reflector's
 * `vᵀv` (`min(rows, cols)`), `R` (`cols × cols`, at `householderQrRAt`), `Q`
 * (`rows × cols`, at `householderQrQAt`) and one reflector's products with
 * the columns of `Q` (`cols`). A work for more rows serves fewer.
 *
 * @param {number} rows
 * @param {number} cols
 * @returns {number}
 */
export function householderQrWorkLength(rows, cols) {
  return 2 * rows * cols + Math.min(rows, cols) + cols * cols + cols;
}

/** Where `householderQr` of a `rows × cols` matrix leaves `R` in its work: `cols × cols`, row-major. */
export const householderQrRAt = (rows, cols) => rows * cols + Math.min(rows, cols);

/** Where `householderQr` of a `rows × cols` matrix leaves `Q` in its work: `rows × cols`, row-major. */
export const householderQrQAt = (rows, cols) => householderQrRAt(rows, cols) + cols * cols;

/**
 * The thin QR decomposition `A = Q·R` of the `rows × cols` matrix `A`
 * (row-major). Column `j` is reflected by `I − 2·v·vᵀ/(vᵀv)` with
 * `v = x + sign(x₀)·‖x‖·e₀` (`x` the column from row `j` down; the sign of
 * a zero is +), so `R`'s diagonal holds `−sign(x₀)·‖x‖`. A column that is
 * zero below its diagonal is left as it is: its reflector is `I`, and
 * `R_jj` is 0. Where `rows < cols`, the columns of `Q` from `rows` on and
 * the rows of `R` from `rows` on are zero, and `Q·R = A` still holds.
 *
 * It answers in its work, and makes nothing: a unit of a program
 * decomposes in its scratch, as often as it runs (`../engine/README.md`,
 * the rules a unit obeys).
 *
 * @param {ArrayLike<number>} matrix - At least `at + rows · cols` values, of which those from `at` are `A`,
 *   row-major; read once, before anything is written (it may be where `Q` is then copied to)
 * @param {number} rows
 * @param {number} cols
 * @param {Float64Array} work - At least `householderQrWorkLength(rows, cols)` values. On return `Q` (`rows × cols`,
 *   row-major, orthonormal columns: the first `min(rows, cols)`) lies at `householderQrQAt(rows, cols)` and `R`
 *   (`cols × cols`, row-major, upper triangular) at `householderQrRAt(rows, cols)`, until it is handed to another
 *   decomposition
 * @param {number} [at] - Where `A` starts in `matrix`: one of several matrices laid in one array
 */
export function householderQr(matrix, rows, cols, work, at = 0) {
  if (!Number.isSafeInteger(rows) || rows < 0) throw Object.assign(new RangeError(`A matrix's rows are a whole number of 0 or more, not ${String(rows)}.`), { code: 'qr-rows' });
  if (!Number.isSafeInteger(cols) || cols < 0) throw Object.assign(new RangeError(`A matrix's columns are a whole number of 0 or more, not ${String(cols)}.`), { code: 'qr-columns' });
  if (!Number.isSafeInteger(at) || at < 0 || matrix.length < at + rows * cols) {
    throw Object.assign(new RangeError(`A matrix of ${formatCountOf(rows, 'row')} and ${formatCountOf(cols, 'column')} from position ${String(at)} takes ${formatCountOf(at + rows * cols, 'value')}; its array holds ${matrix.length}.`), { code: 'qr-matrix-length' });
  }
  const length = householderQrWorkLength(rows, cols);
  if (!(work instanceof Float64Array) || work.length < length) {
    throw Object.assign(new RangeError(`The work of a QR decomposition of ${formatCountOf(rows, 'row')} and ${formatCountOf(cols, 'column')} takes ${formatCountOf(length, 'value')}.`), { code: 'qr-work-length' });
  }
  const steps = Math.min(rows, cols);
  // Where each part lies in the work (`householderQrWorkLength`): the working copy at 0.
  const square = rows * cols;
  const r0 = householderQrRAt(rows, cols);
  const q0 = householderQrQAt(rows, cols);
  const dots = q0 + rows * cols;
  // Column-major working copy: column j is work[j·rows … j·rows + rows), so every reflection walks memory in order.
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) work[j * rows + i] = matrix[at + i * cols + j];
  }
  // Reflector v_j lies over column j of the copy from row j down, which no later step reads: it differs from the
  // column only in its first entry. vᵀv is 0 for the identity.
  work.fill(0, square, square + steps);
  work.fill(0, r0, r0 + cols * cols);

  for (let j = 0; j < steps; j++) {
    const column = j * rows;
    let norm = 0;
    for (let i = j; i < rows; i++) norm = hypot(norm, work[column + i]);
    if (norm === 0) {
      for (let k = j; k < cols; k++) work[r0 + j * cols + k] = work[k * rows + j];
      continue;
    }
    const sign = work[column + j] < 0 ? -1 : 1;
    work[column + j] += sign * norm;
    let vv = 0;
    for (let i = j; i < rows; i++) vv += work[column + i] * work[column + i];
    work[square + j] = vv;
    work[r0 + j * cols + j] = -sign * norm;
    for (let k = j + 1; k < cols; k++) {
      const other = k * rows;
      let dot = 0;
      for (let i = j; i < rows; i++) dot += work[column + i] * work[other + i];
      const f = (2 * dot) / vv;
      for (let i = j; i < rows; i++) work[other + i] -= f * work[column + i];
      work[r0 + j * cols + k] = work[other + j];
    }
  }

  // Q's columns: the first `steps` columns of the identity, reflected back from the last reflector to the first, made
  // row-major where they are answered. Column c of the identity is zero above row c, and reflector j touches rows j and
  // below only. A reflector's product with each column it reflects is summed in ascending row, every column at once
  // (`dots`), so Q is walked in memory order; each column's sum, and each entry's update, is the one of a column alone.
  work.fill(0, q0, q0 + rows * cols);
  for (let c = 0; c < steps; c++) work[q0 + c * cols + c] = 1;
  for (let j = steps - 1; j >= 0; j--) {
    const vv = work[square + j];
    if (vv === 0) continue;
    const reflector = j * rows;
    work.fill(0, dots + j, dots + steps);
    for (let i = j; i < rows; i++) {
      const vi = work[reflector + i];
      const row = q0 + i * cols;
      for (let c = j; c < steps; c++) work[dots + c] += vi * work[row + c];
    }
    for (let c = j; c < steps; c++) work[dots + c] = (2 * work[dots + c]) / vv;
    for (let i = j; i < rows; i++) {
      const vi = work[reflector + i];
      const row = q0 + i * cols;
      for (let c = j; c < steps; c++) work[row + c] -= work[dots + c] * vi;
    }
  }
}

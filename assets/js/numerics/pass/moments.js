/**
 * @fileoverview A gene's moments over the cells of a pass: the mean and the
 * variance (ddof 1) of its values, how many cells hold a value that is not
 * zero, and how many cells it is taken over.
 *
 * Kept as four float64 numbers a gene (`MOMENT_WIDTH`): `Σx`, `Σx²`, the
 * entries that are not zero and the entries that are not finite (missing:
 * a value that is not known for that cell). Each is one sequential sum a
 * gene, ascending pass row, from +0 (`addMoment`), so a gene's moments are
 * the same bits whether the matrix is read by cells or by genes and however
 * it is cut. A cell with no entry holds a zero, which adds nothing to the
 * sums and is counted in the cells by `finishMoments`.
 *
 * The variance is scanpy's formula, `(Σx² − n·mean²)/(n − 1)`, clamped at 0:
 * plain sums, whose cancellation is bounded for the values a pass reads
 * (developer doc 40, the matrix pass). The moments the analyses keep
 * (`app/analysis`) are another cache with its own order of summation.
 *
 * @module numerics/pass/moments
 */

/** The numbers a gene's moments are kept in, and the numbers `finishMoments` writes. */
export const MOMENT_WIDTH = 4;

/**
 * Add the value `x` of one cell to the moments at `acc[at … at + 4)`.
 * A value that is not finite is counted as missing and adds nothing else;
 * a zero adds nothing.
 *
 * @param {Float64Array} acc
 * @param {number} at
 * @param {number} x
 */
export function addMoment(acc, at, x) {
  if (x - x !== 0) {
    acc[at + 3] += 1;
    return;
  }
  if (x === 0) return;
  acc[at] += x;
  acc[at + 1] += x * x;
  acc[at + 2] += 1;
}

/**
 * The moments at `acc[at … at + 4)`, over a pass of `rows` cells, as
 * `out[to] = mean`, `out[to + 1] = variance` (ddof 1, clamped at 0),
 * `out[to + 2]` the cells with a value that is not zero, `out[to + 3] = n`
 * (the cells whose value is known). With no known value the mean is NaN;
 * with one, the variance is. `out` may be `acc`.
 *
 * @param {Float64Array} acc
 * @param {number} at
 * @param {number} rows
 * @param {Float64Array} out
 * @param {number} [to]
 */
export function finishMoments(acc, at, rows, out, to = at) {
  const sum = acc[at];
  const squares = acc[at + 1];
  const nonzero = acc[at + 2];
  const n = rows - acc[at + 3];
  const mean = n > 0 ? sum / n : NaN;
  const variance = n > 1 ? (squares - n * mean * mean) / (n - 1) : NaN;
  out[to] = mean;
  out[to + 1] = variance < 0 ? 0 : variance;
  out[to + 2] = nonzero;
  out[to + 3] = n;
}

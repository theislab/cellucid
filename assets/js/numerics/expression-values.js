/**
 * @fileoverview The expression transform's arithmetic: each cell's factor
 * and a value in the transform (`data/expression-transform.js` holds the
 * setting, its keys, words and records; `data/library-sizes.js` the totals).
 *
 * - A cell's **factor** is `fround(sum / total)`: `sum` the common total each
 *   cell is scaled to (scanpy's `target_sum`), `total` the cell's own total
 *   count. A cell whose total is 0 has the factor 0 (its zeros stay zeros); a
 *   cell with no total (NaN, not read) has none (NaN).
 * - A **value** in the transform is `fround(y · f)` (normalized),
 *   `fround(log1p(y))` (log1p) or `fround(log1p(y · f))` (both), the product
 *   in float64 and the logarithm det-math's (`det-math.js`), so it is one
 *   value in every engine. A zero stays zero, so a sparse gene stays sparse,
 *   and a value that is not finite (a cell not read) stays as it is.
 * - The proteins of a cell are normalized by its **centered log ratio**
 *   instead (CLR, Seurat's `NormalizeData(normalization.method = "CLR",
 *   margin = 2)`): `log1p(y / g)`, `g` the exponential of the mean of
 *   `log1p(y)` over the cell's proteins (`clrSize`). That is a value in the
 *   transform with `g` in the place of the total and 1 of the common total.
 *
 * Every function writes into an array its caller owns and allocates
 * nothing: the page's callers allocate through the memory model
 * (`utils/large-arrays.js` `allocateTypedArray`), a kernel into its
 * arena. A kernel's hot loop may write `log1pFloat32(y * f)` in line;
 * `tests/expression-transform.test.mjs` holds that statement to
 * `transformValue`.
 *
 * @module numerics/expression-values
 */

import { formatCountOf } from '../utils/format-units.js';
import { exp, log1pFloat32 } from './det-math.js';

/**
 * One cell's factor: `fround(sum / total)`, 0 for a total of 0, NaN for no
 * total (NaN, or a value that is not a total).
 *
 * @param {number} total - The cell's total count
 * @param {number} sum - The common total each cell is scaled to
 * @returns {number}
 */
export function cellFactor(total, sum) {
  return total > 0 ? Math.fround(sum / total) : total === 0 ? 0 : NaN;
}

/**
 * What a cell's proteins are divided by for their centered log ratio: the
 * exponential of the mean of `log1p(y)` over its `features` proteins, 1 for
 * a cell of no count. NaN for no sum.
 *
 * @param {number} logSum - The sum of `log1p(y)` over the cell's proteins
 * @param {number} features - How many proteins the matrix has, those of no count included
 * @returns {number}
 */
export function clrSize(logSum, features) {
  return exp(logSum / features);
}

function requireLength(array, length, what) {
  if (array.length < length) {
    throw new RangeError(`${what} has ${formatCountOf(array.length, 'position')}; ${formatCountOf(length, 'position')} are written`);
  }
}

/**
 * Each cell's factor (`cellFactor`) into `out`, position by position.
 *
 * @param {ArrayLike<number>} totals - Each cell's total count (NaN: none)
 * @param {number} sum - The common total each cell is scaled to
 * @param {Float32Array} out - At least as long as `totals`
 * @returns {Float32Array} `out`
 */
export function cellFactorsInto(totals, sum, out) {
  requireLength(out, totals.length, 'The factors\' array');
  for (let cell = 0; cell < totals.length; cell++) out[cell] = cellFactor(totals[cell], sum);
  return out;
}

/**
 * One value in the transform: `y · factor` (`factor` null: not normalized),
 * then `log1p` when asked, rounded to float32. Zero stays zero; a value that
 * is not finite stays as it is.
 *
 * @param {number} value
 * @param {number|null} factor
 * @param {boolean} log1pAsked
 * @returns {number}
 */
export function transformValue(value, factor, log1pAsked) {
  if (value === 0 || !Number.isFinite(value)) return value;
  const scaled = factor === null ? value : value * factor;
  return log1pAsked ? log1pFloat32(scaled) : Math.fround(scaled);
}

function requireFactors(factors, end, what) {
  if (factors === null) return;
  if (!(factors instanceof Float32Array)) throw new TypeError('Cell factors are a Float32Array of one factor a position');
  if (end > factors.length) {
    throw new RangeError(`${what} reaches position ${end - 1}; the factors cover ${formatCountOf(factors.length, 'position')}`);
  }
}

/**
 * Consecutive positions `[from, from + values.length)` in the transform:
 * `out[k]` is `values[k]` at position `from + k`, scaled by
 * `factors[from + k]` (`factors` null: not normalized). A whole gene is its
 * rows from 0; rows read for cells added start where they do.
 *
 * @param {ArrayLike<number>} values
 * @param {number} from - The position of `values[0]`
 * @param {Float32Array|null} factors - One a position
 * @param {boolean} log1pAsked
 * @param {Float32Array} out - At least as long as `values`
 * @returns {Float32Array} `out`
 */
export function transformRowsInto(values, from, factors, log1pAsked, out) {
  requireFactors(factors, from + values.length, 'A transformed gene');
  requireLength(out, values.length, 'A transformed gene\'s array');
  for (let k = 0; k < values.length; k++) out[k] = transformValue(values[k], factors === null ? null : factors[from + k], log1pAsked);
  return out;
}

/**
 * Entries in the transform, each at its own position: `out[k]` is
 * `values[k]` scaled by `factors[positions[k]]` (`factors` null: not
 * normalized). A gene's non-zero entries (`positions` its cells), and a
 * block of genes read in a cell subset (`positions` the subset's), are
 * both such entries.
 *
 * @param {ArrayLike<number>} values
 * @param {ArrayLike<number>} positions - One a value
 * @param {Float32Array|null} factors - One a position
 * @param {boolean} log1pAsked
 * @param {Float32Array} out - At least as long as `values`
 * @returns {Float32Array} `out`
 */
export function transformEntriesInto(values, positions, factors, log1pAsked, out) {
  requireFactors(factors, 0, 'A transformed entry');
  if (positions.length < values.length) throw new RangeError('Transformed entries name one position a value');
  requireLength(out, values.length, 'Transformed entries\' array');
  for (let k = 0; k < values.length; k++) {
    let factor = null;
    if (factors !== null) {
      const position = positions[k];
      if (position >= factors.length) {
        throw new RangeError(`A transformed entry names position ${position}; the factors cover ${formatCountOf(factors.length, 'position')}`);
      }
      factor = factors[position];
    }
    out[k] = transformValue(values[k], factor, log1pAsked);
  }
  return out;
}

/**
 * What whole cells of an expression matrix add up to, recorded beside the
 * matrix by whoever writes it (`CELL_TOTALS_ATTRIBUTE`).
 *
 * Values that never were whole numbers (TPM) show a log1p by one sign alone:
 * undone in the right base, every cell's add up to the same total
 * (`log1p-evidence.js`). A matrix stored by cell answers that from its first
 * rows. Stored by gene, as Cellucid stores every expression matrix, whole
 * cells lie all over it, and only a pass over the matrix would. So the writer,
 * which has the cells at hand, keeps what the first ones add up to, read in
 * each way (`READ_AS`): numbers alone. What they say is for the page to judge,
 * by the one rule it applies to the rows it reads itself.
 *
 * The Python and R packages write the same numbers for the same matrix, to
 * the last digits in which two math libraries differ
 * (`cellucid/prepare_data/_cell_totals.py`, `R/cell-totals.R`; one fixture
 * holds the three to it, `cell-totals-conformance.json`); the specification
 * says what the attribute holds.
 *
 * @module data/anndata/cell-totals
 */

import { attributeValue } from './elements.js';
import { CELL_TOTALS_ATTRIBUTE } from './reserved-names.js';
import { expm1, log } from '../../numerics/det-math.js';

/** How many cells are totaled, the first ones: as many as tell a half-precision matrix, whose totals are the least exact. */
export const TOTALED_CELLS = 32;

/** The ways a matrix's values are read: as they stand (null), or as the log1p in e, 2 and 10, each by what turns a value into its natural log. */
export const READ_AS = Object.freeze([null, 1, log(2), log(10)]);

/** The largest total that is recorded: one past it, which JSON may not hold, is said as it. No data adds up to it. */
export const LARGEST_TOTAL = 1e300;

/**
 * One whole cell: how many values above 0 it holds, the largest, and what
 * they add up to read each way.
 *
 * @typedef {readonly [number, number, number, number, number, number]} CellTotals
 */

/**
 * @param {Iterable<number>} values - A cell's values, of every gene
 * @returns {CellTotals}
 */
export function cellTotals(values) {
  let count = 0;
  let largest = 0;
  const totals = READ_AS.map(() => 0);
  for (const value of values) {
    if (!(value > 0)) continue;
    count++;
    if (value > largest) largest = value;
    for (let way = 0; way < READ_AS.length; way++) totals[way] += READ_AS[way] === null ? value : expm1(value * READ_AS[way]);
  }
  return /** @type {any} */ ([count, ...[largest, ...totals].map(number => Math.min(number, LARGEST_TOTAL))]);
}

/**
 * The attribute a writer says of a matrix; none where its first cells hold
 * whole numbers alone (counts) or one below 0 (scaled), which no log1p gives.
 *
 * @param {ReadonlyArray<ArrayLike<number> & Iterable<number>>} cells - The values of its first `TOTALED_CELLS` cells
 * @returns {Record<string, CellTotals[]>}
 */
export function cellTotalsAttribute(cells) {
  let whole = true;
  for (const values of cells) {
    for (const value of values) {
      if (value < 0) return {};
      if (value !== Math.floor(value) && !Number.isNaN(value)) whole = false;
    }
  }
  return whole ? {} : { [CELL_TOTALS_ATTRIBUTE]: cells.map(cellTotals) };
}

/**
 * What a matrix's writer recorded of its first cells; null where it recorded
 * nothing, or not what the specification says.
 *
 * @param {Object} matrix - A dense array, or a sparse matrix's group
 * @returns {CellTotals[]|null}
 */
export function recordedCellTotals(matrix) {
  const said = attributeValue(matrix, CELL_TOTALS_ATTRIBUTE);
  if (!Array.isArray(said) || said.length === 0) return null;
  // A total written without a decimal point is read as a whole number, exact past what a double counts.
  const known = said.every(cell => Array.isArray(cell) && cell.length === 2 + READ_AS.length
    && cell.every(number => (typeof number === 'bigint' || Number.isFinite(number)) && number >= 0));
  return known ? said.map(cell => cell.map(Number)) : null;
}

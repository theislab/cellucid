/**
 * The digest of an obs column over the open cells: what a session keeps of
 * each column its state uses (`fieldValues` of its header,
 * `app/session/session-context.js`), so a session opened on the same cells
 * with other labels says so.
 *
 * It is the cell-order digest's construction (`cell-order-digest.js`): each
 * cell by its original position with two words of its own, summed, so the
 * order the cells are read or opened in does not matter.
 *
 * - **A column of categories**: the label each cell carries. The order of
 *   the categories and one no cell carries do not matter, nor do names given
 *   in the session: the labels are the file's.
 * - **A column of numbers**: each cell's value rounded to float32, every NaN
 *   the same, as the digest of an embedding of one column.
 *
 * The packages compute the same digest of a column of an object
 * (`cellucid.anndata_session`, cellucid-r's `session-apply.R`).
 *
 * @module data/field-digest
 */

import { addCellLabelSums, addCellOrderSums, cellOrderDigestOf, nameHash } from './cell-order-digest.js';

/**
 * The cells of one part. The page copies a part for the reader worker at
 * once and waits for its sums before it copies the next, so it is never
 * held longer than one copy takes, nor holds more than one.
 */
const PART_CELLS = 1 << 20;

/**
 * Some open cells of a column: a value a cell, or a code a cell with the
 * hash of each code's label (`nameHash`).
 *
 * @typedef {{values: Float32Array|Float64Array}
 *   |{codes: Uint8Array|Uint16Array|Uint32Array, hashes: Uint32Array}} FieldPart
 */

/**
 * What one part adds to the sums its column's digest is made of.
 *
 * @param {FieldPart} part
 * @param {ArrayLike<number>|null} originals - The original position of each open cell (`openOriginalsOf`); null: cell `i` is `i`
 * @param {number} first - The open cell the part begins at
 * @returns {{low: number, high: number}}
 */
export function fieldSums(part, originals, first) {
  const sums = { low: 0, high: 0 };
  return 'codes' in part
    ? addCellLabelSums(sums, part.codes, part.hashes, originals, first)
    : addCellOrderSums(sums, part.values, 1, originals, first);
}

/**
 * The digest of one column over the open cells, its parts summed by
 * `sumsOf`: in the app the reader worker, which knows the cells it opened
 * (`AnnDataReaderClient.sumObsField`), so the page's thread folds nothing.
 *
 * @param {{codes: Uint8Array|Uint16Array|Uint32Array, labels: ReadonlyArray<unknown>}
 *   |{values: Float32Array|Float64Array}} column - One code or value an open cell; `labels`: the file's category of each code
 * @param {(part: FieldPart, first: number) => {low: number, high: number}|Promise<{low: number, high: number}>} sumsOf -
 *   What a part, views of the column from the open cell `first` on, adds (`fieldSums`)
 * @returns {Promise<string>} 16 lowercase hexadecimal characters
 */
export async function fieldDigest(column, sumsOf) {
  const hashes = 'codes' in column ? Uint32Array.from(column.labels, label => nameHash(String(label))) : null;
  const cells = hashes === null ? column.values : column.codes;
  let low = 0;
  let high = 0;
  for (let first = 0; first < cells.length; first += PART_CELLS) {
    const part = cells.subarray(first, first + PART_CELLS);
    const added = await sumsOf(hashes === null ? { values: part } : { codes: part, hashes }, first);
    low = (low + added.low) >>> 0;
    high = (high + added.high) >>> 0;
  }
  return cellOrderDigestOf({ low, high }, cells.length);
}

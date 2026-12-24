/**
 * @fileoverview The order of a run: what the page holds of the cells, laid
 * out for a computation.
 *
 * An array with an entry a cell is in one of three orders:
 *
 * - **stored order**, the rows of the file, which only the reader sees;
 * - **open order**, what every per-cell array of the page is in (a field's
 *   `codes` and `values`, a mask of the view, the positions drawn): the
 *   order the cells were opened in. A file stored in priority order opens in
 *   its own, and a file in its original order in an order of blocks where
 *   its genes are read for a sample of the cells;
 * - **a run's order**, its cells by ascending original position
 *   (`originals`; null: every cell of the dataset): what the reader fills
 *   every array of a run in, and what every program and kernel is handed.
 *
 * What the page holds becomes a run's here and nowhere else: a field's
 * `codes` or `values` read on their own are, in any other open order, those
 * of other cells than the rows they stand at, and nothing downstream can
 * tell. `obs-read.js` is who asks: it reads from the file what the page does
 * not hold.
 *
 * **The code fingerprint of every method that reads a field of the cells
 * covers this module** (`scripts/kept-code-fingerprints.mjs`), with
 * `data/cell-identity.js`: a change to its code makes this browser compute
 * those methods' results again. Keep here only what decides which cell a
 * value is of.
 *
 * @module app/compute/run-order
 */

import { missingCategoryCode } from '../../data/categorical-storage-contract.js';
import { allocateTypedArray } from '../../utils/large-arrays.js';
import { originalColumn } from '../state/domains/cell-positions.js';

/**
 * The codes (`Int32Array`, −1: none) or values (`Float64Array`, NaN: none) of
 * labels at a run's cells, a value a scope row.
 *
 * @param {{categories: ReadonlyArray<string>|null, column: {cells: Uint32Array|null, values: any}}} labels - By ascending original
 *   position (`cells` null: every cell of the file); `categories` null: values
 * @param {{n: number, originals: Uint32Array|null}} scope - The run's cells (null: every cell of the file)
 * @returns {Int32Array|Float64Array}
 */
export function labelsAt({ categories, column: { cells, values } }, { n, originals }) {
  const coded = categories !== null;
  const what = 'The labels of a run\'s cells';
  const out = coded ? allocateTypedArray(Int32Array, n, what) : allocateTypedArray(Float64Array, n, what);
  // What marks a cell of no category in the codes; in an Int32Array −1 does, as in what is made, and no value is NaN's equal.
  const missing = !coded || values instanceof Int32Array ? Number.NaN : missingCategoryCode(values);
  const none = coded ? -1 : Number.NaN;
  // The labels are of the run's cells: a value a row, in one pass of nothing else.
  if (cells === originals) {
    for (let row = 0; row < n; row++) {
      const value = values[row];
      out[row] = value === missing ? none : value;
    }
    return out;
  }
  // Both lists ascend: one walk places every cell of the scope among the cells the labels name.
  for (let row = 0, at = 0; row < n; row++) {
    const cell = originals === null ? row : originals[row];
    if (cells !== null) {
      while (at < cells.length && cells[at] < cell) at++;
      if (at === cells.length || cells[at] !== cell) {
        out[row] = none;
        continue;
      }
    }
    const value = values[cells === null ? cell : at];
    out[row] = value === missing ? none : value;
  }
  return out;
}

/**
 * The codes or values of a field as the page holds them, in open order, at a
 * run's cells (`labelsAt`).
 *
 * @param {import('../../data/cell-identity.js').CellIdentity} identity
 * @param {{categories: ReadonlyArray<string>|null, values: any}} field - `values`: its codes, where it has `categories`
 * @param {Uint32Array|null} originals
 * @returns {Int32Array|Float64Array}
 */
export function openColumnAt(identity, { categories, values }, originals) {
  return labelsAt({ categories, column: originalColumn(identity, values) }, { n: originals === null ? identity.nOriginal : originals.length, originals });
}

/**
 * Whether every cell of a run is open.
 *
 * @param {import('../../data/cell-identity.js').CellIdentity} identity
 * @param {Uint32Array|null} originals
 */
export function areOpen({ kept, n }, originals) {
  if (kept === null || originals === kept) return true;
  if (originals === null || originals.length > n) return false;
  // Both ascend.
  for (let i = 0, at = 0; i < originals.length; i++) {
    while (at < n && kept[at] < originals[i]) at++;
    if (at === n || kept[at] !== originals[i]) return false;
  }
  return true;
}

/**
 * The open position of each cell of a run whose cells are all open
 * (`areOpen`), or null where they are the open cells in their order, so a
 * value of each open cell stands at its row already.
 *
 * @param {import('../../data/cell-identity.js').CellIdentity} identity
 * @param {Uint32Array|null} originals
 * @returns {Int32Array|Uint32Array|null}
 */
export function openPlacesOf(identity, originals) {
  if (originals !== null && originals !== identity.kept && originals.length !== identity.n) return identity.openPositionsOf(originals);
  return identity.ascendingOrder?.toOpen ?? null;
}

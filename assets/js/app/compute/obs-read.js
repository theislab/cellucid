/**
 * @fileoverview What the page reads of the cells for a run: a field's codes
 * or values, an embedding's rows, one entry a cell of the run, in the run's
 * order (`run-order.js` says which orders there are and how one becomes the
 * other).
 *
 * `columnAtCells` and `rowsAtCells` are how a plan reads the cells, whatever
 * it reads them for (what a kernel is handed, a category's cells, a count):
 * from the page's arrays where every cell of the run is open, else (a result
 * made again on more cells than are open) from the file at the run's cells,
 * as the run's fills read it. `barcodesAtCells` reads the names of the
 * dataset's cells, open or not, in the file.
 *
 * @module app/compute/obs-read
 */

import { cellSetDigest } from '../../data/cell-identity.js';
import { readHandoff } from '../../numerics/engine/handoff.js';
import { datasetKeyOf, isDatasetField, storedCategoriesOf } from '../utils/field-identity.js';
import { areOpen, openColumnAt, openPlacesOf } from './run-order.js';

/** What `fill` writes into an array of `shape` (`numerics/engine/handoff.js`), and what it answers. */
export async function filled(shape, fill, signal) {
  const channel = new MessageChannel();
  try {
    return await Promise.all([readHandoff({ ...shape, port: channel.port2 }, signal), fill({ ...shape, port: channel.port1 })]);
  } finally {
    channel.port2.close();
  }
}

/**
 * One column of the cells at a scope's cells, read as the reader hands it to
 * a computation (`data/anndata/reader/compute-reads.js` `fillObsValues`), or
 * in a precision the page's fields do not keep.
 *
 * @param {{fillObsValues: Function}} adapter
 * @param {string} key - As the dataset presents the column
 * @param {{scope: string|null, n: number, as: 'codes'|'values', type?: 'f32'|'f64', signal?: AbortSignal|null}} options -
 *   `scope`: the digest of the cells (null: every cell of the file), `n` of them; `type`: of its values (codes are `i32`)
 * @returns {Promise<{values: any, categories: string[]|null}>} A value a cell of the scope, in a run's order: its codes
 *   (−1: none) with the categories they are of, or its values (NaN: none)
 */
export async function obsColumnAt(adapter, key, { scope, n, as, type = 'f32', signal = null }) {
  const [values, said] = await filled({ type: as === 'codes' ? 'i32' : type, length: n, row: 1 }, target => adapter.fillObsValues(key, { scope, as, target, signal }), signal);
  return { values, categories: as === 'codes' ? said.categories ?? [] : null };
}

/** How many cells a run has, and what the reader knows them by. */
const cellsIn = (identity, originals) => (originals === null ? identity.nOriginal : originals.length);
const scopeOf = (identity, originals) => (originals === null ? null : cellSetDigest(identity.nOriginal, originals));

/**
 * A field of the cells at a run's cells, in the run's order: its codes, by
 * its stored categories (−1: none), or its values (NaN: none). A field of
 * the person's own is of the cells it was made on: another has none.
 *
 * @param {{state: {cellIdentity: import('../../data/cell-identity.js').CellIdentity}, adapter: any}} page
 * @param {any} field - A loaded field of the page
 * @param {Uint32Array|null} originals - The run's cells
 * @param {AbortSignal|null} signal
 * @returns {Promise<Int32Array|Float64Array>} Of its own: the caller may write in it
 */
export async function columnAtCells({ state, adapter }, field, originals, signal) {
  const identity = state.cellIdentity;
  const coded = field.kind === 'category';
  if (isDatasetField(field) && !areOpen(identity, originals)) {
    const at = { scope: scopeOf(identity, originals), n: cellsIn(identity, originals), type: /** @type {'f64'} */ ('f64'), signal };
    return (await obsColumnAt(adapter, datasetKeyOf(field), { ...at, as: coded ? 'codes' : 'values' })).values;
  }
  return openColumnAt(identity, coded ? { categories: storedCategoriesOf(field), values: field.codes } : { categories: null, values: field.values }, originals);
}

/**
 * The rows of an array of `obsm` at a run's cells, in the run's order, as
 * float32, the values a run is handed.
 *
 * @param {{state: {cellIdentity: import('../../data/cell-identity.js').CellIdentity}, adapter: any}} page
 * @param {{key: string, width: number}} array - As the dataset presents it, with its columns
 * @param {Uint32Array|null} originals - The run's cells
 * @param {AbortSignal|null} signal
 * @returns {Promise<Float32Array>}
 */
export async function rowsAtCells({ state, adapter }, { key, width }, originals, signal) {
  const identity = state.cellIdentity;
  if (!areOpen(identity, originals)) {
    const shape = { type: 'f32', length: cellsIn(identity, originals) * width, row: width };
    return (await filled(shape, target => adapter.fillObsmRows(key, { scope: scopeOf(identity, originals), target, signal }), signal))[0];
  }
  const rows = await adapter.getObsmColumns(key, Array.from({ length: width }, (_, column) => column), { signal, cells: openPlacesOf(identity, originals) });
  return rows instanceof Float32Array ? rows : new Float32Array(rows);
}

/**
 * The code of the barcode in each cell's name (`data/barcodes.js`), at a
 * run's cells, in the run's order.
 *
 * @param {{cellBarcodes: Function}} adapter
 * @param {Uint32Array|null} originals - The run's cells
 * @param {AbortSignal|null} signal
 * @returns {Promise<Uint32Array>}
 */
export async function barcodesAtCells(adapter, originals, signal) {
  const all = await adapter.cellBarcodes({ signal });
  return originals === null ? all : originals.map(cell => all[cell]);
}

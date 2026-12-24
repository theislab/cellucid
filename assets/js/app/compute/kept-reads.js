/**
 * @fileoverview What a result made again reads of a result that is mounted
 * no more: a labeling a finer one replaced under its own name, the clusters
 * a purity was measured of before they were computed again, the layout a
 * density was estimated on.
 *
 * The page presents no element of such a result, so the reader finds none by
 * name. Its values are read from this browser's store by the result's id,
 * and the page hands them to the run, as it hands over the labels of a field
 * of the person's own (`own-fields.js`): laid on the run's cells, a cell
 * outside the result with no category (−1) or no value (NaN), as the reader
 * lays an element of a result. What is not in the store is computed first,
 * in a run of its own (`run.js` `make`).
 *
 * Read so are a column of the cells and an embedding (`readsKept`): a plan
 * needs a labeling's categories and what a kernel is sized by before its run.
 * A latent space, a graph and a gene selection are linked in the chain of the
 * run that makes them again (`resolve.js` `planRecipe`), row for row; a latent
 * space of other cells than the run's no chain can link, and it is read so
 * too.
 *
 * @module app/compute/kept-reads
 */

import { allocateTypedArray } from '../../utils/large-arrays.js';
import { labelsAt } from './run-order.js';

/** The kinds of input read from what their result keeps, once it is mounted no more, whatever cells it is of. */
const READ_KEPT = Object.freeze(['embedding', 'labeling', 'cell', 'categories', 'pseudotime', 'value']);

/**
 * Whether an input of `kind` of a result made again on the cells of `scope` is read from what the result it read keeps,
 * once that is mounted no more, and is not made again in the same run.
 *
 * @param {string} kind - The input's (`INPUT_KINDS`)
 * @param {{cells: string|null}} scope - The recipe's
 * @param {{scope: {cells: string|null}}} made - The recipe of the result it read
 * @returns {boolean}
 */
export const readsKept = (kind, scope, made) => READ_KEPT.includes(kind) || (kind === 'latent' && made.scope.cells !== scope.cells);

/**
 * A column of the cells a result keeps, as labels a run reads (`own-fields.js`
 * `readOwn`): a categorical one's codes, by its categories, or its numbers (a
 * flag's 0 and 1; a masked one is none).
 *
 * @param {string} key - The column as the page named it
 * @param {import('../../data/kept/computed-format.js').ElementSpec['column']} column
 * @param {Uint32Array|null} cells - The cells its result is of (null: every cell of the file)
 * @returns {import('./own-fields.js').OwnLabels}
 */
export function labelsKeptAs(key, column, cells) {
  if (column.kind === 'categorical') return { field: null, key, categories: column.categories.map(String), column: { cells, values: Int32Array.from(column.codes) } };
  const values = allocateTypedArray(Float64Array, column.values.length, `The values of obs['${key}']`);
  for (let cell = 0; cell < values.length; cell++) values[cell] = column.mask?.[cell] ? Number.NaN : Number(column.values[cell]);
  return { field: null, key, categories: null, column: { cells, values } };
}

/**
 * One column of an array of rows, as labels a run reads.
 *
 * @param {string} key - The array as the page named it
 * @param {{values: ArrayLike<number>, width: number}} rows
 * @param {number} at - The column
 * @param {Uint32Array|null} cells
 * @returns {import('./own-fields.js').OwnLabels}
 */
export function columnKeptAs(key, { values, width }, at, cells) {
  const column = allocateTypedArray(Float64Array, values.length / width, `A column of obsm['${key}']`);
  for (let row = 0; row < column.length; row++) column[row] = values[row * width + at];
  return { field: null, key, categories: null, column: { cells, values: column } };
}

/**
 * Rows a run reads, laid on its cells as float32, the values the reader hands
 * a run: what a plan's input holds as `rowsOwn`.
 *
 * @param {string} key - The array as the page named it
 * @param {{values: ArrayLike<number>, width: number}} held - A row a cell of `cells`
 * @param {Uint32Array|null} cells - The cells its result is of (null: every cell of the file)
 * @param {import('./own-fields.js').OwnScope} scope
 * @param {[number, number]|null} [columns] - Those read (null: every one)
 * @returns {import('./own-fields.js').OwnRows}
 */
export function rowsKeptAs(key, { values, width: held }, cells, scope, columns = null) {
  const [first, end] = columns ?? [0, held];
  const width = end - first;
  const own = { labels: { key }, scope, width, digest: /** @type {const} */ ('') };
  // Its result is of the run's cells: a row a cell, as they are.
  if (cells === scope.originals && width === held && values instanceof Float32Array) return { ...own, rows: values };
  const row = allocateTypedArray(Int32Array, values.length / held, `The rows of obsm['${key}']`);
  for (let at = 0; at < row.length; at++) row[at] = at;
  const from = labelsAt({ categories: [], column: { cells, values: row } }, scope);
  const rows = allocateTypedArray(Float32Array, scope.n * width, `The rows of obsm['${key}']`);
  for (let to = 0; to < from.length; to++) {
    for (let column = 0; column < width; column++) rows[to * width + column] = from[to] < 0 ? Number.NaN : values[from[to] * held + first + column];
  }
  return { ...own, rows };
}

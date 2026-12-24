/**
 * @fileoverview What a diagnostic reads of the page beside its result's own
 * elements, a value a cell of the run in the run's order: one gene of a
 * matrix the run read, the cells its graph joins, and what the view in focus
 * colors the cells by.
 *
 * A gene and a coloring are read as the page reads them, of the open cells,
 * so a result computed on cells not all open is drawn without them
 * (`areOpen`).
 *
 * @module app/compute/diagnostic-reads
 */

import { fieldCategoryCss } from '../utils/category-state.js';
import { categoryKeyOfField } from '../analysis/shared/field-category-key.js';
import { filled } from './obs-read.js';
import { areOpen, openColumnAt, openPlacesOf } from './run-order.js';

/**
 * One gene of a matrix at a run's cells, read as the page reads genes: of
 * the open cells, and of a sample of them where the page reads its genes for
 * one.
 *
 * @param {{state: {cellIdentity: import('../../data/cell-identity.js').CellIdentity}, adapter: any}} page
 * @param {{element: string, gene: number}} of - The matrix's path in the store, and the gene's position on its axis
 * @param {Uint32Array|null} originals - The run's cells
 * @param {AbortSignal|null} signal
 * @returns {Promise<{values: Float32Array, unread: null}|{values: null, unread: 'cells'|'genes'}>} `values`: of its own;
 *   `unread`: why a cell of the run has none, not open or not among those genes are read for
 */
export async function geneAtCells({ state, adapter }, { element, gene }, originals, signal) {
  const identity = state.cellIdentity;
  if (!areOpen(identity, originals)) return { values: null, unread: 'cells' };
  const places = openPlacesOf(identity, originals);
  const sample = await adapter.matrixGeneSample(element);
  if (sample !== null && (places === null || places.some(place => place >= sample.cells))) return { values: null, unread: 'genes' };
  const column = await adapter.matrixGene(element, gene, { signal });
  return { values: places === null ? column : Float32Array.from(places, place => column[place]), unread: null };
}

/**
 * The cells a graph joins each cell of a scope to, as a run reads them
 * (`data/anndata/reader/compute-reads.js` `fillGraph`): its rows, without
 * the weights.
 *
 * @param {any} adapter
 * @param {string} key - Of `obsp`, as the dataset presents it
 * @param {string|null} scope - The digest of the cells (null: every cell of the file)
 * @param {AbortSignal|null} signal
 * @returns {Promise<{indptr: Int32Array, indices: Int32Array}>}
 */
export async function joinedAtCells(adapter, key, scope, signal) {
  const readAhead = await adapter.graphReadAhead({ signal });
  const { n, nnzBound } = await adapter.graphShape(key, { scope, signal, readAhead });
  const [indptr, [indices]] = await filled({ type: 'i32', length: n + 1, row: 1 }, starts => filled(
    { type: 'i32', length: nnzBound, row: 1 },
    joined => adapter.fillGraph(key, { scope, targets: { indptr: starts, indices: joined }, signal, readAhead }),
    signal,
  ), signal);
  return { indptr, indices };
}

/** What the view in focus is colored by and has been read, or null. */
const fieldShown = state => {
  const field = state.getActiveField();
  return field === null || field.loaded !== true ? null : field;
};

/**
 * What the view in focus colors the cells by, as parts that are each the
 * same while its colors are: a drawing made in them is made again when one
 * is not (`sameColors`).
 *
 * @param {{getActiveField: () => any}} state
 * @returns {ReadonlyArray<unknown>}
 */
export function viewColorParts(state) {
  const field = fieldShown(state);
  if (field === null) return [];
  return field.kind === 'category' ? [field.key, field.codes, field.categories.map((_, index) => fieldCategoryCss(field, index)).join(' ')] : [field.key, field.values];
}

/** Whether two answers of `viewColorParts` are of the same colors. */
export const sameColors = (a, b) => a.length === b.length && a.every((part, at) => Object.is(part, b[at]));

/**
 * What the view in focus colors a run's cells by, as a scatter plot takes it:
 * a category's label a cell with its key, or a number a cell. Null for a
 * view colored by nothing, and where not every cell of the run is open.
 *
 * @param {{cellIdentity: import('../../data/cell-identity.js').CellIdentity, getActiveField: () => any}} state
 * @param {Uint32Array|null} originals - The run's cells
 * @returns {{name: string, labels: Array<string|null>, key: import('../analysis/data/data-layer.js').CategoryKey}|{name: string, values: Float64Array}|null}
 */
export function viewColorsAt(state, originals) {
  const field = fieldShown(state);
  const identity = state.cellIdentity;
  if (field === null || !areOpen(identity, originals)) return null;
  if (field.kind !== 'category') {
    return { name: field.key, values: /** @type {Float64Array} */ (openColumnAt(identity, { categories: null, values: field.values }, originals)) };
  }
  const codes = openColumnAt(identity, { categories: field.categories, values: field.codes }, originals);
  const texts = field.categories.map(String);
  const labels = Array.from(codes, code => (code < 0 ? null : texts[code]));
  return { name: field.key, labels, key: categoryKeyOfField(field, field.key, labels) };
}

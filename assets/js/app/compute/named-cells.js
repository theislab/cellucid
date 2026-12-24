/**
 * @fileoverview The open cells a choice of cells of a computation names a
 * part of the dataset by: a highlight page's, by its name, or those of some
 * categories of a field (`analysis/shared/cell-scope.js`
 * `cellScopeParts`), every one of them. Which of them a run takes, those the
 * view shows or every one, is `analysis/shared/cells-taken.js`'s.
 *
 * What plans a run reads the field first (`resolve.js`); a form and the list
 * of results ask of the page as it is (`namedCellsNow`), many times over the
 * same page or codes: the last list of each is kept, so the same cells are
 * the same list.
 *
 * @module app/compute/named-cells
 */

import { cellsGivenBy, unionOfCells } from '../analysis/shared/run-cells.js';
import { pageNamedBy } from '../analysis/shared/cell-scope.js';
import { ActionRefused } from '../actions/dispatcher.js';
import { resolveCategory, resolveField } from '../actions/targets/fields.js';
import { resolvePage } from '../actions/targets/pages.js';

/** @typedef {import('../analysis/shared/cells-taken.js').NamedCells} NamedCells */

/** Each page's cells as last listed, with the lists of its groups they are the union of. */
const BY_PAGE = new WeakMap();
/** The cells last listed by a field's codes, with the codes of the categories. */
const BY_CODES = new WeakMap();

const same = (a, b) => a.length === b.length && a.every((each, at) => each === b[at]);

/**
 * The cells of a highlight page: those of its groups that are on, each once.
 *
 * @param {{name: string, highlightedGroups: ReadonlyArray<{enabled?: boolean, cellIndices?: ArrayLike<number>|null}>}} page
 * @param {number} pointCount - The open cells
 * @returns {NamedCells}
 */
export function cellsOfPage(page, pointCount) {
  const lists = page.highlightedGroups.map(cellsGivenBy).filter(list => list !== null);
  let held = BY_PAGE.get(page);
  if (held === undefined || held.pointCount !== pointCount || !same(held.lists, lists)) {
    BY_PAGE.set(page, held = { pointCount, lists, cells: unionOfCells(lists, pointCount).cells });
  }
  return { cells: held.cells, kind: 'page', name: page.name };
}

/**
 * The cells of some categories of a field whose codes are read.
 *
 * @param {any} field - A categorical field
 * @param {ReadonlyArray<string>} labels - The categories, as they are shown
 * @returns {NamedCells}
 */
export function cellsOfLabels(field, labels) {
  const wanted = labels.map(label => resolveCategory(field, label));
  const { codes } = field;
  let held = BY_CODES.get(codes);
  if (held === undefined || !same(held.wanted, wanted)) {
    const among = new Set(wanted);
    const cells = new Uint32Array(codes.length);
    let n = 0;
    for (let i = 0; i < codes.length; i++) if (among.has(codes[i])) cells[n++] = i;
    BY_CODES.set(codes, held = { wanted, cells: cells.slice(0, n) });
  }
  return { cells: held.cells, kind: labels.length === 1 ? 'category' : 'categories', name: labels.length === 1 ? labels[0] : null };
}

/**
 * The cells a choice names, as the page holds them now; undefined where it
 * names no part of the dataset, null where they cannot be said without a read
 * or at all: a field whose codes are not read, a page or a category there is
 * not.
 *
 * @param {any} state - DataState
 * @param {unknown} cells - A `cells` option's value
 * @returns {NamedCells|null|undefined}
 */
export function namedCellsNow(state, cells) {
  const page = pageNamedBy(cells);
  try {
    if (page !== null) return cellsOfPage(resolvePage(state, page), state.pointCount);
    if (typeof cells !== 'object' || cells === null) return undefined;
    const { field: key, categories } = /** @type {{field: string, categories: string[]}} */ (cells);
    const { field } = resolveField(state, { source: 'obs', key }, { kind: 'category' });
    return field.codes ? cellsOfLabels(field, categories) : null;
  } catch (error) {
    // Named by nothing there is, or by two of one name: the run is refused in these words.
    if (error instanceof ActionRefused) return null;
    throw error;
  }
}

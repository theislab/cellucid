/**
 * @fileoverview Cells in state domain values: named by original position
 * (`data/cell-identity.js`), whatever cells are open and in whatever order.
 *
 * - A **cell list** (a highlight group, the cells hidden by hand) is an
 *   ascending `Uint32Array` of original positions.
 * - A **per-cell column** (a user-defined field's codes or values) is
 *   `{cells, values}`: `cells` the ascending original positions of the cells
 *   it holds a value for (null: every cell of the dataset, `values[p]` that
 *   of original position `p`), `values` their values in that order.
 *
 * Restored on other open cells (a subsample, another share), a cell that is
 * not open is left out of a list and a column, and an open cell a column has
 * no value for gets the column's missing marker.
 *
 * What is laid over the open cells keeps what it says of closed ones: they
 * are not among its open positions or values, so nothing shows, counts or
 * computes on them, but its original list or column is the whole one
 * (`ORIGINAL_LISTS`, `ORIGINAL_COLUMNS`), which a capture records and the
 * next open cells are found by. So a highlight keeps its cells, and a label
 * set by hand its labels, while some of them, or all, are closed.
 *
 * The app replaces these arrays, it never writes one in place (highlight
 * groups, user-defined codes and values: `state/managers/open-cells.js`,
 * `registries/user-defined-fields.js`), so a conversion is cached by the
 * array and the cell identity it was made for: capturing an unchanged
 * highlight or field again costs nothing, and gives the same value object,
 * whose content hash the value pool has cached by identity.
 *
 * @module app/state/domains/cell-positions
 */

import { formatCountOf } from '../../../utils/format-units.js';
import { sameCells } from '../../../data/anndata/positions.js';
import { groupDigests } from '../../../data/cell-identity.js';

/** positions array → {identity, cells}. */
const ORIGINAL_LISTS = new WeakMap();
/** original cells array → {identity, positions}: the open list a restore made, reused. */
const OPEN_LISTS = new WeakMap();
/** per-cell values array → {identity, column}. */
const ORIGINAL_COLUMNS = new WeakMap();
/** column values array → {identity, values}: the open values a restore made, reused. */
const OPEN_COLUMNS = new WeakMap();
/** codes array of a column → {nObs, count, digests}. */
const GROUP_DIGESTS = new WeakMap();

function isAscending(array) {
  for (let i = 1; i < array.length; i++) if (!(array[i - 1] < array[i])) return false;
  return true;
}

/**
 * The cells of an open-position list, by original position, ascending.
 *
 * @param {import('../../../data/cell-identity.js').CellIdentity} identity
 * @param {Uint32Array} positions - Open positions (any order, each once)
 * @returns {Uint32Array}
 */
export function originalCellList(identity, positions) {
  const cached = ORIGINAL_LISTS.get(positions);
  if (cached !== undefined && cached.identity === identity) return cached.cells;
  let cells;
  if (identity.kept === null && identity.openOrder === null && positions instanceof Uint32Array && isAscending(positions)) {
    // Every cell open in its own order: the list names original positions.
    cells = positions;
  } else {
    cells = identity.toOriginal(positions);
    if (!isAscending(cells)) cells.sort();
  }
  ORIGINAL_LISTS.set(positions, { identity, cells });
  OPEN_LISTS.set(cells, { identity, positions });
  return cells;
}

/**
 * The open positions (ascending) of a list of original positions; cells
 * that are not open are left out.
 *
 * @param {import('../../../data/cell-identity.js').CellIdentity} identity
 * @param {Uint32Array} cells - Original positions, ascending
 * @returns {Uint32Array}
 */
export function openCellList(identity, cells) {
  const cached = OPEN_LISTS.get(cells);
  if (cached !== undefined && cached.identity === identity) return cached.positions;
  const { positions } = identity.fromOriginal(cells);
  OPEN_LISTS.set(cells, { identity, positions });
  ORIGINAL_LISTS.set(positions, { identity, cells });
  return positions;
}

/**
 * Whether a list of open positions names closed cells too (module doc).
 *
 * @param {import('../../../data/cell-identity.js').CellIdentity} identity - The open cells it is laid over
 * @param {Uint32Array} positions
 */
export function holdsClosedCells(identity, positions) {
  return namedCellCount(identity, positions) > positions.length;
}

/**
 * How many cells a list of open positions names, the closed ones among them.
 *
 * @param {import('../../../data/cell-identity.js').CellIdentity} identity - The open cells it is laid over
 * @param {Uint32Array} positions
 * @returns {number}
 */
export function namedCellCount(identity, positions) {
  const cached = ORIGINAL_LISTS.get(positions);
  return cached !== undefined && cached.identity === identity ? cached.cells.length : positions.length;
}

/**
 * A per-cell array of the open cells (open order) as a column by original
 * position.
 *
 * @template {ArrayLike<number>} T
 * @param {import('../../../data/cell-identity.js').CellIdentity} identity
 * @param {T} values - One value per open cell
 * @returns {{cells: Uint32Array|null, values: T}}
 */
export function originalColumn(identity, values) {
  const cached = ORIGINAL_COLUMNS.get(values);
  if (cached !== undefined && cached.identity === identity) return cached.column;
  const { cells, values: ordered } = identity.originalValues(null, values);
  const column = { cells, values: ordered };
  ORIGINAL_COLUMNS.set(values, { identity, column });
  OPEN_COLUMNS.set(ordered, { identity, values });
  return column;
}

/**
 * Which cells each category of a column of codes holds, by digest: one a
 * category, by its code, then one of the cells of none
 * (`data/cell-identity.js` `groupDigests`).
 *
 * @param {number} nObs - How many cells the dataset has
 * @param {{cells: Uint32Array|null, values: ArrayLike<number>}} codes
 * @param {number} count - How many categories there are
 * @returns {ReadonlyArray<string>}
 */
export function groupsHeld(nObs, codes, count) {
  const cached = GROUP_DIGESTS.get(codes.values);
  if (cached !== undefined && cached.nObs === nObs && cached.count === count) return cached.digests;
  const digests = Object.freeze(groupDigests(nObs, codes, count));
  GROUP_DIGESTS.set(codes.values, { nObs, count, digests });
  return digests;
}

/**
 * What is read of a labeling of which some categories alone are: the digests
 * of those that have these names, in an order that is theirs alone, and that
 * of the cells of none. Whatever the others hold between them, and however any
 * is called or numbered, is not in it. Null where a name is no category of it.
 *
 * @param {ReadonlyArray<string>} groups - `groupsHeld`
 * @param {ReadonlyArray<string>} categories - By code
 * @param {ReadonlyArray<string>} among - The names read
 * @returns {{groups: string[], none: string}|null}
 */
export function groupsNamed(groups, categories, among) {
  const codes = among.map(name => categories.indexOf(name));
  return codes.includes(-1) ? null : { groups: codes.map(code => groups[code]).sort(), none: groups[categories.length] };
}

/**
 * Whether a per-cell array has values of closed cells too (module doc).
 *
 * @param {import('../../../data/cell-identity.js').CellIdentity} identity - The open cells it is laid over
 * @param {ArrayLike<number>} values
 */
export function holdsClosedValues(identity, values) {
  const cached = ORIGINAL_COLUMNS.get(values);
  if (cached === undefined || cached.identity !== identity || identity.kept === null) return false;
  const { cells } = cached.column;
  return cells !== identity.kept && (cells === null || !sameCells(cells, identity.kept));
}

/**
 * A column by original position laid out over the open cells (open order);
 * an open cell the column has no value for gets `missing`.
 *
 * @template {ArrayLike<number>} T
 * @param {import('../../../data/cell-identity.js').CellIdentity} identity
 * @param {{cells: Uint32Array|null, values: T}} column
 * @param {{new (length: number): T}} ArrayType
 * @param {number} missing
 * @returns {T}
 */
export function openColumn(identity, column, ArrayType, missing) {
  const cached = OPEN_COLUMNS.get(column.values);
  if (cached !== undefined && cached.identity === identity && cached.values instanceof ArrayType) return cached.values;
  let values;
  if (column.cells === null && column.values.length !== identity.nOriginal) {
    throw Object.assign(new RangeError(`A column of ${formatCountOf(column.values.length, 'value')} does not fit the ${formatCountOf(identity.nOriginal, 'cell')} of this dataset.`), { code: 'cells-column-length' });
  }
  const sameOpenCells = identity.openOrder === null && (column.cells === null
    ? identity.kept === null
    : identity.kept !== null && column.cells.length === identity.kept.length && sameCells(column.cells, identity.kept));
  if (sameOpenCells) {
    // The same cells open, in their own order: the column is the open values.
    values = column.values instanceof ArrayType ? column.values : ArrayType.from(column.values);
  } else {
    values = identity.openValues(column, ArrayType, missing);
  }
  OPEN_COLUMNS.set(column.values, { identity, values });
  ORIGINAL_COLUMNS.set(values, { identity, column });
  return values;
}

/**
 * Two ascending cell lists as one, each cell once: a cell in both is kept
 * once. A group made on the cells now open (a category clicked while the
 * cells read again were restoring) already holds the newly open cells its
 * category takes in (`takeInNewCells` runs after it); taken twice, a cell
 * would be listed twice and a highlight's cells would be no cell set. `a`
 * itself when `b` adds no cell, so the group is not changed (an analysis of
 * its page running meanwhile goes on: changing the group would end that run
 * without a word).
 */
export function mergedCells(a, b) {
  if (b.length === 0) return a;
  if (a.length === 0 || a[a.length - 1] < b[0]) {
    const out = new Uint32Array(a.length + b.length);
    out.set(a);
    out.set(b, a.length);
    return out;
  }
  const out = new Uint32Array(a.length + b.length);
  let i = 0;
  let j = 0;
  let at = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) j++;
    else out[at++] = a[i] < b[j] ? a[i++] : b[j++];
  }
  while (i < a.length) out[at++] = a[i++];
  while (j < b.length) out[at++] = b[j++];
  if (at === a.length) return a;
  return at === out.length ? out : out.slice(0, at);
}

/**
 * A cell list of the page with `added` (ascending open positions) in it; the
 * closed cells it names stay named (`openCellList`). The list itself when it
 * holds them all.
 *
 * @param {import('../../../data/cell-identity.js').CellIdentity} identity
 * @param {Uint32Array} cells - Ascending
 * @param {Uint32Array} added
 * @returns {Uint32Array}
 */
export function cellListWith(identity, cells, added) {
  const merged = mergedCells(cells, added);
  if (merged === cells || !holdsClosedCells(identity, cells)) return merged;
  return openCellList(identity, mergedCells(originalCellList(identity, cells), originalCellList(identity, added)));
}

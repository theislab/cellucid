/**
 * @fileoverview A choice of the cells a run is of (Cells, Within), as it is
 * written in an analysis's options, in a call and in what a run records: a
 * part of the dataset it may name (a highlight page, some categories of a
 * field) and which of those cells it takes. What each stands for on the page
 * as it is now is `cells-taken.js`; its cells are listed by `run-cells.js`.
 *
 * What a run reads its cells by, so it holds no word a person reads: those
 * are `../options/option-schema.js`'s.
 *
 * @module analysis/shared/cell-scope
 */

import { isObjectRecord } from '../../../utils/exact-record.js';

/**
 * The cell scope a form starts on (Cells, Within): the cells the view in
 * focus shows while it hides any, else every open cell. A run takes the one
 * it stands for as it starts (`cells-taken.js` `cellsTaken`).
 */
export const AUTOMATIC_CELLS = 'auto';

/**
 * The cell scopes named by one word or a page (`cells`), as a pattern of
 * the action parameter (`actions/schema.js` `PATTERN_WORDS` says it in
 * words).
 */
export const CELL_SCOPE_PATTERN = '^(auto|all|visible|((all|visible):)?page:.+)$';

/** Which cells of what it names a choice of cells takes: every one, or those the view shows. */
export const CELLS_AMONG = Object.freeze(['all', 'visible']);
/** How a choice names a page: `page:<page>`. */
const PAGE_CELLS = 'page:';
const NAMED_AMONG = /^(all|visible):(?!(?:auto|all|visible)$)(.+)$/su;

/**
 * A choice of cells in its two parts.
 *
 * - `named`: what it names, a part of the cells: a highlight page (`page:<page>`), the categories of a field
 *   (`{field, categories}`, or of Within its choice of them); null for the choices of the whole dataset.
 * - `among`: which of those cells it takes: `'visible'`, the ones the view shows, `'all'`, every one, or null where the
 *   choice leaves that to what the view hides, as a form and most calls do (Automatic of the whole dataset, a page or
 *   categories by their name alone).
 *
 * A run takes one that leaves nothing open (`cells-taken.js` `cellsTaken`): `visible:page:T cells`,
 * `{field, categories, among: 'visible'}`. That is what its step, its result and its code hold, so none of them is of
 * other cells where another number of them is hidden.
 *
 * @param {unknown} value - A cells option's value, or a Cells or Within's
 * @returns {{named: string|{field: string, categories: string[]}|null, among: 'all'|'visible'|null}}
 */
export function cellScopeParts(value) {
  if (isObjectRecord(value)) {
    const { among = null, ...named } = value;
    return { named, among };
  }
  if (value === AUTOMATIC_CELLS || typeof value !== 'string') return { named: null, among: null };
  if (CELLS_AMONG.includes(value)) return { named: null, among: value };
  const said = NAMED_AMONG.exec(value);
  return said === null ? { named: value, among: null } : { named: said[2], among: said[1] };
}

/**
 * The choice of cells of two parts (`cellScopeParts`).
 * @param {ReturnType<typeof cellScopeParts>} parts
 */
export function cellScopeOf({ named, among }) {
  if (among === null) return named ?? AUTOMATIC_CELLS;
  if (named === null) return among;
  return typeof named === 'string' ? `${among}:${named}` : { ...named, among };
}

/**
 * The highlight page a choice of cells names, whichever of its cells it takes: by its id in an analysis's options, by
 * its name in an action's; null for one that names none.
 *
 * @param {unknown} value
 * @returns {string|null}
 */
export function pageNamedBy(value) {
  const { named } = cellScopeParts(value);
  return typeof named === 'string' && named.startsWith(PAGE_CELLS) ? named.slice(PAGE_CELLS.length) : null;
}

/** Every way a choice names a page: its cells, every one of them and the visible ones, in one order for every page. */
export const scopesOfPage = page => [null, ...CELLS_AMONG].map(among => cellScopeOf({ named: `${PAGE_CELLS}${page}`, among }));

/** A choice of cells that names a page, naming it `page`: by its id for its name, or the other way. */
export const withPageNamed = (value, page) => cellScopeOf({ named: `${PAGE_CELLS}${page}`, among: cellScopeParts(value).among });

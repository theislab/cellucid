/**
 * @fileoverview The groups a mounted result read of a field, as the page has
 * them now: the one rule everything said and drawn by a result's groups
 * follows (the cell types of an interaction, the PAGA graph on the plot, a
 * diagnostic, a plot ordered by a dendrogram, the root it is run again from),
 * and the first place a result made again as it was looks (`resolve.js`).
 *
 * A result notes the field it read, the digest of its codes on the result's
 * cells and the names its categories had (`own-fields.js` `ownNote`). While
 * that field still says the same of those cells it is what groups the result,
 * whatever it and its categories are called now, and category `k` of the run
 * is its category `k`. A field changed since (a category merged or deleted)
 * groups it no more, until the change is taken back.
 *
 * **A column of the dataset** keeps its cells, and the page may only show its
 * categories renamed; but another run may have put other clusters under its
 * key, with the same numbers. So a result notes which clusters it read, by the
 * digest of their values (`MountedResult.clusters`), and a column that shows
 * others groups it no more (`clusters-read.js`), as a field changed since. Its
 * clusters then keep the names they had last (`keptNames`), and none given to
 * the others.
 *
 * What names a result's groups by what they are called now, whichever field
 * grouped them, asks `categoriesNow`, and what colors them too
 * `categoryKeyNow`. What names the numbered columns of a table it wrote (its
 * gene programs) asks `columnsNow`.
 *
 * @module app/compute/own-groups
 */

import { presentedRef } from '../../data/anndata/element-slots.js';
import { obsmColumnName } from '../../data/obsm-column-fields.js';
import { columnOf, fieldNamed, ownFieldOf } from './candidates.js';
import { outputOfElement, pageKey } from './computed-value.js';
import { resultMethodOf } from './methods/index.js';
import { datasetKeyOf, isDatasetField, storedCategoriesOf } from '../utils/field-identity.js';
import { obsColumnAt } from './obs-read.js';
import { ownLabelsOf, readOwn } from './own-fields.js';
import { labelsAt } from './run-order.js';
import { fieldCategoryCss } from '../utils/category-state.js';
import { calledNow, showsGroupsRead } from './clusters-read.js';
import { labelNow, namesShown } from '../analysis/options/followed-names.js';

/**
 * A mounted result as its columns among `keys` (`pageKey`) are about to show
 * other clusters, or to go: with what its clusters are called on the page
 * noted (`ClustersNote.called`), which the page forgets with them. The result
 * itself where none was renamed.
 *
 * @param {any} state
 * @param {import('./computed-value.js').MountedResult} result
 * @param {ReadonlySet<string>} keys
 * @returns {import('./computed-value.js').MountedResult}
 */
export function keptNames(state, result, keys) {
  /** The note of a column with its clusters' names, `named` of the column as the page has it; the note itself where there is nothing to add. */
  const withNames = (key, note, named) => {
    const column = keys.has(pageKey({ slot: 'obs', key })) ? columnOf(state, key) : undefined;
    if (note === undefined || column === undefined || !showsGroupsRead(column, note)) return note;
    const called = named(column).filter(([name, now]) => name !== now);
    return called.length === 0 ? note : { ...note, called: Object.fromEntries(called) };
  };
  const { clusters = {}, cellsBy } = result;
  const kept = Object.fromEntries(Object.entries(clusters).map(([role, note]) => {
    const { key } = result.recipe.inputs.find(input => input.role === role);
    return [role, withNames(key, note, () => {
      const names = namesShown(state);
      return [...(names.categories.get(key)?.shown.keys() ?? [])].map(name => [name, labelNow(names, key, name, note.of)]);
    })];
  }));
  const cells = cellsBy?.clusters === undefined ? undefined
    : withNames(cellsBy.key, cellsBy.clusters, column => {
      const now = calledNow(state, column, cellsBy.clusters);
      return cellsBy.categories.map((name, code) => [name, String(column.categories?.[code] ?? now(name))]);
    });
  const ofRoles = Object.keys(kept).some(role => kept[role] !== clusters[role]) ? { clusters: kept } : {};
  const ofCells = cells === cellsBy?.clusters ? {} : { cellsBy: { .../** @type {any} */ (cellsBy), clusters: cells } };
  return Object.keys({ ...ofRoles, ...ofCells }).length === 0 ? result : { ...result, ...ofRoles, ...ofCells };
}

/**
 * What a recipe read of a field of the person's own (`input`, `from: { own }`)
 * among the fields shown, found by its digest on the recipe's cells: in the
 * field of that name (a column of the dataset in a copy saved with the
 * field), else in another field of their own (it was renamed); null where
 * none says the same of the cells.
 *
 * @param {{state: any, adapter: any}} page - The page's state, and the reader of the dataset it shows
 * @param {{key: string, from: {own: string}}} input
 * @param {import('./own-fields.js').OwnScope} scope
 * @param {'category'|'continuous'} kind - The field's
 * @param {AbortSignal|null} signal
 * @returns {Promise<{read: import('./own-fields.js').OwnRead, field: any}|null>} `field`: the page's field it is
 */
export async function ownAmongFields({ state, adapter }, input, scope, kind, signal) {
  const named = fieldNamed(state, input.key);
  if (named !== undefined && isDatasetField(named) && named.kind === kind && (named.obsm ?? null) === null) {
    const key = datasetKeyOf(named);
    const { values, categories } = await obsColumnAt(adapter, key, { scope: scope.digest, n: scope.n, as: kind === 'category' ? 'codes' : 'values', type: 'f64', signal });
    const read = await readOwn({ field: null, key, categories, column: { cells: scope.originals, values } }, scope);
    if (read.digest === input.from.own) return { read, field: named };
  }
  const own = (state.obsData?.fields ?? []).filter(field => !isDatasetField(field) && field._isDeleted !== true && field.kind === kind && field.loaded === true
    && (kind === 'category' || (field._sourceField ?? null) === null));
  for (const field of own.sort((a, b) => Number(b === named) - Number(a === named))) {
    const read = await readOwn(ownLabelsOf(field, state.cellIdentity), scope);
    if (read.digest === input.from.own) return { read, field };
  }
  return null;
}

/**
 * What groups a result by a field of the person's own now.
 *
 * @typedef {Object} OwnGroups
 * @property {any} field - The page's field: the one the result noted, or another that says the same
 * @property {() => Int32Array} codes - Of the result's cells, in its scope's order; -1 in no category
 * @property {string[]} categories - As they are called now
 * @property {ReadonlyArray<string>} ran - As they were called at the run, by the same codes
 */

/**
 * What groups a mounted result by its input `role`, a field of the person's
 * own, as the page has it now; null where nothing shown says the same of the
 * result's cells, or those cells are no longer known.
 *
 * @param {{state: any, adapter: any}} page
 * @param {import('./computed-value.js').MountedResult} result
 * @param {string} role
 * @param {AbortSignal|null} signal
 * @returns {Promise<OwnGroups|null>}
 */
export async function ownGroupsNow(page, result, role, signal) {
  const { scope: { cells, n }, inputs } = result.recipe;
  const originals = cells === null ? null : await page.adapter.scopeCells(cells);
  if (cells !== null && originals === null) return null;
  const scope = { digest: cells, n, originals };
  const { field: id, values, categories: ran } = /** @type {Record<string, import('./computed-value.js').OwnNote>} */ (result.own)[role];
  const answer = ({ read, field }) => ({ field, codes: () => /** @type {Int32Array} */ (labelsAt(read.labels, scope)), categories: [...read.labels.categories], ran });
  const noted = ownFieldOf(page.state, id);
  if (noted !== undefined) {
    const read = await readOwn(ownLabelsOf(noted, page.state.cellIdentity), scope);
    if (read.values === values) return answer({ read, field: noted });
  }
  const found = await ownAmongFields(page, inputs.find(input => input.role === role), scope, 'category', signal);
  return found === null ? null : answer(found);
}

/**
 * The column of the dataset a mounted result read by its input `role`, or
 * wrote by its output `role`, while it shows the groups of the result (null
 * where it is gone or shows others), and what is known of its clusters: what
 * the result noted of those it read, or the digest of those it wrote.
 *
 * @param {any} state
 * @param {import('./computed-value.js').MountedResult} result
 * @param {string} role
 * @returns {{column: any, note: import('./computed-value.js').ClustersNote|undefined}}
 */
function columnOfRole(state, result, role) {
  const { inputs, keys } = result.recipe;
  const read = inputs.find(input => input.role === role);
  const key = read?.key ?? keys[role];
  const column = columnOf(state, key);
  const wrote = () => (column?._groupsOf === undefined ? undefined : { of: result.elements.find(element => element.slot === 'obs' && element.key === key)?.digest ?? null });
  const note = read === undefined ? wrote() : result.clusters?.[role];
  return { column: column?.kind === 'category' && showsGroupsRead(column, note) ? column : null, note };
}

/**
 * The column alone (`columnOfRole`).
 *
 * @param {any} state
 * @param {import('./computed-value.js').MountedResult} result
 * @param {string} role
 * @returns {any}
 */
export const columnNow = (state, result, role) => columnOfRole(state, result, role).column;

/**
 * What the categories a mounted result read by its input `role`, or wrote by
 * its output `role`, are called now, by the codes of its run: as the field of
 * the person's own that groups it has them, or as the page shows the column
 * of the dataset renamed; and that field. Where nothing shown holds the same
 * groups (`field` null), the names they had last, those of the run (`ran`)
 * for a field of the person's own.
 *
 * @param {{state: any, adapter: any}} page
 * @param {import('./computed-value.js').MountedResult} result
 * @param {string} role
 * @param {ReadonlyArray<string>} ran
 * @param {AbortSignal|null} signal
 * @returns {Promise<{field: any, categories: ReadonlyArray<string>}>}
 */
async function categoriesShown(page, result, role, ran, signal) {
  if (result.own?.[role] !== undefined) return await ownGroupsNow(page, result, role, signal) ?? { field: null, categories: ran };
  const { column, note } = columnOfRole(page.state, result, role);
  const names = ran.map(String);
  const stored = Array.isArray(column?.categories) ? storedCategoriesOf(column) : ran;
  // Categories of the dataset's own that are others now: those of the run.
  if (stored.length !== ran.length || !names.every((name, code) => String(stored[code]) === name)) return { field: null, categories: names };
  return { field: column, categories: names.map(calledNow(page.state, column ?? undefined, note)) };
}

/**
 * What the categories of a mounted result's `role` are called now
 * (`categoriesShown`).
 *
 * @param {{state: any, adapter: any}} page
 * @param {import('./computed-value.js').MountedResult} result
 * @param {string} role
 * @param {ReadonlyArray<string>} ran
 * @param {AbortSignal|null} signal
 * @returns {Promise<ReadonlyArray<string>>}
 */
export const categoriesNow = async (page, result, role, ran, signal) => (await categoriesShown(page, result, role, ran, signal)).categories;

/**
 * The same with the color the view draws each in; where nothing shown holds
 * them, the colors a field of those categories opens with.
 *
 * @param {{state: any, adapter: any}} page
 * @param {import('./computed-value.js').MountedResult} result
 * @param {string} role
 * @param {ReadonlyArray<string>} ran
 * @param {AbortSignal|null} signal
 * @returns {Promise<Array<{name: string, color: string}>>}
 */
export async function categoryKeyNow(page, result, role, ran, signal) {
  const { field, categories } = await categoriesShown(page, result, role, ran, signal);
  return categories.map((name, code) => ({ name, color: fieldCategoryCss(field ?? { categories }, code) }));
}

/**
 * What the numbered columns of a mounted result are called now (its gene
 * programs, which a person names), by the names the run gave them: as the
 * page shows the fields its table of the cells is. Null for a result whose
 * columns have names of their own, or that wrote no such table.
 *
 * @param {any} state
 * @param {import('./computed-value.js').MountedResult} result
 * @returns {Map<string, string>|null}
 */
export function columnsNow(state, result) {
  const method = resultMethodOf(result.method);
  const table = result.elements.find(element => element.structure === 'obsm.table' && outputOfElement(method, result, element)?.groups === 'numbers');
  if (table === undefined) return null;
  const { key } = presentedRef(table);
  const shown = new Map((state.obsData?.fields ?? []).filter(field => field?.obsm?.key === key).map(field => [field.obsm.column, String(obsmColumnName(field))]));
  return new Map(table.about.columns.map(name => [name, shown.get(name) ?? name]));
}

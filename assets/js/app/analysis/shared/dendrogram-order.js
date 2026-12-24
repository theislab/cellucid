/**
 * The order a plot's groups take from a dendrogram of their field (scanpy's
 * `uns['dendrogram_<groupby>']`, a file's own or one Compute made): one rule
 * for the dot plot's group order and the Genes panel's group axis.
 *
 * **Which dendrogram.** The field is a column of the dataset (by its name
 * there: a renamed field by the name the dataset gives it), or a field of
 * the person's own, by its id: the newest dendrogram Compute made by that
 * field is asked first, then, for one derived from a column (a merge or a
 * grouping of its categories, `_sourceField`), the column's. Of a column, the dendrogram the person computed of it last
 * is taken (the newest computed result whose `uns.hierarchy` element is by
 * that column, whatever its key: `dendrogram_cell_type_2` beside a file's
 * own, a name given), else scanpy's key `dendrogram_<column>`, which a
 * file's own record is under. Each is read as the reader presents `uns`
 * (`data/anndata/dendrogram-record.js` `readDendrogram`), a file's and a
 * mounted computed one alike.
 *
 * **When it orders them.** Only while its leaves are the field's categories
 * in order, a category the person renamed counting as itself (the names the
 * dataset gives them): the one rule an element by a labeling's categories
 * holds to (`paga-record.js` `pagaAligned`, which the copy and the PAGA
 * overlay hold their elements to). One by a field of the person's own
 * orders them while the field says the same of the cells it was computed on,
 * whatever its categories are called now (`app/compute/own-groups.js`). One
 * by numbered clusters orders them while they are the plot's, not another
 * run's under the same key and numbers (`app/compute/clusters-read.js`). A
 * field whose categories were merged,
 * added or removed since is ordered as without a dendrogram, and the plot
 * says why. Groups a plot leaves out (a subset of them, a group with no
 * cell among the plot's) keep the dendrogram's order among those it shows,
 * and the tree drawn over them is the dendrogram's own, cut to them
 * (`orderOfDendrogram`): each merge of two shown branches at its height.
 * A plot column that is several categories together (the Genes panel's
 * pooled small groups) is no leaf of it.
 *
 * @module analysis/shared/dendrogram-order
 */

import { PLAIN_QUOTE, categoryLabel } from '../../actions/targets/names.js';
import { ownRef } from '../../../data/anndata/element-slots.js';
import { dendrogramKeyOf, readDendrogram } from '../../../data/anndata/dendrogram-record.js';
import { COMPUTE_AGAIN, pagaAligned } from '../../../data/anndata/paga-record.js';
import { modalityNames } from '../../../data/data-mapping-candidates.js';
import { columnOf } from '../../compute/candidates.js';
import { clustersOf, showsGroupsRead } from '../../compute/clusters-read.js';
import { ownLabelsOf, readOwn } from '../../compute/own-fields.js';
import { dendrogramLeafOrder } from '../../../numerics/hierarchy.js';
import { isCancellation } from '../../../utils/abort.js';
import { joinFailure, sayFailure } from '../../../utils/errors.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';

/** @typedef {import('../../../data/anndata/dendrogram-record.js').UnsReader} UnsReader */

/** The structure of a computed dendrogram's element (`app/compute/structures.js`). */
const HIERARCHY_STRUCTURE = 'uns.hierarchy';

/**
 * What a plot's groups are, for a dendrogram to be matched to them: the
 * field as the plot names it, the columns of the dataset a dendrogram of
 * them is asked of (its own, then the one it was derived from), each by its
 * own key in its modality (a field of the person's own by its id, `user`,
 * and, in a result, by what it said of the file's cells at the run, `values`:
 * `readGroupingOfField`; one a computation made says so, `made`, and which
 * clusters it showed where they are numbered, `of`), and the field's
 * categories by the names the dataset gives them, in the field's order.
 *
 * @typedef {{key: string, modality: string|null, user?: string, values?: string, made?: true, of?: string|null}} GroupingColumn
 * @typedef {{field: string, columns: GroupingColumn[], categories: string[]}} Grouping
 */

/**
 * The order of a plot's groups by a dendrogram: `order`, the places of the
 * plot's groups (as `orderOfDendrogram` was handed them) in the tree's
 * order, and the tree over them (`left`, `right`, `height`: merge `s` joins
 * two of them or earlier merges, node `m + s`, as `numerics/hierarchy.js`
 * `dendrogramNodes` takes it); or, where its leaves are not the field's
 * categories, `problem`, why it does not order them, in words, and as a key
 * (`reason`): its record cannot be read or drawn
 * (`unreadable`, with what is wrong with it as a key, `defect`: one of
 * `data/anndata/dendrogram-record.js` `DendrogramDefect`, or `unread`
 * where its store could not be read), it is of another column (`other-column`), it was
 * computed by other categories than the column has now (`stale`, with how
 * many it `recorded` and how many it has `now`), or a plot column is
 * several categories together (`pooled`).
 *
 * @typedef {{key: string, problem: null, order: Int32Array, left: Int32Array, right: Int32Array, height: Float64Array}
 *   | {key: string, problem: string, reason: 'unreadable', defect: string}
 *   | {key: string, problem: string, reason: 'other-column'|'pooled'}
 *   | {key: string, problem: string, reason: 'stale', recorded: number, now: number}} DendrogramOrder
 */

/**
 * Where a plot's dendrogram is read: the reader of the dataset shown
 * (`readUns`), the computed value it presents
 * (`app/compute/computed-value.js`), and what groups a result by a field of
 * the person's own now (`app/compute/computed-data.js` `ownGroups`).
 *
 * @typedef {{readUns: UnsReader, computed: any, signal?: AbortSignal|null,
 *   ownGroups: (result: any, role: string, options: {signal: AbortSignal|null}) => Promise<import('../../compute/own-groups.js').OwnGroups|null>}} DendrogramSource
 */

/**
 * The grouping of a categorical field as `orderOfDendrogram` matches a
 * dendrogram to it.
 *
 * @param {{key: string, categories: ReadonlyArray<unknown>, _originalKey?: string, _originalCategories?: ReadonlyArray<unknown>,
 *   _isUserDefined?: boolean, _userDefinedId?: string, _sourceField?: {sourceKey?: string, kind?: string}}} field - The field as the page holds it (`DataState.getFields()`)
 * @param {ReadonlyArray<string>|null} modalities - The dataset's modalities (null: one feature space)
 * @param {(key: string) => {made?: true, of?: string|null}} saidOf - Whether a computation made a column, and the clusters it shows
 * @returns {Grouping}
 */
function fieldGrouping(field, modalities, saidOf) {
  const own = typeof field._originalKey === 'string' ? field._originalKey : field.key;
  // (A field cut from a gene is of no column.)
  const source = typeof field._sourceField?.sourceKey === 'string' && field._sourceField.kind !== 'gene-expression' ? field._sourceField.sourceKey : null;
  const columns = [];
  const user = field._isUserDefined === true && typeof field._userDefinedId === 'string' ? field._userDefinedId : null;
  if (user !== null) columns.push({ key: field.key, modality: null, user });
  for (const key of new Set([...(user === null ? [own] : []), ...(source === null ? [] : [source])])) {
    const ref = ownRef({ slot: 'obs', key }, modalities);
    columns.push({ key: ref.key, modality: ref.modality, ...saidOf(key) });
  }
  const categories = Array.isArray(field._originalCategories) ? field._originalCategories : field.categories;
  return { field: field.key, columns, categories: categories.map(categoryLabel) };
}

/**
 * The grouping of a categorical field (`fieldGrouping`), in the dataset's
 * modalities.
 *
 * @param {{getFields: () => ReadonlyArray<Object>, getMappingCandidates?: () => Object|null, isComputedArray?: (slot: 'obs', key: string) => boolean}} state
 * @param {any} field - As the page has it, or as a run holds it (`DataLayer.holdInputs`)
 * @returns {Grouping}
 */
export function groupingOfField(state, field) {
  const candidates = state.getMappingCandidates?.() ?? null;
  const saidOf = key => {
    const of = columnOf(state, key)?._groupsOf;
    return { ...(state.isComputedArray?.('obs', key) === true ? { made: /** @type {const} */ (true) } : {}), ...(of === undefined ? {} : { of }) };
  };
  return fieldGrouping(field, candidates === null ? null : modalityNames(candidates), saidOf);
}

/**
 * The grouping of a categorical field as a result keeps it (`groupingOfField`):
 * a field of the person's own with the digest of the category each cell of the
 * file is in (`app/compute/own-fields.js` `readOwn`), by which a saved AnnData
 * tells a category renamed since from cells grouped otherwise.
 *
 * @param {{getFields: () => ReadonlyArray<Object>, getMappingCandidates?: () => Object|null, isComputedArray?: (slot: 'obs', key: string) => boolean,
 *   cellIdentity: import('../../../data/cell-identity.js').CellIdentity}} state
 * @param {any} field - As `groupingOfField`'s, its codes read
 * @returns {Promise<Grouping>}
 */
export async function readGroupingOfField(state, field) {
  const grouping = groupingOfField(state, field);
  const [column, ...rest] = grouping.columns;
  if (column.user === undefined) return grouping;
  const labels = ownLabelsOf(field, state.cellIdentity);
  const { values } = await readOwn(labels, { digest: null, n: state.cellIdentity.nOriginal, originals: null });
  return { ...grouping, columns: [{ ...column, values }, ...rest] };
}

/**
 * The dendrogram of a result, by the field of the person's own it is by; null
 * where it is by a column of the dataset.
 *
 * @param {any} result
 * @param {{about?: any}} element - Its `uns.hierarchy`
 * @returns {{role: string, field: string|null}|null}
 */
function ownOf(result, element) {
  const role = Object.keys(result.own ?? {}).find(each => result.recipe.inputs.find(input => input.role === each).key === element.about?.groups);
  return role === undefined ? null : { role, field: result.own[role].field };
}

/**
 * The computed dendrograms, newest first.
 *
 * @param {{results: ReadonlyArray<any>}|null} computed
 * @returns {Array<{result: any, element: any, own: {role: string, field: string|null}|null}>}
 */
const computedDendrograms = computed => [...(computed?.results ?? [])].reverse()
  .flatMap(result => result.elements.filter(element => element.structure === HIERARCHY_STRUCTURE).map(element => ({ result, element, own: ownOf(result, element) })));

/**
 * The `uns` keys a dendrogram of a column of the dataset may be under, in the
 * order they are asked: the computed results' by it, those by the clusters it
 * showed first (`same`), newest first, then scanpy's key, whose record is of
 * the file's own column.
 *
 * @param {GroupingColumn} column
 * @param {{results: ReadonlyArray<any>}|null} computed
 * @returns {Map<string, boolean>} Each key with its `same`
 */
function keysOf(column, computed) {
  const made = computedDendrograms(computed)
    .filter(({ element, own }) => own === null && (element.modality ?? null) === column.modality && element.about?.groups === column.key)
    .map(({ result, element }) => ({ key: element.key, same: showsGroupsRead({ _groupsOf: column.of }, clustersOf(result, column.key)) }));
  // scanpy's key, where a store can hold it: a column named with a "/" has none (its key would be a path).
  const usual = dendrogramKeyOf(column.key);
  const keys = new Map();
  for (const { key, same } of [...made.filter(each => each.same), ...made.filter(each => !each.same), ...(usual.includes('/') ? [] : [{ key: usual, same: column.made !== true }])]) {
    if (!keys.has(key)) keys.set(key, same);
  }
  return keys;
}

/** The record under a key as `readDendrogram` presents it, or, where it cannot be read, why. */
async function recordAt(readUns, key, { groupby, modality, signal }) {
  try {
    return await readDendrogram({ readUns }, key, { modality, signal });
  } catch (error) {
    if (isCancellation(error) || signal?.aborted) throw error;
    return { key, groupby, problem: joinFailure(`uns['${key}'] could not be read`, sayFailure(error)), defect: 'unread' };
  }
}

/**
 * The dendrogram of a grouping's columns, read (`readDendrogram`): the
 * first found of each column's keys (`keysOf`), its own column's first;
 * null when there is none. A record that cannot be read is found with why.
 * One by a field of the person's own is found with what groups it now
 * (`own`: null where the field says something else of its cells since), one
 * by a column with whether it is by the groups the plot shows (`same`).
 *
 * @param {Grouping} grouping
 * @param {DendrogramSource} source
 * @returns {Promise<{column: GroupingColumn, record: Object, same?: boolean, own?: import('../../compute/own-groups.js').OwnGroups|null}|null>}
 */
async function findDendrogram(grouping, { readUns, computed, ownGroups, signal = null }) {
  for (const column of grouping.columns) {
    if (column.user !== undefined) {
      const found = computedDendrograms(computed).find(({ own }) => own !== null && own.field === column.user);
      const record = found === undefined ? null : await recordAt(readUns, found.element.key, { groupby: column.key, modality: found.element.modality ?? null, signal });
      if (record !== null) return { column, record, own: await ownGroups(found.result, found.own.role, { signal }) };
      continue;
    }
    for (const [key, same] of keysOf(column, computed)) {
      const record = await recordAt(readUns, key, { groupby: column.key, modality: column.modality, signal });
      if (record !== null) return { column, record, same };
    }
  }
  return null;
}

/**
 * Whether a dendrogram by a field of the person's own (`own`: what groups it
 * now) is of a plot's groups: null when it is, else why not in words. The
 * plot may be of before the field or a category was renamed.
 *
 * @param {import('../../compute/own-groups.js').OwnGroups|null} own
 * @param {Grouping} grouping
 * @returns {string|null}
 */
function ownAligned(own, { field, categories }) {
  const isNamed = names => names.length === categories.length && names.every((name, at) => categoryLabel(name) === categories[at]);
  return own !== null && (isNamed(own.categories) || isNamed(own.ran)) ? null : otherGroups(field);
}

/** What is said of a dendrogram by other groups than its field shows. */
const otherGroups = field => `Computed by the groups ${PLAIN_QUOTE(field)} had; its cells changed groups since. ${COMPUTE_AGAIN}`;

/**
 * The order and tree a found dendrogram gives the groups a plot shows,
 * each a place among the grouping's categories (−1 for a plot column of
 * several categories together); or why it gives none.
 *
 * @param {{column: GroupingColumn, record: Object, same?: boolean, own?: import('../../compute/own-groups.js').OwnGroups|null}} found - `findDendrogram`'s
 * @param {Grouping} grouping
 * @param {ArrayLike<number>} shown - Each shown group's category
 * @returns {DendrogramOrder}
 */
function orderOfDendrogram({ column, record, same = true, own }, grouping, shown) {
  const { key } = record;
  if (record.problem !== undefined) return { key, problem: record.problem, reason: 'unreadable', defect: record.defect };
  if (own === undefined && record.groupby !== column.key) {
    return { key, problem: `uns['${key}'] is the dendrogram of obs['${record.groupby}'], not of obs['${column.key}'].`, reason: 'other-column' };
  }
  const k = record.categories.length;
  const aligned = own !== undefined ? ownAligned(own, grouping)
    : pagaAligned({ key, groups: column.key, n: k, recorded: record.categories, again: COMPUTE_AGAIN }, grouping.categories) ?? (same ? null : otherGroups(grouping.field));
  if (aligned !== null) return { key, problem: aligned, reason: 'stale', recorded: k, now: grouping.categories.length };
  const m = shown.length;
  const placeOf = allocateTypedArray(Int32Array, k, 'A dendrogram\'s shown leaves').fill(-1);
  for (let at = 0; at < m; at++) {
    const category = shown[at];
    if (category < 0) return { key, problem: 'A column of several categories together (the small groups pooled) is no group of it.', reason: 'pooled' };
    placeOf[category] = at;
  }
  // The dendrogram cut to the shown groups: a merge of two shown branches stays, at its height; a branch with one is that one.
  const node = allocateTypedArray(Int32Array, 2 * k - 1, 'A dendrogram\'s shown nodes');
  node.set(placeOf);
  const left = allocateTypedArray(Int32Array, Math.max(0, m - 1), 'A cut dendrogram\'s first children');
  const right = allocateTypedArray(Int32Array, Math.max(0, m - 1), 'A cut dendrogram\'s second children');
  const height = allocateTypedArray(Float64Array, Math.max(0, m - 1), 'A cut dendrogram\'s heights');
  let merges = 0;
  for (let s = 0; s < k - 1; s++) {
    const a = node[record.left[s]];
    const b = node[record.right[s]];
    if (a >= 0 && b >= 0) {
      left[merges] = a;
      right[merges] = b;
      height[merges] = record.height[s];
      node[k + s] = m + merges;
      merges += 1;
    } else {
      node[k + s] = a >= 0 ? a : b;
    }
  }
  const order = m < 2 ? Int32Array.from({ length: m }, (_, at) => at) : dendrogramLeafOrder(left, right, m);
  return { key, problem: null, order, left, right, height };
}

/**
 * The order a plot's groups take from their field's dendrogram, from the
 * grouping alone: found (`findDendrogram`) and matched (`orderOfDendrogram`);
 * null when the field has none.
 *
 * @param {Grouping} grouping
 * @param {ArrayLike<number>} shown - Each shown group's category (`orderOfDendrogram`)
 * @param {DendrogramSource} source
 * @returns {Promise<DendrogramOrder|null>}
 */
export async function dendrogramOrderOf(grouping, shown, source) {
  const found = await findDendrogram(grouping, source);
  return found === null ? null : orderOfDendrogram(found, grouping, shown);
}

/**
 * Whether a value is a grouping (`Grouping`) and each of `shown` a place
 * among its categories (−1 allowed where `pooled`): what a restored result
 * is checked to hold.
 *
 * @param {unknown} grouping
 * @param {unknown} shown
 * @param {{pooled?: boolean}} [options]
 * @returns {boolean}
 */
export function isGrouping(grouping, shown, { pooled = false } = {}) {
  const value = /** @type {any} */ (grouping);
  const optional = text => text === undefined || typeof text === 'string';
  const columnOk = column => column !== null && typeof column === 'object' && typeof column.key === 'string'
    && (column.modality === null || typeof column.modality === 'string') && optional(column.user) && optional(column.values)
    && [undefined, true].includes(column.made) && (column.of === null || optional(column.of));
  return value !== null && typeof value === 'object' && typeof value.field === 'string'
    && Array.isArray(value.columns) && value.columns.length > 0 && value.columns.every(columnOk)
    && Array.isArray(value.categories) && value.categories.every(category => typeof category === 'string')
    && Array.isArray(shown) && shown.every(category => Number.isSafeInteger(category)
      && category < value.categories.length && (category >= 0 || (pooled && category === -1)));
}

/**
 * What a plot's line says of the order its groups took from a dendrogram
 * (`ResultFact`): that it is the dendrogram's, or why it is not and what
 * orders them instead; null when there was none to take.
 *
 * @param {DendrogramOrder|null} decided
 * @param {string} instead - What orders the groups without it, as a sentence
 * @returns {import('./result-facts.js').ResultFact|null}
 */
export function dendrogramOrderFact(decided, instead) {
  if (decided === null) return null;
  if (decided.problem === null) return { label: 'Group order', value: `By the dendrogram ${decided.key}.` };
  return { label: 'Group order', value: `Not by the dendrogram ${decided.key}: ${decided.problem} ${instead}`, tone: 'warning' };
}

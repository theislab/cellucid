/**
 * The order a plot's groups take from a dendrogram of their field (scanpy's
 * `uns['dendrogram_<groupby>']`, a file's own or one Compute made): one rule
 * for the dot plot's group order and the Genes panel's group axis.
 *
 * **Which dendrogram.** The field is a column of the dataset (by its name
 * there: a renamed field by the name the dataset gives it), or a field a
 * person derived from one (a merge or a grouping of its categories,
 * `_sourceField`): its own column is asked first, then the one it was
 * derived from. Of a column, the dendrogram the person computed of it last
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
 * overlay hold their elements to). A field whose categories were merged,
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

import { categoryLabel } from '../../actions/targets/names.js';
import { ownRef } from '../../../data/anndata/element-slots.js';
import { DENDROGRAM_DEFECTS, dendrogramKeyOf, readDendrogram } from '../../../data/anndata/dendrogram-record.js';
import { COMPUTE_AGAIN, pagaAligned } from '../../../data/anndata/paga-record.js';
import { modalityNames } from '../../../data/data-mapping-candidates.js';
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
 * own key in its modality, and the field's categories by the names the
 * dataset gives them, in the field's order.
 *
 * @typedef {{field: string, columns: Array<{key: string, modality: string|null}>, categories: string[]}} Grouping
 */

/**
 * The order of a plot's groups by a dendrogram: `order`, the places of the
 * plot's groups (as `orderOfDendrogram` was handed them) in the tree's
 * order, and the tree over them (`left`, `right`, `height`: merge `s` joins
 * two of them or earlier merges, node `m + s`, as `numerics/hierarchy.js`
 * `dendrogramNodes` takes it); or, where its leaves are not the field's
 * categories, `problem`, why it does not order them, in words, and as a key
 * (`reason`, `DENDROGRAM_MISSES`): its record cannot be read or drawn
 * (`unreadable`, with what is wrong with it as a key, `defect`: one of
 * `data/anndata/dendrogram-record.js` `DENDROGRAM_DEFECTS`, or `unread`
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

/** Why a dendrogram orders no group (`DendrogramOrder`'s `reason`). */
const DENDROGRAM_MISSES = Object.freeze(['unreadable', 'other-column', 'stale', 'pooled']);

/**
 * The grouping of a categorical field as `orderOfDendrogram` matches a
 * dendrogram to it.
 *
 * @param {{key: string, categories: ReadonlyArray<unknown>, _originalKey?: string, _originalCategories?: ReadonlyArray<unknown>,
 *   _sourceField?: {sourceKey?: string}}} field - The field as the page holds it (`DataState.getFields()`)
 * @param {ReadonlyArray<string>|null} modalities - The dataset's modalities (null: one feature space)
 * @returns {Grouping}
 */
function fieldGrouping(field, modalities) {
  const own = typeof field._originalKey === 'string' ? field._originalKey : field.key;
  const source = typeof field._sourceField?.sourceKey === 'string' ? field._sourceField.sourceKey : null;
  const columns = [];
  for (const key of source === null || source === own ? [own] : [own, source]) {
    const ref = ownRef({ slot: 'obs', key }, modalities);
    columns.push({ key: ref.key, modality: ref.modality });
  }
  const categories = Array.isArray(field._originalCategories) ? field._originalCategories : field.categories;
  return { field: field.key, columns, categories: categories.map(categoryLabel) };
}

/**
 * The grouping of the categorical field at `fieldIndex` of the page's state
 * (`fieldGrouping`), in the dataset's modalities.
 *
 * @param {{getFields: () => ReadonlyArray<Object>, getMappingCandidates?: () => Object|null}} state
 * @param {number} fieldIndex
 * @returns {Grouping}
 */
export function groupingOfField(state, fieldIndex) {
  const candidates = state.getMappingCandidates?.() ?? null;
  return fieldGrouping(state.getFields()[fieldIndex], candidates === null ? null : modalityNames(candidates));
}

/**
 * The `uns` keys a dendrogram of a column may be under, in the order they
 * are asked: the computed results' by it, newest first, then scanpy's key.
 *
 * @param {{key: string, modality: string|null}} column
 * @param {{results: ReadonlyArray<{elements: ReadonlyArray<{slot: string, key: string, modality?: string|null, structure: string, about?: any}>}>}|null} computed
 * @returns {string[]}
 */
function keysOf(column, computed) {
  const keys = [];
  const results = computed?.results ?? [];
  for (let at = results.length - 1; at >= 0; at--) {
    for (const element of results[at].elements) {
      if (element.structure === HIERARCHY_STRUCTURE && (element.modality ?? null) === column.modality && element.about?.groups === column.key) keys.push(element.key);
    }
  }
  // scanpy's key, where a store can hold it: a column named with a "/" has none (its key would be a path).
  const usual = dendrogramKeyOf(column.key);
  if (!usual.includes('/')) keys.push(usual);
  return [...new Set(keys)];
}

/**
 * The dendrogram of a grouping's columns, read (`readDendrogram`): the
 * first found of each column's keys (`keysOf`), its own column's first;
 * null when there is none. A record that cannot be read is found with why.
 *
 * @param {Grouping} grouping
 * @param {{readUns: UnsReader, computed: Object|null, signal?: AbortSignal|null}} source - The reader of the dataset
 *   shown (`readUns`) and the computed value it presents (`app/compute/computed-value.js`)
 * @returns {Promise<{column: {key: string, modality: string|null}, record: Object}|null>}
 */
async function findDendrogram(grouping, { readUns, computed, signal = null }) {
  for (const column of grouping.columns) {
    for (const key of keysOf(column, computed)) {
      let record;
      try {
        record = await readDendrogram({ readUns }, key, { modality: column.modality, signal });
      } catch (error) {
        if (isCancellation(error) || signal?.aborted) throw error;
        record = { key, groupby: column.key, problem: joinFailure(`uns['${key}'] could not be read`, sayFailure(error)), defect: 'unread' };
      }
      if (record !== null) return { column, record };
    }
  }
  return null;
}

/**
 * The order and tree a found dendrogram gives the groups a plot shows,
 * each a place among the grouping's categories (−1 for a plot column of
 * several categories together); or why it gives none.
 *
 * @param {{column: {key: string, modality: string|null}, record: Object}} found - `findDendrogram`'s
 * @param {Grouping} grouping
 * @param {ArrayLike<number>} shown - Each shown group's category
 * @returns {DendrogramOrder}
 */
function orderOfDendrogram({ column, record }, grouping, shown) {
  const { key } = record;
  if (record.problem !== undefined) return { key, problem: record.problem, reason: 'unreadable', defect: record.defect };
  if (record.groupby !== column.key) {
    return { key, problem: `uns['${key}'] is the dendrogram of obs['${record.groupby}'], not of obs['${column.key}'].`, reason: 'other-column' };
  }
  const k = record.categories.length;
  const aligned = pagaAligned({ key, groups: column.key, n: k, recorded: record.categories, again: COMPUTE_AGAIN }, grouping.categories);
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
 * @param {{readUns: UnsReader, computed: Object|null, signal?: AbortSignal|null}} source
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
  const columnOk = column => column !== null && typeof column === 'object' && typeof column.key === 'string'
    && (column.modality === null || typeof column.modality === 'string');
  return value !== null && typeof value === 'object' && typeof value.field === 'string'
    && Array.isArray(value.columns) && value.columns.length > 0 && value.columns.every(columnOk)
    && Array.isArray(value.categories) && value.categories.every(category => typeof category === 'string')
    && Array.isArray(shown) && shown.every(category => Number.isSafeInteger(category)
      && category < value.categories.length && (category >= 0 || (pooled && category === -1)));
}

/**
 * Whether a value is the order `orderOfDendrogram` gives `count` groups
 * (`DendrogramOrder`): what a restored result is checked to hold.
 *
 * @param {unknown} decided
 * @param {number} count
 * @returns {boolean}
 */
export function isDendrogramOrder(decided, count) {
  const value = /** @type {any} */ (decided);
  if (value === null || typeof value !== 'object' || typeof value.key !== 'string') return false;
  if (typeof value.problem === 'string') {
    if (!DENDROGRAM_MISSES.includes(value.reason)) return false;
    if (value.reason === 'unreadable') return value.defect === 'unread' || DENDROGRAM_DEFECTS.includes(value.defect);
    return value.reason !== 'stale' || (Number.isSafeInteger(value.recorded) && Number.isSafeInteger(value.now));
  }
  const merges = Math.max(0, count - 1);
  return value.problem === null
    && value.order instanceof Int32Array && value.order.length === count && new Set(value.order).size === count
    && value.order.every(group => group >= 0 && group < count)
    && value.left instanceof Int32Array && value.left.length === merges
    && value.right instanceof Int32Array && value.right.length === merges
    && value.height instanceof Float64Array && value.height.length === merges;
}

/**
 * What a plot's line says of the order its groups took from a dendrogram
 * (`ResultFact`): that it is the dendrogram's, or why it is not and what
 * orders them instead; null when there was none to take.
 *
 * @param {DendrogramOrder|null} decided
 * @param {string} instead - What orders the groups without it, as a sentence
 * @returns {{label: string, value: string}|null}
 */
export function dendrogramOrderFact(decided, instead) {
  if (decided === null) return null;
  if (decided.problem === null) return { label: 'Group order', value: `By the dendrogram ${decided.key}.` };
  return { label: 'Group order', value: `Not by the dendrogram ${decided.key}: ${decided.problem} ${instead}` };
}

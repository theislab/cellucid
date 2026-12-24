/**
 * @fileoverview The open cells grown or cut in place: a dataset whose cells
 * are its earlier cells and more (a larger subsample of the same method and
 * seed, a progressive opening's next step), or its earlier first cells only
 * (a smaller one), shown without reading it again
 * (`app/open-cells-resize.js` reads the added cells' rows and calls
 * `resizeOpenCells` once they are all in hand).
 *
 * Open cells `[0, shared)` are the same cells before and after, so every
 * per-cell array of the state keeps those rows as they are and either takes
 * the added rows after them or is cut to the first `shared`. What each one
 * becomes:
 *
 * | per-cell state | grown | cut |
 * | --- | --- | --- |
 * | positions (the dimension manager's, `resizeCells`) | the added rows read | first rows |
 * | a loaded obs or gene field's values / codes | the added rows read | first rows |
 * | a loaded field whose added rows were not read | released (read again when used) | first rows |
 * | a text or boolean column whose added rows hold a value it had not | released, its categories found again from every cell | first rows |
 * | outlier quantiles (measured over every cell of a category) | dropped; a filter in use gets them again (`resumeOutlierFilters`) | dropped, likewise |
 * | continuous statistics, a filter or color range | measured again; a range at a bound follows it, a range inside it stays, a range outside it is reset (said) | likewise |
 * | category counts, centroids | counted again | counted again |
 * | a user-defined category made from a file's column (a copy, an edit, a consensus) | added cells labeled as its other cells of the same source category (`derivedCodes`) | first rows |
 * | a user-defined category cut from a file's numeric column or a gene | added cells labeled by their values (`cutCodes`), a gene's from the first it was not read for (`known`) | first rows |
 * | a column made of what a table says of the categories of another | added cells given their category's value (`table-column.js` `tableColumnGrown`) | first rows |
 * | a column of what cells have in several others together | added cells labeled by theirs, a combination it had not a category more (`combined-categories.js` `combinedGrown`) | first rows |
 * | any other user-defined category's codes (labels set by hand) | cells that were closed and are open again labeled as they were (`domains/cell-positions.js`), the others missing | first rows, the closed cells' labels kept |
 * | any other user-defined value field's values | likewise, the others NaN | likewise |
 * | a user-defined copy of a value field | the source's arrays | the source's arrays |
 * | the cell visibility mask (cells hidden by hand) | added cells shown | first rows |
 * | a highlight group | its cells that were closed and are open again are shown again (`domains/cell-positions.js`) | keeps its cells, the closed ones not shown |
 * | a category or range highlight group | takes the added cells in its category or range that are visible too (`takeInNewlyOpenCells`) | as any |
 * | colors, visibility, highlight array | made again from the field shown and the filters | likewise |
 * | identity, priority | the new opening's | the new opening's |
 *
 * Growing equals opening the larger share for everything derived from the
 * file; what was made by hand stays as it was. A dataset read again with
 * other cells (`app/cell-subset-carry.js`) gives its newly open cells the
 * same treatment (`takeInNewlyOpenCells`), and so does a gene whose values
 * on some open cells are known only now (`takeInGeneValues`).
 *
 * What is made by a rule on a gene's values says how many open cells the gene
 * was read for when it last followed them, the first ones (`known`: of a cut,
 * `field/numeric-cut.js` `cutOf`; of a highlight group of its range, or of a
 * category of a column that follows a gene). Put back by the history or a
 * session with fewer than are known now, it takes the others
 * (`takeInCellsKnown`), and a cell whose value it knew stays as the person
 * left it.
 *
 * Kept views are not resized: their caller retires them first and makes them
 * again from their record (`app/open-cells-resize.js`). No field load is
 * under way (the caller waited for them, `data/open-cells-work.js`); the
 * dataset generation still moves, for anything that captured it.
 *
 * @module state/managers/open-cells
 */

import { isContinuousValues } from '../../../data/continuous-values.js';
import { cellsReadOf, columnFormOf, noteCellsRead, noteColumnForm, resizedForm } from '../../../data/column-forms.js';
import { createNeutralColors, createShownCellVisibilityMask, isAllShownCellVisibilityMask } from './per-cell-array-ownership.js';
import { hasCategoryFilter, recordUnfilteredVisibility } from './filter-manager.js';
import { carriedRange } from './carried-choices.js';
import { carriedCategoryState, categoryStateOf, takeCategoryState, withCategoriesVisible } from '../../utils/category-state.js';
import { withoutCategoryCellLimits } from './category-cell-sample.js';
import { categoricalStorageForCodes, categoricalStorageForCount } from '../../../data/categorical-storage-contract.js';
import { growFieldCategories } from './field/category-growth.js';
import { carryCategoryCodesProof } from '../../../data/category-codes.js';
import { requireCellPriority } from '../../../data/cell-priority.js';
import { cutOf, cutSteps, withCellsKnown } from './field/numeric-cut.js';
import { tableColumnGrown } from './field/table-column.js';
import { combinedGrown } from './field/combined-categories.js';
import { finishSteps } from '../../analysis/shared/concurrency-utils.js';
import { COMBINE_OPERATION, ChangeType, FieldSource } from '../../utils/field-constants.js';
import { datasetFieldIndex, fieldIdentity, isModalityFeature, isReadFromFile, sourceKeyOf } from '../../utils/field-identity.js';
import { getFieldRegistry } from '../../utils/field-registry.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { categoryDisplayName } from '../../actions/targets/names.js';
import { findField } from '../domains/fields.js';
import { sameKind } from '../../../utils/large-arrays.js';
import { POINT_VISIBILITY_THRESHOLD } from '../../../rendering/alpha-visibility.js';
import { ContractError } from '../../../utils/errors.js';
import { cellListWith, holdsClosedCells, holdsClosedValues, mergedCells, openCellList, openColumn, originalCellList, originalColumn } from '../domains/cell-positions.js';

const FIELD_ARRAY_KEYS = Object.freeze(['values', 'codes', 'outlierQuantiles']);

/**
 * `array` (`width` values a cell, `from` cells) as `to` cells: its first
 * `min(from, to)` cells, then `added` (the cells after `from`), or `fill`
 * when nothing was read for them. A new array the caller owns.
 *
 * @template {ArrayLike<number> & {constructor: any}} T
 * @param {T} array
 * @param {number} from
 * @param {number} to
 * @param {{added?: ArrayLike<number>|null, fill?: number, width?: number}} [options]
 * @returns {T}
 */
export function resizedCellArray(array, from, to, { added = null, fill = 0, width = 1 } = {}) {
  if (!ArrayBuffer.isView(array) || array.length !== from * width) {
    throw Object.assign(new RangeError(`A per-cell array of ${formatCountOf(from, 'cell')} holds ${formatCountOf(from * width, 'value')}, not ${array?.length}.`), { code: 'cells-array-length' });
  }
  const out = new array.constructor(to * width);
  const shared = Math.min(from, to);
  out.set(array.subarray(0, shared * width));
  if (to > from) {
    if (added !== null) {
      if (added.length !== (to - from) * width) {
        throw Object.assign(new RangeError(`The cells added hold ${formatCountOf(added.length, 'value')}, not ${(to - from) * width}.`), { code: 'cells-added-length' });
      }
      out.set(added, from * width);
    } else if (fill !== 0) {
      out.fill(fill, from * width);
    }
  }
  return out;
}

/**
 * `array` (`width` values a cell) with its cells in another order: cell `j`
 * of the result is cell `order[j]` of `array`. A new array the caller owns.
 */
function movedCellArray(array, order, width = 1) {
  if (!ArrayBuffer.isView(array) || array.length !== order.length * width) {
    throw Object.assign(new RangeError(`A per-cell array of ${formatCountOf(order.length, 'cell')} holds ${formatCountOf(order.length * width, 'value')}, not ${array?.length}.`), { code: 'cells-array-length' });
  }
  const out = sameKind(array, array.length);
  for (let j = 0; j < order.length; j++) {
    const from = order[j] * width;
    for (let w = 0; w < width; w++) out[j * width + w] = array[from + w];
  }
  return out;
}

/**
 * The positions of the layout the live view shows for `n` cells, as the
 * state publishes them: `dimension` values a cell, or null with no layout.
 */
function requireShownLayoutPositions(positions, n, dimension) {
  if (dimension === null) {
    if (positions !== null) throw new ContractError('live-view-no-layout', 'The live view shows no layout: the open cells have no positions.');
    return;
  }
  if (!(positions instanceof Float32Array) || positions.length !== n * dimension) {
    throw new ContractError('open-cells-positions', `The shown layout's positions hold ${formatCountOf(dimension, 'value')} for each of the ${formatCountOf(n, 'open cell')}.`);
  }
}

/**
 * A user-defined field's per-cell array, laid over the open cells `before`,
 * over those `now`, `missing` where it has no value: its values of cells
 * closed now stay its own, and those of cells open again are back. Null when
 * there are none of either, so its rows can be taken as they are.
 */
function carriedValues(values, missing, before, now) {
  if (now.n >= before.n && !holdsClosedValues(before, values)) return null;
  return openColumn(now, originalColumn(before, values), values.constructor, missing);
}

/** Positions `[from, to)`. */
function cellRange(from, to) {
  const cells = new Uint32Array(to - from);
  for (let i = 0; i < cells.length; i++) cells[i] = from + i;
  return cells;
}

/**
 * The codes of a user-defined category made from a file's column (`field`,
 * its `_sourceField` naming `source`) with `cells` (ascending positions)
 * labeled as the field labels its other cells of the same source category:
 * every copy, edit (a category deleted, two merged, renamed) and consensus
 * is a category-for-category function of its source, read off the cells it
 * labels. A source category none of those holds takes the field's category
 * of the same name, if it has one, else stays missing. A cell already
 * labeled keeps its label. Null when the field is not a function of its
 * source (labels set by hand on some cells) or nothing changes.
 *
 * @param {{key: string, categories: string[], codes: ArrayBufferView}} field
 * @param {{categories: string[], codes: ArrayBufferView}} source
 * @param {Uint32Array} cells
 * @returns {ArrayBufferView|null}
 */
function derivedCodes(field, source, cells) {
  const n = field.codes.length;
  if (source.codes.length !== n || !Array.isArray(source.categories) || cells.length === 0) return null;
  const { missingValue: fieldMissing } = categoricalStorageForCodes(field.codes, `User-defined field "${field.key}"`);
  const { missingValue: sourceMissing } = categoricalStorageForCodes(source.codes, `Field "${field.key}"'s source`);
  const k = source.categories.length;
  const slotOf = code => (code === sourceMissing ? k : code);
  // Each source category's label in the field, read off its other cells.
  const map = new Int32Array(k + 1).fill(-1);
  let next = 0;
  for (let i = 0; i < n; i++) {
    if (next < cells.length && cells[next] === i) {
      next++;
      continue;
    }
    const slot = slotOf(source.codes[i]);
    if (slot > k) return null;
    const label = field.codes[i];
    if (map[slot] === -1) map[slot] = label;
    else if (map[slot] !== label) return null;
  }
  for (let slot = 0; slot <= k; slot++) {
    if (map[slot] !== -1) continue;
    const named = slot < k ? field.categories.indexOf(source.categories[slot]) : -1;
    map[slot] = named >= 0 ? named : fieldMissing;
  }
  let out = null;
  for (let c = 0; c < cells.length; c++) {
    const i = cells[c];
    if (field.codes[i] !== fieldMissing) continue;
    const slot = slotOf(source.codes[i]);
    if (slot > k) return null;
    const label = map[slot];
    if (label === fieldMissing) continue;
    out ??= field.codes.slice();
    out[i] = label;
  }
  return out;
}

/**
 * The codes of a user-defined category cut from numbers of the cells
 * (`field`, its rule in `cutOf`) with `cells` (ascending
 * positions) labeled by their values in `source`. A cell already labeled
 * keeps its label, unless that is the range of the value it had `before`
 * (the numbers before some were known, or null: it had none). One without a
 * label whose value is known takes its own. Null when the other cells are
 * not labeled so (a gene cut while other expression values were shown); the
 * field's own codes when nothing changes.
 *
 * @param {{codes: ArrayBufferView, _operation: any, key: string}} field
 * @param {{values: Float32Array|Float64Array}} source
 * @param {Uint32Array} cells
 * @param {Float32Array|Float64Array|null} [before]
 * @returns {ArrayBufferView|null}
 */
function cutCodes(field, source, cells, before = null) {
  const n = field.codes.length;
  if (source.values.length !== n) return null;
  const { missingValue, TypedArrayClass } = categoricalStorageForCodes(field.codes, `User-defined field "${field.key}"`);
  const { edges, labels = null } = cutOf(field);
  // Categories merged since may be stored in fewer bytes than the ranges they were.
  const ranges = labels === null ? null : categoricalStorageForCount(labels.length, `The ranges of "${field.key}"`);
  const rangesOf = values => {
    const codes = new TypedArrayClass(n);
    if (ranges === null) {
      finishSteps(cutSteps(values, edges, codes, missingValue));
      return codes;
    }
    const cut = new ranges.TypedArrayClass(n);
    finishSteps(cutSteps(values, edges, cut, ranges.missingValue));
    for (let i = 0; i < n; i++) codes[i] = cut[i] === ranges.missingValue ? missingValue : labels[cut[i]];
    return codes;
  };
  const cut = rangesOf(source.values);
  const was = before === null ? null : rangesOf(before);
  let next = 0;
  let took = false;
  for (let i = 0; i < n; i++) {
    const label = field.codes[i];
    const late = next < cells.length && cells[next] === i;
    if (late) next++;
    if (label === missingValue || cut[i] === label) {
      if (cut[i] !== label) took = true;
      continue;
    }
    if (!late) return null;
    if (was !== null && was[i] === label) took = true;
    else cut[i] = label;
  }
  return took ? cut : field.codes;
}

/** The open cells from the first a rule did not know the value of to the last it is known for now, or null. */
const cellsKnownSince = (known, now) => (known === undefined || now === null || known >= now ? null : { cells: cellRange(known, now), before: null });

/** The cells (ascending) whose value in `now` is not the one in `before`. */
function cellsOfOtherValue(before, now) {
  const other = i => now[i] !== before[i] && !(Number.isNaN(now[i]) && Number.isNaN(before[i]));
  let count = 0;
  for (let i = 0; i < now.length; i++) if (other(i)) count++;
  const cells = new Uint32Array(count);
  let at = 0;
  for (let i = 0; i < now.length && at < count; i++) if (other(i)) cells[at++] = i;
  return cells;
}

/**
 * The field a highlight group was made of: the one at its index when it
 * still has its name (a field deleted from the list, kept to be restored,
 * still is), else the field of that name, one in the list first.
 *
 * @param {object} state
 * @param {'obs'|'var'} source
 * @param {string} key
 * @param {number} [at]
 * @returns {{field: object, index: number}|null}
 */
function groupField(state, source, key, at = -1) {
  const fields = (source === 'var' ? state.varData : state.obsData)?.fields ?? [];
  if (fields[at]?.key === key) return { field: fields[at], index: at };
  let index = fields.findIndex(field => field?.key === key && field._isDeleted !== true);
  if (index < 0) index = fields.findIndex(field => field?.key === key);
  return index < 0 ? null : { field: fields[index], index };
}

/** @typedef {{categories: string[], parts: string[][]}} JoinedCategories The categories of a combined column with those its new cells brought, after the others */

/**
 * Give one copy of a combined column the categories its new cells brought:
 * what was set of the others stays, and a new one opens shown, listed last.
 *
 * @param {object} field
 * @param {JoinedCategories} joined
 */
function joinCategories(field, { categories, parts }) {
  const before = field.categories.length;
  takeCategoryState(field, carriedCategoryState(categoryStateOf(field), categories.length, index => (index < before ? index : -1)));
  if ((field._categoryOrder ?? null) !== null) field._categoryOrder = [...field._categoryOrder, ...categories.slice(before).map((_, at) => before + at)];
  field.categories = [...categories];
  field._operation = { ...field._operation, parts };
}

/**
 * A column made of others' categories without what these gave `cells`
 * before (`earlier`: that alone, or null); the column itself where no cell
 * still holds it.
 *
 * @template {{key: string, kind: string, codes?: ArrayBufferView, values?: Float32Array}} T
 * @param {T} field
 * @param {(blank: T) => ({codes: ArrayBufferView}|{values: Float32Array}|null)} earlier - What they gave a column that holds nothing
 * @param {Uint32Array} cells
 * @returns {T}
 */
function withoutEarlier(field, earlier, cells) {
  const name = field.kind === 'category' ? 'codes' : 'values';
  const missing = name === 'values' ? NaN : categoricalStorageForCodes(field.codes, `User-defined field "${field.key}"`).missingValue;
  const given = earlier({ ...field, [name]: field[name].slice().fill(missing) })?.[name];
  if (given === undefined) return field;
  let out = null;
  for (const cell of cells) {
    if (Object.is(field[name][cell], missing) || field[name][cell] !== given[cell]) continue;
    out ??= field[name].slice();
    out[cell] = missing;
  }
  return out === null ? field : { ...field, [name]: out };
}

export class DataStateOpenCellsMethods {
  /**
   * Grow or cut the open cells in place (module doc). Synchronous: every
   * added row is read before it is called, and it publishes the new cells to
   * the viewer at once.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {{
   *   n: number,
   *   identity: import('../../../data/cell-identity.js').CellIdentity,
   *   priority: {seed: number|null, originals: Uint32Array|null},
   *   positions: Float32Array|null,
   *   obs?: Map<string, {values?: Float32Array, codes?: ArrayBufferView, categories?: ReadonlyArray<string|boolean>, palette?: number[][]}>,
   *   var?: Map<string, {values: Float32Array}>,
   * }} change
   *   `positions`: the shown layout's positions for the `n` cells (the
   *   dimension manager's, resized first), null while the live view shows
   *   no layout; `obs` / `var`: the added rows of
   *   loaded fields by cache key (growing only), a text or boolean column's
   *   with its grown categories and their colors when its added cells
   *   hold labels it had not shown (`category-growth.js`).
   * @returns {{from: number, to: number, released: string[], extended: string[], resetRanges: string[], resetFilters: string[], resumeActive: {source: 'obs'|'var', index: number}|null}}
   *   What could not stay as it was, or changed, for the caller to say
   *   (`extended`: the fields whose added cells hold categories they had
   *   not shown, now shown beside the others); `resumeActive`: the field
   *   shown, released, to load again and show.
   */
  resizeOpenCells(change) {
    const { n, identity, priority, positions } = change;
    const added = { obs: change.obs ?? new Map(), var: change.var ?? new Map() };
    const from = this.pointCount;
    if (!Number.isSafeInteger(n) || n < 1 || n === from) {
      throw Object.assign(new RangeError(`Open cells are resized to another positive count than ${from}, not ${n}.`), { code: 'open-cells-count' });
    }
    if (this.activeViewId !== 'live' || this.viewContexts.size !== 1) {
      throw Object.assign(new Error('Open cells are resized with the live view alone: kept views are retired first and made again after.'), { code: 'open-cells-views-kept' });
    }
    if (identity?.n !== n) throw new ContractError('open-cells-identity', `A cell identity of the ${formatCountOf(n, 'open cell')} is required.`);
    const exactPriority = requireCellPriority(priority, n);
    requireShownLayoutPositions(positions, n, this.positionsDimension);
    const grown = n > from;
    const outcome = { from, to: n, released: [], extended: [], resetRanges: [], resetFilters: [], resumeActive: null };

    // Loads under way read the earlier cells: they are superseded.
    this.beginDatasetGeneration();
    this._filteredCountMemo = null;
    this._highlightMembershipScratch = null;

    // The new count first: every array below is made for it.
    const before = this.cellIdentity;
    this.pointCount = n;
    this.cellIdentity = identity;
    this.cellPriority = exactPriority;

    // Fields read from the file, in the state's inventories (the live view's).
    const active = { source: this.activeFieldSource, index: this.activeFieldSource === 'var' ? this.activeVarFieldIndex : this.activeFieldIndex };
    for (const [source, inventory, cache] of [['obs', this.obsData, this._fieldDataCache], ['var', this.varData, this._varFieldDataCache]]) {
      const fields = inventory?.fields ?? [];
      for (let index = 0; index < fields.length; index++) {
        const field = fields[index];
        if (field === null || typeof field !== 'object' || !isReadFromFile(field)) continue;
        const key = fieldIdentity(field);
        const addedRows = grown ? added[source].get(key) ?? null : null;
        this._resizeFieldArrays(field, key, source, from, n, addedRows, outcome);
        // The cache keeps every member it holds (the categories and palette
        // a text column's loads found, `field/loading.js`, grown with the
        // cells) with the resized arrays.
        if (field.loaded === true) {
          const entry = { ...(cache.get(key) ?? {}) };
          for (const name of FIELD_ARRAY_KEYS) {
            if (ArrayBuffer.isView(field[name])) entry[name] = field[name];
            else delete entry[name];
          }
          if (Array.isArray(addedRows?.categories)) {
            entry.categories = addedRows.categories;
            entry.palette = addedRows.palette;
          }
          cache.set(key, entry);
        } else {
          cache.delete(key);
        }
        if (field.loaded !== true && source === active.source && index === active.index) outcome.resumeActive = { source, index };
      }
    }

    // Positions before user-defined categories, whose centroids read them.
    this.positionsArray = positions;
    if (!grown) this._renumberKnown(known => Math.min(known, n));
    this._resizeUserDefinedFields(before, from, outcome);

    // Cells hidden by hand stay hidden; cells added are shown. A mask known
    // to show every cell (`isAllShownCellVisibilityMask`) still does, with no
    // pass over it.
    const allShown = isAllShownCellVisibilityMask(this.cellVisibilityMask)
      || (this.cellVisibilityMask.subarray(0, Math.min(from, n)).indexOf(0) < 0);
    this.cellVisibilityMask = allShown
      ? createShownCellVisibilityMask(n)
      : resizedCellArray(this.cellVisibilityMask, from, n, { fill: 1 });
    // Colors and visibility are made again from the field shown and the
    // filters (`restoreActiveFieldColors` below).
    this.colorsArray = createNeutralColors(n);
    this.categoryTransparency = new Uint8Array(n).fill(1);
    if (allShown) recordUnfilteredVisibility(this.categoryTransparency, this.cellVisibilityMask);
    this.filteredCount = { shown: n, total: n };

    // Highlight groups name their cells: the closed ones stay named, and are
    // shown again once open. One with every cell open stays as it is as more open.
    for (const page of this.highlightPages) {
      for (const group of page.highlightedGroups) {
        if (grown && !holdsClosedCells(before, group.cellIndices)) continue;
        group.cellIndices = openCellList(identity, originalCellList(before, group.cellIndices));
        group.cellCount = group.cellIndices.length;
      }
    }
    this.highlightArray = new Uint8Array(n);
    this._highlightedCellIndices = new Uint32Array(0);
    this._invalidateHighlightCountCache?.();
    this._cachedHighlightLodMembership = null;
    this._cachedHighlightPlaces = null;
    getFieldRegistry().invalidate();
    return outcome;
  }

  /**
   * The same open cells in another order (a subsample grown from few chunks
   * put in priority order, `app/open-cells-resize.js`): open cell `j` is
   * open cell `order[j]` before. Every per-cell array moves with its cells;
   * what was derived from every cell (statistics, counts, centroids) is made
   * again in the new order, as opening them in it makes it; highlight groups
   * name the cells' new positions. Synchronous; the caller
   * publishes (`publishResizedCells`).
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {{identity: import('../../../data/cell-identity.js').CellIdentity,
   *   priority: {seed: number|null, originals: Uint32Array|null},
   *   positions: Float32Array|null, order: Uint32Array}} change - `positions`: the
   *   shown layout's, reordered first (`DimensionManager.reorderCells`); null
   *   while the live view shows no layout
   * @returns {{from: number, to: number, released: string[], extended: string[], resetRanges: string[], resetFilters: string[], resumeActive: null}}
   */
  reorderOpenCells({ identity, priority, positions, order }) {
    const n = this.pointCount;
    if (!(order instanceof Uint32Array) || order.length !== n) throw new ContractError('cell-order-each-once', `An order of the ${formatCountOf(n, 'open cell')} names each once.`);
    if (this.activeViewId !== 'live' || this.viewContexts.size !== 1) {
      throw Object.assign(new Error('Open cells are reordered with the live view alone: kept views are retired first and made again after.'), { code: 'open-cells-views-kept' });
    }
    if (identity?.n !== n) throw new ContractError('open-cells-identity', `A cell identity of the ${formatCountOf(n, 'open cell')} is required.`);
    const exactPriority = requireCellPriority(priority, n);
    requireShownLayoutPositions(positions, n, this.positionsDimension);
    const outcome = { from: n, to: n, released: [], extended: [], resetRanges: [], resetFilters: [], resumeActive: null };

    this.beginDatasetGeneration();
    this._filteredCountMemo = null;
    this._highlightMembershipScratch = null;
    const before = this.cellIdentity;
    this.cellIdentity = identity;
    this.cellPriority = exactPriority;
    // The cells' totals of the expression transform are by position: taken
    // again in the new order (`expression-values.js`).
    this.renewShownVarLoader();

    for (const [inventory, cache] of [[this.obsData, this._fieldDataCache], [this.varData, this._varFieldDataCache]]) {
      const fields = inventory?.fields ?? [];
      for (let index = 0; index < fields.length; index++) {
        const field = fields[index];
        if (field === null || typeof field !== 'object' || !isReadFromFile(field)) continue;
        const key = fieldIdentity(field);
        if (field.centroidsByLayout instanceof Map) field.centroidsByLayout.clear();
        if (field._normalizedLayouts instanceof Set) field._normalizedLayouts.clear();
        delete field._categoryCounts;
        delete field.outlierQuantiles;
        field._loadingPromise = null;
        field._loadingSignal = null;
        if (field.loaded !== true) {
          cache.delete(key);
          continue;
        }
        if (ArrayBuffer.isView(field.codes)) field.codes = movedCellArray(field.codes, order);
        if (isContinuousValues(field.values)) {
          field.values = movedCellArray(field.values, order);
          this._carryContinuousRanges(field, n, outcome);
        }
        const entry = { ...(cache.get(key) ?? {}) };
        for (const name of FIELD_ARRAY_KEYS) {
          if (ArrayBuffer.isView(field[name])) entry[name] = field[name];
          else delete entry[name];
        }
        cache.set(key, entry);
      }
    }

    this.positionsArray = positions;
    // Known are the first cells up to the first that was not.
    this._renumberKnown(known => (known >= n ? n : order.findIndex(cell => cell >= known)));
    const registry = this._userDefinedFields;
    for (const template of registry.getAllFields()) {
      if (template === null || typeof template !== 'object' || template._isPurged === true || isModalityFeature(template)) continue;
      const source = template._fieldSource;
      let update;
      if (template.kind === 'category' && ArrayBuffer.isView(template.codes)) {
        const { missingValue } = categoricalStorageForCodes(template.codes, `User-defined field "${template.key}"`);
        const codes = carriedValues(template.codes, missingValue, before, identity) ?? movedCellArray(template.codes, order);
        const { centroidsByLayout, normalizedLayouts } = registry.computeCentroidsByLayout(codes, template.categories, this);
        update = { codes, centroidsByLayout, _normalizedLayouts: normalizedLayouts };
      } else if (template.kind === 'continuous' && template._sourceField === null && isContinuousValues(template.values)) {
        update = { values: carriedValues(template.values, Number.NaN, before, identity) ?? movedCellArray(template.values, order) };
      } else if (template.kind === 'continuous' && template._sourceField?.sourceKey) {
        const sourceField = (source === 'var' ? this.varData : this.obsData)?.fields?.[this.copiedFieldIndex(template)];
        update = sourceField?.loaded === true && isContinuousValues(sourceField.values)
          ? { values: sourceField.values, loaded: true }
          : { values: null, loaded: false };
      } else {
        continue;
      }
      for (const copy of this._userDefinedFieldCopies(template._userDefinedId, source)) {
        Object.assign(copy, update);
        delete copy._categoryCounts;
        delete copy.outlierQuantiles;
        if (copy.kind === 'continuous' && copy._continuousStats !== undefined && copy.loaded !== false) {
          this._carryContinuousRanges(copy, n, outcome);
        }
      }
    }

    this.cellVisibilityMask = movedCellArray(this.cellVisibilityMask, order);
    this.colorsArray = createNeutralColors(n);
    this.categoryTransparency = new Uint8Array(n).fill(1);
    if (this.cellVisibilityMask.every(value => value === 1)) {
      this.cellVisibilityMask = createShownCellVisibilityMask(n);
      recordUnfilteredVisibility(this.categoryTransparency, this.cellVisibilityMask);
    }
    this.filteredCount = { shown: n, total: n };

    for (const page of this.highlightPages) {
      for (const group of page.highlightedGroups) group.cellIndices = openCellList(identity, originalCellList(before, group.cellIndices));
    }
    this.highlightArray = new Uint8Array(n);
    this._highlightedCellIndices = new Uint32Array(0);
    this._invalidateHighlightCountCache?.();
    this._cachedHighlightLodMembership = null;
    this._cachedHighlightPlaces = null;
    getFieldRegistry().invalidate();
    return outcome;
  }

  /**
   * Publish the resized cells (`resizeOpenCells`) to the viewer and make
   * everything drawn from them again: the live points (the camera stays),
   * the priority, the field shown with its filters, colors and centroids,
   * then the highlights (a category or range group takes the cells added in
   * it that are visible, `takeInNewlyOpenCells`). A field shown that was
   * released (`resumeActive`) waits for its caller to load it again; the
   * view is shown uncolored meanwhile.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {{layoutKey: string|null, from: number, capacity?: number|null}} options - The layout
   *   the live view shows; the open cell count before the resize; the cells
   *   a growth under way reaches (its GPU storage is made for them once)
   */
  publishResizedCells({ layoutKey, from, capacity = null }) {
    this.viewer.resizeLiveCells({
      positions: this.positionsArray,
      colors: this.colorsArray,
      transparency: this.categoryTransparency,
      dimensionLevel: this.positionsDimension,
      layoutKey,
      pointCount: this.pointCount,
    }, { capacity: capacity === null ? null : Math.max(capacity, this.pointCount) });
    this.viewer.setCellPriority(this.cellPriority);
    const field = this.getActiveField?.() ?? null;
    if (field !== null && field.loaded === true) {
      this.restoreActiveFieldColors();
    } else {
      this.clearActiveField();
    }
    // Visibility is made again: groups defined by a category or range take
    // the visible cells added in it.
    if (this.pointCount > from) {
      const added = { cells: cellRange(from, this.pointCount), before: null };
      this._takeInHighlightGroups((field, source, group) => (group.known === undefined ? added : cellsKnownSince(group.known, this._cellsKnownFor(field, source))));
    }
    this._recomputeHighlightArray();
    this._syncActiveContext();
    this._notifyHighlightPageChange();
    this._notifyHighlightChange();
    this._notifyVisibilityChange();
    // Outlier filters in use get their quantiles over the new cells.
    this.resumeOutlierFilters?.();
  }

  /**
   * Cells newly open after the dataset was read again with other cells
   * (`app/cell-subset-carry.js`; `cells`: their ascending positions) given
   * what is derived from the file, as growing gives the cells added: a
   * user-defined category made from a file's column labels them as its
   * other cells of the same source category (`derivedCodes`), a column made
   * of a table gives them their category's value, and a category
   * or range highlight group takes those of them in its category or range
   * that are visible. What follows a gene takes with them the cells whose
   * value it did not know (`behind`, `followersBehind` before the reading).
   * The fields read must be loaded first.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Uint32Array} cells
   * @param {Map<number, Uint32Array>} [behind]
   * @returns {{fields: number, groups: number}} The fields and groups that took cells
   */
  takeInNewlyOpenCells(cells, behind = new Map()) {
    const added = new Map();
    const lateFor = known => {
      if (!added.has(known)) added.set(known, { cells: behind.has(known) ? mergedCells(cells, this.cellIdentity.fromOriginal(behind.get(known)).positions) : cells, before: null });
      return added.get(known);
    };
    // Told by the numbers of the order before, which then name the first cells of the order now.
    const late = new Map();
    for (const template of this._userDefinedFields.getAllFields()) late.set(template?._userDefinedId, lateFor(this.cellsKnownInColumn(template)));
    for (const page of this.highlightPages) for (const group of page.highlightedGroups) late.set(group, lateFor(group.known));
    this._renumberKnown(known => lateFor(known).cells[0] ?? this.pointCount);
    return this._takeIn(template => late.get(template._userDefinedId), (_field, _source, group) => late.get(group));
  }

  /**
   * What follows a gene and does not know its value on every open cell: by
   * the number it says (`known`), the original positions of the open cells
   * from there on. What a reading of other cells, in an order of their own,
   * is told by (`takeInNewlyOpenCells`).
   * @this {import('../core/data-state.js').DataState}
   * @returns {Map<number, Uint32Array>}
   */
  followersBehind() {
    const behind = new Map();
    for (const { known } of this._followers()) {
      if (known < this.pointCount && !behind.has(known)) behind.set(known, this.cellIdentity.toOriginal(cellRange(known, this.pointCount)));
    }
    return behind;
  }

  /**
   * What is made by a rule on a gene's values follows it to the open cells
   * the gene is read for now, from the first whose value it did not know
   * (`known`): what the history or a session put back as it was when fewer
   * were read. A gene no field holds leaves what follows it as it is
   * (`field/gene-sample.js` `followCellsKnown` loads it first).
   * @this {import('../core/data-state.js').DataState}
   * @returns {{fields: number, groups: number}} The fields and groups that changed
   */
  takeInCellsKnown() {
    // The cells of another reading are taken in by their own order first.
    if (this.cellsCarried === true) return { fields: 0, groups: 0 };
    /** The columns that took cells, by their ids, and those cells: what is made of them takes them too. */
    const followed = new Map();
    return this._takeIn(template => {
      const rule = cutOf(template);
      let late;
      if (rule !== null) late = cellsKnownSince(rule.known, this._cellsKnownFor(this._geneOf(template), 'var'));
      else {
        const sources = this._columnsMadeOf(template).map(field => followed.get(field?._userDefinedId)).filter(source => source !== undefined);
        late = sources.length === 0 ? null : { cells: sources.reduce((cells, source) => mergedCells(cells, source.cells), new Uint32Array(0)), before: null };
      }
      if (late !== null) followed.set(template._userDefinedId, late);
      return late;
    }, (field, source, group) => cellsKnownSince(group.known, this._cellsKnownFor(field, source)));
  }

  /**
   * How many open cells a gene's values are known for, the first ones.
   * @this {import('../core/data-state.js').DataState}
   * @param {object} field - A gene, loaded, or a copy of one
   * @returns {number}
   */
  cellsKnownOf(field) {
    return this.geneSampleOfField(field)?.cells ?? this.pointCount;
  }

  /**
   * How many open cells the genes a column of the person's own follows are
   * known for in it, the first ones: a cut's own number, and of a column made
   * of others (combined, or a table's) the least of theirs. Null for a column
   * that follows no gene.
   * @this {import('../core/data-state.js').DataState}
   * @param {object|null} field
   * @returns {number|null}
   */
  cellsKnownInColumn(field, seen = new Set()) {
    if (field?._isUserDefined !== true || seen.has(field._userDefinedId)) return null;
    seen.add(field._userDefinedId);
    const rule = cutOf(field);
    if (rule !== null) return rule.known ?? null;
    const known = this._columnsMadeOf(field).map(source => this.cellsKnownInColumn(source ?? null, seen)).filter(each => each !== null);
    return known.length === 0 ? null : Math.min(...known);
  }

  /** How many cells are known for what follows `field` (a gene, or a column that follows one); null when it is not there. @this {import('../core/data-state.js').DataState} @private */
  _cellsKnownFor(field, source) {
    if (source !== 'var') return this.cellsKnownInColumn(field ?? null);
    return field?.loaded === true && isContinuousValues(field.values) ? this.cellsKnownOf(field) : null;
  }

  /** The gene a column was cut from, as the file has it; undefined for any other column. @this {import('../core/data-state.js').DataState} @private */
  _geneOf(template) {
    if (cutOf(template) === null || template._sourceField?.kind !== 'gene-expression') return undefined;
    const fields = this.varData?.fields ?? [];
    return fields[datasetFieldIndex(fields, template._sourceField.sourceKey)];
  }

  /**
   * Everything that says how many cells it knows a gene for: the cuts of a
   * gene, and the highlight groups of a gene's range or of a category that
   * follows one, each with the gene's name (null: it follows a column).
   * @this {import('../core/data-state.js').DataState}
   * @private
   * @returns {Array<{known: number, gene: string|null}>}
   */
  _followers() {
    const followers = [];
    for (const template of this._userDefinedFields?.getAllFields?.() ?? []) {
      const known = template?._isPurged === true ? undefined : cutOf(template)?.known;
      if (known !== undefined) followers.push({ known, gene: template._sourceField.sourceKey });
    }
    for (const page of this.highlightPages ?? []) {
      for (const group of page.highlightedGroups) {
        if (group.known === undefined) continue;
        const field = group.fieldSource === 'var' ? groupField(this, 'var', group.fieldKey, group.fieldIndex)?.field : undefined;
        followers.push({ known: group.known, gene: field === undefined ? null : sourceKeyOf(field) });
      }
    }
    return followers;
  }

  /**
   * The numbers of cells known (`known`) as `numberOf` has them, of
   * everything that follows a gene: the open cells were cut to fewer, or put
   * in another order.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _renumberKnown(numberOf) {
    for (const template of this._userDefinedFields?.getAllFields?.() ?? []) {
      const known = cutOf(template)?.known;
      if (known === undefined) continue;
      const operation = withCellsKnown(template._operation, numberOf(known));
      for (const copy of this._userDefinedFieldCopies(template._userDefinedId, template._fieldSource)) copy._operation = operation;
    }
    for (const page of this.highlightPages) for (const group of page.highlightedGroups) if (group.known !== undefined) group.known = numberOf(group.known);
  }

  /**
   * Some cells of these genes have their values only now: they were not read
   * yet, or a part of the matrix was missing where it is read from. What is
   * made by a rule on a gene's values follows them, as it follows cells
   * opened later: a category cut from the gene labels them, so does a column
   * made of such a cut (combined with others, or a table's), and a highlight
   * group of a range of the gene, or of a category of any of these, takes
   * those that are in it and visible. What the value held before had put
   * them in lets them go; what was changed by hand stays.
   *
   * @this {import('../core/data-state.js').DataState}
   * @param {Map<Float32Array|Float64Array, Float32Array|Float64Array>} replaced - A gene's values before
   *   (NaN: not known) to those its fields hold now, as `_takeGeneValues` has them
   * @returns {{fields: number, groups: number}} The fields and groups that changed
   */
  takeInGeneValues(replaced) {
    const earlier = new Map([...replaced].map(([before, now]) => [now, before]));
    const genes = new Map();
    const ofGene = field => {
      const before = earlier.get(field?.values);
      if (before === undefined) return null;
      if (!genes.has(field.values)) genes.set(field.values, { cells: cellsOfOtherValue(before, field.values), before });
      return genes.get(field.values);
    };
    /** The columns that follow, by their ids: the cells, and what they held before. */
    const followed = new Map();
    const lateOf = template => {
      if (cutOf(template) !== null) {
        const gene = this._geneOf(template);
        return gene?.loaded === true ? ofGene(gene) : null;
      }
      const sources = this._columnsMadeOf(template).map(field => followed.get(field?._userDefinedId) ?? null);
      return sources.every(source => source === null) ? null
        : { cells: sources.reduce((cells, source) => (source === null ? cells : mergedCells(cells, source.cells)), new Uint32Array(0)), before: sources.map(source => source?.before ?? null) };
    };
    const outcome = this._takeIn(template => {
      const late = lateOf(template);
      if (late !== null) followed.set(template._userDefinedId, { cells: late.cells, before: template.codes ?? template.values });
      return late;
    }, (field, source) => (source === 'var' ? ofGene(field) : followed.get(field._userDefinedId) ?? null));
    if (outcome.fields > 0) {
      for (const context of this.viewContexts?.values() ?? []) {
        const shown = context.activeFieldSource === 'obs' ? context.obsData?.fields?.[context.activeFieldIndex] : null;
        if (followed.has(shown?._userDefinedId)) context.geneValuesRead = true;
      }
      this._notifyFieldChange(FieldSource.OBS, -1, ChangeType.UPDATE, { operation: 'gene-values' });
    }
    return outcome;
  }

  /**
   * The genes something is made from by a rule on their values
   * (`takeInGeneValues`), by their own names; `below`: only of what knows
   * them for fewer cells.
   * @this {import('../core/data-state.js').DataState}
   * @returns {Set<string>}
   */
  followedGenes({ below = Infinity } = {}) {
    return new Set(this._followers().filter(({ known, gene }) => gene !== null && known < below).map(({ gene }) => gene));
  }

  /**
   * The user-defined columns take the cells `lateOfField(template)` gives
   * them, and the category and range groups those `lateOfGroup(field, source,
   * group)` gives for the field they are of: `{cells, before}`, what the column
   * they follow held of these cells before (null: nothing; of a column made of
   * several, by column), or null where there are none. What follows a gene
   * then knows as many cells as the gene is read for (`known`); one that is
   * not made of the values shown now does not follow and keeps its number.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _takeIn(lateOfField, lateOfGroup) {
    let fields = 0;
    const registry = this._userDefinedFields;
    for (const template of registry.getAllFields()) {
      if (template === null || typeof template !== 'object' || template._isPurged === true) continue;
      if (!ArrayBuffer.isView(template.kind === 'category' ? template.codes : template.values)) continue;
      const late = lateOfField(template);
      const grown = late === null ? null : this._derivedUserDefinedColumn(template, late.cells, late.before);
      if (grown === null) continue;
      const { joined = null, ...arrays } = grown;
      const copies = this._userDefinedFieldCopies(template._userDefinedId, template._fieldSource);
      const rule = cutOf(template);
      if (rule?.known !== undefined) {
        const now = this._cellsKnownFor(this._geneOf(template), 'var') ?? rule.known;
        const operation = withCellsKnown(template._operation, Math.max(rule.known, now));
        for (const copy of copies) copy._operation = operation;
      }
      if (grown.codes === template.codes && template.kind === 'category') continue;
      let update = arrays;
      if (template.kind === 'category') {
        const { centroidsByLayout, normalizedLayouts } = registry.computeCentroidsByLayout(grown.codes, joined?.categories ?? template.categories, this);
        update = { codes: grown.codes, centroidsByLayout, _normalizedLayouts: normalizedLayouts };
      }
      for (const copy of copies) {
        if (joined !== null) joinCategories(copy, joined);
        Object.assign(copy, update);
        delete copy._categoryCounts;
        delete copy._continuousStats;
      }
      fields++;
    }
    const groups = this._takeInHighlightGroups(lateOfGroup);
    if (fields > 0) {
      getFieldRegistry().invalidate();
      const active = this.getActiveField?.() ?? null;
      if (active !== null && active.loaded === true) this.restoreActiveFieldColors();
    }
    if (fields > 0 || groups > 0) {
      this._recomputeHighlightArray();
      this._syncActiveContext();
      this._notifyHighlightChange();
    }
    return { fields, groups };
  }

  /**
   * A user-defined column with `cells` given what it derives for them from
   * the column or gene it was made of, which is loaded, or null: a category
   * made from another (`_derivedUserDefinedCodes`), what a table says of
   * the categories of one (`tableColumnGrown`), and what cells have in
   * several together (`combinedGrown`), with the categories that joins.
   * What the column or columns held `before` had given them lets them go.
   * @this {import('../core/data-state.js').DataState}
   * @param {object} template
   * @param {Uint32Array} cells
   * @param {ArrayBufferView|Array<ArrayBufferView|null>|null} [before] - What it is made of held before (`_takeIn`)
   * @returns {{codes: ArrayBufferView, joined?: JoinedCategories|null}|{values: Float32Array}|null}
   * @private
   */
  _derivedUserDefinedColumn(template, cells, before = null) {
    const columns = this._columnsMadeOf(template);
    const codes = template.kind === 'category' ? this._derivedUserDefinedCodes(template, cells, columns.length === 0 ? before : null) : null;
    const derived = codes === null ? null : { codes };
    if (columns.length === 0 || columns.some(source => source?.loaded !== true || source.kind !== 'category' || !ArrayBuffer.isView(source.codes))) return derived;
    const grown = (field, codesOf) => {
      const sources = columns.map((source, at) => ({ names: (source._originalCategories ?? source.categories).map(String), labels: source.categories.map(categoryDisplayName), codes: codesOf(source, at) }));
      return template._operation.type === COMBINE_OPERATION ? combinedGrown(field, sources, cells) : tableColumnGrown(field, { categories: sources[0].names, codes: sources[0].codes }, cells);
    };
    const now = { ...template, ...derived };
    const kept = before === null ? now : withoutEarlier(now, blank => grown(blank, (source, at) => before[at] ?? source.codes), cells);
    return grown(kept, source => source.codes) ?? (kept === now ? derived : kept.kind === 'category' ? { codes: kept.codes } : { values: kept.values });
  }

  /**
   * The columns whose categories a table's column, or one of several
   * together, was made of (none of any other): the file's, or the person's
   * own, which stands before what was made of it and may be deleted since;
   * undefined for one that is gone.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _columnsMadeOf({ _operation: made }) {
    const fields = {};
    return (made?.sources ?? []).map(source => findField(this, source, fields)?.field);
  }

  /**
   * The codes a user-defined category made from a file's loaded column or
   * gene gives `cells` (`derivedCodes`, `cutCodes`; `before`: the values
   * these had), or null.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _derivedUserDefinedCodes(template, cells, before = null) {
    const { sourceKey, kind } = template._sourceField ?? {};
    if (typeof sourceKey !== 'string' || template._fieldSource === 'var') return null;
    const { fields = [] } = (kind === 'gene-expression' ? this.varData : this.obsData) ?? {};
    const source = fields[datasetFieldIndex(fields, sourceKey)];
    if (source === undefined || source.loaded !== true) return null;
    if (cutOf(template) !== null) return source.kind === 'continuous' && isContinuousValues(source.values) ? cutCodes(template, source, cells, before) : null;
    return source.kind === 'category' && ArrayBuffer.isView(source.codes) ? derivedCodes(template, source, cells) : null;
  }

  /**
   * Category and range highlight groups (every page) take the cells
   * `lateOf` gives for their field (`_takeIn`) that are in their category or
   * range and visible in the live view, as clicking the category or brushing
   * the range would, and let go of those only the value held before had put
   * in it. A range group with another cell outside its range was made of
   * other values than those shown now (raw ones, and normalized ones are
   * shown): it keeps the cells it has. @private
   * @this {import('../core/data-state.js').DataState}
   * @returns {number} The groups that changed
   */
  _takeInHighlightGroups(lateOf) {
    const n = this.pointCount;
    const transparency = this.categoryTransparency;
    let took = 0;
    for (const page of this.highlightPages) {
      for (const group of page.highlightedGroups) {
        if (group.type !== 'category' && group.type !== 'range') continue;
        const bound = groupField(this, group.fieldSource, group.fieldKey, group.fieldIndex);
        if (bound === null || bound.field.loaded !== true) continue;
        const { field } = bound;
        const late = lateOf(field, group.fieldSource, group);
        if (late === null) continue;
        const { cells, before } = late;
        let matches;
        let matched = null;
        if (group.type === 'category') {
          if (!ArrayBuffer.isView(field.codes) || field.codes.length !== n || field.categories?.[group.categoryIndex] !== group.categoryName) continue;
          matches = i => field.codes[i] === group.categoryIndex;
          if (before !== null) matched = i => before[i] === group.categoryIndex;
        } else {
          if (!isContinuousValues(field.values) || field.values.length !== n) continue;
          const inRange = v => v >= group.rangeMin && v <= group.rangeMax;
          matches = i => inRange(field.values[i]);
          if (before !== null) matched = i => inRange(before[i]);
          const isLate = new Uint8Array(n);
          for (let c = 0; c < cells.length; c++) isLate[cells[c]] = 1;
          if (group.cellIndices.some(i => isLate[i] === 0 && !matches(i) && !Number.isNaN(field.values[i]))) continue;
        }
        if (group.known !== undefined) {
          const now = this._cellsKnownFor(field, group.fieldSource) ?? group.known;
          group.known = Math.max(group.known, now);
        }
        if (matched !== null) {
          const gone = new Set();
          for (let c = 0; c < cells.length; c++) if (!matches(cells[c]) && matched(cells[c])) gone.add(cells[c]);
          const stay = gone.size === 0 ? group.cellIndices : group.cellIndices.filter(i => !gone.has(i));
          if (stay.length < group.cellIndices.length) {
            group.cellIndices = stay;
            group.cellCount = stay.length;
            took++;
          }
        }
        let count = 0;
        for (let c = 0; c < cells.length; c++) {
          const i = cells[c];
          if (matches(i) && transparency[i] >= POINT_VISIBILITY_THRESHOLD) count++;
        }
        if (count === 0) continue;
        const added = new Uint32Array(count);
        let at = 0;
        for (let c = 0; c < cells.length; c++) {
          const i = cells[c];
          if (matches(i) && transparency[i] >= POINT_VISIBILITY_THRESHOLD) added[at++] = i;
        }
        const merged = cellListWith(this.cellIdentity, group.cellIndices, added);
        // Every cell taken in is in it already (made on the cells open now).
        if (merged === group.cellIndices) continue;
        group.cellIndices = merged;
        group.cellCount = merged.length;
        took++;
      }
    }
    if (took > 0) {
      // A group left empty goes, as where its cells are cut.
      for (const page of this.highlightPages) {
        if (page.highlightedGroups.some(group => group.cellIndices?.length === 0)) page.highlightedGroups = page.highlightedGroups.filter(group => group.cellIndices?.length !== 0);
      }
      this._invalidateHighlightCountCache?.();
    }
    return took;
  }

  /**
   * One field's arrays as `n` cells (`resizeOpenCells`), and what was
   * derived from them made again or dropped.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _resizeFieldArrays(field, key, source, from, n, addedRows, outcome) {
    // Derived from every cell: made again when used.
    if (field.centroidsByLayout instanceof Map) field.centroidsByLayout.clear();
    if (field._normalizedLayouts instanceof Set) field._normalizedLayouts.clear();
    delete field._categoryCounts;
    delete field.outlierQuantiles;
    field._loadingPromise = null;
    field._loadingSignal = null;
    if (field.loaded !== true) return;
    const release = () => {
      for (const name of FIELD_ARRAY_KEYS) delete field[name];
      field.loaded = false;
      outcome.released.push(`${source === 'var' ? 'gene' : 'field'} ${field.key}`);
      // Its statistics are measured again when it is loaded; a range set on
      // it is not kept (it is checked against them).
      if (field._continuousStats !== undefined) {
        const stats = field._continuousStats;
        for (const [name, label] of [['_continuousFilter', 'the filter'], ['_continuousColorRange', 'the color range']]) {
          const range = field[name];
          if (range !== undefined && (range.min !== stats.min || range.max !== stats.max)) outcome.resetRanges.push(`${label} of ${field.key}`);
          delete field[name];
        }
        delete field._continuousStats;
        delete field._positiveStats;
      }
      // A category filter reads the codes this field no longer has: reset,
      // and said, never left to refuse every later visibility pass.
      if (field.kind === 'category' && hasCategoryFilter(field)) {
        withCategoriesVisible(field, true);
        withoutCategoryCellLimits(field);
        field._missingVisible = true;
        outcome.resetFilters.push(field.key);
      }
    };
    const grown = n > from;
    if (grown && addedRows === null) {
      release();
      return;
    }
    if (field.kind === 'category') {
      if (!ArrayBuffer.isView(field.codes)) {
        release();
        return;
      }
      let codes = field.codes;
      if (grown && Array.isArray(addedRows.categories)) {
        // The added cells hold labels it had not shown: its categories grow
        // by label, every one it showed kept as it was.
        codes = growFieldCategories(this, field, { categories: addedRows.categories, palette: addedRows.palette, codes }, {
          source,
          originalKey: field._originalKey || field.key,
          label: `obs field "${field.key}"`,
        });
        outcome.extended.push(field.key);
      }
      field.codes = resizedCellArray(codes, from, n, { added: grown ? addedRows.codes : null });
      // Its first cells' codes were proven in the inventory: only the added ones are checked.
      carryCategoryCodesProof(codes, field.codes, Math.min(from, n), field.categories.length);
      return;
    }
    if (!isContinuousValues(field.values)) {
      release();
      return;
    }
    // A gene's sparse form carries to its resized values (`data/column-forms.js`):
    // it stays colored and measured from its entries.
    const values = resizedCellArray(field.values, from, n, { added: grown ? addedRows.values : null });
    noteColumnForm(values, resizedForm(columnFormOf(field.values), from, n, grown ? columnFormOf(addedRows.values) : null));
    // A gene read for a part of its cells is read for no cell added past them; one read whole, for as many as its loader says.
    const read = cellsReadOf(field.values);
    if (read !== null && (!grown || read < from)) noteCellsRead(values, Math.min(read, n));
    field.values = values;
    this._carryContinuousRanges(field, n, outcome);
  }

  /**
   * A continuous field's statistics measured again over its resized values,
   * with its filter and color ranges carried (`carriedRange`); a range
   * nothing of which lies within the new values is reset, and said.
   * @this {import('../core/data-state.js').DataState}
   */
  _carryContinuousRanges(field, n, outcome) {
    if (field._continuousStats === undefined) return;
    const oldStats = field._continuousStats;
    const filter = field._continuousFilter;
    const colorRange = field._continuousColorRange;
    delete field._continuousStats;
    delete field._positiveStats;
    delete field._continuousFilter;
    delete field._continuousColorRange;
    // Measured over the resized values (the state's count is already `n`).
    const { stats } = this.ensureContinuousMetadata(field);
    for (const [name, range] of [['_continuousFilter', filter], ['_continuousColorRange', colorRange]]) {
      const carried = carriedRange(range, oldStats, stats);
      if (carried === null) {
        outcome.resetRanges.push(`${name === '_continuousFilter' ? 'the filter' : 'the color range'} of ${field.key}`);
      } else if (carried !== undefined) {
        field[name] = carried;
      }
    }
    // The carried ranges are checked against the statistics as set ones are.
    this.ensureContinuousMetadata(field);
  }

  /**
   * User-defined fields' own arrays over the open cells now, in every copy
   * (`_userDefinedFieldCopies`), from the `from` cells of the identity
   * `before`: a category's codes and a value field's values, those of cells
   * open again as they were (`carriedValues`), other added cells labeled
   * from the source column of a category made from one, else missing; a copy
   * of a field takes its source's arrays. Centroids are counted again.
   * @this {import('../core/data-state.js').DataState}
   * @private
   */
  _resizeUserDefinedFields(before, from, outcome) {
    const { pointCount: n, cellIdentity: identity } = this;
    const registry = this._userDefinedFields;
    for (const template of registry.getAllFields()) {
      if (template === null || typeof template !== 'object' || template._isPurged === true || isModalityFeature(template)) continue;
      const id = template._userDefinedId;
      const source = template._fieldSource;
      const copies = this._userDefinedFieldCopies(id, source);
      let update;
      if (template.kind === 'category' && ArrayBuffer.isView(template.codes)) {
        const { missingValue } = categoricalStorageForCodes(template.codes, `User-defined field "${template.key}"`);
        const resized = carriedValues(template.codes, missingValue, before, identity) ?? resizedCellArray(template.codes, from, n, { fill: missingValue });
        // Cells added to a category made from a file's column are labeled
        // from it (its source is resized above), as opening them would.
        const rule = cutOf(template);
        const known = rule?.known === undefined ? null : this._cellsKnownFor(this._geneOf(template), 'var');
        const late = n <= from ? null : rule?.known === undefined ? { cells: cellRange(from, n) } : cellsKnownSince(rule.known, known);
        const grown = late === null ? null : this._derivedUserDefinedColumn({ ...template, codes: resized }, late.cells);
        const codes = grown?.codes ?? resized;
        if (grown !== null && known !== null) {
          const operation = withCellsKnown(template._operation, Math.max(rule.known, known));
          for (const copy of copies) copy._operation = operation;
        }
        const { centroidsByLayout, normalizedLayouts } = registry.computeCentroidsByLayout(codes, grown?.joined?.categories ?? template.categories, this);
        if (grown?.joined) for (const copy of copies) joinCategories(copy, grown.joined);
        update = { codes, centroidsByLayout, _normalizedLayouts: normalizedLayouts };
      } else if (template.kind === 'continuous' && template._sourceField === null && isContinuousValues(template.values)) {
        const values = carriedValues(template.values, Number.NaN, before, identity) ?? resizedCellArray(template.values, from, n, { fill: Number.NaN });
        update = { values: n > from ? this._derivedUserDefinedColumn({ ...template, values }, cellRange(from, n))?.values ?? values : values };
      } else if (template.kind === 'continuous' && template._sourceField?.sourceKey) {
        // A copy shares its source's values: the source's resized ones, or
        // none until it is loaded again.
        const sourceField = (source === 'var' ? this.varData : this.obsData)?.fields?.[this.copiedFieldIndex(template)];
        update = sourceField?.loaded === true && isContinuousValues(sourceField.values)
          ? { values: sourceField.values, loaded: true }
          : { values: null, loaded: false };
      } else {
        continue;
      }
      for (const copy of copies) {
        Object.assign(copy, update);
        delete copy._categoryCounts;
        delete copy.outlierQuantiles;
        if (copy.kind === 'continuous' && copy._continuousStats !== undefined && copy.loaded !== false) {
          this._carryContinuousRanges(copy, n, outcome);
        }
      }
    }
  }
}

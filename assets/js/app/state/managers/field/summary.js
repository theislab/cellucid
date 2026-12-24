/**
 * @fileoverview DataState field summaries and per-filter counts.
 *
 * Provides:
 * - View-specific active field and filter summary accessors
 * - Fast filtered count bookkeeping for large datasets
 * - Category and continuous filter cell count helpers used by UI
 *
 * Mixed into DataState via `state/managers/field-manager.js`.
 *
 * @module state/managers/field/summary
 */

import {
  collectViewFilters,
  hasOutlierFilter,
  hasRangeFilter,
  outlierThresholdOf,
  rangeFilteredVarFields,
  visibilityResultInputs,
} from '../filter-manager.js';
import { requireOutlierQuantiles } from '../color-outliers.js';
import {
  cellVisibilityMaskWrites,
  isAllShownCellVisibilityMask,
  transparencyEpoch,
} from '../per-cell-array-ownership.js';
import { isCategoricalCodes, missingCategoryCode } from '../../../../data/categorical-storage-contract.js';
import { abortReason } from '../../../../utils/abort.js';
import { hiddenCategoryBytes, hiddenCategoryCount } from '../../../utils/category-state.js';
import { cellSampleFilterOf } from '../category-cell-sample.js';

/**
 * Resolve the filters that can hide a cell once per count: every category,
 * range (obs field or gene) and outlier filter, whatever is colored (as the
 * visibility pass applies them).
 *
 * The count loops do not walk every field for every cell and re-derive each
 * filter's state there: on a large dataset that is most of a categorical
 * field switch. A category filter that hides nothing and a continuous filter
 * spanning its whole range can never hide a cell, so they are left out.
 *
 * @param {object} owner - DataState (its `obsData`, `varData`, `pointCount`)
 * @param {(field: object) => boolean} [skip] - A filter of this field (its
 *   category visibility, or its range) left out; never its outlier filter
 * @returns {{categories: Array<{field: object, codes: ArrayLike<number>, hidden: Uint8Array}>,
 *   ranges: Array<{field: object, values: ArrayLike<number>, min: number, max: number}>,
 *   outliers: Array<{quantiles: Float32Array, threshold: number}>}}
 */
function resolveCellFilters(owner, skip = () => false) {
  const categories = [];
  const ranges = [];
  const outliers = [];
  const addRange = field => {
    if (field._filterEnabled === false || !hasRangeFilter(field)) return;
    ranges.push({
      field,
      values: field.values || [],
      min: field._continuousFilter.min,
      max: field._continuousFilter.max,
    });
  };
  const obsFields = owner.obsData?.fields || [];
  for (let index = 0; index < obsFields.length; index++) {
    const field = obsFields[index];
    if (!field || field._isDeleted === true) continue;
    if (hasOutlierFilter(field) && field._outlierFilterEnabled !== false) {
      outliers.push({
        quantiles: requireOutlierQuantiles(field.outlierQuantiles, owner.pointCount),
        threshold: outlierThresholdOf(field),
      });
    }
    if (skip(field)) continue;
    if (field.kind === 'category' && field._categoryVisible) {
      if (field._categoryFilterEnabled === false) continue;
      const shown = field._categoryVisible;
      const missingHidden = field._missingVisible === false;
      // Categories that keep only some of their cells (`category-cell-sample.js`).
      const sample = isCategoricalCodes(field.codes) ? cellSampleFilterOf(field, owner.cellIdentity) : null;
      if (missingHidden || hiddenCategoryCount(shown) > 0 || sample !== null) {
        categories.push({
          field,
          codes: field.codes || [],
          // One byte per category, 1 where hidden (made once per visibility).
          hidden: hiddenCategoryBytes(shown),
          missingCode: isCategoricalCodes(field.codes) ? missingCategoryCode(field.codes) : -1,
          missingHidden,
          sample,
        });
      }
    } else if (field.kind === 'continuous') {
      addRange(field);
    }
  }
  for (const { field } of rangeFilteredVarFields(owner.varData)) {
    if (!skip(field)) addRange(field);
  }
  return { categories, ranges, outliers };
}

/**
 * Whether a category filter keeps one cell.
 *
 * `hidden[codes[cell]] === 1` is the whole category test: a missing value, a
 * code outside the inventory, a hole or a non-integer reads `undefined` from
 * the per-code table and is never hidden, exactly as the explicit range checks
 * it replaces decided.
 */
function passesCategory(filter, cell) {
  const code = filter.codes[cell];
  if (code === filter.missingCode ? filter.missingHidden : filter.hidden[code] === 1) return false;
  const sample = filter.sample;
  return sample === null
    || code >= sample.limited.length
    || sample.limited[code] !== 1
    || (sample.bits[cell >>> 3] & (1 << (cell & 7))) !== 0;
}

function passesRange(filter, cell) {
  const value = filter.values[cell];
  return value !== null && value === value && !(value < filter.min || value > filter.max);
}

function passesOutlier(filter, cell) {
  const q = filter.quantiles[cell];
  return !(q >= 0 && q > filter.threshold);
}

/** Whether one cell survives every resolved filter. */
function cellPassesFilters(categories, ranges, outliers, cell) {
  for (let index = 0; index < categories.length; index++) if (!passesCategory(categories[index], cell)) return false;
  for (let index = 0; index < ranges.length; index++) if (!passesRange(ranges[index], cell)) return false;
  for (let index = 0; index < outliers.length; index++) if (!passesOutlier(outliers[index], cell)) return false;
  return true;
}

/**
 * A count under way of the cells that pass every filter (`all`), and of those
 * each category and range filter alone hides (`hiddenByOne`, the categories'
 * first): what lifting that filter would show, so one pass answers for every
 * filter.
 */
const startPassing = ({ categories, ranges }) => ({ all: 0, hiddenByOne: new Float64Array(categories.length + ranges.length) });

/** Add cells `[from, to)` to a count under way (`startPassing`). */
function addPassing(count, { categories, ranges, outliers }, from, to) {
  const { hiddenByOne } = count;
  let all = 0;
  for (let cell = from; cell < to; cell++) {
    let hiding = 0;
    let last = -1;
    for (let index = 0; hiding < 2 && index < categories.length; index++) {
      if (!passesCategory(categories[index], cell)) { hiding++; last = index; }
    }
    for (let index = 0; hiding < 2 && index < ranges.length; index++) {
      if (!passesRange(ranges[index], cell)) { hiding++; last = categories.length + index; }
    }
    // No row counts an outlier filter's cells: one hides the cell for every row.
    for (let index = 0; hiding < 2 && index < outliers.length; index++) {
      if (!passesOutlier(outliers[index], cell)) hiding = 2;
    }
    if (hiding === 0) all++;
    else if (hiding === 1) hiddenByOne[last]++;
  }
  count.all += all;
}

/**
 * Whether two resolved filter sets hide exactly the same cells: the same code
 * and value arrays (published field data is never written in place) with the
 * same hidden-code tables and range bounds.
 */
function sameResolvedFilters(left, right) {
  if (
    left.categories.length !== right.categories.length
    || left.ranges.length !== right.ranges.length
    || left.outliers.length !== right.outliers.length
  ) {
    return false;
  }
  for (let index = 0; index < left.outliers.length; index++) {
    const a = left.outliers[index];
    const b = right.outliers[index];
    if (a.quantiles !== b.quantiles || a.threshold !== b.threshold) return false;
  }
  for (let index = 0; index < left.categories.length; index++) {
    const a = left.categories[index];
    const b = right.categories[index];
    if (
      a.codes !== b.codes
      || a.missingHidden !== b.missingHidden
      || a.hidden.length !== b.hidden.length
      || a.sample !== b.sample
    ) {
      return false;
    }
    // One visibility array gives one table (`hiddenCategoryBytes`).
    if (a.hidden === b.hidden) continue;
    for (let code = 0; code < a.hidden.length; code++) {
      if (a.hidden[code] !== b.hidden[code]) return false;
    }
  }
  for (let index = 0; index < left.ranges.length; index++) {
    const a = left.ranges[index];
    const b = right.ranges[index];
    if (a.values !== b.values || a.min !== b.min || a.max !== b.max) return false;
  }
  return true;
}

/**
 * Per-category tallies with typed counters: a dataset-length count loop over
 * `new Array(n).fill(0)` pays a holey-elements store per cell. Published as
 * plain arrays, which is what every consumer reads.
 */
function toCountArray(counts) {
  return Array.from(counts);
}

function sumCounts(counts) {
  let sum = 0;
  for (let index = 0; index < counts.length; index++) sum += counts[index];
  return sum;
}

/**
 * Cells per category of one codes array. Published codes are never written in
 * place, so the tally is a property of the array (and the counted prefix).
 */
const CATEGORY_TOTALS = new WeakMap();

export function categoryTotals(codes, categoryCount, n) {
  const cached = CATEGORY_TOTALS.get(codes);
  if (cached !== undefined && cached.categoryCount === categoryCount && cached.n === n) {
    return cached.total;
  }
  const total = tallyVisibleByCode(codes, null, categoryCount, n);
  CATEGORY_TOTALS.set(codes, { categoryCount, n, total });
  return total;
}

/** Cells tallied between two looks at the clock (a scheduling choice). */
const TALLY_CELLS_PER_CHECK = 1 << 20;
/** The same for a count through every filter, tens of times a tally's work a cell. */
const PASSING_CELLS_PER_CHECK = 1 << 16;

/**
 * A per-category tally of `codes` under way: its counts and, for Uint8 and
 * Uint16 codes, the slot table spanning their whole dtype that the cells are
 * added to (so the loop has no branch); Uint32 codes test the inventory
 * bound per cell instead.
 *
 * @param {Uint8Array|Uint16Array|Uint32Array} codes
 * @param {number} categoryCount
 * @returns {{counts: Float64Array, slots: Uint32Array|null}}
 */
function startTally(codes, categoryCount) {
  return {
    counts: new Float64Array(categoryCount),
    slots: codes instanceof Uint32Array ? null : new Uint32Array(codes instanceof Uint8Array ? 256 : 65536),
  };
}

/**
 * Add the `weights` (0 or 1 a cell), or 1 a cell when `weights` is null, of
 * cells `[from, to)` to their category's count. Integer sums, so a tally
 * added range by range is exactly the one-pass tally.
 */
function addToTally(tally, codes, weights, categoryCount, from, to) {
  const { counts, slots } = tally;
  if (slots === null) {
    for (let i = from; i < to; i++) {
      const code = codes[i];
      if (code < categoryCount) counts[code] += weights === null ? 1 : weights[i];
    }
  } else if (weights === null) {
    for (let i = from; i < to; i++) slots[codes[i]]++;
  } else {
    for (let i = from; i < to; i++) slots[codes[i]] += weights[i];
  }
}

/** The counts of a tally, read from its slot table where it has one. */
function finishTally(tally, categoryCount) {
  const { counts, slots } = tally;
  if (slots !== null) for (let code = 0; code < categoryCount; code++) counts[code] = slots[code];
  return counts;
}

/**
 * Per-category sum of `weights` (0 or 1 a cell), or of 1 when `weights` is
 * null, over the first `n` cells, in one pass.
 */
export function tallyVisibleByCode(codes, weights, categoryCount, n) {
  const tally = startTally(codes, categoryCount);
  addToTally(tally, codes, weights, categoryCount, 0, n);
  return finishTally(tally, categoryCount);
}

/**
 * Per-category sum of `weights` (one byte a cell of `codes`, 0 or 1), or of
 * 1 when `weights` is null, over every cell of `codes` (`tallyVisibleByCode`),
 * tallied in slices of about `sliceMs` of main-thread time, yielding a
 * macrotask between them: a category field's totals ahead of its activation
 * (`prepareCategoryTotals`), and the cells of each group a view shows (the
 * PAGA graph's hollow nodes, `app/ui/modules/paga-overlay-controls.js`).
 * Integer tallies, so the slices give exactly the one-pass counts.
 *
 * @param {Uint8Array|Uint16Array|Uint32Array} codes
 * @param {Uint8Array|null} weights
 * @param {number} categoryCount
 * @param {{signal?: AbortSignal|null, sliceMs: number, yieldToMacrotask: () => Promise<void>}} options
 * @returns {Promise<Float64Array>}
 */
export async function tallyByCodeInSlices(codes, weights, categoryCount, { signal = null, sliceMs, yieldToMacrotask }) {
  if (!isCategoricalCodes(codes)) {
    throw new TypeError('A tally by category requires typed category codes.');
  }
  if (weights !== null && weights.length !== codes.length) {
    throw new RangeError('A tally by category weighs each cell of its codes once.');
  }
  if (signal?.aborted) throw abortReason(signal);
  const n = codes.length;
  const tally = startTally(codes, categoryCount);
  let from = 0;
  while (from < n) {
    const deadline = performance.now() + sliceMs;
    do {
      const to = Math.min(n, from + TALLY_CELLS_PER_CHECK);
      addToTally(tally, codes, weights, categoryCount, from, to);
      from = to;
    } while (from < n && performance.now() < deadline);
    if (from < n) {
      await yieldToMacrotask();
      if (signal?.aborted) {
        throw abortReason(signal);
      }
    }
  }
  return finishTally(tally, categoryCount);
}

/**
 * The cells per category of one codes array (the totals the category counts
 * read, `categoryTotals`) tallied in slices (`tallyByCodeInSlices`), and kept
 * like any other totals.
 *
 * @param {Uint8Array|Uint16Array|Uint32Array} codes
 * @param {number} categoryCount
 * @param {{signal?: AbortSignal|null, sliceMs: number, yieldToMacrotask: () => Promise<void>}} options
 * @returns {Promise<void>}
 */
export async function prepareCategoryTotals(codes, categoryCount, options) {
  const cached = CATEGORY_TOTALS.get(codes);
  if (cached !== undefined && cached.categoryCount === categoryCount && cached.n === codes.length) return;
  const total = await tallyByCodeInSlices(codes, null, categoryCount, options);
  CATEGORY_TOTALS.set(codes, { categoryCount, n: codes.length, total });
}

/**
 * The per-category visible counts of `codes` under `alpha` read from the
 * category totals, without a pass over the cells, when the visibility pass
 * that wrote `alpha` shows that its visibility is a function of the code
 * alone: a mask showing every cell, no range or outlier filter, and at most
 * one category filter, on these very codes. Then a category's cells are all
 * shown or all hidden. Null when that is not known.
 */
function visibleFromTotals(codes, alpha, total, categoryCount) {
  const inputs = visibilityResultInputs(alpha);
  if (
    inputs === null
    || !isAllShownCellVisibilityMask(inputs.mask)
    || cellVisibilityMaskWrites(inputs.mask) !== inputs.maskWrites
    || inputs.mask.length !== codes.length
    || inputs.continuousFilters.length !== 0
    || inputs.outlierFilters.length !== 0
    || inputs.categoryFilters.length > 1
    // A category keeping some of its cells shows only part of them.
    || inputs.sampleFilters.length !== 0
  ) {
    return null;
  }
  if (inputs.categoryFilters.length === 0) return total;
  const filter = inputs.categoryFilters[0];
  if (filter.codes !== codes) return null;
  const visible = new Float64Array(categoryCount);
  for (let code = 0; code < categoryCount; code++) {
    visible[code] = filter.visibleByCode[code] === 0 ? 0 : total[code];
  }
  return visible;
}

/**
 * Per-category counts while one outlier filter is the only other filter:
 * cells it keeps ("available") and those of them shown ("visible").
 */
function tallyOutlierCounts(codes, alpha, outliers, threshold, categoryCount, n) {
  const available = new Float64Array(categoryCount);
  const visible = new Float64Array(categoryCount);
  for (let i = 0; i < n; i++) {
    const code = codes[i];
    if (code >= categoryCount) continue;
    const q = outliers[i];
    if (q >= 0 && q > threshold) continue;
    available[code]++;
    visible[code] += alpha[i];
  }
  return { available, visible };
}

/**
 * Per-category count of cells that pass every filter but the field's own
 * category visibility, kept per field while its inputs are unchanged.
 */
function availableByCode(owner, field, codes, categoryCount, n, resolved) {
  if (!(owner._availableCountsMemos instanceof WeakMap)) {
    owner._availableCountsMemos = new WeakMap();
  }
  const memo = owner._availableCountsMemos.get(field);
  if (
    memo !== undefined
    && memo.codes === codes
    && memo.categoryCount === categoryCount
    && memo.n === n
    && sameResolvedFilters(memo.filters, resolved)
  ) {
    return memo.available;
  }
  const { categories, ranges, outliers } = resolved;
  const available = new Float64Array(categoryCount);
  for (let i = 0; i < n; i++) {
    const code = codes[i];
    if (code >= categoryCount) continue;
    if (cellPassesFilters(categories, ranges, outliers, i)) available[code]++;
  }
  owner._availableCountsMemos.set(field, {
    codes, categoryCount, n, filters: resolved, available,
  });
  return available;
}

/** Cells without a category per codes array (published codes are never written in place). */
const MISSING_TOTALS = new WeakMap();

/** How many of the first `n` cells of `codes` have no category. */
function missingTotal(codes, n) {
  const cached = MISSING_TOTALS.get(codes);
  if (cached !== undefined && cached.n === n) return cached.count;
  const missing = missingCategoryCode(codes);
  let count = 0;
  for (let i = 0; i < n; i++) if (codes[i] === missing) count++;
  MISSING_TOTALS.set(codes, { n, count });
  return count;
}

/**
 * The legend's Missing row: cells without a category, those every other
 * filter keeps ("available") and those shown ("visible").
 */
function missingCounts(codes, alpha, resolved, n) {
  const missing = missingCategoryCode(codes);
  const { categories, ranges, outliers } = resolved;
  let total = 0;
  let available = 0;
  let visible = 0;
  for (let i = 0; i < n; i++) {
    if (codes[i] !== missing) continue;
    total++;
    if (cellPassesFilters(categories, ranges, outliers, i)) available++;
    visible += alpha[i];
  }
  return { total, available, visible };
}

const COUNT_MEMO_OWNERS = Object.freeze([
  '_categoryCountsMemos',
  '_availableCountsMemos',
]);

/**
 * Give a copy of a categorical field the count answers its original holds. A memo names
 * every array and table it was counted from, so it stays exact for the copy
 * for as long as those are the copy's inputs too (a kept view starts out
 * sharing its source view's transparency).
 *
 * @param {object} owner - DataState.
 * @param {object} from - The original field.
 * @param {object} to - Its copy.
 */
export function carryFieldCountMemos(owner, from, to) {
  for (const key of COUNT_MEMO_OWNERS) {
    const memos = owner[key];
    if (!(memos instanceof WeakMap)) continue;
    const memo = memos.get(from);
    if (memo !== undefined) memos.set(to, memo);
  }
}

/**
 * The counts of the filters' rows as last answered, by the view's list of
 * obs fields: a view shown again asks no pass over the cells while its
 * filters are what they were.
 * @type {WeakMap<object, {filters: object, n: number, count: {all: number, hiddenByOne: Float64Array}}>}
 */
const FILTER_COUNTS = new WeakMap();

/** Give a view's copied list of obs fields the rows' counts of the list it is copied from. */
export function carryFilterCounts(from, to) {
  const answered = FILTER_COUNTS.get(from);
  if (answered !== undefined) FILTER_COUNTS.set(to, answered);
}

/** The count of the cells exactly these filters keep, when it was made; else null. */
function answeredFilterCount(owner, filters) {
  const answered = FILTER_COUNTS.get(owner.obsData);
  return answered !== undefined && answered.n === owner.pointCount && sameResolvedFilters(answered.filters, filters) ? answered.count : null;
}

export class FieldSummaryMethods {
  /**
   * Get the active field for a specific view (without switching to it).
   * Returns null if viewId is invalid or has no active field.
   * @this {import('../../core/data-state.js').DataState}
   */
  getFieldForView(viewId) {
    const key = String(viewId || 'live');
    if (key === String(this.activeViewId)) {
      return this.getActiveField();
    }
    const ctx = this.viewContexts.get(key);
    if (!ctx) return null;
    const source = ctx.activeFieldSource;
    if (source === 'var') {
      const varFields = ctx.varData?.fields || [];
      const idx = ctx.activeVarFieldIndex ?? -1;
      return idx >= 0 ? varFields[idx] : null;
    }
    const obsFields = ctx.obsData?.fields || [];
    const idx = ctx.activeFieldIndex ?? -1;
    return idx >= 0 ? obsFields[idx] : null;
  }

  /**
   * The centroids of one view (without switching to it): their positions,
   * colors and label entries. The state's own buffers are the focused view's
   * alone; every other view, the live one too, keeps its own in its context.
   * @this {import('../../core/data-state.js').DataState}
   * @param {string} viewId
   * @returns {{positions: Float32Array|null, colors: Uint8Array|null, labels: Array<object>}|null} null: no such view
   */
  getCentroidsForView(viewId) {
    const key = String(viewId);
    const owner = key === String(this.activeViewId) ? this : this.viewContexts.get(key);
    if (!owner) return null;
    return { positions: owner.centroidPositions ?? null, colors: owner.centroidColors ?? null, labels: owner.centroidLabels ?? [] };
  }

  /**
   * The restrictions in force in one view (without switching to it), as
   * figure-export provenance records them. Active and stored views go through
   * the same structured definition; a disabled filter hides nothing, so it is
   * not a restriction and is left out.
   * @this {import('../../core/data-state.js').DataState}
   */
  getFilterSummaryForView(viewId) {
    const key = String(viewId || 'live');
    const view = key === String(this.activeViewId)
      ? this
      : this.viewContexts.get(key);
    if (!view) return [];
    const lines = collectViewFilters(view, { geneSampled: field => this.geneSampleOfField(field) !== null, geneValues: field => this.valuesShownOf(field) })
      .filter((filter) => filter.enabled)
      .map((filter) => filter.text);
    return lines.length > 0 ? lines : ['No filters active'];
  }

  /** @this {import('../../core/data-state.js').DataState} */
  getFilteredCount() {
    return this.filteredCount || { shown: this.pointCount, total: this.pointCount };
  }

  /**
   * The cells one view shows, every filter applied, of the open cells
   * (without switching to it): the focused view's count, or the one a kept
   * view was last drawn with. What `views.state` says of each view.
   * @this {import('../../core/data-state.js').DataState}
   * @returns {{shown: number, total: number}}
   */
  getFilteredCountForView(viewId) {
    const key = String(viewId || 'live');
    if (key === String(this.activeViewId)) return this.getFilteredCount();
    const counted = this.viewContexts.get(key)?.filteredCount;
    return counted ? { shown: counted.shown, total: counted.total } : { shown: this.pointCount, total: this.pointCount };
  }

  /** @this {import('../../core/data-state.js').DataState} */
  computeCategoryCountsForField(field) {
    if (!field || field.kind !== 'category') return null;
    const categories = field.categories || [];
    const codes = field.codes || [];
    const categoryCount = categories.length;
    const alpha = this.categoryTransparency || [];
    const n = Math.min(this.pointCount, codes.length);
    // "Available" respects every other filter (its own outlier filter too)
    // but ignores this field's own category visibility.
    const resolved = resolveCellFilters(this, candidate => candidate === field);
    const { categories: categoryFilters, ranges, outliers } = resolved;

    // One visibility change asks for the same counts more than once (the
    // centroid/legend refresh inside computeGlobalVisibility, then the Active
    // filters row of each field). Each is a dataset-length pass, so an
    // unchanged question returns the counts it already answered, per field.
    // Every input is compared exactly: the code and transparency arrays by
    // identity plus the transparency write epoch, the outlier quantiles and
    // threshold, and every resolved filter's arrays, tables and bounds.
    const epoch = transparencyEpoch(this);
    if (!(this._categoryCountsMemos instanceof WeakMap)) {
      this._categoryCountsMemos = new WeakMap();
    }
    const memo = this._categoryCountsMemos.get(field);
    if (
      memo !== undefined
      && memo.codes === codes
      && memo.categoryCount === categoryCount
      && memo.n === n
      && memo.alpha === alpha
      && memo.epoch === epoch
      && sameResolvedFilters(memo.filters, resolved)
    ) {
      return memo.counts;
    }

    let total;
    let available;
    let visible;
    // The cells without a category: the legend's Missing row.
    let missing = { total: 0, available: 0, visible: 0 };
    if (n === 0) {
      total = new Float64Array(categoryCount);
      available = total;
      visible = total;
    } else {
      if (!isCategoricalCodes(codes) || !(alpha instanceof Uint8Array) || alpha.length < n) {
        throw new TypeError(
          'Category counts require typed category codes and the exact point transparency.'
        );
      }
      // The totals are a property of the codes. "Available" depends on every
      // filter but this field's own categories, so it is reused while those
      // stay as they are (a legend click on this field changes only
      // "visible"). "Visible" is each cell's 0-or-1 visibility added to its
      // code's slot, one branch-free pass.
      total = categoryTotals(codes, categoryCount, n);
      if (categoryFilters.length === 0 && ranges.length === 0 && outliers.length === 0) {
        available = total;
        visible = (n === codes.length && alpha.length === n
          ? visibleFromTotals(codes, alpha, total, categoryCount)
          : null) ?? tallyVisibleByCode(codes, alpha, categoryCount, n);
      } else if (categoryFilters.length === 0 && ranges.length === 0 && outliers.length === 1) {
        // One outlier slider alone: both tallies in one pass.
        ({ available, visible } = tallyOutlierCounts(
          codes, alpha, outliers[0].quantiles, outliers[0].threshold, categoryCount, n
        ));
      } else {
        available = availableByCode(this, field, codes, categoryCount, n, resolved);
        // The transparency holds every filter, outliers included.
        visible = tallyVisibleByCode(codes, alpha, categoryCount, n);
      }
      if (missingTotal(codes, n) > 0) missing = missingCounts(codes, alpha, resolved, n);
    }
    const counts = {
      total: toCountArray(total),
      available: toCountArray(available),
      availableTotal: sumCounts(available) + missing.available,
      visible: toCountArray(visible),
      visibleTotal: sumCounts(visible) + missing.visible,
      missing,
    };
    this._categoryCountsMemos.set(field, {
      codes,
      categoryCount,
      n,
      alpha,
      epoch,
      filters: resolved,
      counts,
    });
    return counts;
  }

  /**
   * How many cells one filter's row says: those that pass every filter
   * (`visible`), of those that pass every other filter (`available`). A
   * category's row counts as visible the cells the view shows, one hidden by
   * hand left out; a range's row, the cells its range and the others keep.
   *
   * A row is drawn at each move of a slider, so no pass is made over the
   * cells for `available`: it is null where only a pass tells it, until that
   * is counted (`countFilterCells`). `visible` is the count the visibility
   * was written with; a range's row takes the pass here only where some cell
   * is hidden by hand or a gene is read for a sample of the cells.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {{type: string, source: string, fieldIndex: number}|null} filter - A row of `getActiveFiltersStructured`
   * @returns {{available: number|null, visible: number}|null} Null for a row with no counts
   */
  getFilterCellCounts(filter) {
    if (!filter || (filter.type !== 'category' && filter.type !== 'continuous')) return null;
    const field = (filter.source === 'var' ? this.varData : this.obsData)?.fields?.[filter.fieldIndex];
    if (!field || field.kind !== filter.type || (filter.type === 'category' && !isCategoricalCodes(field.codes))) return null;
    const n = this.pointCount;
    const filters = resolveCellFilters(this);
    const { shown } = this.getFilteredCount();
    const at = [...filters.categories, ...filters.ranges].findIndex(entry => entry.field === field);
    let count = answeredFilterCount(this, filters);
    if (count === null) {
      const others = filters.categories.length + filters.ranges.length + filters.outliers.length - (at === -1 ? 0 : 1);
      const written = filter.type === 'category'
        || (isAllShownCellVisibilityMask(this.cellVisibilityMask) && (this.getGeneSample?.() ?? null) === null);
      if (written) return { available: others === 0 ? n : null, visible: shown };
      count = startPassing(filters);
      addPassing(count, filters, 0, n);
      FILTER_COUNTS.set(this.obsData, { filters, n, count });
    }
    // A filter switched off hides nothing: every cell the others keep passes.
    return { available: count.all + (at === -1 ? 0 : count.hiddenByOne[at]), visible: filter.type === 'category' ? shown : count.all };
  }

  /**
   * Count, for every filter's row, the cells the other filters keep
   * (`getFilterCellCounts`' `available`), in slices of about `sliceMs` of
   * main-thread time with a macrotask between them. The answer is kept for
   * the filters it was counted for, so one that changed meanwhile is never
   * given it. Nothing is kept when `signal` is aborted.
   *
   * @this {import('../../core/data-state.js').DataState}
   * @param {{signal: AbortSignal, sliceMs: number, yieldToMacrotask: () => Promise<void>}} options
   * @returns {Promise<void>}
   */
  async countFilterCells({ signal, sliceMs, yieldToMacrotask }) {
    const filters = resolveCellFilters(this);
    const inventory = this.obsData;
    const n = this.pointCount;
    if (answeredFilterCount(this, filters) !== null) return;
    const count = startPassing(filters);
    for (let from = 0; from < n;) {
      const deadline = performance.now() + sliceMs;
      do {
        const to = Math.min(n, from + PASSING_CELLS_PER_CHECK);
        addPassing(count, filters, from, to);
        from = to;
      } while (from < n && performance.now() < deadline);
      if (from < n) await yieldToMacrotask();
      if (signal.aborted) return;
    }
    FILTER_COUNTS.set(inventory, { filters, n, count });
  }

  /** @this {import('../../core/data-state.js').DataState} */
  _applyCategoryCountsToCentroids(field, counts) {
    if (!field || field.kind !== 'category') return false;
    const centroids = this._getCentroidsForActiveLayout(field);
    if (centroids.length === 0 || !this.centroidColors) return false;
    const categories = field.categories || [];
    const visibleCounts = counts?.visible || [];
    // The centroid list holds only the categories with cells, so a centroid
    // finds its category by identity, as `buildCentroidsForField` does, never
    // by its position in the list.
    const catIndexByName = new Map();
    categories.forEach((cat, idx) => catIndexByName.set(cat, idx));
    let changed = false;
    for (let i = 0; i < centroids.length; i++) {
      const c = centroids[i];
      const idx = catIndexByName.get(c.category);
      const count = idx != null ? (visibleCounts[idx] || 0) : 0;
      const alpha = count > 0 ? 255 : 0; // uint8 alpha
      const alphaIdx = i * 4 + 3; // alpha is 4th component in RGBA
      if (this.centroidColors[alphaIdx] !== alpha) {
        this.centroidColors[alphaIdx] = alpha;
        changed = true;
      }
      if (this.centroidLabels[i]) {
        this.centroidLabels[i].alpha = alpha / 255; // keep float for label logic
      }
      if (this.centroidLabels[i]?.el) {
        const shouldShow = alpha > 0;
        const prevShow = this.centroidLabels[i].el.style.display !== 'none';
        if (prevShow !== shouldShow) {
          this.centroidLabels[i].el.style.display = shouldShow ? 'block' : 'none';
          changed = true;
        }
      }
    }
    return changed;
  }
}

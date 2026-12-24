/**
 * @fileoverview The values a page's cells have of a field or a gene, each at
 * its cell: gathered from what every open cell holds (a field's codes or
 * values, a gene's column or its entries) at the page's cells
 * (`shared/run-cells.js` says which those are), in their order.
 *
 * A page's cells are checked once against what they are read from
 * (`requireIndicesWithin`): a page's list is shared by every variable read
 * for it, so fifty genes of a signature check it once. Every gather hands the
 * event loop back between slices of a large page (`pause`).
 *
 * **The code fingerprint of every analysis that reads pages covers this
 * module** (`scripts/kept-code-fingerprints.mjs`): keep here only what decides
 * which value a cell of a page has.
 *
 * Pure (importable in Node).
 *
 * @module analysis/data/page-values
 */

import { isCategoricalCodes, missingCategoryCode } from '../../../data/categorical-storage-contract.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { sameKind } from '../../../utils/large-arrays.js';
import { ContractError } from '../../../utils/errors.js';
import { adoptCategoryCounts, categoryCounts } from '../shared/category-counts.js';

/** The cells one slice of a gather takes: where the thread may be handed back. */
const SLICE = 0x10000;

/**
 * @typedef {Object} GatherHow
 * @property {string} key - What is read, as an error names it
 * @property {() => (Promise<void>|undefined)} pause - Asked between slices: what to wait for, undefined to go on
 */

/**
 * A page's values of a gene read as its entries (`SparseColumn`: `indices`
 * ascending, every other cell zero), at the page's cells `from` to `to`: the
 * values the gene's dense column holds there, bit for bit, so nothing as long
 * as every open cell is made.
 *
 * A page's cells ascend too, so each is found by galloping forward from
 * where the one before it was found: a merge walk (O(cells + entries)) when
 * the page is dense in the entries, a binary search per cell (O(cells ·
 * log entries)) when it is sparse, and never worse than either. A cell
 * below the one before it starts again from the first entry.
 *
 * @param {{length: number, indices: ArrayLike<number>, values: Float32Array}} column
 * @param {ArrayLike<number>} cellIndices
 * @param {Float32Array} out
 * @param {number} from
 * @param {number} to
 * @param {number} cursor - Where the entries were left (`0` to start)
 * @returns {number} Where the entries are left, for the next slice
 */
function gatherEntries(column, cellIndices, out, from, to, cursor) {
  const { indices, values } = column;
  const entries = indices.length;
  let previous = from > 0 ? cellIndices[from - 1] : -1;
  for (let i = from; i < to; i++) {
    const cell = cellIndices[i];
    if (cell < previous) cursor = 0;
    previous = cell;
    let low = cursor;
    if (low < entries && indices[low] < cell) {
      // Gallop: double the step until an entry at or past the cell, then
      // search the last step's span.
      let step = 1;
      let high = low + 1;
      while (high < entries && indices[high] < cell) {
        low = high;
        step *= 2;
        high = low + step;
      }
      if (high > entries) high = entries;
      low += 1;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (indices[middle] < cell) low = middle + 1;
        else high = middle;
      }
    }
    cursor = low;
    out[i] = low < entries && indices[low] === cell ? values[low] : 0;
  }
  return cursor;
}

/**
 * Index sets already checked against a field length: an index array and the
 * largest length it was found inside.
 * @type {WeakMap<ArrayLike<number>, number>}
 */
const indicesCheckedWithin = new WeakMap();

/**
 * Throw unless every index is a non-negative integer below `length`; an
 * index set checked once is not walked again for a field at least as long.
 *
 * @param {ArrayLike<number>} indices
 * @param {number} length
 * @param {string} variableKey
 */
function requireIndicesWithin(indices, length, variableKey) {
  const checked = indicesCheckedWithin.get(indices);
  if (checked !== undefined && checked <= length) return;
  for (let i = 0; i < indices.length; i++) {
    const idx = indices[i];
    if (!Number.isSafeInteger(idx) || idx < 0 || idx >= length) {
      throw Object.assign(new RangeError(
        `Cell index ${String(idx)} is outside field "${variableKey}" length ${length}`
      ), { code: 'analysis-cell-outside-field' });
    }
  }
  if (typeof indices === 'object' && indices !== null) indicesCheckedWithin.set(indices, length);
}

/**
 * A page's values of a gene read as its entries (`SparseColumn`), at its
 * cells: what the gene's dense column holds there.
 *
 * @param {{length: number, indices: ArrayLike<number>, values: Float32Array}} column
 * @param {ArrayLike<number>} cells
 * @param {GatherHow} how
 * @returns {Promise<Float32Array>}
 */
export async function gatherGene(column, cells, { key, pause }) {
  requireIndicesWithin(cells, column.length, key);
  const values = new Float32Array(cells.length);
  let cursor = 0;
  for (let from = 0; from < cells.length; from += SLICE) {
    cursor = gatherEntries(column, cells, values, from, Math.min(cells.length, from + SLICE), cursor);
    const pending = pause();
    if (pending !== undefined) await pending;
  }
  return values;
}

/**
 * A page's values of a continuous field held in a typed array, in its own
 * element type, so each is exactly the number the field holds.
 *
 * @template {Float32Array|Float64Array} T
 * @param {T} held
 * @param {ArrayLike<number>} cells
 * @param {GatherHow} how
 * @returns {Promise<T>}
 */
export async function gatherValues(held, cells, { key, pause }) {
  requireIndicesWithin(cells, held.length, key);
  const values = sameKind(held, cells.length);
  for (let from = 0; from < cells.length; from += SLICE) {
    const to = Math.min(cells.length, from + SLICE);
    for (let i = from; i < to; i++) values[i] = held[cells[i]];
    const pending = pause();
    if (pending !== undefined) await pending;
  }
  return values;
}

/**
 * A page's codes of a categorical field, at the field's own width, counted
 * by code as they are gathered: the label counts are adopted for them
 * (`shared/category-counts.js`), so no reader walks the cells again.
 *
 * @template {Uint8Array|Uint16Array|Uint32Array} T
 * @param {T} held
 * @param {ReadonlyArray<string>} categories
 * @param {ArrayLike<number>} cells
 * @param {GatherHow} how
 * @returns {Promise<T>}
 */
export async function gatherCodes(held, categories, cells, { key, pause }) {
  requireIndicesWithin(cells, held.length, key);
  const values = sameKind(held, cells.length);
  const missing = missingCategoryCode(held);
  const categoryCount = categories.length;
  const codeCounts = new Float64Array(categoryCount + 1);
  const codesInOrder = [];
  for (let from = 0; from < cells.length; from += SLICE) {
    const to = Math.min(cells.length, from + SLICE);
    for (let i = from; i < to; i++) {
      const code = held[cells[i]];
      values[i] = code;
      if (code === missing) {
        if (codeCounts[categoryCount]++ === 0) codesInOrder.push(categoryCount);
      } else if (code >= categoryCount) {
        throw Object.assign(new RangeError(
          `Category code ${code} for "${key}" is outside ` +
          `${formatCountOf(categoryCount, 'category', 'categories')}`
        ), { code: 'analysis-code-outside-categories' });
      } else if (codeCounts[code]++ === 0) {
        codesInOrder.push(code);
      }
    }
    const pending = pause();
    if (pending !== undefined) await pending;
  }
  const counts = new Map();
  for (const code of codesInOrder) counts.set(code === categoryCount ? null : categories[code], codeCounts[code]);
  adoptCategoryCounts(values, counts);
  return values;
}

/**
 * A page's values of a continuous field held in a plain array, value by
 * value. NaN is the missing value: it stays in place, so values remain
 * aligned with the page's cells (a correlation pairs two variables by cell),
 * and every statistic drops it per variable.
 *
 * @param {ReadonlyArray<number>} held
 * @param {ArrayLike<number>} cells
 * @param {GatherHow} how
 * @returns {Promise<number[]>}
 */
export async function gatherListed(held, cells, { key, pause }) {
  requireIndicesWithin(cells, held.length, key);
  const values = [];
  for (let i = 0; i < cells.length; i++) {
    if ((i & 0xffff) === 0xffff) {
      const pending = pause();
      if (pending !== undefined) await pending;
    }
    const value = held[cells[i]];
    if (typeof value !== 'number') {
      throw new ContractError('analysis-value-type', `Continuous value at cell ${cells[i]} for "${key}" must be a number`);
    }
    values.push(value);
  }
  return values;
}

/**
 * Drop cells whose category is missing (the page's `missingCode`) from
 * single-variable categorical page data, keeping `values`, `cellIndices` and
 * `cellCount` aligned. Missing values are excluded per variable: counts,
 * percentages and the categorical tests are computed over the cells that have
 * a category. A page with no missing cell is returned unchanged.
 *
 * @param {Array<{values: Uint8Array|Uint16Array|Uint32Array, categories: string[], missingCode: number, cellIndices: ArrayLike<number>, cellCount: number}>} pageData
 * @returns {Array<Object>}
 */
export function excludeMissingCategoricalValues(pageData) {
  if (!Array.isArray(pageData)) {
    throw new ContractError('analysis-page-data-list', 'Categorical page data must be an array');
  }
  return pageData.map((page, pageIndex) => {
    if (
      page === null
      || typeof page !== 'object'
      || !isCategoricalCodes(page.values)
      || !Array.isArray(page.categories)
      || !Number.isSafeInteger(page.missingCode)
      || page.cellIndices === null
      || typeof page.cellIndices !== 'object'
      || page.cellIndices.length !== page.values.length
    ) {
      throw new ContractError('analysis-page-data',
        `Categorical page ${pageIndex + 1} requires aligned codes, categories, ` +
        'missingCode and cellIndices'
      );
    }
    const counts = categoryCounts(page.values);
    const missing = counts.get(null) ?? 0;
    if (missing === 0) return page;
    const kept = page.values.length - missing;
    const values = sameKind(page.values, kept);
    const cellIndices = new Uint32Array(kept);
    let write = 0;
    for (let index = 0; index < page.values.length; index++) {
      const code = page.values[index];
      if (code === page.missingCode) continue;
      values[write] = code;
      cellIndices[write] = page.cellIndices[index];
      write++;
    }
    // The same counts without the missing label, in the same order.
    const keptCounts = new Map(counts);
    keptCounts.delete(null);
    adoptCategoryCounts(values, keptCounts);
    return {
      ...page,
      values,
      cellIndices,
      cellCount: kept
    };
  });
}

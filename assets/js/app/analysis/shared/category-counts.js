/**
 * Category counts per page-values array.
 *
 * A categorical page's values are one category label per cell. Every
 * categorical consumer — bar, pie and heatmap plots, the summary table, the
 * chi-squared and Fisher tests, CSV export — reads how often each label occurs,
 * in first-occurrence order, and walking millions of labels through a `Map`
 * takes main-thread time each time it is done (measured:
 * 37_decisions_analysis.md). The data layer
 * already visits every cell when it builds the values, so it counts them there
 * (by code, which costs one array increment) and adopts the counts for the
 * array it publishes; anything else is counted once and kept.
 *
 * Page-data arrays are never edited once published, and the map holds them
 * weakly. The returned map is shared: callers read it and never modify it.
 *
 * @module shared/category-counts
 */

import { finishSteps } from './concurrency-utils.js';

/** @type {WeakMap<ArrayLike<unknown>, Map<unknown, number>>} */
const countsByValues = new WeakMap();

/** Values one step of a count covers: where the thread may be handed back. */
const COUNT_STEP = 16384;

/**
 * `categoryCounts` as steps (`concurrency-utils.js` `Steps`), for a count
 * made in slices before a draw: the counts kept when done.
 *
 * @param {ArrayLike<unknown>} values
 * @returns {import('./concurrency-utils.js').Steps<Map<unknown, number>>}
 */
export function* categoryCountsSteps(values) {
  let counts = countsByValues.get(values);
  if (counts !== undefined) return counts;
  counts = new Map();
  for (let from = 0; from < values.length; from += COUNT_STEP) {
    const to = Math.min(values.length, from + COUNT_STEP);
    for (let i = from; i < to; i++) {
      const value = values[i];
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    if (to < values.length) yield;
  }
  countsByValues.set(values, counts);
  return counts;
}

/**
 * How often each value occurs in `values`, in first-occurrence order (the order
 * a `Map` filled value by value has).
 *
 * @param {ArrayLike<unknown>} values
 * @returns {Map<unknown, number>}
 */
export function categoryCounts(values) {
  return countsByValues.get(values) ?? finishSteps(categoryCountsSteps(values));
}

/**
 * Whether the counts of `values` are kept (counted, or adopted from their
 * producer).
 *
 * @param {ArrayLike<unknown>} values
 */
export function hasCategoryCounts(values) {
  return countsByValues.has(values);
}

/**
 * Record the counts of a values array its producer has already taken. They
 * must be exactly what `categoryCounts` would compute: every value of the
 * array, in first-occurrence order.
 *
 * @param {ArrayLike<unknown>} values
 * @param {Map<unknown, number>} counts
 */
export function adoptCategoryCounts(values, counts) {
  if (!(counts instanceof Map)) {
    throw new TypeError('Adopted category counts must be a Map');
  }
  countsByValues.set(values, counts);
}

/**
 * The value a page holds for its `index`-th cell: a categorical page's label
 * (its codes decoded through `categories`, null for `missingCode`), or the
 * value itself.
 *
 * @param {{values: ArrayLike<unknown>, categories?: string[], missingCode?: number}} page
 * @param {number} index
 * @returns {unknown}
 */
export function pageValueAt(page, index) {
  const value = page.values[index];
  if (!Array.isArray(page.categories)) return value;
  return value === page.missingCode ? null : page.categories[value];
}

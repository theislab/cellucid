/**
 * The key of a plot whose marks are colored by the categories of a field:
 * each category's value, name and color as the field's legend shows them in
 * the view in focus. `DataLayer.categoryKeyOf` makes it when an analysis
 * runs, and again when the field's order or colors change, and the
 * pages it draws carry it (`categoryKey`), so the result, a session, a figure
 * and a picture of the plot all have the colors it is drawn in; a computed
 * result's details make it from the field itself
 * (`../shared/field-category-key.js`), as `categoryKeyOf` does. A plot
 * draws a category's marks in the key's color and names them by the key's
 * name, in the key's order: an analysis shows a category as the views and
 * the legend do (a color a person gave it, a palette they chose), never in
 * a palette of its own (developer doc 37).
 *
 * @module plots/category-key
 */

import { ContractError } from '../../../utils/errors.js';

/** @typedef {import('../data/data-layer.js').CategoryKey} CategoryKey */

/**
 * One plot's key, from the pages it draws: by value, in the key's order. A
 * page colored by a category carries the key of its plot; two pages of one
 * plot never name or color a value two ways.
 *
 * @param {Array<{pageName?: string, categoryKey?: CategoryKey}>} pages - The pages colored by a category
 * @returns {Map<string|null, {name: string, color: string}>}
 */
export function plotCategoryKey(pages) {
  /** @type {Map<string|null, {name: string, color: string}>} */
  const key = new Map();
  for (const page of pages) {
    const entries = page.categoryKey;
    if (!Array.isArray(entries)) {
      throw new ContractError('category-key-missing', `Page "${page.pageName ?? ''}" is colored by a category and carries no key of its colors (categoryKey)`);
    }
    for (const entry of entries) {
      if ((entry?.value !== null && typeof entry?.value !== 'string') || typeof entry.name !== 'string' || typeof entry.color !== 'string' || entry.color === '') {
        throw new ContractError('category-key-entry', 'A category key entry is {value: text or null, name: text, color: CSS}');
      }
      const known = key.get(entry.value);
      if (known === undefined) key.set(entry.value, { name: entry.name, color: entry.color });
      else if (known.name !== entry.name || known.color !== entry.color) {
        throw new ContractError('category-key-two-ways', `Two pages of one plot show category ${JSON.stringify(entry.value)} two ways`);
      }
    }
  }
  return key;
}

/**
 * The key's entry of a category value (`null`: the cells without one), as a
 * plot's values hold it.
 *
 * @param {Map<string|null, {name: string, color: string}>} key
 * @param {unknown} value
 * @returns {{name: string, color: string}}
 */
export function keyEntryOf(key, value) {
  const entry = key.get(value === null || value === undefined ? null : String(value));
  if (entry === undefined) throw Object.assign(new RangeError(`The plot's key has no category ${JSON.stringify(value ?? null)}`), { code: 'category-key-unknown' });
  return entry;
}

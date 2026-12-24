/**
 * @fileoverview The key of a plot colored by a field's categories, from the
 * field: each category's name and color as its legend shows them now. Who
 * draws a plot keeps the key with it (`plots/category-key.js`).
 *
 * @module analysis/shared/field-category-key
 */

import { NEUTRAL_GRAY_UINT8 } from '../../../rendering/neutral-gray.js';
import { MISSING_LABEL, categoryDisplayName } from '../../actions/targets/names.js';
import { categoryOrderOf } from '../../utils/category-order.js';
import { fieldCategoryCss } from '../../utils/category-state.js';

/** @typedef {import('../data/data-layer.js').CategoryKey} CategoryKey */

/**
 * The key of a plot whose marks are colored by the categorical field
 * `field`: each of `values` (its category labels, `null` for a cell without
 * one) as the field's legend shows it, its name (`categoryDisplayName`) and
 * its color (`fieldCategoryCss`: the one a person gave it, a chosen
 * palette's, else the one it opens with), in the legend's order, the cells
 * without a category last as its Missing row, in the gray they are drawn in.
 *
 * @param {{categories: ReadonlyArray<unknown>, _categoryColors?: Uint8Array, palette?: any}} field
 * @param {string} name - What the field is called, which a refusal says
 * @param {Iterable<unknown>} values
 * @returns {CategoryKey}
 */
export function categoryKeyOfField(field, name, values) {
  const wanted = new Set();
  let missing = false;
  for (const value of values) {
    if (value === null) missing = true;
    else wanted.add(String(value));
  }
  /** @type {CategoryKey} */
  const key = [];
  categoryOrderOf(field).forEach(index => {
    const category = field.categories[index];
    const value = String(category);
    if (!wanted.delete(value)) return;
    key.push({ value, name: categoryDisplayName(category), color: fieldCategoryCss(field, index) });
  });
  if (wanted.size > 0) {
    throw Object.assign(new RangeError(`"${name}" has no category ${JSON.stringify([...wanted][0])}`), { code: 'analysis-color-category' });
  }
  if (missing) key.push({ value: null, name: MISSING_LABEL, color: `rgb(${NEUTRAL_GRAY_UINT8},${NEUTRAL_GRAY_UINT8},${NEUTRAL_GRAY_UINT8})` });
  return key;
}

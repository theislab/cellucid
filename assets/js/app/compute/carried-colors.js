/**
 * @fileoverview The colors a labeling keeps from the field it was made
 * from: a computed labeling whose categories hold those of a field it read
 * (its method's output `carries`: a refinement keeps every category it did
 * not split) shows each such category, in every view, in the color that
 * view showed it in, and each of its other categories in the category
 * sequence's color of its place where that can be told apart from the
 * colors kept and given before it, else the next one that can
 * (`data/distinct-colors.js`), as a field made from another carries its
 * palette (`overlay-internals.js` `carriedPalette`).
 *
 * The colors are read before the result is mounted (`shownCategoryColors`,
 * in `computed-data.js` `land`), since the field read may be the very column
 * the result replaces (`leiden_R` refined again), and given once it is
 * (`carryCategoryColors`, in `landing.js` `lands`). They are the `colors`
 * domain's, which every computation's step touches: Undo takes them back
 * with the result, and a session, a copy and a replay hold them as any
 * category color.
 *
 * @module app/compute/carried-colors
 */

import { inEachView, viewOwner } from '../state/domains/view-list.js';
import { defaultCategoryColors } from '../utils/category-state.js';
import { fillDistinctColors } from '../../data/distinct-colors.js';

/**
 * By view, the colors a view shows the categories of a field in: each
 * category's label and its color as bytes.
 *
 * @typedef {Map<string, Map<string, [number, number, number]>>} ShownColors
 */

/** Whether `field` is the categorical obs column `key` of the dataset, as the page lists it. */
const isColumn = (field, key) => field !== null && field.kind === 'category' && (field._originalKey || field.key) === key
  && field._isUserDefined !== true && field._isDeleted !== true;

/** The categorical obs field `key` of a view, or null. */
const categoricalOf = (owner, key) => (owner.obsData?.fields ?? []).find(field => isColumn(field, key)) ?? null;

/** Whether a field's categories are known (it was read, or its descriptor names them). */
const knowsCategories = field => Array.isArray(field.categories);

/**
 * By view, the colors each view shows the categories of the obs column
 * `key` in: its own where the view made them (`_categoryColors`), else the
 * field's opening colors (its file's palette, else Cellucid's sequence by
 * place), the same in every view. Empty where no view knows its categories.
 *
 * @param {object} state - The page's data state
 * @param {string} key - The obs key as the page lists it
 * @returns {ShownColors}
 */
export function shownCategoryColors(state, key) {
  /** @type {ShownColors} */
  const out = new Map();
  const fields = [...state.viewContexts.keys()].map(viewId => [viewId, categoricalOf(viewOwner(state, viewId), key)]).filter(([, field]) => field !== null);
  const known = fields.map(([, field]) => field).find(knowsCategories);
  if (known === undefined) return out;
  const opening = defaultCategoryColors(known);
  for (const [viewId, field] of fields) {
    const own = field._categoryColors;
    const made = own instanceof Uint8Array && knowsCategories(field) && own.length === field.categories.length * 3;
    const [categories, bytes] = made ? [field.categories, own] : [known.categories, opening];
    out.set(viewId, new Map(categories.map((label, at) => [String(label), [bytes[3 * at], bytes[3 * at + 1], bytes[3 * at + 2]]])));
  }
  return out;
}

/**
 * The colors of a labeling's categories that carry a field's (module
 * overview): each category the field has keeps its color, each other one
 * takes its place's color in the sequence where distinct from those before
 * it. Channels from 0 to 1.
 *
 * @param {ReadonlyArray<unknown>} categories - The labeling's, in order
 * @param {Map<string, [number, number, number]>} kept - The field's, by label, as bytes
 * @returns {Array<[number, number, number]>}
 */
function carriedCategoryColors(categories, kept) {
  return fillDistinctColors(categories.map(label => {
    const bytes = kept.get(String(label));
    return bytes === undefined ? null : /** @type {[number, number, number]} */ ([bytes[0] / 255, bytes[1] / 255, bytes[2] / 255]);
  }));
}

/**
 * Give the categorical obs column `key`, just landed, in each view `shown`
 * names, the colors it carries of the field `shown` was read of. Its values
 * are read in each such view (they are this browser's: a landing never
 * computes); a view that no longer lists it is left as it is.
 *
 * @param {object} state - The page's data state
 * @param {string} key - The labeling's obs key as the page lists it
 * @param {ShownColors} shown - `shownCategoryColors` of the field it carries
 * @param {{signal?: AbortSignal|null}} [options]
 */
export async function carryCategoryColors(state, key, shown, { signal = null } = {}) {
  const ids = [...state.viewContexts.keys()];
  const indices = ids.map((viewId, at) => (shown.has(viewId) && categoricalOf(viewOwner(state, viewId), key) !== null ? at : -1)).filter(at => at >= 0);
  await inEachView(state, ids, indices, async viewId => {
    const index = state.getFields().findIndex(field => isColumn(field, key));
    await state.ensureFieldLoaded(index, { silent: true, signal });
    const field = state.getFields()[index];
    state.ensureCategoryMetadata(field);
    const wanted = carriedCategoryColors(field.categories, /** @type {Map<string, [number, number, number]>} */ (shown.get(viewId)));
    const own = field._categoryColors;
    const colors = [];
    wanted.forEach((rgb, at) => {
      const bytes = rgb.map(channel => Math.round(channel * 255));
      if (bytes[0] !== own[3 * at] || bytes[1] !== own[3 * at + 1] || bytes[2] !== own[3 * at + 2]) colors.push({ index: at, rgb });
    });
    if (colors.length > 0) state.setCategoryStates(field, { visibility: [], colors });
  });
}

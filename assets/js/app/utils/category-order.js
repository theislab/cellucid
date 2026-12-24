/**
 * @fileoverview The order a categorical field's categories are listed in:
 * the one place that answers it, for the legend, the figures, the plots, the
 * lists a person chooses groups from, what an agent reads and what is
 * exported.
 *
 * `field._categoryOrder` is the order a person gave (`DataState.setCategoryOrder`):
 * every category's index, once, in the order listed, never written in place;
 * absent, the categories are listed as the file has them. It changes how the
 * categories are listed and nothing else: a cell's code, a category's color
 * and every result stay by the category's own index.
 *
 * What a field is given is kept by label (`RenameRegistry` for a dataset's
 * field, its definition for one of the person's own), so a file whose
 * categories moved, or cells opened later with categories of their own, keep
 * it: the categories it does not name follow in the file's order.
 *
 * @module utils/category-order
 */

import { ContractError } from '../../utils/errors.js';
import { byName } from '../../utils/name-order.js';

/** @typedef {{categories?: ReadonlyArray<unknown>|null, ordered?: boolean, _categoryOrder?: ReadonlyArray<number>|null}} OrderedField */

/** 0, 1, … `count` − 1. */
const asInFile = count => Array.from({ length: count }, (_, index) => index);

/** The last of them `categoryOrderOf` gave: a legend asks for it on every count, of up to a million categories. */
let lastInFile = Object.freeze(/** @type {number[]} */ ([]));

/**
 * The indices of a field's categories in the order they are listed (never
 * written in place).
 *
 * @param {OrderedField} field
 * @returns {ReadonlyArray<number>}
 */
export function categoryOrderOf(field) {
  const count = field.categories?.length ?? 0;
  const order = field._categoryOrder ?? null;
  if (order === null) {
    if (lastInFile.length !== count) lastInFile = Object.freeze(asInFile(count));
    return lastInFile;
  }
  if (order.length !== count) throw new ContractError('category-order-length', 'A field\'s category order must hold each of its categories once.');
  return order;
}

/** Each category's place in the order they are listed, by index. @param {OrderedField} field @returns {Int32Array} */
export function categoryPlacesOf(field) {
  const places = new Int32Array(field.categories?.length ?? 0);
  categoryOrderOf(field).forEach((index, place) => { places[index] = place; });
  return places;
}

/**
 * The places of `names` (a result's groups, a table's rows) in the order the
 * field lists its categories, whether a person gave the order or the file
 * did; a group that is none of them (small groups pooled) follows, as it
 * stood. A result numbers its groups in an order of its own (markers the
 * largest first), which no plot or table shows. Where one that is none of
 * them stands before one that is, the column was made anew since the names
 * were taken (clusters computed again): its order says nothing of them, and
 * they stay as they stood.
 *
 * @param {OrderedField|null|undefined} field - The field the names are categories of; none: as they stand
 * @param {ReadonlyArray<unknown>} names
 * @param {(category: unknown) => string} shownAs - The name a category is shown by: the names are labels, or these
 * @returns {ReadonlyArray<number>}
 */
export function placesByField(field, names, shownAs) {
  const own = asInFile(names.length);
  if (!field || !Array.isArray(field.categories)) return own;
  const { categories } = field;
  const order = categoryOrderOf(field);
  const rank = new Map([
    ...order.map((index, place) => [shownAs(categories[index]), place]),
    ...order.map((index, place) => [String(categories[index]), place]),
  ]);
  const ranks = names.map(name => rank.get(String(name)) ?? rank.size);
  if (ranks.some((of, at) => of < rank.size && ranks[at - 1] === rank.size)) return own;
  return own.sort((a, b) => ranks[a] - ranks[b] || a - b);
}

/**
 * The order that lists `first` (indices), then the others in the order they
 * have in `before`; null where that is the file's own order.
 *
 * @param {ReadonlyArray<number>} first
 * @param {ReadonlyArray<number>} before
 * @returns {ReadonlyArray<number>|null}
 */
export function orderWithFirst(first, before) {
  const listed = new Set(first);
  if (listed.size !== first.length) throw new ContractError('category-order-twice', 'A category order lists a category twice.');
  const order = [...first, ...before.filter(index => !listed.has(index))];
  if (order.length !== before.length) throw new ContractError('category-order-length', 'A category order lists a category the field does not have.');
  return order.every((index, place) => index === place) ? null : Object.freeze(order);
}

/**
 * The order of `categories` by the labels kept (`labels`, of their own type);
 * a label the field does not have is passed over.
 *
 * @param {ReadonlyArray<unknown>} categories
 * @param {ReadonlyArray<unknown>} labels
 * @returns {ReadonlyArray<number>|null}
 */
export function orderOfLabels(categories, labels) {
  const indexOf = new Map(categories.map((category, index) => [category, index]));
  return orderWithFirst(labels.flatMap(label => indexOf.get(label) ?? []), asInFile(categories.length));
}

/**
 * The indices that say an order in the fewest: those listed first, with the
 * others after them in the file's order. None for the file's own.
 *
 * @param {ReadonlyArray<number>} order
 * @returns {number[]}
 */
export function listedFirst(order) {
  let from = order.length;
  while (from > 0 && (from === order.length || order[from - 1] < order[from])) from -= 1;
  return order.slice(0, from);
}

/** The categories by name. @param {ReadonlyArray<unknown>} names @returns {ReadonlyArray<number>|null} */
export function orderByName(names) {
  return orderWithFirst(asInFile(names.length).sort((a, b) => byName.compare(String(names[a]), String(names[b])) || a - b), asInFile(names.length));
}

/** The categories by their cells, the most first. @param {ArrayLike<number>} cells @returns {ReadonlyArray<number>|null} */
export function orderByCells(cells) {
  return orderWithFirst(asInFile(cells.length).sort((a, b) => cells[b] - cells[a] || a - b), asInFile(cells.length));
}

/**
 * How a field's order is called: `default` (none given), `name` or `cells`
 * where it is the one those give now, else `hand`.
 *
 * @param {OrderedField} field
 * @param {ArrayLike<number>} cells - Each category's cells
 * @returns {'default'|'name'|'cells'|'hand'}
 */
export function categoryOrderName(field, cells) {
  const order = field._categoryOrder ?? null;
  if (order === null) return 'default';
  const is = other => other !== null && other.every((index, place) => index === order[place]);
  return is(orderByName(field.categories ?? [])) ? 'name' : is(orderByCells(cells)) ? 'cells' : 'hand';
}

/**
 * The order of the categories another field's are made into (`mapping`: each
 * old category's new index): each new category where the first of those it
 * holds stood, one that holds none last; null where none was given.
 *
 * @param {OrderedField} field - The field they are made of
 * @param {ArrayLike<number>} mapping
 * @param {number} count - The new categories
 * @param {ReadonlyArray<number>} [joined] - Old categories that went into another (deleted, merged): their place is not kept
 * @returns {ReadonlyArray<number>|null}
 */
export function orderThrough(field, mapping, count, joined = []) {
  if ((field._categoryOrder ?? null) === null) return null;
  const kept = categoryOrderOf(field).filter(index => !joined.includes(index));
  return orderWithFirst([...new Set(kept.map(index => mapping[index]))], asInFile(count));
}

/** A field's categories in the order they are listed. @param {OrderedField} field @returns {unknown[]} */
export function labelsInOrder(field) {
  return categoryOrderOf(field).map(index => field.categories[index]);
}

/**
 * The indices of a field's categories in the order an exported column lists
 * them: as they are listed here, so a plot made of the file lists them so.
 * A column its file marks as ordered keeps the file's order: it is what the
 * categories mean, not how they are shown.
 *
 * @param {OrderedField} field
 * @returns {ReadonlyArray<number>}
 */
export function writtenOrderOf(field) {
  return field.ordered === true ? asInFile(field.categories?.length ?? 0) : categoryOrderOf(field);
}

/**
 * A field given again (its categories, each cell's code, the order they are
 * listed in) where its groups hold the cells they held: under the numbers
 * they have already, however they are called or listed now. What was computed
 * from the field read those numbers, so it is of the field as it is, and only
 * names and order follow (`state/domains/field-overlays.js`
 * `fieldOverlaysPart`, `compute/own-fields.js`). Null where a cell is in
 * another group than it was, or the numbers cannot be kept: a category
 * without a cell held one, and is gone.
 *
 * @template {ArrayLike<number>} C
 * @param {OrderedField & {codes: C}} field - The field as it is
 * @param {{categories: ReadonlyArray<unknown>, codes: ArrayLike<number>, order?: ReadonlyArray<number>|null}} given -
 *   `order`: as the categories are to be listed; undefined: as the field lists them, where a person ordered it
 * @param {(codes: ArrayLike<number>) => number} missingOf - The code of a cell without a category
 * @returns {{categories: unknown[], codes: C, order: ReadonlyArray<number>|null}|null}
 */
export function underKeptNumbers(field, { categories, codes, order }, missingOf) {
  const { codes: kept } = field;
  if (kept?.length !== codes.length) return null;
  const [none, noneKept] = [missingOf(codes), missingOf(kept)];
  const count = categories.length;
  if (count > noneKept) return null;
  const numberOf = new Int32Array(count).fill(-1);
  const taken = new Set();
  for (let row = 0; row < codes.length; row++) {
    const [now, was] = [codes[row], kept[row]];
    if (now === none || was === noneKept) {
      if (now === none && was === noneKept) continue;
      return null;
    }
    if (numberOf[now] === was) continue;
    if (numberOf[now] !== -1 || was >= count || taken.has(was)) return null;
    numberOf[now] = was;
    taken.add(was);
  }
  // A category without a cell takes a number none has, its own where that is free.
  const free = asInFile(count).filter(number => !taken.has(number));
  for (let index = 0; index < count; index++) {
    if (numberOf[index] !== -1) continue;
    const at = Math.max(0, free.indexOf(field.categories?.indexOf(categories[index]) ?? -1));
    [numberOf[index]] = free.splice(at, 1);
  }
  const named = new Array(count);
  numberOf.forEach((number, index) => { named[number] = categories[index]; });
  const before = field._categoryOrder ?? null;
  const listed = order === undefined && before !== null && before.length === count ? before
    : order === undefined && before !== null ? null : (order ?? asInFile(count)).map(index => numberOf[index]);
  return { categories: named, codes: kept, order: listed === null ? orderOfLabels(named, labelsInOrder(field)) : orderWithFirst(listed, asInFile(count)) };
}

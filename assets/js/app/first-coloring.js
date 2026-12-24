/**
 * @fileoverview The coloring a dataset opens with when nothing chose one.
 *
 * A dataset whose catalog names no starting view (a person's own file, a
 * link, a served object) would open with every cell gray and Color by on
 * None. It opens colored by its best categorical field
 * (`utils/field-roles.js` `firstColoringCandidates`: a cell type name first,
 * then the other ranks; never a sample, an id or a quality flag), shown in
 * Color by like any choice. Each is read before it is shown: one most of
 * whose cells have no group (a clustering of one cell type) would open the
 * dataset almost all gray and is passed over while there is another, and one
 * only its order recommends has 2 to the palette's designed colors of
 * categories. A categorical column of an `obsm` data frame is never one: a
 * default takes the columns of `obs`, as a dataset's launch defaults name
 * them. It runs before the dataset's history starts, so it is part of
 * the state the history opens on, not a step.
 *
 * @module app/first-coloring
 */

import { categoryTotals } from './state/managers/field/summary.js';
import { firstColoringCandidates, isModestCategoryCount } from './utils/field-roles.js';

/** The categories a categorical field is known to hold, or null before it is read. */
function categoryCountOf(field) {
  if (Array.isArray(field?.categories)) return field.categories.length;
  return Number.isInteger(field?.categoryCount) ? field.categoryCount : null;
}

/** Whether at least half of the cells have a group of a categorical field that is read. */
function groupsMostCells({ codes, categories }) {
  const inGroups = categoryTotals(codes, categories.length, codes.length).reduce((sum, cells) => sum + cells, 0);
  return inGroups * 2 >= codes.length;
}

/**
 * Color the cells by the dataset's first coloring, when none is shown nor
 * chosen: a field or a gene the person picks while it is read stays the
 * coloring.
 *
 * @param {{state: object, activateField: (index: number, options: {signal: AbortSignal}) => Promise<unknown>,
 *   choosingColor: () => boolean, signal: AbortSignal}} options - `choosingColor`: whether a coloring chosen is being read
 * @returns {Promise<string|null>} the field's key, or null when none was chosen
 */
export async function colorByFirstField({ state, activateField, choosingColor, signal }) {
  const colored = () => state.activeFieldSource !== null || choosingColor();
  if (colored()) return null;
  const fields = (state.obsData?.fields ?? [])
    .map((field, index) => ({ field, index }))
    .filter(({ field }) => field?.kind === 'category' && field._isDeleted !== true && (field.obsm ?? null) === null)
    .map(({ field, index }) => ({ key: field.key, index, categoryCount: categoryCountOf(field) }));
  let chosen = null;
  for (const candidate of firstColoringCandidates(fields)) {
    // Read as the coloring reads it, which then finds it here; one only its order recommends may not be shown at all.
    const field = await state.ensureFieldLoaded(candidate.index, { signal, silent: !candidate.ranked });
    if (signal.aborted) return null;
    if (!candidate.ranked && !isModestCategoryCount(categoryCountOf(field))) continue;
    const most = groupsMostCells(field);
    if (most || chosen === null) chosen = candidate;
    if (most) break;
  }
  if (chosen === null || colored()) return null;
  await activateField(chosen.index, { signal });
  return chosen.key;
}

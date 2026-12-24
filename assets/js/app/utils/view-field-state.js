/**
 * @fileoverview What a view holds of its own on its copy of a field, beside
 * the field itself: how it colors by it and how it filters by it. Every view
 * has its own field list (`view-context-core.js`), whose copies share a
 * field's categories, codes and values and differ in these properties only.
 *
 * @module app/utils/view-field-state
 */

/** How a view filters by a field (the `filters` state domain). */
export const FILTER_PROPERTIES = Object.freeze([
  '_categoryFilterEnabled', '_categoryVisible', '_categoryCellLimits', '_missingVisible', '_outlierThreshold',
  '_outlierFilterEnabled', '_filterEnabled', '_continuousFilter',
]);

/** How a view colors by a field (the `colors` state domain). */
export const COLOR_PROPERTIES = Object.freeze([
  '_categoryColors', '_colormapId', '_continuousColorRange', '_useLogScale', '_useFilterColorRange', '_zeroGray',
  '_smallGroupsOnTop',
]);

/**
 * Whether `field` holds anything of `FILTER_PROPERTIES`: asked of every obs
 * field and every gene read (`field/genes-read.js`) at each step of the
 * history, so each property is read by its own name, over ten times as fast
 * as by a name out of the list, which an engine looks up anew every time.
 *
 * @param {object} field
 * @returns {boolean}
 */
export const holdsFilterState = field => field._categoryFilterEnabled !== undefined || field._categoryVisible !== undefined
  || field._categoryCellLimits !== undefined || field._missingVisible !== undefined || field._outlierThreshold !== undefined
  || field._outlierFilterEnabled !== undefined || field._filterEnabled !== undefined || field._continuousFilter !== undefined;

/** Whether `field` holds anything of `COLOR_PROPERTIES`, read as `holdsFilterState` reads. */
export const holdsColorState = field => field._categoryColors !== undefined || field._colormapId !== undefined
  || field._continuousColorRange !== undefined || field._useLogScale !== undefined || field._useFilterColorRange !== undefined
  || field._zeroGray !== undefined || field._smallGroupsOnTop !== undefined;

/** What a view works out from a field's values and its own filters. */
const DERIVED_PROPERTIES = ['_continuousStats', '_positiveStats', '_categoryCounts'];

/**
 * A view's first copy of a user-defined field, made from the registry's own
 * object: the field as it opens. A view may show that object as itself, so
 * what that view hid or colored stays behind.
 *
 * @param {object} template
 * @returns {object}
 */
export function openingCopyOf(template) {
  const copy = { ...template, _loadingPromise: null };
  for (const property of [...FILTER_PROPERTIES, ...COLOR_PROPERTIES, ...DERIVED_PROPERTIES]) delete copy[property];
  return copy;
}

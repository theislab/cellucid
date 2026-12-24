/**
 * @fileoverview What a categorical field's legend shows, in a few words, as
 * the filter list, a figure's title and a view's label say it.
 *
 * @module app/utils/category-visibility-text
 */

/** Up to four names, then how many more. */
function namesPreview(names) {
  return `${names.slice(0, 4).join(', ')}${names.length > 4 ? ` +${names.length - 4} more` : ''}`;
}

const showingOnly = names => `showing only ${namesPreview(names)}`;

/**
 * The smaller side named (`showing only CD4 T, CD8 T` rather than `hiding`
 * the 67 others), what is shown when they are equal (one of two sexes), every
 * row of the legend counted and nothing it does not list.
 *
 * @param {string[]} hiddenNames
 * @param {string[]} shownNames
 * @returns {string}
 */
export function categoryVisibilityText(hiddenNames, shownNames) {
  if (shownNames.length === 0) {
    return hiddenNames.length === 1 ? `hiding ${hiddenNames[0]}` : 'hiding every category';
  }
  return shownNames.length <= hiddenNames.length
    ? showingOnly(shownNames)
    : `hiding ${namesPreview(hiddenNames)}`;
}

/**
 * Whether a filter's line says no more than `name` does: it shows the one
 * category of that name ("organ: showing only Kidney" beside "Kidney").
 *
 * @param {string} line - A filter as the filter list says it
 * @param {string|null} name
 * @returns {boolean}
 */
export function saysOnlyTheName(line, name) {
  return name !== null && line.endsWith(`: ${showingOnly([name])}`);
}

/**
 * @fileoverview The label of the maps a dataset can be shown on: "2D", "3D",
 * "2D + 3D", or that it has none yet. It stands beside a dataset's name (the
 * sample list, the empty viewer) and is no part of it.
 *
 * @module words/dimension-names
 */

/** What stands in the map's place where a dataset stores none: beside its name, and over the empty plot once it is open. */
export const NO_MAP_YET = 'No map yet';

/**
 * @param {ReadonlyArray<number>|null|undefined} dimensions - The dimensions its embeddings have (1, 2, 3); null
 *   where nobody said
 * @returns {string} '' when nobody said. One dimension is named only where it is the only one: a line
 *   beside a plane and a space is no reason to choose a dataset.
 */
export function dimensionsLabel(dimensions) {
  if (dimensions == null) return '';
  if (dimensions.length === 0) return NO_MAP_YET;
  const rising = [...new Set(dimensions)].sort((a, b) => a - b);
  const named = rising.filter(dimension => dimension > 1);
  return (named.length > 0 ? named : rising).map(dimension => `${dimension}D`).join(' + ');
}

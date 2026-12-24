/**
 * @fileoverview Which numbered clusters a computed result read.
 *
 * Cluster 3 of one run is not cluster 3 of another, and another run may put
 * its clusters under the key of the ones a result read. So the result notes
 * them by the digest of their values (`MountedResult.clusters`, and
 * `CellsNote.clusters` of what named its cells), as a filter, a name and an
 * option do (`state/domains/fields.js`, "Numbered groups"), and whatever says
 * or draws the result by a column asks here whether the column still shows
 * them (`own-groups.js`, `candidates.js` `askedNow`).
 *
 * Pure (importable in Node).
 *
 * @module app/compute/clusters-read
 */

import { datasetKeyOf } from '../utils/field-identity.js';
import { labelNow, namesShown } from '../analysis/options/followed-names.js';
import { showsGroupsOf } from '../state/domains/fields.js';

/** @typedef {import('./computed-value.js').ClustersNote} ClustersNote */

/**
 * What a result that reads `column` now notes of its clusters; nothing of a
 * column whose categories have names of their own.
 *
 * @param {any} column - The page's field; undefined where none shows it
 * @param {string} [digest] - Of its values as their result holds them, for a column whose values are not here yet
 * @returns {{clusters?: ClustersNote}}
 */
export const clustersNote = (column, digest = '') => (column?._groupsOf === undefined ? {} : { clusters: { of: column._groupsOf ?? (digest || null) } });

/**
 * Whether a column of the dataset shows the groups a result read of it.
 *
 * @param {any} column - The page's field
 * @param {ClustersNote|undefined} note - The result's; undefined where it read categories with names of their own
 * @returns {boolean}
 */
export const showsGroupsRead = (column, note) => (note === undefined ? column._groupsOf === undefined : showsGroupsOf(column, note.of ?? undefined));

/**
 * What a result notes of the column `key` it read, whichever input read it.
 *
 * @param {import('./computed-value.js').MountedResult} result
 * @param {string|null|undefined} key
 * @returns {ClustersNote|undefined}
 */
export const clustersOf = (result, key) => Object.entries(result.clusters ?? {}).find(([role]) => result.recipe.inputs.find(input => input.role === role).key === key)?.[1];

/**
 * What the categories a result read of a column are called now, each by its
 * name in the dataset: as the page has them, read or not; and once the column
 * shows other groups, or is gone, as they were called last.
 *
 * @param {any} state
 * @param {any} column - The page's field; undefined where none shows it
 * @param {ClustersNote|undefined} note
 * @returns {(name: string|number|boolean) => string}
 */
export function calledNow(state, column, note) {
  if (column === undefined || !showsGroupsRead(column, note)) return name => note?.called?.[String(name)] ?? String(name);
  const [names, key] = [namesShown(state), datasetKeyOf(column)];
  return name => labelNow(names, key, String(name), note?.of);
}

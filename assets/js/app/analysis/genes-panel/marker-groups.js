/**
 * @fileoverview The groups a marker run compares: which categories are
 * tested and against what, which cells each group takes, and what becomes of
 * a small one, by the options (`options/marker-options.js`).
 *
 * **The code fingerprint of Marker genes covers this module**
 * (`scripts/kept-code-fingerprints.mjs`): keep here only what decides the
 * groups. Why no run can start is a code here (`MarkerBlocker`), said by
 * `genes-panel-controller.js`.
 *
 * Pure (importable in Node).
 *
 * @module genes-panel/marker-groups
 */

import { categoryOptionId } from '../shared/run-cells.js';

/** Id of the pooled small groups. */
export const POOLED_GROUP_ID = 'pooled:small';

/**
 * The id of a category's group: the category by its label (the JSON of it,
 * so a number and the text of it are two groups). A result identifies its
 * groups by what they are called, as its names are
 * (`shared/result-names.js`), never by a code of the column: the column under
 * that key may hold other categories later (a category edit, other clusters
 * computed under the key), and the result is still the groups it ran on, in
 * the page, the history and a session alike.
 *
 * @param {unknown} label - The category as the column holds it
 * @returns {string}
 */
export const markerGroupId = label => `category:${JSON.stringify(label)}`;

/**
 * @typedef {Object} PresentGroup
 * @property {string} groupId
 * @property {string} optionId - What the options choose it by
 * @property {unknown} groupName - The category as the column holds it
 * @property {number} code
 * @property {number} count - Its cells in the scope
 */

/**
 * The categories with cells in a scope, largest first.
 *
 * @param {ReadonlyArray<unknown>} categories - By code
 * @param {ArrayLike<number>} counts - By code (`run-cells.js` `countCategories`)
 * @returns {PresentGroup[]}
 */
export function groupsPresent(categories, counts) {
  const groups = [];
  categories.forEach((label, code) => {
    if (counts[code] === 0) return;
    groups.push({ groupId: markerGroupId(label), optionId: categoryOptionId(label), groupName: label, code, count: counts[code] });
  });
  return groups.sort((a, b) => b.count - a.count || a.code - b.code);
}

/**
 * Why a marker run cannot start: a code and the number its sentence names.
 *
 * @typedef {{code: 'too-few-groups'|'no-reference'|'small-reference'|'none-chosen'|'none-large-enough', n: number}} MarkerBlocker
 */

/**
 * Who is tested against what, by the options: never an error. A small
 * group is skipped (it stays in the rest), pooled, or tested and flagged;
 * `blocker` says why nothing can run.
 *
 * @template {PresentGroup} G
 * @param {{minCells: number, testGroups: {mode: string, ids: string[]}, compareAgainst: string, referenceGroup: string, restIncludes: string, smallGroups: string}} options
 * @param {ReadonlyArray<G>} present - Largest first (`groupsPresent`)
 * @param {{name: (members: number) => string, color: string}} pooledAs - What the pooled groups' column is called
 */
export function planMarkerGroups(options, present, pooledAs) {
  const minCells = options.minCells;
  const selected = options.testGroups.mode === 'all'
    ? null
    : new Set(options.testGroups.ids);
  const isSelected = group => selected === null || selected.has(group.optionId);
  const restMode = options.compareAgainst === 'rest';
  // No reference group chosen ('') is the largest group.
  const referenceGroup = restMode
    ? null
    : (options.referenceGroup === ''
      ? present[0] ?? null
      : present.find(group => group.optionId === options.referenceGroup) ?? null);
  const restOnlySelected = restMode && selected !== null && options.restIncludes === 'selected';
  const policy = options.smallGroups;

  const columns = [];
  const pooledMembers = [];
  const skipped = [];
  const lowN = [];
  for (const group of present) {
    // With the reference a group, only it and the tested groups are compared.
    if (!restMode && group !== referenceGroup && !isSelected(group)) continue;
    if (restOnlySelected && !isSelected(group)) continue;
    const small = group.count < minCells;
    const candidate = isSelected(group) && group !== referenceGroup;
    let tested = candidate;
    let smallFate = null;
    if (candidate && small) {
      if (policy === 'skip') {
        tested = false;
        smallFate = 'skipped';
        skipped.push(group);
      } else if (policy === 'pool') {
        pooledMembers.push(group);
        continue;
      } else if (group.count < 2) {
        tested = false;
        smallFate = 'skipped';
        skipped.push(group);
      } else {
        lowN.push(group);
      }
    }
    columns.push({ ...group, tested, small, smallFate, members: [group.code] });
  }
  if (pooledMembers.length > 0) {
    const count = pooledMembers.reduce((sum, group) => sum + group.count, 0);
    const tested = count >= minCells;
    const pooled = {
      groupId: POOLED_GROUP_ID,
      optionId: POOLED_GROUP_ID,
      groupName: pooledAs.name(pooledMembers.length),
      code: -1,
      count,
      color: pooledAs.color,
      tested,
      small: !tested,
      smallFate: tested ? 'pooled' : 'skipped',
      members: pooledMembers.map(group => group.code)
    };
    if (!tested) skipped.push(pooled);
    columns.push(pooled);
  }

  const testedCount = columns.filter(group => group.tested).length;
  const leastOfReference = policy === 'test' ? 2 : minCells;
  /** @type {MarkerBlocker|null} */
  let blocker = null;
  if (present.length < 2 && restMode) blocker = { code: 'too-few-groups', n: present.length };
  else if (!restMode && referenceGroup === null) blocker = { code: 'no-reference', n: 0 };
  else if (!restMode && referenceGroup.count < Math.max(2, leastOfReference)) blocker = { code: 'small-reference', n: leastOfReference };
  else if (selected !== null && selected.size === 0) blocker = { code: 'none-chosen', n: 0 };
  else if (testedCount === 0) blocker = { code: 'none-large-enough', n: minCells };
  else if (columns.length < 2) blocker = { code: 'too-few-groups', n: columns.length };

  return {
    columns,
    skipped,
    pooled: pooledMembers,
    lowN,
    referenceIndex: referenceGroup === null ? -1 : columns.findIndex(group => group.groupId === referenceGroup.groupId),
    minCellsPerSide: policy === 'test' ? 2 : Math.max(2, minCells),
    testedCount,
    blocker
  };
}

/**
 * What the workers group cells by: each code's column (−1 for a code in
 * none), and which columns are tested.
 *
 * @param {ReadonlyArray<{members: number[], tested: boolean}>} columns - `planMarkerGroups`
 * @param {number} categoryCount
 * @returns {{codeToGroupIndex: Int32Array, groupCount: number, tested: Uint8Array}}
 */
export function groupIndexOf(columns, categoryCount) {
  const codeToGroupIndex = new Int32Array(categoryCount).fill(-1);
  columns.forEach((group, index) => {
    for (const code of group.members) codeToGroupIndex[code] = index;
  });
  return { codeToGroupIndex, groupCount: columns.length, tested: Uint8Array.from(columns, group => (group.tested ? 1 : 0)) };
}

/**
 * @fileoverview From two comparisons drawn against each other to the test of
 * whether they differ: the options of Differential expression that ask it
 * (Within, One category against another), read off the two runs.
 *
 * Pure (importable in Node).
 *
 * @module analysis/compare/ask-difference
 */

import { sameOptionValue } from '../options/option-schema.js';
import { cellScopeOf, cellScopeParts } from '../shared/cell-scope.js';

/** The one category of Within field a run of Differential expression was kept to, or tested by itself; null: none, or several. */
function categoryOf({ within, withinCategories }, { category }) {
  if (category !== null) return category;
  return cellScopeParts(within).named === 'category' && withinCategories.mode === 'subset' && withinCategories.ids.length === 1 ? withinCategories.ids[0] : null;
}

/** What a comparison compared, as the options of two groups name it: `on`, what they are of, and `sides`; null: no two groups. A group with its reference is two. */
function groupsAsked(options, { group }, { reference }) {
  const { compare, field, pageA, pageB, categoriesA, categoriesB } = options;
  if (compare === 'pages') return { on: { compare }, sides: { pageA, pageB } };
  if (compare === 'categories') return { on: { compare, field }, sides: { categoriesA, categoriesB } };
  if (compare !== 'any' || group === null) return null;
  const only = name => ({ mode: 'subset', ids: [name] });
  return { on: { compare: 'categories', field }, sides: { categoriesA: only(group), categoriesB: only(reference) } };
}

/** What the test asks for and two comparisons may lack, each a sentence. */
const LACKING = Object.freeze({
  runs: 'It compares two runs of Differential expression, not other results.',
  within: 'It compares one category with another: keep each run Within a category of a field, such as one cell type.',
  field: 'It compares two categories of one field, and these two runs are kept to categories of different fields.',
  groups: 'It compares the same two groups in both categories, and these two runs compared different groups.',
});

/**
 * The options that ask whether the change of the first comparison is another
 * than that of the second: both the same two groups, each in one category of
 * the same field; or what the two lack for it.
 *
 * @param {{part?: import('../stats/differential-parts.js').PartKey}} first
 * @param {{part?: import('../stats/differential-parts.js').PartKey}} second
 * @param {Array<{analysis: string, result: {reference?: string}, provenance: {options: Record<string, any>}}>} runs - The run of each
 * @returns {{options: Record<string, any>, lacking: null}|{options: null, lacking: string}}
 */
export function differenceAsked(first, second, runs) {
  const lacks = what => ({ options: null, lacking: LACKING[what] });
  if (runs.some(({ analysis }) => analysis !== 'differential')) return lacks('runs');
  const [one, two] = runs.map(({ provenance }) => provenance.options);
  const [asked, other] = [groupsAsked(one, first.part, runs[0].result), groupsAsked(two, second.part, runs[1].result)];
  const [responseIn, lessThatIn] = [categoryOf(one, first.part), categoryOf(two, second.part)];
  if (responseIn === null || lessThatIn === null) return lacks('within');
  if (one.withinField !== two.withinField) return lacks('field');
  // Read the other way round, the two groups are the same two.
  const [sides, others] = [asked, other].map(groups => (groups === null ? null : Object.values(groups.sides)));
  if (sides === null || others === null || !sameOptionValue(asked.on, other.on) || !(sameOptionValue(sides, others) || sameOptionValue(sides, [...others].reverse()))) return lacks('groups');
  if (responseIn === lessThatIn) return lacks('within');
  return {
    options: { ...one, ...asked.on, ...asked.sides, within: cellScopeOf({ named: 'against', among: cellScopeParts(one.within).among }), withinCategories: { mode: 'all' }, responseIn, lessThatIn }, lacking: null,
  };
}

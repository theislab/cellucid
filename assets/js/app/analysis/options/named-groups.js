/**
 * @fileoverview The categories and the highlight page an option names, and
 * which of them are not there.
 *
 * An option may name categories: Group A, Within, a reference group, the
 * category of a root, the cells of some clusters; and which cells an analysis
 * is of may name a highlight page. What it names is what a
 * person, an action or a saved state said, and no change of the data rewrites
 * it: another column under the field's key, a category merged away, clusters
 * computed again, a page deleted, a state put back onto another dataset. (What the person
 * renames is followed, `followed-names.js`.) A name the field
 * does not have is **gone**: its control shows it as missing, the line above
 * Run says so (`goneWords`), its reason beside it (`goneSentence`), nothing
 * runs on it, and the person chooses again. What a person or an action chooses is held to the
 * categories there are.
 *
 * **Numbered clusters.** Cluster 3 of one run is not cluster 3 of another
 * (`state/domains/fields.js`, "Numbered groups"). So with an option that
 * names clusters goes the digest of the groups they were chosen among (`of`):
 * where the field shows other groups, every name the option holds is gone,
 * whether or not a cluster of that number is there. A choice made now is of
 * the groups shown now, by a person or an action.
 *
 * Analysis and Compute read this one rule (`analysis/shared/groups-held.js`,
 * `compute/ui/family-row.js`).
 *
 * @module analysis/options/named-groups
 */

import { countNoun } from '../../../utils/format-units.js';
import { upperFirst } from '../../../utils/text-case.js';
import { categoryDisplayName, listNames, namedError, quoteName } from '../../actions/targets/names.js';
import { selectablePageIdSet } from '../shared/page-derivation-utils.js';
import { categoryOptionId } from '../shared/run-cells.js';
import { showsGroupsOf } from '../../state/domains/fields.js';
import { pageNamedBy } from '../shared/cell-scope.js';
import { categoriesOfValue } from './option-schema.js';

/**
 * What an option names, and of which field; `field` null: of what the option
 * lists by itself (the groups of a result, where no option names a field in
 * their place; the highlight pages by id).
 * @typedef {{field: string|null, names: ReadonlyArray<string>}} NamedGroups
 */

/**
 * The groups there are for an option now: `names`, null while they are not
 * read; `of`, the digest of the values whose groups they are where they are
 * numbered (`_groupsOf` of the field; null while not known, undefined where
 * they have names of their own); `owner`, what they are of, as a sentence
 * names it, null for the highlight pages; `field`, the field they are the
 * categories of, null for the groups of a result and for the pages; `noun`,
 * what one and several are called.
 * @typedef {{names: ReadonlyArray<string>|null, of: string|null|undefined, owner: string|null, field: string|null, noun: readonly [string, string]}} ListedGroups
 */

/**
 * The names an option holds that are not there; `other`: they are clusters of
 * other groups than the ones shown.
 * @typedef {{names: string[], other: boolean, listed: ListedGroups}} GoneGroups
 */

/** What a field's groups are called. */
export const CATEGORY_NOUN = /** @type {const} */ (['category', 'categories']);

/** What numbered groups are called: a field's are clusters. @param {ListedGroups} listed */
const numberedNoun = ({ field, noun }) => (field === null ? noun : ['cluster', 'clusters']);

/**
 * The categories, or the highlight page, `entry` names with `value`; null
 * where it names none: every group, none chosen, an option of another kind.
 *
 * @param {{key: string, kind: string, categoryOf?: string, scope?: true}} entry
 * @param {any} value
 * @param {Record<string, any>} record - Of the whole options: the field may be another option's value (`categoryOf`)
 * @returns {NamedGroups|null}
 */
export function groupsNamed(entry, value, record) {
  if (value === null || value === undefined) return null;
  const named = (field, names) => (names.length === 0 ? null : { field, names });
  switch (entry.kind) {
    case 'groups': return value.mode === 'subset' ? named(entry.categoryOf === undefined ? null : record[entry.categoryOf] || null, value.ids) : null;
    case 'select': {
      if (entry.scope === true) return named(null, [pageNamedBy(value)].filter(page => page !== null));
      return entry.categoryOf === undefined || value === '' ? null : named(record[entry.categoryOf], [value]);
    }
    case 'cells': return typeof value === 'object' ? named(value.field, categoriesOfValue(value)) : null;
    case 'categories': case 'comparison': case 'cell': return named(value.field, categoriesOfValue(value));
    default: return null;
  }
}

/**
 * The categories of a field there are now; null where there is nothing to
 * hold a name to: no field chosen, or one that is gone, which is said as such.
 *
 * @param {import('../data/data-layer.js').DataLayer} dataLayer
 * @param {string} key - Of a field of the cells; '' for none
 * @returns {ListedGroups|null}
 */
export function groupsOfField(dataLayer, key) {
  const field = key === '' ? null : dataLayer.getVariableInfo('categorical_obs', key);
  if (field === null) return null;
  return {
    names: field.categories?.map(categoryOptionId) ?? null,
    of: dataLayer.state?.obsData?.fields?.[field._fieldIndex]?._groupsOf,
    owner: quoteName(key),
    field: key,
    noun: CATEGORY_NOUN,
  };
}

/**
 * The highlight pages there are now, by id, for the option that says which
 * cells an analysis is of.
 *
 * @param {import('../data/data-layer.js').DataLayer} dataLayer
 * @returns {ListedGroups}
 */
export function pagesListed(dataLayer) {
  return { names: [...selectablePageIdSet(dataLayer.getPages())], of: undefined, owner: null, field: null, noun: ['page', 'pages'] };
}

/**
 * Refuse an option an action set to a category that is not there, with the
 * ones that are; an option that does not apply names nothing yet. The first
 * one gone is the refusal's `missing`, so a replay's report offers another in
 * its place.
 *
 * @param {{key: string, kind: string, label: string, categoryOf?: string, when?: Function}} entry
 * @param {Record<string, any>} record
 * @param {ListedGroups|null} listed
 */
export function requireGroupsThere(entry, record, listed) {
  if (entry.when !== undefined && entry.when(record) !== true) return;
  const gone = groupsGone(groupsNamed(entry, record[entry.key], record), listed, undefined);
  if (gone === null) return;
  throw namedError(RangeError, 'no-such-category', goneSentence(entry.label, gone, { offered: true }),
    gone.listed.field === null ? null : { kind: 'category', name: gone.names[0], field: gone.listed.field });
}

/**
 * A value an action gave, each group it names by what it is shown as
 * (`(blank)`, `categoryDisplayName`), or by its name in the file where the
 * person gave it another since, named as the page has it.
 *
 * @template T
 * @param {{key: string, kind: string, categoryOf?: string}} entry
 * @param {T} value
 * @param {ListedGroups|null} listed
 * @param {(label: string) => string} nameNow - What the page calls a category of that name in the file
 *   (`followed-names.js` `labelNow`)
 * @returns {T} `value` itself where it names every group as it is
 */
export function groupsAsHeld(entry, value, listed, nameNow) {
  if (listed === null || listed.names === null) return value;
  const there = new Set(listed.names);
  const shown = new Map(listed.names.map(name => [categoryDisplayName(name), name]));
  const held = id => (there.has(id) ? id : shown.get(id) ?? (there.has(nameNow(id)) ? nameNow(id) : id));
  if (entry.kind === 'select') return entry.categoryOf === undefined ? value : /** @type {T} */ (held(/** @type {string} */ (value)));
  const { mode, ids } = /** @type {{mode?: string, ids?: string[]}} */ (value ?? {});
  if (entry.kind !== 'groups' || mode !== 'subset' || ids.every(id => there.has(id))) return value;
  return /** @type {T} */ ({ mode, ids: [...new Set(ids.map(held))] });
}

/**
 * What of `named` is gone, or null: all of it where it was chosen among other
 * numbered groups (`of`) than `listed` are, else the names `listed` does not
 * hold. Nothing is gone while that is not known yet.
 *
 * @param {NamedGroups|null} named
 * @param {ListedGroups|null} listed
 * @param {string|undefined} of - Of the numbered groups the option was chosen among; undefined for groups with names
 * @returns {GoneGroups|null}
 */
export function groupsGone(named, listed, of) {
  if (named === null || listed === null) return null;
  if (!showsGroupsOf({ _groupsOf: listed.of }, of)) return { names: [...named.names], other: true, listed };
  if (listed.names === null) return null;
  const there = new Set(listed.names);
  const names = named.names.filter(name => !there.has(name));
  return names.length === 0 ? null : { names, other: false, listed };
}

/**
 * What is gone in the few words the line above Run has room for, after the
 * option that names it: `Group A: new clusters`, `Within: 2 missing`,
 * `Cells: a deleted page`.
 *
 * @param {string} label
 * @param {GoneGroups} gone
 * @returns {string}
 */
export function goneWords(label, { names, other, listed }) {
  if (listed.owner === null) return `${label}: a deleted page`;
  return `${label}: ${other ? `new ${numberedNoun(listed)[1]}` : `${names.length} missing`}`;
}

/**
 * Why nothing runs, those words first, the names marked (`plainSentence` for
 * a person): `Group A: new clusters. Cluster "3" of "leiden" is not the
 * cluster this was set up with. Choose again.` To an action that names a
 * category now (`offered`), what there is instead.
 *
 * @param {string} label
 * @param {GoneGroups} gone
 * @param {{offered?: boolean}} [how]
 * @returns {string}
 */
export function goneSentence(label, { names, other, listed }, { offered = false } = {}) {
  const [one, several] = listed.noun;
  if (listed.owner === null) return `${goneWords(label, { names, other, listed })}. The highlight page whose cells it names is no longer there. Choose again.`;
  if (other) {
    const group = countNoun(names.length, ...numberedNoun(listed));
    return `${goneWords(label, { names, other, listed })}. ${upperFirst(group)} ${listNames(names.map(categoryDisplayName))} of ${listed.owner} ${countNoun(names.length, 'is', 'are')} not the ${group} this was set up with. Choose again.`;
  }
  const lacks = `${upperFirst(listed.owner)} has no ${countNoun(names.length, one, several)} ${listNames(names.map(categoryDisplayName))}`;
  if (!offered) return `${goneWords(label, { names, other, listed })}. ${lacks}. Choose again.`;
  const there = listed.names.length;
  return `${label}: ${lacks}; its ${countNoun(there, one, several)} ${countNoun(there, 'is', 'are')} ${listNames(listed.names.map(categoryDisplayName))}.`;
}

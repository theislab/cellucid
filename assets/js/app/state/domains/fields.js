/**
 * @fileoverview How a state domain value names a field, and finds it again.
 *
 * A field is `{source, key}` with the key the dataset gave it (its original
 * key, `_originalKey`, whatever it is shown as after a rename), or, for a
 * field the person or a notebook made, `{source, user}` with its id
 * (`_userDefinedId`, kept by the `field-overlays` domain). So renaming a field
 * changes the `field-overlays` value only: the filters, colors and active
 * field that name it are unchanged, and a rename undone or redone leaves them
 * alone. A feature of a modality the data mapping does not map is a gene of
 * that name (`prot:CD3`, `managers/modality-features.js`). Never a position: a field's index moves when the inventory does.
 *
 * **Numbered groups.** Cluster 3 of a Leiden means the third cluster of that
 * run and nothing in another, so what names a category of such a column says
 * which groups it means: its reference carries `of`, the digest of the
 * column's values (`groupsRef`). Where the values here have another one, the
 * filter, the colors, the names and the order are left out and said (`left-out.js`),
 * and a highlight keeps its cells and names no category (`showsGroupsOf`,
 * the one place that decides). A category with a name of its own ("B cell")
 * carries none and applies by its name, whatever cells it holds now. A
 * numbered column of a table (program 3 of a table of gene programs) is
 * held to the table's values the same way, itself and not its categories:
 * its filter, its colors and the name a person gave it. Which columns and
 * tables are numbered their methods declare (`define-method.js` `groups`).
 * Clusters are never matched to clusters by the cells they share.
 *
 * @module app/state/domains/fields
 */

import { datasetKeyOf, isReadFromFile } from '../../utils/field-identity.js';
import { abortReason, awaitWithSignal, onAbort, throwIfAborted } from '../../../utils/abort.js';
import { categoryDisplayName, listNames, namedError, quoteName } from '../../actions/targets/names.js';
import { upperFirst } from '../../../utils/text-case.js';
import { reportLeftOut } from './left-out.js';

/**
 * @param {object} field
 * @param {'obs'|'var'} source
 * @returns {{source: 'obs'|'var', key: string}|{source: 'obs'|'var', user: string}}
 */
export function fieldRef(field, source) {
  return isReadFromFile(field) ? { source, key: datasetKeyOf(field) } : { source, user: field._userDefinedId };
}

/**
 * The reference by which a value names categories of `field`: with `of`, the
 * digest of the values whose groups they are, where they are numbered.
 *
 * @param {object} field
 * @param {'obs'|'var'} source
 */
export function groupsRef(field, source) {
  const ref = fieldRef(field, source);
  return typeof field._groupsOf === 'string' ? { ...ref, of: field._groupsOf } : ref;
}

/**
 * Whether the groups `field` shows are the ones a value names (`of`,
 * `groupsRef`). While its values are not here (`_groupsOf` null) they are
 * taken to be: they are held to it once they are (`adoptNumberedGroups`). A
 * column of no numbered groups (`_groupsOf` absent) is another one, under
 * the key of the one named.
 *
 * @param {object} field
 * @param {string|undefined} of
 */
export function showsGroupsOf(field, of) {
  return of === undefined || field._groupsOf === null || field._groupsOf === of;
}

/**
 * `entry` (a view's filter or colors of `field`) where it is of the groups
 * the field shows; else null, and it is reported left out.
 *
 * @template {{field: {of?: string}}} E
 * @param {object} field - Loaded
 * @param {E|null} entry
 * @param {{domain: string, what: 'filter'|'colors'}} part
 * @returns {E|null}
 */
export function entryOfGroupsHere(field, entry, { domain, what }) {
  const of = entry?.field.of;
  if (of === undefined || showsGroupsOf(field, of)) return entry;
  reportLeftOut([{ domain, ...leftOutOf(field), of, what }]);
  return null;
}

/** What a person is told is not what it was (`left-out.js`): a labeling by its name, its clusters; a table's column by the table, its columns. */
export const leftOutOf = field => ((field.obsm ?? null) === null ? { field: field.key, parts: 'clusters' } : { field: field.obsm.key, parts: 'columns' });

/**
 * Tell each obs field, in every view, whose numbered groups it shows, after
 * the dataset's fields were listed (`dataset-fields.js` `adoptObsFields`),
 * and drop the names and the order a person gave to a numbered column, or to
 * groups, it shows no more. They go unsaid with a column another one replaced, as its filter and colors do;
 * they are said to be left out where the column stays and its values, made
 * just now, came out different.
 *
 * @param {any} state
 * @param {ReadonlyMap<string, string|null>} groups - The digest of each
 *   numbered column's values here (of a table's: the table's), by its key (`computed-data.js` `numberedGroupsOf`)
 */
export function adoptNumberedGroups(state, groups) {
  const made = new Set();
  for (const owner of [state, ...state.viewContexts.values()]) {
    for (const field of owner.obsData?.fields ?? []) {
      if (field === null || typeof field !== 'object' || field._isUserDefined === true) continue;
      const key = field._originalKey || field.key;
      if (field._groupsOf === null && typeof groups.get(key) === 'string') made.add(key);
      if (groups.has(key)) field._groupsOf = groups.get(key);
      else delete field._groupsOf;
    }
  }
  if (!leaveOutNames(state, key => made.has(key))) return;
  state.applyFieldOverlays();
  for (const context of state.viewContexts.values()) state._applyOverlaysToFields(context.obsData?.fields ?? null, 'obs');
}

/**
 * Drop from the registry the names and orders given to numbered columns, and
 * to groups, their columns do not show, each reported left out where `said` holds of its
 * column. Whether any was dropped: the fields then take their names again
 * (`applyFieldOverlays`).
 *
 * @param {any} state
 * @param {(key: string) => boolean} [said]
 * @returns {boolean}
 */
export function leaveOutNames(state, said = () => true) {
  const registry = state.getRenameRegistry();
  let dropped = false;
  for (const { field: key, of, what } of registry.groupsNamed('obs')) {
    const found = findField(state, { source: 'obs', key });
    if (found === null || showsGroupsOf(found.field, of)) continue;
    registry.leaveOutNames('obs', key, of);
    dropped = true;
    if (said(key)) reportLeftOut([{ domain: 'field-overlays', ...leftOutOf(found.field), of, what }]);
  }
  return dropped;
}

/** A string that names one field reference (a Map key, a sort key). */
export function refId(ref) {
  return ref.user === undefined ? `${ref.source}\u0000k\u0000${ref.key}` : `${ref.source}\u0000u\u0000${ref.user}`;
}

/**
 * The field a value names by the name it shows it under (`source` `obs` or
 * `var`): a user field of that name not deleted (`{source, user}`), else
 * the dataset's field shown under it, by its own key (`{source, key}`: a
 * rename's original key, or the name itself), as `fields.js` names fields.
 *
 * @param {{userFields: any[], renamedFields: any[]}} value
 * @param {'obs'|'var'} source
 * @param {string} name
 * @returns {{source: string, user: string}|{source: string, key: string}}
 */
export function fieldNamedIn(value, source, name) {
  const user = value.userFields.find(item => item.source === source && item.key === name && item.deleted !== true);
  if (user !== undefined) return { source, user: user.id };
  const renamed = value.renamedFields.find(entry => entry.source === source && entry.name === name);
  return { source, key: renamed?.key ?? name };
}

/**
 * Which category of a field a label shown under it is, by what no rename
 * changes, in the `field-overlays` value `names` of the same state: a
 * category of a field of the dataset by its own label (a rename's
 * original), one of a user field by its place among the field's
 * categories (`{at}`, its code; a user field's categories are renamed in
 * place). A label no category is shown under (one held for cells not open)
 * is itself.
 *
 * @param {{source: string, key?: string, user?: string}} ref
 * @param {string} label
 * @param {any} names
 */
export function categoryIdentity(ref, label, names) {
  if (ref.user !== undefined) {
    const at = names.userFields.find(item => item.id === ref.user)?.categories?.indexOf(label) ?? -1;
    return at === -1 ? { label } : { at };
  }
  const renamed = names.renamedCategories.find(entry => entry.source === ref.source && entry.field === ref.key && entry.name === label);
  return { label: renamed === undefined ? label : renamed.category };
}

/** Compare two references for a canonical order: source, then dataset before user, then name. */
export function compareRefs(a, b) {
  const x = refId(a);
  const y = refId(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

/**
 * Every field of one inventory by reference.
 *
 * @param {object|null} data - `obsData` or `varData`
 * @param {'obs'|'var'} source
 * @returns {Map<string, {field: object, index: number}>}
 */
function fieldsByRef(data, source) {
  const out = new Map();
  const fields = data?.fields ?? [];
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index];
    if (field === null || typeof field !== 'object') continue;
    out.set(refId(fieldRef(field, source)), { field, index });
  }
  return out;
}

/**
 * The field a reference names in one view, with its index, or null.
 *
 * @param {object} owner - The state, or a view context
 * @param {object} ref
 * @param {{obs?: Map, var?: Map}} [cache] - Lookups made once per restore
 */
export function findField(owner, ref, cache = {}) {
  const map = cache[ref.source] ??= fieldsByRef(ref.source === 'var' ? owner.varData : owner.obsData, ref.source);
  return map.get(refId(ref)) ?? null;
}

/**
 * The name a person sees for a field reference, from the open dataset when
 * it has the field (a renamed field reads as it is shown), else from the
 * reference itself.
 *
 * @param {object|null} state
 * @param {object|null} ref
 */
export function fieldName(state, ref) {
  if (ref === null) return 'nothing';
  const found = state === null ? null : findField(state, ref);
  if (found !== null) return found.field.key;
  return ref.key ?? ref.user;
}

/** Whether a field holds what it needs read: its values, or its codes and categories. */
export function isReadField(field) {
  return field.loaded === true && (field.kind !== 'category' || Array.isArray(field.categories));
}

/**
 * Load a field of the focused view (its values or codes and categories), the
 * way the app does before it uses one. `signal` (a session load the person
 * can cancel) stops the read.
 *
 * @param {object} state
 * @param {object} ref
 * @param {{field: object, index: number}} found
 * @param {AbortSignal|null} [signal]
 */
export async function loadField(state, ref, found, signal = null) {
  throwIfAborted(signal);
  const { field, index } = found;
  if (isReadField(field)) return;
  if (ref.source === 'var') await state.ensureVarFieldLoaded(index, { silent: true, signal });
  else await state.ensureFieldLoaded(index, { silent: true, signal });
}

/**
 * Load several fields of the focused view at once (`loadField`). The first
 * read that fails stops the others, and resolves only once every one has
 * settled, so nothing goes on reading after the restore has failed. Resolves
 * with every one read: a field the memory model released while another was
 * still being read (the page hidden meanwhile: `field/residency.js`) is read
 * again, and the caller uses them in the same turn.
 *
 * @param {object} state
 * @param {object[]} refs
 * @param {Array<{field: object, index: number}>} found - each ref's field
 * @param {AbortSignal|null} [signal]
 */
export async function loadFields(state, refs, found, signal = null) {
  const together = new AbortController();
  const stop = onAbort(signal, () => together.abort(abortReason(signal)));
  try {
    do {
      const reads = refs.map((ref, i) => loadField(state, ref, found[i], together.signal).catch(error => {
        together.abort(error);
        throw error;
      }));
      const settled = await Promise.allSettled(reads);
      const failed = settled.find(outcome => outcome.status === 'rejected');
      if (failed !== undefined) throw signal?.aborted ? abortReason(signal) : failed.reason;
    } while (found.some(({ field }) => !isReadField(field)));
  } finally {
    stop();
  }
}

/**
 * Wait for the gene list, as a field of genes needs it, or until `signal`
 * stops the restore. The features of other modalities `refs` name are fields
 * of it then too (`openFeatures`).
 */
export async function whenGenesListed(state, refs, signal = null) {
  await awaitWithSignal(state.whenGenesListed(), signal);
  await awaitWithSignal(state.openFeatures(refs.flatMap(ref => (ref?.source === 'var' && ref.key !== undefined ? [ref.key] : [])), { signal }), signal);
}

/**
 * Resolve a reference in the focused view, or say plainly why it cannot be.
 *
 * @param {object} state
 * @param {object} ref
 * @param {object} cache
 * @param {string} what - What needed it ("a filter", "the colors")
 */
export function requireField(state, ref, cache, what) {
  const found = findField(state, ref, cache);
  if (found === null) {
    const name = ref.key ?? ref.user;
    throw namedError(RangeError, 'named-field-missing', `${upperFirst(what)} names the ${ref.source} field ${quoteName(name)}, which this dataset does not have now.`);
  }
  return found;
}

/**
 * Where each category label of a categorical field is (label → position),
 * read once for a restore that checks and applies labels.
 *
 * @param {object} field - a categorical field, loaded
 * @returns {Map<string|boolean, number>}
 */
export function categoryPlaces(field) {
  const places = new Map();
  const categories = field.categories;
  const count = categories.length;
  for (let index = 0; index < count; index++) places.set(categories[index], index);
  return places;
}

/**
 * Refuse a value that names a category its field does not have. A field
 * whose categories are what its open cells hold (`discovered`: a text or
 * boolean column on a subsample) may lack a label the value was captured
 * with, which is then held until cells holding it open
 * (`pending-categories.js`); any other field's dictionary is the dataset's,
 * so a label it lacks belongs to another dataset (a category renamed in a
 * re-export) and is refused by name, before anything is changed.
 *
 * @param {object} field - a categorical field, loaded
 * @param {Map<string|boolean, number>} places - `categoryPlaces(field)`
 * @param {Iterable<string|boolean>} labels
 * @param {string} what - What names them ("A filter", "A color")
 */
export function requireCategoriesOf(field, places, labels, what) {
  if (field.discovered === true) return;
  for (const label of labels) {
    if (places.has(label)) continue;
    throw namedError(RangeError, 'named-category-missing',
      `${what} names the category ${quoteName(categoryDisplayName(label))}, which ${quoteName(field.key)} no longer has; `
      + `its categories are ${listNames([...places.keys()].map(categoryDisplayName))}.`,
    );
  }
}

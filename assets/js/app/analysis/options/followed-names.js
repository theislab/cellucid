/**
 * @fileoverview The names an analysis's settings hold, followed when the
 * person renames what they name.
 *
 * A setting names a field, a gene, a category or a highlight page as it is
 * shown. The same thing under another name is still what the person chose: a
 * rename made here puts the new name in place of the old one, in the step
 * that renames, and nothing is missing and nothing is run again.
 *
 * Each thing has a **lasting name** no rename changes: a column's or a
 * gene's key in the file, a category's label there, the id of a field the
 * person made. A category of such a field is known by its cells: the one that
 * holds the cells another held is that one, however the field was given
 * again. `namesShown` takes what the page calls each now, `renames`
 * what differs between two such takings, `followed` gives the settings
 * under the later names, and `followedProvenance` what a shown result was
 * computed on, so a rename leaves it current. The result's own names go with
 * them (`shared/result-names.js`).
 *
 * What is saved holds the names of its own state, as the filters do
 * (`state/domains/field-overlays.js` keeps that state's renames beside it),
 * so a state put back is right with the names put back with it. `namesLeft`
 * takes the names a step of the history left, for a result read from there.
 *
 * Numbered clusters another run put its own in place of (`state/domains/fields.js`,
 * "Numbered groups") keep, in what names them, the names they had last: the
 * field's no longer are theirs, and what the others are called is no name of
 * theirs.
 *
 * A name nothing here has (another dataset's) stays as it is, and is said as
 * missing (`named-groups.js`).
 *
 * Pure: it reads the page's state and changes nothing.
 *
 * @module analysis/options/followed-names
 */

import { getRestOfPageName } from '../shared/page-derivation-utils.js';
import { renamedValue } from './option-schema.js';
import { showsGroupsOf } from '../../state/domains/fields.js';

/** @typedef {'obs'|'var'} Source */

/**
 * Of an option whose groups are of no field another option names (a result's
 * cell types), the lasting name of the field they follow, or null.
 * @typedef {(entry: {key: string}) => string|null} GroupsOf
 */

/**
 * The digest of the numbered groups an option names some of, `field` the name
 * the settings have for their field (null: none names it); undefined where it
 * is not known, or they have names of their own.
 * @typedef {(entry: {key: string}, field: string|null) => string|undefined} ClustersOf
 */

/** What a field the person made says of the cells; no codes and no categories: a number's. @typedef {{categories: ReadonlyArray<unknown>, codes: ArrayLike<number>|null}} MadeGroups */

/**
 * What the page calls things now, those alone whose name is not their
 * lasting one: by source, the lasting name of each name shown and back; and
 * of each field of the dataset, by its lasting name, the same of its
 * categories, with the digest of the numbered groups a name was given to (`of`, by the lasting
 * name); `made`, by the id of each field the person made, its categories and
 * each cell's code; `numbered`, the digest of the numbered
 * groups a field shows, by its lasting name; `pages`, by the id of each
 * highlight page, its name.
 * @typedef {{pages: Map<string, string>, made: Map<string, MadeGroups>, numbered: Map<string, string|null>, lasting: Record<Source, Map<string, string>>, shown: Record<Source, Map<string, string>>,
 *   categories: Map<string, {lasting: Map<string, string>, shown: Map<string, string>, of: Map<string, string>}>}} NamesShown
 */

/**
 * @typedef {{field: (source: Source, name: string) => string, category: (lastingField: string, label: string, of?: string) => string,
 *   lastingField: (name: string) => string, page: (name: string) => string,
 *   relabeled: (lastingField: string, of: string|undefined) => Array<{was: string, now: string}>}} Renames - Each takes a name
 *   as it was shown before, a category of numbered groups with their digest `of` where it is known; `relabeled`: the categories
 *   of a field called otherwise since, of numbered groups the names given to those of the digest `of`
 */

/** No name yet, with what notes a field's and a category's. @returns {{names: NamesShown, note: Function, noteCategory: Function}} */
function noNames() {
  const names = { pages: new Map(), made: new Map(), numbered: new Map(), lasting: { obs: new Map(), var: new Map() }, shown: { obs: new Map(), var: new Map() }, categories: new Map() };
  const note = (source, name, lasting) => {
    if (name === lasting) return;
    names.lasting[source].set(name, lasting);
    names.shown[source].set(lasting, name);
  };
  const noteCategory = (field, label, lasting, digest = undefined) => {
    if (label === lasting) return;
    if (!names.categories.has(field)) names.categories.set(field, { lasting: new Map(), shown: new Map(), of: new Map() });
    const labels = names.categories.get(field);
    labels.lasting.set(String(label), String(lasting));
    labels.shown.set(String(lasting), String(label));
    if (digest !== undefined) labels.of.set(String(lasting), digest);
  };
  return { names, note, noteCategory };
}

/**
 * The names a step of the history left, to hold against those of the page
 * now (`renames`). A category of a field the person made has the name it had
 * then for its lasting one: that value keeps no other.
 *
 * @param {{renamedFields: any[], renamedCategories: any[], userFields: any[]}} overlays - Its `field-overlays` (`state/domains/field-overlays.js`)
 * @param {{pages: Array<{id: string, name: string}>}} highlights - Its `highlights`
 * @returns {NamesShown}
 */
export function namesLeft({ renamedFields, renamedCategories, userFields }, { pages }) {
  const { names, note, noteCategory } = noNames();
  for (const { source, key, name } of renamedFields) note(source, name, key);
  for (const { id, source, key, categories = null } of userFields) {
    names.made.set(id, categories === null ? null : new Set(categories.map(String)));
    note(source, key, id);
  }
  for (const { source, field, category, name, of } of renamedCategories) if (source === 'obs') noteCategory(field, name, category, of);
  for (const { id, name } of pages) names.pages.set(id, name);
  return names;
}

/**
 * @param {any} state - The page's state (`DataState`), or null before there is one
 * @param {(field: any) => string} [nameOf] - What a setting calls a field of the cells (Compute's call a column by its key in the file)
 * @returns {NamesShown}
 */
export function namesShown(state, nameOf = field => field.key) {
  const { names, note, noteCategory } = noNames();
  for (const field of state?.obsData?.fields ?? []) {
    if (!field || field._isDeleted === true) continue;
    const own = field._isUserDefined === true;
    if (own) names.made.set(field._userDefinedId, { categories: [...field.categories ?? []], codes: field.codes ?? null });
    note('obs', nameOf(field), own ? field._userDefinedId : field._originalKey ?? field.key);
    if (field._groupsOf !== undefined) names.numbered.set(field._originalKey ?? field.key, field._groupsOf);
  }
  // The renames of the file's own, of fields whose categories are not read yet too.
  const { fields = [], categories = [] } = state?.getRenameRegistry?.().toEntries() ?? {};
  for (const { source, key, name } of fields) if (source === 'var') note('var', name, key);
  for (const { key, _userDefinedId } of state?.getUserDefinedFieldsRegistry?.().getAllFieldsForSource('var') ?? []) {
    names.made.set(_userDefinedId, { categories: [], codes: null });
    note('var', key, _userDefinedId);
  }
  for (const { source, field, category, name, of } of categories) if (source === 'obs') noteCategory(field, name, category, of);
  for (const { id, name } of state?.getHighlightPages?.() ?? []) names.pages.set(id, name);
  return names;
}

/** Whether the name a category of a field has is one given to other numbered groups than those of the digest `of`. */
function isOfOthers(names, lastingField, label, of) {
  const to = names.categories.get(lastingField)?.of.get(label);
  return to !== undefined && of !== undefined && to !== of;
}

/**
 * What the page calls a category of a field now, by its label in the file;
 * of numbered groups (`of`, their digest) a name given to others is none of
 * theirs.
 *
 * @param {NamesShown} names
 * @param {string} lastingField
 * @param {string} label
 * @param {string|null|undefined} of
 * @returns {string}
 */
export function labelNow(names, lastingField, label, of) {
  return isOfOthers(names, lastingField, label, of) ? label : names.categories.get(lastingField)?.shown.get(label) ?? label;
}

const sameNames = (a, b) => a.size === b.size && [...a].every(([name, lasting]) => b.get(name) === lasting);

/** The highlight pages called otherwise now, and the rest of each, by the names they had; a name two pages had says neither. */
function pagesRenamed(before, now) {
  const had = [...before.values()];
  return new Map([...before].filter(([id, was]) => now.has(id) && now.get(id) !== was && had.indexOf(was) === had.lastIndexOf(was))
    .flatMap(([id, was]) => [[was, now.get(id)], [getRestOfPageName(was), getRestOfPageName(now.get(id))]]));
}

/** By the codes of a field's cells, with those it was given since: its groups that are groups still. @type {WeakMap<object, {now: object, groups: Int32Array}>} */
const keptGroups = new WeakMap();

/**
 * The group since of each group before that holds its cells, no more and no
 * fewer; -1 of any other. Asked by every analysis at one change, worked out once.
 * @param {{codes: ArrayLike<number>, categories: ReadonlyArray<unknown>}} before
 * @param {{codes: ArrayLike<number>, categories: ReadonlyArray<unknown>}} now
 * @returns {Int32Array}
 */
function groupsKept(before, now) {
  const known = keptGroups.get(before.codes);
  if (known?.now === now.codes) return known.groups;
  // The last place of each is the cells without a category.
  const [none, noneNow] = [before.categories.length, now.categories.length];
  const [UNSEEN, SEVERAL] = [-1, -2];
  const [groups, from] = [new Int32Array(none + 1).fill(UNSEEN), new Int32Array(noneNow + 1).fill(UNSEEN)];
  const cells = before.codes.length === now.codes.length ? now.codes.length : 0;
  for (let cell = 0; cell < cells; cell++) {
    const [was, is] = [Math.min(before.codes[cell], none), Math.min(now.codes[cell], noneNow)];
    if (groups[was] !== is) groups[was] = groups[was] === UNSEEN ? is : SEVERAL;
    if (from[is] !== was) from[is] = from[is] === UNSEEN ? was : SEVERAL;
  }
  groups.forEach((is, was) => { if (is < 0 || from[is] !== was) groups[was] = UNSEEN; });
  keptGroups.set(before.codes, { now: now.codes, groups });
  return groups;
}

/** What each category of a field the person made is called since, those alone called otherwise. @param {MadeGroups} before @param {MadeGroups} now @returns {Map<string, string>} */
function madeRenamed(before, now) {
  const renamed = new Map();
  const { codes } = before;
  if (codes === null || now.codes === null) return renamed;
  const kept = codes === now.codes ? null : groupsKept({ ...before, codes }, { ...now, codes: now.codes });
  before.categories.forEach((label, code) => {
    const name = now.categories[kept === null ? code : kept[code]];
    if (name !== undefined && String(name) !== String(label)) renamed.set(String(label), String(name));
  });
  return renamed;
}

/**
 * What was renamed between two takings; null where nothing was.
 *
 * @param {NamesShown} before
 * @param {NamesShown} now
 * @returns {Renames|null}
 */
export function renames(before, now) {
  const fields = [...new Set([...before.categories.keys(), ...now.categories.keys()])];
  const labels = (names, field) => names.categories.get(field)?.lasting ?? new Map();
  const given = (names, field) => names.categories.get(field)?.of ?? new Map();
  const pages = pagesRenamed(before.pages, now.pages);
  const made = new Map([...before.made].flatMap(([id, groups]) => (now.made.has(id) ? [[id, madeRenamed(groups, now.made.get(id))]] : [])).filter(([, renamed]) => renamed.size > 0));
  if (sameNames(before.lasting.obs, now.lasting.obs) && sameNames(before.lasting.var, now.lasting.var)
    && pages.size === 0 && made.size === 0 && fields.every(field => sameNames(labels(before, field), labels(now, field)) && sameNames(given(before, field), given(now, field)))) return null;
  const lastingField = name => before.lasting.obs.get(name) ?? name;
  /** Whether the name a category had was one of numbered groups its field shows no more: it went with them. */
  const wentWith = (field, label) => {
    const of = before.categories.get(field)?.of.get(label);
    return of !== undefined && !showsGroupsOf({ _groupsOf: now.numbered.get(field) }, of);
  };
  return {
    lastingField,
    page: name => pages.get(name) ?? name,
    relabeled(field, of) {
      if (before.made.has(field)) return [...made.get(field) ?? []].map(([was, called]) => ({ was, now: called }));
      const lasting = new Set([before, now].flatMap(names => [...(names.categories.get(field)?.shown.keys() ?? [])]));
      // Clusters made since took the label, and their name its name's place: the ones before keep theirs.
      return [...lasting].filter(label => !isOfOthers(now, field, label, of) && !wentWith(field, label))
        .map(label => ({ was: labelNow(before, field, label, of), now: labelNow(now, field, label, of) }))
        .filter(name => name.was !== name.now);
    },
    field(source, name) {
      const lasting = before.lasting[source].get(name);
      // Shown under its own name, or by nothing then: the thing of that name in the file was called otherwise.
      if (lasting === undefined) return before.shown[source].has(name) ? name : now.shown[source].get(name) ?? name;
      // Under its own name again: its key in the file. A field the person made and removed since keeps the name it had.
      return now.shown[source].get(lasting) ?? (before.made.has(lasting) ? name : lasting);
    },
    category(field, label, of = undefined) {
      if (before.made.has(field)) return made.get(field)?.get(label) ?? label;
      const then = before.categories.get(field);
      const lasting = then?.lasting.get(label);
      if (lasting === undefined && then?.shown.has(label)) return label;
      if (isOfOthers(now, field, lasting ?? label, of) || wentWith(field, lasting ?? label)) return label;
      return now.categories.get(field)?.shown.get(lasting ?? label) ?? lasting ?? label;
    },
  };
}

/**
 * The settings under the names of now, by what the schema says each option
 * holds. An option of another dataset (`source: 'reference'`) holds that
 * one's names, which nothing here renames. A list of genes is what a person
 * wrote, matched to the genes by symbol and identifier when it is read
 * (`shared/gene-sets.js`), so it stays as written; a set of an option whose
 * sets are named after groups (`namedAfter`) that has a group's name is that
 * group's, and follows it.
 *
 * @template {Record<string, any>} T
 * @param {{entries: ReadonlyArray<any>}} schema
 * @param {T} options
 * @param {Renames} renamed
 * @param {GroupsOf} [groupsOf]
 * @param {ClustersOf} [clustersOf]
 * @returns {T}
 */
export function followed(schema, options, { field, lastingField, category }, groupsOf = () => null, clustersOf = () => undefined) {
  /** Categories an option names, of the field the settings call `name`. */
  const labels = (entry, name, given) => given.map(label => category(lastingField(name), label, clustersOf(entry, name)));
  const ofCells = name => (typeof name === 'string' && name !== '' ? field('obs', name) : name);
  const named = entry => {
    const value = options[entry.key];
    if (value === null || value === undefined || entry.source === 'reference') return value;
    switch (entry.kind) {
      case 'select':
        if (entry.categoryOf !== undefined && value !== '') return labels(entry, options[entry.categoryOf], [value])[0];
        return entry.names === 'obs' ? ofCells(value) : value;
      case 'groups': {
        if (value.mode !== 'subset') return value;
        const chosen = entry.categoryOf === undefined ? '' : options[entry.categoryOf];
        if (chosen !== '') return { ...value, ids: labels(entry, chosen, value.ids) };
        const of = groupsOf(entry);
        return of === null ? value : { ...value, ids: value.ids.map(label => category(of, label, clustersOf(entry, null))) };
      }
      case 'gene-sets': {
        if (entry.namedAfter === undefined) return value;
        const names = labels(entry, options[entry.namedAfter], value.map(({ name }) => name));
        return new Set(names).size === names.length ? value.map((set, at) => ({ ...set, name: names[at] })) : value;
      }
      case 'fields': case 'labelings': return Array.isArray(value) ? value.map(ofCells) : value;
      case 'labeling': case 'pseudotime': return ofCells(value);
      case 'variable': return { ...value, key: value.type === 'gene_expression' ? field('var', value.key) : ofCells(value.key) };
      case 'cells': case 'categories': case 'comparison': case 'cell':
        return typeof value === 'object' ? renamedValue(value, ofCells(value.field), label => labels(entry, value.field, [label])[0]) : value;
      default: return value;
    }
  };
  return /** @type {T} */ ({ ...options, ...Object.fromEntries(schema.entries.filter(({ key }) => Object.hasOwn(options, key)).map(entry => [entry.key, named(entry)])) });
}

/** The columns of the cells among arrays named by their paths (`obs/<name>`; null: one with none), by their names. @param {ReadonlyArray<{key: string|null}>} arrays */
export const columnsAmong = arrays => arrays.flatMap(({ key }) => (key?.startsWith('obs/') ? [key.slice(4)] : []));

/**
 * What a result was computed on (`shared/result-provenance.js`), under the
 * names of now: the settings that decided it, the pages it compared, and the
 * columns of the cells it read (`obs/<name>`), with the categories it read of
 * one.
 *
 * @template {{options: Record<string, any>, pages: Array<{name: string}>, arrays: Array<{key: string, among: string[]|null, read: any}>}} P
 * @param {{entries: ReadonlyArray<any>}} schema
 * @param {P} provenance
 * @param {Renames} renamed
 * @param {GroupsOf} [groupsOf]
 * @param {ClustersOf} [clustersOf]
 * @returns {P}
 */
export function followedProvenance(schema, provenance, renamed, groupsOf = () => null, clustersOf = () => undefined) {
  const array = each => {
    const [name] = columnsAmong([each]);
    if (name === undefined) return each;
    const of = renamed.lastingField(name);
    return { ...each, key: `obs/${renamed.field('obs', name)}`, among: each.among?.map(label => renamed.category(of, label, clustersOf(null, name))) ?? null };
  };
  return {
    ...provenance, options: followed(schema, provenance.options, renamed, groupsOf, clustersOf), pages: provenance.pages.map(page => ({ ...page, name: renamed.page(page.name) })),
    arrays: provenance.arrays.map(array),
  };
}

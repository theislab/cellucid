/**
 * @fileoverview What the records of `uns` call an obs column and its
 * categories once an apply or a copy renames them: the one rule over the table of those
 * records (`structure-homes.js` `GROUPINGS`), the same in cellucid-python
 * (`anndata_session/_groupings.py`) and cellucid-r (`R/groupings.R`).
 *
 * A group is found in a record by its category's name (a Marker genes
 * record's fields, the rows of an enrichment, a dendrogram's leaves, the
 * doublet scores of a sample) or by its place among the column's categories (PAGA's matrices, the sizes and
 * the colors). A rename keeps every place, so the names are what follows it:
 * each is read as a place in a list of what the column's categories were
 * called, and written as the category there is called now
 * (`categoryNamesAfter`).
 *
 * A record is renamed whole or left as it is: one two of whose groups would
 * take one name, or whose data frame would name a column as no store can,
 * keeps the names it was computed by. The samples of doublet scores are keys
 * of a mapping, which no store holds under every name: each is under its
 * category's name as a store can name it (`write/names.js` `portableNames`,
 * `NK_T` of `NK/T`), as the run writes it (`app/compute/kernels/scrublet.js`
 * `sampleKeysOf`), so it follows every rename. A column two of whose categories
 * were made one says nothing of the groups a record was computed by, and has
 * no names to give (its writer gives none).
 *
 * The groups of an enrichment of gene programs are the columns of a table of
 * `obsm`, which a person may name: they follow those as the others follow a
 * column's categories (`Grouping.of`).
 *
 * @module data/anndata/grouping-names
 */

import { columnNameWithin } from './element-slots.js';
import { groupingName, groupingOf, groupsKey } from './structure-homes.js';
import { folderKey, portableNames, requireElementKey } from './write/names.js';

/**
 * What the categories of a column are called: `lists`, the names they had at
 * one time each, by place, what the object holds now first; `after`, the names
 * they have once the apply or the copy is made, by the same places.
 *
 * @typedef {{lists: ReadonlyArray<ReadonlyArray<string>>, after: ReadonlyArray<string>}} CategoryNames
 */

/**
 * What a record's columns and categories are called: `columns`, each old name
 * of a column to its new one; `categoriesOf`, the names of the categories of
 * the column a record names (as it names it), or of the columns of the table
 * it names (`groupsKey`), or null where none is called otherwise.
 *
 * @typedef {{columns: ReadonlyMap<string, string>, categoriesOf: (column: string) => CategoryNames|null}} GroupingNames
 */

/**
 * What is said by column (`byColumn`, each by the name the cells present it,
 * `rna:leiden`) as the records of one `uns` name the columns: the dataset's
 * own (null) so, a modality's by the columns' keys there, and only its own
 * (`element-slots.js` `columnNameWithin`).
 *
 * @template T
 * @param {Iterable<readonly [string, T]>} byColumn
 * @param {string|null} modality
 * @returns {Map<string, T>}
 */
export function byColumnWithin(byColumn, modality) {
  const within = new Map();
  for (const [name, value] of byColumn) {
    const key = columnNameWithin(name, modality);
    if (key !== null) within.set(key, value);
  }
  return within;
}

/**
 * The new names of columns, each old one to its new one, as the records of one `uns` name them (`byColumnWithin`).
 *
 * @param {Iterable<readonly [string, string]>} names
 * @param {string|null} modality
 * @returns {Map<string, string>}
 */
export function columnNamesWithin(names, modality) {
  const within = new Map();
  for (const [was, name] of byColumnWithin(names, modality)) {
    const now = columnNameWithin(name, modality);
    if (now !== null) within.set(was, now);
  }
  return within;
}

/** Whether `names` stand in a list in its order: `places` are theirs in it, −1 for one it does not hold. */
const inOrder = places => places.filter(place => place >= 0).every((place, at, held) => at === 0 || held[at - 1] < place);

/**
 * Each category of a record that is called otherwise now, to that name. The
 * list the record's names are read by is the one that holds the most of them;
 * of several, one that holds them in order (two categories that took each
 * other's names are told apart by their places), then the first.
 *
 * @param {ReadonlyArray<string>} names - The categories as the record names them
 * @param {CategoryNames} categories
 * @returns {Map<string, string>}
 */
export function categoryNamesAfter(names, { lists, after }) {
  let best = { held: 0, ordered: false, places: /** @type {number[]} */ ([]) };
  for (const list of lists) {
    const placeOf = new Map(list.map((name, place) => [name, place]));
    const places = names.map(name => placeOf.get(name) ?? -1);
    const held = places.filter(place => place >= 0).length;
    const ordered = inOrder(places);
    if (held > best.held || (held === best.held && ordered && !best.ordered)) best = { held, ordered, places };
  }
  return new Map(best.places.flatMap((place, at) => (place >= 0 && place < after.length && after[place] !== names[at] ? [[names[at], after[place]]] : [])));
}

/** Each category's name as a key of a mapping, by place. */
const keysOf = names => portableNames(names, new Set());

/**
 * Whether a member can hold `names` in place of `held` (`as`, `GROUPINGS`): no two groups by one name, and, where the
 * names are paths of a store, each a path of its own (the names given to keys are: `keysOf`).
 */
function holds(names, held, as) {
  const paths = as === 'columns' || as === 'keys';
  if (new Set(paths ? names.map(folderKey) : names).size !== new Set(held).size) return false;
  if (as !== 'columns') return true;
  try {
    for (const name of names) requireElementKey(name, 'The group');
  } catch {
    return false;
  }
  return !names.includes('_index');
}

/**
 * The members of a record that name a column or its categories, each by its
 * path (joined by `/`) to the names it holds from now on; only those that
 * change.
 *
 * @param {import('./structure-homes.js').Grouping} row - The record's kind (`groupingOf`)
 * @param {(path: ReadonlyArray<string>) => ReadonlyArray<string>|null} namesAt - The names a member holds (a list of
 *   one for a text), or null where the record has no such member or it holds none
 * @param {GroupingNames} names
 * @returns {Map<string, string[]>}
 */
export function groupingRenames(row, namesAt, { columns, categoriesOf }) {
  const renames = new Map();
  for (const path of row.of === 'obs' ? row.names : []) {
    const to = columns.get(groupingName(namesAt(path)) ?? '');
    if (to !== undefined) renames.set(path.join('/'), [to]);
  }
  if (row.categories.length === 0) return renames;
  const of = groupingName(namesAt(row.names[0]));
  const categories = of === null ? null : categoriesOf(groupsKey(row, of));
  if (categories === null) return renames;
  // Every group any member names: the one a Marker genes record compares with is among no tested ones.
  const groups = new Set(row.categories.flatMap(({ path, except }) => (namesAt(path) ?? []).filter(name => name !== except)));
  // A key is read by its category's own name (as scanpy holds it in memory) or by the one a store can hold.
  const keyed = row.categories.some(({ as }) => as === 'keys');
  const after = categoryNamesAfter([...groups], keyed ? { lists: [...categories.lists, ...categories.lists.map(keysOf)], after: categories.after } : categories);
  const keys = keyed ? new Map(keysOf(categories.after).map((key, place) => [categories.after[place], key])) : null;
  const named = new Map();
  for (const { path, as, except } of row.categories) {
    const held = namesAt(path);
    if (held === null) continue;
    const next = held.map(name => (after.has(name) ? (as === 'keys' ? keys.get(after.get(name)) : after.get(name)) : name));
    if (next.every((name, at) => name === held[at])) continue;
    if (except !== null && [held[0], next[0]].includes(except)) continue;
    if (!holds(next, held, as)) return renames;
    named.set(path.join('/'), next);
  }
  return new Map([...renames, ...named]);
}

/** Whether a value is a record of members (not a list, not an array of numbers). */
function isMapping(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && !ArrayBuffer.isView(value);
}

/** The member of a record of plain values, a data frame's its column of that name; undefined where it has none. */
function memberOf(record, member) {
  if (!isMapping(record)) return undefined;
  if (isMapping(record.$frame)) return record.$frame.columns.find(column => column.name === member)?.values;
  return Object.hasOwn(record, member) ? record[member] : undefined;
}

/** `record` with the member at `path` set to `value`, every record on the way copied. */
function withMember(record, path, value) {
  const [member, ...rest] = path;
  const next = rest.length === 0 ? value : withMember(memberOf(record, member), rest, value);
  if (!isMapping(record.$frame)) return { ...record, [member]: next };
  return { $frame: { ...record.$frame, columns: record.$frame.columns.map(column => (column.name === member ? { ...column, values: next } : column)) } };
}

/** How a member of plain values holds names, by `as` (`GROUPINGS`): `read` them (null: it holds none), and `write` others in their places. */
const PLAIN_NAMES = Object.freeze({
  text: {
    read: value => (typeof value === 'string' ? [value] : Array.isArray(value) && value.every(name => typeof name === 'string') ? value : null),
    write: (value, names) => (typeof value === 'string' ? names[0] : names),
  },
  list: { read: value => (Array.isArray(value) && value.every(name => typeof name === 'string') ? value : null), write: (_, names) => names },
  fields: {
    read: value => value?.$records?.fields.map(field => field.name) ?? null,
    write: ({ $records }, names) => ({ $records: { ...$records, fields: $records.fields.map((field, at) => ({ ...field, name: names[at] })) } }),
  },
  columns: {
    read: value => value?.$frame?.columns.map(column => column.name) ?? null,
    write: ({ $frame }, names) => ({ $frame: { ...$frame, columns: $frame.columns.map((column, at) => ({ ...column, name: names[at] })) } }),
  },
  keys: {
    read: value => (isMapping(value) ? Object.keys(value) : null),
    write: (value, names) => Object.fromEntries(Object.values(value).map((item, at) => [names[at], item])),
  },
});

/**
 * A record of plain values (`uns` as a reader gives it, a record array as
 * `{$records}` and a data frame as `{$frame}`: `write/changes.js`) with each
 * member of its kind of `GROUPINGS` that names a column or its categories
 * naming them anew, in the form it was; the record itself when it names none
 * that is called otherwise.
 *
 * @template T
 * @param {T} record
 * @param {GroupingNames} names
 * @returns {T}
 */
export function renamedGrouping(record, names) {
  if (!isMapping(record)) return record;
  const at = path => path.reduce(memberOf, /** @type {any} */ (record));
  const row = groupingOf(path => at(path) !== undefined);
  if (row === null) return record;
  const formAt = new Map([...row.names.map(path => ({ path, as: 'text' })), ...row.categories].map(member => [member.path.join('/'), PLAIN_NAMES[member.as]]));
  const renames = groupingRenames(row, path => formAt.get(path.join('/')).read(at(path)), names);
  let out = record;
  for (const [key, to] of renames) {
    const path = key.split('/');
    out = withMember(out, path, formAt.get(key).write(at(path), to));
  }
  return out;
}

/**
 * @fileoverview The names an apply or a copy leaves the object's columns and
 * their categories under, and the ones they had before: what the records
 * that name them (`data/anndata/structure-homes.js` `GROUPINGS`) are held to,
 * the same in cellucid-python (`anndata_session/_groupings.py`) and
 * cellucid-r (`R/groupings.R`).
 *
 * An object keeps what earlier applies renamed (`uns['cellucid']
 * ['history_applied']`, each `Provenance.renamed`). The renames of one apply
 * are made at once (two names that change places are two renames of it), and
 * one apply's after another's.
 *
 * @module history/exports/names-after
 */

/** @typedef {{renamed: ReadonlyArray<{kind: string, column: string|null, from: string, to: string}>}} Applied - An earlier apply, as `history_applied` keeps it */

/**
 * Each name a record may give an obs column by that names another column
 * once this apply is made, to that column's name there:
 *
 * - a column this apply renames, to its new name;
 * - a name an earlier apply renamed (followed through every later one) that
 *   the object does not hold, to the name its column has now, as this apply
 *   leaves it: a record written now from the session names a column by the
 *   session's key, which may be one an earlier apply of another step renamed
 *   (a Marker genes result of a branch that never renamed it).
 *
 * @param {ReadonlyArray<string>} columns - The object's obs columns, the computed ones the apply writes among them
 * @param {ReadonlyMap<string, string>} rename - The columns this apply renames, each to its new name
 * @param {ReadonlyArray<Applied>} applied - Every earlier apply, oldest first
 * @returns {Map<string, string>}
 */
export function columnNamesAfter(columns, rename, applied) {
  const held = new Set(columns);
  /** Each name an earlier apply renamed, to the name its column has after every later one. */
  const now = new Map();
  for (const { renamed } of applied) {
    const made = new Map(renamed.filter(({ kind }) => kind === 'column').map(({ from, to }) => [from, to]));
    for (const [name, current] of now) if (made.has(current)) now.set(name, made.get(current));
    for (const [from, to] of made) now.set(from, to);
  }
  const names = new Map(rename);
  for (const [name, current] of now) {
    if (!held.has(name) && held.has(current)) names.set(name, rename.get(current) ?? current);
  }
  return names;
}

/**
 * What the categories of a column the object holds were called: `now`, then
 * before each earlier apply that renamed one of them, latest first, by the
 * same places. An apply that made two of them one ends the list: the
 * categories before it were others.
 *
 * @param {string} column - Its name in the object
 * @param {ReadonlyArray<string>} now - Its categories there
 * @param {ReadonlyArray<Applied>} applied - Every earlier apply, oldest first
 * @returns {string[][]}
 */
export function categoryLists(column, now, applied) {
  const lists = [[...now]];
  let name = column;
  for (const { renamed } of [...applied].reverse()) {
    const relabeled = renamed.filter(entry => entry.kind === 'category' && entry.column === name);
    if (relabeled.length > 0) {
      const was = new Map(relabeled.map(({ from, to }) => [to, from]));
      const before = lists[lists.length - 1].map(label => was.get(label) ?? label);
      if (was.size < relabeled.length || new Set(before).size < before.length) break;
      lists.push(before);
    }
    name = renamed.find(entry => entry.kind === 'column' && entry.to === name)?.from ?? name;
  }
  return lists;
}

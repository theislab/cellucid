/**
 * The name rule of an obsm column field: one column of one `obsm` element
 * offered as a field of the cells, named by its element's key and the
 * column, `<key>[<column>]`.
 *
 * - Column `i` of an array is `<key>[i]`, counted from 0 without leading
 *   zeros, as the layouts the app shows are spelled (`X_pca[0,1]`) and as
 *   NumPy indexes (`adata.obsm['X_pca'][:, 3]`); a one-dimensional array is
 *   one column, `<key>[0]`.
 * - A data frame's column is `<key>[<name>]`, by its name, as pandas
 *   indexes (`adata.obsm['palantir_fate_probabilities']['Beta']`).
 * - A key of that form held by an `obs` column (stored, computed, pulled
 *   from a modality, or a person's own field) is that column: the obsm
 *   column is not offered under it, as MuData leaves out a modality column
 *   whose name the global `obs` holds.
 * - A field key names an obsm column when exactly one way of splitting it
 *   at a `[` before its final `]` names one: two elements whose columns
 *   would share a name (an `obsm` key that itself ends in `[…]`, a frame
 *   column holding `[`) make the name offered for neither. No order of the
 *   `obsm` keys is consulted, so every language that holds the rule agrees
 *   without knowing how a reader orders `obsm`.
 *
 * Pure, import-free. Python (`cellucid/anndata_session/_obsm_fields.py`)
 * and R (`R/obsm-fields.R`) hold the same rule; `tests/fixtures/
 * obsm-column-fields.json` (written by `scripts/generate-protocol-documents.mjs`
 * from this module) is the cases each repository's test runs.
 *
 * An entry is what the rule knows of one `obsm` element: `{key, kind:
 * 'array', width}` (a one-dimensional array has width 1) or `{key, kind:
 * 'frame', columns}`.
 *
 * @module data/obsm-column-fields
 */

/**
 * @typedef {{key: string, kind: 'array', width: number}|{key: string, kind: 'frame', columns: ReadonlyArray<string>}} ObsmColumnEntry
 * @typedef {{key: string, obsm: string, column: number|string}} ObsmColumnField
 * @typedef {ObsmColumnField & {reason: 'obs'|'ambiguous'}} UnlistedObsmColumn
 */

/** A column of an array named as a field: a whole number from 0, no leading zeros. */
const ARRAY_COLUMN = /^(?:0|[1-9][0-9]*)$/;

/**
 * The field key of one column of an `obsm` element.
 *
 * @param {string} key - The `obsm` key (a modality's as `<m>:<key>`)
 * @param {number|string} column - An array's column from 0, or a frame's column name
 * @returns {string}
 */
export function obsmColumnKey(key, column) {
  return `${key}[${column}]`;
}

/** One entry, checked. @param {any} entry @param {number} index @returns {ObsmColumnEntry} */
function requireEntry(entry, index) {
  if (entry === null || typeof entry !== 'object' || typeof entry.key !== 'string' || entry.key === '') {
    throw new TypeError(`obsm entry ${index} names its key, a non-empty string.`);
  }
  if (entry.kind === 'array') {
    if (!Number.isSafeInteger(entry.width) || entry.width < 0) throw new TypeError(`obsm['${entry.key}'] has a width of whole columns, not ${String(entry.width)}.`);
    return entry;
  }
  if (entry.kind === 'frame') {
    if (!Array.isArray(entry.columns) || entry.columns.some(column => typeof column !== 'string')) {
      throw new TypeError(`obsm['${entry.key}'] lists its columns by name.`);
    }
    return entry;
  }
  throw new TypeError(`obsm['${entry.key}'] is an array or a frame, not '${String(entry.kind)}'.`);
}

/**
 * Each column of the entries, in their order and each element's columns in
 * order: its element and its column.
 *
 * @param {ReadonlyArray<ObsmColumnEntry>} entries
 * @returns {Generator<{obsm: string, column: number|string}>}
 */
function* columnsOf(entries) {
  for (let index = 0; index < entries.length; index++) {
    const entry = requireEntry(entries[index], index);
    if (entry.kind === 'array') for (let column = 0; column < entry.width; column++) yield { obsm: entry.key, column };
    else for (const column of entry.columns) yield { obsm: entry.key, column };
  }
}

/**
 * The obsm column fields of the entries, in their order and each element's
 * columns in order, and the columns not offered, each in its place with
 * why: `'obs'`, an obs column holds the name; `'ambiguous'`, a column of
 * another element has it too (each of them is listed so).
 *
 * @param {ReadonlyArray<ObsmColumnEntry>} entries
 * @param {Iterable<string>} obsKeys - The keys `obs` holds as the dataset presents it, the person's own fields among them
 * @returns {{fields: ObsmColumnField[], unlisted: UnlistedObsmColumn[]}}
 */
export function obsmColumnFields(entries, obsKeys) {
  const obs = obsKeys instanceof Set ? obsKeys : new Set(obsKeys);
  /** How many columns each name is made by. */
  const made = new Map();
  for (const { obsm, column } of columnsOf(entries)) {
    const key = obsmColumnKey(obsm, column);
    made.set(key, (made.get(key) ?? 0) + 1);
  }
  /** @type {ObsmColumnField[]} */
  const fields = [];
  /** @type {UnlistedObsmColumn[]} */
  const unlisted = [];
  for (const { obsm, column } of columnsOf(entries)) {
    const key = obsmColumnKey(obsm, column);
    if (made.get(key) > 1) unlisted.push({ key, obsm, column, reason: 'ambiguous' });
    else if (obs.has(key)) unlisted.push({ key, obsm, column, reason: 'obs' });
    else fields.push({ key, obsm, column });
  }
  return { fields, unlisted };
}

/**
 * The obsm column a field key names among the entries, by the rule: the
 * one split of it at a `[` before its final `]` whose key is an entry and
 * whose column is one of that entry's; null when none is, or more than one.
 * Whether `obs` holds the key is the caller's to ask first.
 *
 * @param {string} fieldKey
 * @param {ReadonlyArray<ObsmColumnEntry>|Map<string, ObsmColumnEntry>} entries - A list, or entries by key in a `Map`
 * @returns {{key: string, column: number|string}|null}
 */
export function parseObsmColumnKey(fieldKey, entries) {
  if (typeof fieldKey !== 'string' || !fieldKey.endsWith(']')) return null;
  const byKey = entries instanceof Map ? entries : new Map(entries.map((entry, index) => [requireEntry(entry, index).key, entry]));
  let found = null;
  for (let at = fieldKey.indexOf('[', 1); at !== -1 && at < fieldKey.length - 1; at = fieldKey.indexOf('[', at + 1)) {
    const entry = byKey.get(fieldKey.slice(0, at));
    if (entry === undefined) continue;
    const text = fieldKey.slice(at + 1, -1);
    let column = null;
    if (entry.kind === 'array') {
      if (ARRAY_COLUMN.test(text) && Number(text) < entry.width) column = Number(text);
    } else if (entry.columns.includes(text)) {
      column = text;
    }
    if (column === null) continue;
    if (found !== null) return null;
    found = { key: entry.key, column };
  }
  return found;
}

/**
 * Why a column is not offered as a field, in one sentence.
 *
 * @param {UnlistedObsmColumn} item
 * @returns {string}
 */
export function unlistedObsmColumnWords({ key, obsm, column, reason }) {
  const which = typeof column === 'number' ? `column ${column}` : `column '${column}'`;
  return reason === 'obs'
    ? `obsm['${obsm}'] ${which} is not listed: obs holds a column named ${key}.`
    : `obsm['${obsm}'] ${which} is not listed: ${key} names a column of another obsm element too.`;
}

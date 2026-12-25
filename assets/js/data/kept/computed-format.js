/**
 * What a computed result kept in this browser is: where it is filed, what
 * an element of it may be, how its arrays are laid out in its bytes, and
 * how an array and an element are named by a digest. Every function here is
 * pure: none reads or writes storage or holds a lock. `computed-store.js`
 * does that with them (it keeps the results: locks, room, the catalog), so
 * what a kept result holds is decided here and in the element writer this
 * module's caller writes with (`../anndata/transcode/zarr-writer.js`), and
 * nowhere else.
 *
 * **The code fingerprint of computed results covers this module**
 * (`scripts/kept-code-fingerprints.mjs`, kind `computed`): a change to its
 * code (comments aside) makes this browser remove every computed result it
 * keeps and make each again from its recipe when it is next needed. Keep
 * here only what decides a kept result's bytes, its digests or what it is
 * filed under.
 *
 * **A result** is one run of one method: a small AnnData-shaped Zarr store
 * (version 2, uncompressed, as the transcoders write a converted store)
 * holding the elements the run made, each under the path it has in an
 * AnnData (`obs/leiden`, `obsm/X_umap`, `obsp/connectivities`,
 * `uns/neighbors`, `raw/var/highly_variable`; a modality's own under
 * `mod/<name>/`), in the slots and forms `../anndata/element-slots.js`
 * says. A data frame is kept as its 2-D array of rows, column after column
 * in blocks of a few thousand rows (`FrameBlocks`), with its column names
 * beside it (its index is the object's names, which whoever writes the
 * object writes): one column of hundreds, which is what a view or a plot
 * asks for, is read without the others. A table is kept a column an array:
 * its numbers, and its text as codes into the texts it holds, each text once;
 * a column that names the categories of the labeling the table is by is codes
 * into those, so a category renamed later changes no byte of it. A cell and cells are kept as original positions (the
 * identity every per-cell value has, `../cell-identity.js`), which the
 * mounted view places on each object's rows. Its
 * metadata documents and its arrays of up to a few kilobytes are held in
 * its record; every other array is a range of the result's one blob of
 * bytes, starting on a page of the page checksums
 * (`formats/io/page-checks.js`), each at its real width, little-endian. An
 * array of one value per cell holds the cells of the result's scope in
 * ascending original position (a *scope row* a cell); one of a gene axis
 * holds every gene of that axis.
 *
 * **Digests.** An array's digest is the SHA-256 of its Zarr data type, its
 * shape and the CRC-32 of each 16 KiB page of its own bytes (`arrayDigest`):
 * taken as the bytes pass, at the rate of a checksum, and the same wherever
 * the array's bytes are kept. An element's digest is the SHA-256 of the
 * canonical JSON of its parts' digests and its literals (`elementDigest`).
 *
 * @module data/kept/computed-format
 */

import { CHECK_PAGE_BYTES, checksumOf } from '../../formats/io/page-checks.js';
import { ELEMENTS } from '../../numerics/program.js';
import { formatCountOf } from '../../utils/format-units.js';
import { allocateTypedArray } from '../../utils/large-arrays.js';
import { sha256Hex, sha256HexWithoutWebCrypto } from '../../utils/sha256.js';
import { ELEMENT_FORMS, ELEMENT_SLOT_NAMES, elementPath, slotOf, varAxisOf } from '../anndata/element-slots.js';
import { canonicalJson, fileFields, identityDigest } from '../anndata/transcode/kept-format.js';
import { DEFAULT_FRAME_INDEX } from '../anndata/reserved-names.js';
import { requireDistinctElementKeys, requireElementKey } from '../anndata/write/names.js';
import { persistsAcrossVisits } from '../../formats/io/identity.js';
import { ContractError } from '../../utils/errors.js';

/** The folder of the storage computed results are kept under. */
export const COMPUTED_DIRECTORY = 'cellucid-computed';

/** The name a result's entries know its one blob of bytes by. */
export const RESULT_BLOB = 'r';

/** Whether an element is what a person asked for (`final`) or what a later step is made from (`intermediate`). */
const ROLES = Object.freeze(['final', 'intermediate']);

const COLUMN_KINDS = Object.freeze(['categorical', 'numbers', 'booleans', 'nullable-integer', 'nullable-boolean']);

/** What a column of a table holds: numbers; text, as codes into its own texts; or the categories the table is by, as codes into them. */
const TABLE_COLUMN_KINDS = Object.freeze(['numbers', 'text', 'labels']);

/**
 * What a dataset's results are filed under: the file's digest with its
 * version and its address's (`kept-format.js` `fileFields`) when its
 * identity names a version, so a later visit finds them (`persist`); else
 * a digest of the identity with the opening that read it (`opening`: a
 * file whose version cannot be told is the same bytes only within one
 * opening), never found by another. `directory` is the folder its results
 * are in; `file` is what every kind of thing kept of the same file is
 * listed under.
 *
 * @param {Object} identity - The dataset's identity (`formats/io/identity.js`)
 * @param {string} opening - The opening's own name
 * @returns {Promise<{fileKey: string, address: string|null, persist: boolean, directory: string, file: string}>}
 */
export async function filedUnder(identity, opening) {
  const file = await identityDigest(identity);
  if (persistsAcrossVisits(identity)) {
    const { fileKey, address } = await fileFields(identity);
    return { fileKey, address, persist: true, directory: `${fileKey.slice(0, 24)}-${address === null ? 'local' : address.slice(0, 12)}`, file };
  }
  const fileKey = await identityDigest({ opening, file: identity });
  return { fileKey, address: null, persist: false, directory: `t-${fileKey.slice(0, 24)}`, file };
}

/** A result's id: the SHA-256 of its recipe's canonical JSON, as lowercase hex (made by the page, `app/compute/recipe.js`). */
export function requireResultId(id) {
  if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id)) throw new ContractError('computed-result-id', 'A computed result is named by the SHA-256 of its recipe, as 64 lowercase hex digits.');
  return id;
}

/** The name of a result's values among all that are kept: its id, and the code behind them (`result-code.js`: a result is kept once a code). */
export const valuesName = (id, code) => `${id} ${code}`;

/** The path of a result's values from the storage's root: what their record, and the lock of whoever uses them, are named by. */
export const resultPath = (directory, id, code) => `${COMPUTED_DIRECTORY}/${directory}/${sha256HexWithoutWebCrypto(new TextEncoder().encode(valuesName(id, code))).slice(0, 32)}.bin`;

/** The path of a dataset's folder of results, and the name of the lock whoever writes or reads in it holds. */
export const directoryPath = directory => `${COMPUTED_DIRECTORY}/${directory}`;

/** One element among a result's, by where it is. */
export const sameElement = (a, b) => a.slot === b.slot && a.key === b.key && (a.modality ?? null) === (b.modality ?? null);

/** Whether `value` is a handoff (`numerics/engine/handoff.js`): an array another thread has, named for this one. */
export function isHandoff(value) {
  return value !== null && typeof value === 'object' && !ArrayBuffer.isView(value) && typeof value.type === 'string' &&
    Number.isSafeInteger(value.length) && value.port !== undefined;
}

/**
 * Whether `value` names an array of an element this result already holds
 * (`{type, length, stored: {slot, key, part}}`, `sharingArrays`): it is the
 * same bytes, laid down once.
 */
export const isStoredArray = value => value !== null && typeof value === 'object' && !ArrayBuffer.isView(value) && typeof value.stored?.part === 'string';

/** Whether `value` is a source of an array's values: a typed array in hand, or a handoff. */
export const isSource = value => (ArrayBuffer.isView(value) && !(value instanceof DataView)) || isHandoff(value);

/** The typed array class of a source's values. */
export function sourceType(source) {
  if (isHandoff(source) || isStoredArray(source)) {
    const element = Object.hasOwn(ELEMENTS, source.type) ? ELEMENTS[source.type] : undefined;
    if (element === undefined) throw new ContractError('handoff-type', `A handed array's type is one of ${Object.keys(ELEMENTS).join(', ')}, not '${source.type}'.`);
    return element.Type;
  }
  return /** @type {any} */ (source).constructor;
}

/** The values a source holds (a handoff's may be fewer once it is read: its length is then an upper bound). */
export const sourceLength = source => source.length;

function refuse(code, what, why) {
  throw new ContractError(code, `${what} ${why}`);
}

function requireSource(source, what, { integers = false, floats = false, shared = false } = {}) {
  if (!isSource(source) && !(shared && isStoredArray(source))) refuse('computed-source', what, 'is a typed array, or an array handed over by the engine.');
  const Type = sourceType(source);
  const float = Type === Float32Array || Type === Float64Array;
  if (Type === BigInt64Array || Type === BigUint64Array) refuse('computed-64-bit', what, 'holds 64-bit integers, which no computed element is made of.');
  if (integers && float) refuse('computed-whole-numbers', what, 'holds whole numbers.');
  if (floats && !float) refuse('computed-floats', what, 'holds floating-point numbers.');
  return source;
}

function requireShape(shape, what, rank) {
  if (!Array.isArray(shape) || shape.length !== rank || !shape.every(extent => Number.isSafeInteger(extent) && extent >= 0)) {
    refuse('computed-shape', what, `has a shape of ${rank} whole numbers.`);
  }
  return shape.map(Number);
}

/** A sparse matrix as an element or as a leaf of an `uns` value: checked, with the entries it holds at most. */
function requireSparse(sparse, what) {
  if (sparse === null || typeof sparse !== 'object') refuse('computed-sparse-form', what, 'is a sparse matrix: its format, shape, indptr, indices and data.');
  if (sparse.format !== 'csr' && sparse.format !== 'csc') refuse('computed-sparse-format', what, "is stored by row ('csr') or by column ('csc').");
  const shape = requireShape(sparse.shape, what, 2);
  const lines = sparse.format === 'csr' ? shape[0] : shape[1];
  const indptr = requireSource(sparse.indptr, `${what}: its indptr`, { integers: true, shared: true });
  const indices = requireSource(sparse.indices, `${what}: its indices`, { integers: true, shared: true });
  const data = requireSource(sparse.data, `${what}: its data`);
  if (sourceLength(indptr) !== lines + 1) refuse('computed-sparse-pointers', what, `has ${formatCountOf(lines + 1, 'row pointer')} for its ${formatCountOf(lines, 'line')}, not ${sourceLength(indptr)}.`);
  return { format: sparse.format, shape, indptr, indices, data };
}

/**
 * The elements of one result, in the order they are stored, each sparse one
 * whose rows or columns an earlier one is made of too (a graph's edges and
 * their lengths) naming that one's (`isStoredArray`). An array another
 * thread hands over crosses once, and is kept once.
 *
 * @param {ReadonlyArray<Object>} specs - `ElementSpec`s
 * @returns {Object[]}
 */
export function sharingArrays(specs) {
  const first = new Map();
  return specs.map(spec => {
    if (spec.sparse === undefined) return spec;
    const sparse = { ...spec.sparse };
    for (const part of ['indptr', 'indices']) {
      const { [part]: source } = sparse;
      if (!isHandoff(source)) continue;
      const stored = first.get(source.port);
      if (stored !== undefined) sparse[part] = { type: source.type, length: source.length, stored };
      else first.set(source.port, { slot: spec.slot, key: spec.key, part });
    }
    return { ...spec, sparse };
  });
}

/**
 * A leaf of an `uns` value that is not JSON: `{$array: Source, shape?}` (an
 * array; a typed array may stand as it is) or `{$sparse: {…}}` (a sparse
 * matrix, as scanpy keeps PAGA's graphs). Null for anything else.
 */
export function unsLeaf(value, what = 'An uns value') {
  if (ArrayBuffer.isView(value)) return { array: requireSource(value, what), shape: [/** @type {any} */ (value).length] };
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  if (Object.hasOwn(value, '$array')) {
    const array = requireSource(value.$array, what);
    return { array, shape: value.shape === undefined ? [sourceLength(array)] : requireShape(value.shape, what, value.shape?.length ?? 0) };
  }
  if (Object.hasOwn(value, '$sparse')) return { sparse: requireSparse(value.$sparse, what) };
  return null;
}

/**
 * @typedef {Object} ElementSpec - One element a run made, as it is handed to the store
 * @property {string} slot - A slot of `ELEMENT_SLOTS` (`../anndata/element-slots.js`), whose form it is given as
 * @property {string} key - Its key in the slot (scanpy's: `leiden`, `X_umap`, `connectivities`)
 * @property {string|null} [modality] - The modality whose own element it is, in a dataset of several (a slot whose
 *   `modality` is true)
 * @property {'final'|'intermediate'} role
 * @property {Object} [column] - A column (`obs`, `var`, `raw.var`): `{kind: 'categorical', codes, categories, ordered}`,
 *   `{kind: 'numbers'|'booleans', values}`, `{kind: 'nullable-integer'|'nullable-boolean', values, mask}`; each array a source
 * @property {{values: unknown, shape: number[]}} [array] - An array (`obsm`, `varm`, `raw.varm`): a dense array of rows
 * @property {{values: unknown, shape: number[], columns: string[]}} [frame] - A data frame (`obsm`, `varm`, `raw.varm`):
 *   its rows as a dense array, `shape[1]` columns named by `columns` (each a name an element may have, distinct by
 *   more than letter case, none the index's)
 * @property {Object} [sparse] - A sparse matrix (`obsp`): `{format: 'csr'|'csc', shape, indptr, indices, data}`
 * @property {unknown} [value] - A value (`uns`): JSON (records, text, numbers, booleans, lists of one kind), whose leaves may be
 *   arrays and sparse matrices (`unsLeaf`)
 * @property {{columns: TableColumn[]}} [table] - A table (`uns`): a data frame of rows of its own, its columns in order,
 *   each as long as the others, named as a frame's are
 * @property {{key: string, categories: string[]}} [labeling] - Beside a value whose entries are by the categories of a
 *   labeling (a graph of groups, each group's size), and beside a table with a column of them: its obs key and those
 *   categories in order, which every writer holds the object's column against (`app/compute/structures.js`,
 *   `follows: 'labeling'`)
 * @property {number} [cell] - One cell (`uns`): its original position
 * @property {unknown} [cells] - Cells (`uns`): their original positions, in their own order, as a source of whole numbers
 * @property {CorrectedMatrix|NormalizedMatrix} [matrix] - A matrix (`layers`) made of another as it is read
 *
 * An element is given as exactly one of its slot's forms (`ELEMENT_SLOTS[slot].forms`), under that form's name.
 */

/**
 * @typedef {{of: {slot: 'X'|'layers', key: string|null}, share: string, groups: string, ratio: string}} CorrectedMatrix - What
 *   counts without their ambient RNA are made of: the matrix (`of`), and the keys of the elements of the same result
 *   that say how (`MADE_BY`)
 */

/**
 * @typedef {{of: {slot: 'X'|'layers', key: string|null}, mean: string, sd: string, slope: string, noise: string}} NormalizedMatrix -
 *   What the values of surface proteins normalized by dsb are made of (`numerics/dsb-values.js`): the matrix of their
 *   counts (`of`), and the keys of the elements of the same result that say how (`MADE_BY`)
 */

/**
 * @typedef {{name: string, kind: 'numbers', values: unknown}|{name: string, kind: 'text', codes: unknown, texts: string[]}
 *   |{name: string, kind: 'labels', codes: unknown}} TableColumn - One column of a table: `numbers`, a source of its values
 *   (NaN where a row has none); `text`, a source of whole numbers, each row's place among `texts`, the column's texts,
 *   each once; `labels`, a source of whole numbers, each row's place among the categories of the element's `labeling`.
 *   Every row of a `text` or `labels` column names one: where a text says nothing it is the empty one
 */

/**
 * @typedef {Object} ResultElement - One element of a kept result, as its record lists it
 * @property {string} slot - A slot of `ELEMENT_SLOTS`
 * @property {string} key
 * @property {string|null} modality
 * @property {'final'|'intermediate'} role
 * @property {import('../anndata/element-slots.js').ElementForm} form - The form it was given as, which it is read by
 * @property {string} digest - `elementDigest`
 * @property {number} bytes - What its arrays take
 * @property {Object} about - What a list or a legend needs of it without its bytes: `{encoding, dtype, shape,
 *   categories?, ordered?, sizes?, range?, missing?, highest?, nnz?, columns?, dtypes?, labels?, value?, groups?}`
 *   (`highest`: of a column of numbers of the genes, the gene that holds the most, null where none has a number; `columns`: a
 *   frame's or a table's names; `dtypes`: by a table's column, its numbers' dtype, null for text; `labels`: the columns
 *   of a table that name the categories it is by; `value`: an `uns` element that is JSON alone, whole, and a cell's
 *   original position; `groups` with `categories`: the labeling a value or a table is by, its obs key and the
 *   categories its entries are by, in order)
 */

/**
 * @typedef {Omit<import('./catalog.js').KeptRecord, 'path'> & {
 *   path: string|null, format: string, code: string, method: string, recipe: Object, elements: ResultElement[],
 *   summary: Object, made: {ms: number|null, at: number}, inline?: boolean, memory?: boolean, noRoom?: boolean, waits?: boolean}} ResultRecord
 * The record of one computed result (`computed-store.js` `finish`): the catalog's (`kind: 'computed'`, `id`
 * the SHA-256 of its recipe, `byReference`), with `format` (the fingerprint of the code that laid it out:
 * another, and it is never read), `code` (the code behind its values, `result-code.js`: with `id`, what they are
 * found by), its `method`, its `recipe`
 * (what its values depend on), its `elements`, the `summary` a person and an agent read, and what making it
 * took (`made`). `inline`: its bytes are kept with its record, not in a file; `memory`: it is kept in memory
 * for the tab that made it (`path` null, no record in the catalog); `noRoom`: because the browser refused it room;
 * `waits`: because its storage gave no answer, until it does (`computed-store.js` `keep`).
 */

/**
 * How long the values of `record` last: `noRoom` and `waits` of the record, and `againMs`, what making them again
 * takes once this opening ends (0 for values a later visit finds).
 *
 * @param {ResultRecord|null} record - Null for a result that is not made: it is lost with nothing
 */
export const lastsAs = record => ({
  noRoom: record?.noRoom === true,
  waits: record?.waits === true,
  againMs: record === null || record.persist ? 0 : record.cost.ms ?? 0,
});

/**
 * Every form an element may be given as, each under its own name in an element spec.
 * @type {ReadonlyArray<import('../anndata/element-slots.js').ElementForm>}
 */
const FORMS = Object.freeze(/** @type {any[]} */ (Object.keys(ELEMENT_FORMS)));

/**
 * What the values of a matrix made of another are worked out from besides that one, by the part it names each, with the slot
 * of each: counts without their ambient RNA, and surface proteins normalized by dsb.
 */
export const MADE_BY = Object.freeze({
  corrected: Object.freeze({ share: 'obs', groups: 'obs', ratio: 'varm' }),
  normalized: Object.freeze({ noise: 'obs', mean: 'var', sd: 'var', slope: 'var' }),
});

/**
 * Which kind of matrix made of another `matrix` says, by the parts it names;
 * null where they are no kind's.
 *
 * @param {Object} matrix - `CorrectedMatrix` or `NormalizedMatrix`
 * @returns {'corrected'|'normalized'|null}
 */
export function madeKindOf({ of: _of, ...parts }) {
  const named = Object.keys(parts).sort().join();
  return /** @type {Array<'corrected'|'normalized'>} */ (Object.keys(MADE_BY)).find(kind => Object.keys(MADE_BY[kind]).sort().join() === named) ?? null;
}

/** What an element spec may hold: what names it, its role, the form it is given as, and the labeling a value or a table is by. */
const SPEC_PARTS = new Set(['slot', 'key', 'modality', 'role', ...FORMS, 'labeling']);

/**
 * A frame's or a table's column names: as many as its columns, each an element's name,
 * none the index's, distinct by more than case. Every writer of one holds
 * it to this (a session file made elsewhere is checked again where it is
 * applied, `app/history/exports/anndata-copy.js`).
 *
 * @param {any} columns - As given: refused unless it is a list of names
 * @param {number} width
 * @param {string} what - The frame, as a refusal names it
 * @returns {string[]}
 */
export function requireFrameColumns(columns, width, what) {
  if (!Array.isArray(columns) || columns.length !== width) refuse('computed-frame-columns', what, `names each of its ${formatCountOf(width, 'column')}.`);
  for (const name of columns) {
    requireElementKey(name, `${what}: a column`);
    if (name === DEFAULT_FRAME_INDEX) refuse('computed-frame-index-name', what, `has a column named '${DEFAULT_FRAME_INDEX}', the name of its index.`);
  }
  requireDistinctElementKeys(columns, `${what}: its columns`);
  return [...columns];
}

/** A dense array of rows (an array's, a frame's): its values, and a shape of two extents they fill. */
function requireRows(rows, what) {
  const values = requireSource(rows?.values, `${what}: its values`);
  const shape = requireShape(rows?.shape, what, 2);
  if (shape[0] * shape[1] > sourceLength(values)) refuse('computed-values-shape', what, `has ${formatCountOf(sourceLength(values), 'value')} for a shape of ${shape.join(' × ')}.`);
  return { values, shape };
}

/**
 * An element spec, checked: its slot, key and role, and the one form of its
 * slot's that it is given as. Returns it with what it is (`form`) and its
 * path.
 *
 * @param {ElementSpec} spec
 * @returns {ElementSpec & {modality: string|null, form: import('../anndata/element-slots.js').ElementForm, path: string}}
 */
export function requireElementSpec(spec) {
  if (spec === null || typeof spec !== 'object') throw new ContractError('computed-element-record', 'A computed element is a record: its slot, key, role and what it holds.');
  const { forms: taken, modality: ofModality } = slotOf(spec.slot);
  const what = `${spec.slot}['${String(spec.key)}']`;
  requireElementKey(spec.key, `The ${spec.slot} key`);
  if (!ROLES.includes(spec.role)) refuse('computed-role', what, `is ${ROLES.join(' or ')}.`);
  const modality = spec.modality ?? null;
  if (modality !== null) {
    requireElementKey(modality, 'The modality');
    if (!ofModality) refuse('computed-dataset-slot', what, `is the dataset's, not a modality's: a modality holds its own ${ELEMENT_SLOT_NAMES.filter(slot => slotOf(slot).modality).join(', ')} elements.`);
  }
  // A part the store does not keep would be lost without a word: refused, so what a kernel gives is what is kept.
  const unknown = Object.keys(spec).find(part => !SPEC_PARTS.has(part) && spec[part] !== undefined);
  if (unknown !== undefined) refuse('computed-part-unknown', what, `has the part '${unknown}', which no element keeps: it is its slot, key, modality, role, one form and, for a value or a table, the labeling it is by.`);
  const given = FORMS.filter(form => spec[form] !== undefined);
  if (given.length !== 1 || !taken.includes(given[0])) {
    refuse('computed-one-form', what, taken.length === 1 ? `is given as its ${taken[0]}, and as nothing else.` : `is given as one of its forms (${taken.join(', ')}), and as nothing else.`);
  }
  const form = given[0];
  if (spec.labeling !== undefined && form !== 'value' && form !== 'table') refuse('computed-labeling-form', what, 'is by the categories of a labeling only as a value or a table.');
  const checked = { slot: spec.slot, key: spec.key, modality, role: spec.role, form, path: elementPath({ slot: spec.slot, key: spec.key, modality }) };
  if (form === 'column') {
    const column = spec.column;
    if (column === null || typeof column !== 'object' || !COLUMN_KINDS.includes(column.kind)) refuse('computed-column-kind', what, `is a column of one of these kinds: ${COLUMN_KINDS.join(', ')}.`);
    if (column.kind === 'categorical') {
      if (!Array.isArray(column.categories) || !column.categories.every(category => typeof category === 'string')) refuse('computed-categories-text', what, 'names its categories as text.');
      if (new Set(column.categories).size !== column.categories.length) refuse('computed-category-twice', what, 'names each category once.');
      return { ...checked, column: { kind: 'categorical', codes: requireSource(column.codes, `${what}: its codes`, { integers: true }), categories: [...column.categories], ordered: column.ordered === true } };
    }
    if (column.kind === 'numbers') return { ...checked, column: { kind: 'numbers', values: requireSource(column.values, `${what}: its values`) } };
    if (column.kind === 'booleans') return { ...checked, column: { kind: 'booleans', values: requireSource(column.values, `${what}: its values`, { integers: true }) } };
    const values = requireSource(column.values, `${what}: its values`, { integers: true });
    const mask = requireSource(column.mask, `${what}: its mask`, { integers: true });
    if (sourceLength(values) !== sourceLength(mask)) refuse('computed-mask-length', what, 'has a mask as long as its values.');
    return { ...checked, column: { kind: column.kind, values, mask } };
  }
  if (form === 'array') return { ...checked, array: requireRows(spec.array, what) };
  if (form === 'frame') {
    const rows = requireRows(spec.frame, what);
    return { ...checked, frame: { ...rows, columns: requireFrameColumns(spec.frame.columns, rows.shape[1], what) } };
  }
  if (form === 'sparse') return { ...checked, sparse: requireSparse(spec.sparse, what) };
  if (form === 'table') {
    const table = requireTable(spec.table, what);
    if ((spec.labeling !== undefined) !== table.columns.some(column => column.kind === 'labels')) {
      refuse('computed-table-labeling', what, 'names the labeling it is by exactly when a column of it holds that labeling\'s categories.');
    }
    return spec.labeling === undefined ? { ...checked, table } : { ...checked, table, labeling: requireLabeling(spec.labeling, what) };
  }
  if (form === 'cell') {
    // An original position: the store cannot tell how many cells the dataset has; the mounted view places it, and
    // refuses one no row of the object holds.
    if (!Number.isSafeInteger(spec.cell) || spec.cell < 0) refuse('computed-cell-position', what, 'names one cell by its original position, a whole number from 0.');
    return { ...checked, cell: spec.cell };
  }
  if (form === 'cells') return { ...checked, cells: requireSource(spec.cells, `${what}: its cells`, { integers: true }) };
  if (form === 'matrix') return { ...checked, matrix: requireMade(spec.matrix, what) };
  if (spec.value === null) refuse('computed-value-missing', what, 'holds a value.');
  if (spec.labeling === undefined) return { ...checked, value: spec.value };
  return { ...checked, value: spec.value, labeling: requireLabeling(spec.labeling, what) };
}

/**
 * What a matrix made of another is made of: that one, by its slot and key,
 * and the keys of the elements of the same result its values are worked out
 * from (`MADE_BY`): of counts without their ambient RNA
 * (`numerics/corrected-counts.js`) `share`, a number a cell, `groups`, a
 * category a cell, and `ratio`, a row a gene of a number a category, in the
 * order of those; of proteins normalized by dsb (`numerics/dsb-values.js`)
 * `mean`, `sd` and `slope`, a number a protein, and `noise`, one a cell. A
 * layer is on X's genes, so it is made of X or a layer.
 */
function requireMade(matrix, what) {
  const kind = madeKindOf(matrix ?? {});
  if (kind === null) refuse('computed-matrix-parts', what, `names the matrix it is made of and its ${Object.values(MADE_BY).map(parts => Object.keys(parts).join(', ')).join('; or its ')}.`);
  const { of } = matrix;
  for (const part of Object.keys(MADE_BY[kind])) requireElementKey(matrix[part], `${what}: its ${part}`);
  if (varAxisOf(of) !== 'var') refuse('computed-matrix-axis', what, 'is made of X or a layer, which are on its genes.');
  return /** @type {CorrectedMatrix|NormalizedMatrix} */ ({ of: { slot: of.slot, key: of.key ?? null }, ...Object.fromEntries(Object.keys(MADE_BY[kind]).map(part => [part, matrix[part]])) });
}

/**
 * A table's columns, each of a kind of `TABLE_COLUMN_KINDS` with the source
 * of what it holds. How many rows each has is told once it is stored (a
 * handoff's length is an upper bound): the store holds every column to the
 * same.
 */
function requireTable(table, what) {
  if (!Array.isArray(table?.columns) || table.columns.length === 0) refuse('computed-table-columns', what, 'is a table: its columns in order, one at least.');
  const names = requireFrameColumns(table.columns.map(column => column?.name), table.columns.length, what);
  return {
    columns: table.columns.map((column, at) => {
      const name = names[at];
      const which = `${what}: its column '${name}'`;
      if (!TABLE_COLUMN_KINDS.includes(column.kind)) refuse('computed-table-column-kind', which, `is one of these kinds: ${TABLE_COLUMN_KINDS.join(', ')}.`);
      if (column.kind === 'numbers') return { name, kind: 'numbers', values: requireSource(column.values, which) };
      const codes = requireSource(column.codes, `${which}, its codes`, { integers: true });
      if (column.kind === 'labels') return { name, kind: 'labels', codes };
      if (!Array.isArray(column.texts) || !column.texts.every(text => typeof text === 'string')) refuse('computed-table-texts', which, 'holds its texts as text.');
      if (new Set(column.texts).size !== column.texts.length) refuse('computed-table-text-twice', which, 'holds each of its texts once.');
      return { name, kind: 'text', codes, texts: [...column.texts] };
    }),
  };
}

/** The labeling a value or a table is by: an obs key, and its categories as text, each once, in order. */
function requireLabeling(labeling, what) {
  if (labeling === null || typeof labeling !== 'object') refuse('computed-labeling', what, 'names the labeling it is by as its obs key and categories.');
  if (typeof labeling.key !== 'string' || labeling.key.length === 0) refuse('computed-labeling-key', what, 'names the obs key of the labeling it is by.');
  const { categories } = labeling;
  if (!Array.isArray(categories) || !categories.every(category => typeof category === 'string')) refuse('computed-labeling-categories-text', what, 'names the categories it is by as text.');
  if (new Set(categories).size !== categories.length) refuse('computed-labeling-category-twice', what, 'names each category it is by once.');
  return { key: labeling.key, categories: [...categories] };
}

/**
 * The integers a categorical's codes are written as, as anndata writes
 * them: the narrowest signed width that names every category, -1 a cell
 * with none.
 *
 * @param {number} categories - How many categories
 * @returns {Int8ArrayConstructor|Int16ArrayConstructor|Int32ArrayConstructor}
 */
function codesType(categories) {
  return categories <= 0x7f ? Int8Array : categories <= 0x7fff ? Int16Array : Int32Array;
}

/** Where the next array of a result's blob starts once `end` bytes are written: on a page of the page checksums. */
export const nextArrayStart = end => Math.ceil(end / CHECK_PAGE_BYTES) * CHECK_PAGE_BYTES;

/**
 * The page checksums of a result's blob over one array's pages, from the
 * array's own (`sums`: the CRC-32 of each page of its `byteLength` bytes):
 * the same, but for its last page, which the blob holds filled with zeros
 * to the page's end.
 *
 * @param {Uint32Array} sums
 * @param {number} byteLength
 * @returns {Uint32Array}
 */
export function blobSums(sums, byteLength) {
  const tail = byteLength % CHECK_PAGE_BYTES;
  if (tail === 0) return sums;
  const padded = sums.slice();
  padded[padded.length - 1] = checksumOf(new Uint8Array(CHECK_PAGE_BYTES - tail), sums[sums.length - 1]);
  return padded;
}

/** The rows of a block of a frame: a column of them, in float32, is one page of the page checksums. */
const FRAME_BLOCK_ROWS = CHECK_PAGE_BYTES / Float32Array.BYTES_PER_ELEMENT;

/**
 * The chunks a frame of `[rows, columns]` is kept in, column-major within
 * each: blocks of its rows, every column of them.
 *
 * @param {number[]} shape
 * @returns {[number, number]}
 */
export const frameChunks = ([rows, columns]) => [Math.max(1, Math.min(rows, FRAME_BLOCK_ROWS)), Math.max(1, columns)];

/** The rows and columns transposed at a time: both sides of a square of them stay in a core's first cache. */
const TILE = 16;

/**
 * A frame's rows as they pass, turned into its blocks (`frameChunks`): in a
 * block its first column's values, then its second's, the last block filled
 * with zeros to its size, as a Zarr chunk is. Holds one block.
 */
export class FrameBlocks {
  /**
   * @param {number[]} shape - The frame's rows and columns
   * @param {any} Type - Its values' typed array
   */
  constructor(shape, Type) {
    this.rows = shape[0];
    this.columns = shape[1];
    this.blockRows = frameChunks(shape)[0];
    this._block = allocateTypedArray(Type, this.blockRows * this.columns, 'A block of a result\'s table');
    this._filled = 0;
    // The row a piece ended inside of, as far as it came.
    this._row = allocateTypedArray(Type, this.columns, 'A row of a result\'s table');
    this._came = 0;
  }

  /**
   * Take the next values of the frame, a row after another: however many, a
   * piece may end inside a row (a run hands its arrays over in pieces of one
   * size).
   *
   * @param {any} values - A typed array
   * @returns {Generator<any>} Each block they fill, valid until the next is asked for
   */
  *add(values) {
    const { columns, _row: row } = this;
    let from = 0;
    if (this._came > 0) {
      from = Math.min(columns - this._came, values.length);
      row.set(values.subarray(0, from), this._came);
      this._came += from;
      if (this._came < columns) return;
      this._came = 0;
      yield* this._rows(row);
    }
    const inside = columns === 0 ? 0 : (values.length - from) % columns;
    yield* this._rows(values.subarray(from, values.length - inside));
    row.set(values.subarray(values.length - inside));
    this._came = inside;
  }

  /** Lay whole rows, each block they fill in turn. */
  *_rows(values) {
    const { columns, blockRows, _block: block } = this;
    const rows = columns === 0 ? 0 : values.length / columns;
    for (let from = 0; from < rows;) {
      const to = Math.min(rows, from + blockRows - this._filled);
      const at = this._filled - from;
      for (let top = from; top < to; top += TILE) {
        const bottom = Math.min(to, top + TILE);
        for (let left = 0; left < columns; left += TILE) {
          const right = Math.min(columns, left + TILE);
          for (let row = top; row < bottom; row++) {
            for (let column = left; column < right; column++) block[column * blockRows + at + row] = values[row * columns + column];
          }
        }
      }
      this._filled += to - from;
      from = to;
      if (this._filled === blockRows) {
        yield block;
        this._filled = 0;
      }
    }
  }

  /** The last block, where the rows end inside one. */
  *end() {
    const { columns, blockRows, _block: block, _filled: filled } = this;
    if (filled === 0) return;
    for (let column = 0; column < columns; column++) block.fill(0, column * blockRows + filled, (column + 1) * blockRows);
    this._filled = 0;
    yield block;
  }

  /** Every block of a frame whose rows are in hand, one after another. */
  whole(values) {
    const { columns, blockRows, _block: block } = this;
    const out = allocateTypedArray(block.constructor, Math.ceil(this.rows / blockRows) * blockRows * columns, 'A result\'s table');
    let at = 0;
    for (const made of [this.add(values), this.end()]) {
      for (const filled of made) {
        out.set(filled, at);
        at += filled.length;
      }
    }
    return out;
  }
}

/**
 * The digest of one array: its Zarr data type, its shape and the CRC-32 of
 * each 16 KiB page of its bytes, last page as long as it is (a frame's: of
 * its blocks).
 *
 * @param {{dtype: string, shape: number[], sums: Uint32Array}} array
 * @returns {Promise<string>}
 */
export function arrayDigest({ dtype, shape, sums }) {
  return sha256Hex(new TextEncoder().encode(canonicalJson({ dtype, shape, pageBytes: CHECK_PAGE_BYTES, sums: Array.from(sums) })));
}

/**
 * The digest of one element: of the canonical JSON of what it is (its
 * encoding and literals: categories, a shape, the JSON of an `uns` value)
 * with each array of it named by its digest.
 *
 * @param {unknown} said
 * @returns {Promise<string>}
 */
export function elementDigest(said) {
  return sha256Hex(new TextEncoder().encode(canonicalJson(said)));
}

/**
 * The little a list or a legend needs of a numeric array without its
 * bytes, taken as its values pass: the least and the greatest finite value
 * and how many are not numbers.
 */
export class ValueFacts {
  constructor() {
    this.min = Infinity;
    this.max = -Infinity;
    this.missing = 0;
    /** The place of the first value that is the most, over every piece; null of no number. */
    this.highest = null;
    this._seen = 0;
  }

  /** @param {ArrayLike<number>} values */
  add(values) {
    let { min, max, missing, highest } = this;
    for (let i = 0; i < values.length; i++) {
      const value = values[i];
      if (value !== value) missing++;
      else {
        if (value < min) min = value;
        if (value > max || highest === null) {
          max = value;
          highest = this._seen + i;
        }
      }
    }
    this.min = min;
    this.max = max;
    this.missing = missing;
    this.highest = highest;
    this._seen += values.length;
  }

  /** `{range: [min, max]|null, missing}`: no range when no value is a number. */
  finish() {
    return { range: this.min <= this.max ? [this.min, this.max] : null, missing: this.missing };
  }
}

/**
 * A categorical's codes as they pass: each checked against its categories
 * (a whole number from -1, no category beyond the last), counted by
 * category, and written at the width its categories take (`codesType`).
 */
export class CodeFacts {
  /**
   * @param {number} categories
   * @param {string} what - The element, for a refusal
   */
  constructor(categories, what) {
    this.Type = codesType(categories);
    this.sizes = new Array(categories).fill(0);
    this.missing = 0;
    this._what = what;
  }

  /**
   * @param {ArrayLike<number>} codes
   * @returns {Int8Array|Int16Array|Int32Array} The codes at their width, in an array of their own
   */
  narrow(codes) {
    const out = new this.Type(codes.length);
    const { sizes } = this;
    const count = sizes.length;
    for (let i = 0; i < codes.length; i++) {
      const code = codes[i];
      if (code === -1) this.missing++;
      else if (code >= 0 && code < count && Number.isInteger(code)) sizes[code]++;
      else throw Object.assign(new RangeError(`${this._what} has the code ${code} for ${formatCountOf(count, 'category', 'categories')}.`), { code: 'computed-code-outside' });
      out[i] = code;
    }
    return out;
  }
}

/**
 * The element spec an element read back from the store is put with again
 * (`computed-store.js` `read` answers `{parts, literals}`, arrays apart
 * from what names them; a session file carries the two the same way).
 *
 * @param {{slot: string, key: string, modality?: string|null, role: string}} element
 * @param {{parts: Record<string, ArrayBufferView>, literals: Record<string, any>}} read
 * @returns {ElementSpec}
 */
export function specOfRead({ slot, key, modality = null, role }, { parts, literals }) {
  const head = /** @type {ElementSpec} */ ({ slot, key, modality, role });
  const part = name => {
    if (!ArrayBuffer.isView(parts[name])) throw new ContractError('computed-read-without-part', `${slot}['${key}'] was read without its ${name}.`);
    return parts[name];
  };
  if (literals.form === 'column') {
    const { kind } = literals;
    if (kind === 'categorical') return { ...head, column: { kind, codes: part('codes'), categories: literals.categories, ordered: literals.ordered } };
    if (kind === 'numbers' || kind === 'booleans') return { ...head, column: { kind, values: part('values') } };
    return { ...head, column: { kind, values: part('values'), mask: part('mask') } };
  }
  if (literals.form === 'array') return { ...head, array: { values: part('values'), shape: literals.shape } };
  if (literals.form === 'frame') return { ...head, frame: { values: part('values'), shape: literals.shape, columns: literals.columns } };
  if (literals.form === 'cell') return { ...head, cell: literals.cell };
  if (literals.form === 'cells') return { ...head, cells: part('values') };
  if (literals.form === 'matrix') return { ...head, matrix: literals.matrix };
  if (literals.form === 'table') {
    // A column's array is the part of its own name; what names its texts is in the literals.
    const columns = literals.columns.map(column => (column.kind === 'numbers' ? { ...column, values: part(column.name) } : { ...column, codes: part(column.name) }));
    const table = { ...head, table: { columns } };
    return literals.labeling === undefined ? table : { ...table, labeling: literals.labeling };
  }
  const sparseOf = (said, prefix) => ({ format: said.format, shape: said.shape, indptr: part(`${prefix}indptr`), indices: part(`${prefix}indices`), data: part(`${prefix}data`) });
  if (literals.form === 'sparse') return { ...head, sparse: sparseOf(literals, '') };
  const revive = value => {
    if (Array.isArray(value)) return value.map(revive);
    if (value === null || typeof value !== 'object') return value;
    if (typeof value.$part === 'string') return { $array: part(value.$part), shape: value.shape };
    if (typeof value.$sparse === 'string') return { $sparse: sparseOf(value, `${value.$sparse}/`) };
    return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, revive(item)]));
  };
  const value = { ...head, value: revive(literals.value) };
  return literals.labeling === undefined ? value : { ...value, labeling: literals.labeling };
}

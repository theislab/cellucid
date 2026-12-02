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
 * says. A data frame is kept as its 2-D array of rows with its column names
 * beside it (its index is the object's names, which whoever writes the
 * object writes); a cell and cells are kept as original positions (the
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
import { sha256Hex } from '../../utils/sha256.js';
import { ELEMENT_FORMS, ELEMENT_SLOT_NAMES, elementPath, slotOf } from '../anndata/element-slots.js';
import { canonicalJson, fileFields, identityDigest } from '../anndata/transcode/kept-format.js';
import { DEFAULT_FRAME_INDEX } from '../anndata/reserved-names.js';
import { requireDistinctElementKeys, requireElementKey } from '../anndata/write/names.js';
import { persistsAcrossVisits } from '../../formats/io/identity.js';

/** The folder of the storage computed results are kept under. */
export const COMPUTED_DIRECTORY = 'cellucid-computed';

/** The name a result's entries know its one blob of bytes by. */
export const RESULT_BLOB = 'r';

/** Whether an element is what a person asked for (`final`) or what a later step is made from (`intermediate`). */
const ROLES = Object.freeze(['final', 'intermediate']);

const COLUMN_KINDS = Object.freeze(['categorical', 'numbers', 'booleans', 'nullable-integer', 'nullable-boolean']);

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
  if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id)) throw new TypeError('A computed result is named by the SHA-256 of its recipe, as 64 lowercase hex digits.');
  return id;
}

/** The path of a result's bytes from the storage's root: what its record, and the lock of whoever uses it, are named by. */
export const resultPath = (directory, id) => `${COMPUTED_DIRECTORY}/${directory}/${id.slice(0, 32)}.bin`;

/** The path of a dataset's folder of results, and the name of the lock whoever writes or reads in it holds. */
export const directoryPath = directory => `${COMPUTED_DIRECTORY}/${directory}`;

/** One element among a result's, by where it is. */
export const sameElement = (a, b) => a.slot === b.slot && a.key === b.key && (a.modality ?? null) === (b.modality ?? null);

/** Whether `value` is a handoff (`numerics/engine/handoff.js`): an array another thread has, named for this one. */
export function isHandoff(value) {
  return value !== null && typeof value === 'object' && !ArrayBuffer.isView(value) && typeof value.type === 'string' &&
    Number.isSafeInteger(value.length) && value.port !== undefined;
}

/** Whether `value` is a source of an array's values: a typed array in hand, or a handoff. */
export const isSource = value => (ArrayBuffer.isView(value) && !(value instanceof DataView)) || isHandoff(value);

/** The typed array class of a source's values. */
export function sourceType(source) {
  if (isHandoff(source)) {
    const element = Object.hasOwn(ELEMENTS, source.type) ? ELEMENTS[source.type] : undefined;
    if (element === undefined) throw new TypeError(`A handed array's type is one of ${Object.keys(ELEMENTS).join(', ')}, not '${source.type}'.`);
    return element.Type;
  }
  return /** @type {any} */ (source).constructor;
}

/** The values a source holds (a handoff's may be fewer once it is read: its length is then an upper bound). */
export const sourceLength = source => source.length;

function refuse(what, why) {
  throw new TypeError(`${what} ${why}`);
}

function requireSource(source, what, { integers = false, floats = false } = {}) {
  if (!isSource(source)) refuse(what, 'is a typed array, or an array handed over by the engine.');
  const Type = sourceType(source);
  const float = Type === Float32Array || Type === Float64Array;
  if (Type === BigInt64Array || Type === BigUint64Array) refuse(what, 'holds 64-bit integers, which no computed element is made of.');
  if (integers && float) refuse(what, 'holds whole numbers.');
  if (floats && !float) refuse(what, 'holds floating-point numbers.');
  return source;
}

function requireShape(shape, what, rank) {
  if (!Array.isArray(shape) || shape.length !== rank || !shape.every(extent => Number.isSafeInteger(extent) && extent >= 0)) {
    refuse(what, `has a shape of ${rank} whole numbers.`);
  }
  return shape.map(Number);
}

/** A sparse matrix as an element or as a leaf of an `uns` value: checked, with the entries it holds at most. */
function requireSparse(sparse, what) {
  if (sparse === null || typeof sparse !== 'object') refuse(what, 'is a sparse matrix: its format, shape, indptr, indices and data.');
  if (sparse.format !== 'csr' && sparse.format !== 'csc') refuse(what, "is stored by row ('csr') or by column ('csc').");
  const shape = requireShape(sparse.shape, what, 2);
  const lines = sparse.format === 'csr' ? shape[0] : shape[1];
  const indptr = requireSource(sparse.indptr, `${what}: its indptr`, { integers: true });
  const indices = requireSource(sparse.indices, `${what}: its indices`, { integers: true });
  const data = requireSource(sparse.data, `${what}: its data`);
  if (sourceLength(indptr) !== lines + 1) refuse(what, `has ${formatCountOf(lines + 1, 'row pointer')} for its ${formatCountOf(lines, 'line')}, not ${sourceLength(indptr)}.`);
  return { format: sparse.format, shape, indptr, indices, data };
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
 * @property {{key: string, categories: string[]}} [labeling] - Beside a value whose entries are by the categories of a
 *   labeling (a graph of groups, each group's size): its obs key and those categories in order, which every writer
 *   holds the object's column against (`app/compute/structures.js`, `follows: 'labeling'`)
 * @property {number} [cell] - One cell (`uns`): its original position
 * @property {unknown} [cells] - Cells (`uns`): their original positions, in their own order, as a source of whole numbers
 *
 * An element is given as exactly one of its slot's forms (`ELEMENT_SLOTS[slot].forms`), under that form's name.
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
 *   categories?, ordered?, sizes?, range?, missing?, nnz?, columns?, value?, groups?}` (`columns`: a frame's; `value`: an
 *   `uns` element that is JSON alone, whole, and a cell's original position; `groups` with `categories`: the labeling a
 *   value is by, its obs key and the categories its entries are by, in order)
 */

/**
 * @typedef {Omit<import('./catalog.js').KeptRecord, 'path'> & {
 *   path: string|null, format: string, code: string|null, method: string, recipe: Object, elements: ResultElement[],
 *   summary: Object, made: {ms: number|null, at: number}, inline?: boolean, memory?: boolean}} ResultRecord
 * The record of one computed result (`computed-store.js` `finish`): the catalog's (`kind: 'computed'`, `id`
 * the SHA-256 of its recipe, `byReference`), with `format` and `code` (the fingerprints of the code that laid
 * it out and of its method's kernel: another of either and it is made again), its `method`, its `recipe`
 * (what its values depend on), its `elements`, the `summary` a person and an agent read, and what making it
 * took (`made`). `inline`: its bytes are kept with its record, not in a file; `memory`: it is kept in memory
 * for the tab that made it (`path` null, no record in the catalog).
 */

/**
 * Every form an element may be given as, each under its own name in an element spec.
 * @type {ReadonlyArray<import('../anndata/element-slots.js').ElementForm>}
 */
const FORMS = Object.freeze(/** @type {any[]} */ (Object.keys(ELEMENT_FORMS)));

/** What an element spec may hold: what names it, its role, the form it is given as, and the labeling a value is by. */
const SPEC_PARTS = new Set(['slot', 'key', 'modality', 'role', ...FORMS, 'labeling']);

/**
 * A frame's column names: as many as its columns, each an element's name,
 * none the index's, distinct by more than case. Every writer of a frame holds
 * it to this (a session file made elsewhere is checked again where it is
 * applied, `app/history/exports/anndata-copy.js`).
 *
 * @param {any} columns - As given: refused unless it is a list of names
 * @param {number} width
 * @param {string} what - The frame, as a refusal names it
 * @returns {string[]}
 */
export function requireFrameColumns(columns, width, what) {
  if (!Array.isArray(columns) || columns.length !== width) refuse(what, `names each of its ${formatCountOf(width, 'column')}.`);
  for (const name of columns) {
    requireElementKey(name, `${what}: a column`);
    if (name === DEFAULT_FRAME_INDEX) refuse(what, `has a column named '${DEFAULT_FRAME_INDEX}', the name of its index.`);
  }
  requireDistinctElementKeys(columns, `${what}: its columns`);
  return [...columns];
}

/** A dense array of rows (an array's, a frame's): its values, and a shape of two extents they fill. */
function requireRows(rows, what) {
  const values = requireSource(rows?.values, `${what}: its values`);
  const shape = requireShape(rows?.shape, what, 2);
  if (shape[0] * shape[1] > sourceLength(values)) refuse(what, `has ${formatCountOf(sourceLength(values), 'value')} for a shape of ${shape.join(' × ')}.`);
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
  if (spec === null || typeof spec !== 'object') throw new TypeError('A computed element is a record: its slot, key, role and what it holds.');
  const { forms: taken, modality: ofModality } = slotOf(spec.slot);
  const what = `${spec.slot}['${String(spec.key)}']`;
  requireElementKey(spec.key, `The ${spec.slot} key`);
  if (!ROLES.includes(spec.role)) refuse(what, `is ${ROLES.join(' or ')}.`);
  const modality = spec.modality ?? null;
  if (modality !== null) {
    requireElementKey(modality, 'The modality');
    if (!ofModality) refuse(what, `is the dataset's, not a modality's: a modality holds its own ${ELEMENT_SLOT_NAMES.filter(slot => slotOf(slot).modality).join(', ')} elements.`);
  }
  // A part the store does not keep would be lost without a word: refused, so what a kernel gives is what is kept.
  const unknown = Object.keys(spec).find(part => !SPEC_PARTS.has(part) && spec[part] !== undefined);
  if (unknown !== undefined) refuse(what, `has the part '${unknown}', which no element keeps: it is its slot, key, modality, role, one form and, for a value, the labeling it is by.`);
  const given = FORMS.filter(form => spec[form] !== undefined);
  if (given.length !== 1 || !taken.includes(given[0])) {
    refuse(what, taken.length === 1 ? `is given as its ${taken[0]}, and as nothing else.` : `is given as one of its forms (${taken.join(', ')}), and as nothing else.`);
  }
  const form = given[0];
  if (spec.labeling !== undefined && form !== 'value') refuse(what, 'is by the categories of a labeling only as a value.');
  const checked = { slot: spec.slot, key: spec.key, modality, role: spec.role, form, path: elementPath({ slot: spec.slot, key: spec.key, modality }) };
  if (form === 'column') {
    const column = spec.column;
    if (column === null || typeof column !== 'object' || !COLUMN_KINDS.includes(column.kind)) refuse(what, `is a column of one of these kinds: ${COLUMN_KINDS.join(', ')}.`);
    if (column.kind === 'categorical') {
      if (!Array.isArray(column.categories) || !column.categories.every(category => typeof category === 'string')) refuse(what, 'names its categories as text.');
      if (new Set(column.categories).size !== column.categories.length) refuse(what, 'names each category once.');
      return { ...checked, column: { kind: 'categorical', codes: requireSource(column.codes, `${what}: its codes`, { integers: true }), categories: [...column.categories], ordered: column.ordered === true } };
    }
    if (column.kind === 'numbers') return { ...checked, column: { kind: 'numbers', values: requireSource(column.values, `${what}: its values`) } };
    if (column.kind === 'booleans') return { ...checked, column: { kind: 'booleans', values: requireSource(column.values, `${what}: its values`, { integers: true }) } };
    const values = requireSource(column.values, `${what}: its values`, { integers: true });
    const mask = requireSource(column.mask, `${what}: its mask`, { integers: true });
    if (sourceLength(values) !== sourceLength(mask)) refuse(what, 'has a mask as long as its values.');
    return { ...checked, column: { kind: column.kind, values, mask } };
  }
  if (form === 'array') return { ...checked, array: requireRows(spec.array, what) };
  if (form === 'frame') {
    const rows = requireRows(spec.frame, what);
    return { ...checked, frame: { ...rows, columns: requireFrameColumns(spec.frame.columns, rows.shape[1], what) } };
  }
  if (form === 'sparse') return { ...checked, sparse: requireSparse(spec.sparse, what) };
  if (form === 'cell') {
    // An original position: the store cannot tell how many cells the dataset has; the mounted view places it, and
    // refuses one no row of the object holds.
    if (!Number.isSafeInteger(spec.cell) || spec.cell < 0) refuse(what, 'names one cell by its original position, a whole number from 0.');
    return { ...checked, cell: spec.cell };
  }
  if (form === 'cells') return { ...checked, cells: requireSource(spec.cells, `${what}: its cells`, { integers: true }) };
  if (spec.value === null) refuse(what, 'holds a value.');
  if (spec.labeling === undefined) return { ...checked, value: spec.value };
  return { ...checked, value: spec.value, labeling: requireLabeling(spec.labeling, what) };
}

/** The labeling a value is by: an obs key, and its categories as text, each once, in order. */
function requireLabeling(labeling, what) {
  if (labeling === null || typeof labeling !== 'object') refuse(what, 'names the labeling it is by as its obs key and categories.');
  if (typeof labeling.key !== 'string' || labeling.key.length === 0) refuse(what, 'names the obs key of the labeling it is by.');
  const { categories } = labeling;
  if (!Array.isArray(categories) || !categories.every(category => typeof category === 'string')) refuse(what, 'names the categories it is by as text.');
  if (new Set(categories).size !== categories.length) refuse(what, 'names each category it is by once.');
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

/**
 * The digest of one array: its Zarr data type, its shape and the CRC-32 of
 * each 16 KiB page of its bytes, last page as long as it is.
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
  }

  /** @param {ArrayLike<number>} values */
  add(values) {
    let { min, max, missing } = this;
    for (let i = 0; i < values.length; i++) {
      const value = values[i];
      if (value !== value) missing++;
      else {
        if (value < min) min = value;
        if (value > max) max = value;
      }
    }
    this.min = min;
    this.max = max;
    this.missing = missing;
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
      else throw new RangeError(`${this._what} has the code ${code} for ${formatCountOf(count, 'category', 'categories')}.`);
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
    if (!ArrayBuffer.isView(parts[name])) throw new TypeError(`${slot}['${key}'] was read without its ${name}.`);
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

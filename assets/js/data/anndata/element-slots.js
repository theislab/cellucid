/**
 * @fileoverview Where a computed element may be in an AnnData, said once:
 * each slot's path, the forms an element takes there, the axis its rows are
 * on, and whether a modality of a dataset of several holds one of its own;
 * with the three spellings of an expression matrix.
 *
 * Everything that places, keeps, mounts, writes or describes a computed
 * element reads its slot here: the kept result's layout
 * (`data/kept/computed-format.js`), the mounted view (`views/mounted.js`),
 * the structure table (`app/compute/structures.js`, which writes each
 * structure's form and axis into the shared `computed-structures.json`, so
 * the Python and R writers key by them and keep no slot list of their own)
 * and the history model (`app/history/model.js`).
 *
 * `obsp` is no modality's: no method writes a modality's graph. `raw.var`
 * and `raw.varm` are the gene axis of `raw.X`, whose genes may be more than
 * `var`'s: an element of a method that read `raw.X` is on that axis,
 * anndata's own place for it.
 *
 * A slot may take more than one form (`ElementSlot.forms`, `ELEMENT_FORMS`):
 * `obsm` and `varm` a dense array or a data frame of named columns, `uns` a
 * value, a table, one cell or cells. `layers` takes one, a matrix: an
 * expression matrix a method makes of another, on its cells and its genes
 * both, so on no one axis. Its first form is the one an element takes when
 * its structure names none (`formOf`). A form never moves an element: its
 * path is its slot's whatever its form.
 *
 * Pure and import-free: importable in Node, in a worker and on the page.
 *
 * @module data/anndata/element-slots
 */

import { ContractError } from '../../utils/errors.js';

/**
 * What an element is as written, each in words. A `frame` is anndata's data
 * frame (`encoding-type: dataframe`), indexed by the object's names on its
 * slot's axis: its index is never kept with it, so its columns are what it
 * holds. A `table` is anndata's data frame too, of rows that are neither the
 * cells nor the genes (a pair of cell types and a ligand with its receptor):
 * its index counts them, and its columns hold numbers, text, or the names of
 * the categories it is by. A `cell` and `cells` name cells of the object, written as the
 * object's row of the one and the object's names of the others: a value kept
 * as a row would name another cell on an object whose rows are in another
 * order (a Cellucid-ready file stores its rows in priority order). A `matrix`
 * holds no value of its own: it names the matrix it is made of and the
 * elements of its result each value is worked out from, as it is read, and is
 * written out in full where an object is written.
 */
export const ELEMENT_FORMS = Object.freeze({
  column: 'A column of a frame: one value a row of its axis.',
  array: 'A dense array: one value or one row of numbers a row of its axis.',
  frame: 'A data frame: named columns, one row a row of its axis, indexed by the object\'s names on that axis.',
  sparse: 'A sparse matrix in rows, its axis by its axis.',
  value: 'An `uns` value: a record, or an array.',
  table: 'A table: a data frame of rows of its own, counted from 0, on neither the cells nor the genes.',
  cell: 'One cell, written as its row on the object, counted from 0.',
  cells: 'Cells, written as the object\'s names of them, in their order.',
  matrix: 'An expression matrix, cells by genes, each value worked out from the same entry of the matrix it is made of.',
});

/** @typedef {'column'|'array'|'frame'|'sparse'|'value'|'table'|'cell'|'cells'|'matrix'} ElementForm */

/**
 * @typedef {Object} ElementSlot
 * @property {string} path - Its path in an AnnData (`raw/var`), below `mod/<name>/` for a modality's
 * @property {'column'|'array'|'sparse'|'value'|'matrix'} form - Its first form: what an element of a structure that
 *   names no form is (a frame's column, a dense array of rows, a sparse matrix, an `uns` value, an expression matrix)
 * @property {ReadonlyArray<ElementForm>} forms - Every form an element of the slot may take, its first form first
 * @property {'cells'|'genes'|null} axis - What its rows are; null for a value, which has none, and for an expression
 *   matrix, which is on both
 * @property {boolean} modality - Whether a modality's element of this slot is the modality's own
 */

/**
 * One slot, its first form first among its forms.
 *
 * @param {string} path
 * @param {ReadonlyArray<ElementForm>} forms
 * @param {'cells'|'genes'|null} axis
 * @param {boolean} modality
 * @returns {Readonly<ElementSlot>}
 */
const slotEntry = (path, forms, axis, modality) => Object.freeze({
  path, form: /** @type {ElementSlot['form']} */ (forms[0]), forms: Object.freeze([...forms]), axis, modality,
});

/** @type {Readonly<Record<string, Readonly<ElementSlot>>>} */
export const ELEMENT_SLOTS = Object.freeze({
  obs: slotEntry('obs', ['column'], 'cells', true),
  var: slotEntry('var', ['column'], 'genes', true),
  'raw.var': slotEntry('raw/var', ['column'], 'genes', true),
  obsm: slotEntry('obsm', ['array', 'frame'], 'cells', true),
  varm: slotEntry('varm', ['array', 'frame'], 'genes', true),
  'raw.varm': slotEntry('raw/varm', ['array', 'frame'], 'genes', true),
  obsp: slotEntry('obsp', ['sparse'], 'cells', false),
  layers: slotEntry('layers', ['matrix'], null, true),
  uns: slotEntry('uns', ['value', 'table', 'cell', 'cells'], null, true),
});

/** Every slot, in the table's order. */
export const ELEMENT_SLOT_NAMES = Object.freeze(Object.keys(ELEMENT_SLOTS));

/**
 * The slot of raw's gene axis that stands for a gene-axis slot when the
 * matrix read is `raw.X`. A structure names `var` or `varm`; the plan of a
 * run on `raw.X` writes its element here.
 */
export const RAW_GENE_SLOTS = Object.freeze({ var: 'raw.var', varm: 'raw.varm' });

/**
 * What a slot is; refuses a slot the table does not have.
 *
 * @param {unknown} slot
 * @returns {Readonly<ElementSlot>}
 */
export function slotOf(slot) {
  if (typeof slot !== 'string' || !Object.hasOwn(ELEMENT_SLOTS, slot)) {
    throw new ContractError('element-slot', `A computed element is in one of ${ELEMENT_SLOT_NAMES.join(', ')}, not '${String(slot)}'.`);
  }
  return ELEMENT_SLOTS[slot];
}

/**
 * The form an element is written in: a slot's first form for a slot's name;
 * for a structure (or anything that names a slot and, when it is not that
 * slot's first, a form) the form it names, else its slot's first. Refuses a
 * form its slot does not take.
 *
 * @param {string|{slot: string, form?: string|null}} structureOrSlot
 * @returns {ElementForm}
 */
export function formOf(structureOrSlot) {
  if (typeof structureOrSlot === 'string') return slotOf(structureOrSlot).form;
  const { forms } = slotOf(structureOrSlot?.slot);
  const form = structureOrSlot.form ?? forms[0];
  if (!forms.includes(/** @type {ElementForm} */ (form))) {
    throw new ContractError('element-form', `An element of '${structureOrSlot.slot}' is ${forms.map(each => `a ${each}`).join(' or ')}, not '${String(form)}'.`);
  }
  return /** @type {ElementForm} */ (form);
}

/** Whether an element of the slot holds one value (a row, a line) a cell. */
export const perCell = slot => slotOf(slot).axis === 'cells';

/**
 * The name a dataset of several modalities shows a modality's per-cell
 * element by, on the cells: `<modality>:<key>` (`obs['rna:total_counts']`,
 * `obsm['rna:X_pca']`). A modality's key never holds a `:`
 * (`write/names.js` `requireElementKey`), so the name is one element's.
 *
 * @param {string} modality
 * @param {string} key
 * @returns {string}
 */
export const modalityKey = (modality, key) => `${modality}:${key}`;

/**
 * An element as the cells present it: a modality's per-cell element under
 * `modalityKey` with no modality, as the MuData view presents a stored one
 * (`views/mudata.js`) and the mounted view a computed one
 * (`reader/mounted.js`), so the page reads, maps and names both alike; any
 * other element where it is.
 *
 * @param {{slot: string, key: string, modality?: string|null}} element
 * @returns {{slot: string, key: string, modality: string|null}}
 */
export function presentedRef({ slot, key, modality = null }) {
  return modality !== null && perCell(slot) ? { slot, key: modalityKey(modality, key), modality: null } : { slot, key, modality };
}

/**
 * The element a name the cells present stands for, the other way from
 * `presentedRef`: a per-cell `<modality>:<key>` of one of `modalities` is
 * that modality's own `key` (a modality's graph too, which the MuData view
 * presents so: `obsp['rna:connectivities']`); any other is where it is.
 * The longest modality name that prefixes the key decides. A modality's key
 * holds no `:` (`write/names.js` `requireElementKey`), and mudata names a
 * modality's column it pulls into the global obs the same way, so a name of
 * that form is the modality's whichever of the two holds it.
 *
 * @param {{slot: string, key: string, modality?: string|null}} element
 * @param {ReadonlyArray<string>|null} modalities - The dataset's modalities (null: one feature space)
 * @returns {{slot: string, key: string, modality: string|null}}
 */
export function ownRef({ slot, key, modality = null }, modalities) {
  if (modality !== null || modalities === null || !perCell(slot)) return { slot, key, modality };
  let owner = null;
  for (const name of modalities) {
    if (key.length > name.length + 1 && key.startsWith(modalityKey(name, '')) && (owner === null || name.length > owner.length)) owner = name;
  }
  return owner === null ? { slot, key, modality: null } : { slot, key: key.slice(owner.length + 1), modality: owner };
}

/**
 * What the records of one `uns` call the obs column the cells present as
 * `name`: the dataset's own (null) as the cells present it, a modality's by
 * the column's key in the modality; null for a column of another frame,
 * which a modality's records never name.
 *
 * @param {string} name
 * @param {string|null} modality
 * @returns {string|null}
 */
export function columnNameWithin(name, modality) {
  if (modality === null) return name;
  const prefix = modalityKey(modality, '');
  return name.startsWith(prefix) ? name.slice(prefix.length) : null;
}

/**
 * The slot an element of a structure's slot is written in on a gene axis:
 * `var` (X and the layers) or `raw` (`raw.X`, whose genes are `raw/var`).
 * A slot that is not on the genes is itself.
 *
 * @param {string} slot - A structure's slot
 * @param {'var'|'raw'} varAxis
 * @returns {string}
 */
export function slotOnGeneAxis(slot, varAxis) {
  slotOf(slot);
  if (varAxis !== 'var' && varAxis !== 'raw') throw new ContractError('gene-axis-name', `A gene axis is 'var' or 'raw', not '${String(varAxis)}'.`);
  return varAxis === 'raw' && Object.hasOwn(RAW_GENE_SLOTS, slot) ? RAW_GENE_SLOTS[slot] : slot;
}

/**
 * The slots of raw's gene axis, the values of `RAW_GENE_SLOTS`, asked of any slot name.
 *
 * @type {ReadonlySet<string>}
 */
const RAW_SLOTS = new Set(Object.values(RAW_GENE_SLOTS));

/**
 * The gene axis a slot on the genes is on, the other way from
 * `slotOnGeneAxis`: `raw` for `raw.var` and `raw.varm`, `var` for `var` and
 * `varm`. Refuses a slot whose rows are not genes, which has no gene axis.
 *
 * @param {string} slot
 * @returns {'var'|'raw'}
 */
export function geneAxisOfSlot(slot) {
  if (slotOf(slot).axis !== 'genes') throw new ContractError('element-not-on-genes', `'${slot}' is not on the genes: it has no gene axis.`);
  return RAW_SLOTS.has(slot) ? 'raw' : 'var';
}

/** Whether an element of the slot is a column of the genes (`var`, `raw.var`). */
export function isGeneColumnSlot(slot) {
  const { form, axis } = slotOf(slot);
  return form === 'column' && axis === 'genes';
}

/** A path of an AnnData, below `mod/<name>/` for a modality's own: the one spelling of a modality's group. */
const inModality = (path, modality) => (modality === null ? path : `mod/${modality}/${path}`);

/**
 * The group an element of `slot` is in, as it is in an AnnData: `obs`,
 * `raw/var`, and for a modality's own `mod/<name>/obsm`. The store writes an
 * element there, and the reader mounts and finds it there.
 *
 * @param {{slot: string, modality?: string|null}} element
 * @returns {string}
 */
export function elementGroupPath({ slot, modality = null }) {
  return inModality(slotOf(slot).path, modality);
}

/**
 * Where an element is, as it is in an AnnData: `obs/leiden`,
 * `raw/var/highly_variable`, and for a modality's own
 * `mod/<name>/obsm/X_pca`.
 *
 * @param {{slot: string, key: string, modality?: string|null}} element
 * @returns {string}
 */
export function elementPath(element) {
  return `${elementGroupPath(element)}/${element.key}`;
}

/**
 * The element at `path`, as `elementPath` writes it (`obs/leiden`,
 * `mod/<name>/obsm/X_pca`), or null for a path that is no element's.
 *
 * @param {string} path
 * @returns {{slot: string, key: string, modality: string|null}|null}
 */
export function elementAtPath(path) {
  const own = /^mod\/([^/]+)\/(.+)$/.exec(path);
  const [modality, rest] = own === null ? [null, path] : [own[1], own[2]];
  let found = null;
  for (const [slot, { path: at }] of Object.entries(ELEMENT_SLOTS)) {
    if (rest.startsWith(`${at}/`) && (found === null || at.length > found.at.length)) found = { slot, at };
  }
  if (found === null) return null;
  const key = rest.slice(found.at.length + 1);
  return key.length === 0 || key.includes('/') ? null : { slot: found.slot, key, modality };
}

// ---------------------------------------------------------------------------
// An expression matrix, spelled three ways: as an option and Data mapping's
// Expression menu write it (`X`, `raw`, `layer:<name>`), as a recipe names it
// (`{slot, key, modality}`: slot `X`, `raw` or `layers`, the layer's name),
// and as its path in the store (`X`, `raw/X`, `layers/<name>`, below
// `mod/<name>/` for a modality's).

const LAYER_PREFIX = 'layer:';

/**
 * @typedef {Object} MatrixRef - An expression matrix as a recipe names it
 * @property {'X'|'raw'|'layers'} slot
 * @property {string|null} key - The layer's name; null for X and raw
 * @property {string|null} modality - The modality whose matrix it is, in a dataset of several
 */

/**
 * The matrix an option's value names, of a modality.
 *
 * @param {string} value - `X`, `raw` or `layer:<name>`
 * @param {string|null} [modality]
 * @returns {MatrixRef}
 */
export function matrixRef(value, modality = null) {
  if (modality !== null && (typeof modality !== 'string' || modality === '')) throw new ContractError('matrix-modality', 'A matrix\'s modality is named, or null.');
  if (value === 'X' || value === 'raw') return Object.freeze({ slot: value, key: null, modality });
  if (typeof value === 'string' && value.startsWith(LAYER_PREFIX) && value.length > LAYER_PREFIX.length) {
    return Object.freeze({ slot: 'layers', key: value.slice(LAYER_PREFIX.length), modality });
  }
  throw new ContractError('matrix-spelling', `An expression matrix is "X", "raw" or "layer:<name>", not ${JSON.stringify(value)}.`);
}

function requireMatrixRef(ref) {
  const slot = ref?.slot;
  const key = ref?.key ?? null;
  if (slot === 'X' || slot === 'raw' ? key !== null : slot !== 'layers' || typeof key !== 'string' || key === '') {
    throw new ContractError('matrix-element', 'An expression matrix is X, raw, or a layer named by its key.');
  }
  return ref;
}

/**
 * The option's value of a matrix: `X`, `raw`, `layer:<name>`.
 *
 * @param {MatrixRef} ref
 * @returns {string}
 */
export function matrixValue(ref) {
  const { slot, key } = requireMatrixRef(ref);
  return slot === 'layers' ? `${LAYER_PREFIX}${key}` : slot;
}

/**
 * The matrix a computation's option names: `X`, `raw` or `layer:<name>` of
 * the modality the data mapping maps, and one of another behind that
 * modality's name (`prot:X`), as the page names its arrays.
 *
 * @param {string} name
 * @param {string|null} [mapped] - The mapped modality; null in a dataset of one feature space
 * @returns {MatrixRef}
 */
export function namedMatrix(name, mapped = null) {
  const at = name.startsWith(LAYER_PREFIX) ? -1 : name.indexOf(':');
  return at < 0 ? matrixRef(name, mapped) : matrixRef(name.slice(at + 1), name.slice(0, at));
}

/**
 * The name an option knows a matrix by (`namedMatrix`).
 *
 * @param {MatrixRef} ref
 * @param {string|null} [mapped] - The mapped modality
 * @returns {string}
 */
export function matrixName(ref, mapped = null) {
  const modality = ref.modality ?? null;
  return modality === mapped ? matrixValue(ref) : `${modality}:${matrixValue(ref)}`;
}

/**
 * The path of a matrix in the store: `X`, `raw/X`, `layers/<name>`, below
 * `mod/<name>/` for a modality's.
 *
 * @param {MatrixRef} ref
 * @returns {string}
 */
export function matrixPath(ref) {
  const { slot, key } = requireMatrixRef(ref);
  const modality = ref.modality ?? null;
  return inModality(slot === 'X' ? 'X' : slot === 'raw' ? 'raw/X' : `layers/${key}`, modality);
}

/**
 * The gene axis of a matrix: `raw` for `raw.X`, whose genes are `raw/var`;
 * `var` for X and every layer.
 *
 * @param {MatrixRef} ref
 * @returns {'var'|'raw'}
 */
export function varAxisOf(ref) {
  return requireMatrixRef(ref).slot === 'raw' ? 'raw' : 'var';
}

/**
 * The slot of the columns of a matrix's genes: `raw.var` for `raw.X`, `var`
 * for X and every layer.
 *
 * @param {MatrixRef} ref
 * @returns {'var'|'raw.var'}
 */
export function geneSlotOfMatrix(ref) {
  return /** @type {'var'|'raw.var'} */ (slotOnGeneAxis('var', varAxisOf(ref)));
}

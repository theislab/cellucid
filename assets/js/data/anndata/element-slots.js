/**
 * @fileoverview Where a computed element may be in an AnnData, said once:
 * each slot's path, the form an element takes there, the axis its rows are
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
 * Pure and import-free: importable in Node, in a worker and on the page.
 *
 * @module data/anndata/element-slots
 */

/**
 * @typedef {Object} ElementSlot
 * @property {string} path - Its path in an AnnData (`raw/var`), below `mod/<name>/` for a modality's
 * @property {'column'|'array'|'sparse'|'value'} form - A frame's column, a dense array of rows, a sparse
 *   matrix, or an `uns` value
 * @property {'cells'|'genes'|null} axis - What its rows are; null for a value, which has none
 * @property {boolean} modality - Whether a modality's element of this slot is the modality's own
 */

/** @type {Readonly<Record<string, Readonly<ElementSlot>>>} */
export const ELEMENT_SLOTS = Object.freeze({
  obs: Object.freeze({ path: 'obs', form: 'column', axis: 'cells', modality: true }),
  var: Object.freeze({ path: 'var', form: 'column', axis: 'genes', modality: true }),
  'raw.var': Object.freeze({ path: 'raw/var', form: 'column', axis: 'genes', modality: true }),
  obsm: Object.freeze({ path: 'obsm', form: 'array', axis: 'cells', modality: true }),
  varm: Object.freeze({ path: 'varm', form: 'array', axis: 'genes', modality: true }),
  'raw.varm': Object.freeze({ path: 'raw/varm', form: 'array', axis: 'genes', modality: true }),
  obsp: Object.freeze({ path: 'obsp', form: 'sparse', axis: 'cells', modality: false }),
  uns: Object.freeze({ path: 'uns', form: 'value', axis: null, modality: true }),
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
    throw new TypeError(`A computed element is in one of ${ELEMENT_SLOT_NAMES.join(', ')}, not '${String(slot)}'.`);
  }
  return ELEMENT_SLOTS[slot];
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
  if (varAxis !== 'var' && varAxis !== 'raw') throw new TypeError(`A gene axis is 'var' or 'raw', not '${String(varAxis)}'.`);
  return varAxis === 'raw' && Object.hasOwn(RAW_GENE_SLOTS, slot) ? RAW_GENE_SLOTS[slot] : slot;
}

/** The slots of raw's gene axis, the values of `RAW_GENE_SLOTS`. */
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
  if (slotOf(slot).axis !== 'genes') throw new TypeError(`'${slot}' is not on the genes: it has no gene axis.`);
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
  if (modality !== null && (typeof modality !== 'string' || modality === '')) throw new TypeError('A matrix\'s modality is named, or null.');
  if (value === 'X' || value === 'raw') return Object.freeze({ slot: value, key: null, modality });
  if (typeof value === 'string' && value.startsWith(LAYER_PREFIX) && value.length > LAYER_PREFIX.length) {
    return Object.freeze({ slot: 'layers', key: value.slice(LAYER_PREFIX.length), modality });
  }
  throw new TypeError(`An expression matrix is "X", "raw" or "layer:<name>", not ${JSON.stringify(value)}.`);
}

function requireMatrixRef(ref) {
  const slot = ref?.slot;
  const key = ref?.key ?? null;
  if (slot === 'X' || slot === 'raw' ? key !== null : slot !== 'layers' || typeof key !== 'string' || key === '') {
    throw new TypeError('An expression matrix is X, raw, or a layer named by its key.');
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

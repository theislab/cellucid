/**
 * @fileoverview What each kind of computed element is, said once: where it
 * is in an AnnData, how it is encoded, what a cell outside the result's scope
 * holds, and what landing it does to the view.
 *
 * A method names the structure of each element it writes
 * (`methods/define-method.js`, an output's `structure`). Everything that
 * handles a computed element reads it by its structure, never by its method:
 * the landing (`lands`), the copy written by "Save AnnData with this state",
 * and the Python and R packages, which read this table as the shared file
 * `computed-structures.json` (`structuresJson`; its home is
 * `tests/fixtures/`, its copies are listed in `scripts/shared-files.mjs`).
 * A method added later therefore reaches all of them with no code of its
 * own, unless it writes a structure this table does not have.
 *
 * A structure names its slot (`data/anndata/element-slots.js`
 * `ELEMENT_SLOTS`), whose form and axis it takes: they are never said
 * again here. An element on the cells holds one value a cell of its
 * result's **scope** (the cells it was computed on); written onto a file
 * that has other cells too, the rest hold what `outside` says. An element
 * on the genes holds a value for every gene of its axis (`var`, or `raw/var`
 * for a run on `raw.X`); a gene the method did not use holds what `unused`
 * says, as its kernel writes it. An element whose structure names another
 * in `with` is written only with that one (PCA's loadings and record with
 * its scores).
 *
 * Pure: importable in Node, where the shared file is made.
 *
 * @module app/compute/structures
 */

import { ELEMENT_SLOTS, RAW_GENE_SLOTS } from '../../data/anndata/element-slots.js';

/**
 * How an element is encoded: anndata's own `encoding-type` of it when every
 * row holds a value, with what that is in words. The nullable kinds are the
 * words of what a column of whole numbers or booleans becomes on rows where
 * some cells hold none (`OUTSIDE_RULES.masked`), not encodings of a
 * structure.
 */
export const STRUCTURE_ENCODINGS = Object.freeze({
  categorical: 'A categorical column: one code a cell, and the categories in order.',
  array: 'A dense array: a column of numbers or booleans, or rows of float32, one a cell or a gene.',
  csr_matrix: 'A sparse matrix in rows, cells by cells, with float32 values.',
  dict: 'A record of parameters and names: text, numbers, booleans, arrays and records of them.',
  'nullable-integer': 'A column of whole numbers with a mask: a masked row holds none.',
  'nullable-boolean': 'A column of booleans with a mask: a masked row holds none.',
});

/** The encodings a structure may name: every word above but the nullable kinds. */
const ELEMENT_ENCODINGS = Object.freeze(['categorical', 'array', 'csr_matrix', 'dict']);

/** What a cell outside the result's scope holds, each with what that is in words; null for an element that has no value a cell. */
export const OUTSIDE_RULES = Object.freeze({
  missing: 'No value: the column\'s missing value (a categorical\'s code -1).',
  nan: 'Not a number: a column\'s value, or a row of NaN.',
  masked: 'A value under the column\'s mask (its nullable kind).',
  'no-edge': 'An empty row and an empty column.',
});

/**
 * What a gene the method did not use holds in a gene-axis element, as a
 * value its kernel writes, each in words; null for an element that holds a
 * value for every gene.
 */
const UNUSED_RULES = Object.freeze({
  zero: 'Zero: the loadings of a gene the method did not use.',
  nan: 'Not a number: a statistic not defined for that gene.',
});

/** What landing does with an element, each in words; null for an element that changes nothing shown. */
export const LANDINGS = Object.freeze({
  color: 'A field of the cells; when asked to show it, the view in focus is colored by it.',
  embedding: 'Enabled in the data mapping as an embedding; when asked to show it (or when the dataset shows none), the view in focus shows it.',
  latent: 'The data mapping\'s latent space when it names none.',
  graph: 'The data mapping\'s neighbor graph when it names none, or when asked to show it.',
  genes: 'The data mapping\'s highly variable genes when it names none on this gene axis, or when asked to show.',
});

/**
 * The slots a structure is named by: every element slot but raw's, which a
 * run on `raw.X` writes a `var` or `varm` structure's element in
 * (`element-slots.js` `slotOnGeneAxis`).
 */
const RAW_SLOTS = new Set(/** @type {string[]} */ (Object.values(RAW_GENE_SLOTS)));
export const STRUCTURE_SLOTS = Object.freeze(Object.keys(ELEMENT_SLOTS).filter(slot => !RAW_SLOTS.has(slot)));

/**
 * @typedef {Object} Structure
 * @property {string} slot - A key of `STRUCTURE_SLOTS`; its form and axis are the slot's (`ELEMENT_SLOTS`)
 * @property {string} encoding - A key of `STRUCTURE_ENCODINGS` but the nullable kinds
 * @property {string|null} outside - What a cell outside the scope holds (`OUTSIDE_RULES`); set exactly for an element on the cells
 * @property {string|null} unused - What a gene the method did not use holds (`UNUSED_RULES`); only on the genes
 * @property {string|null} lands - What landing does with it (`LANDINGS`)
 * @property {string|null} with - The structure of the same result it is written only with, a latent of the cells; null for none
 */

/**
 * Every structure a method writes. A structure joins with the first method
 * that writes it, so the shared golden history holds an element of each and
 * every writer runs on real values (`tests/computed-copy-contract.test.mjs`,
 * the packages' structure-table tests).
 *
 * @type {Record<string, Omit<Structure, 'with'> & {with?: string|null}>}
 */
const TABLE = {
  'obs.labels': { slot: 'obs', encoding: 'categorical', outside: 'missing', unused: null, lands: 'color' },
  'obs.numbers': { slot: 'obs', encoding: 'array', outside: 'nan', unused: null, lands: 'color' },
  'obs.counts': { slot: 'obs', encoding: 'array', outside: 'masked', unused: null, lands: 'color' },
  'obs.flags': { slot: 'obs', encoding: 'array', outside: 'masked', unused: null, lands: 'color' },
  'var.numbers': { slot: 'var', encoding: 'array', outside: null, unused: 'nan', lands: null },
  'var.selection': { slot: 'var', encoding: 'array', outside: null, unused: null, lands: 'genes' },
  'var.flags': { slot: 'var', encoding: 'array', outside: null, unused: null, lands: null },
  'obsm.embedding': { slot: 'obsm', encoding: 'array', outside: 'nan', unused: null, lands: 'embedding' },
  'obsm.latent': { slot: 'obsm', encoding: 'array', outside: 'nan', unused: null, lands: 'latent' },
  'varm.loadings': { slot: 'varm', encoding: 'array', outside: null, unused: 'zero', lands: null, with: 'obsm.latent' },
  'obsp.connectivities': { slot: 'obsp', encoding: 'csr_matrix', outside: 'no-edge', unused: null, lands: 'graph' },
  'obsp.distances': { slot: 'obsp', encoding: 'csr_matrix', outside: 'no-edge', unused: null, lands: null },
  'uns.record': { slot: 'uns', encoding: 'dict', outside: null, unused: null, lands: null },
  'uns.decomposition': { slot: 'uns', encoding: 'dict', outside: null, unused: null, lands: null, with: 'obsm.latent' },
};

/**
 * One structure checked: the rules every structure keeps.
 *
 * @param {string} id
 * @param {Object} structure
 * @param {Record<string, Object>} table - Every structure, for what `with` names
 * @returns {Readonly<Structure>}
 */
export function checkStructure(id, structure, table) {
  const fail = why => {
    throw new TypeError(`Structure '${id}' ${why}`);
  };
  const { slot, encoding, outside, unused, lands } = structure;
  const joined = structure.with ?? null;
  if (!STRUCTURE_SLOTS.includes(slot) || !id.startsWith(`${slot}.`)) fail(`is named by its slot, one of ${STRUCTURE_SLOTS.join(', ')}.`);
  if (!ELEMENT_ENCODINGS.includes(encoding)) fail(`has the encoding '${encoding}', not one of ${ELEMENT_ENCODINGS.join(', ')}.`);
  if (outside !== null && !Object.hasOwn(OUTSIDE_RULES, outside)) fail(`has the unknown rule '${outside}' for a cell outside the scope.`);
  if (unused !== null && !Object.hasOwn(UNUSED_RULES, unused)) fail(`has the unknown rule '${unused}' for a gene the method did not use.`);
  if (lands !== null && !Object.hasOwn(LANDINGS, lands)) fail(`lands as the unknown '${lands}'.`);
  const { axis } = ELEMENT_SLOTS[slot];
  // A value a cell says what a cell outside the scope holds; a gene-axis element holds a value for every gene of its axis.
  if ((axis === 'cells') !== (outside !== null)) fail('says what a cell outside the scope holds exactly when it holds a value a cell.');
  if (unused !== null && axis !== 'genes') fail('says what an unused gene holds, and is not on the genes.');
  if (joined !== null) {
    const other = table[joined];
    if (other === undefined || other === structure) fail(`is written with '${joined}', which is not another structure.`);
    if (ELEMENT_SLOTS[other.slot].axis !== 'cells' || ELEMENT_SLOTS[other.slot].form !== 'array') fail(`is written with '${joined}', which is not a latent of the cells.`);
  }
  return Object.freeze({ slot, encoding, outside, unused, lands, with: joined });
}

/**
 * Every structure a method may write: `<slot>.<what it is>`.
 *
 * @type {Readonly<Record<string, Readonly<Structure>>>}
 */
export const STRUCTURES = Object.freeze(Object.fromEntries(Object.entries(TABLE).map(([id, structure]) => [id, checkStructure(id, structure, TABLE)])));

/**
 * The element a result is named by, among the elements it presents: the
 * first one that lands as something shown or mapped (the clustering, the
 * embedding, the connectivities of a neighbors result, which is what "the
 * neighbor graph" is), else its first. One rule for the Computed list,
 * `compute.list` and what `compute.result` and `compute.remove` take.
 *
 * @template {{structure: string}} T
 * @param {ReadonlyArray<T>} elements
 * @returns {T}
 */
export function namingElement(elements) {
  return elements.find(element => (STRUCTURES[element.structure]?.lands ?? null) !== null) ?? elements[0];
}

/**
 * The table as the document the packages read: each structure with its
 * slot's form and axis written beside it, so a writer keys by them and
 * keeps no slot table of its own.
 */
export function structuresDocument() {
  return {
    schema: 2,
    encodings: STRUCTURE_ENCODINGS,
    outside: OUTSIDE_RULES,
    unused: UNUSED_RULES,
    lands: LANDINGS,
    structures: Object.fromEntries(Object.entries(STRUCTURES).map(([id, structure]) => {
      const { form, axis } = ELEMENT_SLOTS[structure.slot];
      return [id, { slot: structure.slot, form, axis, encoding: structure.encoding, outside: structure.outside, unused: structure.unused, lands: structure.lands, with: structure.with }];
    })),
  };
}

/**
 * `structuresDocument()` as the exact bytes of `computed-structures.json`.
 *
 * @returns {string}
 */
export function structuresJson() {
  return `${JSON.stringify(structuresDocument(), null, 2)}\n`;
}

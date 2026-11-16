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
 * A result holds one value a cell of its **scope** (the cells it was
 * computed on); written onto a file that has other cells too, the rest hold
 * what `outside` says.
 *
 * Pure: importable in Node, where the shared file is made.
 *
 * @module app/compute/structures
 */

/**
 * How an element is encoded: anndata's own `encoding-type` of it, with what
 * that is in words.
 */
export const STRUCTURE_ENCODINGS = Object.freeze({
  categorical: 'A categorical column: one code a cell, and the categories in order.',
  array: 'A dense array of float32 rows, one a cell.',
  csr_matrix: 'A sparse matrix in rows, cells by cells, with float32 values.',
  dict: 'A record of parameters and names: text, numbers, booleans and records of them.',
});

/** What a cell outside the result's scope holds, each with what that is in words; null for an element that has no value a cell. */
export const OUTSIDE_RULES = Object.freeze({
  missing: 'No value: the column\'s missing value (a categorical\'s code -1).',
  nan: 'A row of NaN.',
  masked: 'A value under the column\'s mask.',
  'no-edge': 'An empty row and an empty column.',
});

/** What landing does with an element, each in words; null for an element that changes nothing shown. */
export const LANDINGS = Object.freeze({
  color: 'A field of the cells; when asked to show it, the view in focus is colored by it.',
  embedding: 'Enabled in the data mapping as an embedding; when asked to show it (or when the dataset shows none), the view in focus shows it.',
  latent: 'The data mapping\'s latent space when it names none.',
  graph: 'The data mapping\'s neighbor graph when it names none, or when asked to show it.',
});

/** The slots of an AnnData a computed element may be in. */
export const STRUCTURE_SLOTS = Object.freeze(['obs', 'var', 'obsm', 'varm', 'obsp', 'uns']);

/**
 * Every structure a method may write: `<slot>.<what it is>`.
 *
 * @type {Readonly<Record<string, Readonly<{slot: string, encoding: string, outside: string|null, lands: string|null}>>>}
 */
export const STRUCTURES = Object.freeze(Object.fromEntries(Object.entries({
  'obs.labels': { slot: 'obs', encoding: 'categorical', outside: 'missing', lands: 'color' },
  'obsm.embedding': { slot: 'obsm', encoding: 'array', outside: 'nan', lands: 'embedding' },
  'obsp.connectivities': { slot: 'obsp', encoding: 'csr_matrix', outside: 'no-edge', lands: 'graph' },
  'obsp.distances': { slot: 'obsp', encoding: 'csr_matrix', outside: 'no-edge', lands: null },
  'uns.record': { slot: 'uns', encoding: 'dict', outside: null, lands: null },
}).map(([id, structure]) => {
  if (!id.startsWith(`${structure.slot}.`) || !STRUCTURE_SLOTS.includes(structure.slot)) throw new TypeError(`Structure '${id}' is named by its slot, one of ${STRUCTURE_SLOTS.join(', ')}.`);
  if (!Object.hasOwn(STRUCTURE_ENCODINGS, structure.encoding)) throw new TypeError(`Structure '${id}' has the unknown encoding '${structure.encoding}'.`);
  if (structure.outside !== null && !Object.hasOwn(OUTSIDE_RULES, structure.outside)) throw new TypeError(`Structure '${id}' has the unknown rule '${structure.outside}' for a cell outside the scope.`);
  if (structure.lands !== null && !Object.hasOwn(LANDINGS, structure.lands)) throw new TypeError(`Structure '${id}' lands as the unknown '${structure.lands}'.`);
  // An element with one value a cell says what the other cells hold; a record has no cells.
  if ((structure.slot === 'uns') !== (structure.outside === null)) throw new TypeError(`Structure '${id}': an element with a value a cell says what a cell outside the scope holds, and no other does.`);
  return [id, Object.freeze(structure)];
})));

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
 * The structure of that id.
 *
 * @param {string} id
 */
export function structureOf(id) {
  if (!Object.hasOwn(STRUCTURES, id)) throw new RangeError(`There is no structure '${id}' (app/compute/structures.js lists ${Object.keys(STRUCTURES).join(', ')}).`);
  return STRUCTURES[id];
}

/** The table as the document the packages read. */
export function structuresDocument() {
  return { schema: 1, encodings: STRUCTURE_ENCODINGS, outside: OUTSIDE_RULES, lands: LANDINGS, structures: STRUCTURES };
}

/**
 * `structuresDocument()` as the exact bytes of `computed-structures.json`.
 *
 * @returns {string}
 */
export function structuresJson() {
  return `${JSON.stringify(structuresDocument(), null, 2)}\n`;
}

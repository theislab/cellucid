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
 * `computed-structures.json` (`structuresDocument`; its home is
 * `tests/fixtures/`, its copies are listed in `scripts/shared-files.mjs`),
 * each structure with its homes in R objects and the scanpy and Seurat calls
 * that read it (`data/anndata/structure-homes.js`).
 * A method added later therefore reaches all of them with no code of its
 * own, unless it writes a structure this table does not have.
 *
 * A structure names its slot (`data/anndata/element-slots.js`
 * `ELEMENT_SLOTS`), whose axis it takes, and its form there only when that
 * is not the slot's first (`formOf`: a data frame in `obsm` or `varm`, a
 * cell or cells in `uns`); the axis is never said again here, and each form
 * has the encodings it may be written in (`FORM_ENCODINGS`). An element on
 * the cells holds one value a cell of its result's **scope** (the cells it
 * was computed on); written onto a file that has other cells too, the rest
 * hold what `outside` says. An element on the genes holds a value for every
 * gene of its axis (`var`, or `raw/var` for a run on `raw.X`); a gene the
 * method did not use holds what `unused` says, as its kernel writes it. An
 * element whose structure names another in `with` is written only with that
 * one (PCA's loadings and record with its scores, a diffusion map's
 * eigenvalues with its eigenvectors). An element whose structure `follows`
 * the labeling its result read (a graph of groups, each group's size, a
 * dendrogram of the groups) holds
 * its values by that labeling's categories in order, so it is written only
 * where the object's column, as the apply leaves it, has those categories.
 * An element read as **parts** (a graph of groups) is handed to a step that
 * reads it not whole but as the arrays its `parts` name, each with the slot
 * it is read from: its record's lists from `uns`, and each cell's group from
 * the `obs` column it follows. The price, the plan and the run read a
 * result's element by its structure's parts, never by its name, and ask
 * the reader of its record the structure names (`record`) how large it is
 * and what each part holds.
 *
 * Pure: importable in Node, where the shared file is made.
 *
 * @module app/compute/structures
 */

import { ELEMENT_FORMS, ELEMENT_SLOTS, RAW_GENE_SLOTS, formOf } from '../../data/anndata/element-slots.js';
import { ABSTRACTION_PARTS } from '../../data/anndata/paga-record.js';
import { CONSUMERS, GROUPINGS, R_HOMES, STRUCTURE_HOMES } from '../../data/anndata/structure-homes.js';

/**
 * How an element is encoded: anndata's own `encoding-type` of it when every
 * row holds a value, with what that is in words. The nullable kinds are the
 * words of what a column of whole numbers or booleans becomes on rows where
 * some cells hold none (`OUTSIDE_RULES.masked`), not encodings of a
 * structure.
 */
export const STRUCTURE_ENCODINGS = Object.freeze({
  categorical: 'A categorical column: one code a cell, and the categories in order.',
  array: 'A dense array: a column of numbers or booleans, or rows of float32, one a cell or a gene; or an array of numbers in uns.',
  dataframe: 'A data frame: named columns of float32, one row a cell or a gene, its index the object\'s names of them.',
  csr_matrix: 'A sparse matrix in rows, cells by cells, with float32 values.',
  dict: 'A record of parameters and names: text, numbers, booleans, arrays and records of them.',
  'numeric-scalar': 'A whole number: one cell\'s row on the object, counted from 0.',
  'string-array': 'An array of text: the object\'s names of cells.',
  'nullable-integer': 'A column of whole numbers with a mask: a masked row holds none.',
  'nullable-boolean': 'A column of booleans with a mask: a masked row holds none.',
});

/**
 * The encodings an element of each form may be written in (`element-slots.js`
 * `ELEMENT_FORMS`): a column categorical or an array, a value a record or an
 * array, every other form one encoding of its own.
 */
const FORM_ENCODINGS = Object.freeze({
  column: Object.freeze(['categorical', 'array']),
  array: Object.freeze(['array']),
  frame: Object.freeze(['dataframe']),
  sparse: Object.freeze(['csr_matrix']),
  value: Object.freeze(['dict', 'array']),
  cell: Object.freeze(['numeric-scalar']),
  cells: Object.freeze(['string-array']),
});

/** The encodings a structure may name: every word above but the nullable kinds, each some form's. */
const ELEMENT_ENCODINGS = Object.freeze([...new Set(Object.values(FORM_ENCODINGS).flat())]);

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
  components: 'When asked to show it, enabled in the data mapping as an embedding of its components from the second on (the first is the stationary one), and the view in focus shows it.',
  overlay: 'Offered as the PAGA overlay; when asked to show it, the view in focus draws it.',
});

/**
 * What an element's values are by, besides its own rows, each in words;
 * null for an element whose values are its own. Only an `uns` element
 * follows anything: an element on an axis is placed by its rows.
 */
const FOLLOWS_RULES = Object.freeze({
  labeling: 'The categories of the labeling its result read, in order: written only where that column, as the apply leaves the object, has exactly those categories (a renamed category counting as itself).',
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
 * @property {string} slot - A key of `STRUCTURE_SLOTS`; its axis is the slot's (`ELEMENT_SLOTS`)
 * @property {import('../../data/anndata/element-slots.js').ElementForm} form - The form it takes in its slot, the
 *   slot's first unless the table names another (`formOf`)
 * @property {string} encoding - A key of `STRUCTURE_ENCODINGS` but the nullable kinds, one its form may be written in
 * @property {string|null} outside - What a cell outside the scope holds (`OUTSIDE_RULES`); set exactly for an element on the cells
 * @property {string|null} unused - What a gene the method did not use holds (`UNUSED_RULES`); only on the genes
 * @property {string|null} lands - What landing does with it (`LANDINGS`)
 * @property {string|null} with - The structure of the same result it is written only with, an array of the cells; null for none
 * @property {string|null} follows - What its values are by besides its rows (`FOLLOWS_RULES`); only in `uns`; null for none
 * @property {Readonly<Record<string, string>>|null} parts - Of an element a step reads as parts (`PARTS_SLOTS`): by
 *   part, the slot it is read from; null for an element read whole or element by element
 * @property {string|null} record - Of an element a step reads as parts: the reader of its record (a key of
 *   `PARTS_RECORDS`), which answers its `uns` parts; null for any other
 */

/**
 * The slots a part of an element read as parts is read from, each in
 * words: its record's arrays from the element itself, in `uns`; each cell's
 * category of the labeling the element follows, from that `obs` column.
 */
const PARTS_SLOTS = Object.freeze({
  uns: 'An array of the record, read whole from the element.',
  obs: 'Each cell\'s category of the labeling the element follows, read as its code from that obs column at the cells of the run.',
});

/**
 * The readers of a record a step reads as parts, by the name a structure's
 * `record` gives: each says the parts its record is read as (from `uns`),
 * how large a record is, before it is made and once read, and each part's
 * array (`data/anndata/paga-record.js` `ABSTRACTION_PARTS` is the model). A
 * structure names its reader, not holds it: the reader worker is handed
 * structures whole (`storedElementFits`).
 */
const PARTS_RECORDS = Object.freeze({ 'paga-record': ABSTRACTION_PARTS });

/** The parts a record's reader reads from `uns`, as a structure's `parts` lists them. */
const unsPartsOf = record => Object.fromEntries(PARTS_RECORDS[record].parts.map(part => [part, 'uns']));

/**
 * Every structure a method writes. The shared golden history holds an
 * element of each, so every writer runs on real values
 * (`tests/computed-copy-contract.test.mjs`, the packages' structure-table
 * tests). A form, `with`, `follows`, `parts` and `record` are said only
 * where a structure has them.
 *
 * A graph of groups is read by a PAGA start as each cell's group (`codes`),
 * and as the parts its record's reader reads (`paga-record`: its
 * connectivities' upper triangle as lists of the groups and weights, and
 * its places).
 *
 * @type {Record<string, Omit<Structure, 'form'|'with'|'follows'|'parts'|'record'> & {form?: string|null, with?: string|null,
 *   follows?: string|null, parts?: Record<string, string>|null, record?: string|null}>}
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
  'obsm.components': { slot: 'obsm', encoding: 'array', outside: 'nan', unused: null, lands: 'components' },
  'obsm.space': { slot: 'obsm', encoding: 'array', outside: 'nan', unused: null, lands: null },
  'obsm.table': { slot: 'obsm', form: 'frame', encoding: 'dataframe', outside: 'nan', unused: null, lands: null },
  'varm.loadings': { slot: 'varm', encoding: 'array', outside: null, unused: 'zero', lands: null, with: 'obsm.latent' },
  'varm.table': { slot: 'varm', form: 'frame', encoding: 'dataframe', outside: null, unused: 'nan', lands: null },
  'obsp.connectivities': { slot: 'obsp', encoding: 'csr_matrix', outside: 'no-edge', unused: null, lands: 'graph' },
  'obsp.distances': { slot: 'obsp', encoding: 'csr_matrix', outside: 'no-edge', unused: null, lands: null },
  'uns.record': { slot: 'uns', encoding: 'dict', outside: null, unused: null, lands: null },
  'uns.decomposition': { slot: 'uns', encoding: 'dict', outside: null, unused: null, lands: null, with: 'obsm.latent' },
  'uns.eigenvalues': { slot: 'uns', encoding: 'array', outside: null, unused: null, lands: null, with: 'obsm.components' },
  'uns.cell': { slot: 'uns', form: 'cell', encoding: 'numeric-scalar', outside: null, unused: null, lands: null },
  'uns.cells': { slot: 'uns', form: 'cells', encoding: 'string-array', outside: null, unused: null, lands: null },
  'uns.abstraction': {
    slot: 'uns', encoding: 'dict', outside: null, unused: null, lands: 'overlay', follows: 'labeling',
    parts: { codes: 'obs', ...unsPartsOf('paga-record') }, record: 'paga-record',
  },
  'uns.sizes': { slot: 'uns', encoding: 'array', outside: null, unused: null, lands: null, follows: 'labeling' },
  'uns.hierarchy': { slot: 'uns', encoding: 'dict', outside: null, unused: null, lands: null, follows: 'labeling' },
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
  const follows = structure.follows ?? null;
  const parts = structure.parts ?? null;
  const record = structure.record ?? null;
  if (!STRUCTURE_SLOTS.includes(slot) || !id.startsWith(`${slot}.`)) fail(`is named by its slot, one of ${STRUCTURE_SLOTS.join(', ')}.`);
  const { axis, forms } = ELEMENT_SLOTS[slot];
  // A form is said only where it is not the slot's first, so a structure's form has one spelling.
  if ((structure.form ?? null) !== null && (structure.form === forms[0] || !forms.includes(structure.form))) {
    fail(`takes the form '${structure.form}'; ${slot} takes ${forms.join(' or ')}, and a structure names its form only when it is not the first.`);
  }
  const form = formOf(structure);
  if (!ELEMENT_ENCODINGS.includes(encoding)) fail(`has the encoding '${encoding}', not one of ${ELEMENT_ENCODINGS.join(', ')}.`);
  if (!FORM_ENCODINGS[form].includes(encoding)) fail(`is of the form '${form}', which is written as ${FORM_ENCODINGS[form].join(' or ')}, not '${encoding}'.`);
  if (outside !== null && !Object.hasOwn(OUTSIDE_RULES, outside)) fail(`has the unknown rule '${outside}' for a cell outside the scope.`);
  if (unused !== null && !Object.hasOwn(UNUSED_RULES, unused)) fail(`has the unknown rule '${unused}' for a gene the method did not use.`);
  if (lands !== null && !Object.hasOwn(LANDINGS, lands)) fail(`lands as the unknown '${lands}'.`);
  if (follows !== null && !Object.hasOwn(FOLLOWS_RULES, follows)) fail(`follows the unknown '${follows}'.`);
  // A value a cell says what a cell outside the scope holds; a gene-axis element holds a value for every gene of its axis.
  if ((axis === 'cells') !== (outside !== null)) fail('says what a cell outside the scope holds exactly when it holds a value a cell.');
  if (unused !== null && axis !== 'genes') fail('says what an unused gene holds, and is not on the genes.');
  // An element on an axis is placed by its rows; only an uns value can be by the categories of another column.
  if (follows !== null && slot !== 'uns') fail(`follows the ${follows} of its result, and is not in uns.`);
  if (parts === null && record !== null) fail(`names the record reader '${record}', and is not read as parts.`);
  if (parts !== null) {
    // Read as parts, a record of uns: its arrays from itself, each cell's group from the labeling it follows.
    if (formOf(structure) !== 'value' || encoding !== 'dict') fail('is read as parts, and is not a record of uns.');
    const slots = Object.values(parts);
    if (slots.length === 0) fail('is read as parts, and names none.');
    for (const [part, partSlot] of Object.entries(parts)) {
      if (!Object.hasOwn(PARTS_SLOTS, partSlot)) fail(`reads its part '${part}' from ${String(partSlot)}, not one of ${Object.keys(PARTS_SLOTS).join(', ')}.`);
    }
    if (slots.includes('obs') && follows !== 'labeling') fail('reads each cell\'s group as a part, and follows no labeling.');
    // Its arrays are what the reader of its record reads.
    if (record === null) fail('is read as parts, and names no reader of its record.');
    if (!Object.hasOwn(PARTS_RECORDS, record)) fail(`names the unknown record reader '${record}', not one of ${Object.keys(PARTS_RECORDS).join(', ')}.`);
    const unsParts = Object.keys(parts).filter(part => parts[part] === 'uns');
    const read = PARTS_RECORDS[record].parts;
    if (unsParts.length !== read.length || !read.every(part => unsParts.includes(part))) {
      fail(`reads ${unsParts.join(', ')} from its record, and its reader '${record}' reads ${read.join(', ')}.`);
    }
  }
  if (joined !== null) {
    const other = table[joined];
    if (other === undefined || other === structure) fail(`is written with '${joined}', which is not another structure.`);
    if (!STRUCTURE_SLOTS.includes(other.slot) || ELEMENT_SLOTS[other.slot].axis !== 'cells' || formOf(other) !== 'array') fail(`is written with '${joined}', which is not an array of the cells.`);
  }
  return Object.freeze({ slot, form, encoding, outside, unused, lands, with: joined, follows, parts: parts === null ? null : Object.freeze({ ...parts }), record });
}

/**
 * The reader of the record a step reads the element of `structure` as
 * parts by (`Structure.record`, `PARTS_RECORDS`); null where a step reads
 * it whole or element by element.
 *
 * @param {string|undefined} structure
 * @returns {typeof ABSTRACTION_PARTS|null}
 */
export function partsRecordOf(structure) {
  const record = STRUCTURES[structure]?.record ?? null;
  return record === null ? null : PARTS_RECORDS[record];
}

/**
 * The output among `outputs` (a method's) that a step reads as parts, one
 * of which is `part`, with the slot that part is read from and its
 * record's reader: null where no output is read as parts or none has that
 * part.
 *
 * @param {ReadonlyArray<{role: string, structure: string}>} outputs
 * @param {string} part
 * @returns {{role: string, slot: string, record: typeof ABSTRACTION_PARTS}|null}
 */
export function outputPart(outputs, part) {
  for (const output of outputs) {
    const slot = STRUCTURES[output.structure]?.parts?.[part];
    if (slot !== undefined) return { role: output.role, slot, record: partsRecordOf(output.structure) };
  }
  return null;
}

/**
 * Every structure a method may write: `<slot>.<what it is>`.
 *
 * @type {Readonly<Record<string, Readonly<Structure>>>}
 */
export const STRUCTURES = Object.freeze(Object.fromEntries(Object.entries(TABLE).map(([id, structure]) => [id, checkStructure(id, structure, TABLE)])));

// Every structure says where it lives in an R object and what reads it outside Cellucid, and no row there names another.
for (const id of new Set([...Object.keys(STRUCTURES), ...Object.keys(STRUCTURE_HOMES)])) {
  if (!Object.hasOwn(STRUCTURE_HOMES, id)) throw new TypeError(`Structure '${id}' has no homes in an R object or readers outside Cellucid (data/anndata/structure-homes.js STRUCTURE_HOMES).`);
  if (!Object.hasOwn(STRUCTURES, id)) throw new TypeError(`data/anndata/structure-homes.js has a row for '${id}', which is no structure.`);
}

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
 * The table as the document the packages read (`computed-structures.json`):
 * each structure with its form and its slot's axis written beside it, so a
 * writer keys by them and keeps no slot table of its own, and with its homes
 * in R objects and the calls that read it outside Cellucid (`r`,
 * `consumers`), whose words are `rHomes` and `consumers`, and scanpy's
 * records that name an obs column (`groupings`: what follows a column a
 * writer renames, each kind with the title the renamed column's note names
 * it by, `renamedColumnNote`). Schema 4: a structure's form is its own (a slot takes
 * several), `follows` is written, and `groupings` is the one rule of a
 * rename. A structure's `parts` are how a step of this app reads it, which
 * no writer needs: not written.
 */
export function structuresDocument() {
  return {
    schema: 4,
    forms: ELEMENT_FORMS,
    encodings: STRUCTURE_ENCODINGS,
    outside: OUTSIDE_RULES,
    unused: UNUSED_RULES,
    lands: LANDINGS,
    follows: FOLLOWS_RULES,
    structures: Object.fromEntries(Object.entries(STRUCTURES).map(([id, structure]) => {
      const { slot, form, encoding, outside, unused, lands, follows } = structure;
      return [id, { slot, form, axis: ELEMENT_SLOTS[slot].axis, encoding, outside, unused, lands, with: structure.with, follows, ...STRUCTURE_HOMES[id] }];
    })),
    rHomes: R_HOMES,
    consumers: CONSUMERS,
    groupings: GROUPINGS,
  };
}

/**
 * What an R object holds of an AnnData's `uns`, `varm` and a modality's
 * own elements, read from the homes cellucid-r writes them to: the
 * structure table's R homes (`../structure-homes.js` `STRUCTURE_HOMES`, by
 * which cellucid-r's apply writes, `R/session-computed.R` `.computed_place`).
 * Both transcoders (`seurat.js`, `sce.js`) read through this one rule, each
 * giving the readers of its own kind of object.
 *
 * | Home | Read as |
 * | --- | --- |
 * | `uns`'s home (`misc`, `metadata(x)`) | `uns`: every entry but `cellucid` (`r-uns.js`) at the root; one the object's record (`uns['cellucid']['computed']`) lists as a modality's (`rna:uns/pca`) in that modality's `uns`; one it lists as a gene table (`varm`) in `varm` |
 * | `varm.loadings`' home (`feature.loadings`, `rotation`) | `varm['<key>']` the record lists with a reduction (`varm/PCs` with `obsm/X_pca`): every gene of the modality a row, 0 for a gene the method did not use (R keeps the rows of the genes it used) |
 * | `varm.table`'s home (`misc`, a `rowData` matrix column) | `varm['<key>']`, genes placed by name (a gene the table has no row of NaN); a frame of its columns when the record says it is a table (`tables`), and one the record does not list when they are named as a table's |
 * | a cell column `<key>_<modality>` | that modality's `obs['<key>']`, in an object of several modalities (`modalityColumns`) |
 * | `<key>_<modality>_colors` of such a column | that modality's `uns['<key>_colors']`, where Scanpy run on the modality keeps them |
 * | a reduction the record lists as a modality's | that modality's `obsm` (`modalityReductions`) |
 *
 * An element's name in its home is `.computed_place`'s: a modality's cell
 * column `<key>_<modality>`; a modality's reduction or record other than
 * the default modality's (the active assay, the main experiment)
 * `<name>_<modality>`; any other its key.
 *
 * The `uns` keys that may name a cell by its row (scanpy's `iroot`, and
 * each `uns` element the record lists: of those, a cell, `uns.cell`, is the
 * one held as a single whole number) are listed (`cellRows`), so the
 * store's writer moves them with the cells it puts in priority order
 * (`anndata-model.js`), as cellucid-python's `with_cell_rows` and
 * cellucid-r's `.with_cell_rows` do.
 *
 * @module data/anndata/transcode/r-homes
 */

import { elementOfKey, recordEntries } from '../cellucid-records.js';
import { modalityKey } from '../element-slots.js';
import { STRUCTURE_HOMES } from '../structure-homes.js';
import { dimnamesOf, dimOf, vectorNumbers } from './r-values.js';
import { readableUns, rUnsEntry } from './r-uns.js';
import { portableElementName } from '../write/names.js';
import { positionalColumnNames, reductionName } from './sce.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { StringIndex } from '../../../utils/string-index.js';

/** scanpy's root cell of a pseudotime: an `uns` key whose whole number names a cell by its row. */
const ROOT_CELL_KEY = 'iroot';

/** The names a member of a record holds, as `plainValue` reads R's character vector: one alone is its text. */
const namesIn = member => (Array.isArray(member) ? member : [member]).filter(name => typeof name === 'string');

/**
 * Each element the object's record of computed results lists (its
 * `computed` entries' `keys`, `slot/key` or `<modality>:slot/key`), with the
 * result it is of and whether it is a table (`tables`): one whose columns'
 * names are kept whatever they say. The record is the list cellucid-r's
 * apply keeps, or the JSON text of an AnnData's that a converter carried
 * over.
 *
 * @param {unknown} record - `uns['cellucid']` as `plainValue` reads it
 * @returns {Array<{result: number, modality: string|null, slot: string, key: string, table: boolean}>}
 */
export function recordedElements(record) {
  const computed = record !== null && typeof record === 'object' ? /** @type {any} */ (record).computed : null;
  const results = typeof computed === 'string' ? recordEntries(computed)
    : Array.isArray(computed) ? computed : computed !== null && typeof computed === 'object' ? [computed] : [];
  return results.flatMap((result, index) => {
    const tables = new Set(namesIn(result?.tables));
    return namesIn(result?.keys).flatMap(name => {
      const element = elementOfKey(name);
      return element === null ? [] : [{ result: index, ...element, table: tables.has(name) }];
    });
  });
}

/**
 * Whether the record says an `obsm` element is a table, by its modality
 * (null: the dataset's) and its key. The default modality's elements and the
 * dataset's own have one home, so either names the other.
 *
 * @param {ReturnType<typeof recordedElements>} elements
 * @param {string|null} defaultModality
 * @returns {(modality: string|null, key: string) => boolean}
 */
export function recordedTables(elements, defaultModality) {
  const nameOf = (modality, key) => `${modality ?? defaultModality ?? ''}\u0000${key}`;
  const tables = new Set(elements.filter(({ slot, table }) => slot === 'obsm' && table).map(({ modality, key }) => nameOf(modality, key)));
  return (modality, key) => tables.has(nameOf(modality, key));
}

/** The homes of a structure in a `kind` object (`seurat`, `sce`, `se`): its home, then its other one. */
function homesOf(structure, kind) {
  const row = STRUCTURE_HOMES[structure]?.r[kind] ?? null;
  return row === null ? [] : [row.home, row.also].filter(home => home !== null);
}

/** Where an object of `kind` keeps `uns` (`misc`, `metadata`). */
function unsHome(kind) {
  return homesOf('uns.record', kind)[0];
}

/** An element's name in its home: `<name>_<modality>` for a modality other than the default one. */
function homeName(name, modality, defaultModality) {
  return modality === null || modality === defaultModality ? name : `${name}_${modality}`;
}

/**
 * The reductions the record lists as a modality's (`rna:obsm/X_pca`), by
 * the name each has in the object (`pca`, `pca_adt`): its modality and key.
 *
 * @param {ReturnType<typeof recordedElements>} elements
 * @param {'seurat'|'sce'|'se'} kind
 * @param {string|null} defaultModality
 * @returns {Map<string, {modality: string, key: string}>}
 */
export function modalityReductions(elements, kind, defaultModality) {
  const out = new Map();
  for (const { slot, modality, key } of elements) {
    if (slot !== 'obsm' || modality === null) continue;
    out.set(homeName(reductionName(key, kind), modality, defaultModality), { modality, key });
  }
  return out;
}

/**
 * A matrix of genes by columns as a `varm` entry over `features`, row-major:
 * its rows placed by their names (or in order, when it has none and one row
 * a gene), a gene it has no row of holding `fill`. Its columns keep their
 * names, a frame, where the record says it is a table (`table`: batches are
 * often `s1`, `s2`), else where they are named as a table's. Null for a
 * matrix of no numbers or of other genes.
 */
async function geneTable(name, node, features, fill, context, { table = false } = {}) {
  const dim = dimOf(node);
  if (dim === null || dim.length !== 2 || (node.kind !== 'double' && node.kind !== 'integer')) return null;
  const [rows, columnNames] = dimnamesOf(node);
  const [nRows, width] = dim;
  if (rows === null && nRows !== features.length) return null;
  const values = await vectorNumbers(node, context);
  if (values === null) return null;
  const at = rows === null ? null : StringIndex.of(features);
  const out = allocateTypedArray(Float64Array, features.length * width, `varm['${name}']`).fill(fill);
  for (let r = 0; r < nRows; r++) {
    const feature = at === null ? r : at.get(rows[r]);
    if (feature === undefined) continue;
    for (let c = 0; c < width; c++) out[feature * width + c] = values[c * nRows + r];
  }
  return { name, rows: features.length, columns: width, values: out, ...(columnNames === null || (!table && positionalColumnNames(columnNames)) ? {} : { names: columnNames }) };
}

/**
 * The `uns`, `varm` and cell-row keys an R object holds, by modality (null:
 * the dataset's own `uns`).
 *
 * @param {Object} object
 * @param {'seurat'|'sce'|'se'} object.kind
 * @param {unknown} object.record - `uns['cellucid']`, as `plainValue` reads it (null: none)
 * @param {Array<{name: string|null, value: Object}>} object.entries - The entries of `uns`'s home
 * @param {string|null} object.defaultModality
 * @param {Map<string, string[]>} object.features - Each modality's feature names
 * @param {(reduction: string) => Object|null} object.loadingsOf - A reduction's loadings (genes × components, rows named by gene), or null
 * @param {Map<string, Map<string, Object>>} object.tables - Each modality's gene tables in the object's own home of one (`rowData` matrix columns), by name
 * @param {Map<string, Array<{name: string}>>} object.columns - Each modality's own cell columns (`modalityColumns`' `byModality`)
 * @param {{readRegion: import('./space.js').RegionReader}} context
 * @param {string[]} notes
 * @returns {Promise<{uns: Map<string|null, Record<string, unknown>>, varm: Map<string, Object[]>, cellRows: Map<string|null, Set<string>>}>}
 */
export async function recordHomes({ kind, record, entries, defaultModality, features, loadingsOf, tables, columns }, context, notes) {
  const elements = recordedElements(record);
  const home = unsHome(kind);
  const uns = new Map([[null, {}]]);
  const varm = new Map();
  const cellRows = new Map([[null, new Set([ROOT_CELL_KEY])]]);
  const unsOf = modality => {
    if (!uns.has(modality)) uns.set(modality, {});
    if (!cellRows.has(modality)) cellRows.set(modality, new Set([ROOT_CELL_KEY]));
    return uns.get(modality);
  };
  const varmOf = modality => (varm.has(modality) ? varm.get(modality) : varm.set(modality, []).get(modality));
  const byName = new Map(entries.filter(entry => entry.name !== null && entry.name !== 'cellucid').map(entry => [entry.name, entry.value]));
  const claimed = new Set();
  const usedTables = new Set();
  const usedLoadings = new Set();

  for (const element of elements) {
    if (element.slot === 'uns') {
      const name = homeName(element.key, element.modality, defaultModality);
      if (!byName.has(name)) continue;
      claimed.add(name);
      const value = readableUns(await rUnsEntry(byName.get(name), context, `${home}$${name}`, notes), `${home}$${name}`, notes);
      if (value !== undefined) unsOf(element.modality)[element.key] = value;
      cellRows.get(element.modality).add(element.key);
      continue;
    }
    const modality = element.modality ?? defaultModality;
    if (element.slot !== 'varm' || modality === null || !features.has(modality)) continue;
    if (varmOf(modality).some(entry => entry.name === element.key)) continue;
    let table = null;
    // A table, in its home under its own name.
    for (const tableHome of element.table ? homesOf('varm.table', kind) : []) {
      const name = homeName(element.key, element.modality, defaultModality);
      if (tableHome === home && byName.has(name)) {
        table = await geneTable(element.key, byName.get(name), features.get(modality), NaN, context, { table: true });
        if (table !== null) claimed.add(name);
      } else if (tableHome !== home && tables.get(modality)?.has(element.key)) {
        table = await geneTable(element.key, tables.get(modality).get(element.key), features.get(modality), NaN, context, { table: true });
        if (table !== null) usedTables.add(`${modality}\u0000${element.key}`);
      }
      if (table !== null) break;
    }
    // Loadings, of a reduction of the same result in the same modality: one element's, the first the result lists.
    for (const other of element.table ? [] : elements) {
      if (other.result !== element.result || other.slot !== 'obsm' || (other.modality ?? defaultModality) !== modality) continue;
      const reduction = homeName(reductionName(other.key, kind), other.modality, defaultModality);
      const loadings = usedLoadings.has(reduction) ? null : loadingsOf(reduction);
      if (loadings !== null) table = await geneTable(element.key, loadings, features.get(modality), 0, context);
      if (table === null) continue;
      usedLoadings.add(reduction);
      break;
    }
    if (table !== null) varmOf(modality).push(table);
  }
  // A gene table in the object's own home of one is a varm entry, whatever wrote it (zellkonverter writes an AnnData's varm so).
  for (const [modality, byTable] of tables) {
    for (const [name, node] of byTable) {
      if (usedTables.has(`${modality}\u0000${name}`)) continue;
      const table = await geneTable(name, node, features.get(modality), NaN, context);
      if (table === null) notes.push(`The ${modality} gene table ${name} is not a matrix of numbers over its genes and was not read.`);
      else varmOf(modality).push(table);
    }
  }
  // Every other entry is the dataset's own `uns`, as zellkonverter carries an AnnData's there, but the colors of a modality's column.
  const colors = new Map([...columns].flatMap(([modality, held]) => held.map(({ name }) => [`${name}_${modality}_colors`, { modality, key: `${name}_colors` }])));
  for (const [name, node] of byName) {
    if (claimed.has(name)) continue;
    const { modality, key } = colors.get(name) ?? { modality: null, key: name };
    const value = readableUns(await rUnsEntry(node, context, `${home}$${name}`, notes), `${home}$${name}`, notes);
    if (value !== undefined) unsOf(modality)[key] = value;
  }
  // Each name a folder of the store: one it cannot hold is written under its portable form, and said.
  for (const [modality, members] of uns) {
    const taken = new Set();
    const named = {};
    for (const [key, value] of Object.entries(members)) {
      const name = portableElementName(key, taken);
      if (name !== key) notes.push(`${home}$${key} is named uns['${name}'] here: a store cannot name an element as it is.`);
      named[name] = value;
    }
    uns.set(modality, named);
  }
  for (const [modality, tablesOf] of varm) {
    const taken = new Set();
    varm.set(modality, tablesOf.map(table => {
      const name = portableElementName(table.name, taken);
      if (name !== table.name) notes.push(`The ${modality} gene table ${table.name} is named varm['${name}'] here: a store cannot name an element as it is.`);
      return { ...table, name };
    }));
  }
  return { uns, varm, cellRows };
}

/**
 * The cell columns of an object of several modalities sorted by modality:
 * a column named `<key>_<modality>` (the longest of `modalities` it ends
 * with) is that modality's `<key>`, as cellucid-r names a modality's cell
 * column in an object's one cell frame and Seurat names its own
 * (`nCount_RNA`); every other is the dataset's. An object of one modality
 * gives none: its columns are all the dataset's. `objectLevel` names the
 * columns kept the dataset's whatever their name: Seurat's own counts of
 * each assay, which Seurat, cellucid-r and scanpy's readers of a Seurat
 * object all keep in the one cell frame (`seurat.js`).
 *
 * @template {{name: string}} C
 * @param {C[]} columns
 * @param {string[]} modalities - The modalities whose columns go to them
 * @param {(name: string) => boolean} [objectLevel]
 * @returns {{own: C[], byModality: Map<string, C[]>}}
 */
export function modalityColumns(columns, modalities, objectLevel = () => false) {
  const byModality = new Map();
  const own = [];
  const longestFirst = [...modalities].sort((a, b) => b.length - a.length);
  for (const column of columns) {
    const modality = objectLevel(column.name) ? undefined : longestFirst.find(name => column.name.length > name.length + 1 && column.name.endsWith(`_${name}`));
    if (modality === undefined) {
      own.push(column);
      continue;
    }
    if (!byModality.has(modality)) byModality.set(modality, []);
    byModality.get(modality).push({ ...column, name: column.name.slice(0, -(modality.length + 1)) });
  }
  return { own, byModality };
}

/**
 * An object's record (`uns['cellucid']`) with each cell column it names called
 * as the model shows it: a modality's `<key>_<modality>` (`modalityColumns`) is
 * `<modality>:<key>`. The launch defaults' `obsKeys`, a list though R held one
 * value, and the `field` of each `totalCounts` record name columns.
 * cellucid-r's `.recorded_for` writes the same names.
 *
 * @param {any} record - As `annDataCellucidRecord` gives it
 * @param {Map<string, Array<{name: string}>>} byModality
 * @returns {any}
 */
export function recordAsShown(record, byModality) {
  const shown = new Map([...byModality].flatMap(([modality, columns]) => columns.map(({ name }) => [`${name}_${modality}`, modalityKey(modality, name)])));
  const called = name => shown.get(name) ?? name;
  const total = entry => (typeof entry?.field === 'string' ? { ...entry, field: called(entry.field) } : entry);
  const { defaults, totalCounts } = record ?? {};
  const out = { ...record };
  if (defaults?.obsKeys !== undefined) out.defaults = { ...defaults, obsKeys: [defaults.obsKeys].flat().map(called) };
  if (totalCounts !== null && typeof totalCounts === 'object') {
    out.totalCounts = Object.hasOwn(totalCounts, 'field') ? total(totalCounts)
      : Object.fromEntries(Object.entries(totalCounts).map(([modality, entry]) => [modality, total(entry)]));
  }
  return out;
}

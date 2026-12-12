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
 * | `varm.table`'s home (`misc`, a `rowData` matrix column) | `varm['<key>']`, genes placed by name (a gene the table has no row of NaN); a frame when its columns are named as a table's |
 * | a cell column `<key>_<modality>` | that modality's `obs['<key>']`, in an object of several modalities (`modalityColumns`) |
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

import { STRUCTURE_HOMES } from '../structure-homes.js';
import { dimnamesOf, dimOf, vectorValues } from './r-values.js';
import { readableUns, rUnsValue } from './r-uns.js';
import { portableElementName } from '../write/names.js';
import { positionalColumnNames, reductionName } from './sce.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { StringIndex } from '../../../utils/string-index.js';

/** scanpy's root cell of a pseudotime: an `uns` key whose whole number names a cell by its row. */
const ROOT_CELL_KEY = 'iroot';

/**
 * Each element the object's record of computed results lists (its
 * `computed` entries' `keys`, `slot/key` or `<modality>:slot/key`), with the
 * result it is of.
 *
 * @param {unknown} record - `uns['cellucid']` as `plainValue` reads it
 * @returns {Array<{result: number, modality: string|null, slot: string, key: string}>}
 */
export function recordedElements(record) {
  const computed = record !== null && typeof record === 'object' ? /** @type {any} */ (record).computed : null;
  const results = Array.isArray(computed) ? computed : computed !== null && typeof computed === 'object' ? [computed] : [];
  const out = [];
  results.forEach((result, index) => {
    const keys = result?.keys;
    for (const name of typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : []) {
      const match = typeof name === 'string' ? /^(?:([^:/]+):)?([a-z]+)\/(.+)$/.exec(name) : null;
      if (match !== null) out.push({ result: index, modality: match[1] ?? null, slot: match[2], key: match[3] });
    }
  });
  return out;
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
 * a gene), a gene it has no row of holding `fill`. Columns named as a
 * table's make a frame of them. Null for a matrix of no numbers or of other
 * genes.
 */
async function geneTable(name, node, features, fill, context) {
  const dim = dimOf(node);
  if (dim === null || dim.length !== 2 || (node.kind !== 'double' && node.kind !== 'integer')) return null;
  const [rows, columnNames] = dimnamesOf(node);
  const [nRows, width] = dim;
  if (rows === null && nRows !== features.length) return null;
  const values = await vectorValues(node, context);
  if (values === null) return null;
  const at = rows === null ? null : StringIndex.of(features);
  const out = allocateTypedArray(Float64Array, features.length * width, `varm['${name}']`).fill(fill);
  for (let r = 0; r < nRows; r++) {
    const feature = at === null ? r : at.get(rows[r]);
    if (feature === undefined) continue;
    for (let c = 0; c < width; c++) out[feature * width + c] = values[c * nRows + r];
  }
  return { name, rows: features.length, columns: width, values: out, ...(positionalColumnNames(columnNames) ? {} : { names: columnNames }) };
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
 * @param {{readRegion: import('./space.js').RegionReader}} context
 * @param {string[]} notes
 * @returns {Promise<{uns: Map<string|null, Record<string, unknown>>, varm: Map<string, Object[]>, cellRows: Map<string|null, Set<string>>}>}
 */
export async function recordHomes({ kind, record, entries, defaultModality, features, loadingsOf, tables }, context, notes) {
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

  for (const element of elements) {
    if (element.slot === 'uns') {
      const name = homeName(element.key, element.modality, defaultModality);
      if (!byName.has(name)) continue;
      claimed.add(name);
      const value = readableUns(await rUnsValue(byName.get(name), context), `${home}$${name}`, notes);
      if (value !== undefined) unsOf(element.modality)[element.key] = value;
      cellRows.get(element.modality).add(element.key);
      continue;
    }
    const modality = element.modality ?? defaultModality;
    if (element.slot !== 'varm' || modality === null || !features.has(modality)) continue;
    if (varmOf(modality).some(entry => entry.name === element.key)) continue;
    let table = null;
    // Loadings, of a reduction of the same result in the same modality.
    for (const other of elements) {
      if (table !== null || other.result !== element.result || other.slot !== 'obsm' || (other.modality ?? defaultModality) !== modality) continue;
      const loadings = loadingsOf(homeName(reductionName(other.key, kind), other.modality, defaultModality));
      if (loadings !== null) table = await geneTable(element.key, loadings, features.get(modality), 0, context);
    }
    // A table, in its home.
    for (const tableHome of table === null ? homesOf('varm.table', kind) : []) {
      const name = homeName(element.key, element.modality, defaultModality);
      if (tableHome === home && byName.has(name)) {
        table = await geneTable(element.key, byName.get(name), features.get(modality), NaN, context);
        if (table !== null) claimed.add(name);
      } else if (tableHome !== home && tables.get(modality)?.has(element.key)) {
        table = await geneTable(element.key, tables.get(modality).get(element.key), features.get(modality), NaN, context);
        if (table !== null) usedTables.add(`${modality}\u0000${element.key}`);
      }
      if (table !== null) break;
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
  // Every other entry is the dataset's own `uns`, as zellkonverter carries an AnnData's there.
  for (const [name, node] of byName) {
    if (claimed.has(name)) continue;
    const value = readableUns(await rUnsValue(node, context), `${home}$${name}`, notes);
    if (value !== undefined) uns.get(null)[name] = value;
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

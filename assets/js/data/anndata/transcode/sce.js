/**
 * A parsed SingleCellExperiment, SummarizedExperiment or
 * RangedSummarizedExperiment as an AnnData model (`anndata-model.js`).
 * Slots are matched by name; the old `DataFrame` and the new `DFrame` class
 * names are both read (one file can hold both), and so is every place an
 * earlier Bioconductor kept a part, as `updateObject()` reads them: the
 * assays in a reference object (`ShallowSimpleListAssays`, its field `data`
 * a variable of its environment), the reduced dimensions in a slot of their
 * own (SingleCellExperiment before 1.8), the size factors in
 * `int_colData$size_factor` (before 1.10).
 *
 * | SingleCellExperiment | AnnData |
 * | --- | --- |
 * | `colnames` / `colData` | `obs` index / `obs` columns (`Rle` columns expanded); with several experiments a column `<key>_<experiment>` is that modality's `obs['<key>']` (`r-homes.js` `modalityColumns`) |
 * | `int_colData$reducedDims` | `obsm`: scater's `PCA`, `UMAP`, `TSNE`, `DiffusionMap` as `X_pca`, `X_umap`, `X_tsne`, `X_diffmap`; one an apply wrote under its key, a modality's in that modality's `obsm`; one named `X_<name>` (zellkonverter's) as itself; any other `<name>` as `X_<name>`; a frame when its colnames are a table's, or when it is a `data.frame` of number columns (anndataR's reading of an obsm data frame) |
 * | a `LinearEmbeddingMatrix` reducedDim (anndataR's `obsm['X_pca']` with `varm['PCs']`) | its `sampleFactors` as the reducedDim, its `featureLoadings` as the `rotation` |
 * | a reducedDim's `rotation` | `varm['<key>']` the object's record lists with it (`varm/PCs` with `obsm/X_pca`), every gene a row (`r-homes.js`) |
 * | `int_colData$size_factor` (an earlier version's; now `colData$sizeFactor`, a column as any other) | `obs['size_factor']` |
 * | `assays`: `logcounts`, else `counts`, else the first | `X`; the others `layers` |
 * | row names, `rowData` (`rowRanges` mcols for ranged objects) | `var`; a matrix column of it `varm['<column>']` |
 * | `int_colData$altExps` | modalities (the main experiment first); the cells' columns, reductions and pairs, and the cellucid record, one keeps itself are noted, not read |
 * | `int_colData$colPairs` | `obsp` |
 * | a SpatialExperiment's `int_colData$spatialCoords`, `int_metadata$imgData` | `obsm['spatial']`, `uns['spatial']` (`r-tissue.js`) |
 * | `metadata$cellucid` | `uns['cellucid']` (cellucid-r's records of applies and computed results as JSON text, `annDataCellucidRecord`; the columns it names as shown, `r-homes.js` `recordAsShown`) |
 * | `metadata$<key>` | `uns['<key>']` (`r-uns.js`); a modality's (`<modality>:uns/<key>` in the record) in its `uns` (`r-homes.js`) |
 *
 * A main experiment whose assays are all backed by files outside the `.rds`
 * (HDF5Array, DelayedArray) is refused with the R line that brings them in;
 * an alternative one is left out, and the opening's notes say so.
 *
 * A reduction's key follows one table (`SCATER_REDUCED_DIMS`), a
 * reducedDim's and a Seurat reduction's alike (`as.Seurat()` keeps a
 * SingleCellExperiment's names), which cellucid-r reads both ways as the
 * shared `reduced-dim-names.json`: its `cellucid_prepare(data = )` and
 * `cellucid_view()` read an object's reductions by it, and its session apply
 * writes `X_pca` as the reducedDim `PCA`, so an object written and read
 * again shows the session's keys. A reducedDim
 * already named as a key (`X_umap`, as zellkonverter names an AnnData's
 * obsm) is that key. A key without `X_` (Palantir's `DM_EigenVectors`,
 * scANVI's `scanvi`) is written as the reduction of its own name, which
 * would come back as `X_<name>`: a reduction the object's record says an
 * apply wrote (`computed`, each result's keys `obsm/<key>`) is read under
 * that key first (`recordedReductionKeys`, cellucid-r's
 * `.recorded_reduction_keys`). The shared file's `keys` cases hold the
 * reading in both languages (cellucid-r's `.reduction_obsm_keys`, which
 * also reads a reduction under the key a session applied to the object
 * names).
 *
 * A reducedDim the object's record says is a table (`computed`, a result's
 * `tables`: the fates of clusters `1` and `2`) is read as an `obsm` data
 * frame of its columns, whatever their names. One it does not list is a
 * table when its colnames are a table's (`Alpha`, `Beta`), not only each
 * column's place (`PC1`…, `UMAP_1`…, `positionalColumnNames`); the shared
 * file's `positional` cases hold that rule in both languages. Seurat keeps
 * a table's names, and only a table's, in the reduction's `misc$columns`
 * (`seurat.js`).
 *
 * @module data/anndata/transcode/sce
 */

import {
  attribute,
  classesOf,
  dataFrameOf,
  dimOf,
  hasClass,
  isNull,
  item,
  namedItems,
  plainValue,
  scalarString,
  strings,
  vectorNumbers,
  vectorValues,
} from './r-values.js';
import { cellsByFeatures, describeMatrix, storedEntries } from './r-matrices.js';
import { modalityColumns, modalityReductions, recordAsShown, recordHomes, recordedElements, recordedTables } from './r-homes.js';
import { experimentPositions, experimentSections, placeTissue } from './r-tissue.js';
import { RObjectRefusal, orLeftOut } from './refusals.js';
import { basisKey } from '../../data-mapping.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { allocateTypedArray, copyTypedArray } from '../../../utils/large-arrays.js';

/**
 * The reducedDim name scater gives each obsm key it names its own way
 * (`runPCA()`, `runUMAP()`, `runTSNE()`, and `plotDiffusionMap()`'s
 * `dimred`, the name its defunct `runDiffusionMap()` wrote); every other
 * reducedDim `<name>` is `X_<name>`, its case kept, or itself when already
 * named `X_<name>`.
 */
const SCATER_REDUCED_DIMS = Object.freeze({ X_diffmap: 'DiffusionMap', X_pca: 'PCA', X_tsne: 'TSNE', X_umap: 'UMAP' });

const SCATER_KEYS = new Map(Object.entries(SCATER_REDUCED_DIMS).map(([key, name]) => [name, key]));

/**
 * Column names that say only each column's place, and names that are a
 * table's: the cases `positionalColumnNames` and cellucid-r's
 * `.positional_column_names` both run (the shared file holds them).
 */
const POSITIONAL_CASES = Object.freeze([
  { columns: null, positional: true },
  { columns: ['PC1', 'PC2', 'PC3'], positional: true },
  { columns: ['UMAP_1', 'UMAP_2'], positional: true },
  { columns: ['tSNE1', 'tSNE2'], positional: true },
  { columns: ['DC0', 'DC1', 'DC2'], positional: true },
  { columns: ['1', '2'], positional: true },
  { columns: ['V1'], positional: true },
  { columns: ['Alpha', 'Beta'], positional: false },
  { columns: ['Beta'], positional: false },
  { columns: ['PC1', 'PC3'], positional: false },
  { columns: ['PC2', 'PC3'], positional: false },
  { columns: ['PC1', 'UMAP2'], positional: false },
  { columns: ['0.0', '0.5', '1.0'], positional: false },
]);

/**
 * Whether a reducedDim's column names say only each column's place: none,
 * or one text followed by 1..k or 0..k-1 (`PC1`, `UMAP_1`, `tSNE1`, `DC1`,
 * `V1`). Other names are a table's, and the reducedDim is read as a frame:
 * the rule for one no record of computed results lists (`recordedTables`).
 *
 * @param {ReadonlyArray<string>|null} names
 * @returns {boolean}
 */
export function positionalColumnNames(names) {
  if (names === null || names.length === 0) return true;
  const prefix = String(names[0]).replace(/[0-9]+$/, '');
  return [1, 0].some(first => names.every((name, at) => name === `${prefix}${at + first}`));
}

/**
 * The obsm key a reduction (Seurat) or reducedDim is read as: the key an
 * apply wrote it from, scanpy's for a name of scater's, the name itself
 * when it is already a key (`X_umap`), else `X_<name>`.
 *
 * @param {string} name
 * @param {ReadonlyMap<string, string>} recorded - `recordedReductionKeys`
 * @returns {string}
 */
export function reductionKey(name, recorded) {
  return recorded.get(name) ?? SCATER_KEYS.get(name) ?? basisKey(name);
}

/**
 * Reduction names and the obsm key each is read as with no record: the
 * cases `reductionKey` and cellucid-r's `.reduction_obsm_keys` both run
 * (the shared file holds them).
 */
const KEY_CASES = Object.freeze([
  { name: 'PCA', key: 'X_pca' },
  { name: 'UMAP', key: 'X_umap' },
  { name: 'DiffusionMap', key: 'X_diffmap' },
  { name: 'umap', key: 'X_umap' },
  { name: 'Diffmap', key: 'X_Diffmap' },
  { name: 'X_umap', key: 'X_umap' },
  { name: 'X_UMAP', key: 'X_UMAP' },
  { name: 'X_umap_2d', key: 'X_umap_2d' },
  { name: 'scanvi', key: 'X_scanvi' },
  { name: 'x_umap', key: 'X_x_umap' },
]);

/**
 * The obsm key of each reduction an apply wrote, by the name it wrote it
 * under: the object's record (`uns['cellucid']`, read from `metadata$cellucid`
 * or Seurat's `misc$cellucid`) lists each computed result's keys as
 * `obsm/<key>`, a modality's as `<modality>:obsm/<key>`. The dataset's own
 * and the default modality's are written under the key's reduction name
 * (scater's for a SingleCellExperiment, the key without `X_` otherwise) and
 * read back as the key; another modality's is written as `<name>_<modality>`
 * and read by the prefix rule.
 *
 * @param {unknown} cellucid - The record, as `plainValue` reads it
 * @param {'sce'|'se'|'seurat'} kind
 * @param {string|null} defaultModality
 * @returns {Map<string, string>} Key by reduction name
 */
export function recordedReductionKeys(cellucid, kind, defaultModality) {
  const out = new Map();
  for (const { slot, modality, key } of recordedElements(cellucid)) {
    if (slot === 'obsm' && (modality === null || modality === defaultModality)) out.set(reductionName(key, kind), key);
  }
  return out;
}

/**
 * The name an apply writes the reduction of an obsm key under: scater's
 * for a SingleCellExperiment's (`X_pca` is `PCA`), else the key without
 * `X_` (Seurat's `pca`).
 *
 * @param {string} key
 * @param {'sce'|'se'|'seurat'} kind
 * @returns {string}
 */
export function reductionName(key, kind) {
  return kind !== 'seurat' && Object.hasOwn(SCATER_REDUCED_DIMS, key) ? SCATER_REDUCED_DIMS[key] : key.replace(/^X_/, '');
}

/** The records an R package keeps in an object's cellucid record as lists, which an AnnData keeps as JSON text. */
const JSON_TEXT_RECORDS = Object.freeze(['history_applied', 'computed', 'analyses']);

/**
 * An R object's cellucid record (`metadata$cellucid`, Seurat's
 * `misc$cellucid`, as `plainValue` reads it) as `uns['cellucid']` holds it
 * in an AnnData: the lists cellucid-r's apply keeps there (each applied
 * history, each computed result and its keys, each analysis written) as the
 * JSON text of a list, as cellucid-python's apply and the web app's copy
 * write them (`anndata-cellucid-metadata.js`); a computed result's lists of
 * text are lists even when R held one value (`computedEntry`). Their `NULL`
 * members are JSON's null, as the history model's nullable fields are (an
 * expression target's `cells`, an analysis provenance's `scope`); the rest
 * (identity, launch defaults) as it is, without its `NULL` members, which
 * `uns` keeps no member for.
 *
 * @param {unknown} record
 * @returns {unknown}
 */
export function annDataCellucidRecord(record) {
  if (record === null || typeof record !== 'object' || Array.isArray(record)) return record;
  const out = {};
  for (const [key, value] of Object.entries(record)) {
    if (!JSON_TEXT_RECORDS.includes(key) || typeof value === 'string') {
      const kept = withoutNulls(value);
      if (kept !== null) out[key] = kept;
      continue;
    }
    const entries = Array.isArray(value) ? value : [value];
    out[key] = JSON.stringify(key === 'computed' ? entries.map(computedEntry) : entries);
  }
  return out;
}

/** `entry` with each of its `members` that R held as a vector of one value, read as that value, the list it is. */
function withLists(entry, members) {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return entry;
  return { ...entry, ...Object.fromEntries(members.filter(member => typeof entry[member] === 'string').map(member => [member, [entry[member]]])) };
}

/**
 * A computed result as the history model has it (`AppliedComputed`): its
 * keys, its tables, and the categories and columns each element that follows
 * a labeling holds, as lists (cellucid-r's `.computed_record_json`).
 */
function computedEntry(entry) {
  const listed = withLists(entry, ['keys', 'tables']);
  return Array.isArray(listed?.follows) ? { ...listed, follows: listed.follows.map(follower => withLists(follower, ['categories', 'columns'])) } : listed;
}

/** A plain value with its null members left out, at every depth. */
function withoutNulls(value) {
  if (Array.isArray(value)) return value.map(withoutNulls);
  if (value === null || typeof value !== 'object') return value;
  const out = {};
  for (const [key, member] of Object.entries(value)) {
    const kept = withoutNulls(member);
    if (kept !== null) out[key] = kept;
  }
  return out;
}

/** `SCATER_REDUCED_DIMS`, the positional cases and the key cases as the exact bytes of the shared `reduced-dim-names.json`. */
export function reducedDimNamesJson() {
  return `${JSON.stringify({ schema: 1, names: SCATER_REDUCED_DIMS, positional: POSITIONAL_CASES, keys: KEY_CASES }, null, 2)}\n`;
}

/** Whether a parsed object is a SummarizedExperiment (or a class extending it). */
export function isSummarizedExperiment(node) {
  return node?.kind === 'S4' && attribute(node, 'assays') !== null && attribute(node, 'colData') !== null;
}

/** Whether it is a SingleCellExperiment (or extends one: `int_colData`). */
export function isSingleCellExperiment(node) {
  return isSummarizedExperiment(node) && (hasClass(node, 'SingleCellExperiment') || attribute(node, 'int_colData') !== null);
}

/** The SingleCellExperiment version that wrote an object, or null. */
function sceVersion(node) {
  const version = item(attribute(node, 'int_metadata'), 'version');
  const numbers = version?.kind === 'list' ? version.items?.[0]?.values : null;
  return numbers ? Array.from(numbers).join('.') : null;
}

/**
 * The variable of a reference object's environment that holds its field
 * `data`: R keeps the value of a field with a declared class under `.->`, and
 * under the field's own name the function that checks what is assigned to it.
 */
export const ASSAYS_FIELD = '.->data';

/**
 * The assays of an experiment, by name, in order: the slot `data` of its
 * `SimpleAssays`, or the field of that name of an earlier version's
 * reference object (`ASSAYS_FIELD`, which `rObjectPlan` has read).
 */
function assaysOf(node) {
  const assays = attribute(node, 'assays');
  const data = attribute(assays, 'data') ?? attribute(assays, '.xData')?.variables?.[ASSAYS_FIELD] ?? null;
  const list = attribute(data, 'listData') ?? (data?.kind === 'list' ? data : null);
  return namedItems(list).filter(entry => entry.name !== null);
}

/** Feature names of an experiment: `NAMES`, `rowRanges` names, else the first assay's row names. */
function featureNamesOf(node, assays) {
  const own = strings(attribute(node, 'NAMES'));
  if (own !== null) return own;
  const ranges = attribute(node, 'rowRanges');
  const names = strings(attribute(attribute(ranges, 'partitioning'), 'NAMES')) ?? strings(attribute(ranges, 'NAMES')) ??
    strings(attribute(attribute(ranges, 'ranges'), 'NAMES'));
  if (names !== null) return names;
  for (const { value } of assays) {
    const rownames = describeMatrix(value).rownames;
    if (rownames) return rownames;
  }
  return null;
}

/** The R line that puts an assay of another class into one Cellucid reads. */
const inSparse = assayName => `In R: assay(sce, "${assayName}") <- as(assay(sce, "${assayName}"), "dgCMatrix")`;

/**
 * One experiment's features, var and layers (assays), X first; `other`: its
 * first assay of a class Cellucid does not read, or null. `within`: where it
 * is in the object, before `assays` (empty for the main one,
 * `altExps$<name>@`).
 */
async function experiment(within, node, context, notes, nCells) {
  const assays = assaysOf(node);
  const order = ['logcounts', 'counts'];
  assays.sort((a, b) => {
    const ra = order.includes(a.name) ? order.indexOf(a.name) : 2;
    const rb = order.includes(b.name) ? order.indexOf(b.name) : 2;
    return ra - rb;
  });
  const features = featureNamesOf(node, assays);
  const layers = [];
  const outside = [];
  let other = null;
  for (const { name: assayName, value } of assays) {
    const matrix = describeMatrix(value);
    if (matrix.kind === 'external') {
      outside.push({ assayName, matrix });
      notes.push(`${within}assays$${assayName} is kept outside the file (${matrix.where}) and was not read.`);
      continue;
    }
    if (matrix.kind === 'unknown') {
      notes.push(`${within}assays$${assayName} is a ${matrix.className}, which Cellucid does not read. ${inSparse(assayName)}.`);
      other ??= { assayName, className: matrix.className };
      continue;
    }
    if (matrix.ncol !== nCells) {
      notes.push(`${within}assays$${assayName} has ${formatCountOf(matrix.ncol, 'column')} for ${formatCountOf(nCells, 'cell')} and was not read.`);
      continue;
    }
    layers.push({ name: assayName, nrow: matrix.nrow, entries: storedEntries(matrix), build: () => cellsByFeatures(matrix, context) });
  }
  if (layers.length === 0 && outside.length > 0) {
    const { assayName, matrix } = outside[0];
    throw new RObjectRefusal(
      `This ${classesOf(node)[0] ?? 'experiment'} keeps its ${assayName} assay outside the file (${matrix.where}). ` +
      `${inSparse(assayName)}, then saveRDS(sce, file); or open it with cellucid::cellucid_view(sce).`,
      { slot: `${within}assays$${assayName}`, reason: 'external-matrix' }
    );
  }
  const nFeatures = layers[0]?.nrow ?? features?.length ?? 0;
  const ranges = attribute(node, 'rowRanges');
  const frame = await dataFrameOf(attribute(ranges, 'elementMetadata'), context) ?? await dataFrameOf(attribute(node, 'elementMetadata'), context);
  // A matrix column of rowData is a gene table (`varm`, `r-homes.js`), not a var column.
  const tables = new Map();
  for (const column of frame?.columns ?? []) if (dimOf(column.node)?.length === 2) tables.set(column.name, column.node);
  return {
    features: features ?? Array.from({ length: nFeatures }, (_, i) => String(i)),
    layers: layers.filter(layer => layer.nrow === nFeatures),
    other,
    var: frame === null ? null : { ...frame, columns: frame.columns.filter(column => !tables.has(column.name)) },
    tables,
  };
}

/**
 * Notes what an alternative experiment, an object of its own, keeps of the
 * cells: its colData, reducedDims and colPairs, and its cellucid record. The cells' columns,
 * reductions and graph are the object's own (`<key>_<experiment>`,
 * `r-homes.js`), as the record is. cellucid-r's `.experiment_cells_not_read` names the same.
 */
async function cellsNotRead(name, node, context, notes) {
  const internal = await dataFrameOf(attribute(node, 'int_colData'), context);
  const internalItem = part => internal?.columns.find(column => column.name === part)?.node ?? null;
  for (const [part, frame] of [
    ['colData', attribute(node, 'colData')], ['reducedDims', internalItem('reducedDims')], ['colPairs', internalItem('colPairs')],
  ]) {
    const names = ((await dataFrameOf(frame, context))?.columns ?? []).map(column => column.name);
    if (names.length > 0) notes.push(`altExps$${name}$${part}: ${names.join(', ')} not read (the object's own are).`);
  }
  const record = item(attribute(node, 'metadata'), 'cellucid');
  if (record !== null && !isNull(record)) notes.push(`altExps$${name}$metadata$cellucid not read (a dataset has one record, the object's).`);
}

/**
 * A reducedDim as an `obsm` entry of the model with its loadings (null when
 * it has none), or null when it holds no number a cell. A matrix is itself,
 * its `rotation` the loadings. A `LinearEmbeddingMatrix`
 * (SingleCellExperiment's class, which anndataR's `as_SingleCellExperiment`
 * makes of `obsm['X_pca']` with `varm['PCs']`) is its `sampleFactors`, its
 * `featureLoadings` the loadings when they have rows. A `data.frame` of
 * number columns (anndataR's reading of an obsm data frame) is read as the
 * matrix of them. Its columns keep their names, a table, where the record
 * says it is one (`table`), else where they are a table's
 * (`positionalColumnNames`). cellucid-r's `.dataset_from` reads each the
 * same way.
 */
async function reducedDimEntry(node, nCells, context, table) {
  const namesOf = names => (names === null || (!table && positionalColumnNames(names)) ? {} : { names });
  if (node?.kind === 'list' && hasClass(node, 'data.frame')) {
    const frame = await dataFrameOf(node, context);
    if (frame.rows !== nCells || frame.columns.length === 0) return null;
    const values = allocateTypedArray(Float64Array, nCells * frame.columns.length, 'A reducedDim data frame');
    for (const [at, column] of frame.columns.entries()) {
      if (column.node?.kind !== 'double' && column.node?.kind !== 'integer') return null;
      const read = await vectorNumbers(column.node, context);
      if (read === null || read.length !== nCells) return null;
      values.set(read, at * nCells);
    }
    return { rows: nCells, columns: frame.columns.length, values, ...namesOf(frame.columns.map(column => column.name)), loadings: null };
  }
  const embedding = hasClass(node, 'LinearEmbeddingMatrix');
  const matrix = describeMatrix(embedding ? attribute(node, 'sampleFactors') : node);
  if (matrix.kind !== 'dense' || matrix.nrow !== nCells || matrix.ncol === 0) return null;
  const loadings = attribute(node, embedding ? 'featureLoadings' : 'rotation');
  return {
    rows: nCells,
    columns: matrix.ncol,
    node: matrix.values,
    ...namesOf(matrix.colnames),
    loadings: loadings !== null && (dimOf(loadings)?.[0] ?? 0) > 0 ? loadings : null,
  };
}

/** A SelfHits graph as a cells × cells `csr_matrix`. */
async function selfHitsGraph(hits, nCells, context) {
  const from = await vectorValues(attribute(hits, 'from'), context);
  const to = await vectorValues(attribute(hits, 'to'), context);
  if (from === null || to === null) return null;
  // The weights are the first metadata column, whatever its name, as
  // SingleCellExperiment reads them (`.hits2mat`): `colPair<-` of a sparse
  // matrix names it `x`, a SelfHits made by hand often `value`; none is 1.
  const metadata = await dataFrameOf(attribute(hits, 'elementMetadata'), context);
  const weights = metadata?.columns[0]?.node ?? null;
  const values = weights === null ? null : await vectorNumbers(weights, context);
  const indptr = allocateTypedArray(Int32Array, nCells + 1, 'Graph indptr');
  for (let k = 0; k < from.length; k++) indptr[from[k]]++;
  // int32 pointers: a graph past 2^31 - 1 edges is refused, never wrapped.
  if (from.length > 0x7fffffff) throw new RangeError(`A cell graph of ${formatCountOf(from.length, 'edge')} is more than one array holds.`);
  for (let c = 0; c < nCells; c++) indptr[c + 1] += indptr[c];
  const next = copyTypedArray(Int32Array, indptr.subarray(0, nCells), 'Graph indptr');
  const indices = allocateTypedArray(Int32Array, from.length, 'Graph indices');
  const data = allocateTypedArray(Float64Array, from.length, 'Graph values');
  // SelfHits are sorted by `from`, then `to`: one pass places them.
  for (let k = 0; k < from.length; k++) {
    const at = next[from[k] - 1]++;
    indices[at] = to[k] - 1;
    data[at] = values === null ? 1 : values[k];
  }
  return { format: 'csr', shape: [nCells, nCells], indptr: { values: indptr }, indices: { values: indices }, data: { values: data } };
}

/**
 * The AnnData model of one parsed SingleCellExperiment or
 * SummarizedExperiment.
 *
 * @param {Object} root
 * @param {{space: Object, readRegion: import('./space.js').RegionReader}} context
 * @returns {Promise<Object>}
 */
export async function sceModel(root, context) {
  const notes = [];
  const kind = isSingleCellExperiment(root) ? 'SingleCellExperiment' : (classesOf(root)[0] ?? 'SummarizedExperiment');
  const colData = await dataFrameOf(attribute(root, 'colData'), context);
  const nCells = colData?.rows ?? 0;
  const obsNames = colData?.rowNames ?? Array.from({ length: nCells }, (_, i) => String(i));
  const obsColumns = (colData?.columns ?? []).filter(column => column.name !== '');
  const internal = await dataFrameOf(attribute(root, 'int_colData'), context);
  const internalItem = name => internal?.columns.find(column => column.name === name)?.node ?? null;
  const sizeFactor = internalItem('size_factor');
  if (sizeFactor !== null && !obsColumns.some(column => column.name === 'size_factor' || column.name === 'sizeFactor')) {
    obsColumns.push({ name: 'size_factor', node: sizeFactor });
  }

  const main = await experiment('', root, context, notes, nCells);
  if (main.layers.length === 0 && nCells > 0) notes.push('The main experiment has no assay Cellucid reads.');
  const mainName = scalarString(item(attribute(root, 'int_metadata'), 'mainExpName')) ?? 'main';
  const homeKind = kind === 'SingleCellExperiment' ? 'sce' : 'se';

  const experiments = [];
  if (main.layers.length > 0) experiments.push({ name: mainName, read: main });
  const alternatives = await dataFrameOf(internalItem('altExps'), context);
  for (const { name, node } of alternatives?.columns ?? []) {
    const se = attribute(node, 'se') ?? node;
    if (!isSummarizedExperiment(se)) continue;
    const read = () => experiment(`altExps$${name}@`, se, context, notes, nCells);
    const alternative = experiments.length === 0 ? await read() : await orLeftOut(read);
    if (alternative !== null && alternative.layers.length > 0) experiments.push({ name, read: alternative });
    await cellsNotRead(name, se, context, notes);
  }
  if (experiments.length === 0 && main.other !== null) {
    const { assayName, className } = main.other;
    throw new RObjectRefusal(
      `This ${kind} keeps its ${assayName} assay as a ${className}, which Cellucid does not read. ` +
      `${inSparse(assayName)}, then saveRDS(sce, file).`,
      { slot: 'assays', reason: 'matrix-class' }
    );
  }
  if (experiments.length === 0) throw new RObjectRefusal(`This ${kind} has no assay Cellucid reads in the file. In R: assay(x, "counts") <- as(counts, "dgCMatrix"), then saveRDS(x, file).`, { slot: 'assays', reason: 'no-assay' });

  const metadata = attribute(root, 'metadata');
  const cellucid = item(metadata, 'cellucid');
  const record = !isNull(cellucid) && cellucid !== null ? await plainValue(cellucid, context) : null;
  const recorded = recordedReductionKeys(record, homeKind, mainName);
  const elements = recordedElements(record);
  const placed = experiments.length > 1 ? modalityReductions(elements, homeKind, mainName) : new Map();
  const isTable = recordedTables(elements, mainName);

  const obsm = [];
  const modalityObsm = new Map();
  const reduced = await dataFrameOf(internalItem('reducedDims') ?? attribute(root, 'reducedDims'), context);
  const reducedByName = new Map();
  // Two reducedDims read as one key (scater's `UMAP` beside a `umap`): the
  // first in the object's order is read, as cellucid-r reads it.
  const readAs = new Map();
  for (const { name, node } of reduced?.columns ?? []) {
    const own = placed.get(name);
    const key = own?.key ?? reductionKey(name, recorded);
    const read = await reducedDimEntry(node, nCells, context, isTable(own?.modality ?? null, key));
    if (read === null) {
      notes.push(`reducedDims$${name} is not a ${nCells}-row numeric matrix and was not read.`);
      continue;
    }
    const { loadings, ...entry } = read;
    reducedByName.set(name, loadings);
    if (own !== undefined) {
      if (!modalityObsm.has(own.modality)) modalityObsm.set(own.modality, []);
      modalityObsm.get(own.modality).push({ name: key, ...entry });
      continue;
    }
    if (readAs.has(key)) {
      notes.push(`reducedDims$${name} is read as obsm['${key}'], as reducedDims$${readAs.get(key)} is, and was not read.`);
      continue;
    }
    readAs.set(key, name);
    obsm.push({ name: key, ...entry });
  }
  placeTissue(obsm, await experimentPositions(internalItem('spatialCoords'), nCells, context), experiments.map(({ name }) => name));

  const obsp = [];
  const pairs = await dataFrameOf(internalItem('colPairs'), context);
  for (const { name, node } of pairs?.columns ?? []) {
    // SingleCellExperiment keeps each pairing as a DualSubset around its SelfHits.
    const hits = hasClass(node, 'DualSubset') ? attribute(node, 'hits') : node;
    if (!hasClass(hits, 'SelfHits')) continue;
    const graph = await selfHitsGraph(hits, nCells, context);
    if (graph !== null) obsp.push({ name, matrix: graph });
  }

  const { own, byModality } = modalityColumns(obsColumns, experiments.length > 1 ? experiments.map(({ name }) => name) : []);
  const homes = await recordHomes({
    kind: homeKind,
    record,
    entries: namedItems(metadata),
    defaultModality: mainName,
    features: new Map(experiments.map(({ name, read }) => [name, read.features])),
    // The reducedDim read as the reduction's key (anndataR keeps `X_pca` under its own name, scater as `PCA`).
    loadingsOf: name => reducedByName.get(readAs.get(reductionKey(name, recorded)) ?? name) ?? null,
    tables: new Map(experiments.map(({ name, read }) => [name, read.tables])),
    columns: byModality,
  }, context, notes);
  const uns = { ...homes.uns.get(null) };
  const sections = await experimentSections(item(attribute(root, 'int_metadata'), 'imgData'), context, notes);
  if (Object.keys(sections).length > 0) uns.spatial = sections;
  if (record !== null) uns.cellucid = recordAsShown(annDataCellucidRecord(record), byModality);

  const modalities = experiments.map(({ name, read }) => ({
    name,
    features: read.features,
    var: read.var,
    variable: new Set(),
    cells: null,
    layers: read.layers,
    obs: byModality.get(name) ?? [],
    obsm: modalityObsm.get(name) ?? [],
    uns: homes.uns.get(name) ?? {},
    varm: homes.varm.get(name) ?? [],
    cellRows: homes.cellRows.get(name) ?? new Set(),
  }));

  return {
    kind,
    version: sceVersion(root),
    obs: { names: obsNames, columns: own },
    obsm,
    obsp,
    modalities,
    uns,
    cellRows: homes.cellRows.get(null),
    notes,
  };
}

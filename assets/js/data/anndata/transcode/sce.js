/**
 * A parsed SingleCellExperiment (1.8 and later, when `reducedDims` moved
 * into `int_colData`), SummarizedExperiment or RangedSummarizedExperiment
 * as an AnnData model (`anndata-model.js`). Slots are matched by name; the
 * old `DataFrame` and the new `DFrame` class names are both read (one file
 * can hold both).
 *
 * | SingleCellExperiment | AnnData |
 * | --- | --- |
 * | `colnames` / `colData` | `obs` index / `obs` columns (`Rle` columns expanded) |
 * | `int_colData$reducedDims` | `obsm`: scater's `PCA`, `UMAP`, `TSNE`, `DiffusionMap` as `X_pca`, `X_umap`, `X_tsne`, `X_diffmap`; one an apply wrote under its key; one named `X_<name>` (zellkonverter's) as itself; any other `<name>` as `X_<name>`; a frame when its colnames are a table's |
 * | `int_colData$sizeFactor` (or `colData$sizeFactor`) | `obs['size_factor']` |
 * | `assays`: `logcounts`, else `counts`, else the first | `X`; the others `layers` |
 * | row names, `rowData` (`rowRanges` mcols for ranged objects) | `var` |
 * | `int_colData$altExps` | modalities (the main experiment first) |
 * | `int_colData$colPairs` | `obsp` |
 * | `metadata$cellucid` | `uns['cellucid']` (cellucid-r's records of applies and computed results as JSON text, `annDataCellucidRecord`) |
 *
 * Assays backed by files outside the `.rds` (HDF5Array, DelayedArray) are
 * refused with the R line that brings them in.
 *
 * A reducedDim's key follows one table (`SCATER_REDUCED_DIMS`), which
 * cellucid-r reads both ways as the shared `reduced-dim-names.json`: its
 * `cellucid_prepare(data = )` and `cellucid_view()` read an object's
 * reducedDims by it, and its session apply writes `X_pca` as `PCA`, so an
 * object written and read again shows the session's keys. A reducedDim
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
 * A reducedDim whose colnames are a table's (`Alpha`, `Beta`: a fate table
 * an apply wrote), not only each column's place (`PC1`…, `UMAP_1`…,
 * `positionalColumnNames`), is read as an `obsm` data frame of those
 * columns; the shared file's `positional` cases hold the rule in both
 * languages. Seurat keeps the names in the reduction's `misc$columns`
 * (`seurat.js`).
 *
 * @module data/anndata/transcode/sce
 */

import {
  attribute,
  classesOf,
  dataFrameOf,
  hasClass,
  isNull,
  item,
  namedItems,
  plainValue,
  scalarString,
  strings,
  vectorValues,
} from './r-values.js';
import { cellsByFeatures, describeMatrix } from './r-matrices.js';
import { RObjectRefusal } from './refusals.js';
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
 * `V1`). Other names are a table's, and the reducedDim is read as a frame.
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
 * apply wrote it from, scanpy's for a reducedDim scater names, the name
 * itself when it is already a key (`X_umap`), else `X_<name>`.
 *
 * @param {string} name
 * @param {'sce'|'seurat'} kind
 * @param {ReadonlyMap<string, string>} recorded - `recordedReductionKeys`
 * @returns {string}
 */
export function reductionKey(name, kind, recorded) {
  return recorded.get(name) ?? (kind === 'sce' ? SCATER_KEYS.get(name) : undefined) ?? (name.startsWith('X_') ? name : `X_${name}`);
}

/**
 * Reduction names and the obsm key each is read as with no record: the
 * cases `reductionKey` and cellucid-r's `.reduction_obsm_keys` both run
 * (the shared file holds them).
 */
const KEY_CASES = Object.freeze([
  { kind: 'sce', name: 'PCA', key: 'X_pca' },
  { kind: 'sce', name: 'DiffusionMap', key: 'X_diffmap' },
  { kind: 'sce', name: 'umap', key: 'X_umap' },
  { kind: 'sce', name: 'Diffmap', key: 'X_Diffmap' },
  { kind: 'sce', name: 'X_umap', key: 'X_umap' },
  { kind: 'sce', name: 'X_pca', key: 'X_pca' },
  { kind: 'sce', name: 'scanvi', key: 'X_scanvi' },
  { kind: 'seurat', name: 'PCA', key: 'X_PCA' },
  { kind: 'seurat', name: 'umap', key: 'X_umap' },
  { kind: 'seurat', name: 'X_umap_2d', key: 'X_umap_2d' },
  { kind: 'seurat', name: 'scanvi', key: 'X_scanvi' },
  { kind: 'seurat', name: 'x_umap', key: 'X_x_umap' },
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
 * @param {'sce'|'seurat'} kind
 * @param {string|null} defaultModality
 * @returns {Map<string, string>} Key by reduction name
 */
export function recordedReductionKeys(cellucid, kind, defaultModality) {
  const out = new Map();
  const computed = cellucid !== null && typeof cellucid === 'object' ? /** @type {any} */ (cellucid).computed : null;
  const results = Array.isArray(computed) ? computed : computed !== null && typeof computed === 'object' ? [computed] : [];
  for (const result of results) {
    const keys = result?.keys;
    for (const name of typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : []) {
      const match = typeof name === 'string' ? /^(?:(.*):)?obsm\/(.+)$/.exec(name) : null;
      if (match === null || (match[1] !== undefined && match[1] !== defaultModality)) continue;
      const key = match[2];
      out.set(kind === 'sce' && Object.hasOwn(SCATER_REDUCED_DIMS, key) ? SCATER_REDUCED_DIMS[key] : key.replace(/^X_/, ''), key);
    }
  }
  return out;
}

/** The records an R package keeps in an object's cellucid record as lists, which an AnnData keeps as JSON text. */
const JSON_TEXT_RECORDS = Object.freeze(['history_applied', 'computed', 'analyses']);

/**
 * An R object's cellucid record (`metadata$cellucid`, Seurat's
 * `misc$cellucid`, as `plainValue` reads it) as `uns['cellucid']` holds it
 * in an AnnData: the lists cellucid-r's apply keeps there (each applied
 * history, each computed result and its keys, each analysis written) as the
 * JSON text of a list, as cellucid-python's apply and the web app's copy
 * write them (`anndata-cellucid-metadata.js`); a computed result's keys a
 * list even when R held one. The rest as it is.
 *
 * @param {unknown} record
 * @returns {unknown}
 */
export function annDataCellucidRecord(record) {
  if (record === null || typeof record !== 'object' || Array.isArray(record)) return record;
  const out = { ...record };
  for (const key of JSON_TEXT_RECORDS) {
    if (!Object.hasOwn(out, key) || typeof out[key] === 'string') continue;
    const entries = Array.isArray(out[key]) ? out[key] : [out[key]];
    out[key] = JSON.stringify(key !== 'computed' ? entries : entries.map(entry => (
      entry !== null && typeof entry === 'object' && typeof entry.keys === 'string' ? { ...entry, keys: [entry.keys] } : entry
    )));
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

/** The assays of an experiment, by name, in order. */
function assaysOf(node) {
  const assays = attribute(node, 'assays');
  const data = attribute(assays, 'data');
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

/** One experiment's features, var and layers (assays), X first. */
async function experiment(name, node, context, notes, nCells) {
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
  for (const { name: assayName, value } of assays) {
    const matrix = describeMatrix(value);
    if (matrix.kind === 'external') {
      outside.push({ assayName, matrix });
      notes.push(`assays$${assayName} is kept outside the file (${matrix.where}) and was not read.`);
      continue;
    }
    if (matrix.kind === 'unknown') {
      notes.push(`assays$${assayName} is a ${matrix.className}, which Cellucid does not read.`);
      continue;
    }
    if (matrix.ncol !== nCells) {
      notes.push(`assays$${assayName} has ${formatCountOf(matrix.ncol, 'column')} for ${formatCountOf(nCells, 'cell')} and was not read.`);
      continue;
    }
    layers.push({ name: assayName, nrow: matrix.nrow, build: () => cellsByFeatures(matrix, context) });
  }
  if (layers.length === 0 && outside.length > 0) {
    const { assayName, matrix } = outside[0];
    throw new RObjectRefusal(
      `This ${classesOf(node)[0] ?? 'experiment'} keeps its ${assayName} assay outside the file (${matrix.where}). ` +
      `In R: assay(sce, "${assayName}") <- as(assay(sce, "${assayName}"), "dgCMatrix"), then saveRDS(sce, file); ` +
      'or open it with cellucid::cellucid_view(sce).',
      { slot: `${name}@assays`, reason: 'external-matrix' }
    );
  }
  const nFeatures = layers[0]?.nrow ?? features?.length ?? 0;
  const ranges = attribute(node, 'rowRanges');
  const frame = await dataFrameOf(attribute(ranges, 'elementMetadata'), context) ?? await dataFrameOf(attribute(node, 'elementMetadata'), context);
  return {
    features: features ?? Array.from({ length: nFeatures }, (_, i) => String(i + 1)),
    layers: layers.filter(layer => layer.nrow === nFeatures),
    var: frame,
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
  const values = weights === null ? null : await vectorValues(weights, context);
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
 * @param {{space: Object, readRegion: Function}} context
 * @returns {Promise<Object>}
 */
export async function sceModel(root, context) {
  const notes = [];
  const kind = isSingleCellExperiment(root) ? 'SingleCellExperiment' : (classesOf(root)[0] ?? 'SummarizedExperiment');
  if (kind === 'SingleCellExperiment' && attribute(root, 'reducedDims') !== null && attribute(root, 'int_colData') === null) {
    throw new RObjectRefusal(
      'This SingleCellExperiment was saved by a version before 1.8 (2019). In R: sce <- updateObject(sce), then saveRDS(sce, file).',
      { reason: 'old-version' }
    );
  }
  const colData = await dataFrameOf(attribute(root, 'colData'), context);
  const nCells = colData?.rows ?? 0;
  const obsNames = colData?.rowNames ?? Array.from({ length: nCells }, (_, i) => String(i + 1));
  const obsColumns = (colData?.columns ?? []).filter(column => column.name !== '');
  const internal = await dataFrameOf(attribute(root, 'int_colData'), context);
  const internalItem = name => internal?.columns.find(column => column.name === name)?.node ?? null;
  const sizeFactor = internalItem('sizeFactor');
  if (sizeFactor !== null && !obsColumns.some(column => column.name === 'size_factor' || column.name === 'sizeFactor')) {
    obsColumns.push({ name: 'size_factor', node: sizeFactor });
  }

  const main = await experiment('', root, context, notes, nCells);
  if (main.layers.length === 0 && nCells > 0) notes.push('The main experiment has no assay Cellucid reads.');
  const mainName = scalarString(item(attribute(root, 'int_metadata'), 'mainExpName')) ?? 'main';

  const uns = {};
  const cellucid = item(attribute(root, 'metadata'), 'cellucid');
  const record = !isNull(cellucid) && cellucid !== null ? await plainValue(cellucid, context) : null;
  if (record !== null) uns.cellucid = annDataCellucidRecord(record);
  const recorded = recordedReductionKeys(record, 'sce', mainName);

  const obsm = [];
  const reduced = await dataFrameOf(internalItem('reducedDims'), context);
  // Two reducedDims read as one key (scater's `UMAP` beside a `umap`): the
  // first in the object's order is read, as cellucid-r reads it.
  const readAs = new Map();
  for (const { name, node } of reduced?.columns ?? []) {
    const matrix = describeMatrix(node);
    if (matrix.kind !== 'dense' || matrix.nrow !== nCells || matrix.ncol === 0) {
      notes.push(`reducedDims$${name} is not a ${nCells}-row numeric matrix and was not read.`);
      continue;
    }
    const key = reductionKey(name, 'sce', recorded);
    if (readAs.has(key)) {
      notes.push(`reducedDims$${name} is read as obsm['${key}'], as reducedDims$${readAs.get(key)} is, and was not read.`);
      continue;
    }
    readAs.set(key, name);
    const names = positionalColumnNames(matrix.colnames) ? null : matrix.colnames;
    obsm.push({ name: key, rows: nCells, columns: matrix.ncol, node: matrix.values, ...(names === null ? {} : { names }) });
  }

  const obsp = [];
  const pairs = await dataFrameOf(internalItem('colPairs'), context);
  for (const { name, node } of pairs?.columns ?? []) {
    // SingleCellExperiment keeps each pairing as a DualSubset around its SelfHits.
    const hits = hasClass(node, 'DualSubset') ? attribute(node, 'hits') : node;
    if (!hasClass(hits, 'SelfHits')) continue;
    const graph = await selfHitsGraph(hits, nCells, context);
    if (graph !== null) obsp.push({ name, matrix: graph });
  }

  const modalities = [];
  if (main.layers.length > 0) {
    modalities.push({ name: mainName, features: main.features, var: main.var, variable: new Set(), cells: null, layers: main.layers });
  }
  const alternatives = await dataFrameOf(internalItem('altExps'), context);
  for (const { name, node } of alternatives?.columns ?? []) {
    const se = attribute(node, 'se') ?? node;
    if (!isSummarizedExperiment(se)) continue;
    const alternative = await experiment(`altExps$${name}`, se, context, notes, nCells);
    if (alternative.layers.length === 0) continue;
    modalities.push({ name, features: alternative.features, var: alternative.var, variable: new Set(), cells: null, layers: alternative.layers });
  }
  if (modalities.length === 0) throw new RObjectRefusal(`This ${kind} has no assay Cellucid reads in the file.`, { slot: 'assays' });


  return {
    kind,
    version: sceVersion(root),
    obs: { names: obsNames, columns: obsColumns },
    obsm,
    obsp,
    modalities,
    uns,
    notes,
  };
}

/**
 * A parsed Seurat object (SeuratObject 3.0 and later: `Assay`, `Assay5`,
 * `SCTAssay`, Signac's `ChromatinAssay`) as an AnnData model
 * (`anndata-model.js`). Every slot read is listed here; a slot is matched by
 * its name and an object by its class name, never by position or package
 * (Seurat 3 files say `Seurat`, later ones `SeuratObject`).
 *
 * | Seurat | AnnData |
 * | --- | --- |
 * | cells (the default assay's) | `obs` index |
 * | `meta.data` | `obs` columns |
 * | `active.ident` | `obs['active_ident']`, when not a column already |
 * | `meta.data` column `<key>_<assay>`, several assays | the assay's modality `obs['<key>']` (`r-homes.js` `modalityColumns`), but Seurat's own `nCount_<assay>`, `nFeature_<assay>` |
 * | `reductions$<r>@cell.embeddings` | `obsm['X_<r>']` (column-major, read in place); scater's names (`UMAP`, which `as.Seurat()` keeps) as scanpy's keys, as a reducedDim's; one already named `X_<r>` as itself; one an apply wrote under its key (`sce.js` `reductionKey`, `recordedReductionKeys`), a modality's in that modality's `obsm`; a frame of the names in its `misc$columns`; two read as one key, the first |
 * | `reductions$<r>@feature.loadings` | `varm['<key>']` the object's record lists with the reduction (`varm/PCs` with `obsm/X_pca`), every gene a row (`r-homes.js`) |
 * | `graphs$<g>` | `obsp['<g>']` (`csc_matrix`, exact) |
 * | `images` (Visium, FOV) | `obsm['spatial']` (pixel coordinates; `placeTissue`), and a picture's `uns['spatial']` (`r-tissue.js`) |
 * | each assay | a modality, `active.assay` first (several assays: MuData layout) |
 * | assay `data` (else `counts`) | `X`; the other of the two is a layer |
 * | `meta.features` / `Assay5@meta.data` | `var`; `var.features` → `var['highly_variable']` |
 * | `misc$cellucid` | `uns['cellucid']` (cellucid-r's records as JSON text, `sce.js` `annDataCellucidRecord`; the columns it names as shown, `r-homes.js` `recordAsShown`) |
 * | `misc$<key>` | `uns['<key>']` (`r-uns.js`); a modality's (`<modality>:uns/<key>` in the record) in its `uns`; a gene table the record lists as `varm['<key>']` in `varm` (`r-homes.js`) |
 * | `project.name` | `uns['title']`, unless the default `SeuratProject` |
 * | `scale.data`, `commands`, `tools`, `neighbors`, projected loadings, models | not read |
 *
 * Seurat v5 `Assay5` layers: `layers` (named list), `cells`/`features`
 * (`LogMap`s: which cells and features each layer holds); split layers
 * (`counts.1`, `data.ctrl`, made by `split()` and `merge()`) are joined.
 * `scale.data` layers are given back while the file streams
 * (`isDroppedSeuratLayer`, the pass's `dropByName`). An active assay whose layers are all kept outside the file
 * (BPCells, `SaveSeuratRds(move = TRUE)`) is refused with the R line that brings them in; another one is left out, and
 * the opening's notes say so.
 *
 * @module data/anndata/transcode/seurat
 */

import {
  attribute,
  dataFrameOf,
  dimOf,
  dimnamesOf,
  hasClass,
  item,
  namedItems,
  plainValue,
  scalarString,
  strings,
  vectorNumbers,
  vectorValues,
} from './r-values.js';
import { assembleColumns, cellsByFeatures, describeMatrix, storedEntries } from './r-matrices.js';
import { modalityColumns, modalityReductions, recordAsShown, recordHomes, recordedElements } from './r-homes.js';
import { placeTissue, seuratPositions, seuratSections } from './r-tissue.js';
import { RObjectRefusal, orLeftOut } from './refusals.js';
import { annDataCellucidRecord, recordedReductionKeys, reductionKey } from './sce.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { StringIndex } from '../../../utils/string-index.js';

/** Slots passed over while the file streams: never read, never kept. */
export const SEURAT_DROPPED_SLOTS = Object.freeze([
  '@commands', '@neighbors', '@feature.loadings.projected', '@jackstraw',
  '@scale.data', '@SCTModel.list', '@fragments', '@motifs', '@positionEnrichment', '@links',
]);

/** Seurat's own counts of an assay's molecules and features in each cell (`nCount_RNA`, `nFeature_ADT`): the object's columns. */
function isAssayCount(name) {
  return /^n(Count|Feature)_./.test(name);
}

/** Seurat v5 layers passed over by name (`scale.data`, and its split pieces `scale.data.<group>`). */
export function isDroppedSeuratLayer(name) {
  return name === 'scale.data' || name.startsWith('scale.data.');
}

/** Whether a parsed object is a Seurat object of a version Cellucid reads. */
export function isSeurat(node) {
  return node?.kind === 'S4' && hasClass(node, 'Seurat');
}

/** Whether a parsed object is a Seurat v2 object (`seurat`, lower case). */
export function isSeuratV2(node) {
  return node?.kind === 'S4' && hasClass(node, 'seurat');
}

/** The SeuratObject version that wrote an object (`@version`), or null. */
function seuratVersion(node) {
  const version = attribute(node, 'version');
  const numbers = version?.kind === 'list' ? version.items?.[0]?.values : version?.values;
  return numbers ? Array.from(numbers).join('.') : null;
}

/** Cells and features of one assay, and its matrices, by layer name. */
async function readAssay(name, assay, context, notes) {
  const where = `assays$${name}`;
  if (hasClass(assay, 'Assay5') || attribute(assay, 'layers') !== null) {
    return readAssay5(name, assay, context, notes);
  }
  const counts = describeMatrix(attribute(assay, 'counts'));
  const data = describeMatrix(attribute(assay, 'data'));
  const present = matrix => matrix.kind !== 'unknown' && matrix.nrow > 0 && matrix.ncol > 0;
  const primary = present(data) ? data : counts;
  if (!present(primary)) return null;
  const features = primary.rownames ?? strings(item(attribute(assay, 'meta.features'), 'names'));
  const cells = primary.colnames;
  if (features === null || cells === null) {
    notes.push(`${where} has no feature or cell names and was not read.`);
    throw new RObjectRefusal(`The assay ${name} has no feature or cell names. In R: make it again from a matrix with row and column names (SeuratObject::CreateAssay5Object(counts)), then saveRDS(seu, file).`, { slot: where, reason: 'no-names' });
  }
  const layers = [];
  for (const [layer, matrix] of [['data', data], ['counts', counts]]) {
    if (!present(matrix)) continue;
    if (matrix.kind === 'external') {
      notes.push(`${where}@${layer} is kept outside the file (${matrix.where}) and was not read.`);
      continue;
    }
    if (matrix.nrow !== features.length || matrix.ncol !== cells.length) {
      notes.push(`${where}@${layer} is ${matrix.nrow} × ${matrix.ncol}, not the assay's ${features.length} × ${cells.length}, and was not read.`);
      continue;
    }
    layers.push({ name: layer, entries: storedEntries(matrix), build: () => cellsByFeatures(matrix, context) });
  }
  if (layers.length === 0) {
    refuseExternal(name, [data, counts]);
  }
  const frame = await dataFrameOf(attribute(assay, 'meta.features'), context);
  const variable = new Set(strings(attribute(assay, 'var.features')) ?? []);
  return { name, cells, features, layers, var: frame, variable };
}

/** The names of a LogMap's rows, and which rows each of its columns holds. */
async function logMap(node, context) {
  if (node === null) return null;
  const [rows, columns] = dimnamesOf(node);
  const dim = dimOf(node);
  const values = await vectorValues(node, context);
  if (rows === null || dim === null || values === null) return null;
  const byColumn = new Map();
  (columns ?? []).forEach((column, index) => {
    const held = [];
    for (let r = 0; r < dim[0]; r++) if (values[index * dim[0] + r] === 1) held.push(r);
    byColumn.set(column, Int32Array.from(held));
  });
  return { rows, byColumn };
}

async function readAssay5(name, assay, context, notes) {
  const where = `assays$${name}`;
  const cells = await logMap(attribute(assay, 'cells'), context);
  const features = await logMap(attribute(assay, 'features'), context);
  if (cells === null || features === null) {
    notes.push(`${where} has no cell or feature map and was not read.`);
    throw new RObjectRefusal(`The Seurat v5 assay ${name} has no cell or feature map. In R: make it again from a matrix with row and column names (SeuratObject::CreateAssay5Object(counts)), then saveRDS(seu, file).`, { slot: where, reason: 'no-names' });
  }
  const layers = namedItems(attribute(assay, 'layers'));
  if (layers.length === 0) refuseMoved(name, context.root, notes);
  // Layers by kind: `counts`, `data`, and their split pieces `counts.<group>`.
  const groups = new Map();
  for (const { name: layer, value } of layers) {
    // A layer the pass dropped (`scale.data`) is named by `passedOverNotes`.
    if (layer === null || value?.kind === 'skipped') continue;
    const dot = layer.indexOf('.');
    const kind = dot < 0 ? layer : layer.slice(0, dot);
    if (!groups.has(kind)) groups.set(kind, []);
    groups.get(kind).push({ layer, value });
  }
  const built = [];
  const external = [];
  for (const [kind, pieces] of groups) {
    const matrices = pieces.map(({ layer, value }) => ({ layer, matrix: describeMatrix(value) }));
    const outside = matrices.find(({ matrix }) => matrix.kind === 'external');
    if (outside !== undefined) {
      external.push(outside);
      notes.push(`${where} layer ${outside.layer} is kept outside the file (${outside.matrix.where}) and was not read.`);
      continue;
    }
    if (matrices.some(({ matrix }) => matrix.kind === 'unknown')) {
      notes.push(`${where} layer ${kind} is a ${matrices.find(({ matrix }) => matrix.kind === 'unknown').matrix.className}, which Cellucid does not read.`);
      continue;
    }
    built.push({ kind, matrices });
  }
  if (built.length === 0) {
    if (external.length > 0) refuseExternal(name, external.map(({ matrix }) => matrix));
    refuseMoved(name, context.root, notes);
  }
  const allCells = cells.rows;
  const allFeatures = features.rows;
  const layersOut = [];
  for (const { kind, matrices } of built) {
    const whole = matrices.length === 1 &&
      (cells.byColumn.get(matrices[0].layer)?.length ?? -1) === allCells.length &&
      (features.byColumn.get(matrices[0].layer)?.length ?? -1) === allFeatures.length;
    if (whole && (matrices[0].matrix.kind !== 'csc' || matrices[0].matrix.nrow === allFeatures.length)) {
      const { matrix } = matrices[0];
      layersOut.push({ name: kind, entries: storedEntries(matrix), build: () => cellsByFeatures(matrix, context) });
      continue;
    }
    if (matrices.some(({ matrix }) => matrix.kind !== 'csc')) {
      notes.push(`${where} layer ${kind} is split into dense pieces, which Cellucid does not join; it was not read.`);
      continue;
    }
    layersOut.push({
      name: kind,
      entries: matrices.reduce((sum, { matrix }) => sum + storedEntries(matrix), 0),
      build: () => assembleColumns(matrices.map(({ layer, matrix }) => ({
        matrix,
        cells: cells.byColumn.get(layer) ?? new Int32Array(0),
        features: (features.byColumn.get(layer)?.length ?? -1) === allFeatures.length ? null : features.byColumn.get(layer),
      })), allCells.length, allFeatures.length, context),
    });
  }
  // X: the log-normalized data, else counts; then the rest.
  layersOut.sort((a, b) => rank(a.name) - rank(b.name));
  const frame = await dataFrameOf(attribute(assay, 'meta.data'), context);
  const variable = new Set();
  const flag = frame?.columns.find(column => column.name === 'var.features')?.node;
  if (flag?.kind === 'string') flag.values.forEach((value, index) => value !== null && variable.add(allFeatures[index]));
  return { name, cells: allCells, features: allFeatures, layers: layersOut, var: frame, variable };
}

function rank(layer) {
  return layer === 'data' ? 0 : layer === 'counts' ? 1 : 2;
}

/** Refuse an assay none of whose matrices are in the file. */
function refuseExternal(name, matrices) {
  const outside = matrices.find(matrix => matrix.kind === 'external');
  if (outside === undefined) return;
  throw new RObjectRefusal(
    `This Seurat object keeps the ${name} assay's counts outside the file (${outside.where}). ` +
    `In R: seu[["${name}"]]$counts <- as(seu[["${name}"]]$counts, "dgCMatrix") (and the same for data), then save it again with saveRDS(); ` +
    'or open it with cellucid::cellucid_view(seu).',
    { slot: `assays$${name}`, reason: 'external-matrix' }
  );
}

/** Refuse an assay whose layers `SaveSeuratRds(move = TRUE)` moved out. */
function refuseMoved(name, root, notes) {
  const saved = item(attribute(root, 'tools'), 'SaveSeuratRds');
  const paths = saved === null ? [] : (strings(item(saved, 'path')) ?? []);
  const moved = paths.length > 0 ? ` (SaveSeuratRds() moved them to ${paths.join(', ')})` : '';
  notes.push(`assays$${name} has no layers in the file${moved} and was not read.`);
  throw new RObjectRefusal(
    `This Seurat object's ${name} assay has no layers in the file${moved}` +
    '. In R: seu <- LoadSeuratRds(file) (or readRDS), then ' +
    `seu[["${name}"]] <- as(seu[["${name}"]], "Assay5") with its layers ` +
    'as dgCMatrix, and saveRDS(seu, file); or open it with cellucid::cellucid_view(seu).',
    { slot: `assays$${name}`, reason: 'external-matrix' }
  );
}

/** Embedding rows placed in the obs order (by cell name), NaN where absent. */
async function placedRows(matrix, cellIndex, nObs, context) {
  const values = await vectorNumbers(matrix.values, context);
  const [rows, columns] = [matrix.nrow, matrix.ncol];
  const out = allocateTypedArray(Float64Array, nObs * columns, 'A reduction placed by cell name').fill(NaN);
  const names = matrix.rownames;
  for (let r = 0; r < rows; r++) {
    const at = cellIndex.get(names[r]);
    if (at === undefined) continue;
    for (let c = 0; c < columns; c++) out[c * nObs + at] = values[c * rows + r];
  }
  return out;
}

function sameNames(a, b) {
  if (a === null || b === null || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * The names of a Seurat object's cells: its cell table's row names, which
 * hold every cell where an assay holds a part of them (a sketch), when they
 * name a cell of an assay. A table written over with other row names (`1`,
 * `2`, or a sample's own) keeps the cells' order and not their names: those
 * are the first assay's that has as many cells. An assay's own cells where
 * neither says. cellucid-r reads an object by the same rule
 * (`.seurat_cells`).
 *
 * @param {string[]|null} rowNames - Of `meta.data`
 * @param {number} rows - Of `meta.data`, 0 without it
 * @param {ReadonlyArray<{cells: string[]}>} assays - The active one first
 * @returns {string[]}
 */
function seuratCells(rowNames, rows, assays) {
  if (rowNames !== null && rows > 0) {
    if (assays.some(({ cells }) => sameNames(cells, rowNames))) return rowNames;
    const named = StringIndex.of(rowNames);
    if (assays.some(({ cells }) => cells.some(cell => named.get(cell) !== undefined))) return rowNames;
  }
  return (assays.find(({ cells }) => cells.length === rows) ?? assays[0]).cells;
}

/**
 * The AnnData model of one parsed Seurat object.
 *
 * @param {Object} root
 * @param {{space: Object, readRegion: import('./space.js').RegionReader}} context
 * @returns {Promise<Object>} The model (`anndata-model.js`)
 */
export async function seuratModel(root, context) {
  const notes = [];
  const scoped = { ...context, root };
  const activeAssay = scalarString(attribute(root, 'active.assay'));
  const assayEntries = namedItems(attribute(root, 'assays')).filter(entry => entry.name !== null);
  if (assayEntries.length === 0) throw new RObjectRefusal('This Seurat object has no assays, so no matrix to show. In R: seu <- Seurat::CreateSeuratObject(counts), then saveRDS(seu, file).', { slot: 'assays', reason: 'no-assay' });
  assayEntries.sort((a, b) => (a.name === activeAssay ? -1 : b.name === activeAssay ? 1 : 0));
  const assays = [];
  for (const { name, value } of assayEntries) {
    if (value?.kind !== 'S4') continue;
    const read = () => readAssay(name, value, scoped, notes);
    // The active assay comes first. Without one read, the refusal says how to bring its counts in.
    const assay = assays.length === 0 ? await read() : await orLeftOut(read);
    if (assay !== null) assays.push(assay);
  }
  if (assays.length === 0) throw new RObjectRefusal('This Seurat object has no assay with counts or data in the file. In R: seu <- Seurat::CreateSeuratObject(counts), then saveRDS(seu, file).', { slot: 'assays', reason: 'no-assay' });

  const meta = await dataFrameOf(attribute(root, 'meta.data'), scoped);
  const obsNames = seuratCells(meta?.rowNames ?? null, meta?.rows ?? 0, assays);
  const nObs = obsNames.length;
  // Names to cells without a Map (refused past 2^24 entries): a Seurat
  // object of tens of millions of cells places its rows by name too.
  const cellIndex = StringIndex.of(obsNames);

  const obsColumns = (meta?.columns ?? []).filter(column => column.name !== '');
  const ident = attribute(root, 'active.ident');
  if (ident !== null && ident.length === nObs && !obsColumns.some(column => column.name === 'active_ident')) {
    obsColumns.push({ name: 'active_ident', node: ident });
  }

  const misc = attribute(root, 'misc');
  const cellucid = item(misc, 'cellucid');
  const record = cellucid !== null ? await plainValue(cellucid, scoped) : null;
  const recorded = recordedReductionKeys(record, 'seurat', activeAssay);
  // Several assays, or one of part of the cells: a modality's own elements go to it when each of its cells is a cell of obs.
  const placeable = assays.length < 2 && sameNames(assays[0].cells, obsNames) ? []
    : assays.filter(assay => assay.cells.every(cell => cellIndex.get(cell) !== undefined)).map(assay => assay.name);
  // What was computed on an assay of part of the cells is that modality's: SketchData() keeps the reductions and the
  // graphs of its sketch beside those of every cell, each naming its assay.
  const ofPart = (node, cells) => {
    const assay = assays.find(({ name }) => name === scalarString(attribute(node, 'assay.used')));
    return assay !== undefined && assay.cells.length < nObs && placeable.includes(assay.name) && sameNames(cells, assay.cells) ? assay.name : null;
  };
  const placed = placeable.length > 0 ? modalityReductions(recordedElements(record), 'seurat', activeAssay) : new Map();

  const obsm = [];
  const modalityObsm = new Map();
  const reductionByName = new Map();
  // Two reductions read as one key (an `umap` beside an `X_umap`): the first in the object's order is read, as
  // cellucid-r reads it.
  const readAs = new Map();
  for (const { name, value } of namedItems(attribute(root, 'reductions'))) {
    if (name === null || value?.kind !== 'S4') continue;
    reductionByName.set(name, value);
    const embedding = describeMatrix(attribute(value, 'cell.embeddings'));
    if (embedding.kind !== 'dense' || embedding.ncol === 0) {
      notes.push(`reductions$${name} has no cell embeddings in the file.`);
      continue;
    }
    const own = placed.get(name);
    const key = own !== undefined && placeable.includes(own.modality) ? own.key : reductionKey(name, recorded);
    const into = own !== undefined && placeable.includes(own.modality) ? own.modality : ofPart(value, embedding.rownames);
    if (into === null && readAs.has(key)) {
      notes.push(`reductions$${name} is read as obsm['${key}'], as reductions$${readAs.get(key)} is, and was not read.`);
      continue;
    }
    // Seurat names an embedding's columns by its key: a table's own names, and only a table's, are in the reduction's misc.
    const columns = strings(item(attribute(value, 'misc'), 'columns'));
    const names = columns !== null && columns.length === embedding.ncol ? { names: columns } : {};
    let entry;
    if (embedding.nrow === nObs && (embedding.rownames === null || sameNames(embedding.rownames, obsNames))) {
      entry = { name: key, rows: nObs, columns: embedding.ncol, node: embedding.values, ...names };
    } else if (embedding.rownames !== null) {
      entry = { name: key, rows: nObs, columns: embedding.ncol, values: await placedRows(embedding, cellIndex, nObs, scoped), ...names };
    } else {
      continue;
    }
    if (into === null) {
      readAs.set(key, name);
      obsm.push(entry);
    } else {
      if (!modalityObsm.has(into)) modalityObsm.set(into, []);
      modalityObsm.get(into).push(entry);
    }
  }
  placeTissue(obsm, await seuratPositions(root, cellIndex, nObs, scoped, notes), assays.map(({ name }) => name));

  const obsp = [];
  const modalityObsp = new Map();
  for (const { name, value } of namedItems(attribute(root, 'graphs'))) {
    if (name === null) continue;
    const graph = describeMatrix(value);
    const part = graph.kind === 'csc' && graph.nrow === graph.ncol ? ofPart(value, graph.colnames) : null;
    if (part !== null) {
      if (!modalityObsp.has(part)) modalityObsp.set(part, []);
      modalityObsp.get(part).push({ name, matrix: { ...await cellsByFeatures(graph, scoped), format: 'csc', shape: [graph.nrow, graph.nrow] } });
      continue;
    }
    if (graph.kind !== 'csc' || graph.nrow !== nObs || graph.ncol !== nObs) {
      notes.push(`graphs$${name} is not a ${nObs} × ${nObs} sparse matrix and was not read.`);
      continue;
    }
    if (graph.colnames !== null && !sameNames(graph.colnames, obsNames)) {
      notes.push(`graphs$${name} lists the cells in another order and was not read.`);
      continue;
    }
    const matrix = await cellsByFeatures(graph, scoped);
    // A dgCMatrix is column-compressed: over cells × cells it is `csc_matrix`.
    obsp.push({ name, matrix: { ...matrix, format: 'csc', shape: [nObs, nObs] } });
  }

  const shownLoadings = new Set();
  const { own, byModality } = modalityColumns(obsColumns, placeable, isAssayCount);
  const homes = await recordHomes({
    kind: 'seurat',
    record,
    entries: namedItems(misc),
    defaultModality: activeAssay ?? assays[0].name,
    features: new Map(assays.map(assay => [assay.name, assay.features])),
    loadingsOf: name => {
      // The reduction read as the key's (one named `X_pca`, as anndataR names it, as well as Seurat's `pca`).
      const held = readAs.get(reductionKey(name, recorded)) ?? name;
      const loadings = attribute(reductionByName.get(held) ?? null, 'feature.loadings');
      if (loadings !== null) shownLoadings.add(held);
      return loadings;
    },
    tables: new Map(),
    columns: byModality,
  }, scoped, notes);
  // Loadings no record names as a gene table are read and not shown: listed with the parts passed over.
  const unread = new Set([...reductionByName].filter(([name]) => !shownLoadings.has(name))
    .map(([, reduction]) => attribute(reduction, 'feature.loadings')).filter(loadings => loadings !== null));
  const uns = {};
  const project = scalarString(attribute(root, 'project.name'));
  if (project !== null && project !== 'SeuratProject') uns.title = project;
  Object.assign(uns, homes.uns.get(null));
  const sections = await seuratSections(root, scoped);
  if (Object.keys(sections).length > 0) uns.spatial = sections;
  if (record !== null) uns.cellucid = recordAsShown(annDataCellucidRecord(record), byModality);

  const modalities = assays.map(assay => ({
    name: assay.name,
    features: assay.features,
    var: assay.var,
    variable: assay.variable,
    cells: sameNames(assay.cells, obsNames) ? null : assay.cells,
    layers: assay.layers,
    obs: byModality.get(assay.name) ?? [],
    obsm: modalityObsm.get(assay.name) ?? [],
    obsp: modalityObsp.get(assay.name) ?? [],
    uns: homes.uns.get(assay.name) ?? {},
    varm: homes.varm.get(assay.name) ?? [],
    cellRows: homes.cellRows.get(assay.name) ?? new Set(),
  }));

  return {
    kind: 'Seurat',
    version: seuratVersion(root),
    obs: { names: obsNames, columns: own },
    obsm,
    obsp,
    modalities,
    uns,
    cellRows: homes.cellRows.get(null),
    notes,
    unread,
  };
}

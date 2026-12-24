/**
 * A copy of an open dataset as a Cellucid-ready AnnData `.zarr.zip`, with
 * changes: what "Save AnnData with this state…" writes (the apply plan's
 * executor, `app/history/exports/anndata-copy.js`, hands it the columns and
 * records it writes).
 *
 * The source is the store root the reader presents (`AnnDataReader.storedRoot`):
 * every format the app reads is presented as AnnData there (`views/`,
 * `transcode/`, `older-layouts.js`), so one copy serves `.h5ad`, AnnData
 * Zarr (v2, v3, folder, `.zarr.zip`), Loom, 10x, MuData, R objects and
 * MatrixMarket folders alike. Every cell is copied, whichever cells are
 * open, in the order the file stores them.
 *
 * **What is copied, and how.** Every element of the source, its attributes
 * and its values as stored: numbers keep their dtype and every bit, in
 * little-endian order as anndata writes them (a
 * float16 array, which the store reads as float32, is written `<f2` again,
 * bit for bit); text is written `vlen-utf8`. Each array is chunked and compressed by its role
 * (`layout.js`), read from the source a slab at a time (`SLAB_BYTES` of
 * values, rounded to whole chunks). Every expression matrix (`X`, each of
 * `layers`, `raw/X`) is written gene-major: a `csc_matrix` copied array by
 * array, a `csr_matrix` transposed in passes within the budget
 * (`gene-major.js`), a dense matrix in strips a band of rows and a group of
 * genes at a time. A source the app reads in a layout of its own (a Loom
 * file's matrix, a 10x file's features) is written in the layout presented,
 * as anndata would write the same AnnData. An element of a type no AnnData
 * Zarr holds (a compound or opaque array) is left out, with a note.
 *
 * **The cells' order.** Rows stay in the order stored, so a priority-ordered
 * file (`priority-layout.js`) stays one: its record, its position column and
 * its prefix counts are copied, and a cell-major `X` transposed here gets its
 * prefix counts from its rows. Columns the changes add are given by original
 * position (what every boundary of the app names a cell by) and placed at
 * each cell's file row.
 *
 * **MuData.** A dataset of several modalities (a root that carries
 * `modalities`: MuData, a multi-assay R object) is written as a
 * Cellucid-ready MuData (specification §5): the global `obs`, `obsm`, `obsp`
 * and `uns` without the columns and arrays the view placed from the
 * modalities (`<modality>:<key>`); each modality's mask (`obsm/<name>`) and
 * cell map (`obsmap/<name>`), its features' map (`varmap/<name>`), the
 * global `var` (every modality's features in `mod-order`), and each
 * modality's AnnData under `mod/<name>`.
 *
 * **Memory.** Two slabs of the array being copied (`SLAB_BYTES` each: the
 * one being written and the next one's read), the chunk being filled for
 * each array being written, the chunks being encoded (`inFlight`), the
 * budget (a transposition's block of genes, or a dense matrix's band of
 * every gene), and the archive's central directory (about 70 bytes an
 * entry). The archive goes to `sink` as it is written: a file on disk (the
 * File System Access API) or a spool, never memory the size of the copy.
 * The reader worker counts all of it in the working set while it runs.
 *
 * @module data/anndata/write/copy
 */

import { isArrayNode, isGroup } from '../../../formats/store.js';
import { attributeValue, encodingType, frameRows, textArrayOf, valueKind } from '../elements.js';
import { currentLayoutView, isOlderAnnDataLayout } from '../older-layouts.js';
import { cellMapOf } from '../views/modalities.js';
import { frameIndex } from '../views/view-nodes.js';
import { readPriorityLayout } from '../priority-layout.js';
import { TOTALED_CELLS, cellTotalsAttribute, recordedCellTotals } from '../cell-totals.js';
import { FIRST_VALUES_ATTRIBUTE, PREFIX_COUNTS_KEY } from '../reserved-names.js';
import { SLAB_BYTES } from '../values.js';
import { CellucidReadyWriter } from './ready-writer.js';
import { encodingAttributes as encoding } from './element-writer.js';
import { roleOf, chunkShapeOf } from './layout.js';
import { valueArrayOf, writeGeneMajorFromRows } from './gene-major.js';
import { float16Bits } from '../../../formats/zarr/writer.js';
import { itemSizeOf, recordDtype, zarrV2Dtype } from '../../../formats/zarr/format-v2.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { throwIfAborted } from '../../../utils/abort.js';
import { readUnsCellucid } from '../uns.js';
import { elementOfKey } from '../cellucid-records.js';
import { ELEMENT_SLOTS, elementPath, presentedRef, slotOnGeneAxis } from '../element-slots.js';
import { requireCopyChanges, requireNormalisedDistinct } from './changes.js';
import { folderKey, portableElementName } from './names.js';
import { codePoints, packRecords } from './records.js';
import { byColumnWithin, columnNamesWithin, groupingRenames } from '../grouping-names.js';
import { groupingOf, movedGroupingKey } from '../structure-homes.js';
import { elementInMemory, namedColumns, renamedTable } from './table-names.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { ContractError } from '../../../utils/errors.js';

/** Elements of an AnnData group in the order they are written; any other follows, by name. */
const ELEMENT_ORDER = ['uns', 'var', 'obs', 'obsm', 'obsp', 'X', 'layers', 'raw', 'varm', 'varp'];
/**
 * The data frames of an AnnData group, by their path below it (`obs`, `var`,
 * `raw/var`: the column slots of `ELEMENT_SLOTS`): each is copied by
 * `copyFrame`, its changes written in it, a cell frame's columns one value
 * a cell and a gene frame's whole.
 */
const FRAMES = new Map(Object.values(ELEMENT_SLOTS).filter(slot => slot.form === 'column')
  .map(slot => [slot.path, slot.axis === 'cells' ? 'cell' : 'whole']));
/** Bytes a string is taken to hold when the first slab of text is sized (`textBytesOf` measures the rest). */
const STRING_BYTES = 32;
/**
 * The attribute a save into a Zarr folder marks each element it wrote with
 * (`in-place.js`): it names that folder's element, so a copy, which writes
 * another file, never carries it.
 */
export const IN_PLACE_ATTRIBUTE = 'cellucid-in-place';

/** The mean bytes of `values` as stored (UTF-8 and the 4-byte length of each), at least 1. */
function textBytesOf(values) {
  if (values.length === 0) return STRING_BYTES;
  let bytes = 0;
  for (const value of values) {
    const text = value ?? '';
    bytes += 4;
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code < 0x80) bytes += 1;
      else if (code < 0x800) bytes += 2;
      else if (code >= 0xd800 && code < 0xdc00) {
        bytes += 4;
        i++;
      } else bytes += 3;
    }
  }
  return Math.max(1, bytes / values.length);
}

/**
 * @typedef {Object} ColumnChange
 * @property {string} name - The column's name: an existing column of that name is replaced
 * @property {Object|null} column - A column of a kind `element-writer.js` `column()` writes,
 *   one value per cell (obs: by original position; var: by var row); null with `from`:
 *   the renamed column's values as stored
 * @property {string} [from] - obs only: the column it renames, written under `name` in that
 *   column's place (a renamed column frees its name for a new one)
 * @property {string} [modality] - obs only: the modality of a MuData whose own column it is, `name` and `from` its
 *   keys there (absent: the dataset's own)
 */

/**
 * @typedef {Object} CopyChanges
 * @property {ColumnChange[]} [obs] - obs columns to write (of a MuData, the global obs' and its modalities')
 * @property {ColumnChange[]} [var] - Columns of the frame of the gene axis `varAxis` names to write (of
 *   `varModality` in a MuData), one value a row of that frame
 * @property {'var'|'raw'} [varAxis] - The gene axis `var` changes: `var` (X and the layers; the default) or
 *   `raw` (`raw.X`, whose genes are `raw/var`), where a gene-axis output of that matrix goes
 * @property {string|null} [varModality] - The modality whose frame `var` changes (default: the default modality)
 * @property {Record<string, unknown>} [uns] - Root `uns` keys to write (`unsValue`); null removes one
 * @property {Record<string, Record<string, unknown>>} [modalityUns] - By modality of a MuData, the keys of its `uns` to
 *   write or, null, to remove
 * @property {Record<string, unknown>} [cellucid] - `uns['cellucid']` keys to write; null removes one
 * @property {Record<string, string>} [groupingNames] - Each name a record may give an obs column by
 *   that names another column in the copy, to that name (`anndata-copy.js` `columnNamesAfter`), as the cells present
 *   them (a modality's column `<modality>:<key>`, which the modality's own records name by its key): every `uns`
 *   record of a kind of `structure-homes.js` `GROUPINGS` the copy writes from the source names its column so, and
 *   one scanpy keys by its column moves to the key of the new name (`copyUns`); `uns` values given are written as
 *   given
 * @property {Record<string, {columns: string[], names: Record<string, string>}>} [tableNames] - By its element's name
 *   (`uns/<key>`, a modality's `<modality>:uns/<key>`), a table whose `columns` name categories of an obs column under
 *   other names than the copy gives them, each such name to the copy's (`table-names.js`)
 * @property {Record<string, string[]>} [tableColumns] - By its element's name (`obsm/<key>`, `varm/<key>`, a modality's
 *   `<modality>:obsm/<key>`), what the copy calls the columns of a table of the cells or of the genes, in their order
 * @property {{held?: Record<string, import('../grouping-names.js').CategoryNames>,
 *   written?: Record<string, Record<string, import('../grouping-names.js').CategoryNames>>}} [groupingCategories] - What
 *   the categories those records name are called in the copy, by the column a record names (as `groupingNames` names
 *   it): `held`, for a record of the source's; `written`, by its element's name, for one a computed result brings
 */

/**
 * @typedef {Object} CopyResult
 * @property {number} bytes - Bytes of the archive
 * @property {number} entries - Its entries
 * @property {boolean} zip64 - Whether it needed ZIP64 records
 * @property {number} chunks - Chunks written
 * @property {'anndata'|'mudata'} layout
 * @property {number} nObs
 * @property {boolean} priorityOrder - Whether the copy keeps a verified priority order
 * @property {string[]} notes - What was not copied as it was, and why
 */

/**
 * Write a copy of the AnnData presented at `root` to `sink`.
 *
 * @param {Object} source - The source's store root, as the reader presents it (a
 *   file of an earlier anndata is presented in the current layout here too)
 * @param {import('../../../formats/zip/writer.js').ZipSink} sink
 * @param {{changes?: CopyChanges, dataset?: {id?: string|null, name?: string|null}|null,
 *   readOptions?: Object, budgetBytes?: number, slabBytes?: number,
 *   encode?: Function, inFlight?: number, onProgress?: ((progress: {done: number, total: number}) => void)|null}} [options]
 *   `changes` are checked whole first (`changes.js`: refused with one
 *   sentence, before a byte is written); `dataset`: the open dataset's id
 *   and name, written into `uns['cellucid']` where the source names none, so
 *   a copy opened again is the same dataset. `budgetBytes`: what a transposition's block, or one band of rows of a dense
 *   matrix across all its genes, may hold (`gene-major.js`, `layout.js`); `slabBytes`: the values one
 *   read of the source takes (`SLAB_BYTES`); `encode` and `inFlight`: how
 *   chunks are encoded and how many at once (`pool-encoder.js`; the bytes
 *   are the same either way); `readOptions`: `{signal, activity}` of every
 *   source read, the activity told the copy's progress (values copied of
 *   all), as `onProgress` is.
 * @returns {Promise<CopyResult>}
 */
export async function writeAnnDataCopy(source, sink, { changes = {}, dataset = null, readOptions = {}, budgetBytes = SLAB_BYTES, slabBytes = SLAB_BYTES, encode = undefined, inFlight = 1, onProgress = null } = {}) {
  if (!isGroup(source)) throw new TypeError('A copy is written from a store root group.');
  const signal = readOptions.signal ?? null;
  throwIfAborted(signal);
  // A file written before anndata 0.8 is copied in the current layout, as the reader presents it.
  const root = await currentLayoutView(source, readOptions);
  await root.load(undefined, readOptions);
  const nObs = frameRows(root.get('obs'));
  if (nObs === null) throw new Error('The dataset has no obs to copy.');
  const modalities = Array.isArray(root.modalities) && isGroup(root.get('mod')) ? root.modalities : null;
  // One pass over everything the copy is asked to write, before a byte of it is written.
  requireNormalisedDistinct(root);
  const unsCellucid = isGroup(root.get('uns')) ? root.get('uns').get('cellucid') : null;
  const sourceCellucid = isGroup(unsCellucid) ? await readUnsCellucid(unsCellucid, readOptions) : null;
  const checked = requireCopyChanges(changes, { root, nObs, modalities, sourceCellucid, dataset });

  const { layout } = await readPriorityLayout(root, nObs, readOptions);
  const order = layout === null || (changes?.obs ?? []).length === 0 ? null : await layout.order();
  const writer = new CellucidReadyWriter(sink, { encode, inFlight });
  const context = {
    writer,
    readOptions,
    signal,
    budgetBytes,
    slabBytes,
    notes: [...checked.notes],
    done: 0,
    total: 0,
    onProgress,
    levels: layout?.levels ?? null,
    tableColumns: checked.tableColumns,
  };
  context.total = valuesBelow(root, modalities === null ? null : root);
  // Progress goes to the read activity (the one channel the page shows reads by) and to `onProgress`.
  const activity = readOptions.activity ?? null;
  const progress = count => {
    context.done = Math.min(context.total, context.done + count);
    activity?.progress(context.done, context.total);
    onProgress?.({ done: context.done, total: context.total });
  };
  context.progress = progress;

  const obsChanges = placedColumns(checked.obs, order, nObs);
  if (modalities === null) {
    await copyAnnData(root, '', context, {
      nRows: nObs,
      obsChanges,
      varChanges: checked.var,
      varAxis: checked.varAxis,
      uns: { values: checked.uns, cellucid: checked.cellucid, renamed: renamesOf(checked.obs), record: sourceCellucid, ...recordNamesWithin(checked, null) },
      prefixCounts: context.levels,
    });
  } else {
    await copyMuData(root, modalities, nObs, context, { obsChanges, changes: checked, record: sourceCellucid });
  }
  const archive = await writer.finish();
  context.done = context.total;
  activity?.progress(context.total, context.total);
  onProgress?.({ done: context.total, total: context.total });
  return {
    ...archive,
    layout: modalities === null ? 'anndata' : 'mudata',
    nObs,
    priorityOrder: layout !== null,
    notes: context.notes,
  };
}

/**
 * @typedef {Object} PreparedElements - What `prepareAnnDataElements` read and checked, for `writeAnnDataElements`
 * @property {Object} root
 * @property {Array<{slot: string, key: string, modality: string|null}>} elements
 * @property {string[]} paths - Each element's path, in order
 * @property {Map<string, Object>} given - What a change writes, by the path of its element: a `column`, a `value`, or
 *   the `node` of a table the folder holds, read whole, whose names change (`tableNames`, `tableColumns`)
 * @property {Object|null} sourceCellucid - The source's `uns['cellucid']` as plain values
 * @property {Object|null} cellucid - The `uns['cellucid']` keys the changes write, as checked (the caller writes them)
 * @property {import('./changes.js').GroupingChanges} groupings - What the records that name a column call columns and categories, as the folder does
 * @property {Map<string, import('./table-names.js').TableNames>} tableNames - The tables whose categories' names change
 * @property {Map<string, string[]>} tableColumns - What the columns of a table are called, by its element's path
 * @property {number} nObs
 * @property {ReadonlyArray<Object>|null} modalities
 * @property {string[]} notes
 */

/**
 * Elements of the AnnData presented at `source` to be written each at its
 * path as a copy writes it: read and checked before a byte is written. Each
 * comes from the presented root (a mounted computed element), or from the
 * column or `uns` value `changes` give for it. What a save into a Zarr
 * folder adds to the folder (`in-place.js`), which writes nothing else: no
 * frame or group above an element is declared (`writeAnnDataElements`).
 *
 * `changes` are a copy's (`CopyChanges`, checked the same way:
 * `changes.js`), less renames and removals: a save that adds renames and
 * removes nothing. Each of their columns and `uns` values is one of
 * `elements`; an element no change gives is the presented root's, and is
 * refused when the root has none.
 *
 * @param {Object} source - The store root as the reader presents it (`AnnDataReader.storedRoot`)
 * @param {{elements: ReadonlyArray<{slot: string, key: string, modality?: string|null}>, changes?: CopyChanges,
 *   dataset?: {id?: string|null, name?: string|null}|null, readOptions?: Object}} options
 *   `elements` by slot, key and modality (`element-slots.js` `elementPath`); `dataset` as a copy's
 * @returns {Promise<PreparedElements>}
 */
export async function prepareAnnDataElements(source, { elements, changes = {}, dataset = null, readOptions = {} }) {
  if (!isGroup(source)) throw new TypeError('Elements are written from a store root group.');
  // A file of an earlier anndata is presented in the current layout: written into, it would mix two layouts.
  if (isOlderAnnDataLayout(source)) throw new TypeError('Elements are added only to a store of the current AnnData layout (anndata 0.8 or later).');
  if (!Array.isArray(elements)) throw new TypeError('The elements to write are a list of {slot, key, modality}.');
  throwIfAborted(readOptions.signal ?? null);
  const root = source;
  await root.load(undefined, readOptions);
  const nObs = frameRows(root.get('obs'));
  if (nObs === null) throw new Error('The dataset has no obs to add to.');
  const modalities = Array.isArray(root.modalities) && isGroup(root.get('mod')) ? root.modalities : null;
  const unsCellucid = isGroup(root.get('uns')) ? root.get('uns').get('cellucid') : null;
  const sourceCellucid = isGroup(unsCellucid) ? await readUnsCellucid(unsCellucid, readOptions) : null;
  const checked = requireCopyChanges(changes, { root, nObs, modalities, sourceCellucid, dataset });
  const renamed = checked.obs.find(change => change.from !== undefined);
  if (renamed !== undefined) throw new TypeError(`The obs column '${renamed.from}' is renamed: elements are only added, so nothing is renamed.`);

  // What each change writes, by the path of the element it is.
  const varModality = modalities === null ? null : checked.varModality;
  const varSlot = slotOnGeneAxis('var', checked.varAxis);
  const given = new Map();
  const { layout } = await readPriorityLayout(root, nObs, readOptions);
  const order = layout === null || checked.obs.length === 0 ? null : await layout.order();
  for (const change of placedColumns(checked.obs, order, nObs)) {
    const modality = modalities?.find(({ name }) => name === change.modality) ?? null;
    const { column } = modality === null ? change : (await modalityColumns([change], modality, nObs, readOptions))[0];
    given.set(elementPath({ slot: 'obs', key: change.name, modality: modality?.name ?? null }), { column, role: 'cell', rows: modality?.nCells ?? nObs });
  }
  for (const change of checked.var) {
    const path = elementPath({ slot: varSlot, key: change.name, modality: varModality });
    given.set(path, { column: change.column, role: 'whole', rows: frameRows(root.get(path.slice(0, path.lastIndexOf('/')))) ?? 0 });
  }
  for (const [modality, uns] of [[null, checked.uns], ...Object.entries(checked.modalityUns)]) {
    for (const [key, value] of Object.entries(uns)) {
      const path = elementPath({ slot: 'uns', key, modality });
      if (value === null) throw new TypeError(`${path} is removed by the changes: elements are only added.`);
      given.set(path, { value });
    }
  }
  const named = elements.map(element => ({ slot: element.slot, key: element.key, modality: element.modality ?? null }));
  const paths = named.map(element => elementPath(element));
  if (new Set(paths).size !== paths.length) throw new TypeError('An element is named twice among the elements to write.');
  for (const path of given.keys()) {
    if (!paths.includes(path)) throw new TypeError(`The changes write ${path}, which is not among the elements to write.`);
  }
  for (const path of paths) {
    if (!given.has(path) && (root.get(path) ?? null) === null) throw new TypeError(`${path} is not an element of the dataset to write.`);
  }
  // A table the folder holds is written over itself, its files gone before the new ones are written: read whole now.
  for (const path of [...[...checked.tableNames.keys()].map(name => elementPath(elementOfKey(name))), ...checked.tableColumns.keys()]) {
    if (!paths.includes(path) || root.get(path).attrs[IN_PLACE_ATTRIBUTE] === undefined) continue;
    given.set(path, { node: await elementInMemory(root.get(path), readOptions) });
  }
  return {
    root, elements: named, paths, given, sourceCellucid, cellucid: checked.cellucid, groupings: checked.groupings, tableNames: checked.tableNames, tableColumns: checked.tableColumns, nObs, modalities,
    notes: [...checked.notes],
  };
}

/**
 * Write prepared elements (`prepareAnnDataElements`) through `writer`, each
 * at its path, as a copy writes it (`copyNode`; a change's column as
 * `copyFrame` writes one, its `uns` value as `copyUns` does: a record
 * that names a column names it and its categories as the folder does,
 * `groupings`, and keeps its key, and a table names its categories and its
 * columns so, `tableNames`, `tableColumns`). An `uns`
 * element the reader cannot read is left out with a note, as a copy leaves
 * it out; anything else unreadable fails in the reader's words.
 *
 * @param {PreparedElements} prepared
 * @param {import('./ready-writer.js').ReadyElementWriter} writer
 * @param {{readOptions?: Object, budgetBytes?: number, slabBytes?: number,
 *   onProgress?: ((progress: {done: number, total: number}) => void)|null}} [options] - As `writeAnnDataCopy`'s
 * @returns {Promise<{written: Array<{slot: string, key: string, modality: string|null}>, notes: string[]}>}
 *   `written`: the elements written, in their order; `notes`: what was not written as it is
 */
export async function writeAnnDataElements(prepared, writer, { readOptions = {}, budgetBytes = SLAB_BYTES, slabBytes = SLAB_BYTES, onProgress = null } = {}) {
  const { root, elements, paths, given, nObs, modalities } = prepared;
  const signal = readOptions.signal ?? null;
  const context = {
    writer,
    readOptions,
    signal,
    budgetBytes,
    slabBytes,
    notes: [...prepared.notes],
    done: 0,
    total: paths.reduce((sum, path) => sum + (given.has(path) && given.get(path).node === undefined ? given.get(path).rows ?? 0 : valuesBelow(root.get(path))), 0),
    onProgress,
    levels: null,
    tableColumns: prepared.tableColumns,
  };
  const activity = readOptions.activity ?? null;
  context.progress = count => {
    context.done = Math.min(context.total, context.done + count);
    activity?.progress(context.done, context.total);
    onProgress?.({ done: context.done, total: context.total });
  };
  const written = [];
  for (let index = 0; index < elements.length; index++) {
    throwIfAborted(signal);
    const element = elements[index];
    const path = paths[index];
    const change = given.get(path);
    if (change?.column !== undefined) {
      await writer.column(path, change.column, change.role);
      context.progress(change.rows);
    } else if (change !== undefined && change.node === undefined) {
      await writer.unsValue(path, change.value);
    } else {
      const prefix = element.modality === null ? '' : `mod/${element.modality}`;
      const group = prefix === '' ? root : root.get(prefix);
      const nRows = prefix === '' ? nObs : modalities.find(modality => modality.name === element.modality)?.nCells ?? frameRows(group.get('obs'));
      const anndata = { group, prefix, nRows, isExpression: expressionMatrixOf(group, nRows), prefixCounts: null, countsWritten: false, frameChanges: new Map() };
      const relative = prefix === '' ? path : path.slice(prefix.length + 1);
      const copied = element.slot === 'uns'
        ? await copyRecord(change?.node ?? root.get(path), element.key, path, relative, context, anndata, recordNamesWithin(prepared, element.modality))
        : await copyNode(change?.node ?? root.get(path), path, relative, context, anndata);
      if (!copied) continue;
    }
    written.push(element);
  }
  activity?.progress(context.total, context.total);
  onProgress?.({ done: context.total, total: context.total });
  return { written, notes: context.notes };
}

/** Values every array below `node` holds (what a copy reads once), for its progress. */
function valuesBelow(node, mudataRoot = null) {
  if (isArrayNode(node)) return node.shape.reduce((product, extent) => product * extent, 1);
  if (!isGroup(node)) return 0;
  let total = 0;
  for (const key of node.keys()) {
    // A MuData root's default modality is presented at the root too: counted once, under `mod`.
    if (mudataRoot !== null && ['X', 'layers', 'raw', 'varm', 'var'].includes(key)) continue;
    total += valuesBelow(node.get(key));
  }
  return total;
}

/** The obs columns the changes rename (`ColumnChange.from`), each old name to its new one, as the cells present them. */
function renamesOf(columns) {
  const shown = (key, modality = null) => presentedRef({ slot: 'obs', key, modality }).key;
  return new Map(columns.filter(change => change.from !== undefined).map(({ from, name, modality }) => [shown(from, modality), shown(name, modality)]));
}

/**
 * What the records of one `uns` are to call columns, their categories and
 * the categories a table names: of the dataset's own (null), or of a
 * modality's, whose records name the modality's columns by their keys there,
 * each record by its key in that `uns`.
 *
 * @param {{groupings: import('./changes.js').GroupingChanges, tableNames: ReadonlyMap<string, import('./table-names.js').TableNames>}} checked
 * @param {string|null} modality
 * @returns {{groupings: import('./changes.js').GroupingChanges, tables: ReadonlyMap<string, import('./table-names.js').TableNames>}}
 */
function recordNamesWithin({ groupings: { columns, held, written }, tableNames }, modality) {
  /** What is said by an element's name, of the elements of this `uns`: by its key. */
  const inUns = byElement => [...byElement].map(([name, said]) => ({ element: elementOfKey(name), said }))
    .filter(({ element }) => element?.slot === 'uns' && element.modality === modality).map(({ element, said }) => /** @type {const} */ ([element.key, said]));
  return {
    groupings: {
      columns: columnNamesWithin(columns, modality),
      held: byColumnWithin(held, modality),
      written: new Map(inUns(written).map(([key, named]) => [key, byColumnWithin(named, modality)])),
    },
    tables: new Map(inUns(tableNames)),
  };
}

/**
 * Columns by original position, placed at file rows: `values[order[row]]`
 * at `row` (`order` the file's original positions; null: the same rows).
 */
function placedColumns(columns, order, rows) {
  if (order === null) return columns;
  return columns.map(change => {
    const { name, column } = change;
    if (column === null) return change;
    // Lengths and kinds are checked already (`changes.js`).
    const placed = { ...column };
    for (const key of ['values', 'codes', 'mask']) {
      const values = column[key];
      if (values === undefined || values === null) continue;
      const out = ArrayBuffer.isView(values) ? allocateTypedArray(values.constructor, rows, `obs column '${name}'`) : new Array(rows);
      for (let row = 0; row < rows; row++) out[row] = values[order[row]];
      placed[key] = out;
    }
    return { ...change, column: placed };
  });
}

/**
 * Columns of a modality's own frame, given a value a file row, on the
 * modality's cells (`cellMapOf`, the other way). A cell of the modality that
 * is none of the dataset's has no value to be given: refused.
 */
async function modalityColumns(columns, modality, nObs, readOptions) {
  if (columns.every(change => change.column === null)) return columns;
  const { rows } = await cellMapOf(modality, nObs)(readOptions);
  if (rows === null) return columns;
  const order = allocateTypedArray(Int32Array, modality.nCells, `the cells of '${modality.name}'`).fill(-1);
  for (let cell = 0; cell < nObs; cell++) if (rows[cell] >= 0) order[rows[cell]] = cell;
  if (order.includes(-1)) {
    throw new ContractError('copy-modality-cells', `The modality '${modality.name}' has cells that are none of the dataset's (obsmap['${modality.name}'] places no cell on their rows), so its obs column '${columns[0].name}' cannot be written.`);
  }
  return placedColumns(columns, order, modality.nCells);
}

/** Whether `relative` (below an AnnData of `nRows` cells) names an expression matrix. */
function expressionMatrixOf(group, nRows) {
  return relative => {
    if (relative !== 'X' && relative !== 'raw/X' && !/^layers\/[^/]+$/.test(relative)) return false;
    const node = group.get(relative);
    if (isArrayNode(node)) return node.shape.length === 2 && node.shape[0] === nRows;
    const shape = attributeValue(node, 'shape');
    return isGroup(node) && Array.isArray(shape) && Number(shape[0]) === nRows;
  };
}

/**
 * The attributes to write: what the source holds (JSON values; a BigInt
 * stays exact), less an HDF5 attribute of raw bytes (an object reference,
 * as anndata 0.7 pointed a categorical at its categories): an address in
 * the source file, which means nothing in another. Each one left out is
 * noted (`context.notes`). The mark of a save into a folder
 * (`IN_PLACE_ATTRIBUTE`) is left out unsaid: it names that folder's
 * element, and the writer that marks what it writes adds its own. So is what
 * the Python package's server says of a matrix's first values
 * (`FIRST_VALUES_ATTRIBUTE`): it spares the server a read a file has at hand.
 */
function attributesOf(node, context = null) {
  const attrs = { ...(node?.attrs ?? {}) };
  delete attrs[IN_PLACE_ATTRIBUTE];
  delete attrs[FIRST_VALUES_ATTRIBUTE];
  for (const key of Object.keys(attrs)) {
    if (node.attributeType?.(key)?.dtype?.kind !== 'opaque') continue;
    delete attrs[key];
    context?.notes.push(`${node.path} attribute '${key}' was left out: it holds ${node.attributeType(key).dtype.reason ?? 'raw bytes'} of the source file.`);
  }
  return attrs;
}

/** Keys of `group` in the order an AnnData's elements are written. */
function orderedKeys(group) {
  const keys = group.keys();
  return [...ELEMENT_ORDER.filter(key => keys.includes(key)), ...keys.filter(key => !ELEMENT_ORDER.includes(key))];
}

/**
 * One AnnData group (the root, or a MuData modality) at `prefix`.
 *
 * @param {Object} group
 * @param {string} prefix - `''` for the root, `mod/<name>`
 * @param {Object} context
 * @param {{nRows: number, obsChanges?: ColumnChange[], varChanges?: ColumnChange[], varAxis?: 'var'|'raw',
 *   uns?: {values: Record<string, unknown>, cellucid: Record<string, unknown>|null}|null,
 *   prefixCounts?: number[]|null, skip?: Set<string>}} options - `varChanges`: columns of the frame of
 *   the gene axis `varAxis` (`var`, or `raw/var`)
 */
async function copyAnnData(group, prefix, context, { nRows, obsChanges = [], varChanges = [], varAxis = 'var', uns = null, prefixCounts = null, skip = new Set() }) {
  const { writer } = context;
  const at = key => (prefix === '' ? key : `${prefix}/${key}`);
  writer.group(prefix, { ...attributesOf(group, context), ...encoding('anndata', '0.1.0') });
  const isExpression = expressionMatrixOf(group, nRows);
  // The changes of each frame, by its path below the group (`FRAMES`).
  const frameChanges = new Map([['obs', obsChanges], [ELEMENT_SLOTS[slotOnGeneAxis('var', varAxis)].path, varChanges]]);
  const anndata = { group, prefix, nRows, isExpression, prefixCounts, countsWritten: false, frameChanges };
  // X before varm: prefix counts are written with an X transposed here, the source's copied otherwise.
  const keys = orderedKeys(group).filter(key => !skip.has(key));
  for (const key of keys) {
    throwIfAborted(context.signal);
    const node = group.get(key);
    if (key === 'uns' && uns !== null) {
      await copyUns(node, at(key), context, uns);
    } else {
      await copyNode(node, at(key), key, context, anndata);
    }
  }
  if (!keys.includes('uns') && uns !== null && (Object.keys(uns.values).length > 0 || uns.cellucid !== null)) {
    await copyUns(null, at('uns'), context, uns);
  }
  for (const key of ['obsm', 'obsp', 'varm', 'varp', 'layers']) {
    if (!writer.has(at(key)) && !skip.has(key)) writer.dict(at(key));
  }
}

/**
 * Copy one element: a group with its children, a data frame of `FRAMES`
 * with its changes, an array with its values, a cell-major expression
 * matrix transposed, a table of `tableColumns` with its columns named so.
 */
async function copyNode(node, path, relative, context, anndata) {
  const { writer } = context;
  const columns = context.tableColumns.get(path);
  if (columns !== undefined) node = namedColumns(node, columns);
  if (isArrayNode(node)) return copyArray(node, path, relative, context, anndata);
  if (!isGroup(node)) return false;
  if (FRAMES.has(relative)) {
    await copyFrame(node, path, context, { role: FRAMES.get(relative), changes: anndata.frameChanges?.get(relative) ?? [], relative, anndata });
    return true;
  }
  // A column window of a larger matrix (one feature type of a 10x file) is
  // read through its real matrix, and written gene-major as every cells ×
  // features matrix is.
  const window = node.columnWindow ?? null;
  if (window !== null || (anndata.isExpression(relative) && encodingType(node) === 'csr_matrix')) {
    const shape = attributeValue(node, 'shape').map(Number);
    const { prefixCounts } = await writeGeneMajorFromRows(writer, path, window?.matrix ?? node, {
      window: window === null ? null : { start: window.start },
      shape,
      budgetBytes: context.budgetBytes,
      slabBytes: context.slabBytes,
      readOptions: context.readOptions,
      levels: relative === 'X' ? anndata.prefixCounts : null,
      onValues: count => context.progress(count / 3),
    });
    if (prefixCounts !== null) {
      const varm = anndata.prefix === '' ? 'varm' : `${anndata.prefix}/varm`;
      if (!writer.has(varm)) writer.dict(varm);
      await writer.array(`${varm}/${PREFIX_COUNTS_KEY}`, {
        values: prefixCounts,
        shape: [shape[1], anndata.prefixCounts.length],
        role: 'columns',
      });
      anndata.countsWritten = true;
    }
    return true;
  }
  if (relative === 'varm' && writer.has(path)) {
    // `varm` was opened by the prefix counts of a transposed X.
  } else {
    writer.group(path, attributesOf(node, context));
  }
  // Each element under a name a store can hold (`portableElementName`), a
  // renamed one said.
  const taken = new Set();
  for (const key of node.keys()) {
    throwIfAborted(context.signal);
    const as = portableElementName(key, taken);
    const childPath = `${path}/${as}`;
    if (writer.has(childPath)) continue;
    if (as !== key) context.notes.push(`${path}/${key} is named '${as}' in the copy: a store cannot name an element as it is.`);
    await copyNode(node.get(key), childPath, `${relative}/${key}`, context, anndata);
  }
  return true;
}

/**
 * A dataframe: its index first, then its columns in their order, each
 * change written in place of the column it names (or renames, `from`) or
 * after the others.
 *
 * @param {*} frame
 * @param {string} path
 * @param {*} context
 * @param {{role: string, changes: *, relative: string, anndata: *, skipColumn?: (name: string) => boolean}} options -
 *   `skipColumn`: whether a column of that name is left out of the copy
 */
async function copyFrame(frame, path, context, { role, changes, relative, anndata, skipColumn = () => false }) {
  const { writer } = context;
  if (!isGroup(frame)) {
    if (frame !== null && frame !== undefined) await copyNode(frame, path, relative, context, anndata);
    return;
  }
  const attrs = attributesOf(frame, context);
  const indexKey = typeof attrs._index === 'string' ? attrs._index : '_index';
  const stored = Array.isArray(attrs['column-order']) ? attrs['column-order'].map(String) : [];
  const changed = new Map(changes.map(change => [change.name, change]));
  // A renamed column's place takes its new name; its old name is free for a new column.
  const renamedFrom = new Map(changes.filter(change => change.from !== undefined && change.from !== change.name).map(change => [change.from, change.name]));
  const order = [];
  for (const name of stored) {
    const shown = renamedFrom.get(name) ?? name;
    if (!order.includes(shown) && !skipColumn(name) && (frame.has(name) || changed.has(shown))) order.push(shown);
  }
  for (const { name } of changes) if (!order.includes(name)) order.push(name);
  if (changed.has(indexKey)) throw new TypeError(`'${indexKey}' is the index of ${path}, not a column a change writes.`);
  // Every column under a name a store can hold (`portableElementName`): the
  // names the changes chose first (checked already), then the source's, a
  // name it cannot hold (with `/`, too long for a file name, …) written
  // under its portable form, and said.
  const taken = new Set([folderKey(indexKey)]);
  const storedAs = new Map([[indexKey, indexKey]]);
  for (const name of [...order.filter(name => changed.has(name)), ...order]) {
    if (storedAs.has(name)) continue;
    storedAs.set(name, portableElementName(name, taken));
    if (storedAs.get(name) !== name) context.notes.push(`${path} column '${name}' is named '${storedAs.get(name)}' in the copy: a store cannot name a column as it is.`);
  }
  const written = [];
  if (frame.has(indexKey)) await copyNode(frame.get(indexKey), `${path}/${indexKey}`, `${relative}/${indexKey}`, context, anndata);
  for (const name of order) {
    throwIfAborted(context.signal);
    const change = changed.get(name);
    const as = storedAs.get(name);
    if (name === indexKey) {
      // A column that is the index too (anndata stores the one array once, named by both).
      written.push(name);
    } else if (change !== undefined && change.column !== null) {
      await writer.column(`${path}/${as}`, change.column, role);
      written.push(as);
    } else if (change !== undefined) {
      // Renamed, its values as stored.
      if (await copyNode(frame.get(change.from), `${path}/${as}`, `${relative}/${change.from}`, context, anndata)) written.push(as);
    } else if (await copyNode(frame.get(name), `${path}/${as}`, `${relative}/${name}`, context, anndata)) {
      written.push(as);
    }
  }
  // Children the column order does not list (a categorical's old `__categories`): copied as they are. A
  // group an HDF5 file made of a column named with `/` (`a/b` is `b` in a group `a`) was copied as that column.
  const holdsColumn = key => order.some(name => name.startsWith(`${key}/`));
  for (const key of frame.keys()) {
    if (key === indexKey || order.includes(key) || renamedFrom.has(key) || skipColumn(key) || holdsColumn(key)) continue;
    const as = portableElementName(key, taken);
    if (writer.has(`${path}/${as}`)) continue;
    await copyNode(frame.get(key), `${path}/${as}`, `${relative}/${key}`, context, anndata);
  }
  // Declared last, so the column order names exactly the columns written.
  writer.group(path, { ...attrs, _index: indexKey, 'column-order': written });
}

/**
 * `uns`, with its keys and those of `uns['cellucid']` changed, and the obs
 * columns the copy renames (`renamed`, each old name to its new one) renamed
 * in the records of `uns['cellucid']` that name a column
 * (`copyCellucidRecord`; `record`: the source's `uns['cellucid']` as plain
 * values). The records that name a column (`GROUPINGS`) name it and its
 * categories as the copy does (`groupings`, `copyGrouping`), and one keyed by its column
 * moves to the key of the new name (`movedGroupingKey`), replacing what the
 * source held there, as a renamed column's colors do; a value `values`
 * gives under a key is written as given.
 */
async function copyUns(node, path, context, { values, cellucid, renamed = NO_RENAMES, record = null, groupings = AS_NAMED, tables = NO_RENAMES }) {
  const { writer } = context;
  const anndata = { isExpression: () => false, prefix: '' };
  writer.group(path, node === null ? encoding('dict', '0.1.0') : attributesOf(node, context));
  const source = node !== null && isGroup(node.get('cellucid')) ? node.get('cellucid') : null;
  const rewritten = cellucid !== null || (source !== null && renamed.size > 0);
  const keys = node === null ? [] : node.keys();
  const valued = new Set(Object.keys(values).map(folderKey));
  // Each record scanpy keys by a column the copy names anew, to the key it is written under.
  const moved = new Map();
  for (const key of keys) {
    const to = key === 'cellucid' || Object.hasOwn(values, key) ? null : movedGroupingKey(key, groupings.columns);
    if (to !== null) moved.set(key, to);
  }
  const onto = new Set([...moved.values()].map(folderKey));
  for (const key of keys) {
    throwIfAborted(context.signal);
    if (Object.hasOwn(values, key)) continue;
    if (key === 'cellucid' && rewritten) continue;
    // A key a record moves onto holds that record; a value given under the key it moves to is written instead.
    if (!moved.has(key) && onto.has(folderKey(key))) continue;
    const to = moved.get(key) ?? key;
    if (to !== key && valued.has(folderKey(to))) continue;
    await copyRecord(node.get(key), key, `${path}/${to}`, `uns/${key}`, context, anndata, { groupings, tables });
  }
  for (const [key, value] of Object.entries(values)) {
    if (value !== null && value !== undefined) await writer.unsValue(`${path}/${key}`, value);
  }
  if (!rewritten) return;
  const given = cellucid ?? {};
  writer.group(`${path}/cellucid`, source === null ? encoding('dict', '0.1.0') : attributesOf(source, context));
  for (const key of source === null ? [] : source.keys()) {
    if (Object.hasOwn(given, key)) continue;
    await copyCellucidRecord(source.get(key), key, `${path}/cellucid/${key}`, context, { renamed, record });
  }
  for (const [key, value] of Object.entries(given)) {
    if (value !== null && value !== undefined) await writer.unsValue(`${path}/cellucid/${key}`, value);
  }
}

/** No obs column renamed. */
const NO_RENAMES = new Map();
/** No column and no category called otherwise. @type {import('./changes.js').GroupingChanges} */
const AS_NAMED = Object.freeze({ columns: NO_RENAMES, held: NO_RENAMES, written: NO_RENAMES });

/**
 * What the record under an `uns` key is to call its column and categories; null where nothing is called otherwise.
 *
 * @param {string} key
 * @param {import('./changes.js').GroupingChanges} groupings
 * @returns {import('../grouping-names.js').GroupingNames|null}
 */
function namesFor(key, { columns, held, written }) {
  const categories = written.get(key) ?? held;
  return columns.size === 0 && categories.size === 0 ? null : { columns, categoriesOf: column => categories.get(column) ?? null };
}

/**
 * The names a member of a record as stored holds, by how it holds them
 * (`GROUPINGS`' `as`; a column's name, a text or a list, as `text`); null for
 * a member that holds none so.
 */
async function namesHeld(node, as, readOptions) {
  if (as === 'fields') return isArrayNode(node) && node.dtype?.kind === 'compound' ? node.dtype.fields.map(field => field.name) : null;
  if (as === 'keys') return isGroup(node) ? node.keys() : null;
  if (as === 'columns') {
    const order = isGroup(node) ? attributeValue(node, 'column-order') : null;
    return Array.isArray(order) ? order.map(String) : null;
  }
  if (!isArrayNode(node) || valueKind(node) !== 'string' || node.shape.length > 1) return null;
  const value = await node.read(undefined, readOptions);
  return node.shape.length === 1 || typeof value !== 'string' ? Array.from(value, String) : [value];
}

/**
 * An `uns` element as stored, written at `path` naming the obs columns
 * and their categories as the copy does: a table of `tables` its categories
 * (`table-names.js`), one of scanpy's records its column (`copyGrouping`).
 *
 * @param {Object} node - The element as stored
 * @param {string} key - Its key in `uns`
 * @param {string} path - Where it is written
 * @param {string} relative - Its path below the AnnData
 * @param {Object} context
 * @param {Object} anndata
 * @param {{groupings: import('./changes.js').GroupingChanges, tables: ReadonlyMap<string, import('./table-names.js').TableNames>}} names
 * @returns {Promise<boolean>} Whether it was written (`copyNode`'s)
 */
function copyRecord(node, key, path, relative, context, anndata, { groupings, tables }) {
  const table = tables.get(key);
  if (table !== undefined) return copyNode(renamedTable(node, table), path, relative, context, anndata);
  return copyGrouping(node, path, relative, context, anndata, namesFor(key, groupings));
}

/**
 * An `uns` record as stored, written at `path` with each member that
 * names a column or its categories naming them as `names` says, in the form
 * it was (a text or a list, a record array's fields, a data frame's columns,
 * a mapping's keys), when it is of a kind of `structure-homes.js` `GROUPINGS`
 * (told by the members it holds); every other member, and every other
 * record, copied as stored (`copyNode`).
 *
 * @param {Object} node - The record as stored
 * @param {string} path - Where it is written
 * @param {string} relative - Its path below the AnnData
 * @param {Object} context
 * @param {Object} anndata
 * @param {import('../grouping-names.js').GroupingNames|null} names - Null: as stored
 * @returns {Promise<boolean>} Whether it was written (`copyNode`'s)
 */
async function copyGrouping(node, path, relative, context, anndata, names) {
  if (names === null || !isGroup(node)) return copyNode(node, path, relative, context, anndata);
  const memberOf = members => members.reduce((at, member) => (isGroup(at) && at.has(member) ? at.get(member) : null), node);
  const row = groupingOf(members => memberOf(members) !== null);
  if (row === null) return copyNode(node, path, relative, context, anndata);
  // Each member that names the column or its categories, by its path: how it holds the names, and which.
  const named = new Map();
  for (const { path: members, as } of [...row.names.map(each => ({ path: each, as: 'text' })), ...row.categories]) {
    const leaf = memberOf(members);
    const held = leaf === null ? null : await namesHeld(leaf, as, context.readOptions);
    if (held !== null) named.set(members.join('/'), { as, leaf, held });
  }
  const renames = groupingRenames(row, members => named.get(members.join('/'))?.held ?? null, names);
  if (renames.size === 0) return copyNode(node, path, relative, context, anndata);
  const { writer } = context;
  /** A member written with `to` in place of the names it holds. */
  const writeNamed = async ({ as, leaf, held }, to, at, rel) => {
    if (as === 'fields') return copyArray(leaf, at, rel, context, anndata, to);
    if (as === 'columns' || as === 'keys') {
      const attrs = attributesOf(leaf, context);
      writer.group(at, as === 'columns' ? { ...attrs, 'column-order': to } : attrs);
      for (const key of leaf.keys()) {
        const place = held.indexOf(key);
        await copyNode(leaf.get(key), `${at}/${place < 0 ? key : to[place]}`, `${rel}/${key}`, context, anndata);
      }
      return true;
    }
    if (leaf.shape.length === 1) await writer.stringArray(at, to);
    else await writer.string(at, to[0]);
    context.progress(valuesBelow(leaf));
    return true;
  };
  const write = async (group, at, rel, below) => {
    writer.group(at, attributesOf(group, context));
    for (const child of group.keys()) {
      const here = [...below, child].join('/');
      if (renames.has(here)) {
        await writeNamed(named.get(here), renames.get(here), `${at}/${child}`, `${rel}/${child}`);
      } else if (isGroup(group.get(child)) && [...renames.keys()].some(key => key.startsWith(`${here}/`))) {
        await write(group.get(child), `${at}/${child}`, `${rel}/${child}`, [...below, child]);
      } else {
        await copyNode(group.get(child), `${at}/${child}`, `${rel}/${child}`, context, anndata);
      }
    }
  };
  await write(node, path, relative, []);
  return true;
}

/**
 * One record of `uns['cellucid']` as stored, with the obs columns the copy
 * renames renamed where the record names one, so the copy's record names
 * each column as the copy holds it: the launch defaults' `obsKeys` (each in
 * its place), each `totalCounts` record's `field` (an AnnData's one, a
 * MuData's by modality), and the children of `outlierQuantiles.fields` and of
 * `pulled`, which are named by their column (each moved to the new name, its
 * values as stored). The plan writes `computed` with the new names
 * (`app/history/exports/anndata-copy.js`); `history_applied` is the log of
 * each apply, what it wrote and what it renamed, kept as written. A record
 * that names no renamed column is copied as stored.
 *
 * @param {Object} node - The record as stored
 * @param {string} key - Its key in `uns['cellucid']`
 * @param {string} path - Where the copy writes it
 * @param {Object} context
 * @param {{renamed: ReadonlyMap<string, string>, record: Object|null}} rename - The renames; the source's
 *   `uns['cellucid']` as plain values (`readUnsCellucid`), what a text naming a column is read from
 */
async function copyCellucidRecord(node, key, path, context, { renamed, record }) {
  const { writer } = context;
  const anndata = { isExpression: () => false, prefix: '' };
  const relative = `uns/cellucid/${key}`;
  const nameOf = name => renamed.get(name) ?? name;
  const named = value => (Array.isArray(value) ? value.some(name => renamed.has(name)) : renamed.has(value));
  /** A group whose `texts` name columns (`value`: the group as plain values), each written with the new names. */
  const withTexts = async (group, at, rel, value, texts) => {
    writer.group(at, attributesOf(group, context));
    for (const child of group.keys()) {
      const text = texts.includes(child) ? value?.[child] : undefined;
      if (typeof text === 'string' && named(text)) await writer.string(`${at}/${child}`, nameOf(text));
      else if (Array.isArray(text) && text.every(name => typeof name === 'string') && named(text)) await writer.stringArray(`${at}/${child}`, text.map(nameOf));
      else await copyNode(group.get(child), `${at}/${child}`, `${rel}/${child}`, context, anndata);
    }
  };
  /** A group whose children are named by their column: each under the column's new name. */
  const byColumn = async (group, at, rel) => {
    writer.group(at, attributesOf(group, context));
    for (const child of group.keys()) await copyNode(group.get(child), `${at}/${nameOf(child)}`, `${rel}/${child}`, context, anndata);
  };
  if (renamed.size === 0 || !isGroup(node)) return copyNode(node, path, relative, context, anndata);
  const value = record?.[key];
  if (key === 'defaults') return withTexts(node, path, relative, value, ['obsKeys']);
  if (key === 'pulled') return byColumn(node, path, relative);
  if (key === 'outlierQuantiles') {
    writer.group(path, attributesOf(node, context));
    for (const child of node.keys()) {
      if (child === 'fields' && isGroup(node.get(child))) await byColumn(node.get(child), `${path}/${child}`, `${relative}/${child}`);
      else await copyNode(node.get(child), `${path}/${child}`, `${relative}/${child}`, context, anndata);
    }
    return true;
  }
  if (key === 'totalCounts') {
    // An AnnData's `{field, over}`, or a MuData's such record by modality.
    if (node.has('field')) return withTexts(node, path, relative, value, ['field']);
    writer.group(path, attributesOf(node, context));
    for (const modality of node.keys()) {
      const each = node.get(modality);
      if (isGroup(each)) await withTexts(each, `${path}/${modality}`, `${relative}/${modality}`, value?.[modality], ['field']);
      else await copyNode(each, `${path}/${modality}`, `${relative}/${modality}`, context, anndata);
    }
    return true;
  }
  return copyNode(node, path, relative, context, anndata);
}

/** The values of a source read as the dtype written (`valueArrayOf`), converted only when the store hands another type. */
function asWritten(values, dtype, label) {
  if (dtype === '|O') return values;
  if (!ArrayBuffer.isView(values) && !Array.isArray(values)) values = [values];
  if (dtype.endsWith('f2')) return float16Bits(values);
  const Type = valueArrayOf(dtype);
  if (values instanceof Type) return values;
  const out = allocateTypedArray(Type, values.length, label);
  const big = Type === BigInt64Array || Type === BigUint64Array;
  for (let i = 0; i < values.length; i++) out[i] = big ? BigInt(values[i]) : Number(values[i]);
  return out;
}

/** The values of field `index` of records `[first, last)` (all of a scalar: `first` null), by field or from whole records. */
async function fieldValues(node, index, first, last, readOptions) {
  const selection = first === null ? undefined : [[first, last]];
  const field = node.dtype.fields[index];
  if (typeof node.readField === 'function') {
    const values = await node.readField(field.name, selection, readOptions);
    return ArrayBuffer.isView(values) || Array.isArray(values) ? values : [values];
  }
  // A record array a layout view presents (anndata 0.6's `uns`): read whole records.
  const records = await node.read(selection, readOptions);
  const rows = first === null ? [records] : records;
  return rows.flatMap(record => (Array.isArray(record[index]) || ArrayBuffer.isView(record[index]) ? Array.from(record[index]) : [record[index]]));
}

/**
 * The dtype a compound array is written in (`recordDtype`): its text fields
 * as fixed-width Unicode of their longest value, as anndata writes a record
 * array to Zarr (`_to_fixed_length_strings`); null (with a note) when a
 * field is of no type a record holds.
 */
async function recordDtypeOf(node, readOptions, context) {
  const count = node.shape.length === 0 ? null : node.shape[0];
  const widths = new Map();
  for (let index = 0; index < node.dtype.fields.length; index++) {
    const field = node.dtype.fields[index];
    if (field.dtype.kind !== 'string') continue;
    let width = 1;
    // Slabs of the bytes the field's text measured so far.
    let step = Math.max(1, Math.floor(context.slabBytes / STRING_BYTES));
    for (let first = 0; count === null ? first === 0 : first < count;) {
      const last = count === null ? null : Math.min(count, first + step);
      const values = await fieldValues(node, index, count === null ? null : first, last, readOptions);
      for (const value of values) width = Math.max(width, codePoints(String(value ?? '')));
      if (count === null) break;
      first = last;
      step = Math.max(1, Math.floor(context.slabBytes / textBytesOf(Array.from(values, String))));
    }
    widths.set(field.name, width);
  }
  return recordDtype(node.dtype, widths);
}

/**
 * Records `[first, last)` of a compound array (all of a 0-dimensional one:
 * `first` null) as their raw bytes in the written dtype (`recordDtype`'s
 * field list): each field read on its own, numbers as the written dtype
 * holds them, packed as every record array is (`records.js` `packRecords`).
 */
async function recordsOf(node, dtype, first, last, readOptions, label) {
  const values = [];
  for (let index = 0; index < dtype.length; index++) {
    const read = await fieldValues(node, index, first, last, readOptions);
    const type = dtype[index][1];
    values.push(/^[<>]U\d+$/.test(type) ? read : asWritten(read, type, label));
  }
  return packRecords(dtype, first === null ? 1 : last - first, values, `${label} records`);
}

/**
 * The reads an array is copied in: its one value (a scalar); slabs of whole
 * chunks of rows (an array chunked by rows); or, for one chunked by columns
 * too (a dense expression matrix, prefix counts), each band of rows a
 * group of chunk columns at a time, within the budget. Rows from `from`
 * (a slab of text is sized again once its first slab's bytes are known).
 */
function copySteps(shape, chunks, itemBytes, context, from = 0) {
  if (shape.length === 0) return [{ scalar: true, values: 1 }];
  if (shape.some(extent => extent === 0)) return [];
  const rowValues = shape.slice(1).reduce((product, extent) => product * extent, 1);
  const steps = [];
  if (chunks.slice(1).every((extent, axis) => extent === shape[axis + 1])) {
    const tail = shape.slice(1).map(extent => [0, extent]);
    const perSlab = chunks[0] * Math.max(1, Math.floor(context.slabBytes / (chunks[0] * rowValues * itemBytes)));
    for (let first = from; first < shape[0]; first += perSlab) {
      const last = Math.min(shape[0], first + perSlab);
      steps.push({ selection: [[first, last], ...tail], first, last, values: (last - first) * rowValues });
    }
    return steps;
  }
  const [rows, columns] = shape;
  const [bandRows, chunkColumns] = chunks;
  // A band of every column at once when the budget holds it (a dense
  // matrix's bands are sized so, `chunkShapeOf` in `layout.js`): each band of the source is read once.
  const groupColumns = bandRows * columns * itemBytes <= context.budgetBytes
    ? columns
    : chunkColumns * Math.max(1, Math.floor(context.budgetBytes / (bandRows * chunkColumns * itemBytes)));
  for (let band = 0; band * bandRows < rows; band++) {
    const r0 = band * bandRows;
    const r1 = Math.min(rows, r0 + bandRows);
    for (let c0 = 0; c0 < columns; c0 += groupColumns) {
      const c1 = Math.min(columns, c0 + groupColumns);
      steps.push({ selection: [[r0, r1], [c0, c1]], first: r0, last: r1, band, column: c0, width: c1 - c0, values: (r1 - r0) * (c1 - c0) });
    }
  }
  return steps;
}

/** Whether a failed read of `relative` leaves the element out (with a note) rather than failing the copy. */
function leftOutWhenUnreadable(relative) {
  return relative.startsWith('uns/') && !relative.startsWith('uns/cellucid');
}

/**
 * Copy one array, a step at a time (`copySteps`), the next step's read
 * under way while one is written. Nothing is declared before its first
 * read is in: an element of `uns` the reader cannot read (a codec the
 * browser lacks) is left out with a note; anything else unreadable fails
 * the copy with the reader's own words. `fields`: the names a record array's
 * fields take, in their order (null: as stored).
 */
async function copyArray(node, path, relative, context, anndata, fields = null) {
  const { writer, readOptions } = context;
  if (relative.endsWith(`varm/${PREFIX_COUNTS_KEY}`) && anndata.countsWritten) return true;
  let dtype;
  let steps;
  let next;
  let chunks;
  let maxRows = Infinity;
  let said = {};
  const shape = node.shape.map(Number);
  const { role, expression } = roleOf(relative, shape.length, anndata.isExpression);
  const readStep = step => {
    if (step.scalar) {
      if (Array.isArray(dtype)) return recordsOf(node, dtype, null, null, readOptions, path);
      return node.read(undefined, readOptions).then(value => {
        if (dtype === '|O') return [String(value)];
        const one = asWritten([typeof value === 'boolean' ? Number(value) : value], dtype, path);
        return new Uint8Array(one.buffer, one.byteOffset, one.byteLength);
      });
    }
    if (Array.isArray(dtype)) return recordsOf(node, dtype, step.first, step.last, readOptions, path);
    return node.read(step.selection, readOptions).then(values => asWritten(values, dtype, path));
  };
  try {
    dtype = node.dtype?.kind === 'compound' ? await recordDtypeOf(node, readOptions, context) : zarrV2Dtype(node.dtype);
    if (fields !== null && Array.isArray(dtype)) dtype = dtype.map(([, ...type], at) => [fields[at], ...type]);
    if (dtype === null) {
      context.notes.push(`${path} was left out: its ${node.dtype?.name ?? 'unknown'} values are of a type an AnnData Zarr store does not hold.`);
      return false;
    }
    const itemBytes = dtype === '|O' ? STRING_BYTES : itemSizeOf(dtype);
    // A dense matrix's band of every gene fits the budget, so each band of the source is read once.
    maxRows = role === 'gene-strips' && shape.length === 2 ? Math.max(1, Math.floor(context.budgetBytes / (Math.max(1, shape[1]) * itemBytes))) : Infinity;
    chunks = chunkShapeOf(role, shape, { maxRows });
    steps = copySteps(shape, chunks, itemBytes, context);
    if (expression && node.dtype.kind === 'float' && steps.length > 0 && (steps[0].width ?? shape[1]) === shape[1] && recordedCellTotals(node) === null) {
      // What a dense expression matrix's first rows add up to, which its strips of genes no longer show; what its own writer recorded is kept.
      const [{ selection, last }] = steps;
      const values = await node.read(selection, readOptions);
      said = cellTotalsAttribute(Array.from({ length: Math.min(last, TOTALED_CELLS) }, (_, row) => values.slice(row * shape[1], (row + 1) * shape[1])));
      next = asWritten(values, dtype, path);
    } else {
      next = steps.length === 0 ? null : await readStep(steps[0]);
    }
    // Text: the rest in slabs of what its first slab's strings measured.
    if (dtype === '|O' && steps.length > 1 && !steps[0].scalar) {
      steps = [steps[0], ...copySteps(shape, chunks, textBytesOf(next), context, steps[0].last)];
    }
  } catch (error) {
    if (context.signal?.aborted || !leftOutWhenUnreadable(relative)) throw error;
    context.notes.push(`${path} was left out: ${error?.message ?? error}`);
    return false;
  }
  const out = writer.stream(path, { shape, dtype, role, expression, attrs: { ...attributesOf(node, context), ...said }, maxRows });
  for (let index = 0; index < steps.length; index++) {
    throwIfAborted(context.signal);
    const step = steps[index];
    const values = index === 0 ? next : await next;
    next = index + 1 < steps.length ? readStep(steps[index + 1]) : null;
    // A read under way when a write fails is let go, its failure with it.
    next?.catch(() => {});
    if (step.scalar) await out.writeChunk([], values);
    else if (step.band === undefined) await out.appendRows(values);
    else await out.writeColumnBlock(step.band, step.column, values, step.width);
    context.progress(step.values);
  }
  if (steps.length > 0 && !steps[0].scalar && steps[0].band === undefined) await out.end();
  return true;
}

/**
 * A Cellucid-ready MuData from a root presenting several modalities
 * (specification §5).
 */
async function copyMuData(root, modalities, nObs, context, { obsChanges, changes, record }) {
  const { writer, readOptions } = context;
  const names = modalities.map(modality => modality.name);
  const placed = key => names.some(name => key.startsWith(`${name}:`));
  const rootContext = { group: root, prefix: '', nRows: nObs, isExpression: () => false, prefixCounts: null };
  writer.group('', { ...encoding('MuData', '0.1.0'), axis: 0 });

  await copyUns(root.get('uns'), 'uns', context, { values: changes.uns, cellucid: changes.cellucid, renamed: renamesOf(changes.obs), record, ...recordNamesWithin(changes, null) });
  const obsOf = name => obsChanges.filter(change => (change.modality ?? null) === name);
  await copyFrame(root.get('obs'), 'obs', context, { role: 'cell', changes: obsOf(null), relative: 'obs', anndata: rootContext, skipColumn: placed });
  // What the view placed from the modalities (`<modality>:<key>`) is each modality's own, kept under `mod/`.
  const left = ['obs', 'obsm', 'obsp'].flatMap(element => {
    const group = root.get(element);
    const keys = isGroup(group) ? (element === 'obs' ? attributeValue(group, 'column-order') ?? [] : group.keys()) : [];
    return keys.filter(placed).map(key => `${element}['${key}']`);
  });
  if (left.length > 0) {
    context.notes.push(`${left.length === 1 ? left[0] : `${formatCountOf(left.length, 'element')} (${left.slice(0, 3).join(', ')}${left.length > 3 ? ', …' : ''})`} ` +
      `${left.length === 1 ? 'is' : 'are'} not written at the root: named <modality>:<key>, ${left.length === 1 ? 'it is' : 'they are'} ` +
      "the modality's own, kept in mod/<modality> as a Cellucid-ready MuData holds them.");
  }

  // Cell maps and masks, from what the view reads of `obsmap` (the cells' own rows without one).
  const maps = new Map();
  for (const modality of modalities) maps.set(modality.name, await cellMapOf(modality, nObs)(readOptions));
  writer.dict('obsm');
  const obsm = root.get('obsm');
  for (const key of isGroup(obsm) ? obsm.keys() : []) {
    if (placed(key) || names.includes(key)) continue;
    await copyNode(obsm.get(key), `obsm/${key}`, `obsm/${key}`, context, rootContext);
  }
  writer.dict('obsmap');
  for (const modality of modalities) {
    const { rows } = maps.get(modality.name);
    const mask = allocateTypedArray(Uint8Array, nObs, `obsm['${modality.name}']`);
    const map = allocateTypedArray(Uint32Array, nObs, `obsmap['${modality.name}']`);
    for (let cell = 0; cell < nObs; cell++) {
      const row = rows === null ? cell : rows[cell];
      mask[cell] = row >= 0 ? 1 : 0;
      map[cell] = row + 1;
    }
    await writer.array(`obsm/${modality.name}`, { values: mask, dtype: '|b1', shape: [nObs, 1], role: 'cell-rows' });
    await writer.array(`obsmap/${modality.name}`, { values: map, role: 'cell' });
  }
  writer.dict('obsp');
  const obsp = root.get('obsp');
  for (const key of isGroup(obsp) ? obsp.keys() : []) {
    if (placed(key)) continue;
    await copyNode(obsp.get(key), `obsp/${key}`, `obsp/${key}`, context, rootContext);
  }

  // The global var: every modality's features in order, and where each sits.
  const mod = root.get('mod');
  const groups = names.map(name => mod.get(name));
  const featureCounts = groups.map(group => frameRows(group.get('var')) ?? 0);
  const features = featureCounts.reduce((sum, count) => sum + count, 0);
  writer.group('var', { _index: '_index', 'column-order': [], ...encoding('dataframe', '0.2.0') });
  const index = writer.stream('var/_index', { shape: [features], dtype: '|O', role: 'whole', attrs: encoding('string-array', '0.2.0') });
  for (const group of groups) {
    const frame = group.get('var');
    // An index holds no missing name.
    const node = textArrayOf(frameIndex(frame));
    const count = node.shape[0];
    // Slabs of the bytes the names measured so far.
    let perSlab = Math.max(1, Math.floor(context.slabBytes / STRING_BYTES));
    for (let first = 0; first < count;) {
      throwIfAborted(context.signal);
      const names = Array.from(await node.read([[first, Math.min(count, first + perSlab)]], readOptions), String);
      await index.appendRows(names);
      first += names.length;
      perSlab = Math.max(1, Math.floor(context.slabBytes / textBytesOf(names)));
    }
  }
  await index.end();
  writer.dict('varmap');
  let offset = 0;
  for (let m = 0; m < names.length; m++) {
    const map = allocateTypedArray(Uint32Array, features, `varmap['${names[m]}']`);
    for (let feature = 0; feature < featureCounts[m]; feature++) map[offset + feature] = feature + 1;
    offset += featureCounts[m];
    await writer.array(`varmap/${names[m]}`, { values: map, role: 'whole' });
  }
  writer.dict('varm');
  writer.dict('varp');

  writer.group('mod', { ...attributesOf(mod, context), 'mod-order': names });
  const { varModality } = changes;
  for (let m = 0; m < names.length; m++) {
    const uns = { values: changes.modalityUns[names[m]] ?? {}, cellucid: null, ...recordNamesWithin(changes, names[m]) };
    const { columns, held, written } = uns.groupings;
    const asStored = Object.keys(uns.values).length + columns.size + held.size + written.size + uns.tables.size === 0;
    await copyAnnData(groups[m], `mod/${names[m]}`, context, {
      nRows: modalities[m].nCells,
      obsChanges: await modalityColumns(obsOf(names[m]), modalities[m], nObs, readOptions),
      varChanges: names[m] === varModality ? changes.var : [],
      varAxis: changes.varAxis,
      uns: asStored ? null : uns,
    });
  }
}

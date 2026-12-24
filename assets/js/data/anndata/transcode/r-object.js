/**
 * The transcoder of R files: `.rds` (one object) and `.rda`/`.RData` (the
 * named objects `save()` writes). One pass over the file (`formats/rds`)
 * keeps what a Seurat object, a SingleCellExperiment or a matrix saved
 * alone shows, and the store is written from the parsed object (`seurat.js`,
 * `sce.js`, `r-bare-matrix.js`, `anndata-model.js`) into the transcode space
 * (`space.js`), kept for the tab's life (`session.js`).
 *
 * - An uncompressed file is not copied: its structure is read by ranges,
 *   and the store's large arrays are regions of the file itself (read in
 *   place, from this computer or a web host).
 * - A `save()` file with several single-cell objects, or a list of them
 *   (`list(ctrl = seu1, stim = seu2)`), keeps every one in the same pass;
 *   the person then picks one (`context.choose`), and a later choice in the
 *   same tab opens from what was kept.
 * - A matrix is offered only where the file holds no single-cell object: a
 *   dense one beside others is passed over as the file streams and read in
 *   a second pass when it is offered (`readLater`).
 * - An object with no cell embedding opens with an empty `obsm` (nothing
 *   drawn until one is computed). A Seurat v2 object, or one whose
 *   matrices live outside the file, is refused with what to do; an `.rds`
 *   holding neither an S4 object, a list nor a matrix (a data frame) from
 *   its first bytes.
 *
 * @module data/anndata/transcode/r-object
 */

import { INLINE_ELEMENTS, isUncompressed, readRFile, readRHead, savedObjects } from '../../../formats/rds/index.js';
import { BY_GENE_PASSES, LAYS_BY_GENE } from './entries.js';
import { hasClass, classesOf, namedItems } from './r-values.js';
import { isDroppedSeuratLayer, SEURAT_DROPPED_SLOTS, isSeurat, isSeuratV2, seuratModel } from './seurat.js';
import { ASSAYS_FIELD, isSingleCellExperiment, isSummarizedExperiment, sceModel } from './sce.js';
import { MATRIX_KIND, bareMatrixModel, isMatrix } from './r-bare-matrix.js';
import { writeModel } from './anndata-model.js';
import { RObjectRefusal } from './refusals.js';
import { transcodeOnce } from './session.js';
import { keptAbout } from './kept-format.js';
import { formatBytes, formatCountOf } from '../../../utils/format-units.js';

/** Slots whose long vectors are never needed (the short ones are: `misc$cellucid`). */
const SMALL_ONLY = new Set(['@misc', '@tools', '@metadata', '@int_metadata']);
/** Of these, an object's homes of `uns`: a gene table an apply wrote there is a long vector of numbers. */
const UNS_HOMES = new Set(['@misc', '@metadata']);
const DROPPED = new Set(SEURAT_DROPPED_SLOTS);

/**
 * The numeric payloads of a sparse matrix (`dgCMatrix`, a Seurat `Graph`).
 * Their `names` attribute is never read: arithmetic on `@x` in R (`rep()`
 * of a named `colSums()`) leaves one name per stored value on it, and
 * decoding those strings would take most of a pass (measured:
 * 23_decisions_partial_reading.md).
 */
const SPARSE_PAYLOADS = new Set(['@x', '@i', '@p']);

/**
 * Whether a vector longer than `INLINE_ELEMENTS` is passed over: every one in
 * a slot of `SMALL_ONLY`, but numbers in the object's own home of `uns`,
 * where they may be a gene table (its `dim` says so, after its payload; they
 * wait on the disk, and `r-uns.js` reads no other long entry). A table there
 * can be the longest thing a file holds: the molecules of a CosMx section in
 * `misc$transcriptCoords`, 14 million rows of text beside 96,000 cells.
 *
 * @param {string[]} path
 * @param {string} type
 */
function passesOverLong(path, type) {
  if (!path.some(segment => SMALL_ONLY.has(segment))) return false;
  const slot = path.find(segment => segment.startsWith('@'));
  return !UNS_HOMES.has(slot) || type === 'string' || SPARSE_PAYLOADS.has(path[path.length - 1]);
}

/**
 * What the pass keeps of a file (`formats/rds/parse.js` plan), named
 * `fileName` in its refusal.
 *
 * Seurat, SingleCellExperiment and SummarizedExperiment objects and sparse
 * matrices are all S4 objects, a dense matrix a numeric vector with
 * attributes, which an object's first word says; a list without a class may
 * hold any of them, so each of its elements is told of in its turn. An
 * `.rds` of anything else is refused from the file's first bytes (a count
 * data frame of hundreds of MB would otherwise be refused only after its
 * whole download), and such an object of a `save()` file or a list is passed
 * over as it streams, nothing of it kept.
 *
 * @param {string} fileName
 */
export function rObjectPlan(fileName) {
  return Object.freeze({
    drop: path => DROPPED.has(path[path.length - 1])
      || (path[path.length - 1] === '@names' && SPARSE_PAYLOADS.has(path[path.length - 2])),
    // A Seurat v5 assay's layers are a named list, whose names follow its
    // elements: `scale.data` is given back as soon as they arrive.
    dropByName: path => (path[path.length - 1] === '@layers' ? isDroppedSeuratLayer : null),
    // An earlier SummarizedExperiment keeps the assays as the field `data` of a
    // reference object, a variable of its environment.
    variables: path => (path[path.length - 1] === '@.xData' && path[path.length - 2] === '@assays' ? [ASSAYS_FIELD] : null),
    vector: (path, { type, length }) => (length > INLINE_ELEMENTS && passesOverLong(path, type) ? 'skip' : 'keep'),
    object: (path, item) => {
      if (item.s4) return 'read';
      // The whole of an `.rds`; beside other objects, read once it is offered.
      if (mayBeMatrix(item)) return path.length === 0 ? 'read' : 'later';
      if (item.type === 'list' && !item.classed && !inList(path)) return 'elements';
      if (path.length === 0) throw notSingleCellRefusal(fileName, [describeItem(item)], { early: true });
      return 'drop';
    },
  });
}

/** Whether an object may be a dense matrix, by its first word: a numeric vector with attributes and no class (an ALTREP's say nothing of them). */
function mayBeMatrix(item) {
  return !item.classed && (item.type === 'altrep' || (['integer', 'double', 'logical'].includes(item.type) && item.attributes));
}

/** Whether the object at `path` is an element of a list (a list in a list is not opened further). */
const inList = path => /^\[/.test(path[path.length - 1] ?? '');

/**
 * What an object is, from its first word alone (`itemFlagsOf`): its class,
 * if it has one, comes after its payload.
 *
 * @param {import('../../../formats/rds/parse.js').RdsItemFlags} item
 */
function describeItem(item) {
  const vectors = { integer: 'integer', double: 'numeric', logical: 'logical', complex: 'complex', raw: 'raw' };
  const classed = item.classed ? ' with a class' : '';
  if (item.type === 'list') return item.classed ? 'an R list with a class (a data frame, for one)' : 'an R list';
  if (vectors[item.type] !== undefined) return `an R ${vectors[item.type]} vector or matrix${classed}`;
  if (item.type === 'character') return `an R character vector${classed}`;
  if (item.type === 'closure') return 'an R function';
  return `an R ${item.type}${classed}`;
}

/**
 * The refusal of a file that holds no single-cell object Cellucid shows.
 * `early`: told from the file's first bytes, so nothing more of it was read.
 */
function notSingleCellRefusal(fileName, others, { reason = 'not-single-cell', early = false } = {}) {
  return new RObjectRefusal(
    `${fileName} holds ${others.length === 0 ? 'nothing' : others.join(', ')}, not a single-cell object or a matrix Cellucid can show. ` +
    'It opens Seurat (v3 and later), SingleCellExperiment and SummarizedExperiment objects, and matrices of genes × cells, ' +
    `saved with saveRDS() or save(), alone or in a list.${early ? ' Told from its first bytes: nothing more of it was read.' : ''}` +
    ' A data frame of counts opens as a matrix (in R: saveRDS(Matrix::Matrix(as.matrix(counts), sparse = TRUE), "counts.rds")).',
    { reason }
  );
}

/**
 * The parts of an object the pass dropped that held something
 * (`rObjectPlan`: `scale.data`, `commands`, projected loadings, …),
 * one note each, named by their R path and the bytes they took in the file.
 * An empty slot (an empty matrix or list) is not mentioned. A part read and
 * not shown (`unread`: a model's, as a reduction's loadings no record
 * names) is listed in its place too, by the bytes its values hold.
 *
 * @param {Object} node - A parsed single-cell object
 * @param {ReadonlySet<Object>} [unread]
 * @returns {string[]}
 */
export function passedOverNotes(node, unread = new Set()) {
  const notes = [];
  const seen = new Set();
  const walk = (value, where) => {
    if (value === null || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if (unread.has(value)) {
      const bytes = value.region?.byteLength ?? value.values?.byteLength ?? 0;
      if (bytes > 0) notes.push(`${where} (${formatBytes(bytes)}): Cellucid does not use it.`);
      return;
    }
    if (value.kind === 'skipped') {
      if (value.bytes !== undefined && !value.empty) {
        notes.push(`${where} (${formatBytes(value.bytes)}): Cellucid does not use it.`);
      }
      return;
    }
    for (const [name, slot] of Object.entries(value.attributes ?? {})) {
      if (name !== 'names' && name !== 'class' && name !== 'dim' && name !== 'dimnames') walk(slot, `${where}@${name}`);
    }
    if (value.kind === 'list') {
      for (const [index, entry] of namedItems(value).entries()) walk(entry.value, `${where}$${entry.name ?? `[[${index + 1}]]`}`);
    }
  };
  walk(node, '');
  // A slot of the object itself is named without its leading `@`.
  return notes.map(note => (note.startsWith('@') ? note.slice(1) : note));
}

/** What one top-level object is. */
function kindOf(node) {
  if (isSeurat(node)) return 'Seurat';
  if (isSeuratV2(node)) return 'Seurat v2';
  if (isSingleCellExperiment(node)) return 'SingleCellExperiment';
  if (isSummarizedExperiment(node)) return classesOf(node)[0] ?? 'SummarizedExperiment';
  if (isMatrix(node)) return MATRIX_KIND;
  return null;
}

/**
 * The objects a file holds, each with its name (null for an `.rds`'s one):
 * the elements of a list without a class (`rObjectPlan`) as objects of their
 * own, `ctrl` or `[[2]]` in a list saved alone, `samples$ctrl` in one saved
 * by name.
 */
function heldObjects(parsed) {
  const top = parsed.container === 'rda' ? savedObjects(parsed.root) : [{ name: null, value: parsed.root }];
  return top.flatMap(({ name, value }) => {
    if (value?.kind !== 'list' || classesOf(value).length > 0) return [{ name, value }];
    const seen = new Set();
    return namedItems(value).map((entry, index) => {
      const own = entry.name !== null && entry.name !== '' && !seen.has(entry.name) ? entry.name : null;
      seen.add(entry.name);
      const place = own ?? `[[${index + 1}]]`;
      if (name === null) return { name: place, value: entry.value };
      return { name: own === null ? `${name}${place}` : `${name}$${own}`, value: entry.value };
    });
  });
}

function describeOther(node) {
  // An object of a `save()` file passed over from its first word (`rObjectPlan`).
  if (node?.kind === 'skipped' && node.item !== undefined) return describeItem(node.item);
  if (node?.kind === 'list' && hasClass(node, 'data.frame')) return 'an R data frame';
  if (node?.kind === 'S4') return `an R ${classesOf(node)[0] ?? 'S4'} object`;
  if (node?.kind === 'list') return 'an R list';
  return `an R ${node?.kind ?? 'value'}`;
}

/** The model of one single-cell object (an empty `obsm` when it holds no reduction), refused when Cellucid cannot read it. */
async function modelOf(node, kind, context) {
  if (kind === 'Seurat v2') {
    throw new RObjectRefusal(
      'This is a Seurat v2 object (2017–2018), which Cellucid does not read. In R: seu <- SeuratObject::UpdateSeuratObject(seu), then saveRDS(seu, file).',
      { reason: 'old-version' }
    );
  }
  if (kind === MATRIX_KIND) return bareMatrixModel(node, context);
  return kind === 'Seurat' ? seuratModel(node, context) : sceModel(node, context);
}

/** The source file as a blob of the store (an uncompressed file's regions): its reader measures and counts its reads. */
function fileBlob(reader) {
  return { link: reader.link, read: (offset, length, options = {}) => reader.read(offset, length, options).then(bytes => bytes.slice()) };
}

/**
 * Transcode one R file into the store of the object it holds.
 *
 * @param {Object} source - `{file}`
 * @param {Object} context - `openDatasetStore`'s transcoder context:
 *   `{signal, activity, byteReaderOf, createActivity?, choose?, onStore?, expect?, memory?}`
 * @returns {Promise<{store: Object, name: string, link: Object, conversion: Object, object: Object}>}
 */
export async function transcodeRFile(source, context) {
  const { signal = null, byteReaderOf } = context;
  const file = source.file;
  if (file === undefined) throw new RObjectRefusal('An R object is one file (.rds, .rda or .RData), not a folder: open that file with Open… › File….', { reason: 'not-a-file' });
  const reader = byteReaderOf(file);
  const fileName = file.name ?? reader.name ?? 'This file';
  // The pass is an activity of its own when the caller can make one (what
  // the opening shows as its step); else it counts into the opening's.
  const own = context.createActivity?.({ kind: 'transcode', label: fileName }) ?? null;
  const activity = own ?? context.activity ?? null;
  activity?.expect?.(reader.size);
  /** The file's first bytes, read when they are first asked for, once: a store kept earlier opens without them. */
  let firstBytes = null;
  const headOf = () => { firstBytes ??= readRHead(reader, { signal, activity }); return firstBytes; };
  try {
    const result = await transcodeOnce({
      identity: reader.identity,
      fileName,
      about: keptAbout({ name: fileName, url: file.url ?? null, ...context.said }),
      bytes: reader.size,
      // An uncompressed file is read by its structure, its arrays in place.
      readsWhole: async () => !isUncompressed(await headOf()),
      link: reader.link,
      sourceBlobs: new Map([['file', fileBlob(reader)]]),
      context,
      build: async space => buildObjects(reader, fileName, space, { head: await headOf(), signal, activity }),
    });
    own?.finish();
    return result;
  } catch (error) {
    own?.finish(error);
    throw error;
  }
}

async function buildObjects(reader, fileName, space, { head, signal, activity }) {
  // An uncompressed file's arrays are read in place, never copied: its store
  // keeps the object's order of cells (`priority.js`).
  const ordered = !isUncompressed(head);
  const laying = ordered ? activity?.follow?.(reader.size, BY_GENE_PASSES, LAYS_BY_GENE) ?? null : null;
  const parsed = await readRFile(reader, { plan: rObjectPlan(fileName), sink: space.sink, signal, activity, head });
  activity?.arrived?.();
  const readRegion = region => (region.store === 'file'
    ? reader.read(region.offset, region.byteLength, { signal }).then(bytes => bytes.slice())
    : space.read(region));
  const modelContext = { space, readRegion, signal, ordered };
  const candidates = heldObjects(parsed).map(object => ({ ...object, kind: kindOf(object.value) }));
  // A matrix beside a single-cell object is one of its parts, or of another analysis: the object is what opens.
  const matrices = candidates.some(({ kind }) => kind !== null && kind !== MATRIX_KIND) ? [] : candidates.filter(({ kind }) => kind === MATRIX_KIND);
  await parsed.readLater(matrices.map(({ value }) => value));
  // The objects of a file share its passes evenly: what each holds is known only as it is written.
  const layingOne = laying === null ? null : { passed: share => laying.passed(share / candidates.length) };
  const objects = [];
  const others = [];
  let refusal = null;
  for (const { name, value, kind } of candidates) {
    if (kind === MATRIX_KIND && matrices.length === 0) continue;
    if (kind === null) {
      others.push(name === null ? describeOther(value) : `${name} (${describeOther(value)})`);
      continue;
    }
    let model;
    try {
      model = await modelOf(value, kind, modelContext);
    } catch (error) {
      if (!(error instanceof RObjectRefusal) || candidates.length === 1) throw error;
      refusal ??= error;
      others.push(`${name} (${kind}: ${error.message})`);
      continue;
    }
    model.notes.push(...passedOverNotes(value, model.unread));
    const written = await writeModel(model, space, { ...modelContext, laying: layingOne });
    const label = `${name ?? fileName} (${model.kind}, ${formatCountOf(written.nObs, 'cell')})`;
    objects.push({ name: name ?? '', label, kind: model.kind, version: model.version, notes: model.notes, ...(model.readAs === undefined ? {} : { readAs: model.readAs }), written });
  }
  laying?.end();
  if (objects.length === 0) {
    if (refusal !== null && others.length === 1) throw refusal;
    throw notSingleCellRefusal(fileName, others, { reason: refusal?.reason ?? 'not-single-cell' });
  }
  return objects;
}

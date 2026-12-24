/**
 * Adding to a Zarr folder of this computer in place: the elements a save
 * writes are written into the folder the dataset was opened from, through
 * its `FileSystemDirectoryHandle`, in the folder's own Zarr format (2 or 3)
 * and only with consolidated metadata where the folder has it. Nothing the
 * folder holds of its own is touched: the only files rewritten are the
 * documents that list what it holds (the consolidated metadata, a frame's
 * `column-order`) and Cellucid's records in `uns['cellucid']`; removals
 * touch only elements an earlier save into the folder wrote.
 *
 * **What it writes.** `writeInPlace(source, folder, save, …)`: each element
 * of `save.write` as a copy of the dataset writes it (`copy.js`
 * `writeAnnDataElements`: a mounted computed element from the presented
 * root, or a column or `uns` value `save.changes` gives), each marked twice
 * with the id the save names it by: the attribute `cellucid-in-place` on
 * the element (`IN_PLACE_ATTRIBUTE`; anndata ignores attributes it does not
 * know, and any other writer that rewrites the element writes its
 * attributes anew, so the mark goes with it) and its entry `{key, id}` in
 * `uns['cellucid']['in_place']` (`IN_PLACE_RECORD`, JSON text, one entry an
 * element an in-place save wrote that the folder holds). An element is
 * replaced (`save.replace`) or removed (`save.remove`) only when both marks
 * name it with the id the save expects: an element another writer has since
 * rewritten is the folder's own, and never touched.
 *
 * **The order, which is all that keeps the folder whole.** A Zarr reader
 * reads a missing chunk as the fill value (the app's refuses one of an array
 * that says all are stored, as every array written here does,
 * `formats/zarr/every-chunk.js`), and a reader with consolidated
 * metadata sees only the nodes it lists (anndata, zarr-python, and the app,
 * `formats/zarr/open.js`); no browser moves a folder (a directory handle has
 * no `move()`), so nothing is staged. Every file rewritten, and every new
 * document, is written beside its name and moved there (`folder-writer.js`
 * `replace`), so it holds its old bytes or its new ones and a document never
 * appears empty (a file is made before its bytes are written). The stages,
 * each recorded in the journal (`IN_PLACE_JOURNAL`, a dot-file no Zarr
 * reader takes for a node) before it starts:
 *
 * 1. `hide`: each element to replace or remove leaves the consolidated
 *    metadata, then its frame's `column-order`, then its own documents (so
 *    no listing sees it), then its folder.
 * 2. `write`: each new element under its final name, every chunk, then the
 *    documents of its arrays and groups, recorded in the journal before the
 *    first is written, innermost first (a group after its members), so a
 *    listed folder shows no node before what it holds.
 * 3. `show`: each frame's `column-order` with its new columns, then the
 *    consolidated metadata with every new node, keys in path order (a key
 *    out of order splits its parent's run in zarr-python's reading, and the
 *    folder does not open). This move is the save's commit.
 * 4. `records`: Cellucid's records in `uns['cellucid']` that the folder
 *    held already, each rewritten whole: file by file where its documents
 *    stay as they are, else hidden and written again as in 1–3. A record the
 *    folder did not hold is written in 2 and shown in 3.
 * 5. The journal removed.
 *
 * What holds between any two operations, for a reader of the consolidated
 * metadata: a save that only adds, stopped before its commit, leaves the
 * folder as it was read; after it, every new element whole, each record its
 * old or its new value, whole (one whose documents change is absent while
 * it is written again); a save that replaces leaves each element whole as
 * before, whole as after, or absent, never mixed. Records are no element's
 * to make atomic with the commit: Zarr keeps a value in its chunk file,
 * which a reader reads at once, and no order makes two files one. A folder
 * without consolidated metadata has no commit: a reader that lists it sees
 * each node as its documents land, every array whole.
 *
 * **Recovery.** A save that finds a journal first finishes the save it
 * records: stopped before its commit, what it added is removed and what it
 * hid is shown again where nothing of it was removed yet, else removed (a
 * replace cannot be undone without its old bytes); after
 * its commit, its frames, consolidated metadata and records are written as
 * the journal says. Only a folder as the save could have left it is
 * finished: another program may have written into it since, and the
 * journal's lists are the save's, not the folder's now. So every document
 * the recovery rewrites must be in a state the save leaves it in (a frame's
 * `column-order` as read, hidden or shown; each record's old or new bytes;
 * every document the save wrote as it wrote it), and every path it removes
 * must hold only the save's documents, as the journal records them; else
 * nothing is written, and the journal stays for the person to remove. If
 * the recovery wrote a file (or undid what a listed folder showed), what it
 * changed is handed over (`onRecovered`), as for a save undone, and the save
 * stops there: it was planned on the folder before the finish (what is the
 * folder's own, what an earlier save wrote), so it is planned again on the
 * folder as it is now, with no reopen; else it goes on. A save that fails or is cancelled finishes itself the
 * same way at once, where it can. A cancel is taken until the journal
 * records the commit's stage (`show`): from there every way on finishes the
 * save, so a cancel after it is not taken, and the save resolves whole; a
 * failure there, once the recovery finished the save, resolves it whole
 * too. A save undone fails, and what its undoing changed of the folder
 * (the documents rewritten, what it hid and removed) is handed over first
 * (`onRecovered`), so whoever reads the folder takes it as after a save and
 * the next save finds the folder as read. An empty journal (made, never
 * written) records nothing done.
 *
 * Every path a save makes is absent from the disk when it is planned: a
 * group the folder holds without listing it (written after its metadata was
 * consolidated) is the folder's own, and one made since it was read
 * (another tab's save into a folder without consolidated metadata) makes
 * the folder changed; the save is refused either way.
 *
 * One save at a time per folder across this origin's tabs: a lock named by
 * the digest of the folder as read (`navigator.locks`; two tabs that read
 * the folder alike take the same lock, and one that read it otherwise finds
 * it changed).
 *
 * @module data/anndata/write/in-place
 */

import { ZarrStoreWriter } from '../../../formats/zarr/writer.js';
import { REPLACING_SUFFIX, folderStoreWriter } from '../../../formats/zarr/stores/folder-writer.js';
import { jsonBytes } from '../../../formats/zarr/format-v2.js';
import { v3ConsolidatedEntry } from '../../../formats/zarr/format-v3.js';
import { parseJson } from '../../../formats/zarr/json.js';
import { wholeBytes, wholeText } from '../../../formats/io/whole-bytes.js';
import { ReadyElementWriter } from './ready-writer.js';
import { IN_PLACE_ATTRIBUTE, prepareAnnDataElements, writeAnnDataElements } from './copy.js';
import { ELEMENT_SLOTS, elementAtPath, elementGroupPath, elementPath } from '../element-slots.js';
import { elementOfKey, recordEntries } from '../cellucid-records.js';
import { isGroup } from '../../../formats/store.js';
import { sha256Hex } from '../../../utils/sha256.js';
import { throwIfAborted } from '../../../utils/abort.js';
import { createOpaqueId } from '../../../utils/opaque-id.js';
import { base64OfBytes, bytesOfBase64 } from '../../../utils/byte-text.js';
import { isObjectRecord } from '../../../utils/exact-record.js';

/** The journal of a save into a folder, at the store's root: a dot-file, which no Zarr reader takes for a node. */
export const IN_PLACE_JOURNAL = '.cellucid-in-place.json';
/** The key of `uns['cellucid']` that records the elements in-place saves wrote and the folder holds. */
export const IN_PLACE_RECORD = 'in_place';
/** The journal's format, by which a save knows one it can finish. */
const JOURNAL_FORMAT = 'cellucid-in-place';
const JOURNAL_VERSION = 1;
/** The stages of a save, in order: one stopped in the first two is undone, one in the last two finished. */
const STAGES = Object.freeze(['hide', 'write', 'show', 'records']);
/** Whether the journal records the save's commit (`show`) or a stage after it: from there it is finished, never undone. */
const pastCommit = journal => STAGES.indexOf(journal.stage) > STAGES.indexOf('write');
/** Why a folder that changed since it was read is not written into. */
const CHANGED = 'The folder changed since it was opened; open it again to save into it.';
/** Why a save that finished an interrupted one stops there (the reader took the finish in, `onRecovered`). */
const FINISHED = 'A save into this folder had been interrupted; it is finished now, and the dataset shows the folder as it is. Save again to write this one.';

/**
 * A save that stops before it writes, with why as a key (`code`) beside
 * the words: another tab is saving into the folder (`folder-save-elsewhere`), the
 * folder changed since it was read (`folder-changed`), it holds a path the
 * save would make though it does not list it (`folder-holds-unlisted`),
 * this save finished an interrupted one there (`folder-save-finished`; when the
 * open dataset could not take what that changed, `save-folder-open-again`), the
 * folder changed after a save into it was interrupted, so that save is not
 * finished (`folder-changed-since-interrupted`), or the journal of an interrupted save is
 * one this Cellucid cannot read (`folder-journal-unreadable`) or of a save in
 * another Zarr format (`folder-journal-other-format`); or a save asked for what it never does:
 * to replace or remove an element that is the folder's own (`folder-element-own`),
 * to write a new element at a path the folder holds (`folder-element-there`),
 * to replace an element by one the dataset does not present
 * (`REPLACEMENT_NOT_PRESENTED`), or to add a column to a frame the folder
 * has not (`NO_FRAME`).
 *
 * @param {'folder-save-elsewhere'|'folder-changed'|'folder-holds-unlisted'|'folder-save-finished'|'save-folder-open-again'|'folder-changed-since-interrupted'|'folder-journal-unreadable'|'folder-journal-other-format'|'folder-element-own'|'folder-element-there'|'REPLACEMENT_NOT_PRESENTED'|'NO_FRAME'} code
 * @param {string} words
 */
const stopped = (code, words) => Object.assign(new Error(words), { code });

// ---------------------------------------------------------------------------
// The marks.

/**
 * An element's key in `uns['cellucid']['in_place']`: `slot/key`, a
 * modality's `<modality>:slot/key`.
 *
 * @param {{slot: string, key: string, modality?: string|null}} element
 * @returns {string}
 */
export function inPlaceKey({ slot, key, modality = null }) {
  return `${modality === null ? '' : `${modality}:`}${slot}/${key}`;
}

/**
 * The entries of an `in_place` record as stored (JSON text, or a one-item
 * list of it): each `{key, id}`, both text. A record that is no such list
 * names nothing, so nothing in the folder is taken for an earlier save's.
 *
 * @param {unknown} value
 * @returns {Array<{key: string, id: string}>}
 */
export function inPlaceEntries(value) {
  return recordEntries(value).flatMap(entry => (isObjectRecord(entry) && typeof entry.key === 'string' && typeof entry.id === 'string'
    ? [{ key: entry.key, id: entry.id }]
    : []));
}

/**
 * Whether an element of the folder is one an earlier save into it wrote and
 * no other writer rewrote since: both marks name it with one id (its
 * attribute `IN_PLACE_ATTRIBUTE` among `attributes`, and the `in_place`
 * record as stored). Only such an element is replaced or removed by a save,
 * and only such an element has a result presented in its place before one
 * replaces it (`reader/mounted.js`).
 *
 * @param {unknown} record - `uns['cellucid']['in_place']` as stored
 * @param {{slot: string, key: string, modality?: string|null}} element
 * @param {Readonly<Object>|null|undefined} attributes - The element's attributes as the folder holds them
 * @returns {boolean}
 */
export function writtenInPlace(record, element, attributes) {
  const id = attributes?.[IN_PLACE_ATTRIBUTE];
  if (typeof id !== 'string' || id === '') return false;
  const key = inPlaceKey(element);
  return inPlaceEntries(record).some(entry => entry.key === key && entry.id === id);
}

/**
 * Whether a stored element is one a writer of Cellucid made from a computed
 * result: an earlier save into the folder wrote it (`writtenInPlace`, both
 * marks), or a copy of the dataset or a package's apply recorded it among
 * the computed results it wrote (`uns['cellucid']['computed']`, an entry's
 * `keys`). A result the page shows is presented in the place of such an
 * element (`reader/mounted.js`), as the apply plan reads that element as an
 * earlier apply's, never as the dataset's own (`app/history/exports/anndata-copy.js`
 * `decideComputed`); every other stored element keeps its key.
 *
 * @param {Object|null} cellucid - `uns['cellucid']` as opening read it
 * @param {{slot: string, key: string, modality?: string|null}} element
 * @param {Readonly<Object>|null|undefined} attributes - The element's attributes as the file holds them
 * @returns {boolean}
 */
export function writtenByCellucid(cellucid, element, attributes) {
  if (writtenInPlace(cellucid?.[IN_PLACE_RECORD] ?? null, element, attributes)) return true;
  const key = inPlaceKey(element);
  return recordEntries(cellucid?.computed)
    .some(entry => isObjectRecord(entry) && Array.isArray(entry.keys) && entry.keys.includes(key));
}

/** The record's text: entries by key, one an element. */
function inPlaceText(entries) {
  return JSON.stringify([...entries].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)));
}

// ---------------------------------------------------------------------------
// A folder's documents, by Zarr format.

const keyOf = (path, name) => (path === '' ? name : `${path}/${name}`);
const parentOf = path => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const within = (path, of) => path === of || path.startsWith(`${of}/`);
/** Keys in path order (by UTF-16 code unit), as zarr-python groups a parent's members. */
const pathOrder = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * What a save reads and rewrites of a folder's documents, per format. The
 * consolidated metadata is handled as entries by an entry key: a document's
 * key in Zarr v2 (`.zmetadata`'s `metadata`), a node's path in Zarr v3 (the
 * root `zarr.json`'s `consolidated_metadata`).
 */
const FOLDER_FORMATS = Object.freeze({
  2: Object.freeze({
    version: 2,
    /** The documents a node at `path` may have; the first two declare it. */
    nodeKeys: path => [keyOf(path, '.zgroup'), keyOf(path, '.zarray'), keyOf(path, '.zattrs')],
    attributesKey: path => keyOf(path, '.zattrs'),
    attributesOf: document => document ?? {},
    withAttributes: (_document, attrs) => attrs,
    consolidatedKey: '.zmetadata',
    isConsolidated: (read, _root) => read.has('.zmetadata'),
    entriesOf: consolidated => new Map(Object.entries(consolidated.metadata ?? {})),
    withEntries: (consolidated, entries) => ({ ...consolidated, metadata: Object.fromEntries([...entries].sort(([a], [b]) => pathOrder(a, b))) }),
    /** The entry key of a node's document, and the node it belongs to. */
    entryOf: (key, document) => [key, document],
    nodeOfEntry: key => parentOf(key),
    attributesEntry: path => keyOf(path, '.zattrs'),
    entryAttributes: (entry, attrs) => attrs,
  }),
  3: Object.freeze({
    version: 3,
    nodeKeys: path => [keyOf(path, 'zarr.json')],
    attributesKey: path => keyOf(path, 'zarr.json'),
    attributesOf: document => document?.attributes ?? {},
    withAttributes: (document, attrs) => ({ ...document, attributes: attrs }),
    consolidatedKey: 'zarr.json',
    isConsolidated: (_read, root) => root?.consolidated_metadata != null,
    entriesOf: consolidated => new Map(Object.entries(consolidated.consolidated_metadata?.metadata ?? {})),
    withEntries: (consolidated, entries) => ({
      ...consolidated,
      consolidated_metadata: { ...consolidated.consolidated_metadata, metadata: Object.fromEntries([...entries].sort(([a], [b]) => pathOrder(a, b))) },
    }),
    entryOf: (key, document) => [parentOf(key), v3ConsolidatedEntry(document)],
    nodeOfEntry: key => key,
    attributesEntry: path => path,
    entryAttributes: (entry, attrs) => ({ ...entry, attributes: attrs }),
  }),
});

/** The documents' keys that declare a node at `path` (the format's first: a group's, then an array's). */
const declaringKeys = (format, path) => (format.version === 2 ? format.nodeKeys(path).slice(0, 2) : format.nodeKeys(path));

/** The indent a JSON text was written with (0 when it holds no line break before a key). */
function indentOf(text) {
  const match = /\n( +)["}\]]/.exec(text);
  return match === null ? 0 : match[1].length;
}

/** A document's text and value as the folder holds it now, or null. */
async function documentOf(store, key) {
  const file = await store.file(key);
  if (file === null) return null;
  const text = await wholeText(file);
  return { file, text, value: parseJson(text, key), indent: indentOf(text) };
}

/** Whether anything (a file or a folder) is at `path` below `root`. */
async function entryExists(root, path) {
  const names = path.split('/');
  let folder = root;
  for (let index = 0; index < names.length; index++) {
    const name = names[index];
    try {
      folder = await folder.getDirectoryHandle(name);
    } catch (error) {
      if (error?.name === 'TypeMismatchError') return true;
      if (error?.name !== 'NotFoundError') throw error;
      if (index < names.length - 1) return false;
      try {
        await folder.getFileHandle(name);
        return true;
      } catch (fileError) {
        if (fileError?.name === 'NotFoundError' || fileError?.name === 'TypeMismatchError') return fileError?.name === 'TypeMismatchError';
        throw fileError;
      }
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// The element layer, its elements marked.

/**
 * The Cellucid-ready element layer over a store written into the folder,
 * each element of `marks` (by path) marked with its id
 * (`IN_PLACE_ATTRIBUTE`) where it is declared.
 */
class FolderElementWriter extends ReadyElementWriter {
  /**
   * @param {ZarrStoreWriter} store
   * @param {Map<string, string>} marks
   */
  constructor(store, marks) {
    super(store);
    this.marks = marks;
  }

  /** @private */
  _marked(path, attrs) {
    return this.marks.has(path) ? { ...attrs, [IN_PLACE_ATTRIBUTE]: this.marks.get(path) } : attrs;
  }

  group(path, attrs = {}) {
    super.group(path, this._marked(path, attrs));
  }

  stream(path, options) {
    return super.stream(path, { ...options, attrs: this._marked(path, options.attrs ?? {}) });
  }
}

/**
 * The files a record of `uns['cellucid']` is written as (its value in the
 * Cellucid-ready layout, `unsValue`), by key below the store root, made in
 * memory: a record is a few kilobytes of text.
 */
async function recordFiles(path, value, version, indent) {
  const files = new Map();
  const store = new ZarrStoreWriter({ put: async (key, bytes) => { files.set(key, bytes); } }, { format: version, consolidated: false, indent });
  await new ReadyElementWriter(store).unsValue(path, value);
  const { documents } = await store.finish();
  return { files, documents };
}


// ---------------------------------------------------------------------------
// Saving.

/**
 * @typedef {Object} InPlaceElement
 * @property {string} slot - A slot of `element-slots.js`
 * @property {string} key
 * @property {string|null} [modality]
 * @property {string} id - The id its marks name: the result's or the column's
 */

/**
 * @typedef {Object} InPlaceSave
 * @property {InPlaceElement[]} write - The elements written, each with the id it is marked by: a
 *   mounted computed element, or a column or `uns` value `changes` gives
 * @property {InPlaceElement[]} [replace] - Of `write`, those written over an element an earlier save into the
 *   folder wrote, each with the id both marks name now
 * @property {InPlaceElement[]} [remove] - Elements an earlier save into the folder wrote, removed, each with the
 *   id both marks name now
 * @property {import('./copy.js').CopyChanges} [changes] - The columns and `uns` values written, and Cellucid's
 *   records (`cellucid`), as a copy's; no rename, no `uns` key removed (a removal is `remove`'s), and never
 *   `in_place`, which the save keeps itself
 */

/**
 * @typedef {Object} InPlaceResult
 * @property {Array<{slot: string, key: string, modality: string|null}>} written - The elements written
 * @property {Array<{slot: string, key: string, modality: string|null}>} replaced - Of those, the ones replaced
 * @property {Array<{slot: string, key: string, modality: string|null}>} removed - The elements removed
 * @property {Map<string, File>} files - Every file written or rewritten, by key below the store root, as it is now
 * @property {string[]} gone - Every path removed (an element's folder, a record's; and, when an interrupted save
 *   was finished first, its journal and what it undid), below the store root
 * @property {Array<{key: string, id: string}>} inPlace - The `in_place` record as written
 * @property {boolean} finishedEarlier - Whether an interrupted save was finished first
 * @property {string[]} notes - What was not written as it is, and why
 */

/**
 * @typedef {Object} InPlaceChanges - What a recovery changed of the folder (`writeInPlace`'s `onRecovered`): a save
 *   undone, or an interrupted one finished first; in the shape a save's result says it (`InPlaceResult`), so a
 *   reader takes either alike
 * @property {Array<{slot: string, key: string, modality: string|null}>} written - None: what an undone save wrote is
 *   gone, and what a finished one wrote the folder presented as its own already
 * @property {Array<{slot: string, key: string, modality: string|null}>} replaced - None
 * @property {Array<{slot: string, key: string, modality: string|null}>} removed - The elements the save hid that are
 *   gone (one whose removal began cannot be shown again)
 * @property {Map<string, File>} files - Every file the save or its undoing rewrote that is there, by key below the
 *   store root, as it is now
 * @property {string[]} gone - Every path removed, below the store root
 */

/**
 * Write a save into the Zarr folder at `folder`.
 *
 * @param {Object} source - The store root as the reader presents it (`AnnDataReader.storedRoot`): the folder's
 *   elements and the mounted ones
 * @param {FileSystemDirectoryHandle} folder - The store's root folder, granted read and write
 * @param {InPlaceSave} save
 * @param {{read: Map<string, {size: number, lastModified: number}>, zarrFormat: 2|3,
 *   locks?: {request: Function}|null, encode?: Function, inFlight?: number, readOptions?: Object,
 *   budgetBytes?: number, slabBytes?: number, onProgress?: Function|null,
 *   onRecovered?: ((changes: InPlaceChanges) => Promise<void>|void)|null}} options
 *   `read`: every file of the folder as the reader read it (its `File`, or its size and time), by key below the
 *   store root; `zarrFormat`: the folder's; `locks`: a lock manager (`navigator.locks`); `encode`, `inFlight`,
 *   `budgetBytes`, `slabBytes`, `readOptions`, `onProgress`: as a copy's (`copy.js`); `onRecovered`: told, before
 *   the save fails, what undoing it changed of the folder, where that changed anything, or what finishing an
 *   interrupted save changed, before the save stops for it (`folder-save-finished`) (awaited, under the folder's lock;
 *   what it throws is passed over: the save's failure is what is thrown)
 * @returns {Promise<InPlaceResult>}
 */
export async function writeInPlace(source, folder, save, {
  read,
  zarrFormat,
  locks = globalThis.navigator?.locks ?? null,
  encode = undefined,
  inFlight = 1,
  readOptions = {},
  budgetBytes = undefined,
  slabBytes = undefined,
  onProgress = null,
  onRecovered = null,
}) {
  if (!isGroup(source)) throw new TypeError('A save into a folder writes from a store root group.');
  if (!(read instanceof Map)) throw new TypeError('A save into a folder is checked against the files the reader read.');
  const format = FOLDER_FORMATS[zarrFormat];
  if (format === undefined) throw new TypeError(`Zarr format ${zarrFormat} is not one a save into a folder writes (2 or 3).`);
  if (locks === null || typeof locks?.request !== 'function') {
    throw new TypeError('This browser cannot hold a folder for one save at a time, which saving into it needs.');
  }
  const store = folderStoreWriter(folder);
  const signal = readOptions.signal ?? null;
  throwIfAborted(signal);
  const request = requireSave(save);
  const lockName = `cellucid-in-place:${await folderDigest(read)}`;
  return locks.request(lockName, { ifAvailable: true }, async lock => {
    if (lock === null) throw stopped('folder-save-elsewhere', 'Another tab is saving into this folder; save again once it is done.');
    const context = { store, folder, format, read, signal, readOptions };
    const finished = await finishInterrupted(context, onRecovered);
    const planned = await planSave(source, context, request);
    const written = new Map();
    const gone = [];
    const journal = {
      cellucid: JOURNAL_FORMAT,
      version: JOURNAL_VERSION,
      token: createOpaqueId(),
      zarr_format: format.version,
      consolidated: planned.consolidated,
      stage: null,
      add: planned.add,
      hide: planned.hide.map(entry => entry.path),
      listed: planned.listed,
      frames: planned.frames,
      rewrites: [],
      documents: null,
      records: null,
    };
    /** What the save says it did, once it knows (`runSave`): before its commit. */
    const outcome = { result: null };
    try {
      await runSave(context, request, planned, journal, { written, gone, outcome, encode, inFlight, budgetBytes, slabBytes, onProgress });
    } catch (error) {
      // Finished at once where it can be: stopped before its commit, undone; after it, its records written.
      const recovered = journal.stage === null ? null : await recover(context, journal).catch(() => null);
      // Past its commit, recovered, the folder holds the save whole: it resolves, as a cancel there does.
      if (recovered !== null && pastCommit(journal)) {
        return { ...outcome.result, files: await filesNow(store, [...written.keys(), ...recovered.rewritten]), gone: [...finished.gone, ...gone], finishedEarlier: finished.earlier };
      }
      // Undone: what the save and its undoing changed, for whoever reads the folder (a recovery refused leaves the
      // journal and the folder as the save left it, for the next save to finish).
      if (recovered !== null && onRecovered !== null) {
        const changes = {
          written: [],
          replaced: [],
          removed: planned.hide.filter(entry => recovered.hidden.includes(entry.path)).map(({ element }) => ({ slot: element.slot, key: element.key, modality: element.modality ?? null })),
          // What the save rewrote before it failed (the lists it hid elements from) and what undoing it rewrote.
          files: await filesNow(store, [...written.keys(), ...recovered.rewritten]),
          gone: [...finished.gone, ...gone, ...recovered.undone],
        };
        if (changes.files.size > 0 || changes.gone.length > 0) await Promise.resolve().then(() => onRecovered(changes)).catch(() => {});
      }
      throw error;
    }
    return { ...outcome.result, files: await filesNow(store, written.keys()), gone: [...finished.gone, ...gone], finishedEarlier: finished.earlier };
  });
}

/** The files at `keys` as the folder holds them now, by key; a key no file is at any more is left out. */
async function filesNow(store, keys) {
  const files = new Map();
  await Promise.all([...new Set(keys)].map(async key => {
    const file = await store.file(key);
    if (file !== null) files.set(key, file);
  }));
  return files;
}

/**
 * Remove the record of an interrupted save from the Zarr folder at
 * `folder` (`IN_PLACE_JOURNAL`), under the folder's lock as a save holds
 * it: the person's answer once that save cannot be finished
 * (`folder-changed-since-interrupted`), so the next save writes into the folder as it is
 * now. Nothing else of the folder is touched.
 *
 * @param {FileSystemDirectoryHandle} folder - The store's root folder, granted read and write
 * @param {{read: Map<string, {size: number, lastModified: number}>, locks?: {request: Function}|null}} options
 *   `read`: every file of the folder as the reader read it, as `writeInPlace`'s
 * @returns {Promise<boolean>} Whether the folder held one
 */
export async function removeInterruptedRecord(folder, { read, locks = globalThis.navigator?.locks ?? null }) {
  if (!(read instanceof Map)) throw new TypeError('The record is removed from the folder as the reader read it.');
  if (locks === null || typeof locks?.request !== 'function') {
    throw new TypeError('This browser cannot hold a folder for one save at a time, which saving into it needs.');
  }
  const store = folderStoreWriter(folder);
  return locks.request(`cellucid-in-place:${await folderDigest(read)}`, { ifAvailable: true }, async lock => {
    if (lock === null) throw stopped('folder-save-elsewhere', 'Another tab is saving into this folder; try again once it is done.');
    await store.remove(IN_PLACE_JOURNAL + REPLACING_SUFFIX);
    if (await store.file(IN_PLACE_JOURNAL) === null) return false;
    await store.remove(IN_PLACE_JOURNAL);
    return true;
  });
}

/** The save checked as a request: its lists, ids and changes, before the folder is read. */
function requireSave(save) {
  if (save === null || typeof save !== 'object') throw new TypeError('A save into a folder is {write, replace, remove, changes}.');
  const list = (name, items) => {
    if (items === undefined) return [];
    if (!Array.isArray(items)) throw new TypeError(`The save's ${name} is a list of elements.`);
    return items.map(item => {
      if (item === null || typeof item !== 'object' || typeof item.key !== 'string' || typeof item.id !== 'string' || item.id === '') {
        throw new TypeError(`An element the save's ${name} names is {slot, key, modality, id}, its id text.`);
      }
      const element = { slot: item.slot, key: item.key, modality: item.modality ?? null, id: item.id };
      elementPath(element);
      return element;
    });
  };
  const write = list('write', save.write);
  const replace = list('replace', save.replace);
  const remove = list('remove', save.remove);
  const changes = save.changes ?? {};
  if (changes.cellucid != null && Object.hasOwn(changes.cellucid, IN_PLACE_RECORD)) {
    throw new TypeError(`uns['cellucid']['${IN_PLACE_RECORD}'] is the save's own record: it is never a change.`);
  }
  const keys = new Set(write.map(inPlaceKey));
  if (keys.size !== write.length) throw new TypeError('An element is written twice by the save.');
  for (const element of replace) {
    if (!keys.has(inPlaceKey(element))) throw new TypeError(`${elementPath(element)} is replaced, so the save writes it.`);
  }
  for (const element of remove) {
    if (keys.has(inPlaceKey(element))) throw new TypeError(`${elementPath(element)} is both written and removed by the save.`);
  }
  if (new Set(remove.map(inPlaceKey)).size !== remove.length) throw new TypeError('An element is removed twice by the save.');
  if (new Set(replace.map(inPlaceKey)).size !== replace.length) throw new TypeError('An element is replaced twice by the save.');
  return { write, replace, remove, changes };
}

/** The digest of the folder as read: every file's name, size and time. */
async function folderDigest(read) {
  const lines = [...read].sort(([a], [b]) => pathOrder(a, b)).map(([key, file]) => `${key}\t${file.size}\t${file.lastModified}`);
  return sha256Hex(new TextEncoder().encode(lines.join('\n')));
}

/** Whether a file of the folder is as the reader read it. */
function asRead(read, key, file) {
  const was = read.get(key);
  return was !== undefined && file !== null && file.size === was.size && file.lastModified === was.lastModified;
}

/**
 * What the save does to this folder, read and checked before a byte is
 * written: the folder as the reader read it (every document rewritten and
 * every element replaced or removed, by size and time; every path made
 * absent), the changes (`prepareAnnDataElements`), the marks, each frame's
 * `column-order` while hidden and after, and how each of Cellucid's
 * records goes in.
 */
async function planSave(source, context, request) {
  const { store, folder, format, read, readOptions } = context;
  /**
   * The folder is not as read (`stopped`), after what of it is not, where that is said: another program's change (a
   * finish first that wrote anything stopped the save before, `finishInterrupted`).
   */
  const changed = (what = '') => stopped('folder-changed', `${what}${CHANGED}`);
  const checked = async key => {
    const document = await documentOf(store, key);
    if (document === null || !asRead(read, key, document.file)) throw changed();
    return document;
  };
  const rootKey = declaringKeys(format, '').find(key => read.has(key));
  if (rootKey === undefined) throw changed();
  const root = await checked(rootKey);
  const consolidated = format.isConsolidated(read, root.value);
  const consolidatedDocument = consolidated ? (format.version === 3 ? root : await checked(format.consolidatedKey)) : null;
  // What the reader presents: the nodes the consolidated metadata lists, else the folder's listing.
  const presented = consolidatedDocument === null ? null : new Set([...format.entriesOf(consolidatedDocument.value).keys()].map(format.nodeOfEntry));
  const holds = path => (path === '' || (presented === null
    ? declaringKeys(format, path).some(key => read.has(key))
    : presented.has(path)));

  // The changes and the elements, read and checked whole before anything is written.
  const prepared = await prepareAnnDataElements(source, { elements: request.write, changes: request.changes, readOptions });

  // The marks as the folder holds them: the record (its files checked below) and each element's attribute.
  const recorded = inPlaceEntries(prepared.sourceCellucid?.[IN_PLACE_RECORD] ?? null);
  const markOf = new Map(recorded.map(entry => [entry.key, entry.id]));
  const hide = [];
  const removedKeys = new Set(request.remove.map(inPlaceKey));
  for (const element of [...request.replace, ...request.remove]) {
    const why = removedKeys.has(inPlaceKey(element)) ? 'removed' : 'replaced';
    const path = elementPath(element);
    const key = inPlaceKey(element);
    if (!holds(path)) throw changed(`${path} is not in the folder to be ${why}. `);
    const attributes = await checked(format.attributesKey(path));
    for (const other of format.nodeKeys(path)) if (read.has(other)) await checked(other);
    const mark = format.attributesOf(attributes.value)[IN_PLACE_ATTRIBUTE];
    if (markOf.get(key) !== element.id || mark !== element.id) {
      throw stopped('folder-element-own', `${path} is the folder's own (no earlier save into it wrote it as this one names it, or another program rewrote it since), so it is never ${why}; a copy can.`);
    }
    // What replaces it is presented in its place (a mounted result), or a change gives it: never the folder's
    // own element read back, whose files are gone once it is hidden.
    if (why === 'replaced' && !prepared.given.has(path) && source.get(path)?.attrs?.[IN_PLACE_ATTRIBUTE] !== undefined) {
      throw stopped('REPLACEMENT_NOT_PRESENTED', `What replaces ${path} is not presented: the dataset shows the folder's own ${path} there.`);
    }
    hide.push({ element, path, key, removed: why === 'removed', frame: ELEMENT_SLOTS[element.slot].form === 'column' ? elementGroupPath(element) : null });
  }

  // Every element written: a new path, or one hidden first; in a frame that exists, below groups that exist or
  // are made (a dict of elements; `uns` and `uns['cellucid']` themselves).
  const replaced = new Set(request.replace.map(inPlaceKey));
  const add = [];
  const madeGroups = new Set();
  const frames = new Map();
  const frameOf = async path => {
    if (!frames.has(path)) {
      if (!holds(path)) throw stopped('NO_FRAME', `The folder has no ${path} frame to add a column to.`);
      const document = await checked(format.attributesKey(path));
      const attrs = format.attributesOf(document.value);
      const order = Array.isArray(attrs['column-order']) ? attrs['column-order'].map(String) : [];
      frames.set(path, { order, hidden: new Set(), removed: new Set(), shown: [] });
    }
    return frames.get(path);
  };
  // A path the save makes that is on disk though the folder does not present it: the folder's own where the reader
  // read files there (written after its metadata was consolidated, or a group with no declaring document), else
  // made since it was read (another tab's save into it, another program). Neither is written over.
  const refuseHeld = path => {
    if ([...read.keys()].some(key => within(key, path))) {
      throw stopped('folder-holds-unlisted', `${path} is in the folder already, outside what the folder lists: a save into it never writes over what the folder holds; a copy can.`);
    }
    throw changed();
  };
  // The groups above `path` the save makes (outermost first), each absent from the disk: the outermost is checked,
  // which nothing is below when it is absent.
  const makeGroupsAbove = async path => {
    const made = [];
    for (let at = parentOf(path); at !== '' && !holds(at); at = parentOf(at)) {
      if (madeGroups.has(at)) return [];
      made.unshift(at);
    }
    if (made.length > 0 && await entryExists(folder, made[0])) refuseHeld(made[0]);
    for (const group of made) madeGroups.add(group);
    return made;
  };
  const covered = path => [...madeGroups].some(group => within(path, group));
  for (const entry of hide) {
    if (entry.frame === null) continue;
    const frame = await frameOf(entry.frame);
    frame.hidden.add(entry.element.key);
    if (entry.removed) frame.removed.add(entry.element.key);
  }
  for (const element of request.write) {
    const path = elementPath(element);
    const column = ELEMENT_SLOTS[element.slot].form === 'column';
    if (column) {
      const frame = await frameOf(elementGroupPath(element));
      if (!replaced.has(inPlaceKey(element))) frame.shown.push(element.key);
    }
    if (replaced.has(inPlaceKey(element))) continue;
    if (holds(path) || await entryExists(folder, path)) {
      throw stopped('folder-element-there', `${path} is in the folder already: a save into it adds new elements and replaces only its own.`);
    }
    const made = column ? [] : await makeGroupsAbove(path);
    if (made.length > 0) add.push(made[0]);
    else if (!covered(path)) add.push(path);
  }

  // Cellucid's records: the changes' and the save's own `in_place` (its value once the elements are written; its
  // documents are the same whatever the text).
  const records = { ...(prepared.cellucid ?? {}), [IN_PLACE_RECORD]: inPlaceText(recorded) };
  const recordPlan = [];
  for (const [name, value] of Object.entries(records)) {
    const path = `uns/cellucid/${name}`;
    if (!holds(path)) {
      if (value === null) continue;
      const made = await makeGroupsAbove(path);
      if (made.length > 0) add.push(made[0]);
      else if (!covered(path)) {
        if (await entryExists(folder, path)) refuseHeld(path);
        add.push(path);
      }
      recordPlan.push({ name, path, mode: 'new' });
      continue;
    }
    // The record's files as read, each unchanged (their digests, by which a recovery knows them); its documents
    // compared with what this save writes.
    const keys = [...read.keys()].filter(key => key.startsWith(`${path}/`));
    const before = {};
    for (const key of keys) before[key] = await bytesDigest(await checkedFile(store, read, key, changed));
    if (value === null) {
      recordPlan.push({ name, path, mode: 'remove', before });
      continue;
    }
    const { files, documents } = await recordFiles(path, value, format.version, root.indent);
    const held = new Map();
    for (const key of keys) if (Object.hasOwn(documents, key)) held.set(key, (await checked(key)).value);
    const sameDocuments = Object.keys(documents).length === held.size &&
      Object.entries(documents).every(([key, document]) => held.has(key) && sameJson(held.get(key), document));
    const chunks = [...files.keys()].filter(key => !Object.hasOwn(documents, key)).sort(pathOrder);
    const heldChunks = keys.filter(key => !format.nodeKeys(parentOf(key)).includes(key)).sort(pathOrder);
    const sameChunks = chunks.length === heldChunks.length && chunks.every((key, index) => key === heldChunks[index]);
    recordPlan.push({ name, path, mode: sameDocuments && sameChunks ? 'chunk' : 'element', before });
  }

  const frameOrders = {};
  for (const [path, { order, hidden, removed, shown }] of frames) {
    // A replaced column keeps its place; a new one goes after the frame's own.
    frameOrders[path] = {
      order,
      hidden: order.filter(name => !hidden.has(name)),
      shown: [...order.filter(name => !removed.has(name)), ...shown.filter(name => !order.includes(name))],
    };
  }
  // What the consolidated metadata says of each element hidden: put back if a save stopped before removing it.
  const listed = {};
  if (consolidatedDocument !== null) {
    for (const [key, entry] of format.entriesOf(consolidatedDocument.value)) {
      if (hide.some(({ path }) => within(format.nodeOfEntry(key), path))) listed[key] = entry;
    }
  }
  return {
    consolidated, consolidatedDocument, root, hide, add: [...new Set(add)], madeGroups, frames: frameOrders, listed,
    prepared, recorded, records, recordPlan, holds,
  };
}

/** The SHA-256 of a file's bytes, or of bytes in hand, as hex. */
async function bytesDigest(bytes) {
  return sha256Hex(bytes instanceof Uint8Array ? bytes : await wholeBytes(bytes));
}

/** A file of the folder, refused unless it is as the reader read it (`changed`: the error it is refused with). */
async function checkedFile(store, read, key, changed) {
  const file = await store.file(key);
  if (!asRead(read, key, file)) throw changed();
  return file;
}

/**
 * The save's stages, in order (the module's header): each recorded in the
 * journal before it starts. What the save did is said in `options.outcome`
 * before its commit.
 */
async function runSave(context, request, planned, journal, options) {
  const { store, format, signal } = context;
  const { written, gone, outcome, encode, inFlight, budgetBytes, slabBytes, onProgress } = options;
  // A cancel stops the save until the journal records its commit (`show`); from then on any recovery finishes it
  // forward, so the save finishes now and resolves: the folder holds it whole, and the caller takes it in.
  let committing = false;
  const stage = async name => {
    if (!committing) throwIfAborted(signal);
    await writeJournal(store, { ...journal, stage: name }, written);
    // The stage recorded is the one a failure finishes from (`writeInPlace`), as the next save would.
    journal.stage = name;
    if (name === 'show') committing = true;
  };
  const consolidatedDocument = planned.consolidated ? planned.consolidatedDocument : null;

  // 1. Hide what is replaced or removed.
  if (planned.hide.length > 0) {
    await stage('hide');
    await hideNodes(context, consolidatedDocument, planned.hide.map(entry => entry.path), written,
      Object.fromEntries(Object.entries(planned.frames).map(([path, { hidden }]) => [path, hidden])));
    for (const [path, { hidden }] of Object.entries(planned.frames)) await rewriteFrame(context, path, hidden, written);
    for (const entry of planned.hide) {
      await removeNode(context, entry.path);
      gone.push(entry.path);
    }
  }

  // 2. Write each new element, marked, and each new record.
  await stage('write');
  const marks = new Map(request.write.map(element => [elementPath(element), element.id]));
  // Chunks are put as they come (no reader opens one before its array's document names it); the documents are held
  // until the journal records them, so a recovery knows every document below a path the save added for its own.
  const held = [];
  const sink = {
    put: async (key, bytes) => {
      if (isDocumentKey(key)) held.push([key, bytes]);
      else {
        await store.put(key, bytes);
        written.set(key, true);
      }
    },
  };
  const zarr = new ZarrStoreWriter(sink, { format: format.version, consolidated: false, documentOrder: 'innermost-first', indent: planned.root.indent, encode, inFlight });
  const writer = new FolderElementWriter(zarr, marks);
  for (const group of planned.madeGroups) writer.dict(group);
  const elements = await writeAnnDataElements(planned.prepared, writer, {
    readOptions: context.readOptions,
    ...(budgetBytes === undefined ? {} : { budgetBytes }),
    ...(slabBytes === undefined ? {} : { slabBytes }),
    onProgress,
  });
  // The `in_place` record: the entries of earlier saves whose elements the folder holds, less what this one
  // replaced or removed, with what it wrote.
  const ids = new Map(request.write.map(element => [inPlaceKey(element), element.id]));
  const writtenKeys = new Set(elements.written.map(inPlaceKey));
  const hiddenKeys = new Set(planned.hide.map(entry => entry.key));
  const inPlace = [
    ...planned.recorded.filter(entry => !hiddenKeys.has(entry.key) && !writtenKeys.has(entry.key) && recordedHeld(entry.key, planned.holds)),
    ...elements.written.map(element => ({ key: inPlaceKey(element), id: ids.get(inPlaceKey(element)) })),
  ].sort((a, b) => pathOrder(a.key, b.key));
  const records = { ...planned.records, [IN_PLACE_RECORD]: inPlaceText(inPlace) };
  for (const record of planned.recordPlan) if (record.mode === 'new') await writer.unsValue(record.path, records[record.name]);
  const { documents } = await zarr.finish();
  journal.documents = documents;
  await writeJournal(store, journal, written);
  // Written beside its name and moved there, each appears whole, innermost first (the order `finish` gave).
  for (const [key, bytes] of held) {
    await store.replace(key, bytes);
    written.set(key, true);
  }

  // What the save did, said before its commit: from there a failure finishes it, and it resolves with this.
  const replacedKeys = new Set(request.replace.map(inPlaceKey));
  outcome.result = {
    written: elements.written,
    replaced: elements.written.filter(element => replacedKeys.has(inPlaceKey(element))),
    removed: request.remove.map(({ slot, key, modality }) => ({ slot, key, modality })),
    inPlace,
    notes: elements.notes,
  };

  // 3. Show: each frame's column order, then the consolidated metadata (the commit).
  journal.records = [];
  for (const record of planned.recordPlan) {
    if (record.mode === 'new') continue;
    const files = record.mode === 'remove' ? null : (await recordFiles(record.path, records[record.name], format.version, planned.root.indent)).files;
    const kept = record.mode === 'chunk' ? [...files].filter(([key]) => !isDocumentKey(key)) : [...(files ?? [])];
    journal.records.push({
      path: record.path,
      mode: record.mode,
      files: files === null ? null : Object.fromEntries(kept.map(([key, bytes]) => [key, base64OfBytes(bytes)])),
      before: record.before,
    });
    if (record.mode === 'chunk') journal.rewrites.push(...kept.map(([key]) => key));
  }
  await stage('show');
  await showSave(context, journal, written);

  // 4. Records the folder held already.
  await stage('records');
  await writeRecords(context, journal, written, gone);

  // 5. Done.
  await store.remove(IN_PLACE_JOURNAL);
  written.delete(IN_PLACE_JOURNAL);
}

/** Whether a key names a node's document (any other file of a store is a chunk). */
const isDocumentKey = key => /(^|\/)(\.zarray|\.zattrs|\.zgroup|zarr\.json)$/.test(key);

/**
 * A new file of the save: a chunk put as it is (no reader opens it before
 * its array's document names it); a document written beside its name and
 * moved there (`replace`), so it appears whole: a file is made empty
 * before its bytes are written, and a reader that lists the folder reads
 * every document it finds.
 */
async function putFile(store, key, bytes) {
  if (isDocumentKey(key)) await store.replace(key, bytes);
  else await store.put(key, bytes);
}

/** Whether the folder holds the element an `in_place` entry names. */
function recordedHeld(key, holds) {
  const element = elementOfKey(key);
  return element !== null && holds(elementPath(element));
}

/**
 * A node removed: its own documents first (no reader of a listing takes it
 * for a node then), then every document below it, outermost first (so no
 * array is ever read without chunks its document names), then its folder.
 * Whether there was anything at `path`.
 */
async function removeNode(context, path) {
  const { store, format, folder } = context;
  for (const key of format.nodeKeys(path)) await store.remove(key);
  for (const key of await documentsBelow(folder, path)) await store.remove(key);
  return store.remove(path);
}

/** The keys of every node document at and below `path`, outermost first; none when nothing is there. */
async function documentsBelow(root, path) {
  let handle = root;
  try {
    for (const name of path.split('/')) handle = await handle.getDirectoryHandle(name);
  } catch (error) {
    if (error?.name === 'NotFoundError' || error?.name === 'TypeMismatchError') return [];
    throw error;
  }
  const out = [];
  const walk = async (directory, at) => {
    const folders = [];
    for await (const [name, entry] of directory.entries()) {
      if (entry.kind === 'directory') folders.push([name, entry]);
      else if (isDocumentKey(name)) out.push(`${at}/${name}`);
    }
    for (const [name, entry] of folders.sort(([a], [b]) => pathOrder(a, b))) await walk(entry, `${at}/${name}`);
  };
  await walk(handle, path);
  return out;
}

/** Whether two JSON values are the same (objects by their keys, whatever their order). */
function sameJson(a, b) {
  if (a === b) return true;
  if (typeof a === 'bigint' || typeof b === 'bigint') return String(a) === String(b);
  if (typeof a === 'number' && typeof b === 'number') return Object.is(a, b) || (Number.isNaN(a) && Number.isNaN(b));
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  return keysA.length === keysB.length && keysA.every(key => Object.hasOwn(b, key) && sameJson(a[key], b[key]));
}

/** The journal written whole: put the first time, then beside itself and moved over (each stage one file). */
async function writeJournal(store, journal, written) {
  const bytes = jsonBytes(journal, 0);
  if (written.has(IN_PLACE_JOURNAL)) await store.replace(IN_PLACE_JOURNAL, bytes);
  else await store.put(IN_PLACE_JOURNAL, bytes);
  written.set(IN_PLACE_JOURNAL, true);
}

/** Rewrite a document whole (beside itself, then moved over) when its value changes. */
async function rewriteDocument(store, key, before, value, indent, written) {
  if (before !== null && sameJson(before, value)) return;
  await store.replace(key, jsonBytes(value, indent));
  written?.set(key, true);
}

/**
 * The consolidated metadata (a document as `documentOf` reads it, or null
 * for a folder without one) without the nodes at `paths` and below them,
 * rewritten when that changes it.
 */
async function hideNodes(context, document, paths, written, frames = {}) {
  const { store, format } = context;
  if (document === null || paths.length === 0) return;
  const entries = format.entriesOf(document.value);
  for (const key of [...entries.keys()]) {
    if (paths.some(path => within(format.nodeOfEntry(key), path))) entries.delete(key);
  }
  withColumnOrders(format, entries, frames);
  await rewriteDocument(store, format.consolidatedKey, document.value, format.withEntries(document.value, entries), document.indent, written);
}

/**
 * Each frame's attributes in consolidated metadata entries with `column-order`
 * as `frames` gives it (by frame path): a reader of the consolidated metadata
 * reads a frame's columns from there, and a column it names that the
 * metadata does not hold fails anndata's reading of the whole frame.
 */
function withColumnOrders(format, entries, frames) {
  for (const [path, order] of Object.entries(frames)) {
    const entryKey = format.attributesEntry(path);
    const entry = entries.get(entryKey);
    if (entry !== undefined) entries.set(entryKey, format.entryAttributes(entry, { ...format.attributesOf(entry), 'column-order': order }));
  }
}

/** A frame's attributes document with `order` as its `column-order`, rewritten when it changes. */
async function rewriteFrame(context, path, order, written) {
  const { store, format } = context;
  const document = await documentOf(store, format.attributesKey(path));
  if (document === null) throw new Error(`The folder lost its ${path} frame during the save.`);
  const attrs = format.attributesOf(document.value);
  await rewriteDocument(store, format.attributesKey(path), document.value, format.withAttributes(document.value, { ...attrs, 'column-order': order }), document.indent, written);
}

/** The consolidated metadata as the folder holds it now, or null for a folder without one. */
async function consolidatedNow(context, journal) {
  if (!journal.consolidated) return null;
  const document = await documentOf(context.store, context.format.consolidatedKey);
  if (document === null) throw new Error('The folder lost its consolidated metadata during the save.');
  return document;
}

/**
 * Show the save: each frame's `column-order` as it is after the save, then
 * the consolidated metadata with every node written, keys in path order,
 * the frames' attributes in it (the commit). Run again by a recovery: each
 * document is set to what the journal says, which it may hold already.
 */
async function showSave(context, journal, written) {
  const { store, format } = context;
  for (const [path, { shown }] of Object.entries(journal.frames)) await rewriteFrame(context, path, shown, written);
  const current = await consolidatedNow(context, journal);
  if (current === null) return;
  const entries = format.entriesOf(current.value);
  for (const key of [...entries.keys()]) {
    if (journal.hide.some(path => within(format.nodeOfEntry(key), path))) entries.delete(key);
  }
  for (const [key, document] of Object.entries(journal.documents ?? {})) {
    const [entryKey, entry] = format.entryOf(key, document);
    entries.set(entryKey, entry);
  }
  withColumnOrders(format, entries, Object.fromEntries(Object.entries(journal.frames).map(([path, { shown }]) => [path, shown])));
  await rewriteDocument(store, format.consolidatedKey, current.value, format.withEntries(current.value, entries), current.indent, written);
}

/**
 * The records the folder held already, from the journal: a record whose
 * documents stay has its chunk files rewritten, each moved over its old
 * one; another is hidden (out of the consolidated metadata, its documents,
 * its folder), written again (chunks, then documents innermost first) and
 * shown; a record removed is hidden. Run again by a recovery: the same
 * files, written again.
 */
async function writeRecords(context, journal, written, gone) {
  const { store, format } = context;
  for (const record of journal.records ?? []) {
    if (record.mode !== 'chunk') continue;
    for (const [key, text] of Object.entries(record.files)) {
      await store.replace(key, bytesOfBase64(text));
      written.set(key, true);
    }
  }
  const whole = (journal.records ?? []).filter(record => record.mode !== 'chunk');
  if (whole.length === 0) return;
  await hideNodes(context, await consolidatedNow(context, journal), whole.map(record => record.path), written);
  for (const record of whole) {
    await removeNode(context, record.path);
    gone.push(record.path);
  }
  const documents = {};
  for (const record of whole) {
    if (record.mode !== 'element') continue;
    const keys = Object.keys(record.files);
    const depth = key => key.split('/').length;
    const ordered = [...keys.filter(key => !isDocumentKey(key)), ...keys.filter(isDocumentKey).sort((a, b) => depth(b) - depth(a) || pathOrder(a, b))];
    for (const key of ordered) {
      const bytes = bytesOfBase64(record.files[key]);
      await putFile(store, key, bytes);
      written.set(key, true);
      if (isDocumentKey(key)) documents[key] = parseJson(new TextDecoder().decode(bytes), key);
    }
  }
  const shown = await consolidatedNow(context, journal);
  if (shown === null) return;
  const entries = format.entriesOf(shown.value);
  for (const [key, document] of Object.entries(documents)) {
    const [entryKey, entry] = format.entryOf(key, document);
    entries.set(entryKey, entry);
  }
  await rewriteDocument(store, format.consolidatedKey, shown.value, format.withEntries(shown.value, entries), shown.indent, written);
}

// ---------------------------------------------------------------------------
// The journal, and finishing a save it records.

/**
 * The journal of a save into this folder, or null. One this module cannot
 * read is refused, never taken for none; an empty one (a file is made
 * before its bytes are written) records nothing done, and is removed.
 */
async function readJournal(store) {
  const file = await store.file(IN_PLACE_JOURNAL);
  if (file === null) return null;
  // Made, never written: the save stopped before its first stage, having changed nothing.
  if (file.size === 0) {
    await store.remove(IN_PLACE_JOURNAL);
    return null;
  }
  let journal;
  try {
    journal = parseJson(await wholeText(file), IN_PLACE_JOURNAL);
  } catch {
    journal = null;
  }
  if (!isObjectRecord(journal) || journal.cellucid !== JOURNAL_FORMAT || journal.version !== JOURNAL_VERSION ||
      typeof journal.stage !== 'string' || !STAGES.includes(journal.stage) ||
      !Array.isArray(journal.add) || !Array.isArray(journal.hide) || journal.frames === null || typeof journal.frames !== 'object') {
    throw stopped('folder-journal-unreadable', `The folder holds ${IN_PLACE_JOURNAL}, the record of a save into it that this Cellucid cannot read; a newer Cellucid can finish that save.`);
  }
  return journal;
}

/**
 * Finish the save a journal in the folder records, if there is one:
 * `{earlier, gone}`: whether there was, and the paths of the folder as
 * the reader read it that are gone now. What it undoes of what the save added is
 * taken out of the files as read (a reader of the consolidated metadata
 * never saw it). Where it wrote a file, or undid what a listed folder
 * showed, the reader is told what changed (`onRecovered`, as for a save
 * undone) and the save stops (`folder-save-finished`; `save-folder-open-again`
 * when the reader could not take them): what it asks was planned on
 * the folder before the finish, which may have made an element it writes
 * the folder's, or an earlier save's mark another.
 */
async function finishInterrupted(context, onRecovered) {
  const journal = await readJournal(context.store);
  // None; or one made and never written, which reading it removed: gone from the folder the reader read.
  if (journal === null) return { earlier: false, gone: context.read.has(IN_PLACE_JOURNAL) ? [IN_PLACE_JOURNAL] : [] };
  if (journal.zarr_format !== context.format.version) throw stopped('folder-journal-other-format', `The folder holds ${IN_PLACE_JOURNAL} of a save in another Zarr format, which this save cannot finish.`);
  const { undone, rewritten, hidden, leftovers } = await recover(context, journal);
  // The journal, what was undone and what a rewrite left are gone from the folder the reader read (`InPlaceResult.gone`).
  const gone = [IN_PLACE_JOURNAL, ...undone, ...leftovers];
  if (rewritten.length > 0 || (!journal.consolidated && undone.some(path => declaringKeys(context.format, path).some(key => context.read.has(key))))) {
    if (onRecovered !== null) {
      const changes = {
        written: [],
        replaced: [],
        // What it hid that is gone, as an undone save says it: the page moves its views off these
        // (`computed-data.js` `fileChanged`), so what it had added, which a result of the page may present, is not
        // named; the reader names what of it left the dataset (`AnnDataReader.adoptFolderChanges`, from `gone`).
        removed: hidden.map(elementAtPath).filter(element => element !== null),
        files: await filesNow(context.store, rewritten),
        gone,
      };
      try {
        await onRecovered(changes);
      } catch (error) {
        throw Object.assign(stopped('save-folder-open-again', `A save into this folder had been interrupted; it is finished now, but the open dataset could not take the folder as it is (${error?.message ?? error}): open the folder again, then save.`), { cause: error });
      }
    }
    throw stopped('folder-save-finished', FINISHED);
  }
  context.read = new Map([...context.read].filter(([key]) => !gone.some(path => within(key, path))));
  return { earlier: true, gone };
}

/**
 * Finish a save from its journal: one stopped before its commit is undone
 * (what it added removed; what it hid shown again where nothing of it was
 * removed, else removed and out of every list), one
 * stopped after it is finished (its frames, consolidated metadata and
 * records as the journal says). Each step leaves alone what is done
 * already. Nothing is written unless the folder is as the save, or a
 * recovery of it, could have left it (`requireAsLeft`): another program
 * may have written into it since. Returns the paths it removed while
 * undoing (`undone`: what the save added, what it hid), the files it
 * wrote (`rewritten`), and the paths the save hid that are gone, removed
 * by the save or by it (`hidden`: none once the save is past its commit),
 * and the files a rewrite left beside its own that it removed (`leftovers`).
 */
async function recover(context, journal) {
  const { store, format } = context;
  const committed = pastCommit(journal);
  // Stopped while hiding: an element whose own documents are still there lost nothing, and is shown again as it
  // was; one whose removal began is removed. Once writing began, what is at a hidden path is the save's own.
  const kept = [];
  if (journal.stage === 'hide') {
    for (const path of journal.hide) {
      if ((await Promise.all(declaringKeys(format, path).map(key => store.file(key)))).some(file => file !== null)) kept.push(path);
    }
  }
  const gone = committed ? [] : journal.hide.filter(path => !kept.includes(path));
  // Undone, each frame lists its columns as before the save, less those removed.
  const orders = committed ? null : Object.fromEntries(Object.entries(journal.frames).map(([path, { order }]) => {
    const goneHere = new Set(gone.filter(at => parentOf(at) === path).map(at => at.slice(path.length + 1)));
    return [path, order.filter(name => !goneHere.has(name))];
  }));
  await requireAsLeft(context, journal, { committed, kept, gone, orders });

  const written = new Map();
  // What a rewrite left beside its file is never a node of the store; a reader that listed the folder read it.
  const leftovers = [];
  for (const key of [format.consolidatedKey, ...Object.keys(journal.frames).map(format.attributesKey), ...(journal.rewrites ?? []), IN_PLACE_JOURNAL]) {
    if (await store.remove(key + REPLACING_SUFFIX)) leftovers.push(key + REPLACING_SUFFIX);
  }
  const undone = [];
  if (!committed) {
    for (const path of gone) if (await removeNode(context, path)) undone.push(path);
    const current = await consolidatedNow(context, journal);
    if (current !== null) {
      const entries = format.entriesOf(current.value);
      for (const key of [...entries.keys()]) if (gone.some(path => within(format.nodeOfEntry(key), path))) entries.delete(key);
      for (const [key, entry] of Object.entries(journal.listed ?? {})) {
        if (kept.some(path => within(format.nodeOfEntry(key), path))) entries.set(key, entry);
      }
      withColumnOrders(format, entries, orders);
      await rewriteDocument(store, format.consolidatedKey, current.value, format.withEntries(current.value, entries), current.indent, written);
    }
    for (const [path, order] of Object.entries(orders)) await rewriteFrame(context, path, order, written);
    for (const path of journal.add) if (await removeNode(context, path)) undone.push(path);
  } else {
    // Hidden before the commit; what is at a path the save wrote again is its own, shown by it.
    for (const path of removedAfterCommit(journal)) await removeNode(context, path);
    await showSave(context, journal, written);
    await writeRecords(context, journal, written, []);
  }
  await store.remove(IN_PLACE_JOURNAL);
  return { undone, rewritten: [...written.keys()], hidden: gone, leftovers };
}

/** The paths a save that passed its commit removed: those it hid and wrote no element at again. */
function removedAfterCommit(journal) {
  return journal.hide.filter(path => !Object.keys(journal.documents ?? {}).some(key => within(key, path)));
}

/**
 * Refuse to finish a save whose folder another program changed after it
 * stopped: every document a recovery rewrites is in a state the save (or a
 * recovery of it) leaves it in, and every path it removes holds only what
 * the save wrote there, else the recovery stops before it writes, the
 * journal left in place. What it checks, each of what the recovery writes:
 *
 * - each frame's `column-order`, in its attributes and in the consolidated
 *   metadata: as read, while hidden, as shown, or as an undo leaves it;
 * - before the commit, the consolidated metadata lists nothing below a path
 *   the save added or removed; an element shown again (whole after a stop
 *   while hiding) is as the consolidated metadata listed it;
 * - each path removed (what the save added, an element it was writing
 *   again, one it removed) holds no document but the save's, as the journal
 *   records them (the element's mark with them); none, before it recorded
 *   them;
 * - after the commit, every document the save wrote is as it wrote it, and
 *   each record of `uns['cellucid']` holds its old or its new bytes.
 */
async function requireAsLeft(context, journal, { committed, kept, gone, orders }) {
  const { store, format, folder } = context;
  const refuse = what => {
    throw stopped('folder-changed-since-interrupted', `The folder changed after a save into it was interrupted (${what}), so that save cannot be finished and nothing was written. `
      + `Save a copy instead, or remove the record of that save (${IN_PLACE_JOURNAL}) to save into the folder as it is now.`);
  };
  const sameList = (list, expected) => Array.isArray(list) && list.length === expected.length && list.every((name, index) => String(name) === expected[index]);
  const leftAs = (path, list) => {
    const { order, hidden, shown } = journal.frames[path];
    return [order, hidden, shown, ...(orders === null ? [] : [orders[path]])].some(expected => sameList(list ?? [], expected));
  };
  for (const path of Object.keys(journal.frames)) {
    const document = await documentOf(store, format.attributesKey(path));
    if (document === null) refuse(`its ${path} frame is gone`);
    if (!leftAs(path, format.attributesOf(document.value)['column-order'])) refuse(`${path} lists other columns than the save left it with`);
  }
  if (journal.consolidated) {
    const current = await documentOf(store, format.consolidatedKey);
    if (current === null) refuse('its consolidated metadata is gone');
    const entries = format.entriesOf(current.value);
    for (const path of Object.keys(journal.frames)) {
      const entry = entries.get(format.attributesEntry(path));
      if (entry !== undefined && !leftAs(path, format.attributesOf(entry)['column-order'])) refuse(`its consolidated metadata lists other columns of ${path}`);
    }
    if (!committed) {
      const unlisted = [...journal.add, ...gone];
      for (const key of entries.keys()) {
        const node = format.nodeOfEntry(key);
        if (unlisted.some(path => within(node, path))) refuse(`its consolidated metadata lists ${node}, which the save had not shown`);
      }
      for (const [key, entry] of Object.entries(journal.listed ?? {})) {
        const node = format.nodeOfEntry(key);
        const path = kept.find(at => within(node, at));
        if (path === undefined) continue;
        const document = await documentOf(store, format.version === 2 ? key : format.attributesKey(node));
        if (document === null || !sameJson(format.version === 2 ? document.value : v3ConsolidatedEntry(document.value), entry)) {
          refuse(`${path} is no more as it was listed`);
        }
      }
    }
  }
  // Every node document below a path removed is one the save wrote.
  const removed = committed ? removedAfterCommit(journal) : [...journal.add, ...(journal.stage === 'hide' ? [] : gone)];
  for (const path of removed) {
    for (const key of await documentsBelow(folder, path)) {
      const expected = journal.documents?.[key];
      const document = await documentOf(store, key);
      if (expected === undefined || document === null || !sameJson(document.value, expected)) refuse(`${path} holds what another program wrote`);
    }
  }
  if (!committed) return;
  for (const [key, expected] of Object.entries(journal.documents ?? {})) {
    const document = await documentOf(store, key);
    if (document === null || !sameJson(document.value, expected)) refuse(`${parentOf(key)} is no more as the save wrote it`);
  }
  // A record's files the save read or writes, each its old bytes or its new ones (or absent while it is written
  // again whole); no other node below it.
  for (const record of journal.records ?? []) {
    const after = new Map(Object.entries(record.files ?? {}).map(([key, text]) => [key, bytesOfBase64(text)]));
    const before = record.before ?? {};
    const keys = new Set([...Object.keys(before), ...after.keys()]);
    for (const key of await documentsBelow(folder, record.path)) if (!keys.has(key)) refuse(`${record.path} holds what another program wrote`);
    for (const key of keys) {
      const file = await store.file(key);
      if (file === null) continue;
      const digest = await bytesDigest(file);
      if (digest !== before[key] && (!after.has(key) || digest !== await bytesDigest(after.get(key)))) {
        refuse(`${record.path} holds other bytes than the save read or writes`);
      }
    }
  }
}

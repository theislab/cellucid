/**
 * @fileoverview The files and folders opened from this computer, kept as the
 * browser's handles, so that a later visit, or a session saved on one,
 * reopens it without the file dialog.
 *
 * - **Kept**: where the browser hands the page a handle — Chromium-based
 *   browsers, in a page that is not inside a frame: a file or folder chosen
 *   with Open… (its pickers, `showOpenFilePicker` and `showDirectoryPicker`)
 *   or dropped (`getAsFileSystemHandle`) — once its dataset opened, in this
 *   browser's IndexedDB under the dataset's id: the handle (the browser's
 *   reference to the file, usable by this site in this browser only), its
 *   name, whether it is a file or a folder, what it held (a file's size and
 *   modification time; a folder's file count and a digest of every file's
 *   path, size and modification time) and when it was opened. No path is
 *   written, and nothing of the content.
 * - **Reopened**: the person's click asks the browser for leave to read it
 *   (`requestPermission`, which needs that click; asked only when not
 *   already given), then the file, or the folder's files, are read as a
 *   picked one's. One that is gone, or changed since (its size or
 *   modification time, a folder's any file's), is not reopened under that
 *   dataset's name: the failure says to choose it again with Open…, and the
 *   handle is forgotten (`readKeptLocalFile`); one the browser cannot read
 *   now (leave withdrawn, in use, a cloud folder's file not downloaded) is
 *   said so and kept for the next try.
 * - **Listed**: by My datasets, as the datasets they open
 *   (`my-datasets.js`, which forgets a dataset's handle with it); the Stored
 *   dialog counts them in My datasets' row and forgets them with the list
 *   (`listLocalFiles`, `forgetLocalFiles`, `onLocalFilesChange`).
 * - **Written into**: a save into the Zarr folder a dataset was opened
 *   from asks the browser for leave to write (`writePermission`:
 *   `requestPermission` read-write, inside the person's click, only when not
 *   given), and once it wrote, the folder's handle is kept again with what
 *   the folder holds now (`keepWrittenFolder`), so a reopen does not find it
 *   changed.
 * - Elsewhere (Firefox, Safari, a page in a frame) no handle is given:
 *   nothing is kept, offered or said. Every storage failure only means no
 *   handle is kept.
 *
 * @module app/library/local-file-handles
 */

import { explainedFailure } from '../../data/data-source.js';
import { readFolderHandle } from '../../data/local-folder.js';
import { writeMade } from '../../data/kept/room.js';
import { storageSilent } from '../../utils/indexed-db-open.js';
import { indexedDbKeyValueStore } from '../../utils/indexed-db-store.js';
import { askOnPress } from '../../utils/storage-wait.js';
import { awaitPerson } from '../../utils/person-wait.js';
import { isCancellation } from '../../utils/abort.js';
import { sha256Hex } from '../../utils/sha256.js';
import { lowerFirst } from '../../utils/text-case.js';
import { createListenerSet } from '../../utils/listener-set.js';

const DB_NAME = 'cellucid-local-files';
const STORE_NAME = 'handles';
/** The layout of a kept handle's record. */
const RECORD_VERSION = 1;

/**
 * @typedef {{version: number, kind: 'file'|'folder', name: string, handle: FileSystemHandle,
 *   held: {size: number, lastModified: number}|{files: number, digest: string}, openedAt: number}} KeptLocalFile
 */

/**
 * Whether this page is given handles of what is picked or dropped, to keep:
 * a page that is not inside a frame, in a browser with the file pickers and
 * IndexedDB (Chromium-based browsers).
 *
 * @param {Window|typeof globalThis|null} [view]
 * @returns {boolean}
 */
export function localHandlesAvailable(view = globalThis) {
  return typeof view?.showOpenFilePicker === 'function'
    && typeof view.showDirectoryPicker === 'function'
    && view.top === view
    && view.indexedDB != null;
}

/** The page's handle store (null without IndexedDB). */
const defaultStore = () => indexedDbKeyValueStore(DB_NAME, STORE_NAME);

/** Whoever lists the handles hears when one is kept or forgotten (`onLocalFilesChange`). */
const listeners = createListenerSet('the files of this computer kept');

/**
 * Hear when a handle is kept or forgotten in this page (My datasets, the
 * Stored dialog). Returns what stops it.
 *
 * @param {() => void} listener
 * @returns {() => void}
 */
export function onLocalFilesChange(listener) {
  return listeners.add(listener);
}

function announce() {
  listeners.notify();
}

/** What a picked file is called: its path below the folder picked, or its name. @param {File} file */
export function pathOf(file) {
  return typeof file?.webkitRelativePath === 'string' && file.webkitRelativePath !== ''
    ? file.webkitRelativePath
    : String(file?.name ?? '');
}

/**
 * What a file or folder held when it was read: a file's size and
 * modification time; a folder's file count and the SHA-256 of every file's
 * path, size and modification time, a line each in path order (a fraction
 * of a second for a folder of a million files; measured:
 * 22_decisions_link_model_and_request_planning.md).
 *
 * @param {'file'|'folder'} kind
 * @param {ArrayLike<File>} files
 * @returns {Promise<KeptLocalFile['held']>}
 */
export async function heldBy(kind, files) {
  const list = Array.from(files);
  if (kind === 'file') return { size: list[0].size, lastModified: list[0].lastModified };
  // A path never holds U+0000, so each line reads back one way.
  const lines = list.map(file => `${pathOf(file)}\u0000${file.size}\u0000${file.lastModified}`).sort();
  return { files: lines.length, digest: await sha256Hex(new TextEncoder().encode(lines.join('\n'))) };
}

function sameHeld(a, b) {
  return Object.keys(b).length === Object.keys(a).length && Object.keys(b).every(key => a[key] === b[key]);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && value.version === RECORD_VERSION
    && (value.kind === 'file' || value.kind === 'folder') && typeof value.name === 'string'
    && typeof value.handle?.queryPermission === 'function' && value.held !== null && typeof value.held === 'object';
}

/**
 * Keep the handle of the file or folder the dataset `datasetId` was opened
 * from (`files`: what was read of it). A handle that is not of what was
 * read (another kind), or that the browser cannot be asked about, is not
 * kept. Resolves whether it was kept; never throws.
 *
 * @param {string} datasetId
 * @param {{handle: FileSystemHandle|Promise<FileSystemHandle|null>|null, files: ArrayLike<File>, kind: 'file'|'folder'}} opened
 * @param {import('../../utils/indexed-db-store.js').KeyValueStore|null} [store]
 * @returns {Promise<boolean>}
 */
export async function keepLocalFile(datasetId, { handle, files, kind }, store = defaultStore()) {
  if (store === null || typeof datasetId !== 'string' || datasetId === '') return false;
  try {
    const resolved = await handle;
    if (resolved?.kind !== (kind === 'folder' ? 'directory' : 'file')
      || typeof resolved.queryPermission !== 'function'
      || typeof resolved.requestPermission !== 'function'
      || (kind === 'file' && files.length !== 1)) {
      return false;
    }
    const record = {
      version: RECORD_VERSION,
      kind,
      name: resolved.name,
      handle: resolved,
      held: await heldBy(kind, files),
      openedAt: Date.now(),
    };
    await writeMade(() => store.put(datasetId, record));
  } catch {
    return false;
  }
  announce();
  return true;
}

/**
 * The handle kept for the dataset `datasetId`, or null; never throws. It
 * comes once the browser's storage answers, however late: whatever a person
 * waits for asks `keptLocalFileInTime`.
 *
 * @param {string} datasetId
 * @param {import('../../utils/indexed-db-store.js').KeyValueStore|null} [store]
 * @returns {Promise<KeptLocalFile|null>}
 */
export async function keptLocalFile(datasetId, store = defaultStore()) {
  if (store === null || typeof datasetId !== 'string') return null;
  try {
    const record = await store.get(datasetId);
    return isRecord(record) ? record : null;
  } catch {
    return null;
  }
}

/**
 * `keptLocalFile` for what a person waits for: where the browser's storage
 * gives no answer in time (`utils/storage-wait.js`) it fails saying so,
 * which is not that none is kept.
 *
 * @param {string} datasetId
 * @param {import('../../utils/indexed-db-store.js').KeyValueStore|null} [store]
 * @returns {Promise<KeptLocalFile|null>}
 */
export async function keptLocalFileInTime(datasetId, store = defaultStore()) {
  const record = await askOnPress(() => keptLocalFile(datasetId, store), undefined);
  if (record !== undefined) return record;
  throw explainedFailure('This browser\'s storage gives no answer yet, so what was opened from this computer cannot be opened again from it now. '
    + 'Try again in a moment, or choose it with Open….', 'handle-unread', 'local-user', { reopen: 'unread' });
}

/**
 * Whether the browser lets the page read a kept file or folder now: without
 * asking (`granted`: chosen or dropped in this page, or allowed on every
 * visit), only by asking the person (`prompt`), or not (`denied`).
 *
 * @param {KeptLocalFile} record
 * @returns {Promise<'granted'|'prompt'|'denied'>}
 */
export async function readPermissionOf(record) {
  try {
    return await record.handle.queryPermission({ mode: 'read' });
  } catch {
    return 'denied';
  }
}

/**
 * Whether the browser lets the page write into a file or folder of this
 * computer (`handle`): given already, or, with `ask`, asked of the person
 * (`requestPermission` read-write, which the browser grants only inside the
 * person's click: the Save of the dialog, or Allow of an agent's question).
 * Resolves whether it is given; never throws: a handle that cannot be
 * asked, or a refusal, is false.
 *
 * @param {FileSystemHandle} handle
 * @param {{ask?: boolean, waitOnPerson?: <T>(answer: Promise<T>) => Promise<T>}} [options] - `waitOnPerson`: how
 *   the prompt is held as a wait on the person, an action's own (`ctx.waitOnPerson`) inside one
 * @returns {Promise<boolean>}
 */
export async function writePermission(handle, { ask = true, waitOnPerson = awaitPerson } = {}) {
  const mode = { mode: 'readwrite' };
  try {
    if (await handle.queryPermission(mode) === 'granted') return true;
  } catch {
    return false;
  }
  if (!ask) return false;
  try {
    return await waitOnPerson(Promise.resolve(handle.requestPermission(mode))) === 'granted';
  } catch {
    return false;
  }
}

/**
 * Keep again the handle of the folder the dataset `datasetId` was opened
 * from, once the page wrote into it: with what it holds now (its files as a
 * reopen reads them, `readFolderHandle`), so the next reopen finds it as
 * kept. Resolves whether it was kept; never throws (a folder that cannot be
 * read now keeps no handle, and is chosen again with Open…).
 *
 * @param {string} datasetId
 * @param {FileSystemDirectoryHandle} handle
 * @param {import('../../utils/indexed-db-store.js').KeyValueStore|null} [store]
 * @returns {Promise<boolean>}
 */
export async function keepWrittenFolder(datasetId, handle, store = defaultStore()) {
  let files;
  try {
    files = await readFolderHandle(handle);
  } catch {
    await forgetLocalFiles([datasetId], store);
    return false;
  }
  return keepLocalFile(datasetId, { handle, files, kind: 'folder' }, store);
}

/**
 * Why reading a kept handle failed, by the File System Access error: gone
 * (`NotFoundError`; `TypeMismatchError`, a file where a folder was or the
 * reverse), refused (`NotAllowedError`, `SecurityError`: leave withdrawn),
 * else unreadable for now (`NotReadableError`: in use, not downloaded).
 */
function reopenFailureOf(cause) {
  const name = cause?.name;
  if (name === 'NotFoundError' || name === 'TypeMismatchError') return 'gone';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'refused';
  return 'unreadable';
}

/**
 * Ask the person, inside their press, for leave to read the file or folder
 * kept for `datasetId`, for a reader that comes later than a browser lets a
 * press ask (`readKeptLocalFile`, which then finds it given, or says that it
 * was not). Never throws.
 *
 * @param {string} datasetId
 * @param {import('../../utils/indexed-db-store.js').KeyValueStore|null} [store]
 * @returns {Promise<boolean>} Whether one is kept, or may be: the storage gave no answer
 */
export async function askToReadKept(datasetId, store = defaultStore()) {
  try {
    const record = await keptLocalFileInTime(datasetId, store);
    if (record === null) return false;
    if (await readPermissionOf(record) !== 'granted') await awaitPerson(Promise.resolve(record.handle.requestPermission({ mode: 'read' })));
  } catch {
    // The reader says why it cannot be read.
  }
  return true;
}

/** The failure of a reopen, saying why and what to do: choose it again. */
function reopenFailure(reason, record, cause = null) {
  const choose = `Choose it with Open… › ${record.kind === 'folder' ? 'Folder…' : 'File…'}`;
  const said = {
    refused: [`Reading "${record.name}" was not allowed. ${choose} to open it.`, 'handle-refused'],
    gone: [`"${record.name}" is no longer where it was opened from (moved, renamed or deleted). ${choose} where it is now.`, 'handle-gone'],
    changed: [`"${record.name}" changed since it was opened here. ${choose} to open it as it is now.`, 'handle-changed'],
    unreadable: [`"${record.name}" could not be read just now: it may be in use by another program, or not on this computer ` +
      `yet (a file in a cloud folder before it downloads). Try again in a moment, or ${lowerFirst(choose)} to open it.`,
    'handle-unreadable'],
  }[reason];
  const error = explainedFailure(said[0], said[1], 'local-user', { reopen: reason });
  if (cause !== null) error.cause = cause;
  return error;
}

/**
 * Read a kept file or folder again for its dataset `datasetId`: ask the
 * browser for leave to read it unless given (inside the person's click: the
 * browser asks only then), then its file, or the folder's every file
 * (`readFolderHandle`). Fails, saying to choose it again with Open…, when
 * leave is refused, when it is gone, or when it changed since it was kept;
 * a gone or changed one's handle is forgotten.
 *
 * @param {string} datasetId
 * @param {KeptLocalFile} record
 * @param {{signal?: AbortSignal|null, store?: import('../../utils/indexed-db-store.js').KeyValueStore|null,
 *   ask?: boolean, waitOnPerson?: <T>(answer: Promise<T>) => Promise<T>}} [options] - `ask`: whether the
 *   person may be asked for leave (false: one not given is refused, `reopen: 'refused'`); `waitOnPerson`: how
 *   the browser's question is held as a wait on the person, an action's own (`ctx.waitOnPerson`) inside one
 * @returns {Promise<File[]>}
 */
export async function readKeptLocalFile(datasetId, record, { signal = null, store = defaultStore(), ask = true, waitOnPerson = awaitPerson } = {}) {
  if (await readPermissionOf(record) !== 'granted') {
    let answer = 'denied';
    if (ask) {
      try {
        answer = await waitOnPerson(Promise.resolve(record.handle.requestPermission({ mode: 'read' })));
      } catch {
        answer = 'denied';
      }
    }
    if (answer !== 'granted') throw reopenFailure('refused', record);
  }
  let files;
  try {
    files = record.kind === 'file'
      ? [await record.handle.getFile()]
      : await readFolderHandle(record.handle, { signal });
  } catch (cause) {
    if (signal?.aborted || isCancellation(cause)) throw cause;
    // Only a file or folder no longer there is forgotten; leave withdrawn,
    // or one that cannot be read now (in use, a cloud folder's file not
    // downloaded), keeps its handle for the next try.
    const reason = reopenFailureOf(cause);
    if (reason === 'gone') await forgetLocalFiles([datasetId], store);
    throw reopenFailure(reason, record, cause);
  }
  if (!sameHeld(await heldBy(record.kind, files), record.held)) {
    await forgetLocalFiles([datasetId], store);
    throw reopenFailure('changed', record);
  }
  return files;
}

/**
 * Every kept handle, most recently opened first: `key` (its dataset's id,
 * what `forgetLocalFiles` takes), its file's or folder's `name`, its `kind`
 * and when it was last opened. Empty without IndexedDB; never throws.
 *
 * @param {import('../../utils/indexed-db-store.js').KeyValueStore|null} [store]
 * @returns {Promise<Array<{key: string, name: string, kind: 'file'|'folder', openedAt: number}>>}
 */
export async function listLocalFiles(store = defaultStore()) {
  if (store === null) return [];
  let entries;
  try {
    entries = await store.entries();
  } catch {
    return [];
  }
  return entries
    .filter(({ key, value }) => typeof key === 'string' && isRecord(value))
    .map(({ key, value }) => ({
      key,
      name: value.name,
      kind: value.kind,
      openedAt: Number.isFinite(value.openedAt) ? value.openedAt : 0,
    }))
    .sort((a, b) => b.openedAt - a.openedAt || (a.key < b.key ? -1 : 1));
}

/**
 * `listLocalFiles` for a press that needs the handles, waited for by itself
 * (`askOnPress`): rejects where the browser's storage gives no answer
 * (`storageSilent`).
 *
 * @param {import('../../utils/indexed-db-store.js').KeyValueStore|null} [store]
 */
export async function readLocalFiles(store = defaultStore()) {
  const listed = await askOnPress(() => listLocalFiles(store), null);
  if (listed === null) throw storageSilent(DB_NAME);
  return listed;
}

/**
 * Forget the handles of the datasets `keys` (null: every one). Resolves to
 * how many were forgotten; never throws.
 *
 * @param {Iterable<string>|null} keys
 * @param {import('../../utils/indexed-db-store.js').KeyValueStore|null} [store]
 * @returns {Promise<number>}
 */
export async function forgetLocalFiles(keys, store = defaultStore()) {
  if (store === null) return 0;
  let forgotten = 0;
  try {
    const wanted = keys === null ? (await store.entries()).map(entry => entry.key) : [...keys];
    for (const key of wanted) {
      await store.delete(key);
      forgotten++;
    }
  } catch {
    // What could not be forgotten stays listed.
  }
  if (forgotten > 0) announce();
  return forgotten;
}

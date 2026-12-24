/**
 * @fileoverview Open a dataset by dropping it onto the viewer.
 *
 * A drag that carries files shows one overlay across the whole viewer. A drop
 * of one file or one folder whose name a format of
 * `data/input-formats.js` names (any file, folder or archive the registry
 * lists) is opened through the same reader as the matching file input — the
 * caller's `openDataset` — so it is validated, reported and superseded
 * exactly as a picked file is. A dropped folder's files are listed
 * concurrently (`data/local-folder.js`), and where the browser gives the
 * item's handle (Chromium) it travels with the drop, to be kept for a
 * one-click reopen (`app/library/local-file-handles.js`). Several items
 * dropped at once are opened as the folder they would lie in: samples, or a
 * matrix with its lists. A library file of
 * My datasets (`.cellucid-library`, `CELLUCID_FILES`) goes to its Import; a
 * session file (`.cellucid-session`) loads as the Session's Open… › Open a session file…
 * loads one, its dataset opened with it. Tables, one or several, go to Add
 * facts from a table. Anything else is
 * refused with a message that says what can be dropped.
 * A drop taken over the start's window closes it, as its own buttons do: what
 * the opening then asks or tells would wait behind it (`utils/startup-sequence.js`).
 *
 * The browser's own reaction to a dropped file is to navigate to it, which
 * would leave the application. `ui/core/file-drop-guard.js`, a classic script
 * that runs before any module, cancels that for the whole document from the
 * first paint; this module adds the opening. Keyboard and screen-reader users
 * keep the Session panel's Open… menu (File… and Folder…), which reaches
 * the same readers.
 *
 * @module ui/modules/dataset-drop
 */

import { cellucidFileOfName, fileFormatOfName, folderFormatOfName, folderFormatOfPaths, isFolderMarkerName, namesTable, openableNamePhrases, stepBeforeOpening, sampleFilesOf } from '../../../data/input-formats.js';
import { readFolderEntry, readFolderHandle, readTogether } from '../../../data/local-folder.js';
import { formatCount, formatCountOf } from '../../../utils/format-units.js';
import { closeWelcome } from '../../../utils/startup-sequence.js';

/**
 * Set on the root element while a drop opens a dataset. The guard reads it to
 * decide whether a file drag is offered as a copy or refused.
 */
const DATASET_DROP_READY_ATTRIBUTE = 'datasetDrop';
const DATASET_DROP_READY_VALUE = 'ready';

/** How long a drag may go without a `dragover` before the overlay retires. */
const DRAG_IDLE_MS = 250;

const WHAT_CAN_BE_DROPPED = (() => {
  const phrases = openableNamePhrases().map(phrase => `one ${phrase}`);
  return `Drop ${phrases.length > 1 ? `${phrases.slice(0, -1).join(', ')}, or ${phrases.at(-1)}` : phrases[0]}.`;
})();

/**
 * @param {DataTransfer|null|undefined} dataTransfer
 * @returns {boolean} Whether the drag carries files from outside the page.
 */
export function carriesFiles(dataTransfer) {
  const types = dataTransfer?.types;
  return types != null && Array.from(types).includes('Files');
}

function refusal(message) {
  return Object.freeze({ kind: 'refused', message });
}

/**
 * How one local file arrives, by what its name says it is
 * (`data/input-formats.js`): `file` (a file that is the container itself, an
 * `.h5ad`) or `zip` (a ZIP archive holding a store, a `.zarr.zip`); null for
 * a name no format has. The picked-file input and a drop share it; the
 * reader then decides from the content.
 *
 * @param {{name: string}} file
 * @returns {'file'|'zip'|null}
 */
export function localFileLayout(file) {
  const named = typeof file?.name === 'string' ? fileFormatOfName(file.name) : null;
  return named === null ? null : named.layout;
}

/**
 * The browser's handle of a dropped item, asked for inside the `drop` event
 * as its items are: a promise answering it, or null (an item the browser has
 * no handle for, or a browser without them).
 *
 * @param {DataTransferItem|null} item
 * @returns {Promise<FileSystemHandle|null>|null}
 */
function droppedHandleOf(item) {
  if (typeof item?.getAsFileSystemHandle !== 'function') return null;
  try {
    return Promise.resolve(item.getAsFileSystemHandle()).then(found => found ?? null, () => null);
  } catch {
    return null;
  }
}

/**
 * How a dropped folder's files are listed. A folder is read as a store
 * folder; one that is not is refused by the reader, which says what it
 * lacks. Chromium lists a dropped folder faster through its handle than
 * through its entries, whose calls its file system answers one at a time
 * however many are asked at once (measured: 23_decisions_partial_reading.md),
 * so its handle is read where the drop gave one.
 *
 * @param {FileSystemDirectoryEntry} entry
 * @param {Promise<FileSystemHandle|null>|null} handle
 * @returns {(options?: {signal?: AbortSignal|null}) => Promise<File[]>}
 */
const listingOf = (entry, handle) => async ({ signal = null } = {}) => {
  const folder = handle === null ? null : await handle;
  return folder?.kind === 'directory' ? readFolderHandle(folder, { signal }) : readFolderEntry(entry, { signal });
};

/** One of several items dropped: its name, and its file or how its folder is listed. */
function itemDropped(item) {
  const entry = item.webkitGetAsEntry?.() ?? null;
  if (entry?.isDirectory) return { name: entry.name, content: listingOf(entry, droppedHandleOf(item)) };
  const file = item.getAsFile?.() ?? null;
  return { name: file?.name ?? '', content: file };
}

/**
 * What several items dropped at once are: the folder they would lie in,
 * where their names say that they belong together (samples, a matrix with
 * its lists) or a folder is among them, whose files say what it is.
 *
 * @param {ReadonlyArray<{name: string, content: File|((options?: {signal?: AbortSignal|null}) => Promise<File[]>)|null}>} dropped
 */
function droppedTogether(dropped) {
  const names = dropped.map(({ name }) => name);
  const folders = dropped.filter(({ content }) => typeof content === 'function');
  const readable = dropped.every(({ content }) => content !== null) && names.every(name => cellucidFileOfName(name) === null);
  // A store is a dataset of its own, whatever lies beside it.
  const stores = names.some(name => folderFormatOfName(name) !== null || localFileLayout({ name }) === 'zip');
  if (!readable || stores || (folders.length === 0 && folderFormatOfPaths(names) === null && sampleFilesOf(names) === null)) {
    const alone = dropped.filter(({ name, content }) => typeof content === 'function' || localFileLayout({ name }) !== null);
    return refusal(`${formatCountOf(dropped.length, 'item')} were dropped, and they do not open together. Drop ${alone.length === 1 ? `${alone[0].name} alone` : 'one of them'}.`);
  }
  // Called after its samples: a matrix's lists and a sheet beside them are none.
  const called = dropped.filter(({ name, content }) => typeof content === 'function' || isFolderMarkerName('mtx', name) || localFileLayout({ name }) !== null)
    .map(({ name, content }) => (typeof content === 'function' ? name : name.replace(/\.(gz|bz2|xz)$/i, '').replace(/\.[a-z0-9]+$/i, '')));
  const label = called.length < 3 ? called.join(' + ') : `${called[0]} + ${formatCount(called.length - 1)} more`;
  return Object.freeze({
    kind: 'folder',
    label,
    readFiles: options => readTogether(label, dropped.map(({ content }) => content), options),
    // No handle is of all of them.
    handle: null,
  });
}

/**
 * Decide what a drop is. It must run inside the `drop` event: the items of a
 * DataTransfer are readable only while that event is dispatched.
 *
 * `readFiles` yields what was dropped (a folder's every file, listed
 * concurrently, `data/local-folder.js`, through its handle where the drop
 * gave one; `signal` stops the listing).
 * `handle` is the browser's handle of the dropped file or folder where it
 * gives one (Chromium's `getAsFileSystemHandle`), so it can be kept for a
 * reopen (`app/library/local-file-handles.js`); null elsewhere, and its promise
 * answers null when the browser has none for this item.
 *
 * @param {DataTransfer} dataTransfer
 * @returns {Readonly<
 *   {kind: 'file'|'zip'|'folder', label: string,
 *     readFiles: (options?: {signal?: AbortSignal|null}) => Promise<ArrayLike<File>>,
 *     handle: Promise<FileSystemHandle|null>|null} |
 *   {kind: 'library'|'session', label: string, file: File} |
 *   {kind: 'table', label: string, files: File[], refused: {kind: 'refused', message: string}} |
 *   {kind: 'refused', message: string}
 * >} `library`: a library file of My datasets, to import; `refused`: what is said of a table of nothing shown
 */
export function describeDatasetDrop(dataTransfer) {
  const items = dataTransfer.items == null
    ? null
    : Array.from(dataTransfer.items).filter(item => item.kind === 'file');
  const looseFiles = Array.from(dataTransfer.files ?? []);
  const count = items === null ? looseFiles.length : items.length;
  if (count === 0) {
    return refusal(`Nothing that can be opened was dropped. ${WHAT_CAN_BE_DROPPED}`);
  }
  if (count > 1) {
    const dropped = items === null ? looseFiles.map(file => ({ name: file.name, content: file })) : items.map(itemDropped);
    const together = droppedTogether(dropped);
    // The receptors of a study are a table a sample, and are read together.
    const tables = together.kind === 'refused' && dropped.every(({ name, content }) => content instanceof File && namesTable(name));
    return tables ? Object.freeze({ kind: 'table', label: dropped[0].name, files: dropped.map(({ content }) => content), refused: together }) : together;
  }

  const item = items === null ? null : items[0];
  const entry = typeof item?.webkitGetAsEntry === 'function'
    ? item.webkitGetAsEntry()
    : null;
  const handle = droppedHandleOf(item);
  if (entry?.isDirectory) return Object.freeze({ kind: 'folder', label: entry.name, readFiles: listingOf(entry, handle), handle });

  const file = item === null ? looseFiles[0] : item.getAsFile();
  if (file === null || file === undefined) {
    return refusal(`The dropped item could not be read. ${WHAT_CAN_BE_DROPPED}`);
  }
  // Cellucid's own files are no dataset: a library file is imported, a session file loaded (its dataset with it).
  const own = cellucidFileOfName(file.name);
  if (own !== null) return Object.freeze({ kind: own.id, label: file.name, file });
  const readFiles = async () => [file];
  const layout = localFileLayout(file);
  if (layout !== null) return Object.freeze({ kind: layout, label: file.name, readFiles, handle });
  const refused = refusal(`"${file.name}" is not a file Cellucid can open. ${stepBeforeOpening(file.name)?.step ?? WHAT_CAN_BE_DROPPED}`);
  // A table is no dataset, and may hold facts about the donors or samples of the one shown.
  return namesTable(file.name) ? Object.freeze({ kind: 'table', label: file.name, files: [file], refused }) : refused;
}

/**
 * Make the whole viewer a drop target for datasets.
 *
 * @param {object} options
 * @param {Document} options.documentOwner
 * @param {HTMLElement} options.overlay Shown while files are dragged over the page.
 * @param {(drop: {kind: string, label: string,
 *   readFiles: (options?: {signal?: AbortSignal|null}) => Promise<ArrayLike<File>>,
 *   handle: Promise<FileSystemHandle|null>|null}) => void} options.openDataset
 * @param {(file: File) => void} options.importLibrary A library file of My datasets dropped: its import.
 * @param {(file: File) => void} options.openSession A session file dropped: loaded as the Session's Open… loads one, its dataset with it.
 * @param {(files: File[], refused: () => void) => void} options.openTable Tables dropped: facts about the dataset shown,
 *   or `refused`, where there is no dataset or the file is no table.
 * @param {(message: string) => void} options.refuse
 * @returns {() => void} Retires the drop target.
 */
export function initDatasetDrop({ documentOwner, overlay, openDataset, importLibrary, openSession, openTable, refuse }) {
  if (
    documentOwner === null ||
    typeof documentOwner?.addEventListener !== 'function' ||
    documentOwner.documentElement?.dataset === undefined
  ) {
    throw new TypeError('Dataset drop requires the owning document.');
  }
  if (overlay === null || typeof overlay !== 'object' || !('hidden' in overlay)) {
    throw new TypeError('Dataset drop requires its overlay element.');
  }
  if (typeof openDataset !== 'function' || typeof importLibrary !== 'function' || typeof openSession !== 'function' || typeof openTable !== 'function' || typeof refuse !== 'function') {
    throw new TypeError('Dataset drop requires openDataset, importLibrary, openSession, openTable and refuse.');
  }
  const view = documentOwner.defaultView;
  const lifecycle = new AbortController();
  let idleTimer = null;

  const hideOverlay = () => {
    if (idleTimer !== null) {
      view.clearTimeout(idleTimer);
      idleTimer = null;
    }
    overlay.hidden = true;
  };
  // `dragleave` is unreliable at the window edge across engines, while a drag
  // over the page reports `dragover` continuously. The overlay therefore
  // retires shortly after the last one.
  const showOverlay = () => {
    overlay.hidden = false;
    if (idleTimer !== null) view.clearTimeout(idleTimer);
    idleTimer = view.setTimeout(hideOverlay, DRAG_IDLE_MS);
  };

  const onDragOver = event => {
    if (!carriesFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    showOverlay();
  };
  const onDrop = event => {
    if (!carriesFiles(event.dataTransfer)) return;
    event.preventDefault();
    hideOverlay();
    const drop = describeDatasetDrop(event.dataTransfer);
    if (drop.kind === 'refused') {
      refuse(drop.message);
      return;
    }
    closeWelcome();
    if (drop.kind === 'library') {
      importLibrary(drop.file);
      return;
    }
    if (drop.kind === 'session') {
      openSession(drop.file);
      return;
    }
    if (drop.kind === 'table') {
      openTable(drop.files, () => refuse(drop.refused.message));
      return;
    }
    openDataset(drop);
  };

  const listenerOptions = { signal: lifecycle.signal };
  documentOwner.addEventListener('dragenter', onDragOver, listenerOptions);
  documentOwner.addEventListener('dragover', onDragOver, listenerOptions);
  documentOwner.addEventListener('drop', onDrop, listenerOptions);
  documentOwner.addEventListener('dragend', hideOverlay, listenerOptions);
  documentOwner.documentElement.dataset[DATASET_DROP_READY_ATTRIBUTE] =
    DATASET_DROP_READY_VALUE;

  return function destroyDatasetDrop() {
    lifecycle.abort();
    hideOverlay();
    delete documentOwner.documentElement.dataset[DATASET_DROP_READY_ATTRIBUTE];
  };
}

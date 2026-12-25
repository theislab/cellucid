/**
 * @fileoverview My datasets in Session › Open data: the menu of the five
 * most recent (`menu.js`) and All… (`dialog.js`), drawn from the list this
 * browser keeps (`app/library/my-datasets.js`), the saved states of
 * histories (`app/history/current.js`, `autosave.js`), the files of this
 * computer whose handle is kept (`app/library/local-file-handles.js`) and
 * what the Stored machinery keeps (`data/anndata/transcode/space.js`).
 *
 * Opening a dataset of the list runs inside the person's click:
 *
 * - a link or a server opens through its connection
 *   (`openDatasetSource`), a file or folder of this computer through its
 *   kept handle (`reopenLocalFile`: the browser asks for leave to read it
 *   then, unless given); either with the cells it was last open with when
 *   they were chosen (`reopenRequestOf`, the next opening's request,
 *   withdrawn when the opening ends without taking it);
 * - a file or folder this browser keeps no handle of is chosen again: the
 *   click opens the browser's dialog for it (`pickLocal`);
 * - a dataset chosen from the menu, or from the start's list
 *   (`ui/onboarding/start.js`), goes on with the work on it
 *   (`goOnWith`: `history/dataset-history.js`);
 * - in All…, Open offers that work, and Continue opens the dataset (a file
 *   through its handle, in the click), then its latest saved state
 *   (`openSavedState`, which opens a dataset first when another is shown),
 *   so the history is put back at once, never offered.
 *
 * All… also writes and reads library files (`app/library/library-file.js`):
 * Export downloads a `.cellucid-library` of the datasets and saved states
 * ticked; Import adds those of one beside what is kept. A library file
 * dropped on the page or chosen in Open… › File… is imported the same way
 * (`importLibraryFile`), in All….
 *
 * What the list shows follows every change: a dataset recorded or
 * forgotten, another dataset shown, a handle kept or forgotten, and, while
 * All… is open, a saved state written or removed, the history shown and
 * what is stored.
 *
 * @module ui/modules/my-datasets
 */

import {
  forgetMyDatasets, listMyDatasets, myDatasets, onMyDatasetsChange, readMyDatasets, reopenRequestOf,
} from '../../../library/my-datasets.js';
import { listLocalFiles, localHandlesAvailable, onLocalFilesChange } from '../../../library/local-file-handles.js';
import { rememberTabDataset } from '../../../library/last-dataset.js';
import { markInFile, onSavedStatesChange, readSavedStates } from '../../../history/autosave.js';
import { LIBRARY_FILE_EXTENSION, exportLibrary, importLibrary } from '../../../library/library-file.js';
import { downloadBlob, fileTimestamp } from '../../../utils/download.js';
import { getSavedHistories, subscribeCurrentHistory } from '../../../history/current.js';
import { keptStoragePlace, listKeptStores } from '../../../../data/anndata/transcode/space.js';
import { onKeptChange } from '../../../../data/kept/catalog.js';
import { setNextCellSubsetRequest, withdrawNextCellSubsetRequest } from '../../../../data/cell-subset-policy.js';
import { notices } from '../../../../utils/notices.js';
import { STORAGE_SILENT } from '../../../../utils/indexed-db-open.js';
import { askDatabase, askStorage, readParts } from '../../../../utils/storage-wait.js';
import { initMyDatasetsMenu } from './menu.js';
import { createMyDatasetsDialog } from './dialog.js';
import { datasetKind, reopenWay } from './model.js';
import { PLACES } from '../../../../words/place-names.js';
import { createListenerSet } from '../../../../utils/listener-set.js';
import { resolveMyDataset } from '../../../actions/targets/datasets.js';

/**
 * Open a dataset of the list with `open`, the cells it was last open with
 * the next opening's request when another dataset is shown
 * (`reopenRequestOf`): withdrawn when the opening ends without taking it.
 * `open` is called at once (inside a person's click, a file's leave to read
 * it is asked in it). The list's own Open and an agent's `dataset.open`
 * (`dataset-open-action.js`) both open this way.
 *
 * @template T
 * @param {{openCells: Object|null}} entry
 * @param {boolean} opensAnother - another dataset is shown now
 * @param {() => Promise<T>} open
 * @returns {Promise<T>}
 */
export async function openWithLastCells(entry, opensAnother, open) {
  const request = opensAnother ? reopenRequestOf(entry.openCells) : null;
  const held = request === null ? null : setNextCellSubsetRequest(request);
  try {
    return await open();
  } finally {
    if (held !== null) withdrawNextCellSubsetRequest(held);
  }
}

/** The page's My datasets' import of a library file, while it is initialized. */
let pageImport = null;

/**
 * Import a library file chosen outside All… (dropped on the page, or in
 * Open… › File…, `dataset-connections.js`): All… opens, and imports it as
 * its Import… does, saying in its status line what was added.
 *
 * @param {File} file
 */
export function importLibraryFile(file) {
  if (pageImport !== null) {
    pageImport(file);
    return;
  }
  notices.error(`${file.name} could not be imported: this page shows no ${PLACES.myDatasets.name}.`, { category: 'data' });
}

/** What the status line says of a list kept for this page only, or until the window closes. */
const KEPT_FOR_THIS_PAGE = 'Kept for this page only: this window keeps nothing for this site.';
const KEPT_UNTIL_WINDOW_CLOSES = 'Kept only until this window closes.';

/**
 * @param {{
 *   menu: {root: HTMLElement, button: HTMLButtonElement, menu: HTMLElement, status: HTMLElement},
 *   dialog: {dialog: HTMLDialogElement, filter: HTMLInputElement, status: HTMLElement, list: HTMLElement, empty: HTMLElement},
 * }} dom
 * @param {{
 *   currentId: () => string|null,
 *   onDatasetChange: (listener: () => void) => (() => void),
 *   openDatasetSource: (record: Object, options?: {name?: string|null}) => Promise<boolean>,
 *   reopenLocalFile: (datasetId: string) => Promise<boolean>,
 *   pickLocal: (kind: 'file'|'folder') => Promise<import('../local-picks.js').LocalPick|null>,
 *   openLocalPick: (pick: import('../local-picks.js').LocalPick) => Promise<boolean>,
 *   openSavedState: (id: string) => Promise<{opened: boolean, problem: string|null, code: string|null}>,
 *   goOnWith?: (id: string, opened: Promise<unknown>) => void,
 *   library?: ReturnType<typeof myDatasets>,
 *   view?: Window,
 *   now?: () => number,
 * }} options - `currentId`: the identity of the dataset shown; `onDatasetChange`: be told when
 *   another is shown; the openers are the dataset controls' and the session controls'
 * @returns {{openAll: (opener?: HTMLElement|null) => void, refresh: () => Promise<void>, destroy: () => void,
 *   open: (entry: Object, options?: {goesOn?: boolean, chosen?: () => void, picked?: import('../local-picks.js').LocalPick|null}) => Promise<boolean>,
 *   follow: (listener: (view: Object) => void) => (() => void)}} `open`: a dataset of the list, inside the person's
 *   click; `goesOn`: with the work on it; `chosen`: told once nothing more is asked before it opens (a file chosen
 *   again was chosen); `picked`: the file chosen again in the click already, null for none; it resolves whether it is shown. `follow`: hear the list at each change of it, as the menu
 *   draws it (`menu.js` `render`)
 */
export function initMyDatasets(dom, {
  currentId, onDatasetChange, openDatasetSource, reopenLocalFile, pickLocal, openLocalPick, openSavedState, goOnWith = () => {},
  library = myDatasets(), view = globalThis, now = Date.now, actions = null,
}) {
  for (const [name, value] of Object.entries({ currentId, onDatasetChange, openDatasetSource, reopenLocalFile, pickLocal, openLocalPick, openSavedState })) {
    if (typeof value !== 'function') throw new TypeError(`My datasets needs ${name}().`);
  }
  const handlesAvailable = localHandlesAvailable(view);
  /** The datasets whose file's handle is kept, as last read; null while the storage has not said. @type {Set<string>|null} */
  let handles = null;
  let destroyed = false;
  let generation = 0;
  /**
   * Whether this window keeps what the site stores beyond it (asked once: a
   * private window does not); taken for one that does until the browser
   * answers, and by that answer from then on, so that no slow answer to
   * another question takes the note away again.
   */
  let lasting = true;
  const lastingWindow = keptStoragePlace().then(place => place.available !== false, () => true).then(answer => (lasting = answer));
  const way = entry => reopenWay(entry, { handlesAvailable, handles });

  function failed(entry, error) {
    console.error(`[My datasets] Opening ${entry.name} failed:`, error);
    notices.error(`${entry.name} could not be opened from My datasets.`, {
      category: 'data',
      details: error instanceof Error ? error.message : String(error),
    });
  }

  /** Choose a file or folder again, inside the click, and open what was chosen. */
  async function chooseAgain(entry, chosen, picked) {
    const pick = picked === undefined ? await pickLocal(datasetKind(entry) === 'folder' ? 'folder' : 'file') : picked;
    if (pick === null || destroyed) return false;
    chosen();
    return openLocalPick(pick);
  }

  /**
   * Open `entry` again (with `state`: then its saved state; `goesOn`: with
   * the work on it). Runs inside the person's click: a file's leave to read
   * it is asked in it.
   *
   * @returns {Promise<boolean>} Whether it is shown; a failure is said
   */
  function open(entry, { state = null, goesOn = false, chosen = () => {}, picked = undefined } = {}) {
    if (destroyed) return Promise.resolve(false);
    // One of its places chosen (All…'s other places) opens from there, whichever it is open from.
    const opensAnother = currentId() !== entry.id;
    const choosesAgain = picked !== undefined || way(entry) === 'choose';
    const opening = choosesAgain ? chooseAgain(entry, chosen, picked) : openWithLastCells(entry, opensAnother, async () => {
      if (entry.source.kind === 'file' && opensAnother) {
        // In the click: the browser asks for leave to read it now, not after a later await.
        const opened = await reopenLocalFile(entry.source.dataset);
        if (!opened || state === null) return opened;
      } else if (state === null) {
        return openDatasetSource(entry.source, { name: entry.name });
      } else if (opensAnother && state.dataset.id !== entry.id) {
        // A state kept while the same data were open from elsewhere continues on this entry, not there.
        if (!await openDatasetSource(entry.source, { name: entry.name })) return false;
      }
      // Its history at once: the saved state opens its dataset first when another is shown.
      return (await openSavedState(state.id)).opened;
    });
    if (!choosesAgain) chosen();
    if (goesOn) goOnWith(entry.id, opening);
    return opening.catch(error => {
      failed(entry, error);
      return false;
    });
  }

  /** Forget, as the row's Forget does: the dataset with every place it opens from, its files' handles, its saved states only when asked. */
  async function forget(entry, { savedStates }) {
    return forgetMyDatasets(entry.ways.map(way => way.id), { savedStates, library });
  }

  // An agent's, a notebook's or a replay's Forget (`my-datasets.forget`), by the name the list shows.
  const unprovide = actions === null ? () => {} : actions.provide('my-datasets.forget', async ({ name, saved_states: savedStates }) => {
    const entry = resolveMyDataset(name, await readMyDatasets(library), 'my-datasets.forget');
    const forgotten = await forget(entry, { savedStates });
    return { name: entry.name, handles: forgotten.handles, saved_states: forgotten.savedStates, held: forgotten.savedStatesHeld };
  });

  const menu = initMyDatasetsMenu(dom.menu, {
    onChoose: entry => void open(entry, { goesOn: true }),
    onAll: opener => openAll(opener),
  });
  const dialog = createMyDatasetsDialog(dom.dialog, {
    onOpen: (entry, state) => void open(entry, { state }),
    onForget: (entry, options) => forget(entry, options),
    onExport: async ({ datasets, savedStates }, { signal }) => {
      const chosen = new Set(datasets);
      const ways = (await readMyDatasets(library)).filter(entry => chosen.has(entry.id)).flatMap(entry => entry.ways.map(way => way.id));
      const written = await exportLibrary({ datasets: ways, savedStates, library, signal });
      downloadBlob(written.blob, `cellucid-library-${fileTimestamp()}${LIBRARY_FILE_EXTENSION}`, { signal });
      // The person has the file from here on, and the export is over: no Cancel is offered while this is noted.
      markInFile(written.whole).catch(error => console.error('[My datasets] The saved states in the file could not be marked so:', error));
      return written;
    },
    onImport: file => importLibrary(file, { library }),
  });

  /** The saved states, the history shown marked (`current`); null while the storage gives no answer. */
  async function savedStates(late) {
    const published = getSavedHistories();
    try {
      return await (published === null ? readSavedStates(undefined, { late }) : published.list({ late }));
    } catch (error) {
      return error?.code === STORAGE_SILENT ? null : [];
    }
  }

  /**
   * What the list and All… last drew. Their entries are read from storage,
   * which takes a while; the dataset open now is known at once, so a change
   * of it is drawn in its own task from what was read (`markCurrent`): the
   * dataset that just opened is never offered as one to open, nor the one
   * it replaced refused, while the read goes on.
   */
  let drawn = null;
  const followers = createListenerSet('the list of datasets');
  /** The list as last drawn: in the menu, and by whoever else shows it (`follow`). */
  function drawList() {
    menu.render(drawn.menu);
    followers.notify(drawn.menu);
  }

  async function refresh() {
    if (destroyed) return;
    const mine = ++generation;
    const all = dialog.isOpen;
    const show = parts => { if (!destroyed && mine === generation) draw(parts); };
    // A part with no answer yet is null: what a window shows of it stands (`standingView`).
    show(await readParts({
      listed: late => askDatabase(globalThis, () => listMyDatasets(library), null, late),
      saved: late => (all ? savedStates(late) : []),
      local: late => (handlesAvailable ? askDatabase(globalThis, () => listLocalFiles(), null, late) : []),
      kept: late => (all ? askStorage(globalThis, () => listKeptStores(), null, late).catch(() => []) : []),
      lastingHere: late => askStorage(globalThis, () => lastingWindow, lasting, late),
    }, show));
  }

  /** Draw what a refresh read, in the list and, while it is open, All…. */
  function draw({ listed, saved, local, kept, lastingHere }) {
    const all = dialog.isOpen;
    handles = local === null ? null : new Set(local.map(file => file.key));
    const note = !library.lasting ? KEPT_FOR_THIS_PAGE : lastingHere ? '' : KEPT_UNTIL_WINDOW_CLOSES;
    const at = now();
    const id = currentId();
    drawn = { menu: { entries: listed, currentId: id, now: at, way, note }, dialog: all ? { entries: listed, saved, kept, currentId: id, way, now: at } : null };
    drawList();
    if (drawn.dialog !== null && dialog.isOpen) dialog.render(drawn.dialog);
  }

  /** Draw again what was read, with the dataset open now marked. */
  function markCurrent() {
    const id = currentId();
    if (destroyed || drawn === null || drawn.menu.currentId === id) return;
    drawn = { menu: { ...drawn.menu, currentId: id }, dialog: drawn.dialog === null ? null : { ...drawn.dialog, currentId: id } };
    drawList();
    if (drawn.dialog !== null && dialog.isOpen) dialog.render(drawn.dialog, { read: false });
  }

  function openAll(opener = null) {
    if (destroyed) return;
    dialog.open(opener);
    void refresh();
  }

  // Saved states, the history shown (which saved state is its own) and what
  // is stored are drawn by All… alone: read again while it is open (a step
  // writes the autosave, so not at every step otherwise).
  const whileAllOpen = () => {
    if (dialog.isOpen) void refresh();
  };
  const stops = [
    onMyDatasetsChange(() => void refresh(), library),
    onLocalFilesChange(() => void refresh()),
    onDatasetChange(() => {
      rememberTabDataset(currentId());
      markCurrent();
      void refresh();
    }),
    onSavedStatesChange(whileAllOpen),
    subscribeCurrentHistory(whileAllOpen),
    onKeptChange(whileAllOpen),
  ];
  void refresh();

  const importHere = file => {
    if (destroyed) return;
    openAll();
    void dialog.importFile(file);
  };
  pageImport = importHere;

  return {
    open: (entry, options) => open(entry, options),
    openAll,
    refresh,
    follow(listener) {
      if (drawn !== null) listener(drawn.menu);
      return followers.add(listener);
    },
    destroy() {
      destroyed = true;
      unprovide();
      if (pageImport === importHere) pageImport = null;
      for (const stop of stops) stop();
      menu.destroy();
      dialog.destroy();
    },
  };
}

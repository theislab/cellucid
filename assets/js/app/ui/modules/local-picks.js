/**
 * @fileoverview The browser's own dialog for a file or a folder of this
 * computer: `pick(kind)` opens it inside the person's click and answers with
 * what was chosen, or null when it was closed without a choice.
 *
 * A browser opens that dialog only for a few seconds after a press, and says
 * nothing where it does not. So it is asked for in the press itself, whatever
 * else the choice then waits for: the start asks before the page's
 * data controls exist (`onboarding/start.js`). The page's two file
 * inputs therefore have one owner, made with whoever asks first
 * (`localPicksOf`), and a choice is heard once.
 *
 * Where the browser gives the page a handle of what is chosen
 * (`localHandlesAvailable`), its pickers are asked, so the choice reopens
 * with one click later (`app/library/local-file-handles.js`); elsewhere, and
 * where a policy blocks those pickers, the page's file inputs.
 *
 * The pickers are asked for every file: a filter would have to leave out
 * the endings they refuse (longer than 16 characters, as a session file's
 * and a library file's are), and hide those files from the person. A file
 * nothing here opens is refused by name once it is chosen.
 *
 * @module ui/modules/local-picks
 */

import { localHandlesAvailable } from '../../library/local-file-handles.js';
import { filePickerAccept } from '../../../data/input-formats.js';
import { setControlAvailability } from '../../utils/control-availability.js';
import { isCancellation, onAbort } from '../../../utils/abort.js';

/**
 * What was chosen. `files`: the file, or the folder's files as the folder
 * input lists them; null for a folder chosen by its handle, which is listed
 * when it is opened. `handle`: null where the browser gives none.
 *
 * @typedef {{kind: 'file'|'folder', name: string, files: File[]|null, handle: FileSystemHandle|null}} LocalPick
 */

/** The name of a choice made with a file input: the file, or the folder its files are of. */
function nameOfFiles(files) {
  const [first] = files;
  const path = first.webkitRelativePath ?? '';
  return path.includes('/') ? path.split('/')[0] : first.name;
}

/**
 * @typedef {Object} LocalPicks
 * @property {(kind: 'file'|'folder') => Promise<LocalPick|null>} pick - Call it inside the click: a browser opens its
 *   dialog in no other moment
 * @property {(onPick: (pick: LocalPick) => void, signal: AbortSignal) => void} hear - `onPick` hears a choice that
 *   arrived at an input nobody opened it for (a file given to it by the browser), until `signal` ends; whoever waits
 *   for a choice then gets none
 */

/** The owner of a page's inputs, by its file input. @type {WeakMap<HTMLInputElement, LocalPicks>} */
const owners = new WeakMap();

/**
 * The picks of the page these inputs are of.
 *
 * @param {{fileInput: HTMLInputElement, folderInput: HTMLInputElement, view: (Window & typeof globalThis)|null}} page
 * @returns {LocalPicks}
 */
export function localPicksOf(page) {
  let picks = owners.get(page.fileInput);
  if (picks === undefined) owners.set(page.fileInput, picks = createLocalPicks(page));
  return picks;
}

/** @returns {LocalPicks} */
function createLocalPicks({ fileInput, folderInput, view }) {
  /** Who waits for the choice of each input. @type {Map<'file'|'folder', (pick: LocalPick|null) => void>} */
  const waiting = new Map();
  /** Who hears what nobody waits for. @type {((pick: LocalPick) => void)|null} */
  let heardBy = null;
  /** Whether the page's controls went. */
  let ended = false;
  // File… offers every single-file format the registry names, and Cellucid's own files.
  fileInput.accept = filePickerAccept();

  function answer(kind, pick) {
    const waiter = waiting.get(kind);
    waiting.delete(kind);
    if (waiter !== undefined) waiter(pick);
    else if (pick !== null) heardBy?.(pick);
  }

  for (const [kind, input] of /** @type {Array<['file'|'folder', HTMLInputElement]>} */ ([['file', fileInput], ['folder', folderInput]])) {
    input.addEventListener('change', () => {
      const files = [...input.files ?? []];
      // The same file chosen again is a change again.
      input.value = '';
      if (files.length > 0) answer(kind, { kind, name: nameOfFiles(files), files, handle: null });
    });
    input.addEventListener('cancel', () => answer(kind, null));
  }

  /** @returns {Promise<LocalPick|null>} */
  function pickWithInput(kind) {
    // A dialog still waited for was closed in a browser that does not say so.
    waiting.get(kind)?.(null);
    const input = kind === 'folder' ? folderInput : fileInput;
    // Served off until the data controls hear what arrives at it; this choice is waited for.
    setControlAvailability(input, null);
    return new Promise(resolve => {
      waiting.set(kind, resolve);
      input.click();
    });
  }

  return Object.freeze({
    async pick(kind) {
      if (!localHandlesAvailable(view)) return pickWithInput(kind);
      try {
        if (kind === 'folder') {
          const handle = await view.showDirectoryPicker({ mode: 'read' });
          return { kind, name: handle.name, files: null, handle };
        }
        const [handle] = await view.showOpenFilePicker();
        return { kind, name: handle.name, files: [await handle.getFile()], handle };
      } catch (error) {
        if (isCancellation(error)) return null;
        // A policy blocks the pickers; the same click still opens an input's dialog.
        if ((error?.name === 'SecurityError' || error?.name === 'NotAllowedError') && !ended) return pickWithInput(kind);
        throw error;
      }
    },
    hear(onPick, signal) {
      heardBy = onPick;
      ended = false;
      onAbort(signal, () => {
        if (heardBy !== onPick) return;
        heardBy = null;
        ended = true;
        for (const kind of [...waiting.keys()]) answer(kind, null);
      });
    },
  });
}

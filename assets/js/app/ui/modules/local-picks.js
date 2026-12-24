/**
 * @fileoverview The browser's own dialog for a file or a folder of this
 * computer: `pick(kind)` opens it inside the person's click and answers with
 * what was chosen, or null when it was closed without a choice.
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
 * @param {{fileInput: HTMLInputElement, folderInput: HTMLInputElement, view: (Window & typeof globalThis)|null,
 *   signal: AbortSignal, onPick: (pick: LocalPick) => void}} options - `onPick`: hears a choice that arrived at an
 *   input nobody opened it for (a file given to it by the browser)
 * @returns {{pick: (kind: 'file'|'folder') => Promise<LocalPick|null>}}
 */
export function createLocalPicks({ fileInput, folderInput, view, signal, onPick }) {
  /** Who waits for the choice of each input. @type {Map<'file'|'folder', (pick: LocalPick|null) => void>} */
  const waiting = new Map();

  function answer(kind, pick) {
    const waiter = waiting.get(kind);
    waiting.delete(kind);
    if (waiter !== undefined) waiter(pick);
    else if (pick !== null) onPick(pick);
  }

  for (const [kind, input] of /** @type {Array<['file'|'folder', HTMLInputElement]>} */ ([['file', fileInput], ['folder', folderInput]])) {
    input.addEventListener('change', () => {
      const files = [...input.files ?? []];
      // The same file chosen again is a change again.
      input.value = '';
      if (files.length > 0) answer(kind, { kind, name: nameOfFiles(files), files, handle: null });
    }, { signal });
    input.addEventListener('cancel', () => answer(kind, null), { signal });
  }
  onAbort(signal, () => {
    for (const kind of [...waiting.keys()]) answer(kind, null);
  });

  /** @returns {Promise<LocalPick|null>} */
  function pickWithInput(kind) {
    // A dialog still waited for was closed in a browser that does not say so.
    waiting.get(kind)?.(null);
    return new Promise(resolve => {
      waiting.set(kind, resolve);
      (kind === 'folder' ? folderInput : fileInput).click();
    });
  }

  return Object.freeze({
    /** Call it inside the click: a browser opens its dialog in no other moment. */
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
        if ((error?.name === 'SecurityError' || error?.name === 'NotAllowedError') && !signal.aborted) return pickWithInput(kind);
        throw error;
      }
    },
  });
}

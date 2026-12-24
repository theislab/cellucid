/**
 * @fileoverview The control of a method's option of kind `dataset`: the
 * reference a method reads beside the dataset open (`reference.js`), named
 * as Open names a dataset.
 *
 * - **The name**, typed: a sample, a dataset of My datasets, a link, or a path the page's host reads
 *   (nothing while the box is empty).
 * - **One status line** under it, which the row keeps (`setStatus`): what
 *   the name opens (its kind before it is open, its cells once open), or
 *   that it is not open, in a few words of a known length on one line; the
 *   rest (its title, why, and what to do) is behind the (i) beside it
 *   (`createDetailedStatusLine`), under the option's tip.
 * - **Pick…**, for a file or folder of this computer: the browser reads
 *   such a file only once the person picks it where it keeps no handle to
 *   it (Firefox, Safari), and the file picked is held for the tab
 *   (`reference.js` `hold`). The control is the same in every browser; the
 *   button shows where the name is such a file.
 * - **Let go**, where the line is of the reference the page keeps open from
 *   the last mapping (`reference.js` `keepLast`): its memory given back.
 *
 * @module app/compute/ui/reference-field
 */

import { buttonClassName, createDetailedStatusLine, createField } from '../../ui/components/controls.js';
import { focusField } from '../../ui/core/focus-field.js';
import { lowerFirst } from '../../../utils/text-case.js';

/**
 * @typedef {Object} ReferenceStatus - What the status line says of the name
 * @property {string} line - A few words of a known length: the reference's kind, its cells once open, or that it is not open
 * @property {string} [detail] - The rest, behind the line's (i): its title, why, and what to do
 * @property {'muted'|'danger'} [tone]
 * @property {{folder: boolean, label: string, onFiles: (files: File[]) => void}|null} [pick] - Pick…, for a file
 *   (`folder` false) or a folder of this computer: `label` names it, `onFiles` takes what the person picked
 * @property {{label: string, onClick: () => void}|null} [letGo] - Let go, for the reference the page keeps open:
 *   `label` names it
 */

/**
 * @param {{entry: {key: string, label: string, tip: string, defaultText?: string}, value: string|null,
 *   onChange: (value: string|null) => void}} options
 * @returns {{root: HTMLElement, set: (value: string|null) => void, setStatus: (status: ReferenceStatus|null) => void,
 *   markInvalid: (reason: string|null) => void, focus: () => void, destroy: () => void}}
 */
export function createReferenceField({ entry, value, onChange }) {
  const abort = new AbortController();
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'obs-select';
  input.name = entry.key;
  input.spellcheck = false;
  input.autocomplete = 'off';
  if (typeof entry.defaultText === 'string') input.placeholder = entry.defaultText;
  input.value = value ?? '';
  input.addEventListener('change', () => {
    const text = input.value.trim();
    onChange(text === '' ? null : text);
  }, { signal: abort.signal });

  const root = createField({ label: entry.label, control: input, tip: entry.tip, className: 'reference-field' });
  const status = createDetailedStatusLine({ tip: entry.tip, label: `About the ${lowerFirst(entry.label)} named` });
  const pick = document.createElement('button');
  pick.type = 'button';
  pick.className = buttonClassName('secondary', 'reference-pick');
  pick.textContent = 'Pick…';
  pick.hidden = true;
  const files = document.createElement('input');
  files.type = 'file';
  files.hidden = true;
  const letGo = document.createElement('button');
  letGo.type = 'button';
  letGo.className = buttonClassName('secondary', 'reference-let-go');
  letGo.textContent = 'Let go';
  letGo.hidden = true;
  // Pick… and Let go beside the line and its (i), in the line's row.
  status.line.parentElement?.append(pick, files, letGo);
  root.append(status.root);

  /** What the person picked goes to the pick of the status that offered it. */
  let offered = null;
  /** The reference Let go lets go of, as the status that offered it says. */
  let releasing = null;
  pick.addEventListener('click', () => files.click(), { signal: abort.signal });
  letGo.addEventListener('click', () => releasing?.onClick(), { signal: abort.signal });
  files.addEventListener('change', () => {
    const picked = Array.from(files.files ?? []);
    files.value = '';
    if (picked.length > 0 && offered !== null) offered.onFiles(picked);
  }, { signal: abort.signal });

  return {
    root,
    set(next) {
      if (document.activeElement !== input) input.value = next ?? '';
    },
    setStatus(next) {
      status.set(next?.line ?? '', next?.detail ?? '', next?.tone ?? 'muted');
      offered = next?.pick ?? null;
      pick.hidden = offered === null;
      if (offered !== null) {
        pick.setAttribute('aria-label', offered.label);
        pick.title = offered.label;
        // A folder (a Zarr store) is picked whole; a file alone.
        files.toggleAttribute('webkitdirectory', offered.folder);
      }
      releasing = next?.letGo ?? null;
      letGo.hidden = releasing === null;
      if (releasing !== null) {
        letGo.setAttribute('aria-label', releasing.label);
        letGo.title = releasing.label;
      }
    },
    markInvalid(reason) {
      if (reason === null) {
        input.removeAttribute('aria-invalid');
        input.removeAttribute('title');
      } else {
        input.setAttribute('aria-invalid', 'true');
        input.title = reason;
      }
    },
    focus: () => focusField(input),
    destroy: () => abort.abort(),
  };
}

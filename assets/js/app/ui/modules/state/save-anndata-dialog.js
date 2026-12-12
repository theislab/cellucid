/**
 * @fileoverview The person's two questions of "Save AnnData with this
 * state…" (`app/history/anndata-copy-save.js`, which asks them):
 *
 * - **Where** (`where`): into the Zarr folder the dataset was opened from,
 *   or as a new file (.zarr.zip). Each choice has one short line; where the
 *   folder is not offered its choice is disabled and its line says why (a
 *   browser that cannot write into a folder, a file or a link, a folder not
 *   opened with Open…), and the new file is chosen. The (i) says what a save
 *   into the folder writes and why only Chrome and Edge can.
 * - **Into the folder?** (`intoFolder`): what the save adds, replaces and
 *   removes, and what it leaves to a copy, one line a group with its names
 *   behind a click (`<details>`), before anything is written. Where some is
 *   left to a copy, "Save a copy instead" answers with the copy.
 *
 * Each resolves on its Save (the person's click, which the browser's file
 * and permission dialogs that follow need) and rejects as a cancel on
 * Cancel, Escape or the backdrop: nothing is saved. Both are native modal
 * dialogs (`components/app-dialog.js`), the same in every engine.
 *
 * @module ui/modules/state/save-anndata-dialog
 */

import { wireAppDialog } from '../../components/app-dialog.js';
import { createButton, createInfoTip } from '../../components/controls.js';
import { createDomId } from '../../../utils/dom-id.js';
import { cancelled } from '../../../../utils/abort.js';
import { setControlAvailability } from '../../../utils/control-availability.js';

const TITLE = 'Save AnnData with this state';
/** What nothing saved says, as a cancel the action passes on. */
const NOTHING_SAVED = 'Nothing was saved.';
/** The line under a folder that is offered, and under one whose last save did not finish (this one finishes it). */
const FOLDER_LINE = 'Adds to it; nothing it holds is rewritten.';
const INTERRUPTED_LINE = 'Its last save did not finish; this one does.';
const FILE_LINE = 'The whole dataset with this state.';

/** A dialog of the app's, its title and (i) at the top, actions at the bottom; `build(body)` fills it. */
function openDialog({ titleText, confirmText, build, onAnswer, info = false, other = null }) {
  const doc = document;
  const dialog = doc.createElement('dialog');
  dialog.className = 'app-dialog confirm-dialog save-anndata-dialog';
  const titleId = createDomId('save-anndata-title');
  dialog.setAttribute('aria-labelledby', titleId);
  const header = doc.createElement('div');
  header.className = 'confirm-dialog-header';
  const title = doc.createElement('span');
  title.className = 'confirm-dialog-title';
  title.id = titleId;
  title.textContent = titleText;
  header.append(title);
  const body = doc.createElement('div');
  body.className = 'confirm-dialog-body';
  if (info) {
    const tip = createInfoTip({ tip: 'history-anndata-save', label: 'About saving AnnData with this state' });
    header.append(tip.button);
    body.append(tip.popover);
  }
  const actions = doc.createElement('div');
  actions.className = 'confirm-dialog-actions';
  let answered = false;
  const owner = wireAppDialog(dialog, {
    onClose: () => {
      dialog.remove();
      if (!answered) onAnswer(null);
    },
  });
  const cancel = createButton({ label: 'Cancel', variant: 'secondary', onClick: () => owner.close() });
  const confirm = createButton({ label: confirmText, variant: 'primary', className: 'save-anndata-confirm', onClick: () => {
    answered = true;
    // Answered inside the click: what follows (the browser's own dialogs) needs it.
    onAnswer(read());
    owner.close();
  } });
  actions.append(cancel);
  // A second answer (`other`: its label and value), beside the confirm, answered inside its click as the confirm is.
  if (other !== null) {
    actions.append(createButton({ label: other.label, variant: 'secondary', className: 'save-anndata-other', onClick: () => {
      answered = true;
      onAnswer(other.value);
      owner.close();
    } }));
  }
  actions.append(confirm);
  const read = build(body);
  dialog.append(header, body, actions);
  doc.body.append(dialog);
  owner.open(null, { focus: confirm });
  return dialog;
}

/**
 * Ask where to save: the folder (when offered) or a new file.
 *
 * @param {{folder: string|null, line: string|null, interrupted: boolean}} offer - `folderOffer`'s: the
 *   folder's name, or the line saying why it is not offered
 * @returns {Promise<'folder'|'file'>} Rejects as a cancel when the person cancels
 */
function askWhere(offer) {
  return new Promise((resolve, reject) => {
    const offered = offer.line === null;
    openDialog({
      titleText: TITLE,
      confirmText: 'Save',
      info: true,
      onAnswer: choice => (choice === null ? reject(cancelled('user', NOTHING_SAVED)) : resolve(choice)),
      build: body => {
        const group = document.createElement('div');
        group.className = 'save-anndata-choices';
        group.setAttribute('role', 'radiogroup');
        group.setAttribute('aria-label', 'Where to save');
        const name = createDomId('save-anndata-where');
        // A choice not offered is turned off with its reason, which its line says too. The line carries the
        // choice's state as a key beside its words (`data-state`): offered, interrupted (the folder's last save did
        // not finish, so this one finishes it) or not offered.
        const choice = (value, label, line, { disabled, checked, tone, state }) => {
          const row = document.createElement('label');
          row.className = 'save-anndata-choice';
          const input = document.createElement('input');
          input.type = 'radio';
          input.name = name;
          input.value = value;
          if (disabled) setControlAvailability(input, line);
          input.checked = checked;
          const text = document.createElement('span');
          text.className = 'save-anndata-choice-text';
          const head = document.createElement('span');
          head.className = 'save-anndata-choice-title';
          head.textContent = label;
          const said = document.createElement('span');
          said.className = 'status-line save-anndata-choice-line';
          said.dataset.tone = tone;
          said.dataset.state = state;
          said.textContent = line;
          const lineId = createDomId('save-anndata-line');
          said.id = lineId;
          input.setAttribute('aria-describedby', lineId);
          text.append(head, said);
          row.append(input, text);
          group.append(row);
          return input;
        };
        const folder = choice('folder', offered ? `Into the folder ${offer.folder}` : 'Into the folder',
          offered ? (offer.interrupted ? INTERRUPTED_LINE : FOLDER_LINE) : offer.line,
          { disabled: !offered, checked: offered, tone: offered && offer.interrupted ? 'warning' : 'muted',
            state: offered ? (offer.interrupted ? 'interrupted' : 'offered') : 'not-offered' });
        choice('file', 'As a new file (.zarr.zip)', FILE_LINE, { disabled: false, checked: !offered, tone: 'muted', state: 'offered' });
        body.append(group);
        return () => (folder.checked ? 'folder' : 'file');
      },
    });
  });
}

/** One group of the question: its line, its names behind a click, and which group it is as a key (`data-group`). */
function group(kind, line, names) {
  const details = document.createElement('details');
  details.className = 'save-anndata-group';
  details.dataset.group = kind;
  const summary = document.createElement('summary');
  summary.textContent = line;
  const list = document.createElement('ul');
  list.className = 'save-anndata-names';
  list.append(...names.map(name => Object.assign(document.createElement('li'), { textContent: name })));
  details.append(summary, list);
  return details;
}

/**
 * Ask whether to save into the folder, with what the save does: one line a
 * group (adds, replaces, removes, what a copy does instead, what neither
 * saves), its names behind a click.
 *
 * @param {{folder: string, summary: {adds: string[], replaces: string[], removes: string[], copyOnly: string[], leftOut: string[]}}} question
 * @returns {Promise<'folder'|'copy'>} The copy when the person takes it instead (offered where some is left to
 *   one); rejects as a cancel when the person cancels
 */
function askIntoFolder({ folder, summary }) {
  return new Promise((resolve, reject) => {
    openDialog({
      titleText: `Save into ${folder}?`,
      confirmText: 'Save into the folder',
      other: summary.copyOnly.length > 0 ? { label: 'Save a copy instead', value: 'copy' } : null,
      onAnswer: answer => (answer === null ? reject(cancelled('user', NOTHING_SAVED)) : resolve(answer === 'copy' ? 'copy' : 'folder')),
      build: body => {
        const groups = /** @type {Array<[string, string[], (count: number) => string]>} */ ([
          ['adds', summary.adds, count => `Adds ${count}`],
          ['replaces', summary.replaces, count => `Replaces ${count} an earlier save into it wrote`],
          ['removes', summary.removes, count => `Removes ${count} an earlier save into it wrote, removed since`],
          ['copy-only', summary.copyOnly, count => `Left to a copy: ${count}`],
          ['left-out', summary.leftOut, count => `Not saved: ${count}`],
        ]).filter(([, names]) => names.length > 0);
        const table = document.createElement('div');
        table.className = 'save-anndata-groups';
        if (groups.length === 0) {
          const none = document.createElement('p');
          none.className = 'status-line';
          none.dataset.tone = 'muted';
          none.textContent = 'Nothing new to add.';
          table.append(none);
        }
        for (const [kind, names, line] of groups) table.append(group(kind, line(names.length), names));
        const also = document.createElement('p');
        also.className = 'status-line';
        also.dataset.tone = 'muted';
        also.textContent = "Also updates its lists of contents and uns['cellucid'].";
        body.append(table, also);
        return () => true;
      },
    });
  });
}

/** The person's questions, as `provideAnnDataCopyAction` asks them (`ask`). */
export const saveAnnDataQuestions = Object.freeze({ where: askWhere, intoFolder: askIntoFolder });

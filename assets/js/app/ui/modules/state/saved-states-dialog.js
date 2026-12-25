/**
 * @fileoverview Open (the Session's Open…): every
 * history this browser keeps, autosaved and named, for every dataset, with
 * its dataset, name, dates, steps and size, and whether it is only in this
 * browser, with Save to a file beside it; open one (its dataset first when
 * another is shown), replay its steps on the dataset shown (in a new history
 * linked to it), rename it, or delete it (asked first, in its row: the dialog
 * is modal, so nothing over it could be answered). A history is kept here
 * under a name by Save… (`share-dialog.js`, `history.save`). Below, a session
 * file is opened (`Open a session file…`, `session-controls.js`) or replayed
 * on the dataset shown.
 *
 * While it is open it follows the list: what is written, removed or let go,
 * here or in another tab, is drawn as it is by then, but never over a row
 * that is being renamed or asked about. While it shows no list, one line in
 * the list's place says why (nothing read yet, no answer from the browser's
 * storage, none saved), and what lands by itself waits for a press under way:
 * the buttons under the list never move from under a pointer. While the list
 * is read, and while what was asked of a saved state is done, it says that it
 * is busy.
 *
 * The store is this browser's saved histories (`app/history/current.js`
 * `SavedHistories`); while none is published, the list says so and a file
 * can still be opened. Whether every step is kept in this browser is a
 * History setting (the ⚙ box).
 *
 * @module ui/modules/state/saved-states-dialog
 */

import { reportHistoryFailure } from './shared.js';
import { formatWhen } from '../../../history/exports/report.js';
import { onlyHere } from '../../../history/autosave.js';
import { ICONS, createButton, createIconButton } from '../../components/controls.js';
import { wireAppDialog } from '../../components/app-dialog.js';
import { holdBusy } from '../../components/busy.js';
import { setControlAvailability } from '../../../utils/control-availability.js';
import { InlineEditor } from '../../components/inline-editor.js';
import { formatBytes, formatCountOf, formatAgo } from '../../../../utils/format-units.js';
import { STORAGE_SILENT, saysWhatToDo } from '../../../../utils/indexed-db-open.js';
import { upperFirst } from '../../../../utils/text-case.js';
import { pressEnded } from '../../core/press-hold.js';
import { focusField } from '../../core/focus-field.js';
import { writeText } from '../../../utils/dom-utils.js';
import { NO_ANSWER_YET, READING, UNTIL_IT_ANSWERS } from '../kept-stores-reading.js';

/** What the list names a saved state: its name, or an autosave by its latest step. */
function listedName(entry) {
  return entry.name ?? entry.lastStep ?? 'Autosave';
}

/**
 * How the dialog's messages name it, as the list does: "Opening the autosave at
 * “Color: gene CD8B”" (the list names an autosave by its latest step, so
 * its notice does too, not "Opening Autosave").
 */
function spokenName(entry) {
  if (entry.name != null) return entry.name;
  return entry.lastStep != null ? `the autosave at “${entry.lastStep}”` : 'the autosave';
}

/**
 * @param {object} options
 * @param {HTMLDialogElement} options.dialog
 * @param {HTMLElement} options.list
 * @param {HTMLElement} options.empty
 * @param {HTMLElement} options.status
 * @param {(id: string) => Promise<unknown>} options.remove - `history.saved.delete`: the one way a
 *   saved state is deleted, for the person, an agent, a notebook and a replay
 * @param {HTMLButtonElement} options.replayFileButton - Replay a session file here…
 * @param {HTMLButtonElement} options.openFileButton - Open a session file… (its file chooser is the session controls')
 * @param {(() => void)|null} options.onReplayFile - picks a file inside the click and replays it; null where it cannot
 * @param {() => import('../../../history/current.js').SavedHistories|null} options.store
 * @param {() => boolean} options.hasHistory - Whether a history is shown (Replay needs one)
 * @param {(entry: import('../../../history/current.js').SavedHistoryEntry) => Promise<{file: string, paused: boolean}>} options.toFile -
 *   write one that is not shown to a session file (`library/saved-state-file.js`) and download it
 * @param {(words: string, tone: 'success'|'warning') => void} options.tell - Say on the page how a row's action ended,
 *   where this dialog was closed meanwhile
 * @param {() => void} options.saveShown - Save… of the history shown, which has its results at hand
 * @param {((entry: import('../../../history/current.js').SavedHistoryEntry) => void)|null} [options.onReplay] -
 *   Replay a saved state's steps on the dataset shown (the State panel runs it and shows its report)
 * @param {() => number} [options.now]
 */
export function createSavedStatesDialog({
  dialog, list, empty, status, remove, replayFileButton, openFileButton, onReplayFile = null,
  store, hasHistory, toFile, tell, saveShown, onReplay = null, now = () => Date.now(),
}) {
  const ownerDocument = dialog.ownerDocument;
  const app = wireAppDialog(dialog, { onClose: () => stopFollowing() });
  const controller = new AbortController();
  replayFileButton.addEventListener('click', () => {
    if (onReplayFile === null || !hasHistory()) return;
    app.close();
    onReplayFile();
  }, { signal: controller.signal });
  // The file chooser opens from this click (the session controls'): the
  // dialog steps aside, and the file opens on the page as any session does.
  openFileButton.addEventListener('click', () => app.close(), { signal: controller.signal });
  let generation = 0;
  /** What was said under a list that could not be read again, until it is. @type {string|null} */
  let unread = null;
  /** The saved states being written to a file: a second press writes no second one. */
  const writing = new Set();
  /** id → entry of the list shown */
  let entries = new Map();
  /** Stops following the list (`SavedHistories` `subscribe`), from the dialog's opening until it closes. */
  let stopFollowing = () => {};
  /** A newer list waits for the row being renamed or asked about. */
  let behind = false;
  /** The row being renamed or asked about, until it has had its answer. */
  const rowInHand = () => list.querySelector('[data-confirming], .inline-rename-input')?.closest('.saved-state') ?? null;
  const catchUp = () => { if (behind) void refresh(); };
  // A tab that was closed says nothing: whether it still uses one is asked again once the person is back on this one.
  ownerDocument.defaultView?.addEventListener('focus', () => {
    if (dialog.open && [...entries.values()].some(entry => entry.held === 'other-tab')) void refresh();
  }, { signal: controller.signal });

  function say(text, tone = 'muted') {
    status.hidden = text.length === 0;
    status.textContent = text;
    status.dataset.tone = tone;
  }

  /** `words` stand where the list does, in place of it. */
  function showNone(words) {
    list.replaceChildren();
    list.hidden = true;
    empty.hidden = false;
    writeText(empty, words);
  }

  function rowOf(entry) {
    const row = ownerDocument.createElement('div');
    row.className = 'saved-state';
    row.setAttribute('role', 'listitem');
    row.dataset.savedId = entry.id;
    row.dataset.kind = entry.kind;
    if (entry.current) row.dataset.current = 'true';
    const body = ownerDocument.createElement('div');
    body.className = 'saved-state-body';
    const head = ownerDocument.createElement('div');
    head.className = 'saved-state-head';
    const name = ownerDocument.createElement('span');
    name.className = 'saved-state-name';
    // An autosave is told apart by what it last did ("Color: gene CD8B"); its badge says it is one.
    name.textContent = listedName(entry);
    const kind = ownerDocument.createElement('span');
    kind.className = 'history-badge';
    kind.dataset.origin = entry.kind === 'autosave' ? 'session' : 'person';
    kind.textContent = entry.kind === 'autosave' ? 'Auto' : 'Named';
    const size = ownerDocument.createElement('span');
    size.className = 'saved-state-size';
    size.textContent = formatBytes(entry.bytes);
    head.append(name, kind, size);
    const meta = ownerDocument.createElement('div');
    meta.className = 'saved-state-meta';
    const updated = formatAgo(entry.updatedAt, now());
    // A tab's autosave writes it (`listSavedStates` `held`): said in place of when it changed, and not offered to delete.
    const inUse = entry.held === 'this-tab' ? 'in use by this tab' : entry.held === 'other-tab' ? 'in use by another tab' : null;
    // Kept in a layout this version does not read: listed (it can be renamed and deleted), never opened or replayed.
    const unreadable = entry.openable === false;
    meta.textContent = `${entry.dataset?.name ?? entry.dataset?.id ?? 'Unknown dataset'} · ${formatCountOf(entry.steps, 'step')} · ${inUse ?? (unreadable ? 'kept by another version' : updated.long)}`;
    meta.title = `Saved ${formatWhen(entry.createdAt)}, last changed ${formatWhen(entry.updatedAt)}`;
    body.append(head, meta);
    // Nowhere else, and any browser can remove what a page keeps: said with the way to a file beside it.
    const nowhereElse = onlyHere(entry);
    if (nowhereElse !== null) {
      const only = ownerDocument.createElement('div');
      only.className = 'saved-state-only';
      const words = ownerDocument.createElement('span');
      words.textContent = upperFirst(nowhereElse);
      const file = createButton({ label: 'Save to a file', variant: 'quiet', ariaLabel: `Save ${name.textContent} to a file` });
      file.dataset.savedAction = 'file';
      file.title = entry.current ? 'Choose what the file holds' : 'Download it as a session file, which no browser removes';
      only.append(words, file);
      body.append(only);
    }
    const actions = ownerDocument.createElement('div');
    actions.className = 'saved-state-actions';
    // A row of the list: its actions are quiet, Open the main one.
    const open = createButton({
      label: entry.current ? 'Shown' : 'Open',
      variant: 'quiet-primary',
      ariaLabel: entry.current ? `${name.textContent} is shown` : `Open ${name.textContent}`,
    });
    open.dataset.savedAction = 'open';
    open.disabled = entry.current === true;
    if (unreadable) setControlAvailability(open, 'Kept by another version of Cellucid, which this version cannot read');
    // Its steps applied again on the dataset shown, which may be another one.
    const replay = createButton({ label: 'Replay here', variant: 'quiet' });
    replay.dataset.savedAction = 'replay';
    replay.hidden = onReplay === null || entry.current === true || unreadable;
    replay.disabled = !hasHistory();
    replay.setAttribute('aria-label', `Replay here: the steps of ${name.textContent} on the dataset shown`);
    replay.title = replay.disabled
      ? 'Open a dataset to replay these steps on it'
      : 'Apply these steps again, by name, on the dataset shown, in a new history';
    const rename = createIconButton({ label: `Rename ${name.textContent}`, icon: ICONS.rename });
    rename.dataset.savedAction = 'rename';
    const remove = createIconButton({ label: `Delete ${name.textContent}`, icon: ICONS.delete, tone: 'danger' });
    remove.dataset.savedAction = 'delete';
    if (inUse !== null) {
      setControlAvailability(remove, entry.held === 'this-tab'
        ? 'In use by this tab: its history is kept here as it changes'
        : 'In use by another tab: it can be deleted once that tab is closed');
    }
    actions.append(open, replay, rename, remove);
    // Asked in the row: Delete for good, or Keep.
    const confirm = ownerDocument.createElement('div');
    confirm.className = 'saved-state-confirm';
    confirm.setAttribute('role', 'group');
    confirm.setAttribute('aria-label', `Delete ${name.textContent} for good?`);
    confirm.hidden = true;
    const question = ownerDocument.createElement('span');
    question.className = 'saved-state-question';
    question.textContent = 'Delete for good?';
    const yes = createButton({ label: 'Delete', variant: 'danger', className: 'btn-compact', ariaLabel: `Delete ${name.textContent} for good` });
    yes.dataset.savedAction = 'delete-confirmed';
    const keep = createButton({ label: 'Keep', variant: 'quiet' });
    keep.dataset.savedAction = 'keep';
    confirm.append(question, yes, keep);
    row.append(body, actions, confirm);
    return row;
  }

  /** Read the list and draw it. */
  const refresh = () => holdBusy(list, readAndShow);

  async function readAndShow() {
    const saved = store();
    const run = ++generation;
    replayFileButton.hidden = onReplayFile === null;
    replayFileButton.disabled = !hasHistory();
    if (saved === null) {
      showNone('Nothing is kept in this browser.');
      return;
    }
    let listed;
    try {
      listed = await saved.list({ late: states => { void show(states, run); } });
    } catch (error) {
      if (run !== generation) return;
      if (!saysWhatToDo(error)) reportHistoryFailure('Reading the saved states', error);
      const why = /** @type {any} */ (error)?.code === STORAGE_SILENT ? `${NO_ANSWER_YET} ${UNTIL_IT_ANSWERS}`
        : saysWhatToDo(error) ? /** @type {Error} */ (error).message : 'The saved states could not be read.';
      await pressEnded(dialog);
      if (run !== generation) return;
      if (list.hidden) {
        showNone(why);
        return;
      }
      // The list read before stays, with why it may be behind under it.
      unread = why;
      say(why, 'danger');
      return;
    }
    await show(listed, run);
  }

  /** Draw the list `listed`, read by the refresh `run`. */
  async function show(listed, run) {
    if (run !== generation) return;
    // The list is drawn anew: never under a press in the dialog (`press-hold.js`).
    await pressEnded(dialog);
    if (run !== generation) return;
    if (unread !== null && status.textContent === unread) say('');
    unread = null;
    const inHand = rowInHand();
    behind = inHand !== null;
    if (behind) {
      // What is gone goes from beside the row in hand; the rest waits.
      for (const row of [...list.children]) if (row !== inHand && !listed.some(({ id }) => id === row.dataset.savedId)) row.remove();
      return;
    }
    const ordered = [...listed].sort((a, b) => b.updatedAt - a.updatedAt);
    entries = new Map(ordered.map(entry => [entry.id, entry]));
    const focused = list.contains(ownerDocument.activeElement) ? ownerDocument.activeElement : null;
    const focusKey = focused ? [focused.closest('.saved-state')?.dataset.savedId, focused.dataset.savedAction] : null;
    if (ordered.length === 0) {
      showNone('No states are saved in this browser yet.');
      return;
    }
    list.replaceChildren(...ordered.map(rowOf));
    list.hidden = false;
    empty.hidden = true;
    if (focusKey) {
      const row = list.querySelector(`.saved-state[data-saved-id="${CSS.escape(focusKey[0] ?? '')}"]`);
      // Save to a file goes once a file holds it: the row's first action has the keyboard then.
      (row?.querySelector(`[data-saved-action="${focusKey[1]}"]`) ?? row?.querySelector('[data-saved-action="open"]'))?.focus();
    }
  }

  /** Run `task`, said while it runs; `done` says it ended, with what it gave. */
  const act = (what, task, done) => holdBusy(list, async () => {
    say(`${what}…`);
    try {
      say(done(await task()), 'success');
    } catch (error) {
      say(`${what} failed.`, 'danger');
      reportHistoryFailure(what, error);
    }
    await refresh();
  });

  list.addEventListener('click', async event => {
    const button = event.target instanceof Element ? event.target.closest('[data-saved-action]') : null;
    if (button === null || !list.contains(button)) return;
    const id = button.closest('.saved-state').dataset.savedId;
    const entry = entries.get(id);
    const saved = store();
    if (!entry || saved === null) return;
    const name = spokenName(entry);
    // Closed while the action runs, the dialog may be open again for something else.
    const here = app.opening();
    switch (button.dataset.savedAction) {
      case 'open': {
        say(`Opening ${name}…`);
        let outcome;
        try {
          outcome = await saved.open(id);
        } catch (error) {
          say(`Opening ${name} failed.`, 'danger');
          reportHistoryFailure(`Opening ${name}`, error);
          await refresh();
          break;
        }
        if (outcome.opened || outcome.problem === null) {
          // Opened; or not, and why is on the page (the opening's progress, a
          // newer choice), which this modal dialog would cover.
          say(outcome.opened ? `Opened ${name}.` : '', outcome.opened ? 'success' : 'muted');
          here.close();
          break;
        }
        const why = `${upperFirst(name)} was not opened: ${outcome.problem}`;
        say(why, 'danger');
        // The offer to reopen a file of this computer is on the page, under this dialog.
        if (outcome.code === 'needs-person') {
          here.close();
          break;
        }
        if (!dialog.open) tell(why, 'warning');
        await refresh();
        break;
      }
      case 'replay':
        if (onReplay === null || !hasHistory()) break;
        // The replay runs on the page: its progress and report are the State panel's.
        app.close();
        onReplay(entry);
        break;
      case 'file':
        if (entry.current) {
          // Its dialog stands in place of this one.
          app.close();
          saveShown();
          break;
        }
        if (writing.has(id)) break;
        writing.add(id);
        // Opening another saved state closes the dialog too, so closing it ends no file: the page then says that it came.
        await act(`Saving ${name} to a file`, () => toFile(entry), ({ file, paused }) => {
          const words = paused ? `Saved to ${file}, without the changes made while recording was paused.` : `Saved to ${file}.`;
          if (!dialog.open) tell(words, 'success');
          return words;
        });
        writing.delete(id);
        break;
      case 'rename': {
        const nameEl = button.closest('.saved-state').querySelector('.saved-state-name');
        const input = InlineEditor.create(nameEl, entry.name ?? '', {
          minWidth: 140,
          label: `Rename ${name}`,
          validate: value => (value.trim().length > 0 ? true : 'A saved state needs a name'),
          onSave: value => void act(`Renaming ${name}`, () => saved.rename(id, value), () => `Renamed to ${value}.`),
          onCancel: () => {
            button.focus();
            catchUp();
          },
        });
        if (input) focusField(input, { select: true });
        break;
      }
      case 'delete': {
        const row = button.closest('.saved-state');
        row.dataset.confirming = 'true';
        row.querySelector('.saved-state-actions').hidden = true;
        row.querySelector('.saved-state-confirm').hidden = false;
        say(`${formatCountOf(entry.steps, 'step')} of ${entry.dataset?.name ?? 'this dataset'} would be removed from this browser.`, 'warning');
        row.querySelector('[data-saved-action="keep"]').focus();
        break;
      }
      case 'keep': {
        const row = button.closest('.saved-state');
        delete row.dataset.confirming;
        row.querySelector('.saved-state-confirm').hidden = true;
        row.querySelector('.saved-state-actions').hidden = false;
        say('');
        row.querySelector('[data-saved-action="delete"]').focus();
        catchUp();
        break;
      }
      case 'delete-confirmed':
        // Answered: whatever draws the list next draws it over this row.
        delete button.closest('.saved-state').dataset.confirming;
        await act(`Deleting ${name}`, () => remove(id), () => `Deleted ${name}.`);
        break;
      default:
    }
  }, { signal: controller.signal });

  return {
    /** @param {HTMLElement|null} [opener] */
    open(opener = null) {
      say('');
      if (list.hidden) showNone(READING);
      app.open(opener);
      stopFollowing();
      stopFollowing = store()?.subscribe?.(() => void refresh()) ?? (() => {});
      void refresh();
    },
    refresh() { if (dialog.open) void refresh(); },
    close: () => app.close(),
    destroy() {
      stopFollowing();
      controller.abort();
      app.destroy();
    },
  };
}

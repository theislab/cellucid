/**
 * @fileoverview Recently deleted: every edit of the
 * history that can still be undone, newest first, across the histories of
 * this dataset (a removed history's removal included): what it did, who did
 * it and when, its undoing (`history.journal.undo`) and Empty for one entry or
 * all (`history.journal.empty`, asked first: it can no longer be restored).
 * The button says what a press does (`undoKind`): Restore only where the edit
 * took something out. A restore says when it came back as new objects
 * ("X (restored)").
 *
 * Ctrl+Z stays for the state; this is undo for the history itself.
 *
 * @module ui/modules/state/recently-deleted
 */

import { undoKind, undoLabel } from '../../../history/journal.js';
import { authorOf } from './model.js';
import { journalEntries } from '../../../history/journal.js';
import { wireAppDialog } from '../../components/app-dialog.js';
import { ICONS, createButton, createIconButton } from '../../components/controls.js';
import { formatCountOf, formatAgo } from '../../../../utils/format-units.js';
import { writeText } from '../../../utils/dom-utils.js';
import { createPressHold } from '../../core/press-hold.js';

/** What the button of an entry says, by what undoing it does. */
const BUTTON = Object.freeze({ restore: 'Restore', undo: 'Undo', 'undo-restore': 'Undo restore', redo: 'Redo' });

/**
 * @param {object} options
 * @param {object} options.dom - `dom-cache.js` `state`
 * @param {(type: string, params: object) => Promise<unknown>} options.act
 * @param {() => object|null} options.history
 * @param {(question: object) => Promise<object|null>} options.ask
 * @param {(text: string, tone?: string) => void} options.notify
 * @param {() => number} [options.now]
 */
export function createRecentlyDeleted({ dom, act, history, ask, notify, now = () => Date.now() }) {
  const doc = dom.deletedDialog.ownerDocument;
  const app = wireAppDialog(dom.deletedDialog, { ofDataset: true });
  const controller = new AbortController();
  const { signal } = controller;
  const holdForPress = createPressHold(dom.deletedDialog, signal);
  /** What the rows were built from, as text. @type {string|null} */
  let listed = null;

  function historiesOf() {
    return history()?.histories?.() ?? [];
  }

  /**
   * List the edits again. It is asked for with every redraw of the panel, and once more as an undo or an Empty ends (the
   * panel draws only while it is in sight): rows whose edits are the same stay, so the button a person is on is still
   * there for their Enter.
   */
  function draw() {
    if (!dom.deletedDialog.open) return;
    const entries = journalEntries(historiesOf());
    const several = new Set(entries.map(each => each.history.id)).size > 1;
    const metaOf = ({ history, entry }) => [authorOf(entry.by, null).name, formatAgo(entry.at, now()).long, several ? history.name : null].filter(Boolean).join(' · ');
    dom.deletedStatus.textContent = entries.length === 0
      ? 'Nothing to restore. Deleted branches, steps, groups and notes come here, and the steps a merge replaced.'
      : `${formatCountOf(entries.length, 'edit')} can be undone.`;
    dom.deletedEmpty.disabled = entries.length === 0;
    const rows = JSON.stringify(entries.map(({ history, entry }) => [history.id, entry.id, entry.label, undoKind(entry)]));
    if (rows === listed) {
      entries.forEach((each, at) => writeText(dom.deletedList.children[at].querySelector('.history-deleted-meta'), metaOf(each)));
      return;
    }
    listed = rows;
    dom.deletedList.replaceChildren(...entries.map(({ history, entry }) => {
      const item = doc.createElement('li');
      item.className = 'history-deleted-item';
      item.dataset.entry = entry.id;
      const body = doc.createElement('div');
      body.className = 'history-deleted-body';
      const label = doc.createElement('span');
      label.className = 'history-deleted-label';
      label.textContent = entry.label;
      const meta = doc.createElement('span');
      meta.className = 'history-deleted-meta';
      meta.textContent = metaOf({ history, entry });
      body.append(label, meta);
      // A row of the list: undoing the edit is its quiet main action.
      const kind = undoKind(entry);
      const again = kind === 'undo-restore' || kind === 'redo';
      const restore = createButton({ label: BUTTON[kind], variant: 'quiet-primary', ariaLabel: `${BUTTON[kind]}: ${entry.label}` });
      restore.addEventListener('click', async () => {
        const outcome = await act('history.journal.undo', { entry: entry.id, history: history.id });
        if (outcome?.restored === 'as-new') notify(`${entry.label}: ${again ? 'undone' : 'restored'} as new, since what it changed was changed again.`, 'warning');
        else if (outcome !== undefined) notify(`${undoLabel(entry)}${again ? ' again' : ''}.`, 'success');
        refresh();
      });
      const empty = createIconButton({ label: `Empty from Recently deleted: ${entry.label}`, icon: ICONS.delete, tone: 'danger' });
      empty.title = 'Empty it: it can no longer be restored';
      empty.addEventListener('click', async () => {
        await act('history.journal.empty', { entry: entry.id, history: history.id });
        refresh();
      });
      item.append(body, restore, empty);
      return item;
    }));
  }

  /** Never under a press in the dialog: a row built again between the press and its release takes the click with it. */
  const refresh = () => holdForPress(draw);

  dom.deletedEmpty.addEventListener('click', async () => {
    const entries = journalEntries(historiesOf());
    if (entries.length === 0) return;
    const answer = await ask({
      title: 'Empty Recently deleted?',
      lines: [`${formatCountOf(entries.length, 'edit')} can no longer be undone, and the memory they hold is freed.`],
      answers: [{ value: 'empty', label: 'Empty', tone: 'danger' }],
    });
    if (answer === null) return;
    app.open(dom.deletedEmpty);
    for (const history of new Set(entries.map(each => each.history))) {
      await act('history.journal.empty', { history: history.id });
    }
    refresh();
  }, { signal });

  return {
    open(opener = null) {
      app.open(opener);
      draw();
    },
    refresh,
    close: () => app.close(),
    destroy() {
      controller.abort();
      app.destroy();
    },
  };
}

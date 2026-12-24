/**
 * The messages retired from the card stack to make room are the session's
 * log, listed under the stack. While that list is open, a message retired
 * adds its own row at the top; the list is not rebuilt from every message so far
 * on each one (a cost that would grow with the session).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { NotificationCenter } from '../assets/js/app/notification-center.js';
import { cardDocument } from './helpers/card-dom.mjs';

/** A center on a document of its own, its dismissal timers unrun. */
function fakeCenter(t) {
  const dom = cardDocument(t);
  const center = new NotificationCenter();
  center.initialized = true;
  center.container = dom.createElement('div');
  dom.body.append(center.container);
  center._scheduleDismiss = () => {};
  t.after(() => center.dismissAll());
  return center;
}

test('an open log of retired messages grows by the new rows only', t => {
  const center = fakeCenter(t);
  center.maxNotifications = 2;
  for (let index = 0; index < 4; index++) center.error(`Failure ${index}.`, { category: 'data' });
  assert.equal(center.overflowMessages.length, 2);

  // Open the log.
  center._overflowExpanded = true;
  center._renderOverflow();
  const list = center._overflowParts.list;
  const firstRows = [...list.children];
  assert.equal(firstRows.length, 2);

  center.error('Failure 4.', { category: 'data' });
  assert.equal(center.overflowMessages.length, 3);
  assert.equal(list.children.length, 3);
  assert.deepEqual(list.children.slice(1), firstRows, 'the rows already listed are kept as they are');
  assert.equal(list.children[0].children.at(-1).textContent, center.overflowMessages.at(-1).message);
});

test('work held back takes no place on screen: it makes room only when it is shown', t => {
  const center = fakeCenter(t);
  center.maxNotifications = 2;
  const opening = center.progress('Opening the file', 0);
  const guess = center.info('This file has no default UMAP.', { duration: 0, action: { label: 'Show', run: () => {} } });
  // A field read: held back for NOTICE_AFTER_MS, most end unseen.
  const read = center.loading('Load field: cell_type');
  assert.equal(center.notifications.get(read).element.hidden, true, 'held back');
  assert.equal(center.hasNotification(guess), true, 'a held-back card retired the card being read');
  assert.equal(center.overflowMessages.length, 0);
  center.complete(read, 'Loaded.');
  assert.equal(center.hasNotification(guess), true);

  // Shown, it makes room: the opening is work in progress, so the guess retires.
  center.reveal(opening);
  const slow = center.loading('Load field: leiden');
  center.reveal(slow);
  assert.equal(center.hasNotification(guess), false);
  assert.equal(center.overflowMessages.at(-1).id, guess);
});

test('a card retired to make room keeps its follow-up in the earlier messages; its owner withdraws it', t => {
  const center = fakeCenter(t);
  center.maxNotifications = 1;
  const runs = [];
  const first = center.info('Opened on a best guess.', { duration: 0, action: { label: 'Show', run: () => runs.push('first') } });
  center.info('Saved.', { duration: 0 });
  assert.equal(center.hasNotification(first), false);
  center._overflowExpanded = true;
  center._renderOverflow();
  const [row] = center._overflowParts.list.children;
  const actions = row.children.at(-1);
  assert.equal(actions.className, 'notification-actions');
  const [show] = actions.children;
  assert.equal(show.textContent, 'Show');
  show.click();
  assert.deepEqual(runs, ['first']);
  assert.equal(actions.isConnected, false, 'a follow-up taken is settled, as on the card');
  assert.equal(center.overflowMessages[0].action, null);

  const second = center.info('Retry the read?', { duration: 0, action: { label: 'Retry', run: () => runs.push('second') } });
  center.info('Saved again.', { duration: 0 });
  const record = center.overflowMessages.find(entry => entry.id === second);
  assert.equal(record.action.label, 'Retry');
  // Its owner dismisses it (the dataset it was about closed): the follow-up goes.
  assert.equal(center.dismiss(second), false);
  assert.equal(record.action, null);
  center._renderOverflow();
  assert.equal(center._overflowParts.list.children.every(item => item.children.every(child => child.className !== 'notification-actions')), true, 'no row offers a follow-up taken or withdrawn');
  assert.deepEqual(runs, ['first']);
});

test('a card retired to make room keeps its Details in the earlier messages, folded as on the card', t => {
  const center = fakeCenter(t);
  center.maxNotifications = 1;
  center.error('Export failed: a problem inside Cellucid stopped it.', { category: 'render', details: 'the frame is <not> a rectangle' });
  const job = center.loading('Save the figure');
  center.reveal(job);
  center.fail(job, 'The browser did not allow writing.', { details: 'NotAllowedError: 12' });
  center.info('Saved.', { duration: 0 });
  center._overflowExpanded = true;
  center._renderOverflow();
  const rows = [...center._overflowParts.list.children];
  assert.deepEqual(
    rows.map(row => row.querySelector('.notification-details-text')?.textContent),
    ['NotAllowedError: 12', 'the frame is <not> a rectangle'],
  );
  assert.equal(rows.every(row => row.querySelector('.notification-details').open !== true), true);
});

test('beside a dialog the cards that wait for the person come first, and the line names those it stands for', t => {
  const center = fakeCenter(t);
  center.maxNotifications = 10;
  const failed = center.error('The export failed.', { category: 'render' });
  const choice = center.info('Opened on a best guess.', { duration: 0, action: { label: 'Show', run: () => {} } });
  const work = center.loading('Compute markers');
  center.reveal(work);
  const news = center.success('Saved.');
  const heldBack = center.loading('Load field: leiden');
  const kept = center._keptStack();
  const ids = () => kept.items().map(({ element }) => element.id);
  assert.deepEqual(ids(), [choice, failed, news, work], 'newest first of those that wait, then of the others');
  assert.equal(ids().includes(heldBack), false, 'a card not shown yet is none of them');

  const elementOf = id => center.notifications.get(id).element;
  const says = () => kept.line().toggle.textContent;
  const word = (ids_, opened = false) => kept.word({ folded: ids_.map(elementOf), opened, room: Infinity });
  assert.equal(kept.line().stands, false);
  word([news]);
  assert.equal(says(), 'Show 1 earlier message');
  word([news, failed]);
  assert.equal(says(), 'Show 2 earlier messages · 1 failed');
  word([news, failed, choice], true);
  assert.equal(says(), 'Hide 3 earlier messages · 1 failed · 1 to answer');

  // Its Details open, a card comes before every other: it is not folded under its reader.
  const noted = center.warning('2 settings were not restored.', { details: 'Render mode' });
  center.error('Another failure.');
  elementOf(noted).querySelector('.notification-details').open = true;
  assert.equal(ids()[0], noted);
  assert.equal(kept.items()[0].reading, true);

  kept.word(null);
  assert.equal(center._overflowElement === null, true, 'home again with nothing retired, the line goes');

  // Home on a screen that holds fewer: what waits outlives a newer card that does not.
  center.maxNotifications = 5;
  kept.word(null);
  assert.deepEqual(center.overflowMessages.map(({ id }) => id), [news]);
});

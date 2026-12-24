// Work under way that can be stopped (a loading or progress card with
// `onCancel`) shows a button labeled Cancel, as its texts say ("Cancel stops
// it"). A
// settled card is dismissed with ×; work under way without `onCancel` has no
// button at all.

import assert from 'node:assert/strict';
import test from 'node:test';

import { NotificationCenter } from '../assets/js/app/notification-center.js';
import { cardDocument, cardSays } from './helpers/card-dom.mjs';

function createCenter(t) {
  const dom = cardDocument(t);
  const center = new NotificationCenter();
  center.initialized = true;
  center.container = dom.createElement('div');
  dom.body.append(center.container);
  center._scheduleDismiss = () => {};
  t.after(() => center.dismissAll());
  const buttons = id => cardSays(center.notifications.get(id).element).buttons;
  return { center, buttons };
}

test('a card of work that can be stopped has a button labelled Cancel, which cancels it', async t => {
  const { center, buttons } = createCenter(t);
  let cancelled = 0;
  const id = center.loading('Export the highlighted cells (.h5ad)', { category: 'download', onCancel: () => { cancelled += 1; } });
  assert.deepEqual(buttons(id), ['Cancel'], 'work under way is never dismissed, and no glyph stands for Cancel');
  center.notifications.get(id).element.querySelector('[data-role="cancel"]').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(cancelled, 1);
  // Ended, it has nothing to cancel: × closes it.
  center.reveal(id);
  center.cancelled(id);
  assert.deepEqual(buttons(id), ['×']);
});

test('work under way without onCancel has no button; a settled card is dismissed with ×', t => {
  const { center, buttons } = createCenter(t);
  assert.deepEqual(buttons(center.loading('Read the matrix', { category: 'data' })), []);
  const done = center.success('Read', { category: 'data' });
  assert.deepEqual(buttons(done), ['×']);
  const dismiss = center.notifications.get(done).element.querySelector('[data-role="dismiss"]');
  assert.ok(dismiss.getAttribute('aria-label').length > 1, 'the glyph has a name');
  dismiss.click();
  assert.equal(center.hasNotification(done), false);
});

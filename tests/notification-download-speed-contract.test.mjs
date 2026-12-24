/**
 * What a load's card says of its bytes: a rate and a time left only once
 * bytes were measured arriving, never "0 B/s" before the first bytes, nor
 * while the load does work that reads none (a phase). A starting view, which
 * is a part of its dataset's opening and is already in the page, has no card
 * of its own (`session-serializer.js` `restoreLine`,
 * `session-serializer-contract.test.mjs`).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { downloadTrackingMethods } from '../assets/js/app/notification-center/download-tracking.js';
import { standStillClock } from './helpers/page-clock.mjs';

function fakeCenter() {
  const shown = [];
  const updates = [];
  let ids = 0;
  const center = {
    downloadTrackers: new Map(),
    _generateId: () => `n${++ids}`,
    show: options => { shown.push(options); return options.id; },
    _updateNotification: (id, options) => updates.push({ id, ...options }),
    complete: () => {},
    dismiss: () => {},
    ...downloadTrackingMethods,
  };
  return { center, shown, updates };
}

test('a load\'s card names no speed until bytes were measured arriving, and none during a phase that reads none', async t => {
  // The measuring window is time the test sets: on the real clock, a runner that paused this thread past the window
  // between the first two calls would measure a rate the line must not claim yet.
  const clock = standStillClock(t);
  const { center, shown, updates } = fakeCenter();
  const id = center.startDownload('Load the session file', 1000, {});
  assert.equal(Object.hasOwn(shown[0], 'rate'), false, 'no "0 B/s" before any byte');
  // Bytes at once (within the first measuring window): their count, still no rate.
  center.updateDownload(id, 10);
  assert.deepEqual([updates.at(-1).rate, updates.at(-1).remainingMs], [null, null]);
  assert.deepEqual([updates.at(-1).share, updates.at(-1).amount], [1, '10 B of 1000 B read']);
  // A window later: measured, the bytes since the start over the time since the start.
  clock.advance(120);
  center.updateDownload(id, 500);
  assert.equal(updates.at(-1).rate, (500 / 120) * 1000);
  assert.equal(Math.round(updates.at(-1).remainingMs), 120, 'the other 500 bytes at that rate');
  // A phase reads no bytes: the speed is taken away.
  center.phaseDownload(id, 'Summing each cell\'s counts');
  const { share, rate, remainingMs, step } = updates.at(-1);
  assert.deepEqual({ share, rate, remainingMs, step }, { share: null, rate: null, remainingMs: null, step: 'Summing each cell\'s counts' });
});


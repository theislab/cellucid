// One rule for work in progress (utils/notices.js, NOTICE_AFTER_MS): a
// loading or progress card appears only once its work has run that long;
// work that ends sooner ends without a card, and without a success card
// unless its publisher announces an outcome the person asked for. A failure
// is always shown. Every publisher of progress waits the same.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { NOTICE_AFTER_MS } from '../assets/js/utils/notices.js';
import { NotificationCenter } from '../assets/js/app/notification-center.js';
import { cardDocument } from './helpers/card-dom.mjs';

/** A center whose timers run on a clock the test moves. */
function createCenter(t) {
  const dom = cardDocument(t);
  const timers = [];
  let now = 0;
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  globalThis.setTimeout = (callback, delay) => {
    const timer = { at: now + delay, callback, cleared: false };
    timers.push(timer);
    return timer;
  };
  globalThis.clearTimeout = timer => {
    if (timer) timer.cleared = true;
  };
  t.after(() => {
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
  });
  const center = new NotificationCenter();
  center.initialized = true;
  center.container = dom.createElement('div');
  dom.body.append(center.container);
  const advance = ms => {
    now += ms;
    for (const timer of timers.filter(entry => !entry.cleared && entry.at <= now)) {
      timer.cleared = true;
      timer.callback();
    }
  };
  return { center, advance };
}

/** Whether the card `id` is on screen: a card of work in progress is held back (hidden) until its work has run NOTICE_AFTER_MS. */
const onScreen = (center, id) => center.notifications.get(id)?.element.hidden === false;

test('work that ends before it has run NOTICE_AFTER_MS ends without a card', t => {
  const { center, advance } = createCenter(t);
  assert.equal(NOTICE_AFTER_MS, 1000);
  const id = center.loading('Reading field cell_type', { category: 'data' });
  assert.equal(onScreen(center, id), false);
  advance(NOTICE_AFTER_MS - 1);
  assert.equal(onScreen(center, id), false);
  center.complete(id, 'Loaded field cell_type');
  assert.equal(center.hasNotification(id), false, 'no success card follows a card never shown');

  const canceled = center.loading('Building the smoke volume', { category: 'render' });
  advance(400);
  center.cancelled(canceled);
  assert.equal(center.hasNotification(canceled), false, 'nor does a canceled one');
});

test('work that runs longer is shown, and its success card follows', t => {
  const { center, advance } = createCenter(t);
  const id = center.progress('Reading genes', 10, { category: 'data' });
  advance(NOTICE_AFTER_MS);
  assert.equal(onScreen(center, id), true);
  center.complete(id, 'Genes read');
  assert.equal(center.hasNotification(id), true);
  assert.equal(center.notifications.get(id).options.type, 'success');
});

test('a failure is always shown, and an announced outcome too', t => {
  const { center } = createCenter(t);
  const failed = center.loading('Reading genes', { category: 'data' });
  center.fail(failed, 'Cellucid could not read genes: HTTP 503');
  assert.equal(onScreen(center, failed), true);
  assert.equal(center.notifications.get(failed).options.type, 'error');

  const saved = center.progress('Export the cells (CSV)', 0, { category: 'download' });
  center.complete(saved, 'cells.csv (2.4 MB)', { announce: true });
  assert.equal(onScreen(center, saved), true);
  assert.equal(center.notifications.get(saved).options.type, 'success');
  assert.equal('announce' in center.notifications.get(saved).options, false);
  assert.throws(() => center.info('x', { announce: true }), { code: 'notification-announce-completion' });
});

test('a card never shown leaves at once when dismissed', t => {
  const { center, advance } = createCenter(t);
  const id = center.loading('Reading', { category: 'data' });
  const element = center.notifications.get(id).element;
  center.dismiss(id);
  assert.equal(element.isConnected, false);
  advance(NOTICE_AFTER_MS);
  assert.equal(center.hasNotification(id), false);
});

test('a publisher that has already waited shows its card at once', t => {
  const { center } = createCenter(t);
  const id = center.progress('Differential expression', 0, { category: 'analysis' });
  center.reveal(id);
  assert.equal(onScreen(center, id), true);
});

test('every publisher of progress waits the same, and none keeps a threshold of its own', () => {
  for (const file of [
    'assets/js/app/read-progress-notifications.js',
    'assets/js/app/jobs/cancellable-job.js',
    'assets/js/app/notification-center.js',
  ]) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /SHOW_AFTER_MS|NOTIFY_AFTER_MS|QUICK_CALCULATION_MS|= 700;|= 250;/, file);
  }
});

test('work that completes a notice the person already closed changes nothing; an id never made is refused', t => {
  const { center } = createCenter(t);
  const id = center.loading('Reading field: cell_type', { category: 'data' });
  center.dismiss(id);
  // The field read ends after its notice was closed: it must not fail the read.
  assert.doesNotThrow(() => center.complete(id, 'Loaded field: cell_type'));
  assert.equal(center.hasNotification(id), false, 'the closed notice is not shown again');
  assert.throws(() => center.complete('notif-never-made', 'Loaded'), { code: 'notification-missing' });
});

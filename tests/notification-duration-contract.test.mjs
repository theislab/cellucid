/**
 * How long a notification stays on screen belongs to its type, not to the
 * method that published it.
 *
 * `error()` and `fail()` publish the identical `NotificationType.ERROR`, so
 * the duration cannot differ by method: were `error()` to write a `6000`
 * literal and `fail()` nothing, `fail()` would fall through to the 4000 ms
 * default, which hands the longest, most actionable messages the app produces
 * the shortest time on screen. A failed operation ("Could not create the field…",
 * "… failed: …") reaches the user through `fail()`; a refusal published as an
 * error reaches it through `error()`. Nothing about the two messages
 * justifies 4000 against 6000; only the call site would.
 *
 * An error has no timer at all, whatever time its publisher names. A
 * notification cannot be re-opened once dismissed, and an error names something
 * the user has to do, so a timer can only remove the message before it has been
 * read: one said while the page still opens would go before anyone looks. Two
 * things keep that bounded. An error that comes again in the same words keeps
 * its one card. And an ERROR is not an active type, so under the cap on
 * simultaneous notifications `_evictNonActiveUntil` retires it exactly like a
 * success.
 *
 * A card a person is reading stays: one whose Details or whose (i) is open is
 * passed by its timer and by the cap until it is closed, and no card's time
 * runs out while the pointer is over the stack or the keyboard focus is in
 * it. A card with Details stays until dismissed, whoever publishes it: which
 * settings a restore could not use, or why a step no longer applies, is only
 * under Details, which a timer would take away before they are opened.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { getNotificationCenter, NotificationCenter } from '../assets/js/app/notification-center.js';
import { NotificationType } from '../assets/js/app/notification-center/constants.js';
import { reportUnreadSettings } from '../assets/js/app/state/domains/unread-settings.js';
import { cardDocument } from './helpers/card-dom.mjs';

/**
 * A center whose only stubbed part is the DOM, so every duration decision runs
 * for real and is recorded as the schedule request it produces.
 */
function createRecordingCenter(t) {
  const dom = cardDocument(t);
  const center = new NotificationCenter();
  // Work still in progress holds a timer to show its card: it ends with the test.
  t.after(() => center.dismissAll());

  const scheduled = [];
  center.initialized = true;
  center.container = dom.createElement('div');
  dom.body.append(center.container);
  center._scheduleDismiss = (id, notification, duration) => {
    scheduled.push({ id, duration });
  };
  return { center, scheduled };
}

/** The duration one publication resolved to, or null when none was requested. */
function resolvedDuration(scheduled, id) {
  const matches = scheduled.filter(entry => entry.id === id);
  return matches.length === 0 ? null : matches.at(-1).duration;
}

test('the same notification type keeps one lifetime whichever method published it', t => {
  const { center, scheduled } = createRecordingCenter(t);

  const direct = center.error('Dataset could not be opened.', {
    category: 'data',
  });
  const loading = center.loading('Loading h5ad file...', { category: 'data' });
  center.fail(
    loading,
    'No exact UMAP embedding found in obsm. Expected one or more of '
    + 'X_umap_1d, X_umap_2d, or X_umap_3d. Available obsm keys: X_pca.'
  );

  assert.equal(
    center.notifications.get(direct).options.type,
    NotificationType.ERROR
  );
  assert.equal(
    center.notifications.get(loading).options.type,
    NotificationType.ERROR,
    'fail() publishes the same type error() does'
  );
  assert.equal(
    resolvedDuration(scheduled, loading),
    resolvedDuration(scheduled, direct),
    'two ways of publishing one error must not give it two lifetimes'
  );
});

test('an error the user must act on is published without a dismiss timer', t => {
  const { center, scheduled } = createRecordingCenter(t);

  const direct = center.error('Remote server could not be reached.', {
    category: 'connectivity',
  });
  const failed = center.loading('Switching dimension...', {
    category: 'dimension',
  });
  center.fail(failed, '3D position working set exceeds the browser limit.');

  for (const id of [direct, failed]) {
    assert.equal(
      resolvedDuration(scheduled, id),
      0,
      'zero is the "stays until dismissed" duration _scheduleDismiss honours'
    );
  }
  // Every error is dismissible, or "no timer" would be "no way out".
  assert.equal(center.notifications.get(direct).options.dismissible, true);
  assert.equal(center.notifications.get(failed).options.dismissible, true);
});

test('the types that are safe to time out keep the times they had', t => {
  const { center, scheduled } = createRecordingCenter(t);

  const cases = [
    [center.info('Session saved.', { category: 'session' }), 4000],
    [center.success('Disconnected.', { category: 'connectivity' }), 4000],
    [center.warning('Loading directly from Zarr.', { category: 'data' }), 5000],
  ];
  for (const [id, expected] of cases) {
    assert.equal(resolvedDuration(scheduled, id), expected);
  }

  // A completed download is a success and times out like one.
  const active = center.loading('Loading dataset...', {
    category: 'data',
  });
  assert.equal(
    resolvedDuration(scheduled, active),
    null,
    'work in progress never schedules its own removal'
  );
  // Once its card is on screen (NOTICE_AFTER_MS), a completion is a success
  // card that times out like one.
  center._reveal(center.notifications.get(active));
  center.complete(active, 'Opened sample: 2K cells');
  assert.equal(resolvedDuration(scheduled, active), 4000);
});

test('an explicit duration outranks the type default in both directions, but never puts a time on an error', t => {
  const { center, scheduled } = createRecordingCenter(t);

  const pinned = center.warning('Opened on a best guess.', { category: 'data', duration: 0 });
  assert.equal(resolvedDuration(scheduled, pinned), 0, 'a caller that names a duration owns it');

  const refused = center.error('GitHub sign-in did not finish: access was denied.', {
    category: 'annotation',
    duration: 8000,
  });
  assert.equal(resolvedDuration(scheduled, refused), 0, 'an error stays until dismissed');

  const briefInfo = center.info('Copied.', { duration: 1500 });
  assert.equal(resolvedDuration(scheduled, briefInfo), 1500);
});

test('an error said again in the same words keeps its one card, and is said anew once that card was dismissed', t => {
  const { center } = createRecordingCenter(t);
  center.maxNotifications = 2;
  const unreached = () => center.error('GitHub could not be reached.', { category: 'annotation' });
  const first = unreached();
  assert.equal(unreached(), first);
  assert.deepEqual([...center.notifications.keys()], [first]);

  // Other words, other Details or another title are another error; one with something to press is for its own work.
  const more = [
    center.error('GitHub could not be reached.', { category: 'annotation', details: 'HTTP 502' }),
    center.error('GitHub could not be reached.', { category: 'annotation', title: 'Publish' }),
    ...[1, 2].map(() => center.error('The read failed.', { category: 'data', action: { label: 'Retry', run: () => {} } })),
  ];
  assert.equal(new Set([first, ...more]).size, 5);

  // Retired to the earlier messages to make room, it comes back from there: said in one place.
  assert.equal(center.hasNotification(first), false);
  const listed = () => center.overflowMessages.filter(({ message, details, title }) => message === 'GitHub could not be reached.' && !details && !title).length;
  assert.equal(listed(), 1);
  const back = unreached();
  assert.deepEqual([center.hasNotification(back), listed()], [true, 0]);

  center.dismiss(back);
  assert.equal(center.hasNotification(unreached()), true);
});

test('a repeating failure cannot fill the screen, sticky or not', t => {
  const { center } = createRecordingCenter(t);
  center.maxNotifications = 5;

  // Twenty failures in a row, published both ways, with nothing dismissing
  // them: the cap is the only thing holding the screen.
  for (let attempt = 0; attempt < 20; attempt++) {
    if (attempt % 2 === 0) {
      center.error(`Attempt ${attempt} failed.`, { category: 'data' });
    } else {
      const id = center.loading(`Attempt ${attempt}...`, { category: 'data' });
      center.fail(id, `Attempt ${attempt} failed.`);
    }
  }

  assert.ok(
    center.notifications.size <= center.maxNotifications,
    `an unattended failure loop published ${center.notifications.size} at once`
  );
  const types = [...center.notifications.values()]
    .map(notification => notification.options.type);
  assert.deepEqual(
    new Set(types),
    new Set([NotificationType.ERROR]),
    'the survivors are the most recent failures, not a mixed backlog'
  );
  // Every failure retired to make room is still listed, so none is lost.
  assert.equal(
    center.overflowMessages.length + center.notifications.size,
    20
  );
});

test('work in progress is never evicted to make room for a sticky error', t => {
  const { center } = createRecordingCenter(t);
  center.maxNotifications = 3;

  const download = center.loading('Loading X_umap_3d...', {
    category: 'download',
  });
  for (let attempt = 0; attempt < 10; attempt++) {
    center.error(`Field ${attempt} failed to load.`, { category: 'data' });
  }

  assert.equal(
    center.hasNotification(download),
    true,
    'an error that stays until dismissed must not displace running work'
  );
});

/** `center` on a document of its own, its timers the test's own clock. */
function placeOnClock(t, center) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const dom = cardDocument(t);
  center.initialized = true;
  center.container = dom.createElement('div');
  dom.body.append(center.container);
  t.after(() => center.dismissAll());
  return center;
}

test('a card being read stays past its time and is not retired to make room: a notice\'s Details or a job\'s (i) open', t => {
  const center = placeOnClock(t, new NotificationCenter());
  const detailsOf = id => center.notifications.get(id).element.querySelector('.notification-details');
  const infoOf = id => center.notifications.get(id).card.head.querySelector('button');

  const notice = center.warning('2 saved settings could not be used and stay as shown', {
    category: 'session',
    details: 'Render mode: the option "volume" is not available\nPoint size: no such control',
  });
  const job = center.loading('Saving a copy', { category: 'session' });
  center.reveal(job);
  center.complete(job, 'Saved copy.zarr.zip.');
  const unopened = center.warning('Loading directly from Zarr.', { category: 'data' });
  // A person opens the Details of one and the (i) of the other.
  detailsOf(notice).open = true;
  infoOf(job).setAttribute('aria-expanded', 'true');

  t.mock.timers.tick(5000);
  assert.equal(center.hasNotification(unopened), false, 'a card nobody opened goes at its time');
  t.mock.timers.tick(60_000);
  assert.equal(center.hasNotification(notice), true, 'open Details keep the card');
  assert.equal(center.hasNotification(job), true, 'an open (i) keeps the card');

  // The cap passes them by: the oldest card nobody is reading retires to make room.
  center.maxNotifications = 3;
  const first = center.info('Session saved.', { category: 'session' });
  center.info('Copied.', { category: 'session' });
  assert.equal(center.hasNotification(first), false);
  assert.equal(center.hasNotification(notice), true);
  assert.equal(center.hasNotification(job), true);

  // Its (i) closed, the job's card goes when its time next comes round; the notice has Details, so it stays.
  detailsOf(notice).open = false;
  infoOf(job).setAttribute('aria-expanded', 'false');
  t.mock.timers.tick(5000);
  assert.equal(center.hasNotification(job), false);
  assert.equal(center.hasNotification(notice), true);
});

test('the settings a restore could not use are said until dismissed, each under Details', t => {
  const center = placeOnClock(t, getNotificationCenter());
  const { warn } = console;
  console.warn = () => {};
  t.after(() => { console.warn = warn; });

  reportUnreadSettings([
    { label: 'Render mode', reason: 'the option "volume" is not available' },
    { label: 'control-of-a-later-version', reason: 'this version of Cellucid has no such control' },
  ]);
  const [[id, card]] = [...center.notifications];
  assert.equal(card.options.type, NotificationType.WARNING);
  assert.match(card.element.querySelector('.notification-details-text').textContent, /^Render mode: .+\ncontrol-of-a-later-version: .+$/);
  // Longer than any timed card lives, unopened: the person has not read which settings yet.
  t.mock.timers.tick(10 * 60_000);
  assert.equal(center.hasNotification(id), true);
  center.dismiss(id);
  assert.equal(center.hasNotification(id), false);
});

test('a card with Details stays until dismissed, whoever publishes it and whatever time it names', t => {
  const center = placeOnClock(t, new NotificationCenter());
  center.maxNotifications = 10;
  // As the agent's undo says a step that no longer applies, and Community annotation's pull the files it left out.
  const notice = center.warning('Undid Claude\'s 2 steps (to Recently deleted); 1 step no longer applies.', {
    category: 'session', details: '"Color by cell_type": the field is gone.',
  });
  const job = center.loading('Saving a copy', { category: 'session' });
  center.reveal(job);
  center.complete(job, 'Saved copy.zarr.zip (1 MB).', { details: 'Left out:\n• Colors' });
  const later = center.info('Reading the catalog.', { category: 'data' });
  // Shown again under its id with Details, it stays from then on.
  center.show({ id: later, message: 'The catalog has no default dataset.', details: 'datasets.json names none.' });
  const plain = center.info('Copied.', { category: 'session' });
  // A publisher that names a time and, only when the failure has words of its own, Details.
  const partly = words => center.warning('Exported without its legend.', { category: 'render', duration: 6000, ...words });
  const timed = partly({});
  const both = partly({ details: 'the frame is not a rectangle' });

  t.mock.timers.tick(10 * 60_000);
  for (const id of [plain, timed]) assert.equal(center.hasNotification(id), false, 'a card without Details goes at its time');
  for (const id of [notice, job, later, both]) assert.equal(center.hasNotification(id), true);
});

test('no card\'s time runs out while the pointer is over the stack, and it goes once the pointer leaves', t => {
  const center = placeOnClock(t, new NotificationCenter());
  // The stack hears the pointer, as `_init` has it do on the page.
  center._holdStackUnderPointer();
  const timed = center.info('Session saved.', { category: 'session' });
  // A person moves to the card to press its Dismiss, and reads it a while.
  center.container.pointer('enter');
  t.mock.timers.tick(60_000);
  assert.equal(center.hasNotification(timed), true, 'its time ran out under the pointer');

  center.container.pointer('leave');
  t.mock.timers.tick(4000);
  assert.equal(center.hasNotification(timed), false);
});

test('a card folded beside a dialog keeps its time until it shows, and takes no place under the cap', t => {
  const center = placeOnClock(t, new NotificationCenter());
  center.maxNotifications = 1;
  const folded = center.info('Session saved.', { category: 'session' });
  center._foldCards(new Set([center.notifications.get(folded).element]));
  const shown = center.info('Copied.', { category: 'session', duration: 0 });
  t.mock.timers.tick(60_000);
  assert.equal(center.hasNotification(folded), true, 'its time ran out unseen');
  assert.equal(center.overflowMessages.length, 0);
  assert.equal(center.hasNotification(shown), true);

  center._foldCards(new Set());
  t.mock.timers.tick(3999);
  assert.equal(center.hasNotification(folded), true);
  t.mock.timers.tick(1);
  assert.equal(center.hasNotification(folded), false);
});

test('no card\'s time runs out while the keyboard focus is in the stack', t => {
  const center = placeOnClock(t, new NotificationCenter());
  const focused = center.info('Session saved.', { category: 'session' });
  const beside = center.success('Copied.', { category: 'session' });
  // A person tabs to the first card's Dismiss.
  center.notifications.get(focused).element.querySelector('.notification-dismiss').focus();

  t.mock.timers.tick(60_000);
  assert.equal(center.hasNotification(focused), true);
  assert.equal(center.hasNotification(beside), true, 'the focus holds the whole stack, as the pointer does');

  center.container.ownerDocument.activeElement.blur();
  t.mock.timers.tick(4000);
  assert.equal(center.hasNotification(focused), false);
  assert.equal(center.hasNotification(beside), false);

  // A press of the pointer leaves its focus behind: the person is where the pointer is.
  const pressed = center.info('Session saved.', { category: 'session' });
  center.notifications.get(pressed).element.querySelector('.notification-dismiss').focus({ focusVisible: false });
  t.mock.timers.tick(60_000);
  assert.equal(center.hasNotification(pressed), false);
});

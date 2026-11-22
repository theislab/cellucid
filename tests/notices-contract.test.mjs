// The page's notices (`utils/notices.js`): every layer publishes there, and
// the interface's notice cards (`app/notification-center.js`) receive them,
// so a notice shows exactly as the cards show it, and a realm with no cards
// says so instead of losing the notice.

import assert from 'node:assert/strict';
import test from 'node:test';

import { NOTICE_AFTER_MS, notices } from '../assets/js/utils/notices.js';
import { CancellableJob } from '../assets/js/app/jobs/cancellable-job.js';
import { NotificationCenter, getNotificationCenter } from '../assets/js/app/notification-center.js';

class FakeElement {
  constructor() {
    this.hidden = false;
    this.id = '';
    this.classList = { add() {}, remove() {} };
    this.dataset = {};
    this.className = '';
    this.parentNode = null;
  }
  // Every part a card has (its content, message, title), one stand-in each.
  querySelector(selector) {
    this.parts ??= new Map();
    if (selector === '.notification-dismiss' || selector.includes('progress') || selector.includes('speed')) return null;
    if (!this.parts.has(selector)) this.parts.set(selector, new FakeElement());
    return this.parts.get(selector);
  }
  prepend() {}
  append() {}
  after() {}
  removeAttribute() {}
  remove() {}
  appendChild(child) { child.parentNode = this; return child; }
  setAttribute() {}
  addEventListener() {}
}

/** The page's one center, its cards and their document stood in for, its dismissal timers and frames unrun. */
function standInCards(t) {
  const center = getNotificationCenter();
  const saved = {
    initialized: center.initialized,
    container: center.container,
    create: center._createNotificationElement,
    schedule: center._scheduleDismiss,
  };
  const hadRaf = Object.hasOwn(globalThis, 'requestAnimationFrame');
  const hadDocument = Object.hasOwn(globalThis, 'document');
  globalThis.requestAnimationFrame = () => 0;
  globalThis.document = { createElement: () => new FakeElement() };
  center.initialized = true;
  center.container = new FakeElement();
  center._createNotificationElement = id => Object.assign(new FakeElement(), { id });
  center._scheduleDismiss = () => {};
  t.after(() => {
    for (const id of [...center.notifications.keys()]) center.notifications.delete(id);
    center.initialized = saved.initialized;
    center.container = saved.container;
    center._createNotificationElement = saved.create;
    center._scheduleDismiss = saved.schedule;
    if (!hadRaf) delete globalThis.requestAnimationFrame;
    if (!hadDocument) delete globalThis.document;
  });
  return center;
}

test('a notice published through the page\'s notices is the cards\' own: the same card, its id, its refusal', t => {
  const center = standInCards(t);
  const id = notices.info('Session saved.', { category: 'session' });
  assert.equal(center.hasNotification(id), true, 'the cards hold the card the notice made');
  assert.equal(center.notifications.get(id).options.message, 'Session saved.');
  assert.equal(notices.hasNotification(id), true, 'a publisher asks the cards');
  const work = notices.loading('Reading field: cell_type', { category: 'data' });
  assert.equal(center.notifications.get(work).element.hidden, true, 'work in progress is held back (NOTICE_AFTER_MS)');
  notices.complete(work, 'Loaded field: cell_type');
  assert.equal(center.hasNotification(work), false, 'work that ends before its card is shown ends without one');
  assert.equal(notices.dismiss(id), true);
  assert.equal(center.hasNotification(id), false);
  // An option the cards do not know is refused in the publisher's own call.
  assert.throws(() => notices.show({ message: 'x', colour: 'red' }), /colour/);
});

test('a realm whose notice cards are not loaded refuses a notice and says why', async () => {
  const { notices: unreceived } = await import('../assets/js/utils/notices.js?realm-without-cards');
  assert.throws(() => unreceived.error('The file could not be read.'), /No notice cards are loaded in this realm/);
  assert.throws(() => unreceived.dismiss('notif-1'), /No notice cards are loaded in this realm/);
});

test('one center shows a realm\'s notices; a second is refused', async () => {
  const { notices: channel, receiveNotices } = await import('../assets/js/utils/notices.js?realm-of-two-centers');
  const shown = [];
  const cards = () => ({ info: message => { shown.push(message); return 'notif-1'; } });
  receiveNotices(cards);
  receiveNotices(cards);
  assert.equal(channel.info('Opened.'), 'notif-1');
  assert.deepEqual(shown, ['Opened.']);
  assert.throws(() => receiveNotices(() => ({})), /already have their cards/);
  assert.throws(() => receiveNotices(null), TypeError);
});

/** The cards' publishing methods: every method of the center a publisher can call (its own and those mixed in). */
function publishingMethodsOf(cards) {
  return Object.getOwnPropertyNames(cards)
    .filter(name => name !== 'constructor' && !name.startsWith('_') && typeof Object.getOwnPropertyDescriptor(cards, name).value === 'function')
    .sort();
}

test('the channel holds exactly the cards\' publishing methods, and hands each every argument as given', async () => {
  assert.deepEqual(Object.keys(notices).sort(), publishingMethodsOf(NotificationCenter.prototype),
    'a method the cards have and the channel lacks is a notice no publisher can make');
  const { notices: channel, receiveNotices } = await import('../assets/js/utils/notices.js?realm-of-recorded-cards');
  const heard = [];
  const cards = Object.fromEntries(Object.keys(channel).map(name => [name, (...args) => {
    heard.push([name, ...args]);
    return `answer of ${name}`;
  }]));
  receiveNotices(() => cards);
  for (const name of Object.keys(channel)) {
    assert.equal(channel[name]('first', 2, { third: true }, null), `answer of ${name}`, `${name} answers what the cards answer`);
    assert.deepEqual(heard.at(-1), [name, 'first', 2, { third: true }, null], `${name} hands the cards every argument`);
  }
});

test('a job whose work ends between NOTICE_AFTER_MS and twice it shows its card at NOTICE_AFTER_MS, and a saved file\'s outcome after it', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const center = standInCards(t);
  const onScreen = () => [...center.notifications.values()].filter(card => !card.element.hidden).map(card => card.options);
  const job = new CancellableJob({ title: 'Save AnnData with this state', successNotice: true });
  t.mock.timers.tick(NOTICE_AFTER_MS);
  assert.deepEqual(onScreen().map(card => card.type), ['progress'], 'its card is on screen once its work has run NOTICE_AFTER_MS');
  t.mock.timers.tick(NOTICE_AFTER_MS / 2);
  job.succeed('Saved copy.zarr.zip (5.0 MB)');
  assert.deepEqual(onScreen().map(card => [card.type, card.message]), [['success', 'Saved copy.zarr.zip (5.0 MB)']],
    'the person is told the file was saved');
});

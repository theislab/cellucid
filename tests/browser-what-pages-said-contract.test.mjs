/**
 * What the pages of a browser test said (`tests/browser/helpers/what-pages-said.mjs`), the one record of
 * the notifications a page published:
 *
 * - each notification is recorded as it appears and kept past its removal, with each change of what it says as a
 *   state of it (held back, revealed, completed in place), and a change that says nothing new adds no state;
 * - a notification taken off the page is let go: its last state is kept, its observer disconnected, and nothing of
 *   the record holds the element (a test of what the app keeps alive sees only the app's); one put back is the
 *   notice it was;
 * - the record is the document's: run again in its document (a window kept for a second document runs the
 *   context's init scripts again) the script changes nothing, and a new document in a kept window has its own;
 * - a spec reads it whole or since a mark of the same document (a navigation starts a new record), and waits for a
 *   notification that says something, whenever it is published;
 * - a failed test names every console and page error once with how often, and what each open page showed (each
 *   notification's words now, where it is and what it said before, and the opening over the viewer), as annotations
 *   and on the test's output; a page that cannot be read any more is said so, and a closed one is passed over;
 * - a test whose pages said that the WebAssembly kernels' warm-up failed fails, and only that test.
 *
 * The page's side runs here as a browser runs it (`tests/helpers/stand-in-page.mjs`): the init script and each read
 * are serialized by their text into a document of their own, with a stand-in DOM that delivers mutation records as
 * the browser does.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import v8 from 'node:v8';
import vm from 'node:vm';

import {
  WARM_UP_FAILED, expectNoFailedWarmUp, forgetFailedWarmUps, nameWhatPagesSaid, notificationsMark, notificationsShown, watchWhatPagesSay, whenNotified,
} from './browser/helpers/what-pages-said.mjs';
import { standInContext, standInPage } from './helpers/stand-in-page.mjs';

// A full collection on demand, to show what the record lets go is gone.
v8.setFlagsFromString('--expose-gc');
const collectGarbage = vm.runInNewContext('gc');

/**
 * A document of the stand-in DOM, as `notification-center.js` changes it: notifications added (each, or inside an
 * element that holds them), changed in place, and taken off the page, each delivered to the observers as the
 * browser delivers mutation records.
 */
function noticeDocument(window) {
  let watchers = [];
  const onPage = new Set();
  const deliver = (target, record) => {
    for (const { observer, target: watched } of [...watchers]) if (watched === target && watchers.some(each => each.observer === observer)) observer.callback([record]);
  };
  window.MutationObserver = class {
    constructor(callback) { this.callback = callback; }
    observe(target, options) { watchers.push({ observer: this, target, options }); }
    disconnect() { watchers = watchers.filter(each => each.observer !== this); }
    takeRecords() { return []; }
  };
  const noticeElement = ({ id, type, title = '', message = '', hidden = false, cancel = false }) => {
    const part = text => ({ get textContent() { return text(); } });
    const element = {
      nodeType: 1, id, hidden, title, message, cancel,
      get isConnected() { return onPage.has(element); },
      classList: { contains: name => name === 'notification' },
      dataset: { type },
      querySelector(selector) {
        if (selector === '.notification-title') return element.title === '' ? null : part(() => element.title);
        if (selector === '.notification-message') return element.message === '' ? null : part(() => element.message);
        if (selector === '.notification-content') return part(() => `  ${element.title}\n ${element.message} ${element.cancel ? 'Cancel' : ''}`);
        if (selector === '[data-role="cancel"]') return element.cancel ? {} : null;
        return null;
      },
      querySelectorAll: () => [],
      /** Change what it says (or holds): the browser then tells the observers watching it. */
      change(patch) {
        Object.assign(element, patch);
        if (patch.type !== undefined) element.dataset.type = patch.type;
        deliver(element, { target: element });
      },
    };
    return element;
  };
  /** What holds notifications (the stack), added with them inside. */
  const holder = elements => ({
    nodeType: 1,
    classList: { contains: () => false },
    querySelectorAll: selector => (selector === '.notification' ? elements : []),
  });
  const document = {
    querySelector: () => null,
    /** The observers watching `target` now. */
    watching: target => watchers.filter(each => each.target === target).length,
    add(options) {
      const element = noticeElement(options);
      onPage.add(element);
      deliver(document, { addedNodes: [element], removedNodes: [] });
      return element;
    },
    /** Put `elements` back on the page inside what holds them. */
    putBack(elements) {
      for (const element of elements) onPage.add(element);
      deliver(document, { addedNodes: [holder(elements)], removedNodes: [] });
    },
    /** Take `elements` off the page, inside what holds them when there are several. */
    remove(...elements) {
      for (const element of elements) onPage.delete(element);
      deliver(document, { addedNodes: [], removedNodes: elements.length === 1 ? elements : [holder(elements)] });
    },
    /** Move `element` within the page: off and back in one task, so observers hear both at once. */
    move(element) {
      for (const { observer, target } of [...watchers]) {
        if (target === document) observer.callback([{ addedNodes: [], removedNodes: [element] }, { addedNodes: [element], removedNodes: [] }]);
      }
    },
  };
  return document;
}

let now = 1000;
const tick = ms => { now += ms; };
const GLOBALS = { Node: { ELEMENT_NODE: 1 }, performance: { now: () => now } };

/** A page of `context` whose documents hold notifications. */
function noticePage(url, context) {
  return standInPage(url, context, { globals: GLOBALS, newDocument: noticeDocument });
}

test('each notification is kept with every state it went through; a change that says nothing new adds none', async () => {
  const context = standInContext();
  await watchWhatPagesSay(context);
  await watchWhatPagesSay(context);
  assert.equal(context.initScripts.length, 1, 'a context met twice is recorded once');
  const page = noticePage('http://127.0.0.1:4173/', context);
  const document = page.open();
  const start = now;

  // Work in progress, held back for its first second, then shown, then completed in place.
  const opening = document.add({ id: 'notif-1', type: 'progress', title: 'Opening', message: 'a.h5ad', hidden: true, cancel: true });
  tick(1000);
  opening.change({ hidden: false });
  opening.change({});
  tick(400);
  opening.change({ type: 'success', title: '', message: 'Opened a.h5ad: 120 cells', cancel: false });
  document.remove(opening);
  tick(5);
  document.add({ id: 'notif-2', type: 'error', title: 'Loading failed', message: 'not a valid HDF5 file' });

  const notices = await notificationsShown(page);
  assert.deepEqual(notices.map(({ id, at, gone, type, title, message, held, cancel }) => ({ id, at, gone, type, title, message, held, cancel })), [
    { id: 'notif-1', at: start, gone: true, type: 'success', title: '', message: 'Opened a.h5ad: 120 cells', held: false, cancel: false },
    { id: 'notif-2', at: start + 1405, gone: false, type: 'error', title: 'Loading failed', message: 'not a valid HDF5 file', held: false, cancel: false },
  ]);
  assert.deepEqual(notices[0].states.map(({ at, type, held, cancel, text }) => ({ at, type, held, cancel, text })), [
    { at: start, type: 'progress', held: true, cancel: true, text: 'Opening a.h5ad Cancel' },
    { at: start + 1000, type: 'progress', held: false, cancel: true, text: 'Opening a.h5ad Cancel' },
    { at: start + 1400, type: 'success', held: false, cancel: false, text: 'Opened a.h5ad: 120 cells' },
  ]);
});

test('a notification taken off the page is let go: its last state is kept, its observer ends, and nothing of the record holds it', async () => {
  const context = standInContext();
  await watchWhatPagesSay(context);
  const page = noticePage('http://127.0.0.1:4173/', context);
  const document = page.open();

  // Made and removed out of this test's reach, so only the record could still hold them.
  const shownAndGone = () => {
    const card = document.add({ id: 'notif-1', type: 'info', message: 'Saving…' });
    const others = [document.add({ id: 'notif-2', type: 'info', message: 'one' }), document.add({ id: 'notif-3', type: 'info', message: 'two' })];
    card.change({ type: 'success', message: 'Saved' });
    assert.equal(document.watching(card), 1, 'a notice on the page is watched');
    // Its last words, said in the same task it leaves in: taken as it goes.
    card.message = 'Saved to my-session.cellucid-session';
    document.remove(card);
    // A stack taken off with its cards.
    document.remove(...others);
    return [card, ...others].map(element => ({ watched: document.watching(element), held: new WeakRef(element) }));
  };
  const gone = shownAndGone();
  assert.deepEqual(gone.map(({ watched }) => watched), [0, 0, 0], 'no observer is left on a notice off the page');

  const notices = await notificationsShown(page);
  assert.deepEqual(notices.map(({ id, gone: isGone, message }) => ({ id, gone: isGone, message })), [
    { id: 'notif-1', gone: true, message: 'Saved to my-session.cellucid-session' },
    { id: 'notif-2', gone: true, message: 'one' },
    { id: 'notif-3', gone: true, message: 'two' },
  ]);
  assert.deepEqual(notices[0].states.map(state => state.message), ['Saving…', 'Saved', 'Saved to my-session.cellucid-session']);

  // Past the job that made the references: then a collection takes what nothing holds.
  await new Promise(resolve => setImmediate(resolve));
  collectGarbage();
  assert.deepEqual(gone.map(({ held }) => held.deref() === undefined), [true, true, true], 'the record holds no element it let go');
});

test('a notification moved within the page stays watched; one put back on the page is the notice it was', async () => {
  const context = standInContext();
  await watchWhatPagesSay(context);
  const page = noticePage('http://127.0.0.1:4173/', context);
  const document = page.open();
  const card = document.add({ id: 'notif-1', type: 'progress', message: 'Reading genes…' });
  document.move(card);
  assert.equal(document.watching(card), 1);
  assert.deepEqual((await notificationsShown(page)).map(({ gone }) => gone), [false]);

  // The stack taken off while a dialog opens, then put back inside it: the same notice, watched again.
  document.remove(card);
  assert.equal(document.watching(card), 0);
  document.putBack([card]);
  card.change({ type: 'success', message: 'Read 3 genes' });
  const notices = await notificationsShown(page);
  assert.equal(notices.length, 1, 'one notice, not a second one for the same card');
  assert.deepEqual(notices.map(({ gone, message, states }) => ({ gone, message, said: states.map(state => state.message) })), [
    { gone: false, message: 'Read 3 genes', said: ['Reading genes…', 'Read 3 genes'] },
  ]);
  assert.equal(document.watching(card), 1);
});

test('run again in its document the script changes nothing; a new document in a kept window has its own record', async () => {
  const context = standInContext();
  await watchWhatPagesSay(context);
  const page = noticePage('http://127.0.0.1:4173/', context);
  const first = page.open();
  first.add({ id: 'notif-1', type: 'info', message: 'before' });
  const mark = await notificationsMark(page);

  // The context's scripts run a second time in the same document: no error, the same record, one observer.
  page.runInitScripts();
  assert.deepEqual(await notificationsMark(page), mark);
  const second = first.add({ id: 'notif-2', type: 'info', message: 'after' });
  assert.equal(first.watching(second), 1, 'one observer a notice');
  assert.deepEqual((await notificationsShown(page)).map(notice => notice.message), ['before', 'after']);

  // The window kept for the page the popup then shows: the new document is recorded, on its own.
  const shown = page.nextDocument();
  shown.add({ id: 'notif-1', type: 'success', message: 'signed in' });
  assert.notEqual((await notificationsMark(page)).document, mark.document);
  assert.deepEqual((await notificationsShown(page, { since: mark })).map(notice => notice.message), ['signed in']);
});

test('a read since a mark holds what came after it, in the same document; a new document reads its own whole', async () => {
  const context = standInContext();
  await watchWhatPagesSay(context);
  const page = noticePage('http://127.0.0.1:4173/', context);
  let document = page.open();
  document.add({ id: 'notif-1', type: 'info', message: 'before' });
  const mark = await notificationsMark(page);
  document.add({ id: 'notif-2', type: 'success', message: 'after' });
  assert.deepEqual((await notificationsShown(page, { since: mark })).map(notice => notice.message), ['after']);
  assert.deepEqual((await notificationsShown(page)).map(notice => notice.message), ['before', 'after']);

  document = page.open();
  document.add({ id: 'notif-1', type: 'success', message: 'reloaded' });
  assert.deepEqual((await notificationsShown(page, { since: mark })).map(notice => notice.message), ['reloaded']);
});

test('a spec waits for a notification that says something, in any of its states, whenever it is published', async () => {
  const context = standInContext();
  await watchWhatPagesSay(context);
  const page = noticePage('http://127.0.0.1:4173/', context);
  const document = page.open();
  const saving = document.add({ id: 'notif-1', type: 'progress', message: 'Saving the session…' });
  let said = null;
  const waiting = whenNotified(page, /failed to save/i).then(text => { said = text; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(said, null, 'nothing has said it yet');
  saving.change({ type: 'error', message: 'Failed to save the session: the disk is full' });
  saving.change({ message: 'Dismissed' });
  await waiting;
  assert.equal(said, 'Failed to save the session: the disk is full');
});

test('a failed test names every console and page error once with how often, and what each open page showed', async t => {
  const context = standInContext();
  await watchWhatPagesSay(context);
  const shown = noticePage('http://127.0.0.1:4173/?a', context);
  const document = shown.open();
  const start = now;
  const refused = document.add({ id: 'notif-1', type: 'loading', message: 'Opening notes.txt' });
  tick(312);
  refused.change({ type: 'error', title: 'Cannot open this file', message: '"notes.txt" is not a file Cellucid can open.' });
  document.remove(refused);
  const unreadable = noticePage('http://127.0.0.1:4173/?b', context);
  unreadable.evaluate = async () => { throw new Error('Target page, context or browser has been closed'); };
  const closed = noticePage('http://127.0.0.1:4173/?c', context);
  closed.closed = true;
  context.pages = () => [shown, unreadable, closed];
  const message = (type, text) => ({ type: () => type, text: () => text });
  context.emit('console', message('error', 'The dataset could not be read.'));
  context.emit('console', message('warning', 'not an error'));
  context.emit('console', message('error', 'The dataset could not be read.'));
  context.emit('weberror', { error: () => Object.assign(new Error('boom'), { stack: 'Error: boom\n    at app.js:1:1' }) });

  const logged = [];
  t.mock.method(console, 'log', line => logged.push(line));
  const testInfo = { title: 'a test', annotations: [] };
  await nameWhatPagesSaid(context, testInfo);
  // The test's own context is also one its browser opened: named once.
  await nameWhatPagesSaid(context, testInfo);
  const expected = [
    `http://127.0.0.1:4173/?a: notification (error, gone, shown at ${start} ms): Cannot open this file — "notes.txt" is not a file Cellucid can open. (before: Opening notes.txt)`,
    'http://127.0.0.1:4173/?b: (what it showed could not be read: Target page, context or browser has been closed)',
    'console error (2 times): The dataset could not be read.',
    'page error: Error: boom\n    at app.js:1:1',
  ];
  assert.deepEqual(testInfo.annotations, expected.map(description => ({ type: 'said', description })));
  assert.deepEqual(logged, expected.map(line => `[said] a test -> ${line}`));
});

test('a test whose pages said the kernels\' warm-up failed fails with what they said, and the next one does not', async () => {
  const context = standInContext();
  await watchWhatPagesSay(context);
  const message = (type, text) => ({ type: () => type, text: () => text });
  context.emit('console', message('error', 'The dataset could not be read.'));
  expectNoFailedWarmUp();
  const said = `[Compute] 32-bit: ${WARM_UP_FAILED}: RuntimeError: access to a null reference`;
  context.emit('console', message('error', said));
  assert.throws(expectNoFailedWarmUp, { code: 'kernels-warm-up-failed', message: `The run went on, but its page said: ${said}` });
  forgetFailedWarmUps();
  expectNoFailedWarmUp();
});

test('a context never watched names only what its open pages show', async () => {
  const context = standInContext();
  const page = noticePage('about:blank', context);
  page.open();
  context.pages = () => [page];
  const testInfo = { title: 'quiet', annotations: [] };
  await nameWhatPagesSaid(context, testInfo);
  assert.deepEqual(testInfo.annotations, []);
});

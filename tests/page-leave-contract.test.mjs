// The page's rule for a load that fails while it is being left (`utils/page-leave.js`), as the page's own
// code follows it (`app/app-code.js` `failedLoad`, held in the browser by `code-load-failure.spec.mjs`) and as
// every worker the page starts follows it (`workers/worker-script.js` `startWorker`): from `beforeunload` on, or
// from the app's own word that it leaves for another site (`beginPageLeave`), a failure is held until the page
// hides (said nowhere) or shows it stays (said, once). Work the app starts on its own schedule waits meanwhile
// (`untilPageStays`), and starts nothing once the page is left. A page gone Back to before its code is in loads
// itself anew (`app/ui/core/code-load-watch.js`), which is a leaving too.
import assert from 'node:assert/strict';
import test from 'node:test';

import * as scripts from '../assets/workers/scripts.js';
import { beginPageLeave, pageLeaving, untilPageStays, watchPageLeave } from '../assets/js/utils/page-leave.js';
import { onWorkerScriptFailure, startWorker } from '../assets/js/workers/worker-script.js';
import { isCancellation } from '../assets/js/utils/abort.js';
import { runHeadScript } from './helpers/head-script.mjs';

// The page's window and its navigation, as the page's start watches them (one watch a page): the script of its head
// first, then the page's code. The code behind its first view is still on its way, until the first test has it in.
let loadedAnew = 0;
const page = Object.assign(new EventTarget(), { navigation: new EventTarget(), location: { search: '', reload: () => { loadedAnew += 1; } } });
/** What the start's own failure screen would say. */
const start = { dataset: {} };
runHeadScript('app/ui/core/code-load-watch.js', {
  AbortSignal, Event, URLSearchParams, window: page,
  location: { pathname: '/' },
  fetch: (...asked) => fetch(...asked),
  document: { documentElement: start, body: null, getElementById: () => null, querySelector: () => null },
});
watchPageLeave(page);
// What the page's code asks once a worker or a part of it failed: which build the server has, unanswered here.
Object.assign(globalThis, { document: { querySelector: () => null }, location: page.location });

const transition = (type, persisted) => Object.assign(new Event(type), { persisted });
const beginLeaving = () => page.dispatchEvent(new Event('beforeunload'));
const left = () => page.dispatchEvent(transition('pagehide', false));
/** Every way a page asked to leave shows it stays. */
const STAYS = [
  ['a key pressed', () => page.dispatchEvent(new Event('keydown'))],
  ['a pointer pressed', () => page.dispatchEvent(new Event('pointerdown'))],
  ['back from the back/forward cache', () => {
    page.dispatchEvent(transition('pagehide', true));
    page.dispatchEvent(transition('pageshow', true));
  }],
  ['a navigation that failed', () => page.navigation.dispatchEvent(new Event('navigateerror'))],
];
/** Every promise continuation queued so far has run. */
const settled = () => new Promise(resolve => setImmediate(resolve));

/**
 * A worker as the page's engine makes one: an event target that can be ended, whose `onerror` is a handler
 * attribute as the platform's is (its listener takes its place among the others when it is first set).
 */
class StartedWorker extends EventTarget {
  constructor(script, options) {
    super();
    this.script = script;
    this.options = options;
    this.ended = false;
    /** @type {((event: Event) => void)|null|undefined} */
    this.handler = undefined;
  }

  set onerror(handler) {
    if (this.handler === undefined) this.addEventListener('error', event => this.handler?.(event));
    this.handler = handler;
  }

  get onerror() {
    return this.handler ?? null;
  }

  terminate() {
    this.ended = true;
  }
}

/**
 * Start a worker as the app does, with a starter's own handler and a listener of worker failures: what each hears.
 * @param {(worker: StartedWorker, heard: {starter: Event[], failures: Event[]}) => Promise<void>|void} body
 */
async function withStartedWorker(body) {
  const previous = globalThis.Worker;
  globalThis.Worker = StartedWorker;
  const heard = { starter: [], failures: [] };
  const stop = onWorkerScriptFailure(event => heard.failures.push(event));
  try {
    const worker = /** @type {StartedWorker} */ (/** @type {unknown} */ (startWorker(scripts.pointRasterWorkerScript(), { type: 'module' })));
    worker.onerror = event => {
      event.preventDefault();
      heard.starter.push(event);
    };
    await body(worker, heard);
  } finally {
    stop();
    globalThis.Worker = previous;
    // The page is not being left once a case ends.
    page.dispatchEvent(new Event('keydown'));
  }
}

test('a page gone Back to, or shown again, before its code is in loads itself anew and says nothing of the loads that stopped; one that has its code stays as it is', async t => {
  /** @type {PromiseWithResolvers<Response>} */
  let server;
  t.mock.method(globalThis, 'fetch', () => server.promise);
  const { failedLoad } = await import('../assets/js/app/app-code.js');
  const stopped = () => new TypeError('Importing a module script failed.');
  for (const [name, told] of [['Back', () => page.dispatchEvent(new Event('popstate'))], ['shown again', () => page.dispatchEvent(transition('pageshow', true))]]) {
    loadedAnew = 0;
    server = Promise.withResolvers();
    const parts = [];
    const fail = () => {
      page.dispatchEvent(Object.assign(new Event('cellucid-code-load-failed'), { detail: { entry: 'main.js', error: stopped() } }));
      void failedLoad(stopped()).then(outcome => { parts.push(outcome); });
    };
    // A load can end before the page is told, and after; the server answers before the browser's own word of the reload.
    fail();
    await settled();
    told();
    server.resolve(new Response('<meta name="cellucid-web-build-id" content="this-build">'));
    fail();
    await settled();
    await settled();
    assert.equal(loadedAnew, 1, name);
    assert.deepEqual(parts, [], `${name}: held until the page goes`);
    left();
    await settled();
    assert.deepEqual(parts.map(isCancellation), [true, true], name);
    assert.deepEqual(start.dataset, {}, name);
    page.dispatchEvent(new Event('keydown'));
  }
  // Shown for the first time, a page loads nothing anew; nor does one whose code is in.
  loadedAnew = 0;
  page.dispatchEvent(transition('pageshow', false));
  page.dispatchEvent(new Event('cellucid-code-is-in'));
  page.dispatchEvent(new Event('popstate'));
  page.dispatchEvent(transition('pageshow', true));
  assert.equal(loadedAnew, 0);
  assert.equal(pageLeaving(), null);
});

test('the page being left: from beforeunload on, until it hides for good or shows it stays', async () => {
  assert.equal(pageLeaving(), null);
  beginLeaving();
  const leaving = pageLeaving();
  assert.ok(leaving instanceof Promise);
  // Asked again, and asked to leave again, it is the same leaving.
  beginLeaving();
  assert.equal(pageLeaving(), leaving);
  left();
  assert.equal(await leaving, true);
  for (const [how, stay] of STAYS) {
    page.dispatchEvent(new Event('keydown'));
    assert.equal(pageLeaving(), null, how);
    beginLeaving();
    const asked = pageLeaving();
    stay();
    assert.equal(await asked, false, how);
    assert.equal(pageLeaving(), null, how);
  }
  // Into the back/forward cache, the page may come back: it is still being left.
  beginLeaving();
  const cached = pageLeaving();
  page.dispatchEvent(transition('pagehide', true));
  assert.equal(pageLeaving(), cached);
  page.dispatchEvent(new Event('keydown'));
  assert.equal(await cached, false);
  // The app that leaves for another site says so itself: one leaving with what the browser says of it, if it does.
  beginPageLeave();
  const own = pageLeaving();
  assert.ok(own instanceof Promise);
  beginLeaving();
  assert.equal(pageLeaving(), own);
  left();
  assert.equal(await own, true);
  page.dispatchEvent(new Event('keydown'));
});

test('work on the app\'s own schedule goes on at once while the page is not being left, once it shows it stays, and never once it is left', async () => {
  /** Whether `waiting` has resolved once every continuation queued so far has run. */
  const resolved = async waiting => {
    let done = false;
    void waiting.then(() => { done = true; });
    await settled();
    return done;
  };
  assert.equal(await resolved(untilPageStays()), true, 'not being left');
  for (const [how, stay] of STAYS) {
    beginLeaving();
    const waiting = untilPageStays();
    assert.equal(await resolved(waiting), false, `${how}: held while the page is being left`);
    stay();
    assert.equal(await resolved(waiting), true, how);
  }
  // Left while it waits, and asked once it is left: neither goes on (the page that would run it is gone).
  beginLeaving();
  const waiting = untilPageStays();
  left();
  assert.equal(await resolved(waiting), false);
  assert.equal(await resolved(untilPageStays()), false);
  // A page that comes back from the back/forward cache with its work goes on.
  page.dispatchEvent(new Event('keydown'));
  assert.equal(await resolved(untilPageStays()), true);
});

test('a worker that fails while the page is not being left is heard at once, by its starter and the failure listeners', async () => {
  await withStartedWorker((worker, heard) => {
    const event = new ErrorEvent('error', { message: 'SyntaxError: the worker\'s code', cancelable: true });
    worker.dispatchEvent(event);
    assert.deepEqual(heard.starter, [event]);
    assert.deepEqual(heard.failures, [event]);
    assert.equal(worker.ended, false);
  });
});

test('a worker whose script fails while the page is being left is said to have failed by nobody once the page is left, and is ended', async () => {
  await withStartedWorker(async (worker, heard) => {
    beginLeaving();
    const event = new Event('error', { cancelable: true });
    worker.dispatchEvent(event);
    // The engine is told the failure is handled: nothing of it reaches the console.
    assert.equal(event.defaultPrevented, true);
    await settled();
    assert.deepEqual(heard, { starter: [], failures: [] });
    left();
    await settled();
    assert.deepEqual(heard, { starter: [], failures: [] });
    assert.equal(worker.ended, true);
  });
});

for (const [how, stay] of STAYS) {
  test(`a worker whose script fails while the page is being left is heard once, as it failed, once the page shows it stays (${how})`, async () => {
    await withStartedWorker(async (worker, heard) => {
      beginLeaving();
      worker.dispatchEvent(new ErrorEvent('error', { message: 'Error: its code threw', filename: 'pool-worker.js', lineno: 3, colno: 7, cancelable: true }));
      await settled();
      assert.deepEqual(heard, { starter: [], failures: [] });
      stay();
      await settled();
      assert.equal(heard.starter.length, 1);
      const [event] = heard.starter;
      assert.ok(event instanceof ErrorEvent);
      assert.deepEqual(
        { type: event.type, message: event.message, filename: event.filename, lineno: event.lineno, colno: event.colno, cancelable: event.cancelable },
        { type: 'error', message: 'Error: its code threw', filename: 'pool-worker.js', lineno: 3, colno: 7, cancelable: true }
      );
      assert.equal(event.defaultPrevented, true, 'the starter handled it');
      assert.deepEqual(heard.failures, [event]);
      assert.equal(worker.ended, false);
      // A script that did not load says no more than that, after a stay too.
      beginLeaving();
      worker.dispatchEvent(new Event('error', { cancelable: true }));
      stay();
      await settled();
      assert.equal(heard.starter.length, 2);
      assert.ok(!(heard.starter[1] instanceof ErrorEvent));
      assert.equal(heard.failures.length, 2);
    });
  });
}

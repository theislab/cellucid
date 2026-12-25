/**
 * The notebook widget's front end (`widget.js`, shared byte for byte by
 * cellucid-python and cellucid-r) relays the page's requests to the kernel:
 * the requests of one task go as one message at once (the kernel answers
 * each as it is ready: Python on threads, R in turn), nothing waits on
 * answers still out, and a request the page withdraws before its message
 * went is never sent; a kernel that takes a few messages at once
 * (`_fetch_messages`, R) has at most that many, the requests asked meanwhile
 * gathered into the next. Driven here with a fake output, frame and kernel
 * model.
 */
// It asks git which commit each sibling checkout is at.
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';

import { absentSibling } from '../scripts/shared-files.mjs';
import { runChild } from './helpers/sync-child.mjs';
import { until } from './helpers/until.mjs';

// Both shipped copies, each with the checkout it was read from. The
// behavior contracts below run on each copy, so when the two differ (a
// sibling repository checked out before its push landed, in CI) the copy
// that is behind is the one named by its failing behavior tests.
// The checkouts are next to this one, or where CELLUCID_PYTHON_ROOT and
// CELLUCID_R_ROOT say (a worktree, a CI checkout elsewhere).
const here = path.dirname(fileURLToPath(import.meta.url));
const ROOTS = Object.freeze({
  'cellucid-python': process.env.CELLUCID_PYTHON_ROOT ?? path.resolve(here, '..', '..', 'cellucid-python'),
  'cellucid-r': process.env.CELLUCID_R_ROOT ?? path.resolve(here, '..', '..', 'cellucid-r'),
});
const COPIES = [
  { repository: 'cellucid-python', file: pathToFileURL(path.join(ROOTS['cellucid-python'], 'src', 'cellucid', 'jupyter', 'static', 'widget.js')) },
  { repository: 'cellucid-r', file: pathToFileURL(path.join(ROOTS['cellucid-r'], 'inst', 'widget', 'widget.js')) },
].map(({ repository, file }) => {
  const missing = `no ${repository} checkout at ${ROOTS[repository]}`;
  return { repository, file, skip: absentSibling(existsSync(file), missing) && missing };
});
const APP = 'https://app.cellucid.com';

/** The commit a sibling checkout is at, with its date, or why it is unknown. */
function checkoutOf(repository) {
  const directory = ROOTS[repository];
  const run = runChild('git', ['-C', directory, 'log', '-1', '--format=%h committed %cI'], { encoding: 'utf8' });
  return run.status === 0 ? run.stdout.trim() : 'commit unknown (not a git checkout)';
}

// Messages cross the page's port after no fixed time (later on Windows):
// a test waits for what the widget sends (`until`), or for the widget to have
// heard the page (`quiet`), never for a pause.

/**
 * A notebook output with the widget rendered in it, before its page said
 * anything: its frame (`posted`: what the widget posted it), what it sent the
 * kernel, the kernel's messages to it, and its window's `message` listener.
 */
async function renderWidget(t, source, state = {}) {
  const { default: widget } = await import(source.href);
  const frames = [];
  const made = [];
  globalThis.document = {
    createElement(tag) {
      const element = {
        tag, style: {}, text: '', append(...parts) { element.text += parts.filter(part => typeof part === 'string').join(''); },
        setAttribute() {}, addEventListener() {},
      };
      made.push(element);
      if (tag === 'iframe') {
        element.posted = [];
        element.contentWindow = { postMessage: (message, origin, transfer) => element.posted.push({ message, origin, transfer }) };
        frames.push(element);
      }
      return element;
    },
  };
  const windowListeners = new Map();
  globalThis.window = {
    addEventListener: (name, listener) => windowListeners.set(name, listener),
    removeEventListener: name => windowListeners.delete(name),
  };
  const sent = [];
  const kernelListeners = [];
  const model = {
    get: name => ({ web_source_url: APP, height: 600, _binary: 'buffers', ...state }[name]),
    send: content => sent.push(content),
    on: (name, listener) => { if (name === 'msg:custom') kernelListeners.push(listener); },
    off: () => {},
  };
  const end = widget.render({ model, el: { append() {} } });
  const view = sent.find(message => message.t === 'attach').v;
  t.after(() => {
    end();
    delete globalThis.document;
    delete globalThis.window;
  });
  return {
    frame: frames[0],
    sent,
    /** What the output says over the frame, or null while it says nothing. */
    said: () => made.filter(element => element.className === 'cellucid-widget-status').map(element => (element.hidden ? null : element.textContent))[0],
    /** The lines under the frame, or null while there are none. */
    printed: () => made.filter(element => element.className === 'cellucid-widget-printed').map(element => (element.hidden ? null : element.text))[0],
    fromKernel: message => kernelListeners.forEach(listener => listener({ ...message, v: view }, [])),
    toWindow: event => windowListeners.get('message')(event),
  };
}

/** A notebook output with the widget rendered in it, and its page connected. */
async function renderedWidget(t, source, state = {}) {
  const { frame, sent, fromKernel, toWindow } = await renderWidget(t, source, state);
  fromKernel({ t: 'credentials', viewerId: 'v', viewerToken: 't' });
  toWindow({ source: frame.contentWindow, origin: APP, data: { cellucidViewerEmbed: 'ready' } });
  const page = frame.posted.at(-1).transfer[0];
  const answers = [];
  page.onmessage = event => answers.push(event.data);
  t.after(() => page.close());
  let probes = 0;
  return {
    frame,
    page,
    answers,
    /**
     * Resolves once the widget heard every message the page sent before, and
     * ran the task that gathers what they asked: a port delivers in order,
     * and an `open` after them is relayed to the kernel as it is heard.
     */
    async quiet() {
      const s = -(++probes);
      page.postMessage({ t: 'open', s });
      await until(() => sent.some(message => message.t === 'open' && message.s === s), 'the widget heard the page');
      await new Promise(resolve => setTimeout(resolve, 0));
    },
    batches: () => sent.filter(message => message.t === 'fetch').map(message => message.requests.map(request => request.id)),
    answer: ids => fromKernel({ t: 'answers', answers: ids.map(id => ({ id, status: 404, headers: {}, buffer: -1 })) }),
  };
}

for (const { repository, file, skip } of COPIES) {
  test(`${repository}: an output whose kernel does not answer says when it will and that an exported page has none, and opens when it answers`, { skip }, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { frame, fromKernel, toWindow, said } = await renderWidget(t, file);
    toWindow({ source: frame.contentWindow, origin: APP, data: { cellucidViewerEmbed: 'ready' } });
    const waiting = said();
    t.mock.timers.tick(60_000);
    assert.notEqual(said(), waiting, 'a long wait says what it may mean');
    assert.match(said(), /exported/);
    // The cell that ran has ended: the viewer opens all the same.
    fromKernel({ t: 'credentials', viewerId: 'v', viewerToken: 't' });
    assert.equal(said(), null);
    assert.equal(frame.posted.at(-1).message.viewerId, 'v');
    frame.posted.at(-1).transfer[0].close();
    t.mock.timers.tick(60_000);
    assert.equal(said(), null, 'nothing is said once the viewer is open');
  });
}

for (const { repository, file, skip } of COPIES) {
  test(`${repository}: what a hook prints is shown under the viewer, line after line`, { skip }, async t => {
    const { fromKernel, printed } = await renderWidget(t, file);
    assert.equal(printed(), null, 'no room is taken before a hook prints');
    fromKernel({ t: 'printed', text: 'selected 3 cells\n' });
    fromKernel({ t: 'printed', text: 'selected 5 cells\n' });
    assert.equal(printed(), 'selected 3 cells\nselected 5 cells\n');
  });
}

test('the Python and R packages ship the same widget front end', { skip: COPIES.find(({ skip }) => skip !== false)?.skip ?? false }, () => {
  const [python, r] = COPIES.map(({ repository, file }) => {
    const bytes = readFileSync(file);
    const digest = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
    return { bytes, said: `${repository} at ${checkoutOf(repository)}: ${bytes.length} bytes, sha256 ${digest}` };
  });
  assert.ok(
    python.bytes.equals(r.bytes),
    `the two widget.js copies differ (${python.said}; ${r.said}). The copy whose behaviour `
      + 'tests below fail is the one behind; in CI, a sibling checkout taken before that '
      + "repository's push landed is behind until the next run.",
  );
});

for (const { repository, file, skip } of COPIES) {
  test(`${repository}: the app's frame is allowed to be cross-origin isolated where the notebook's page is`, { skip }, async t => {
    const { frame } = await renderedWidget(t, file);
    // A frame is isolated only when the page around it is and allows it this
    // feature; without the word the app in an isolated notebook page has no shared memory.
    assert.equal(frame.allow.split(';').map(feature => feature.trim()).includes('cross-origin-isolated'), true);
  });

  test(`${repository}: the viewer's token goes only to the app's own frame at the app's origin, once that frame says it is ready, and is kept nowhere else`, { skip }, async t => {
    const said = [];
    for (const method of ['log', 'info', 'warn', 'error', 'debug']) {
      t.mock.method(console, method, (...args) => { said.push(args.map(String).join(' ')); });
    }
    const stored = [];
    for (const name of ['localStorage', 'sessionStorage']) {
      const previous = Object.getOwnPropertyDescriptor(globalThis, name);
      Object.defineProperty(globalThis, name, {
        configurable: true,
        value: { setItem: (key, value) => stored.push([name, key, value]), getItem: () => null, removeItem() {}, clear() {} },
      });
      t.after(() => (previous === undefined ? delete globalThis[name] : Object.defineProperty(globalThis, name, previous)));
    }
    const { frame, sent, fromKernel, toWindow } = await renderWidget(t, file);
    fromKernel({ t: 'credentials', viewerId: 'viewer-1', viewerToken: 'the-secret-token' });
    const ready = { cellucidViewerEmbed: 'ready' };
    // Another window, and the app's frame showing another origin, are told nothing.
    toWindow({ source: {}, origin: APP, data: ready });
    toWindow({ source: frame.contentWindow, origin: 'https://another.example', data: ready });
    assert.deepEqual(frame.posted, [], 'nothing is posted before the app\'s own frame says it is ready');
    toWindow({ source: frame.contentWindow, origin: APP, data: ready });
    assert.equal(frame.posted.length, 1);
    const [{ message, origin, transfer }] = frame.posted;
    assert.deepEqual(message, { cellucidViewerEmbed: 'connect', viewerId: 'viewer-1', viewerToken: 'the-secret-token' });
    assert.equal(origin, APP, 'posted to the app\'s exact origin, never to any');
    assert.equal(transfer.length, 1, 'with the one port everything after travels on');
    transfer[0].close();
    assert.deepEqual(stored, [], 'kept in no storage');
    assert.equal(said.some(line => line.includes('the-secret-token')), false, 'written to no log');
    assert.equal(JSON.stringify(sent).includes('the-secret-token'), false, 'never sent back to the kernel');
    assert.equal(String(frame.src ?? '').includes('the-secret-token'), false, 'not in the frame\'s address');
  });

  test(`${repository}: requests of one task go to the kernel as one message at once, whatever is still unanswered; one withdrawn before it went is never sent`, { skip }, async t => {
    const widget = await renderedWidget(t, file);
    const ask = id => widget.page.postMessage({ t: 'fetch', id, method: 'GET', path: `p${id}`, range: null });
    const batchesOf = count => until(() => widget.batches().length >= count, `${count} messages to the kernel`);
    // Requests asked while nothing is answered yet (a cell running, a slow
    // chunk): each task's go at once, none held back by the ones still out.
    ask(0);
    await batchesOf(1);
    ask(1);
    await batchesOf(2);
    [2, 3, 4].forEach(ask);
    await batchesOf(3);
    assert.deepEqual(widget.batches(), [[0], [1], [2, 3, 4]], 'one message a task, none waiting on answers');
    // Withdrawn in the task that asked it: it never reaches the kernel.
    ask(5);
    ask(6);
    widget.page.postMessage({ t: 'cancel', id: 5 });
    await batchesOf(4);
    assert.deepEqual(widget.batches()[3], [6], 'without the withdrawn request');
    // Answers in any order, matched by id.
    widget.answer([4, 0, 6, 2, 1, 3]);
    await until(() => widget.answers.length === 6, 'every answer reached the page');
    assert.deepEqual(widget.answers.map(answer => answer.id), [4, 0, 6, 2, 1, 3]);
  });

  test(`${repository}: a kernel taking two fetch messages at once has two: the requests asked meanwhile go together once one is answered`, { skip }, async t => {
    const widget = await renderedWidget(t, file, { _fetch_messages: 2 });
    const ask = id => widget.page.postMessage({ t: 'fetch', id, method: 'GET', path: `p${id}`, range: null });
    const batchesOf = count => until(() => widget.batches().length >= count, `${count} messages to the kernel`);
    ask(0);
    await batchesOf(1);
    [1, 2].forEach(ask);
    await batchesOf(2);
    // Two with the kernel: the next tasks' requests wait, gathered.
    ask(3);
    await widget.quiet();
    ask(4);
    await widget.quiet();
    assert.deepEqual(widget.batches(), [[0], [1, 2]], 'no third message while two are unanswered');
    // The second answered in part: still two with the kernel.
    widget.answer([1]);
    await until(() => widget.answers.length === 1, 'the answer reached the page');
    assert.deepEqual(widget.batches(), [[0], [1, 2]]);
    assert.deepEqual(widget.answers.map(answer => answer.id), [1]);
    // The first answered whole: the gathered requests go as one message.
    widget.answer([0]);
    await batchesOf(3);
    assert.deepEqual(widget.batches(), [[0], [1, 2], [3, 4]]);
    // Two with the kernel again; a request withdrawn while it waits is never sent.
    ask(5);
    await widget.quiet();
    ask(6);
    widget.page.postMessage({ t: 'cancel', id: 5 });
    await widget.quiet();
    assert.equal(widget.batches().length, 3);
    widget.answer([2]);
    await batchesOf(4);
    assert.deepEqual(widget.batches()[3], [6]);
  });
}

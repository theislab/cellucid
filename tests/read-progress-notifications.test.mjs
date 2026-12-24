/**
 * The reads a person waits for that nothing else shows are one notification:
 * `showReadProgress` turns the read activity the reader worker reports into
 * one progress notification in plain words, gone when the reads end.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { getNotificationCenter } from '../assets/js/app/notification-center.js';
import { showReadProgress } from '../assets/js/app/read-progress-notifications.js';
import { FieldLoadingMethods } from '../assets/js/app/state/managers/field/loading.js';
import { getReadActivityLog } from '../assets/js/data/read-activity-log.js';

function fakeLog() {
  const listeners = new Set();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    record(activity) {
      for (const listener of listeners) listener(activity);
    },
  };
}

function fakeNotifications() {
  const calls = [];
  let nextId = 1;
  return {
    calls,
    progress(title, share, parts) {
      const id = `n${nextId++}`;
      calls.push(['progress', id, title, { share, ...parts }]);
      return id;
    },
    updateProgress(id, share, { title, ...parts }) {
      calls.push(['update', id, title, { share, ...parts }]);
    },
    complete(id, message) {
      calls.push(['complete', id, message]);
    },
    fail(id, message) {
      calls.push(['fail', id, message]);
    },
    dismiss(id) {
      calls.push(['dismiss', id]);
    },
    error(message) {
      calls.push(['error', message]);
    },
    hasNotification: () => true,
  };
}

const base = {
  bytesFetched: 0,
  bytesTotal: null,
  bytesPerSecond: null,
  remainingMs: null,
  progress: null,
  detail: null,
};

test('the reads nothing else shows are one notification, in plain words, gone when they end', () => {
  const log = fakeLog();
  const notifications = fakeNotifications();
  const stop = showReadProgress({ log, notifications });
  const field = { ...base, id: 7, kind: 'field', label: "obs['cell_type'] of x.h5ad", bytesTotal: 4000 };
  const graph = { ...base, id: 8, kind: 'graph', label: "obsp['connectivities']", bytesTotal: 6000 };
  log.record({ ...field, status: 'running', elapsedMs: 10, bytesFetched: 1000 });
  log.record({ ...graph, status: 'running', elapsedMs: 10, bytesFetched: 1000 });
  log.record({ ...field, status: 'running', elapsedMs: 900, bytesFetched: 3000, remainingMs: 2000 });
  log.record({ ...field, status: 'done', elapsedMs: 1200, bytesFetched: 4000 });
  // Every byte the read planned has arrived and it goes on, asking for more: how far it is, is not known.
  log.record({ ...graph, status: 'running', elapsedMs: 1400, bytesFetched: 6000 });
  log.record({ ...graph, status: 'done', elapsedMs: 1500, bytesFetched: 6000 });
  assert.deepEqual(notifications.calls.map(call => call.slice(0, 2)), [
    ['progress', 'n1'],
    ['update', 'n1'],
    ['update', 'n1'],
    ['update', 'n1'],
    ['update', 'n1'],
    ['dismiss', 'n1'],
  ]);
  const [first, both, later, left, over] = notifications.calls.map(call => ({ title: call[2], ...call[3] }));
  assert.equal(left.share, (100 * 1000) / 6000, 'a share of what the read planned while some is to come');
  assert.equal(over.share, null, 'no share once all it planned has arrived');
  assert.doesNotMatch(over.amount, / of /, 'nor a total');
  assert.equal(first.title, 'Read field cell_type');
  assert.equal(first.shortTitle, 'Read a field', 'a field\'s name may be too long for the card');
  assert.match(first.amount, /^\S+ B of \S+ KB$/);
  // Two reads of different things are the dataset's, and the (i) names each.
  assert.equal(both.title, 'Read the dataset');
  assert.equal(both.step, 'Field cell_type, the neighbor graph');
  assert.equal(both.share, (100 * 2000) / 10_000);
  assert.equal(later.remainingMs, null, 'how long the longest has left is not known while one of them cannot say');
  assert.equal(left.title, 'Read the neighbor graph');
  assert.ok(notifications.calls.every(call => !/obs\[|obsp\[/.test(JSON.stringify(call))), 'the reader\'s words stay in the console');
  // One of a folder's matrices, read when it is asked for, is called by its file.
  log.record({ ...base, id: 10, kind: 'transcode', label: 'x.raw.mtx', bytesTotal: 6000, status: 'running', elapsedMs: 900, bytesFetched: 100 });
  assert.deepEqual([notifications.calls.at(-1)[2], notifications.calls.at(-1)[3].shortTitle], ['Read x.raw.mtx, once, whole', 'Read the file, once, whole']);
  // Once read, it is gone over again: the card says what is done, of all of it.
  log.record({ ...base, id: 10, kind: 'transcode', label: 'x.raw.mtx', bytesTotal: 6000, status: 'running', elapsedMs: 9000, bytesFetched: 6000, bytesPerSecond: 6000, remainingMs: 4000, passes: { done: 6000, total: 24_000 }, step: 'Sorting it by cell' });
  const { share, step, rate, remainingMs, amount } = notifications.calls.at(-1)[3];
  assert.deepEqual({ share, step, rate, remainingMs, amount }, { share: 40, step: 'Sorting it by cell', rate: null, remainingMs: 4000, amount: '5.9 KB read' });
  // Beside another read, both are the dataset's.
  log.record({ ...field, id: 11, status: 'running', elapsedMs: 100, bytesFetched: 1000, remainingMs: 1000 });
  assert.equal(notifications.calls.at(-1)[3].share, (100 * 13_000) / 34_000);
  assert.equal(notifications.calls.at(-1)[3].remainingMs, 4000);
  const shown = notifications.calls.length;
  stop();
  log.record({ ...field, id: 9, status: 'running', elapsedMs: 5000 });
  assert.equal(notifications.calls.length, shown, 'nothing is shown once stopped');
});

test('a failed read leaves the card to what asked for it; an opening, a growth step, a job and background work are never shown here', () => {
  const log = fakeLog();
  const notifications = fakeNotifications();
  showReadProgress({ log, notifications, opening: { shows: activity => activity.label === 'shown by the opening' } });
  const genes = { ...base, kind: 'genes', label: '12 genes of X' };
  log.record({ ...genes, id: 1, status: 'running', elapsedMs: 800 });
  log.record({ ...genes, id: 1, status: 'cancelled', elapsedMs: 900 });
  log.record({ ...genes, id: 2, status: 'running', elapsedMs: 800 });
  log.record({ ...genes, id: 2, status: 'failed', elapsedMs: 900, detail: 'HTTP 503' });
  for (const quiet of [
    { kind: 'open', label: 'the structure of x.h5ad' },
    { kind: 'embedding', label: 'shown by the opening' },
    { kind: 'embedding', label: "obsm['X_umap'] columns 0, 1, open cells 100–200 (embedding, cells added)" },
    { kind: 'analysis', label: 'genes for differential expression' },
    { kind: 'index', label: 'Sparse X index, indexed by gene', background: true },
  ]) {
    log.record({ ...base, id: 3, ...quiet, status: 'running', elapsedMs: 5000 });
  }
  // The failure is the caller's to say (an opening's, a field's, a job's):
  // here the card only goes, so it is never said twice.
  assert.deepEqual(notifications.calls.map(call => call[0]), ['progress', 'dismiss', 'progress', 'dismiss']);
});

test('a gene\'s reads its own loading notification shows (with its wait) are not shown again here', () => {
  // Offline while a gene is read, its card says it waits, and why behind its
  // (i), with Cancel; a second one would repeat it.
  const log = getReadActivityLog();
  log.clear();
  const notifications = fakeNotifications();
  const stop = showReadProgress({ log, notifications, opening: { shows: () => false } });
  const navigatorBefore = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    log.adopt('field-load-7', 'gene-notification-n3');
    const waiting = { text: 'This computer is offline: reading goes on as soon as it is back; what was read is kept.' };
    log.record({ ...base, requests: 3, chunks: 0, decodedBytes: 0, id: 41, kind: 'genes', label: 'gene BARX2 of X', keys: ['field-load-7'], status: 'running', elapsedMs: 5000, waiting });
    log.flush();
    assert.deepEqual(notifications.calls, [], 'said once, by the gene\'s notification');
    // A read of the same kind that no notification owns is still shown.
    log.record({ ...base, requests: 3, chunks: 0, decodedBytes: 0, id: 42, kind: 'genes', label: '12 genes of X', keys: ['field-load-8'], status: 'running', elapsedMs: 5000, waiting });
    log.flush();
    assert.equal(notifications.calls.filter(call => call[0] === 'progress').length, 1);
    assert.equal(notifications.calls[0][2], 'Read genes');
    assert.equal(notifications.calls[0][3].notes, waiting.text, 'why it waits, in the words given');
    assert.equal(notifications.calls[0][3].state, 'Waiting');
    // The connection of this computer is what a person mends: the line itself says so.
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true, writable: true });
    log.record({ ...base, requests: 3, chunks: 0, decodedBytes: 0, id: 42, kind: 'genes', label: '12 genes of X', keys: ['field-load-8'], status: 'running', elapsedMs: 6000, waiting });
    log.flush();
    assert.equal(notifications.calls.at(-1)[3].state, 'Waiting: offline');
  } finally {
    if (navigatorBefore === undefined) delete globalThis.navigator;
    else Object.defineProperty(globalThis, 'navigator', navigatorBefore);
    stop();
    log.clear();
  }
});

/** A state whose genes `keys` are read by `loader`, as the field loading reads them. */
function geneState(keys, loader) {
  const fields = keys.map(key => ({ key, kind: 'continuous', loaded: false }));
  return Object.assign(Object.create(FieldLoadingMethods.prototype), {
    _datasetGeneration: 1,
    _fieldDataCache: new Map(),
    _obsFieldDescriptors: Object.freeze([]),
    _varFieldDataCache: new Map(),
    _varFieldDescriptors: Object.freeze(fields.map(field => ({ ...field }))),
    fieldLoader: null,
    obsData: { fields: [] },
    pointCount: 2,
    varData: { fields },
    varFieldLoader: loader,
  });
}

test('a gene load that shows its own notification says its reads there; a silent load\'s reads are said here', async t => {
  const log = getReadActivityLog();
  log.clear();
  // The gene's own notification, on the page's cards.
  const cards = getNotificationCenter();
  const originals = Object.fromEntries(['loading', 'updateProgress', 'hasNotification', 'complete', 'dismiss', 'fail'].map(name => [name, cards[name]]));
  const geneCards = [];
  cards.loading = title => {
    geneCards.push({ title, notes: null });
    return `card-${geneCards.length}`;
  };
  cards.updateProgress = (id, share, parts) => Object.assign(geneCards.at(-1), { share }, parts);
  cards.hasNotification = () => true;
  for (const name of ['complete', 'dismiss', 'fail']) cards[name] = () => {};
  t.after(() => Object.assign(cards, originals));
  const notifications = fakeNotifications();
  const stop = showReadProgress({ log, notifications, opening: { shows: () => false } });
  t.after(() => {
    stop();
    log.clear();
  });
  let activity = 50;
  // Each gene's read reports its activity under the key the load gives it, waiting a while.
  const loader = (descriptor, options) => {
    const waiting = { text: 'This computer is offline: reading goes on as soon as it is back; what was read is kept.' };
    log.record({ ...base, requests: 3, chunks: 0, decodedBytes: 0, id: activity++, kind: 'genes', label: `gene ${descriptor.key} of X`, keys: [options.key], status: 'running', elapsedMs: 5000, waiting });
    log.flush();
    return Promise.resolve({ values: Float32Array.of(1, 2) });
  };
  const state = geneState(['BARX2', 'SOX2'], loader);
  await state.ensureVarFieldLoaded(0, { priority: 'high' });
  assert.deepEqual(geneCards.map(card => card.title), ['Load gene: BARX2'], 'the gene\'s own card, and no other');
  assert.match(geneCards[0].notes, /This computer is offline/, 'and why it waits');
  assert.deepEqual(notifications.calls, [], 'its reads are said once, by the gene\'s notification');
  await state.ensureVarFieldLoaded(1, { silent: true, priority: 'bulk' });
  assert.equal(notifications.calls.filter(call => call[0] === 'progress').length, 1, 'a silent load\'s reads are shown here');
});

/**
 * The page's session files (`assets/js/app/session/session-serializer.js`,
 * format 5): Save writes the open dataset's history with its dataset part
 * taken once, under its settlement and with the open cells in use, refusing
 * a dataset replaced meanwhile; Load verifies before anything is put back,
 * holds its settlement, is cancelled and superseded silently, releases the
 * file it was reading on every failure, and says a failure once; a session
 * using fields the dataset lacks is refused naming them; a dataset's
 * starting view is put back without a step before its first history starts,
 * on any subsample of its dataset.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createActionCatalog } from '../assets/js/app/actions/catalog.js';
import { createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { createDomainRegistry } from '../assets/js/app/actions/domains.js';
import { createHistoryController } from '../assets/js/app/history/history.js';
import { assertNewNotificationOptions, getNotificationCenter } from '../assets/js/app/notification-center.js';
import { SessionSerializer, describeUnrestored } from '../assets/js/app/session/session-serializer.js';
import { CELL_TOTALS_DOING } from '../assets/js/app/state/managers/expression-values.js';
import { SAVE_DEFAULTS, STATE_DEFAULTS } from '../assets/js/app/session/share-scope.js';
import { openHistoryFile, readHistoryFileManifest } from '../assets/js/app/session/history-file.js';
import { assertPublishedDefaultProfile, trimToPublishedDefault } from '../assets/js/app/session/published-default.js';
import { initSessionControls } from '../assets/js/app/ui/modules/session-controls.js';
import { createCellIdentity } from '../assets/js/data/cell-identity.js';
import { holdPendingCategoryState } from '../assets/js/app/state/managers/field/pending-categories.js';
import { cancellationKind } from '../assets/js/utils/abort.js';
import { isReported } from '../assets/js/utils/errors.js';
import { reportLeftOut } from '../assets/js/app/state/domains/left-out.js';
import { reportUnreadSettings } from '../assets/js/app/state/domains/unread-settings.js';
import {
  IDENTITY_ORDER, SELECTED_ROWS, SESSION_TEST_VERSION, emptyPages, keyedMapping, makeDataSourceManager, makeDatasetState, makeSerializer,
  selectionPages, sessionOf, withNotificationHarness,
} from './helpers/session-dataset.mjs';
import { setup } from './helpers/history-fixtures.mjs';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

const turn = () => new Promise(resolve => setImmediate(resolve));

function selection(state) {
  return state.highlightPages.flatMap(page => page.highlightedGroups.map(group => [...group.cellIndices]));
}

/** The session-file progress entries and toasts, with Cancel on a progress entry. */
async function withNotificationRecorder(run) {
  const notifications = getNotificationCenter();
  const names = ['startDownload', 'updateDownload', 'phaseDownload', 'completeDownload', 'failDownload', 'cancelDownload', 'dismissDownload', 'error', 'success', 'info', 'warning', 'show', 'loading', 'dismiss'];
  const originals = new Map(names.map(name => [name, notifications[name]]));
  const events = [];
  const cancels = new Map();
  let ids = 0;
  notifications.startDownload = (label, total, { onCancel }) => {
    const id = `download-${++ids}`;
    cancels.set(id, onCancel);
    events.push({ id, kind: 'start', label });
    return id;
  };
  notifications.updateDownload = () => {};
  notifications.phaseDownload = (id, doing) => events.push({ id, kind: 'phase', doing });
  notifications.completeDownload = (id, message) => events.push({ id, kind: 'complete', message });
  notifications.failDownload = (id, message) => {
    events.push({ id, kind: 'fail', message });
    return `card of ${id}`;
  };
  notifications.cancelDownload = id => events.push({ id, kind: 'cancel' });
  notifications.dismissDownload = id => events.push({ id, kind: 'dismiss' });
  notifications.error = message => events.push({ kind: 'ui-error', message });
  notifications.success = message => events.push({ kind: 'ui-success', message });
  notifications.info = message => {
    events.push({ kind: 'ui-info', message });
    return 'n';
  };
  notifications.show = options => {
    // Refused as the real center refuses a new notice (a second load notice once carried `announce`).
    assertNewNotificationOptions(options);
    events.push({ kind: 'ui-show', options });
    return 'n';
  };
  for (const name of ['warning', 'loading', 'dismiss']) notifications[name] = () => 'n';
  try {
    return await run(events, { cancel: id => cancels.get(id)() });
  } finally {
    for (const [name, original] of originals) notifications[name] = original;
  }
}

/** History ids unique across the test's pages, as the app's random ones are. */
let historyIds = 0;
const nextHistoryId = () => `t-00000000-0000-4000-8000-${String(++historyIds).padStart(12, '0')}`;

/** A serializer whose history holds one more domain, `colors`, whose restore `onRestore` decides; `onRun(name)` is told of each method in `told` it calls. */
function serializerWithColors(state, onRestore, { told = [], onRun = () => {} } = {}) {
  const base = makeSerializer(state);
  const domains = createDomainRegistry();
  let colors = 'red';
  domains.provide('colors', {
    capture: () => colors,
    restore: async (value, { signal, heavy }) => { await onRestore(value, signal, heavy); colors = value; },
  });
  domains.provide('highlights', { capture: () => ({ pages: state.highlightPages.length }), restore: () => {} });
  for (const id of domains.missing()) domains.provide(id, { capture: () => null, restore: () => {} });
  const dispatcher = createActionDispatcher({ catalog: createActionCatalog([]) });
  const history = createHistoryController({
    dispatcher, domains, dataset: { id: 'pancreas', name: null, cellOrder: null }, newHistoryId: nextHistoryId,
  });
  void base;
  const asked = Object.create(history, Object.fromEntries(told.map(name => [name, { value: (...given) => { onRun(name); return history[name](...given); } }])));
  const serializer = Object.assign(new SessionSerializer({
    state, dataSourceManager: makeDataSourceManager(), getHistory: () => asked, dispatcher, onLoaded: () => {},
    version: () => SESSION_TEST_VERSION,
  }), { history, setColors: value => { colors = value; }, colors: () => colors });
  return serializer;
}

/**
 * A session file of two histories: one started on red, the shown one on
 * blue, so its head (blue) is eager and red is a lazy value.
 */
async function twoHistorySession() {
  const source = serializerWithColors(makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() }), async () => {});
  await source.history.startHistory({ name: 'Red' });
  source.setColors('blue');
  await source.history.startHistory({ name: 'Blue', start: 'shown' });
  return source.createSessionBundle();
}

test('a saved session holds the history and the dataset part, taken once; loading it restores the history', async () => {
  const source = makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: selectionPages(SELECTED_ROWS) });
  const blob = await sessionOf(source);
  const manifest = await readHistoryFileManifest(blob);
  // A history that names no computed result: the file holds no `computed`.
  // No step of it is stale: the file holds no `stale`.
  assert.deepEqual(Object.keys(manifest), ['createdAt', 'app', 'actions', 'scope', 'datasetFingerprint', 'source', 'requires', 'chrome', 'activeHistory', 'histories', 'chunks']);
  assert.deepEqual(manifest.chrome, { pressed: {} }, 'a page that keeps no chrome writes none');
  assert.equal(manifest.app.version, SESSION_TEST_VERSION);
  assert.equal(manifest.scope.content, 'history');
  assert.deepEqual(manifest.source, { kind: 'sample', dataset: 'pancreas' });
  // A dataset that names a citation has it in the file, as the methods paragraph quotes it.
  const cited = makeSerializer(source, { citation: { text: 'Doe, J. A sample (2026).', url: 'https://doi.org/10.1234/sample' } });
  await cited.history.startHistory();
  assert.equal((await readHistoryFileManifest(await cited.createSessionBundle())).citation, 'Doe, J. A sample (2026). https://doi.org/10.1234/sample');
  assert.equal(manifest.histories.length, 1);
  const destination = makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() });
  const serializer = makeSerializer(destination);
  await withNotificationRecorder(async events => {
    await serializer.restoreFromBlob(blob);
    assert.deepEqual(events.map(event => event.kind), ['start', 'complete']);
    assert.equal(events[1].message, 'Session fully restored.');
  });
  assert.deepEqual(selection(destination), [SELECTED_ROWS]);
  assert.equal(serializer.history.histories().length, 1);
  assert.equal(serializer.history.active.id, manifest.activeHistory);
  // Shown once loaded: a camera path saved with Autoplay on starts then.
  assert.equal(serializer.loads.count, 1);
  // Its manifest names the dataset it belongs to and where it opens from, without reading a chunk.
  const described = await serializer.readSessionDataset(blob);
  assert.deepEqual({ ...described }, { header: manifest, name: null, source: { kind: 'sample', dataset: 'pancreas' }, cells: null, genes: null });
});

test('a session carries the page chrome outside its history (the selection tool): written at a save, planned before the load replaces anything, put back once its head is shown', async () => {
  const chrome = { pressed: { 'highlight-mode': 'highlight-mode-lasso' } };
  const events = [];
  const source = makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() });
  const saving = makeSerializer(source, { chrome: { capture: () => chrome, plan: () => ({ notes: [], apply() {} }) } });
  await saving.history.startHistory();
  const blob = await saving.createSessionBundle();
  assert.deepEqual((await readHistoryFileManifest(blob)).chrome, chrome);
  let loading = null;
  loading = makeSerializer(makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() }), {
    chrome: {
      capture: () => ({ pressed: {} }),
      plan: value => {
        events.push(['plan', value, loading.history.histories().length]);
        return { notes: ['This page has no "lasso" button.'], apply: () => events.push(['apply', loading.history.histories().length]) };
      },
    },
  });
  await loading.history.startHistory();
  const said = [];
  await withNotificationRecorder(async recorded => {
    await loading.restoreFromBlob(blob);
    said.push(...recorded.filter(event => event.kind === 'ui-info').map(event => event.message));
  });
  // Planned before the file's histories were added beside this one, applied after.
  assert.deepEqual(events, [['plan', chrome, 1], ['apply', 2]]);
  assert.deepEqual(said, ['This page has no "lasso" button.'], 'what this page lacks is said');
  // The history holds no step for it.
  assert.equal(loading.history.active.steps.size, 1);
});

test('histories loaded beside the person\'s are offered back with one Undo, which removes them to Recently deleted', async () => {
  const source = makeSerializer(makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() }));
  await source.history.startHistory();
  const blob = await source.createSessionBundle();
  const loading = makeSerializer(makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() }));
  await loading.history.startHistory();
  const own = loading.history.active.id;
  let offer = null;
  await withNotificationRecorder(async recorded => {
    await loading.restoreFromBlob(blob);
    // One notice announces the restore, names what it added and offers Undo (a second notice saying
    // the same beside "Session fully restored." is not shown); the progress notice gives way to it.
    assert.equal(recorded.filter(event => event.kind === 'complete').length, 0, 'the progress notice does not also complete');
    assert.equal(recorded.filter(event => event.kind === 'dismiss').length, 1);
    const shown = recorded.filter(event => event.kind === 'ui-show');
    assert.equal(shown.length, 1, 'one notice');
    offer = shown[0].options.action?.label === 'Undo' ? shown[0].options : null;
  });
  assert.ok(offer !== null, 'an Undo is offered');
  // The load's own card, ended: its title the load's, what it did on its line and whole behind its (i).
  assert.equal(offer.title, 'Load the session file');
  assert.equal(offer.line, 'Session fully restored');
  assert.equal(offer.message, 'Loaded "History 1 (shared)" beside yours. Session fully restored.');
  assert.equal(loading.history.histories().length, 2);
  const said = [];
  await withNotificationRecorder(async recorded => {
    offer.action.run();
    while (loading.history.histories().length > 1) await new Promise(resolve => setImmediate(resolve));
    said.push(...recorded);
  });
  assert.deepEqual(said.filter(event => event.kind === 'ui-error'), []);
  assert.deepEqual(loading.history.histories().map(history => history.id), [own]);
  const removed = loading.history.allHistories().find(history => history.id !== own);
  assert.equal(removed.journal.at(-1).op, 'remove', 'it is in Recently deleted, restorable');
});

test('a save holds what is shown: a change made outside an action is kept as its own step', async () => {
  const serializer = serializerWithColors(makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() }), async () => {});
  await serializer.history.startHistory();
  serializer.setColors('green');
  const warn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args.join(' '));
  let file;
  try {
    file = await openHistoryFile(await serializer.createSessionBundle(), { signal: null, onProgress: null });
  } finally {
    console.warn = warn;
  }
  const eager = await file.readEager();
  await file.readRest();
  const [history] = eager.history.histories;
  assert.deepEqual(history.steps.map(step => step.label), ['Opened', 'Changed outside the history']);
  assert.equal(eager.values.get(history.steps[1].after.colors), 'green');
  assert.match(warnings.join('\n'), /colors changed outside an action/);
});

test('saving needs a history; it writes what the choice holds, conversations only when chosen', async () => {
  const state = makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() });
  const serializer = makeSerializer(state);
  await assert.rejects(serializer.createSessionBundle(), { code: 'session-no-history' });
  await serializer.history.startHistory();
  serializer.history.setChat(serializer.history.active.id, 'c1', { messages: ['hello'] });
  const without = await readHistoryFileManifest(await serializer.createSessionBundle());
  assert.deepEqual(without.histories[0].chats, []);
  assert.deepEqual(without.scope, { ...without.scope, content: 'history', chats: false, journal: true });
  const withChats = await readHistoryFileManifest(await serializer.createSessionBundle({ choice: { ...SAVE_DEFAULTS, chats: true } }));
  assert.equal(withChats.histories[0].chats.length, 1);
  const state2 = await readHistoryFileManifest(await serializer.createSessionBundle({ choice: STATE_DEFAULTS }));
  assert.equal(state2.scope.content, 'state');
  assert.deepEqual(state2.histories[0].chats, []);
  await assert.rejects(serializer.createSessionBundle({ choice: { ...SAVE_DEFAULTS, content: 'pictures' } }), { code: 'share-content' });
});

test('what lands once the fields a file needs are read is not in its history', async () => {
  const state = makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() });
  const page = setup();
  await page.history.startHistory();
  const land = () => page.history.setChat(page.history.active.id, 'c1', { messages: ['hello'] });
  const pages = state.getHighlightPages.bind(state);
  // Read as the header lists the fields the state uses; what lands next lands as soon as it can.
  state.getHighlightPages = () => { queueMicrotask(land); return pages(); };
  const serializer = new SessionSerializer({
    state, dataSourceManager: makeDataSourceManager(), getHistory: () => page.history, dispatcher: page.dispatcher, onLoaded: () => {},
    version: () => SESSION_TEST_VERSION,
  });
  const file = await readHistoryFileManifest(await serializer.createSessionBundle({ choice: { ...SAVE_DEFAULTS, chats: true } }));
  assert.equal(page.history.chatsOf(page.history.active.id).length, 1, 'it landed while the file was written');
  assert.deepEqual(file.histories[0].chats, []);
  page.history.destroy();
});

test('a step deleted while a file is written is in the file, which is written', async () => {
  const page = setup({ withHistoryActions: true });
  await page.history.startHistory();
  await page.dispatcher.dispatch('color.by', { field: 'leiden' });
  const step = page.history.active.headId;
  // The history as the save takes it; its arrays then come from storage, and the person goes on.
  const history = Object.create(page.history, {
    readWhole: {
      value: async () => {
        const whole = await page.history.readWhole();
        await page.dispatcher.dispatch('history.step.delete', { step });
        return whole;
      },
    },
  });
  const serializer = new SessionSerializer({
    state: makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() }), dataSourceManager: makeDataSourceManager(),
    getHistory: () => history, dispatcher: page.dispatcher, onLoaded: () => {}, version: () => SESSION_TEST_VERSION,
  });
  const written = await readHistoryFileManifest(await serializer.createSessionBundle());
  assert.equal(page.history.active.steps.has(step), false, 'deleted while the file was written');
  assert.equal(written.histories[0].headId, step);
  page.history.destroy();
});

test('a save waits for its settlement and releases it; the dataset part is read only after', async () => {
  const state = makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() });
  const serializer = makeSerializer(state);
  await serializer.history.startHistory();
  const events = [];
  const settlement = deferred();
  const generation = state.getDatasetGeneration;
  state.getDatasetGeneration = () => { events.push('read'); return generation(); };
  serializer.setCaptureSettlement(async () => {
    events.push('settle:start');
    await settlement.promise;
    events.push('settle:done');
    return () => events.push('settle:release');
  });
  const saving = serializer.createSessionBundle();
  await turn();
  assert.deepEqual(events, ['settle:start']);
  settlement.resolve();
  await saving;
  assert.equal(events[0], 'settle:start');
  assert.equal(events[1], 'settle:done');
  assert.ok(events.indexOf('read') > 1);
  assert.equal(events.at(-1), 'settle:release');
  assert.throws(() => serializer.setCaptureSettlement(async () => {}), { code: 'session-capture-settlement-owned' });
});

test('a save refuses a dataset replaced, or remapped, while its dataset part is taken', async () => {
  for (const change of [
    state => { state.getDatasetGeneration = () => 7; },
    state => { state.dataMapping = keyedMapping({ geneNames: 'column:gene_symbols' }); },
  ]) {
    const state = makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() });
    const serializer = makeSerializer(state);
    await serializer.history.startHistory();
    const entered = deferred();
    const release = deferred();
    const digest = state.dimensionManager.getCellOrderDigest.bind(state.dimensionManager);
    state.dimensionManager.getCellOrderDigest = async layout => {
      entered.resolve();
      await release.promise;
      return digest(layout);
    };
    const saving = serializer.createSessionBundle();
    await entered.promise;
    change(state);
    release.resolve();
    await assert.rejects(saving, { code: 'session-dataset-changed-while-saving' });
  }
});

test('a load holds its settlement before anything is put back, and releases it on success, failure, cancel and supersession', async () => {
  const blob = await sessionOf(makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: selectionPages(SELECTED_ROWS) }));
  const destination = makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() });
  const serializer = makeSerializer(destination);
  const events = [];
  const settlement = deferred();
  serializer.setRestoreSettlement(async () => {
    events.push('settle:start');
    await settlement.promise;
    events.push('settle:done');
    return () => events.push('settle:release');
  });
  await withNotificationHarness(async () => {
    const loading = serializer.restoreFromBlob(blob);
    await turn();
    assert.deepEqual(events, ['settle:start']);
    assert.deepEqual(selection(destination), []);
    settlement.resolve();
    await loading;
  });
  assert.deepEqual(events, ['settle:start', 'settle:done', 'settle:release']);
  assert.deepEqual(selection(destination), [SELECTED_ROWS]);

  // Failure, cancel and supersession each release what they took.
  let acquisitions = 0;
  let releases = 0;
  const counting = makeSerializer(makeDatasetState({ cellOrder: [5, 4, 3, 2, 1, 0], pages: emptyPages() }));
  counting.setRestoreSettlement(async () => { acquisitions++; return () => { releases++; }; });
  await withNotificationHarness(async () => {
    await assert.rejects(counting.restoreFromBlob(blob), RangeError);
  });
  assert.deepEqual({ acquisitions, releases }, { acquisitions: 1, releases: 1 });
});

test('a load lets its settlement go, once, before it runs steps again: those of a file of steps only, and the results the file left out', async () => {
  // Held on, the settlement refused each field the steps color by, and every one the person chose until the last result was made.
  const source = serializerWithColors(makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() }), async () => {});
  await source.history.startHistory();
  for (const [content, runs] of [['steps', 'replay'], ['history', 'shapeAt']]) {
    const blob = await source.createSessionBundle({ choice: { ...SAVE_DEFAULTS, content } });
    const events = [];
    const serializer = serializerWithColors(
      makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() }), async () => {}, { told: [runs], onRun: () => events.push('steps run') });
    await serializer.history.startHistory();
    serializer.setRestoreSettlement(async () => { events.push('held'); return () => { events.push('let go'); }; });
    await withNotificationHarness(() => serializer.restoreFromBlob(blob));
    assert.deepEqual(events, ['held', 'let go', 'steps run'], content);
  }
});

test('a save waits for a load under way, a load for a save; saves run one at a time', async () => {
  const source = makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: selectionPages(SELECTED_ROWS) });
  const blob = await sessionOf(source);
  const state = makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() });
  const serializer = makeSerializer(state);
  await serializer.history.startHistory();
  const gate = deferred();
  const events = [];
  serializer.setRestoreSettlement(async () => { events.push('load'); await gate.promise; });
  serializer.setCaptureSettlement(async () => { events.push('save'); });
  await withNotificationHarness(async () => {
    const loading = serializer.restoreFromBlob(blob);
    const saving = serializer.createSessionBundle();
    const savingAgain = serializer.createSessionBundle();
    await turn();
    assert.deepEqual(events, ['load']);
    gate.resolve();
    await loading;
    const [first, second] = await Promise.all([saving, savingAgain]);
    assert.deepEqual(events, ['load', 'save', 'save']);
    // The saves were taken after the load: they hold its selection.
    for (const saved of [first, second]) {
      const file = await openHistoryFile(saved, { signal: null, onProgress: null });
      const eager = await file.readEager();
      await file.cancel('read');
      const highlights = [...eager.values.values()].find(value => value?.pages !== undefined);
      assert.deepEqual([...highlights.pages[0].groups[0].cells], SELECTED_ROWS);
    }
  });
});

test('a load that stops early releases the file it was reading', async () => {
  const blob = await sessionOf(makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: selectionPages(SELECTED_ROWS) }));
  const sources = [];
  class TrackedBlob extends Blob {
    stream() {
      const inner = super.stream().getReader();
      const record = { cancelled: false };
      sources.push(record);
      return new ReadableStream({
        async pull(controller) {
          const { value, done } = await inner.read();
          if (done) controller.close();
          else controller.enqueue(value);
        },
        cancel(reason) {
          record.cancelled = true;
          return inner.cancel(reason);
        },
      }, { highWaterMark: 0 });
    }
  }
  const tracked = new TrackedBlob([await blob.arrayBuffer()]);
  // Refused by its fingerprint after the manifest, before any chunk.
  await withNotificationHarness(async () => {
    await assert.rejects(makeSerializer(makeDatasetState({ cellOrder: [5, 4, 3, 2, 1, 0], pages: emptyPages() })).restoreFromBlob(tracked), RangeError);
  });
  assert.deepEqual(sources, [{ cancelled: true }]);
  // Stopped once the eager chunks are read (Cancel while the head is put back): the lazy ones are never read.
  const twoHistories = new TrackedBlob([await (await twoHistorySession()).arrayBuffer()]);
  let serializer;
  serializer = serializerWithColors(makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() }), async value => {
    // Not awaited here: the cancel settles once this restore has.
    if (value === 'blue') void serializer.cancelRestore();
  });
  await withNotificationHarness(async () => {
    await assert.rejects(serializer.restoreFromBlob(twoHistories), error => cancellationKind(error) === 'user');
  });
  assert.equal(sources.length, 2);
  assert.equal(sources[1].cancelled, true);
  assert.equal(serializer.colors(), 'red');
});

test('a value that cannot be put back is one part not restored: the rest of the file is read and shown, the part named with its words under Details', async () => {
  const blob = await twoHistorySession();
  const serializer = serializerWithColors(makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() }), value => {
    if (value === 'blue') throw new Error('That color cannot be put back');
  });
  await withNotificationRecorder(async events => {
    await serializer.restoreFromBlob(blob);
    const shown = events.find(event => event.kind === 'ui-show');
    assert.equal(shown.options.type, 'warning');
    assert.equal(shown.options.message.startsWith('Session restored but for 1 part. Colors could not be restored: That color cannot be put back. It is left as it was shown.'), true, shown.options.message);
    assert.match(shown.options.details, /^Colors: That color cannot be put back$/);
    assert.equal(events.some(event => event.kind === 'complete'), false, 'never "fully restored"');
  });
  assert.equal(serializer.colors(), 'red', 'the part keeps what was shown');
  const names = serializer.history.histories().map(history => history.name);
  assert.equal(names.filter(name => /Red|Blue/.test(name)).length >= 2, true, 'both histories of the file are loaded');
});

test('a part another version wrote that this version cannot read is said as that, never as a problem inside Cellucid', async () => {
  const blob = await twoHistorySession();
  const serializer = serializerWithColors(makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() }), value => {
    // As the Expression values' owner refuses `{normalise, log1p}` after a rename of its keys.
    if (value === 'blue') throw new TypeError('The colors to restore is exactly {name: string}');
  });
  // This page is a later release than the one that wrote the file.
  serializer._version = () => '99.0.0';
  await withNotificationRecorder(async events => {
    await serializer.restoreFromBlob(blob);
    const shown = events.find(event => event.kind === 'ui-show');
    assert.match(shown.options.message, new RegExp(`Colors could not be restored: it was saved by an earlier version of Cellucid \\(${SESSION_TEST_VERSION.replaceAll('.', '\\.')}\\), and this version cannot read this part\\. It is left as it was shown\\.`));
    assert.doesNotMatch(shown.options.message, /problem inside Cellucid/);
    assert.match(shown.options.details, /exactly \{name: string\}/);
  });
  // Written by this very version, the same refusal is a problem inside Cellucid, its words under Details.
  const same = serializerWithColors(makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() }), value => {
    if (value === 'blue') throw new TypeError('The colors to restore is exactly {name: string}');
  });
  await withNotificationRecorder(async events => {
    await same.restoreFromBlob(await twoHistorySession());
    const shown = events.find(event => event.kind === 'ui-show');
    assert.match(shown.options.message, /Colors could not be restored: a problem inside Cellucid stopped it\. It is left as it was shown\./);
  });
});

test('what a restore left out of clusters that came out different here stays on screen until dismissed, though it has no Details', async () => {
  const restoring = serializerWithColors(makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() }), async value => {
    if (value === 'blue') reportLeftOut([{ domain: 'filters', field: 'leiden', parts: 'clusters', of: 'here', what: 'filter' }]);
  });
  await withNotificationRecorder(async events => {
    await restoring.restoreFromBlob(await twoHistorySession());
    const [shown, ...more] = events.filter(event => event.kind === 'ui-show');
    assert.deepEqual(more, []);
    const { type, message, details = '', duration } = shown.options;
    assert.deepEqual({ type, message, details, duration }, {
      type: 'warning', message: 'Session restored. The filter on "leiden" is left out: its clusters came out different here.', details: '', duration: 0,
    });
  });
});

test('the saved settings a session file\'s restore could not use are counted in its one outcome notice, never beside "fully restored"', async () => {
  const restoring = serializerWithColors(makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() }), async value => {
    if (value === 'blue') reportUnreadSettings([{ label: 'Point size', reason: 'this version of Cellucid has no such control' }]);
  });
  const notifications = getNotificationCenter();
  const { warning } = notifications;
  await withNotificationRecorder(async events => {
    notifications.warning = message => {
      events.push({ kind: 'ui-warning', message });
      return 'n';
    };
    try {
      await restoring.restoreFromBlob(await twoHistorySession());
    } finally {
      notifications.warning = warning;
    }
    assert.equal(events.some(event => event.kind === 'complete'), false, 'never "fully restored"');
    assert.deepEqual(events.filter(event => event.kind === 'ui-warning'), [], 'no notice of its own beside the outcome');
    const [shown] = events.filter(event => event.kind === 'ui-show');
    assert.equal(shown.options.type, 'warning');
    assert.equal(shown.options.message, 'Session restored but for 1 part. 1 saved setting could not be used and stays as shown.');
    assert.equal(shown.options.details, 'Point size: this version of Cellucid has no such control');
  });
  // Outside a restore it is said on its own.
  const said = [];
  notifications.warning = (message, options) => { said.push([message, options.details]); return 'n'; };
  const { warn } = console;
  console.warn = () => {};
  try {
    reportUnreadSettings([{ label: 'Point size', reason: 'no such control' }]);
  } finally {
    notifications.warning = warning;
    console.warn = warn;
  }
  assert.deepEqual(said, [['1 saved setting could not be used and stays as shown', 'Point size: no such control']]);
});

test('a history shown while a session file loads waits for the load, and each says the settings it could not use itself', async () => {
  const entered = deferred();
  const gate = deferred();
  const order = [];
  const unread = label => [{ label, reason: 'this version of Cellucid has no such control' }];
  const restoring = serializerWithColors(makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() }), async value => {
    order.push(value);
    if (value === 'green') reportUnreadSettings(unread('Opacity'));
    if (value !== 'blue') return;
    entered.resolve();
    await gate.promise;
    reportUnreadSettings(unread('Point size'));
  });
  restoring.setColors('green');
  const { id } = await restoring.history.startHistory({ name: 'Mine', start: 'shown' });
  const notifications = getNotificationCenter();
  const { warning } = notifications;
  await withNotificationRecorder(async events => {
    notifications.warning = (message, options) => { events.push({ kind: 'ui-warning', details: options.details }); return 'n'; };
    try {
      const loading = restoring.restoreFromBlob(await twoHistorySession());
      await entered.promise;
      const moved = restoring.history.useHistory(id);
      gate.resolve();
      await Promise.all([loading, moved]);
    } finally {
      notifications.warning = warning;
    }
    assert.deepEqual(order, ['blue', 'green']);
    assert.deepEqual(events.filter(event => event.kind === 'ui-show').map(event => event.options.details), ['Point size: this version of Cellucid has no such control']);
    assert.deepEqual(events.filter(event => event.kind === 'ui-warning').map(event => event.details), ['Opacity: this version of Cellucid has no such control']);
  });
});

test('parts of the state this version does not have are said once, as left out, with the version that wrote them', () => {
  const parts = [
    { part: 'unknown-domain', domain: 'holograms' },
    { part: 'unknown-domain', domain: 'sounds' },
    { part: 'domain', domain: 'colors', error: new Error('That color cannot be put back') },
  ];
  const newer = describeUnrestored(parts, { other: { when: 'newer', version: '0.9.9' } });
  assert.equal(newer.message, 'Session restored but for 3 parts. Parts of the state this version of Cellucid does not have ("holograms", "sounds") are left out: '
    + 'it was saved by a newer version of Cellucid (0.9.9). Colors could not be restored: That color cannot be put back. It is left as it was shown.');
  assert.equal(newer.details.split('\n')[0], 'State part "holograms": not a part of the state in this version of Cellucid; its changes are left out of every step.');
  const view = describeUnrestored([parts[0]], { subject: 'Starting view' });
  assert.equal(view.message, 'Starting view restored but for 1 part. A part of the state this version of Cellucid does not have ("holograms") is left out.');
});

test('heavy work a person\'s load finds is named on its progress line, in the words of the work, with its Cancel; a saved state that is part of an opening ends without a word', async () => {
  const totals = { ms: 20_000, bytes: 1e9, what: 'Sums all 3 genes of X once for each cell\'s total (normalized values)', doing: CELL_TOTALS_DOING };
  const restoring = () => serializerWithColors(makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() }), async (value, signal, heavy) => {
    if (value === 'blue') await heavy(totals);
  });
  // A session file, loaded by the person.
  await withNotificationRecorder(async events => {
    await restoring().restoreFromBlob(await twoHistorySession());
    const start = events.find(event => event.kind === 'start');
    assert.deepEqual(events.filter(event => event.kind === 'phase'), [{ id: start.id, kind: 'phase', doing: CELL_TOTALS_DOING }]);
  });
  // A saved state of this browser, loaded by the person: the same words on its own line.
  const source = serializerWithColors(makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() }), async () => {});
  await source.history.startHistory({ name: 'Red' });
  source.setColors('blue');
  await source.history.startHistory({ name: 'Blue', start: 'shown' });
  const saved = source.history.snapshot();
  const values = new Map(source.history.pool.hashes().map(hash => [hash, source.history.pool.get(hash)]));
  const header = (await openHistoryFile(await source.createSessionBundle(), { signal: null, onProgress: null })).manifest;
  const loadSaved = options => restoring().loadSavedHistory(async () => ({
    header, content: 'history', stamps: { app: header.app },
    readEager: async () => ({ history: saved, values }),
    readRest: async () => ({ values: new Map(), chats: [], journals: [], params: [] }),
    cancel: async () => {},
  }), { label: 'Saved state', ...options });
  await withNotificationRecorder(async events => {
    const asked = [];
    await loadSaved({ heavy: async estimate => { asked.push(estimate.what); } });
    assert.deepEqual(events.filter(event => event.kind === 'phase').map(event => event.doing), [CELL_TOTALS_DOING]);
    assert.deepEqual(asked, [totals.what], 'an agent\'s load is asked first, then names it');
    assert.equal(events.at(-1).kind, 'complete');
  });
  await withNotificationRecorder(async events => {
    await loadSaved({ saysRestored: false });
    assert.deepEqual(events.map(event => event.kind).filter(kind => kind !== 'update'), ['start', 'phase', 'dismiss']);
  });
});

test('Cancel stops a load mid-restore, puts back what was shown and ends its card as canceled; a newer load supersedes silently', async () => {
  const blob = await twoHistorySession();

  const entered = deferred();
  const destinationState = makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() });
  const destination = serializerWithColors(destinationState, (value, signal) => new Promise((resolve, reject) => {
    if (value === 'red') { resolve(); return; }
    entered.resolve();
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  await destination.history.startHistory();
  await withNotificationRecorder(async (events, controls) => {
    const loading = destination.restoreFromBlob(blob);
    await entered.promise;
    controls.cancel('download-1');
    await assert.rejects(loading, error => cancellationKind(error) === 'user');
    assert.deepEqual(events.filter(event => event.id === 'download-1').map(event => event.kind), ['start', 'cancel']);
    assert.equal(destination.colors(), 'red');
    assert.equal(destination.history.histories().length, 1);
  });

  // A newer load replaces one under way: the first ends silently, the second restores.
  const blocked = deferred();
  let first = true;
  const superseded = serializerWithColors(makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() }), (value, signal) => {
    if (value !== 'blue' || !first) return undefined;
    first = false;
    blocked.resolve();
    return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  });
  await withNotificationRecorder(async events => {
    const older = superseded.restoreFromBlob(blob);
    await blocked.promise;
    const newer = superseded.restoreFromBlob(blob);
    await assert.rejects(older, error => cancellationKind(error) === 'superseded');
    await newer;
    assert.equal(superseded.colors(), 'blue');
    assert.deepEqual(events.filter(event => event.id === 'download-1').map(event => event.kind), ['start', 'dismiss']);
    assert.deepEqual(events.filter(event => event.id === 'download-2').map(event => event.kind), ['start', 'complete']);
  });
});

test('a failed load is said once: on its progress, marked so the session controls do not say it again; another load takes it back', async () => {
  const blob = await sessionOf(makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: selectionPages(SELECTED_ROWS) }));
  const serializer = makeSerializer(makeDatasetState({ cellOrder: [5, 4, 3, 2, 1, 0], pages: emptyPages() }));
  await withNotificationRecorder(async events => {
    await assert.rejects(serializer.restoreFromBlob(blob), error => {
      assert.equal(isReported(error), true);
      return true;
    });
    assert.deepEqual(events.map(event => event.kind), ['start', 'fail']);
    assert.match(events[1].message, /coordinates differ/);
    const takenBack = [];
    getNotificationCenter().dismiss = id => takenBack.push(id);
    await assert.rejects(serializer.restoreFromBlob(blob));
    assert.deepEqual([takenBack, events.map(event => event.kind)], [['card of download-1'], ['start', 'fail', 'start', 'fail']]);
  });
});

test('the session controls treat Cancel and a newer session as no failure: the card says canceled, or goes', async () => {
  const blob = await twoHistorySession();
  for (const mode of ['cancel', 'supersede']) {
    const entered = deferred();
    let blocked = true;
    const serializer = serializerWithColors(makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() }), (value, signal) => {
      if (value !== 'blue' || !blocked) return undefined;
      blocked = false;
      entered.resolve();
      return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    });
    serializer.pickSessionFile = async () => blob;
    let clickHandler = null;
    const loadButton = { addEventListener: (type, handler) => { clickHandler = handler; } };
    let afterLoads = 0;
    initSessionControls({
      dom: { loadBtn: loadButton },
      datasetChanges: { recordAction: () => 1, settled: true, whenSettled: async () => {} },
      // The session's own dataset is open: it is loaded at once.
      isDatasetShown: async () => true,
      localFiles: { kept: async () => null, reopen: async () => false },
      currentCellIdentity: () => null,
      reopenDataset: async () => ({ shown: false, inPlace: false }),
      openDatasetSource: async () => false,
      sessionSerializer: serializer,
      onAfterLoad: () => { afterLoads++; },
    });
    const consoleError = console.error;
    const consoleErrors = [];
    console.error = (...args) => consoleErrors.push(args);
    try {
      await withNotificationRecorder(async (events, controls) => {
        const click = clickHandler();
        await entered.promise;
        let replacement = null;
        if (mode === 'cancel') controls.cancel('download-1');
        else replacement = serializer.restoreFromBlob(blob);
        await click;
        if (replacement !== null) await replacement;
        assert.deepEqual(events.filter(event => event.id === 'download-1').map(event => event.kind), ['start', mode === 'cancel' ? 'cancel' : 'dismiss']);
        assert.deepEqual(events.filter(event => event.kind === 'ui-error' || event.kind === 'ui-success'), []);
      });
    } finally {
      console.error = consoleError;
    }
    assert.deepEqual(consoleErrors, [], mode);
    assert.equal(afterLoads, 0, mode);
  }
});

test('a session using fields the dataset lacks is refused naming them, before anything is put back', async () => {
  const source = makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: selectionPages(SELECTED_ROWS) });
  // Its one category hidden: a filter the session's state uses (the `filters` domain value names the field).
  source.obsData = { fields: [{ key: 'cell_type', kind: 'category', categories: ['a'], _categoryVisible: Uint8Array.of(0), _isUserDefined: false }] };
  const blob = await sessionOf(source);
  const manifest = await readHistoryFileManifest(blob);
  assert.deepEqual(manifest.requires, { obs: ['cell_type'], var: [] });
  const destination = makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() });
  const untouched = destination.highlightPages;
  await withNotificationHarness(async () => {
    await assert.rejects(makeSerializer(destination).restoreFromBlob(blob), error => error.code === 'session-missing-fields' && error.message.includes('"cell_type"'));
  });
  assert.strictEqual(destination.highlightPages, untouched);
});

test('a load on cells that carry other values than when it was saved says in which fields, in place of "fully restored"', async () => {
  const labels = ['T cell', 'B cell'];
  /** The dataset with two columns of labels and one of numbers, each used by the state it shows (a filter). */
  const dataset = ({ donor = [0, 0, 1, 1, 0, 1], donors = ['d1', 'd2'], codes = [0, 1, 1, 0, 0, 1], categories = labels, score = 0.5 } = {}) => {
    const state = makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: selectionPages(SELECTED_ROWS) });
    state.obsData = { fields: [
      { key: 'cell_type', kind: 'category', categories, codes: Uint8Array.from(codes), loaded: true, _categoryVisible: Uint8Array.of(0, 1) },
      { key: 'donor', kind: 'category', categories: donors, codes: Uint8Array.from(donor), loaded: true, _categoryVisible: Uint8Array.of(0, 1) },
      { key: 'score', kind: 'continuous', values: Float32Array.of(0, score, 1, 2, 3, NaN), loaded: true, _continuousStats: { min: 0, max: 3 }, _continuousFilter: { min: 0, max: 2 } },
      // A column nothing shown uses: nothing is kept of it.
      { key: 'batch', kind: 'category', categories: ['b'], codes: new Uint8Array(6), loaded: true },
    ] };
    return state;
  };
  const blob = await sessionOf(dataset());
  const manifest = await readHistoryFileManifest(blob);
  assert.deepEqual(manifest.fieldValues.map(({ key, kind }) => [key, kind]), [['cell_type', 'category'], ['donor', 'category'], ['score', 'continuous']]);

  /** What a load of the session on `target` tells its caller, which its notice says too. */
  const loaded = async target => {
    target.highlightPages = emptyPages();
    const { notRestored } = await withNotificationHarness(() => makeSerializer(target).restoreFromBlob(blob));
    assert.deepEqual(selection(target), [SELECTED_ROWS], 'everything is put back as it was saved');
    return notRestored;
  };
  assert.equal(await loaded(dataset()), null);
  // The same labels under other numbers, one more of them that no cell carries, or renamed here in the viewer: the same values.
  assert.equal(await loaded(dataset({ categories: ['NK', 'B cell', 'T cell'], codes: [2, 1, 1, 2, 2, 1] })), null);
  const renamed = dataset({ categories: ['T lymphocyte', 'B cell'] });
  renamed.obsData.fields[0]._originalCategories = labels;
  assert.equal(await loaded(renamed), null);
  const one = await loaded(dataset({ codes: [1, 1, 1, 0, 0, 1] }));
  assert.match(one, /"cell_type"/);
  assert.doesNotMatch(one, /"donor"|"score"|fully restored/);
  const two = await loaded(dataset({ donors: ['d1', 'd3'], score: 0.75 }));
  assert.match(two, /"donor"/);
  assert.match(two, /"score"/);
  // A column of labels that holds numbers now.
  const numbers = dataset();
  numbers.obsData.fields[1] = { ...numbers.obsData.fields[2], key: 'donor' };
  assert.match(await loaded(numbers), /"donor"/);

  // A column is summed once for the cells open; one the reader did not answer for is left out, and asked for again.
  const asked = [];
  const state = dataset();
  const { digest } = state.fieldLoader;
  state.fieldLoader = { digest: column => {
    asked.push(column);
    return asked.length === 1 ? Promise.reject(new Error('The reader ended.')) : digest(column);
  } };
  const kept = async () => (await readHistoryFileManifest(await sessionOf(state))).fieldValues;
  assert.deepEqual((await kept()).map(({ key }) => key), ['donor', 'score']);
  assert.deepEqual(await kept(), manifest.fieldValues);
  assert.equal(asked.length, 4);
});

test('a load says once per field which of its categories no open cell holds yet', async () => {
  const source = makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() });
  const save = await sessionOf(source);
  const startingView = await trimToPublishedDefault(save, (await readHistoryFileManifest(save)).datasetFingerprint);
  for (const [blob, what] of [[startingView, 'starting view'], [save, 'session file']]) {
    const target = makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() });
    // A text column on a subsample: what the load put back for labels its
    // open cells lack is held (here held as a domain restore holds it).
    const column = { key: 'donor', kind: 'category', categories: ['d1'], discovered: true };
    target.obsData.fields.push(column);
    holdPendingCategoryState(column, {
      visibility: [{ categoryName: 'd2', visible: false }, { categoryName: 'd3', visible: false }],
      colors: [{ categoryName: 'd2', color: [1, 0, 0] }],
    });
    const serializer = makeSerializer(target);
    const said = [];
    // The recorder puts every notification back when it ends.
    await withNotificationRecorder(async () => {
      getNotificationCenter().info = (message, options) => { said.push([message, options.category]); return 'n'; };
      if (what === 'starting view') {
        await serializer.restorePublishedDefaultState(blob, { signal: new AbortController().signal, refreshUi: () => {} });
      } else {
        await serializer.history.startHistory();
        await serializer.restoreFromBlob(blob);
      }
    });
    assert.deepEqual(said, [[
      `2 categories of "donor" in this ${what} aren't among the open cells; their settings apply when those cells open.`, 'session',
    ]], what);
  }
});

/** The mapping `makeDatasetState` opens with, as the file's own, and the candidates that say so. */
function fileMapping() {
  const mapping = keyedMapping();
  return { mapping, candidates: { defaults: mapping, obsm: mapping.embeddings.enabled.map(({ key, columns }) => ({ key, shape: [6, columns.length], usable: true })), var: { n_vars: 4 } } };
}

test('a starting view is put back without a step, before the first history, on any subsample of its dataset', async () => {
  const source = makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() });
  source.highlightPages[0].name = 'Starting page';
  const save = await sessionOf(source);
  // The page's own way to it (Save…, Starting view) and a saved file trimmed give the same view.
  const { mapping, candidates } = fileMapping();
  source._mappingCandidates = candidates;
  const writing = makeSerializer(source);
  await writing.history.startHistory();
  const { blob: startingView, datasetId } = await writing.writeStartingView();
  assert.equal(datasetId, 'pancreas');
  const trimmed = await readHistoryFileManifest(await trimToPublishedDefault(save, (await readHistoryFileManifest(save)).datasetFingerprint));
  const written = await readHistoryFileManifest(startingView);
  assert.deepEqual(assertPublishedDefaultProfile(written), written);
  assert.deepEqual(written.datasetFingerprint, trimmed.datasetFingerprint);
  assert.deepEqual(written.chunks.map(({ id }) => id), trimmed.chunks.map(({ id }) => id));
  // Under the id its catalog lists it, which must be one a catalog can list.
  assert.equal((await readHistoryFileManifest((await writing.writeStartingView({ datasetId: 'my-atlas' })).blob)).datasetFingerprint.datasetId, 'my-atlas');
  await assert.rejects(writing.writeStartingView({ datasetId: 'my atlas/1' }), { code: 'starting-view-dataset-id' });
  // Not of a view the dataset would not open in: another data mapping than the file's, or some of its cells.
  source._mappingCandidates = { ...candidates, defaults: { ...mapping, geneNames: 'column:gene_symbols' } };
  await assert.rejects(writing.writeStartingView(), { code: 'starting-view-mapping' });
  source._mappingCandidates = candidates;
  writing._dataSourceManager.getSource = () => ({ getAnnDataSource: () => ({ getCellSubset: () => ({
    nObs: 12, kept: Uint32Array.of(0, 1, 2, 3, 4, 5), spec: { method: 'random', nObs: 12, k: 6, seed: 0 },
  }) }) });
  await assert.rejects(writing.writeStartingView(), { code: 'starting-view-some-cells' });

  const subsample = makeDatasetState({ cellOrder: [0, 1, 2, 3], pages: emptyPages() });
  subsample.cellIdentity = createCellIdentity({ nObs: 6, kept: Uint32Array.of(0, 2, 3, 5) });
  const serializer = makeSerializer(subsample);
  const phases = [];
  await withNotificationRecorder(async events => {
    await serializer.restorePublishedDefaultState(startingView, {
      signal: new AbortController().signal,
      refreshUi: ({ phase }) => { phases.push(phase); },
    });
    // A sample's own view restores without a word, and with no transfer line: it is a part of its
    // dataset's opening, not a download (never "Loading Starting view 0 B/s" at every start).
    assert.deepEqual(events, []);
  });
  assert.deepEqual(phases, ['commit']);
  assert.equal(subsample.highlightPages[0].name, 'Starting page');
  assert.equal(serializer.history.active, null, 'no step, no history: the history starts from it');
  await serializer.history.startHistory();
  assert.equal(serializer.history.active.steps.size, 1);
  // Not a starting view: a save with steps, or one put back once a history runs.
  await withNotificationHarness(async () => {
    await assert.rejects(makeSerializer(subsample).restorePublishedDefaultState(save, {
      signal: new AbortController().signal, refreshUi: () => {},
    }), { code: 'starting-view-source' });
    await assert.rejects(serializer.restorePublishedDefaultState(startingView, {
      signal: new AbortController().signal, refreshUi: () => {},
    }), { code: 'history-restore-after-start' });
  });
});

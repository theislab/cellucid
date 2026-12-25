/**
 * The dataset's history from its opening to its replacement
 * (`assets/js/app/history/dataset-history.js`), over the real history and a
 * stand-in IndexedDB: begun after its starting view, kept in this browser
 * with the page chrome outside the history, named saves of each content
 * (the whole history, the current state only, the steps only) kept beside
 * the autosave and read back, History settings fed to the history, retired
 * before another dataset; its values count in memory. A saved state removed
 * while a tab writes it goes once that tab lets it go, however the tab ended,
 * and what is done after the removal is kept without what was removed.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createDomainRegistry, DOMAIN_IDS } from '../assets/js/app/actions/domains.js';
import { createHistoryStore } from '../assets/js/app/history/autosave-store.js';
import { listSavedStates, openSavedState, readSavedStates, removeSavedStates } from '../assets/js/app/history/autosave.js';
import { isHistoryOpening } from '../assets/js/app/history/current.js';
import { createDatasetHistories } from '../assets/js/app/history/dataset-history.js';
import { cancel, cancellationKind } from '../assets/js/utils/abort.js';
import { resetMemoryModel, workingSetBytes } from '../assets/js/data/memory-budget.js';
import { takeHeader } from './helpers/history-records.mjs';
import { setup } from './helpers/history-fixtures.mjs';
import { memoryDatabase, recorder, sharedLocks } from './helpers/memory-history-database.mjs';
import { FakeKeyRange, createFakeIndexedDB } from './helpers/fake-indexeddb.mjs';
import { indexedDbDatabase } from '../assets/js/utils/indexed-db-database.js';
import { until } from './helpers/until.mjs';
import { settle } from './helpers/virtual-time.mjs';

const CHROME = { pressed: { 'highlight-mode': 'highlight-mode-lasso' } };

function histories({ header = takeHeader, chrome = () => CHROME, cellsHere = null, genesHere = () => true, headerReadsNames = () => false, onHeaderTaken = () => {}, computedRefs = null, ...options } = {}) {
  const base = setup(options);
  const store = createHistoryStore(memoryDatabase());
  const api = createDatasetHistories({
    dispatcher: base.dispatcher, domains: base.domains, notifications: recorder(), header,
    loadSavedHistory: async () => {}, openSavedState: async () => ({ opened: true, problem: null, code: null }), store,
    chrome: { capture: chrome }, version: () => '0.9.7', cellsHere, genesHere, headerReadsNames, onHeaderTaken, computedRefs,
  });
  return { ...base, api, store };
}

test('a saved state opened or loaded for an action hands on its heavy ask and its signal: to the opener, then to the history\'s restore', async () => {
  resetMemoryModel();
  const base = setup();
  const store = createHistoryStore(memoryDatabase());
  const opened = [];
  const restored = [];
  const api = createDatasetHistories({
    dispatcher: base.dispatcher, domains: base.domains, notifications: recorder(), header: takeHeader,
    loadSavedHistory: async (_open, options) => { restored.push(options); },
    openSavedState: async (id, options) => { opened.push([id, options]); return { opened: true, problem: null, code: null }; },
    store, chrome: { capture: () => CHROME }, version: () => '0.9.7',
  });
  const history = api.open({ id: 'demo', name: 'Demo' });
  await history.showValues({ colors: { by: 'starting view', scale: new Float64Array(2) } });
  await api.begin(history);
  const saved = await api.savedStates.saveAs('Kept');
  const { signal } = new AbortController();
  const heavy = async () => {};
  await api.savedStates.open(saved.id, { heavy, signal });
  assert.deepEqual(opened, [[saved.id, { heavy, signal }]], 'the opener (the session controls) is given both');
  await api.loadSaved(await openSavedState(saved.id, store), { heavy, signal });
  assert.equal(restored.length, 1);
  assert.equal(restored[0].heavy, heavy, 'the restore is given the heavy ask');
  assert.equal(restored[0].signal, signal, 'the restore is given the signal');
  await api.destroy();
});

test('a coloring whose field never arrives holds nothing the browser keeps: the steps made meanwhile are written as they are made', async () => {
  resetMemoryModel();
  const { api, dispatcher, store } = histories({ readField: () => new Promise(() => {}) });
  const history = api.open({ id: 'demo', name: 'Demo' });
  await history.showValues({ colors: { by: 'starting view', scale: new Float64Array(2) } });
  await api.begin(history);
  const coloring = dispatcher.dispatch('color.by', { field: 'offline' });
  await settle();
  await dispatcher.dispatch('highlight.cells', { label: 'T', cells: [1, 2] });
  await until(async () => (await listSavedStates(store))[0]?.steps === 1, 'the step written while the field is read');
  await api.destroy();
  dispatcher.retire();
  await assert.rejects(coloring);
});

test('named saves of each content are kept beside the autosave, with the page chrome and what wrote them', async () => {
  resetMemoryModel();
  const { api, dispatcher, store, history: fixtureHistory } = histories({ withHistoryActions: true });
  // The actions are the history's of the dataset opened below.
  fixtureHistory.destroy();
  const history = api.open({ id: 'demo', name: 'Demo' });
  await history.showValues({ colors: { by: 'starting view', scale: new Float64Array(2) } });
  await api.begin(history);
  assert.equal(history.active.steps.size, 1);
  await dispatcher.dispatch('highlight.cells', { label: 'T', cells: Uint32Array.from({ length: 1000 }, (_, i) => i) });
  await dispatcher.dispatch('color.by', { field: 'leiden' });
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(workingSetBytes() >= 4000, `the pool's cells count: ${workingSetBytes()}`);
  const whole = await api.savedStates.saveAs('Whole');
  const state = await api.savedStates.saveAs('State', { content: 'state' });
  const steps = await api.savedStates.saveAs(null, { content: 'steps' });
  assert.deepEqual([whole.content, state.content, steps.content], ['history', 'state', 'steps']);
  assert.match(steps.name, /^Demo /);
  const listed = await listSavedStates(store);
  assert.deepEqual(listed.filter(entry => entry.kind === 'named').map(entry => [entry.name, entry.content]).sort(),
    [['State', 'state'], ['Whole', 'history'], [steps.name, 'steps']].sort());
  for (const saved of [whole, state, steps]) {
    const source = await openSavedState(saved.id, store);
    assert.deepEqual(source.chrome, CHROME);
    assert.equal(source.stamps.app.version, '0.9.7');
    assert.equal(source.content, saved.content);
    const eager = await source.readEager();
    if (saved.content === 'state') assert.equal(eager.history.histories[0].steps.length, 2);
    if (saved.content === 'history') assert.equal(eager.history.histories[0].steps.length, 3);
  }
  // A replay asked for by the name of one is answered with its id.
  await assert.rejects(dispatcher.dispatch('history.replay', { saved: 'Whole' }),
    error => error.code === 'no-such-saved-state' && error.message.includes(`"${whole.id}"`));
  await api.flush();
  const autosave = (await listSavedStates(store)).find(entry => entry.kind === 'autosave');
  assert.deepEqual((await openSavedState(autosave.id, store)).chrome, CHROME);
  await api.destroy();
  assert.equal(workingSetBytes(), 0);
  resetMemoryModel();
});

test('a named save stopped before its write keeps nothing and lets its values go; one whose write has begun is kept', async () => {
  resetMemoryModel();
  let stop = new AbortController();
  /** Where the save under way is stopped: while what it holds is gathered, or once it is being written. */
  let at = null;
  const stopAt = place => { if (at === place) cancel(stop, 'user', 'The Save dialog was closed.'); };
  const { api, store } = histories({
    header: async atOnce => { stopAt('gathered'); return takeHeader(atOnce); },
    chrome: () => { stopAt('written'); return CHROME; },
  });
  const history = api.open({ id: 'demo', name: 'Demo' });
  await history.showValues({ colors: { by: 'starting view', scale: new Float64Array(2) } });
  await api.begin(history);
  const named = async () => (await listSavedStates(store)).filter(entry => entry.kind === 'named').map(entry => entry.name);
  await api.flush();
  const held = workingSetBytes();
  at = 'gathered';
  await assert.rejects(api.savedStates.saveAs('Stopped', { signal: stop.signal }), error => cancellationKind(error) === 'user');
  assert.deepEqual(await named(), []);
  assert.equal(workingSetBytes(), held);
  stop = new AbortController();
  at = 'written';
  assert.equal((await api.savedStates.saveAs('Written', { signal: stop.signal })).name, 'Written');
  assert.equal(stop.signal.aborted, true);
  assert.deepEqual(await named(), ['Written']);
  await api.destroy();
  resetMemoryModel();
});

test('a history store another tab holds is said once, and the history is kept once that tab lets it go', async () => {
  resetMemoryModel();
  const factory = createFakeIndexedDB({ acrossMicrotasks: true });
  // A tab of an older build holds the saved states' database and never closes it for a newer version.
  const blocker = await new Promise(resolve => {
    const request = factory.open('cellucid-history', 2);
    request.onsuccess = () => resolve(request.result);
  });
  const stores = ['entries', 'histories', 'steps', 'turns', 'journal', 'chats', 'messages', 'values', 'parts', 'arrays', 'held'];
  const store = createHistoryStore(indexedDbDatabase('cellucid-history', { version: 3, stores }, factory, FakeKeyRange));
  const base = setup();
  const notifications = recorder();
  const api = createDatasetHistories({
    dispatcher: base.dispatcher, domains: base.domains, notifications, header: takeHeader,
    loadSavedHistory: async () => {}, openSavedState: async () => ({ opened: true, problem: null, code: null }), store,
    chrome: { capture: () => CHROME }, version: () => '0.9.7',
  });
  const warnings = () => notifications.shown.filter(notice => notice.type === 'warning' && notice.category === 'session');
  const history = api.open({ id: 'demo', name: 'Demo' });
  await api.begin(history);
  await base.dispatcher.dispatch('color.by', { field: 'leiden' });
  await api.flush();
  await until(() => warnings().length > 0, 'the person told the history is not kept');
  await base.dispatcher.dispatch('color.by', { field: 'louvain' });
  await api.flush();
  await settle();
  assert.equal(warnings().length, 1, 'said once, not at every change');
  assert.equal(warnings()[0].duration, 0, 'it stays until dismissed');

  blocker.close();
  await new Promise(resolve => setImmediate(resolve));
  await base.dispatcher.dispatch('color.by', { field: 'cell_type' });
  await api.flush();
  await api.flush();
  const kept = (await listSavedStates(store)).find(entry => entry.kind === 'autosave');
  assert.ok(kept !== undefined && kept.steps > 0, 'kept once the other tab let go');
  assert.equal(notifications.dismissed.length, 1, 'and the card that said it was not is taken down');
  await api.destroy();
  resetMemoryModel();
});

test('a save needs a dataset open', async () => {
  const { api } = histories();
  await assert.rejects(api.savedStates.saveAs('x'), { code: 'no-dataset-open' });
  await api.destroy();
});

test('a page left while its history starts: the start ends quietly, though the owners it reads are gone', async () => {
  const { dispatcher } = setup();
  const domains = createDomainRegistry();
  const withdraw = DOMAIN_IDS.map(id => domains.provide(id, { capture: async () => null, restore: () => {} }));
  const api = createDatasetHistories({
    dispatcher, domains, notifications: recorder(), header: takeHeader,
    loadSavedHistory: async () => {}, openSavedState: async () => ({ opened: true, problem: null, code: null }),
    store: createHistoryStore(memoryDatabase()),
  });
  const history = api.open({ id: 'demo', name: 'Demo' });
  const begun = api.begin(history);
  // The page's teardown: the history first, then every owner (`main.js`).
  await api.destroy();
  for (const remove of withdraw) remove();
  await begun;
  assert.equal(history.active, null, 'no history started on the page left');
});

test('a session load under way holds the offer to continue: made once it settled, and not at all when it loaded a history', async () => {
  // Loading a session file of another dataset opens that dataset, which must not offer
  // "Continue where you left off?" in the middle of the load; the offer goes once the session lands.
  const { api, dispatcher, store } = histories();
  const first = api.open({ id: 'demo', name: 'Demo' });
  await api.begin(first);
  await dispatcher.dispatch('color.by', { field: 'leiden' });
  await api.flush();
  // The tab that kept it is closed; a later page opens the same dataset.
  await api.destroy();
  const notifications = recorder();
  const base = setup();
  const later = createDatasetHistories({
    dispatcher: base.dispatcher, domains: base.domains, notifications, header: takeHeader,
    loadSavedHistory: async () => {}, openSavedState: async () => ({ opened: true, problem: null, code: null }), store,
    chrome: { capture: () => CHROME }, version: () => '0.9.7',
  });
  const continued = notice => /Continue where you left off/.test(notice.message ?? '');

  // A load that loads no history (refused, canceled): the offer comes once it settled.
  let loadSettled;
  later.holdOffersUntil(new Promise(resolve => { loadSettled = resolve; }));
  assert.equal(isHistoryOpening(), true, 'who adds to the history shown is told that another is on its way');
  const second = later.open({ id: 'demo', name: 'Demo' });
  // The opening never waits for the load: the load waits for the opening it
  // caused (a wait here deadlocked the app, and a begin that waited would
  // finish no test, which the runner's stall bound fails).
  await later.begin(second);
  // Idle: an offer made without waiting for the load would be shown by now.
  await settle();
  assert.equal(notifications.shown.filter(continued).length, 0, 'nothing offered while the load is under way');
  loadSettled();
  await until(() => notifications.shown.filter(continued).length > 0, 'the offer once the load settled');
  await settle();
  assert.equal(notifications.shown.filter(continued).length, 1, 'offered once it settled');
  assert.equal(isHistoryOpening(), false);

  // A load that puts a history in place: no offer.
  notifications.shown.length = 0;
  const saved = (await listSavedStates(store)).find(entry => entry.kind === 'autosave' && entry.steps > 0);
  let loadDone;
  later.holdOffersUntil(new Promise(resolve => { loadDone = resolve; }));
  const third = later.open({ id: 'demo', name: 'Demo' });
  const begun3 = later.begin(third);
  const source = await openSavedState(saved.id, store);
  const eager = await source.readEager();
  await third.load(eager.history, { values: eager.values, rest: () => source.readRest() });
  loadDone();
  await begun3;
  await settle();
  assert.equal(notifications.shown.filter(continued).length, 0, 'the person chose the history shown');
  assert.throws(() => later.holdOffersUntil(null), { code: 'history-offer-promise' });
  await later.destroy();
});

test('a dataset opened anew offers "Continue where you left off?"; one of the person\'s own datasets goes on with its work, asking nothing', async () => {
  const { api, dispatcher, store } = histories();
  const first = api.open({ id: 'demo', name: 'Demo' });
  await api.begin(first);
  await dispatcher.dispatch('color.by', { field: 'leiden' });
  await api.flush();
  await api.destroy();
  const notifications = recorder();
  const base = setup();
  const wentOn = [];
  const later = createDatasetHistories({
    dispatcher: base.dispatcher, domains: base.domains, notifications, header: takeHeader,
    loadSavedHistory: async () => {}, openSavedState: async (id, options) => { wentOn.push([id, options]); return { opened: true, problem: null, code: null }; }, store,
    chrome: { capture: () => CHROME }, version: () => '0.9.7',
  });
  const continued = notice => /Continue where you left off/.test(notice.message ?? '');
  await later.begin(later.open({ id: 'demo', name: 'Demo' }));
  await until(() => notifications.shown.filter(continued).length === 1, 'the offer');
  assert.deepEqual(wentOn, [], 'an opening that asked for no work of before waits for the answer');

  // The same dataset chosen from the person's own list: its work, at once, with no question.
  const kept = (await listSavedStates(store)).find(entry => entry.kind === 'autosave' && entry.steps > 0);
  let opened;
  later.goOnWith('demo', new Promise(resolve => { opened = resolve; }));
  await later.begin(later.open({ id: 'demo', name: 'Demo' }));
  await until(() => wentOn.length > 0, 'its work continued');
  opened(true);
  await settle();
  assert.deepEqual(wentOn, [[kept.id, { saysRestored: false }]], 'its work is part of what was opened, no news of its own');
  assert.equal(notifications.shown.filter(continued).length, 1, 'and asks nothing');
  assert.throws(() => later.goOnWith('demo', null), { code: 'history-offer-promise' });

  // Asked for once: the next opening of it offers again.
  await later.begin(later.open({ id: 'demo', name: 'Demo' }));
  await until(() => notifications.shown.filter(continued).length === 2, 'the next offer');
  await later.destroy();
});

/** Visits of one browser to one dataset, each a page of its own over the same storage and locks. */
function browser() {
  const store = createHistoryStore(memoryDatabase());
  const locks = sharedLocks();
  const REMOVED = { locks, whenFree: true };
  return {
    store, locks,
    /** Everything removed, as Remove all does, while a page may write it. */
    removeAll: () => removeSavedStates(null, store, REMOVED),
    /** The browser ended with its pages: nothing of them ran, and their locks are free. */
    killed: () => locks.held.clear(),
    async visit({ dataset = { id: 'demo', name: 'Demo' } } = {}) {
      const base = setup({ withHistoryActions: true });
      base.history.destroy();
      const notifications = recorder();
      const api = createDatasetHistories({
        dispatcher: base.dispatcher, domains: base.domains, notifications, header: takeHeader,
        loadSavedHistory: async () => {}, openSavedState: async () => ({ opened: true, problem: null, code: null }), store, locks,
        chrome: { capture: () => CHROME }, version: () => '0.9.7',
      });
      const history = api.open(dataset);
      await api.begin(history);
      await settle();
      return {
        ...base, api, history, notifications,
        /** The offers to continue shown on this visit. */
        offers: () => notifications.shown.filter(notice => /Continue where you left off/.test(notice.message ?? '')).map(notice => notice.message),
      };
    },
  };
}

/** The labels of every step a saved state holds, those of Recently deleted too. */
async function stepsKept(id, store) {
  const { history } = await (await openSavedState(id, store)).readEager();
  return history.histories.flatMap(tree => [...tree.steps, ...tree.journal.flatMap(entry => entry.before?.steps ?? [])]).map(step => step.label);
}

test('a saved state removed while a tab writes it is offered no more, whether that tab was closed, killed or went on to another dataset', async () => {
  for (const end of ['killed', 'another dataset', 'destroyed']) {
    const here = browser();
    const page = await here.visit();
    await page.dispatcher.dispatch('color.by', { field: 'leiden' });
    await page.api.flush();
    assert.deepEqual(await here.removeAll(), { removed: 0, held: 1 }, end);
    await page.api.flush();
    // It stays while its tab is open: said by the Stored dialog, listed nowhere else.
    assert.deepEqual((await readSavedStates(here.store, { locks: here.locks, leaving: true })).map(state => [state.held, state.leaving]), [['this-tab', true]], end);
    assert.deepEqual(await listSavedStates(here.store, { locks: here.locks }), [], end);
    assert.deepEqual([page.notifications.shown.length, page.notifications.dismissed.length], [1, 0], 'the page says it, until it is read');
    if (end === 'killed') here.killed();
    else if (end === 'another dataset') {
      page.api.open({ id: 'other', name: 'Other' });
      assert.equal(page.notifications.dismissed.length, 1, 'of a history no longer shown nothing is said');
      await page.api.whenRetired();
      assert.deepEqual(await here.store.list(), [], 'gone as the page lets it go');
    } else await page.api.destroy();
    const next = await here.visit();
    await settle();
    assert.deepEqual(next.offers(), [], end);
    assert.deepEqual(await here.store.list(), [], end);
    await next.api.destroy();
  }
});

test('what is done after a removal is kept and offered on its own, with none of the steps removed', async () => {
  const here = browser();
  const page = await here.visit();
  await page.dispatcher.dispatch('highlight.cells', { label: 'T', cells: Uint32Array.of(1, 2) });
  await page.dispatcher.dispatch('color.by', { field: 'leiden' });
  await page.api.flush();
  const before = [...page.history.active.steps.values()].slice(1).map(step => step.label);
  const shown = page.history.shownHashes();
  await here.removeAll();
  await page.api.flush();
  assert.deepEqual(page.history.shownHashes(), shown, 'what is shown stays as it is');
  assert.equal(page.history.histories().length, 1, 'the page goes on in one history');
  assert.equal(page.history.active.steps.size, 1);
  assert.match(page.notifications.shown.at(-1).message, /was removed.*Recently deleted until this tab closes/);
  await page.dispatcher.dispatch('color.by', { field: 'louvain' });
  await page.api.flush();
  const after = page.history.active.steps.values().toArray().at(-1).label;
  const [kept, ...others] = await listSavedStates(here.store, { locks: here.locks });
  assert.deepEqual([kept.steps, others], [1, []]);
  here.killed();
  const next = await here.visit();
  await until(() => next.offers().length > 0, 'the work after the removal offered');
  assert.match(next.offers()[0], /: 1 step\b/);
  assert.deepEqual((await here.store.list()).map(entry => entry.id), [kept.id], 'the one removed is gone');
  const labels = await stepsKept(kept.id, here.store);
  assert.ok(labels.includes(after));
  assert.deepEqual(labels.filter(label => before.includes(label)), []);
  // Continued, it is the only history here, and it began at what was shown: the dataset as opened is still known.
  const opened = next.history.shownHashes();
  const source = await openSavedState(kept.id, here.store);
  const { history: saved, values } = await source.readEager();
  await next.history.load(saved, { values, rest: () => source.readRest() });
  assert.notDeepEqual(next.history.shownHashes(), opened);
  await next.dispatcher.dispatch('history.start', { start: 'opened' });
  assert.deepEqual(next.history.shownHashes(), opened);
  await next.api.destroy();
});

test('a computed result is named by the saved state before its dataset is replaced, and until then leaving the page would lose it', async () => {
  resetMemoryModel();
  /** What keeps the results: told by whom they are named, once `hears` lets it. */
  const hears = Promise.withResolvers();
  let named = null;
  let computed = false;
  const computedRefs = {
    follow: (_history, { savedId }) => ({
      sync: async () => {
        const id = await savedId();
        if (id === null) return;
        await hears.promise;
        named = id;
      },
      namedBy: id => !computed || (id !== null && named === id),
      stop: () => {},
    }),
  };
  const { api, dispatcher, store } = histories({ computedRefs });
  const history = api.open({ id: 'demo', name: 'Demo' });
  await history.showValues({ colors: { by: 'starting view', scale: new Float64Array(2) } });
  await api.begin(history);
  computed = true;
  assert.equal(api.resultsUnnamed(), false, 'nothing done yet: no step to lose the result of');
  await dispatcher.dispatch('highlight.cells', { label: 'T', cells: [1, 2] });
  assert.equal(api.resultsUnnamed(), true, 'before its step is written');
  let ready = false;
  const waited = api.whenResultsNamed().then(() => { ready = true; });
  await until(async () => (await listSavedStates(store))[0]?.steps === 1, 'the step written');
  await settle();
  assert.deepEqual([api.resultsUnnamed(), api.keptHere(), ready], [true, false, false], 'and until the saved state is told');
  hears.resolve();
  await waited;
  assert.deepEqual([api.resultsUnnamed(), api.keptHere()], [false, true]);
  assert.equal(named, api.currentAutosave().entryId);
  await api.whenResultsNamed();
  await api.destroy();
  resetMemoryModel();
});

test('a removed history taken back from Recently deleted while its tab is open is kept again, whole', async () => {
  const here = browser();
  const page = await here.visit();
  await page.dispatcher.dispatch('color.by', { field: 'leiden' });
  await page.api.flush();
  const [removed] = page.history.histories();
  await here.removeAll();
  await page.api.flush();
  await page.dispatcher.dispatch('history.journal.undo', { history: removed.id, entry: removed.journal.at(-1).id });
  await page.api.flush();
  here.killed();
  const next = await here.visit();
  await until(() => next.offers().length > 0, 'the history taken back offered');
  const [kept] = await listSavedStates(here.store, { locks: here.locks });
  const { history } = await (await openSavedState(kept.id, here.store)).readEager();
  const taken = history.histories.find(tree => tree.id === removed.id);
  assert.equal(taken.steps.length, 2);
  assert.equal(taken.removed, null);
  await next.api.destroy();
});

test('paused stays paused after a removal, and the dataset as it was opened is still where a new history can start', async () => {
  const here = browser();
  const page = await here.visit();
  const opened = page.history.shownHashes();
  await page.dispatcher.dispatch('color.by', { field: 'leiden' });
  await page.dispatcher.dispatch('history.recording.pause', {});
  await page.api.flush();
  await here.removeAll();
  await page.api.flush();
  assert.notEqual(page.history.active.paused, null);
  await page.dispatcher.dispatch('history.start', { start: 'opened' });
  assert.deepEqual(page.history.shownHashes(), opened);
  await page.api.destroy();
});

test('a saved state is listed with its latest step, which tells autosaves apart in Open…', async () => {
  // Open… must not list nine rows all reading "Autosave [Auto]".
  const { api, dispatcher, store } = histories();
  const history = api.open({ id: 'demo', name: 'Demo' });
  await api.begin(history);
  await dispatcher.dispatch('highlight.cells', { label: 'T', cells: Uint32Array.of(1, 2) });
  await dispatcher.dispatch('color.by', { field: 'leiden' });
  await api.flush();
  const latest = [...history.active.steps.values()].at(-1).label;
  const autosave = (await listSavedStates(store)).find(entry => entry.kind === 'autosave');
  assert.equal(autosave.lastStep, latest);
  assert.match(latest, /leiden/);
  await api.destroy();
});

test('a saved state is of the dataset shown when it has its cells and as many genes, whatever its id; what cannot be read is not', async () => {
  resetMemoryModel();
  let cells = async header => ({ same: header.datasetFingerprint.cellCount === 1000 });
  const genes = (await takeHeader()).datasetFingerprint.varCount;
  const taken = [];
  const { api, dispatcher } = histories({
    cellsHere: header => cells(header), genesHere: header => header.datasetFingerprint.varCount === genes, onHeaderTaken: ({ id }) => taken.push(id),
  });
  const history = api.open({ id: 'demo', name: 'Demo' });
  await history.showValues({ colors: { by: 'starting view', scale: new Float64Array(2) } });
  await api.begin(history);
  await dispatcher.dispatch('highlight.cells', { label: 'T', cells: [1, 2] });
  await api.flush();
  const [state] = await api.savedStates.list();
  const of = change => api.savedStates.isOfShown({ ...state, ...change });
  assert.equal(await of({}), true);
  assert.equal(await of({ dataset: { id: 'other', name: 'Demo' } }), true, 'the same file, opened another way');
  assert.equal(await of({ header: { ...state.header, datasetFingerprint: { ...state.header.datasetFingerprint, varCount: genes + 1 } } }), false);
  assert.equal(await of({ header: { ...state.header, datasetFingerprint: { ...state.header.datasetFingerprint, cellCount: 500 } } }), false);
  assert.equal(await of({ header: null }), false, 'a layout this version cannot open');
  cells = async () => { throw new Error('The dataset was closed.'); };
  assert.equal(await of({}), false);

  // The same file opened by its address: one dataset of two ids to the list, told from the headers alone.
  await api.savedStates.saveAs('From the disk');
  const again = api.open({ id: 'url:demo', name: 'Demo' });
  await api.whenRetired();
  await again.showValues({ colors: { by: 'starting view', scale: new Float64Array(2) } });
  await api.begin(again);
  assert.deepEqual((await api.savedStates.ofShown()).map(each => each.name).sort(), ['From the disk', null], 'before anything is kept under the address');
  await api.savedStates.saveAs('From the address');
  assert.deepEqual(taken, ['demo', 'url:demo'], 'what each holds is told once its header is taken');
  assert.deepEqual((await api.savedStates.list()).map(each => [each.dataset.id, [...each.dataset.ids].sort()]).sort(), [
    ['demo', ['demo', 'url:demo']], ['demo', ['demo', 'url:demo']], ['url:demo', ['demo', 'url:demo']],
  ]);
  await api.destroy();
  dispatcher.retire();
  resetMemoryModel();
});

test('the saved states of the dataset shown are listed without its cells\' names, which only a dataset of no map is known by', async () => {
  resetMemoryModel();
  let named;
  const names = new Promise(resolve => { named = resolve; });
  const { api, dispatcher, store } = histories({ header: async atOnce => { await names; return takeHeader(atOnce); }, headerReadsNames: () => true });
  const history = api.open({ id: 'demo', name: 'Demo' });
  await history.showValues({ colors: { by: 'starting view', scale: new Float64Array(2) } });
  await api.begin(history);
  assert.deepEqual(await api.savedStates.ofShown(), []);
  named();
  await dispatcher.dispatch('highlight.cells', { label: 'T', cells: [1, 2] });
  await api.flush();
  assert.deepEqual((await api.savedStates.ofShown()).map(each => each.id), (await listSavedStates(store)).map(each => each.id));
  await api.destroy();
  dispatcher.retire();
  resetMemoryModel();
});

test('a starting view puts back what its keepShown leaves, read from what is shown before it', async () => {
  resetMemoryModel();
  const { api } = histories();
  const history = api.open({ id: 'demo', name: 'Demo' });
  const seen = [];
  await history.showValues({ colors: { by: 'starting view', scale: new Float64Array(2) } }, (values, shownOf) => {
    seen.push(shownOf('colors').by);
    return { colors: { ...values.colors, by: 'kept as shown' } };
  });
  await api.begin(history);
  assert.equal(seen.length, 1);
  assert.notEqual(seen[0], 'starting view', 'read before the starting view is shown');
  assert.equal(history.shownShape('colors').by, 'kept as shown');
});

test('Continue on a saved state kept by an earlier version restores every part it can and keeps that saved state as it was', async () => {
  // An autosave kept before a rename of a domain's value must not fail whole on
  // Continue, taking the views and the conversation with the one part this version cannot read.
  const { api, dispatcher, store } = histories();
  const first = api.open({ id: 'demo', name: 'Demo' });
  await api.begin(first);
  await dispatcher.dispatch('highlight.cells', { label: 'T', cells: Uint32Array.of(1, 2, 3) });
  await dispatcher.dispatch('color.by', { field: 'leiden' });
  first.setChat(first.active.id, 'c-1', { messages: [{ role: 'user', text: 'Which cluster is CD8?' }] });
  await api.flush();
  await api.destroy();
  const kept = (await listSavedStates(store)).find(entry => entry.kind === 'autosave' && entry.steps > 0);
  const keptSteps = kept.steps;

  // This version: the colors' owner reads another shape, as the Expression values' owner after the rename.
  const base = setup();
  const colorsOwner = base.domains.owner('colors');
  const refusing = {
    ...colorsOwner,
    restore: value => {
      if (value.by === 'leiden') throw new TypeError('The colors to restore is exactly {field, scale}');
      return colorsOwner.restore(value);
    },
  };
  const domains = { ...base.domains, owner: id => (id === 'colors' ? refusing : base.domains.owner(id)), has: id => base.domains.has(id) };
  const results = [];
  let later;
  later = createDatasetHistories({
    dispatcher: base.dispatcher, domains, notifications: recorder(), header: takeHeader,
    loadSavedHistory: async open => {
      const source = await open();
      const eager = await source.readEager();
      results.push(await later.current().load(eager.history, { values: eager.values, rest: () => source.readRest() }));
    },
    openSavedState: async () => ({ opened: true, problem: null, code: null }), store,
    chrome: { capture: () => CHROME }, version: () => '0.9.8',
  });
  const shown = later.open({ id: 'demo', name: 'Demo' });
  await later.begin(shown);
  await later.loadSaved(await openSavedState(kept.id, store));
  assert.deepEqual(results[0].unrestored.map(part => part.domain), ['colors']);
  assert.equal(base.state.highlights.groups.length, 1, 'the highlights are restored');
  assert.equal(base.state.colors.by, 'cell_type', 'the part not read is left as shown');
  assert.deepEqual(shown.chatsOf(shown.active.id).map(([id]) => id), ['c-1'], 'the conversation is kept');
  // The listing counts steps after the root: the root, its steps, and the gap as a step of its own.
  assert.equal(shown.active.steps.size, 1 + keptSteps + 1, 'its steps, and the gap as a step of its own');
  await later.flush();
  // The saved state continued is not written into: it keeps every part as it was; the history goes on beside it.
  const after = await listSavedStates(store);
  assert.equal(after.find(entry => entry.id === kept.id).steps, keptSteps);
  assert.ok(after.some(entry => entry.kind === 'autosave' && entry.id !== kept.id && entry.steps === keptSteps + 1));
  await later.destroy();
});

test('a history is in a file once Save… wrote all of it there, and again when a saved state of it is opened, until it changes', async () => {
  const { api, dispatcher, store } = histories();
  const first = api.open({ id: 'demo', name: 'Demo' });
  await api.begin(first);
  await dispatcher.dispatch('highlight.cells', { label: 'T', cells: Uint32Array.of(1, 2, 3) });
  const inFile = async () => {
    await api.flush();
    return (await listSavedStates(store)).find(entry => entry.kind === 'autosave').inFile;
  };
  const written = { history: first, savePoint: first.savePoint, leftOut: [] };
  api.markSaved(written);
  assert.equal(await inFile(), false, 'kept under a name in this browser');
  api.markSaved({ ...written, leftOut: [{ history: first.active.id, branch: null }] }, { file: true });
  assert.equal(await inFile(), false, 'a file that left steps out');
  api.markSaved(written, { file: true });
  assert.equal(await inFile(), true);
  const { id } = await api.savedStates.saveAs('After the file');
  assert.equal((await listSavedStates(store)).find(entry => entry.id === id).inFile, true);
  await api.destroy();

  const base = setup();
  let later;
  later = createDatasetHistories({
    dispatcher: base.dispatcher, domains: base.domains, notifications: recorder(), header: takeHeader,
    loadSavedHistory: async open => {
      const source = await open();
      const eager = await source.readEager();
      await later.current().load(eager.history, { values: eager.values, rest: () => source.readRest() });
    },
    openSavedState: async () => ({ opened: true, problem: null, code: null }), store,
    chrome: { capture: () => CHROME }, version: () => '0.9.8',
  });
  const shown = later.open({ id: 'demo', name: 'Demo' });
  await later.begin(shown);
  await later.loadSaved(await openSavedState(id, store));
  await later.flush();
  const own = async () => (await listSavedStates(store)).filter(entry => entry.kind === 'autosave').sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const opened = await own();
  assert.equal(opened.inFile, true);
  await base.dispatcher.dispatch('color.by', { field: 'leiden' });
  await later.flush();
  assert.deepEqual([(await own()).id, (await own()).inFile], [opened.id, false]);
  await later.destroy();
});

test('a raise of the database\'s version alone keeps the saved states of before, and Continue restores them', async () => {
  resetMemoryModel();
  const factory = createFakeIndexedDB({ acrossMicrotasks: true });
  const stores = ['entries', 'histories', 'steps', 'turns', 'journal', 'chats', 'messages', 'values', 'parts', 'arrays', 'held'];
  const of = version => createHistoryStore(indexedDbDatabase('cellucid-history', { version, stores }, factory, FakeKeyRange));
  const begun = (store, version, loadSavedHistory = async () => {}) => {
    const base = setup();
    const api = createDatasetHistories({
      dispatcher: base.dispatcher, domains: base.domains, notifications: recorder(), header: takeHeader,
      loadSavedHistory, openSavedState: async () => ({ opened: true, problem: null, code: null }), store,
      chrome: { capture: () => CHROME }, version: () => version,
    });
    return { ...base, api };
  };
  const earlier = begun(of(2), '0.9.7');
  const first = earlier.api.open({ id: 'demo', name: 'Demo' });
  await earlier.api.begin(first);
  await earlier.dispatcher.dispatch('highlight.cells', { label: 'T', cells: Uint32Array.of(1, 2, 3) });
  await earlier.api.flush();
  await earlier.api.destroy();

  // A deploy raises the database's version (a store added): the saved state is still listed, and opens.
  const store = of(3);
  const kept = (await listSavedStates(store)).find(entry => entry.kind === 'autosave' && entry.steps > 0);
  assert.ok(kept !== undefined, 'the earlier version\'s autosave is listed');
  assert.equal(kept.openable, true, 'and can be opened');
  let later;
  later = begun(store, '0.9.9', async open => {
    const eager = await (await open()).readEager();
    await later.api.current().load(eager.history, { values: eager.values });
  });
  await later.api.begin(later.api.open({ id: 'demo', name: 'Demo' }));
  await later.api.loadSaved(await openSavedState(kept.id, store));
  assert.deepEqual(later.state.highlights.groups.map(group => group.label), ['T'], 'its highlight is restored');
  await later.api.destroy();
  resetMemoryModel();
});

test('a saved state an earlier Cellucid kept in another layout is listed, is refused when opened, and can be removed', async () => {
  const factory = createFakeIndexedDB({ acrossMicrotasks: true });
  // As 0.9.8 left it: the histories in a store of another name, the saved state's record of the layout before.
  const before = ['entries', 'trackers', 'steps', 'turns', 'journal', 'chats', 'messages', 'values', 'parts', 'arrays', 'held'];
  const earlier = indexedDbDatabase('cellucid-history', { version: 3, stores: before }, factory, FakeKeyRange);
  await earlier.transaction(['entries', 'trackers'], 'readwrite', async tx => {
    tx.put('entries', 'old', {
      schema: 2, id: 'old', kind: 'named', name: 'Before', dataset: { id: 'demo', name: 'Demo' }, createdAt: 1, updatedAt: 2, stepCount: 4, bytes: 10,
    });
    tx.put('trackers', ['old', 't1'], { id: 't1' });
  });
  const stores = ['entries', 'histories', ...before.slice(2)];
  const store = createHistoryStore(indexedDbDatabase('cellucid-history', { version: 4, stores }, factory, FakeKeyRange));
  const [state, ...others] = await listSavedStates(store);
  assert.deepEqual(others, []);
  assert.deepEqual([state.name, state.steps, state.openable], ['Before', 4, false]);
  await assert.rejects(openSavedState('old', store), { code: 'saved-state-version' });
  assert.deepEqual(await removeSavedStates(['old'], store), { removed: 1, held: 0 });
  assert.deepEqual(await listSavedStates(store), []);
});

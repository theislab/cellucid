/**
 * Work on the dataset shown that this browser is not keeping is never lost
 * without a question (with Autosave off, opening another dataset, a reload
 * or a closed tab would drop every step without a word).
 *
 * - `DatasetHistories.unkept()` says what would be lost: steps made since the
 *   last save, the person's or the autosave's, while the autosave is not
 *   keeping them (off, no storage, no room, a write that failed, none
 *   possible yet); nothing while it keeps them, after a save of every step,
 *   or with only the opening step. A step made while a save is written is in
 *   no save, and a file of some branches leaves the others' steps out:
 *   neither counts as saved, and what the last save left out is named.
 * - A storage that gives no answer yet has failed nothing: another dataset
 *   opens without a question and the steps are written once it answers; only
 *   leaving the page would lose them (`unkeptIfLeft`).
 * - The guard (`app/unkept-work-guard.js`) asks the person (Save…, Open
 *   anyway, Cancel), or, for an agent's opening, the agent's consent path;
 *   declined, the change ends as a cancellation; kept after all, the question
 *   is taken back. `beforeunload` asks only while leaving would lose work.
 * - The agent's openings ask with the kind `replaces-unkept`. That every path
 *   that replaces the dataset (None, another dataset, a synthetic run) asks,
 *   that leaving the page asks, and that saving a whole session file counts
 *   as saved, is walked in tests/browser/unkept-work-question.spec.mjs.
 */
import { getNotKept } from '../assets/js/app/history/current.js';
import assert from 'node:assert/strict';
import test from 'node:test';

import { listSavedStates } from '../assets/js/app/history/autosave.js';
import { createHistoryStore } from '../assets/js/app/history/autosave-store.js';
import { createDatasetHistories, workStepsOf } from '../assets/js/app/history/dataset-history.js';
import { setHistorySetting } from '../assets/js/app/history/history-settings.js';
import { createUnkeptWorkGuard, setAgentReplacementAsk, unkeptWorkSentence } from '../assets/js/app/unkept-work-guard.js';
import { providePersistenceActions } from '../assets/js/app/history/persistence-actions.js';
import { SessionSerializer } from '../assets/js/app/session/session-serializer.js';
import { createActionDispatcher, ActionRefused } from '../assets/js/app/actions/dispatcher.js';
import { createActionCatalog, defineAction } from '../assets/js/app/actions/catalog.js';
import { awaitWithSignal, isCancellation, onAbort } from '../assets/js/utils/abort.js';
import { plainSentence } from '../assets/js/app/actions/targets/names.js';
import { takeHeader } from './helpers/history-records.mjs';
import { setup } from './helpers/history-fixtures.mjs';
import { memoryDatabase, recorder } from './helpers/memory-history-database.mjs';
import { IDENTITY_ORDER, SESSION_TEST_VERSION, emptyPages, makeDataSourceManager, makeDatasetState } from './helpers/session-dataset.mjs';
import { settle } from './helpers/virtual-time.mjs';

function memoryStorage() {
  const items = new Map();
  return { getItem: key => items.get(key) ?? null, setItem: (key, value) => { items.set(key, String(value)); }, removeItem: key => { items.delete(key); } };
}

/** What a guard is given beside the question a test is about: nothing is unkept, and no write is told. */
const KEPT_NEVER = Object.freeze({
  unkept: () => null, unkeptIfLeft: () => null, waiting: () => [], unnamed: () => false, onKept: () => () => {}, pressEnded: async () => {},
  ask: async () => assert.fail('nobody is asked'), save: () => assert.fail('nothing is saved'),
});

/** A page showing a history kept in `store`; `header`: how its dataset part is taken; `duringSave`: run as a save reads the page's chrome, its snapshot taken; `written`: awaited once a file is written, before it is handed over. */
async function shownHistory(store, { header = takeHeader, duringSave = () => {}, written = () => {} } = {}) {
  const files = [];
  // The steps the history holds as a file is handed over.
  const base = setup({ withHistoryActions: true, download: () => files.push(api.current().active.steps.size - 1) });
  base.history.destroy();
  const chrome = { capture: () => { duringSave(); return { pressed: {} }; } };
  const notifications = recorder();
  const api = createDatasetHistories({
    dispatcher: base.dispatcher, domains: base.domains, notifications, header,
    loadSavedHistory: async () => {}, openSavedState: async () => ({ opened: true, problem: null, code: null }), store,
    version: () => SESSION_TEST_VERSION, chrome,
  });
  const serializer = new SessionSerializer({
    state: makeDatasetState({ cellOrder: IDENTITY_ORDER, pages: emptyPages() }), dataSourceManager: makeDataSourceManager(),
    getHistory: () => api.current(), dispatcher: base.dispatcher, onLoaded: () => {}, version: () => SESSION_TEST_VERSION, chrome,
  });
  const writeShare = serializer.writeShare.bind(serializer);
  serializer.writeShare = async options => {
    const file = await writeShare(options);
    await written();
    return file;
  };
  providePersistenceActions({
    dispatcher: base.dispatcher, histories: api, serializer, datasetFacts: () => ({ name: 'Pancreas' }), citation: async () => null,
    version: () => SESSION_TEST_VERSION,
  });
  const history = api.open({ id: 'pancreas', name: 'Pancreas' });
  await api.begin(history);
  return { ...base, api, history, files, notifications };
}

test('unkept(): steps made while the autosave keeps nothing; none while it keeps them, after a whole save, or with only the opening', async t => {
  const previous = globalThis.localStorage;
  globalThis.localStorage = memoryStorage();
  t.after(() => { globalThis.localStorage = previous; });

  // Autosave on, a store: kept.
  const kept = await shownHistory(createHistoryStore(memoryDatabase()));
  await kept.dispatcher.dispatch('color.by', { field: 'leiden' });
  assert.equal(kept.api.unkept(), null);
  await kept.api.destroy();

  // Autosave off.
  setHistorySetting('autosave', false);
  const off = await shownHistory(createHistoryStore(memoryDatabase()));
  assert.equal(off.api.unkept(), null, 'only the opening: nothing to lose');
  await off.dispatcher.dispatch('color.by', { field: 'leiden' });
  await off.dispatcher.dispatch('color.by', { field: 'louvain' });
  assert.deepEqual(off.api.unkept(), { dataset: 'Pancreas', steps: 2, why: 'off', leftOut: [] });
  // A whole-history save in this browser keeps them; a later step is unkept again.
  await off.api.savedStates.saveAs('Before more');
  assert.equal(off.api.unkept(), null);
  await off.dispatcher.dispatch('color.by', { field: 'cell_type' });
  assert.deepEqual(off.api.unkept(), { dataset: 'Pancreas', steps: 1, why: 'off', leftOut: [] }, 'the steps the save holds are not counted');
  // The current state only is not the history.
  await off.api.savedStates.saveAs('State', { content: 'state' });
  assert.notEqual(off.api.unkept(), null);
  // A session file written of the whole history: saved.
  await off.dispatcher.dispatch('history.share', {});
  assert.equal(off.api.unkept(), null);
  // A note is no step, and is work.
  await off.dispatcher.dispatch('history.note.add', { target: { step: off.history.active.headId }, text: 'Why this coloring' });
  assert.deepEqual([off.api.unkept()?.steps, plainSentence(unkeptWorkSentence(off.api.unkept()))], [0, 'The last changes on "Pancreas" are not kept: Autosave in this browser is off.']);
  // A history opened in its place is kept where it came from: a step made on it is what would be lost.
  const file = await off.history.readWhole();
  await off.history.load(file.snapshot, { values: new Map([...off.history.pool.hashes()].map(hash => [hash, file.valueOf(hash)])) });
  assert.equal(off.api.unkept(), null);
  await off.dispatcher.dispatch('color.by', { field: 'score' });
  assert.equal(off.api.unkept()?.steps, 1);
  file.release();
  await off.api.destroy();
  setHistorySetting('autosave', true);

  // Switched off after it kept everything: only what is made from then on is unkept.
  const switched = await shownHistory(createHistoryStore(memoryDatabase()));
  await switched.dispatcher.dispatch('color.by', { field: 'leiden' });
  await switched.api.flush();
  assert.equal(switched.api.keptHere(), true);
  setHistorySetting('autosave', false);
  assert.equal(switched.api.unkept(), null, 'the autosave had kept it');
  await switched.dispatcher.dispatch('color.by', { field: 'louvain' });
  assert.equal(switched.api.unkept()?.steps, 1);
  await switched.api.destroy();
  setHistorySetting('autosave', true);

  // A browser that keeps nothing for the site (no IndexedDB).
  const none = await shownHistory(null);
  await none.dispatcher.dispatch('color.by', { field: 'leiden' });
  assert.equal(none.api.unkept()?.why, 'unavailable');
  await none.api.destroy();
  assert.equal(none.api.unkept(), null, 'no dataset shown');
});

test('a step made while a save is written, to a file or in this browser, is in neither and stays unkept', async t => {
  const previous = globalThis.localStorage;
  globalThis.localStorage = memoryStorage();
  t.after(() => { globalThis.localStorage = previous; });
  setHistorySetting('autosave', false);
  let coloring = null;
  let duringSave = null;
  const page = await shownHistory(createHistoryStore(memoryDatabase()), { duringSave: () => duringSave?.(), written: () => coloring });
  await page.dispatcher.dispatch('color.by', { field: 'leiden' });
  for (const [field, save] of [
    ['louvain', () => page.dispatcher.dispatch('history.share', {})],
    ['cell_type', () => page.api.savedStates.saveAs('Kept')],
  ]) {
    duringSave = () => {
      duringSave = null;
      coloring = page.dispatcher.dispatch('color.by', { field });
    };
    const steps = page.history.active.steps.size - 1;
    const saved = await save();
    assert.equal((saved.outcome ?? saved).steps, steps, 'the save holds the steps there were when it began');
    await coloring;
    assert.equal(page.history.active.steps.size - 1, steps + 1);
    assert.equal(page.api.unkept()?.why, 'off', `the coloring by ${field} is asked about`);
  }
  assert.deepEqual(page.files, [2], 'the coloring landed before the file was handed over');
  // Saved again with nothing made meanwhile: every step is kept.
  await page.dispatcher.dispatch('history.share', {});
  assert.equal(page.api.unkept(), null);
  assert.equal(page.api.keptHere(), false, 'in a file, not here: a page shown again does not go on from it');
  await page.api.destroy();
});

test('a file of some branches leaves the work unkept; one of every branch, or a removed history aside, keeps it', async t => {
  const previous = globalThis.localStorage;
  globalThis.localStorage = memoryStorage();
  t.after(() => { globalThis.localStorage = previous; });
  setHistorySetting('autosave', false);
  const page = await shownHistory(createHistoryStore(memoryDatabase()));
  const color = field => page.dispatcher.dispatch('color.by', { field });
  await color('leiden');
  // Two branches beside main: each undone to the opening, then another coloring.
  for (const field of ['louvain', 'score']) {
    await page.dispatcher.dispatch('history.undo', {});
    await color(field);
  }
  const first = page.history.active;
  assert.equal(first.branches.size, 3);
  // Share as it is by default: main and the branch shown; the second branch is in no file.
  await page.dispatcher.dispatch('history.share', {});
  const [, unshared] = first.branches.values();
  assert.deepEqual(page.api.unkept(), { dataset: 'Pancreas', steps: 3, why: 'off', leftOut: [unshared.name] });
  await page.dispatcher.dispatch('history.share', { include: [{ history: first.id, branches: [...first.branches.keys()] }] });
  assert.equal(page.api.unkept(), null);
  // Another history beside it: a file of that one alone leaves the first out, until the person removes it.
  await page.dispatcher.dispatch('history.start', { name: 'Second' });
  await color('leiden');
  const second = [{ history: page.history.active.id }];
  await page.dispatcher.dispatch('history.share', { include: second });
  assert.deepEqual(page.api.unkept()?.leftOut, [first.name]);
  await page.dispatcher.dispatch('history.remove', { history: first.id });
  assert.deepEqual(page.api.unkept()?.leftOut, [], 'what the person removed since is not named');
  await page.dispatcher.dispatch('history.share', { include: second });
  assert.equal(page.api.unkept(), null);
  await page.api.destroy();
});

test('unkept(): a browser whose last write failed, or that can make none yet, is not keeping the steps', async t => {
  const previous = globalThis.localStorage;
  globalThis.localStorage = memoryStorage();
  t.after(() => { globalThis.localStorage = previous; });
  const warn = console.warn;
  console.warn = () => {};
  t.after(() => { console.warn = warn; });
  const database = memoryDatabase();
  const page = await shownHistory(createHistoryStore(database));
  const told = () => page.notifications.shown.filter(notice => notice.type === 'warning');
  database.failPuts('UnknownError');
  await page.dispatcher.dispatch('color.by', { field: 'leiden' });
  await page.api.flush();
  assert.equal(page.api.unkept()?.why, 'failed');
  await page.dispatcher.dispatch('color.by', { field: 'louvain' });
  await page.api.flush();
  assert.equal(told().length, 1, 'the person is told, once');
  // The State panel's status line says it for as long, and shows the notice again, in the first one's place.
  assert.equal(getNotKept().sentence, told()[0].message);
  getNotKept().say();
  assert.deepEqual([told().length, told()[1].message, page.notifications.dismissed], [2, told()[0].message, ['n1']]);
  database.failPuts(null);
  await page.dispatcher.dispatch('color.by', { field: 'cell_type' });
  await page.api.flush();
  assert.equal(page.api.unkept(), null, 'the next change wrote everything');
  assert.deepEqual([page.notifications.dismissed, getNotKept()], [['n1', 'n2'], null], 'and what was told is taken down');
  // Failing again is told again.
  database.failPuts('UnknownError');
  await page.dispatcher.dispatch('color.by', { field: 'leiden' });
  await page.api.flush();
  assert.equal(told().length, 3);
  database.failPuts(null);
  await page.api.destroy();

  // The dataset's part of a saved state is still being taken: nothing can be written.
  const kept = createHistoryStore(memoryDatabase());
  let take;
  const waiting = await shownHistory(kept, { header: () => new Promise(resolve => { take = () => resolve(takeHeader()); }) });
  await waiting.dispatcher.dispatch('color.by', { field: 'leiden' });
  await settle();
  assert.equal(waiting.api.unkept()?.why, 'starting');
  take();
  await waiting.api.flush();
  assert.equal(waiting.api.unkept(), null);
  await waiting.api.destroy();
});

test('a storage that gives no answer yet: another dataset opens without a question, leaving the page asks, and the steps are kept once it answers', async t => {
  const previous = globalThis.localStorage;
  globalThis.localStorage = memoryStorage();
  t.after(() => { globalThis.localStorage = previous; });
  const warn = console.warn;
  console.warn = () => {};
  t.after(() => { console.warn = warn; });
  const database = memoryDatabase();
  const store = createHistoryStore(database);
  const page = await shownHistory(store);
  /** The notices still up. */
  const up = () => page.notifications.shown.length - page.notifications.dismissed.length;
  await page.api.flush();
  assert.equal(page.api.keptHere(), true, 'nothing was done yet');
  const answer = database.silence();
  await page.dispatcher.dispatch('color.by', { field: 'leiden' });
  assert.equal(page.api.keptHere(), false, 'a write is not kept before it is confirmed');
  await page.api.flush();
  assert.equal(page.api.unkept(), null, 'no write failed: replacing the dataset loses nothing');
  assert.deepEqual(page.api.unkeptIfLeft(), { dataset: 'Pancreas', steps: 1, why: 'silent', leftOut: [] });
  assert.equal(up(), 1, 'the person is told');
  assert.equal(getNotKept()?.sentence, page.notifications.shown[0].message);

  // Another dataset: the steps of the first one wait for the answer, and are lost by leaving only.
  page.api.open({ id: 'lung', name: 'Lung' });
  await settle();
  assert.deepEqual(page.api.unkeptIfLeft(), { dataset: 'Pancreas', steps: 1, why: 'silent', leftOut: [] });
  assert.equal(up(), 1, 'and told once');
  assert.equal(page.api.keptHere(), false, 'the dataset shown has no work, the one replaced has');
  answer();
  await page.api.whenRetired();
  assert.equal(page.api.keptHere(), true);
  assert.deepEqual((await listSavedStates(store)).map(state => [state.dataset.id, state.steps]), [['pancreas', 1]]);
  assert.deepEqual([page.api.unkeptIfLeft(), up(), getNotKept()], [null, 0, null]);
  await page.api.destroy();

  // One that refuses after its silence has failed: said as that, and nothing waits for it any longer.
  const refusing = memoryDatabase();
  const refused = await shownHistory(createHistoryStore(refusing));
  await refused.api.flush();
  const refuse = refusing.silence();
  await refused.dispatcher.dispatch('color.by', { field: 'leiden' });
  await refused.api.flush();
  assert.equal(refused.api.unkeptIfLeft()?.why, 'silent');
  refusing.failPuts('UnknownError');
  refuse();
  await settle();
  await refused.api.flush();
  assert.equal(refused.api.unkept()?.why, 'failed');
  await refused.api.destroy();
});

test('the person is asked: Open anyway goes on, Cancel and Save… keep the dataset shown', async () => {
  const work = { dataset: 'Pancreas', steps: 4, why: 'off', leftOut: [] };
  assert.equal(plainSentence(unkeptWorkSentence(work)), 'The 4 steps on "Pancreas" are not kept: Autosave in this browser is off.');
  assert.equal(plainSentence(unkeptWorkSentence({ dataset: null, steps: 1, why: 'unavailable', leftOut: [] })), 'The step is not kept: this browser keeps nothing for this site.');
  // After a save of some of the branches: what it left out.
  assert.equal(plainSentence(unkeptWorkSentence({ ...work, leftOut: ['Branch 2', 'Second'] })), 'The 4 steps on "Pancreas" are not kept: Autosave in this browser is off, and your last save left out "Branch 2" and "Second".');
  const asked = [];
  let saved = 0;
  let answer = 'open';
  let unkept = work;
  let waiting = [];
  const guard = createUnkeptWorkGuard({
    ...KEPT_NEVER, unkept: () => unkept, waiting: () => waiting,
    ask: async question => { asked.push(question); return answer; },
    save: () => { saved += 1; },
  });
  await guard.confirmReplacement({ to: 'Garcia' });
  assert.equal(asked.length, 1);
  assert.equal(asked[0].message, 'The 4 steps on "Pancreas" are not kept: Autosave in this browser is off. Opening "Garcia" replaces it.');
  answer = 'cancel';
  await assert.rejects(guard.confirmReplacement({ to: 'Garcia' }), isCancellation);
  answer = 'save';
  await assert.rejects(guard.confirmReplacement({ closing: true }), isCancellation);
  assert.equal(saved, 1, 'Save… opens the Save file dialog');
  assert.match(asked.at(-1).message, /Closing the dataset replaces it\.$/);
  // Computed results that wait for the browser's storage are lost with the dataset too: said beside the steps, or alone.
  answer = 'open';
  waiting = ['obsm/X_umap_2', 'obs/leiden'];
  await guard.confirmReplacement({ closing: true });
  assert.match(asked.at(-1).message, /Autosave in this browser is off\. "obsm\/X_umap_2" and "obs\/leiden" are not kept: this browser's storage has not answered yet\. Closing the dataset replaces it\.$/);
  unkept = null;
  waiting = ['obs/leiden'];
  await guard.confirmReplacement({ to: 'Garcia' });
  assert.equal(asked.at(-1).message, '"obs/leiden" is not kept: this browser\'s storage has not answered yet. Opening "Garcia" replaces it.');
  // Nothing unkept: nobody is asked.
  waiting = [];
  await guard.confirmReplacement({ to: null });
  assert.equal(asked.length, 5);
});

test('a question is taken back once the work is kept after all, and the opening goes on; until then it stays, and under a press', async () => {
  const work = { dataset: 'Pancreas', steps: 1, why: 'failed', leftOut: [] };
  let unkept = work;
  let written = () => assert.fail('nobody listens for a write');
  let listening = 0;
  let open = 0;
  let pressed = Promise.resolve();
  let answer = () => assert.fail('nothing is asked');
  const guard = createUnkeptWorkGuard({
    ...KEPT_NEVER, unkept: () => unkept, pressEnded: () => pressed,
    onKept: listener => { written = listener; listening += 1; return () => { listening -= 1; }; },
    // As the page's dialog: closed from outside, it was not answered.
    ask: ({ signal }) => new Promise(resolve => { open += 1; answer = resolve; onAbort(signal, () => { open -= 1; resolve('cancel'); }); }),
  });
  const opening = guard.confirmReplacement({ to: 'Garcia' });
  await settle();
  // A write that kept something, with work left that no write kept.
  written();
  await settle();
  assert.equal(open, 1);
  unkept = null;
  written();
  await opening;
  assert.deepEqual([open, listening], [0, 0]);

  // Kept while Cancel is pressed: the press is the answer, and the dataset shown stays.
  unkept = work;
  let release = () => {};
  pressed = new Promise(resolve => { release = resolve; });
  const pressedOn = guard.confirmReplacement({ to: 'Garcia' });
  await settle();
  unkept = null;
  written();
  await settle();
  assert.equal(open, 1);
  answer('cancel');
  release();
  await assert.rejects(pressedOn, isCancellation);
  assert.equal(listening, 0);
  open = 0;
  pressed = Promise.resolve();

  // An agent's question is on its card: taken back as well.
  unkept = work;
  const remove = setAgentReplacementAsk(() => (_text, signal) => awaitWithSignal(new Promise(() => {}), signal));
  try {
    const agents = guard.confirmReplacement({ to: 'Garcia' });
    await settle();
    unkept = null;
    written();
    await agents;
    assert.equal(listening, 0);
  } finally {
    remove();
  }
});

test('an agent\'s opening asks through its consent path, never the page dialog', async () => {
  const sentences = [];
  let allow = true;
  const remove = setAgentReplacementAsk(() => async text => {
    sentences.push(text);
    if (!allow) throw new ActionRefused('The person declined.', { code: 'action-declined' });
  });
  try {
    assert.throws(() => setAgentReplacementAsk(() => null), { code: 'replacement-ask-twice' });
    const guard = createUnkeptWorkGuard({
      ...KEPT_NEVER, unkept: () => ({ dataset: 'Pancreas', steps: 1, why: 'room', leftOut: [] }),
      ask: async () => assert.fail('the page dialog is not shown for an agent'),
      save: () => assert.fail('nothing is saved for an agent'),
    });
    await guard.confirmReplacement({ to: 'He' });
    assert.deepEqual(sentences.map(plainSentence), ['Opening "He" replaces the dataset shown. The step on "Pancreas" is not kept: this browser has no room left to keep it.']);
    allow = false;
    await assert.rejects(guard.confirmReplacement({ to: 'He' }), isCancellation);
  } finally {
    remove();
  }
});

test('leaving the page asks only while it would lose work', () => {
  let unkept = null;
  let waiting = [];
  let unnamed = false;
  const guard = createUnkeptWorkGuard({ ...KEPT_NEVER, unkeptIfLeft: () => unkept, waiting: () => waiting, unnamed: () => unnamed });
  const event = () => ({ prevented: false, returnValue: undefined, preventDefault() { this.prevented = true; } });
  const quiet = event();
  guard.onBeforeUnload(quiet);
  assert.equal(quiet.prevented, false);
  unkept = { dataset: null, steps: 3, why: 'off', leftOut: [] };
  const asking = event();
  guard.onBeforeUnload(asking);
  assert.equal(asking.prevented, true);
  assert.equal(asking.returnValue, '');
  // A computed result the browser's storage has not taken yet is work a reload loses.
  unkept = null;
  waiting = ['obsm/X_umap'];
  const waited = event();
  guard.onBeforeUnload(waited);
  assert.equal(waited.prevented, true);
  // So is one only this page names: nothing refers to it once the page is gone.
  waiting = [];
  unnamed = true;
  const named = event();
  guard.onBeforeUnload(named);
  assert.equal(named.prevented, true);
});

test('the dispatcher asks an agent with the kind replaces-unkept, only for an action that replaces the dataset', async () => {
  const OPEN = defineAction({
    type: 't.open', title: 'Open', summary: 'Opens a dataset.', group: 'T',
    params: { type: 'object', additionalProperties: false, properties: {} },
    reads: [], effect: 'dataset', confirm: 'large-download', confirmAt: 'handler', describe: () => 'open', code: () => 'open()',
  });
  const SET = defineAction({
    type: 't.set', title: 'Set', summary: 'Sets.', group: 'T',
    params: { type: 'object', additionalProperties: false, properties: {} },
    touches: ['filters'], reads: [], effect: 'state', describe: () => 'set', code: () => 'set()',
  });
  const dispatcher = createActionDispatcher({ catalog: createActionCatalog([OPEN, SET]) });
  const asked = [];
  // The change itself is allowed at its start; what is lost is asked of its own kind.
  dispatcher.setConfirmer(async ({ confirm, detail, stage }) => {
    if (stage === 'start') return true;
    asked.push([confirm, detail]);
    return false;
  });
  dispatcher.provide('t.open', async (_params, { confirmReplacing }) => { await confirmReplacing('The 2 steps are not kept.', takeBack.signal); });
  dispatcher.provide('t.set', async (_params, { confirmReplacing }) => { await confirmReplacing('x', takeBack.signal); });
  const takeBack = new AbortController();
  const AGENT = { origin: 'agent', agent: 'Claude' };
  await assert.rejects(dispatcher.dispatch('t.open', {}, AGENT), error => error.code === 'action-declined');
  assert.deepEqual(asked, [['replaces-unkept', 'The 2 steps are not kept.']]);
  await assert.rejects(dispatcher.dispatch('t.set', {}, AGENT), { code: 'action-dataset-effect-undeclared' });
  // The person's own opening is asked in the page, not here.
  await dispatcher.dispatch('t.open', {});
  assert.equal(asked.length, 1);
  // Taken back, the confirmer's question ends.
  dispatcher.setConfirmer(({ stage, signal }) => (stage === 'start' ? Promise.resolve(true) : awaitWithSignal(new Promise(() => {}), signal)));
  const asking = dispatcher.dispatch('t.open', {}, AGENT);
  await settle();
  takeBack.abort();
  await assert.rejects(asking, isCancellation);
});

test('a step that only arranged the page (layout alone) is no work to lose; any other step is', () => {
  const step = (id, parent, after) => [id, { id, parent, after }];
  const history = { steps: new Map([
    step('s0', null, { layout: 'h0', colors: 'h1' }),
    step('s1', 's0', { layout: 'h2' }),
    step('s2', 's1', { colors: 'h3' }),
    step('s3', 's2', { layout: 'h4', analysis: 'h5' }),
  ]) };
  assert.equal(workStepsOf(history), 2);
  assert.equal(workStepsOf(history, 3), 1, 'of those made from the third on');
  assert.equal(workStepsOf({ steps: new Map([step('s0', null, {}), step('s1', 's0', { layout: 'h' })]) }), 0);
});

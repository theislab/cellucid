/**
 * The history's actions that write it down or read it out
 * (`assets/js/app/history/persistence-actions.js`), dispatched as the State
 * panel, an agent, Python and R dispatch them: the methods (with Cellucid's
 * citation) and the pseudocode of what is shown or of a branch named, as the
 * panel copies them and its report says them, the saved states listed, Share
 * (a session file of what the parameters chose, downloaded) and Save (a
 * named saved state of this browser, with what it holds).
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import { validateAnnDataCatalog } from '../assets/js/data/sources/anndata-catalog.js';
import { createActionCatalog } from '../assets/js/app/actions/catalog.js';
import { ActionRefused, createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { createDomainRegistry } from '../assets/js/app/actions/domains.js';
import { ACTION_DEFINITIONS } from '../assets/js/app/actions/definitions/index.js';
import { createHistoryController } from '../assets/js/app/history/history.js';
import { providePersistenceActions } from '../assets/js/app/history/persistence-actions.js';
import { writeSharedHistory, writtenDown } from '../assets/js/app/session/share-scope.js';
import { historyView } from '../assets/js/app/ui/modules/state/history-source.js';
import { createHistorySharing } from '../assets/js/app/ui/modules/state/share.js';
import { readHistoryFile } from '../assets/js/app/session/history-file.js';
import { storageSilent } from '../assets/js/utils/indexed-db-open.js';
import { HEADER } from './helpers/history-records.mjs';
import { recordNotices } from './helpers/recorded-notices.mjs';

const CITATION = 'Inecik, K. (2026). Cellucid. Journal. https://doi.org/10.0/x';

async function page() {
  const domains = createDomainRegistry();
  // The parts the cells shown are read from, as their domains hold them.
  const shown = {
    colors: { by: 'cell_type' }, filters: { views: [[]] }, visibility: { views: [null] }, views: { focus: 0 }, 'field-overlays': { renamedFields: [], renamedCategories: [], deletedFields: [], userFields: [] },
  };
  for (const id of domains.missing()) {
    domains.provide(id, { capture: () => shown[id] ?? { id }, restore: value => { shown[id] = value; } });
  }
  const catalog = createActionCatalog(ACTION_DEFINITIONS);
  const dispatcher = createActionDispatcher({ catalog });
  let n = 0;
  const history = createHistoryController({
    dispatcher, domains, dataset: { id: 'demo', name: 'Demo', cellOrder: null },
    newHistoryId: () => `t-00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  });
  const downloads = [];
  const saves = [];
  const removed = [];
  const serializer = {
    writeShare: async ({ choice }) => {
      const whole = await history.readWhole();
      const { blob, shared } = await writeSharedHistory({
        snapshot: whole.snapshot, shown: whole.shown, valueOf: whole.valueOf, staleAt: whole.staleAt, choice, header: HEADER,
        catalog, version: '0.9.7', newHistoryId: () => 't-00000000-0000-4000-8000-0000000000ff', now: 1,
      });
      whole.release();
      return { blob, shared, written: writtenDown(shared, { history, whole }) };
    },
    writeStartingView: async ({ datasetId }) => {
      if (states.noStartingView !== null) throw states.noStartingView;
      return { blob: new Blob(['a starting view']), datasetId: datasetId ?? 'demo' };
    },
  };
  const marked = [];
  /** The saved states listed when a test says them, why they cannot be, and what a removal of one does. */
  const states = { current: null, unread: null, onRemove: null, noStartingView: null };
  const histories = {
    current: () => history,
    // What each file wrote down of the history (`dataset-history.js` `markSaved`).
    markSaved: written => marked.push(written),
    savedStates: {
      list: async () => (states.unread !== null ? Promise.reject(states.unread) : states.current) ?? [
        { id: 'a', kind: 'autosave', name: null, dataset: { id: 'demo', name: 'Demo' }, createdAt: 1, updatedAt: 2, steps: 3, histories: [{ id: 't', name: 'T', steps: 3 }], bytes: 10, openable: true, inFile: true, held: 'other-tab' },
        { id: 'b', kind: 'named', name: 'Other', dataset: { id: 'other', name: 'Other' }, createdAt: 1, updatedAt: 1, steps: 1, histories: [], bytes: 5, openable: false, inFile: false, held: 'none' },
      ],
      saveAs: async (name, { signal, ...options }) => { saves.push({ name, options, signal }); return { id: 's1', name: name ?? 'Demo now', content: options.content, bytes: 7, steps: 2 }; },
      // The dataset shown holds the cells of the first alone: the third has its id and other cells.
      isOfShown: async state => state.id === 'a',
      remove: async id => {
        if (states.onRemove !== null) return states.onRemove(id);
        removed.push(id);
        return { removed: 1, held: 0 };
      },
    },
  };
  const stop = providePersistenceActions({
    dispatcher, histories, serializer, datasetFacts: () => ({ name: 'Demo', id: 'demo', cells: 1000, genes: 5 }),
    citation: async () => CITATION, download: (blob, file) => downloads.push({ blob, file }), version: () => '0.9.7',
  });
  return { dispatcher, history, downloads, saves, removed, states, stop, shown, marked };
}

test('before the history starts each is refused as unavailable', async () => {
  const { dispatcher, history, stop } = await page();
  await assert.rejects(dispatcher.dispatch('history.methods', {}), error => error instanceof ActionRefused && error.code === 'history-not-started');
  stop();
  history.destroy();
});

test('methods and pseudocode name the history and the branch they are of, the methods naming Cellucid\'s citation', async () => {
  const { dispatcher, history, stop } = await page();
  await history.startHistory();
  const methods = (await dispatcher.dispatch('history.methods', {})).outcome;
  assert.deepEqual(methods.history, { id: history.active.id, name: history.active.name });
  assert.deepEqual(methods.branch, { id: 'b0', name: 'Main' });
  assert.match(methods.text, /Cellucid \(version 0\.9\.7\)/);
  assert.ok(methods.text.includes(CITATION.replace(/\.$/, '')), methods.text);
  const pseudocode = (await dispatcher.dispatch('history.pseudocode', { branch: 'main' })).outcome;
  assert.equal(pseudocode.branch.id, 'b0');
  assert.match(pseudocode.text, /^# Cellucid 0\.9\.7/);
  await assert.rejects(dispatcher.dispatch('history.methods', { branch: 'Nowhere' }), { code: 'no-such-branch' });
  // A history of another dataset is not among these: what opens it is said.
  await assert.rejects(dispatcher.dispatch('history.methods', { history: 't-c096445e-11a4-4142-8fdb-d6f00a11fe2a' }),
    error => error.code === 'no-such-history' && error.message.includes(`"${history.active.name}"`) && error.message.includes('history_saved_open'));
  stop();
  history.destroy();
});

test('the methods and the pseudocode tell the steps shown: none undone, and the branch shown when none is named', async () => {
  const { dispatcher, history, shown, stop } = await page();
  dispatcher.provide('color.by', params => { shown.colors = { by: params.field?.key ?? null }; });
  await history.startHistory();
  for (const key of ['leiden', 'donor', 'sample']) await dispatcher.dispatch('color.by', { field: { source: 'obs', key } });
  const told = async (type, params = {}) => (await dispatcher.dispatch(type, params)).outcome;
  const colored = text => [...text.matchAll(/color_by\("(\w+)"/g)].map(([, key]) => key);

  assert.equal((await told('history.methods')).to, 's3');
  await history.undo();
  await history.undo();
  // Undone, two steps are still on the branch's path; neither text says they were done.
  const undone = await told('history.pseudocode');
  assert.deepEqual([undone.branch.name, undone.to, colored(undone.text)], ['Main', 's1', ['leiden']]);
  assert.match(undone.text, /branch "Main" up to step 1: 1 step\n/);
  const main = await told('history.pseudocode', { branch: 'Main' });
  assert.deepEqual([main.to, colored(main.text)], ['s3', ['leiden', 'donor', 'sample']], 'a branch named is told to its tip');
  assert.match((await told('history.methods')).text, /\b1 further step only changed what is shown /);

  // The next step starts a branch: it is the one shown.
  await dispatcher.dispatch('color.by', { field: { source: 'obs', key: 'batch' } });
  const forked = await told('history.pseudocode');
  assert.deepEqual([forked.branch.id === 'b0', forked.to, colored(forked.text)], [false, 's4', ['leiden', 'batch']]);
  assert.equal((await told('history.methods')).branch.id, forked.branch.id);
  stop();
  history.destroy();
});

test('the panel\'s copies, its report and the two reads say what is shown: no undone step, no other branch; a branch named to its tip', async context => {
  const { dispatcher, history, stop, shown } = await page();
  // A step the methods text lists, not one it counts with the camera: a category hidden.
  dispatcher.provide('filter.category.visibility', ({ field, categories }) => { shown.filters = { views: [[{ field, hidden: categories }]] }; });
  const hide = async key => (await dispatcher.dispatch('filter.category.visibility', { field: { source: 'obs', key }, categories: ['T'], visible: false })).step.id;
  await history.startHistory();
  const first = await hide('clusters');
  await hide('S_score');
  await hide('phase');
  let copied = null;
  recordNotices({ error(message) { throw new Error(`unexpected notification: ${message}`); } });
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async text => { copied = text; } } } });
  context.after(() => { Object.defineProperty(globalThis, 'navigator', before); });
  const sharing = createHistorySharing({
    ownerDocument: { querySelector: () => ({ getAttribute: () => '0.9.7' }) }, history: () => history, view: () => historyView(history), jump: async () => {},
    datasetFacts: () => ({ name: 'Demo', id: 'demo', cells: 1000, genes: 5 }), citation: async () => CITATION, pictures: null, reportDom: null, run: task => task(),
    script: async params => (await dispatcher.dispatch('history.script', params)).outcome, download: (blob, file) => saved.push({ blob, file }),
  });
  const saved = [];
  /** The fields each text names, in order. */
  const named = text => ['clusters', 'S_score', 'phase', 'coarse'].filter(key => text.includes(key));
  const read = async (type, params = {}) => (await dispatcher.dispatch(type, params)).outcome;
  const texts = async () => {
    copied = null;
    await sharing.copyPseudocode();
    const pseudocode = copied;
    copied = null;
    await sharing.copyMethods();
    const methods = copied;
    const { html } = await sharing.report({ pictures: 'none' });
    assert.ok(methods.includes(CITATION.replace(/\.$/, '')) && html.includes('Inecik, K. (2026)'), 'the methods name how Cellucid is cited, copied and in the report');
    copied = null;
    await sharing.copyScript();
    const script = copied;
    await sharing.copyScript(null, { save: true });
    assert.equal(await saved.at(-1).blob.text(), script);
    assert.equal((await read('history.script')).text, script);
    assert.equal((await read('history.pseudocode')).text, pseudocode);
    assert.equal((await read('history.methods')).text, methods);
    return [pseudocode, methods, html, script].map(named);
  };
  assert.deepEqual(await texts(), Array(4).fill(['clusters', 'S_score', 'phase']));
  await dispatcher.dispatch('history.undo', {});
  assert.deepEqual(await texts(), Array(4).fill(['clusters', 'S_score']), 'the undone step is in none');
  // Another branch from the first step, shown: main's steps are in none.
  await dispatcher.dispatch('history.branch.create', { step: first, name: 'Second look' });
  await hide('coarse');
  assert.deepEqual(await texts(), Array(4).fill(['clusters', 'coarse']));
  assert.deepEqual((await read('history.methods')).branch.name, 'Second look');
  // The file is named by the dataset, and by the branch where it is not the main one; the script opens the file it is told of.
  assert.deepEqual([saved[0].file, saved.at(-1).file], ['Demo script.py', 'Demo Second look script.py']);
  assert.match((await read('history.script', { file: 'atlas.zarr' })).text, /^FILE = "atlas\.zarr"[^]*read_zarr\(FILE\)/m);
  // A branch named is covered to its tip, shown or not: a branch's own menu, and the reads.
  await sharing.copyPseudocode('b0');
  assert.deepEqual(named(copied), ['clusters', 'S_score', 'phase']);
  const main = await read('history.methods', { branch: 'main' });
  assert.deepEqual([main.branch.name, named(main.text)], ['Main', ['clusters', 'S_score', 'phase']]);
  sharing.destroy();
  stop();
  history.destroy();
});

test('the saved states listed, each saying whether it is of the dataset shown', async () => {
  const { dispatcher, history, stop } = await page();
  await history.startHistory();
  const { saved } = (await dispatcher.dispatch('history.saved.list', {})).outcome;
  assert.deepEqual(saved.map(state => [state.id, state.this_dataset, state.openable, state.in_file]), [['a', true, true, true], ['b', false, false, false]]);
  stop();
  history.destroy();
});

test('a saved state deleted by its id, through the one way saved states are removed; an unknown id names the ids there are', async () => {
  const { dispatcher, history, removed, states, stop } = await page();
  await history.startHistory();
  const deleted = (await dispatcher.dispatch('history.saved.delete', { saved: 'b' })).outcome;
  assert.deepEqual(deleted, { saved: 'b', name: 'Other', dataset: 'Other', steps: 1 });
  assert.deepEqual(removed, ['b']);
  await assert.rejects(
    dispatcher.dispatch('history.saved.delete', { saved: 'zz' }),
    error => error.code === 'no-such-saved-state' && error.message.includes('"a"'),
  );
  // Asked for by its name, it is answered with its id.
  await assert.rejects(
    dispatcher.dispatch('history.saved.delete', { saved: 'other' }),
    error => error.code === 'no-such-saved-state' && error.message.includes('"other" is "b"'),
  );
  assert.deepEqual(removed, ['b'], 'nothing removed for an unknown id');
  // One another open tab writes stays until that tab closes.
  await assert.rejects(
    dispatcher.dispatch('history.saved.delete', { saved: 'a' }),
    error => error instanceof ActionRefused && error.code === 'saved-state-in-use',
  );
  assert.deepEqual(removed, ['b'], 'nothing removed of a saved state in use');
  // One free when it was listed and not removed after: taken by a tab since, refused by the browser, or gone already.
  const free = { id: 'c', kind: 'named', name: 'C', dataset: { id: 'demo', name: 'Demo' }, steps: 2, histories: [], held: 'none' };
  for (const [left, code] of [[[{ ...free, held: 'other-tab' }], 'saved-state-in-use'], [[free], 'saved-state-not-removed'], [[], null]]) {
    states.current = [free];
    states.onRemove = () => { states.current = left; return { removed: 0, held: left[0]?.held === 'other-tab' ? 1 : 0 }; };
    const deleting = dispatcher.dispatch('history.saved.delete', { saved: 'c' });
    if (code === null) assert.equal((await deleting).outcome.saved, 'c');
    else await assert.rejects(deleting, error => error instanceof ActionRefused && error.code === code);
  }
  stop();
  history.destroy();
});

test('saved states that cannot be read are refused with why, never listed as none', async () => {
  const { dispatcher, history, states, stop } = await page();
  await history.startHistory();
  states.unread = storageSilent('cellucid-history');
  for (const [type, params] of [['history.saved.list', {}], ['history.saved.delete', { saved: 'b' }]]) {
    await assert.rejects(dispatcher.dispatch(type, params), error => error instanceof ActionRefused && error.code === 'saved-states-unread' && error.message.includes(states.unread.message), type);
  }
  stop();
  history.destroy();
});

test('Share writes the starting view of one\'s own catalog, and answers the entry its datasets.json takes', async () => {
  const { dispatcher, history, downloads, states, stop, marked } = await page();
  await history.startHistory();
  const sha256 = createHash('sha256').update('a starting view').digest('hex');
  const shared = (await dispatcher.dispatch('history.share', { content: 'starting-view' })).outcome;
  assert.deepEqual(shared, {
    file: 'demo.cellucid-session', bytes: 15, content: 'starting-view', histories: [], steps: 0,
    catalog_entry: { id: 'demo', session: { path: 'demo.cellucid-session', bytes: 15, sha256 } },
  });
  const named = (await dispatcher.dispatch('history.share', { content: 'starting-view', dataset_id: 'islets', file: 'first look.cellucid-session' })).outcome;
  assert.deepEqual(named.catalog_entry, { id: 'islets', session: { path: 'first%20look.cellucid-session', bytes: 15, sha256 } });
  assert.deepEqual(downloads.map(({ file }) => file), ['demo.cellucid-session', 'first look.cellucid-session']);
  // The catalog reads the entry as it is given.
  const catalog = validateAnnDataCatalog({ schema: 2, default: 'islets', datasets: [{ id: 'islets', path: 'islets.h5ad', session: named.catalog_entry.session }] }, 'https://lab.example/atlases/', 'link');
  assert.equal(catalog.datasets[0].session.url, 'https://lab.example/atlases/first%20look.cellucid-session');
  // A catalog names it with the ending of a session file, which a name without it gets as any session file's does.
  assert.equal((await dispatcher.dispatch('history.share', { content: 'starting-view', file: 'islets' })).outcome.catalog_entry.session.path, 'islets.cellucid-session');
  // A view no catalog could open on is the action's refusal, as an agent and a notebook are told it.
  states.noStartingView = Object.assign(new Error('It has highlights.'), { code: 'starting-view-made-content' });
  await assert.rejects(dispatcher.dispatch('history.share', { content: 'starting-view' }), error => error instanceof ActionRefused && error.code === 'starting-view-made-content');
  assert.equal(downloads.length, 3, 'nothing written for it');
  assert.deepEqual(marked, [], 'it holds no step: the history is as unkept as before');
  stop();
  history.destroy();
});

test('Share writes what its parameters chose and downloads it; Save keeps it in this browser', async () => {
  const { dispatcher, history, downloads, saves, stop, marked } = await page();
  await history.startHistory();
  const shared = (await dispatcher.dispatch('history.share', { content: 'state', file: 'mine.cellucid-session' })).outcome;
  assert.equal(shared.content, 'state');
  assert.equal(shared.file, 'mine.cellucid-session');
  assert.equal(shared.steps, 1);
  assert.equal(downloads[0].file, 'mine.cellucid-session');
  assert.equal(downloads[0].blob.size, shared.bytes);
  assert.deepEqual(marked, [null], 'a state written down leaves the history unkept');
  const read = await readHistoryFile(downloads[0].blob);
  assert.equal(read.manifest.scope.content, 'state');
  assert.equal(read.manifest.scope.times, 'none');
  const whole = (await dispatcher.dispatch('history.share', { include: [{ history: history.active.name, branches: ['Main'] }] })).outcome;
  assert.equal(whole.content, 'history');
  assert.equal(downloads[1].file, 'Demo.cellucid-session');
  // Only the whole history written down marks it kept; a state alone leaves its steps unkept.
  assert.deepEqual(marked.slice(1), [{ history, savePoint: history.savePoint, leftOut: [] }]);
  assert.deepEqual(whole.histories, [{ id: history.active.id, name: history.active.name }]);
  // A name without the ending gets it (a file dropped on the page is known by it), and the answer is the name saved.
  const named = (await dispatcher.dispatch('history.share', { content: 'state', file: 'T cells a/b' })).outcome;
  assert.deepEqual([named.file, downloads[2].file], ['T cells a_b.cellucid-session', 'T cells a_b.cellucid-session']);
  const kept = (await dispatcher.dispatch('history.save', { name: 'Before reclustering', content: 'steps' })).outcome;
  assert.deepEqual(kept, { saved: 's1', name: 'Before reclustering', content: 'steps', bytes: 7, steps: 2 });
  await dispatcher.dispatch('history.save', {});
  assert.deepEqual(saves.map(({ name, options }) => ({ name, options })), [
    { name: 'Before reclustering', options: { content: 'steps', results: 'recompute' } },
    { name: null, options: { content: 'history', results: 'include' } },
  ]);
  // What stops the action stops the save.
  assert.ok(saves.every(({ signal }) => signal instanceof AbortSignal), 'each save is given its action\'s signal');
  stop();
  history.destroy();
});

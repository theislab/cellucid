/**
 * The history kept in this browser (`assets/js/app/history/autosave.js`,
 * `autosave-store.js`, `dataset-history.js`):
 *
 * - a write costs what changed: a step writes its records and the history's
 *   own, never the history again; a delete writes what it changed and
 *   removes what it removed; a message writes one record; a history loaded
 *   beside writes itself;
 * - cell sets are kept in the cell-set encoding, sub-values once (parts);
 * - a history is kept, and offered again, once it holds anything of the
 *   person's (a conversation without a step included), a paused draft too;
 *   offered on the same cells with other data, the offer says which fields
 *   its state uses differ (other categories, or not there); one kept on other
 *   cells, which may have the same dataset id, is not offered;
 * - the cells each computed result ran on are kept with it, for as long as a step names it;
 * - neither the offer nor a write waits for a read of the dataset;
 * - one page writes a saved state: two tabs continuing one can never mix
 *   their steps (Web Locks first, the store's writer check always), in a
 *   deterministic order of events;
 * - a full browser gives up what Cellucid keeps only to spare later work before it stops keeping the history;
 * - an autosave out of room tries again at the next change, and at once when saved states are removed; a write
 *   that fails for another reason is told, and the next change writes again, or a store that gave no answer once
 *   it does;
 * - what is read back is exactly what was kept.
 *
 * The IndexedDB database is a stand-in with the same transaction interface
 * (`tests/helpers/memory-history-database.mjs`); the browser specs run the
 * real one in three engines.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { createHistoryStore, SAVED_STATE_SCHEMA } from '../assets/js/app/history/autosave-store.js';
import { keptCatalog } from '../assets/js/data/kept/catalog.js';
import { holdShared, onAskedFor } from '../assets/js/data/kept/locks.js';
import { opfsOnDisk } from './helpers/opfs-on-disk.mjs';
import {
  createAutosave, keepAsSavedState, keepsContent, listSavedStates, markInFile, onSavedStatesChange, onlyHere, openSavedState, readSavedStates, removeSavedStates,
  renameSavedState, savedStateLockName,
} from '../assets/js/app/history/autosave.js';
import { HEADER, computedOn, recordsHistory, user } from './helpers/history-records.mjs';
import { STORE_NAMES, manualSchedule, memoryDatabase, recorder, sharedLocks } from './helpers/memory-history-database.mjs';
import { FakeKeyRange, createFakeIndexedDB } from './helpers/fake-indexeddb.mjs';
import { indexedDbDatabase } from '../assets/js/utils/indexed-db-database.js';
import { STORAGE_BLOCKED, STORAGE_SILENT } from '../assets/js/utils/indexed-db-open.js';
import { BaseAnnDataAdapter } from '../assets/js/data/base-anndata-adapter.js';
import { describeRequiredFieldChanges, describeRequiredFields } from '../assets/js/app/session/session-context.js';
import { array, categorical, minimalAnnData, openReader } from './helpers/anndata-store.mjs';
import { until } from './helpers/until.mjs';
import { onVirtualTime, settle } from './helpers/virtual-time.mjs';

function clock() {
  let t = 1_700_000_000_000;
  return () => (t += 1000);
}

async function tab({
  database, locks = sharedLocks(), history = null, dataset = { id: 'demo', name: 'Demo' }, enabled = () => true, onQuotaExceeded = () => {}, onWriteFailed = () => {},
  header = HEADER, describeFields = null, scopeCells = () => null, now = clock(),
} = {}) {
  const store = createHistoryStore(database);
  const writes = manualSchedule();
  const live = history ?? await recordsHistory();
  const autosave = createAutosave({
    history: live, dataset, store, enabled, onQuotaExceeded, onWriteFailed,
    header: typeof header === 'function' ? header : async () => header, describeFields, scopeCells, schedule: writes.schedule, now, locks,
  });
  await writes.run();
  return { history: live, store, autosave, writes, locks };
}

/** The records one transaction wrote, by store. */
function lastWrite(database) {
  const writes = database.log[database.log.length - 1];
  const out = {};
  for (const [name, key] of writes) (out[name] ??= []).push(key);
  return out;
}

/** What a saved state holds, as the history would load it (every value joined). */
async function readBack(store, id) {
  const source = await openSavedState(id, store);
  const eager = await source.readEager();
  const rest = await source.readRest();
  return { source, history: eager.history, values: new Map([...eager.values, ...rest.values]) };
}

test('a history that only opened is not kept; a step, a note or a conversation is', async () => {
  const database = memoryDatabase();
  const page = await tab({ database });
  assert.equal(keepsContent(page.history.histories()), false);
  assert.equal(page.autosave.entryId, null, 'nothing written for a history that only opened');
  page.history.note('Why this dataset');
  await page.writes.run();
  assert.notEqual(page.autosave.entryId, null);
  const [state] = await listSavedStates(page.store);
  assert.equal(state.steps, 0);
});

test('a conversation that made no step is kept and offered to continue', async () => {
  const database = memoryDatabase();
  const before = await tab({ database });
  before.history.chat('c1', [{ role: 'user', text: 'What is in this dataset?' }, { role: 'assistant', parts: [{ type: 'text', text: '1000 cells' }] }]);
  await before.writes.run();
  const [state] = await listSavedStates(before.store);
  assert.equal(state.chats, 1);
  assert.equal(state.steps, 0);

  const after = await tab({ database });
  const notifications = recorder();
  let continued = null;
  assert.equal(await after.autosave.offerContinue({ notifications, onContinue: saved => { continued = saved; } }), state.id);
  assert.match(notifications.shown[0].message, /Continue where you left off\? .*1 conversation/);
  notifications.shown[0].action.run();
  assert.equal(continued.id, state.id);
  const { history } = await readBack(after.store, state.id);
  assert.deepEqual(history.histories[0].chats, before.history.snapshot().histories[0].chats);
});

test('the offer to continue goes with the saved state it offers, and stays while another is removed', async () => {
  const database = memoryDatabase();
  const before = await tab({ database });
  await before.history.step({ colors: { by: 'clusters' } });
  await before.writes.run();
  await before.autosave.retire();
  const other = await tab({ database });
  await other.history.step({ colors: { by: 'clusters' } });
  await other.writes.run();
  await other.autosave.retire();

  const after = await tab({ database });
  const notifications = recorder();
  // Either is the latest: both were kept at one moment of the test's clock.
  const offered = await after.autosave.offerContinue({ notifications, onContinue: () => {} });
  const [another, ...none] = [before, other].map(each => each.autosave.entryId).filter(id => id !== offered);
  assert.deepEqual(none, []);
  assert.deepEqual(await removeSavedStates([another], after.store), { removed: 1, held: 0 });
  await settle();
  assert.deepEqual(notifications.dismissed, []);
  assert.deepEqual(await removeSavedStates([offered], after.store), { removed: 1, held: 0 });
  await settle();
  assert.equal(notifications.dismissed.length, 1, 'nothing is left to continue');
});

test('another object of the same dataset id and cells is offered the history as kept on other data, naming the fields its state uses that differ', async () => {
  // An in-memory object keeps its default id when it is re-clustered: the id finds the autosave, the fields tell the data apart.
  const header = { ...HEADER, requires: { obs: ['clusters', 'score'], var: ['Gcg'] } };
  async function object(obs, genes) {
    const { reader } = await openReader(minimalAnnData({ nObs: 3, genes, obs }));
    const adapter = new BaseAnnDataAdapter(reader);
    adapter._obsFieldsMetadata = Object.entries(obs).map(([key, column]) => (
      { key, obsm: null, kind: column.attrs?.['encoding-type'] === 'categorical' ? 'category' : 'continuous' }
    ));
    const state = { obsData: { fields: Object.keys(obs).map(key => ({ key })) }, varData: { fields: genes.map(key => ({ key })) }, openFeatures: async () => {} };
    const reads = [];
    return {
      describeFields: requires => {
        reads.push(describeRequiredFields(state, adapter, requires));
        return reads.at(-1);
      },
      /** The reads asked for so far have answered, and what follows from them has run. */
      answered: async () => { await Promise.all(reads); await settle(); },
    };
  }
  const clusters = labels => categorical(new Int8Array([0, 1, 0]), labels);
  const score = array(new Float32Array([0.5, 1, 2]));
  const database = memoryDatabase();
  const kept = await object({ clusters: clusters(['Ductal', 'Alpha']), score }, ['Gcg', 'Ins1']);
  const first = await tab({ database, header, describeFields: kept.describeFields });
  await first.history.step({ colors: { by: 'clusters' } });
  await first.writes.run();
  // Its fields are read beside the write, and its record is written again with them.
  await kept.answered();
  await first.writes.run();

  const offerOn = async data => {
    const notifications = recorder();
    const page = await tab({ database, header, describeFields: data.describeFields });
    assert.equal(await page.autosave.offerContinue({ notifications, onContinue: () => {} }), first.autosave.entryId);
    assert.equal(notifications.shown.length, 1);
    await data.answered();
    return notifications.shown[0].message;
  };
  assert.match(
    await offerOn(await object({ clusters: clusters(['Ductal', 'Alpha']), score }, ['Gcg', 'Ins1'])),
    /^Continue where you left off\? Kept in this browser from .+ on this dataset: 1 step\.$/,
  );
  assert.match(
    await offerOn(await object({ clusters: clusters(['0', '1']) }, ['Ins1'])),
    /^Continue where you left off\? Kept in this browser from .+: 1 step\. It was kept on other data: the field "clusters" has other categories here; the field "score" is not here; the gene "Gcg" is not here\.$/,
  );
  // Opened to go on with its work, the same data does so with no question; other data is asked about.
  const goneOn = async data => {
    const continued = [];
    const page = await tab({ database, header, describeFields: data.describeFields });
    return [await page.autosave.goOn({ onContinue: saved => continued.push(saved.id) }), continued];
  };
  assert.deepEqual(await goneOn(await object({ clusters: clusters(['Ductal', 'Alpha']), score }, ['Gcg', 'Ins1'])), [true, [first.autosave.entryId]]);
  assert.deepEqual(await goneOn(await object({ clusters: clusters(['0', '1']) }, ['Ins1'])), [false, []]);
  // Shown before the dataset answers, saying neither; answered by the person meanwhile, it is left alone.
  let answer;
  const notifications = recorder();
  const waiting = await tab({ database, header, describeFields: () => new Promise(resolve => { answer = resolve; }) });
  void waiting.autosave.offerContinue({ notifications, onContinue: () => {} });
  await settle();
  const early = /^Continue where you left off\? Kept in this browser from [^:]+(:\d+)+[^:]*: 1 step\.$/;
  assert.match(notifications.shown[0].message, early);
  notifications.dismiss('n1');
  answer({ obs: [], var: [] });
  await settle();
  assert.match(notifications.shown[0].message, early);
  // Fields that cannot be read keep the history all the same; its offer then says nothing of them.
  const other = memoryDatabase();
  const unread = await tab({ database: other, header, describeFields: async () => { throw new Error('read failed'); } });
  await unread.history.step({ colors: { by: 'clusters' } });
  await unread.writes.run();
  assert.equal((await listSavedStates(unread.store)).length, 1);
  const again = recorder();
  const reclustered = await object({ clusters: clusters(['0', '1']) }, ['Ins1']);
  const later = await tab({ database: other, header, describeFields: reclustered.describeFields });
  await later.autosave.offerContinue({ notifications: again, onContinue: () => {} });
  await reclustered.answered();
  assert.match(again.shown[0].message, early);
});

test('a saved state is offered by its cells: not one kept on other cells of the same dataset id, but one of this dataset opened another way', async () => {
  const of = change => ({ ...HEADER, requires: { obs: [], var: [] }, datasetFingerprint: { ...HEADER.datasetFingerprint, ...change } });
  const { cellOrder } = HEADER.datasetFingerprint;
  const describeFields = async () => ({ obs: [], var: [] });
  const database = memoryDatabase();
  // One browser's tabs tell one time: the latest is the one written last.
  const now = clock();
  const kept = await tab({ database, header: of({}), describeFields, now });
  await kept.history.step({ colors: { by: 'cell_type' } });
  await kept.writes.run();
  await settle();
  await kept.writes.run();
  const said = [];
  const replayed = [];
  let replays = false;
  const offered = async (header, dataset = undefined) => {
    const notifications = recorder();
    const page = await tab({ database, header, describeFields, dataset });
    const id = await page.autosave.offerContinue({ notifications, onContinue: () => {}, onReplay: replays ? saved => replayed.push(saved.id) : null });
    await settle();
    for (const card of notifications.shown.filter(({ action }) => action.label === 'Replay its steps')) {
      said.push(/^Your work kept here from .+ \(1 step\) was on other cells than Demo has now: (.+)\. Its steps can be replayed on it, without those that name single cells\.$/.exec(card.message)?.[1]);
      card.action.run();
    }
    return [id, notifications.shown.map(card => /on Demo, which has the same cells(?=:)/.exec(card.message)?.[0] ?? card.message.includes('on this dataset'))];
  };
  /** Going on with no question: whether nothing is left to ask, and what was continued. */
  const goneOn = async (header, dataset = undefined) => {
    const continued = [];
    const page = await tab({ database, header, describeFields, dataset });
    return [await page.autosave.goOn({ onContinue: saved => continued.push(saved.id) }), continued];
  };
  const { entryId } = kept.autosave;
  // A subset of the file; as many other cells, or the same in another order; the same cells in another view of them; no header to compare.
  assert.deepEqual(await offered(of({ cellCount: 500 })), [null, []]);
  assert.deepEqual(await offered(of({ cellOrder: { ...cellOrder, digest: 'fedcba9876543210' } })), [null, []]);
  assert.deepEqual(await offered(of({ cellOrder: { ...cellOrder, embedding: { key: 'X_tsne', columns: [0, 1] } } })), [entryId, [false]]);
  assert.deepEqual(await offered(async () => { throw new Error('The dataset was closed.'); }), [entryId, [false]]);
  assert.deepEqual(await offered(of({})), [entryId, [true]]);
  // The same file from another address: offered where the cells and the genes say so, never where they do not tell.
  const elsewhere = { id: 'url:https%3A%2F%2Fexample.org%2Fdemo.h5ad', name: 'Demo' };
  const { varCount } = HEADER.datasetFingerprint;
  assert.deepEqual(await offered(of({ datasetId: elsewhere.id }), elsewhere), [entryId, [true]]);
  assert.deepEqual(await offered(of({ datasetId: elsewhere.id }), { ...elsewhere, name: 'Demo, logged' }), [entryId, ['on Demo, which has the same cells']]);
  assert.deepEqual(await offered(of({ datasetId: elsewhere.id, varCount: varCount + 1 }), elsewhere), [null, []]);
  assert.deepEqual(await offered(of({ datasetId: elsewhere.id, cellOrder: { ...cellOrder, embedding: { key: 'X_tsne', columns: [0, 1] } } }), elsewhere), [null, []]);
  assert.deepEqual(await offered(async () => { throw new Error('The dataset was closed.'); }, elsewhere), [null, []]);

  // Opened to go on with its work: at once where it is its own on these cells, from another address too; else it is asked.
  assert.deepEqual(await goneOn(of({})), [true, [entryId]]);
  assert.deepEqual(await goneOn(of({ datasetId: elsewhere.id }), elsewhere), [true, [entryId]]);
  assert.deepEqual(await goneOn(of({ datasetId: elsewhere.id }), { ...elsewhere, name: 'Demo, logged' }), [false, []]);
  assert.deepEqual(await goneOn(of({ cellCount: 500 })), [false, []]);
  assert.deepEqual(await goneOn(of({ datasetId: elsewhere.id, varCount: varCount + 1 }), elsewhere), [true, []], 'nothing of it is kept');

  // Under the dataset's id and on other cells, where the page can replay: said with what differs, and its steps are offered here.
  replays = true;
  assert.deepEqual(await offered(of({ cellCount: 500 })), [entryId, [false]]);
  assert.deepEqual(await offered(of({ cellOrder: { ...cellOrder, digest: 'fedcba9876543210' } })), [entryId, [false]]);
  assert.deepEqual([said, replayed], [['there are 1,000 cells there and 500 here', 'the map differs (X_umap)'], [entryId, entryId]]);
  assert.deepEqual(await offered(of({ datasetId: elsewhere.id, cellCount: 500 }), elsewhere), [null, []], 'of another dataset');
  replays = false;
  // Unanswered, it goes with the dataset it was made on, as the offer to continue does.
  for (const header of [of({}), of({ cellCount: 500 })]) {
    const notifications = recorder();
    const page = await tab({ database, header, describeFields });
    assert.equal(await page.autosave.offerContinue({ notifications, onContinue: () => {}, onReplay: () => {} }), entryId);
    assert.deepEqual([notifications.shown.length, notifications.dismissed], [1, []]);
    await page.autosave.retire();
    assert.equal(notifications.dismissed.length, 1);
  }

  // The latest of these cells is the one offered, whatever was kept later on others.
  const subset = await tab({ database, header: of({ cellCount: 500 }), describeFields, now });
  await subset.history.step({ colors: { by: 'batch' } });
  await subset.writes.run();
  assert.deepEqual(await offered(of({})), [entryId, [true]]);
  assert.deepEqual((await offered(of({ cellCount: 500 })))[0], subset.autosave.entryId);

  // And its own before what was kept later on another file of the same cells, which one with none of its own is offered.
  const logged = { id: 'h5ad_logged_1', name: 'Logged' };
  const other = await tab({ database, header: of({ datasetId: logged.id }), describeFields, dataset: logged, now });
  await other.history.step({ colors: { by: 'batch' } });
  await other.writes.run();
  assert.deepEqual((await offered(of({})))[0], entryId);
  assert.deepEqual((await offered(of({ datasetId: elsewhere.id }), elsewhere))[0], entryId);
  assert.deepEqual((await offered(of({ datasetId: 'h5ad_scaled_1' }), { id: 'h5ad_scaled_1', name: 'Scaled' }))[0], other.autosave.entryId);
});

test('a list of categories read only for the open cells is compared with the whole one by how many it has', async () => {
  // A very large dictionary is read whole or in part by how many cells are open: the same column answers both ways.
  const requires = { obs: ['barcode'], var: [] };
  const state = { obsData: { fields: [{ key: 'barcode' }] }, varData: { fields: [] } };
  const held = dictionary => describeRequiredFields(state, { getObsFieldDictionary: async () => dictionary }, requires);
  const whole = await held({ categories: ['a', 'b', 'c'] });
  const part = await held({ categoryCount: 3 });
  assert.deepEqual(describeRequiredFieldChanges(whole, part), []);
  assert.deepEqual(describeRequiredFieldChanges(part, whole), []);
  const changed = ['the field "barcode" has other categories here'];
  assert.deepEqual(describeRequiredFieldChanges(whole, await held({ categoryCount: 4 })), changed);
  assert.deepEqual(describeRequiredFieldChanges(whole, await held({ categories: ['a', 'b', 'd'] })), changed);
  assert.deepEqual(describeRequiredFieldChanges(whole, await held(null)), changed);
});

test('a step is written though the dataset does not answer what is asked of it, and what it answers later is written then', async () => {
  const database = memoryDatabase();
  let answer = null;
  let header = async () => ({ ...HEADER, requires: { obs: ['clusters'], var: [] } });
  const page = await tab({ database, header: () => header(), describeFields: () => new Promise(resolve => { answer = resolve; }) });
  await page.history.step({ colors: { by: 'clusters' } });
  await page.writes.run();
  const entry = () => database.stores.get('entries').get(JSON.stringify(page.autosave.entryId));
  assert.equal(entry().stepCount, 1);
  assert.equal(entry().fields, null, 'not known yet');
  const clusters = ['clusters', { count: 2, digest: '0123456789abcdef' }];
  answer({ obs: [clusters], var: [] });
  await settle();
  await page.writes.run();
  assert.deepEqual(entry().fields, { obs: [clusters], var: [] });
  // The next header does not come (cells being opened): the steps are written with the one known, and of the fields known.
  let take;
  header = () => new Promise(resolve => { take = () => resolve({ ...HEADER, requires: { obs: ['score'], var: ['Gcg'] } }); });
  await page.history.step({ colors: { by: 'score' } });
  await page.writes.run();
  await page.history.step({ colors: { by: 'Gcg' } });
  await page.writes.run();
  assert.equal(entry().stepCount, 3);
  assert.deepEqual(entry().header.requires, { obs: ['clusters'], var: [] });
  const before = database.log.length;
  take();
  await settle();
  await page.writes.run();
  assert.deepEqual(entry().header.requires, { obs: ['score'], var: ['Gcg'] });
  assert.deepEqual(entry().fields, { obs: [], var: [] }, 'nothing said of fields not read yet');
  assert.deepEqual(database.log.slice(before).flat().map(([name]) => name), ['entries'], 'the saved state\'s record alone');
  // Another dataset is opened while that read still waits: what is left is written all the same.
  await page.history.step({ colors: { by: 'last' } });
  await page.autosave.retire();
  assert.equal(entry().stepCount, 4);
});

test('a write costs what changed: a step writes its own records, never the history again', async () => {
  const database = memoryDatabase();
  const page = await tab({ database });
  for (let i = 1; i <= 30; i++) {
    await page.history.step({ colors: { by: `field ${i}` } });
    await page.writes.run();
  }
  const written = lastWrite(database);
  // The step and its parent, the history's own record, the new value, the saved state's record.
  assert.equal(written.steps.length, 2);
  assert.equal(written.histories.length, 1);
  assert.equal(written.values.length, 1);
  assert.equal(written.entries.length, 1);
  assert.equal(written.arrays, undefined, 'arrays already kept are not written again');
  const { history, values } = await readBack(page.store, page.autosave.entryId);
  assert.deepEqual(history, page.history.snapshot());
  assert.equal(values.size, new Set(page.history.snapshot().histories[0].steps.flatMap(step => [...Object.values(step.before), ...Object.values(step.after)])).size);
});

test('a history loaded beside writes what it brought, never the history again', async () => {
  const database = memoryDatabase();
  const page = await tab({ database });
  for (let i = 1; i <= 30; i++) await page.history.step({ colors: { by: `field ${i}` } });
  await page.writes.run();
  const own = page.autosave.entryId;
  const shared = await recordsHistory({ histories: 2 });
  const [, other] = shared.histories();
  await shared.step({ colors: { by: 'shared' } }, { tree: other });
  const brought = shared.snapshot().histories[1];
  const values = new Map(brought.steps.flatMap(step => Object.values(step.after)).map(hash => [hash, shared.pool.get(hash)]));
  await page.history.importHistories([brought], { values });
  await page.writes.run();
  const written = lastWrite(database);
  assert.equal(page.autosave.entryId, own, 'the page goes on writing its saved state');
  assert.equal(written.steps.length, brought.steps.length, 'the steps it brought, and no other');
  assert.equal(written.histories.length, 1);
  assert.equal(written.entries.length, 1);
  const { history } = await readBack(page.store, own);
  assert.deepEqual(history, page.history.snapshot());
});

test('a deleted step is removed and what the delete changed rewritten; nothing else', async () => {
  const database = memoryDatabase();
  const page = await tab({ database });
  for (let i = 1; i <= 5; i++) await page.history.step({ colors: { by: `field ${i}` } });
  await page.writes.run();
  page.history.deleteHead();
  await page.writes.run();
  const written = lastWrite(database);
  assert.deepEqual(written.steps.map(key => key[2]), ['s4']);
  assert.equal(database.stores.get('steps').size, 5, 'the root and four steps');
  const { history } = await readBack(page.store, page.autosave.entryId);
  assert.deepEqual(history, page.history.snapshot());
});

test('a saved state holds the cells its computed results ran on, once they are read, until no step names them', async () => {
  const database = memoryDatabase();
  const some = await computedOn(new Uint32Array([3, 4, 5, 6, 40, 41, 900]));
  const others = await computedOn(new Uint32Array([1, 2]), 'leiden_2');
  const known = new Map([[some.scope, new Uint32Array([3, 4, 5, 6, 40, 41, 900])]]);
  let answer;
  const page = await tab({ database, scopeCells: digest => new Promise(resolve => { answer = () => resolve(known.get(digest) ?? null); }) });
  const scopes = async () => (await (await openSavedState(page.autosave.entryId, page.store)).readEager()).computed.scopes;
  await page.history.step({ colors: { by: 'cell_type' } });
  await page.writes.run();
  const arrays = database.stores.get('arrays').size;
  await page.history.step({ computed: some.value });
  await page.writes.run();
  assert.deepEqual(await scopes(), new Map(), 'the step is kept before the dataset answers');
  answer();
  await settle();
  await page.writes.run();
  assert.deepEqual(await scopes(), known);
  // Another step costs no other read of them, and a scope nothing knows holds nothing back.
  answer = null;
  await page.history.step({ colors: { by: 'leiden' } });
  await page.writes.run();
  assert.equal(answer, null);
  await page.history.step({ computed: others.value });
  await page.writes.run();
  answer();
  await settle();
  await page.writes.run();
  assert.deepEqual(await scopes(), known);
  const { history } = await readBack(page.store, page.autosave.entryId);
  assert.deepEqual(history, page.history.snapshot());
  // What no saved state names goes; the cells a step still names stay.
  await page.store.collect();
  assert.deepEqual(await scopes(), known);
  for (let i = 0; i < 3; i++) page.history.deleteHead();
  await page.writes.run();
  await page.store.collect();
  assert.deepEqual(await scopes(), new Map());
  assert.equal(database.stores.get('arrays').size, arrays);
});

test('a message added to a conversation writes that message only', async () => {
  const database = memoryDatabase();
  const page = await tab({ database });
  const messages = Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `message ${i}` }));
  page.history.chat('c1', messages);
  await page.writes.run();
  page.history.chat('c1', [...messages, { role: 'user', text: 'one more' }]);
  await page.writes.run();
  const written = lastWrite(database);
  assert.deepEqual(written.messages, [[page.autosave.entryId, page.history.active.id, 'c1', 40]]);
  assert.equal(written.chats.length, 1);
  // A conversation cut short drops what follows.
  page.history.chat('c1', messages.slice(0, 3));
  await page.writes.run();
  const { history } = await readBack(page.store, page.autosave.entryId);
  assert.deepEqual(history.histories[0].chats[0][1].messages, messages.slice(0, 3));
});

test('a million-cell brush is kept in the cell-set encoding; a sub-value two values share, once', async () => {
  const database = memoryDatabase();
  const page = await tab({ database });
  const cells = Uint32Array.from({ length: 1_000_000 }, (_, i) => i).filter(i => i % 1000 !== 7);
  const genes = Array.from({ length: 2000 }, (_, i) => `GENE${i}`);
  await page.history.step({ highlights: { groups: [{ label: 'All but a few', cells }] }, analysis: { genes, run: 1 } });
  await page.history.step({ analysis: { genes, run: 2 } });
  await page.writes.run();
  const arrays = [...database.stores.get('arrays').values()];
  const brush = arrays.find(record => record.encoding === 'cell-set');
  assert.ok(brush !== undefined && brush.data.byteLength < 20_000, `kept in ${brush?.data.byteLength} bytes, raw ${cells.byteLength}`);
  assert.equal(database.stores.get('parts').size, 1, 'the gene names, once');
  const { values } = await readBack(page.store, page.autosave.entryId);
  const kept = [...values.values()].find(value => value?.groups?.[0]?.label === 'All but a few');
  assert.deepEqual(kept.groups[0].cells, cells);
});

test('a paused draft is kept with its values and offered back', async () => {
  const database = memoryDatabase();
  const before = await tab({ database });
  await before.history.step({ colors: { by: 'leiden' } });
  await before.history.pause({ colors: { by: 'while paused' }, filters: { only: 'T cells' } });
  await before.writes.run();
  const [state] = await listSavedStates(before.store);
  assert.equal(state.paused, true);
  const after = await tab({ database });
  const notifications = recorder();
  await after.autosave.offerContinue({ notifications, onContinue: () => {} });
  assert.match(notifications.shown[0].message, /changes made while paused/);
  assert.match(notifications.shown[0].message, /come back as one step/);
  const { history, values } = await readBack(after.store, state.id);
  const draft = history.histories[0].paused.draft;
  assert.equal(values.get(draft.colors).by, 'while paused');
  assert.equal(values.get(draft.filters).only, 'T cells');
});

test('two tabs continuing one saved state: the second opens a copy (Web Locks)', async () => {
  const database = memoryDatabase();
  const locks = sharedLocks();
  const origin = await tab({ database, locks });
  for (let i = 1; i <= 3; i++) await origin.history.step({ colors: { by: `field ${i}` } });
  await origin.writes.run();
  const saved = { id: origin.autosave.entryId, createdAt: 0 };
  await origin.autosave.retire();
  assert.equal(locks.held.size, 0, 'a retired page lets its saved state go');

  const a = await tab({ database, locks });
  const b = await tab({ database, locks });
  const load = page => async () => {
    const { history, values } = await readBack(page.store, saved.id);
    for (const [hash, value] of values) page.history.pool.adopt(hash, value);
    page.history.load(history.histories);
  };
  assert.equal(await a.autosave.continueFrom(saved, load(a)), true);
  assert.ok(locks.held.has(savedStateLockName(saved.id)));
  // B is told before it continues, and opens a copy.
  const notifications = recorder();
  await b.autosave.offerContinue({ notifications, onContinue: () => {} });
  assert.match(notifications.shown[0].message, /open in another tab/);
  assert.equal(notifications.shown[0].action.label, 'Open a copy here');
  assert.equal(await b.autosave.continueFrom(saved, load(b)), false);
  await a.history.step({ colors: { by: 'A' } });
  await b.history.step({ colors: { by: 'B' } });
  await a.writes.run();
  await b.writes.run();
  assert.equal(a.autosave.entryId, saved.id);
  assert.notEqual(b.autosave.entryId, saved.id);
  assert.deepEqual((await readBack(a.store, saved.id)).history, a.history.snapshot());
  assert.deepEqual((await readBack(b.store, b.autosave.entryId)).history, b.history.snapshot());
});

test('two tabs continuing one saved state without Web Locks never mix their steps', async () => {
  const database = memoryDatabase();
  const noLocks = null;
  const origin = await tab({ database, locks: noLocks });
  for (let i = 1; i <= 3; i++) await origin.history.step({ colors: { by: `field ${i}` } });
  await origin.writes.run();
  const saved = { id: origin.autosave.entryId, createdAt: 0 };
  await origin.autosave.retire();
  const a = await tab({ database, locks: noLocks });
  const b = await tab({ database, locks: noLocks });
  const load = page => async () => {
    const { history, values } = await readBack(page.store, saved.id);
    for (const [hash, value] of values) page.history.pool.adopt(hash, value);
    page.history.load(history.histories);
  };
  // The order of events is the test's: A continues and writes, B continues, A writes again, B writes.
  assert.equal(await a.autosave.continueFrom(saved, load(a)), true);
  await a.history.step({ colors: { by: 'A1' } });
  await a.writes.run();
  assert.equal(await b.autosave.continueFrom(saved, load(b)), true);
  await b.writes.run();
  await a.history.step({ colors: { by: 'A2' } });
  await a.writes.run();
  await b.history.step({ colors: { by: 'B1' } });
  await b.writes.run();
  await a.writes.run();
  // B took the saved state over whole; A keeps its own history as a copy. Each holds exactly its own steps.
  assert.equal(b.autosave.entryId, saved.id);
  assert.notEqual(a.autosave.entryId, saved.id);
  assert.deepEqual((await readBack(b.store, saved.id)).history, b.history.snapshot());
  assert.deepEqual((await readBack(a.store, a.autosave.entryId)).history, a.history.snapshot());
});

test('a write is the history at one moment: a step taken while it is written waits for the next', async () => {
  const database = memoryDatabase();
  const store = createHistoryStore(database);
  let gated = false;
  let open = null;
  const gate = new Promise(resolve => { open = resolve; });
  let reached = null;
  const atGate = new Promise(resolve => { reached = resolve; });
  // The write's records are taken, then it waits at the gate as a slow transaction would.
  const slow = { ...store, write: async batch => { if (gated) { reached(); await gate; } return store.write(batch); } };
  const writes = manualSchedule();
  const history = await recordsHistory();
  const autosave = createAutosave({
    history, dataset: { id: 'demo', name: 'Demo' }, store: slow, header: async () => HEADER, schedule: writes.schedule,
    now: clock(), locks: sharedLocks(),
  });
  for (let i = 1; i <= 3; i++) await history.step({ colors: { by: `field ${i}` } });
  await writes.run();
  gated = true;
  await history.step({ colors: { by: 'written' } });
  const writing = writes.start();
  await atGate;
  const atWrite = structuredClone(history.snapshot());
  // Taken while that write waits: its parent gains a child in place.
  await history.step({ colors: { by: 'after' } });
  open();
  await writing;
  // The page is closed before the next write: what is kept is the history as the write took it, whole.
  const { history: kept } = await readBack(store, autosave.entryId);
  assert.deepEqual(kept, atWrite);
});

test('a saved state an open tab writes stays when every one is removed, and goes once that tab lets it go (Web Locks)', async () => {
  const database = memoryDatabase();
  const locks = sharedLocks();
  const writing = await tab({ database, locks });
  await writing.history.step({ colors: { by: 'leiden' } });
  await writing.writes.run();
  const left = await tab({ database, locks });
  left.history.note('Another');
  await left.writes.run();
  await left.autosave.retire();
  assert.deepEqual((await listSavedStates(writing.store, { locks })).map(state => [state.id, state.held !== 'none']).sort(),
    [[writing.autosave.entryId, true], [left.autosave.entryId, false]].sort());
  // Every one, as Remove all asks: the one a tab writes stays, and that tab's next step writes into it.
  assert.deepEqual(await removeSavedStates(null, writing.store, { locks }), { removed: 1, held: 1 });
  assert.deepEqual((await listSavedStates(writing.store, { locks })).map(state => state.id), [writing.autosave.entryId]);
  assert.deepEqual(await removeSavedStates([writing.autosave.entryId], writing.store, { locks }), { removed: 0, held: 1 });
  await writing.history.step({ colors: { by: 'louvain' } });
  await writing.writes.run();
  assert.deepEqual((await readBack(writing.store, writing.autosave.entryId)).history, writing.history.snapshot());
  const id = writing.autosave.entryId;
  await writing.autosave.retire();
  assert.deepEqual(await removeSavedStates(null, writing.store, { locks }), { removed: 1, held: 0 });
  assert.deepEqual(await listSavedStates(writing.store, { locks }), []);
  assert.equal(locks.held.has(savedStateLockName(id)), false, 'a removal lets each lock it took go');
});

test('a history this tab lets go while the list is read is this tab\'s, never another\'s, and whoever follows the list is told once it is free', async t => {
  const locks = sharedLocks();
  const page = await tab({ database: memoryDatabase(), locks });
  await page.history.step({ colors: { by: 'leiden' } });
  await page.writes.run();
  const lock = savedStateLockName(page.autosave.entryId);
  const heard = [];
  t.after(onSavedStatesChange(() => heard.push(locks.held.has(lock))));
  // A storage that answers late: the locks are known long before the records.
  let answer = () => {};
  const late = new Promise(resolve => { answer = () => resolve(undefined); });
  const listing = readSavedStates({ ...page.store, list: () => late.then(() => page.store.list()) }, { locks });
  await settle();
  await page.autosave.retire();
  answer();
  assert.deepEqual((await listing).map(state => state.held), ['this-tab']);
  assert.deepEqual(heard, [false], 'told once, when its lock is free');
  assert.deepEqual((await readSavedStates(page.store, { locks })).map(state => state.held), ['none']);
  // One a page of its own holds is another tab's.
  void locks.request(lock, {}, () => new Promise(() => {}));
  assert.deepEqual((await readSavedStates(page.store, { locks })).map(state => state.held), ['other-tab']);
});

test('an autosave out of room writes everything again at the next change once there is room, and at once when saved states are removed', async () => {
  const database = memoryDatabase();
  let said = 0;
  const page = await tab({ database, onQuotaExceeded: remove => {
    said++;
    assert.match(remove, /saved states/i, 'what takes the room is what to remove');
  } });
  await page.history.step({ colors: { by: 'leiden' } });
  await page.writes.run();
  const other = await tab({ database });
  other.history.note('Another');
  await other.writes.run();
  database.failPuts('QuotaExceededError');
  await page.history.step({ colors: { by: 'louvain' } });
  await page.writes.run();
  assert.equal(page.autosave.notKeeping, 'room');
  assert.equal(said, 1);
  // Room came back without a word (a file deleted on the disk): the next change finds it.
  database.failPuts(null);
  await page.history.step({ colors: { by: 'cell_type' } });
  await page.writes.run();
  assert.equal(page.autosave.notKeeping, null);
  assert.deepEqual((await readBack(page.store, page.autosave.entryId)).history, page.history.snapshot());
  database.failPuts('QuotaExceededError');
  await page.history.step({ colors: { by: 'batch' } });
  await page.writes.run();
  assert.equal(page.autosave.notKeeping, 'room');
  database.failPuts(null);
  // Removed through the one removal path (as the Stored dialog and My datasets do).
  assert.deepEqual(await removeSavedStates([other.autosave.entryId], page.store), { removed: 1, held: 0 });
  await page.writes.run();
  assert.equal(page.autosave.notKeeping, null);
  assert.deepEqual((await readBack(page.store, page.autosave.entryId)).history, page.history.snapshot());
});

test('a full browser gives up all that can be worked out again, the open dataset\'s index too, before it stops keeping the history; then it says what takes the most room', async t => {
  const disk = opfsOnDisk();
  t.after(disk.cleanup);
  const catalog = keptCatalog(disk.environment);
  const there = name => existsSync(path.join(disk.root, 'history-test', name));
  // A gene index no tab uses, the open dataset's, a file converted here, and one the open dataset is read from.
  for (const [name, rank, file, bytes] of [['index', 0, 'f', 100], ['index-in-use', 0, 'f', 100], ['converted', 1, 'f', 100], ['converted-in-use', 1, 'g', 3 * 2 ** 20]]) {
    mkdirSync(path.join(disk.root, 'history-test', name), { recursive: true });
    await catalog.complete({
      kind: rank === 0 ? 'gene-index' : 'converted', id: name, path: `history-test/${name}`, key: name, fileKey: file, address: null, persist: true,
      codeFingerprint: 'this-code', bytes, saves: null, used: 1, createdAt: 1, cost: { ms: 1 }, rank, item: name, file, about: { name: `${file}.rds` }, gives: rank === 0,
    });
  }
  const reader = disk.as('worker', 'reader');
  const letGo = await holdShared(reader.navigator.locks, 'history-test/index-in-use');
  onAskedFor(reader, 'history-test/index-in-use', () => void letGo());
  const readOn = await holdShared(reader.navigator.locks, 'history-test/converted-in-use');
  const own = new Set(['cellucid-code-a']);
  const realm = {
    navigator: disk.environment.navigator, indexedDB: disk.environment.indexedDB, BroadcastChannel: disk.environment.BroadcastChannel, IDBKeyRange: disk.environment.IDBKeyRange,
    caches: { keys: async () => [...own], open: async () => ({ matchAll: async () => [new Response('Cellucid')], keys: async () => [] }), delete: async name => own.delete(name) },
  };
  const before = Object.keys(realm).map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  for (const [name, value] of Object.entries(realm)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  t.after(() => { for (const [name, was] of before) was === undefined ? delete globalThis[name] : Object.defineProperty(globalThis, name, was); });

  const factory = createFakeIndexedDB({ acrossMicrotasks: true });
  const database = indexedDbDatabase('history', { version: 1, stores: STORE_NAMES }, factory, FakeKeyRange);
  const said = [];
  const failed = [];
  const page = await tab({ database, onQuotaExceeded: remove => said.push(remove), onWriteFailed: error => failed.push(error) });
  await page.history.step({ colors: { by: 'leiden' } });
  await page.writes.run();
  const full = new DOMException('Not enough space.', 'QuotaExceededError');
  // Each in its turn, and no more than the write needs: the app's own files, the index no tab uses, the open dataset's, then what is dear to make again.
  const things = { files: () => own.size > 0, index: () => there('index'), 'index-in-use': () => there('index-in-use'), converted: () => there('converted') };
  const left = () => Object.keys(things).filter(name => things[name]());
  let by = 0;
  for (const name of Object.keys(things)) {
    const after = left().filter(other => other !== name);
    factory.refusePuts(() => (things[name]() ? full : null));
    await page.history.step({ colors: { by: `obs${by++}` } });
    await page.writes.run();
    assert.deepEqual([left(), page.autosave.notKeeping, said], [after, null, []], `${name} makes room`);
    assert.deepEqual((await readBack(page.store, page.autosave.entryId)).history, page.history.snapshot());
  }

  // Nothing left that can go: the person is told, with what to remove and how large it is; what the open dataset is read from stays.
  factory.refusePuts(() => full);
  await page.history.step({ colors: { by: 'louvain' } });
  await page.writes.run();
  assert.deepEqual([page.autosave.notKeeping, said.length, failed, there('converted-in-use')], ['room', 1, [], true]);
  assert.match(said[0], /g\.rds.*3\.0 MB/);
  readOn();
});

test('a history store another tab holds is said to the person, and the history is kept once that tab lets it go', async () => {
  const factory = createFakeIndexedDB({ acrossMicrotasks: true });
  // A tab of an older build holds the database open and never closes it for a newer version.
  const blocker = await new Promise(resolve => {
    const request = factory.open('history', 2);
    request.onsuccess = () => resolve(request.result);
  });
  const database = indexedDbDatabase('history', { version: 3, stores: ['entries', 'histories', 'steps', 'turns', 'journal', 'chats', 'messages', 'values', 'parts', 'arrays', 'held'] }, factory, FakeKeyRange);
  const held = [];
  const page = await tab({ database, onWriteFailed: error => held.push(error.code) });
  await page.history.step({ colors: { by: 'leiden' } });
  await page.writes.run();
  assert.deepEqual(held, [STORAGE_BLOCKED], 'told at once, not left waiting');
  assert.equal(page.autosave.notKeeping, 'failed');

  blocker.close();
  await new Promise(resolve => setImmediate(resolve));
  await page.history.step({ colors: { by: 'louvain' } });
  await page.writes.run();
  await page.writes.run();
  assert.deepEqual((await readBack(page.store, page.autosave.entryId)).history, page.history.snapshot());
});

test('a history store that gives no answer is said to the person; once it does, the history is kept with no further change, and the latest offered', async () => {
  const factory = createFakeIndexedDB({ acrossMicrotasks: true });
  const database = () => indexedDbDatabase('history', { version: 3, stores: [...STORE_NAMES] }, factory, FakeKeyRange);
  const before = await tab({ database: database() });
  await before.history.step({ colors: { by: 'leiden' } });
  await before.writes.run();
  await before.autosave.retire();
  factory.closeAbnormally('history');

  const answer = factory.silence('opens');
  const failed = [];
  const page = await tab({ database: database(), onWriteFailed: error => failed.push(error.code) });
  const notifications = recorder();
  const offered = page.autosave.offerContinue({ notifications, onContinue: () => {} });
  await page.history.step({ colors: { by: 'louvain' } });
  await onVirtualTime(() => page.writes.run());
  assert.deepEqual([failed, page.autosave.notKeeping, notifications.shown.length], [[STORAGE_SILENT], 'silent', 0]);

  answer();
  assert.equal(await offered, before.autosave.entryId);
  assert.equal(notifications.shown.length, 1);
  await until(async () => {
    await page.writes.run();
    return page.autosave.notKeeping === null;
  }, 'the history written');
  assert.deepEqual((await readBack(page.store, page.autosave.entryId)).history, page.history.snapshot());
});

test('a saved state removed while it is written is written again whole, as a new one', async () => {
  const database = memoryDatabase();
  const page = await tab({ database });
  await page.history.step({ colors: { by: 'leiden' } });
  await page.writes.run();
  const first = page.autosave.entryId;
  await removeSavedStates([first], page.store);
  await page.history.step({ colors: { by: 'louvain' } });
  await page.writes.run();
  await page.writes.run();
  assert.notEqual(page.autosave.entryId, first);
  assert.deepEqual((await readBack(page.store, page.autosave.entryId)).history, page.history.snapshot());
  assert.equal(database.stores.get('steps').size, 3, 'nothing of the removed state stays');
});

test('a write whose records cannot be read loses nothing: the next one holds every step', async () => {
  const database = memoryDatabase();
  const page = await tab({ database });
  await page.history.step({ colors: { by: 'leiden' } });
  await page.writes.run();
  // Two steps written in one go, while the history cannot give one of the values they name.
  const lost = await page.history.step({ colors: { by: 'louvain' } });
  await page.history.step({ colors: { by: 'kmeans' } });
  const { shape } = page.history.pool;
  page.history.pool.shape = hash => {
    if (hash === lost.after.colors) throw new RangeError(`The history has no value ${hash.slice(0, 12)}`);
    return shape(hash);
  };
  const warned = [];
  const warn = console.warn;
  console.warn = (...args) => { warned.push(args); };
  try {
    await page.writes.run();
  } finally {
    console.warn = warn;
    page.history.pool.shape = shape;
  }
  assert.equal(warned.length, 1, 'the failed write is said');
  // The next write, after a step that names neither of them.
  await page.history.step({ colors: { by: 'hdbscan' } });
  await page.writes.run();
  assert.deepEqual((await readBack(page.store, page.autosave.entryId)).history, page.history.snapshot());
});

test('a named save stays as it was made; renamed and removed with what only it held', async () => {
  const database = memoryDatabase();
  const page = await tab({ database });
  await page.history.step({ colors: { by: 'leiden' } });
  await page.writes.run();
  const snapshot = page.history.snapshot();
  const { id: named, steps } = await keepAsSavedState({
    history: snapshot, valueOf: hash => page.history.pool.get(hash), content: 'history', header: HEADER,
    dataset: { id: 'demo', name: 'Demo' }, name: 'Figure 2', createdAt: 1, updatedAt: 1,
  }, page.store);
  assert.equal(steps, 1);
  await page.history.step({ colors: { by: 'louvain' } });
  await page.writes.run();
  const states = await listSavedStates(page.store);
  assert.deepEqual(states.map(state => [state.kind, state.name, state.steps, state.content]).sort(), [['autosave', null, 2, 'history'], ['named', 'Figure 2', 1, 'history']]);
  assert.equal(await renameSavedState(named, 'Fig. 2', page.store), true);
  assert.equal((await listSavedStates(page.store)).find(state => state.id === named).name, 'Fig. 2');
  assert.deepEqual(await removeSavedStates([page.autosave.entryId], page.store), { removed: 1, held: 0 });
  // The named save's values stay; the louvain color only the autosave held goes.
  const values = [...database.stores.get('values').values()].map(record => record.skeleton.by);
  assert.ok(values.includes('leiden') && !values.includes('louvain'));
  const { source, history } = await readBack(page.store, named);
  assert.equal(history.histories[0].steps.length, 2);
  assert.equal(source.content, 'history');
});

test('switched off, nothing is written; a saved state of another layout is listed, never opened', async () => {
  const database = memoryDatabase();
  let on = false;
  const page = await tab({ database, enabled: () => on });
  await page.history.step({ colors: { by: 'leiden' } });
  await page.writes.run();
  assert.equal(page.autosave.entryId, null);
  on = true;
  page.autosave.resume();
  await page.writes.run();
  assert.notEqual(page.autosave.entryId, null);
  // A record of an earlier layout names what it holds by other keys: only what every layout shares is listed.
  await page.store.update(page.autosave.entryId, ({ histories, activeHistory, ...entry }) => ({ ...entry, schema: SAVED_STATE_SCHEMA - 1 }));
  const [state] = await listSavedStates(page.store);
  assert.deepEqual([state.openable, state.steps, state.histories], [false, 1, []]);
  const next = await tab({ database });
  assert.equal(await next.autosave.offerContinue({ notifications: null, onContinue: null }), null, 'nor is it offered to continue');
  await assert.rejects(openSavedState(state.id, page.store), { code: 'saved-state-version' });
  assert.deepEqual(await listSavedStates(null), []);
});

test('a retired autosave writes what changed with its own header, then lets its saved state go', async () => {
  const database = memoryDatabase();
  const locks = sharedLocks();
  const page = await tab({ database, locks });
  await page.history.step({ colors: { by: 'leiden' } }, { by: user });
  await page.writes.run();
  await page.history.step({ colors: { by: 'last' } });
  await page.autosave.retire();
  assert.equal(locks.held.size, 0);
  const { history } = await readBack(page.store, page.autosave.entryId);
  assert.equal(history.histories[0].steps.length, 3);
});

/** An autosave over `store` that writes when the test says. */
async function autosaveOver(store) {
  const writes = manualSchedule();
  const history = await recordsHistory();
  const autosave = createAutosave({
    history, dataset: { id: 'demo', name: 'Demo' }, store, header: async () => HEADER, schedule: writes.schedule,
    now: clock(), locks: sharedLocks(),
  });
  return { history, autosave, writes };
}

test('a value collected by a removal elsewhere, then shown again, is written again: the saved state still opens', async () => {
  const store = createHistoryStore(memoryDatabase());
  const { history, autosave, writes } = await autosaveOver(store);
  await writes.run();
  await history.step({ colors: { by: 'leiden' } });
  await history.step({ colors: { by: 'louvain' } });
  await writes.run();
  history.deleteHead();
  history.deleteHead();
  await history.step({ colors: { by: 'other' } });
  await writes.run();
  // Any removal of saved states (the Stored dialog, another tab) collects what no saved state names now.
  const other = await keepAsSavedState({
    history: history.snapshot(), valueOf: hash => history.pool.get(hash), header: HEADER, dataset: { id: 'x', name: 'X' },
    name: 'old', createdAt: 1, updatedAt: 1,
  }, store);
  await removeSavedStates([other.id], store);
  // The collected value is shown again: the write that left it out as held is refused and the state written whole.
  await history.step({ colors: { by: 'leiden' } });
  await writes.run();
  await writes.run();
  const { history: kept } = await readBack(store, autosave.entryId);
  assert.deepEqual(kept, history.snapshot());
});

test('a saved state is only in this browser until a file holds all of it, and again once its history changes', async () => {
  const page = await tab({ database: memoryDatabase() });
  const own = async () => (await listSavedStates(page.store)).find(state => state.id === page.autosave.entryId);
  await page.history.step({ colors: { by: 'leiden' } });
  await page.writes.run();
  assert.equal((await own()).inFile, false);
  assert.notEqual(onlyHere(await own()), null);

  // The history shown, written to a file (Save…); a step made while the file was written is not in it.
  const { savePoint } = page.history;
  page.autosave.keptInFile(savePoint);
  await page.writes.run();
  assert.equal((await own()).inFile, true);
  assert.equal(onlyHere(await own()), null);
  await page.history.step({ colors: { by: 'louvain' } });
  page.autosave.keptInFile(savePoint);
  await page.writes.run();
  assert.equal((await own()).inFile, false);

  // One that is not shown, written from this browser: as it was when it was read, never as it has changed since.
  const read = await own();
  await page.history.step({ colors: { by: 'cell_type' } });
  await page.writes.run();
  await markInFile([read], page.store);
  assert.equal((await own()).inFile, false);
  await markInFile([await own()], page.store);
  assert.equal((await own()).inFile, true);
  assert.equal(await renameSavedState(page.autosave.entryId, 'Figure 3', page.store), true);
  assert.equal((await own()).inFile, true, 'a new name changes nothing the file holds');
});

test('what a load shows is held by a file only when it came from one', async () => {
  const page = await tab({ database: memoryDatabase() });
  const other = await recordsHistory();
  await other.step({ colors: { by: 'leiden' } });
  const held = async () => (await listSavedStates(page.store)).find(state => state.id === page.autosave.entryId)?.inFile;
  const { histories } = other.snapshot();
  const values = new Map(histories.flatMap(({ steps }) => steps.flatMap(step => Object.values(step.after))).map(hash => [hash, other.pool.get(hash)]));
  // A session file, loaded beside a history with no work in it.
  await page.history.importHistories(histories, { values });
  await page.writes.run();
  assert.equal(await held(), true);
  // Another beside a step made here: the step is in no file.
  await page.history.step({ colors: { by: 'louvain' } });
  await page.history.importHistories([(await recordsHistory({ histories: 2 })).snapshot().histories[1]], { values });
  await page.writes.run();
  assert.equal(await held(), false);
  // A saved state, loaded in its place: whoever loads it says so.
  await page.history.load(histories);
  await page.writes.run();
  assert.equal(await held(), false);
  page.autosave.keptInFile(page.history.savePoint);
  await page.writes.run();
  assert.equal(await held(), true);
});

test('opening a named saved state keeps the work the page had in its own saved state', async () => {
  const database = memoryDatabase();
  const store = createHistoryStore(database);
  const { history, autosave, writes } = await autosaveOver(store);
  await history.step({ colors: { by: 'named' } });
  const named = await keepAsSavedState({
    history: history.snapshot(), valueOf: hash => history.pool.get(hash), header: HEADER, dataset: { id: 'demo', name: 'Demo' },
    name: 'Figure 1', createdAt: 1, updatedAt: 1,
  }, store);
  for (let i = 0; i < 5; i++) await history.step({ colors: { by: `work ${i}` } });
  await writes.run();
  const own = autosave.entryId;
  const { history: opened } = await readBack(store, named.id);
  // The load shows what it opened while it puts back its head: nothing is written until it ends, a message
  // added meanwhile included.
  let headBack;
  const loading = history.load(opened.histories, { until: new Promise(resolve => { headBack = resolve; }) });
  const written = database.log.length;
  history.chat('c-meanwhile', [{ role: 'user', text: 'Asked while it loads' }]);
  await writes.run();
  assert.equal(database.log.length, written, 'nothing is written while the load is under way');
  headBack();
  await loading;
  await writes.run();
  const states = await listSavedStates(store);
  assert.equal(states.find(state => state.id === own)?.steps, 6, 'the six steps the page had are kept where they were');
  assert.notEqual(autosave.entryId, own, 'what was opened is kept as a saved state of its own');
  assert.equal(states.find(state => state.id === autosave.entryId)?.steps, 1);
  assert.equal(states.find(state => state.id === autosave.entryId)?.chats, 1, 'the message added while it loaded is kept with what was opened');
});

test('a saved state\'s size is what a walk of all of it counts, after steps are added and removed', async () => {
  const store = createHistoryStore(memoryDatabase());
  const { history, autosave, writes } = await autosaveOver(store);
  const walked = async () => (await keepAsSavedState({
    history: history.snapshot(), valueOf: hash => history.pool.get(hash), header: HEADER, dataset: { id: 'demo', name: 'Demo' },
    name: 'walk', createdAt: 1, updatedAt: 1,
  }, createHistoryStore(memoryDatabase()))).bytes;
  const size = async () => (await listSavedStates(store)).find(state => state.id === autosave.entryId).bytes;
  for (let i = 0; i < 6; i++) {
    await history.step({ colors: { by: `field ${i}`, pad: 'x'.repeat(2000) } });
    await writes.run();
    assert.equal(await size(), await walked(), `after step ${i + 1}`);
  }
  for (let i = 0; i < 5; i++) {
    history.deleteHead();
    await writes.run();
    assert.equal(await size(), await walked(), `after ${i + 1} removed`);
  }
  // A value shown again after its step was removed counts again.
  await history.step({ colors: { by: 'field 3', pad: 'x'.repeat(2000) } });
  await writes.run();
  assert.equal(await size(), await walked());
});

test('a saved state continued in another tab is never written over by a whole write here', async () => {
  const database = memoryDatabase();
  const origin = await tab({ database, locks: null });
  await origin.history.step({ colors: { by: 'first' } });
  await origin.writes.run();
  const saved = { id: origin.autosave.entryId, createdAt: 0 };
  await origin.autosave.retire();
  const a = await tab({ database, locks: null });
  const b = await tab({ database, locks: null });
  const load = page => async () => {
    const { history, values } = await readBack(page.store, saved.id);
    for (const [hash, value] of values) page.history.pool.adopt(hash, value);
    page.history.load(history.histories);
  };
  assert.equal(await a.autosave.continueFrom(saved, load(a)), true);
  await a.history.step({ colors: { by: 'A1' } });
  await a.writes.run();
  assert.equal(await b.autosave.continueFrom(saved, load(b)), true);
  await b.history.step({ colors: { by: 'B1' } });
  await b.writes.run();
  // A writes everything again (switched on again, room made): B's saved state stays B's.
  a.autosave.resume();
  await a.writes.run();
  await a.writes.run();
  assert.deepEqual((await readBack(b.store, saved.id)).history, b.history.snapshot());
  assert.notEqual(a.autosave.entryId, saved.id);
  assert.deepEqual((await readBack(a.store, a.autosave.entryId)).history, a.history.snapshot());
});

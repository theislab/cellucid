/**
 * The Stored dialog's words (`app/ui/modules/kept-stores-dialog.js`): kept
 * items grouped by dataset (its file's name and host), each row what it is,
 * its size, when it was last used, whether an open tab uses it (then it
 * cannot be chosen) and what it spares; the connection speeds remembered per
 * host as one row; My datasets as one row (each of its datasets is listed in
 * its own dialog, never here); the Stored row's summary; where it is kept, as the
 * browser says it; and what a removal did.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createFakeIndexedDB, FakeKeyRange } from './helpers/fake-indexeddb.mjs';

import {
  describeKeptItem,
  describeKeptKind,
  describeKeptResult,
  describeSavedState,
  describeMyDatasets,
  describeDecoderDecisions,
  describeRememberedHosts,
  describeRememberedPace,
  describeRemoval,
  groupKeptItems,
  listRequestSpacing,
  spacedOriginsOf,
} from '../assets/js/app/ui/modules/kept-stores-dialog.js';
import { initKeptStoresLine, summarizeKeptStores } from '../assets/js/app/ui/modules/kept-stores-line.js';

const NOW = new Date(2026, 9, 28, 15, 0).getTime();
const DAY = 24 * 60 * 60 * 1000;

const item = overrides => ({
  id: 'converted:00',
  kind: 'converted',
  file: '00',
  name: 'pbmc.rds',
  host: null,
  matrix: null,
  order: null,
  bytes: 3_145_728,
  used: NOW - 60_000,
  held: 'none',
  ...overrides,
});

test('a kept item says what it is, its size, when last used, whether a tab uses it and what it spares', () => {
  // When, in the words of every list of the app (`utils/format-units.js` `formatAgo`, one implementation).
  assert.deepEqual(describeKeptItem(item({}), NOW), {
    name: 'Converted copy',
    size: '3.0 MB',
    meta: 'used 1 minute ago',
    removable: true,
  });
  assert.deepEqual(describeKeptItem(item({ kind: 'download', held: 'other-tab', used: NOW - 3 * DAY }), NOW), {
    name: 'Whole download',
    size: '3.0 MB',
    meta: 'used 3 days ago · in use by another tab',
    removable: false,
  });
  const index = item({ kind: 'gene-index', matrix: 'X', order: { order: 'priority', nObs: 10, method: 'blocks', seed: 0, blockSize: 19 }, held: 'this-tab', used: NOW - DAY });
  assert.deepEqual(describeKeptItem(index, NOW), { name: 'Gene index (X, blocks of 19, seed 0)', size: '3.0 MB', meta: 'used 1 day ago · in use by this tab', removable: false });
  assert.equal(describeKeptItem(item({ used: 0 }), NOW).meta, 'not used yet');
  // A dataset's computed data is one row that says how many results it is.
  assert.match(describeKeptKind(item({ kind: 'computed', count: 3 })), /\b3 results\b/);
  assert.match(describeKeptKind(item({ kind: 'computed', count: 1 })), /\b1 result\b/);
});

test('a computed result says its method and keys and how many saved states use it; one an open tab uses cannot be removed', () => {
  const result = more => ({ id: 'result:p', item: 'computed:00', method: 'umap', keys: ['obsm X_umap', 'uns umap'], bytes: 2_097_152, used: NOW - 60_000, held: false, histories: 0, tabs: 0, ...more });
  const free = describeKeptResult(result({}), NOW);
  for (const said of ['umap', 'obsm X_umap', 'uns umap']) assert.ok(free.name.includes(said), said);
  assert.equal(free.size, describeKeptItem(item({ bytes: 2_097_152 }), NOW).size, 'its size in the words of every row');
  assert.equal(free.removable, true);
  assert.match(describeKeptResult(result({ histories: 2 }), NOW).meta, /\b2 saved states\b/);
  const used = describeKeptResult(result({ held: true, tabs: 1 }), NOW);
  assert.equal(used.removable, false);
  // What nothing refers to says so; what a tab uses, or a saved state, does not.
  assert.notEqual(used.meta, free.meta);
  assert.notEqual(describeKeptResult(result({ histories: 1 }), NOW).meta, free.meta);
});

test('kept items are grouped by dataset: its name and host, its kinds in order, most recently used first', () => {
  const groups = groupKeptItems([
    item({ id: 'converted:a', file: 'f1', name: 'pbmc.rds', bytes: 100, used: NOW - DAY }),
    item({ id: 'gene-index:b', kind: 'gene-index', file: 'f2', name: 'hlca.h5ad', host: 'cellxgene.cziscience.com', bytes: 300, used: NOW }),
    item({ id: 'parts:c', kind: 'parts', file: 'f2', name: 'hlca.h5ad', host: 'cellxgene.cziscience.com', bytes: 200, used: NOW - 2 * DAY }),
    item({ id: 'download:d', kind: 'download', file: 'f1', name: null, bytes: 50, used: NOW - 5 * DAY }),
  ]);
  assert.deepEqual(groups.map(group => [group.name, group.host, group.bytes, group.items.map(entry => entry.kind)]), [
    ['hlca.h5ad', 'cellxgene.cziscience.com', 500, ['parts', 'gene-index']],
    ['pbmc.rds', 'this computer', 150, ['converted', 'download']],
  ]);
  assert.equal(groupKeptItems([item({ name: null })])[0].name, 'Unnamed file');
});

test('a saved state is a row of its dataset: its size, what it is, how many steps, when saved', () => {
  // An autosave by its latest step, as Load… and My datasets name it (eight would
  // otherwise read "History kept in this browser · saved today" alike).
  const state = { id: 'a', kind: 'autosave', name: null, lastStep: 'Colored by gene SOX9', dataset: { id: 'atlas', name: 'Lung atlas' }, steps: 3, bytes: 2048, updatedAt: NOW - 2 * 60 * 60 * 1000, openable: true };
  assert.deepEqual(describeSavedState(state, NOW), {
    name: 'Lung atlas',
    size: '2.0 KB',
    meta: 'Autosave at “Colored by gene SOX9” · 3 steps · changed 2 hours ago',
  });
  assert.equal(describeSavedState({ ...state, lastStep: null }, NOW).meta, 'Autosave · 3 steps · changed 2 hours ago');
  const named = { ...state, kind: 'named', name: 'Before clustering', dataset: { id: 'x', name: null }, steps: 1, updatedAt: 0 };
  assert.equal(describeSavedState(named, NOW).name, 'Unnamed dataset');
  assert.equal(describeSavedState(named, NOW).meta, '"Before clustering" · 1 step');
  assert.equal(describeSavedState({ ...named, openable: false }, NOW).meta, '"Before clustering" · 1 step · kept by another version');
});

test('My datasets is one row: how many datasets it lists, and the files to reopen among them; none while it holds nothing', () => {
  assert.deepEqual(describeMyDatasets(7, 2), { name: 'My datasets', facts: '7 datasets opened in this browser · 2 files to reopen' });
  assert.deepEqual(describeMyDatasets(1), { name: 'My datasets', facts: '1 dataset opened in this browser' });
  assert.equal(describeMyDatasets(1, 1).facts, '1 dataset opened in this browser · 1 file to reopen');
  // A handle kept without its dataset listed (the list forgotten elsewhere) is still offered to forget.
  assert.equal(describeMyDatasets(0, 1).facts, '0 datasets opened in this browser · 1 file to reopen');
  assert.equal(describeMyDatasets(0, 0), null);
});

test('what a removal did', () => {
  assert.equal(describeRemoval({ removed: 2, held: 0 }), 'Removed 2 items.');
  assert.equal(describeRemoval({ removed: 1, held: 1 }), 'Removed 1 item. 1 item in use by an open tab stays until that tab closes.');
  assert.equal(describeRemoval({ removed: 0, held: 2 }), '2 items in use by an open tab stay until that tab closes.');
  assert.equal(describeRemoval({ removed: 0, held: 0 }), 'Nothing was removed.');
  assert.equal(describeRemoval({ removed: 2, held: 0, hosts: 3 }), 'Removed 2 items. Forgot the connection speeds of 3 hosts.');
  assert.equal(describeRemoval({ removed: 0, held: 0, hosts: 1 }), 'Forgot the connection speeds of 1 host.');
  assert.equal(describeRemoval({ removed: 0, held: 0, hosts: 1, decoders: 4 }), 'Forgot the connection speeds of 1 host. Forgot the decoder choices.');
  assert.equal(describeRemoval({ removed: 0, held: 0, paces: 1 }), 'Forgot the request spacing of 1 host.');
  assert.equal(describeRemoval({ removed: 1, held: 0, datasets: 3 }), 'Removed 1 item. Forgot 3 datasets of My datasets.');
  assert.equal(describeRemoval({ removed: 0, held: 0, datasets: 1 }), 'Forgot 1 dataset of My datasets.');
});

test('the decoder choices kept are one row, none while nothing is kept', () => {
  assert.equal(describeDecoderDecisions(0), null);
  const row = describeDecoderDecisions(3);
  assert.equal(row.name, 'Decoder choices measured (3 chunk sizes)');
  assert.equal(describeDecoderDecisions(1).name, 'Decoder choices measured (1 chunk size)');
  assert.match(row.title, /No dataset is kept/);
});

test('a host whose requests a visit starts spaced apart is a row of its own: the host, the spacing and when it was kept; the Stored row counts it, so Manage… is there for it alone', async () => {
  const row = describeRememberedPace({ origin: 'https://zenodo.org', paceMs: 1237, at: NOW - 2 * 60 * 60 * 1000 }, NOW);
  assert.equal(row.name, 'Request spacing');
  assert.equal(row.facts, 'zenodo.org · 1.2 s apart · kept 2 hours ago');
  assert.equal(row.host, 'zenodo.org');
  assert.ok(row.title.includes('Forget'), 'the tooltip says what Forget does');
  assert.deepEqual(summarizeKeptStores([], 0, 0, 1), { text: '1 request spacing', title: '1 request spacing' });
  assert.deepEqual(summarizeKeptStores([], 1, 0, 1), { text: '2 items', title: '1 connection speed · 1 request spacing' });
  const line = { root: { hidden: true }, text: { textContent: '' }, manage: { addEventListener() {}, removeEventListener() {} } };
  await initKeptStoresLine(line, {
    opening: { subscribe: () => () => {} }, changes: () => () => {}, savedChanges: () => () => {}, savedStates: async () => [],
    list: async () => [], place: async () => ({ available: true }), hosts: () => [], paces: () => [{ origin: 'https://zenodo.org', paceMs: 1237, at: NOW }],
  }).refresh();
  assert.equal(line.root.hidden, false);
  assert.equal(line.text.textContent, '1 request spacing');
});

test('an agent reads the hosts whose requests are spaced apart as their rows name them, and forgets one host\'s spacing by that name; a name no row has is refused with the ones there are', () => {
  const paces = [
    { origin: 'https://zenodo.org', paceMs: 1237, at: NOW - 60_000 },
    { origin: 'https://datasets.example.org:8443', paceMs: 300, at: 0 },
  ];
  const listed = listRequestSpacing(paces);
  assert.deepEqual(listed, [
    { host: 'zenodo.org', apart_ms: 1237, kept: new Date(NOW - 60_000).toISOString() },
    { host: 'datasets.example.org:8443', apart_ms: 300, kept: null },
  ]);
  // The name an agent gives back is the one it was told, and the one the row shows.
  for (const [index, pace] of paces.entries()) {
    assert.equal(listed[index].host, describeRememberedPace(pace, NOW).host);
    assert.deepEqual(spacedOriginsOf([listed[index].host], paces), [pace.origin]);
  }
  assert.deepEqual(spacedOriginsOf(listed.map(each => each.host), paces), paces.map(pace => pace.origin));
  assert.throws(() => spacedOriginsOf(['zenodo.org', 'github.com'], paces), error => (
    error.name === 'ActionRefused' && error.code === 'no-target' && error.message.includes('github.com') && error.message.includes('datasets.example.org:8443')
  ));
  assert.throws(() => spacedOriginsOf(['zenodo.org'], []), error => error.name === 'ActionRefused' && error.code === 'no-target');
});

test('the connection speeds remembered per host are one row: the hosts, each one\'s figures as its tooltip', () => {
  assert.equal(describeRememberedHosts([]), null, 'no row while none is remembered');
  const row = describeRememberedHosts([
    { origin: 'https://datasets.cellxgene.cziscience.com', latencyMs: 244, bytesPerMs: 1_572.864, at: NOW },
    { origin: 'http://127.0.0.1:8765', latencyMs: 2, bytesPerMs: 104_857.6, at: NOW - DAY },
  ]);
  assert.deepEqual(row, {
    name: 'Connection speeds remembered (2 hosts)',
    facts: 'datasets.cellxgene.cziscience.com, 127.0.0.1:8765',
    title: 'datasets.cellxgene.cziscience.com: 244 ms round trip, 1.5 MB/s\n127.0.0.1:8765: 2 ms round trip, 100 MB/s',
  });
  assert.equal(describeRememberedHosts([{ origin: 'https://a.test', latencyMs: 10, bytesPerMs: 1, at: 0 }]).name, 'Connection speeds remembered (1 host)');
});

test('the Stored row: the datasets kept and their bytes; with none, the hosts remembered; a window without storage says so', async () => {
  const items = [
    item({ id: 'parts:a', kind: 'parts', file: 'f1', bytes: 400 * 1_048_576 }),
    item({ id: 'gene-index:b', kind: 'gene-index', file: 'f1', bytes: 100 * 1_048_576 }),
    item({ id: 'converted:c', file: 'f2', bytes: 40 * 1_048_576 }),
  ];
  // One line beside Manage… at the narrowest panel; the whole of it in its title.
  const said = (...args) => { const { text, title } = summarizeKeptStores(...args); return [text, title]; };
  assert.deepEqual(said(items), ['2 datasets · 540 MB kept', '2 datasets · 540 MB kept']);
  // The other kinds are named in the title, not counted on the line ("· 28 more"
  // would say nothing and, at 30 characters, run under Manage…).
  assert.deepEqual(said(items, 3), ['2 datasets · 540 MB kept', '2 datasets · 540 MB · 3 connection speeds']);
  assert.deepEqual(said([], 1), ['1 connection speed', '1 connection speed']);
  assert.deepEqual(said(items, 1, 2), ['2 datasets · 540 MB kept', '2 datasets · 540 MB · 2 saved states · 1 connection speed']);
  assert.deepEqual(said([], 0, 1), ['1 saved state', '1 saved state']);
  assert.deepEqual(said([], 2, 1), ['3 items', '1 saved state · 2 connection speeds']);
  assert.deepEqual(said([], 0), ['', '']);
  // Never longer than the row holds beside Manage… (the longest wording, with every count large).
  assert.ok(said(items, 99, 99)[0].length <= 26, said(items, 99, 99)[0]);

  const dom = () => {
    const listeners = new Map();
    return {
      root: { hidden: true },
      text: { textContent: '' },
      manage: { addEventListener: (type, fn) => listeners.set(type, fn), removeEventListener: () => {} },
      listeners,
    };
  };
  const opening = { subscribe: () => () => {} };
  const changes = () => () => {};
  const remembered = [{ origin: 'https://a.test', latencyMs: 10, bytesPerMs: 1, at: 0 }];
  const available = { available: true };

  const kept = dom();
  const keptLine = initKeptStoresLine(kept, { opening, changes, list: async () => items, place: async () => available, hosts: () => remembered });
  await keptLine.refresh();
  assert.equal(kept.text.textContent, '2 datasets · 540 MB kept', 'one line beside Manage… (`white-space: nowrap`)');
  assert.equal(kept.text.title, '2 datasets · 540 MB · 1 connection speed');
  assert.equal(kept.root.hidden, false);

  const speeds = dom();
  await initKeptStoresLine(speeds, { opening, changes, list: async () => [], place: async () => available, hosts: () => remembered }).refresh();
  assert.equal(speeds.text.textContent, '1 connection speed');
  assert.equal(speeds.root.hidden, false);

  const none = dom();
  await initKeptStoresLine(none, { opening, changes, list: async () => [], place: async () => available, hosts: () => [] }).refresh();
  assert.equal(none.root.hidden, true, 'hidden while nothing is kept');

  // A window without storage says so first, even with speeds remembered for this visit.
  const bare = dom();
  await initKeptStoresLine(bare, { opening, changes, list: async () => [], place: async () => ({ available: false }), hosts: () => remembered }).refresh();
  assert.equal(bare.text.textContent, 'Kept for this tab only');
  assert.equal(bare.root.hidden, false);
  let opened = null;
  initKeptStoresLine(bare, { opening, changes, list: async () => [], place: async () => ({ available: false }), hosts: () => [], onManage: opener => { opened = opener; } });
  bare.listeners.get('click')();
  assert.equal(opened, bare.manage, 'Manage… opens the dialog from its button');
});

test('the Stored row reads what is kept once for the changes heard while it reads, never once for each', async () => {
  const { initKeptStoresLine } = await import('../assets/js/app/ui/modules/kept-stores-line.js');
  const element = () => ({ textContent: '', hidden: true, title: '', addEventListener() {}, removeEventListener() {} });
  const dom = { root: element(), text: element(), manage: element() };
  let hear = null;
  let reads = 0;
  let release = null;
  let kept = [item({ id: 'parts:a', kind: 'parts', file: 'f1', bytes: 1_048_576 })];
  const line = initKeptStoresLine(dom, {
    opening: { subscribe: () => () => {} },
    list: () => new Promise(resolve => {
      reads++;
      const now = kept;
      release = () => resolve(now);
    }),
    place: async () => ({ available: true }),
    hosts: () => [],
    savedStates: async () => [],
    changes: listener => {
      hear = listener;
      return () => { hear = null; };
    },
    savedChanges: () => () => {},
  });
  // The first read is under way; an opening that finds a hundred kept directories tells of each.
  assert.equal(reads, 1);
  kept = [...kept, item({ id: 'converted:c', file: 'f2', bytes: 1_048_576 })];
  for (let i = 0; i < 100; i++) hear();
  const shown = line.refresh();
  assert.equal(reads, 1, 'nothing more is read while a read runs');
  release();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(reads, 2, 'one more read for everything heard meanwhile');
  release();
  await shown;
  assert.equal(dom.text.textContent, '2 datasets · 2.0 MB kept', 'and it shows what is kept now');
  assert.equal(reads, 2);
  line.destroy();
});

test('where it is kept, as the browser says it: its private storage for this site, its figures, and whether it keeps it', async () => {
  const { keptStoragePlace, keepKeptStoresWhenSpaceIsLow } = await import('../assets/js/data/anndata/transcode/space.js');
  const { whereFacts } = await import('../assets/js/app/ui/modules/kept-stores-dialog.js');
  let asked = 0;
  const storage = {
    getDirectory: async () => ({ getDirectoryHandle: async () => ({}) }),
    estimate: async () => ({ usage: 1_288_490_188, quota: 64 * 2 ** 30 }),
    persisted: async () => false,
    persist: async () => { asked++; return true; },
  };
  // A window that gives the site storage that lasts: its private file system, and the IndexedDB its catalog is in.
  const environment = { navigator: { storage }, location: { origin: 'https://www.cellucid.com' }, indexedDB: createFakeIndexedDB({ acrossMicrotasks: true }), IDBKeyRange: FakeKeyRange };
  const place = await keptStoragePlace(environment);
  assert.equal((await keptStoragePlace({ navigator: { storage }, location: environment.location })).available, false, 'without it nothing is kept past the tab');
  assert.deepEqual(place, {
    origin: 'https://www.cellucid.com',
    available: true,
    estimate: { usage: 1_288_490_188, quota: 64 * 2 ** 30 },
    persisted: false,
    canPersist: true,
  });
  assert.equal(asked, 0, 'never asked to keep it unless the person asks');
  const rows = Object.fromEntries(whereFacts(place).map(row => [row.label, row]));
  assert.equal(rows.Place.value, "this browser's private storage for www.cellucid.com");
  assert.match(rows.Place.title, /^The storage of https:\/\/www\.cellucid\.com in this browser \(its private file system, IndexedDB and localStorage\), inside this browser profile and managed by the browser: not a folder you can open/);
  assert.equal(rows.Holds.value, 'files, saved states, My datasets, connection speeds');
  assert.match(rows.Holds.title, /the saved states of histories, My datasets and the decoder choices in its IndexedDB/);
  // The handles of files to reopen are named only where the browser gives them.
  const withHandles = Object.fromEntries(whereFacts(place, { handles: true }).map(row => [row.label, row]));
  assert.equal(withHandles.Holds.value, 'files, saved states, My datasets, connection speeds');
  assert.match(withHandles.Holds.title, /the saved states of histories, My datasets with the browser's handles of files to reopen and the decoder choices in its IndexedDB/);
  assert.equal(rows['Removed by'].value, "this dialog, or the browser's Clear site data");
  assert.equal(rows.Space.value, "1.2 GB used · 63 GB free (browser's figures)");
  assert.match(rows.Space.title, /The browser's own estimate for this whole site/);
  assert.equal(rows['Kept when space is low'].value, 'no, the browser may clear it');
  // Asked on the person's click: what the browser answers is shown.
  assert.equal(await keepKeptStoresWhenSpaceIsLow(environment), true);
  assert.equal(asked, 1);
  assert.equal(whereFacts(place, { asked: true }).at(-1).value, 'yes');
  assert.equal(whereFacts(place, { asked: false }).at(-1).value, 'no (the browser declined)');
  assert.equal(whereFacts({ ...place, persisted: true }).at(-1).value, 'yes');
  assert.equal(whereFacts({ ...place, persisted: null }).at(-1).value, 'not said by the browser');
  // A browser whose estimate or persisted() throws says nothing of them; never asked for persist().
  const failing = await keptStoragePlace({ ...environment, navigator: { storage: { ...storage, estimate: async () => { throw new Error('no'); }, persisted: async () => { throw new Error('no'); } } }, location: { origin: 'null' } });
  assert.deepEqual([failing.origin, failing.estimate, failing.persisted, failing.canPersist], [null, null, null, true]);
  assert.equal(asked, 1, 'listing the place never asks');
  assert.equal(Object.fromEntries(whereFacts(failing).map(row => [row.label, row.value])).Place, "this browser's private storage for this site");
  assert.equal(whereFacts({ ...place, estimate: null }).some(row => row.label === 'Space'), false, 'no figures, no row');

  // A window that gives the site no storage (a private window; found by asking, not by the browser's name).
  for (const bare of [
    { navigator: {}, location: { origin: 'https://www.cellucid.com' } },
    { navigator: { storage: { ...storage, getDirectory: async () => { throw new DOMException('denied', 'SecurityError'); } } } },
  ]) {
    const none = await keptStoragePlace(bare);
    assert.equal(none.available, false);
    assert.equal(none.canPersist, false);
    assert.deepEqual(whereFacts(none).map(row => [row.label, row.value]), [['Place', 'This browser window keeps data only until the tab closes']]);
  }
  assert.equal(await keepKeptStoresWhenSpaceIsLow({ navigator: {} }), false);
  assert.equal(await keepKeptStoresWhenSpaceIsLow({ navigator: { storage: { persist: async () => { throw new Error('refused'); } } } }), false);
});

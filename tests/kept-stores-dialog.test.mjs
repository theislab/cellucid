/**
 * The Stored dialog's words (`app/ui/modules/kept-stores-dialog.js`): kept
 * items grouped by dataset (its file's name and host), each row what it is,
 * its size, when it was last used, whether an open tab uses it (removed then,
 * it cannot be chosen again) and what it spares; the connection speeds remembered per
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
  keptDatasetOf,
  listRequestSpacing,
  removalQuestion,
  spacedOriginsOf,
} from '../assets/js/app/ui/modules/kept-stores-dialog.js';
import { initKeptStoresLine, summarizeKeptStores } from '../assets/js/app/ui/modules/kept-stores-line.js';
import { storedActions } from '../assets/js/app/actions/definitions/stored.js';
import { LEAVING } from '../assets/js/words/in-use.js';

const NOW = new Date(2026, 9, 28, 15, 0).getTime();
const DAY = 24 * 60 * 60 * 1000;

const item = overrides => ({
  id: 'converted:00',
  kind: 'converted',
  file: '00',
  name: 'pbmc.rds',
  title: null,
  listed: false,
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
    removable: true,
  });
  const index = item({ kind: 'gene-index', matrix: 'X', order: { order: 'priority', nObs: 10, method: 'blocks', seed: 0, blockSize: 19 }, held: 'this-tab', used: NOW - DAY });
  assert.deepEqual(describeKeptItem(index, NOW), { name: 'Gene index (X, part of the cells)', size: '3.0 MB', meta: 'used 1 day ago · in use by this tab · cells by blocks of 19, seed 0', removable: true });
  // Removed while a tab uses it, it goes with that tab: nothing more can be asked of it.
  const leaving = describeKeptItem({ ...index, leaving: true }, NOW);
  assert.equal(leaving.removable, false);
  assert.ok(leaving.meta.includes(LEAVING));
  assert.equal(describeKeptItem(item({ used: 0 }), NOW).meta, 'not used yet');
  // What a catalog's listing read to count a dataset never opened says so first.
  assert.equal(describeKeptItem(item({ kind: 'parts', listed: true, saves: 40_000 }), NOW).meta, 'only listed · used 1 minute ago · saves 39 KB next open');
  // A dataset's computed data is one row that says how many results it is.
  assert.match(describeKeptKind(item({ kind: 'computed', count: 3 })), /\b3 results\b/);
  assert.match(describeKeptKind(item({ kind: 'computed', count: 1 })), /\b1 result\b/);
  // A file of the library goes by its own name.
  assert.equal(describeKeptItem(item({ kind: 'library', what: 'mine.gmt (your file)' }), NOW).name, 'mine.gmt (your file)');
});

test('a computed result says its method and keys and how many saved states use it; one removed while a tab uses it cannot be again', () => {
  const result = more => ({ id: 'result:p', item: 'computed:00', method: 'umap', keys: ['obsm X_umap', 'uns umap'], bytes: 2_097_152, used: NOW - 60_000, held: false, histories: 0, tabs: 0, ...more });
  const free = describeKeptResult(result({}), NOW);
  for (const said of ['umap', 'obsm X_umap', 'uns umap']) assert.ok(free.name.includes(said), said);
  assert.equal(free.size, describeKeptItem(item({ bytes: 2_097_152 }), NOW).size, 'its size in the words of every row');
  assert.equal(free.removable, true);
  assert.match(describeKeptResult(result({ histories: 2 }), NOW).meta, /\b2 saved states\b/);
  const used = describeKeptResult(result({ held: true, tabs: 1 }), NOW);
  assert.equal(used.removable, true);
  const leaving = describeKeptResult(result({ held: true, leaving: true, tabs: 1, histories: 2 }), NOW);
  assert.equal(leaving.removable, false);
  assert.doesNotMatch(leaving.meta, /saved state/, 'what uses it no longer counts');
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
  // A dataset is named as it was opened or listed (a catalog's name), its file's name kept beside it.
  const named = groupKeptItems([
    item({ id: 'parts:k', kind: 'parts', file: 'k', name: 'kanemaru.zarr', host: 'theislab.github.io' }),
    item({ id: 'gene-index:k', kind: 'gene-index', file: 'k', name: 'kanemaru.zarr', title: 'Developing human heart (Kanemaru)', host: 'theislab.github.io' }),
  ]);
  assert.deepEqual(named.map(group => [group.title, group.name]), [['Developing human heart (Kanemaru)', 'kanemaru.zarr']]);
  assert.equal(groupKeptItems([item({})])[0].title, null);
});

test('an agent names a kept dataset by the name the dialog shows or its file\'s, and two of one name by their hosts', () => {
  const groups = groupKeptItems([
    item({ id: 'parts:a', kind: 'parts', file: 'a', name: 'atlas.h5ad', title: 'Heart atlas', host: 'zenodo.org' }),
    item({ id: 'parts:b', kind: 'parts', file: 'b', name: 'atlas.h5ad', host: 'datasets.example.org' }),
    item({ id: 'parts:c', kind: 'parts', file: 'c', name: 'pbmc.h5ad', host: 'zenodo.org' }),
    item({ id: 'parts:d', kind: 'parts', file: 'd', name: 'pbmc.h5ad', host: 'zenodo.org' }),
  ]);
  const fileOf = (...named) => keptDatasetOf(groups, ...named).file;
  assert.equal(fileOf('Heart atlas'), 'a');
  assert.equal(fileOf('atlas.h5ad', 'zenodo.org'), 'a');
  assert.equal(fileOf('atlas.h5ad', 'datasets.example.org'), 'b');
  // Never one of several: which hosts there are, or, on one host, that only the items' ids tell them apart.
  const refusal = (...named) => { try { fileOf(...named); } catch (error) { return error; } return null; };
  assert.equal(refusal('atlas.h5ad').code, 'ambiguous-dataset');
  assert.ok(['zenodo.org', 'datasets.example.org'].every(host => refusal('atlas.h5ad').message.includes(host)));
  assert.equal(refusal('pbmc.h5ad').code, 'ambiguous-dataset');
  assert.equal(refusal('pbmc.h5ad', 'zenodo.org').code, 'ambiguous-dataset');
  for (const named of [['liver.h5ad'], ['Heart atlas', 'datasets.example.org']]) assert.equal(refusal(...named).code, 'stored-no-such-dataset');

  // The question the person is asked names all of what would go.
  const { describe } = storedActions.find(({ type }) => type === 'stored.remove');
  const asked = describe({ dataset: 'atlas.h5ad', host: 'zenodo.org', saved_states: true, request_spacing: ['slow.example.org'] }, null);
  for (const part of ['atlas.h5ad', 'zenodo.org', 'saved state', 'slow.example.org']) assert.ok(asked.includes(part), asked);
});

test('a saved state is a row of its dataset: its size, what it is, how many steps, when saved', () => {
  // An autosave by its latest step, as Open… and My datasets name it (eight would
  // otherwise read "History kept in this browser · saved today" alike).
  const state = { id: 'a', kind: 'autosave', name: null, lastStep: 'Colored by gene SOX9', dataset: { id: 'atlas', name: 'Lung atlas' }, steps: 3, bytes: 2048, updatedAt: NOW - 2 * 60 * 60 * 1000, openable: true, held: 'none' };
  assert.deepEqual(describeSavedState(state, NOW), {
    name: 'Lung atlas',
    size: '2.0 KB',
    meta: 'Autosave at “Colored by gene SOX9” · 3 steps · changed 2 hours ago',
    removable: true,
  });
  // One an open tab writes is in use, as a kept item a tab uses: it stays until that tab closes, and changes as it works.
  assert.deepEqual(describeSavedState({ ...state, held: 'other-tab' }, NOW), {
    name: 'Lung atlas',
    size: '2.0 KB',
    meta: 'Autosave at “Colored by gene SOX9” · 3 steps · in use by another tab',
    removable: true,
  });
  assert.equal(describeSavedState({ ...state, held: 'this-tab' }, NOW).meta, 'Autosave at “Colored by gene SOX9” · 3 steps · in use by this tab');
  assert.equal(describeSavedState({ ...state, held: 'this-tab', leaving: true }, NOW).removable, false);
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

test('a removal that takes saved states or My datasets asks first and names each of them; any other does not ask', () => {
  const saved = [
    { id: 'n', kind: 'named', name: 'Before clustering', dataset: { id: 'x', name: 'Lung atlas' }, steps: 12, bytes: 1, updatedAt: NOW - DAY, openable: true, held: 'none' },
    { id: 'a', kind: 'autosave', name: null, lastStep: 'Ran UMAP', dataset: { id: 'y', name: 'Heart atlas' }, steps: 3, bytes: 1, updatedAt: NOW - DAY, openable: true, held: 'none' },
  ];
  assert.equal(removalQuestion({ saved: [] }, NOW), null);
  assert.equal(removalQuestion({ saved: [], everything: true }, NOW), null, 'what is read or computed again goes without a question');
  const asked = removalQuestion({ saved, datasets: 2, everything: true }, NOW);
  assert.match(asked.title, /\b2 saved states\b/);
  assert.equal(asked.details.length, 3, 'a line for each saved state, and one for the list of datasets');
  for (const said of ['Lung atlas', 'Before clustering', '12 steps']) assert.ok(asked.details[0].includes(said), said);
  for (const said of ['Heart atlas', 'Ran UMAP', '3 steps']) assert.ok(asked.details[1].includes(said), said);
  assert.match(asked.details[2], /\b2 datasets\b/);
  assert.equal(removalQuestion({ saved: [], datasets: 1 }, NOW).details.length, 1);
  // The autosaves of weeks on a dataset are one line, by the last of them; a save is always named, and first.
  const weeks = [1, 2, 3].map(day => ({ ...saved[1], id: `a${day}`, lastStep: `Step of day ${day}`, updatedAt: NOW - day * DAY }));
  const long = removalQuestion({ saved: [...weeks, saved[0]] }, NOW).details;
  assert.equal(long.length, 2);
  assert.ok(long[0].includes('Before clustering'));
  for (const said of ['Heart atlas', '3 autosaves', 'Step of day 1']) assert.ok(long[1].includes(said), said);
  assert.notEqual(removalQuestion({ saved }, NOW).title, removalQuestion({ saved, everything: true }, NOW).title, 'that the rest goes too is said');
});

test('the question before a removal says what has no way back: whatever no file holds', () => {
  const state = (id, kind, inFile) => ({
    id, kind, name: kind === 'named' ? id : null, lastStep: null, dataset: { id: 'x', name: 'Lung atlas' }, steps: 1, bytes: 1, updatedAt: NOW - DAY, openable: true, held: 'none', inFile,
  });
  const marks = question => question.details.map(line => line.match(/ · (\d+ )?only in this browser$/)?.[0] ?? null);
  const none = removalQuestion({ saved: [state('n', 'named', false), state('a', 'autosave', false)], datasets: 1 }, NOW);
  const some = removalQuestion({ saved: [state('n', 'named', true), state('m', 'named', false), state('a', 'autosave', true), state('b', 'autosave', false)], datasets: 1 }, NOW);
  const all = removalQuestion({ saved: [state('n', 'named', true)] }, NOW);
  assert.equal(new Set([none, some, all].map(question => question.message)).size, 3);
  assert.deepEqual(marks(none), [null, null, null], 'the question says it of all of them at once');
  assert.deepEqual(marks(some), [null, ' · only in this browser', ' · 1 only in this browser', ' · only in this browser']);
  assert.deepEqual(marks(all), [null]);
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

test('a host whose requests a visit starts spaced apart is a row of its own: the host, the spacing and when it was kept; the Stored row names it in its title, and Manage… is there for it alone', async () => {
  const row = describeRememberedPace({ origin: 'https://zenodo.org', paceMs: 1237, at: NOW - 2 * 60 * 60 * 1000 }, NOW);
  assert.equal(row.name, 'Request spacing');
  assert.equal(row.facts, 'zenodo.org · 1.2 s apart · kept 2 hours ago');
  assert.equal(row.host, 'zenodo.org');
  assert.ok(row.title.includes('Forget'), 'the tooltip says what Forget does');
  assert.deepEqual(summarizeKeptStores([], 0, 0, 1), { text: '', title: '1 request spacing' });
  assert.deepEqual(summarizeKeptStores([], 1, 0, 1), { text: '', title: '1 connection speed · 1 request spacing' });
  const line = { root: {}, text: { textContent: '' }, manage: { disabled: true, addEventListener() {}, removeEventListener() {} } };
  await initKeptStoresLine(line, {
    opening: { subscribe: () => () => {} }, changes: () => () => {}, savedChanges: () => () => {}, savedStates: async () => [],
    list: async () => [], place: async () => ({ available: true }), hosts: () => [], paces: () => [{ origin: 'https://zenodo.org', paceMs: 1237, at: NOW }],
  }).refresh();
  assert.equal(line.manage.disabled, false);
  assert.equal(line.text.textContent, 'No results stored');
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
  assert.throws(() => spacedOriginsOf(['zenodo.org', 'github.com'], paces),
    error => error.code === 'stored-no-such-spacing' && error.message.includes('github.com') && error.message.includes('datasets.example.org:8443'));
  assert.throws(() => spacedOriginsOf(['zenodo.org'], []), error => error.name === 'ActionRefused' && error.code === 'stored-no-such-spacing');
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

test('the Stored row: the datasets kept and their bytes; with none, no result; a window without storage says so', async () => {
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
  assert.deepEqual(said([], 1), ['', '1 connection speed']);
  assert.deepEqual(said(items, 1, 2), ['2 datasets · 540 MB kept', '2 datasets · 540 MB · 2 saved states · 1 connection speed']);
  assert.deepEqual(said([], 0, 1), ['1 saved state', '1 saved state']);
  assert.deepEqual(said([], 2, 1), ['1 saved state', '1 saved state · 2 connection speeds']);
  assert.deepEqual(said([], 0), ['', '']);
  // What a catalog's listing read of datasets never opened (the picker's counts) is not a dataset kept: the
  // title names it. A dataset opened after its listing is one dataset, whatever the listing kept of it.
  const listed = [
    item({ id: 'parts:l1', kind: 'parts', file: 'f3', listed: true, bytes: 43_000 }),
    item({ id: 'parts:l2', kind: 'parts', file: 'f4', listed: true, bytes: 29_000 }),
    item({ id: 'parts:l3', kind: 'parts', file: 'f2', listed: true, bytes: 43_000 }),
  ];
  assert.deepEqual(said([...items, ...listed], 1), [
    '2 datasets · 540 MB kept',
    '2 datasets · 540 MB · 2 datasets only listed · 1 connection speed',
  ]);
  assert.deepEqual(said(listed.slice(0, 1)), ['1 dataset only listed', '1 dataset only listed']);
  assert.deepEqual(said(listed.slice(0, 2), 1, 1), ['3 items', '2 datasets only listed · 1 saved state · 1 connection speed']);
  // The library's files are of no dataset: named in the title, alone on the line.
  const library = ['one', 'two'].map(id => item({ id: `library:${id}`, kind: 'library', file: 'cellucid-library' }));
  assert.deepEqual(said([...items, ...library]), ['2 datasets · 540 MB kept', '2 datasets · 540 MB · 2 library files']);
  assert.deepEqual(said(library), ['2 library files', '2 library files']);
  // Nor is a list of datasets; what a link opened counts with its dataset.
  const list = item({ id: 'dataset-list:s', kind: 'dataset-list', file: 's' });
  const link = item({ id: 'link:f1', kind: 'link', file: 'f1', bytes: 0 });
  assert.deepEqual(said([...items, list, link]), ['2 datasets · 540 MB kept', '2 datasets · 540 MB · 1 dataset list']);
  assert.deepEqual(said([list]), ['1 dataset list', '1 dataset list']);
  assert.deepEqual(said([list, ...library]), ['3 items', '1 dataset list · 2 library files']);
  // Never longer than the row holds beside Manage… (the longest wording, with every count large).
  assert.ok(said(items, 99, 99)[0].length <= 26, said(items, 99, 99)[0]);
  const many = Array.from({ length: 99 }, (_, n) => item({ id: `parts:m${n}`, kind: 'parts', file: `m${n}`, listed: true }));
  assert.ok(said(many)[0].length <= 26, said(many)[0]);

  const dom = () => {
    const listeners = new Map();
    return {
      root: {},
      text: { textContent: '' },
      manage: { disabled: true, addEventListener: (type, fn) => listeners.set(type, fn), removeEventListener: () => {} },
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
  assert.equal(kept.manage.disabled, false);

  const speeds = dom();
  await initKeptStoresLine(speeds, { opening, changes, list: async () => [], place: async () => available, hosts: () => remembered }).refresh();
  assert.deepEqual([speeds.text.textContent, speeds.text.title], ['No results stored', 'No results stored · 1 connection speed'], 'a speed measured is nothing stored');
  assert.equal(speeds.manage.disabled, false);

  const none = dom();
  await initKeptStoresLine(none, { opening, changes, list: async () => [], place: async () => available, hosts: () => [] }).refresh();
  assert.equal(none.text.textContent, 'Nothing stored yet', 'the row stays, saying so, while nothing is kept');
  assert.equal(none.manage.disabled, true, 'Manage… has nothing to list');

  // Kept, and not counted on the line: it says no result is, and Manage… lists what there is. It follows each of them.
  const others = [
    { source: 'library', change: 'libraryChanges', kept: [{ id: 'd1' }], title: 'No results stored · My datasets' },
    { source: 'localFiles', change: 'localChanges', kept: [{ id: 'f1' }], title: 'No results stored · My datasets' },
    { source: 'decoders', change: 'changes', kept: 3, none: 0, title: 'No results stored · 3 decoder choices' },
  ];
  for (const { source, change, kept: made, none: before = [], title } of others) {
    const row = dom();
    let now = before;
    let hear = null;
    const line = initKeptStoresLine(row, {
      opening, changes, savedChanges: changes, libraryChanges: changes, localChanges: changes,
      list: async () => [], place: async () => available, hosts: () => [], paces: () => [], savedStates: async () => [],
      library: async () => [], localFiles: async () => [], decoders: async () => 0,
      [change]: listener => { hear = listener; return () => { hear = null; }; },
      [source]: async () => now,
    });
    await line.refresh();
    assert.deepEqual([row.text.textContent, row.manage.disabled], ['Nothing stored yet', true], source);
    now = made;
    hear();
    await line.refresh();
    assert.deepEqual([row.text.textContent, row.text.title, row.manage.disabled], ['No results stored', title, false], source);
    line.destroy();
    assert.equal(hear, null, 'and it hears nothing once gone');
  }

  // A window without storage says so first, even with speeds remembered for this visit.
  const bare = dom();
  await initKeptStoresLine(bare, { opening, changes, list: async () => [], place: async () => ({ available: false }), hosts: () => remembered }).refresh();
  assert.equal(bare.text.textContent, 'Kept for this tab only');
  assert.equal(bare.manage.disabled, false, 'Manage… shows where data is kept');
  let opened = null;
  initKeptStoresLine(bare, { opening, changes, list: async () => [], place: async () => ({ available: false }), hosts: () => [], onManage: opener => { opened = opener; } });
  bare.listeners.get('click')();
  assert.equal(opened, bare.manage, 'Manage… opens the dialog from its button');
});

test('the Stored row reads what is kept once for the changes heard while it reads, never once for each', async () => {
  const { initKeptStoresLine } = await import('../assets/js/app/ui/modules/kept-stores-line.js');
  const element = () => ({ textContent: '', title: '', addEventListener() {}, removeEventListener() {} });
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
  const environment = { navigator: { storage }, location: { origin: 'https://app.cellucid.com' }, indexedDB: createFakeIndexedDB({ acrossMicrotasks: true }), IDBKeyRange: FakeKeyRange };
  const place = await keptStoragePlace(environment);
  assert.equal((await keptStoragePlace({ navigator: { storage }, location: environment.location })).available, false, 'without it nothing is kept past the tab');
  assert.deepEqual(place, {
    origin: 'https://app.cellucid.com',
    available: true,
    estimate: { usage: 1_288_490_188, quota: 64 * 2 ** 30 },
    persisted: false,
    canPersist: true,
  });
  assert.equal(asked, 0, 'never asked to keep it unless the person asks');
  const rows = Object.fromEntries(whereFacts(place).map(row => [row.label, row]));
  assert.equal(rows.Place.value, "this browser's private storage for app.cellucid.com");
  assert.match(rows.Place.title, /^The storage of https:\/\/app\.cellucid\.com in this browser \(its private file system, IndexedDB and localStorage\), inside this browser profile and managed by the browser: not a folder you can open/);
  assert.equal(rows.Holds.value, 'files, saved states, My datasets, connection speeds');
  assert.match(rows.Holds.title, /the saved states of histories, My datasets and the decoder choices in its IndexedDB/);
  // The handles of files to reopen are named only where the browser gives them.
  const withHandles = Object.fromEntries(whereFacts(place, { handles: true }).map(row => [row.label, row]));
  assert.equal(withHandles.Holds.value, 'files, saved states, My datasets, connection speeds');
  assert.match(withHandles.Holds.title, /the saved states of histories, My datasets with the browser's handles of files to reopen and the decoder choices in its IndexedDB/);
  assert.equal(rows['Removed by'].value, 'this dialog, Clear site data, or the browser by itself');
  // What a browser removes by itself is read again but for these, and a file is where they last.
  for (const label of ['Removed by', 'Kept when space is low']) assert.match(rows[label].title, /Saved states and My datasets are nowhere else: Save… /);
  assert.equal(rows.Space.value, "1.2 GB used · 63 GB free (browser's figures)");
  assert.match(rows.Space.title, /The browser's own estimate for this whole site/);
  assert.equal(rows['Kept when space is low'].value, 'no, the browser may clear it');
  // Whether Cellucid itself opens with no network: one row, once the page has asked; none on a page that runs its sources.
  assert.equal(rows['Opens offline'], undefined);
  const offline = (opening, bytes) => whereFacts(place, { offline: { opening, bytes } }).find(row => row.label === 'Opens offline');
  assert.equal(offline('kept', 14 * 2 ** 20).value, 'yes · 14 MB', 'with the room the app\'s own files take');
  assert.equal(offline('later', 3 * 2 ** 20).value, 'from a later visit · 3.0 MB');
  assert.equal(offline('refused', 0).value, 'no, this browser does not keep Cellucid');
  assert.match(offline('refused', 0).title, /a private window, an address without https, or no room/);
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
    { navigator: {}, location: { origin: 'https://app.cellucid.com' } },
    { navigator: { storage: { ...storage, getDirectory: async () => { throw new DOMException('denied', 'SecurityError'); } } } },
  ]) {
    const none = await keptStoragePlace(bare);
    assert.equal(none.available, false);
    assert.equal(none.canPersist, false);
    assert.deepEqual(whereFacts(none).map(row => [row.label, row.value]), [['Place', 'This browser window keeps data only until the tab closes']]);
    // Such a window can keep Cellucid itself for as long as it is open, and says so.
    const offlineThere = (opening, bytes) => whereFacts(none, { offline: { opening, bytes } }).map(row => row.value).slice(1);
    assert.deepEqual(offlineThere('kept', 14 * 2 ** 20), ['yes, until the tab closes · 14 MB']);
    assert.deepEqual(offlineThere('refused', 0), ['no, this browser does not keep Cellucid']);
  }
  assert.equal(await keepKeptStoresWhenSpaceIsLow({ navigator: {} }), false);
  assert.equal(await keepKeptStoresWhenSpaceIsLow({ navigator: { storage: { persist: async () => { throw new Error('refused'); } } } }), false);
});

/**
 * The dataset a start goes on with (`assets/js/app/library/last-dataset.js`):
 * the one this tab showed, else the one opened last; opened by itself only
 * where that takes no click and no other tab writes its work, and never a
 * sample.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { lastDatasetToOpen, rememberTabDataset, tabDataset } from '../assets/js/app/library/last-dataset.js';

const entry = (id, kind, others = []) => {
  const record = { id, source: { kind, dataset: id } };
  return { ...record, ways: [record, ...others] };
};
const LINK = entry('lung', 'link');
const SERVER = entry('served', 'remote');
const FILE = entry('cells', 'file');
const SAMPLE = entry('suo', 'sample');
const free = { tab: undefined, readable: async () => true, elsewhere: async () => false };

test('the one opened last, where it opens with no click: a link, a server, a file the page may still read; never a sample', async () => {
  assert.equal(await lastDatasetToOpen([LINK, FILE], free), LINK);
  assert.equal(await lastDatasetToOpen([SERVER, FILE], free), SERVER);
  assert.equal(await lastDatasetToOpen([FILE, LINK], free), FILE);
  assert.equal(await lastDatasetToOpen([FILE, LINK], { ...free, readable: async () => false }), null, 'no other in its place');
  assert.equal(await lastDatasetToOpen([SAMPLE, LINK], free), null);
  assert.equal(await lastDatasetToOpen([], free), null);
});

test('a tab comes back to its own dataset, and to none where it showed none', async () => {
  assert.equal(await lastDatasetToOpen([LINK, SERVER], { ...free, tab: 'served' }), SERVER);
  // The same dataset, opened from elsewhere since: it opens from there.
  const both = entry('lung', 'link', [entry('served', 'remote')]);
  assert.equal(await lastDatasetToOpen([FILE, both], { ...free, tab: 'served' }), both);
  assert.equal(await lastDatasetToOpen([LINK, SERVER], { ...free, tab: null }), null);
  assert.equal(await lastDatasetToOpen([LINK, SERVER], { ...free, tab: 'forgotten since' }), null);
});

test('one another tab writes the work of, or one the browser cannot tell of, waits for the person', async () => {
  assert.equal(await lastDatasetToOpen([LINK], { ...free, elsewhere: async asked => asked === LINK }), null);
  assert.equal(await lastDatasetToOpen([FILE], { ...free, readable: async () => { throw new Error('denied'); } }), null);
  assert.equal(await lastDatasetToOpen([LINK], { ...free, elsewhere: async () => { throw new Error('no answer'); } }), null);
});

test('a tab notes what it shows in its own storage: a dataset, none, and nothing noted are told apart', () => {
  const values = new Map();
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) };
  assert.equal(tabDataset(storage), undefined);
  rememberTabDataset('lung', storage);
  assert.equal(tabDataset(storage), 'lung');
  rememberTabDataset(null, storage);
  assert.equal(tabDataset(storage), null);
  const blocked = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  rememberTabDataset('lung', blocked);
  assert.equal(tabDataset(blocked), undefined);
  assert.equal(tabDataset(null), undefined);
});

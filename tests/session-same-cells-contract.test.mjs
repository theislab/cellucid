/**
 * Whether the dataset shown holds the cells a session was saved on, each at
 * its position (`assets/js/app/session/same-cells.js`): told by the number of
 * the file's cells and by the cell-order digest the session keeps, never by
 * the dataset's id; whichever cells are open; and what differs is named, never
 * a cause. The dataset is the same with as many genes too. Two headers are compared without a read, and say when they do not
 * tell. The digest of cells that are not open is the reader's
 * (`session-cell-order-digest-contract.test.mjs`); a replay's use of the
 * answer is `history-replay-cells-and-versions.test.mjs`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { cellsApart, cellsHere, cellsOfHeadersAgree, datasetHere, datasetsOfHeadersAgree, holdingsOf } from '../assets/js/app/session/same-cells.js';
import { cellOrderDigest } from '../assets/js/data/cell-order-digest.js';
import { KEYED_LAYOUTS, cellSubsetOf, headerOf, keyedEmbeddings, keyedMapping, makeDatasetState, positionsForCellOrder } from './helpers/session-dataset.mjs';

const ORDER = [0, 1, 2, 3, 4, 5];
/** A dataset of `cellOrder`'s cells: the cell at each position. */
const dataset = (cellOrder, options = {}) => makeDatasetState({ cellOrder, pages: [], ...options });

test('the cells are the same when their number and the digest are: the dataset\'s id says nothing', async () => {
  const header = await headerOf(dataset(ORDER));
  assert.deepEqual(await cellsHere(dataset(ORDER), header), { same: true });
  const renamed = { ...header, datasetFingerprint: { ...header.datasetFingerprint, datasetId: 'another', name: 'Another' } };
  assert.deepEqual(await cellsHere(dataset(ORDER), renamed), { same: true }, 'the same cells under another id');

  // Under one id: fewer cells, as many others, the same in another order.
  assert.deepEqual(await cellsHere(dataset([0, 2, 4]), header), { same: false, why: 'count', there: 6, here: 3 });
  const map = { same: false, why: 'map', embedding: { key: 'X_umap_3d', columns: [0, 1, 2] } };
  assert.deepEqual(await cellsHere(dataset([6, 7, 8, 9, 10, 11]), header), map);
  assert.deepEqual(await cellsHere(dataset([1, 0, 2, 3, 4, 5]), header), map);
  // Another map in view: the one the session names is the one compared.
  assert.deepEqual(await cellsHere(dataset(ORDER, { liveLayoutKey: 'X_tsne_2d' }), header), { same: true });
});

test('the dataset is the one a session was saved on when its cells and its genes are, however each was opened', async () => {
  const header = await headerOf(dataset(ORDER));
  const elsewhere = { ...header, datasetFingerprint: { ...header.datasetFingerprint, datasetId: 'url:https%3A%2F%2Fexample.org%2Fpancreas.h5ad' } };
  assert.equal(await datasetHere(dataset(ORDER), elsewhere), true);
  assert.equal(await datasetHere(dataset(ORDER, { liveLayoutKey: 'X_tsne_2d' }), elsewhere), true);
  assert.equal(await datasetHere(dataset([1, 0, 2, 3, 4, 5]), header), false, 'one id, other cells');
  const moreGenes = { ...elsewhere, datasetFingerprint: { ...elsewhere.datasetFingerprint, varCount: elsewhere.datasetFingerprint.varCount + 1 } };
  assert.equal(await datasetHere(dataset(ORDER), moreGenes), false, 'the same cells with other genes');
  const none = dataset(ORDER);
  none.cellIdentity = null;
  assert.equal(await datasetHere(none, header), false, 'nothing is open');

  assert.equal(datasetsOfHeadersAgree(header, elsewhere), true);
  assert.equal(datasetsOfHeadersAgree(header, moreGenes), false);
  assert.equal(datasetsOfHeadersAgree(header, await headerOf(dataset([1, 0, 2, 3, 4, 5]))), false);
  assert.equal(datasetsOfHeadersAgree(header, await headerOf(dataset(ORDER, { liveLayoutKey: 'X_tsne_2d' }))), null);
  // A list of datasets tells counts from their log1p, and other genes or another order of them, which a session opens on alike.
  const written = log1p => ({ getLog1pReading: () => ({ log1p }) });
  assert.equal(holdingsOf(header, written(false), 'genes'), holdingsOf(elsewhere, written(false), 'genes'));
  assert.notEqual(holdingsOf(header, written(false), 'genes'), holdingsOf(elsewhere, written({ base: null }), 'genes'));
  assert.notEqual(holdingsOf(header, written(false), 'genes'), holdingsOf(elsewhere, written(false), 'other genes'));
});

test('a map that is not there, or that a computation made here, is no evidence; without a map the names tell', async () => {
  const header = await headerOf(dataset(ORDER, { liveLayoutKey: 'X_umap_2d' }));
  const without = dataset(ORDER, {
    layouts: KEYED_LAYOUTS.filter(layout => layout.layoutKey === 'X_tsne_2d'), liveLayoutKey: 'X_tsne_2d',
    mapping: keyedMapping({ embeddings: keyedEmbeddings(['X_tsne_2d'], { d2: 'X_tsne_2d' }) }),
  });
  const lacks = { same: false, why: 'no-map', embedding: { key: 'X_umap_2d', columns: [0, 1] } };
  assert.deepEqual(await cellsHere(without, header), lacks);
  const computed = dataset(ORDER);
  computed.isComputedArray = (slot, key) => slot === 'obsm' && key === 'X_umap_2d';
  assert.deepEqual(await cellsHere(computed, header), lacks);

  const byName = { ...header, datasetFingerprint: { ...header.datasetFingerprint, cellOrder: { embedding: null, dimension: null, digest: await dataset(ORDER).dimensionManager.getCellOrderDigest(null) } } };
  assert.deepEqual(await cellsHere(dataset(ORDER), byName), { same: true });
  assert.deepEqual(await cellsHere(dataset([1, 0, 2, 3, 4, 5]), byName), { same: false, why: 'names' });
});

test('a session saved on some of a file\'s cells is compared over those, open or not', async () => {
  const kept = Uint32Array.of(1, 3, 4);
  const header = {
    ...await headerOf(dataset([1, 3, 4])),
    cells: cellSubsetOf(6, kept),
  };
  // The digest names each cell by its position in the file, as the reader takes it over a subsample.
  header.datasetFingerprint = { ...header.datasetFingerprint, cellOrder: { ...header.datasetFingerprint.cellOrder, digest: cellOrderDigest(positionsForCellOrder([1, 3, 4]), 3, kept) } };
  assert.deepEqual(await cellsHere(dataset(ORDER), header), { same: true }, 'every cell open here');
  assert.equal((await cellsHere(dataset([0, 3, 1, 2, 4, 5]), header)).why, 'map', 'those cells are elsewhere here');
  assert.deepEqual(await cellsHere(dataset([1, 3, 4]), header), { same: false, why: 'count', there: 6, here: 3 },
    'as many as were open there, in a file of fewer');
});

test('two headers: the same, not the same, or not told, with nothing read', async () => {
  const header = await headerOf(dataset(ORDER));
  assert.equal(cellsOfHeadersAgree(header, await headerOf(dataset(ORDER))), true);
  assert.equal(cellsOfHeadersAgree(header, await headerOf(dataset([0, 2, 4]))), false);
  assert.equal(cellsOfHeadersAgree(header, await headerOf(dataset([1, 0, 2, 3, 4, 5]))), false);
  // Taken over another map, or on other cells of the file: neither says the two apart, or alike.
  assert.equal(cellsOfHeadersAgree(header, await headerOf(dataset(ORDER, { liveLayoutKey: 'X_tsne_2d' }))), null);
  assert.equal(cellsOfHeadersAgree(header, { ...header, cells: cellSubsetOf(6, Uint32Array.of(1, 3, 4)) }), null);
});

test('each answer that the cells are not the same is told in its own words, naming the map and both counts', () => {
  const embedding = { key: 'X_umap', columns: [0, 1] };
  const told = [
    { same: false, why: 'count', there: 3000, here: 1500 }, { same: false, why: 'map', embedding }, { same: false, why: 'no-map', embedding },
    { same: false, why: 'names' }, { same: false, why: 'unsaid' },
  ].map(cellsApart);
  assert.equal(new Set(told).size, told.length);
  assert.ok(told[0].includes('3,000') && told[0].includes('1,500'), told[0]);
  assert.ok(told[1].includes('X_umap') && told[2].includes('X_umap'));
});

/**
 * The files a dataset list converted where nothing can be stored
 * (`data/listed-stores.js`): counted in the memory model while the page
 * holds them, let go oldest first when memory is short, and the next
 * opening's to take. How a listing hands one over and an opening uses it is
 * `tests/transcode-cache-contract.test.mjs`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { holdListedStore, takeListedStores } from '../assets/js/data/listed-stores.js';
import {
  heldBytes, onMemoryReleased, releaseResidentMemory, resetMemoryModel, residencyBudgetBytes, setWorkingSet,
} from '../assets/js/data/memory-budget.js';

const MiB = 1024 ** 2;

/** A store of `bytes` as the reader worker hands it over: its blobs say their size, and hold nothing here. */
const storeOf = (key, bytes) => ({ key, manifest: {}, blobs: new Map([['derived', { size: bytes - 10 }], ['file', { size: 10 }]]) });
const keys = () => takeListedStores().map(store => store.key);

test.afterEach(() => {
  takeListedStores();
  resetMemoryModel();
});

test('what the page holds is counted, once a file, until an opening takes it', () => {
  const before = heldBytes();
  holdListedStore(storeOf('a', 3 * MiB));
  holdListedStore(storeOf('b', 5 * MiB));
  assert.equal(heldBytes() - before, 8 * MiB);
  // The same file listed again (a catalog refreshed) stands in the first's place.
  holdListedStore(storeOf('a', 4 * MiB));
  assert.equal(heldBytes() - before, 9 * MiB);
  assert.deepEqual(keys(), ['b', 'a']);
  assert.equal(heldBytes(), before, 'taken: the page holds none of them');
  assert.deepEqual(keys(), []);
});

test('over the budget the ones converted first go; memory given back lets them all go, saying so', () => {
  const released = [];
  const stop = onMemoryReleased(event => released.push(...event.released));
  const budget = residencyBudgetBytes('columnIndex');
  const size = Math.floor(budget / 2) - MiB;
  for (const key of ['a', 'b', 'c']) holdListedStore(storeOf(key, size));
  assert.ok(heldBytes() <= budget);
  // Another dataset drawn leaves the caches less: only the last still fits.
  setWorkingSet('test', residencyBudgetBytes('columnIndex') * 32 / 11 * 0.4);
  assert.equal(heldBytes(), size);
  assert.equal(released.length, 1);
  releaseResidentMemory('caches', 'hidden');
  assert.equal(heldBytes(), size, 'a page only hidden keeps what a pass over the file made');
  releaseResidentMemory('all', 'frozen');
  assert.equal(heldBytes(), 0);
  assert.equal(released.length, 2);
  assert.deepEqual(keys(), []);
  stop();
});

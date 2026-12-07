/**
 * An embedding and a neighbor graph pushed from a notebook
 * (`embedding.push`, `graph.push`, `app/compute/pushes.js`), on the compute
 * page: a dataset with its real reader, computed store and `computed`
 * domain, Compute installed as the page installs it (`installCompute`: its
 * landing, its queue, its one maker), under a real history:
 *
 * - what the actions take: typed arrays as a binary frame carries them and
 *   plain lists as a tool call does, and what they refuse, each in a
 *   sentence (another dataset, a key the file stores or a computation wrote,
 *   rows that do not fit their cells, a graph that is not symmetric);
 * - a push is a result of the method `pushed`: stored on its cells' rows
 *   whatever order they were named in, presented by the reader, listed by
 *   the data mapping, replaced by a later push under its key, the same
 *   result when the same arrays are pushed again;
 * - its step names its arrays and the history's pool holds them; undo and
 *   redo present each state's arrays;
 * - shown when asked, by the landing every computed result has, and its
 *   outcome says what that landing did (its notes, and with show whether
 *   it was shown), as its action's result schema says; listed as a row that
 *   offers no Run again;
 * - a pushed result the computed store let go is stored again from the
 *   step's parameters, read back from the pool's storage, by the page's one
 *   maker, at the first read of its values.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { computeActions } from '../assets/js/app/actions/definitions/compute.js';
import { schemaProblem } from '../assets/js/app/actions/schema.js';
import { recipeRows } from '../assets/js/app/compute/describe.js';
import { PUSHED_METHOD, RESULT_METHODS, resultMethodOf } from '../assets/js/app/compute/methods/index.js';
import { createPushes } from '../assets/js/app/compute/pushes.js';
import { STRUCTURES } from '../assets/js/app/compute/structures.js';
import { canonicalEmbeddingId } from '../assets/js/data/data-mapping.js';
import { createHistoryStore } from '../assets/js/app/history/autosave-store.js';
import { poolStorage } from '../assets/js/app/history/autosave.js';
import { createValuePool } from '../assets/js/app/history/value-pool.js';
import { keptCatalog } from '../assets/js/data/kept/catalog.js';
import { removeComputedResults } from '../assets/js/data/kept/computed-results.js';
import { openComputePage } from './helpers/compute-page.mjs';
import { memoryDatabase, sharedLocks } from './helpers/memory-history-database.mjs';

/**
 * The compute page (the planted dataset, the real dispatcher, Compute installed with its queue, its landing and its
 * one maker) under a history whose pool moves every array it may out of memory.
 */
async function pushPage(t) {
  const pool = createValuePool({ storage: poolStorage(createHistoryStore(memoryDatabase()), { locks: sharedLocks() }), budgetBytes: () => 0 });
  const page = await openComputePage(t, { pool });
  return { ...page, pool };
}

/** A push's outcome as its action's result schema says it (the catalog the packages and the agents read). */
function answersAsDeclared(type, outcome) {
  assert.equal(schemaProblem(computeActions.find(action => action.type === type).result, outcome, 'result'), null, type);
}

const presented = async page => (await page.client.mounted()).results.flatMap(result => result.elements.map(element => `${element.slot}/${element.key}`)).sort();
const obsmKeys = page => page.state.getMappingCandidates().obsm.map(item => item.key);
const obspKeys = page => page.state.getMappingCandidates().obsp.map(item => item.key);

/** A 2-D embedding of `n` cells no two of which share a row. */
function coordinates(n, dimensions = 2, scale = 1) {
  return Float32Array.from({ length: n * dimensions }, (_, i) => Math.fround(Math.cos(i * 0.37) * scale + i / n));
}

/** A ring among `n` cells in compressed rows: each cell with the one before and the one after, weight 0.5 and 1. */
function ring(n, cells = null) {
  const at = i => (cells === null ? i : cells[i]);
  const indptr = Uint32Array.from({ length: n + 1 }, (_, row) => row * 2);
  const indices = new Uint32Array(n * 2);
  const data = new Float32Array(n * 2);
  for (let row = 0; row < n; row++) {
    const before = (row + n - 1) % n;
    const after = (row + 1) % n;
    // Rows as a notebook may send them: not sorted by column.
    indices.set([at(after), at(before)], row * 2);
    data.set([weight(row, after, n), weight(row, before, n)], row * 2);
  }
  return { indptr, indices, data };
}
const weight = (a, b, n) => ((Math.min(a, b) === 0 && Math.max(a, b) === n - 1) || Math.min(a, b) % 2 === 0 ? 1 : 0.5);

/** Remove a kept result's bytes from this browser, as a person making room does. */
async function forget(page, id) {
  const kept = (await keptCatalog(page.disk.environment).list()).find(record => record.id === id);
  assert.deepEqual(await removeComputedResults([`result:${kept.path}`], page.disk.environment), { removed: 1, held: 0 });
}

test('the pushed method is a result\'s method and nothing Compute offers: its outputs are structures, its recipe reads in words', () => {
  assert.equal(RESULT_METHODS.at(-1), PUSHED_METHOD);
  assert.equal(resultMethodOf('pushed'), PUSHED_METHOD);
  assert.equal(computeActions.some(action => action.type === 'compute.pushed'), false, 'no action computes a pushed array');
  for (const output of PUSHED_METHOD.outputs) assert.equal(STRUCTURES[output.structure].slot, output.slot);
  const rows = recipeRows({
    method: 'pushed', params: { dimensions: 2, arrays: { values: 'Float32Array:6:ab', cells: null } }, inputs: [], scope: { cells: null, n: 3 }, seed: null, keys: { embedding: 'X_tsne' },
  });
  assert.deepEqual(rows[0], { name: 'Method', value: 'Pushed array' });
  assert.deepEqual(rows.at(-1), { name: 'Written as', value: 'obsm[\'X_tsne\']' });
});

test('an embedding pushed for every cell is stored, presented and listed; pushed again it is the same result, other values replace it; undo and redo follow', async t => {
  const page = await pushPage(t);
  const { act, step, history, n } = page;
  const before = obsmKeys(page);
  const values = coordinates(n);
  const first = await act('embedding.push', { key: 'X_tsne', n_obs: n, cells: null, dimensions: 2, values });
  assert.deepEqual({ ...first, result: null }, { result: null, name: 'X_tsne', arrays: [{ slot: 'obsm', key: 'X_tsne' }], cells: n, notes: [] });
  answersAsDeclared('embedding.push', first);
  assert.match(first.result, /^[0-9a-f]{64}$/);
  assert.deepEqual(await presented(page), ['obsm/X_tsne']);
  assert.deepEqual(obsmKeys(page).filter(key => !before.includes(key)), ['X_tsne'], 'the data mapping lists it as an array of the dataset');
  const mounted = page.computed.value().results[0];
  assert.deepEqual([mounted.method, mounted.elements[0].structure, mounted.asked], ['pushed', 'obsm.embedding', { type: 'embedding.push', v: 1, params: { key: 'X_tsne', n_obs: n, dimensions: 2 } }]);
  assert.equal(JSON.stringify(page.computed.value()).includes('"values":['), false, 'the state\'s value holds no array');
  const read = await page.adapter.computedRead(first.result, { slot: 'obsm', key: 'X_tsne' });
  assert.deepEqual(read.parts.values, values);

  // The step names its arrays; the pool holds them, out of memory once nothing shown uses them.
  const pushed = [...history.active.steps.values()].find(each => each.type === 'embedding.push');
  assert.match(pushed.params.values.$array, /^Float32Array:/);
  assert.equal(pushed.label, `Added the embedding X_tsne (${n} cells, 2 dimensions)`);
  await page.pool.settled();
  assert.equal(page.pool.byteLength(), 0);

  // The same arrays as a plain list (an agent's call) are the same result: nothing changes, no step.
  assert.equal(await step('embedding.push', { key: 'X_tsne', n_obs: n, cells: null, dimensions: 2, values: Array.from(values) }), null);

  // Other values under the key replace it, as one step; undo presents the first again.
  const second = await act('embedding.push', { key: 'X_tsne', n_obs: n, cells: null, dimensions: 2, values: coordinates(n, 2, 3) });
  assert.notEqual(second.result, first.result);
  assert.deepEqual(page.computed.value().results.map(result => result.id), [second.result]);
  await history.undo();
  assert.deepEqual(page.computed.value().results.map(result => result.id), [first.result]);
  assert.deepEqual((await page.adapter.computedRead(first.result, { slot: 'obsm', key: 'X_tsne' })).parts.values, values);
  await history.undo();
  assert.deepEqual(await presented(page), []);
  assert.deepEqual(obsmKeys(page), before);
  await history.redo();
  assert.deepEqual(await presented(page), ['obsm/X_tsne']);
});

test('rows named for some cells in any order land on those cells; what does not fit is refused in a sentence', async t => {
  const page = await pushPage(t);
  const { act, n } = page;
  const cells = Uint32Array.from([7, 2, 11, 5]);
  const values = Float32Array.from([70, 71, 72, 20, 21, 22, 110, 111, 112, 50, 51, 52]);
  const pushed = await act('embedding.push', { key: 'X_some', n_obs: n, cells, dimensions: 3, values });
  assert.equal(pushed.cells, 4);
  const read = await page.adapter.computedRead(pushed.result, { slot: 'obsm', key: 'X_some' });
  assert.deepEqual(read.parts.values, Float32Array.from([20, 21, 22, 50, 51, 52, 70, 71, 72, 110, 111, 112]), 'stored on the scope\'s rows: its cells ascending');
  assert.equal(page.computed.value().results[0].recipe.scope.n, 4);
  assert.match(page.computed.value().results[0].recipe.scope.cells, /\S/);

  const file = obsmKeys(page).find(key => key !== 'X_some');
  const refusals = [
    [{ key: 'X_other', n_obs: n + 1, cells: null, dimensions: 2, values: coordinates(n + 1) }, /belongs to another dataset/],
    [{ key: file, n_obs: n, cells: null, dimensions: 2, values: coordinates(n) }, /The dataset holds obsm\[.*\], or a name that differs from it only in letter case; push the embedding under another key/],
    // The names rule of every computed key: another letter case of a stored key names the same folder.
    [{ key: file.toUpperCase() === file ? file.toLowerCase() : file.toUpperCase(), n_obs: n, cells: null, dimensions: 2, values: coordinates(n) }, /The dataset holds obsm\[.*\], or a name that differs from it only in letter case/],
    [{ key: 'X_short', n_obs: n, cells: null, dimensions: 2, values: coordinates(n - 1) }, /are needed/],
    [{ key: 'X_twice', n_obs: n, cells: [3, 1, 3], dimensions: 2, values: [0, 0, 1, 1, 2, 2] }, /names the cell at position 3 twice/],
    [{ key: 'X_out', n_obs: n, cells: [1, n], dimensions: 2, values: [0, 0, 1, 1] }, /outside the \d+ cells of the dataset/],
    [{ key: 'X_inf', n_obs: n, cells: [1], dimensions: 2, values: [0, Infinity] }, /infinite coordinate|is not finite|must be/],
    [{ key: 'X_four', n_obs: n, cells: [1], dimensions: 4, values: [0, 0, 0, 0] }, /dimensions/],
  ];
  for (const [params, sentence] of refusals) await assert.rejects(act('embedding.push', params), sentence, JSON.stringify(Object.keys(params)));
  assert.deepEqual(await presented(page), ['obsm/X_some'], 'a refused push adds nothing');
});

test('a graph pushed in rows is checked as a stored graph is, stored among its cells, listed and replaced; one that is not symmetric is refused', async t => {
  const page = await pushPage(t);
  const { act, history, n } = page;
  const before = obspKeys(page);
  const whole = ring(n);
  const pushed = await act('graph.push', { key: 'pushed_connectivities', n_obs: n, cells: null, ...whole });
  assert.deepEqual({ ...pushed, result: null }, { result: null, name: 'pushed_connectivities', arrays: [{ slot: 'obsp', key: 'pushed_connectivities' }], cells: n, edges: n * 2, notes: [] });
  answersAsDeclared('graph.push', pushed);
  assert.deepEqual(obspKeys(page).filter(key => !before.includes(key)), ['pushed_connectivities']);
  const read = await page.adapter.computedRead(pushed.result, { slot: 'obsp', key: 'pushed_connectivities' });
  assert.equal(read.parts.indices.length, n * 2);
  assert.deepEqual(Array.from(read.parts.indices.subarray(2, 4)), [0, 2], 'each row\'s entries in the order of their columns');
  assert.deepEqual(page.computed.value().results[0].elements[0].structure, 'obsp.connectivities');
  const made = [...history.active.steps.values()].find(each => each.type === 'graph.push');
  assert.equal(made.label, `Added the neighbor graph pushed_connectivities (${n} cells, ${n * 2} entries)`);
  assert.deepEqual(Object.keys(made.params).filter(key => made.params[key]?.$array !== undefined).sort(), ['data', 'indices', 'indptr']);

  // Among some cells, named out of order: rows and neighbors land on the scope's rows.
  const cells = Uint32Array.from([9, 3, 6, 0]);
  const some = await act('graph.push', { key: 'some_graph', n_obs: n, cells, ...ring(4, cells) });
  assert.equal(some.cells, 4);
  const among = await page.adapter.computedRead(some.result, { slot: 'obsp', key: 'some_graph' });
  assert.deepEqual(Array.from(among.parts.indptr), [0, 2, 4, 6, 8]);
  // Scope rows: cell 0, 3, 6, 9; the ring 9-3-6-0-9 is rows 3-1-2-0-3.
  assert.deepEqual(Array.from(among.parts.indices), [2, 3, 2, 3, 0, 1, 0, 1]);

  const oneWay = { indptr: Uint32Array.from({ length: n + 1 }, (_, row) => Math.min(row, 1)), indices: Uint32Array.from([1]), data: Float32Array.from([1]) };
  await assert.rejects(act('graph.push', { key: 'bad', n_obs: n, cells: null, ...oneWay }), /is not one Cellucid can show: .*symmetric/);
  await assert.rejects(act('graph.push', { key: 'bad', n_obs: n, cells: [0, 1], indptr: [0, 1, 2], indices: [1, 5], data: [1, 1] }), /names the cell at position 5 as a neighbor, which is not one of its 2 cells/);
  await assert.rejects(act('graph.push', { key: 'bad', n_obs: n, cells: null, indptr: [0, 1], indices: [1], data: [1] }), /one more than its cells are needed/);
  if (before.length > 0) {
    await assert.rejects(act('graph.push', { key: before[0], n_obs: n, cells: null, ...whole }), /The dataset's file stores obsp\[.*\]; push the neighbor graph under another key/);
  }
});

test('with Compute installed: a pushed array lands as a computed one, its row offers no Run again, and removed from the store it is made again at the first read of its values', async t => {
  const page = await pushPage(t);
  const { act, compute, n } = page;
  const values = coordinates(n);
  const events = [];
  compute.queue.subscribe(event => events.push(event.kind));

  // Landed as a computed embedding is: enabled in the data mapping, so every view's picker offers it (a view
  // that shows it is the browser walk's: this page draws nothing).
  const pushed = await act('embedding.push', { key: 'X_tsne', n_obs: n, cells: null, dimensions: 2, values });
  assert.ok(page.state.getDataMapping().embeddings.enabled.some(each => each.key === 'X_tsne'));
  // A pushed graph asked to be shown is the mapped neighbor graph.
  const graph = await act('graph.push', { key: 'pushed_graph', n_obs: n, cells: null, ...ring(n), show: true });
  assert.equal(page.state.getDataMapping().knn, 'pushed_graph');
  // Its outcome says what the landing did with show, as a computation's does: shown as asked, nothing to note.
  assert.deepEqual([graph.notes, graph.shown], [[], true]);
  answersAsDeclared('graph.push', graph);
  assert.equal(Object.hasOwn(pushed, 'shown'), false, 'not asked to show it, a push says nothing of showing');

  // Listed with the computed results: its method, its state, what shows it; nothing to run again.
  const rows = compute.results();
  assert.deepEqual(rows.map(row => [row.result, row.method, row.title, row.family, row.state, row.asked]), [
    ['obsm/X_tsne', 'pushed', 'pushed array', null, 'ready', null], ['obsp/pushed_graph', 'pushed', 'pushed array', null, 'ready', null],
  ]);
  assert.deepEqual(compute.showActions(rows[0]).map(action => [action.label, action.type]), [['Show', 'view.embedding.set']]);
  assert.deepEqual(compute.showActions(rows[1]).map(action => [action.type, action.params]), [['mapping.set', { knn: rows[1].elements[0].key }]]);
  const details = compute.result('obsp/pushed_graph');
  assert.deepEqual([details.reference, details.referenceLine, details.differsFromReference, details.cite, details.notes], [null, '', [], [], []]);
  assert.deepEqual(details.summaryRows.map(row => [row.key, row.value]), [['cells', n], ['edges', n * 2]]);
  assert.deepEqual(details.recipe[0], { name: 'Method', value: 'Pushed array' });
  const listed = await act('compute.list', {});
  assert.deepEqual(listed.results.map(row => [row.result, row.method, row.state]), [['obsm/X_tsne', 'pushed', 'ready'], ['obsp/pushed_graph', 'pushed', 'ready']]);
  assert.equal((await act('compute.result', { result: 'obsm/X_tsne' })).method, 'pushed');

  // A computation reads a pushed graph as it reads a computed one.
  const leiden = await act('compute.leiden', { graph: 'pushed_graph' });
  assert.equal(leiden.cells, n);
  await compute.queue.whenIdle();

  // Leave the states that present it, lose the stored copy (storage was short), come back: presented, not made.
  await page.pool.settled();
  const steps = page.history.active.steps.size;
  const head = page.history.active.headId;
  const first = [...page.history.active.steps.values()].find(each => each.type === 'embedding.push');
  await page.history.jump(first.parent);
  await forget(page, pushed.result);
  events.length = 0;
  const reads = page.pool.stats().read;
  await page.history.jump(head);
  assert.equal(compute.results().find(row => row.result === 'obsm/X_tsne').state, 'not-made', 'a move stores nothing');
  // The first read of its values has it made by the page's maker, and is then answered.
  assert.deepEqual(await page.adapter._loader.readObsmColumns('X_tsne', [0, 1]), values);
  assert.equal(compute.results().find(row => row.result === 'obsm/X_tsne').state, 'ready');
  assert.equal(page.computed.statusOf(pushed.result).made, true);
  assert.ok(page.pool.stats().read > reads, 'from the step\'s parameters, read back from the pool\'s storage');
  assert.deepEqual(events, [], 'no run joined the queue: nothing is computed for a pushed array');
  assert.equal(page.history.active.steps.size, steps, 'and no step was made');
  assert.equal(graph.edges, n * 2);
});

test('a result whose embedding the view in focus shows is said to be shown, asked or not: a push and a computation alike', async t => {
  const page = await pushPage(t);
  const { act, n } = page;
  // What the view in focus shows, by its layout key (this page draws nothing: the walk of a view that takes the
  // first embedding landed is the browser's).
  let shows = null;
  page.state.getViewLayoutKey = () => shows;
  const pushed = values => act('embedding.push', { key: 'X_tsne', n_obs: n, cells: null, dimensions: 2, values });

  const unshown = await pushed(coordinates(n));
  assert.equal(Object.hasOwn(unshown, 'shown'), false, 'the view shows no embedding of it');
  shows = canonicalEmbeddingId('X_tsne', [0, 1], { width: 2 });
  const shown = await pushed(coordinates(n, 2, 3));
  assert.equal(shown.shown, true);
  answersAsDeclared('embedding.push', shown);

  const before = await act('compute.umap', { maxiter: 10 });
  assert.equal(Object.hasOwn(before, 'shown'), false, 'the view shows the pushed embedding, not the UMAP');
  shows = canonicalEmbeddingId('X_umap', [0, 1], { width: 2 });
  assert.equal((await act('compute.umap', { maxiter: 12, if_exists: 'replace' })).shown, true);
  // A view whose layout is not published yet shows nothing.
  page.state.getViewLayoutKey = () => { throw new RangeError('Layout state is not published for view "live".'); };
  assert.equal(Object.hasOwn(await pushed(coordinates(n)), 'shown'), false);
});

test('a pushed result no step of the open history names cannot be made again, and says to push it again', async () => {
  const pushes = createPushes({ state: {}, computed: {}, getAdapter: () => null, getHistory: () => null, catalog: {} });
  await assert.rejects(pushes.make({ id: 'f'.repeat(64) }), error => error.code === 'unavailable' && /push it again from the notebook/.test(error.message));
});

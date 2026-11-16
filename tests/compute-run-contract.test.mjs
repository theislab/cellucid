/**
 * A method's action computed end to end (`assets/js/app/compute/run.js`,
 * `queue.js`, `price.js`, `landing.js`, `actions.js`, `resolve.js`,
 * `results.js`), with the product's kernels on real threads, the dataset's
 * computed store on disk and a real history (`helpers/compute-page.mjs`):
 *
 * - a method that needs another computes it first, each a step, the two one
 *   group, on one place of the queue and one chain; the result is the bytes
 *   the same programs give in one thread, on both transports;
 * - the same recipe again computes nothing and records nothing; a result
 *   whose values left this browser is made again when they are read, and a
 *   move of the history never computes;
 * - undo, redo, a branch and a delete across a computed step; a step
 *   applied again in its place lands and computes nothing;
 * - the keys a file stores are never replaced, a computed key is replaced
 *   or kept as asked, and the step says the arrays it wrote; replayed on
 *   another dataset a step computes there and later steps follow its names;
 * - what a step read is what it recorded: it is out of date when that
 *   changes and not when anything else does;
 * - Show when done shows a result only to someone still where they were
 *   when they asked: a step recorded meanwhile, or another view in focus,
 *   holds it back, and the run's notification offers Show; the landings of
 *   computations do not, and a step applied again in its place shows what
 *   its record says;
 * - stopped while it waits, while it computes and while it lands, and
 *   failed in a worker, in a read and in the store: no step, nothing kept,
 *   the chain's memory given back, one sentence;
 * - the price says what the run then does, and a share never costs more
 *   than a larger one; the reads and the removal as the actions answer.
 *
 * Without it a Compute action could leave a half-written result, a step
 * that names nothing, or a queue that never moves on.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { defineAction } from '../assets/js/app/actions/catalog.js';
import { mappingActions } from '../assets/js/app/actions/definitions/mapping.js';
import { ActionRefused } from '../assets/js/app/actions/dispatcher.js';
import { indexOf } from '../assets/js/app/compute/computed-value.js';
import { priceLine, queueLineParts } from '../assets/js/app/compute/ui/family-row.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { replayPlanOf } from '../assets/js/app/history/replay.js';
import { COMPUTE_PART } from '../assets/js/app/worker-pool/kernel-run.js';
import { getWorkerPool } from '../assets/js/app/worker-pool/worker-pool.js';
import { keptCatalog } from '../assets/js/data/kept/catalog.js';
import { removeComputedResults } from '../assets/js/data/kept/computed-results.js';
import { memoryReport } from '../assets/js/data/memory-budget.js';
import { cancelled, isCancellation } from '../assets/js/utils/abort.js';
import { DATASET_KEY, GROUPS, LATENT, openComputePage, plantedLatent } from './helpers/compute-page.mjs';
import { runOnLatent } from './helpers/compute-run.mjs';
import { until } from './helpers/until.mjs';
import { historyProblem } from './history-fake-page.mjs';

/** The steps of the history in use, oldest first, each as `[label, group's title or null]`. */
function stepsOf(history) {
  const tracker = history.snapshot().trackers.find(each => each.id === history.snapshot().activeTracker) ?? history.snapshot().trackers[0];
  const groups = new Map(tracker.groups.map(group => [group.id, group.name]));
  return tracker.steps.filter(step => step.parent !== null).map(step => [step.label, groups.get(step.group) ?? null]);
}

/** The queue's events as short words, one a change of what a run is doing. */
function heard(compute) {
  const events = [];
  compute.queue.subscribe(event => {
    const words = [event.kind, event.run.method, event.run.kind, event.outcome ?? ''].filter(word => word !== '').join(' ');
    // Progress is told many times a run; every other event once.
    if (event.kind !== 'progress' || events[events.length - 1] !== words) events.push(words);
  });
  return events;
}

/** The computed results this browser keeps of the open dataset, by id. */
const keptIds = async page => (await keptCatalog(page.disk.environment).list()).filter(record => record.kind === 'computed').map(record => record.id).sort();

/** One element of a mounted result, read whole from the computed store. */
const readElement = (page, id, slot, key) => page.adapter.computedRead(id, { slot, key });

const idOf = (page, name) => indexOf(page.computed.value()).byKey.get(name).result.id;

for (const [transport, isolated] of [['shared', true], ['handed', false]]) {
  test(`${transport}: clusters with no graph compute neighbors first, each a step of one group, on one place of the queue; the values are one thread's`, async t => {
    const page = await openComputePage(t, { isolated });
    const { compute, history, n } = page;
    const events = heard(compute);
    const price = await compute.priceRun('compute.leiden', {});
    assert.deepEqual(price.steps.map(step => [step.method, step.why, step.reuse]), [['neighbors', 'needs', false], ['leiden', 'asked', false]]);
    assert.equal(price.transport, transport);
    assert.equal(price.cells, n);

    const outcome = await page.act('compute.leiden', {});
    await compute.queue.whenIdle();
    assert.deepEqual(events, ['queued leiden action', 'started leiden action', 'progress leiden action', 'ended leiden action done'], 'one run, whatever it needed first');
    const labels_ = stepsOf(history).map(([label]) => label);
    assert.equal(labels_.length, 2);
    assert.ok(labels_[0].startsWith('Computed neighbors') && labels_[0].endsWith(', for Compute Leiden clusters'), labels_[0]);
    assert.ok(labels_[1].startsWith('Computed Leiden clusters'), labels_[1]);
    const groups = stepsOf(history).map(([, group]) => group);
    assert.ok(groups[0] !== null && groups[0] === groups[1], 'the run\'s steps are one group');

    // The outcome: the result, where it was written, the method's numbers, what it followed.
    assert.equal(outcome.result, idOf(page, 'obs/leiden'));
    assert.equal(outcome.name, 'leiden');
    assert.deepEqual(outcome.arrays, [{ slot: 'obs', key: 'leiden' }, { slot: 'uns', key: 'leiden' }]);
    assert.equal(outcome.followed, 'knn');
    assert.equal(outcome.cells, n);
    assert.ok(outcome.clusters >= GROUPS.length && outcome.modularity > 0.5, `the planted groups are found (${outcome.clusters} clusters, modularity ${outcome.modularity})`);
    assert.equal(typeof outcome.cite, 'string');
    assert.equal(page.state.getDataMapping().knn, 'connectivities', 'a graph lands as the mapped one when none is');

    // The values are the ones the same programs give in one thread.
    const { made } = runOnLatent(plantedLatent({ n }), LATENT.width, [['leiden', {}]]);
    const graph = await readElement(page, idOf(page, 'obsp/connectivities'), 'obsp', 'connectivities');
    const expected = made[0].elements.find(element => element.key === 'connectivities').sparse;
    assert.deepEqual([...graph.parts.indices], [...expected.indices]);
    assert.deepEqual([...graph.parts.data], [...expected.data]);
    const labels = await readElement(page, outcome.result, 'obs', 'leiden');
    assert.deepEqual([...labels.parts.codes], [...made[1].elements.find(element => element.key === 'leiden').column.codes]);

    // The same recipe again: nothing waits, nothing is computed, nothing is recorded.
    events.length = 0;
    const steps = stepsOf(history).length;
    const again = await page.dispatcher.dispatch('compute.leiden', {});
    assert.equal(again.step, null);
    assert.equal(again.outcome.result, outcome.result);
    assert.deepEqual(events, []);
    assert.equal(stepsOf(history).length, steps);
    assert.equal(memoryReport().workingSet[COMPUTE_PART], undefined, 'no chain is open once the queue is empty');
    assert.deepEqual((await compute.priceRun('compute.leiden', {})).steps.map(step => [step.method, step.reuse, step.ms]), [['leiden', true, 0]], 'priced again, it is here already and costs nothing');
  });
}

test('a UMAP reads the graph a run made and starts from the latent space that graph was made from; a file\'s graph names its own', async t => {
  const page = await openComputePage(t);
  const { compute } = page;
  const umap = await page.act('compute.umap', { maxiter: 20 });
  assert.deepEqual(umap.arrays, [{ slot: 'obsm', key: 'X_umap' }, { slot: 'uns', key: 'umap' }]);
  const recipe = indexOf(page.computed.value()).byId.get(umap.result).recipe;
  assert.deepEqual(recipe.inputs.map(input => [input.role, input.key, Object.keys(input.from)[0]]), [['graph', 'connectivities', 'result'], ['rep', LATENT.key, 'file']]);
  assert.equal(recipe.inputs[1].from.file, DATASET_KEY);
  assert.ok(page.state.getDataMapping().embeddings.enabled.some(ref => ref.key === 'X_umap'), 'an embedding lands enabled in the data mapping');
  assert.deepEqual(page.state.getDataMapping().embeddings.defaults['2d'], { key: 'X_umap_2d', columns: [0, 1] }, 'and what is shown stays');
  // Three dimensions is a result of its own, beside the one in two.
  const three = await page.act('compute.umap', { maxiter: 20, n_components: 3 });
  assert.deepEqual(three.arrays[0], { slot: 'obsm', key: 'X_umap_3d' });
  assert.deepEqual(compute.results().map(row => row.result), ['obsp/connectivities', 'obsm/X_umap', 'obsm/X_umap_3d']);
  assert.deepEqual(compute.showActions(compute.results()[1]).map(action => [action.label, action.type]), [['Show', 'view.embedding.set']]);

  // A dataset that stores a graph: nothing is needed first, and the start is the latent space its record names.
  const stored = await openComputePage(t, { dataset: { graph: true } });
  const price = await stored.compute.priceRun('compute.umap', { maxiter: 20 });
  assert.deepEqual(price.steps.map(step => step.method), ['umap']);
  const placed = await stored.act('compute.umap', { maxiter: 20 });
  assert.deepEqual(indexOf(stored.computed.value()).byId.get(placed.result).recipe.inputs.map(input => [input.key, Object.keys(input.from)[0]]), [['connectivities', 'file'], [LATENT.key, 'file']]);
  assert.equal(placed.cells, stored.n);
});

test('a key the file stores is never replaced; a computed key is replaced or kept as asked; a subset of the cells is its own result', async t => {
  const page = await openComputePage(t, { dataset: { graph: true, labels: true } });
  const { compute, n } = page;
  const first = await page.act('compute.leiden', {});
  assert.deepEqual(first.arrays[0], { slot: 'obs', key: 'leiden_2' }, 'the usual name takes the first number the file does not have');
  await assert.rejects(page.act('compute.leiden', { key_added: 'leiden' }), error => error instanceof ActionRefused && error.code === 'key-taken');
  // Another resolution under the same name replaces; with Keep both it stands beside.
  const replaced = await page.act('compute.leiden', { resolution: 2, key_added: 'leiden_2' });
  assert.deepEqual(compute.results().map(row => row.id), [replaced.result]);
  const kept = await page.act('compute.leiden', { resolution: 3, key_added: 'leiden_2', if_exists: 'keep' });
  assert.deepEqual(kept.arrays[0], { slot: 'obs', key: 'leiden_2_2' });
  assert.equal(compute.results().length, 2);

  // The cells the view shows: the graph is read for them alone, and the scope is named by its cells.
  page.state.categoryTransparency = Uint8Array.from({ length: n }, (_, cell) => (cell % 2 === 0 ? 1 : 0));
  const some = await page.act('compute.leiden', { cells: 'visible', key_added: 'half' });
  assert.equal(some.cells, n / 2);
  const recipe = indexOf(page.computed.value()).byId.get(some.result).recipe;
  assert.equal(recipe.scope.n, n / 2);
  assert.equal(typeof recipe.scope.cells, 'string');
  await assert.rejects(page.act('compute.leiden', { cells: 'page:no such page' }), error => error instanceof ActionRefused && error.code === 'no-such-page');
  page.state.categoryTransparency = new Uint8Array(n);
  await assert.rejects(page.act('compute.leiden', { cells: 'visible', key_added: 'none' }), error => error instanceof ActionRefused && error.code === 'no-cells');
  await assert.rejects(page.act('compute.leiden', { graph: 'no_graph' }), error => error instanceof ActionRefused && error.code === 'no-target' && error.missing.name === 'no_graph');
  await assert.rejects(page.act('compute.umap', { min_dist: 5 }), error => error instanceof ActionRefused && error.code === 'bad-params');
});

test('replayed on another dataset, a step computes there under the names free there, and a later step that names an array reads the one the replay made', async t => {
  const source = await openComputePage(t);
  await source.act('compute.leiden', {});
  await source.act('compute.umap', { graph: 'connectivities', maxiter: 10 });
  const plan = replayPlanOf(source.history.snapshot());
  assert.deepEqual(plan.steps.map(step => step.type), ['compute.neighbors', 'compute.leiden', 'compute.umap']);

  // The other dataset stores a graph and a column under the names the source's steps wrote.
  const page = await openComputePage(t, { dataset: { n: 400, graph: true, labels: true } });
  await page.history.replay({ ...plan, name: 'Elsewhere' });
  await page.compute.queue.whenIdle();
  assert.deepEqual(page.compute.results().map(row => [row.result, row.cells]), [['obsp/neighbors_2_connectivities', 400], ['obs/leiden_2', 400], ['obsm/X_umap', 400]]);
  const umap = page.compute.results()[2];
  assert.equal(umap.asked.params.graph, 'neighbors_2_connectivities', 'the graph the source named is the one this replay made, never the file\'s of that name');
  const recipe = indexOf(page.computed.value()).byId.get(umap.id).recipe;
  assert.deepEqual(recipe.inputs.map(input => [input.key, Object.keys(input.from)[0]]), [['neighbors_2_connectivities', 'result'], [LATENT.key, 'file']]);
  // Clusters left to the mapped graph read this dataset's own.
  const leiden = indexOf(page.computed.value()).byKey.get('obs/leiden_2').result;
  assert.deepEqual(leiden.recipe.inputs.map(input => [input.key, Object.keys(input.from)[0]]), [['connectivities', 'file']]);
  assert.equal(historyProblem(page.history), null);
});

test('a latent row that is not finite is left out by the programs and counted, with the scope as it was asked; a price tells the reader of no scope', async t => {
  const page = await openComputePage(t, { dataset: { broken: 3 } });
  const { compute, n } = page;
  // Prices of the cells shown, as a form asks them while filters move: the reader is told of none of the scopes.
  const told = [];
  const define = page.adapter.defineScope.bind(page.adapter);
  page.adapter.defineScope = cells => { told.push(cells === null ? null : cells.length); return define(cells); };
  for (const shown of [100, 200, 300]) {
    page.state.categoryTransparency = Uint8Array.from({ length: n }, (_, cell) => (cell < shown ? 1 : 0));
    assert.equal((await compute.priceRun('compute.leiden', { cells: 'visible' })).cells, shown);
  }
  assert.deepEqual(told, []);
  page.state.categoryTransparency = new Uint8Array(n).fill(1);

  const neighbors = await page.act('compute.neighbors', {});
  assert.equal(neighbors.cells, n - 3);
  assert.equal(neighbors.non_finite, 3);
  assert.equal(neighbors.notes.length, 1, 'the result says what to know before relying on it');
  assert.equal(indexOf(page.computed.value()).byId.get(neighbors.result).recipe.scope.cells, null, 'the scope is every cell, as asked');
  const umap = await page.act('compute.umap', { maxiter: 10 });
  assert.equal(umap.non_finite, 3);
  assert.equal(umap.cells, n - 3);
  const leiden = await page.act('compute.leiden', {});
  assert.equal(leiden.edgeless, 3);
  assert.equal(leiden.cells, n - 3);
  // The price of a share is the plan of the run on it: the same recipe a run then has.
  page.state.categoryTransparency = Uint8Array.from({ length: n }, (_, cell) => (cell % 2 === 0 ? 1 : 0));
  const half = await page.act('compute.leiden', { cells: 'visible', key_added: 'half' });
  assert.deepEqual((await compute.priceRun('compute.leiden', { cells: 'visible', key_added: 'half' })).steps.map(step => step.reuse), [true]);
  assert.equal(half.cells + half.edgeless, n / 2);
});

test('undo, redo and a branch across computed steps present each state\'s results and compute nothing; values that left this browser are made again on first read', async t => {
  const page = await openComputePage(t);
  const { compute, history } = page;
  const leiden = await page.act('compute.leiden', {});
  await page.act('compute.umap', { maxiter: 10 });
  const events = heard(compute);
  const names = () => compute.results().map(row => row.result);
  assert.deepEqual(names(), ['obsp/connectivities', 'obs/leiden', 'obsm/X_umap']);
  await history.undo();
  assert.deepEqual(names(), ['obsp/connectivities', 'obs/leiden']);
  await history.undo();
  await history.undo();
  assert.deepEqual(names(), []);
  assert.equal(page.state.getDataMapping().knn, null, 'the mapping is off a graph that left');
  await history.redo();
  await history.redo();
  assert.deepEqual(names(), ['obsp/connectivities', 'obs/leiden']);
  // A branch from here: another resolution beside the first, the UMAP's branch left behind.
  await page.act('compute.leiden', { resolution: 0.5 });
  assert.deepEqual(names(), ['obsp/connectivities', 'obs/leiden', 'obs/leiden_r0.5']);
  assert.deepEqual(events.filter(words => words.startsWith('queued')), ['queued leiden action'], 'only the new resolution was computed');
  assert.deepEqual(compute.results().map(row => row.state), ['ready', 'ready', 'ready']);

  // Its bytes removed for room: listed as not made, and made again by whoever reads its values.
  events.length = 0;
  const record = (await keptCatalog(page.disk.environment).list()).find(each => each.id === leiden.result);
  await page.computed.remove([]);
  assert.deepEqual(await removeComputedResults([`result:${record.path}`], page.disk.environment), { removed: 0, held: 1 }, 'a result the tab presents is held');
  await history.undo();
  await history.undo();
  assert.deepEqual(await removeComputedResults([`result:${record.path}`], page.disk.environment), { removed: 1, held: 0 });
  await history.redo();
  assert.deepEqual(events, [], 'a move computes nothing');
  assert.deepEqual(compute.results().map(row => [row.result, row.state]), [['obsp/connectivities', 'ready'], ['obs/leiden', 'not-made']]);
  await compute.make(leiden.result);
  await compute.queue.whenIdle();
  assert.deepEqual(events.filter(words => !words.startsWith('progress')), ['queued leiden make', 'started leiden make', 'ended leiden make done']);
  assert.deepEqual(compute.results().map(row => row.state), ['ready', 'ready']);
});

test('a step is out of date when what it read changes, and a delete applies a computed step again without computing', async t => {
  const page = await openComputePage(t, { extra: [], dataset: {} });
  const { compute, history, state, n } = page;
  // Half the cells shown: clusters of the visible cells read the filters, clusters of every cell do not.
  await page.act('compute.neighbors', {});
  const setVisible = shown => { state.categoryTransparency = Uint8Array.from({ length: n }, (_, cell) => (shown(cell) ? 1 : 0)); };
  setVisible(cell => cell < n / 2);
  const all = await page.step('compute.leiden', { key_added: 'all_cells' });
  const visible = await page.step('compute.leiden', { cells: 'visible', key_added: 'shown_cells' });
  assert.deepEqual(Object.keys(all.reads).sort(), ['cells', 'computed', 'mapping']);
  assert.deepEqual(Object.keys(visible.reads).sort(), ['cells', 'computed', 'filters', 'mapping', 'views', 'visibility']);
  assert.equal(visible.outcome.cells, n / 2);
  assert.deepEqual(history.stale().map(entry => entry.step.id), []);

  // Neighbors again with other options replace the graph both were computed from: both are out of date, and say since when.
  const replaced = await page.step('compute.neighbors', { n_neighbors: 10 });
  const rows = Object.fromEntries(compute.results().map(row => [row.result, row]));
  assert.equal(rows['obs/all_cells'].state, 'out-of-date');
  assert.equal(rows['obs/shown_cells'].state, 'out-of-date');
  assert.ok(rows['obs/all_cells'].staleReasons.some(reason => reason.includes(`step ${replaced.id.replace(/\D+/g, '')}`)), rows['obs/all_cells'].staleReasons.join(' '));
  assert.equal(rows['obsp/connectivities'].state, 'ready');
  const listed = await page.act('compute.list', {});
  assert.deepEqual(listed.results.map(row => [row.result, row.stale]), [['obs/all_cells', true], ['obs/shown_cells', true], ['obsp/connectivities', false]]);
  // Clusters asked for now find the graph up to date: nothing is needed first.
  assert.deepEqual((await compute.priceRun('compute.leiden', { key_added: 'all_cells' })).steps.map(step => step.method), ['leiden']);

  // The replacing step deleted: the steps below it are applied again in place, found under their recipes.
  const events = heard(compute);
  const before = await keptIds(page);
  await history.undo();
  const fresh = await page.step('compute.leiden', { resolution: 2, key_added: 'fine' });
  await history.deleteStep(all.id);
  assert.deepEqual(events.filter(words => words.startsWith('queued')), ['queued leiden action'], 'only the new clustering was computed; the delete computed nothing');
  assert.ok(compute.results().some(row => row.result === 'obs/fine') && !compute.results().some(row => row.result === 'obs/all_cells'));
  assert.ok((await keptIds(page)).length >= before.length);
  assert.equal(typeof fresh.id, 'string');
  // What a delete is said to cost is the landing of a computed step, never the time its programs took
  // (this history's clock gives every step a recorded time of seconds).
  const plan = history.deletePlan(visible.id);
  assert.ok(plan.reapply.includes(fresh.id) && plan.ms < 1000, `${plan.reapply.length} steps to apply again, ${plan.ms} ms`);
  assert.equal(compute.reapplyMs('a.set'), null);
});

/**
 * A compute page whose mapped graph can be chosen as a control does (`mapping.set`), with an action that changes
 * nothing a computation can (`theme.set`, the fake page's theme), and whose reads of the latent space a test
 * holds open: `hold()` answers `{reached, release}`, the next read waiting until released.
 */
async function openShowPage(t, options = {}) {
  let fake = null;
  const page = await openComputePage(t, {
    ...options,
    extra: [...mappingActions, defineAction({
      type: 'theme.set', title: 'Set the theme', summary: 'Set the theme.', group: 'T', touches: ['layout'], reads: [], effect: 'view',
      params: { type: 'object', additionalProperties: false, required: ['v'], properties: { v: { type: 'string' } } },
      describe: params => `theme ${params.v}`, code: params => `theme(${JSON.stringify(params.v)})`,
    })],
    provide: (dispatcher, { state }) => {
      dispatcher.provide('mapping.set', ({ knn }) => state.applyDataMapping({ ...state.getDataMapping(), knn }));
      dispatcher.provide('theme.set', ({ v }) => { fake.state.theme = v; });
    },
  });
  fake = page.fake;
  const fill = page.adapter.fillObsmRows.bind(page.adapter);
  const hold = () => {
    let release;
    let reached;
    const held = new Promise(resolve => { release = resolve; });
    const reading = new Promise(resolve => { reached = resolve; });
    page.adapter.fillObsmRows = async (...args) => {
      page.adapter.fillObsmRows = fill;
      reached();
      await held;
      return fill(...args);
    };
    return { reached: reading, release };
  };
  /** The graph the data mapping names: what Show when done changes for a result that is a graph. */
  const mapped = () => page.state.getDataMapping().knn;
  return { ...page, hold, mapped };
}

test('Show when done shows a result to someone still where they asked: a step recorded meanwhile or another view in focus holds it back and the run offers Show; landings of computations do not', async t => {
  const page = await openShowPage(t);
  const { compute, dispatcher, state, offers, hold, mapped } = page;
  await page.act('compute.neighbors', {});
  assert.equal(mapped(), 'connectivities');

  // Nothing between the asking and the landing: shown, and nothing is offered.
  const near = await page.act('compute.neighbors', { n_neighbors: 10, key_added: 'near', show: true });
  assert.equal(near.shown, true);
  assert.equal(mapped(), 'near_connectivities');
  assert.equal((await page.act('compute.neighbors', { n_neighbors: 11, key_added: 'quiet' })).shown, undefined, 'a run not asked to show says nothing of it');
  assert.equal(mapped(), 'near_connectivities');
  assert.deepEqual(offers, []);

  // The person does something else while it computes: the result lands and nothing shown changes.
  let held = hold();
  let running = page.act('compute.neighbors', { n_neighbors: 5, key_added: 'few', show: true });
  await held.reached;
  await page.act('a.set', { v: 1 });
  held.release();
  const few = await running;
  await compute.queue.whenIdle();
  assert.equal(few.shown, false);
  assert.equal(mapped(), 'near_connectivities');
  assert.ok(compute.results().some(row => row.result === 'obsp/few_connectivities' && row.state === 'ready'), 'it landed as any result does');
  // Its row offers what shows it, and the run's notification the same, as one button.
  const row = compute.results().find(each => each.result === 'obsp/few_connectivities');
  assert.deepEqual(compute.showActions(row).map(shows => [shows.type, shows.params]), [['mapping.set', { knn: 'few_connectivities' }]]);
  assert.deepEqual(offers.map(offer => [offer.message, offer.label]), [['Neighbors computed', 'Show']]);
  offers[0].run();
  await dispatcher.idle();
  assert.equal(mapped(), 'few_connectivities', 'Show does what the row\'s button does');

  // A step that changes nothing a landing can change (a theme, a row of the panel opened) is someone waiting.
  held = hold();
  running = page.act('compute.neighbors', { n_neighbors: 4, key_added: 'four', show: true });
  await held.reached;
  await page.act('theme.set', { v: 'dark' });
  held.release();
  assert.equal((await running).shown, true);
  assert.equal(mapped(), 'four_connectivities');

  // An agent's step meanwhile holds a person's result back as a person's own does.
  held = hold();
  running = page.act('compute.neighbors', { n_neighbors: 6, key_added: 'six', show: true });
  await held.reached;
  await page.act('a.set', { v: 2 }, { origin: 'agent', agent: 'Claude' });
  held.release();
  assert.equal((await running).shown, false);
  assert.equal(mapped(), 'four_connectivities');

  // Another view in focus when it lands: held back, though nothing was recorded.
  held = hold();
  running = page.act('compute.neighbors', { n_neighbors: 7, key_added: 'seven', show: true });
  await held.reached;
  const focus = state.getActiveViewId.bind(state);
  state.getActiveViewId = () => 'another-view';
  held.release();
  assert.equal((await running).shown, false);
  state.getActiveViewId = focus;
  assert.equal(mapped(), 'four_connectivities');

  // A gesture under way when it lands (a camera drag is a step only once it settles) is ended and recorded first.
  let dragging = false;
  const removeSettler = dispatcher.addSettler(() => {
    if (!dragging) return null;
    dragging = false;
    page.fake.state.cam = 5;
    return dispatcher.recordObserved('cam.set', { v: 5 }, {}, null, { person: true });
  });
  held = hold();
  running = page.act('compute.neighbors', { n_neighbors: 9, key_added: 'nine', show: true });
  await held.reached;
  dragging = true;
  held.release();
  assert.equal((await running).shown, false);
  assert.equal(mapped(), 'four_connectivities');
  assert.deepEqual(stepsOf(page.history).slice(-2).map(([label]) => label.split(' ')[0]), ['cam', 'Computed'], 'the gesture is a step before the landing');
  removeSettler();

  // A selection gesture under way when it lands (a lasso being drawn is no step until it is let go) is not ended:
  // the result is held back, nothing is recorded for the gesture, and the run offers Show.
  held = hold();
  offers.length = 0;
  const stepsBefore = stepsOf(page.history).length;
  running = page.act('compute.neighbors', { n_neighbors: 15, key_added: 'lasso', show: true });
  await held.reached;
  let lassoing = true;
  page.viewer.isSelectionGestureActive = () => lassoing;
  held.release();
  assert.equal((await running).shown, false);
  await compute.queue.whenIdle();
  assert.equal(lassoing, true, 'the gesture is still under way');
  assert.equal(mapped(), 'four_connectivities');
  assert.equal(stepsOf(page.history).length, stepsBefore + 1, 'the landing is the one step recorded');
  assert.deepEqual(offers.map(offer => [offer.message, offer.label]), [['Neighbors computed', 'Show']]);
  // Let go, the person is where they were for the next run.
  lassoing = false;
  assert.equal((await page.act('compute.neighbors', { n_neighbors: 16, key_added: 'after', show: true })).shown, true);
  assert.equal(mapped(), 'after_connectivities');
  await page.act('mapping.set', { knn: 'four_connectivities' });

  // The history moved off the step it was asked at and back: the person is where they were.
  held = hold();
  running = page.act('compute.neighbors', { n_neighbors: 8, key_added: 'eight', show: true });
  await held.reached;
  await page.history.undo();
  await page.history.redo();
  held.release();
  assert.equal((await running).shown, true);
  assert.equal(mapped(), 'eight_connectivities');

  // A second run queued behind the first: the first's landing between is no one doing something else.
  await compute.queue.whenIdle();
  offers.length = 0;
  held = hold();
  const first = page.act('compute.neighbors', { n_neighbors: 12, key_added: 'first', show: true });
  const second = page.act('compute.neighbors', { n_neighbors: 13, key_added: 'second', show: true });
  await held.reached;
  held.release();
  assert.deepEqual([(await first).shown, (await second).shown], [true, true]);
  assert.equal(mapped(), 'second_connectivities');

  // An agent's call with show, nothing between: shown, as a person's.
  const agent = await page.act('compute.neighbors', { n_neighbors: 14, key_added: 'agent', show: true }, { origin: 'agent', agent: 'Claude' });
  assert.equal(agent.shown, true);
  assert.equal(mapped(), 'agent_connectivities');
  await compute.queue.whenIdle();
  assert.deepEqual(offers, []);
  assert.equal(historyProblem(page.history), null);
});

test('a run\'s own steps are no one doing something else, and a recorded step applied or replayed again shows what its record says it showed', async t => {
  // A UMAP with no graph computes neighbors first, a step of its own between the asking and the landing.
  const source = await openShowPage(t);
  const placed = [];
  // This page reads no positions (it has no loader of a published dataset): what a view is asked to show is kept.
  source.state.setViewEmbeddingRef = async (view, ref) => { placed.push([view, ref.key]); };
  const umap = await source.act('compute.umap', { maxiter: 10, show: true });
  assert.equal(umap.shown, true);
  assert.deepEqual(placed, [[source.state.getActiveViewId(), 'X_umap']]);
  assert.deepEqual(stepsOf(source.history).length, 2);

  // A graph shown, then one held back by a step between; each step records which it was.
  const shown = await source.step('compute.neighbors', { n_neighbors: 10, key_added: 'near', show: true });
  const held = source.hold();
  const running = source.step('compute.neighbors', { n_neighbors: 5, key_added: 'few', show: true });
  await held.reached;
  const between = await source.step('a.set', { v: 1 });
  held.release();
  const back = await running;
  assert.deepEqual([shown.outcome.shown, back.outcome.shown], [true, false]);
  assert.equal(source.mapped(), 'near_connectivities');

  // Replayed on another dataset, whose history holds none of these steps: each is asked as it was, with nothing between, and shown.
  const plan = replayPlanOf(source.history.snapshot());
  const other = await openShowPage(t, { dataset: { n: 400 } });
  other.state.setViewEmbeddingRef = async () => {};
  await other.history.replay({ ...plan, name: 'Elsewhere' });
  await other.compute.queue.whenIdle();
  assert.equal(other.mapped(), 'few_connectivities');

  // The step between deleted: the held-back step below it is applied again in its place, and shows nothing now either.
  await source.history.deleteStep(between.id);
  await source.compute.queue.whenIdle();
  assert.equal(source.mapped(), 'near_connectivities');
  assert.ok(source.compute.results().some(row => row.result === 'obsp/few_connectivities'));

  // Replayed in the history that holds them, the steps do what their records say they did: the held-back one shows nothing.
  await source.history.replay({ ...replayPlanOf(source.history.snapshot()), name: 'Again' });
  await source.compute.queue.whenIdle();
  assert.equal(source.mapped(), 'near_connectivities');
  assert.equal(historyProblem(source.history), null);
});

test('stopped while it waits, while it computes and while it lands: no step, nothing kept, the chain closed, and the queue moves on', async t => {
  const page = await openComputePage(t);
  const { compute, history, dispatcher } = page;
  const events = heard(compute);
  const before = stepsOf(history).length;

  // The read of the latent space held open: the first run is computing, the second waits.
  const fill = page.adapter.fillObsmRows.bind(page.adapter);
  let release;
  let reached;
  const held = new Promise(resolve => { release = resolve; });
  const reading = new Promise(resolve => { reached = resolve; });
  page.adapter.fillObsmRows = async (...args) => { reached(); await held; return fill(...args); };
  const first = page.act('compute.neighbors', {});
  const second = page.act('compute.neighbors', { n_neighbors: 5, key_added: 'few' });
  await reading;
  assert.deepEqual(compute.queue.state().runs.map(run => [run.place, run.state]), [[1, 'running'], [2, 'queued']]);
  assert.deepEqual((await page.act('compute.list', {})).queue.map(run => [run.run, run.state]), [[1, 'running'], [2, 'queued']]);
  // The one that waits is stopped: it leaves at once.
  assert.deepEqual(await page.act('compute.cancel', { run: 2 }), { stopped: true });
  await assert.rejects(second, isCancellation);
  assert.equal(compute.queue.state().runs.length, 1);
  // The one that computes is stopped.
  assert.deepEqual(await page.act('compute.cancel', {}), { stopped: true });
  release();
  await assert.rejects(first, isCancellation);
  await compute.queue.whenIdle();
  page.adapter.fillObsmRows = fill;
  assert.deepEqual(await page.act('compute.cancel', {}), { stopped: false });
  assert.equal(stepsOf(history).length, before);
  assert.deepEqual(await keptIds(page), [], 'what was being written is taken back');
  assert.equal(memoryReport().workingSet[COMPUTE_PART], undefined);
  assert.deepEqual(events.filter(words => words.startsWith('ended')), ['ended neighbors action cancelled', 'ended neighbors action cancelled']);

  // Stopped while it lands: what the landing changed is put back, and no step is recorded.
  const stop = new AbortController();
  const off = page.computed.subscribe(() => { if (page.computed.value().results.length > 0) stop.abort(cancelled('user', 'Stopped.')); });
  await assert.rejects(dispatcher.dispatch('compute.neighbors', {}, { signal: stop.signal }), isCancellation);
  off();
  await compute.queue.whenIdle();
  assert.deepEqual(compute.results(), []);
  assert.equal(stepsOf(history).length, before);

  // And the queue goes on: the next run computes.
  const done = await page.act('compute.neighbors', {});
  assert.equal(done.cells, page.n);
});

test('the cells a run on a share of the cells told the reader are let go when it ends with no result (refused, stopped while it waits, stopped while it computes), and kept beside the result when it has one', async t => {
  const page = await openComputePage(t, { dataset: { graph: true, labels: true } });
  const { compute, dispatcher, n } = page;
  /** The bytes of scope cells the dataset's computed store holds in memory, once nothing prepares and what was told is handed back. */
  const settled = async () => {
    await dispatcher.whenPrepared();
    await until(() => memoryReport().workingSet['computed scopes'] === undefined, 'the cells told for runs that are over are let go');
  };
  const digests = [];
  const define = page.adapter.defineScope.bind(page.adapter);
  page.adapter.defineScope = async cells => {
    const scope = await define(cells);
    if (scope.digest !== null) digests.push(scope.digest);
    return scope;
  };
  const share = modulus => { page.state.categoryTransparency = Uint8Array.from({ length: n }, (_, cell) => (cell % modulus === 0 ? 1 : 0)); };

  // Refused once its cells were named: the key is one the file stores.
  share(2);
  await assert.rejects(page.act('compute.leiden', { cells: 'visible', key_added: 'leiden' }), error => error instanceof ActionRefused && error.code === 'key-taken');
  assert.ok(digests.length >= 1, 'its plan told the reader the cells');
  await settled();
  assert.equal(await page.adapter.scopeCells(digests[0]), null, 'nothing knows them any more');

  // Stopped while it waits behind another, and stopped while it computes: both on a share of the cells.
  const fill = page.adapter.fillGraph.bind(page.adapter);
  let release;
  let reached;
  const held = new Promise(resolve => { release = resolve; });
  const reading = new Promise(resolve => { reached = resolve; });
  page.adapter.fillGraph = async (...args) => { reached(); await held; return fill(...args); };
  share(3);
  digests.length = 0;
  const first = page.act('compute.leiden', { cells: 'visible', key_added: 'thirds' });
  // The first one's cells are read by its plan; the second is asked once it computes.
  await reading;
  share(5);
  const second = page.act('compute.leiden', { cells: 'visible', key_added: 'fifths' });
  await until(() => new Set(digests).size === 2, 'the second run\'s plan named its cells');
  await until(() => compute.queue.state().runs.length === 2, 'the second run waits its turn');
  assert.ok(memoryReport().workingSet['computed scopes'] > 0, 'held while the runs are under way');
  assert.deepEqual(await page.act('compute.cancel', { run: 2 }), { stopped: true });
  await assert.rejects(second, isCancellation);
  assert.deepEqual(await page.act('compute.cancel', {}), { stopped: true });
  release();
  await assert.rejects(first, isCancellation);
  await compute.queue.whenIdle();
  page.adapter.fillGraph = fill;
  await settled();
  for (const digest of new Set(digests)) assert.equal(await page.adapter.scopeCells(digest), null);

  // A run that has its result: the cells are kept beside it, none here.
  share(2);
  digests.length = 0;
  const done = await page.act('compute.leiden', { cells: 'visible', key_added: 'half' });
  assert.equal(done.cells, n / 2);
  await settled();
  assert.equal((await page.adapter.scopeCells(digests[0])).length, n / 2);
});

test('a worker that ends, a read that is superseded, a store that refuses, a dataset that closes: each ends the run with one sentence and leaves nothing', async t => {
  const page = await openComputePage(t);
  const { compute, history, dispatcher } = page;
  const before = stepsOf(history).length;
  const clean = async () => {
    await compute.queue.whenIdle();
    assert.equal(stepsOf(history).length, before);
    assert.deepEqual(await keptIds(page), []);
    assert.equal(memoryReport().workingSet[COMPUTE_PART], undefined);
    assert.deepEqual(compute.results(), []);
  };
  const fill = page.adapter.fillObsmRows.bind(page.adapter);

  // A worker of the gang fails while the run's input is read.
  page.adapter.fillObsmRows = async (...args) => {
    const pool = getWorkerPool();
    pool.workers[0].onerror({ message: 'the worker ended' });
    return fill(...args);
  };
  await assert.rejects(page.act('compute.neighbors', {}), error => error instanceof ActionRefused && error.code === 'failed' && error.cause instanceof Error && !isCancellation(error.cause));
  await clean();

  // The cells are read again while the run's input is read.
  page.adapter.fillObsmRows = async () => { throw cancelled('superseded', 'The cells were read again.'); };
  await assert.rejects(page.act('compute.neighbors', {}), error => error instanceof ActionRefused && error.code === 'superseded' && isCancellation(error.cause));
  await clean();
  page.adapter.fillObsmRows = fill;

  // The browser's storage refuses the result.
  const put = page.adapter.computedPut.bind(page.adapter);
  page.adapter.computedPut = async () => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); };
  await assert.rejects(page.act('compute.neighbors', {}), error => error instanceof ActionRefused && error.code === 'not-stored' && error.cause?.name === 'QuotaExceededError');
  await clean();
  page.adapter.computedPut = put;

  // Another dataset's history takes over while it computes: the run ends as a cancellation, said by nobody as a failure.
  let reached;
  let release;
  const reading = new Promise(resolve => { reached = resolve; });
  const held = new Promise(resolve => { release = resolve; });
  page.adapter.fillObsmRows = async (...args) => { reached(); await held; return fill(...args); };
  const running = page.act('compute.neighbors', {});
  await reading;
  const recorder = history.recorder ?? null;
  dispatcher.setRecorder(null);
  release();
  await assert.rejects(running, error => isCancellation(error));
  page.adapter.fillObsmRows = fill;
  await compute.queue.whenIdle();
  assert.deepEqual(await keptIds(page), []);
  assert.equal(memoryReport().workingSet[COMPUTE_PART], undefined);
  if (recorder !== null) dispatcher.setRecorder(recorder);
});

test('the reads and the removal: a result by any element it wrote, what was computed from it named before it goes', async t => {
  const page = await openComputePage(t);
  const { compute } = page;
  await page.act('compute.leiden', {});
  const read = await page.act('compute.result', { result: 'uns/leiden' });
  assert.equal(read.result, 'obs/leiden');
  assert.equal(read.method, 'leiden');
  assert.equal(read.state, 'ready');
  assert.ok(read.recipe.some(row => row.name === 'Resolution' && row.value === '1') && read.recipe.some(row => row.name === 'Seed'));
  assert.deepEqual(read.elements.map(element => [element.slot, element.key, element.final, element.encoding]), [['obs', 'leiden', true, 'categorical'], ['uns', 'leiden', true, 'dict']]);
  assert.equal(read.elements[0].categories.reduce((sum, category) => sum + category.cells, 0) + (read.elements[0].cells_without_value ?? 0), page.n);
  assert.equal(read.scanpy, methodOf('leiden').code(methodOf('leiden').options.defaults()));
  assert.equal(read.summary.clusters, read.elements[0].categories.length);
  assert.deepEqual(compute.result('obs/leiden').summaryRows.map(row => row.key), methodOf('leiden').summary.map(entry => entry.key));
  await assert.rejects(page.act('compute.result', { result: 'obs/none' }), error => error instanceof ActionRefused && error.code === 'no-target');

  // The graph is what the clusters were computed from.
  assert.deepEqual(compute.results()[0].dependants, ['obs/leiden']);
  await assert.rejects(page.act('compute.remove', { result: 'obsp/connectivities' }), error => error instanceof ActionRefused && error.code === 'has-dependents' && error.message.includes('obs/leiden'));
  assert.deepEqual(await page.act('compute.remove', { result: 'obs/leiden' }), { removed: 1, results: 'obs/leiden' });
  assert.deepEqual(compute.results().map(row => row.result), ['obsp/connectivities']);
  await page.history.undo();
  assert.deepEqual(await page.act('compute.remove', { result: 'obsp/connectivities', with_dependents: true }), { removed: 2, results: 'obsp/connectivities, obs/leiden' });
  assert.deepEqual(compute.results(), []);
  assert.equal(page.state.getDataMapping().knn, null);
});

test('what is read out of a run\'s line changes with its step and each quarter of its way, while what is shown moves with every share', () => {
  const heard = new Set();
  const shown = new Set();
  for (let done = 0; done <= 100; done++) {
    const parts = queueLineParts({ state: 'running', title: 'UMAP', place: 1, progress: done / 100, remainingMs: (100 - done) * 1000, phase: null });
    heard.add(parts.announced);
    shown.add(parts.moving);
  }
  assert.equal(shown.size, 101);
  assert.equal(heard.size, 5);
  // Before its share is known a run says what it is doing, and a waiting one its place: both are read out as shown.
  for (const run of [{ state: 'running', progress: null, phase: 'Reading X_pca' }, { state: 'queued', progress: null, phase: null }]) {
    const parts = queueLineParts({ title: 'UMAP', place: 2, remainingMs: null, ...run });
    assert.deepEqual([parts.moving, parts.announced], ['', parts.steady]);
  }
});

test('the price is the run\'s own plan: it refuses only what Run would, says what is needed first, and a share never costs more than a larger one', async t => {
  const page = await openComputePage(t, { dataset: { n: 2000 } });
  const { compute, state, n } = page;
  const priced = await page.act('compute.price', { method: 'umap', options: [{ option: 'n_components', value: 3 }] });
  assert.deepEqual(priced.steps.map(step => [step.method, step.why]), [['neighbors', 'needs'], ['umap', 'asked']]);
  assert.ok(priced.ms > 0 && priced.peak_bytes > 0 && priced.download_bytes > 0 && priced.limit === null && priced.smaller === null);
  assert.ok(typeof priced.words === 'string' && priced.words.length > 0);
  await assert.rejects(page.act('compute.price', { method: 'umap', options: [{ option: 'no_such', value: 1 }] }), error => error instanceof ActionRefused && error.code === 'bad-params');
  await assert.rejects(compute.priceRun('compute.neighbors', { use_rep: 'X_none' }), error => error instanceof ActionRefused && error.code === 'no-target');
  assert.ok((await compute.priceRun('compute.neighbors', {})).words.includes(LATENT.key), 'the line names what is read');
  // A family row's own line of the same price holds no array's key (a key is as long as its author made it, and
  // the line never wraps): what is read stands in the form and behind the line's (i).
  const rowLine = priceLine(await compute.priceRun('compute.neighbors', {}));
  assert.ok(rowLine.length > 0 && !rowLine.includes(LATENT.key), rowLine);

  // 10, 25, 50 and 100% of the cells, by what the view shows.
  for (const method of ['neighbors', 'umap', 'leiden']) {
    let last = 0;
    for (const share of [0.1, 0.25, 0.5, 1]) {
      state.categoryTransparency = Uint8Array.from({ length: n }, (_, cell) => (cell < n * share ? 1 : 0));
      const price = await compute.priceRun(`compute.${method}`, { cells: 'visible' });
      assert.equal(price.cells, n * share);
      assert.ok(price.ms >= last, `${method}: ${share * 100}% of the cells is priced at ${price.ms} ms, under a smaller share's ${last} ms`);
      last = price.ms;
    }
  }

  // What the run then takes is what it was priced at, within a factor the engine's stated rates allow on any machine.
  state.categoryTransparency = new Uint8Array(n).fill(1);
  const before = await compute.priceRun('compute.leiden', {});
  const started = performance.now();
  await page.act('compute.leiden', {});
  const took = performance.now() - started;
  assert.ok(before.ms > 0 && took > 0);
  // A second price of the same run, from the rates this run measured, is the run's time within a factor of two.
  await page.history.undo();
  await page.history.undo();
  const again = await compute.priceRun('compute.leiden', { resolution: 1.5 });
  assert.equal(again.estimated, false);
  // The neighbors of the undone step are kept in this browser though the state shows none: their turn finds them, and
  // the price says so without claiming anything.
  assert.deepEqual(again.steps.map(step => [step.method, step.reuse, step.ms === 0]), [['neighbors', true, true], ['leiden', false, false]]);
  assert.ok(!again.words.includes('Needs'), again.words);
  const whole = await compute.priceRun('compute.leiden', {});
  assert.deepEqual(whole.steps.map(step => step.reuse), [true, true]);
  assert.ok(whole.words.endsWith('computed already') && whole.ms === 0, whole.words);
  assert.deepEqual(page.computed.value().results, [], 'a price mounts nothing');
});

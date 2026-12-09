/**
 * A computation's steps in the history (`assets/js/app/compute/run.js`,
 * `landing.js`, `resolve.js`, the computed domain and the history), on
 * the compute page of the run's own contract (`helpers/compute-page.mjs`:
 * the product's kernels on real threads, the computed store on disk, a real
 * history):
 *
 * - undo, redo, a branch and a delete across a computed step present each
 *   state's results and compute nothing (a ladder's step its every rung,
 *   as one); a step applied again in its place
 *   lands and computes nothing; values that left this browser are made
 *   again when they are read, or when an agent asks (`compute.make`: no
 *   step, asked as heavy work), and a picture of a diagnostic says so first;
 * - what a step read is what it recorded: it is out of date when that
 *   changes and not when anything else does;
 * - replayed on another dataset a step computes there and later steps
 *   follow its names; made again from its recipe, a result that read what
 *   the file no longer holds is refused before anything is read;
 * - Show when done shows a result only to someone still where they were
 *   when they asked: a step recorded meanwhile, or another view in focus,
 *   holds it back, and the run's notification offers Show; the landings of
 *   computations do not, and a step applied again in its place shows what
 *   its record says.
 *
 * The runs themselves, their passes and their prices are
 * `compute-run-contract.test.mjs`'s, which the core run holds.
 *
 * Without it an undo could compute again, a stale step could go unsaid,
 * or a result could be shown to someone who has moved on.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { defineAction } from '../assets/js/app/actions/catalog.js';
import { mappingActions } from '../assets/js/app/actions/definitions/mapping.js';
import { ActionRefused } from '../assets/js/app/actions/dispatcher.js';
import { DIAGNOSTIC_BUILDERS } from '../assets/js/app/compute/diagnostics.js';
import { indexOf } from '../assets/js/app/compute/computed-value.js';
import { dispatchShowAction } from '../assets/js/app/compute/landing.js';
import { createResolver } from '../assets/js/app/compute/resolve.js';
import { replayPlanOf } from '../assets/js/app/history/replay.js';
import { keptCatalog } from '../assets/js/data/kept/catalog.js';
import { removeComputedResults } from '../assets/js/data/kept/computed-results.js';
import { PASS_GENES, plantedCounts } from './helpers/compute-counts.mjs';
import { DATASET_KEY, LATENT, heard, keptIds, openComputePage, stepsOf } from './helpers/compute-page.mjs';
import { until } from './helpers/until.mjs';
import { historyProblem } from './history-fake-page.mjs';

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
  // Its PAGA, read only for a PAGA start, is none.
  assert.deepEqual(recipe.inputs.map(input => [input.key, Object.keys(input.from)[0]]), [['neighbors_2_connectivities', 'result'], [LATENT.key, 'file'], [null, 'file']]);
  // Clusters left to the mapped graph read this dataset's own, and of every cell refine no categories.
  const leiden = indexOf(page.computed.value()).byKey.get('obs/leiden_2').result;
  assert.deepEqual(leiden.recipe.inputs.map(input => [input.key, Object.keys(input.from)[0]]), [['connectivities', 'file'], [null, 'file']]);
  assert.equal(historyProblem(page.history), null);
});

test('made again from its recipe, a result that read a matrix or a graph this file no longer holds is refused before anything is read', async t => {
  const n = 300;
  const counts = plantedCounts(n, 'csr');
  const source = await openComputePage(t, { dataset: { n, X: counts.X, genes: [...PASS_GENES], graph: true } });
  const pca = await source.act('compute.pca', { use_mask: false });
  const clusters = await source.act('compute.leiden', { graph: 'connectivities' });
  await source.compute.queue.whenIdle();
  const recipeOf = id => structuredClone(indexOf(source.computed.value()).byId.get(id).recipe);
  // The same cells, opened from a file that stores no graph.
  const page = await openComputePage(t, { dataset: { n, X: counts.X, genes: [...PASS_GENES] } });
  const reads = [];
  for (const name of ['matrixPassFacts', 'matrixPassMajors', 'graphShape', 'fillObsmRows', 'fillVarFlags']) {
    const read = page.adapter[name].bind(page.adapter);
    page.adapter[name] = (...args) => {
      reads.push(name);
      return read(...args);
    };
  }
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const remade = recipe => resolver.recipePlans({ id: 'f'.repeat(64), recipe }, () => null);
  const gone = (words, kind) => error => error instanceof ActionRefused && error.code === 'no-input' && error.message.includes(words) &&
    error.message.includes('which this file does not hold') && (kind === null ? error.missing === null : error.missing?.kind === kind);

  // PCA's recipe, as it was stored on a file that held layers['counts'].
  const fromCounts = recipeOf(pca.result);
  const matrix = fromCounts.inputs.find(input => input.slot === 'X');
  Object.assign(matrix, { slot: 'layers', key: 'counts' });
  await assert.rejects(remade(fromCounts), gone('it read the expression matrix "layer:counts" of the file', 'matrix'));
  // Leiden's recipe read the file's graph, which this file does not store.
  await assert.rejects(remade(recipeOf(clusters.result)), gone('it read obsp["connectivities"] of the file', 'graph'));
  assert.deepEqual(reads, [], 'nothing is read before the refusal');
  // What it holds is planned as before.
  assert.equal((await remade(recipeOf(pca.result))).at(-1).method.id, 'pca');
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

  // Its bytes removed for room: listed as not made, and made again by whoever reads its values. (The run before has
  // left the queue: its last event is no part of what follows.)
  await compute.queue.whenIdle();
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
  // A picture of its diagnostic says to make it first; an agent's compute.make makes it as the Make button does, asked
  // as heavy work with the run's price, and records no step.
  await assert.rejects(compute.diagnosticTarget({ result: 'obs/leiden' }), error => error instanceof ActionRefused && error.code === 'not-made' && error.message.includes('compute_make'));
  const steps = stepsOf(history).length;
  const asked = [];
  const made = await page.dispatcher.dispatch('compute.make', { result: 'obs/leiden' }, { internal: true, heavy: async estimate => { asked.push(estimate); } });
  assert.equal(made.step, null);
  assert.deepEqual([made.outcome.result, made.outcome.made, typeof made.outcome.seconds], ['obs/leiden', true, 'number']);
  assert.ok(made.outcome.seconds >= 0);
  assert.equal(stepsOf(history).length, steps, 'no step');
  assert.equal(asked.length, 1);
  assert.ok(asked[0].ms > 0);
  await compute.queue.whenIdle();
  assert.deepEqual(events.filter(words => !words.startsWith('progress')), ['queued leiden make', 'started leiden make', 'ended leiden make done']);
  assert.deepEqual(compute.results().map(row => row.state), ['ready', 'ready']);
  await assert.rejects(page.act('compute.make', { result: 'obs/leiden' }), error => error instanceof ActionRefused && error.code === 'already-made');
  // Made, its diagnostic is a plot of groups.
  const plot = await compute.diagnosticTarget({ result: 'obs/leiden' });
  assert.deepEqual([plot.of.kind, plot.of.result, plot.marks, plot.stale], ['diagnostic', 'obs/leiden', DIAGNOSTIC_BUILDERS[plot.of.diagnostic].marks, false]);
  // Drawn as its Computed details draw it, with what it was drawn with; a pick it does not offer, or a diagnostic it
  // does not draw, is refused saying what it offers.
  const drawn = await plot.drawing(null);
  assert.deepEqual(drawn.drawing, (await compute.diagnostic('obs/leiden', plot.of.diagnostic)).plot);
  const offered = drawn.of.pick;
  if (offered.length > 0) {
    const again = await compute.diagnosticTarget({ result: 'obs/leiden', pick: [offered[0]] });
    assert.deepEqual((await again.drawing(null)).of.pick, offered);
  }
  const odd = await compute.diagnosticTarget({ result: 'obs/leiden', pick: [{ key: 'no-such-pick', value: 'x' }] });
  await assert.rejects(odd.drawing(null), error => error instanceof ActionRefused && error.code === 'bad-params');
  await assert.rejects(compute.diagnosticTarget({ result: 'obs/leiden', diagnostic: 'no-such-plot' }), error => error instanceof ActionRefused && error.code === 'no-target' && error.message.includes(plot.of.diagnostic));
});

test('a ladder is one step: Undo takes every rung back and Redo brings them, computing nothing; out of date names every rung; a rung is made again and run again as a run of its resolution', async t => {
  const page = await openComputePage(t);
  const { compute, history } = page;
  await page.act('compute.neighbors', {});
  await page.act('compute.leiden', { resolutions: [0.5, 1, 2] });
  await compute.queue.whenIdle();
  const events = heard(compute);
  const names = () => compute.results().map(row => row.result);
  const rungs = ['obs/leiden_r0.5', 'obs/leiden', 'obs/leiden_r2'];
  assert.deepEqual(names(), ['obsp/connectivities', ...rungs]);
  await history.undo();
  assert.deepEqual(names(), ['obsp/connectivities'], 'one Undo takes the ladder back whole');
  await history.redo();
  assert.deepEqual(names(), ['obsp/connectivities', ...rungs]);
  assert.deepEqual(events, [], 'a move computes nothing');

  // A rung's row runs again as a run of its resolution: that result, here, so nothing is computed or recorded.
  const row = compute.results().find(each => each.result === 'obs/leiden_r2');
  assert.deepEqual([row.asked.type, row.asked.params.resolution, row.asked.params.resolutions], ['compute.leiden', 2, null]);
  const steps = stepsOf(history).length;
  assert.equal((await page.dispatcher.dispatch(row.asked.type, row.asked.params)).step, null);
  assert.equal(stepsOf(history).length, steps);

  // Its bytes removed for room, a rung is listed as not made and made again alone, from its recipe, to the same values.
  const record = (await keptCatalog(page.disk.environment).list()).find(each => each.id === row.id);
  await history.undo();
  assert.deepEqual(await removeComputedResults([`result:${record.path}`], page.disk.environment), { removed: 1, held: 0 });
  await history.redo();
  assert.deepEqual(compute.results().map(each => [each.result, each.state]), [['obsp/connectivities', 'ready'], ...rungs.map(name => [name, name === 'obs/leiden_r2' ? 'not-made' : 'ready'])]);
  await compute.make(row.id);
  await compute.queue.whenIdle();
  assert.deepEqual(events.filter(words => !words.startsWith('progress')), ['queued leiden make', 'started leiden make', 'ended leiden make done'], 'one rung made, as a run of its own');
  assert.deepEqual(compute.results().map(each => each.state), ['ready', 'ready', 'ready', 'ready'], 'its values are those the state names');

  // The graph it read replaced: the ladder's step is out of date, and so is every rung it made.
  await page.act('compute.neighbors', { n_neighbors: 7 });
  assert.deepEqual(compute.results().filter(each => rungs.includes(each.result)).map(each => each.state), ['out-of-date', 'out-of-date', 'out-of-date']);
  assert.equal(historyProblem(history), null);
});

test('replayed on another dataset, a ladder computes its rungs there under the names free there, and a later step that names a rung reads the one the replay made', async t => {
  const source = await openComputePage(t);
  await source.act('compute.leiden', { resolutions: [0.5, 1] });
  await source.act('compute.paga', { groups: 'leiden' });
  const plan = replayPlanOf(source.history.snapshot());
  assert.deepEqual(plan.steps.map(step => step.type), ['compute.neighbors', 'compute.leiden', 'compute.paga']);

  // The other dataset stores a graph and a column under the names the source's steps wrote.
  const page = await openComputePage(t, { dataset: { n: 400, graph: true, labels: true } });
  await page.history.replay({ ...plan, name: 'Elsewhere' });
  await page.compute.queue.whenIdle();
  assert.deepEqual(page.compute.results().map(row => row.result).filter(name => name.startsWith('obs/')), ['obs/leiden_r0.5', 'obs/leiden_2']);
  const paga = page.compute.results().find(row => row.method === 'paga');
  assert.equal(paga.asked.params.groups, 'leiden_2', 'the rung the source named is the one this replay made, never the file\'s of that name');
  assert.equal(historyProblem(page.history), null);
});

test('a step is out of date when what it read changes, and a delete applies a computed step again without computing', async t => {
  const page = await openComputePage(t, { extra: [], dataset: {} });
  const { compute, history, state, n } = page;
  // Half the cells shown, by no filter: clusters of the visible cells read what those are made of (the filters, the
  // cells hidden by hand, the view in focus) and nothing a filter could hide cells by (the fields' and the genes'
  // values: no filter is on); clusters of every cell read none of it.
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

  // A show that needs another action first records both, as one group of the history named by the show (a free
  // name); a show of one step makes no group, and a refused action stops the rest.
  const twoSteps = { label: 'Show', name: 'probe', type: 'a.set', params: { v: 7 }, before: [{ type: 'b.inc', params: {} }] };
  assert.equal(await dispatchShowAction(twoSteps, dispatcher.dispatch, page.history), true);
  assert.equal(await dispatchShowAction({ ...twoSteps, params: { v: 8 } }, dispatcher.dispatch, page.history), true);
  assert.equal(await dispatchShowAction({ ...twoSteps, params: { v: 9 }, before: [] }, dispatcher.dispatch, page.history), true);
  assert.deepEqual(stepsOf(page.history).slice(-5).map(([, group]) => group), ['Show probe', 'Show probe', 'Show probe (again)', 'Show probe (again)', null]);
  const before = stepsOf(page.history).length;
  const refusing = (type, params) => (type === 'b.inc' ? Promise.resolve(null) : dispatcher.dispatch(type, params));
  assert.equal(await dispatchShowAction(twoSteps, refusing, page.history), false);
  assert.equal(stepsOf(page.history).length, before, 'nothing after the refused action is dispatched');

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
  // The run before has left the queue: what its notification offered is no part of what follows.
  await compute.queue.whenIdle();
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

test('Show when done asked while the dataset opens: its history beginning meanwhile is no one doing something else, a step or another tracker after it is', async t => {
  // The dataset's first tracker starts once its starting view is applied (`dataset-history.js` `begin`), which at a
  // large file ends after a person can ask: a run asked before it lands after it.
  for (const [between, shown] of [[async () => {}, true], [page => page.act('a.set', { v: 1 }), false], [page => page.history.startTracker({ name: 'Another' }), false]]) {
    const page = await openShowPage(t, { started: false });
    // The graph a result shown would replace, mapped as the dataset opens (no step: nothing records yet).
    await page.act('compute.neighbors', {});
    assert.deepEqual([page.history.active, page.mapped()], [null, 'connectivities']);
    const held = page.hold();
    const running = page.act('compute.neighbors', { n_neighbors: 10, key_added: 'near', show: true });
    await held.reached;
    await page.history.startTracker();
    await between(page);
    held.release();
    assert.equal((await running).shown, shown);
    await page.compute.queue.whenIdle();
    assert.equal(page.mapped() === 'near_connectivities', shown);
    assert.deepEqual(page.offers.map(offer => offer.label), shown ? [] : ['Show']);
    assert.equal(stepsOf(page.history).at(-1)[0].split(' ')[0], 'Computed', 'the run is a step of the history it landed in');
    assert.equal(historyProblem(page.history), null);
  }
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

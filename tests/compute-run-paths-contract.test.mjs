/**
 * Every path of a Compute run beyond the core's (`compute-run-contract.test.mjs`
 * holds one chain end to end on both transports, the price, the plans and the
 * passes), on the same page (`helpers/compute-page.mjs`: the product's kernels
 * on real threads, the computed store on disk, a real history):
 *
 * - each method's own runs and chains: a UMAP over the graph a run made and
 *   over PCA made in the same chain, from a dataset with no latent space and
 *   from counts with no gene selection, on both transports, PCA's values
 *   one thread's; QC metrics and QC flags, by the gene names, and a gene
 *   selection replaced whole; PCA's refusals;
 * - the keys a run writes: a stored key never replaced, a computed one
 *   replaced or kept as asked, another method's never replaced, mounted or
 *   still to land; the scope of a modality's matrix;
 * - a ladder of Leiden resolutions handed over (`helpers/compute-ladder.mjs`;
 *   shared in the core run);
 * - a latent row that is not finite left out and counted;
 * - stopped while it waits, while it computes, while it lands and while
 *   its pass waits for a block, and failed in a worker, in a read and in the
 *   store: no step, nothing kept, the chain's memory given back, one
 *   sentence; the cells a run told the reader let go;
 * - the reads and the removal as the actions answer;
 * - a method in two parts priced at tens of thousands of cells, where its
 *   second part, planned as the run opens it, holds more than the whole
 *   chain.
 *
 * These run in `npm test`; the core run holds the central path (the
 * decision record of testing says which moved and why).
 *
 * Without it a method's own chain, a stopped run or a failed one could
 * leave a half-written result, a step that names nothing, or a queue that
 * never moves on, and the core run would not say so.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { ActionRefused } from '../assets/js/app/actions/dispatcher.js';
import { catalogDocument } from '../assets/js/app/actions/catalog.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { resultValueOf } from '../assets/js/app/agent/bridge/mcp-content.js';
import { mcpToolOf, toolIndexOf } from '../assets/js/app/agent/bridge/mcp-tools.js';
import { runToolCall } from '../assets/js/app/agent/bridge/tool-call.js';
import { computedTotalsOf } from '../assets/js/app/compute/computed-data.js';
import { indexOf } from '../assets/js/app/compute/computed-value.js';
import { recipeRows } from '../assets/js/app/compute/describe.js';
import { referenceStateOf } from '../assets/js/app/compute/reference-source.js';
import { citesOf, keysAt, referenceName, referenceOf, resolvedParams } from '../assets/js/app/compute/methods/define-method.js';
import { flavorWords } from '../assets/js/app/compute/methods/highly-variable-genes.js';
import { createResolver } from '../assets/js/app/compute/resolve.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { inputsRead } from '../assets/js/app/compute/methods/lines.js';
import { chainOf } from '../assets/js/app/compute/price.js';
import { COMPUTE_PART } from '../assets/js/app/worker-pool/kernel-run.js';
import { streamsFilling } from '../assets/js/data/anndata/reader/matrix-pass.js';
import { planChain } from '../assets/js/numerics/engine/chain.js';
import { EXACT_BELOW_CELLS } from '../assets/js/numerics/programs/neighbor-search.js';
import { KRYLOV_STEPS } from '../assets/js/numerics/programs/pca-krylov.js';
import { priceChain } from './helpers/chain-price.mjs';
import { openGenesOf } from './helpers/cite-state.mjs';
import { array, dense, mapping, sparse } from './helpers/anndata-store.mjs';
import { staysPending } from './helpers/settles.mjs';
import { computeInline } from './helpers/compute-inline.mjs';
import { getWorkerPool } from '../assets/js/app/worker-pool/worker-pool.js';
import { memoryReport } from '../assets/js/data/memory-budget.js';
import { cancelled, isCancellation } from '../assets/js/utils/abort.js';
import { promiseWithResolvers } from '../assets/js/utils/promise-resolvers.js';
import { awaitPerson, claimWaitsOnPerson, createPersonWaitClaims } from '../assets/js/utils/person-wait.js';
import { cellSetDigest, createCellIdentity } from '../assets/js/data/cell-identity.js';
import { beginCellsChange } from '../assets/js/data/open-cells-work.js';
import {
  DATASET_KEY, GROUPS, LATENT, adtMeasured, heard, keptIds, openComputePage, openFieldsPage, palantirPricedTightest, readElement, referencesOf, stepsOf,
} from './helpers/compute-page.mjs';
import {
  PASS_GENES, countsHeld, inlineFromCounts, openCountsPage, openPassPage, plantedCounts, readerParts,
} from './helpers/compute-counts.mjs';
import { assertLadderRunsAlone } from './helpers/compute-ladder.mjs';
import { until } from './helpers/until.mjs';

test('a UMAP reads the graph a run made and starts from the latent space that graph was made from; a file\'s graph names its own', async t => {
  const page = await openComputePage(t);
  const { compute } = page;
  const umap = await page.act('compute.umap', { maxiter: 20 });
  assert.deepEqual(umap.arrays, [{ slot: 'obsm', key: 'X_umap' }, { slot: 'uns', key: 'umap' }]);
  const recipe = indexOf(page.computed.value()).byId.get(umap.result).recipe;
  assert.deepEqual(recipe.inputs.map(input => [input.role, input.key, Object.keys(input.from)[0]]), [['graph', 'connectivities', 'result'], ['rep', LATENT.key, 'file'], ['paga', null, 'file']]);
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
  assert.deepEqual(indexOf(stored.computed.value()).byId.get(placed.result).recipe.inputs.map(input => [input.key, Object.keys(input.from)[0]]), [['connectivities', 'file'], [LATENT.key, 'file'], [null, 'file']]);
  assert.equal(placed.cells, stored.n);
});

test('a sign-in a run\'s reads meet is the run\'s wait on the person, not that of an action claiming the page', async t => {
  const page = await openComputePage(t);
  // The shown dataset's reader, as the run's claim reaches it (`AnnDataReaderClient.claimWaitsOnPerson`; what the
  // reader passes on is `source-access-contract`'s): its first read of the latent meets an expired sign-in.
  const reader = createPersonWaitClaims();
  page.adapter.claimWaitsOnPerson = claim => reader.claim(claim);
  const read = page.adapter.fillObsmRows.bind(page.adapter);
  const signIn = promiseWithResolvers();
  let asked = false;
  page.adapter.fillObsmRows = async (...args) => {
    if (!asked) {
      asked = true;
      await awaitPerson(signIn.promise, { claims: reader.list() });
    }
    return read(...args);
  };
  const others = [];
  const unclaim = claimWaitsOnPerson(() => answer => {
    others.push(answer);
    return answer;
  });
  t.after(unclaim);
  const running = page.act('compute.neighbors', {});
  await until(() => asked, 'the run reads the latent');
  assert.deepEqual([reader.list().length, others.length], [1, 0], 'the run claims its reader; the action claiming the page waits for none of it');
  signIn.resolve('token');
  assert.equal((await running).cells, page.n);
  assert.equal(reader.list().length, 0, 'its claim ends with its reads');
});

test('cells opened while a run makes what it needs first give no step of it other cells than the others', async t => {
  for (const cells of ['auto', 'visible', 'visible:page:Kept']) {
    const page = await openComputePage(t, { cellSubset: { mode: 'subsample', k: 120 } });
    const { state, client } = page;
    if (cells !== 'auto') state.categoryTransparency = Uint8Array.from({ length: 120 }, (_, cell) => (cell % 2));
    const { nOriginal: nObs } = state.cellIdentity;
    // Every third cell is on the page, and of those every second one is shown.
    const paged = state.cellIdentity.toOriginal(Uint32Array.from({ length: 40 }, (_, i) => 3 * i));
    const pagedNow = () => Uint32Array.from(state.cellIdentity.openPositionsOf(paged)).sort();
    state.switchToPage(state.createHighlightPage('Kept').id);
    state.addHighlightDirect({ type: 'lasso', label: 'kept', cellIndices: pagedNow() });
    const n = { auto: 120, visible: 60, 'visible:page:Kept': 20 }[cells];
    const taken = cellSetDigest(nObs, Uint32Array.from(paged.filter((_, i) => i % 2 === 1)).sort());
    /** Those open and more, in another order: each cell stands elsewhere now (`app/open-cells-resize.js`). */
    const first = client.cellSubset.kept;
    const open = async k => {
      const others = Uint32Array.from({ length: nObs }, (_, cell) => cell).filter(cell => !first.includes(cell));
      const kept = Uint32Array.of(...first, ...others.subarray(0, k - first.length)).sort();
      await client.reopenCells({ cellSubset: { mode: 'kept', kept, spec: { method: 'uniform', nObs, k, seed: 7 } } });
      state.pointCount = k;
      state.categoryTransparency = new Uint8Array(k).fill(1);
      state.setCellIdentity(createCellIdentity(client.cellSubset));
      state.getHighlightPages().find(({ name }) => name === 'Kept').highlightedGroups[0].cellIndices = pagedNow();
    };
    // A step comes once the neighbors are being made.
    const read = page.adapter.fillObsmRows.bind(page.adapter);
    let grown = false;
    page.adapter.fillObsmRows = async (...args) => {
      if (!grown) {
        grown = true;
        await open(200);
      }
      return read(...args);
    };
    const umap = await page.act('compute.umap', { maxiter: 10, cells });
    assert.deepEqual([grown, umap.cells], [true, n]);
    const [neighbors, layout] = page.computed.value().results;
    assert.deepEqual([neighbors.method, neighbors.recipe.scope], ['neighbors', layout.recipe.scope]);
    if (cells === 'visible:page:Kept') assert.equal(layout.recipe.scope.cells, taken, 'the cells of the page the view showed, wherever they stand now');
    // Asked while a step is under way, a run waits for it and takes the cells it opened.
    const end = beginCellsChange();
    const asked = page.act('compute.neighbors', { cells: 'all', n_neighbors: 5, key_added: 'five' });
    await open(220);
    end();
    assert.equal((await asked).cells, 220);
  }
});

test('a key the file stores is never replaced; a computed key is replaced or kept as asked; a subset of the cells is its own result', async t => {
  const page = await openComputePage(t, { dataset: { graph: true, labels: true } });
  const { compute, n } = page;
  const first = await page.act('compute.leiden', {});
  assert.deepEqual(first.arrays[0], { slot: 'obs', key: 'leiden_2' }, 'the usual name takes the first number the file does not have');
  await assert.rejects(page.act('compute.leiden', { key_added: 'leiden' }), error => error instanceof ActionRefused && error.code === 'compute-key-taken');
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
  // Under a name that holds clusters of other cells, a run says what it takes the place of; one of the same cells says nothing.
  const said = await page.act('compute.leiden', { cells: 'visible', key_added: 'leiden_2' });
  assert.deepEqual(said.notes.filter(note => note.includes('takes the place')), [`leiden_2 takes the place of the one computed on ${n} cells; this one is of ${n / 2}. Undo brings the earlier one back; under a name of its own both stay.`]);
  const same = await page.act('compute.leiden', { cells: 'visible', key_added: 'half', resolution: 2 });
  assert.deepEqual(same.notes.filter(note => note.includes('takes the place')), []);
  await assert.rejects(page.act('compute.leiden', { cells: 'page:no such page' }), error => error instanceof ActionRefused && error.code === 'no-such-page');
  page.state.categoryTransparency = new Uint8Array(n);
  await assert.rejects(page.act('compute.leiden', { cells: 'visible', key_added: 'none' }), error => error instanceof ActionRefused && error.code === 'compute-no-cells');
  await assert.rejects(page.act('compute.leiden', { graph: 'no_graph' }), error => error instanceof ActionRefused && error.code === 'no-such-graph' && error.missing.name === 'no_graph');
  for (const min_dist of [5, 2]) {
    await assert.rejects(page.act('compute.umap', { min_dist }), error => error instanceof ActionRefused && error.code === 'method-option-value');
  }
});

test('two methods given one name both stay, the later one numbered, also when the earlier has not landed yet; an array pushed takes neither\'s', async t => {
  const page = await openComputePage(t, { dataset: { n: 240 } });
  const { compute, state } = page;
  const names = () => compute.results().map(row => row.result);
  const near = await page.act('compute.neighbors', { key_added: 'x' });
  assert.equal(state.getDataMapping().knn, 'x_connectivities');
  // Neighbors and Leiden both write uns['x']: the clusters take the next number and say whose the name is, and the graph
  // they were made on, which the data mapping names, is there.
  const clusters = await page.act('compute.leiden', { key_added: 'x' });
  assert.deepEqual([clusters.name, clusters.arrays], ['x_2', [{ slot: 'obs', key: 'x_2' }, { slot: 'uns', key: 'x_2' }]]);
  assert.ok(clusters.notes.includes("uns['x'] is of neighbors, which stays: this result is named x_2."), clusters.notes.join(' '));
  assert.deepEqual([names(), state.getDataMapping().knn], [['obsp/x_connectivities', 'obs/x_2'], 'x_connectivities']);
  // A run left to Automatic reads the mapped graph; the clusters asked again by the same name take their own place.
  const again = await page.act('compute.leiden', { key_added: 'x', resolution: 0.4 });
  assert.deepEqual([again.name, compute.results().map(row => row.id)], ['x_2', [near.result, again.result]]);

  // Asked while the run before it is computing (the read of its latent space held open): named beside what that one
  // will write, as an array pushed meanwhile is; two of one method told to keep both are both kept.
  const fill = page.adapter.fillObsmRows.bind(page.adapter);
  const { promise: held, resolve: release } = promiseWithResolvers();
  const { promise: reading, resolve: reached } = promiseWithResolvers();
  page.adapter.fillObsmRows = async (...args) => { reached(); await held; return fill(...args); };
  const graph = page.act('compute.neighbors', { key_added: 'y', n_neighbors: 9 });
  await reading;
  const stopped = page.act('compute.leiden', { key_added: 'w', graph: 'x_connectivities' });
  const later = [
    page.act('compute.umap', { key_added: 'y', maxiter: 5, graph: 'x_connectivities' }),
    ...[1, 2].map(resolution => page.act('compute.leiden', { key_added: 'z', resolution, graph: 'x_connectivities', if_exists: 'keep' })),
  ];
  await until(() => compute.queue.state().runs.length === 5, 'every run is in the queue');
  const pushed = key => page.act('embedding.push', { key, n_obs: page.n, cells: null, dimensions: 2, values: new Float32Array(page.n * 2) });
  await assert.rejects(pushed('y_2'), { code: 'push-key-computed' });
  // One stopped while it waits lets its name go.
  await page.act('compute.cancel', { run: 2 });
  await assert.rejects(stopped, isCancellation);
  assert.equal((await pushed('w')).name, 'w');
  release();
  assert.deepEqual((await Promise.all([graph, ...later])).map(each => each.name), ['y', 'y_2', 'z', 'z_2']);
  assert.deepEqual(names(), ['obsp/x_connectivities', 'obs/x_2', 'obsm/w', 'obsp/y_connectivities', 'obsm/y_2', 'obs/z', 'obs/z_2']);
  // A run whose steps take the name first is numbered past them: clusters named as the neighbors they are computed on.
  await page.act('compute.remove', { result: 'obsp/x_connectivities', with_dependents: true });
  assert.equal(state.getDataMapping().knn, null, 'removed, it is mapped no more');
  const chained = await page.act('compute.leiden', { key_added: 'neighbors' });
  assert.deepEqual([chained.name, names().slice(-2)], ['neighbors_2', ['obsp/connectivities', 'obs/neighbors_2']]);
});

test('handed: a ladder of resolutions is one step on one place of the queue that lands a result a resolution, each the bytes, recipe and name of a run of that resolution alone', t => assertLadderRunsAlone(t, false));

test('a scope on a modality\'s matrix is the cells it measured: the reader is told the scope a price names, and a scope of none of them is refused', async t => {
  const n = 600;
  const counts = plantedCounts(n, 'csr');
  const page = await openComputePage(t, { dataset: { n, X: counts.X, genes: [...PASS_GENES], adt: 500 } });
  const measured = adtMeasured(n, 500);
  assert.equal(measured.length, 500);
  assert.equal(page.state.getDataMapping().modality, 'adt', 'the modality it opens with');
  const told = [];
  const define = page.adapter.defineScope.bind(page.adapter);
  page.adapter.defineScope = async cells => {
    const scope = await define(cells);
    told.push(scope);
    return scope;
  };
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const method = methodOf('qc-metrics');
  const params = { ...method.options.defaults(), cells: 'all' };
  const [priced] = await resolver.runPlans(method, params, { pricing: true });
  assert.deepEqual(told, [], 'a price tells the reader of no scope');
  assert.deepEqual(priced.scope, { digest: cellSetDigest(n, measured), n: 500, datasetCells: n }, 'priced on the cells adt measured, of the dataset\'s cells');
  assert.equal(priced.modality, 'adt');

  const qc = await page.act('compute.qc-metrics', {});
  await page.compute.queue.whenIdle();
  // Each plan of the run (what it needs first, then its own) tells the reader the one scope its price named.
  assert.ok(told.length > 0);
  assert.deepEqual([...new Map(told.map(scope => [scope.digest, scope])).values()], [{ digest: priced.scope.digest, n: priced.scope.n }], 'the run tells the reader the scope its price named');
  const toldBefore = told.length;
  assert.equal(indexOf(page.computed.value()).byId.get(qc.result).recipe.scope.cells, priced.scope.digest);

  // Every cell the view shows is one adt did not measure.
  const unmeasured = new Set(Array.from({ length: n }, (_, cell) => cell).filter(cell => !measured.includes(cell)));
  page.state.categoryTransparency = Uint8Array.from({ length: n }, (_, cell) => (unmeasured.has(cell) ? 1 : 0));
  const none = error => error instanceof ActionRefused && error.code === 'compute-modality-no-cells';
  await assert.rejects(resolver.runPlans(method, { ...params, cells: 'visible' }, { pricing: true }), none);
  await assert.rejects(page.compute.priceRun('compute.qc-metrics', { cells: 'visible' }), none);
  await assert.rejects(page.act('compute.qc-metrics', { cells: 'visible' }), none);
  assert.equal(told.length, toldBefore, 'nothing more is told');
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

test('a run says the round it is in, one in the method\'s own word, of how many it makes', async t => {
  const page = await openComputePage(t, { dataset: { n: 240, graph: true } });
  const said = new Set();
  page.compute.queue.subscribe(({ run }) => { if (run.round !== null) said.add(run.round); });
  // More epochs than the test waits for: it is stopped once it has said one.
  const run = page.act('compute.umap', { maxiter: 1_000_000 });
  await until(() => said.size > 0, 'the run says its round');
  assert.match([...said][0], /^epoch [\d,]+ of 1,000,000$/);
  await page.act('compute.cancel', {});
  await assert.rejects(run, isCancellation);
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

test('a result a landing reads and this browser cannot give back is made inside the run: neither waits for the other', async t => {
  const page = await openComputePage(t);
  // Where a landing has the views read what changed, the reader says that the result just kept is not here (its copy damaged).
  const rebind = page.state.rebindMappedArrays.bind(page.state);
  let made = 0;
  page.state.rebindMappedArrays = async which => {
    await rebind(which);
    const [{ id }] = page.computed.holders();
    await page.client._notMadeHandler({ id, slot: 'obsp', key: 'connectivities' });
    made++;
  };
  const done = await page.act('compute.neighbors', {});
  assert.equal(done.cells, page.n);
  assert.equal(made, 1);
  assert.deepEqual(await keptIds(page), [done.result]);
  assert.equal(page.compute.queue.state().runs.length, 0);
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
  await assert.rejects(page.act('compute.leiden', { cells: 'visible', key_added: 'leiden' }), error => error instanceof ActionRefused && error.code === 'compute-key-taken');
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
  const said = t.mock.method(console, 'error', () => {});
  let failed;
  await assert.rejects(page.act('compute.neighbors', {}), error => {
    failed = error;
    return error instanceof ActionRefused && error.code === 'run-failed' && error.cause instanceof Error && !isCancellation(error.cause);
  });
  assert.deepEqual(said.mock.calls.map(({ arguments: [, error] }) => error), [failed.cause], 'the console has the error itself, once');
  said.mock.restore();
  await clean();

  // The cells are read again while the run's input is read: the reader's generation moved (its requests end
  // `released`, as `reader.js` `_superseded` ends them), or a pass's store was replaced (`superseded`).
  for (const kind of ['released', 'superseded']) {
    page.adapter.fillObsmRows = async () => { throw cancelled(kind, 'The cells were read again.'); };
    await assert.rejects(page.act('compute.neighbors', {}), error => error instanceof ActionRefused && error.code === 'run-cells-reread' && isCancellation(error.cause), kind);
    await clean();
  }
  page.adapter.fillObsmRows = fill;

  // The browser's storage refuses the result.
  const put = page.adapter.computedPut.bind(page.adapter);
  page.adapter.computedPut = async () => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); };
  await assert.rejects(page.act('compute.neighbors', {}), error => error instanceof ActionRefused && error.code === 'result-not-stored' && error.cause?.name === 'QuotaExceededError');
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

test('a result the browser has no room for is shown, and its run says that it is held for the visit only', async t => {
  const page = await openComputePage(t);
  page.disk.environment.indexedDB.refusePuts(() => new DOMException('', 'QuotaExceededError'));
  const held = await page.act('compute.neighbors', {});
  assert.deepEqual(await keptIds(page), []);
  for (const { slot, key } of held.arrays) assert.ok(await readElement(page, held.result, slot, key), `${slot}['${key}'] is read`);
  assert.equal(stepsOf(page.history).length, 1);
  assert.deepEqual([page.told.length, page.toldLines.length], [1, 1], 'said on its card');
  assert.ok(page.told[0].endsWith(held.notes[0]));
  const detailsOf = ({ arrays: [{ slot, key }] }) => page.act('compute.result', { result: `${slot}/${key}` });
  assert.ok((await detailsOf(held)).notes.includes(held.notes[0]), 'and in its details for as long as it is so');
  // With room again, the next one is kept, and says nothing.
  page.disk.environment.indexedDB.refusePuts(() => null);
  const kept = await page.act('compute.neighbors', { n_neighbors: 7 });
  assert.deepEqual(await keptIds(page), [kept.result]);
  assert.equal(held.notes.length, kept.notes.length + 1);
  assert.ok(!(await detailsOf(kept)).notes.includes(held.notes[0]));
  assert.deepEqual([page.told.length, page.toldLines.length], [1, 1]);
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
  assert.deepEqual(read.elements.map(element => [element.slot, element.key, element.modality, element.axis, element.final, element.encoding]),
    [['obs', 'leiden', null, 'cells', true, 'categorical'], ['uns', 'leiden', null, null, true, 'dict']]);
  assert.equal(read.genes, null, 'a result that ranks no genes names none');
  await assert.rejects(page.act('compute.result', { result: 'obs/leiden', component: 1 }), { code: 'result-no-loadings' });
  assert.equal(read.elements[0].categories.reduce((sum, category) => sum + category.cells, 0) + (read.elements[0].cells_without_value ?? 0), page.n);
  // The graph it read, made by the run: named by the key it has, left to Automatic in what was asked.
  assert.equal(read.reference, 'scanpy');
  assert.equal(read.reference_line, methodOf('leiden').code({ ...methodOf('leiden').options.defaults(), graph: 'connectivities' }));
  assert.equal(read.summary.clusters, read.elements[0].categories.length);
  // Of every cell: the numbers that recipe answers (no refinement's).
  assert.deepEqual(compute.result('obs/leiden').summaryRows.map(row => row.key), methodOf('leiden').summary.filter(entry => entry.when === null || entry.when({})).map(entry => entry.key));
  await assert.rejects(page.act('compute.result', { result: 'obs/none' }), error => error instanceof ActionRefused && error.code === 'no-such-result');
  // A graph of the groups names the groups it is of, and counts no cells of them: no element of it says a category
  // with cells; its numbers are its connectivity table, the strongest pair first.
  await page.act('compute.paga', { groups: 'leiden' });
  const paga = await page.act('compute.result', { result: 'uns/paga' });
  assert.deepEqual(paga.elements.filter(element => element.categories !== undefined), []);
  const connectivity = paga.tables.find(table => table.id === 'connectivity');
  assert.deepEqual(connectivity.columns.slice(0, 3), ['group_a', 'group_b', 'connectivity']);
  assert.ok(connectivity.rows.every((row, at) => at === 0 || row[2] <= connectivity.rows[at - 1][2]), 'the strongest pair first');
  assert.deepEqual(await page.act('compute.remove', { result: 'uns/paga' }), { removed: 1, results: 'uns/paga' });

  // The graph is what the clusters were computed from.
  assert.deepEqual(compute.results()[0].dependants, ['obs/leiden']);
  await assert.rejects(page.act('compute.remove', { result: 'obsp/connectivities' }), { code: 'result-has-dependents' });
  assert.deepEqual(await page.act('compute.remove', { result: 'obs/leiden' }), { removed: 1, results: 'obs/leiden' });
  assert.deepEqual(compute.results().map(row => row.result), ['obsp/connectivities']);
  await page.history.undo();
  assert.deepEqual(await page.act('compute.remove', { result: 'obsp/connectivities', with_dependents: true }), { removed: 2, results: 'obsp/connectivities, obs/leiden' });
  assert.deepEqual(compute.results(), []);
  assert.equal(page.state.getDataMapping().knn, null);
  // An agent reads every option of a method, and its call takes one its tool does not list.
  const catalog = getActionCatalog();
  const tools = toolIndexOf(catalog);
  const called = async (name, args) => {
    const { result } = await runToolCall({ actions: page.dispatcher, tools, name, args, agent: 'Claude', turn: 'turn-options', signal: null, scopeOf: () => ({ summariesOnly: true }) });
    assert.equal(result.isError, false, result.content[0]?.text);
    return resultValueOf(result.content[0].text);
  };
  const listed = await called('compute_options', { method: 'leiden' });
  const hidden = listed.options.find(option => option.key === 'n_iterations');
  assert.deepEqual([hidden.in_tool, hidden.default, hidden.min], [false, 2, 1]);
  assert.equal(Object.hasOwn(mcpToolOf(catalogDocument(catalog).actions.find(action => action.type === 'compute.leiden')).inputSchema.properties, hidden.key), false);
  await called('compute_leiden', { [hidden.key]: 3, key_added: 'longer' });
  const longer = await page.act('compute.result', { result: 'obs/longer' });
  assert.equal(longer.recipe.find(row => row.name === hidden.label).value, '3');
});

for (const [transport, isolated] of [['shared', true], ['handed', false]]) {
  for (const format of ['csr', 'csc']) {
    test(`${transport}, ${format === 'csr' ? 'by cells' : 'by genes'}: a pass stopped while its program waits for a block leaves no step, no result and nothing of the reader's pass, and the next run reads the matrix again`, async t => {
      const page = await openPassPage(t, { isolated, format });
      const { compute, history, totals } = page;
      const before = stepsOf(history).length;
      const stream = page.adapter.streamMatrix.bind(page.adapter);
      let release;
      let reached;
      const held = new Promise(resolve => { release = resolve; });
      const reading = new Promise(resolve => { reached = resolve; });
      page.adapter.streamMatrix = async (...args) => { reached(); await held; return stream(...args); };
      const running = page.pass.act({});
      await reading;
      assert.ok(memoryReport().workingSet[COMPUTE_PART] > 0, 'the chain is open');
      assert.deepEqual(await page.act('compute.cancel', {}), { stopped: true });
      release();
      await assert.rejects(running, isCancellation);
      await compute.queue.whenIdle();
      page.adapter.streamMatrix = stream;
      assert.equal(stepsOf(history).length, before);
      assert.deepEqual(await keptIds(page), []);
      assert.equal(memoryReport().workingSet[COMPUTE_PART], undefined);
      assert.deepEqual(readerParts(), []);
      assert.equal(streamsFilling(), 0);
      const again = await page.pass.act({});
      assert.deepEqual([...(await readElement(page, again.result, 'obs', 'pass_total')).parts.values], [...totals]);

      // A pass whose store was read again since its cut was made ends the run in one sentence, and leaves nothing.
      page.adapter.streamMatrix = async () => { throw cancelled('superseded', 'The matrix was read again since this pass was planned.'); };
      await assert.rejects(page.pass.act({ key_added: 'later' }), error => error instanceof ActionRefused && error.code === 'run-cells-reread' && isCancellation(error.cause));
      page.adapter.streamMatrix = stream;
      await compute.queue.whenIdle();
      assert.deepEqual(await keptIds(page), [again.result]);
      assert.equal(memoryReport().workingSet[COMPUTE_PART], undefined);
    });
  }
}

// ---------------------------------------------------------------------------
// PCA, and what is computed from it in the same run
// ---------------------------------------------------------------------------

for (const [transport, isolated] of [['shared', true], ['handed', false]]) {
  test(`${transport}: a UMAP of a dataset with no latent space computes PCA and neighbors first in one chain, each reading PCA's scores where they lie; PCA's values are one thread's`, async t => {
    // The fewest cells the search that permutes its latent's rows in place takes (`neighborProgramFor`).
    const page = await openCountsPage(t, { isolated, n: EXACT_BELOW_CELLS });
    const { compute, history, n } = page;
    const latents = [];
    const fill = page.adapter.fillObsmRows.bind(page.adapter);
    page.adapter.fillObsmRows = (key, options) => {
      latents.push(key);
      return fill(key, options);
    };
    const price = await compute.priceRun('compute.umap', { maxiter: 20 });
    assert.deepEqual(price.steps.map(step => [step.method, step.why]), [['pca', 'needs'], ['neighbors', 'needs'], ['umap', 'asked']]);
    assert.equal(price.passes, 1 + KRYLOV_STEPS + 3, 'the totals of every gene, then PCA by cells: the moments, a traversal a product, the scores');
    assert.equal(price.reads.values, 'log1p');

    await page.act('compute.umap', { maxiter: 20 });
    await compute.queue.whenIdle();
    assert.deepEqual(stepsOf(history).map(([, , type]) => type), ['compute.pca', 'compute.neighbors', 'compute.umap']);
    assert.deepEqual(latents, [], 'neighbors and the UMAP read no latent space from the store: both are linked to PCA\'s scores in the chain');
    const named = indexOf(page.computed.value()).byKey;
    for (const key of ['obsm/X_pca', 'varm/PCs', 'uns/pca', 'obsp/connectivities', 'obsm/X_umap']) assert.ok(named.has(key), key);
    assert.equal(page.state.getDataMapping().latent, 'X_pca', 'PCA lands as the latent space when the mapping names none');

    const [pca, neighbors] = inlineFromCounts(n, [['neighbors', {}]]);
    const id = named.get('obsm/X_pca').result.id;
    const scores = await readElement(page, id, 'obsm', 'X_pca');
    assert.deepEqual([...scores.parts.values], [...pca.elements[0].array.values]);
    const loadings = (await readElement(page, id, 'varm', 'PCs')).parts.values;
    assert.deepEqual([...loadings], [...pca.elements[1].array.values]);
    const k = pca.summary.components;
    for (const gene of [3, 6]) assert.deepEqual([...loadings.subarray(gene * k, (gene + 1) * k)], new Array(k).fill(0), `gene ${gene} is not selected`);
    // A component's genes with their loadings: the sign says which of them rise together.
    const told = (await page.act('compute.result', { result: 'obsm/X_pca', component: 2, top: 4 })).genes;
    const second = Array.from({ length: loadings.length / k }, (_, gene) => loadings[gene * k + 1]);
    const strongest = second.map((_, gene) => gene).sort((a, b) => Math.abs(second[b]) - Math.abs(second[a]) || a - b).slice(0, 4);
    assert.deepEqual(told, { names: strongest.map(gene => `g${gene}`), loadings: strongest.map(gene => second[gene]), of: second.length });
    assert.equal(new Set(told.loadings.map(Math.sign)).size, 2, 'genes at both ends');
    const graph = await readElement(page, named.get('obsp/connectivities').result.id, 'obsp', 'connectivities');
    assert.deepEqual([...graph.parts.indices], [...neighbors.elements.find(element => element.key === 'connectivities').sparse.indices]);
  });
}

test('neighbors of fewer columns than PCA made, in the run that makes PCA, compare the first of them; stored by genes, PCA is the same bytes', async t => {
  const page = await openCountsPage(t, { format: 'csc' });
  const price = await page.compute.priceRun('compute.neighbors', { n_pcs: 2 });
  assert.equal(price.passes, 1 + 2 * (KRYLOV_STEPS + 1) + 1, 'by genes: the totals, two traversals a product, the scores');
  const outcome = await page.act('compute.neighbors', { n_pcs: 2 });
  await page.compute.queue.whenIdle();
  const [pca, neighbors] = inlineFromCounts(page.n, [['neighbors', { n_pcs: 2 }]]);
  const named = indexOf(page.computed.value()).byKey;
  const scores = await readElement(page, named.get('obsm/X_pca').result.id, 'obsm', 'X_pca');
  assert.deepEqual([...scores.parts.values], [...pca.elements[0].array.values], 'a matrix stored by genes gives the scores of one stored by cells');
  const graph = await readElement(page, outcome.result, 'obsp', 'connectivities');
  assert.deepEqual([...graph.parts.indices], [...neighbors.elements.find(element => element.key === 'connectivities').sparse.indices]);
  assert.deepEqual(indexOf(page.computed.value()).byId.get(outcome.result).recipe.inputs[0].columns, [0, 2]);
});

test('a column named like the cells\' totals that holds less than their genes divides no value: the genes are summed, and the result says so; one that agrees is read', async t => {
  const { totals } = plantedCounts(300, 'csr');
  const guide = array(Float64Array.from(totals, (_, cell) => cell % 3));
  for (const format of ['csr', 'csc']) {
    const page = await openCountsPage(t, { format, obs: { 'UMI count': guide } });
    const { result: id } = await page.act('compute.pca', {});
    await page.compute.queue.whenIdle();
    const { recipe } = indexOf(page.computed.value()).byId.get(id);
    const { source, refused } = recipe.params.totals;
    assert.deepEqual([source, refused.map(({ key, why }) => [key, why])], ['summed', [['UMI count', 'short']]], format);
    const [pca] = inlineFromCounts(page.n);
    assert.deepEqual([...(await readElement(page, id, 'obsm', 'X_pca')).parts.values], [...pca.elements[0].array.values], `${format}: the values of the genes' own sums`);
    const [{ cells, of }] = refused;
    assert.equal(recipeRows(recipe).find(row => row.name === 'Cell totals').value, `summed from the matrix; obs['UMI count'] holds less than the genes of ${cells} of the ${of} cells looked at`);
    assert.ok(cells > of / 2 && of <= page.n);
  }
  const page = await openCountsPage(t, { obs: { 'UMI count': guide, ncounts: array(Float64Array.from(totals, total => total * 2)) } });
  const { result: id } = await page.act('compute.pca', {});
  await page.compute.queue.whenIdle();
  const { recipe } = indexOf(page.computed.value()).byId.get(id);
  assert.deepEqual(recipe.params.totals, { source: 'stored', key: 'ncounts' });
  assert.equal(recipeRows(recipe).find(row => row.name === 'Cell totals').value, "from obs['ncounts'] (stored)");
  // The methods text says the column.
  assert.match(page.history.snapshot().histories[0].steps.at(-1).sentence, / of values normalized to 10,000 by obs\['ncounts'\] · log1p/);
});

test('the column a reference\'s file names as its cells\' totals is taken at its word, as the page\'s own is', async t => {
  const text = value => array([value], { dtype: '|O', shape: [], attrs: { 'encoding-type': 'string', 'encoding-version': '0.2.0' } });
  const references = referencesOf(t, { atlas: { dataset: {
    n: 40, obs: { depth: array(new Float64Array(40).fill(1000)) },
    uns: { cellucid: mapping({ totalCounts: mapping({ field: text('depth'), over: text('all genes') }) }) },
  } } });
  const lease = await references.acquire({ reference: 'atlas' });
  assert.deepEqual(referenceStateOf(lease, { getExpressionTransform: () => null }).storedCellTotals(), { field: 'depth', over: 'all genes' });
  lease.release();
});

test('PCA refuses a gene column that is not there or marks too few genes; with Only the selected genes off it reads every gene', async t => {
  const page = await openCountsPage(t);
  await assert.rejects(page.compute.priceRun('compute.pca', { mask_var: 'absent' }), { code: 'no-such-gene-column' });
  const every = await page.compute.priceRun('compute.pca', { use_mask: false });
  assert.equal(every.passes, 1 + KRYLOV_STEPS + 3);
  const outcome = await page.act('compute.pca', { use_mask: false });
  await page.compute.queue.whenIdle();
  const result = indexOf(page.computed.value()).byId.get(outcome.result);
  assert.deepEqual(result.recipe.inputs.find(input => input.role === 'mask').key, null);
  assert.equal(outcome.genes, PASS_GENES.length);
  assert.equal(outcome.components, PASS_GENES.length - 1, 'one fewer than the genes');
  assert.equal(outcome.rank, 4, 'the five distinct cells of the counts span four directions');
});

test('a matrix that holds a value a run cannot compute from is refused with how many, whatever a later step would say of it, and nothing lands', async t => {
  const n = 120;
  // The planted counts with one value missing.
  const indptr = [0];
  const indices = [];
  const values = [];
  for (let cell = 0; cell < n; cell++) {
    for (let gene = 0; gene < PASS_GENES.length; gene++) {
      const counts = (cell + 3 * gene) % 5;
      if (counts === 0) continue;
      indices.push(gene);
      values.push(cell === 70 && gene === 1 ? NaN : counts);
    }
    indptr.push(indices.length);
  }
  const page = await openCountsPage(t, { n, X: sparse({ format: 'csr', indptr: Int32Array.from(indptr), indices: Int32Array.from(indices), data: Float32Array.from(values), shape: [n, PASS_GENES.length] }) });
  const steps = stepsOf(page.history).length;
  await assert.rejects(page.act('compute.pca', { values: 'stored' }), error => error instanceof ActionRefused && error.code === 'not-counts');
  // Its pass ends at the value, so its ranking is handed genes that are all alike.
  await assert.rejects(page.act('compute.highly-variable-genes', { flavor: 'pearson_residuals', n_top_genes: 2 }), error => error instanceof ActionRefused && error.code === 'not-counts');
  await page.compute.queue.whenIdle();
  assert.equal(stepsOf(page.history).length, steps, 'no step');
  assert.equal(indexOf(page.computed.value()).byKey.size, 0, 'nothing lands');
});

/** The genes of the counts QC reads here: two mitochondrial, two ribosomal, one hemoglobin and two others, by name. */
const QC_GENES = Object.freeze(['MT-CO1', 'MT-ND1', 'RPL3', 'RPS6', 'HBB', 'g5', 'g6']);

/** A compute page whose dataset stores `plantedCounts` over `QC_GENES`, its cells grouped by `cell_type`. */
async function openQcPage(t, { isolated = true, n = 300, format = 'csr' } = {}) {
  const counts = plantedCounts(n, format);
  const page = await openComputePage(t, { isolated, dataset: { n, X: counts.X, genes: [...QC_GENES] } });
  return { ...page, ...counts };
}

/** The families of `QC_GENES` as the reader marks them, a bit a family in the order of the recipe's (mt, ribo, hb). */
const QC_FAMILY_BITS = Uint8Array.of(1, 1, 2, 2, 4, 0, 0);

/** QC metrics and then QC flags on `countsHeld`, in one thread, the flags fed by the metrics: the page's values. */
function inlineQc(n, flagsOptions = {}) {
  const qc = methodOf('qc-metrics');
  const flags = methodOf('qc-flags');
  const matrix = countsHeld(n);
  const shape = {
    cells: n, families: 3,
    expression: { genes: QC_GENES.length, selected: QC_GENES.length, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
  };
  const asked = qc.options.defaults();
  const resolved = qc.kernel.resolve(asked, shape);
  const flagsAsked = { ...flags.options.defaults(), ...flagsOptions };
  const grouped = flagsAsked.per_sample && flagsAsked.groupby !== null;
  const flagsShape = { cells: n, labelings: { groups: grouped ? { categories: GROUPS.length } : null }, result: { roles: [] } };
  const flagsResolved = flags.kernel.resolve(flagsAsked, flagsShape);
  return computeInline([
    {
      method: qc, resolved, shape, keys: keysAt(qc, { params: { ...asked, ...resolved.params } }).written,
      inputs: { matrix: { key: null, columns: null }, families: { key: null, columns: null } },
      arrays: { matrix: { matrix }, families: { bits: QC_FAMILY_BITS } },
    },
    {
      method: flags, resolved: flagsResolved, shape: flagsShape, feeds: { metrics: { method: 0, output: 'total_counts' } },
      keys: keysAt(flags, { params: { ...flagsAsked, ...flagsResolved.params } }).written,
      inputs: { metrics: { key: 'total_counts', columns: null }, groups: { key: grouped ? flagsAsked.groupby : null, columns: null } },
      arrays: { groups: { codes: grouped ? Int32Array.from({ length: n }, (_, cell) => cell % GROUPS.length) : new Int32Array(0) } },
      answers: { groups: { codes: { categories: [...GROUPS] } } },
    },
  ]);
}

for (const [transport, isolated] of [['shared', true], ['handed', false]]) {
  test(`${transport}: QC metrics are the bytes of one thread, by the gene names; the Expression values' totals are not taken from them; QC flags read them where they are`, async t => {
    const page = await openQcPage(t, { isolated });
    const { state, n } = page;
    const plan = state.cellTotalsPlan();
    const candidates = state.libraryTotalCandidates().candidates;
    const qc = await page.act('compute.qc-metrics', {});
    await page.compute.queue.whenIdle();
    assert.deepEqual([qc.mt_genes, qc.ribo_genes, qc.hb_genes], [2, 2, 1], 'the families by the gene names');
    assert.equal(qc.counts, true);
    const [inline, inlineFlags] = inlineQc(n, { groupby: 'cell_type' });
    const named = indexOf(page.computed.value()).byKey;
    for (const element of inline.elements) {
      assert.ok(named.has(`${element.slot}/${element.key}`), `${element.slot}/${element.key}`);
      const stored = await readElement(page, qc.result, element.slot, element.key);
      assert.equal(Buffer.from(stored.parts.values.buffer).toString('hex'), Buffer.from(element.column.values.buffer).toString('hex'), `${element.slot}/${element.key}`);
    }
    assert.deepEqual(state.cellTotalsPlan(), plan, 'a computed total_counts is no source of the cells\' totals the values are normalized by');
    assert.deepEqual(state.libraryTotalCandidates().candidates, candidates);
    // What a median target may be taken over instead: the cells' totals of the mapped matrix, over every cell.
    assert.deepEqual(computedTotalsOf(page.computed.value()), [{ key: 'total_counts', expression: 'X', modality: null, cells: n, divides: false }]);

    // Flags read the newest QC metrics where they are: no QC is computed first.
    const fills = [];
    const fill = page.adapter.fillObsValues.bind(page.adapter);
    page.adapter.fillObsValues = (key, options) => {
      fills.push(key);
      return fill(key, options);
    };
    const price = await page.compute.priceRun('compute.qc-flags', { groupby: 'cell_type' });
    assert.deepEqual(price.steps.map(step => [step.method, step.why]), [['qc-flags', 'asked']]);
    const flags = await page.act('compute.qc-flags', { groupby: 'cell_type' });
    await page.compute.queue.whenIdle();
    assert.deepEqual(fills.sort(), ['cell_type', 'log1p_n_genes_by_counts', 'log1p_total_counts', 'pct_counts_in_top_20_genes', 'pct_counts_mt', 'total_counts', 'total_counts_mt']);
    assert.equal(flags.groups, GROUPS.length);
    // The field its groups were read from, for the data guard to hold its numbers to (named here; Automatic alike).
    assert.deepEqual(flags.labelings, ['cell_type']);
    assert.deepEqual(flags, { ...flags, ...inlineFlags.summary });
    const outlier = await readElement(page, flags.result, 'obs', 'outlier');
    assert.deepEqual([...outlier.parts.values], [...inlineFlags.elements[0].column.values]);
    // The thresholds of each group, and of the cells no group names (none here) last.
    const record = await readElement(page, flags.result, 'uns', 'outlier_thresholds');
    assert.deepEqual(record.literals.value.groups, [...GROUPS]);
    assert.deepEqual(record.literals.value.params, { nmads: 5, mt_nmads: 3, groupby: 'cell_type', mt_percent: 8 });
    assert.deepEqual([...record.parts['thresholds/log1p_total_counts/cells']], [75, 75, 75, 75, 0]);
    // Where no cell is flagged its row offers none to hide; where some are, those of every flag that flagged one.
    const hidden = id => page.compute.cellActions(page.compute.results().find(row => row.id === id)).map(({ params, before }) => [...before.map(each => each.params), params].map(({ field, categories, visible }) => [field.key, ...categories, visible]));
    assert.deepEqual([flags.outliers, flags.mt_outliers, hidden(flags.result)], [0, 0, []]);
    const strict = await page.act('compute.qc-flags', { groupby: 'cell_type', nmads: 1, mt_nmads: 1, mt_percent: 0 });
    await page.compute.queue.whenIdle();
    assert.ok(strict.outliers > 0 && strict.mt_outliers > 0);
    assert.deepEqual(hidden(strict.result), [[['outlier', 'true', false], ['mt_outlier', 'true', false]]]);
  });
}

test('QC flags with no QC metrics compute them first, in one chain, and read them where the run made them; a share of the cells changes no total the values are normalized by', async t => {
  const page = await openQcPage(t, { format: 'csc' });
  const { state, n } = page;
  const plan = state.cellTotalsPlan();
  const price = await page.compute.priceRun('compute.qc-flags', { per_sample: false });
  assert.deepEqual(price.steps.map(step => [step.method, step.why]), [['qc-metrics', 'needs'], ['qc-flags', 'asked']]);
  const fills = [];
  const fill = page.adapter.fillObsValues.bind(page.adapter);
  page.adapter.fillObsValues = (key, options) => {
    fills.push(key);
    return fill(key, options);
  };
  const flags = await page.act('compute.qc-flags', { per_sample: false });
  await page.compute.queue.whenIdle();
  assert.deepEqual(stepsOf(page.history).map(([, , type]) => type), ['compute.qc-metrics', 'compute.qc-flags']);
  assert.deepEqual(fills, [], 'the flags read the metrics where the run made them');
  const [, inlineFlags] = inlineQc(n, { per_sample: false });
  assert.deepEqual([...(await readElement(page, flags.result, 'obs', 'outlier')).parts.values], [...inlineFlags.elements[0].column.values], 'stored by genes, the bytes of a matrix stored by cells');
  assert.equal(flags.groups, 1);

  // QC of a share of the cells: its own result, and still no source of the cells' totals.
  page.state.categoryTransparency = Uint8Array.from({ length: n }, (_, cell) => (cell % 2 === 0 ? 1 : 0));
  await page.act('compute.qc-metrics', { cells: 'visible', key_added: 'half' });
  await page.compute.queue.whenIdle();
  assert.ok(indexOf(page.computed.value()).byKey.has('obs/total_counts_half'));
  assert.deepEqual(state.cellTotalsPlan(), plan);
});

test('QC flags never replace a person\'s QC metrics by defaults: the newest one\'s options, with what the flags read and it lacks', async t => {
  const page = await openQcPage(t);
  await page.act('compute.qc-metrics', { qc_vars: ['ribo'], percent_top: ['50'] });
  await page.compute.queue.whenIdle();
  const price = await page.compute.priceRun('compute.qc-flags', { per_sample: false });
  assert.deepEqual(price.steps.map(step => [step.method, step.why]), [['qc-metrics', 'needs'], ['qc-flags', 'asked']]);
  const flags = methodOf('qc-flags');
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const plan = options => resolver.runPlans(flags, { ...flags.options.defaults(), per_sample: false, ...options }, { pricing: true });
  assert.deepEqual((await plan({}))[0].resolved.params, { qc_vars: ['mt', 'ribo'], percent_top: ['20', '50'] }, 'the person\'s families and shares, with the mitochondrial family and the top 20');
  assert.deepEqual((await plan({ mt_nmads: null }))[0].resolved.params, { qc_vars: ['ribo'], percent_top: ['20', '50'] }, 'without the mitochondrial flag only the top 20 is missing');
  // No field of the page is named as its sample: per sample takes every cell together, as off does, and its recipe says
  // so, one recipe either way.
  const [, perSample] = await plan({ per_sample: true });
  const [, together] = await plan({});
  assert.deepEqual([perSample.inputs.groups.key, perSample.resolved.params.per_sample, perSample.id], [null, false, together.id]);
});

test('gene selection under the keys of an earlier one replaces the whole of it, whatever its flavour wrote', async t => {
  const page = await openQcPage(t);
  await page.act('compute.highly-variable-genes', { flavor: 'seurat_v3', n_top_genes: 3, min_cells: 0 });
  await page.compute.queue.whenIdle();
  const first = indexOf(page.computed.value()).byKey;
  assert.ok(['var/highly_variable', 'var/variances_norm', 'var/highly_variable_rank', 'uns/hvg'].every(key => first.has(key)));
  await page.act('compute.highly-variable-genes', { flavor: 'deviance', n_top_genes: 3, min_cells: 0 });
  await page.compute.queue.whenIdle();
  const selections = page.computed.value().results.filter(result => result.method === 'highly-variable-genes');
  assert.equal(selections.length, 1, 'one gene selection');
  assert.deepEqual(selections[0].elements.map(element => `${element.slot}/${element.key}`).sort(), ['uns/hvg', 'var/binomial_deviance', 'var/highly_variable']);
  const after = indexOf(page.computed.value()).byKey;
  assert.ok(!after.has('var/variances_norm') && !after.has('var/highly_variable_rank') && !after.has('var/means'), 'no column of the earlier flavour is left');
  // What an agent reads of it: the genes it selects, by the statistic its flavour ranks them by.
  const deviance = (await readElement(page, selections[0].id, 'var', 'binomial_deviance')).parts.values;
  const flags = (await readElement(page, selections[0].id, 'var', 'highly_variable')).parts.values;
  const ranked = [...flags].flatMap((flag, gene) => (flag ? [gene] : [])).sort((a, b) => deviance[b] - deviance[a] || a - b);
  const read = await page.act('compute.result', { result: 'var/highly_variable', top: 2 });
  assert.deepEqual(read.genes, { names: ranked.slice(0, 2).map(gene => QC_GENES[gene]), of: 3 });
});

test('UMAP of counts with no latent space and no gene selection makes gene selection, PCA and neighbors first; PCA reads the selection the run made, in a chain of its own', async t => {
  const n = 300;
  const page = await openComputePage(t, { dataset: { n, X: plantedCounts(n, 'csr').X, genes: [...PASS_GENES], latent: false } });
  const price = await page.compute.priceRun('compute.umap', {});
  assert.deepEqual(price.steps.map(step => [step.method, step.why]), [['highly-variable-genes', 'needs'], ['pca', 'needs'], ['neighbors', 'needs'], ['umap', 'asked']]);
  const opened = [];
  const majors = page.adapter.matrixPassMajors.bind(page.adapter);
  page.adapter.matrixPassMajors = (path, options) => {
    opened.push(options.genes === null ? null : [...options.genes]);
    return majors(path, options);
  };
  await page.act('compute.umap', {});
  await page.compute.queue.whenIdle();
  assert.deepEqual(stepsOf(page.history).map(([, , type]) => type), ['compute.highly-variable-genes', 'compute.pca', 'compute.neighbors', 'compute.umap']);
  const named = indexOf(page.computed.value()).byKey;
  const selection = named.get('var/highly_variable').result;
  const pca = named.get('obsm/X_pca').result;
  assert.deepEqual(pca.recipe.inputs.find(input => input.role === 'mask').from, { result: selection.id }, 'PCA reads the selection the run made');
  const flags = (await readElement(page, selection.id, 'var', 'highly_variable')).parts.values;
  const marked = [...flags].flatMap((flag, gene) => (flag ? [gene] : []));
  assert.ok(marked.length > 0);
  assert.deepEqual(opened.at(-1), marked, 'the chain after the selection opens PCA\'s pass over the genes it marks');
  assert.ok(named.has('obsm/X_umap'));

  // What each step says is of the recipe that ran: Automatic, asked, is said as what the run took. The step's label,
  // what it stands for and its lines (titled by its name) as its details and compute.result answer them, and its cite
  // are the recipe's, the cites apart by "; ".
  const snapshot = page.history.snapshot();
  const recorded = (snapshot.histories.find(each => each.id === snapshot.activeHistory) ?? snapshot.histories[0]).steps;
  for (const [result, element] of [[selection, 'var/highly_variable'], [pca, 'obsm/X_pca']]) {
    const method = methodOf(result.method);
    const params = resolvedParams(method, result.asked.params, result.recipe.params);
    const read = await page.act('compute.result', { result: element });
    assert.equal(read.reference_line, method.code(params, inputsRead(result.recipe, id => indexOf(page.computed.value()).byId.get(id))), `${method.id}: its lines are its recipe's`);
    assert.equal(read.reference, referenceName(referenceOf(method, params)), `${method.id}: named as what its recipe stands for`);
    const details = page.compute.result(element);
    assert.deepEqual([details.reference, details.referenceLine, details.differsFromReference], [read.reference, read.reference_line, read.differs_from_reference], `${method.id}: the details show what an agent reads`);
    assert.deepEqual(read.cite, citesOf(method, params).map(entry => `${entry.text} doi:${entry.doi}`));
    const step = recorded.find(each => each.type === method.action);
    const said = Object.entries(result.recipe.params).filter(([, value]) => value === null || typeof value !== 'object' || Array.isArray(value));
    assert.deepEqual(step.outcome.resolved, Object.fromEntries(said), `${method.id}: its step keeps the recipe's choices, numbers and lists`);
    // Its label is the action's words alone; what the history adds to its sentence (", for Compute UMAP") follows them.
    const definition = page.dispatcher.catalog.get(method.action);
    assert.equal(step.label, definition.describe(step.params, step.outcome), `${method.id}: its label is said again from its step alone`);
    assert.ok(step.sentence.startsWith(definition.sentence(step.params, step.outcome)), `${method.id}: its sentence is said again from its step alone`);
    assert.equal(step.outcome.cite, citesOf(method, params).map(entry => `${entry.text} doi:${entry.doi}`).join('; '));
  }
  assert.equal(selection.recipe.params.flavor, 'deviance', 'Automatic on counts is the deviance');
  // The deviance stands for scry, PCA for scanpy: each is titled by its own.
  assert.deepEqual([(await page.act('compute.result', { result: 'var/highly_variable' })).reference, (await page.act('compute.result', { result: 'obsm/X_pca' })).reference], ['scry', 'scanpy']);
  assert.ok(recorded.find(each => each.type === 'compute.highly-variable-genes').label.includes(flavorWords('deviance')));
  const pcaRead = await page.act('compute.result', { result: 'obsm/X_pca' });
  assert.ok(pcaRead.reference_line.includes(`target_sum=${pca.recipe.params.target_sum}`), pcaRead.reference_line);
  assert.equal(pcaRead.cite.length, 2, 'PCA of log1p values cites its two papers, not Pearson residuals\' paper');
});

test('the total a file names is no source of the cells\' totals where a cell has none: a run sums the matrix, as the values shown do, and one on cells that each have a total reads it', async t => {
  const n = 120;
  const counts = plantedCounts(n, 'csr');
  const gapped = Float32Array.from(counts.totals, (total, cell) => (cell === 70 ? NaN : total * 3));
  const text = value => array([value], { dtype: '|O', shape: [], attrs: { 'encoding-type': 'string', 'encoding-version': '0.2.0' } });
  const named = { cellucid: mapping({ totalCounts: mapping({ field: text('depth'), over: text('all genes') }) }) };
  const page = await openFieldsPage(t, { dataset: { n, X: counts.X, genes: [...PASS_GENES], obs: { depth: array(gapped) }, uns: named } });
  await openGenesOf(t, page);
  const pca = methodOf('pca');
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const totalsOf = async params => (await resolver.runPlans(pca, { ...pca.options.defaults(), values: 'log1p', ...params }, { pricing: true })).at(-1).resolved.params.totals;
  assert.deepEqual(await totalsOf({}), { source: 'summed' });
  // Of the cells of one group, each has its total: the column serves them.
  const cells = { field: 'cell_type', categories: [GROUPS.find((_, group) => group !== 70 % GROUPS.length)] };
  assert.deepEqual(await totalsOf({ cells }), { source: 'stored', key: 'depth' });
});

test('PCA left to Automatic reads the gene selection computed last before the one the data mapping names', async t => {
  const page = await openCountsPage(t);
  const pca = methodOf('pca');
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const maskOf = async () => (await resolver.runPlans(pca, pca.options.defaults(), { pricing: true })).at(-1).inputs.mask;
  assert.equal((await maskOf()).key, 'highly_variable', 'the mapped one, with none computed');
  await page.act('compute.highly-variable-genes', { flavor: 'deviance', n_top_genes: 3, min_cells: 0 });
  await page.compute.queue.whenIdle();
  const computed = indexOf(page.computed.value()).byKey;
  const key = [...computed.keys()].find(name => name.startsWith('var/highly_variable'))?.slice('var/'.length);
  assert.equal(key, 'highly_variable_2', 'the file\'s highly_variable numbers the set');
  const mask = await maskOf();
  assert.equal(mask.key, key);
  assert.deepEqual(mask.from, { result: computed.get(`var/${key}`).result.id });
});

test('Automatic reads the counts the completed catalog names, asked before the completion or after; a completion that fails leaves them not known, and the run goes on and says so', async t => {
  const n = 120;
  // A counts layer beside an X of the same entries that holds no counts (half of each count).
  const page = await openComputePage(t, { dataset: { n, X: plantedCounts(n, 'csr', 0.5).X, genes: [...PASS_GENES], latent: false, layers: { counts: plantedCounts(n, 'csr').X } } });
  const { state, adapter } = page;
  const matrixRead = outcome => {
    const read = indexOf(page.computed.value()).byId.get(outcome.result).recipe.inputs.find(input => input.role === 'matrix');
    return read.slot === 'layers' ? `layers/${read.key}` : read.slot;
  };
  // The opening's catalog has read no matrix's values: whether either holds counts is not known.
  const opening = adapter.getMappingCandidates();
  assert.deepEqual(state.getMappingGroupChoices('expression').filter(choice => choice.value !== null).map(choice => [choice.value, choice.counts]), [['X', null], ['layer:counts', null]]);
  const completed = await adapter.completeMappingCandidates();
  // No gene family, so the only notes are the run's own.
  const qc = { qc_vars: [] };
  /** QC metrics left to Automatic asked while a completion is under way: whether it waits for it, then its outcome. */
  const askedDuring = async settle => {
    const completion = state.beginMappingCompletion();
    const waits = promiseWithResolvers();
    const wait = state.whenMappingCompleted.bind(state);
    state.whenMappingCompleted = signal => {
      waits.resolve();
      return wait(signal);
    };
    try {
      const run = page.act('compute.qc-metrics', qc);
      const first = await Promise.race([run.then(() => 'ran'), waits.promise.then(() => 'waited')]);
      settle(completion);
      return { first, outcome: await run };
    } finally {
      state.whenMappingCompleted = wait;
    }
  };

  // Asked before the completion adopts the catalog: it waits, and reads the counts layer, as one asked after does.
  const before = await askedDuring(completion => completion.adopt(completed));
  assert.equal(before.first, 'waited', 'a run left to Automatic waits for the counts the catalog is reading');
  assert.equal(matrixRead(before.outcome), 'layers/counts');
  assert.equal(before.outcome.counts, true);
  assert.deepEqual(before.outcome.notes, []);
  const after = await page.act('compute.qc-metrics', qc);
  assert.equal(matrixRead(after), matrixRead(before.outcome));

  // The catalog as a resize lists it before its completion (`open-cells-resize.js`), and a completion that fails:
  // the counts stay not known, and the run goes on with the mapped matrix, read as stored, saying what it read and why.
  state.adoptMappingCandidates(opening);
  const error = new Error('The first values of layers[\'counts\'] could not be read.');
  const failed = await askedDuring(completion => completion.fail(error));
  assert.equal(failed.first, 'waited');
  assert.equal(matrixRead(failed.outcome), 'X');
  assert.equal(failed.outcome.counts, false);
  assert.equal(state.mappingCompletionFailure()?.error, error);
  // Its first note is how Automatic chose; the method's own (the values are not counts) follow.
  assert.equal(failed.outcome.notes.length, 2, failed.outcome.notes.join(' / '));
  for (const said of ['X', 'layers[\'counts\']', error.message]) assert.ok(failed.outcome.notes[0].includes(said), `${failed.outcome.notes[0]} names ${said}`);
});

test('a run asked while the catalog is completed waits for the data mapping the completion leaves: values that refute the file\'s log1p give seurat the genes of the same values logged; values nothing is known of, and no log1p gives, refuse it in the method\'s words', async t => {
  const n = 120;
  // Values a log1p cannot have written (undone, past float32) under the file's uns['log1p'], and no counts.
  const genes = Array.from({ length: 60 }, (_, gene) => `gene-${gene}`);
  const stored = value => dense(Float32Array.from({ length: n * genes.length }, (_, at) => value(Math.floor(at / genes.length), at % genes.length)), [n, genes.length]);
  const scaled = (cell, gene) => 300.5 * ((cell * (gene + 1) + gene) % (3 + gene % 7)) * (cell % (gene + 2) === 0 ? 2 + gene % 5 : 1);
  const page = await openComputePage(t, {
    dataset: { n, X: stored(scaled), layers: { logged: stored((cell, gene) => Math.log1p(scaled(cell, gene))) }, genes, latent: false, uns: { log1p: mapping({}) } },
  });
  const { state, adapter } = page;
  assert.deepEqual(state.getDataMapping().log1p, { X: { base: null }, 'layer:logged': { base: null } }, 'the opening reads the record as the file states it');
  const completed = await adapter.completeMappingCandidates();
  const completion = state.beginMappingCompletion();
  const selecting = (matrix, on = page) => on.act('compute.highly-variable-genes', { matrix, flavor: 'seurat', n_top_genes: 5 });
  const selection = selecting('X');
  assert.ok(await staysPending(selection), 'it waits for the completion under way');
  completion.adopt(completed);
  const outcome = await selection;
  assert.deepEqual(state.getDataMapping().log1p, { 'layer:logged': { base: null } }, 'read as stored once its values refute the record');
  assert.ok(outcome.followed.split(' ').includes('log1p'), 'the run is compared by the mapping\'s log1p');
  const selectedBy = async ({ result }) => [...(await readElement(page, result, 'var', 'highly_variable')).parts.values].flatMap((flag, gene) => (flag ? [genes[gene]] : []));
  const asStored = await selectedBy(outcome);
  assert.equal(asStored.length, 5);
  assert.deepEqual(asStored, await selectedBy(await selecting('layer:logged')), 'the genes of the same values logged');

  // Nothing recorded, and values that show nothing: read back as scanpy reads any matrix, which fails on the infinity these give.
  const unknown = await openComputePage(t, { dataset: { n, X: stored((cell, gene) => 100 + 40 * Math.sin(cell * genes.length + gene)), genes, latent: false } });
  await assert.rejects(selecting('X', unknown), error => error.code === 'kernel-refused' && error.message.includes('cell_ranger'));
});

test('a matrix kept by cells is planned by what its selected genes hold once a run has read every gene of it, and by all its rows hold before; the values are the same', async t => {
  // Sixty genes of three programs, each in few cells, are selected; forty more hold a count in every cell.
  const n = 1200;
  const genes = Array.from({ length: 100 }, (_, gene) => `g${gene}`);
  const [indptr, indices, data] = [[0], [], []];
  let selected = 0;
  for (let cell = 0; cell < n; cell++) {
    for (let gene = 0; gene < genes.length; gene++) {
      if (gene < 60 && (gene % 3 !== cell % 3 || (7 * cell + 11 * gene) % 5 !== 0)) continue;
      indices.push(gene);
      data.push(1 + ((cell + gene) % 4));
      if (gene < 60) selected++;
    }
    indptr.push(indices.length);
  }
  const X = sparse({ format: 'csr', indptr: Int32Array.from(indptr), indices: Int32Array.from(indices), data: Float32Array.from(data), shape: [n, genes.length] });
  const open = () => openComputePage(t, { dataset: { n, X, genes, latent: false, vars: { highly_variable: array(genes.map((_, gene) => gene < 60), { dtype: '|b1' }) } } });
  const page = await open();
  const method = methodOf('gene-programs');
  const asked = { sample_key: false, n_programs: 3, restarts: 3, outlier_cut: 1.4 };
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  /** The entries a run would hold room for, and the bytes it would hold. */
  const planned = async () => {
    const { steps } = chainOf(await resolver.runPlans(method, { ...method.options.defaults(), ...asked }, { pricing: true }));
    const plan = planChain(steps, { transport: 'shared', workers: 3 });
    return { room: plan.steps.find(step => step.program.id === 'cell-rows').specs.value.length, bytes: plan.heldBytes };
  };
  const before = await planned();
  assert.equal(before.room, indices.length);
  await page.act('compute.qc-metrics', {});
  const after = await planned();
  assert.equal(after.room, selected);
  assert.ok(after.bytes < before.bytes, `${before.bytes} bytes before, ${after.bytes} after`);
  const scoresOf = async made => (await readElement(made, (await made.act('compute.gene-programs', asked)).result, 'varm', 'cnmf_k3_scores')).parts.values;
  assert.deepEqual(await scoresOf(page), await scoresOf(await open()));
});

test('a step that reads genes the run selects first is priced at what such genes hold: the fullest by the deviance, counted or by the share so many hold, and their share by a dispersion', async t => {
  // Five thousand genes, each in fewer cells than the one before: the 4,000 a selection takes hold nearly every entry.
  const [n, G] = [60, 5000];
  const genes = Array.from({ length: G }, (_, gene) => `g${gene}`);
  const byGene = genes.map((_, gene) => Array.from({ length: n }, (_, cell) => cell).filter(cell => ((37 * cell + 11 * gene) % 101) * (1 + gene / 50) < 101));
  const matrix = (format, valueOf) => {
    const lists = format === 'csc' ? byGene : Array.from({ length: n }, () => []);
    if (format === 'csr') byGene.forEach((cells, gene) => cells.forEach(cell => lists[cell].push(gene)));
    const indptr = Int32Array.from([0, ...lists.map((sum => list => (sum += list.length))(0))]);
    const indices = Int32Array.from(lists.flat());
    return sparse({ format, indptr, indices, data: Float32Array.from(indices, valueOf), shape: [n, G] });
  };
  const total = byGene.reduce((sum, cells) => sum + cells.length, 0);
  const fullest = byGene.map(cells => cells.length).sort((a, b) => b - a).slice(0, 4000).reduce((sum, held) => sum + held, 0);
  const expected = async page => {
    const pca = methodOf('pca');
    const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
    const plans = await resolver.runPlans(pca, pca.options.defaults(), { pricing: true });
    assert.deepEqual(plans.map(plan => plan.method.id), ['highly-variable-genes', 'pca']);
    return plans[1].selection.facts.entries;
  };
  const open = (format, valueOf) => openComputePage(t, { dataset: { n, X: matrix(format, valueOf), genes, latent: false } });
  const count = (_, at) => 1 + (at % 3);
  assert.equal(await expected(await open('csc', count)), fullest);
  const byCells = await open('csr', count);
  assert.equal(await expected(byCells), Math.ceil(total * Math.cbrt(4000 / G)));
  await byCells.act('compute.qc-metrics', {});
  assert.equal(await expected(byCells), fullest);
  assert.equal(await expected(await open('csc', (_, at) => 0.5 + (at % 3))), Math.ceil(total * 0.8), 'values that are no counts: seurat\'s dispersion');
});

test('a method in two parts is priced with its second part planned as the run opens it: where that holds more than the whole chain, the price says what it may need and keep aside, at most', async t => {
  // Handed over, the second part holds what it is handed of the first in each worker's arena: more than the whole
  // chain, where it is linked in one, at this many cells.
  const { page, params, room, held, low, tight } = await palantirPricedTightest(t, 40_000);
  assert.equal(held.limit, null);
  // In the most room the run does not fit, the second part is what does not, and the price says it at most.
  // Memory is the limit, said as a bound: the second part's lengths are known only once the first part ran.
  assert.equal(tight.limit.what, 'memory');
  assert.ok(tight.limit.words.includes('may need up to'), tight.limit.words);
  assert.match(tight.words, /may keep up to [\d.]+ [KMG]?B aside in this browser's storage/);
  assert.ok(tight.peakBytes > held.peakBytes, 'the peak is the second part\'s, as the run opens it');
  // The chain planned as one fits that room, and keeps nothing aside: what the price said before it planned the part.
  const plans = await createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' })
    .runPlans(methodOf('palantir'), { ...methodOf('palantir').options.defaults(), ...params }, { pricing: true });
  room(low);
  const whole = priceChain(chainOf(plans).steps, { bounded: true });
  assert.deepEqual([whole.limit, whole.spilledBytes], [null, 0]);
});

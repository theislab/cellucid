/**
 * A method's action computed end to end (`assets/js/app/compute/run.js`,
 * `queue.js`, `price.js`, `landing.js`, `actions.js`, `resolve.js`,
 * `results.js`), with the product's kernels on real threads, the dataset's
 * computed store on disk and a real history (`helpers/compute-page.mjs`):
 *
 * - a method that needs another computes it first, each a step, the two one
 *   group, on one place of the queue and one chain; the result is the bytes
 *   the same programs give in one thread, on both transports;
 * - a ladder of resolutions is one step on one place of the queue that
 *   lands a result a resolution, each a run of it alone, shared
 *   (`helpers/compute-ladder.mjs`; handed over in
 *   `compute-run-paths-contract`); refused for what it cannot be, and
 *   stopped while it computes and while it stores;
 * - the same recipe again computes nothing and records nothing;
 * - the keys a file stores are never replaced, a computed key is replaced
 *   or kept as asked, and the step says the arrays it wrote;
 * - stopped while it waits, while it computes and while it lands, and
 *   failed in a worker, in a read and in the store: no step, nothing kept,
 *   the chain's memory given back, one sentence;
 * - the price says what the run then does, and a share never costs more
 *   than a larger one; the reads and the removal as the actions answer;
 * - a plan reads every kind of input: the matrix (the counts, else the
 *   mapped one), a labeling named or the sample field, a gene column or
 *   every gene, the gene families by the names the mapping names, and a
 *   result named, found newest, found as the file's own keys or made
 *   first, a root's field, terminal states left to the method, a
 *   pseudotime of a numeric field; what is not there is refused with what is;
 * - a method that reads the matrix reads it as a stream while its program
 *   runs, by cells and by genes, on both transports: the bytes the same
 *   program gives in one thread, a price made of its traversals that a
 *   share never exceeds, a record that says what making it again costs,
 *   and stopped while it waits for a block, nothing left of the run or of
 *   the reader's pass; a program that traverses it more than once reads it
 *   once where the room holds a traversal, and its price says which way.
 *
 * What the history makes of a computed step (undo, redo, a branch, out of
 * date, a replay, Show when done) is `compute-history-contract.test.mjs`'s,
 * on the same page.
 *
 * Without it a Compute action could leave a half-written result, a step
 * that names nothing, or a queue that never moves on.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { ActionRefused } from '../assets/js/app/actions/dispatcher.js';
import { methodAction } from '../assets/js/app/actions/definitions/compute.js';
import { openingSteps, runChain } from '../assets/js/app/compute/chain.js';
import { indexOf } from '../assets/js/app/compute/computed-value.js';
import { createLanding, elementsToShow, shownElements } from '../assets/js/app/compute/landing.js';
import { UndrawableContinuousPayloadError, createNonFiniteTally } from '../assets/js/data/continuous-payload-diagnosis.js';
import { STRUCTURES } from '../assets/js/app/compute/structures.js';
import { STATED_LANDING, landingKindOf, landingMs, noteLanded } from '../assets/js/app/compute/landing-cost.js';
import {
  STATED_ACTION, STATED_FILLS, STATED_PASS_ENTRY_NS, STATED_PASS_INTAKE_NS, STATED_REQUEST_MOST_MS, STATED_REQUEST_MS, STATED_STORE, actionKindOf, actionMs, forgetMeasured, noteAction, noteFill, noteStored,
  chainOf, chainSplit, computingPlans, fillsOf, noteReopen, noteSized, passesOf, priceOfPlans, priceWithOffer, reopenMs, secondPartOf, sizingMs, STATED_SIZING_MS, wholeOf,
} from '../assets/js/app/compute/price.js';
import { timeSaid } from '../assets/js/app/compute/price-said.js';
import { outputsOf } from '../assets/js/app/compute/methods/define-method.js';
import { createResolver, planSignature } from '../assets/js/app/compute/resolve.js';
import { GENE_FAMILIES } from '../assets/js/app/analysis/shared/gene-sets.js';
import { chosenCellsRows, clustersMade, labelingOrder, neededOption, priceKeys, priceLine, queueLineParts } from '../assets/js/app/compute/ui/family-row.js';
import { AUTOMATIC_CELLS } from '../assets/js/app/analysis/shared/cell-scope.js';
import { automaticEmbedding, automaticLabelingKey, automaticPseudotimeKey, automaticTissueGraph, labelingCandidates, pseudotimeCandidates } from '../assets/js/app/compute/candidates.js';
import { RESULT_METHODS, methodOf } from '../assets/js/app/compute/methods/index.js';
import { COMPUTE_PART, STATED_PACE_MOST } from '../assets/js/app/worker-pool/kernel-run.js';
import { getWorkerPool } from '../assets/js/app/worker-pool/worker-pool.js';
import { SLAB_BYTES } from '../assets/js/data/anndata/values.js';
import { streamsFilling } from '../assets/js/data/anndata/reader/matrix-pass.js';
import { SLOT_ENTRIES, passPlan } from '../assets/js/numerics/pass/cuts.js';
import { packedMostBytes } from '../assets/js/numerics/pass/packed.js';
import { KRYLOV_STEPS } from '../assets/js/numerics/programs/pca-krylov.js';
import { USUAL_GENES } from '../assets/js/numerics/programs/hvg-flavors.js';
import { loadPrograms } from '../assets/js/numerics/programs/index.js';
import { getReadActivityLog } from '../assets/js/data/read-activity-log.js';
import { STATED_KEPT_READ_MS, STATED_MEMORY_READ_MS, linkReadMs } from '../assets/js/data/anndata/subsample-plan.js';
import { MEMORIES_A_PAGE } from '../assets/js/utils/large-arrays.js';
import { heldMachine, holdMachine } from '../assets/js/utils/machine.js';
import { defineExample } from './helpers/define-example.mjs';
import { array, categorical, dense, group, sparse, stringFrame, strings } from './helpers/anndata-store.mjs';
import { priceChain } from './helpers/chain-price.mjs';
import { openGenesOf } from './helpers/cite-state.mjs';
import { RESIDENCY_SHARES, memoryAllowanceBytes, memoryReport, onMemoryChange, setWorkingSet, workingSetBytes } from '../assets/js/data/memory-budget.js';
import { awaitWithSignal, isCancellation } from '../assets/js/utils/abort.js';
import { formatBytes } from '../assets/js/utils/format-units.js';
import {
  DATASET_KEY, GROUPS, LATENT, heard, idOf, keptIds, loadFieldsOf, openComputePage, ownCopyOf, palantirPricedTightest, plantedDataset, plantedLatent, readElement, referencesOf, removeForGood, stepsOf,
} from './helpers/compute-page.mjs';
import { PASS_GENES, inlineFromCounts, openCountsPage, openPassPage, plantedCounts, readerParts } from './helpers/compute-counts.mjs';
import { TOTALS_METHOD, installPassMethod, runOnLatent } from './helpers/compute-run.mjs';
import { withEvenMajors } from './helpers/matrix-pass.mjs';
import { EXAMPLE_CORRECTION_SPEC, EXAMPLE_REFERENCE_SPEC, EXAMPLE_SPEC } from './helpers/compute-example-method.mjs';
import { closesSettled } from './helpers/engine-events.mjs';
import { standStillClock } from './helpers/page-clock.mjs';
import { until } from './helpers/until.mjs';
import { assertLadderRunsAlone } from './helpers/compute-ladder.mjs';
import { FIELDS, FIELD_RUNS, PLANTED_NUMBERS, fieldsDataset, openRunFiles } from './helpers/method-runs.mjs';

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
    // Each label is its action's alone, one line of a history row; what the first was for is said by the group the
    // run's steps make, named by the action that required it, and by its sentence.
    assert.deepEqual(labels_, ['Neighbors: 15', 'Leiden at 1']);
    const groups = stepsOf(history).map(([, group]) => group);
    assert.ok(groups[0] !== null && groups[0] === groups[1], 'the run\'s steps are one group');
    assert.equal(groups[0], 'Compute Leiden');
    const sentences = stepsOf(history).map(([, , , sentence]) => sentence);
    assert.ok(sentences[0].startsWith('Computed neighbors') && sentences[0].endsWith(', for Compute Leiden'), sentences[0]);
    assert.ok(sentences[1].startsWith('Computed Leiden clusters at resolution 1 from the neighbors of X_scVI') && !sentences[1].includes(', for '), sentences[1]);
    // And by the result itself, for what tells the two apart (a notebook's pull names what was asked for).
    assert.deepEqual(page.computed.mounted().results.map(result => [result.method, result.neededBy]).sort(), [['leiden', undefined], ['neighbors', 'compute.leiden']]);

    // The outcome: the result, where it was written, the method's numbers, what it followed.
    assert.equal(outcome.result, idOf(page, 'obs/leiden'));
    assert.equal(outcome.name, 'leiden');
    assert.deepEqual(outcome.arrays, [{ slot: 'obs', key: 'leiden' }, { slot: 'uns', key: 'leiden' }]);
    assert.equal(outcome.followed, 'knn');
    // Each input by what it read: the graph by its key, not the mapping's role it followed.
    // Each input by its names: the neighbors the run made, and the space they are of.
    assert.deepEqual(outcome.reads, {
      graph: { words: "obsp['connectivities'] (computed)", slot: 'obsp', key: 'connectivities', by: 'neighbors', of: ['X_scVI'] },
      restrict: { words: 'every cell' },
    });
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
    assert.equal(again.outcome.ran, false, 'and says so');
    assert.equal(outcome.ran, undefined);
    assert.deepEqual(events, []);
    assert.equal(stepsOf(history).length, steps);
    assert.equal(memoryReport().workingSet[COMPUTE_PART], undefined, 'no chain is open once the queue is empty');
    assert.deepEqual((await compute.priceRun('compute.leiden', {})).steps.map(step => [step.method, step.reuse, step.ms]), [['leiden', true, 0]], 'priced again, it is here already and costs nothing');
  });
}

/** An offer's parameters as its dispatch reads them: of the view in focus then, for one that names it. */
const asDispatched = params => (typeof params === 'function' ? params() : params);

test('shared: a ladder of resolutions is one step on one place of the queue that lands a result a resolution, each the bytes, recipe and name of a run of that resolution alone', t => assertLadderRunsAlone(t, true));

test('a ladder is refused for what it cannot be: a refinement, a name given, a value twice or none, one not above 0; Keep both numbers its rungs apart from results of their names', async t => {
  const page = await openComputePage(t);
  const refusal = (params, code, message = /./) => assert.rejects(page.act('compute.leiden', params), { code, message }, JSON.stringify(params));
  await refusal({ resolutions: [0.5, 1], restrict_to: { field: 'cell_type', categories: ['alpha'] } }, 'method-option-value', /a refinement is one resolution/);
  await refusal({ resolutions: [0.5, 1], key_added: 'mine' }, 'method-option-value', /leave Name empty/);
  await refusal({ resolutions: [0.5, 0.5] }, 'param-item-twice');
  await refusal({ resolutions: [0.5, 0] }, 'param-too-small');
  await refusal({ resolutions: [] }, 'param-too-few');
  assert.equal(stepsOf(page.history).length, 0, 'nothing refused records a step');

  // Kept apart: a ladder at other iterations beside one there, each rung numbered as one run of its name would be.
  const first = await page.act('compute.leiden', { resolutions: [0.5, 1] });
  const kept = await page.act('compute.leiden', { resolutions: [0.5, 1], n_iterations: 3, if_exists: 'keep' });
  assert.deepEqual(kept.rungs.map(rung => rung.name), ['leiden_r0.5_2', 'leiden_2']);
  assert.deepEqual(page.computed.value().results.filter(result => result.method === 'leiden').map(result => result.id), [...first.rungs, ...kept.rungs].map(rung => rung.result));
  // Replaced: each rung takes the place of the result of its name, and only that one.
  const replaced = await page.act('compute.leiden', { resolutions: [1], n_iterations: 4 });
  assert.deepEqual(replaced.rungs.map(rung => rung.name), ['leiden']);
  assert.deepEqual(page.computed.value().results.filter(result => result.method === 'leiden').map(result => result.recipe.keys.labels), ['leiden_r0.5', 'leiden_r0.5_2', 'leiden_2', 'leiden']);
});

test('a ladder stopped while it computes leaves nothing; stopped while it stores, the rungs stored stay kept, none lands, and the next ladder computes only the others', async t => {
  const page = await openComputePage(t);
  const { compute, history } = page;
  await page.act('compute.neighbors', {});
  const before = stepsOf(history).length;
  const keptBefore = await keptIds(page);

  // Stopped while the graph is read.
  const fill = page.adapter.fillGraph.bind(page.adapter);
  let release;
  let reached;
  const held = new Promise(resolve => { release = resolve; });
  const reading = new Promise(resolve => { reached = resolve; });
  page.adapter.fillGraph = async (...args) => { reached(); await held; return fill(...args); };
  const stopped = page.act('compute.leiden', { resolutions: [0.5, 1, 2] });
  await reading;
  assert.deepEqual(await page.act('compute.cancel', {}), { stopped: true });
  release();
  await assert.rejects(stopped, isCancellation);
  await compute.queue.whenIdle();
  page.adapter.fillGraph = fill;
  assert.equal(stepsOf(history).length, before);
  assert.deepEqual(await keptIds(page), keptBefore, 'every write taken back');
  assert.equal(memoryReport().workingSet[COMPUTE_PART], undefined);

  // Stopped once the first rung is stored: it stays kept, a whole result, and nothing lands.
  const put = page.adapter.computedPut.bind(page.adapter);
  const finish = page.adapter.computedFinish.bind(page.adapter);
  let finished = 0;
  let stop;
  const second = new Promise(resolve => { stop = resolve; });
  page.adapter.computedFinish = async (...args) => {
    const record = await finish(...args);
    if (++finished === 1) stop();
    return record;
  };
  page.adapter.computedPut = async (...args) => {
    if (finished === 1) {
      await page.act('compute.cancel', {});
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    return put(...args);
  };
  const cut = page.act('compute.leiden', { resolutions: [0.5, 1, 2] });
  await second;
  await assert.rejects(cut, isCancellation);
  await compute.queue.whenIdle();
  page.adapter.computedPut = put;
  page.adapter.computedFinish = finish;
  assert.equal(stepsOf(history).length, before, 'no step');
  assert.equal(page.computed.value().results.filter(result => result.method === 'leiden').length, 0, 'none lands');
  const keptNow = await keptIds(page);
  assert.equal(keptNow.length, keptBefore.length + 1, 'the rung stored stays kept');
  const stored = keptNow.find(id => !keptBefore.includes(id));

  // The next ladder finds it, and computes the other two.
  const events = heard(compute);
  const ladder = await page.act('compute.leiden', { resolutions: [0.5, 1, 2] });
  await compute.queue.whenIdle();
  assert.equal(ladder.rungs[0].result, stored);
  assert.deepEqual(events, ['queued leiden action', 'started leiden action', 'progress leiden action', 'ended leiden action done']);
  assert.equal(stepsOf(history).length, before + 1);
});

test('a run is priced with the reader handing over each input it reads, storing what its kernel gives, landing its result and what its action spends of its own: as this machine measured them until this page measures its own', async t => {
  const page = await openComputePage(t, { isolated: true });
  const { compute, n } = page;
  const price = async (params = {}) => compute.priceRun('compute.neighbors', params);
  await closesSettled();
  const stated = await price();
  // Its action's own stages, as stated: one action computes, and its price holds them once.
  const own = actionKindOf({ method: methodOf('neighbors') });
  noteAction(own, STATED_ACTION.ms + 20, STATED_ACTION.beforeChainMs);
  assert.ok(Math.abs((await price()).ms - stated.ms - 20) < 1e-6, 'what its action spends of its own');
  noteAction(own, STATED_ACTION.ms - 20, STATED_ACTION.beforeChainMs);
  const before = await price();
  assert.ok(Math.abs(before.ms - stated.ms) < 1e-6, 'the median of the actions measured');
  // An action of another kind of run (another method's stages, a ladder's rungs each claimed) says nothing of its own.
  const another = methodOf('leiden');
  noteAction(actionKindOf({ method: another }), 60_000, 60_000);
  noteAction(actionKindOf({ method: another, rungs: [{}, {}, {}] }), 30_000, 30_000);
  assert.equal((await price()).ms, before.ms, 'other kinds of run, measured, move nothing of its price');
  assert.equal(actionMs(actionKindOf({ method: another, rungs: [{}, {}] })).ms, STATED_ACTION.ms, 'a ladder of other rungs is another kind, as stated');
  // Neighbors read one input, the latent space, and give a graph; nothing of them is measured here yet.
  const latent = n * LATENT.width;
  const statedFill = STATED_FILLS.read.readMs + (latent * STATED_FILLS.read.elementNs) / 1e6;
  // Landing as this page measured it, for a result of as many elements: the price moves by what that changed. A
  // landing of more elements measured beside it: a time a landing and a time an element, fitted to both.
  const neighbors = methodOf('neighbors');
  const elements = outputsOf(neighbors, neighbors.options.defaults()).length;
  const statedLanding = STATED_LANDING.landingMs + elements * STATED_LANDING.elementMs;
  const landedAs = landingKindOf(neighbors, outputsOf(neighbors, neighbors.options.defaults()));
  noteLanded(landedAs, elements, statedLanding + 300);
  const landed = await price();
  assert.ok(Math.abs(landed.ms - before.ms - 300) < 1e-6, `${landed.ms} against ${before.ms}`);
  noteLanded(landedAs, 4 * elements, statedLanding + 300 + 3 * elements * 10);
  const fitted = await price();
  assert.ok(Math.abs(fitted.ms - landed.ms) < 1e-6, 'two sizes fitted: the measured landing of two elements is still its own');
  // A result asked to be shown loads and draws each element it shows (Leiden's labels: one), at a time an element
  // shown: as stated, then what this page's shown landings took beyond their mount.
  const labels = async params => compute.priceRun('compute.leiden', params);
  assert.ok(Math.abs((await labels({ show: true })).ms - (await labels({})).ms - STATED_LANDING.shownElementMs) < 1e-6, 'one element shown, as stated');
  const leiden = methodOf('leiden');
  const clustersAs = landingKindOf(leiden, outputsOf(leiden, leiden.options.defaults()));
  noteLanded(clustersAs, 20, landingMs(clustersAs, 20) + 14 * 30, 14);
  assert.ok(Math.abs(landingMs(clustersAs, 3, 2) - landingMs(clustersAs, 3) - 60) < 1e-6, 'a time an element shown, as measured');
  assert.ok(Math.abs((await labels({ show: true })).ms - (await labels({})).ms - 30) < 1e-6, 'one element shown, as measured');
  assert.equal((await price({ show: true })).ms, (await price()).ms, 'a graph is not shown: it shows nothing to load and draw');
  // A read of the latent's size as this page measured it, then the same with a store half as fast as stated.
  // A fill of another kind (a pass's order, made from the scope's rows) says nothing of reading a latent space.
  noteFill('expression:order', 10, 1);
  noteFill('expression:order', 20, 2);
  assert.equal((await price()).ms, landed.ms);
  noteFill('latent', latent, statedFill + 500);
  const read = await price();
  assert.ok(Math.abs(read.ms - landed.ms - 500) < 1e-6, `${read.ms} against ${landed.ms}`);
  // Storing as this page measured it: one result of four elements, at twice its stated time, says the page stores at
  // half the stated speed; the store's stated part of the price is what that adds.
  const statedStoreOf = (count, size) => count * STATED_STORE.elementMs + size / STATED_STORE.bytesPerMs;
  const slower = 2 * statedStoreOf(4, 1e6);
  noteStored(4, 1e6, slower);
  const stored = await price();
  const statedStore = stored.ms - read.ms;
  assert.ok(statedStore > elements * STATED_STORE.elementMs, 'what its kernel gives, stored at half the speed, takes longer');
  // A store of another shape measured beside it (ten elements of no bytes, each 3 ms): a time an element and a time a
  // byte, fitted to both, whatever was stated. Its bytes are what the stated part said of them.
  noteStored(10, 0, 30);
  const bytes = (statedStore - elements * STATED_STORE.elementMs) * STATED_STORE.bytesPerMs;
  const perByte = (slower - 4 * 3) / 1e6;
  const fitted2 = await price();
  assert.ok(Math.abs(fitted2.ms - (read.ms - statedStore) - (elements * 3 + bytes * perByte)) < 1e-6, 'the store\'s time is a time an element and a time a byte');
  // The run, on a page clock that moves only by what the test makes take time: its result claimed in 200 ms, which
  // is its action's own and comes before its chain opens, and its latent space read in 500 ms, which is its step's
  // (a fill, measured as fills are). Its action measured is exactly its claim, before its chain.
  const clock = standStillClock(t);
  const claim = page.adapter.computedClaim.bind(page.adapter);
  page.adapter.computedClaim = (...args) => {
    clock.advance(200);
    return claim(...args);
  };
  const fillRows = page.adapter.fillObsmRows.bind(page.adapter);
  page.adapter.fillObsmRows = (...args) => {
    clock.advance(500);
    return fillRows(...args);
  };
  forgetMeasured();
  await page.act('compute.neighbors', {});
  page.adapter.computedClaim = claim;
  page.adapter.fillObsmRows = fillRows;
  const measured = actionMs(own);
  assert.ok(Math.abs(measured.ms - 200) < 1e-6 && Math.abs(measured.beforeChainMs - 200) < 1e-6, `its own stages, apart from its step: ${JSON.stringify(measured)}`);
  assert.equal(actionMs(actionKindOf({ method: another })).ms, STATED_ACTION.ms, 'measured as its own kind only');
  // Priced again at rest, a run of another option: what that action measured of its own is in it, once.
  await closesSettled();
  const again = await price({ n_neighbors: 7 });
  noteAction(own, 400, 400);
  assert.ok(Math.abs((await price({ n_neighbors: 7 })).ms - again.ms - 100) < 1e-6, 'the median of the two actions measured');
  // One action that waited long for something not its own (another action on its state) moves the next price little.
  noteAction(own, 60_000, 60_000);
  assert.ok(Math.abs((await price({ n_neighbors: 7 })).ms - again.ms - 200) < 1e-6, 'the median of three');
  // A graph a kept result holds is read from the computed store, a file's is decoded: each is priced and measured
  // apart, and what one measured says nothing of the other.
  const clusters = async () => compute.priceRun('compute.leiden', {});
  const kept = await clusters();
  const edges = kept.steps.at(-1).ms;
  assert.ok(edges > 0);
  noteFill('graph', 1e6, 1e6);
  assert.equal((await clusters()).ms, kept.ms, 'a file\'s graph measured: the kept graph is priced as before');
  const statedGraph = STATED_FILLS['graph:computed'];
  const graphElements = 1000;
  noteFill('graph:computed', graphElements, statedGraph.readMs + (graphElements * statedGraph.elementNs) / 1e6 + 40);
  const measuredGraph = await clusters();
  assert.ok(measuredGraph.ms > kept.ms, 'a kept graph measured slower than stated: the kept graph is priced slower');
});

test('what a run reads of the file is priced at the bytes its store keeps, and a kind of fill is measured where it is the reader\'s only read: one under way beside another kind or a stream waits for the other\'s reads, and that wait prices nothing', async t => {
  const page = await openComputePage(t, { isolated: true, dataset: { graph: true, labels: true, X: plantedCounts(480, 'csr').X, genes: [...PASS_GENES] } });
  loadFieldsOf(t, page);
  const { compute } = page;
  // The agreement the other way round: the same two labelings read, a result not computed here.
  const agreement = () => compute.priceRun('compute.label-agreement', { labels: 'leiden', reference: 'cell_type' });
  // On a clock that moves only by the reads: a labeling read takes 5 ms, a graph read or the matrix's stream 700 ms,
  // and the reader serves a step's graph or stream before a labeling asked beside it, as one reader does.
  const clock = standStillClock(t);
  /** While a run reads a graph or streams the matrix: settled once that read is answered. */
  let behind = null;
  let answered = () => {};
  const readBehind = () => {
    behind = new Promise(resolve => {
      answered = resolve;
    });
  };
  const slow = read => (...args) => read(...args).then(answer => {
    clock.advance(700);
    answered();
    return answer;
  });
  const fillGraph = page.adapter.fillGraph.bind(page.adapter);
  const streamMatrix = page.adapter.streamMatrix.bind(page.adapter);
  page.adapter.fillGraph = slow(fillGraph);
  page.adapter.streamMatrix = slow(streamMatrix);
  const fillValues = page.adapter.fillObsValues.bind(page.adapter);
  page.adapter.fillObsValues = async (...args) => {
    if (behind !== null) await behind;
    const answer = await fillValues(...args);
    clock.advance(5);
    return answer;
  };
  t.after(() => {
    page.adapter.fillGraph = fillGraph;
    page.adapter.streamMatrix = streamMatrix;
    page.adapter.fillObsValues = fillValues;
  });
  // What the run reads of the file is priced at what the store keeps of it: both labelings' int8 codes, a byte a cell,
  // and their categories; not a code of four bytes a cell, as the kernel is handed them.
  const { downloadBytes } = await agreement();
  assert.ok(downloadBytes >= 2 * page.n && downloadBytes < 2 * page.n + 1024, `${downloadBytes} bytes read of two int8-coded labelings of ${page.n} cells`);
  forgetMeasured();
  await closesSettled();
  // Two labelings read together, alone: the labeling's time, measured.
  await page.act('compute.label-agreement', { labels: 'cell_type', reference: 'leiden' });
  await compute.queue.whenIdle();
  await closesSettled();
  const alone = await agreement();
  assert.ok(alone.ms > 0, 'priced as a run that computes');
  // Label purity reads a labeling beside a graph in one step: the labeling waits 700 ms behind the graph's read.
  readBehind();
  await page.act('compute.label-purity', { labels: 'cell_type' });
  await compute.queue.whenIdle();
  await closesSettled();
  behind = null;
  assert.equal((await agreement()).ms, alone.ms, 'the labeling read beside a graph says nothing of what reading a labeling takes');
  // Highly variable genes by batch read the batches' labeling beside the matrix's stream in one step: the labeling
  // waits 700 ms behind the stream, which no fill's batch is timed by.
  readBehind();
  await page.act('compute.highly-variable-genes', { flavor: 'seurat_v3', n_top_genes: 3, batch_key: 'leiden' });
  await compute.queue.whenIdle();
  await closesSettled();
  behind = null;
  assert.equal((await agreement()).ms, alone.ms, 'the labeling read beside the matrix\'s stream says nothing of what reading a labeling takes');
});

/**
 * Hold every fill the reader makes through `methods` of the page's adapter
 * at its first piece: its array crosses a port the test relays, and the
 * credit the computation grants for its pieces is kept back until
 * `release()`, so each fill waits with what it holds counted, beside the
 * chain's arena.
 */
function holdFills(adapter, methods) {
  const held = [];
  let released = false;
  const originals = Object.fromEntries(methods.map(name => [name, adapter[name]]));
  for (const name of methods) {
    adapter[name] = (key, options) => {
      const { port1: near, port2: far } = new MessageChannel();
      const { port } = options.target;
      const credits = [];
      port.onmessage = ({ data }) => {
        if (released || data.credit === undefined) near.postMessage(data);
        else credits.push(data);
        if (data.done === true) {
          near.close();
          port.close();
        }
      };
      near.onmessage = ({ data }) => port.postMessage(data, [data.values?.buffer, data.rows?.buffer].filter(buffer => buffer !== undefined));
      held.push(() => { for (const data of credits.splice(0)) near.postMessage(data); });
      return originals[name].call(adapter, key, { ...options, target: { ...options.target, port: far } });
    };
  }
  return {
    count: () => held.length,
    release() {
      released = true;
      for (const name of methods) adapter[name] = originals[name];
      for (const go of held) go();
    },
  };
}

/** What the memory model counts now for a computation: the chain's arena, every fill of the reader under way and what it holds of a matrix. */
function countedNow() {
  const parts = Object.entries(memoryReport().workingSet).filter(([part]) => part === COMPUTE_PART || part.startsWith('compute read') || part.startsWith('compute held'));
  return { parts, bytes: parts.reduce((sum, [, bytes]) => sum + bytes, 0) };
}

test('a kernel sized by what it reads is sized once a dispatch, and its sizing is priced as this page measured it, apart from its action\'s own stages and from a field\'s first load', async t => {
  const page = await openComputePage(t, { isolated: true, dataset: { labels: true } });
  const { compute, n } = page;
  const field = page.state.obsData.fields.find(each => (each._originalKey ?? each.key) === 'cell_type');
  Object.assign(field, { categories: [...GROUPS], codes: Uint8Array.from({ length: n }, (_, cell) => cell % GROUPS.length), loaded: true });
  await closesSettled();
  const density = methodOf('embedding-density');
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const planOf = async params => (await resolver.runPlans(density, { ...density.options.defaults(), ...params }, { pricing: true })).at(-1);
  forgetMeasured();
  // Before any sizing measured: a fixed part and the kernel's stated time a cell.
  const grouped = await planOf({ groupby: 'cell_type' });
  const { cellNs } = density.kernel.sizedBy.measured(grouped.shape);
  assert.ok(Math.abs(sizingMs(grouped) - STATED_SIZING_MS - (n * cellNs) / 1e6) < 1e-9, 'as stated');
  // A sizing reads the embedding's rows into the page (the run's step reads them through its own fill): on a page
  // clock that moves only by what the test makes take time, each takes 300 ms.
  const clock = standStillClock(t);
  let sizings = 0;
  const columns = page.adapter.getObsmColumns.bind(page.adapter);
  page.adapter.getObsmColumns = (...args) => {
    sizings++;
    clock.advance(300);
    return columns(...args);
  };
  t.after(() => { page.adapter.getObsmColumns = columns; });
  await page.act('compute.embedding-density', { groupby: 'cell_type' });
  await compute.queue.whenIdle();
  assert.equal(sizings, 1, 'one dispatch sizes once');
  const own = actionMs(actionKindOf({ method: density }));
  assert.ok(Math.abs(own.ms) < 1e-6 && Math.abs(own.beforeChainMs) < 1e-6, `its sizing is not its action's own: ${JSON.stringify(own)}`);
  assert.ok(Math.abs(sizingMs(grouped) - 300) < 1e-6, `its sizing as measured: ${sizingMs(grouped)}`);
  // A price sizes its plan as a run does, and is measured alike; it counts the median of what was measured at the size.
  await compute.priceRun('compute.embedding-density', { groupby: 'cell_type', key_added: 'again' });
  assert.equal(sizings, 2);
  const before = (await priceOfPlans([grouped])).ms;
  for (let more = 0; more < 3; more++) noteSized({ ...grouped, sizingMs: 900 });
  assert.ok(Math.abs((await priceOfPlans([grouped])).ms - before - 600) < 1e-6, 'the price moves by what the sizing measured');
  // A sizing of another series (over every cell) says nothing of one by group.
  const whole = await planOf({});
  noteSized({ ...whole, sizingMs: 5000 });
  assert.ok(Math.abs(sizingMs(grouped) - 900) < 1e-6);
  assert.ok(Math.abs(sizingMs(whole) - 5000) < 1e-6);
  // A price whose sizing reads a field the page does not hold yet (`leiden`) waits 700 ms for it to load, once: the page
  // keeps it, so the run it prices, and every sizing after, reads it held. Its sizing is noted without that wait.
  loadFieldsOf(t, page);
  const getField = page.adapter.getObsFieldData.bind(page.adapter);
  let loads = 0;
  page.adapter.getObsFieldData = async (...args) => {
    loads++;
    clock.advance(700);
    return getField(...args);
  };
  t.after(() => { page.adapter.getObsFieldData = getField; });
  forgetMeasured();
  await compute.priceRun('compute.embedding-density', { groupby: 'leiden' });
  assert.equal(loads, 1, 'the price loaded the field');
  const held = await planOf({ groupby: 'leiden' });
  assert.equal(loads, 1, 'and the page keeps it');
  assert.ok(Math.abs(sizingMs(held) - 300) < 1e-6, `a sizing as the run it prices has it, its field held: ${sizingMs(held)}`);
});

test('a run\'s own parts are priced from what this page measured nearest their size: a small run from small runs, never from a line through larger ones; a landing from landings that do what it does', t => {
  forgetMeasured();
  t.after(forgetMeasured);
  // Label propagation lands a labeling whose colors are carried from the field it read (its values read into the page
  // to color them), labeling agreement a column of flags: each with its record.
  const carried = landingKindOf(methodOf('label-propagation'), [{ role: 'labels', structure: 'obs.labels' }, { role: 'record', structure: 'uns.record' }]);
  const flags = landingKindOf(methodOf('label-agreement'), [{ role: 'agreement', structure: 'obs.flags' }, { role: 'record', structure: 'uns.record' }]);
  assert.notEqual(carried, flags);
  // Two landings of 2 elements, and a slow one and a quick one of 40: a line through them would price 2 elements at
  // what neither of 2 took.
  noteLanded(carried, 2, 6);
  noteLanded(carried, 2, 7);
  noteLanded(carried, 40, 400);
  noteLanded(carried, 40, 100);
  assert.equal(landingMs(carried, 2), 6.5, 'a size measured: the median of its measurements');
  assert.equal(landingMs(carried, 40), 250);
  assert.equal(landingMs(carried, 21), 6.5 + ((250 - 6.5) * (21 - 2)) / (40 - 2), 'between two sizes measured: on the line between them');
  const stated = count => STATED_LANDING.landingMs + count * STATED_LANDING.elementMs;
  assert.ok(Math.abs(landingMs(carried, 1) - (6.5 * stated(1)) / stated(2)) < 1e-9, 'below the least measured: scaled as stated');
  assert.ok(Math.abs(landingMs(carried, 80) - (250 * stated(80)) / stated(40)) < 1e-9, 'above the most measured: scaled as stated');
  // A larger size measured quicker than a smaller one is priced no less: a share never costs more than a larger one.
  noteLanded(carried, 10, 1);
  noteLanded(carried, 10, 2);
  assert.equal(landingMs(carried, 10), 6.5);
  for (let count = 1; count < 100; count++) assert.ok(landingMs(carried, count + 1) >= landingMs(carried, count), `${count + 1} elements against ${count}`);
  // The landings of carried labelings say nothing of a column of flags of as many elements: it is priced as stated.
  assert.equal(landingMs(flags, 2), stated(2));
  noteLanded(flags, 2, 3);
  assert.equal(landingMs(flags, 2), 3);
  assert.equal(landingMs(carried, 2), 6.5);
});

test('a chain the run opens after its earlier one closed (one of a method sized by what it reads, after the first) is planned on its own, as the run plans it, and priced at what this page took to open one, apart from the action\'s own', async t => {
  const page = await openComputePage(t, { dataset: { n: 480, adt: 400, latent: false } });
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const neighbors = methodOf('neighbors');
  // PCA of the panel, and neighbors of every cell reading PCA stored: two chains, one opened after a close.
  const plans = await resolver.runPlans(neighbors, neighbors.options.defaults(), { pricing: true });
  forgetMeasured();
  t.after(forgetMeasured);
  const stated = reopenMs();
  const before = await priceOfPlans(plans);
  noteReopen(stated + 100);
  const after = await priceOfPlans(plans);
  assert.deepEqual(after.steps.map((step, at) => Math.round(step.ms - before.steps[at].ms)), [0, 100]);
  // A run of one chain opens none again: Leiden with its graph made first, linked, on a latent the file stores.
  const plain = await openComputePage(t);
  const leiden = methodOf('leiden');
  const one = await createResolver({ state: plain.state, computed: plain.computed, getAdapter: () => plain.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' })
    .runPlans(leiden, leiden.options.defaults(), { pricing: true });
  assert.equal(one.filter(plan => !plan.reuse).length, 2, 'neighbors made first, linked in one chain');
  noteReopen(stated + 100);
  const once = (await priceOfPlans(one)).ms;
  noteReopen(stated + 1000);
  noteReopen(stated + 1000);
  assert.equal((await priceOfPlans(one)).ms, once);
  // The run notes what each opening took: two chains, one noted.
  forgetMeasured();
  await page.act('compute.neighbors', {});
  await page.compute.queue.whenIdle();
  assert.notEqual(reopenMs(), stated, 'measured');

  // Batch mixing with its neighbors made first: the run sizes it at its turn, on a chain of its own (`run.js`).
  const handed = await openComputePage(t, { isolated: false, dataset: { n: 2000, labels: true } });
  loadFieldsOf(t, handed);
  // A pool of three workers, and a room that holds the neighbor search's arena on one of them and the index's on all
  // three: handed over, each worker holds the whole arena.
  holdMachine({ ...heldMachine(), cores: 5 });
  getWorkerPool().terminate();
  t.after(() => setWorkingSet('elsewhere', 0));
  const { allowanceBytes, workingSetBytes } = memoryReport();
  setWorkingSet('elsewhere', allowanceBytes - workingSetBytes - 14e6);
  const mixing = methodOf('batch-mixing');
  const params = { batch_key: 'leiden', label_key: 'cell_type' };
  const mixingPlans = await createResolver({ state: handed.state, computed: handed.computed, getAdapter: () => handed.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' })
    .runPlans(mixing, { ...mixing.options.defaults(), ...params }, { pricing: true });
  forgetMeasured();
  const opened = await priceOfPlans(mixingPlans);
  noteReopen(reopenMs() + 100);
  assert.deepEqual((await priceOfPlans(mixingPlans)).steps.map((step, at) => Math.round(step.ms - opened.steps[at].ms)), [0, 100]);
  // Each chain on the workers the room allows it, and the price is of those chains.
  const price = await handed.compute.priceRun('compute.batch-mixing', params);
  const pool = getWorkerPool();
  const gangs = [];
  const holdGang = pool.holdGang.bind(pool);
  pool.holdGang = members => {
    gangs.push(members);
    return holdGang(members);
  };
  t.after(() => {
    pool.holdGang = holdGang;
  });
  // What the memory model counts at once for the gang's arena and the reader's fills beside it: the later chain reads
  // the neighbors' distances the first stored, which the price holds by its maker's declared entries.
  let counted = { bytes: 0, parts: [] };
  t.after(onMemoryChange(() => {
    const now = countedNow();
    if (now.bytes > counted.bytes) counted = now;
  }));
  await handed.act('compute.batch-mixing', params);
  await handed.compute.queue.whenIdle();
  assert.equal(gangs.length, 2);
  assert.ok(gangs[0] < gangs[1], `the index on more workers than the search: ${gangs}`);
  assert.equal(price.workers, Math.max(...gangs));
  assert.ok(counted.bytes <= price.peakBytes && price.peakBytes < 2 * counted.bytes, `priced ${price.peakBytes} bytes at its peak, the memory model counted ${counted.bytes}: ${JSON.stringify(counted.parts)}`);
});

test('a step\'s fills are counted beside its chain\'s arena while the reader holds them, each at what it holds, and the price holds them all', async t => {
  const n = 300;
  const page = await openComputePage(t, { dataset: { n, X: plantedCounts(n, 'csr').X, genes: [...PASS_GENES], latent: false } });
  await page.act('compute.qc-metrics', {});
  await page.compute.queue.whenIdle();
  // QC flags read QC metrics' columns and the samples at once: every fill of its one step under way together.
  const params = { groupby: 'cell_type' };
  const price = await page.compute.priceRun('compute.qc-flags', params);
  const fills = holdFills(page.adapter, ['fillObsValues']);
  const running = page.act('compute.qc-flags', params);
  await until(() => fills.count() > 1 && countedNow().parts.filter(([part]) => part.startsWith('compute read')).length === fills.count() && memoryReport().workingSet[COMPUTE_PART] > 0, 'every fill of the step to count what it holds, beside the arena');
  const held = countedNow();
  fills.release();
  await running;
  await page.compute.queue.whenIdle();
  assert.ok(held.bytes <= price.peakBytes, `priced ${price.peakBytes} bytes at its peak, the memory model counted ${held.bytes}: ${JSON.stringify(held.parts)}`);
  // A fill of a column of these few cells holds its rows, its slabs and its pieces, none past the column itself.
  for (const [part, bytes] of held.parts) if (part !== COMPUTE_PART) assert.ok(bytes < 64 * n, `${part}: ${bytes} bytes for a column of ${n} cells`);
  assert.deepEqual(countedNow().parts, [], 'nothing is counted once the run ended');
});

test('a share of the cells reads its rows of a chunked latent space by runs: it is priced and counted at those rows alone, under the latent space whole, rows far apart as rows close together, and the price holds what is counted', async t => {
  const n = 20_000;
  const width = 8;
  // A latent space stored in compressed chunks of 64 rows, each decoded whole: the store reads a share's rows by runs,
  // each chunk's rows copied out as it is decoded (`values.js` `readKeptRowsByRuns`), so kept rows a chunk apart hold
  // no rows between them, as rows 500 apart do not.
  const values = new Float32Array(n * width).map((_, at) => (at % width) + Math.floor(at / width) % 7);
  const page = await openComputePage(t, { dataset: { n, obsm: { X_chunked: array(values, { dtype: '<f4', shape: [n, width], chunks: [64, width], compressed: true }) } } });
  const cells = 40;
  const params = { use_rep: 'X_chunked', cells: 'visible' };
  // The latent space whole, at the most a value of it holds read.
  const whole = n * width * 8;
  const prices = {};
  for (const [what, kept] of [['apart', cell => cell % 500 === 0], ['joined', cell => cell % 64 === 0 && cell < 64 * cells]]) {
    page.state.categoryTransparency = Uint8Array.from({ length: n }, (_, cell) => (kept(cell) ? 1 : 0));
    const price = await page.compute.priceRun('compute.neighbors', params);
    assert.equal(price.cells, cells);
    assert.ok(price.peakBytes < whole, `${cells} cells ${what} priced at ${price.peakBytes} bytes at their peak, the latent space whole ${whole}`);
    const fills = holdFills(page.adapter, ['fillObsmRows']);
    const running = page.act('compute.neighbors', { ...params, key_added: what });
    await until(() => fills.count() === 1 && countedNow().parts.some(([part]) => part.startsWith('compute read')) && memoryReport().workingSet[COMPUTE_PART] > 0, 'the latent space\'s fill to count what it holds, beside the arena');
    const held = countedNow();
    fills.release();
    await running;
    await page.compute.queue.whenIdle();
    assert.ok(held.bytes <= price.peakBytes, `${what}: priced ${price.peakBytes} bytes at its peak, the memory model counted ${held.bytes}: ${JSON.stringify(held.parts)}`);
    prices[what] = price.peakBytes;
  }
  // Forty rows hold forty rows, wherever they lie.
  assert.equal(prices.apart, prices.joined, `apart priced at ${prices.apart} bytes, joined at ${prices.joined}`);
});

test('a pass over a small matrix is priced and counted at what it holds, its reads bounded by the matrix, and the price holds what is counted', async t => {
  const n = 300;
  const page = await openComputePage(t, { dataset: { n, X: plantedCounts(n, 'csr').X, genes: [...PASS_GENES], latent: false } });
  const price = await page.compute.priceRun('compute.qc-metrics', {});
  // What the memory model counts each time a piece of the stream reaches the gang: the arena and the pass under way.
  const seen = [];
  const stream = page.adapter.streamMatrix.bind(page.adapter);
  page.adapter.streamMatrix = (element, options) => {
    const deliver = options.target.deliver;
    options.target.deliver = (piece, transfer) => {
      seen.push(countedNow());
      deliver(piece, transfer);
    };
    return stream(element, options);
  };
  await page.act('compute.qc-metrics', {});
  await page.compute.queue.whenIdle();
  const passes = seen.filter(({ parts }) => parts.some(([part]) => part.startsWith('compute read matrix')));
  assert.ok(passes.length > 0, 'the pass was counted while it ran');
  const most = passes.reduce((top, each) => (each.bytes > top.bytes ? each : top));
  assert.ok(most.bytes <= price.peakBytes, `priced ${price.peakBytes} bytes at its peak, the memory model counted ${most.bytes}: ${JSON.stringify(most.parts)}`);
  // The matrix of these few cells and genes is a few kilobytes: no read of it holds slabs it does not have.
  for (const [part, bytes] of most.parts) if (part.startsWith('compute read matrix')) assert.ok(bytes < 1024 * n, `${part}: ${bytes} bytes for a matrix of ${n} cells`);
  assert.deepEqual(countedNow().parts, [], 'nothing is counted once the run ended');
});

test('a run that waits for the keys the file stores, which a stopped price began reading, is answered', async t => {
  const page = await openComputePage(t);
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const method = methodOf('neighbors');
  const params = method.options.defaults();
  let open;
  const gate = new Promise(resolve => { open = resolve; });
  let asked = 0;
  const stored = page.adapter.storedKeys.bind(page.adapter);
  // The reads of a group's keys wait until the test lets them go, and stop with their signal as a read does.
  page.adapter.storedKeys = async (slot, options) => {
    asked++;
    await awaitWithSignal(gate, options.signal ?? null);
    return stored(slot, options);
  };
  const price = new AbortController();
  // Both plans start together: the price asks first, the run joins what it asked.
  const priced = resolver.runPlans(method, params, { signal: price.signal, pricing: true });
  const planned = resolver.runPlans(method, params, { pricing: true });
  await until(() => asked > 0, 'the price reads the stored keys');
  price.abort();
  open();
  const [first, second] = await Promise.allSettled([priced, planned]);
  assert.equal(first.status, 'rejected');
  assert.ok(isCancellation(first.reason), 'the price stopped');
  assert.equal(second.status, 'fulfilled', `the run is answered (${second.reason?.message ?? ''})`);
  assert.equal(second.value.at(-1).method.id, 'neighbors');
});

test('a matrix whose first values cannot be read once: the price says so and Run fails saying so, and the next price reads them again and resolves Automatic to the deviance', async t => {
  const n = 300;
  const counts = plantedCounts(n, 'csr');
  const folder = plantedDataset({ n, X: counts.X, genes: [...PASS_GENES] });
  // The first values of X: a host that stops answering for one read, then answers again.
  const key = [...folder.files.keys()].find(name => /^X\/data\/(c\/)?0(\.0)?$/.test(name));
  assert.ok(key !== undefined, [...folder.files.keys()].join(' '));
  const original = folder.files.get(key);
  let failing = 0;
  const unanswered = () => Promise.reject(new Error('The host did not answer.'));
  class Unanswered extends File {
    arrayBuffer() {
      if (failing === 0) return super.arrayBuffer();
      failing--;
      return unanswered();
    }

    slice(...range) {
      if (failing === 0) return super.slice(...range);
      failing--;
      return { arrayBuffer: unanswered };
    }
  }
  folder.files.set(key, new Unanswered([await original.arrayBuffer()], original.name, { lastModified: original.lastModified }));
  const page = await openComputePage(t, { source: folder });
  const asked = { n_top_genes: 2 };
  const unread = { code: 'mapping-probe-unread' };
  failing = 1;
  await assert.rejects(page.compute.priceRun('compute.highly-variable-genes', asked), unread, 'the price says the read failed');
  const price = await page.compute.priceRun('compute.highly-variable-genes', asked);
  assert.equal(price.resolved.flavor, 'deviance', 'read again: counts, so Automatic is the deviance');
  failing = 0;
  // Run fails saying so, as long as the values cannot be read; it never guesses another flavour.
  const fresh = await openComputePage(t, { source: { ...folder, files: new Map(folder.files) } });
  failing = 1;
  await assert.rejects(fresh.act('compute.highly-variable-genes', asked), error => [error, error.cause].some(each => each?.code === unread.code));
  await fresh.compute.queue.whenIdle();
  assert.deepEqual(fresh.computed.value().results, [], 'nothing was computed');
  const made = await fresh.act('compute.highly-variable-genes', asked);
  assert.equal(indexOf(fresh.computed.value()).byId.get(made.result).recipe.params.flavor, 'deviance');
});

test('a landed result is mapped by what its elements are: a gene selection of the genes the mapping reads as its highly variable genes, a modality\'s embedding and latent space by the names the cells are shown them under', async () => {
  const none = { '1d': null, '2d': null, '3d': null };
  let mapping = { kind: 'anndata', modality: 'rna', expression: 'X', highlyVariable: null, latent: null, knn: null, embeddings: { enabled: [], defaults: none }, vectorFields: [] };
  const applied = [];
  const state = {
    getDataMapping: () => mapping,
    applyDataMapping: async next => { applied.push(next); mapping = next; },
    getMappingCandidates: () => ({ obsm: [{ key: 'rna:X_umap', storage: 'dense', shape: [10, 2] }, { key: 'rna:X_pca', storage: 'dense', shape: [10, 50] }] }),
    getActiveViewId: () => 'live',
    getViewDimensionLevel: () => 2,
    getFields: () => [],
    getExpressionTransform: () => ({ proteins }),
    dsbMatrixOf: modality => (modality === 'adt' ? 'layer:dsb_2' : null),
  };
  let proteins = 'raw';
  const viewer = { isSelectionGestureActive: () => false, getLiveViewHidden: () => false, getFocusedViewId: () => 'live', getSnapshotViews: () => [] };
  const readBeside = async (_input, mapped) => ({ read: mapped, cells: 10, of: 10, serves: true });
  const landing = createLanding({ state, viewer, statusOf: () => ({ made: true }), readBeside, getHistory: () => null, catalog: { get: () => ({ touches: [] }) } });
  const element = (slot, key, structure, modality = 'rna') => ({ slot, key, modality, structure, role: 'final' });
  const result = elements => ({ id: 'r', method: 'm', elements });
  const genes = (slot, key, modality = 'rna') => element(slot, key, 'var.selection', modality);
  await landing.lands(result([element('obsm', 'X_umap', 'obsm.embedding'), element('obsm', 'X_pca', 'obsm.latent'), genes('var', 'highly_variable')]));
  assert.deepEqual(applied.length, 1, 'the data mapping changes once a result');
  assert.deepEqual([mapping.embeddings.enabled, mapping.embeddings.defaults['2d'], mapping.latent, mapping.highlyVariable],
    [[{ key: 'rna:X_umap', columns: [0, 1] }], { key: 'rna:X_umap', columns: [0, 1] }, 'rna:X_pca', 'highly_variable']);
  // Named already: another selection takes it only when asked to show.
  await landing.lands(result([genes('var', 'hv_2')]));
  assert.equal(mapping.highlyVariable, 'highly_variable');
  await landing.lands(result([genes('var', 'hv_2')]), { show: true });
  assert.equal(mapping.highlyVariable, 'hv_2');
  // A graph or a latent space computed on the same cells beside the one mapped, and not asked to be shown: the next steps left
  // to Automatic do not read it, and its landing says what they read and how to have them read it. One of a method's own is not theirs.
  const graph = key => element('obsp', key, 'obsp.connectivities', null);
  assert.deepEqual((await landing.lands(result([graph('connectivities')]))).notes, [], 'none was mapped: it is what they read');
  assert.deepEqual((await landing.lands(result([graph('connectivities')]))).notes, [], 'made again under its key, it still is');
  assert.deepEqual((await landing.lands(result([graph('k30_connectivities')]))).notes,
    ['The next UMAP and clusters read connectivities, not k30_connectivities: name k30_connectivities in them to read it, or press Use as graph on its row.']);
  assert.deepEqual((await landing.lands(result([element('obsm', 'pca_2', 'obsm.latent')]))).notes,
    ['The next neighbors read rna:X_pca, not rna:pca_2: name rna:pca_2 in them to read it, or press Use as latent space on its row.']);
  assert.deepEqual([mapping.knn, mapping.latent], ['connectivities', 'rna:X_pca']);
  assert.deepEqual((await landing.lands(result([graph('k30_connectivities')]), { show: true })).notes, []);
  assert.equal(mapping.knn, 'k30_connectivities', 'asked to be shown, a graph is the one they read');
  // Of another modality, or of raw's genes while X is mapped: a gene column like any.
  mapping = { ...mapping, highlyVariable: null };
  await landing.lands(result([genes('var', 'hv_adt', 'adt'), genes('raw.var', 'hv_raw')]), { show: true });
  assert.equal(mapping.highlyVariable, null);
  mapping = { ...mapping, expression: 'raw' };
  await landing.lands(result([genes('raw.var', 'hv_raw')]));
  assert.equal(mapping.highlyVariable, 'hv_raw');
  // Counts without their ambient RNA never take the place of the matrix that is read, asked to be shown or not.
  const corrected = modality => ({ ...element('layers', 'decontXcounts', 'layers.corrected'), modality });
  await landing.lands(result([corrected('rna')]), { show: true });
  assert.equal(mapping.expression, 'raw');

  // Nor do the proteins' values by dsb: the landing says how to see them, until they are what the proteins are shown in.
  const normalized = key => element('layers', key, 'layers.normalized', 'adt');
  const offers = async () => (await landing.lands(result([normalized('dsb')]), { show: true })).offers ?? null;
  assert.match(await offers(), /^Choose DSB in a protein's legend/);
  proteins = 'dsb';
  assert.equal(await offers(), null);
  assert.equal(mapping.expression, 'raw');

  // What a row offers: each as the page names it, the gene selection only where the mapping reads its genes.
  const row = { elements: [element('obsm', 'X_umap', 'obsm.embedding'), element('obsm', 'X_pca', 'obsm.latent'), element('obs', 'total_counts', 'obs.counts'), genes('raw.var', 'hv_raw'), genes('var', 'hv'),
    corrected('rna'), corrected('adt'), normalized('dsb'), normalized('dsb_2')]
    .map((each, i) => ({ ...each, lands: ['embedding', 'latent', 'color', 'genes', 'genes', 'matrix', 'matrix', 'proteins', 'proteins'][i] })) };
  assert.deepEqual(landing.showActions(row).map(action => [action.label, action.type, asDispatched(action.params)]), [
    ['Show', 'view.embedding.set', { view: 'View 1', embedding: { key: 'rna:X_umap', columns: [0, 1] } }],
    ['Use as latent space', 'mapping.set', { latent: 'rna:X_pca' }],
    ['Color by', 'color.by', { field: { source: 'obs', key: 'rna:total_counts' } }],
    ['Use as highly variable genes', 'mapping.set', { highly_variable: 'hv_raw' }],
    ['Use as expression matrix', 'mapping.set', { expression: 'layer:decontXcounts' }],
    ['Show the proteins as', 'expression.transform.set', { proteins: 'dsb' }],
  ], 'and of the proteins\' values by dsb those of the newest result, an earlier one\'s being a matrix of a modality not mapped');
  // A confidence that says from where a cell is sure: a coloring, and, beside what shows it, the others as a page.
  const field = { source: 'obs', key: 'rna:conf_score' };
  const confidence = { elements: [{ ...element('obs', 'conf_score', 'obs.numbers'), lands: 'color', sureFrom: 0.5 }] };
  assert.deepEqual(landing.showActions(confidence).map(action => [action.type, action.params]), [['color.by', { field }]]);
  assert.deepEqual(landing.cellActions(confidence).map(action => [action.type, action.params]), [['highlight.range', { field, min: 0, max: 0.5, page: 'Unsure: rna:conf_score' }]]);
  // Flags that mark cells to leave out: hidden by all of them in one show; by none where no cell is flagged.
  const flags = (...marked) => ({ elements: marked.map((marksOut, i) => ({ ...element('obs', `flag_${i}`, 'obs.flags'), lands: 'color', marksOut })) });
  const hides = i => ({ type: 'filter.category.visibility', params: { field: { source: 'obs', key: `rna:flag_${i}` }, categories: ['true'], visible: false } });
  assert.deepEqual(landing.cellActions(flags(true, false, true)).map(({ type, params, before }) => [...before, { type, params }]), [[hides(0), hides(2)]]);
  assert.deepEqual(landing.cellActions(flags(false)), []);

  // Asked to be shown, a result of an element of every structure loads and draws exactly the elements the price
  // counts as shown (`shownElements`): one rule says both. The view in focus takes one embedding and one coloring of
  // a result, its first of each, in its order: two of every structure, the first of each part is shown (arrows take
  // the colors' place too: the next test).
  const structures = Object.keys(STRUCTURES).filter(structure => STRUCTURES[structure].lands !== 'vectors');
  const every = [...structures, ...structures].map((structure, i) => element(STRUCTURES[structure].slot, `e${i}`, structure));
  const drawn = [];
  mapping = { ...mapping, expression: 'X', latent: null, embeddings: { enabled: [], defaults: none } };
  state.getMappingCandidates = () => ({ obsm: every.filter(each => each.slot === 'obsm').map(each => ({ key: `rna:${each.key}`, storage: 'dense', shape: [10, 2] })) });
  state.getFields = () => every.filter(each => each.slot === 'obs').map(each => ({ key: `rna:${each.key}` }));
  state.setViewEmbeddingRef = async (view, ref) => { drawn.push(ref.key); };
  state.ensureFieldLoaded = async index => { drawn.push(state.getFields()[index].key); };
  state.setActiveField = () => {};
  // (Of its two latent spaces the first is mapped, and the other is the one note.)
  const { notes: passed, ...landed } = await landing.lands(result(every), { show: true });
  assert.deepEqual(landed, { shown: true, nextReads: null, column: null });
  assert.deepEqual(passed.map(note => note.split(' ').slice(0, 3).join(' ')), ['The next neighbors']);
  const shown = shownElements(every);
  assert.deepEqual(drawn.sort(), shown.map(each => `rna:${each.key}`).sort());
  const firstOf = (...lands) => every.find(each => lands.includes(STRUCTURES[each.structure].lands));
  assert.deepEqual(shown, [firstOf('color'), firstOf('embedding', 'components')], 'one coloring and one embedding, the first of each, in the result\'s order');

  // What the views cannot show is said, never skipped without a word: an embedding not among the arrays a view
  // shows, a column not among the fields; and with no dataset shown, nothing is.
  state.getMappingCandidates = () => ({ obsm: [] });
  state.getFields = () => [];
  drawn.length = 0;
  assert.deepEqual(await landing.lands(result([element('obsm', 'X_gone', 'obsm.embedding'), element('obs', 'gone', 'obs.numbers')]), { show: true }), {
    notes: ['obsm[\'rna:X_gone\'] is not among the embeddings a view can show, so it is not shown.', 'Field "rna:gone" is not among the fields, so the view is not colored by it.'],
    shown: true, nextReads: null, column: null,
  });
  assert.deepEqual(drawn, []);
  mapping = null;
  assert.deepEqual(await landing.lands(result(every), { show: true }), { notes: ['No dataset is shown now, so it is not shown.'], shown: false, nextReads: null, column: null });
});

test('arrows land as a field of the layout they were drawn on, which the view then shows, the overlay on and the colors as they were; their row offers the same, a second layout\'s arrows the same way', async () => {
  const none = { '1d': null, '2d': null, '3d': null };
  let mapping = { kind: 'anndata', modality: null, expression: 'X', highlyVariable: null, latent: null, knn: null, embeddings: { enabled: [], defaults: none }, vectorFields: [] };
  const [arrows, arrows3d, confidence] = [['obsm', 'velocity_umap', 'obsm.vectors'], ['obsm', 'velocity_umap_3d', 'obsm.vectors'], ['obs', 'velocity_confidence', 'obs.numbers']]
    .map(([slot, key, structure]) => ({ slot, key, modality: null, structure, role: 'final' }));
  const input = (role, key) => ({ role, slot: 'obsm', key, modality: null, columns: null, from: { file: 'f' } });
  const result = {
    id: 'v', method: 'velocity', elements: [arrows, arrows3d, confidence],
    recipe: { inputs: [input('embedding', 'X_umap'), input('embedding2', 'X_umap_3d')], keys: { arrows: 'velocity_umap', arrows2: 'velocity_umap_3d', confidence: 'velocity_confidence' } },
  };
  const did = [];
  let layout = 'X_tsne[0,1]';
  const state = {
    getDataMapping: () => mapping, applyDataMapping: async next => { mapping = next; },
    getMappingCandidates: () => ({ obsm: [['X_umap', 2], ['X_umap_3d', 3], ['velocity_umap', 2], ['velocity_umap_3d', 3]].map(([key, width]) => ({ key, storage: 'dense', usable: true, shape: [10, width] })) }),
    getActiveViewId: () => 'live', getViewLayoutKey: () => layout, setViewEmbeddingRef: async (view, ref) => { did.push(['view', ref.key]); layout = ref.key; },
    getFields: () => [{ key: 'velocity_confidence' }], ensureFieldLoaded: async () => { did.push(['colored']); }, setActiveField: () => {},
  };
  const viewer = { isSelectionGestureActive: () => false, getLiveViewHidden: () => false, getSnapshotViews: () => [] };
  const landing = createLanding({
    state, viewer, statusOf: () => ({ made: true }), computedValue: () => ({ results: [result] }), getHistory: () => null, catalog: { get: () => ({ touches: [] }) },
    vectorField: { show: async field => { did.push(['overlay', field]); } },
  });
  const row = { id: 'v', elements: result.elements.map(element => ({ ...element, lands: STRUCTURES[element.structure].lands })) };
  const offered = landing.showActions(row);
  assert.deepEqual(offered.map(({ label, name, type }) => [label, name, type]), [
    ['Show', 'velocity_umap', 'setting.set'], ['Show', 'velocity_umap_3d', 'setting.set'], ['Color by', 'velocity_confidence', 'color.by'],
  ]);
  assert.deepEqual(offered[0].params, { setting: 'velocity-overlay-enabled', value: true });
  assert.deepEqual(offered[0].before.map(action => action.type), ['mapping.set', 'view.embedding.set', 'setting.set']);

  assert.deepEqual(await landing.lands(result, { show: true }), { notes: [], shown: true, nextReads: null, column: null });
  assert.deepEqual(did, [['view', 'X_umap'], ['overlay', 'velocity']], 'the first layout is shown with its arrows, and no color is taken');
  assert.deepEqual(mapping.vectorFields.map(({ key, embedding }) => [key, embedding.key]), [['velocity_umap', 'X_umap'], ['velocity_umap_3d', 'X_umap_3d']]);
  assert.deepEqual(mapping.embeddings.enabled.map(({ key }) => key), ['X_umap', 'X_umap_3d']);
});

test('a table of the cells is a color of each of its columns: asked to show it, a view colored by one of them keeps it and any other takes the first; its row offers every column, and what is shown later is what the landing would have shown', async () => {
  const tableOf = (key, columns) => ({ slot: 'obsm', key, modality: null, structure: 'obsm.table', role: 'final', about: { columns } });
  const result = { id: 'r', method: 'm', elements: [tableOf('progeny_ulm', ['Androgen', 'TGFb']), tableOf('progeny_ulm_padj', ['Androgen', 'TGFb'])] };
  const fields = [{ key: 'cell_type' }, ...result.elements.flatMap(({ key, about }) => about.columns.map(column => ({ key: `${key}[${column}]`, obsm: { key, column } })))];
  let active = -1;
  const state = {
    get activeFieldSource() { return active < 0 ? null : 'obs'; },
    getActiveField: () => fields[active] ?? null,
    getDataMapping: () => ({ kind: 'anndata', embeddings: { enabled: [], defaults: {} } }),
    getMappingCandidates: () => ({ obsm: [] }),
    getActiveViewId: () => 'live',
    getFields: () => fields,
    ensureFieldLoaded: async () => {},
    setActiveField: index => { active = index; },
  };
  const landing = createLanding({
    state, viewer: {}, statusOf: () => ({ made: true }), computedValue: () => ({ results: [result] }), getHistory: () => null, catalog: { get: () => ({ touches: [] }) },
  });
  const row = { elements: result.elements.map(element => ({ ...element, lands: STRUCTURES[element.structure].lands })) };
  assert.deepEqual(await landing.lands(result, { show: true }), { notes: [], shown: true, nextReads: null, column: { label: 'Androgen', of: 2 } });
  assert.equal(fields[active].key, 'progeny_ulm[Androgen]');
  active = 2;
  await landing.lands(result, { show: true });
  assert.equal(fields[active].key, 'progeny_ulm[TGFb]', 'the column looked at stays');

  const offered = landing.showActions(row);
  assert.deepEqual(offered.map(({ label, name, params, shown, fields: columns }) => [label, name, params.field.key, shown, columns]), [
    ['Color by', 'progeny_ulm', 'progeny_ulm[TGFb]', 'progeny_ulm[TGFb]', [{ key: 'progeny_ulm[Androgen]', label: 'Androgen' }, { key: 'progeny_ulm[TGFb]', label: 'TGFb' }]],
    ['Color by', 'progeny_ulm_padj', 'progeny_ulm_padj[Androgen]', null, [{ key: 'progeny_ulm_padj[Androgen]', label: 'Androgen' }, { key: 'progeny_ulm_padj[TGFb]', label: 'TGFb' }]],
  ]);
  // Shown later (the button of a run's notification), a result of many colors takes the view once, as at its landing.
  assert.deepEqual(elementsToShow(row.elements).map(({ key }) => key), ['progeny_ulm']);
  const mapped = { slot: 'obsp', key: 'connectivities', structure: 'obsp.connectivities' };
  assert.deepEqual(elementsToShow([mapped, ...row.elements]).map(({ key }) => key), ['connectivities', 'progeny_ulm'], 'what the data mapping takes is kept');
});

test('a result asked to be shown colors the view by its first column only; a column with no value to draw is not colored by, the result still lands, and the landing says why', async () => {
  const none = { '1d': null, '2d': null, '3d': null };
  let mapping = { kind: 'anndata', modality: null, expression: 'X', highlyVariable: null, latent: null, knn: null, embeddings: { enabled: [], defaults: none }, vectorFields: [] };
  const n = 6;
  // Palantir's two columns, as it writes them where no terminal state stands out: its pseudotime, and an entropy
  // with no value (NaN in every cell).
  const fields = [
    { key: 'palantir_pseudotime', kind: 'continuous', values: Float32Array.from({ length: n }, (_, i) => i / n) },
    { key: 'palantir_entropy', kind: 'continuous', values: new Float32Array(n).fill(Number.NaN) },
  ];
  let active = -1;
  const loaded = [];
  const state = {
    getDataMapping: () => mapping,
    applyDataMapping: async next => { mapping = next; },
    getMappingCandidates: () => ({ obsm: [] }),
    getActiveViewId: () => 'live',
    getViewDimensionLevel: () => 2,
    getFields: () => fields,
    ensureFieldLoaded: async index => { loaded.push(fields[index].key); },
    // As the state refuses a column it cannot draw: before anything changes (`color-manager.js`).
    setActiveField: index => {
      const { key, values } = fields[index];
      if (!values.some(Number.isFinite)) {
        const tally = createNonFiniteTally(values.length);
        tally.nan = values.length;
        throw new UndrawableContinuousPayloadError({ subject: { kind: 'field', name: key }, tally });
      }
      active = index;
    },
  };
  const viewer = { isSelectionGestureActive: () => false, getLiveViewHidden: () => false, getFocusedViewId: () => 'live', getSnapshotViews: () => [] };
  const landing = createLanding({ state, viewer, statusOf: () => ({ made: true }), getHistory: () => null, catalog: { get: () => ({ touches: [] }) } });
  const column = (key, role) => ({ slot: 'obs', key, modality: null, structure: 'obs.numbers', role });
  const palantir = { id: 'p', method: 'palantir', elements: [column('palantir_pseudotime', 'pseudotime'), column('palantir_entropy', 'entropy')] };
  // Colored by its pseudotime, its main output: the entropy is neither loaded nor colored by.
  assert.deepEqual(await landing.lands(palantir, { show: true }), { notes: [], shown: true, nextReads: null, column: null });
  assert.deepEqual([loaded, active], [['palantir_pseudotime'], 0]);
  // A result whose column to color by holds no value lands all the same: the view keeps its colors, and it says why.
  const empty = { id: 'e', method: 'palantir', elements: [column('palantir_entropy', 'entropy')] };
  assert.deepEqual(await landing.lands(empty, { show: true }), {
    notes: ['Field "palantir_entropy" has no value in any of 6 cells, so it has no color scale. The view keeps its colors.'], shown: true, nextReads: null, column: null,
  });
  assert.equal(active, 0, 'the view keeps its colors');
  // Another view comes into focus while the column loads: the person moved on, so no view is colored by it, the run
  // says why, and it is not shown as asked (the run then offers Show).
  let focus = 'live';
  const load = state.ensureFieldLoaded;
  state.getActiveViewId = () => focus;
  state.ensureFieldLoaded = async index => { await load(index); focus = 'another'; };
  active = -1;
  assert.deepEqual(await landing.lands(palantir, { show: true }), {
    notes: ['Another view came into focus while it landed, so no view is colored by "palantir_pseudotime".'], shown: false, nextReads: null, column: null,
  });
  assert.equal(active, -1, 'neither view is colored by it');
  state.getActiveViewId = () => 'live';
  state.ensureFieldLoaded = load;
  // Any other failure of the coloring is the landing's failure, as before.
  state.setActiveField = () => { throw new RangeError('no room'); };
  await assert.rejects(landing.lands(palantir, { show: true }), /no room/);
});

test('a ranking of the genes colors the view by the first of them, once the genes are listed, and offers it later; where other genes are shown it says so and colors nothing', async () => {
  let mapping = { kind: 'anndata', modality: null, expression: 'X', highlyVariable: null, embeddings: { enabled: [], defaults: {} } };
  const ranking = { slot: 'var', key: 'moranI', modality: null, structure: 'var.ranking', role: 'final', about: { highest: 2 } };
  const result = { id: 'm', method: 'spatial-genes', elements: [ranking, { ...ranking, key: 'moranI_pval_norm', structure: 'var.numbers', about: { highest: 0 } }] };
  let genes = [];
  const calls = [];
  const state = {
    getDataMapping: () => mapping,
    getMappingCandidates: () => ({ obsm: [] }),
    getActiveViewId: () => 'live',
    getVarFields: () => genes,
    whenGenesListed: async () => { genes = ['CD3D', 'MS4A1', 'EPCAM'].map(key => ({ key })); },
    openFeatures: async () => {},
    ensureVarFieldLoaded: async index => { calls.push(['load', genes[index].key]); },
    setActiveVarField: index => { calls.push(['color', genes[index].key]); },
  };
  const landing = createLanding({ state, viewer: {}, statusOf: () => ({ made: true }), computedValue: () => ({ results: [result] }), getHistory: () => null, catalog: { get: () => ({ touches: [] }) } });
  assert.deepEqual(await landing.lands(result, { show: true }), { notes: [], shown: true, nextReads: null, column: null });
  assert.deepEqual(calls, [['load', 'EPCAM'], ['color', 'EPCAM']]);
  const row = { elements: result.elements.map(element => ({ ...element, lands: STRUCTURES[element.structure].lands })) };
  const offered = () => landing.showActions(row).map(({ label, name, type, params }) => [label, name, type, params]);
  assert.deepEqual(offered(), [['Color by', 'EPCAM', 'color.by', { field: { source: 'var', key: 'EPCAM' } }]]);

  // The genes shown are raw's: the ranking's first is none of them.
  mapping = { ...mapping, expression: 'raw' };
  calls.length = 0;
  assert.deepEqual((await landing.lands(result, { show: true })).notes, ['The genes moranI ranks are not the ones shown now, so the view is not colored by the first of them.']);
  assert.deepEqual([calls, offered()], [[], []]);
});

test('a diffusion map lands in the view only when asked to show it, as its components from the second on, as many as the view in focus has dimensions; a graph of groups is handed to the overlay', async () => {
  const none = { '1d': null, '2d': null, '3d': null };
  let mapping = { kind: 'anndata', modality: null, expression: 'X', highlyVariable: null, latent: null, knn: null, embeddings: { enabled: [], defaults: none }, vectorFields: [] };
  let dimension = 2;
  const shownIn = [];
  const state = {
    getDataMapping: () => mapping,
    applyDataMapping: async next => { mapping = next; },
    getMappingCandidates: () => ({ obsm: [{ key: 'X_diffmap', storage: 'dense', shape: [10, 15] }, { key: 'X_two', storage: 'dense', shape: [10, 2] }] }),
    getActiveViewId: () => 'live',
    getViewDimensionLevel: () => dimension,
    getFields: () => [],
    setViewEmbeddingRef: async (view, ref) => { shownIn.push([view, ref]); },
  };
  const viewer = { isSelectionGestureActive: () => false, getLiveViewHidden: () => false, getFocusedViewId: () => 'live', getSnapshotViews: () => [] };
  const drawn = [];
  const overlay = { show: async (element, { signal }) => { drawn.push([element, signal]); } };
  const landing = createLanding({ state, viewer, statusOf: () => ({ made: true }), getHistory: () => null, catalog: { get: () => ({ touches: [] }) }, overlay });
  const diffmap = { id: 'd', method: 'diffmap', elements: [
    { slot: 'obsm', key: 'X_diffmap', modality: null, structure: 'obsm.components', role: 'intermediate' },
    { slot: 'uns', key: 'diffmap_evals', modality: null, structure: 'uns.eigenvalues', role: 'intermediate' },
  ] };
  // Not asked to be shown: no picker fills with every diffusion map, and nothing is shown.
  await landing.lands(diffmap);
  assert.deepEqual([mapping.embeddings, shownIn], [{ enabled: [], defaults: none }, []]);
  // Asked: enabled as components 1 and 2 (the first is the stationary vector), the default of 2D where none is, and shown.
  await landing.lands(diffmap, { show: true });
  const flat = { key: 'X_diffmap', columns: [1, 2] };
  assert.deepEqual(mapping.embeddings, { enabled: [flat], defaults: { ...none, '2d': flat } });
  assert.deepEqual(shownIn, [['live', flat]]);
  // A 3D view in focus takes components 1 to 3; one past the stationary column is all a two-column array has.
  dimension = 3;
  await landing.lands(diffmap, { show: true });
  const deep = { key: 'X_diffmap', columns: [1, 2, 3] };
  assert.deepEqual(shownIn.at(-1), ['live', deep]);
  assert.deepEqual(mapping.embeddings.enabled, [flat, deep]);
  await landing.lands({ id: 't', method: 'diffmap', elements: [{ slot: 'obsm', key: 'X_two', modality: null, structure: 'obsm.components', role: 'final' }] }, { show: true });
  assert.deepEqual(shownIn.at(-1), ['live', { key: 'X_two', columns: [1] }]);
  // A view that shows nothing takes two.
  dimension = null;
  await landing.lands(diffmap, { show: true });
  assert.deepEqual(shownIn.at(-1), ['live', flat]);
  assert.deepEqual(shownElements(diffmap.elements), [diffmap.elements[0]], 'shown components are loaded and drawn, which a shown landing\'s price counts');

  // A graph of groups changes no mapping: asked to show it, the overlay draws it, with the run's signal.
  const before = mapping;
  const signal = new AbortController().signal;
  const paga = { id: 'p', method: 'paga', elements: [
    { slot: 'uns', key: 'paga', modality: null, structure: 'uns.abstraction', role: 'final' },
    { slot: 'uns', key: 'leiden_sizes', modality: null, structure: 'uns.sizes', role: 'final' },
  ] };
  await landing.lands(paga);
  assert.deepEqual(drawn, []);
  await landing.lands(paga, { show: true, signal });
  assert.equal(mapping, before);
  assert.deepEqual(drawn, [[{ key: 'paga', modality: null }, signal]]);
  // A result whose values are not here is never shown (showing would read them, and a landing never computes): the
  // run says so, and that it is not shown.
  const away = createLanding({ state, viewer, statusOf: () => ({ made: false }), getHistory: () => null, catalog: { get: () => ({ touches: [] }) }, overlay });
  assert.deepEqual(await away.lands(paga, { show: true }), {
    notes: ['Its values are not in this browser, so it is not shown: Show on its row makes them here and shows it.'], shown: false, nextReads: null, column: null,
  });
  assert.deepEqual(await away.lands(paga), { notes: [], shown: false, nextReads: null, column: null }, 'not asked to be shown, it says nothing');
  assert.equal(drawn.length, 1);
  assert.deepEqual(shownElements(paga.elements), [], 'the overlay reads and draws a graph of groups in its own time');

  // Shown later from its row: the components enabled first where the mapping has not, then shown; the overlay set to
  // the graph, then switched on. A page with no overlay offers nothing for a graph of groups.
  const rowOf = result => ({ elements: result.elements.map(each => ({ ...each, lands: STRUCTURES[each.structure].lands })) });
  dimension = 2;
  const actionsOf = owner => owner.showActions(rowOf(diffmap)).concat(owner.showActions(rowOf(paga)))
    .map(action => [action.label, action.before.map(step => [step.type, step.params]), action.type, asDispatched(action.params)]);
  assert.deepEqual(actionsOf(landing), [
    ['Show', [], 'view.embedding.set', { view: 'View 1', embedding: flat }],
    ['Show', [['setting.set', { setting: 'paga-overlay-result', value: 'uns/paga' }]], 'setting.set', { setting: 'paga-overlay-enabled', value: true }],
  ]);
  mapping = { ...mapping, embeddings: { enabled: [], defaults: none } };
  const enabled = { enabled: [flat], defaults: { ...none, '2d': flat } };
  assert.deepEqual(actionsOf(createLanding({ state, viewer, statusOf: () => ({ made: true }), getHistory: () => null, catalog: { get: () => ({ touches: [] }) } })), [
    ['Show', [['mapping.set', { embeddings: enabled }]], 'view.embedding.set', { view: 'View 1', embedding: flat }],
  ]);
});

test('what is read out of a run\'s line changes with its step and each quarter of its way, while what is shown moves with every share', () => {
  const heard = new Set();
  const shown = new Set();
  for (let done = 0; done <= 100; done++) {
    const parts = queueLineParts({ state: 'running', method: 'umap', title: 'UMAP', place: 1, progress: done / 100, remainingMs: (100 - done) * 1000, phase: null });
    heard.add(parts.announced);
    shown.add(parts.moving.join(' · '));
    // A share that is a whole percent shows that percent (29%, not 28%: 0.29 × 100 falls just under 29 in binary).
    assert.equal(parts.moving[0], `${done}%`);
  }
  assert.equal(shown.size, 101);
  assert.equal(heard.size, 5);
  // Before its share is known a run says its title (what it is doing is behind the (i)), and a waiting one its place:
  // both are read out as shown.
  for (const run of [{ state: 'running', progress: null, phase: 'Reading X_pca' }, { state: 'queued', progress: null, phase: null }]) {
    const parts = queueLineParts({ method: 'umap', title: 'UMAP', place: 2, remainingMs: null, ...run });
    assert.deepEqual([parts.moving, parts.announced], [[], parts.steady]);
    if (run.state === 'running') assert.equal(parts.steady, 'UMAP');
  }
  // A title too wide for the line is short there; it is read out, and stands in the line's title, in full.
  const change = queueLineParts({ state: 'running', method: 'neighborhood-change', title: 'neighborhood change', place: 1, progress: 0.5, remainingMs: null });
  assert.deepEqual([change.steady, change.announced, change.full], ['Neighbor change', 'Neighborhood change · 50%', 'Neighborhood change']);
});

test('a price line that starts with what it reads names it as the data do, and a run whose steps the data decide is priced at its most: the line says what most runs take, or "up to" where none is known, and the (i) and an agent both, with why', async t => {
  const page = await openComputePage(t, { dataset: { n: 480, graph: true } });
  // Label propagation's line starts with what it reads (cell_type): its key as stored, not capitalized; its steps stop
  // where the change is small.
  const propagation = await page.compute.priceRun('compute.label-propagation', { labels: 'cell_type' });
  assert.equal(propagation.upTo, true);
  assert.match(propagation.words, /^cell_type · 480 cells · up to about /, propagation.words);
  // The row's line says the time as its kind says it, from the one place both are made; its keys: nothing made first,
  // a ceiling, its cells.
  const ceiling = timeSaid({ ms: propagation.ms, upTo: true });
  assert.equal(ceiling.kind, 'ceiling');
  // What most runs take is what the line says, the most beside it in the words alone; the most, where the two read alike.
  assert.deepEqual(timeSaid({ ms: 90_000, upTo: true, usualMs: 9000 }), { kind: 'usual', words: 'about 9.0 s, at most about 1 min 30 s', line: 'about 9 s' });
  assert.deepEqual(timeSaid({ ms: 9010, upTo: true, usualMs: 9000 }), timeSaid({ ms: 9010, upTo: true }));
  // The least a run takes is said as that; of steps of both kinds neither is said.
  assert.deepEqual(timeSaid({ ms: 2400, atLeast: true }), { kind: 'floor', words: 'from about 2.4 s', line: 'from 2 s' });
  assert.equal(timeSaid({ ms: 2400, atLeast: true, upTo: true }).kind, 'estimate');
  assert.ok(priceLine(propagation).endsWith(` · ${ceiling.line}`), priceLine(propagation));
  assert.deepEqual(priceKeys(propagation), { first: '', time: 'ceiling', cells: '480' });
  // Made first, the neighbors' steps are of fixed work: the step priced at its most is the one whose work the data
  // decide, as the (i) says it.
  const needing = await (await openComputePage(t, { dataset: { n: 480 } })).compute.priceRun('compute.label-propagation', { labels: 'cell_type' });
  assert.deepEqual(needing.steps.map(step => [step.method, step.upTo]), [['neighbors', false], ['label-propagation', true]]);
  assert.equal(needing.upTo, true);
  // Steps the data decide that say what most runs do of them: the run and its step say that time too. The gene selection
  // made first is of fixed work: said as an estimate, where the ceiling it is part of allows for a slow machine.
  const { X } = plantedCounts(480, 'csr', 1, Array.from({ length: 16 }, (_, gene) => `g${gene}`));
  const counted = await openComputePage(t, { dataset: { n: 480, X, genes: Array.from({ length: 16 }, (_, gene) => `g${gene}`) } });
  const programs = await counted.compute.priceRun('compute.gene-programs', { n_programs: 3, restarts: 6 });
  const own = programs.steps.at(-1);
  assert.deepEqual(programs.steps.map(step => [step.method, step.upTo, step.usualMs < step.ms]), [['highly-variable-genes', false, true], ['gene-programs', true, true]]);
  assert.ok(programs.upTo && Math.abs(programs.usualMs - programs.steps.reduce((sum, step) => sum + step.usualMs, 0)) < 1e-6, JSON.stringify([programs.ms, programs.usualMs, programs.steps]));
  const [selection] = programs.steps;
  assert.deepEqual([timeSaid(selection).kind, timeSaid(selection).words], ['estimate', timeSaid({ ms: selection.usualMs }).words]);
  const usual = timeSaid(programs);
  assert.equal(usual.kind, 'usual');
  assert.ok(programs.words.includes(` · ${usual.words}`) && priceLine(programs).endsWith(` · ${usual.line}`), `${programs.words}; ${priceLine(programs)}`);
  assert.equal(priceKeys(programs).time, 'usual');
  assert.equal(propagation.usualMs, null, 'label propagation says only its most');
  // Why only a run tells, as each method says it, and of a run of steps of known work nothing.
  assert.deepEqual([programs.mostWhy, propagation.mostWhy, needing.mostWhy], [
    'how many rounds its starts need shows only as it runs', 'how many steps the labels take to settle shows only as it runs', 'how many steps the labels take to settle shows only as it runs',
  ]);
  // A run of fixed steps is priced at them.
  const umap = await page.compute.priceRun('compute.umap', {});
  assert.deepEqual([umap.upTo, umap.mostWhy], [false, null]);
  assert.match(umap.words, /^connectivities · 480 cells · about /, umap.words);
  assert.deepEqual(priceKeys(umap), { first: '', time: 'estimate', cells: '480' });
  // An agent, Python and R are told each by its name: what the run is expected to take, the most it can, and why.
  const named = async (where, method, options = []) => {
    const { ms, most_ms: most, most_why: why, steps } = await where.act('compute.price', { method, options });
    return { times: [ms, most, why], last: [steps.at(-1).ms, steps.at(-1).most_ms] };
  };
  assert.deepEqual(await named(counted, 'gene-programs', [{ option: 'n_programs', value: 3 }, { option: 'restarts', value: 6 }]), {
    times: [programs.usualMs, programs.ms, programs.mostWhy], last: [own.usualMs, own.ms],
  });
  assert.deepEqual(await named(page, 'label-propagation', [{ option: 'labels', value: 'cell_type' }]), {
    times: [propagation.ms, propagation.ms, propagation.mostWhy], last: [propagation.ms, propagation.ms],
  });
  assert.deepEqual(await named(page, 'umap'), { times: [umap.ms, null, null], last: [umap.ms, null] });
  // Before a run here has told how fast this machine is, a ceiling allows for a slow one, and an estimate is as stated.
  const held = heldMachine();
  const at = async kernelPace => {
    holdMachine({ ...held, kernelPace });
    const { ms: most, startMs } = await page.compute.priceRun('compute.label-propagation', { labels: 'cell_type' });
    const { ms: expected } = await page.compute.priceRun('compute.umap', {});
    return { most: Math.round((most - startMs) * 1e3), expected: Math.round((expected - startMs) * 1e3) };
  };
  const [unknown, stated, slow] = [await at(null), await at(1), await at(STATED_PACE_MOST)];
  holdMachine(held);
  assert.deepEqual(unknown, { most: slow.most, expected: stated.expected });
  assert.ok(slow.most > stated.most && slow.expected > stated.expected, JSON.stringify({ unknown, stated, slow }));
  // Each step made first is named by its method, in order, and one reused is not; a time not known; nothing to compute.
  const step = (method, reuse = false) => ({ method, title: method, why: 'needs', reuse, ms: 1 });
  const chain = { ...umap, steps: [step('pca'), step('neighbors'), ...umap.steps] };
  assert.deepEqual(priceKeys(chain), { first: 'pca neighbors', time: 'estimate', cells: '480' });
  assert.equal(priceKeys({ ...chain, steps: [step('pca', true), step('neighbors'), ...umap.steps] }).first, 'neighbors');
  assert.equal(priceKeys({ ...chain, ms: null }).time, 'unknown');
  assert.equal(priceKeys({ ...chain, steps: chain.steps.map(each => ({ ...each, reuse: true })) }).time, 'computed');
});

test('the price is the run\'s own plan: it refuses only what Run would, says what is needed first, and a share never costs more than a larger one', async t => {
  const page = await openComputePage(t, { dataset: { n: 2000 } });
  const { compute, state, n } = page;
  const priced = await page.act('compute.price', { method: 'umap', options: [{ option: 'n_components', value: 3 }] });
  assert.deepEqual(priced.steps.map(step => [step.method, step.why]), [['neighbors', 'needs'], ['umap', 'asked']]);
  assert.ok(priced.ms > 0 && priced.peak_bytes > 0 && priced.download_bytes > 0 && priced.limit === null && priced.smaller === null);
  assert.ok(typeof priced.words === 'string' && priced.words.length > 0);
  await assert.rejects(page.act('compute.price', { method: 'umap', options: [{ option: 'no_such', value: 1 }] }), error => error instanceof ActionRefused && error.code === 'method-no-such-option');
  await assert.rejects(compute.priceRun('compute.neighbors', { use_rep: 'X_none' }), error => error instanceof ActionRefused && error.code === 'no-such-latent');
  assert.ok((await compute.priceRun('compute.neighbors', {})).words.includes(LATENT.key), 'the line names what is read');
  // A family row's own line of the same price holds no array's key (a key is as long as its author made it, and
  // the line never wraps): what is read stands in the form and behind the line's (i).
  const rowLine = priceLine(await compute.priceRun('compute.neighbors', {}));
  assert.ok(rowLine.length > 0 && !rowLine.includes(LATENT.key), rowLine);

  // 10, 25, 50 and 100% of the cells, by what the view shows.
  await closesSettled();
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
  // While it is there, its form says how many clusters it found; a method with none says its cells.
  const lineOf = async type => {
    const price = await compute.priceRun(type, {});
    return priceLine(price, { made: clustersMade(price, methodOf(type.slice('compute.'.length)), compute) });
  };
  const { clusters } = compute.result('obs/leiden').summary;
  assert.deepEqual([await lineOf('compute.leiden'), await lineOf('compute.neighbors')], [`${clusters} clusters · computed already`, `${n.toLocaleString('en-US')} cells · computed already`]);
  // A second price of the same run, from the rates this run measured, is the run's time within a factor of two.
  await page.history.undo();
  await page.history.undo();
  const again = await compute.priceRun('compute.leiden', { resolution: 1.5 });
  assert.equal(again.estimated, false);
  // The neighbors of the undone step are kept in this browser though the state shows none: their turn finds them, and
  // the price says so without claiming anything.
  assert.deepEqual(again.steps.map(step => [step.method, step.reuse, step.ms === 0]), [['neighbors', true, true], ['leiden', false, false]]);
  assert.ok(!again.words.includes('First'), again.words);
  const whole = await compute.priceRun('compute.leiden', {});
  assert.deepEqual(whole.steps.map(step => step.reuse), [true, true]);
  assert.ok(whole.words.endsWith('computed already') && whole.ms === 0, whole.words);
  assert.deepEqual(page.computed.value().results, [], 'a price mounts nothing');
});

test('a price takes the values its run takes: a root named by its category alone is priced, a root of another shape refused with a code', async t => {
  const page = await openComputePage(t, { dataset: { n: 2000 } });
  everyKind(t, page);
  const rooted = RESULT_METHODS.filter(method => method.options.entries.some(entry => entry.kind === 'cell'));
  assert.ok(rooted.length >= 2, 'diffusion pseudotime and Palantir take a root');
  for (const method of rooted) {
    const option = method.options.entries.find(entry => entry.kind === 'cell').key;
    // As an agent names a root, and as the run takes it: the category's cells, its earliest found when it runs.
    const priced = await page.act('compute.price', { method: method.id, options: [{ option, value: { field: 'cell_type', category: GROUPS[0] } }] });
    assert.ok(priced.steps.some(step => step.method === method.id && step.why === 'asked'), method.id);
    assert.ok(typeof priced.words === 'string' && priced.words.length > 0, method.id);
    // A value some option takes, but not a root: refused as the run refuses it.
    await assert.rejects(
      page.act('compute.price', { method: method.id, options: [{ option, value: 3 }] }),
      error => error instanceof ActionRefused && error.code === 'method-option-value',
      `${method.id}: a number for a root`,
    );
  }
});

test('a share of the cells is priced and run with the plan of every cell: where the room holds every cell on fewer workers than a share alone would take, no share takes more, and none costs more time, memory or download than a larger one', async t => {
  // Handed over, every worker holds the arena: the room decides the workers.
  const page = await openComputePage(t, { isolated: false, dataset: { n: 2000 } });
  const { compute, state, n } = page;
  // A pool of three workers: a gang of more than one.
  holdMachine({ ...heldMachine(), cores: 5 });
  getWorkerPool().terminate();
  t.after(() => setWorkingSet('elsewhere', 0));
  const priceIn = async (room, share) => {
    state.categoryTransparency = Uint8Array.from({ length: n }, (_, cell) => (cell < n * share ? 1 : 0));
    setWorkingSet('elsewhere', memoryAllowanceBytes() - room);
    return compute.priceRun('compute.umap', { cells: 'visible' });
  };
  // The least room every cell is planned on its most workers in; one byte less, on fewer.
  const most = await priceIn(memoryAllowanceBytes(), 1);
  assert.ok(most.workers > 1, `every cell on ${most.workers} workers`);
  let low = 0;
  let high = most.peakBytes;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if ((await priceIn(middle, 1)).workers === most.workers) high = middle;
    else low = middle;
  }
  const whole = await priceIn(low, 1);
  assert.ok(whole.workers < most.workers && whole.limit === null);
  let before = null;
  for (const share of [0.1, 0.25, 0.5, 1]) {
    const price = await priceIn(low, share);
    assert.equal(price.cells, n * share);
    assert.equal(price.workers, whole.workers, `${share * 100}% of the cells: on the workers every cell is planned on`);
    if (before !== null) {
      for (const part of ['ms', 'peakBytes', 'downloadBytes']) assert.ok(price[part] >= before[part], `${share * 100}% of the cells: ${part} ${price[part]} under a smaller share's ${before[part]}`);
    }
    before = price;
  }
  // The run of a share plans as its price did: its gang is the price's.
  const share = await priceIn(low, 0.25);
  const pool = getWorkerPool();
  const asked = [];
  const holdGang = pool.holdGang.bind(pool);
  pool.holdGang = members => {
    asked.push(members);
    return holdGang(members);
  };
  t.after(() => {
    pool.holdGang = holdGang;
  });
  await page.act('compute.umap', { cells: 'visible' });
  await compute.queue.whenIdle();
  assert.deepEqual(asked, [share.workers], 'one chain, on the workers its price said');
});

for (const [transport, isolated] of [['shared', true], ['handed', false]]) {
  test(`${transport}: a run the room does not hold is priced with the most cells it would fit at, and that offer is the price of a share of that many: its peak is within the room, one cell more's is not, and Run takes it`, async t => {
    const page = await openComputePage(t, { isolated, dataset: { n: 2000 } });
    const { compute, state, n } = page;
    t.after(() => setWorkingSet('elsewhere', 0));
    /**
     * `cells` of the dataset shown, priced in a room of `bytes` (every cell as the run's default scope): spread evenly
     * from the first to the last, so a share's read of the latent space joins them all and reads every row, the most a
     * share of that many cells reads (an offer is of any share of that many); `together`: the first ones.
     */
    const priceIn = async (bytes, cells, { together = false } = {}) => {
      setWorkingSet('elsewhere', 0);
      const { allowanceBytes, workingSetBytes } = memoryReport();
      setWorkingSet('elsewhere', Math.max(0, allowanceBytes - workingSetBytes - bytes));
      const shown = new Uint8Array(n);
      for (let i = 0; i < cells; i++) shown[together || cells === 1 ? i : Math.round((i * (n - 1)) / (cells - 1))] = 1;
      state.categoryTransparency = shown;
      return compute.priceRun('compute.umap', cells === n ? {} : { cells: 'visible' });
    };
    // The least room every cell fits in, and half of it: every cell does not fit there, and a share does.
    const roomy = await priceIn(Number.MAX_SAFE_INTEGER, n);
    assert.deepEqual([roomy.limit, roomy.smaller], [null, null], 'in the page\'s own room it fits, and offers nothing smaller');
    let low = 0;
    let high = 4 * roomy.peakBytes;
    while (high - low > 1) {
      const middle = Math.floor((low + high) / 2);
      if ((await priceIn(middle, n)).limit === null) high = middle;
      else low = middle;
    }
    const room = Math.floor(high / 2);
    const whole = await priceIn(room, n);
    assert.equal(whole.limit?.what, 'memory', 'every cell does not fit half the room it needs');
    // What fits is judged by the peak the price says: its chain and the reader's fills beside it.
    assert.ok(whole.peakBytes > room, `every cell's peak, ${whole.peakBytes} bytes, is more than the room, ${room}`);
    assert.equal(whole.cells, n);
    const { smaller } = whole;
    assert.ok(smaller !== null && Number.isInteger(smaller.cells) && smaller.cells > 0 && smaller.cells < n, `a smaller scope is offered: ${JSON.stringify(smaller)}`);
    assert.ok(smaller.ms < whole.ms, `fewer cells are offered at less time: ${smaller.ms} ms against ${whole.ms}`);

    // The offer is the price of a share of that many cells that reads the most such a share reads, in the same room: it
    // fits, and offers nothing smaller. A share of as many whose read is less costs no more.
    const share = await priceIn(room, smaller.cells);
    assert.deepEqual(
      { cells: share.cells, limit: share.limit, smaller: share.smaller, ms: share.ms, upTo: share.upTo, usualMs: share.usualMs, peakBytes: share.peakBytes },
      { cells: smaller.cells, limit: null, smaller: null, ms: smaller.ms, upTo: false, usualMs: null, peakBytes: smaller.peakBytes },
    );
    const together = await priceIn(room, smaller.cells, { together: true });
    assert.deepEqual([together.cells, together.limit], [smaller.cells, null]);
    assert.ok(together.peakBytes <= smaller.peakBytes, `the first ${smaller.cells} cells priced at ${together.peakBytes} bytes, the offer at ${smaller.peakBytes}`);
    assert.ok(smaller.peakBytes <= room, `the offer's peak, ${smaller.peakBytes} bytes, is within the room, ${room}`);
    // It is the most that fits: one cell more does not, its peak more than the room.
    const more = await priceIn(room, smaller.cells + 1);
    assert.equal(more.limit?.what, 'memory', 'one cell more than the offer does not fit');
    assert.ok(more.peakBytes > room, `one cell more's peak, ${more.peakBytes} bytes, is more than the room, ${room}`);

    // An agent's price says the same offer.
    const told = await page.act('compute.price', { method: 'umap', cells: 'all' });
    assert.equal(told.limit?.what, 'memory');
    assert.deepEqual(told.smaller, { cells: smaller.cells, ms: smaller.ms, most_ms: null, peak_bytes: smaller.peakBytes });

    // Run takes the offered scope in that room: the share of that many cells is computed.
    await priceIn(room, smaller.cells);
    const ran = await page.act('compute.umap', { cells: 'visible' });
    await compute.queue.whenIdle();
    assert.equal(ran.cells, smaller.cells);
  });
}

/**
 * A resolver of the page, and the method that reads every kind of input
 * (`helpers/compute-example-method.mjs`), planned with a root (the earliest
 * cell of the first group) and a pseudotime (the latent space's first
 * column, a numeric field of the page). The reader's facts of a matrix
 * are its matrix pass's, which this page's reader does not hold: a fake
 * answers them, and says what it was asked.
 */
function everyKind(t, page) {
  const asked = [];
  // The groups as planted, loaded; the numeric fields read through the page's loader.
  Object.assign(page.state.obsData.fields.find(each => (each._originalKey ?? each.key) === 'cell_type'), {
    categories: [...GROUPS], codes: Uint8Array.from({ length: page.n }, (_, cell) => cell % GROUPS.length), loaded: true,
  });
  loadFieldsOf(t, page);
  page.adapter.matrixPassFacts = async (path, { scope, genes = null }) => {
    asked.push({ path, scope, genes: genes === null ? null : [...genes] });
    return withEvenMajors({ orientation: 'cells', rows: page.n, varAxis: 'var', geneCount: 2, selected: 2, entries: 3 * page.n, entriesExact: true, holdsCounts: false, estimated: false });
  };
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const method = defineExample(EXAMPLE_SPEC);
  // A gene list of genes the matrix holds by another case, out of var order, and one it does not hold.
  const started = { root: { field: 'cell_type', category: GROUPS[0], cell: null }, pseudotime: `${LATENT.key}[0]`, signature: { name: 'Signature', genes: ['GENE-B', 'gene-a', 'NOPE'] } };
  return { resolver, method, asked, plan: (params = {}, options = {}) => resolver.runPlans(method, { ...method.options.defaults(), ...started, ...params }, options) };
}

test('a plan reads every kind of input: the mapped matrix, every cell together, every gene, the families by the gene names, a result made first, a root, terminal states left to the method, a pseudotime', async t => {
  const page = await openComputePage(t);
  const { plan, asked } = everyKind(t, page);
  for (const pricing of [true, false]) {
    const plans = await plan({}, { pricing });
    assert.deepEqual(plans.map(each => [each.method.id, each.why]), [['neighbors', 'needs'], ['leiden', 'needs'], ['example-set', 'asked']], 'the result it reads is made first, with what that needs');
    const [, leiden, last] = plans;
    const mt = GENE_FAMILIES.mito.pattern;
    // A result made first in the run has no values here yet: the reader would read it through the dataset's rows.
    assert.deepEqual(last.inputs, {
      matrix: { slot: 'X', key: null, modality: null, from: { file: DATASET_KEY }, columns: null, ownRows: false },
      groups: { slot: 'obs', key: null, modality: null, from: { file: DATASET_KEY }, columns: null, ownRows: false },
      genes: { slot: 'var', key: null, modality: null, from: { file: DATASET_KEY }, columns: null, ownRows: false },
      families: { slot: 'var', key: null, modality: null, from: { file: DATASET_KEY }, columns: null, patterns: [{ family: 'mt', source: mt.source, flags: mt.flags }], ownRows: false },
      metrics: { slot: 'obs', key: 'leiden', modality: null, from: { result: leiden.id }, columns: null, keys: { labels: 'leiden' }, resultModality: null, ownRows: false },
      // The root's field, the terminal states left to the method (nothing read), the pseudotime an obsm column.
      root: { slot: 'obs', key: 'cell_type', modality: null, from: { file: DATASET_KEY }, columns: null, ownRows: false },
      states: { slot: 'obs', key: null, modality: null, from: { file: DATASET_KEY }, columns: null, ownRows: false },
      time: { slot: 'obsm', key: LATENT.key, modality: null, from: { file: DATASET_KEY }, columns: [0, 1], ownRows: false },
      // The gene list by the axis's names (its index here): their var positions in the list's order, and the names.
      signature: { slot: 'var', key: null, modality: null, from: { file: DATASET_KEY }, columns: null, positions: Int32Array.of(1, 0), names: ['gene-a', 'gene-b'], ownRows: false },
    });
    assert.deepEqual(last.recipe.inputs.find(input => input.role === 'signature'), { role: 'signature', slot: 'var', key: null, modality: null, from: { file: DATASET_KEY }, columns: null });
    assert.deepEqual(last.feeds, { metrics: { method: 1, output: 'labels' } }, 'read where the run makes it');
    assert.deepEqual(last.shape, {
      cells: page.n, expression: { genes: 2, selected: 2, entries: 3 * page.n, orientation: 'cells', holdsCounts: false, estimated: false, varAxis: 'var' },
      target_sum: 10_000, totals: { source: 'summed', refused: [] }, log1p: null, labelings: { groups: null }, genesSelected: 2, families: 1, result: { roles: ['labels'] },
      // The root as a category's earliest cell, found when it runs; the pseudotime of no lineages.
      cell: { field: 'cell_type', category: GROUPS[0], code: 0, cells: page.n / GROUPS.length, row: -1 }, categories: null,
      pseudotime: { key: `${LATENT.key}[0]`, lineages: null, weights: null },
      // The gene list as found: the genes the matrix holds, those it does not.
      geneLists: { signature: { genes: ['gene-b', 'gene-a'], missing: ['NOPE'], shared: [], entries: 3 * page.n, of: 3 * page.n } },
      // The matrix's features by name, for a kernel that finds what it reads by them.
      genes: { ids: ['gene-a', 'gene-b'], names: null, role: null },
    });
    assert.equal(last.modality, null);
    assert.equal(last.varAxis, 'var');
    assert.ok(last.reads.includes('mapping') && last.reads.includes('computed'));
    assert.ok(!last.reads.includes('expression'), 'a recipe that holds no target does not read the expression values');
    assert.deepEqual(last.outputs.map(output => [output.role, output.slot]), [['pct.20', 'obs'], ['embedding', 'obsm']]);
    assert.deepEqual(last.widths, { embedding: 2 });
  }
  // The reader is asked the facts of the matrix read, and of a pass over the gene list's genes, ascending.
  assert.deepEqual(asked.map(each => [each.path, each.genes]), [['X', null], ['X', [0, 1]], ['X', null], ['X', [0, 1]]]);
});

test('a score of a gene list\'s genes alone reads a pass over them, its key the axis\'s names whatever it is; a module score reads every gene', async t => {
  const page = await openComputePage(t);
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const scores = methodOf('score-genes');
  const list = { name: 'B', genes: ['GENE-B'] };
  for (const pricing of [true, false]) {
    const [mean] = await resolver.runPlans(scores, { ...scores.options.defaults(), gene_list: list, flavor: 'mean', values: 'stored' }, { pricing });
    assert.equal(mean.inputs.genes.key, null, 'the list is matched by the axis\'s index');
    assert.deepEqual(Object.entries(passesOf(mean)).map(([key, pass]) => [key, pass.facts.selected]), [['matrix@genes', 1]]);
    // Left to Automatic on counts, each cell's total is summed over every gene first: the file here stores none.
    const [normalized] = await resolver.runPlans(scores, { ...scores.options.defaults(), gene_list: list, flavor: 'mean' }, { pricing });
    assert.deepEqual(Object.entries(passesOf(normalized)).map(([key, pass]) => [key, pass.facts.selected]), [['matrix', 2], ['matrix@genes', 1]]);
    const [module] = await resolver.runPlans(scores, { ...scores.options.defaults(), gene_list: list }, { pricing });
    assert.deepEqual(Object.entries(passesOf(module)).map(([key, pass]) => [key, pass.facts.selected]), [['matrix', 2]]);
  }
});

test('the genes of raw are found by the names the data mapping chose, where raw.var has that column too', async t => {
  const n = 480;
  const ids = ['ENSG00000198804', 'ENSG00000198851'];
  const symbols = () => ({ symbol: strings(['MT-CO1', 'CD3E']) });
  const values = value => dense(new Float32Array(2 * n).fill(value), [n, 2]);
  const qc = methodOf('qc-metrics');
  const scores = methodOf('score-genes');
  for (const [of, named] of [['raw.var has the column', true], ['raw.var has its index alone', false]]) {
    // X holds log values, raw the counts.
    const stored = tree => ({ ...tree, children: { ...tree.children, raw: group({ X: values(2), var: stringFrame(ids, named ? symbols() : {}) }) } });
    const page = await openComputePage(t, { dataset: { genes: ids, X: values(0.7), vars: symbols(), stored } });
    const chosen = { ...page.state.getDataMapping(), expression: 'X', geneNames: 'column:symbol' };
    t.mock.method(page.state, 'getDataMapping', () => chosen);
    const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
    const [counted] = await resolver.runPlans(qc, { ...qc.options.defaults(), qc_vars: ['mt'], matrix: 'raw' }, { pricing: true });
    const { slot, key } = Object.values(counted.inputs).find(input => input.patterns !== undefined);
    assert.deepEqual({ slot, key }, { slot: 'raw.var', key: named ? 'symbol' : null }, of);
    const asked = resolver.runPlans(scores, { ...scores.options.defaults(), gene_list: { name: 'T', genes: ['CD3E', ids[0]] }, flavor: 'mean', matrix: 'raw' }, { pricing: true });
    const { genes, missing } = (await asked)[0].shape.geneLists.genes;
    assert.deepEqual({ genes, missing }, named ? { genes: ['CD3E', 'MT-CO1'], missing: [] } : { genes: [ids[0]], missing: ['CD3E'] }, of);
  }
});

test('a gene list\'s name of several genes is the first of them and said, also of a file whose writer made the names unique', async t => {
  const n = 480;
  // RGS5 twice: the first with 2 values, the second with 5.
  const counted = [2, 3, 5];
  const X = () => sparse({
    format: 'csc', shape: [n, 3], indptr: Int32Array.of(0, 2, 5, 10), indices: Int32Array.from(counted.flatMap(count => Array.from({ length: count }, (_, at) => at))), data: new Float32Array(10).fill(1),
  });
  const original = { cellucid_original_name: strings(['RGS5', 'SOD2', 'RGS5']) };
  const scores = methodOf('score-genes');
  for (const [of, dataset, ids] of [
    ['as the file gives them', { genes: ['RGS5', 'SOD2', 'RGS5'] }, null],
    ['made unique when written', { genes: ['RGS5', 'SOD2', 'RGS5-1'], vars: original }, ['RGS5', 'SOD2', 'RGS5-1']],
    // The genes named anew since: the column says nothing of them.
    ['named anew', { genes: ['RGS5', 'SOD2', 'ENSG3'], vars: original }, null],
  ]) {
    const page = await openComputePage(t, { dataset: { ...dataset, X: X() } });
    const renamed = of === 'named anew' ? [] : [['RGS5', 'RGS5-1']];
    const list = await page.adapter.getGeneList();
    assert.deepEqual(list.geneNames, { source: null, filledFromIndex: 0, renamed, ids }, of);
    const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
    const planned = async genes => (await resolver.runPlans(scores, { ...scores.options.defaults(), gene_list: { name: 'S', genes }, flavor: 'mean' }, { pricing: true }))[0];
    const plan = await planned(['SOD2', 'RGS5', 'NOPE']);
    const { genes, missing, shared } = plan.shape.geneLists.genes;
    assert.deepEqual({ genes, missing, shared }, { genes: ['SOD2', 'RGS5'], missing: ['NOPE'], shared: renamed.length === 0 ? [] : ['RGS5'] }, of);
    assert.deepEqual(plan.notes, renamed.length === 0 ? [] : ['RGS5 names 2 genes of this file, shown as RGS5 and RGS5-1: the first is taken. Values stored: RGS5 2, RGS5-1 5.'], of);
    // Both named as they are shown: nothing is left to say.
    if (renamed.length > 0) assert.deepEqual((await planned(['RGS5', 'RGS5-1'])).shape.geneLists.genes.shared, []);
  }
});

/** A resolver of the page and PAGA's plans on it, priced (nothing told to the reader). */
function pagaPlans(page) {
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const paga = methodOf('paga');
  return (params = {}) => resolver.runPlans(paga, { ...paga.options.defaults(), ...params }, { pricing: true });
}

test('a plan reads a graph\'s distances where its neighbors record or result names them, and makes the groups it reads when no field groups the cells', async t => {
  // A stored graph whose record names its distances: they are read, as a directed graph, and the recipe says so.
  const stored = await openComputePage(t, { dataset: { graph: true, distances: true, labels: true } });
  const plan = pagaPlans(stored);
  const [own] = await plan();
  assert.deepEqual(own.inputs.graph, { slot: 'obsp', key: 'distances', modality: null, from: { file: DATASET_KEY }, columns: null, directed: true, readAhead: 0, ownRows: false });
  assert.deepEqual(own.recipe.inputs.find(input => input.role === 'graph').directed, true);
  assert.equal(own.shape.distances, true);
  // The groups left to Automatic are a clustering by its name; a field named is read; the sizes follow its key.
  assert.deepEqual(own.shape.labelings.groups, { key: 'leiden', categories: 2 });
  assert.deepEqual(own.keys, { paga: 'paga', sizes: 'leiden_sizes' });
  assert.deepEqual((await plan({ groups: 'cell_type' }))[0].keys, { paga: 'paga', sizes: 'cell_type_sizes' });
  assert.equal((await plan({ groups: 'cell_type' }))[0].recipe.params.groups, 'cell_type');

  // A graph stored alone is read as itself.
  const alone = pagaPlans(await openComputePage(t, { dataset: { graph: true } }));
  const [symmetric] = await alone();
  assert.deepEqual(symmetric.inputs.graph, { slot: 'obsp', key: 'connectivities', modality: null, from: { file: DATASET_KEY }, columns: null, readAhead: 0, ownRows: false });
  assert.equal(symmetric.shape.distances, false);
  assert.equal(symmetric.recipe.params.counted, 'symmetric');
  assert.deepEqual(symmetric.shape.labelings.groups, { key: 'cell_type', categories: GROUPS.length }, 'no clustering by its name: the first categorical field');

  // No graph and no field to group the cells by: one neighbors run, the clusters of its graph, PAGA by them on its distances.
  const bare = await openComputePage(t, { dataset: { categorical: false } });
  const plans = await pagaPlans(bare)();
  assert.deepEqual(plans.map(each => [each.method.id, each.why]), [['neighbors', 'needs'], ['leiden', 'needs'], ['paga', 'asked']]);
  const [neighbors, leiden, made] = plans;
  assert.deepEqual(leiden.feeds, { graph: { method: 0, output: 'connectivities' } });
  assert.deepEqual(made.feeds, { graph: { method: 0, output: 'distances' }, groups: { method: 1, output: 'labels' } });
  assert.deepEqual(made.inputs.graph, { slot: 'obsp', key: neighbors.keys.distances, modality: null, from: { result: neighbors.id }, columns: null, directed: true, readAhead: 0, ownRows: false });
  // Its categories are known once Leiden is stored: the plan made then is another step, read from what was stored.
  assert.deepEqual(made.shape.labelings.groups, { key: 'leiden', categories: null });
  assert.notEqual(planSignature({ ...made, shape: { ...made.shape, labelings: { groups: { key: 'leiden', categories: 5 } } } }), planSignature(made));

  // A computed neighbors result: its own distances.
  const result = await bare.act('compute.neighbors', {});
  const [after] = (await pagaPlans(bare)()).slice(-1);
  assert.deepEqual(after.inputs.graph, { slot: 'obsp', key: 'distances', modality: null, from: { result: result.result }, columns: null, directed: true, readAhead: 0, ownRows: true });
});

test('a run\'s graph is read as far ahead as its planning judged the link, once: a judgement made since reaches neither its plan nor its fill', async t => {
  const page = await openComputePage(t, { dataset: { graph: true } });
  const { graphReadAhead, fillGraph } = page.adapter;
  // The link judged anew at every ask, as a web host measured near the line is.
  const judged = [];
  page.adapter.graphReadAhead = async options => judged[judged.push(1_000 * (judged.length + 1) + await graphReadAhead.call(page.adapter, options)) - 1];
  const handed = [];
  page.adapter.fillGraph = (key, options) => {
    handed.push({ readAhead: options.readAhead, judged: judged.at(-1) });
    return fillGraph.call(page.adapter, key, options);
  };
  t.after(() => Object.assign(page.adapter, { graphReadAhead, fillGraph }));
  const [plan] = await pagaPlans(page)();
  assert.equal(plan.inputs.graph.readAhead, judged.at(-1), 'a plan carries its planning\'s judgement');
  await page.act('compute.paga', {});
  await page.compute.queue.whenIdle();
  assert.deepEqual(handed.map(fill => fill.readAhead), [handed[0].judged], 'the fill reads as its run\'s planning judged, and judges nothing itself');
});

test('a method that reads two labelings is told each by its role, and its plan is another once either one\'s categories change', async t => {
  const page = await openComputePage(t, { dataset: { labels: true } });
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const agreement = methodOf('label-agreement');
  const [plan] = await resolver.runPlans(agreement, { ...agreement.options.defaults(), labels: 'leiden', reference: 'cell_type' }, { pricing: true });
  assert.deepEqual(plan.shape.labelings, { labels: { key: 'leiden', categories: 2 }, reference: { key: 'cell_type', categories: GROUPS.length } });
  // Its chain is laid out by both: a row a category of the labeling, a column a category of the reference.
  const { params } = agreement.kernel.chain(plan.resolved, plan.shape).steps[0];
  assert.deepEqual([params.classes, params.referenceClasses], [2, GROUPS.length]);
  // A forecast step is taken by the plan made at its turn only where both labelings' categories are the same.
  for (const role of ['labels', 'reference']) {
    const other = { ...plan, shape: { ...plan.shape, labelings: { ...plan.shape.labelings, [role]: { ...plan.shape.labelings[role], categories: 9 } } } };
    assert.notEqual(planSignature(other), planSignature(plan), `the ${role}' categories`);
  }
});

test('a plan reads a labeling named or by its name, a result named or found, and refuses what is not there naming what is', async t => {
  const page = await openComputePage(t, { dataset: { labels: true } });
  const { plan } = everyKind(t, page);
  // The file stores leiden: the file's own key is read, nothing is made.
  const [own] = await plan({ groupby: 'cell_type' }, { pricing: true });
  assert.equal(own.method.id, 'example-set');
  assert.deepEqual(own.inputs.metrics, { slot: 'obs', key: 'leiden', modality: null, from: { file: DATASET_KEY }, columns: null, keys: { labels: 'leiden' }, resultModality: null, ownRows: false });
  assert.deepEqual(own.inputs.groups, { slot: 'obs', key: 'cell_type', modality: null, from: { file: DATASET_KEY }, columns: null, ownRows: false });
  assert.deepEqual(own.shape.labelings.groups, { key: 'cell_type', categories: 4 });
  // A field whose categories are not known yet (its values not read) is read for them before the plan sizes a run.
  const field = page.state.obsData.fields.find(each => (each._originalKey ?? each.key) === 'cell_type');
  const { categories, categoryCount } = field;
  Object.assign(field, { categories: undefined, categoryCount: undefined });
  const loaded = [];
  const load = page.state.ensureFieldLoaded;
  // As the page's loader: another field through it, this one read once, then returned as it is.
  page.state.ensureFieldLoaded = async (index, ...rest) => {
    if (page.state.obsData.fields[index] !== field) return load.call(page.state, index, ...rest);
    if (field.categories === undefined) loaded.push(field.key);
    Object.assign(field, { categories, categoryCount });
    return field;
  };
  const [unread] = await plan({ groupby: 'cell_type' }, { pricing: true });
  page.state.ensureFieldLoaded = load;
  assert.deepEqual(loaded, ['cell_type']);
  assert.deepEqual(unread.shape.labelings.groups, { key: 'cell_type', categories: 4 });
  await assert.rejects(plan({ groupby: 'absent' }, { pricing: true }), { code: 'no-such-labeling' });
  // A field the person deleted is none to compute from until they restore it: refused by its name, not among the
  // form's choices, and read as before once restored.
  const at = page.state.obsData.fields.indexOf(field);
  page.state.deleteField('obs', at);
  await assert.rejects(plan({ groupby: 'cell_type' }, { pricing: true }), { code: 'field-deleted' });
  assert.deepEqual(labelingCandidates(page.state).map(each => each.key).includes('cell_type'), false);
  page.state.restoreField('obs', at);
  assert.deepEqual((await plan({ groupby: 'cell_type' }, { pricing: true }))[0].inputs.groups, own.inputs.groups);
  // The file's own column of a result's set, deleted, is no set the file holds: the result is made.
  const stored = page.state.obsData.fields.findIndex(each => (each._originalKey ?? each.key) === 'leiden');
  page.state.deleteField('obs', stored);
  assert.deepEqual((await plan({}, { pricing: true })).map(each => each.method.id), ['neighbors', 'leiden', 'example-set']);
  page.state.restoreField('obs', stored);
  assert.deepEqual((await plan({}, { pricing: true })).map(each => each.method.id), ['example-set']);
  await assert.rejects(plan({ mask: 'hv' }, { pricing: true }), { code: 'no-such-gene-column' });
  await assert.rejects(plan({ matrix: 'raw' }, { pricing: true }), { code: 'no-such-matrix' });
  await assert.rejects(plan({ metrics: 'obs/leiden' }, { pricing: true }), { code: 'no-such-computed-result' });

  // Computed, the newest result is read, and one named by its element: on its own rows, its values here and computed on
  // the same cells; on the dataset's rows by a plan of other cells.
  const made = await page.act('compute.leiden', {});
  for (const metrics of [null, 'obs/leiden_2']) {
    const plans = await plan({ metrics }, { pricing: true });
    assert.deepEqual(plans.map(each => each.method.id), ['example-set']);
    assert.deepEqual(plans[0].inputs.metrics, { slot: 'obs', key: 'leiden_2', modality: null, from: { result: made.result }, columns: null, keys: { labels: 'leiden_2' }, resultModality: null, ownRows: true });
  }
  page.state.categoryTransparency = Uint8Array.from({ length: page.n }, (_, cell) => (cell % 2 === 0 ? 1 : 0));
  const some = (await plan({ cells: 'visible' }, { pricing: true })).at(-1);
  assert.equal(some.inputs.metrics.ownRows, false, 'read for other cells than its own');
  page.state.categoryTransparency = new Uint8Array(page.n).fill(1);
  await assert.rejects(plan({ metrics: 'obsp/connectivities' }, { pricing: true }), error => {
    assert.equal(error.code, 'no-such-computed-result');
    assert.ok(error.message.includes('"obs/leiden_2"'), `${error.message} names the result there is`);
    return true;
  });
});

test('a step that reads the matrix is cut as its pass says: the order filled where the pass is permuted and empty where not, a later step\'s traversals read as later ones', () => {
  const read = [];
  const cut = passPlan({ orientation: 0, rows: 130, genes: 4, majorEntries: [100, 100, 100] });
  const pass = permuted => ({ cut, reads: 'counts', rows: 130, permuted, storeKey: 'stored', readMs: traversal => { read.push(traversal); return traversal === 0 ? 9 : 1; } });
  const stream = { X: { matrix: 'counts', order: 'scopeRow' } };
  const method = {
    id: 'two-passes', inputs: [{ role: 'counts', kind: 'expression' }], outputs: [],
    kernel: {
      chain: () => ({
        steps: [0, 1].map(() => ({ program: { id: 'p' }, params: {}, inputLengths: { genes: 0 }, links: {}, streams: stream })),
        takes: {}, gives: {},
      }),
    },
  };
  for (const permuted of [true, false]) {
    const { steps, methods: [own] } = runChain([{ method, resolved: {}, shape: {}, passes: { counts: pass(permuted) } }]);
    assert.deepEqual(steps.map(step => step.inputLengths), [0, 1].map(() => ({ genes: 0, scopeRow: permuted ? 130 : 0 })));
    assert.deepEqual(steps.map(step => step.streams.X.integers), [cut.integers, cut.integers]);
    assert.deepEqual(own.fills, [0, 1].flatMap(step => [{ role: 'counts', part: 'matrix', step, input: 'X', pass: 'counts', reads: 'counts' }, ...(permuted ? [{ role: 'counts', part: 'order', step, input: 'scopeRow', pass: 'counts' }] : [])]));
    assert.deepEqual(own.empties, permuted ? [{ step: 0, input: 'genes' }, { step: 1, input: 'genes' }] : [0, 1].flatMap(step => [{ step, input: 'genes' }, { step, input: 'scopeRow' }]));
    assert.equal(own.passes.counts.cut, cut);
    read.length = 0;
    assert.deepEqual([steps[0].streams.X.readMs(0), steps[1].streams.X.readMs(0)], [9, 1], 'the second step\'s first traversal is a later one');
    assert.deepEqual(read, [0, 1]);
  }
  assert.throws(() => runChain([{ method, resolved: {}, shape: {} }]), { code: 'chain-stream-matrix' });
});

test('the first traversal of a versioned remote file writes what it fetches through to the kept parts, at the rate the reader measured, after it reads; a later one reads them', t => {
  t.after(() => holdMachine(null));
  holdMachine({ kernelPace: null });
  // The link the reader prices the source's reads at, as its facts carry it.
  const link = { latencyMs: 20, bytesPerMs: 6000, concurrency: 5 };
  const fetchBytes = 60e6;
  const cost = (keepsBytesPerMs, keptBytes = 0) => ({
    storedBytes: fetchBytes, fetchBytes, requests: 500, decodedBytes: 300e6, keptBytes, keepsBytes: keepsBytesPerMs === null ? 0 : fetchBytes, keepsBytesPerMs,
    decodeBytesPerMs: null, repeats: keepsBytesPerMs === null ? 'fetch' : 'local',
  });
  // A method whose one step reads its matrix as a stream over every gene.
  const streams = { X: { matrix: 'counts', order: 'scopeRow' } };
  const planOf = (facts, remake = false) => ({
    method: { inputs: [{ role: 'counts', kind: 'expression' }], kernel: { chain: () => ({ steps: [{ streams }] }) } }, resolved: {}, shape: {}, majors: null, remake,
    facts: withEvenMajors({ orientation: 'cells', rows: 1000, selected: 50, entries: 2e5, storeKey: 'stored', held: null, costAt: [{ cells: 1000 }], link, ...facts }),
  });
  const transferMs = linkReadMs({ bytes: fetchBytes, requests: 500 }, link);
  // The reader's own work on the entries and on the decoded bytes it takes in, after their chunks are in (no pass
  // measured yet: as the price states it).
  const readerMs = (2e5 * STATED_PASS_ENTRY_NS.cells + 300e6 * STATED_PASS_INTAKE_NS) / 1e6;
  // Written at 10 MB/s: 6 s of writes on the reader's thread after its 10 s of transfer. The second traversal reads
  // this machine's disk.
  const keeping = passesOf(planOf({ cost: cost(1e4) })).counts;
  assert.equal(keeping.readMs(0), transferMs + readerMs + fetchBytes / 1e4);
  assert.equal(keeping.readMs(1), readerMs);
  // Of many small chunks, each a read of the kept parts: a later traversal waits for those, and so does the first one
  // of a later visit, which fetches nothing.
  const keptReads = 37_000;
  const small = { ...cost(1e4), laterKeptReads: keptReads };
  assert.equal(passesOf(planOf({ cost: small })).counts.readMs(1), keptReads * STATED_KEPT_READ_MS + readerMs);
  const revisit = { ...small, fetchBytes: 0, requests: 0, keepsBytes: 0, keptBytes: fetchBytes, keptReads };
  assert.equal(passesOf(planOf({ cost: revisit })).counts.readMs(0), keptReads * STATED_KEPT_READ_MS + readerMs);
  // The pace of a traversal that fetched prices one that fetches most of its bytes, and one that read this browser's
  // alone another such: one that fetches a last few is priced at its own reads.
  const paced = held => passesOf(planOf({ cost: { ...small, readNs: { fetching: 1e6, local: 1e3 }, keepsBytes: 0, fetchBytes: fetchBytes - held, keptBytes: held, requests: held === fetchBytes ? 0 : 500, keptReads } })).counts.readMs(0);
  assert.deepEqual([paced(0), paced(fetchBytes)], [2e5, 200]);
  assert.equal(paced(fetchBytes - 1e4), linkReadMs({ bytes: 1e4, requests: 500 }, link) + keptReads * STATED_KEPT_READ_MS + readerMs);
  // No write measured yet, or a file that keeps nothing: the transfer alone, every traversal for the latter.
  assert.equal(passesOf(planOf({ cost: { ...cost(1e3), keepsBytesPerMs: null } })).counts.readMs(0), transferMs + readerMs);
  const fetching = passesOf(planOf({ cost: cost(null) })).counts;
  assert.deepEqual([fetching.readMs(0), fetching.readMs(1)], [transferMs + readerMs, transferMs + readerMs]);
  // Made again once nothing kept is there: what the kept parts hold is fetched and written through again.
  const remade = passesOf(planOf({ cost: { ...cost(1e4, 20e6), fetchBytes: 0, keepsBytes: 0 } }, true)).counts;
  assert.equal(remade.readMs(0), linkReadMs({ bytes: 20e6, requests: 500 }, link) + readerMs + 20e6 / 1e4);
});

test('a pass the page\'s memory keeps beside the run is not fetched again: what fits the share the run leaves, whole or a share of the cells', t => {
  t.after(() => holdMachine(null));
  t.after(() => setWorkingSet('elsewhere', 0));
  holdMachine({ kernelPace: null });
  const link = { latencyMs: 20, bytesPerMs: 6000, concurrency: 5 };
  const fetchBytes = 4e6;
  // The matrix was read once: the page's memory holds all of it.
  const cost = {
    storedBytes: fetchBytes, fetchBytes, requests: 500, decodedBytes: 0, keptBytes: 0, keptReads: 0, laterKeptReads: 0, keepsBytes: 0, keepsBytesPerMs: null, decodeBytesPerMs: null, repeats: 'fetch',
    inMemory: { fetchBytes: 0, requests: 0, keptBytes: fetchBytes, keptReads: 500, laterKeptReads: 500, keptReadMs: STATED_MEMORY_READ_MS, keepsBytes: 0, repeats: 'local' },
  };
  const costAt = [0.5, 1].map(share => ({ cells: 1000 * share, storedBytes: fetchBytes * share, fetchBytes: fetchBytes * share, decodedBytes: 0, inMemoryFetchBytes: 0 }));
  const streams = { X: { matrix: 'counts', order: 'scopeRow' } };
  const readMs = (rows, runBytes, t = 0) => passesOf({
    method: { inputs: [{ role: 'counts', kind: 'expression' }], kernel: { chain: () => ({ steps: [{ streams }] }) } }, resolved: {}, shape: {}, majors: null,
    facts: withEvenMajors({ orientation: 'cells', rows, selected: 50, entries: 0, storeKey: 'stored', held: null, costAt, link, cost }),
  }).counts.readMs(t, false, runBytes);
  // The room leaves the fetched bytes a share of three times the matrix; a run takes two parts of it, and then a little more.
  const roomBytes = (3 * fetchBytes) / RESIDENCY_SHARES.fetchedRanges;
  setWorkingSet('elsewhere', memoryAllowanceBytes() - workingSetBytes() - roomBytes);
  const [beside, over] = [roomBytes * 0.6, roomBytes * 0.7];
  const kept = 500 * STATED_MEMORY_READ_MS;
  for (const t of [0, 1]) {
    assert.equal(readMs(1000, beside, t), kept);
    assert.equal(readMs(1000, over, t), linkReadMs({ bytes: fetchBytes, requests: 500 }, link), 'the least recently read is let go of first: more than the memory keeps finds nothing');
    // Half the cells read half of it, which that run leaves room for.
    assert.equal(readMs(500, over, t), kept / 2);
  }
});

test('a method in two parts is priced with its second part planned as the run opens it: in the most room it does not fit, memory is the limit, said as a bound', async t => {
  // The second part's lengths are known only once the first part ran. Where its handed-over inputs hold more than the
  // whole chain (tens of thousands of cells) is `compute-run-paths-contract`'s.
  const { held, tight } = await palantirPricedTightest(t, 1000);
  assert.equal(held.limit, null);
  assert.equal(tight.limit.what, 'memory');
  assert.ok(tight.limit.words.includes('may need up to'), tight.limit.words);
});

test('a traversal is priced at the longer of its fetches over the link the reader prices the source at and its decoding at the rate the reader\'s decoders decode, then the reader\'s work on its entries and on the decoded bytes it takes in; a source of this machine fetches nothing', t => {
  t.after(() => holdMachine(null));
  holdMachine({ kernelPace: null });
  const link = { latencyMs: 2, bytesPerMs: 1e5, concurrency: 5 };
  const cost = decodeBytesPerMs => ({ storedBytes: 6e7, fetchBytes: 6e7, requests: 4000, decodedBytes: 3e8, keptBytes: 0, keepsBytes: 0, keepsBytesPerMs: null, decodeBytesPerMs, repeats: 'fetch' });
  const streams = { X: { matrix: 'counts', order: 'scopeRow' } };
  const readMs = (facts, t = 0) => passesOf({
    method: { inputs: [{ role: 'counts', kind: 'expression' }], kernel: { chain: () => ({ steps: [{ streams }] }) } }, resolved: {}, shape: {}, majors: null,
    facts: withEvenMajors({ orientation: 'genes', rows: 1000, selected: 50, entries: 2e5, storeKey: 'stored', held: null, costAt: [{ cells: 1000 }], ...facts }),
  }).counts.readMs(t);
  const transferMs = linkReadMs({ bytes: 6e7, requests: 4000 }, link);
  // By genes the reader's thread copies what the decode workers cut, and takes in each decoded chunk (no pass measured
  // yet: as the price states it): the decoded bytes' part is the thread's whichever way the pass reads.
  const intakeMs = (3e8 * STATED_PASS_INTAKE_NS) / 1e6;
  const readerMs = (2e5 * STATED_PASS_ENTRY_NS.genes) / 1e6 + intakeMs;
  // The decoders' rate binds where it is slower than the link, and not where it is faster.
  assert.equal(readMs({ link, cost: cost(3e8 / (4 * transferMs)) }), 4 * transferMs + readerMs);
  assert.equal(readMs({ link, cost: cost(3e8 / (transferMs / 4)) }), transferMs + readerMs);
  // A source of this machine fetches nothing: its decoding; before any chunk is decoded, nothing is said of it.
  assert.equal(readMs({ link: null, cost: { ...cost(1e5), fetchBytes: 0 } }), 3e8 / 1e5 + readerMs);
  assert.equal(readMs({ link: null, cost: { ...cost(null), fetchBytes: 0 } }), readerMs);
  // On a machine known to take twice what is stated, the reader's work before a pass has measured it takes twice as long.
  holdMachine({ kernelPace: 2 });
  assert.equal(readMs({ link: null, cost: { ...cost(null), fetchBytes: 0 } }), 2 * readerMs);
  // Measured here, the reader's work an entry is what the passes by genes took an entry; the bytes it takes in as stated.
  holdMachine({ kernelPace: null, passEntryNs: 50, passIntakeNs: null });
  assert.equal(readMs({ link: null, cost: { ...cost(null), fetchBytes: 0 } }), (2e5 * 50) / 1e6 + intakeMs);
  // Twice the decoded bytes, twice the reader's intake of them.
  assert.equal(readMs({ link: null, cost: { ...cost(null), fetchBytes: 0, decodedBytes: 6e8 } }) - readMs({ link: null, cost: { ...cost(null), fetchBytes: 0 } }), intakeMs);
  // And measured, its intake a decoded byte is what the passes took in a byte.
  holdMachine({ kernelPace: null, passEntryNs: 50, passIntakeNs: 4 });
  assert.equal(readMs({ link: null, cost: { ...cost(null), fetchBytes: 0 } }), (2e5 * 50) / 1e6 + (3e8 * 4) / 1e6);
});

for (const [transport, isolated] of [['shared', true], ['handed', false]]) {
  for (const format of ['csr', 'csc']) {
    test(`${transport}, ${format === 'csr' ? 'by cells' : 'by genes'}: a method that reads the matrix reads it in a pass while its program runs; its price counts the traversals and the reader's part, and its record what making it again costs`, async t => {
      const page = await openPassPage(t, { isolated, format });
      const { compute, n, totals, entries } = page;
      const before = await page.price();
      assert.deepEqual([before.passes, before.downloadBytes, before.keptBytes, before.keepsBytes], [1, 0, 0, 0], 'one traversal of a file of this computer');
      assert.deepEqual(before.reads, { matrix: 'X', modality: null, orientation: format === 'csr' ? 'cells' : 'genes', values: null });
      // The reader's part of a pass over this small matrix is what its reads can hold of it, never whole slabs.
      assert.ok(before.peakBytes < 2 * SLAB_BYTES, `the reader's part of a pass over a small matrix is bounded by the matrix: ${before.peakBytes} bytes at its peak`);
      assert.ok(before.ms > 0 && before.estimated === true, `before a run here, priced from the rates the pass program states: ${before.ms} ms`);

      const outcome = await page.pass.act({});
      assert.deepEqual([outcome.cells, outcome.entries, outcome.read], [n, entries, entries], 'every entry read once, in one traversal');
      const total = await readElement(page, outcome.result, 'obs', 'pass_total');
      assert.deepEqual([...total.parts.values], [...totals]);
      const { record } = await page.adapter.computedClaim(outcome.result, page.computed.statusOf(outcome.result).code);
      assert.ok(Number.isFinite(record.cost.ms) && record.cost.ms > 0, 'its remake is priced from what the run measured');
      assert.equal(Object.hasOwn(record.made, 'remakeMs'), false);
      // Measured once, the next price has a time; and the reader's pass and the chain are given back.
      const after = await page.price({ key_added: 'again' });
      assert.ok(after.ms > 0 && after.estimated === false, `priced from what the run measured: ${after.ms} ms`);
      // Priced once the gang's workers have started again after the run: the prices below are compared, and a start
      // under way is counted less at each moment.
      await closesSettled();
      // Over a host, a pass that fetches at a pace no pass has measured of it (`facts.link.passRequestMs` null: none of
      // this visit, none kept from an earlier one) is priced at the link's round trips, an estimate; at a measured pace
      // it is not, and a host slower than its round trips is priced at its pace. However near the host, no request is
      // priced under what the browser itself takes for one: as stated, and at this machine's pace once that is known. The
      // pace is held: the run above lasted microseconds, so one stall in it says a machine many times slower, whose own
      // time for a request is longer than the slow host's.
      const plans = await page.pass.resolver.runPlans(TOTALS_METHOD, { ...TOTALS_METHOD.options.defaults(), key_added: 'again' }, { pricing: true });
      const overHost = (passRequestMs, latencyMs = 2) => priceOfPlans(plans.map(plan => (plan.facts == null ? plan : {
        ...plan,
        facts: {
          ...plan.facts,
          cost: { ...plan.facts.cost, fetchBytes: 4e6, requests: 400, readNs: null },
          link: { latencyMs, bytesPerMs: 1e9, requestCostMs: passRequestMs ?? 0, passRequestMs, concurrency: 5 },
        },
      })));
      const machine = heldMachine();
      holdMachine({ ...machine, kernelPace: 1 });
      assert.deepEqual([(await overHost(null)).estimated, (await overHost(0.4)).estimated], [true, false], 'estimated where the host\'s pace is not known');
      assert.ok((await overHost(4)).ms > (await overHost(null)).ms, 'a host slower than its round trips is priced at its pace');
      const near = async pace => {
        holdMachine({ ...machine, kernelPace: pace });
        return (await overHost(null, 0.01)).ms;
      };
      const [unknown, stated, slow] = [await near(null), await near(1), await near(3)];
      holdMachine(machine);
      assert.equal(unknown, stated, 'as stated until the pace is known');
      assert.ok(Math.abs(slow - stated - 2 * 400 * STATED_REQUEST_MS) < 1e-6 * slow, `each request at the machine's pace: ${slow} ms for ${stated}`);
      await compute.queue.whenIdle();
      assert.equal(memoryReport().workingSet[COMPUTE_PART], undefined);
      assert.deepEqual(readerParts(), []);
      assert.equal(streamsFilling(), 0);

      // A method that reads no matrix records what it took, as before.
      const neighbors = await page.act('compute.neighbors', {});
      const { record: kept } = await page.adapter.computedClaim(neighbors.result, page.computed.statusOf(neighbors.result).code);
      assert.equal(kept.cost.ms, kept.made.ms);
    });

  }
}

/**
 * A phase held as measured at `ns` nanoseconds a count: one run of a call and of so many counts that the parts a run
 * and a call are nothing beside them (`kernelRuns`).
 */
const ranAt = ns => [[1, 1e9, ns * 1e3]];

test('a pass\'s price never says more for a share of the cells than for a larger one, by cells and by genes', async t => {
  for (const format of ['csr', 'csc']) {
    const page = await openPassPage(t, { format, n: 640 });
    const { state, n } = page;
    holdMachine({ cores: 5, gangWorkers: null, passEntryNs: 20, kernelRuns: Object.fromEntries([1, 2, 3].flatMap(workers => ['rows', 'cells'].map(phase => [`matrix-totals.${phase}@${workers}`, ranAt(5)]))) });
    let last = null;
    for (const share of [0.1, 0.25, 0.5, 1]) {
      state.categoryTransparency = Uint8Array.from({ length: n }, (_, cell) => (cell < n * share ? 1 : 0));
      const price = await page.price({ cells: 'visible' });
      assert.equal(price.cells, n * share);
      assert.ok(price.ms > 0 && price.passes === 1);
      if (last !== null) {
        for (const part of ['ms', 'peakBytes', 'downloadBytes']) assert.ok(price[part] >= last[part], `${format}, ${share * 100}% of the cells: ${part} ${price[part]} under a smaller share's ${last[part]}`);
      }
      last = price;
    }
  }
});

test('seurat_v3 on a row-major file is priced over every gene, and said to be estimated, until its gene index counts the genes that hold an entry: then over those, as measured', async t => {
  // Planted counts by cells whose last gene holds no entry: the loess fit runs over the others.
  const n = 300;
  const G = PASS_GENES.length;
  const indptr = [0];
  const indices = [];
  const data = [];
  for (let cell = 0; cell < n; cell++) {
    for (let gene = 0; gene < G - 1; gene++) {
      const counts = (cell + 3 * gene) % 5;
      if (counts === 0) continue;
      indices.push(gene);
      data.push(counts);
    }
    indptr.push(indices.length);
  }
  const X = sparse({ format: 'csr', indptr: Int32Array.from(indptr), indices: Int32Array.from(indices), data: Float32Array.from(data), shape: [n, G] });
  const page = await openCountsPage(t, { format: 'csr', X });
  // Every phase of every program measured on every gang: nothing of the price rests on a stated rate.
  const programs = await loadPrograms();
  const kernelRuns = Object.fromEntries(Object.values(programs).flatMap(program => Object.keys(program.phases).flatMap(phase => [1, 2, 3].map(workers => [`${program.id}.${phase}@${workers}`, ranAt(50)]))));
  holdMachine({ ...heldMachine(), kernelRuns, passEntryNs: 5, passIntakeNs: 1 });
  const v3 = { flavor: 'seurat_v3', key_added: 'v3' };
  const before = await page.compute.priceRun('compute.highly-variable-genes', v3);
  assert.equal(before.estimated, true, 'the genes that hold an entry are not known: the fit is priced over every gene, an estimate');
  // QC metrics' work follows no such count: as measured.
  assert.equal((await page.compute.priceRun('compute.qc-metrics', {})).estimated, false);
  const built = new Promise(resolve => {
    const off = getReadActivityLog().subscribe(activity => {
      if (activity.kind !== 'index' || activity.status !== 'done') return;
      off();
      resolve();
    });
  });
  page.client.prepareMatrix('X');
  await built;
  const after = await page.compute.priceRun('compute.highly-variable-genes', v3);
  assert.equal(after.estimated, false, 'counted by the index: as measured');
  assert.ok(after.ms < before.ms, `over the genes that hold an entry, the fit costs less: ${after.ms} ms against ${before.ms}`);
});

// ---------------------------------------------------------------------------
// PCA, and what is computed from it in the same run
// ---------------------------------------------------------------------------

for (const [transport, isolated] of [['shared', true], ['handed', false]]) {
  test(`${transport}: PCA reads the matrix once where the room holds a traversal, and its price says which way it goes: once, holding it, or on every traversal where the room is too small`, async t => {
    const page = await openCountsPage(t, { isolated });
    const { compute } = page;
    // The planted counts are one block a traversal: their slots hold PCA's traversal at no cost, and it is read once.
    const traversals = [];
    const stream = page.adapter.streamMatrix.bind(page.adapter);
    page.adapter.streamMatrix = (path, options) => {
      traversals.push(options.traversals);
      return stream(path, options);
    };
    const small = await compute.priceRun('compute.pca', {});
    assert.deepEqual([small.passes, small.matrixReads], [1 + KRYLOV_STEPS + 3, 2], 'the totals, then PCA read once');
    assert.ok(small.residentBytes > 0 && small.residentBytes < small.peakBytes);
    await page.act('compute.pca', {});
    await compute.queue.whenIdle();
    assert.deepEqual(traversals, [1, 1], 'the reader fills one traversal of each pass');
    const [pca] = inlineFromCounts(page.n);
    const named = indexOf(page.computed.value()).byKey;
    assert.deepEqual([...(await readElement(page, named.get('obsm/X_pca').result.id, 'obsm', 'X_pca')).parts.values], [...pca.elements[0].array.values], 'the values of one thread');
    assert.equal(memoryReport().workingSet[COMPUTE_PART], undefined);
    assert.equal(memoryReport().shares.analysis.heldBytes, 0, 'nothing of the run that held the matrix is kept');
    page.adapter.streamMatrix = stream;

    // A matrix of many blocks a traversal, as the reader's facts say: held where the room holds it, else read each time.
    // What an entry held costs is as stated: the passes run so far hold a few hundred, most of whose time is their blocks'.
    const measured = heldMachine();
    t.after(() => holdMachine(measured));
    holdMachine({ ...measured, heldPassNs: null });
    const facts = page.adapter.matrixPassFacts.bind(page.adapter);
    page.adapter.matrixPassFacts = async (path, options) => {
      const said = await facts(path, options);
      return withEvenMajors({ ...said, entries: 5 * SLOT_ENTRIES, entriesExact: false });
    };
    const held = await compute.priceRun('compute.pca', { key_added: 'large' });
    assert.deepEqual([held.passes, held.matrixReads], [1 + KRYLOV_STEPS + 3, 2]);
    assert.ok(held.residentBytes >= 5 * SLOT_ENTRIES, `the selected entries of a traversal, a byte each and more: ${held.residentBytes}`);
    // The least room that is expected to hold it (what the rest of the working set leaves of the allowance): one byte less
    // is too small, for PCA keeps no share of a matrix stored by cell.
    // Priced once the gang's workers have started again after the PCA run (`held` was priced as they did): what a
    // run waits for them to start is part of its time, and the prices below are compared bit for bit.
    await closesSettled();
    t.after(() => setWorkingSet('elsewhere', 0));
    // What the page may still use is `room`: the rest of the working set left as it is.
    const priceIn = room => {
      setWorkingSet('elsewhere', 0);
      const { allowanceBytes, workingSetBytes } = memoryReport();
      setWorkingSet('elsewhere', Math.max(0, allowanceBytes - workingSetBytes - room));
      return compute.priceRun('compute.pca', { key_added: 'large' });
    };
    let low = 0;
    let high = held.peakBytes;
    while (high - low > 1) {
      const middle = Math.floor((low + high) / 2);
      if ((await priceIn(middle)).fewestMatrixReads < held.passes) high = middle;
      else low = middle;
    }
    const holding = await priceIn(high);
    const tight = await priceIn(low);
    assert.equal(holding.residentBytes, held.residentBytes);
    assert.deepEqual([tight.passes, tight.matrixReads, tight.limit, tight.workers], [held.passes, held.passes, null, held.workers], 'read on every traversal, on the same workers');
    // The blocks the room has left for are held packed, and the rest is read again.
    assert.ok(tight.residentBytes > 0 && tight.words.includes(`reads the matrix ${tight.matrixReads} times, holding up to ${formatBytes(tight.residentBytes)} of it`), tight.words);
    // Each is planned beside the reader's fills: what its price says it holds at its peak is within its room.
    assert.ok(tight.peakBytes <= low, `${tight.peakBytes} bytes at its peak in ${low}`);
    assert.ok(holding.peakBytes <= high, `${holding.peakBytes} bytes at its peak, holding the matrix, in ${high}`);
    // Reading on every traversal is never priced below holding the matrix: where a traversal's work outlasts its read,
    // the two take the same time. So they are compared as priced in one state of the pool's workers, bit for bit;
    // their times less a start would differ by how the subtraction rounds.
    assert.deepEqual([tight.startMs, holding.startMs], [0, 0], 'neither waits for the workers to start');
    assert.ok(tight.ms >= holding.ms, `${tight.peakBytes} bytes in ${tight.ms} ms against ${holding.peakBytes} in ${holding.ms}`);
    assert.notEqual(tight.words, holding.words, 'its words say which way it goes');
    // Where every traversal's work outlasts its read (a slower machine, or this one loaded), the two differ by their
    // work alone: holding makes each value once, re-reading makes it in every traversal's readers. At a thousand times
    // the stated rates no read shows, and re-reading is still never priced below holding.
    const machine = heldMachine();
    t.after(() => holdMachine(machine));
    holdMachine({ ...machine, kernelRuns: {}, kernelPace: 1000 });
    const [slowHolding, slowTight] = [await priceIn(high), await priceIn(low)];
    assert.deepEqual([slowHolding.matrixReads, slowTight.matrixReads, slowTight.workers], [holding.matrixReads, tight.matrixReads, holding.workers]);
    assert.ok(slowTight.ms - slowTight.startMs > slowHolding.ms - slowHolding.startMs, `re-read in ${slowTight.ms} ms against held in ${slowHolding.ms}`);
  });
}

/**
 * PCA as it would be on a large matrix, handed over unless `isolated`, as its plans say it: no such matrix is read. Of
 * five blocks its arena is about what the matrix held is, so a worker fewer makes room to hold it. `genes`: the genes
 * selected (the fixture's unless said); `format`: how the matrix is stored. `priceIn(room, price, of)`: its price in a
 * room of as many bytes, of a matrix of `of` entries (`entries` unless said), its counts whole, `corrected` or
 * `estimated`.
 */
async function pcaOfManyCells(t, { isolated = false, blocks = 5, format = 'csr', cells = 1_000_000, genes = null, entries = blocks * SLOT_ENTRIES } = {}) {
  const page = await openCountsPage(t, { isolated, format });
  holdMachine({ ...heldMachine(), cores: 8, gangWorkers: null });
  getWorkerPool().terminate();
  t.after(() => setWorkingSet('elsewhere', 0));
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const resolved = await resolver.runPlans(methodOf('pca'), methodOf('pca').options.defaults(), { pricing: true });
  const plansOf = (held, { corrected = false, estimated = false }) => {
    const grown = facts => withEvenMajors({ ...facts, corrected, rows: cells, storedRows: cells, selected: genes ?? facts.selected, entries: held, storedEntries: held, entriesExact: false });
    return resolved.map(plan => ({
      ...plan,
      resolved: { ...plan.resolved, params: { ...plan.resolved.params, ...(estimated ? { estimated } : {}) } },
      scope: { ...plan.scope, n: cells, datasetCells: cells },
      shape: { ...plan.shape, cells, genesSelected: genes ?? plan.shape.genesSelected, expression: { ...plan.shape.expression, selected: genes ?? plan.shape.expression.selected, entries: held } },
      facts: grown(plan.facts),
      selection: { ...plan.selection, facts: grown(plan.selection.facts) },
    }));
  };
  const priceIn = (room, price = priceOfPlans, of = entries, counts = {}) => {
    setWorkingSet('elsewhere', 0);
    const { allowanceBytes, workingSetBytes } = memoryReport();
    setWorkingSet('elsewhere', Math.max(0, allowanceBytes - workingSetBytes - room));
    return price(plansOf(of, counts));
  };
  return { cells, entries, priceIn };
}

/** What a plan may take beside a matrix it holds and the run's own state: the blocks on their way to it, and those being read. */
const BLOCKS_UNDER_WAY_BYTES = 2 ** 29;

for (const [transport, isolated] of [['shared', true], ['handed', false]]) {
  for (const [stored, format] of [['by cell', 'csr'], ['by gene', 'csc']]) {
    test(`${transport}, stored ${stored}: a matrix that fits beside the run's own state is held and read once, however large the blocks it comes in`, async t => {
      for (const { cells, genes, entries } of [{ cells: 560_646, genes: 1800, entries: 310_000_000 }, { cells: 1_000_000, genes: 2000, entries: 400_000_000 }]) {
        const { priceIn } = await pcaOfManyCells(t, { isolated, format, cells, genes, entries });
        // A traversal's read outlasts its work: what is read again would show in the time.
        holdMachine({ ...heldMachine(), passEntryNs: 1000, heldPassNs: { pack: 5, again: 2 } });
        const empty = await priceIn(Number.MAX_SAFE_INTEGER, priceOfPlans, genes);
        const room = empty.peakBytes + packedMostBytes({ blocks: 1, majors: genes, entries, minors: cells }) + BLOCKS_UNDER_WAY_BYTES;
        assert.ok(room < memoryAllowanceBytes(), `${room} bytes: within what this page may use`);
        const price = await priceIn(room);
        assert.deepEqual([price.matrixReads, price.limit], [2, null], `${cells} cells x ${genes} genes in ${formatBytes(room)}, the totals and then PCA: ${price.words}`);
      }
    });
  }
}

for (const [transport, isolated] of [['shared', true], ['handed', false]]) {
  test(`${transport}, stored by gene: PCA keeps the matrix itself, in less than half of what the reader packs it in; with room for what they are expected to take and not the most, it says it may read the rest again; with room for a part it keeps that part, and reads and is priced for the rest`, async t => {
    const { entries, priceIn } = await pcaOfManyCells(t, { isolated, format: 'csc', cells: 560_646, genes: 1800, entries: 310_000_000 });
    const packed = packedMostBytes({ blocks: 1, majors: 1800, entries, minors: 560_646 });
    holdMachine({ ...heldMachine(), passEntryNs: 1000, heldPassNs: { pack: 5, again: 2 } });
    const roomy = await priceIn(Number.MAX_SAFE_INTEGER);
    assert.deepEqual([roomy.matrixReads, roomy.limit], [2, null], `the totals, then PCA: ${roomy.words}`);
    assert.ok(roomy.residentBytes > entries && roomy.residentBytes < packed / 1.5, `${roomy.residentBytes} bytes said of ${entries} entries, ${packed} packed`);
    // Counts without their ambient RNA are fractions, no two of a cell alike, and estimated counts may be: each value is kept whole.
    for (const counts of [{ corrected: true }, { estimated: true }]) {
      const fractions = await priceIn(Number.MAX_SAFE_INTEGER, priceOfPlans, entries, counts);
      assert.ok(fractions.residentBytes > 5 * entries && fractions.peakBytes === roomy.peakBytes, `${Object.keys(counts)}: ${fractions.residentBytes} bytes said of ${entries} entries that are fractions, in the room of ${roomy.peakBytes} whole counts are given`);
    }
    // Handed over, each worker's kernels run on a memory of its own: as many workers as a page may have those. On
    // shared memory the gang has one.
    const machine = heldMachine();
    holdMachine({ ...machine, cores: 256 });
    getWorkerPool().terminate();
    assert.equal((await priceIn(Number.MAX_SAFE_INTEGER)).workers, isolated ? 254 : (2 * MEMORIES_A_PAGE) / 3);
    holdMachine(machine);
    getWorkerPool().terminate();
    // What it is given is room for the most they can take, which the page may use and no more: the peak says so.
    assert.ok(roomy.peakBytes > roomy.residentBytes, `${roomy.peakBytes} bytes at the most`);
    let last = roomy;
    let unsure = 0;
    let parts = 0;
    for (const share of [0.9, 0.75, 0.6, 0.5, 0.4, 0.3, 0.2, 0.15, 0.1]) {
      const price = await priceIn(Math.ceil(roomy.peakBytes * share));
      if (price.limit !== null) break;
      assert.ok(price.ms >= last.ms && price.residentBytes <= last.residentBytes, `${share} of the room: ${price.ms} ms holding ${price.residentBytes}, against ${last.ms} holding ${last.residentBytes}`);
      if (price.matrixReads > 2 && price.residentBytes === roomy.residentBytes) {
        // What the entries take is known once they are read: all of them are expected to be kept, and may not be.
        assert.equal(price.fewestMatrixReads, 2, price.words);
        assert.match(price.words, / reads the matrix 2 to \d+ times, /);
        unsure++;
      } else if (price.matrixReads > 2) {
        assert.ok(price.ms > roomy.ms, `read again in no more time: ${price.words}`);
        parts++;
      }
      last = price;
    }
    assert.ok(unsure > 0, `no room lay between what they are expected to take and the most: ${last.words}`);
    assert.ok(parts > 0, `no room left a part to be read again: ${last.words}`);
  });
}

test('a run that fits a room fits every larger one: each plan tried is judged with what the reader holds beside that plan, on fewer workers and holding the matrix too', async t => {
  const { priceIn } = await pcaOfManyCells(t);
  const roomy = await priceIn(Number.MAX_SAFE_INTEGER);
  assert.ok(roomy.workers > 2 && roomy.residentBytes > 0, `${roomy.workers} workers, holding ${roomy.residentBytes} bytes`);
  // In no room it is planned on one worker, reading the matrix on every traversal: the least room it fits.
  const least = (await priceIn(0)).peakBytes;
  const chosen = new Set();
  const ROOMS = 80;
  for (let k = 0; k <= ROOMS; k++) {
    const room = Math.ceil(least + ((roomy.peakBytes - least) * k) / ROOMS);
    const price = await priceIn(room);
    assert.equal(price.limit, null, `${room} bytes of room: it fits ${least}`);
    assert.ok(price.peakBytes <= room, `${price.peakBytes} bytes at its peak in ${room}`);
    chosen.add(`${price.workers} workers${price.residentBytes > 0 ? ', held' : ''}`);
  }
  assert.ok(chosen.size > 3, `the rooms take plans of every kind: ${[...chosen].join('; ')}`);
});

for (const [transport, isolated] of [['shared', true], ['handed', false]]) {
  test(`${transport}: as its room shrinks, a run holds the matrix whole, then its first blocks, on fewer workers where they hold more of it and are over sooner: never in less time than with more room`, async t => {
    const { priceIn } = await pcaOfManyCells(t, { isolated, blocks: 60 });
    const machine = heldMachine();
    t.after(() => holdMachine(machine));
    // A traversal's read outlasts its work, so what is read again shows in the time.
    holdMachine({ ...machine, passEntryNs: 1000, heldPassNs: { pack: 5, again: 2 } });
    const ready = await priceIn(Number.MAX_SAFE_INTEGER);
    assert.deepEqual([ready.matrixReads, ready.bounded, ready.limit], [2, false, null], `the totals over every gene, then PCA over its own: ${ready.words}`);
    // Read "2 to 14 times", what it keeps is expected to be all of it.
    const heldAs = price => (price.residentBytes === 0 ? 'nothing' : price.fewestMatrixReads === price.passes ? 'its first blocks' : 'all of it');
    const STEPS = 14;
    const seen = [];
    let last = ready;
    for (let step = 0; step < STEPS; step++) {
      const room = step === 0 ? ready.peakBytes - 1 : Math.floor((ready.peakBytes * (STEPS - step)) / STEPS);
      const price = await priceIn(room);
      if (price.limit !== null) break;
      assert.ok(price.peakBytes <= room, `${price.words}, in ${formatBytes(room)}`);
      assert.ok(price.ms >= last.ms, `${price.words} (${price.workers} workers) against ${last.words} (${last.workers} workers), which had more room`);
      if (heldAs(price) === 'its first blocks') assert.ok(price.words.includes(`reads the matrix ${price.passes} times, holding up to ${formatBytes(price.residentBytes)} of it`), price.words);
      seen.push({ as: heldAs(price), workers: price.workers });
      last = price;
    }
    assert.equal(seen[0].as, 'all of it', 'a byte less than it takes ready for every worker');
    assert.ok(seen.some(({ as, workers }) => as === 'its first blocks' && workers < ready.workers), JSON.stringify(seen));
    // Where handing an entry over again takes longer than reading it, none is packed.
    holdMachine({ ...machine, passEntryNs: 1000, heldPassNs: { pack: 5, again: 2000 } });
    const read = await priceIn(Math.floor(ready.residentBytes / 2));
    assert.deepEqual([read.matrixReads, read.residentBytes, read.bounded], [read.passes, 0, false], read.words);
  });
}

test('a price hands the page\'s thread back between the plans it tries: one gang\'s where the room holds all of it, the gangs a tight room leaves, and the sizes it looks for an offer of fewer cells at, which costs less than the run', async t => {
  const { cells, priceIn } = await pcaOfManyCells(t);
  const roomy = await priceIn(Number.MAX_SAFE_INTEGER);
  const least = (await priceIn(0)).peakBytes;
  /** `work`, and how often it handed the thread back, every slice spent at once (a clock that runs a second a look). */
  const handedBack = async work => {
    let clock = performance.now();
    const now = t.mock.method(performance, 'now', () => (clock += 1000));
    const turns = t.mock.method(globalThis, 'setImmediate');
    try {
      return { price: await work(), turns: turns.mock.callCount() };
    } finally {
      now.mock.restore();
      turns.mock.restore();
    }
  };
  // With room for all it may hold, one gang is planned, once; with a byte less, others are looked at.
  const [whole, short] = [await handedBack(() => priceIn(roomy.peakBytes)), await handedBack(() => priceIn(roomy.peakBytes - 1))];
  assert.ok(whole.turns * 2 < short.turns, `${whole.turns} turns with room for all of it, ${short.turns} with a byte less`);
  const tight = await handedBack(() => priceIn(least));
  assert.equal(tight.price.workers, 1);
  assert.ok(tight.turns >= roomy.workers, `${tight.turns} turns, with ${roomy.workers} gangs tried`);
  const offered = await handedBack(() => priceIn(Math.floor(least / 2), priceWithOffer));
  const { limit, smaller, ms } = offered.price;
  assert.equal(limit?.what, 'memory');
  assert.ok(smaller.cells > 0 && smaller.cells < cells && smaller.peakBytes <= least / 2 && smaller.ms < ms, `${JSON.stringify(smaller)} of ${cells} cells in ${ms} ms`);
  assert.ok(offered.turns >= Math.floor(Math.log2(cells)), `${offered.turns} turns, a size halved each time`);
});

test('a run whose second part is sized by what its first finds is priced as a ceiling: at every room, no selection of genes the run may open on holds more, reads more or fewer than said or is priced longer; and a share of the cells, run and priced again, holds no more on no more workers than every cell at its selection', async t => {
  const page = await openComputePage(t, { isolated: false, dataset: { n: 300, X: plantedCounts(300, 'csr').X, genes: [...PASS_GENES], latent: false, labels: true } });
  loadFieldsOf(t, page);
  holdMachine({ ...heldMachine(), cores: 8, gangWorkers: null });
  getWorkerPool().terminate();
  t.after(() => setWorkingSet('elsewhere', 0));
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  // As many samples and genes as a real dataset's: what a worker holds then follows from the genes each sample keeps.
  const [cells, genes, samples] = [50_000, 20_000, 25];
  const asked = await resolver.runPlans(methodOf('scrublet'), { ...methodOf('scrublet').options.defaults(), batch_key: 'cell_type' }, { pricing: true });
  /** The run on `n` of the dataset's cells, each sample its share of them, as the result `id` (the asked one's: undefined). */
  const plansOf = (n, id = undefined) => asked.map(plan => {
    const [entries, everyEntries] = [Math.round((5 * SLOT_ENTRIES * n) / cells), 5 * SLOT_ENTRIES];
    return {
      ...plan,
      ...(id === undefined ? {} : { id }),
      scope: { ...plan.scope, n, datasetCells: cells },
      shape: { ...plan.shape, cells: n, labelings: { samples: { ...plan.shape.labelings.samples, categories: samples } }, sized: { cells: new Array(samples).fill(n / samples) }, expression: { ...plan.shape.expression, genes, selected: genes, entries } },
      facts: withEvenMajors({ ...plan.facts, rows: n, storedRows: n, entries, storedEntries: entries, entriesExact: false, geneCount: genes, selected: genes }, { rows: cells, entries: everyEntries }),
    };
  });
  const plans = plansOf(cells);
  /** What the first part of a run on `n` cells reads into the page once each sample kept the same `kept` genes. */
  const readOf = (n, kept) => ({
    cells: new Int32Array(samples).fill(n / samples), selected: new Int32Array(samples).fill(kept), kept: Int32Array.from({ length: n }, (_, cell) => cell % samples),
    positions: Int32Array.from({ length: kept }, (_, at) => at), member: Int32Array.from({ length: kept * samples }, (_, at) => Math.floor(at / samples)),
  });
  /**
   * The second part of the run of `of` as the run opens it once its first part read `read` (`run.js` `openSecondPart`),
   * and its plan in the room there is now.
   */
  const madeOf = (of, read) => {
    const chain = chainOf(of);
    const [doublets] = chain.methods;
    const outputs = step => Object.fromEntries(Object.entries(doublets.reads).filter(([name, from]) => from.step === step && name in read).map(([name, from]) => [from.output, read[name]]));
    const part = secondPartOf(chain, 0, wholeOf(of), { length: from => outputs(from.step)[from.output]?.length ?? 0, outputsOf: outputs });
    const beside = fillsOf(of)(doublets.part);
    return { plans: of, planned: () => priceChain(part.steps, { beside, ...part.bound }) };
  };
  /** The second part as the run on every cell opens it once each sample kept the same `kept` genes. */
  const opened = kept => madeOf(plansOf(cells, `every cell, ${kept} genes`), readOf(cells, kept)).planned();
  const roomOf = room => {
    setWorkingSet('elsewhere', 0);
    const { allowanceBytes, workingSetBytes } = memoryReport();
    setWorkingSet('elsewhere', Math.max(0, allowanceBytes - workingSetBytes - room));
  };
  roomOf(0);
  const least = (await priceOfPlans(plans)).peakBytes;
  // Over a host no pass has measured, a time said as a ceiling is of the most a request takes.
  const overHost = async passRequestMs => (await priceOfPlans(plans.map(plan => ({
    ...plan,
    facts: { ...plan.facts, cost: { ...plan.facts.cost, fetchBytes: 4e6, requests: 40_000, readNs: null }, link: { latencyMs: 0.01, bytesPerMs: 1e9, requestCostMs: passRequestMs ?? 0, passRequestMs, concurrency: 5 } },
  })))).ms;
  assert.equal(await overHost(null), await overHost(STATED_REQUEST_MOST_MS), 'each of its requests, at the most one takes');
  const workers = new Set();
  const ends = new Set();
  for (let k = 0; k <= 12; k++) {
    const room = Math.ceil(least * (1 + k / 2));
    roomOf(room);
    const price = await priceOfPlans(plans);
    assert.equal(price.upTo, true);
    assert.equal(price.limit, null, `${room} bytes of room: it fits ${least}`);
    assert.ok(price.peakBytes <= room);
    // Said as the fewest reads a run of it makes to the most, where the room may let the run hold what it reads.
    const said = price.fewestMatrixReads < price.matrixReads ? `reads the matrix ${price.fewestMatrixReads} to ${price.matrixReads} times` : `reads the matrix ${price.matrixReads} times`;
    assert.ok(price.words.includes(said), `${room} bytes of room: ${price.words}`);
    // What the run's first part reads here, before it opens its second on a selection.
    const firstReads = priceChain(openingSteps(chainOf(plans))).steps.reduce((sum, step) => sum + step.reads, 0);
    for (const share of [0.01, 0.1, 0.3, 0.6, 1]) {
      const run = opened(share * genes);
      workers.add(run.workers);
      const reads = run.steps.reduce((sum, step) => sum + step.reads, 0);
      const what = `${share * genes} genes kept, on ${run.workers} workers in ${room} bytes`;
      assert.ok(run.peakBytes <= price.peakBytes, `${what}: holds ${run.peakBytes}, priced up to ${price.peakBytes}`);
      assert.ok(run.ms <= price.ms, `${what}: ${run.ms} ms, priced up to ${price.ms}`);
      assert.ok(reads <= price.matrixReads, `${what}: reads the matrix ${reads} times, priced up to ${price.matrixReads}`);
      const runReads = firstReads + reads;
      assert.ok(runReads >= price.fewestMatrixReads && runReads <= price.matrixReads, `${what}: the run reads the matrix ${runReads} times, said ${said}`);
      ends.add(runReads === price.fewestMatrixReads ? 'fewest' : runReads === price.matrixReads ? 'most' : 'between');
    }
  }
  assert.ok(workers.size > 3, `the selections open on gangs of ${[...workers].join(', ')}`);
  assert.ok(ends.has('fewest') && ends.has('most'), `the runs read the fewest and the most said: ${[...ends].join(', ')}`);

  // A share of the cells, its samples each that share of theirs, run and then priced again at what its run made: at
  // every room, its second part holds no more, on no more workers, than every cell's at the same selection.
  roomOf(Infinity);
  for (const kept of [0.01, 0.3].map(share => share * genes)) {
    const every = madeOf(plansOf(cells, `every cell again, ${kept} genes`), readOf(cells, kept));
    const top = every.planned().peakBytes;
    const shares = [0.25, 0.5, 0.75].map(share => {
      const n = Math.round((cells * share) / samples) * samples;
      return { n, ...madeOf(plansOf(n, `${n} cells, ${kept} genes`), readOf(n, kept)) };
    });
    for (let k = 1; k <= 24; k += 2) {
      const room = Math.ceil((top * k) / 12);
      roomOf(room);
      const whole = every.planned();
      const wholeAgain = await priceOfPlans(every.plans);
      for (const share of shares) {
        const what = `${share.n} of ${cells} cells, ${kept} genes kept, in ${room} bytes`;
        const run = share.planned();
        assert.ok(run.workers <= whole.workers && run.peakBytes <= whole.peakBytes, `${what}: run on ${run.workers} workers holding ${run.peakBytes}, every cell on ${whole.workers} holding ${whole.peakBytes}`);
        const again = await priceOfPlans(share.plans);
        assert.equal(again.upTo, false, `${what}: priced again at what its run made`);
        assert.ok(again.workers <= wholeAgain.workers && again.peakBytes <= wholeAgain.peakBytes, `${what}: priced again on ${again.workers} workers holding ${again.peakBytes}, every cell on ${wholeAgain.workers} holding ${wholeAgain.peakBytes}`);
      }
    }
  }
});

test('a run whose second part is sized by what its first finds is priced again at what its run found: the same result up to no more; another seed up to the most again', async t => {
  const page = await openComputePage(t, { isolated: false, dataset: { n: 300, X: plantedCounts(300, 'csr').X, genes: [...PASS_GENES], latent: false, labels: true } });
  const asked = { batch_key: false };
  const first = await page.compute.priceRun('compute.scrublet', asked);
  assert.deepEqual([first.upTo, first.usualMs, first.mostWhy], [true, null, 'how many genes each sample selects shows only as it runs'], 'a first run is priced up to the most its selection can be');
  let held = 0;
  const stop = onMemoryChange(() => { held = Math.max(held, memoryReport().workingSet[COMPUTE_PART] ?? 0); });
  const ran = await page.act('compute.scrublet', asked);
  await page.compute.queue.whenIdle();
  stop();
  assert.ok(held > 0 && held <= first.peakBytes, `the run held ${held} bytes, priced up to ${first.peakBytes}`);
  assert.equal((await page.compute.priceRun('compute.scrublet', { ...asked, random_state: 1 })).upTo, true, 'another seed is another result');
  // The same recipe, its result gone from the page and the browser, is computed again, and finds the same genes.
  await removeForGood(page, ran);
  const again = await page.compute.priceRun('compute.scrublet', asked);
  assert.deepEqual(again.steps.map(step => [step.method, step.reuse]), [['scrublet', false]]);
  assert.deepEqual([again.upTo, again.mostWhy], [false, null]);
  assert.ok(again.peakBytes >= held && again.peakBytes <= first.peakBytes, `${again.peakBytes} bytes, the run held ${held}, first priced up to ${first.peakBytes}`);
});

for (const [transport, isolated] of [['shared', true], ['handed', false]]) {
  test(`${transport}: a run whose steps read one matrix, in two parts, reads it once and holds it until its last: the values of reading it each time; its price says so; however it ends, nothing is held`, async t => {
    const page = await openComputePage(t, { isolated, dataset: { n: 300, X: plantedCounts(300, 'csr').X, genes: [...PASS_GENES], latent: false } });
    const machine = heldMachine();
    t.after(() => holdMachine(machine));
    const asked = { batch_key: false };
    const heldNow = () => countedNow().parts.filter(([part]) => part.startsWith('compute held')).reduce((sum, [, bytes]) => sum + bytes, 0);
    const stream = page.adapter.streamMatrix.bind(page.adapter);
    /** Run doublets, and what each fill of the matrix read, handed over again and left held. */
    const run = async () => {
      const fills = [];
      page.adapter.streamMatrix = async (path, options) => {
        const before = heldNow();
        const filled = await stream(path, options);
        fills.push({ read: filled.entries, again: filled.again.entries, before, bytes: filled.heldBytes, most: options.hold?.bytes ?? 0 });
        return filled;
      };
      const price = await page.compute.priceRun('compute.scrublet', asked);
      const ran = await page.act('compute.scrublet', asked);
      await page.compute.queue.whenIdle();
      assert.equal(heldNow(), 0, 'nothing is held once the run ended');
      const { parts } = await readElement(page, ran.result, 'obs', 'doublet_score');
      const values = [...parts.values];
      const again = async () => {
        await removeForGood(page, ran);
        return page.compute.priceRun('compute.scrublet', asked);
      };
      return { fills, price, values, again };
    };
    // Where reading again takes no longer than unpacking what is held, the matrix is read by every step.
    holdMachine({ ...machine, heldPassNs: { pack: 1e6, again: 1e6 } });
    const each = await run();
    assert.ok(each.fills.length > 2 && each.fills.every(({ read, again, bytes }) => read > 0 && again === 0 && bytes === 0), JSON.stringify(each.fills));
    assert.deepEqual([each.price.matrixReads, each.price.residentBytes > 0], [each.fills.length, true], each.price.words);
    await each.again();

    holdMachine({ ...machine, heldPassNs: { pack: 0.01, again: 0.01 } });
    const once = await run();
    const [first, ...later] = once.fills;
    assert.equal(later.length, each.fills.length - 1);
    assert.ok(first.read > 0 && first.before === 0 && first.bytes > 0 && first.bytes <= first.most, JSON.stringify(first));
    assert.ok(later.every(({ read, again, before }) => read === 0 && again >= first.read && before === first.bytes), `every later step reads what is held: ${JSON.stringify(later)}`);
    assert.deepEqual(once.values, each.values, 'the same scores');
    assert.equal(once.price.matrixReads, 1);
    assert.ok(once.price.words.includes(`reads the matrix once, holding up to ${formatBytes(once.price.residentBytes)}`), once.price.words);
    // Priced again, at what it took.
    const again = await once.again();
    assert.ok(again.residentBytes < once.price.residentBytes && again.words.includes(`reads the matrix once, holding ${formatBytes(again.residentBytes)}`), again.words);

    // Stopped, or failed, in a later step.
    for (const how of ['stopped', 'failed']) {
      let fills = 0;
      let held = 0;
      const stop = new AbortController();
      page.adapter.streamMatrix = async (path, options) => {
        fills++;
        if (fills < 2) return stream(path, options);
        held = heldNow();
        if (how === 'failed') throw new Error('the disk is gone');
        stop.abort();
        return stream(path, options);
      };
      await assert.rejects(page.act('compute.scrublet', asked, { signal: stop.signal }));
      await page.compute.queue.whenIdle();
      await until(() => heldNow() === 0, `nothing held once the run ${how}`);
      assert.ok(held > 0, `${how} while the matrix was held`);
    }
    page.adapter.streamMatrix = stream;
  });
}

test('a run\'s chain stops before a plan whose pass reads a gene selection an earlier plan of it makes, and what follows is fed from there on', () => {
  const pass = { streams: { X: { matrix: 'matrix', order: 'scopeRow', genes: 'mask' } } };
  const reader = { id: 'reads', inputs: [{ role: 'matrix', kind: 'expression' }, { role: 'mask', kind: 'genes' }], kernel: { chain: () => ({ steps: [pass] }) } };
  const plain = { id: 'plain', inputs: [], kernel: { chain: () => ({ steps: [{}] }) } };
  const plan = (method, feeds = {}, inputs = {}) => ({ method, feeds, inputs, resolved: {}, shape: {}, facts: method === reader ? {} : null });
  const plans = [plan(plain), plan(reader, { mask: { method: 0, output: 'selection' } }), plan(plain, { rep: { method: 1, output: 'latent' }, graph: { method: 0, output: 'x' } })];
  const { now, later } = chainSplit(plans);
  assert.deepEqual(now, plans.slice(0, 1));
  assert.deepEqual(later.map(each => each.feeds), [{}, { rep: { method: 0, output: 'latent' } }], 'the selection is read from the store; the latent is fed in the later chain');
  // A selection stored already, or one the first plan of the chain reads: one chain.
  assert.deepEqual(chainSplit([plan(reader), plan(plain, { rep: { method: 0, output: 'latent' } })]).later, []);
  // A library file sizes the chain that reads it: one this browser does not hold yet waits for a chain of its own.
  const asks = laid => plan(plain, { clusters: { method: 0, output: 'labels' } }, { model: { laid } });
  assert.deepEqual([chainSplit([plan(plain), asks(null)]), chainSplit([plan(plain), asks({})]), chainSplit([asks(null)])].map(({ now, later }) => [now.length, later.length]), [[1, 1], [2, 0], [1, 0]]);
  // Two plans that read stored what an earlier plan makes: each is sized by it only at its own turn, so the second
  // joins no chain of the first's, though what they read is no feed of the later chain.
  const besides = plan(plain, { graph: { method: 0, output: 'x', stored: true } });
  const waiting = chainSplit([plan(plain), besides, plan(plain, { graph: { method: 0, output: 'x', stored: true }, map: { method: 1, output: 'map' } })]);
  assert.deepEqual([waiting.now.length, waiting.later.map(each => each.feeds)], [1, [{}, { map: { method: 0, output: 'map' } }]]);
  const next = chainSplit(waiting.later);
  assert.deepEqual([next.now.length, next.later.length, chainSplit(next.later).later.length], [1, 1, 0]);
  // The plans that compute, as a forecast, a making and a price take them: a plan found made before two that compute,
  // the second fed by the first, links the first by its place among them; a feed from the one left out is read stored.
  const found = { ...plan(plain), reuse: true };
  const computing = computingPlans([found, plan(plain, { rep: { method: 0, output: 'x' } }), plan(reader, { mask: { method: 1, output: 'selection' }, rep: { method: 0, output: 'x' } })], each => each.reuse !== true);
  assert.deepEqual(computing.at, [1, 2]);
  assert.deepEqual(computing.plans.map(each => each.feeds), [{}, { mask: { method: 0, output: 'selection' } }]);
});

test('a pass over a gene selection an earlier plan of the run makes is priced over the genes it marks at most, of a gene-major matrix whose genes holding an entry outnumber them', async t => {
  // Every gene holds an entry, and there are more of them than the gene selection PCA makes first marks.
  const n = 40;
  const G = USUAL_GENES + 100;
  const indptr = [0];
  const indices = [];
  const data = [];
  for (let gene = 0; gene < G; gene++) {
    for (let cell = gene % 3; cell < n; cell += 3) {
      indices.push(cell);
      data.push(1 + ((cell + gene) % 4));
    }
    indptr.push(indices.length);
  }
  const X = sparse({ format: 'csc', indptr: Int32Array.from(indptr), indices: Int32Array.from(indices), data: Float32Array.from(data), shape: [n, G] });
  const page = await openComputePage(t, { dataset: { n, X, genes: Array.from({ length: G }, (_, gene) => `GENE${gene}`) } });
  const price = await page.compute.priceRun('compute.pca', {});
  assert.deepEqual(price.steps.map(step => [step.method, step.why]), [['highly-variable-genes', 'needs'], ['pca', 'asked']]);
  assert.ok(price.ms > 0, `priced: ${price.ms} ms`);
});

test('a latent a step of the run makes is read through a copy by neighbors, which permute it, and by a UMAP that reads fewer of its columns', () => {
  const neighbors = methodOf('neighbors');
  const umap = methodOf('umap');
  const shape = { cells: 800, width: 10 };
  for (const [method, options, fed, copied] of [
    [neighbors, {}, null, false], [neighbors, {}, 10, true], [neighbors, { n_pcs: 4 }, 10, true],
    [umap, {}, null, false], [umap, {}, 10, false], [umap, {}, 16, true],
  ]) {
    const resolved = method.kernel.resolve({ ...method.options.defaults(), ...options }, shape);
    const { steps } = method.kernel.chain(resolved, shape, fed === null ? {} : { rep: { width: fed } });
    const what = `${method.id} ${JSON.stringify(options)}, fed ${fed}`;
    assert.equal(steps[0].program.id === 'latent-columns', copied, what);
    if (copied) assert.deepEqual([steps[0].params, steps[0].inputLengths], [{ width: fed, columns: resolved.params.dimensions }, { from: shape.cells * fed }], what);
  }
});

test('a latent space stored under a name no rule recognizes is the other way where Automatic plans PCA: the price, the line and compute.price offer it, and named it is read with nothing made first', async t => {
  const n = 120;
  const page = await openComputePage(t, { dataset: { n, X: plantedCounts(n, 'csr').X, genes: [...PASS_GENES], latent: 'X_custom' } });
  const chain = ['highly-variable-genes', 'pca'];
  const offered = { method: 'neighbors', option: 'use_rep', keys: ['X_custom'], instead: chain };
  const automatic = await page.compute.priceRun('compute.neighbors', {});
  assert.deepEqual(automatic.steps.map(step => [step.method, step.why]), [['highly-variable-genes', 'needs'], ['pca', 'needs'], ['neighbors', 'asked']]);
  // The embedding the file also stores (two columns) is never a latent space, so it is not offered.
  assert.deepEqual(automatic.passedOver, [offered]);
  // The form's line says the other way in words of a known length; its (i) and the price's words name the array.
  assert.equal(priceLine(automatic), 'First PCA, or a latent space');
  assert.ok(!priceLine(automatic).includes('X_custom'));
  // With nothing passed over, the same two steps are counted: two titles beside the time do not fit the sidebar.
  assert.match(priceLine({ ...automatic, passedOver: [] }), /^First 2 steps · /);
  assert.ok(automatic.words.includes('X_custom'), automatic.words);
  const answered = await page.act('compute.price', { method: 'neighbors' });
  assert.deepEqual(answered.passed_over, [{ method: 'neighbors', option: 'use_rep', keys: ['X_custom'], instead_of: chain }]);

  // Named, it is what the run reads, and nothing is made first.
  const named = await page.compute.priceRun('compute.neighbors', { use_rep: 'X_custom' });
  assert.deepEqual(named.steps.map(step => [step.method, step.why]), [['neighbors', 'asked']]);
  assert.deepEqual(named.passedOver, []);
  assert.deepEqual((await page.act('compute.price', { method: 'neighbors', options: [{ option: 'use_rep', value: 'X_custom' }] })).passed_over, []);

  // From a method that reads the graph, the option is the neighbors': the chain is counted, and the offer kept.
  const leiden = await page.compute.priceRun('compute.leiden', {});
  assert.deepEqual(leiden.steps.map(step => step.method), [...chain, 'neighbors', 'leiden']);
  assert.deepEqual(leiden.passedOver, [offered]);
  assert.match(priceLine(leiden), /^First 3 steps · /);

  // A UMAP of a stored graph that names no latent space it holds is refused, naming the array it could not take.
  const graphed = await openComputePage(t, { dataset: { n, graph: true, latent: 'X_custom' } });
  await assert.rejects(graphed.compute.priceRun('compute.umap', {}), { code: 'compute-no-graph-latent' });
});

test('a pseudotime is any numeric field of the cells; Automatic reads the newest computed one named like a pseudotime, else the file\'s best named', () => {
  const field = (key, kind = 'continuous', extra = {}) => ({ key, kind, ...extra });
  const state = {
    obsData: {
      fields: [
        field('n_genes'), field('latent_time'), field('clusters', 'category'), field('my_pseudotime', 'continuous', { _isUserDefined: true }),
        field('velocity_pseudotime'), field('dpt_pseudotime'), field('dpt_pseudotime_2'), field('total_counts'), field('shown', 'continuous', { _originalKey: 'palantir_pseudotime' }),
      ],
    },
  };
  const result = (id, keys) => ({ id, method: 'm', elements: keys.map(key => ({ slot: 'obs', key, modality: null })) });
  const none = { results: [], inputs: {} };
  // Every numeric field of the file, of computations and of the person's own, by the name a computation names it by.
  assert.deepEqual(pseudotimeCandidates(state, none).map(({ key }) => key),
    ['n_genes', 'latent_time', 'my_pseudotime', 'velocity_pseudotime', 'dpt_pseudotime', 'dpt_pseudotime_2', 'total_counts', 'palantir_pseudotime']);
  // Each as the page calls it, which is what a list says.
  assert.deepEqual(pseudotimeCandidates(state, none).filter(({ key, shown }) => key !== shown).map(({ key, shown }) => [key, shown]), [['palantir_pseudotime', 'shown']]);
  // Nothing computed: the best named of the file's and the person's own (Palantir's before scanpy's before scVelo's).
  assert.equal(automaticPseudotimeKey(state, none), 'palantir_pseudotime');
  // Computed: the newest result that made a field named like a pseudotime, whatever the file holds; QC numbers are none.
  const computed = { results: [result('a', ['dpt_pseudotime']), result('b', ['dpt_pseudotime_2']), result('c', ['total_counts'])], inputs: {} };
  assert.deepEqual(pseudotimeCandidates(state, computed).filter(({ result: id }) => id !== null).map(({ key, result: id }) => [key, id]),
    [['dpt_pseudotime', 'a'], ['dpt_pseudotime_2', 'b'], ['total_counts', 'c']]);
  assert.equal(automaticPseudotimeKey(state, computed), 'dpt_pseudotime_2');
  // A file and computations with no field named like one: none (it is never made first).
  assert.equal(automaticPseudotimeKey({ obsData: { fields: [field('n_genes')] } }, none), null);
  assert.equal(automaticPseudotimeKey({ obsData: null }, none), null);
  // An obsm column is a candidate, read when named, and never Automatic's (a pseudotime is an obs column), even named like one.
  const columned = { obsData: { fields: [field('n_genes'), field('X_pseudotime[0]', 'continuous', { obsm: { key: 'X_pseudotime', column: 0 } })] } };
  assert.deepEqual(pseudotimeCandidates(columned, none).map(({ key, obsm }) => [key, obsm]), [['n_genes', null], ['X_pseudotime[0]', 'X_pseudotime']]);
  assert.equal(automaticPseudotimeKey(columned, none), null);
  const element = { results: [{ id: 'e', method: 'm', elements: [{ slot: 'obsm', key: 'X_pseudotime', modality: null }] }], inputs: {} };
  assert.deepEqual(pseudotimeCandidates(columned, element).map(({ result: id }) => id), [null, 'e']);
  assert.equal(automaticPseudotimeKey(columned, element), null);
});

test('an embedding left to Automatic is the one the view shows, and for sections laid side by side the one they are of, while the dataset holds it', () => {
  const shows = (keys, key) => ({
    getVectorFieldKeys: () => new Map(),
    getMappingCandidates: () => ({ obsm: keys.map(each => ({ key: each, storage: 'dense', shape: [4, 2], usable: true })) }),
    getActiveViewId: () => 'live',
    getViewEmbeddingRef: () => ({ key, columns: [0, 1] }),
    getDataMapping: () => null,
  });
  const read = (state, automatic) => automaticEmbedding(state, automatic).key;
  const laid = ['X_umap', 'spatial', 'spatial_sections', 'spatial_sections_2'];
  for (const [key, before] of [['X_umap', 'X_umap'], ['spatial', 'spatial'], ['spatial_sections', 'spatial'], ['spatial_sections_2', 'spatial']]) {
    assert.deepEqual([read(shows(laid, key)), read(shows(laid, key), { beforeSections: true })], [key, before]);
  }
  assert.equal(read(shows(['X_umap', 'spatial_sections'], 'spatial_sections'), { beforeSections: true }), 'spatial_sections');

  // Of the tissues alone: the one the view shows, before its sections were laid; else the first; never another embedding.
  const tissues = marked => ({ getTissueArray: key => ({ tissue: marked.includes(key) }) });
  const tissue = (keys, key, marked = keys.filter(each => each.startsWith('spatial'))) => automaticEmbedding({ ...shows(keys, key), ...tissues(marked) }, { tissue: true })?.key ?? null;
  assert.deepEqual([tissue(laid, 'spatial_sections'), tissue(laid, 'X_umap'), tissue(['X_umap'], 'X_umap'), tissue(['X_umap', 'places'], 'X_umap', ['places'])], ['spatial', 'spatial', null, 'places']);
});

test('the sections of a tissue left to Automatic are those the newest result was made in, else the field named like one, counted within the donors where its names repeat', () => {
  const sections = { automatic: 'section' };
  const within = { automatic: { withinSectionsOf: 'section_key' } };
  const page = keys => ({ obsData: { fields: Object.entries(keys).map(([key, categories]) => ({ key, kind: 'category', categories: Array.from({ length: categories }, (_, at) => `${at}`) })) } });
  const read = (state, record = {}, results = []) => [sections, within].map(({ automatic }) => automaticLabelingKey(state, automatic, { computed: { results, inputs: {} }, record }));
  const brain = page({ cell_type: 9, donor_id: 12, slice: 3 });
  assert.deepEqual(read(brain), ['slice', 'donor_id'], 'slices are numbered in each donor');
  assert.deepEqual(read(page({ cell_type: 9, donor_id: 12 })), ['donor_id', null], 'a sample is its own section');
  assert.deepEqual(read(page({ cell_type: 9, slice: 1 })), [null, null], 'one section');
  assert.deepEqual(read(page({ cell_type: 9 })), [null, null]);
  // Of the sections a person named: what those are counted within; and none of none.
  assert.deepEqual(read(brain, { section_key: 'donor_id' })[1], null);
  assert.deepEqual(read(brain, { section_key: false })[1], null);
  // A result made in other sections, or in one, says which the next reads.
  const made = params => ({ method: 'tissue-neighbors', recipe: { params, inputs: [] }, asked: { params }, elements: [] });
  assert.deepEqual(read(brain, {}, [made({ section_key: 'donor_id', within_key: null })]), ['donor_id', null]);
  assert.deepEqual(read(brain, {}, [made({ section_key: 'donor_id', within_key: null }), made({ section_key: false, within_key: null })]), [null, null]);
  assert.deepEqual(read(brain, {}, [made({ section_key: 'gone', within_key: null })]), ['slice', 'donor_id'], 'a field the data no longer has names no section');
});

test('the graph of a tissue left to Automatic is the newest computed of the same cells and sections, else the one squidpy left in the file, never one of other sections or of which cells are alike', () => {
  const page = {
    obsData: { fields: [{ key: 'slice', kind: 'category', categories: ['a', 'b'] }, { key: 'donor_id', kind: 'category', categories: ['x', 'y'] }] },
    getMappingCandidates: () => ({ obsp: ['connectivities', 'spatial_connectivities', 'one_connectivities', 'two_connectivities'].map(key => ({ key })) }),
    getDataMapping: () => null,
    getFilteredCount: () => ({ shown, total: 10 }),
  };
  let shown = 10;
  const made = (key, params, asked = {}) => ({
    id: key, method: 'tissue-neighbors', recipe: { params: { within_key: null, ...params }, inputs: [], keys: { connectivities: key } }, asked: { params: { cells: 'all', ...params, ...asked } }, elements: [{ slot: 'obsp', key }],
  });
  const read = (results, params = {}) => automaticTissueGraph(page, { results, inputs: {} }, { cells: AUTOMATIC_CELLS, section_key: 'slice', within_key: false, ...params });
  assert.equal(read([]), 'spatial_connectivities', 'the file\'s');
  const [one, two] = [made('one_connectivities', { section_key: 'slice' }), made('two_connectivities', { section_key: 'slice' })];
  assert.equal(read([one, two]), 'two_connectivities', 'the newest');
  assert.equal(read([one, two], { section_key: null, within_key: null }), 'two_connectivities', 'the sections the newest result was made in');
  assert.equal(read([one, made('two_connectivities', { section_key: false })]), 'one_connectivities', 'of the same sections');
  assert.equal(read([one, made('two_connectivities', { section_key: false })], { section_key: false }), 'two_connectivities');
  assert.equal(read([one], { section_key: 'donor_id' }), 'spatial_connectivities');
  assert.equal(read([one, made('two_connectivities', { section_key: 'slice' }, { cells: { field: 'donor_id', categories: ['x'] } })]), 'one_connectivities', 'of the same cells');
  // Left to Automatic, the cells are the ones the view shows while it hides some: a graph of every cell is another's.
  shown = 6;
  assert.equal(read([one, made('two_connectivities', { section_key: 'slice' }, { cells: 'visible' })]), 'two_connectivities');
  assert.equal(read([one]), 'spatial_connectivities');
  assert.equal(read([one], { cells: 'all' }), 'one_connectivities');
  shown = 10;
  // squidpy's name written by a run of other sections is no file's: the graph is made first.
  assert.equal(read([made('spatial_connectivities', { section_key: false })]), null);
});

test('on a dataset with no categorical field, the form of every method whose run cannot go without a labeling says what it needs first, and every other is priced', async t => {
  // Genes enough for every method's defaults: what is missing here is a labeling alone.
  const genes = Array.from({ length: 16 }, (_, gene) => `g${gene}`);
  const page = await openComputePage(t, { dataset: { categorical: false, graph: true, X: plantedCounts(480, 'csr', 1, genes).X, genes } });
  // The form's Automatic reads what the page finds: no labeling here, the view's embedding.
  const context = {
    labelingChoices: entry => ({ reads: automaticLabelingKey(page.state, entry.automatic) }),
    embeddingChoices: entry => ({ reads: automaticEmbedding(page.state, entry.automatic)?.key ?? null }),
    arrayChoices: () => ({ reads: null }),
    controlChoice: () => ({ reads: null }),
  };
  const refused = [];
  const needs = [];
  for (const method of RESULT_METHODS.filter(each => each.inputs.some(input => input.kind === 'labeling' || (input.kind === 'labelings' && input.source === 'open')))) {
    const record = method.options.defaults();
    const needed = neededOption(method, record, context);
    if (needed !== null) needs.push([method.id, needed.option]);
    try {
      await page.compute.priceRun(method.action, record);
    } catch (error) {
      assert.ok(error instanceof ActionRefused, `${method.id}: ${error}`);
      refused.push(method.id);
    }
  }
  assert.deepEqual(needs.map(([id]) => id), refused, 'needed on the form exactly where the run is refused');
  // Label purity judges a labeling's categories: with none to find, it needs one named, as a required labeling does.
  assert.deepEqual(needs.find(([id]) => id === 'label-purity'), ['label-purity', 'labels']);
  assert.deepEqual(needs.find(([id]) => id === 'label-propagation'), ['label-propagation', 'labels']);
  assert.equal(neededOption(methodOf('label-purity'), methodOf('label-purity').options.defaults(), { labelingChoices: () => ({ reads: 'leiden' }) }), null, 'a clustering found needs nothing');
  // A graph of a tissue is made first of a tissue: with none in the data, its option needs one; with a graph there, nothing.
  const tissue = methodOf('spatial-genes');
  assert.deepEqual(needs.find(([id]) => id === 'spatial-genes'), ['spatial-genes', 'graph']);
  assert.equal(neededOption(tissue, tissue.options.defaults(), context).line, 'Needs a tissue');
  assert.equal(neededOption(tissue, tissue.options.defaults(), { ...context, arrayChoices: () => ({ reads: 'spatial_connectivities' }) }), null);
  // Said with where one is named: the option's label.
  const purity = neededOption(methodOf('label-purity'), methodOf('label-purity').options.defaults(), context);
  assert.ok(purity.sentence.includes(methodOf('label-purity').options.entry(purity.option).label), purity.sentence);
});

test('a form needs a root before a price is asked, then a pseudotime where the data holds none; the (i) names the root and the terminal states', () => {
  const method = defineExample(EXAMPLE_SPEC);
  const record = { ...method.options.defaults() };
  const holds = reads => ({ pseudotimeChoices: () => ({ reads }) });
  const needed = neededOption(method, record, holds(null));
  assert.equal(needed.option, 'root');
  assert.equal(needed.sentence, `${method.options.refuse('root', null, record)}.`);
  const rooted = { ...record, root: { field: 'clusters', category: 'Ductal', cell: null } };
  assert.equal(neededOption(method, rooted, holds(null)).option, 'pseudotime');
  // A gene list a person must name (a score's): none, or one with no gene yet, is needed, said as its refusal says it.
  const scores = methodOf('score-genes');
  for (const list of [null, { name: 'Gene list', genes: [] }]) {
    const asked = { ...scores.options.defaults(), gene_list: list };
    const needs = neededOption(scores, asked, holds(null));
    assert.equal(needs.option, 'gene_list');
    assert.equal(needs.sentence, `${scores.options.refuse('gene_list', list, asked)}.`);
  }
  assert.equal(neededOption(scores, { ...scores.options.defaults(), gene_list: { name: 'T cells', genes: ['CD3E'] } }, holds(null)), null);
  // Two layers nothing computes, left to Automatic where no matrix is named as one: said by what the run is refused with.
  const velocity = methodOf('velocity');
  const matrices = ['X', 'layer:counts'].map(key => ({ key }));
  const layers = neededOption(velocity, velocity.options.defaults(), { matrices });
  assert.deepEqual([layers.option, layers.line], ['matrix', 'Needs unspliced counts']);
  assert.match(layers.sentence, /spliced and unspliced counts.*its matrices are "X" and "layer:counts".*name them \(Spliced counts, Unspliced counts\)/);
  for (const [record, held] of [
    [{}, [...matrices, { key: 'layer:mature' }, { key: 'layer:nascent' }]], [{ matrix: 'X', unspliced: 'layer:counts' }, matrices], [{}, []],
  ]) assert.equal(neededOption(velocity, { ...velocity.options.defaults(), ...record }, { matrices: held, embeddingChoices: () => ({ reads: 'X_umap' }) }), null);
  // Batch fields a person must name, one of which is enough.
  const correction = defineExample(EXAMPLE_CORRECTION_SPEC);
  const batches = neededOption(correction, correction.options.defaults(), {});
  assert.deepEqual([batches.option, batches.line, batches.sentence], ['batch_key', 'Needs a batch field', 'Batch fields are needed: one categorical field or more.']);
  assert.equal(neededOption(correction, { ...correction.options.defaults(), batch_key: ['donor'] }, {}), null);
  // A latent space of the proteins, where the data hold none and no matrix of them: the space named, nothing is needed.
  const joined = methodOf('weighted-neighbors');
  const spaces = { arrayChoices: entry => ({ unmeasured: entry.key === 'protein_rep' }) };
  const proteins = neededOption(joined, joined.options.defaults(), spaces);
  assert.deepEqual([proteins.option, proteins.line], ['protein_rep', 'Needs surface proteins']);
  assert.equal(neededOption(joined, { ...joined.options.defaults(), protein_rep: 'X_lsi' }, spaces), null);
  // Several categories under one label: "Needs normal cells", with no article.
  assert.equal(neededOption(methodOf('copy-number'), methodOf('copy-number').options.defaults(), {}).line, 'Needs normal cells');
  assert.equal(neededOption(method, rooted, holds('dpt_pseudotime')), null);
  assert.equal(neededOption(method, { ...rooted, pseudotime: 'latent_time' }, holds(null)), null, 'a pseudotime named needs nothing found');
  assert.equal(neededOption(methodOf('leiden'), methodOf('leiden').options.defaults(), holds(null)), null, 'a method that needs no option needs nothing');
  // A field with no category of it checked holds the run, whatever choice before it the record keeps, and the (i) names none.
  const leiden = methodOf('leiden');
  for (const restrict_to of [null, { field: 'clusters', categories: ['Ductal'] }]) {
    const left = { ...leiden.options.defaults(), restrict_to };
    const begun = { key: 'restrict_to', field: 'phase' };
    assert.deepEqual(neededOption(leiden, left, holds(null), begun), {
      option: 'restrict_to', line: 'Needs a category', sentence: 'Restrict to: check at least one category of phase, or choose Every cell.',
    });
    assert.deepEqual(chosenCellsRows(null, leiden, left, begun), []);
  }
  assert.equal(neededOption(leiden, leiden.options.defaults(), holds(null), { key: 'cells', field: 'phase' }).sentence, 'Cells: check at least one category of phase, or choose All open cells.');
  // Of an option it needs, its field chosen: the category is what is missing, not the option; of two compared, both are.
  const saidOf = (id, begun) => neededOption(methodOf(id), methodOf(id).options.defaults(), holds(null), begun).line;
  assert.equal(saidOf('copy-number', { key: 'reference', field: 'cell_type' }), 'Needs a category');
  assert.deepEqual([saidOf('condition-enrichment', null), saidOf('condition-enrichment', { key: 'condition', field: 'condition' })], ['Needs a condition', 'Needs two categories']);
  // A second layout left to the first's other dimension, where the dataset holds the first in one dimension alone:
  // needed, said by the option, naming the layout; None, its default, and one found, need nothing.
  const quality = methodOf('layout-quality');
  const layouts = (first, other) => ({
    embeddingChoices: entry => (entry.automatic?.otherDimensionOf === undefined ? { reads: first } : { reads: other, of: first }),
  });
  const compared = { ...quality.options.defaults(), basis: 'X_tsne', basis2: null };
  const needs = neededOption(quality, compared, layouts('X_tsne', null));
  assert.equal(needs.option, 'basis2');
  // It names the layout compared, the option to name one in and its explicit none.
  const second = quality.options.entry('basis2');
  assert.ok(['X_tsne', second.label, second.explicitNone.label].every(fact => needs.sentence.includes(fact)), needs.sentence);
  assert.equal(neededOption(quality, compared, layouts('X_umap', 'X_umap_3d')), null);
  assert.equal(neededOption(quality, quality.options.defaults(), layouts('X_tsne', null)), null, 'None by default needs nothing');
  // An embedding of the reference is looked for there, never in the dataset open: nothing is said of it before the
  // reference is open, and needed where the reference holds none, which None spares.
  const mapping = methodOf('ingest');
  const mapped = { ...mapping.options.defaults(), reference: 'an atlas' };
  const none = { embeddingChoices: () => ({ reads: null }) };
  assert.equal(neededOption(mapping, mapped, none), null, 'the dataset open holds no embedding');
  assert.equal(neededOption(mapping, mapped, { ...none, reference: { embeddingChoices: () => ({ reads: 'X_umap' }) } }), null);
  const placed = neededOption(mapping, mapped, { embeddingChoices: () => ({ reads: 'X_umap' }), reference: none });
  assert.equal(placed.option, 'embedding');
  assert.ok(['reference', mapping.options.entry('embedding').label].every(fact => placed.sentence.includes(fact)), placed.sentence);
  assert.equal(neededOption(mapping, { ...mapped, embedding: false }, { ...none, reference: none }), null, 'None needs nothing');
  // The rows of the (i): the cell, or the earliest of its category until a price resolved it, and the terminal states.
  const rows = price => Object.fromEntries(chosenCellsRows(price, method, { ...rooted, terminal_states: { field: 'clusters', categories: ['Alpha', 'Beta'] } }).map(({ label, value }) => [label, value]));
  assert.deepEqual(rows(null), { Root: 'the earliest cell of Ductal, in clusters: found when it runs', 'Terminal states': 'Alpha, Beta, in clusters' });
  assert.equal(rows({ resolved: { root: { cell: 2201 } } }).Root, 'cell 2,201, the earliest of Ductal, in clusters');
  assert.equal(Object.fromEntries(chosenCellsRows(null, method, { ...rooted, root: { ...rooted.root, cell: 1834 } }).map(({ label, value }) => [label, value])).Root, 'cell 1,834 of Ductal, in clusters');
  assert.equal(Object.fromEntries(chosenCellsRows(null, method, rooted).map(({ label, value }) => [label, value]))['Terminal states'], 'found automatically');

  // A labeling of samples lists the fields named like samples first, best ranked first; any other, the file's order.
  const fields = ['cell_type', 'batch', 'leiden', 'sample_ID', 'donor'].map(key => ({ key }));
  const order = entry => labelingOrder(entry, fields).map(({ key }) => key);
  assert.deepEqual(order({ automatic: 'sample' }), ['sample_ID', 'donor', 'batch', 'cell_type', 'leiden'], 'captures: the sample before the donor');
  assert.deepEqual(order({ explicitNone: { label: 'One sample', means: 'the cells are one sample' } }), order({ automatic: 'sample' }));
  assert.deepEqual(order({ key: 'batch_key' }), ['donor', 'sample_ID', 'batch', 'cell_type', 'leiden'], 'the batches a method reads are samples');
  assert.deepEqual(order({ key: 'label_key', automatic: 'cluster' }), ['cell_type', 'batch', 'leiden', 'sample_ID', 'donor']);
});

test('a method that reads a reference opens it at its plan: a link an agent names that the person has not seen asked about once, before anything is requested; its download asked about once its size is known; let go when refused', async t => {
  const method = defineExample(EXAMPLE_REFERENCE_SPEC);
  const address = 'https://reference.example/atlas.zarr';
  const references = referencesOf(t, { [address]: { dataset: { n: 120 }, link: { latencyMs: 40, bytesPerMs: 1000, backgroundConcurrency: 4, protocol: 'h2' } } });
  const page = await openComputePage(t, { extra: [methodAction(method)] });
  const seen = new Set();
  const mapping = installPassMethod(page, method, DATASET_KEY, { references, addressSeen: async text => seen.has(text) });
  t.after(() => mapping.remove());
  const questions = [];
  const answers = { 'unseen-link': false, 'large-download': false };
  page.dispatcher.setConfirmer(question => {
    if (question.stage === 'start') return true;
    questions.push([question.confirm, references.acquired.length]);
    return answers[question.confirm];
  });
  const agent = { origin: 'agent', agent: 'Claude' };
  const params = { reference: address, reference_labels: ['cell_type'] };
  const declined = error => error instanceof ActionRefused && error.kind === 'declined';
  // Declined: the address is never requested.
  await assert.rejects(mapping.act(params, agent), declined);
  assert.deepEqual(questions, [['unseen-link', 0]]);
  // Allowed: asked once, then opened, its download asked about with what it reads; declined there, it is let go.
  questions.length = 0;
  answers['unseen-link'] = true;
  await assert.rejects(mapping.act(params, agent), declined);
  assert.deepEqual(questions, [['unseen-link', 0], ['large-download', 1]]);
  const [{ options, lease }] = references.acquired;
  assert.equal(options.origin, 'agent');
  assert.equal(typeof options.waitOnPerson, 'function');
  assert.equal(options.choose, null);
  assert.equal(lease.released, true);
  // An address the person has seen in this tab is not asked about; its download still is.
  questions.length = 0;
  seen.add(address);
  await assert.rejects(mapping.act(params, agent), declined);
  assert.deepEqual(questions, [['large-download', 2]]);
  assert.ok(references.acquired.every(each => each.lease.released));
});

test('a column of the cells the person deleted is read by no run, whatever input names it: a run asked by it and a result made again are refused by its name, and read it again once it is restored', async t => {
  const n = 300;
  const page = await openComputePage(t, { dataset: { n, X: plantedCounts(n, 'csr').X, genes: [...PASS_GENES], graph: true } });
  const { state } = page;
  const place = key => state.obsData.fields.findIndex(each => (each._originalKey ?? each.key) === key);
  Object.assign(state.obsData.fields[place('cell_type')], { categories: [...GROUPS], codes: Uint8Array.from({ length: n }, (_, cell) => cell % GROUPS.length), loaded: true });
  loadFieldsOf(t, page);
  await openGenesOf(t, page);
  const resolver = createResolver({ state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const fresh = (id, params) => resolver.runPlans(methodOf(id), { ...methodOf(id).options.defaults(), ...params }, { pricing: true });
  /** @type {Map<string, {id: string, recipe: Object}>} What each kind's run made, by the kind. */
  const made = new Map();
  const again = kind => resolver.recipePlans(made.get(kind), () => null);
  /** What the last plan of a run reads of its inputs, by role: the keys alone (a result's may be read of the file or of the run). */
  const readOf = plans => Object.fromEntries(Object.entries(plans.at(-1).inputs).map(([role, input]) => [role, input.keys ?? input.key]));
  const run = async (id, params) => {
    const outcome = await page.act(`compute.${id}`, params);
    await page.compute.queue.whenIdle();
    return outcome;
  };
  const root = { field: 'cell_type', category: GROUPS[0], cell: null };
  await run('dpt', { root });
  await run('qc-metrics', { qc_vars: ['mt'] });
  const metrics = { metrics: 'obs/total_counts', per_sample: false };
  await run('paga', { groups: 'cell_type' });
  // One a kind of input that reads a column of obs: the method, what names the column, the column.
  const kinds = [
    ['a labeling', 'paga', { groups: 'cell_type', key_added: 'again' }, 'cell_type'],
    ['a root', 'dpt', { root, key_added: 'again' }, 'cell_type'],
    ['categories', 'leiden', { restrict_to: { field: 'cell_type', categories: [GROUPS[0], GROUPS[1]] } }, 'cell_type'],
    ['a pseudotime', 'gene-trends', { pseudotime: 'dpt_pseudotime' }, 'dpt_pseudotime'],
    ['a column of a latent space as a pseudotime', 'gene-trends', { pseudotime: `${LATENT.key}[1]` }, `${LATENT.key}[1]`],
    ['a number of the cells as an axis', 'value-axes', { x: { type: 'gene_expression', key: PASS_GENES[0] }, y: { type: 'continuous_obs', key: 'dpt_pseudotime' } }, 'dpt_pseudotime'],
    ['a result\'s columns', 'qc-flags', metrics, 'log1p_total_counts'],
    ['the groups of a result\'s graph of them', 'umap', { init_pos: 'paga', init_paga: 'uns/paga', maxiter: 2 }, 'cell_type'],
  ];
  const refused = { name: 'ActionRefused', code: 'field-deleted' };
  for (const [kind, id, params, column] of kinds) {
    const { result } = await run(id, params);
    made.set(kind, { id: result, recipe: indexOf(page.computed.value()).byId.get(result).recipe });
    const [read, reread] = [readOf(await fresh(id, params)), readOf(await again(kind))];
    state.deleteField('obs', place(column));
    await assert.rejects(fresh(id, params), refused, `${kind}: asked`);
    await assert.rejects(again(kind), error => error.code === refused.code && error.message.includes(column), `${kind}: made again`);
    state.restoreField('obs', place(column));
    assert.deepEqual([readOf(await fresh(id, params)), readOf(await again(kind))], [read, reread], `${kind}: restored`);
  }

  // Left to Automatic a result whose column was deleted is passed over for an earlier one; with no other, what makes
  // it would make it again under the columns taken away, so its column is said.
  const usual = { ...metrics, metrics: null };
  await run('qc-metrics', { qc_vars: ['mt'], cells: 'visible', key_added: 'later' });
  const newest = readOf(await fresh('qc-flags', usual)).metrics;
  const later = Object.values(newest).find(key => key.startsWith('log1p_total_counts'));
  state.deleteField('obs', place(later));
  const earlier = readOf(await fresh('qc-flags', usual)).metrics;
  assert.notDeepEqual(earlier, newest);
  assert.ok(Object.values(earlier).includes('log1p_total_counts'), JSON.stringify(earlier));
  state.deleteField('obs', place('log1p_total_counts'));
  await assert.rejects(fresh('qc-flags', usual), refused, 'no result, and none to make, without the column');

  // Deleted for good, it is as little read, and there is nothing to restore.
  state.deleteField('obs', place('dpt_pseudotime'));
  state.purgeDeletedField('obs', place('dpt_pseudotime'));
  await assert.rejects(again('a pseudotime'), refused);
});

/** `value` with each text of it, keys too, as `said` has it; its arrays as they are. */
function withTexts(value, said) {
  if (typeof value === 'string') return said(value);
  if (Array.isArray(value)) return value.map(each => withTexts(each, said));
  if (value === null || typeof value !== 'object' || ArrayBuffer.isView(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, each]) => [said(key), withTexts(each, said)]));
}

/**
 * Each method of `only` (every one that reads a field of the cells, unless said) run by columns of the file and by a
 * person's own copies of them, on a page that shares memory with its workers or hands buffers over (`isolated`), and
 * what the two made compared.
 */
async function comparesOwnWithFile(t, { isolated, only = null }) {
  const n = 300;
  const page = await openComputePage(t, { isolated, dataset: fieldsDataset(n) });
  loadFieldsOf(t, page);
  await openGenesOf(t, page);
  await openRunFiles(page);
  const mine = Object.fromEntries(FIELDS.map(key => [key, `${key} of mine`]));
  for (const key of FIELDS) await ownCopyOf(page, key, { name: mine[key], values: PLANTED_NUMBERS[key]?.(n) ?? null });
  // Every option of every method that names a field of these cells is one of the table's.
  const named = new Set(FIELD_RUNS.flatMap(([id, params]) => Object.keys(params(mine, 'mine')).map(option => `${id}.${option}`)));
  const kinds = new Set(['labeling', 'labelings', 'cell', 'categories', 'pseudotime', 'value']);
  const naming = RESULT_METHODS.flatMap(method => method.inputs.filter(input => kinds.has(input.kind) && (input.source ?? 'open') === 'open').map(input => `${method.id}.${input.option}`));
  assert.deepEqual(naming.filter(option => !named.has(option)), []);

  /** What a result holds, by the names the columns' own has. */
  const asColumns = value => withTexts(value, text => text.replaceAll(' of mine', '').replaceAll('mine', 'file'));
  for (const [id, params] of FIELD_RUNS.filter(([method]) => only === null || only.includes(method))) {
    const run = async (of, suffix) => {
      const { result } = await page.act(`compute.${id}`, { key_added: suffix, ...params(of, suffix) });
      await page.compute.queue.whenIdle();
      return indexOf(page.computed.value()).byId.get(result);
    };
    const [file, own] = [await run(Object.fromEntries(FIELDS.map(key => [key, key])), 'file'), await run(mine, 'mine')];
    assert.notEqual(own.id, file.id, id);
    assert.equal(own.elements.length, file.elements.length);
    for (const [at, element] of own.elements.entries()) {
      const same = file.elements[at];
      const [read, expected] = [await readElement(page, own.id, element.slot, element.key), await readElement(page, file.id, same.slot, same.key)];
      assert.deepEqual(asColumns(read), expected, `${id}: ${element.slot}/${element.key}`);
    }
    assert.deepEqual(asColumns(own.summary), file.summary, id);
    // The recipes differ in what the field is read from, and in the names; one that reads a result of these fields (a layout
    // the graph of groups, an enrichment the tissue's neighbors) names it by its result.
    const { byKey } = indexOf(page.computed.value());
    const ofMine = ['uns/paga_mine', 'obsp/mine_connectivities'].map(key => byKey.get(key)?.result.id);
    const ownInputs = own.recipe.inputs.filter(input => 'own' in input.from);
    assert.equal(ownInputs.length > 0, id !== 'umap', id);
    const [recipe, expected] = [asColumns(own.recipe), asColumns(file.recipe)];
    for (const [at, input] of recipe.inputs.entries()) {
      if ('own' in input.from) assert.match(input.from.own, /^[0-9a-f]{64}$/);
      if ('own' in input.from || (input.from.result !== undefined && ofMine.includes(input.from.result))) input.from = expected.inputs[at].from;
    }
    assert.deepEqual(recipe, expected, id);
    // Asked again it is found, computed already: the labels and the cells are the same.
    const row = page.compute.results().find(each => each.id === own.id);
    assert.equal((await page.dispatcher.dispatch(row.asked.type, row.asked.params)).step, null, id);
  }
}

test('every option that takes a field takes a field of the person\'s own: a copy of a column of the file gives every array the column itself gives, under a recipe that differs in the field alone', async t => {
  await comparesOwnWithFile(t, { isolated: true });
});

test('a field of the person\'s own gives what the column gives where buffers are handed over: its codes, and its values', async t => {
  await comparesOwnWithFile(t, { isolated: false, only: ['paga', 'gene-trends'] });
});

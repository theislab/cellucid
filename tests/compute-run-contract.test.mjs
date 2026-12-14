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
import { runChain } from '../assets/js/app/compute/chain.js';
import { indexOf } from '../assets/js/app/compute/computed-value.js';
import { createLanding, shownElements } from '../assets/js/app/compute/landing.js';
import { UndrawableContinuousPayloadError, createNonFiniteTally } from '../assets/js/data/continuous-payload-diagnosis.js';
import { STRUCTURES } from '../assets/js/app/compute/structures.js';
import {
  STATED_ACTION, STATED_FILLS, STATED_LANDING, STATED_PASS_ENTRY_NS, STATED_PASS_INTAKE_NS, STATED_STORE, actionKindOf, actionMs, forgetMeasured, landingKindOf, landingMs, noteAction, noteFill, noteLanded, noteStored,
  chainOf, chainSplit, computingPlans, fillsOf, noteReopen, noteSized, passesOf, priceOfPlans, priceWithOffer, reopenMs, secondPartOf, sizingMs, STATED_SIZING_MS, timeSaid, wholeOf,
} from '../assets/js/app/compute/price.js';
import { defineMethod, outputsOf } from '../assets/js/app/compute/methods/define-method.js';
import { createResolver, planSignature } from '../assets/js/app/compute/resolve.js';
import { GENE_FAMILIES } from '../assets/js/app/analysis/shared/gene-sets.js';
import { chosenCellsRows, labelingOrder, neededOption, priceKeys, priceLine, queueLineParts } from '../assets/js/app/compute/ui/family-row.js';
import { automaticEmbedding, automaticLabelingKey, automaticPseudotimeKey, pseudotimeCandidates } from '../assets/js/app/compute/candidates.js';
import { RESULT_METHODS, methodOf } from '../assets/js/app/compute/methods/index.js';
import { COMPUTE_PART, measuredKernelRuns } from '../assets/js/app/worker-pool/kernel-run.js';
import { getWorkerPool } from '../assets/js/app/worker-pool/worker-pool.js';
import { SLAB_BYTES } from '../assets/js/data/anndata/values.js';
import { streamsFilling } from '../assets/js/data/anndata/reader/matrix-pass.js';
import { SLOT_ENTRIES, passPlan } from '../assets/js/numerics/pass/cuts.js';
import { KRYLOV_STEPS } from '../assets/js/numerics/programs/pca-krylov.js';
import { USUAL_GENES } from '../assets/js/numerics/programs/hvg-flavors.js';
import { loadPrograms } from '../assets/js/numerics/programs/index.js';
import { getReadActivityLog } from '../assets/js/data/read-activity-log.js';
import { linkReadMs } from '../assets/js/data/anndata/subsample-plan.js';
import { heldMachine, holdMachine } from '../assets/js/utils/machine.js';
import { array, sparse } from './helpers/anndata-store.mjs';
import { priceChain } from './helpers/chain-price.mjs';
import { memoryAllowanceBytes, memoryReport, onMemoryChange, setWorkingSet } from '../assets/js/data/memory-budget.js';
import { awaitWithSignal, isCancellation } from '../assets/js/utils/abort.js';
import {
  DATASET_KEY, GROUPS, LATENT, heard, idOf, keptIds, loadFieldsOf, openComputePage, palantirPricedTightest, plantedDataset, plantedLatent, readElement, referencesOf, removeForGood, stepsOf,
} from './helpers/compute-page.mjs';
import { PASS_GENES, inlineFromCounts, openCountsPage, openPassPage, plantedCounts, readerParts } from './helpers/compute-counts.mjs';
import { TOTALS_METHOD, installPassMethod, runOnLatent } from './helpers/compute-run.mjs';
import { EXAMPLE_REFERENCE_SPEC, EXAMPLE_SPEC } from './helpers/compute-example-method.mjs';
import { closesSettled } from './helpers/engine-events.mjs';
import { standStillClock } from './helpers/page-clock.mjs';
import { until } from './helpers/until.mjs';
import { assertLadderRunsAlone } from './helpers/compute-ladder.mjs';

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
    assert.ok(sentences[1].startsWith('Computed Leiden clusters') && !sentences[1].includes(', for '), sentences[1]);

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

test('shared: a ladder of resolutions is one step on one place of the queue that lands a result a resolution, each the bytes, recipe and name of a run of that resolution alone', t => assertLadderRunsAlone(t, true));

test('a ladder is refused for what it cannot be: a refinement, a name given, a value twice or none, one not above 0; Keep both numbers its rungs apart from results of their names', async t => {
  const page = await openComputePage(t);
  const refusal = async (params, words) => {
    const error = await page.act('compute.leiden', params).then(() => null, caught => caught);
    assert.ok(error instanceof Error && words.test(error.message), `${JSON.stringify(params)}: ${error?.message}`);
  };
  await refusal({ resolutions: [0.5, 1], restrict_to: { field: 'cell_type', categories: ['alpha'] } }, /A ladder clusters every cell, and a refinement is one resolution/);
  await refusal({ resolutions: [0.5, 1], key_added: 'mine' }, /Resolutions computes one result a resolution, each under its usual name: leave Name empty/);
  await refusal({ resolutions: [0.5, 0.5] }, /resolutions must not repeat an item/);
  await refusal({ resolutions: [0.5, 0] }, /must be more than 0/);
  await refusal({ resolutions: [] }, /resolutions needs at least 1 item/);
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

/** What the memory model counts now for a computation: the chain's arena and every fill of the reader under way. */
function countedNow() {
  const parts = Object.entries(memoryReport().workingSet).filter(([part]) => part === COMPUTE_PART || part.startsWith('compute read'));
  return { parts, bytes: parts.reduce((sum, [, bytes]) => sum + bytes, 0) };
}

test('a kernel sized by what it reads is sized once a dispatch, and its sizing is priced as this page measured it, apart from its action\'s own stages and from a field\'s first load', async t => {
  const page = await openComputePage(t, { isolated: true, dataset: { labels: true } });
  const { compute, n } = page;
  const field = page.state.obsData.fields.find(each => (each._originalKey ?? each.key) === 'cell_type');
  Object.assign(field, { categories: [...GROUPS], codes: Int8Array.from({ length: n }, (_, cell) => cell % GROUPS.length), loaded: true });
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
  // A gene selection, PCA cut by its genes, and neighbors reading PCA stored: three chains, two opened after a close.
  const plans = await resolver.runPlans(neighbors, neighbors.options.defaults(), { pricing: true });
  forgetMeasured();
  t.after(forgetMeasured);
  const stated = reopenMs();
  const before = await priceOfPlans(plans);
  noteReopen(stated + 100);
  const after = await priceOfPlans(plans);
  assert.deepEqual(after.steps.map((step, at) => Math.round(step.ms - before.steps[at].ms)), [0, 100, 100]);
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
  // The run notes what each opening took: three chains, two noted.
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
  const unread = error => !(error instanceof ActionRefused) && !isCancellation(error) && /first values of X could not be read/.test(error.message) && /holds counts is not known/.test(error.message);
  failing = 1;
  await assert.rejects(page.compute.priceRun('compute.highly-variable-genes', asked), unread, 'the price says the read failed');
  const price = await page.compute.priceRun('compute.highly-variable-genes', asked);
  assert.equal(price.resolved.flavor, 'deviance', 'read again: counts, so Automatic is the deviance');
  failing = 0;
  // Run fails saying so, as long as the values cannot be read; it never guesses another flavour.
  const fresh = await openComputePage(t, { source: { ...folder, files: new Map(folder.files) } });
  failing = 1;
  await assert.rejects(fresh.act('compute.highly-variable-genes', asked), error => unread(error) || unread(error?.cause));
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
  };
  const viewer = { isSelectionGestureActive: () => false, getLiveViewHidden: () => false, getSnapshotViews: () => [] };
  const landing = createLanding({ state, viewer, statusOf: () => ({ made: true }), getHistory: () => null, catalog: { get: () => ({ touches: [] }) } });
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
  // Of another modality, or of raw's genes while X is mapped: a gene column like any.
  mapping = { ...mapping, highlyVariable: null };
  await landing.lands(result([genes('var', 'hv_adt', 'adt'), genes('raw.var', 'hv_raw')]), { show: true });
  assert.equal(mapping.highlyVariable, null);
  mapping = { ...mapping, expression: 'raw' };
  await landing.lands(result([genes('raw.var', 'hv_raw')]));
  assert.equal(mapping.highlyVariable, 'hv_raw');

  // What a row offers: each as the page names it, the gene selection only where the mapping reads its genes.
  const row = { elements: [element('obsm', 'X_umap', null), element('obsm', 'X_pca', null), element('obs', 'total_counts', null), genes('raw.var', 'hv_raw'), genes('var', 'hv')]
    .map((each, i) => ({ ...each, lands: ['embedding', 'latent', 'color', 'genes', 'genes'][i] })) };
  assert.deepEqual(landing.showActions(row).map(action => [action.label, action.type, action.params]), [
    ['Show', 'view.embedding.set', { view: 'View 1', embedding: { key: 'rna:X_umap', columns: [0, 1] } }],
    ['Use as latent space', 'mapping.set', { latent: 'rna:X_pca' }],
    ['Color by', 'color.by', { field: { source: 'obs', key: 'rna:total_counts' } }],
    ['Use as highly variable genes', 'mapping.set', { highly_variable: 'hv_raw' }],
  ]);

  // Asked to be shown, a result of an element of every structure loads and draws exactly the elements the price
  // counts as shown (`shownElements`): one rule says both. The view in focus takes one embedding and one coloring of
  // a result, its first of each, in its order: two of every structure, the first of each part is shown.
  const structures = Object.keys(STRUCTURES);
  const every = [...structures, ...structures].map((structure, i) => element(STRUCTURES[structure].slot, `e${i}`, structure));
  const drawn = [];
  mapping = { ...mapping, expression: 'X', embeddings: { enabled: [], defaults: none } };
  state.getMappingCandidates = () => ({ obsm: every.filter(each => each.slot === 'obsm').map(each => ({ key: `rna:${each.key}`, storage: 'dense', shape: [10, 2] })) });
  state.getFields = () => every.filter(each => each.slot === 'obs').map(each => ({ key: `rna:${each.key}` }));
  state.setViewEmbeddingRef = async (view, ref) => { drawn.push(ref.key); };
  state.ensureFieldLoaded = async index => { drawn.push(state.getFields()[index].key); };
  state.setActiveField = () => {};
  assert.deepEqual(await landing.lands(result(every), { show: true }), { notes: [], shown: true });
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
    shown: true,
  });
  assert.deepEqual(drawn, []);
  mapping = null;
  assert.deepEqual(await landing.lands(result(every), { show: true }), { notes: ['No dataset is shown now, so it is not shown.'], shown: false });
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
  const viewer = { isSelectionGestureActive: () => false, getLiveViewHidden: () => false, getSnapshotViews: () => [] };
  const landing = createLanding({ state, viewer, statusOf: () => ({ made: true }), getHistory: () => null, catalog: { get: () => ({ touches: [] }) } });
  const column = (key, role) => ({ slot: 'obs', key, modality: null, structure: 'obs.numbers', role });
  const palantir = { id: 'p', method: 'palantir', elements: [column('palantir_pseudotime', 'pseudotime'), column('palantir_entropy', 'entropy')] };
  // Colored by its pseudotime, its main output: the entropy is neither loaded nor colored by.
  assert.deepEqual(await landing.lands(palantir, { show: true }), { notes: [], shown: true });
  assert.deepEqual([loaded, active], [['palantir_pseudotime'], 0]);
  // A result whose column to color by holds no value lands all the same: the view keeps its colors, and it says why.
  const empty = { id: 'e', method: 'palantir', elements: [column('palantir_entropy', 'entropy')] };
  assert.deepEqual(await landing.lands(empty, { show: true }), {
    notes: ['Field "palantir_entropy" has no value in any of 6 cells, so it has no color scale. The view keeps its colors.'], shown: true,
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
    notes: ['Another view came into focus while it landed, so no view is colored by "palantir_pseudotime".'], shown: false,
  });
  assert.equal(active, -1, 'neither view is colored by it');
  state.getActiveViewId = () => 'live';
  state.ensureFieldLoaded = load;
  // Any other failure of the coloring is the landing's failure, as before.
  state.setActiveField = () => { throw new RangeError('no room'); };
  await assert.rejects(landing.lands(palantir, { show: true }), /no room/);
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
  const viewer = { isSelectionGestureActive: () => false, getLiveViewHidden: () => false, getSnapshotViews: () => [] };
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
    notes: ['Its values are not in this browser, so it is not shown: Show on its row makes them here and shows it.'], shown: false,
  });
  assert.deepEqual(await away.lands(paga), { notes: [], shown: false }, 'not asked to be shown, it says nothing');
  assert.equal(drawn.length, 1);
  assert.deepEqual(shownElements(paga.elements), [], 'the overlay reads and draws a graph of groups in its own time');

  // Shown later from its row: the components enabled first where the mapping has not, then shown; the overlay set to
  // the graph, then switched on. A page with no overlay offers nothing for a graph of groups.
  const rowOf = result => ({ elements: result.elements.map(each => ({ ...each, lands: STRUCTURES[each.structure].lands })) });
  dimension = 2;
  const actionsOf = owner => owner.showActions(rowOf(diffmap)).concat(owner.showActions(rowOf(paga)))
    .map(action => [action.label, action.before.map(step => [step.type, step.params]), action.type, action.params]);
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
    const parts = queueLineParts({ state: 'running', title: 'UMAP', place: 1, progress: done / 100, remainingMs: (100 - done) * 1000, phase: null });
    heard.add(parts.announced);
    shown.add(parts.moving);
    // A share that is a whole percent shows that percent (29%, not 28%: 0.29 × 100 falls just under 29 in binary).
    assert.ok(parts.moving.startsWith(`${done}%`), `${done}%: ${parts.moving}`);
  }
  assert.equal(shown.size, 101);
  assert.equal(heard.size, 5);
  // Before its share is known a run says its title (what it is doing is behind the (i)), and a waiting one its place:
  // both are read out as shown.
  for (const run of [{ state: 'running', progress: null, phase: 'Reading X_pca' }, { state: 'queued', progress: null, phase: null }]) {
    const parts = queueLineParts({ title: 'UMAP', place: 2, remainingMs: null, ...run });
    assert.deepEqual([parts.moving, parts.announced], ['', parts.steady]);
    if (run.state === 'running') assert.equal(parts.steady, 'UMAP');
  }
});

test('a price line that starts with what it reads names it as the data do, and a run whose steps the data decide is priced at its most, said "up to"', async t => {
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
  assert.ok(priceLine(propagation).endsWith(` · ${ceiling.line}`), priceLine(propagation));
  assert.deepEqual(priceKeys(propagation), { first: '', time: 'ceiling', cells: '480' });
  // Made first, the neighbors' steps are of fixed work: the step priced at its most is the one whose work the data
  // decide, as the (i) says it.
  const needing = await (await openComputePage(t, { dataset: { n: 480 } })).compute.priceRun('compute.label-propagation', { labels: 'cell_type' });
  assert.deepEqual(needing.steps.map(step => [step.method, step.upTo]), [['neighbors', false], ['label-propagation', true]]);
  assert.equal(needing.upTo, true);
  // A run of fixed steps is priced at them.
  const umap = await page.compute.priceRun('compute.umap', {});
  assert.equal(umap.upTo, false);
  assert.match(umap.words, /^connectivities · 480 cells · about /, umap.words);
  assert.deepEqual(priceKeys(umap), { first: '', time: 'estimate', cells: '480' });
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
  await assert.rejects(page.act('compute.price', { method: 'umap', options: [{ option: 'no_such', value: 1 }] }), error => error instanceof ActionRefused && error.code === 'bad-params');
  await assert.rejects(compute.priceRun('compute.neighbors', { use_rep: 'X_none' }), error => error instanceof ActionRefused && error.code === 'no-target');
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
      { cells: share.cells, limit: share.limit, smaller: share.smaller, ms: share.ms, peakBytes: share.peakBytes },
      { cells: smaller.cells, limit: null, smaller: null, ms: smaller.ms, peakBytes: smaller.peakBytes },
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
    assert.deepEqual(told.smaller, { cells: smaller.cells, ms: smaller.ms, peak_bytes: smaller.peakBytes });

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
    categories: [...GROUPS], codes: Int8Array.from({ length: page.n }, (_, cell) => cell % GROUPS.length), loaded: true,
  });
  loadFieldsOf(t, page);
  page.adapter.matrixPassFacts = async (path, { scope, genes = null }) => {
    asked.push({ path, scope, genes: genes === null ? null : [...genes] });
    return { orientation: 'cells', rows: page.n, varAxis: 'var', geneCount: 2, selected: 2, entries: 3 * page.n, entriesExact: true, holdsCounts: false };
  };
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const method = defineMethod(EXAMPLE_SPEC);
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
      cells: page.n, expression: { genes: 2, selected: 2, entries: 3 * page.n, orientation: 'cells', holdsCounts: false, varAxis: 'var' },
      target_sum: 10_000, totals: { source: 'summed' }, log1p: null, labelings: { groups: null }, genesSelected: 2, families: 1, result: { roles: ['labels'] },
      // The root as a category's earliest cell, found when it runs; the pseudotime of no lineages.
      cell: { field: 'cell_type', category: GROUPS[0], code: 0, cells: page.n / GROUPS.length, row: -1 }, categories: null,
      pseudotime: { key: `${LATENT.key}[0]`, lineages: null, weights: null },
      // The switches of Expression values, and the gene list as found: the genes the matrix holds, those it does not.
      transform: { normalize: false, log1p: false },
      geneLists: { signature: { genes: ['gene-b', 'gene-a'], missing: ['NOPE'], entries: 3 * page.n, of: 3 * page.n } },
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
    const [mean] = await resolver.runPlans(scores, { ...scores.options.defaults(), gene_list: list, flavor: 'mean' }, { pricing });
    assert.equal(mean.inputs.genes.key, null, 'the list is matched by the axis\'s index');
    assert.deepEqual(Object.entries(passesOf(mean)).map(([key, pass]) => [key, pass.facts.selected]), [['matrix@genes', 1]]);
    const [module] = await resolver.runPlans(scores, { ...scores.options.defaults(), gene_list: list }, { pricing });
    assert.deepEqual(Object.entries(passesOf(module)).map(([key, pass]) => [key, pass.facts.selected]), [['matrix', 2]]);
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
  await assert.rejects(plan({ groupby: 'absent' }, { pricing: true }), /There is no obs field "absent".*"cell_type"/);
  await assert.rejects(plan({ mask: 'hv' }, { pricing: true }), /There is no gene column "hv" in var/);
  await assert.rejects(plan({ matrix: 'raw' }, { pricing: true }), /no expression matrix "raw"; its matrices are "X"/);
  await assert.rejects(plan({ metrics: 'obs/leiden' }, { pricing: true }), /There is no computed Leiden result "obs\/leiden": none was computed/);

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
  await assert.rejects(plan({ metrics: 'obsp/connectivities' }, { pricing: true }), /There is no computed Leiden result "obsp\/connectivities"; the Leiden results are "obs\/leiden_2"/);
});

test('a step that reads the matrix is cut as its pass says: the order filled where the pass is permuted and empty where not, a later step\'s traversals read as later ones', () => {
  const read = [];
  const cut = passPlan({ orientation: 0, rows: 130, genes: 4, majorEntries: [100, 100, 100] });
  const pass = permuted => ({ cut, rows: 130, permuted, storeKey: 'stored', readMs: traversal => { read.push(traversal); return traversal === 0 ? 9 : 1; } });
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
    assert.deepEqual(own.fills, [0, 1].flatMap(step => [{ role: 'counts', part: 'matrix', step, input: 'X', pass: 'counts' }, ...(permuted ? [{ role: 'counts', part: 'order', step, input: 'scopeRow', pass: 'counts' }] : [])]));
    assert.deepEqual(own.empties, permuted ? [{ step: 0, input: 'genes' }, { step: 1, input: 'genes' }] : [0, 1].flatMap(step => [{ step, input: 'genes' }, { step, input: 'scopeRow' }]));
    assert.equal(own.passes.counts.cut, cut);
    read.length = 0;
    assert.deepEqual([steps[0].streams.X.readMs(0), steps[1].streams.X.readMs(0)], [9, 1], 'the second step\'s first traversal is a later one');
    assert.deepEqual(read, [0, 1]);
  }
  assert.throws(() => runChain([{ method, resolved: {}, shape: {} }]), /its stream 'X' reads the matrix of its input 'counts', of which the run has no pass/);
});

test('the first traversal of a versioned remote file writes what it fetches through to the kept parts, at the rate the reader measured, after it reads; a later one reads them', () => {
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
    facts: { orientation: 'cells', rows: 1000, selected: 50, entries: 2e5, largestMajor: 4000, storeKey: 'stored', held: null, costAt: [{ cells: 1000 }], link, ...facts },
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
  // No write measured yet, or a file that keeps nothing: the transfer alone, every traversal for the latter.
  assert.equal(passesOf(planOf({ cost: { ...cost(1e3), keepsBytesPerMs: null } })).counts.readMs(0), transferMs + readerMs);
  const fetching = passesOf(planOf({ cost: cost(null) })).counts;
  assert.deepEqual([fetching.readMs(0), fetching.readMs(1)], [transferMs + readerMs, transferMs + readerMs]);
  // Made again once nothing kept is there: what the kept parts hold is fetched and written through again.
  const remade = passesOf(planOf({ cost: { ...cost(1e4, 20e6), fetchBytes: 0, keepsBytes: 0 } }, true)).counts;
  assert.equal(remade.readMs(0), linkReadMs({ bytes: 20e6, requests: 500 }, link) + readerMs + 20e6 / 1e4);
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
  const link = { latencyMs: 2, bytesPerMs: 1e5, concurrency: 5 };
  const cost = decodeBytesPerMs => ({ storedBytes: 6e7, fetchBytes: 6e7, requests: 4000, decodedBytes: 3e8, keptBytes: 0, keepsBytes: 0, keepsBytesPerMs: null, decodeBytesPerMs, repeats: 'fetch' });
  const streams = { X: { matrix: 'counts', order: 'scopeRow' } };
  const readMs = (facts, t = 0) => passesOf({
    method: { inputs: [{ role: 'counts', kind: 'expression' }], kernel: { chain: () => ({ steps: [{ streams }] }) } }, resolved: {}, shape: {}, majors: null,
    facts: { orientation: 'genes', rows: 1000, selected: 50, entries: 2e5, largestMajor: 4000, storeKey: 'stored', held: null, costAt: [{ cells: 1000 }], ...facts },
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
  // Measured here, the reader's work an entry is what the passes by genes took an entry; the bytes it takes in as stated.
  holdMachine({ passEntryNs: 50, passIntakeNs: null });
  assert.equal(readMs({ link: null, cost: { ...cost(null), fetchBytes: 0 } }), (2e5 * 50) / 1e6 + intakeMs);
  // Twice the decoded bytes, twice the reader's intake of them.
  assert.equal(readMs({ link: null, cost: { ...cost(null), fetchBytes: 0, decodedBytes: 6e8 } }) - readMs({ link: null, cost: { ...cost(null), fetchBytes: 0 } }), intakeMs);
  // And measured, its intake a decoded byte is what the passes took in a byte.
  holdMachine({ passEntryNs: 50, passIntakeNs: 4 });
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
      const { record } = await page.adapter.computedClaim(outcome.result);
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
      // it is not, and a host slower than its round trips is priced at its pace.
      const plans = await page.pass.resolver.runPlans(TOTALS_METHOD, { ...TOTALS_METHOD.options.defaults(), key_added: 'again' }, { pricing: true });
      const overHost = passRequestMs => priceOfPlans(plans.map(plan => (plan.facts == null ? plan : {
        ...plan,
        facts: {
          ...plan.facts,
          cost: { ...plan.facts.cost, fetchBytes: 4e6, requests: 400, readNs: null },
          link: { latencyMs: 2, bytesPerMs: 1e5, requestCostMs: passRequestMs ?? 0, passRequestMs, concurrency: 5 },
        },
      })));
      assert.deepEqual([(await overHost(null)).estimated, (await overHost(0.4)).estimated], [true, false], 'estimated where the host\'s pace is not known');
      assert.ok((await overHost(4)).ms > (await overHost(null)).ms, 'a host slower than its round trips is priced at its pace');
      await compute.queue.whenIdle();
      assert.equal(memoryReport().workingSet[COMPUTE_PART], undefined);
      assert.deepEqual(readerParts(), []);
      assert.equal(streamsFilling(), 0);

      // A method that reads no matrix records what it took, as before.
      const neighbors = await page.act('compute.neighbors', {});
      const { record: kept } = await page.adapter.computedClaim(neighbors.result);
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
    const facts = page.adapter.matrixPassFacts.bind(page.adapter);
    page.adapter.matrixPassFacts = async (path, options) => {
      const said = await facts(path, options);
      return { ...said, entries: 5 * SLOT_ENTRIES, entriesExact: false };
    };
    const held = await compute.priceRun('compute.pca', { key_added: 'large' });
    assert.deepEqual([held.passes, held.matrixReads], [1 + KRYLOV_STEPS + 3, 2]);
    assert.ok(held.residentBytes >= 5 * SLOT_ENTRIES * 8, `the selected entries of a traversal, 8 bytes each: ${held.residentBytes}`);
    // The least room that holds it (what the rest of the working set leaves of the allowance): one byte less is too small.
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
      if ((await priceIn(middle)).matrixReads < held.passes) high = middle;
      else low = middle;
    }
    const holding = await priceIn(high);
    const tight = await priceIn(low);
    assert.equal(holding.residentBytes, held.residentBytes);
    assert.deepEqual([tight.passes, tight.matrixReads, tight.residentBytes, tight.limit, tight.workers], [held.passes, held.passes, 0, null, held.workers], 'read on every traversal, on the same workers');
    // Each is planned beside the reader's fills: what its price says it holds at its peak is within its room.
    assert.ok(tight.peakBytes <= low, `${tight.peakBytes} bytes at its peak in ${low}`);
    assert.ok(holding.peakBytes <= high, `${holding.peakBytes} bytes at its peak, holding the matrix, in ${high}`);
    // Reading on every traversal is never priced below holding the matrix: where a traversal's work outlasts its read,
    // the two take the same time. So they are compared as priced in one state of the pool's workers, bit for bit;
    // their times less a start would differ by how the subtraction rounds.
    assert.deepEqual([tight.startMs, holding.startMs], [0, 0], 'neither waits for the workers to start');
    assert.ok(tight.peakBytes < holding.peakBytes && tight.ms >= holding.ms, `${tight.peakBytes} bytes in ${tight.ms} ms against ${holding.peakBytes} in ${holding.ms}`);
    assert.notEqual(tight.words, holding.words, 'its words say which way it goes');
    // Where every traversal's work outlasts its read (a slower machine, or this one loaded), the two differ by their
    // work alone: holding makes each value once, re-reading makes it in every traversal's readers. Held at a thousand
    // times the rates the run measured, no read shows, and re-reading is still never priced below holding.
    const machine = heldMachine();
    t.after(() => holdMachine(machine));
    holdMachine({ ...machine, kernelRuns: Object.fromEntries(Object.entries(measuredKernelRuns()).map(([key, runs]) => [key, runs.map(([calls, count, ms]) => [calls, count, 1000 * ms])])) });
    const [slowHolding, slowTight] = [await priceIn(high), await priceIn(low)];
    assert.deepEqual([slowHolding.matrixReads, slowTight.matrixReads, slowTight.workers], [holding.matrixReads, tight.matrixReads, holding.workers]);
    assert.ok(slowTight.ms - slowTight.startMs > slowHolding.ms - slowHolding.startMs, `re-read in ${slowTight.ms} ms against held in ${slowHolding.ms}`);
  });
}

/**
 * PCA as it would be on a million cells, handed over, as its plans say it: no such matrix is read. Its arena is about
 * what the matrix held is, so a worker fewer makes room to hold it. `priceIn(room)`: its price in a room of as many bytes.
 */
async function pcaOfManyCells(t) {
  const page = await openCountsPage(t, { isolated: false });
  holdMachine({ ...heldMachine(), cores: 8, gangWorkers: null });
  getWorkerPool().terminate();
  t.after(() => setWorkingSet('elsewhere', 0));
  const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
  const cells = 1_000_000;
  const entries = 5 * SLOT_ENTRIES;
  const grown = facts => ({ ...facts, rows: cells, storedRows: cells, entries, storedEntries: entries, entriesExact: false });
  const plans = (await resolver.runPlans(methodOf('pca'), methodOf('pca').options.defaults(), { pricing: true })).map(plan => ({
    ...plan,
    scope: { ...plan.scope, n: cells, datasetCells: cells },
    shape: { ...plan.shape, cells, expression: { ...plan.shape.expression, entries } },
    facts: grown(plan.facts),
    selection: { ...plan.selection, facts: grown(plan.selection.facts) },
  }));
  const priceIn = (room, price = priceOfPlans) => {
    setWorkingSet('elsewhere', 0);
    const { allowanceBytes, workingSetBytes } = memoryReport();
    setWorkingSet('elsewhere', Math.max(0, allowanceBytes - workingSetBytes - room));
    return price(plans);
  };
  return { cells, priceIn };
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

test('a price hands the page\'s thread back between the plans it tries: the gangs a tight room leaves, and the sizes it looks for an offer of fewer cells at, which costs less than the run', async t => {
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
  const tight = await handedBack(() => priceIn(least));
  assert.equal(tight.price.workers, 1);
  assert.ok(tight.turns >= roomy.workers, `${tight.turns} turns, with ${roomy.workers} gangs tried`);
  const offered = await handedBack(() => priceIn(Math.floor(least / 2), priceWithOffer));
  const { limit, smaller, ms } = offered.price;
  assert.equal(limit?.what, 'memory');
  assert.ok(smaller.cells > 0 && smaller.cells < cells && smaller.peakBytes <= least / 2 && smaller.ms < ms, `${JSON.stringify(smaller)} of ${cells} cells in ${ms} ms`);
  assert.ok(offered.turns >= Math.floor(Math.log2(cells)), `${offered.turns} turns, a size halved each time`);
});

test('a run whose second part is sized by what its first finds is priced as a ceiling: at every room, no selection of genes the run may open on holds more, reads more or is priced longer; and a share of the cells, run and priced again, holds no more on no more workers than every cell at its selection', async t => {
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
    const entries = Math.round((5 * SLOT_ENTRIES * n) / cells);
    return {
      ...plan,
      ...(id === undefined ? {} : { id }),
      scope: { ...plan.scope, n, datasetCells: cells },
      shape: { ...plan.shape, cells: n, labelings: { samples: { ...plan.shape.labelings.samples, categories: samples } }, sized: { scope: n, cells: new Array(samples).fill(n / samples) }, expression: { ...plan.shape.expression, genes, selected: genes, entries } },
      facts: { ...plan.facts, rows: n, storedRows: n, entries, storedEntries: entries, entriesExact: false, geneCount: genes, selected: genes },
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
  const workers = new Set();
  for (let k = 0; k <= 12; k++) {
    const room = Math.ceil(least * (1 + k / 2));
    roomOf(room);
    const price = await priceOfPlans(plans);
    assert.equal(price.upTo, true);
    assert.equal(price.limit, null, `${room} bytes of room: it fits ${least}`);
    assert.ok(price.peakBytes <= room);
    for (const share of [0.01, 0.1, 0.3, 0.6, 1]) {
      const run = opened(share * genes);
      workers.add(run.workers);
      const reads = run.steps.reduce((sum, step) => sum + step.reads, 0);
      const what = `${share * genes} genes kept, on ${run.workers} workers in ${room} bytes`;
      assert.ok(run.peakBytes <= price.peakBytes, `${what}: holds ${run.peakBytes}, priced up to ${price.peakBytes}`);
      assert.ok(run.ms <= price.ms, `${what}: ${run.ms} ms, priced up to ${price.ms}`);
      assert.ok(reads <= price.matrixReads, `${what}: reads the matrix ${reads} times, priced up to ${price.matrixReads}`);
    }
  }
  assert.ok(workers.size > 3, `the selections open on gangs of ${[...workers].join(', ')}`);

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
  assert.equal(first.upTo, true, 'a first run is priced up to the most its selection can be');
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
  assert.equal(again.upTo, false);
  assert.ok(again.peakBytes >= held && again.peakBytes <= first.peakBytes, `${again.peakBytes} bytes, the run held ${held}, first priced up to ${first.peakBytes}`);
});

test('a run\'s chain stops before a plan whose pass reads a gene selection an earlier plan of it makes, and what follows is fed from there on', () => {
  const pass = { streams: { X: { matrix: 'matrix', order: 'scopeRow', genes: 'mask' } } };
  const reader = { id: 'reads', inputs: [{ role: 'matrix', kind: 'expression' }, { role: 'mask', kind: 'genes' }], kernel: { chain: () => ({ steps: [pass] }) } };
  const plain = { id: 'plain', inputs: [], kernel: { chain: () => ({ steps: [{}] }) } };
  const plan = (method, feeds = {}) => ({ method, feeds, resolved: {}, shape: {}, facts: method === reader ? {} : null });
  const plans = [plan(plain), plan(reader, { mask: { method: 0, output: 'selection' } }), plan(plain, { rep: { method: 1, output: 'latent' }, graph: { method: 0, output: 'x' } })];
  const { now, later } = chainSplit(plans);
  assert.deepEqual(now, plans.slice(0, 1));
  assert.deepEqual(later.map(each => each.feeds), [{}, { rep: { method: 0, output: 'latent' } }], 'the selection is read from the store; the latent is fed in the later chain');
  // A selection stored already, or one the first plan of the chain reads: one chain.
  assert.deepEqual(chainSplit([plan(reader), plan(plain, { rep: { method: 0, output: 'latent' } })]).later, []);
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
  assert.equal(priceLine(automatic), 'Needs PCA or a latent space');
  assert.ok(!priceLine(automatic).includes('X_custom'));
  // With nothing passed over, the same two steps are counted: two titles beside the time do not fit the sidebar.
  assert.match(priceLine({ ...automatic, passedOver: [] }), /^Needs 2 steps first · /);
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
  assert.match(priceLine(leiden), /^Needs 3 steps first · /);

  // A UMAP of a stored graph that names no latent space it holds is refused, naming the array it could not take.
  const graphed = await openComputePage(t, { dataset: { n, graph: true, latent: 'X_custom' } });
  await assert.rejects(graphed.compute.priceRun('compute.umap', {}), error => error instanceof ActionRefused && error.code === 'no-input' && error.message.includes('X_custom'));
});

test('a pseudotime is any numeric field of the cells; Automatic reads the newest computed one named like a pseudotime, else the file\'s best named', () => {
  const field = (key, kind = 'continuous', extra = {}) => ({ key, kind, ...extra });
  const state = {
    obsData: {
      fields: [
        field('n_genes'), field('latent_time'), field('clusters', 'category'), field('my_time', 'continuous', { _isUserDefined: true }),
        field('velocity_pseudotime'), field('dpt_pseudotime'), field('dpt_pseudotime_2'), field('total_counts'), field('shown', 'continuous', { _originalKey: 'palantir_pseudotime' }),
      ],
    },
  };
  const result = (id, keys) => ({ id, method: 'm', elements: keys.map(key => ({ slot: 'obs', key, modality: null })) });
  const none = { results: [], inputs: {} };
  // Every numeric field of the file and of computations, by the key a computation names it; a person's own is none.
  assert.deepEqual(pseudotimeCandidates(state, none).map(({ key }) => key),
    ['n_genes', 'latent_time', 'velocity_pseudotime', 'dpt_pseudotime', 'dpt_pseudotime_2', 'total_counts', 'palantir_pseudotime']);
  // Nothing computed: the file's best named (Palantir's before scanpy's before scVelo's).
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

test('on a dataset with no categorical field, the form of every method whose run cannot go without a labeling says what it needs first, and every other is priced', async t => {
  const page = await openComputePage(t, { dataset: { categorical: false, graph: true } });
  // The form's Automatic reads what the page finds: no labeling here, the view's embedding.
  const context = {
    labelingChoices: entry => ({ reads: automaticLabelingKey(page.state, entry.automatic) }),
    embeddingChoices: () => ({ reads: automaticEmbedding(page.state)?.key ?? null }),
  };
  const refused = [];
  const needs = [];
  for (const method of RESULT_METHODS.filter(each => each.inputs.some(input => input.kind === 'labeling'))) {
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
  // Said with where one is named: the option's label.
  const purity = neededOption(methodOf('label-purity'), methodOf('label-purity').options.defaults(), context);
  assert.ok(purity.sentence.includes(methodOf('label-purity').options.entry(purity.option).label), purity.sentence);
});

test('a form needs a root before a price is asked, then a pseudotime where the data holds none; the (i) names the root and the terminal states', () => {
  const method = defineMethod(EXAMPLE_SPEC);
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
  assert.equal(neededOption(method, rooted, holds('dpt_pseudotime')), null);
  assert.equal(neededOption(method, { ...rooted, pseudotime: 'latent_time' }, holds(null)), null, 'a pseudotime named needs nothing found');
  assert.equal(neededOption(methodOf('leiden'), methodOf('leiden').options.defaults(), holds(null)), null, 'a method that needs no option needs nothing');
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
  // The rows of the (i): the cell, or the earliest of its category until a price resolved it, and the terminal states.
  const rows = price => Object.fromEntries(chosenCellsRows(price, method, { ...rooted, terminal_states: { field: 'clusters', categories: ['Alpha', 'Beta'] } }).map(({ label, value }) => [label, value]));
  assert.deepEqual(rows(null), { Root: 'the earliest cell of Ductal, in clusters: found when it runs', 'Terminal states': 'Alpha, Beta, in clusters' });
  assert.equal(rows({ resolved: { root: { cell: 2201 } } }).Root, 'cell 2,201, the earliest of Ductal, in clusters');
  assert.equal(Object.fromEntries(chosenCellsRows(null, method, { ...rooted, root: { ...rooted.root, cell: 1834 } }).map(({ label, value }) => [label, value])).Root, 'cell 1,834 of Ductal, in clusters');
  assert.equal(Object.fromEntries(chosenCellsRows(null, method, rooted).map(({ label, value }) => [label, value]))['Terminal states'], 'found automatically');

  // A labeling of samples lists the fields named like samples first, best ranked first; any other, the file's order.
  const fields = ['cell_type', 'batch', 'leiden', 'sample_ID', 'donor'].map(key => ({ key }));
  const order = entry => labelingOrder(entry, fields).map(({ key }) => key);
  assert.deepEqual(order({ automatic: 'sample' }), ['donor', 'sample_ID', 'batch', 'cell_type', 'leiden']);
  assert.deepEqual(order({ explicitNone: { label: 'One sample', means: 'the cells are one sample' } }), order({ automatic: 'sample' }));
  assert.deepEqual(order({ automatic: 'cluster' }), ['cell_type', 'batch', 'leiden', 'sample_ID', 'donor']);
});

test('a method that reads a reference opens it at its plan: a link an agent names that the person has not seen asked about once, before anything is requested; its download asked about once its size is known; let go when refused', async t => {
  const method = defineMethod(EXAMPLE_REFERENCE_SPEC);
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
  const declined = error => error instanceof ActionRefused && error.code === 'declined';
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

/**
 * A search (`assets/js/app/compute/search.js`): what the plot's Cut and
 * Separate ask before they dispatch a step, end to end on a page with the
 * product's kernels on real threads (`helpers/compute-page.mjs`):
 *
 * - it answers what `leiden-search` gives in one thread for the cells the
 *   step it leads to would read (a refinement's categories, or every cell),
 *   on both transports; the step's clustering at the resolution it found
 *   splits the sides as the search judged them;
 * - it runs in its turn on the queue as a search and records, keeps and
 *   lands nothing;
 * - a search that would compute a step first is refused before it takes a
 *   place in the queue;
 * - stopped while it reads, or failing, it leaves nothing, and the chain's
 *   memory is given back;
 * - its price is the price of its chain.
 *
 * The search's own numbers (each rung, the judge, the two ladders) are
 * `numerics-leiden.test.mjs`'s.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { ActionRefused } from '../assets/js/app/actions/dispatcher.js';
import { indexOf } from '../assets/js/app/compute/computed-value.js';
import { LEIDEN_KERNEL } from '../assets/js/app/compute/kernels/leiden.js';
import { scopeRowsOf } from '../assets/js/app/compute/search.js';
import { COMPUTE_PART } from '../assets/js/app/worker-pool/kernel-run.js';
import { createCellIdentity } from '../assets/js/data/cell-identity.js';
import { memoryReport } from '../assets/js/data/memory-budget.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { LEIDEN } from '../assets/js/numerics/programs/leiden.js';
import { LEIDEN_SEARCH } from '../assets/js/numerics/programs/leiden-search.js';
import { isCancellation } from '../assets/js/utils/abort.js';
import { GROUPS, heard, keptIds, openComputePage, stepsOf } from './helpers/compute-page.mjs';

const N = 480;

/** The cells of a planted group (every fourth cell), ascending. */
const groupCells = group => Array.from({ length: N / GROUPS.length }, (_, at) => at * GROUPS.length + GROUPS.indexOf(group));

/** The planted graph (`plantedDataset`'s `graph`): within a group each cell is joined to the two before and after it there. */
function plantedGraph() {
  const indptr = new Int32Array(N + 1);
  const indices = [];
  for (let cell = 0; cell < N; cell++) {
    indices.push(...[-2, -1, 1, 2].map(step => cell + step * GROUPS.length).filter(other => other >= 0 && other < N));
    indptr[cell + 1] = indices.length;
  }
  return { indptr, indices: Int32Array.from(indices), data: new Float32Array(indices.length).fill(1) };
}

/** The search in one thread: `leiden-search` on the planted graph, read as the kernel reads it. */
function searchedInline({ ladder, refine, share, seed, subset, left, right }) {
  const { summary } = runInline(LEIDEN_SEARCH, {
    params: { ladder, refine, share, iterations: 2, randomness: 0.01, seed, subset: subset !== null },
    inputs: { ...plantedGraph(), selfWeight: new Float32Array(N), subset: subset === null ? new Int32Array(0) : Int32Array.from(subset), left: Int32Array.from(left), right: Int32Array.from(right) },
  });
  return LEIDEN_KERNEL.searched({ summaries: [{}, summary] });
}

const LADDER = Object.freeze([0.001, 0.01, 0.5, 2]);

/** A page of the planted dataset with its graph, its labeling of the groups loaded (the categories a cut refines). */
async function graphPage(t, isolated = true) {
  const page = await openComputePage(t, { isolated, dataset: { n: N, graph: true } });
  const codes = Int8Array.from({ length: page.n }, (_, cell) => cell % GROUPS.length);
  Object.assign(page.state.obsData.fields.find(each => (each._originalKey ?? each.key) === 'cell_type'), { categories: [...GROUPS], codes, loaded: true });
  return page;
}

/** Of the computed results, what can change: their ids and keys. */
const computedNow = page => [...indexOf(page.computed.value()).byId.keys()].sort();

for (const [transport, isolated] of [['shared', true], ['handed', false]]) {
  test(`${transport}: a cut's search answers what the program gives for the categories refined, records, keeps and lands nothing, and its step splits the sides`, async t => {
    const page = await graphPage(t, isolated);
    const { compute, history } = page;
    const events = heard(compute);
    const steps = stepsOf(history).length;
    const kept = await keptIds(page);
    const computed = computedNow(page);
    // A cut across group alpha: its first ten cells on one side, its last ten on the other.
    const alpha = groupCells('alpha');
    const sides = { left: alpha.slice(0, 10), right: alpha.slice(-10) };
    const params = { restrict_to: { field: 'cell_type', categories: ['alpha'] }, random_state: 3 };
    const asked = { ladder: LADDER, refine: 4, share: 0.6, sides };
    const answer = await compute.search.search('compute.leiden', params, asked);
    assert.deepEqual(answer, searchedInline({ ...asked, ...sides, seed: 3, subset: alpha }));
    assert.notEqual(answer.found, null, 'the chain of alpha splits its two ends apart');
    assert.ok(answer.rungs.length > LADDER.length, 'and the second ladder ran inside its bracket');
    assert.deepEqual(events.filter(event => !event.startsWith('progress')), ['queued leiden search', 'started leiden search', 'ended leiden search done']);
    assert.equal(stepsOf(history).length, steps, 'no step');
    assert.deepEqual(await keptIds(page), kept, 'nothing kept');
    assert.deepEqual(computedNow(page), computed, 'nothing landed');
    assert.equal(memoryReport().workingSet[COMPUTE_PART], undefined, 'the chain given back');

    // The step the gesture then dispatches clusters alpha at that resolution, as the run of its recipe does: its
    // labels split the sides as the search judged them.
    const step = runInline(LEIDEN, {
      params: { resolutions: [answer.found], iterations: 2, randomness: 0.01, seed: 3, subset: true },
      inputs: { ...plantedGraph(), selfWeight: new Float32Array(N), subset: Int32Array.from(alpha) },
    });
    const majorityOf = cells => {
      const counts = new Map();
      for (const cell of cells) {
        const label = step.outputs.labels[alpha.indexOf(cell)];
        counts.set(label, (counts.get(label) ?? 0) + 1);
      }
      return [...counts].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0];
    };
    const [left, leftHeld] = majorityOf(sides.left);
    const [right, rightHeld] = majorityOf(sides.right);
    const rung = answer.rungs.find(each => each.resolution === answer.found);
    assert.notEqual(left, right);
    assert.deepEqual([leftHeld / 10, rightHeld / 10, step.summary.clusters0], [rung.left, rung.right, rung.clusters]);
  });

  test(`${transport}: a separation's search reads every cell`, async t => {
    const page = await graphPage(t, isolated);
    const sides = { left: groupCells('beta').slice(0, 6), right: groupCells('gamma').slice(0, 6) };
    const asked = { ladder: [0.5, 1, 2], refine: 0, share: 0.6, sides };
    const answer = await page.compute.search.search('compute.leiden', {}, asked);
    // The default seed of the step it leads to.
    assert.deepEqual(answer, searchedInline({ ...asked, ...sides, seed: 0, subset: null }));
    // The groups share no edge: every rung holds them apart.
    assert.equal(answer.found, 0.5);
  });
}

test('a search that would compute a step first, or asked with a list of values, is refused before it takes a place in the queue; one that fails or is stopped leaves nothing', async t => {
  const bare = await openComputePage(t, { dataset: { n: N } });
  const asked = { ladder: LADDER, refine: 0, share: 0.6, sides: { left: [0], right: [1] } };
  const events = heard(bare.compute);
  await assert.rejects(bare.compute.search.search('compute.leiden', {}, asked), error => error instanceof ActionRefused && /^Compute neighbors first/.test(error.message));
  assert.deepEqual(events, [], 'no place in the queue');

  const page = await graphPage(t);
  const { compute, history } = page;
  const steps = stepsOf(history).length;
  const kept = await keptIds(page);
  const heardEnds = heard(compute);
  // A ladder: a search looks for one value.
  await assert.rejects(compute.search.search('compute.leiden', { resolutions: [0.5, 1] }, asked), error => error instanceof ActionRefused && /without a list/.test(error.message));
  // A cut whose side holds a cell of another category than the one refined: its program refuses the run.
  const alpha = groupCells('alpha');
  const cut = { restrict_to: { field: 'cell_type', categories: ['alpha'] } };
  await assert.rejects(compute.search.search('compute.leiden', cut, { ...asked, sides: { left: alpha.slice(0, 3), right: groupCells('beta').slice(0, 3) } }), /not among those clustered/);
  assert.equal(heardEnds.at(-1), 'ended leiden search failed');

  // Stopped while it reads the graph.
  const fill = page.adapter.fillGraph.bind(page.adapter);
  let release;
  let reached;
  const held = new Promise(resolve => { release = resolve; });
  const reading = new Promise(resolve => { reached = resolve; });
  page.adapter.fillGraph = async (...args) => { reached(); await held; return fill(...args); };
  const stop = new AbortController();
  const stopped = compute.search.search('compute.leiden', cut, { ...asked, sides: { left: alpha.slice(0, 3), right: alpha.slice(-3) }, signal: stop.signal });
  await reading;
  stop.abort();
  release();
  await assert.rejects(stopped, isCancellation);
  await compute.queue.whenIdle();
  page.adapter.fillGraph = fill;
  assert.equal(heardEnds.at(-1), 'ended leiden search cancelled');
  assert.equal(stepsOf(history).length, steps);
  assert.deepEqual(await keptIds(page), kept);
  assert.equal(memoryReport().workingSet[COMPUTE_PART], undefined);
  // And the queue goes on: the next search runs.
  const after = await compute.search.search('compute.leiden', cut, { ...asked, sides: { left: alpha.slice(0, 3), right: alpha.slice(-3) } });
  assert.equal(after.rungs.length, LADDER.length);
});

test('a search is priced as its chain, the step of the method it leads to', async t => {
  const page = await graphPage(t);
  const alpha = groupCells('alpha');
  const price = await page.compute.search.price('compute.leiden', { restrict_to: { field: 'cell_type', categories: ['alpha'] } }, {
    ladder: LADDER, refine: 4, share: 0.6, sides: { left: alpha.slice(0, 5), right: alpha.slice(-5) },
  });
  assert.deepEqual(price.steps.map(step => [step.method, step.why, step.reuse]), [['leiden', 'asked', false]]);
  assert.equal(price.cells, N);
  assert.ok(price.peakBytes > 0 && price.limit === null);
});

test('the sides are the scope rows of the cells of the view the scope holds, ascending, each once', () => {
  // Every cell open, every cell of the file in scope: a cell is its own row.
  const every = createCellIdentity({ nObs: 10 });
  assert.deepEqual([...scopeRowsOf(every, null, [7, 2, 2, 5])], [2, 5, 7]);
  // A scope of some cells: the row of each in it, the others left out.
  assert.deepEqual([...scopeRowsOf(every, Uint32Array.of(1, 4, 5, 9), [9, 0, 4, 5, 4])], [1, 2, 3]);
});

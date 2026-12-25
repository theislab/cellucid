/**
 * Kernel programs run from the page (`assets/js/app/worker-pool/kernel-run.js`)
 * on the page's worker pool (`worker-pool.js`, `pool-worker.js`), on real
 * threads (`helpers/node-pool-workers.mjs`), on shared memory and on
 * handed-over buffers:
 *
 * - a run gives the bytes one thread gives, on both transports;
 * - a chain's later step reads an earlier step's output in place, which is
 *   held through the steps between up to its last reader and no further (a
 *   read past that, or past a step that overwrites it, fails at once and
 *   says which output and which step); its arena
 *   is made and held by the gang's workers alone (no message the page posts
 *   or is posted holds it), on both transports, and is given back by ending
 *   them when the chain closes: its memory is counted until they are ended
 *   and no longer, and the next chain's steps start from zero in an arena
 *   of their own;
 * - a task sent to the pool while a gang runs is answered before the run
 *   ends; a run stops when asked (its workers ended), and the pool and its
 *   kept state go on; an arena the workers' engine refuses fails the run
 *   with the refusal, and the page lowers the memory it may use;
 * - a price follows the pool, what the page's frames taught, the room the
 *   memory model leaves and the rates measured, and says a limit;
 * - a short measure says the pace of a machine that ran nothing here or only
 *   small runs, a stalled one among them, until larger ones outweigh it; a
 *   chain that opens stops it;
 * - the pool holds one gang at a time, sends its tasks to workers outside
 *   it first, and never retires a held worker;
 * - what the page's frames teach lowers and raises the workers of a gang,
 *   and only a frame the page waited for with its thread free and nothing of
 *   its own being drawn teaches anything;
 * - a step that reads a stream gives the bytes of one thread on both
 *   transports, on the gang's share of the cores; a fill that fails is the
 *   run's error; the next chain after a run stopped mid-stream gives the
 *   bytes of one thread, and what the reader spent an entry is what plans
 *   read;
 * - a stream read on more than one traversal is read once where the room
 *   holds a traversal (the same bytes as a run that reads it each time), its
 *   slots priced and counted while the chain is open, its arena given back
 *   with the gang's workers on any path, and a room a byte too small for every copy of
 *   it (once on shared memory, once a worker handed over) reads it on every
 *   traversal, as its price says;
 * - an output stream a later step reads is held where the room holds all of
 *   it, read in place, on fewer workers where a smaller room holds it on
 *   those and the chain is over sooner; a room that holds it on none spills
 *   it, its blocks taken as they are written and the later step filled from
 *   them, with the bytes of one thread each way and a price that says
 *   which and counts the spill; a run whose taker fails, or that is stopped
 *   while it spills, settles the taker and the next chain runs as new;
 * - the engines' records of the browser spec are compared run by run.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { OperationType } from '../assets/js/app/analysis/operations/operations.js';
import { GeneRoute } from '../assets/js/app/analysis/data/gene-route.js';
import { forgetGangWorkers, learnFromFrames, setPageDrawingProbe, taughtGangWorkers, watchFrames } from '../assets/js/app/worker-pool/frame-watch.js';
import {
  COMPUTE_PART, KERNEL_RUNS_STORAGE_KEY, STATED_CROWDING, STATED_PACE_MOST, STATED_PHASE_NS, STATED_WORKER_START_MS, chainTransport, forgetKernelRuns, kernelPace, measureKernelPace, measuredKernelRuns, openChain, passEntryNs, passIntakeNs, runKernel,
} from '../assets/js/app/worker-pool/kernel-run.js';
import { learnMachinePace } from '../assets/js/app/worker-pool/pace-measure.js';
import { KERNEL_RUN } from '../assets/js/app/worker-pool/task-types.js';
import { getWorkerPool, poolWorkerCount } from '../assets/js/app/worker-pool/worker-pool.js';
import { memoryAllowanceBytes, memoryReport, resetMemoryModel, setWorkingSet } from '../assets/js/data/memory-budget.js';
import { planChain } from '../assets/js/numerics/engine/chain.js';
import { fillHandoff, fillStream, heldRows, readHandoff, rowsSource } from '../assets/js/numerics/engine/handoff.js';
import { ARENA_PAGE_BYTES, ARENA_REFUSED } from '../assets/js/numerics/engine/layout.js';
import { STREAM_SLOTS, inputLengthsOf, runInline, splitInputs } from '../assets/js/numerics/engine/inline.js';
import { DISTINCT_PRICED } from '../assets/js/numerics/pass/pearson.js';
import { defineProgram, rateOn, shapeOf, workAtMost, workOf } from '../assets/js/numerics/program.js';
import { loadPrograms } from '../assets/js/numerics/programs/index.js';
import { FORCEATLAS2 } from '../assets/js/numerics/programs/forceatlas2.js';
import { LABEL_SPREADING } from '../assets/js/numerics/programs/label-spreading.js';
import { LOGGED_TOTALS } from '../assets/js/numerics/programs/logged-totals.js';
import { NEIGHBOR_EXACT, exampleLatent } from '../assets/js/numerics/programs/neighbor-exact.js';
import { NEIGHBOR_SEARCH } from '../assets/js/numerics/programs/neighbor-search.js';
import { GRAPH_ORDER } from '../assets/js/numerics/programs/graph-order.js';
import { PCA_KRYLOV } from '../assets/js/numerics/programs/pca-krylov.js';
import { NEIGHBOR_WEIGHTS } from '../assets/js/numerics/programs/neighbor-weights.js';
import { PALANTIR_ORDER } from '../assets/js/numerics/programs/palantir-order.js';
import { SHORTEST_PATHS } from '../assets/js/numerics/programs/shortest-paths.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { priceChain } from './helpers/chain-price.mjs';
import { twin } from './helpers/numerics-twin.mjs';
import { sourcesPage } from './helpers/sources-page.mjs';
import { cancel, cancellationKind, isCancellation, onAbort } from '../assets/js/utils/abort.js';
import { MEMORIES_A_PAGE } from '../assets/js/utils/large-arrays.js';
import { heldMachine, holdMachine } from '../assets/js/utils/machine.js';
import { watchPageLeave } from '../assets/js/utils/page-leave.js';
import { determinismDifferences } from '../scripts/compare-determinism.mjs';
import { assertSameRun } from './helpers/compare-program.mjs';
import { closesSettled, promiseJobsRun, stallingFill } from './helpers/engine-events.mjs';
import { installToyPoolWorkers } from './helpers/node-gang.mjs';
import { installPoolWorkers } from './helpers/node-pool-workers.mjs';
import { standStillClock } from './helpers/page-clock.mjs';
import { TOY_CALLS, TOY_CHUNKS, TOY_MADE, TOY_PASS, TOY_ROWS_IN, TOY_ROWS_OUT, toyMatrix, toyRowsCut } from './helpers/toy-programs.mjs';
import { until } from './helpers/until.mjs';

/**
 * A pool of three workers, nothing learnt or measured; `isolated`: a page that shares memory with its workers;
 * `toys`: its workers run the toy programs as well (and grant no buffer of `grantsBelow` bytes or more; with `clock:
 * 'virtual'`, each worker's clock moves only by a toy's steps); `watch`: what
 * the test watches of the threads (`seen`, `ended`). Answers `ended`: every worker ended so far.
 */
function page(t, isolated, machine = {}, { toys = false, grantsBelow = null, clock = 'real', watch = {} } = {}) {
  /** @type {Set<unknown>} */
  const ended = new Set();
  const watching = { seen: watch.seen ?? null, loaded: watch.loaded ?? null, hold: watch.hold ?? null, ended: worker => {
    ended.add(worker);
    watch.ended?.(worker);
  } };
  if (toys) installToyPoolWorkers(t, watching, { grantsBelow, clock });
  else installPoolWorkers(t, watching);
  const before = Object.getOwnPropertyDescriptor(globalThis, 'crossOriginIsolated');
  Object.defineProperty(globalThis, 'crossOriginIsolated', { configurable: true, value: isolated });
  holdMachine({ cores: 5, gangWorkers: null, ...machine });
  forgetKernelRuns();
  forgetGangWorkers();
  resetMemoryModel();
  t.after(() => {
    getWorkerPool().terminate();
    holdMachine(null);
    resetMemoryModel();
    if (before === undefined) delete globalThis.crossOriginIsolated;
    else Object.defineProperty(globalThis, 'crossOriginIsolated', before);
  });
  assert.equal(chainTransport(), isolated ? 'shared' : 'handed');
  return { ended };
}

const TRANSPORTS = [['shared', true], ['handed', false]];

test('a pool worker loads the code of what it runs: the program of its run and no other, and the analysis tasks\' with its first analysis task', async t => {
  // Every chain ends its gang's workers and starts new ones, so what a worker loads to start is paid on every chain.
  const loaded = [];
  page(t, false, {}, { watch: { loaded: url => loaded.push(url) } });
  const example = NEIGHBOR_EXACT.examples[0];
  const run = await runKernel(NEIGHBOR_EXACT, { params: example.params, inputs: example.inputs(makeStream(1)) });
  assert.equal(run.made.workers, 3);
  const analysis = () => loaded.filter(url => url.includes('/assets/js/app/analysis/'));
  assert.ok(loaded.some(url => url.endsWith('/assets/js/numerics/engine/member.js')), 'the workers loaded the engine');
  const programs = loaded.filter(url => url.includes('/assets/js/numerics/programs/') && !url.endsWith('/index.js'));
  assert.deepEqual([...new Set(programs.map(url => url.slice(url.lastIndexOf('/') + 1)))], ['neighbor-exact.js'], 'the program of the run alone');
  assert.deepEqual(analysis(), [], 'no worker that ran kernels only loaded analysis code');
  assert.deepEqual(await getWorkerPool().execute('MARKERS_CLEAR_CONTEXT', {}), { released: false });
  assert.ok(analysis().some(url => url.endsWith('/assets/js/app/analysis/operations/worker-tasks.js')), 'an analysis task loads the tasks\' code');
});

/**
 * The members' runs the page has posted to its workers and that have not
 * answered yet, from what the threads are posted and post (`page`'s
 * `watch.seen`): `answered()` resolves once none is under way, which for a
 * run of a gang is once the gang is done.
 */
function membersRunning() {
  const running = new Set();
  const waiting = [];
  return {
    seen(message) {
      if (message?.type === KERNEL_RUN) running.add(message.requestId);
      else if (Object.hasOwn(Object(message), 'success') && running.delete(message.requestId) && running.size === 0) {
        for (const resolve of waiting.splice(0)) resolve();
      }
    },
    answered: () => (running.size === 0 ? Promise.resolve() : new Promise(resolve => waiting.push(resolve))),
  };
}

/** A function that fills a handoff from `view`, as a reader would. */
const filling = view => (target, signal) => fillHandoff(target, view, signal);

for (const [transport, isolated] of TRANSPORTS) {
  test(`${transport}: a run gives the bytes of one thread, and says how it was made`, async t => {
    page(t, isolated);
    for (const program of [NEIGHBOR_EXACT, NEIGHBOR_SEARCH]) {
      const example = program.examples[0];
      const inputs = example.inputs(makeStream(1));
      const first = runInline(program, { params: example.params, inputs, kernels: twin });
      const progress = [];
      const run = await runKernel(program, { params: example.params, inputs, onProgress: event => progress.push(event) });
      assertSameRun(first, run, `${program.id}, ${transport}`);
      assert.deepEqual({ ...run.made, ms: 0 }, { ms: 0, workers: 3, transport, memoryBits: 32 });
      assert.ok(run.made.ms > 0 && progress.length > 0);
    }
    assert.equal(memoryReport().workingSet[COMPUTE_PART], undefined, 'nothing is counted once the chain is closed');
  });

  test(`${transport}: an output stream comes back among the outputs as one thread's run answers it, held or spilled`, async t => {
    page(t, isolated);
    // Shortest paths (a WebAssembly program: the page's gang runs the binary, one thread here the twin): the rows `D`
    // its eight sources make, three a block.
    const example = SHORTEST_PATHS.examples[0];
    const inputs = example.inputs(makeStream(1));
    const first = runInline(SHORTEST_PATHS, { params: example.params, inputs, kernels: twin });
    // Its three blocks held (the room holds them), then spilled through slots of two, as said.
    assertSameRun(first, await runKernel(SHORTEST_PATHS, { params: example.params, inputs }), `${transport}, held`);
    assertSameRun(first, await runKernel(SHORTEST_PATHS, { params: example.params, inputs, slots: { D: 2 } }), `${transport}, spilled`);
    assert.equal(memoryReport().workingSet[COMPUTE_PART], undefined, 'nothing is counted once the chain is closed');
  });

  test(`${transport}: a later step reads an earlier step's output in place, held through the steps between and no further, a read past that failing at once; the arena is the gang's alone, counted until its workers are ended and given back with them`, async t => {
    /** Every arena a message between this thread and a worker held: a shared buffer of an arena's size at least. */
    const arenas = [];
    /** What the memory model counted of the chain when each worker was ended. */
    const countedAtEnd = [];
    const seen = message => {
      const walk = (value, depth) => {
        if (value === null || typeof value !== 'object' || depth > 8) return;
        const buffer = value instanceof WebAssembly.Memory ? value.buffer : value;
        if (typeof SharedArrayBuffer === 'function' && buffer instanceof SharedArrayBuffer) {
          if (buffer.byteLength >= ARENA_PAGE_BYTES) arenas.push(buffer.byteLength);
          return;
        }
        if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return;
        for (const item of Object.values(value)) walk(item, depth + 1);
      };
      walk(message, 0);
    };
    const { ended } = page(t, isolated, {}, { watch: { seen, ended: () => countedAtEnd.push(memoryReport().workingSet[COMPUTE_PART]) } });
    const latent = exampleLatent(makeStream(4), 500, 9);
    const between = exampleLatent(makeStream(6), 300, 9);
    // The distances of the first search are the latent of the last (500 rows of 6), which overwrites it; a search of
    // its own runs between them.
    const steps = [
      { program: NEIGHBOR_EXACT, params: { d: 9, k: 6 }, inputLengths: { latent: latent.length } },
      { program: NEIGHBOR_EXACT, params: { d: 9, k: 6 }, inputLengths: { latent: between.length } },
      { program: NEIGHBOR_SEARCH, params: { ...NEIGHBOR_SEARCH.examples[0].params, d: 6, k: 4 }, links: { latent: { step: 0, output: 'knnDistances' } } },
    ];
    const one = runInline(NEIGHBOR_EXACT, { params: steps[0].params, inputs: { latent }, kernels: twin });
    const two = runInline(NEIGHBOR_SEARCH, { params: steps[2].params, inputs: { latent: one.outputs.knnDistances }, kernels: twin });
    const read = async outputs => Object.fromEntries(await Promise.all(Object.entries(outputs).map(async ([name, handoff]) => [name, await readHandoff(handoff)])));
    // A read of an output the chain holds no longer fails at once: a later step took its place.
    const gone = { code: 'kernel-output-released' };

    for (const round of [1, 2]) {
      const price = priceChain(steps);
      const chain = await openChain(steps);
      assert.equal(chain.price.peakBytes, price.peakBytes);
      assert.equal(memoryReport().workingSet[COMPUTE_PART], price.peakBytes, 'counted while open');
      // Held through its last reader, the step between included; not past the step before one that overwrites it.
      assert.deepEqual([chain.heldUntil(0, 'knnIndices'), chain.heldUntil(0, 'knnDistances'), chain.heldUntil(1, 'knnDistances'), chain.heldUntil(2, 'knnIndices')], [0, 1, 1, 2]);
      const first = await chain.run(0, { inputs: { latent: filling(latent) } });
      let indices = null;
      // The store reads a step's output before a step that does not keep it starts: here, at once, in the second round.
      if (round === 2) indices = await readHandoff(first.outputs.knnIndices);
      await chain.run(1, { inputs: { latent: filling(between) } });
      if (round === 1) {
        // The distances the last step reads are held through the step between, and are read whole after it.
        assert.deepEqual(await readHandoff(first.outputs.knnDistances), one.outputs.knnDistances);
        // The indices no later step reads went with the step between: their read fails at once, and says why.
        await assert.rejects(readHandoff(first.outputs.knnIndices), gone);
      }
      const second = await chain.run(2);
      // The last step overwrote the distances: a read of them now fails at once.
      if (round === 2) await assert.rejects(readHandoff(first.outputs.knnDistances), gone);
      // Each round's steps start from zero in an arena of their own.
      assertSameRun(two, { summary: second.summary, outputs: await read(second.outputs) }, `the last step, ${transport}, round ${round}`);
      if (round === 2) assert.deepEqual(indices, one.outputs.knnIndices);
      assert.deepEqual(first.summary, one.summary);
      await assert.rejects(chain.run(1), { code: 'chain-step-order' });
      const workers = getWorkerPool().workers.slice(0, chain.price.workers);
      countedAtEnd.length = 0;
      await chain.close();
      await chain.close();
      // Given back: the workers that held it were ended, and the chain was counted until then and no longer.
      assert.ok(workers.every(worker => ended.has(worker)), `round ${round}: the gang's workers were ended`);
      assert.deepEqual(countedAtEnd, workers.map(() => price.peakBytes), `round ${round}: counted while its workers held it`);
      assert.equal(memoryReport().workingSet[COMPUTE_PART], undefined, `round ${round}: counted no longer`);
      assert.equal(memoryReport().shares.analysis.heldBytes, 0, `round ${round}: nothing kept beside the chain`);
    }
    assert.deepEqual(arenas, [], 'no arena crossed between this thread and a worker');
  });

  test(`${transport}: a read of an output whose workers are ended fails at once, however they ended: the chain closed, its run stopped, the pool gone`, async t => {
    page(t, isolated);
    const latent = exampleLatent(makeStream(4), 500, 9);
    // A second step that would take minutes, to be stopped.
    const long = exampleLatent(makeStream(2), 150_000, 8);
    const steps = [
      { program: NEIGHBOR_EXACT, params: { d: 9, k: 6 }, inputLengths: { latent: latent.length } },
      { program: NEIGHBOR_EXACT, params: { d: 8, k: 5 }, inputLengths: { latent: long.length } },
      { program: NEIGHBOR_SEARCH, params: { ...NEIGHBOR_SEARCH.examples[0].params, d: 6, k: 4 }, links: { latent: { step: 0, output: 'knnDistances' } } },
    ];
    const opened = async () => {
      const chain = await openChain(steps);
      const { outputs } = await chain.run(0, { inputs: { latent: filling(latent) } });
      return { chain, outputs };
    };
    const released = { code: 'kernel-output-released' };

    // Closed: a read begun after it, and one begun before that no piece of has come to.
    const closed = await opened();
    const pending = readHandoff(closed.outputs.knnIndices);
    const ending = assert.rejects(pending, released);
    await closed.chain.close();
    await ending;
    await assert.rejects(readHandoff(closed.outputs.knnDistances), released);

    // Stopped in a later step that keeps it: the read is canceled as the run was.
    const stopped = await opened();
    const stopper = new AbortController();
    const run = stopped.chain.run(1, { inputs: { latent: filling(long) }, signal: stopper.signal });
    cancel(stopper, 'user', 'Stopped.');
    await assert.rejects(run, isCancellation);
    await assert.rejects(readHandoff(stopped.outputs.knnDistances), error => cancellationKind(error) === 'user');
    await stopped.chain.close();

    // The pool ended between two steps.
    const lost = await opened();
    getWorkerPool().terminate();
    await promiseJobsRun();
    await assert.rejects(readHandoff(lost.outputs.knnDistances), released);
    await lost.chain.close().catch(() => {});
  });

  test(`${transport}: a stop that waits for a task of the gang's workers ends when the pool does`, async t => {
    // The answer of one task is kept from the page, so its worker stays busy and the stop waits for it.
    let holding = false;
    let heldBack = 0;
    page(t, isolated, {}, { watch: { hold: message => {
      if (!holding || message?.result?.count === undefined) return null;
      heldBack++;
      return new Promise(() => {});
    } } });
    const pool = getWorkerPool();
    const latent = exampleLatent(makeStream(2), 150_000, 8);
    const stopper = new AbortController();
    const chain = await openChain([{ program: NEIGHBOR_EXACT, params: { d: 8, k: 5 }, inputLengths: { latent: latent.length } }]);
    const run = chain.run(0, { inputs: { latent: filling(latent) }, signal: stopper.signal });
    run.catch(() => {});
    holding = true;
    const task = pool.executeOnWorker(0, OperationType.COMPUTE_SUMMARY_STATISTICS, { values: Float32Array.of(1, 2, 3) });
    task.catch(() => {});
    await until(() => heldBack > 0, 'the task was answered, and its answer kept back');
    stopper.abort();
    await promiseJobsRun();
    pool.terminate();
    await assert.rejects(run);
    await assert.rejects(task);
    await chain.close().catch(() => {});
  });

  test(`${transport}: an arena the workers' engine refuses fails its run with the refusal, and the page lowers what it may use`, async t => {
    // An engine with no room for an arena of a megabyte or more: the workers make the arena, so the refusal is theirs.
    page(t, isolated, {}, { toys: true, grantsBelow: 2 ** 20 });
    const data = Uint32Array.from({ length: 2 ** 20 }, (_, i) => i);
    const steps = [{ program: TOY_CHUNKS, params: { block: 4096, passes: 1 }, inputLengths: { data: data.length } }];
    const chain = await openChain(steps);
    const { arenaBytes } = planChain(steps, { transport, workers: chain.price.workers });
    assert.ok(arenaBytes > 2 ** 20 && arenaBytes < memoryAllowanceBytes(), 'an arena the page may use');
    await assert.rejects(chain.run(0, { inputs: { data: filling(data) } }), error => error instanceof RangeError && error.code === ARENA_REFUSED && error.bytes === arenaBytes);
    await chain.close();
    assert.deepEqual([memoryReport().refusedBytes, memoryReport().scale], [arenaBytes, 0.5], 'the allowance halves, as for any refused allocation');
    assert.equal(memoryReport().workingSet[COMPUTE_PART], undefined);
    assert.equal(getWorkerPool().isReady(), true, 'a refusal is no failure of the pool');
  });

  test(`${transport}: a task of the pool is answered while a gang runs; the run stops when asked and the pool goes on`, async t => {
    page(t, isolated);
    const pool = getWorkerPool();
    // A search that would take minutes: 150,000 cells against each other.
    const latent = exampleLatent(makeStream(2), 150_000, 8);
    const stopper = new AbortController();
    const chain = await openChain([{ program: NEIGHBOR_EXACT, params: { d: 8, k: 5 }, inputLengths: { latent: latent.length } }]);
    let ended = false;
    const run = chain.run(0, { inputs: { latent: filling(latent) }, signal: stopper.signal }).finally(() => {
      ended = true;
    });
    run.catch(() => {});
    // State a run keeps in every worker, then one task a worker: all three workers are members.
    assert.equal(pool.getStats().gangWorkers, 3);
    // Each member is one that has not answered, with how far it is where memory is shared.
    await until(() => pool.unanswered().length === 3, 'the members started');
    assert.deepEqual(pool.unanswered().map(({ worker, member, type, control }) => [worker, member, type, control?.length ?? null]), [0, 1, 2].map(member => [member, member, KERNEL_RUN, isolated ? 8 : null]));
    const values = Float32Array.from({ length: 1000 }, (_, i) => i);
    const answers = await Promise.all([0, 1, 2].map(worker => pool.executeOnWorker(worker, OperationType.COMPUTE_SUMMARY_STATISTICS, { values: values.slice() })));
    assert.equal(ended, false, 'the kernel still runs');
    for (const answer of answers) assert.equal(answer.count, 1000);
    const any = await pool.execute(OperationType.COMPUTE_SUMMARY_STATISTICS, { values: values.slice() });
    assert.equal(any.count, 1000);
    assert.equal(ended, false);

    stopper.abort();
    await assert.rejects(run, isCancellation);
    await assert.rejects(chain.run(0, { inputs: { latent: filling(latent) } }), { code: 'chain-ended' });
    await chain.close();
    assert.equal(pool.getStats().gangWorkers, 0);
    assert.deepEqual(pool.unanswered(), []);
    assert.equal(pool.isReady(), true, 'a stop is no failure of the pool');
    assert.equal((await pool.execute(OperationType.COMPUTE_SUMMARY_STATISTICS, { values })).count, 1000);
    // And a run after it is whole.
    const example = NEIGHBOR_EXACT.examples[1];
    const inputs = example.inputs(makeStream(1));
    assertSameRun(runInline(NEIGHBOR_EXACT, { params: example.params, inputs, kernels: twin }), await runKernel(NEIGHBOR_EXACT, { params: example.params, inputs }), 'after a stop');
  });
}

test('a price follows the pool, the frames, the room and the rates, and names a limit', async t => {
  page(t, true);
  const latent = exampleLatent(makeStream(3), 4000, 12);
  const steps = [{ program: NEIGHBOR_SEARCH, params: { ...NEIGHBOR_SEARCH.examples[0].params, d: 12, k: 5 }, inputLengths: { latent: latent.length } }];
  const shared = priceChain(steps);
  assert.equal(shared.workers, 3);
  assert.equal(shared.transport, 'shared');
  assert.equal(shared.memoryBits, 32);
  assert.equal(shared.limit, null);
  assert.equal(shared.roomBytes, memoryAllowanceBytes());
  assert.equal(shared.estimated, true, 'nothing was measured on this machine yet');
  assert.equal(measuredKernelRuns(), null);
  // Until then a price is made of the rates the program states and the engine's parts a run and a call: more work,
  // more time, the parts that do not grow with it the same.
  assert.ok(shared.ms > 0);
  const twice = priceChain([{ ...steps[0], inputLengths: { latent: 2 * latent.length } }]);
  assert.equal(twice.startMs, shared.startMs, 'one state of the pool: the same start');
  const fixedMs = workOf(NEIGHBOR_SEARCH, shapeOf(NEIGHBOR_SEARCH, steps[0].params, steps[0].inputLengths), steps[0].params)
    .reduce((sum, { calls }) => sum + (calls > 0 ? STATED_PHASE_NS.shared.run + calls * STATED_PHASE_NS.shared.call : 0), 0) / 1e6;
  assert.ok(twice.ms - twice.startMs - fixedMs > 1.9 * (shared.ms - shared.startMs - fixedMs));

  // Handed over, every worker holds the arena, and the gang the pieces two calls in a row write travel in.
  Object.defineProperty(globalThis, 'crossOriginIsolated', { configurable: true, value: false });
  const handed = priceChain(steps);
  assert.equal(handed.transport, 'handed');
  const mesh = planChain(steps, { transport: 'handed', workers: handed.workers }).meshBytes;
  assert.ok(mesh > 0);
  const arenas = handed.peakBytes - mesh;
  assert.ok(arenas > 2 * shared.peakBytes && arenas < 3 * shared.peakBytes + 1, 'an arena a worker, less the scratch of the others');
  // What the frames taught, and what a program takes at most.
  holdMachine({ cores: 5, gangWorkers: 2 });
  assert.equal(priceChain(steps).workers, 2);
  holdMachine({ cores: 12, gangWorkers: null });
  getWorkerPool().terminate();
  assert.equal(priceChain(steps).workers, NEIGHBOR_SEARCH.workers('handed', 10), 'the search runs on six workers at most where no memory is shared');
  // Where each worker has a WebAssembly memory of its own, no more than a page may have beside its decoders'.
  const exact = [{ program: NEIGHBOR_EXACT, params: { ...NEIGHBOR_EXACT.examples[0].params, d: 12, k: 5 }, inputLengths: { latent: latent.length } }];
  holdMachine({ cores: 256, gangWorkers: null });
  getWorkerPool().terminate();
  assert.equal(priceChain(exact).workers, (2 * MEMORIES_A_PAGE) / 3);
  Object.defineProperty(globalThis, 'crossOriginIsolated', { configurable: true, value: true });
  assert.equal(priceChain(exact).workers, 254, 'on shared memory they have one between them');
  Object.defineProperty(globalThis, 'crossOriginIsolated', { configurable: true, value: false });
  holdMachine({ cores: 5, gangWorkers: null });
  getWorkerPool().terminate();

  // The room: fewer workers hold fewer arenas; when one does not fit, the price says so and is still a price.
  const one = priceChain(steps).peakBytes / 3;
  setWorkingSet('elsewhere', memoryAllowanceBytes() - Math.ceil(2.5 * one));
  const tight = priceChain(steps);
  assert.equal(tight.workers, 2);
  assert.equal(tight.limit, null);
  setWorkingSet('elsewhere', memoryAllowanceBytes() - Math.ceil(0.5 * one));
  const over = priceChain(steps);
  assert.equal(over.workers, 1);
  assert.equal(over.limit.what, 'memory');
  assert.match(over.limit.words, /^This needs [\d.]+ [KMG]?B of memory on one worker/);
  // Of a chain whose lengths are the most a step can make (a second part's), the same memory is what it may need.
  const bounded = priceChain(steps, { bounded: true });
  assert.deepEqual([bounded.workers, bounded.peakBytes, bounded.limit.what], [over.workers, over.peakBytes, 'memory']);
  assert.equal(bounded.limit.words, over.limit.words.replace(/^This needs/, 'This may need up to'));
  setWorkingSet('elsewhere', 0);

  // A run measures its phases: the next price is made of them.
  Object.defineProperty(globalThis, 'crossOriginIsolated', { configurable: true, value: true });
  await runKernel(NEIGHBOR_SEARCH, { params: steps[0].params, inputs: { latent } });
  await closesSettled();
  const rates = measuredKernelRuns();
  assert.ok(Object.keys(rates).length > 0 && Object.keys(rates).every(key => key.startsWith('neighbor-search.')) && Object.values(rates).every(runs => runs.length === 1 && runs[0][2] >= 0));
  const measured = priceChain(steps);
  assert.equal(measured.estimated, false);
  assert.ok(measured.ms > 0 && measured.steps.length === 1 && measured.steps[0].ms === measured.ms);
  assert.ok(Object.keys(rates).every(key => /@[13]$/.test(key)), 'each phase under the workers it ran on: the gang\'s three, or one');
  // Fewer workers, which no run was on: an estimate from the three that ran, the measured time divided among fewer.
  holdMachine({ cores: 5, gangWorkers: 2 });
  const fewer = priceChain(steps);
  assert.equal(fewer.workers, 2);
  assert.equal(fewer.estimated, true);
  assert.ok(fewer.ms > measured.ms);
  // Once a run was on two, two is priced from its own time, and three still from its own.
  await runKernel(NEIGHBOR_SEARCH, { params: steps[0].params, inputs: { latent } });
  await closesSettled();
  assert.equal(priceChain(steps).estimated, false);
  assert.ok(Object.keys(measuredKernelRuns()).some(key => key.endsWith('@2')));
  holdMachine({ cores: 5, gangWorkers: null });
  assert.equal(priceChain(steps).estimated, false);

  // Held, the runs are the held ones. Every phase held as a run of the step's own calls and count taking `ms(workers)`,
  // for each number of workers in `ran`:
  const phases = [...new Set(Object.keys(rates).map(key => key.slice(0, key.lastIndexOf('@'))))];
  const S = shapeOf(NEIGHBOR_SEARCH, steps[0].params, steps[0].inputLengths);
  const shapes = Object.fromEntries(workOf(NEIGHBOR_SEARCH, S, steps[0].params).map(({ phase, calls, count }) => [`neighbor-search.${phase}`, [calls, count]]));
  const priceWith = (ran, ms) => {
    holdMachine({ cores: 5, gangWorkers: null, kernelRuns: Object.fromEntries(phases.flatMap(phase => ran.map(workers => [`${phase}@${workers}`, [[...shapes[phase], ms(workers)]]]))) });
    return priceChain(steps);
  };
  const said = priceWith([1, 2, 3], () => 3);
  assert.notEqual(said.ms, measured.ms);
  assert.equal(said.estimated, false);
  const near = (price, other, what) => assert.ok(Math.abs(price.ms - other.ms) <= 1e-9 * other.ms, `${what}: ${price.ms} against ${other.ms}`);
  // Three workers never ran. From one number that did: its time, divided among the workers.
  const fromOne = priceWith([4], () => 8);
  assert.equal(fromOne.estimated, true);
  near(fromOne, priceWith([1, 2, 3], workers => 32 / workers), 'one number of workers ran');
  // From several: a part every run has and a part divided among the workers, fitted to them.
  const fitted = priceWith([1, 2, 4], workers => 2 + 8 / workers);
  assert.equal(fitted.estimated, true);
  near(fitted, priceWith([1, 2, 3], workers => 2 + 8 / workers), 'a fixed and a divided part');
  // More workers that took no less: nothing is divided. Less than a divided part alone would: all of it is.
  near(priceWith([1, 2, 4], workers => ({ 1: 4, 2: 5, 4: 6 })[workers]), priceWith([1, 2, 3], workers => ({ 1: 4, 2: 5, 3: 5 })[workers]), 'no divided part');
  const divided = (12 + 5 / 2 + 1 / 4) / (1 + 1 / 4 + 1 / 16);
  near(priceWith([1, 2, 4], workers => ({ 1: 12, 2: 5, 4: 1 })[workers]), priceWith([1, 2, 3], workers => ({ 1: 12, 2: 5, 3: divided / 3 })[workers]), 'no fixed part');
});

/** A step run as a chain of its own, its inputs filled from arrays and stream sources, once its gang is given back. */
async function runFrom(step, { arrays, sources }) {
  const chain = await openChain([step]);
  try {
    const fills = {
      ...Object.fromEntries(Object.entries(arrays).map(([name, view]) => [name, (target, stop) => fillHandoff(target, view, stop)])),
      ...Object.fromEntries(Object.entries(sources).map(([name, source]) => [name, (target, stop) => fillStream(target, source, stop)])),
    };
    return await chain.run(0, { inputs: fills });
  } finally {
    await chain.close();
    await closesSettled();
  }
}

test('a step whose work the data decide is priced up to its most until the page ran its result\'s recipe, then at the work that run did, which is what the run is measured at; another result of it is priced up to its most', async t => {
  page(t, true);
  assert.equal(priceChain([{ program: NEIGHBOR_EXACT, params: { d: 4, k: 3 }, inputLengths: { latent: 400 } }]).upTo, false);
  // Label spreading stops at the first step whose change is small, Palantir at the first refinement that leaves the
  // pseudotime in place: on these examples, each before its most.
  const decided = [
    { program: LABEL_SPREADING, phase: 'step', most: params => params.maxIter, took: summary => summary.steps },
    { program: PALANTIR_ORDER, phase: 'update', most: params => params.maxIterations - 1, took: summary => summary.iterations },
  ];
  for (const { program, phase, most, took } of decided) {
    const example = program.examples[0];
    const inputs = example.inputs(makeStream(5));
    const params = example.params;
    const { arrays, sources, streams } = splitInputs(program, inputs, params);
    const lengths = inputLengthsOf(arrays);
    const S = shapeOf(program, params, lengths, streams, Object.fromEntries(Object.keys(streams).map(name => [name, STREAM_SLOTS])));
    const stated = workOf(program, S, params).find(each => each.phase === phase);
    assert.equal(workAtMost(program, S, params), true, program.id);
    // The step as a run lays it out: part of one result, named by its recipe's id (`app/compute/chain.js` `runChain`).
    const step = recipe => ({ program, params, inputLengths: lengths, streams, ...(recipe === null ? {} : { recipe }) });
    const made = { id: `${program.id}-result`, step: 0 };
    const first = priceChain([step(made)]);
    assert.equal(first.upTo, true, `${program.id}: a price of a step whose work the data decide is of the most`);
    const { summary } = await runFrom(step(made), { arrays, sources });
    assert.ok(took(summary) >= 1 && took(summary) < most(params), `${program.id} stopped at ${took(summary)} of ${most(params)}`);
    // Measured at the work it did, not the most: the next price of the most is its time a step, as many times as the most.
    const runs = measuredKernelRuns();
    const [key] = Object.keys(runs).filter(each => each.startsWith(`${program.id}.${phase}@`));
    const [[calls, count]] = runs[key];
    const done = workOf(program, S, params, summary).find(each => each.phase === phase);
    assert.deepEqual([calls, count], [done.calls, done.count], program.id);
    assert.equal(done.count * most(params), stated.count * took(summary), program.id);
    assert.equal(done.calls * most(params), stated.calls * took(summary), program.id);
    // The same result's recipe again is priced at the work its run did. Another result of the same program and params
    // (on other cells, with another seed or other inputs: another recipe id) and a step of no one result are priced at
    // their most.
    const again = priceChain([step(made)]);
    const another = priceChain([step({ id: `${program.id}-another`, step: 0 })]);
    const none = priceChain([step(null)]);
    assert.deepEqual([again.upTo, another.upTo, none.upTo], [false, true, true], program.id);
    assert.equal(another.ms, none.ms, `${program.id}: another result is priced at the most, as one of no result is`);
    assert.ok(again.ms < another.ms, `${program.id}: the same recipe priced ${again.ms} ms, another at its most ${another.ms}`);
  }
});

test('PCA of Pearson residuals is priced at the totals a price takes many cells to share, and measured at those the run counted', async t => {
  page(t, true);
  const example = PCA_KRYLOV.examples.find(({ params }) => params.values === 'pearson_residuals');
  const { params } = example;
  const inputs = example.inputs(makeStream(5));
  const { arrays, sources, streams } = splitInputs(PCA_KRYLOV, inputs, params);
  const lengths = inputLengthsOf(arrays);
  const S = shapeOf(PCA_KRYLOV, params, lengths, streams, Object.fromEntries(Object.keys(streams).map(name => [name, STREAM_SLOTS])));
  const ofNoEntry = (shape, done) => workOf(PCA_KRYLOV, shape, params, done).find(({ phase }) => phase === 'residualBasis').count;
  // Few cells may hold a total each; a million more cells share the totals of the first thousands.
  const cells = n => ofNoEntry({ ...S, n });
  assert.equal(cells(90) / 90, cells(1) / 1);
  assert.equal(cells(1_000_000), cells(DISTINCT_PRICED));
  const { summary } = await runFrom({ program: PCA_KRYLOV, params, inputLengths: lengths, streams }, { arrays, sources });
  const totals = new Set(arrays.totals.filter(Number.isFinite));
  assert.ok(totals.size < S.n, 'the example has cells that share a total');
  assert.equal(summary.groups, totals.size);
  const [key] = Object.keys(measuredKernelRuns()).filter(each => each.startsWith('pca-krylov.residualBasis@'));
  const [[, count]] = measuredKernelRuns()[key];
  assert.equal(count, ofNoEntry(S, summary));
  assert.equal(count / totals.size, cells(1));
});

test('a run whose work the data decide without a bound is priced as estimated and measured at the work it did: ForceAtlas2\'s walks at their visits, in 2D and 3D', async t => {
  page(t, true);
  for (const example of FORCEATLAS2.examples.slice(0, 2)) {
    forgetKernelRuns();
    const inputs = example.inputs(makeStream(5));
    const { params } = example;
    const lengths = Object.fromEntries(Object.entries(inputs).map(([name, values]) => [name, values.length]));
    const S = shapeOf(FORCEATLAS2, params, lengths);
    assert.equal(workAtMost(FORCEATLAS2, S, params), false, 'an estimate, not a bound');
    const { summary } = await runKernel(FORCEATLAS2, { params, inputs });
    await closesSettled();
    const repel = done => workOf(FORCEATLAS2, S, params, done).find(each => each.phase === 'repel');
    const [key] = Object.keys(measuredKernelRuns()).filter(each => each.startsWith('forceatlas2.repel@'));
    const [[calls, count]] = measuredKernelRuns()[key];
    assert.deepEqual([calls, count], [repel(summary).calls, repel(summary).count], `${params.dim}D: measured at the visits made`);
    assert.notEqual(count, repel(undefined).count, `${params.dim}D: not at the estimate`);
  }
});

test('a step that reads what an earlier one makes is priced and measured by what that is expected to hold, on the memory of all it can hold', async t => {
  page(t, true);
  // A list of eight elements of which two are filled, and a step whose work is the elements it reads.
  const program = (id, shape, buffers, from) => defineProgram({
    id, wasm: false, shape, buffers,
    phases: {
      fill: {
        units: () => 1, scratch: [], writes: (S, a, u, P, into) => into.write('out', 0, S.n), sends: (S, b) => b.out,
        run(c) { for (let i = 0; i < c.S.n; i++) c.v.out[i] = from(c, i); },
      },
    },
    *plan() {
      yield ['fill'];
      return { summary: {} };
    },
    work: S => [{ phase: 'fill', count: 1e9 * S.n, calls: 1 }],
    rates: { shared: { fill: 1 }, handed: { fill: 1 } },
  });
  const maker = program('expected-maker', () => ({ n: 8 }), S => ({ out: { type: 'i32', length: S.n, role: 'output', expected: 2 } }), (c, i) => i);
  const reader = program(
    'expected-reader', (params, lengths) => ({ n: lengths.list }),
    S => ({ list: { type: 'i32', length: S.n, role: 'input' }, out: { type: 'i32', length: S.n, role: 'output' } }), (c, i) => c.v.list[i],
  );
  const alone = list => priceChain([{ program: reader, params: {}, inputLengths: { list } }]);
  const chain = priceChain([{ program: maker, params: {}, inputLengths: {} }, { program: reader, params: {}, inputLengths: {}, links: { list: { step: 0, output: 'out' } } }]);
  const made = priceChain([{ program: maker, params: {}, inputLengths: {} }]);
  const reading = (chain.ms - chain.startMs) - (made.ms - made.startMs);
  const stated = price => price.ms - price.startMs;
  assert.ok(Math.abs(reading - stated(alone(2))) < 1, `the reader of a list expected to hold two: ${reading} ms, of a list of two ${stated(alone(2))}`);
  assert.ok(stated(alone(8)) > 3 * reading);

  // A graph of neighbours has room for two entries a neighbour listed and holds fewer, and its order reads them all.
  const example = NEIGHBOR_WEIGHTS.examples[0];
  const lists = example.inputs(makeStream(5));
  const steps = [
    { program: NEIGHBOR_WEIGHTS, params: example.params, inputLengths: Object.fromEntries(Object.entries(lists).map(([name, values]) => [name, values.length])) },
    { program: GRAPH_ORDER, params: {}, inputLengths: { selfWeight: 0 }, links: { indptr: { step: 0, output: 'indptr' }, indices: { step: 0, output: 'indices' } } },
  ];
  const [weights, order] = planChain(steps, { transport: 'shared', workers: 3 }).steps;
  assert.equal(order.S.entriesMost, 2 * lists.knnIndices.length, 'laid out for all the graph can hold');
  const opened = await openChain(steps);
  try {
    const { summary } = await opened.run(0, { inputs: Object.fromEntries(Object.entries(lists).map(([name, values]) => [name, filling(values)])) });
    await opened.run(1, { inputs: { selfWeight: filling(new Float32Array(0)) } });
    const { n } = order.S;
    const { expected } = weights.specs.indices;
    const [[, count]] = measuredKernelRuns()['graph-order.components@1'];
    assert.equal(count, n + expected);
    assert.ok(Math.abs(expected / summary.entries - 1) < 0.2, `${expected} entries expected of a graph that held ${summary.entries}`);
  } finally {
    await opened.close();
  }
});

test('a ceiling allows for the most work or for a slow machine where a phase says what most runs do of its most, with the time of that beside it, and for both where it says only the most', t => {
  page(t, true);
  const stated = work => {
    const program = defineProgram({
      id: 'ceiling-probe', wasm: false, shape: () => ({ n: 1 }), buffers: S => ({ out: { type: 'i32', length: S.n, role: 'output' } }),
      phases: { fill: { units: () => 1, scratch: [], writes: (S, a, u, P, into) => into.write('out', 0, S.n), sends: (S, b) => b.out, run(c) { c.v.out[0] = 1; } } },
      *plan() {
        yield ['fill'];
        return { summary: {} };
      },
      work: () => [{ phase: 'fill', calls: 1, ...work }],
      rates: { shared: { fill: 1 }, handed: { fill: 1 } },
    });
    const at = kernelPace => {
      holdMachine({ ...heldMachine(), kernelPace });
      const { ms, startMs, upTo, usualMs } = priceChain([{ program, params: {}, inputLengths: {} }]);
      return { seconds: Math.round((ms - startMs) / 1000), upTo, usual: usualMs === null ? null : Math.round((usualMs - startMs) / 1000) };
    };
    return [at(null), at(1), at(3)];
  };
  const ceiling = (seconds, usual = null) => ({ seconds, upTo: true, usual });
  const count = 1e11;
  assert.deepEqual(stated({ count }), [100, 100, 300].map(seconds => ({ seconds, upTo: false, usual: null })), 'work that is known: at the stated pace, then the machine\'s');
  assert.deepEqual(stated({ count, atMost: true }), [ceiling(100 * STATED_PACE_MOST), ceiling(100), ceiling(300)]);
  // Its most, far past what most runs do: at the stated pace. Not so far: what most do, on a slow machine.
  assert.deepEqual(stated({ count, atMost: true, expected: 0.1 * count }), [ceiling(100, 10), ceiling(100, 10), ceiling(300, 30)]);
  assert.deepEqual(stated({ count, atMost: true, expected: 0.8 * count }), [ceiling(80 * STATED_PACE_MOST, 80), ceiling(100, 80), ceiling(300, 240)]);
});

test('while a chain is open its memory is taken, once what its run held before is bounded, and a price for once it is closed (what it makes, made again) counts that memory given back', async t => {
  page(t, true);
  const latent = exampleLatent(makeStream(5), 4000, 12);
  const steps = [{ program: NEIGHBOR_SEARCH, params: { ...NEIGHBOR_SEARCH.examples[0].params, d: 12, k: 5 }, inputLengths: { latent: latent.length } }];
  // A room that holds the chain once.
  setWorkingSet('elsewhere', memoryAllowanceBytes() - Math.ceil(1.5 * priceChain(steps).peakBytes));
  t.after(() => setWorkingSet('elsewhere', 0));
  const alone = priceChain(steps);
  assert.equal(alone.limit, null);
  // What the run holds as the chain opens is let go first: the two are never counted together.
  const ownBytes = Math.ceil(1.2 * alone.peakBytes);
  setWorkingSet('held before', ownBytes);
  t.after(() => setWorkingSet('held before', 0));
  const counted = [];
  const chain = await openChain(steps, {
    ownBytes,
    async bound(passBytes) {
      counted.push(memoryReport().workingSet[COMPUTE_PART] ?? 0, passBytes(0, 'latent'));
      setWorkingSet('held before', 0);
    },
  });
  try {
    assert.deepEqual([counted, chain.price.peakBytes], [[0, 0], alone.peakBytes], 'planned in all the room there is, and counted once that is free');
    const meanwhile = priceChain(steps);
    assert.ok(meanwhile.workers < alone.workers || meanwhile.limit !== null, 'while it is open, its memory is taken');
    const after = priceChain(steps, { ownBytes: chain.price.peakBytes });
    assert.deepEqual([after.workers, after.peakBytes, after.limit], [alone.workers, alone.peakBytes, null]);
  } finally {
    await chain.close();
  }
});

test('a price before any run is made of the rates a program states for the page\'s transport, its phases\' warm-up, and the engine\'s parts: a run, a call on the gang\'s members, and the call\'s partials merged; a phase that runs on the first worker where no memory is shared has that one worker', t => {
  page(t, true);
  // Eight counts of work in four units, each unit with five partial values, called twice: on the pool's three
  // workers, one takes two of the units, so the call takes half of what one worker states; the run adds the engine's part, and each call its part
  // for a gang of three (two members past the first) and its twenty partial values merged; the program states what
  // the phase's code takes to come up to speed once a run.
  const probeOf = first => defineProgram({
    id: `priced-probe-${first}`,
    wasm: false,
    shape: () => ({ n: 8 }),
    buffers: S => ({ out: { type: 'i32', length: S.n, role: 'output' } }),
    phases: {
      fill: {
        units: () => 4, first, scratch: [], partial: 5, writes: (S, a, u, P, into) => into.write('out', 2 * u, 2 * u + 2), sends: (S, b) => b.out,
        run(c, u) { c.v.out[2 * u] = u; c.part[0] = u; },
      },
    },
    *plan() {
      yield ['fill'];
      yield ['fill'];
      return { summary: {} };
    },
    work: () => [{ phase: 'fill', count: 8, calls: 2 }],
    rates: { shared: { fill: 3 }, handed: { fill: 12 } },
    warmup: { fill: 7_000_000 },
  });
  const steps = [{ program: probeOf(false), params: {}, inputLengths: {} }];
  const onFirst = [{ program: probeOf(true), params: {}, inputLengths: {} }];
  const stated = (transport, rate, members, share = 1 / 2) => {
    const { run, call, member, partial } = STATED_PHASE_NS[transport];
    return (run + 7_000_000 + 2 * (call + (members - 1) * member + 4 * 5 * partial) + 8 * rate * share) / 1e6;
  };
  const shared = priceChain(steps);
  assert.deepEqual([shared.transport, shared.workers, shared.estimated], ['shared', 3, true]);
  assert.equal(shared.ms, shared.startMs + stated('shared', 3, 3));
  assert.equal(priceChain(onFirst).ms, shared.ms, 'on shared memory every worker takes its units');
  Object.defineProperty(globalThis, 'crossOriginIsolated', { configurable: true, value: false });
  const handed = priceChain(steps);
  assert.deepEqual([handed.transport, handed.workers, handed.estimated], ['handed', 3, true]);
  assert.equal(handed.ms, handed.startMs + stated('handed', 12, 3));
  assert.equal(priceChain(onFirst).ms, handed.startMs + stated('handed', 12, 3, 1), 'handed over, the first alone');
  // On a gang of one, no member past the first: the call's part alone, and the count whole on the one worker.
  holdMachine({ cores: 5, gangWorkers: 1 });
  const alone = priceChain(steps);
  assert.equal(alone.workers, 1);
  const { run, call, partial } = STATED_PHASE_NS.handed;
  assert.equal(alone.ms, alone.startMs + (run + 7_000_000 + 2 * (call + 4 * 5 * partial) + 8 * 12) / 1e6);
});

test('a phase whose workers slow each other is priced at its rate on the workers it runs on: a unit alone at its rate alone, a ladder of units at once each slowed by the others; measured on one number of workers, another is priced slowed as the rate says', t => {
  page(t, true);
  // One unit a resolution, a worker a unit, the pool's three at most; a hundred billion counts a unit, so the engine's
  // parts a run and a call are a few parts in a hundred million of the price.
  const gang = { alone: 100, perOther: 30 };
  const probe = rate => defineProgram({
    id: `gang-probe-${typeof rate}`,
    wasm: false,
    shape: params => ({ units: params.units }),
    buffers: S => ({ out: { type: 'i32', length: S.units, role: 'output' } }),
    phases: {
      fill: {
        units: S => S.units, scratch: [], writes: (S, a, u, P, into) => into.write('out', u, u + 1), sends: (S, b) => b.out,
        run(c, u) { c.v.out[u] = u; },
      },
    },
    *plan() {
      yield ['fill'];
      return { summary: {} };
    },
    workers: (transport, poolSize, S) => Math.min(poolSize, S.units),
    work: S => [{ phase: 'fill', count: 1e11 * S.units, calls: 1 }],
    rates: { shared: { fill: rate }, handed: { fill: rate } },
  });
  const slowed = probe(gang);
  const even = probe(gang.alone);
  const priced = (program, units) => priceChain([{ program, params: { units }, inputLengths: {} }]);
  assert.equal(priced(slowed, 1).ms, priced(even, 1).ms, 'one unit alone: its rate alone');
  const ladder = priced(slowed, 3);
  assert.equal(ladder.workers, 3);
  assert.ok(Math.abs(ladder.ms - priced(even, 3).ms - (1e11 * 2 * gang.perOther) / 1e6) < 1e-6, 'three at once: each slowed by the two beside it');
  // Measured only as a ladder of three: one unit alone is priced from it at the pace alone, not the ladder's.
  holdMachine({ cores: 5, gangWorkers: null, kernelRuns: { 'gang-probe-object.fill@3': [[1, 3e11, 4e5]], 'gang-probe-number.fill@3': [[1, 3e11, 4e5]] } });
  const alone = priced(slowed, 1);
  const evenAlone = priced(even, 1);
  assert.equal(alone.estimated, true);
  const pace = rateOn(gang, 1) / rateOn(gang, 3);
  const ratio = (alone.ms - alone.startMs) / (evenAlone.ms - evenAlone.startMs);
  assert.ok(Math.abs(ratio - pace) < 1e-6, `${alone.ms} against ${evenAlone.ms}: the ladder's time slowed back to one alone`);
});

/** This browser's storage, as a stand-in the test reads: what the page keeps across visits. */
function keptAcrossVisits(t) {
  const kept = new Map();
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, String(value)), removeItem: key => kept.delete(key) } });
  t.after(() => {
    if (before === undefined) delete globalThis.localStorage;
    else Object.defineProperty(globalThis, 'localStorage', before);
  });
  return kept;
}

for (const [transport, isolated] of TRANSPORTS) {
  test(`${transport}: a phase's work done inside another's calls is priced as its own on the other's workers and kept apart from the other's, and a phase quicker than the clock is a measurement, kept and recalled`, async t => {
    // A gang of one worker whose clock moves only by the toy's steps: a value made in a quarter of a millisecond and
    // summed in a half, each of those calls a part a run and a call as the engine states them; the result placed in
    // no time at all.
    page(t, isolated, { gangWorkers: 1 }, { toys: true, clock: 'virtual' });
    keptAcrossVisits(t);
    const data = Float64Array.from({ length: 64 }, (_, i) => i);
    const fixedMs = (STATED_PHASE_NS[transport].run + STATED_PHASE_NS[transport].call) / 1e6;
    const params = made => ({ made, madeUs: 250, sumUs: 500, fixedUs: fixedMs * 1000 });
    const priced = made => priceChain([{ program: TOY_MADE, params: params(made), inputLengths: { data: data.length } }]);
    const run = async made => {
      const { outputs } = await runKernel(TOY_MADE, { params: params(made), inputs: { data } });
      assert.equal(outputs.total[0], 2 * (63 * 64) / 2);
    };
    /** The runs measured, each time rounded to the clock's nanosecond (a difference of times may round apart). */
    const runs = () => Object.fromEntries(Object.entries(measuredKernelRuns()).map(([key, kept]) => [key, kept.map(([calls, count, ms]) => [calls, count, Math.round(ms * 1e6) / 1e6])]));
    const ms = value => Math.round(value * 1e6) / 1e6;
    const made = { 'toy-made.make@1': [[1, 64, ms(fixedMs + 16)]], 'toy-made.sum@1': [[1, 64, ms(fixedMs + 32)]], 'toy-made.place@1': [[1, 0, 0]] };
    await run(true);
    // Each phase's run on the one worker it ran on, by the calls and the count its work states; the placing took
    // nothing a clock can tell, and is a measurement all the same.
    assert.deepEqual(runs(), made);
    // Made inside the sum's calls, the values are its time less the making as the making's own run prices it: the
    // same runs of each phase whichever way the run went, and no run of the making apart.
    await run(false);
    const both = { ...made, 'toy-made.sum@1': [[1, 64, ms(fixedMs + 32)], [1, 64, ms(fixedMs + 32)]], 'toy-made.place@1': [[1, 0, 0], [1, 0, 0]] };
    assert.deepEqual(runs(), both);
    // Priced either way at the time the run took.
    for (const what of [true, false]) {
      const price = priced(what);
      assert.equal(price.estimated, false, `made ${what}: every phase measured on the workers it runs on`);
      assert.equal(ms(price.ms - price.startMs), ms((what ? 2 : 1) * fixedMs + 64 * (0.25 + 0.5)), `made ${what}`);
    }
    // Kept for the next visit, the phase of no time among them.
    forgetKernelRuns({ recall: true });
    assert.deepEqual(runs(), both);
    assert.equal(priced(false).estimated, false);
  });
}

for (const [transport, isolated] of TRANSPORTS) {
  test(`${transport}: a phase is priced from its runs by calls and count, so a run of many small calls and one of few large ones each price the other at its time`, async t => {
    // A gang of one worker whose clock moves only by the toy's steps, each call's time made of the parts the engine
    // states for a run and a call and the program's rate a count: the run of many small calls is nearly all calls, the
    // one of few large calls nearly all counts.
    page(t, isolated, { gangWorkers: 1 }, { toys: true, clock: 'virtual' });
    const { run, call } = STATED_PHASE_NS[transport];
    const shape = (calls, perCall) => ({ calls, perCall, runUs: run / 1000, callUs: call / 1000, countUs: 1 });
    const took = ({ calls, perCall }) => (run + calls * call + calls * perCall * 1000) / 1e6;
    /** A time to the clock's nanosecond (a sum of the same parts in another order may round apart). */
    const ns = ms => Math.round(ms * 1e6);
    const priced = params => {
      const price = priceChain([{ program: TOY_CALLS, params, inputLengths: {} }]);
      return ns(price.ms - price.startMs);
    };
    const many = shape(400, 10);
    const few = shape(2, 200_000);
    const between = shape(40, 5_000);
    await runKernel(TOY_CALLS, { params: many, inputs: {} });
    assert.deepEqual(measuredKernelRuns()['toy-calls.tick@1'].map(([calls, count, ms]) => [calls, count, ns(ms)]), [[400, 4000, ns(took(many))]]);
    for (const each of [many, few, between]) assert.equal(priced(each), ns(took(each)), `${each.calls} calls of ${each.perCall}, priced from the run of 400 calls`);
    await runKernel(TOY_CALLS, { params: few, inputs: {} });
    for (const each of [many, few, between]) assert.equal(priced(each), ns(took(each)), `${each.calls} calls of ${each.perCall}, priced from the runs of both shapes`);
  });
}

for (const [transport, isolated] of TRANSPORTS) {
  test(`${transport}: what the runs took of their stated time prices the phases never run, a phase that ran is priced at its own, and the next visit in this browser on these cores prices as this page did; another browser or core count, or a forget, starts from the stated rates`, async t => {
    // A gang of one worker whose clock moves only by the toy's steps, on a machine that takes three times what the
    // engine and the program state, for every part.
    page(t, isolated, { gangWorkers: 1 }, { toys: true, clock: 'virtual' });
    const stored = keptAcrossVisits(t);
    const { run, call } = STATED_PHASE_NS[transport];
    const shape = { calls: 4, perCall: 5000, runUs: (3 * run) / 1000, callUs: (3 * call) / 1000, countUs: 3 };
    const unseen = [{ program: TOY_MADE, params: { made: true, madeUs: 0, sumUs: 0, fixedUs: 0 }, inputLengths: { data: 64 } }];
    const seen = [{ program: TOY_CALLS, params: shape, inputLengths: {} }];
    const priced = steps => {
      const price = priceChain(steps);
      return { ms: price.ms - price.startMs, estimated: price.estimated };
    };
    const near = (said, ms, what) => assert.ok(Math.abs(said.ms - ms) <= 1e-9 * ms, `${what}: ${said.ms} against ${ms}`);
    assert.equal(kernelPace(), null, 'no run yet');
    const [unseenStated, seenStated] = [priced(unseen).ms, priced(seen).ms];
    await runKernel(TOY_CALLS, { params: shape, inputs: {} });
    assert.ok(Math.abs(kernelPace() - 3) < 1e-9, `${kernelPace()}`);
    near(priced(unseen), 3 * unseenStated, 'a program never run, at the pace of the one that did');
    assert.equal(priced(unseen).estimated, true, 'another phase\'s pace is an estimate of this one');
    near(priced(seen), 3 * seenStated, 'the phase that ran, at its own time');
    assert.equal(priced(seen).estimated, false);
    // Held, the pace prices what never ran, and nothing of what did.
    holdMachine({ ...heldMachine(), kernelPace: 7 });
    near(priced(unseen), 7 * unseenStated, 'held at seven times');
    near(priced(seen), 3 * seenStated, 'measured: its own time, whatever the pace');
    holdMachine({ cores: 5, gangWorkers: 1 });
    // Kept with the phases' runs, the pace prices the next visit as it priced this page.
    const learnt = priced(unseen).ms;
    forgetKernelRuns({ recall: true });
    assert.equal(priced(seen).estimated, false);
    assert.ok(Math.abs(kernelPace() - 3) < 1e-9, `the next visit: ${kernelPace()}`);
    near(priced(unseen), learnt, 'the next visit, at the pace the page before learnt');
    // Another core count, or another browser, starts from the stated rates.
    holdMachine({ cores: 6, gangWorkers: 1 });
    forgetKernelRuns({ recall: true });
    assert.equal(kernelPace(), null, 'another core count');
    near(priced(unseen), unseenStated, 'as stated on another core count');
    holdMachine({ cores: 5, gangWorkers: 1 });
    const navigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'another browser', hardwareConcurrency: 5 } });
    forgetKernelRuns({ recall: true });
    const elsewhere = kernelPace();
    if (navigator === undefined) delete globalThis.navigator;
    else Object.defineProperty(globalThis, 'navigator', navigator);
    assert.equal(elsewhere, null, 'another browser');
    forgetKernelRuns({ recall: true });
    assert.ok(Math.abs(kernelPace() - 3) < 1e-9, 'kept for this browser on these cores all the while');
    // A pace kept in a shape not known is not read, and the runs beside it are.
    const kept = JSON.parse(stored.get(KERNEL_RUNS_STORAGE_KEY));
    stored.set(KERNEL_RUNS_STORAGE_KEY, JSON.stringify({ ...kept, paces: Object.fromEntries(Object.keys(kept.paces).map(key => [key, { ratio: 3 }])) }));
    forgetKernelRuns({ recall: true });
    assert.equal(kernelPace(), null, 'a pace of a shape not known');
    assert.equal(priced(seen).estimated, false, 'the runs beside it');
    // Forgotten, it prices as stated.
    stored.set(KERNEL_RUNS_STORAGE_KEY, JSON.stringify(kept));
    forgetKernelRuns({ recall: true });
    assert.ok(Math.abs(kernelPace() - 3) < 1e-9);
    forgetKernelRuns();
    assert.equal(kernelPace(), null, 'forgotten');
    near(priced(unseen), unseenStated, 'as stated once forgotten');
  });
}

for (const [transport, isolated] of TRANSPORTS) {
  test(`${transport}: a short measure says the pace of a machine that ran nothing, prices no phase as a run does and is kept for the next visit; a small run that stalled leaves the pace to it, before or after, and a large one outweighs it`, async t => {
    page(t, isolated, { gangWorkers: 1 }, { toys: true, clock: 'virtual' });
    const stored = keptAcrossVisits(t);
    const { run, call } = STATED_PHASE_NS[transport];
    const taking = (times, perCall = 5000) => ({ calls: 4, perCall, runUs: (times * run) / 1000, callUs: (times * call) / 1000, countUs: times });
    const steps = [{ program: TOY_CALLS, params: taking(3), inputLengths: {} }];
    const priced = () => {
      const price = priceChain(steps);
      return { ms: price.ms - price.startMs, estimated: price.estimated };
    };
    const paceIs = (times, what) => assert.ok(Math.abs(kernelPace() - times) < 1e-9, `${what}: ${kernelPace()}`);
    const stated = priced().ms;
    assert.equal(await measureKernelPace(TOY_CALLS, { params: taking(3), inputs: {} }), true);
    paceIs(3, 'as the measure took');
    assert.equal(measuredKernelRuns(), null, 'it is no run of the phase it ran');
    assert.ok(Math.abs(priced().ms - 3 * stated) <= 1e-9 * stated && priced().estimated, 'the price takes the pace, as an estimate');
    assert.equal(memoryReport().workingSet[COMPUTE_PART] ?? 0, 0, 'its memory is given back');
    assert.equal(await measureKernelPace(TOY_CALLS, { params: taking(9), inputs: {} }), false, 'measured once');
    forgetKernelRuns({ recall: true });
    paceIs(3, 'the next visit');
    assert.equal(await measureKernelPace(TOY_CALLS, { params: taking(9), inputs: {} }), false, 'nor by the next visit');
    // A run of a few counts, stated at little but its calls, that stalled: thirty times its stated time.
    await runKernel(TOY_CALLS, { params: taking(30, 100), inputs: {} });
    paceIs(3, 'after a small run that stalled');
    forgetKernelRuns({ recall: true });
    paceIs(3, 'after it, on the next visit');
    await runKernel(TOY_CALLS, { params: taking(5, 50_000), inputs: {} });
    paceIs(5, 'after a run of more work than the measure');
    forgetKernelRuns({ recall: true });
    paceIs(5, 'after it, on the next visit');
    // The small run first, on a page that measured nothing: its pace is all there is until the measure is made.
    forgetKernelRuns();
    await runKernel(TOY_CALLS, { params: taking(30, 100), inputs: {} });
    paceIs(30, 'a small run alone');
    assert.equal(await measureKernelPace(TOY_CALLS, { params: taking(3), inputs: {} }), true, 'measured where only a small run was made');
    paceIs(3, 'as the measure took, the small run before it');
    // Kept in a shape not known, it is measured again.
    stored.set(KERNEL_RUNS_STORAGE_KEY, JSON.stringify({ ...JSON.parse(stored.get(KERNEL_RUNS_STORAGE_KEY)), runs: {}, paces: {}, measured: 3 }));
    forgetKernelRuns({ recall: true });
    assert.equal(kernelPace(), null);
  });

  test(`${transport}: a chain that opens stops a short measure under way and runs as on a page that measured nothing, and none starts beside a chain or where the pace is held`, async t => {
    page(t, isolated);
    const exact = { params: { d: 4, k: 5 }, inputs: { latent: exampleLatent(makeStream(3, 0), 40, 4) } };
    const measured = measureKernelPace(NEIGHBOR_EXACT, exact);
    const beside = measureKernelPace(NEIGHBOR_EXACT, exact);
    const { outputs } = await runKernel(NEIGHBOR_EXACT, exact);
    assert.deepEqual([await measured, await beside], [false, false]);
    assert.deepEqual(outputs, runInline(NEIGHBOR_EXACT, { ...exact, kernels: twin }).outputs);
    assert.ok(measuredKernelRuns() !== null && kernelPace() !== null, 'the run is measured');
    forgetKernelRuns();
    const chain = await openChain([{ program: NEIGHBOR_EXACT, params: exact.params, inputLengths: inputLengthsOf(exact.inputs) }]);
    assert.equal(await measureKernelPace(NEIGHBOR_EXACT, exact), false, 'a chain is open');
    await chain.close();
    holdMachine({ ...heldMachine(), kernelPace: null });
    assert.equal(await measureKernelPace(NEIGHBOR_EXACT, exact), false, 'held as not known');
    holdMachine({ cores: 5, gangWorkers: null });
    assert.equal(await measureKernelPace(NEIGHBOR_EXACT, exact), true, 'the chain closed');
  });

  test(`${transport}: a page learns its machine's pace once it is idle, once for whoever asks meanwhile, and its price of a program never run follows it`, async t => {
    page(t, isolated);
    let goIdle = null;
    const scope = { requestIdleCallback: callback => { goIdle = callback; } };
    const asked = [learnMachinePace(scope), learnMachinePace(scope)];
    await promiseJobsRun();
    assert.equal(getWorkerPool().getStats().gangWorkers, 0, 'nothing starts before the page is idle');
    const steps = [{ program: NEIGHBOR_EXACT, params: { d: 10, k: 15 }, inputLengths: { latent: 20_000 * 10 } }];
    const stated = priceChain(steps);
    goIdle();
    assert.deepEqual(await Promise.all(asked), [true, true]);
    const pace = kernelPace();
    assert.ok(pace > 0);
    const learnt = priceChain(steps);
    assert.ok(Math.abs((learnt.ms - learnt.startMs) / (stated.ms - stated.startMs) - pace) < 1e-6 * pace, `${learnt.ms} for ${stated.ms} at ${pace}`);
    assert.equal(await learnMachinePace(scope), false, 'known');
  });
}

for (const [transport, isolated] of TRANSPORTS) {
  test(`${transport}: a phase slow for a reason of its own does not set the machine's pace`, async t => {
    // On a machine at twice its stated time, one phase takes forty times its own: it is by far the longest of the run,
    // and stated the shorter of the two.
    page(t, isolated, { gangWorkers: 1 }, { toys: true, clock: 'virtual' });
    const fixedMs = (STATED_PHASE_NS[transport].run + STATED_PHASE_NS[transport].call) / 1e6;
    const data = Float64Array.from({ length: 64 }, (_, i) => i);
    await runKernel(TOY_MADE, { params: { made: true, madeUs: 40 * 250, sumUs: 2 * 500, fixedUs: 2 * fixedMs * 1000 }, inputs: { data } });
    const took = Object.fromEntries(Object.entries(measuredKernelRuns()).map(([key, [[, , ms]]]) => [key, ms]));
    assert.ok(took['toy-made.make@1'] > 9 * took['toy-made.sum@1'], JSON.stringify(took));
    assert.ok(Math.abs(kernelPace() - 2) < 1e-3, `${kernelPace()}`);
  });
}

for (const [transport, isolated] of TRANSPORTS) {
  test(`${transport}: the phases that read a matrix's blocks and those that read none each say the pace of their own kind, whatever the other took; a kind nothing ran of takes the pace of what did`, async t => {
    page(t, isolated, { gangWorkers: 1 }, { toys: true, clock: 'virtual' });
    const stored = keptAcrossVisits(t);
    const { params, inputs: made } = LOGGED_TOTALS.examples[0];
    const { X, scopeRow } = made(makeStream(1));
    const steps = {
      reading: [{ program: LOGGED_TOTALS, params, inputLengths: { scopeRow: scopeRow.length }, streams: { X: { ...X, slots: STREAM_SLOTS } } }],
      computing: [{ program: TOY_MADE, params: { made: true, madeUs: 0, sumUs: 0, fixedUs: 0 }, inputLengths: { data: 64 } }],
    };
    const priced = name => {
      const price = priceChain(steps[name]);
      return price.ms - price.startMs;
    };
    const stated = { reading: priced('reading'), computing: priced('computing') };
    await runKernel(TOY_CALLS, { params: { calls: 1, perCall: 1, runUs: 0, callUs: 0, countUs: 1 }, inputs: {} });
    const kept = JSON.parse(stored.get(KERNEL_RUNS_STORAGE_KEY));
    /** The paces of both kinds, and what a program of each is priced at of its stated time, where the runs kept took `paces`. */
    const at = paces => {
      stored.set(KERNEL_RUNS_STORAGE_KEY, JSON.stringify({ ...kept, paces }));
      forgetKernelRuns({ recall: true });
      return { stream: kernelPace(true), own: kernelPace(), reading: priced('reading') / stated.reading, computing: priced('computing') / stated.computing };
    };
    const near = (value, wanted, what) => assert.ok(Math.abs(value - wanted) < 1e-9 * wanted, `${what}: ${value}, not ${wanted}`);
    const both = at({ 'one.read@1': [1, 8, 1, true], 'one.make@1': [1, 3, 1, false] });
    near(both.stream, 8, 'of those that read a stream');
    near(both.own, 3, 'of the rest');
    near(both.computing, 3, 'a program that reads no matrix');
    assert.ok(both.reading > 3 && both.reading < 8, `one of both kinds of phases: ${both.reading}`);
    for (const stream of [true, false]) {
      for (const [name, value] of Object.entries(at({ 'one.part@1': [1, 5, 1, stream] }))) near(value, 5, `${name}, by what alone ran`);
    }
  });
}

test('a gang past the size the rates are stated on slows its workers, in the price of a phase whose rate does not say how; more workers are still never priced longer', t => {
  page(t, true);
  const probe = (id, rate) => defineProgram({
    id,
    wasm: false,
    shape: () => ({ n: 1 }),
    buffers: () => ({ out: { type: 'i32', length: 1024, role: 'output' } }),
    phases: {
      fill: {
        units: () => 1024, scratch: [], writes: (S, a, u, P, into) => into.write('out', u, u + 1), sends: (S, b) => b.out,
        run(c, u) { c.v.out[u] = u; },
      },
    },
    *plan() {
      yield ['fill'];
      return { summary: {} };
    },
    work: () => [{ phase: 'fill', count: 1e12, calls: 1 }],
    rates: { shared: { fill: rate }, handed: { fill: rate } },
  });
  const plain = probe('crowd-plain', 100);
  const says = probe('crowd-says', { alone: 100, perOther: 1 });
  const { run, call, member } = STATED_PHASE_NS.shared;
  const priced = (program, workers) => {
    holdMachine({ cores: 256, gangWorkers: workers });
    getWorkerPool().terminate();
    const price = priceChain([{ program, params: {}, inputLengths: {} }]);
    assert.equal(price.workers, workers);
    return price.ms - price.startMs;
  };
  const engineMs = workers => (run + call + (workers - 1) * member) / 1e6;
  const near = (said, ms, what) => assert.ok(Math.abs(said - ms) <= 1e-9 * ms, `${what}: ${said} against ${ms}`);
  let before = Infinity;
  for (const workers of [1, 2, 8, 9, 16, 34, 88, 200]) {
    const crowded = Math.max(1, workers / STATED_CROWDING.workers) ** STATED_CROWDING.power;
    const said = priced(plain, workers);
    // A unit is one worker's: the call takes as long as the most of its 1,024 units one of them runs.
    const share = Math.ceil(1024 / workers) / 1024;
    near(said, engineMs(workers) + (1e14 * crowded * share) / 1e6, `${workers} workers`);
    near(priced(says, workers), engineMs(workers) + (1e12 * (100 + workers - 1) * share) / 1e6, `${workers} workers, as the rate says`);
    assert.ok(said < before, `${workers} workers: ${said} ms, over the ${before} ms of fewer`);
    before = said;
  }
});

test('what a price has learnt changes its time and nothing of the run: the same plan, workers, memory and bytes at any pace', async t => {
  for (const [transport, isolated] of TRANSPORTS) {
    await t.test(transport, async t => {
      page(t, isolated);
      const example = NEIGHBOR_EXACT.examples[1];
      const inputs = example.inputs(makeStream(1));
      const steps = [{ program: NEIGHBOR_EXACT, params: example.params, inputLengths: inputLengthsOf(inputs) }];
      const alone = runInline(NEIGHBOR_EXACT, { params: example.params, inputs, kernels: twin });
      const said = [];
      for (const pace of [null, 0.01, 100]) {
        forgetKernelRuns();
        holdMachine({ cores: 5, gangWorkers: null, kernelPace: pace });
        const { ms, startMs, steps: timed, ...plan } = priceChain(steps);
        const made = await runKernel(NEIGHBOR_EXACT, { params: example.params, inputs });
        await closesSettled();
        assertSameRun(alone, made, `pace ${pace}`);
        said.push({ ms: ms - startMs, plan: { ...plan, steps: timed.map(({ ms: own, ...rest }) => rest) }, workers: made.made.workers });
      }
      for (const other of said.slice(1)) assert.deepEqual([other.plan, other.workers], [said[0].plan, said[0].workers]);
      assert.ok(said[1].ms < said[0].ms && said[0].ms < said[2].ms, said.map(({ ms }) => ms).join(', '));
    });
  }
});

test('a share never costs more than a larger share: shares of one shape priced after two runs of other shapes, each taking another share of its stated time, never fall, and each run\'s shape is priced at its time', t => {
  page(t, true, { gangWorkers: 1 }, { toys: true });
  const { run, call } = STATED_PHASE_NS.shared;
  const stated = (calls, count) => (run + calls * call + count * 1000) / 1e6;
  // Two runs: many small calls at three times what the parts state, few large ones at what they state (a small run's
  // time is the larger share of its stated time, as on a page).
  const runs = [[400, 4000, 3 * stated(400, 4000)], [2, 400_000, stated(2, 400_000)]];
  holdMachine({ cores: 5, gangWorkers: 1, kernelRuns: { 'toy-calls.tick@1': runs } });
  const priced = (calls, perCall) => {
    const price = priceChain([{ program: TOY_CALLS, params: { calls, perCall, runUs: 0, callUs: 0, countUs: 0 }, inputLengths: {} }]);
    return price.ms - price.startMs;
  };
  const near = (said, ms, what) => assert.ok(Math.abs(said - ms) <= 1e-9 * ms, `${what}: ${said} against ${ms}`);
  near(priced(400, 10), runs[0][2], 'the run of 400 calls');
  near(priced(2, 200_000), runs[1][2], 'the run of 2 calls');
  // A shape between them is on the line between their times by stated time: the one rule a run's own parts are priced
  // by too (`price.js` `sizedMs`), whatever share of its stated time each run took.
  const between = (ms0, ms1) => ms0 + ((ms1 - ms0) * (stated(40, 40_000) - stated(400, 4000))) / (stated(2, 400_000) - stated(400, 4000));
  near(priced(40, 1000), between(runs[0][2], runs[1][2]), '40 calls of 1000, between the two runs');
  // A run under the clock's step (no time at all) is a measurement like any other.
  holdMachine({ cores: 5, gangWorkers: 1, kernelRuns: { 'toy-calls.tick@1': [[400, 4000, 0], runs[1]] } });
  near(priced(40, 1000), between(0, runs[1][2]), '40 calls of 1000, after a run of no time');
  holdMachine({ cores: 5, gangWorkers: 1, kernelRuns: { 'toy-calls.tick@1': runs } });
  // Shares of 40 calls, from a few counts to many: past each run's stated time and between them.
  for (const calls of [2, 40, 400]) {
    let before = 0;
    for (let perCall = 1; perCall <= 1e6; perCall = Math.ceil(perCall * 1.25)) {
      const said = priced(calls, perCall);
      assert.ok(said >= before, `${calls} calls of ${perCall}: ${said} ms, under the ${before} ms of a smaller share`);
      before = said;
    }
  }
});

/**
 * The workers' answers to their start (`INIT_ACK`), held while `holding`:
 * `held()` how many are held, `release()` lets them be heard.
 */
function heldStarts() {
  let held = [];
  const starts = {
    holding: true,
    held: () => held.length,
    hold: message => {
      if (!starts.holding || message?.type !== 'INIT_ACK') return null;
      const { promise, resolve } = Promise.withResolvers();
      held.push(resolve);
      return promise;
    },
    release() {
      for (const resolve of held) resolve();
      held = [];
    },
  };
  return starts;
}

test('the stood-still clock measures a span as exactly what it was moved, whatever the real clock read', t => {
  // A reading from which 30 ms later, less the reading, is 30.000000000000227.
  Object.defineProperty(performance, 'now', { configurable: true, value: () => 2045.0454428626879 });
  t.after(() => { delete performance.now; });
  const clock = standStillClock(t);
  const from = performance.now();
  clock.advance(30);
  assert.equal(performance.now() - from, 30);
  clock.advance(15);
  assert.equal(performance.now() - from, 45);
});

test('a chain waits for the pool\'s workers to start where they are not running when it opens: all of a start not begun, what is left of one under way, nothing while they run; and the run waits what its price said', async t => {
  for (const isolated of [true, false]) {
    await t.test(isolated ? 'shared' : 'handed', async t => {
      const clock = standStillClock(t);
      const starts = heldStarts();
      page(t, isolated, {}, { watch: { hold: starts.hold } });
      const latent = exampleLatent(makeStream(3), 400, 12);
      const steps = [{ program: NEIGHBOR_EXACT, params: { d: 12, k: 5 }, inputLengths: { latent: latent.length } }];
      const run = () => runKernel(NEIGHBOR_EXACT, { params: steps[0].params, inputs: { latent } });
      const workers = poolWorkerCount();
      const stated = STATED_WORKER_START_MS * workers;
      getWorkerPool().terminate();
      const before = priceChain(steps);
      assert.equal(before.startMs, stated, 'no start made: all of it, as stated a worker');
      assert.equal(before.steps[0].ms, before.ms, 'the start is the first step\'s');
      assert.equal(priceChain(steps, { opensAfterMs: 1000 }).startMs, stated, 'a start not begun is the run\'s to make, however late it opens');

      // The pool's first start, under way: what is left of the stated start when the chain opens (the times are parts
      // of the stated start, whatever the pool's workers here).
      const first = run();
      await until(() => starts.held() === workers, 'the pool\'s workers are started');
      const gone = Math.floor(stated / 2);
      const later = Math.floor((stated - gone) / 2);
      clock.advance(gone);
      assert.equal(priceChain(steps).startMs, stated - gone);
      assert.equal(priceChain(steps, { opensAfterMs: later }).startMs, stated - gone - later, 'opened later: less of it left');
      assert.equal(priceChain(steps, { opensAfterMs: stated }).startMs, 0, 'opened once it is over: none');
      clock.advance(10);
      starts.release();
      await first;
      // The close ends the gang's workers to give the arena back and starts new ones in their place: before such a
      // start was measured, it takes what the pool's start took, less what has gone of it.
      const took = gone + 10;
      await until(() => starts.held() === workers, 'the gang\'s workers are started again');
      assert.equal(priceChain(steps).startMs, took, 'the pool\'s start, measured');
      const part = Math.floor(took / 3);
      clock.advance(part);
      assert.equal(priceChain(steps).startMs, took - part);
      assert.equal(priceChain(steps, { opensAfterMs: took - part }).startMs, 0);
      // A chain opened at this moment waits what its price says is left: the start ends then.
      const priced = priceChain(steps);
      const openedAt = performance.now();
      const opening = openChain(steps);
      clock.advance(took - part);
      starts.release();
      const chain = await opening;
      assert.equal(performance.now() - openedAt, priced.startMs, 'the run waited what its price said');
      assert.equal(chain.price.startMs, 0, 'priced as it opens, the workers run');
      assert.equal(priceChain(steps).startMs, 0, 'at rest: nothing');
      assert.equal(getWorkerPool().startWaitMs(), 0);
      await chain.close();
      // A chain whose step ran, closed: what its gang's start takes is measured, and counted down as it goes.
      await run();
      await until(() => starts.held() === workers, 'the gang\'s workers are started again');
      clock.advance(60);
      starts.release();
      await until(() => getWorkerPool().getStats().gangWorkers === 0, 'the gang is released');
      await run();
      await until(() => starts.held() === workers, 'the gang\'s workers are started again');
      assert.equal(priceChain(steps).startMs, 60, 'the latest start of a gang\'s workers');
      clock.advance(20);
      assert.equal(priceChain(steps).startMs, 40);
      starts.release();
      await until(() => getWorkerPool().getStats().gangWorkers === 0, 'the gang is released');
      // Its idle workers ended: the next run starts them, all of the pool's latest start, however late it opens.
      starts.holding = false;
      getWorkerPool()._retireIdleWorkers();
      assert.equal(priceChain(steps, { opensAfterMs: 500 }).startMs, took, 'the pool\'s own start, as this page measured it');
      // A later page on this machine starts its own pool: what the latest start here took a worker, for each of its
      // workers, not the stated start; held, the machine's.
      getWorkerPool().terminate();
      const machineStart = priceChain(steps).startMs;
      assert.ok(Math.abs(machineStart - 20) < 1e-9 && machineStart !== stated, `a new pool priced ${machineStart}, the latest start here (the gang's) 20`);
      holdMachine({ ...heldMachine(), workerStartMs: 9 });
      assert.equal(priceChain(steps).startMs, 9 * poolWorkerCount());
    });
  }
});

test('a pool starts its workers one a frame: at its start, and when a closed gang\'s workers are started in their place', async t => {
  page(t, false);
  // A page that draws a frame when the test says so, and counts the workers started.
  const frames = [];
  const draw = () => frames.splice(0).forEach(callback => callback());
  const before = { requestAnimationFrame: globalThis.requestAnimationFrame, document: globalThis.document, location: globalThis.location, Worker: globalThis.Worker };
  globalThis.requestAnimationFrame = callback => frames.push(callback);
  const { location, querySelector } = sourcesPage();
  globalThis.location = location;
  globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'visible', querySelector });
  let started = 0;
  globalThis.Worker = class extends before.Worker {
    constructor(...args) {
      super(...args);
      started++;
    }
  };
  t.after(() => {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  });
  const pool = getWorkerPool();
  const workers = pool.poolSize;
  assert.ok(workers > 1);
  /** Each worker starts after a frame the page drew since the one before it, however many macrotasks pass. */
  const oneAFrame = async (starting, what) => {
    for (let count = 1; count <= workers; count++) {
      await until(() => started === count, `${what}: worker ${count} started`);
      for (let task = 0; task < 3; task++) await promiseJobsRun();
      assert.equal(started, count, `${what}: no other worker starts before a frame is drawn`);
      draw();
    }
    await starting;
  };
  await oneAFrame(pool.init(), 'the pool\'s start');
  const gang = await pool.holdGang(workers);
  started = 0;
  await oneAFrame(gang.restart(new Error('ended')), 'the gang\'s workers started again');
  gang.release();
});

test('a page being left starts no worker of its pool: the starts wait until it shows it stays, and none comes once it is left', async t => {
  page(t, false);
  const frames = [];
  const draw = () => frames.splice(0).forEach(callback => callback());
  const before = { requestAnimationFrame: globalThis.requestAnimationFrame, document: globalThis.document, location: globalThis.location, Worker: globalThis.Worker };
  globalThis.requestAnimationFrame = callback => frames.push(callback);
  const { location, querySelector } = sourcesPage();
  globalThis.location = location;
  globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'visible', querySelector });
  let started = 0;
  globalThis.Worker = class extends before.Worker {
    constructor(...args) {
      super(...args);
      started++;
    }
  };
  t.after(() => {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  });
  // The page's window, as its start watches it (`utils/page-leave.js`); the next case's page is one not being left.
  const windowOf = new EventTarget();
  watchPageLeave(windowOf);
  t.after(() => watchPageLeave(new EventTarget()));
  /** No worker starts however many frames are drawn and continuations run: `started` stays `count`. */
  const noMoreThan = async (count, what) => {
    for (let frame = 0; frame < 3; frame++) {
      draw();
      for (let task = 0; task < 3; task++) await promiseJobsRun();
    }
    assert.equal(started, count, what);
  };
  const pool = getWorkerPool();
  const workers = pool.poolSize;
  // Asked to leave as the pool starts: nothing starts until the page stays (a key pressed), then one a frame.
  windowOf.dispatchEvent(new Event('beforeunload'));
  const starting = pool.init();
  await noMoreThan(0, 'the pool\'s start waits while the page is being left');
  windowOf.dispatchEvent(new Event('keydown'));
  for (let count = 1; count <= workers; count++) {
    await until(() => started === count, `worker ${count} started once the page stayed`);
    draw();
  }
  await starting;
  // Left while a closed gang's workers are started again: the one under way started, and no other ever.
  const gang = await pool.holdGang(workers);
  started = 0;
  void gang.restart(new Error('ended'));
  await until(() => started === 1, 'the first worker of the restart');
  windowOf.dispatchEvent(new Event('beforeunload'));
  windowOf.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: false }));
  await noMoreThan(1, 'a page that is left starts no worker');
});

test('a pool worker that cannot load fails the pool\'s start, saying why, with nothing left unhandled; the next pool starts', async t => {
  page(t, false);
  const frames = [];
  const draw = () => frames.splice(0).forEach(callback => callback());
  const before = { requestAnimationFrame: globalThis.requestAnimationFrame, document: globalThis.document, location: globalThis.location, Worker: globalThis.Worker };
  globalThis.requestAnimationFrame = callback => frames.push(callback);
  const { location, querySelector } = sourcesPage();
  globalThis.location = location;
  globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'visible', querySelector });
  let started = 0;
  let failing = true;
  globalThis.Worker = class extends before.Worker {
    constructor(...args) {
      super(...args);
      // The first worker's script does not load: the engine says so a task later, with no message.
      if (failing && started++ === 0) setTimeout(() => this.onerror?.({}), 0);
    }
  };
  const unhandled = [];
  const hear = reason => unhandled.push(reason);
  process.on('unhandledRejection', hear);
  t.after(() => {
    process.off('unhandledRejection', hear);
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  });
  const pool = getWorkerPool();
  const starting = pool.init();
  const outcome = starting.then(() => null, error => error);
  // The failure arrives while the pool waits for a frame to start its next worker.
  await until(() => pool.getStats().state === 'failed', 'the pool failed');
  draw();
  const failure = await outcome;
  assert.equal(failure?.code, 'worker-failed');
  assert.match(failure.message, /worker 0 failed: its code could not be loaded/);
  // Every task of the macrotask after the failure has run: an unhandled rejection would be said by now.
  await new Promise(resolve => setTimeout(resolve, 0));
  draw();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(unhandled.map(String), [], 'nothing is left unhandled');
  // The app goes on: the next pool asked for is a new one, and it starts.
  failing = false;
  const next = getWorkerPool();
  assert.notEqual(next, pool);
  const ready = next.init();
  for (let count = 0; count < next.poolSize; count++) {
    await promiseJobsRun();
    draw();
  }
  assert.equal(await ready, true);
});

test('the pool holds one gang at a time, sends tasks outside it first, and keeps held workers', async t => {
  page(t, false);
  const pool = getWorkerPool();
  const gang = await pool.holdGang(2);
  await assert.rejects(pool.holdGang(1), { code: 'pool-one-gang' });
  await assert.rejects(pool.holdGang(4), RangeError);
  assert.equal(pool.getStats().gangWorkers, 2);
  assert.equal(pool._isIdle(), false, 'a held worker is not retired as idle');
  assert.equal(pool._findIdleWorker(), 2, 'the worker outside the gang');
  // Its workers ended and started again: tasks go on, and the gang is still held.
  const values = Float32Array.from({ length: 10 }, (_, i) => i);
  const during = pool.executeOnWorker(0, OperationType.COMPUTE_SUMMARY_STATISTICS, { values: values.slice() });
  await gang.restart(new Error('ended'));
  assert.equal((await during).count, 10, 'a task under way answered before its worker was ended');
  assert.equal((await pool.executeOnWorker(1, OperationType.COMPUTE_SUMMARY_STATISTICS, { values: values.slice() })).count, 10);
  assert.equal(pool.getStats().gangWorkers, 2);
  gang.release();
  gang.release();
  assert.equal(pool.getStats().gangWorkers, 0);
  assert.throws(() => gang.ends[0].run({}, [], () => {}), { code: 'pool-gang-released' });
  (await pool.holdGang(3)).release();
});

test('a worker started in a closed gang\'s place gets each kept state once, as last given: a gene route opened while the gang closes reaches it once, and its genes arrive', async t => {
  page(t, false);
  // The reader's ends of the route, as the dataset's reader holds them, and what it delivers on each.
  const readerEnds = [];
  const dataLayer = {
    deliversGenes: () => true,
    async openGeneRoute(id, ports) {
      ports.forEach((port, worker) => { readerEnds[worker] = { port, generation: 0 }; });
    },
    async replaceGeneRoutePort(id, worker, port, generation) {
      readerEnds[worker] = { port, generation };
    },
    async closeGeneRoute() {},
  };
  const values = Float32Array.from({ length: 10 }, (_, i) => i);
  let nextDelivery = 0;
  /** A task whose genes come over the route to `worker`, delivered as the reader delivers them. */
  const delivered = (route, worker) => {
    const id = nextDelivery++;
    readerEnds[worker].port.postMessage({ id, generation: readerEnds[worker].generation, values: values.slice() });
    return getWorkerPool().executeOnWorker(worker, OperationType.COMPUTE_SUMMARY_STATISTICS, { delivery: { route: route.id, id, generation: route.generation(worker) } });
  };
  const pool = getWorkerPool();
  const gang = await pool.holdGang(2);
  // The route opens while the gang's workers are ended and started again: its port for each held slot waits for
  // the new worker, and is the one that reaches it.
  const [route] = await Promise.all([GeneRoute.open({ dataLayer, pool }), gang.restart(new Error('ended'))]);
  for (const worker of [0, 1, 2]) {
    assert.equal(route.generation(worker), readerEnds[worker].generation, `worker ${worker}: the page's generation is the reader's`);
    assert.equal((await delivered(route, worker)).count, 10, `worker ${worker}: its genes arrive, not lost`);
  }
  // Ended again once the route is open: the new workers get the route again, a generation on, and its genes arrive.
  await gang.restart(new Error('ended'));
  for (const worker of [0, 1]) {
    assert.equal(route.generation(worker), 1, `worker ${worker} is a generation on`);
    assert.equal((await delivered(route, worker)).count, 10, `worker ${worker}: its genes arrive at the new generation`);
  }
  gang.release();
  await route.close();
});

/**
 * A page's thread, simulated: a clock, its timers and its animation frames.
 * `frame(at, stamp)`: the thread is free until `at` (every timer due runs on time)
 * and an animation frame runs then, with `stamp` for its timestamp (`at` unless said). `held(until)`: something holds the
 * thread from now until then (the timers due meanwhile run late, at `until`).
 * `turn(at)`: the thread is free until `at`, and no frame comes.
 */
function simulatedThread() {
  let now = 0;
  let nextId = 1;
  let timers = [];
  let frames = [];
  const listeners = new Set();
  const scope = {
    performance: { now: () => now },
    setTimeout(callback, ms) {
      const id = nextId++;
      timers.push({ id, at: now + ms, callback });
      return id;
    },
    clearTimeout(id) {
      timers = timers.filter(timer => timer.id !== id);
    },
    requestAnimationFrame(callback) {
      const id = nextId++;
      frames.push({ id, callback });
      return id;
    },
    cancelAnimationFrame(id) {
      frames = frames.filter(frame => frame.id !== id);
    },
    document: {
      visibilityState: 'visible',
      addEventListener: (type, listener) => listeners.add(listener),
      removeEventListener: (type, listener) => listeners.delete(listener),
    },
  };
  const runTimersUntil = until => {
    for (;;) {
      const due = timers.filter(timer => timer.at <= until).sort((a, b) => a.at - b.at)[0];
      if (due === undefined) return;
      timers = timers.filter(timer => timer !== due);
      now = Math.max(now, due.at);
      due.callback();
    }
  };
  return {
    scope,
    frame(at, stamp = at) {
      runTimersUntil(at);
      now = at;
      const due = frames;
      frames = [];
      for (const { callback } of due) callback(stamp);
    },
    held(until) {
      now = until;
    },
    /** The thread is free until `at` and runs what is due, without a frame. */
    turn(at) {
      runTimersUntil(at);
      now = at;
    },
    hide() {
      scope.document.visibilityState = 'hidden';
      for (const listener of listeners) listener();
    },
    pending: () => ({ timers: timers.length, frames: frames.length }),
  };
}

/**
 * The workers the next gang takes after a chain of `seconds` on a simulated thread, watched and taught from as a chain
 * of the page is: a frame every 16 ms, and in each second, where asked, a hold of the page's thread of `held(second)`
 * ms with a frame behind it, then one frame the page waits `late(second)` ms for with its thread free.
 */
function afterChain(workers, seconds, { late = () => 0, held = () => 0, poolSize = 8 } = {}) {
  const thread = simulatedThread();
  const watch = watchFrames(thread.scope);
  watch.running(true);
  let at = 0;
  thread.frame(at);
  for (let second = 0; second < seconds; second++) {
    const ends = at + 1000;
    if (held(second) > 0) {
      at += held(second);
      thread.held(at);
      thread.frame(at);
    }
    if (late(second) > 0) {
      at += late(second);
      thread.frame(at);
    }
    while (at < ends) {
      at += 16;
      thread.frame(at);
    }
  }
  learnFromFrames(watch.stop(), workers, poolSize);
  return taughtGangWorkers(poolSize);
}

test('a gang keeps its workers through late frames that come now and then, however late each is', t => {
  t.after(() => {
    holdMachine(null);
    forgetGangWorkers();
  });
  holdMachine({ cores: 46 });
  forgetGangWorkers();
  const poolSize = 44;
  // The frames of WebKit's runs over 561,947 cells, as traced: a UMAP with five waits of 75 to 132 ms in 30 s; a Leiden
  // with one of 459 ms in 18 s, cores idle; and a run of 90 s that the browser's own collector holds up every 30 s, the
  // frame behind each hold late too, with the thread free.
  assert.equal(afterChain(44, 30, { poolSize, late: second => ({ 0: 105, 1: 102, 9: 75, 10: 101, 19: 132 })[second] ?? 0 }), 44);
  assert.equal(afterChain(44, 18, { poolSize, late: second => (second === 3 ? 459 : 0) }), 44);
  assert.equal(afterChain(44, 90, { poolSize, held: second => (second % 30 === 1 ? 110 : 0), late: second => (second % 30 === 1 ? 83 : 0) }), 44);
  // Late in fewer than half the seconds of a run is now and then; a run of two seconds has no typical one.
  assert.equal(afterChain(44, 20, { poolSize, late: second => (second % 3 === 0 ? 200 : 0) }), 44);
  assert.equal(afterChain(44, 2, { poolSize, late: () => 400 }), 44);
});

test('where the page waits for a frame in most seconds of a run, the next gang is half as large, while that helps, and comes back once it is not needed', t => {
  t.after(() => {
    holdMachine(null);
    forgetGangWorkers();
  });
  holdMachine({ cores: 10 });
  const chain = (workers, waitMs) => afterChain(workers, 10, { late: () => waitMs });

  // A gang that keeps the page from its frames: the wait grows with the workers, 25 ms each.
  forgetGangWorkers();
  assert.equal(chain(8, 200), 4);
  assert.equal(chain(4, 100), 2, 'it helped, and the page still waits');
  assert.equal(chain(2, 48), 2, 'in time: it stays');
  // Two chains in time ask for twice the workers; they are late again, so the raise is undone and the next waits for four.
  assert.equal(chain(2, 48), 4);
  assert.equal(chain(4, 100), 2);
  const chainsToRaise = () => {
    let chains = 0;
    while (taughtGangWorkers(8) === 2) {
      chain(2, 48);
      chains++;
    }
    return chains;
  };
  assert.equal(chainsToRaise(), 4);
  assert.equal(chain(4, 100), 2);
  assert.equal(chainsToRaise(), 8);
  // What slowed the page has ended: the raise holds, and the next brings back the pool.
  assert.equal(chain(4, 20), 4);
  assert.equal(chain(4, 20), 8);

  // Something else keeps the page from its frames (another program, a page composited on the CPU): as long on half the
  // workers as on all, so the gang has them back, and the next chains that are as late take none.
  forgetGangWorkers();
  assert.equal(chain(8, 200), 4);
  assert.equal(chain(4, 190), 8, 'half the workers did not help');
  assert.equal(chain(8, 200), 8);
  assert.equal(chain(8, 200), 8);
  assert.equal(chain(8, 200), 4, 'tried again after two late chains');
  assert.equal(chain(4, 200), 8);

  // One worker is never lowered, and one is not where the count ends.
  forgetGangWorkers();
  assert.equal(chain(2, 400), 1);
  assert.equal(chain(1, 200), 1);
  assert.equal(chain(1, 16), 1);
  assert.equal(chain(1, 16), 2);
  assert.equal(chain(2, 16), 2);
  assert.equal(chain(2, 16), 4);

  // A chain the plan gave fewer workers than the count says nothing of a raise it was not part of.
  forgetGangWorkers();
  chain(8, 200);
  chain(4, 20);
  assert.equal(chain(4, 20), 8);
  assert.equal(chain(1, 20), 8);
  assert.equal(chain(8, 200), 4, 'the raise was still on trial, and is undone');

  holdMachine({ cores: 10, gangWorkers: 3 });
  assert.equal(taughtGangWorkers(8), 3, 'held, it is the held count');
  assert.equal(taughtGangWorkers(2), 2);
});

test('the frame watch counts a frame the page waited for with its thread free, and nothing of a frame the page made late itself', t => {
  t.after(() => {
    setPageDrawingProbe(null);
  });
  /** A watch on a thread whose frames come every 16 ms, with a run under way from 400 ms on. */
  const watched = () => {
    const thread = simulatedThread();
    const watch = watchFrames(thread.scope);
    for (let at = 0; at <= 320; at += 16) thread.frame(at);
    watch.running(true);
    for (let at = 400; at <= 720; at += 16) thread.frame(at);
    return { thread, watch };
  };
  /** What a watch judged: the frames of its runs, and the longest the page waited for one. */
  const judged = watch => {
    const { frames, longestWaitMs } = watch.stop();
    return { frames, longestWaitMs };
  };

  // The page is ready and its frame does not come: the gang's doing, counted whole.
  {
    const { thread, watch } = watched();
    thread.frame(920);
    for (let at = 936; at <= 1000; at += 16) thread.frame(at);
    assert.deepEqual(judged(watch), { frames: 26, longestWaitMs: 200 }, 'the frames of the run, none from before it');
    assert.deepEqual(thread.pending(), { timers: 0, frames: 0 }, 'a stopped watch leaves no timer and no frame behind');
  }

  // Something of the page's own holds its thread (a task, its layout, a frame drawn on the thread): the frame after
  // it is as late, and the time the thread was held is no part of what the page waited.
  {
    const { thread, watch } = watched();
    thread.frame(724);
    thread.held(2724);
    thread.frame(2730);
    for (let at = 2746; at <= 2800; at += 16) thread.frame(at);
    assert.deepEqual(judged(watch), { frames: 26, longestWaitMs: 16 }, 'a frame two seconds late behind the page\'s own work is no wait');
  }

  // The thread is held a part of a late frame only: what is left of it is what the page waited.
  {
    const { thread, watch } = watched();
    thread.held(820);
    thread.frame(920);
    for (let at = 936; at <= 1000; at += 16) thread.frame(at);
    assert.equal(judged(watch).longestWaitMs, 108, '200 ms between two frames, the thread held 100 ms of them less the heartbeat\'s period');
  }

  // A thread the machine keeps busy answers a little late all the while (every 20 ms here) and is not held: the
  // frame it waited for is counted whole.
  {
    const { thread, watch } = watched();
    for (let at = 740; at <= 900; at += 20) {
      thread.held(at);
      thread.turn(at);
    }
    thread.frame(920);
    for (let at = 936; at <= 1000; at += 16) thread.frame(at);
    assert.equal(judged(watch).longestWaitMs, 200);
  }

  // A frame is as long as the shorter of its two clocks says. A callback a short task put off (47 ms between two
  // frames by their timestamps, the second's callback 20 ms late behind a task too short to count as a hold) is no
  // late frame; nor is a timestamp that jumps 200 ms while the callbacks came 60 ms apart more than a wait of 60 ms.
  {
    const { thread, watch } = watched();
    thread.frame(753, 753);
    thread.turn(801);
    thread.held(820);
    thread.frame(820, 800);
    thread.frame(836, 836);
    assert.equal(judged(watch).longestWaitMs, 47);
    const lagging = watched();
    for (const [at, stamp] of [[780, 730], [840, 740], [900, 750], [960, 950]]) lagging.thread.frame(at, stamp);
    assert.equal(judged(lagging.watch).longestWaitMs, 60);
  }

  // The page draws a frame of the scene, off its thread: the frames that close while its last frame is on the GPU,
  // and the one after, are its own and are not judged, however late.
  {
    const { thread, watch } = watched();
    let drawing = { drawn: 1, onGpu: false };
    setPageDrawingProbe(() => drawing);
    const own = watchFrames(thread.scope);
    own.running(true);
    for (let at = 736; at <= 800; at += 16) thread.frame(at);
    drawing = { drawn: 2, onGpu: true };
    thread.frame(1100);
    thread.frame(1500);
    drawing = { drawn: 2, onGpu: false };
    thread.frame(1900);
    for (let at = 1916; at <= 2000; at += 16) thread.frame(at);
    watch.stop();
    assert.deepEqual(judged(own), { frames: 10, longestWaitMs: 16 }, 'three frames of the page\'s own are left out: two that close while its frame is on the GPU, and the one after');
    // With nothing of the page's own being drawn, a frame as late is one the page waited for.
    const idle = watchFrames(thread.scope);
    idle.running(true);
    for (let at = 2016; at <= 2160; at += 16) thread.frame(at);
    thread.frame(2560);
    assert.equal(judged(idle).longestWaitMs, 400);
    // A viewer that is gone answers nothing, and nothing is taken for the page's own.
    setPageDrawingProbe(() => null);
    const gone = watchFrames(thread.scope);
    gone.running(true);
    for (let at = 2576; at <= 2720; at += 16) thread.frame(at);
    thread.frame(2920);
    assert.equal(judged(gone).longestWaitMs, 200);
    setPageDrawingProbe(null);
  }

  // Between runs the frames are no window's; a page hidden meanwhile, or one that draws no frames, says nothing.
  {
    const { thread, watch } = watched();
    watch.running(false);
    thread.frame(5000);
    watch.running(true);
    for (let at = 5016; at <= 5080; at += 16) thread.frame(at);
    assert.equal(judged(watch).longestWaitMs, 16);
    const hidden = watched();
    hidden.thread.hide();
    assert.equal(hidden.watch.stop(), null);
    assert.equal(watchFrames({}).stop(), null, 'no frames where nothing draws');
  }
});

test('the engines\' records are held to one result: a digest, a summary or a run that differs is named', () => {
  const run = (program, example, digest, summary = { rounds: 3 }) => ({ program, example, summary, digests: { out: digest } });
  const chromium = { name: 'chromium', runs: [run('a', 'one', 'x'), run('a', 'two', 'y')] };
  assert.deepEqual(determinismDifferences([chromium, { name: 'firefox', runs: [run('a', 'two', 'y'), run('a', 'one', 'x')] }, { ...chromium, name: 'webkit' }]), []);
  const differences = determinismDifferences([
    chromium,
    { name: 'firefox', runs: [run('a', 'one', 'z'), run('a', 'two', 'y', { rounds: 4 })] },
    { name: 'webkit', runs: [run('a', 'one', 'x'), run('b', 'new', 'q')] },
  ]);
  assert.equal(differences.length, 4);
  for (const [at, names] of [[0, ['a: one', 'out', 'firefox']], [1, ['a: two', 'summary', 'firefox']], [2, ['b: new', 'webkit']], [3, ['a: two', 'webkit']]]) {
    for (const name of names) assert.ok(differences[at].includes(name), `${differences[at]} names ${name}`);
  }
});

/** `toy-pass`'s first example, read by rows (`orientation` 0) or by genes, one block a grain or a few genes. */
function passRun(orientation) {
  const example = TOY_PASS.examples[0];
  const inputs = example.inputs(makeStream(1));
  return { params: example.params, inputs: { ...inputs, X: inputs.X.cut({ orientation, slotEntries: 1 }) } };
}

for (const [transport, isolated] of TRANSPORTS) {
  test(`${transport}: a step that reads a stream gives the bytes of one thread, on every worker of the page's pool`, async t => {
    page(t, isolated, {}, { toys: true });
    for (const orientation of [0, 1]) {
      const { params, inputs } = passRun(orientation);
      const run = await runKernel(TOY_PASS, { params, inputs, slots: { X: 3 } });
      assertSameRun(runInline(TOY_PASS, { params, inputs }), run, `${transport}, orientation ${orientation}`);
      // Five cores: three for the page's pool, every one the gang's while the reader decodes beside it.
      assert.equal(run.made.workers, 3);
    }
    const priced = () => priceChain([{ program: TOY_PASS, params: {}, inputLengths: { scopeRow: 300 }, streams: { X: passRun(0).inputs.X } }]).workers;
    assert.equal(priced(), 3);
    // Ten cores: the pool's eight, with the reader's eight decode workers beside them.
    holdMachine({ cores: 10, gangWorkers: null });
    getWorkerPool().terminate();
    assert.equal(poolWorkerCount(), 8);
    assert.equal(priced(), 8);
    assert.equal(memoryReport().workingSet[COMPUTE_PART], undefined);
  });

  test(`${transport}: a stream's fill that fails is what the run throws, and the chain is broken`, async t => {
    page(t, isolated, {}, { toys: true });
    const { params, inputs } = passRun(1);
    const broken = new RangeError('a chunk of the matrix is damaged');
    const chain = await openChain([{ program: TOY_PASS, params, inputLengths: { scopeRow: inputs.scopeRow.length }, streams: { X: inputs.X } }]);
    let handed = null;
    await assert.rejects(chain.run(0, {
      inputs: {
        scopeRow: (target, signal) => fillHandoff(target, inputs.scopeRow, signal),
        X: async (target, signal) => {
          handed = target;
          await fillStream(target, { ...inputs.X, block: j => {
            if (j === 3) throw broken;
            return inputs.X.block(j);
          } }, signal);
        },
      },
    }), error => error === broken);
    assert.equal(typeof handed.deliver, 'function', 'the blocks go to the gang through the page');
    await assert.rejects(chain.run(0, { inputs: {} }), { code: 'chain-ended' });
    await chain.close();
    assert.equal(getWorkerPool().getStats().gangWorkers, 0);
  });
}

for (const [transport, isolated] of TRANSPORTS) {
  test(`${transport}: a run stopped while it waits for a block settles its fill first; its workers are ended, and the next chain gives the bytes of one thread`, async t => {
    page(t, isolated, {}, { toys: true });
    const { params, inputs } = passRun(0);
    // Two slots, as a run whose room holds no traversal has: its blocks are filled again on every traversal.
    const steps = [{ program: TOY_PASS, params, inputLengths: { scopeRow: inputs.scopeRow.length }, streams: { X: { ...inputs.X, slots: STREAM_SLOTS } } }];
    const chain = await openChain(steps);
    const stopper = new AbortController();
    // Block 0, then nothing until the run stops it.
    const stall = stallingFill(inputs.X);
    const run = chain.run(0, { signal: stopper.signal, inputs: { scopeRow: (target, signal) => fillHandoff(target, inputs.scopeRow, signal), X: stall.fill } });
    const workers = getWorkerPool().workers.slice(0, chain.price.workers);
    // The gang named block 1, which never comes: it waits for it.
    await stall.named;
    stopper.abort();
    await assert.rejects(run, isCancellation);
    assert.equal(stall.stopped(), true, 'the run answered once its fill had settled');
    assert.ok(getWorkerPool().workers.slice(0, workers.length).every((worker, at) => worker !== workers[at]), 'a stop ends the gang\'s workers');
    await chain.close();
    assert.equal(memoryReport().workingSet[COMPUTE_PART], undefined);
    const again = await openChain(steps);
    const first = await again.run(0, { inputs: { scopeRow: (target, signal) => fillHandoff(target, inputs.scopeRow, signal), X: (target, signal) => fillStream(target, inputs.X, signal) } });
    const read = Object.fromEntries(await Promise.all(Object.entries(first.outputs).map(async ([name, handoff]) => [name, await readHandoff(handoff)])));
    assertSameRun(runInline(TOY_PASS, { params, inputs }), { summary: first.summary, outputs: read }, 'after the stopped run');
    assert.deepEqual(first.streams.X, { blocks: 2 * inputs.X.integers.blocks, entries: 2 * 1322, readerMs: null, intakeMs: null, readMs: null, fetchedBytes: 0, decodedBytes: 0, rounded: 0 }, 'blocks this thread held: nothing read');
    await again.close();
  });
}

for (const [transport, isolated] of TRANSPORTS) {
  test(`${transport}: what the reader spent an entry of a pass, and a decoded byte it took in, is what plans read, held or measured, though its answer comes after the gang is done`, async t => {
    const members = membersRunning();
    page(t, isolated, {}, { toys: true, watch: { seen: members.seen } });
    assert.deepEqual([passEntryNs('genes'), passIntakeNs()], [null, null], 'no pass yet');
    const { params, inputs } = passRun(1);
    // A fill that read from a file says how long its reader took, in a message that comes after its last block, and
    // is stopped as a reader's call is. Here the message comes once every member has answered and every promise job
    // their answers queued has run, which is when the run decides whether to wait for its fills: a run that stopped
    // a fill which had written every block would stop this one.
    const reading = async (target, signal) => {
      const fill = await fillStream(target, inputs.X, signal);
      await new Promise((resolve, reject) => {
        const stopWaiting = onAbort(signal, () => reject(signal.reason));
        members.answered().then(promiseJobsRun).then(() => {
          stopWaiting();
          resolve();
        });
      });
      return { ...fill, readerMs: 2, intakeMs: 3, decodedBytes: 6e6 };
    };
    await runKernel(TOY_PASS, { params, inputs });
    assert.deepEqual([passEntryNs('genes'), passIntakeNs()], [null, null], 'blocks this thread held cost the reader nothing');
    const chain = await openChain([{ program: TOY_PASS, params, inputLengths: { scopeRow: inputs.scopeRow.length }, streams: { X: inputs.X } }]);
    const { streams } = await chain.run(0, { inputs: { scopeRow: (target, signal) => fillHandoff(target, inputs.scopeRow, signal), X: reading } });
    await chain.close();
    assert.notEqual(streams.X, null, 'a fill that wrote every block is waited for, not stopped');
    assert.equal(passEntryNs('genes'), (2 * 1e6) / streams.X.entries);
    assert.equal(passEntryNs('cells'), null, 'a pass by genes says nothing of one by cells');
    // Its intake a decoded byte, whichever way it read: 3 ms for 6 MB.
    assert.equal(passIntakeNs(), 0.5);
    holdMachine({ cores: 5, gangWorkers: null, passEntryNs: 7, passIntakeNs: 2 });
    assert.deepEqual([passEntryNs('cells'), passIntakeNs()], [7, 2]);
  });
}

/** `toy-pass` read by rows, one row grain a block (five blocks a traversal, two traversals), as one step of a chain. */
/** A machine that ran `phase` once on each of 1 to 6 workers, `calls` calls and `count` counts in `ms` (`kernelRuns`). */
function ranAt(phase, calls, count, ms) {
  return Object.fromEntries([1, 2, 3, 4, 5, 6].map(workers => [`${phase}@${workers}`, [[calls, count, ms]]]));
}

/** Two traversals of `toy-pass` over `X` by rows as measured: `ms` in `rows`, and no time in what else reads the stream. */
function toyRan({ integers: { blocks, rows, genes } }, ms) {
  return {
    ...ranAt('toy-pass.rows', 2 * blocks, 2 * rows, ms),
    ...ranAt('toy-pass.gsum', 2 * blocks, 2 * genes, 0),
    ...ranAt('toy-pass.weigh', blocks, rows, 0),
  };
}

function residentSteps(slots) {
  const { params, inputs } = passRun(0);
  const X = slots === undefined ? inputs.X : { ...inputs.X, slots };
  return { params, inputs, steps: [{ program: TOY_PASS, params, inputLengths: { scopeRow: inputs.scopeRow.length }, streams: { X } }] };
}

/** The fills of `toy-pass`'s inputs from what this thread holds; `wrote` counts the blocks its stream's fill wrote. */
function toyFills(inputs, wrote = []) {
  return {
    scopeRow: (target, signal) => fillHandoff(target, inputs.scopeRow, signal),
    X: async (target, signal) => {
      const fill = await fillStream(target, inputs.X, signal);
      wrote.push(fill.blocks);
      return fill;
    },
  };
}

/**
 * A stream's target as its fill is given it, with the bytes posted and not
 * landed pushed to `posted` as each piece goes.
 */
function watchPosted(target, posted) {
  const flying = new Map();
  const land = upTo => {
    for (const b of flying.keys()) if (b <= upTo) flying.delete(b);
  };
  const watched = {
    wire: target.wire,
    deliver(message, transfer) {
      if (message.values !== undefined) {
        flying.set(message.block, (flying.get(message.block) ?? 0) + message.values.byteLength);
        posted.push([...flying.values()].reduce((sum, bytes) => sum + bytes, 0));
      }
      target.deliver(message, transfer);
    },
  };
  target.free = upTo => { land(upTo); watched.free?.(upTo); };
  target.landed = upTo => { land(upTo); watched.landed?.(upTo); };
  return watched;
}

/** A run's outputs, read into this thread. */
const readOutputs = async outputs => Object.fromEntries(await Promise.all(Object.entries(outputs).map(async ([name, handoff]) => [name, await readHandoff(handoff)])));

for (const [transport, isolated] of TRANSPORTS) {
  test(`${transport}: a stream read on more than one traversal is read once where the room holds a traversal: the bytes of one thread and of a run that reads it each time, its slots priced and counted while the chain is open, and given back with its workers`, async t => {
    const { ended } = page(t, isolated, {}, { toys: true });
    const { params, inputs, steps } = residentSteps();
    const B = inputs.X.integers.blocks;
    assert.ok(B > STREAM_SLOTS, 'a traversal of more blocks than a run holds when it reads the stream each time');
    const held = priceChain(steps);
    const each = priceChain(residentSteps(STREAM_SLOTS).steps);
    assert.deepEqual(held.steps.map(step => [step.traversals, step.reads]), [[2, 1]], 'two traversals, one read');
    assert.deepEqual(each.steps.map(step => [step.traversals, step.reads]), [[2, 2]]);
    assert.equal(held.workers, each.workers, 'holding the stream takes no worker from the run');
    assert.equal(each.residentBytes, 0);
    // Its slots are every block of a traversal (in the arena on shared memory, each member's shares handed over); the
    // peak holds them beside the rest, where a run that reads it each time holds its slots' worth.
    assert.equal(held.residentBytes % B, 0);
    const eachStreams = planChain(residentSteps(STREAM_SLOTS).steps, { transport, workers: each.workers }).steps[0].streamBytes.X;
    assert.equal(held.peakBytes - each.peakBytes, held.residentBytes - eachStreams);
    if (isolated) assert.equal(eachStreams, (held.residentBytes / B) * STREAM_SLOTS, 'on shared memory one copy of each slot');

    const one = runInline(TOY_PASS, { params, inputs });
    for (const [what, asked] of [['held', steps], ['read on each traversal', residentSteps(STREAM_SLOTS).steps]]) {
      const chain = await openChain(asked);
      assert.equal(memoryReport().workingSet[COMPUTE_PART], chain.price.peakBytes, `${what}: counted while open`);
      const wrote = [];
      const fills = toyFills(inputs, wrote);
      const posted = [];
      const ran = await chain.run(0, { inputs: { ...fills, X: (target, signal) => fills.X(watchPosted(target, posted), signal) } });
      assert.deepEqual(wrote, [what === 'held' ? B : 2 * B], `${what}: the blocks its fill wrote`);
      // What a price counts beside the chain for the stream's filler: no more is ever on its way.
      const { postedBytes, streamBytes } = planChain(residentSteps(what === 'held' ? B : STREAM_SLOTS).steps, { transport, workers: chain.price.workers }).steps[0];
      assert.ok(posted.length > 0 && Math.max(...posted) <= postedBytes.X, `${what}: ${Math.max(...posted)} bytes on their way at most, of the ${postedBytes.X} its plan says`);
      if (what === 'held') assert.ok(postedBytes.X < streamBytes.X, 'a held stream is not posted whole at once');
      assertSameRun(one, { summary: ran.summary, outputs: await readOutputs(ran.outputs) }, `${transport}, ${what}`);
      const workers = getWorkerPool().workers.slice(0, chain.price.workers);
      await chain.close();
      assert.equal(memoryReport().workingSet[COMPUTE_PART], undefined, `${what}: nothing counted once the chain is closed`);
      // Its memory given back: the workers that held the arena were ended, and nothing of it is kept.
      assert.ok(workers.every(worker => ended.has(worker)), `${what}: the workers it ran on were ended`);
      assert.equal(memoryReport().shares.analysis.heldBytes, 0, `${what}: nothing kept`);
    }
  });

  test(`${transport}: a run that holds its stream, stopped once its fill wrote block 0 alone or the whole traversal, settles the fill and gives its arena back`, async t => {
    page(t, isolated, {}, { toys: true });
    const { params, inputs, steps } = residentSteps();
    for (const when of ['block 0 alone', 'the traversal written']) {
      const chain = await openChain(steps);
      assert.ok(chain.price.residentBytes > 0, when);
      const stopper = new AbortController();
      let settled = false;
      const run = chain.run(0, {
        signal: stopper.signal,
        inputs: {
          scopeRow: (target, signal) => fillHandoff(target, inputs.scopeRow, signal),
          X: async (target, signal) => {
            // Block 0 alone, then a stop the fill waits for; or the whole traversal, then the stop.
            await fillStream(when === 'block 0 alone' ? { ...target, wire: { ...target.wire, blocks: 1 } } : target, inputs.X, signal);
            stopper.abort();
            await new Promise((resolve, reject) => onAbort(signal, () => {
              settled = true;
              reject(signal.reason);
            }));
          },
        },
      });
      await assert.rejects(run, isCancellation);
      assert.equal(settled, true, `${when}: the run answered once its fill had settled`);
      await chain.close();
      assert.equal(memoryReport().workingSet[COMPUTE_PART], undefined, when);
      assert.equal(memoryReport().shares.analysis.heldBytes, 0, `${when}: nothing of the stopped run is kept`);
      const again = await openChain(steps);
      const ran = await again.run(0, { inputs: toyFills(inputs) });
      assertSameRun(runInline(TOY_PASS, { params, inputs }), { summary: ran.summary, outputs: await readOutputs(ran.outputs) }, `${transport}, after a stop ${when}`);
      await again.close();
    }
  });

  test(`${transport}: a stream is held only where the room holds all of it: a room a byte smaller reads it on every traversal where that is over sooner than holding it on fewer workers, and its price says so`, async t => {
    page(t, isolated, {}, { toys: true });
    const { params, inputs, steps } = residentSteps();
    const held = priceChain(steps);
    const each = priceChain(residentSteps(STREAM_SLOTS).steps);
    // Once in the arena on shared memory; handed over, each member's shares of the blocks, outside the arenas.
    const plan = planChain(residentSteps(inputs.X.integers.blocks).steps, { transport, workers: held.workers });
    assert.ok(held.workers > 1, 'a gang of more than one worker: handed over, more than one share');
    assert.equal(held.residentBytes, plan.steps[0].streamBytes.X);
    assert.equal(plan.steps[0].layout.streams.X.bytes, isolated ? held.residentBytes : 0, 'in the arena on shared memory only');
    t.after(() => setWorkingSet('elsewhere', 0));
    const priceIn = room => {
      setWorkingSet('elsewhere', memoryAllowanceBytes() - room);
      return priceChain(steps);
    };
    // The least room that holds it is the run that holds every copy.
    const fits = priceIn(held.peakBytes);
    assert.deepEqual([fits.workers, fits.peakBytes, fits.residentBytes, fits.limit], [held.workers, held.peakBytes, held.residentBytes, null], 'its copies fit: held');
    const tight = priceIn(held.peakBytes - 1);
    assert.deepEqual([tight.workers, tight.peakBytes, tight.residentBytes, tight.limit], [each.workers, each.peakBytes, 0, null], 'a byte less: read on every traversal');
    assert.deepEqual(tight.steps.map(step => [step.traversals, step.reads]), [[2, 2]], 'priced as read on each traversal');
    // Handed over, each worker holds an arena: fewer workers would hold the stream in that room. No reader's time is said
    // here, so reading it again costs nothing and the most workers are over soonest.
    const fewer = planChain(residentSteps(inputs.X.integers.blocks).steps, { transport, workers: held.workers - 1 }).heldBytes;
    if (!isolated) assert.ok(fewer <= held.peakBytes - 1, `${held.workers - 1} workers that hold the stream fit the room: ${fewer} bytes`);
    // The run follows its price, and the memory model counts what the price said.
    const chain = await openChain(steps);
    assert.deepEqual([chain.price.residentBytes, memoryReport().workingSet[COMPUTE_PART]], [0, tight.peakBytes]);
    const wrote = [];
    const ran = await chain.run(0, { inputs: toyFills(inputs, wrote) });
    assert.deepEqual(wrote, [2 * inputs.X.integers.blocks], 'every traversal filled');
    assertSameRun(runInline(TOY_PASS, { params, inputs }), { summary: ran.summary, outputs: await readOutputs(ran.outputs) }, `${transport}, room too small`);
    await chain.close();
  });

  test(`${transport}: every example of every kernel program is planned as the page runs it, a stream of no blocks among them: such a stream is held by no plan, and its run gives the bytes of one thread`, async t => {
    page(t, isolated);
    const empty = [];
    for (const program of await loadPrograms()) {
      for (const example of program.examples) {
        const inputs = example.inputs(makeStream(1));
        const { arrays, streams } = splitInputs(program, inputs, example.params);
        const where = `${transport}, ${program.id}, ${example.name}`;
        // The planner tries the chain on each number of workers, each stream it reads again held, each output stream held.
        const price = priceChain([{ program, params: example.params, inputLengths: inputLengthsOf(arrays), streams }]);
        if (!Object.values(streams).some(cut => cut.integers.blocks === 0)) continue;
        empty.push(where);
        assert.equal(price.residentBytes, 0, `${where}: a stream of no blocks holds nothing resident`);
        assertSameRun(runInline(program, { params: example.params, inputs }), await runKernel(program, { params: example.params, inputs }), where);
      }
    }
    // An empty matrix read on two traversals: the size factors' genes that hold a large share of a cell's counts.
    assert.ok(empty.some(where => where.includes('highly-expressed')), `the examples of a stream of no blocks: ${empty.join('; ')}`);
  });
}

/** `toy-pass` over a matrix of `rows` cells read by rows, its scope in order, as one step of a chain read at `readMs` a traversal. */
function toyShare(rows, readMs) {
  const X = toyMatrix(makeStream(1), { rows, genes: 37, density: 0.12 }).cut({ orientation: 0, slotEntries: 1 });
  const inputs = { X, scopeRow: Uint32Array.from({ length: rows }, (_, i) => i) };
  return { params: {}, inputs, steps: [{ program: TOY_PASS, params: {}, inputLengths: { scopeRow: rows }, streams: { X: { ...X, readMs } } }] };
}

test('a share is planned with the choices of the plan of every cell: no more workers and no stream held that it does not take, so a share never costs more than a larger one; and it runs as priced, with the bytes of one thread. Where every cell fits on no number of workers, a share is planned as it is alone', async t => {
  const { ended } = page(t, false, {}, { toys: true });
  t.after(() => setWorkingSet('elsewhere', 0));
  /**
   * In a room that holds `whole` on one worker and no more (`short` bytes less: on none), each of `shares` alone and
   * planned with `whole`, and `whole`.
   */
  const planned = (transport, sharesSteps, whole, short = 0) => {
    setWorkingSet('elsewhere', 0);
    setWorkingSet('elsewhere', memoryAllowanceBytes() - planChain(whole, { transport, workers: 1 }).heldBytes + short);
    return { alone: sharesSteps.map(steps => priceChain(steps)), bounded: [...sharesSteps.map(steps => priceChain(steps, { whole })), priceChain(whole)] };
  };
  /** What a plan chose: its workers, what it holds, the streams it holds and the traversals it reads. */
  const chosen = price => ({ workers: price.workers, peakBytes: price.peakBytes, residentBytes: price.residentBytes, reads: price.steps.map(step => step.reads), limit: price.limit });
  /** Where every cell fits on no worker, each share's plan is its own: the most workers and streams its memory allows. */
  const unbound = (prices, what) => {
    assert.equal(prices.bounded.at(-1).limit?.what, 'memory', `${what}: every cell fits on no number of workers`);
    assert.deepEqual(prices.bounded.slice(0, -1).map(chosen), prices.alone.map(chosen), `${what}: each share planned as it is alone`);
  };
  const rising = (prices, what) => {
    assert.ok(prices.every(price => price.ms > 0), `${what}: every share priced`);
    // A price counts what is left of a start of the workers under way, less at each moment: shares compared are
    // priced in one state of the pool, so each waits the same start.
    assert.ok(prices.every(price => price.startMs === prices[0].startMs), `${what}: one state of the pool, the same start: ${prices.map(price => price.startMs).join(', ')}`);
    for (let at = 1; at < prices.length; at++) {
      for (const part of ['ms', 'peakBytes']) assert.ok(prices[at - 1][part] <= prices[at][part], `${what}: share ${at - 1} against ${at}, ${part}: ${prices[at - 1][part]} against ${prices[at][part]}`);
      assert.ok(prices[at - 1].steps[0].reads <= prices[at].steps[0].reads, `${what}: share ${at - 1} against ${at}, the traversals read`);
    }
  };

  // Handed over, every worker holds the arena: alone, a share planned on the most workers the room holds holds more than
  // a larger one planned on fewer. Planned with its whole, it runs on the whole's workers, and costs no more.
  const search = rows => [{ program: NEIGHBOR_SEARCH, params: { ...NEIGHBOR_SEARCH.examples[0].params, d: 12, k: 5 }, inputLengths: { latent: rows * 12 } }];
  const searched = planned('handed', [search(4000), search(14_000), search(20_000)], search(40_000));
  const whole = searched.bounded.at(-1);
  assert.deepEqual([whole.workers, whole.limit], [1, null], 'the whole fits on one worker');
  assert.ok(searched.alone[1].workers > searched.alone[2].workers && searched.alone[1].peakBytes > searched.alone[2].peakBytes,
    `alone, a smaller share on ${searched.alone[1].workers} workers holds ${searched.alone[1].peakBytes} bytes, a larger on ${searched.alone[2].workers} ${searched.alone[2].peakBytes}`);
  assert.ok(searched.bounded.every(price => price.workers === whole.workers && price.limit === null));
  rising(searched.bounded, 'handed, the search');
  // A byte less, and every cell fits on no worker: a share takes the most workers its own memory allows.
  const beyond = planned('handed', [search(4000), search(14_000), search(20_000)], search(40_000), 1);
  unbound(beyond, 'handed, the search');
  assert.ok(beyond.alone[0].workers > 1 && beyond.alone[1].workers > 1, `alone, the smaller shares run on ${beyond.alone[0].workers} and ${beyond.alone[1].workers} workers`);

  for (const [transport, isolated] of TRANSPORTS) {
    // The chain the last transport ran ended its gang's workers at its close, and new ones start in their place.
    await closesSettled();
    Object.defineProperty(globalThis, 'crossOriginIsolated', { configurable: true, value: isolated });
    // A stream read on two traversals: a share holds it where the room holds all of it, and the whole, a room this
    // tight, reads it on every traversal. Planned with its whole, a share reads it as the whole does.
    const sizes = [900, 1500, 1800];
    const readMs = rows => () => rows / 100;
    const shares = sizes.map(rows => toyShare(rows, readMs(rows)));
    const { inputs: wholeInputs, steps: wholeSteps } = toyShare(3000, readMs(3000));
    holdMachine({ cores: 5, gangWorkers: null, kernelRuns: toyRan(wholeInputs.X, 6) });
    const read = planned(transport, shares.map(share => share.steps), wholeSteps);
    assert.equal(read.bounded.at(-1).residentBytes, 0, `${transport}: the whole reads its stream on every traversal`);
    assert.ok(read.alone.some((price, at) => at > 0 && read.alone[at - 1].peakBytes > price.peakBytes && read.alone[at - 1].residentBytes > 0),
      `${transport}: alone, a smaller share holds its stream and more bytes than a larger one that does not`);
    assert.ok(read.bounded.every(price => price.residentBytes === 0 && price.steps[0].reads === 2), `${transport}: planned with its whole, each share reads it on every traversal`);
    rising(read.bounded, `${transport}, the stream`);

    // The run plans as its price did, is counted as it said, and gives the bytes of one thread.
    const { params, inputs, steps } = shares[1];
    const chain = await openChain(steps, { whole: wholeSteps });
    const priced = read.bounded[1];
    assert.deepEqual([chain.price.workers, chain.price.peakBytes, chain.price.residentBytes], [priced.workers, priced.peakBytes, priced.residentBytes], `${transport}: the run's plan is its price's`);
    assert.equal(memoryReport().workingSet[COMPUTE_PART], priced.peakBytes);
    const wrote = [];
    const ran = await chain.run(0, { inputs: toyFills(inputs, wrote) });
    assert.deepEqual(wrote, [2 * inputs.X.integers.blocks], `${transport}: every traversal filled`);
    assertSameRun(runInline(TOY_PASS, { params, inputs }), { summary: ran.summary, outputs: await readOutputs(ran.outputs) }, `${transport}, a share planned with its whole`);
    const workers = getWorkerPool().workers.slice(0, chain.price.workers);
    await chain.close();
    assert.ok(workers.every(worker => ended.has(worker)));

    // A byte less, and every cell fits on no worker: a share holds its stream where its own memory allows, and runs so.
    const beyond = planned(transport, shares.map(share => share.steps), wholeSteps, 1);
    unbound(beyond, `${transport}, the stream`);
    const holds = beyond.alone.findIndex(price => price.residentBytes > 0);
    assert.ok(holds >= 0, `${transport}: alone, a share holds its stream`);
    const share = shares[holds];
    const own = await openChain(share.steps, { whole: wholeSteps });
    assert.deepEqual(chosen(own.price), chosen(beyond.alone[holds]), `${transport}: the run's plan is its price's`);
    const filled = [];
    const again = await own.run(0, { inputs: toyFills(share.inputs, filled) });
    assert.deepEqual(filled, [share.inputs.X.integers.blocks], `${transport}: one traversal filled, the next read from the slots`);
    assertSameRun(runInline(TOY_PASS, { params: share.params, inputs: share.inputs }), { summary: again.summary, outputs: await readOutputs(again.outputs) }, `${transport}, a share planned alone`);
    await own.close();
  }
});

test('a step that holds its stream is priced from the reader\'s first traversal alone', t => {
  page(t, true, {}, { toys: true });
  const { inputs, steps } = residentSteps();
  const n = inputs.scopeRow.length;
  const kernelMs = (2 * n * 1e4) / 1e6;
  holdMachine({ cores: 5, gangWorkers: null, kernelRuns: toyRan(inputs.X, kernelMs) });
  const asked = [];
  const priced = readMs => priceChain([{ ...steps[0], streams: { X: { ...steps[0].streams.X, readMs } } }]);
  const first = priced(traversal => {
    asked.push(traversal);
    return 40;
  });
  assert.deepEqual(first.steps.map(step => [step.traversals, step.reads]), [[2, 1]]);
  assert.deepEqual([...new Set(asked)], [0], 'the reader is asked for the traversal it reads');
  // The first traversal takes the longer of its kernels and the reader; the second, its kernels alone. A price of one
  // step is its step's time with the workers' start added once, compared as it is made: taking the start off again
  // would round.
  assert.equal(first.ms, first.startMs + (40 + kernelMs / 2));
  const fast = priced(() => 0.5);
  assert.equal(fast.ms, fast.startMs + kernelMs);
});

test('a step that reads a stream is priced traversal by traversal: the longer of its kernels and its reader', t => {
  page(t, true, {}, { toys: true });
  const { params, inputs } = passRun(0);
  const n = inputs.scopeRow.length;
  // Two traversals of `rows`, measured at 1e4 ns a count on whatever workers its calls take: 6 ms of kernels, 3 ms a
  // traversal.
  const kernelMs = (2 * n * 1e4) / 1e6;
  holdMachine({ cores: 5, gangWorkers: null, kernelRuns: toyRan(inputs.X, kernelMs) });
  const asked = [];
  // Two slots: the stream is read on each traversal (a stream held resident is priced in its own case below).
  const reading = readMs => [{ program: TOY_PASS, params, inputLengths: { scopeRow: n }, streams: { X: { ...inputs.X, readMs, slots: STREAM_SLOTS } } }];
  const priced = readMs => priceChain(reading(readMs));
  const without = priceChain([{ program: TOY_PASS, params, inputLengths: { scopeRow: n }, streams: { X: { ...inputs.X, slots: STREAM_SLOTS } } }]);
  // A price of one step is its step's time with the workers' start added once (taking it off again would round).
  assert.equal(without.ms, without.startMs + kernelMs, 'a stream no reader prices is its kernels alone');
  assert.deepEqual(without.steps.map(step => [step.workers, step.traversals, step.reads]), [[poolWorkerCount(), 2, 2]]);
  // The first traversal fetches, the second reads what it kept: each takes the longer of the two.
  const first = priced(traversal => {
    asked.push(traversal);
    return traversal === 0 ? 40 : 0.5;
  });
  assert.equal(first.ms, first.startMs + (40 + kernelMs / 2));
  assert.deepEqual([...new Set(asked)], [0, 1], 'the reader is asked for each traversal');
  // A reader slower than the kernels on every traversal: the reader's time.
  const slow = priced(() => 80);
  assert.equal(slow.ms, slow.startMs + 160);
  // A pass the reader holds in part, its first blocks: a later traversal takes those at the kernels' pace, with nothing
  // read beside them, and only then reads the rest.
  holdMachine({ cores: 5, gangWorkers: null, kernelRuns: toyRan(inputs.X, kernelMs), heldPassNs: { pack: 2, again: 1 } });
  const [step] = reading(() => 80);
  const pass = { name: 'X', readers: 1, first: true, entries: 1000, packedBytes: 1 << 20, exact: true, fetches: true };
  t.after(() => setWorkingSet('elsewhere', 0));
  setWorkingSet('elsewhere', memoryAllowanceBytes() - without.peakBytes - pass.packedBytes / 2);
  const part = priceChain([{ ...step, streams: { X: { ...step.streams.X, pass } } }]);
  const held = part.residentBytes / pass.packedBytes;
  assert.ok(held > 0.49 && held < 0.51, `about half of it held: ${held}`);
  const packMs = (held * pass.entries * 2) / 1e6;
  assert.ok(Math.abs(part.ms - part.startMs - (80 + packMs + held * (kernelMs / 2) + (1 - held) * 80)) < 1e-9, `${part.ms - part.startMs} ms`);
  setWorkingSet('elsewhere', 0);
  // No rate for a kernel phase: no time, whatever the reader's.
  holdMachine({ cores: 5, gangWorkers: null });
  getWorkerPool().terminate();
  assert.equal(priced(() => 40).ms, null);
});

for (const [transport, isolated] of TRANSPORTS) {
  test(`${transport}: an output a later step reads is held in the price until that step, on every worker that holds the arena`, t => {
    page(t, isolated);
    const latent = exampleLatent(makeStream(4), 500, 9);
    const search = { program: NEIGHBOR_SEARCH, params: { ...NEIGHBOR_SEARCH.examples[0].params, d: 6, k: 4 } };
    const exact = { program: NEIGHBOR_EXACT, params: { d: 9, k: 6 }, inputLengths: { latent: latent.length } };
    // The second step reads a latent of its own; the third, the first step's distances (500 rows of 6), or one handed over alike.
    const linkedSteps = [exact, { ...search, inputLengths: { latent: 500 * 6 } }, { ...search, links: { latent: { step: 0, output: 'knnDistances' } } }];
    const apartSteps = [exact, { ...search, inputLengths: { latent: 500 * 6 } }, { ...search, inputLengths: { latent: 500 * 6 } }];
    const linked = priceChain(linkedSteps);
    const apart = priceChain(apartSteps);
    assert.equal(linked.workers, apart.workers);
    const [linkedPlan, apartPlan] = [linkedSteps, apartSteps].map(steps => planChain(steps, { transport, workers: linked.workers }));
    assert.ok(linkedPlan.arenaBytes - apartPlan.arenaBytes >= 500 * 6 * 4, `the distances live through the second step: ${linkedPlan.arenaBytes} against ${apartPlan.arenaBytes}`);
    // The price is the plan's peak: the arena, in whole pages of the kernels' memory, on every worker that holds it.
    const { arenas, bytes } = linkedPlan.steps[0].layout;
    assert.equal((arenas ?? [bytes]).length, isolated ? 1 : linked.workers);
    assert.equal(linked.peakBytes, linkedPlan.heldBytes);
    assert.ok(linked.peakBytes >= (arenas ?? [bytes]).reduce((sum, each) => sum + Math.ceil(each / ARENA_PAGE_BYTES) * ARENA_PAGE_BYTES, 0), 'each holder\'s arena counted whole');
  });
}

/**
 * A chain of two steps: `toy-rows-out` writes an output stream of 40 rows of 50 (8 blocks), `toy-rows-in` reads it in
 * three traversals; `slots`: the blocks the output stream's slots hold, as the caller says (none: as the plan holds it).
 */
function rowsChain(slots) {
  const rng = makeStream(9);
  const x = Float32Array.from({ length: 50 }, () => rng.unit());
  const w = Float32Array.from({ length: 40 }, () => rng.unit());
  const cut = toyRowsCut({ rows: 40, row: 50, blockRows: 5 });
  const steps = [
    { program: TOY_ROWS_OUT, params: { rows: 40 }, inputLengths: { x: x.length }, streams: { D: { blockRows: 5, ...(slots === undefined ? {} : { slots }) } } },
    { program: TOY_ROWS_IN, params: { traversals: 3 }, inputLengths: { w: w.length }, streams: { R: { from: { step: 0, stream: 'D' } } } },
  ];
  const written = runInline(TOY_ROWS_OUT, { params: { rows: 40 }, inputs: { x, D: cut } });
  const read = runInline(TOY_ROWS_IN, { params: { traversals: 3 }, inputs: { w, R: rowsSource(heldRows(written.outputs.D, 50), cut, { head: 'RHead', rows: 'RRows' }) } });
  return { x, w, cut, steps, written, read };
}

/** Run `rowsChain`'s two steps on `chain`: the output stream, where spilled, taken into this thread and filled back. */
async function runRows(chain, { x, w, cut }, { take = null } = {}) {
  let taken = null;
  const first = await chain.run(0, {
    inputs: {
      x: (target, signal) => fillHandoff(target, x, signal),
      D: take ?? (async (handoff, signal) => {
        taken = await readHandoff(handoff, signal);
        return { bytes: taken.byteLength, writeMs: 0 };
      }),
    },
  });
  const total = await readHandoff(first.outputs.total);
  const second = await chain.run(1, {
    inputs: {
      w: (target, signal) => fillHandoff(target, w, signal),
      R: (target, signal) => {
        // A stream read of a spill is handed the writer's cut with its target.
        assert.deepEqual(target.cut.integers, cut.integers);
        return fillStream(target, rowsSource(heldRows(taken, 50), target.cut, { head: 'RHead', rows: 'RRows' }), signal);
      },
    },
  });
  return { first, total, second, out: await readHandoff(second.outputs.out), taken };
}

for (const [transport, isolated] of TRANSPORTS) {
  test(`${transport}: an output stream a later step reads is held where the room holds all of it and read in place, on fewer workers where a smaller room holds it on those and the chain is over sooner; a room that holds it on none spills it, its blocks taken as they are written and the later step filled from them; the bytes of one thread each way, as the price says`, async t => {
    page(t, isolated, {}, { toys: true });
    // Kernels that take no time, whatever the runs here take: what the chain waits for is the store, where it spills.
    const phases = [TOY_ROWS_OUT, TOY_ROWS_IN].flatMap(program => Object.keys(program.phases).map(phase => `${program.id}.${phase}`));
    holdMachine({ cores: 5, gangWorkers: null, kernelRuns: Object.assign({}, ...phases.map(phase => ranAt(phase, 1, 1, 0))) });
    const run = rowsChain();
    const held = priceChain(run.steps);
    const spilled = priceChain(rowsChain(2).steps);
    const bytes = 40 * 50 * 4;
    assert.deepEqual(held.outputStreams, [{ step: 0, stream: 'D', bytes, held: true }], 'held where the room holds it');
    assert.equal(held.spilledBytes, 0);
    assert.deepEqual(spilled.outputStreams, [{ step: 0, stream: 'D', bytes, held: false }]);
    assert.equal(spilled.spilledBytes, bytes);
    assert.equal(spilled.workers, held.workers, 'holding it takes no worker from the run');
    // Held, the later step reads it from nobody; spilled, it reads it back on each traversal, or once where the room
    // holds every block in its own slots (a stream read on more than one traversal held resident).
    assert.deepEqual(held.steps.map(step => [step.traversals, step.reads]), [[0, 0], [3, 0]]);
    assert.deepEqual(spilled.steps.map(step => [step.traversals, step.reads]), [[0, 0], [3, spilled.residentBytes > 0 ? 1 : 3]]);
    assert.deepEqual(priceChain([rowsChain(2).steps[0], { ...run.steps[1], streams: { R: { from: { step: 0, stream: 'D' }, slots: 2 } } }]).steps.map(step => step.reads), [0, 3], 'read back on each traversal in two slots');
    // A reader whose slots the caller said reads it filled: the stream stays spilled, whatever the room.
    assert.equal(priceChain([run.steps[0], { ...run.steps[1], streams: { R: { from: { step: 0, stream: 'D' }, slots: 2 } } }]).outputStreams[0].held, false);
    t.after(() => setWorkingSet('elsewhere', 0));
    const priceIn = room => {
      setWorkingSet('elsewhere', memoryAllowanceBytes() - room);
      return priceChain(run.steps);
    };
    // The least room that holds it is the run that holds it. In a byte less, down to the room that holds it on no number of
    // workers: held on fewer of them, since each spill is read back three times.
    let room = held.peakBytes;
    let tight = priceIn(room);
    const rooms = [];
    while (tight.outputStreams[0].held) {
      assert.ok(tight.peakBytes <= room && tight.limit === null, 'what it holds fits the room');
      if (rooms.length > 0) assert.ok(tight.workers < rooms.at(-1).workers, 'no room to hold it on as many workers');
      rooms.push({ room, workers: tight.workers });
      room = tight.peakBytes - 1;
      tight = priceIn(room);
    }
    assert.ok(rooms.length > 1 && rooms[0].workers === held.workers, `held on ${rooms.map(({ workers }) => workers).join(', ')} workers`);
    assert.deepEqual([tight.limit, tight.spilledBytes], [null, bytes], 'spilled where no number of workers holds it');
    // The run follows its price: held, nothing is taken; spilled, every row is, and the bytes are one thread's.
    const ways = [...rooms.map(({ room: within, workers }) => ({ what: `held on ${workers}`, within, workers, asked: run, spills: false })),
      { what: 'spilled for want of room', within: room, workers: tight.workers, asked: run, spills: true },
      { what: 'spilled as the caller said', within: spilled.peakBytes, workers: spilled.workers, asked: rowsChain(2), spills: true }];
    for (const { what, within, workers, asked, spills } of ways) {
      setWorkingSet('elsewhere', memoryAllowanceBytes() - within);
      const chain = await openChain(asked.steps);
      assert.deepEqual([chain.price.outputStreams[0].held, chain.price.workers], [!spills, workers], what);
      const ran = await runRows(chain, asked, { take: spills ? null : () => Promise.reject(new Error('A held stream is taken by nobody.')) });
      await chain.close();
      assert.equal(ran.taken === null, !spills, `${what}: taken where spilled only`);
      if (ran.taken !== null) assert.deepEqual(ran.taken, run.written.outputs.D, `${what}: its rows, taken whole`);
      assert.deepEqual(ran.first.summary, run.written.summary, what);
      assert.deepEqual(ran.total, run.written.outputs.total, what);
      assertSameRun(run.read, { summary: ran.second.summary, outputs: { out: ran.out } }, `${transport}, ${what}`);
      assert.equal(memoryReport().workingSet[COMPUTE_PART], undefined, `${what}: nothing counted once the chain is closed`);
    }
  });

  test(`${transport}: a run that spills, its taker failing or the run stopped while its blocks are taken, ends with its taker settled and nothing kept, and the next chain gives the bytes of one thread`, async t => {
    page(t, isolated, {}, { toys: true });
    const run = rowsChain(2);
    // A taker that fails is what the run throws.
    const failing = await openChain(run.steps);
    const failure = new Error('No room for the scratch.');
    await assert.rejects(failing.run(0, { inputs: { x: (target, signal) => fillHandoff(target, run.x, signal), D: async () => { throw failure; } } }), error => error === failure);
    await failing.close();
    // Stopped once the first piece came: the taker hears the stop, and the run answers once it has settled.
    const stopping = await openChain(run.steps);
    const stopper = new AbortController();
    let settled = false;
    const stopped = stopping.run(0, {
      signal: stopper.signal,
      inputs: {
        x: (target, signal) => fillHandoff(target, run.x, signal),
        D: (handoff, signal) => readHandoff(handoff, signal).finally(() => {
          settled = true;
        }).then(() => new Promise((resolve, reject) => onAbort(signal, () => reject(signal.reason)))),
      },
    });
    stopper.abort();
    await assert.rejects(stopped, isCancellation);
    assert.equal(settled, true, 'the run answered once its taker had settled');
    await stopping.close();
    assert.equal(memoryReport().workingSet[COMPUTE_PART], undefined);
    assert.equal(memoryReport().shares.analysis.heldBytes, 0, 'nothing of the stopped run is kept');
    const again = await openChain(run.steps);
    const ran = await runRows(again, run);
    await again.close();
    assertSameRun(run.read, { summary: ran.second.summary, outputs: { out: ran.out } }, `${transport}, after a failure and a stop`);
  });
}

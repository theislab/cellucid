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
 *   traversal at the same workers, as its price says;
 * - an output stream a later step reads is held where the room holds all of
 *   it, read in place; a room a byte smaller spills it at the same workers,
 *   its blocks taken as they are written and the later step filled from
 *   them, with the bytes of one thread either way and a price that says
 *   which and counts the spill; a run whose taker fails, or that is stopped
 *   while it spills, settles the taker and the next chain runs as new;
 * - the engines' records of the browser spec are compared run by run.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { OperationType } from '../assets/js/app/analysis/operations/operations.js';
import { GeneRoute } from '../assets/js/app/analysis/data/gene-route.js';
import { FRAME_BUDGET_MS, forgetGangWorkers, learnFromFrames, setPageDrawingProbe, taughtGangWorkers, watchFrames } from '../assets/js/app/worker-pool/frame-watch.js';
import {
  COMPUTE_PART, STATED_PHASE_NS, STATED_WORKER_START_MS, chainTransport, forgetKernelRuns, measuredKernelRuns, openChain, passEntryNs, passIntakeNs, runKernel,
} from '../assets/js/app/worker-pool/kernel-run.js';
import { KERNEL_RUN } from '../assets/js/app/worker-pool/task-types.js';
import { getWorkerPool, poolWorkerCount } from '../assets/js/app/worker-pool/worker-pool.js';
import { memoryAllowanceBytes, memoryReport, resetMemoryModel, setWorkingSet } from '../assets/js/data/memory-budget.js';
import { planChain } from '../assets/js/numerics/engine/chain.js';
import { fillHandoff, fillStream, heldRows, readHandoff, rowsSource } from '../assets/js/numerics/engine/handoff.js';
import { ARENA_PAGE_BYTES, ARENA_REFUSED } from '../assets/js/numerics/engine/layout.js';
import { STREAM_SLOTS, inputLengthsOf, runInline, splitInputs } from '../assets/js/numerics/engine/inline.js';
import { defineProgram, rateOn, shapeOf, workAtMost, workOf } from '../assets/js/numerics/program.js';
import { loadPrograms } from '../assets/js/numerics/programs/index.js';
import { FORCEATLAS2 } from '../assets/js/numerics/programs/forceatlas2.js';
import { LABEL_SPREADING } from '../assets/js/numerics/programs/label-spreading.js';
import { NEIGHBOR_EXACT, exampleLatent } from '../assets/js/numerics/programs/neighbor-exact.js';
import { NEIGHBOR_SEARCH } from '../assets/js/numerics/programs/neighbor-search.js';
import { PALANTIR_ORDER } from '../assets/js/numerics/programs/palantir-order.js';
import { SHORTEST_PATHS } from '../assets/js/numerics/programs/shortest-paths.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { priceChain } from './helpers/chain-price.mjs';
import { twin } from './helpers/numerics-twin.mjs';
import { cancel, cancellationKind, isCancellation, onAbort } from '../assets/js/utils/abort.js';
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
    /** A read of an output the chain holds no longer fails at once, naming it and the step that took its place. */
    const gone = (output, step) => new RegExp(`output '${output}' of step 0 of this computation is held no longer: step ${step} \\('${steps[step].program.id}'\\) started`);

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
        await assert.rejects(readHandoff(first.outputs.knnIndices), gone('knnIndices', 1));
      }
      const second = await chain.run(2);
      // The last step overwrote the distances: a read of them now fails at once.
      if (round === 2) await assert.rejects(readHandoff(first.outputs.knnDistances), gone('knnDistances', 2));
      // Each round's steps start from zero in an arena of their own.
      assertSameRun(two, { summary: second.summary, outputs: await read(second.outputs) }, `the last step, ${transport}, round ${round}`);
      if (round === 2) assert.deepEqual(indices, one.outputs.knnIndices);
      assert.deepEqual(first.summary, one.summary);
      await assert.rejects(chain.run(1), /one after the other/);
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
    const held = why => error => error.message.startsWith("The output 'knnDistances' of step 0 of this computation is held no longer: ") && why.test(error.message);

    // Closed: a read begun after it, and one begun before that no piece of has come to.
    const closed = await opened();
    const pending = readHandoff(closed.outputs.knnIndices);
    const ending = assert.rejects(pending, /output 'knnIndices' of step 0 .* held no longer: the computation closed/);
    await closed.chain.close();
    await ending;
    await assert.rejects(readHandoff(closed.outputs.knnDistances), held(/the computation closed/));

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
    await assert.rejects(readHandoff(lost.outputs.knnDistances), held(/./));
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
    const values = Float32Array.from({ length: 1000 }, (_, i) => i);
    const answers = await Promise.all([0, 1, 2].map(worker => pool.executeOnWorker(worker, OperationType.COMPUTE_SUMMARY_STATISTICS, { values: values.slice() })));
    assert.equal(ended, false, 'the kernel still runs');
    for (const answer of answers) assert.equal(answer.count, 1000);
    const any = await pool.execute(OperationType.COMPUTE_SUMMARY_STATISTICS, { values: values.slice() });
    assert.equal(any.count, 1000);
    assert.equal(ended, false);

    stopper.abort();
    await assert.rejects(run, isCancellation);
    await assert.rejects(chain.run(0, { inputs: { latent: filling(latent) } }), /broken/);
    await chain.close();
    assert.equal(pool.getStats().gangWorkers, 0);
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
    const chain = await openChain([step(made)]);
    let summary;
    try {
      const fills = {
        ...Object.fromEntries(Object.entries(arrays).map(([name, view]) => [name, (target, stop) => fillHandoff(target, view, stop)])),
        ...Object.fromEntries(Object.entries(sources).map(([name, source]) => [name, (target, stop) => fillStream(target, source, stop)])),
      };
      ({ summary } = await chain.run(0, { inputs: fills }));
    } finally {
      await chain.close();
    }
    await closesSettled();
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

test('while a chain is open its memory is taken, and a price for once it is closed (what it makes, made again) counts that memory given back', async t => {
  page(t, true);
  const latent = exampleLatent(makeStream(5), 4000, 12);
  const steps = [{ program: NEIGHBOR_SEARCH, params: { ...NEIGHBOR_SEARCH.examples[0].params, d: 12, k: 5 }, inputLengths: { latent: latent.length } }];
  // A room that holds the chain once.
  setWorkingSet('elsewhere', memoryAllowanceBytes() - Math.ceil(1.5 * priceChain(steps).peakBytes));
  t.after(() => setWorkingSet('elsewhere', 0));
  const alone = priceChain(steps);
  assert.equal(alone.limit, null);
  const chain = await openChain(steps);
  try {
    const meanwhile = priceChain(steps);
    assert.ok(meanwhile.workers < alone.workers || meanwhile.limit !== null, 'while it is open, its memory is taken');
    const after = priceChain(steps, { ownBytes: chain.price.peakBytes });
    assert.deepEqual([after.workers, after.peakBytes, after.limit], [alone.workers, alone.peakBytes, null]);
  } finally {
    await chain.close();
  }
});

test('a price before any run is made of the rates a program states for the page\'s transport, its phases\' warm-up, and the engine\'s parts: a run, a call on the gang\'s members, and the call\'s partials merged', t => {
  page(t, true);
  // Eight counts of work in four units, each unit with five partial values, called twice: on the pool's three
  // workers, a count takes a third of what one worker states; the run adds the engine's part, and each call its part
  // for a gang of three (two members past the first) and its twenty partial values merged; the program states what
  // the phase's code takes to come up to speed once a run.
  const probe = defineProgram({
    id: 'priced-probe',
    wasm: false,
    shape: () => ({ n: 8 }),
    buffers: S => ({ out: { type: 'i32', length: S.n, role: 'output' } }),
    phases: {
      fill: {
        units: () => 4, scratch: [], partial: 5, writes: (S, a, u, P, into) => into.write('out', 2 * u, 2 * u + 2), sends: (S, b) => b.out,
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
  const steps = [{ program: probe, params: {}, inputLengths: {} }];
  const stated = (transport, rate, members) => {
    const { run, call, member, partial } = STATED_PHASE_NS[transport];
    return (run + 7_000_000 + 2 * (call + (members - 1) * member + 4 * 5 * partial) + (8 * rate) / 3) / 1e6;
  };
  const shared = priceChain(steps);
  assert.deepEqual([shared.transport, shared.workers, shared.estimated], ['shared', 3, true]);
  assert.equal(shared.ms, shared.startMs + stated('shared', 3, 3));
  Object.defineProperty(globalThis, 'crossOriginIsolated', { configurable: true, value: false });
  const handed = priceChain(steps);
  assert.deepEqual([handed.transport, handed.workers, handed.estimated], ['handed', 3, true]);
  assert.equal(handed.ms, handed.startMs + stated('handed', 12, 3));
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
  const before = { requestAnimationFrame: globalThis.requestAnimationFrame, document: globalThis.document, Worker: globalThis.Worker };
  globalThis.requestAnimationFrame = callback => frames.push(callback);
  globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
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
  const before = { requestAnimationFrame: globalThis.requestAnimationFrame, document: globalThis.document, Worker: globalThis.Worker };
  globalThis.requestAnimationFrame = callback => frames.push(callback);
  globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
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
  const before = { requestAnimationFrame: globalThis.requestAnimationFrame, document: globalThis.document, Worker: globalThis.Worker };
  globalThis.requestAnimationFrame = callback => frames.push(callback);
  globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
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
  assert.match(String(failure?.message), /worker 0 failed: its code could not be loaded/);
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
  await assert.rejects(pool.holdGang(1), /one gang at a time/);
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
  assert.throws(() => gang.ends[0].run({}, [], () => {}), /released/);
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

test('frames teach how many workers a gang takes: fewer after a long wait for a frame, by how long it was; one more after two chains without', t => {
  t.after(() => {
    holdMachine(null);
    forgetGangWorkers();
  });
  holdMachine({ cores: 10 });
  forgetGangWorkers();
  const frames = (before, during) => ({ before: { frames: 60, longestWaitMs: before }, during: { frames: 600, longestWaitMs: during } });
  assert.equal(taughtGangWorkers(8), 8);
  // A wait just over the budget: one worker fewer than the chain ran on (which a program may have held under the pool's).
  learnFromFrames(frames(17, FRAME_BUDGET_MS + 7), 6, 8);
  assert.equal(taughtGangWorkers(8), 5);
  // A wait three times the budget: a third of the workers.
  forgetGangWorkers();
  learnFromFrames(frames(17, 3 * FRAME_BUDGET_MS), 6, 8);
  assert.equal(taughtGangWorkers(8), 2);
  learnFromFrames(frames(17, 400), 2, 8);
  assert.equal(taughtGangWorkers(8), 1);
  learnFromFrames(frames(17, 400), 1, 8);
  assert.equal(taughtGangWorkers(8), 1, 'never under one');
  // A page that already waited for its frames before the run teaches nothing of the gang; nor do too few frames, nor no frames at all.
  learnFromFrames(frames(900, 30), 1, 8);
  learnFromFrames({ before: { frames: 60, longestWaitMs: 17 }, during: { frames: 3, longestWaitMs: 20 } }, 1, 8);
  learnFromFrames(null, 1, 8);
  learnFromFrames(frames(17, 30), 1, 8);
  assert.equal(taughtGangWorkers(8), 1, 'one chain without a long wait is not two');
  learnFromFrames(frames(17, 30), 1, 8);
  assert.equal(taughtGangWorkers(8), 2);
  for (let chain = 0; chain < 12; chain++) learnFromFrames(frames(17, 30), taughtGangWorkers(8), 8);
  assert.equal(taughtGangWorkers(8), 8, 'never more than the pool');
  assert.equal(taughtGangWorkers(2), 2);
  // A machine that holds three workers and no more: the fourth is asked for after two chains, then four, then eight.
  forgetGangWorkers();
  learnFromFrames(frames(17, 2 * FRAME_BUDGET_MS), 6, 8);
  assert.equal(taughtGangWorkers(8), 3);
  const chainsUntilRaised = () => {
    let chains = 0;
    while (taughtGangWorkers(8) === 3) {
      learnFromFrames(frames(17, 30), 3, 8);
      chains++;
    }
    learnFromFrames(frames(17, 70), 4, 8);
    return chains;
  };
  assert.deepEqual([chainsUntilRaised(), chainsUntilRaised(), chainsUntilRaised()], [2, 4, 8]);
  // A raise a chain confirms is followed by the next after two chains again.
  while (taughtGangWorkers(8) === 3) learnFromFrames(frames(17, 30), 3, 8);
  learnFromFrames(frames(17, 30), 4, 8);
  learnFromFrames(frames(17, 30), 4, 8);
  assert.equal(taughtGangWorkers(8), 5);
  holdMachine({ cores: 10, gangWorkers: 3 });
  assert.equal(taughtGangWorkers(8), 3, 'held, it is the held count');
  assert.equal(taughtGangWorkers(2), 2);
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

test('the frame watch counts a frame the page waited for with its thread free, and nothing of a frame the page made late itself', t => {
  t.after(() => {
    holdMachine(null);
    forgetGangWorkers();
    setPageDrawingProbe(null);
  });
  holdMachine({ cores: 10 });
  /** A watch on a thread whose frames came every 16 ms before the first run, with a run under way from 400 ms on. */
  const watched = () => {
    const thread = simulatedThread();
    const watch = watchFrames(thread.scope);
    for (let at = 0; at <= 320; at += 16) thread.frame(at);
    watch.running(true);
    for (let at = 400; at <= 720; at += 16) thread.frame(at);
    return { thread, watch };
  };
  const learnt = (watch, workers = 8) => {
    forgetGangWorkers();
    const seen = watch.stop();
    learnFromFrames(seen, workers, 8);
    return { seen, workers: taughtGangWorkers(8) };
  };

  // The page is ready and its frame does not come: the gang's doing, counted whole.
  {
    const { thread, watch } = watched();
    thread.frame(920);
    for (let at = 936; at <= 1000; at += 16) thread.frame(at);
    const { seen, workers } = learnt(watch);
    assert.deepEqual(seen, { before: { frames: 20, longestWaitMs: 16 }, during: { frames: 26, longestWaitMs: 200 } });
    assert.equal(workers, 2, 'a wait of four budgets on eight workers leaves two');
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
    const { seen, workers } = learnt(watch);
    assert.equal(seen.during.frames, 26);
    assert.equal(seen.during.longestWaitMs, 16, 'a frame two seconds late behind the page\'s own work is no wait');
    assert.equal(workers, 8, 'and teaches nothing');
  }

  // The thread is held a part of a late frame only: what is left of it is what the page waited.
  {
    const { thread, watch } = watched();
    thread.held(820);
    thread.frame(920);
    for (let at = 936; at <= 1000; at += 16) thread.frame(at);
    const { seen, workers } = learnt(watch);
    assert.equal(seen.during.longestWaitMs, 108, '200 ms between two frames, the thread held 100 ms of them less the heartbeat\'s period');
    assert.equal(workers, 4);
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
    const { seen, workers } = learnt(watch);
    assert.equal(seen.during.longestWaitMs, 200);
    assert.equal(workers, 2);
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
    assert.equal(watch.stop().during.longestWaitMs, 47);
    const lagging = watched();
    for (const [at, stamp] of [[780, 730], [840, 740], [900, 750], [960, 950]]) lagging.thread.frame(at, stamp);
    assert.equal(lagging.watch.stop().during.longestWaitMs, 60);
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
    const { seen, workers } = learnt(own);
    assert.deepEqual(seen.during, { frames: 10, longestWaitMs: 16 }, 'three frames of the page\'s own are left out: two that close while its frame is on the GPU, and the one after');
    assert.equal(workers, 8);
    // With nothing of the page's own being drawn, a frame as late is the gang's.
    const idle = watchFrames(thread.scope);
    idle.running(true);
    for (let at = 2016; at <= 2160; at += 16) thread.frame(at);
    thread.frame(2560);
    assert.equal(learnt(idle).workers, 1);
    // A viewer that is gone answers nothing, and nothing is taken for the page's own.
    setPageDrawingProbe(() => null);
    const gone = watchFrames(thread.scope);
    gone.running(true);
    for (let at = 2576; at <= 2720; at += 16) thread.frame(at);
    thread.frame(2920);
    assert.equal(learnt(gone).workers, 2);
    setPageDrawingProbe(null);
  }

  // Between runs the frames are no window's; a page hidden meanwhile, or one that draws no frames, says nothing.
  {
    const { thread, watch } = watched();
    watch.running(false);
    thread.frame(5000);
    watch.running(true);
    for (let at = 5016; at <= 5080; at += 16) thread.frame(at);
    assert.equal(learnt(watch).seen.during.longestWaitMs, 16);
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
    await assert.rejects(chain.run(0, { inputs: {} }), /broken/);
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
      const ran = await chain.run(0, { inputs: toyFills(inputs, wrote) });
      assert.deepEqual(wrote, [what === 'held' ? B : 2 * B], `${what}: the blocks its fill wrote`);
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

  test(`${transport}: a stream is held only where the room holds all of it: a room a byte smaller reads it on every traversal at the same workers, and its price says so`, async t => {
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
    // Handed over, each worker holds an arena: fewer workers would hold the stream in that room, and the run keeps its workers.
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
    holdMachine({ cores: 5, gangWorkers: null, kernelRuns: ranAt('toy-pass.rows', 2 * wholeInputs.X.integers.blocks, 2 * 3000, 6) });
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
  holdMachine({ cores: 5, gangWorkers: null, kernelRuns: ranAt('toy-pass.rows', 2 * inputs.X.integers.blocks, 2 * n, kernelMs) });
  const asked = [];
  const priced = readMs => priceChain([{ ...steps[0], streams: { X: { ...steps[0].streams.X, readMs } } }]);
  const first = priced(traversal => {
    asked.push(traversal);
    return 40;
  });
  assert.deepEqual(first.steps.map(step => [step.traversals, step.reads]), [[2, 1]]);
  assert.deepEqual(asked, [0], 'the reader is asked for the traversal it reads');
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
  holdMachine({ cores: 5, gangWorkers: null, kernelRuns: ranAt('toy-pass.rows', 2 * inputs.X.integers.blocks, 2 * n, kernelMs) });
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
  assert.deepEqual(asked, [0, 1], 'each traversal once');
  // A reader slower than the kernels on every traversal: the reader's time.
  const slow = priced(() => 80);
  assert.equal(slow.ms, slow.startMs + 160);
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
    const holders = isolated ? 1 : linked.workers;
    assert.equal(linked.peakBytes, linkedPlan.heldBytes);
    assert.ok(linked.peakBytes >= holders * Math.ceil(linkedPlan.arenaBytes / ARENA_PAGE_BYTES) * ARENA_PAGE_BYTES, 'each holder\'s arena counted whole');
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
  test(`${transport}: an output stream a later step reads is held where the room holds all of it and read in place; a room a byte smaller spills it at the same workers, its blocks taken as they are written and the later step filled from them; the bytes of one thread either way, as the price says`, async t => {
    page(t, isolated, {}, { toys: true });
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
    // The least room that holds it is the run that holds it; a byte less spills it, at the same workers.
    assert.deepEqual(priceIn(held.peakBytes).outputStreams[0].held, true);
    const tight = priceIn(held.peakBytes - 1);
    assert.deepEqual([tight.outputStreams[0].held, tight.workers, tight.limit], [false, held.workers, null], 'a byte less: spilled');
    assert.ok(tight.peakBytes <= held.peakBytes - 1 && tight.spilledBytes === bytes, 'what it holds spilled fits the room');
    // The run follows its price: held, nothing is taken; spilled, every row is, and the bytes are one thread's.
    for (const [what, room] of [['held', held.peakBytes], ['spilled', held.peakBytes - 1]]) {
      setWorkingSet('elsewhere', memoryAllowanceBytes() - room);
      const chain = await openChain(run.steps);
      assert.equal(chain.price.outputStreams[0].held, what === 'held', what);
      const ran = await runRows(chain, run, { take: what === 'held' ? () => Promise.reject(new Error('A held stream is taken by nobody.')) : null });
      await chain.close();
      assert.equal(ran.taken === null, what === 'held', `${what}: taken where spilled only`);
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

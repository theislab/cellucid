/**
 * Kernel programs run from the page (`assets/js/app/worker-pool/kernel-run.js`)
 * on the page's worker pool (`worker-pool.js`, `pool-worker.js`), on real
 * threads (`helpers/node-pool-workers.mjs`), on shared memory and on
 * handed-over buffers:
 *
 * - a run gives the bytes one thread gives, on both transports;
 * - a chain's later step reads an earlier step's output in place, the chain's
 *   memory is counted while it is open, and on shared memory its arena is
 *   kept for the next chain, whose steps start from zero in it all the same;
 * - a task sent to the pool while a gang runs is answered before the run
 *   ends; a run stops when asked, and the pool and its kept state go on;
 * - a price follows the pool, what the page's frames taught, the room the
 *   memory model leaves and the rates measured, and says a limit;
 * - the pool holds one gang at a time, sends its tasks to workers outside
 *   it first, and never retires a held worker;
 * - what the page's frames teach lowers and raises the workers of a gang,
 *   and only a frame the page waited for with its thread free and nothing of
 *   its own being drawn teaches anything;
 * - the engines' records of the browser spec are compared run by run.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { OperationType } from '../assets/js/app/analysis/operations/operations.js';
import { FRAME_BUDGET_MS, forgetGangWorkers, learnFromFrames, setPageDrawingProbe, taughtGangWorkers, watchFrames } from '../assets/js/app/worker-pool/frame-watch.js';
import {
  COMPUTE_PART, KEPT_ARENA_LABEL, chainTransport, forgetKernelNs, measuredKernelNs, openChain, priceChain, runKernel,
} from '../assets/js/app/worker-pool/kernel-run.js';
import { getWorkerPool } from '../assets/js/app/worker-pool/worker-pool.js';
import { memoryAllowanceBytes, memoryReport, resetMemoryModel, setWorkingSet } from '../assets/js/data/memory-budget.js';
import { fillHandoff, handoffView, readHandoff } from '../assets/js/numerics/engine/handoff.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { defineProgram } from '../assets/js/numerics/program.js';
import { NEIGHBOR_EXACT, exampleLatent } from '../assets/js/numerics/programs/neighbor-exact.js';
import { NEIGHBOR_SEARCH } from '../assets/js/numerics/programs/neighbor-search.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { twin } from '../assets/js/numerics/wasm/neighbors-twin.js';
import { isCancellation } from '../assets/js/utils/abort.js';
import { holdMachine } from '../assets/js/utils/machine.js';
import { determinismDifferences } from '../scripts/compare-determinism.mjs';
import { assertSameRun } from './helpers/compare-program.mjs';
import { installPoolWorkers } from './helpers/node-pool-workers.mjs';

/** A pool of three workers, nothing learnt or measured; `isolated`: a page that shares memory with its workers. */
function page(t, isolated, machine = {}) {
  installPoolWorkers(t);
  const before = Object.getOwnPropertyDescriptor(globalThis, 'crossOriginIsolated');
  Object.defineProperty(globalThis, 'crossOriginIsolated', { configurable: true, value: isolated });
  holdMachine({ cores: 5, gangWorkers: null, ...machine });
  forgetKernelNs();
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
}

const TRANSPORTS = [['shared', true], ['handed', false]];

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

  test(`${transport}: a later step reads an earlier step's output in place; the chain's memory is counted while it is open`, async t => {
    page(t, isolated);
    const latent = exampleLatent(makeStream(4), 500, 9);
    // The distances of one search are the latent of the next: 500 rows of 6.
    const steps = [
      { program: NEIGHBOR_EXACT, params: { d: 9, k: 6 }, inputLengths: { latent: latent.length } },
      { program: NEIGHBOR_SEARCH, params: { ...NEIGHBOR_SEARCH.examples[0].params, d: 6, k: 4 }, links: { latent: { step: 0, output: 'knnDistances' } } },
    ];
    const one = runInline(NEIGHBOR_EXACT, { params: steps[0].params, inputs: { latent }, kernels: twin });
    const two = runInline(NEIGHBOR_SEARCH, { params: steps[1].params, inputs: { latent: one.outputs.knnDistances }, kernels: twin });

    let keptBuffer = null;
    for (const round of [1, 2]) {
      const price = priceChain(steps);
      const chain = await openChain(steps);
      assert.equal(chain.price.peakBytes, price.peakBytes);
      assert.equal(memoryReport().workingSet[COMPUTE_PART], price.peakBytes, 'counted while open');
      const first = await chain.run(0, { inputs: { latent: filling(latent) } });
      // The store reads a step's output before a step that does not read it starts: here, at once.
      const indices = await readHandoff(first.outputs.knnIndices);
      const second = await chain.run(1);
      const read = async outputs => Object.fromEntries(await Promise.all(Object.entries(outputs).map(async ([name, handoff]) => [name, await readHandoff(handoff)])));
      assertSameRun(two, { summary: second.summary, outputs: await read(second.outputs) }, `the second step, ${transport}, round ${round}`);
      assert.deepEqual(indices, one.outputs.knnIndices);
      assert.deepEqual(first.summary, one.summary);
      if (isolated) {
        const { shared } = first.outputs.knnDistances;
        assert.ok(shared.buffer instanceof SharedArrayBuffer && handoffView(first.outputs.knnDistances).length === 500 * 6);
        // The arena of the first round is the second round's: its steps start from zero in it all the same.
        if (keptBuffer !== null) assert.equal(shared.buffer, keptBuffer, 'the kept arena is used again');
        keptBuffer = shared.buffer;
      }
      await assert.rejects(chain.run(1), /one after the other/);
      await chain.close();
      await chain.close();
      assert.equal(memoryReport().workingSet[COMPUTE_PART], undefined);
      // Shared memory: the arena is kept, counted as a cache. Handed over: the workers that held it were ended.
      assert.equal(memoryReport().shares.analysis.heldBytes > 0, isolated, 'kept');
    }
    if (isolated) {
      // A cache like any other: given back when memory is asked for.
      const { releaseResidentMemory } = await import('../assets/js/data/memory-budget.js');
      assert.deepEqual(releaseResidentMemory('caches'), [KEPT_ARENA_LABEL]);
      assert.equal(memoryReport().shares.analysis.heldBytes, 0);
    }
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
  assert.equal(measuredKernelNs(), null);
  // Until then a price is made of the rates the program states: more work, more time.
  assert.ok(shared.ms > 0);
  const twice = priceChain([{ ...steps[0], inputLengths: { latent: 2 * latent.length } }]);
  assert.ok(twice.ms > 1.9 * shared.ms);

  // Handed over, every worker holds the arena.
  Object.defineProperty(globalThis, 'crossOriginIsolated', { configurable: true, value: false });
  const handed = priceChain(steps);
  assert.equal(handed.transport, 'handed');
  assert.ok(handed.peakBytes > 2 * shared.peakBytes && handed.peakBytes < 3 * shared.peakBytes + 1, 'an arena a worker, less the scratch of the others');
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
  assert.ok(over.limit.words.length > 0);
  setWorkingSet('elsewhere', 0);

  // A run measures its phases: the next price is made of them.
  Object.defineProperty(globalThis, 'crossOriginIsolated', { configurable: true, value: true });
  await runKernel(NEIGHBOR_SEARCH, { params: steps[0].params, inputs: { latent } });
  const rates = measuredKernelNs();
  assert.ok(Object.keys(rates).length > 0 && Object.keys(rates).every(key => key.startsWith('neighbor-search.')) && Object.values(rates).every(ns => ns > 0));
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
  assert.equal(priceChain(steps).estimated, false);
  assert.ok(Object.keys(measuredKernelNs()).some(key => key.endsWith('@2')));
  holdMachine({ cores: 5, gangWorkers: null });
  assert.equal(priceChain(steps).estimated, false);

  // Held, the rates are the held ones. Every phase held at `ns(workers)`, for each number of workers in `ran`:
  const phases = [...new Set(Object.keys(rates).map(key => key.slice(0, key.lastIndexOf('@'))))];
  const priceWith = (ran, ns) => {
    holdMachine({ cores: 5, gangWorkers: null, kernelNs: Object.fromEntries(phases.flatMap(phase => ran.map(workers => [`${phase}@${workers}`, ns(workers)]))) });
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

test('a price before any run is made of the rates a program states for the page\'s transport', t => {
  page(t, true);
  // Eight counts of work in four units: on the pool's three workers, a count takes a third of what one worker states.
  const probe = defineProgram({
    id: 'priced-probe',
    wasm: false,
    shape: () => ({ n: 8 }),
    buffers: S => ({ out: { type: 'i32', length: S.n, role: 'output' } }),
    phases: { fill: { units: () => 4, writes: (S, a, u) => [['out', 2 * u, 2 * u + 2]], run(c, u) { c.v.out[2 * u] = u; } } },
    *plan() {
      yield ['fill'];
      return { summary: {} };
    },
    work: () => [{ phase: 'fill', count: 8 }],
    rates: { shared: { fill: 3 }, handed: { fill: 12 } },
  });
  const steps = [{ program: probe, params: {}, inputLengths: {} }];
  const shared = priceChain(steps);
  assert.deepEqual([shared.transport, shared.workers, shared.estimated], ['shared', 3, true]);
  assert.equal(shared.ms, (8 * 3) / 3 / 1e6);
  Object.defineProperty(globalThis, 'crossOriginIsolated', { configurable: true, value: false });
  const handed = priceChain(steps);
  assert.deepEqual([handed.transport, handed.workers, handed.estimated], ['handed', 3, true]);
  assert.equal(handed.ms, (8 * 12) / 3 / 1e6);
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

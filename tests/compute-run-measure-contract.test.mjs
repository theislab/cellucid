/**
 * The scale spec's measurement of a Compute run (`browser/helpers/compute-run-measure.mjs`), run against a page
 * stand-in whose clock, frames, queue and memory model the test drives: the memory model is never read inside a
 * frame the measurement times, its working set's parts are read at each change of what it counts (a part held for an
 * instant is counted) and the whole report, which sums every holder, only for the room the run is planned in;
 * the run's frames are watched until they are ended, and the main-thread frames an engine says (the Long Animation
 * Frames API) are each counted under what the run was doing when the frame started; asked, the longest the page's
 * thread went without answering a message to itself is timed, in every engine. The room a run is planned in is read
 * as the planner reads it when it prices. And the one rule a run's time is held to against its price, which the scale
 * spec and the workflow walks share.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { PRICE_FACTOR, didMostWork, endFrames, installFrameWatch, measureRun, opensReference, timeHeldToPrice } from './browser/helpers/compute-run-measure.mjs';

const FRAME_MS = 16;

/** What the stand-in page may use, in bytes. */
const ALLOWANCE_BYTES = 100_000;

/**
 * A page for `measureRun`: `script` is what the run does once dispatched, each item one task of the page given the
 * page's controls (`frameAt`, `emit`, `setComputeBytes`, which the memory model announces as its pages' does);
 * `readMs`: what one read of its working set's parts takes.
 */
function standInPage(script, { readMs = 0, longFrames = false, reference = false } = {}) {
  let now = 0;
  let inFrame = false;
  let frameCallbacks = [];
  const timers = new Map();
  let nextTimer = 1;
  const listeners = new Set();
  const memoryListeners = new Set();
  let computeBytes = 0;
  /** The reads of the working set's parts, those inside a frame, and the reads of the whole report. */
  const reads = { parts: 0, inFrame: 0, report: 0 };
  /** The engine's main-thread frames observer, where it has one: what it has not delivered yet. */
  const observers = new Set();
  /** The watch's sentinel threads, each with the holds of the machine it says when asked. */
  const sentinels = [];

  /** Run every timer due by `time`, in order, then set the clock to it. */
  const advanceTo = time => {
    for (;;) {
      const due = [...timers.entries()].filter(([, timer]) => timer.next <= time).sort((a, b) => a[1].next - b[1].next)[0];
      if (due === undefined) break;
      const [, timer] = due;
      now = timer.next;
      timer.next += timer.every;
      timer.callback();
    }
    now = time;
  };
  const controls = {
    frameCallbacks: () => frameCallbacks.length,
    frameAt(time) {
      advanceTo(time);
      const callbacks = frameCallbacks;
      frameCallbacks = [];
      inFrame = true;
      try {
        for (const callback of callbacks) callback(time);
      } finally {
        inFrame = false;
      }
    },
    emit(kind, step, steps) {
      for (const listener of listeners) listener({ kind, run: { step, steps } });
    },
    /** A main-thread frame of `ms` from `at` that held the page, delivered to its observers later, as an engine does. */
    longFrame(at, ms, script) {
      for (const observer of observers) observer.pending.push({ startTime: at, duration: ms, blockingDuration: ms - 50, scripts: [{ duration: ms - 5, sourceFunctionName: script, sourceURL: 'https://host/assets/js/app.js' }] });
    },
    /** Deliver what the observers hold, as the engine does after the frame. */
    deliver() {
      for (const observer of observers) {
        const entries = observer.pending.splice(0);
        if (entries.length > 0) observer.callback({ getEntries: () => entries });
      }
    },
    /** The thread answers at `time` a beat of the sentinel, when it beats. */
    answerAt(time) {
      advanceTo(time);
      const sentinel = sentinels.at(-1);
      if (sentinel.beating) sentinel.onmessage?.({ data: null });
    },
    /** The machine held every thread from `from` to `to`: the sentinel says so when asked. */
    machineHeld(from, to) {
      sentinels.at(-1).holds.push([from, to]);
    },
    sentinels: () => sentinels.length,
    beatingSentinels: () => sentinels.filter(sentinel => sentinel.beating).length,
    setComputeBytes(bytes) {
      computeBytes = bytes;
      for (const listener of memoryListeners) listener('working set');
    },
    advanceTo,
  };
  class PerformanceObserver {
    static supportedEntryTypes = longFrames ? ['long-animation-frame'] : ['mark'];
    constructor(callback) {
      this.callback = callback;
      this.pending = [];
    }
    observe({ type }) {
      assert.equal(type, 'long-animation-frame');
      observers.add(this);
    }
    takeRecords() {
      return this.pending.splice(0);
    }
    disconnect() {
      observers.delete(this);
    }
  }
  /** The page's references, as the form holds one: what was asked, and how many holders there are now. */
  const references = {
    asked: [], held: 0,
    async acquire(params, options) {
      references.asked.push({ params, options });
      references.held += 1;
      return { release: () => { references.held -= 1; } };
    },
  };
  /** What the model counts drawn, by part, as the page's `workingSetParts` answers it. */
  const workingSetParts = () => ({
    cells: 1_000, compute: computeBytes, 'worker-2: compute read matrix 3': computeBytes / 4, 'worker-2: computed maps 1': 9, 'worker-1: reads': 7,
    ...(reference ? { 'reference-5: compute read matrix 1': computeBytes / 8, 'reference-5: computed maps 1': 11 } : {}),
  });
  /**
   * A worker started from a script's URL: the watch's sentinel, which says it runs, beats from 'start', and answers
   * the message after it with its holds.
   */
  class Worker {
    constructor(url) {
      assert.equal(url, 'blob:sentinel');
      this.holds = [];
      this.beating = false;
      this.onmessage = null;
      sentinels.push(this);
      queueMicrotask(() => this.onmessage?.({ data: 'ready' }));
    }
    postMessage(message) {
      this.beating = message === 'start';
      if (!this.beating) queueMicrotask(() => this.onmessage?.({ data: this.holds.splice(0) }));
    }
  }
  const scope = {
    PerformanceObserver,
    Worker,
    Blob: class { constructor(parts, options) { Object.assign(this, { parts, options }); } },
    URL: { createObjectURL: () => 'blob:sentinel', revokeObjectURL() {} },
    performance: { timeOrigin: 0, now: () => now },
    requestAnimationFrame(callback) {
      frameCallbacks.push(callback);
    },
    setInterval(callback, every) {
      timers.set(nextTimer, { callback, every, next: now + every });
      return nextTimer++;
    },
    clearInterval(id) {
      timers.delete(id);
    },
    _cellucidMemoryChanges(listener) {
      memoryListeners.add(listener);
      return () => memoryListeners.delete(listener);
    },
    _cellucidWorkingSet() {
      reads.parts += 1;
      now += readMs;
      if (inFrame) reads.inFrame += 1;
      return workingSetParts();
    },
    _cellucidMemory() {
      reads.report += 1;
      const workingSet = workingSetParts();
      return { workingSet, workingSetBytes: Object.values(workingSet).reduce((sum, bytes) => sum + bytes, 0), allowanceBytes: ALLOWANCE_BYTES };
    },
    _cellucidCompute: {
      queue: {
        whenIdle: async () => {},
        subscribe(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
      priceRun: async () => {
        if (reference && references.held === 0) throw new Error('priced once its reference is open');
        return { ms: 90, peakBytes: 4_000, workers: 8, transport: 'handed', estimated: false, upTo: false, words: 'priced', steps: [] };
      },
      references,
      search: {
        price: async (type, params, asked) => ({ ms: 40, peakBytes: 2_000, workers: 8, transport: 'handed', estimated: true, upTo: false, words: `searched ${asked.ladder.length}`, steps: [] }),
        async search(type, params, asked) {
          for (const task of script) {
            await Promise.resolve();
            task(controls);
          }
          return { found: asked.ladder[1], rungs: [] };
        },
      },
    },
    _cellucidActions: {
      async dispatch() {
        for (const task of script) {
          await Promise.resolve();
          task(controls);
        }
        return { outcome: { cells: 3 } };
      },
    },
  };
  installFrameWatch(null, scope);
  return { scope, reads, timers, listeners, memoryListeners, observers, references, page: controls };
}

const running = state => [{ method: 'qc-flags', state }];

/** A run of one step whose chain is open from 20 to 100 ms, with a frame every 16 ms from 16 to 112. */
const shortRun = [
  page => page.frameAt(FRAME_MS),
  page => {
    page.advanceTo(20);
    page.emit('started', 0, running('running'));
    page.setComputeBytes(4_096);
  },
  page => page.frameAt(2 * FRAME_MS),
  page => page.emit('progress', 0, running('running')),
  page => page.frameAt(3 * FRAME_MS),
  page => page.frameAt(4 * FRAME_MS),
  page => page.frameAt(5 * FRAME_MS),
  page => {
    page.advanceTo(90);
    page.emit('progress', 0, running('running'));
  },
  page => page.emit('progress', 0, running('done')),
  page => {
    page.advanceTo(100);
    page.setComputeBytes(0);
    page.emit('ended', null, running('done'));
  },
  page => page.frameAt(6 * FRAME_MS),
  page => page.frameAt(7 * FRAME_MS),
];

test('the memory model is read only outside the frames the measurement times, which last until they are ended', async () => {
  const { scope, reads, page } = standInPage(shortRun);
  await measureRun({ type: 'compute.qc-flags', params: {} }, scope);
  // What the landing draws after the run has left the queue is the run's too: a frame of 40 ms then.
  page.frameAt(8 * FRAME_MS + 40);
  page.frameAt(9 * FRAME_MS + 40);
  const frames = await endFrames(null, scope);
  assert.ok(reads.parts > 0, 'the working set is sampled');
  assert.equal(reads.inFrame, 0, 'no frame callback reads the memory model');
  // The whole report, which sums every holder of every thread, is read once: for the room the run is planned in.
  assert.equal(reads.report, 1, 'the sampling never reads the whole report');
  // Each frame is the interval between two frames and nothing else, under what the run was doing then.
  assert.deepEqual(frames, {
    longestFrameMs: FRAME_MS + 40, longestFrameWhile: 'after the run',
    frames: { 'before the run': FRAME_MS, 'qc-flags': FRAME_MS, 'after the run': FRAME_MS + 40 },
    // A gap over 50 ms is kept with the clock's time it began at.
    longGaps: [{ at: new Date(7 * FRAME_MS).toISOString(), doing: 'after the run', ms: Math.round(FRAME_MS + 40) }],
    // This engine does not say its main-thread frames, and the thread's holds were not asked for.
    longFrames: null, held: null, machineHeld: null,
  });
  // Ended, the frames are no longer watched, and another run's may be.
  page.frameAt(10 * FRAME_MS + 40);
  assert.equal(page.frameCallbacks(), 0);
  await assert.rejects(endFrames(null, scope), /No run's frames are watched/);
});

test('a run\'s computations are counted at each change of the memory model, and nothing is left listened to', async () => {
  const { scope, timers, listeners, memoryListeners } = standInPage(shortRun);
  const measured = await measureRun({ type: 'compute.qc-flags', params: {} }, scope);
  // Only the parts of computations count, a worker's (its reads) too: the open cells, the results a worker holds
  // (`computed maps`) and its other parts are not the run's. Each part is said at its own most, under its name without its worker or its number.
  assert.equal(measured.countedBytes, 4_096 + 1_024);
  assert.deepEqual(measured.countedParts, { compute: 4_096, 'compute read matrix': 1_024 });
  assert.deepEqual(measured.steps, [{ method: 'qc-flags', reused: false, ms: 70 }]);
  assert.equal(measured.ms, 7 * FRAME_MS);
  assert.deepEqual(measured.outcome, { cells: 3 });
  // The room is the allowance less everything the page held when the run was priced, before its chain opened.
  assert.equal(measured.roomBytes, ALLOWANCE_BYTES - (1_000 + 9 + 7));
  assert.equal(timers.size, 0, 'no timer is left');
  assert.equal(listeners.size, 0, 'the queue is no longer listened to');
  assert.equal(memoryListeners.size, 0, 'the memory model is no longer listened to');
  await assert.rejects(measureRun({ type: 'compute.qc-flags', params: {} }, scope), /still watched/);
  await endFrames(null, scope);
});

test('a run that reads a reference is priced with it held open, as its form holds it, and its reader\'s parts are counted under its own name; the hold is let go with the run', async () => {
  const { scope, references } = standInPage(shortRun, { reference: true });
  const measured = await measureRun({ type: 'compute.ingest', params: { reference: 'atlas', labels: ['cell_type'] }, opensReference: opensReference('compute.ingest') }, scope);
  assert.deepEqual(references.asked.map(each => [each.params, each.options]), [[{ reference: 'atlas', labels: ['cell_type'], type: 'compute.ingest' }, { origin: 'form' }]]);
  assert.equal(references.held, 0, 'the reference is let go once the run ended');
  assert.equal(measured.price.ms, 90);
  assert.equal(typeof measured.referenceOpenMs, 'number');
  assert.deepEqual(measured.countedParts, { compute: 4_096, 'compute read matrix': 1_024, 'reference: compute read matrix': 512 });
  assert.equal(measured.countedBytes, 4_096 + 1_024 + 512);
  await endFrames(null, scope);
});

test('a run opens a reference only for a method that reads another dataset, whatever its options are named', async () => {
  assert.equal(opensReference('compute.ingest'), true);
  assert.equal(opensReference('compute.label-agreement'), false, 'its `reference` is a labeling of the open dataset');
  const { scope, references } = standInPage(shortRun);
  await measureRun({ type: 'compute.label-agreement', params: { reference: 'LVL2', labels: 'leiden' }, opensReference: opensReference('compute.label-agreement') }, scope);
  assert.deepEqual(references.asked, [], 'no dataset is opened for a labeling');
  await endFrames(null, scope);
});

test('a part held for an instant between two of the queue\'s events is counted, and what a read cost is said', async () => {
  // The chain holds more for no time at all between two events of the queue: only the model's own change sees it.
  const { scope } = standInPage([
    page => page.emit('started', 0, running('running')),
    page => {
      page.setComputeBytes(1_000);
      page.setComputeBytes(8_000);
      page.setComputeBytes(1_000);
    },
    page => page.emit('progress', 0, running('done')),
    page => page.emit('ended', null, running('done')),
  ], { readMs: 0.25 });
  const measured = await measureRun({ type: 'compute.qc-flags', params: {} }, scope);
  assert.equal(measured.countedBytes, 10_000);
  assert.equal(measured.sampledMs, 0.25, 'what one read of the working set cost the page is said');
});

test('each main-thread frame the engine says is counted under what the run was doing when it started, the last ones taken at the end', async () => {
  const { scope, observers, page } = standInPage([
    page => page.frameAt(FRAME_MS),
    page => {
      page.advanceTo(20);
      page.emit('started', 0, running('running'));
    },
    // A frame of the step, said by the engine only after the run has moved on.
    page => page.longFrame(30, 120, 'step'),
    page => {
      page.advanceTo(100);
      page.emit('ended', null, running('done'));
    },
    page => page.deliver(),
  ], { longFrames: true });
  await measureRun({ type: 'compute.qc-flags', params: {} }, scope);
  // One the engine has not delivered when the watch ends, of the landing's drawing.
  page.longFrame(110, 70, 'draw');
  page.frameAt(120);
  const { longFrames } = await endFrames(null, scope);
  assert.deepEqual(longFrames, [
    { doing: 'qc-flags', ms: 120, blockingMs: 70, script: '115 ms step app.js' },
    { doing: 'after the run', ms: 70, blockingMs: 20, script: '65 ms draw app.js' },
  ]);
  assert.equal(observers.size, 0, 'the engine\'s frames are no longer observed');
});

test('asked, the longest the page\'s thread went without answering is timed under what was being done, to the watch\'s end, with the machine\'s part of it', async () => {
  const { scope, page } = standInPage([]);
  scope.__cellucidFrameWatch.start('a picture', { held: true });
  page.answerAt(4);
  page.answerAt(8);
  // Held from 8 to 70 ms: a task of 62 ms, in which the machine held every thread from 30 to 50 ms.
  page.answerAt(70);
  page.machineHeld(30, 50);
  scope.__cellucidFrameWatch.set('after it');
  page.answerAt(80);
  // Held by the machine from 85 to 95 and from 98 on: the sentinel's holds outside a longest hold are not its part.
  page.machineHeld(85, 95);
  page.machineHeld(98, 130);
  // The watch ends at 100 ms, 20 ms after the last answer: a hold too, the machine's from 85 to 95 and from 98.
  page.advanceTo(100);
  const { held, machineHeld } = await endFrames(null, scope);
  assert.deepEqual(held, { 'a picture': 62, 'after it': 20 });
  assert.deepEqual(machineHeld, { 'a picture': 20, 'after it': 12 });
  assert.equal(page.beatingSentinels(), 0, 'the sentinel beats no more once the watch ends');
  // A watch asked again is beaten for by the same sentinel, which runs from the watch's install.
  scope.__cellucidFrameWatch.start('a second picture', { held: true });
  page.answerAt(104);
  page.answerAt(150);
  const again = await endFrames(null, scope);
  assert.deepEqual(again.held, { 'a second picture': 46 });
  assert.equal(page.sentinels(), 1, 'one sentinel for the page');
});

test('a gesture\'s search is priced and computed as the gesture asks for it, its answer the outcome', async () => {
  const { scope } = standInPage(shortRun);
  let dispatched = false;
  scope._cellucidActions.dispatch = async () => { dispatched = true; return { outcome: {} }; };
  const measured = await measureRun({ type: 'compute.leiden', params: {}, search: { ladder: [0.1, 0.2], refine: 0, share: 0.6, sides: { left: [0], right: [1] } } }, scope);
  await endFrames(null, scope);
  assert.equal(dispatched, false, 'a search records no step');
  assert.deepEqual(measured.outcome, { found: 0.2, rungs: [] });
  assert.deepEqual([measured.price.ms, measured.price.words], [40, 'searched 2']);
  assert.deepEqual(measured.steps, [{ method: 'qc-flags', reused: false, ms: 70 }]);
});

test('an exact price is held to the run\'s time within the factor both ways', () => {
  for (const [priceMs, ms, holds] of [[1_000, 1_000, true], [1_000, 1_000 * PRICE_FACTOR, true], [1_000, 1_000 * PRICE_FACTOR + 1, false], [1_000 * PRICE_FACTOR + 1, 1_000, false], [400, 1_000, false]]) {
    const held = timeHeldToPrice({ ms, priceMs, upTo: false, outcome: { converged: false } });
    assert.deepEqual([held.holds, held.ceiling], [holds, false], `priced ${priceMs} ms, took ${ms} ms`);
  }
});

test('a price "up to" is a ceiling over a run that stopped before its most work: at least the time, by any margin', () => {
  // A run whose outcome says it settled, and one whose outcome says nothing of it (doublets' first price is bounded).
  for (const outcome of [{ converged: true, steps: 11 }, { cells: 3 }, null]) {
    assert.deepEqual(pick(timeHeldToPrice({ ms: 1_169, priceMs: 2_855, upTo: true, outcome })), { holds: true, ceiling: true });
    assert.deepEqual(pick(timeHeldToPrice({ ms: 1_000, priceMs: 999, upTo: true, outcome })), { holds: false, ceiling: true });
    // What it says most runs take is held to the time both ways, under a ceiling that still holds.
    for (const [usualMs, holds] of [[600, true], [499, false], [2_000, true], [2_001, false]]) {
      assert.deepEqual(pick(timeHeldToPrice({ ms: 1_000, priceMs: 9_000, upTo: true, usualMs, outcome })), { holds, ceiling: true }, `most runs ${usualMs} ms`);
    }
    assert.deepEqual(pick(timeHeldToPrice({ ms: 1_000, priceMs: 999, upTo: true, usualMs: 900, outcome })), { holds: false, ceiling: true });
  }
});

test('a price "up to" over a run that did its most work is that work\'s exact price, held within the factor both ways', () => {
  const most = { converged: false, steps: 30 };
  assert.equal(didMostWork(most), true);
  assert.equal(didMostWork({ converged: true }), false);
  assert.equal(didMostWork(undefined), false);
  // A little under the time, as a run at its most on a loaded machine is: no longer a ceiling, and within the factor.
  assert.deepEqual(pick(timeHeldToPrice({ ms: 18_690, priceMs: 17_143, upTo: true, outcome: most })), { holds: true, ceiling: false });
  // Far over the time, which a ceiling allows and an exact price does not.
  assert.deepEqual(pick(timeHeldToPrice({ ms: 1_169, priceMs: 2_855, upTo: true, outcome: most })), { holds: false, ceiling: false });
});

/** What a judgement says, but its words. */
function pick({ holds, ceiling }) {
  return { holds, ceiling };
}

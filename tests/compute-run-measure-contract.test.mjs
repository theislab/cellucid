/**
 * The scale spec's measurement of a Compute run (`browser/helpers/compute-run-measure.mjs`), run against a page
 * stand-in whose clock, frames, queue and memory model the test drives: the memory model is never read inside a
 * frame the measurement times, it is read at each change of what it counts (a part held for an instant is counted),
 * the run's frames are watched until they are ended, and the main-thread frames an engine says (the Long Animation
 * Frames API) are each counted under what the run was doing when the frame started.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { endFrames, installFrameWatch, measureRun, opensReference } from './browser/helpers/compute-run-measure.mjs';

const FRAME_MS = 16;

/**
 * A page for `measureRun`: `script` is what the run does once dispatched, each item one task of the page given the
 * page's controls (`frameAt`, `emit`, `setComputeBytes`, which the memory model announces as its pages' does);
 * `readMs`: what one read of its memory model takes.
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
  const reads = { all: 0, inFrame: 0 };
  /** The engine's main-thread frames observer, where it has one: what it has not delivered yet. */
  const observers = new Set();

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
  const scope = {
    PerformanceObserver,
    performance: { now: () => now },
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
    _cellucidMemory() {
      reads.all += 1;
      now += readMs;
      if (inFrame) reads.inFrame += 1;
      const referenceParts = reference ? { 'reference-5: compute read matrix 1': computeBytes / 8, 'reference-5: computed maps 1': 11 } : {};
      return { workingSet: { cells: 1_000, compute: computeBytes, 'worker-2: compute read matrix 3': computeBytes / 4, 'worker-2: computed maps 1': 9, 'worker-1: reads': 7, ...referenceParts } };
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
  const frames = endFrames(null, scope);
  assert.ok(reads.all > 0, 'the memory model is sampled');
  assert.equal(reads.inFrame, 0, 'no frame callback reads the memory model');
  // Each frame is the interval between two frames and nothing else, under what the run was doing then.
  assert.deepEqual(frames, {
    longestFrameMs: FRAME_MS + 40, longestFrameWhile: 'after the run',
    frames: { 'before the run': FRAME_MS, 'qc-flags': FRAME_MS, 'after the run': FRAME_MS + 40 },
    // This engine does not say its main-thread frames.
    longFrames: null,
  });
  // Ended, the frames are no longer watched, and another run's may be.
  page.frameAt(10 * FRAME_MS + 40);
  assert.equal(page.frameCallbacks(), 0);
  assert.throws(() => endFrames(null, scope), /No run's frames are watched/);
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
  assert.equal(timers.size, 0, 'no timer is left');
  assert.equal(listeners.size, 0, 'the queue is no longer listened to');
  assert.equal(memoryListeners.size, 0, 'the memory model is no longer listened to');
  await assert.rejects(measureRun({ type: 'compute.qc-flags', params: {} }, scope), /still watched/);
  endFrames(null, scope);
});

test('a run that reads a reference is priced with it held open, as its form holds it, and its reader\'s parts are counted under its own name; the hold is let go with the run', async () => {
  const { scope, references } = standInPage(shortRun, { reference: true });
  const measured = await measureRun({ type: 'compute.ingest', params: { reference: 'atlas', labels: 'cell_type' }, opensReference: opensReference('compute.ingest') }, scope);
  assert.deepEqual(references.asked.map(each => [each.params, each.options]), [[{ reference: 'atlas', labels: 'cell_type', type: 'compute.ingest' }, { origin: 'form' }]]);
  assert.equal(references.held, 0, 'the reference is let go once the run ended');
  assert.equal(measured.price.ms, 90);
  assert.equal(typeof measured.referenceOpenMs, 'number');
  assert.deepEqual(measured.countedParts, { compute: 4_096, 'compute read matrix': 1_024, 'reference: compute read matrix': 512 });
  assert.equal(measured.countedBytes, 4_096 + 1_024 + 512);
  endFrames(null, scope);
});

test('a run opens a reference only for a method that reads another dataset, whatever its options are named', async () => {
  assert.equal(opensReference('compute.ingest'), true);
  assert.equal(opensReference('compute.label-agreement'), false, 'its `reference` is a labeling of the open dataset');
  const { scope, references } = standInPage(shortRun);
  await measureRun({ type: 'compute.label-agreement', params: { reference: 'LVL2', labels: 'leiden' }, opensReference: opensReference('compute.label-agreement') }, scope);
  assert.deepEqual(references.asked, [], 'no dataset is opened for a labeling');
  endFrames(null, scope);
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
  assert.equal(measured.sampledMs, 0.25, 'what one read of the memory model cost the page is said');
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
  const { longFrames } = endFrames(null, scope);
  assert.deepEqual(longFrames, [
    { doing: 'qc-flags', ms: 120, blockingMs: 70, script: '115 ms step app.js' },
    { doing: 'after the run', ms: 70, blockingMs: 20, script: '65 ms draw app.js' },
  ]);
  assert.equal(observers.size, 0, 'the engine\'s frames are no longer observed');
});

test('a gesture\'s search is priced and computed as the gesture asks for it, its answer the outcome', async () => {
  const { scope } = standInPage(shortRun);
  let dispatched = false;
  scope._cellucidActions.dispatch = async () => { dispatched = true; return { outcome: {} }; };
  const measured = await measureRun({ type: 'compute.leiden', params: {}, search: { ladder: [0.1, 0.2], refine: 0, share: 0.6, sides: { left: [0], right: [1] } } }, scope);
  endFrames(null, scope);
  assert.equal(dispatched, false, 'a search records no step');
  assert.deepEqual(measured.outcome, { found: 0.2, rungs: [] });
  assert.deepEqual([measured.price.ms, measured.price.words], [40, 'searched 2']);
  assert.deepEqual(measured.steps, [{ method: 'qc-flags', reused: false, ms: 70 }]);
});

/**
 * The scale spec's measurement of a Compute run (`browser/helpers/compute-run-measure.mjs`), run against a page
 * stand-in whose clock, frames, timers, queue and memory model the test drives: the memory model is never read
 * inside a frame the measurement times, a run shorter than the sampling interval is still counted, and the run's
 * frames are watched until they are ended.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { MEMORY_SAMPLE_MS, endFrames, measureRun } from './browser/helpers/compute-run-measure.mjs';

const FRAME_MS = 16;

/**
 * A page for `measureRun`: `script` is what the run does once dispatched, each item one task of the page given the
 * page's controls (`frameAt`, `emit`, `setComputeBytes`); `readMs`: what one read of its memory model takes.
 */
function standInPage(script, { readMs = 0 } = {}) {
  let now = 0;
  let inFrame = false;
  let frameCallbacks = [];
  const timers = new Map();
  let nextTimer = 1;
  const listeners = new Set();
  let computeBytes = 0;
  const reads = { all: 0, inFrame: 0 };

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
    setComputeBytes(bytes) {
      computeBytes = bytes;
    },
    advanceTo,
  };
  const scope = {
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
    _cellucidMemory() {
      reads.all += 1;
      now += readMs;
      if (inFrame) reads.inFrame += 1;
      return { workingSet: { cells: 1_000, compute: computeBytes, 'worker-2: compute read matrix 3': computeBytes / 4, 'worker-2: computed maps 1': 9, 'worker-1: reads': 7 } };
    },
    _cellucidCompute: {
      queue: {
        whenIdle: async () => {},
        subscribe(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
      priceRun: async () => ({ ms: 90, peakBytes: 4_000, workers: 8, transport: 'handed', estimated: false, words: 'priced', steps: [] }),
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
  return { scope, reads, timers, listeners, page: controls };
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
  await measureRun({ type: 'compute.qc-flags', params: {}, sampleEveryMs: MEMORY_SAMPLE_MS }, scope);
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
  });
  // Ended, the frames are no longer watched, and another run's may be.
  page.frameAt(10 * FRAME_MS + 40);
  assert.equal(page.frameCallbacks(), 0);
  assert.throws(() => endFrames(null, scope), /No run's frames are watched/);
});

test('a run shorter than the sampling interval is counted from the queue\'s events, and nothing is left running', async () => {
  assert.ok(100 < MEMORY_SAMPLE_MS, 'the chain is open for less than one interval');
  const { scope, timers, listeners } = standInPage(shortRun);
  const measured = await measureRun({ type: 'compute.qc-flags', params: {}, sampleEveryMs: MEMORY_SAMPLE_MS }, scope);
  // Only the parts of computations count, a worker's (its reads) too: the open cells, the results a worker holds
  // (`computed maps`) and its other parts are not the run's. Each part is said at its own most, under its name without its worker or its number.
  assert.equal(measured.countedBytes, 4_096 + 1_024);
  assert.deepEqual(measured.countedParts, { compute: 4_096, 'compute read matrix': 1_024 });
  assert.deepEqual(measured.steps, [{ method: 'qc-flags', reused: false, ms: 70 }]);
  assert.equal(measured.ms, 7 * FRAME_MS);
  assert.deepEqual(measured.outcome, { cells: 3 });
  assert.equal(timers.size, 0, 'the sampling timer is cleared');
  assert.equal(listeners.size, 0, 'the queue is no longer listened to');
  await assert.rejects(measureRun({ type: 'compute.qc-flags', params: {}, sampleEveryMs: MEMORY_SAMPLE_MS }, scope), /still watched/);
  endFrames(null, scope);
});

test('a long run is sampled on the timer between the queue\'s events, and what a sample cost is said', async () => {
  // The chain holds more for a while between two events of the queue (a stand-in for a part the model counts
  // without an event of the queue): the timer sees it.
  const { scope } = standInPage([
    page => page.emit('started', 0, running('running')),
    page => {
      page.setComputeBytes(1_000);
      page.advanceTo(MEMORY_SAMPLE_MS - 1);
      page.setComputeBytes(8_000);
      page.advanceTo(MEMORY_SAMPLE_MS + 1);
      page.setComputeBytes(1_000);
    },
    page => page.emit('progress', 0, running('done')),
    page => page.emit('ended', null, running('done')),
  ], { readMs: 0.25 });
  const measured = await measureRun({ type: 'compute.qc-flags', params: {}, sampleEveryMs: MEMORY_SAMPLE_MS }, scope);
  assert.equal(measured.countedBytes, 10_000);
  assert.equal(measured.sampledMs, 0.25, 'what one read of the memory model cost the page is said');
});

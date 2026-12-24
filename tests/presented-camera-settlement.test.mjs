import assert from 'node:assert/strict';
import test from 'node:test';

import { PresentedCameraSettlementTracker } from '../assets/js/rendering/presented-camera-settlement.js';

/** The unchanged frames after which a camera whose clock does not advance is settled all the same. */
const MAXIMUM_UNCHANGED_FRAMES = 12;

test('slow frames cannot split one camera motion burst', () => {
  const tracker = new PresentedCameraSettlementTracker();
  const events = [];
  const observe = (changed, now, burstEligible = true) => {
    const event = tracker.observeFrame(changed, now, burstEligible, false);
    if (event !== null) events.push(event);
    return event;
  };

  // The first exact state is only the subscriber's baseline.
  assert.equal(observe(true, 0, false), null);
  assert.equal(observe(true, 200), 'camera-changing');

  // Each 250 ms renderer gap exceeds the wall-clock threshold. Nevertheless,
  // an animation publisher that changes state after that first unchanged frame
  // still owns the same logical burst.
  let now = 200;
  for (let step = 0; step < 8; step += 1) {
    now += 250;
    assert.equal(observe(false, now), null);
    now += 1;
    assert.equal(observe(true, now), null);
  }
  assert.deepEqual(events, ['camera-changing']);

  now += 250;
  assert.equal(observe(false, now), null);
  now += 250;
  assert.equal(observe(false, now), 'camera-settled');
  assert.deepEqual(events, ['camera-changing', 'camera-settled']);
});

test('camera settlement has time and frame-count liveness bounds', () => {
  const timed = new PresentedCameraSettlementTracker();
  assert.equal(timed.observeFrame(true, 0, false, false), null);
  assert.equal(timed.observeFrame(true, 1, true, false), 'camera-changing');
  assert.equal(timed.observeFrame(false, 121, true, false), null);
  assert.equal(timed.observeFrame(false, 122, true, false), 'camera-settled');

  const frozenClock = new PresentedCameraSettlementTracker();
  assert.equal(frozenClock.observeFrame(true, 0, false, false), null);
  assert.equal(
    frozenClock.observeFrame(true, 0, true, false),
    'camera-changing',
  );
  for (
    let frame = 1;
    frame < MAXIMUM_UNCHANGED_FRAMES;
    frame += 1
  ) {
    assert.equal(frozenClock.observeFrame(false, 0, true, false), null);
  }
  assert.equal(
    frozenClock.observeFrame(false, 0, true, false),
    'camera-settled',
  );
});

test('camera settlement reset retires the pending burst exactly', () => {
  const tracker = new PresentedCameraSettlementTracker();
  tracker.observeFrame(true, 0, false, false);
  assert.equal(tracker.observeFrame(true, 1, true, false), 'camera-changing');
  tracker.reset();
  for (
    let frame = 0;
    frame < MAXIMUM_UNCHANGED_FRAMES;
    frame += 1
  ) {
    assert.equal(tracker.observeFrame(false, 1, true, false), null);
  }

  assert.throws(
    () => tracker.observeFrame('yes', 1, true, false),
    { code: 'camera-frame-changed' },
  );
  assert.throws(
    () => tracker.observeFrame(false, Number.NaN, true, false),
    { code: 'camera-frame-time' },
  );
  assert.throws(
    () => tracker.observeFrame(false, 1, null, false),
    { code: 'camera-burst-eligible' },
  );
  assert.throws(
    () => tracker.observeFrame(false, 1, true, undefined),
    { code: 'camera-gesture-held' },
  );
});

/**
 * Frames of one gesture, as the viewer observes them: `move` changes the
 * camera, `still` does not, each with whether the gesture is held then and
 * how long after the frame before it comes. The settle comes only after the
 * release, so each gesture is recorded once.
 */
const HELD_GESTURES = {
  // A mouse drag stopped mid-way far longer than the settle time: the frame
  // loop draws a few still frames and then idles until the next move.
  'a paused mouse drag': [
    ['move', true, 16], ['move', true, 16],
    ['still', true, 16], ['still', true, 16], ['still', true, 16], ['still', true, 900],
    ['move', true, 16], ['move', true, 16],
    ['still', true, 16], ['still', true, 16], ['still', true, 2000],
    // Let go without moving again: the release asks for frames.
    ['still', false, 3000], ['still', false, 16], ['still', false, 16],
  ],
  // A camera key held against the orbit's pole: held keys keep the frame
  // loop running, so every one of those frames is still.
  'a held camera key at a limit': [
    ['move', true, 16], ['move', true, 16],
    ...Array.from({ length: 120 }, () => ['still', true, 16]),
    // The release leaves inertia, which glides and then stops.
    ['move', false, 16], ['move', false, 16], ['move', false, 16],
    ...Array.from({ length: 20 }, () => ['still', false, 16]),
  ],
  // A two-finger pinch held still, then lifted: the zoom eases on after it.
  'a paused touch pinch': [
    ['move', true, 16],
    ['still', true, 16], ['still', true, 16], ['still', true, 600],
    ['move', true, 16],
    ['still', true, 16], ['still', true, 16], ['still', true, 600],
    ['move', false, 16], ['move', false, 16],
    ...Array.from({ length: 20 }, () => ['still', false, 16]),
  ],
};

for (const [gesture, frames] of Object.entries(HELD_GESTURES)) {
  test(`${gesture} is one camera burst that settles once, after its release`, () => {
    const tracker = new PresentedCameraSettlementTracker();
    assert.equal(tracker.observeFrame(true, 0, false, false), null);
    const events = [];
    let now = 1000;
    let released = false;
    for (const [frame, held, gap] of frames) {
      now += gap;
      if (!held) released = true;
      const event = tracker.observeFrame(frame === 'move', now, true, held);
      if (event === 'camera-settled') assert.ok(released, `${gesture} settled while still held`);
      if (event !== null) events.push(event);
    }
    assert.deepEqual(events, ['camera-changing', 'camera-settled']);
    assert.equal(tracker.isPending(), false);
  });
}

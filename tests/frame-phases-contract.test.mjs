/**
 * Coalesced input runs at the top of the viewer's frame, before it draws, and
 * readouts after (rendering/frame-phases.js). A control's own animation frame
 * would run after the viewer's and show every slider step a frame late.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { coalesceToFrame } from '../assets/js/app/ui/components/controls.js';
import { createPlaybackController } from '../assets/js/app/ui/modules/cinematic-camera/playback-controller.js';
import { createKeyframeStore } from '../assets/js/app/ui/modules/cinematic-camera/keyframe-store.js';
import {
  drainAfterFramePhase,
  drainBeforeFramePhase,
  runAfterNextFrame,
  runBeforeNextFrame,
  setFramePhaseDriver,
} from '../assets/js/rendering/frame-phases.js';
import { viewerInNode } from './helpers/viewer-in-node.mjs';
import { WEBGL2_CONSTANTS as GL } from './helpers/fake-webgl2.mjs';

const DRAWS = new Set(['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'multiDrawArraysWEBGL']);
/** The index in `calls` of each mark and each draw from `from` on. */
function sequence(calls, from, names) {
  const seen = [];
  for (let index = from; index < calls.length; index++) {
    const [name] = calls[index];
    if (DRAWS.has(name)) seen.push('draw');
    else if (names.has(name)) seen.push(name);
  }
  return seen;
}

function withFrames(t) {
  const frames = new Map();
  let next = 1;
  const saved = [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame];
  globalThis.requestAnimationFrame = callback => {
    frames.set(next, callback);
    return next++;
  };
  globalThis.cancelAnimationFrame = id => frames.delete(id);
  t.after(() => {
    [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame] = saved;
    setFramePhaseDriver(null);
  });
  return {
    frames,
    runFrames() {
      const pending = [...frames.values()];
      frames.clear();
      for (const callback of pending) callback();
    },
  };
}

test('a driven frame runs queued input before the draw and readouts after it', t => {
  const { frames } = withFrames(t);
  let running = true;
  setFramePhaseDriver({ isRunning: () => running });
  const order = [];
  runAfterNextFrame(() => order.push('readout'));
  runBeforeNextFrame(() => order.push('input'));
  assert.equal(frames.size, 0, 'nothing of its own while the viewer drives frames');
  // The viewer's frame: before, draw, after.
  drainBeforeFramePhase();
  order.push('draw');
  drainAfterFramePhase();
  assert.deepEqual(order, ['input', 'draw', 'readout']);
  // Work queued during a phase waits for the next frame.
  runBeforeNextFrame(() => {
    order.push('again');
    runBeforeNextFrame(() => order.push('next frame'));
  });
  drainBeforeFramePhase();
  assert.deepEqual(order.slice(-1), ['again']);
  drainBeforeFramePhase();
  assert.deepEqual(order.slice(-1), ['next frame']);
  running = false;
});

test('cancelled work never runs, and a failure costs no one else their turn', t => {
  withFrames(t);
  setFramePhaseDriver({ isRunning: () => true });
  const ran = [];
  const reported = [];
  const savedReport = globalThis.reportError;
  globalThis.reportError = error => reported.push(error.message);
  t.after(() => { globalThis.reportError = savedReport; });
  const cancel = runBeforeNextFrame(() => ran.push('cancelled'));
  runBeforeNextFrame(() => { throw new Error('boom'); });
  runBeforeNextFrame(() => ran.push('kept'));
  cancel();
  drainBeforeFramePhase();
  assert.deepEqual(ran, ['kept']);
  assert.deepEqual(reported, ['boom']);
});

test('without a running viewer each callback runs from a frame of its own, and a stopping viewer hands its queue over', t => {
  const { frames, runFrames } = withFrames(t);
  const ran = [];
  setFramePhaseDriver(null);
  const cancel = runBeforeNextFrame(() => ran.push('cancelled'));
  runBeforeNextFrame(() => ran.push('undriven'));
  cancel();
  assert.equal(frames.size, 1);
  runFrames();
  assert.deepEqual(ran, ['undriven']);

  let running = true;
  const driver = { isRunning: () => running };
  setFramePhaseDriver(driver);
  runBeforeNextFrame(() => ran.push('queued'));
  runAfterNextFrame(() => ran.push('queued after'));
  running = false;
  setFramePhaseDriver(driver);
  runFrames();
  assert.deepEqual(ran, ['undriven', 'queued', 'queued after']);
});

test('the viewer runs queued input at the top of each of its frames and readouts after, drawn or not', async t => {
  const harness = await viewerInNode(t);
  const { viewer, context } = harness;
  harness.publishCells(500, 3);
  viewer.start();
  const order = [];
  const draws = () => context.draws.length;
  // A drawn frame: input before its first draw, the readout after its last.
  harness.frame();
  viewer.setPointSize(3);
  const before = draws();
  const asked = harness.frames.size;
  runBeforeNextFrame(() => order.push(['input', draws() - before]));
  runAfterNextFrame(() => order.push(['readout', draws() - before]));
  assert.equal(harness.frames.size, asked, 'nothing asks for a frame of its own while the viewer runs');
  harness.frame();
  const drawn = draws() - before;
  assert.ok(drawn > 0);
  assert.deepEqual(order, [['input', 0], ['readout', drawn]]);
  // The frames the loop runs after it, drawn or not, run what is queued too.
  for (let frame = 0; frame < 6 && harness.frames.size > 0; frame++) {
    order.length = 0;
    const at = draws();
    runBeforeNextFrame(() => order.push('input'));
    runAfterNextFrame(() => order.push('readout'));
    harness.frame();
    assert.deepEqual(order, ['input', 'readout'], `frame ${frame}, ${draws() - at} draws`);
  }
});

test('where drawn frames hold the page, what waits for the next frame runs once one has drawn, and the frame left to the page is told', async t => {
  const harness = await viewerInNode(t);
  const { viewer, context } = harness;
  harness.publishCells(500, 3);
  viewer.start();
  const drew = [];
  let rested = 0;
  // Each drawn frame holds the page for 100 ms, so the one after it is left to the page (`rendering/frame-rest.js`).
  for (let frame = 0; frame < 24; frame++) {
    viewer.redrawScene();
    const queuedAt = context.draws.length;
    runAfterNextFrame(() => drew.push(context.draws.length > queuedAt));
    harness.frame(100);
    const drawn = context.draws.length > queuedAt;
    assert.equal(viewer.getFrameScheduleState().rested, !drawn, `frame ${frame}`);
    if (!drawn) rested += 1;
  }
  assert.ok(rested > 3, `${rested} frames were left to the page`);
  assert.ok(drew.length >= 23, `${drew.length} of 24 ran`);
  assert.ok(drew.every(Boolean), 'none before the change it waited for was drawn');
});

test('a coalesced control value is drawn in the frame it runs in, not a frame late', async t => {
  const harness = await viewerInNode(t);
  const { viewer, context } = harness;
  harness.publishCells(500, 3);
  viewer.start();
  harness.frame();
  const setSize = coalesceToFrame(size => viewer.setPointSize(size));
  for (const size of [2, 3, 4, 7]) setSize(size);
  const from = context.calls.length;
  harness.frame();
  const sizes = context.calls.slice(from)
    .filter(([name, location]) => name === 'uniform1f' && location?.name === 'u_pointSize')
    .map(([, , value]) => value);
  assert.ok(sizes.length > 0, 'the frame drew the points');
  assert.ok(sizes.every(size => size === sizes[0]));
  viewer.setPointSize(7);
  const direct = context.calls.length;
  viewer.setPointSize(8);
  viewer.setPointSize(7);
  harness.frame();
  const expected = context.calls.slice(direct).find(([name, location]) => name === 'uniform1f' && location?.name === 'u_pointSize');
  assert.equal(sizes[0], expected[2], 'the last value set by the control is the one drawn');
});

test('a camera path sets each frame\'s camera before that frame draws', async t => {
  const harness = await viewerInNode(t);
  const { viewer, context } = harness;
  harness.publishCells(500, 3);
  viewer.start();
  harness.frame();
  const keyframeStore = createKeyframeStore();
  keyframeStore.add(viewer.getCameraState(), undefined, null);
  const turned = viewer.getCameraState();
  turned.orbit.theta += 1;
  keyframeStore.add(turned, undefined, null);
  const marks = [];
  const traced = new Proxy(viewer, {
    get(target, property) {
      if (property !== 'setCameraState') return Reflect.get(target, property);
      return state => {
        marks.push(['camera', context.draws.length]);
        return target.setCameraState(state);
      };
    },
  });
  const playback = createPlaybackController({
    viewer: traced,
    keyframeStore,
    getInterpolationOptions: () => ({ autoPaceSpeed: 1, easing: 'linear', loop: false, positionMethod: 'linear', rotationMethod: 'linear' }),
  });
  t.after(() => playback.destroy?.());
  playback.play();
  for (let frame = 0; frame < 5; frame++) {
    const drawsBefore = context.draws.length;
    const marksBefore = marks.length;
    harness.frame();
    const set = marks.slice(marksBefore);
    assert.equal(set.length, 1, 'one camera a frame');
    assert.equal(set[0][1], drawsBefore, 'set before the frame draws');
    assert.ok(context.draws.length > drawsBefore, 'and that frame draws it');
  }
});

test('a measured frame opens its timer before its first command, and closes and fences it after its last', async t => {
  const harness = await viewerInNode(t, { extensions: ['EXT_disjoint_timer_query_webgl2'] });
  const { viewer, context } = harness;
  viewer.start();
  harness.frame();
  // A publication of cells arms the measurement and asks for its frame: more
  // cells than the coarsest level of detail holds, so it could draw fewer.
  harness.publishCells(1_200, 3);
  assert.equal(harness.frames.size, 1);
  const from = context.calls.length;
  let readoutAt = null;
  runAfterNextFrame(() => { readoutAt = context.calls.length; });
  harness.frame();
  // Every clear, upload and draw of the frame, and the timer's and fence's calls.
  const frame = sequence(context.calls, from, new Set(['beginQuery', 'endQuery', 'fenceSync', 'clear', 'bufferData', 'bufferSubData', 'texSubImage2D']));
  assert.equal(frame[0], 'beginQuery', 'the timer opens before the first command');
  assert.ok(frame.includes('draw'));
  const lastDraw = frame.lastIndexOf('draw');
  assert.ok(frame.indexOf('endQuery') > lastDraw, 'and closes after the last draw');
  assert.ok(frame.lastIndexOf('fenceSync') > lastDraw, 'the drawn frame is fenced for the pacer');
  assert.equal(readoutAt, context.calls.length, 'readouts run once the frame is closed and fenced');
  assert.equal(viewer.getFrameScheduleState().frameCostPhase, 'full');
});

test('a stopped viewer hands its queued phase work to frames of their own, and takes it back when it runs', async t => {
  const harness = await viewerInNode(t);
  const { viewer, context } = harness;
  harness.publishCells(500, 3);
  viewer.start();
  harness.frame();
  const ran = [];
  runBeforeNextFrame(() => ran.push('queued while running'));
  viewer.pause();
  const draws = context.draws.length;
  runBeforeNextFrame(() => ran.push('queued while paused'));
  harness.frame();
  assert.deepEqual(ran, ['queued while running', 'queued while paused'], 'paused, the work still runs');
  assert.equal(context.draws.length, draws, 'and nothing is drawn');
  viewer.resume();
  runBeforeNextFrame(() => ran.push('resumed'));
  harness.frame();
  assert.equal(ran.at(-1), 'resumed');
  assert.ok(context.draws.length > draws, 'in the viewer\'s own frame');
});

test('a frame an ambient animation alone asks for waits for the pacer; one a zoom asks for draws at once', async t => {
  // A frame costs the page time: the clock moves as the frame reads it.
  const harness = await viewerInNode(t, { tick: 0.5 });
  const { viewer, context } = harness;
  harness.publishCells(2000, 3);
  harness.highlightEvery(5);
  viewer.start();
  let held = 0;
  let polled = 0;
  for (let frame = 0; frame < 20; frame++) {
    const drawsBefore = context.draws.length;
    // The viewer's frame, every time; beside it, once each, the poll of a
    // deferred check: the cells' stores (`deferWebGLErrorCheck`), then the
    // framebuffers of the base kept under the pulse (`deferFramebufferCheck`).
    const ran = harness.frame();
    assert.ok(ran === 1 || ran === 2, `${ran} callbacks ran`);
    if (ran === 2) polled += 1;
    await harness.tasks();
    const state = viewer.getFrameScheduleState();
    if (context.draws.length === drawsBefore) {
      held += 1;
      assert.equal(state.animationCause, 'highlight', 'only the pulse asked for the frames held');
      // A wheel zoom during a held run draws in the next frame.
      if (held === 2) {
        harness.canvas.dispatchEvent({ type: 'wheel', clientX: 200, clientY: 150, deltaY: 60, deltaMode: 0, preventDefault() {} });
        assert.equal(viewer.getFrameScheduleState().animationCause, 'zoom-easing', 'a converging cause comes before the pulse');
        const before = context.draws.length;
        harness.frame();
        assert.ok(context.draws.length > before, 'the zoom\'s frame is not held');
      }
    }
  }
  assert.ok(held >= 2, 'the pacer held frames the pulse alone asked for');
  assert.equal(polled, 2, 'the check of the stores and the check of the kept base are read once each');
});

test('a gesture in another pane moves the camera focus at once and the sidebar when it ends', async t => {
  const harness = await viewerInNode(t);
  const { viewer, canvas } = harness;
  harness.publishCells(500, 3);
  const kept = harness.keepView();
  viewer.setViewLayout('grid', 'live');
  const told = [];
  viewer.setViewFocusHandler(id => told.push(id));
  viewer.start();
  harness.frame();
  const event = (type, x, extra = {}) => ({
    type, clientX: x, clientY: 150, button: 0, buttons: 1, pointerId: 1, pointerType: 'mouse',
    deltaY: 0, deltaMode: 0, preventDefault() {}, stopPropagation() {}, ...extra,
  });
  // A press in the kept view's pane (the right half).
  canvas.dispatchEvent(event('pointerdown', 300));
  canvas.dispatchEvent(event('mousedown', 300));
  assert.equal(viewer.getFocusedViewId(), kept, 'the camera follows the pane at once');
  assert.deepEqual(told, [], 'the sidebar waits for the gesture to end');
  harness.windowEvent('mouseup', event('mouseup', 300, { buttons: 0 }));
  assert.deepEqual(told, [kept], 'the release tells the sidebar');
  // A wheel in the live pane: the sidebar follows once the wheel rests.
  canvas.dispatchEvent(event('wheel', 100, { deltaY: 40 }));
  assert.equal(viewer.getFocusedViewId(), 'live');
  assert.deepEqual(told, [kept]);
  harness.advance(100);
  canvas.dispatchEvent(event('wheel', 100, { deltaY: 40 }));
  harness.advance(100);
  assert.deepEqual(told, [kept], 'still wheeling');
  harness.advance(200);
  assert.deepEqual(told, [kept, 'live'], 'the resting wheel tells the sidebar');
  // A wheel that moves nothing (in free-fly the wheel does not zoom) asks for no frame.
  while (harness.frame() > 0);
  viewer.setNavigationMode('free');
  while (harness.frame() > 0);
  canvas.dispatchEvent(event('wheel', 100, { deltaY: 40 }));
  assert.equal(harness.frames.size, 0);
});

test('a camera press captures the mouse; a selection press does not', async t => {
  const harness = await viewerInNode(t);
  const { viewer, canvas } = harness;
  harness.publishCells(500, 3);
  viewer.start();
  harness.frame();
  const captured = [];
  canvas.setPointerCapture = id => captured.push(id);
  const event = (type, extra = {}) => ({
    type, clientX: 200, clientY: 150, button: 0, buttons: 1, pointerId: 7, pointerType: 'mouse',
    preventDefault() {}, stopPropagation() {}, ...extra,
  });
  canvas.dispatchEvent(event('pointerdown'));
  canvas.dispatchEvent(event('mousedown'));
  assert.deepEqual(captured, [7], 'a camera drag keeps the pointer');
  harness.windowEvent('mouseup', event('mouseup', { buttons: 0 }));
  // An Alt press is a lasso selection: where it is let go decides whether it commits.
  viewer.setLassoEnabled(true);
  canvas.dispatchEvent(event('pointerdown', { altKey: true }));
  canvas.dispatchEvent(event('mousedown', { altKey: true }));
  assert.deepEqual(captured, [7]);
});

test('the stores of the next cells are made, filled and waited for with no frame of the cells shown', async t => {
  const harness = await viewerInNode(t);
  const { viewer } = harness;
  harness.publishCells(500, 3);
  viewer.start();
  while (harness.frame() > 0);
  const waited = viewer.whenGpuIdle();
  viewer.prepareDataStores(1000, 2);
  viewer.settlePreparedDataStores();
  while (viewer.fillPreparedDataStores(new Float32Array(2000), Infinity));
  viewer.releasePreparedDataStores();
  assert.equal(harness.frames.size, 0);
  harness.advance(10);
  await waited;
});

test('a frame that changed no pixel resolves nothing onto the canvas', async t => {
  const harness = await viewerInNode(t);
  const { viewer, context } = harness;
  harness.publishCells(500, 3);
  viewer.setAntialiasing(true);
  harness.keepView();
  viewer.setViewLayout('grid', 'live');
  viewer.setCamerasLocked(false);
  viewer.start();
  while (harness.frame() > 0);
  const resolves = from => context.calls.slice(from).filter(([name]) => name === 'blitFramebuffer').length;
  // A change that draws: resolved.
  let from = context.calls.length;
  viewer.setPointSize(3);
  harness.frame();
  assert.equal(resolves(from), 1);
  // Frames in which every pane is unchanged (the settle window): none.
  from = context.calls.length;
  while (harness.frame() > 0);
  assert.equal(resolves(from), 0);
});

test('a zoom that steps the levels of detail is one camera change: it starts once and settles once', async t => {
  const harness = await viewerInNode(t);
  const { viewer, canvas } = harness;
  harness.publishCells(60_000, 3);
  viewer.setAdaptiveLOD(true);
  viewer.start();
  const reasons = [];
  viewer.onPresentedViewStateChanged(event => reasons.push(event.reason));
  while (harness.frame() > 0);
  reasons.length = 0;
  for (let step = 0; step < 6; step++) {
    canvas.dispatchEvent({ type: 'wheel', clientX: 200, clientY: 150, deltaY: -120, deltaMode: 0, preventDefault() {} });
  }
  for (let frame = 0; frame < 400 && harness.frame() > 0; frame++);
  assert.ok(reasons.filter(reason => reason === 'lod').length > 1, 'the zoom stepped the levels of detail');
  assert.deepEqual(reasons.filter(reason => reason !== 'lod'), ['camera-changing', 'camera-settled']);
  assert.equal(reasons.at(-1), 'camera-settled');
});

test('a camera that jumps is drawn at its level of detail in its first frame', async t => {
  const harness = await viewerInNode(t);
  const { viewer } = harness;
  harness.publishCells(60_000, 3);
  viewer.setAdaptiveLOD(true);
  viewer.start();
  const levelAfterFirstFrameAndAtRest = radius => {
    const camera = structuredClone(viewer.getViewCameraState('live'));
    camera.orbit.radius = camera.orbit.targetRadius = radius;
    viewer.setViewCameraState('live', camera);
    harness.frame();
    const first = viewer.getCurrentLODLevel('live');
    while (harness.frame() > 0);
    return [first, viewer.getCurrentLODLevel('live')];
  };
  while (harness.frame() > 0);
  const { radius } = viewer.getViewCameraState('live').orbit;
  const near = levelAfterFirstFrameAndAtRest(radius / 4);
  const far = levelAfterFirstFrameAndAtRest(radius * 3);
  assert.equal(near[0], near[1]);
  assert.equal(far[0], far[1]);
  assert.ok(near[1] - far[1] > 1, `several levels apart: ${near[1]} and ${far[1]}`);
  // And back: the level is the camera's, not the way it came.
  assert.deepEqual(levelAfterFirstFrameAndAtRest(radius / 4), near);
});

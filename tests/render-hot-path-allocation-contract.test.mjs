/**
 * A frame of the viewer allocates nothing on its hot path
 * (`rendering/README.md`): per-cell and per-pane data live in typed arrays and
 * records owned by the viewer's generation, and a frame writes into them.
 *
 * Held here by what a script can see made: every typed array, buffer, view and
 * array an array's own method makes while a frame runs, across the frames a
 * person sees (one pane and a grid with a kept view, 3-D and 2-D, orbit and
 * free-fly, levels of detail and culling, centroids and highlights), with the
 * camera moving so every frame draws. An array or object literal is made
 * where no script can see it, so it is not counted: those are held by the
 * folder's rule and by review (`helpers/arrays-made.mjs`).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { viewerInNode } from './helpers/viewer-in-node.mjs';

/**
 * Every array made by `frames` frames whose camera steps along one path,
 * drawn a second time: the first time over the path builds the stores, the
 * trees, the draw orders and the scratch the culled ranges grow to
 * (`point-store-segments.js` grows its scratch as needed and reuses it), so
 * the second is the steady state a person orbiting a dataset sees.
 */
function steadyFrames(harness, frames = 24) {
  const { viewer } = harness;
  viewer.start();
  for (let index = 0; index < 4; index++) harness.frame();
  const start = viewer.getCameraState();
  const step = index => {
    const state = viewer.getCameraState();
    if (state.navigationMode === 'free') {
      state.freefly.yaw = start.freefly.yaw + 0.02 * (index + 1);
    } else {
      state.orbit.theta = start.orbit.theta + 0.02 * (index + 1);
    }
    viewer.setCameraState(state);
  };
  for (let index = 0; index < frames; index++) {
    step(index);
    harness.frame();
  }
  viewer.setCameraState(start);
  harness.frame();
  return harness.framesMake(frames, step);
}

const SCENES = {
  'one 3-D pane': harness => { harness.publishCells(4000, 3); },
  'one 2-D pane': harness => { harness.publishCells(4000, 2); },
  'free-fly': harness => {
    harness.publishCells(4000, 3);
    harness.viewer.setNavigationMode('free');
  },
  'a grid of the live view and a kept view, with centroids': harness => {
    harness.publishCells(4000, 3);
    harness.publishCentroids(8);
    harness.viewer.setShowCentroidPoints(true, 'live');
    harness.keepView();
    harness.viewer.setViewLayout('grid', 'live');
  },
  'levels of detail and culling': harness => {
    harness.publishCells(40_000, 3);
    harness.viewer.setFrustumCulling(true);
    harness.viewer.setAdaptiveLOD(true);
  },
  'a highlight': harness => {
    harness.publishCells(4000, 3);
    harness.highlightEvery(7);
  },
};

for (const [scene, setUp] of Object.entries(SCENES)) {
  test(`a steady frame makes no array: ${scene}`, async t => {
    const harness = await viewerInNode(t);
    setUp(harness);
    assert.deepEqual(steadyFrames(harness), {});
    // The scene drew what it was set up with, and reported no error.
    assert.ok(harness.context.draws.length > 0);
    assert.deepEqual(harness.reported, []);
    if (scene === 'a highlight') assert.ok(harness.viewer.getHighlightedCount() > 0);
  });
}

test('canvas sizing returns one generation-owned view instead of a per-frame tuple', async t => {
  const { createCanvasResizeObserver } = await import('../assets/js/rendering/gl-utils.js');
  const saved = { window: globalThis.window, ResizeObserver: globalThis.ResizeObserver };
  let resized = null;
  globalThis.window = {
    devicePixelRatio: 2,
    matchMedia: () => ({ addEventListener() {}, removeEventListener() {} }),
  };
  globalThis.ResizeObserver = class {
    constructor(callback) { resized = callback; }
    observe() {}
    disconnect() {}
  };
  t.after(() => Object.assign(globalThis, saved));
  let rect = { left: 0, top: 0, right: 300, bottom: 200 };
  const canvas = { clientWidth: 300, clientHeight: 200, width: 0, height: 0, getBoundingClientRect: () => rect };
  const tracker = createCanvasResizeObserver(canvas);
  const first = tracker.getSize();
  assert.ok(Object.isFrozen(first), 'the size view is read-only');
  assert.deepEqual({ ...first }, { cssHeight: 200, cssWidth: 300, height: 400, width: 600 });
  assert.equal(tracker.getSize(), first, 'a frame reads the same view, not a new tuple');
  // A resize updates the one view in place; the drawing buffer follows on the next read.
  rect = { left: 0, top: 0, right: 320, bottom: 180 };
  resized([{ contentRect: { width: 320, height: 180 } }]);
  const after = tracker.getSize();
  assert.equal(after, first);
  assert.deepEqual({ ...after }, { cssHeight: 180, cssWidth: 320, height: 360, width: 640 });
  assert.deepEqual([canvas.width, canvas.height], [640, 360]);
  tracker.disconnect();
});

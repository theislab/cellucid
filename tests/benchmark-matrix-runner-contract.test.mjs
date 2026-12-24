import assert from 'node:assert/strict';
import test from 'node:test';

import { createBenchmarkMatrixRunner } from '../assets/js/app/ui/modules/benchmark/matrix-runner.js';
import { instrumentGlUploads } from '../assets/js/app/ui/modules/benchmark/gl-upload-counter.js';

/** A scheduler that runs animation frames as fast as the event loop allows. */
function createScheduler() {
  const pending = new Map();
  let nextHandle = 1;
  let cancelled = 0;
  const requestFrame = callback => {
    const handle = nextHandle++;
    pending.set(handle, callback);
    queueMicrotask(() => {
      const scheduled = pending.get(handle);
      if (scheduled === undefined) return;
      pending.delete(handle);
      scheduled(handle);
    });
    return handle;
  };
  const cancelFrame = handle => {
    if (pending.delete(handle)) cancelled++;
  };
  return {
    requestFrame,
    cancelFrame,
    get cancelledFrames() {
      return cancelled;
    },
    get pendingFrames() {
      return pending.size;
    }
  };
}

function createElement(id) {
  const listeners = new Map();
  return {
    id,
    value: 'grid',
    disabled: false,
    clicks: 0,
    click() {
      this.clicks++;
      const handler = listeners.get('click');
      if (handler !== undefined) handler();
    },
    addEventListener(type, handler) {
      listeners.set(type, handler);
    },
    dispatchEvent(event) {
      const handler = listeners.get(event.type);
      if (handler !== undefined) handler(event);
      return true;
    },
    on(type, handler) {
      listeners.set(type, handler);
    }
  };
}

function createHarnessDouble({ lodLevels = [4], geometrySettledAfter = 0 } = {}) {
  const keepViewButton = createElement('split-keep-view-btn');
  const clearButton = createElement('split-clear-btn');
  const layoutSelect = createElement('view-layout-mode');
  layoutSelect.value = 'single';

  const snapshots = [];
  let layoutMode = 'single';
  let lodIndex = 0;
  const record = {
    adaptiveLod: [],
    frustumCulling: [],
    forceLod: [],
    geometryPolls: 0,
    cameraPublications: 0,
    cameraStates: new Set()
  };

  keepViewButton.on('click', () => {
    snapshots.push({ id: `snap_${snapshots.length + 1}` });
  });
  clearButton.on('click', () => {
    snapshots.length = 0;
  });
  layoutSelect.on('change', () => {
    layoutMode = layoutSelect.value;
  });

  const viewer = {
    getCameraState() {
      return {
        navigationMode: 'orbit',
        orbit: {
          radius: 3,
          targetRadius: 3,
          theta: 0.5,
          phi: 1,
          target: [0, 0, 0]
        },
        freefly: { position: [0, 0, 3], yaw: 0, pitch: 0 }
      };
    },
    setCameraState(state) {
      record.cameraPublications++;
      record.cameraStates.add(state);
      record.lastPose = {
        radius: state.orbit.radius,
        theta: state.orbit.theta,
        target: [...state.orbit.target]
      };
    },
    getCurrentLODLevel() {
      const level = lodLevels[lodIndex % lodLevels.length];
      lodIndex++;
      return level;
    },
    getSnapshotViews() {
      return snapshots.slice();
    },
    isPresentedGeometrySettled() {
      record.geometryPolls++;
      return record.geometryPolls > geometrySettledAfter;
    },
    getViewLayout() {
      return { mode: layoutMode, activeId: 'live', liveViewHidden: false };
    },
    setAdaptiveLOD(enabled) {
      record.adaptiveLod.push(enabled);
    },
    setFrustumCulling(enabled) {
      record.frustumCulling.push(enabled);
    },
    setForceLOD(level) {
      record.forceLod.push(level);
    },
    setCamerasLocked() {}
  };

  const elements = new Map([
    ['split-keep-view-btn', keepViewButton],
    ['split-clear-btn', clearButton],
    ['view-layout-mode', layoutSelect]
  ]);
  const ownerDocument = {
    getElementById(id) {
      return elements.get(id) ?? null;
    }
  };

  return { viewer, ownerDocument, record, keepViewButton, layoutSelect };
}

test('view count is driven through the application controls and verified', async () => {
  const scheduler = createScheduler();
  const { viewer, ownerDocument, keepViewButton, layoutSelect } =
    createHarnessDouble();
  const runner = createBenchmarkMatrixRunner({
    viewer,
    document: ownerDocument,
    requestFrame: scheduler.requestFrame,
    cancelFrame: scheduler.cancelFrame
  });

  // Setting the layout alone changes nothing while only one view exists, so
  // the runner must publish snapshots first and then confirm the layout.
  const four = await runner.ensureViewCount(4);
  assert.deepEqual(four, { viewCount: 4, layoutMode: 'grid' });
  assert.equal(keepViewButton.clicks, 3);
  assert.equal(layoutSelect.value, 'grid');
  assert.equal(viewer.getSnapshotViews().length, 3);

  const one = await runner.ensureViewCount(1);
  assert.deepEqual(one, { viewCount: 1, layoutMode: 'single' });
  assert.equal(viewer.getSnapshotViews().length, 0);

  // No view is no layout.
  await assert.rejects(runner.ensureViewCount(0), { code: 'benchmark-positive-integer' });
});

test('any view count is reached through the keep-view control', async () => {
  const scheduler = createScheduler();
  const { viewer, ownerDocument, keepViewButton } = createHarnessDouble();
  const runner = createBenchmarkMatrixRunner({
    viewer,
    document: ownerDocument,
    requestFrame: scheduler.requestFrame,
    cancelFrame: scheduler.cancelFrame
  });
  await runner.ensureViewCount(6);
  assert.equal(keepViewButton.clicks, 5);
  assert.equal(viewer.getSnapshotViews().length, 5);
});

test('a disabled keep-view control fails loudly instead of measuring one view', async () => {
  const scheduler = createScheduler();
  const { viewer, ownerDocument, keepViewButton } = createHarnessDouble();
  keepViewButton.disabled = true;
  const runner = createBenchmarkMatrixRunner({
    viewer,
    document: ownerDocument,
    requestFrame: scheduler.requestFrame,
    cancelFrame: scheduler.cancelFrame
  });
  await assert.rejects(
    () => runner.ensureViewCount(2),
    { code: 'benchmark-keep-view-disabled' }
  );
});

test('both regimes publish a camera every frame; only orbit moves it', async () => {
  for (const regime of ['static', 'orbit']) {
    const scheduler = createScheduler();
    const { viewer, ownerDocument, record } = createHarnessDouble();
    const runner = createBenchmarkMatrixRunner({
      viewer,
      document: ownerDocument,
      requestFrame: scheduler.requestFrame,
      cancelFrame: scheduler.cancelFrame
    });
    const path = runner.createPathFromCurrentCamera();
    const poses = new Set();
    const originalSetCameraState = viewer.setCameraState;
    viewer.setCameraState = function trackPose(state) {
      poses.add(
        `${state.orbit.radius}|${state.orbit.theta}|${state.orbit.target[0]}`
      );
      return originalSetCameraState.call(this, state);
    };

    const summary = await runner.runWindow({
      regime,
      path,
      warmupFrames: 2,
      measureFrames: 20
    });
    assert.equal(summary.samples, 20);
    assert.ok(
      record.cameraPublications >= 20,
      `${regime} must publish a camera on every frame`
    );
    assert.equal(record.cameraStates.size, 1, 'one reused camera state');
    if (regime === 'static') {
      assert.equal(poses.size, 1, 'the static regime must hold one pose');
    } else {
      assert.ok(poses.size > 15, 'the orbit regime must visit new poses');
    }
  }
});

test('the measured window carries the upload counters it was given', async () => {
  const scheduler = createScheduler();
  const { viewer, ownerDocument } = createHarnessDouble();
  const gl = {
    ELEMENT_ARRAY_BUFFER: 0x8893,
    bufferData() {},
    bufferSubData() {},
    texImage2D() {},
    texSubImage2D() {},
    drawArrays() {},
    drawElements() {},
    drawArraysInstanced() {},
    drawElementsInstanced() {},
    getError() {
      return 0;
    },
    finish() {},
    flush() {},
    readPixels() {},
    getBufferSubData() {}
  };
  const uploadCounters = instrumentGlUploads(gl);
  const runner = createBenchmarkMatrixRunner({
    viewer,
    document: ownerDocument,
    uploadCounters,
    requestFrame: scheduler.requestFrame,
    cancelFrame: scheduler.cancelFrame
  });

  // One element-buffer reallocation per frame is exactly the shape expected
  // under camera motion. The renderer draws between two of the
  // harness callbacks, so the upload is issued when the camera is published
  // and must be attributed to the frame that is measured next.
  const originalSetCameraState = viewer.setCameraState;
  viewer.setCameraState = function uploadOnPublish(state) {
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(1000), 0x88e8);
    return originalSetCameraState.call(this, state);
  };

  const summary = await runner.runWindow({
    regime: 'orbit',
    path: runner.createPathFromCurrentCamera(),
    warmupFrames: 1,
    measureFrames: 10
  });
  assert.equal(summary.samples, 10);
  assert.equal(summary.uploads.totalCalls, 10);
  assert.equal(summary.uploads.totalElementCalls, 10);
  assert.equal(summary.uploads.totalBytes, 10 * 4000);
  assert.equal(summary.uploads.framesWithUploadPercent, 100);
  uploadCounters.restore();
});

test('the window cancels its own frame callback when it closes', async () => {
  const scheduler = createScheduler();
  const { viewer, ownerDocument } = createHarnessDouble();
  const runner = createBenchmarkMatrixRunner({
    viewer,
    document: ownerDocument,
    requestFrame: scheduler.requestFrame,
    cancelFrame: scheduler.cancelFrame
  });
  await runner.runWindow({
    regime: 'static',
    path: runner.createPathFromCurrentCamera(),
    warmupFrames: 1,
    measureFrames: 5
  });
  assert.equal(scheduler.cancelledFrames, 1);
  assert.equal(scheduler.pendingFrames, 0);
});

test('a configuration applies every axis and reports what it achieved', async () => {
  const scheduler = createScheduler();
  const { viewer, ownerDocument, record } = createHarnessDouble({
    lodLevels: [3, 4, 5, 4]
  });
  const runner = createBenchmarkMatrixRunner({
    viewer,
    document: ownerDocument,
    requestFrame: scheduler.requestFrame,
    cancelFrame: scheduler.cancelFrame
  });
  const layout = await runner.applyConfiguration({
    viewCount: 2,
    lod: true,
    frustumCulling: true,
    forceLodLevel: -1
  });
  const summary = await runner.runWindow({
    regime: 'orbit',
    path: runner.createPathFromCurrentCamera(),
    warmupFrames: 1,
    measureFrames: 12
  });

  assert.deepEqual(layout, { viewCount: 2, layoutMode: 'grid' });
  assert.deepEqual(record.adaptiveLod, [true]);
  assert.deepEqual(record.frustumCulling, [true]);
  assert.deepEqual(record.forceLod, [-1]);
  assert.equal(summary.samples, 12);
  assert.equal(summary.lod.distinctLevels, 3);
});

test('a window starts only once every presented view draws from its final geometry', async () => {
  // The trees a toggle asks for land in later frames and re-order their
  // stores on the GPU; a window that began before that would measure the landing.
  const scheduler = createScheduler();
  const { viewer, ownerDocument, record } = createHarnessDouble({
    geometrySettledAfter: 5
  });
  const runner = createBenchmarkMatrixRunner({
    viewer,
    document: ownerDocument,
    requestFrame: scheduler.requestFrame,
    cancelFrame: scheduler.cancelFrame
  });
  const publicationsBefore = record.cameraPublications;
  await runner.applyConfiguration({
    viewCount: 1,
    lod: true,
    frustumCulling: true,
    forceLodLevel: -1,
    regime: 'static'
  });
  assert.equal(record.geometryPolls, 6, 'polled once a frame until it held');
  assert.equal(record.cameraPublications, publicationsBefore, 'no window frame ran');

  const never = createHarnessDouble({ geometrySettledAfter: Number.POSITIVE_INFINITY });
  const stuck = createBenchmarkMatrixRunner({
    viewer: never.viewer,
    document: never.ownerDocument,
    requestFrame: scheduler.requestFrame,
    cancelFrame: scheduler.cancelFrame
  });
  await assert.rejects(
    stuck.applyConfiguration({
      viewCount: 1,
      lod: true,
      frustumCulling: true,
      forceLodLevel: -1,
      regime: 'static'
    }),
    { code: 'benchmark-viewer-never-reported' }
  );
});

test('the runner refuses a viewer that cannot drive the axes', () => {
  assert.throws(
    () => createBenchmarkMatrixRunner({ viewer: null }),
    { code: 'benchmark-viewer' }
  );
  assert.throws(
    () => createBenchmarkMatrixRunner({ viewer: {} }),
    { code: 'benchmark-viewer-method' }
  );
  const { viewer } = createHarnessDouble();
  assert.throws(
    () => createBenchmarkMatrixRunner({ viewer, document: null }),
    { code: 'benchmark-document' }
  );
  assert.throws(
    () =>
      createBenchmarkMatrixRunner({
        viewer,
        document: { getElementById: () => null },
        uploadCounters: {},
        requestFrame: () => 1,
        cancelFrame: () => {}
      }),
    { code: 'benchmark-upload-counters' }
  );
});

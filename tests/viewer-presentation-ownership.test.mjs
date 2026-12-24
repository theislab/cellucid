import assert from 'node:assert/strict';
import test from 'node:test';

import { HighPerfRenderer } from '../assets/js/rendering/high-perf-renderer.js';
import { RankLevels } from '../assets/js/rendering/high-perf/lod-levels.js';
import { requireLodMembership } from '../assets/js/rendering/high-perf/renderer-contracts.js';
import {
  getPresentedGridColumns,
  getPresentedPane,
  resolvePresentedLayout,
  runSynchronousBorrowedViewDataCallback,
  selectPresentedCameraState,
} from '../assets/js/rendering/viewer/presented-view-layout.js';
import { connectivityEdgesFromPairs } from './helpers/connectivity-edges.mjs';
import { viewerInNode } from './helpers/viewer-in-node.mjs';

function cameraState(seed, navigationMode = 'orbit') {
  return {
    navigationMode,
    orbit: {
      radius: seed + 2,
      targetRadius: seed + 3,
      theta: seed + 0.1,
      phi: seed + 0.2,
      target: [seed, seed + 1, seed + 2],
    },
    freefly: {
      position: [seed + 3, seed + 4, seed + 5],
      yaw: seed + 0.3,
      pitch: seed + 0.4,
    },
  };
}

test('borrowed view callbacks are synchronous and validate every exit path', async () => {
  const payload = Object.freeze({
    positions: new Float32Array(),
    colors: new Uint8Array(),
    transparency: new Float32Array(),
    pointCount: 0,
    dimensionLevel: 2,
    geometryGeneration: 1,
    lodMembership: null,
  });

  let validations = 0;
  const result = runSynchronousBorrowedViewDataCallback(
    value => {
      assert.equal(value, payload);
      return value.pointCount + 7;
    },
    payload,
    () => {
      validations += 1;
    },
  );
  assert.equal(result, 7);
  assert.equal(validations, 1);

  const callbackFailure = new Error('callback failed');
  validations = 0;
  assert.throws(
    () => runSynchronousBorrowedViewDataCallback(
      () => {
        throw callbackFailure;
      },
      payload,
      () => {
        validations += 1;
      },
    ),
    callbackFailure,
  );
  assert.equal(validations, 1);

  let dualFailure = null;
  try {
    runSynchronousBorrowedViewDataCallback(
      () => {
        throw callbackFailure;
      },
      payload,
      () => {
        throw new Error('ownership changed too');
      },
    );
    assert.fail('dual ownership failure must throw');
  } catch (error) {
    dualFailure = error;
  }
  assert.ok(dualFailure instanceof AggregateError);
  assert.deepEqual(
    dualFailure.errors.map(error => error.message),
    ['callback failed', 'ownership changed too'],
  );

  validations = 0;
  assert.throws(
    () => runSynchronousBorrowedViewDataCallback(
      async () => 1,
      payload,
      () => {
        validations += 1;
      },
    ),
    { code: 'borrowed-view-sync' },
  );
  assert.equal(validations, 1);

  const thenGetterFailure = new Error('hostile then getter');
  validations = 0;
  assert.throws(
    () => runSynchronousBorrowedViewDataCallback(
      () => Object.defineProperty({}, 'then', {
        get() {
          throw thenGetterFailure;
        },
      }),
      payload,
      () => {
        validations += 1;
      },
    ),
    thenGetterFailure,
  );
  assert.equal(validations, 1);

  let generation = 1;
  assert.throws(
    () => runSynchronousBorrowedViewDataCallback(
      () => {
        generation += 1;
        return 1;
      },
      payload,
      () => {
        if (generation !== 1) {
          throw new Error('borrowed generation changed');
        }
      },
    ),
    /generation changed/i,
  );

});

test('a borrowed view hands out the viewer\'s own arrays for one synchronous call, and refuses a publication made during it', async t => {
  const harness = await viewerInNode(t);
  const { viewer } = harness;
  const published = harness.publishCells(300, 3);
  const borrowed = viewer.withBorrowedViewData('live', data => {
    assert.ok(Object.isFrozen(data));
    return data;
  });
  // The arrays the viewer draws from, not copies.
  assert.equal(borrowed.positions, published.positions);
  assert.equal(borrowed.colors, published.colors);
  assert.equal(borrowed.pointCount, 300);
  assert.equal(borrowed.dimensionLevel, 3);
  // What the viewer keeps of the transparency is its own copy, the one it draws with.
  assert.deepEqual(borrowed.transparency, published.transparency);
  assert.equal(viewer.withBorrowedViewData('live', data => data.transparency), borrowed.transparency);
  // A callback that is not over when it returns would read arrays a later publication replaces.
  assert.throws(() => viewer.withBorrowedViewData('live', async () => 1), { code: 'borrowed-view-sync' });
  // A publication during the call: the borrowed generation changed under it.
  assert.throws(() => viewer.withBorrowedViewData('live', () => { harness.publishCells(300, 3); }), { code: 'view-changed-while-captured' });
});

test('presented layout mirrors exact odd-sized framebuffer grid arithmetic', () => {
  const canvasWidth = 1441;
  const canvasHeight = 1001;
  const cssWidth = 720.5;
  const cssHeight = 500.5;
  for (const leftOcclusionRatio of [0, 0.2]) {
    const presentedLeft = Math.ceil(leftOcclusionRatio * canvasWidth - 1e-6);
    for (let viewCount = 1; viewCount <= 6; viewCount += 1) {
      const viewIds = Array.from(
        { length: viewCount },
        (_, index) => `view_${index}`,
      );
      // The arrangement is the column rule's for the presented area
      // (`getPresentedGridColumns`, held in viewport-center-contract); the
      // subject here is the framebuffer arithmetic of whatever it chose.
      const expectedCols = viewCount === 1
        ? 1
        : getPresentedGridColumns(viewCount, cssWidth * (1 - leftOcclusionRatio), cssHeight);
      const expectedRows = Math.ceil(viewCount / expectedCols);
      const layout = resolvePresentedLayout({
        canvasHeight,
        canvasWidth,
        cssHeight,
        cssWidth,
        focusedViewId: viewIds[0],
        leftOcclusionRatio,
        mode: 'grid',
        viewIds,
      });
      assert.ok(Object.isFrozen(layout));
      assert.ok(Object.isFrozen(layout.panes));
      const gridMultiview = viewCount > 1;
      assert.equal(layout.gridMultiview, gridMultiview);
      assert.equal(layout.cols, gridMultiview ? expectedCols : 1);
      assert.equal(layout.rows, gridMultiview ? expectedRows : 1);
      for (let viewIndex = 0; viewIndex < viewCount; viewIndex += 1) {
        if (!gridMultiview) break;
        const pane = getPresentedPane(layout, viewIds[viewIndex]);
        const cols = expectedCols;
        const rows = expectedRows;
        const viewportWidth = Math.floor((canvasWidth - presentedLeft) / cols);
        const viewportHeight = Math.floor(canvasHeight / rows);
        const col = viewIndex % cols;
        const row = Math.floor(viewIndex / cols);
        assert.equal(pane.viewportWidth, viewportWidth);
        assert.equal(pane.viewportHeight, viewportHeight);
        assert.equal(pane.viewportX, presentedLeft + col * viewportWidth);
        assert.equal(
          pane.viewportY,
          canvasHeight - (row + 1) * viewportHeight,
        );
        assert.equal(pane.cssLeft, pane.viewportX * cssWidth / canvasWidth);
        assert.equal(pane.cssWidth, viewportWidth * cssWidth / canvasWidth);
        assert.equal(pane.scissorEnabled, true);
        assert.ok(Object.isFrozen(pane));
      }
      if (!gridMultiview) {
        const pane = layout.panes[0];
        assert.equal(pane.viewportWidth, canvasWidth);
        assert.equal(pane.viewportHeight, canvasHeight);
        assert.equal(pane.scissorEnabled, false);
        assert.equal(pane.projectionCenterNdcX, leftOcclusionRatio);
      }
    }
  }

  const viewIds = ['live', 'snap_1'];
  const single = resolvePresentedLayout({
    canvasHeight,
    canvasWidth,
    cssHeight,
    cssWidth,
    focusedViewId: 'snap_1',
    leftOcclusionRatio: 0,
    mode: 'single',
    viewIds,
  });
  assert.throws(
    () => getPresentedPane(single, 'live'),
    { code: 'presented-view-absent' },
  );
  const focused = getPresentedPane(single, 'snap_1');
  assert.equal(focused.viewportWidth, canvasWidth);
  assert.equal(focused.viewportHeight, canvasHeight);
  assert.equal(focused.scissorEnabled, false);

  assert.throws(
    () => resolvePresentedLayout({
      canvasHeight,
      canvasWidth,
      cssHeight,
      cssWidth,
      focusedViewId: 'live',
      leftOcclusionRatio: 0,
      mode: 'grid',
      viewIds: ['live', 'live'],
    }),
    { code: 'presented-view-ids' },
  );
  assert.throws(
    () => resolvePresentedLayout({
      canvasHeight,
      canvasWidth,
      cssHeight,
      cssWidth,
      focusedViewId: 'missing',
      leftOcclusionRatio: 0,
      mode: 'single',
      viewIds: ['live'],
    }),
    { code: 'presented-focused-view-absent' },
  );
  assert.throws(
    () => resolvePresentedLayout({
      canvasHeight,
      canvasWidth,
      cssHeight,
      cssWidth,
      focusedViewId: 'live',
      leftOcclusionRatio: 1.5,
      mode: 'grid',
      viewIds: ['live'],
    }),
    { code: 'presented-occlusion-ratio' },
  );
});

test('presented camera selection follows the focused camera, its linked followers, and every other view takes its own', () => {
  const globalCameraState = cameraState(1, 'planar');
  const storedCameraState = cameraState(10, 'free');

  for (const options of [
    // A pane linked to the focused camera (same representation, cameras
    // linked) is drawn from the global camera.
    {
      followsFocusedCamera: true,
      globalCameraState,
      storedCameraState,
      viewId: 'snap_1',
      expected: globalCameraState,
    },
    // The focused pane itself follows the global camera.
    {
      followsFocusedCamera: true,
      globalCameraState,
      storedCameraState,
      viewId: 'live',
      expected: globalCameraState,
    },
    // Any other view -- another representation, or cameras unlinked -- is
    // drawn from its own stored camera, navigation mode included.
    {
      followsFocusedCamera: false,
      globalCameraState,
      storedCameraState,
      viewId: 'snap_1',
      expected: storedCameraState,
    },
  ]) {
    const { expected, ...selection } = options;
    const selected = selectPresentedCameraState(selection);
    assert.deepEqual(selected, expected);
    assert.notEqual(selected, expected);
    assert.notEqual(selected.orbit, expected.orbit);
    assert.notEqual(
      selected.freefly.position,
      expected.freefly.position,
    );
    selected.orbit.target[0] = -999;
    assert.notEqual(expected.orbit.target[0], -999);
  }

  assert.throws(
    () => selectPresentedCameraState({
      followsFocusedCamera: false,
      globalCameraState,
      storedCameraState: null,
      viewId: 'snap_1',
    }),
    { code: 'camera-state' },
  );
  // The selection is driven by one exact boolean, never by a truthy value.
  for (const followsFocusedCamera of [1, 'true', null, undefined]) {
    assert.throws(
      () => selectPresentedCameraState({
        followsFocusedCamera,
        globalCameraState,
        storedCameraState,
        viewId: 'snap_1',
      }),
      { code: 'exact-boolean' },
    );
  }
});

test('view fog ranges use exact live and snapshot owners without mutation', () => {
  const renderer = Object.create(HighPerfRenderer.prototype);
  renderer._positions = new Float32Array([1, 2, 3]);
  renderer._liveGeometryGeneration = 7;
  renderer._boundingSphere = {
    center: [1, 2, 3],
    radius: 2,
  };
  renderer.snapshotBuffers = new Map([
    ['shared', {
      geometryGeneration: 7,
      bounds: {
        minX: -100,
        maxX: 100,
        minY: -100,
        maxY: 100,
        minZ: -100,
        maxZ: 100,
      },
    }],
    ['snap_1', {
      geometryGeneration: 6,
      bounds: {
        minX: -1,
        maxX: 3,
        minY: 0,
        maxY: 4,
        minZ: 2,
        maxZ: 2,
      },
    }],
  ]);
  renderer.fogNear = 91;
  renderer.fogFar = 92;

  const liveRange = renderer.getViewFogRange('live', [1, 2, 8]);
  assert.deepEqual(liveRange, { fogNear: 3, fogFar: 7 });
  assert.ok(Object.isFrozen(liveRange));
  assert.equal(renderer.fogNear, 91);
  assert.equal(renderer.fogFar, 92);

  assert.deepEqual(
    renderer.getViewFogRange('shared', [1, 2, 8]),
    { fogNear: 3, fogFar: 7 },
    'shared geometry must match renderWithSnapshot live-sphere fog',
  );

  const snapshotRange = renderer.getViewFogRange(
    'snap_1',
    [1, 2, 7],
  );
  const radius = Math.sqrt(8);
  assert.ok(Math.abs(snapshotRange.fogNear - (5 - radius)) < 1e-12);
  assert.ok(Math.abs(snapshotRange.fogFar - (5 + radius)) < 1e-12);
  assert.equal(renderer.fogNear, 91);
  assert.equal(renderer.fogFar, 92);

  renderer.autoComputeFogRange([1, 2, 8]);
  assert.equal(renderer.fogNear, 3);
  assert.equal(renderer.fogFar, 7);

  renderer._boundingSphere = {
    center: [1, 2, 3],
    radius: 0,
  };
  assert.deepEqual(
    renderer.getViewFogRange('live', [1, 2, 8]),
    { fogNear: 5, fogFar: 5 },
  );
  assert.throws(
    () => renderer.getViewFogRange('missing', [0, 0, 0]),
    { code: 'render-no-such-view' },
  );
  assert.throws(
    () => renderer.getViewFogRange('live', [0, Number.NaN, 0]),
    { code: 'render-vector-finite' },
  );

  renderer.snapshotBuffers.set('invalid', {
    bounds: {
      minX: 1,
      maxX: -1,
      minY: 0,
      maxY: 0,
      minZ: 0,
      maxZ: 0,
    },
  });
  assert.throws(
    () => renderer.getViewFogRange('invalid', [0, 0, 0]),
    { code: 'render-fog-bounds' },
  );
});

test('LOD observer identity stays O(1) and changes with the spatial owner', () => {
  const renderer = Object.create(HighPerfRenderer.prototype);
  renderer._perViewState = new Map([
    ['live', { lastLodLevel: 0 }],
  ]);
  renderer.snapshotBuffers = new Map();
  renderer._lodSpatialOwnerTokens = new WeakMap();
  const firstSpatialOwner = {
    lodLevels: [{ isFullDetail: false }],
  };
  renderer.spatialIndices = new Map([[2, firstSpatialOwner]]);

  const firstToken = renderer.getCurrentLodOwnerToken('live', 2);
  assert.ok(Object.isFrozen(firstToken));
  assert.equal(
    renderer.getCurrentLodOwnerToken('live', 2),
    firstToken,
  );
  assert.equal(firstSpatialOwner._lodMembershipOwner, undefined);

  const replacementSpatialOwner = {
    lodLevels: [{ isFullDetail: false }],
  };
  renderer.spatialIndices.set(2, replacementSpatialOwner);
  const replacementToken =
    renderer.getCurrentLodOwnerToken('live', 2);
  assert.notEqual(replacementToken, firstToken);
  assert.equal(replacementSpatialOwner._lodMembershipOwner, undefined);

  replacementSpatialOwner.lodLevels[0].isFullDetail = true;
  assert.equal(
    renderer.getCurrentLodOwnerToken('live', 2),
    null,
  );
});

test('a rank-order level is published by its count: O(1), nothing built per cell', () => {
  const levels = new RankLevels(10_000_000, 2, { minX: -1, maxX: 1, minY: -1, maxY: 1, minZ: 0, maxZ: 0 });
  const membership = levels.getLodMembership(0);
  assert.ok(Object.isFrozen(membership));
  assert.equal(
    requireLodMembership(membership, { pointCount: 10_000_000, dimensionLevel: 2, owner: 'test' }),
    membership,
  );
  assert.deepEqual(
    [membership.count, membership.admissionLevels, membership.indices],
    [levels.lodLevels[0].pointCount, null, null],
  );
  assert.equal(levels.getLodMembership(0), membership, 'one stable record a level');
  assert.equal(levels.getLodMembership(levels.lodLevels.length - 1), null, 'full detail');
  assert.equal(
    Object.values(levels).some(value => ArrayBuffer.isView(value)),
    false,
    'no per-cell array is held',
  );
});

test('presented-state observers hear one change and one settling per camera motion, and only what changed', async t => {
  const harness = await viewerInNode(t);
  const { viewer } = harness;
  const heard = [];
  harness.publishCells(200, 3);
  const unsubscribe = viewer.onPresentedViewStateChanged(event => heard.push(event));
  viewer.start();
  for (let frame = 0; frame < 30 && harness.frame() > 0; frame++);
  heard.length = 0;
  // A camera turned and then left still: changing, then settled.
  const pose = viewer.getCameraState();
  pose.orbit.theta += 0.3;
  viewer.setCameraState(pose);
  for (let frame = 0; frame < 40 && harness.frame(16) > 0; frame++);
  const reasons = heard.map(event => event.reason);
  assert.deepEqual(reasons.filter(reason => reason.startsWith('camera')), ['camera-changing', 'camera-settled']);
  // Each event is a frozen record of a generation that only grows.
  for (const event of heard) {
    assert.ok(Object.isFrozen(event));
    assert.deepEqual(Object.keys(event).sort(), ['generation', 'reason', 'viewId']);
    assert.equal(event.viewId, 'live');
  }
  const generations = heard.map(event => event.generation);
  assert.deepEqual(generations, [...generations].sort((a, b) => a - b));
  assert.equal(new Set(generations).size, generations.length);

  // A publication takes the camera as it is then as its baseline: a camera
  // moved after it and before the next frame (a key typed right after H) is
  // a motion of its own, never the start the next frame takes for granted.
  heard.length = 0;
  viewer.setNavigationMode(viewer.getNavigationMode());
  const turned = viewer.getCameraState();
  turned.orbit.theta += 0.3;
  viewer.setCameraState(turned);
  for (let frame = 0; frame < 40 && harness.frame(16) > 0; frame++);
  assert.deepEqual(heard.map(event => event.reason).filter(reason => reason !== 'lod'), ['navigation', 'camera-changing', 'camera-settled']);

  // A listener that joins while the camera moves leaves the motion to settle
  // for everyone.
  heard.length = 0;
  const moving = viewer.getCameraState();
  moving.orbit.theta += 0.3;
  viewer.setCameraState(moving);
  harness.frame(16);
  const unsubscribeLate = viewer.onPresentedViewStateChanged(() => {});
  moving.orbit.theta += 0.3;
  viewer.setCameraState(moving);
  for (let frame = 0; frame < 40 && harness.frame(16) > 0; frame++);
  unsubscribeLate();
  assert.deepEqual(heard.map(event => event.reason).filter(reason => reason.startsWith('camera')), ['camera-changing', 'camera-settled']);

  // Only what changed is published: the same flags, the same quality again, nothing.
  heard.length = 0;
  viewer.setShowCentroidPoints(true, 'live');
  viewer.setShowCentroidPoints(true, 'live');
  viewer.setShowCentroidLabels(true, 'live');
  viewer.setShowCentroidLabels(true, 'live');
  viewer.setShaderQuality('light');
  viewer.setShaderQuality('light');
  assert.deepEqual(heard.map(event => event.reason), ['overlay', 'overlay', 'style']);

  // Edges on screen: the same number of them again, or a pane asked again,
  // changes none; fewer do.
  const cells = Array.from({ length: viewer.getPointCount() - 1 }, (_, cell) => cell);
  viewer.setupEdgesV2(connectivityEdgesFromPairs(cells, cells.map(cell => cell + 1), viewer.getPointCount()));
  viewer.setEdgeVisibleTarget(10);
  viewer.setShowConnectivity(true);
  heard.length = 0;
  viewer.setEdgeVisibleTarget(10);
  viewer.refreshEdgeSelectionForView('live');
  assert.deepEqual(heard, [], 'the same edges are no change');
  viewer.setEdgeVisibleTarget(5);
  assert.deepEqual(heard.map(event => event.reason), ['overlay']);
  heard.length = 0;
  viewer.updateEdgeVisibilityV2FromLod(new Uint8Array(viewer.getPointCount()).fill(1), null);
  viewer.refreshEdgeSelectionForView('live');
  assert.deepEqual(heard.map(event => event.reason), ['overlay'], 'edges selected again are');
  viewer.setShowConnectivity(false);

  // Gone once unsubscribed; unsubscribing again touches no other observer.
  const other = [];
  viewer.onPresentedViewStateChanged(event => other.push(event.reason));
  unsubscribe();
  unsubscribe();
  heard.length = 0;
  viewer.setShaderQuality('full');
  assert.deepEqual(heard, []);
  assert.deepEqual(other, ['style']);
});

test('a camera with no cells to draw still settles for its observers', async t => {
  const harness = await viewerInNode(t);
  const { viewer } = harness;
  const heard = [];
  viewer.onPresentedViewStateChanged(event => heard.push(event.reason));
  viewer.start();
  for (let frame = 0; frame < 30 && harness.frame() > 0; frame++);
  heard.length = 0;
  const pose = viewer.getCameraState();
  pose.orbit.theta += 0.3;
  viewer.setCameraState(pose);
  for (let frame = 0; frame < 40 && harness.frame(16) > 0; frame++);
  assert.deepEqual(heard.filter(reason => reason.startsWith('camera')), ['camera-changing', 'camera-settled']);
});

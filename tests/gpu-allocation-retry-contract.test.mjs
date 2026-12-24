/**
 * Memory kept only for speed (geometry of representations no view shows,
 * color stores kept for switching back) is released when, and only when, an
 * allocation is refused (`HighPerfRenderer._allocateGpu`). Nothing is evicted
 * while an allocation fits, so a switch back stays free whenever memory
 * allows; a refusal releases everything kept and tries once more.
 */
import assert from 'node:assert/strict';
import { DEFAULT_CELL_PRIORITY } from '../assets/js/data/cell-priority.js';
import test from 'node:test';

import { HighPerfRenderer } from '../assets/js/rendering/high-perf-renderer.js';
import { recordNotices } from './helpers/recorded-notices.mjs';
import { viewerInNode } from './helpers/viewer-in-node.mjs';

function fixture({ keptBytes = 0, refusals = 0 } = {}) {
  const events = [];
  let pendingRefusals = refusals;
  let pendingError = 0;
  const gl = {
    NO_ERROR: 0,
    OUT_OF_MEMORY: 0x0505,
    ARRAY_BUFFER: 0x8892,
    ARRAY_BUFFER_BINDING: 0x8894,
    TEXTURE_2D_ARRAY: 0x8c1a,
    TEXTURE_BINDING_2D_ARRAY: 0x8c1d,
    VERTEX_ARRAY_BINDING: 0x85b5,
    getError() {
      const code = pendingError;
      pendingError = 0;
      return code;
    },
    getParameter(name) {
      if (name === gl.VERTEX_ARRAY_BINDING) return 'vao';
      return name === gl.ARRAY_BUFFER_BINDING ? 'buffer' : 'texture';
    },
    bindVertexArray(vao) { events.push(['bindVertexArray', vao]); },
    bindBuffer(_target, buffer) { events.push(['bindBuffer', buffer]); },
    bindTexture(_target, texture) { events.push(['bindTexture', texture]); },
    isContextLost: () => false,
  };
  let kept = keptBytes;
  const renderer = Object.assign(Object.create(HighPerfRenderer.prototype), {
    gl,
    getRetainedGeometryBytes: () => kept,
    getKeptColorBytes: () => 0,
    evictRetainedGeometry(headroom) {
      events.push(['evict', headroom]);
      kept = 0;
      return 0;
    },
  });
  const allocate = () => {
    events.push(['allocate']);
    if (pendingRefusals > 0) {
      pendingRefusals -= 1;
      pendingError = gl.OUT_OF_MEMORY;
    }
  };
  return { renderer, events, allocate };
}

test('an allocation that fits evicts nothing', () => {
  const { renderer, events, allocate } = fixture({ keptBytes: 1_000_000 });
  renderer._allocateGpu('refused', allocate);
  assert.deepEqual(events, [['allocate']]);
});

test('a refused allocation releases everything kept, restores the binding, and tries once more', () => {
  const { renderer, events, allocate } = fixture({ keptBytes: 1_000_000, refusals: 1 });
  renderer._allocateGpu('refused', allocate);
  assert.deepEqual(events, [
    ['allocate'],
    ['evict', Infinity],
    ['bindVertexArray', 'vao'],
    ['bindBuffer', 'buffer'],
    ['bindTexture', 'texture'],
    ['allocate'],
  ]);
});

test('a refusal with nothing kept, or a second refusal, names the allocation and the code', () => {
  for (const options of [{ keptBytes: 0, refusals: 1 }, { keptBytes: 5, refusals: 2 }]) {
    const { renderer, allocate } = fixture(options);
    assert.throws(
      () => renderer._allocateGpu('the store could not be allocated', allocate),
      { code: 'gpu-allocation-refused' },
    );
  }
});

test('a failed tree build is retried once memory has been released, not before', async t => {
  recordNotices();

  const renderer = Object.assign(Object.create(HighPerfRenderer.prototype), {
    _positions: new Float32Array(30),
    currentDimensionLevel: 3,
    pointCount: 10,
    snapshotBuffers: new Map(),
  });
  let builds = 0;
  renderer._buildSpatialTreeJob = (_positions, _dimension, _priority, _onDone, onError) => {
    builds += 1;
    onError(new Error('the worker could not allocate the tree'));
  };
  const settled = [];
  renderer._requestSpatialIndex({ kind: 'live' }, ok => settled.push(ok));
  renderer._requestSpatialIndex({ kind: 'live' }, ok => settled.push(ok));
  assert.equal(builds, 1, 'no retry while nothing was released');
  renderer._noteGpuMemoryReleased();
  renderer._requestSpatialIndex({ kind: 'live' }, ok => settled.push(ok));
  assert.equal(builds, 2, 'retried after memory was released');
  assert.deepEqual(settled, [false, false, false]);
});

test('a released kept view or a released store of the live cells lets a tree build refused for memory try again', async t => {
  let builds = 0;
  const build = HighPerfRenderer.prototype._buildSpatialTreeJob;
  HighPerfRenderer.prototype._buildSpatialTreeJob = function (_positions, _dimension, _priority, _onDone, onError) {
    builds += 1;
    onError(new Error('the worker could not allocate the tree'));
    return null;
  };
  t.after(() => { HighPerfRenderer.prototype._buildSpatialTreeJob = build; });
  const harness = await viewerInNode(t);
  const { viewer } = harness;
  harness.publishCells(20_000, 3);
  const kept = harness.keepView();
  viewer.start();
  // Culling asks for the live cells' tree: its build is refused.
  viewer.setFrustumCulling(true);
  const frames = count => {
    for (let frame = 0; frame < count; frame++) {
      viewer.setPointSize(2 + (frame % 3));
      harness.frame();
    }
  };
  frames(4);
  const refused = builds;
  assert.ok(refused >= 1);
  frames(4);
  assert.equal(builds, refused, 'not again while nothing was released');
  // The person removes the kept view: its stores are released.
  viewer.removeSnapshotView(kept);
  frames(2);
  assert.equal(builds, refused + 1, 'tried again once a kept view was released');
  frames(4);
  assert.equal(builds, refused + 1);
  // Another layout of the live cells, whose tree is refused too; the first
  // layout's stores were kept for switching back, and are released.
  const { positions } = harness.publishCells(20_000, 3);
  frames(4);
  viewer.updatePositions(positions.map(value => -value), 3, 'X_other');
  viewer.setViewEmbedding('live', { dimension: 3, layoutKey: 'X_other' });
  frames(4);
  const refusedAgain = builds;
  frames(4);
  assert.equal(builds, refusedAgain);
  assert.ok(viewer.getRetainedGeometryBytes() > 0, 'the first layout is kept');
  viewer.releaseRetainedGeometry();
  frames(2);
  assert.equal(builds, refusedAgain + 1, 'tried again once the kept layout was released');
});

test('a tree build that failed while offline is tried again once the browser is online, once a failure', async t => {
  recordNotices();
  const savedNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const online = { value: false };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, get: () => ({ get onLine() { return online.value; } }) });
  t.after(() => {
    Object.defineProperty(globalThis, 'navigator', savedNavigator);
  });

  const renderer = Object.assign(Object.create(HighPerfRenderer.prototype), {
    _positions: new Float32Array(30),
    currentDimensionLevel: 3,
    pointCount: 10,
    snapshotBuffers: new Map(),
  });
  let builds = 0;
  renderer._buildSpatialTreeJob = (_positions, _dimension, _priority, _onDone, onError) => {
    builds += 1;
    // The worker's code could not be loaded (`workers/worker-failure.js`).
    onError(new Error('Background spatial index worker failed: its code could not be loaded: this browser is offline'));
  };
  renderer._requestSpatialIndex({ kind: 'live' });
  renderer._requestSpatialIndex({ kind: 'live' });
  assert.equal(builds, 1, 'offline: one failure, not one a frame');
  online.value = true;
  renderer._requestSpatialIndex({ kind: 'live' });
  assert.equal(builds, 2, 'online again: tried again');
  // Failed online: kept until memory is released, as any failure.
  renderer._requestSpatialIndex({ kind: 'live' });
  assert.equal(builds, 2);
});

test('a frame puts a bounded number of points of 3D stores in order, the rest wait for the next frame; a flat map never waits', () => {
  const moved = [];
  let frames = 0;
  const orders = new Map();
  // Each store moves 2^20 points a call (half a band): two stores fill
  // a frame's 2^21 (`STORE_ORDER_POINTS_PER_FRAME`).
  const renderer = Object.assign(Object.create(HighPerfRenderer.prototype), {
    _cellPriority: DEFAULT_CELL_PRIORITY,
    onAsyncTreeReady: () => { frames += 1; },
    _storeOrder: store => orders.get(store) ?? null,
    _advanceStoreOrder(store, _current, drawOrder, budget) {
      assert.ok(budget > 0);
      moved.push(store);
      const order = { drawOrder };
      orders.set(store, order);
      return { order, moved: 2 ** 20 };
    },
  });
  const tree = name => ({ drawOrder: name });
  const storeOf = dimension => ({ kind: 'geometry', geometry: { dimension, positions: new Float32Array(dimension) } });
  const stores = [storeOf(3), storeOf(3), storeOf(3)];
  const [a, b, c] = stores;
  renderer.beginFrame();
  const first = stores.map((store, i) => renderer._ensureStoreDrawOrder(store, tree(`order-${'abc'[i]}`)));
  assert.deepEqual(moved, [a, b]);
  assert.deepEqual(first.map(record => record?.drawOrder ?? null), ['order-a', 'order-b', null]);
  assert.equal(frames, 1, 'the store that waits asks for another frame');
  renderer.beginFrame();
  stores.forEach((store, i) => renderer._ensureStoreDrawOrder(store, tree(`order-${'abc'[i]}`)));
  assert.deepEqual(moved, [a, b, c]);
  // Its order is its picture: it is taken in the frame that draws it, whatever that frame did before.
  const flat = storeOf(2);
  renderer._ensureStoreDrawOrder(storeOf(3), tree('order-d'));
  assert.equal(renderer._ensureStoreDrawOrder(flat, null).drawOrder.pointCount, 1);
  assert.equal(frames, 1);
});

test('each frame of the viewer is one frame of the renderer\'s ordering budget, begun before any pane draws', async t => {
  const marks = [];
  for (const method of ['beginFrame', 'render', 'renderWithSnapshot']) {
    const own = HighPerfRenderer.prototype[method];
    HighPerfRenderer.prototype[method] = function (...args) {
      marks.push(method);
      return Reflect.apply(own, this, args);
    };
    t.after(() => { HighPerfRenderer.prototype[method] = own; });
  }
  const harness = await viewerInNode(t);
  const { viewer } = harness;
  harness.publishCells(2000, 3);
  harness.keepView();
  viewer.setViewLayout('grid', 'live');
  viewer.start();
  for (let frame = 0; frame < 4; frame++) {
    marks.length = 0;
    viewer.setPointSize(2 + frame);
    harness.frame();
    assert.deepEqual(marks, ['beginFrame', 'render', 'renderWithSnapshot']);
  }
});

test('an error other than OUT_OF_MEMORY is reported, never retried', () => {
  const events = [];
  let pending = 0x0502;
  const gl = {
    NO_ERROR: 0,
    OUT_OF_MEMORY: 0x0505,
    getError() { const code = pending; pending = 0; return code; },
    isContextLost: () => false,
  };
  const renderer = Object.assign(Object.create(HighPerfRenderer.prototype), {
    gl,
    getRetainedGeometryBytes: () => 1_000,
    getKeptColorBytes: () => 0,
    evictRetainedGeometry() { events.push('evict'); return 0; },
  });
  assert.throws(
    () => renderer._allocateGpu('refused', () => events.push('allocate')),
    { code: 'gpu-allocation-refused' },
  );
  assert.deepEqual(events, ['allocate']);
});

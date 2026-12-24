/**
 * The one transaction that changes what a view shows.
 *
 * A view shows one enabled representation (a layout); its dimension is that
 * layout's and is stored nowhere else. `setViewRepresentation` stages the
 * coordinates, publishes the renderer, the dimension manager and the viewer,
 * and restores all of them on failure; every view -- active or not --
 * announces a committed change with `view:representation-changed`. The public
 * entries (`setViewEmbedding`, `showDefaultRepresentation`,
 * `cycleRepresentation`) only resolve which layout and whether the view then
 * follows its dimension's default; a views state value names both, and its
 * restore hands them to the transaction as they are (`state/domains/views.js`).
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DataStateViewMethods,
} from '../assets/js/app/state/managers/view-manager.js';
import {
  createDataState,
} from '../assets/js/app/state/core/data-state.js';
import { cancellationKind, isCancellation } from '../assets/js/utils/abort.js';
import { getNotificationCenter } from '../assets/js/app/notification-center.js';
import { stillFieldText } from '../assets/js/app/unplaced-cells-notice.js';
import { VELOCITY_STILL_SPEED } from '../assets/js/rendering/overlays/velocity/velocity-shaders.js';
import { followGraphics } from '../assets/js/rendering/graphics-return.js';
import { sceneOf } from './helpers/scene.mjs';
import { staysPending } from './helpers/settles.mjs';

function createDeferred() {
  let reject;
  let resolve;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    reject = rejectPromise;
    resolve = resolvePromise;
  });
  return { promise, reject, resolve };
}

/**
 * A layout registry reduced to what the transaction reads. `layouts` maps a
 * layout key to its dimension; `enabled` lists the representations a view may
 * show and `defaults` the default of each dimension. `getPositions` and
 * `setViewLayout` report the layout's dimension so assertions read as
 * dimension generations.
 */
function createLayoutManagerStub({
  layouts = { '2d': 2, '3d': 3, tsne: 2 },
  enabled = Object.keys(layouts),
  defaults = new Map([[2, '2d'], [3, '3d']]),
  loadPositions,
  publish = () => {},
  viewLayouts = new Map(),
}) {
  const dimensionOf = layoutKey => {
    if (!Object.hasOwn(layouts, layoutKey)) {
      throw new RangeError(`Layout "${layoutKey}" is not registered.`);
    }
    return layouts[layoutKey];
  };
  return {
    viewLayouts,
    enabled,
    // What the memory model counts of a layout manager: these hold no
    // layout no view shows.
    unshownBytes: () => 0,
    trimUnshown: () => null,
    getDefaultDimension() {
      return Math.max(...defaults.keys());
    },
    getDefaultLayout(level) {
      return defaults.get(level) ?? null;
    },
    getDefaultLayoutKey() {
      return defaults.get(Math.max(...defaults.keys()));
    },
    getEnabledLayoutKeys() {
      return Object.freeze([...this.enabled]);
    },
    getEnabledLayoutsForDimension(level) {
      return this.enabled
        .filter(layoutKey => dimensionOf(layoutKey) === level)
        .map(layoutKey => ({ layoutKey, dimension: level }));
    },
    getLayout(layoutKey) {
      return { layoutKey, dimension: dimensionOf(layoutKey), label: layoutKey };
    },
    getOpeningLayout(level) {
      return defaults.get(level)
        ?? this.getEnabledLayoutsForDimension(level)[0]?.layoutKey
        ?? null;
    },
    getPositions(layoutKey) {
      return loadPositions(dimensionOf(layoutKey), layoutKey);
    },
    getViewLayout(viewId) {
      if (!viewLayouts.has(viewId)) {
        throw Object.assign(new RangeError(`Layout state is not published for view "${viewId}".`), { code: 'layout-state-unpublished' });
      }
      return viewLayouts.get(viewId);
    },
    isEnabled(layoutKey) {
      return this.enabled.includes(layoutKey);
    },
    pinLayout() {
      return () => {};
    },
    residentLayouts() {
      return [];
    },
    resolveRepresentation(ref) {
      dimensionOf(ref.key);
      return ref.key;
    },
    setViewLayout(viewId, layoutKey) {
      // The live view may show no layout (a dataset with no embedding on).
      if (layoutKey === null) {
        viewLayouts.set(viewId, null);
        return;
      }
      publish(viewId, dimensionOf(layoutKey));
      viewLayouts.set(viewId, layoutKey);
    },
  };
}

function createRuntimeViewer() {
  const calls = {
    dimensionPublications: [],
    positionPublications: [],
    vectorPublications: [],
  };
  let disposed = false;
  const viewer = {
    beginDrawOrder() {},
    async prepareDrawOrder() {},
    hasVectorFieldForLayout() {
      return false;
    },
    isDisposed() {
      return disposed;
    },
    resetVectorFieldOverlay() {},
    setCentroidLabels() {},
    setCentroids() {},
    setData() {},
    setVectorFieldData(fieldId, layoutKey, data) {
      calls.vectorPublications.push({ data, fieldId, layoutKey });
    },
    setViewEmbedding(viewId, { dimension }) {
      calls.dimensionPublications.push([viewId, dimension]);
    },
    updatePositions(positions, level) {
      calls.positionPublications.push({ level, positions });
    },
  };
  return {
    calls,
    dispose() {
      disposed = true;
    },
    viewer,
  };
}

function createDimensionManager({ deferredPositions = null } = {}) {
  const publications = [];
  const manager = createLayoutManagerStub({
    layouts: { '2d': 2, '3d': 3 },
    defaults: new Map([[2, '2d'], [3, '3d']]),
    loadPositions(level) {
      if (deferredPositions !== null && level === 3) {
        return deferredPositions.promise;
      }
      // Two cells, `level` components each.
      return Promise.resolve(new Float32Array(2 * level));
    },
    publish(viewId, level) {
      publications.push([viewId, level]);
    },
  });
  // The real registry opens on its identity's default dimension; these
  // scenes open in 2D.
  manager.getDefaultLayoutKey = () => '2d';
  manager.publications = publications;
  return manager;
}

function createDimensionState({
  positionsResult = Float32Array.from([
    -1, -1, 0,
    1, 1, 0,
  ]),
  notificationError = null,
  viewerDimensionError = null,
} = {}) {
  const calls = {
    loads: [],
    managerPublications: [],
    positionPublications: [],
    viewerPublications: [],
    notifications: [],
    orders: [],
  };
  // Positions hold exactly the published dimension's components per cell:
  // these 2D views carry x and y only.
  const livePositions = Float32Array.from([
    -0.5, -0.5,
    0.5, 0.5,
  ]);
  const snapshotPositions = Float32Array.from([
    -0.25, -0.25,
    0.25, 0.25,
  ]);
  const context = {
    id: 'live',
    followsDefault: true,
    centroidPositions: null,
    centroidColors: null,
    centroidLabels: [],
  };
  const manager = createLayoutManagerStub({
    enabled: ['2d', '3d'],
    loadPositions(level, layoutKey) {
      calls.loads.push(layoutKey);
      return positionsResult instanceof Error
        ? Promise.reject(positionsResult)
        : Promise.resolve(positionsResult);
    },
    publish(viewId, level) {
      calls.managerPublications.push([viewId, level]);
    },
    viewLayouts: new Map([
      ['live', '2d'],
      ['snapshot-1', '2d'],
    ]),
  });
  const state = Object.assign(
    Object.create(DataStateViewMethods.prototype),
    {
      activeViewId: 'live',
      centroidColors: null,
      centroidLabels: [],
      centroidPositions: null,
      dimensionManager: manager,
      getFieldForView() {
        return null;
      },
      pointCount: 2,
      positionsArray: livePositions,
      positionsDimension: 2,
      viewer: {
        beginDrawOrder(cells) {
          calls.orders.push(['begun', cells]);
        },
        async prepareDrawOrder(positions, dimensionLevel) {
          await Promise.resolve();
          calls.orders.push(['made', positions, dimensionLevel, calls.positionPublications.length]);
        },
        getViewPositions(viewId) {
          if (viewId !== 'snapshot-1') {
            throw new RangeError(`Unexpected snapshot view "${viewId}".`);
          }
          return snapshotPositions;
        },
        setViewEmbedding(viewId, { dimension: level }) {
          calls.viewerPublications.push([viewId, level]);
          if (level === 3 && viewerDimensionError !== null) {
            throw viewerDimensionError;
          }
        },
        setViewPositions(viewId, positions, dimensionLevel) {
          calls.positionPublications.push({
            dimensionLevel,
            positions,
            viewId,
          });
        },
        updatePositions(positions, dimensionLevel) {
          calls.positionPublications.push({
            dimensionLevel,
            positions,
            viewId: 'live',
          });
        },
      },
      viewContexts: new Map([['live', context]]),
      _dimensionChangeLock: null,
      emit(name, payload) {
        assert.equal(name, 'view:representation-changed');
        calls.notifications.push(payload);
        if (notificationError !== null) {
          throw notificationError;
        }
      },
    },
  );
  return { calls, context, manager, state };
}

function snapshotContext() {
  return {
    id: 'snapshot-1',
    followsDefault: true,
    centroidPositions: null,
    centroidColors: null,
    centroidLabels: [],
  };
}

test('a new DataState publishes one exact empty live view before UI bootstrap', () => {
  const state = createDataState({}, null);

  assert.equal(state.activeViewId, 'live');
  assert.equal(state.pointCount, 0);
  assert.ok(state.cellVisibilityMask instanceof Uint8Array);
  assert.equal(state.cellVisibilityMask.length, 0);
  assert.deepEqual([...state.viewContexts.keys()], ['live']);
  assert.equal(state.viewContexts.get('live').id, 'live');
  assert.equal(state.viewContexts.get('live').followsDefault, true);
  assert.equal(Object.hasOwn(state, 'activeDimensionLevel'), false);
  assert.equal(Object.hasOwn(state, 'activeEmbeddingOverride'), false);
  assert.equal(state.setActiveView('live'), 'live');
  assert.throws(
    () => state.setActiveView('missing'),
    { code: 'view-context-missing' },
  );
});

test('a view\'s dimension is derived from the representation it shows', () => {
  const { context, manager, state } = createDimensionState();

  assert.equal(state.getViewDimensionLevel('live'), 2);
  assert.equal(state.getDimensionLevel(), 2);
  for (const [viewId, code] of [
    ['', 'layout-view-id'],
    [7, 'layout-view-id'],
    [null, 'layout-view-id'],
    ['missing', 'view-unknown'],
  ]) {
    assert.throws(
      () => state.getViewDimensionLevel(viewId),
      { code },
    );
  }
  // A context is never a second owner of the dimension.
  assert.equal(Object.hasOwn(context, 'dimensionLevel'), false);
  manager.viewLayouts.set('live', '3d');
  assert.equal(state.getViewDimensionLevel('live'), 3);
  assert.equal(state.getDimensionLevel(), 3);

  // A registry reporting a dimension outside 1..3 is refused, not coerced.
  manager.getLayout = layoutKey => ({ layoutKey, dimension: 4 });
  assert.throws(
    () => state.getViewDimensionLevel('live'),
    { code: 'layout-dimension' },
  );
});

test('a live view with no layout takes its first one, and leaving the last takes it back to none', async () => {
  const first = Float32Array.from([-0.5, -0.5, 0.5, 0.5]);
  const { calls, context, manager, state } = createDimensionState({ positionsResult: first });
  // Cells open with no embedding on: no layout, no dimension, no positions.
  manager.viewLayouts.set('live', null);
  state.positionsArray = null;
  state.positionsDimension = null;
  const viewerCalls = [];
  state.viewer.updatePositions = (positions, dimensionLevel, layoutKey) => viewerCalls.push(['updatePositions', positions, dimensionLevel, layoutKey]);
  state.viewer.clearPositions = () => viewerCalls.push(['clearPositions']);
  state.clearCentroids = () => viewerCalls.push(['clearCentroids']);
  assert.equal(state.getViewDimensionLevel('live'), null);
  assert.equal(state.getDimensionLevel(), null);

  await state.setViewRepresentation('live', '2d', { followsDefault: true });
  // The viewer is told which layout these first positions belong to.
  assert.deepEqual(viewerCalls, [['updatePositions', first, 2, '2d']]);
  assert.equal(state.positionsArray, first);
  assert.equal(state.getViewDimensionLevel('live'), 2);
  assert.deepEqual(calls.notifications.at(-1), { viewId: 'live', layoutKey: '2d', dimension: 2, previousLayoutKey: null });

  viewerCalls.length = 0;
  await state.clearViewRepresentation('live');
  assert.deepEqual(viewerCalls, [['clearPositions'], ['clearCentroids']]);
  assert.equal(manager.getViewLayout('live'), null);
  assert.equal(state.positionsArray, null);
  assert.equal(state.getViewDimensionLevel('live'), null);
  assert.equal(context.followsDefault, true);
  assert.deepEqual(calls.notifications.at(-1), { viewId: 'live', layoutKey: null, dimension: null, previousLayoutKey: '2d' });
  // Only the live view can show no layout.
  await assert.rejects(state.clearViewRepresentation('snapshot-1'), { code: 'layout-none-live-only' });
});

test('a first layout that fails to publish leaves the live view with none', async () => {
  const { calls, manager, state } = createDimensionState({
    positionsResult: Float32Array.from([-0.5, -0.5, 0.5, 0.5]),
    viewerDimensionError: null,
  });
  manager.viewLayouts.set('live', null);
  state.positionsArray = null;
  state.positionsDimension = null;
  const viewerCalls = [];
  state.viewer.updatePositions = (positions, dimensionLevel, layoutKey) => viewerCalls.push(['updatePositions', dimensionLevel, layoutKey]);
  state.viewer.clearPositions = () => viewerCalls.push(['clearPositions']);
  state.viewer.setViewEmbedding = () => { throw new Error('the viewer refused the embedding'); };
  await assert.rejects(state.setViewRepresentation('live', '2d', { followsDefault: true }), /the viewer refused the embedding/);
  assert.deepEqual(viewerCalls, [['updatePositions', 2, '2d'], ['clearPositions']]);
  assert.equal(manager.getViewLayout('live'), null);
  assert.equal(state.positionsArray, null);
  assert.equal(calls.notifications.length, 0);
});

test('representation rejection is explicit and atomic before any publication', async () => {
  const loadError = new Error('coordinate load failed');
  const { calls, context, manager, state } = createDimensionState({
    positionsResult: loadError,
  });

  await assert.rejects(
    state.setViewRepresentation('live', '3d', {}),
    { code: 'representation-options' },
  );
  await assert.rejects(
    state.setViewRepresentation('live', '3d', { followsDefault: 'yes' }),
    { code: 'representation-options' },
  );
  await assert.rejects(
    state.setViewRepresentation('live', '3d', { followsDefault: true, viewId: 'live' }),
    { code: 'representation-options' },
  );
  await assert.rejects(
    state.setViewRepresentation('missing', '3d', { followsDefault: true }),
    { code: 'view-unknown' },
  );
  await assert.rejects(
    state.setViewRepresentation('live', '1d', { followsDefault: true }),
    /not registered/i,
  );
  // A registered layout the mapping does not enable is not shown.
  await assert.rejects(
    state.setViewRepresentation('live', 'tsne', { followsDefault: false }),
    { code: 'representation-not-enabled' },
  );
  await assert.rejects(
    state.showDefaultRepresentation('live', 1),
    { code: 'representation-none-enabled' },
  );
  await assert.rejects(
    state.showDefaultRepresentation('live', 4),
    { code: 'layout-dimension' },
  );
  await assert.rejects(
    state.setViewRepresentation('live', '3d', { followsDefault: true }),
    loadError,
  );

  assert.equal(manager.getViewLayout('live'), '2d');
  assert.equal(context.followsDefault, true);
  assert.equal(state.getDimensionLevel(), 2);
  assert.deepEqual(calls.loads, ['3d']);
  assert.deepEqual(calls.managerPublications, []);
  assert.deepEqual(calls.positionPublications, []);
  assert.deepEqual(calls.viewerPublications, []);
  assert.deepEqual(calls.notifications, []);
});

test('successful representation publication uses the one current viewer path, once the order its cells are drawn in is there', async () => {
  const nextPositions = Float32Array.from([
    -1, 0, 0,
    1, 0, 0,
  ]);
  const { calls, context, manager, state } = createDimensionState({
    positionsResult: nextPositions,
  });

  assert.equal(await state.showDefaultRepresentation('live', 3), '3d');

  assert.deepEqual(calls.orders, [['begun', 2], ['made', nextPositions, 3, 0]]);
  assert.equal(manager.getViewLayout('live'), '3d');
  assert.equal(state.getDimensionLevel(), 3);
  assert.equal(state.positionsDimension, 3);
  assert.equal(context.followsDefault, true);
  assert.strictEqual(state.positionsArray, nextPositions);
  assert.deepEqual(calls.loads, ['3d']);
  assert.deepEqual(calls.managerPublications, [['live', 3]]);
  assert.deepEqual(calls.positionPublications, [{
    dimensionLevel: 3,
    positions: nextPositions,
    viewId: 'live',
  }]);
  assert.deepEqual(calls.viewerPublications, [['live', 3]]);
  assert.deepEqual(calls.notifications, [
    { viewId: 'live', layoutKey: '3d', dimension: 3, previousLayoutKey: '2d' },
  ]);
});

test('whether a view follows its default is decided by the entry, never guessed', async () => {
  const { context, state } = createDimensionState({
    positionsResult: Float32Array.from([-1, 0, 0, 1, 0, 0]),
  });

  // An explicit reference is a choice the view keeps, even the default's.
  await state.setViewEmbedding('live', { key: '3d', columns: null });
  assert.equal(context.followsDefault, false);
  // Naming what the view shows changes only the intent.
  await state.setViewEmbedding('live', { key: '3d', columns: null });
  assert.equal(context.followsDefault, false);
  // A views state value records whether the view follows its default, and
  // its restore puts that back as recorded.
  await state.setViewRepresentation('live', '3d', { followsDefault: true });
  assert.equal(context.followsDefault, true);
  await state.setViewRepresentation('live', '3d', { followsDefault: false });
  assert.equal(context.followsDefault, false);
  assert.equal(state.viewFollowsDefault('live'), false);
  assert.throws(() => state.viewFollowsDefault('missing'), { code: 'view-unknown' });
});

test('a failing representation listener cannot roll back the generation it observed', async () => {
  const notificationError = new Error('representation listener failed');
  const nextPositions = Float32Array.from([
    -1, 0, 0,
    1, 0, 0,
  ]);
  const { calls, manager, state } = createDimensionState({
    notificationError,
    positionsResult: nextPositions,
  });

  await assert.rejects(
    state.setViewRepresentation('live', '3d', { followsDefault: true }),
    notificationError,
  );

  assert.equal(manager.getViewLayout('live'), '3d');
  assert.equal(state.getDimensionLevel(), 3);
  assert.strictEqual(state.positionsArray, nextPositions);
  assert.deepEqual(calls.positionPublications, [{
    dimensionLevel: 3,
    positions: nextPositions,
    viewId: 'live',
  }]);
  assert.deepEqual(calls.managerPublications, [['live', 3]]);
  assert.deepEqual(calls.viewerPublications, [['live', 3]]);
  assert.equal(calls.notifications.length, 1);
  assert.equal(state._dimensionChangeLock, null, 'the transaction lock is released');
});

test('snapshot positions publish under the requested representation, and the snapshot announces it', async () => {
  const nextPositions = Float32Array.from([
    -1, -1, -1,
    1, 1, 1,
  ]);
  const { calls, manager, state } = createDimensionState({
    positionsResult: nextPositions,
  });
  const context = snapshotContext();
  state.viewContexts.set('snapshot-1', context);

  await state.setViewRepresentation('snapshot-1', '3d', { followsDefault: false });

  assert.equal(manager.getViewLayout('snapshot-1'), '3d');
  assert.equal(state.getViewDimensionLevel('snapshot-1'), 3);
  assert.equal(context.followsDefault, false);
  assert.equal(state.getDimensionLevel(), 2, 'the active view is untouched');
  assert.deepEqual(calls.positionPublications, [{
    dimensionLevel: 3,
    positions: nextPositions,
    viewId: 'snapshot-1',
  }]);
  assert.deepEqual(calls.managerPublications, [['snapshot-1', 3]]);
  assert.deepEqual(calls.viewerPublications, [['snapshot-1', 3]]);
  assert.deepEqual(calls.notifications, [
    { viewId: 'snapshot-1', layoutKey: '3d', dimension: 3, previousLayoutKey: '2d' },
  ]);
});

test('failed snapshot representation publication restores every owner to the prior one', async () => {
  const failure = new Error('viewer dimension publication failed');
  const nextPositions = Float32Array.from([
    -1, -1, -1,
    1, 1, 1,
  ]);
  const { calls, manager, state } = createDimensionState({
    positionsResult: nextPositions,
    viewerDimensionError: failure,
  });
  const context = snapshotContext();
  state.viewContexts.set('snapshot-1', context);

  await assert.rejects(
    state.setViewRepresentation('snapshot-1', '3d', { followsDefault: false }),
    failure,
  );

  assert.equal(manager.getViewLayout('snapshot-1'), '2d');
  assert.equal(state.getViewDimensionLevel('snapshot-1'), 2);
  assert.equal(context.followsDefault, true, 'the intent rolls back with the layout');
  assert.deepEqual(
    calls.positionPublications.map(
      ({ dimensionLevel, viewId }) => ({ dimensionLevel, viewId }),
    ),
    [
      { dimensionLevel: 3, viewId: 'snapshot-1' },
      { dimensionLevel: 2, viewId: 'snapshot-1' },
    ],
  );
  assert.deepEqual(calls.managerPublications, [
    ['snapshot-1', 3],
    ['snapshot-1', 2],
  ]);
  assert.deepEqual(calls.viewerPublications, [
    ['snapshot-1', 3],
    ['snapshot-1', 2],
  ]);
  assert.deepEqual(calls.notifications, []);
});

test('real DataState rejects deferred coordinates after dataset-owner replacement', async () => {
  const runtime = createRuntimeViewer();
  const deferredPositions = createDeferred();
  const priorManager = createDimensionManager({ deferredPositions });
  const state = createDataState({
    viewer: runtime.viewer,
    labelLayer: null,
  });
  state.setDimensionManager(priorManager);
  const priorPositions = Float32Array.from([
    -1, -1,
    1, 1,
  ]);
  state.initScene(sceneOf(state, priorPositions), { fields: [] });

  const representationChange = state.showDefaultRepresentation('live', 3);
  const replacementManager = createDimensionManager();
  const replacementPositions = Float32Array.from([
    -0.25, -0.25,
    0.25, 0.25,
  ]);
  state.setDimensionManager(replacementManager);
  state.initScene(sceneOf(state, replacementPositions), { fields: [] });

  deferredPositions.resolve(Float32Array.from([
    -2, -2, -2,
    2, 2, 2,
  ]));
  await assert.rejects(
    representationChange,
    error => cancellationKind(error) === 'superseded',
  );
  assert.strictEqual(state.dimensionManager, replacementManager);
  assert.strictEqual(state.positionsArray, replacementPositions);
  assert.equal(state.pointCount, 2);
  assert.deepEqual(runtime.calls.positionPublications, []);
  assert.deepEqual(runtime.calls.dimensionPublications, []);
  assert.equal(
    priorManager.publications.some(
      ([viewId, level]) => viewId === 'live' && level === 3
    ),
    false,
  );
});

test('real DataState rejects deferred coordinates after terminal viewer disposal', async () => {
  const runtime = createRuntimeViewer();
  const deferredPositions = createDeferred();
  const manager = createDimensionManager({ deferredPositions });
  const state = createDataState({
    viewer: runtime.viewer,
    labelLayer: null,
  });
  state.setDimensionManager(manager);
  state.initScene(sceneOf(state, new Float32Array(4)), { fields: [] });

  const representationChange = state.showDefaultRepresentation('live', 3);
  runtime.dispose();
  deferredPositions.resolve(new Float32Array(6));

  await assert.rejects(
    representationChange,
    error => cancellationKind(error) === 'superseded',
  );
  assert.deepEqual(runtime.calls.positionPublications, []);
  assert.deepEqual(runtime.calls.dimensionPublications, []);
  assert.equal(state.getViewDimensionLevel('live'), 2);
});

test('coordinates and vectors read as the graphics are reset are shown once they are back', async t => {
  const context = { lost: false };
  const graphics = followGraphics(() => context.lost);
  t.after(() => graphics.end());
  const runtime = createRuntimeViewer();
  for (const name of ['updatePositions', 'setViewEmbedding', 'setVectorFieldData']) {
    const own = runtime.viewer[name];
    runtime.viewer[name] = (...args) => {
      if (context.lost) throw new Error(`${name} is refused while the graphics are away.`);
      return own(...args);
    };
  }
  const deferredPositions = createDeferred();
  const deferredField = createDeferred();
  const state = createDataState({ viewer: runtime.viewer, labelLayer: null });
  state.setDimensionManager(createDimensionManager({ deferredPositions }));
  state.initScene(sceneOf(state, new Float32Array(4)), { fields: [] });
  state.setVectorFieldManager({
    getAvailableFields: () => [{ id: 'velocity', label: 'Velocity' }],
    getDefaultFieldId: () => 'velocity',
    hasAny: () => true,
    hasField: fieldId => fieldId === 'velocity',
    hasFieldLayout: (fieldId, layoutKey) => layoutKey === '2d',
    loadField: () => deferredField.promise,
    dispose() {},
  });
  const reads = Promise.all([
    state.ensureVectorField('velocity', '2d', { silent: true }),
    state.showDefaultRepresentation('live', 3),
  ]);
  context.lost = true;
  deferredField.resolve({ vectors: new Float32Array(4), components: 2, cellCount: 2, maxMagnitude: 1, unplacedCount: 0, unplacedNames: [] });
  deferredPositions.resolve(new Float32Array(6));
  await staysPending(reads);
  context.lost = false;
  graphics.back();
  await reads;
  assert.equal(runtime.calls.vectorPublications.length, 1);
  assert.equal(state.getViewDimensionLevel('live'), 3);
});

test('real DataState rejects deferred vectors after manager and dataset replacement', async () => {
  const runtime = createRuntimeViewer();
  const dimensionManager = createDimensionManager();
  const state = createDataState({
    viewer: runtime.viewer,
    labelLayer: null,
  });
  state.setDimensionManager(dimensionManager);
  state.initScene(sceneOf(state, new Float32Array(4)), { fields: [] });

  const deferredField = createDeferred();
  const disposed = [];
  const priorVectorManager = {
    getAvailableFields() {
      return [{
        id: 'velocity',
        label: 'Velocity',
      }];
    },
    getDefaultFieldId() {
      return 'velocity';
    },
    hasAny() {
      return true;
    },
    hasField(fieldId) {
      return fieldId === 'velocity';
    },
    hasFieldLayout(fieldId, layoutKey) {
      return fieldId === 'velocity' && layoutKey === '2d';
    },
    loadField() {
      return deferredField.promise;
    },
    dispose() {
      disposed.push('prior');
    },
  };
  const replacementVectorManager = {
    ...priorVectorManager,
    loadField() {
      throw new Error('Replacement vector manager was not requested.');
    },
  };
  state.setVectorFieldManager(priorVectorManager);
  // A field is loaded for one representation, named by its layout.
  const vectorLoad = state.ensureVectorField(
    'velocity',
    '2d',
    { silent: true },
  );

  state.initScene(sceneOf(state, new Float32Array(4)), { fields: [] });
  state.setVectorFieldManager(replacementVectorManager);
  deferredField.resolve(Float32Array.from([
    1, 0,
    0, 1,
  ]));

  await assert.rejects(
    vectorLoad,
    error => cancellationKind(error) === 'superseded',
  );
  assert.strictEqual(
    state.getVectorFieldManager(),
    replacementVectorManager,
  );
  assert.deepEqual(disposed, ['prior'], 'the replaced manager is retired');
  assert.deepEqual(runtime.calls.vectorPublications, []);
});

test('a vector field is refused for a representation it is not bound to', async () => {
  const runtime = createRuntimeViewer();
  const state = createDataState({ viewer: runtime.viewer, labelLayer: null });
  state.setDimensionManager(createDimensionManager());
  state.initScene(sceneOf(state, new Float32Array(4)), { fields: [] });
  state.setVectorFieldManager({
    getAvailableFields: () => [{
      id: 'velocity',
      label: 'Velocity',
    }],
    getDefaultFieldId: () => 'velocity',
    hasAny: () => true,
    hasField: fieldId => fieldId === 'velocity',
    hasFieldLayout: (fieldId, layoutKey) => layoutKey === '2d',
    loadField() {
      throw new Error('An unbound representation must not load.');
    },
    dispose() {},
  });
  await assert.rejects(
    state.ensureVectorField('velocity', '3d', { silent: true }),
    { code: 'vector-field-unbound' },
  );
  await assert.rejects(
    state.ensureVectorField('velocity', 'missing', { silent: true }),
    /not registered/,
  );
  assert.deepEqual(runtime.calls.vectorPublications, []);
});

/**
 * A field whose every vector is zero does not turn on silently and draw
 * nothing, since the read knows its longest vector. A field that cannot be
 * read says its failure once (the loading notice fails with it, and the
 * overlay's caller does not say it again).
 */
function vectorNoticeScene(t, loadField) {
  const said = [];
  const center = getNotificationCenter();
  const saved = {};
  for (const method of ['loading', 'complete', 'info', 'fail', 'dismiss']) {
    saved[method] = center[method];
    center[method] = (first, second) => {
      said.push([method, typeof second === 'string' ? second : first]);
      return `notice-${said.length}`;
    };
  }
  t.after(() => Object.assign(center, saved));
  const runtime = createRuntimeViewer();
  const state = createDataState({ viewer: runtime.viewer, labelLayer: null });
  state.setDimensionManager(createDimensionManager());
  state.initScene(sceneOf(state, new Float32Array(4)), { fields: [] });
  state.setVectorFieldManager({
    getAvailableFields: () => [{ id: 'velocity', label: 'velocity' }],
    getDefaultFieldId: () => 'velocity',
    hasAny: () => true,
    hasField: fieldId => fieldId === 'velocity',
    hasFieldLayout: (fieldId, layoutKey) => layoutKey === '2d',
    loadField,
    dispose() {},
  });
  return { state, said, runtime };
}

const vectorPayload = maxMagnitude => ({
  vectors: new Float32Array(4), components: 2, cellCount: 2, maxMagnitude, unplacedCount: 0, unplacedNames: [],
});

test('a field with no motion at all says so when it is read', async t => {
  const { state, said, runtime } = vectorNoticeScene(t, async () => vectorPayload(0));
  assert.equal(await state.ensureVectorField('velocity', '2d', { silent: false }), true);
  assert.equal(runtime.calls.vectorPublications.length, 1);
  assert.deepEqual(said.filter(([method]) => method === 'info').map(([, text]) => text), [
    'No particle moves in velocity on 2d · 2D: every vector is zero.',
  ]);
  assert.equal(
    stillFieldText({ label: 'velocity', embedding: 'UMAP · 2D', longest: 3.2e-6 }),
    'No particle moves in velocity on UMAP · 2D: every vector is too short to draw (the longest is 3.2e-6).',
  );
});

test('a moving field says nothing beyond its read', async t => {
  const { state, said } = vectorNoticeScene(t, async () => vectorPayload(VELOCITY_STILL_SPEED * 10));
  await state.ensureVectorField('velocity', '2d', { silent: false });
  assert.deepEqual(said.map(([method]) => method), ['loading', 'complete']);
});

test('vectors of a modality of some cells say the others are not among its cells', async t => {
  const { state, said } = vectorNoticeScene(t, async () => ({
    ...vectorPayload(VELOCITY_STILL_SPEED * 10), unplacedCount: 1, unplacedNames: ['b'],
  }));
  const layout = state.dimensionManager.getLayout('2d');
  state.dimensionManager.getLayout = () => ({ ...layout, provenance: { slot: 'obsm', key: 'sketch:X_umap', columns: [0, 1] } });
  state.getMappingCandidates = () => ({ n_obs: 2, modalities: [{ name: 'RNA', n_cells: 2 }, { name: 'sketch', n_cells: 1 }] });
  await state.ensureVectorField('velocity', '2d', { silent: false });
  const [[, text]] = said.filter(([method]) => method === 'info');
  assert.ok(text.includes('(not among the cells of sketch)'), text);
});

test('a field that cannot be read leaves saying so to its caller, once', async t => {
  const failure = new RangeError("Vector field 'velocity_umap' cannot be drawn: every cell's vector is missing (NaN or infinite).");
  const { state, said } = vectorNoticeScene(t, async () => { throw failure; });
  await assert.rejects(state.ensureVectorField('velocity', '2d', { silent: false }), failure);
  assert.deepEqual(said.map(([method]) => method), ['loading', 'dismiss']);
});

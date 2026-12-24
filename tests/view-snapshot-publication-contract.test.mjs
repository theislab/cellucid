import assert from 'node:assert/strict';
import test from 'node:test';

import { viewContextCoreMethods } from
  '../assets/js/app/state/managers/view-context-core.js';
import { writableColors } from
  '../assets/js/app/state/managers/per-cell-array-ownership.js';
import {
  clearPublishedSnapshotViews,
  publishSnapshotView,
  retireSnapshotView,
} from '../assets/js/app/view-snapshot-publication.js';
import { createViewsDomain } from '../assets/js/app/state/domains/views.js';
import { assertSnapshotConfig } from '../assets/js/rendering/viewer/viewer-contracts.js';
import { createCameraDomain } from '../assets/js/app/state/domains/camera.js';
import { DEFAULT_TISSUE_SETTINGS } from '../assets/js/data/tissue.js';

// Layouts are embedding ids, every one enabled, none named by an obsm array
// (a views value names each as `{layout}`). X_tsne is a second 2D embedding a
// view shows when it is chosen for it.
const LAYOUT_DIMENSIONS = Object.freeze({ X_tsne: 2, X_umap: 2, X_umap_3d: 3 });
const TSNE = Object.freeze({ layout: 'X_tsne' });
const UMAP = Object.freeze({ layout: 'X_umap' });
const UMAP_3D = Object.freeze({ layout: 'X_umap_3d' });

function createOwners() {
  const dimensionManager = {
    dimensions: new Map([['live', 2]]),
    layouts: new Map([['live', 'X_umap']]),
    copyViewLayout(sourceViewId, targetViewId) {
      if (!this.dimensions.has(sourceViewId)) {
        throw new RangeError(`Unknown dimension source "${sourceViewId}".`);
      }
      this.dimensions.set(
        targetViewId,
        this.dimensions.get(sourceViewId)
      );
      this.layouts.set(targetViewId, this.layouts.get(sourceViewId));
    },
    getViewDimension(viewId) {
      if (!this.dimensions.has(viewId)) {
        throw new RangeError(`Unknown view dimension "${viewId}".`);
      }
      return this.dimensions.get(viewId);
    },
    getViewLayout(viewId) {
      this.getViewDimension(viewId);
      return this.layouts.get(viewId);
    },
    removeView(viewId) {
      this.dimensions.delete(viewId);
      this.layouts.delete(viewId);
    },
  };
  const state = Object.assign(
    Object.create(viewContextCoreMethods),
    {
      activeViewId: 'live',
      dimensionManager,
      pointCount: 2,
      viewContexts: new Map([[
        'live',
        {
          id: 'live',
          obsData: null,
          varData: null,
          activeFieldIndex: -1,
          activeVarFieldIndex: -1,
          activeFieldSource: null,
          followsDefault: true,
          colorsArray: Uint8Array.from([
            1, 2, 3, 255,
            4, 5, 6, 255,
          ]),
          categoryTransparency: Uint8Array.from([1, 1]),
          cellVisibilityMask: Uint8Array.from([1, 1]),
          centroidPositions: new Float32Array(),
          centroidColors: new Uint8Array(),
          centroidLabels: [],
          filteredCount: { shown: 2, total: 2 },
        },
      ]]),
      getDimensionManager() {
        return this.dimensionManager;
      },
      getViewDimensionLevel(viewId) {
        if (!this.dimensionManager.dimensions.has(viewId)) {
          throw new RangeError(`Unknown view dimension "${viewId}".`);
        }
        return this.dimensionManager.dimensions.get(viewId);
      },
      getViewLayoutKey(viewId) {
        return this.dimensionManager.getViewLayout(viewId);
      },
      getTissueSettings: () => DEFAULT_TISSUE_SETTINGS,
      async setTissueSettings() {},
      emitted: [],
      emit(...told) { this.emitted.push(told); },
      setActiveView(viewId) {
        if (!this.viewContexts.has(viewId)) {
          throw new RangeError(`Unknown state view "${viewId}".`);
        }
        this.activeViewId = viewId;
        return viewId;
      },
    },
  );

  let nextId = 1;
  const snapshots = [];
  const viewerDimensions = new Map([['live', 2]]);
  const viewerLayouts = new Map([['live', 'X_umap']]);
  const viewer = {
    clearSnapshotViews() {
      snapshots.splice(0);
      for (const viewId of [...viewerDimensions.keys()]) {
        if (viewId !== 'live') {
          viewerDimensions.delete(viewId);
          viewerLayouts.delete(viewId);
        }
      }
    },
    createSnapshotView(config) {
      const id = `snap_${nextId}`;
      nextId += 1;
      snapshots.push({ id, label: config.label });
      viewerDimensions.set(id, config.dimensionLevel);
      // A kept view starts on its source view's layout.
      viewerLayouts.set(id, viewerLayouts.get(config.sourceViewId));
      return { id, label: config.label };
    },
    getSnapshotViews() {
      return snapshots.map(snapshot => ({ ...snapshot }));
    },
    getViewDimension(viewId) {
      if (!viewerDimensions.has(viewId)) {
        throw new RangeError(`Unknown viewer dimension "${viewId}".`);
      }
      return viewerDimensions.get(viewId);
    },
    getViewLayoutKey(viewId) {
      this.getViewDimension(viewId);
      return viewerLayouts.get(viewId);
    },
    removeSnapshotView(viewId) {
      const index = snapshots.findIndex(snapshot => snapshot.id === viewId);
      if (index < 0) {
        throw new RangeError(`Unknown viewer snapshot "${viewId}".`);
      }
      snapshots.splice(index, 1);
      viewerDimensions.delete(viewId);
      viewerLayouts.delete(viewId);
    },
    setViewEmbedding(viewId, { dimension, layoutKey }) {
      if (!viewerDimensions.has(viewId)) {
        throw new RangeError(`Unknown viewer dimension "${viewId}".`);
      }
      viewerDimensions.set(viewId, dimension);
      viewerLayouts.set(viewId, layoutKey);
    },
  };
  return { dimensionManager, snapshots, state, viewer };
}

function createConfig(overrides = {}) {
  return {
    cameraState: { navigationMode: 'orbit' },
    centroidColors: Uint8Array.from([10, 20, 30, 255]),
    centroidPositions: Float32Array.from([0.25, -0.5, 0]),
    colors: Uint8Array.from([
      10, 11, 12, 255,
      20, 21, 22, 255,
    ]),
    dimensionLevel: 2,
    fieldKey: null,
    fieldKind: null,
    label: 'Exact snapshot',
    sourceViewId: 'live',
    transparency: Uint8Array.from([0, 1]),
    ...overrides,
  };
}

function cameraState(radius = 3) {
  return {
    navigationMode: 'orbit',
    orbit: {
      radius,
      targetRadius: radius,
      theta: 0.25,
      phi: 1,
      target: [0, 0, 0],
    },
    freefly: {
      position: [0, 0, radius],
      yaw: 0,
      pitch: 0,
    },
  };
}

function createRestoreOwners() {
  const owners = createOwners();
  const { state, viewer } = owners;
  const publishedConfigs = [];
  const embeddingSwitches = [];
  let camerasLocked = false;
  let activeCamera = cameraState();
  const viewCameras = new Map([['live', cameraState()]]);
  const centroidFlags = new Map();
  let layout = {
    mode: 'single',
    activeId: 'live',
    liveViewHidden: false,
  };
  const clearSnapshotViews = viewer.clearSnapshotViews;
  const createSnapshotView = viewer.createSnapshotView;
  const removeSnapshotView = viewer.removeSnapshotView;
  viewer.clearSnapshotViews = () => {
    clearSnapshotViews();
    for (const viewId of [...viewCameras.keys()]) {
      if (viewId !== 'live') viewCameras.delete(viewId);
    }
  };
  viewer.createSnapshotView = config => {
    publishedConfigs.push(config);
    const created = createSnapshotView(config);
    viewCameras.set(created.id, structuredClone(config.cameraState));
    return created;
  };
  viewer.removeSnapshotView = viewId => {
    removeSnapshotView(viewId);
    viewCameras.delete(viewId);
  };
  Object.assign(viewer, {
    getCamerasLocked() {
      return camerasLocked;
    },
    getCentroidFlags(viewId) {
      return { points: false, labels: false, ...centroidFlags.get(viewId) };
    },
    getFocusedViewId() {
      return layout.activeId;
    },
    getViewLayout() {
      return { ...layout };
    },
    setNavigationMode() {},
    getViewCameraState(viewId) {
      const camera = viewCameras.get(viewId);
      if (camera === undefined) {
        throw new RangeError(`Unknown view camera "${viewId}".`);
      }
      return structuredClone(camera);
    },
    setCameraState(camera) {
      activeCamera = structuredClone(camera);
    },
    setCamerasLocked(value) {
      camerasLocked = value;
    },
    setLiveViewHidden(value) {
      layout.liveViewHidden = value;
    },
    getLiveViewHidden() {
      return layout.liveViewHidden;
    },
    getViewName: () => null,
    setViewCameraState(viewId, camera) {
      viewCameras.set(viewId, structuredClone(camera));
    },
    setViewLayout(mode, activeId) {
      layout = { ...layout, mode, activeId };
    },
    setShowCentroidPoints(show, viewId) {
      centroidFlags.set(viewId, { ...centroidFlags.get(viewId), points: show });
    },
    setShowCentroidLabels(show, viewId) {
      centroidFlags.set(viewId, { ...centroidFlags.get(viewId), labels: show });
    },
  });

  const colors = Uint8Array.from([
    21, 22, 23, 255,
    31, 32, 33, 255,
  ]);
  const transparency = Uint8Array.from([0, 1]);
  const centroids = Float32Array.from([0.5, -0.25, 0]);
  const centroidColors = Uint8Array.from([50, 60, 70, 255]);
  // The dimension manager as the views domain reads it: the layout each
  // view shows, and each layout's record.
  Object.defineProperty(owners.dimensionManager, 'viewLayouts', {
    get() {
      return this.layouts;
    },
  });
  owners.dimensionManager.getLayout = layoutKey => {
    const dimension = LAYOUT_DIMENSIONS[layoutKey];
    if (dimension === undefined) {
      throw new RangeError(`Layout "${layoutKey}" is not registered.`);
    }
    return { layoutKey, dimension, provenance: null };
  };
  Object.assign(state, {
    clearActiveField() {},
    getActiveViewId() {
      return this.activeViewId;
    },
    getFields() {
      return [];
    },
    getSnapshotPayload() {
      return {
        centroidColors,
        centroidPositions: centroids,
        colors,
        dimensionLevel:
          this.dimensionManager.getViewDimension('live'),
        fieldKey: null,
        fieldKind: null,
        filtersText: [],
        label: 'All cells',
        transparency,
      };
    },
    getVarFields() {
      return [];
    },
    getViewEmbeddingRef(viewId) {
      return { key: this.dimensionManager.getViewLayout(viewId), columns: null };
    },
    viewFollowsDefault(viewId) {
      const context = this.viewContexts.get(viewId);
      if (context === undefined) {
        throw new RangeError(`Unknown state view "${viewId}".`);
      }
      return context.followsDefault === true;
    },
    // The one representation transaction of any view: a layout, whose
    // dimension is its own.
    async setViewRepresentation(viewId, layoutKey, { followsDefault }) {
      const dimension = LAYOUT_DIMENSIONS[layoutKey];
      if (dimension === undefined) {
        throw new RangeError(`Layout "${layoutKey}" is not registered.`);
      }
      embeddingSwitches.push({ viewId, layoutKey, followsDefault });
      this.viewContexts.get(viewId).followsDefault = followsDefault;
      this.dimensionManager.dimensions.set(viewId, dimension);
      this.dimensionManager.layouts.set(viewId, layoutKey);
      viewer.setViewEmbedding(viewId, { dimension, layoutKey });
      viewer.setViewCameraState(viewId, cameraState(10 + dimension));
    },
  });

  return {
    ...owners,
    embeddingSwitches,
    activeCamera: () => structuredClone(activeCamera),
    centroidFlags,
    layout: () => ({ ...layout }),
    publishedConfigs,
    viewCamera: viewId =>
      structuredClone(viewCameras.get(viewId)),
  };
}

/**
 * The views and camera domains over the restore owners (`state/domains/`),
 * on a page with no layout picker to show the layout in.
 */
function viewDomainsOf(t, { state, viewer }) {
  const previous = {
    document: globalThis.document,
    HTMLSelectElement: globalThis.HTMLSelectElement,
  };
  globalThis.document = { getElementById: () => null };
  globalThis.HTMLSelectElement = class HTMLSelectElement {};
  t.after(() => {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  });
  return {
    views: createViewsDomain({ state, viewer, refreshUi() {} }),
    camera: createCameraDomain({ viewer, refreshUi() {} }),
  };
}

/** A view of a views value: what it shows, and its centroid toggles. */
function viewRecord(embedding, overrides = {}) {
  return {
    embedding,
    followsDefault: embedding.layout !== 'X_tsne',
    centroids: { points: false, labels: false },
    ...overrides,
  };
}

/** A views value: the live view and kept views, every view shown, one focused. */
function viewsValue(views, focus = 1) {
  return { layout: 'grid', focus, liveHidden: false, camerasLinked: false, views, tissue: DEFAULT_TISSUE_SETTINGS };
}

test('snapshot publication installs exact renderer attributes in every owner', () => {
  const { dimensionManager, state, viewer } = createOwners();
  const config = createConfig();
  const created = publishSnapshotView({ state, viewer, config });
  const context = state.viewContexts.get(created.id);

  assert.deepEqual(viewer.getSnapshotViews(), [{
    id: created.id,
    label: config.label,
  }]);
  assert.equal(dimensionManager.dimensions.get(created.id), 2);
  // The kept view adopts the published point arrays instead of copying them:
  // colors are the array the viewer keeps, transparency is the source view's.
  assert.strictEqual(context.colorsArray, config.colors);
  assert.strictEqual(context.categoryTransparency, config.transparency);
  assert.deepEqual(
    Array.from(context.cellVisibilityMask),
    [1, 1],
    'combined transparency must not replace the independent filter mask',
  );
  assert.deepEqual(context.filteredCount, { shown: 1, total: 2 });
  assert.deepEqual(
    Array.from(context.centroidPositions),
    Array.from(config.centroidPositions),
  );
  assert.deepEqual(context.centroidLabels, []);

  // Centroids are written in place, so they are the context's own copy.
  config.centroidPositions.fill(99);
  assert.deepEqual(Array.from(context.centroidPositions), [0.25, -0.5, 0]);

  // A snapshot's colors are frozen once published: the state writes a recolor
  // of that view into a new array, and the published one never changes.
  state.activeViewId = created.id;
  state.colorsArray = context.colorsArray;
  const writable = writableColors(state);
  assert.notStrictEqual(writable, config.colors);
  assert.deepEqual(Array.from(writable), Array.from(config.colors));
  writable.fill(99);
  assert.deepEqual(Array.from(config.colors), [
    10, 11, 12, 255,
    20, 21, 22, 255,
  ]);
  state.activeViewId = 'live';

  assert.deepEqual(
    retireSnapshotView({
      state,
      viewer,
      snapshotId: created.id,
    }),
    [],
  );
  assert.equal(state.viewContexts.has(created.id), false);
  assert.equal(dimensionManager.dimensions.has(created.id), false);
});

test('snapshot publication rolls back renderer, state, and dimension owners', () => {
  const { dimensionManager, snapshots, state, viewer } = createOwners();
  const failure = new Error('synthetic state attribute publication failure');
  state.applySnapshotConfigToView = () => {
    throw failure;
  };

  assert.throws(
    () => publishSnapshotView({
      state,
      viewer,
      config: createConfig(),
    }),
    error => error === failure,
  );
  assert.deepEqual(snapshots, []);
  assert.deepEqual([...state.viewContexts.keys()], ['live']);
  assert.deepEqual([...dimensionManager.dimensions.keys()], ['live']);
});

test('snapshot publication rejects a silent dimension-owner no-op', () => {
  const { dimensionManager, snapshots, state, viewer } = createOwners();
  dimensionManager.copyViewLayout = () => {};

  assert.throws(
    () => publishSnapshotView({
      state,
      viewer,
      config: createConfig(),
    }),
    /dimension/i,
  );
  assert.deepEqual(snapshots, []);
  assert.deepEqual([...state.viewContexts.keys()], ['live']);
  assert.deepEqual([...dimensionManager.dimensions.keys()], ['live']);
});

test('a kept view adopts its source layout, and owners that disagree on it roll back', () => {
  const { dimensionManager, snapshots, state, viewer } = createOwners();
  // The live view shows the second 2D embedding in every owner.
  dimensionManager.layouts.set('live', 'X_tsne');
  viewer.setViewEmbedding('live', { dimension: 2, layoutKey: 'X_tsne' });
  const created = publishSnapshotView({
    state,
    viewer,
    config: createConfig(),
  });
  assert.equal(dimensionManager.getViewLayout(created.id), 'X_tsne');
  assert.equal(viewer.getViewLayoutKey(created.id), 'X_tsne');

  // Same dimension, different layout: a dimension check alone would pass.
  viewer.setViewEmbedding('live', { dimension: 2, layoutKey: 'X_umap' });
  assert.throws(
    () => publishSnapshotView({
      state,
      viewer,
      config: createConfig({ label: 'Disagreeing' }),
    }),
    { code: 'view-keep-layout-differs' },
  );
  assert.deepEqual(snapshots.map(snapshot => snapshot.id), [created.id]);
  assert.deepEqual([...state.viewContexts.keys()], ['live', created.id]);
  assert.deepEqual([...dimensionManager.dimensions.keys()], ['live', created.id]);
});

test('partial viewer clearing reconciles only identities actually retired', () => {
  const { dimensionManager, snapshots, state, viewer } = createOwners();
  const first = publishSnapshotView({
    state,
    viewer,
    config: createConfig({ label: 'First' }),
  });
  const second = publishSnapshotView({
    state,
    viewer,
    config: createConfig({ label: 'Second' }),
  });
  const failure = new Error('synthetic partial viewer clear failure');
  viewer.clearSnapshotViews = () => {
    snapshots.splice(0, 1);
    throw failure;
  };

  assert.throws(
    () => clearPublishedSnapshotViews({ state, viewer }),
    error => error === failure,
  );
  assert.equal(state.viewContexts.has(first.id), false);
  assert.equal(dimensionManager.dimensions.has(first.id), false);
  assert.equal(state.viewContexts.has(second.id), true);
  assert.equal(dimensionManager.dimensions.has(second.id), true);
  assert.deepEqual(viewer.getSnapshotViews(), [{
    id: second.id,
    label: 'Second',
  }]);
});

test('throwing viewer retirement still reconciles an identity already detached', () => {
  const { dimensionManager, snapshots, state, viewer } = createOwners();
  const created = publishSnapshotView({
    state,
    viewer,
    config: createConfig(),
  });
  const failure = new Error('synthetic post-detachment retirement failure');
  viewer.removeSnapshotView = viewId => {
    const index = snapshots.findIndex(snapshot => snapshot.id === viewId);
    assert.notEqual(index, -1);
    snapshots.splice(index, 1);
    throw failure;
  };

  assert.throws(
    () => retireSnapshotView({
      state,
      viewer,
      snapshotId: created.id,
    }),
    error => error === failure,
  );
  assert.deepEqual(snapshots, []);
  assert.equal(state.viewContexts.has(created.id), false);
  assert.equal(dimensionManager.dimensions.has(created.id), false);
  assert.deepEqual(state.emitted, [['view:removed', { viewId: created.id }]]);
});

for (const failureMode of ['before detach', 'after detach']) {
  test(`dimension-owner ${failureMode} failure cannot block context retirement`, () => {
    const { dimensionManager, state, viewer } = createOwners();
    const created = publishSnapshotView({
      state,
      viewer,
      config: createConfig(),
    });
    const failure = new Error(
      `synthetic dimension ${failureMode} failure`
    );
    const removeDimension =
      dimensionManager.removeView.bind(dimensionManager);
    let rejected = false;
    dimensionManager.removeView = viewId => {
      if (!rejected) {
        rejected = true;
        if (failureMode === 'after detach') {
          removeDimension(viewId);
        }
        throw failure;
      }
      removeDimension(viewId);
    };

    assert.throws(
      () => retireSnapshotView({
        state,
        viewer,
        snapshotId: created.id,
      }),
      error => (
        error instanceof AggregateError &&
        error.errors.includes(failure)
      ),
    );
    assert.deepEqual(viewer.getSnapshotViews(), []);
    assert.equal(state.viewContexts.has(created.id), false);
    assert.equal(dimensionManager.dimensions.has(created.id), false);
  });
}

test('unknown post-clear inventory preserves state owners and both failures', () => {
  const { dimensionManager, state, viewer } = createOwners();
  const first = publishSnapshotView({
    state,
    viewer,
    config: createConfig({ label: 'First' }),
  });
  const second = publishSnapshotView({
    state,
    viewer,
    config: createConfig({ label: 'Second' }),
  });
  const clearingFailure = new Error('synthetic viewer clear failure');
  const inventoryFailure = new Error('synthetic post-clear inventory failure');
  let inventoryReads = 0;
  const getSnapshotViews = viewer.getSnapshotViews;
  viewer.clearSnapshotViews = () => {
    throw clearingFailure;
  };
  viewer.getSnapshotViews = () => {
    inventoryReads++;
    if (inventoryReads === 1) return getSnapshotViews();
    throw inventoryFailure;
  };

  assert.throws(
    () => clearPublishedSnapshotViews({ state, viewer }),
    error => (
      error instanceof AggregateError &&
      error.errors[0] === clearingFailure &&
      error.errors[1] === inventoryFailure
    ),
  );
  assert.equal(state.viewContexts.has(first.id), true);
  assert.equal(state.viewContexts.has(second.id), true);
  assert.equal(dimensionManager.dimensions.has(first.id), true);
  assert.equal(dimensionManager.dimensions.has(second.id), true);
});

test('complete snapshot clearing retires contexts and dimension mappings', () => {
  const { dimensionManager, state, viewer } = createOwners();
  publishSnapshotView({
    state,
    viewer,
    config: createConfig({ label: 'First' }),
  });
  publishSnapshotView({
    state,
    viewer,
    config: createConfig({ label: 'Second' }),
  });

  assert.deepEqual(
    clearPublishedSnapshotViews({ state, viewer }),
    [],
  );
  assert.deepEqual([...state.viewContexts.keys()], ['live']);
  assert.deepEqual([...dimensionManager.dimensions.keys()], ['live']);
});

test('a views restore publishes every kept view in every owner', async t => {
  const owners = createRestoreOwners();
  const {
    centroidFlags,
    dimensionManager,
    publishedConfigs,
    state,
    viewer,
  } = owners;
  const { views } = viewDomainsOf(t, owners);
  const saved = viewsValue([
    viewRecord(UMAP, { centroids: { points: true, labels: false } }),
    viewRecord(UMAP, { centroids: { points: true, labels: true } }),
  ]);

  await views.restore(saved);

  // The label is the state's own, recomputed from the live view's field and
  // filters; a views value does not hold it.
  assert.deepEqual(viewer.getSnapshotViews(), [{
    id: 'snap_1',
    label: 'All cells',
  }]);
  // Centroid toggles are restored per view, each set only where it differs.
  assert.deepEqual(centroidFlags.get('snap_1'), { points: true, labels: true });
  assert.deepEqual(centroidFlags.get('live'), { points: true });
  assert.deepEqual(viewer.getCentroidFlags('live'), { points: true, labels: false });
  assert.equal(dimensionManager.getViewDimension('snap_1'), 2);
  assert.equal(dimensionManager.getViewLayout('snap_1'), 'X_umap');
  assert.equal(viewer.getViewLayoutKey('snap_1'), 'X_umap');
  assert.equal(state.getViewDimensionLevel('snap_1'), 2);
  assert.equal(state.activeViewId, 'snap_1');
  assert.equal(publishedConfigs.length, 1);
  assert.equal(publishedConfigs[0].dimensionLevel, 2);
  // The kept view the restore builds is one the viewer's own contract takes
  // (`keptViewConfigOf`, which Keep view builds too).
  assert.equal(assertSnapshotConfig(publishedConfigs[0], state.pointCount).label, 'All cells');
  assert.deepEqual(
    Array.from(state.viewContexts.get('snap_1').colorsArray),
    [21, 22, 23, 255, 31, 32, 33, 255],
  );
  assert.deepEqual(
    Array.from(state.viewContexts.get('snap_1').categoryTransparency),
    [0, 1],
  );
  assert.deepEqual(views.capture(), saved);
});

test('a views restore shows each kept view on its own embedding and leaves the live view on its own', async t => {
  const owners = createRestoreOwners();
  const {
    dimensionManager,
    embeddingSwitches,
    publishedConfigs,
    state,
    viewer,
  } = owners;
  const { views } = viewDomainsOf(t, owners);
  // The live view shows the second 2D embedding, chosen for it, when restore
  // begins, and the value names it showing that embedding too.
  await state.setViewRepresentation('live', 'X_tsne', { followsDefault: false });
  embeddingSwitches.length = 0;

  const saved = viewsValue([
    viewRecord(TSNE),
    viewRecord(TSNE),
    viewRecord(UMAP),
    viewRecord(UMAP_3D),
  ]);
  await views.restore(saved);

  // Each kept view shows the layout its record names, in every owner, and
  // follows its dimension's default exactly when it shows that default.
  assert.deepEqual(
    ['snap_1', 'snap_2', 'snap_3'].map(viewId => [
      dimensionManager.getViewLayout(viewId),
      viewer.getViewLayoutKey(viewId),
      state.viewContexts.get(viewId).followsDefault,
    ]),
    [
      ['X_tsne', 'X_tsne', false],
      ['X_umap', 'X_umap', true],
      ['X_umap_3d', 'X_umap_3d', true],
    ],
  );
  // Each is kept from the live view as it stands, as Keep view does.
  assert.deepEqual(
    publishedConfigs.map(config => config.dimensionLevel),
    [2, 2, 2],
  );
  // The live view shows the embedding its own record names, not the 2D
  // default.
  assert.equal(dimensionManager.getViewLayout('live'), 'X_tsne');
  assert.equal(viewer.getViewLayoutKey('live'), 'X_tsne');
  assert.equal(state.viewContexts.get('live').followsDefault, false);
  // Every switch went through the one representation transaction, once for
  // each view that shows another embedding than it was kept with; the live
  // view, already showing its own, is not switched.
  assert.deepEqual(embeddingSwitches, [
    { viewId: 'snap_2', layoutKey: 'X_umap', followsDefault: true },
    { viewId: 'snap_3', layoutKey: 'X_umap_3d', followsDefault: true },
  ]);
  assert.deepEqual(views.capture(), saved);
});

test('mixed-dimension restore reapplies distinct unlocked live and kept-view cameras', async t => {
  const owners = createRestoreOwners();
  const {
    activeCamera,
    dimensionManager,
    viewCamera,
  } = owners;
  const { views, camera } = viewDomainsOf(t, owners);
  await views.restore(viewsValue([viewRecord(UMAP), viewRecord(UMAP_3D)]));
  // The cameras are restored after the views (domain order).
  await camera.restore({ views: [cameraState(4), cameraState(7)] });

  assert.equal(dimensionManager.getViewDimension('live'), 2);
  assert.equal(dimensionManager.getViewDimension('snap_1'), 3);
  assert.deepEqual(viewCamera('live'), cameraState(4));
  assert.deepEqual(viewCamera('snap_1'), cameraState(7));
  assert.deepEqual(activeCamera(), cameraState(7));
  assert.deepEqual(camera.capture(), { views: [cameraState(4), cameraState(7)] });
});

/**
 * A viewer that reports the free-fly half of an orbit camera the way the real
 * one does: derived from the orbit half with its own `Math.sin`/`Math.atan2`/
 * `Math.asin`, whose last bits ECMAScript leaves to the engine. A view saved
 * in WebKit has the derived pitch `-0.16539816339745403`; Chromium and
 * Firefox derive `-0.16539816339745406`.
 */
function deriveFreeflyLikeAnotherEngine(camera) {
  const derived = structuredClone(camera);
  if (derived.navigationMode !== 'free') {
    derived.freefly.pitch = derived.freefly.pitch === 0
      ? Number.MIN_VALUE
      : derived.freefly.pitch * (1 + Number.EPSILON);
    derived.freefly.position = derived.freefly.position.map(
      value => value + Number.EPSILON
    );
  }
  return derived;
}

test('a live camera saved by another engine restores: derived free-fly bits are not compared', async t => {
  const owners = createRestoreOwners();
  const {
    snapshots,
    state,
    viewer,
  } = owners;
  const { views, camera } = viewDomainsOf(t, owners);
  const setViewCameraState = viewer.setViewCameraState;
  viewer.setViewCameraState = (viewId, value) =>
    setViewCameraState(viewId, deriveFreeflyLikeAnotherEngine(value));
  const live = cameraState(4);
  live.freefly.pitch = -0.16539816339745403;

  await views.restore(viewsValue([viewRecord(UMAP), viewRecord(UMAP_3D)]));
  await camera.restore({ views: [live, cameraState(7)] });

  assert.deepEqual(snapshots.map(snapshot => snapshot.id), ['snap_1']);
  assert.equal(state.activeViewId, 'snap_1');
  assert.deepEqual(viewer.getViewCameraState('live').orbit, live.orbit);
});

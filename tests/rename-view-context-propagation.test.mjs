import assert from 'node:assert/strict';
import test from 'node:test';

import { DataState } from '../assets/js/app/state/core/data-state.js';
import {
  createInMemoryDimensionManager,
} from '../assets/js/data/dimension-manager.js';
import { visibleOf } from './helpers/category-state.mjs';
import { createFieldOverlaysDomain } from '../assets/js/app/state/domains/field-overlays.js';

function makeTwoViewState() {
  const published = [];
  const state = new DataState(null, null);
  const recorded = {
    setLiveViewLabel(label) {
      published.push({ viewId: 'live', label });
    },
    updateSnapshotAttributes(viewId, attributes) {
      published.push({ viewId, ...structuredClone(attributes) });
    },
    getViewLayout() {
      return { mode: 'grid' };
    },
  };
  // Every other renderer publication is irrelevant to labels.
  state.viewer = new Proxy(recorded, {
    get(target, property) {
      return Object.hasOwn(target, property) ? target[property] : () => {};
    },
  });
  state.pointCount = 2;
  state.dimensionManager = createInMemoryDimensionManager({
    positions: new Float32Array(4),
    dimension: 2,
  });
  state.activeDimensionLevel = 2;
  state.cellVisibilityMask = new Uint8Array([1, 1]);
  state.categoryTransparency = new Uint8Array([1, 1]);
  state.colorsArray = new Uint8Array(8);
  state.obsData = {
    fields: [{
      key: 'leiden',
      kind: 'category',
      categories: ['a', 'b'],
      codes: new Uint16Array([0, 1]),
      centroidsByLayout: new Map(),
      loaded: true,
    }],
  };
  state.varData = { fields: [] };
  state.activeFieldIndex = 0;
  state.activeFieldSource = 'obs';
  state.obsData.fields[0]._categoryVisible = visibleOf([false, true]);
  state._resetViewContexts();
  state.createViewFromSource('live', 'snap_1');
  state.dimensionManager.copyViewLayout('live', 'snap_1');
  // The live view clears its own filter; the kept view still hides 'a'.
  state.obsData.fields[0]._categoryVisible = visibleOf([true, true]);
  state._syncActiveContext();
  return { state, published };
}

test('a field rename in one view reaches every kept view', () => {
  const { state } = makeTwoViewState();
  state.renameField('obs', 0, 'clusters');

  const snapshotField = state.viewContexts.get('snap_1').obsData.fields[0];
  assert.equal(snapshotField.key, 'clusters');
  assert.equal(snapshotField._originalKey, 'leiden');
  assert.deepEqual(
    state.getFilterSummaryForView('snap_1'),
    ['clusters: showing only b'],
  );

  // Reverting from the kept view restores the original everywhere.
  state.setActiveView('snap_1');
  state.revertFieldRename('obs', 0);
  assert.equal(state.viewContexts.get('live').obsData.fields[0].key, 'leiden');
  assert.equal(
    Object.hasOwn(state.viewContexts.get('live').obsData.fields[0], '_originalKey'),
    false,
  );
});

test('a category rename republishes the kept view label and filter text it replays', () => {
  const { state, published } = makeTwoViewState();
  published.length = 0;
  state.renameCategory('obs', 0, 1, 'beta');

  const snapshotPublication = published.findLast((entry) => entry.viewId === 'snap_1');
  assert.ok(snapshotPublication, 'the kept view must be republished');
  assert.deepEqual(snapshotPublication.meta.filtersText, ['leiden: showing only beta']);
  assert.equal(snapshotPublication.label, 'leiden: showing only beta');

  // What the kept view publishes is exactly what replaying it computes.
  state.setActiveView('snap_1');
  assert.deepEqual(state.getFilterSummaryLines(), ['leiden: showing only beta']);
  const field = state.obsData.fields[0];
  assert.deepEqual(field._originalCategories, ['a', 'b']);
});

test('the label beside a view\'s name leaves out the filter that says no more than the name', () => {
  const { state, published } = makeTwoViewState();
  let name = null;
  state.viewer.getViewName = viewId => (viewId === 'snap_1' ? name : null);
  const label = () => { state.refreshViewLabel('snap_1'); return published.findLast(entry => entry.viewId === 'snap_1'); };
  assert.equal(label().label, 'leiden: showing only b');

  // A view split off for its category is named by it.
  name = 'b';
  assert.equal(label().label, 'leiden');
  assert.deepEqual(label().meta.filtersText, ['leiden: showing only b'], 'its filters stay listed');
  // The view in focus says it the same way, and a filter the name does not say stays.
  state.setActiveView('snap_1');
  state._pushActiveViewLabelToViewer();
  assert.equal(published.findLast(entry => entry.viewId === 'snap_1').label, 'leiden');
  name = 'Early';
  assert.equal(label().label, 'leiden: showing only b');
});

test('taking a rename back names the field again in every view, the one in focus and the others', async () => {
  const { state, published } = makeTwoViewState();
  state.viewer.getSnapshotViews = () => [{ id: 'snap_1' }];
  const domain = createFieldOverlaysDomain({ state, viewer: state.viewer, refreshUi() {} });
  const labels = () => ['live', 'snap_1'].map(viewId => published.findLast(entry => entry.viewId === viewId)?.label);
  const before = domain.capture();
  state.renameField('obs', 0, 'clusters');
  assert.deepEqual(labels(), ['clusters', 'clusters: showing only b']);
  await domain.restore(before);
  assert.deepEqual(labels(), ['leiden', 'leiden: showing only b']);
});

test('a field whose categories are found at its first load is loaded in each view, a category of it renamed before', async () => {
  const { state } = makeTwoViewState();
  // As a dataset lists a column it has not read, in every view.
  const unread = { key: 'leiden', kind: 'category', categories: null, loaded: false, centroidsByLayout: new Map(), _normalizedLayouts: new Set() };
  state._obsFieldDescriptors = Object.freeze([Object.freeze({ key: 'leiden', kind: 'category', categories: null })]);
  state.obsData.fields[0] = { ...unread };
  for (const context of state.viewContexts.values()) context.obsData.fields[0] = { ...unread };
  state.activeFieldIndex = -1;
  state.setFieldLoader(async () => ({ codes: new Uint16Array([0, 1]), categories: ['a', 'b'] }));
  state.getRenameRegistry().setCategoryRename('obs', 'leiden', 'a', 'alpha');
  const copies = [];
  for (const viewId of ['live', 'snap_1']) {
    state.setActiveView(viewId);
    const field = await state.ensureFieldLoaded(0, { silent: true });
    state.setActiveField(0);
    copies.push(field);
    assert.deepEqual(field.categories, ['alpha', 'b'], viewId);
    assert.deepEqual([...field.centroidsByLayout.values()].flat().map(({ category }) => category), ['alpha', 'b'], viewId);
  }
  assert.equal(copies[1].centroidsByLayout, copies[0].centroidsByLayout, 'the views share the centroids of a field');
});

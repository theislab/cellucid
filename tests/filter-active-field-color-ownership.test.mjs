import assert from 'node:assert/strict';
import test from 'node:test';

import { DataStateColorMethods } from '../assets/js/app/state/managers/color-manager.js';
import { DataStateFilterMethods } from '../assets/js/app/state/managers/filter-manager.js';
import { DataStateViewMethods } from '../assets/js/app/state/managers/view-manager.js';
import { viewContextViewerSyncMethods } from '../assets/js/app/state/managers/view-context-viewer-sync.js';
import { colorsOf, visibleOf } from './helpers/category-state.mjs';

const POINT_COUNT = 4;

function createState() {
  const active = {
    kind: 'category',
    key: 'leiden',
    categories: ['x', 'y'],
    codes: new Uint8Array([0, 0, 1, 1]),
    _categoryColors: colorsOf([[1, 0, 0], [0, 1, 0]]),
    _categoryVisible: visibleOf([true, true]),
    _categoryFilterEnabled: true,
  };
  const other = {
    kind: 'category',
    key: 'cell_type',
    categories: ['A', 'B'],
    codes: new Uint8Array([0, 1, 0, 1]),
    _categoryColors: colorsOf([[0, 0, 1], [1, 1, 0]]),
    _categoryVisible: visibleOf([true, false]),
    _categoryFilterEnabled: true,
  };
  const pushes = [];
  const state = {
    pointCount: POINT_COUNT,
    obsData: { fields: [active, other] },
    varData: { fields: [] },
    activeFieldSource: 'obs',
    activeFieldIndex: 0,
    activeVarFieldIndex: -1,
    _batchMode: false,
    _batchDepth: 0,
    _batchDirty: { visibility: false, colors: false, affectedFields: new Set() },
    colorsArray: new Uint8Array(POINT_COUNT * 4),
    categoryTransparency: new Uint8Array(POINT_COUNT).fill(1),
    cellVisibilityMask: new Uint8Array(POINT_COUNT).fill(1),
    getActiveField() {
      return this.obsData.fields[this.activeFieldIndex];
    },
    _isLiveView: () => true,
    viewer: { updateColors(colors) { pushes.push(Array.from(colors)); } },
    _pushColorsToViewer: viewContextViewerSyncMethods._pushColorsToViewer,
    _pushTransparencyToViewer() {},
    _pushCentroidsToViewer() {},
    _syncActiveContext() {},
    _pushActiveViewLabelToViewer() {},
    _notifyVisibilityChange() {},
    // A DataState is an event emitter: a recolor says so (`colors:changed`).
    emit() {},
  };
  for (const prototype of [
    DataStateFilterMethods.prototype,
    DataStateColorMethods.prototype,
  ]) {
    for (const key of Object.getOwnPropertyNames(prototype)) {
      if (key !== 'constructor') state[key] = prototype[key];
    }
  }
  state.beginBatch = DataStateViewMethods.prototype.beginBatch;
  state.endBatch = DataStateViewMethods.prototype.endBatch;
  state._updateActiveCategoryCounts = () => false;
  state.updateColorsCategorical(active);
  state._pushColorsToViewer();
  state.computeGlobalVisibility();
  return { state, other, pushes };
}

function rgbPerCell(state) {
  return [0, 1, 2, 3].map((index) => (
    Array.from(state.colorsArray.slice(index * 4, index * 4 + 3))
  ));
}

const ACTIVE_RGB = [[255, 0, 0], [255, 0, 0], [0, 255, 0], [0, 255, 0]];

test('removing a filter on a non-active field keeps the active field palette', () => {
  const { state, other } = createState();
  assert.deepEqual(rgbPerCell(state), ACTIVE_RGB);

  state.removeFilter('obs-category-1');

  assert.equal(other._categoryVisible[1], 1);
  assert.deepEqual(rgbPerCell(state), ACTIVE_RGB);
});

test('batched visibility and color edits of a non-active field never repaint the canvas', () => {
  const { state, other } = createState();

  state.beginBatch();
  state.setVisibilityForCategory(other, 0, false);
  state.setColorForCategory(other, 1, [0.5, 0.5, 0.5]);
  state.endBatch();

  assert.deepEqual(rgbPerCell(state), ACTIVE_RGB);
  state.setColorForCategory(other, 0, [0, 0, 0]);
  assert.deepEqual(rgbPerCell(state), ACTIVE_RGB);
});

test('editing the active field still repaints it', () => {
  const { state } = createState();
  state.setColorForCategory(state.getActiveField(), 1, [0, 0, 1]);
  assert.deepEqual(
    rgbPerCell(state),
    [[255, 0, 0], [255, 0, 0], [0, 0, 255], [0, 0, 255]],
  );
});

test('what a legend click hides changes no color: none is written or given to the viewer', () => {
  const { state, pushes } = createState();
  const field = state.getActiveField();
  state.removeFilter('obs-category-1');
  assert.equal(pushes.length, 1);
  const colors = state.colorsArray;

  state.setVisibilityForCategory(field, 0, false);
  assert.deepEqual(Array.from(state.categoryTransparency), [0, 0, 1, 1]);
  state.showOnlyCategory(field, 1);
  state.hideAllCategories(field);
  state.showAllCategories(field);
  state.beginBatch();
  state.setVisibilityForCategory(field, 1, false);
  state.endBatch();
  assert.deepEqual(Array.from(state.categoryTransparency), [1, 1, 0, 0]);
  assert.deepEqual(rgbPerCell(state), ACTIVE_RGB);
  assert.strictEqual(state.colorsArray, colors);
  assert.equal(pushes.length, 1);
});

test('with the filter off the categories left out are drawn in gray, and take their color back with it', () => {
  const { state, pushes } = createState();
  const field = state.getActiveField();
  state.removeFilter('obs-category-1');
  state.setVisibilityForCategory(field, 0, false);
  const gray = [[128, 128, 128], [128, 128, 128], [0, 255, 0], [0, 255, 0]];

  state.toggleFilterEnabled('obs-category-0', false);
  assert.deepEqual(rgbPerCell(state), gray);
  assert.deepEqual(Array.from(state.categoryTransparency), [1, 1, 1, 1]);
  // Unchecked while its filter is off, a category turns gray at once.
  state.setVisibilityForCategory(field, 1, false);
  assert.deepEqual(rgbPerCell(state), Array(4).fill([128, 128, 128]));
  state.setVisibilityForCategory(field, 1, true);
  state.toggleFilterEnabled('obs-category-0', true);
  assert.deepEqual(rgbPerCell(state), ACTIVE_RGB);
  assert.deepEqual(Array.from(state.categoryTransparency), [0, 0, 1, 1]);
  assert.equal(pushes.length, 5);
});

test('colors written and not yet given to the viewer are given by the next change', () => {
  const { state, pushes } = createState();
  const field = state.getActiveField();
  state.removeFilter('obs-category-1');
  const { updateColors } = state.viewer;
  state.viewer.updateColors = () => { throw new Error('refused'); };
  assert.throws(() => state.setColorForCategory(field, 1, [0, 0, 1]), /refused/);
  state.viewer.updateColors = updateColors;
  state.setVisibilityForCategory(field, 0, false);
  assert.equal(pushes.length, 2);
  assert.deepEqual(rgbPerCell(state)[2], [0, 0, 255]);
});

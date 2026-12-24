import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_COLORMAP_ID,
  getColormap,
} from '../assets/js/data/palettes.js';
import {
  UserDefinedFieldsRegistry,
} from '../assets/js/app/registries/user-defined-fields.js';
import { RenameRegistry } from '../assets/js/app/registries/rename-registry.js';
import { DeleteRegistry } from '../assets/js/app/registries/delete-registry.js';
import {
  captureFieldOverlays,
  createFieldOverlaysDomain,
} from '../assets/js/app/state/domains/field-overlays.js';
import { DataState } from '../assets/js/app/state/core/data-state.js';
import { createCellIdentity } from '../assets/js/data/cell-identity.js';
import {
  DimensionManager,
} from '../assets/js/data/dimension-manager.js';
import {
  FieldCategoryOpsMethods,
} from '../assets/js/app/state/managers/field/category-ops.js';
import {
  FieldOverlayPublicMethods,
} from '../assets/js/app/state/managers/field/overlay-public.js';
import {
  FieldOverlayInternalMethods,
} from '../assets/js/app/state/managers/field/overlay-internals.js';
import {
  DataStateColorMethods,
} from '../assets/js/app/state/managers/color-manager.js';
import {
  DataStateFilterMethods,
} from '../assets/js/app/state/managers/filter-manager.js';
import {
  highlightStateMethods,
} from '../assets/js/app/state/managers/highlight-manager.js';
import {
  viewContextCoreMethods,
} from '../assets/js/app/state/managers/view-context-core.js';
import {
  buildMergeTraversal,
} from '../assets/js/app/ui/modules/community-annotation/suggestion-merges.js';
import {
  CategoryBuilder,
} from '../assets/js/app/ui/category-builder.js';
import {
  FieldSource,
  OverlapStrategy,
} from '../assets/js/app/utils/field-constants.js';
import {
  applyCategoryIndexMapping,
  buildDeleteToUnassignedTransform,
  buildMergeCategoriesTransform,
} from '../assets/js/app/utils/categorical-ops.js';
import { colorsOf, drawn, rgbAt, visibleOf } from './helpers/category-state.mjs';
import { withCategoryColor, withCategoryVisibility } from '../assets/js/app/utils/category-state.js';
import { getCategoryColor } from '../assets/js/data/palettes.js';

/**
 * A v3 dataset whose one embedding is the 2D item "X_umap_2d" (the layout key
 * is the embedding id), with its normalized coordinates resident so
 * user-defined centroids can be computed from them.
 */
function residentLayoutManager(positions) {
  const manager = new DimensionManager({
    embeddingsMetadata: {
      default_dimension: 2,
      defaults: { '2d': 'X_umap_2d' },
      items: {
        X_umap_2d: {
          label: 'UMAP',
          dimension: 2,
          path: 'obsm/0/0-1',
          source: { key: 'X_umap', columns: [0, 1] },
        },
      },
    },
  });
  assert.deepEqual(
    manager.getRegisteredLayouts().filter(layout => layout.dimension === 2).map(layout => layout.layoutKey),
    ['X_umap_2d'],
  );
  manager.normalizedPositionCache.set('X_umap_2d', positions);
  return manager;
}

/**
 * The field-overlays state (what the history and a session file keep) of one
 * user-defined field registry, over `count` cells all open.
 */
function overlaysOf(registry, count) {
  return captureFieldOverlays({
    cellIdentity: createCellIdentity({ nObs: count }),
    getRenameRegistry: () => new RenameRegistry(),
    getDeleteRegistry: () => new DeleteRegistry(),
    getUserDefinedFieldsRegistry: () => registry,
  });
}

/**
 * A DataState of `count` open cells with no dataset field, over a viewer of
 * one view and no GPU, drawing `dimensionManager`'s layouts.
 */
function headlessState(count, dimensionManager) {
  const own = { getSnapshotViews: () => [], isDisposed: () => false };
  const viewer = new Proxy(own, { get: (target, key) => (key in target ? target[key] : () => undefined) });
  const state = new DataState(viewer, null);
  state.pointCount = count;
  state.cellIdentity = createCellIdentity({ nObs: count });
  state.colorsArray = new Uint8Array(count * 4);
  state.categoryTransparency = new Uint8Array(count).fill(1);
  state.cellVisibilityMask = new Uint8Array(count).fill(1);
  state.dimensionManager = dimensionManager;
  state.obsData = { fields: [] };
  state.varData = { fields: [] };
  state._resetViewContexts();
  return { state, viewer };
}

function exactContinuousField(values) {
  return {
    key: 'score',
    kind: 'continuous',
    values,
    loaded: true,
  };
}

function exactCategoryMetadata(field) {
  field._categoryColors = colorsOf(field.categories.map((_, index) => (
    index === 0 ? [0.1, 0.2, 0.3] : [0.7, 0.8, 0.9]
  )));
  field._categoryVisible = visibleOf(field.categories.map(() => true));
  field._categoryFilterEnabled = true;
  return field;
}

test('field overlays preserve valid category-keyed centroid subsets by identity', () => {
  const field = {
    key: 'cell_type',
    kind: 'category',
    categories: ['alpha', 'beta', 'gamma'],
    centroidsByLayout: new Map([
      ['X_umap_1d', [
        { category: 'alpha', position: [0], n_points: 4 },
        { category: 'gamma', position: [1], n_points: 2 },
      ]],
      ['X_umap_2d', [
        { category: 'alpha', position: [0, 0], n_points: 4 },
        { category: 'gamma', position: [1, 1], n_points: 2 },
      ]],
    ]),
  };
  const categoryRenames = new Map();
  const state = Object.assign(
    Object.create(FieldOverlayInternalMethods.prototype),
    {
      _renameRegistry: {
        getRevision() {
          return 0;
        },
        editsSince() {
          return [];
        },
        hasEntriesFor() {
          return true;
        },
        getDisplayKey(_source, originalKey) {
          return originalKey;
        },
        getDisplayCategory(_source, _fieldKey, originalLabel) {
          return categoryRenames.get(originalLabel) ?? originalLabel;
        },
        getCategoryOrder: () => null,
      },
      _deleteRegistry: {
        getRevision() {
          return 0;
        },
        editsSince() {
          return [];
        },
        hasEntriesFor() {
          return true;
        },
        isDeleted() {
          return false;
        },
        isPurged() {
          return false;
        },
      },
    },
  );

  assert.doesNotThrow(
    () => state._applyOverlaysToFields([field], FieldSource.OBS),
  );
  assert.deepEqual(
    field.centroidsByLayout.get('X_umap_1d').map(centroid => centroid.category),
    ['alpha', 'gamma'],
  );

  categoryRenames.set('gamma', 'gamma cells');
  state._applyOverlaysToFields([field], FieldSource.OBS);
  assert.deepEqual(field.categories, ['alpha', 'beta', 'gamma cells']);
  assert.deepEqual(
    field.centroidsByLayout.get('X_umap_1d').map(centroid => centroid.category),
    ['alpha', 'gamma cells'],
  );
  assert.deepEqual(
    field.centroidsByLayout.get('X_umap_2d').map(centroid => centroid.category),
    ['alpha', 'gamma cells'],
  );

  categoryRenames.clear();
  state._applyOverlaysToFields([field], FieldSource.OBS);
  assert.deepEqual(field.categories, ['alpha', 'beta', 'gamma']);
  assert.deepEqual(
    field.centroidsByLayout.get('X_umap_1d').map(centroid => centroid.category),
    ['alpha', 'gamma'],
  );
});

test('active-field lookup publishes null or one exact owned field', () => {
  const noSelection = Object.assign(
    Object.create(FieldOverlayPublicMethods.prototype),
    {
      activeFieldSource: null,
      activeFieldIndex: -1,
      activeVarFieldIndex: -1,
      obsData: { fields: [] },
      varData: { fields: [] },
    },
  );
  assert.equal(noSelection.getActiveField(), null);

  const obsField = { key: 'cell_type', kind: 'category' };
  const selected = Object.assign(
    Object.create(FieldOverlayPublicMethods.prototype),
    {
      activeFieldSource: FieldSource.OBS,
      activeFieldIndex: 0,
      activeVarFieldIndex: -1,
      obsData: { fields: [obsField] },
      varData: { fields: [] },
    },
  );
  assert.strictEqual(selected.getActiveField(), obsField);

  for (const [corrupt, code] of [
    [{ activeFieldSource: null, activeFieldIndex: 0 }, 'active-field-none-indices'],
    [{ activeFieldSource: 'unknown' }, 'active-field-source'],
    [{ activeFieldSource: FieldSource.OBS, activeFieldIndex: -1 }, 'active-field-index'],
    [{ activeFieldSource: FieldSource.OBS, activeVarFieldIndex: 0 }, 'active-field-inactive-index'],
    [{ activeFieldSource: FieldSource.VAR, activeVarFieldIndex: 0 }, 'active-field-index'],
  ]) {
    const state = Object.assign(
      Object.create(FieldOverlayPublicMethods.prototype),
      {
        activeFieldSource: null,
        activeFieldIndex: -1,
        activeVarFieldIndex: -1,
        obsData: { fields: [obsField] },
        varData: { fields: [] },
      },
      corrupt,
    );
    assert.throws(() => state.getActiveField(), { code });
  }
});

test('field overlay actions reject before mutation and preserve exact loader failures', async () => {
  const continuous = {
    key: 'score',
    kind: 'continuous',
    values: Float32Array.from([1, 2]),
    loaded: true,
  };
  const state = Object.assign(
    Object.create(FieldOverlayPublicMethods.prototype),
    {
      obsData: { fields: [continuous] },
      varData: { fields: [] },
    },
  );
  assert.throws(
    () => state.renameField('rows', 0, 'renamed'),
    { code: 'field-source' },
  );
  assert.equal(continuous.key, 'score');
  assert.equal(Object.hasOwn(continuous, '_originalKey'), false);

  let loadCalls = 0;
  const loadFailure = new Error('exact field load failure');
  state.ensureFieldLoaded = async () => {
    loadCalls += 1;
    throw loadFailure;
  };
  await assert.rejects(
    state.duplicateField(FieldSource.OBS, 0, { newKey: 'score_copy' }),
    error => error === loadFailure,
  );
  assert.equal(loadCalls, 1);
  assert.deepEqual(state.obsData.fields, [continuous]);

  loadCalls = 0;
  await assert.rejects(
    state.duplicateField(FieldSource.OBS, 0, {
      newKey: 'score_copy',
      retry: true,
    }),
    { code: 'record-keys' },
  );
  assert.equal(loadCalls, 0);

  const deleted = {
    key: 'duplicate',
    kind: 'continuous',
    _isDeleted: true,
  };
  const visible = {
    key: 'duplicate',
    kind: 'continuous',
  };
  let restoreRegistryCalls = 0;
  const restoreState = Object.assign(
    Object.create(FieldOverlayPublicMethods.prototype),
    {
      obsData: { fields: [deleted, visible] },
      varData: { fields: [] },
      _deleteRegistry: {
        markRestored() {
          restoreRegistryCalls += 1;
        },
      },
    },
  );
  assert.throws(
    () => restoreState.restoreField(FieldSource.OBS, 0),
    { code: 'field-name-taken' },
  );
  assert.equal(deleted._isDeleted, true);
  assert.equal(restoreRegistryCalls, 0);
});

test('category builder treats zero cells as an exact disabled startup state', () => {
  const attributes = new Map();
  const classStates = new Map();
  const builder = Object.assign(
    Object.create(CategoryBuilder.prototype),
    {
      _initialized: true,
      _document: {},
      _view: {},
      _lifecycle: {},
      _state: { pointCount: 0 },
      _droppedPages: [{ pageId: 'stale' }],
      _isOpen: true,
      _els: {
        toggle: {
          disabled: false,
          setAttribute(name, value) {
            attributes.set(`toggle:${name}`, value);
          },
        },
        dropzone: {
          setAttribute(name, value) {
            attributes.set(`dropzone:${name}`, value);
          },
          classList: {
            toggle(name, value) {
              classStates.set(name, value);
            },
          },
        },
      },
      _setExpanded(expanded) {
        this.expandedStates.push(expanded);
      },
      expandedStates: [],
      _renderDroppedItems() {
        this.renderCalls += 1;
      },
      _updatePreview() {
        this.previewCalls += 1;
      },
      renderCalls: 0,
      previewCalls: 0,
    },
  );

  builder._syncDatasetAvailability();
  assert.equal(builder._els.toggle.disabled, true);
  assert.equal(attributes.get('toggle:aria-disabled'), 'true');
  assert.equal(attributes.get('dropzone:aria-disabled'), 'true');
  assert.equal(classStates.get('disabled'), true);
  assert.deepEqual(builder._droppedPages, []);
  assert.equal(builder._isOpen, false);
  assert.deepEqual(builder.expandedStates, [false]);
  assert.equal(builder.renderCalls, 1);
  assert.equal(builder.previewCalls, 1);

  builder._state.pointCount = 7;
  builder._syncDatasetAvailability();
  assert.equal(builder._els.toggle.disabled, false);
  assert.equal(attributes.get('toggle:aria-disabled'), 'false');
  assert.equal(attributes.get('dropzone:aria-disabled'), 'false');
  assert.equal(classStates.get('disabled'), false);
  assert.equal(builder.renderCalls, 1);
  assert.equal(builder.previewCalls, 1);

  for (const invalid of [-1, 1.5, Number.NaN]) {
    builder._state.pointCount = invalid;
    assert.throws(
      () => builder._syncDatasetAvailability(),
      { code: 'category-builder-point-count' },
    );
  }
});

test('category builder previews exact membership and rejects invalid draft labels without coercion', () => {
  const pages = new Map([
    ['a', {
      highlightedGroups: [{
        enabled: true,
        cellIndices: Uint32Array.from([0, 1, 2]),
      }],
    }],
    ['b', {
      highlightedGroups: [{
        enabled: true,
        cellIndices: Uint32Array.from([2, 3]),
      }],
    }],
  ]);
  const builder = Object.assign(
    Object.create(CategoryBuilder.prototype),
    {
      _state: { pointCount: 5 },
      _droppedPages: [
        { pageId: 'a', label: 'A' },
        { pageId: 'b', label: 'B' },
      ],
      _assertInitialized() {},
      _getPage(pageId) {
        return pages.get(pageId);
      },
    },
  );

  assert.deepEqual(
    builder._computePreview(OverlapStrategy.FIRST),
    {
      overlapCount: 1,
      uncoveredCount: 1,
      pageCounts: [3, 1],
      intersectionRows: [],
    },
  );
  assert.deepEqual(
    builder._computePreview(OverlapStrategy.INTERSECTIONS),
    {
      overlapCount: 1,
      uncoveredCount: 1,
      pageCounts: [2, 1],
      intersectionRows: [{ key: '0+1', count: 1 }],
    },
  );

  builder._droppedPages[0].label = '';
  assert.match(
    builder._getPageLabelValidationError(),
    /^Page 1: "" cannot be a category label: a label is a non-empty text\.$/,
  );
  builder._droppedPages[0].label = ' A ';
  assert.match(
    builder._getPageLabelValidationError(),
    /^Page 1: " A " cannot be a category label: it starts or ends with a space; give it without\.$/,
  );
  // One line: a line break is refused here as the action refuses it.
  builder._droppedPages[0].label = 'A\nB';
  assert.match(
    builder._getPageLabelValidationError(),
    /^Page 1: "A\nB" cannot be a category label: it holds the control character U\+000A/,
  );
  builder._droppedPages[0].label = 'A';
  assert.equal(builder._getPageLabelValidationError(), null);

  pages.get('b').highlightedGroups[0].cellIndices =
    Uint32Array.from([2, 5]);
  assert.throws(
    () => builder._computePreview(OverlapStrategy.FIRST),
    { code: 'page-membership-cell-outside' },
  );
});

test('continuous color metadata preserves constant domains and rejects impossible log scale atomically', () => {
  const constantField = exactContinuousField(Float32Array.from([5, 5]));
  const colorState = Object.assign(
    Object.create(DataStateColorMethods.prototype),
    {
      pointCount: 2,
      colorsArray: new Uint8Array(8),
      categoryTransparency: Uint8Array.from([1, 1]),
    },
  );

  colorState.updateColorsContinuous(constantField);

  assert.deepEqual(constantField._continuousStats, { min: 5, max: 5 });
  assert.deepEqual(constantField._continuousFilter, { min: 5, max: 5 });
  assert.deepEqual(constantField._continuousColorRange, { min: 5, max: 5 });
  const expectedMidpoint = getColormap(DEFAULT_COLORMAP_ID).sample(0.5)
    .map(channel => Math.round(channel * 255));
  assert.deepEqual(Array.from(colorState.colorsArray.slice(0, 3)), expectedMidpoint);
  assert.deepEqual(Array.from(colorState.colorsArray.slice(4, 7)), expectedMidpoint);
  assert.deepEqual(
    [colorState.colorsArray[3], colorState.colorsArray[7]],
    [255, 255],
  );

  const nonpositiveField = {
    ...exactContinuousField(Float32Array.from([-2, 0])),
    _continuousStats: { min: -2, max: 0 },
    _continuousFilter: { min: -2, max: 0 },
    _continuousColorRange: { min: -2, max: 0 },
    _positiveStats: null,
    _useFilterColorRange: true,
    _useLogScale: false,
    _colormapId: DEFAULT_COLORMAP_ID,
    _filterEnabled: true,
  };
  const untouchedColors = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
  const logState = Object.assign(
    Object.create(DataStateColorMethods.prototype),
    {
      pointCount: 2,
      colorsArray: untouchedColors,
      categoryTransparency: Uint8Array.from([1, 1]),
      getContinuousFieldRef() {
        return { field: nonpositiveField };
      },
    },
  );

  assert.throws(
    () => logState.setContinuousLogScale(0, true),
    { code: 'color-log-no-positive' },
  );
  assert.equal(nonpositiveField._useLogScale, false);
  assert.deepEqual(
    Array.from(logState.colorsArray),
    [1, 2, 3, 4, 5, 6, 7, 8],
  );

  const inconsistentField = {
    ...exactContinuousField(Float32Array.from([1, 2])),
    _positiveStats: { min: 1, max: 3 },
  };
  assert.throws(
    () => colorState.ensureContinuousMetadata(inconsistentField),
    { code: 'color-statistics-differ' },
  );
  assert.equal(inconsistentField._continuousStats, undefined);
  assert.equal(inconsistentField._continuousFilter, undefined);
  assert.equal(inconsistentField._continuousColorRange, undefined);
});

test('categorical color metadata rejects incomplete state without repairing it', () => {
  const state = Object.create(DataStateColorMethods.prototype);
  const incompleteColors = colorsOf([[0.1, 0.2, 0.3]]);
  const fieldWithIncompleteColors = {
    kind: 'category',
    categories: ['alpha', 'beta'],
    _categoryColors: incompleteColors,
    _categoryVisible: visibleOf([true, true]),
    _categoryFilterEnabled: true,
  };

  assert.throws(
    () => state.ensureCategoryMetadata(fieldWithIncompleteColors),
    { code: 'category-colors' },
  );
  assert.strictEqual(fieldWithIncompleteColors._categoryColors, incompleteColors);

  const incompleteVisibility = visibleOf([true]);
  const fieldWithIncompleteVisibility = {
    kind: 'category',
    categories: ['alpha', 'beta'],
    _categoryColors: colorsOf([[0.1, 0.2, 0.3], [0.7, 0.8, 0.9]]),
    _categoryVisible: incompleteVisibility,
    _categoryFilterEnabled: true,
  };
  assert.throws(
    () => state.ensureCategoryMetadata(fieldWithIncompleteVisibility),
    { code: 'category-visibility-bytes' },
  );
  assert.strictEqual(
    fieldWithIncompleteVisibility._categoryVisible,
    incompleteVisibility,
  );

  const malformedVisibilityWithoutColors = {
    kind: 'category',
    categories: ['alpha', 'beta'],
    _categoryVisible: visibleOf([true]),
  };
  assert.throws(
    () => state.ensureCategoryMetadata(malformedVisibilityWithoutColors),
    { code: 'category-visibility-bytes' },
  );
  assert.equal(malformedVisibilityWithoutColors._categoryColors, undefined);
  assert.equal(
    malformedVisibilityWithoutColors._categoryFilterEnabled,
    undefined,
  );

  const previousColors = Uint8Array.from([
    9, 8, 7, 6,
    5, 4, 3, 2,
  ]);
  const previousTransparency = Uint8Array.from([0, 1]);
  const coloringState = Object.assign(
    Object.create(DataStateColorMethods.prototype),
    {
      pointCount: 2,
      colorsArray: previousColors,
      categoryTransparency: previousTransparency,
      _pushTransparencyToViewer() {},
      _syncActiveContext() {},
    },
  );
  const invalidCodeField = exactCategoryMetadata({
    kind: 'category',
    categories: ['alpha', 'beta'],
    codes: Uint8Array.from([0, 2]),
  });
  assert.throws(
    () => coloringState.updateColorsCategorical(invalidCodeField),
    { code: 'category-code-outside' },
  );
  assert.deepEqual(
    Array.from(coloringState.colorsArray),
    [9, 8, 7, 6, 5, 4, 3, 2],
  );
  assert.deepEqual(
    Array.from(coloringState.categoryTransparency),
    [0, 1],
  );
});

test('centroid construction rejects unknown categories before changing render buffers', () => {
  const previousPositions = Float32Array.from([9, 8, 7]);
  const previousColors = Uint8Array.from([1, 2, 3, 4]);
  const state = Object.assign(
    Object.create(DataStateColorMethods.prototype),
    {
      activeDimensionLevel: 2,
      activeViewId: 'live',
      centroidPositions: previousPositions,
      centroidColors: previousColors,
      dimensionManager: residentLayoutManager(new Float32Array(2)),
    },
  );
  const field = exactCategoryMetadata({
    kind: 'category',
    categories: ['alpha'],
    centroidsByLayout: new Map([['X_umap_2d', [{
      category: 'unknown',
      position: [0, 1],
      n_points: 1,
    }]]]),
    _normalizedLayouts: new Set(),
  });

  assert.throws(
    () => state.buildCentroidsForField(field, { viewId: 'live', layoutKey: 'X_umap_2d' }),
    { code: 'centroid-category-unknown' },
  );
  assert.strictEqual(state.centroidPositions, previousPositions);
  assert.strictEqual(state.centroidColors, previousColors);
});

test('highlight selections require exact target-view transparency', () => {
  const state = {
    pointCount: 4,
    obsData: {
      fields: [
        {
          kind: 'category',
          categories: ['alpha', 'beta'],
          codes: Uint8Array.from([0, 1, 0, 0]),
        },
        {
          kind: 'continuous',
          values: Float32Array.from([0, 1, 2, 3]),
        },
      ],
    },
    varData: { fields: [] },
  };
  // The lookups are keyed by the field object a gesture resolved from its
  // pane, never by an index into the focused view's inventory.
  const [categoryField, continuousField] = state.obsData.fields;

  assert.throws(
    () => highlightStateMethods.getCellIndicesForCategory.call(
      state,
      categoryField,
      0,
      undefined,
    ),
    { code: 'visibility-mask-length' },
  );
  assert.throws(
    () => highlightStateMethods.getCellIndicesForCategory.call(
      state,
      categoryField,
      0,
      Float32Array.from([1, 1, 0, 1]),
    ),
    { code: 'visibility-mask-length' },
  );
  assert.throws(
    () => highlightStateMethods.getCellIndicesForCategory.call(
      state,
      categoryField,
      0,
      Uint8Array.from([1, 1, 0, 2]),
    ),
    { code: 'visibility-mask-value' },
  );

  const transparency = Uint8Array.from([1, 1, 0, 1]);
  assert.deepEqual(
    highlightStateMethods.getCellIndicesForCategory.call(
      state,
      categoryField,
      0,
      transparency,
    ),
    Uint32Array.of(0, 3),
  );
  assert.deepEqual(
    highlightStateMethods.getCellIndicesForRange.call(
      state,
      continuousField,
      1,
      3,
      transparency,
    ),
    Uint32Array.of(1, 3),
  );
});

test('observation filters compose across fields while cloned view state remains independent', () => {
  const categoryField = exactCategoryMetadata({
    key: 'cell_type',
    kind: 'category',
    categories: ['alpha', 'beta'],
    codes: Uint8Array.from([0, 1, 0, 1]),
    loaded: true,
  });
  categoryField._categoryVisible = visibleOf([true, false]);
  const continuousField = {
    ...exactContinuousField(Float32Array.from([0, 1, 2, 3])),
    _continuousStats: { min: 0, max: 3 },
    _continuousFilter: { min: 1, max: 2 },
    _continuousColorRange: { min: 0, max: 3 },
    _positiveStats: { min: 1, max: 3 },
    _useFilterColorRange: true,
    _useLogScale: false,
    _colormapId: DEFAULT_COLORMAP_ID,
    _filterEnabled: true,
  };
  const obsData = { fields: [categoryField, continuousField] };
  const state = Object.assign(
    Object.create(DataStateFilterMethods.prototype),
    {
      pointCount: 4,
      obsData,
      varData: { fields: [] },
      activeFieldSource: 'obs',
      activeFieldIndex: 1,
      activeVarFieldIndex: -1,
      categoryTransparency: new Uint8Array(4),
      cellVisibilityMask: Uint8Array.from([1, 1, 1, 1]),
      colorsArray: new Uint8Array(16),
      ensureCategoryMetadata:
        DataStateColorMethods.prototype.ensureCategoryMetadata,
      ensureContinuousMetadata:
        DataStateColorMethods.prototype.ensureContinuousMetadata,
      isOutlierFilterEnabledForActiveField() {
        return false;
      },
      _updateActiveCategoryCounts() {
        return false;
      },
      _pushTransparencyToViewer() {},
      _syncActiveContext() {},
      updateFilterSummary() {},
      _notifyVisibilityChange() {},
    },
  );

  state.computeGlobalVisibility();
  assert.deepEqual(Array.from(state.categoryTransparency), [0, 0, 1, 0]);

  const cloneOwner = {
    _cloneFieldState: viewContextCoreMethods._cloneFieldState,
  };
  const clonedObsData = viewContextCoreMethods._cloneObsData.call(
    cloneOwner,
    obsData,
  );
  // The clone shares the visibility until it changes it: the change is a
  // new array of its own (copy on write).
  assert.equal(clonedObsData.fields[0]._categoryVisible, obsData.fields[0]._categoryVisible);
  withCategoryVisibility(clonedObsData.fields[0], 0, false);
  clonedObsData.fields[1]._continuousFilter.min = 2;
  assert.equal(obsData.fields[0]._categoryVisible[0], 1);
  assert.equal(clonedObsData.fields[0]._categoryVisible[0], 0);
  assert.equal(obsData.fields[1]._continuousFilter.min, 1);
});

test('an exact zero-cell observation generation owns valid empty visibility', () => {
  const state = Object.assign(
    Object.create(DataStateFilterMethods.prototype),
    {
      pointCount: 0,
      obsData: { count: 0, fields: [] },
      categoryTransparency: new Uint8Array(),
      cellVisibilityMask: new Uint8Array(),
      colorsArray: new Uint8Array(),
    },
  );

  assert.doesNotThrow(() => state.computeGlobalVisibility());

  state.obsData = { count: 0, fields: [{ key: 'impossible' }] };
  assert.throws(
    () => state.computeGlobalVisibility(),
    { code: 'visibility-empty-generation' },
  );
});

test('view switching moves cell masks between views and rejects invalid targets atomically', () => {
  const pointCount = 4;
  const state = {
    pointCount,
    obsData: { fields: [] },
    varData: null,
    activeFieldIndex: -1,
    activeVarFieldIndex: -1,
    activeFieldSource: null,
    activeDimensionLevel: 2,
    activeViewId: 'live',
    colorsArray: new Uint8Array(pointCount * 4),
    categoryTransparency: Uint8Array.from([1, 1, 1, 1]),
    cellVisibilityMask: Uint8Array.from([1, 1, 0, 1]),
    centroidPositions: new Float32Array(),
    centroidColors: new Uint8Array(),
    centroidLabels: [],
    filteredCount: { shown: 3, total: pointCount },
    viewContexts: new Map(),
    dimensionManager: null,
    viewer: {
      setViewLayout() {},
    },
    _cloneFieldState: viewContextCoreMethods._cloneFieldState,
    _cloneObsData: viewContextCoreMethods._cloneObsData,
    _cloneVarData: viewContextCoreMethods._cloneVarData,
    _buildContextFromCurrent: viewContextCoreMethods._buildContextFromCurrent,
    _syncActiveContext: viewContextCoreMethods._syncActiveContext,
    setActiveView: viewContextCoreMethods.setActiveView,
    clearSnapshotViews: viewContextCoreMethods.clearSnapshotViews,
    setCellVisibility: DataStateFilterMethods.prototype.setCellVisibility,
    computeGlobalVisibility:
      DataStateFilterMethods.prototype.computeGlobalVisibility,
    _applyOverlaysToFields:
      FieldOverlayInternalMethods.prototype._applyOverlaysToFields,
    _injectUserDefinedFields() {},
    _ensureActiveSelectionNotDeleted() {},
    _reinitializeActiveField() {},
    _rebuildLabelLayerFromCentroids() {},
    _pushColorsToViewer() {},
    _pushTransparencyToViewer() {},
    _pushOutliersToViewer() {},
    _pushCentroidsToViewer() {},
    _pushOutlierThresholdToViewer() {},
    getCurrentOutlierThreshold() {
      return 1;
    },
    isOutlierFilterEnabledForActiveField() {
      return false;
    },
    _updateActiveCategoryCounts() {
      return false;
    },
    updateFilterSummary() {},
    _notifyVisibilityChange() {},
    emit() {},
  };

  const liveMask = Uint8Array.from(state.cellVisibilityMask);
  const liveContext = state._buildContextFromCurrent('live', {
    cloneArrays: true,
  });
  state.cellVisibilityMask = Uint8Array.from([1, 0, 1, 1]);
  const snapshotContext = state._buildContextFromCurrent('snapshot-1', {
    cloneArrays: true,
  });
  state.cellVisibilityMask = Uint8Array.from(liveMask);
  state.viewContexts.set('live', liveContext);
  state.viewContexts.set('snapshot-1', snapshotContext);

  const liveMaskBeforeSwitch = state.cellVisibilityMask;
  assert.equal(state.setActiveView('snapshot-1'), 'snapshot-1');
  assert.deepEqual(Array.from(state.cellVisibilityMask), [1, 0, 1, 1]);
  // Masks move rather than copy: the active view's context shares the state's
  // mask, and the outgoing view keeps the array the state stopped writing to.
  assert.strictEqual(
    state.cellVisibilityMask,
    state.viewContexts.get('snapshot-1').cellVisibilityMask,
  );
  assert.strictEqual(
    state.viewContexts.get('live').cellVisibilityMask,
    liveMaskBeforeSwitch,
  );
  assert.notStrictEqual(state.cellVisibilityMask, liveMaskBeforeSwitch);

  state.setCellVisibility([3], false);
  assert.deepEqual(Array.from(state.categoryTransparency), [1, 0, 1, 0]);
  assert.deepEqual(
    Array.from(state.viewContexts.get('snapshot-1').cellVisibilityMask),
    [1, 0, 1, 0],
  );

  assert.equal(state.setActiveView('live'), 'live');
  state.computeGlobalVisibility();
  assert.deepEqual(Array.from(state.cellVisibilityMask), [1, 1, 0, 1]);
  assert.deepEqual(Array.from(state.categoryTransparency), [1, 1, 0, 1]);

  assert.equal(state.setActiveView('snapshot-1'), 'snapshot-1');
  state.computeGlobalVisibility();
  assert.deepEqual(Array.from(state.cellVisibilityMask), [1, 0, 1, 0]);
  assert.deepEqual(Array.from(state.categoryTransparency), [1, 0, 1, 0]);

  const activeViewBeforeFailure = state.activeViewId;
  const activeMaskBeforeFailure = state.cellVisibilityMask;
  const activeMaskValuesBeforeFailure = Array.from(state.cellVisibilityMask);
  const liveContextMaskBeforeFailure =
    state.viewContexts.get('live').cellVisibilityMask;
  const snapshotContextMaskBeforeFailure =
    state.viewContexts.get('snapshot-1').cellVisibilityMask;

  assert.throws(
    () => state.setActiveView(''),
    { code: 'view-context-active-id' },
  );
  assert.throws(
    () => state.setActiveView('missing-view'),
    { code: 'view-context-missing' },
  );
  assert.throws(
    () => state.setActiveView(1),
    { code: 'view-context-active-id' },
  );
  assert.equal(state.activeViewId, activeViewBeforeFailure);
  assert.strictEqual(state.cellVisibilityMask, activeMaskBeforeFailure);
  assert.deepEqual(
    Array.from(state.cellVisibilityMask),
    activeMaskValuesBeforeFailure,
  );
  assert.strictEqual(
    state.viewContexts.get('live').cellVisibilityMask,
    liveContextMaskBeforeFailure,
  );
  assert.strictEqual(
    state.viewContexts.get('snapshot-1').cellVisibilityMask,
    snapshotContextMaskBeforeFailure,
  );

  state.clearSnapshotViews();
  assert.equal(state.activeViewId, 'live');
  assert.deepEqual([...state.viewContexts.keys()], ['live']);
  assert.deepEqual(Array.from(state.cellVisibilityMask), [1, 1, 0, 1]);
  assert.deepEqual(Array.from(state.categoryTransparency), [1, 1, 0, 1]);
});

test('visibility preflight rejects corrupt codes before changing view transparency', () => {
  const categoryField = exactCategoryMetadata({
    key: 'cell_type',
    kind: 'category',
    categories: ['alpha', 'beta'],
    codes: Uint8Array.from([0, 2]),
    loaded: true,
  });
  categoryField._categoryVisible = visibleOf([true, false]);
  const previousTransparency = Uint8Array.from([0, 1]);
  const state = Object.assign(
    Object.create(DataStateFilterMethods.prototype),
    {
      pointCount: 2,
      obsData: { fields: [categoryField] },
      varData: { fields: [] },
      activeFieldSource: null,
      activeFieldIndex: -1,
      activeVarFieldIndex: -1,
      categoryTransparency: previousTransparency,
      cellVisibilityMask: Uint8Array.from([1, 1]),
      colorsArray: new Uint8Array(8),
      ensureCategoryMetadata:
        DataStateColorMethods.prototype.ensureCategoryMetadata,
      isOutlierFilterEnabledForActiveField() {
        return false;
      },
    },
  );

  assert.throws(
    () => state.computeGlobalVisibility(),
    { code: 'category-code-outside' },
  );
  assert.deepEqual(
    Array.from(state.categoryTransparency),
    [0, 1],
  );
});

test('category editing rejects non-typed codes before mutating its source field', () => {
  const sourceField = {
    key: 'cell_type',
    kind: 'category',
    categories: ['alpha', 'beta'],
    codes: [0, 1],
    _isDeleted: false,
    _isUserDefined: false,
  };
  const state = Object.assign(
    Object.create(FieldCategoryOpsMethods.prototype),
    {
      pointCount: 2,
      obsData: { fields: [sourceField] },
    },
  );

  assert.throws(
    () => state.deleteCategoryToUnassigned(0, 0, {
      editInPlace: false,
      unassignedLabel: 'unassigned',
    }),
    { code: 'category-edit-codes' },
  );
  assert.deepEqual(sourceField.categories, ['alpha', 'beta']);
  assert.deepEqual(sourceField.codes, [0, 1]);
  assert.equal(sourceField._isDeleted, false);
});

test('category transforms preserve primitive identity and reject corrupt codes', () => {
  const deleted = buildDeleteToUnassignedTransform(
    [0, false, 'unassigned'],
    0,
    { unassignedLabel: 'unassigned' },
  );
  assert.deepEqual(deleted.categories, [false, 'unassigned']);
  assert.deepEqual(Array.from(deleted.mapping), [1, 0, 1]);
  assert.deepEqual(
    Array.from(applyCategoryIndexMapping(
      Uint8Array.from([0, 1, 2, 255]),
      deleted.mapping,
      deleted.categories.length,
    )),
    [1, 0, 1, 255],
  );

  const merged = buildMergeCategoriesTransform(
    [0, false, '0'],
    1,
    2,
  );
  assert.deepEqual(merged.categories, [0, '0']);
  assert.deepEqual(Array.from(merged.mapping), [0, 1, 1]);
  assert.throws(
    () => applyCategoryIndexMapping(
      Uint8Array.from([0, 3]),
      merged.mapping,
      merged.categories.length,
    ),
    { code: 'category-code-outside' },
  );
  assert.throws(
    () => buildDeleteToUnassignedTransform(
      ['A'],
      0,
      { unassignedLabel: ' Unassigned ' },
    ),
    { code: 'category-unassigned-label' },
  );
});

test('highlight-page fields require exact labels and serialize the valid current schema', () => {
  const registry = new UserDefinedFieldsRegistry();
  const state = {
    pointCount: 4,
    highlightPages: [
      {
        id: 'activated',
        highlightedGroups: [{
          enabled: true,
          cellIndices: Uint32Array.from([0, 2]),
        }],
      },
      {
        id: 'resting',
        highlightedGroups: [{
          enabled: true,
          cellIndices: [1],
        }],
      },
    ],
    getHighlightPageColor: pageId => ({ activated: '#dc2626', resting: '#16a34a' })[pageId],
    dimensionManager: residentLayoutManager(Float32Array.from([
          0, 0,
          1, 0,
          0, 1,
          1, 1,
        ])),
  };

  assert.throws(
    () => registry.createFromPages({
      key: 'activation',
      pages: [{ pageId: 'activated' }],
      uncoveredLabel: 'Uncovered',
      overlapStrategy: OverlapStrategy.FIRST,
      overlapLabel: '',
      intersectionLabels: {},
    }, state),
    { code: 'page-field-page' },
  );
  assert.equal(registry.getAllFields().length, 0);

  const created = registry.createFromPages({
    key: 'activation',
    pages: [
      { pageId: 'activated', label: 'Activated' },
      { pageId: 'resting', label: 'Resting' },
    ],
    uncoveredLabel: 'Uncovered',
    overlapStrategy: OverlapStrategy.FIRST,
    overlapLabel: '',
    intersectionLabels: {},
  }, state);

  assert.deepEqual(
    created.field.categories,
    ['Activated', 'Resting', 'Uncovered'],
  );
  assert.deepEqual(Array.from(created.field.codes), [0, 1, 0, 2]);
  assert.equal(created.conflicts, 0);
  assert.equal(created.uncoveredCount, 1);

  const [item] = overlaysOf(registry, 4).userFields;
  assert.equal(item.id, created.id);
  assert.equal(item.source, FieldSource.OBS);
  assert.equal(item.kind, 'category');
  assert.ok(item.codes.values instanceof Uint8Array);
  assert.equal(item.codes.cells, null, 'every cell of the dataset holds a code');
  assert.deepEqual(Array.from(item.codes.values), [0, 1, 0, 2]);
  assert.deepEqual(item.sourcePages, [
    { pageId: 'activated', label: 'Activated' },
    { pageId: 'resting', label: 'Resting' },
  ]);
  // Each page's category opens in its page's color (one color for one
  // page, as the builder previews it); the cells on no page take the category
  // palette's color of their place. A session keeps them.
  const hex = rgb => `#${rgb.map(channel => Math.round(channel * 255).toString(16).padStart(2, '0')).join('')}`;
  assert.deepEqual(created.field.palette.map(hex), ['#dc2626', '#16a34a', hex(getCategoryColor(2))]);
  assert.deepEqual(item.palette, ['#dc2626', '#16a34a', hex(getCategoryColor(2))]);
});

test('intersection fields require every exact user label and never invent or rename categories', () => {
  const registry = new UserDefinedFieldsRegistry();
  const state = {
    pointCount: 4,
    highlightPages: [
      {
        id: 'a',
        highlightedGroups: [{
          enabled: true,
          cellIndices: Uint32Array.from([0, 2]),
        }],
      },
      {
        id: 'b',
        highlightedGroups: [{
          enabled: true,
          cellIndices: Uint32Array.from([1, 2]),
        }],
      },
    ],
    getHighlightPageColor: () => '#2563eb',
    dimensionManager: residentLayoutManager(Float32Array.from([
          0, 0,
          1, 0,
          0, 1,
          1, 1,
        ])),
  };
  const options = {
    key: 'intersection',
    pages: [
      { pageId: 'a', label: 'A' },
      { pageId: 'b', label: 'B' },
    ],
    uncoveredLabel: 'Uncovered',
    overlapStrategy: OverlapStrategy.INTERSECTIONS,
    overlapLabel: '',
    intersectionLabels: {},
  };

  assert.throws(
    () => registry.createFromPages(options, state),
    { code: 'user-field-intersection-labels' },
  );
  assert.equal(registry.getAllFields().length, 0);

  const created = registry.createFromPages({
    ...options,
    intersectionLabels: { '0+1': 'Both' },
  }, state);
  assert.deepEqual(
    created.field.categories,
    ['A', 'B', 'Both', 'Uncovered'],
  );
  assert.deepEqual(Array.from(created.field.codes), [0, 1, 2, 3]);
  assert.equal(created.conflicts, 1);
  assert.equal(created.uncoveredCount, 1);

  const duplicateRegistry = new UserDefinedFieldsRegistry();
  assert.throws(
    () => duplicateRegistry.createFromPages({
      ...options,
      intersectionLabels: { '0+1': 'A' },
    }, state),
    { code: 'page-field-intersection-label-twice' },
  );
  assert.equal(duplicateRegistry.getAllFields().length, 0);
});

test('highlight-page creation rejects duplicate visible field names before registry mutation', () => {
  let registryCalls = 0;
  const state = Object.assign(
    Object.create(FieldCategoryOpsMethods.prototype),
    {
      obsData: {
        fields: [{ key: 'existing', kind: 'category' }],
      },
      _userDefinedFields: {
        createFromPages() {
          registryCalls += 1;
          throw new Error('registry must not be reached');
        },
      },
    },
  );
  assert.throws(
    () => state.createCategoricalFromPages({
      key: 'existing',
      pages: [{ pageId: 'a', label: 'A' }],
      uncoveredLabel: '',
      overlapStrategy: OverlapStrategy.FIRST,
      overlapLabel: '',
      intersectionLabels: {},
    }),
    { code: 'field-name-taken' },
  );
  assert.equal(registryCalls, 0);
  assert.equal(state.obsData.fields.length, 1);
});

test('user-defined categorical state preserves exact primitive category identity', async () => {
  const registry = new UserDefinedFieldsRegistry();
  const state = {
    pointCount: 3,
    dimensionManager: residentLayoutManager(Float32Array.from([
          0, 0,
          1, 0,
          0, 1,
        ])),
  };
  const categories = [0, false, '0'];
  const created = registry.createFromCategoricalCodes({
    key: 'primitive_groups',
    categories,
    codes: Uint8Array.from([0, 1, 2]),
    source: FieldSource.OBS,
  }, state);

  assert.deepEqual(created.field.categories, categories);
  assert.deepEqual(
    created.field.centroidsByLayout.get('X_umap_2d').map(centroid => centroid.category),
    categories,
  );
  const value = overlaysOf(registry, 3);
  assert.deepEqual(value.userFields[0].categories, categories);
  // The field-overlays state carries codes, never centroids.
  for (const key of ['centroidsByLayout', 'centroidsByDim', 'normalizedLayouts', 'normalizedDims']) {
    assert.equal(Object.hasOwn(value.userFields[0], key), false, key);
  }

  // Put back on a page that never had it: the same labels, and centroids
  // computed again from the codes, named by those labels.
  const { state: restoredState, viewer } = headlessState(3, residentLayoutManager(Float32Array.from([
    0, 0,
    1, 0,
    0, 1,
  ])));
  await createFieldOverlaysDomain({ state: restoredState, viewer, refreshUi: () => {} })
    .restore(structuredClone(value));
  const restored = restoredState.getUserDefinedFieldsRegistry().getField(created.id);
  assert.deepEqual(restored.categories, categories);
  assert.deepEqual(
    restored.centroidsByLayout.get('X_umap_2d').map(centroid => centroid.category),
    categories,
  );
  assert.throws(
    () => registry.createFromCategoricalCodes({
      key: 'invalid_groups',
      categories: [Number.NaN],
      codes: Uint8Array.from([0, 0, 0]),
      source: FieldSource.OBS,
    }, state),
    { code: 'category-label-number' },
  );
  assert.equal(registry.getAllFields().length, 1);
});

test('categorical upsert replaces stale derived metadata as one exact update', () => {
  const registry = new UserDefinedFieldsRegistry();
  let visibilityPasses = 0;
  const state = Object.assign(
    Object.create(FieldOverlayPublicMethods.prototype),
    {
      pointCount: 2,
      dimensionManager: residentLayoutManager(Float32Array.from([
            0, 0,
            1, 1,
          ])),
      _userDefinedFields: registry,
      ensureCategoryMetadata:
        DataStateColorMethods.prototype.ensureCategoryMetadata,
      _userDefinedFieldCopies:
        FieldOverlayInternalMethods.prototype._userDefinedFieldCopies,
      _publishUserDefinedCategorical:
        FieldOverlayInternalMethods.prototype._publishUserDefinedCategorical,
      _redrawViewsUsingUserDefinedField:
        FieldOverlayInternalMethods.prototype._redrawViewsUsingUserDefinedField,
      computeGlobalVisibility() {
        visibilityPasses++;
      },
      _syncActiveContext() {},
      _notifyFieldChange() {},
    },
  );
  const created = registry.createFromCategoricalCodes({
    key: 'consensus',
    categories: ['Old'],
    codes: Uint8Array.from([0, 0]),
    source: FieldSource.OBS,
    meta: {
      _sourceField: {
        kind: 'community-annotation',
        sourceKey: 'cell_type',
        sourceIndex: 0,
      },
      _operation: {
        type: 'community-consensus',
        revision: 1,
      },
    },
  }, state);
  state.obsData = { fields: [created.field] };
  state.ensureCategoryMetadata(created.field);
  withCategoryColor(created.field, 0, [0.2, 0.3, 0.4]);
  withCategoryVisibility(created.field, 0, false);
  const staleNormalizedLayouts = created.field._normalizedLayouts;
  assert.deepEqual([...staleNormalizedLayouts], ['X_umap_2d']);
  created.field._categoryCounts = {
    visible: [2],
    total: [2],
    visibleTotal: 2,
  };

  const result = state.upsertUserDefinedCategoricalField({
    key: 'consensus',
    categories: ['Old', 'New'],
    codes: Uint8Array.from([0, 1]),
    meta: {
      _sourceField: {
        kind: 'community-annotation',
        sourceKey: 'cell_type',
        sourceIndex: 0,
      },
      _operation: {
        type: 'community-consensus',
        revision: 2,
      },
    },
  });

  assert.deepEqual(result, {
    fieldIndex: 0,
    key: 'consensus',
    updatedInPlace: true,
  });
  assert.deepEqual(created.field.categories, ['Old', 'New']);
  assert.deepEqual(Array.from(created.field.codes), [0, 1]);
  assert.deepEqual(rgbAt(created.field, 0), drawn([0.2, 0.3, 0.4]));
  assert.equal(created.field._categoryVisible[0], 0);
  assert.equal(created.field._categoryVisible[1], 1);
  assert.equal(created.field._categoryColors.length, 2 * 3);
  // The upsert's centroids come from the resident normalized positions, so
  // they are recorded as normalized in a fresh set, never the stale one.
  assert.deepEqual([...created.field._normalizedLayouts], ['X_umap_2d']);
  assert.notStrictEqual(created.field._normalizedLayouts, staleNormalizedLayouts);
  assert.deepEqual(
    created.field.centroidsByLayout.get('X_umap_2d').map(centroid => centroid.position),
    [[0, 0], [1, 1]],
  );
  assert.equal(created.field._categoryCounts, undefined);
  assert.equal(created.field._operation.revision, 2);
  assert.strictEqual(registry.getField(created.id), created.field);
  // The view hides 'Old', so which of its cells are shown is counted again
  // from the new codes.
  assert.equal(visibilityPasses, 1);

  const categoriesBeforeFailure = [...created.field.categories];
  const codesBeforeFailure = created.field.codes;
  assert.throws(
    () => state.upsertUserDefinedCategoricalField({
      key: 'consensus',
      categories: ['Old', 'New'],
      codes: Uint8Array.from([0, 2]),
    }),
    { code: 'field-code-outside' },
  );
  assert.deepEqual(created.field.categories, categoriesBeforeFailure);
  assert.strictEqual(created.field.codes, codesBeforeFailure);
  assert.throws(
    () => registry.updateField(created.id, { unsupported: true }),
    { code: 'user-field-update-key' },
  );
});

test('community merge traversal is deterministic and rejects duplicate or cyclic edges', () => {
  const mergeA = {
    fromSuggestionId: 'suggestion-a',
    intoSuggestionId: 'suggestion-b',
  };
  const mergeB = {
    fromSuggestionId: 'suggestion-b',
    intoSuggestionId: 'suggestion-target',
  };
  const unrelated = {
    fromSuggestionId: 'unrelated-a',
    intoSuggestionId: 'unrelated-b',
  };
  const traversal = buildMergeTraversal({
    targetSuggestionId: 'suggestion-target',
    merges: [mergeB, unrelated, mergeA],
  });
  assert.deepEqual(
    traversal.steps.map(step => [
      step.fromSuggestionId,
      step.intoSuggestionId,
      step.merge,
    ]),
    [
      ['suggestion-a', 'suggestion-b', mergeA],
      ['suggestion-b', 'suggestion-target', mergeB],
    ],
  );

  assert.throws(
    () => buildMergeTraversal({
      targetSuggestionId: 'suggestion-target',
      merges: [mergeA, { ...mergeA }],
    }),
    { code: 'merge-source-twice' },
  );
  assert.throws(
    () => buildMergeTraversal({
      targetSuggestionId: 'suggestion-target',
      merges: [
        {
          fromSuggestionId: 'cycle-a',
          intoSuggestionId: 'cycle-b',
        },
        {
          fromSuggestionId: 'cycle-b',
          intoSuggestionId: 'cycle-a',
        },
      ],
    }),
    { code: 'merge-cycle' },
  );
});

test('syncing the active view shares its per-cell arrays instead of copying them', () => {
  // Coloring, filtering and centroid changes each sync the active context; a
  // copy of every per-cell array per sync was the dominant transient memory
  // while one large dataset loaded.
  const pointCount = 3;
  const live = { id: 'live' };
  const state = {
    activeViewId: 'live',
    viewContexts: new Map([['live', live]]),
    obsData: { fields: [] },
    varData: null,
    activeFieldIndex: -1,
    activeVarFieldIndex: -1,
    activeFieldSource: null,
    activeDimensionLevel: 2,
    colorsArray: new Uint8Array(pointCount * 4),
    categoryTransparency: new Uint8Array(pointCount),
    cellVisibilityMask: new Uint8Array(pointCount),
    centroidPositions: new Float32Array(3),
    centroidColors: new Uint8Array(4),
    centroidLabels: [],
    filteredCount: { shown: pointCount, total: pointCount },
    _cloneFieldState: viewContextCoreMethods._cloneFieldState,
    _cloneObsData: viewContextCoreMethods._cloneObsData,
    _cloneVarData: viewContextCoreMethods._cloneVarData,
  };
  viewContextCoreMethods._syncActiveContext.call(state);
  for (const key of [
    'colorsArray',
    'categoryTransparency',
    'cellVisibilityMask',
    'centroidPositions',
    'centroidColors',
  ]) {
    assert.strictEqual(live[key], state[key], key);
  }
});

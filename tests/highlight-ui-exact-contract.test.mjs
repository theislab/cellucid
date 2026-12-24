import assert from 'node:assert/strict';
import test from 'node:test';

import { getNotificationCenter } from '../assets/js/app/notification-center.js';
import { initHighlightControls } from '../assets/js/app/ui/modules/highlight-controls.js';
import { initAnnotationSelection } from '../assets/js/app/ui/modules/highlight/annotation-selection.js';
import { initContinuousSelectionPreview } from '../assets/js/app/ui/modules/highlight/continuous-selection-preview.js';
import { initHighlightPagesUI } from '../assets/js/app/ui/modules/highlight/highlight-pages-ui.js';
import { initHighlightSelectionTools } from '../assets/js/app/ui/modules/highlight/highlight-selection-tools.js';
import { initHighlightSummaryUI } from '../assets/js/app/ui/modules/highlight/highlight-summary-ui.js';
import { initLassoSelection } from '../assets/js/app/ui/modules/highlight/lasso-selection.js';
import { initHighlightModeUI } from '../assets/js/app/ui/modules/highlight/mode-ui.js';
import { createHighlightSelectionState } from '../assets/js/app/ui/modules/highlight/selection-state.js';
import { initHighlightSelectionSync } from '../assets/js/app/ui/modules/highlight/selection-sync.js';
import { highlightStateMethods } from '../assets/js/app/state/managers/highlight-manager.js';
import { provideHighlightActions } from '../assets/js/app/ui/modules/highlight/highlight-actions.js';
import { createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { getActionCatalog, getActions } from '../assets/js/app/actions/index.js';
import { provideStubHighlightActions, settleActions, withHighlightPage } from './helpers/highlight-state-pages.mjs';
import { viewContextCoreMethods } from '../assets/js/app/state/managers/view-context-core.js';
import { createHighlightsDomain } from '../assets/js/app/state/domains/highlights.js';
import { createCellIdentity } from '../assets/js/data/cell-identity.js';
import { createSelectModeDom } from './helpers/select-mode-dom.mjs';

function createDocumentStub() {
  const elements = new Map();
  return {
    addEventListener() {},
    body: {
      appendChild(element) {
        elements.set(element.id, element);
      }
    },
    createElement() {
      return {
        id: '',
        style: {},
        remove() {
          elements.delete(this.id);
        }
      };
    },
    getElementById(id) {
      return elements.get(id) ?? null;
    }
  };
}

function withDocument(documentStub, callback) {
  const previousDocument = globalThis.document;
  globalThis.document = documentStub;
  try {
    return callback();
  } finally {
    if (previousDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = previousDocument;
    }
  }
}

function createModeButton(mode, pressed = false) {
  const attributes = new Map([
    ['aria-pressed', pressed ? 'true' : 'false']
  ]);
  const listeners = new Map();
  return {
    dataset: { mode },
    addEventListener(type, listener, options = {}) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(listener);
      if (options.signal) {
        options.signal.addEventListener('abort', () => {
          const remaining = (listeners.get(type) ?? [])
            .filter(candidate => candidate !== listener);
          listeners.set(type, remaining);
        }, { once: true });
      }
    },
    dispatch(type) {
      for (const listener of [...(listeners.get(type) ?? [])]) {
        listener({ target: this });
      }
    },
    listeners(type) {
      return [...(listeners.get(type) ?? [])];
    },
    getAttribute(name) {
      return attributes.get(name) ?? null;
    },
    setAttribute(name, value) {
      attributes.set(name, value);
    }
  };
}

function createEventElement() {
  const listeners = new Map();
  return {
    children: [],
    dataset: {},
    style: {},
    attributes: {},
    parentElement: null,
    className: '',
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    addEventListener(name, listener) {
      listeners.set(name, listener);
    },
    appendChild(child) {
      child.parentElement = this;
      this.children.push(child);
      return child;
    },
    replaceChildren(...children) {
      this.children = [];
      for (const child of children) this.appendChild(child);
    },
    contains(node) {
      for (let current = node; current; current = current.parentElement) {
        if (current === this) return true;
      }
      return false;
    },
    closest(selector) {
      const className = selector.slice(1);
      for (let current = this; current; current = current.parentElement) {
        if (String(current.className).split(/\s+/).includes(className)) {
          return current;
        }
      }
      return null;
    },
    dispatch(name, event = {}) {
      return listeners.get(name)(event);
    }
  };
}

function createModeViewer() {
  return {
    cancelAnnotationSelection() {},
    cancelKnnSelection() {},
    cancelLassoSelection() {},
    cancelProximitySelection() {},
    cancelUnifiedSelection() {},
    getUnifiedSelectionState() {
      return {
        inProgress: false,
        stepCount: 0,
        candidateCount: 0,
        candidates: new Uint32Array(0)
      };
    },
    isKnnEdgesLoaded() {
      return true;
    },
    restoreUnifiedState() {},
    setKnnEnabled() {},
    setLassoEnabled() {},
    setLassoShape() {},
    setProximityEnabled() {},
    setSelectMode() {}
  };
}

function createCategoryHighlightState() {
  const field = {
    key: 'kind',
    kind: 'category',
    categories: ['normal', '', ' x ', 0, false],
    codes: Uint8Array.from([0, 1, 2, 3, 4])
  };
  const page = {
    id: 'page_1',
    name: 'Page 1',
    color: '#2563eb',
    highlightedGroups: []
  };
  const state = {
    pointCount: 5,
    cellIdentity: createCellIdentity({ nObs: 5 }),
    obsData: { fields: [field] },
    varData: { fields: [] },
    categoryTransparency: Uint8Array.from([1, 1, 1, 1, 1]),
    highlightPages: [page],
    activePageId: page.id,
    _highlightIdCounter: 0,
    _highlightPageIdCounter: 1,
    addHighlightFromCategory: highlightStateMethods.addHighlightFromCategory,
    getCellIndicesForCategory:
      highlightStateMethods.getCellIndicesForCategory,
    getHighlightPages() {
      return this.highlightPages;
    },
    // The field is held already; a restore that needs its codes asks for it.
    async ensureFieldLoaded(fieldIndex) {
      return this.obsData.fields[fieldIndex];
    },
    getActivePageId() {
      return this.activePageId;
    },
    getHighlightedGroups() {
      return this.highlightPages[0].highlightedGroups;
    },
    getHighlightedCellCount() {
      return this.highlightPages[0].highlightedGroups.length;
    },
    getTotalHighlightedCellCount() {
      return this.highlightPages[0].highlightedGroups.length;
    },
    getActivePage() {
      return this.highlightPages[0];
    },
    cellsKnownInColumn: () => null,
    _recomputeHighlightArray() {},
    _notifyHighlightPageChange() {},
    _notifyHighlightChange() {}
  };
  Object.defineProperty(state, 'highlightedGroups', {
    get() {
      return this.highlightPages[0].highlightedGroups;
    },
    set(groups) {
      this.highlightPages[0].highlightedGroups = groups;
    }
  });
  return state;
}

test('category highlights preserve primitive identity through save, restore, and summary rendering', async () => {
  const sourceState = createCategoryHighlightState();
  for (let categoryIndex = 0; categoryIndex < 5; categoryIndex++) {
    sourceState.addHighlightFromCategory(0, categoryIndex, 'obs');
  }

  const expectedLabels = [
    'kind: normal',
    // Named as every place names a category (`categoryDisplayName`): an empty one as (empty).
    'kind: (empty)',
    'kind: " x "',
    'kind: 0',
    'kind: false'
  ];
  const expectedCategoryNames = ['normal', '', ' x ', 0, false];
  assert.deepEqual(
    sourceState.getHighlightedGroups().map(group => group.label),
    expectedLabels
  );
  assert.deepEqual(
    sourceState.getHighlightedGroups().map(group => group.categoryName),
    expectedCategoryNames
  );

  // Kept and put back through the highlights state domain, the way a
  // session file and the history keep them (a copy of the value).
  const saved = structuredClone(
    createHighlightsDomain({ state: sourceState, refreshUi() {} }).capture()
  );
  assert.deepEqual(
    saved.pages[0].groups.map(group => group.category),
    expectedCategoryNames
  );
  const restoredState = createCategoryHighlightState();
  await createHighlightsDomain({ state: restoredState, refreshUi() {} }).restore(saved);

  const restoredGroups = restoredState.getHighlightedGroups();
  assert.deepEqual(
    restoredGroups.map(group => group.label),
    expectedLabels
  );
  assert.deepEqual(
    restoredGroups.map(group => group.categoryName),
    expectedCategoryNames
  );
  assert.ok(
    restoredGroups.every(group => group.cellIndices instanceof Uint32Array)
  );

  const countEl = createEventElement();
  const groupsEl = createEventElement();
  const clearButton = createEventElement();
  withDocument({
    createElement() {
      return createEventElement();
    }
  }, () => {
    const { renderHighlightSummary } = initHighlightSummaryUI({
      state: restoredState,
      dom: {
        countEls: [countEl],
        groupsEl,
        clearButtons: [clearButton]
      }
    });
    renderHighlightSummary();
  });
  assert.equal(groupsEl.children.length, expectedLabels.length);
  assert.deepEqual(
    groupsEl.children.map(item => item.children[1].textContent),
    expectedLabels
  );

  // Two cells open of the five: a highlight whose cell is closed stays, and says so where its count stands.
  const fewer = createCategoryHighlightState();
  const kept = Uint32Array.of(0, 3);
  Object.assign(fewer, { pointCount: 2, cellIdentity: createCellIdentity({ nObs: 5, kept }), categoryTransparency: Uint8Array.of(1, 1) });
  fewer.obsData.fields[0].codes = Uint8Array.from(kept);
  await createHighlightsDomain({ state: fewer, refreshUi() {} }).restore(saved);
  const panel = { countEl: createEventElement(), groupsEl: createEventElement() };
  const draw = withDocument({ createElement: () => createEventElement() }, () => {
    const { renderHighlightSummary } = initHighlightSummaryUI({
      state: fewer, dom: { countEls: [panel.countEl], groupsEl: panel.groupsEl, clearButtons: [createEventElement()] }
    });
    renderHighlightSummary();
    return renderHighlightSummary;
  });
  const countOf = item => item.children.find(child => String(child.className).split(/\s+/).includes('list-item-count')).textContent;
  assert.deepEqual(panel.groupsEl.children.map(countOf), ['1', '0 of 1 open', '0 of 1 open', '1', '0 of 1 open']);
  fewer.getHighlightedCellCount = fewer.getTotalHighlightedCellCount = () => 0;
  withDocument({ createElement: () => createEventElement() }, draw);
  assert.equal(panel.countEl.textContent, 'No highlighted cell is open');
});

test('category highlight creation rejects missing or invalid category state atomically', () => {
  const missingSourceState = createCategoryHighlightState();
  assert.throws(
    () => missingSourceState.addHighlightFromCategory(0, 0),
    { code: 'highlight-field-source' }
  );
  assert.equal(missingSourceState._highlightIdCounter, 0);
  assert.deepEqual(missingSourceState.getHighlightedGroups(), []);

  const invalidCategoryState = createCategoryHighlightState();
  invalidCategoryState.obsData.fields[0].categories[0] = null;
  let queryCount = 0;
  invalidCategoryState.getCellIndicesForCategory = () => {
    queryCount += 1;
    return [0];
  };
  assert.throws(
    () => invalidCategoryState.addHighlightFromCategory(0, 0, 'obs'),
    { code: 'highlight-category-value' }
  );
  assert.equal(queryCount, 0);
  assert.equal(invalidCategoryState._highlightIdCounter, 0);
  assert.deepEqual(invalidCategoryState.getHighlightedGroups(), []);
});

test('highlight synchronization follows exact active-view LOD events and unsubscribes once', () => {
  const stateListeners = new Map();
  const unsubscribed = [];
  let groups = [];
  const state = {
    activeViewId: 'live',
    highlightArray: Uint8Array.from([0, 255]),
    getActiveViewId() {
      return this.activeViewId;
    },
    getHighlightedGroups() {
      return groups;
    },
    on(eventName, listener) {
      stateListeners.set(eventName, listener);
      return () => {
        unsubscribed.push(eventName);
      };
    }
  };
  let lodListener = null;
  const viewer = {
    onLodChanged(listener) {
      lodListener = listener;
      return () => {
        unsubscribed.push('lod');
      };
    }
  };
  let summaryRenders = 0;
  let pageRenders = 0;
  const sync = initHighlightSelectionSync({
    state,
    viewer,
    renderHighlightSummary() {
      summaryRenders += 1;
    },
    renderHighlightPages() {
      pageRenders += 1;
    }
  });

  lodListener(Object.freeze({
    dimensionLevel: 2,
    geometryGeneration: 1,
    lodLevel: 2,
    viewId: 'snapshot_1'
  }));
  lodListener(Object.freeze({
    dimensionLevel: 2,
    geometryGeneration: 1,
    lodLevel: 2,
    viewId: 'live'
  }));
  assert.equal(summaryRenders, 0);

  groups = [{ id: 'highlight_1' }];
  lodListener(Object.freeze({
    dimensionLevel: 3,
    geometryGeneration: 2,
    lodLevel: 3,
    viewId: 'live'
  }));
  assert.equal(summaryRenders, 1);

  assert.throws(
    () => lodListener({
      dimensionLevel: 2,
      geometryGeneration: 3,
      lodLevel: 4,
      viewId: 'live'
    }),
    { code: 'highlight-lod-frozen' }
  );

  stateListeners.get('highlight:changed')();
  assert.equal(summaryRenders, 2);
  assert.equal(pageRenders, 1);

  stateListeners.get('page:changed')();
  assert.equal(summaryRenders, 3);
  assert.equal(pageRenders, 2);

  // Another embedding places other cells, so the count of the cells drawn is written again: the active view's only.
  stateListeners.get('view:representation-changed')({ viewId: 'snapshot_1' });
  assert.equal(summaryRenders, 3);
  stateListeners.get('view:representation-changed')({ viewId: 'live' });
  assert.equal(summaryRenders, 4);

  sync.destroy();
  sync.destroy();
  assert.deepEqual(
    unsubscribed.sort(),
    ['highlight:changed', 'lod', 'page:changed', 'view:representation-changed']
  );
});

test('selection-tool destruction retires subscriptions and fences retained callbacks', () => {
  const stateListeners = new Map();
  const viewerCallbacks = new Map();
  const unsubscribeCalls = [];
  const mutations = [];
  const state = withHighlightPage({
    pointCount: 8,
    activeFieldIndex: -1,
    activeFieldSource: null,
    activeVarFieldIndex: -1,
    addHighlightDirect() {
      mutations.push('add');
      return null;
    },
    clearPreviewHighlight() {
      mutations.push('clear');
    },
    getActiveField() {
      return null;
    },
    getActiveViewId() {
      return 'live';
    },
    getCellIndicesForCategory() {
      return [];
    },
    getCellIndicesForRange() {
      return [];
    },
    // What a field's values are in (an annotation group on a gene names them).
    getLegendModel() { return { values: null }; },
    getFieldForView() {
      return null;
    },
    getHighlightedGroups() {
      return [];
    },
    on(eventName, listener) {
      stateListeners.set(eventName, listener);
      return () => unsubscribeCalls.push(eventName);
    },
    setPreviewHighlightFromIndices() {
      mutations.push('preview');
    }
  });
  const viewer = {
    cancelAnnotationSelection() {
      mutations.push('cancelAnnotation');
    },
    cancelKnnSelection() {
      mutations.push('cancelKnn');
    },
    cancelLassoSelection() {
      mutations.push('cancelLasso');
    },
    cancelProximitySelection() {
      mutations.push('cancelProximity');
    },
    cancelUnifiedSelection() {
      mutations.push('cancelUnified');
    },
    confirmAnnotationSelection() {
      mutations.push('confirmAnnotation');
    },
    confirmKnnSelection() {
      mutations.push('confirmKnn');
    },
    confirmLassoSelection() {
      mutations.push('confirmLasso');
    },
    confirmProximitySelection() {
      mutations.push('confirmProximity');
    },
    getUnifiedSelectionState() {
      return {
        inProgress: false,
        stepCount: 0,
        candidateCount: 0,
        candidates: new Uint32Array(0)
      };
    },
    getViewTransparency() {
      return new Float32Array();
    },
    onLodChanged(listener) {
      viewerCallbacks.set('lod', listener);
      return () => unsubscribeCalls.push('lod');
    },
    onPresentedLayoutChange(listener) {
      viewerCallbacks.set('presentedLayout', listener);
      return () => unsubscribeCalls.push('presentedLayout');
    },
    restoreKnnState() {},
    restoreLassoState() {},
    restoreProximityState() {},
    restoreUnifiedState() {},
    setKnnCallback(listener) {
      viewerCallbacks.set('knn', listener);
    },
    setKnnEnabled() {
      mutations.push('knnMode');
    },
    setKnnPreviewCallback(listener) {
      viewerCallbacks.set('knnPreview', listener);
    },
    setKnnStepCallback(listener) {
      viewerCallbacks.set('knnStep', listener);
    },
    setLassoCallback(listener) {
      viewerCallbacks.set('lasso', listener);
    },
    setLassoEnabled() {
      mutations.push('lassoMode');
    },
    setLassoShape() {},
    setLassoPreviewCallback(listener) {
      viewerCallbacks.set('lassoPreview', listener);
    },
    setLassoStepCallback(listener) {
      viewerCallbacks.set('lassoStep', listener);
    },
    setProximityCallback(listener) {
      viewerCallbacks.set('proximity', listener);
    },
    setSelectMode() {},
    setProximityEnabled() {
      mutations.push('proximityMode');
    },
    setProximityPreviewCallback(listener) {
      viewerCallbacks.set('proximityPreview', listener);
    },
    setProximityStepCallback(listener) {
      viewerCallbacks.set('proximityStep', listener);
    },
    setSelectionPreviewCallback(listener) {
      viewerCallbacks.set('continuousPreview', listener);
    },
    setSelectionStepCallback(listener) {
      viewerCallbacks.set('annotationStep', listener);
    },
    updateHighlight() {}
  };
  const buttons = [
    createModeButton('annotation', true),
    createModeButton('knn'),
    createModeButton('proximity'),
    createModeButton('lasso'),
    createModeButton('box')
  ];
  let summaryRenders = 0;
  let pageRenders = 0;

  withDocument(createDocumentStub(), () => {
    const tools = initHighlightSelectionTools({
      state,
      viewer,
      viewerHostSource: null,
      dom: {
        ...createSelectModeDom(),
        modeButtons: buttons,
        modeDescription: {
          innerHTML: '',
          parentElement: { appendChild() {} },
          style: {},
          textContent: ''
        }
      },
      renderHighlightSummary() {
        summaryRenders += 1;
      },
      renderHighlightPages() {
        pageRenders += 1;
      }
    });
    const retained = new Map(viewerCallbacks);
    const retainedModeListener = buttons[1].listeners('click')[0];
    mutations.length = 0;

    tools.destroy();
    tools.destroy();

    assert.deepEqual(
      unsubscribeCalls.sort(),
      [
        'highlight:changed',
        'lod',
        'page:changed',
        'presentedLayout',
        'view:representation-changed',
        'visibility:changed'
      ]
    );
    assert.equal(buttons[1].listeners('click').length, 0);

    stateListeners.get('highlight:changed')();
    stateListeners.get('page:changed')();
    retained.get('lod')({ malformed: true });
    retained.get('presentedLayout')({ panes: [{ viewId: 'live' }] });
    retained.get('annotationStep')({ malformed: true });
    retained.get('continuousPreview')({ malformed: true });
    retained.get('lasso')({ malformed: true });
    retained.get('lassoPreview')({ malformed: true });
    retained.get('lassoStep')({ malformed: true });
    retained.get('proximity')({ malformed: true });
    retained.get('proximityPreview')({ malformed: true });
    retained.get('proximityStep')({ malformed: true });
    retained.get('knn')({ malformed: true });
    retained.get('knnPreview')({ malformed: true });
    retained.get('knnStep')({ malformed: true });
    retainedModeListener();

    assert.deepEqual(mutations, []);
    assert.equal(summaryRenders, 0);
    assert.equal(pageRenders, 0);
  });
});

test('active-view switches invalidate visible-highlight counts for the new transparency scope', () => {
  const pointCount = 4;
  let visibilityEvents = 0;
  const state = {
    pointCount,
    obsData: { fields: [] },
    varData: { fields: [] },
    activeFieldIndex: -1,
    activeVarFieldIndex: -1,
    activeFieldSource: null,
    activeDimensionLevel: 2,
    activeViewId: 'live',
    colorsArray: new Uint8Array(pointCount * 4),
    categoryTransparency: Uint8Array.from([1, 1, 1, 1]),
    cellVisibilityMask: Uint8Array.from([1, 1, 1, 1]),
    centroidPositions: new Float32Array(),
    centroidColors: new Uint8Array(),
    centroidLabels: [],
    filteredCount: { shown: pointCount, total: pointCount },
    viewContexts: new Map(),
    dimensionManager: null,
    highlightArray: Uint8Array.from([255, 255, 0, 0]),
    _highlightedCellIndices: [0, 1],
    _cachedHighlightCount: null,
    _cachedHighlightLodMembership: null,
    _cachedHighlightPlaces: null,
    _cachedTotalHighlightCount: null,
    positionsArray: new Float32Array(pointCount * 2),
    viewer: {
      getCurrentLodMembership() {
        return null;
      },
      setViewLayout() {}
    },
    _cloneFieldState: viewContextCoreMethods._cloneFieldState,
    _cloneObsData: viewContextCoreMethods._cloneObsData,
    _cloneVarData: viewContextCoreMethods._cloneVarData,
    _buildContextFromCurrent: viewContextCoreMethods._buildContextFromCurrent,
    _syncActiveContext: viewContextCoreMethods._syncActiveContext,
    setActiveView: viewContextCoreMethods.setActiveView,
    getActiveViewId: viewContextCoreMethods.getActiveViewId,
    getHighlightedCellCount: highlightStateMethods.getHighlightedCellCount,
    _invalidateHighlightCountCache:
      highlightStateMethods._invalidateHighlightCountCache,
    getViewDimensionLevel() {
      return this.activeDimensionLevel;
    },
    _notifyVisibilityChange() {
      visibilityEvents += 1;
      this._invalidateHighlightCountCache(true);
    },
    _applyOverlaysToFields() {},
    _injectUserDefinedFields() {},
    _ensureActiveSelectionNotDeleted() {},
    _reinitializeActiveField() {},
    _rebuildLabelLayerFromCentroids() {},
    _pushColorsToViewer() {},
    _pushTransparencyToViewer() {},
    _pushCentroidsToViewer() {},
    updateFilterSummary() {}
  };

  const liveContext = state._buildContextFromCurrent('live', {
    cloneArrays: true
  });
  state.categoryTransparency = Uint8Array.from([0, 0, 1, 1]);
  state.cellVisibilityMask = Uint8Array.from([0, 0, 1, 1]);
  state.filteredCount = { shown: 2, total: pointCount };
  const snapshotContext = state._buildContextFromCurrent('snapshot_1', {
    cloneArrays: true
  });
  state.categoryTransparency = Uint8Array.from(
    liveContext.categoryTransparency
  );
  state.cellVisibilityMask = Uint8Array.from(liveContext.cellVisibilityMask);
  state.filteredCount = { ...liveContext.filteredCount };
  state.viewContexts.set('live', liveContext);
  state.viewContexts.set('snapshot_1', snapshotContext);

  state.setActiveView('snapshot_1');
  assert.equal(state.getHighlightedCellCount(), 0);
  state.setActiveView('live');
  assert.equal(state.getHighlightedCellCount(), 2);
  // Another embedding of the view, computed on some of the cells, gives cell 0 no place: it is not drawn.
  state.positionsArray = Float32Array.from([NaN, NaN, 0, 0, 0, 0, 0, 0]);
  assert.equal(state.getHighlightedCellCount(), 1);
  assert.equal(visibilityEvents, 2);
});

test('highlight controls reject missing current owners before touching UI state', () => {
  withDocument(createDocumentStub(), () => {
    assert.throws(
      () => initHighlightControls({
        state: {},
        viewer: {},
        dom: {},
        viewerHostSource: null
      }),
      { code: 'owner-method' }
    );
  });
});

test('highlight pages reject alternate page schemas before rebuilding the tab strip', () => {
  let appendedTabs = 0;
  const tabs = {
    innerHTML: '',
    appendChild() {
      appendedTabs += 1;
    },
    querySelectorAll() {
      return [];
    },
    setAttribute() {
    }
  };
  const addButton = {
    addEventListener() {}
  };
  const page = {
    id: 'page_1',
    name: 'Page 1',
    color: '#2563eb',
    highlightedGroups: [],
    legacyColor: '#000000'
  };
  const state = {
    ensureHighlightPage() {},
    getActivePageId() {
      return page.id;
    },
    getHighlightedCellCountForPage() {
      return 0;
    },
    getHighlightPages() {
      return [page];
    },
    renameHighlightPage() {},
    setHighlightPageColor() {},
    switchToPage() {}
  };

  withDocument({
    addEventListener() {},
    body: { appendChild() {} },
    createElement() {
      return {};
    },
    getElementById() {
      return null;
    },
    removeEventListener() {}
  }, () => {
    assert.throws(
      () => initHighlightPagesUI({
        state,
        dom: {
          pagesTabsEl: tabs,
          addPageBtn: addButton
        }
      }),
      { code: 'record-keys' }
    );
  });
  assert.equal(appendedTabs, 0);
});

test('highlight summary dispatches by name, and the handlers refuse state-operation no-ops', async () => {
  const countEl = createEventElement();
  const groupsEl = createEventElement();
  const clearButton = createEventElement();
  const group = {
    id: 'highlight_1',
    type: 'lasso',
    label: 'Lasso (1 cell)',
    enabled: true,
    cellIndices: Uint32Array.of(0),
    cellCount: 1
  };
  const page = { id: 'page_1', name: 'Page 1', color: '#2563eb', highlightedGroups: [group] };
  const state = {
    pointCount: 4,
    ensureHighlightPage() {},
    getActivePage() {
      return page;
    },
    getHighlightPages() {
      return [page];
    },
    getHighlightedCellCount() {
      return 1;
    },
    getHighlightedGroups() {
      return page.highlightedGroups;
    },
    getTotalHighlightedCellCount() {
      return 1;
    },
    removeHighlightGroup() {
      return false;
    },
    clearHighlightPage() {
      return 0;
    },
    toggleHighlightEnabled() {
      return false;
    }
  };
  const actions = createActionDispatcher({ catalog: getActionCatalog() });
  provideHighlightActions({ state, actions });
  await assert.rejects(
    actions.dispatch('highlight.group.toggle', { group: 'Lasso (1 cell)', enabled: false, page: 'Page 1' }),
    { code: 'highlight-not-toggled' }
  );
  await assert.rejects(
    actions.dispatch('highlight.group.remove', { group: 'Lasso (1 cell)', page: 'Page 1' }),
    { code: 'highlight-not-removed' }
  );
  await assert.rejects(
    actions.dispatch('highlight.page.clear', { page: 'Page 1' }),
    { code: 'highlight-page-not-cleared' }
  );

  // The panel's own dispatches name the page and the group (applied here by
  // a state whose operations succeed).
  Object.assign(state, {
    removeHighlightGroup: () => true,
    clearHighlightPage: () => 1,
    toggleHighlightEnabled: () => true
  });
  const removeProvided = provideHighlightActions({ state });
  const dispatched = [];
  const stopListening = getActions().subscribe(event => {
    if (event.kind === 'start') dispatched.push([event.type, event.params]);
  });
  try {
    withDocument({
      createElement() {
        return createEventElement();
      }
    }, () => {
      const { renderHighlightSummary } = initHighlightSummaryUI({
        state,
        dom: {
          countEls: [countEl],
          groupsEl,
          clearButtons: [clearButton]
        }
      });
      renderHighlightSummary();
      const renderedGroup = groupsEl.children[0];
      const checkbox = renderedGroup.children[0];
      checkbox.checked = false;
      groupsEl.dispatch('change', { target: checkbox });
      const removeButton = renderedGroup.children.find(child => String(child.className).split(/\s+/).includes('list-item-remove'));
      groupsEl.dispatch('click', { target: removeButton, stopPropagation() {} });
      clearButton.dispatch('click', {});
    });
    await settleActions();
  } finally {
    stopListening();
    removeProvided();
  }
  assert.deepEqual(dispatched, [
    ['highlight.group.toggle', { group: 'Lasso (1 cell)', page: 'Page 1', enabled: false }],
    ['highlight.group.remove', { group: 'Lasso (1 cell)', page: 'Page 1' }],
    ['highlight.page.clear', { page: 'Page 1' }]
  ]);
});

test('highlight summary rejects alternate group schemas before mutating the DOM', () => {
  const countEl = createEventElement();
  const groupsEl = createEventElement();
  const clearButton = createEventElement();
  const group = {
    id: 'highlight_1',
    type: 'lasso',
    label: 'Lasso (1 cell)',
    enabled: true,
    cellIndices: Uint32Array.of(0),
    cellCount: 1,
    legacySource: 'lasso'
  };
  const state = {
    pointCount: 4,
    getActivePage() {
      return { id: 'page_1', name: 'Page 1', color: '#2563eb', highlightedGroups: [group] };
    },
    getHighlightedCellCount() {
      return 1;
    },
    getHighlightedGroups() {
      return [group];
    },
    getTotalHighlightedCellCount() {
      return 1;
    }
  };

  withDocument({
    createElement() {
      return createEventElement();
    }
  }, () => {
    const { renderHighlightSummary } = initHighlightSummaryUI({
      state,
      dom: {
        countEls: [countEl],
        groupsEl,
        clearButtons: [clearButton]
      }
    });
    assert.throws(
      () => renderHighlightSummary(),
      { code: 'record-keys' }
    );
  });
  assert.equal(countEl.textContent, undefined);
  assert.equal(groupsEl.children.length, 0);
});

test('selection-tool composition preflights every viewer capability before registering callbacks', () => {
  let callbackRegistrations = 0;
  const state = new Proxy({}, {
    get(target, key) {
      if (Object.hasOwn(target, key)) return target[key];
      return () => {};
    }
  });
  const viewer = new Proxy({}, {
    get(target, key) {
      if (key === 'setLassoCallback') return undefined;
      if (key === 'setSelectionStepCallback') {
        return () => {
          callbackRegistrations += 1;
        };
      }
      if (Object.hasOwn(target, key)) return target[key];
      return () => {};
    }
  });
  const buttons = [
    createModeButton('annotation', true),
    createModeButton('knn'),
    createModeButton('proximity'),
    createModeButton('lasso'),
    createModeButton('box')
  ];

  withDocument(createDocumentStub(), () => {
    assert.throws(
      () => initHighlightSelectionTools({
        state,
        viewer,
        viewerHostSource: null,
        dom: {
          ...createSelectModeDom(),
          modeButtons: buttons,
          modeDescription: {
            parentElement: { appendChild() {} }
          }
        },
        renderHighlightSummary() {},
        renderHighlightPages() {}
      }),
      { code: 'owner-method' }
    );
  });
  assert.equal(callbackRegistrations, 0);
});

test('highlight mode rejects an unknown mode before mutating selection state', () => {
  const selectionState = createHighlightSelectionState();
  const buttons = [
    createModeButton('annotation', true),
    createModeButton('knn'),
    createModeButton('proximity'),
    createModeButton('lasso'),
    createModeButton('box')
  ];
  const description = {
    innerHTML: '',
    parentElement: { appendChild() {} },
    style: {},
    textContent: ''
  };

  withDocument(createDocumentStub(), () => {
    initHighlightModeUI({
      state: { pointCount: 0 },
      viewer: createModeViewer(),
      dom: {
        ...createSelectModeDom(),
        modeButtons: buttons,
        modeDescription: description
      },
      selectionState,
      modeHandlers: {
        restoreAnnotationSelection() {},
        restoreKnnSelection() {},
        restoreLassoSelection() {},
        restoreBoxSelection() {},
        restoreProximitySelection() {}
      }
    });

    // A button whose mode is no longer one of the tools.
    buttons[3].dataset.mode = 'retired-mode';
    assert.throws(
      () => buttons[3].dispatch('click'),
      { code: 'highlight-selection-mode' }
    );
    assert.equal(selectionState.activeMode, 'annotation');
  });
});

test('highlight mode requires exactly one explicitly pressed current-mode button', () => {
  const buttons = [
    createModeButton('annotation'),
    createModeButton('knn'),
    createModeButton('proximity'),
    createModeButton('lasso'),
    createModeButton('box')
  ];
  const description = {
    innerHTML: '',
    parentElement: { appendChild() {} },
    style: {},
    textContent: ''
  };

  withDocument(createDocumentStub(), () => {
    assert.throws(
      () => initHighlightModeUI({
        state: { pointCount: 0 },
        viewer: createModeViewer(),
        dom: {
          ...createSelectModeDom(),
          modeButtons: buttons,
          modeDescription: description
        },
        selectionState: createHighlightSelectionState(),
        modeHandlers: {
          restoreAnnotationSelection() {},
          restoreKnnSelection() {},
          restoreLassoSelection() {},
          restoreBoxSelection() {},
          restoreProximitySelection() {}
        }
      }),
      { code: 'highlight-mode-buttons-pressed' }
    );
  });
});

test('malformed lasso events fail before history or permanent highlight mutation', async () => {
  const selectionState = createHighlightSelectionState();
  const calls = [];
  let selectionCallback = null;
  let stepCallback = null;
  const viewer = {
    cancelLassoSelection() {},
    confirmLassoSelection() {},
    restoreLassoState() {},
    setLassoCallback(callback) {
      selectionCallback = callback;
    },
    setLassoPreviewCallback() {},
    setLassoStepCallback(callback) {
      stepCallback = callback;
    }
  };
  const state = withHighlightPage({
    pointCount: 8,
    addHighlightDirect({ type, label, cellIndices }) {
      calls.push('add');
      return { id: 'highlight_1', type, label, enabled: true, cellIndices: cellIndices.slice(), cellCount: cellIndices.length };
    },
    clearPreviewHighlight() {
      calls.push('clear');
    },
    setPreviewHighlightFromIndices() {
      calls.push('preview');
    }
  });

  let lassoTool = null;
  withDocument(createDocumentStub(), () => {
    lassoTool = initLassoSelection({
      state,
      viewer,
      viewerHostSource: null,
      selectionState,
      ui: {
        modeDescriptionEl: {
          innerHTML: '',
          parentElement: { appendChild() {} }
        }
      }
    });

    assert.throws(
      () => stepCallback({
        step: 1,
        candidateCount: 1,
        candidates: Uint32Array.of(3)
      }),
      { code: 'record-keys' }
    );
    assert.deepEqual(selectionState.lassoHistory, []);
    assert.equal(selectionState.lastLassoCandidates, null);

    assert.throws(
      () => selectionCallback({
        type: 'lasso',
        cellIndices: Uint32Array.of(3),
        cellCount: 2,
        steps: 1
      }),
      { code: 'highlight-event-cell-count' }
    );
    assert.deepEqual(calls, []);

  });

  // A well-formed selection is one `highlight.cells` step naming exactly its
  // cells by original position, on the page shown.
  const removeProvided = provideStubHighlightActions(state);
  const dispatched = [];
  const stopListening = getActions().subscribe(event => {
    if (event.kind === 'start') dispatched.push([event.type, event.params]);
  });
  try {
    withDocument(createDocumentStub(), () => {
      selectionCallback({
        type: 'lasso',
        cellIndices: Uint32Array.of(3),
        cellCount: 1,
        steps: 1
      });
    });
    await settleActions();
  } finally {
    stopListening();
    removeProvided();
  }
  assert.deepEqual(
    dispatched.map(([type, params]) => [type, [...params.cells], params.label, params.tool, params.page]),
    [['highlight.cells', [3], 'Lasso', 'lasso', 'Page 1']]
  );
  assert.deepEqual(calls, ['add']);

  // Box is the same gesture drawn as a box: chosen as Box, its selection is
  // named and recorded as Box.
  withDocument(createDocumentStub(), () => lassoTool.restoreBoxSelection({
    inProgress: false, stepCount: 0, candidateCount: 0, candidates: new Uint32Array(0)
  }));
  const removeBoxProvided = provideStubHighlightActions(state);
  const boxDispatched = [];
  const stopBoxListening = getActions().subscribe(event => {
    if (event.kind === 'start') boxDispatched.push([event.type, event.params]);
  });
  try {
    withDocument(createDocumentStub(), () => {
      selectionCallback({
        type: 'lasso',
        cellIndices: Uint32Array.of(3, 5),
        cellCount: 2,
        steps: 1
      });
    });
    await settleActions();
  } finally {
    stopBoxListening();
    removeBoxProvided();
  }
  assert.deepEqual(
    boxDispatched.map(([type, params]) => [type, [...params.cells], params.label, params.tool, params.page]),
    [['highlight.cells', [3, 5], 'Box', 'box', 'Page 1']]
  );
});

test('selection destruction drains viewer host delivery and suppresses late failure UI', async () => {
  let rejectDelivery;
  const delivery = new Promise((_resolve, reject) => {
    rejectDelivery = reject;
  });
  let selectionCallback = null;
  const viewer = {
    cancelLassoSelection() {},
    confirmLassoSelection() {},
    restoreLassoState() {},
    setLassoCallback(callback) {
      selectionCallback = callback;
    },
    setLassoPreviewCallback() {},
    setLassoStepCallback() {}
  };
  const state = withHighlightPage({
    pointCount: 8,
    addHighlightDirect({ cellIndices }) {
      return {
        id: 'highlight_1',
        type: 'lasso',
        label: 'Lasso',
        enabled: true,
        cellIndices,
        cellCount: cellIndices.length
      };
    },
    clearPreviewHighlight() {},
    setPreviewHighlightFromIndices() {}
  });
  const notifications = getNotificationCenter();
  const originalError = notifications.error;
  const notificationCalls = [];
  notifications.error = (...args) => notificationCalls.push(args);
  const originalConsoleError = console.error;
  const consoleErrors = [];
  console.error = (...args) => consoleErrors.push(args);
  const removeProvided = provideStubHighlightActions(state);

  try {
    await withDocument(createDocumentStub(), async () => {
      const selection = initLassoSelection({
        state,
        viewer,
        viewerHostSource: {
          notifySelection() {
            return delivery;
          },
          getHostRuntime() {
            return 'jupyter';
          }
        },
        selectionState: createHighlightSelectionState(),
        ui: {
          modeDescriptionEl: {
            innerHTML: '',
            parentElement: { appendChild() {} }
          }
        }
      });
      selectionCallback({
        type: 'lasso',
        cellIndices: Uint32Array.of(3),
        cellCount: 1,
        steps: 1
      });

      const destruction = selection.destroy();
      assert.equal(selection.destroy(), destruction);
      let settled = false;
      void destruction.then(() => {
        settled = true;
      });
      await Promise.resolve();
      assert.equal(settled, false);

      rejectDelivery(new Error('late delivery failure'));
      await destruction;
      assert.equal(settled, true);
      assert.deepEqual(notificationCalls, []);
      assert.deepEqual(consoleErrors, []);
    });
  } finally {
    notifications.error = originalError;
    console.error = originalConsoleError;
    removeProvided();
  }
});

test('annotation undo republishes the exact candidate state to the unified renderer', () => {
  const elements = new Map();
  const makeButton = id => {
    const button = createEventElement();
    button.id = id;
    elements.set(id, button);
    return button;
  };
  const descriptionParent = {
    appendChild(controls) {
      elements.set(controls.id, controls);
      for (const id of [
        'annotation-confirm-btn',
        'annotation-undo-btn',
        'annotation-redo-btn',
        'annotation-cancel-btn'
      ]) {
        makeButton(id);
      }
    }
  };
  const documentStub = {
    addEventListener() {},
    createElement() {
      const element = createEventElement();
      element.remove = () => {
        elements.delete(element.id);
      };
      return element;
    },
    getElementById(id) {
      return elements.get(id) ?? null;
    }
  };
  const field = {
    kind: 'category',
    codes: Uint8Array.from([0, 0, 1, 1]),
    categories: ['A', 'B']
  };
  const state = withHighlightPage({
    pointCount: 4,
    addHighlightDirect() {},
    clearPreviewHighlight() {},
    getActiveField() {
      return field;
    },
    getCellIndicesForCategory(lookupField, categoryIndex) {
      return Uint32Array.from(lookupField.codes.reduce((indices, code, cellIndex) => {
        if (code === categoryIndex) indices.push(cellIndex);
        return indices;
      }, []));
    },
    getCellIndicesForRange() {
      return new Uint32Array(0);
    },
    // What a field's values are in (an annotation group on a gene names them).
    getLegendModel() { return { values: null }; },
    getFieldForView() {
      return field;
    },
    on() {
      return () => {};
    },
    setPreviewHighlightFromIndices() {}
  });
  const restoreCalls = [];
  let stepCallback = null;
  const viewer = {
    cancelAnnotationSelection() {},
    confirmAnnotationSelection() {},
    getViewTransparency() {
      return Float32Array.from([1, 1, 1, 1]);
    },
    onPresentedLayoutChange() {
      return () => {};
    },
    restoreUnifiedState(candidates, step) {
      restoreCalls.push({ candidates: [...candidates], step });
    },
    setSelectionStepCallback(callback) {
      stepCallback = callback;
    }
  };
  const step = (cellIndex, mode) => ({
    type: 'click',
    cellIndex,
    dragDeltaY: 0,
    startX: 10,
    startY: 10,
    endX: 10,
    endY: 10,
    mode,
    viewId: 'live'
  });

  withDocument(documentStub, () => {
    initAnnotationSelection({
      state,
      viewer,
      viewerHostSource: null,
      selectionState: createHighlightSelectionState(),
      ui: {
        modeDescriptionEl: {
          innerHTML: '',
          parentElement: descriptionParent
        },
        hideRangeLabel() {}
      }
    });
    stepCallback(step(0, 'intersect'));
    stepCallback(step(2, 'union'));
    assert.deepEqual(restoreCalls.at(-1), {
      candidates: [0, 1, 2, 3],
      step: 2
    });
    elements.get('annotation-undo-btn').dispatch('click');
    assert.deepEqual(restoreCalls.at(-1), {
      candidates: [0, 1],
      step: 1
    });
    elements.get('annotation-undo-btn').dispatch('click');
    assert.deepEqual(restoreCalls.at(-1), {
      candidates: [],
      step: 0
    });
    elements.get('annotation-redo-btn').dispatch('click');
    assert.deepEqual(restoreCalls.at(-1), {
      candidates: [0, 1],
      step: 1
    });
  });
});

test('continuous preview rejects missing published statistics before querying cells', () => {
  let previewCallback = null;
  let rangeCalls = 0;
  initContinuousSelectionPreview({
    state: {
      pointCount: 4,
      clearPreviewHighlight() {},
      getCellIndicesForCategory() {
        return [];
      },
      getCellIndicesForRange() {
        rangeCalls += 1;
        return [];
      },
      // What a field's values are in (an annotation group on a gene names them).
      getLegendModel() { return { values: null }; },
      getFieldForView() {
        return {
          kind: 'continuous',
          values: Float32Array.from([2, 2, 2, 2])
        };
      },
      setPreviewHighlightFromIndices() {}
    },
    viewer: {
      getViewTransparency() {
        return new Float32Array([1]);
      },
      setSelectionPreviewCallback(callback) {
        previewCallback = callback;
      }
    },
    selectionState: createHighlightSelectionState(),
    ui: {
      hideRangeLabel() {},
      showRangeLabel() {}
    }
  });

  assert.throws(
    () => previewCallback({
      type: 'preview',
      cellIndex: 0,
      dragDeltaY: 1,
      startX: 1,
      startY: 1,
      endX: 2,
      endY: 2,
      mode: 'intersect',
      viewId: 'live'
    }),
    { code: 'record-type' }
  );
  assert.equal(rangeCalls, 0);
});

test('continuous preview preflights the exact shared selection state before callback registration', () => {
  let callbackRegistrations = 0;
  assert.throws(
    () => initContinuousSelectionPreview({
      state: {
        pointCount: 0,
        clearPreviewHighlight() {},
        getCellIndicesForCategory() {
          return [];
        },
        getCellIndicesForRange() {
          return [];
        },
        // What a field's values are in (an annotation group on a gene names them).
        getLegendModel() { return { values: null }; },
        getFieldForView() {
          return null;
        },
        setPreviewHighlightFromIndices() {}
      },
      viewer: {
        getViewTransparency() {
          return new Float32Array();
        },
        setSelectionPreviewCallback() {
          callbackRegistrations += 1;
        }
      },
      selectionState: {},
      ui: {
        hideRangeLabel() {},
        showRangeLabel() {}
      }
    }),
    { code: 'record-keys' }
  );
  assert.equal(callbackRegistrations, 0);
});

import assert from 'node:assert/strict';
import test from 'node:test';

import { initHighlightSelectionTools }
  from '../assets/js/app/ui/modules/highlight/highlight-selection-tools.js';
import { initLassoSelection }
  from '../assets/js/app/ui/modules/highlight/lasso-selection.js';
import { createHighlightSelectionState }
  from '../assets/js/app/ui/modules/highlight/selection-state.js';
import {
  requireAnnotationStepEvent,
  requireCellIndices,
  requireCompletedSelectionEvent,
  requireContinuousPreviewEvent,
  requireHighlightGroup,
  requireSelectionStepEvent,
  requireUnifiedSelectionState
} from '../assets/js/app/ui/modules/highlight/exact-contract.js';
import { createSelectModeDom } from './helpers/select-mode-dom.mjs';
import { provideStubHighlightActions, settleActions, withHighlightPage } from './helpers/highlight-state-pages.mjs';
import { createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { provideHighlightActions } from '../assets/js/app/ui/modules/highlight/highlight-actions.js';
import { viewerInNode } from './helpers/viewer-in-node.mjs';

// ---------------------------------------------------------------------------
// The publication retires the selection under way (`app/dataset/publication.js`)
// ---------------------------------------------------------------------------

/**
 * The publication of the runtime shown, made as the start makes it, on the
 * real viewer and state in Node, a dataset of `cells` cells shown; the
 * interface, the edges' owner, the analyses and the history answer nothing.
 * `heard` holds every selection step the viewer publishes, by tool, with the
 * number of cells shown when it was published.
 */
async function shownDatasetInNode(t, cells) {
  const node = await viewerInNode(t);
  const { createDataState } = await import('../assets/js/app/state/index.js');
  const { createDatasetPublication } = await import('../assets/js/app/dataset/publication.js');
  const { createLatestDatasetPublicationContinuationOwner } = await import('../assets/js/app/dataset-reload-outcome.js');
  const state = createDataState({ viewer: node.viewer, labelLayer: node.labelLayer });
  const silent = new Proxy({}, {
    get: (_target, property) => (typeof property !== 'string' || property === 'then' ? undefined : () => undefined),
  });
  const publication = createDatasetPublication({
    state,
    viewer: node.viewer,
    notifications: silent,
    statsEl: null,
    datasetPublicationOwner: createLatestDatasetPublicationContinuationOwner(),
    viewerHostSource: null,
    shownAnnDataSource: () => null,
    initializeConnectivityControls: () => silent,
    getUi: () => silent,
    getDatasetHistories: () => silent,
    getViewCarry: () => silent,
    getViewerHostResults: () => null,
    getComparisonModule: () => silent,
    initializePagaOverlayControls: () => silent,
    refreshEmptyViewer: () => {},
  });
  publication.commitDatasetRuntimeStage(await stagedDataset(cells));
  const heard = [];
  for (const [tool, method] of [
    ['annotation', 'setSelectionStepCallback'],
    ['lasso', 'setLassoStepCallback'],
    ['proximity', 'setProximityStepCallback'],
    ['knn', 'setKnnStepCallback'],
  ]) {
    node.viewer[method](event => heard.push({ tool, cancelled: event.cancelled === true, cellsShown: state.pointCount }));
  }
  return { node, state, publication, heard };
}

/** A dataset's runtime as `stageDatasetRuntime` stages it: `cells` cells, no field, gene or graph. */
async function stagedDataset(cells) {
  const { createInMemoryDimensionManager } = await import('../assets/js/data/dimension-manager.js');
  const { DEFAULT_CELL_PRIORITY } = await import('../assets/js/data/cell-priority.js');
  const positions = Float32Array.from({ length: cells * 3 }, (_, index) => Math.sin(index * 12.9898) * 0.999);
  return {
    runtimeKind: 'dataset',
    baseUrl: 'anndata://staged/',
    positions,
    dimensionManager: createInMemoryDimensionManager({ positions, dimension: 3 }),
    generation: {
      identity: { id: 'staged', stats: { n_cells: cells, n_genes: 0 }, embeddings: { default_dimension: 3 } },
      obsFields: { fields: [], n_points: cells },
      connectivitySummary: null,
    },
    fieldLoader: null,
    varFieldLoader: null,
    cellIdentity: null,
    cellPriority: DEFAULT_CELL_PRIORITY,
    vectorFieldManager: null,
    mapping: { mapping: null, candidates: null, origin: null },
    abstractions: [],
  };
}

/** A synthetic benchmark scene as the benchmark stages it: `cells` cells in 3D. */
async function stagedSyntheticScene(cells) {
  const { createInMemoryDimensionManager } = await import('../assets/js/data/dimension-manager.js');
  const positions = Float32Array.from({ length: cells * 3 }, (_, index) => Math.cos(index * 4.1414) * 0.999);
  return {
    colors: new Uint8Array(cells * 4).fill(255),
    dimensionLevel: 3,
    dimensionManager: createInMemoryDimensionManager({ positions, dimension: 3 }),
    positions,
    runtimeKind: 'synthetic',
  };
}

const SHOWN_CELLS = 40;
const REPLACEMENT_CELLS = 12;

test(
  'every dataset runtime commit retires the in-progress selection of every '
  + 'tool while the outgoing cells are still shown',
  async t => {
    const commits = {
      'the empty runtime': async publication => publication.publishEmptyDatasetRuntime(),
      'a dataset': async publication => publication.commitDatasetRuntimeStage(await stagedDataset(REPLACEMENT_CELLS)),
      'a synthetic scene': async publication => publication.commitSyntheticRuntimeStage(await stagedSyntheticScene(REPLACEMENT_CELLS)),
    };
    // One viewer a subtest: each puts the globals it installs back when it ends.
    for (const [replacement, commit] of Object.entries(commits)) await t.test(replacement, async t => {
      const { node, state, publication, heard } = await shownDatasetInNode(t, SHOWN_CELLS);
      // A lasso step on the shown cells, never confirmed (the KNN and
      // proximity tools share its candidates).
      node.viewer.restoreLassoState(Uint32Array.of(1, 2, 3, 30), 1);
      assert.equal(node.viewer.getUnifiedSelectionState().inProgress, true, replacement);
      await commit(publication);
      assert.notEqual(state.pointCount, SHOWN_CELLS, `${replacement} replaced the cells`);
      assert.deepEqual(
        node.viewer.getUnifiedSelectionState(),
        { inProgress: false, stepCount: 0, candidateCount: 0, candidates: new Uint32Array(0) },
        `${replacement}: no candidate of the outgoing dataset is left`,
      );
      // Each tool's interface resets on its cancelled step, heard before the
      // replacement's cells are published.
      assert.deepEqual(
        heard,
        ['annotation', 'lasso', 'proximity', 'knn'].map(tool => ({ tool, cancelled: true, cellsShown: SHOWN_CELLS })),
        `${replacement}: every tool's selection is cancelled on the outgoing cells`,
      );
    });
  }
);

// ---------------------------------------------------------------------------
// Unified-candidate renderer fixture
// ---------------------------------------------------------------------------

function createEventElement() {
  const listeners = new Map();
  return {
    children: [],
    dataset: {},
    style: {},
    addEventListener(name, listener) {
      if (!listeners.has(name)) listeners.set(name, []);
      listeners.get(name).push(listener);
    },
    appendChild(child) {
      this.children.push(child);
    },
    dispatch(name, event = {}) {
      for (const listener of [...(listeners.get(name) ?? [])]) {
        listener(event);
      }
    }
  };
}

function createModeButton(mode, pressed) {
  const attributes = new Map([
    ['aria-pressed', pressed ? 'true' : 'false']
  ]);
  const listeners = [];
  return {
    dataset: { mode },
    addEventListener(type, listener, options = {}) {
      if (type !== 'click') return;
      listeners.push(listener);
      if (options.signal) {
        options.signal.addEventListener('abort', () => {
          listeners.length = 0;
        }, { once: true });
      }
    },
    click() {
      for (const listener of [...listeners]) listener({ target: this });
    },
    getAttribute(name) {
      return attributes.get(name) ?? null;
    },
    setAttribute(name, value) {
      attributes.set(name, value);
    }
  };
}

const STEP_CONTROL_BUTTON_IDS = Object.freeze({
  'lasso-step-controls': [
    'lasso-confirm-btn',
    'lasso-undo-btn',
    'lasso-redo-btn',
    'lasso-cancel-btn'
  ],
  'annotation-step-controls': [
    'annotation-confirm-btn',
    'annotation-undo-btn',
    'annotation-redo-btn',
    'annotation-cancel-btn'
  ],
  'proximity-step-controls': [
    'proximity-confirm-btn',
    'proximity-undo-btn',
    'proximity-redo-btn',
    'proximity-cancel-btn'
  ],
  'knn-step-controls': [
    'knn-confirm-btn',
    'knn-undo-btn',
    'knn-redo-btn',
    'knn-cancel-btn'
  ]
});

function createHighlightDom() {
  const elements = new Map();
  const documentStub = {
    addEventListener() {},
    body: {
      appendChild(element) {
        elements.set(element.id, element);
      }
    },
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
  const modeDescription = createEventElement();
  modeDescription.parentElement = {
    appendChild(controls) {
      elements.set(controls.id, controls);
      for (const buttonId of STEP_CONTROL_BUTTON_IDS[controls.id] ?? []) {
        const button = createEventElement();
        button.id = buttonId;
        elements.set(buttonId, button);
      }
    }
  };
  return { documentStub, modeDescription, elements };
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

/**
 * Mirrors the renderer's unified candidate set (highlight-tools.js): one
 * `_unifiedCandidateSet` and `_unifiedStepCount` shared by the lasso,
 * proximity, and KNN tools, cleared only on confirm, cancel, restore, and
 * destroy — never by `setData()`.
 */
function createUnifiedCandidateViewer() {
  const callbacks = new Map();
  // The renderer publishes cell lists: ascending Uint32Arrays.
  const asCellList = cells => Uint32Array.from(cells).sort();
  const viewer = {
    _unifiedCandidateSet: null,
    _unifiedStepCount: 0,

    // Test driver: exactly the renderer's lasso combination step.
    completeLassoGesture(selectedIndices, mode) {
      const newSet = new Set(selectedIndices);
      if (viewer._unifiedCandidateSet === null) {
        if (mode !== 'subtract') {
          viewer._unifiedCandidateSet = new Set(selectedIndices);
        }
      } else if (mode === 'union') {
        for (const idx of selectedIndices) {
          viewer._unifiedCandidateSet.add(idx);
        }
      } else if (mode === 'subtract') {
        for (const idx of selectedIndices) {
          viewer._unifiedCandidateSet.delete(idx);
        }
      } else {
        viewer._unifiedCandidateSet = new Set(
          [...viewer._unifiedCandidateSet].filter(idx => newSet.has(idx))
        );
      }
      if (viewer._unifiedCandidateSet === null) return;
      viewer._unifiedStepCount += 1;
      callbacks.get('lassoStep')({
        step: viewer._unifiedStepCount,
        candidateCount: viewer._unifiedCandidateSet.size,
        candidates: asCellList(viewer._unifiedCandidateSet),
        mode
      });
    },

    confirmLassoSelection() {
      if (
        viewer._unifiedCandidateSet !== null
        && viewer._unifiedCandidateSet.size > 0
      ) {
        const finalIndices = asCellList(viewer._unifiedCandidateSet);
        callbacks.get('lasso')({
          type: 'lasso',
          cellIndices: finalIndices,
          cellCount: finalIndices.length,
          steps: viewer._unifiedStepCount
        });
      }
      viewer._unifiedCandidateSet = null;
      viewer._unifiedStepCount = 0;
    },

    cancelLassoSelection() {
      viewer._unifiedCandidateSet = null;
      viewer._unifiedStepCount = 0;
      callbacks.get('lassoStep')({
        step: 0,
        candidateCount: 0,
        candidates: new Uint32Array(0),
        cancelled: true
      });
    },
    cancelProximitySelection() {
      viewer._unifiedCandidateSet = null;
      viewer._unifiedStepCount = 0;
      callbacks.get('proximityStep')({
        step: 0,
        candidateCount: 0,
        candidates: new Uint32Array(0),
        cancelled: true
      });
    },
    cancelKnnSelection() {
      viewer._unifiedCandidateSet = null;
      viewer._unifiedStepCount = 0;
      callbacks.get('knnStep')({
        step: 0,
        candidateCount: 0,
        candidates: new Uint32Array(0),
        cancelled: true
      });
    },
    cancelAnnotationSelection() {
      callbacks.get('annotationStep')({
        cancelled: true,
        step: 0,
        candidateCount: 0
      });
    },
    cancelUnifiedSelection() {
      viewer._unifiedCandidateSet = null;
      viewer._unifiedStepCount = 0;
    },
    confirmAnnotationSelection() {},
    confirmKnnSelection() {},
    confirmProximitySelection() {},
    getUnifiedSelectionState() {
      return {
        inProgress: viewer._unifiedCandidateSet !== null,
        stepCount: viewer._unifiedStepCount,
        candidateCount: viewer._unifiedCandidateSet === null
          ? 0
          : viewer._unifiedCandidateSet.size,
        candidates: viewer._unifiedCandidateSet === null
          ? new Uint32Array(0)
          : asCellList(viewer._unifiedCandidateSet)
      };
    },
    getViewTransparency() {
      return new Float32Array();
    },
    onLodChanged() {
      return () => {};
    },
    onPresentedLayoutChange() {
      return () => {};
    },
    restoreKnnState() {},
    restoreLassoState(candidates, step) {
      viewer.restoreUnifiedState(candidates, step);
    },
    restoreProximityState() {},
    restoreUnifiedState(candidates, step) {
      if (candidates && candidates.length > 0) {
        viewer._unifiedCandidateSet = new Set(candidates);
        viewer._unifiedStepCount = step;
      } else {
        viewer._unifiedCandidateSet = null;
        viewer._unifiedStepCount = 0;
      }
    },
    setKnnEnabled() {},
    setLassoEnabled() {},
    setLassoShape() {},
    setProximityEnabled() {},
    setSelectMode() {},
    updateHighlight() {}
  };
  for (const [method, key] of [
    ['setKnnCallback', 'knn'],
    ['setKnnPreviewCallback', 'knnPreview'],
    ['setKnnStepCallback', 'knnStep'],
    ['setLassoCallback', 'lasso'],
    ['setLassoPreviewCallback', 'lassoPreview'],
    ['setLassoStepCallback', 'lassoStep'],
    ['setProximityCallback', 'proximity'],
    ['setProximityPreviewCallback', 'proximityPreview'],
    ['setProximityStepCallback', 'proximityStep'],
    ['setSelectionPreviewCallback', 'continuousPreview'],
    ['setSelectionStepCallback', 'annotationStep']
  ]) {
    viewer[method] = listener => {
      callbacks.set(key, listener);
    };
  }
  return viewer;
}

/**
 * Mirrors the DataState surface the highlight tools own, including
 * `addHighlightDirect`'s bounds check against the *current* point count.
 */
function createHighlightStateStub(pointCount) {
  let highlightIdCounter = 0;
  return withHighlightPage({
    pointCount,
    savedGroups: [],
    previewIndices: null,
    addHighlightDirect({ type, label, cellIndices }) {
      for (const cellIndex of cellIndices) {
        if (
          !Number.isSafeInteger(cellIndex)
          || cellIndex < 0
          || cellIndex >= this.pointCount
        ) {
          throw new RangeError(
            'Direct highlight cell index is outside the current dataset.'
          );
        }
      }
      const group = {
        id: `highlight_${++highlightIdCounter}`,
        type,
        label,
        enabled: true,
        cellIndices: cellIndices.slice(),
        cellCount: cellIndices.length
      };
      this.savedGroups.push(group);
      return group;
    },
    clearPreviewHighlight() {
      this.previewIndices = null;
    },
    getActiveField() {
      return null;
    },
    getActiveViewId() {
      return 'live';
    },
    getCellIndicesForCategory() {
      return new Uint32Array(0);
    },
    getCellIndicesForRange() {
      return new Uint32Array(0);
    },
    // What a field's values are in (an annotation group on a gene names them).
    getLegendModel() { return { values: null }; },
    getFieldForView() {
      return null;
    },
    getHighlightedGroups() {
      return this.savedGroups;
    },
    on() {
      return () => {};
    },
    setPreviewHighlightFromIndices(cellIndices) {
      this.previewIndices = [...cellIndices];
    }
  });
}

const DATASET_A_POINT_COUNT = 100_000;
const DATASET_B_POINT_COUNT = 5000;
// Every dataset-A row is inside dataset B's bounds, so `addHighlightDirect`'s
// range check cannot tell the two generations apart.
const DATASET_A_CANDIDATES = Object.freeze([1, 2, 3, 4000, 4001]);
const DATASET_B_CANDIDATES = Object.freeze([1, 2, 3, 4500]);

/**
 * What a dataset replacement makes the viewer do to a selection under way, as
 * the first test holds it: each tool's selection is cancelled, which publishes
 * its cancelled step, and no candidate is left.
 */
const DATASET_REPLACEMENT = Object.freeze([
  'cancelAnnotationSelection',
  'cancelLassoSelection',
  'cancelProximitySelection',
  'cancelKnnSelection'
]);

/**
 * Lasso step 1 on dataset A (never confirmed), dataset replacement, then one
 * lasso gesture on dataset B, confirmed (its `highlight.cells` step applied).
 */
async function runCrossDatasetLasso(retirements) {
  const { documentStub, modeDescription } = createHighlightDom();
  const viewer = createUnifiedCandidateViewer();
  const state = createHighlightStateStub(DATASET_A_POINT_COUNT);
  const removeProvided = provideStubHighlightActions(state);
  try {
    const ran = runCrossDatasetLassoIn(documentStub, modeDescription, viewer, state, retirements);
    await settleActions();
    return ran;
  } finally {
    removeProvided();
  }
}

function runCrossDatasetLassoIn(documentStub, modeDescription, viewer, state, retirements) {
  const buttons = [
    createModeButton('annotation', true),
    createModeButton('knn', false),
    createModeButton('proximity', false),
    createModeButton('lasso', false),
    createModeButton('box', false)
  ];

  return withDocument(documentStub, () => {
    const tools = initHighlightSelectionTools({
      state,
      viewer,
      viewerHostSource: null,
      dom: { ...createSelectModeDom(), modeButtons: buttons, modeDescription },
      renderHighlightSummary() {},
      renderHighlightPages() {}
    });
    buttons[3].click();

    viewer.completeLassoGesture([...DATASET_A_CANDIDATES], 'intersect');
    assert.deepEqual(state.previewIndices, [...DATASET_A_CANDIDATES]);
    assert.deepEqual(
      [...tools.selectionState.lastLassoCandidates],
      [...DATASET_A_CANDIDATES]
    );

    for (const retirement of retirements) viewer[retirement]();
    state.pointCount = DATASET_B_POINT_COUNT;

    viewer.completeLassoGesture([...DATASET_B_CANDIDATES], 'intersect');
    viewer.confirmLassoSelection();
    return { state, viewer, selectionState: tools.selectionState };
  });
}

test(
  'an unretired lasso step from the previous dataset silently rewrites the '
  + 'next selection',
  async () => {
    const { state } = await runCrossDatasetLasso([]);

    // The renderer intersects dataset-B hits with
    // dataset-A rows, every survivor is inside dataset B's bounds, and a
    // highlight group nobody selected is saved without a single rejection.
    assert.equal(state.savedGroups.length, 1);
    assert.deepEqual([...state.savedGroups[0].cellIndices], [1, 2, 3]);
    assert.equal(state.savedGroups[0].label, 'Lasso');
  }
);

test(
  'a lasso step started on the previous dataset cannot contribute to a '
  + 'selection on its replacement',
  async () => {
    const { state, viewer, selectionState } =
      await runCrossDatasetLasso(DATASET_REPLACEMENT);

    const fresh = createHighlightSelectionState();
    fresh.activeMode = selectionState.activeMode;
    assert.deepEqual(
      selectionState,
      fresh,
      'the confirmed selection must leave no dataset-A rows behind'
    );
    assert.equal(viewer._unifiedCandidateSet, null);
    assert.equal(viewer._unifiedStepCount, 0);

    assert.equal(state.savedGroups.length, 1);
    assert.deepEqual(
      [...state.savedGroups[0].cellIndices],
      [...DATASET_B_CANDIDATES],
      'the saved group must be exactly the cells lassoed on dataset B'
    );
    assert.equal(state.savedGroups[0].cellCount, 4);
    assert.equal(
      state.savedGroups[0].label,
      'Lasso',
      'named by its tool; the list shows its count'
    );
  }
);

test(
  'a completed selection carrying rows outside the current dataset is '
  + 'rejected before any highlight group is created',
  () => {
    const { documentStub, modeDescription } = createHighlightDom();
    const viewer = createUnifiedCandidateViewer();
    const state = createHighlightStateStub(5000);

    withDocument(documentStub, () => {
      initLassoSelection({
        state,
        viewer,
        viewerHostSource: null,
        selectionState: createHighlightSelectionState(),
        ui: { modeDescriptionEl: modeDescription }
      });
      viewer.restoreUnifiedState(Uint32Array.of(1, 2, 90_000), 1);
      assert.throws(
        () => viewer.confirmLassoSelection(),
        { code: 'cells-outside-dataset' }
      );
      assert.deepEqual(state.savedGroups, []);
    });
  }
);

test(
  'a saved highlight group that preserves the count but not the rows is '
  + 'rejected',
  async () => {
    const state = createHighlightStateStub(5000);
    // A defect that permutes, offsets, or substitutes indices while keeping
    // the length is exactly what a count-only round-trip check cannot see.
    state.addHighlightDirect = ({ type, label, cellIndices }) => ({
      id: 'highlight_1',
      type,
      label,
      enabled: true,
      cellIndices: cellIndices.map(cellIndex => cellIndex + 1),
      cellCount: cellIndices.length
    });
    const actions = createActionDispatcher({ catalog: getActionCatalog() });
    provideHighlightActions({ state, actions });
    await assert.rejects(
      actions.dispatch('highlight.cells', { cells: [1, 2, 3], label: 'Lasso (3 cells)', tool: 'lasso' }),
      { code: 'highlight-cells-differ' }
    );
  }
);

// ---------------------------------------------------------------------------
// Exact-contract bounds
// ---------------------------------------------------------------------------

test('cell index contracts are bounded by the current dataset', () => {
  assert.throws(
    () => requireCellIndices(Uint32Array.of(0, 1), 'Candidates', { allowEmpty: false }),
    { code: 'highlight-safe-integer' }
  );
  assert.throws(
    () => requireCellIndices(
      Uint32Array.of(0, 5),
      'Candidates',
      { allowEmpty: false, pointCount: 5 }
    ),
    { code: 'cells-outside-dataset' }
  );
  assert.deepEqual(
    requireCellIndices(
      Uint32Array.of(0, 4),
      'Candidates',
      { allowEmpty: false, pointCount: 5 }
    ),
    Uint32Array.of(0, 4)
  );
  assert.throws(
    () => requireCellIndices(Uint32Array.of(0), 'Candidates', {
      allowEmpty: true,
      pointCount: 0
    }),
    { code: 'cells-outside-dataset' }
  );

  assert.throws(
    () => requireCompletedSelectionEvent({
      type: 'lasso',
      cellIndices: Uint32Array.of(0, 7),
      cellCount: 2,
      steps: 1
    }, 'lasso', 5),
    { code: 'cells-outside-dataset' }
  );

  assert.throws(
    () => requireSelectionStepEvent({
      step: 1,
      candidateCount: 1,
      candidates: Uint32Array.of(9),
      mode: 'intersect'
    }, 'lasso', 5),
    { code: 'cells-outside-dataset' }
  );

  assert.throws(
    () => requireUnifiedSelectionState({
      inProgress: true,
      stepCount: 1,
      candidateCount: 1,
      candidates: Uint32Array.of(9)
    }, 5),
    { code: 'cells-outside-dataset' }
  );

  const pointerEvent = {
    type: 'click',
    cellIndex: 9,
    dragDeltaY: 0,
    startX: 0,
    startY: 0,
    endX: 0,
    endY: 0,
    mode: 'intersect',
    viewId: 'live'
  };
  assert.throws(
    () => requireAnnotationStepEvent(pointerEvent, 5),
    { code: 'highlight-cell-index' }
  );
  assert.throws(
    () => requireContinuousPreviewEvent(
      { ...pointerEvent, type: 'preview' },
      5
    ),
    { code: 'highlight-cell-index' }
  );

  assert.throws(
    () => requireHighlightGroup({
      id: 'highlight_1',
      type: 'lasso',
      label: 'Lasso',
      enabled: true,
      cellIndices: Uint32Array.of(0, 9),
      cellCount: 2
    }, 'Highlight group', 5),
    { code: 'cells-outside-dataset' }
  );
});

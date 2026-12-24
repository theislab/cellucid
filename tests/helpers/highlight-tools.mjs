/**
 * The four highlight selection tools (`app/ui/modules/highlight/*-selection.js`)
 * mounted on stand-ins of what they touch: a document whose step controls are
 * minted from the markup the tools write, a state with one shown highlight
 * page (`highlight-state-pages.mjs`) and a viewer that hands each tool's
 * callbacks to the test, which then publishes the renderer's steps,
 * abandonments and completions as the renderer does.
 */
import { initAnnotationSelection } from '../../assets/js/app/ui/modules/highlight/annotation-selection.js';
import { initKnnSelection } from '../../assets/js/app/ui/modules/highlight/knn-selection.js';
import { initLassoSelection } from '../../assets/js/app/ui/modules/highlight/lasso-selection.js';
import { initProximitySelection } from '../../assets/js/app/ui/modules/highlight/proximity-selection.js';
import { createHighlightSelectionState } from '../../assets/js/app/ui/modules/highlight/selection-state.js';
import { withHighlightPage } from './highlight-state-pages.mjs';

// Cell 4 carries the uint8 missing code, so a gesture that lands on it resolves
// to no cells at all — the case that must not `return` without a word.
export const CATEGORY_CODES = Uint8Array.from([0, 0, 1, 1, 255, 2]);
export const CATEGORY_FIELD = Object.freeze({
  key: 'kind',
  kind: 'category',
  codes: CATEGORY_CODES,
  categories: ['A', 'B', 'C']
});

const STEP_CONTROL_BUTTON_SUFFIXES = Object.freeze([
  'confirm-btn',
  'undo-btn',
  'redo-btn',
  'cancel-btn'
]);

export function createElementStub(id) {
  const listeners = new Map();
  const attributes = new Map();
  const element = {
    id,
    className: '',
    disabled: false,
    innerHTML: '',
    style: {},
    dataset: {},
    children: [],
    removed: false,
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(listener);
    },
    appendChild(child) {
      element.children.push(child);
    },
    dispatch(type, event = {}) {
      for (const listener of [...(listeners.get(type) ?? [])]) listener(event);
    },
    getAttribute(name) {
      return attributes.get(name) ?? null;
    },
    setAttribute(name, value) {
      attributes.set(name, value);
    },
    remove() {
      element.removed = true;
    }
  };
  return element;
}

/**
 * The tools mint their step controls through `innerHTML`, so the stub has to
 * mint the four buttons a real parser would produce. The block's markup is
 * kept verbatim so the accessible-name assertions read the shipped attributes.
 */
export function createDocumentStub() {
  const elements = new Map();
  const keydownListeners = [];
  const parent = createElementStub('highlight-mode-box');
  const originalAppend = parent.appendChild;
  parent.appendChild = controls => {
    originalAppend(controls);
    elements.set(controls.id, controls);
    const tool = controls.id.replace('-step-controls', '');
    for (const suffix of STEP_CONTROL_BUTTON_SUFFIXES) {
      const buttonId = `${tool}-${suffix}`;
      const button = createElementStub(buttonId);
      const markup = controls.innerHTML;
      const opening = markup.slice(
        markup.lastIndexOf('<button', markup.indexOf(`id="${buttonId}"`)),
        markup.indexOf('>', markup.indexOf(`id="${buttonId}"`)) + 1
      );
      for (const [, name, value] of opening.matchAll(/([\w-]+)="([^"]*)"/g)) {
        button.setAttribute(name, value);
      }
      elements.set(buttonId, button);
    }
  };
  return {
    parent,
    elements,
    keydownListeners,
    document: {
      activeElement: null,
      addEventListener(type, listener) {
        if (type === 'keydown') keydownListeners.push(listener);
      },
      createElement() {
        const element = createElementStub('');
        element.remove = () => {
          elements.delete(element.id);
        };
        return element;
      },
      getElementById(id) {
        return elements.get(id) ?? null;
      }
    }
  };
}

export function withDocument(documentStub, callback) {
  const previous = globalThis.document;
  globalThis.document = documentStub;
  try {
    return callback();
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
}

function createState(field) {
  const previews = [];
  const listeners = new Map();
  return {
    previews,
    emit(eventName) {
      for (const listener of [...(listeners.get(eventName) ?? [])]) listener();
    },
    setField(next) {
      this.state.activeField = next;
    },
    state: withHighlightPage({
      pointCount: CATEGORY_CODES.length,
      activeField: field,
      addHighlightDirect({ type, label, cellIndices }) {
        return {
          id: 'highlight_1',
          type,
          label,
          enabled: true,
          cellIndices: cellIndices.slice(),
          cellCount: cellIndices.length
        };
      },
      clearPreviewHighlight() {
        previews.push('clear');
      },
      getActiveField() {
        return this.activeField;
      },
      // What a field's values are in (an annotation group on a gene names them).
      getLegendModel() { return { values: null }; },
      getFieldForView() {
        return this.activeField;
      },
      getCellIndicesForCategory(lookupField, categoryIndex) {
        const indices = [];
        for (let cell = 0; cell < lookupField.codes.length; cell++) {
          if (lookupField.codes[cell] === categoryIndex) indices.push(cell);
        }
        return Uint32Array.from(indices);
      },
      getCellIndicesForRange() {
        return new Uint32Array(0);
      },
      on(eventName, listener) {
        if (!listeners.has(eventName)) listeners.set(eventName, []);
        listeners.get(eventName).push(listener);
        return () => {
          listeners.set(
            eventName,
            (listeners.get(eventName) ?? [])
              .filter(candidate => candidate !== listener)
          );
        };
      },
      setPreviewHighlightFromIndices(indices) {
        previews.push([...indices].sort((left, right) => left - right));
      }
    })
  };
}

function createAnnotationViewer() {
  const restoreCalls = [];
  const layoutListeners = new Set();
  const steps = { annotation: null };
  return {
    restoreCalls,
    layoutListeners,
    /** Publish a presented layout of these views, as the viewer does. */
    presentViews(viewIds) {
      const layout = { panes: viewIds.map(viewId => ({ viewId })) };
      for (const listener of [...layoutListeners]) listener(layout);
    },
    viewer: {
      cancelAnnotationSelection() {},
      confirmAnnotationSelection() {},
      getViewTransparency() {
        return new Float32Array(CATEGORY_CODES.length).fill(1);
      },
      onPresentedLayoutChange(listener) {
        layoutListeners.add(listener);
        return () => layoutListeners.delete(listener);
      },
      restoreUnifiedState(candidates, step) {
        restoreCalls.push({ candidates: [...candidates], step });
      },
      // The renderer calls this with each gesture's step.
      setSelectionStepCallback(callback) {
        steps.annotation = callback;
      }
    },
    steps
  };
}

export function buildAnnotationTool(field = CATEGORY_FIELD) {
  const dom = createDocumentStub();
  const stateOwner = createState(field);
  const viewerOwner = createAnnotationViewer();
  const selectionState = createHighlightSelectionState();
  const modeDescription = createElementStub('highlight-mode-description');
  modeDescription.parentElement = dom.parent;
  // The Selection (i)'s first line: the tool's gesture, or what it needs.
  const toolHint = createElementStub('highlight-tool-hint');
  dom.elements.set('highlight-tool-hint', toolHint);
  const annotation = withDocument(dom.document, () => initAnnotationSelection({
    state: stateOwner.state,
    viewer: viewerOwner.viewer,
    viewerHostSource: null,
    selectionState,
    ui: {
      modeDescriptionEl: modeDescription,
      hideRangeLabel() {}
    }
  }));
  return {
    annotation,
    /** The renderer publishes an annotation gesture's step. */
    annotationStep: stepEvent => viewerOwner.steps.annotation(stepEvent),
    dom,
    modeDescription,
    toolHint,
    presentViews: viewerOwner.presentViews,
    previews: stateOwner.previews,
    restoreCalls: viewerOwner.restoreCalls,
    selectionState,
    stateOwner,
    run: callback => withDocument(dom.document, callback)
  };
}

export function annotationStep(overrides) {
  return {
    type: 'click',
    cellIndex: 0,
    dragDeltaY: 0,
    startX: 10,
    startY: 10,
    endX: 10,
    endY: 10,
    mode: 'intersect',
    viewId: 'live',
    ...overrides
  };
}

export function buildSpatialTool(tool) {
  const dom = createDocumentStub();
  const stateOwner = createState(CATEGORY_FIELD);
  const selectionState = createHighlightSelectionState();
  const modeDescription = createElementStub('highlight-mode-description');
  modeDescription.parentElement = dom.parent;
  const restoreCalls = [];
  let stepCallback = null;
  let completionCallback = null;
  const viewer = {
    cancelKnnSelection() {},
    cancelLassoSelection() {},
    cancelProximitySelection() {},
    confirmKnnSelection() {},
    confirmLassoSelection() {},
    confirmProximitySelection() {},
    restoreKnnState(candidates, step) {
      restoreCalls.push({ candidates: candidates === null ? null : [...candidates], step });
    },
    restoreLassoState(candidates, step) {
      restoreCalls.push({ candidates: candidates === null ? null : [...candidates], step });
    },
    restoreProximityState(candidates, step) {
      restoreCalls.push({ candidates: candidates === null ? null : [...candidates], step });
    },
    setKnnCallback(callback) { completionCallback = callback; },
    setKnnPreviewCallback() {},
    setKnnStepCallback(callback) { stepCallback = callback; },
    setLassoCallback(callback) { completionCallback = callback; },
    setLassoPreviewCallback() {},
    setLassoStepCallback(callback) { stepCallback = callback; },
    setProximityCallback(callback) { completionCallback = callback; },
    setProximityPreviewCallback() {},
    setProximityStepCallback(callback) { stepCallback = callback; }
  };
  // Box is the lasso's gesture drawn as a box: the lasso's module, chosen as Box.
  const gesture = tool === 'box' ? 'lasso' : tool;
  const init = {
    knn: initKnnSelection,
    lasso: initLassoSelection,
    proximity: initProximitySelection
  }[gesture];
  const owner = withDocument(dom.document, () => init({
    state: stateOwner.state,
    viewer,
    viewerHostSource: null,
    selectionState,
    ui: { modeDescriptionEl: modeDescription }
  }));
  if (tool === 'box') {
    withDocument(dom.document, () => owner.restoreBoxSelection({
      inProgress: false, stepCount: 0, candidateCount: 0, candidates: new Uint32Array(0)
    }));
  }
  const extras = {
    knn: { seedCellIndex: 0, degree: 1 },
    lasso: {},
    proximity: { centerCellIndex: 0, radius: 1 }
  }[gesture];
  return {
    dom,
    modeDescription,
    restoreCalls,
    selectionState,
    // The renderer publishes a gesture's cells as a cell list.
    step: (cells, step) => withDocument(dom.document, () => {
      const candidates = Uint32Array.from(cells).sort();
      stepCallback({
        step,
        candidateCount: candidates.length,
        candidates,
        mode: 'intersect',
        ...extras
      });
    }),
    abandon: reason => withDocument(dom.document, () => {
      stepCallback({ abandoned: reason, step: 0, candidateCount: 0 });
    }),
    // The renderer publishes a confirmed selection: its cells and its steps.
    complete: (cells, steps) => withDocument(dom.document, () => {
      const cellIndices = Uint32Array.from(cells).sort();
      completionCallback({ type: gesture, cellIndices, cellCount: cellIndices.length, steps });
    }),
    state: stateOwner.state
  };
}

import assert from 'node:assert/strict';
import test from 'node:test';

import { initLegendRenderer } from '../assets/js/app/ui/modules/legend-renderer.js';

function createControl({ checked = false, value = '' } = {}) {
  const listeners = new Map();
  return {
    checked,
    classList: {
      add() {},
      remove() {},
      toggle() {}
    },
    style: {},
    textContent: '',
    value,
    addEventListener(type, listener, options = {}) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(listener);
      if (options.signal) {
        options.signal.addEventListener('abort', () => {
          this.removeEventListener(type, listener);
        }, { once: true });
      }
    },
    removeEventListener(type, listener) {
      listeners.set(
        type,
        (listeners.get(type) ?? []).filter(candidate => candidate !== listener)
      );
    },
    listeners(type) {
      return [...(listeners.get(type) ?? [])];
    }
  };
}

test('legend destroy retires permanent slider, centroid and color-edit event owners', () => {
  class FakeHTMLElement {}
  class FakeHTMLButtonElement extends FakeHTMLElement {}
  const viewListeners = new Map();
  const view = {
    HTMLElement: FakeHTMLElement,
    HTMLButtonElement: FakeHTMLButtonElement,
    addEventListener(type, listener, options = {}) {
      viewListeners.set(type, listener);
      if (options.signal) {
        options.signal.addEventListener(
          'abort',
          () => viewListeners.delete(type),
          { once: true }
        );
      }
    }
  };
  const legendEl = new FakeHTMLElement();
  legendEl.ownerDocument = { defaultView: view };
  legendEl.querySelectorAll = () => [];
  legendEl.replaceChildren = () => {};
  // The legend's own listeners (which color input is being picked) are on its element.
  const legendEvents = createControl();
  legendEl.addEventListener = legendEvents.addEventListener.bind(legendEvents);
  legendEl.removeEventListener = legendEvents.removeEventListener.bind(legendEvents);

  const mutations = [];
  const state = new Proxy({
    getActiveField() {
      return null;
    },
    getActiveViewId() {
      return 'live';
    },
    getDatasetGeneration() {
      return 0;
    },
    getFields() {
      return [];
    },
    on() {
      return () => mutations.push(['unsubscribe']);
    },
    setOutlierThresholdForActive(value) {
      mutations.push(['outlier', value]);
    }
  }, {
    get(target, key) {
      if (Object.hasOwn(target, key)) return target[key];
      return () => {};
    }
  });
  const viewer = {
    getCentroidFlags() {
      return { points: false, labels: false };
    },
    setShowCentroidLabels(value, viewId) {
      mutations.push(['labels', value, viewId]);
    },
    setShowCentroidPoints(value, viewId) {
      mutations.push(['points', value, viewId]);
    }
  };
  const outlierInput = createControl({ value: '25' });
  const centroidPoints = createControl();
  const centroidLabels = createControl();
  const showAll = Object.assign(new FakeHTMLButtonElement(), createControl());
  const hideAll = Object.assign(new FakeHTMLButtonElement(), createControl());
  const legend = initLegendRenderer({
    state,
    viewer,
    dom: {
      optionsContainer: createControl(),
      legendEl,
      legendVisibilityEl: new FakeHTMLElement(),
      legendShowAllBtn: showAll,
      legendHideAllBtn: hideAll,
      outlierFilterContainer: createControl(),
      outlierFilterInput: outlierInput,
      outlierFilterDisplay: createControl(),
      centroidControls: createControl(),
      centroidPointsCheckbox: centroidPoints,
      centroidLabelsCheckbox: centroidLabels
    },
    dataSourceManager: {
      getCurrentIdentityId() {
        return null;
      }
    }
  });
  const retainedOutlier = outlierInput.listeners('input')[0];
  const retainedPoints = centroidPoints.listeners('change')[0];
  const retainedLabels = centroidLabels.listeners('change')[0];

  legend.destroy();
  legend.destroy();
  mutations.length = 0;

  assert.equal(outlierInput.listeners('input').length, 0);
  assert.equal(centroidPoints.listeners('change').length, 0);
  assert.equal(centroidLabels.listeners('change').length, 0);
  for (const button of [showAll, hideAll]) assert.equal(button.listeners('click').length, 0);
  for (const type of ['input', 'change', 'focusout']) assert.equal(legendEvents.listeners(type).length, 0, `the legend's ${type} listener`);
  retainedOutlier();
  retainedPoints();
  retainedLabels();
  legend.handleOutlierUI({ outlierQuantiles: [1] });
  legend.refreshCategoryCounts();
  assert.deepEqual(mutations, []);
  assert.equal(viewListeners.size, 0);
});

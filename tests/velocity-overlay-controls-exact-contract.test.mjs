import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { undoLater } from './helpers/teardown.mjs';

import {
  OVERLAY_INFO,
  initVelocityOverlayControls,
} from '../assets/js/app/ui/modules/velocity-overlay-controls.js';
import {
  getNotificationCenter,
} from '../assets/js/app/notification-center.js';
import {
  validateVelocityOverlayConfig,
} from '../assets/js/rendering/overlays/velocity/velocity-overlay.js';
import { representationName } from '../assets/js/data/representation-names.js';
import { parsePage } from './helpers/parsed-page.mjs';

const NUMERIC_VALUES = Object.freeze({
  velocityDensityInput: '15',
  velocitySpeedInput: '300',
  velocityLifetimeInput: '800',
  velocitySizeInput: '1',
  velocityOpacityInput: '60',
  velocityIntensityInput: '0.25',
  velocityGlowInput: '0.3',
  velocityCometStretchInput: '0.6',
  velocityCoreSharpnessInput: '0.7',
  velocityTrailFadeInput: '0.925',
  velocityChromaticFadeInput: '0',
  velocityTurbulenceInput: '0.3',
  velocityExposureInput: '0.5',
  velocityBloomStrengthInput: '0.08',
  velocityBloomThresholdInput: '0.75',
  velocityAnamorphicInput: '1.2',
  velocitySaturationInput: '1.15',
  velocityContrastInput: '1.05',
  velocityHighlightsInput: '0.85',
  velocityShadowsInput: '1.05',
  velocityVignetteInput: '0',
  velocityFilmGrainInput: '0',
  velocityChromaticAberrationInput: '0',
});

const OTHER_DOM_KEYS = Object.freeze([
  'velocityControls',
  'velocitySettings',
  'velocityInfo',
  'velocityEnabledCheckbox',
  'velocityFieldSelect',
  'velocityDensityDisplay',
  'velocitySpeedDisplay',
  'velocityLifetimeDisplay',
  'velocitySizeDisplay',
  'velocityOpacityDisplay',
  'velocityColormapSelect',
  'velocitySyncLodCheckbox',
  'velocityIntensityDisplay',
  'velocityGlowDisplay',
  'velocityCometStretchDisplay',
  'velocityCoreSharpnessDisplay',
  'velocityTrailFadeDisplay',
  'velocityChromaticFadeDisplay',
  'velocityTurbulenceDisplay',
  'velocityExposureDisplay',
  'velocityBloomStrengthDisplay',
  'velocityBloomThresholdDisplay',
  'velocityAnamorphicDisplay',
  'velocitySaturationDisplay',
  'velocityContrastDisplay',
  'velocityHighlightsDisplay',
  'velocityShadowsDisplay',
  'velocityVignetteDisplay',
  'velocityFilmGrainDisplay',
  'velocityChromaticAberrationDisplay',
]);

function makeElement(value = '') {
  const listeners = new Map();
  return {
    checked: false,
    dataset: {},
    disabled: false,
    innerHTML: '',
    style: {},
    textContent: '',
    value,
    addEventListener(type, listener) { listeners.set(type, listener); },
    appendChild() {},
    removeEventListener() {},
    /** What a person's change of the control fires. */
    dispatch(type) { return listeners.get(type)?.({ target: this }); },
  };
}

function makeSelectElement(initialOptions = []) {
  const select = makeElement();
  select.options = initialOptions.map(value => ({ value }));
  let innerHTML = '';
  Object.defineProperty(select, 'innerHTML', {
    configurable: true,
    get() {
      return innerHTML;
    },
    set(value) {
      innerHTML = value;
      if (value === '') {
        select.options.length = 0;
        select.value = '';
      }
    },
  });
  select.appendChild = option => {
    select.options.push(option);
  };
  return select;
}

function makeDom(overrides = {}) {
  const dom = {};
  for (const key of OTHER_DOM_KEYS) dom[key] = makeElement();
  for (const [key, value] of Object.entries(NUMERIC_VALUES)) {
    dom[key] = makeElement(value);
  }
  dom.velocityColormapSelect.value = 'viridis';
  dom.velocitySyncLodCheckbox.checked = true;
  return Object.assign(dom, overrides);
}

function makeState(overrides = {}) {
  return Object.assign({
    ensureVectorField: async () => true,
    getAvailableVectorFields: () => [],
    getDefaultVectorFieldId: () => null,
    getDimensionLevel: () => 2,
    getActiveViewId: () => 'live',
    getViewLayoutKey: () => 'X_umap',
    viewContexts: new Map([['live', { id: 'live' }]]),
    // The DataState naming every menu uses (`representationNameOf`), over no dataset keys.
    representationNameOf: layout => representationName(layout),
    getDimensionManager: () => ({
      getLayout: layoutKey => ({ layoutKey, label: 'UMAP', dimension: 2 }),
    }),
    off() {},
    on() {},
  }, overrides);
}

function makeViewer(overrides = {}) {
  return Object.assign({
    setActiveVectorField() {},
    setVectorFieldConfig() {},
    setVectorFieldOverlayEnabled() {},
  }, overrides);
}

test('velocity controls accept the exact current HTML values', () => {
  const controls = initVelocityOverlayControls({
    dom: makeDom(),
    state: makeState(),
    viewer: makeViewer(),
  });
  assert.equal(typeof controls.destroy, 'function');
  controls.destroy();
});

test('renderer accepts every endpoint exposed by the visible velocity sliders', async () => {
  const page = parsePage(await readFile(new URL('../index.html', import.meta.url), 'utf8'));
  const endpoints = Object.freeze([
    Object.freeze({
      slider: ['velocity-speed', '5', '500'],
      key: 'speedMultiplier',
      minimum: 0.05,
      maximum: 5,
    }),
    Object.freeze({
      slider: ['velocity-lifetime', '10', '1500'],
      key: 'lifetime',
      minimum: 0.1,
      maximum: 15,
    }),
    Object.freeze({
      slider: ['velocity-size', '0.5', '30'],
      key: 'particleSize',
      minimum: 0.5,
      maximum: 30,
    }),
    Object.freeze({
      slider: ['velocity-intensity', '0.05', '1.5'],
      key: 'intensity',
      minimum: 0.05,
      maximum: 1.5,
    }),
    Object.freeze({
      slider: ['velocity-exposure', '0.1', '2'],
      key: 'exposure',
      minimum: 0.1,
      maximum: 2,
    }),
  ]);

  for (const endpoint of endpoints) {
    const [id, min, max] = endpoint.slider;
    const slider = page.getElementById(id);
    assert.deepEqual([slider.type, slider.min, slider.max], ['range', min, max], `#${id}`);
    assert.deepEqual(
      validateVelocityOverlayConfig(endpoint.key, endpoint.minimum, 500_000),
      { key: endpoint.key, value: endpoint.minimum },
    );
    assert.deepEqual(
      validateVelocityOverlayConfig(endpoint.key, endpoint.maximum, 500_000),
      { key: endpoint.key, value: endpoint.maximum },
    );
  }
});

test('minimum flow speed is displayed and published without rounding away its value', async (t) => {
  // Slider work is coalesced to one animation frame; the test owns the frame.
  const frames = [];
  const previousRequestAnimationFrame = globalThis.requestAnimationFrame;
  const previousCancelAnimationFrame = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = callback => frames.push(callback);
  globalThis.cancelAnimationFrame = () => {};
  undoLater(t, () => {
    globalThis.requestAnimationFrame = previousRequestAnimationFrame;
    globalThis.cancelAnimationFrame = previousCancelAnimationFrame;
  });
  let onSpeedInput = null;
  const speedInput = makeElement('5');
  speedInput.addEventListener = (event, handler) => {
    if (event === 'input') onSpeedInput = handler;
  };
  const previousDocument = globalThis.document;
  globalThis.document = { createElement: () => makeElement() };
  undoLater(t, () => {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  });
  const dom = makeDom({ velocitySpeedInput: speedInput, velocityFieldSelect: makeSelectElement() });
  const updates = [];
  const controls = initVelocityOverlayControls({
    dom,
    state: makeState({
      getAvailableVectorFields: () => [{ id: 'velocity', label: 'velocity', layoutKeys: ['X_umap'] }],
      getDefaultVectorFieldId: () => 'velocity',
    }),
    viewer: makeViewer({
      setVectorFieldConfig(key, value) {
        updates.push([key, value]);
      },
    }),
  });

  // Drawn: a slider's setting reaches the viewer.
  dom.velocityEnabledCheckbox.checked = true;
  await dom.velocityEnabledCheckbox.dispatch('change');
  updates.length = 0;
  assert.equal(typeof onSpeedInput, 'function');
  onSpeedInput();
  onSpeedInput();
  assert.equal(frames.length, 1, 'two input events in one frame schedule one frame');
  frames.shift()();
  assert.equal(dom.velocitySpeedDisplay.textContent, '0.05×');
  assert.deepEqual(updates, [['speedMultiplier', 0.05]]);
  controls.destroy();
});

test('velocity controls reject malformed or missing input before wiring or viewer mutation', () => {
  let wired = 0;
  let mutated = 0;
  const badInput = makeElement('15K');
  badInput.addEventListener = () => {
    wired++;
  };
  const dom = makeDom({ velocityDensityInput: badInput });
  for (const element of Object.values(dom)) {
    if (element !== badInput) {
      element.addEventListener = () => {
        wired++;
      };
    }
  }

  assert.throws(
    () => initVelocityOverlayControls({
      dom,
      state: makeState(),
      viewer: makeViewer({
        setVectorFieldOverlayEnabled() {
          mutated++;
        },
      }),
    }),
    { code: 'numeric-input-decimal' }
  );
  assert.equal(wired, 0);
  assert.equal(mutated, 0);

  const missing = makeDom();
  delete missing.velocityExposureInput;
  assert.throws(
    () => initVelocityOverlayControls({
      dom: missing,
      state: makeState(),
      viewer: makeViewer(),
    }),
    { code: 'velocity-control-missing' }
  );
});

test('multiple vector fields require an explicit sidebar selection', () => {
  const previousDocument = globalThis.document;
  globalThis.document = {
    createElement() {
      return makeElement();
    },
  };
  try {
    const dom = makeDom();
    const controls = initVelocityOverlayControls({
      dom,
      state: makeState({
        getAvailableVectorFields: () => [
          {
            id: 'drift_umap',
            label: 'Drift (UMAP)',
            layoutKeys: ['X_umap'],
          },
          {
            id: 'velocity_umap',
            label: 'Velocity (UMAP)',
            layoutKeys: ['X_umap'],
          },
        ],
      }),
      viewer: makeViewer(),
    });

    assert.equal(dom.velocityFieldSelect.value, '');
    assert.equal(dom.velocityEnabledCheckbox.disabled, true);
    assert.equal(dom.velocitySettings.hidden, false);
    assert.equal(dom.velocityInfo.dataset.reason, OVERLAY_INFO.selectField);

    dom.velocityFieldSelect.value = 'velocity_umap';
    dom.velocityFieldSelect.dispatch('change');
    assert.equal(dom.velocityEnabledCheckbox.disabled, false);
    assert.equal(dom.velocitySettings.hidden, true);
    controls.destroy();
  } finally {
    if (previousDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = previousDocument;
    }
  }
});

test('a vector-field descriptor must name the distinct embeddings it is bound to', () => {
  const previousDocument = globalThis.document;
  globalThis.document = {
    createElement() {
      return makeElement();
    },
  };
  try {
    for (const [layoutKeys, code] of [
      [undefined, 'vector-field-descriptor'],
      [[], 'vector-field-descriptor'],
      [['X_umap', 'X_umap'], 'vector-field-bindings'],
      [[''], 'vector-field-bindings'],
    ]) {
      const field = { id: 'velocity', label: 'velocity' };
      if (layoutKeys !== undefined) field.layoutKeys = layoutKeys;
      assert.throws(
        () => initVelocityOverlayControls({
          dom: makeDom(),
          state: makeState({ getAvailableVectorFields: () => [field] }),
          viewer: makeViewer(),
        }),
        { code },
        `layoutKeys ${JSON.stringify(layoutKeys)} is refused`
      );
    }
  } finally {
    if (previousDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = previousDocument;
    }
  }
});

test('dataset replacement clears the prior vector-field select inventory', () => {
  const previousDocument = globalThis.document;
  globalThis.document = {
    createElement() {
      return makeElement();
    },
  };
  try {
    const listeners = new Map();
    let fields = [{
      id: 'velocity_umap',
      label: 'Velocity (UMAP)',
      layoutKeys: ['X_umap'],
    }];
    const fieldSelect = makeSelectElement(['velocity_umap']);
    fieldSelect.value = 'velocity_umap';
    const controls = initVelocityOverlayControls({
      dom: makeDom({ velocityFieldSelect: fieldSelect }),
      state: makeState({
        getAvailableVectorFields: () => fields,
        getDefaultVectorFieldId: () => (
          fields.length === 0 ? null : 'velocity_umap'
        ),
        on(name, listener) {
          listeners.set(name, listener);
        },
      }),
      viewer: makeViewer(),
    });

    assert.deepEqual(
      fieldSelect.options.map(option => option.value),
      ['velocity_umap'],
    );
    fields = [];
    listeners.get('vectorFields:changed')();

    assert.equal(fieldSelect.value, '');
    assert.deepEqual(fieldSelect.options, []);
    controls.destroy();
  } finally {
    if (previousDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = previousDocument;
    }
  }
});

test('a field that cannot be shown says so, draws nothing and leaves the switch on as it is set, without an unhandled event rejection', async t => {
  const previousDocument = globalThis.document;
  globalThis.document = {
    createElement() {
      return makeElement();
    },
  };
  undoLater(t, () => {
    if (previousDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = previousDocument;
    }
  });
  let onEnabledChange = null;
  const enabledCheckbox = makeElement();
  enabledCheckbox.addEventListener = (event, handler) => {
    if (event === 'change') onEnabledChange = handler;
  };
  const fieldSelect = makeSelectElement();
  const dom = makeDom({
    velocityEnabledCheckbox: enabledCheckbox,
    velocityFieldSelect: fieldSelect,
  });
  const initializationFailure = new Error(
    'synthetic transform-feedback initialization failure',
  );
  const notifications = getNotificationCenter();
  const originalNotificationError = notifications.error;
  const notificationEvents = [];
  notifications.error = (message, options) => {
    notificationEvents.push([message, options]);
  };
  undoLater(t, () => {
    notifications.error = originalNotificationError;
  });
  const controls = initVelocityOverlayControls({
    dom,
    state: makeState({
      async ensureVectorField() {
        throw initializationFailure;
      },
      getAvailableVectorFields: () => [{
        id: 'velocity_umap',
        label: 'Velocity (UMAP)',
        layoutKeys: ['X_umap'],
      }],
      getDefaultVectorFieldId: () => 'velocity_umap',
    }),
    viewer: makeViewer(),
  });
  undoLater(t, () => controls.destroy());

  assert.equal(typeof onEnabledChange, 'function');
  enabledCheckbox.checked = true;
  await assert.doesNotReject(onEnabledChange());

  // The switch and the field are the settings, as they were set: a draw that did not happen changes neither.
  assert.equal(enabledCheckbox.checked, true);
  assert.equal(fieldSelect.value, 'velocity_umap');
  assert.equal(enabledCheckbox.disabled, false, 'on, it can be turned off');
  assert.equal(dom.velocitySettings.hidden, false);
  assert.equal(dom.velocityInfo.dataset.reason, OVERLAY_INFO.failed, dom.velocityInfo.textContent);
  assert.deepEqual(notificationEvents, [[
    `The vector field could not be shown: ${initializationFailure.message}`,
    { category: 'render' },
  ]]);
});

test('velocity control destruction fences an in-flight field load before viewer publication', async t => {
  const previousDocument = globalThis.document;
  globalThis.document = {
    createElement() {
      return makeElement();
    },
  };
  undoLater(t, () => {
    if (previousDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = previousDocument;
    }
  });

  let handleEnabledChange = null;
  const enabledCheckbox = makeElement();
  enabledCheckbox.addEventListener = (event, handler) => {
    if (event === 'change') handleEnabledChange = handler;
  };
  let finishFieldLoad;
  const fieldLoad = new Promise(resolve => {
    finishFieldLoad = resolve;
  });
  const viewerCalls = [];
  const controls = initVelocityOverlayControls({
    dom: makeDom({
      velocityEnabledCheckbox: enabledCheckbox,
      velocityFieldSelect: makeSelectElement(),
    }),
    state: makeState({
      ensureVectorField: () => fieldLoad,
      getAvailableVectorFields: () => [{
        id: 'velocity_umap',
        label: 'Velocity (UMAP)',
        layoutKeys: ['X_umap'],
      }],
      getDefaultVectorFieldId: () => 'velocity_umap',
    }),
    viewer: makeViewer({
      setActiveVectorField(fieldId) {
        viewerCalls.push(['field', fieldId]);
      },
      setVectorFieldConfig(key, value) {
        viewerCalls.push(['config', key, value]);
      },
      setVectorFieldOverlayEnabled(enabled) {
        viewerCalls.push(['enabled', enabled]);
      },
    }),
  });

  assert.equal(typeof handleEnabledChange, 'function');
  enabledCheckbox.checked = true;
  const enabling = handleEnabledChange();
  await Promise.resolve();
  const destruction = controls.destroy();
  assert.equal(controls.destroy(), destruction);
  let destructionSettled = false;
  void destruction.then(() => {
    destructionSettled = true;
  });
  await Promise.resolve();
  assert.equal(destructionSettled, false);
  finishFieldLoad(true);
  await enabling;
  await destruction;
  assert.equal(destructionSettled, true);

  assert.deepEqual(viewerCalls, []);
  assert.doesNotThrow(() => handleEnabledChange());
  assert.deepEqual(viewerCalls, []);
});

test('dataset replacement releases an invalidated in-flight velocity enable owner', async t => {
  const previousDocument = globalThis.document;
  globalThis.document = {
    createElement() {
      return makeElement();
    },
  };
  undoLater(t, () => {
    if (previousDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = previousDocument;
    }
  });

  let handleEnabledChange = null;
  const enabledCheckbox = makeElement();
  enabledCheckbox.addEventListener = (event, handler) => {
    if (event === 'change') handleEnabledChange = handler;
  };
  const listeners = new Map();
  let fields = [{
    id: 'velocity_umap',
    label: 'Velocity (UMAP)',
    layoutKeys: ['X_umap'],
  }];
  let finishFieldLoad;
  const fieldLoad = new Promise(resolve => {
    finishFieldLoad = resolve;
  });
  const fieldSelect = makeSelectElement();
  const viewerCalls = [];
  const controls = initVelocityOverlayControls({
    dom: makeDom({
      velocityEnabledCheckbox: enabledCheckbox,
      velocityFieldSelect: fieldSelect,
    }),
    state: makeState({
      ensureVectorField: () => fieldLoad,
      getAvailableVectorFields: () => fields,
      getDefaultVectorFieldId: () => (fields.length === 0 ? null : 'velocity_umap'),
      on(name, listener) {
        listeners.set(name, listener);
      },
    }),
    viewer: makeViewer({
      setActiveVectorField(fieldId) {
        viewerCalls.push(['field', fieldId]);
      },
      setVectorFieldOverlayEnabled(enabled) {
        viewerCalls.push(['enabled', enabled]);
      },
    }),
  });
  undoLater(t, () => controls.destroy());

  enabledCheckbox.checked = true;
  const enabling = handleEnabledChange();
  await Promise.resolve();
  assert.equal(enabledCheckbox.disabled, true);

  fields = [];
  listeners.get('vectorFields:changed')();
  assert.equal(enabledCheckbox.checked, false);
  assert.equal(enabledCheckbox.disabled, true);
  assert.equal(fieldSelect.disabled, true);

  finishFieldLoad(true);
  await enabling;
  assert.deepEqual(viewerCalls, [['enabled', false]]);
});

test('a runtime velocity failure draws nothing and says why, the switch left on as it is set, even when the cleanup retry fails', t => {
  const previousDocument = globalThis.document;
  globalThis.document = { createElement: () => makeElement() };
  undoLater(t, () => {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  });
  const cleanupFailure = new Error('synthetic retained GPU deletion');
  let cleanupCalls = 0;
  let failCleanup = false;
  const dom = makeDom({ velocityFieldSelect: makeSelectElement() });
  const controls = initVelocityOverlayControls({
    dom,
    state: makeState({
      getAvailableVectorFields: () => [{ id: 'velocity', label: 'velocity', layoutKeys: ['X_umap'] }],
      getDefaultVectorFieldId: () => 'velocity',
    }),
    viewer: makeViewer({
      setVectorFieldOverlayEnabled(enabled) {
        assert.equal(enabled, false);
        cleanupCalls++;
        if (failCleanup) throw cleanupFailure;
      },
    }),
  });
  const notifications = getNotificationCenter();
  const originalNotificationError = notifications.error;
  const notificationEvents = [];
  notifications.error = (message, options) => {
    notificationEvents.push([message, options]);
  };
  undoLater(t, () => {
    notifications.error = originalNotificationError;
    controls.destroy();
  });
  const originalConsoleError = console.error;
  const diagnostics = [];
  console.error = value => {
    diagnostics.push(value);
  };
  undoLater(t, () => {
    console.error = originalConsoleError;
  });

  // As a restore or a person left it: on, drawing the field.
  dom.velocityEnabledCheckbox.checked = true;
  failCleanup = true;
  const renderFailure = new AggregateError(
    [new Error('draw failed'), new Error('initial cleanup failed')],
    'Velocity rendering failed and shutdown was incomplete.',
  );

  let diagnostic;
  assert.doesNotThrow(() => {
    diagnostic = controls.settleRenderFailure(renderFailure);
  });

  assert.equal(cleanupCalls, 1);
  assert.equal(dom.velocityEnabledCheckbox.checked, true, 'the setting stays as it is set');
  assert.equal(dom.velocityFieldSelect.value, 'velocity');
  assert.equal(dom.velocitySettings.hidden, false);
  assert.equal(dom.velocityInfo.dataset.reason, OVERLAY_INFO.failed, dom.velocityInfo.textContent);
  assert.deepEqual(notificationEvents, [[
    'Velocity rendering stopped: Velocity rendering failed and shutdown was incomplete.',
    { category: 'render' },
  ]]);
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostic, diagnostics[0]);
  assert.ok(diagnostic instanceof AggregateError);
  assert.deepEqual(diagnostic.errors, [renderFailure, cleanupFailure]);
  assert.equal(
    diagnostic.message,
    'Velocity rendering stopped and failure settlement was incomplete.',
  );
});

test('the overlay loads a field once for every representation an open view shows that the field is bound to', async t => {
  const previousDocument = globalThis.document;
  globalThis.document = {
    createElement() {
      return makeElement();
    },
  };
  undoLater(t, () => {
    if (previousDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = previousDocument;
    }
  });
  let onEnabledChange = null;
  const enabledCheckbox = makeElement();
  enabledCheckbox.addEventListener = (event, handler) => {
    if (event === 'change') onEnabledChange = handler;
  };
  // Four open views: two show UMAP, one t-SNE (both bound), one PCA (not
  // bound). The selected view shows UMAP.
  const shown = new Map([
    ['live', 'X_umap'],
    ['snap_1', 'X_tsne'],
    ['snap_2', 'X_pca'],
    ['snap_3', 'X_umap'],
  ]);
  const loads = [];
  const viewerCalls = [];
  const controls = initVelocityOverlayControls({
    dom: makeDom({
      velocityEnabledCheckbox: enabledCheckbox,
      velocityFieldSelect: makeSelectElement(),
    }),
    state: makeState({
      viewContexts: new Map([...shown.keys()].map(id => [id, { id }])),
      getViewLayoutKey: viewId => shown.get(viewId),
      async ensureVectorField(fieldId, layoutKey, options) {
        loads.push([fieldId, layoutKey, options]);
        return true;
      },
      getAvailableVectorFields: () => [{
        id: 'velocity',
        label: 'Velocity',
        layoutKeys: ['X_tsne', 'X_umap'],
      }],
      getDefaultVectorFieldId: () => 'velocity',
    }),
    viewer: makeViewer({
      setActiveVectorField(fieldId) {
        viewerCalls.push(['field', fieldId]);
      },
      setVectorFieldOverlayEnabled(enabled) {
        viewerCalls.push(['enabled', enabled]);
      },
    }),
  });
  undoLater(t, () => controls.destroy());

  enabledCheckbox.checked = true;
  await onEnabledChange();

  assert.deepEqual(
    loads.sort((left, right) => left[1].localeCompare(right[1], 'en')),
    [
      ['velocity', 'X_tsne', { silent: false }],
      ['velocity', 'X_umap', { silent: false }],
    ],
    'each bound representation is loaded once; the unbound PCA view loads nothing'
  );
  assert.deepEqual(viewerCalls, [['field', 'velocity'], ['enabled', true]]);
});

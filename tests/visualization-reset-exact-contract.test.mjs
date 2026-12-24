import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';

import { initVisualizationReset } from '../assets/js/app/ui/modules/visualization-reset.js';
import { answerShortcutKey } from '../assets/js/app/ui/onboarding/keyboard-shortcuts.js';

/** A key pressed on the page, as its key listener hears it. */
const pressKey = (key, target) => answerShortcutKey({ key, target, defaultPrevented: false, preventDefault() {} });
import { getActions } from '../assets/js/app/actions/index.js';

async function readJavaScriptTree(directoryUrl) {
  const sources = [];
  for (const entry of await readdir(directoryUrl, { withFileTypes: true })) {
    const entryUrl = new URL(entry.name, directoryUrl);
    if (entry.isDirectory()) {
      entryUrl.pathname += '/';
      sources.push(...await readJavaScriptTree(entryUrl));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      sources.push({
        path: entryUrl.pathname,
        source: await readFile(entryUrl, 'utf8')
      });
    }
  }
  return sources;
}

function createElement({ value = '', checked = false, tagName = 'INPUT' } = {}) {
  const listeners = new Map();
  return {
    value,
    checked,
    tagName,
    textContent: '',
    addEventListener(type, listener, options = {}) {
      if (!listeners.has(type)) {
        listeners.set(type, []);
      }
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
    getListeners(type) {
      return [...(listeners.get(type) ?? [])];
    },
    dispatch(type, event = { target: null }) {
      for (const listener of [...(listeners.get(type) ?? [])]) {
        listener(event);
      }
    }
  };
}

function createHarness() {
  const renderDom = {
    renderModeSelect: createElement({ value: 'smoke', tagName: 'SELECT' }),
    sizeAttenuationInput: createElement({ value: '81' }),
    sizeAttenuationDisplay: createElement({ tagName: 'SPAN' }),
    smokeGridInput: createElement({ value: '62' }),
    smokeStepsInput: createElement({ value: '76' }),
    smokeDensityInput: createElement({ value: '57' }),
    smokeSpeedInput: createElement({ value: '41' }),
    smokeDetailInput: createElement({ value: '63' }),
    smokeWarpInput: createElement({ value: '11' }),
    smokeAbsorptionInput: createElement({ value: '66' }),
    smokeScatterInput: createElement({ value: '2' }),
    smokeEdgeInput: createElement({ value: '3' }),
    smokeDirectLightInput: createElement({ value: '4' }),
    cloudResolutionInput: createElement({ value: '16' }),
    noiseResolutionInput: createElement({ value: '59' })
  };

  const cameraDom = {
    resetBtn: createElement({ tagName: 'BUTTON' }),
    navigationModeSelect: createElement({ value: 'orbit', tagName: 'SELECT' }),
    lookSensitivityInput: createElement({ value: '6' }),
    moveSpeedInput: createElement({ value: '101' }),
    invertLookCheckbox: createElement({ checked: true }),
    projectilesEnabledCheckbox: createElement({ checked: false }),
    pointerLockCheckbox: createElement({ checked: false }),
    orbitKeySpeedInput: createElement({ value: '41' }),
    orbitReverseCheckbox: createElement({ checked: true }),
    showOrbitAnchorCheckbox: createElement({ checked: true }),
    planarPanSpeedInput: createElement({ value: '99' }),
    planarZoomToCursorCheckbox: createElement({ checked: true }),
    planarInvertAxesCheckbox: createElement({ checked: false })
  };

  const calls = [];
  // The reset resolves the navigation mode from the focused view's dimension
  // rather than from an app-init capture, so the harness publishes one.
  const viewer = {
    focusedViewId: 'live',
    viewDimension: 3,
    getFocusedViewId() {
      calls.push(['viewer', 'getFocusedViewId']);
      return this.focusedViewId;
    },
    getViewDimension(viewId) {
      calls.push(['viewer', 'getViewDimension', viewId]);
      return this.viewDimension;
    },
    // The open views a step names a view among (`app/actions/targets/views.js`).
    getLiveViewHidden: () => false,
    getSnapshotViews: () => [],
  };
  for (const method of [
    'setNavigationMode',
    'setInvertLookY',
    'setInvertLookX',
    'setProjectilesEnabled',
    'setPointerLockEnabled',
    'setOrbitInvertRotation',
    'setPlanarZoomToCursor',
    'setPlanarInvertAxes',
    'setShowOrbitAnchor',
    'setSizeAttenuation'
  ]) {
    viewer[method] = (...args) => calls.push(['viewer', method, ...args]);
  }

  // The Background's preference is its owner's (`render-controls.js`): the
  // dataset opened on the theme's own.
  let backgroundPreference = 'theme';
  // So are the 3D lighting's and the fog's: none set, each view drawn as its dimension opens.
  let lightingPreference = 'dimension';
  let fogPreference = 'dimension';
  // And the point size's: none chosen, the size the open cells' count wants.
  let pointSizePreference = 'automatic';
  const renderControls = {
    getPointSizePreference: () => pointSizePreference,
    setPointSizePreference(preference) {
      calls.push(['render', 'setPointSizePreference', preference]);
      pointSizePreference = preference;
    },
    getLightingPreference: () => lightingPreference,
    setLightingPreference(preference) {
      calls.push(['render', 'setLightingPreference', preference]);
      lightingPreference = preference;
    },
    getFogPreference: () => fogPreference,
    setFogPreference(preference) {
      calls.push(['render', 'setFogPreference', preference]);
      fogPreference = preference;
    },
    getBackgroundPreference: () => backgroundPreference,
    setBackgroundPreference(preference) {
      calls.push(['render', 'setBackgroundPreference', preference]);
      backgroundPreference = preference;
    },
    choose(preference) {
      backgroundPreference = preference;
    },
    setLighting(preference) {
      lightingPreference = preference;
    },
    setFog(preference) {
      fogPreference = preference;
    },
    setSize(preference) {
      pointSizePreference = preference;
    },
  };
  for (const method of [
    'applyRenderMode',
    'updateSmokeStepSlider',
    'updateSmokeDensitySlider',
    'updateSmokeSpeedSlider',
    'updateSmokeDetailSlider',
    'updateSmokeWarpSlider',
    'updateSmokeAbsorptionSlider',
    'updateSmokeScatterSlider',
    'updateSmokeEdgeSlider',
    'updateSmokeDirectLightSlider',
    'updateSmokeGridSlider',
    'updateCloudResolutionSlider',
    'updateNoiseResolutionSlider'
  ]) {
    renderControls[method] = (...args) => calls.push(['render', method, ...args]);
  }

  const cameraControls = {};
  for (const method of [
    'resetViewCamera',
    'toggleNavigationPanels',
    'updateLookSensitivity',
    'updateMoveSpeed',
    'updateOrbitKeySpeed',
    'updatePlanarPanSpeed'
  ]) {
    cameraControls[method] = (...args) => calls.push(['camera', method, ...args]);
  }

  return {
    renderDom,
    cameraDom,
    viewer,
    renderControls,
    cameraControls,
    calls
  };
}

function mutateControls({ renderDom, cameraDom, renderControls }) {
  for (const element of Object.values(renderDom)) {
    if (typeof element.value === 'string') {
      element.value = '99';
    }
  }
  // A background the person picked, a lighting and a point size they set.
  renderControls.choose('black');
  renderControls.setLighting('99');
  renderControls.setSize('99');
  renderDom.renderModeSelect.value = 'points';

  for (const element of Object.values(cameraDom)) {
    if (typeof element.value === 'string') {
      element.value = '1';
    }
    if (typeof element.checked === 'boolean') {
      element.checked = !element.checked;
    }
  }
  cameraDom.navigationModeSelect.value = 'planar';
}

function resetOptions(harness) {
  return {
    viewer: harness.viewer,
    renderDom: harness.renderDom,
    cameraDom: harness.cameraDom,
    renderControls: harness.renderControls,
    cameraControls: harness.cameraControls
  };
}

test('visualization reset requires its exact dependency and DOM ownership graph', () => {
  const previousDocument = globalThis.document;
  globalThis.document = { addEventListener() {} };
  try {
    const unknownOptionHarness = createHarness();
    assert.throws(
      () => initVisualizationReset({ ...unknownOptionHarness, calls: undefined }),
      { code: 'view-reset-options' }
    );

    const missingDomHarness = createHarness();
    delete missingDomHarness.renderDom.renderModeSelect;
    assert.throws(
      () => initVisualizationReset(resetOptions(missingDomHarness)),
      { code: 'view-reset-element-missing' }
    );

    const missingViewerHarness = createHarness();
    delete missingViewerHarness.viewer.setInvertLookX;
    assert.throws(
      () => initVisualizationReset(resetOptions(missingViewerHarness)),
      { code: 'owner-method' }
    );

    const missingDimensionOwnerHarness = createHarness();
    delete missingDimensionOwnerHarness.viewer.getViewDimension;
    assert.throws(
      () => initVisualizationReset(resetOptions(missingDimensionOwnerHarness)),
      { code: 'owner-method' }
    );

    const missingRenderOwnerHarness = createHarness();
    delete missingRenderOwnerHarness.renderControls.updateSmokeStepSlider;
    assert.throws(
      () => initVisualizationReset(resetOptions(missingRenderOwnerHarness)),
      { code: 'owner-method' }
    );

    const missingCameraOwnerHarness = createHarness();
    delete missingCameraOwnerHarness.cameraControls.updatePlanarPanSpeed;
    assert.throws(
      () => initVisualizationReset(resetOptions(missingCameraOwnerHarness)),
      { code: 'owner-method' }
    );
  } finally {
    globalThis.document = previousDocument;
  }
});

test('visualization reset restores every captured value without defaults or coercion', async t => {
  const documentListeners = new Map();
  const previousDocument = globalThis.document;
  globalThis.document = {
    addEventListener(type, listener) {
      documentListeners.set(type, listener);
    }
  };

  try {
    const harness = createHarness();
    const reset = initVisualizationReset({
      viewer: harness.viewer,
      renderDom: harness.renderDom,
      cameraDom: harness.cameraDom,
      renderControls: harness.renderControls,
      cameraControls: harness.cameraControls
    });
    t.after(() => reset.destroy());
    // R is the focused view's `camera.reset`, which the camera controls
    // implement; here it records what it was asked.
    t.after(getActions().provide('camera.reset', params => {
      harness.calls.push(['action', 'camera.reset', params]);
      return null;
    }));
    const dispatched = [];
    t.after(getActions().subscribe(event => {
      if (event.kind === 'start') dispatched.push([event.type, event.params]);
    }));

    mutateControls(harness);
    // An agent's whole reset (`display.reset`).
    await getActions().dispatch('display.reset', {});

    // The theme's own again, as the dataset opened, whatever the theme is now.
    assert.equal(harness.renderControls.getBackgroundPreference(), 'theme');
    assert.equal(harness.renderDom.renderModeSelect.value, 'smoke');
    assert.equal(harness.renderControls.getPointSizePreference(), 'automatic');
    assert.equal(harness.renderControls.getLightingPreference(), 'dimension');
    assert.equal(harness.renderControls.getFogPreference(), 'dimension');
    assert.equal(harness.renderDom.sizeAttenuationInput.value, '81');
    assert.equal(harness.renderDom.sizeAttenuationDisplay.textContent, '81');
    assert.equal(harness.renderDom.smokeGridInput.value, '62');
    assert.equal(harness.renderDom.smokeStepsInput.value, '76');
    assert.equal(harness.renderDom.smokeDensityInput.value, '57');
    assert.equal(harness.renderDom.smokeSpeedInput.value, '41');
    assert.equal(harness.renderDom.smokeDetailInput.value, '63');
    assert.equal(harness.renderDom.smokeWarpInput.value, '11');
    assert.equal(harness.renderDom.smokeAbsorptionInput.value, '66');
    assert.equal(harness.renderDom.smokeScatterInput.value, '2');
    assert.equal(harness.renderDom.smokeEdgeInput.value, '3');
    assert.equal(harness.renderDom.smokeDirectLightInput.value, '4');
    assert.equal(harness.renderDom.cloudResolutionInput.value, '16');
    assert.equal(harness.renderDom.noiseResolutionInput.value, '59');

    assert.equal(harness.cameraDom.navigationModeSelect.value, 'orbit');
    assert.equal(harness.cameraDom.lookSensitivityInput.value, '6');
    assert.equal(harness.cameraDom.moveSpeedInput.value, '101');
    assert.equal(harness.cameraDom.invertLookCheckbox.checked, true);
    assert.equal(harness.cameraDom.projectilesEnabledCheckbox.checked, false);
    assert.equal(harness.cameraDom.pointerLockCheckbox.checked, false);
    assert.equal(harness.cameraDom.orbitKeySpeedInput.value, '41');
    assert.equal(harness.cameraDom.orbitReverseCheckbox.checked, true);
    assert.equal(harness.cameraDom.showOrbitAnchorCheckbox.checked, true);
    assert.equal(harness.cameraDom.planarPanSpeedInput.value, '99');
    assert.equal(harness.cameraDom.planarZoomToCursorCheckbox.checked, true);
    assert.equal(harness.cameraDom.planarInvertAxesCheckbox.checked, false);

    assert.deepEqual(harness.calls, [
      // The camera as `camera.reset` puts it: the one the dataset opened with.
      ['viewer', 'getFocusedViewId'],
      ['camera', 'resetViewCamera', 'live'],
      // Through its owner, which shows it and marks smoke's colors made from it.
      ['render', 'setBackgroundPreference', 'theme'],
      ['viewer', 'getFocusedViewId'],
      ['viewer', 'getViewDimension', 'live'],
      ['viewer', 'setNavigationMode', 'orbit'],
      ['camera', 'toggleNavigationPanels', 'orbit'],
      ['camera', 'updateLookSensitivity'],
      ['camera', 'updateMoveSpeed'],
      ['viewer', 'setInvertLookY', true],
      ['viewer', 'setInvertLookX', true],
      ['viewer', 'setProjectilesEnabled', false],
      ['viewer', 'setPointerLockEnabled', false],
      ['camera', 'updateOrbitKeySpeed'],
      ['viewer', 'setOrbitInvertRotation', true],
      ['viewer', 'setShowOrbitAnchor', true],
      ['camera', 'updatePlanarPanSpeed'],
      ['viewer', 'setPlanarZoomToCursor', true],
      ['viewer', 'setPlanarInvertAxes', false],
      ['render', 'setPointSizePreference', 'automatic'],
      ['render', 'setLightingPreference', 'dimension'],
      ['render', 'setFogPreference', 'dimension'],
      ['viewer', 'setSizeAttenuation', 0.81],
      ['render', 'updateSmokeStepSlider'],
      ['render', 'updateSmokeDensitySlider'],
      ['render', 'updateSmokeSpeedSlider'],
      ['render', 'updateSmokeDetailSlider'],
      ['render', 'updateSmokeWarpSlider'],
      ['render', 'updateSmokeAbsorptionSlider'],
      ['render', 'updateSmokeScatterSlider'],
      ['render', 'updateSmokeEdgeSlider'],
      ['render', 'updateSmokeDirectLightSlider'],
      ['render', 'updateSmokeGridSlider'],
      ['render', 'updateCloudResolutionSlider'],
      ['render', 'updateNoiseResolutionSlider'],
      ['render', 'applyRenderMode', 'smoke']
    ]);

    // The Reset camera button resets the focused view's camera only: the
    // look the person chose stays.
    mutateControls(harness);
    harness.calls.length = 0;
    dispatched.length = 0;
    harness.cameraDom.resetBtn.dispatch('click');
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(dispatched, [['camera.reset', { view: 'View 1' }]]);
    assert.deepEqual(harness.calls, [
      ['viewer', 'getFocusedViewId'],
      ['action', 'camera.reset', { view: 'View 1' }],
    ]);
    assert.equal(harness.renderControls.getBackgroundPreference(), 'black');
    assert.equal(harness.renderControls.getLightingPreference(), '99');
    assert.equal(harness.renderControls.getPointSizePreference(), '99');

    // R is the same: the focused view's camera only.
    harness.calls.length = 0;
    dispatched.length = 0;
    pressKey('r', { tagName: 'DIV' });
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(dispatched, [['camera.reset', { view: 'View 1' }]]);
    assert.deepEqual(harness.calls, [
      ['viewer', 'getFocusedViewId'],
      ['action', 'camera.reset', { view: 'View 1' }],
    ]);

    harness.calls.length = 0;
    dispatched.length = 0;
    pressKey('R', { tagName: 'INPUT' });
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(harness.calls, []);
    assert.deepEqual(dispatched, []);
  } finally {
    globalThis.document = previousDocument;
  }
});

test('capturing invalid reset state fails visibly instead of repairing it', async () => {
  const previousDocument = globalThis.document;
  globalThis.document = { addEventListener() {} };
  try {
    const partialNumericHarness = createHarness();
    partialNumericHarness.renderDom.sizeAttenuationInput.value = '51px';
    assert.throws(
      () => initVisualizationReset(resetOptions(partialNumericHarness)),
      { code: 'numeric-input-decimal' }
    );

    // The navigation mode a reset applies is derived from the focused view's
    // dimension, so that is where an impossible value must be refused rather
    // than silently resolved to some mode.
    const invalidDimensionHarness = createHarness();
    invalidDimensionHarness.viewer.viewDimension = 4;
    const invalidDimensionReset = initVisualizationReset(
      resetOptions(invalidDimensionHarness)
    );
    try {
      await assert.rejects(
        getActions().dispatch('display.reset', {}),
        { code: 'camera-dimension' }
      );
    } finally {
      invalidDimensionReset.destroy();
    }

    const nonBooleanHarness = createHarness();
    nonBooleanHarness.cameraDom.invertLookCheckbox.checked = 1;
    assert.throws(
      () => initVisualizationReset(resetOptions(nonBooleanHarness)),
      { code: 'view-reset-element-checked' }
    );
  } finally {
    globalThis.document = previousDocument;
  }
});

test('visualization reset destruction detaches and fences retained reset intents', () => {
  const documentListeners = new Map();
  const previousDocument = globalThis.document;
  globalThis.document = {
    addEventListener(type, listener, options = {}) {
      if (!documentListeners.has(type)) documentListeners.set(type, []);
      documentListeners.get(type).push(listener);
      if (options.signal) {
        options.signal.addEventListener('abort', () => {
          this.removeEventListener(type, listener);
        }, { once: true });
      }
    },
    removeEventListener(type, listener) {
      documentListeners.set(
        type,
        (documentListeners.get(type) ?? [])
          .filter(candidate => candidate !== listener)
      );
    }
  };

  try {
    const harness = createHarness();
    const reset = initVisualizationReset(resetOptions(harness));
    const retainedButtonListener =
      harness.cameraDom.resetBtn.getListeners('click')[0];

    mutateControls(harness);
    reset.destroy();
    reset.destroy();

    assert.equal(harness.cameraDom.resetBtn.getListeners('click').length, 0);
    assert.equal(documentListeners.get('keydown')?.length ?? 0, 0);
    retainedButtonListener({ target: harness.cameraDom.resetBtn });
    // R (the shortcut table's `camera.reset`) is withdrawn with it.
    pressKey('r', { tagName: 'DIV' });
    reset.captureInitialState();

    assert.deepEqual(harness.calls, []);
    assert.equal(harness.renderControls.getBackgroundPreference(), 'black');
    assert.equal(harness.cameraDom.navigationModeSelect.value, 'planar');
    assert.equal(getActions().provided('display.reset'), false, 'a closed reset implements no action');
  } finally {
    globalThis.document = previousDocument;
  }
});

test('reset applies the navigation mode the focused dimension implies', async () => {
  const previousDocument = globalThis.document;
  globalThis.document = { addEventListener() {} };
  try {
    // A 1-D or 2-D embedding is driven with Planar. The page starts on Orbit
    // long before a dataset exists, so resetting to that start value would drop
    // a flat embedding into the disoriented view Reset Camera is meant to fix.
    for (const [dimension, expectedMode] of [
      [1, 'planar'],
      [2, 'planar'],
      [3, 'orbit']
    ]) {
      const harness = createHarness();
      harness.viewer.focusedViewId = 'snap_2';
      harness.viewer.viewDimension = dimension;
      assert.equal(harness.cameraDom.navigationModeSelect.value, 'orbit');
      const reset = initVisualizationReset(resetOptions(harness));

      harness.cameraDom.navigationModeSelect.value = 'free';
      harness.calls.length = 0;
      await getActions().dispatch('display.reset', {});
      reset.destroy();

      assert.equal(
        harness.cameraDom.navigationModeSelect.value,
        expectedMode,
        `reset at ${dimension}D must select ${expectedMode}`
      );
      assert.deepEqual(
        harness.calls.filter(call => (
          call[1] === 'setNavigationMode'
          || call[1] === 'toggleNavigationPanels'
          || call[1] === 'getViewDimension'
        )),
        [
          ['viewer', 'getViewDimension', 'snap_2'],
          ['viewer', 'setNavigationMode', expectedMode],
          ['camera', 'toggleNavigationPanels', expectedMode]
        ]
      );
    }
  } finally {
    globalThis.document = previousDocument;
  }
});

test('Reset puts back what the dataset opened with: a chosen point size, or none chosen, the size of the cells open now', async t => {
  const previousDocument = globalThis.document;
  globalThis.document = { addEventListener() {} };
  t.after(() => { globalThis.document = previousDocument; });
  for (const opensAt of ['automatic', '55']) {
    const harness = createHarness();
    const { sizeAttenuationInput, renderModeSelect } = harness.renderDom;
    const reset = initVisualizationReset(resetOptions(harness));
    try {
      renderModeSelect.value = 'points';
      harness.renderControls.setSize(opensAt);
      sizeAttenuationInput.value = '20';
      reset.captureInitialState();

      // The person's look since.
      harness.renderControls.choose('black');
      harness.renderControls.setSize('70');
      sizeAttenuationInput.value = '90';
      renderModeSelect.value = 'smoke';

      await getActions().dispatch('display.reset', {});
      assert.equal(harness.renderControls.getPointSizePreference(), opensAt);
      assert.equal(sizeAttenuationInput.value, '20');
      assert.equal(renderModeSelect.value, 'points');
      assert.equal(harness.renderControls.getBackgroundPreference(), 'theme');
    } finally {
      reset.destroy();
    }
  }
});

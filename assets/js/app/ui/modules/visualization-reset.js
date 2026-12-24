/**
 * @fileoverview Exact reset wiring for visualization and camera controls.
 *
 * The reset owner captures the initialized control state once every required
 * owner is present. Resetting restores that exact state; missing controls,
 * missing methods, malformed values, and unsupported enum values are errors.
 *
 * The Reset camera button and the R key are `camera.reset` of the focused
 * view (`camera-controls.js`): the camera only, back to the one the dataset
 * opened with. `display.reset`, implemented here, is the agents' whole reset:
 * that camera, and the look and navigation settings the dataset opened with.
 *
 * @module ui/modules/visualization-reset
 */

import { getDefaultNavigationMode } from '../../../rendering/viewer/viewer-contracts.js';
import { BACKGROUND_FOLLOWS_THEME, VIEWER_BACKGROUNDS } from '../../../rendering/viewer-backgrounds.js';
import { parseRangeInput } from '../core/numeric-input-contract.js';
import { requireObjectRecord, requireMethod } from '../../../utils/exact-record.js';
import { getActions } from '../../actions/index.js';
import { ActionRefused } from '../../actions/dispatcher.js';
import { dispatchFromControl } from '../../actions/control-dispatch.js';
import { ofViewInFocus } from '../../actions/targets/views.js';
import { provideShortcut } from '../onboarding/keyboard-shortcuts.js';
import { ContractError } from '../../../utils/errors.js';

/** The Background's preferences: a background chosen, or the theme's own (`render-controls.js`). */
const BACKGROUND_PREFERENCES = Object.freeze([BACKGROUND_FOLLOWS_THEME, ...VIEWER_BACKGROUNDS]);

const EXACT_OPTION_KEYS = Object.freeze([
  'cameraControls',
  'cameraDom',
  'renderControls',
  'renderDom',
  'viewer'
]);

const RENDER_VALUE_KEYS = Object.freeze([
  'renderModeSelect',
  'sizeAttenuationInput',
  'smokeGridInput',
  'smokeStepsInput',
  'smokeDensityInput',
  'smokeSpeedInput',
  'smokeDetailInput',
  'smokeWarpInput',
  'smokeAbsorptionInput',
  'smokeScatterInput',
  'smokeEdgeInput',
  'smokeDirectLightInput',
  'cloudResolutionInput',
  'noiseResolutionInput'
]);

const RENDER_DISPLAY_KEYS = Object.freeze([
  'sizeAttenuationDisplay'
]);

const CAMERA_VALUE_KEYS = Object.freeze([
  'navigationModeSelect',
  'lookSensitivityInput',
  'moveSpeedInput',
  'orbitKeySpeedInput',
  'planarPanSpeedInput'
]);

const CAMERA_CHECKBOX_KEYS = Object.freeze([
  'invertLookCheckbox',
  'projectilesEnabledCheckbox',
  'pointerLockCheckbox',
  'orbitReverseCheckbox',
  'showOrbitAnchorCheckbox',
  'planarZoomToCursorCheckbox',
  'planarInvertAxesCheckbox'
]);

const VIEWER_METHODS = Object.freeze([
  'getFocusedViewId',
  'getViewDimension',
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
]);

const RENDER_CONTROL_METHODS = Object.freeze([
  'getBackgroundPreference',
  'setBackgroundPreference',
  'getLightingPreference',
  'setLightingPreference',
  'getFogPreference',
  'setFogPreference',
  'getPointSizePreference',
  'setPointSizePreference',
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
]);

const CAMERA_CONTROL_METHODS = Object.freeze([
  'resetViewCamera',
  'toggleNavigationPanels',
  'updateLookSensitivity',
  'updateMoveSpeed',
  'updateOrbitKeySpeed',
  'updatePlanarPanSpeed'
]);

const RENDER_MODES = Object.freeze(['points', 'smoke']);

function assertExactOptions(options) {
  requireObjectRecord(options, 'Visualization reset options');
  const actualKeys = Object.keys(options).sort();
  const hasWrongKeys = (
    actualKeys.length !== EXACT_OPTION_KEYS.length ||
    actualKeys.some((key, index) => key !== EXACT_OPTION_KEYS[index])
  );
  if (hasWrongKeys) {
    throw new ContractError('view-reset-options',
      `Visualization reset options must contain exactly ${EXACT_OPTION_KEYS.join(', ')}.`
    );
  }
  return options;
}

function requireValueElements(owner, keys, label) {
  requireObjectRecord(owner, label);
  for (const key of keys) {
    const element = owner[key];
    if (element === null || typeof element !== 'object') {
      throw Object.assign(new Error(`${label} is missing the required "${key}" element.`), { code: 'view-reset-element-missing' });
    }
    if (typeof element.value !== 'string') {
      throw new ContractError('view-reset-element-value', `${label} "${key}" must expose an exact string value.`);
    }
  }
}

function requireDisplayElements(owner, keys, label) {
  for (const key of keys) {
    const element = owner[key];
    if (element === null || typeof element !== 'object') {
      throw Object.assign(new Error(`${label} is missing the required "${key}" element.`), { code: 'view-reset-element-missing' });
    }
  }
}

function requireCheckboxElements(owner, keys, label) {
  requireObjectRecord(owner, label);
  for (const key of keys) {
    const element = owner[key];
    if (element === null || typeof element !== 'object') {
      throw Object.assign(new Error(`${label} is missing the required "${key}" element.`), { code: 'view-reset-element-missing' });
    }
    if (typeof element.checked !== 'boolean') {
      throw new ContractError('view-reset-element-checked', `${label} "${key}" must expose an exact boolean state.`);
    }
  }
}

function requireResetButton(cameraDom) {
  const resetButton = cameraDom.resetBtn;
  if (resetButton === null || typeof resetButton !== 'object') {
    throw Object.assign(new Error('Visualization reset camera DOM is missing the required "resetBtn" element.'), { code: 'view-reset-element-missing' });
  }
  if (typeof resetButton.addEventListener !== 'function') {
    throw new ContractError('view-reset-button', 'Visualization reset "resetBtn" must support event listeners.');
  }
  return resetButton;
}

function assertChoice(value, allowedValues, label) {
  if (typeof value !== 'string' || !allowedValues.includes(value)) {
    throw new ContractError('view-reset-choice',
      `${label} must be exactly one of ${allowedValues.join(', ')}; received ${String(value)}.`
    );
  }
  return value;
}

function captureRange(input, { minimum, maximum, label }) {
  const raw = input.value;
  const value = parseRangeInput(raw, { minimum, maximum, label });
  return Object.freeze({ raw, value });
}

function captureBoolean(input, label) {
  if (typeof input.checked !== 'boolean') {
    throw new ContractError('view-reset-boolean', `${label} must be an exact boolean.`);
  }
  return input.checked;
}

function restoreRange(input, state, apply) {
  input.value = state.raw;
  apply();
}

/**
 * @param {object} options
 * @param {object} options.viewer
 * @param {object} options.renderDom
 * @param {object} options.cameraDom
 * @param {object} options.renderControls
 * @param {object} options.cameraControls
 */
export function initVisualizationReset(options) {
  const exactOptions = assertExactOptions(options);
  const {
    viewer,
    renderDom,
    cameraDom,
    renderControls,
    cameraControls
  } = exactOptions;

  requireValueElements(renderDom, RENDER_VALUE_KEYS, 'Visualization reset render DOM');
  requireDisplayElements(renderDom, RENDER_DISPLAY_KEYS, 'Visualization reset render DOM');
  requireValueElements(cameraDom, CAMERA_VALUE_KEYS, 'Visualization reset camera DOM');
  requireCheckboxElements(cameraDom, CAMERA_CHECKBOX_KEYS, 'Visualization reset camera DOM');
  const resetCameraBtn = requireResetButton(cameraDom);
  for (const method of VIEWER_METHODS) requireMethod(viewer, method, 'Visualization reset viewer');
  for (const method of RENDER_CONTROL_METHODS) requireMethod(renderControls, method, 'Visualization reset render controls');
  for (const method of CAMERA_CONTROL_METHODS) requireMethod(cameraControls, method, 'Visualization reset camera controls');

  const {
    renderModeSelect,
    sizeAttenuationInput,
    sizeAttenuationDisplay,
    smokeGridInput,
    smokeStepsInput,
    smokeDensityInput,
    smokeSpeedInput,
    smokeDetailInput,
    smokeWarpInput,
    smokeAbsorptionInput,
    smokeScatterInput,
    smokeEdgeInput,
    smokeDirectLightInput,
    cloudResolutionInput,
    noiseResolutionInput
  } = renderDom;

  const {
    navigationModeSelect,
    lookSensitivityInput,
    moveSpeedInput,
    invertLookCheckbox,
    projectilesEnabledCheckbox,
    pointerLockCheckbox,
    orbitKeySpeedInput,
    orbitReverseCheckbox,
    showOrbitAnchorCheckbox,
    planarPanSpeedInput,
    planarZoomToCursorCheckbox,
    planarInvertAxesCheckbox
  } = cameraDom;

  const lifecycleController = new AbortController();
  let destroyed = false;
  let initialUIState;

  function listen(target, eventName, listener) {
    target.addEventListener(eventName, (...args) => {
      if (destroyed) return;
      listener(...args);
    }, { signal: lifecycleController.signal });
  }

  function captureInitialState() {
    if (destroyed) return initialUIState;
    initialUIState = Object.freeze({
      // The preference, not the background shown: one the dataset opened
      // following the theme follows the theme shown at the reset.
      backgroundPreference: assertChoice(
        renderControls.getBackgroundPreference(),
        BACKGROUND_PREFERENCES,
        'Visualization background'
      ),
      renderMode: assertChoice(
        renderModeSelect.value,
        RENDER_MODES,
        'Visualization render mode'
      ),
      // The preferences too: a dataset opened with no point size chosen is
      // drawn at the size the cells open at the reset want, and one with no
      // lighting or fog chosen draws each view as its dimension opens then.
      pointSizePreference: renderControls.getPointSizePreference(),
      lightingPreference: renderControls.getLightingPreference(),
      fogPreference: renderControls.getFogPreference(),
      sizeAttenuation: captureRange(
        sizeAttenuationInput,
        { minimum: 0, maximum: 100, label: 'Size attenuation' }
      ),
      smokeGrid: captureRange(
        smokeGridInput,
        { minimum: 0, maximum: 100, label: 'Smoke grid' }
      ),
      smokeSteps: captureRange(
        smokeStepsInput,
        { minimum: 0, maximum: 100, label: 'Smoke steps' }
      ),
      smokeDensity: captureRange(
        smokeDensityInput,
        { minimum: 0, maximum: 100, label: 'Smoke density' }
      ),
      smokeSpeed: captureRange(
        smokeSpeedInput,
        { minimum: 0, maximum: 100, label: 'Smoke speed' }
      ),
      smokeDetail: captureRange(
        smokeDetailInput,
        { minimum: 0, maximum: 100, label: 'Smoke detail' }
      ),
      smokeWarp: captureRange(
        smokeWarpInput,
        { minimum: 0, maximum: 100, label: 'Smoke warp' }
      ),
      smokeAbsorption: captureRange(
        smokeAbsorptionInput,
        { minimum: 0, maximum: 100, label: 'Smoke absorption' }
      ),
      smokeScatter: captureRange(
        smokeScatterInput,
        { minimum: 0, maximum: 100, label: 'Smoke scatter' }
      ),
      smokeEdge: captureRange(
        smokeEdgeInput,
        { minimum: 0, maximum: 100, label: 'Smoke edge' }
      ),
      smokeDirectLight: captureRange(
        smokeDirectLightInput,
        { minimum: 0, maximum: 100, label: 'Smoke direct light' }
      ),
      cloudResolution: captureRange(
        cloudResolutionInput,
        { minimum: 0, maximum: 100, label: 'Cloud resolution' }
      ),
      noiseResolution: captureRange(
        noiseResolutionInput,
        { minimum: 0, maximum: 100, label: 'Noise resolution' }
      ),
      lookSensitivity: captureRange(
        lookSensitivityInput,
        { minimum: 1, maximum: 30, label: 'Look sensitivity' }
      ),
      moveSpeed: captureRange(
        moveSpeedInput,
        { minimum: 1, maximum: 500, label: 'Move speed' }
      ),
      invertLook: captureBoolean(invertLookCheckbox, 'Invert look'),
      projectilesEnabled: captureBoolean(
        projectilesEnabledCheckbox,
        'Projectile shooting'
      ),
      pointerLockEnabled: captureBoolean(pointerLockCheckbox, 'Pointer capture'),
      orbitKeySpeed: captureRange(
        orbitKeySpeedInput,
        { minimum: 1, maximum: 100, label: 'Orbit keyboard speed' }
      ),
      orbitInvertRotation: captureBoolean(
        orbitReverseCheckbox,
        'Orbit invert rotation'
      ),
      showOrbitAnchor: captureBoolean(showOrbitAnchorCheckbox, 'Show orbit anchor'),
      planarPanSpeed: captureRange(
        planarPanSpeedInput,
        { minimum: 1, maximum: 100, label: 'Planar keyboard speed' }
      ),
      planarZoomToCursor: captureBoolean(
        planarZoomToCursorCheckbox,
        'Planar zoom to cursor'
      ),
      planarInvertAxes: captureBoolean(
        planarInvertAxesCheckbox,
        'Planar invert axes'
      )
    });
    return initialUIState;
  }

  function resetVisualizationToDefaults() {
    if (destroyed) return;
    cameraControls.resetViewCamera(viewer.getFocusedViewId());

    // Through its owner, which shows it, keeps the page's colors with it and
    // marks smoke's colors made from it (`render-controls.js`).
    renderControls.setBackgroundPreference(initialUIState.backgroundPreference);

    // Navigation mode has no useful app-init capture: the page starts on Orbit
    // before any dataset exists, so restoring that value drops a 1-D or 2-D
    // embedding into Orbit — the disoriented view users are told to press this
    // button to escape. The initial default for the dataset on screen is the
    // one its current dimension implies, and applying it also hands navigation
    // back to the dimension rule.
    const navigationMode = getDefaultNavigationMode(
      viewer.getViewDimension(viewer.getFocusedViewId())
    );
    navigationModeSelect.value = navigationMode;
    viewer.setNavigationMode(navigationMode);
    cameraControls.toggleNavigationPanels(navigationMode);

    restoreRange(
      lookSensitivityInput,
      initialUIState.lookSensitivity,
      cameraControls.updateLookSensitivity
    );
    restoreRange(
      moveSpeedInput,
      initialUIState.moveSpeed,
      cameraControls.updateMoveSpeed
    );

    invertLookCheckbox.checked = initialUIState.invertLook;
    viewer.setInvertLookY(initialUIState.invertLook);
    viewer.setInvertLookX(initialUIState.invertLook);

    projectilesEnabledCheckbox.checked = initialUIState.projectilesEnabled;
    viewer.setProjectilesEnabled(initialUIState.projectilesEnabled);

    pointerLockCheckbox.checked = initialUIState.pointerLockEnabled;
    viewer.setPointerLockEnabled(initialUIState.pointerLockEnabled);

    restoreRange(
      orbitKeySpeedInput,
      initialUIState.orbitKeySpeed,
      cameraControls.updateOrbitKeySpeed
    );
    orbitReverseCheckbox.checked = initialUIState.orbitInvertRotation;
    viewer.setOrbitInvertRotation(initialUIState.orbitInvertRotation);
    showOrbitAnchorCheckbox.checked = initialUIState.showOrbitAnchor;
    viewer.setShowOrbitAnchor(initialUIState.showOrbitAnchor);

    restoreRange(
      planarPanSpeedInput,
      initialUIState.planarPanSpeed,
      cameraControls.updatePlanarPanSpeed
    );
    planarZoomToCursorCheckbox.checked = initialUIState.planarZoomToCursor;
    viewer.setPlanarZoomToCursor(initialUIState.planarZoomToCursor);
    planarInvertAxesCheckbox.checked = initialUIState.planarInvertAxes;
    viewer.setPlanarInvertAxes(initialUIState.planarInvertAxes);

    renderControls.setPointSizePreference(initialUIState.pointSizePreference);
    renderControls.setLightingPreference(initialUIState.lightingPreference);
    renderControls.setFogPreference(initialUIState.fogPreference);

    sizeAttenuationInput.value = initialUIState.sizeAttenuation.raw;
    viewer.setSizeAttenuation(initialUIState.sizeAttenuation.value / 100);
    sizeAttenuationDisplay.textContent = initialUIState.sizeAttenuation.raw;

    restoreRange(
      smokeStepsInput,
      initialUIState.smokeSteps,
      renderControls.updateSmokeStepSlider
    );
    restoreRange(
      smokeDensityInput,
      initialUIState.smokeDensity,
      renderControls.updateSmokeDensitySlider
    );
    restoreRange(
      smokeSpeedInput,
      initialUIState.smokeSpeed,
      renderControls.updateSmokeSpeedSlider
    );
    restoreRange(
      smokeDetailInput,
      initialUIState.smokeDetail,
      renderControls.updateSmokeDetailSlider
    );
    restoreRange(
      smokeWarpInput,
      initialUIState.smokeWarp,
      renderControls.updateSmokeWarpSlider
    );
    restoreRange(
      smokeAbsorptionInput,
      initialUIState.smokeAbsorption,
      renderControls.updateSmokeAbsorptionSlider
    );
    restoreRange(
      smokeScatterInput,
      initialUIState.smokeScatter,
      renderControls.updateSmokeScatterSlider
    );
    restoreRange(
      smokeEdgeInput,
      initialUIState.smokeEdge,
      renderControls.updateSmokeEdgeSlider
    );
    restoreRange(
      smokeDirectLightInput,
      initialUIState.smokeDirectLight,
      renderControls.updateSmokeDirectLightSlider
    );
    restoreRange(
      smokeGridInput,
      initialUIState.smokeGrid,
      renderControls.updateSmokeGridSlider
    );
    restoreRange(
      cloudResolutionInput,
      initialUIState.cloudResolution,
      renderControls.updateCloudResolutionSlider
    );
    restoreRange(
      noiseResolutionInput,
      initialUIState.noiseResolution,
      renderControls.updateNoiseResolutionSlider
    );

    renderModeSelect.value = initialUIState.renderMode;
    renderControls.applyRenderMode(initialUIState.renderMode);
  }

  captureInitialState();

  // The button and R (`shortcut-table.js`): the focused view's camera, as its action.
  const resetFocusedCamera = () => {
    void dispatchFromControl(
      'camera.reset',
      ofViewInFocus(viewer),
      { failure: 'Camera reset failed', category: 'render' }
    );
  };
  listen(resetCameraBtn, 'click', resetFocusedCamera);
  const withdrawResetKey = provideShortcut('camera.reset', resetFocusedCamera);

  const withdrawDisplayReset = getActions().provide('display.reset', () => {
    if (destroyed) throw new ActionRefused('The display controls are closed.', { code: 'controls-closed' });
    resetVisualizationToDefaults();
    return null;
  });

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    withdrawDisplayReset();
    withdrawResetKey();
    lifecycleController.abort();
  }

  return Object.freeze({
    captureInitialState,
    destroy
  });
}

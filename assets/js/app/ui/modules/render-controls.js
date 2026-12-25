/**
 * @fileoverview Rendering + volumetric smoke controls.
 *
 * Wires visualization controls (background, point size, lighting, fog, size
 * attenuation), the renderer controls (shader quality and the density ink's
 * strength and mix, adaptive LOD, forced LOD level, frustum culling,
 * antialiasing) and smoke controls (grid/quality/density/etc) to the Viewer.
 *
 * Antialiasing is the one control here that publishes to two places: to the
 * viewer, like its neighbors, and to `localStorage`, because the preference
 * describes the machine rather than the view. It also has a third state its
 * checkbox cannot show — `auto`, which defers to the dataset's cell count.
 * Everything else about it — ownership, restore, rollback — follows the same
 * rules as its neighbors.
 *
 * Also exposes a `markSmokeDirty()` hook used by the coordinator to trigger
 * debounced smoke rebuilds after visibility changes.
 *
 * The renderer controls are wired here, by `initUI`, before anything is
 * restored: the session serializer publishes a restored control by writing
 * the DOM and dispatching the event its owner listens for, and with no
 * listener attached yet, every restored renderer setting would stop in the
 * panel and the viewer never hear about it. Their owner is this module, which
 * `initUI` builds before anything is restored, so the restore reaches the
 * viewer by the same path a click does.
 *
 * @module ui/modules/render-controls
 */

import { lodLadder } from '../../../rendering/high-perf/draw-order.js';
import { parseFiniteNumberInRange } from '../../utils/number-utils.js';
import { notices } from '../../../utils/notices.js';
import { formatDecimal, formatMultiplier } from '../components/display-format.js';
import { formatCountOf, formatPercent } from '../../../utils/format-units.js';
import {
  antialiasingInForce,
  resolveAntialiasPreference,
  writeAntialiasPreference,
} from '../core/antialias-preference.js';
import {
  MAX_SMOKE_GRID_SIZE,
  SmokeDensityBuildError,
  SmokeUnsupportedError,
} from '../../../rendering/smoke-cloud/smoke-density-contract.js';
import { reportSmokeUnavailable } from '../../utils/smoke-availability.js';
import {
  SHADER_QUALITY_TRAITS,
  describeShaderQualities,
  isShaderQuality,
} from '../../../rendering/shader-quality.js';
import { beginViewsChange } from '../../state/managers/views-change.js';
import { requireInkMix } from '../../../rendering/ink/ink-coloring.js';
import {
  smokeAbsorptionScale,
  smokeDensityScale,
  smokeDetailScale,
  smokeDirectLightScale,
  smokeEdgeScale,
  smokeGridScale,
  smokeNoiseScale,
  smokeRayQualityScale,
  smokeResolutionScale,
  smokeScatterScale,
  smokeSpeedScale,
  smokeTurbulenceScale,
} from './smoke-control-scales.js';
import {
  formatPointSize,
  pointSizeSliderPositionForCellCount,
  pointSizeSliderPositionForWidth,
  pointSizeToSliderPosition,
  sliderPositionToPointSize,
  POINT_SIZE_SLIDER_MAXIMUM,
  POINT_SIZE_SLIDER_MINIMUM,
} from '../../../rendering/point-size-scale.js';
import {
  VIEWER_BACKGROUND_ERROR_MESSAGE,
  isViewerBackground,
  backgroundForTheme,
  BACKGROUND_FOLLOWS_THEME,
  DEFAULT_VIEWER_BACKGROUND,
} from '../../../rendering/viewer-backgrounds.js';
import { FOLLOWS_DIMENSION, openingFog, openingLighting } from '../../../rendering/opening-depth-cues.js';
import { requireExactObjectKeys, requireMethod } from '../../../utils/exact-record.js';
import { PLACES, placePath } from '../../../words/place-names.js';
import { ownDeferredAvailability } from '../core/deferred-control-readiness.js';
import { setControlAvailability } from '../../utils/control-availability.js';
import { defineControlReadout } from '../../utils/control-readout.js';
import { SMOKE_NEEDS_ONE_VIEW } from './view-controls.js';
import { ContractError, failureDetails, joinFailure, sayFailure } from '../../../utils/errors.js';
import { webStorage } from '../../../utils/web-storage.js';
import { upperFirst } from '../../../utils/text-case.js';
import { debounce } from '../../../utils/debounce.js';
import { writeText } from '../../utils/dom-utils.js';

/** Why Force LOD level is off while level of detail is. */
const FORCED_LOD_UNAVAILABLE = 'Turn Level of detail (LOD) on to force a level.';

/**
 * What a control this page sets itself records while nobody has chosen
 * (`data-session-preference-unchosen`, `state-serializer/ui-controls.js`):
 * the point size (by the open cells' count), level of detail and frustum
 * culling (by the frames measured on this machine).
 */
const AUTOMATIC = 'automatic';

const RENDER_MODES = Object.freeze(['points', 'smoke']);
const VIEWER_BACKGROUND_STORAGE_KEY = 'cellucid_viewer_background';

const RANGE_CONTROLS = Object.freeze([
  ['pointSizeInput', 'Point size slider', '0.5', POINT_SIZE_SLIDER_MINIMUM],
  ['lightingInput', 'Lighting strength', '1'],
  ['fogInput', 'Fog density', '1'],
  ['sizeAttenuationInput', 'Perspective size scaling', '1'],
  ['hpInkStrengthInput', 'Ink strength', '1'],
  ['smokeGridInput', 'Smoke grid density', '1'],
  ['smokeStepsInput', 'Smoke ray quality', '1'],
  ['smokeDensityInput', 'Smoke density', '1'],
  ['smokeSpeedInput', 'Smoke animation speed', '1'],
  ['smokeDetailInput', 'Smoke detail', '1'],
  ['smokeWarpInput', 'Smoke turbulence', '1'],
  ['smokeAbsorptionInput', 'Smoke light absorption', '1'],
  ['smokeScatterInput', 'Smoke light scattering', '1'],
  ['smokeEdgeInput', 'Smoke edge softness', '1'],
  ['smokeDirectLightInput', 'Smoke direct light', '1'],
  ['cloudResolutionInput', 'Smoke render resolution', '1'],
  ['noiseResolutionInput', 'Smoke noise resolution', '1']
]);

const DISPLAY_CONTROLS = Object.freeze([
  'pointSizeDisplay',
  'lightingDisplay',
  'fogDisplay',
  'sizeAttenuationDisplay',
  'hpInkStrengthDisplay',
  'smokeGridDisplay',
  'smokeStepsDisplay',
  'smokeDensityDisplay',
  'smokeSpeedDisplay',
  'smokeDetailDisplay',
  'smokeWarpDisplay',
  'smokeAbsorptionDisplay',
  'smokeScatterDisplay',
  'smokeEdgeDisplay',
  'smokeDirectLightDisplay',
  'cloudResolutionDisplay',
  'noiseResolutionDisplay'
]);

const VIEWER_METHODS = Object.freeze([
  'setBackground',
  'setRenderMode',
  'setPointSize',
  'setLightingStrength',
  'setFogDensity',
  'setSizeAttenuation',
  'setSmokeParams',
  'setCloudResolutionScale',
  'setNoiseTextureResolution',
  'getSmokeSupport',
  'getSmokeNoisePreparation',
  'hasSnapshots',
  'setShaderQuality',
  'setInkStrength',
  'setInkMix',
  'getInkColoring',
  'getFocusedViewId',
  'setAdaptiveLOD',
  'setForceLOD',
  'getLODLevelCount',
  'setFrustumCulling',
  'onFullDetailFrameCost',
  'onPerformanceSettingsChanged',
  'measureFullDetailFrameCost',
  'verifyFullDetailFrameCost',
  'onPresentedViewStateChanged',
  'onGraphicsReset',
  'setAntialiasing',
  'getAntialiasing',
  'isAntialiasingAvailable'
]);


/**
 * The forced-LOD slider's lowest value (-1: Auto). Its highest is the last
 * level of the ladder of the cells shown (`rendering/high-perf/draw-order.js`
 * `lodLadder`: fixed counts, so its length follows the cell count), set
 * whenever the slider is shown or touched (`syncForcedLodRange`).
 */
const FORCED_LOD_MINIMUM = -1;

/**
 * The density ink's strength at a slider position (0–100): ×0.25 to ×4 on a
 * logarithmic scale, ×1 (the typical cell at the look's typical ink) in the
 * middle, doubling every quarter of the track, so equal movements make
 * equally noticeable changes in either direction.
 */
function inkStrengthAt(position) {
  return 2 ** ((position - 50) / 25);
}

function assertExactFunction(value, label) {
  if (typeof value !== 'function') {
    throw new ContractError('render-control-function', `${label} must be one exact function.`);
  }
  return value;
}

function assertEventControl(control, label) {
  if (
    control === null
    || typeof control !== 'object'
    || typeof control.value !== 'string'
    || typeof control.addEventListener !== 'function'
  ) {
    throw new ContractError('render-control-interactive', `${label} requires one current interactive DOM control.`);
  }
}

function assertToggleControl(control, label) {
  if (
    control === null
    || typeof control !== 'object'
    || typeof control.checked !== 'boolean'
    || typeof control.addEventListener !== 'function'
  ) {
    throw new ContractError('render-control-checkbox', `${label} requires one current checkbox control.`);
  }
}

/** The markup records {@link AUTOMATIC} for a control while nobody has chosen. */
function requireAutomaticMark(control, label) {
  if (control.dataset?.sessionPreferenceUnchosen !== AUTOMATIC) {
    throw new ContractError('automatic-unchosen-value', `${label} records "${AUTOMATIC}" while none is chosen (data-session-preference-unchosen).`);
  }
}

function assertShaderQuality(value) {
  if (!isShaderQuality(value)) {
    throw new ContractError('render-quality',
      `Shader quality must be exactly ${describeShaderQualities()}.`
    );
  }
  return value;
}

function assertForcedLodControl(control, label) {
  assertEventControl(control, label);
  if (
    control.min !== String(FORCED_LOD_MINIMUM)
    || control.step !== '1'
  ) {
    throw new ContractError('lod-range-attributes',
      `${label} requires exact range attributes min="${FORCED_LOD_MINIMUM}", step="1".`
    );
  }
  return assertForcedLodLevel(control.value, label);
}

function assertForcedLodLevel(value, label) {
  const level = Number(value);
  if (
    !Number.isInteger(level)
    || level < FORCED_LOD_MINIMUM
  ) {
    throw Object.assign(new RangeError(
      `${label} must be an integer from ${FORCED_LOD_MINIMUM} on.`
    ), { code: 'lod-level' });
  }
  return level;
}

function assertHideableElement(control, label) {
  if (
    control === null
    || typeof control !== 'object'
    || typeof control.hidden !== 'boolean'
  ) {
    throw new ContractError('render-control-hideable', `${label} requires one current hideable DOM element.`);
  }
}

function assertContainer(control, label) {
  if (
    control === null
    || typeof control !== 'object'
    || control.style === null
    || typeof control.style !== 'object'
    || control.classList === null
    || typeof control.classList !== 'object'
    || typeof control.classList.toggle !== 'function'
  ) {
    throw new ContractError('render-control-container', `${label} requires one current DOM container.`);
  }
}

function assertDisplay(control, label) {
  if (
    control === null
    || typeof control !== 'object'
    || !('textContent' in control)
  ) {
    throw new ContractError('render-control-display', `${label} requires one current DOM display.`);
  }
}

function readExactRange(control, label, expectedStep, expectedMinimum = 0) {
  assertEventControl(control, label);
  if (
    control.min !== String(expectedMinimum)
    || control.max !== '100'
    || control.step !== expectedStep
  ) {
    throw new ContractError('render-range-attributes',
      `${label} requires exact range attributes min="${expectedMinimum}", `
      + `max="100", step="${expectedStep}".`
    );
  }
  const value = parseFiniteNumberInRange(
    control.value,
    expectedMinimum,
    100,
    label
  );
  const step = Number(expectedStep);
  const quotient = value / step;
  if (Math.abs(quotient - Math.round(quotient)) > 1e-9) {
    throw Object.assign(new RangeError(`${label} must align exactly to step ${expectedStep}.`), { code: 'render-range-step' });
  }
  return value;
}

function assertViewerBackground(value) {
  if (!isViewerBackground(value)) {
    throw new ContractError('viewer-background', VIEWER_BACKGROUND_ERROR_MESSAGE);
  }
  return value;
}

function assertRenderMode(value) {
  if (!RENDER_MODES.includes(value)) {
    throw new ContractError('render-mode', 'Render mode must be exactly "points" or "smoke".');
  }
  return value;
}

function assertSmokeGridSize(value) {
  if (
    !Number.isSafeInteger(value)
    || value < 8
    || value > MAX_SMOKE_GRID_SIZE
  ) {
    throw Object.assign(new RangeError(
      `Smoke grid size must be an integer from 8 through ${MAX_SMOKE_GRID_SIZE}.`
    ), { code: 'smoke-grid-size' });
  }
  return value;
}

/**
 * @param {object} options
 * @param {object} options.viewer
 * @param {object} options.dom
 * @param {HTMLSelectElement|null} options.dom.backgroundSelect
 * @param {HTMLSelectElement|null} options.dom.renderModeSelect
 * @param {HTMLElement|null} options.dom.renderModeStatus the line saying how far the smoke is prepared
 * @param {HTMLElement|null} options.dom.depthControls
 * @param {HTMLElement|null} options.dom.rendererControls
 * @param {HTMLElement|null} options.dom.pointsControls
 * @param {HTMLElement|null} options.dom.pointsPerformanceControls
 * @param {HTMLElement|null} options.dom.smokeControls
 * @param {HTMLInputElement|null} options.dom.pointSizeInput
 * @param {HTMLElement|null} options.dom.pointSizeDisplay
 * @param {HTMLInputElement|null} options.dom.lightingInput
 * @param {HTMLElement|null} options.dom.lightingDisplay
 * @param {HTMLInputElement|null} options.dom.fogInput
 * @param {HTMLElement|null} options.dom.fogDisplay
 * @param {HTMLInputElement|null} options.dom.sizeAttenuationInput
 * @param {HTMLElement|null} options.dom.sizeAttenuationDisplay
 * @param {HTMLInputElement|null} options.dom.smokeGridInput
 * @param {HTMLElement|null} options.dom.smokeGridDisplay
 * @param {HTMLInputElement|null} options.dom.smokeStepsInput
 * @param {HTMLElement|null} options.dom.smokeStepsDisplay
 * @param {HTMLInputElement|null} options.dom.smokeDensityInput
 * @param {HTMLElement|null} options.dom.smokeDensityDisplay
 * @param {HTMLInputElement|null} options.dom.smokeSpeedInput
 * @param {HTMLElement|null} options.dom.smokeSpeedDisplay
 * @param {HTMLInputElement|null} options.dom.smokeDetailInput
 * @param {HTMLElement|null} options.dom.smokeDetailDisplay
 * @param {HTMLInputElement|null} options.dom.smokeWarpInput
 * @param {HTMLElement|null} options.dom.smokeWarpDisplay
 * @param {HTMLInputElement|null} options.dom.smokeAbsorptionInput
 * @param {HTMLElement|null} options.dom.smokeAbsorptionDisplay
 * @param {HTMLInputElement|null} options.dom.smokeScatterInput
 * @param {HTMLElement|null} options.dom.smokeScatterDisplay
 * @param {HTMLInputElement|null} options.dom.smokeEdgeInput
 * @param {HTMLElement|null} options.dom.smokeEdgeDisplay
 * @param {HTMLInputElement|null} options.dom.smokeDirectLightInput
 * @param {HTMLElement|null} options.dom.smokeDirectLightDisplay
 * @param {HTMLInputElement|null} options.dom.cloudResolutionInput
 * @param {HTMLElement|null} options.dom.cloudResolutionDisplay
 * @param {HTMLInputElement|null} options.dom.noiseResolutionInput
 * @param {HTMLElement|null} options.dom.noiseResolutionDisplay
 * @param {HTMLElement|null} options.dom.inkControls
 * @param {HTMLInputElement|null} options.dom.hpInkStrengthInput
 * @param {HTMLElement|null} options.dom.hpInkStrengthDisplay
 * @param {HTMLElement|null} options.dom.inkMixRow
 * @param {HTMLSelectElement|null} options.dom.hpInkMixSelect
 * @param {{ rebuildSmokeDensity: (gridSize: number) => void }} options.smoke
 * @param {{ on: Function, off: Function }} options.state - says when the
 *   focused view's coloring may have changed (`visibility:changed`)
 */
export function initRenderControls(options) {
  requireExactObjectKeys(options, ['viewer', 'dom', 'smoke', 'state'], 'Render controls initialization');
  const { viewer, dom, smoke, state } = options;
  if (viewer === null || typeof viewer !== 'object' || Array.isArray(viewer)) {
    throw new ContractError('render-controls-viewer', 'Render controls require one current viewer object.');
  }
  for (const method of VIEWER_METHODS) {
    requireMethod(viewer, method, 'Render controls viewer');
  }
  requireExactObjectKeys(smoke, ['rebuildSmokeDensity'], 'Render controls smoke owner');
  requireMethod(smoke, 'rebuildSmokeDensity', 'Render controls smoke owner');
  if (state === null || typeof state !== 'object') {
    throw new ContractError('render-controls-state', 'Render controls require the data state.');
  }
  requireMethod(state, 'on', 'Render controls state');
  requireMethod(state, 'off', 'Render controls state');
  if (dom === null || typeof dom !== 'object' || Array.isArray(dom)) {
    throw new ContractError('render-controls-dom', 'Render controls require one current DOM inventory.');
  }

  const rebuildSmokeDensity = smoke.rebuildSmokeDensity;

  const {
    backgroundSelect,
    renderModeSelect,
    renderModeMaturityTag,
    renderModeStatus,
    depthControls,
    rendererControls,
    pointsControls,
    pointsPerformanceControls,
    smokeControls,
    pointSizeInput,
    pointSizeDisplay,
    lightingInput: lightingStrengthInput,
    lightingDisplay: lightingStrengthDisplay,
    fogInput: fogDensityInput,
    fogDisplay: fogDensityDisplay,
    sizeAttenuationInput,
    sizeAttenuationDisplay,
    smokeGridInput,
    smokeGridDisplay,
    smokeStepsInput,
    smokeStepsDisplay,
    smokeDensityInput,
    smokeDensityDisplay,
    smokeSpeedInput,
    smokeSpeedDisplay,
    smokeDetailInput,
    smokeDetailDisplay,
    smokeWarpInput,
    smokeWarpDisplay,
    smokeAbsorptionInput,
    smokeAbsorptionDisplay,
    smokeScatterInput,
    smokeScatterDisplay,
    smokeEdgeInput,
    smokeEdgeDisplay,
    smokeDirectLightInput,
    smokeDirectLightDisplay,
    cloudResolutionInput,
    cloudResolutionDisplay,
    noiseResolutionInput,
    noiseResolutionDisplay,
    hpShaderQualitySelect,
    inkControls,
    hpInkStrengthInput,
    hpInkStrengthDisplay,
    inkMixRow,
    hpInkMixSelect,
    hpLodEnabledCheckbox,
    hpLodForceInput,
    hpLodForceContainer,
    hpLodForceDisplay,
    hpFrustumCullingCheckbox,
    hpAntialiasCheckbox,
    hpAntialiasStatus,
    hpPerformanceStatus
  } = dom;

  assertEventControl(backgroundSelect, 'Viewer background selector');
  assertEventControl(renderModeSelect, 'Render mode selector');
  assertContainer(depthControls, 'Depth controls');
  assertHideableElement(renderModeMaturityTag, 'Render-mode maturity tag');
  assertHideableElement(renderModeStatus, 'Render-mode status line');
  assertContainer(rendererControls, 'Renderer controls');
  assertContainer(pointsControls, 'Point controls');
  assertContainer(pointsPerformanceControls, 'Point performance controls');
  assertContainer(smokeControls, 'Smoke controls');
  assertEventControl(hpShaderQualitySelect, 'Shader quality selector');
  assertShaderQuality(hpShaderQualitySelect.value);
  assertHideableElement(inkControls, 'Density ink controls');
  assertHideableElement(inkMixRow, 'Density ink mix row');
  assertEventControl(hpInkMixSelect, 'Density ink mix selector');
  requireInkMix(hpInkMixSelect.value);
  assertToggleControl(hpLodEnabledCheckbox, 'Adaptive LOD toggle');
  assertToggleControl(hpFrustumCullingCheckbox, 'Frustum culling toggle');
  assertToggleControl(hpAntialiasCheckbox, 'Antialiasing toggle');
  assertDisplay(hpAntialiasStatus, 'hpAntialiasStatus');
  assertDisplay(hpPerformanceStatus, 'hpPerformanceStatus');
  assertContainer(hpLodForceContainer, 'Forced LOD level row');
  assertDisplay(hpLodForceDisplay, 'hpLodForceDisplay');
  assertForcedLodControl(hpLodForceInput, 'Forced LOD level slider');
  for (const [key, label, step, minimum = 0] of RANGE_CONTROLS) {
    readExactRange(dom[key], label, step, minimum);
  }
  for (const key of DISPLAY_CONTROLS) {
    assertDisplay(dom[key], key);
  }
  if (
    typeof document === 'undefined'
    || document.documentElement === null
    || typeof document.documentElement !== 'object'
    || document.documentElement.dataset === null
    || typeof document.documentElement.dataset !== 'object'
  ) {
    throw new ContractError('render-controls-page', 'Render controls require the current document element.');
  }
  const initialBackground = assertViewerBackground(
    document.documentElement.dataset.viewerBackground
  );
  assertRenderMode(renderModeSelect.value);

  // Volumetric smoke UI state
  let smokeDirty = false;
  let smokeBuiltOnce = false;
  let smokeGridSize = MAX_SMOKE_GRID_SIZE;
  let destroyed = false;
  const domLifecycle = new AbortController();

  function listen(control, eventName, handler) {
    control.addEventListener(
      eventName,
      handler,
      { signal: domLifecycle.signal }
    );
  }

  // Slider input remains debounced. A committed visibility generation first
  // gets one paint opportunity, then starts density work in the following
  // frame so a large build cannot hide the newly published UI state.
  const rebuildSmokeOnceSettled = debounce(() => {
    if (destroyed) return;
    rebuildDirtySmokeIfActive();
  }, 300);
  let committedSmokeRebuildQueued = false;
  let smokePaintFrame = null;
  let smokeBuildFrame = null;
  // Until then the cloud on screen is of the cells before: a change of the
  // views (`state/managers/views-change.js`), which a figure or a picture of
  // the screen makes at once instead of waiting for those frames.
  let endPutOffSmoke = null;

  function putOffSmoke() {
    smokeDirty = true;
    if (renderModeSelect.value === 'smoke') endPutOffSmoke ??= beginViewsChange(rebuildDirtySmokeIfActive);
  }

  function settlePutOffSmoke() {
    endPutOffSmoke?.();
    endPutOffSmoke = null;
  }

  function rebuildDirtySmokeIfActive() {
    if (destroyed) return;
    try {
      if (renderModeSelect.value !== 'smoke' || !smokeDirty) return;
      rebuildSmokeDensity(smokeGridSize);
      markSmokeClean();
      followSmokePreparation();
    } catch (error) {
      settleSmokeBuildFailure(error);
    } finally {
      settlePutOffSmoke();
    }
  }

  function scheduleSliderSmokeRebuild() {
    if (destroyed) return;
    putOffSmoke();
    rebuildSmokeOnceSettled();
  }

  function markSmokeDirty() {
    if (destroyed) return;
    putOffSmoke();
    if (renderModeSelect.value !== 'smoke' || committedSmokeRebuildQueued) return;
    rebuildSmokeOnceSettled.cancel();
    committedSmokeRebuildQueued = true;
    smokePaintFrame = requestAnimationFrame(() => {
      smokePaintFrame = null;
      if (destroyed) {
        committedSmokeRebuildQueued = false;
        return;
      }
      smokeBuildFrame = requestAnimationFrame(() => {
        smokeBuildFrame = null;
        committedSmokeRebuildQueued = false;
        if (destroyed) return;
        rebuildDirtySmokeIfActive();
      });
    });
  }

  function markSmokeClean() {
    if (destroyed) return;
    smokeDirty = false;
    smokeBuiltOnce = true;
    rebuildSmokeOnceSettled.cancel();
    settlePutOffSmoke();
  }

  function sliderToPointSize(sliderValue) {
    const raw = parseFiniteNumberInRange(
      sliderValue,
      POINT_SIZE_SLIDER_MINIMUM,
      POINT_SIZE_SLIDER_MAXIMUM,
      'Point size slider'
    );
    return sliderPositionToPointSize(raw);
  }

  // What a slider position reads as, for the readout here and for the
  // history naming a value of the past (`app/utils/control-readout.js`).
  const pointSizeReadout = defineControlReadout(pointSizeInput, value => formatPointSize(sliderToPointSize(value)));

  function applyPointSizeFromSlider() {
    const size = sliderToPointSize(pointSizeInput.value);
    viewer.setPointSize(size);
    pointSizeDisplay.textContent = pointSizeReadout(pointSizeInput.value);
  }

  // The point size's preference, which a session, a history step and
  // `setting.set` hold (`data-session-preference`,
  // `state-serializer/ui-controls.js`): the slider's position the person
  // chose, or `automatic` while none is chosen, when the size is the one the
  // page finds: the true size of the file's spots while a view shows their
  // tissue, else the one the open cells' count wants. So the same state on
  // more or fewer cells is drawn at the size those want.
  requireAutomaticMark(pointSizeInput, 'Point size');
  let pointSizePreference = AUTOMATIC;
  /** The slider's position while none is chosen: the markup's until a dataset's cells are counted. */
  let automaticPointSize = pointSizeInput.value;
  /** @type {number|null} */
  let pointSizeCells = null;
  const SPOT_EVENTS = ['view:representation-changed', 'view:removed', 'mapping:changed', 'tissue:changed'];

  /**
   * Take a preference (a position of the slider, or `automatic`) and draw and
   * show what it means now. Refused, the one before is kept and shown.
   *
   * @param {string} preference
   */
  function setPointSizePreference(preference) {
    if (destroyed) throw Object.assign(new Error('The point size cannot be set after teardown.'), { code: 'render-controls-destroyed' });
    const show = wanted => {
      pointSizeInput.value = wanted === AUTOMATIC ? automaticPointSize : wanted;
    };
    try {
      show(preference);
      applyPointSizeFromSlider();
      pointSizePreference = preference;
    } catch (error) {
      show(pointSizePreference);
      throw error;
    } finally {
      pointSizeInput.dataset.sessionPreference = pointSizePreference;
    }
  }

  /** The automatic size's position now, for this many cells. */
  function automaticPointSizeFor(cellCount) {
    const spot = state.getSpotWidth();
    return String(spot === null ? pointSizeSliderPositionForCellCount(cellCount) : pointSizeSliderPositionForWidth(spot));
  }

  /** Follow the views to a tissue of spots and away from it; a chosen size stays. */
  function syncAutomaticPointSize() {
    if (pointSizeCells === null) return;
    const position = automaticPointSizeFor(pointSizeCells);
    if (position === automaticPointSize) return;
    automaticPointSize = position;
    if (pointSizePreference === AUTOMATIC) setPointSizePreference(AUTOMATIC);
  }
  for (const event of SPOT_EVENTS) state.on(event, syncAutomaticPointSize);

  /**
   * A dataset opens at the size its open cells want, whatever was chosen on
   * the one before it. A saved session or published view restored afterwards
   * keeps the size it holds, if one was chosen.
   *
   * @param {number} cellCount
   * @returns {number} The published point size.
   */
  function applyAutomaticPointSize(cellCount) {
    if (destroyed) {
      throw Object.assign(new Error(
        'Automatic point size cannot be published after teardown.'
      ), { code: 'render-controls-destroyed' });
    }
    automaticPointSize = automaticPointSizeFor(cellCount);
    pointSizeCells = cellCount;
    setPointSizePreference(AUTOMATIC);
    return sliderPositionToPointSize(Number(automaticPointSize));
  }

  /**
   * A dataset opens with no 3D lighting and no fog set, whatever the one
   * before it had: each view has what its dimension opens with
   * (`createDepthCue`). A saved session or published view restored afterwards
   * keeps its own.
   *
   * @param {1|2|3|null} dimension The dimension the dataset opens in, null on
   *   no layout.
   * @returns {{lighting: number, fog: number}} What the two sliders show, 0 to 1.
   */
  function applyDatasetDepthCues(dimension) {
    if (destroyed) {
      throw Object.assign(new Error('Opening depth cues cannot be published after teardown.'), { code: 'render-controls-destroyed' });
    }
    viewDimension = dimension === null ? null : requireViewDimension(dimension);
    lighting.setPreference(FOLLOWS_DIMENSION);
    fog.setPreference(FOLLOWS_DIMENSION);
    return depthCuesShown();
  }

  /** The lighting and the fog the two sliders show, 0 to 1. */
  function depthCuesShown() {
    return { lighting: Number(lightingStrengthInput.value) / 100, fog: Number(fogDensityInput.value) / 100 };
  }

  let currentRenderMode = renderModeSelect.value;
  let renderModeChangeHandler = null;

  function notifyRenderModeChange(mode) {
    if (destroyed) return;
    const observer = renderModeChangeHandler;
    if (observer === null) return;
    try {
      observer(mode);
    } catch (error) {
      const exactError = error instanceof Error
        ? error
        : Object.assign(new Error(
          'Render-mode change handler failed with a non-Error value.'
        ), { code: 'render-mode-change-failed' });
      queueMicrotask(() => {
        throw exactError;
      });
    }
  }

  function syncRenderModeUi(mode) {
    renderModeSelect.value = mode;
    // The tag names the maturity of the selected mode, so it is present exactly
    // when that mode is. `Points` is not in beta and must not wear the tag.
    renderModeMaturityTag.hidden = mode !== 'smoke';
    smokeControls.classList.toggle('visible', mode === 'smoke');
    pointsControls.classList.toggle('visible', mode === 'points');
    depthControls.style.display = mode === 'smoke' ? 'none' : 'block';
    rendererControls.style.display = mode === 'smoke' ? 'none' : 'block';
    // Level of detail and frustum culling drive the point renderer only; the
    // Performance group stays, because antialiasing below them governs the
    // drawing buffer in both modes.
    pointsPerformanceControls.hidden = mode === 'smoke';
    currentRenderMode = mode;
    if (mode !== 'smoke') settlePutOffSmoke();
    followSmokePreparation();
  }

  // While the cloud's noise is made (seconds on software GL) the cells stay
  // drawn as points (`viewer.js` `renderSmokeCloud`), and the line under
  // Render mode says how far it is, read once a frame
  // (`getSmokeNoisePreparation`: a count the generation keeps, so reading it
  // costs the generation nothing). It goes with the first smoke frame, or
  // when the mode leaves smoke.
  //
  // Until the noise is made the views do not show the smoke chosen: a change
  // of them, which a figure and a picture of the screen wait for. It ends as
  // the noise is made, fails or is given up, which needs no frame drawn.
  let smokePreparationFrame = null;
  let awaitedSmokeNoise = null;
  function followSmokePreparation() {
    const made = currentRenderMode === 'smoke' && !destroyed ? viewer.prepareSmokeNoise() : null;
    if (made !== null && made !== awaitedSmokeNoise) {
      awaitedSmokeNoise = made;
      void made.then(beginViewsChange());
    }
    saySmokePreparation();
  }
  // Between frames it only reads, which it may with the graphics away too.
  function saySmokePreparation() {
    const preparation = currentRenderMode === 'smoke' && !destroyed ? viewer.getSmokeNoisePreparation() : null;
    if (preparation === null) {
      renderModeStatus.hidden = true;
      renderModeStatus.textContent = '';
      if (smokePreparationFrame !== null) globalThis.cancelAnimationFrame?.(smokePreparationFrame);
      smokePreparationFrame = null;
      return;
    }
    // Every slice drawn leaves a few GL calls before the cloud's first frame,
    // which the line says rather than a 100% that is not done.
    const line = preparation < 1
      ? `Preparing the smoke… ${formatPercent(Math.floor(preparation * 100))}`
      : 'Drawing the smoke…';
    writeText(renderModeStatus, line);
    renderModeStatus.hidden = false;
    if (smokePreparationFrame === null && typeof globalThis.requestAnimationFrame === 'function') {
      smokePreparationFrame = globalThis.requestAnimationFrame(() => {
        smokePreparationFrame = null;
        saySmokePreparation();
      });
    }
  }

  // The noise goes with a lost graphics context, and is made again on the
  // restored one.
  const stopFollowingGraphicsReset = viewer.onGraphicsReset(phase => {
    if (phase === 'restored') followSmokePreparation();
  });

  function publishRenderMode(mode) {
    viewer.setRenderMode(mode);
    syncRenderModeUi(mode);
    notifyRenderModeChange(mode);
  }

  function settleSmokeRenderFailure(error) {
    const exactError = error instanceof Error
      ? error
      : Object.assign(new Error('Smoke rendering failed with a non-Error value.'), { code: 'smoke-rendering-failed' });
    if (destroyed) return exactError;
    smokeDirty = true;
    syncRenderModeUi('points');
    notifyRenderModeChange('points');
    // Handled: the headline below is the user-facing report, the exact
    // failure is kept for bug reports.
    console.warn('[RenderControls] Smoke rendering failed:', exactError);
    notices.error(
      'Volumetric smoke stopped rendering, so the view is back in Points.',
      { category: 'rendering', title: 'Volumetric smoke stopped' }
    );
  }

  function settleSmokeBuildFailure(error) {
    if (destroyed) return;
    smokeDirty = true;
    if (error instanceof SmokeUnsupportedError) {
      reportSmokeUnavailable(viewer.getSmokeSupport());
    } else {
      console.warn('[RenderControls] Smoke density could not be built:', error);
      // A SmokeDensityBuildError has already failed its own progress
      // notification with the same headline.
      if (!(error instanceof SmokeDensityBuildError)) {
        notices.error(
          'Volumetric smoke could not be built. Points rendering works as usual.',
          { category: 'rendering' }
        );
      }
    }
    publishRenderMode('points');
  }

  function applyRenderMode(mode) {
    if (destroyed) return false;
    const exactMode = assertRenderMode(mode);
    // A device that cannot run smoke is told so in plain words and stays in
    // Points: nothing is built, nothing half-published.
    if (exactMode === 'smoke') {
      const support = viewer.getSmokeSupport();
      if (!support.supported) {
        reportSmokeUnavailable(support);
        publishRenderMode('points');
        return false;
      }
    }
    if (exactMode === 'smoke' && viewer.hasSnapshots()) {
      throw Object.assign(new RangeError('Smoke render mode is unavailable while snapshots exist.'), { code: 'smoke-with-snapshots' });
    }

    // Build smoke volume on first switch to smoke mode, or if dirty.
    if (exactMode === 'smoke' && (!smokeBuiltOnce || smokeDirty)) {
      try {
        rebuildSmokeDensity(smokeGridSize);
        markSmokeClean();
      } catch (error) {
        settleSmokeBuildFailure(error);
        return false;
      }
    }
    publishRenderMode(exactMode);
    return true;
  }

  // ---------------------------------------------------------------------------
  // Smoke parameter sliders
  //
  // Each slider publishes exactly one renderer value through its fixed scale in
  // smoke-control-scales.js. No slider rescales another: the readout beside a
  // slider means the same thing at every grid and noise resolution.
  // ---------------------------------------------------------------------------

  function publishSmokeSlider(input, display, label, scale, publish) {
    defineControlReadout(input, position => scale(Number(position)).readout);
    const { value, readout } = scale(readExactRange(input, label, '1'));
    display.textContent = readout;
    publish(value);
  }

  function updateSmokeStepSlider() {
    publishSmokeSlider(
      smokeStepsInput, smokeStepsDisplay, 'Smoke ray quality',
      smokeRayQualityScale,
      stepMultiplier => viewer.setSmokeParams({ stepMultiplier })
    );
  }

  function updateSmokeDensitySlider() {
    publishSmokeSlider(
      smokeDensityInput, smokeDensityDisplay, 'Smoke density',
      smokeDensityScale,
      density => viewer.setSmokeParams({ density })
    );
  }

  function updateSmokeSpeedSlider() {
    publishSmokeSlider(
      smokeSpeedInput, smokeSpeedDisplay, 'Smoke animation speed',
      smokeSpeedScale,
      animationSpeed => viewer.setSmokeParams({ animationSpeed })
    );
  }

  function updateSmokeDetailSlider() {
    publishSmokeSlider(
      smokeDetailInput, smokeDetailDisplay, 'Smoke detail',
      smokeDetailScale,
      detailLevel => viewer.setSmokeParams({ detailLevel })
    );
  }

  function updateSmokeWarpSlider() {
    publishSmokeSlider(
      smokeWarpInput, smokeWarpDisplay, 'Smoke turbulence',
      smokeTurbulenceScale,
      warpStrength => viewer.setSmokeParams({ warpStrength })
    );
  }

  function updateSmokeAbsorptionSlider() {
    publishSmokeSlider(
      smokeAbsorptionInput, smokeAbsorptionDisplay, 'Smoke light absorption',
      smokeAbsorptionScale,
      lightAbsorption => viewer.setSmokeParams({ lightAbsorption })
    );
  }

  function updateSmokeScatterSlider() {
    publishSmokeSlider(
      smokeScatterInput, smokeScatterDisplay, 'Smoke light scattering',
      smokeScatterScale,
      scatterStrength => viewer.setSmokeParams({ scatterStrength })
    );
  }

  function updateSmokeEdgeSlider() {
    publishSmokeSlider(
      smokeEdgeInput, smokeEdgeDisplay, 'Smoke edge softness',
      smokeEdgeScale,
      edgeSoftness => viewer.setSmokeParams({ edgeSoftness })
    );
  }

  function updateSmokeDirectLightSlider() {
    publishSmokeSlider(
      smokeDirectLightInput, smokeDirectLightDisplay, 'Smoke direct light',
      smokeDirectLightScale,
      directLightIntensity => viewer.setSmokeParams({ directLightIntensity })
    );
  }

  updateSmokeStepSlider();
  listen(smokeStepsInput, 'input', updateSmokeStepSlider);
  updateSmokeDensitySlider();
  listen(smokeDensityInput, 'input', updateSmokeDensitySlider);
  updateSmokeSpeedSlider();
  listen(smokeSpeedInput, 'input', updateSmokeSpeedSlider);
  updateSmokeDetailSlider();
  listen(smokeDetailInput, 'input', updateSmokeDetailSlider);
  updateSmokeWarpSlider();
  listen(smokeWarpInput, 'input', updateSmokeWarpSlider);
  updateSmokeAbsorptionSlider();
  listen(smokeAbsorptionInput, 'input', updateSmokeAbsorptionSlider);
  updateSmokeScatterSlider();
  listen(smokeScatterInput, 'input', updateSmokeScatterSlider);
  updateSmokeEdgeSlider();
  listen(smokeEdgeInput, 'input', updateSmokeEdgeSlider);
  updateSmokeDirectLightSlider();
  listen(smokeDirectLightInput, 'input', updateSmokeDirectLightSlider);

  // The grid is the one smoke control that rebuilds the volume, so its
  // readout follows the slider at once and the rebuild waits for the drag to
  // settle.
  function updateSmokeGridSlider() {
    const { value: size, readout } = smokeGridScale(
      readExactRange(smokeGridInput, 'Smoke grid density', '1')
    );
    smokeGridDisplay.textContent = readout;
    if (size !== smokeGridSize) {
      smokeGridSize = size;
      scheduleSliderSmokeRebuild();
    }
  }

  {
    defineControlReadout(smokeGridInput, position => smokeGridScale(Number(position)).readout);
    const { value, readout } = smokeGridScale(
      readExactRange(smokeGridInput, 'Smoke grid density', '1')
    );
    smokeGridSize = value;
    smokeGridDisplay.textContent = readout;
  }
  listen(smokeGridInput, 'input', updateSmokeGridSlider);

  function updateCloudResolutionSlider() {
    publishSmokeSlider(
      cloudResolutionInput, cloudResolutionDisplay, 'Smoke render resolution',
      smokeResolutionScale,
      scale => viewer.setCloudResolutionScale(scale)
    );
  }

  function updateNoiseResolutionSlider() {
    publishSmokeSlider(
      noiseResolutionInput, noiseResolutionDisplay, 'Smoke noise resolution',
      smokeNoiseScale,
      size => viewer.setNoiseTextureResolution(size)
    );
    followSmokePreparation();
  }

  updateCloudResolutionSlider();
  listen(cloudResolutionInput, 'input', updateCloudResolutionSlider);
  updateNoiseResolutionSlider();
  listen(noiseResolutionInput, 'input', updateNoiseResolutionSlider);

  // ---------------------------------------------------------------------------
  // Non-smoke visualization controls
  // ---------------------------------------------------------------------------

  listen(pointSizeInput, 'input', () => setPointSizePreference(pointSizeInput.value));
  // A restore or `setting.set` hands the slider its preference
  // (`session-preference`, `ui-controls.js` `restoreValidatedControl`).
  listen(pointSizeInput, 'session-preference', () => {
    setPointSizePreference(pointSizeInput.dataset.sessionPreference);
  });

  // The Background's preference, which a session, a history step and
  // `setting.set` hold (`data-session-preference`,
  // `state-serializer/ui-controls.js`): the background the person chose, or
  // `theme` while none is chosen, when the page shows the theme's own (the
  // twin of `DEFAULT_VIEWER_BACKGROUND` for the theme, `backgroundForTheme`).
  // A theme change moves only that background and changes no setting, so it
  // is a step of the layout alone.
  if (backgroundSelect.dataset?.sessionPreferenceUnchosen !== BACKGROUND_FOLLOWS_THEME) {
    throw new ContractError('background-unchosen-value', `The Background select records "${BACKGROUND_FOLLOWS_THEME}" while no background is chosen (data-session-preference-unchosen).`);
  }
  /** The background this browser keeps as the person's pick, or null. */
  function keptBackground() {
    let kept;
    try {
      kept = webStorage('localStorage')?.getItem(VIEWER_BACKGROUND_STORAGE_KEY) ?? null;
    } catch {
      kept = null;
    }
    return isViewerBackground(kept) ? kept : null;
  }
  function shownTheme() {
    const theme = document.documentElement.dataset.theme;
    if (theme !== 'light' && theme !== 'dark') throw new ContractError('page-theme-missing', 'The page shows no theme (light or dark).');
    return theme;
  }
  // The bootstrap showed the kept pick, else the theme's own
  // (`ui/core/theme-init.js`): the preference is that pick, else none.
  let backgroundPreference = keptBackground() ?? BACKGROUND_FOLLOWS_THEME;
  // The theme can have changed since, before the page listens for it below
  // (the Theme menu answers from the start; the computer's changes when it does).
  let currentBackground = backgroundPreference === BACKGROUND_FOLLOWS_THEME
    ? backgroundForTheme(initialBackground, shownTheme()) : initialBackground;
  backgroundSelect.dataset.sessionPreference = backgroundPreference;
  backgroundSelect.value = currentBackground;
  document.documentElement.dataset.viewerBackground = currentBackground;
  viewer.setBackground(currentBackground);

  /** Show `next` in the viewer, the menu and the page's colors. */
  function showBackground(next) {
    viewer.setBackground(next);
    // Smoke's colors of the cells with no value or not read are made
    // from the background (`rendering/read-cell-layer.js`).
    markSmokeDirty();
    backgroundSelect.value = next;
    document.documentElement.dataset.viewerBackground = next;
    currentBackground = next;
  }

  /**
   * Take a preference (a background, or `theme`) and show what it means now.
   * Nothing is kept in this browser: a restore or an action is not the
   * person's pick. On a failure the preference is put back and the background
   * shown stays.
   */
  function setBackgroundPreference(preference) {
    if (destroyed) throw Object.assign(new Error('The Background cannot be set after teardown.'), { code: 'render-controls-destroyed' });
    try {
      const next = preference === BACKGROUND_FOLLOWS_THEME
        ? backgroundForTheme(DEFAULT_VIEWER_BACKGROUND, shownTheme())
        : assertViewerBackground(preference);
      if (next !== currentBackground) showBackground(next);
    } catch (error) {
      // What shows it is set last (`showBackground`), so it is still the one before.
      backgroundSelect.dataset.sessionPreference = backgroundPreference;
      throw error;
    }
    backgroundPreference = preference;
    backgroundSelect.dataset.sessionPreference = preference;
  }

  // ThemeManager tells the page's window (`utils/theme-manager.js`).
  const themeTarget = backgroundSelect.ownerDocument?.defaultView ?? null;
  if (themeTarget !== null) {
    listen(themeTarget, 'cellucid:theme-change', event => {
      if (backgroundPreference !== BACKGROUND_FOLLOWS_THEME) return;
      const next = backgroundForTheme(DEFAULT_VIEWER_BACKGROUND, event.detail.theme);
      if (next !== currentBackground) showBackground(next);
    });
  }
  // A restore or `setting.set` hands the control its preference
  // (`session-preference`, `ui-controls.js` `restoreValidatedControl`).
  listen(backgroundSelect, 'session-preference', () => {
    setBackgroundPreference(backgroundSelect.dataset.sessionPreference);
  });
  // A pick in the menu is the person's choice: the preference, and kept for
  // the next visit where this browser keeps anything for the site
  // (`utils/web-storage.js`); the pick is made either way.
  listen(backgroundSelect, 'change', () => {
    const priorKept = keptBackground();
    let preferencePublished = false;
    let viewerPublished = false;
    try {
      const next = assertViewerBackground(backgroundSelect.value);
      try {
        const storage = webStorage('localStorage');
        if (storage !== null) {
          storage.setItem(VIEWER_BACKGROUND_STORAGE_KEY, next);
          preferencePublished = true;
        }
      } catch {
        // A full or refusing store: this page keeps the pick.
      }
      viewer.setBackground(next);
      viewerPublished = true;
      markSmokeDirty();
      // Last, so a failure above leaves what the rollback puts back.
      document.documentElement.dataset.viewerBackground = next;
      currentBackground = next;
      backgroundPreference = next;
      backgroundSelect.dataset.sessionPreference = next;
    } catch (error) {
      backgroundSelect.value = currentBackground;
      const rollbackFailures = [];
      if (preferencePublished) {
        try {
          const storage = webStorage('localStorage');
          if (priorKept === null) storage?.removeItem(VIEWER_BACKGROUND_STORAGE_KEY);
          else storage?.setItem(VIEWER_BACKGROUND_STORAGE_KEY, priorKept);
        } catch (rollbackError) {
          rollbackFailures.push(rollbackError);
        }
      }
      if (viewerPublished) {
        try {
          viewer.setBackground(currentBackground);
        } catch (rollbackError) {
          rollbackFailures.push(rollbackError);
        }
      }
      document.documentElement.dataset.viewerBackground = currentBackground;
      if (rollbackFailures.length > 0) {
        throw new AggregateError(
          [error, ...rollbackFailures],
          'Viewer background publication and rollback both failed.'
        );
      }
      throw error;
    }
  });

  for (const input of [lightingStrengthInput, fogDensityInput, sizeAttenuationInput]) {
    defineControlReadout(input, value => formatDecimal(Number(value), 0));
  }

  /**
   * A depth cue's slider and its preference, which a session, a history step
   * and `setting.set` hold (`data-session-preference`,
   * `state-serializer/ui-controls.js`): the slider's position the person
   * chose, for every view, or `dimension` while none is chosen, when the
   * viewer draws each view as its dimension opens
   * (`rendering/opening-depth-cues.js`). So a view switched to another
   * dimension takes that one's and no setting changes: the switch is one step,
   * and its undo puts both back.
   *
   * @param {object} cue
   * @param {HTMLInputElement} cue.input
   * @param {HTMLElement} cue.display
   * @param {string} cue.label The slider's name in a refusal (`RANGE_CONTROLS`)
   * @param {(dimension: 1|2|3|null) => number} cue.opening What a view of that dimension opens with, 0 to 1
   * @param {(value: number|null) => void} cue.apply The viewer's setter, null for each view's own
   */
  function createDepthCue({ input, display, label, opening, apply }) {
    if (input.dataset?.sessionPreferenceUnchosen !== FOLLOWS_DIMENSION) {
      throw new ContractError('depth-cue-unchosen-value', `The ${label} slider records "${FOLLOWS_DIMENSION}" while none is chosen (data-session-preference-unchosen).`);
    }
    let preference = FOLLOWS_DIMENSION;

    /** The slider and its readout: the value chosen, else the one the view worked in is drawn with. */
    function show() {
      input.value = preference === FOLLOWS_DIMENSION
        ? String(Math.round(opening(viewDimension) * 100))
        : preference;
      display.textContent = formatDecimal(Number(input.value), 0);
    }

    /**
     * Take a preference (a position of the slider, or `dimension`) and draw and
     * show what it means now. Refused, the one before is kept and shown.
     *
     * @param {string} next
     */
    function setPreference(next) {
      if (destroyed) throw Object.assign(new Error(`${label} cannot be set after teardown.`), { code: 'render-controls-destroyed' });
      try {
        if (next === FOLLOWS_DIMENSION) {
          apply(null);
        } else {
          input.value = next;
          apply(readExactRange(input, label, '1') / 100);
        }
        preference = next;
      } finally {
        input.dataset.sessionPreference = preference;
        show();
      }
    }

    listen(input, 'input', () => setPreference(input.value));
    // A restore or `setting.set` hands the slider its preference
    // (`session-preference`, `ui-controls.js` `restoreValidatedControl`).
    listen(input, 'session-preference', () => setPreference(input.dataset.sessionPreference));
    return { getPreference: () => preference, setPreference, show };
  }

  const lighting = createDepthCue({
    input: lightingStrengthInput,
    display: lightingStrengthDisplay,
    label: 'Lighting strength',
    opening: openingLighting,
    apply: value => viewer.setLightingStrength(value),
  });
  const fog = createDepthCue({
    input: fogDensityInput,
    display: fogDensityDisplay,
    label: 'Fog density',
    opening: openingFog,
    apply: value => viewer.setFogDensity(value),
  });

  function updateSizeAttenuation() {
    const raw = readExactRange(
      sizeAttenuationInput,
      'Perspective size scaling',
      '1'
    );
    viewer.setSizeAttenuation(raw / 100);
    sizeAttenuationDisplay.textContent = formatDecimal(raw, 0);
  }

  listen(sizeAttenuationInput, 'input', updateSizeAttenuation);

  applyRenderMode(renderModeSelect.value);
  listen(renderModeSelect, 'change', () => {
    const requested = assertRenderMode(renderModeSelect.value);
    if (requested === 'smoke' && viewer.hasSnapshots()) {
      renderModeSelect.value = currentRenderMode;
      notices.warning(
        `${upperFirst(SMOKE_NEEDS_ONE_VIEW)}.`,
        { category: 'rendering' }
      );
      return;
    }
    applyRenderMode(requested);
  });

  // ---------------------------------------------------------------------------
  // Renderer controls: shader quality, adaptive LOD, forced LOD, culling
  //
  // Publication is transactional in the viewer: a rejected change leaves the
  // renderer's previous value authoritative, so the control returns to the last
  // value the renderer accepted rather than keeping the one it refused. These
  // baselines are that record, seeded from the markup defaults, which are the
  // values the renderer is constructed with.
  // ---------------------------------------------------------------------------

  let acceptedShaderQuality = assertShaderQuality(hpShaderQualitySelect.value);
  let acceptedFrustumEnabled = hpFrustumCullingCheckbox.checked;
  let acceptedLodEnabled = hpLodEnabledCheckbox.checked;
  let acceptedForcedLodValue = hpLodForceInput.value;

  function formatForcedLodLevel(level) {
    return level < 0 ? 'Auto' : String(level);
  }

  // The slider reaches the last level of the cells shown; the renderer
  // draws a level past it as the last (full detail).
  function syncForcedLodRange() {
    hpLodForceInput.max = String(Math.max(0, viewer.getLODLevelCount() - 1));
  }

  /**
   * The forced-level slider's range for a dataset of `cellCount` cells, set
   * as it is published and before any saved state is replayed (a session's
   * level must find its level there, not the previous dataset's range).
   */
  function applyDatasetLodRange(cellCount) {
    if (!Number.isSafeInteger(cellCount) || cellCount <= 0) {
      throw Object.assign(new RangeError('The forced-level range requires one positive safe integer cell count.'), { code: 'cell-count' });
    }
    hpLodForceInput.max = String(lodLadder(cellCount).length - 1);
  }

  // The row stays where it is while level of detail is off, unavailable
  // and saying why: the page turns level of detail on and off by itself
  // (`onFullDetailFrameCost` below), and a row that appeared and went with
  // it moved every control under it 40 px at a time the GPU decided.
  // Offered once the deferred controls are admitted only while level of detail is on.
  ownDeferredAvailability(hpLodForceInput, () => (acceptedLodEnabled ? null : FORCED_LOD_UNAVAILABLE));
  defineControlReadout(hpLodForceInput, value => formatForcedLodLevel(assertForcedLodLevel(value, 'Forced LOD level')));
  function syncForcedLodUi() {
    syncForcedLodRange();
    // Why it is unavailable, on the slider (`setControlAvailability`) and on
    // its row (a disabled slider gets no hover in every browser).
    const reason = acceptedLodEnabled ? null : FORCED_LOD_UNAVAILABLE;
    setControlAvailability(hpLodForceInput, reason);
    hpLodForceContainer.title = reason ?? '';
    hpLodForceDisplay.textContent = formatForcedLodLevel(
      assertForcedLodLevel(hpLodForceInput.value, 'Forced LOD level')
    );
  }

  function reportRendererControlFailure(control, error) {
    const exactError = error instanceof Error ? error : Object.assign(new Error(String(error)), { code: 'render-control-failed' });
    console.error(`[RenderControls] ${control} could not be changed:`, exactError);
    try {
      notices.error(
        `${joinFailure(`${control} was not changed`, sayFailure(exactError))}`,
        { ...failureDetails(exactError),
          category: 'rendering',
          title: 'Renderer setting unavailable'
        }
      );
    } catch (notificationError) {
      // Control state is already coherent. Notification delivery is
      // observational and must not escape the synchronous DOM event.
      console.error(
        '[RenderControls] Renderer control failure notification was not delivered:',
        notificationError
      );
    }
  }

  listen(hpShaderQualitySelect, 'change', () => {
    const previousQuality = acceptedShaderQuality;
    let requestedQuality;
    try {
      requestedQuality = assertShaderQuality(hpShaderQualitySelect.value);
      viewer.setShaderQuality(requestedQuality);
      acceptedShaderQuality = requestedQuality;
    } catch (error) {
      hpShaderQualitySelect.value = previousQuality;
      reportRendererControlFailure('Shader quality', error);
    }
    syncInkControls();
  });

  // ---------------------------------------------------------------------------
  // Density ink: its strength and its mix
  //
  // Both are the viewer's settings whatever the look (a session restores them
  // in any order with the quality), shown only while the look is density ink.
  // The mix means something only for a continuous field: the row shows while
  // the focused view's cells are colored by one (`getInkColoring`), and a
  // categorical field always mixes its colors. That coloring changes when a
  // field is activated or another view is focused, every one of which the
  // state says as `visibility:changed`, after publishing the view's colors
  // and its coloring to the viewer.
  //
  // The rows ship hidden and are not in the deferred list
  // (`deferred-control-readiness.js`): they show only once the quality select
  // (itself deferred) has been wired and set to the look.
  // ---------------------------------------------------------------------------

  /**
   * The viewer left the density ink, whose targets the GPU refused at the
   * frame's size, for the look it was entered from (`quality`): the select
   * shows that look, and the refusal is said once.
   *
   * @param {Error} error
   * @param {string} quality
   */
  function settleInkRenderFailure(error, quality) {
    if (destroyed) return;
    acceptedShaderQuality = assertShaderQuality(quality);
    hpShaderQualitySelect.value = acceptedShaderQuality;
    syncInkControls();
    console.warn('[RenderControls] Density ink stopped rendering:', error);
    notices.error(
      joinFailure('The density ink stopped, so the view is drawn in the look before it', sayFailure(error)),
      { ...failureDetails(error), category: 'rendering', title: 'Density ink stopped' }
    );
  }

  /** The background chosen could not be made on this GPU: the plot keeps its plain color, and the person is told why. */
  function sayBackdropLookFailure(error) {
    if (destroyed) return;
    notices.error(
      joinFailure('The background could not be drawn, so the plot keeps its plain color', sayFailure(error)),
      { ...failureDetails(error), category: 'rendering', title: 'Background not drawn' }
    );
  }

  function syncInkControls() {
    const inkShown = SHADER_QUALITY_TRAITS[acceptedShaderQuality].ink;
    inkControls.hidden = !inkShown;
    inkMixRow.hidden = !inkShown
      || viewer.getInkColoring(viewer.getFocusedViewId()).field !== 'continuous';
  }

  const readInkStrength = defineControlReadout(
    hpInkStrengthInput,
    value => formatMultiplier(inkStrengthAt(Number(value)), 2)
  );

  function updateInkStrength() {
    const position = readExactRange(hpInkStrengthInput, 'Ink strength', '1');
    viewer.setInkStrength(inkStrengthAt(position));
    hpInkStrengthDisplay.textContent = readInkStrength(String(position));
  }

  function updateInkMix() {
    viewer.setInkMix(requireInkMix(hpInkMixSelect.value));
  }

  listen(hpInkStrengthInput, 'input', updateInkStrength);
  listen(hpInkMixSelect, 'change', updateInkMix);
  state.on('visibility:changed', syncInkControls);
  updateInkStrength();
  updateInkMix();
  syncInkControls();

  listen(hpFrustumCullingCheckbox, 'change', () => {
    const requestedEnabled = hpFrustumCullingCheckbox.checked;
    const previousEnabled = acceptedFrustumEnabled;
    try {
      ownPerformanceCall(() => viewer.setFrustumCulling(requestedEnabled));
      acceptedFrustumEnabled = requestedEnabled;
      if (!pageSetsPerformance) choosePerformance(hpFrustumCullingCheckbox);
    } catch (error) {
      hpFrustumCullingCheckbox.checked = previousEnabled;
      reportRendererControlFailure('Frustum culling', error);
    }
  });

  listen(hpLodEnabledCheckbox, 'change', () => {
    const requestedEnabled = hpLodEnabledCheckbox.checked;
    const previousEnabled = acceptedLodEnabled;
    const previousForcedValue = acceptedForcedLodValue;
    let featurePublished = false;
    try {
      ownPerformanceCall(() => viewer.setAdaptiveLOD(requestedEnabled));
      featurePublished = true;
      // Enabling starts from adaptive mode. Disabling already resets the
      // renderer's global force level as part of the atomic toggle.
      if (requestedEnabled) viewer.setForceLOD(FORCED_LOD_MINIMUM);
      acceptedLodEnabled = requestedEnabled;
      acceptedForcedLodValue = String(FORCED_LOD_MINIMUM);
      hpLodForceInput.value = acceptedForcedLodValue;
      syncForcedLodUi();
      if (!pageSetsPerformance) choosePerformance(hpLodEnabledCheckbox);
    } catch (error) {
      const failures = [error];
      if (featurePublished) {
        try {
          ownPerformanceCall(() => viewer.setAdaptiveLOD(previousEnabled));
          if (previousEnabled) {
            viewer.setForceLOD(
              assertForcedLodLevel(previousForcedValue, 'Forced LOD level')
            );
          }
        } catch (rollbackError) {
          failures.push(rollbackError);
        }
      }
      hpLodEnabledCheckbox.checked = previousEnabled;
      hpLodForceInput.value = previousForcedValue;
      syncForcedLodUi();
      reportRendererControlFailure(
        'Adaptive LOD',
        failures.length === 1
          ? error
          : new AggregateError(
            failures,
            'Adaptive LOD publication and UI rollback failed.'
          )
      );
    }
  });

  listen(hpLodForceInput, 'pointerdown', syncForcedLodRange);
  listen(hpLodForceInput, 'focus', syncForcedLodRange);

  listen(hpLodForceInput, 'input', () => {
    const previousForcedValue = acceptedForcedLodValue;
    try {
      const requestedLevel = assertForcedLodLevel(
        hpLodForceInput.value,
        'Forced LOD level'
      );
      viewer.setForceLOD(requestedLevel);
      acceptedForcedLodValue = String(requestedLevel);
      hpLodForceDisplay.textContent = formatForcedLodLevel(requestedLevel);
      // A level chosen is a choice of the levels it is one of: kept on where this page had turned them on.
      if (requestedLevel !== FORCED_LOD_MINIMUM && acceptedLodEnabled && !performanceChosen(hpLodEnabledCheckbox)) choosePerformance(hpLodEnabledCheckbox);
    } catch (error) {
      hpLodForceInput.value = previousForcedValue;
      syncForcedLodUi();
      reportRendererControlFailure('Forced LOD level', error);
    }
  });

  // The forced-LOD row means nothing while adaptive LOD is off -- the
  // renderer ignores the global forced level in that state -- so it is
  // unavailable then (`syncForcedLodUi`), never removed.
  syncForcedLodUi();

  // ---------------------------------------------------------------------------
  // Level of detail and culling, turned on when they are needed
  //
  // Both are off until drawing every cell is measured too slow for
  // interaction on this device (`rendering/full-detail-frame-cost.js`: a
  // frame of every cell proven over the interactive budget, whether the GPU
  // or the page's own code takes it); then both are turned on and the frames
  // drawn with them measured
  // (`verifyFullDetailFrameCost`): worth the cells they leave out (within the
  // budget, or at least twice as fast), they stay and the tip says why;
  // otherwise they go off again for this framing, so every cell is drawn, the
  // tip says what was measured, and the next framing (the view moved and
  // settled) is measured afresh, unless the cells are not what makes frames
  // slow here (`hopeless`). Going back to a representation measured before
  // applies its answer at once (`known`): nothing is drawn to measure it
  // again. The measurement, not a cell count or the
  // dimension, decides (where the ladder has no reduced level and every cell
  // is in view, neither can draw fewer, so such a framing is not measured at
  // all, `nothing-fewer`). What this page turns on is this machine's: the boxes'
  // preference (`data-session-preference`, `state-serializer/ui-controls.js`),
  // which a session, a history step and `setting.set` hold, stays
  // `automatic`, so a state saved here is measured afresh where it is opened.
  // A change of either box by a person, an agent or a restored state is a
  // choice (`on`, `off`): from then on the page leaves both as they are,
  // until both are `automatic` again. A caller of the viewer that
  // sets either itself (a benchmark configuration, a notebook, a test) makes
  // the choice of that opening: its later reports are left alone, and the
  // next opening is measured as any.
  // Every measurement the viewer starts (a dataset's cells published, grown
  // or cut, a representation not measured yet, a restored context, a new
  // framing) is
  // said first (`measuring`): what this page turned on goes off then, and the
  // measurement turns it on and verifies it again, as at the first opening.
  // Its basis changed: kept unverified, it could make frames slower.
  // ---------------------------------------------------------------------------

  /**
   * A measured frame time (`full-detail-frame-cost.js` bounds): one number
   * when the instrument resolved it to the millisecond, else the range the
   * frame lies in.
   */
  function formatFrameMilliseconds({ lo, hi }) {
    const [low, high] = [Math.round(lo), Math.round(hi)];
    return low === high ? `${low} ms` : `${low}–${high} ms`;
  }

  const PERFORMANCE_BOXES = Object.freeze([hpLodEnabledCheckbox, hpFrustumCullingCheckbox]);
  for (const checkbox of PERFORMANCE_BOXES) requireAutomaticMark(checkbox, checkbox === hpLodEnabledCheckbox ? 'Level of detail' : 'Frustum culling');
  /** Each box's preference as this page holds it: `automatic`, `on` or `off`. @type {Map<HTMLInputElement, string>} */
  const performancePreferences = new Map(PERFORMANCE_BOXES.map(checkbox => [checkbox, AUTOMATIC]));
  /** This page is changing a box itself: no choice, and no step of the history. */
  let pageSetsPerformance = false;
  let automaticPerformance = null;
  // The opening a caller of the viewer set level of detail or culling in.
  let callerPerformanceOpening = null;
  // Calls of this module's own (a box's change, its rollback), told apart
  // from a caller's (`onPerformanceSettingsChanged`).
  let ownPerformanceCalls = 0;
  // Waiting for the next framing (a camera that moved and settled, another
  // focused pane) after a choice not worth it: then measured afresh.
  let stopWaitingForFraming = null;

  /** Whether a choice stands for this box; without one, for either (the page then turns on neither). */
  function performanceChosen(checkbox = null) {
    return (checkbox === null ? PERFORMANCE_BOXES : [checkbox]).some(box => performancePreferences.get(box) !== AUTOMATIC);
  }

  function setPerformancePreference(checkbox, preference) {
    performancePreferences.set(checkbox, preference);
    checkbox.dataset.sessionPreference = preference;
  }

  /** The box stands as it is by choice. */
  function choosePerformance(checkbox) {
    setPerformancePreference(checkbox, checkbox.checked ? 'on' : 'off');
    automaticPerformance = null;
    hpPerformanceStatus.textContent = '';
    stopWaiting();
  }

  /** Set a box for this page; its event reaches the box's own listener only. */
  function setPerformanceBox(checkbox, enabled) {
    if (checkbox.checked === enabled) return false;
    checkbox.checked = enabled;
    pageSetsPerformance = true;
    try {
      checkbox.dispatchEvent(new Event('change'));
    } finally {
      pageSetsPerformance = false;
    }
    return checkbox.checked === enabled;
  }

  // A restore or `setting.set` hands a box its preference
  // (`session-preference`, `ui-controls.js` `restoreValidatedControl`). Back
  // at `automatic` for both, what is on goes off and the frame is measured
  // afresh, as at an opening.
  for (const checkbox of PERFORMANCE_BOXES) {
    listen(checkbox, 'session-preference', () => {
      const preference = checkbox.dataset.sessionPreference;
      const enabled = preference === 'on';
      setPerformanceBox(checkbox, enabled);
      if (checkbox.checked !== enabled) {
        // The viewer refused it, and the person was told: the preference before stands.
        checkbox.dataset.sessionPreference = performancePreferences.get(checkbox);
        return;
      }
      if (preference !== AUTOMATIC) {
        choosePerformance(checkbox);
        return;
      }
      setPerformancePreference(checkbox, AUTOMATIC);
      if (performanceChosen()) return;
      for (const box of PERFORMANCE_BOXES) setPerformanceBox(box, false);
      viewer.measureFullDetailFrameCost();
    });
  }

  function stopWaiting() {
    if (stopWaitingForFraming !== null) stopWaitingForFraming();
    stopWaitingForFraming = null;
  }

  // Waiting goes on until a measurement starts (`measuring`): a framing with
  // nothing to measure (`nothing-fewer`) leaves it waiting for the next.
  function waitForNextFraming() {
    if (stopWaitingForFraming !== null) return;
    stopWaitingForFraming = viewer.onPresentedViewStateChanged(({ reason }) => {
      if (reason !== 'camera-settled' && reason !== 'focus') return;
      if (!destroyed && !performanceChosen()) viewer.measureFullDetailFrameCost();
    });
  }

  function notify(message) {
    try {
      notices.info(message, { category: 'rendering' });
    } catch (error) {
      console.error('[RenderControls] The level-of-detail notice was not delivered:', error);
    }
  }

  function ownPerformanceCall(call) {
    ownPerformanceCalls += 1;
    try {
      return call();
    } finally {
      ownPerformanceCalls -= 1;
    }
  }

  const stopFollowingCallerPerformance = viewer.onPerformanceSettingsChanged(({ opening }) => {
    if (destroyed || ownPerformanceCalls > 0) return;
    // Set by a caller: this opening's choice is made. What this page turned
    // on stays recorded, so the next opening still turns it off; the
    // framing this page waited for is not measured.
    callerPerformanceOpening = opening;
    hpPerformanceStatus.textContent = '';
    stopWaiting();
  });

  /** This page's own choice goes off: every cell is drawn. */
  function turnOffAutomatically() {
    if (automaticPerformance === null) return;
    if (automaticPerformance.lod) setPerformanceBox(hpLodEnabledCheckbox, false);
    if (automaticPerformance.culling) setPerformanceBox(hpFrustumCullingCheckbox, false);
    automaticPerformance = null;
  }

  /**
   * What can draw fewer cells, as the tip names it: level of detail where the
   * ladder has a reduced level (below its first count every level is every
   * cell, `lodLadder`), and culling with it, since a view that opens with
   * every cell in it is moved into; culling alone only where a cell of the
   * frames measured may lie outside its view.
   */
  function fewerCellsBy(cullable) {
    const lod = viewer.getLODLevelCount() > 1;
    return [...(lod ? ['level of detail'] : []), ...(lod || cullable ? ['frustum culling'] : [])];
  }

  /** Turn on what can draw fewer cells here (`fewerCellsBy`), and answer whether anything was. */
  function turnOnAutomatically({ budgetMilliseconds, cullable }) {
    const turned = fewerCellsBy(cullable)
      .filter(name => setPerformanceBox(name === 'level of detail' ? hpLodEnabledCheckbox : hpFrustumCullingCheckbox, true));
    if (turned.length === 0) return false;
    // What this page turned on for the opening, with what it turned on at an
    // earlier answer of the same opening (a representation measured afresh).
    automaticPerformance = Object.freeze({
      lod: automaticPerformance?.lod === true || turned.includes('level of detail'),
      culling: automaticPerformance?.culling === true || turned.includes('frustum culling'),
      turned: Object.freeze(turned),
      budgetMilliseconds,
    });
    return true;
  }

  /** Why the choice is on, from its measurement: what the tip and the notice say. */
  function saysWhyOn(event) {
    return `a frame of every cell took ${formatFrameMilliseconds(event.fullFrame)} on this device, `
      + `over the ${Math.round(automaticPerformance.budgetMilliseconds)} ms that keeps moving the view smooth, and ${formatFrameMilliseconds(event.frame)} with ${automaticPerformance.turned.join(' and ')}`;
  }

  /** Every cell is drawn, and why: what `turned` was measured to do, or what every frame takes here without it. */
  function keepEveryCell(turned, event) {
    if (event.tried === false) {
      hpPerformanceStatus.textContent = `Every cell drawn: a frame takes ${formatFrameMilliseconds(event.fullFrame)} on this device, `
        + `and at least ${Math.round(event.frame.lo)} ms however few cells it draws.`;
      waitForNextFraming();
      return;
    }
    const why = {
      'not-faster': 'no faster here',
      'too-little': 'not enough faster to leave cells out',
      unresolved: 'closer than this browser can time',
    }[event.verdict];
    hpPerformanceStatus.textContent = `Every cell drawn: ${turned.join(' and ')} measured ${formatFrameMilliseconds(event.frame)} a frame `
      + `against ${formatFrameMilliseconds(event.fullFrame)} without, ${why}.${event.hopeless ? '' : ' Measured again when the view moves.'}`;
    waitForNextFraming();
  }

  const stopFollowingFrameCost = viewer.onFullDetailFrameCost(event => {
    if (destroyed || performanceChosen() || event.opening === callerPerformanceOpening) return;
    if (event.kind === 'measuring') {
      // A new measurement: no framing of the last to wait for, and this
      // page's own choice off, so the frames of every cell are measured.
      stopWaiting();
      if (automaticPerformance === null) return;
      turnOffAutomatically();
      hpPerformanceStatus.textContent = '';
      return;
    }
    if (event.kind === 'nothing-fewer') {
      // No choice could change this framing's answer: not measured; the next
      // framing (a zoom that leaves cells out) is looked at afresh.
      waitForNextFraming();
      return;
    }
    if (event.kind === 'known') {
      // The same cells, measured in this dimension before, or frames that are slow whatever they draw.
      stopWaiting();
      if (event.verdict !== 'faster') {
        turnOffAutomatically();
        keepEveryCell(fewerCellsBy(event.cullable), event);
      } else if (automaticPerformance !== null || turnOnAutomatically(event)) {
        hpPerformanceStatus.textContent = `Turned on for this dataset: ${saysWhyOn(event)}. Turn either off to draw every cell.`;
      }
      return;
    }
    if (event.kind === 'too-slow') {
      if (!turnOnAutomatically(event)) {
        waitForNextFraming();
        return;
      }
      hpPerformanceStatus.textContent = `A frame of every cell took ${formatFrameMilliseconds(event.frame)} here; `
        + `measuring ${automaticPerformance.turned.join(' and ')}.`;
      // Kept only if its frames are worth the cells left out (`verified`).
      viewer.verifyFullDetailFrameCost();
      return;
    }
    if (event.kind !== 'verified' || automaticPerformance === null) return;
    const { turned } = automaticPerformance;
    if (event.verdict === 'faster') {
      const measured = saysWhyOn(event);
      hpPerformanceStatus.textContent = `Turned on for this dataset: ${measured}. Turn either off to draw every cell.`;
      notify(`${turned.length === 2 ? 'Level of detail and frustum culling are' : `${upperFirst(turned[0])} is`} on: ${measured}. ${placePath(PLACES.visualization, PLACES.performance)} can turn ${turned.length === 2 ? 'them' : 'it'} off.`);
      return;
    }
    // Every cell is drawn unless leaving cells out is proven worth it: off
    // again, for this framing, saying what was measured.
    turnOffAutomatically();
    keepEveryCell(turned, event);
  });

  // ---------------------------------------------------------------------------
  // Antialiasing
  //
  // A live setting, published to the viewer like any other. It was not always:
  // `antialias` is a WebGL context-creation attribute, and while the drawing
  // buffer carried it the control could only store a preference and tell the user
  // to reload. `rendering/scene-msaa-target.js` moved multisampling into a
  // renderbuffer the application owns, so a change now reaches the next frame.
  //
  // The checkbox has two states and the preference has three. `auto` is the
  // third, and it is what the box shows when the user has not chosen: ticked or
  // not according to the dataset, per `ui/core/antialias-preference.js`. Touching
  // the box is what turns `auto` into a choice — after that the dataset stops
  // deciding, which is the only reading of an explicit click that respects it.
  // ---------------------------------------------------------------------------

  const antialiasingAvailable = viewer.isAntialiasingAvailable();
  const storedAntialias = resolveAntialiasPreference(webStorage('localStorage'));
  let antialiasPreferenceMode = storedAntialias.mode;
  let datasetCellCount = null;
  let viewDimension = null;

  function syncAntialiasStatus() {
    if (!antialiasingAvailable) {
      // Not a state to keep offering: reloading would ask again and be refused
      // again, and there is no preference that changes it.
      hpAntialiasStatus.textContent =
        'This browser is not providing antialiasing for this view.';
      return;
    }
    hpAntialiasStatus.textContent = antialiasPreferenceMode === 'auto'
      ? (
        datasetCellCount === null || viewDimension === null
          ? 'Chosen automatically from the size of the dataset.'
          : `Chosen automatically: ${formatCountOf(datasetCellCount, 'cell')} in ${viewDimension}D.`
      )
      : '';
  }

  function publishAntialiasing(enabled) {
    const inForce = viewer.setAntialiasing(enabled);
    hpAntialiasCheckbox.checked = inForce;
    syncAntialiasStatus();
    return inForce;
  }

  publishAntialiasing(
    antialiasingInForce(antialiasPreferenceMode, datasetCellCount, viewDimension)
  );

  if (storedAntialias.discarded !== null) {
    // Discarded rather than obeyed, and never in silence: the user chose this
    // setting once and is entitled to know the choice did not survive. Reporting
    // it must not be able to stop the controls from working, though — the whole
    // point of discarding rather than throwing is that a bad stored value cannot
    // break a load.
    try {
      notices.warning(
        `The stored antialiasing preference `
        + `${JSON.stringify(storedAntialias.discarded)} was not recognized and `
        + 'has been discarded, so antialiasing follows the size of the dataset. '
        + `Set it again in ${PLACES.visualization.name} if you wanted it fixed.`,
        { category: 'rendering', title: 'Antialiasing preference reset' }
      );
    } catch (error) {
      console.error(
        '[RenderControls] Discarded antialiasing preference was not reported:',
        error
      );
    }
  }

  /**
   * Re-decide antialiasing for a dataset that has just been published.
   *
   * Does nothing to an explicit choice. `auto` is re-evaluated per dataset rather
   * than once per page because datasets are switched in place: a page that opened
   * on four thousand cells and now holds eighteen million has to answer for the
   * eighteen million.
   *
   * @param {number} cellCount
   * @param {1|2|3|null} dimension The dimension the dataset opens in; null
   *   when it opens on no layout: the count is recorded, and the first
   *   layout decides (`applyViewDimension`).
   * @returns {boolean} What is in force afterwards.
   */
  function applyDatasetAntialiasing(cellCount, dimension) {
    if (destroyed) {
      throw Object.assign(new Error(
        'Automatic antialiasing cannot be published after teardown.'
      ), { code: 'render-controls-destroyed' });
    }
    if (!Number.isSafeInteger(cellCount) || cellCount <= 0) {
      throw Object.assign(new RangeError(
        'Automatic antialiasing requires one positive safe integer cell count.'
      ), { code: 'cell-count' });
    }
    datasetCellCount = cellCount;
    if (dimension === null) {
      viewDimension = null;
      syncAntialiasStatus();
      return viewer.getAntialiasing();
    }
    viewDimension = requireViewDimension(dimension);
    return publishAntialiasing(
      antialiasingInForce(antialiasPreferenceMode, datasetCellCount, viewDimension)
    );
  }

  /**
   * The view worked in shows another dimension (it was switched, or another
   * view was taken up): what follows the dimension while the person has
   * chosen nothing follows it. Antialiasing is decided again, since a flat
   * view costs far more to antialias than a 3D one (see
   * `AUTOMATIC_ANTIALIAS_CELL_LIMIT_FLAT`), and the 3D lighting and fog
   * sliders show what the view is drawn with. An explicit choice is left alone.
   *
   * @param {1|2|3} dimension
   * @returns {{antialiasing: boolean, lighting: number, fog: number}} What is
   *   in force afterwards: antialiasing, and the lighting and fog shown, 0 to 1.
   */
  function applyViewDimension(dimension) {
    if (!destroyed) {
      viewDimension = requireViewDimension(dimension);
      lighting.show();
      fog.show();
      if (datasetCellCount !== null) {
        publishAntialiasing(
          antialiasingInForce(antialiasPreferenceMode, datasetCellCount, viewDimension)
        );
      }
    }
    return {
      antialiasing: viewer.getAntialiasing(),
      ...depthCuesShown(),
    };
  }

  function requireViewDimension(dimension) {
    if (dimension !== 1 && dimension !== 2 && dimension !== 3) {
      throw Object.assign(new RangeError(
        'A view dimension must be 1, 2, or 3.'
      ), { code: 'view-dimension' });
    }
    return dimension;
  }

  listen(hpAntialiasCheckbox, 'change', () => {
    const requested = hpAntialiasCheckbox.checked;
    const previousMode = antialiasPreferenceMode;
    const previousInForce = viewer.getAntialiasing();
    try {
      // An explicit click ends automatic selection for good, in both directions:
      // a user who ticks the box on an eighteen-million-cell dataset means it.
      writeAntialiasPreference(webStorage('localStorage'), requested ? 'on' : 'off');
      antialiasPreferenceMode = requested ? 'on' : 'off';
      publishAntialiasing(requested);
    } catch (error) {
      // The preference and the renderer are published together or not at all: a
      // box that survives a failed write would promise a setting on the next
      // load that was never recorded.
      antialiasPreferenceMode = previousMode;
      viewer.setAntialiasing(previousInForce);
      hpAntialiasCheckbox.checked = previousInForce;
      syncAntialiasStatus();
      reportRendererControlFailure('Antialiasing', error);
    }
  });

  applyPointSizeFromSlider();
  lighting.setPreference(FOLLOWS_DIMENSION);
  fog.setPreference(FOLLOWS_DIMENSION);
  updateSizeAttenuation();

  return {
    markSmokeDirty,
    settleSmokeRenderFailure,
    settleInkRenderFailure,
    sayBackdropLookFailure,
    /** The Background's preference now: a background, or `theme`. */
    getBackgroundPreference: () => backgroundPreference,
    setBackgroundPreference,
    /** The 3D lighting's preference now: a position of its slider, or `dimension`. */
    getLightingPreference: lighting.getPreference,
    setLightingPreference: lighting.setPreference,
    /** The fog's preference now: a position of its slider, or `dimension`. */
    getFogPreference: fog.getPreference,
    setFogPreference: fog.setPreference,
    setRenderModeChangeHandler(fn) {
      renderModeChangeHandler = assertExactFunction(
        fn,
        'Render-mode change handler'
      );
    },
    applyRenderMode,
    /** The point size's preference now: a position of its slider, or `automatic`. */
    getPointSizePreference: () => pointSizePreference,
    setPointSizePreference,
    applyAutomaticPointSize,
    applyDatasetDepthCues,
    applyDatasetAntialiasing,
    applyDatasetLodRange,
    applyViewDimension,
    pointSizeSliderPositionForCellCount,
    pointSizeToSlider: pointSizeToSliderPosition,
    rebuildSmokeDensity: gridSize => rebuildSmokeDensity(assertSmokeGridSize(gridSize)),

    updateSmokeStepSlider,
    updateSmokeDensitySlider,
    updateSmokeSpeedSlider,
    updateSmokeDetailSlider,
    updateSmokeWarpSlider,
    updateSmokeAbsorptionSlider,
    updateSmokeScatterSlider,
    updateSmokeEdgeSlider,
    updateSmokeDirectLightSlider,
    updateSmokeGridSlider,
    updateCloudResolutionSlider,
    updateNoiseResolutionSlider,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      renderModeChangeHandler = null;
      domLifecycle.abort();
      state.off('visibility:changed', syncInkControls);
      for (const event of SPOT_EVENTS) state.off(event, syncAutomaticPointSize);
      stopFollowingGraphicsReset();
      stopFollowingFrameCost();
      stopFollowingCallerPerformance();
      stopWaiting();
      smokeDirty = false;
      committedSmokeRebuildQueued = false;
      rebuildSmokeOnceSettled.cancel();
      settlePutOffSmoke();
      if (smokePaintFrame !== null) {
        if (typeof globalThis.cancelAnimationFrame === 'function') {
          globalThis.cancelAnimationFrame(smokePaintFrame);
        }
        smokePaintFrame = null;
      }
      if (smokeBuildFrame !== null) {
        if (typeof globalThis.cancelAnimationFrame === 'function') {
          globalThis.cancelAnimationFrame(smokeBuildFrame);
        }
        smokeBuildFrame = null;
      }
      followSmokePreparation();
    }
  };
}

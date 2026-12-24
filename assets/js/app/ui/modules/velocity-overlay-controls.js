/**
 * @fileoverview Vector field overlay UI controls.
 *
 * Wires the sidebar's Vector field block (Visualization panel) to the GPU particle overlay in
 * the Viewer. This is intentionally lazy:
 * - We do NOT instantiate the overlay until the user enables it.
 * - We do NOT load vector field data until the user enables it (or keeps it on
 *   while switching embedding dimensions).
 *
 * Vector fields are bound to embeddings: the field chosen is drawn only while
 * the active view shows an embedding it is bound to.
 *
 * **The settings are the person's.** `Show overlay` and the Vector field
 * select are settings (the `settings` domain records them), so only the
 * person, an agent or a restore changes them. What they draw is decided
 * again whenever the embedding shown, the open cells or the fields change,
 * and where they draw nothing (no field chosen, one bound to another
 * embedding, a read or the viewer's drawing that failed) the line says why,
 * and the switch stays as it is set: a draw that did not happen is no step,
 * and the next change of what is drawn tries again. The select lists every
 * field of the dataset whatever the view shows, so showing another
 * embedding changes no setting. Only other fields change the select (its
 * choice stays while it is still a field); a dataset with none turns the
 * switch off, so the next dataset starts with it off.
 *
 * @module ui/modules/velocity-overlay-controls
 */

import { notices } from '../../../utils/notices.js';
import { coalesceToFrame } from '../components/controls.js';
import { formatDecimal, formatMultiplier, formatWithUnit } from '../components/display-format.js';
import { formatPercent, formatCompactCount } from '../../../utils/format-units.js';
import {
  parseIntegerInput,
  parseRangeInput
} from '../core/numeric-input-contract.js';
import { isCancellation } from '../../../utils/abort.js';
import { setControlAvailability } from '../../utils/control-availability.js';
import { defineControlReadout } from '../../utils/control-readout.js';
import { PLACES } from '../../../words/place-names.js';
import { representationOptionText } from '../../../data/representation-names.js';
import { ContractError, failureDetails, joinFailure, sayFailure } from '../../../utils/errors.js';
import { promiseWithResolvers } from '../../../utils/promise-resolvers.js';

/** "UMAP · 2D", or "one of UMAP · 2D, t-SNE · 2D". */
const oneOf = names => (names.length === 1 ? names[0] : `one of ${names.join(', ')}`);

/**
 * Why `Show overlay` (and the Vector field select) cannot be used now, in the
 * words the control says (`setControlAvailability`): each names the cause
 * and what to do.
 */
export const SWITCH_UNAVAILABLE = Object.freeze({
  noField: 'this dataset has no vector field (a per-cell vector array in obsm, '
    + 'bound to an embedding); open a dataset with one',
  notShown: embeddings => `no vector field is bound to the embedding this view shows; show ${embeddings} in it`,
  chosenNotShown: field => `the vector field ${field} is not bound to the embedding this view shows; choose one that is under ${PLACES.vectorField.name}`,
  noneSelected: `no vector field is selected; choose one under ${PLACES.vectorField.name}`,
  loading: 'the vector field is loading; try again once it has loaded',
});

/**
 * What the overlay's information line says, as the key it carries beside its
 * words (`data-reason`): nothing to say, a vector field loading, a failure,
 * on with no field chosen, the field chosen not bound to the embedding shown,
 * no field bound to it, a field to select before turning it on, or the
 * embeddings it is drawn on.
 */
export const OVERLAY_INFO = Object.freeze({
  none: '',
  loading: 'loading',
  failed: 'failed',
  noFieldChosen: 'no-field-chosen',
  notDrawnHere: 'not-drawn-here',
  notBoundHere: 'not-bound-here',
  selectField: 'select-field',
  available: 'available',
});
const OVERLAY_INFO_REASONS = new Set(Object.values(OVERLAY_INFO));

/**
 * Every overlay slider's input: its dom key, whether it moves in whole
 * steps, the label its control shows (a rejected value names the control the
 * person sees) and its range, as `index.html` gives them
 * (`velocity-overlay-labels-contract.test.mjs` holds the two together).
 */
export const VELOCITY_NUMERIC_INPUTS = Object.freeze({
  density: Object.freeze({
    domKey: 'velocityDensityInput',
    integer: true,
    label: 'Particle density',
    maximum: 500,
    minimum: 1
  }),
  speed: Object.freeze({
    domKey: 'velocitySpeedInput',
    integer: true,
    label: 'Flow speed',
    maximum: 500,
    minimum: 5
  }),
  lifetime: Object.freeze({
    domKey: 'velocityLifetimeInput',
    integer: true,
    label: 'Trail length',
    maximum: 1500,
    minimum: 10
  }),
  size: Object.freeze({
    domKey: 'velocitySizeInput',
    integer: false,
    label: 'Particle size',
    maximum: 30,
    minimum: 0.5
  }),
  opacity: Object.freeze({
    domKey: 'velocityOpacityInput',
    integer: true,
    label: 'Opacity',
    maximum: 100,
    minimum: 0
  }),
  intensity: Object.freeze({
    domKey: 'velocityIntensityInput',
    integer: false,
    label: 'Intensity',
    maximum: 1.5,
    minimum: 0.05
  }),
  glow: Object.freeze({
    domKey: 'velocityGlowInput',
    integer: false,
    label: 'Glow amount',
    maximum: 1,
    minimum: 0
  }),
  cometStretch: Object.freeze({
    domKey: 'velocityCometStretchInput',
    integer: false,
    label: 'Comet stretch',
    maximum: 2,
    minimum: 0
  }),
  coreSharpness: Object.freeze({
    domKey: 'velocityCoreSharpnessInput',
    integer: false,
    label: 'Core sharpness',
    maximum: 1,
    minimum: 0
  }),
  trailFade: Object.freeze({
    domKey: 'velocityTrailFadeInput',
    integer: false,
    label: 'Trail persistence',
    maximum: 0.995,
    minimum: 0.9
  }),
  chromaticFade: Object.freeze({
    domKey: 'velocityChromaticFadeInput',
    integer: false,
    label: 'Chromatic fade',
    maximum: 1,
    minimum: 0
  }),
  turbulence: Object.freeze({
    domKey: 'velocityTurbulenceInput',
    integer: false,
    label: 'Turbulence',
    maximum: 1,
    minimum: 0
  }),
  exposure: Object.freeze({
    domKey: 'velocityExposureInput',
    integer: false,
    label: 'Exposure',
    maximum: 2,
    minimum: 0.1
  }),
  bloomStrength: Object.freeze({
    domKey: 'velocityBloomStrengthInput',
    integer: false,
    label: 'Bloom strength',
    maximum: 0.5,
    minimum: 0
  }),
  bloomThreshold: Object.freeze({
    domKey: 'velocityBloomThresholdInput',
    integer: false,
    label: 'Bloom threshold',
    maximum: 1,
    minimum: 0.1
  }),
  anamorphic: Object.freeze({
    domKey: 'velocityAnamorphicInput',
    integer: false,
    label: 'Anamorphic ratio',
    maximum: 3,
    minimum: 1
  }),
  saturation: Object.freeze({
    domKey: 'velocitySaturationInput',
    integer: false,
    label: 'Saturation',
    maximum: 2,
    minimum: 0.5
  }),
  contrast: Object.freeze({
    domKey: 'velocityContrastInput',
    integer: false,
    label: 'Contrast',
    maximum: 2,
    minimum: 0.5
  }),
  highlights: Object.freeze({
    domKey: 'velocityHighlightsInput',
    integer: false,
    label: 'Highlights',
    maximum: 1.5,
    minimum: 0.5
  }),
  shadows: Object.freeze({
    domKey: 'velocityShadowsInput',
    integer: false,
    label: 'Shadows',
    maximum: 1.5,
    minimum: 0.5
  }),
  vignette: Object.freeze({
    domKey: 'velocityVignetteInput',
    integer: false,
    label: 'Vignette',
    maximum: 1,
    minimum: 0
  }),
  filmGrain: Object.freeze({
    domKey: 'velocityFilmGrainInput',
    integer: false,
    label: 'Film grain',
    maximum: 0.1,
    minimum: 0
  }),
  chromaticAberration: Object.freeze({
    domKey: 'velocityChromaticAberrationInput',
    integer: false,
    label: 'Chromatic aberration',
    maximum: 1,
    minimum: 0
  })
});

const decimals = digits => value => formatDecimal(value, digits);

/**
 * Every overlay slider: the viewer setting it drives, how a slider position
 * becomes that setting, and how the readout prints it. One table, not a
 * hand-written update function per slider.
 *
 * `commit: 'change'` marks the one slider whose setting restarts the whole
 * particle system (every particle is re-seeded and the trails are cleared):
 * it follows the thumb with its readout only, and applies when the user lets
 * go. Every other setting is applied at most once per frame while dragging.
 */
const VELOCITY_SLIDERS = Object.freeze([
  { name: 'density', config: 'particleCount', display: 'velocityDensityDisplay', commit: 'change',
    read: raw => raw * 1000, format: formatCompactCount },
  { name: 'speed', config: 'speedMultiplier', display: 'velocitySpeedDisplay',
    read: raw => raw / 100, format: value => formatMultiplier(value, value < 0.1 ? 2 : 1) },
  { name: 'lifetime', config: 'lifetime', display: 'velocityLifetimeDisplay',
    read: raw => raw / 100, format: value => formatWithUnit(value, 1, 's') },
  // Half steps: one decimal, but a whole size of 10 or more fits as is ("12").
  { name: 'size', config: 'particleSize', display: 'velocitySizeDisplay',
    read: raw => raw, format: value => formatDecimal(value, value >= 10 && Number.isInteger(value) ? 0 : 1) },
  { name: 'opacity', config: 'opacity', display: 'velocityOpacityDisplay',
    read: raw => raw / 100, format: value => formatPercent(value * 100) },
  { name: 'intensity', config: 'intensity', display: 'velocityIntensityDisplay',
    read: raw => raw, format: decimals(2) },
  { name: 'glow', config: 'glowAmount', display: 'velocityGlowDisplay',
    read: raw => raw, format: decimals(2) },
  { name: 'cometStretch', config: 'cometStretch', display: 'velocityCometStretchDisplay',
    read: raw => raw, format: decimals(2) },
  { name: 'coreSharpness', config: 'coreSharpness', display: 'velocityCoreSharpnessDisplay',
    read: raw => raw, format: decimals(2) },
  { name: 'trailFade', config: 'trailFade', display: 'velocityTrailFadeDisplay',
    read: raw => raw, format: decimals(3) },
  { name: 'chromaticFade', config: 'chromaticFade', display: 'velocityChromaticFadeDisplay',
    read: raw => raw, format: decimals(2) },
  { name: 'turbulence', config: 'turbulence', display: 'velocityTurbulenceDisplay',
    read: raw => raw, format: decimals(2) },
  { name: 'exposure', config: 'exposure', display: 'velocityExposureDisplay',
    read: raw => raw, format: decimals(2) },
  { name: 'bloomStrength', config: 'bloomStrength', display: 'velocityBloomStrengthDisplay',
    read: raw => raw, format: decimals(2) },
  { name: 'bloomThreshold', config: 'bloomThreshold', display: 'velocityBloomThresholdDisplay',
    read: raw => raw, format: decimals(2) },
  { name: 'anamorphic', config: 'anamorphicRatio', display: 'velocityAnamorphicDisplay',
    read: raw => raw, format: decimals(1) },
  { name: 'saturation', config: 'saturation', display: 'velocitySaturationDisplay',
    read: raw => raw, format: decimals(2) },
  { name: 'contrast', config: 'contrast', display: 'velocityContrastDisplay',
    read: raw => raw, format: decimals(2) },
  { name: 'highlights', config: 'highlights', display: 'velocityHighlightsDisplay',
    read: raw => raw, format: decimals(2) },
  { name: 'shadows', config: 'shadows', display: 'velocityShadowsDisplay',
    read: raw => raw, format: decimals(2) },
  { name: 'vignette', config: 'vignette', display: 'velocityVignetteDisplay',
    read: raw => raw, format: decimals(2) },
  { name: 'filmGrain', config: 'filmGrain', display: 'velocityFilmGrainDisplay',
    read: raw => raw, format: decimals(3) },
  { name: 'chromaticAberration', config: 'chromaticAberration', display: 'velocityChromaticAberrationDisplay',
    read: raw => raw, format: decimals(2) }
].map(slider => Object.freeze(slider)));

const REQUIRED_DOM_KEYS = Object.freeze([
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
  ...Object.values(VELOCITY_NUMERIC_INPUTS).map(({ domKey }) => domKey)
]);

function parseVelocityInput(dom, name) {
  const contract = VELOCITY_NUMERIC_INPUTS[name];
  if (!contract) {
    throw Object.assign(new Error(`Unknown vector field overlay numeric input "${String(name)}".`), { code: 'velocity-control-unknown' });
  }
  const input = dom[contract.domKey];
  if (!input || typeof input.value !== 'string') {
    throw Object.assign(new Error(
      `Vector field overlay is missing its required ${contract.label} input.`
    ), { code: 'velocity-control-missing' });
  }
  const options = {
    minimum: contract.minimum,
    maximum: contract.maximum,
    label: contract.label
  };
  return contract.integer
    ? parseIntegerInput(input.value, options)
    : parseRangeInput(input.value, options);
}

function assertVelocityOverlayContract(options) {
  if (
    !options ||
    typeof options !== 'object' ||
    Array.isArray(options) ||
    Object.keys(options).sort().join(',') !== 'dom,state,viewer'
  ) {
    throw new ContractError('velocity-control-options',
      'Vector field overlay initialization requires exactly dom, state, and viewer.'
    );
  }
  const { state, viewer, dom } = options;
  if (!dom || typeof dom !== 'object' || Array.isArray(dom)) {
    throw new ContractError('velocity-control-dom', 'Vector field overlay dom must be an object.');
  }
  for (const key of REQUIRED_DOM_KEYS) {
    if (!dom[key]) {
      throw Object.assign(new Error(`Vector field overlay is missing required DOM owner "${key}".`), { code: 'velocity-control-missing' });
    }
  }
  for (const key of ['velocityEnabledCheckbox', 'velocitySyncLodCheckbox']) {
    if (typeof dom[key].checked !== 'boolean') {
      throw new ContractError('velocity-control-checked', `Vector field overlay "${key}" must expose a boolean checked state.`);
    }
  }
  for (const method of [
    'getActiveViewId',
    'getDimensionManager',
    'getViewLayoutKey',
    'getAvailableVectorFields',
    'getDefaultVectorFieldId',
    'ensureVectorField',
    'on',
    'off'
  ]) {
    if (!state || typeof state[method] !== 'function') {
      throw new ContractError('velocity-control-state-method', `Vector field overlay state requires ${method}().`);
    }
  }
  if (!(state.viewContexts instanceof Map)) {
    throw new ContractError('velocity-control-contexts', 'Vector field overlay state requires its viewContexts Map.');
  }
  for (const method of [
    'setVectorFieldOverlayEnabled',
    'setVectorFieldConfig',
    'setActiveVectorField'
  ]) {
    if (!viewer || typeof viewer[method] !== 'function') {
      throw new ContractError('velocity-control-viewer-method', `Vector field overlay viewer requires ${method}().`);
    }
  }
  for (const name of Object.keys(VELOCITY_NUMERIC_INPUTS)) {
    parseVelocityInput(dom, name);
  }
}

/**
 * @param {object} options
 * @param {import('../../state/core/data-state.js').DataState} options.state
 * @param {object} options.viewer
 * @param {object} options.dom
 */
export function initVelocityOverlayControls(options) {
  assertVelocityOverlayContract(options);
  const { state, viewer, dom } = options;
  const controlBlock = dom.velocityControls;
  const settings = dom.velocitySettings;
  const infoEl = dom.velocityInfo;

  const enabledCheckbox = dom.velocityEnabledCheckbox;
  const fieldSelect = dom.velocityFieldSelect;
  const colormapSelect = dom.velocityColormapSelect;
  const syncLodCheckbox = dom.velocitySyncLodCheckbox;

  let suppressFieldChange = false;
  let destroyed = false;
  let operationGeneration = 0;
  // The operation whose field load is under way, or null. The newest
  // operation owns the block (`acquireOperationOwner`): one that supersedes a
  // load takes the loading state over with it, so a load can never be left
  // "loading" by an operation that no longer owns it.
  let loadingOwner = null;
  // Whether the viewer draws the chosen field now: the switch is the setting,
  // and what it asks for is drawn only where it can be. Its other settings go
  // to the viewer only while it draws.
  let drawn = false;
  // What the line says of the last try that failed (a read, or the viewer's
  // drawing), until what is drawn is decided again; null while none failed.
  /** @type {string|null} */
  let failure = null;
  let destructionPromise = null;
  const activeOperations = new Set();
  const domLifecycle = new AbortController();

  /** The draw under way, by what resolves as it ends or is given up. @type {{promise: Promise<void>, resolve: () => void}|null} */
  let drawing = null;

  function acquireOperationOwner() {
    if (destroyed) return null;
    operationGeneration += 1;
    return operationGeneration;
  }

  function isOperationOwnerCurrent(owner) {
    return (
      !destroyed &&
      owner !== null &&
      owner === operationGeneration
    );
  }

  /** Whether the current operation is loading a field. */
  function isLoading() {
    return loadingOwner !== null && isOperationOwnerCurrent(loadingOwner);
  }

  function trackOperation(operation) {
    const tracked = Promise.resolve(operation);
    activeOperations.add(tracked);
    const retire = () => {
      activeOperations.delete(tracked);
    };
    tracked.then(retire, retire);
    return tracked;
  }

  function observeEventOperation(operation, eventName) {
    void operation.catch(error => {
      if (destroyed) return;
      try {
        console.error(
          `[VelocityOverlayControls] ${eventName} handler failed:`,
          error
        );
      } catch {
        // Optional diagnostics cannot own event or teardown settlement.
      }
    });
    return operation;
  }

  function listen(element, eventName, handler) {
    const guardedHandler = (...args) => {
      if (destroyed) return undefined;
      const result = handler(...args);
      if (
        result !== null &&
        (typeof result === 'object' || typeof result === 'function') &&
        typeof result.then === 'function'
      ) {
        return observeEventOperation(
          trackOperation(result),
          eventName
        );
      }
      return result;
    };
    element.addEventListener(
      eventName,
      guardedHandler,
      { signal: domLifecycle.signal }
    );
  }

  const getAllFields = () => {
    const fields = state.getAvailableVectorFields();
    if (!Array.isArray(fields)) {
      throw new ContractError('vector-fields-list', 'Available vector fields must be an array.');
    }
    const ids = new Set();
    for (const field of fields) {
      if (
        !field ||
        typeof field !== 'object' ||
        Array.isArray(field) ||
        typeof field.id !== 'string' ||
        field.id.length === 0 ||
        typeof field.label !== 'string' ||
        field.label.length === 0 ||
        !Array.isArray(field.layoutKeys) ||
        field.layoutKeys.length === 0
      ) {
        throw new ContractError('vector-field-descriptor', 'Each available vector field must expose one complete current descriptor.');
      }
      const layoutKeys = new Set();
      for (const layoutKey of field.layoutKeys) {
        if (
          typeof layoutKey !== 'string' ||
          layoutKey.length === 0 ||
          layoutKeys.has(layoutKey)
        ) {
          throw new ContractError('vector-field-bindings',
            `Vector field "${field.id}" must be bound to distinct embedding ids.`
          );
        }
        layoutKeys.add(layoutKey);
      }
      if (ids.has(field.id)) {
        throw new ContractError('vector-field-twice', `Vector field id "${field.id}" is duplicated.`);
      }
      ids.add(field.id);
    }
    return fields;
  };

  // A vector field is bound to embeddings, so it is drawn only in a view that
  // shows one of them: the active view's layout, not its dimension, decides.
  const getActiveLayoutKey = () => state.getViewLayoutKey(state.getActiveViewId());

  /**
   * The embeddings of `layoutKeys` as the menu of the line **Map** names them
   * ("UMAP · 2D", "t-SNE · 2D"), higher dimensions first: the place the
   * person shows one. Two embeddings named alike there ("UMAP · 2D" of two
   * arrays) add their array key ("UMAP · 2D (X_umap_raw)").
   * @param {Iterable<string>} layoutKeys
   */
  const embeddingNames = (layoutKeys) => {
    const dimensionManager = state.getDimensionManager();
    const layouts = [...new Set(layoutKeys)]
      .map(layoutKey => dimensionManager.getLayout(layoutKey))
      .sort((left, right) => right.dimension - left.dimension);
    const names = new Map();
    for (const layout of layouts) {
      names.set(layout.layoutKey, representationOptionText({
        name: state.representationNameOf(layout),
        dimension: layout.dimension,
      }));
    }
    const counts = new Map();
    for (const name of names.values()) counts.set(name, (counts.get(name) ?? 0) + 1);
    return [...names].map(([layoutKey, name]) => (
      counts.get(name) > 1 ? `${name} (${layoutKey})` : name
    ));
  };

  const getDefaultFieldId = () => {
    const id = state.getDefaultVectorFieldId();
    if (id === null) return null;
    if (typeof id !== 'string' || id.length === 0) {
      throw new ContractError('vector-field-default-type', 'The default vector field id must be a non-empty string or null.');
    }
    if (!getAllFields().some((field) => field.id === id)) {
      throw Object.assign(new Error(`Default vector field "${id}" is not declared.`), { code: 'vector-field-default-unknown' });
    }
    return id;
  };

  /** The field the Vector field select names (the setting), or null while none is chosen. */
  function chosenField() {
    const id = fieldSelect.value;
    return id.length === 0 ? null : (getAllFields().find(field => field.id === id) ?? null);
  }

  /** Whether `field` is drawn in the active view: it is bound to the embedding that view shows. */
  const boundHere = field => field.layoutKeys.includes(getActiveLayoutKey());

  /**
   * Whether `Show overlay` can be turned on now, and if not why
   * (`app/utils/control-availability.js`: the tooltip on the dimmed control,
   * and the reason a `setting.set` refusal gives).
   * @param {string|null} reason
   */
  function setSwitchUnavailable(reason) {
    setControlAvailability(enabledCheckbox, reason);
  }

  /** The Vector field select, likewise (`setControlAvailability`). */
  function setFieldSelectUnavailable(reason) {
    setControlAvailability(fieldSelect, reason);
  }

  /**
   * @param {string} message
   * @param {string} reason - One of `OVERLAY_INFO`: what the line says, as a key
   */
  function setInfo(message, reason) {
    if (typeof message !== 'string') {
      throw new ContractError('velocity-control-information', 'Vector field overlay information must be a string.');
    }
    if (!OVERLAY_INFO_REASONS.has(reason)) throw Object.assign(new RangeError(`Unknown overlay information "${String(reason)}".`), { code: 'velocity-control-information-unknown' });
    infoEl.textContent = message;
    infoEl.dataset.reason = reason;
  }

  /** Stop drawing: the overlay is off in the viewer, and the settings stay as they are set. */
  function stopDrawing() {
    drawing?.resolve();
    drawn = false;
    viewer.setVectorFieldOverlayEnabled(false);
  }

  /** Read one slider, print its readout, and return its viewer value. */
  function readSlider(slider) {
    const value = slider.read(parseVelocityInput(dom, slider.name));
    dom[slider.display].textContent = slider.format(value);
    return value;
  }

  function applyConfigFromUi() {
    for (const slider of VELOCITY_SLIDERS) {
      viewer.setVectorFieldConfig(slider.config, readSlider(slider));
    }
    viewer.setVectorFieldConfig('colormapId', colormapSelect.value);
    viewer.setVectorFieldConfig('syncWithLOD', syncLodCheckbox.checked);
  }

  /**
   * List every field of the dataset in the Vector field select, once its
   * fields change (another dataset, a data mapping or a computed embedding
   * that binds others): the choice stays while it is still a field, else the
   * dataset's default is chosen. A dataset whose default is none (several
   * fields, none named) has the placeholder too, so a state saved before the
   * person chose one restores. The select lists every field whatever the view
   * shows, so showing another embedding changes no setting: a field not bound
   * to it is not drawn there, and the line says so.
   */
  function listFields() {
    const fields = getAllFields();
    const kept = fields.some(field => field.id === fieldSelect.value) ? fieldSelect.value : (getDefaultFieldId() ?? '');
    suppressFieldChange = true;
    try {
      fieldSelect.innerHTML = '';
      if (fields.length > 0 && getDefaultFieldId() === null) {
        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = 'Select vector field';
        placeholder.disabled = true;
        fieldSelect.appendChild(placeholder);
      }
      for (const field of fields) {
        const opt = document.createElement('option');
        opt.value = field.id;
        opt.textContent = field.label;
        fieldSelect.appendChild(opt);
      }
      fieldSelect.value = kept;
    } finally {
      suppressFieldChange = false;
    }
  }

  /**
   * Say what the settings draw here, and which controls can be used: the
   * switch and the select are the settings, and only the person, an agent or
   * a restore changes them. A field that cannot be drawn here (none chosen,
   * one bound to another embedding, a failure) is said on the line, with the
   * switch left as it is set.
   */
  function syncAvailability() {
    if (destroyed) return;
    const fields = getAllFields();
    controlBlock.hidden = fields.length === 0;
    if (fields.length === 0) {
      setSwitchUnavailable(SWITCH_UNAVAILABLE.noField);
      setFieldSelectUnavailable(SWITCH_UNAVAILABLE.noField);
      settings.hidden = true;
      setInfo('', OVERLAY_INFO.none);
      return;
    }
    const boundLabels = embeddingNames(fields.flatMap(field => field.layoutKeys));
    const embeddingList = boundLabels.join(', ');
    const hasForDim = fields.some(boundHere);
    const chosen = chosenField();
    const on = enabledCheckbox.checked;
    const loading = isLoading();

    // On, the switch can always be turned off.
    setSwitchUnavailable(
      loading ? SWITCH_UNAVAILABLE.loading
        : on ? null
          : !hasForDim ? SWITCH_UNAVAILABLE.notShown(oneOf(boundLabels))
            : chosen === null ? SWITCH_UNAVAILABLE.noneSelected
              : !boundHere(chosen) ? SWITCH_UNAVAILABLE.chosenNotShown(chosen.label)
                : null
    );
    setFieldSelectUnavailable(loading ? SWITCH_UNAVAILABLE.loading : null);
    // The settings show while it is on, and while a field bound here waits to be chosen.
    settings.hidden = !(on || (chosen === null && hasForDim));

    if (loading) return;
    if (failure !== null) {
      setInfo(failure, OVERLAY_INFO.failed);
    } else if (on && chosen === null) {
      setInfo('Not drawn: choose a vector field.', OVERLAY_INFO.noFieldChosen);
    } else if (on && !boundHere(chosen)) {
      const names = embeddingNames(chosen.layoutKeys);
      setInfo(`Not drawn here: ${chosen.label} is bound to ${oneOf(names)}; show ${names.length === 1 ? 'it' : 'one of them'} in this view.`, OVERLAY_INFO.notDrawnHere);
    } else if (!hasForDim) {
      setInfo(`Vector fields are bound to ${embeddingList}. Show one of them in this view to enable.`, OVERLAY_INFO.notBoundHere);
    } else if (chosen === null) {
      setInfo(`Available on ${embeddingList}. Select a vector field before enabling the overlay.`, OVERLAY_INFO.selectField);
    } else {
      setInfo(`Available on ${embeddingList}.`, OVERLAY_INFO.available);
    }
  }

  /**
   * Load the chosen field for every representation an open view shows that
   * the field is bound to: each representation's data is loaded once and
   * drawn by every view that shows it.
   */
  async function ensureFieldForShownLayouts(owner, field) {
    const shown = new Set(
      [...state.viewContexts.keys()].map(viewId => state.getViewLayoutKey(viewId))
    );
    for (const layoutKey of field.layoutKeys) {
      if (!shown.has(layoutKey)) continue;
      await state.ensureVectorField(field.id, layoutKey, { silent: false });
      if (!isOperationOwnerCurrent(owner)) return false;
    }
    if (!isOperationOwnerCurrent(owner)) return false;
    viewer.setActiveVectorField(field.id);
    return true;
  }

  /**
   * Draw the chosen field: load it for every embedding an open view shows
   * that it is bound to, then turn the overlay on with the sidebar's
   * settings. The newest operation owns the outcome: a newer one (another
   * field, the switch turned off, another embedding, another dataset) takes
   * the block over, and this one ends without touching it. A failure is
   * said (a notice, and the line) and nothing is drawn; the switch stays on,
   * as it is set, and the next change of what is drawn tries again.
   * @param {number} owner
   * @param {{id: string, label: string, layoutKeys: string[]}} field
   */
  async function drawField(owner, field) {
    drawing?.resolve();
    const own = drawing = promiseWithResolvers();
    loadingOwner = owner;
    failure = null;
    setSwitchUnavailable(SWITCH_UNAVAILABLE.loading);
    setFieldSelectUnavailable(SWITCH_UNAVAILABLE.loading);
    setInfo('Loading vector field…', OVERLAY_INFO.loading);
    try {
      if (!(await ensureFieldForShownLayouts(owner, field))) return;
      viewer.setVectorFieldOverlayEnabled(true);
      drawn = true;
      failure = null;
      applyConfigFromUi();
    } catch (error) {
      if (!isOperationOwnerCurrent(owner)) return;
      // A read superseded (another dataset, or the open cells changed and
      // the field is read again for them) is not a failure.
      if (isCancellation(error)) return;
      notices.error(`${joinFailure(`The vector field could not be shown`, sayFailure(error))}`, { category: 'render', ...failureDetails(error) });
      stopDrawing();
      failure = 'Not drawn: the vector field could not be shown.';
    } finally {
      if (isOperationOwnerCurrent(owner)) {
        loadingOwner = null;
        syncAvailability();
      }
      own.resolve();
    }
  }

  /**
   * Draw what the settings say here: the chosen field while the switch is on
   * and the active view shows an embedding it is bound to; otherwise nothing,
   * and the line says why.
   * @param {number} owner
   */
  async function drawAsSet(owner) {
    const chosen = chosenField();
    if (!enabledCheckbox.checked || chosen === null || !boundHere(chosen)) {
      // Nothing is tried here, so no failure is the reason now.
      failure = null;
      stopDrawing();
      syncAvailability();
      return;
    }
    await drawField(owner, chosen);
  }

  /** What is drawn is decided again: a setting, the embedding shown or the open cells changed. */
  async function redrawAsSet() {
    const owner = acquireOperationOwner();
    if (owner === null) return;
    await drawAsSet(owner);
  }

  async function handleFieldChanged() {
    if (suppressFieldChange) return;
    const owner = acquireOperationOwner();
    if (owner === null) return;
    // Another field is another try: a failure said of the one before is past.
    failure = null;
    await drawAsSet(owner);
  }

  /** Other fields (another dataset, another data mapping): listed again, and drawn as the settings say. */
  function handleVectorFieldsChanged() {
    if (destroyed) return;
    operationGeneration += 1;
    loadingOwner = null;
    failure = null;
    // A dataset with no field shows no overlay: its next fields start off (a dataset opened, `initScene`).
    if (getAllFields().length === 0) enabledCheckbox.checked = false;
    listFields();
    void observeEventOperation(trackOperation(redrawAsSet()), 'vectorFields:changed');
  }

  // ---------------------------------------------------------------------------
  // DOM wiring
  // ---------------------------------------------------------------------------

  listen(enabledCheckbox, 'change', redrawAsSet);
  listen(fieldSelect, 'change', handleFieldChanged);

  const sliderFrames = [];
  for (const slider of VELOCITY_SLIDERS) {
    const input = dom[VELOCITY_NUMERIC_INPUTS[slider.name].domKey];
    // Its readout of any position, for the history as for the row (`app/utils/control-readout.js`).
    defineControlReadout(input, raw => slider.format(slider.read(Number(raw))));
    const apply = () => {
      const value = readSlider(slider);
      if (drawn) viewer.setVectorFieldConfig(slider.config, value);
    };
    if (slider.commit === 'change') {
      const paint = coalesceToFrame(() => readSlider(slider));
      sliderFrames.push(paint);
      listen(input, 'input', () => paint());
      listen(input, 'change', () => {
        paint.cancel();
        apply();
      });
    } else {
      const frame = coalesceToFrame(apply);
      sliderFrames.push(frame);
      listen(input, 'input', () => frame());
      listen(input, 'change', () => frame.flush());
    }
  }
  listen(colormapSelect, 'change', () => {
    if (drawn) viewer.setVectorFieldConfig('colormapId', colormapSelect.value);
  });
  listen(syncLodCheckbox, 'change', () => {
    if (drawn) viewer.setVectorFieldConfig('syncWithLOD', syncLodCheckbox.checked);
  });

  // ---------------------------------------------------------------------------
  // State wiring
  // ---------------------------------------------------------------------------

  const onVectorFieldsChanged = () => handleVectorFieldsChanged();
  // Another embedding shown: the same settings, drawn as they say there.
  const onDimChanged = () => {
    if (destroyed) return undefined;
    return observeEventOperation(
      trackOperation(redrawAsSet()),
      'view:representation-changed'
    );
  };

  state.on('vectorFields:changed', onVectorFieldsChanged);
  state.on('view:representation-changed', onDimChanged);
  // The open cells grew or were cut in place (`app/open-cells-resize.js`):
  // the field shown is drawn again on them, as after a layout change.
  state.on('vectorFields:cells-changed', onDimChanged);

  // Initialize UI state.
  for (const slider of VELOCITY_SLIDERS) readSlider(slider);
  listFields();
  syncAvailability();

  function destroy() {
    if (destructionPromise !== null) return destructionPromise;
    const { promise, resolve: resolveDestruction, reject: rejectDestruction } = promiseWithResolvers();
    destructionPromise = promise;
    destroyed = true;
    operationGeneration += 1;

    const cleanupErrors = [];
    for (const cleanup of [
      () => domLifecycle.abort(),
      () => sliderFrames.forEach(frame => frame.cancel()),
      () => state.off('vectorFields:changed', onVectorFieldsChanged),
      () => state.off('view:representation-changed', onDimChanged),
      () => state.off('vectorFields:cells-changed', onDimChanged),
    ]) {
      try {
        cleanup();
      } catch (error) {
        cleanupErrors.push(error);
      }
    }

    void Promise.allSettled([...activeOperations])
      .then(() => {
        if (cleanupErrors.length === 1) throw cleanupErrors[0];
        if (cleanupErrors.length > 1) {
          throw new AggregateError(
            cleanupErrors,
            'Vector field overlay controls could not release every owner.'
          );
        }
      })
      .then(resolveDestruction, rejectDestruction);
    return destructionPromise;
  }

  return {
    /** Once the draw under way has ended, or the one that took its place: what a figure draws of the field is what the settings say. */
    async whenDrawn() {
      while (isLoading()) await drawing.promise;
    },
    /**
     * Draw the vector field `id`: the select set to it and the switch on, as
     * a restore sets them, so the change is in the step that asked (computed
     * arrows landed with Show when done, `app/compute/landing.js`). Resolves
     * when it is drawn, or the line says why not.
     *
     * @param {string} id - One of the dataset's vector fields
     */
    async show(id) {
      if (destroyed) return;
      if (!getAllFields().some(field => field.id === id)) throw Object.assign(new RangeError(`"${id}" is not among the vector fields of the dataset shown.`), { code: 'vector-field-unknown' });
      suppressFieldChange = true;
      try {
        fieldSelect.value = id;
      } finally {
        suppressFieldChange = false;
      }
      enabledCheckbox.checked = true;
      await trackOperation(redrawAsSet());
    },
    /**
     * Draw the field shown again (a restored graphics context made a new
     * overlay without it), as after a representation change.
     */
    redraw() {
      if (destroyed) return undefined;
      return observeEventOperation(
        trackOperation(redrawAsSet()),
        'graphics restored'
      );
    },
    /**
     * The viewer stopped drawing the field (it switched the overlay off
     * before it reported the failure): nothing is drawn, the line and a
     * notice say why, and the switch stays on, as it is set (a failed draw
     * is no step). The next change of what is drawn tries again.
     */
    settleRenderFailure(error) {
      if (!(error instanceof Error) || error.message.length === 0) {
        throw new ContractError('velocity-failure-error',
          'Velocity render failure settlement requires a non-empty Error.'
        );
      }
      if (destroyed) return error;
      const secondaryFailures = [];
      const collectFailure = (value, defaultMessage) => {
        secondaryFailures.push(
          value instanceof Error ? value : Object.assign(new Error(defaultMessage), { code: 'velocity-render-failed' })
        );
      };

      // Retry the renderer's pending cleanup once, but keep every UI and
      // notification step independent so a repeated WebGL deletion failure
      // cannot leave the line unsaid or suppress the terminal notice.
      drawn = false;
      failure = 'Not drawn: velocity rendering stopped.';
      try {
        viewer.setVectorFieldOverlayEnabled(false);
      } catch (cleanupError) {
        collectFailure(
          cleanupError,
          'Velocity overlay cleanup retry failed with a non-Error value.'
        );
      }
      try {
        syncAvailability();
      } catch (syncError) {
        collectFailure(
          syncError,
          'Velocity overlay availability sync failed with a non-Error value.'
        );
        try {
          setInfo(failure, OVERLAY_INFO.failed);
        } catch (infoError) {
          collectFailure(
            infoError,
            'Velocity overlay status update failed with a non-Error value.'
          );
        }
      }
      try {
        notices.error(
          `Velocity rendering stopped: ${sayFailure(error)}`,
          { category: 'render', ...failureDetails(error) }
        );
      } catch (notificationError) {
        collectFailure(
          notificationError,
          'Velocity overlay failure notification failed with a non-Error value.'
        );
      }

      if (secondaryFailures.length === 0) return error;
      const diagnostic = new AggregateError(
        [error, ...secondaryFailures],
        'Velocity rendering stopped and failure settlement was incomplete.'
      );
      // This handler is itself the viewer's terminal observer. Throwing here
      // would be re-queued as an unhandled observer failure, so retain the
      // complete aggregate through the diagnostic channel without recursion.
      try {
        console.error(diagnostic);
      } catch {
        // Optional diagnostics cannot replace the settled UI state.
      }
      return diagnostic;
    },
    destroy
  };
}

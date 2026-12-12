/**
 * What `initRenderControls` (`app/ui/modules/render-controls.js`) is handed,
 * for its contract tests in Node: the DOM inventory as `index.html` ships it
 * (ids, kinds, ranges and starting values), and the data state's events. One
 * home, so a control added to the markup is added here once and every test of
 * the module sees it.
 *
 * Each test brings its own element fake (`makeElement(spec)`), since what an
 * element must do differs between them: dispatch a person's event, or be read
 * and restored by the session serializer.
 */
import { SHADER_QUALITIES } from '../../assets/js/rendering/shader-quality.js';
import { POINT_SIZE_SLIDER_MINIMUM } from '../../assets/js/rendering/point-size-scale.js';

/** Every slider render controls read, by inventory key: [id, value, step, min]. */
const SLIDERS = Object.freeze({
  pointSizeInput: ['point-size', '16.5', '0.5', String(POINT_SIZE_SLIDER_MINIMUM)],
  lightingInput: ['lighting-strength', '60', '1'],
  fogInput: ['fog-density', '50', '1'],
  sizeAttenuationInput: ['size-attenuation', '80', '1'],
  hpInkStrengthInput: ['hp-ink-strength', '50', '1'],
  smokeGridInput: ['smoke-grid', '80', '1'],
  smokeStepsInput: ['smoke-steps', '75', '1'],
  smokeDensityInput: ['smoke-density', '56', '1'],
  smokeSpeedInput: ['smoke-speed', '40', '1'],
  smokeDetailInput: ['smoke-detail', '60', '1'],
  smokeWarpInput: ['smoke-warp', '10', '1'],
  smokeAbsorptionInput: ['smoke-absorption', '65', '1'],
  smokeScatterInput: ['smoke-scatter', '0', '1'],
  smokeEdgeInput: ['smoke-edge', '0', '1'],
  smokeDirectLightInput: ['smoke-direct-light', '3', '1'],
  cloudResolutionInput: ['cloud-resolution', '15', '1'],
  noiseResolutionInput: ['noise-resolution', '58', '1'],
});

/** The readout beside each slider. */
const DISPLAYS = Object.freeze([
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
  'noiseResolutionDisplay',
]);

/**
 * The render controls' DOM inventory (`ui/core/dom-cache.js` `render`), each
 * element made by `makeElement` from its spec: `{id, tagName, type, value,
 * checked, min, max, step, options, hidden}` as the markup has it.
 *
 * @template T
 * @param {(spec: object) => T} makeElement
 * @returns {Record<string, T>}
 */
export function renderControlsDom(makeElement) {
  const dom = {
    backgroundSelect: makeElement({ id: 'background-select', tagName: 'SELECT', value: 'grid' }),
    renderModeSelect: makeElement({ id: 'render-mode', tagName: 'SELECT', value: 'points', options: ['points', 'smoke'] }),
    renderModeMaturityTag: makeElement({ hidden: true }),
    depthControls: makeElement({}),
    rendererControls: makeElement({}),
    pointsControls: makeElement({}),
    pointsPerformanceControls: makeElement({}),
    smokeControls: makeElement({}),
    hpShaderQualitySelect: makeElement({
      id: 'hp-shader-quality', tagName: 'SELECT', value: 'full', options: [...SHADER_QUALITIES],
    }),
    inkControls: makeElement({ hidden: true }),
    inkMixRow: makeElement({ hidden: true }),
    hpInkMixSelect: makeElement({ id: 'hp-ink-mix', tagName: 'SELECT', value: 'values', options: ['values', 'colors'] }),
    hpLodEnabledCheckbox: makeElement({ id: 'hp-lod-enabled', type: 'checkbox', checked: false }),
    hpFrustumCullingCheckbox: makeElement({ id: 'hp-frustum-culling', type: 'checkbox', checked: false }),
    hpLodForceInput: makeElement({ id: 'hp-lod-force', type: 'range', value: '-1', min: '-1', max: '0', step: '1' }),
    hpLodForceContainer: makeElement({ id: 'lod-force-container' }),
    hpLodForceDisplay: makeElement({ id: 'hp-lod-force-label' }),
    // Ships `checked` in `index.html`, exactly as the browser paints it.
    hpAntialiasCheckbox: makeElement({ id: 'hp-antialias', type: 'checkbox', checked: true }),
    hpAntialiasStatus: makeElement({ id: 'hp-antialias-status' }),
    hpPerformanceStatus: makeElement({ id: 'hp-performance-status' }),
  };
  for (const [key, [id, value, step, min = '0']] of Object.entries(SLIDERS)) {
    dom[key] = makeElement({ id, type: 'range', value, min, max: '100', step });
  }
  for (const key of DISPLAYS) dom[key] = makeElement({});
  return dom;
}

/**
 * The data state's events as render controls follow them (`on`, `off`), with
 * `emit` to say one and `listenerCount` to see who still listens.
 */
export function renderControlsState() {
  const listeners = new Map();
  return {
    on(type, listener) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    off(type, listener) {
      listeners.set(type, (listeners.get(type) ?? []).filter(candidate => candidate !== listener));
    },
    emit(type) {
      for (const listener of listeners.get(type) ?? []) listener();
    },
    listenerCount(type) {
      return (listeners.get(type) ?? []).length;
    },
  };
}

/**
 * The density ink's side of a viewer fake: strength and mix recorded into
 * `calls`, and each view's coloring (`inkColorings`, categorical when none)
 * and the focused view (`focusedViewId`), both for the test to set on the
 * viewer it spreads them into.
 *
 * @param {Array<[string, unknown]>} calls
 */
export function inkViewerMethods(calls) {
  return {
    setInkStrength: value => calls.push(['setInkStrength', value]),
    setInkMix: value => calls.push(['setInkMix', value]),
    inkColorings: new Map(),
    getInkColoring(viewId) {
      return this.inkColorings.get(viewId) ?? { field: 'categorical' };
    },
    focusedViewId: 'live',
    getFocusedViewId() {
      return this.focusedViewId;
    },
  };
}

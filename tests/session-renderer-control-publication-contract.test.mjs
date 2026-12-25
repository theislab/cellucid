/**
 * A restored session must reach the renderer, not only the panel.
 *
 * `state-serializer/ui-controls.js` restores a control by writing the DOM and
 * dispatching the event the control's owner listens for. That is the whole
 * publication mechanism: a dispatched event with no listener does nothing, so a
 * control whose listener does not yet exist restores into the DOM and stops
 * there. `main.js` restores the advertised dataset state in the middle of its
 * linear bootstrap, so the renderer controls — shader quality, the density
 * ink's strength and mix, adaptive LOD, forced LOD level, frustum culling —
 * must not be wired inline at the far end of it: their saved values would be
 * written into the panel and never published to the viewer, and the panel
 * would claim a setting the renderer was never told about.
 *
 * Those controls have the owner every other control in the same
 * accordion has: `ui/modules/render-controls.js`, initialized by `initUI`
 * before the bootstrap restores anything. These tests hold both halves
 * — that the wiring exists there and publishes, and that nothing publishes them
 * from the bootstrap tail again.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { createUiControlSerializer } from '../assets/js/app/state-serializer/ui-controls.js';
import { initRenderControls } from '../assets/js/app/ui/modules/render-controls.js';
import { SHADER_QUALITIES } from '../assets/js/rendering/shader-quality.js';
import { recordNotices } from './helpers/recorded-notices.mjs';
import { inkViewerMethods, renderControlsDom, renderControlsState } from './helpers/render-controls-harness.mjs';

/** What the controls tell the person. */
const said = recordNotices();

// ---------------------------------------------------------------------------
// Fake DOM shared by the render-controls wiring and the session serializer.
// The same element objects are handed to both, which is what makes this a test
// of publication rather than of two independent mocks.
// ---------------------------------------------------------------------------

class FakeElement {
  constructor({
    id = '',
    tagName = 'INPUT',
    type = '',
    value = '',
    checked = false,
    min = '',
    max = '',
    step = '',
    options = [],
    hidden = false,
    dataset = {},
  } = {}) {
    this.id = id;
    this.dataset = { ...dataset };
    this.tagName = tagName;
    this.type = type;
    this.value = value;
    this.hidden = hidden;
    this.checked = checked;
    this.min = min;
    this.max = max;
    this.step = step;
    this.options = options.map(optionValue => ({ value: optionValue }));
    this.textContent = '';
    this.style = {};
    this.listeners = new Map();
    this.classList = {
      toggle: () => {},
    };
  }

  closest() {
    return null;
  }

  addEventListener(type, listener, options = {}) {
    if (options.signal?.aborted) return;
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
    if (options.signal) {
      options.signal.addEventListener(
        'abort',
        () => this.removeEventListener(type, listener),
        { once: true }
      );
    }
  }

  removeEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? [];
    this.listeners.set(
      type,
      listeners.filter(candidate => candidate !== listener)
    );
  }

  dispatchEvent(event) {
    for (const listener of [...(this.listeners.get(event.type) ?? [])]) {
      listener({ target: this, type: event.type });
    }
    return true;
  }
}

function makeViewer(overrides = {}) {
  const calls = [];
  return {
    calls,
    setBackground: () => calls.push(['setBackground']),
    setRenderMode: () => calls.push(['setRenderMode']),
    setPointSize: () => calls.push(['setPointSize']),
    setLightingStrength: () => calls.push(['setLightingStrength']),
    setFogDensity: () => calls.push(['setFogDensity']),
    setSizeAttenuation: () => calls.push(['setSizeAttenuation']),
    setSmokeParams: () => calls.push(['setSmokeParams']),
    setCloudResolutionScale: () => calls.push(['setCloudResolutionScale']),
    setNoiseTextureResolution: () => calls.push(['setNoiseTextureResolution']),
    getSmokeSupport: () => ({ supported: true, reason: null, message: null, detail: null }),
    getSmokeNoisePreparation: () => null,
    prepareSmokeNoise: () => null,
    onGraphicsReset: () => () => {},
    hasSnapshots: () => false,
    setShaderQuality: value => calls.push(['setShaderQuality', value]),
    ...inkViewerMethods(calls),
    setAdaptiveLOD: value => calls.push(['setAdaptiveLOD', value]),
    setForceLOD: value => calls.push(['setForceLOD', value]),
    getLODLevelCount: () => 18,
    setFrustumCulling: value => calls.push(['setFrustumCulling', value]),
    onFullDetailFrameCost: () => () => {},
    onPerformanceSettingsChanged: () => () => {},
    measureFullDetailFrameCost: () => {},
    verifyFullDetailFrameCost: () => {},
    onPresentedViewStateChanged: () => () => {},
    setAntialiasing: value => {
      calls.push(['setAntialiasing', value]);
      return value;
    },
    getAntialiasing: () => false,
    isAntialiasingAvailable: () => true,
    ...overrides,
  };
}

function installDocument() {
  const priorDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const priorStorage = Object.getOwnPropertyDescriptor(
    globalThis,
    'localStorage'
  );
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    writable: true,
    value: {
      documentElement: { dataset: { theme: 'light', viewerBackground: 'grid' } },
      // The session serializer looks the floating-panel root up by id.
      getElementById: () => null,
    },
  });
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
  });
  return () => {
    if (priorDocument === undefined) delete globalThis.document;
    else Object.defineProperty(globalThis, 'document', priorDocument);
    if (priorStorage === undefined) delete globalThis.localStorage;
    else Object.defineProperty(globalThis, 'localStorage', priorStorage);
  };
}

/** A sidebar holding the session-serialized renderer controls. */
function makeSidebar(dom) {
  const controls = [
    dom.hpLodEnabledCheckbox,
    dom.hpFrustumCullingCheckbox,
    dom.hpAntialiasCheckbox,
    dom.hpShaderQualitySelect,
    dom.hpLodForceInput,
    dom.hpInkStrengthInput,
    dom.hpInkMixSelect,
  ];
  return {
    querySelectorAll(selector) {
      if (selector === 'input[id]') {
        return controls.filter(control => control.tagName === 'INPUT');
      }
      if (selector === 'select[id]') {
        return controls.filter(control => control.tagName === 'SELECT');
      }
      if (selector === 'details.accordion-section') return [];
      throw new Error(`Unexpected sidebar selector ${selector}`);
    },
  };
}

/**
 * The bootstrap, in order: wire the renderer controls through their owner, then
 * restore a saved session over the same elements.
 */
function bootstrapAndRestore(savedControls, { viewer: viewerOverrides } = {}) {
  const dom = renderControlsDom(spec => new FakeElement(spec));
  const viewer = makeViewer(viewerOverrides);
  const renderControls = initRenderControls({
    viewer,
    dom,
    smoke: { rebuildSmokeDensity: () => {} },
    state: renderControlsState(),
  });
  const publishedBeforeRestore = viewer.calls.length;
  const serializer = createUiControlSerializer({
    sidebar: makeSidebar(dom),
  });
  serializer.restoreUIControls(savedControls);
  return {
    renderer: dom,
    renderControls,
    viewer,
    rendererCalls: viewer.calls
      .slice(publishedBeforeRestore)
      .filter(([method]) => method.startsWith('set') && [
        'setShaderQuality',
        'setInkStrength',
        'setInkMix',
        'setAdaptiveLOD',
        'setForceLOD',
        'setFrustumCulling',
      ].includes(method)),
  };
}

const SAVED_SESSION = Object.freeze({
  'hp-lod-enabled': { type: 'checkbox', checked: true },
  'hp-frustum-culling': { type: 'checkbox', checked: true },
  // No 'hp-antialias': a device capability, which a session never carries.
  'hp-shader-quality': { type: 'select', value: 'light' },
  'hp-lod-force': { type: 'range', value: '5' },
  'hp-ink-strength': { type: 'range', value: '75' },
  'hp-ink-mix': { type: 'select', value: 'colors' },
});

test('a restored session publishes every renderer setting to the viewer', t => {
  t.after(installDocument());

  const { rendererCalls } = bootstrapAndRestore(structuredClone(SAVED_SESSION));

  assert.ok(
    rendererCalls.some(
      ([method, value]) => method === 'setShaderQuality' && value === 'light'
    ),
    'the restored shader quality must reach the viewer'
  );
  assert.ok(
    rendererCalls.some(
      ([method, value]) => method === 'setAdaptiveLOD' && value === true
    ),
    'the restored adaptive-LOD state must reach the viewer'
  );
  assert.ok(
    rendererCalls.some(
      ([method, value]) => method === 'setFrustumCulling' && value === true
    ),
    'the restored frustum-culling state must reach the viewer'
  );
  assert.ok(
    rendererCalls.some(([method]) => method === 'setForceLOD'),
    'the restored forced LOD level must reach the viewer'
  );
  // The ink's settings are the viewer's in any look: restored with a light
  // look, they are there when the ink is chosen.
  assert.deepEqual(
    rendererCalls.filter(([method]) => method === 'setInkStrength'),
    [['setInkStrength', 2]],
    'the restored ink strength (×2 at 75) must reach the viewer'
  );
  assert.deepEqual(
    rendererCalls.filter(([method]) => method === 'setInkMix'),
    [['setInkMix', 'colors']],
    'the restored ink mix must reach the viewer'
  );
});

test('every shader quality restores from a session and reaches the viewer', () => {
  // A select restores only values its options carry, so a quality missing from
  // the markup or the viewer contract would be refused here. The panel opens
  // on the default, which a restore of the default leaves unpublished.
  for (const quality of SHADER_QUALITIES.filter(value => value !== 'full')) {
    const restore = installDocument();
    try {
      const { rendererCalls } = bootstrapAndRestore({
        ...structuredClone(SAVED_SESSION),
        'hp-shader-quality': { type: 'select', value: quality },
      });
      assert.ok(
        rendererCalls.some(
          ([method, value]) => method === 'setShaderQuality' && value === quality
        ),
        `the restored shader quality "${quality}" must reach the viewer`
      );
    } finally {
      restore();
    }
  }
});

test('the forced LOD level survives the adaptive-LOD toggle that precedes it', t => {
  t.after(installDocument());

  // Enabling adaptive LOD resets the forced level to auto, in the renderer and
  // in the panel. The serializer restores checkboxes before ranges, so the
  // forced level is republished afterwards and must win.
  const { renderer, rendererCalls } = bootstrapAndRestore(
    structuredClone(SAVED_SESSION)
  );

  const forcedLevels = rendererCalls
    .filter(([method]) => method === 'setForceLOD')
    .map(([, value]) => value);
  assert.deepEqual(
    forcedLevels.at(-1),
    5,
    'the last forced level published must be the saved one'
  );
  assert.equal(renderer.hpLodForceInput.value, '5');
  assert.equal(
    renderer.hpLodForceDisplay.textContent,
    '5',
    'the forced-level readout must agree with the published level'
  );
  assert.equal(
    renderer.hpLodForceContainer.hidden,
    false,
    'the forced-level row must be shown when adaptive LOD is on'
  );
});

test('a renderer that rejects a restored setting fails the restore loudly', t => {
  t.after(installDocument());

  // Silence is what this rules out: a rejected setting must
  // roll the control back, which the serializer then reports as a rejected
  // restore rather than leaving a panel that disagrees with the renderer.
  assert.throws(
    () =>
      bootstrapAndRestore(structuredClone(SAVED_SESSION), {
        viewer: {
          setAdaptiveLOD() {
            throw new Error('Spatial indices are unavailable.');
          },
        },
      }),
    { code: 'control-preference-rejected' }
  );
  // And the person is told, once, which setting was not changed and the renderer's reason.
  const told = said.filter(([method]) => method === 'error');
  assert.equal(told.length, 1);
  assert.ok(told[0][1].includes('Adaptive LOD') && told[0][1].includes('Spatial indices are unavailable.'), told[0][1]);
  assert.equal(told[0][2].category, 'rendering');
});

test('restoring the values a control already holds publishes nothing', t => {
  t.after(installDocument());

  const { rendererCalls } = bootstrapAndRestore({
    'hp-lod-enabled': { type: 'checkbox', checked: 'automatic' },
    'hp-frustum-culling': { type: 'checkbox', checked: 'automatic' },
    'hp-shader-quality': { type: 'select', value: 'full' },
    'hp-lod-force': { type: 'range', value: '-1' },
    'hp-ink-strength': { type: 'range', value: '50' },
    'hp-ink-mix': { type: 'select', value: 'values' },
  });

  assert.deepEqual(
    rendererCalls,
    [],
    'an unchanged restore must not disturb the renderer'
  );
});

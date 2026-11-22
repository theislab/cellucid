/**
 * Antialiasing is a live render setting whose default comes from the dataset.
 *
 * `antialias` is a WebGL context-creation attribute, and Cellucid has no path
 * to a second context, so a context-time setting would be a stored preference
 * read once before the viewer exists, with a control that says it applies on
 * the next load. That is honest about the constraint and wrong about the
 * product: multisampling is the difference between a view that turns and one
 * that does not at millions of cells, costs nothing worth measuring at a few
 * thousand, and datasets are switched in place with no reload, so the right
 * answer changes while the page is open.
 *
 * `rendering/scene-msaa-target.js` holds multisampling in a renderbuffer the
 * application owns and blits, so the drawing buffer is single-sampled and the
 * app owns the switch. Four things are held here:
 *
 *   - the preference has three states, not two, and the third is `auto` - which
 *     is what an absent key means, and what defers to the cell count;
 *   - the viewer must not take antialiasing as a construction argument, and must
 *     not create a multisampled drawing buffer, or the context-time constraint
 *     returns;
 *   - the control must publish to the viewer rather than only to storage, and an
 *     explicit click must end automatic selection in both directions;
 *   - a session must still capture the control and must still not apply it: it
 *     is a device preference, and a shared session must not reach across
 *     machines to turn it off.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ANTIALIAS_MODES,
  ANTIALIAS_STORAGE_KEY,
  AUTOMATIC_ANTIALIAS_CELL_LIMIT,
  DEFAULT_ANTIALIAS_MODE,
  AUTOMATIC_ANTIALIAS_CELL_LIMIT_FLAT,
  antialiasingInForce,
  automaticAntialiasing,
  resolveAntialiasPreference,
  writeAntialiasPreference,
} from '../assets/js/app/ui/core/antialias-preference.js';
import {
  DEFERRED_CONTROL_IDS,
} from '../assets/js/app/ui/core/deferred-control-readiness.js';
import { createUiControlSerializer } from '../assets/js/app/state-serializer/ui-controls.js';
import { initRenderControls } from '../assets/js/app/ui/modules/render-controls.js';
import {
  POINT_SIZE_SLIDER_MINIMUM,
} from '../assets/js/rendering/point-size-scale.js';
import { INFO_TIPS } from '../assets/js/app/ui/components/info-tips.js';
import { recordNotices } from './helpers/recorded-notices.mjs';
import { viewerInNode } from './helpers/viewer-in-node.mjs';


// ---------------------------------------------------------------------------
// The stored preference
// ---------------------------------------------------------------------------

function makeStorage(initial = {}) {
  const entries = new Map(Object.entries(initial));
  return {
    entries,
    failWrites: null,
    failReads: null,
    failRemoves: null,
    getItem(key) {
      if (this.failReads !== null) throw this.failReads;
      return entries.has(key) ? entries.get(key) : null;
    },
    setItem(key, value) {
      if (this.failWrites !== null) throw this.failWrites;
      entries.set(key, value);
    },
    removeItem(key) {
      if (this.failRemoves !== null) throw this.failRemoves;
      entries.delete(key);
    },
  };
}

test('nothing stored means the dataset decides', () => {
  assert.equal(DEFAULT_ANTIALIAS_MODE, 'auto');
  assert.deepEqual(Array.from(ANTIALIAS_MODES), ['auto', 'on', 'off']);
  assert.deepEqual(
    resolveAntialiasPreference(makeStorage()),
    { mode: 'auto', discarded: null }
  );
});

test('the three stored forms read back exactly', () => {
  for (const mode of ANTIALIAS_MODES) {
    assert.deepEqual(
      resolveAntialiasPreference(
        makeStorage({ [ANTIALIAS_STORAGE_KEY]: mode })
      ),
      { mode, discarded: null }
    );
  }
});

test('a stored value in none of the forms is discarded and handed back', () => {
  // Obeying it is impossible and refusing to start is worse: the app is the
  // only writer of this key, a half-finished write is enough to produce a bad
  // one, and a startup that fails identically on every reload has no way out
  // from inside the app. `github-auth-session` makes the same call for a
  // corrupt stored session. The value comes back so the caller can report it.
  const storage = makeStorage({ [ANTIALIAS_STORAGE_KEY]: 'true' });
  assert.deepEqual(
    resolveAntialiasPreference(storage),
    { mode: DEFAULT_ANTIALIAS_MODE, discarded: 'true' }
  );
  assert.equal(
    storage.getItem(ANTIALIAS_STORAGE_KEY),
    null,
    'the unusable value must not be left behind to fail again'
  );
});

test('a storage that cannot be read starts on the default and reports nothing', () => {
  // A sandboxed frame or blocked third-party storage. Nothing was chosen there,
  // so there is nothing to tell the user about.
  const storage = makeStorage();
  storage.failReads = new Error('The operation is insecure.');
  assert.deepEqual(
    resolveAntialiasPreference(storage),
    { mode: DEFAULT_ANTIALIAS_MODE, discarded: null }
  );
});

test('a bad value that cannot be removed is still reported and still starts', () => {
  const storage = makeStorage({ [ANTIALIAS_STORAGE_KEY]: 'true' });
  storage.failRemoves = new Error('The operation is insecure.');
  assert.deepEqual(
    resolveAntialiasPreference(storage),
    { mode: DEFAULT_ANTIALIAS_MODE, discarded: 'true' }
  );
});

test('the preference round-trips in every direction', () => {
  const storage = makeStorage();
  for (const mode of ANTIALIAS_MODES) {
    writeAntialiasPreference(storage, mode);
    assert.equal(storage.getItem(ANTIALIAS_STORAGE_KEY), mode);
    assert.equal(resolveAntialiasPreference(storage).mode, mode);
  }
});

test('the preference refuses an unknown mode and a storage that is not one; no storage is automatic', () => {
  assert.throws(
    () => writeAntialiasPreference(makeStorage(), true),
    /exactly "auto", "on", or "off"/
  );
  // A browser that keeps nothing for the site (`utils/web-storage.js`).
  assert.deepEqual(resolveAntialiasPreference(null), { mode: 'auto', discarded: null });
  assert.equal(writeAntialiasPreference(null, 'on'), false);
  assert.throws(
    () => writeAntialiasPreference({ getItem: () => null }, 'on'),
    /current key\/value storage/
  );
});

test('the automatic answer turns over at five million cells in 3D', () => {
  // Multisampling multiplies the cost of every covered pixel, and a cloud this
  // large covers nearly every pixel it is drawn over.
  assert.equal(AUTOMATIC_ANTIALIAS_CELL_LIMIT, 5_000_000);
  assert.equal(automaticAntialiasing(1, 3), true);
  assert.equal(automaticAntialiasing(561_947, 3), true);
  assert.equal(automaticAntialiasing(AUTOMATIC_ANTIALIAS_CELL_LIMIT - 1, 3), true);
  assert.equal(
    automaticAntialiasing(AUTOMATIC_ANTIALIAS_CELL_LIMIT, 3),
    false,
    'the limit itself is at or above, so it is off'
  );
  assert.equal(automaticAntialiasing(18_142_044, 3), false);
  assert.throws(() => automaticAntialiasing(0, 3), /positive safe integer cell count/);
});

test('a flat view turns automatic antialiasing over far earlier', () => {
  // A 1D or 2D view draws without depth testing, so every overlapping point is
  // blended, per sample under multisampling, so the cost is much higher than in 3D
  // (measured: 28_decisions_rendering_layers.md).
  assert.equal(AUTOMATIC_ANTIALIAS_CELL_LIMIT_FLAT, 200_000);
  for (const dimension of [1, 2]) {
    assert.equal(automaticAntialiasing(3_696, dimension), true);
    assert.equal(automaticAntialiasing(AUTOMATIC_ANTIALIAS_CELL_LIMIT_FLAT - 1, dimension), true);
    assert.equal(automaticAntialiasing(AUTOMATIC_ANTIALIAS_CELL_LIMIT_FLAT, dimension), false);
    assert.equal(automaticAntialiasing(561_947, dimension), false);
  }
  // The same cell count in 3D stays antialiased.
  assert.equal(automaticAntialiasing(561_947, 3), true);
  assert.throws(() => automaticAntialiasing(1, 4), /dimension of 1, 2, or 3/);
  assert.throws(() => automaticAntialiasing(1, null), /dimension of 1, 2, or 3/);
});

test('an explicit choice outranks the dataset, in both directions', () => {
  // A user who ticks the box on an eighteen-million-cell dataset means it, and a
  // user who unticks it on a small one means that too.
  assert.equal(antialiasingInForce('on', 18_142_044, 2), true);
  assert.equal(antialiasingInForce('off', 3_696, 3), false);
  assert.equal(antialiasingInForce('auto', 3_696, 3), true);
  assert.equal(antialiasingInForce('auto', 18_142_044, 3), false);
  assert.equal(antialiasingInForce('auto', 561_947, 2), false);
  // No dataset: nothing to measure and nothing on screen to smooth.
  assert.equal(antialiasingInForce('auto', null, null), true);
  assert.throws(() => antialiasingInForce('maybe', 1, 3), /exactly "auto"/);
});

// ---------------------------------------------------------------------------
// The preference reaches the context
// ---------------------------------------------------------------------------

const SMOKE_EXTENSIONS = ['EXT_color_buffer_float', 'OES_texture_float_linear', 'EXT_float_blend'];

/** The calls of the frame drawn now, after a change that draws. */
function nextFrame(harness, change = () => harness.viewer.setPointSize(harness.viewer.getRenderState().pointSize + 1)) {
  const from = harness.context.calls.length;
  const draws = harness.context.draws.length;
  change();
  harness.frame();
  return { calls: harness.context.calls.slice(from), draws: harness.context.draws.slice(draws) };
}
const resolves = frame => frame.calls.filter(([name]) => name === 'blitFramebuffer').length;

test('the drawing buffer is single-sampled; multisampling is a target the viewer switches per frame', async t => {
  const harness = await viewerInNode(t);
  const { viewer, canvas } = harness;
  // Fixed for the life of the context, so not asked of it: a multisampled
  // drawing buffer could never be switched off again.
  assert.equal(canvas.contextAttributes.antialias, false);
  assert.equal(canvas.contextAttributes.preserveDrawingBuffer, true);
  harness.publishCells(500, 3);
  viewer.start();
  harness.frame();
  // Off: drawn straight into the drawing buffer, nothing to resolve.
  viewer.setAntialiasing(false);
  let frame = nextFrame(harness);
  assert.equal(resolves(frame), 0);
  assert.ok(frame.draws.length > 0 && frame.draws.every(draw => draw.framebuffer === null));
  // On, in the same context: drawn into the multisampled target and resolved once.
  viewer.setAntialiasing(true);
  frame = nextFrame(harness);
  assert.equal(viewer.getAntialiasing(), true, 'drawn multisampled');
  assert.equal(resolves(frame), 1);
  assert.ok(frame.draws.length > 0 && frame.draws.every(draw => draw.framebuffer !== null));
  // And off again.
  viewer.setAntialiasing(false);
  assert.equal(resolves(nextFrame(harness)), 0);
});

test('a frame whose pane throws is still resolved, and leaves the default framebuffer bound', async t => {
  const { HighPerfRenderer } = await import('../assets/js/rendering/high-perf-renderer.js');
  const harness = await viewerInNode(t);
  const { viewer, gl } = harness;
  harness.publishCells(500, 3);
  viewer.setAntialiasing(true);
  viewer.start();
  harness.frame();
  const render = HighPerfRenderer.prototype.render;
  HighPerfRenderer.prototype.render = () => { throw new Error('a pane failed'); };
  const from = harness.context.calls.length;
  try {
    viewer.setPointSize(5);
    assert.throws(() => harness.frame(), /a pane failed/);
  } finally {
    HighPerfRenderer.prototype.render = render;
  }
  const failed = harness.context.calls.slice(from);
  assert.equal(resolves({ calls: failed }), 1, 'the thrown frame is resolved, not left showing the one before');
  assert.equal(gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING), null);
});

test('in a multisampled frame no pass draws into the default framebuffer behind the target', async t => {
  const harness = await viewerInNode(t, { extensions: SMOKE_EXTENSIONS });
  const { viewer } = harness;
  const { positions, colors, transparency } = harness.publishCells(500, 3);
  viewer.setAntialiasing(true);
  viewer.start();
  harness.frame();
  // The smoke renderer draws into a target of its own and comes back to the scene's.
  viewer.setRenderMode('smoke');
  viewer.buildSmokeVolumeGPU(positions, {
    colors, dimension: 3, gridSize: 16, gamma: 0.7,
    visibility: { alpha: transparency, outlierQuantiles: null, outlierThreshold: null },
  });
  for (let frame = 0; frame < 40; frame++) {
    harness.frame();
    await harness.tasks();
  }
  assert.equal(viewer.hasSmokeVolume(), true);
  const frame = nextFrame(harness);
  const targets = new Set(frame.draws.map(draw => draw.framebuffer));
  assert.ok(targets.size >= 2, 'the smoke pass draws into a target of its own');
  assert.equal(targets.has(null), false, 'nothing is drawn where the resolve would drop it');
  assert.equal(resolves(frame), 1);
  // At full resolution the cloud is drawn straight into the scene's target.
  viewer.setCloudResolutionScale(1);
  const full = nextFrame(harness);
  assert.equal(new Set(full.draws.map(draw => draw.framebuffer)).size, 1);
  assert.equal(full.draws.some(draw => draw.framebuffer === null), false);
  assert.equal(resolves(full), 1);
});

test('in a multisampled frame the vector field draws its trails beside the scene and composes them into its target', async t => {
  const harness = await viewerInNode(t, { extensions: SMOKE_EXTENSIONS });
  const { viewer } = harness;
  const cells = 500;
  harness.publishCells(cells, 3);
  viewer.setVectorFieldData('velocity', 'X_umap', { cellCount: cells, components: 3, maxMagnitude: 0.02, vectors: new Float32Array(cells * 3).fill(0.01) });
  viewer.setActiveVectorField('velocity');
  viewer.setVectorFieldOverlayEnabled(true);
  viewer.setAntialiasing(true);
  viewer.start();
  for (let frame = 0; frame < 40; frame++) {
    harness.frame();
    await harness.tasks();
  }
  assert.equal(viewer.getFrameScheduleState().animationCause, 'overlay-flow', 'the particles flow');
  const frame = nextFrame(harness);
  const targets = new Set(frame.draws.map(draw => draw.framebuffer));
  assert.ok(targets.size >= 3, 'the trails and the bloom have targets of their own');
  assert.equal(targets.has(null), false, 'nothing is drawn where the resolve would drop it');
  assert.equal(frame.draws.at(-1).framebuffer, frame.draws[0].framebuffer, 'the frame ends in the scene\'s target');
  assert.equal(resolves(frame), 1);
});

test('the antialiasing answers survive context loss and disposal; publishing a new value does not', async t => {
  const harness = await viewerInNode(t);
  const { viewer, canvas } = harness;
  harness.publishCells(100, 3);
  viewer.setAntialiasing(true);
  viewer.start();
  harness.frame();
  assert.equal(viewer.getAntialiasing(), true);
  // The panel stays on screen after a loss, and its control still asks.
  canvas.dispatchEvent({ type: 'webglcontextlost', preventDefault() {} });
  assert.equal(typeof viewer.getAntialiasing(), 'boolean');
  assert.equal(typeof viewer.isAntialiasingAvailable(), 'boolean');
  assert.throws(() => viewer.setAntialiasing(false));
  viewer.dispose();
  assert.equal(typeof viewer.getAntialiasing(), 'boolean');
  assert.equal(typeof viewer.isAntialiasingAvailable(), 'boolean');
  assert.throws(() => viewer.setAntialiasing(true));
});



// ---------------------------------------------------------------------------
// The control, wired through its real owner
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
  } = {}) {
    this.id = id;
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
    this.classList = { toggle: () => {} };
  }

  closest() {
    return null;
  }

  addEventListener(type, listener, options = {}) {
    if (options.signal?.aborted) return;
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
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

const SLIDER_DEFAULTS = Object.freeze({
  pointSizeInput: ['16.5', '0.5', String(POINT_SIZE_SLIDER_MINIMUM)],
  lightingInput: ['60', '1'],
  fogInput: ['50', '1'],
  sizeAttenuationInput: ['80', '1'],
  smokeGridInput: ['80', '1'],
  smokeStepsInput: ['75', '1'],
  smokeDensityInput: ['56', '1'],
  smokeSpeedInput: ['40', '1'],
  smokeDetailInput: ['60', '1'],
  smokeWarpInput: ['10', '1'],
  smokeAbsorptionInput: ['65', '1'],
  smokeScatterInput: ['0', '1'],
  smokeEdgeInput: ['0', '1'],
  smokeDirectLightInput: ['3', '1'],
  cloudResolutionInput: ['15', '1'],
  noiseResolutionInput: ['58', '1'],
});

const DISPLAY_KEYS = Object.freeze([
  'pointSizeDisplay',
  'lightingDisplay',
  'fogDisplay',
  'sizeAttenuationDisplay',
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

function makeDom() {
  const dom = {
    backgroundSelect: new FakeElement({ tagName: 'SELECT', value: 'grid' }),
    renderModeSelect: new FakeElement({ tagName: 'SELECT', value: 'points' }),
    renderModeMaturityTag: new FakeElement({ hidden: true }),
    depthControls: new FakeElement(),
    rendererControls: new FakeElement(),
    pointsControls: new FakeElement(),
    pointsPerformanceControls: new FakeElement(),
    smokeControls: new FakeElement(),
    hpLodEnabledCheckbox: new FakeElement({
      id: 'hp-lod-enabled', type: 'checkbox', checked: false,
    }),
    hpFrustumCullingCheckbox: new FakeElement({
      id: 'hp-frustum-culling', type: 'checkbox', checked: false,
    }),
    hpShaderQualitySelect: new FakeElement({
      id: 'hp-shader-quality', tagName: 'SELECT', value: 'full',
      options: ['full', 'sculpted', 'light', 'ultralight'],
    }),
    hpLodForceInput: new FakeElement({
      id: 'hp-lod-force', type: 'range', value: '-1', min: '-1', max: '0', step: '1',
    }),
    hpLodForceContainer: new FakeElement({ id: 'lod-force-container' }),
    hpLodForceDisplay: new FakeElement({ id: 'hp-lod-force-label' }),
    // Ships `checked` in `index.html`, exactly as the browser paints it.
    hpAntialiasCheckbox: new FakeElement({
      id: 'hp-antialias', type: 'checkbox', checked: true,
    }),
    hpAntialiasStatus: new FakeElement({ id: 'hp-antialias-status' }),
    hpPerformanceStatus: new FakeElement({ id: 'hp-performance-status' }),
  };
  for (const [key, [value, step, min = '0']] of Object.entries(SLIDER_DEFAULTS)) {
    dom[key] = new FakeElement({ value, min, max: '100', step });
  }
  for (const key of DISPLAY_KEYS) dom[key] = new FakeElement();
  return dom;
}

function makeViewer({ available = true } = {}) {
  let antialiasing = false;
  return {
    published: [],
    setBackground: () => {},
    setRenderMode: () => {},
    setPointSize: () => {},
    setLightingStrength: () => {},
    setFogDensity: () => {},
    setSizeAttenuation: () => {},
    setSmokeParams: () => {},
    setCloudResolutionScale: () => {},
    setNoiseTextureResolution: () => {},
    getSmokeSupport: () => ({ supported: true, reason: null, message: null, detail: null }),
    hasSnapshots: () => false,
    setShaderQuality: () => {},
    setAdaptiveLOD: () => {},
    setForceLOD: () => {},
    getLODLevelCount: () => 18,
    setFrustumCulling: () => {},
    onFullDetailFrameCost: () => () => {},
    onPerformanceSettingsChanged: () => () => {},
    measureFullDetailFrameCost: () => {},
    verifyFullDetailFrameCost: () => {},
    onPresentedViewStateChanged: () => () => {},
    setAntialiasing(value) {
      this.published.push(value);
      antialiasing = available && value;
      return antialiasing;
    },
    getAntialiasing: () => antialiasing,
    isAntialiasingAvailable: () => available,
  };
}

/** A sidebar holding exactly the controls the session serializer would see. */
function makeSidebar(dom) {
  const controls = [
    dom.hpLodEnabledCheckbox,
    dom.hpFrustumCullingCheckbox,
    dom.hpAntialiasCheckbox,
    dom.hpShaderQualitySelect,
    dom.hpLodForceInput,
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

function installDocument(storage) {
  const priorDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const priorStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    writable: true,
    value: {
      documentElement: { dataset: { viewerBackground: 'grid' } },
      getElementById: () => null,
    },
  });
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: storage,
  });
  return () => {
    if (priorDocument === undefined) delete globalThis.document;
    else Object.defineProperty(globalThis, 'document', priorDocument);
    if (priorStorage === undefined) delete globalThis.localStorage;
    else Object.defineProperty(globalThis, 'localStorage', priorStorage);
  };
}

function bootstrap({ available = true, storage } = {}) {
  const dom = makeDom();
  const viewer = makeViewer({ available });
  const controls = initRenderControls({
    viewer,
    dom,
    smoke: { rebuildSmokeDensity: () => {} },
  });
  return { dom, viewer, controls, storage };
}

test('with nothing stored, the dataset decides and the box says so', t => {
  const storage = makeStorage();
  t.after(installDocument(storage));

  const { dom, controls, viewer } = bootstrap({ storage });

  // No dataset yet: nothing to measure, so the box starts on.
  assert.equal(dom.hpAntialiasCheckbox.checked, true);
  assert.match(dom.hpAntialiasStatus.textContent, /Chosen automatically/);

  // A large dataset turns it off with no reload and without storing anything.
  assert.equal(controls.applyDatasetAntialiasing(18_142_044, 3), false);
  assert.equal(dom.hpAntialiasCheckbox.checked, false);
  assert.match(
    dom.hpAntialiasStatus.textContent,
    new RegExp(`${(18_142_044).toLocaleString()} cells in 3D`),
  );
  assert.equal(storage.getItem(ANTIALIAS_STORAGE_KEY), null);

  // Switching in place to a small one turns it back on.
  assert.equal(controls.applyDatasetAntialiasing(3_696, 3), true);
  assert.equal(dom.hpAntialiasCheckbox.checked, true);
  assert.deepEqual(viewer.published, [true, false, true]);
});

test('automatic antialiasing follows the active view between 2D and 3D', t => {
  const storage = makeStorage();
  t.after(installDocument(storage));

  const { dom, controls } = bootstrap({ storage });
  // 561,947 cells: antialiased in 3D, too costly in a flat view.
  assert.equal(controls.applyDatasetAntialiasing(561_947, 3), true);
  assert.equal(controls.applyViewDimensionAntialiasing(2), false);
  assert.equal(dom.hpAntialiasCheckbox.checked, false);
  assert.match(dom.hpAntialiasStatus.textContent, /cells in 2D\./);
  assert.equal(controls.applyViewDimensionAntialiasing(3), true);
  assert.equal(storage.getItem(ANTIALIAS_STORAGE_KEY), null);

  // An explicit choice is not overridden by a dimension switch.
  dom.hpAntialiasCheckbox.checked = true;
  dom.hpAntialiasCheckbox.dispatchEvent({ type: 'change' });
  assert.equal(controls.applyViewDimensionAntialiasing(2), true);
});

test('a stored choice is published and the dataset stops deciding', t => {
  const storage = makeStorage({ [ANTIALIAS_STORAGE_KEY]: 'off' });
  t.after(installDocument(storage));

  const { dom, controls } = bootstrap({ storage });
  assert.equal(dom.hpAntialiasCheckbox.checked, false);
  assert.equal(
    dom.hpAntialiasStatus.textContent,
    '',
    'an explicit choice needs no explanation'
  );

  assert.equal(controls.applyDatasetAntialiasing(3_696, 3), false);
  assert.equal(
    dom.hpAntialiasCheckbox.checked,
    false,
    'a small dataset must not override a choice'
  );
});

test('clicking the box publishes it to the renderer and ends automatic', t => {
  const storage = makeStorage();
  t.after(installDocument(storage));

  const { dom, viewer, controls } = bootstrap({ storage });
  controls.applyDatasetAntialiasing(18_142_044, 3);
  assert.equal(dom.hpAntialiasCheckbox.checked, false);

  dom.hpAntialiasCheckbox.checked = true;
  dom.hpAntialiasCheckbox.dispatchEvent({ type: 'change' });

  assert.equal(storage.getItem(ANTIALIAS_STORAGE_KEY), 'on');
  assert.equal(viewer.getAntialiasing(), true);
  assert.equal(
    dom.hpAntialiasStatus.textContent,
    '',
    'no notice: it is already in force'
  );

  // The dataset no longer gets a vote, in the direction the user chose.
  assert.equal(controls.applyDatasetAntialiasing(18_142_044, 3), true);
  assert.equal(dom.hpAntialiasCheckbox.checked, true);
});

test('a browser that refuses multisampling is reported as a refusal', t => {
  // Telling this user to reload would be a lie: the reload would ask again and
  // be refused again, and no preference changes it.
  const storage = makeStorage();
  t.after(installDocument(storage));

  const { dom } = bootstrap({ available: false, storage });

  assert.equal(dom.hpAntialiasCheckbox.checked, false);
  assert.match(
    dom.hpAntialiasStatus.textContent,
    /not providing antialiasing/
  );
  assert.doesNotMatch(dom.hpAntialiasStatus.textContent, /Reload/);
});

test('a preference the browser does not keep is made for this page', t => {
  // A full or refusing store (or none: site data blocked) keeps nothing for
  // the next visit, but the person's click is still the choice (a click rolled back
  // would leave antialiasing unchangeable there).
  const storage = makeStorage();
  t.after(installDocument(storage));

  const { dom, viewer } = bootstrap({ storage });
  assert.equal(viewer.getAntialiasing(), true);
  storage.failWrites = new Error('Storage is full.');

  dom.hpAntialiasCheckbox.checked = false;
  dom.hpAntialiasCheckbox.dispatchEvent({ type: 'change' });

  assert.equal(dom.hpAntialiasCheckbox.checked, false, 'the box keeps the click');
  assert.equal(viewer.getAntialiasing(), false, 'the renderer follows it');
  assert.equal(storage.getItem(ANTIALIAS_STORAGE_KEY), null, 'nothing is kept');
});

// ---------------------------------------------------------------------------
// A restored session leaves the preference alone
// ---------------------------------------------------------------------------

/**
 * A saved session, complete: `restoreUIControls` refuses a payload that does
 * not name every control currently in the sidebar, so a partial one would fail
 * for the wrong reason. Antialiasing is a device capability, so a session
 * never carries it.
 */
function savedSession() {
  return {
    'hp-lod-enabled': { type: 'checkbox', checked: false },
    'hp-frustum-culling': { type: 'checkbox', checked: false },
    'hp-shader-quality': { type: 'select', value: 'full' },
    'hp-lod-force': { type: 'range', value: '-1' },
  };
}

test('a session is restored without touching the antialiasing preference', () => {
  // A restore must not dispatch `change`: the owner would persist it, and a
  // session would become the last writer of a device preference. Every sample
  // publishes an advertised default state, so turning antialiasing off and
  // reloading would re-apply the saved value and store it - the setting could
  // never stay off.
  for (const chosen of ['on', 'off']) {
    const storage = makeStorage();
    const restoreDocument = installDocument(storage);
    try {
      storage.setItem(ANTIALIAS_STORAGE_KEY, chosen);
      const { dom } = bootstrap({ storage });
      const serializer = createUiControlSerializer({ sidebar: makeSidebar(dom) });

      serializer.restoreUIControls(savedSession());

      assert.equal(
        dom.hpAntialiasCheckbox.checked,
        chosen === 'on',
        'the box must keep showing what this machine actually draws with'
      );
      assert.equal(
        storage.getItem(ANTIALIAS_STORAGE_KEY),
        chosen,
        'a session must not overwrite the preference this machine chose'
      );
      assert.equal(dom.hpAntialiasStatus.textContent, '');
    } finally {
      restoreDocument();
    }
  }
});

test('the control is never captured into a session', t => {
  // A device capability describes the machine that draws, not the view: the
  // session does not carry it, so no session can carry it to another machine.
  const storage = makeStorage();
  t.after(installDocument(storage));

  storage.setItem(ANTIALIAS_STORAGE_KEY, 'on');
  const { dom } = bootstrap({ storage });
  dom.hpAntialiasCheckbox.checked = false;

  const serializer = createUiControlSerializer({ sidebar: makeSidebar(dom) });
  const captured = serializer.collectUIControls();

  assert.equal(Object.hasOwn(captured, 'hp-antialias'), false);
  assert.deepEqual(captured, savedSession());
});

test('a session that names the antialiasing control is refused', t => {
  // It is not a session control, exactly like a control that does not exist.
  const storage = makeStorage();
  t.after(installDocument(storage));

  const { dom } = bootstrap({ storage });
  const serializer = createUiControlSerializer({ sidebar: makeSidebar(dom) });

  assert.throws(
    () => serializer.restoreUIControls({
      ...savedSession(),
      'hp-antialias': { type: 'checkbox', checked: false },
    }),
    /hp-antialias.*does not exist/
  );
  assert.equal(storage.getItem(ANTIALIAS_STORAGE_KEY), null);
});

test('a restore does not depend on storage it never writes', t => {
  // A restore writes no device preference, so an unwritable storage is not a
  // reason a session cannot be restored.
  const storage = makeStorage();
  t.after(installDocument(storage));

  const { dom } = bootstrap({ storage });
  const serializer = createUiControlSerializer({ sidebar: makeSidebar(dom) });
  storage.failWrites = new Error('Storage is full.');

  assert.doesNotThrow(() => serializer.restoreUIControls(savedSession()));
  assert.equal(dom.hpAntialiasCheckbox.checked, true);
});

// ---------------------------------------------------------------------------
// The control is not offered before its listener exists
// ---------------------------------------------------------------------------

test('the antialiasing control is deferred like its neighbours', () => {
  // A click before its listener attaches would be undone by the seed.
  assert.ok(DEFERRED_CONTROL_IDS.includes('hp-antialias'));
});



test('the tip states the automatic rule the code applies', () => {
  // The two limits the automatic choice turns over at, as the person reads them.
  const tip = INFO_TIPS.antialiasing.body.join(' ');
  for (const limit of [AUTOMATIC_ANTIALIAS_CELL_LIMIT, AUTOMATIC_ANTIALIAS_CELL_LIMIT_FLAT]) {
    assert.ok(tip.includes(limit.toLocaleString('en-US')), `the tip names ${limit}`);
  }
});

test('a discarded preference is reported without breaking the controls', t => {
  const storage = makeStorage({ [ANTIALIAS_STORAGE_KEY]: 'true' });
  t.after(installDocument(storage));
  const notices = recordNotices();
  const { dom } = bootstrap({ storage });
  const warnings = notices.filter(([method]) => method === 'warning').map(([, message, options]) => [message, options]);

  assert.equal(warnings.length, 1);
  assert.match(warnings[0][0], /"true" was not recognized/);
  assert.equal(warnings[0][1].category, 'rendering');
  assert.equal(
    dom.hpAntialiasCheckbox.checked,
    true,
    'the discarded value must leave the dataset deciding'
  );
});

test('a reporter that throws cannot stop the controls initializing', t => {
  // Discarding rather than throwing exists so a bad stored value cannot break a
  // load. A report that throws would undo exactly that.
  const storage = makeStorage({ [ANTIALIAS_STORAGE_KEY]: 'true' });
  t.after(installDocument(storage));
  recordNotices({ warning: () => { throw new Error('synthetic notification failure'); } });
  assert.doesNotThrow(() => bootstrap({ storage }));
});

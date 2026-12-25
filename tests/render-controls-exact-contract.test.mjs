import assert from 'node:assert/strict';
import test from 'node:test';

import { getNotificationCenter } from '../assets/js/app/notification-center.js';
import { takeViewsWhole, viewsChangesBegun, viewsSteady } from '../assets/js/app/state/managers/views-change.js';
import { initRenderControls } from '../assets/js/app/ui/modules/render-controls.js';
import {
  SmokeDensityBuildError,
} from '../assets/js/rendering/smoke-cloud/smoke-density-contract.js';
import { FOLLOWS_DIMENSION } from '../assets/js/rendering/opening-depth-cues.js';
import { POINT_SPRITE_MAX_PX } from '../assets/js/rendering/point-sprite.js';
import { inkViewerMethods, renderControlsDom, renderControlsState } from './helpers/render-controls-harness.mjs';
import { staysPending } from './helpers/settles.mjs';
import {
  MAXIMUM_POINT_SIZE,
  MINIMUM_POINT_SIZE,
  POINT_SIZE_SLIDER_MINIMUM,
  formatPointSize,
  sliderPositionToPointSize,
} from '../assets/js/rendering/point-size-scale.js';

class FakeElement {
  constructor({
    value = '',
    min = '',
    max = '',
    step = '',
    checked = null,
    hidden = false,
    dataset = {},
  } = {}) {
    this.value = value;
    this.dataset = { ...dataset };
    // The markup's own value, as `HTMLInputElement.defaultValue` reflects it.
    this.defaultValue = value;
    this.hidden = hidden;
    this.min = min;
    this.max = max;
    this.step = step;
    if (checked !== null) this.checked = checked;
    this.textContent = '';
    this.style = {};
    this.listeners = new Map();
    this.classList = {
      toggles: [],
      toggle: (name, force) => {
        this.classList.toggles.push([name, force]);
      },
    };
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
        { once: true },
      );
    }
  }

  removeEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? [];
    this.listeners.set(
      type,
      listeners.filter(candidate => candidate !== listener),
    );
  }

  // A person's event is trusted (`isTrusted`); one a module dispatches is not.
  dispatch(type, { isTrusted = true } = {}) {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      listener({ target: this, isTrusted });
    }
  }

  // Publishing a control value by dispatching the control's own event is the
  // ownership rule the session serializer follows, so the fake has to model it.
  dispatchEvent(event) {
    this.dispatch(event.type, { isTrusted: false });
    return true;
  }
}

/** A measured frame time as the viewer reports it: bounds, exact for a number. */
function boundsOf(milliseconds) {
  return typeof milliseconds === 'number' ? { lo: milliseconds, hi: milliseconds } : milliseconds;
}

function makeDom() {
  return renderControlsDom(spec => new FakeElement(spec));
}

function makeViewer({
  hasSnapshots = false,
  antialiasingAvailable = true,
  smokeSupport = { supported: true, reason: null, message: null, detail: null },
} = {}) {
  const calls = [];
  let antialiasing = false;
  const viewer = {
    calls,
    setBackground(value) {
      calls.push(['setBackground', value]);
    },
    setRenderMode(value) {
      calls.push(['setRenderMode', value]);
    },
    setPointSize(value) {
      calls.push(['setPointSize', value]);
    },
    setLightingStrength(value) {
      calls.push(['setLightingStrength', value]);
    },
    setFogDensity(value) {
      calls.push(['setFogDensity', value]);
    },
    setSizeAttenuation(value) {
      calls.push(['setSizeAttenuation', value]);
    },
    setSmokeParams(value) {
      calls.push(['setSmokeParams', value]);
    },
    setCloudResolutionScale(value) {
      calls.push(['setCloudResolutionScale', value]);
    },
    setNoiseTextureResolution(value) {
      calls.push(['setNoiseTextureResolution', value]);
    },
    getSmokeSupport() {
      calls.push(['getSmokeSupport']);
      return smokeSupport;
    },
    setShaderQuality(value) {
      calls.push(['setShaderQuality', value]);
    },
    ...inkViewerMethods(calls),
    setAdaptiveLOD(value) {
      calls.push(['setAdaptiveLOD', value]);
      viewer.emitPerformanceSettings();
    },
    lodLevelCount: 18,
    getLODLevelCount() {
      return viewer.lodLevelCount;
    },
    setForceLOD(value) {
      calls.push(['setForceLOD', value]);
    },
    setFrustumCulling(value) {
      calls.push(['setFrustumCulling', value]);
      viewer.emitPerformanceSettings();
    },
    /** The opening measured now, as the viewer numbers each one it arms. */
    opening: 1,
    settingsListeners: new Set(),
    onPerformanceSettingsChanged(listener) {
      viewer.settingsListeners.add(listener);
      return () => viewer.settingsListeners.delete(listener);
    },
    emitPerformanceSettings() {
      for (const listener of [...viewer.settingsListeners]) listener({ opening: viewer.opening });
    },
    frameCostListeners: new Set(),
    onFullDetailFrameCost(listener) {
      viewer.frameCostListeners.add(listener);
      return () => viewer.frameCostListeners.delete(listener);
    },
    measureFullDetailFrameCost() {
      calls.push(['measureFullDetailFrameCost']);
      viewer.reportMeasuring();
    },
    verifyFullDetailFrameCost() {
      calls.push(['verifyFullDetailFrameCost']);
    },
    /**
     * As the viewer does when it starts a measurement (a dataset published,
     * cells grown, another representation, a restored context, a framing):
     * a new opening, said before it is measured.
     */
    reportMeasuring() {
      viewer.opening += 1;
      for (const listener of [...viewer.frameCostListeners]) {
        listener({ kind: 'measuring', opening: viewer.opening });
      }
    },
    /**
     * As the viewer does once a full-detail frame is measured too slow
     * (`cullable`: a cell of the frames measured may lie outside its view).
     */
    reportFullDetailFrameCost(milliseconds, { cullable = true } = {}) {
      const frame = boundsOf(milliseconds);
      for (const listener of [...viewer.frameCostListeners]) {
        listener({ kind: 'too-slow', opening: viewer.opening, frame, budgetMilliseconds: 1000 / 30, cullable });
      }
    },
    /** As the viewer does when nothing the page could turn on draws fewer cells. */
    reportNothingFewer() {
      for (const listener of [...viewer.frameCostListeners]) {
        listener({ kind: 'nothing-fewer', opening: viewer.opening });
      }
    },
    /** As the viewer does once the frames drawn with the choice are measured (`kind` 'known': were, before). */
    reportVerified(verdict, milliseconds, fullMilliseconds, { kind = 'verified', hopeless = false, tried = true } = {}) {
      if (kind === 'known') viewer.opening += 1;
      for (const listener of [...viewer.frameCostListeners]) {
        listener({
          kind, opening: viewer.opening, verdict, frame: boundsOf(milliseconds), fullFrame: boundsOf(fullMilliseconds),
          budgetMilliseconds: 1000 / 30, cullable: true, hopeless, tried,
        });
      }
    },
    presentedListeners: new Set(),
    onPresentedViewStateChanged(listener) {
      viewer.presentedListeners.add(listener);
      return () => viewer.presentedListeners.delete(listener);
    },
    emitPresented(reason) {
      for (const listener of [...viewer.presentedListeners]) listener({ generation: 1, reason, viewId: 'live' });
    },
    hasSnapshots() {
      calls.push(['hasSnapshots']);
      return hasSnapshots;
    },
    graphicsResetListeners: new Set(),
    onGraphicsReset(listener) {
      viewer.graphicsResetListeners.add(listener);
      return () => viewer.graphicsResetListeners.delete(listener);
    },
    // How far the smoke's noise is made: null when made, as the viewer says.
    smokeNoisePreparation: null,
    getSmokeNoisePreparation() {
      return viewer.smokeNoisePreparation;
    },
    // Resolves as the noise being made ends; null when none is.
    smokeNoiseMade: null,
    prepareSmokeNoise() {
      return viewer.smokeNoiseMade;
    },
    setAntialiasing(value) {
      calls.push(['setAntialiasing', value]);
      antialiasing = value;
      return value;
    },
    getAntialiasing() {
      return antialiasing;
    },
    isAntialiasingAvailable() {
      return antialiasingAvailable;
    },
  };
  return viewer;
}

function installDocument(background = 'grid', storage = null) {
  const priorDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const priorStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    writable: true,
    value: {
      documentElement: {
        dataset: {
          theme: 'light',
          viewerBackground: background,
        },
      },
    },
  });
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: storage ?? {
      getItem() {
        return null;
      },
      setItem() {
      },
      removeItem() {
      },
    },
  });
  return () => {
    if (priorDocument === undefined) delete globalThis.document;
    else Object.defineProperty(globalThis, 'document', priorDocument);
    if (priorStorage === undefined) delete globalThis.localStorage;
    else Object.defineProperty(globalThis, 'localStorage', priorStorage);
  };
}

function makeOptions(viewerOptions, rebuild = null) {
  const viewer = makeViewer(viewerOptions);
  const dom = makeDom();
  const smokeCalls = [];
  const smoke = {
    rebuildSmokeDensity(gridSize) {
      smokeCalls.push(gridSize);
      if (rebuild !== null) return rebuild(gridSize);
    },
  };
  return { viewer, dom, smoke, state: renderControlsState(), smokeCalls };
}

test('render controls reject obsolete or open initialization options before mutation', t => {
  const restore = installDocument();
  t.after(restore);
  const { viewer, dom, smoke, state } = makeOptions();

  assert.throws(
    () => initRenderControls({
      viewer,
      dom,
      smoke,
      legacyMode: true,
    }),
    { code: 'record-keys' },
  );
  assert.deepEqual(viewer.calls, []);
});

test('render controls preflight every range before any viewer mutation', t => {
  const restore = installDocument();
  t.after(restore);
  const { viewer, dom, smoke, state } = makeOptions();
  dom.smokeDirectLightInput.value = '12px';

  assert.throws(
    () => initRenderControls({ viewer, dom, smoke, state }),
    { code: 'number-input-decimal' },
  );
  assert.deepEqual(viewer.calls, []);
});

test('render controls require the validated bootstrap background exactly', t => {
  const restore = installDocument('sepia');
  t.after(restore);
  const { viewer, dom, smoke, state } = makeOptions();

  assert.throws(
    () => initRenderControls({ viewer, dom, smoke, state }),
    { code: 'viewer-background' },
  );
  assert.deepEqual(viewer.calls, []);
});

test('render controls reject unknown initial render mode instead of choosing points', t => {
  const restore = installDocument();
  t.after(restore);
  const { viewer, dom, smoke, state } = makeOptions();
  dom.renderModeSelect.value = 'legacy-points';

  assert.throws(
    () => initRenderControls({ viewer, dom, smoke, state }),
    { code: 'render-mode' },
  );
  assert.deepEqual(viewer.calls, []);
});

test('range event failures propagate without publishing substituted values', t => {
  const restore = installDocument();
  t.after(restore);
  const { viewer, dom, smoke, state } = makeOptions();
  initRenderControls({ viewer, dom, smoke, state });
  const callsBefore = viewer.calls.length;

  dom.fogInput.value = '101';
  assert.throws(
    () => dom.fogInput.dispatch('input'),
    { code: 'number-input-outside' },
  );
  assert.equal(viewer.calls.length, callsBefore);
});

test('a background the browser does not keep is still chosen for this page', t => {
  // A full or refusing store (or none: site data blocked) keeps nothing for
  // the next visit; the pick is made all the same (a refused pick would leave
  // the background unchangeable there).
  const storageFailure = new Error('browser storage write error');
  const restore = installDocument('grid', {
    getItem() {
      return null;
    },
    setItem() {
      throw storageFailure;
    },
    removeItem() {
    },
  });
  t.after(restore);
  const { viewer, dom, smoke, state } = makeOptions();
  initRenderControls({ viewer, dom, smoke, state });
  const callsBefore = viewer.calls.length;

  dom.backgroundSelect.value = 'black';
  dom.backgroundSelect.dispatch('change');
  assert.equal(dom.backgroundSelect.value, 'black');
  assert.equal(globalThis.document.documentElement.dataset.viewerBackground, 'black');
  assert.ok(viewer.calls.length > callsBefore);
});

test('public point-size conversion rejects out-of-contract values', t => {
  const restore = installDocument();
  t.after(restore);
  const { viewer, dom, smoke, state } = makeOptions();
  const controls = initRenderControls({ viewer, dom, smoke, state });

  assert.throws(
    () => controls.pointSizeToSlider(0),
    { code: 'point-size-range' },
  );
  assert.throws(
    () => controls.pointSizeToSlider(Number.NaN),
    { code: 'point-size-number' },
  );

  // The slider's zero position is the curve's anchor, not its minimum: every
  // position that was ever stored still means exactly the size it meant, and
  // the reach below 0.25 is added under it rather than folded into it.
  assert.equal(controls.pointSizeToSlider(0.25), 0);
  // The top is the largest sprite drawn: no travel past what can be drawn.
  assert.equal(MAXIMUM_POINT_SIZE, POINT_SPRITE_MAX_PX);
  assert.equal(controls.pointSizeToSlider(POINT_SPRITE_MAX_PX), 100);
  assert.equal(formatPointSize(sliderPositionToPointSize(100)), '160.0');
  assert.ok(sliderPositionToPointSize(99.5) < POINT_SPRITE_MAX_PX, 'the step below the top draws less than the cap');
  for (const position of [-24, -12, 0, 16.5, 50, 100]) {
    assert.ok(
      Math.abs(
        controls.pointSizeToSlider(sliderPositionToPointSize(position))
        - position,
      ) < 1e-9,
      `slider position ${position} must survive a round trip`,
    );
  }
  assert.ok(MINIMUM_POINT_SIZE < 0.0531 && MINIMUM_POINT_SIZE > 0.0529);
  assert.equal(formatPointSize(MINIMUM_POINT_SIZE), '0.053');
  assert.equal(
    Number(sliderPositionToPointSize(17).toFixed(4)),
    0.7499,
  );
});

test('a dataset opens at the point size its cell count wants', t => {
  const restore = installDocument();
  t.after(restore);
  const { viewer, dom, smoke, state } = makeOptions();
  const controls = initRenderControls({ viewer, dom, smoke, state });

  // The cells' discs, summed, cover the data's square once: a point of size p
  // is p/100 world units wide, the positions' square is 2 by 2. Four times the
  // cells is half the dot, so one constant cannot serve a 3,696-cell
  // trajectory and an 18-million-cell atlas at once.
  const sizeFor = cellCount => sliderPositionToPointSize(
    controls.pointSizeSliderPositionForCellCount(cellCount),
  );
  const coverage = cellCount => (cellCount * (Math.PI / 4) * (sizeFor(cellCount) / 100) ** 2) / 4;
  for (const cellCount of [1_000, 3_696, 7_405, 100_000, 400_000, 5_000_000]) {
    // Within half a slider step (a size factor of 640^0.005).
    assert.ok(
      Math.abs(coverage(cellCount) - 1) < 0.035,
      `${cellCount} cells cover the data's square ${coverage(cellCount).toFixed(3)} times`,
    );
  }
  assert.ok(sizeFor(18_142_044) < 0.15, `${sizeFor(18_142_044)} is not small enough for 18.1M cells`);
  // A toy dataset is bounded: 120 cells would ask for 20.6.
  assert.ok(sizeFor(120) <= 8, `${sizeFor(120)} is above the automatic ceiling for 120 cells`);
  for (const cellCount of [1, 1_000, 10_000, 1_000_000, 500_000_000]) {
    const position = controls.pointSizeSliderPositionForCellCount(cellCount);
    assert.ok(position >= POINT_SIZE_SLIDER_MINIMUM && position <= 100);
    assert.equal(
      Math.abs(position % 0.5),
      0,
      `${position} is off the slider step`,
    );
  }
  assert.throws(
    () => controls.pointSizeSliderPositionForCellCount(0),
    { code: 'cell-count' },
  );

  viewer.calls.length = 0;
  const published = controls.applyAutomaticPointSize(18_142_044);
  const publishedPosition = Number(dom.pointSizeInput.value);
  assert.equal(
    Math.abs(publishedPosition % 0.5),
    0,
    'the published position must survive the next exact range read',
  );
  assert.equal(published, sliderPositionToPointSize(publishedPosition));
  assert.ok(published < 0.15, `${published} is not small enough for 18.1M cells`);
  assert.deepEqual(
    viewer.calls.filter(([method]) => method === 'setPointSize'),
    [['setPointSize', published]],
  );
  assert.equal(dom.pointSizeDisplay.textContent, formatPointSize(published));

  // The size the page gave is no choice: the setting stays `automatic`. A
  // position a person moves the slider to is one, at any end of its range,
  // until `automatic` is restored: then the size of the cells open now.
  const preference = () => dom.pointSizeInput.dataset.sessionPreference;
  const restorePreference = value => {
    dom.pointSizeInput.dataset.sessionPreference = value;
    dom.pointSizeInput.dispatch('session-preference', { isTrusted: false });
  };
  assert.ok(publishedPosition < 0, 'a dataset of millions opens below zero');
  assert.equal(preference(), 'automatic');
  for (const position of [String(POINT_SIZE_SLIDER_MINIMUM), '-12', '16.5', '100']) {
    dom.pointSizeInput.value = position;
    dom.pointSizeInput.dispatch('input');
    assert.equal(preference(), position);
    assert.equal(controls.getPointSizePreference(), position);
  }
  restorePreference('automatic');
  assert.equal(preference(), 'automatic');
  assert.equal(dom.pointSizeInput.value, String(publishedPosition));
  restorePreference('7');
  assert.equal(dom.pointSizeInput.value, '7');
  assert.deepEqual(viewer.calls.at(-1), ['setPointSize', sliderPositionToPointSize(7)]);
  // Another dataset opens with none chosen, at its own size.
  controls.applyAutomaticPointSize(3_696);
  assert.equal(preference(), 'automatic');
  assert.notEqual(dom.pointSizeInput.value, '7');

  // While a view shows a tissue whose spots have a width, they are drawn so
  // wide, to the slider's step; a chosen size stays, and holds until it is let go.
  const counted = dom.pointSizeInput.value;
  const drawn = () => viewer.calls.filter(([method]) => method === 'setPointSize').at(-1)[1] / 100;
  state.spotWidth = 0.0193;
  state.emit('tissue:changed');
  assert.equal(preference(), 'automatic');
  assert.ok(Math.abs(drawn() / 0.0193 - 1) < 0.02, `${drawn()}`);
  restorePreference('7');
  state.spotWidth = 0.04;
  state.emit('view:representation-changed');
  assert.equal(dom.pointSizeInput.value, '7');
  restorePreference('automatic');
  assert.ok(Math.abs(drawn() / 0.04 - 1) < 0.02, `${drawn()}`);
  state.spotWidth = null;
  state.emit('view:removed');
  assert.equal(dom.pointSizeInput.value, counted);
  state.spotWidth = 50;
  state.emit('tissue:changed');
  assert.equal(dom.pointSizeInput.value, '100', 'no wider than the slider reaches');
});

/** The two depth cues that follow a view's dimension until someone sets them: the slider in 3-D, and what drives it. */
const DEPTH_CUES = Object.freeze([
  { name: 'lighting', input: 'lightingInput', display: 'lightingDisplay', method: 'setLightingStrength', get: 'getLightingPreference', in3d: '60' },
  { name: 'fog', input: 'fogInput', display: 'fogDisplay', method: 'setFogDensity', get: 'getFogPreference', in3d: '50' },
]);

for (const cue of DEPTH_CUES) {
  test(`until a ${cue.name} is set each view has the one its dimension opens with, and the slider shows the view worked in`, t => {
    const restore = installDocument();
    t.after(restore);
    const { viewer, dom, smoke, state } = makeOptions();
    const controls = initRenderControls({ viewer, dom, smoke, state });
    const calls = () => viewer.calls.filter(([method]) => method === cue.method).map(([, value]) => value);
    const preference = () => dom[cue.input].dataset.sessionPreference;
    const shown = () => [dom[cue.input].value, dom[cue.display].textContent];
    assert.deepEqual(calls(), [null], 'the viewer draws each view as its dimension opens');
    assert.equal(preference(), FOLLOWS_DIMENSION);

    // A dataset opens so whatever the one before was given.
    dom[cue.input].value = '35';
    dom[cue.input].dispatch('input');
    assert.equal(preference(), '35');
    for (const [dimension, slider] of [[2, '0'], [3, cue.in3d], [1, '0'], [null, '0'], [3, cue.in3d]]) {
      viewer.calls.length = 0;
      assert.equal(controls.applyDatasetDepthCues(dimension)[cue.name], Number(slider) / 100);
      assert.deepEqual(shown(), [slider, slider], `a dataset opened in ${dimension ?? 'no'} dimension`);
      assert.deepEqual(calls(), [null]);
      assert.equal(preference(), FOLLOWS_DIMENSION);
    }
    assert.throws(() => controls.applyDatasetDepthCues(4), RangeError);

    // The view switched, or another taken up: the slider follows, and nothing
    // is set, so the switch stays the one step it is.
    viewer.calls.length = 0;
    for (const [dimension, slider] of [[2, '0'], [3, cue.in3d], [1, '0'], [3, cue.in3d]]) {
      assert.equal(controls.applyViewDimension(dimension)[cue.name], Number(slider) / 100);
      assert.deepEqual(shown(), [slider, slider], `the view worked in went to ${dimension}-D`);
      assert.equal(preference(), FOLLOWS_DIMENSION);
    }
    assert.deepEqual(calls(), []);

    // Set, even to what the view opened with, it is the person's in every view.
    dom[cue.input].dispatch('input');
    assert.equal(preference(), cue.in3d);
    assert.deepEqual(calls(), [Number(cue.in3d) / 100]);
    controls.applyViewDimension(2);
    assert.deepEqual(shown(), [cue.in3d, cue.in3d]);
    assert.equal(preference(), cue.in3d);
    assert.deepEqual(calls(), [Number(cue.in3d) / 100]);
  });

  test(`a restored ${cue.name} preference is drawn as it means now, and one the viewer refuses changes nothing`, t => {
    const restore = installDocument();
    t.after(restore);
    const { viewer, dom, smoke, state } = makeOptions();
    const controls = initRenderControls({ viewer, dom, smoke, state });
    controls.applyDatasetDepthCues(3);
    // A restore (undo, a session, `setting.set`) as `ui-controls.js` does it.
    const restorePreference = value => {
      dom[cue.input].dataset.sessionPreference = value;
      dom[cue.input].dispatchEvent({ type: 'session-preference' });
    };

    restorePreference('45');
    assert.equal(controls[cue.get](), '45');
    assert.equal(dom[cue.display].textContent, '45');
    assert.deepEqual(viewer.calls.at(-1), [cue.method, 0.45]);

    // Undone in a view switched since: its own dimension's.
    controls.applyViewDimension(2);
    assert.equal(dom[cue.input].value, '45');
    restorePreference(FOLLOWS_DIMENSION);
    assert.deepEqual(viewer.calls.at(-1), [cue.method, null]);
    assert.equal(dom[cue.input].value, '0');

    const set = viewer[cue.method];
    const refusal = new Error(`The viewer refuses the ${cue.name}.`);
    viewer[cue.method] = () => { throw refusal; };
    assert.throws(() => restorePreference('70'), error => error === refusal);
    viewer[cue.method] = set;
    assert.equal(controls[cue.get](), FOLLOWS_DIMENSION);
    assert.equal(dom[cue.input].dataset.sessionPreference, FOLLOWS_DIMENSION);
    assert.equal(dom[cue.input].value, '0');
    assert.throws(() => restorePreference('101'), RangeError);
    assert.equal(dom[cue.input].value, '0');
  });
}

test('level of detail and culling turn on when a full-detail frame is measured too slow; a person\'s choice stands; the next dataset is measured afresh', t => {
  const restore = installDocument();
  t.after(restore);
  const { viewer, dom, smoke, state } = makeOptions();
  const controls = initRenderControls({ viewer, dom, smoke, state });
  const toggles = () => viewer.calls.filter(([method]) => method === 'setAdaptiveLOD' || method === 'setFrustumCulling');

  viewer.calls.length = 0;
  viewer.reportFullDetailFrameCost(120);
  assert.deepEqual(toggles(), [['setAdaptiveLOD', true], ['setFrustumCulling', true]]);
  assert.equal(dom.hpLodEnabledCheckbox.checked, true);
  assert.equal(dom.hpFrustumCullingCheckbox.checked, true);
  // Kept only once its frames are measured faster.
  assert.deepEqual(viewer.calls.at(-1), ['verifyFullDetailFrameCost']);
  assert.match(dom.hpPerformanceStatus.textContent, /120 ms here; measuring level of detail and frustum culling/);
  viewer.reportVerified('faster', 40, 120);
  assert.equal(dom.hpLodEnabledCheckbox.checked, true);
  assert.match(dom.hpPerformanceStatus.textContent, /120 ms.*33 ms.*40 ms with level of detail and frustum culling/);

  // The next dataset: back off before it is measured, and fast enough stays off.
  viewer.calls.length = 0;
  viewer.reportMeasuring();
  assert.deepEqual(toggles(), [['setAdaptiveLOD', false], ['setFrustumCulling', false]]);
  assert.equal(dom.hpPerformanceStatus.textContent, '');

  // A person turns level of detail on, then off: their choice stands.
  dom.hpLodEnabledCheckbox.checked = true;
  dom.hpLodEnabledCheckbox.dispatch('change');
  dom.hpLodEnabledCheckbox.checked = false;
  dom.hpLodEnabledCheckbox.dispatch('change');
  viewer.calls.length = 0;
  viewer.reportFullDetailFrameCost(400);
  assert.deepEqual(toggles(), []);
  assert.equal(dom.hpLodEnabledCheckbox.checked, false);
  viewer.reportMeasuring();
  assert.deepEqual(toggles(), []);
  controls.destroy();
  assert.equal(viewer.frameCostListeners.size, 0);
});

test('what the page turned on is recorded as automatic; a choice is recorded, and automatic again measures afresh', t => {
  const restore = installDocument();
  t.after(restore);
  const { viewer, dom, smoke, state } = makeOptions();
  const controls = initRenderControls({ viewer, dom, smoke, state });
  const [levels, culling, force] = [dom.hpLodEnabledCheckbox, dom.hpFrustumCullingCheckbox, dom.hpLodForceInput];
  const recorded = () => [levels.dataset.sessionPreference, culling.dataset.sessionPreference];
  const shown = () => [levels.checked, culling.checked];
  const measured = () => viewer.calls.filter(([method]) => method === 'measureFullDetailFrameCost').length;
  const restorePreference = (box, value) => {
    box.dataset.sessionPreference = value;
    box.dispatch('session-preference', { isTrusted: false });
  };
  const turnOn = () => {
    viewer.reportMeasuring();
    viewer.reportFullDetailFrameCost(120);
    viewer.reportVerified('faster', 40, 120);
  };
  turnOn();
  assert.deepEqual(shown(), [true, true]);
  assert.deepEqual(recorded(), ['automatic', 'automatic']);

  // Restored on where the page had it on: chosen now, and no measurement undoes it.
  restorePreference(levels, 'on');
  viewer.reportMeasuring();
  assert.deepEqual(shown(), [true, true]);
  assert.deepEqual(recorded(), ['on', 'automatic']);

  // Restored off, then to automatic: measured only once neither is chosen, from every cell.
  restorePreference(levels, 'off');
  restorePreference(culling, 'off');
  assert.deepEqual(shown(), [false, false]);
  viewer.calls.length = 0;
  restorePreference(culling, 'automatic');
  assert.equal(measured(), 0);
  restorePreference(levels, 'automatic');
  assert.equal(measured(), 1);
  turnOn();
  assert.deepEqual(shown(), [true, true]);
  assert.deepEqual(recorded(), ['automatic', 'automatic']);

  // A box changed by hand is chosen; the other, as the page has it, is not.
  culling.checked = false;
  culling.dispatch('change');
  assert.deepEqual(recorded(), ['automatic', 'off']);
  restorePreference(culling, 'automatic');
  turnOn();

  // A level forced is a choice of the levels it is one of.
  viewer.lodLevelCount = 9;
  force.max = '8';
  force.value = '3';
  force.dispatch('input');
  assert.deepEqual(recorded(), ['on', 'automatic']);

  // Refused by the viewer: the preference before stands.
  const accept = viewer.setFrustumCulling;
  const originalError = console.error;
  console.error = () => {};
  viewer.setFrustumCulling = () => { throw new Error('refused'); };
  restorePreference(culling, 'off');
  viewer.setFrustumCulling = accept;
  console.error = originalError;
  assert.deepEqual(recorded(), ['on', 'automatic']);
  assert.equal(culling.checked, true);
  controls.destroy();
});

test('an automatic choice measured no faster is turned off again, and the next framing is measured afresh', t => {
  const restore = installDocument();
  t.after(restore);
  const { viewer, dom, smoke, state } = makeOptions();
  const controls = initRenderControls({ viewer, dom, smoke, state });
  const toggles = () => viewer.calls.filter(([method]) => method === 'setAdaptiveLOD' || method === 'setFrustumCulling');
  // A 2D view at full framing: level of detail stays at every cell and
  // culling only costs (721 ms against 438 ms).
  viewer.calls.length = 0;
  viewer.reportFullDetailFrameCost(438);
  viewer.reportVerified('not-faster', 721, 438);
  assert.deepEqual(toggles(), [
    ['setAdaptiveLOD', true], ['setFrustumCulling', true],
    ['setAdaptiveLOD', false], ['setFrustumCulling', false],
  ]);
  assert.equal(dom.hpLodEnabledCheckbox.checked, false);
  assert.equal(dom.hpFrustumCullingCheckbox.checked, false);
  assert.equal(dom.hpPerformanceStatus.textContent, 'Every cell drawn: level of detail and frustum culling measured 721 ms a frame against 438 ms without, no faster here. Measured again when the view moves.');
  // Nothing more to undo at the next opening.
  viewer.calls.length = 0;
  // A style change is no new framing; a camera that moved and settled is.
  viewer.emitPresented('style');
  assert.deepEqual(viewer.calls, []);
  viewer.emitPresented('camera-settled');
  assert.deepEqual(viewer.calls, [['measureFullDetailFrameCost']]);
  assert.equal(viewer.presentedListeners.size, 0, 'one re-measurement a framing');
  // Zoomed in, culling gains: kept.
  viewer.calls.length = 0;
  viewer.reportFullDetailFrameCost(300);
  viewer.reportVerified('faster', 90, 300);
  assert.deepEqual(toggles(), [['setAdaptiveLOD', true], ['setFrustumCulling', true]]);
  assert.equal(dom.hpFrustumCullingCheckbox.checked, true);

  // Another embedding of the same cells, measured before: its answer applies
  // at once, with nothing turned off and on again to measure it.
  viewer.calls.length = 0;
  viewer.reportVerified('faster', 90, 300, { kind: 'known' });
  assert.deepEqual(viewer.calls, [], 'on where it was on');
  // One where every cell is drawn, and no framing could change that.
  viewer.reportVerified('too-little', 96, 105, { kind: 'known', hopeless: true });
  assert.deepEqual(viewer.calls, [['setAdaptiveLOD', false], ['setFrustumCulling', false]]);
  assert.equal(dom.hpPerformanceStatus.textContent, 'Every cell drawn: level of detail and frustum culling measured 96 ms a frame against 105 ms without, not enough faster to leave cells out.');
  // Other cells, in frames that take nearly as long whatever they draw: not tried, and said so.
  viewer.reportVerified('too-little', 52.4, 61, { kind: 'known', hopeless: true, tried: false });
  assert.equal(dom.hpPerformanceStatus.textContent, 'Every cell drawn: a frame takes 61 ms on this device, and at least 52 ms however few cells it draws.');
  // And back.
  viewer.calls.length = 0;
  viewer.reportVerified('faster', 90, 300, { kind: 'known' });
  assert.deepEqual(toggles(), [['setAdaptiveLOD', true], ['setFrustumCulling', true]]);
  assert.match(dom.hpPerformanceStatus.textContent, /^Turned on for this dataset: .*300 ms.*90 ms with level of detail and frustum culling/);
  controls.destroy();
  assert.equal(viewer.presentedListeners.size, 0);
});

test('a caller that sets level of detail or culling itself makes its opening\'s choice; the next opening is measured as any', t => {
  const restore = installDocument();
  t.after(restore);
  const { viewer, dom, smoke, state } = makeOptions();
  const controls = initRenderControls({ viewer, dom, smoke, state });
  const toggles = () => viewer.calls.filter(([method]) => method === 'setAdaptiveLOD' || method === 'setFrustumCulling');
  // Turned on by this page, then a caller (a benchmark configuration, a
  // test) sets culling while the choice is being verified: the verdict of
  // that opening changes nothing the caller set.
  viewer.reportFullDetailFrameCost(400);
  assert.equal(dom.hpFrustumCullingCheckbox.checked, true);
  viewer.setFrustumCulling(true);
  viewer.calls.length = 0;
  viewer.reportVerified('not-faster', 500, 400);
  assert.deepEqual(toggles(), []);
  assert.equal(dom.hpPerformanceStatus.textContent, '');
  // A caller's setting that equals the boxes' is a choice too: a report
  // later in the same opening turns nothing on.
  viewer.setAdaptiveLOD(false);
  viewer.calls.length = 0;
  viewer.reportFullDetailFrameCost(400);
  assert.deepEqual(toggles(), []);
  // The framing this page waited for is not measured.
  viewer.emitPresented('camera-settled');
  assert.deepEqual(viewer.calls.filter(([method]) => method === 'measureFullDetailFrameCost'), []);
  // The next opening: what this page turned on is turned off, and its
  // measurement decides again.
  viewer.calls.length = 0;
  viewer.reportMeasuring();
  assert.deepEqual(toggles(), [['setAdaptiveLOD', false], ['setFrustumCulling', false]]);
  viewer.calls.length = 0;
  viewer.reportFullDetailFrameCost(400);
  assert.deepEqual(toggles(), [['setAdaptiveLOD', true], ['setFrustumCulling', true]]);
  controls.destroy();
  assert.equal(viewer.settingsListeners.size, 0);
});

test('every new measurement re-verifies this page\'s own choice as at an opening (a restored context, another representation); a person\'s choice is left alone', t => {
  const restore = installDocument();
  t.after(restore);
  const { viewer, dom, smoke, state } = makeOptions();
  const controls = initRenderControls({ viewer, dom, smoke, state });
  const toggles = () => viewer.calls.filter(([method]) => method === 'setAdaptiveLOD' || method === 'setFrustumCulling');
  viewer.reportFullDetailFrameCost(120);
  viewer.reportVerified('faster', 40, 120);
  assert.equal(dom.hpFrustumCullingCheckbox.checked, true);
  // A restored context (or a representation) is measured afresh: the choice
  // goes off for the frames of every cell...
  viewer.calls.length = 0;
  viewer.reportMeasuring();
  assert.deepEqual(toggles(), [['setAdaptiveLOD', false], ['setFrustumCulling', false]]);
  assert.equal(dom.hpPerformanceStatus.textContent, '');
  // ...then on again and verified, not kept unverified.
  viewer.calls.length = 0;
  viewer.reportFullDetailFrameCost(130);
  assert.deepEqual(toggles(), [['setAdaptiveLOD', true], ['setFrustumCulling', true]]);
  assert.deepEqual(viewer.calls.at(-1), ['verifyFullDetailFrameCost']);
  // No faster on the new basis: off.
  viewer.reportVerified('not-faster', 128, 130);
  assert.equal(dom.hpLodEnabledCheckbox.checked, false);
  assert.equal(dom.hpFrustumCullingCheckbox.checked, false);
  // Nothing of this page's left on: the next measurement turns nothing off.
  viewer.calls.length = 0;
  viewer.reportMeasuring();
  assert.deepEqual(toggles(), []);
  // A person's choice is never undone by a measurement.
  dom.hpFrustumCullingCheckbox.checked = true;
  dom.hpFrustumCullingCheckbox.dispatch('change');
  viewer.calls.length = 0;
  viewer.reportMeasuring();
  viewer.reportFullDetailFrameCost(400);
  assert.deepEqual(toggles(), []);
  assert.equal(dom.hpFrustumCullingCheckbox.checked, true);
  controls.destroy();
});

test('below the ladder\'s first count a slow frame turns culling on, not level of detail (every level is every cell)', t => {
  const restore = installDocument();
  t.after(restore);
  const { viewer, dom, smoke, state } = makeOptions();
  const controls = initRenderControls({ viewer, dom, smoke, state });
  const toggles = () => viewer.calls.filter(([method]) => method === 'setAdaptiveLOD' || method === 'setFrustumCulling');
  viewer.lodLevelCount = 1;
  viewer.calls.length = 0;
  viewer.reportFullDetailFrameCost(120);
  assert.deepEqual(toggles(), [['setFrustumCulling', true]]);
  assert.equal(dom.hpLodEnabledCheckbox.checked, false);
  viewer.reportVerified('faster', 60, 120);
  assert.match(dom.hpPerformanceStatus.textContent, /^Turned on for this dataset: a frame of every cell took 120 ms/);
  // The cells grow past the ladder's first count and are measured again,
  // as at an opening: culling off for the frames of every cell, then both on
  // and verified; the next opening turns both back off.
  viewer.lodLevelCount = 9;
  viewer.calls.length = 0;
  viewer.reportMeasuring();
  assert.deepEqual(toggles(), [['setFrustumCulling', false]]);
  viewer.reportFullDetailFrameCost(90);
  assert.deepEqual(toggles(), [['setFrustumCulling', false], ['setAdaptiveLOD', true], ['setFrustumCulling', true]]);
  assert.deepEqual(viewer.calls.at(-1), ['verifyFullDetailFrameCost']);
  viewer.reportVerified('faster', 30, 90);
  viewer.calls.length = 0;
  viewer.reportMeasuring();
  assert.deepEqual(toggles(), [['setAdaptiveLOD', false], ['setFrustumCulling', false]]);
  controls.destroy();
});

test('a renderer setting the viewer refuses goes back to what the viewer holds, and the person is told why', t => {
  const restore = installDocument();
  t.after(restore);
  const { viewer, dom, smoke, state } = makeOptions();
  initRenderControls({ viewer, dom, smoke, state });
  const notificationCenter = getNotificationCenter();
  const originalError = notificationCenter.error;
  const errors = [];
  notificationCenter.error = (message, options) => { errors.push([message, options.title]); };
  const originalConsoleError = console.error;
  console.error = () => {};
  t.after(() => {
    notificationCenter.error = originalError;
    console.error = originalConsoleError;
  });
  const refuse = method => {
    const accept = viewer[method];
    viewer[method] = () => { throw new Error(`${method} refused`); };
    return () => { viewer[method] = accept; };
  };

  // Frustum culling refused: the checkbox shows what the viewer holds.
  const before = dom.hpFrustumCullingCheckbox.checked;
  let accept = refuse('setFrustumCulling');
  dom.hpFrustumCullingCheckbox.checked = !before;
  dom.hpFrustumCullingCheckbox.dispatch('change');
  accept();
  assert.equal(dom.hpFrustumCullingCheckbox.checked, before);

  // Level of detail on, then a forced level the viewer refuses: the level the viewer holds stays, and its readout.
  dom.hpLodEnabledCheckbox.checked = true;
  dom.hpLodEnabledCheckbox.dispatch('change');
  const heldLevel = dom.hpLodForceInput.value;
  const heldReadout = dom.hpLodForceDisplay.textContent;
  accept = refuse('setForceLOD');
  dom.hpLodForceInput.value = String(Number(heldLevel) + 1);
  dom.hpLodForceInput.dispatch('input');
  accept();
  assert.equal(dom.hpLodForceInput.value, heldLevel);
  assert.equal(dom.hpLodForceDisplay.textContent, heldReadout);

  // Turning level of detail off refused: on, with the forced level it had.
  accept = refuse('setAdaptiveLOD');
  dom.hpLodEnabledCheckbox.checked = false;
  dom.hpLodEnabledCheckbox.dispatch('change');
  accept();
  assert.equal(dom.hpLodEnabledCheckbox.checked, true);
  assert.equal(dom.hpLodForceInput.value, heldLevel);

  assert.deepEqual(errors.map(([message, title]) => [message.split(':')[0], title]), [
    ['Frustum culling was not changed', 'Renderer setting unavailable'],
    ['Forced LOD level was not changed', 'Renderer setting unavailable'],
    ['Adaptive LOD was not changed', 'Renderer setting unavailable'],
  ]);
});

test('smoke conflicts notify and roll back the selector while the public owner rejects', t => {
  const restore = installDocument();
  t.after(restore);
  const { viewer, dom, smoke, state, smokeCalls } = makeOptions({ hasSnapshots: true });
  const controls = initRenderControls({ viewer, dom, smoke, state });
  const notificationCenter = getNotificationCenter();
  const originalWarning = notificationCenter.warning;
  const warnings = [];
  notificationCenter.warning = (message, options) => {
    warnings.push([message, options]);
  };
  t.after(() => {
    notificationCenter.warning = originalWarning;
  });

  dom.renderModeSelect.value = 'smoke';
  dom.renderModeSelect.dispatch('change');
  assert.equal(dom.renderModeSelect.value, 'points');
  assert.deepEqual(smokeCalls, []);
  assert.equal(
    viewer.calls.filter(([method, value]) => method === 'setRenderMode' && value === 'smoke').length,
    0,
  );
  assert.deepEqual(warnings, [[
    'Volumetric smoke draws one view; remove the kept views first (Clear, beside Layout).',
    { category: 'rendering' },
  ]]);

  assert.throws(
    () => controls.applyRenderMode('smoke'),
    { code: 'smoke-with-snapshots' },
  );
});

test('choosing smoke on a device that cannot run it says why and stays in Points', t => {
  const restore = installDocument();
  t.after(restore);
  const support = Object.freeze({
    supported: false,
    reason: 'float-blend',
    message: "Volumetric smoke isn't available on this device: its graphics driver "
      + "can't blend high-precision color, which the smoke cloud needs to add up "
      + 'the cells. Points rendering works as usual.',
    detail: 'WebGL2 extension EXT_float_blend is unavailable.',
  });
  const { viewer, dom, smoke, state, smokeCalls } = makeOptions({ smokeSupport: support });
  const controls = initRenderControls({ viewer, dom, smoke, state });
  const notificationCenter = getNotificationCenter();
  const originalWarning = notificationCenter.warning;
  const originalError = notificationCenter.error;
  const warnings = [];
  const errors = [];
  notificationCenter.warning = (message, options) => warnings.push([message, options]);
  notificationCenter.error = (message, options) => errors.push([message, options]);
  const originalInfo = console.info;
  const consoleInfo = [];
  console.info = (...args) => consoleInfo.push(args.join(' '));
  t.after(() => {
    notificationCenter.warning = originalWarning;
    notificationCenter.error = originalError;
    console.info = originalInfo;
  });

  dom.renderModeSelect.value = 'smoke';
  dom.renderModeSelect.dispatch('change');
  assert.equal(dom.renderModeSelect.value, 'points');
  assert.deepEqual(smokeCalls, [], 'nothing is built');
  assert.equal(
    viewer.calls.filter(([method, value]) => method === 'setRenderMode' && value === 'smoke').length,
    0,
  );
  assert.deepEqual(warnings, [[
    support.message,
    { category: 'rendering', title: 'Volumetric smoke unavailable' },
  ]]);
  assert.deepEqual(errors, []);
  // The capability name is for the console, not the headline.
  assert.doesNotMatch(support.message, /EXT_|R32F|WebGL/);
  assert.match(consoleInfo.join('\n'), /EXT_float_blend/);

  // Programmatic publication (session restore, Jupyter) gets the same answer
  // instead of an exception.
  assert.equal(controls.applyRenderMode('smoke'), false);
  assert.equal(dom.renderModeSelect.value, 'points');
  assert.equal(warnings.length, 2);
});

test('public smoke rebuild requires one explicit exact grid size', t => {
  const restore = installDocument();
  t.after(restore);
  const { viewer, dom, smoke, state, smokeCalls } = makeOptions();
  const controls = initRenderControls({ viewer, dom, smoke, state });

  assert.throws(
    () => controls.rebuildSmokeDensity(),
    { code: 'smoke-grid-size' },
  );
  assert.throws(
    () => controls.rebuildSmokeDensity('128'),
    { code: 'smoke-grid-size' },
  );
  assert.throws(
    () => controls.rebuildSmokeDensity(129),
    { code: 'smoke-grid-size' },
  );
  controls.rebuildSmokeDensity(128);
  assert.deepEqual(smokeCalls, [128]);
});

test('smoke grid defaults to bounded 128³ and exposes no oversized UI choice', t => {
  const restore = installDocument();
  t.after(restore);
  const { viewer, dom, smoke, state } = makeOptions();
  initRenderControls({ viewer, dom, smoke, state });

  assert.equal(dom.smokeGridDisplay.textContent, '128³');
});

test('smoke render resolution steps by 0.05 from 0.25× to native, never above', t => {
  const restore = installDocument();
  t.after(restore);
  const { viewer, dom, smoke, state } = makeOptions();
  initRenderControls({ viewer, dom, smoke, state });

  const expectations = [
    ['0', 0.25, '0.25×'],
    ['33', 0.5, '0.50×'],
    ['50', 0.65, '0.65×'],
    ['97', 1, '1.00×'],
    ['100', 1, '1.00×'],
  ];
  for (const [raw, exactScale, display] of expectations) {
    dom.cloudResolutionInput.value = raw;
    dom.cloudResolutionInput.dispatch('input');
    assert.deepEqual(
      viewer.calls
        .filter(([name]) => name === 'setCloudResolutionScale')
        .at(-1),
      ['setCloudResolutionScale', exactScale],
    );
    assert.equal(dom.cloudResolutionDisplay.textContent, display);
  }
});

test('late-bound render-mode observer covers programmatic and DOM publications exactly', t => {
  const restore = installDocument();
  t.after(restore);
  const { viewer, dom, smoke, state } = makeOptions();
  const controls = initRenderControls({ viewer, dom, smoke, state });
  const observed = [];

  assert.throws(
    () => controls.setRenderModeChangeHandler(null),
    { code: 'render-control-function' },
  );
  controls.setRenderModeChangeHandler(mode => {
    observed.push([mode, dom.renderModeSelect.value]);
  });

  assert.equal(controls.applyRenderMode('smoke'), true);
  dom.renderModeSelect.value = 'points';
  dom.renderModeSelect.dispatch('change');

  assert.deepEqual(observed, [
    ['smoke', 'smoke'],
    ['points', 'points'],
  ]);
});

test('render-mode observer failure cannot veto the committed viewer and DOM mode', t => {
  const restore = installDocument();
  t.after(restore);
  const { viewer, dom, smoke, state } = makeOptions();
  const controls = initRenderControls({ viewer, dom, smoke, state });
  const failure = new Error('synthetic render-mode observer failure');
  const priorQueueMicrotask = Object.getOwnPropertyDescriptor(
    globalThis,
    'queueMicrotask',
  );
  const deferred = [];
  Object.defineProperty(globalThis, 'queueMicrotask', {
    configurable: true,
    writable: true,
    value(callback) {
      deferred.push(callback);
    },
  });
  t.after(() => {
    if (priorQueueMicrotask === undefined) {
      delete globalThis.queueMicrotask;
    } else {
      Object.defineProperty(
        globalThis,
        'queueMicrotask',
        priorQueueMicrotask,
      );
    }
  });
  controls.setRenderModeChangeHandler(() => {
    throw failure;
  });

  assert.equal(controls.applyRenderMode('smoke'), true);
  assert.equal(dom.renderModeSelect.value, 'smoke');
  assert.deepEqual(
    viewer.calls.filter(([name]) => name === 'setRenderMode').at(-1),
    ['setRenderMode', 'smoke'],
  );
  assert.equal(deferred.length, 1);
  assert.throws(
    () => deferred[0](),
    error => error === failure,
  );
});

test('failed smoke entry rolls every visible control back to points', t => {
  const restore = installDocument();
  t.after(restore);
  const failure = new SmokeDensityBuildError(
    'synthetic unavailable smoke renderer',
    new Error('synthetic GPU capability failure'),
  );
  const { viewer, dom, smoke, state } = makeOptions(
    undefined,
    () => {
      throw failure;
    },
  );
  initRenderControls({ viewer, dom, smoke, state });

  dom.renderModeSelect.value = 'smoke';
  assert.doesNotThrow(() => dom.renderModeSelect.dispatch('change'));
  assert.equal(dom.renderModeSelect.value, 'points');
  assert.deepEqual(
    viewer.calls.filter(([name]) => name === 'setRenderMode').at(-1),
    ['setRenderMode', 'points'],
  );
  assert.deepEqual(dom.smokeControls.classList.toggles.at(-1), [
    'visible',
    false,
  ]);
  assert.deepEqual(dom.pointsControls.classList.toggles.at(-1), [
    'visible',
    true,
  ]);
  assert.equal(dom.depthControls.style.display, 'block');
  assert.equal(dom.rendererControls.style.display, 'block');
  assert.equal(dom.pointsPerformanceControls.hidden, false);
});

test('runtime smoke failure settlement synchronizes UI without republishing viewer state', t => {
  const restore = installDocument();
  t.after(restore);
  const { viewer, dom, smoke, state } = makeOptions();
  const controls = initRenderControls({ viewer, dom, smoke, state });
  const observedModes = [];
  controls.setRenderModeChangeHandler(mode => {
    observedModes.push(mode);
  });
  controls.applyRenderMode('smoke');
  const setModeCallsBefore = viewer.calls.filter(
    ([name]) => name === 'setRenderMode'
  ).length;
  const notificationCenter = getNotificationCenter();
  const originalError = notificationCenter.error;
  const notifications = [];
  notificationCenter.error = (message, options) => {
    notifications.push([message, options]);
  };
  t.after(() => {
    notificationCenter.error = originalError;
  });

  controls.settleSmokeRenderFailure(
    new Error('synthetic ray-march failure')
  );

  assert.equal(dom.renderModeSelect.value, 'points');
  assert.deepEqual(dom.smokeControls.classList.toggles.at(-1), [
    'visible',
    false,
  ]);
  assert.deepEqual(dom.pointsControls.classList.toggles.at(-1), [
    'visible',
    true,
  ]);
  assert.equal(dom.depthControls.style.display, 'block');
  assert.equal(dom.rendererControls.style.display, 'block');
  assert.equal(dom.pointsPerformanceControls.hidden, false);
  assert.equal(
    viewer.calls.filter(([name]) => name === 'setRenderMode').length,
    setModeCallsBefore,
  );
  assert.deepEqual(observedModes, ['smoke', 'points']);
  assert.deepEqual(notifications, [[
    'Volumetric smoke stopped rendering, so the view is back in Points.',
    { category: 'rendering', title: 'Volumetric smoke stopped' },
  ]]);
});

test('committed smoke changes coalesce and rebuild after one paint generation, or as the views are taken', async t => {
  const restore = installDocument();
  t.after(restore);
  const { viewer, dom, smoke, state, smokeCalls } = makeOptions();
  const controls = initRenderControls({ viewer, dom, smoke, state });

  controls.applyRenderMode('smoke');
  smokeCalls.length = 0;
  // The grid the smoke is built at, as its control shows it.
  const currentGridSize = Number.parseInt(dom.smokeGridDisplay.textContent, 10);

  const originalSetTimeout = globalThis.setTimeout;
  let debounceScheduled = false;
  globalThis.setTimeout = () => {
    debounceScheduled = true;
    return 1;
  };
  t.after(() => {
    globalThis.setTimeout = originalSetTimeout;
  });
  const priorRequestAnimationFrame = Object.getOwnPropertyDescriptor(
    globalThis,
    'requestAnimationFrame',
  );
  const frameCallbacks = [];
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true,
    writable: true,
    value(callback) {
      frameCallbacks.push(callback);
      return frameCallbacks.length;
    },
  });
  t.after(() => {
    if (priorRequestAnimationFrame === undefined) {
      delete globalThis.requestAnimationFrame;
    } else {
      Object.defineProperty(
        globalThis,
        'requestAnimationFrame',
        priorRequestAnimationFrame,
      );
    }
  });

  controls.markSmokeDirty();
  controls.markSmokeDirty();
  controls.markSmokeDirty();

  assert.equal(debounceScheduled, false);
  assert.deepEqual(smokeCalls, []);
  assert.equal(frameCallbacks.length, 1);
  frameCallbacks.shift()(1);
  assert.deepEqual(smokeCalls, []);
  assert.equal(frameCallbacks.length, 1);
  frameCallbacks.shift()(2);
  assert.deepEqual(smokeCalls, [currentGridSize]);

  // What takes the views before those frames, or before a drag of the grid slider has settled, has the cloud built at
  // once, of the cells shown now; the frames build it no second time.
  assert.equal(viewsSteady(), null, 'built: the views are whole');
  controls.markSmokeDirty();
  assert.notEqual(viewsSteady(), null, 'the cloud on screen is of the cells before');
  assert.equal(await takeViewsWhole(() => smokeCalls.length), 2);
  while (frameCallbacks.length > 0) frameCallbacks.shift()(3);
  assert.deepEqual(smokeCalls, [currentGridSize, currentGridSize]);
  dom.smokeGridInput.value = '0';
  dom.smokeGridInput.dispatch('input');
  assert.equal(await takeViewsWhole(() => smokeCalls.length), 3);
  assert.notEqual(smokeCalls[2], currentGridSize);

  // Nobody asks: the change ends with the frame that builds it, or as the mode leaves the smoke.
  controls.markSmokeDirty();
  while (frameCallbacks.length > 0) frameCallbacks.shift()(4);
  assert.equal(viewsSteady(), null);
  controls.markSmokeDirty();
  controls.applyRenderMode('points');
  assert.equal(viewsSteady(), null);
});

test('while the smoke\'s noise is made the views are not whole, however often it is asked for and however it ends', async t => {
  const restore = installDocument();
  t.after(restore);
  const { viewer, dom, smoke, state } = makeOptions();
  const controls = initRenderControls({ viewer, dom, smoke, state });
  t.after(() => controls.destroy());
  assert.equal(viewsSteady(), null);
  const { promise, resolve } = Promise.withResolvers();
  viewer.smokeNoiseMade = promise;
  viewer.smokeNoisePreparation = 0;
  const previousFrame = globalThis.requestAnimationFrame;
  const frames = [];
  globalThis.requestAnimationFrame = callback => frames.push(callback);
  t.after(() => { globalThis.requestAnimationFrame = previousFrame; });
  const begun = viewsChangesBegun();
  controls.applyRenderMode('smoke');
  for (const listener of viewer.graphicsResetListeners) listener('restored');
  assert.equal(viewsChangesBegun(), begun + 1, 'one noise, one change');
  // The graphics away, the viewer refuses to make any: the line that says how far it is only reads.
  const { prepareSmokeNoise } = viewer;
  viewer.prepareSmokeNoise = () => { throw new Error('the graphics are away'); };
  viewer.smokeNoisePreparation = 0.5;
  frames.shift()();
  assert.equal(dom.renderModeStatus.textContent, 'Preparing the smoke… 50%');
  viewer.prepareSmokeNoise = prepareSmokeNoise;
  const taken = takeViewsWhole(() => 'the cloud');
  assert.equal(await staysPending(taken), true);
  // Made, failed or given up: the viewer names none any more.
  viewer.smokeNoiseMade = null;
  resolve();
  assert.equal(await taken, 'the cloud');
});

test('render-control destroy cancels and fences debounce and first-frame owners', t => {
  const restore = installDocument();
  t.after(restore);
  const priorSetTimeout = globalThis.setTimeout;
  const priorClearTimeout = globalThis.clearTimeout;
  const priorRequestAnimationFrame = Object.getOwnPropertyDescriptor(
    globalThis,
    'requestAnimationFrame',
  );
  const priorCancelAnimationFrame = Object.getOwnPropertyDescriptor(
    globalThis,
    'cancelAnimationFrame',
  );
  let nextOwnerId = 1;
  const timeoutCallbacks = new Map();
  const frameCallbacks = new Map();
  const cancelledTimeouts = [];
  const cancelledFrames = [];
  globalThis.setTimeout = callback => {
    const id = nextOwnerId++;
    timeoutCallbacks.set(id, callback);
    return id;
  };
  globalThis.clearTimeout = id => {
    cancelledTimeouts.push(id);
  };
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true,
    writable: true,
    value(callback) {
      const id = nextOwnerId++;
      frameCallbacks.set(id, callback);
      return id;
    },
  });
  Object.defineProperty(globalThis, 'cancelAnimationFrame', {
    configurable: true,
    writable: true,
    value(id) {
      cancelledFrames.push(id);
    },
  });
  t.after(() => {
    globalThis.setTimeout = priorSetTimeout;
    globalThis.clearTimeout = priorClearTimeout;
    if (priorRequestAnimationFrame === undefined) {
      delete globalThis.requestAnimationFrame;
    } else {
      Object.defineProperty(
        globalThis,
        'requestAnimationFrame',
        priorRequestAnimationFrame,
      );
    }
    if (priorCancelAnimationFrame === undefined) {
      delete globalThis.cancelAnimationFrame;
    } else {
      Object.defineProperty(
        globalThis,
        'cancelAnimationFrame',
        priorCancelAnimationFrame,
      );
    }
  });

  const { viewer, dom, smoke, state, smokeCalls } = makeOptions();
  const controls = initRenderControls({ viewer, dom, smoke, state });
  controls.applyRenderMode('smoke');
  smokeCalls.length = 0;

  dom.smokeGridInput.value = '0';
  dom.smokeGridInput.dispatch('input');
  const timeoutOwner = [...timeoutCallbacks.keys()][0];
  assert.equal(Number.isInteger(timeoutOwner), true);

  controls.markSmokeDirty();
  const firstFrameOwner = [...frameCallbacks.keys()][0];
  assert.deepEqual(cancelledTimeouts, [timeoutOwner]);
  assert.equal(Number.isInteger(firstFrameOwner), true);

  controls.destroy();
  controls.destroy();

  assert.deepEqual(cancelledFrames, [firstFrameOwner]);
  const viewerCallCount = viewer.calls.length;
  dom.pointSizeInput.value = '50';
  dom.pointSizeInput.dispatch('input');
  assert.equal(viewer.calls.length, viewerCallCount);

  timeoutCallbacks.get(timeoutOwner)();
  frameCallbacks.get(firstFrameOwner)(1);
  assert.deepEqual(smokeCalls, []);
  assert.equal(frameCallbacks.size, 1);
});

test('render-control destroy cancels and fences the nested rebuild frame', t => {
  const restore = installDocument();
  t.after(restore);
  const priorRequestAnimationFrame = Object.getOwnPropertyDescriptor(
    globalThis,
    'requestAnimationFrame',
  );
  const priorCancelAnimationFrame = Object.getOwnPropertyDescriptor(
    globalThis,
    'cancelAnimationFrame',
  );
  let nextFrameId = 1;
  const frameCallbacks = new Map();
  const cancelledFrames = [];
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true,
    writable: true,
    value(callback) {
      const id = nextFrameId++;
      frameCallbacks.set(id, callback);
      return id;
    },
  });
  Object.defineProperty(globalThis, 'cancelAnimationFrame', {
    configurable: true,
    writable: true,
    value(id) {
      cancelledFrames.push(id);
    },
  });
  t.after(() => {
    if (priorRequestAnimationFrame === undefined) {
      delete globalThis.requestAnimationFrame;
    } else {
      Object.defineProperty(
        globalThis,
        'requestAnimationFrame',
        priorRequestAnimationFrame,
      );
    }
    if (priorCancelAnimationFrame === undefined) {
      delete globalThis.cancelAnimationFrame;
    } else {
      Object.defineProperty(
        globalThis,
        'cancelAnimationFrame',
        priorCancelAnimationFrame,
      );
    }
  });

  const { viewer, dom, smoke, state, smokeCalls } = makeOptions();
  const controls = initRenderControls({ viewer, dom, smoke, state });
  controls.applyRenderMode('smoke');
  smokeCalls.length = 0;
  controls.markSmokeDirty();

  frameCallbacks.get(1)(1);
  assert.equal(frameCallbacks.has(2), true);
  controls.destroy();
  controls.destroy();
  assert.deepEqual(cancelledFrames, [2]);

  frameCallbacks.get(2)(2);
  assert.deepEqual(smokeCalls, []);
});

test('a failed committed smoke rebuild settles inside its frame owner', t => {
  const restore = installDocument();
  t.after(restore);
  let failRebuild = false;
  const { viewer, dom, smoke, state } = makeOptions(
    undefined,
    () => {
      if (failRebuild) {
        throw new SmokeDensityBuildError(
          'synthetic scheduled smoke failure',
          new Error('synthetic scheduled GPU failure'),
        );
      }
    },
  );
  const controls = initRenderControls({ viewer, dom, smoke, state });
  controls.applyRenderMode('smoke');
  failRebuild = true;

  const priorRequestAnimationFrame = Object.getOwnPropertyDescriptor(
    globalThis,
    'requestAnimationFrame',
  );
  const frameCallbacks = [];
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true,
    writable: true,
    value(callback) {
      frameCallbacks.push(callback);
      return frameCallbacks.length;
    },
  });
  t.after(() => {
    if (priorRequestAnimationFrame === undefined) {
      delete globalThis.requestAnimationFrame;
    } else {
      Object.defineProperty(
        globalThis,
        'requestAnimationFrame',
        priorRequestAnimationFrame,
      );
    }
  });

  controls.markSmokeDirty();
  frameCallbacks.shift()(1);
  assert.doesNotThrow(() => frameCallbacks.shift()(2));
  assert.equal(dom.renderModeSelect.value, 'points');
  assert.deepEqual(
    viewer.calls.filter(([name]) => name === 'setRenderMode').at(-1),
    ['setRenderMode', 'points'],
  );
});

test('the maturity tag names the selected mode, not the control', t => {
  const restore = installDocument();
  t.after(restore);
  const { viewer, dom, smoke, state } = makeOptions();
  const controls = initRenderControls({ viewer, dom, smoke, state });

  // `Points` is finished; `Volumetric smoke cloud` is not. A tag next to the
  // label would otherwise read as a property of the whole control.
  assert.equal(dom.renderModeMaturityTag.hidden, true);
  assert.equal(controls.applyRenderMode('smoke'), true);
  assert.equal(dom.renderModeMaturityTag.hidden, false);
  assert.equal(controls.applyRenderMode('points'), true);
  assert.equal(dom.renderModeMaturityTag.hidden, true);

  // A smoke failure settles the UI back to points, so the tag has to go with it.
  const notificationCenter = getNotificationCenter();
  const originalError = notificationCenter.error;
  notificationCenter.error = () => {};
  t.after(() => {
    notificationCenter.error = originalError;
  });
  controls.applyRenderMode('smoke');
  assert.equal(dom.renderModeMaturityTag.hidden, false);
  controls.settleSmokeRenderFailure(new Error('synthetic smoke failure'));
  assert.equal(dom.renderModeMaturityTag.hidden, true);
});

test('the line under Render mode says how far the smoke is prepared, once a frame, and goes with the cloud', t => {
  const restore = installDocument();
  t.after(restore);
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');
  const priorCancel = Object.getOwnPropertyDescriptor(globalThis, 'cancelAnimationFrame');
  const frames = new Map();
  let nextFrame = 1;
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true, writable: true, value(callback) { frames.set(nextFrame, callback); return nextFrame++; },
  });
  Object.defineProperty(globalThis, 'cancelAnimationFrame', {
    configurable: true, writable: true, value(id) { frames.delete(id); },
  });
  t.after(() => {
    for (const [name, descriptor] of [['requestAnimationFrame', prior], ['cancelAnimationFrame', priorCancel]]) {
      if (descriptor === undefined) delete globalThis[name]; else Object.defineProperty(globalThis, name, descriptor);
    }
  });
  const frame = () => {
    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) callback(0);
  };
  const { viewer, dom, smoke, state } = makeOptions();
  const controls = initRenderControls({ viewer, dom, smoke, state });
  const line = () => (dom.renderModeStatus.hidden ? null : dom.renderModeStatus.textContent);

  // Points: no line, and nothing is read a frame.
  assert.equal(line(), null);
  assert.equal(frames.size, 0);

  // Smoke chosen: the noise is not started until the first smoke frame (0),
  // then made over many frames; the line follows it, one read a frame.
  viewer.smokeNoisePreparation = 0;
  assert.equal(controls.applyRenderMode('smoke'), true);
  assert.equal(line(), 'Preparing the smoke… 0%');
  assert.equal(frames.size, 1);
  // Every slice drawn, the cloud's first frame still to come: no 100 %.
  for (const [made, said] of [[0.004, 'Preparing the smoke… 0%'], [0.42, 'Preparing the smoke… 42%'],
    [0.999, 'Preparing the smoke… 99%'], [1, 'Drawing the smoke…']]) {
    viewer.smokeNoisePreparation = made;
    frame();
    assert.equal(line(), said);
    assert.equal(frames.size, 1);
  }
  // Made: the line goes, and nothing more is read.
  viewer.smokeNoisePreparation = null;
  frame();
  assert.equal(line(), null);
  assert.equal(frames.size, 0);

  // A lost graphics context took the noise with it: on the restored one it is
  // made again, and the line says so.
  const graphics = phase => { for (const listener of [...viewer.graphicsResetListeners]) listener(phase); };
  graphics('lost');
  viewer.smokeNoisePreparation = 0;
  graphics('restored');
  assert.equal(line(), 'Preparing the smoke… 0%');
  viewer.smokeNoisePreparation = null;
  frame();
  assert.equal(line(), null);
  assert.equal(frames.size, 0);

  // A new noise resolution makes the noise again, and the line says so;
  // leaving smoke takes the line away at once.
  viewer.smokeNoisePreparation = 0.1;
  controls.updateNoiseResolutionSlider();
  assert.equal(line(), 'Preparing the smoke… 10%');
  assert.equal(controls.applyRenderMode('points'), true);
  assert.equal(line(), null);
  assert.equal(frames.size, 0);

  // A smoke failure while preparing settles in Points without the line.
  viewer.smokeNoisePreparation = 0.3;
  controls.applyRenderMode('smoke');
  assert.equal(line(), 'Preparing the smoke… 30%');
  const notificationCenter = getNotificationCenter();
  const originalError = notificationCenter.error;
  notificationCenter.error = () => {};
  t.after(() => { notificationCenter.error = originalError; });
  controls.settleSmokeRenderFailure(new Error('synthetic smoke failure'));
  assert.equal(line(), null);
  assert.equal(frames.size, 0);

  // Destroyed while preparing: no frame is left asking.
  viewer.smokeNoisePreparation = 0.5;
  controls.applyRenderMode('smoke');
  assert.equal(frames.size, 1);
  controls.destroy();
  assert.equal(frames.size, 0);
  assert.equal(line(), null);
  assert.equal(viewer.graphicsResetListeners.size, 0);
});

test('culling is tried with level of detail, and alone only where a cell may lie outside the view; a framing where nothing could be drawn fewer is not measured', t => {
  const restore = installDocument();
  t.after(restore);
  const { viewer, dom, smoke, state } = makeOptions();
  const controls = initRenderControls({ viewer, dom, smoke, state });
  const toggles = () => viewer.calls.filter(([method]) => method === 'setAdaptiveLOD' || method === 'setFrustumCulling');
  const measured = () => viewer.calls.filter(([method]) => method === 'measureFullDetailFrameCost');

  // Too slow with every cell in view: both are tried, so a view moved into later is culled.
  viewer.calls.length = 0;
  viewer.reportFullDetailFrameCost(120, { cullable: false });
  assert.deepEqual(toggles(), [['setAdaptiveLOD', true], ['setFrustumCulling', true]]);
  assert.match(dom.hpPerformanceStatus.textContent, /120 ms here; measuring level of detail and frustum culling\.$/);
  viewer.reportVerified('not-faster', 118, 120);

  // No reduced level for its cells: culling alone, and only where a cell may lie outside.
  const levels = viewer.lodLevelCount;
  viewer.lodLevelCount = 1;
  for (const cullable of [false, true]) {
    viewer.reportMeasuring();
    viewer.calls.length = 0;
    viewer.reportFullDetailFrameCost(120, { cullable });
    assert.deepEqual(toggles(), cullable ? [['setFrustumCulling', true]] : []);
  }
  viewer.reportVerified('not-faster', 118, 120);
  viewer.lodLevelCount = levels;

  // Nothing could be drawn fewer: nothing is turned on, and the next
  // framing (a zoom that leaves cells out) is measured afresh.
  viewer.reportMeasuring();
  viewer.calls.length = 0;
  viewer.reportNothingFewer();
  assert.deepEqual(toggles(), []);
  assert.deepEqual(measured(), []);
  viewer.emitPresented('camera-settled');
  assert.deepEqual(measured(), [['measureFullDetailFrameCost']]);
  controls.destroy();
});

test('frames the browser cannot time apart are not kept, and the tip says so, with the bounds measured', t => {
  const restore = installDocument();
  t.after(restore);
  const { viewer, dom, smoke, state } = makeOptions();
  const controls = initRenderControls({ viewer, dom, smoke, state });
  // A fence polled late on a busy page: the frame of every cell lies
  // between 174 and 324 ms, and the frame with the choice on between 150
  // and 174 ms, so the bounds overlap.
  viewer.reportFullDetailFrameCost({ lo: 174.4, hi: 323.6 });
  assert.equal(dom.hpPerformanceStatus.textContent, 'A frame of every cell took 174–324 ms here; measuring level of detail and frustum culling.');
  viewer.reportVerified('unresolved', { lo: 150, hi: 174.2 }, { lo: 174.4, hi: 323.6 });
  assert.equal(dom.hpLodEnabledCheckbox.checked, false);
  assert.equal(dom.hpFrustumCullingCheckbox.checked, false);
  assert.equal(dom.hpPerformanceStatus.textContent, 'Every cell drawn: level of detail and frustum culling measured 150–174 ms a frame against 174–324 ms without, closer than this browser can time. Measured again when the view moves.');
  // Measured again at the next framing, as after a verdict of no faster.
  viewer.calls.length = 0;
  viewer.emitPresented('camera-settled');
  assert.deepEqual(viewer.calls, [['measureFullDetailFrameCost']]);
  controls.destroy();
});

test('a background never chosen follows the theme and stays the setting "theme"; a pick is the setting, kept', t => {
  let stored = null;
  const restore = installDocument('studio', {
    getItem: () => stored,
    setItem: (key, value) => {
      stored = value;
    },
    removeItem() {
      stored = null;
    },
  });
  t.after(restore);
  const { viewer, dom, smoke, state } = makeOptions();
  const page = new FakeElement();
  dom.backgroundSelect.ownerDocument = { defaultView: page };
  initRenderControls({ viewer, dom, smoke, state });
  const themeChange = theme => {
    globalThis.document.documentElement.dataset.theme = theme;
    for (const listener of page.listeners.get('cellucid:theme-change') ?? []) {
      listener({ detail: { theme } });
    }
  };
  // What a session and a history step record of the Background.
  const preference = () => dom.backgroundSelect.dataset.sessionPreference;

  assert.equal(preference(), 'theme');
  themeChange('dark');
  assert.equal(dom.backgroundSelect.value, 'studio-dark');
  assert.equal(globalThis.document.documentElement.dataset.viewerBackground, 'studio-dark');
  assert.deepEqual(viewer.calls.at(-1), ['setBackground', 'studio-dark']);
  assert.equal(preference(), 'theme', 'a theme change is no change of the setting');
  assert.equal(stored, null, 'following the theme is not a choice and is not kept');
  themeChange('light');
  assert.equal(dom.backgroundSelect.value, 'studio');

  dom.backgroundSelect.value = 'atelier';
  dom.backgroundSelect.dispatch('change');
  assert.equal(preference(), 'atelier');
  assert.equal(stored, 'atelier');
  const callsBefore = viewer.calls.length;
  themeChange('dark');
  assert.equal(dom.backgroundSelect.value, 'atelier');
  assert.equal(viewer.calls.length, callsBefore);
});

test('a restored preference shows what it means now and keeps nothing; a kept pick is the preference a page starts with', t => {
  let stored = null;
  const restore = installDocument('studio', {
    getItem: () => stored,
    setItem: (key, value) => { stored = value; },
    removeItem() { stored = null; },
  });
  t.after(restore);
  const { viewer, dom, smoke, state } = makeOptions();
  const page = new FakeElement();
  dom.backgroundSelect.ownerDocument = { defaultView: page };
  const controls = initRenderControls({ viewer, dom, smoke, state });
  // A restore (undo, a session, `setting.set`) as `ui-controls.js` does it.
  const restorePreference = value => {
    dom.backgroundSelect.dataset.sessionPreference = value;
    dom.backgroundSelect.dispatchEvent({ type: 'session-preference' });
  };

  restorePreference('nebula');
  assert.deepEqual(viewer.calls.at(-1), ['setBackground', 'nebula']);
  assert.equal(globalThis.document.documentElement.dataset.viewerBackground, 'nebula');
  assert.equal(controls.getBackgroundPreference(), 'nebula');
  assert.equal(stored, null, 'a restore is not this browser\'s pick');
  for (const listener of page.listeners.get('cellucid:theme-change') ?? []) listener({ detail: { theme: 'light' } });
  assert.equal(dom.backgroundSelect.value, 'nebula', 'a chosen background stays whatever the theme');

  // The theme's own, under the theme shown now.
  globalThis.document.documentElement.dataset.theme = 'dark';
  restorePreference('theme');
  assert.equal(dom.backgroundSelect.value, 'studio-dark');
  assert.equal(controls.getBackgroundPreference(), 'theme');

  // A preference the viewer refuses puts the one before back.
  const setBackground = viewer.setBackground;
  const refusal = new Error('The viewer refuses the background.');
  viewer.setBackground = () => { throw refusal; };
  assert.throws(() => restorePreference('white'), error => error === refusal);
  viewer.setBackground = setBackground;
  assert.equal(dom.backgroundSelect.dataset.sessionPreference, 'theme');
  assert.equal(dom.backgroundSelect.value, 'studio-dark');

  // A pick is kept; the next page starts with it as its preference.
  dom.backgroundSelect.value = 'grid-dark';
  dom.backgroundSelect.dispatch('change');
  assert.equal(stored, 'grid-dark');
  controls.destroy();
  const next = makeOptions();
  globalThis.document.documentElement.dataset.viewerBackground = 'grid-dark';
  const nextControls = initRenderControls({ viewer: next.viewer, dom: next.dom, smoke: next.smoke, state: next.state });
  assert.equal(next.dom.backgroundSelect.dataset.sessionPreference, 'grid-dark');
  nextControls.destroy();

  // A theme that changed before the controls were made to hear of it: a
  // background never picked is already the one of the theme shown now.
  stored = null;
  globalThis.document.documentElement.dataset.viewerBackground = 'studio';
  const late = makeOptions();
  const lateControls = initRenderControls({ viewer: late.viewer, dom: late.dom, smoke: late.smoke, state: late.state });
  assert.equal(late.dom.backgroundSelect.value, 'studio-dark');
  assert.equal(globalThis.document.documentElement.dataset.viewerBackground, 'studio-dark');
  assert.equal(late.dom.backgroundSelect.dataset.sessionPreference, 'theme');
  lateControls.destroy();
});

test('density ink: its rows show only in that look, the mix only for a continuous field, and both reach the viewer', t => {
  const restore = installDocument();
  t.after(restore);
  const { viewer, dom, smoke, state } = makeOptions();
  const controls = initRenderControls({ viewer, dom, smoke, state });
  // The markup's values are the viewer's: published once, read back as shown.
  assert.deepEqual(
    viewer.calls.filter(([method]) => method === 'setInkStrength' || method === 'setInkMix'),
    [['setInkStrength', 1], ['setInkMix', 'values']],
  );
  assert.equal(dom.hpInkStrengthDisplay.textContent, '1.00×');
  assert.equal(dom.inkControls.hidden, true, 'hidden in another look');
  assert.equal(dom.inkMixRow.hidden, true);

  dom.hpShaderQualitySelect.value = 'ink';
  dom.hpShaderQualitySelect.dispatch('change');
  assert.equal(dom.inkControls.hidden, false, 'the strength shows in the look');
  assert.equal(dom.inkMixRow.hidden, true, 'a categorical field always mixes colors');

  // A continuous field colors the focused view: the state says so after
  // publishing its coloring.
  viewer.inkColorings.set('live', { field: 'continuous' });
  state.emit('visibility:changed');
  assert.equal(dom.inkMixRow.hidden, false, 'the mix shows for a continuous field');
  // Another view is focused, colored by categories.
  viewer.focusedViewId = 'kept';
  state.emit('visibility:changed');
  assert.equal(dom.inkMixRow.hidden, true, 'the focused view decides');
  viewer.focusedViewId = 'live';
  state.emit('visibility:changed');
  assert.equal(dom.inkMixRow.hidden, false);

  // ×0.25 to ×4 on a log scale, ×1 in the middle, both ends exact.
  for (const [position, strength, shown] of [['0', 0.25, '0.25×'], ['25', 0.5, '0.50×'], ['75', 2, '2.00×'], ['100', 4, '4.00×'], ['50', 1, '1.00×']]) {
    dom.hpInkStrengthInput.value = position;
    dom.hpInkStrengthInput.dispatch('input');
    assert.deepEqual(viewer.calls.at(-1), ['setInkStrength', strength]);
    assert.equal(dom.hpInkStrengthDisplay.textContent, shown);
  }
  dom.hpInkMixSelect.value = 'colors';
  dom.hpInkMixSelect.dispatch('change');
  assert.deepEqual(viewer.calls.at(-1), ['setInkMix', 'colors']);

  // Another look hides both rows and keeps their values.
  dom.hpShaderQualitySelect.value = 'light';
  dom.hpShaderQualitySelect.dispatch('change');
  assert.equal(dom.inkControls.hidden, true);
  assert.equal(dom.inkMixRow.hidden, true);
  assert.equal(dom.hpInkMixSelect.value, 'colors');

  // The viewer left the look, whose targets the GPU refused at the frame's
  // size, for the one before it: the select shows that look, the rows go,
  // and the refusal is said once.
  dom.hpShaderQualitySelect.value = 'ink';
  dom.hpShaderQualitySelect.dispatch('change');
  const notificationCenter = getNotificationCenter();
  const originalError = notificationCenter.error;
  const said = [];
  notificationCenter.error = (message, options) => said.push([message, options.title]);
  t.after(() => {
    notificationCenter.error = originalError;
  });
  t.mock.method(console, 'warn', () => {});
  const refusal = new RangeError("The density ink's targets for 310×400 pixels (2.84 MB) could not be allocated on the GPU (out of memory).");
  controls.settleInkRenderFailure(refusal, 'light');
  assert.equal(dom.hpShaderQualitySelect.value, 'light');
  assert.equal(dom.inkControls.hidden, true);
  assert.equal(said.length, 1);
  assert.ok(said[0][0].includes('310×400'), 'in the refusal\'s words');
  // A background the GPU could not make is said the same way; the select keeps what was chosen.
  const background = dom.backgroundSelect.value;
  controls.sayBackdropLookFailure(new RangeError('The GPU gave no room for it.'));
  assert.match(said[1][0], /plain color.*The GPU gave no room for it\./s);
  assert.equal(dom.backgroundSelect.value, background);

  controls.destroy();
  assert.equal(state.listenerCount('visibility:changed'), 0, 'destroy stops following the state');
});

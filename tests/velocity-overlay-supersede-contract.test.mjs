/**
 * A field chosen while the overlay is turning on must not leave it "loading"
 * for good: the field change takes the operation over, and the load, no
 * longer the owner, must still clear its loading state. Every way in (an
 * agent's `setting.set`, a session or history restore that switches the
 * overlay on and then picks the field) would otherwise end with the switch
 * and the select grayed, "the vector field is loading", and no particle.
 *
 * The newest operation owns the block: a field change, the switch turned off
 * or another embedding shown during a load takes the loading state over and
 * finishes it. Among several fields none is guessed. The switch and the
 * field are settings: showing an embedding the field is not bound to draws
 * nothing and says why, and changes neither.
 *
 * A draw is a change of the views while it lasts (`views-change.js`): a figure
 * or a picture waits for the one whose outcome the block shows, never for the
 * load a newer one left behind.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { undoLater } from './helpers/teardown.mjs';

import {
  initVelocityOverlayControls,
  OVERLAY_INFO,
  SWITCH_UNAVAILABLE,
} from '../assets/js/app/ui/modules/velocity-overlay-controls.js';
import { representationName } from '../assets/js/data/representation-names.js';
import { takeViewsWhole, viewsSteady } from '../assets/js/app/state/managers/views-change.js';
import { staysPending } from './helpers/settles.mjs';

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

const DISPLAY_KEYS = Object.freeze([
  'velocityControls', 'velocitySettings', 'velocityInfo', 'velocityColormapSelect',
  'velocitySyncLodCheckbox', 'velocityDensityDisplay', 'velocitySpeedDisplay',
  'velocityLifetimeDisplay', 'velocitySizeDisplay', 'velocityOpacityDisplay',
  'velocityIntensityDisplay', 'velocityGlowDisplay', 'velocityCometStretchDisplay',
  'velocityCoreSharpnessDisplay', 'velocityTrailFadeDisplay', 'velocityChromaticFadeDisplay',
  'velocityTurbulenceDisplay', 'velocityExposureDisplay', 'velocityBloomStrengthDisplay',
  'velocityBloomThresholdDisplay', 'velocityAnamorphicDisplay', 'velocitySaturationDisplay',
  'velocityContrastDisplay', 'velocityHighlightsDisplay', 'velocityShadowsDisplay',
  'velocityVignetteDisplay', 'velocityFilmGrainDisplay', 'velocityChromaticAberrationDisplay',
]);

function makeElement(value = '') {
  const listeners = new Map();
  return {
    checked: false,
    disabled: false,
    hidden: false,
    title: '',
    textContent: '',
    value,
    style: {},
    dataset: {},
    listeners,
    setAttribute(name, attributeValue) { this[name] = attributeValue; },
    removeAttribute(name) { this[name] = ''; },
    addEventListener(type, handler) { listeners.set(type, handler); },
    removeEventListener() {},
    appendChild() {},
    fire(type) { return listeners.get(type)?.(); },
  };
}

function makeSelect() {
  const select = makeElement();
  select.options = [];
  let html = '';
  Object.defineProperty(select, 'innerHTML', {
    get: () => html,
    set(value) {
      html = value;
      if (value === '') { select.options.length = 0; select.value = ''; }
    },
  });
  select.appendChild = option => { select.options.push(option); };
  return select;
}

function makeDom() {
  const dom = {};
  for (const key of DISPLAY_KEYS) dom[key] = makeElement();
  for (const [key, value] of Object.entries(NUMERIC_VALUES)) dom[key] = makeElement(value);
  dom.velocityColormapSelect.value = 'viridis';
  dom.velocitySyncLodCheckbox.checked = true;
  dom.velocityEnabledCheckbox = makeElement();
  dom.velocityFieldSelect = makeSelect();
  return dom;
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

/** Two fields on UMAP, one on t-SNE; loads wait until the test lets them finish. */
function setup(t, { fields, layout = 'X_umap' } = {}) {
  const previousDocument = globalThis.document;
  globalThis.document = { createElement: () => makeElement() };
  undoLater(t, () => {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  });
  const shown = { layout };
  const stateListeners = new Map();
  const pending = [];
  const viewer = { enabled: false, field: null, calls: [] };
  const dom = makeDom();
  const controls = initVelocityOverlayControls({
    dom,
    state: {
      getAvailableVectorFields: () => fields ?? [
        { id: 'drift', label: 'drift', layoutKeys: ['X_umap'] },
        { id: 'velocity', label: 'velocity', layoutKeys: ['X_tsne', 'X_umap'] },
      ],
      getDefaultVectorFieldId: () => null,
      getActiveViewId: () => 'live',
      getViewLayoutKey: () => shown.layout,
      viewContexts: new Map([['live', { id: 'live' }]]),
      // The DataState naming every menu uses (`representationNameOf`), over no dataset keys.
      representationNameOf: layout => representationName(layout),
      getDimensionManager: () => ({
        getLayout: layoutKey => ({ layoutKey, label: layoutKey, dimension: 2, provenance: null }),
      }),
      ensureVectorField(fieldId, layoutKey) {
        const gate = deferred();
        pending.push({ fieldId, layoutKey, gate });
        return gate.promise.then(() => true);
      },
      on(name, listener) { stateListeners.set(name, listener); },
      off() {},
    },
    viewer: {
      setVectorFieldOverlayEnabled(on) { viewer.enabled = on; viewer.calls.push(['enabled', on]); },
      setActiveVectorField(id) { viewer.field = id; viewer.calls.push(['field', id]); },
      setVectorFieldConfig() {},
    },
  });
  undoLater(t, () => controls.destroy());
  const finishLoads = async () => {
    while (pending.length > 0) pending.shift().gate.resolve();
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  /** What the state publishes (`view:representation-changed` when the view shows another embedding). */
  const emit = name => stateListeners.get(name)?.();
  return { dom, controls, viewer, pending, shown, finishLoads, emit };
}

// A stranded load never settles: the runner stops the file then, as one that finishes no test.
test('a field chosen while the overlay turns on is shown; nothing is left loading', async t => {
  const { dom, viewer, pending, finishLoads } = setup(t);
  dom.velocityFieldSelect.value = 'velocity';
  dom.velocityEnabledCheckbox.checked = true;
  const enabling = dom.velocityEnabledCheckbox.fire('change');
  assert.equal(dom.velocityEnabledCheckbox.title, SWITCH_UNAVAILABLE.loading);
  assert.equal(dom.velocityFieldSelect.title, SWITCH_UNAVAILABLE.loading, 'the select waits with the switch');
  assert.deepEqual(pending.map(load => load.fieldId), ['velocity']);

  // An agent's setting.set, or a restore, picks drift during the load.
  dom.velocityFieldSelect.value = 'drift';
  const choosing = dom.velocityFieldSelect.fire('change');
  await finishLoads();
  await Promise.all([enabling, choosing]);

  assert.equal(viewer.enabled, true);
  assert.equal(viewer.field, 'drift', 'the newest choice is the one shown');
  assert.equal(dom.velocityEnabledCheckbox.checked, true);
  assert.equal(dom.velocityEnabledCheckbox.disabled, false);
  assert.equal(dom.velocityEnabledCheckbox.title, '');
  assert.equal(dom.velocityFieldSelect.disabled, false);
  // The line says where it is drawn, naming the embeddings the fields are bound to.
  assert.equal(dom.velocityInfo.dataset.reason, OVERLAY_INFO.available);
  for (const name of ['UMAP · 2D', 't-SNE · 2D']) assert.ok(dom.velocityInfo.textContent.includes(name), dom.velocityInfo.textContent);
});

test('a figure or a picture waits for the field as it is set now, not for a load given up', async t => {
  const { dom, viewer, pending, finishLoads } = setup(t);
  assert.equal(viewsSteady(), null, 'nothing is drawn yet: nothing to wait for');
  dom.velocityFieldSelect.value = 'velocity';
  dom.velocityEnabledCheckbox.checked = true;
  dom.velocityEnabledCheckbox.fire('change');
  const drawn = takeViewsWhole(() => [viewer.enabled, viewer.field]);
  assert.equal(await staysPending(drawn), true);
  // Another field is chosen; the first one's load goes on for nothing.
  const givenUp = pending.shift();
  dom.velocityFieldSelect.value = 'drift';
  dom.velocityFieldSelect.fire('change');
  assert.equal(await staysPending(drawn), true, 'the field chosen is waited for');
  await finishLoads();
  assert.deepEqual(await drawn, [true, 'drift']);
  // Turned off during a load, nothing is drawn: there is nothing to wait for.
  dom.velocityFieldSelect.value = 'velocity';
  dom.velocityFieldSelect.fire('change');
  const last = takeViewsWhole(() => viewer.enabled);
  dom.velocityEnabledCheckbox.checked = false;
  dom.velocityEnabledCheckbox.fire('change');
  assert.equal(await last, false);
  givenUp.gate.resolve();
  await finishLoads();
});

test('the switch turned off during a load ends off and not loading', async t => {
  const { dom, viewer, finishLoads } = setup(t);
  dom.velocityFieldSelect.value = 'drift';
  dom.velocityEnabledCheckbox.checked = true;
  const enabling = dom.velocityEnabledCheckbox.fire('change');
  dom.velocityEnabledCheckbox.checked = false;
  const disabling = dom.velocityEnabledCheckbox.fire('change');
  await finishLoads();
  await Promise.all([enabling, disabling]);
  assert.equal(viewer.enabled, false, 'the superseded load does not turn the overlay on');
  assert.equal(dom.velocityEnabledCheckbox.checked, false);
  assert.equal(dom.velocityEnabledCheckbox.disabled, false);
  assert.equal(dom.velocityEnabledCheckbox.title, '');
  assert.equal(dom.velocitySettings.hidden, true);
});

test('another embedding shown during a load takes the load over', async t => {
  const { dom, controls, viewer, shown, finishLoads } = setup(t);
  dom.velocityFieldSelect.value = 'velocity';
  dom.velocityEnabledCheckbox.checked = true;
  const enabling = dom.velocityEnabledCheckbox.fire('change');
  shown.layout = 'X_tsne';
  const redrawing = controls.redraw();
  await finishLoads();
  await Promise.all([enabling, redrawing]);
  assert.equal(viewer.enabled, true);
  assert.equal(viewer.field, 'velocity');
  assert.equal(dom.velocityEnabledCheckbox.disabled, false);
  assert.equal(dom.velocityFieldSelect.disabled, false);
});

test('among several fields none is guessed, whatever the view shows; the choice is a setting another embedding leaves as it is', t => {
  const { dom, shown, emit } = setup(t, { layout: 'X_tsne' });
  // Every field is offered, the one bound to another embedding too, and the select waits for the person.
  assert.deepEqual(dom.velocityFieldSelect.options.map(option => option.value), ['', 'drift', 'velocity']);
  assert.equal(dom.velocityFieldSelect.value, '');
  assert.equal(dom.velocityEnabledCheckbox.title, SWITCH_UNAVAILABLE.noneSelected);
  dom.velocityFieldSelect.value = 'drift';
  dom.velocityFieldSelect.fire('change');
  // Drift is bound to UMAP only: here it cannot be turned on, and the switch says what to do.
  assert.equal(dom.velocityEnabledCheckbox.title, SWITCH_UNAVAILABLE.chosenNotShown('drift'));
  shown.layout = 'X_umap';
  emit('view:representation-changed');
  assert.equal(dom.velocityFieldSelect.value, 'drift', 'another embedding shown changes no setting');
  assert.equal(dom.velocityEnabledCheckbox.title, '');
  shown.layout = 'X_pca';
  emit('view:representation-changed');
  assert.equal(dom.velocityFieldSelect.value, 'drift');
});

test('on, a field the embedding shown is not bound to draws nothing and says why; the switch and the field stay, and its embedding shown draws it again', async t => {
  const { dom, viewer, shown, emit, finishLoads } = setup(t);
  dom.velocityFieldSelect.value = 'drift';
  dom.velocityEnabledCheckbox.checked = true;
  const enabling = dom.velocityEnabledCheckbox.fire('change');
  await finishLoads();
  await enabling;
  assert.equal(viewer.enabled, true);

  // t-SNE: drift is bound to UMAP only.
  shown.layout = 'X_tsne';
  await emit('view:representation-changed');
  assert.deepEqual([dom.velocityEnabledCheckbox.checked, dom.velocityFieldSelect.value], [true, 'drift'], 'the settings as they were set');
  assert.equal(viewer.enabled, false, 'nothing is drawn');
  // The line says it is not drawn here, and names the field and the embedding it is bound to.
  const here = dom.velocityInfo.textContent;
  assert.equal(dom.velocityInfo.dataset.reason, OVERLAY_INFO.notDrawnHere);
  assert.ok(here.includes('drift') && here.includes('UMAP · 2D'), here);
  assert.equal(dom.velocityEnabledCheckbox.disabled, false, 'on, it can be turned off');
  assert.equal(dom.velocitySettings.hidden, false);

  // UMAP again: drawn again, with no setting changed.
  shown.layout = 'X_umap';
  const back = emit('view:representation-changed');
  await finishLoads();
  await back;
  assert.deepEqual([viewer.enabled, viewer.field], [true, 'drift']);
  assert.deepEqual([dom.velocityEnabledCheckbox.checked, dom.velocityFieldSelect.value], [true, 'drift']);
  // Drawn: the line names the embeddings a field is bound to again, no longer that it is not drawn.
  const again = dom.velocityInfo.textContent;
  assert.equal(dom.velocityInfo.dataset.reason, OVERLAY_INFO.available);
  assert.ok(again.includes('UMAP · 2D') && again.includes('t-SNE · 2D'), again);
});

test('the switch names the embeddings to show as the picker does', t => {
  const { dom } = setup(t, { layout: 'X_pca' });
  assert.equal(
    dom.velocityEnabledCheckbox.title,
    SWITCH_UNAVAILABLE.notShown('one of UMAP · 2D, t-SNE · 2D'),
  );
  // The line says no field is bound to the embedding shown, and names those they are bound to.
  assert.equal(dom.velocityInfo.dataset.reason, OVERLAY_INFO.notBoundHere);
  for (const name of ['UMAP · 2D', 't-SNE · 2D']) assert.ok(dom.velocityInfo.textContent.includes(name), dom.velocityInfo.textContent);
});

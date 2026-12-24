/**
 * View and camera actions (`app/actions/definitions/views.js`, `camera.js`):
 * views named as the Compare views list names them
 * (`app/actions/targets/views.js`), the camera actions the Navigation panel
 * implements (`ui/modules/camera-controls.js`), and a camera gesture recorded
 * by observation of the viewer's `camera-settled` publication, or, when an
 * action on the cameras starts while it still moves, ahead of that action.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { getActionCatalog, getActions } from '../assets/js/app/actions/index.js';
import { ActionRefused } from '../assets/js/app/actions/dispatcher.js';
import {
  checkViewLabel,
  openViewIds,
  resolveViewName,
  viewLabelOf,
  viewLabelsInValue,
  viewNameAt,
  viewNameInValue,
  viewNameOf,
  viewWords,
  withViewLabel,
} from '../assets/js/app/actions/targets/views.js';
import { MARKED_QUOTE, PLAIN_QUOTE } from '../assets/js/app/actions/targets/names.js';
import { initCameraControls } from '../assets/js/app/ui/modules/camera-controls.js';
import { createDefaultCameraPose } from '../assets/js/rendering/camera-state-contract.js';
import { noEmbeddingTo } from '../assets/js/app/compute/no-embedding.js';
import { noDatasetOpenTo } from '../assets/js/words/no-dataset.js';

function fakeViews({ hidden = false, snapshots = ['snap_1', 'snap_4'], names = {} } = {}) {
  return {
    getLiveViewHidden: () => hidden,
    getSnapshotViews: () => snapshots.map(id => ({ id, label: id })),
    // The names views were given (`view.rename`).
    names: new Map(Object.entries(names)),
    getViewName(id) { return this.names.get(id) ?? null; },
  };
}

test('a view is named "View N", as the Compare views list numbers its rows', () => {
  const shown = fakeViews();
  assert.deepEqual(openViewIds(shown), ['live', 'snap_1', 'snap_4']);
  assert.equal(viewNameOf(shown, 'live'), 'View 1', 'the live view is View 1 while it is shown');
  assert.equal(viewNameOf(shown, 'snap_1'), 'View 2');
  assert.equal(viewNameOf(shown, 'snap_4'), 'View 3');
  assert.equal(resolveViewName(shown, 'View 1'), 'live');
  assert.equal(resolveViewName(shown, 'View 3'), 'snap_4');
  assert.throws(() => viewNameOf(shown, 'snap_9'), { code: 'view-not-open' });
  assert.equal(viewNameAt(0), 'View 1');
  assert.equal(viewNameAt(11), 'View 12');
  assert.throws(() => viewNameAt(-1), RangeError);

  // "live" is not a name: one view has one name.
  const refusedWith = open => error => error.code === 'no-such-view' && error.message.includes(`(${open})`);
  assert.throws(() => resolveViewName(shown, 'live'), refusedWith('View 1 to View 3'));

  // With the live view hidden the rows move up, and the live view has no row.
  const hidden = fakeViews({ hidden: true });
  assert.equal(viewNameOf(hidden, 'snap_1'), 'View 1');
  assert.equal(resolveViewName(hidden, 'View 2'), 'snap_4');
  assert.throws(() => viewNameOf(hidden, 'live'), { code: 'view-not-open' });
  assert.throws(() => resolveViewName(shown, 'View 4'), refusedWith('View 1 to View 3'));
  assert.throws(() => resolveViewName(fakeViews({ snapshots: ['snap_2'] }), 'View 3'), refusedWith('View 1 and View 2'));
  assert.throws(() => resolveViewName(fakeViews({ snapshots: [] }), 'View 2'), refusedWith('View 1'));

  // A per-view value lists the live view first even while it is hidden.
  assert.deepEqual([0, 1, 2].map(index => viewNameInValue(index, false)), ['View 1', 'View 2', 'View 3']);
  assert.deepEqual([0, 1, 2].map(index => viewNameInValue(index, true)), ['the hidden live view', 'View 1', 'View 2']);
});

test('a view given a name is shown with it beside its number, and still addressed by its number', () => {
  const views = fakeViews({ names: { snap_1: 'Early' } });
  assert.equal(viewLabelOf(views, 'snap_1'), 'Early');
  assert.equal(viewLabelOf(views, 'live'), null);
  // The number stays its address: a name is not a view's name in params.
  assert.equal(viewNameOf(views, 'snap_1'), 'View 2');
  assert.throws(() => resolveViewName(views, 'Early'), { code: 'no-such-view' });
  assert.equal(viewWords('View 2', 'Early'), 'View 2 "Early"');
  assert.equal(viewWords('View 2', null), 'View 2');
  // For an agent, the name is marked as data (someone wrote it).
  assert.equal(viewWords('View 2', 'Early', MARKED_QUOTE), `${MARKED_QUOTE.bare('View 2')} ${MARKED_QUOTE('Early')}`);
  assert.equal(viewWords('View 2', 'a "quoted" <name>', PLAIN_QUOTE), 'View 2 "a "quoted" <name>"');
  assert.deepEqual([0, 1, 2].map(index => viewNameInValue(index, false, [null, 'Early', null])), ['View 1', 'View 2 "Early"', 'View 3']);
  assert.deepEqual([0, 1].map(index => viewNameInValue(index, true, ['Live', 'Early'])), ['the hidden live view "Live"', 'View 1 "Early"']);
  assert.equal(viewLabelsInValue({ views: [{}, {}] }), null, 'no view named: no labels');
  assert.deepEqual(viewLabelsInValue({ views: [{}, { name: 'Early' }] }), [null, 'Early']);
  assert.equal(viewLabelsInValue(null), null);
  // An outcome carries the label of a named view only.
  assert.deepEqual(withViewLabel(null, { view: 'View 1' }), { view: 'View 1' });
  assert.equal(withViewLabel(null, null), null);
  assert.deepEqual(withViewLabel('Early', { view: 'View 2' }), { view: 'View 2', label: 'Early' });
  assert.deepEqual(withViewLabel('Early', null), { label: 'Early' });
  // A name is one trimmed line, and never "View N" (two views would answer to it).
  assert.equal(checkViewLabel('Day 7, treated'), 'Day 7, treated');
  for (const bad of ['', ' Early', 'Early ', 'two\nlines', 42, null]) {
    assert.throws(() => checkViewLabel(bad), error => error instanceof ActionRefused && error.code === 'view-name-form', String(bad));
  }
  assert.throws(() => checkViewLabel('View 3'), { code: 'view-name-numbered' });
  assert.equal(checkViewLabel('View three'), 'View three');
});

test('view.rename: one step on the views, its sentence names the view with the name; view.keep can name the view it keeps', () => {
  const catalog = getActionCatalog();
  const rename = catalog.get('view.rename');
  assert.deepEqual(rename.touches, ['views']);
  assert.equal(rename.coalesce({ view: 'View 2', name: 'Early' }), 'View 2', 'typing and correcting a name is one step per view');
  assert.equal(catalog.check('view.rename', { view: 'View 2', name: null }).type, 'view.rename');
  assert.throws(() => catalog.check('view.rename', { view: 'View 2' }), { code: 'param-missing' });
  assert.throws(() => catalog.check('view.rename', { view: 'View 2', name: ' Early' }), { code: 'param-pattern' });
  assert.throws(() => catalog.check('view.rename', { view: 'Early', name: 'Late' }), { code: 'param-pattern' });
  assert.equal(rename.describe({ view: 'View 2', name: 'Early' }, { view: 'View 2' }), 'Named View 2 "Early"');
  assert.equal(rename.describe({ view: 'View 2', name: 'Late' }, { view: 'View 2', was: 'Early' }), 'Named View 2 "Late"');
  assert.equal(rename.describe({ view: 'View 2', name: null }, { view: 'View 2', was: 'Early' }), 'Unnamed View 2');
  assert.equal(rename.code({ view: 'View 2', name: 'Early' }), 'rename_view("View 2", "Early")');
  assert.equal(rename.code({ view: 'View 2', name: null }), 'rename_view("View 2", None)');
  assert.equal(rename.describe({ view: 'View 2', name: 'Early' }, null, MARKED_QUOTE), `Named ${MARKED_QUOTE.bare('View 2')} ${MARKED_QUOTE('Early')}`);

  const keep = catalog.get('view.keep');
  assert.equal(keep.describe({ name: 'Late' }, { view: 'View 3' }), 'Kept View 3 "Late"');
  assert.equal(keep.code({ name: 'Late' }), 'keep_view(name="Late")');
  assert.equal(keep.code({ branch: 'Main', name: 'Late' }), 'keep_view(branch="Main", name="Late")');
  assert.equal(keep.code({}), 'keep_view()');
  assert.equal(keep.code({ view: 'View 1', name: 'Late' }), 'keep_view(view="View 1", name="Late")');
  assert.equal(keep.sentence({ view: 'View 1' }, { view: 'View 3' }), 'Kept View 1 as View 3', 'the view kept, where it is named');
  // An action on a view names it by its number alone, one line of the history's narrowest row (its name is in the
  // Compare views list); one that names or keeps a view says the name it gets.
  const camera = { navigationMode: 'orbit', ...createDefaultCameraPose() };
  camera.orbit = { ...camera.orbit, targetRadius: camera.orbit.radius };
  for (const [type, params, outcome, sentence] of [
    ['view.focus', { view: 'View 2' }, { view: 'View 2', label: 'Early' }, 'Selected View 2'],
    ['view.remove', { view: 'View 2' }, { view: 'View 2', label: 'Early' }, 'Removed View 2'],
    ['view.embedding.cycle', { view: 'View 2', dimension: 2 }, { embedding: 't-SNE', label: 'Early' }, 'Showed t-SNE'],
    ['camera.set', { view: 'View 2', camera }, { view: 'View 2', label: 'Early' }, 'Moved the camera'],
    ['camera.reset', { view: 'View 2' }, { label: 'Early' }, 'Reset the camera'],
    ['camera.navigation.set', { view: 'View 2', mode: 'free' }, { label: 'Early' }, 'Navigation: free-fly'],
  ]) {
    assert.equal(catalog.check(type, params).describe(params, outcome), sentence, type);
  }
});



test('view and camera definitions: names in params, sentences a person reads, one pseudocode line', () => {
  const catalog = getActionCatalog();
  assert.equal(catalog.get('view.focus').params.properties.view.pattern, '^View [1-9][0-9]*$');
  assert.throws(() => catalog.check('view.focus', { view: 'live' }), { code: 'param-pattern' });
  assert.throws(() => catalog.check('view.focus', { view: 'View 0' }), { code: 'param-pattern' });
  assert.throws(() => catalog.check('view.focus', { view: 'snap_1' }), { code: 'param-pattern' });
  assert.throws(() => catalog.check('camera.navigation.set', { view: 'View 1', mode: 'fly' }), { code: 'param-not-listed' });
  assert.throws(
    () => catalog.check('view.embedding.set', { view: 'View 1', embedding: { key: 'X_umap', columns: [0, 0] } }),
    { code: 'param-item-twice' }
  );
  const camera = { navigationMode: 'orbit', ...createDefaultCameraPose() };
  camera.orbit = { ...camera.orbit, targetRadius: camera.orbit.radius };
  assert.equal(catalog.check('camera.set', { view: 'View 2', camera }).type, 'camera.set');

  const cases = [
    ['view.keep', {}, { view: 'View 2' }, 'Kept View 2', 'keep_view()'],
    ['view.split', { field: { source: 'obs', key: 'sex' } }, { views: 2 }, 'Split the view by sex', 'split_view("sex")'],
    ['view.split', { field: { source: 'obs', key: 'sex' }, categories: ['F'] }, { views: 1 }, 'Split the view by sex', 'split_view("sex", categories=["F"])'],
    ['view.remove', { view: 'View 1' }, null, 'Removed View 1', 'remove_view("View 1")'],
    ['view.clear', {}, { views: 2 }, 'Removed kept views', 'clear_views()'],
    ['view.layout.set', { layout: 'single' }, null, 'Views: one at a time', 'set_view_layout("single")'],
    ['view.focus', { view: 'View 3' }, null, 'Selected View 3', 'select_view("View 3")'],
    ['view.cameras.link', { linked: true }, null, 'Cameras: linked', 'link_cameras(True)'],
    ['view.embedding.set', { view: 'View 1', embedding: { key: 'X_pca', columns: [0, 1] } }, null,
      'Showed obsm["X_pca"] [0, 1]', 'show_embedding("View 1", "X_pca", [0, 1])'],
    // Shown, it is named as the picker names it, not by its key and columns.
    ['view.embedding.set', { view: 'View 2', embedding: { key: 'X_umap_2d', columns: [0, 1] } }, { view: 'View 2', embedding: 'UMAP · 2D' },
      'Showed UMAP · 2D', 'show_embedding("View 2", "X_umap_2d", [0, 1])'],
    ['view.embedding.cycle', { view: 'View 2', dimension: 2 }, { embedding: 't-SNE' }, 'Showed t-SNE', 'next_embedding("View 2", 2)'],
    ['cells.visibility.set', { cells: [3, 1], visible: false }, { cells: 2 }, 'Hid 2 cells', 'set_visibility(<2 cells>, visible=False)'],
    ['camera.set', { view: 'View 2', camera }, null, 'Moved the camera', 'set_camera("View 2", <camera>)'],
    ['camera.reset', { view: 'View 1' }, null, 'Reset the camera', 'reset_camera("View 1")'],
    ['camera.navigation.set', { view: 'View 1', mode: 'free' }, null, 'Navigation: free-fly', 'set_navigation_mode("View 1", "free")'],
    ['display.reset', {}, null, 'Reset the display', 'reset_display()'],
  ];
  for (const [type, params, outcome, sentence, code] of cases) {
    const definition = catalog.check(type, params);
    assert.equal(definition.describe(params, outcome), sentence, type);
    assert.equal(definition.code(params), code, type);
  }
  // A camera gesture and the gestures after it on the same view are one step;
  // clicking through panes is one step.
  assert.equal(catalog.get('camera.set').coalesce({ view: 'View 2', camera }), 'View 2');
  assert.equal(catalog.get('view.focus').coalesce({ view: 'View 1' }), 'focus');
  assert.deepEqual(catalog.get('view.keep').touches, ['views', 'active-field', 'filters', 'colors', 'visibility', 'camera']);
  assert.deepEqual(catalog.get('display.reset').touches, ['camera', 'settings']);
});

function createControl({ checked = false, value = '' } = {}) {
  const listeners = new Map();
  return {
    checked,
    style: {},
    value,
    addEventListener(type, listener, options = {}) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(listener);
      options.signal?.addEventListener('abort', () => {
        listeners.set(type, listeners.get(type).filter(candidate => candidate !== listener));
      }, { once: true });
    },
    blur() {},
    dispatch(type) {
      for (const listener of [...(listeners.get(type) ?? [])]) listener({ target: this });
    },
  };
}

function cameraAt(radius, mode = 'orbit') {
  const pose = createDefaultCameraPose();
  return { navigationMode: mode, orbit: { ...pose.orbit, radius, targetRadius: radius }, freefly: pose.freefly };
}

/** The Navigation panel over a viewer of a live view and one kept view. */
function mountCameraControls(t) {
  const dom = {};
  for (const key of [
    'freeflyControls', 'orbitControls', 'planarControls', 'lookSensitivityDisplay', 'moveSpeedDisplay',
    'invertLookCheckbox', 'projectilesEnabledCheckbox', 'pointerLockCheckbox', 'orbitKeySpeedDisplay',
    'planarPanSpeedDisplay', 'orbitReverseCheckbox', 'showOrbitAnchorCheckbox', 'planarZoomToCursorCheckbox',
    'planarInvertAxesCheckbox',
  ]) dom[key] = createControl();
  dom.navigationModeSelect = createControl({ value: 'orbit' });
  dom.lookSensitivityInput = createControl({ value: '10' });
  dom.moveSpeedInput = createControl({ value: '100' });
  dom.orbitKeySpeedInput = createControl({ value: '50' });
  dom.planarPanSpeedInput = createControl({ value: '50' });

  const calls = [];
  const presented = new Set();
  const modes = new Map([['live', 'orbit'], ['snap_1', 'orbit']]);
  const cameras = new Map([['live', cameraAt(3)], ['snap_1', cameraAt(4)]]);
  const dimensions = new Map([['live', 3], ['snap_1', 3]]);
  const viewer = {
    focusedViewId: 'live',
    ...fakeViews({ snapshots: ['snap_1'] }),
    getFocusedViewId() { return this.focusedViewId; },
    getNavigationMode() { return modes.get(this.focusedViewId); },
    getViewNavigationMode: viewId => modes.get(viewId),
    getCamerasLocked: () => false,
    getViewCameraState: viewId => structuredClone(cameras.get(viewId)),
    getViewDimension: viewId => dimensions.get(viewId),
    setNavigationMode(mode) { calls.push(['setNavigationMode', mode]); modes.set(this.focusedViewId, mode); },
    setViewNavigationMode(viewId, mode) { calls.push(['setViewNavigationMode', viewId, mode]); modes.set(viewId, mode); },
    setViewCameraState(viewId, camera) { calls.push(['setViewCameraState', viewId, camera]); cameras.set(viewId, structuredClone(camera)); },
    resetCamera() { calls.push(['resetCamera']); },
    // The default framing of the cells the view shows: their reach is the test's to change.
    reach: 1.3,
    getDefaultCameraState(viewId) {
      const { orbit, freefly } = createDefaultCameraPose(dimensions.get(viewId) === 3 ? this.reach : null);
      return { navigationMode: modes.get(viewId), orbit: { ...orbit, targetRadius: orbit.radius }, freefly };
    },
    // Cells are open, and every view shows a layout, until a test takes them away.
    pointCount: 40,
    getPointCount() { return this.pointCount; },
    layoutless: new Set(),
    hasLayout(viewId) { return !this.layoutless.has(viewId); },
    moving: false,
    isCameraInMotion() { return this.moving; },
    stopInertia() { calls.push(['stopInertia']); this.moving = false; },
    onPresentedViewStateChanged(listener) {
      presented.add(listener);
      return () => presented.delete(listener);
    },
    publish(event) { for (const listener of [...presented]) listener(event); },
  };
  for (const method of [
    'setInvertLookX', 'setInvertLookY', 'setLookSensitivity', 'setMoveSpeed', 'setOrbitInvertRotation',
    'setOrbitKeySpeed', 'setPlanarInvertAxes', 'setPlanarPanSpeed', 'setPlanarZoomToCursor',
    'setPointerLockChangeHandler', 'setPointerLockEnabled', 'setProjectilesEnabled', 'setShowOrbitAnchor',
  ]) viewer[method] = (...args) => calls.push([method, ...args]);
  viewer.isProjectileSpatialIndexReady = () => true;

  const badgeCalls = [];
  const controls = initCameraControls({
    viewer,
    dom,
    callbacks: { onViewBadgesMaybeChanged: () => badgeCalls.push('badges') },
  });
  t.after(() => controls.destroy());
  calls.length = 0;
  return { badgeCalls, calls, cameras, controls, dimensions, dom, modes, presented, viewer };
}

test('camera actions act on the view they name; a bad name or camera is refused and changes nothing', async t => {
  const { badgeCalls, calls, cameras, dom, modes, viewer } = mountCameraControls(t);
  const actions = getActions();

  // The focused view's mode is the panel's: select, settings box, pointer.
  await actions.dispatch('camera.navigation.set', { view: 'View 1', mode: 'planar' });
  assert.deepEqual(calls, [['setNavigationMode', 'planar'], ['setPointerLockEnabled', false]]);
  assert.equal(dom.navigationModeSelect.value, 'planar');
  // Another view's mode is its own.
  calls.length = 0;
  await actions.dispatch('camera.navigation.set', { view: 'View 2', mode: 'free' });
  assert.deepEqual(calls, [['setViewNavigationMode', 'snap_1', 'free']]);
  assert.equal(modes.get('snap_1'), 'free');
  assert.equal(dom.navigationModeSelect.value, 'planar', 'the panel shows the focused view');
  assert.equal(badgeCalls.length, 2);

  calls.length = 0;
  const camera = cameraAt(9, 'planar');
  const { outcome } = await actions.dispatch('camera.set', { view: 'View 2', camera });
  assert.deepEqual(outcome, { view: 'View 2' });
  assert.deepEqual(cameras.get('snap_1'), camera);

  // Reset: the focused view through the viewer's own reset (it also lets go
  // of the pointer and the projectiles); another view to the starting pose
  // in its own mode.
  calls.length = 0;
  await actions.dispatch('camera.reset', { view: 'View 1' });
  assert.deepEqual(calls, [['resetCamera']]);
  calls.length = 0;
  await actions.dispatch('camera.reset', { view: 'View 2' });
  assert.deepEqual(cameras.get('snap_1'), viewer.getDefaultCameraState('snap_1'));
  assert.equal(cameras.get('snap_1').navigationMode, 'free');

  calls.length = 0;
  await assert.rejects(actions.dispatch('camera.reset', { view: 'View 3' }), { code: 'no-such-view' });
  // A view that places no cell (no embedding yet) has no framing to reset to.
  viewer.layoutless.add('live');
  await assert.rejects(actions.dispatch('camera.reset', { view: 'View 1' }), {
    name: 'ActionRefused', code: 'no-positions', message: noEmbeddingTo('reset the camera'),
  });
  // With no dataset open the way on is to open one, not to compute an embedding.
  viewer.pointCount = 0;
  await assert.rejects(actions.dispatch('camera.reset', { view: 'View 1' }), {
    name: 'ActionRefused', code: 'no-positions', message: noDatasetOpenTo('reset the camera'),
  });
  viewer.pointCount = 40;
  viewer.layoutless.delete('live');
  const flat = cameraAt(1);
  flat.orbit.radius = 0;
  await assert.rejects(actions.dispatch('camera.set', { view: 'View 1', camera: flat }), { code: 'param-too-small' });
  assert.deepEqual(calls, []);
});

test('Reset returns each view to the camera the dataset opened with, in its own mode; another dimension takes the default framing', async t => {
  const { calls, cameras, controls, dimensions, modes, viewer } = mountCameraControls(t);
  const actions = getActions();
  // The dataset's starting view (its session or preset) put these cameras.
  const openedLive = cameraAt(2.25);
  openedLive.orbit.theta = 0.55;
  cameras.set('live', structuredClone(openedLive));
  controls.captureOpenedCameras();

  cameras.set('live', cameraAt(7));
  cameras.set('snap_1', cameraAt(9));
  modes.set('snap_1', 'free');
  await actions.dispatch('camera.reset', { view: 'View 1' });
  await actions.dispatch('camera.reset', { view: 'View 2' });
  assert.deepEqual(cameras.get('live'), openedLive);
  assert.deepEqual(cameras.get('snap_1'), { ...cameraAt(4), navigationMode: 'free' });
  // The focused view lets go of the pointer and the projectiles first.
  assert.deepEqual(calls.map(([name, viewId]) => [name, viewId]), [
    ['resetCamera', undefined], ['setViewCameraState', 'live'], ['setViewCameraState', 'snap_1'],
  ]);

  // In a dimension the dataset did not open in, the default framing.
  dimensions.set('live', 2);
  cameras.set('live', cameraAt(7));
  calls.length = 0;
  await actions.dispatch('camera.reset', { view: 'View 1' });
  assert.deepEqual(calls, [['resetCamera']]);
  dimensions.set('snap_1', 1);
  await actions.dispatch('camera.reset', { view: 'View 2' });
  assert.deepEqual(cameras.get('snap_1'), viewer.getDefaultCameraState('snap_1'));

  // A view that opened on the default framing goes back to it, of the cells open now.
  dimensions.set('snap_1', 3);
  modes.set('snap_1', 'orbit');
  cameras.set('snap_1', viewer.getDefaultCameraState('snap_1'));
  controls.captureOpenedCameras();
  viewer.reach = 1.6;
  await actions.dispatch('camera.reset', { view: 'View 2' });
  assert.deepEqual(cameras.get('snap_1'), viewer.getDefaultCameraState('snap_1'));

  // Another scene of the opened dimension (the Benchmark's synthetic cells) opened with no camera of its own.
  dimensions.set('live', 3);
  cameras.set('live', cameraAt(7));
  controls.forgetOpenedCameras();
  calls.length = 0;
  await actions.dispatch('camera.reset', { view: 'View 1' });
  assert.deepEqual(calls, [['resetCamera']]);
});

test('the mode select dispatches camera.navigation.set for the focused view, with its exact value', async t => {
  const { calls, dom, viewer } = mountCameraControls(t);
  const dispatched = [];
  t.after(getActions().subscribe(event => {
    if (event.kind === 'start') dispatched.push([event.type, event.params]);
  }));
  viewer.focusedViewId = 'snap_1';
  dom.navigationModeSelect.value = 'free';
  dom.navigationModeSelect.dispatch('change');
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(dispatched, [['camera.navigation.set', { view: 'View 2', mode: 'free' }]]);
  assert.deepEqual(calls, [['setNavigationMode', 'free']]);
});

test('Orbit\'s and Planar\'s Keyboard speed read on one scale: the share of the mode\'s fastest, 1.00× at the right end', t => {
  const { calls, dom } = mountCameraControls(t);
  const move = (input, value) => {
    dom[input].value = value;
    dom[input].dispatch('input');
  };
  move('orbitKeySpeedInput', '100');
  move('planarPanSpeedInput', '100');
  assert.deepEqual([dom.orbitKeySpeedDisplay.textContent, dom.planarPanSpeedDisplay.textContent], ['1.00×', '1.00×']);
  move('orbitKeySpeedInput', '40');
  move('planarPanSpeedInput', '1');
  assert.deepEqual([dom.orbitKeySpeedDisplay.textContent, dom.planarPanSpeedDisplay.textContent], ['0.40×', '0.13×']);
  // What each mode's viewer takes is its own multiplier, unchanged.
  const planar = calls.filter(([name]) => name === 'setPlanarPanSpeed').map(([, value]) => value);
  assert.deepEqual(planar.map(value => Number(value.toFixed(6))), [0.0075, 0.001]);
});

test('a camera gesture is one observed camera.set naming the view and the camera it settled at', async t => {
  const { presented, viewer, controls } = mountCameraControls(t);
  const observed = [];
  const actions = getActions();
  actions.setRecorder({
    before: async () => null,
    after: async () => null,
    failed: async () => {},
    async observed({ definition, params, meta, outcome }) {
      observed.push([definition.type, params, meta.origin, outcome]);
      return null;
    },
  });
  t.after(() => actions.setRecorder(null));

  viewer.focusedViewId = 'snap_1';
  // A gesture's burst, other publications and the settle: one record.
  viewer.publish({ reason: 'camera-changing', viewId: 'snap_1' });
  viewer.publish({ reason: 'camera', viewId: 'snap_1' });
  viewer.publish({ reason: 'camera-settled', viewId: 'snap_1' });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(observed, [['camera.set', { view: 'View 2', camera: cameraAt(4) }, 'user', null]]);
  // A named view's gesture: its step says the name (the outcome's label).
  viewer.names.set('snap_1', 'Early');
  viewer.publish({ reason: 'camera-changing', viewId: 'snap_1' });
  viewer.publish({ reason: 'camera-settled', viewId: 'snap_1' });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(observed.at(-1), ['camera.set', { view: 'View 2', camera: cameraAt(4) }, 'user', { label: 'Early' }]);
  observed.pop();
  viewer.names.delete('snap_1');

  // A settle for a view no longer open records nothing and throws nothing.
  const errors = [];
  const originalError = console.error;
  console.error = (...args) => errors.push(args);
  try {
    viewer.publish({ reason: 'camera-settled', viewId: 'snap_9' });
  } finally {
    console.error = originalError;
  }
  assert.equal(observed.length, 1);
  assert.equal(errors.length, 1);

  controls.destroy();
  assert.equal(presented.size, 0);
  for (const type of ['camera.set', 'camera.reset', 'camera.navigation.set']) {
    assert.equal(actions.provided(type), false, `${type} is withdrawn with the panel`);
  }
});

test('an action on the cameras that starts while the camera still moves records the gesture first, stopped where it is', async t => {
  const { calls, viewer, controls } = mountCameraControls(t);
  const order = [];
  const actions = getActions();
  actions.setRecorder({
    async before({ definition }) { order.push(['before', definition.type]); return null; },
    after: async () => null,
    failed: async () => {},
    async observed({ definition, params }) {
      order.push(['observed', definition.type, params.view]);
      return null;
    },
  });
  t.after(() => actions.setRecorder(null));

  // At rest: an action on the cameras starts as it is.
  await actions.dispatch('camera.navigation.set', { view: 'View 1', mode: 'planar' });
  assert.deepEqual(order, [['before', 'camera.navigation.set']]);
  assert.equal(calls.some(([name]) => name === 'stopInertia'), false);

  // Still gliding (W pressed, O right after it): the glide stops where it is
  // shown and is recorded before the action's history step begins.
  order.length = 0;
  calls.length = 0;
  viewer.moving = true;
  await actions.dispatch('camera.navigation.set', { view: 'View 1', mode: 'orbit' });
  assert.deepEqual(order, [['observed', 'camera.set', 'View 1'], ['before', 'camera.navigation.set']]);
  assert.deepEqual(calls[0], ['stopInertia']);

  // An action on other state, a read, and the history's own re-application
  // of a step leave a moving camera alone.
  order.length = 0;
  calls.length = 0;
  viewer.moving = true;
  t.after(actions.provide('layout.theme.set', () => null));
  await actions.dispatch('layout.theme.set', { theme: 'dark' });
  await actions.dispatch('camera.navigation.set', { view: 'View 1', mode: 'planar' }, { origin: 'replay', internal: true, rewrite: 's1' });
  assert.deepEqual(order, [['before', 'layout.theme.set'], ['before', 'camera.navigation.set']]);
  assert.equal(calls.some(([name]) => name === 'stopInertia'), false);

  controls.destroy();
  order.length = 0;
  await assert.rejects(actions.dispatch('camera.reset', { view: 'View 1' }), { code: 'action-not-provided' });
  assert.equal(viewer.moving, true, 'a closed panel stops nothing');
});

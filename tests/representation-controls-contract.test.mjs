/**
 * The line "Map" of the selected view, and the keyboard's 1/2/3 gesture
 * (`ui/modules/representation-controls.js`).
 *
 * The line holds what there is to choose and nothing else: 2D and 3D while the
 * map shown has both, the menu of every enabled representation, grouped by
 * dimension, while one is on that no button shows, and what is offered while
 * no view shows a map. It edits the view selected in Compare views; its label
 * says which view. Keys 1, 2 and 3 show a dimension's default in the selected view
 * and, pressed again, step through that dimension's other representations; a
 * short notice names what is shown and its place in the cycle.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { getNotificationCenter } from '../assets/js/app/notification-center.js';
import { getActions } from '../assets/js/app/actions/index.js';
import {
  initRepresentationControls,
  representationOptionTitle,
} from '../assets/js/app/ui/modules/representation-controls.js';
import { representationOptionText } from '../assets/js/data/representation-names.js';
import { noDatasetOpenTo } from '../assets/js/words/no-dataset.js';
import { MAKE_ONE, NO_EMBEDDING_ON, NO_EMBEDDING_YET, noEmbeddingTo, showStored } from '../assets/js/app/compute/no-embedding.js';

function createDeferred() {
  let reject;
  let resolve;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    reject = rejectPromise;
    resolve = resolvePromise;
  });
  return { promise, reject, resolve };
}

const REPRESENTATIONS = Object.freeze([
  Object.freeze({ layoutKey: 'X_umap_3d', dimension: 3, name: 'UMAP', label: 'UMAP', isDefault: true, ref: { key: 'X_umap', columns: [0, 1, 2] } }),
  Object.freeze({ layoutKey: 'X_pca', dimension: 2, name: 'PCA (unintegrated)', label: 'PCA (unintegrated)', isDefault: false, ref: { key: 'X_pca', columns: [0, 1] } }),
  Object.freeze({ layoutKey: 'X_umap_2d', dimension: 2, name: 'UMAP', label: 'UMAP', isDefault: true, ref: { key: 'X_umap', columns: [0, 1] } }),
  Object.freeze({ layoutKey: 'X_tsne', dimension: 2, name: 't-SNE', label: 't-SNE', isDefault: false, ref: { key: 'X_tsne', columns: [0, 1] } }),
]);

/** Views as the viewer lists them: the live view and one kept view (View 2). */
const VIEWER = Object.freeze({
  getLiveViewHidden: () => false,
  getFocusedViewId: () => 'snap_1',
  getSnapshotViews: () => [{ id: 'snap_1' }],
  getViewName: () => null,
});

/** Every action dispatched in a test, with its exact params. */
function recordDispatches(t) {
  const events = [];
  const stop = getActions().subscribe(event => {
    if (event.kind === 'start') events.push([event.type, event.params]);
  });
  t.after(stop);
  return events;
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

function installDom(t) {
  const previous = {
    HTMLElement: globalThis.HTMLElement,
    HTMLSelectElement: globalThis.HTMLSelectElement,
  };
  t.after(() => {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  });
  class FakeHTMLElement {}
  class FakeHTMLSelectElement extends FakeHTMLElement {}
  globalThis.HTMLElement = FakeHTMLElement;
  globalThis.HTMLSelectElement = FakeHTMLSelectElement;

  const ownerDocument = {
    createElement(tagName) {
      assert.ok(tagName === 'option' || tagName === 'optgroup', tagName);
      return {
        tagName,
        label: '',
        title: '',
        value: '',
        textContent: '',
        children: [],
        appendChild(child) {
          this.children.push(child);
        },
      };
    },
  };
  const listeners = [];
  const select = Object.assign(new FakeHTMLSelectElement(), {
    ownerDocument,
    groups: [],
    value: '',
    title: '',
    disabled: false,
    addEventListener(type, listener, options) {
      assert.equal(type, 'change');
      listeners.push({ listener, signal: options.signal });
    },
    replaceChildren(...groups) {
      this.groups = groups;
    },
  });
  const element = () => Object.assign(new FakeHTMLElement(), { hidden: true, textContent: '', title: '', addEventListener() {} });
  const dimensions = [2, 3].map(dimension => {
    const attributes = new Map();
    const clicks = [];
    return Object.assign(new FakeHTMLElement(), {
      dataset: { dimension: String(dimension) },
      title: '',
      getAttribute: name => attributes.get(name) ?? null,
      setAttribute: (name, value) => attributes.set(name, value),
      addEventListener(type, listener, options) {
        assert.equal(type, 'click');
        clicks.push({ listener, signal: options.signal });
      },
      click() {
        for (const { listener, signal } of clicks) if (!signal.aborted) listener();
      },
    });
  });
  return {
    dom: {
      line: element(), label: element(), dimensionGroup: element(), dimensions, select,
      none: element(), offers: element(), showStored: element(), make: element(), after: element(),
    },
    fireChange(value) {
      select.value = value;
      for (const { listener, signal } of listeners) {
        if (!signal.aborted) listener();
      }
    },
    listeners,
  };
}

function captureNotifications(t) {
  const notifications = getNotificationCenter();
  const original = {
    dismiss: notifications.dismiss,
    error: notifications.error,
    hasNotification: notifications.hasNotification,
    info: notifications.info,
  };
  const events = [];
  let nextId = 1;
  const open = new Set();
  notifications.info = (message, options) => {
    const id = `n${nextId++}`;
    open.add(id);
    events.push(['info', message, options]);
    return id;
  };
  notifications.error = (message, options) => {
    events.push(['error', message, options]);
    return `n${nextId++}`;
  };
  notifications.hasNotification = id => open.has(id);
  notifications.dismiss = id => {
    open.delete(id);
    events.push(['dismiss', id]);
  };
  t.after(() => Object.assign(notifications, original));
  return events;
}

function createState({ layoutKey = 'X_umap_2d', representations = REPRESENTATIONS, pointCount = 40 } = {}) {
  const listeners = new Map();
  const calls = [];
  const state = {
    /** The signal each change was given, in call order. */
    signals: [],
    /** Set: every change waits until its signal stops it (a change given no signal refuses). */
    holdUntilStopped: false,
    pointCount,
    activeViewId: 'snap_1',
    layouts: new Map([['live', 'X_umap_3d'], ['snap_1', layoutKey]]),
    representations,
    pending: null,
    storedMap: null,
    getStoredEmbeddingToShow() {
      return this.storedMap;
    },
    getActiveViewId() {
      return this.activeViewId;
    },
    getEnabledRepresentations() {
      return this.representations;
    },
    getViewLayoutKey(viewId) {
      if (!this.layouts.has(viewId)) {
        throw Object.assign(new RangeError(`Layout state is not published for view "${viewId}".`), { code: 'layout-state-unpublished' });
      }
      return this.layouts.get(viewId);
    },
    on(name, listener) {
      listeners.set(name, listener);
      return () => listeners.delete(name);
    },
    requireEmbeddingShown(ref) {
      const shown = this.representations.find(item => (
        item.ref.key === ref.key && item.ref.columns.join() === ref.columns.join()
      ));
      if (shown === undefined) throw new RangeError(`This dataset cannot plot obsm['${ref.key}'].`);
      return shown.layoutKey;
    },
    async setViewEmbeddingRef(viewId, ref, { signal = null } = {}) {
      calls.push(['setViewEmbeddingRef', viewId, ref]);
      await this.held(signal);
      if (this.pending !== null) await this.pending;
      const layoutKey = this.requireEmbeddingShown(ref);
      this.layouts.set(viewId, layoutKey);
      return layoutKey;
    },
    async showDefaultRepresentation(viewId, dimension, { signal = null } = {}) {
      calls.push(['showDefaultRepresentation', viewId, dimension]);
      await this.held(signal);
      const shown = this.representations.find(item => item.dimension === dimension && item.isDefault);
      this.layouts.set(viewId, shown.layoutKey);
      return shown.layoutKey;
    },
    async cycleRepresentation(viewId, dimension, { signal = null } = {}) {
      calls.push(['cycleRepresentation', viewId, dimension]);
      await this.held(signal);
      if (this.pending !== null) await this.pending;
      const choices = this.representations
        .filter(item => item.dimension === dimension)
        .map(item => item.layoutKey);
      const current = this.layouts.get(viewId);
      const next = choices.includes(current)
        ? choices[(choices.indexOf(current) + 1) % choices.length]
        : this.representations.find(item => item.dimension === dimension && item.isDefault).layoutKey;
      this.layouts.set(viewId, next);
      return { layoutKey: next, position: choices.indexOf(next) + 1, count: choices.length };
    },
    /** A change's coordinates, read until the change's signal stops it (`holdUntilStopped`). */
    held(signal) {
      this.signals.push(signal);
      if (!this.holdUntilStopped) return Promise.resolve();
      if (signal === null) return Promise.reject(new Error('the change was given no signal'));
      return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    },
  };
  return { calls, listeners, state };
}

/** The menu as it is read: a map with both dimensions by its name, then each dimension's others under its heading. */
function menuOf(select) {
  return select.groups.map(entry => (entry.children.length === 0 ? entry.textContent : {
    label: entry.label,
    options: entry.children.map(option => option.textContent),
  }));
}

test('option text names the representation and its dimension; the title says what it is read from', () => {
  assert.equal(representationOptionText(REPRESENTATIONS[1]), 'PCA (unintegrated) · 2D');
  assert.equal(
    representationOptionTitle(REPRESENTATIONS[0]),
    'The 3D default of this dataset (UMAP).'
  );
  assert.equal(
    representationOptionTitle(REPRESENTATIONS[3]),
    'A 2D embedding of this dataset (t-SNE).'
  );
});

test('the menu has one entry for a map in both dimensions and every other one by its dimension, and the line names the view it edits', t => {
  const { dom } = installDom(t);
  const { state } = createState();
  const controls = initRepresentationControls({
    state,
    viewer: VIEWER,
    dom,
    callbacks: {
      viewLabel: viewId => (viewId === 'snap_1' ? 'View 2 "Early"' : null),
      onViewBadgesMaybeChanged() {},
    },
  });
  t.after(() => controls.destroy());

  assert.deepEqual([dom.line.hidden, dom.select.hidden, dom.offers.hidden], [false, false, true]);
  assert.deepEqual([dom.label.textContent, dom.label.title], ['View 2 map', 'View 2 "Early"']);
  assert.deepEqual(menuOf(dom.select), ['UMAP', { label: '2D', options: ['PCA (unintegrated) · 2D', 't-SNE · 2D'] }]);
  assert.equal(dom.select.value, 'X_umap_2d');
  assert.equal(dom.select.title, 'The 2D default of this dataset (UMAP).');
  assert.equal(dom.select.disabled, false);

  // One view open: the line edits "the" view.
  state.activeViewId = 'live';
  controls.render();
  assert.equal(dom.label.textContent, 'Map');
  assert.equal(dom.select.value, 'X_umap_3d');

  // No dataset layout published, or nothing enabled: nothing to pick.
  state.layouts.delete('live');
  controls.render();
  assert.equal(dom.line.hidden, true);
  assert.deepEqual(dom.select.groups, []);
  state.layouts.set('live', 'X_umap_3d');
  state.representations = [];
  controls.render();
  assert.equal(dom.line.hidden, true);
});

test('2D and 3D are offered for the map shown while it has both, and a press shows that map in the other dimension', async t => {
  const { dom } = installDom(t);
  const dispatched = recordDispatches(t);
  const { state } = createState();
  const controls = initRepresentationControls({
    state,
    viewer: VIEWER,
    dom,
    callbacks: { viewLabel: () => null, onViewBadgesMaybeChanged() {} },
  });
  t.after(() => controls.destroy());
  const [flat, deep] = dom.dimensions;
  const pressed = () => dom.dimensions.map(button => button.getAttribute('aria-pressed'));
  const settled = () => new Promise(resolve => setImmediate(resolve));

  assert.equal(dom.dimensionGroup.hidden, false);
  assert.deepEqual(pressed(), ['true', 'false']);
  assert.equal(deep.title, 'UMAP · 3D (key 3)');
  // The dimension shown already: nothing to do, no step.
  flat.click();
  await settled();
  assert.deepEqual(dispatched, []);
  deep.click();
  // Pressed while the first switch is under way: done after it, not dropped.
  flat.click();
  await settled();
  await settled();
  assert.deepEqual(dispatched.map(([type, params]) => [type, params.dimension]), [['view.embedding.default', 3], ['view.embedding.default', 2]]);
  assert.deepEqual(pressed(), ['true', 'false']);
  deep.click();
  assert.deepEqual(pressed(), ['false', 'true'], 'the one pressed, while its map is still to come');
  await settled();
  assert.equal(state.layouts.get('snap_1'), 'X_umap_3d');
  assert.deepEqual(pressed(), ['false', 'true']);

  // t-SNE has no 3D one: UMAP's is another map, and the menu's to offer.
  state.layouts.set('snap_1', 'X_tsne');
  controls.render();
  assert.deepEqual([dom.line.hidden, dom.dimensionGroup.hidden, dom.select.hidden], [false, true, false]);
  assert.deepEqual(dom.select.groups[0].value, 'X_umap_2d', 'from a flat map UMAP is shown flat');

  // A map that is not its dimension's default goes to its own other dimension, by its name.
  const phate = [2, 3].map(dimension => ({
    layoutKey: `X_phate_${dimension}d`, dimension, name: 'PHATE', label: 'PHATE', isDefault: false,
    ref: { key: `X_phate_${dimension}d`, columns: [0, 1, 2].slice(0, dimension) },
  }));
  state.representations = [...REPRESENTATIONS, ...phate];
  state.layouts.set('snap_1', 'X_phate_2d');
  controls.render();
  assert.equal(deep.title, 'PHATE · 3D', 'the key 3 shows UMAP');
  dispatched.length = 0;
  deep.click();
  await settled();
  assert.deepEqual(dispatched, [['view.embedding.set', { view: 'View 2', embedding: { key: 'X_phate_3d', columns: [0, 1, 2] } }]]);
});

test('the line holds what there is to choose and nothing else', t => {
  const { dom } = installDom(t);
  const { state } = createState();
  const controls = initRepresentationControls({
    state,
    viewer: VIEWER,
    dom,
    callbacks: { viewLabel: () => null, onViewBadgesMaybeChanged() {} },
  });
  t.after(() => controls.destroy());
  const [deep, pca, flat] = REPRESENTATIONS;
  const parts = representations => {
    state.representations = representations;
    controls.render();
    return { line: !dom.line.hidden, buttons: !dom.dimensionGroup.hidden, menu: !dom.select.hidden };
  };
  assert.deepEqual(parts([flat]), { line: false, buttons: false, menu: false }, 'one map');
  assert.deepEqual(parts([deep, flat]), { line: true, buttons: true, menu: false }, 'one map in 2D and in 3D');
  assert.deepEqual(parts([pca, flat]), { line: true, buttons: false, menu: true }, 'two flat maps');
  assert.deepEqual(parts([deep, pca, flat]), { line: true, buttons: true, menu: true }, 'both');
  // Two flat arrays of one name: the default is the 3D one's other dimension, the older one a map of its own.
  const keyed = { ...flat, name: 'UMAP (X_umap_2d)', ref: { key: 'X_umap_2d', columns: [0, 1] } };
  const older = { ...flat, layoutKey: 'X_umap', name: 'UMAP (X_umap)', isDefault: false, ref: { key: 'X_umap', columns: [0, 1] } };
  assert.deepEqual(parts([deep, older, keyed]), { line: true, buttons: true, menu: true });
  assert.deepEqual(menuOf(dom.select), ['UMAP', { label: '2D', options: ['UMAP (X_umap) · 2D'] }]);
  state.layouts.set('snap_1', 'X_umap');
  assert.deepEqual(parts([deep, older, keyed]), { line: true, buttons: false, menu: true });
  // A 1D one is no button's: it stays in the menu, and UMAP is shown flat from it.
  const line = { ...flat, layoutKey: 'X_umap_1d', dimension: 1, ref: { key: 'X_umap_1d', columns: [0] } };
  state.layouts.set('snap_1', 'X_umap_1d');
  assert.deepEqual(parts([deep, flat, line]), { line: true, buttons: false, menu: true });
  assert.deepEqual(menuOf(dom.select), ['UMAP', { label: '1D', options: ['UMAP · 1D'] }]);
  assert.equal(dom.select.groups[0].value, 'X_umap_2d');
});

test('while no view shows a map the line says so and offers the stored one and a new one, as the line on the plot does', t => {
  const { dom } = installDom(t);
  const { state } = createState({ representations: [] });
  const controls = initRepresentationControls({
    state,
    viewer: VIEWER,
    dom,
    callbacks: { viewLabel: () => null, onViewBadgesMaybeChanged() {} },
  });
  t.after(() => controls.destroy());
  controls.setPositions('no-dataset');
  assert.equal(dom.line.hidden, true, 'no dataset is another state');
  controls.setPositions('no-embedding');
  assert.deepEqual([dom.line.hidden, dom.none.hidden, dom.offers.hidden, dom.showStored.hidden], [false, false, false, true]);
  assert.deepEqual([dom.none.textContent, dom.make.textContent], [NO_EMBEDDING_YET, MAKE_ONE]);
  assert.deepEqual([dom.dimensionGroup.hidden, dom.select.hidden], [true, true]);
  // Another dataset: its file stores one that is not on.
  state.storedMap = { key: 'coords', columns: [0, 1] };
  controls.setPositions('no-embedding');
  assert.deepEqual([dom.none.textContent, dom.showStored.hidden, dom.showStored.textContent], [NO_EMBEDDING_ON, false, showStored('coords')]);
  // A map is made: the line has nothing left to say.
  state.representations = [REPRESENTATIONS[2]];
  controls.setPositions('shown');
  assert.deepEqual([dom.line.hidden, dom.none.hidden, dom.offers.hidden], [true, true, true]);
});

test('choosing a representation is the view.embedding.set action of the selected view', async t => {
  const { dom, fireChange } = installDom(t);
  const events = captureNotifications(t);
  const dispatched = recordDispatches(t);
  const { calls, state } = createState();
  let badgeCalls = 0;
  const controls = initRepresentationControls({
    state,
    viewer: VIEWER,
    dom,
    callbacks: {
      viewLabel: () => 'View 2',
      onViewBadgesMaybeChanged() {
        badgeCalls += 1;
      },
    },
  });
  t.after(() => controls.destroy());

  const switching = createDeferred();
  state.pending = switching.promise;
  fireChange('X_tsne');
  // While the view loads, the picker cannot start a second switch.
  assert.equal(dom.select.disabled, true);
  assert.equal(dom.select.title, 'another embedding is being shown; try again once it is');
  await settle();
  assert.equal(dom.select.value, 'X_tsne', 'it names the one chosen, not the one still shown');
  assert.deepEqual(dispatched, [
    ['view.embedding.set', { view: 'View 2', embedding: { key: 'X_tsne', columns: [0, 1] } }],
  ]);
  assert.deepEqual(calls, [
    ['setViewEmbeddingRef', 'snap_1', { key: 'X_tsne', columns: [0, 1] }],
  ]);
  switching.resolve();
  await settle();
  assert.equal(dom.select.disabled, false);
  assert.equal(dom.select.value, 'X_tsne');
  assert.equal(badgeCalls, 1);
  assert.deepEqual(events, []);

  // A refused switch says why and shows what the view still shows.
  state.pending = null;
  state.setViewEmbeddingRef = async () => {
    throw new RangeError('X_pca is not enabled for this dataset.');
  };
  fireChange('X_pca');
  await settle();
  assert.deepEqual(events, [
    ['error', 'X_pca is not enabled for this dataset.', { category: 'dimension' }],
  ]);
  assert.equal(dom.select.value, 'X_tsne');
  assert.equal(badgeCalls, 1);
});

test('an embedding without a data mapping name is chosen by its dimension when it is the default, else refused', async t => {
  const { dom, fireChange } = installDom(t);
  const events = captureNotifications(t);
  const dispatched = recordDispatches(t);
  const unnamed = [
    { layoutKey: '2d', dimension: 2, name: 'Generated', label: 'Generated', isDefault: true, ref: null },
    { layoutKey: 'extra', dimension: 2, name: 'Extra', label: 'Extra', isDefault: false, ref: null },
  ];
  const { calls, state } = createState({ layoutKey: 'extra', representations: unnamed });
  const controls = initRepresentationControls({
    state,
    viewer: VIEWER,
    dom,
    callbacks: { viewLabel: () => 'View 2', onViewBadgesMaybeChanged() {} },
  });
  t.after(() => controls.destroy());

  fireChange('2d');
  await settle();
  assert.deepEqual(dispatched, [['view.embedding.default', { view: 'View 2', dimension: 2 }]]);
  assert.deepEqual(calls, [['showDefaultRepresentation', 'snap_1', 2]]);
  assert.deepEqual(events, []);

  fireChange('extra');
  await settle();
  assert.equal(dispatched.length, 1, 'nothing is dispatched for an embedding a step cannot name');
  assert.deepEqual(events, [[
    'error',
    'Extra has no data mapping name a step could record; the 2 key steps through it.',
    { category: 'dimension' },
  ]]);
  assert.equal(dom.select.value, '2d');
});

test('agents and replays name the view and the embedding; unknown names are refused with a sentence', async t => {
  const { dom } = installDom(t);
  captureNotifications(t);
  const { calls, state } = createState();
  const controls = initRepresentationControls({
    state,
    viewer: VIEWER,
    dom,
    callbacks: { viewLabel: () => 'View 2', onViewBadgesMaybeChanged() {} },
  });
  t.after(() => controls.destroy());
  const actions = getActions();

  const set = await actions.dispatch('view.embedding.set', { view: 'View 1', embedding: { key: 'X_pca', columns: [0, 1] } });
  // Named as the picker names it, so the step says which (two embeddings may share a name).
  assert.deepEqual(set.outcome, { view: 'View 1', embedding: 'PCA (unintegrated) · 2D' });
  assert.equal(state.layouts.get('live'), 'X_pca');
  const shown = await actions.dispatch('view.embedding.default', { view: 'View 2', dimension: 3 });
  assert.deepEqual(shown.outcome, { view: 'View 2', embedding: 'UMAP' });
  assert.equal(state.layouts.get('snap_1'), 'X_umap_3d');
  const cycled = await actions.dispatch('view.embedding.cycle', { view: 'View 2', dimension: 2 });
  assert.deepEqual(cycled.outcome, { view: 'View 2', embedding: 'UMAP', position: 2, count: 3 });
  assert.deepEqual(calls.map(call => call[0]), ['setViewEmbeddingRef', 'showDefaultRepresentation', 'cycleRepresentation']);

  await assert.rejects(
    actions.dispatch('view.embedding.set', { view: 'View 3', embedding: { key: 'X_pca', columns: [0, 1] } }),
    { code: 'no-such-view' }
  );
  await assert.rejects(
    actions.dispatch('view.embedding.set', { view: 'View 1', embedding: { key: 'X_nope', columns: [0, 1] } }),
    error => error.code === 'embedding-unshowable' && error.cause?.message === "This dataset cannot plot obsm['X_nope']."
  );
  await assert.rejects(
    actions.dispatch('view.embedding.cycle', { view: 'View 1', dimension: 1 }),
    { code: 'no-embedding-of-dimension' }
  );
  assert.equal(calls.length, 3, 'a refused choice changes nothing');
});

test('each embedding action gives the view\'s change its signal: stopped while the coordinates are read, it ends as the stop says', async t => {
  const { dom } = installDom(t);
  captureNotifications(t);
  const { state } = createState();
  const controls = initRepresentationControls({
    state,
    viewer: VIEWER,
    dom,
    callbacks: { viewLabel: () => 'View 2', onViewBadgesMaybeChanged() {} },
  });
  t.after(() => controls.destroy());
  state.holdUntilStopped = true;
  for (const [type, params] of [
    ['view.embedding.set', { view: 'View 2', embedding: { key: 'X_tsne', columns: [0, 1] } }],
    ['view.embedding.default', { view: 'View 2', dimension: 3 }],
    ['view.embedding.cycle', { view: 'View 2', dimension: 2 }],
  ]) {
    const stop = new AbortController();
    const acting = getActions().dispatch(type, params, { signal: stop.signal }).then(() => null, error => error);
    while (state.signals.length === 0) await settle();
    const [given] = state.signals.splice(0);
    assert.ok(given instanceof AbortSignal && !given.aborted, `${type}: the change is given a signal`);
    const reason = new DOMException('Stopped.', 'AbortError');
    stop.abort(reason);
    assert.equal(given.aborted, true, `${type}: the stop reaches the change`);
    assert.equal(await acting, reason, `${type} ends as the stop says`);
  }
});

test('a notebook\'s embeddings for two views in one cell both land; a newer one for the same view ends the older', async t => {
  const { dom } = installDom(t);
  captureNotifications(t);
  const { state } = createState();
  const controls = initRepresentationControls({
    state,
    viewer: VIEWER,
    dom,
    callbacks: { viewLabel: () => 'View 2', onViewBadgesMaybeChanged() {} },
  });
  t.after(() => controls.destroy());
  const show = (view, key) => getActions().dispatch('view.embedding.set', { view, embedding: { key, columns: [0, 1] } }, { origin: 'host', host: 'python' });
  const cell = await Promise.allSettled([show('View 1', 'X_pca'), show('View 2', 'X_tsne'), show('View 2', 'X_umap')]);
  assert.deepEqual(cell.map(each => each.reason?.code ?? each.status), ['fulfilled', 'action-superseded', 'fulfilled']);
  assert.deepEqual([cell[0].value.outcome.embedding, cell[2].value.outcome.embedding], ['PCA (unintegrated) · 2D', 'UMAP · 2D']);
  // One the dataset cannot show ends nothing: the one before it lands.
  const refused = await Promise.allSettled([show('View 1', 'X_tsne'), show('View 1', 'X_nope')]);
  assert.deepEqual(refused.map(each => each.reason?.code ?? each.value.outcome.embedding), ['t-SNE · 2D', 'embedding-unshowable']);
  const byDimension = dimension => getActions().dispatch('view.embedding.default', { view: 'View 1', dimension }, { origin: 'host', host: 'python' });
  const none = await Promise.allSettled([byDimension(3), byDimension(1)]);
  assert.deepEqual(none.map(each => each.reason?.code ?? each.value.outcome.embedding), ['UMAP', 'no-embedding-of-dimension']);
});

test('keys 1, 2 and 3 step through a dimension and say where they are in the cycle', async t => {
  const { dom } = installDom(t);
  const events = captureNotifications(t);
  const dispatched = recordDispatches(t);
  const { calls, state } = createState();
  let badgeCalls = 0;
  const controls = initRepresentationControls({
    state,
    viewer: VIEWER,
    dom,
    callbacks: {
      viewLabel: () => 'View 2',
      onViewBadgesMaybeChanged() {
        badgeCalls += 1;
      },
    },
  });
  t.after(() => controls.destroy());

  await controls.cycle(2);
  await controls.cycle(2);
  await controls.cycle(3);
  assert.deepEqual(calls, [
    ['cycleRepresentation', 'snap_1', 2],
    ['cycleRepresentation', 'snap_1', 2],
    ['cycleRepresentation', 'snap_1', 3],
  ]);
  assert.deepEqual(dispatched, [
    ['view.embedding.cycle', { view: 'View 2', dimension: 2 }],
    ['view.embedding.cycle', { view: 'View 2', dimension: 2 }],
    ['view.embedding.cycle', { view: 'View 2', dimension: 3 }],
  ]);
  // Each notice replaces the one before it, so a burst of key presses leaves
  // one notice naming where the view is now.
  assert.deepEqual(events, [
    ['info', '2D · t-SNE (3 of 3)', { category: 'dimension', duration: 2200 }],
    ['dismiss', 'n1'],
    ['info', '2D · PCA (unintegrated) (1 of 3)', { category: 'dimension', duration: 2200 }],
    ['dismiss', 'n2'],
    ['info', '3D · UMAP', { category: 'dimension', duration: 2200 }],
  ]);
  assert.equal(badgeCalls, 3);
  assert.equal(dom.select.value, 'X_umap_3d');

  // A dimension with nothing enabled says where to turn one on, and moves
  // nothing.
  events.length = 0;
  await controls.cycle(1);
  assert.equal(calls.length, 3);
  assert.equal(dispatched.length, 3);
  assert.deepEqual(events, [[
    'info',
    'No 1D embedding is on. Turn one on in Session › Data mapping.',
    { category: 'dimension', duration: 2200 },
  ]]);
});

test('with no dataset, or no embedding on, the keys and the actions say which, in the positions rule\'s words', async t => {
  const { dom } = installDom(t);
  const events = captureNotifications(t);
  const cases = [
    { pointCount: 0, representations: [], message: noDatasetOpenTo('switch dimensions') },
    { pointCount: 40, representations: [], message: noEmbeddingTo('switch dimensions') },
  ];
  for (const { pointCount, representations, message } of cases) {
    const { calls, state } = createState({ pointCount, representations });
    const controls = initRepresentationControls({
      state,
      viewer: VIEWER,
      dom,
      callbacks: { viewLabel: () => null, onViewBadgesMaybeChanged() {} },
    });
    t.after(() => controls.destroy());
    events.length = 0;
    await controls.cycle(2);
    assert.deepEqual(events, [['info', message, { category: 'dimension', duration: 2200 }]]);
    for (const type of ['view.embedding.default', 'view.embedding.cycle']) {
      await assert.rejects(getActions().dispatch(type, { view: 'View 1', dimension: 2 }), {
        name: 'ActionRefused', code: 'no-positions', message,
      });
    }
    assert.deepEqual(calls, [], 'nothing reached the state');
    // The next case provides the same actions.
    await controls.destroy();
  }
});

test('the line follows every representation change and mapping change', t => {
  const { dom } = installDom(t);
  const { listeners, state } = createState();
  const controls = initRepresentationControls({
    state,
    viewer: VIEWER,
    dom,
    callbacks: { viewLabel: () => 'View 2', onViewBadgesMaybeChanged() {} },
  });
  t.after(() => controls.destroy());
  assert.deepEqual([...listeners.keys()].sort(), ['mapping:changed', 'view:representation-changed']);

  state.layouts.set('snap_1', 'X_pca');
  listeners.get('view:representation-changed')({ viewId: 'snap_1' });
  assert.equal(dom.select.value, 'X_pca');

  state.representations = REPRESENTATIONS.filter(item => item.layoutKey !== 'X_tsne');
  listeners.get('mapping:changed')({});
  assert.deepEqual(menuOf(dom.select), ['UMAP', { label: '2D', options: ['PCA (unintegrated) · 2D'] }]);
});

test('teardown removes every listener and fences a switch still settling', async t => {
  const { dom, fireChange, listeners: domListeners } = installDom(t);
  const events = captureNotifications(t);
  const { listeners, state } = createState();
  let badgeCalls = 0;
  const controls = initRepresentationControls({
    state,
    viewer: VIEWER,
    dom,
    callbacks: {
      viewLabel: () => 'View 2',
      onViewBadgesMaybeChanged() {
        badgeCalls += 1;
      },
    },
  });
  const switching = createDeferred();
  state.pending = switching.promise;
  fireChange('X_tsne');
  // The action reached the state, which is still switching.
  await settle();

  controls.destroy();
  assert.equal(domListeners.every(({ signal }) => signal.aborted), true);
  assert.equal(listeners.size, 0, 'both state subscriptions are released');

  // The switch settles after teardown: the destroyed controls publish
  // nothing -- no badge refresh, no notice, no redraw.
  const valueAtTeardown = dom.select.value;
  switching.reject(new Error('late representation failure'));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(badgeCalls, 0);
  assert.deepEqual(events, []);
  assert.equal(dom.select.value, valueAtTeardown);

  // Nothing after teardown reaches the state, and the actions are no longer
  // provided by the closed picker.
  const before = state.layouts.get('snap_1');
  await controls.cycle(2);
  fireChange('X_pca');
  assert.equal(state.layouts.get('snap_1'), before);
  for (const type of ['view.embedding.set', 'view.embedding.default', 'view.embedding.cycle']) {
    assert.equal(getActions().provided(type), false, type);
  }
});

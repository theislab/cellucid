/**
 * What is asked for while a view is being made (`app/actions/dispatcher.js`,
 * `setsViews`), with the app's own definitions and a page of toy views: each
 * has an embedding, a coloring, a filter and a camera of its own, and an
 * action without a view is of the one in focus.
 *
 * - From the press of Keep view on, what a person asks of the view in focus is
 *   of the kept view: chosen in a control that names its view, or of an action
 *   that names none. Each is a step, in the order asked, and undo takes back
 *   one at a time, asked for meanwhile too.
 * - What names its view, or is of no view, waits for nothing.
 * - While the kept view waits for a coloring being read, all of them wait and
 *   hold nothing, and say so; with Keep view canceled or refused they are of
 *   the view shown.
 * - The view selected after Keep view is the one in focus in the end, and what
 *   is asked after that is of it.
 *
 * Without these a choice made while a large dataset's view is kept changes the
 * view before it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { ActionRefused } from '../assets/js/app/actions/dispatcher.js';
import { cameraActions } from '../assets/js/app/actions/definitions/camera.js';
import { coloringActions } from '../assets/js/app/actions/definitions/coloring.js';
import { filterActions } from '../assets/js/app/actions/definitions/filters.js';
import { highlightActions } from '../assets/js/app/actions/definitions/highlights.js';
import { viewActions } from '../assets/js/app/actions/definitions/views.js';
import { cancelled, isCancellation } from '../assets/js/utils/abort.js';
import { deferred, historyProblem, makePage } from './history-fake-page.mjs';
import { settle } from './helpers/virtual-time.mjs';

const NOTEBOOK = Object.freeze({ origin: 'host', host: 'python' });
const FLAT = Object.freeze({ key: 'X_umap', columns: Object.freeze([0, 1]) });
const CLUSTER = Object.freeze({ source: 'obs', key: 'cluster' });

/**
 * The page: `views` {open, focus, embedding}, and what each view has of its
 * coloring, filter and camera. `keeping`: a promise the making of a view waits
 * for (the capture of a large dataset), or null. `reading`: what a coloring
 * waits for.
 */
async function viewsPage() {
  const held = { keeping: null, reading: null, refuse: false };
  const state = {
    views: { open: ['View 1'], focus: 'View 1', embedding: { 'View 1': 'X_umap3' } },
    colors: { 'View 1': null }, filters: { 'View 1': true }, camera: { 'View 1': 'moved' }, pages: 0,
  };
  const owner = key => ({ capture: () => state[key], restore: value => { state[key] = value; } });
  const page = await makePage({
    extra: [...viewActions, ...coloringActions, ...filterActions, ...cameraActions, ...highlightActions],
    owners: () => ({ views: owner('views'), 'active-field': owner('colors'), filters: owner('filters'), camera: owner('camera'), highlights: owner('pages') }),
    provide: dispatcher => {
      const of = (key, view, value) => { state[key] = { ...state[key], [view]: value }; };
      const open = view => {
        if (!state.views.open.includes(view)) throw new ActionRefused(`There is no ${view}.`, { code: 'no-such-view' });
        return view;
      };
      dispatcher.provide('view.keep', async () => {
        await held.keeping;
        if (held.refuse) throw new ActionRefused('No view can be kept.', { code: 'view-keep-render-mode' });
        const { open: views, focus, embedding } = state.views;
        const view = `View ${views.length + 1}`;
        state.views = { open: [...views, view], focus: view, embedding: { ...embedding, [view]: embedding[focus] } };
        for (const key of ['colors', 'filters', 'camera']) of(key, view, state[key][focus]);
        return { view };
      });
      dispatcher.provide('view.focus', ({ view }) => { state.views = { ...state.views, focus: open(view) }; return { view }; });
      dispatcher.provide('view.embedding.set', ({ view, embedding }) => {
        state.views = { ...state.views, embedding: { ...state.views.embedding, [open(view)]: embedding.key } };
        return { view };
      });
      dispatcher.provide('camera.reset', ({ view }) => { of('camera', open(view), 'framed'); return { view }; });
      // Its field's codes are there: its load is no wait.
      dispatcher.provide('filter.enable', ({ enabled }) => { of('filters', state.views.focus, enabled); return { enabled }; }, { load: async () => { await null; await null; } });
      dispatcher.provide('color.by', ({ field }, { aim, stepWith }) => {
        of('colors', aim.id, field.key);
        stepWith(aim.id === state.views.focus ? { field } : { field, view: aim.id });
        return { field: field.key };
      }, { load: () => held.reading, aim: ({ view }) => ({ id: open(view ?? state.views.focus), name: view ?? state.views.focus }) });
      dispatcher.provide('highlight.page.create', () => { state.pages += 1; return {}; });
    },
  });
  const { dispatcher, history } = page;
  // The waits told now: type → for what.
  const waits = new Map();
  dispatcher.subscribe(event => {
    if (event.kind === 'waiting' && !event.quiet) waits.set(event.type, event.labels);
    if (event.kind === 'waited') waits.delete(event.type);
  });
  /** The types of the steps to the head, in order. */
  const path = () => {
    const out = [];
    for (let step = history.active.steps.get(history.active.headId); step.parent !== null; step = history.active.steps.get(step.parent)) out.unshift(step.type);
    return out;
  };
  /** What `view` has: [embedding, coloring, filter on, camera]. */
  const has = view => [state.views.embedding[view], state.colors[view], state.filters[view], state.camera[view]];
  // The controls, as the page's: what is of the view in focus is asked for with it read by the dispatch.
  const inFocus = params => () => ({ view: state.views.focus, ...params });
  const press = {
    keep: (signal = null) => dispatcher.dispatch('view.keep', {}, { signal }),
    flat: () => dispatcher.dispatch('view.embedding.set', inFocus({ embedding: FLAT })),
    reset: () => dispatcher.dispatch('camera.reset', inFocus()),
    filterOff: (meta = {}) => dispatcher.dispatch('filter.enable', { field: CLUSTER, kind: 'category', enabled: false }, meta),
    color: (meta = {}) => dispatcher.dispatch('color.by', { field: CLUSTER }, meta),
    select: view => dispatcher.dispatch('view.focus', { view }),
  };
  return { ...page, state, held, waits, path, has, press };
}

const FIRST = Object.freeze(['X_umap3', null, true, 'moved']);

test('what a person asks of the view in focus while a view is kept is of the kept view, each a step in the order asked; undo takes back one at a time', async () => {
  const { state, held, history, dispatcher, path, has, press, waits } = await viewsPage();
  const making = deferred();
  held.keeping = making.promise;
  const asked = [press.keep(), press.flat(), press.filterOff(), press.reset(), press.color()];
  await settle();
  assert.deepEqual(has('View 1'), FIRST, 'nothing is done to the view before it');
  assert.equal(dispatcher.viewsChanging(), true);
  assert.equal(waits.size, 0, 'a view being made is no wait to tell of');
  // What is of no view waits for nothing.
  await dispatcher.dispatch('highlight.page.create', {});
  assert.deepEqual([state.pages, state.views.open], [1, ['View 1']]);
  making.resolve();
  const steps = (await Promise.all(asked)).map(({ step }) => step);
  assert.deepEqual(has('View 1'), FIRST);
  assert.deepEqual(has('View 2'), ['X_umap', 'cluster', false, 'framed']);
  assert.deepEqual([steps[1].params.view, steps[3].params.view], ['View 2', 'View 2'], 'their steps name it');
  assert.equal(dispatcher.viewsChanging(), false);
  assert.deepEqual(path(), ['highlight.page.create', 'view.keep', 'view.embedding.set', 'filter.enable', 'camera.reset', 'color.by']);
  const seen = [];
  for (let step = 0; step < 4; step++) {
    await history.undo();
    seen.push(has('View 2'));
  }
  assert.deepEqual(seen, [['X_umap', null, false, 'framed'], ['X_umap', null, false, 'moved'], ['X_umap', null, true, 'moved'], FIRST]);
  await history.undo();
  assert.deepEqual(state.views.open, ['View 1']);
  assert.equal(historyProblem(history), null);
});

test('an undo asked for while a view is kept takes back what was asked last, not the view', async () => {
  const { state, held, history, path, has, press } = await viewsPage();
  const making = deferred();
  held.keeping = making.promise;
  const asked = [press.keep(), press.flat(), press.filterOff()];
  await settle();
  const undoing = history.undo();
  // Asked for after the undo, it is done after it.
  const after = press.reset();
  await settle();
  making.resolve();
  await Promise.all([...asked, undoing, after]);
  assert.deepEqual([state.views.open, has('View 1'), has('View 2')], [['View 1', 'View 2'], FIRST, ['X_umap', null, true, 'framed']]);
  assert.deepEqual(path(), ['view.keep', 'view.embedding.set', 'camera.reset']);
  assert.equal(historyProblem(history), null);
});

test('while the kept view waits for a coloring being read, what is of the view in focus waits and says so; what names its view does not, and a move of the history passes', async () => {
  const { state, held, history, dispatcher, path, has, press, waits } = await viewsPage();
  await press.filterOff();
  const reading = deferred();
  held.reading = reading.promise;
  const asked = [press.color(), press.keep(), press.flat()];
  await settle();
  assert.deepEqual(Object.fromEntries(waits), { 'view.keep': ['Color: cluster'], 'view.embedding.set': ['Kept the view'] });
  await dispatcher.dispatch('camera.reset', { view: 'View 1' });
  await history.undo();
  await history.undo();
  assert.deepEqual(has('View 1'), FIRST);
  held.reading = null;
  reading.resolve();
  await Promise.all(asked);
  assert.deepEqual([has('View 1'), has('View 2')], [['X_umap3', 'cluster', true, 'moved'], ['X_umap', 'cluster', true, 'moved']]);
  assert.deepEqual(path(), ['color.by', 'view.keep', 'view.embedding.set']);
  assert.deepEqual(state.views.focus, 'View 2');
  assert.equal(historyProblem(history), null);
});

for (const end of ['canceled', 'refused']) {
  test(`a view that is ${end} instead of kept: what was asked after it is of the view shown`, async () => {
    const { state, held, has, press, path } = await viewsPage();
    const making = deferred();
    held.keeping = making.promise;
    held.refuse = end === 'refused';
    const stop = new AbortController();
    const keeping = press.keep(stop.signal).catch(error => error);
    const flat = press.flat();
    await settle();
    if (end === 'canceled') stop.abort(cancelled('user', 'Keep the view was canceled.'));
    making.resolve();
    const error = await keeping;
    assert.equal(end === 'refused' ? error instanceof ActionRefused : isCancellation(error), true);
    await flat;
    assert.deepEqual([state.views.open, has('View 1')], [['View 1'], ['X_umap', null, true, 'moved']]);
    assert.deepEqual(path(), ['view.embedding.set']);
  });
}

test('a view selected after Keep view is the one in focus in the end; what is asked between and after is of the view asked for', async () => {
  const { state, held, has, press, path, history } = await viewsPage();
  const making = deferred();
  held.keeping = making.promise;
  const asked = [press.keep(), press.flat(), press.select('View 1'), press.reset(), press.filterOff()];
  await settle();
  making.resolve();
  await Promise.all(asked);
  assert.equal(state.views.focus, 'View 1');
  assert.deepEqual([has('View 1'), has('View 2')], [['X_umap3', null, false, 'framed'], ['X_umap', null, true, 'moved']]);
  assert.deepEqual(path(), ['view.keep', 'view.embedding.set', 'view.focus', 'camera.reset', 'filter.enable']);
  assert.equal(historyProblem(history), null);
});

test('a second view kept while the first is made is a copy of the first, with what was asked between', async () => {
  const { state, held, has, press } = await viewsPage();
  const making = deferred();
  held.keeping = making.promise;
  const asked = [press.keep(), press.flat(), press.keep(), press.color()];
  await settle();
  making.resolve();
  await Promise.all(asked);
  assert.deepEqual(state.views.open, ['View 1', 'View 2', 'View 3']);
  assert.deepEqual(['View 1', 'View 2', 'View 3'].map(has), [FIRST, ['X_umap', null, true, 'moved'], ['X_umap', 'cluster', true, 'moved']]);
});

test('a notebook\'s command asked for while the person keeps a view is of the kept view; one that an agent or a notebook asks to keep holds the person only once it is being made', async () => {
  const { state, held, dispatcher, has, press } = await viewsPage();
  const making = deferred();
  held.keeping = making.promise;
  const asked = [press.keep(), press.color(NOTEBOOK)];
  await settle();
  making.resolve();
  await Promise.all(asked);
  assert.deepEqual([has('View 1'), has('View 2')], [FIRST, ['X_umap3', 'cluster', true, 'moved']]);

  const answer = deferred();
  dispatcher.setConfirmer(({ asking }) => { asking(); return answer.promise; });
  const agents = dispatcher.dispatch('view.keep', {}, { origin: 'agent', agent: 'Claude', turn: 'turn-1' });
  await settle();
  await press.flat();
  assert.deepEqual([state.views.open.length, has('View 2')], [2, ['X_umap', 'cluster', true, 'moved']]);
  answer.resolve(true);
  await agents;
  assert.deepEqual(has('View 3'), has('View 2'));

  // Nor does one of a notebook that waits for its own coloring: the person sees the view shown, and means it.
  const reading = deferred();
  held.reading = reading.promise;
  const cell = [press.color(NOTEBOOK), dispatcher.dispatch('view.keep', {}, NOTEBOOK)];
  await settle();
  assert.equal(dispatcher.viewsChanging(), false);
  await press.filterOff();
  assert.deepEqual([state.views.open.length, has('View 3')], [3, ['X_umap', 'cluster', false, 'moved']]);
  reading.resolve();
  await Promise.all(cell);
  assert.deepEqual(has('View 4'), has('View 3'));
});

test('an act on the view in focus that is no dispatch waits for the views, and for what was asked of them, but not for a coloring still read', async () => {
  const { held, dispatcher, has, press } = await viewsPage();
  await dispatcher.whenViewsSet();
  const making = deferred();
  const reading = deferred();
  held.keeping = making.promise;
  held.reading = reading.promise;
  const asked = [press.keep(), press.flat(), press.color()];
  const stop = new AbortController();
  const stopped = dispatcher.whenViewsSet(stop.signal).catch(error => error);
  const set = dispatcher.whenViewsSet().then(() => has('View 2'));
  stop.abort(cancelled('user', 'The figure was canceled.'));
  assert.equal(isCancellation(await stopped), true);
  making.resolve();
  assert.deepEqual(await set, ['X_umap', null, true, 'moved']);
  reading.resolve();
  await Promise.all(asked);
  assert.equal(has('View 2')[1], 'cluster');
});

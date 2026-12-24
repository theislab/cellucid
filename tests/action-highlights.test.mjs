/**
 * The highlight actions (`app/actions/definitions/highlights.js`) on a real
 * DataState opened on a subsample: pages and groups named by their names,
 * cells by original position, a page of the color a highlight asks for (no
 * page is ever recolored by a highlight), unique names, and a sentence for
 * every name that does not resolve. Implementations:
 * `app/ui/modules/highlight/highlight-actions.js`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createDataState } from '../assets/js/app/state/core/data-state.js';
import { createDimensionManager } from '../assets/js/data/dimension-manager.js';
import { createCellIdentity } from '../assets/js/data/cell-identity.js';
import { OPEN_ORDER_PRIORITY } from '../assets/js/data/cell-priority.js';
import { createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { catalogDocument, createActionCatalog, defineAction } from '../assets/js/app/actions/catalog.js';
import { highlightActions } from '../assets/js/app/actions/definitions/highlights.js';
import { provideHighlightActions } from '../assets/js/app/ui/modules/highlight/highlight-actions.js';
import { createPictureBoxes, figurePictureFrame, provideHighlightBox } from '../assets/js/app/reads/picture-boxes.js';
import { sceneOf } from './helpers/scene.mjs';

/** 40 cells; the subsample holds the even ones (original 2i is open cell i). */
const N_OBS = 40;
const KEPT = Uint32Array.from({ length: N_OBS / 2 }, (_, i) => 2 * i);
const N = KEPT.length;
const CLUSTER = Uint8Array.from({ length: N }, (_, i) => i % 4);
const SCORE = Float32Array.from({ length: N }, (_, i) => i / 2);
const GENE = Float32Array.from({ length: N }, (_, i) => (i % 5 === 0 ? 0 : i));

function quietViewer() {
  return new Proxy({
    isDisposed: () => false,
    hasVectorFieldForLayout: () => false,
    hasSnapshots: () => false,
    getViewLayout: () => ({ mode: 'grid', activeId: 'live', liveViewHidden: false }),
  }, {
    get(target, property) {
      return Object.hasOwn(target, property) ? target[property] : () => {};
    },
  });
}

async function scene() {
  const manager = createDimensionManager({
    embeddingsMetadata: {
      default_dimension: 2,
      defaults: { '2d': 'X_umap' },
      items: { X_umap: { label: 'X_umap', dimension: 2, path: 'obsm/0/0-1', source: { key: 'X_umap', columns: [0, 1] } } },
    },
  });
  manager.loadLayout = async () => {
    manager.loadedTransformCache.set('X_umap', { center: [0, 0, 0], scale: 1 });
    return Float32Array.from({ length: N * 2 }, (_, i) => (i % 7) / 7);
  };
  manager.publishCellCount(N);
  await manager.getPositions('X_umap');
  const state = createDataState({ viewer: quietViewer(), labelLayer: null });
  state.setDimensionManager(manager);
  state.initVarData({ fields: [{ key: 'GENE1', kind: 'continuous', path: 'var/0', values: GENE.slice() }] });
  manager.setViewLayout('live', 'X_umap');
  state.initScene(sceneOf(state, manager.getResidentPositions('X_umap')), {
    fields: [
      { key: 'cluster', kind: 'category', categories: ['a', 'b', 'c', 'd'], codes: CLUSTER.slice() },
      { key: 'score', kind: 'continuous', values: SCORE.slice() },
    ],
  });
  state.setCellIdentity(createCellIdentity({ nObs: N_OBS, kept: KEPT }));
  state.setCellPriority(OPEN_ORDER_PRIORITY);
  await state.ensureFieldLoaded(0);
  await state.ensureFieldLoaded(1);
  await state.ensureVarFieldLoaded(0);
  state.ensureHighlightPage();
  const actions = createActionDispatcher({ catalog: getActionCatalog() });
  const dispatched = [];
  actions.subscribe(event => {
    if (event.kind === 'done') dispatched.push({ type: event.type, params: event.params, outcome: event.outcome });
  });
  provideHighlightActions({ state, actions });
  const act = async (type, params) => (await actions.dispatch(type, params)).outcome;
  return { state, actions, act, dispatched };
}

const pages = state => state.getHighlightPages().map(page => page.name);
const shown = state => state.getActivePage().name;
const groupsOf = (state, name) => state.getHighlightPages().find(page => page.name === name).highlightedGroups;
/** The original positions of a group's cells. */
const originals = (state, group) => [...state.cellIdentity.toOriginal(group.cellIndices)].sort((a, b) => a - b);

test('definitions: every highlight action is in the catalogue with a sentence and a line of pseudocode', () => {
  const doc = catalogDocument(getActionCatalog());
  for (const definition of highlightActions) {
    const entry = doc.actions.find(action => action.type === definition.type);
    assert.ok(entry, definition.type);
    assert.deepEqual(entry.touches, ['highlights']);
    // Which page is shown and its color change no cell of one: the methods text counts those steps and lists none.
    assert.equal(entry.effect, ['highlight.page.switch', 'highlight.page.recolor'].includes(definition.type) ? 'view' : 'state', definition.type);
    assert.equal(entry.confirm, null, 'the history undoes every highlight change');
    assert.equal(typeof definition.describe(entry.example, null), 'string');
    assert.match(definition.code(entry.example), /^[a-z_]+\(.*\)$/);
  }
  assert.equal(
    highlightActions.find(d => d.type === 'highlight.cells').describe({ cells: [1, 2] }, { cells: 2, group: 'T', page: 'Page 1' }),
    'Highlight: 2 cells'
  );
  assert.equal(
    highlightActions.find(d => d.type === 'highlight.page.recolor').coalesce({ page: 'P', color: '#000000' }),
    'P',
    'a color drag is one step per page'
  );
});

test('pages: made with unique names, shown, renamed, recolored, deleted; refusals name the pages', async () => {
  const { state, act } = await scene();
  assert.deepEqual(pages(state), ['Page 1']);
  assert.deepEqual(await act('highlight.page.create', {}), { page: 'Page 2' });
  assert.equal(shown(state), 'Page 2');
  await act('highlight.page.create', { name: 'T cells', color: '#00aa00' });
  assert.deepEqual(state.getHighlightPages().map(p => [p.name, p.color]).at(-1), ['T cells', '#00aa00']);
  await act('highlight.page.delete', { pages: ['Page 2'] });
  // "Page 3" is free again? No: three pages are counted from 3, and "Page 3" is free.
  assert.deepEqual(await act('highlight.page.create', {}), { page: 'Page 3' });
  assert.deepEqual(await act('highlight.page.create', {}), { page: 'Page 4' });

  await assert.rejects(act('highlight.page.create', { name: 'T cells' }), { code: 'page-name-taken' });
  await assert.rejects(act('highlight.page.rename', { page: 'Page 3', name: 'T cells' }), { code: 'page-name-taken' });
  await assert.rejects(act('highlight.page.switch', { page: 'B cells' }), error => error.code === 'no-such-page'
    && ['B cells', 'Page 1', 'T cells', 'Page 3', 'Page 4'].every(name => error.message.includes(`"${name}"`)));

  await act('highlight.page.switch', { page: 'Page 1' });
  assert.equal(shown(state), 'Page 1');
  await act('highlight.page.rename', { page: 'Page 3', name: 'Monocytes' });
  assert.deepEqual(pages(state), ['Page 1', 'T cells', 'Monocytes', 'Page 4']);
  assert.equal(await act('highlight.page.rename', { page: 'Monocytes', name: 'Monocytes' }), null, 'no change, no step');
  await act('highlight.page.recolor', { page: 'Monocytes', color: '#123456' });
  assert.equal(state.getHighlightPages()[2].color, '#123456');

  // Several pages in one call: every name found first, so an unknown one deletes nothing; all of them are refused.
  await assert.rejects(act('highlight.page.delete', { pages: ['T cells', 'B cells'] }), { code: 'no-such-page' });
  assert.deepEqual(pages(state), ['Page 1', 'T cells', 'Monocytes', 'Page 4']);
  await assert.rejects(act('highlight.page.delete', { pages: ['Page 1', 'T cells', 'Monocytes', 'Page 4'] }),
    { code: 'page-delete-all' });
  assert.deepEqual(await act('highlight.page.delete', { pages: ['T cells', 'Monocytes', 'Page 4'] }), { pages: ['T cells', 'Monocytes', 'Page 4'], deleted: 3 });
  assert.deepEqual(pages(state), ['Page 1']);
  await assert.rejects(act('highlight.page.delete', { pages: ['Page 1'] }), { code: 'page-delete-only' });
});

test('cells: original positions in, exactly the open ones highlighted, by identity; the step keeps the original positions', async () => {
  const { state, act, dispatched } = await scene();
  // Original 4, 2, 7 (not open), 2 again, 38: open cells 2, 1, 19.
  const outcome = await act('highlight.cells', { cells: [4, 2, 7, 2, 38], label: 'Picked', tool: 'lasso' });
  assert.deepEqual(outcome, { page: 'Page 1', group: 'Picked', cells: 3, notOpen: 1 });
  const [group] = groupsOf(state, 'Page 1');
  assert.equal(group.type, 'lasso');
  assert.deepEqual([...group.cellIndices], [1, 2, 19]);
  assert.deepEqual(originals(state, group), [2, 4, 38]);
  assert.deepEqual(dispatched.at(-1).params.cells, [4, 2, 7, 2, 38], 'the step names what was asked, by original position');
  assert.deepEqual(state._highlightedCellIndices.length, 3);

  // A Uint32Array (a binary frame) is the same.
  const again = await act('highlight.cells', { cells: Uint32Array.of(2, 4, 38), label: 'Picked' });
  assert.equal(again.group, 'Picked (2)', 'a label on the page already gets a number');
  assert.equal(again.cells, 3);
  assert.equal(groupsOf(state, 'Page 1')[1].type, 'annotation', 'the default tool');

  await assert.rejects(act('highlight.cells', { cells: [1, 3, 5] }), { code: 'cells-not-open' });
  await assert.rejects(act('highlight.cells', { cells: [40] }), { code: 'cells-not-in-dataset' });
  await assert.rejects(act('highlight.cells', { cells: [] }), { code: 'param-too-few' });
  assert.equal(groupsOf(state, 'Page 1').length, 2, 'a refusal changes nothing');
});

/**
 * The open cells on a 5 × 4 grid in the live view, under an identity camera
 * (positions are clip space): open cell i at column i % 5, row ⌊i / 5⌋. A
 * figure picture of 200 × 100 px drew the 200 × 100 viewport into its plot
 * at (20, 20), 120 × 60, so column c stands at 0.16 + 0.12 c of the
 * picture's width and row r at 0.275 + 0.15 r of its height.
 */
function pictured(state) {
  const positions = Float32Array.from({ length: N * 2 }, (_, k) => (
    k % 2 === 0 ? -0.8 + 0.4 * ((k >> 1) % 5) : 0.75 - 0.5 * Math.floor((k >> 1) / 5)
  ));
  const drawn = { geometryGeneration: 3, transparency: new Uint8Array(N).fill(1) };
  const viewer = {
    getLiveViewHidden: () => false,
    getSnapshotViews: () => [],
    withBorrowedViewData: (viewId, read) => read({ positions, transparency: drawn.transparency, geometryGeneration: drawn.geometryGeneration, dimensionLevel: 2 }),
  };
  // What the tab keeps of the last picture's number, over the pages it loads.
  const tab = { kept: null, get: () => tab.kept, set: value => { tab.kept = value; } };
  const boxes = createPictureBoxes({ state, viewer, numbers: tab });
  const identity = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
  const take = into => into.remember(figurePictureFrame({
    viewId: 'live',
    plot: { x: 20, y: 20, width: 120, height: 60 },
    source: { viewportWidth: 200, viewportHeight: 100, x: 0, y: 0, width: 200, height: 100 },
    mvpMatrix: identity,
    datasetGeneration: state.getDatasetGeneration(),
    geometryGeneration: 3,
    dimensionLevel: 2,
    transparency: drawn.transparency,
  }, { width: 200, height: 100 }));
  return { boxes, picture: take(boxes), take, drawn, reload: () => createPictureBoxes({ state, viewer, numbers: tab }) };
}

test('a box on a picture holds the cells the picture showed there, highlighted and recorded as a person\'s Box', async () => {
  const { state, actions, act, dispatched } = await scene();
  const { boxes, picture, drawn } = pictured(state);
  provideHighlightBox({ actions, boxes });
  // Columns 1 and 2 (0.28, 0.40) of rows 1 and 2 (0.425, 0.575): open cells 6, 7, 11, 12, originals 12, 14, 22, 24.
  const outcome = await act('highlight.box', { picture, left: 0.25, top: 0.4, right: 0.45, bottom: 0.6 });
  assert.deepEqual(outcome, { page: 'Page 1', group: 'Box', cells: 4, notOpen: 0 });
  const [group] = groupsOf(state, 'Page 1');
  assert.equal(group.type, 'box');
  assert.deepEqual(originals(state, group), [12, 14, 22, 24]);
  // What is recorded is a person's Box: Highlight cells with tool box and the group "Box", by original position.
  assert.deepEqual(dispatched.map(event => event.type), ['highlight.cells']);
  const { params } = dispatched[0];
  assert.deepEqual({ ...params, cells: [...params.cells] }, { cells: [12, 14, 22, 24], label: 'Box', tool: 'box' });
  // On a page named, of a color.
  await act('highlight.box', { picture, left: 0, top: 0, right: 1, bottom: 0.3, page: 'Top row', color: '#00aa00' });
  assert.deepEqual(originals(state, groupsOf(state, 'Top row')[0]), [0, 2, 4, 6, 8]);
  assert.equal(dispatched.at(-1).params.page, 'Top row');

  await assert.rejects(act('highlight.box', { picture: picture + 1, left: 0, top: 0, right: 1, bottom: 1 }), { code: 'no-such-picture' });
  await assert.rejects(act('highlight.box', { picture, left: 0.5, top: 0, right: 0.4, bottom: 1 }), { code: 'box-empty' });
  // The legend's side of the picture: no cell is drawn there.
  await assert.rejects(act('highlight.box', { picture, left: 0.75, top: 0, right: 1, bottom: 1 }), { code: 'box-no-cells' });
  // The view shows other positions now (another embedding): the picture no longer shows where its cells are.
  drawn.geometryGeneration = 4;
  await assert.rejects(act('highlight.box', { picture, left: 0, top: 0, right: 1, bottom: 1 }), { code: 'picture-stale' });
  assert.equal(dispatched.length, 2, 'a refused box records nothing');
});

test('a box on a picture is refused while its view shows other cells than the picture did', async () => {
  const { state } = await scene();
  const { boxes, picture, drawn } = pictured(state);
  const box = { picture, left: 0.25, top: 0.4, right: 0.45, bottom: 0.6 };
  const taken = drawn.transparency;
  // As many cells as before, one of them another: a filter hides cell 6 where it hid none, then 0 in its place.
  for (const hidden of [[6], [0], [0, 6]]) {
    drawn.transparency = taken.map((shown, cell) => (hidden.includes(cell) ? 0 : shown));
    await assert.rejects(boxes.cellsIn(box), { code: 'picture-stale' });
  }
  // The filter taken off again: the view shows what the picture did.
  drawn.transparency = taken.slice();
  assert.deepEqual([...await boxes.cellsIn(box)], [12, 14, 22, 24]);
});

test('a picture taken before the page was loaded again is not one taken since', async () => {
  const { state } = await scene();
  const { picture, take, reload } = pictured(state);
  const box = { left: 0.25, top: 0.4, right: 0.45, bottom: 0.6 };
  const after = reload();
  assert.equal(take(after), picture + 1);
  await assert.rejects(after.cellsIn({ picture, ...box }), { code: 'no-such-picture' });
  assert.deepEqual([...await after.cellsIn({ picture: picture + 1, ...box })], [12, 14, 22, 24]);
});

test('an action recorded as another names one of the catalog that records its own step on the same domains, and has no stage of its own', () => {
  const NONE = { type: 'object', additionalProperties: false, properties: {} };
  const base = { title: 'T', summary: 'T.', group: 'T', params: NONE, reads: [], describe: () => 'x', code: () => 'x()' };
  const target = defineAction({ ...base, type: 'x.cells', touches: ['highlights'], effect: 'state', sentence: () => 'x.' });
  const box = { ...base, type: 'x.box', touches: ['highlights'], effect: 'state', recordedAs: 'x.cells' };
  assert.equal(defineAction(box).recordedAs, 'x.cells');
  assert.equal(target.recordedAs, null);
  assert.throws(() => defineAction({ ...box, recordedAs: 'x.box' }), { code: 'action-recorded-as' });
  assert.throws(() => defineAction({ ...box, effect: 'read', touches: undefined, result: NONE }), { code: 'action-recorded-as-own' });
  assert.throws(() => defineAction({ ...box, reads: ['filters'] }), { code: 'action-recorded-as-own' });
  assert.throws(() => defineAction({ ...box, sentence: () => 'x.' }), { code: 'action-recorded-as-own' });
  assert.throws(() => defineAction({ ...box, confirm: 'publishes' }), { code: 'action-recorded-as-own' });
  assert.throws(() => createActionCatalog([defineAction(box)]), { code: 'action-recorded-as-target' });
  assert.throws(() => createActionCatalog([target, defineAction({ ...box, touches: ['highlights', 'filters'] })]), { code: 'action-recorded-as-target' });
  const catalog = createActionCatalog([target, defineAction(box)]);
  const dispatcher = createActionDispatcher({ catalog });
  const stage = () => null;
  assert.throws(() => dispatcher.provide('x.box', stage, { requires: stage }), { code: 'action-handler-recorded-as' });
  assert.throws(() => dispatcher.provide('x.box', stage, { load: stage }), { code: 'action-handler-recorded-as' });
});

test('a highlight color picks a page of that color and never recolors one', async () => {
  const { state, act } = await scene();
  const firstColor = state.getActivePage().color;
  await act('highlight.cells', { cells: [0, 2], color: '#ff0000' });
  assert.deepEqual(state.getHighlightPages().map(p => [p.name, p.color]), [['Page 1', firstColor], ['Page 2', '#ff0000']]);
  assert.equal(shown(state), 'Page 2');
  await act('highlight.page.switch', { page: 'Page 1' });
  // The same color again: the page that has it, shown.
  await act('highlight.cells', { cells: [4], color: '#FF0000' });
  assert.equal(shown(state), 'Page 2');
  assert.equal(groupsOf(state, 'Page 2').length, 2);
  // A named page: made with the color, or refused when it has another.
  await act('highlight.cells', { cells: [6], page: 'Notebook', color: '#0000ff' });
  assert.deepEqual(state.getHighlightPages().at(-1), { ...state.getHighlightPages().at(-1), name: 'Notebook', color: '#0000ff' });
  await assert.rejects(
    act('highlight.cells', { cells: [8], page: 'Notebook', color: '#00ff00' }),
    { code: 'page-other-color' }
  );
  assert.deepEqual(state.getHighlightPages().map(p => p.color), [firstColor, '#ff0000', '#0000ff']);
});

test('category and range: cells of the selected view, named by field and label', async () => {
  const { state, act } = await scene();
  const outcome = await act('highlight.category', { field: { source: 'obs', key: 'cluster' }, categories: ['b'] });
  assert.deepEqual(outcome, { page: 'Page 1', groups: ['cluster: b'], categories: ['b'], cells: 5, updated: 0 });
  const [category] = groupsOf(state, 'Page 1');
  assert.deepEqual([...category.cellIndices], [1, 5, 9, 13, 17]);
  assert.equal(
    await act('highlight.category', { field: { source: 'obs', key: 'cluster' }, categories: ['b'] }),
    null,
    'asked again with the same cells shown, nothing changes'
  );
  await assert.rejects(
    act('highlight.category', { field: { source: 'obs', key: 'cluster' }, categories: ['z'] }),
    { code: 'no-such-category' }
  );
  await assert.rejects(
    act('highlight.category', { field: { source: 'obs', key: 'leiden' }, categories: ['b'] }),
    { code: 'no-such-field' }
  );
  await assert.rejects(
    act('highlight.category', { field: { source: 'obs', key: 'score' }, categories: ['b'] }),
    { code: 'field-not-categorical' }
  );
  await assert.rejects(
    act('highlight.category', { field: { source: 'var', key: 'GENE1' }, categories: ['b'] }),
    { code: 'highlight-gene-categories' }
  );

  const range = await act('highlight.range', { field: { source: 'obs', key: 'score' }, min: 2, max: 4 });
  assert.equal(range.cells, 5);
  assert.deepEqual([...groupsOf(state, 'Page 1')[1].cellIndices], [4, 5, 6, 7, 8]);
  const gene = await act('highlight.range', { field: { source: 'var', key: 'GENE1' }, min: 18, max: 19 });
  assert.deepEqual([...groupsOf(state, 'Page 1')[2].cellIndices], [18, 19]);
  assert.equal(gene.cells, 2);
  await assert.rejects(act('highlight.range', { field: { source: 'obs', key: 'score' }, min: 4, max: 2 }), { code: 'range-min-above-max' });
  await assert.rejects(act('highlight.range', { field: { source: 'obs', key: 'score' }, min: 100, max: 200 }), { code: 'empty-range' });
  await assert.rejects(act('highlight.range', { field: { source: 'var', key: 'NOPE' }, min: 0, max: 1 }), { code: 'no-such-gene' });
});

test('several categories in one call: a group each, one outcome, all or none', async () => {
  const { state, act, dispatched } = await scene();
  const field = { source: 'obs', key: 'cluster' };
  const outcome = await act('highlight.category', { field, categories: ['a', 'c', 'd'], page: 'Donors' });
  assert.deepEqual(outcome, {
    page: 'Donors', groups: ['cluster: a', 'cluster: c', 'cluster: d'], categories: ['a', 'c', 'd'], cells: 15, updated: 0,
  });
  assert.equal(dispatched.filter(entry => entry.type === 'highlight.category').length, 1, 'one action, so one step');
  assert.deepEqual(groupsOf(state, 'Donors').map(group => [group.label, group.cellCount]), [['cluster: a', 5], ['cluster: c', 5], ['cluster: d', 5]]);
  const definition = highlightActions.find(d => d.type === 'highlight.category');
  assert.equal(
    definition.describe({ field, categories: ['a', 'c', 'd'], page: 'Donors' }, outcome),
    'Highlighted 3 categories'
  );
  assert.equal(
    definition.describe({ field, categories: ['a', 'b', 'c', 'd'] }, { categories: ['a', 'b', 'c', 'd'], cells: 20, updated: 0 }),
    'Highlighted 4 categories'
  );
  assert.equal(definition.code({ field, categories: ['a', 'c'], page: 'Donors' }), 'highlight_category("cluster", ["a", "c"], page="Donors")');

  // Asked again with one more: only the new one changes (the others hold the same cells).
  state.categoryTransparency[2] = 0;
  const again = await act('highlight.category', { field, categories: ['a', 'b', 'c', 'd'], page: 'Donors' });
  assert.deepEqual(again, { page: 'Donors', groups: ['cluster: b', 'cluster: c'], categories: ['b', 'c'], cells: 9, updated: 1 }, 'b added, c brought up to date (cell 2 hidden), a and d as they were');
  assert.equal(
    definition.describe({ field, categories: ['a', 'b', 'c', 'd'], page: 'Donors' }, again),
    'Highlighted 2 categories'
  );
  assert.equal(groupsOf(state, 'Donors').length, 4);
  assert.equal(await act('highlight.category', { field, categories: ['d', 'a'], page: 'Donors' }), null, 'nothing new, no step');

  // One category not visible, or not there: refused before anything changes.
  for (let i = 3; i < N; i += 4) state.categoryTransparency[i] = 0;
  await assert.rejects(
    act('highlight.category', { field, categories: ['a', 'd'], page: 'Fresh' }),
    { code: 'highlight-categories-hidden' }
  );
  await assert.rejects(act('highlight.category', { field, categories: ['a', 'z'], page: 'Fresh' }), { code: 'no-such-category' });
  assert.deepEqual(pages(state), ['Page 1', 'Donors'], 'no page made, no group added');
  await assert.rejects(act('highlight.category', { field, categories: [] }), { code: 'param-too-few' });
  await assert.rejects(act('highlight.category', { field, categories: ['a', 'a'] }), { code: 'param-item-twice' });
});

test('a category is named by its label as the legend shows it: a boolean or numeric value as its text', async () => {
  // A raw number or boolean is refused by the schema, in words an agent can act on.
  const { actions } = await scene();
  await assert.rejects(actions.dispatch('highlight.category', { field: { source: 'obs', key: 'cluster' }, categories: [true] }), { code: 'param-type' });
  // The legend's button names the category by its shown label: actions-highlights-views.spec.mjs presses it.
});

test('asked again (Run again of a stale step): a category or range group takes the cells the view shows now, in its place', async () => {
  const { state, act } = await scene();
  await act('highlight.category', { field: { source: 'obs', key: 'cluster' }, categories: ['b'] });
  await act('highlight.range', { field: { source: 'obs', key: 'score' }, min: 2, max: 4 });
  const [category, range] = groupsOf(state, 'Page 1');
  // The selected view hides cells 5 and 6 (a filter, as the view shows them).
  state.categoryTransparency[5] = 0;
  state.categoryTransparency[6] = 0;

  assert.deepEqual(
    await act('highlight.category', { field: { source: 'obs', key: 'cluster' }, categories: ['b'] }),
    { page: 'Page 1', groups: ['cluster: b'], categories: ['b'], cells: 4, updated: 1 }
  );
  assert.deepEqual(
    await act('highlight.range', { field: { source: 'obs', key: 'score' }, min: 2, max: 4 }),
    { page: 'Page 1', group: range.label, cells: 3, updated: true }
  );
  const [nextCategory, nextRange] = groupsOf(state, 'Page 1');
  assert.equal(groupsOf(state, 'Page 1').length, 2, 'no second group');
  assert.deepEqual([nextCategory.id, nextRange.id], [category.id, range.id], 'each in its place, with its id');
  assert.deepEqual([...nextCategory.cellIndices], [1, 9, 13, 17]);
  assert.deepEqual([...nextRange.cellIndices], [4, 7, 8]);
  assert.deepEqual([...category.cellIndices], [1, 5, 9, 13, 17], 'a value captured before keeps its cells');
  assert.equal(
    highlightActions.find(d => d.type === 'highlight.category').describe({ field: { source: 'obs', key: 'cluster' }, categories: ['b'] }, { categories: ['b'], cells: 4, updated: 1 }),
    'Updated b'
  );

  // No cell of the group visible now: refused, the group keeps its cells.
  for (const i of [1, 9, 13, 17]) state.categoryTransparency[i] = 0;
  await assert.rejects(
    act('highlight.category', { field: { source: 'obs', key: 'cluster' }, categories: ['b'] }),
    { code: 'highlight-categories-hidden' }
  );
  assert.deepEqual([...groupsOf(state, 'Page 1')[0].cellIndices], [1, 9, 13, 17]);
});

test('groups: shown or hidden, removed, on the page shown or a page named; clear a page, clear every page', async () => {
  const { state, act } = await scene();
  await act('highlight.cells', { cells: [0, 2], label: 'A' });
  await act('highlight.page.create', { name: 'Other' });
  await act('highlight.cells', { cells: [4], label: 'B' });
  await act('highlight.cells', { cells: [6], label: 'C' });
  assert.equal(shown(state), 'Other');

  // A group of a page not shown: changed in place, the page shown stays.
  await act('highlight.group.toggle', { group: 'A', enabled: false, page: 'Page 1' });
  assert.equal(groupsOf(state, 'Page 1')[0].enabled, false);
  assert.equal(shown(state), 'Other');
  assert.equal(state.getHighlightedCellCountForPage(state.getHighlightPages()[0].id), 0);
  assert.equal(await act('highlight.group.toggle', { group: 'A', enabled: false, page: 'Page 1' }), null, 'no change, no step');

  await act('highlight.group.toggle', { group: 'B', enabled: false });
  assert.deepEqual([...state._highlightedCellIndices], [3], 'the page shown paints its enabled groups only');
  await act('highlight.group.remove', { group: 'C' });
  assert.deepEqual(groupsOf(state, 'Other').map(g => g.label), ['B']);
  await assert.rejects(act('highlight.group.remove', { group: 'C' }), { code: 'no-such-group' });

  assert.deepEqual(await act('highlight.page.clear', { page: 'Page 1' }), { page: 'Page 1', groups: 1 });
  assert.equal(groupsOf(state, 'Page 1').length, 0);
  assert.equal(await act('highlight.page.clear', { page: 'Page 1' }), null, 'nothing to clear, no step');
  await act('highlight.cells', { cells: [8], label: 'D', page: 'Page 1' });
  assert.deepEqual(await act('highlight.clear-all', {}), { groups: 2 });
  assert.deepEqual(state.getHighlightPages().map(p => p.highlightedGroups.length), [0, 0]);
  assert.deepEqual(pages(state), ['Page 1', 'Other'], 'the pages stay');
});

test('combine: a page of the cells in both or either, shown, with a unique name', async () => {
  const { state, act } = await scene();
  await act('highlight.page.rename', { page: 'Page 1', name: 'A' });
  await act('highlight.cells', { cells: [0, 2, 4] });
  await act('highlight.page.create', { name: 'B' });
  await act('highlight.cells', { cells: [4, 6] });
  assert.deepEqual(await act('highlight.page.combine', { pages: ['A', 'B'], operation: 'intersection' }), { page: 'A and B', cells: 1 });
  assert.equal(shown(state), 'A and B');
  assert.deepEqual(originals(state, groupsOf(state, 'A and B')[0]), [4]);
  assert.deepEqual(await act('highlight.page.combine', { pages: ['A', 'B'], operation: 'intersection' }), { page: 'A and B (2)', cells: 1 });
  assert.deepEqual(await act('highlight.page.combine', { pages: ['A', 'B'], operation: 'union', name: 'Both' }), { page: 'Both', cells: 4 });
  assert.deepEqual(originals(state, groupsOf(state, 'Both')[0]), [0, 2, 4, 6]);
  await assert.rejects(act('highlight.page.combine', { pages: ['A', 'B'], operation: 'union', name: 'Both' }), { code: 'page-name-taken' });
  await assert.rejects(act('highlight.page.combine', { pages: ['A', 'A'], operation: 'union' }), { code: 'param-item-twice' });
});

test('every refusal is an ActionRefused sentence, never a TypeError from inside', async () => {
  const { act } = await scene();
  for (const [type, params, code] of [
    ['highlight.page.switch', { page: 'X' }, 'no-such-page'],
    ['highlight.page.rename', { page: 'X', name: 'Y' }, 'no-such-page'],
    ['highlight.page.recolor', { page: 'X', color: '#000000' }, 'no-such-page'],
    ['highlight.page.delete', { pages: ['X'] }, 'no-such-page'],
    ['highlight.page.clear', { page: 'X' }, 'no-such-page'],
    ['highlight.group.toggle', { group: 'X', enabled: true }, 'no-such-group'],
    ['highlight.group.remove', { group: 'X' }, 'no-such-group'],
  ]) {
    await assert.rejects(act(type, params), { name: 'ActionRefused', code, message: /\.$/ }, type);
  }
});

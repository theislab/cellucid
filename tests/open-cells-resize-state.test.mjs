/**
 * The open cells grown or cut in place (`state/managers/open-cells.js`,
 * `DimensionManager.resizeCells`): every per-cell structure of a DataState
 * grown from `k0` cells to `k`, or cut to it, is, bit for bit, what the
 * same dataset opened at `k` cells directly holds after the same actions —
 * positions of every resident layout and their bounds, loaded obs fields and
 * genes and their caches, continuous statistics and ranges, colors,
 * visibility, the cell mask, category counts, centroids, highlights (a
 * group keeps its cells, the closed ones not shown; a category or range
 * group takes the visible cells added in it too), user-defined categories
 * (one made from a file's column by edits, of what a table says of its
 * categories, or of several columns together, labels the cells added as
 * opening them would; one labeled by hand leaves cells it never labeled
 * missing) and value fields, scores, the filtered count, the identity and
 * priority. Each structure is asserted on its own.
 *
 * The dataset's cells are in priority order (a priority-ordered file, or a
 * subsample opening in it): opening `k` cells reads rows `[0, k)`, so the
 * cells `[0, min)` are the same at both sizes.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { noteCellsRead } from '../assets/js/data/column-forms.js';
import { createDataState } from '../assets/js/app/state/core/data-state.js';
import { createDimensionManager } from '../assets/js/data/dimension-manager.js';
import { createCellIdentity } from '../assets/js/data/cell-identity.js';
import { OPEN_ORDER_PRIORITY } from '../assets/js/data/cell-priority.js';
import { readPositionBounds } from '../assets/js/data/position-layout.js';
import { createHighlightsDomain } from '../assets/js/app/state/domains/highlights.js';
import { resizedCellArray } from '../assets/js/app/state/managers/open-cells.js';
import { hasCategoryFilter } from '../assets/js/app/state/managers/filter-manager.js';
import { combineSteps } from '../assets/js/app/state/managers/field/combined-categories.js';
import { finishSteps } from '../assets/js/app/analysis/shared/concurrency-utils.js';
import { describeOutcome } from '../assets/js/app/open-cells-resize.js';
import { createMulberry32 } from '../assets/js/app/utils/random-utils.js';
import { receiveNotices } from '../assets/js/utils/notices.js';
import { colorsOf, visibleListOf, visibleOf } from './helpers/category-state.mjs';
import { sceneOf } from './helpers/scene.mjs';

const N = 400;
const LAYOUTS = { X_umap_2d: 2, X_umap_3d: 3 };
const random = createMulberry32(0x0ce11);
/** The dataset: every cell's values, in open (priority) order. */
const DATA = Object.freeze({
  X_umap_2d: Float32Array.from({ length: N * 2 }, () => Math.fround(random() * 2 - 1)),
  X_umap_3d: Float32Array.from({ length: N * 3 }, () => Math.fround(random() * 2 - 1)),
  cluster: Uint8Array.from({ length: N }, () => Math.floor(random() * 4)),
  score: Float32Array.from({ length: N }, () => Math.fround(random() * 10)),
  gene: Float32Array.from({ length: N }, () => (random() < 0.4 ? 0 : Math.fround(random() * 5))),
  protein: Float32Array.from({ length: N }, () => Math.floor(random() * 300)),
});
const CATEGORIES = ['a', 'b', 'c', 'd'];

function sameBits(actual, expected, label) {
  assert.ok(ArrayBuffer.isView(actual), `${label}: a typed array`);
  assert.equal(actual.constructor, expected.constructor, `${label}: type`);
  assert.equal(actual.length, expected.length, `${label}: length`);
  assert.deepEqual(
    new Uint8Array(actual.buffer, actual.byteOffset, actual.byteLength),
    new Uint8Array(expected.buffer, expected.byteOffset, expected.byteLength),
    `${label}: bits`
  );
}

/** A viewer that answers what the state asks and records the live points it is given. */
function recordingViewer() {
  const published = [];
  const answers = {
    isDisposed: () => false,
    hasVectorFieldForLayout: () => false,
    hasSnapshots: () => false,
    getViewLayout: () => ({ mode: 'grid', activeId: 'live', liveViewHidden: false }),
    resizeLiveCells: payload => published.push({ kind: 'resize', payload }),
    setData: payload => published.push({ kind: 'set', payload }),
  };
  const viewer = new Proxy(answers, {
    get(target, property) {
      return Object.hasOwn(target, property) ? target[property] : () => {};
    },
  });
  return { viewer, published };
}

/** A DataState showing the first `k` cells of the dataset, both layouts resident, every field loaded. */
/** Show `values` as a protein of a modality the mapping does not map (`prot:CD3`), read, with a copy of it. */
async function addProtein(state, values) {
  // The scene has no catalog of a file: its modality's matrix is said here.
  state.featureMapping = () => ({ modality: 'prot', expression: 'X', log1p: {} });
  state._userDefinedFields.createModalityFeature({ key: 'prot:CD3', modality: 'prot', feature: 'CD3', index: 0 });
  state._injectUserDefinedFieldsForSource('var', state);
  const at = state.varData.fields.findIndex(field => field.key === 'prot:CD3');
  Object.assign(state.varData.fields[at], { values, loaded: true });
  await state.duplicateField('var', at, { newKey: 'CD3 kept' });
}

async function sceneAt(k) {
  const manager = createDimensionManager({
    embeddingsMetadata: {
      default_dimension: 2,
      defaults: { '2d': 'X_umap_2d', '3d': 'X_umap_3d' },
      items: Object.fromEntries(Object.entries(LAYOUTS).map(([key, dimension], index) => [key, {
        label: key,
        dimension,
        path: `obsm/${index}/${Array.from({ length: dimension }, (_, axis) => axis).join('-')}`,
        source: { key, columns: Array.from({ length: dimension }, (_, axis) => axis) },
      }])),
    },
  });
  // Coordinates as the reader hands them: already in the display frame
  // (the frame is the first opening's and does not move, `adoptTransforms`).
  manager.loadLayout = async layoutKey => {
    const dimension = LAYOUTS[layoutKey];
    manager.loadedTransformCache.set(layoutKey, { center: [0, 0, 0], scale: 1 });
    return DATA[layoutKey].slice(0, k * dimension);
  };
  manager.publishCellCount(k);
  await manager.getPositions('X_umap_2d');
  await manager.getPositions('X_umap_3d');
  const { viewer, published } = recordingViewer();
  const state = createDataState({ viewer, labelLayer: null });
  state.setDimensionManager(manager);
  state.initVarData({ fields: [{ key: 'GENE1', kind: 'continuous', path: 'var/0', values: DATA.gene.slice(0, k) }] });
  manager.setViewLayout('live', 'X_umap_2d');
  state.initScene(sceneOf(state, manager.getResidentPositions('X_umap_2d')), {
    fields: [
      { key: 'cluster', kind: 'category', categories: [...CATEGORIES], codes: DATA.cluster.slice(0, k) },
      { key: 'score', kind: 'continuous', values: DATA.score.slice(0, k) },
    ],
  });
  state.setCellIdentity(createCellIdentity({ nObs: N, kept: k === N ? null : Uint32Array.from({ length: k }, (_, i) => i) }));
  state.setCellPriority(OPEN_ORDER_PRIORITY);
  // Loaded as the app loads them (each in its cache).
  await state.ensureFieldLoaded(0);
  await state.ensureFieldLoaded(1);
  await state.ensureVarFieldLoaded(0);
  await addProtein(state, DATA.protein.slice(0, k));
  return { state, manager, published, k };
}

/** What a table says of the clusters: a number, and a label of its own; 'c' has neither. */
function tableOfClusters(state) {
  state.tableToNewFields(state.obsData.fields.findIndex(field => field.key === 'cluster'), {
    columns: [{ name: 'dose', kind: 'continuous', values: [0.5, 10, null, 2] }, { name: 'arm', kind: 'categorical', values: ['drug', 'control', null, 'drug'] }],
    from: 'doses.csv, cluster',
  });
}

/** What a person did, the same at any size `k0` it was done at (on cells below `k0`). */
function act(state, k0) {
  const clusterAt = () => state.obsData.fields.findIndex(field => field.key === 'cluster');
  tableOfClusters(state);
  // Edits of a file's column, chained: two clusters merged into a new
  // field in its place, then one of its categories deleted to unassigned.
  const merged = state.mergeCategoriesToNewField(clusterAt(), 0, 1, { editInPlace: false });
  state.deleteCategoryToUnassigned(merged.newFieldIndex, 2, { editInPlace: true, unassignedLabel: 'none' });
  // A user-defined category and a pushed value column on the cells open then.
  const regionCodes = new Uint8Array(state.pointCount).fill(255);
  for (let i = 0; i < Math.min(k0, state.pointCount); i++) regionCodes[i] = i % 3 === 0 ? 0 : i % 3 === 1 ? 1 : 255;
  state.upsertUserDefinedCategoricalField({ key: 'regions', categories: ['left', 'right'], codes: regionCodes });
  const pushed = new Float32Array(state.pointCount).fill(Number.NaN);
  for (let i = 0; i < Math.min(k0, state.pointCount); i++) pushed[i] = Math.fround(i / 7);
  state.upsertUserDefinedContinuousField({ key: 'pushed', values: pushed, operation: { type: 'notebook-push' } });
  // Fields: score's statistics made, with a filter inside them; cluster shown, 'b' hidden.
  const score = state.obsData.fields.find(field => field.key === 'score');
  state.ensureContinuousMetadata(score);
  score._continuousFilter = { min: 2, max: 8 };
  score._continuousColorRange = { min: 2, max: 8 };
  const clusterIndex = state.obsData.fields.findIndex(field => field.key === 'cluster');
  state.setActiveField(clusterIndex);
  state.setVisibilityForCategory(state.obsData.fields[clusterIndex], 1, false);
  // Cells hidden by hand, and highlight groups (one past the cut), among
  // the cells open when it was done.
  const below = cells => Uint32Array.from(cells.filter(cell => cell < k0 && cell < state.pointCount));
  state.setCellVisibility(below([3, 11, 97]), false);
  state.ensureHighlightPage();
  state.addHighlightDirect({ type: 'lasso', label: 'early', cellIndices: below([0, 2, 5, 40]) });
  // The last cell open at `k0`: a group of it alone exists where it is open.
  const late = below([k0 - 1]);
  if (late.length > 0) state.addHighlightDirect({ type: 'lasso', label: 'late', cellIndices: late });
  // Groups made by a rule: a category clicked, a range brushed (visible cells only).
  state.addHighlightFromCategory(clusterIndex, 2, 'obs');
  state.addHighlightFromRange(state.obsData.fields.findIndex(field => field.key === 'score'), 3, 5, 'obs');
}

/** Grow or cut `scene` to `k` in place, reading the added rows from the dataset. */
function resize(scene, k) {
  const { state, manager } = scene;
  const from = state.pointCount;
  const added = new Map();
  if (k > from) {
    for (const [layoutKey, dimension] of Object.entries(LAYOUTS)) {
      const positions = DATA[layoutKey].slice(from * dimension, k * dimension);
      added.set(layoutKey, { positions, bounds: readPositionBounds(positions, dimension), unplacedCount: 0, unplacedNames: [] });
    }
  }
  const layouts = manager.resizeCells(k, added);
  const outcome = state.resizeOpenCells({
    n: k,
    identity: createCellIdentity({ nObs: N, kept: k === N ? null : Uint32Array.from({ length: k }, (_, i) => i) }),
    priority: OPEN_ORDER_PRIORITY,
    positions: layouts.get('X_umap_2d'),
    obs: k > from ? new Map([['cluster', { codes: DATA.cluster.slice(from, k) }], ['score', { values: DATA.score.slice(from, k) }]]) : new Map(),
    var: k > from ? new Map([['GENE1', { values: DATA.gene.slice(from, k) }], ['prot:CD3', { values: DATA.protein.slice(from, k) }]]) : new Map(),
  });
  state.publishResizedCells({ layoutKey: 'X_umap_2d', from });
  return outcome;
}

/** Every per-cell structure of `subject` against `reference`, one assertion each. */
function assertSameState(subject, reference, label) {
  const s = subject.state;
  const r = reference.state;
  assert.equal(s.pointCount, r.pointCount, `${label}: pointCount`);
  assert.equal(s.cellIdentity.digest, r.cellIdentity.digest, `${label}: identity`);
  assert.equal(s.cellPriority, r.cellPriority, `${label}: priority`);
  sameBits(s.positionsArray, r.positionsArray, `${label}: live positions`);
  for (const [layoutKey, dimension] of Object.entries(LAYOUTS)) {
    const mine = subject.manager.getResidentPositions(layoutKey);
    sameBits(mine, reference.manager.getResidentPositions(layoutKey), `${label}: ${layoutKey} positions`);
    assert.deepEqual(readPositionBounds(mine, dimension), readPositionBounds(reference.manager.getResidentPositions(layoutKey), dimension), `${label}: ${layoutKey} bounds`);
  }
  assert.equal(subject.manager.nCells, reference.manager.nCells, `${label}: dimension manager cell axis`);
  const fieldOf = (state, key) => state.obsData.fields.find(field => field.key === key);
  sameBits(fieldOf(s, 'cluster').codes, fieldOf(r, 'cluster').codes, `${label}: cluster codes`);
  sameBits(fieldOf(s, 'score').values, fieldOf(r, 'score').values, `${label}: score values`);
  sameBits(s._fieldDataCache.get('cluster').codes, r._fieldDataCache.get('cluster').codes, `${label}: cluster cache`);
  sameBits(s.varData.fields[0].values, r.varData.fields[0].values, `${label}: gene values`);
  for (const key of ['prot:CD3', 'CD3 kept']) {
    const [mine, theirs] = [s, r].map(state => state.varData.fields.find(field => field.key === key));
    sameBits(mine.values, theirs.values, `${label}: ${key}`);
  }
  for (const name of ['_continuousStats', '_continuousFilter', '_continuousColorRange', '_positiveStats']) {
    assert.deepEqual(fieldOf(s, 'score')[name], fieldOf(r, 'score')[name], `${label}: score ${name}`);
  }
  sameBits(s.colorsArray, r.colorsArray, `${label}: colors`);
  sameBits(s.categoryTransparency, r.categoryTransparency, `${label}: visibility`);
  sameBits(s.cellVisibilityMask, r.cellVisibilityMask, `${label}: cell mask`);
  assert.deepEqual(s.filteredCount, r.filteredCount, `${label}: filtered count`);
  assert.deepEqual(fieldOf(s, 'cluster')._categoryCounts, fieldOf(r, 'cluster')._categoryCounts, `${label}: category counts`);
  sameBits(s.centroidPositions, r.centroidPositions, `${label}: centroid positions`);
  sameBits(s.centroidColors, r.centroidColors, `${label}: centroid colors`);
  assert.deepEqual(fieldOf(s, 'cluster').centroidsByLayout.get('X_umap_2d'), fieldOf(r, 'cluster').centroidsByLayout.get('X_umap_2d'), `${label}: centroid table`);
  // One with no cell open is there where it was made only.
  const groups = state => state.getHighlightPages().map(page => page.highlightedGroups.filter(group => group.cellCount > 0).map(group => ({ type: group.type, label: group.label, cells: Array.from(group.cellIndices), count: group.cellCount })));
  assert.deepEqual(groups(s), groups(r), `${label}: highlight groups`);
  sameBits(s.highlightArray, r.highlightArray, `${label}: highlight array`);
  sameBits(s._highlightedCellIndices, r._highlightedCellIndices, `${label}: highlighted cells`);
  sameBits(fieldOf(s, 'regions').codes, fieldOf(r, 'regions').codes, `${label}: user-defined codes`);
  sameBits(fieldOf(s, 'cluster (merged)').codes, fieldOf(r, 'cluster (merged)').codes, `${label}: edited column's codes`);
  assert.deepEqual(fieldOf(s, 'cluster (merged)').categories, fieldOf(r, 'cluster (merged)').categories, `${label}: edited column's categories`);
  assert.deepEqual(fieldOf(s, 'cluster (merged)').centroidsByLayout.get('X_umap_2d'), fieldOf(r, 'cluster (merged)').centroidsByLayout.get('X_umap_2d'), `${label}: edited column's centroids`);
  assert.deepEqual(fieldOf(s, 'regions').centroidsByLayout.get('X_umap_2d'), fieldOf(r, 'regions').centroidsByLayout.get('X_umap_2d'), `${label}: user-defined centroids`);
  sameBits(fieldOf(s, 'pushed').values, fieldOf(r, 'pushed').values, `${label}: pushed values`);
  sameBits(fieldOf(s, 'dose').values, fieldOf(r, 'dose').values, `${label}: a table's numbers`);
  sameBits(fieldOf(s, 'arm').codes, fieldOf(r, 'arm').codes, `${label}: a table's labels`);
}

for (const [k0, k] of [[120, 400], [400, 150], [60, 61], [250, 90]]) {
  test(`${k0} → ${k} cells in place is, structure by structure, the dataset opened at ${k} with the same actions`, async () => {
    const subject = await sceneAt(k0);
    act(subject.state, k0);
    const outcome = resize(subject, k);
    const reference = await sceneAt(k);
    act(reference.state, k0);
    assertSameState(subject, reference, `${k0}→${k}`);
    // The viewer was given the new points in place (the camera stays), not a new dataset.
    assert.equal(subject.published.at(-1).kind, 'resize');
    assert.equal(subject.published.at(-1).payload.positions.length, 2 * k);
    assert.deepEqual(outcome.resetRanges, []);
  });
}

test('a chain of steps (a progressive opening, then Apply down and up) lands where opening there does', async () => {
  const subject = await sceneAt(25);
  act(subject.state, 25);
  for (const k of [50, 100, 200, 400, 130, 300]) resize(subject, k);
  const reference = await sceneAt(300);
  act(reference.state, 25);
  assertSameState(subject, reference, 'chain');
});

test('a combined column labels the cells opened later by what they have in both fields, a combination no open cell had as a category more', async () => {
  const scene = await sceneAt(400);
  const { state } = scene;
  const codes = DATA.cluster.map((code, cell) => (cell < 60 && code === 3 ? 0 : code));
  resize(scene, 60);
  const at = key => state.obsData.fields.findIndex(field => field.key === key);
  Object.assign(state.obsData.fields[at('cluster')], { codes: codes.slice(0, 60) });
  // The other field is the person's own: what a table says of the clusters.
  state.tableToNewFields(at('cluster'), { columns: [{ name: 'arm', kind: 'categorical', values: ['drug', 'control', null, 'drug'] }], from: null });
  const source = key => {
    const field = state.obsData.fields[at(key)];
    return { codes: field.codes, names: field.categories.map(String), labels: field.categories.map(String), places: field.categories.map((_, index) => index) };
  };
  const { categories, parts, codes: pairs } = finishSteps(combineSteps([source('cluster'), source('arm')]));
  assert.deepEqual(categories, ['a · drug', 'b · control'], 'c has no arm, and no open cell is of d');
  state.combineToNewField([at('cluster'), at('arm')], { categories, parts, codes: pairs, newKey: 'both' });
  const both = () => state.obsData.fields[at('both')];
  state.setColorForCategory(both(), 1, [0, 1, 0]);
  resize(scene, 400);
  assert.deepEqual(both().categories, ['a · drug', 'b · control', 'd · drug']);
  for (let cell = 60; cell < 400; cell++) {
    assert.equal(both().categories[both().codes[cell]], ['a · drug', 'b · control', undefined, 'd · drug'][DATA.cluster[cell]]);
  }
  assert.deepEqual([...both()._categoryColors.slice(3, 6)], [0, 255, 0], 'a color chosen stays');
  // Fewer cells, then all again: nothing is named twice.
  resize(scene, 60);
  resize(scene, 400);
  assert.deepEqual(both().categories, ['a · drug', 'b · control', 'd · drug']);
});

test('a donor none of whose cells was open has its value from the table once its cells open, a table on a field of the person\'s own too', async () => {
  const scene = await sceneAt(400);
  const { state } = scene;
  // The first 60 cells hold no 'd' (3): theirs is known from the table alone.
  const codes = DATA.cluster.map((code, cell) => (cell < 60 && code === 3 ? 0 : code));
  const cluster = () => state.obsData.fields.find(field => field.key === 'cluster');
  resize(scene, 60);
  Object.assign(cluster(), { codes: codes.slice(0, 60) });
  const at = key => state.obsData.fields.findIndex(field => field.key === key);
  state.tableToNewFields(at('cluster'), { columns: [{ name: 'age', kind: 'continuous', values: [40, 50, null, 82] }], from: null });
  state.groupCategoriesToNewField(at('cluster'), { groups: [{ label: 'ab', members: [0, 1] }], restLabel: null, newKey: 'pairs' });
  const pairs = state.obsData.fields[at('pairs')];
  state.tableToNewFields(at('pairs'), { columns: [{ name: 'site', kind: 'categorical', values: pairs.categories.map(name => ({ ab: 'Munich', c: 'Bonn' })[name] ?? null) }], from: null });
  // Its field renamed, and another made since under the name that had: it stays of the field it was made of.
  state.renameField('obs', at('pairs'), 'pairs of clusters');
  state.upsertUserDefinedCategoricalField({ key: 'pairs', categories: ['c', 'ab'], codes: new Uint8Array(60) });
  resize(scene, 400);
  const { values } = state.obsData.fields[at('age')];
  const site = state.obsData.fields[at('site')];
  for (let cell = 60; cell < 400; cell++) {
    assert.equal(values[cell], [40, 50, NaN, 82][DATA.cluster[cell]]);
    assert.equal(site.categories[site.codes[cell]], ['Munich', 'Munich', 'Bonn', undefined][DATA.cluster[cell]]);
  }
});

test('a highlight keeps its cells and a label set by hand its labels while some are closed: the open ones are shown, and all once all are open', async () => {
  const scene = await sceneAt(400);
  const { state } = scene;
  const domain = createHighlightsDomain({ state, refreshUi: () => {} });
  const labels = Uint8Array.from({ length: 400 }, (_, i) => [0, 1, 255][i % 3]);
  const pushed = Float32Array.from({ length: 400 }, (_, i) => (i % 5 === 0 ? Number.NaN : i));
  state.upsertUserDefinedCategoricalField({ key: 'regions', categories: ['left', 'right'], codes: labels.slice() });
  state.upsertUserDefinedContinuousField({ key: 'pushed', values: pushed.slice(), operation: { type: 'notebook-push' } });
  const fieldOf = key => state.obsData.fields.find(field => field.key === key);
  const recorded = () => domain.capture().pages[0].groups.map(group => Array.from(group.cells));
  const shown = () => state.getHighlightPages()[0].highlightedGroups.map(group => Array.from(state.cellIdentity.toOriginal(group.cellIndices)));
  const clusterIndex = state.obsData.fields.findIndex(field => field.key === 'cluster');
  state.setActiveField(clusterIndex);
  state.ensureHighlightPage();
  state.addHighlightDirect({ type: 'lasso', label: 'picked', cellIndices: Uint32Array.of(3, 90, 180, 260, 399) });
  // One of a category, without cells hidden by hand then; the category is hidden since: no rule gives it its cells back.
  const handHidden = Uint32Array.from({ length: 100 }, (_, i) => 200 + i);
  state.setCellVisibility(handHidden, false);
  state.addHighlightFromCategory(clusterIndex, 2, 'obs');
  const made = shown();
  state.setVisibilityForCategory(state.obsData.fields[clusterIndex], 2, false);
  // Of 3 open cells none is a highlight's: each stays, empty.
  for (const k of [200, 60, 3, 150, 400]) {
    resize(scene, k);
    assert.deepEqual(shown(), made.map(cells => cells.filter(cell => cell < k)), `the cells shown of ${k} open`);
    assert.deepEqual(state.getHighlightPages()[0].highlightedGroups.map(group => group.cellCount), shown().map(cells => cells.length), `their counts of ${k} open`);
    assert.equal(state.getHighlightedCellCountForPage(state.getActivePageId()), new Set(shown().flat()).size, `the page's cells of ${k} open`);
    assert.deepEqual(recorded(), made, `the cells recorded of ${k} open`);
    sameBits(fieldOf('regions').codes, labels.slice(0, k), `the labels of ${k} open`);
    sameBits(fieldOf('pushed').values, pushed.slice(0, k), `the values of ${k} open`);
  }

  // A category's group takes the visible cells opened in it beside those it names, closed ones among them.
  state.setVisibilityForCategory(state.obsData.fields[clusterIndex], 2, true);
  resize(scene, 100);
  assert.deepEqual(recorded(), made);
  resize(scene, 300);
  made[1] = [...made[1], ...Array.from(handHidden).filter(cell => DATA.cluster[cell] === 2)].sort((a, b) => a - b);
  assert.deepEqual(recorded(), made);

  // Put in another order in place, it is the same cells still.
  const order = Uint32Array.from({ length: 300 }, (_, i) => 299 - i);
  const identity = createCellIdentity({ nObs: N, kept: Uint32Array.from({ length: 300 }, (_, i) => i), openOrder: order });
  const positions = scene.manager.reorderCells(order).get('X_umap_2d');
  state.reorderOpenCells({ identity, priority: OPEN_ORDER_PRIORITY, positions, order });
  state.publishResizedCells({ layoutKey: 'X_umap_2d', from: 300 });
  assert.deepEqual(shown().map(cells => cells.sort((a, b) => a - b)), made.map(cells => cells.filter(cell => cell < 300)));
  assert.deepEqual(recorded(), made);
  sameBits(fieldOf('regions').codes, labels.slice(0, 300).reverse(), 'the labels in the other order');
  resize(scene, 400);
  sameBits(fieldOf('regions').codes.slice(300), labels.slice(300), 'the labels of the cells closed until then');
  sameBits(fieldOf('pushed').values.slice(300), pushed.slice(300), 'their values');
  assert.deepEqual(recorded(), made);
});

test('for how many cells a gene was known is told of the cells open: of fewer once some are closed, up to the first unknown in another order', async () => {
  const scene = await sceneAt(400);
  const { state } = scene;
  const gene = state.varData.fields[0];
  const all = gene.values.slice();
  noteCellsRead(gene.values.fill(Number.NaN, 150), 150);
  const edge = 0;
  const codes = Uint8Array.from(gene.values, value => (Number.isNaN(value) ? 255 : value > edge ? 1 : 0));
  state.cutToNewField('var', 0, { edges: [edge], categories: ['low', 'high'], codes, newKey: 'the cut' });
  state.ensureHighlightPage();
  state.addHighlightFromRange(0, edge + 1e-6, 1e6, 'var');
  const cut = state.obsData.fields.find(field => field.key === 'the cut');
  const [group] = state.getHighlightPages()[0].highlightedGroups;
  const known = () => [cut._operation.known, state.getHighlightPages()[0].highlightedGroups[0].known];
  assert.deepEqual(known(), [150, 150]);
  resize(scene, 300);
  assert.deepEqual(known(), [150, 150], 'cells closed that were not known');
  resize(scene, 100);
  assert.deepEqual(known(), [100, 100]);
  resize(scene, 300);
  assert.deepEqual(known(), [300, 300], 'the cells opened again are read');
  assert.deepEqual(Array.from(cut.codes), Array.from(all.slice(0, 300), value => (value > edge ? 1 : 0)));
  assert.deepEqual(Array.from(state.getHighlightPages()[0].highlightedGroups[0].cellIndices), [...all.slice(0, 300).keys()].filter(cell => all[cell] > edge));
  assert.equal(group.type, 'range');

  // Known are the first 200; the 40th cell of the other order is the first that was not.
  state._renumberKnown(() => 200);
  const order = Uint32Array.from({ length: 300 }, (_, i) => (i < 40 ? i : i === 40 ? 250 : i <= 250 ? i - 1 : i));
  const identity = createCellIdentity({ nObs: N, kept: Uint32Array.from({ length: 300 }, (_, i) => i), openOrder: order });
  state.reorderOpenCells({ identity, priority: OPEN_ORDER_PRIORITY, positions: scene.manager.reorderCells(order).get('X_umap_2d'), order });
  assert.deepEqual(known(), [40, 40]);
});

test('every field encoding keeps its whole cache entry through a chain of resizes', async () => {
  // Columns whose categories the file does not state (text, boolean) are
  // found by their first load and kept in the cache beside the codes
  // (`field/loading.js`): the rows of every later step are read under them.
  const n = N;
  const flags = Uint8Array.from({ length: n }, (_, i) => (i % 5 === 0 ? 1 : 0));
  const notes = Uint8Array.from({ length: n }, (_, i) => (i % 7 === 0 ? 2 : i % 2));
  const nullable = Float32Array.from({ length: n }, (_, i) => (i % 4 === 0 ? Number.NaN : i / 3));
  const scene = await sceneAt(40);
  const { state } = scene;
  const found = {
    flag: { categories: ['False', 'True'], palette: null, codes: flags },
    note: { categories: ['x', 'y', 'z'], palette: [[1, 2, 3], [4, 5, 6], [7, 8, 9]], codes: notes },
  };
  for (const [key, { categories, palette, codes }] of Object.entries(found)) {
    state.obsData.fields.push({ key, kind: 'category', categories: [...categories], codes: codes.slice(0, 40), loaded: true, _loadingPromise: null });
    state._fieldDataCache.set(key, { codes: state.obsData.fields.at(-1).codes, categories, palette });
  }
  state.obsData.fields.push({ key: 'maybe', kind: 'continuous', values: nullable.slice(0, 40), loaded: true, _loadingPromise: null });
  state._fieldDataCache.set('maybe', { values: state.obsData.fields.at(-1).values });
  for (const k of [90, 200, 70, 333, 120]) {
    const { manager } = scene;
    const from = state.pointCount;
    const added = new Map();
    if (k > from) {
      for (const [layoutKey, dimension] of Object.entries(LAYOUTS)) {
        const positions = DATA[layoutKey].slice(from * dimension, k * dimension);
        added.set(layoutKey, { positions, bounds: readPositionBounds(positions, dimension), unplacedCount: 0, unplacedNames: [] });
      }
    }
    const layouts = manager.resizeCells(k, added);
    const rows = (array, key) => (k > from ? [[key, array.slice(from, k)]] : []);
    state.resizeOpenCells({
      n: k,
      identity: createCellIdentity({ nObs: N, kept: Uint32Array.from({ length: k }, (_, i) => i) }),
      priority: OPEN_ORDER_PRIORITY,
      positions: layouts.get('X_umap_2d'),
      obs: new Map([
        ...rows(DATA.cluster, 'cluster').map(([key, codes]) => [key, { codes }]),
        ...rows(DATA.score, 'score').map(([key, values]) => [key, { values }]),
        ...rows(flags, 'flag').map(([key, codes]) => [key, { codes }]),
        ...rows(notes, 'note').map(([key, codes]) => [key, { codes }]),
        ...rows(nullable, 'maybe').map(([key, values]) => [key, { values }]),
      ]),
      var: new Map(rows(DATA.gene, 'GENE1').map(([key, values]) => [key, { values }])),
    });
    state.publishResizedCells({ layoutKey: 'X_umap_2d', from });
    for (const [key, { categories, palette, codes }] of Object.entries(found)) {
      const entry = state._fieldDataCache.get(key);
      assert.deepEqual(entry.categories, categories, `${k}: ${key}'s categories stay in its cache`);
      assert.deepEqual(entry.palette, palette, `${k}: ${key}'s palette stays in its cache`);
      sameBits(entry.codes, codes.slice(0, k), `${k}: ${key}'s codes`);
      assert.equal(state.obsData.fields.find(field => field.key === key).codes, entry.codes, `${k}: ${key}: the field's codes are the cache's`);
    }
    sameBits(state._fieldDataCache.get('maybe').values, nullable.slice(0, k), `${k}: nullable values (NaN kept)`);
    sameBits(state._varFieldDataCache.get('GENE1').values, DATA.gene.slice(0, k), `${k}: gene cache`);
  }
});

test('a range of which no cell is left is reset and said; a text column with new values is read again', async () => {
  const scene = await sceneAt(300);
  const score = scene.state.obsData.fields.find(field => field.key === 'score');
  scene.state.ensureContinuousMetadata(score);
  // A filter on the highest values only, then cut to cells whose scores lie below it.
  const below = DATA.score.slice(0, 300).reduce((max, value, i) => (i < 40 ? Math.max(max, value) : max), -Infinity);
  score._continuousFilter = { min: Math.fround(below + 1e-3), max: score._continuousStats.max };
  const kept = Math.max(...DATA.score.slice(0, 40)) < score._continuousFilter.min;
  const outcome = resize(scene, 40);
  if (kept) assert.deepEqual(outcome.resetRanges, ['the filter of score']);
  assert.ok(score._continuousFilter.min >= score._continuousStats.min && score._continuousFilter.max <= score._continuousStats.max);

  // A text column whose added cells hold labels it had not shown: its
  // categories grow by label in place, what was set per category kept.
  const grown = await sceneAt(30);
  const labelField = {
    key: 'label', kind: 'category', categories: ['x', 'z'], palette: [[1, 0, 0], [0, 0, 1]], codes: Uint8Array.from({ length: 30 }, (_, i) => (i % 3 === 2 ? 255 : i % 3)),
    loaded: true, _loadingPromise: null, _categoryColors: colorsOf([[0.5, 0.5, 0.5], [0, 0, 1]]), _categoryVisible: visibleOf([false, true]),
  };
  grown.state.obsData.fields.push(labelField);
  const from = grown.state.pointCount;
  const layouts = grown.manager.resizeCells(60, new Map(Object.entries(LAYOUTS).map(([key, dimension]) => {
    const positions = DATA[key].slice(from * dimension, 60 * dimension);
    return [key, { positions, bounds: readPositionBounds(positions, dimension), unplacedCount: 0, unplacedNames: [] }];
  })));
  const grownLabels = ['A', 'x', 'y', 'z'];
  const grownPalette = [[0, 1, 0], [1, 0, 0], [1, 1, 0], [0, 0, 1]];
  const result = grown.state.resizeOpenCells({
    n: 60,
    identity: createCellIdentity({ nObs: N, kept: Uint32Array.from({ length: 60 }, (_, i) => i) }),
    priority: OPEN_ORDER_PRIORITY,
    positions: layouts.get('X_umap_2d'),
    obs: new Map([
      ['cluster', { codes: DATA.cluster.slice(30, 60) }],
      ['score', { values: DATA.score.slice(30, 60) }],
      // The added rows coded under the grown categories: 'y' and 'A' are new.
      ['label', { codes: Uint8Array.from({ length: 30 }, (_, i) => [0, 2, 3][i % 3]), categories: grownLabels, palette: grownPalette }],
    ]),
    var: new Map([['GENE1', { values: DATA.gene.slice(30, 60) }], ['prot:CD3', { values: DATA.protein.slice(30, 60) }]]),
  });
  const label = grown.state.obsData.fields.find(field => field.key === 'label');
  assert.equal(label.loaded, true, 'nothing is read again');
  assert.deepEqual(label.categories, grownLabels);
  // The cells it held are recoded by label: x (0 → 1), z (1 → 3), missing kept.
  assert.deepEqual(Array.from(label.codes.subarray(0, 6)), [1, 3, 255, 1, 3, 255]);
  assert.deepEqual(Array.from(label.codes.subarray(30, 33)), [0, 2, 3]);
  assert.deepEqual(label._categoryColors, colorsOf([[0, 1, 0], [0.5, 0.5, 0.5], [1, 1, 0], [0, 0, 1]]), 'a color set by hand stays with its label');
  assert.deepEqual(visibleListOf(label), [true, false, true, true], 'a hidden category stays hidden');
  assert.deepEqual(result.released, []);
  assert.deepEqual(result.extended, ['label']);
  assert.deepEqual(grown.state._fieldDataCache.get('label')?.categories ?? grownLabels, grownLabels);
});

test('a field whose added rows were not read is released: every later pass goes on, and a filter it held is reset and said', async () => {
  const scene = await sceneAt(30);
  const { state, manager } = scene;
  const cluster = state.obsData.fields.find(field => field.key === 'cluster');
  const score = state.obsData.fields.find(field => field.key === 'score');
  state.setActiveField(state.obsData.fields.indexOf(score));
  state.ensureCategoryMetadata(cluster);
  state.setVisibilityForCategory(cluster, 0, false);
  assert.ok(state.filteredCount.shown < 30, 'the filter narrows the view');
  const layouts = manager.resizeCells(60, new Map(Object.entries(LAYOUTS).map(([key, dimension]) => {
    const positions = DATA[key].slice(30 * dimension, 60 * dimension);
    return [key, { positions, bounds: readPositionBounds(positions, dimension), unplacedCount: 0, unplacedNames: [] }];
  })));
  // No added rows of cluster: it cannot be extended to the new cells.
  const outcome = state.resizeOpenCells({
    n: 60,
    identity: createCellIdentity({ nObs: N, kept: Uint32Array.from({ length: 60 }, (_, i) => i) }),
    priority: OPEN_ORDER_PRIORITY,
    positions: layouts.get('X_umap_2d'),
    obs: new Map([['score', { values: DATA.score.slice(30, 60) }]]),
    var: new Map([['GENE1', { values: DATA.gene.slice(30, 60) }], ['prot:CD3', { values: DATA.protein.slice(30, 60) }]]),
  });
  assert.deepEqual(outcome.released, ['field cluster']);
  assert.deepEqual(outcome.resetFilters, ['cluster']);
  assert.match(describeOutcome(outcome), /The filter of "cluster" could not be kept on the cells added/);
  assert.equal(cluster.loaded, false);
  assert.equal(hasCategoryFilter(cluster), false);
  // The pass reads no codes of a released field that filters nothing, and shows every cell.
  state.computeGlobalVisibility();
  assert.deepEqual(state.filteredCount, { shown: 60, total: 60 });
});

test('a field let go of and picked again after the cells changed is measured again, its color range carried', async () => {
  const scene = await sceneAt(150);
  const { state } = scene;
  // Values whose range grows with the cells.
  const values = Float32Array.from({ length: N }, (_, cell) => cell % 200);
  let open = 150;
  let readFor = N;
  state.setVarFieldLoader(async () => ({ values: values.map((value, cell) => (cell < readFor ? value : Number.NaN)).slice(0, open) }));
  const gene = state.varData.fields[0];
  state._varFieldDescriptors = Object.freeze([Object.freeze({ key: 'GENE1', kind: 'continuous', path: 'var/0' })]);
  const letGo = () => { state.setActiveField(0); assert.equal(state.unloadVarField(0), true); };
  const pick = async () => { await state.ensureVarFieldLoaded(0, { silent: true }); state.setActiveVarField(0); return [gene._continuousStats, gene._continuousColorRange]; };
  letGo();
  assert.deepEqual((await pick())[0], { min: 0, max: 149 });
  state.setContinuousColorRange(0, 0, 40);
  letGo();
  // Grown, then cut: a bound at the values' own follows them, one a person set stays while a value lies in it.
  open = 300;
  resize(scene, 300);
  assert.deepEqual(await pick(), [{ min: 0, max: 199 }, { min: 0, max: 40 }]);
  letGo();
  open = 30;
  resize(scene, 30);
  assert.deepEqual(await pick(), [{ min: 0, max: 29 }, { min: 0, max: 29 }]);
  letGo();
  // Genes read for more of the cells open.
  open = 300;
  resize(scene, 300);
  readFor = 20;
  assert.deepEqual((await pick())[0], { min: 0, max: 19 });
  letGo();
  state._varFieldDataCache.clear();
  readFor = N;
  assert.deepEqual((await pick())[0], { min: 0, max: 199 });
  // A range no cell read now lies in is not kept, and that is said.
  state.setContinuousColorRange(0, 150, 180);
  letGo();
  state._varFieldDataCache.clear();
  readFor = 100;
  const said = [];
  receiveNotices(() => ({ info: text => said.push(text) }));
  assert.deepEqual(await pick(), [{ min: 0, max: 99 }, { min: 0, max: 99 }]);
  assert.deepEqual(said, [describeOutcome({ extended: [], resetRanges: ['the color range of GENE1'] })]);
  letGo();
  // No value among the cells read: it loads, and picking it says why nothing can be drawn.
  state._varFieldDataCache.clear();
  readFor = 0;
  await state.ensureVarFieldLoaded(0, { silent: true });
  assert.throws(() => state.setActiveVarField(0), { name: 'UndrawableContinuousPayloadError' });
  // A column of the cells, let go of to make room (`field/residency.js`), the same.
  const score = state.obsData.fields.findIndex(field => field.key === 'score');
  state._obsFieldDescriptors = Object.freeze(state.obsData.fields.map((field, index) => (index === score ? Object.freeze({ key: 'score', kind: 'continuous' }) : null)));
  state.setFieldLoader(async () => ({ values: DATA.score.slice(0, state.pointCount) }));
  Object.assign(state.obsData.fields[score], { loaded: false, values: undefined, _continuousStats: { min: 3, max: 4 } });
  state._fieldDataCache.clear();
  await state.ensureFieldLoaded(score, { silent: true });
  state.setActiveField(score);
  assert.equal(state.obsData.fields[score]._continuousStats.max, DATA.score.slice(0, 300).reduce((max, value) => Math.max(max, value)));
});

test('a load under way when the cells change is superseded, and a resize keeps the live view alone', async () => {
  const scene = await sceneAt(80);
  const before = scene.state.getDatasetGeneration();
  resize(scene, 160);
  assert.notEqual(scene.state.getDatasetGeneration(), before, 'loads of the earlier cells cannot publish');
  scene.state.createViewFromSource('live', 'snap_1');
  assert.throws(() => resize(scene, 200), { code: 'open-cells-views-kept' });
});

test('a field picked while the cells change is loaded on the cells after it, not lost', async () => {
  const { beginCellsChange } = await import('../assets/js/data/open-cells-work.js');
  const scene = await sceneAt(80);
  const { state } = scene;
  // A column not loaded yet, read by a loader of the cells open when it reads.
  state.obsData.fields.push({ key: 'later', kind: 'continuous', loaded: false, _loadingPromise: null, _loadingSignal: null });
  state._obsFieldDescriptors = Object.freeze([...state._obsFieldDescriptors, Object.freeze({ key: 'later', kind: 'continuous' })]);
  const index = state.obsData.fields.length - 1;
  const read = [];
  state.setFieldLoader(async () => {
    read.push(state.pointCount);
    return { values: DATA.score.slice(0, state.pointCount) };
  });
  // The change under way: the load waits for it, then reads the cells after.
  const end = beginCellsChange();
  const picked = state.ensureFieldLoaded(index, { silent: true });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(read, [], 'nothing read on the cells before');
  resize(scene, 160);
  end();
  const field = await picked;
  assert.deepEqual(read, [160]);
  assert.equal(field.loaded, true);
  sameBits(field.values, DATA.score.slice(0, 160), 'its values, on the cells open now');
});

test('resizedCellArray keeps the shared rows and fills or takes the rest', () => {
  const values = Float32Array.of(1, 2, 3, 4, 5, 6);
  sameBits(resizedCellArray(values, 3, 2, { width: 2 }), Float32Array.of(1, 2, 3, 4), 'cut');
  sameBits(resizedCellArray(values, 3, 4, { width: 2, added: Float32Array.of(7, 8) }), Float32Array.of(1, 2, 3, 4, 5, 6, 7, 8), 'grown');
  sameBits(resizedCellArray(Uint8Array.of(1, 0), 2, 4, { fill: 1 }), Uint8Array.of(1, 0, 1, 1), 'filled');
  assert.throws(() => resizedCellArray(values, 3, 5, { width: 2, added: Float32Array.of(1) }), RangeError);
});

/** A DataState showing the cells `order` (rows of the dataset) in that order, both layouts resident, every field loaded. */
async function sceneInOrder(order) {
  const k = order.length;
  const pick = (array, width = 1) => {
    const out = new array.constructor(k * width);
    for (let j = 0; j < k; j++) for (let w = 0; w < width; w++) out[j * width + w] = array[order[j] * width + w];
    return out;
  };
  const manager = createDimensionManager({
    embeddingsMetadata: {
      default_dimension: 2,
      defaults: { '2d': 'X_umap_2d', '3d': 'X_umap_3d' },
      items: Object.fromEntries(Object.entries(LAYOUTS).map(([key, dimension], index) => [key, {
        label: key, dimension,
        path: `obsm/${index}/${Array.from({ length: dimension }, (_, axis) => axis).join('-')}`,
        source: { key, columns: Array.from({ length: dimension }, (_, axis) => axis) },
      }])),
    },
  });
  manager.loadLayout = async layoutKey => {
    manager.loadedTransformCache.set(layoutKey, { center: [0, 0, 0], scale: 1 });
    return pick(DATA[layoutKey], LAYOUTS[layoutKey]);
  };
  manager.publishCellCount(k);
  await manager.getPositions('X_umap_2d');
  await manager.getPositions('X_umap_3d');
  const { viewer, published } = recordingViewer();
  const state = createDataState({ viewer, labelLayer: null });
  state.setDimensionManager(manager);
  state.initVarData({ fields: [{ key: 'GENE1', kind: 'continuous', path: 'var/0', values: pick(DATA.gene) }] });
  manager.setViewLayout('live', 'X_umap_2d');
  state.initScene(sceneOf(state, manager.getResidentPositions('X_umap_2d')), {
    fields: [
      { key: 'cluster', kind: 'category', categories: [...CATEGORIES], codes: pick(DATA.cluster) },
      { key: 'score', kind: 'continuous', values: pick(DATA.score) },
    ],
  });
  state.setCellIdentity(createCellIdentity({ nObs: N, kept: Uint32Array.from(order).sort(), openOrder: Uint32Array.from(order) }));
  state.setCellPriority(OPEN_ORDER_PRIORITY);
  await state.ensureFieldLoaded(0);
  await state.ensureFieldLoaded(1);
  await state.ensureVarFieldLoaded(0);
  await addProtein(state, pick(DATA.protein));
  return { state, manager, published, k };
}

/** What a person did, named by original cell (the same cells in any order). */
function actOnCells(state) {
  const at = original => state.cellIdentity.fromOriginal(Uint32Array.of(original)).positions[0];
  const cells = originals => Uint32Array.from(originals.map(at)).sort();
  const originals = Array.from(state.cellIdentity.toOriginal(Uint32Array.from({ length: state.pointCount }, (_, j) => j)));
  tableOfClusters(state);
  const merged = state.mergeCategoriesToNewField(0, 0, 1, { editInPlace: false });
  state.deleteCategoryToUnassigned(merged.newFieldIndex, 1, { editInPlace: true, unassignedLabel: 'none' });
  const regionCodes = new Uint8Array(state.pointCount).fill(255);
  originals.forEach((original, j) => { regionCodes[j] = original % 5 === 0 ? 0 : original % 5 === 1 ? 1 : 255; });
  state.upsertUserDefinedCategoricalField({ key: 'regions', categories: ['left', 'right'], codes: regionCodes });
  state.upsertUserDefinedContinuousField({ key: 'pushed', values: Float32Array.from(originals, original => original / 7), operation: { type: 'notebook-push' } });
  const score = state.obsData.fields.find(field => field.key === 'score');
  state.ensureContinuousMetadata(score);
  score._continuousFilter = { min: 2, max: 8 };
  state.setActiveField(0);
  state.setVisibilityForCategory(state.obsData.fields[0], 1, false);
  const some = originals.filter(original => original % 7 === 0).sort((a, b) => a - b).slice(0, 6);
  state.setCellVisibility(cells(some.slice(0, 2)), false);
  state.ensureHighlightPage();
  state.addHighlightDirect({ type: 'lasso', label: 'picked', cellIndices: cells(some) });
  state.addHighlightFromCategory(0, 2, 'obs');
}

test('the same cells put in priority order in place are, structure by structure, the cells opened in it', async () => {
  // A subsample's cells as grown from few chunks: chunk by chunk (here
  // chunks of 50 rows taken 3, 0, 2, 1), each chunk's cells in priority
  // order; then put in priority order (here, by row).
  const cells = Array.from({ length: 200 }, (_, i) => 2 * i).filter(row => row % 3 !== 0);
  const chunkOrder = [3, 0, 2, 1, 7, 4, 6, 5];
  const grown = chunkOrder.flatMap(chunk => cells.filter(row => Math.floor(row / 50) === chunk));
  const subject = await sceneInOrder(grown);
  actOnCells(subject.state);
  const reference = await sceneInOrder(cells);
  actOnCells(reference.state);
  const identity = reference.state.cellIdentity;
  const { reorderOf } = await import('../assets/js/app/open-cells-resize.js');
  const order = reorderOf(subject.state.cellIdentity, identity);
  const positions = subject.manager.reorderCells(order).get('X_umap_2d');
  subject.state.reorderOpenCells({ identity, priority: OPEN_ORDER_PRIORITY, positions, order });
  subject.state.publishResizedCells({ layoutKey: 'X_umap_2d', from: subject.state.pointCount });
  assertSameState(subject, reference, 'reordered');
  assert.equal(subject.published.at(-1).kind, 'resize', 'shown in place, the camera kept');
});

for (const [label, before, after] of [
  // A dataset opened whole in its file's order, then asked for every cell
  // in priority order (a session saved after Apply grew a subsample back to
  // every cell: CELLxGENE 11.4M atlas, "The cells read again are not the
  // cells shown"), and back.
  ['file order to priority order', 'file', 'priority'],
  ['priority order to file order', 'priority', 'file'],
]) {
  test(`every cell put in another order in place (${label}) is, structure by structure, the cells opened in it`, async () => {
    const rows = Array.from({ length: N }, (_, i) => i);
    const orderOf = kind => kind === 'file'
      ? rows
      : [3, 0, 7, 2, 1, 6, 4, 5].flatMap(chunk => rows.filter(row => Math.floor(row / 50) === chunk));
    const subject = await sceneInOrder(orderOf(before));
    actOnCells(subject.state);
    const reference = await sceneInOrder(orderOf(after));
    actOnCells(reference.state);
    assert.equal(subject.state.cellIdentity.kept, null, 'every cell is open');
    const identity = reference.state.cellIdentity;
    const { reorderOf } = await import('../assets/js/app/open-cells-resize.js');
    const order = reorderOf(subject.state.cellIdentity, identity);
    const positions = subject.manager.reorderCells(order).get('X_umap_2d');
    subject.state.reorderOpenCells({ identity, priority: OPEN_ORDER_PRIORITY, positions, order });
    subject.state.publishResizedCells({ layoutKey: 'X_umap_2d', from: subject.state.pointCount });
    assertSameState(subject, reference, `every cell, ${label}`);
  });
}

test('cells that are not the cells shown are refused before anything moves', async () => {
  const { reorderOf } = await import('../assets/js/app/open-cells-resize.js');
  const all = createCellIdentity({ nObs: N });
  const most = createCellIdentity({ nObs: N, kept: Uint32Array.from({ length: N - 1 }, (_, i) => i) });
  const others = createCellIdentity({ nObs: N, kept: Uint32Array.from({ length: N - 1 }, (_, i) => i + 1) });
  assert.throws(() => reorderOf(all, most), { code: 'resize-other-cells' });
  assert.throws(() => reorderOf(most, others), { code: 'resize-other-cells' });
});

test('cells no layout places grow and shrink in place with no positions, every field following them', async () => {
  const sceneWithout = async k => {
    const manager = createDimensionManager({ embeddingsMetadata: { default_dimension: null, defaults: {}, items: {} } });
    manager.publishCellCount(k);
    const { viewer, published } = recordingViewer();
    const state = createDataState({ viewer, labelLayer: null });
    state.setDimensionManager(manager);
    state.initVarData({ fields: [] });
    state.initScene({ positions: null, pointCount: k }, {
      fields: [{ key: 'cluster', kind: 'category', categories: [...CATEGORIES], codes: DATA.cluster.slice(0, k) }],
    });
    state.setCellIdentity(createCellIdentity({ nObs: N, kept: Uint32Array.from({ length: k }, (_, i) => i) }));
    state.setCellPriority(OPEN_ORDER_PRIORITY);
    await state.ensureFieldLoaded(0);
    return { state, manager, published };
  };
  const scene = await sceneWithout(80);
  assert.equal(scene.state.getViewLayoutKey('live'), null);
  assert.equal(scene.published[0].payload.positions, null);
  for (const k of [160, 120]) {
    const from = scene.state.pointCount;
    scene.manager.resizeCells(k, new Map());
    scene.state.resizeOpenCells({
      n: k,
      identity: createCellIdentity({ nObs: N, kept: Uint32Array.from({ length: k }, (_, i) => i) }),
      priority: OPEN_ORDER_PRIORITY,
      positions: null,
      obs: k > from ? new Map([['cluster', { codes: DATA.cluster.slice(from, k) }]]) : new Map(),
      var: new Map(),
    });
    scene.state.publishResizedCells({ layoutKey: null, from });
    const resized = scene.published.at(-1);
    assert.equal(resized.kind, 'resize');
    assert.deepEqual([resized.payload.positions, resized.payload.layoutKey, resized.payload.dimensionLevel, resized.payload.pointCount], [null, null, null, k]);
    assert.equal(scene.state.positionsArray, null);
    const reference = await sceneWithout(k);
    sameBits(scene.state.obsData.fields[0].codes, reference.state.obsData.fields[0].codes, `cluster at ${k}`);
    sameBits(scene.state.categoryTransparency, reference.state.categoryTransparency, `visibility at ${k}`);
  }
  // Positions given to cells no layout places are refused.
  assert.throws(() => scene.state.resizeOpenCells({
    n: 100,
    identity: createCellIdentity({ nObs: N, kept: Uint32Array.from({ length: 100 }, (_, i) => i) }),
    priority: OPEN_ORDER_PRIORITY,
    positions: new Float32Array(200),
  }), { code: 'live-view-no-layout' });
});

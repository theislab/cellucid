/**
 * What a reading of other cells of the same dataset keeps
 * (`app/session/view-carry.js` `giveBack`): the fields (the names, orders and
 * deletions of the file's columns, label fields, value fields a notebook
 * pushed, copies) and then the highlight pages (their ids and colors, their
 * groups), each by original cell position — a cell the earlier reading did
 * not open is missing (labels set by hand) or NaN (values), a group keeps
 * the cells of it still open. What is derived from the file then takes the
 * newly open cells as growing in place does (`app/cell-subset-carry.js`): a
 * label made from a column (edits of it) or cut from a number or a gene, and
 * a category or range group, which keeps its type on both paths. Cells read
 * again before all of that is done lose none of it.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createDataState } from '../assets/js/app/state/core/data-state.js';
import { createDimensionManager } from '../assets/js/data/dimension-manager.js';
import { createCellIdentity } from '../assets/js/data/cell-identity.js';
import { noteCellsRead } from '../assets/js/data/column-forms.js';
import { captureCarried, describeCarried, restoreCarried, takeInNewCells } from '../assets/js/app/cell-subset-carry.js';
import { createDomainRegistry } from '../assets/js/app/actions/domains.js';
import { createViewCarry } from '../assets/js/app/session/view-carry.js';
import { openCellList, openColumn, originalCellList, originalColumn } from '../assets/js/app/state/domains/cell-positions.js';
import { createFieldOverlaysDomain } from '../assets/js/app/state/domains/field-overlays.js';
import { createHighlightsDomain } from '../assets/js/app/state/domains/highlights.js';
import { getNotificationCenter } from '../assets/js/app/notification-center.js';
import { adoptNumberedGroups } from '../assets/js/app/state/domains/fields.js';
import { finishSteps } from '../assets/js/app/analysis/shared/concurrency-utils.js';
import { combineSteps } from '../assets/js/app/state/managers/field/combined-categories.js';
import { cutSteps } from '../assets/js/app/state/managers/field/numeric-cut.js';
import { sceneOf as liveScene } from './helpers/scene.mjs';

const N = 60;

/** A DataState showing the cells `kept` (original positions, ascending) of `N`, opened in `openOrder`. */
async function sceneOf(kept, openOrder = null, fieldsOf = () => [], genesOf = () => []) {
  const n = kept.length;
  const manager = createDimensionManager({
    embeddingsMetadata: {
      default_dimension: 2,
      defaults: { '2d': 'X_umap' },
      items: { X_umap: { label: 'X_umap', dimension: 2, path: 'obsm/0/0-1', source: { key: 'X_umap', columns: [0, 1] } } },
    },
  });
  manager.loadLayout = async () => {
    manager.loadedTransformCache.set('X_umap', { center: [0, 0, 0], scale: 1 });
    return Float32Array.from({ length: n * 2 }, (_, i) => Math.sin(i));
  };
  manager.publishCellCount(n);
  await manager.getPositions('X_umap');
  const viewer = new Proxy({ isDisposed: () => false, hasVectorFieldForLayout: () => false, getViewLayout: () => ({ mode: 'grid' }), getSnapshotViews: () => [] }, {
    get: (target, property) => (Object.hasOwn(target, property) ? target[property] : () => {}),
  });
  const state = createDataState({ viewer, labelLayer: null });
  state.setDimensionManager(manager);
  manager.setViewLayout('live', 'X_umap');
  const identity = createCellIdentity({ nObs: N, kept: Uint32Array.from(kept), openOrder: openOrder === null ? null : Uint32Array.from(openOrder) });
  const originals = identity.toOriginal(Uint32Array.from({ length: n }, (_, i) => i));
  state.initVarData({ fields: genesOf(originals) });
  state.initScene(liveScene(state, manager.getResidentPositions('X_umap')), { fields: fieldsOf(originals) });
  state.setCellIdentity(identity);
  for (let index = 0; index < state.obsData.fields.length; index++) await state.ensureFieldLoaded(index);
  return state;
}

/** The fields' own domain of a state. */
const overlaysOf = state => createFieldOverlaysDomain({ state, viewer: state.viewer, refreshUi: () => {} });

/** The highlights' domain of a state. */
const highlightsOf = state => createHighlightsDomain({ state, refreshUi: () => {} });

/** What a reading of other cells takes from the cells open, before it. */
const capture = state => ({ ...captureCarried(state), view: { 'field-overlays': overlaysOf(state).capture(), highlights: highlightsOf(state).capture() } });

/** And gives to the cells it opened: the fields, then the highlights. */
async function giveBack(state, carried) {
  const owners = { 'field-overlays': overlaysOf(state), highlights: highlightsOf(state), computed: { restore: async groups => adoptNumberedGroups(state, new Map(groups)) } };
  const domains = createDomainRegistry();
  for (const id of Object.keys(carried.view)) domains.provide(id, { capture: () => null, ...owners[id] });
  const back = createViewCarry({ domains }).giveBack(carried.view);
  await back.first();
  const kept = restoreCarried(state, carried, carried.view.highlights);
  assert.deepEqual(await back.rest(), []);
  return kept;
}

test('labels, pushed values and highlights are carried by original cell position to other cells', async () => {
  // Open: original positions 0, 3, 6, ... (20 cells), opened in reverse.
  const before = Array.from({ length: 20 }, (_, i) => 3 * i);
  const earlier = await sceneOf(before, [...before].reverse());
  const originalOf = position => earlier.cellIdentity.toOriginal(Uint32Array.of(position))[0];
  const labelOf = original => (original % 2 === 0 ? 0 : 1);
  earlier.upsertUserDefinedCategoricalField({
    key: 'regions',
    categories: ['even', 'odd'],
    codes: Uint8Array.from({ length: 20 }, (_, i) => labelOf(originalOf(i))),
  });
  earlier.upsertUserDefinedContinuousField({
    key: 'pushed',
    values: Float32Array.from({ length: 20 }, (_, i) => originalOf(i) / 10),
    operation: { type: 'notebook-push' },
  });
  earlier.ensureHighlightPage();
  earlier.addHighlightDirect({ type: 'lasso', label: 'picked', cellIndices: Uint32Array.of(0, 1, 2) });
  // Hidden by hand: open cells 0 and 4 (original positions 57 and 45).
  earlier.setCellVisibility(Uint32Array.of(0, 4), false);
  const carried = capture(earlier);

  // Then: original positions 0, 2, 4, ... (30 cells), half of them not open before.
  const after = Array.from({ length: 30 }, (_, i) => 2 * i);
  const later = await sceneOf(after);
  const outcome = await giveBack(later, carried);
  // Of the hidden cells, 57 is not open now; 45 is not even (not open either).
  assert.deepEqual(outcome, { groups: 1, fields: 2, hidden: 0 });
  assert.equal(describeCarried(outcome), 'Kept 1 highlight group and 2 fields you made on the cells open now.');
  assert.ok(later.cellVisibilityMask.every(value => value === 1));

  const field = key => later.obsData.fields.find(item => item.key === key);
  const missing = 255;
  after.forEach((original, i) => {
    const wasOpen = original % 3 === 0;
    assert.equal(field('regions').codes[i], wasOpen ? labelOf(original) : missing, `label of cell ${original}`);
    const value = field('pushed').values[i];
    if (wasOpen) assert.equal(value, Math.fround(original / 10), `value of cell ${original}`);
    else assert.ok(Number.isNaN(value), `cell ${original} had no value`);
  });
  // The group's cells: those of its original positions (57, 54, 51) still open (54).
  const group = later.getHighlightPages()[0].highlightedGroups[0];
  assert.deepEqual(Array.from(later.cellIdentity.toOriginal(group.cellIndices)), [54]);
  assert.equal(group.cellCount, 1, 'what is shown counts the cells shown');

  // The closed ones are the group's all the same, and their labels and values the fields': every cell open gives them back.
  const whole = await sceneOf(Array.from({ length: 60 }, (_, i) => i));
  await giveBack(whole, capture(later));
  assert.deepEqual(Array.from(whole.getHighlightPages()[0].highlightedGroups[0].cellIndices), [51, 54, 57]);
  const wholeField = key => whole.obsData.fields.find(item => item.key === key);
  assert.deepEqual(Array.from(wholeField('regions').codes), Array.from({ length: 60 }, (_, i) => (i % 3 === 0 ? labelOf(i) : missing)));
  assert.deepEqual(Array.from(wholeField('pushed').values), Array.from({ length: 60 }, (_, i) => (i % 3 === 0 ? Math.fround(i / 10) : Number.NaN)));
});

test('a highlight page read again with other cells is the same page: its id, name and color, and the page shown', async () => {
  const cells = Array.from({ length: 30 }, (_, i) => 2 * i);
  const earlier = await sceneOf(cells);
  earlier.ensureHighlightPage();
  const [first] = earlier.getHighlightPages();
  const [alpha, beta] = ['Alpha', 'Beta'].map(name => earlier.createHighlightPage(name));
  earlier.setHighlightPageColor(alpha.id, '#aa00bb');
  earlier.switchToPage(alpha.id);
  earlier.addHighlightDirect({ type: 'lasso', label: 'picked', cellIndices: Uint32Array.of(0, 1, 2) }); // originals 0, 2, 4
  earlier.addHighlightDirect({ type: 'lasso', label: 'odd ones out', cellIndices: Uint32Array.of(1) });
  earlier.toggleHighlightEnabled(earlier.getHighlightPages()[1].highlightedGroups[0].id, false);
  // The pages no longer count from one: what names a page by its id would find another under a new number.
  earlier.deleteHighlightPage(first.id);
  const carried = capture(earlier);
  const later = await sceneOf(Array.from({ length: 15 }, (_, i) => 4 * i)); // 0, 4, …: 2 is not open
  const outcome = await giveBack(later, carried);
  assert.deepEqual(outcome, { groups: 2, fields: 0, hidden: 0 });
  assert.equal(describeCarried(outcome), 'Kept 2 highlight groups on the cells open now.');
  const pages = later.getHighlightPages().map(({ id, name, color, highlightedGroups }) => ({ id, name, color, groups: highlightedGroups.map(({ type, label, enabled, cellIndices }) => ({ type, label, enabled, cells: Array.from(cellIndices) })) }));
  assert.deepEqual(pages, [
    { id: alpha.id, name: 'Alpha', color: '#aa00bb', groups: [
      { type: 'lasso', label: 'picked', enabled: false, cells: [0, 1] },
      { type: 'lasso', label: 'odd ones out', enabled: true, cells: [] }, // its one cell is closed
    ] },
    { id: beta.id, name: 'Beta', color: beta.color, groups: [] },
  ]);
  assert.equal(later.getActivePageId(), alpha.id);
  // A page made next takes a number of its own.
  assert.ok(![alpha.id, beta.id].includes(later.createHighlightPage('Next').id));
});

test('cells hidden by hand stay hidden where they are open again', async () => {
  const cells = Array.from({ length: 30 }, (_, i) => 2 * i);
  const earlier = await sceneOf(cells);
  earlier.setCellVisibility(Uint32Array.of(1, 5, 7), false); // originals 2, 10, 14
  const carried = capture(earlier);
  assert.deepEqual(Array.from(carried.hidden), [2, 10, 14]);
  const later = await sceneOf(Array.from({ length: 20 }, (_, i) => 3 * i).filter(p => p < N)); // 0, 3, …, 57
  const outcome = await giveBack(later, carried);
  assert.equal(outcome.hidden, 0, 'none of 2, 10, 14 is a multiple of 3');
  const third = await sceneOf(Array.from({ length: 15 }, (_, i) => 2 * i)); // 0, 2, …, 28
  assert.equal((await giveBack(third, carried)).hidden, 3);
  assert.deepEqual(Array.from(third.cellVisibilityMask.keys()).filter(i => third.cellVisibilityMask[i] === 0), [1, 5, 7]);
  assert.equal(describeCarried({ groups: 0, fields: 1, hidden: 3 }), 'Kept 1 field you made and 3 cells hidden by hand on the cells open now.');
});

test('a carry of more than 2^24 open cells holds typed arrays only and maps every cell', () => {
  // A synthetic state (typed arrays only): 2^24 + 3 cells open of 2^25 + 8,
  // opened in an order not their original one.
  const n = 2 ** 24 + 3;
  const nObs = 2 ** 25 + 8;
  const kept = new Uint32Array(n);
  for (let i = 0; i < n; i++) kept[i] = 2 * i;
  const openOrder = new Uint32Array(n);
  for (let i = 0; i < n; i++) openOrder[i] = kept[n - 1 - i];
  const codes = new Uint8Array(n);
  for (let i = 0; i < n; i++) codes[i] = i % 3 === 0 ? 255 : (openOrder[i] / 2) % 2;
  const values = new Float32Array(n);
  for (let i = 0; i < n; i++) values[i] = (openOrder[i] % 1000) / 4;
  const mask = new Uint8Array(n).fill(1);
  mask[5] = 0;
  const earlier = {
    pointCount: n,
    cellIdentity: createCellIdentity({ nObs, kept, openOrder }),
    cellVisibilityMask: mask,
    followersBehind: () => new Map(),
  };
  const highlights = { pages: [{ groups: [{ label: 'g', cells: originalCellList(earlier.cellIdentity, Uint32Array.of(0, n - 1)) }] }] };
  const carried = captureCarried(earlier);
  const columns = [codes, values].map(column => originalColumn(earlier.cellIdentity, column));
  // Then: the same cells, in their original order (every 2nd position).
  let hidden = null;
  const later = {
    pointCount: n,
    cellIdentity: createCellIdentity({ nObs, kept }),
    getUserDefinedFieldsRegistry: () => ({ getAllFields: () => [] }),
    setCellVisibility(cells, visible) { hidden = { cells: Array.from(cells), visible }; },
  };
  const outcome = restoreCarried(later, carried, highlights);
  assert.deepEqual(outcome, { groups: 1, fields: 0, hidden: 1 });
  const labels = openColumn(later.cellIdentity, columns[0], Uint8Array, 255);
  const pushed = openColumn(later.cellIdentity, columns[1], Float32Array, Number.NaN);
  // Cell j now is original position 2j, which was open cell n - 1 - j.
  for (const j of [0, 1, 2, 7, n >> 1, n - 2, n - 1]) {
    const before = n - 1 - j;
    assert.equal(labels[j], codes[before], `label of cell ${j}`);
    assert.equal(pushed[j], values[before], `value of cell ${j}`);
  }
  assert.deepEqual(Array.from(openCellList(later.cellIdentity, highlights.pages[0].groups[0].cells)), [0, n - 1]);
  assert.deepEqual(hidden, { cells: [n - 1 - 5], visible: false });
});

/** A file's column of the cells open (their original positions), and a score. */
const fileFields = originals => [
  { key: 'cluster', kind: 'category', categories: ['a', 'b', 'c'], codes: Uint8Array.from(originals, original => original % 3) },
  { key: 'score', kind: 'continuous', values: Float32Array.from(originals, original => original / 4) },
];

/** The file's one gene, on the cells open. */
const fileGenes = originals => [{ key: 'CD3E', kind: 'continuous', values: Float32Array.from(originals, original => original % 5) }];

/** Cut a number of the cells at one value, as `field.cut` does. */
function cut(state, source, index, edge) {
  const { key, values } = (source === 'var' ? state.varData : state.obsData).fields[index];
  const codes = new Uint8Array(values.length);
  finishSteps(cutSteps(values, [edge], codes, 255));
  state.cutToNewField(source, index, { edges: [edge], categories: ['low', 'high'], codes, newKey: `${key} (cut)` });
}

/** What cells have in two columns together, as a column. */
function combine(state, ...keys) {
  const { fields } = state.obsData;
  const indices = keys.map(key => fields.findIndex(field => field.key === key));
  const { categories, parts, codes } = finishSteps(combineSteps(indices.map(index => {
    const names = fields[index].categories.map(String);
    return { codes: fields[index].codes, names, labels: names, places: names.map((_, place) => place) };
  })));
  state.combineToNewField(indices, { categories, parts, codes, newKey: keys.join(' · ') });
}

/** What a person made, from the file's columns and gene: what a table says of one, that and the column together, an edit of it, a cut of each number, a category group, a range group. */
function derive(state) {
  state.tableToNewFields(0, { columns: [{ name: 'dose', kind: 'continuous', values: [0.5, null, 2] }, { name: 'arm', kind: 'categorical', values: ['drug', 'control', null] }], from: null });
  combine(state, 'cluster', 'arm');
  state.mergeCategoriesToNewField(0, 0, 1, { editInPlace: false });
  cut(state, 'obs', 1, 7);
  cut(state, 'var', 0, 2);
  state.ensureHighlightPage();
  state.addHighlightFromCategory(0, 2, 'obs');
  state.addHighlightFromRange(1, 3, 9, 'obs');
}

/** Original positions 0, 4, 8, 9, 13, 17, 18, …: every category of `cluster`. */
const BEFORE = Array.from({ length: 20 }, (_, i) => 3 * i + (i % 3));

test('read again with other cells, what is derived from the file takes the newly open cells as opening them would', async () => {
  const before = BEFORE;
  const earlier = await sceneOf(before, [...before].reverse(), fileFields, fileGenes);
  derive(earlier);
  const carried = capture(earlier);

  const after = Array.from({ length: 30 }, (_, i) => 2 * i); // 0, 2, …, 58: half not open before
  const later = await sceneOf(after, null, fileFields, fileGenes);
  await giveBack(later, carried);
  const took = await takeInNewCells(later, carried);
  assert.deepEqual(took, { fields: 6, groups: 2 });

  const reference = await sceneOf(after, null, fileFields, fileGenes);
  derive(reference);
  const fieldOf = (state, key) => state.obsData.fields.find(field => field.key === key);
  for (const key of ['cluster (merged)', 'score (cut)', 'CD3E (cut)']) {
    assert.deepEqual(Array.from(fieldOf(later, key).codes), Array.from(fieldOf(reference, key).codes), `${key} labels every open cell`);
  }
  assert.deepEqual(Array.from(fieldOf(later, 'dose').values), Array.from(fieldOf(reference, 'dose').values), 'the number of its category in every open cell');
  assert.deepEqual(Array.from(fieldOf(later, 'arm').codes), Array.from(fieldOf(reference, 'arm').codes));
  const labelsOf = (state, key) => Array.from(fieldOf(state, key).codes, code => fieldOf(state, key).categories[code] ?? null);
  assert.deepEqual(labelsOf(later, 'cluster · arm'), labelsOf(reference, 'cluster · arm'), 'what each open cell has in both');
  const groups = state => state.getHighlightPages()[0].highlightedGroups.map(group => ({
    type: group.type, label: group.label, cells: Array.from(group.cellIndices),
    rule: group.type === 'category' ? [group.fieldKey, group.categoryName, group.categoryIndex] : [group.fieldKey, group.rangeMin, group.rangeMax],
  }));
  assert.deepEqual(groups(later), groups(reference), 'each group keeps its type and rule, and takes the newly open cells in it');
});

test('what follows a gene takes in, with the cells newly open, those the gene was not read for before, and keeps what was changed by hand', async () => {
  const earlier = await sceneOf(BEFORE, [...BEFORE].reverse(), fileFields, fileGenes);
  const made = state => {
    cut(state, 'var', 0, 2);
    state.ensureHighlightPage();
    state.addHighlightFromRange(0, 3, 4, 'var');
  };
  // The gene is read for the first 12 open cells.
  noteCellsRead(earlier.varData.fields[0].values.fill(Number.NaN, 12), 12);
  made(earlier);
  const [group] = earlier.getHighlightPages()[0].highlightedGroups;
  const byHand = earlier.cellIdentity.originalAt(group.cellIndices[0]);
  earlier.replaceHighlightGroupCells(group.id, group.cellIndices.slice(1));
  const carried = capture(earlier);
  const after = [byHand, ...Array.from({ length: 30 }, (_, i) => 2 * i).filter(cell => cell !== byHand)].sort((a, b) => a - b);
  const later = await sceneOf(after, null, fileFields, fileGenes);
  await giveBack(later, carried);
  await takeInNewCells(later, carried);
  const reference = await sceneOf(after, null, fileFields, fileGenes);
  made(reference);
  const of = state => {
    const [{ cellIndices, known }] = state.getHighlightPages()[0].highlightedGroups;
    const { codes, _operation } = state.obsData.fields.find(field => field.key === 'CD3E (cut)');
    return { codes: Array.from(codes), of: _operation.known, cells: Array.from(state.cellIdentity.toOriginal(cellIndices)), known };
  };
  const expected = of(reference);
  assert.deepEqual(of(later), { ...expected, cells: expected.cells.filter(cell => cell !== byHand) });
  assert.equal(expected.of, after.length);
});

test('cells read again before the newly open ones were taken in: the next reading takes in both', async () => {
  const earlier = await sceneOf(BEFORE, null, fileFields, fileGenes);
  derive(earlier);
  const first = capture(earlier);
  const middle = await sceneOf(Array.from({ length: 30 }, (_, i) => 2 * i), null, fileFields, fileGenes);
  await giveBack(middle, first);
  const second = { ...capture(middle), ...captureCarried(middle, first) };
  // Every fifth cell: some open in both, some in one of them alone, some in neither.
  const after = Array.from({ length: 12 }, (_, i) => 5 * i);
  const later = await sceneOf(after, null, fileFields, fileGenes);
  await giveBack(later, second);
  await takeInNewCells(later, second);
  const reference = await sceneOf(after, null, fileFields, fileGenes);
  derive(reference);
  const made = state => ({
    columns: state.obsData.fields.filter(field => field._isUserDefined === true).map(field => [field.key, Array.from(field.codes ?? field.values)]),
    groups: state.getHighlightPages()[0].highlightedGroups.map(group => [group.type, Array.from(group.cellIndices)]),
  });
  assert.deepEqual(made(later), made(reference));
});

test('a value not back yet is the domain\'s all the same: a newer reading captures it and gives it back, and the older giving back ends', async () => {
  const domains = createDomainRegistry();
  const shown = { views: 'as opened', colors: 'as opened', analysis: 'as opened' };
  const put = [];
  let reading = Promise.withResolvers();
  for (const id of Object.keys(shown)) {
    domains.provide(id, {
      capture: () => shown[id],
      restore: async (value, { signal }) => {
        if (id === 'colors') await reading.promise;
        if (signal.aborted) throw signal.reason;
        shown[id] = value;
        put.push(`${id}: ${value}`);
      },
    });
  }
  const captured = () => Object.fromEntries(Object.keys(shown).map(id => [id, domains.owner(id).capture()]));
  const carry = createViewCarry({ domains });
  const made = { views: 'two', colors: 'by a gene', analysis: 'a window' };

  // The gene is still being read when other cells are asked for and shown.
  const first = carry.giveBack(made);
  await first.first();
  const firstDone = first.rest();
  await new Promise(resolve => { setImmediate(resolve); });
  assert.deepEqual(put, ['views: two']);
  const again = captured();
  assert.deepEqual(again, made);
  carry.end();
  Object.assign(shown, { views: 'as opened', colors: 'as opened', analysis: 'as opened' });
  assert.deepEqual(captured(), shown, 'nothing is owed on the cells shown now until its reading gives back');
  const second = carry.giveBack(again);
  await second.first();
  const secondDone = second.rest();
  reading.resolve();
  assert.deepEqual([await firstDone, await secondDone], [null, []]);
  assert.deepEqual(put, ['views: two', 'views: two', 'colors: by a gene', 'analysis: a window']);
  assert.deepEqual(shown, made);

  // Grown in place meanwhile, what the growing gives back carries on with what was left; the first ends once all is back.
  reading = Promise.withResolvers();
  put.length = 0;
  Object.assign(shown, { views: 'as opened', colors: 'as opened', analysis: 'as opened' });
  const left = carry.giveBack(made);
  await left.first();
  const leftDone = left.rest();
  await new Promise(resolve => { setImmediate(resolve); });
  const grown = carry.restore({ views: domains.owner('views').capture() });
  reading.resolve();
  assert.deepEqual([await leftDone, await grown], [[], []]);
  assert.deepEqual(put, ['views: two', 'views: two', 'colors: by a gene', 'analysis: a window']);
});

test('what the person called, ordered, deleted and copied of the file\'s columns is so on the cells opened next', async () => {
  const columns = originals => [
    ...fileFields(originals),
    { key: 'batch', kind: 'category', categories: ['x', 'y'], codes: Uint8Array.from(originals, original => original % 2) },
  ];
  const earlier = await sceneOf(BEFORE, null, columns, fileGenes);
  earlier.renameCategory('obs', 0, 0, 'Monocytes');
  earlier.setCategoryOrder('obs', 0, [2, 0, 1]);
  earlier.renameField('obs', 1, 'Quality');
  earlier.renameField('var', 0, 'CD3');
  earlier.ensureHighlightPage();
  earlier.addHighlightFromCategory(0, 0, 'obs');
  const copy = await earlier.duplicateField('obs', 1);
  // The copy renamed and copied again, and a column of a notebook's under the name the first had in the file.
  earlier.renameField('obs', earlier.obsData.fields.findIndex(field => field.key === copy.newKey), 'kept');
  const second = await earlier.duplicateField('obs', earlier.obsData.fields.findIndex(field => field.key === 'kept'));
  earlier.upsertUserDefinedContinuousField({ key: 'score', values: new Float32Array(BEFORE.length).fill(-1), operation: { type: 'notebook-push' } });
  // A column deleted, and its name taken by a label made by hand.
  earlier.deleteField('obs', 2);
  earlier.upsertUserDefinedCategoricalField({ key: 'batch', categories: ['by hand'], codes: new Uint8Array(BEFORE.length) });
  const names = state => state.getVisibleFields('obs').map(({ field }) => field.key);
  const carried = capture(earlier);

  const after = Array.from({ length: 30 }, (_, i) => 2 * i);
  const later = await sceneOf(after, null, columns, fileGenes);
  await giveBack(later, carried);
  await takeInNewCells(later, carried);
  assert.deepEqual(names(later), names(earlier));
  for (const [key, expected] of [['Quality', original => original / 4], ['kept', original => original / 4], [second.newKey, original => original / 4],
    ['score', original => (BEFORE.includes(original) ? -1 : Number.NaN)]]) {
    const at = later.obsData.fields.findIndex(field => field.key === key);
    await later.ensureFieldLoaded(at);
    assert.deepEqual(Array.from(later.obsData.fields[at].values), after.map(expected), key);
  }
  assert.equal(later.varData.fields[0].key, 'CD3');
  const [cluster] = later.obsData.fields;
  assert.deepEqual([cluster.categories, [...cluster._categoryOrder]], [['Monocytes', 'b', 'c'], [2, 0, 1]]);
  const [group] = later.getHighlightPages()[0].highlightedGroups;
  assert.deepEqual([group.type, group.categoryName], ['category', 'Monocytes'], 'a group of a category that has a new name keeps its rule');
  assert.deepEqual(Array.from(later.cellIdentity.toOriginal(group.cellIndices)), after.filter(original => original % 3 === 0));
});

test('names given to numbered clusters are kept where the column shows those clusters, and left out where it shows others', async () => {
  const earlier = await sceneOf(BEFORE, null, fileFields);
  adoptNumberedGroups(earlier, new Map([['cluster', 'these']]));
  earlier.renameCategory('obs', 0, 1, 'Monocytes');
  const carried = capture(earlier);
  const said = [];
  getNotificationCenter().warning = text => said.push(text);
  const namesOn = async groups => {
    const later = await sceneOf(Array.from({ length: 30 }, (_, i) => 2 * i), null, fileFields);
    // A column of the clusters is listed before its result is back: which clusters it shows is not known yet.
    delete later.obsData.fields[0]._groupsOf;
    await giveBack(later, { ...carried, view: { ...carried.view, computed: [['cluster', groups]] } });
    return later.obsData.fields[0].categories;
  };
  assert.deepEqual([await namesOn('these'), said], [['a', 'Monocytes', 'c'], []]);
  assert.deepEqual([await namesOn('others'), said], [['a', 'b', 'c'], ['The names on "cluster" are left out: its clusters came out different here.']]);
});

test('a group of a category takes its cells again once they are open, after a share that held none it had not', async () => {
  const all = Array.from({ length: N }, (_, i) => i);
  const every = await sceneOf(all, null, fileFields);
  every.ensureHighlightPage();
  every.addHighlightFromCategory(0, 2, 'obs');
  every.addHighlightFromRange(1, 3, 9, 'obs');
  const read = async (from, cells) => {
    const carried = capture(from);
    const next = await sceneOf(cells, null, fileFields);
    await giveBack(next, carried);
    await takeInNewCells(next, carried);
    return next;
  };
  const again = await read(await read(every, BEFORE), all);
  const groups = state => state.getHighlightPages()[0].highlightedGroups.map(group => [group.type, group.label, Array.from(group.cellIndices)]);
  assert.deepEqual(groups(again), groups(every));
});

test('a label made of a column deleted since takes the newly open cells', async () => {
  const earlier = await sceneOf(BEFORE, null, fileFields);
  // The merge takes the place of the column, which goes to Deleted fields.
  earlier.mergeCategoriesToNewField(0, 0, 1, { editInPlace: false });
  assert.equal(earlier.obsData.fields[0]._isDeleted, true);
  const carried = capture(earlier);
  const after = Array.from({ length: 30 }, (_, i) => 2 * i);
  const later = await sceneOf(after, null, fileFields);
  // Not read yet on the new cells: its place in the lists is taken, and it is read all the same.
  const [cluster] = later.obsData.fields;
  const { codes } = cluster;
  Object.assign(cluster, { loaded: false, codes: null });
  later.setFieldLoader(async () => ({ codes }));
  await giveBack(later, carried);
  const took = await takeInNewCells(later, carried);
  assert.equal(took.fields, 1);
  const merged = later.obsData.fields.find(field => field.key === 'cluster (merged)');
  assert.ok(merged.codes.every(code => code !== 255), 'every open cell has a label');
  assert.equal(cluster._isDeleted, true);
});

test('a category group made on the cells read again before their take-in runs keeps each cell once, and is left as it was', async () => {
  // Apply raises the share back (read again, not in place); while its restore
  // runs, a category is clicked as a highlight (on every cell open now); the
  // take-in then adds the newly open cells of that category again. Each is
  // listed once: listed twice, the highlight draft would refuse the cells
  // ('strictly ascending'), and the page would change under the signature run.
  const before = BEFORE;
  const earlier = await sceneOf(before, [...before].reverse(), fileFields);
  earlier.ensureHighlightPage();
  const carried = capture(earlier);
  const after = Array.from({ length: 30 }, (_, i) => 2 * i);
  const later = await sceneOf(after, null, fileFields);
  await giveBack(later, carried);
  later.ensureHighlightPage();
  later.addHighlightFromCategory(0, 2, 'obs');
  const group = later.getHighlightPages()[0].highlightedGroups.at(-1);
  const cells = group.cellIndices;
  let changes = 0;
  later.on?.('highlight:changed', () => { changes++; });
  const took = await takeInNewCells(later, carried);
  assert.equal(took.groups, 0, 'no group took a cell it did not have');
  assert.equal(group.cellIndices, cells, 'the group is the same cells, the same array');
  for (let i = 1; i < group.cellIndices.length; i++) assert.ok(group.cellIndices[i] > group.cellIndices[i - 1]);
  assert.equal(changes, 0);
});

test('a label set by hand stays missing on newly open cells', async () => {
  const before = BEFORE;
  const earlier = await sceneOf(before, null, fileFields);
  // Labels by hand on a copy of the column, and on a cut of a number: no longer functions of them.
  earlier.mergeCategoriesToNewField(0, 0, 1, { editInPlace: false });
  const merged = earlier.obsData.fields.find(field => field.key === 'cluster (merged)');
  const codes = merged.codes.slice();
  // Cell 1 (original position 4, open again below).
  codes[1] = 1 - codes[1];
  earlier.upsertUserDefinedCategoricalField({ key: 'cluster (merged)', categories: merged.categories, codes });
  cut(earlier, 'obs', 1, 7);
  const ranges = earlier.obsData.fields.find(field => field.key === 'score (cut)');
  ranges.codes[1] = 1 - ranges.codes[1];
  const carried = capture(earlier);
  const after = Array.from({ length: 30 }, (_, i) => 2 * i);
  const relabelled = await sceneOf(after, null, fileFields);
  await giveBack(relabelled, carried);
  await takeInNewCells(relabelled, carried);
  for (const key of ['cluster (merged)', 'score (cut)']) {
    const label = relabelled.obsData.fields.find(field => field.key === key);
    after.forEach((original, i) => {
      if (!before.includes(original)) assert.equal(label.codes[i], 255, `${key}: cell ${original} not open before stays missing`);
    });
  }
});

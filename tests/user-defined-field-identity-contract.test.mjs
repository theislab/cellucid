/**
 * User-created fields are the one thing in Cellucid that cannot be regenerated
 * from an export. A category the user renamed, a column the user built from
 * highlight pages, a field the user soft-deleted — the app is the only record
 * of all three, and its history (the `field-overlays` state domain,
 * `app/state/domains/field-overlays.js`, saved in a session file) is the only
 * way any of it survives a reload. These tests hold the three invariants that
 * make that record truthful.
 *
 * 1. A rename follows the thing it was applied to. A category's identity is its
 *    label, not its position in the inventory, so a rename recorded against
 *    `cell_type` category 2 must still name that category after the dataset is
 *    exported again with one more cell type in the list.
 * 2. The categorical width and its reserved missing code come from
 *    `data/categorical-storage-contract.js` and nowhere else. A user-defined
 *    field is stored in the same two widths every reader and both writers use,
 *    so every field the app can load is a field the user can copy, merge, and
 *    edit.
 * 3. Renaming a label is a label-sized operation. It must not walk the cell
 *    axis, because at 562k cells that walk is the whole cost of the edit.
 * 4. What is read of a field is that field's, whatever another one is called:
 *    a name a rename left free is taken by a pushed column, a copy or a
 *    computed one, and each keeps its own numbers.
 * 5. A copy is kept. A copy of what can be replaced or go holds its own
 *    numbers; one of a column of the file or of a gene names it, through any
 *    renames and copies on the way.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  captureFieldOverlays,
  createFieldOverlaysDomain
} from '../assets/js/app/state/domains/field-overlays.js';
import { DeleteRegistry } from '../assets/js/app/registries/delete-registry.js';
import { RenameRegistry } from '../assets/js/app/registries/rename-registry.js';
import {
  UserDefinedFieldsRegistry
} from '../assets/js/app/registries/user-defined-fields.js';
import {
  DataStateFieldMethods
} from '../assets/js/app/state/managers/field-manager.js';
import {
  categoricalStorageForCount
} from '../assets/js/data/categorical-storage-contract.js';
import { getCategoryColor } from '../assets/js/data/palettes.js';
import { checkCategoryState } from '../assets/js/app/utils/category-state.js';
import { getFieldRegistry } from '../assets/js/app/utils/field-registry.js';
import { viewContextCoreMethods } from '../assets/js/app/state/managers/view-context-core.js';
import { highlightStateMethods } from '../assets/js/app/state/managers/highlight-manager.js';
import { releaseInactiveFieldsOverBudget } from '../assets/js/app/state/managers/field/residency.js';
import { array } from './helpers/anndata-store.mjs';
import { openFieldsPage } from './helpers/compute-page.mjs';

const POINTS = 24;

function positions(pointCount, dimension) {
  const out = new Float32Array(pointCount * dimension);
  for (let index = 0; index < out.length; index++) {
    out[index] = (index % 13) * 0.25;
  }
  return out;
}

function codesFor(pointCount, categoryCount) {
  const storage = categoricalStorageForCount(categoryCount, 'Fixture');
  const out = new storage.TypedArrayClass(pointCount);
  for (let index = 0; index < pointCount; index++) {
    out[index] = index % categoryCount;
  }
  return out;
}

function categoricalField(key, categories, pointCount) {
  return {
    key,
    kind: 'category',
    categories: [...categories],
    codes: codesFor(pointCount, categories.length),
    loaded: true
  };
}

/**
 * A DataState carrying the real field mixins and the three real registries.
 * Only the collaborators the field methods call are stubbed.
 */
/** The single 2D layout ("2d") the current metadata contract registers. */
function oneLayoutManager(residentPositions) {
  const layout = { layoutKey: '2d', dimension: 2 };
  return {
    getResidentPositions: layoutKey => residentPositions.get(layoutKey) ?? null,
    getLayout: () => layout,
    getRegisteredLayouts: () => [layout],
    getDefaultLayout: dimension => (dimension === 2 ? '2d' : null),
  };
}

function makeState({ pointCount = POINTS, obsFields = [] } = {}) {
  const state = Object.create(DataStateFieldMethods.prototype);
  const residentPositions = new Map([['2d', positions(pointCount, 2)]]);

  state.pointCount = pointCount;
  state.obsData = { fields: obsFields };
  state.varData = { fields: [] };
  state.activeFieldSource = null;
  state.activeFieldIndex = -1;
  state.activeVarFieldIndex = -1;
  state.activeViewId = 'live';
  state.viewContexts = new Map();
  state.highlightPages = [];
  state.positionsArray = residentPositions.get('2d');
  state.dimensionManager = oneLayoutManager(residentPositions);
  state._renameRegistry = new RenameRegistry();
  state._deleteRegistry = new DeleteRegistry();
  state._userDefinedFields = new UserDefinedFieldsRegistry();
  state.getDatasetGeneration = () => 0;
  state.getHighlightPageColor = highlightStateMethods.getHighlightPageColor;

  state._syncActiveContext = () => {};
  state.getActiveViewId = viewContextCoreMethods.getActiveViewId;
  state._propagateRenameToViewContexts =
    viewContextCoreMethods._propagateRenameToViewContexts;
  state._refreshInactiveViewLabels = viewContextCoreMethods._refreshInactiveViewLabels;
  state._notifyFieldChange = () => {};
  state._notifyHighlightChange = () => {};
  state.updateFilterSummary = () => {};
  state.computeGlobalVisibility = () => {};
  state.clearActiveField = () => {
    state.activeFieldSource = null;
    state.activeFieldIndex = -1;
    state.activeVarFieldIndex = -1;
  };
  state.setActiveField = (index) => {
    state.activeFieldSource = 'obs';
    state.activeFieldIndex = index;
    state.activeVarFieldIndex = -1;
  };
  state.buildCentroidsForField = () => {};
  state._pushCentroidsToViewer = () => {};
  state.unloadVarField = () => true;
  state.ensureFieldLoaded = async () => {};
  state.ensureVarFieldLoaded = async () => {};
  // Each category's color and visibility as the app holds them (`category-state.js`).
  state.ensureCategoryMetadata = (field) => {
    if (field.kind !== 'category') return;
    checkCategoryState(field);
    if (typeof field._categoryFilterEnabled !== 'boolean') {
      field._categoryFilterEnabled = false;
    }
  };
  return state;
}

// ---------------------------------------------------------------------------
// 1. A category rename names a category, not a position
// ---------------------------------------------------------------------------

/** The views a state domain covers: the live view alone. */
const ONE_VIEW = Object.freeze({ getSnapshotViews: () => [] });

/**
 * The field overlays of `source`, as the `field-overlays` state domain holds
 * them, put back on `target` (a copy, as the history or a session file gives
 * it back).
 */
async function carryFieldOverlays(source, target) {
  const value = structuredClone(captureFieldOverlays(source));
  await createFieldOverlaysDomain({ state: target, viewer: ONE_VIEW, refreshUi: () => {} }).restore(value);
}

test('a category rename survives the same dataset exported with one more category', async () => {
  // Saved against [B, Mono, NK, T]: the third entry, NK, becomes "Natural killer".
  const source = makeState({
    obsFields: [categoricalField('cell_type', ['B', 'Mono', 'NK', 'T'], POINTS)]
  });
  source.renameCategory('obs', 0, 2, 'Natural killer');
  assert.deepEqual(
    source.obsData.fields[0].categories,
    ['B', 'Mono', 'Natural killer', 'T']
  );


  // The dataset is exported again from the same embedding with one more cell
  // type, which sorts in ahead of NK. Positions, cell count, and var count are
  // unchanged, so the session's dataset fingerprint still matches and the
  // session restores.
  const restored = makeState({
    obsFields: [
      categoricalField('cell_type', ['B', 'DC', 'Mono', 'NK', 'T'], POINTS)
    ]
  });
  await carryFieldOverlays(source, restored);

  assert.deepEqual(
    restored.obsData.fields[0].categories,
    ['B', 'DC', 'Mono', 'Natural killer', 'T'],
    'the rename must still name NK, and Mono must keep its own name'
  );
});

test('a category rename is dropped, never transplanted, when its category is gone', async () => {
  const source = makeState({
    obsFields: [categoricalField('cell_type', ['B', 'Mono', 'NK', 'T'], POINTS)]
  });
  source.renameCategory('obs', 0, 2, 'Natural killer');

  const restored = makeState({
    obsFields: [categoricalField('cell_type', ['B', 'Mono', 'T'], POINTS)]
  });
  await carryFieldOverlays(source, restored);

  assert.deepEqual(
    restored.obsData.fields[0].categories,
    ['B', 'Mono', 'T'],
    'no surviving category may inherit a rename that belonged to NK'
  );
});

test('a category rename round-trips through a session unchanged', async () => {
  const source = makeState({
    obsFields: [categoricalField('cell_type', ['B', 'Mono', 'NK'], POINTS)]
  });
  source.renameField('obs', 0, 'Cell type');
  source.renameCategory('obs', 0, 1, 'Monocyte');

  const restored = makeState({
    obsFields: [categoricalField('cell_type', ['B', 'Mono', 'NK'], POINTS)]
  });
  await carryFieldOverlays(source, restored);

  assert.equal(restored.obsData.fields[0].key, 'Cell type');
  assert.deepEqual(
    restored.obsData.fields[0].categories,
    ['B', 'Monocyte', 'NK']
  );
  assert.equal(restored.obsData.fields[0]._originalKey, 'cell_type');
  assert.deepEqual(
    restored.obsData.fields[0]._originalCategories,
    ['B', 'Mono', 'NK']
  );
});

test('two fields whose keys and labels share the delimiter keep separate renames', () => {
  // Field keys may contain ':' — ATAC feature names do — and so may category
  // labels. A rename registry keyed by a flat joined string must still tell
  // ("a", "b:c") apart from ("a:b", "c").
  const registry = new RenameRegistry();
  registry.setCategoryRename('obs', 'a', 'b:c', 'first');
  registry.setCategoryRename('obs', 'a:b', 'c', 'second');

  assert.equal(registry.getDisplayCategory('obs', 'a', 'b:c'), 'first');
  assert.equal(registry.getDisplayCategory('obs', 'a:b', 'c'), 'second');
  assert.equal(registry.toEntries().categories.length, 2);

  const round = new RenameRegistry();
  round.fromEntries(structuredClone(registry.toEntries()));
  assert.equal(round.getDisplayCategory('obs', 'a', 'b:c'), 'first');
  assert.equal(round.getDisplayCategory('obs', 'a:b', 'c'), 'second');
});

test('a numeric category label and its string spelling are distinct identities', () => {
  const registry = new RenameRegistry();
  registry.setCategoryRename('obs', 'cluster', 1, 'one');
  registry.setCategoryRename('obs', 'cluster', '1', 'the string one');

  assert.equal(registry.getDisplayCategory('obs', 'cluster', 1), 'one');
  assert.equal(
    registry.getDisplayCategory('obs', 'cluster', '1'),
    'the string one'
  );
});

test('reverting a category rename removes only that category entry', () => {
  const state = makeState({
    obsFields: [categoricalField('cell_type', ['B', 'Mono', 'NK'], POINTS)]
  });
  state.renameCategory('obs', 0, 1, 'Monocyte');
  state.renameCategory('obs', 0, 2, 'Natural killer');
  assert.equal(state._renameRegistry.toEntries().categories.length, 2);

  state.renameCategory('obs', 0, 1, 'Mono');
  assert.equal(state._renameRegistry.toEntries().categories.length, 1);
  assert.deepEqual(
    state.obsData.fields[0].categories,
    ['B', 'Mono', 'Natural killer']
  );
});

// ---------------------------------------------------------------------------
// 2. The storage contract decides the ceiling, not the user-defined path
// ---------------------------------------------------------------------------

const WIDE = 300; // more than uint8 addresses, far less than uint16 does
const WIDE_POINTS = 600;

function wideState() {
  const categories = Array.from({ length: WIDE }, (_v, i) => `donor_${i}`);
  return makeState({
    pointCount: WIDE_POINTS,
    obsFields: [categoricalField('donor', categories, WIDE_POINTS)]
  });
}

test('a uint16 categorical can be duplicated', async () => {
  const state = wideState();
  assert.equal(state.obsData.fields[0].codes.constructor, Uint16Array);

  const { newFieldIndex } = await state.duplicateField('obs', 0);
  const copy = state.obsData.fields[newFieldIndex];
  assert.equal(copy.categories.length, WIDE);
  assert.equal(copy.codes.constructor, Uint16Array);
  assert.deepEqual(
    Array.from(copy.codes),
    Array.from(state.obsData.fields[0].codes)
  );
});

test('two categories of a uint16 categorical can be merged', () => {
  const state = wideState();
  const result = state.mergeCategoriesToNewField(0, 1, 2, {
    editInPlace: false
  });
  const merged = state.obsData.fields[result.newFieldIndex];
  assert.equal(merged.categories.length, WIDE - 1);
  assert.equal(merged.codes.constructor, Uint16Array);
});

test('a category of a uint16 categorical can be deleted to unassigned', () => {
  const state = wideState();
  const result = state.deleteCategoryToUnassigned(0, 1, {
    editInPlace: false,
    unassignedLabel: 'Unassigned'
  });
  const edited = state.obsData.fields[result.newFieldIndex];
  assert.equal(edited.categories.length, WIDE);
  assert.equal(edited.categories.at(-1), 'Unassigned');
  assert.equal(edited.codes.constructor, Uint16Array);
});

test('a uint16 categorical can be upserted', () => {
  const state = wideState();
  const categories = Array.from({ length: WIDE }, (_v, i) => `consensus_${i}`);
  const result = state.upsertUserDefinedCategoricalField({
    key: 'consensus',
    categories,
    codes: codesFor(WIDE_POINTS, WIDE)
  });
  assert.equal(result.updatedInPlace, false);
  assert.equal(
    state.obsData.fields[result.fieldIndex].categories.length,
    WIDE
  );
});

test('the width of a highlight-page categorical follows its category count', () => {
  for (const [pageCount, expected] of [[8, Uint8Array], [300, Uint16Array]]) {
    const pages = Array.from({ length: pageCount }, (_v, index) => ({
      id: `p${index}`,
      name: `P${index}`,
      highlightedGroups: [{ enabled: true, cellIndices: [index] }]
    }));
    const state = makeState({ pointCount: WIDE_POINTS, obsFields: [] });
    state.highlightPages = pages;
    const result = state.createCategoricalFromPages({
      key: `built_${pageCount}`,
      pages: pages.map(page => ({ pageId: page.id, label: page.name })),
      uncoveredLabel: 'Unassigned',
      overlapStrategy: 'first',
      overlapLabel: 'Overlap',
      intersectionLabels: {}
    });
    assert.equal(result.field.codes.constructor, expected);
    assert.equal(result.field.categories.length, pageCount + 1);
    // Every cell that no page covers carries the last category, not a
    // sentinel, because an uncovered label was supplied.
    const uncoveredIndex = pageCount;
    assert.equal(result.field.codes[WIDE_POINTS - 1], uncoveredIndex);
  }
});

test('an uncovered cell with no label carries the width\'s reserved missing code', () => {
  for (const [pageCount, expectedMissing] of [[2, 255], [300, 65_535]]) {
    const pages = Array.from({ length: pageCount }, (_v, index) => ({
      id: `p${index}`,
      name: `P${index}`,
      highlightedGroups: [{ enabled: true, cellIndices: [index] }]
    }));
    const state = makeState({ pointCount: WIDE_POINTS, obsFields: [] });
    state.highlightPages = pages;
    const result = state.createCategoricalFromPages({
      key: `unlabelled_${pageCount}`,
      pages: pages.map(page => ({ pageId: page.id, label: page.name })),
      uncoveredLabel: '',
      overlapStrategy: 'first',
      overlapLabel: 'Overlap',
      intersectionLabels: {}
    });
    assert.equal(result.field.codes[WIDE_POINTS - 1], expectedMissing);
    assert.equal(result.field.categories.length, pageCount);
  }
});

test('a user-defined field past 65,535 categories is kept, with uint32 codes', () => {
  const registry = new UserDefinedFieldsRegistry();
  const count = 70_000;
  const codes = Uint32Array.from([0, count - 1]);
  const field = registry.createFromCategoricalCodes(
    {
      key: 'k',
      categories: Array.from({ length: count }, (_v, i) => `c${i}`),
      codes,
      source: 'obs'
    },
    { pointCount: 2, dimensionManager: oneLayoutManager(new Map()) }
  );
  assert.ok(field);
});

// ---------------------------------------------------------------------------
// 3. A label-sized edit costs label-sized work
// ---------------------------------------------------------------------------

test('renaming a user-defined field or label never walks the cell axis', async () => {
  const state = makeState({
    pointCount: 4096,
    obsFields: [categoricalField('ct', ['a', 'b', 'c', 'd'], 4096)]
  });
  const { newFieldIndex } = await state.duplicateField('obs', 0, {
    newKey: 'Mine'
  });
  const field = state.obsData.fields[newFieldIndex];
  const template = state._userDefinedFields.getField(field._userDefinedId);
  const realCodes = template.codes;

  let elementReads = 0;
  const watched = new Proxy(realCodes, {
    get(target, property) {
      if (typeof property === 'string' && /^[0-9]+$/.test(property)) {
        elementReads += 1;
      }
      const value = Reflect.get(target, property);
      return typeof value === 'function' ? value.bind(target) : value;
    }
  });
  template.codes = watched;
  field.codes = watched;
  try {
    state.renameField('obs', newFieldIndex, 'Mine 2');
    state.renameCategory('obs', newFieldIndex, 1, 'beta');
  } finally {
    template.codes = realCodes;
    field.codes = realCodes;
  }

  assert.equal(
    elementReads,
    0,
    'a rename changes labels only; re-reading every code cannot change its verdict'
  );
  assert.equal(
    field.codes,
    realCodes,
    'a rename must not rebuild the codes array'
  );
});

test('a categorical update that changes the inventory still validates every code', () => {
  const registry = new UserDefinedFieldsRegistry();
  const { id } = registry.createFromCategoricalCodes(
    {
      key: 'k',
      categories: ['a', 'b', 'c'],
      codes: Uint8Array.from([0, 1, 2, 0]),
      source: 'obs'
    },
    {
      pointCount: 4,
      dimensionManager: oneLayoutManager(new Map())
    }
  );
  assert.throws(
    () => registry.updateField(id, { categories: ['a', 'b'] }),
    { code: 'user-field-code-outside' }
  );
});

test('a field made from pages opens in its pages\' colors, and keeps them by label through an edit in place', () => {
  const pages = Array.from({ length: 3 }, (_v, index) => ({
    id: `p${index}`,
    name: `P${index}`,
    color: ['#dc2626', '#16a34a', '#9333ea'][index],
    highlightedGroups: [{ enabled: true, cellIndices: [index] }]
  }));
  const state = makeState({ pointCount: WIDE_POINTS, obsFields: [] });
  state.highlightPages = pages;
  const { field } = state.createCategoricalFromPages({
    key: 'pages',
    pages: pages.map(page => ({ pageId: page.id, label: page.name })),
    uncoveredLabel: 'Unassigned',
    overlapStrategy: 'first',
    overlapLabel: 'Overlap',
    intersectionLabels: {}
  });
  const hex = rgb => `#${rgb.map(channel => Math.round(channel * 255).toString(16).padStart(2, '0')).join('')}`;
  const rest = hex(getCategoryColor(3));
  assert.deepEqual(field.palette.map(hex), ['#dc2626', '#16a34a', '#9333ea', rest]);
  // P1's cells join Unassigned, in place: every other category keeps its color.
  const fieldIndex = state.obsData.fields.indexOf(field);
  state.deleteCategoryToUnassigned(fieldIndex, 1, { editInPlace: true, unassignedLabel: 'Unassigned' });
  const edited = state.obsData.fields[fieldIndex];
  assert.deepEqual(edited.categories, ['P0', 'P2', 'Unassigned']);
  assert.deepEqual(edited.palette.map(hex), ['#dc2626', '#9333ea', rest]);
});

test('a field the person made has no original name: renamed, it shows no `*`, before and after a session round trip', async () => {
  const { createCellIdentity } = await import('../assets/js/data/cell-identity.js');
  const everyCell = () => createCellIdentity({ nObs: POINTS, kept: null, openOrder: null });
  const source = makeState({ obsFields: [categoricalField('ct', ['a', 'b'], POINTS)] });
  source.cellIdentity = everyCell();
  const { newFieldIndex } = await source.duplicateField('obs', 0, { newKey: 'ct (copy)' });
  source.renameField('obs', newFieldIndex, 'S score');
  const made = source.obsData.fields[newFieldIndex];
  assert.equal(made.key, 'S score');
  assert.equal(Object.hasOwn(made, '_originalKey'), false, 'no original name in the page (it showed "S score *")');
  // A dataset field renamed keeps its original name: the `*` and `revertFieldRename` are for it.
  source.renameField('obs', 0, 'cell type');
  assert.equal(source.obsData.fields[0]._originalKey, 'ct');
  // There is nothing to put back for the made field.
  assert.equal(source.revertFieldRename('obs', newFieldIndex), true);
  assert.equal(made.key, 'S score');
  // The session's round trip says the same.
  const restored = makeState({ obsFields: [categoricalField('ct', ['a', 'b'], POINTS)] });
  restored.cellIdentity = everyCell();
  await carryFieldOverlays(source, restored);
  const again = restored.obsData.fields.find(field => field.key === 'S score');
  assert.ok(again, 'the made field comes back under its name');
  assert.equal(Object.hasOwn(again, '_originalKey'), false);
  // Renamed back to the name it was made with, it is simply renamed (no original name to "restore").
  source.renameField('obs', newFieldIndex, 'ct (copy)');
  assert.equal(Object.hasOwn(made, '_originalKey'), false);
});

/** The place of the field shown as `key` in a source's list. */
const shownAt = (state, key, source = 'obs') => (source === 'var' ? state.varData : state.obsData).fields.findIndex(field => field.key === key && field._isDeleted !== true);

/** What the page reads of the field shown as `key`: its first three values, as a view, a legend and an analysis take them. */
async function readOf(state, key, source = 'obs') {
  const field = await (source === 'var' ? state.ensureVarFieldLoaded(shownAt(state, key, source), { silent: true }) : state.ensureFieldLoaded(shownAt(state, key), { silent: true }));
  return Array.from(field.values.subarray(0, 3));
}

const pushOf = (n, of) => ({ kind: 'continuous', n_obs: n, cells: null, categories: null, values: Float32Array.from({ length: n }, (_, cell) => of(cell)) });

test('what is read of a field is its own, whatever another field is called', async t => {
  const n = 240;
  const genes = { first: cell => 1 + cell, second: cell => 100 + cell };
  for (const pushedReadFirst of [true, false]) {
    const page = await openFieldsPage(t, { dataset: { n, obs: { depth: array(Float32Array.from({ length: n }, (_, cell) => cell + 0.5), { dtype: '<f4' }) } } });
    const { state, act } = page;
    state.initVarData({ fields: Object.keys(genes).map(key => ({ key, kind: 'continuous' })) });
    state.setVarFieldLoader(async ({ key }) => ({ values: Float32Array.from({ length: n }, (_, cell) => genes[key](cell)) }));
    // The file's column under another name before its values were read, and its name taken by a pushed one.
    await act('field.rename', { field: { source: 'obs', key: 'depth' }, name: 'Depth of the file' });
    await act('field.push', { key: 'depth', ...pushOf(n, cell => -cell) });
    const own = { depth: [-0, -1, -2], 'Depth of the file': [0.5, 1.5, 2.5] };
    const keys = pushedReadFirst ? ['depth', 'Depth of the file'] : ['Depth of the file', 'depth'];
    for (const key of keys) assert.deepEqual(await readOf(state, key), own[key], key);
    // Let go for room, and read again.
    releaseInactiveFieldsOverBudget(state, 0);
    for (const key of keys) assert.deepEqual(await readOf(state, key), own[key], `${key}, read again`);
    // Taken back, the rename is of the file's column, not of the one that has its name.
    await act('field.rename', { field: { source: 'obs', key: 'depth' }, name: 'pushed' });
    await act('field.rename', { field: { source: 'obs', key: 'Depth of the file' }, name: 'depth' });
    assert.deepEqual([await readOf(state, 'depth'), await readOf(state, 'pushed')], [own['Depth of the file'], own.depth]);

    // A gene, and a copy of another gene under the name it had.
    state.renameField('var', 0, 'renamed gene');
    await state.duplicateField('var', 1, { newKey: 'first' });
    assert.deepEqual([await readOf(state, 'first', 'var'), await readOf(state, 'renamed gene', 'var')], [[100, 101, 102], [1, 2, 3]]);
  }
});

test('a kept view shows the file\'s column as it is now named and deleted while a field of the person\'s own has its name', () => {
  const state = makeState({ obsFields: [categoricalField('ct', ['a', 'b'], POINTS)] });
  getFieldRegistry().bind(state);
  state.renameField('obs', 0, 'cell type');
  state.upsertUserDefinedCategoricalField({ key: 'ct', categories: ['x', 'y'], codes: codesFor(POINTS, 2) });
  const kept = state.obsData.fields.map(field => ({ ...field }));
  state._applyOverlaysToFields(kept, 'obs');
  state.renameField('obs', 0, 'type of the file');
  state.deleteField('obs', 0);
  state._applyOverlaysToFields(kept, 'obs');
  assert.deepEqual(kept.map(field => [field.key, field._isDeleted === true]), [['type of the file', true], ['ct', false]]);
});

test('a copy of what can be replaced or go keeps its own numbers, one of a column of the file names it, and each is the same after a session', async t => {
  const n = 240;
  const dataset = { n, graph: true, obs: { depth: array(Float32Array.from({ length: n }, (_, cell) => cell + 0.5), { dtype: '<f4' }), donor: array(Int32Array.from({ length: n }, (_, cell) => 16777217 + cell), { dtype: '<i4' }) } };
  const page = await openFieldsPage(t, { dataset });
  const { state, act } = page;
  const duplicate = (key, name) => act('field.duplicate', { field: { source: 'obs', key }, name });
  const said = key => state.obsData.fields[shownAt(state, key)]._sourceField;

  // Pushed, copied, and pushed again; the copy copied, and the first copy gone.
  await act('field.push', { key: 'score', ...pushOf(n, cell => cell / 2) });
  await duplicate('score', 'score old');
  await duplicate('score old', 'score older');
  await act('field.push', { key: 'score', ...pushOf(n, cell => -cell) });
  await act('field.delete', { field: { source: 'obs', key: 'score old' } });
  // Computed, copied, and computed again of other labels.
  const purityOf = async labels => {
    await act('field.push', { key: 'mixed', kind: 'categorical', n_obs: n, cells: null, categories: ['x', 'y'], values: Uint8Array.from({ length: n }, (_, cell) => labels(cell)) });
    await act('compute.label-purity', { labels: 'mixed' });
    await page.compute.queue.whenIdle();
  };
  const computed = 'mixed_purity';
  await purityOf(cell => (cell % 3 === 0 ? 1 : 0));
  const once = await readOf(state, computed);
  await duplicate(computed, 'computed old');
  await purityOf(cell => (cell < 2 ? cell : 0));
  const now = await readOf(state, computed);
  assert.notDeepEqual(now, once);
  // The file's column: renamed, copied, the copy renamed and copied, and its name taken.
  await act('field.rename', { field: { source: 'obs', key: 'depth' }, name: 'Depth of the file' });
  await duplicate('Depth of the file', 'copy');
  await act('field.rename', { field: { source: 'obs', key: 'copy' }, name: 'copy renamed' });
  await duplicate('copy renamed', 'copy of a copy');
  await act('field.push', { key: 'depth', ...pushOf(n, cell => -10 * cell) });
  await act('field.push', { key: 'copy', ...pushOf(n, () => 7) });
  await duplicate('donor', 'donor copy');

  const own = {
    score: [-0, -1, -2], 'score older': [0, 0.5, 1], [computed]: now, 'computed old': once,
    'Depth of the file': [0.5, 1.5, 2.5], depth: [-0, -10, -20], 'copy renamed': [0.5, 1.5, 2.5], 'copy of a copy': [0.5, 1.5, 2.5],
    'donor copy': [16777217, 16777218, 16777219],
  };
  for (const [key, values] of Object.entries(own)) assert.deepEqual(await readOf(state, key), values, key);
  for (const key of ['copy renamed', 'copy of a copy']) assert.deepEqual([said(key).kind, said(key).sourceKey], ['continuous-obs', 'depth'], key);
  for (const key of ['score older', 'computed old']) assert.equal(said(key), null, key);

  // A session holds the numbers of the two that hold their own and the names of the others, and gives each back.
  const value = captureFieldOverlays(state);
  const item = key => value.userFields.find(each => each.key === key && !each.deleted);
  assert.deepEqual(['score older', 'computed old', 'copy of a copy', 'donor copy'].map(key => item(key).values !== undefined), [true, true, false, false]);
  await act('compute.remove', { result: `obs/${computed}` });
  delete own[computed];
  const reopened = await openFieldsPage(t, { dataset });
  await createFieldOverlaysDomain({ state: reopened.state, viewer: reopened.viewer, refreshUi: () => {} }).restore(structuredClone(value));
  for (const at of [state, reopened.state]) {
    releaseInactiveFieldsOverBudget(at, 0);
    for (const [key, values] of Object.entries(own)) assert.deepEqual(await readOf(at, key), values, `${key}${at === state ? '' : ', reopened'}`);
  }
});

test('an edit, a grouping or a cut of a field of the person\'s own names no column of the dataset; one made from an edit names what the edit was made from', async () => {
  const state = makeState({ obsFields: [categoricalField('ct', ['a', 'b', 'c'], POINTS)] });
  const at = key => state.obsData.fields.findIndex(field => field.key === key);
  const sourceOf = key => state.obsData.fields[at(key)]._sourceField;
  // The file's column renamed, and labels of the person's own under its name: they say nothing of the file's.
  state.renameField('obs', 0, 'cell type');
  state.upsertUserDefinedCategoricalField({ key: 'ct', categories: ['x', 'y', 'z'], codes: codesFor(POINTS, 3) });
  await state.duplicateField('obs', at('ct'), { newKey: 'labels' });
  state.groupCategoriesToNewField(at('ct'), { groups: [{ label: 'xy', members: [0, 1] }], restLabel: null, newKey: 'grouped' });
  assert.deepEqual([sourceOf('labels'), sourceOf('grouped')], [null, null]);
  // Of the file's, through a copy and its rename.
  await state.duplicateField('obs', at('cell type'), { newKey: 'copy' });
  state.renameField('obs', at('copy'), 'renamed');
  state.groupCategoriesToNewField(at('renamed'), { groups: [{ label: 'ab', members: [0, 1] }], restLabel: null, newKey: 'coarse' });
  assert.deepEqual([sourceOf('renamed').sourceKey, sourceOf('coarse').sourceKey], ['ct', 'ct']);
});

/**
 * Every view's copy of a user-defined field is the same field.
 *
 * A kept view holds its own copy of each field object, and a user-defined
 * categorical's definition (categories, codes, centroid tables) belongs to
 * the field: the registry holds one, a session saves one. An edit in place
 * (deleting or merging a category, a rebuilt consensus column) must not
 * replace the definition of the edited view's copy and of the registry's
 * only: the other views would keep the previous one, so a kept view
 * computing a new layout's centroids would write them into the registry's
 * table and find none in its own ("Normalized user-defined centroids of
 * layout ... were not published"), and an edit made in a kept view would
 * leave the live copy (the registry's object) with the new categories under
 * colors indexed for the old ones. A field deleted, restored or purged in
 * one view must not stay as it was in the others.
 *
 * Each copy takes the new definition at once, keeping its own colors
 * and hidden categories by category, and follows the field's deletion when
 * its view is shown, as a dataset field's copy follows the delete registry.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { createDataState } from '../assets/js/app/state/core/data-state.js';
import { createDimensionManager } from '../assets/js/data/dimension-manager.js';
import {
  buildDeleteToUnassignedTransform,
  buildMergeCategoriesTransform,
  carryCategoryStateByCategory,
  carryCategoryStateThroughDelete,
  carryCategoryStateThroughMerge,
} from '../assets/js/app/utils/categorical-ops.js';
import { computeCentroidsForDimension } from '../assets/js/app/registries/user-defined-fields/centroids.js';
import { getCategoryColor } from '../assets/js/data/palettes.js';
import { loadsAsReader } from './helpers/dimension-loads.mjs';
import { colorsOf, rgbListOf, visibleListOf, visibleOf } from './helpers/category-state.mjs';
import { sceneOf } from './helpers/scene.mjs';

const RED = [1, 0, 0];
const GREEN = [0, 1, 0];
const BLUE = [0, 0, 1];
const GREY = [0.5, 0.5, 0.5];

test('a view carries its colors and hidden categories through each edit, by category', () => {
  const state = { colors: colorsOf([RED, GREEN, BLUE, GREY]), visible: visibleOf([true, false, true, false]) };
  const plain = carried => ({ colors: rgbListOf({ _categoryColors: carried.colors }), visible: visibleListOf({ _categoryVisible: carried.visible }) });
  const asDrawn = rgbList => rgbListOf({ _categoryColors: colorsOf(rgbList) });

  // Delete 'b' into a new 'unassigned': a, c, d keep theirs.
  const deleted = carryCategoryStateThroughDelete(
    buildDeleteToUnassignedTransform(['a', 'b', 'c', 'd'], 1, { unassignedLabel: 'unassigned' }),
    state
  );
  assert.deepEqual(plain(deleted), {
    colors: asDrawn([RED, BLUE, GREY, [...getCategoryColor(3)]]),
    visible: [true, true, false, true],
  });
  // Into the existing 'unassigned' (index 3): it keeps its own.
  const intoExisting = carryCategoryStateThroughDelete(
    buildDeleteToUnassignedTransform(['a', 'b', 'c', 'unassigned'], 0, { unassignedLabel: 'unassigned' }),
    state
  );
  assert.deepEqual(plain(intoExisting), {
    colors: asDrawn([GREEN, BLUE, GREY]),
    visible: [false, true, false],
  });

  // Merge 'a' (dragged) into 'b': the merged category has a's color and is
  // shown because a was.
  const merged = carryCategoryStateThroughMerge(
    buildMergeCategoriesTransform(['a', 'b', 'c', 'd'], 0, 1),
    0,
    1,
    state
  );
  assert.deepEqual(plain(merged), {
    colors: asDrawn([RED, BLUE, GREY]),
    visible: [true, true, false],
  });

  // Another list: by label; a new label gets its palette color, shown.
  assert.deepEqual(
    plain(carryCategoryStateByCategory(['a', 'b', 'c', 'd'], ['d', 'x', 'b'], state)),
    { colors: asDrawn([GREY, [...getCategoryColor(1)], GREEN]), visible: [false, true, false] }
  );
  // Nothing is shared with the state carried from.
  assert.notEqual(merged.colors, state.colors);
  assert.notEqual(merged.visible, state.visible);
});

const POINTS = 8;
const LAYOUTS = { X_umap_2d: 2, X_umap_3d: 3 };

function rawPositions(dimension) {
  const positions = new Float32Array(POINTS * dimension);
  for (let index = 0; index < positions.length; index++) {
    positions[index] = Math.sin(index * 1.37 + dimension) * 4 + (index % dimension);
  }
  return positions;
}

/**
 * A real DataState on a real DimensionManager. The live view shows 2D, and
 * only 2D is resident; a viewer that records nothing answers what the views
 * ask of it.
 */
async function createScene() {
  const manager = createDimensionManager({
    embeddingsMetadata: {
      default_dimension: 2,
      defaults: { '2d': 'X_umap_2d', '3d': 'X_umap_3d' },
      items: Object.fromEntries(Object.entries(LAYOUTS).map(([key, dimension], index) => [key, {
        label: key,
        dimension,
        path: `obsm/${index}`,
        source: { key, columns: Array.from({ length: dimension }, (_, axis) => axis) },
      }])),
    },
  });
  loadsAsReader(manager, async layoutKey => rawPositions(LAYOUTS[layoutKey]));
  const getPositions = manager.getPositions.bind(manager);
  manager.getPositions = layoutKey => getPositions(layoutKey, { showProgress: false });
  await manager.getPositions('X_umap_2d');
  const viewPositions = new Map();
  const answers = {
    isDisposed: () => false,
    hasVectorFieldForLayout: () => false,
    getViewLayout: () => ({ mode: 'grid' }),
    getViewPositions: viewId => viewPositions.get(viewId) ?? manager.getResidentPositions('X_umap_2d'),
    setViewPositions: (viewId, positions) => viewPositions.set(viewId, positions),
  };
  const viewer = new Proxy(answers, {
    get(target, property) {
      return Object.hasOwn(target, property) ? target[property] : () => {};
    },
  });
  const state = createDataState({ viewer, labelLayer: null });
  state.setDimensionManager(manager);
  state.initVarData({ fields: [] });
  manager.setViewLayout('live', 'X_umap_2d');
  state.initScene(sceneOf(state, manager.getResidentPositions('X_umap_2d')), { fields: [] });
  return { manager, state };
}

/** A user-defined 'regions' shown in the live view, then a kept view of it, selected. */
async function sceneWithKeptView() {
  const scene = await createScene();
  const { state, manager } = scene;
  const created = state.upsertUserDefinedCategoricalField({
    key: 'regions',
    categories: ['a', 'b', 'c'],
    codes: Uint8Array.from([0, 0, 0, 1, 1, 2, 2, 2]),
  });
  const fieldIndex = created.fieldIndex;
  state.setActiveField(fieldIndex);
  state.createViewFromSource('live', 'snap_1');
  manager.copyViewLayout('live', 'snap_1');
  // Keeping a view selects it.
  state.setActiveView('snap_1');
  const id = state.obsData.fields[fieldIndex]._userDefinedId;
  return { ...scene, fieldIndex, id };
}

function copiesOf(state, id) {
  const views = { [state.activeViewId]: state };
  for (const [viewId, context] of state.viewContexts) {
    if (viewId !== state.activeViewId) views[viewId] = context;
  }
  return Object.fromEntries(Object.entries(views).map(([viewId, view]) => [
    viewId,
    view.obsData.fields.find(field => field._userDefinedId === id),
  ]));
}

function assertSharesDefinition(state, id, label) {
  const template = state._userDefinedFields.getField(id);
  for (const [viewId, copy] of Object.entries(copiesOf(state, id))) {
    assert.equal(copy.codes, template.codes, `${label}: ${viewId} codes`);
    assert.equal(copy.categories, template.categories, `${label}: ${viewId} categories`);
    assert.equal(copy.centroidsByLayout, template.centroidsByLayout, `${label}: ${viewId} centroids`);
    assert.equal(copy._normalizedLayouts, template._normalizedLayouts, `${label}: ${viewId} normalization`);
    assert.equal(copy._operation, template._operation, `${label}: ${viewId} operation`);
  }
}

test('a category deleted in the live view reaches the kept view, which then computes another layout', async () => {
  const { state, manager, fieldIndex, id } = await sceneWithKeptView();
  // The kept view (focused) hides 'c' and recolors 'a'.
  const kept = state.obsData.fields[fieldIndex];
  state.setColorForCategory(kept, 0, RED);
  state.setVisibilityForCategory(kept, 2, false);
  state.setActiveView('live');

  state.deleteCategoryToUnassigned(fieldIndex, 1, { editInPlace: true, unassignedLabel: 'unassigned' });
  assertSharesDefinition(state, id, 'delete in the live view');
  const copies = copiesOf(state, id);
  assert.deepEqual(copies.live.categories, ['a', 'c', 'unassigned']);
  assert.deepEqual(rgbListOf(copies.snap_1)[0], RED);
  assert.deepEqual(visibleListOf(copies.snap_1), [true, false, true]);
  assert.deepEqual(visibleListOf(copies.live), [true, true, true]);
  // The kept view was drawn again: its centroids are the new categories'.
  const snapContext = state.viewContexts.get('snap_1');
  assert.equal(snapContext.centroidPositions.length / 3, 3);

  // The kept view shows 3D, which nothing has loaded: its centroids land in
  // the table every copy shares.
  state.setActiveView('snap_1');
  await state.setViewRepresentation('snap_1', 'X_umap_3d', { followsDefault: true });
  const template = state._userDefinedFields.getField(id);
  assert.deepEqual(
    template.centroidsByLayout.get('X_umap_3d'),
    computeCentroidsForDimension(template.codes, template.categories, manager.getResidentPositions('X_umap_3d'), 3)
  );
  assertSharesDefinition(state, id, 'after the kept view computed 3D');
});

test('a category merged in a kept view leaves the live copy its own colors, by category', async () => {
  const { state, fieldIndex, id } = await sceneWithKeptView();
  state.setActiveView('live');
  const live = state.obsData.fields[fieldIndex];
  state.setColorForCategory(live, 2, BLUE);
  state.setActiveView('snap_1');

  // Merge 'a' into 'b' in the kept view.
  state.mergeCategoriesToNewField(fieldIndex, 0, 1, { editInPlace: true });
  assertSharesDefinition(state, id, 'merge in the kept view');
  const copies = copiesOf(state, id);
  assert.deepEqual(copies.snap_1.categories, ['merged a + b', 'c']);
  assert.deepEqual(rgbListOf(copies.live)[1], BLUE);
  // Selecting the live view again draws it from the new codes.
  state.setActiveView('live');
  state.setActiveField(fieldIndex);
  assert.equal(state.centroidPositions.length / 3, 2);
});

test('a consensus column rebuilt in place reaches every view, which keeps its colors by label', async () => {
  const { state, fieldIndex, id } = await sceneWithKeptView();
  const kept = state.obsData.fields[fieldIndex];
  state.setColorForCategory(kept, 2, GREEN);
  state.upsertUserDefinedCategoricalField({
    key: 'regions',
    categories: ['c', 'a', 'z'],
    codes: Uint8Array.from([1, 1, 2, 2, 0, 0, 0, 2]),
  });
  assertSharesDefinition(state, id, 'consensus rebuilt');
  const copies = copiesOf(state, id);
  assert.deepEqual(rgbListOf(copies.snap_1)[0], GREEN);
  assert.deepEqual(copies.snap_1.centroidsByLayout.get('X_umap_2d').map(c => c.category), ['c', 'a', 'z']);
  assert.equal(state.centroidPositions.length / 3, 3);
});

test('a field deleted, restored or purged in one view is so in every view once shown', async () => {
  const { state, fieldIndex, id } = await sceneWithKeptView();
  state.setActiveView('live');
  state.deleteField('obs', fieldIndex);
  state.setActiveView('snap_1');
  assert.equal(copiesOf(state, id).snap_1._isDeleted, true);
  assert.equal(state.getActiveField(), null, 'the kept view no longer shows a deleted field');

  state.setActiveView('live');
  state.restoreField('obs', fieldIndex);
  state.setActiveView('snap_1');
  assert.equal(copiesOf(state, id).snap_1._isDeleted, false);

  state.setActiveView('live');
  state.deleteField('obs', fieldIndex);
  state.purgeDeletedField('obs', fieldIndex);
  const template = state._userDefinedFields.getField(id);
  assert.equal(template.codes, null, 'the registry released the codes');
  state.setActiveView('snap_1');
  const copies = copiesOf(state, id);
  for (const copy of Object.values(copies)) {
    assert.equal(copy._isPurged, true);
    assert.equal(copy.codes, null);
    assert.deepEqual(copy.categories, []);
  }
});

test('two deleted fields of one name: Restore and Delete for good each act on the one named by its place', async t => {
  const { getActions } = await import('../assets/js/app/actions/index.js');
  const { ActionRefused } = await import('../assets/js/app/actions/dispatcher.js');
  const { installFieldActions } = await import('../assets/js/app/state/actions/field-actions.js');
  const { getFieldRegistry } = await import('../assets/js/app/utils/field-registry.js');
  const { state } = await createScene();
  const remove = installFieldActions({ state });
  t.after(remove);
  const actions = getActions();
  const make = (key, codes) => state.upsertUserDefinedCategoricalField({ key, categories: ['a', 'b'], codes: Uint8Array.from(codes) }).fieldIndex;
  // "regions" deleted, then another field renamed "regions" and deleted: Deleted fields lists both.
  const first = make('regions', [0, 0, 0, 0, 1, 1, 1, 1]);
  await actions.dispatch('field.delete', { field: { source: 'obs', key: 'regions' } });
  const second = make('zones', [1, 1, 1, 1, 0, 0, 0, 0]);
  await actions.dispatch('field.rename', { field: { source: 'obs', key: 'zones' }, name: 'regions' });
  await actions.dispatch('field.delete', { field: { source: 'obs', key: 'regions' } });
  const deleted = () => getFieldRegistry().getDeletedFields('obs').map(entry => entry.field);
  assert.deepEqual(deleted().map(field => field.key), ['regions', 'regions']);
  const [firstField, secondField] = [state.obsData.fields[first], state.obsData.fields[second]];
  assert.deepEqual(deleted(), [firstField, secondField]);

  // Named by its name alone, it is ambiguous: the refusal says how to name one.
  await assert.rejects(
    actions.dispatch('field.restore', { field: { source: 'obs', key: 'regions' } }),
    error => error instanceof ActionRefused && /^2 deleted fields are named "regions"; say which with `which`: 1 or 2, in the order Deleted fields lists them\.$/.test(error.message),
  );
  // The second (as Deleted fields lists them) comes back; the first stays deleted.
  await actions.dispatch('field.restore', { field: { source: 'obs', key: 'regions' }, which: 2 });
  assert.equal(secondField._isDeleted, false);
  assert.equal(firstField._isDeleted, true);
  assert.deepEqual(deleted(), [firstField]);
  // One left of the name: `which` is not needed, and past the count it is refused.
  await assert.rejects(
    actions.dispatch('field.purge', { field: { source: 'obs', key: 'regions' }, which: 2 }),
    /There is one deleted field named "regions"; `which` 2 names none\./,
  );
  await actions.dispatch('field.purge', { field: { source: 'obs', key: 'regions' } });
  assert.equal(firstField._isPurged, true);
});

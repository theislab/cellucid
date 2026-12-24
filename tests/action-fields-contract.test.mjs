/**
 * The field, color, filter and data actions (`assets/js/app/actions/
 * definitions/{fields,coloring,filters,mapping}.js`): their definitions,
 * the parameters they name things by, the pure helpers that convert a data
 * mapping, the category that keeps only some of its cells
 * (`state/managers/category-cell-sample.js`), and the
 * handlers the state alone implements (`state/actions/field-actions.js`)
 * resolving names and refusing with a sentence.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { getActionCatalog, getActions } from '../assets/js/app/actions/index.js';
import { catalogDocument, sentenceOf } from '../assets/js/app/actions/catalog.js';
import { ActionRefused } from '../assets/js/app/actions/dispatcher.js';
import { StateValidator } from '../assets/js/app/utils/state-validator.js';
import { DOMAIN_IDS } from '../assets/js/app/actions/domains.js';
import { exampleOf, schemaProblem } from '../assets/js/app/actions/schema.js';
import { mappingActions, mappingChangesOf, mappingParamsOf } from '../assets/js/app/actions/definitions/mapping.js';
import { COLORMAP_IDS, coloringActions } from '../assets/js/app/actions/definitions/coloring.js';
import { CATEGORY_PALETTES } from '../assets/js/data/palettes.js';
import { fieldActions } from '../assets/js/app/actions/definitions/fields.js';
import { filterActions } from '../assets/js/app/actions/definitions/filters.js';
import {
  categoryCellLimitAt,
  cellSampleFilterOf,
  withCategoryCellLimit,
} from '../assets/js/app/state/managers/category-cell-sample.js';
import { DataStateFilterMethods, collectViewFilters } from '../assets/js/app/state/managers/filter-manager.js';
import { FieldSummaryMethods } from '../assets/js/app/state/managers/field/summary.js';
import { installFieldActions } from '../assets/js/app/state/actions/field-actions.js';
import { applyCategoryIndexMapping, buildGroupCategoriesTransform, carryCategoryStateThroughGroup } from '../assets/js/app/utils/categorical-ops.js';
import { openCellsValueOf, requestOfOpenCellsValue } from '../assets/js/app/state/domains/cells.js';
import { rankOf } from '../assets/js/data/subsample.js';
import { createCellIdentity } from '../assets/js/data/cell-identity.js';
import { missingCategoryCode } from '../assets/js/data/categorical-storage-contract.js';
import { orderedCellIdentity } from './helpers/ordered-cell-identity.mjs';
import { visibleOf } from './helpers/category-state.mjs';
import { deferred } from './history-fake-page.mjs';
import { settle } from './helpers/virtual-time.mjs';
import { labelsOfCells } from '../assets/js/app/state/managers/field/table-column.js';

/** A refusal by `code` whose sentence names each of `names`: what a person or an agent chooses from next. */
const naming = (code, ...names) => error => error.code === code && names.every(name => error.message.includes(`"${name}"`));

/** Every action of this area, by type. */
const AREA_TYPES = Object.freeze([
  'category.delete', 'category.merge', 'category.order', 'category.rename',
  'cells.open', 'cells.read-genes',
  'color.by', 'color.category', 'color.category.palette', 'color.category.small-on-top', 'color.continuous.colormap', 'color.continuous.log', 'color.continuous.range',
  'color.continuous.rescale', 'color.continuous.zero-gray', 'expression.transform.set',
  'field.combine', 'field.consensus', 'field.create-from-pages', 'field.cut', 'field.delete', 'field.duplicate', 'field.from-table', 'field.group', 'field.purge', 'field.push', 'field.rename',
  'field.restore', 'field.revert-name',
  'filter.category.all', 'filter.category.cell-count', 'filter.category.missing', 'filter.category.visibility',
  'filter.continuous.range', 'filter.continuous.reset', 'filter.enable', 'filter.outlier', 'filter.remove',
  'gene-set.save', 'mapping.set',
]);

/** Every parameter path of a schema, with its schema. */
function parameterPaths(schema, path = 'params') {
  const out = [];
  for (const [name, sub] of Object.entries(schema.properties ?? {})) {
    out.push([`${path}.${name}`, sub]);
    out.push(...parameterPaths(sub, `${path}.${name}`));
  }
  if (schema.items !== undefined) out.push(...parameterPaths(schema.items, `${path}[]`));
  return out;
}

test('every action of the area is defined once, changes state, and names the domains it touches', () => {
  const catalog = getActionCatalog();
  for (const type of AREA_TYPES) {
    const definition = catalog.get(type);
    assert.notEqual(definition.effect, 'read', `${type} changes state`);
    assert.ok(definition.touches.length > 0, `${type} touches a domain`);
    for (const domain of definition.touches) assert.ok(DOMAIN_IDS.includes(domain), `${type}: ${domain}`);
    assert.equal(definition.confirm, null, `${type} is undone by the history: an agent need not ask first`);
  }
  const listed = [...fieldActions, ...coloringActions, ...filterActions, ...mappingActions].map(definition => definition.type);
  assert.deepEqual(listed.sort(), [...AREA_TYPES].sort(), 'no action of the area is missing from this list');
  // The catalog document is byte-stable.
  assert.equal(JSON.stringify(catalogDocument(catalog)), JSON.stringify(catalogDocument(getActionCatalog())));
});

test('every example parameter set is valid and is described in one line, past tense, with one line of pseudocode', () => {
  const catalog = getActionCatalog();
  for (const type of AREA_TYPES) {
    const definition = catalog.get(type);
    const example = exampleOf(definition.params);
    assert.equal(schemaProblem(definition.params, example), null, `${type} example ${JSON.stringify(example)}`);
    for (const [label, text] of [['describe', definition.describe(example, null)], ['code', definition.code(example)]]) {
      assert.equal(typeof text, 'string', `${type} ${label}`);
      assert.ok(text.length > 0 && !text.includes('\n') && text.trim() === text, `${type} ${label}: ${JSON.stringify(text)}`);
    }
  }
  assert.equal(catalog.get('color.by').describe({ field: { source: 'var', key: 'CD3E' } }, null), 'Color: gene CD3E');
  assert.equal(catalog.get('color.by').code({ field: { source: 'obs', key: 'cell_type' } }), 'color_by("cell_type")');
  assert.equal(catalog.get('color.by').describe({ field: null }, null), 'Color: none');
  // A column's name as the file has it, with a space at its end; the line and the sentence have none.
  const spaced = { field: { source: 'obs', key: 'Cell type ' } };
  assert.equal(catalog.get('color.by').describe(spaced, null), 'Color: Cell type');
  assert.equal(sentenceOf(catalog.get('color.by'), spaced, null), 'Colored by Cell type');
  assert.equal(catalog.get('color.by').code(spaced), 'color_by("Cell type ")');
  assert.equal(
    catalog.get('filter.category.visibility').describe({ field: { source: 'obs', key: 'leiden' }, categories: ['1', '2', '5'], visible: false }, null),
    'Hid 3 categories',
  );
  // A step of a filter that names nothing else names its field: any column can be filtered, not the one shown alone.
  const flag = { source: 'obs', key: 'outlier' };
  assert.equal(catalog.get('filter.category.visibility').describe({ field: flag, categories: ['True'], visible: false }, null), 'outlier: hid True');
  assert.equal(catalog.get('filter.category.visibility').describe({ field: flag, categories: ['NK'], visible: true }, null), 'Showed NK');
  // A cluster's number is no name either, wherever a step says it alone.
  const clusters = { source: 'obs', key: 'leiden' };
  assert.equal(catalog.get('filter.category.visibility').describe({ field: clusters, categories: ['3'], visible: false }, null), 'leiden: hid 3');
  assert.equal(catalog.get('filter.category.cell-count').describe({ field: clusters, category: '3', count: 100, seed: 0 }, null), 'leiden: kept 100 of 3');
  assert.equal(catalog.get('highlight.category').describe({ field: clusters, categories: ['3'] }, null), 'leiden: highlighted 3');
  assert.equal(catalog.get('compute.leiden').describe({ restrict_to: { field: 'leiden', categories: ['3'] } }, null), 'leiden: split 3');
  assert.equal(catalog.get('filter.category.all').describe({ field: flag, visible: false }, null), 'Hid all of outlier');
  assert.equal(catalog.get('filter.continuous.reset').describe({ field: { source: 'var', key: 'CD3E' } }, null), 'CD3E: all values');
  assert.equal(catalog.get('filter.remove').describe({ field: flag, kind: 'category' }, null), 'outlier: no filter');
  assert.equal(catalog.get('filter.enable').describe({ field: { source: 'obs', key: 'pct_mt' }, kind: 'continuous', enabled: false }, null), 'pct_mt: range off');
  assert.equal(
    catalog.get('filter.category.cell-count').describe({ field: { source: 'obs', key: 'cell_type' }, category: 'T cells', count: 1, seed: 0 }, null),
    'Kept 1 of T cells',
  );
  assert.equal(catalog.get('mapping.set').describe({ expression: 'raw', gene_names: 'column:symbol' }, null), 'Mapped 2 parts');
  assert.equal(catalog.get('mapping.set').describe({ gene_names: 'column:symbol' }, null), 'Mapped gene names');
  // How the matrices are read is said itself: "log1p" of a step that took it away would say the opposite.
  assert.equal(catalog.get('mapping.set').describe({ log1p: [{ matrix: 'X', values: 'stored' }] }, null), 'Mapped values');
  for (const [values, said] of [
    [[{ matrix: 'X', values: 'stored' }], 'X as stored'],
    [[{ matrix: 'X', values: 'automatic' }], 'X as the file says'],
    [[{ matrix: 'X', values: 'log1p' }, { matrix: 'raw', values: 'stored' }], 'log1p of X (base e), raw.X as stored'],
  ]) assert.equal(catalog.get('mapping.set').sentence({ log1p: values }, {}), `Changed the data mapping: ${said}`);
  assert.equal(catalog.get('mapping.set').sentence({ gene_names: 'column:symbol', log1p: [{ matrix: 'X', values: 'log1p', base: 2 }] }, {}), 'Changed the data mapping: gene names, log1p of X (base 2)');
});

test('a step names fields, categories, genes and pages, never a position', () => {
  for (const type of AREA_TYPES) {
    for (const [path] of parameterPaths(getActionCatalog().get(type).params)) {
      assert.doesNotMatch(path, /index|position|Idx|_id\b|Id\b/i, `${type}: ${path}`);
    }
  }
  // A field is {source, key}; a category its label; color maps by id.
  const params = getActionCatalog().get('color.category').params;
  assert.deepEqual(params.properties.field.required, ['source', 'key']);
  assert.equal(params.properties.category.type, 'string');
  assert.deepEqual(getActionCatalog().get('color.continuous.colormap').params.properties.colormap.enum, [...COLORMAP_IDS]);
});

test('choosing a field supersedes one still being read; drags are one step', () => {
  const catalog = getActionCatalog();
  assert.equal(catalog.get('color.by').supersede, true);
  const field = { source: 'obs', key: 'score' };
  assert.equal(catalog.get('filter.continuous.range').coalesce({ field, min: 0, max: 1 }),
    catalog.get('filter.continuous.range').coalesce({ field, min: 0.5, max: 0.9 }));
  assert.notEqual(catalog.get('color.category').coalesce({ field, category: 'a', color: '#000000' }),
    catalog.get('color.category').coalesce({ field, category: 'b', color: '#000000' }));
  assert.equal(catalog.get('filter.outlier').coalesce({ field, threshold: 0.5 }), catalog.get('filter.outlier').coalesce({ field, threshold: 0.2 }));
  // Per-cell arrays are accepted as the binary frames carry them.
  const push = catalog.get('field.push').params;
  assert.equal(schemaProblem(push, { key: 'k', kind: 'continuous', categories: null, n_obs: 3, cells: Uint32Array.of(0, 2), values: Float32Array.of(1, 2) }), null);
  assert.equal(schemaProblem(push, { key: 'k', kind: 'categorical', categories: ['a'], n_obs: 3, cells: null, values: [0, 0, 255] }), null);
  assert.equal(schemaProblem(push, { key: 'k', kind: 'continuous', categories: null, n_obs: 3, cells: null, values: 'x' })?.code, 'param-type');
});

test('a mapping step names only the groups it changes, and the matrices whose values it speaks of', () => {
  const current = {
    kind: 'anndata',
    embeddings: { enabled: [{ key: 'X_umap', columns: [0, 1] }], defaults: { '1d': null, '2d': { key: 'X_umap', columns: [0, 1] }, '3d': null } },
    knn: null, geneNames: 'index', expression: 'X', log1p: {}, highlyVariable: null, latent: null, vectorFields: [],
  };
  const next = { ...current, expression: 'raw', log1p: { raw: { base: null }, 'layer:counts': { base: 2 } } };
  assert.deepEqual(mappingParamsOf(current, next), { expression: 'raw' }, 'how the others are read is the file\'s to say on the dataset it is applied to');
  const words = { raw: { base: null }, 'layer:counts': { base: 2 }, X: false, 'layer:norm': null };
  const params = mappingParamsOf(current, next, words);
  assert.deepEqual(params, { expression: 'raw', log1p: [
    { matrix: 'raw', values: 'log1p' }, { matrix: 'layer:counts', values: 'log1p', base: 2 }, { matrix: 'X', values: 'stored' }, { matrix: 'layer:norm', values: 'automatic' },
  ] });
  assert.equal(schemaProblem(getActionCatalog().get('mapping.set').params, params), null);
  assert.deepEqual(mappingChangesOf(params), { expression: 'raw', log1p: words });
  assert.deepEqual(mappingParamsOf(current, current), {});
  assert.deepEqual(mappingChangesOf({ gene_names: 'column:symbol', highly_variable: null }), { geneNames: 'column:symbol', highlyVariable: null });
});

/** Twelve cells of category 0 among twenty, open in the order an identity gives. */
function sampledField() {
  const codes = Uint8Array.from({ length: 20 }, (_, i) => (i % 5 === 4 ? 1 : i < 15 ? 0 : 2));
  return { kind: 'category', key: 'cell_type', categories: ['T cells', 'B cells', 'NK'], codes };
}

function keptOriginals(filter, identity, category, codes) {
  const out = [];
  for (let i = 0; i < codes.length; i++) {
    if (codes[i] === category && (filter.bits[i >>> 3] & (1 << (i & 7))) !== 0) out.push(identity.originalAt(i));
  }
  return out.sort((a, b) => a - b);
}

test('a category keeping N cells keeps exactly the N of its open cells with the lowest rank, whatever order they are open in', () => {
  const field = sampledField();
  const inOrder = createCellIdentity({ nObs: 20 });
  const members = [...field.codes.keys()].filter(i => field.codes[i] === 0);
  assert.equal(members.length, 12);
  withCategoryCellLimit(field, 0, { count: 5, seed: 7 });
  const filter = cellSampleFilterOf(field, inOrder);
  const expected = [...members].sort((a, b) => rankOf(7, a) - rankOf(7, b)).slice(0, 5).sort((a, b) => a - b);
  assert.deepEqual(keptOriginals(filter, inOrder, 0, field.codes), expected);
  assert.deepEqual([...filter.limited], [1, 0, 0], 'only the limited category is limited');
  assert.equal(cellSampleFilterOf(field, inOrder), filter, 'made once per limits, codes and open cells');

  // Open in another order (a priority-ordered file): the same cells by original position.
  const shuffled = orderedCellIdentity({ nObs: 20 });
  const reordered = { ...sampledField(), codes: Uint8Array.from({ length: 20 }, (_, i) => field.codes[shuffled.originalAt(i)]) };
  withCategoryCellLimit(reordered, 0, { count: 5, seed: 7 });
  assert.deepEqual(keptOriginals(cellSampleFilterOf(reordered, shuffled), shuffled, 0, reordered.codes), expected);

  // A larger count keeps every cell a smaller one kept; another seed, other cells.
  withCategoryCellLimit(field, 0, { count: 8, seed: 7 });
  const larger = keptOriginals(cellSampleFilterOf(field, inOrder), inOrder, 0, field.codes);
  assert.equal(larger.length, 8);
  assert.ok(expected.every(cell => larger.includes(cell)), 'nested');
  withCategoryCellLimit(field, 0, { count: 5, seed: 8 });
  assert.notDeepEqual(keptOriginals(cellSampleFilterOf(field, inOrder), inOrder, 0, field.codes), expected);

  // At or above the category's cells: nothing is limited; 0 keeps none.
  withCategoryCellLimit(field, 0, { count: 12, seed: 7 });
  assert.equal(cellSampleFilterOf(field, inOrder), null);
  withCategoryCellLimit(field, 0, { count: 0, seed: 7 });
  assert.deepEqual(keptOriginals(cellSampleFilterOf(field, inOrder), inOrder, 0, field.codes), []);
  withCategoryCellLimit(field, 0, null);
  assert.equal(field._categoryCellLimits, undefined, 'no list is left when no limit is');
  assert.throws(() => withCategoryCellLimit(field, 3, { count: 1, seed: 0 }), { code: 'cell-limit-category' });
  assert.throws(() => withCategoryCellLimit(field, 0, { count: -1, seed: 0 }), { code: 'cell-limit-count' });
});

/** A state with the filter methods over one categorical and one continuous field (as the filter tests build it). */
function filterState() {
  const cluster = { ...sampledField(), _categoryVisible: visibleOf([true, true, true]), _categoryFilterEnabled: true };
  const score = { kind: 'continuous', key: 'score', values: Float32Array.from({ length: 20 }, (_, i) => i) };
  const state = Object.assign(Object.create(DataStateFilterMethods.prototype), {
    pointCount: 20,
    cellIdentity: createCellIdentity({ nObs: 20 }),
    obsData: { fields: [cluster, score] },
    varData: { fields: [] },
    activeFieldSource: 'obs',
    activeFieldIndex: 0,
    activeVarFieldIndex: -1,
    categoryTransparency: new Uint8Array(20).fill(1),
    cellVisibilityMask: new Uint8Array(20).fill(1),
    colorsArray: new Uint8Array(80).fill(255),
    events: [],
    ensureCategoryMetadata() {},
    ensureContinuousMetadata(field) {
      return { stats: field._continuousStats, filter: field._continuousFilter };
    },
    getActiveField() { return this.obsData.fields[this.activeFieldIndex]; },
    getFields() { return this.obsData.fields; },
    getVarFields() { return this.varData.fields; },
    async ensureFieldLoaded() {},
    _reapplyCategoryColorsNoRecompute() {},
    _updateActiveCategoryCounts: () => false,
    _pushTransparencyToViewer() {},
    _pushCentroidsToViewer() {},
    _syncActiveContext() {},
    updateFilterSummary() {},
    _notifyVisibilityChange() {},
    emit(name, detail) { this.events.push([name, detail]); },
  });
  for (const key of Object.getOwnPropertyNames(FieldSummaryMethods.prototype)) {
    if (key !== 'constructor') state[key] = FieldSummaryMethods.prototype[key];
  }
  return { state, cluster };
}

test('the visibility pass shows N cells of a limited category and every cell of the others; Active filters says so', () => {
  const { state, cluster } = filterState();
  state.setCategoryCellLimit(cluster, 0, { count: 3, seed: 0 });
  const shown = [...state.categoryTransparency.keys()].filter(i => state.categoryTransparency[i] === 1);
  const shownOf = code => shown.filter(i => cluster.codes[i] === code).length;
  assert.equal(shownOf(0), 3);
  assert.equal(shownOf(1), 4);
  assert.equal(shownOf(2), 4);
  assert.equal(state.filteredCount.shown, 11);
  assert.deepEqual(collectViewFilters(state).map(filter => filter.text), ['cell_type: keeping 3 of T cells']);
  // With a category hidden too, both apply; turned off, neither does.
  state.setVisibilityForCategory(cluster, 1, false);
  assert.equal(state.filteredCount.shown, 7);
  assert.deepEqual(collectViewFilters(state).map(filter => filter.text), ['cell_type: hiding B cells; keeping 3 of T cells']);
  state.toggleFilterEnabled('obs-category-0', false);
  assert.equal(state.filteredCount.shown, 20);
  state.toggleFilterEnabled('obs-category-0', true);
  assert.equal(state.filteredCount.shown, 7);
  // The counts read the same cells: 3 of the 12 T cells shown.
  const counts = state.computeCategoryCountsForField(cluster);
  assert.equal(counts.visible[0], 3);
  assert.equal(counts.available[0], 12);
  // Removing the field's category filter shows every cell and drops the limit.
  state.removeFilter('obs-category-0');
  assert.equal(state.filteredCount.shown, 20);
  assert.equal(categoryCellLimitAt(cluster, 0), null);
  // Show all and hide all drop every limit too.
  state.setCategoryCellLimit(cluster, 2, { count: 1, seed: 0 });
  assert.equal(state.filteredCount.shown, 17);
  cluster._categoryCounts = { available: [12, 4, 4] };
  state.showAllCategories(cluster, { onlyAvailable: true });
  assert.equal(state.filteredCount.shown, 20);
  assert.equal(cluster._categoryCellLimits, undefined);
});

test('the field actions resolve names, refuse with a sentence, and change only what they name', async t => {
  const { state, cluster } = filterState();
  const remove = installFieldActions({ state });
  t.after(remove);
  const actions = getActions();
  const field = { source: 'obs', key: 'cell_type' };

  // Each filter's outcome says how many cells the view shows after it, and how many it hid.
  assert.deepEqual((await actions.dispatch('filter.category.visibility', { field, categories: ['B cells', 'NK'], visible: false })).outcome, { categories: 2, shown: 12, hid: 8 });
  assert.deepEqual([...cluster._categoryVisible], [1, 0, 0]);
  await assert.rejects(
    actions.dispatch('filter.category.visibility', { field, categories: ['Monocytes'], visible: false }),
    naming('no-such-category', 'Monocytes', 'cell_type', 'T cells', 'B cells', 'NK'),
  );
  await assert.rejects(
    actions.dispatch('filter.category.visibility', { field: { source: 'obs', key: 'leiden' }, categories: ['1'], visible: false }),
    naming('no-such-field', 'leiden', 'cell_type', 'score'),
  );
  await assert.rejects(
    actions.dispatch('filter.category.visibility', { field: { source: 'obs', key: 'score' }, categories: ['1'], visible: false }),
    { code: 'field-not-categorical' },
  );
  const { outcome } = await actions.dispatch('filter.category.cell-count', { field, category: 'T cells', count: 4, seed: 9 });
  assert.deepEqual(outcome, { count: 4, shown: 4, hid: 8 });
  assert.deepEqual(categoryCellLimitAt(cluster, 0), { category: 0, count: 4, seed: 9 });
  // The seed is the default's when not given, and the same limit again changes nothing.
  assert.deepEqual((await actions.dispatch('filter.category.cell-count', { field, category: 'T cells', count: 4, seed: 9 })).outcome, null);
  await actions.dispatch('filter.category.cell-count', { field, category: 'T cells', count: 2 });
  assert.deepEqual(categoryCellLimitAt(cluster, 0), { category: 0, count: 2, seed: 0 });
  await actions.dispatch('filter.category.cell-count', { field, category: 'T cells', count: null });
  assert.equal(categoryCellLimitAt(cluster, 0), null);
  await actions.dispatch('filter.category.missing', { field, visible: false });
  assert.equal(cluster._missingVisible, false);

  // A filter turned off or removed by the field's name and the filter's kind.
  assert.deepEqual((await actions.dispatch('filter.enable', { field, kind: 'category', enabled: false })).outcome, { enabled: false, shown: 20 });
  assert.equal(cluster._categoryFilterEnabled, false);
  await assert.rejects(actions.dispatch('filter.remove', { field, kind: 'outlier' }), naming('no-such-filter', 'cell_type', 'category'));
  assert.deepEqual((await actions.dispatch('filter.remove', { field, kind: 'category' })).outcome, { shown: 20 });
  assert.deepEqual([...cluster._categoryVisible], [1, 1, 1]);
  assert.equal(cluster._missingVisible, true);

  // Hiding categories hides no cell without one: the outcome says how many of the cells shown those are.
  cluster.codes = Uint8Array.from(cluster.codes, (code, cell) => (cell < 3 ? missingCategoryCode(cluster.codes) : code));
  const left = (await actions.dispatch('filter.category.visibility', { field, categories: ['B cells', 'NK'], visible: false })).outcome;
  assert.equal(left.shown_without_category, 3);
  assert.equal(left.shown, 3 + [...cluster.codes].filter(code => code === 0).length);
  const { shown, ...hidden } = (await actions.dispatch('filter.category.missing', { field, visible: false })).outcome;
  assert.equal(shown, left.shown - 3);
  assert.deepEqual(hidden, { visible: false, hid: 3 });
  // Cells another filter hid already are not counted as hidden by this one; showing hides none.
  const ofNone = (await actions.dispatch('filter.category.visibility', { field, categories: ['T cells'], visible: false })).outcome;
  assert.deepEqual([ofNone.shown, ofNone.hid], [0, shown]);
  assert.equal(Object.hasOwn((await actions.dispatch('filter.category.visibility', { field, categories: ['T cells'], visible: true })).outcome, 'hid'), false);
});

test('a column of an obsm element is read as a field and never edited, nor a field community annotation votes on: a rename, a delete and a category edit are refused, and nothing changes', async t => {
  const { state } = filterState();
  const pc = { kind: 'continuous', key: 'X_pca[3]', obsm: { key: 'X_pca', column: 3 }, values: new Float32Array(20) };
  const fate = { ...sampledField(), key: 'fates[Beta]', obsm: { key: 'fates', column: 'Beta' }, _categoryVisible: visibleOf([true, true, true]) };
  state.obsData.fields.push(pc, fate);
  const calls = [];
  for (const method of ['renameField', 'revertFieldRename', 'deleteField', 'renameCategory', 'mergeCategoriesToNewField', 'deleteCategoryToUnassigned']) {
    state[method] = (...args) => { calls.push(method); return { newKey: 'x' }; };
  }
  // Community annotation votes on cell_type (the field selector's `fieldLock`).
  const fieldLock = (source, field) => (field.key === 'cell_type' ? '"cell_type" cannot be edited while community annotation voting is enabled for it.' : null);
  const remove = installFieldActions({ state, fieldLock });
  t.after(remove);
  const actions = getActions();
  const array = { source: 'obs', key: 'X_pca[3]' };
  const frame = { source: 'obs', key: 'fates[Beta]' };
  const voted = { source: 'obs', key: 'cell_type' };
  for (const [type, params, code] of [
    ['field.rename', { field: array, name: 'PC4' }, 'field-obsm-column'],
    ['field.delete', { field: array }, 'field-obsm-column'],
    ['field.revert-name', { field: array }, 'field-obsm-column'],
    ['field.rename', { field: frame, name: 'beta fate' }, 'field-obsm-column'],
    ['category.rename', { field: frame, category: 'T cells', name: 'T' }, 'field-obsm-column'],
    ['category.merge', { field: frame, category: 'T cells', into: 'NK' }, 'field-obsm-column'],
    ['category.delete', { field: frame, category: 'T cells' }, 'field-obsm-column'],
    ['field.rename', { field: voted, name: 'cluster' }, 'field-voting-enabled'],
    ['field.delete', { field: voted }, 'field-voting-enabled'],
    ['category.rename', { field: voted, category: 'T cells', name: 'T' }, 'field-voting-enabled'],
    ['category.merge', { field: voted, category: 'T cells', into: 'NK' }, 'field-voting-enabled'],
    ['category.delete', { field: voted, category: 'T cells' }, 'field-voting-enabled'],
  ]) {
    await assert.rejects(actions.dispatch(type, params), { code }, `${type} of ${params.field.key}`);
  }
  assert.deepEqual(calls, [], 'nothing was asked of the state');
  // A name no field has: the columns of obsm are said once by their element.
  await assert.rejects(
    actions.dispatch('field.delete', { field: { source: 'obs', key: 'nope' } }),
    naming('no-such-field', 'nope', 'cell_type', 'score', 'X_pca', 'fates'),
  );
  assert.deepEqual(state.obsData.fields.map(field => field.key), ['cell_type', 'score', 'X_pca[3]', 'fates[Beta]']);
});

test('the consensus column is a step that names the outcome of each category: its codes derived from its column, by name', async t => {
  // A locally renamed column and category: the step names them as shown, the column keeps the dataset's names.
  const source = {
    kind: 'category', key: 'Cell type', _originalKey: 'cell_type',
    categories: ['T', 'B', 'NK'], _originalCategories: ['T', 'B', 'nk'],
    codes: Uint8Array.from([0, 1, 255, 2]), loaded: true,
  };
  const upserts = [];
  const state = {
    pointCount: 4,
    cellIdentity: createCellIdentity({ nObs: 4 }),
    getFields: () => [source],
    getVarFields: () => [],
    ensureFieldLoaded: async () => {},
    upsertUserDefinedCategoricalField(options) {
      upserts.push(options);
      return { fieldIndex: 1, key: options.key, updatedInPlace: upserts.length > 1 };
    },
  };
  const remove = installFieldActions({ state });
  t.after(remove);
  const actions = getActions();
  const params = {
    key: 'community_cell_type',
    field: { source: 'obs', key: 'Cell type' },
    mapping: [
      { category: 'T', status: 'consensus', label: 'T cell', voters: 3 },
      { category: 'B', status: 'disputed', label: null, voters: 2 },
    ],
    settings: { minAnnotators: 2, threshold: 0.5 },
    provenance: { repository: 'lab/annotations', branch: 'main', commit: null, pulledAt: '2026-11-05T10:00:00.000Z' },
  };
  const first = await actions.dispatch('field.consensus', params);
  assert.deepEqual(first.outcome, { name: 'community_cell_type', of: 'Cell type', replaced: false });
  // NK is left out of the mapping: pending, as is the cell with no category.
  assert.deepEqual(upserts[0].categories, ['T cell', 'Disputed', 'Pending']);
  assert.deepEqual([...upserts[0].codes], [0, 1, 2, 2]);
  assert.deepEqual(upserts[0].meta, {
    _sourceField: { kind: 'community-annotation', sourceKey: 'cell_type', sourceIndex: 0 },
    _operation: {
      type: 'community-consensus',
      fieldKey: 'cell_type',
      outcomes: [
        { category: 'T', status: 'consensus', label: 'T cell' },
        { category: 'B', status: 'disputed', label: null },
        { category: 'nk', status: 'pending', label: null },
      ],
      settings: { minAnnotators: 2, threshold: 0.5 },
      provenance: params.provenance,
    },
  });
  assert.equal((await actions.dispatch('field.consensus', params)).outcome.replaced, true);
  // Named, never placed: a category the column does not have is refused with the names it has.
  const missing = await actions.dispatch('field.consensus', { ...params, mapping: [{ category: 'Mono', status: 'pending', label: null, voters: 0 }] })
    .then(() => null, error => error);
  assert.ok(missing instanceof ActionRefused);
  assert.match(missing.message, /Mono/);
  await assert.rejects(
    actions.dispatch('field.consensus', { ...params, field: { source: 'obs', key: 'leiden' } }),
    { code: 'no-such-field' },
  );
  await assert.rejects(
    actions.dispatch('field.consensus', { ...params, mapping: [{ category: 'T', status: 'pending', label: 'T cell', voters: 1 }] }),
    { code: 'consensus-label-without-consensus' },
  );
  await assert.rejects(
    actions.dispatch('field.consensus', { ...params, mapping: [params.mapping[0], params.mapping[0]] }),
    { code: 'consensus-outcome-twice' },
  );
  assert.equal(upserts.length, 2, 'a refused build changes nothing');
  const definition = getActionCatalog().get('field.consensus');
  assert.equal(definition.version, 2);
  assert.equal(definition.describe(params, null), 'Built the consensus');
  assert.equal(definition.code(params), 'consensus_column("community_cell_type", of="Cell type", mapping={"T": "T cell", "B": "disputed"})');
});

test('grouping categories is one step making a new field of groups; a category no group lists keeps its name or joins rest', async t => {
  const source = {
    kind: 'category', key: 'clusters', categories: ['Ductal', 'Ngn3 low EP', 'Alpha', 'Beta', 'Delta'],
    codes: Uint8Array.from([0, 1, 2, 3, 4, 255, 2]), loaded: true,
  };
  const grouped = [];
  const fields = [source, { kind: 'category', key: 'clusters (grouped)', categories: ['x'], codes: new Uint8Array(7), loaded: true }];
  const state = {
    pointCount: 7,
    getFields: () => fields,
    getVarFields: () => [],
    ensureFieldLoaded: async () => {},
    groupCategoriesToNewField(fieldIndex, options) {
      grouped.push({ fieldIndex, options });
      return { newFieldIndex: 2, newKey: options.newKey, categories: options.groups.length + 1, cells: { Progenitor: 2, Endocrine: 3, Delta: 1 } };
    },
  };
  const remove = installFieldActions({ state });
  t.after(remove);
  const actions = getActions();
  const field = { source: 'obs', key: 'clusters' };
  const lineage = [{ label: 'Progenitor', categories: ['Ductal', 'Ngn3 low EP'] }, { label: 'Endocrine', categories: ['Alpha', 'Beta'] }];
  const { outcome } = await actions.dispatch('field.group', { field, groups: lineage });
  // The default name is free beside the fields there are; Delta, listed by no group, keeps its name.
  assert.deepEqual(outcome, { name: 'clusters (grouped) 2', categories: 3, kept: 1, cells: { Progenitor: 2, Endocrine: 3, Delta: 1 } });
  assert.deepEqual(grouped[0], {
    fieldIndex: 0,
    options: { groups: [{ label: 'Progenitor', members: [0, 1] }, { label: 'Endocrine', members: [2, 3] }], restLabel: null, newKey: 'clusters (grouped) 2' },
  });
  await actions.dispatch('field.group', { field, groups: lineage, rest: 'Other', name: 'lineage' });
  assert.deepEqual(grouped[1].options.restLabel, 'Other');
  assert.equal(grouped[1].options.newKey, 'lineage');
  const refused = async (params, code) => {
    await assert.rejects(actions.dispatch('field.group', { field, ...params }), { name: 'ActionRefused', code });
  };
  await refused({ groups: [{ label: 'A', categories: ['Ductal'] }, { label: 'B', categories: ['Ductal'] }] }, 'category-in-two-groups');
  await refused({ groups: [{ label: 'A', categories: ['Ductal'] }, { label: 'A', categories: ['Beta'] }] }, 'category-group-label-twice');
  await refused({ groups: [{ label: 'Delta', categories: ['Alpha'] }] }, 'category-group-label-taken');
  await refused({ groups: [{ label: ' A', categories: ['Alpha'] }] }, 'category-label-form');
  await refused({ groups: [{ label: 'A', categories: ['Acinar'] }] }, 'no-such-category');
  await refused({ groups: lineage, name: 'clusters' }, 'field-name-taken');
  assert.equal(grouped.length, 2, 'a refused grouping changes nothing');
  // Joining a group's own label is a grouping too: every other category into Endocrine.
  await actions.dispatch('field.group', { field, groups: lineage, rest: 'Endocrine', name: 'two' });
  assert.equal(grouped[2].options.restLabel, 'Endocrine');
  const definition = getActionCatalog().get('field.group');
  // The field grouped; its groups and the new field's name are in the step's parameters and code.
  assert.equal(definition.describe({ field, groups: lineage, rest: null }, { name: 'lineage' }), 'Grouped clusters');
  assert.equal(definition.code({ field, groups: lineage, rest: null, name: 'lineage' }),
    'group_categories("clusters", {"Progenitor": ["Ductal", "Ngn3 low EP"], "Endocrine": ["Alpha", "Beta"]}, name="lineage")');
});

test('facts about categories are new columns of the cells, one value a category; what no category of the column is, or has no value, is told', async t => {
  const donors = { kind: 'category', key: 'donor_id', categories: ['D1', 'D2', 'D3'], codes: Uint8Array.from([0, 1, 2, 255]), loaded: true };
  const stage = { kind: 'category', key: 'stage', categories: ['82-year-old stage', '9-year-old stage', 'adult stage'], codes: Uint8Array.from([0, 1, 2, 0]), loaded: true };
  const earlier = { kind: 'continuous', key: 'age', values: new Float32Array(4), _isUserDefined: true, _operation: { type: 'table-column' } };
  const fields = [donors, stage, earlier];
  const made = [];
  const state = {
    pointCount: 4, getFields: () => fields, getVarFields: () => [], ensureFieldLoaded: async () => {},
    tableToNewFields: (fieldIndex, table) => {
      made.push({ fieldIndex, ...table });
      return table.columns.map(({ name, kind, values }) => (kind === 'continuous' ? { key: name, kind } : { key: name, kind: 'category', ...labelsOfCells(fields[fieldIndex].codes, values) }));
    },
  };
  t.after(installFieldActions({ state }));
  const actions = getActions();
  const field = { source: 'obs', key: 'donor_id' };
  const columns = [{ name: 'age', kind: 'continuous' }, { name: 'sex', kind: 'categorical' }, { name: 'note', kind: 'categorical' }];
  // A column an earlier table made is made again under its name; one with no value for any category is not made.
  const { outcome } = await actions.dispatch('field.from-table', {
    field, columns, from: 'patients.csv, Patient',
    rows: [{ category: 'D1', values: [63.5, 'F', null] }, { category: 'D9', values: [40, 'M', 'x'] }, { category: 'D2', values: [null, 'M', null] }],
  });
  assert.deepEqual(outcome, { columns: [{ name: 'age', categories: 1 }, { name: 'sex', categories: 2, cells: { F: 1, M: 1 } }, { name: 'note', categories: 0 }], without: ['D3'], unknown: ['D9'] });
  assert.deepEqual(made.pop(), {
    fieldIndex: 0, from: 'patients.csv, Patient',
    columns: [{ name: 'age', kind: 'continuous', values: [63.5, null, null] }, { name: 'sex', kind: 'categorical', values: ['F', 'M', null] }],
  });
  // Read from the labels, a row for what they do not say.
  const labels = { field: { source: 'obs', key: 'stage' }, columns: [{ name: 'years', kind: 'continuous', labels: '#-year-old stage' }] };
  assert.deepEqual((await actions.dispatch('field.from-table', labels)).outcome, { columns: [{ name: 'years', categories: 2 }], without: ['adult stage'], unknown: [] });
  assert.deepEqual(made.pop().columns[0].values, [82, 9, null]);
  await actions.dispatch('field.from-table', { ...labels, rows: [{ category: 'adult stage', values: [40] }] });
  assert.deepEqual(made.pop().columns[0].values, [82, 9, 40]);
  // Steps shared without values hold no table: what the labels say is made again, what the table said is not.
  await actions.dispatch('field.from-table', { ...labels, rows: null });
  assert.deepEqual(made.pop().columns[0].values, [82, 9, null]);
  const refused = (params, code) => assert.rejects(actions.dispatch('field.from-table', { field, columns: [{ name: 'dose', kind: 'continuous' }], ...params }), { name: 'ActionRefused', code });
  await refused({ rows: null }, 'facts-left-out');
  await refused({ rows: [] }, 'facts-no-values');
  await refused({ rows: [{ category: 'D8', values: [1] }] }, 'facts-no-values');
  await refused({ rows: [{ category: 'D1', values: [1, 2] }] }, 'facts-row-values');
  await refused({ rows: [{ category: 'D1', values: [1] }, { category: 'D1', values: [2] }] }, 'facts-category-twice');
  await refused({ rows: [{ category: 'D1', values: ['high'] }] }, 'facts-value-kind');
  await refused({ rows: [{ category: 'D1', values: [457123451] }] }, 'facts-value-long');
  await refused({ rows: [{ category: 'D1', values: [1] }], columns: [{ name: 'sex', kind: 'categorical' }] }, 'facts-value-kind');
  await refused({ rows: [{ category: 'D1', values: [' F'] }], columns: [{ name: 'sex', kind: 'categorical' }] }, 'category-label-form');
  await refused({ rows: [{ category: 'D1', values: [1, 2] }], columns: [{ name: 'dose', kind: 'continuous' }, { name: 'dose', kind: 'continuous' }] }, 'facts-column-twice');
  // A column of the file is never replaced, nor one of another kind.
  await refused({ rows: [{ category: 'D1', values: [1] }], columns: [{ name: 'stage', kind: 'continuous' }] }, 'field-name-taken');
  await refused({ rows: [{ category: 'D1', values: ['old'] }], columns: [{ name: 'age', kind: 'categorical' }] }, 'field-name-taken');
  assert.deepEqual(made, [], 'a refused table changes nothing');
});

test('cutting numbers makes one new field of ranges, at the values given or into parts of as many cells, and says how many cells each holds', async t => {
  const made = [];
  // A float32 column: 0.1 is held as a little more than 0.1, and lies at the cut 0.1 all the same.
  const score = { kind: 'continuous', key: 'score', values: Float32Array.from([0, 0.1, 0.2, 5, NaN, 10, 7, 0]), loaded: true };
  const flat = { kind: 'continuous', key: 'flat', values: new Float32Array(8).fill(3), loaded: true };
  const fields = [score, { kind: 'category', key: 'score (cut)', categories: ['x'], codes: new Uint8Array(8), loaded: true }, flat];
  const gene = { kind: 'continuous', key: 'CD3E', values: Float32Array.from([0, 0, 0, 0, 0, 2, 4, 0]), loaded: true };
  const state = {
    pointCount: 8,
    getFields: () => fields,
    getVarFields: () => [gene],
    ensureFieldLoaded: async () => {},
    ensureVarFieldLoaded: async () => {},
    openFeatures: async () => {},
    cutToNewField(source, index, options) { made.push({ source, index, ...options, codes: [...options.codes] }); return 3; },
  };
  t.after(installFieldActions({ state }));
  const cut = async (params, field = { source: 'obs', key: 'score' }) => (await getActions().dispatch('field.cut', { field, ...params })).outcome;

  // A value at a cut lies in the lower range; a missing one in none. The default name is free beside the fields there are.
  assert.deepEqual(await cut({ edges: [0.1, 5] }), { name: 'score (cut) 2', cells: [3, 2, 2], without: 1 });
  assert.deepEqual(made[0], {
    source: 'obs', index: 0, edges: [0.1, 5], categories: ['≤ 0.1', '> 0.1 to 5', '> 5'], codes: [0, 0, 1, 1, 255, 2, 2, 0], newKey: 'score (cut) 2',
  });
  assert.deepEqual(await cut({ edges: [0], labels: ['silent', 'expressed'], name: 'CD3E status' }, { source: 'var', key: 'CD3E' }),
    { name: 'CD3E status', cells: [6, 2], without: 0 });
  assert.deepEqual([made[1].source, made[1].categories, made[1].codes], ['var', ['silent', 'expressed'], [0, 0, 0, 0, 0, 1, 1, 0]]);
  // Quantiles of 0, 0, 0.1, 0.2, 5, 7, 10 by the linear rule: halves at the median.
  assert.deepEqual((await cut({ parts: 2 })).cells, [4, 3]);
  // Six of eight cells hold 0, so the quartiles are 0, 0 and 0.5: no cell lies between them, and two ranges are left.
  const { edges, cells } = await cut({ parts: 4 }, { source: 'var', key: 'CD3E' });
  assert.deepEqual([edges, cells], [[0], [6, 2]]);
  // For an agent under names and summaries only, a part left unnamed would be named by the cells' values at its ends.
  const summaries = { origin: 'agent', agent: 'Claude', summariesOnly: true };
  await assert.rejects(getActions().dispatch('field.cut', { field: { source: 'obs', key: 'score' }, parts: 2 }, summaries), { name: 'ActionRefused', code: 'cut-labels' });
  await getActions().dispatch('field.cut', { field: { source: 'obs', key: 'score' }, parts: 2, labels: ['low', 'high'] }, summaries);
  assert.deepEqual(made.at(-1).categories, ['low', 'high']);
  // Two cuts that six figures write alike are written until they differ.
  await cut({ edges: [1.0000001, 1.0000002] });
  assert.deepEqual(made.at(-1).categories, ['≤ 1.0000001', '> 1.0000001 to 1.0000002', '> 1.0000002']);

  const before = made.length;
  for (const [params, code, field] of [
    [{}, 'cut-edges-or-parts'],
    [{ edges: [1], parts: 2 }, 'cut-edges-or-parts'],
    [{ edges: [5, 1] }, 'cut-edges-order'],
    [{ edges: [1, 1] }, 'cut-edges-order'],
    [{ edges: [1], labels: ['low', 'medium', 'high'] }, 'cut-labels'],
    [{ edges: [1], labels: ['low', 'low'] }, 'cut-labels'],
    [{ edges: [1], labels: ['low', ' high'] }, 'category-label-form'],
    [{ parts: 4 }, 'cut-one-range', { source: 'obs', key: 'flat' }],
    [{ edges: [1], name: 'flat' }, 'field-name-taken'],
  ]) await assert.rejects(cut(params, field), { name: 'ActionRefused', code }, JSON.stringify(params));
  assert.equal(made.length, before, 'a refused cut changes nothing');

  const definition = getActionCatalog().get('field.cut');
  const params = { field: { source: 'var', key: 'CD3E' }, edges: [0], labels: ['silent', 'expressed'] };
  assert.equal(definition.code(params), 'cut_field(gene="CD3E", edges=[0], labels=["silent", "expressed"])');
  assert.equal(sentenceOf(definition, params, { name: 'CD3E status' }), 'Cut gene CD3E at 0 as CD3E status');
});

test('combining columns makes one new field of what cells have in all of them, listed as the columns list theirs; a cell without one of them has none', async t => {
  const type = { kind: 'category', key: 'cell_type', categories: ['T', 'B', 'NK'], _originalCategories: ['T cells', 'B', 'NK'], _categoryOrder: [1, 0, 2], codes: Uint8Array.from([0, 0, 1, 1, 2, 255, 0]), loaded: true };
  const arm = { kind: 'category', key: 'arm', categories: ['ctrl', 'stim'], codes: Uint8Array.from([1, 0, 0, 1, 255, 0, 1]), loaded: true };
  const none = { kind: 'category', key: 'none', categories: ['x'], codes: new Uint8Array(7).fill(255), loaded: true };
  // Two ways to the same words are two categories.
  const left = { kind: 'category', key: 'left', categories: ['a · b', 'a'], codes: Uint8Array.from([0, 1, 0, 1, 0, 1, 0]), loaded: true };
  const right = { kind: 'category', key: 'right', categories: ['c', 'b · c'], codes: Uint8Array.from([0, 1, 0, 1, 0, 1, 0]), loaded: true };
  const fields = [type, arm, none, left, right, { kind: 'continuous', key: 'score', values: new Float32Array(7), loaded: true }];
  const made = [];
  const state = {
    pointCount: 7, getFields: () => fields, getVarFields: () => [], ensureFieldLoaded: async () => {},
    combineToNewField: (indices, options) => made.push({ indices, ...options, codes: [...options.codes] }),
  };
  t.after(installFieldActions({ state }));
  const combine = async (keys, more = {}) => (await getActions().dispatch('field.combine', { fields: keys.map(key => ({ source: 'obs', key })), ...more })).outcome;

  assert.deepEqual(await combine(['cell_type', 'arm']), { name: 'cell_type · arm', categories: 4, cells: { 'B · ctrl': 1, 'B · stim': 1, 'T · ctrl': 1, 'T · stim': 2 }, without: 2 });
  assert.deepEqual(made.pop(), {
    indices: [0, 1], newKey: 'cell_type · arm',
    categories: ['B · ctrl', 'B · stim', 'T · ctrl', 'T · stim'], codes: [3, 2, 0, 1, 255, 255, 3],
    // The names the file has: a rename of a category does not lose its cells opened later.
    parts: [['B', 'ctrl'], ['B', 'stim'], ['T cells', 'ctrl'], ['T cells', 'stim']],
  });
  assert.deepEqual(await combine(['left', 'right', 'arm'], { name: 'three' }), {
    name: 'three', categories: 4, cells: { 'a · b · c · ctrl': 1, 'a · b · c · stim': 2, 'a · b · c · ctrl (2)': 2, 'a · b · c · stim (2)': 1 }, without: 1,
  });
  assert.deepEqual(made.pop().categories, ['a · b · c · ctrl', 'a · b · c · stim', 'a · b · c · ctrl (2)', 'a · b · c · stim (2)']);
  for (const [keys, code, more] of [
    [['arm', 'arm'], 'combine-field-twice'], [['arm', 'none'], 'combine-no-cells'], [['arm', 'cell_type'], 'field-name-taken', { name: 'score' }],
  ]) await assert.rejects(combine(keys, more), { name: 'ActionRefused', code });
  assert.deepEqual(made, [], 'a refused combination changes nothing');
  const definition = getActionCatalog().get('field.combine');
  const params = { fields: [{ source: 'obs', key: 'cell_type' }, { source: 'obs', key: 'arm' }] };
  assert.equal(definition.code(params), 'combine_fields("cell_type", "arm")');
  assert.equal(sentenceOf(definition, params, { name: 'both' }), 'Combined cell_type and arm as both');
});

test('ordering the categories: by a rule the page works out, or the ones named first and the others after them as they stood', async t => {
  const source = { kind: 'category', key: 'clusters', categories: ['c10', 'c2', 'c1', 'c3'], _categoryOrder: null, codes: Uint8Array.from([0, 1, 1, 2, 3, 3, 3]), loaded: true };
  const state = {
    pointCount: 7,
    getFields: () => [source],
    getVarFields: () => [],
    ensureFieldLoaded: async () => {},
    computeCategoryCountsForField: () => ({ total: [1, 2, 1, 3] }),
    setCategoryOrder(from, index, order) {
      assert.deepEqual([from, index], ['obs', 0]);
      source._categoryOrder = order;
      return true;
    },
  };
  t.after(installFieldActions({ state }));
  const field = { source: 'obs', key: 'clusters' };
  const listed = async order => {
    assert.deepEqual((await getActions().dispatch('category.order', { field, order })).outcome, { categories: 4 });
    return source._categoryOrder?.map(index => source.categories[index]) ?? null;
  };
  assert.deepEqual(await listed('name'), ['c1', 'c2', 'c3', 'c10']);
  assert.deepEqual(await listed(['c3']), ['c3', 'c1', 'c2', 'c10']);
  assert.deepEqual(await listed('cells'), ['c3', 'c2', 'c10', 'c1'], 'categories of as many cells stay as the field has them');
  assert.equal(await listed('default'), null);
  await assert.rejects(getActions().dispatch('category.order', { field, order: ['c9'] }), { name: 'ActionRefused', code: 'no-such-category' });
  assert.equal(source._categoryOrder, null, 'a refused order changes nothing');
  const definition = getActionCatalog().get('category.order');
  assert.deepEqual([['c3', 'c1'], 'name'].map(order => [definition.sentence({ field, order }), definition.code({ field, order })]), [
    ['Listed the categories of clusters in an order set by hand', 'order_categories("clusters", ["c3", "c1"])'],
    ['Listed the categories of clusters by name', 'order_categories("clusters", "name")'],
  ]);
});

test('the grouping of categories: codes by group, the others kept or joined, each new category colored as its first and shown while any was', () => {
  const categories = ['Ductal', 'Ngn3 low EP', 'Alpha', 'Beta', 'Delta'];
  const groups = [{ label: 'Endocrine', members: [3, 2] }, { label: 'Progenitor', members: [0, 1] }];
  const kept = buildGroupCategoriesTransform(categories, groups, null);
  assert.deepEqual(kept.categories, ['Endocrine', 'Progenitor', 'Delta']);
  assert.deepEqual([...kept.mapping], [1, 1, 0, 0, 2]);
  assert.deepEqual([...kept.firstOf], [3, 0, 4]);
  const codes = applyCategoryIndexMapping(Uint8Array.from([0, 1, 2, 3, 4, 255]), kept.mapping, kept.categories.length);
  assert.deepEqual([...codes], [1, 1, 0, 0, 2, 255]);
  const rest = buildGroupCategoriesTransform(categories, [{ label: 'Endocrine', members: [2, 3] }], 'Other');
  assert.deepEqual(rest.categories, ['Endocrine', 'Other']);
  assert.deepEqual([...rest.mapping], [1, 1, 0, 0, 1]);
  const intoGroup = buildGroupCategoriesTransform(categories, [{ label: 'Endocrine', members: [2, 3] }], 'Endocrine');
  assert.deepEqual(intoGroup.categories, ['Endocrine']);
  assert.deepEqual(intoGroup.membersOf, [[2, 3, 0, 1, 4]]);
  assert.throws(() => buildGroupCategoriesTransform(categories, [{ label: 'A', members: [0] }, { label: 'B', members: [0] }], null), { code: 'category-in-two-groups' });
  assert.throws(() => buildGroupCategoriesTransform(categories, [{ label: 'Delta', members: [0] }], null), { code: 'category-kept-label-taken' });
  // Colors (each told apart from the others): Endocrine as Beta (its first), Progenitor
  // as Ductal, Delta its own; shown while any of its categories was.
  const colors = Uint8Array.of(230, 25, 75, 60, 180, 75, 255, 225, 25, 0, 130, 200, 245, 130, 48);
  const visible = Uint8Array.from([0, 1, 0, 0, 1]);
  const carried = carryCategoryStateThroughGroup(kept, { colors, visible, palette: 'default' });
  assert.deepEqual([...carried.colors], [0, 130, 200, 230, 25, 75, 245, 130, 48]);
  assert.deepEqual([...carried.visible], [0, 1, 1]);
});

test('the open cells as the cells domain names them: the subsample asked for, never a step of its growth', () => {
  assert.equal(openCellsValueOf({ nObs: 100, kept: null, spec: null }), null);
  const spec = Object.freeze({ method: 'uniform', nObs: 100, k: 20, seed: 3 });
  assert.deepEqual(openCellsValueOf({ nObs: 100, kept: Uint32Array.of(1, 2), spec }), { method: 'uniform', k: 20, seed: 3 });
  // Growing toward 40 cells: the share it grows to; toward every cell: every cell.
  assert.deepEqual(openCellsValueOf({ nObs: 100, kept: Uint32Array.of(1), spec, chunks: { target: 40 } }).k, 40);
  assert.equal(openCellsValueOf({ nObs: 100, kept: Uint32Array.of(1), spec, chunks: { target: 100 } }), null);
  assert.deepEqual(requestOfOpenCellsValue({ method: 'blocks', k: 20, seed: 0, blockSize: 64 }),
    { mode: 'subsample', method: 'blocks', k: 20, seed: 0, blockSize: 64, strict: true });
});

// A rename to "Alpha\nnewline" (an agent's call; the legend's box trims and is one line) would be drawn
// by the legend on two lines and could not be keyed by the community annotation. One rule for a
// category label given now, in every action that takes one: rename, merge, group, Create categorical.
test('a category label given now is one line with no space at its ends, in every action that takes one', async t => {
  const source = {
    kind: 'category', key: 'clusters', categories: ['Ductal', 'Alpha', 'Beta'],
    codes: Uint8Array.from([0, 1, 2, 1]), loaded: true,
  };
  const fields = [source];
  const changed = [];
  const state = {
    pointCount: 4,
    getFields: () => fields,
    getVarFields: () => [],
    ensureFieldLoaded: async () => {},
    renameCategory: (...args) => changed.push(['rename', ...args]),
    mergeCategoriesToNewField: (...args) => { changed.push(['merge', ...args]); return { newKey: 'clusters', mergedCategoryLabel: 'x', updatedInPlace: false, cells: 3 }; },
    groupCategoriesToNewField: (...args) => { changed.push(['group', ...args]); return { newFieldIndex: 1, newKey: 'g', categories: 2, cells: { Endocrine: 2, Ductal: 1 } }; },
  };
  const remove = installFieldActions({ state });
  t.after(remove);
  const actions = getActions();
  const field = { source: 'obs', key: 'clusters' };
  const refusedAs = async (type, params, pattern) => {
    await assert.rejects(actions.dispatch(type, { field, ...params }), error => {
      assert.ok(error instanceof ActionRefused, String(error));
      assert.equal(error.code, 'category-label-form');
      assert.match(error.message, pattern);
      return true;
    });
  };
  await refusedAs('category.rename', { category: 'Alpha', name: 'Alpha\nnewline' }, /^"Alpha\nnewline" cannot be a category label: it holds the control character U\+000A/);
  await refusedAs('category.rename', { category: 'Alpha', name: '  padded  ' }, /it starts or ends with a space; give it without\.$/);
  await refusedAs('category.rename', { category: 'Alpha', name: 'Al​pha' }, /zero-width character U\+200B/);
  await refusedAs('category.merge', { category: 'Alpha', into: 'Beta', label: 'Alpha\tBeta' }, /control character U\+0009/);
  await refusedAs('field.group', { groups: [{ label: 'Endo\ncrine', categories: ['Alpha'] }] }, /control character U\+000A/);
  await refusedAs('field.group', { groups: [{ label: 'Endocrine', categories: ['Alpha'] }], rest: ' Other' }, /starts or ends with a space/);
  assert.deepEqual(changed, [], 'a refused label changes nothing');
  // Text of any script, punctuation and emoji is a label.
  await actions.dispatch('category.rename', { field, category: 'Alpha', name: 'α-Zelle, "core" 🧬' });
  assert.deepEqual([changed[0][0], changed[0].at(-1)], ['rename', 'α-Zelle, "core" 🧬']);
  assert.throws(() => StateValidator.validateNewCategoryLabel(''), { code: 'label-empty' });
  assert.equal(StateValidator.validateCategoryLabel('read\nas it is'), true, 'a label a dataset brings is read as it is');
});

test('a color map step names the palette as the legend does', () => {
  const definition = getActionCatalog().get('color.continuous.colormap');
  const field = { source: 'var', key: 'Ins1' };
  assert.equal(definition.describe({ field, colormap: 'plasma' }), 'Color map: Plasma');
  assert.equal(definition.describe({ field, colormap: 'rdbu' }), 'Color map: RdBu');
  const palette = getActionCatalog().get('color.category.palette');
  assert.deepEqual(palette.params.properties.palette.enum, ['default', ...CATEGORY_PALETTES.map(each => each.id)]);
  assert.equal(palette.describe({ field: { source: 'obs', key: 'cell_type' }, palette: 'okabe-ito' }), 'Palette: Okabe–Ito');
  assert.equal(palette.describe({ field: { source: 'obs', key: 'cell_type' }, palette: 'default' }), 'Palette: Default');
});

test('a range step writes its bounds to three figures, thousands compacted, never as float32 widened to double', () => {
  const catalog = getActionCatalog();
  const field = { source: 'obs', key: 'G2M_score' };
  const min = Math.fround(-0.4487030208);
  assert.equal(catalog.get('filter.continuous.range').describe({ field, min, max: -0.072 }), 'G2M_score: -0.449–-0.072');
  assert.equal(catalog.get('color.continuous.range').describe({ field, min, max: 1500 }), 'Colors: -0.449–1.5K');
  // The pseudocode keeps the exact bound.
  assert.match(catalog.get('filter.continuous.range').code({ field, min, max: -0.072 }), /-0\.44870302081108093/);
});

test('a visible or color range past one end of the values stops there and its step says what was applied; one that holds no value is refused; a visible range needs no coloring by its field', async t => {
  const { state } = filterState();
  const score = state.obsData.fields[1];
  Object.assign(score, { _continuousStats: { min: 10, max: 687 }, _continuousFilter: { min: 10, max: 687 } });
  state.activeFieldIndex = 1;
  const applied = [];
  state.applyContinuousFilter = (filtered, low, high) => applied.push(['filter', filtered.key, low, high]);
  state.setContinuousColorRange = (index, low, high) => applied.push(['colors', index, low, high]);
  // The count the view shows, which the stubbed filter leaves as it was.
  state.filteredCount = { shown: 20, total: 20 };
  const remove = installFieldActions({ state });
  t.after(remove);
  const actions = getActions();
  const catalog = getActionCatalog();
  const field = { source: 'obs', key: 'score' };

  // Straddling the top: the cells from 500 up are shown, and the step says 500 to 687, not the bound asked.
  const params = { field, min: 500, max: 1e9 };
  const { outcome } = await actions.dispatch('filter.continuous.range', params);
  assert.deepEqual(outcome, { min: 500, max: 687, at_end: 'max', shown: 20 });
  assert.deepEqual(applied.splice(0), [['filter', 'score', 500, 687]]);
  assert.equal(catalog.get('filter.continuous.range').describe(params, outcome), 'score: 500–687');
  assert.equal(catalog.get('filter.continuous.range').sentence(params, outcome), 'Showed score from 500 to 687');
  const colors = { field, min: -5, max: 100 };
  const colored = await actions.dispatch('color.continuous.range', colors);
  assert.deepEqual(applied.splice(0), [['colors', 1, 10, 100]]);
  assert.equal(catalog.get('color.continuous.range').describe(colors, colored.outcome), 'Colors: 10–100');

  // Wholly above or below the values: refused with the values' span, and nothing is applied.
  for (const [type, low, high] of [
    ['filter.continuous.range', 1000, 1e9],
    ['filter.continuous.range', -3, 2],
    ['color.continuous.range', 688, 700],
  ]) {
    await assert.rejects(
      actions.dispatch(type, { field, min: low, max: high }),
      // The refusal says where the values lie, so the caller can ask again; to a reader of summaries only, on which side.
      error => error instanceof ActionRefused && error.code === 'empty-range' && /\b10\b.*\b687\b/.test(error.message)
        && !/\b(10|687)\b/.test(error.withheld) && error.withheld.includes(low > 687 ? 'every value is below it' : 'every value is above it'),
      `${type} ${low}–${high}`,
    );
  }
  // Its ends the wrong way round: one rule for a filter and for colors.
  for (const type of ['filter.continuous.range', 'color.continuous.range']) {
    await assert.rejects(actions.dispatch(type, { field, min: 300, max: 200 }), { code: 'range-min-above-max' }, type);
  }
  assert.deepEqual(applied, [], 'a refused range changes nothing');
  // A range touching an end holds the cells at it.
  assert.deepEqual((await actions.dispatch('filter.continuous.range', { field, min: 687, max: 2000 })).outcome, { min: 687, max: 687, at_end: 'max', shown: 20 });
  assert.deepEqual(applied.splice(0), [['filter', 'score', 687, 687]]);
  // Colored by another field, the range is still the named field's, and the view keeps its colors.
  state.activeFieldIndex = 0;
  assert.deepEqual((await actions.dispatch('filter.continuous.range', { field, min: 20, max: 30 })).outcome, { min: 20, max: 30, shown: 20 });
  assert.deepEqual(applied.splice(0), [['filter', 'score', 20, 30]]);
  state.resetContinuousFilter = filtered => applied.push(['reset', filtered.key]);
  await actions.dispatch('filter.continuous.reset', { field });
  assert.deepEqual(applied.splice(0), [['reset', 'score']]);
  assert.equal(state.activeFieldIndex, 0);
});

test('the lines of a notebook cell are applied in their order while the first gene is still read: a color range is that coloring\'s, and a view kept between two colorings holds the first', async t => {
  const { state } = filterState();
  const score = state.obsData.fields[1];
  Object.assign(score, { _continuousStats: { min: 10, max: 687 }, _continuousFilter: { min: 10, max: 687 } });
  const applied = [];
  state.setContinuousColorRange = (index, low, high) => applied.push(['colors', state.obsData.fields[index].key, low, high]);
  const read = deferred();
  const actions = getActions();
  for (const remove of [
    installFieldActions({ state }),
    actions.provide('color.by', ({ field }) => {
      state.activeFieldIndex = state.obsData.fields.findIndex(each => each.key === field.key);
      applied.push(['colored', field.key]);
      return { field };
    }, { load: ({ field }) => (field.key === 'score' ? read.promise : null) }),
    actions.provide('view.keep', () => { applied.push(['kept', state.obsData.fields[state.activeFieldIndex].key]); }),
  ]) t.after(remove);
  state.activeFieldIndex = 0;
  const by = key => ({ field: { source: 'obs', key } });
  const range = { ...by('score'), min: 20, max: 100 };
  const cell = [['color.by', by('score')], ['color.continuous.range', range], ['view.keep', {}], ['color.by', by('cell_type')]]
    .map(([type, params]) => actions.dispatch(type, params, { origin: 'host', host: 'python' }));
  await settle();
  assert.deepEqual(applied, [], 'nothing passes the coloring still read');
  // The person sees that it is still read: their own range is of what is shown now.
  await assert.rejects(actions.dispatch('color.continuous.range', range), { code: 'field-not-colored' });
  read.resolve();
  await Promise.all(cell);
  assert.deepEqual(applied, [['colored', 'score'], ['colors', 'score', 20, 100], ['kept', 'score'], ['colored', 'cell_type']]);
});

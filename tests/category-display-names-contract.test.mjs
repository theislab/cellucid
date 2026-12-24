/**
 * One display rule for a category with no name: an empty category is shown as `(empty)` and
 * one of white space alone as `(blank)`, quietly, and one with white space at
 * an end in quotes, wherever a category is
 * named (legend, hover card, menus, filters, figure legends, analysis
 * groups, agent reads); the value itself is unchanged, and a step naming the
 * category by what it is shown as finds it. Each surface is given a category
 * with no name and says it so: here those that name it from the field alone,
 * the page's own in `tests/browser/category-display-names.spec.mjs`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { BLANK_CATEGORY_NAME, EMPTY_CATEGORY_NAME, categoryDisplayName, categoryLabel, isUnnamedCategory } from '../assets/js/app/actions/targets/names.js';
import { resolveCategory } from '../assets/js/app/actions/targets/fields.js';
import { formatCellValue } from '../assets/js/app/ui/modules/cell-info.js';
import { planLegend } from '../assets/js/app/ui/modules/figure-export/components/legend-builder.js';
import { estimateTextWidth } from '../assets/js/utils/text-measure.js';
import { annotationGroupName } from '../assets/js/app/ui/modules/highlight/annotation-cells.js';
import { collectViewFilters } from '../assets/js/app/state/managers/filter-manager.js';
import { createFiltersDomain } from '../assets/js/app/state/domains/filters.js';
import { DerivedResultsRegistry } from '../assets/js/app/registries/derived-results.js';
import { GenesPanelUI } from '../assets/js/app/analysis/ui/analysis-types/genes-panel-ui.js';
import { createFieldGroups } from '../assets/js/app/analysis/ui/analysis-types/field-groups.js';
import { createVectorFieldReads } from '../assets/js/app/reads/vector-field.js';
import { representationName } from '../assets/js/data/representation-names.js';
import { CATEGORY_LISTING } from './helpers/category-listing.mjs';

test('a category with no name is shown as (empty) or (blank); any other as its identity text', () => {
  assert.equal(categoryDisplayName(''), EMPTY_CATEGORY_NAME);
  assert.equal(categoryDisplayName('  '), BLANK_CATEGORY_NAME);
  assert.equal(categoryDisplayName('\t'), BLANK_CATEGORY_NAME);
  for (const value of ['T cell', 0, 2.5, true, false]) assert.equal(categoryDisplayName(value), categoryLabel(value));
  // White space at an end is shown, in quotes, so ' x ' is told from 'x'.
  assert.equal(categoryDisplayName(' x '), '" x "');
  assert.equal(isUnnamedCategory(''), true);
  assert.equal(isUnnamedCategory(' '), true);
  assert.equal(isUnnamedCategory('a'), false);
  assert.equal(isUnnamedCategory(0), false);
  // The identity is unchanged: actions, sessions and annotation keys still name it by itself.
  assert.equal(categoryLabel(''), '');
});

test('a step names a category with no name by what it is shown as, unless a category is named so', () => {
  const field = { key: 'tissue', categories: ['', ' ', 'lung'] };
  assert.equal(resolveCategory(field, '(empty)'), 0);
  assert.equal(resolveCategory(field, '(blank)'), 1);
  assert.equal(resolveCategory(field, ''), 0);
  assert.equal(resolveCategory({ key: 'k', categories: [' x ', 'x'] }, '" x "'), 0);
  assert.equal(resolveCategory({ key: 'k', categories: ['', '(empty)'] }, '(empty)'), 1);
  assert.throws(() => resolveCategory({ key: 'k', categories: ['lung'] }, 'liver'), { code: 'no-such-category' });
});

test('a missing value is "Missing" in the hover card, never NaN', () => {
  assert.equal(formatCellValue(Number.NaN), 'Missing');
});

// A column whose categories are '', ' ' and 'lung', as each surface below is given it.
const UNNAMED = Object.freeze({ key: 'tissue', kind: 'category', categories: ['', ' ', 'lung'] });

test('a figure\'s legend names a category with no name as the page does', () => {
  const model = { kind: 'category', categories: UNNAMED.categories, colors: new Uint8Array(9).fill(90), order: [0, 1, 2], visible: Uint8Array.from([1, 1, 1]), picker: [], counts: null };
  const plan = planLegend({ model, fieldKey: UNNAMED.key, fontPx: 12, measureText: estimateTextWidth, placement: 'beside', extentPx: 400 });
  assert.deepEqual(plan.entries.map(entry => entry.label), [EMPTY_CATEGORY_NAME, BLANK_CATEGORY_NAME, 'lung']);
});

test('a view\'s filter summary names the categories it hides and shows as the legend does', () => {
  const field = { ...UNNAMED, codes: Uint8Array.from([0, 1, 2, 0]), _categoryVisible: Uint8Array.from([0, 1, 1]) };
  const [summary] = collectViewFilters({ obsData: { fields: [field] } });
  assert.ok(summary.text.includes(EMPTY_CATEGORY_NAME), summary.text);
  assert.equal(summary.text.includes("''"), false, summary.text);
});

test('a filter step says the categories it hid, showed or kept some cells of as the legend names them', () => {
  const filters = createFiltersDomain({ state: { getFields: () => [], getVarFields: () => [] }, viewer: {}, refreshUi() {} });
  const field = { source: 'obs', key: UNNAMED.key };
  const hid = { views: [[{ field, hidden: ['', ' '], limits: [{ category: '', count: 3, seed: 1 }] }]] };
  // Each line of the change, either way, names the category as the legend does (the words are the history's own).
  for (const lines of [filters.describe({ views: [[{ field }]] }, hid), filters.describe(hid, { views: [[{ field }]] })]) {
    assert.equal(lines.length, 2, lines.join('\n'));
    for (const line of lines) assert.ok(line.includes(EMPTY_CATEGORY_NAME), line);
    assert.ok(lines[0].includes(BLANK_CATEGORY_NAME), lines[0]);
  }
});

test('a group made of cells is named by their categories as the legend names them', () => {
  const field = { ...UNNAMED, codes: Uint8Array.from([0, 1, 2, 0, 1]) };
  assert.equal(annotationGroupName(field, [0, 3]), EMPTY_CATEGORY_NAME);
  assert.equal(annotationGroupName(field, [1, 0, 4]), `${BLANK_CATEGORY_NAME} + ${EMPTY_CATEGORY_NAME}`);
});

test('an analysis lists a column\'s groups by the names the legend shows', async () => {
  const field = { ...UNNAMED, codes: Uint8Array.from([0, 1, 2, 0]) };
  const ready = Promise.withResolvers();
  const groups = createFieldGroups({
    dataLayer: { ...CATEGORY_LISTING, ensureObsFieldLoaded: async () => field, getVariableInfo: () => ({}), state: { obsData: { fields: [field] } } },
    onReady: () => ready.resolve(),
    onError: error => ready.reject(error),
  });
  assert.deepEqual(groups.groups(UNNAMED.key, null), [], 'read first');
  await ready.promise;
  assert.deepEqual(groups.groups(UNNAMED.key, null).map(group => [group.id, group.name]), [['', EMPTY_CATEGORY_NAME], [' ', BLANK_CATEGORY_NAME], ['lung', 'lung']]);
});

test('the marker genes of a category are a gene set under the name the legend shows', () => {
  const markers = [{ gene: 'TNF ' }, { gene: 'IL6' }];
  const groups = ['', 'B ', 'T'].map(groupName => ({ group: { groupName, tested: true }, markers }));
  const sets = GenesPanelUI.prototype.getMarkerGeneSets.call({ _lastResult: { selection: { groups } } });
  assert.deepEqual(sets.map(set => set.name), [EMPTY_CATEGORY_NAME, '"B "', 'T']);
  const results = new DerivedResultsRegistry();
  results.replaceOwned('markers', { geneSets: sets.map(set => ({ ...set, description: '' })) });
  assert.deepEqual(results.getGeneSets().map(entry => entry.set.genes), sets.map(() => ['TNF ', 'IL6']));
});

test('a vector field\'s summary names each group, and where its arrows lead, as the legend does', async () => {
  const cells = 30;
  const codes = Uint8Array.from({ length: cells }, (_, cell) => cell % 3);
  // The groups side by side along x, every arrow pointing right.
  const positions = Float32Array.from({ length: cells * 2 }, (_, at) => (at % 2 === 0 ? codes[at / 2] + (at % 7) / 10 : (at % 5) / 10));
  const vectors = Float32Array.from({ length: cells * 2 }, (_, at) => (at % 2 === 0 ? 0.3 : 0));
  const field = { ...UNNAMED, codes };
  const state = {
    pointCount: cells,
    getAvailableVectorFields: () => [{ id: 'velocity', label: 'velocity', layoutKeys: ['X_umap'] }],
    getActiveViewId: () => 'live',
    getViewLayoutKey: () => 'X_umap',
    getDefaultVectorFieldId: () => 'velocity',
    representationNameOf: layout => representationName(layout),
    getDimensionManager: () => ({ getLayout: key => ({ layoutKey: key, label: 'UMAP', dimension: 2 }), getPositions: async () => positions }),
    getVectorFieldManager: () => ({ loadField: async () => ({ vectors, components: 2, cellCount: cells }) }),
    obsData: { fields: [field] },
    getFields: () => [field],
    ensureFieldLoaded: async () => {},
  };
  const viewer = { getLiveViewLabel: () => UNNAMED.key, getSnapshotViews: () => [], getLiveViewHidden: () => false, withBorrowedViewData: (viewId, read) => read({ transparency: null }) };
  const summary = await createVectorFieldReads({ state, viewer }).summary({ by: { source: 'obs', key: UNNAMED.key }, neighbors: 5 }, {});
  assert.deepEqual(summary.groups.map(group => group.label), [EMPTY_CATEGORY_NAME, BLANK_CATEGORY_NAME, 'lung']);
  const led = summary.groups.flatMap(group => group.towards.map(entry => entry.category));
  assert.ok(led.length > 0 && led.every(name => [EMPTY_CATEGORY_NAME, BLANK_CATEGORY_NAME, 'lung'].includes(name)), led.join(', '));
});

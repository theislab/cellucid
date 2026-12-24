/**
 * `field.summary` `within`: a summary of a subset of the cells, with the view
 * left as it is. A summary of donors within one cell type, or of cell types per
 * age range, needs no filter on the person's cells and no putting the view
 * back; `within` keeps the cells of some categories of another categorical
 * field, or those in a range of a continuous field or gene.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createDatasetReads } from '../assets/js/app/reads/dataset.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { SHAPED_INPUTS } from '../assets/js/app/agent/bridge/data-guard.js';

// Six cells: cell types A A A B B B; donors d1 d2 d1 d2 d1 d2; age 7 8 12 15 9 14; total counts 10..60.
const FIELDS = [
  { key: 'cell_type', kind: 'category', categories: ['A', 'B'], codes: Uint8Array.of(0, 0, 0, 1, 1, 1) },
  { key: 'donor', kind: 'category', categories: ['d1', 'd2'], codes: Uint8Array.of(0, 1, 0, 1, 0, 1) },
  { key: 'age', kind: 'continuous', values: Float32Array.of(7, 8, 12, 15, 9, 14) },
  { key: 'total_counts', kind: 'continuous', values: Float32Array.of(10, 20, 30, 40, 50, 60) },
];

/** @param {number[]} [hidden] - the cells a filter hides */
function reads(hidden = [], fields = FIELDS) {
  const state = {
    pointCount: 6,
    cellIdentity: {},
    categoryTransparency: Float32Array.from({ length: 6 }, (_, cell) => (hidden.includes(cell) ? 0 : 1)),
    getFields: () => fields,
    getVarFields: () => [],
    ensureFieldLoaded: async index => fields[index],
  };
  return createDatasetReads({ state, viewer: {}, dataSourceManager: null });
}

const signal = new AbortController().signal;

test('donors within one cell type, and cell types per age range, without touching the view', async () => {
  const { fieldSummary } = reads();
  const withinA = await fieldSummary({
    fields: [{ source: 'obs', key: 'total_counts' }], by: { source: 'obs', key: 'donor' }, top: 50, visible_only: false,
    within: { field: { source: 'obs', key: 'cell_type' }, categories: ['A'] },
  }, { signal });
  assert.deepEqual(withinA.within, { field: 'cell_type', cells: 3 });
  assert.deepEqual(withinA.summaries[0].groups.map(group => [group.label, group.cells, group.mean]), [['d1', 2, 20], ['d2', 1, 20]]);
  const young = await fieldSummary({
    fields: [{ source: 'obs', key: 'cell_type' }], by: { source: 'obs', key: 'cell_type' }, top: 50, visible_only: false,
    within: { field: { source: 'obs', key: 'age' }, min: 7, max: 9 },
  }, { signal });
  assert.deepEqual(young.within, { field: 'age', cells: 3 });
  assert.deepEqual(young.summaries[0].groups.map(group => [group.label, group.cells]), [['A', 2], ['B', 1]]);
  // Of the cells the view shows, where only those are asked for: the count is that of the groups, never of cells hidden.
  const shown = await reads([0, 5]).fieldSummary({
    fields: [{ source: 'obs', key: 'cell_type' }], by: { source: 'obs', key: 'cell_type' }, top: 50, visible_only: true,
    within: { field: { source: 'obs', key: 'age' }, min: 7, max: 9 },
  }, { signal });
  assert.deepEqual([shown.within, shown.hidden, young.hidden], [{ field: 'age', cells: 2 }, 1, 0]);
  assert.deepEqual(shown.summaries[0].groups.map(group => [group.label, group.cells]), [['A', 1], ['B', 1]]);
  // An open end, and none: every cell, within null.
  assert.equal((await fieldSummary({ fields: [{ source: 'obs', key: 'age' }], by: { source: 'obs', key: 'cell_type' }, top: 50, visible_only: false, within: { field: { source: 'obs', key: 'age' }, min: 12 } }, { signal })).within.cells, 3);
  assert.equal((await fieldSummary({ fields: [{ source: 'obs', key: 'age' }], by: { source: 'obs', key: 'cell_type' }, top: 50, visible_only: false }, { signal })).within, null);
});

test('several fields in one read, each with its own statistics, over the same groups in the order asked', async () => {
  const { fieldSummary } = reads();
  const by = { source: 'obs', key: 'cell_type' };
  const said = await fieldSummary({ fields: ['total_counts', 'donor', 'age'].map(key => ({ source: 'obs', key })), by, top: 1, visible_only: false }, { signal });
  assert.deepEqual(said.summaries.map(({ field }) => [field.key, field.kind]), [['total_counts', 'continuous'], ['donor', 'categorical'], ['age', 'continuous']]);
  assert.deepEqual(said.summaries[0].groups.map(group => [group.label, group.cells, group.mean]), [['A', 3, 20], ['B', 3, 50]]);
  assert.deepEqual(said.summaries[1].groups.map(group => group.top), [[{ label: 'd1', cells: 2 }], [{ label: 'd2', cells: 2 }]]);
  assert.deepEqual(said.summaries[2].groups.map(group => [group.min, group.max]), [[7, 12], [9, 15]]);
  assert.equal(said.gene_values, null, 'no gene among them');
  // The group whose mean is highest is said, and none for a categorical field.
  assert.deepEqual(said.summaries.map(summary => summary.highest_mean), ['B', null, 'B']);
  // One statistic asked for: a table of many fields says no other.
  const means = await fieldSummary({ fields: [{ source: 'obs', key: 'total_counts' }], by, top: 1, visible_only: false, statistics: ['mean'] }, { signal });
  assert.deepEqual(means.summaries[0].groups, [{ label: 'A', cells: 3, mean: 20 }, { label: 'B', cells: 3, mean: 50 }]);
  assert.equal(means.summaries[0].highest_mean, 'B');
  // One name that is no field refuses the read, before any is summarized.
  await assert.rejects(fieldSummary({ fields: [{ source: 'obs', key: 'age' }, { source: 'obs', key: 'agee' }], by, top: 1, visible_only: false }, { signal }), { code: 'no-such-field' });
});

test('the groups, and the categories counted as often in one, are read in the order the fields list them', async () => {
  const ordered = FIELDS.map(field => (field.kind === 'category' ? { ...field, _categoryOrder: [1, 0] } : field));
  const { summaries: [{ groups }] } = await reads([], ordered).fieldSummary({
    fields: [{ source: 'obs', key: 'donor' }], by: { source: 'obs', key: 'cell_type' }, top: 50, visible_only: false,
    within: { field: { source: 'obs', key: 'age' }, min: 8, max: 14 },
  }, { signal });
  assert.deepEqual(groups, [
    { label: 'B', cells: 2, top: [{ label: 'd2', cells: 1 }, { label: 'd1', cells: 1 }] },
    { label: 'A', cells: 2, top: [{ label: 'd2', cells: 1 }, { label: 'd1', cells: 1 }] },
  ]);
});

test('within refuses what does not fit its field, saying what to give', async () => {
  const { fieldSummary } = reads();
  const ask = within => fieldSummary({ fields: [{ source: 'obs', key: 'age' }], by: { source: 'obs', key: 'cell_type' }, top: 50, visible_only: false, within }, { signal });
  await assert.rejects(ask({ field: { source: 'obs', key: 'cell_type' }, min: 1 }), { code: 'within-categorical-bounds' });
  await assert.rejects(ask({ field: { source: 'obs', key: 'age' }, categories: ['7'] }), { code: 'within-numeric-categories' });
  await assert.rejects(ask({ field: { source: 'obs', key: 'age' } }), { code: 'within-numeric-categories' });
  await assert.rejects(ask({ field: { source: 'obs', key: 'age' }, min: 10, max: 8 }), { code: 'range-min-above-max' });
  await assert.rejects(ask({ field: { source: 'obs', key: 'cell_type' }, categories: ['Z'] }), { code: 'no-such-category' });
});

test('the catalog offers within; a field an agent shaped by naming cells is checked as `by` is', () => {
  const definition = getActionCatalog().get('field.summary');
  assert.deepEqual(Object.keys(definition.params.properties.within.properties), ['field', 'categories', 'min', 'max']);
  assert.ok(definition.result.required.includes('within'));
  assert.deepEqual(SHAPED_INPUTS['field.summary'].fields({ by: { key: 'donor' }, within: { field: { key: 'mine' } } }), ['donor', 'mine']);
  assert.deepEqual(SHAPED_INPUTS['field.summary'].fields({ by: { key: 'donor' } }), ['donor']);
});

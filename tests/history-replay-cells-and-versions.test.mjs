/**
 * Two replay rules of the history (`assets/js/app/history/history.js`
 * `replaySteps`):
 *
 * - A step whose parameters name cells by their original positions (an
 *   `x-cells` or `x-values` parameter: a pushed column, a selection) is
 *   applied again only on the dataset it was recorded on. Another dataset
 *   lists its cells in its own order, so a position there is another cell,
 *   even when both have as many cells.
 * - A step whose parameters name one cell beside its category (an `x-cell`
 *   value: a root) stays portable: on another dataset it is applied with the
 *   cell left out (null: the earliest cell of the category, mapped as any
 *   category), and its report entry's note says so; on its own dataset the
 *   cell is kept.
 * - A step recorded with an earlier version of an action whose parameters
 *   hold nothing the version now can be made from (`valuesOnlyUpgrade`,
 *   `field.consensus` version 1) is put back by its values on the dataset it
 *   was recorded on, and flagged with the action's reason on another.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createActionCatalog, defineAction, ParamsNotUpgradable, upgradeParams, valuesOnlyUpgrade } from '../assets/js/app/actions/catalog.js';
import { createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { createDomainRegistry } from '../assets/js/app/actions/domains.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { historyActions } from '../assets/js/app/actions/definitions/history.js';
import { createHistory } from '../assets/js/app/history/history.js';
import { cellsLeftOutNote, namesCells, replayPlanOf, withoutCellsElsewhere } from '../assets/js/app/history/replay.js';
import { assertActionSchema } from '../assets/js/app/actions/schema.js';
import { CATEGORY_LABEL, OBS_FIELD_KEY } from '../assets/js/app/actions/definitions/params.js';
import { CELL_OF_CATEGORY } from '../assets/js/app/actions/definitions/analysis.js';

/**
 * A root as an option of kind `cell` is a parameter (`definitions/analysis.js`): a field, a category, one cell by its
 * original position or its obs name.
 */
const ROOT = {
  type: ['object', 'null'], additionalProperties: false, required: ['field', 'category'],
  properties: { field: OBS_FIELD_KEY, category: CATEGORY_LABEL, cell: CELL_OF_CATEGORY.properties.cell },
};

const VALUES_ONLY = 'It was built as one value per cell, so it is not applied again by name.';

const DEFINITIONS = [
  defineAction({
    type: 'cells.mark', title: 'Mark cells', summary: 'Mark cells by original position.', group: 'Cells',
    params: {
      type: 'object', additionalProperties: false, required: ['n_obs', 'cells'],
      properties: { n_obs: { type: 'integer', minimum: 0 }, cells: { type: 'array', items: { type: 'integer', minimum: 0 }, 'x-cells': true } },
    },
    touches: ['highlights'], reads: [], effect: 'state', describe: p => `Marked ${p.cells.length} cells`, code: () => 'mark()',
  }),
  defineAction({
    type: 'color.by', title: 'Color by', summary: 'Color by a field.', group: 'Colors',
    params: { type: 'object', additionalProperties: false, required: ['field'], properties: { field: { type: 'string' } } },
    touches: ['colors'], reads: [], effect: 'view', describe: p => `Colored by ${p.field}`, code: () => 'color_by()',
  }),
  defineAction({
    type: 'order.from', title: 'Order from a root', summary: 'Order the cells from a root.', group: 'Cells',
    params: {
      type: 'object', additionalProperties: false, required: ['root'],
      properties: { root: ROOT, also: { type: 'array', items: ROOT } },
    },
    touches: ['highlights'], reads: [], effect: 'state',
    describe: p => `Ordered from ${p.root.cell === null ? `the earliest cell of ${p.root.category}` : `cell ${p.root.cell}`} (${p.root.field})`,
    code: () => 'order()',
  }),
  defineAction({
    type: 'column.build', title: 'Build a column', summary: 'A column from the outcome of each category.', group: 'Fields',
    version: 2,
    upgrade: { 1: valuesOnlyUpgrade(VALUES_ONLY) },
    params: { type: 'object', additionalProperties: false, required: ['mapping'], properties: { mapping: { type: 'array', items: { type: 'string' } } } },
    touches: ['field-overlays'], reads: [], effect: 'state', describe: () => 'Built a column', code: () => 'build()',
  }),
];

let trackers = 0;

/**
 * A dataset's page: three domains, the three actions; `names`: the obs names of its open cells, in order (`cellsNamed`:
 * a lookup of its own in their place).
 */
function page({ id, name = id, names = [], cellsNamed = null }, { withHistoryActions = false } = {}) {
  const state = { highlights: { cells: [] }, colors: { by: null }, overlays: { column: null } };
  const domains = createDomainRegistry();
  domains.provide('highlights', { capture: () => ({ cells: [...state.highlights.cells] }), restore: value => { state.highlights = { cells: [...value.cells] }; } });
  domains.provide('colors', { capture: () => ({ ...state.colors }), restore: value => { state.colors = { ...value }; } });
  domains.provide('field-overlays', { capture: () => ({ ...state.overlays }), restore: value => { state.overlays = { ...value }; } });
  for (const missing of domains.missing()) domains.provide(missing, { capture: () => null, restore: () => {} });
  const dispatcher = createActionDispatcher({ catalog: createActionCatalog(withHistoryActions ? [...DEFINITIONS, ...historyActions] : DEFINITIONS) });
  const calls = [];
  dispatcher.provide('cells.mark', ({ cells }) => { calls.push('cells.mark'); state.highlights = { cells: [...cells] }; return null; });
  dispatcher.provide('color.by', ({ field }) => { calls.push('color.by'); state.colors = { by: field }; return null; });
  dispatcher.provide('order.from', params => { calls.push(['order.from', structuredClone(params)]); state.highlights = { cells: [params.root.cell ?? -1] }; return null; });
  dispatcher.provide('column.build', ({ mapping }) => { calls.push('column.build'); state.overlays = { column: mapping.join(',') }; return null; });
  let t = 1000;
  const history = createHistory({
    dispatcher, domains, dataset: { id, name, cellOrder: null },
    newTrackerId: () => `t-00000000-0000-4000-8000-${String(++trackers).padStart(12, '0')}`, now: () => ++t,
    cellsNamed: cellsNamed ?? (async cellName => names.flatMap((each, at) => (each === cellName ? [at] : []))),
  });
  return { state, dispatcher, history, calls };
}

test('which actions name cells: every one with an x-cells or x-values parameter, at any depth', () => {
  const catalog = createActionCatalog(DEFINITIONS);
  assert.equal(namesCells(catalog.get('cells.mark')), true);
  assert.equal(namesCells(catalog.get('color.by')), false);
  const app = getActionCatalog();
  assert.equal(namesCells(app.get('field.push')), true, 'a pushed column names its cells');
  assert.equal(namesCells(app.get('field.consensus')), false, 'a consensus column names its categories, not its cells');
});

test('a step naming cells applies only on the dataset it was recorded on, whatever the cell counts', async () => {
  const a = page({ id: 'dataset-a', name: 'Dataset A' });
  await a.history.startTracker({ name: 'Cells' });
  await a.dispatcher.dispatch('color.by', { field: 'leiden' });
  await a.dispatcher.dispatch('cells.mark', { n_obs: 4, cells: [0, 2] });
  const plan = replayPlanOf(a.history.snapshot());

  // Another dataset of as many cells: the color applies, the cells do not.
  const b = page({ id: 'dataset-b', name: 'Dataset B' });
  await b.history.startTracker({ name: 'Mine' });
  const other = await b.history.replay(plan);
  assert.deepEqual(other.report.map(entry => [entry.label, entry.outcome]), [['Colored by leiden', 'applied'], ['Marked 2 cells', 'unmatched']]);
  assert.ok(other.report[1].reason.includes('"Dataset A"'), `the reason names the dataset the cells are of: ${other.report[1].reason}`);
  assert.deepEqual(b.calls, ['color.by'], 'the step naming cells is never dispatched');
  assert.deepEqual(b.state.highlights, { cells: [] });

  // The same dataset (the same file, by its identity) in another page: both apply.
  const a2 = page({ id: 'dataset-a', name: 'Dataset A' });
  await a2.history.startTracker({ name: 'Again' });
  const same = await a2.history.replay(plan);
  assert.deepEqual(same.report.map(entry => entry.outcome), ['applied', 'applied']);
  assert.deepEqual(a2.state.highlights, { cells: [0, 2] });
});

test('a branch applied again on its own history names its own cells, even for a dataset with no identity', async () => {
  const a = page({ id: null, name: 'Local file' }, { withHistoryActions: true });
  await a.history.startTracker({ name: 'Cells' });
  const color = (await a.dispatcher.dispatch('color.by', { field: 'leiden' })).step;
  await a.dispatcher.dispatch('cells.mark', { n_obs: 4, cells: [1] });
  // Without the color: the later step, naming cells, is applied again on its own dataset.
  const { outcome } = await a.dispatcher.dispatch('history.branch.without', { step: color.id });
  assert.deepEqual(outcome.report.map(entry => entry.outcome), ['applied']);
  assert.deepEqual(a.state.highlights, { cells: [1] });
  const { outcome: verified } = await a.dispatcher.dispatch('history.verify', { branch: 'Main' });
  assert.equal(verified.reproduced, true);
});

test('parameters of a values-only earlier version: put back by their values where they were recorded, flagged elsewhere', async () => {
  const definition = createActionCatalog(DEFINITIONS).get('column.build');
  assert.throws(() => upgradeParams(definition, 1, { values: [0, 1] }), error => error instanceof ParamsNotUpgradable && error.reason === VALUES_ONLY);
  assert.deepEqual(upgradeParams(definition, 2, { mapping: ['x'] }), { mapping: ['x'] });
  assert.throws(() => valuesOnlyUpgrade(''), /says why/);

  const a = page({ id: 'dataset-a', name: 'Dataset A' });
  await a.history.startTracker({ name: 'Built' });
  await a.dispatcher.dispatch('column.build', { mapping: ['T', 'B'] });
  await a.dispatcher.dispatch('color.by', { field: 'community' });
  // As an earlier Cellucid recorded it: version 1, one value per cell.
  const snapshot = a.history.snapshot();
  const built = snapshot.trackers[0].steps.find(step => step.type === 'column.build');
  built.v = 1;
  built.params = { values: [0, 1, 1] };
  const plan = replayPlanOf(snapshot);

  // Where it was recorded (its values held here): put back, a step of the same action as recorded.
  await a.dispatcher.dispatch('color.by', { field: 'other' });
  await a.history.startTracker({ name: 'Fresh' });
  a.state.overlays = { column: null };
  await a.history.reconcile();
  const here = await a.history.replay(plan);
  assert.deepEqual(here.report.map(entry => [entry.label, entry.outcome]), [['Built a column', 'applied'], ['Colored by community', 'applied']]);
  assert.equal(a.state.overlays.column, 'T,B', 'its values, as recorded');
  assert.equal(a.calls.filter(type => type === 'column.build').length, 1, 'never dispatched again');
  const putBack = a.history.active.steps.get(here.report[0].step);
  assert.deepEqual([putBack.kind, putBack.type, putBack.v, putBack.params], ['action', 'column.build', 1, { values: [0, 1, 1] }]);

  // On another dataset: flagged with the action's reason, nothing changed.
  const b = page({ id: 'dataset-b', name: 'Dataset B' });
  await b.history.startTracker({ name: 'Mine' });
  const other = await b.history.replay(plan);
  assert.deepEqual(other.report.map(entry => [entry.outcome, entry.reason]), [['unmatched', VALUES_ONLY], ['applied', null]]);
  assert.deepEqual(b.state.overlays, { column: null });
  assert.deepEqual(b.calls, ['color.by']);
});

test('x-cell annotates one integer from 0, or null: a cell by its original position, never a list or beside x-cells', () => {
  assert.doesNotThrow(() => assertActionSchema(ROOT.properties.cell));
  assert.doesNotThrow(() => assertActionSchema({ type: 'integer', minimum: 0, 'x-cell': true }));
  for (const schema of [
    { type: 'string', 'x-cell': true },
    { type: ['integer', 'string'], minimum: 0, 'x-cell': true },
    { type: 'integer', 'x-cell': true },
    { type: 'integer', minimum: 1, 'x-cell': true },
    { type: 'array', items: { type: 'integer', minimum: 0 }, 'x-cell': true },
    { type: 'integer', minimum: 0, 'x-cell': true, 'x-values': true },
    { type: 'integer', minimum: 0, 'x-cell': false },
  ]) {
    assert.throws(() => assertActionSchema(schema), /x-cell/, JSON.stringify(schema));
  }
});

test('one cell beside its category: the step is portable; elsewhere a cell named by position is left out, one named by its obs name kept where a cell has it', async () => {
  const definition = createActionCatalog(DEFINITIONS).get('order.from');
  assert.equal(namesCells(definition), false, 'a root is no list of cells: the step replays anywhere');
  const params = {
    root: { field: 'clusters', category: 'Ductal', cell: 1834 },
    also: [
      { field: 'clusters', category: 'Alpha', cell: null }, { field: 'clusters', category: 'Beta', cell: 0 },
      { field: 'clusters', category: 'Gamma', cell: 'AGCTTGAAGGTGATAT' }, { field: 'clusters', category: 'Delta', cell: 'TTTGGTTCAGCGTTCG' },
    ],
  };
  // The dataset shown has a cell named as the third root, none named as the fourth.
  const asked = [];
  const cellsNamed = async (cellName, { signal }) => {
    asked.push([cellName, signal]);
    return cellName === 'AGCTTGAAGGTGATAT' ? [12] : [];
  };
  const stop = new AbortController();
  const { params: elsewhere, cleared } = await withoutCellsElsewhere(definition, params, { cellsNamed, signal: stop.signal });
  assert.deepEqual(elsewhere, {
    root: { field: 'clusters', category: 'Ductal', cell: null },
    also: [
      { field: 'clusters', category: 'Alpha', cell: null }, { field: 'clusters', category: 'Beta', cell: null },
      { field: 'clusters', category: 'Gamma', cell: 'AGCTTGAAGGTGATAT' }, { field: 'clusters', category: 'Delta', cell: null },
    ],
  });
  assert.deepEqual(cleared, [{ path: 'root.cell', by: 'position' }, { path: 'also[1].cell', by: 'position' }, { path: 'also[3].cell', by: 'name' }],
    'a cell already left to its category is no cell named; a name a cell here has is kept');
  assert.deepEqual(asked, [['AGCTTGAAGGTGATAT', stop.signal], ['TTTGGTTCAGCGTTCG', stop.signal]], 'each name looked up once, under the replay\'s signal');
  assert.deepEqual(params.root.cell, 1834, 'the recorded parameters are not changed');
  // No lookup given: no cell has a name here, so every name is left out.
  assert.deepEqual((await withoutCellsElsewhere(definition, { root: { field: 'clusters', category: 'Ductal', cell: 'AGCTTGAAGGTGATAT' } })).cleared, [{ path: 'root.cell', by: 'name' }]);
  // Nothing named: the same parameters, nothing cleared.
  const earliest = { root: { field: 'clusters', category: 'Ductal', cell: null } };
  assert.deepEqual(await withoutCellsElsewhere(definition, earliest, { cellsNamed }), { params: earliest, cleared: [] });
  const plain = createActionCatalog(DEFINITIONS).get('color.by');
  const color = { field: 'leiden' };
  assert.equal((await withoutCellsElsewhere(plain, color)).params, color);
});

test('a root replays on another dataset from the earliest cell of its category, mapped, with a note; on its own it keeps its cell', async () => {
  const a = page({ id: 'dataset-a', name: 'Dataset A' });
  await a.history.startTracker({ name: 'Rooted' });
  await a.dispatcher.dispatch('order.from', { root: { field: 'clusters', category: 'Ductal', cell: 3 } });
  const plan = replayPlanOf(a.history.snapshot());

  // Another dataset: applied, the cell left out, the field and its category put as the mapping names them.
  const b = page({ id: 'dataset-b', name: 'Dataset B' });
  await b.history.startTracker({ name: 'Mine' });
  const mapping = { fields: [{ from: 'clusters', to: 'leiden' }], categories: [{ field: 'clusters', from: 'Ductal', to: '3' }], genes: [] };
  const other = await b.history.replay({ ...plan, mapping });
  assert.deepEqual(other.report.map(entry => [entry.outcome, entry.reason]), [['applied', null]]);
  assert.deepEqual(b.calls, [['order.from', { root: { field: 'leiden', category: '3', cell: null } }]]);
  assert.equal(typeof other.report[0].note, 'string');
  assert.ok(other.report[0].note.includes('root.cell') && other.report[0].note.includes('Dataset A'), other.report[0].note);
  const made = b.history.active.steps.get(other.report[0].step);
  assert.deepEqual(made.params.root, { field: 'leiden', category: '3', cell: null });
  // The step's label names the mapped category and field, and no cell.
  assert.ok(made.label.includes('earliest') && made.label.includes('3 (leiden)') && !made.label.includes('Ductal') && !/\bcell \d/.test(made.label), made.label);
  // The note is part of the tracker's record, as a saved history holds it.
  assert.equal(replayPlanOf(b.history.snapshot()).steps.length, 1);
  assert.equal(b.history.snapshot().trackers.find(tracker => tracker.id === other.tracker).start.report[0].note, other.report[0].note);

  // The same dataset in another page: the cell is kept, and nothing is noted.
  const a2 = page({ id: 'dataset-a', name: 'Dataset A' });
  await a2.history.startTracker({ name: 'Again' });
  const same = await a2.history.replay(plan);
  assert.deepEqual(same.report.map(entry => [entry.outcome, entry.note]), [['applied', null]]);
  assert.deepEqual(a2.calls, [['order.from', { root: { field: 'clusters', category: 'Ductal', cell: 3 } }]]);

  // A root named by its obs name: kept on another dataset where an open cell has that name, nothing noted; left out
  // where none has it, the note saying it was named by its name, not by a position.
  const n = page({ id: 'dataset-n', name: 'Named', names: ['AAAC', 'GGTA'] });
  await n.history.startTracker({ name: 'By name' });
  await n.dispatcher.dispatch('order.from', { root: { field: 'clusters', category: 'Ductal', cell: 'GGTA' } });
  const byName = replayPlanOf(n.history.snapshot());
  const has = page({ id: 'dataset-has', names: ['TTTT', 'GGTA'] });
  await has.history.startTracker({ name: 'Mine' });
  const kept = await has.history.replay(byName);
  assert.deepEqual(kept.report.map(entry => [entry.outcome, entry.note]), [['applied', null]]);
  assert.deepEqual(has.calls, [['order.from', { root: { field: 'clusters', category: 'Ductal', cell: 'GGTA' } }]]);
  const lacks = page({ id: 'dataset-lacks', names: ['TTTT'] });
  await lacks.history.startTracker({ name: 'Mine' });
  const left = await lacks.history.replay(byName);
  assert.deepEqual(left.report.map(entry => entry.outcome), ['applied']);
  assert.deepEqual(lacks.calls, [['order.from', { root: { field: 'clusters', category: 'Ductal', cell: null } }]]);
  assert.equal(left.report[0].note, cellsLeftOutNote([{ path: 'root.cell', by: 'name' }], 'Named'));
  assert.notEqual(left.report[0].note, cellsLeftOutNote([{ path: 'root.cell', by: 'position' }], 'Named'), 'a name is said as a name');

  // A lookup that fails (the reader gone) is that step's answer: kept, flagged with why, never applied; the replay goes on.
  const failing = page({ id: 'dataset-failing', cellsNamed: async () => { throw new Error('The dataset was closed.'); } });
  await failing.history.startTracker({ name: 'Mine' });
  const failed = await failing.history.replay(byName);
  assert.deepEqual(failed.report.map(entry => [entry.outcome, entry.reason]), [['unmatched', 'The dataset was closed.']]);
  assert.deepEqual(failing.calls, []);
});

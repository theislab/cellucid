/**
 * Two replay rules of the history (`assets/js/app/history/history.js`
 * `replaySteps`):
 *
 * - A step whose parameters name cells by their original positions (an
 *   `x-cells` or `x-values` parameter: a pushed column, a selection) is
 *   applied again only where the cells are those it was recorded on, which
 *   the cells tell (`session/same-cells.js`), never the dataset's id: a
 *   subset of a file, or its cells in another order, keeps the id.
 * - A step whose parameters name one cell beside its category (an `x-cell`
 *   value: a root) stays portable: on other cells it is applied with the
 *   cell left out (null: the earliest cell of the category, mapped as any
 *   category), and its report entry's note says so; on the same cells the
 *   cell is kept.
 * - A step recorded with another version of its action than this catalog's
 *   is shown and flagged, on its own dataset as on another, and never
 *   dispatched (`actions/catalog.js` `stepOfAnotherVersion`).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createActionCatalog, defineAction, stepOfAnotherVersion } from '../assets/js/app/actions/catalog.js';
import { createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { createDomainRegistry } from '../assets/js/app/actions/domains.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { historyActions } from '../assets/js/app/actions/definitions/history.js';
import { createHistoryController } from '../assets/js/app/history/history.js';
import { cellsLeftOutNote, namesCells, replayPlanOf, withoutCellsElsewhere } from '../assets/js/app/history/replay.js';
import { cellsHere, genesHere } from '../assets/js/app/session/same-cells.js';
import { assertActionSchema } from '../assets/js/app/actions/schema.js';
import { CATEGORY_LABEL, OBS_FIELD_KEY } from '../assets/js/app/actions/definitions/params.js';
import { CELL_OF_CATEGORY } from '../assets/js/app/actions/definitions/analysis.js';
import { headerOf, makeDatasetState } from './helpers/session-dataset.mjs';

/**
 * A root as an option of kind `cell` is a parameter (`definitions/analysis.js`): a field, a category, one cell by its
 * original position or its obs name.
 */
const ROOT = {
  type: ['object', 'null'], additionalProperties: false, required: ['field', 'category'],
  properties: { field: OBS_FIELD_KEY, category: CATEGORY_LABEL, cell: CELL_OF_CATEGORY.properties.cell },
};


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
    params: { type: 'object', additionalProperties: false, required: ['mapping'], properties: { mapping: { type: 'array', items: { type: 'string' } } } },
    touches: ['field-overlays'], reads: [], effect: 'state', describe: () => 'Built a column', code: () => 'build()',
  }),
];

let histories = 0;

/** The cells of dataset A, and those of another dataset with as many: the cell at each position. */
const CELLS_A = [0, 1, 2, 3, 4, 5];
const CELLS_B = [6, 7, 8, 9, 10, 11];

/**
 * A dataset's page: three domains, the three actions; `cells`: the cell at each position, told from others by its
 * place on the map (`session/same-cells.js`); `names`: the obs names of its open cells, in order (`cellsNamed`: a
 * lookup of its own in their place). `asked`: the headers a replay compared the cells with.
 */
function page({ id, name = id, cells = CELLS_B, names = [], cellsNamed = null, cellsAnswer = null }, { withHistoryActions = false } = {}) {
  const dataset = makeDatasetState({ cellOrder: cells, pages: [] });
  const asked = [];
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
  const history = createHistoryController({
    dispatcher, domains, dataset: { id, name, cellOrder: null },
    newHistoryId: () => `t-00000000-0000-4000-8000-${String(++histories).padStart(12, '0')}`, now: () => ++t,
    cellsHere: async (header, options) => { asked.push(header); return (cellsAnswer ?? cellsHere)(dataset, header, options); },
    genesHere: header => genesHere(dataset, header),
    cellsNamed: cellsNamed ?? (async cellName => names.flatMap((each, at) => (each === cellName ? [at] : []))),
  });
  return { state, dispatcher, history, calls, asked, header: () => headerOf(dataset) };
}

/** A page's history as a saved one is replayed: its steps, and what its header says of the cells it was saved on. */
async function planOf({ history, header }, snapshot = history.snapshot()) {
  return { ...replayPlanOf(snapshot), savedOn: await header() };
}

test('which actions name cells: every one with an x-cells or x-values parameter, at any depth', () => {
  const catalog = createActionCatalog(DEFINITIONS);
  assert.equal(namesCells(catalog.get('cells.mark')), true);
  assert.equal(namesCells(catalog.get('color.by')), false);
  const app = getActionCatalog();
  assert.equal(namesCells(app.get('field.push')), true, 'a pushed column names its cells');
  assert.equal(namesCells(app.get('field.consensus')), false, 'a consensus column names its categories, not its cells');
});

test('a step naming cells applies only where the cells are those it was recorded on, whatever the dataset\'s id and the cell counts', async () => {
  const a = page({ id: 'dataset-a', name: 'Dataset A', cells: CELLS_A });
  await a.history.startHistory({ name: 'Cells' });
  await a.dispatcher.dispatch('color.by', { field: 'leiden' });
  await a.dispatcher.dispatch('cells.mark', { n_obs: 4, cells: [0, 2] });
  const plan = await planOf(a);

  // Another dataset of as many cells: the color applies, the cells do not.
  const b = page({ id: 'dataset-b', name: 'Dataset B' });
  await b.history.startHistory({ name: 'Mine' });
  const other = await b.history.replay(plan);
  assert.deepEqual(other.report.map(entry => [entry.label, entry.outcome]), [['Colored by leiden', 'applied'], ['Marked 2 cells', 'unmatched']]);
  assert.ok(other.report[1].reason.includes('"Dataset A"'), `the reason names the dataset the cells are of: ${other.report[1].reason}`);
  assert.deepEqual(b.calls, ['color.by'], 'the step naming cells is never dispatched');
  assert.deepEqual(b.state.highlights, { cells: [] });

  // The same cells in another page, under the same id or another: both apply.
  for (const id of ['dataset-a', 'renamed']) {
    const again = page({ id, name: id, cells: CELLS_A });
    await again.history.startHistory({ name: 'Again' });
    const same = await again.history.replay(plan);
    assert.deepEqual(same.report.map(entry => entry.outcome), ['applied', 'applied']);
    assert.deepEqual(again.state.highlights, { cells: [0, 2] });
    assert.equal(again.asked.length, 1, 'the cells are compared once a replay, for the step that needs it');
  }

  // Other cells under the same id, as a subset of the file keeps it, or the file with its cells in another order: the
  // step is kept, flagged with what differs, never dispatched.
  const reasons = [];
  for (const cells of [CELLS_A.slice(0, 3), CELLS_B, [1, 0, 2, 3, 4, 5]]) {
    const part = page({ id: 'dataset-a', name: 'Dataset A', cells });
    await part.history.startHistory({ name: 'Mine' });
    const { report } = await part.history.replay(plan);
    assert.deepEqual(report.map(entry => entry.outcome), ['applied', 'unmatched'], `cells ${cells}`);
    assert.deepEqual(part.calls, ['color.by']);
    assert.deepEqual(part.state.highlights, { cells: [] });
    reasons.push(report[1].reason);
  }
  assert.ok(reasons[0].includes('6 cells') && reasons[0].includes('3 here'), reasons[0]);
  assert.ok(reasons[1].includes('X_umap_3d'), `what differs is the map: ${reasons[1]}`);
  assert.equal(reasons[2], reasons[1], 'other cells and another order are not told apart, so neither is said');

  // A replay that says nothing of its cells is of other cells; one whose cells are not asked for reads nothing.
  const unsaid = page({ id: 'dataset-a', name: 'Dataset A', cells: CELLS_A });
  await unsaid.history.startHistory({ name: 'Mine' });
  assert.deepEqual((await unsaid.history.replay({ ...plan, savedOn: null })).report.map(entry => entry.outcome), ['applied', 'unmatched']);
  const colors = page({ id: 'dataset-c', cells: CELLS_B });
  await colors.history.startHistory({ name: 'Mine' });
  await colors.history.replay({ ...plan, steps: plan.steps.slice(0, 1) });
  assert.deepEqual(colors.asked, []);

  // A read that fails is the answer of the step that asked, and is made again for the next.
  let reads = 0;
  const failing = page({
    id: 'dataset-a', cells: CELLS_A,
    cellsAnswer: async (...args) => { if (++reads === 1) throw new Error('The map could not be read.'); return cellsHere(...args); },
  });
  await failing.history.startHistory({ name: 'Mine' });
  const twice = await failing.history.replay({ ...plan, steps: [plan.steps[1], { ...plan.steps[1], id: 's9' }] });
  assert.deepEqual(twice.report.map(entry => [entry.outcome, entry.reason]), [['unmatched', 'The map could not be read.'], ['applied', null]]);
});

test('a squashed step\'s values are put back on the dataset it was recorded on alone: its cells and as many genes, whatever its id', async () => {
  const a = page({ id: 'dataset-a', name: 'Dataset A', cells: CELLS_A }, { withHistoryActions: true });
  await a.history.startHistory({ name: 'Cells' });
  const first = (await a.dispatcher.dispatch('cells.mark', { n_obs: 4, cells: [0] })).step;
  const last = (await a.dispatcher.dispatch('cells.mark', { n_obs: 4, cells: [0, 2] })).step;
  await a.dispatcher.dispatch('history.squash', { from: first.id, to: last.id });
  const plan = await planOf(a);
  // The values it left, as the page that made it holds them.
  const values = new Map(Object.values(plan.steps.at(-1).after).map(hash => [hash, a.history.pool.get(hash)]));
  const { datasetFingerprint } = plan.savedOn;
  const otherGenes = { ...plan, savedOn: { ...plan.savedOn, datasetFingerprint: { ...datasetFingerprint, varCount: datasetFingerprint.varCount + 1 } } };
  for (const [cells, id, outcome, marked, recorded = plan] of [
    [CELLS_A, 'dataset-a', 'applied', [0, 2]],
    // The same file, opened another way.
    [CELLS_A, 'url:https%3A%2F%2Fexample.org%2Fa.h5ad', 'applied', [0, 2]],
    [CELLS_A.slice(0, 3), 'dataset-a', 'unmatched', []],
    [CELLS_B, 'dataset-a', 'unmatched', []],
    // The same cells with other genes: what else a value holds is that dataset's.
    [CELLS_A, 'dataset-a', 'unmatched', [], otherGenes],
  ]) {
    const here = page({ id, cells });
    await here.history.startHistory({ name: 'Mine' });
    const { report } = await here.history.replay({ ...recorded, values });
    assert.deepEqual([report.map(entry => entry.outcome), here.state.highlights.cells], [[outcome], marked], `${id}: ${cells}`);
  }
});

test('a branch applied again on its own history names its own cells, even for a dataset with no identity', async () => {
  const a = page({ id: null, name: 'Local file' }, { withHistoryActions: true });
  await a.history.startHistory({ name: 'Cells' });
  const color = (await a.dispatcher.dispatch('color.by', { field: 'leiden' })).step;
  await a.dispatcher.dispatch('cells.mark', { n_obs: 4, cells: [1] });
  // Without the color: the later step, naming cells, is applied again on its own dataset.
  const { outcome } = await a.dispatcher.dispatch('history.branch.without', { step: color.id });
  assert.deepEqual(outcome.report.map(entry => entry.outcome), ['applied']);
  assert.deepEqual(a.state.highlights, { cells: [1] });
  const { outcome: verified } = await a.dispatcher.dispatch('history.verify', { branch: 'Main' });
  assert.equal(verified.reproduced, true);
});

test('a step of another version of its action: shown and flagged where it was recorded and elsewhere, never dispatched', async () => {
  const definition = createActionCatalog(DEFINITIONS).get('column.build');
  const earlier = stepOfAnotherVersion(definition, 1);

  const a = page({ id: 'dataset-a', name: 'Dataset A' });
  await a.history.startHistory({ name: 'Built' });
  await a.dispatcher.dispatch('column.build', { mapping: ['T', 'B'] });
  await a.dispatcher.dispatch('color.by', { field: 'community' });
  // As an earlier Cellucid recorded it: version 1, one value per cell.
  const snapshot = a.history.snapshot();
  const built = snapshot.histories[0].steps.find(step => step.type === 'column.build');
  built.v = 1;
  built.params = { values: [0, 1, 1] };
  const plan = replayPlanOf(snapshot);

  // Where it was recorded: flagged with the one sentence, its values not put back, the action never dispatched again.
  await a.dispatcher.dispatch('color.by', { field: 'other' });
  await a.history.startHistory({ name: 'Fresh' });
  a.state.overlays = { column: null };
  await a.history.reconcile();
  const here = await a.history.replay(plan);
  assert.deepEqual(here.report.map(entry => [entry.label, entry.outcome, entry.reason]), [['Built a column', 'unmatched', earlier], ['Colored by community', 'applied', null]]);
  assert.deepEqual(a.state.overlays, { column: null });
  assert.equal(a.calls.filter(type => type === 'column.build').length, 1, 'never dispatched again');
  const kept = a.history.active.steps.get(here.report[0].step);
  assert.deepEqual([kept.type, kept.v, kept.status, kept.reason], ['column.build', 1, 'unapplicable', earlier]);

  // On another dataset: the same.
  const b = page({ id: 'dataset-b', name: 'Dataset B' });
  await b.history.startHistory({ name: 'Mine' });
  const other = await b.history.replay(plan);
  assert.deepEqual(other.report.map(entry => [entry.outcome, entry.reason]), [['unmatched', earlier], ['applied', null]]);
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
    assert.throws(() => assertActionSchema(schema), { code: 'schema-x-cell' }, JSON.stringify(schema));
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
  const a = page({ id: 'dataset-a', name: 'Dataset A', cells: CELLS_A });
  await a.history.startHistory({ name: 'Rooted' });
  await a.dispatcher.dispatch('order.from', { root: { field: 'clusters', category: 'Ductal', cell: 3 } });
  const plan = await planOf(a);

  // Another dataset: applied, the cell left out, the field and its category put as the mapping names them.
  const b = page({ id: 'dataset-b', name: 'Dataset B' });
  await b.history.startHistory({ name: 'Mine' });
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
  // The note is part of the history's record, as a saved history holds it.
  assert.equal(replayPlanOf(b.history.snapshot()).steps.length, 1);
  assert.equal(b.history.snapshot().histories.find(history => history.id === other.history).start.report[0].note, other.report[0].note);

  // The dataset's id with other cells: the position is another cell, left out and noted as on another dataset.
  const part = page({ id: 'dataset-a', name: 'Dataset A', cells: CELLS_A.slice(0, 5) });
  await part.history.startHistory({ name: 'Mine' });
  const onPart = await part.history.replay(plan);
  assert.deepEqual(part.calls, [['order.from', { root: { field: 'clusters', category: 'Ductal', cell: null } }]]);
  assert.ok(onPart.report[0].note.includes('root.cell'), onPart.report[0].note);

  // The same dataset in another page: the cell is kept, and nothing is noted.
  const a2 = page({ id: 'dataset-a', name: 'Dataset A', cells: CELLS_A });
  await a2.history.startHistory({ name: 'Again' });
  const same = await a2.history.replay(plan);
  assert.deepEqual(same.report.map(entry => [entry.outcome, entry.note]), [['applied', null]]);
  assert.deepEqual(a2.calls, [['order.from', { root: { field: 'clusters', category: 'Ductal', cell: 3 } }]]);

  // A root named by its obs name: kept on another dataset where an open cell has that name, nothing noted; left out
  // where none has it, the note saying it was named by its name, not by a position.
  const n = page({ id: 'dataset-n', name: 'Named', cells: CELLS_A, names: ['AAAC', 'GGTA'] });
  await n.history.startHistory({ name: 'By name' });
  await n.dispatcher.dispatch('order.from', { root: { field: 'clusters', category: 'Ductal', cell: 'GGTA' } });
  const byName = await planOf(n);
  const has = page({ id: 'dataset-has', names: ['TTTT', 'GGTA'] });
  await has.history.startHistory({ name: 'Mine' });
  const kept = await has.history.replay(byName);
  assert.deepEqual(kept.report.map(entry => [entry.outcome, entry.note]), [['applied', null]]);
  assert.deepEqual(has.calls, [['order.from', { root: { field: 'clusters', category: 'Ductal', cell: 'GGTA' } }]]);
  const lacks = page({ id: 'dataset-lacks', names: ['TTTT'] });
  await lacks.history.startHistory({ name: 'Mine' });
  const left = await lacks.history.replay(byName);
  assert.deepEqual(left.report.map(entry => entry.outcome), ['applied']);
  assert.deepEqual(lacks.calls, [['order.from', { root: { field: 'clusters', category: 'Ductal', cell: null } }]]);
  const [others, datasets] = [await cellsHere(makeDatasetState({ cellOrder: CELLS_B, pages: [] }), byName.savedOn), { there: 'Named', here: 'dataset-lacks' }];
  assert.equal(left.report[0].note, cellsLeftOutNote([{ path: 'root.cell', by: 'name' }], others, datasets));
  assert.notEqual(left.report[0].note, cellsLeftOutNote([{ path: 'root.cell', by: 'position' }], others, datasets), 'a name is said as a name');

  // A lookup that fails (the reader gone) is that step's answer: kept, flagged with why, never applied; the replay goes on.
  const failing = page({ id: 'dataset-failing', cellsNamed: async () => { throw new Error('The dataset was closed.'); } });
  await failing.history.startHistory({ name: 'Mine' });
  const failed = await failing.history.replay(byName);
  assert.deepEqual(failed.report.map(entry => [entry.outcome, entry.reason]), [['unmatched', 'The dataset was closed.']]);
  assert.deepEqual(failing.calls, []);
});

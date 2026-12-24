/**
 * Replaying a history on another dataset (`assets/js/app/history/replay.js`,
 * `history.replay`): the steps of a saved history's main branch are applied
 * again by name, in a new history whose start names where they come from; every
 * step that does not match is kept there, flagged with the reason, and
 * reported; a step flagged where it was recorded is reported, not
 * dispatched; a change made outside the steps is skipped; a step that holds
 * an array of cells is reported elsewhere and applied whole on its own
 * dataset; a stop leaves the steps applied before it and nothing half
 * applied, and a replay that breaks off says how far it came; the history in use
 * before keeps its steps. A session file is read whole and checked as a file,
 * never against the dataset shown. An array a replayed step made under
 * another key (a modality's own included) is named so by the steps after it;
 * so is a column or a category of a dataset that holds an earlier apply's
 * names, and a field a step makes of one. Groups an analysis was given
 * without their field are those of the field they were chosen of. A step that
 * names a cluster by its number is applied, and its note says to check it.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createActionCatalog, defineAction } from '../assets/js/app/actions/catalog.js';
import { ActionRefused, createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { createDomainRegistry } from '../assets/js/app/actions/domains.js';
import { createHistoryController } from '../assets/js/app/history/history.js';
import { analysisActions } from '../assets/js/app/actions/definitions/analysis.js';
import { computeActions } from '../assets/js/app/actions/definitions/compute.js';
import { fieldActions } from '../assets/js/app/actions/definitions/fields.js';
import { CATEGORY_LABEL } from '../assets/js/app/actions/definitions/params.js';
import { filterActions } from '../assets/js/app/actions/definitions/filters.js';
import { arraysOfOutcome, mapParams, mappingWith, mappingWithArrays, readReplayPlan, replayPlanOf, summarizeReplay } from '../assets/js/app/history/replay.js';
import { openHistoryFile } from '../assets/js/app/session/history-file.js';
import { SAVE_DEFAULTS, writeSharedHistory } from '../assets/js/app/session/share-scope.js';
import { SAME_CELLS } from '../assets/js/app/session/same-cells.js';
import { onAbort } from '../assets/js/utils/abort.js';
import { HEADER } from './helpers/history-fixtures.mjs';

const DEFINITIONS = [
  defineAction({
    type: 'color.by', title: 'Color by', summary: 'Color by a field.', group: 'Colors',
    params: { type: 'object', additionalProperties: false, required: ['field'], properties: { field: { type: 'string' } } },
    touches: ['colors'], reads: [], effect: 'view', describe: p => `Colored by ${p.field}`, code: p => `color_by(${JSON.stringify(p.field)})`,
  }),
  defineAction({
    type: 'filter.hide', title: 'Hide a category', summary: 'Hide a category of a field.', group: 'Filters',
    params: {
      type: 'object', additionalProperties: false, required: ['field', 'category'],
      properties: { field: { type: 'string', 'x-array': 'obs' }, category: CATEGORY_LABEL },
    },
    touches: ['filters'], reads: [], effect: 'state', describe: p => `Hid ${p.category} of ${p.field}`, code: p => `hide(${JSON.stringify(p.category)})`,
  }),
  defineAction({
    type: 'filter.slow', title: 'Slow filter', summary: 'A filter that takes until it is stopped.', group: 'Filters',
    params: { type: 'object', additionalProperties: false, properties: {} },
    touches: ['filters'], reads: [], effect: 'state', describe: () => 'Filtered slowly', code: () => 'slow()',
  }),
  // As a box or a lasso records its cells: one typed array of original positions.
  defineAction({
    type: 'cells.keep', title: 'Keep cells', summary: 'Show only the cells listed.', group: 'Filters',
    params: { type: 'object', additionalProperties: false, required: ['cells'], properties: { cells: { type: 'array', items: { type: 'integer', minimum: 0 }, 'x-cells': true } } },
    touches: ['filters'], reads: [], effect: 'state', describe: p => `Kept ${p.cells.length} cells`, code: () => 'keep()',
  }),
];

/**
 * One dataset's page: its fields with their categories, two domains, the three actions. A file here is saved with one
 * header, which says it is of dataset A's cells; `cells` is what the page answers when asked whether they are its own.
 */
function datasetPage({ id, name, fields, cells = id === 'dataset-a' ? SAME_CELLS : { same: false, why: 'names' } }) {
  const state = { colors: { by: null }, filters: { hidden: [] } };
  const domains = createDomainRegistry();
  domains.provide('colors', { capture: () => ({ ...state.colors }), restore: value => { state.colors = { ...value }; } });
  domains.provide('filters', {
    capture: () => ({ hidden: [...state.filters.hidden] }),
    restore: value => { state.filters = { hidden: [...value.hidden] }; },
  });
  for (const missing of domains.missing()) domains.provide(missing, { capture: () => null, restore: () => {} });
  const dispatcher = createActionDispatcher({ catalog: createActionCatalog(DEFINITIONS) });
  const calls = [];
  const fieldOf = key => {
    if (!Object.hasOwn(fields, key)) {
      throw new ActionRefused(`There is no field "${key}"; the fields are ${Object.keys(fields).map(k => `"${k}"`).join(', ')}.`, { code: 'no-such-field' });
    }
    return fields[key];
  };
  dispatcher.provide('color.by', ({ field }, { meta }) => {
    calls.push(['color.by', field, meta.origin]);
    fieldOf(field);
    state.colors = { by: field };
    return { field };
  });
  dispatcher.provide('filter.hide', ({ field, category }, { meta }) => {
    calls.push(['filter.hide', category, meta.origin]);
    // A half change first: a refusal after it must leave nothing behind.
    state.filters = { hidden: [...state.filters.hidden, `${field}:${category}`] };
    if (!fieldOf(field).includes(category)) {
      throw new ActionRefused(`There is no category "${category}" in ${field}; its categories are ${fieldOf(field).map(c => `"${c}"`).join(', ')}.`, { code: 'no-such-category' });
    }
    return { hidden: 1 };
  });
  dispatcher.provide('cells.keep', ({ cells }) => {
    calls.push(['cells.keep', cells.constructor.name, [...cells]]);
    state.filters = { hidden: [...state.filters.hidden, `all but ${cells.length}`] };
    return { kept: cells.length };
  });
  let slowStarted = null;
  const slowStart = new Promise(resolve => { slowStarted = resolve; });
  dispatcher.provide('filter.slow', (_params, { signal }) => {
    state.filters = { hidden: [...state.filters.hidden, 'slow'] };
    slowStarted();
    return new Promise((_resolve, reject) => onAbort(signal, () => reject(signal.reason)));
  });
  let n = 0;
  let t = 1000;
  const history = createHistoryController({
    cellsHere: async () => cells,
    genesHere: () => true,
    dispatcher, domains, dataset: { id, name, cellOrder: null }, newHistoryId: () => `t-00000000-0000-4000-8000-${String(++historyNumber).padStart(12, '0')}`, now: () => ++t,
  });
  return { state, domains, dispatcher, history, calls, slowStart };
}

let historyNumber = 0;

const A_FIELDS = { cell_type: ['alpha', 'beta', 'gamma'], score: [] };
const B_FIELDS = { cell_type: ['gamma', 'zz-1'], score: [] };

/** Dataset A's recorded history: color, hide beta, hide gamma, a change made outside, color by a gene A has. */
async function recordedOnA() {
  const a = datasetPage({ id: 'dataset-a', name: 'Dataset A', fields: { ...A_FIELDS, CD3E: [] } });
  await a.history.startHistory({ name: 'Annotation' });
  await a.dispatcher.dispatch('color.by', { field: 'cell_type' });
  await a.dispatcher.dispatch('filter.hide', { field: 'cell_type', category: 'beta' });
  await a.dispatcher.dispatch('filter.hide', { field: 'cell_type', category: 'gamma' });
  a.state.colors = { by: 'drawn by hand' };
  await a.history.reconcile();
  await a.dispatcher.dispatch('color.by', { field: 'CD3E' });
  return a;
}

/** A page's history as a Save writes it to a file. */
async function fileOf({ history, dispatcher }) {
  const whole = await history.readWhole();
  try {
    const { blob } = await writeSharedHistory({
      snapshot: whole.snapshot, shown: whole.shown, valueOf: whole.valueOf, staleAt: whole.staleAt,
      choice: SAVE_DEFAULTS, header: HEADER, catalog: dispatcher.catalog, version: '0.9.6',
      newHistoryId: () => 't-00000000-0000-4000-8000-0000000000ff', now: Date.parse(HEADER.createdAt),
    });
    return blob;
  } finally {
    whole.release();
  }
}

/** Dataset B open, with its own history and one step of its own. */
async function openB() {
  const b = datasetPage({ id: 'dataset-b', name: 'Dataset B', fields: B_FIELDS });
  await b.history.startHistory({ name: 'Mine' });
  await b.dispatcher.dispatch('color.by', { field: 'score' });
  return b;
}

test('a saved history\'s plan is its main branch (or one named), root left out, linked to its history', async () => {
  const a = await recordedOnA();
  const tip = a.history.active.headId;
  const historyId = a.history.active.id;
  // Another branch: undone, then another step. The plan follows main, whatever is shown.
  await a.history.undo();
  await a.dispatcher.dispatch('color.by', { field: 'score' });
  const plan = replayPlanOf(a.history.snapshot());
  assert.deepEqual(plan.steps.map(step => step.label), [
    'Colored by cell_type', 'Hid beta of cell_type', 'Hid gamma of cell_type', 'Changed outside the history', 'Colored by CD3E',
  ]);
  assert.deepEqual(plan.from, {
    dataset: { id: 'dataset-a', name: 'Dataset A' },
    history: { id: historyId, name: 'Annotation' },
    branch: { id: 'b0', name: 'Main' },
    step: tip, file: null, saved: null,
  });
  const other = replayPlanOf(a.history.snapshot(), { branch: 'Branch 1' });
  assert.equal(other.steps.at(-1).label, 'Colored by score');
  assert.throws(() => replayPlanOf(a.history.snapshot(), { branch: 'Nope' }), error => error.code === 'replay-branch-unknown'
    && ['Nope', 'Main', 'Branch 1'].every(name => error.message.includes(`"${name}"`)));
  assert.equal(plan.name, 'Replay of Dataset A');
  assert.throws(() => replayPlanOf({ activeHistory: 'nope', histories: [] }), { code: 'replay-active-history-missing' });
});

test('replaying on another dataset: a new history linked to the original, every step by name, what did not match kept and reported', async () => {
  const a = await recordedOnA();
  const b = await openB();
  const before = b.history.snapshot().histories[0];
  const shownBefore = { colors: { ...b.state.colors }, filters: { hidden: [...b.state.filters.hidden] } };
  const seen = [];
  const { history, report } = await b.history.replay(replayPlanOf(a.history.snapshot()), {
    onStep: (entry, index, total) => seen.push([entry.outcome, index, total]),
  });

  // A new history, in use, linked to A's; B's own history is as it was.
  assert.equal(b.history.histories().length, 2);
  const tree = b.history.active;
  assert.equal(tree.id, history);
  assert.equal(tree.name, 'Replay of Dataset A');
  assert.deepEqual(tree.start.from, {
    dataset: { id: 'dataset-a', name: 'Dataset A' }, history: { id: a.history.active.id, name: 'Annotation' },
    branch: { id: 'b0', name: 'Main' }, step: a.history.active.headId, file: null, saved: null,
  });
  assert.equal(tree.start.kind, 'replay');
  assert.deepEqual(tree.start.report, report, 'the history keeps its report');
  const mine = b.history.histories().find(t => t.name === 'Mine');
  assert.deepEqual(b.history.snapshot().histories.find(t => t.id === mine.id), before);

  // Every step by name, origin replay; the outside change never dispatched.
  assert.deepEqual(b.calls.slice(1), [
    ['color.by', 'cell_type', 'replay'], ['filter.hide', 'beta', 'replay'], ['filter.hide', 'gamma', 'replay'], ['color.by', 'CD3E', 'replay'],
  ]);
  assert.deepEqual(report.map(entry => [entry.label, entry.outcome, entry.reason]), [
    ['Colored by cell_type', 'applied', null],
    ['Hid beta of cell_type', 'unmatched', 'There is no category "beta" in cell_type; its categories are "gamma", "zz-1".'],
    ['Hid gamma of cell_type', 'applied', null],
    ['Changed outside the history', 'skipped', 'A change made outside the recorded steps names no action to apply again on another dataset.'],
    ['Colored by CD3E', 'unmatched', 'There is no field "CD3E"; the fields are "cell_type", "score".'],
  ]);
  assert.deepEqual(seen, [['applied', 0, 5], ['unmatched', 1, 5], ['applied', 2, 5], ['skipped', 3, 5], ['unmatched', 4, 5]]);

  // What matched is applied; the refused step left nothing behind.
  assert.deepEqual(b.state.colors, { by: 'cell_type' });
  assert.deepEqual(b.state.filters, { hidden: ['cell_type:gamma'] });

  // The new history holds every replayed step, the unmatched ones flagged with the reason and no change.
  const steps = [...tree.steps.values()].slice(1);
  assert.deepEqual(steps.map(step => [step.label, step.by.origin, step.status, step.reason, step.touches]), [
    ['Colored by cell_type', 'replay', 'applied', null, ['colors']],
    ['Hid beta of cell_type', 'replay', 'unapplicable', report[1].reason, []],
    ['Hid gamma of cell_type', 'replay', 'applied', null, ['filters']],
    ['Colored by CD3E', 'replay', 'unapplicable', report[4].reason, []],
  ]);
  assert.deepEqual(report.map(entry => entry.step), [steps[0].id, steps[1].id, steps[2].id, null, steps[3].id]);
  // Each replayed step names the step it was made from.
  assert.deepEqual(steps.map(step => step.replayOf.step), [report[0].source, report[1].source, report[2].source, report[4].source]);
  assert.deepEqual(summarizeReplay(report), {
    total: 5, applied: 2, unchanged: 0, unmatched: 2, skipped: 1, stopped: 0, noted: 0,
    text: 'Replayed 5 steps: 2 applied; 2 steps did not match; 1 change made outside the steps was skipped.', tone: 'warning',
  });

  // Undo walks back step by step to the state the replay started on.
  assert.equal(await b.history.undo(), true);
  assert.deepEqual(b.state.filters, { hidden: ['cell_type:gamma'] }, 'undoing a flagged step changes nothing');
  assert.equal(await b.history.undo(), true);
  assert.deepEqual(b.state.filters, { hidden: [] });
  await b.history.undo();
  await b.history.undo();
  assert.deepEqual(b.state.colors, shownBefore.colors);
  assert.equal(await b.history.undo(), false);

  // The history used before shows its own state again, untouched.
  await b.history.redo();
  await b.history.useHistory(mine.id);
  assert.deepEqual(b.state.colors, { by: 'score' });
  assert.deepEqual(b.history.snapshot().histories.find(t => t.id === mine.id), before);
});

test('a step that names a cluster by its number is applied on another dataset with a note to check it, unless the person mapped it; on its own cells there is none', async () => {
  const page = (id, leiden, cells) => datasetPage({ id, name: id, fields: { leiden }, cells });
  const a = page('dataset-a', ['0', '3', 'ductal-2']);
  await a.history.startHistory({ name: 'Annotated' });
  for (const category of ['0', '3', 'ductal-2']) await a.dispatcher.dispatch('filter.hide', { field: 'leiden', category });
  const plan = replayPlanOf(a.history.snapshot());

  const b = page('dataset-b', ['0', '7', 'ductal-2']);
  await b.history.startHistory({ name: 'Mine' });
  const { report } = await b.history.replay({ ...plan, mapping: { fields: [], categories: [{ field: 'leiden', from: '3', to: '7' }], genes: [] } });
  assert.deepEqual(report.map(entry => [entry.outcome, entry.note === null]), [['applied', false], ['applied', true], ['applied', true]]);
  assert.ok(report[0].note.includes('"0" in leiden'), report[0].note);
  const summary = summarizeReplay(report);
  assert.deepEqual([summary.noted, summary.tone], [1, 'warning']);

  // The same id says nothing: a subset keeps it, and its clusters may be numbered anew.
  for (const [cells, noted] of [[SAME_CELLS, 0], [{ same: false, why: 'count', there: 600, here: 300 }, 2]]) {
    const again = page('dataset-a', ['0', '3', 'ductal-2'], cells);
    await again.history.startHistory({ name: 'Mine' });
    const replayed = (await again.history.replay({ ...plan, savedOn: HEADER })).report;
    assert.deepEqual([replayed.map(entry => entry.outcome), summarizeReplay(replayed).noted], [['applied', 'applied', 'applied'], noted]);
  }
});

test('a step flagged where it was recorded is reported and kept flagged, not dispatched', async () => {
  const a = await recordedOnA();
  const saved = a.history.snapshot();
  const step = saved.histories[0].steps.find(s => s.label === 'Hid gamma of cell_type');
  step.status = 'unapplicable';
  step.reason = 'There is no field "cell_type".';
  const b = await openB();
  const { report } = await b.history.replay(replayPlanOf(saved));
  const entry = report.find(e => e.label === 'Hid gamma of cell_type');
  assert.equal(entry.outcome, 'unmatched');
  assert.equal(entry.reason, 'It did not apply where it was recorded either: There is no field "cell_type".');
  assert.equal(b.calls.filter(([type, category]) => type === 'filter.hide' && category === 'gamma').length, 0);
  assert.equal(b.history.active.steps.get(entry.step).status, 'unapplicable');
  assert.deepEqual(b.state.filters, { hidden: [] });
});

test('a step that changes nothing here is reported unchanged and is no step', async () => {
  const a = await recordedOnA();
  const b = await openB();
  await b.dispatcher.dispatch('color.by', { field: 'cell_type' });
  const plan = replayPlanOf(a.history.snapshot());
  const { report } = await b.history.replay({ ...plan, steps: plan.steps.slice(0, 1) });
  assert.deepEqual(report.map(entry => [entry.outcome, entry.step]), [['unchanged', null]]);
  assert.equal(b.history.active.steps.size, 1);
});

test('a stopped replay keeps the steps applied before the stop, and the step stopped inside changes nothing', async () => {
  const a = datasetPage({ id: 'dataset-a', name: 'Dataset A', fields: A_FIELDS });
  await a.history.startHistory({ name: 'Slow' });
  await a.dispatcher.dispatch('color.by', { field: 'cell_type' });
  // A step recorded as a slow filter would be: the saved history only names it.
  const saved = a.history.snapshot();
  const history = saved.histories[0];
  const head = history.steps.find(s => s.id === history.headId);
  const slow = { ...head, id: 's9', parent: head.id, children: [], type: 'filter.slow', params: {}, label: 'Filtered slowly', touches: [], before: {}, after: {} };
  const after = { ...slow, id: 's10', parent: 's9', type: 'filter.hide', params: { field: 'cell_type', category: 'gamma' }, label: 'Hid gamma of cell_type' };
  slow.children = ['s10'];
  head.children = ['s9'];
  history.steps.push(slow, after);
  history.headId = 's10';
  history.branches[0].tip = 's10';
  history.nextStep = 11;

  const b = await openB();
  const controller = new AbortController();
  const replaying = b.history.replay(replayPlanOf(saved), { signal: controller.signal });
  await b.slowStart;
  assert.deepEqual(b.state.filters, { hidden: ['slow'] }, 'the slow step is under way');
  controller.abort(new DOMException('Stopped by the person', 'AbortError'));
  const { report } = await replaying;
  assert.deepEqual(report.map(entry => entry.outcome), ['applied', 'stopped', 'stopped']);
  assert.deepEqual(b.state.filters, { hidden: [] }, 'nothing of the stopped step is left');
  assert.deepEqual(b.state.colors, { by: 'cell_type' });
  assert.deepEqual([...b.history.active.steps.values()].slice(1).map(step => step.label), ['Colored by cell_type']);
  assert.equal(summarizeReplay(report).text, 'Replay stopped: 1 of 3 steps applied.');
  assert.equal(b.calls.some(([type]) => type === 'filter.hide'), false, 'nothing after the stop is dispatched');
});

test('a step that holds an array of cells, read from a file, is reported on another dataset and applied whole on its own', async () => {
  const a = datasetPage({ id: 'dataset-a', name: 'Dataset A', fields: A_FIELDS });
  await a.history.startHistory({ name: 'A box' });
  await a.dispatcher.dispatch('color.by', { field: 'cell_type' });
  await a.dispatcher.dispatch('cells.keep', { cells: Uint32Array.of(0, 2, 5) });
  await a.dispatcher.dispatch('filter.hide', { field: 'cell_type', category: 'gamma' });
  const blob = await fileOf(a);
  const replayedOn = async page => {
    const file = await openHistoryFile(blob, { signal: null, onProgress: null });
    return (await page.history.replay(await readReplayPlan({ ...file, header: file.manifest }))).report.map(entry => entry.outcome);
  };

  // The page there has never held those cells: the step is kept with them, flagged, and the steps after it go on.
  const b = await openB();
  assert.deepEqual(await replayedOn(b), ['applied', 'unmatched', 'applied']);
  const kept = [...b.history.active.steps.values()].find(step => step.type === 'cells.keep');
  assert.equal(kept.status, 'unapplicable');
  assert.deepEqual(await b.history.paramsOf(kept), { cells: Uint32Array.of(0, 2, 5) });

  const again = datasetPage({ id: 'dataset-a', name: 'Dataset A', fields: A_FIELDS });
  await again.history.startHistory({ name: 'Again' });
  assert.deepEqual(await replayedOn(again), ['applied', 'applied', 'applied']);
  assert.deepEqual(again.calls.filter(([type]) => type === 'cells.keep'), [['cells.keep', 'Uint32Array', [0, 2, 5]]]);
});

test('a replay that breaks off keeps the steps it made, and its report says how far it came', async () => {
  const a = await recordedOnA();
  const again = datasetPage({ id: 'dataset-a', name: 'Dataset A', fields: { ...A_FIELDS, CD3E: [] } });
  await again.history.startHistory({ name: 'Again' });
  // The values of the change made outside the steps cannot be read.
  const values = { has() { throw new Error('The file ends here.'); } };
  await assert.rejects(again.history.replay({ ...replayPlanOf(a.history.snapshot()), savedOn: HEADER, values }), /The file ends here/);
  const { start, steps } = again.history.active;
  assert.deepEqual(start.report.map(entry => entry.outcome), ['applied', 'applied', 'applied', 'stopped', 'stopped']);
  assert.equal([...steps.values()].length, 4, 'the opening and the three steps made');
  assert.equal(summarizeReplay(start.report).text, 'Replay stopped: 3 of 5 steps applied.');
});

test('a replay is refused before any history starts, and a replay with nothing to name is refused', async () => {
  const b = datasetPage({ id: 'dataset-b', name: 'Dataset B', fields: B_FIELDS });
  const from = {
    dataset: { id: 'a', name: 'A' }, history: { id: 't-00000000-0000-4000-8000-999999999999', name: 'T' },
    branch: { id: 'b0', name: 'Main' }, step: 's0', file: null, saved: null,
  };
  const plan = { steps: [], from, name: 'Replay of A' };
  await assert.rejects(b.history.replay(plan), { code: 'history-not-started' });
  await b.history.startHistory();
  assert.throws(() => b.history.replay({ ...plan, from: null }), { code: 'history-replay-source' });
  assert.throws(() => b.history.replay({ ...plan, steps: null }), { code: 'history-replay-steps' });
  const { report } = await b.history.replay(plan);
  assert.deepEqual(report, []);
  assert.equal(summarizeReplay(report).text, 'Replayed: the history has no steps.');
  assert.equal(b.history.active.start.from.history.name, 'T');
});

test('a person\'s action waits until the replay ends, so it never lands between replayed steps', async () => {
  const a = await recordedOnA();
  const b = await openB();
  const replaying = b.history.replay(replayPlanOf(a.history.snapshot()));
  const mine = b.dispatcher.dispatch('color.by', { field: 'score' });
  await Promise.all([replaying, mine]);
  const labels = [...b.history.active.steps.values()].slice(1).map(step => step.label);
  assert.equal(labels.at(-1), 'Colored by score');
  assert.deepEqual(labels.slice(0, -1), ['Colored by cell_type', 'Hid beta of cell_type', 'Hid gamma of cell_type', 'Colored by CD3E']);
});

test('a session file of another dataset is read whole, checked as a file, and replayed by name; nothing of its values is put back', async () => {
  const a = await recordedOnA();
  const blob = await fileOf(a);
  const b = await openB();
  const file = await openHistoryFile(blob, { signal: null, onProgress: null });
  const plan = await readReplayPlan(file);
  const { report } = await b.history.replay(plan);
  assert.deepEqual(report.map(entry => entry.outcome), ['applied', 'unmatched', 'applied', 'skipped', 'unmatched']);
  assert.deepEqual(b.state.colors, { by: 'cell_type' });
  // The color A's outside change left is A's own value: B never holds it.
  const outside = a.history.snapshot().histories[0].steps.find(step => step.label === 'Changed outside the history');
  assert.equal(b.history.pool.has(outside.after.colors), false);

  // A damaged file is refused before anything is replayed.
  const bytes = new Uint8Array(await blob.arrayBuffer());
  bytes[bytes.length - 5] ^= 0xff;
  const historiesBefore = b.history.histories().length;
  await assert.rejects(async () => readReplayPlan(await openHistoryFile(new Blob([bytes]), { signal: null, onProgress: null })));
  assert.equal(b.history.histories().length, historiesBefore);
});

test('a step of an action this catalogue cannot replay as recorded is shown, its values put back, and never dispatched: the import counts it, a replay of the file and a delete flag it', async () => {
  const a = await recordedOnA();
  const blob = await fileOf(a);
  // The file as another build of 0.9.6 wrote it: color.by at the version this catalogue is at, with another parameters shape.
  const opened = () => openHistoryFile(blob, { signal: null, onProgress: null });
  const { manifest } = await opened();
  const stamps = { app: manifest.app, actions: manifest.actions.map(stamp => (stamp.type === 'color.by' ? { ...stamp, params: 'f'.repeat(64) } : stamp)) };
  const sentence = 'Recorded with another version (0.9.6): shown, not replayable.';
  const colorings = entries => entries.filter(entry => entry.label.startsWith('Colored')).map(entry => [entry.outcome, entry.reason]);

  // A replay of the file: each coloring is kept, flagged with the sentence; the others are applied.
  const b = await openB();
  b.calls.length = 0;
  const { report } = await b.history.replay(await readReplayPlan({ ...(await opened()), stamps }));
  assert.deepEqual(colorings(report), [['unmatched', sentence], ['unmatched', sentence]]);
  assert.deepEqual(b.calls.map(([type]) => type), ['filter.hide', 'filter.hide']);

  // Its import on its own dataset: every step shown, the head's values put back, the colorings counted.
  const here = datasetPage({ id: 'dataset-a', name: 'Dataset A', fields: { ...A_FIELDS, CD3E: [] } });
  await here.history.startHistory({ name: 'Mine' });
  const file = await opened();
  const eager = await file.readEager();
  const imported = await here.history.importHistories(eager.history, { file: 'annotation.cellucid-session', values: eager.values, rest: () => file.readRest(), stamps });
  assert.deepEqual(imported.foreign, [{ reason: sentence, steps: 2 }]);
  assert.deepEqual(here.state.colors, { by: 'CD3E' });
  // The first coloring deleted: the coloring after it would be applied again, and is flagged instead.
  here.calls.length = 0;
  const deleted = await here.history.deleteStep('s1');
  assert.deepEqual(deleted.flagged, [{ step: 's5', reason: sentence }]);
  assert.deepEqual(here.calls, []);
});

test('reading a plan cancels its source on a failure and on a stop', async () => {
  const cancelled = [];
  const source = failAt => ({
    readEager: async () => {
      if (failAt === 'eager') throw new Error('eager failed');
      return {
        history: {
          activeHistory: 't', histories: [{
            id: 't', name: 'T', dataset: null, rootId: 's0', headId: 's0', mainBranch: 'b0',
            branches: [{ id: 'b0', name: 'Main', base: null, tip: 's0' }],
            steps: [{ id: 's0', parent: null, kind: 'root', type: null, label: 'Opened' }],
          }],
        },
      };
    },
    readRest: async () => {
      if (failAt === 'rest') throw new Error('rest failed');
      return { values: new Map(), chats: [], journals: [], params: [] };
    },
    cancel: async reason => { cancelled.push(reason?.message ?? String(reason)); },
  });
  await assert.rejects(readReplayPlan(source('eager')), /eager failed/);
  await assert.rejects(readReplayPlan(source('rest')), /rest failed/);
  const controller = new AbortController();
  controller.abort(new Error('stopped'));
  await assert.rejects(readReplayPlan(source(null), { signal: controller.signal }), /stopped/);
  assert.deepEqual(cancelled, ['eager failed', 'rest failed', 'stopped']);
  const plan = await readReplayPlan(source(null));
  assert.deepEqual(plan.steps, []);
  assert.equal(plan.name, 'Replay of T');
});

test('a modality\'s arrays a replayed step made under other keys are named so by the steps after it, as they name them', () => {
  const remove = computeActions.find(definition => definition.type === 'compute.remove');
  // A QC result of the modality rna, recorded under its usual keys and made here under the next number.
  const recorded = { arrays: [{ slot: 'obs', key: 'total_counts', modality: 'rna' }, { slot: 'var', key: 'n_cells_by_counts', modality: 'rna' }, { slot: 'uns', key: 'qc' }] };
  const made = { arrays: [{ slot: 'obs', key: 'total_counts_2', modality: 'rna' }, { slot: 'var', key: 'n_cells_by_counts_2', modality: 'rna' }, { slot: 'uns', key: 'qc_2' }] };
  assert.deepEqual(arraysOfOutcome(made), made.arrays, 'kept as the step named them');
  const mapping = mappingWithArrays(null, recorded, made);
  assert.deepEqual(mapping.arrays, [
    { slot: 'obs', from: 'rna:total_counts', to: 'rna:total_counts_2' },
    { slot: 'var', modality: 'rna', from: 'n_cells_by_counts', to: 'n_cells_by_counts_2' },
    { slot: 'uns', from: 'qc', to: 'qc_2' },
  ], 'a column of the cells as the dataset presents it; a gene column with its modality');
  assert.deepEqual(mapParams(remove, { result: 'obs/rna:total_counts' }, mapping), { result: 'obs/rna:total_counts_2' });
  assert.deepEqual(mapParams(remove, { result: 'rna:var/n_cells_by_counts' }, mapping), { result: 'rna:var/n_cells_by_counts_2' });
  // The dataset's own column of that name, and another modality's, are other arrays.
  assert.deepEqual(mapParams(remove, { result: 'obs/total_counts' }, mapping), { result: 'obs/total_counts' });
  assert.deepEqual(mapParams(remove, { result: 'adt:var/n_cells_by_counts' }, mapping), { result: 'adt:var/n_cells_by_counts' });
  // Outputs of another modality say nothing of which became which.
  assert.equal(mappingWithArrays(null, recorded, { arrays: made.arrays.map(entry => ({ ...entry, modality: entry.modality === undefined ? undefined : 'adt' })) }), null);
});

/** One page whose fields the person renames, and their categories, as the app's own definitions name them; `applied`: what earlier applies to its dataset renamed. */
function labeledPage({ id, columns, applied = [], locked = [] }) {
  const state = { columns: structuredClone(columns), deleted: {}, hidden: [] };
  const domains = createDomainRegistry();
  domains.provide('field-overlays', { capture: () => structuredClone({ columns: state.columns, deleted: state.deleted }), restore: value => Object.assign(state, structuredClone(value)) });
  domains.provide('filters', { capture: () => [...state.hidden], restore: value => { state.hidden = [...value]; } });
  for (const missing of domains.missing()) domains.provide(missing, { capture: () => null, restore: () => {} });
  const types = ['field.rename', 'field.duplicate', 'field.cut', 'field.combine', 'category.rename', 'category.merge', 'filter.category.visibility'];
  const dispatcher = createActionDispatcher({ catalog: createActionCatalog([...fieldActions, ...filterActions].filter(({ type }) => types.includes(type))) });
  const columnOf = ({ key }) => {
    if (Object.hasOwn(state.columns, key)) return state.columns[key];
    throw new ActionRefused(`There is no field "${key}".`, { code: 'no-such-field', missing: { kind: 'field', name: key, field: null } });
  };
  const placeOf = (field, category) => {
    const place = columnOf(field).indexOf(category);
    if (place >= 0) return place;
    throw new ActionRefused(`"${field.key}" has no category "${category}".`, { code: 'no-such-category', missing: { kind: 'category', name: category, field: field.key } });
  };
  const freeName = name => (Object.hasOwn(state.columns, name) ? freeName(`${name} 2`) : name);
  const refuse = (yes, code) => { if (yes) throw new ActionRefused(`Refused: ${code}.`, { code }); };
  dispatcher.provide('field.rename', ({ field, name }) => {
    columnOf(field);
    if (field.key === name) return null;
    refuse(Object.hasOwn(state.columns, name), 'field-name-taken');
    state.columns = Object.fromEntries(Object.entries(state.columns).map(([key, labels]) => [key === field.key ? name : key, labels]));
    return { name };
  });
  dispatcher.provide('field.duplicate', ({ field, name }) => {
    const made = freeName(name ?? `${field.key} (copy)`);
    state.columns = { ...state.columns, [made]: [...columnOf(field)] };
    return { name: made };
  });
  dispatcher.provide('field.cut', ({ field, edges }) => {
    const made = freeName(`${field.key} (cut)`);
    state.columns = { ...state.columns, [made]: ['low', 'high'] };
    return { name: made, edges, cells: [1, 1], without: 0 };
  });
  dispatcher.provide('field.combine', ({ fields, name }) => {
    const [first, second] = fields.map(columnOf);
    const made = freeName(name ?? fields.map(({ key }) => key).join(' · '));
    state.columns = { ...state.columns, [made]: first.flatMap(left => second.map(right => `${left} · ${right}`)) };
    return { name: made, categories: state.columns[made].length, without: 0 };
  });
  dispatcher.provide('category.rename', ({ field, category, name }) => {
    const place = placeOf(field, category);
    if (category === name) return null;
    refuse(columnOf(field).includes(name) || locked.includes(field.key), 'category-name-taken');
    state.columns = { ...state.columns, [field.key]: columnOf(field).with(place, name) };
    return { name };
  });
  dispatcher.provide('category.merge', ({ field, category, into, label }) => {
    const [from, to] = [placeOf(field, category), placeOf(field, into)];
    const merged = label ?? `${category} + ${into}`;
    const made = freeName(`${field.key} (edited)`);
    const { [field.key]: whole, ...rest } = state.columns;
    state.columns = { ...rest, [made]: whole.with(to, merged).toSpliced(from, 1) };
    state.deleted = { ...state.deleted, [field.key]: whole };
    return { name: made, merged, in_place: false };
  });
  dispatcher.provide('filter.category.visibility', ({ field, categories }) => {
    categories.forEach(category => placeOf(field, category));
    state.hidden = [...state.hidden, ...categories.map(category => `${field.key}: ${category}`)];
    return { shown: 1 };
  });
  let t = 1000;
  const history = createHistoryController({
    dispatcher, domains, dataset: { id, name: id, cellOrder: null }, now: () => ++t,
    newHistoryId: () => `t-00000000-0000-4000-8000-${String(++historyNumber).padStart(12, '0')}`,
    renamedHere: async () => ({ columns: Object.keys(state.columns), applied }),
  });
  return { state, dispatcher, history };
}

/** A history recorded on the dataset as it was: `steps` as `[type, params]`, a field named by its key alone. */
async function labeledHistory(columns, steps) {
  const page = labeledPage({ id: 'as-it-was', columns });
  await page.history.startHistory({ name: 'Labels' });
  for (const [type, { field, ...params }] of steps) await page.dispatcher.dispatch(type, { field: { source: 'obs', key: field }, ...params });
  return page;
}

const renamedCategory = (column, from, to) => ({ kind: 'category', column, from, to });
const renamedColumn = (from, to) => ({ kind: 'column', column: null, from, to });

/** `recorded` replayed on a dataset that holds `columns` since the applies `renames`, each of `history` (its own by default). */
async function replayedOn(recorded, columns, renames, { history = recorded.history.active.id, plan = {}, locked = [] } = {}) {
  const applied = renames.map((renamed, index) => ({ history, step: `s${index + 1}`, branch: 'b0', renamed }));
  const page = labeledPage({ id: 'as-it-is', columns, applied, locked });
  await page.history.startHistory({ name: 'Mine' });
  const { report } = await page.history.replay({ ...replayPlanOf(recorded.history.snapshot()), ...plan });
  return { columns: page.state.columns, hidden: page.state.hidden, outcomes: report.map(({ outcome }) => outcome), start: page.history.active.start };
}

test('a history replayed on a dataset that holds an earlier apply\'s names finds each column and category by what it is called there', async () => {
  const recorded = await labeledHistory({ cluster: ['a', 'b', 'c'], donor: ['d1'] }, [
    ['filter.category.visibility', { field: 'cluster', categories: ['b'], visible: false }],
    ['category.rename', { field: 'cluster', category: 'b', name: 'B' }],
    ['field.rename', { field: 'cluster', name: 'cell_type' }],
    ['category.rename', { field: 'cell_type', category: 'B', name: 'Bee' }],
    ['filter.category.visibility', { field: 'cell_type', categories: ['Bee', 'c'], visible: false }],
  ]);
  // Applied at its second step, at its third, at its last, and at its last with another history's names since.
  const asOf2 = await replayedOn(recorded, { cluster: ['a', 'B', 'c'], donor: ['d1'] }, [[renamedCategory('cluster', 'b', 'B')]]);
  const asOf3 = await replayedOn(recorded, { cell_type: ['a', 'B', 'c'], donor: ['d1'] }, [[renamedColumn('cluster', 'cell_type'), renamedCategory('cell_type', 'b', 'B')]]);
  const asOf5 = await replayedOn(recorded, { cell_type: ['a', 'Bee', 'c'], donor: ['d1'] }, [[renamedColumn('cluster', 'cell_type'), renamedCategory('cell_type', 'b', 'Bee')]]);
  const since = await replayedOn(recorded, { type: ['a', 'Bees', 'C'], donor: ['d1'] }, [
    [renamedColumn('cluster', 'cell_type'), renamedCategory('cell_type', 'b', 'Bee')],
    [renamedColumn('cell_type', 'type'), renamedCategory('type', 'Bee', 'Bees'), renamedCategory('type', 'c', 'C')],
  ], { history: 't-another' });
  assert.deepEqual(asOf2.hidden, ['cluster: B', 'cell_type: Bee', 'cell_type: c']);
  assert.deepEqual(asOf3.hidden, ['cell_type: B', 'cell_type: Bee', 'cell_type: c']);
  assert.deepEqual(asOf5.hidden, ['cell_type: Bee', 'cell_type: Bee', 'cell_type: c']);
  assert.deepEqual(since.hidden, ['type: Bees', 'cell_type: Bee', 'cell_type: C'], 'what no step names keeps its name');
  for (const { columns, outcomes } of [asOf2, asOf3, asOf5]) {
    assert.deepEqual(columns, { cell_type: ['a', 'Bee', 'c'], donor: ['d1'] });
    assert.equal(outcomes.includes('unmatched'), false);
  }
  assert.deepEqual(since.columns, { cell_type: ['a', 'Bee', 'C'], donor: ['d1'] });
  assert.equal(asOf2.start.mapping, null, 'the names found are worked out by each replay, no mapping of the person\'s');
});

test('names swapped by an earlier apply are read as they were, and a name with two readings matches nothing', async () => {
  const swap = [
    ['category.rename', { field: 'cluster', category: 'a', name: 'x' }],
    ['category.rename', { field: 'cluster', category: 'b', name: 'a' }],
    ['category.rename', { field: 'cluster', category: 'x', name: 'b' }],
    ['filter.category.visibility', { field: 'cluster', categories: ['a'], visible: false }],
  ];
  const recorded = await labeledHistory({ cluster: ['a', 'b'] }, swap);
  const swapped = await replayedOn(recorded, { cluster: ['b', 'a'] }, [[renamedCategory('cluster', 'a', 'b'), renamedCategory('cluster', 'b', 'a')]]);
  assert.deepEqual(swapped.columns, { cluster: ['b', 'a'] }, 'not swapped back');
  assert.deepEqual(swapped.hidden, ['cluster: a']);

  // Two applies since the history began, each of which it may speak of: `a` was the first category, then the second.
  const twice = await labeledHistory({ cluster: ['a', 'b'] }, [['filter.category.visibility', { field: 'cluster', categories: ['a'], visible: false }]]);
  const { outcomes, hidden } = await replayedOn(twice, { cluster: ['one', 'two'] }, [
    [renamedCategory('cluster', 'a', 'one'), renamedCategory('cluster', 'b', 'a')], [renamedCategory('cluster', 'a', 'two')],
  ], { history: 't-another' });
  assert.deepEqual([outcomes, hidden], [['unmatched'], []]);
});

test('a rename that is refused where its category is leaves the steps after it that category, by the name it keeps; one that finds nothing leaves them their own names', async () => {
  const recorded = await labeledHistory({ cluster: ['a', 'b'] }, [
    ['category.rename', { field: 'cluster', category: 'b', name: 'Bee' }],
    ['filter.category.visibility', { field: 'cluster', categories: ['Bee'], visible: false }],
  ]);
  const taken = await replayedOn(recorded, { cluster: ['Bee', 'b'] }, []);
  assert.deepEqual([taken.outcomes, taken.hidden], [['unmatched', 'applied'], ['cluster: b']]);
  const chosen = await replayedOn(recorded, { cluster: ['Bee', 'b'] }, [], { plan: { mapping: { fields: [], genes: [], categories: [{ field: 'cluster', from: 'Bee', to: 'Bee' }] } } });
  assert.deepEqual(chosen.hidden, ['cluster: Bee'], 'the person\'s choice stands');
  const curated = await replayedOn(recorded, { cluster: ['a', 'Bee'] }, []);
  assert.deepEqual([curated.outcomes, curated.hidden], [['unmatched', 'applied'], ['cluster: Bee']]);
});

test('a field a replayed step makes of one called otherwise is found by its name there, its categories too', async () => {
  const recorded = await labeledHistory({ cluster: ['a', 'b', 'c'] }, [
    ['category.merge', { field: 'cluster', category: 'a', into: 'b' }],
    ['filter.category.visibility', { field: 'cluster (edited)', categories: ['a + b', 'c'], visible: false }],
    ['field.duplicate', { field: 'cluster (edited)' }],
    ['filter.category.visibility', { field: 'cluster (edited) (copy)', categories: ['c'], visible: false }],
  ]);
  const { outcomes, hidden } = await replayedOn(recorded, { cell_type: ['a', 'B', 'C'] }, [
    [renamedColumn('cluster', 'cell_type'), renamedCategory('cell_type', 'b', 'B'), renamedCategory('cell_type', 'c', 'C')],
  ]);
  assert.deepEqual(outcomes, ['applied', 'applied', 'applied', 'applied']);
  assert.deepEqual(hidden, ['cell_type (edited): a + B', 'cell_type (edited): C', 'cell_type (edited) (copy): C']);
});

test('a replayed combination is of the columns as they are called there, and is found by its name there', async () => {
  const recorded = labeledPage({ id: 'as-it-was', columns: { cluster: ['a', 'b'], arm: ['x'] } });
  await recorded.history.startHistory({ name: 'Labels' });
  await recorded.dispatcher.dispatch('field.combine', { fields: ['cluster', 'arm'].map(key => ({ source: 'obs', key })) });
  await recorded.dispatcher.dispatch('filter.category.visibility', { field: { source: 'obs', key: 'cluster · arm' }, categories: ['b · x'], visible: false });
  const there = await replayedOn(recorded, { cell_type: ['a', 'b'], arm: ['x'] }, [[renamedColumn('cluster', 'cell_type')]]);
  assert.deepEqual([there.outcomes, there.hidden], [['applied', 'applied'], ['cell_type · arm: b · x']]);
  // A category called otherwise there gives a combination called otherwise: the step that named it is told, never guessed.
  const other = await replayedOn(recorded, { cluster: ['a', 'B'], arm: ['x'] }, [[renamedCategory('cluster', 'b', 'B')]]);
  assert.deepEqual([other.outcomes, other.columns['cluster · arm'], other.hidden], [['applied', 'unmatched'], ['a · x', 'B · x'], []]);
});

test('the ranges a replayed step cuts from a gene are found as the column they are there', async () => {
  const recorded = labeledPage({ id: 'as-it-was', columns: { cluster: ['a'] } });
  await recorded.history.startHistory({ name: 'Labels' });
  await recorded.dispatcher.dispatch('field.cut', { field: { source: 'var', key: 'CD3E' }, edges: [0] });
  await recorded.dispatcher.dispatch('filter.category.visibility', { field: { source: 'obs', key: 'CD3E (cut)' }, categories: ['low'], visible: false });
  // The dataset there has a column of that name already.
  const { outcomes, hidden } = await replayedOn(recorded, { cluster: ['a'], 'CD3E (cut)': ['low', 'high'] }, []);
  assert.deepEqual([outcomes, hidden], [['applied', 'applied'], ['CD3E (cut) 2: low']]);
});

/**
 * A page whose Marker genes take groups of the fields `columns`, `groupBy`
 * the one they are of as it opens (by its colors, or its name).
 */
function markersPage({ id, columns, groupBy }) {
  const settings = { options: { groupBy, testGroups: { mode: 'all' }, minCells: 10 } };
  const state = { analysis: { docked: { modes: { genesPanel: { settings } } }, windows: [] } };
  const optionsNow = () => state.analysis.docked.modes.genesPanel.settings.options;
  const domains = createDomainRegistry();
  domains.provide('analysis', { capture: () => structuredClone(state.analysis), restore: value => { state.analysis = structuredClone(value); } });
  for (const missing of domains.missing()) domains.provide(missing, { capture: () => null, restore: () => {} });
  const dispatcher = createActionDispatcher({ catalog: createActionCatalog(analysisActions.filter(({ type }) => type === 'analysis.markers.set')) });
  dispatcher.provide('analysis.markers.set', ({ options }) => {
    const next = { ...optionsNow(), ...options };
    if (!Object.hasOwn(columns, next.groupBy)) throw new ActionRefused(`There is no field "${next.groupBy}".`, { code: 'no-such-field', missing: { kind: 'field', name: next.groupBy, field: null } });
    const gone = (next.testGroups.ids ?? []).find(name => !columns[next.groupBy].includes(name));
    if (gone !== undefined) throw new ActionRefused(`"${next.groupBy}" has no category "${gone}".`, { code: 'no-such-category', missing: { kind: 'category', name: gone, field: next.groupBy } });
    Object.assign(optionsNow(), options);
    return { changed: Object.keys(options).join(', ') };
  });
  let t = 1000;
  const history = createHistoryController({
    dispatcher, domains, dataset: { id, name: id, cellOrder: null }, now: () => ++t,
    newHistoryId: () => `t-00000000-0000-4000-8000-${String(++historyNumber).padStart(12, '0')}`,
  });
  return { optionsNow, dispatcher, history };
}

const testing = (...ids) => ({ options: { testGroups: { mode: 'subset', ids } } });

test('groups of an analysis are looked for in the field they were chosen of, whichever field it shows on the other dataset; the field, then the group, can be chosen in the report', async () => {
  const a = markersPage({ id: 'dataset-a', columns: { cell_type: ['T cell', 'B cell'], leiden: ['0', '1'] }, groupBy: 'cell_type' });
  await a.history.startHistory({ name: 'Groups' });
  await a.dispatcher.dispatch('analysis.markers.set', testing('T cell'));
  await a.dispatcher.dispatch('analysis.markers.set', { options: { minCells: 5 } });
  const plan = replayPlanOf(a.history.snapshot());
  const replayedOnto = async (page, mapping = null) => {
    const { report } = await page.history.replay({ ...plan, ...(mapping === null ? {} : { mapping }) });
    return report.map(({ outcome, missing }) => (missing == null ? outcome : missing));
  };

  // Here the analysis opens on another field, which has a "T cell" of its own.
  const b = markersPage({ id: 'dataset-b', columns: { lineage: ['T cell', 'other'], cell_type: ['B cell', 'T cell'] }, groupBy: 'lineage' });
  await b.history.startHistory({ name: 'Mine' });
  assert.deepEqual(await replayedOnto(b), ['applied', 'applied']);
  assert.deepEqual(b.optionsNow(), { groupBy: 'cell_type', testGroups: { mode: 'subset', ids: ['T cell'] }, minCells: 5 });
  const [, step] = b.history.active.steps.values();
  assert.deepEqual(step.params.options, { groupBy: 'cell_type', testGroups: { mode: 'subset', ids: ['T cell'] } }, 'the step says the field it set');

  // Neither the field nor its category has its name here: each is offered in turn.
  const c = markersPage({ id: 'dataset-c', columns: { lineage: ['T cell', 'other'], celltype: ['T lymphocyte', 'B cell'] }, groupBy: 'lineage' });
  await c.history.startHistory({ name: 'Mine' });
  const field = { kind: 'field', name: 'cell_type', field: null };
  assert.deepEqual(await replayedOnto(c), [field, 'applied']);
  const named = mappingWith(null, [{ missing: field, to: 'celltype' }]);
  const category = { kind: 'category', name: 'T cell', field: 'celltype' };
  assert.deepEqual(await replayedOnto(c, named), [category, 'unchanged']);
  assert.deepEqual(await replayedOnto(c, mappingWith(named, [{ missing: category, to: 'T lymphocyte' }])), ['applied', 'unchanged']);
  assert.deepEqual(c.optionsNow(), { groupBy: 'celltype', testGroups: { mode: 'subset', ids: ['T lymphocyte'] }, minCells: 5 });
});

test('groups of an analysis stay those of their field where the step that set the field is deleted', async () => {
  const page = markersPage({ id: 'dataset-a', columns: { lineage: ['T cell', 'other'], cell_type: ['T cell', 'B cell'] }, groupBy: 'lineage' });
  await page.history.startHistory({ name: 'Groups' });
  const { step } = await page.dispatcher.dispatch('analysis.markers.set', { options: { groupBy: 'cell_type' } });
  await page.dispatcher.dispatch('analysis.markers.set', testing('T cell'));
  await page.history.deleteStep(step.id);
  assert.deepEqual(page.optionsNow(), { groupBy: 'cell_type', testGroups: { mode: 'subset', ids: ['T cell'] }, minCells: 10 });
});

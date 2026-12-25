/**
 * A reason Run cannot start may be a read still under way ("Reading the
 * groups…"). The Run row says that to a person until it goes. An agent or a
 * notebook runs right after setting the options, and is not refused with that
 * sentence when the read has not ended: a run waits for the read, and refuses only
 * with a reason a read cannot change.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { DEAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/de-analysis-ui.js';
import { GenesPanelUI } from '../assets/js/app/analysis/ui/analysis-types/genes-panel-ui.js';
import { everyCellShown } from './helpers/every-cell-shown.mjs';
import { runForm } from './helpers/run-form.mjs';
import { awaitWithSignal, cancelled } from '../assets/js/utils/abort.js';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const turn = () => new Promise(resolve => setImmediate(resolve));

/** A dataset that holds every field an option names: Run's reasons here are the reads', never a field that is gone. */
const HOLDS_EVERY_FIELD = Object.freeze({ state: everyCellShown(), getVariableInfo: (type, key) => (type === 'categorical_obs' ? { key } : null), matrixToRead: matrix => matrix, geneCellsNow: () => null });

function running(ui, options) {
  const ran = [];
  ui._requireOptions = () => options;
  Object.assign(ui, {
    _lastResult: null, _leftOutResult: null,
    _takesCellSample: () => false, _cellsSaid: () => ({ pages: [], visible: null }),
    _arraysRead: () => [], _currentProvenance: async () => ({}), _openCells: () => null, _updateRunRow: () => {},
    computeRun: async () => { ran.push('ran'); },
    landRun: async () => {},
  });
  return ran;
}

function markers(described) {
  const ui = Object.create(GenesPanelUI.prototype);
  Object.assign(ui, {
    dataLayer: HOLDS_EVERY_FIELD,
    _isDestroyed: false,
    _options: null,
    _groups: ui._holdGroups(),
    _groupState: { key: null, described: null, pending: null },
    _highlightRevision: 0,
    _notifications: { error: () => {} },
    _refreshOptionsContext: () => {},
    _ensureController: () => ({
      scopeOf: () => null,
      describeGroups: () => described.promise,
      plan: () => ({ blocker: null, testedCount: 2 }),
    }),
  });
  return ui;
}

const MARKERS = Object.freeze({ groupBy: 'cell_type', cells: 'all' });

test('markers run right after their options wait for the groups, then run', async () => {
  const described = deferred();
  const ui = markers(described);
  const ran = running(ui, MARKERS);
  const run = runForm(ui);
  await turn();
  assert.deepEqual(ran, [], 'nothing runs while the groups are read');
  described.resolve({ groups: [] });
  assert.equal(await run, null);
  assert.deepEqual(ran, ['ran']);
});

test('an analysis unmade while its groups are read waits for them no longer', async () => {
  // Made for a read alone (what an agent's run would take), it is unmade before its groups are there, and never takes them.
  const described = deferred();
  const ui = markers(described);
  const ready = ui.readyToRun(null, MARKERS);
  await turn();
  ui._isDestroyed = true;
  described.resolve({ groups: [] });
  assert.equal(await ready, null);
});

test('while genes are read for no cell yet, groups are counted on every open cell; then on the cells genes are read for', async () => {
  const ui = markers(deferred());
  let sample = { cells: 0, of: 4 };
  const counted = [];
  ui.dataLayer = { ...HOLDS_EVERY_FIELD, geneCellsNow: () => (sample.cells === 0 ? undefined : sample) };
  ui._ensureController = () => ({
    scopeOf: () => null,
    describeGroups: async (_field, _scope, read) => { counted.push(read?.sample ?? null); return { groups: [], whole: [], unread: [] }; },
  });
  const described = async () => {
    ui._loadGroups(MARKERS);
    await ui._groupRead;
    return ui._groupState.key === ui._groupKey(MARKERS);
  };
  assert.equal(await described(), true);
  sample = { cells: 3, of: 4 };
  assert.notEqual(ui._groupState.key, ui._groupKey(MARKERS), 'the groups counted before are of other cells');
  assert.equal(await described(), true);
  assert.deepEqual(counted, [null, { cells: 3, of: 4 }]);
});

test('a run asked for before the genes are read is of the cells there were then, and reads them once the genes are there', async () => {
  const arrival = deferred();
  const steps = [];
  const done = [];
  const ui = markers(deferred());
  const job = { signal: new AbortController().signal, step: name => { steps.push(name); }, cancel: () => {}, running: true };
  const ran = running(ui, MARKERS);
  delete ui.computeRun;
  Object.assign(ui, {
    dataLayer: { ...HOLDS_EVERY_FIELD, whenGenesHeld: () => arrival.promise, holdInputs: () => null },
    _stepsRun: null, _runRow: null,
    _runBlockerNow: () => null,
    _startAnalysisRequest: () => 1,
    _claimBusy: () => () => {},
    _startAnalysisJob: () => job,
    _isCurrentAnalysisRequest: () => true,
    _cellsNow: () => { done.push('cells taken'); return { inPass: () => null }; },
    _runAnalysisImpl: async () => { done.push('reads'); return { data: {} }; },
    _withShownLook: result => result,
  });
  const run = ui.takeRun().then(taken => ui.computeRun(taken, { signal: job.signal, onEnd: () => {} }));
  await turn();
  assert.deepEqual(steps, ['Reading the matrix']);
  assert.deepEqual(done, ['cells taken'], 'nothing is read while genes are read for no cell');
  arrival.resolve();
  await run;
  assert.deepEqual([done, ran], [['cells taken', 'reads'], []]);
});

test('a run asked for while the genes a person gave wait for their names is of those genes', async () => {
  const names = deferred();
  let options = MARKERS;
  const ui = markers({ promise: Promise.resolve({ groups: [] }) });
  ui.dataLayer = { ...HOLDS_EVERY_FIELD, deletedGeneKeys: () => new Set(), geneDeletion: () => null, holdsGene: () => true, holdInputs: () => null };
  const ran = running(ui, MARKERS);
  ui._requireOptions = () => options;
  let naming = { key: 'onlyGenesList', read: names.promise };
  ui._optionsForm = { naming: () => naming };
  assert.equal(ui.runBlocker(), 'Reading the gene names…');
  const run = ui.takeRun();
  await turn();
  assert.deepEqual(ran, []);
  options = { ...MARKERS, onlyGenesList: { name: 'Gene list', genes: ['MS4A1'] } };
  naming = null;
  names.resolve();
  assert.deepEqual((await run).form, options);
  assert.equal(ui.runBlocker(), null);
});

test('groups that cannot be read refuse the run with why', async () => {
  const described = deferred();
  const ui = markers(described);
  const ran = running(ui, MARKERS);
  const run = runForm(ui);
  await turn();
  described.reject(new Error('the read failed'));
  assert.equal((await run).code, 'analysis-run-blocked');
  assert.deepEqual(ran, []);
});

test('a stop while the groups are read ends the wait and runs nothing', async () => {
  const ui = markers(deferred());
  const ran = running(ui, MARKERS);
  const stop = new AbortController();
  const run = runForm(ui, { signal: stop.signal });
  await turn();
  stop.abort(new DOMException('stopped', 'AbortError'));
  assert.equal(await run, stop.signal.reason);
  assert.deepEqual(ran, []);
});

test('differential expression run right after its options waits for the categories', async () => {
  const described = deferred();
  const ui = Object.create(DEAnalysisUI.prototype);
  Object.assign(ui, {
    dataLayer: HOLDS_EVERY_FIELD,
    _fields: new Map(),
    _fieldFailures: new Map(),
    _pendingFields: new Set(),
    _fieldReads: new Set(),
    _categoryReads: new Map(),
    _groups: ui._holdGroups(),
    _resolvedGroups: null,
    _laidOut: null,
    _counted: new Map(),
    _highlightRevision: 0,
    _isDestroyed: false,
    _notifications: { error: () => {} },
    _refreshOptionsContext: () => {},
    _openCells: () => null,
    _helperController: () => ({ describeGroups: () => described.promise }),
  });
  const options = {
    compare: 'categories', field: 'cluster',
    categoriesA: { mode: 'some', ids: ['a'] }, categoriesB: { mode: 'some', ids: ['b'] },
    within: 'all', withinField: '', withinCategories: { mode: 'all', ids: [] },
    pageA: '', pageB: '', replicates: '',
  };
  const ran = running(ui, options);
  const run = runForm(ui);
  await turn();
  assert.deepEqual(ran, [], 'nothing runs while the categories are read');
  described.resolve({ codes: Uint8Array.of(0, 1, 0, 1), categories: ['a', 'b'], groups: [{ optionId: 'a' }, { optionId: 'b' }] });
  assert.equal(await run, null);
  assert.deepEqual(ran, ['ran']);
});

test('a run that ends without a result is said as stopped or canceled, never as one that changed nothing', async () => {
  const waiting = () => {
    const ui = markers(deferred());
    const jobs = [];
    Object.assign(ui, {
      _lastResult: null, _provisional: null, _runRow: null, _stepsRun: null, _activeAnalysisRequestId: null,
      _runAnalysisImpl: () => new Promise(() => {}),
      _startAnalysisRequest: () => { ui._activeAnalysisRequestId = 1; return 1; },
      _isCurrentAnalysisRequest: id => ui._activeAnalysisRequestId === id,
      _finishAnalysisRequest: () => { ui._activeAnalysisRequestId = null; },
      _claimBusy: () => () => {},
      _drawOnceShown: () => {},
      _takesCellSample: () => false,
      _startAnalysisJob: () => {
        const stop = new AbortController();
        const job = { running: true, signal: stop.signal, step() {}, cancel() { job.running = false; ui._activeAnalysisRequestId = null; stop.abort(cancelled('user', 'Canceled')); } };
        ui._runAnalysisImpl = () => awaitWithSignal(new Promise(() => {}), stop.signal);
        jobs.push(job);
        return job;
      },
    });
    const taken = { options: MARKERS, form: MARKERS, held: { inPass: () => null }, cells: null, openCells: 0, makes: null, computedOn: Promise.resolve({}) };
    return { ui, jobs, run: signal => ui.computeRun(taken, { signal, onEnd: () => {} }) };
  };
  const said = error => {
    assert.equal(error.name, 'AbortError');
    assert.equal(error.kind, 'user');
    return true;
  };
  // Stopped by its caller (an agent's Stop) while it ran, and by a person (Cancel in the panel).
  const stopped = waiting();
  const stop = new AbortController();
  const byCaller = stopped.run(stop.signal);
  await turn();
  stop.abort(new DOMException('The person stopped Claude.', 'AbortError'));
  await assert.rejects(byCaller, said);
  const canceled = waiting();
  const byPerson = canceled.run(new AbortController().signal);
  await turn();
  canceled.jobs[0].cancel();
  await assert.rejects(byPerson, said);
  assert.equal(canceled.ui._lastResult, null);
});

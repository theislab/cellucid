/**
 * An analysis action stopped while the work it set off runs ends promptly as
 * a cancellation, and that work stops with it.
 *
 * The dispatcher waits for a stopped action to end before it puts back what
 * the action changed (never a half-made change), so an action that waits on
 * work not tied to its signal holds every later history move and every
 * action on its domains for as long as that work runs. The analyses'
 * changes wait for what they set off (`whenSettled`: a redraw, an update
 * after its delay, a run reading thousands of genes) so that the step holds
 * it; `analysis.run` waits for the open cells and the gene sample to settle
 * before its job exists, and a Stop then still reaches the run:
 *
 * - `whenSettled({signal})` / `whenWindowSettled(id, {signal})`: stopped,
 *   the analysis's work is stopped (its request invalidated: its job
 *   cancelled, an update in its delay dropped) and the wait throws why once
 *   that work has ended, so nothing it set off lands after the rollback;
 * - `takeRun({signal})`: stopped before its job exists, nothing runs;
 * - every analysis action, stopped while it waits, ends at once: each is
 *   called on an analysis that holds every wait open until its signal stops
 *   it (an action added later has no call here and fails until it has).
 *
 * No timers but the analysis's own zero-delay update: work is held open by
 * promises the test releases.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { deferred, makePage } from './history-fake-page.mjs';
import { analysisActions } from '../assets/js/app/actions/definitions/analysis.js';
import { installAnalysisActions } from '../assets/js/app/analysis/actions.js';
import { ANALYSIS_MODES } from '../assets/js/app/analysis/options/analysis-modes.js';
import { analysisRows, rowsOf } from '../assets/js/app/analysis/options/analysis-rows.js';
import { BaseAnalysisUI } from '../assets/js/app/analysis/ui/base-analysis-ui.js';
import { GenesPanelUI } from '../assets/js/app/analysis/ui/analysis-types/genes-panel-ui.js';
import { QuickInsights } from '../assets/js/app/analysis/ui/analysis-types/quick-insights-ui.js';
import { AnalysisWindowManager } from '../assets/js/app/analysis/ui/analysis-window-manager.js';
import { createRequestIdTracker } from '../assets/js/app/jobs/cancellable-job.js';
import { cancelled, isCancellation } from '../assets/js/utils/abort.js';
import { everyCellShown } from './helpers/every-cell-shown.mjs';
import { outcomeOf, staysPending } from './helpers/settles.mjs';
import { runStages } from './helpers/run-form.mjs';

const AGENT = Object.freeze({ origin: 'agent', agent: 'Claude', turn: 'turn-analysis' });
const STOP = () => cancelled('user', 'The person stopped Claude.');

/** The request machinery of a real analysis (`BaseAnalysisUI`), on `proto`. */
function analysisOn(proto, extra = {}) {
  const ui = Object.create(proto);
  Object.assign(ui, {
    _isDestroyed: false,
    _notifications: { error() {} },
    _analysisRequestTracker: createRequestIdTracker(),
    _activeAnalysisRequestId: null,
    _analysisInvalidationOwner: null,
    _isLoading: false,
    _interactiveTasks: new Set(),
    ...extra,
  });
  return ui;
}

/**
 * An analysis whose options live in the fake page's `analysis` domain
 * (`page.state.c`): setting them schedules an update (its delay 0) whose run
 * holds until `finish` resolves or its request is invalidated; a run that
 * finishes while still current writes its result (`c = 1000`).
 */
function heldAnalysis(page) {
  const finish = deferred();
  const started = deferred();
  const ui = analysisOn(BaseAnalysisUI.prototype);
  const runs = [];
  ui._runAnalysisIfValid = async scheduled => {
    const requestId = ui._startAnalysisRequest(scheduled);
    if (requestId === null) return;
    const ended = new Promise(resolve => {
      ui._registerAnalysisInvalidationCleanup(requestId, () => resolve('cancelled'));
      finish.promise.then(() => resolve('finished'));
    });
    runs.push('started');
    started.resolve();
    const how = await ended;
    runs.push(how);
    if (how === 'finished' && ui._isCurrentAnalysisRequest(requestId)) page.state.c = 1000;
    ui._finishAnalysisRequest(requestId);
  };
  Object.assign(ui, {
    isShown: () => true,
    describeRun: () => null,
    describeResult: () => null,
    getSelectedPages: () => [],
    getOptions: () => ({ minCells: page.state.c }),
    getOptionsNotRead: () => [],
    getPlotOptions: () => [],
    setOptions: ({ minCells }) => {
      page.state.c = minCells;
      ui._scheduleUpdate(0);
      return ['minCells'];
    },
    withFeaturesNamed: async options => ({ options, said: [] }),
    readCategoriesNamed: async () => {},
  });
  return { ui, runs, finish, started: started.promise };
}

function comparisonModuleOf(panelUi, windows) {
  return {
    dataLayer: { getPages: () => [{ id: 'p1', name: 'Page 1' }], getAvailableVariables: () => [] },
    getAnalysisWindowManager: () => windows,
    getRows: () => rowsOf(analysisRows()),
    getPanelUI: () => panelUi,
    readPanelUI: (_id, read) => read(panelUi),
    isUntouched: () => false,
    listPanelUIs: () => [],
    getOpenMode: () => 'genesPanel',
    openMode() {},
    closeOpenMode() {},
    locateUI: () => null,
    setChangeRecorder() {},
    setRunRequester() {},
    setFigureAdder() {},
    setComputedResults() {},
    setOpenDatasetDescriber() {},
    setHistoryReader() {},
  };
}

/** A fake page whose `analysis` domain is `state.c`, with the analysis actions installed on its dispatcher. */
async function analysisPage({ panel, windows = () => ({ listWindows: () => [] }) }) {
  const made = await makePage({
    extra: analysisActions,
    provide: (dispatcher, page) => {
      installAnalysisActions({
        actions: dispatcher,
        comparisonModule: comparisonModuleOf(panel(page), windows(page)),
        dockable: { place() {} },
        section: null,
        describeOpenDataset: () => null,
      });
    },
  });
  // A step to undo after the stopped action: the history must be free again.
  const s1 = await made.step('a.set', { v: 1 });
  return { ...made, s1 };
}

test('an analysis setting stopped while the update it set off runs ends at once, put back, its update stopped', async () => {
  let held = null;
  const { page, history, dispatcher } = await analysisPage({ panel: p => { held = heldAnalysis(p); return held.ui; } });
  const steps = history.active.steps.size;
  const setting = dispatcher.dispatch('analysis.markers.set', { options: { minCells: 5 } }, AGENT);
  await held.started;
  assert.equal(page.state.c, 5, 'the options were set and their update runs');
  const reason = STOP();
  assert.equal(dispatcher.stop({ turn: AGENT.turn }, reason), 1);
  // Not released: the action ends without its update's own end.
  const outcome = await outcomeOf(setting);
  assert.equal(outcome.error, reason);
  assert.equal(page.state.c, 0, 'put back');
  assert.deepEqual(held.runs, ['started', 'cancelled'], 'its update was stopped');
  assert.equal(history.active.steps.size, steps, 'no step');
  held.finish.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(page.state.c, 0, 'nothing of the stopped update lands later');
  // The history is free: a move runs.
  await dispatcher.dispatch('history.undo', {});
  assert.equal(page.state.a, 0);
  await dispatcher.idle();
});

test('an analysis window opened by a stopped action: its first update stops and the window goes', async () => {
  let window = null;
  const windows = page => {
    const entries = new Map();
    const manager = {
      _windows: entries,
      listWindows: () => [...entries.keys()].map((id, index) => ({ id, number: index + 1 })),
      windowNumberOf: id => [...entries.keys()].indexOf(id) + 1,
      copyFromEmbedded: () => {
        window = heldAnalysis(page);
        entries.set('w1', { ui: window.ui });
        // The new window is part of the analyses (the domain): what the rollback puts back.
        page.state.c = 77;
        window.ui._scheduleUpdate(0);
        return 'w1';
      },
    };
    manager.whenWindowSettled = AnalysisWindowManager.prototype.whenWindowSettled.bind(manager);
    return manager;
  };
  const { page, dispatcher } = await analysisPage({ panel: p => heldAnalysis(p).ui, windows });
  const opening = dispatcher.dispatch('analysis.open', { analysis: 'markers', window: true }, AGENT);
  while (window === null) await new Promise(resolve => setImmediate(resolve));
  await window.started;
  const reason = STOP();
  assert.equal(dispatcher.stop({ turn: AGENT.turn }, reason), 1);
  const outcome = await outcomeOf(opening);
  assert.equal(outcome.error, reason);
  assert.equal(page.state.c, 0, 'put back');
  assert.deepEqual(window.runs, ['started', 'cancelled']);
  window.finish.resolve();
  await dispatcher.dispatch('history.undo', {});
  assert.equal(page.state.a, 0, 'a history move runs after it');
});

test('a run stopped while it waits to start (the gene sample settling) never starts and ends at once', async () => {
  const hold = deferred();
  const holding = deferred();
  const started = [];
  const ui = analysisOn(GenesPanelUI.prototype, {
    _options: {},
    _lastResult: null,
    _shownJob: null,
    _requireOptions: () => ({}),
    _getRunBlocker: () => null,
    _updateRunRow: () => {},
    isShown: () => true,
    describeRun: () => null,
    describeResult: () => null,
    getSelectedPages: () => [],
    dataLayer: { state: everyCellShown(), holdGeneSample: () => { holding.resolve(); return hold.promise; } },
  });
  ui._groups = ui._holdGroups();
  ui._startAnalysisRequest = () => { started.push('request'); return null; };
  const { page, dispatcher } = await analysisPage({ panel: () => ui });
  const running = dispatcher.dispatch('analysis.run', { analysis: 'markers' }, AGENT);
  // The run waits for the gene sample to hold still (its job does not exist yet).
  await holding.promise;
  const reason = STOP();
  assert.equal(dispatcher.stop({ turn: AGENT.turn }, reason), 1);
  const outcome = await outcomeOf(running);
  assert.equal(outcome.error, reason);
  hold.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(started, [], 'no run started after the Stop');
  await dispatcher.dispatch('history.undo', {});
  assert.equal(page.state.a, 0, 'a history move runs after it');
});

test('Quick insights stopped while it settles: its own job is cancelled too', async () => {
  const ui = analysisOn(QuickInsights.prototype, { _currentRequestId: 0 });
  let cancelledJobs = 0;
  const jobEnded = deferred();
  ui._job = { cancel: () => { cancelledJobs++; jobEnded.resolve(); } };
  ui._trackInteractiveTask(jobEnded.promise, 'Quick insights update');
  const stop = new AbortController();
  const settling = ui.whenSettled({ signal: stop.signal });
  const reason = STOP();
  stop.abort(reason);
  const outcome = await outcomeOf(settling);
  assert.equal(outcome.error, reason);
  assert.ok(isCancellation(outcome.error));
  assert.equal(cancelledJobs, 1);
  assert.equal(ui._job, null);
});

test('an unstopped settle waits for the work and resolves; a settle with nothing under way resolves at once', async () => {
  const ui = analysisOn(BaseAnalysisUI.prototype);
  const work = deferred();
  ui._trackInteractiveTask(work.promise, 'Redraw');
  const stop = new AbortController();
  const settling = ui.whenSettled({ signal: stop.signal });
  assert.equal(await staysPending(settling), true, 'it waits for the work');
  work.resolve();
  assert.deepEqual(await outcomeOf(settling), { value: undefined });
  assert.deepEqual(await outcomeOf(analysisOn(BaseAnalysisUI.prototype).whenSettled()), { value: undefined });
});

test('a view change whose redraw fails is told so: the person by the toast, the action by its failure, and no step says it changed', async () => {
  const toasts = [];
  const broken = new TypeError('the redraw threw');
  const ui = analysisOn(BaseAnalysisUI.prototype, { _notifications: { error: message => toasts.push(message) } });
  // The settle waits for the redraw, then throws what it threw.
  let fail;
  ui._trackInteractiveTask(new Promise((_, reject) => { fail = reject; }), 'Marker genes view');
  const settling = ui.whenSettled();
  fail(broken);
  assert.equal((await outcomeOf(settling)).error, broken);
  assert.equal(toasts.length, 1);

  // Through the action, as an agent changes the marker heatmap: the change set off a redraw that throws.
  Object.assign(ui, {
    modeId: 'genesPanel',
    isShown: () => true,
    describeRun: () => null,
    describeResult: () => null,
    getSelectedPages: () => [],
    prepareView: () => () => {
      ui._trackInteractiveTask(Promise.reject(broken), 'Marker genes view');
      return true;
    },
  });
  const { history, dispatcher } = await analysisPage({ panel: () => ui });
  const steps = history.active.steps.size;
  const outcome = await outcomeOf(dispatcher.dispatch('analysis.view.set', { analysis: 'markers', view: { heatmap: { clusterGenes: true } } }, AGENT));
  assert.notEqual(outcome.error, undefined, 'the action is not answered "changed"');
  assert.equal(history.active.steps.size, steps, 'no step');
  assert.equal(toasts.length, 2, 'the person is told too');
});

/**
 * An analysis that holds every wait an action may start on it (`whenSettled`,
 * `computeRun`) open until that wait's signal stops it: a wait given no signal
 * ends only when the test lets it go (`held`, once the test has failed). `onWait`
 * hears each wait, and whether it was given a signal.
 */
function waitingAnalysis(modeId, onWait, held) {
  const until = (name, signal) => {
    onWait({ name, signal: signal !== undefined });
    if (signal === undefined) return new Promise(resolve => held.push(resolve));
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  };
  return {
    modeId,
    isShown: () => true,
    isRunning: () => false,
    describeRun: () => null,
    prepareDescription: ({ signal } = {}) => until('prepareDescription', signal),
    describeResult: () => ({ total: 0, columns: [], rows: [] }),
    drawAgain: () => Promise.resolve(),
    getLastResult: () => null,
    resultNeeded: () => 'It has no result yet; run it first (analysis_run).',
    getSelectedPages: () => [],
    getOptions: () => ({}),
    getOptionsNotRead: () => [],
    getPlotOptions: () => [],
    withFeaturesNamed: async options => ({ options, said: [] }),
    readCategoriesNamed: async () => {},
    setOptions: options => Object.keys(options),
    onPageSelectionChange() {},
    setFields: () => true,
    setPlot: () => true,
    prepareView: () => () => true,
    cancelRun: () => false,
    whenSettled: ({ signal } = {}) => until('whenSettled', signal),
    ...runStages(({ signal }) => until('computeRun', signal)),
  };
}

/** One call of each analysis action, its parameters as an agent gives them. */
const CALLS = Object.freeze({
  'analysis.open': [{ analysis: 'markers' }, { analysis: 'markers', window: true }],
  'analysis.close': [{}],
  'analysis.pages.set': [{ analysis: 'markers', pages: ['Page 1'] }],
  'analysis.quick.set': [{ categorical: [] }],
  'analysis.detailed.set': [{ plot: 'bar' }],
  'analysis.view.set': [{ analysis: 'markers', view: { heatmap: { colorscale: 'Viridis' } } }],
  'analysis.run': [{ analysis: 'markers' }],
  'analysis.cancel': [{ analysis: 'markers' }],
  'analysis.window.copy': [{ window: 1 }],
  'analysis.window.close': [{ window: 1 }],
  'analysis.window.place': [{ window: 1, left: 10, top: 10, width: 400, height: 300 }],
  'analysis.size.set': [{ analysis: 'markers', expanded: { width: 900, height: 600, optionsWidth: 260, footerHeight: 180, statsWidth: 320 } }],
  'analysis.window.collapse': [{ window: 1, collapsed: true }],
  'analysis.list': [{}],
  'analysis.redraw': [{ analysis: 'detailed' }],
  'analysis.result': [{ analysis: 'markers' }],
  'analysis.export': [{ analysis: 'markers' }],
  ...Object.fromEntries(ANALYSIS_MODES.filter(mode => mode.options !== null).flatMap(({ name }) => [
    [`analysis.${name}.set`, [{ options: {} }]],
    [`analysis.${name}.get`, [{}]],
  ])),
});

test('every analysis action stopped while it waits on the work it set off ends at once', async t => {
  const held = [];
  t.after(() => { for (const release of held) release(); });
  assert.deepEqual(Object.keys(CALLS).sort(), analysisActions.map(definition => definition.type).sort(), 'each action has a call here');
  let waited = 0;
  for (const [type, calls] of Object.entries(CALLS)) {
    for (const params of calls) {
      let heard;
      const waiting = new Promise(resolve => { heard = resolve; });
      const panel = waitingAnalysis('genesPanel', heard, held);
      const windowed = waitingAnalysis('genesPanel', heard, held);
      const windows = () => {
        const entry = { id: 'w1', number: 1, modeId: windowed.modeId, ui: windowed, details: { open: true }, title: 'Marker genes' };
        return {
          listWindows: () => [entry],
          windowNumberOf: () => 1,
          copyFromEmbedded: async () => 'w1',
          copyFromWindow: async () => 'w1',
          closeWindow: async () => {},
          whenWindowSettled: (id, { signal } = {}) => windowed.whenSettled({ signal }),
        };
      };
      // Only what is drawn can be drawn again.
      if (type === 'analysis.redraw') panel.getLastResult = () => ({});
      const { dispatcher } = await analysisPage({ panel: () => panel, windows });
      const acting = outcomeOf(dispatcher.dispatch(type, params, AGENT));
      // It ends by itself, or it waits on the analysis.
      const wait = await Promise.race([acting.then(() => null), waiting]);
      if (wait !== null) {
        waited++;
        assert.equal(wait.signal, true, `${type} ${JSON.stringify(params)}: its ${wait.name} is given the action's signal`);
        const reason = STOP();
        assert.equal(dispatcher.stop({ turn: AGENT.turn }, reason), 1);
        assert.equal((await acting).error, reason, `${type} ends as the stop says`);
      }
      await dispatcher.idle();
    }
  }
  assert.ok(waited >= 14, `the actions that wait were reached (${waited})`);
});

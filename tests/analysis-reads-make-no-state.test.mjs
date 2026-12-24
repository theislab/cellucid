/**
 * A read of the analyses makes no state. The panel makes a mode's analysis
 * on first use, and every mode it made is part of the `analysis` state
 * domain (`ComparisonModule.exportSessionState`), so a read that made one
 * changed the state with no step, which undo could not take back (undo of a
 * turn would leave `analysis` changed after `analysis.<mode>.get`). So:
 *
 * - every read of the analyses (effect `read`), every stop (effect `control`,
 *   `analysis.cancel`: no step either) and the run's estimate reach a mode
 *   through `ComparisonModule.readPanelUI`, which unmakes what it made in the
 *   same task, and never through the panel's maker `getPanelUI`;
 * - the comparison module's public `getUI` peeks (`peekUI`) and never makes,
 *   and one analysis reads another's results by peeking.
 *
 * The Chromium spec (`actions-settings-layout-analysis.spec.mjs`, "reading
 * an analysis makes no state") proves the same on the page, fingerprint by
 * fingerprint.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createActionCatalog } from '../assets/js/app/actions/catalog.js';
import { createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { ACTION_DEFINITIONS } from '../assets/js/app/actions/definitions/index.js';
import { installAnalysisActions } from '../assets/js/app/analysis/actions.js';
import { ANALYSIS_MODES } from '../assets/js/app/analysis/options/analysis-modes.js';
import { ComparisonModule } from '../assets/js/app/analysis/comparison-module.js';
import { AnalysisUIManager } from '../assets/js/app/analysis/ui/analysis-ui-manager.js';

test('no read of the analyses, no stop and no estimate makes a mode: each reads through readPanelUI', async () => {
  const made = [];
  const read = [];
  const ui = {
    getOptions: () => ({}),
    cellsWords: () => null,
    getOptionsNotRead: () => [],
    getPlotOptions: () => [],
    pagesCompared: () => [],
    describeRun: () => null,
    prepareDescription: async () => {},
    describeResult: () => ({ columns: [], rows: [], total: 0 }),
    getLastResult: () => null,
    resultNeeded: () => 'It has no result yet; run it first (analysis_run).',
    isRunning: () => false,
    cancelRun: () => false,
    estimateRun: () => ({ ms: 1, bytes: null, what: 'a run' }),
    requiredSteps: () => [],
    isShown: () => false,
    getResultProvenance: () => null,
    readyToRun: async () => null,
    exportSettings: () => ({}),
    withFeaturesNamed: async options => ({ options, said: [] }),
    readCategoriesNamed: async () => {},
    setOptions: options => Object.keys(options),
    whenSettled: async () => {},
  };
  const comparisonModule = {
    dataLayer: { getPages: () => [], getAvailableVariables: () => [] },
    getAnalysisWindowManager: () => ({ listWindows: () => [] }),
    getPanelUI: modeId => { made.push(modeId); return ui; },
    // The module's own, so a read that does not end at once is refused here as on the page.
    readPanelUI(modeId, reader) { read.push(modeId); return ComparisonModule.prototype.readPanelUI.call(this, modeId, reader); },
    _uiManager: { isInitialized: () => true, getUI: () => ui },
    listPanelUIs: () => [],
    getRows: () => [],
    getOpenMode: () => null,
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
  const catalog = createActionCatalog(ACTION_DEFINITIONS);
  const dispatcher = createActionDispatcher({ catalog });
  const estimators = new Map();
  const actions = { ...dispatcher, provideEstimate: (type, estimator) => { estimators.set(type, estimator); return dispatcher.provideEstimate(type, estimator); } };
  const remove = installAnalysisActions({ actions, comparisonModule, dockable: { place() {} }, section: null, describeOpenDataset: () => null, pictures: null });
  try {
    const reads = catalog.list()
      .filter(({ type, effect }) => type.startsWith('analysis.') && ['read', 'control'].includes(effect) && dispatcher.provided(type))
      .map(({ type, params }) => [type, (params.required ?? []).includes('analysis') ? { analysis: 'markers' } : {}]);
    assert.ok(reads.length > 5, 'the reads are found');
    for (const [type, params] of reads) {
      read.length = 0;
      await dispatcher.dispatch(type, params);
      assert.deepEqual(made, [], `${type} made no mode`);
      if (type !== 'analysis.list') assert.equal(read.length > 0, true, `${type} read through readPanelUI`);
    }
    // The run's estimate, for the agent presence's heavy work, reads as a read does.
    read.length = 0;
    assert.deepEqual(await estimators.get('analysis.run')({ analysis: 'markers' }), { ms: 1, bytes: null, what: 'a run' });
    assert.deepEqual(made, [], 'the estimate made no mode');
    assert.ok(read.length > 0, 'the estimate read through readPanelUI');
    // A change makes the mode it names, inside its step (an analysis with no result, so nothing is redrawn).
    ui.describeResult = () => null;
    await dispatcher.dispatch('analysis.markers.set', { options: {} });
    assert.deepEqual(made, [ANALYSIS_MODES.find(mode => mode.name === 'markers').id]);
  } finally {
    remove();
  }
});

test('peekUI never makes a mode; getUI makes it', () => {
  const made = [];
  const manager = Object.create(AnalysisUIManager.prototype);
  manager._uis = new Map([['markers', { ui: null, initialized: false }]]);
  manager._initializeUI = (modeId, entry) => {
    made.push(modeId);
    entry.ui = { modeId };
    entry.initialized = true;
  };
  assert.equal(manager.peekUI('markers'), null);
  assert.equal(manager.peekUI('nowhere'), null);
  assert.deepEqual(made, []);
  assert.deepEqual(manager.getUI('markers'), { modeId: 'markers' });
  assert.deepEqual(made, ['markers']);
  assert.deepEqual(manager.peekUI('markers'), { modeId: 'markers' });
});

/**
 * An analysis action that draws (a view, its pages, Quick's and Detailed's
 * choices, a display option of a shown result) on an analysis that is not
 * shown is refused at once with what to open: a plot waits for a laid-out
 * place to draw in (`shared/plot-render-slot.js`), so on a closed section, a
 * closed sidebar or a folded window nothing would come of it. Nothing is
 * changed before the refusal; options alone (no result to redraw) are set. A
 * run is no such action: it is done without a place, and drawn when there is one.
 * The panel shows one analysis at a time: such an action on an analysis of the
 * panel while it shows another shows it first, as a person opens it to use it
 * (`showToDraw` in `analysis/actions.js`), and puts the shown one back when it
 * is refused after all.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createActionCatalog } from '../assets/js/app/actions/catalog.js';
import { createActionDispatcher, ActionRefused } from '../assets/js/app/actions/dispatcher.js';
import { ACTION_DEFINITIONS } from '../assets/js/app/actions/definitions/index.js';
import { installAnalysisActions } from '../assets/js/app/analysis/actions.js';
import { runStages } from './helpers/run-form.mjs';

function page({ shown, result }) {
  const calls = [];
  const ui = {
    isShown: () => shown,
    ...runStages(() => calls.push('run')),
    describeRun: () => null,
    describeResult: () => (result ? { columns: [], rows: [], total: 1 } : null),
    prepareView: view => () => { calls.push(['setView', view]); return true; },
    onPageSelectionChange: ids => calls.push(['pages', ids]),
    getOptions: () => ({ minCells: 3 }),
    getOptionsNotRead: () => [],
    getPlotOptions: () => [],
    withFeaturesNamed: async options => ({ options, said: [] }),
    readCategoriesNamed: async () => {},
    setOptions: options => { calls.push(['setOptions', options]); return Object.keys(options); },
    whenSettled: async () => {},
    pagesOffered: () => [{ id: 'p1', name: 'Page 1' }],
    pagesCompared: () => [],
  };
  const comparisonModule = {
    dataLayer: { getPages: () => [{ id: 'p1', name: 'Page 1' }], getAvailableVariables: () => [] },
    getAnalysisWindowManager: () => ({ listWindows: () => [] }),
    getPanelUI: () => ui,
    readPanelUI: (_id, read) => read(ui),
    isUntouched: () => false,
    listPanelUIs: () => [],
    getOpenMode: () => 'genesPanel',
    openMode() {},
    closeOpenMode() {},
    locateUI: () => ({ modeId: 'genesPanel', where: 'panel' }),
    setChangeRecorder() {},
    setRunRequester() {},
    setFigureAdder() {},
    setComputedResults() {},
    setOpenDatasetDescriber() {},
    setHistoryReader() {},
  };
  const actions = createActionDispatcher({ catalog: createActionCatalog(ACTION_DEFINITIONS) });
  const remove = installAnalysisActions({ actions, comparisonModule, dockable: { place() {} }, section: null, describeOpenDataset: () => null });
  return { actions, calls, remove };
}

test('a drawing analysis action on an analysis that is not shown is refused at once, saying what to open', async () => {
  const { actions, calls, remove } = page({ shown: false, result: true });
  try {
    for (const [type, params] of [
      ['analysis.view.set', { analysis: 'markers', view: { more: true } }],
      ['analysis.pages.set', { analysis: 'signature', pages: ['Page 1'] }],
      ['analysis.markers.set', { options: { minCells: 5 } }],
    ]) {
      await assert.rejects(actions.dispatch(type, params, { origin: 'agent', agent: 'Claude' }), { code: 'analysis-not-shown' });
    }
    assert.deepEqual(calls, [], 'nothing was changed before the refusal');
  } finally {
    remove();
  }
});

test('options alone draw nothing, so they are set on an analysis that is not shown, and a run is done there', async () => {
  const hidden = page({ shown: false, result: false });
  try {
    await hidden.actions.dispatch('analysis.markers.set', { options: { minCells: 5 } });
    await hidden.actions.dispatch('analysis.run', { analysis: 'markers' }, { origin: 'agent', agent: 'Claude' });
    assert.deepEqual(hidden.calls, [['setOptions', { minCells: 5 }], 'run']);
  } finally {
    hidden.remove();
  }
  const shown = page({ shown: true, result: true });
  try {
    await shown.actions.dispatch('analysis.run', { analysis: 'markers' });
    assert.deepEqual(shown.calls, ['run']);
  } finally {
    shown.remove();
  }
});

/**
 * The panel shows one analysis at a time. A run of an agent in it shows the
 * analysis it ran, with its result, when another is shown, also in a closed
 * section, which then opens on it. A person's own, and a session's, open nothing: the person may
 * have gone to another row while the steps before the run went.
 */
function panelOfTwo({ drawable }) {
  let open = 'composition';
  const calls = [];
  const uiOf = modeId => {
    let options = { minCells: 3 };
    return {
      isShown: () => drawable && open === modeId,
      ...runStages(() => calls.push(['run', modeId])),
      describeRun: () => null,
      describeResult: () => ({ columns: [], rows: [], total: 1 }),
      getOptions: () => options,
      getOptionsNotRead: () => [],
      getPlotOptions: () => [],
      setOptions: given => {
        if (given.minCells === 7) throw Object.assign(new RangeError('Min cells per group cannot be 7 here'), { code: 'cells-not-taken' });
        if (given.minCells === 8) throw new TypeError('groups is undefined');
        calls.push(['setOptions', modeId, given]);
        options = { ...options, ...given };
        return Object.keys(given);
      },
      withFeaturesNamed: async options => ({ options, said: [] }),
      readCategoriesNamed: async () => {},
      onPageSelectionChange: ids => calls.push(['pages', modeId, ids]),
      whenSettled: async () => {},
      pagesOffered: () => [{ id: 'p1', name: 'Page 1' }],
      pagesCompared: () => [],
    };
  };
  const uis = new Map(['differential', 'composition', 'correlation'].map(modeId => [modeId, uiOf(modeId)]));
  const comparisonModule = {
    dataLayer: { getPages: () => [{ id: 'p1', name: 'Page 1' }], getAvailableVariables: () => [] },
    getAnalysisWindowManager: () => ({ listWindows: () => [] }),
    getPanelUI: modeId => uis.get(modeId),
    readPanelUI: (modeId, read) => read(uis.get(modeId)),
    isUntouched: () => false,
    listPanelUIs: () => [],
    getOpenMode: () => open,
    openMode(modeId) { calls.push(['open', modeId]); open = modeId; },
    closeOpenMode() { open = null; },
    locateUI: () => ({ modeId: 'genesPanel', where: 'panel' }),
    setChangeRecorder() {},
    setRunRequester() {},
    setFigureAdder() {},
    setComputedResults() {},
    setOpenDatasetDescriber() {},
    setHistoryReader() {},
  };
  const actions = createActionDispatcher({ catalog: createActionCatalog(ACTION_DEFINITIONS) });
  const remove = installAnalysisActions({ actions, comparisonModule, dockable: { place() {} }, section: null, describeOpenDataset: () => null });
  return { actions, calls, remove, open: () => open };
}

test('an agent\'s run in the panel shows the analysis it runs; a person\'s and a session\'s leave the row that is open', async () => {
  const panel = panelOfTwo({ drawable: true });
  try {
    await panel.actions.dispatch('analysis.run', { analysis: 'differential' }, { origin: 'agent', agent: 'Claude' });
    assert.deepEqual(panel.calls, [['run', 'differential'], ['open', 'differential']]);
    assert.equal(panel.open(), 'differential');
  } finally {
    panel.remove();
  }
  for (const origin of ['user', 'session']) {
    const left = panelOfTwo({ drawable: true });
    try {
      await left.actions.dispatch('analysis.run', { analysis: 'differential' }, { origin });
      assert.deepEqual(left.calls, [['run', 'differential']], origin);
    } finally {
      left.remove();
    }
  }
});

/**
 * The same for options: an agent that has run Differential expression and
 * then Marker genes is not refused "not shown" on setting Differential
 * expression's groups, with `show: true` and without. Changing the options of an analysis with a result shows it, as a person
 * opens it to change them; refused (nothing can draw, or the options are
 * refused) it leaves the panel showing what it showed.
 */
test('options of an analysis with a result, set while the panel shows another, show it and are set', async () => {
  for (const show of [undefined, true]) {
    const panel = panelOfTwo({ drawable: true });
    try {
      const { outcome } = await panel.actions.dispatch('analysis.differential.set', { options: { minCells: 5 }, ...(show ? { show } : {}) }, { origin: 'agent', agent: 'Claude' });
      assert.deepEqual(panel.calls, [['open', 'differential'], ['setOptions', 'differential', { minCells: 5 }]], `show ${show}`);
      assert.equal(panel.open(), 'differential');
      assert.deepEqual(outcome, { changed: 'minCells', opened: true });
    } finally {
      panel.remove();
    }
  }
});

test('options refused, or set where nothing can draw, leave the panel showing what it showed', async () => {
  const undrawable = panelOfTwo({ drawable: false });
  try {
    await assert.rejects(undrawable.actions.dispatch('analysis.differential.set', { options: { minCells: 5 } }, { origin: 'agent', agent: 'Claude' }), error => error.code === 'analysis-not-shown');
    assert.equal(undrawable.open(), 'composition');
    assert.ok(!undrawable.calls.some(([kind]) => kind === 'setOptions'));
  } finally {
    undrawable.remove();
  }
  const refused = panelOfTwo({ drawable: true });
  try {
    await assert.rejects(refused.actions.dispatch('analysis.differential.set', { options: { minCells: 7 } }, { origin: 'agent', agent: 'Claude' }), error => error instanceof ActionRefused && error.code === 'analysis-value-not-taken' && error.cause.code === 'cells-not-taken');
    assert.equal(refused.open(), 'composition');
  } finally {
    refused.remove();
  }
});

test('an analysis that fails on options, with no rule it names, fails as that: no refusal tells an agent to choose another value', async () => {
  const panel = panelOfTwo({ drawable: true });
  try {
    await assert.rejects(
      panel.actions.dispatch('analysis.differential.set', { options: { minCells: 8 } }, { origin: 'agent', agent: 'Claude' }),
      error => error instanceof TypeError && !(error instanceof ActionRefused) && error.message === 'groups is undefined',
    );
    assert.equal(panel.open(), 'composition', 'the panel shows what it showed');
  } finally {
    panel.remove();
  }
});

test('choosing the pages of an analysis the panel does not show shows it; where nothing can draw it is refused, the panel unchanged', async () => {
  const panel = panelOfTwo({ drawable: true });
  try {
    await panel.actions.dispatch('analysis.pages.set', { analysis: 'correlation', pages: ['Page 1'] }, { origin: 'agent', agent: 'Claude' });
    assert.deepEqual(panel.calls, [['open', 'correlation'], ['pages', 'correlation', ['p1']]]);
  } finally {
    panel.remove();
  }
  const undrawable = panelOfTwo({ drawable: false });
  try {
    await assert.rejects(undrawable.actions.dispatch('analysis.pages.set', { analysis: 'correlation', pages: ['Page 1'] }, { origin: 'agent', agent: 'Claude' }), error => error.code === 'analysis-not-shown');
    assert.equal(undrawable.open(), 'composition');
    assert.ok(!undrawable.calls.some(([kind]) => kind === 'pages'));
  } finally {
    undrawable.remove();
  }
});

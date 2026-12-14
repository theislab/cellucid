/**
 * The rows of the Analysis accordion are said once.
 *
 * `ANALYSIS_MODES` (`analysis/options/analysis-modes.js`) is the one list of
 * the analyses: `analysisRows()` groups it into the accordion's sections,
 * the panel draws those rows and makes each analysis with the factory
 * `analysis-types/factories.js` holds for it, and `analysis.open` names the
 * same rows. So an analysis added to the list and to no factory is refused
 * by name before a row can open on nothing, a factory for no analysis is
 * found here, and what stands beside the analyses (the Compute section, when
 * the caller passes the method families) joins the same rows, the drawn ones
 * and the ones an action can open.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createActionCatalog, upgradeParams } from '../assets/js/app/actions/catalog.js';
import { familiesWithMethods } from '../assets/js/app/compute/methods/index.js';
import { ACCORDION_SECTIONS } from '../assets/js/app/compute/rows.js';
import { createActionDispatcher, ActionRefused } from '../assets/js/app/actions/dispatcher.js';
import { ACTION_DEFINITIONS } from '../assets/js/app/actions/definitions/index.js';
import { installAnalysisActions } from '../assets/js/app/analysis/actions.js';
import { ANALYSIS_MODES } from '../assets/js/app/analysis/options/analysis-modes.js';
import { analysisRows, rowsOf } from '../assets/js/app/analysis/options/analysis-rows.js';
import { ANALYSIS_FACTORIES, analysisFactoryOf } from '../assets/js/app/analysis/ui/analysis-types/factories.js';
import { AnalysisUIManager } from '../assets/js/app/analysis/ui/analysis-ui-manager.js';
import { INFO_TIPS } from '../assets/js/app/ui/components/info-tips.js';

const FAMILIES = Object.freeze([
  { id: 'neighbors', title: 'Neighbors and embeddings', stepName: 'Embeddings', tip: 'analysis-quick' },
  { id: 'clustering', title: 'Clustering', tip: 'analysis-detailed' },
]);

test('the accordion is the analyses, each once, grouped into its sections in their order', () => {
  const sections = analysisRows();
  assert.deepEqual(sections.map(section => section.title), ['Genes', 'Cells', 'Explore']);
  const rows = rowsOf(sections);
  assert.deepEqual(
    rows.map(({ id, name, title, tip, kind }) => ({ id, name, title, tip, kind })),
    ANALYSIS_MODES.map(({ id, name, title, tip }) => ({ id, name, title, tip, kind: 'analysis' })),
    'every analysis is a row, with its own id, name, title and tip, in the registry\'s order',
  );
  for (const section of sections) {
    for (const row of section.rows) {
      assert.equal(ANALYSIS_MODES.find(mode => mode.id === row.id).section, section.id, `${row.id} stands in its section`);
      assert.ok(Object.hasOwn(INFO_TIPS, row.tip), `${row.id}: the tip "${row.tip}" of its (i) exists`);
    }
  }
  assert.ok(Object.isFrozen(sections) && sections.every(section => Object.isFrozen(section) && Object.isFrozen(section.rows)));
});

test('every analysis has the factory that draws it, and no factory is for an analysis the registry lacks', () => {
  for (const mode of ANALYSIS_MODES) assert.equal(typeof analysisFactoryOf(mode), 'function', mode.id);
  assert.deepEqual([...ANALYSIS_FACTORIES.keys()].sort(), ANALYSIS_MODES.map(mode => mode.id).sort());
  assert.throws(
    () => analysisFactoryOf({ id: 'velocity', title: 'RNA velocity' }),
    /The analysis "velocity" \(RNA velocity\) has no UI factory/,
  );
});

test('the panel\'s UI manager holds what a registration gives it: the analysis, its title and its factory', () => {
  const manager = new AnalysisUIManager({ containerMap: {}, dataLayer: {}, comparisonModule: {} });
  for (const mode of ANALYSIS_MODES) manager.register({ id: mode.id, name: mode.title, factory: analysisFactoryOf(mode) });
  assert.deepEqual(manager.getAllTypes().map(type => type.id), ANALYSIS_MODES.map(mode => mode.id));
  for (const mode of ANALYSIS_MODES) {
    assert.deepEqual(manager.getTypeInfo(mode.id), {
      id: mode.id, name: mode.title, factory: ANALYSIS_FACTORIES.get(mode.id), factoryOptions: {},
    });
  }
  assert.equal(manager.getTypeInfo('velocity'), null);
});

test('with the method families, a Compute section follows the analyses: a row a family, then Computed', () => {
  const sections = analysisRows({ families: FAMILIES, computedTip: 'analysis-composition' });
  assert.deepEqual(sections.slice(0, -1), analysisRows(), 'the analyses are as they are without it');
  const compute = sections.at(-1);
  assert.equal(compute.title, 'Compute');
  assert.deepEqual(compute.rows, [
    { id: 'neighbors', name: 'neighbors', title: 'Neighbors and embeddings', stepName: 'Embeddings', tip: 'analysis-quick', kind: 'family' },
    { id: 'clustering', name: 'clustering', title: 'Clustering', stepName: 'Clustering', tip: 'analysis-detailed', kind: 'family' },
    { id: 'computed', name: 'computed', title: 'Computed', stepName: 'Computed', tip: 'analysis-composition', kind: 'computed' },
  ]);
  // No family has a method yet: what was computed (a pushed array) is still listed.
  assert.deepEqual(analysisRows({ families: [], computedTip: 'analysis-composition' }).at(-1).rows.map(row => row.id), ['computed']);
});

test('a row is found by its id and by its name, so two rows never share one; a family says its title and tip', () => {
  const rows = options => () => analysisRows({ computedTip: 'analysis-composition', ...options });
  assert.throws(rows({ families: [{ id: 'dotplot', title: 'Dot plots', tip: 'analysis-dotplot' }] }), /Two rows of the Analysis accordion have the id "dotplot"/);
  assert.throws(rows({ families: [{ id: 'markers', title: 'Markers', tip: 'analysis-dotplot' }] }), /have the name "markers"/);
  assert.throws(rows({ families: [{ id: 'computed', title: 'Computed too', tip: 'analysis-dotplot' }] }), /have the id "computed"/);
  assert.throws(rows({ families: [{ id: 'clustering', title: 'Clustering' }] }), /Method family "clustering" needs a tip/);
  assert.throws(rows({ families: [{ title: 'Clustering', tip: 'analysis-dotplot' }] }), /Method family 1 needs a id/);
  assert.throws(() => analysisRows({ families: FAMILIES }), /needs the tip of its Computed row/);
  assert.throws(() => analysisRows({ computedTip: 'analysis-dotplot' }), /given with the method families/);
});

/**
 * `analysis.open` as it is when the accordion holds these rows: the same
 * definition, its `analysis` naming the rows as the definition derives it
 * from `analysisRows()`.
 */
function catalogNaming(rows) {
  return createActionCatalog(ACTION_DEFINITIONS.map(definition => (definition.type !== 'analysis.open' ? definition : {
    ...definition,
    params: {
      ...definition.params,
      properties: { ...definition.params.properties, analysis: { ...definition.params.properties.analysis, enum: rows.map(row => row.name) } },
    },
  })));
}

/** A panel of these rows as the analysis actions meet it, with what was opened and closed. */
function panelOf(rows) {
  let open = null;
  let recorder = null;
  const calls = [];
  const comparisonModule = {
    dataLayer: { getPages: () => [], getAvailableVariables: () => [] },
    getAnalysisWindowManager: () => ({
      listWindows: () => [],
      copyFromEmbedded: async id => { calls.push(['window', id]); return 'w1'; },
      whenWindowSettled: async () => {},
      windowNumberOf: () => 1,
    }),
    getRows: () => rows,
    listPanelUIs: () => [],
    getOpenMode: () => open,
    openMode(id) { calls.push(['open', id]); open = id; },
    closeOpenMode() { calls.push(['close', open]); open = null; },
    locateUI: () => null,
    setChangeRecorder(fn) { recorder = fn; },
    setRunRequester() {},
    setComputedResults() {},
    setOpenDatasetDescriber() {},
  };
  const actions = createActionDispatcher({ catalog: catalogNaming(rows) });
  // What a person's change is recorded as (the dispatcher's `recordObserved`, heard on its way in).
  const recorded = [];
  const hearing = {
    ...actions,
    recordObserved(type, params, context, outcome, options) {
      recorded.push({ type, params, outcome });
      return actions.recordObserved(type, params, context, outcome, options);
    },
  };
  const remove = installAnalysisActions({ actions: hearing, comparisonModule, dockable: { place() {} }, section: null, describeOpenDataset: () => null });
  return { actions, calls, recorded, person: (kind, detail) => recorder(null, kind, detail), remove };
}

test('analysis.open names the accordion\'s rows: the analyses, then a row a method family that has a method, then Computed', () => {
  const open = createActionCatalog(ACTION_DEFINITIONS).get('analysis.open');
  // The one list the page draws from (`app/compute/rows.js`) is the one the action names.
  assert.deepEqual(open.params.properties.analysis.enum, rowsOf(ACCORDION_SECTIONS).map(row => row.name));
  assert.deepEqual(open.params.properties.analysis.enum, [...ANALYSIS_MODES.map(mode => mode.name), ...familiesWithMethods().map(family => family.id), 'computed']);
  // Each row it gained is a version of its parameters (Compute's rows, then Prepare's, Trajectory's, Scores',
  // Quality's, Conditions', Reference mapping's); a step recorded with an earlier one names a row still.
  assert.equal(open.version, 8);
  assert.ok(['trajectory', 'scores', 'quality', 'conditions'].every(row => open.params.properties.analysis.enum.includes(row)));
  for (const version of [1, 2, 3, 4, 5, 6, 7]) assert.deepEqual(upgradeParams(open, version, { analysis: 'markers', window: false }), { analysis: 'markers', window: false });
});

test('a row that is not an analysis opens and closes through analysis.open and analysis.close, by an action and by a person', async () => {
  const rows = rowsOf(analysisRows({ families: FAMILIES, computedTip: 'analysis-composition' }));
  const panel = panelOf(rows);
  try {
    assert.deepEqual((await panel.actions.dispatch('analysis.open', { analysis: 'clustering' })).outcome, { title: 'Clustering' });
    assert.equal((await panel.actions.dispatch('analysis.list', {})).outcome.open, 'clustering');
    assert.deepEqual((await panel.actions.dispatch('analysis.open', { analysis: 'markers' })).outcome, { title: 'Marker genes' });
    assert.deepEqual((await panel.actions.dispatch('analysis.open', { analysis: 'computed' })).outcome, { title: 'Computed' });
    assert.deepEqual((await panel.actions.dispatch('analysis.close', {})).outcome, { title: 'Computed' });
    assert.deepEqual(panel.calls, [['open', 'clustering'], ['open', 'genesPanel'], ['open', 'computed'], ['close', 'computed']]);

    // Only an analysis opens in a window: nothing is opened for another row.
    panel.calls.length = 0;
    await assert.rejects(panel.actions.dispatch('analysis.open', { analysis: 'clustering', window: true }), error => {
      assert.ok(error instanceof ActionRefused);
      assert.equal(error.code, 'unavailable');
      assert.match(error.message, /^Clustering has no window of its own/);
      return true;
    });
    assert.deepEqual((await panel.actions.dispatch('analysis.open', { analysis: 'markers', window: true })).outcome, { window: 1 });
    assert.deepEqual(panel.calls, [['window', 'genesPanel']]);

    // A person's click on a row's header is the same step.
    panel.person('open', { mode: 'neighbors' });
    panel.person('open', { mode: 'genesPanel' });
    panel.person('close', { mode: 'computed' });
    assert.deepEqual(panel.recorded, [
      { type: 'analysis.open', params: { analysis: 'neighbors', window: false }, outcome: { title: 'Neighbors and embeddings' } },
      { type: 'analysis.open', params: { analysis: 'markers', window: false }, outcome: { title: 'Marker genes' } },
      { type: 'analysis.close', params: {}, outcome: { title: 'Computed' } },
    ]);
  } finally {
    panel.remove();
  }
});

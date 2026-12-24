/**
 * Detailed's plot and plot options set by `analysis.detailed.set` (`setPlot`)
 * are the action's change, never reported as the person's: a person's change
 * is a step of its own even while an action runs (dispatcher
 * `recordObserved`), so a `setPlot` that went through the person's handlers
 * would make its change the person's step and leave the action with none
 * (`actions-settings-layout-analysis.spec.mjs`). The plot selector and the
 * expanded view's options, a person's, still report theirs.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { DETAILED_OPTIONS } from '../assets/js/app/analysis/options/detailed-options.js';
import '../assets/js/app/analysis/plots/types/index.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { namesShown } from '../assets/js/app/analysis/options/followed-names.js';
import { DetailedAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/detailed-analysis-ui.js';
import { PlotRegistry, requirePlotOptions } from '../assets/js/app/analysis/shared/plot-registry-utils.js';
import { createCellIdentity } from '../assets/js/data/cell-identity.js';

function detailed() {
  const ui = Object.create(DetailedAnalysisUI.prototype);
  ui._currentConfig = {
    dataSource: { type: 'categorical_obs', variable: 'cell_type' },
    plotType: 'barplot',
    plotOptions: {},
  };
  ui._savedPlotOptions = new Map();
  ui._chosenPages = [];
  ui._options = DETAILED_OPTIONS.defaults({});
  ui._groups = ui._holdGroups();
  ui._fieldGroups = { groups: () => [], askAgain() {} };
  ui._pageNames = namesShown(null);
  ui._modal = null;
  ui._variableSelector = null;
  ui._goneLine = { root: null, set: () => {} };
  ui.dataLayer = { state: { cellIdentity: createCellIdentity({ nObs: 3 }), pointCount: 3, categoryTransparency: new Uint8Array(3).fill(1), _transparencyEpoch: 1, getFilteredCount: () => ({ shown: 3, total: 3 }) }, getAvailableVariables: type => (type === 'categorical_obs' ? [{ key: 'cell_type' }, { key: 'sex' }] : [{ key: 'age' }]), getPages: () => [{ id: 'p1', name: 'Page 1' }] };
  ui.dataLayer.getVariableInfo = (type, key) => ui.dataLayer.getAvailableVariables(type).find(field => field.key === key) ?? null;
  ui.person = [];
  ui._recordPersonChange = (kind, detail) => ui.person.push([kind, detail]);
  ui._scheduleUpdate = () => {};
  ui._renderControls = () => {};
  return ui;
}

async function withPlots(run) {
  const saved = { get: PlotRegistry.get, getForDataType: PlotRegistry.getForDataType, mergeOptions: PlotRegistry.mergeOptions };
  PlotRegistry.get = () => ({ optionSchema: { maxCategories: {}, donut: {} } });
  PlotRegistry.getForDataType = () => [{ id: 'barplot' }, { id: 'pieplot' }];
  PlotRegistry.mergeOptions = (_plot, options = {}) => ({ donut: true, ...structuredClone(options) });
  try {
    await run();
  } finally {
    Object.assign(PlotRegistry, saved);
  }
}

test('the action says every plot there is, by the name a person knows it by', () => {
  const { summary } = getActionCatalog().get('analysis.detailed.set');
  for (const type of ['categorical', 'continuous']) {
    const plots = PlotRegistry.getForDataType(type);
    assert.ok(plots.length > 2, type);
    for (const { name } of plots) assert.ok(summary.includes(name.toLowerCase().replace(' / donut', '')), name);
  }
});

test('setPlot changes the plot and its options as the action\'s change, reporting none as the person\'s', async () => {
  await withPlots(() => {
    const ui = detailed();
    const changed = ui.setPlot({ plot: 'pieplot', plotOptions: [{ option: 'maxCategories', value: 5 }] });
    assert.equal(changed, true);
    assert.equal(ui._currentConfig.plotType, 'pieplot');
    assert.deepEqual(ui._currentConfig.plotOptions, { donut: true, maxCategories: 5 });
    assert.deepEqual(ui._savedPlotOptions.get('pieplot'), { donut: true, maxCategories: 5 });
    assert.deepEqual(ui.person, []);
  });
});

test('a plot option takes the choices its control offers, and any other value is refused with them before anything changes', () => {
  const ui = detailed();
  const before = structuredClone(ui._currentConfig);
  // What another library calls these: the plot would read each as some other choice and draw that.
  for (const [option, value, code, choices] of [
    ['barMode', 'stacked', 'plot-option-choice-unknown', /group.*stack.*overlay/],
    ['orientation', 'v', 'plot-option-choice-unknown', /vertical.*horizontal/],
    ['showValues', 'yes', 'plot-option-type', /true or false/],
    ['barmode', 'stack', 'plot-option-unknown', /barMode/],
  ]) {
    assert.throws(() => ui.setPlot({ plotOptions: [{ option: 'logScale', value: true }, { option, value }] }), error => error.code === code && choices.test(error.message), option);
    assert.deepEqual(ui._currentConfig, before);
  }
  assert.equal(ui.setPlot({ plotOptions: [{ option: 'barMode', value: 'stack' }, { option: 'orientation', value: 'horizontal' }] }), true);
  assert.equal(ui._currentConfig.plotOptions.barMode, 'stack');
  assert.equal(ui._currentConfig.plotOptions.orientation, 'horizontal');
});

test('a bar says its count in full, and a height that is no count in figures that keep it', () => {
  const plot = PlotRegistry.get('barplot');
  const texts = page => plot.buildTraces([page], { ...plot.defaultOptions, showValues: true, sortBy: 'none' }, { getPageColor: () => '#000000' })[0].text;
  assert.deepEqual(texts({ pageName: 'All', categories: ['CD14 monocytes', 'Platelets'], heights: [3048, 165], heightsLabel: 'Cells' }), ['3,048', '165']);
  assert.deepEqual(texts({ pageName: 'All', categories: ['PC1', 'PC2'], heights: [0.3512, 0.0042], heightsLabel: 'Share' }), ['0.351', '4.2e-3']);
});

test('a field grouped by itself has one whole bar a category, with its own number alone; groups that share a category stand beside each other', () => {
  const plot = PlotRegistry.get('barplot');
  const modeOf = (pages, options = {}) => plot.buildLayout(pages, { ...plot.defaultOptions, ...options }).barmode;
  const itself = [{ pageName: 'T', values: ['T', 'T'] }, { pageName: 'B', values: ['B'] }, { pageName: 'NK', values: [] }];
  assert.equal(modeOf(itself), 'overlay');
  assert.equal(modeOf(itself, { barMode: 'stack' }), 'stack', 'what a person chose stays');
  const tracesOf = (pages, options) => plot.buildTraces(pages, { ...plot.defaultOptions, showValues: true, ...options }, { getPageColor: () => '#000000' });
  assert.deepEqual(tracesOf(itself).map(({ y, text }) => [y, text]), [[[2, null], ['2', '']], [[null, 1], ['', '1']], [[null, null], ['', '']]]);
  assert.deepEqual(tracesOf(itself, { normalize: true }).map(({ y }) => y), [[100, null], [null, 100], [null, null]]);
  const shared = [{ pageName: 'ctrl', values: ['T', 'B'] }, { pageName: 'stim', values: ['T'] }];
  assert.equal(modeOf(shared), 'group');
  assert.deepEqual(tracesOf(shared)[1].text, ['1', '0'], 'beside another group\'s bar, none is said');
  const given = (pageName, heights) => ({ pageName, categories: ['T', 'B'], heights, heightsLabel: 'Cells' });
  assert.equal(modeOf([given('T', [2, 0]), given('B', [0, 1])]), 'overlay', 'a height of nothing takes no place');
  assert.equal(modeOf([given('ctrl', [2, 1]), given('stim', [1, 1])]), 'group');
});

test('an option Composition\'s bars have not is refused with where bars that have it are', () => {
  const { optionSchema, moreOptionsIn } = PlotRegistry.get('composition-bars');
  for (const [given, code] of [[{ option: 'labels', value: true }, 'plot-option-unknown'], [{ option: 'view', value: 'horizontal' }, 'plot-option-choice-unknown']]) {
    assert.throws(() => requirePlotOptions(optionSchema, [given], 'The plot of Composition', moreOptionsIn),
      error => error.code === code && error.message.endsWith(` ${moreOptionsIn}`));
  }
  // What it is sent to is there.
  const { orientation, showValues } = PlotRegistry.get('barplot').optionSchema;
  assert.ok(orientation.options.some(({ value }) => value === 'horizontal') && showValues.type === 'checkbox');
});

test('setPlot compares the categories of a field, split by a second one, checked against the data; another field takes back what was chosen of the one before', async () => {
  await withPlots(() => {
    const ui = detailed();
    assert.equal(ui._canRunAnalysis(), false, 'no page is chosen');
    assert.equal(ui.setPlot({ variable: { type: 'continuous_obs', key: 'age' }, options: { groupBy: 'cell_type', splitBy: 'sex', cells: 'page:p1' } }), true);
    assert.deepEqual(ui._options, { groupBy: 'cell_type', splitBy: 'sex', groups: { mode: 'all' }, samples: '', cells: 'page:p1' });
    assert.equal(ui._canRunAnalysis(), true, 'the categories of a field need no page');
    assert.equal(ui.setPlot({ options: { groupBy: 'cell_type' } }), false, 'the same again changes nothing');
    ui._options.groups = { mode: 'subset', ids: ['T'] };
    ui.setPlot({ options: { groupBy: 'sex' } });
    assert.deepEqual(ui._options, { groupBy: 'sex', splitBy: '', groups: { mode: 'all' }, samples: '', cells: 'page:p1' });
    // One value a sample: of a field that groups nothing, and let go once it does. A category has no mean.
    ui.setPlot({ options: { samples: 'cell_type' } });
    assert.throws(() => ui.setPlot({ options: { samples: 'sex' } }), { code: 'options-refused' });
    assert.equal(ui._options.samples, 'cell_type');
    ui.setPlot({ options: { groupBy: 'cell_type' } });
    assert.equal(ui._options.samples, '');
    ui.setPlot({ options: { groupBy: 'sex' } });
    assert.throws(() => ui.setPlot({ options: { groupBy: 'gone' } }), { code: 'options-refused' });
    assert.throws(() => ui.setPlot({ options: { splitBy: 'sex' } }), { code: 'options-refused' });
    assert.equal(ui._options.groupBy, 'sex', 'a refused step leaves what is compared');
    assert.deepEqual(ui.person, []);
  });
});

test('the person\'s plot choice and plot option are each reported as the person\'s change', async () => {
  await withPlots(() => {
    const ui = detailed();
    ui._handlePlotTypeChange('pieplot');
    ui._handlePlotOptionChange('maxCategories', 5);
    // The same value again is no change of theirs.
    ui._handlePlotOptionChange('maxCategories', 5);
    assert.deepEqual(ui.person, [
      ['detailed', { plot: 'pieplot' }],
      ['detailed', { plotOptions: [{ option: 'maxCategories', value: 5 }] }],
    ]);
    assert.equal(ui._currentConfig.plotType, 'pieplot');
    assert.equal(ui._currentConfig.plotOptions.maxCategories, 5);
  });
});

test('a group is named by a category of the field the options read, the one set with it included, and kept as the field holds it', async () => {
  await withPlots(async () => {
    const ui = detailed();
    // `sex` is not read yet: its categories are known once it is.
    const fields = [{ key: 'cell_type', categories: ['B', 'T'] }, { key: 'sex', categories: null }];
    Object.assign(ui.dataLayer, {
      getAvailableVariables: () => fields,
      ensureObsFieldLoaded: async key => { fields.find(field => field.key === key).categories = ['female', '']; },
    });
    const set = async options => {
      await ui.readCategoriesNamed(options);
      return ui.setPlot({ options });
    };
    const groups = (...ids) => ({ mode: 'subset', ids });
    await set({ groupBy: 'cell_type', groups: groups('T') });
    assert.deepEqual(ui._options.groups, groups('T'));
    await assert.rejects(set({ groups: groups('T', 'NK') }), { code: 'no-such-category', message: 'Groups to show: "cell_type" has no category "NK"; its categories are "B" and "T".' });
    await assert.rejects(set({ groupBy: 'sex', groups: groups('T') }), { code: 'no-such-category' });
    assert.deepEqual([ui._options.groupBy, ui._options.groups], ['cell_type', groups('T')], 'nothing is set by a refused call');
    // A category with no name goes by what it is shown as.
    await set({ groupBy: 'sex', groups: groups('(empty)') });
    assert.deepEqual([ui._options.groupBy, ui._options.groups], ['sex', groups('')]);
  });
});

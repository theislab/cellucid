/**
 * The settings of the option-driven analyses (marker genes, differential
 * expression, gene signature, correlation) go through a session unchanged:
 * `exportSettings()` is exactly `{options, selectedPages, view}` (plus a
 * mode's own keys), the session stores it as every history value is
 * (`app/history/value-parts.js`), and `importSettings()` of that record on a
 * fresh UI exports the same record again — every option (including ones
 * hidden by `when`), the mode's view state and the selected pages. A record
 * with an unknown or missing option is refused whole. What of the form is
 * open is no setting: it is exported and put back apart (`getFolds`,
 * `setFolds`), and settings put back leave it as it is.
 *
 * What an analysis's settings name of the data is the person's choice, never
 * rewritten because the data changed under it: for every analysis, settings
 * that name a field are exported the same and put back the same whatever the
 * column under that key holds since, or whether the dataset still has it;
 * a field that is gone is said and never read, and only a run is refused.
 * So for every option that names categories of a field: one the field does
 * not have, and a cluster of a number the clusters there are now were given
 * anew, is said and not run on; an action may name only what is there; and
 * a highlight page whose cells an option names, once it is deleted. What
 * the person renames is followed: it is the same choice under its new name.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { CompositionUI } from '../assets/js/app/analysis/ui/analysis-types/composition-ui.js';
import { ClonesUI } from '../assets/js/app/analysis/ui/analysis-types/clones-ui.js';
import { CorrelationAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/correlation-analysis-ui.js';
import { DEAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/de-analysis-ui.js';
import { DETAILED_OPTIONS } from '../assets/js/app/analysis/options/detailed-options.js';
import { DetailedAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/detailed-analysis-ui.js';
import '../assets/js/app/analysis/plots/types/boxplot.js';
import { DotplotUI } from '../assets/js/app/analysis/ui/analysis-types/dotplot-ui.js';
import { GeneSignatureUI } from '../assets/js/app/analysis/ui/analysis-types/gene-signature-ui.js';
import { GenomeHeatmapUI } from '../assets/js/app/analysis/ui/analysis-types/genome-heatmap-ui.js';
import { GenesPanelUI } from '../assets/js/app/analysis/ui/analysis-types/genes-panel-ui.js';
import { SamplesUI } from '../assets/js/app/analysis/ui/analysis-types/samples-ui.js';
import { QuickInsights } from '../assets/js/app/analysis/ui/analysis-types/quick-insights-ui.js';
import { DataLayer } from '../assets/js/app/analysis/data/data-layer.js';
import { DerivedResultsRegistry } from '../assets/js/app/registries/derived-results.js';
import { mapParams } from '../assets/js/app/history/replay.js';
import { getDataSourceManager } from '../assets/js/data/data-source-manager.js';
import { ANALYSIS_MODES } from '../assets/js/app/analysis/options/analysis-modes.js';
import { installAnalysisActions } from '../assets/js/app/analysis/actions.js';
import { createActionCatalog } from '../assets/js/app/actions/catalog.js';
import { ACTION_DEFINITIONS } from '../assets/js/app/actions/definitions/index.js';
import { createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { holdCells } from '../assets/js/app/analysis/shared/held-cells.js';
import { COLUMN_SINCE } from './helpers/analysis-column-since.mjs';
import { everyCellShown } from './helpers/every-cell-shown.mjs';
import { noticeCards } from './helpers/recorded-notices.mjs';
import { CATEGORY_LISTING } from './helpers/category-listing.mjs';
import { ONE_MODALITY_GENES } from './helpers/one-modality-genes.mjs';
import { runForm, runStages } from './helpers/run-form.mjs';
import { throughSession } from './helpers/through-session.mjs';

// No form is mounted: settings live on the UI itself.
globalThis.HTMLElement ??= class HTMLElement {};

// Marker genes key their groups by the open dataset.
const manager = getDataSourceManager();
const previousDatasetId = manager.activeDatasetId;
test.before(() => { manager.activeDatasetId = 'roundtrip-dataset'; });
test.after(() => { manager.activeDatasetId = previousDatasetId; });

const GENES = ['CD3E', 'MS4A1', 'NKG7', 'LYZ', 'GNLY', 'MT-CO1'];
const CATEGORIES = ['T cell', 'B cell', 'NK cell', 'Monocyte'];
const CODES = Uint8Array.from({ length: 40 }, (_, cell) => cell % CATEGORIES.length);
const PAGES = new Map([['page-a', 5], ['page-b', 3], ['page-c', 7]]);

/**
 * A dataset as the analyses read it. `column`: what the field `cell_type`
 * holds (`helpers/analysis-column-since.mjs`), null for a dataset without
 * the field; a test moves `layer.column` to make it another column under
 * the same key. A field the dataset lacks is never read: reading one throws.
 */
function createDataLayer({ column = { categories: CATEGORIES } } = {}) {
  const derivedResults = new DerivedResultsRegistry();
  /** What a person calls each field, gene and category of `cell_type` now, by its own name (`rename`). */
  const given = { obs: new Map(), var: new Map(), category: new Map() };
  const called = (source, name) => given[source].get(name) ?? name;
  /** The columns as the state's fields hold them: `_groupsOf`, the digest of the clusters where they are numbered (`state/domains/fields.js`). */
  const fields = [
    { _originalKey: 'cell_type', get key() { return called('obs', 'cell_type'); }, kind: 'category', get _groupsOf() { return layer.column?.of; } },
    { _originalKey: 'sample', get key() { return called('obs', 'sample'); }, kind: 'category' },
    { _originalKey: 'age', get key() { return called('obs', 'age'); }, kind: 'continuous' },
  ];
  /** The field `cell_type` as it is read: its categories (those it is read with, when not read yet) and a code a cell. */
  const cellTypes = layer => {
    if (layer.column === null) throw new Error('The field "cell_type" was read, and the dataset does not hold it');
    const categories = (layer.column.categories ?? CATEGORIES).map(name => called('category', name));
    return { kind: 'category', codes: CODES.map(code => code % categories.length), categories, categoryCss: () => 'rgb(0,0,0)' };
  };
  const layer = {
    ...CATEGORY_LISTING,
    ...ONE_MODALITY_GENES,
    column,
    rename(source, name, to) { given[source].set(name, to); },
    state: {
      pointCount: CODES.length,
      ...everyCellShown(CODES.length),
      obsData: { fields },
      getRenameRegistry: () => ({
        toEntries: () => ({
          fields: ['obs', 'var'].flatMap(source => [...given[source]].filter(([key, name]) => key !== name).map(([key, name]) => ({ source, key, name }))),
          categories: [...given.category].filter(([category, name]) => category !== name).map(([category, name]) => ({ source: 'obs', field: 'cell_type', category, name })),
        }),
      }),
      getDataMapping: () => ({ expression: 'X', geneNames: 'index' }),
      // Where a shown result's gene sets and scores go, as in the app (`DataState`).
      getDerivedResults: () => derivedResults,
    },
    getPages: () => [...PAGES.keys()].map(id => ({ id, name: id.toUpperCase() })),
    getPageInfo: pageId => (PAGES.has(pageId) ? { id: pageId, name: pageId.toUpperCase() } : null),
    getCellCountForPageId: pageId => PAGES.get(pageId) ?? 0,
    getPageCells: pageIds => pageIds.map(pageId => ({
      pageId,
      pageName: pageId.toUpperCase(),
      cellIndices: Uint32Array.from({ length: PAGES.get(pageId) }, (_, cell) => cell * 2),
    })),
    getExpressionMatrices: () => ({ choices: [{ value: 'mapped', label: 'Mapped (X)' }], automatic: { counts: { value: 'mapped', name: 'X' }, mapped: { value: 'mapped', name: 'X' } }, reason: null }),
    matrixToRead: matrix => (matrix === 'auto' ? 'mapped' : matrix),
    resolveExpressionMatrix: () => ({ matrix: 'X', read: null, label: 'Mapped (X)' }),
    // No gene is deleted.
    deletedGeneKeys: () => [],
    geneDeletion: () => null,
    // Genes are read for every open cell (no gene sample).
    geneCellsOf: async () => null, geneCellsNow: () => null,
    matrixHoldsCounts: () => false,
    expressionTransformOf: () => ({ normalize: false, log1p: false }),
    runValues: async () => ({ transform: { normalize: false, log1p: false }, sizes: null, key: 'raw', record: null }),
    async getGeneKeys() { return this.getAvailableVariables('gene_expression').map(gene => gene.key); },
    // No coloring field: each analysis falls back to its ranked default.
    getColoringCategoricalField() { return null; },
    getAvailableVariables(type) {
      if (type === 'gene_expression') return GENES.map(key => ({ key: called('var', key) }));
      if (type === 'categorical_obs') {
        return [
          ...(this.column === null ? [] : [{ key: called('obs', 'cell_type'), categories: this.column.categories?.map(name => called('category', name)), categoryCount: this.column.categories?.length ?? null, _fieldIndex: 0 }]),
          { key: called('obs', 'sample'), categories: ['s1', 's2'], categoryCount: 2, _fieldIndex: 1 },
        ];
      }
      if (type === 'continuous_obs') return [{ key: called('obs', 'age') }, { key: 'n_counts' }];
      return [];
    },
    getVariableInfo(type, key) {
      return this.getAvailableVariables(type).find(variable => variable.key === key) ?? null;
    },
    async ensureObsFieldLoaded(key) {
      if (key === called('obs', 'cell_type')) return cellTypes(this);
      if (key === called('obs', 'sample')) return { kind: 'category', codes: CODES.map(code => code % 2), categories: ['s1', 's2'], categoryCss: () => 'rgb(0,0,0)' };
      return null;
    },
    // Several fields at once (Quick), each as it is read.
    async fetchBulkObsFields({ obsFields }) {
      return {
        fields: Object.fromEntries(obsFields.map(key => [key, key === called('obs', 'cell_type') ? cellTypes(this)
          : key === called('obs', 'sample') ? { kind: 'category', codes: CODES.map(code => code % 2), categories: ['s1', 's2'] }
            : { kind: 'continuous', values: Float32Array.from(CODES) }])),
      };
    },
  };
  return layer;
}

function createUI(UI, dataLayer = createDataLayer()) {
  const ui = new UI({ comparisonModule: {}, dataLayer, multiVariableAnalysis: {}, container: null });
  ui._notifications = noticeCards({ error(message) { throw new Error(`unexpected notification: ${message}`); } });
  // The form is not mounted in node; the record is what is under test.
  ui._renderControls = () => {};
  return ui;
}

/** Let asynchronous group descriptions settle. */
async function settle() {
  for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0));
}

const CASES = [
  {
    label: 'marker genes',
    UI: GenesPanelUI,
    options: {
      groupBy: 'cell_type',
      compareAgainst: 'group',
      referenceGroup: 'NK cell',
      testGroups: { mode: 'subset', ids: ['T cell', 'B cell'] },
      cells: 'page:page-b',
      restIncludes: 'selected',
      minCells: 25,
      smallGroups: 'pool',
      method: 'ttest_overestim_var',
      pConvention: 'normal_tie',
      correction: 'bonferroni',
      direction: 'both',
      maxAdjP: 0.2,
      minLog2FC: 0.75,
      minPctIn: 12.5,
      maxPctRef: 60,
      excludePattern: '^RP[SL]',
      onlyGenes: 'list',
      onlyGenesList: { name: 'Mine', genes: ['CD3E', 'NKG7', 'LYZ'] },
      rankBy: 'auroc',
      topN: 7,
    },
    view: { show: 'clustered', selectedGroupId: 'category:1', heatmap: null },
  },
  {
    label: 'differential expression',
    UI: DEAnalysisUI,
    options: {
      compare: 'categories',
      pageA: 'page-c',
      pageB: 'page-a',
      field: 'cell_type',
      categoriesA: { mode: 'subset', ids: ['T cell'] },
      categoriesB: { mode: 'subset', ids: ['B cell', 'Monocyte'] },
      within: 'category',
      withinField: 'sample',
      withinCategories: { mode: 'subset', ids: ['s2'] },
      minCells: 4,
      method: 'ttest',
      correction: 'bonferroni',
      maxAdjP: 0.01,
      minLog2FC: 2,
      minPct: 30,
      onlyGenes: 'list',
      onlyGenesList: { name: 'Mine', genes: ['GNLY'] },
      labels: 25,
    },
    view: {},
  },
  {
    label: 'gene signature',
    UI: GeneSignatureUI,
    options: {
      geneSets: [{ name: 'T', genes: ['CD3E', 'GNLY'] }, { name: 'Myeloid', genes: ['LYZ', 'NOT_A_GENE'] }],
      method: 'module',
      controlSize: 30,
      bins: 12,
      seed: 7,
      maxRank: 900,
      plotType: 'boxplot',
      rescale: 'minmax',
      layout: 'each',
    },
    view: { shownSet: 1 },
    extra: { selectedPages: ['page-c', 'page-a'] },
  },
  {
    label: 'correlation',
    UI: CorrelationAnalysisUI,
    options: {
      variableX: { type: 'gene_expression', key: 'NKG7' },
      variableY: { type: 'continuous_obs', key: 'age' },
      method: 'spearman',
      colorBy: 'cell_type',
    },
    view: {},
    extra: { selectedPages: ['page-c', 'page-a'] },
  },
];

for (const { label, UI, options: changed, view, extra = {} } of CASES) {
  test(`${label}: settings go through a session and come back exactly`, async () => {
    const source = createUI(UI);
    const schema = source._getOptionsSchema();
    const defaults = schema.defaults(source._getOptionsContext());
    // Options the case names must be real ones; the rest keep their defaults.
    for (const key of Object.keys(changed)) assert.ok(schema.keys.includes(key), `${label} has option ${key}`);
    const options = { ...defaults, ...structuredClone(changed) };
    // Mode view state: the case's, filled from what the mode exports.
    const modeView = { ...source.exportSettings().view };
    for (const [key, value] of Object.entries(view)) if (value !== null) modeView[key] = value;
    const settings = {
      options,
      view: modeView,
      ...extra,
    };
    assert.deepEqual(Object.keys(source.exportSettings()).sort(), Object.keys(settings).sort());

    // The person has the form's options open, as they work in it.
    assert.equal(source.getFolds(), null, 'a form opens folded');
    const opened = { more: true, groups: [schema.groups[0].id] };
    source.setFolds(opened);
    source.importSettings(await throughSession(settings));
    await settle();
    const exported = await throughSession(source.exportSettings());
    assert.deepEqual(exported, settings, 'what was imported is what is exported');
    assert.deepEqual(source.getFolds(), opened, 'and what is open of the form stays open');

    const fresh = createUI(UI);
    fresh.importSettings(exported);
    await settle();
    assert.deepEqual(fresh.exportSettings(), settings, 'a fresh UI restores the record exactly');
    await source.destroy();
    await fresh.destroy();
  });

  test(`${label}: a settings record with an unknown or missing option is refused whole`, async () => {
    const ui = createUI(UI);
    const settings = ui.exportSettings();
    const before = structuredClone(settings);
    const extraKey = { ...settings, options: { ...settings.options, notAnOption: 1 } };
    assert.throws(() => ui.importSettings(extraKey), { code: 'options-refused' });
    const firstKey = Object.keys(settings.options)[0];
    const missing = structuredClone(settings);
    delete missing.options[firstKey];
    assert.throws(() => ui.importSettings(missing), { code: 'options-refused', message: new RegExp(firstKey) });
    assert.throws(() => ui.importSettings({ ...settings, extra: true }));
    assert.throws(() => ui.importSettings({ ...settings, view: { ...settings.view, folds: { more: true, groups: [] } } }));
    assert.deepEqual(ui.exportSettings(), before, 'a refused record changes nothing');
    await ui.destroy();
  });
}

/**
 * Quick and Detailed draw as their settings change; nothing is mounted here,
 * so the page selector is the record it would hold and no update is
 * scheduled: the settings are what is under test.
 */
function createFollowingUI(UI, dataLayer) {
  const ui = createUI(UI, dataLayer);
  ui._scheduleUpdate = () => {};
  ui._triggerUpdate = () => {};
  let choice = null;
  ui._pageSelector = { getChoice: () => choice, showChoice(next) { choice = next; }, updateCounts() {}, refresh() {}, destroy() {} };
  /** What the line above the plot says of settings the data does not hold. */
  ui.saidGone = '';
  ui._goneLine = { root: null, set: (_words, sentence = '') => { ui.saidGone = sentence; } };
  return ui;
}

/**
 * Every analysis with a setting that names a field, the setting made on
 * `cell_type`: `make` a UI, `choose` the field as a person or an action
 * does, `refused`: why a run or a drawing is refused now, or null.
 */
const SETTINGS_ON_A_FIELD = [
  ...[
    ['Marker genes', GenesPanelUI, { groupBy: 'cell_type' }],
    ['Differential expression', DEAnalysisUI, { compare: 'categories', field: 'cell_type', within: 'category', withinField: 'cell_type', replicates: 'cell_type' }],
    ['Differential expression, adjusted', DEAnalysisUI, { compare: 'pages', replicates: 'sample', adjustFor: ['cell_type'] }],
    ['Dot plot', DotplotUI, { groupBy: 'cell_type' }],
    ['Gene signature', GeneSignatureUI, { groupBy: 'cell_type' }],
    ['Composition', CompositionUI, { cellTypes: 'cell_type', samples: 'sample' }],
    ['Correlation', CorrelationAnalysisUI, { colorBy: 'cell_type' }],
  ].map(([name, UI, options]) => ({
    name,
    make: dataLayer => createUI(UI, dataLayer),
    choose: ui => ui.setOptions(options),
    refused: ui => ui._goneReason(ui.getOptions()),
    run: async ui => {
      const why = await runForm(ui);
      if (why !== null) throw why;
    },
  })),
  {
    name: 'Quick',
    make: dataLayer => createFollowingUI(QuickInsights, dataLayer),
    choose: ui => ui.setFields({ categorical: ['cell_type', 'sample'] }),
    refused: ui => (ui._goneObsKeys().length === 0 ? null : ui._goneText(ui._goneObsKeys())),
    // Its insights are of the fields the dataset holds: the one that is gone is left out, never read.
    run: async ui => {
      const insights = await ui._computeInsights(['page-a'], null, holdCells(ui.dataLayer, { pageIds: ['page-a'] }));
      assert.deepEqual(insights.categoricalSummaries.map(summary => summary.field), ['sample']);
      throw new RangeError('Quick showed the fields the dataset holds');
    },
  },
  {
    name: 'Detailed',
    make: dataLayer => createFollowingUI(DetailedAnalysisUI, dataLayer),
    choose: ui => ui.setPlot({ variable: { type: 'categorical_obs', key: 'cell_type' } }),
    refused: ui => (ui._goneVariable() === null ? null : ui._goneText([ui._goneVariable()])),
    run: async ui => {
      assert.ok(!ui._canRunAnalysis(), 'nothing is plotted of a variable the dataset no longer holds');
      throw new RangeError('Detailed plots nothing');
    },
  },
];

for (const { name, make, choose, refused, run } of SETTINGS_ON_A_FIELD) {
  test(`${name}: settings that name a field are kept and put back whatever the column under its key holds since`, async () => {
    const dataLayer = createDataLayer();
    const source = make(dataLayer);
    choose(source);
    await settle();
    const saved = await throughSession(source.exportSettings());
    assert.equal(refused(source), null);
    const uis = [source];
    for (const [since, column] of COLUMN_SINCE) {
      // The column moves under the key and the page says so: the settings are the same value.
      dataLayer.column = column;
      source.onFieldsChanged();
      await settle();
      assert.deepEqual(source.exportSettings(), saved, `kept with the column ${since}`);
      // Put back on a page whose column is that one (an undo, a saved session): the settings as they were.
      const target = make(createDataLayer({ column }));
      uis.push(target);
      target.importSettings(structuredClone(saved));
      await settle();
      assert.deepEqual(target.exportSettings(), saved, `put back with the column ${since}`);
      for (const ui of [source, target]) {
        const reason = refused(ui);
        if (column !== null) {
          assert.equal(reason, null, `with the column ${since}, nothing is said to be gone`);
          continue;
        }
        // Gone: said by the field's name, and refused only when it is run.
        assert.ok(typeof reason === 'string' && reason.includes('cell_type'), `the field that is gone is named: ${reason}`);
        await assert.rejects(run(ui), RangeError);
        assert.deepEqual(ui.exportSettings(), saved, 'a refused run changes no setting');
      }
    }
    // The field is there again: the same settings run on it, nothing was lost meanwhile.
    dataLayer.column = { categories: CATEGORIES };
    source.onFieldsChanged();
    await settle();
    assert.equal(refused(source), null);
    assert.deepEqual(source.exportSettings(), saved);
    for (const ui of uis) await ui.destroy();
  });
}

/**
 * Deleting a gene is a choice of what is shown: the gene is still tested
 * with every gene, and a setting that names it (a gene list, a gene set, an
 * axis), by its name or its case, is refused on the Run row until the
 * person restores it; one deleted for good is said as no longer held.
 */
test('a setting that names a gene the person deleted is refused until it is restored, by the name it was given', async () => {
  const dataLayer = createDataLayer();
  const fields = GENES.map(key => ({ key, kind: 'continuous' }));
  dataLayer.state.varData = { fields };
  // The data layer's own reads of a deletion, over the genes the page lists.
  for (const name of ['geneDeletion', 'deletedGeneKeys', '_getGeneFieldIndexMap', '_isMappedGene', '_createFieldIndexLookup']) dataLayer[name] = DataLayer.prototype[name];
  const cases = [
    [GenesPanelUI, { onlyGenes: 'list', onlyGenesList: { name: 'B', genes: ['ms4a1', 'LYZ'] } }, 'Gene list'],
    [DEAnalysisUI, { compare: 'categories', field: 'cell_type', onlyGenes: 'list', onlyGenesList: { name: 'B', genes: ['MS4A1'] } }, 'Gene list'],
    [DotplotUI, { groupBy: 'cell_type', geneSets: [{ name: 'B', genes: ['LYZ', 'MS4A1'] }] }, 'Genes'],
    [GeneSignatureUI, { groupBy: 'cell_type', geneSets: [{ name: 'B', genes: ['Ms4a1'] }] }, 'Gene sets'],
    [CorrelationAnalysisUI, { variableX: { type: 'gene_expression', key: 'MS4A1' } }, 'X axis'],
  ];
  for (const [UI, options, label] of cases) {
    const ui = createUI(UI, dataLayer);
    ui.setOptions(options);
    await settle();
    const title = ui._getTitle();
    assert.equal(ui._goneReason(ui.getOptions()), null, `${title}: no gene is deleted`);
    fields[1]._isDeleted = true;
    assert.equal(ui._goneReason(ui.getOptions()), `${label}: "MS4A1" was deleted; restore it from Deleted fields, or choose another gene.`, title);
    assert.equal(ui._goneWords({ control: label, deleted: ui._goneOption(ui.getOptions()).deleted }), `${label}: a deleted gene`, title);
    await assert.rejects(ui.takeRun(), RangeError, title);
    // Deleted for good: no longer held.
    fields[1]._isPurged = true;
    assert.equal(ui._goneReason(ui.getOptions()), `${label}: "MS4A1" is no longer in this dataset.`, title);
    delete fields[1]._isDeleted;
    delete fields[1]._isPurged;
    assert.equal(ui._goneReason(ui.getOptions()), null, `${title}: restored, the setting runs`);
    // A gene of another name deleted leaves a setting that does not name it alone.
    fields[2]._isDeleted = true;
    assert.equal(ui._goneReason(ui.getOptions()), null, `${title}: NKG7 deleted`);
    delete fields[2]._isDeleted;
    await ui.destroy();
  }
});

/** The actions on `ui`, the analysis the panel shows. */
function actionsOn(t, ui) {
  const mode = ANALYSIS_MODES.find(({ options }) => options?.id === ui._getOptionsSchema().id);
  const actions = createActionDispatcher({ catalog: createActionCatalog(ACTION_DEFINITIONS) });
  const nothing = () => {};
  t.after(installAnalysisActions({
    actions, dockable: { place: nothing }, section: null, describeOpenDataset: () => null,
    comparisonModule: {
      dataLayer: ui.dataLayer, getPanelUI: () => ui, readPanelUI: (_id, read) => read(ui), listPanelUIs: () => [], getOpenMode: () => mode.id,
      getAnalysisWindowManager: () => ({ listWindows: () => [] }), openMode: nothing, closeOpenMode: nothing, locateUI: () => ({ modeId: mode.id, where: 'panel' }), isUntouched: () => false,
      setChangeRecorder: nothing, setRunRequester: nothing, setFigureAdder: nothing, setComputedResults: nothing, setOpenDatasetDescriber: nothing, setHistoryReader: nothing,
    },
  }));
  return { actions, mode };
}

/** `analysis.<name>.set` as an agent dispatches it to `ui`. */
function settingFromAnAgent(t, ui) {
  const { actions, mode } = actionsOn(t, ui);
  return options => actions.dispatch(`analysis.${mode.name}.set`, { options }, { origin: 'agent', agent: 'Claude' });
}

/** What another dataset calls the field `cell_type` and its category. */
const OTHER_NAMES = Object.freeze({
  fields: [{ from: 'cell_type', to: 'Types' }],
  categories: [{ field: 'sample', from: 'T cell', to: 'of another field' }, { field: 'cell_type', from: 'T cell', to: 'T lymphocyte' }],
});

/**
 * What a step of the analysis `mode` sets where it is applied again, its field
 * and category mapped to the names there (null: they have the same):
 * `given`, with what the step says beside it from the settings it left
 * (`completes`), those of the analysis it reads beside them (`reads`, by its id).
 */
function elsewhere(mode, given, settings, { type = `analysis.${mode.name}.set`, mapping = OTHER_NAMES, reads = {} } = {}) {
  const definition = ACTION_DEFINITIONS.find(each => each.type === type);
  const left = domain => (domain === 'analysis' ? { docked: { modes: { [mode.id]: { settings }, ...reads } }, windows: [] } : undefined);
  return mapParams(definition, { ...given, ...definition.completes(given, left, left) }, mapping);
}

/**
 * Every option that names categories of a field, by its analysis: the other
 * options it applies with (`with`), its field set on `cell_type`, and what
 * its field is set to after (`then`).
 */
const NAMES_CATEGORIES = [
  { UI: GenesPanelUI, option: 'testGroups', with: {} },
  { UI: GenesPanelUI, option: 'referenceGroup', with: { compareAgainst: 'group' } },
  { UI: DEAnalysisUI, option: 'categoriesA', with: { compare: 'categories' } },
  { UI: DEAnalysisUI, option: 'categoriesB', with: { compare: 'categories' } },
  { UI: DEAnalysisUI, option: 'groups', with: { compare: 'any' } },
  { UI: DEAnalysisUI, option: 'reference', with: { compare: 'any' } },
  { UI: DEAnalysisUI, option: 'withinCategories', with: { compare: 'pages', within: 'category' } },
  { UI: DEAnalysisUI, option: 'responseIn', with: { compare: 'pages', within: 'against' } },
  { UI: DEAnalysisUI, option: 'lessThatIn', with: { compare: 'pages', within: 'against' } },
  { UI: DotplotUI, option: 'groups', with: {} },
  { UI: GeneSignatureUI, option: 'groups', with: {} },
  { UI: ClonesUI, option: 'reference', with: { clones: '', groups: '', samples: '' } },
  { UI: CompositionUI, option: 'onlyTypes', with: { samples: 'sample' } },
  // The one other field is the cell types here: the condition goes to none.
  { UI: CompositionUI, option: 'reference', with: { cellTypes: 'sample', samples: '' }, then: '' },
  { UI: GenomeHeatmapUI, option: 'rows', with: {} },
];

test('a category an option names that its field does not have is said and never run on, in every analysis; an action may name only those there are', async t => {
  const declared = ANALYSIS_MODES.flatMap(mode => (mode.options?.entries ?? []).filter(entry => entry.categoryOf !== undefined).map(entry => `${mode.options.id}.${entry.key}`));
  const seen = [];
  for (const { UI, option, with: others, then = 'sample' } of NAMES_CATEGORIES) {
    const dataLayer = createDataLayer();
    const ui = createUI(UI, dataLayer);
    const schema = ui._getOptionsSchema();
    const entry = schema.entry(option);
    const what = `${schema.id}.${option}`;
    seen.push(what);
    const naming = name => (entry.kind === 'groups' ? { mode: 'subset', ids: [name] } : name);
    const set = settingFromAnAgent(t, ui);
    ui.setOptions({ ...others, [entry.categoryOf]: 'cell_type' });
    await set({ [option]: naming('T cell') });
    assert.ok(schema.isVisible(option, ui.getOptions(), ui._contextNow()), `${what} applies`);
    assert.equal(ui._goneReason(ui.getOptions()), null, what);

    // An action that names one the field does not have changes nothing, and is told those it has.
    const before = ui.exportSettings();
    await assert.rejects(set({ [option]: naming('T-cell') }), {
      name: 'ActionRefused', code: 'no-such-category', missing: { kind: 'category', name: 'T-cell', field: 'cell_type' }, message: `${entry.label}: "cell_type" has no category "T-cell"; its categories are "T cell", "B cell", "NK cell" and "Monocyte".`,
    }, what);
    assert.throws(() => ui.setOptions({ [entry.categoryOf]: 'Cell type' }), { code: 'options-refused', missing: { kind: 'field', name: 'Cell type', field: null } }, what);
    assert.deepEqual(ui.exportSettings(), before, what);

    // Applied again, the step sets the field too where one before it chose it: the settings there may hold another.
    const mode = ANALYSIS_MODES.find(({ options }) => options?.id === schema.id);
    const alone = { options: { [option]: naming('T cell') } };
    const whole = { options: { [entry.categoryOf]: 'cell_type', [option]: naming('T cell') } };
    for (const given of [alone, whole]) {
      assert.deepEqual(elsewhere(mode, given, before), { options: { [entry.categoryOf]: 'Types', [option]: naming('T lymphocyte') } }, what);
      assert.deepEqual(elsewhere(mode, given, before, { mapping: null }), whole, what);
    }

    // Another column under the key: the name is kept, said, and nothing runs on it.
    dataLayer.column = { categories: ['alpha', 'beta'] };
    ui.onFieldsChanged();
    await settle();
    const missing = `${entry.label}: 1 missing. "cell_type" has no category "T cell". Choose again.`;
    assert.equal(ui.runBlocker(), missing, what);
    await assert.rejects(ui.takeRun(), { code: 'analysis-run-blocked', message: missing }, what);
    assert.deepEqual(ui.exportSettings(), before, `${what}: kept`);

    // Clusters by their numbers: those of another run are others, whatever their numbers.
    dataLayer.column = { categories: ['0', '1', '2'], of: 'first run' };
    ui.onFieldsChanged();
    await settle();
    assert.deepEqual(ui.setOptions({ [option]: naming('1') }), [option], what);
    assert.equal(ui._goneReason(ui.getOptions()), null, what);
    const saved = await throughSession(ui.exportSettings());
    assert.deepEqual(saved.groupsOf, { [option]: 'first run' }, what);
    const other = `${entry.label}: new clusters. Cluster "1" of "cell_type" is not the cluster this was set up with. Choose again.`;
    dataLayer.column = { categories: ['0', '1', '2'], of: 'second run' };
    ui.onFieldsChanged();
    await settle();
    assert.equal(ui.runBlocker(), other, what);
    assert.deepEqual(ui.exportSettings(), saved, `${what}: kept`);
    // The state put back where the clusters came out different says the same; where they are the ones it was saved with, it runs.
    for (const [of, reason] of [['second run', other], ['first run', null], [null, null]]) {
      const page = createUI(UI, createDataLayer({ column: { categories: ['0', '1', '2'], of } }));
      page.importSettings(structuredClone(saved));
      await settle();
      assert.equal(page._goneReason(page.getOptions()), reason, `${what} put back on ${of}`);
      assert.deepEqual(page.exportSettings(), saved, what);
      await page.destroy();
    }
    // The number as it is seen now is an ordinary choice: of the clusters there are.
    assert.deepEqual(ui.setOptions({ [option]: naming('1') }), [option], `${what}: another choice of the same number`);
    assert.equal(ui._goneReason(ui.getOptions()), null, what);
    assert.deepEqual(ui.setOptions({ [option]: naming('1') }), [], `${what}: the same choice again`);
    // An option of another field names none of them any more.
    ui.setOptions({ [entry.categoryOf]: then });
    assert.equal(ui.exportSettings().groupsOf, undefined, what);
    await ui.destroy();
  }
  assert.deepEqual(seen.sort(), declared.sort(), 'every option that names categories is held here');
});

test('a run says the reference it took of two groups where its form named none, and applied again takes the same, whatever Automatic is there', async t => {
  const dataLayer = createDataLayer({ column: { categories: ['T cell', 'B cell'] } });
  const ui = createUI(DEAnalysisUI, dataLayer);
  const { actions, mode } = actionsOn(t, ui);
  /** @type {string[]} */
  const ran = [];
  const { takeRun, computeRun, landRun } = runStages(({ given }) => ran.push(ui._optionsTaken({ ...ui.getOptions(), ...given }).reference));
  Object.assign(ui, { takeRun, computeRun, landRun });
  const form = { compare: 'any', field: 'cell_type', groups: { mode: 'all' }, reference: '', replicates: 'sample' };
  const opened = () => ui.setOptions(form);
  const again = reference => actions.dispatch('analysis.run', { analysis: mode.name, in: 'panel', reference }, { origin: 'user', ofStep: true });

  // The step says which, from the result, and by the names of the dataset it is applied to.
  const settings = { options: form };
  const result = { provenance: { options: { ...form, reference: 'T cell' } } };
  const step = more => elsewhere(mode, { analysis: mode.name, in: 'panel' }, settings, { type: 'analysis.run', reads: { [mode.id]: { settings, result, ...more } } });
  assert.deepEqual(step().reference, { field: 'Types', category: 'T lymphocyte' });
  assert.equal(step({ settings: { options: { ...form, reference: 'T cell' } } }).reference, undefined, 'one the form names is its own step\'s');
  assert.equal(step({ result: { provenance: { options: form } } }).reference, undefined, 'none was taken of more than two');

  opened();
  await ui.readyToRun();
  assert.equal(ui._optionsTaken().reference, 'T cell', 'Automatic: the first listed');
  await again({ field: 'cell_type', category: 'T cell' });
  assert.deepEqual([ran.at(-1), ui.getOptions().reference], ['T cell', ''], 'the same: the form stands as it was');
  await again({ field: 'cell_type', category: 'B cell' });
  assert.deepEqual([ran.at(-1), ui.getOptions().reference], ['B cell', 'B cell'], 'it took the other');
  // Of another field, or of other groups than it compared, it says nothing.
  for (const [form, reference] of [[{ field: 'sample', replicates: 'cell_type' }, { field: 'cell_type', category: 'B cell' }]]) {
    opened();
    ui.setOptions(form);
    await again(reference);
    assert.equal(ran.at(-1), 's1');
  }
  // A category that is not there is said, and no other is taken for it.
  opened();
  await assert.rejects(again({ field: 'cell_type', category: 'before' }), { name: 'ActionRefused', code: 'no-such-category', missing: { kind: 'category', name: 'before', field: 'cell_type' } });
  assert.equal(ui.getOptions().reference, '');
  // More than two groups: which differ from which was not asked.
  dataLayer.column = { categories: CATEGORIES };
  ui.onFieldsChanged();
  opened();
  await again({ field: 'cell_type', category: 'B cell' });
  assert.equal(ran.at(-1), '');
  await ui.destroy();
});

test('the group whose rows a result lists names, on another dataset, the category it was of; a name of no one field says none', () => {
  // The field that is not asked for is another, whose T cell is another there.
  const each = { within: 'each', withinField: 'cell_type', field: 'sample' };
  const over = { compare: 'any', field: 'cell_type', reference: 'NK', withinField: 'sample' };
  const both = { ...over, ...each, field: 'cell_type' };
  const differential = options => ({ differential: { settings: { options: { compare: 'categories', reference: '', within: '', ...options } } } });
  const [T, there] = ['T cell', 'T lymphocyte'];
  const [asGroup, asComparison] = [{ groups_field: 'Types' }, { compared_field: 'Types' }];
  for (const [name, options, view, shown, of, reads] of [
    ['markers', { groupBy: 'cell_type' }, { group: T }, { group: there }, asGroup],
    ['samples', { cellTypes: 'cell_type' }, { group: T }, { group: there }, asGroup],
    ['composition', { cellTypes: 'cell_type' }, { group: T }, { group: there }, asGroup],
    ['differential', each, { group: T }, { group: there }, asGroup],
    ['differential', over, { comparison: T }, { comparison: there }, asComparison],
    ['differential', both, { group: T, comparison: T }, { group: there, comparison: there }, { ...asGroup, ...asComparison }],
    // The one test of any difference is no group's.
    ['differential', over, { comparison: '' }, { comparison: '' }, null],
    ['enrichment', { source: 'differential', method: 'gsea' }, { group: T }, { group: there }, asGroup, differential(each)],
    ['enrichment', { source: 'differential', method: 'gsea' }, { group: T }, { group: there }, asGroup, differential(over)],
    ['enrichment', { source: 'differential', method: 'gsea' }, { group: `${T} · ${T}` }, { group: `${T} · ${T}` }, null, differential(both)],
    ['enrichment', { source: 'differential', method: 'ora' }, { group: `Higher in ${T}` }, { group: `Higher in ${T}` }, null, differential(over)],
  ]) {
    const mode = ANALYSIS_MODES.find(({ name: known }) => known === name);
    const step = elsewhere(mode, { analysis: name, view }, { options }, { type: 'analysis.view.set', reads });
    assert.deepEqual(step, { analysis: name, view: shown, ...(of === null ? {} : { of }) }, `${name}: ${JSON.stringify(view)} of ${JSON.stringify({ ...options, ...reads?.differential.settings.options })}`);
  }
});

test('Detailed holds the groups it shows to those their field has: one it lacks is said and nothing drawn, clusters computed again are others, and an action may name only those there are', async () => {
  const dataLayer = createDataLayer();
  const ui = createFollowingUI(DetailedAnalysisUI, dataLayer);
  // Of its controls the line that says what is gone is under test.
  ui._controlsContainer = {};
  ui._renderControls = () => ui._sayGone();
  const some = (...ids) => ({ mode: 'subset', ids });
  const moved = async column => {
    dataLayer.column = column;
    ui.onFieldsChanged();
    await settle();
  };
  const plotted = { type: 'continuous_obs', key: 'age' };
  const groups = async (...ids) => {
    await ui.readCategoriesNamed({ groups: some(...ids) });
    return ui.setPlot({ options: { groups: some(...ids) } });
  };
  ui.setPlot({ variable: plotted, plot: 'boxplot', options: { groupBy: 'cell_type' } });
  assert.equal(await groups('T cell', 'Monocyte'), true);
  assert.equal(ui.saidGone, '');
  assert.equal(ui._canRunAnalysis(), true);

  const before = ui.exportSettings();
  await assert.rejects(groups('T-cell'), {
    code: 'no-such-category', message: 'Groups to show: "cell_type" has no category "T-cell"; its categories are "T cell", "B cell", "NK cell" and "Monocyte".',
    missing: { kind: 'category', name: 'T-cell', field: 'cell_type' },
  });
  assert.throws(() => ui.setPlot({ options: { groupBy: 'Cell type' } }), { code: 'options-refused', missing: { kind: 'field', name: 'Cell type', field: null } });
  assert.throws(() => ui.setPlot({ variable: { type: 'gene_expression', key: 'CD3' } }), { code: 'variable-unknown', missing: { kind: 'gene', name: 'CD3', field: null } });
  assert.deepEqual(ui.exportSettings(), before);

  // Another column under the key: the groups are kept, said, and nothing is drawn of them.
  await moved({ categories: ['T cell', 'beta'] });
  assert.equal(ui.saidGone, 'Groups to show: 1 missing. "cell_type" has no category "Monocyte". Choose again.');
  assert.equal(ui._canRunAnalysis(), false);
  assert.deepEqual(ui.exportSettings(), before);

  // Clusters by their numbers: those of another run are others, whatever their numbers, here and where the state is put back.
  await moved({ categories: ['0', '1', '2'], of: 'first run' });
  await groups('1');
  assert.equal(ui.saidGone, '');
  const saved = await throughSession(ui.exportSettings());
  assert.deepEqual(saved.groupsOf, { groups: 'first run' });
  const other = 'Groups to show: new clusters. Cluster "1" of "cell_type" is not the cluster this was set up with. Choose again.';
  await moved({ categories: ['0', '1', '2'], of: 'second run' });
  assert.equal(ui.saidGone, other);
  assert.equal(ui._canRunAnalysis(), false);
  for (const [of, runs] of [['second run', false], ['first run', true]]) {
    const page = createFollowingUI(DetailedAnalysisUI, createDataLayer({ column: { categories: ['0', '1', '2'], of } }));
    page.importSettings(structuredClone(saved));
    await settle();
    assert.equal(page._canRunAnalysis(), runs, of);
    assert.deepEqual(page.exportSettings(), saved);
    await page.destroy();
  }
  // Chosen again it is of the clusters there are; another field takes the groups back.
  await groups('1');
  assert.equal(ui._canRunAnalysis(), true);
  ui.setPlot({ options: { groupBy: 'sample' } });
  assert.deepEqual(ui.exportSettings().options.groups, { mode: 'all' });
  assert.equal(ui.exportSettings().groupsOf, undefined);
  const wrong = { ...saved, groupsOf: { groupBy: 'first run' } };
  assert.throws(() => ui.importSettings(wrong), { code: 'analysis-form-groups-of' });
  await ui.destroy();
});

test('what the person renames is the same choice under its new name, in every setting of every analysis that names a field, a gene or a category', async () => {
  const some = (...ids) => ({ mode: 'subset', ids });
  const refusedOf = ui => ui._goneReason(ui.getOptions());
  const set = (UI, options) => ({ name: UI.name, make: layer => createUI(UI, layer), choose: ui => ui.setOptions(options), refused: refusedOf });
  const naming = NAMES_CATEGORIES.map(({ UI, option, with: others }) => {
    const entry = createUI(UI)._getOptionsSchema().entry(option);
    const { choose, ...each } = set(UI, { [option]: entry.kind === 'groups' ? some('T cell', 'Monocyte') : 'T cell' });
    return { ...each, name: `${UI.name} ${option}`, choose: async ui => {
      ui.setOptions({ ...others, [entry.categoryOf]: 'cell_type' });
      await settle();
      choose(ui);
    } };
  });
  const gene = { type: 'gene_expression', key: 'NKG7' };
  const cases = [
    ...SETTINGS_ON_A_FIELD, ...naming, set(CorrelationAnalysisUI, { variableX: gene, variableY: { type: 'continuous_obs', key: 'age' } }),
    {
      ...SETTINGS_ON_A_FIELD.at(-1),
      choose: async ui => {
        const groups = some('T cell', 'Monocyte');
        ui.setPlot({ variable: gene, options: { groupBy: 'cell_type', splitBy: 'sample' } });
        await ui.readCategoriesNamed({ groups });
        ui.setPlot({ options: { groups } });
      },
      refused: ui => ui._goneVariable() ?? ui._goneOption(),
    },
    {
      ...SETTINGS_ON_A_FIELD.at(-1),
      name: 'Detailed, the pairs its brackets compare',
      choose: ui => ui.setPlot({
        variable: gene, options: { groupBy: 'cell_type' }, plot: 'boxplot',
        plotOptions: [{ option: 'brackets', value: 'chosen' }, { option: 'bracketPairs', value: [['T cell', 'Monocyte']] }],
      }),
      refused: ui => ui._goneVariable() ?? ui._goneOption(),
    },
  ];
  // One field is given the name the other had.
  const renames = [['obs', 'cell_type', 'Types'], ['obs', 'sample', 'cell_type'], ['obs', 'age', 'Years'], ['category', 'T cell', 'T lymphocyte'], ['var', 'NKG7', 'A killer gene']];
  const now = new Map(renames.map(([, name, to]) => [name, to]));
  for (const { name, make, choose, refused } of cases) {
    const dataLayer = createDataLayer();
    const ui = make(dataLayer);
    await choose(ui);
    await settle();
    const saved = ui.exportSettings();
    const step = async (source, key, to) => {
      dataLayer.rename(source, key, to);
      ui.onFieldsChanged();
      await settle();
      assert.equal(refused(ui), null, `${name}: ${key} as ${to}`);
    };
    for (const rename of renames) await step(...rename);
    // "sample" is a way to draw Composition's bars too, which is no field.
    const renamed = JSON.parse(JSON.stringify(saved), (key, value) => (key === 'barsBy' ? value : now.get(value) ?? value));
    assert.notDeepEqual(renamed, JSON.parse(JSON.stringify(saved)), name);
    assert.deepEqual(JSON.parse(JSON.stringify(ui.exportSettings())), renamed, name);
    // Each given its own name again, the last first.
    for (const [source, key] of renames.toReversed()) await step(source, key, key);
    assert.deepEqual(ui.exportSettings(), saved, `${name}: as it was`);
    await ui.destroy();
  }

  // A name that was missing is of nothing here: another name for what the file calls so does not make it a choice.
  const dataLayer = createDataLayer();
  dataLayer.rename('obs', 'cell_type', 'Types');
  dataLayer.rename('category', 'T cell', 'T lymphocyte');
  const ui = createUI(GenesPanelUI, dataLayer);
  const missing = { ...ui.exportSettings(), options: { ...ui.getOptions(), groupBy: 'Types', testGroups: some('T cell') } };
  ui.importSettings(structuredClone(missing));
  dataLayer.rename('category', 'T cell', 'T');
  ui.onFieldsChanged();
  await settle();
  assert.deepEqual(ui.exportSettings(), missing);
  assert.match(refusedOf(ui), /has no category "T cell"/);
  await ui.destroy();
});

test('the page whose cells an analysis is set to is kept, said and never run on once it is deleted, and runs again with the page', async t => {
  const kept = PAGES.get('page-b');
  t.after(() => { PAGES.set('page-b', kept); });
  const scoped = [GenesPanelUI, DEAnalysisUI, DotplotUI, GeneSignatureUI, CompositionUI, DetailedAnalysisUI];
  for (const UI of scoped) {
    PAGES.set('page-b', kept);
    const dataLayer = createDataLayer();
    const ui = UI === DetailedAnalysisUI ? createFollowingUI(UI, dataLayer) : createUI(UI, dataLayer);
    const schema = UI === DetailedAnalysisUI ? DETAILED_OPTIONS : ui._getOptionsSchema();
    const what = schema.id;
    const entry = schema.entries.find(each => each.scope === true);
    // Of a field's groups: those of pages are the pages' own cells.
    const options = { ...(UI === GeneSignatureUI || UI === DetailedAnalysisUI ? { groupBy: 'sample' } : {}), [entry.key]: 'page:page-b' };
    if (UI === DetailedAnalysisUI) ui.setPlot({ variable: { type: 'categorical_obs', key: 'cell_type' }, options });
    else ui.setOptions(options);
    const reason = () => (UI === DetailedAnalysisUI ? ui.saidGone || null : ui._goneReason(ui.getOptions()));
    const before = ui.exportSettings();
    assert.equal(reason(), null, what);

    PAGES.delete('page-b');
    ui.onHighlightChanged();
    await settle();
    assert.match(reason(), new RegExp(`^${entry.label}: a deleted page\\. .*Choose again\\.$`), what);
    assert.deepEqual(ui.exportSettings(), before, `${what}: kept`);
    if (UI !== DetailedAnalysisUI) await assert.rejects(ui.takeRun(), { code: 'analysis-run-blocked' }, what);

    PAGES.set('page-b', kept);
    ui.onHighlightChanged();
    await settle();
    assert.equal(reason(), null, `${what}: undone`);
    assert.deepEqual(ui.exportSettings(), before, what);
    await ui.destroy();
  }
});

test('what another analysis sets of a form leaves the rest of it as the person has it, with what is said of it', async () => {
  const dataLayer = createDataLayer({ column: { categories: ['0', '1', '2'], of: 'first run' } });
  const ui = createUI(DEAnalysisUI, dataLayer);
  const some = (...ids) => ({ mode: 'subset', ids });
  ui.setOptions({ compare: 'categories', field: 'cell_type', categoriesA: some('1'), categoriesB: some('2'), minCells: 7 });
  // The clusters are computed again: those chosen are not the ones there are.
  dataLayer.column = { categories: ['0', '1', '2'], of: 'second run' };
  ui.onFieldsChanged();
  await settle();
  const refused = () => ui._goneReason(ui.getOptions());
  const said = refused();
  assert.match(said, /new clusters\. .*Choose again\.$/);
  // Samples' "Adjust for sample", its replicates another field.
  const samples = Object.assign(Object.create(SamplesUI.prototype), {
    _lastResult: { full: { samples: { field: 'cell_type' } } },
    comparisonModule: { getUI: () => ui, openAnalysis: (_mode, preset) => ui.applyPreset(preset) },
  });
  const before = ui.getOptions();
  await samples._adjustFor('sample');
  assert.deepEqual(ui.getOptions(), { ...before, replicates: 'cell_type', adjustFor: ['sample'] });
  assert.equal(refused(), said, 'the clusters are still to be chosen again');
  await assert.rejects(ui.applyPreset({ options: {}, set: {} }), { code: 'analysis-form-preset-both' });
  await ui.destroy();
  // Marker genes' "Relax filters" of a result whose field is gone since.
  const markers = createUI(GenesPanelUI, dataLayer);
  markers.setOptions({ groupBy: 'cell_type', maxAdjP: 0.01, minCells: 7 });
  dataLayer.column = null;
  markers.onFieldsChanged();
  await settle();
  const strict = markers.getOptions();
  markers._relaxFilters();
  assert.deepEqual(markers.getOptions(), { ...strict, direction: 'both', maxAdjP: 1, minLog2FC: 0, minPctIn: 0, maxPctRef: 100 });
  await markers.destroy();
});

test('what one group of a comparison takes leaves the other; a category in both is refused, one shown without a name is found by what it is shown as', async () => {
  const dataLayer = createDataLayer({ column: { categories: ['T cell', 'B cell', '', 'Monocyte'] } });
  const ui = createUI(DEAnalysisUI, dataLayer);
  const some = (...ids) => ({ mode: 'subset', ids });
  ui.setOptions({ compare: 'categories', field: 'cell_type', categoriesA: some('T cell'), categoriesB: some('B cell', 'Monocyte') });
  ui.setOptions({ categoriesA: some('T cell', 'Monocyte') });
  assert.deepEqual([ui.getOptions().categoriesA, ui.getOptions().categoriesB], [some('T cell', 'Monocyte'), some('B cell')]);
  assert.throws(() => ui.setOptions({ categoriesB: some('B cell', 'T cell') }), { code: 'options-refused' });
  ui.setOptions({ categoriesB: some('(empty)') });
  assert.deepEqual(ui.getOptions().categoriesB, some(''));
  assert.equal(ui._goneReason(ui.getOptions()), null);
  // The comparison is said by the name it is shown with, never by none.
  ui.runBlocker();
  await settle();
  assert.deepEqual(ui._resolveGroups(ui._optionsTaken()).groups.map(({ name }) => name), ['T cell + Monocyte', '(empty)']);
  await ui.destroy();
});

test('an analysis that follows its settings says where its settings record holds what they name', async () => {
  // Quick and Detailed, set as a person or an action sets them: what each `follows` entry reads of the settings
  // a state keeps is the value its parameter was given.
  const chosen = {
    quick: [QuickInsights, ui => ui.setFields({ categorical: ['cell_type', 'sample'], continuous: ['age'] }), { categorical: ['cell_type', 'sample'], continuous: ['age'] }],
    detailed: [DetailedAnalysisUI, ui => ui.setPlot({ variable: { type: 'continuous_obs', key: 'age' }, options: { groupBy: 'cell_type', splitBy: 'sample' } }),
      { variable: { type: 'continuous_obs', key: 'age' }, options: { ...DETAILED_OPTIONS.defaults({}), groupBy: 'cell_type', splitBy: 'sample' } }],
  };
  const following = ANALYSIS_MODES.filter(mode => mode.options === null);
  assert.deepEqual(following.map(mode => mode.name).sort(), Object.keys(chosen).sort(), 'every analysis without options is held here');
  for (const mode of following) {
    const [UI, choose, given] = chosen[mode.name];
    const ui = createFollowingUI(UI, createDataLayer());
    assert.deepEqual(Object.fromEntries(mode.follows.map(entry => [entry.key, entry.held(ui.exportSettings())])),
      Object.fromEntries(mode.follows.map(entry => [entry.key, entry.kind === 'fields' ? [] : entry.kind === 'options' ? entry.schema.defaults({}) : null])), `${mode.title}, before a choice`);
    choose(ui);
    const kept = await throughSession(ui.exportSettings());
    assert.deepEqual(Object.fromEntries(mode.follows.map(entry => [entry.key, entry.held(kept)])), given, mode.title);
    await ui.destroy();
  }
});

test('a category chosen of a field is kept when the field has other categories, said, and set back only when its field is changed', async () => {
  const dataLayer = createDataLayer();
  const ui = createUI(GenesPanelUI, dataLayer);
  ui.setOptions({ groupBy: 'cell_type', compareAgainst: 'group' });
  await settle();
  ui.setOptions({ referenceGroup: 'Monocyte' });
  await settle();
  const saved = ui.exportSettings();

  // Other clusters under the key: the reference the person chose is not one of them.
  dataLayer.column = { categories: ['0', '1'] };
  ui.onFieldsChanged();
  await settle();
  assert.deepEqual(ui.exportSettings(), saved, 'the reference group is kept');
  // Run reads the groups there are now and refuses: the reference is not one of them.
  await assert.rejects(ui.takeRun(), RangeError);
  assert.deepEqual(ui.exportSettings(), saved, 'a refused run changes no setting');

  // The person (or an action) groups by another field: the reference is that field's to choose again.
  ui.setOptions({ groupBy: 'sample' });
  await settle();
  assert.equal(ui.getOptions().referenceGroup, '');
  // An option set while another names what is gone is not refused for it.
  dataLayer.column = null;
  ui.setOptions({ groupBy: 'sample', topN: 3 });
  assert.equal(ui.getOptions().topN, 3);
  // A field the dataset does not hold is no choice for a person or an action.
  assert.throws(() => ui.setOptions({ groupBy: 'cell_type' }), { code: 'options-refused' });
  await ui.destroy();
});

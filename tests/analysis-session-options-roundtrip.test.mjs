/**
 * The settings of the option-driven analyses (marker genes, differential
 * expression, gene signature, correlation) go through a session unchanged:
 * `exportSettings()` is exactly `{options, selectedPages, view}` (plus a
 * mode's own keys), the session stores it as every history value is
 * (`app/history/value-parts.js`), and `importSettings()` of that record on a
 * fresh UI exports the same record again — every option (including ones
 * hidden by `when`), the "More options"
 * and group disclosures, the mode's view state and the selected pages. A
 * record with an unknown or missing option is refused whole.
 *
 * What an analysis's settings name of the data is the person's choice, never
 * rewritten because the data changed under it: for every analysis, settings
 * that name a field are exported the same and put back the same whatever the
 * column under that key holds since, or whether the dataset still has it;
 * a field that is gone is said and never read, and only a run is refused.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { CompositionUI } from '../assets/js/app/analysis/ui/analysis-types/composition-ui.js';
import { CorrelationAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/correlation-analysis-ui.js';
import { DEAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/de-analysis-ui.js';
import { DetailedAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/detailed-analysis-ui.js';
import { DotplotUI } from '../assets/js/app/analysis/ui/analysis-types/dotplot-ui.js';
import { GeneSignatureUI } from '../assets/js/app/analysis/ui/analysis-types/gene-signature-ui.js';
import { GenesPanelUI } from '../assets/js/app/analysis/ui/analysis-types/genes-panel-ui.js';
import { QuickInsights } from '../assets/js/app/analysis/ui/analysis-types/quick-insights-ui.js';
import { DerivedResultsRegistry } from '../assets/js/app/registries/derived-results.js';
import { hashValue } from '../assets/js/app/history/value-pool.js';
import { joinValue, parseArrayDigest, splitValue } from '../assets/js/app/history/value-parts.js';
import { getDataSourceManager } from '../assets/js/data/data-source-manager.js';
import { ANALYSIS_MODES } from '../assets/js/app/analysis/options/analysis-modes.js';
import { COLUMN_SINCE } from './helpers/analysis-column-since.mjs';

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
  /** The field `cell_type` as it is read: its categories (those it is read with, when not read yet) and a code a cell. */
  const cellTypes = layer => {
    if (layer.column === null) throw new Error('The field "cell_type" was read, and the dataset does not hold it');
    const categories = layer.column.categories ?? CATEGORIES;
    return { kind: 'category', codes: CODES.map(code => code % categories.length), categories, categoryCss: () => 'rgb(0,0,0)' };
  };
  return {
    column,
    state: {
      pointCount: CODES.length,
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
    getExpressionMatrices: () => ({ choices: [{ value: 'mapped', label: 'Mapped (X)' }], reason: null }),
    resolveExpressionMatrix: () => ({ matrix: 'X', read: null, label: 'Mapped (X)' }),
    // Genes are read for every open cell (no gene sample).
    geneCellsOf: async () => null,
    matrixHoldsCounts: () => false,
    expressionTransformOf: () => ({ normalize: false, log1p: false }),
    runValues: async () => ({ transform: { normalize: false, log1p: false }, sizes: null, key: 'raw', record: null }),
    async getGeneKeys() { return this.getAvailableVariables('gene_expression').map(gene => gene.key); },
    // No coloring field: each analysis falls back to its ranked default.
    getColoringCategoricalField() { return null; },
    getAvailableVariables(type) {
      if (type === 'gene_expression') return GENES.map(key => ({ key }));
      if (type === 'categorical_obs') {
        return [
          ...(this.column === null ? [] : [{ key: 'cell_type', categories: this.column.categories, categoryCount: this.column.categories?.length ?? null }]),
          { key: 'sample', categories: ['s1', 's2'], categoryCount: 2 },
        ];
      }
      if (type === 'continuous_obs') return [{ key: 'age' }, { key: 'n_counts' }];
      return [];
    },
    getVariableInfo(type, key) {
      return this.getAvailableVariables(type).find(variable => variable.key === key) ?? null;
    },
    async ensureObsFieldLoaded(key) {
      if (key === 'cell_type') return cellTypes(this);
      if (key === 'sample') return { kind: 'category', codes: CODES.map(code => code % 2), categories: ['s1', 's2'], categoryCss: () => 'rgb(0,0,0)' };
      return null;
    },
    // Several fields of some pages' cells at once (Quick): each field as it is read, each page's cells.
    async fetchBulkObsFields({ pageIds, obsFields }) {
      return {
        fields: Object.fromEntries(obsFields.map(key => [key, key === 'cell_type' ? cellTypes(this)
          : key === 'sample' ? { kind: 'category', codes: CODES.map(code => code % 2), categories: ['s1', 's2'] }
            : { kind: 'continuous', values: Float32Array.from(CODES) }])),
        pageData: Object.fromEntries(this.getPageCells(pageIds).map(page => [page.pageId, { cellIndices: page.cellIndices }])),
      };
    },
  };
}

function createUI(UI, dataLayer = createDataLayer()) {
  const ui = new UI({ comparisonModule: {}, dataLayer, multiVariableAnalysis: {}, container: null });
  ui._notifications = { error(message) { throw new Error(`unexpected notification: ${message}`); } };
  // The form is not mounted in node; the record is what is under test.
  ui._renderControls = () => {};
  return ui;
}

/**
 * The session's own storage step (`app/history/value-parts.js`, as the
 * session file and the autosave keep a history value): the value's skeleton
 * as JSON text, each typed array as its bytes, joined again and checked
 * against the hash the history keeps the value by.
 */
async function throughSession(value) {
  const hash = await hashValue(value);
  const arrays = new Map();
  const text = JSON.stringify(await splitValue(value, arrays));
  const restored = joinValue(JSON.parse(text), digest => {
    const { type } = parseArrayDigest(digest);
    const array = arrays.get(digest);
    return new type(new Uint8Array(array.buffer, array.byteOffset, array.byteLength).slice().buffer);
  });
  assert.equal(await hashValue(restored), hash, 'what is read back is the value saved');
  return restored;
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
      onlyGenesList: 'CD3E, NKG7\nLYZ',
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
      onlyGenesList: 'GNLY',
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
    extra: { customPageColors: [] },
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
    extra: { customPageColors: [] },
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
    const exportedView = source.exportSettings().view;
    const modeView = Object.fromEntries(Object.entries(exportedView).filter(([key]) => key !== 'disclosures'));
    for (const [key, value] of Object.entries(view)) if (value !== null) modeView[key] = value;
    const settings = {
      options,
      selectedPages: ['page-c', 'page-a'],
      view: { disclosures: { more: true, groups: [schema.groups.at(-1).id, schema.groups[0].id] }, ...modeView },
      ...extra,
    };
    assert.deepEqual(Object.keys(source.exportSettings()).sort(), Object.keys(settings).sort());

    source.importSettings(await throughSession(settings));
    await settle();
    const exported = await throughSession(source.exportSettings());
    assert.deepEqual(exported, settings, 'what was imported is what is exported');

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
    assert.throws(() => ui.importSettings(extraKey), /notAnOption/);
    const firstKey = Object.keys(settings.options)[0];
    const missing = structuredClone(settings);
    delete missing.options[firstKey];
    assert.throws(() => ui.importSettings(missing), new RegExp(firstKey));
    assert.throws(() => ui.importSettings({ ...settings, extra: true }));
    assert.throws(() => ui.importSettings({ ...settings, view: { ...settings.view, disclosures: { more: 'yes', groups: [] } } }));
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
  let selector = { mode: 'dynamic', selectedPages: [], customColors: [] };
  ui._pageSelector = { exportState: () => structuredClone(selector), importState(next) { selector = structuredClone(next); }, refresh() {}, destroy() {} };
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
    ['Dot plot', DotplotUI, { groupBy: 'cell_type' }],
    ['Gene signature', GeneSignatureUI, { groupBy: 'cell_type' }],
    ['Composition', CompositionUI, { cellTypes: 'cell_type', samples: 'sample' }],
    ['Correlation', CorrelationAnalysisUI, { colorBy: 'cell_type' }],
  ].map(([name, UI, options]) => ({
    name,
    make: dataLayer => createUI(UI, dataLayer),
    choose: ui => ui.setOptions(options),
    refused: ui => ui._goneReason(ui.getOptions()),
    run: ui => ui.runNow(),
  })),
  {
    name: 'Quick',
    make: dataLayer => createFollowingUI(QuickInsights, dataLayer),
    choose: ui => ui.setFields({ categorical: ['cell_type', 'sample'] }),
    refused: ui => (ui._goneObsKeys().length === 0 ? null : ui._goneText(ui._goneObsKeys())),
    // Its insights are of the fields the dataset holds: the one that is gone is left out, never read.
    run: async ui => {
      const insights = await ui._computeInsights(['page-a'], null);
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

test('an analysis that follows its settings says where its settings record holds what they name', async () => {
  // Quick and Detailed, set as a person or an action sets them: what each `follows` entry reads of the settings
  // a state keeps is the value its parameter was given.
  const chosen = {
    quick: [QuickInsights, ui => ui.setFields({ categorical: ['cell_type', 'sample'], continuous: ['age'] }), { categorical: ['cell_type', 'sample'], continuous: ['age'] }],
    detailed: [DetailedAnalysisUI, ui => ui.setPlot({ variable: { type: 'categorical_obs', key: 'cell_type' } }), { variable: { type: 'categorical_obs', key: 'cell_type' } }],
  };
  const following = ANALYSIS_MODES.filter(mode => mode.options === null);
  assert.deepEqual(following.map(mode => mode.name).sort(), Object.keys(chosen).sort(), 'every analysis without options is held here');
  for (const mode of following) {
    const [UI, choose, given] = chosen[mode.name];
    const ui = createFollowingUI(UI, createDataLayer());
    assert.deepEqual(Object.fromEntries(mode.follows.map(entry => [entry.key, entry.held(ui.exportSettings())])),
      Object.fromEntries(mode.follows.map(entry => [entry.key, entry.kind === 'fields' ? [] : null])), `${mode.title}, before a choice`);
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
  await assert.rejects(ui.runNow(), RangeError);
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
  assert.throws(() => ui.setOptions({ groupBy: 'cell_type' }), /cell_type/);
  await ui.destroy();
});

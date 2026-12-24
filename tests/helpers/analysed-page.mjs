/**
 * A page whose analyses are the app's, for a Node test: a dataset opened and
 * published as the page does it (`published-page.mjs`), its fields, colors
 * and computed results changed by the page's actions, and the panel's
 * analyses made of their own classes, run by `analysis.run`, told of every
 * change and held by the history as the page's are (`ComparisonModule`).
 *
 * Nothing is drawn: a form and a plot have no element here, so what a result
 * would draw is read from the result itself (`drawnOf`).
 */
import { analysisActions } from '../../assets/js/app/actions/definitions/analysis.js';
import { coloringActions } from '../../assets/js/app/actions/definitions/coloring.js';
import { fieldActions } from '../../assets/js/app/actions/definitions/fields.js';
import { filterActions } from '../../assets/js/app/actions/definitions/filters.js';
import { highlightActions } from '../../assets/js/app/actions/definitions/highlights.js';
import { mappingActions } from '../../assets/js/app/actions/definitions/mapping.js';
import { installAnalysisActions } from '../../assets/js/app/analysis/actions.js';
import { ComparisonModule } from '../../assets/js/app/analysis/comparison-module.js';
import { DataLayer } from '../../assets/js/app/analysis/data/data-layer.js';
import { ANALYSIS_MODES, analysisModeNamed } from '../../assets/js/app/analysis/options/analysis-modes.js';
import { AnalysisUIManager } from '../../assets/js/app/analysis/ui/analysis-ui-manager.js';
import { createMultiVariableAnalysis } from '../../assets/js/app/analysis/stats/multi-variable-analysis.js';
import { createComputedData } from '../../assets/js/app/compute/computed-data.js';
import { getNotificationCenter } from '../../assets/js/app/notification-center.js';
import { installFieldActions } from '../../assets/js/app/state/actions/field-actions.js';
import { createAnalysisDomain } from '../../assets/js/app/state/domains/analysis.js';
import { createColorsDomain } from '../../assets/js/app/state/domains/colors.js';
import { createExpressionDomain } from '../../assets/js/app/state/domains/expression.js';
import { createFieldOverlaysDomain } from '../../assets/js/app/state/domains/field-overlays.js';
import { createHighlightsDomain } from '../../assets/js/app/state/domains/highlights.js';
import { createMappingDomain } from '../../assets/js/app/state/domains/mapping.js';
import { provideHighlightActions } from '../../assets/js/app/ui/modules/highlight/highlight-actions.js';
import { array, categorical, dense } from './anndata-store.mjs';
import { plantedDataset } from './compute-page.mjs';
import { ANALYSIS_CLASSES } from './golden-analysis-results.mjs';
import { installComputeOn, openActive, publish } from './published-page.mjs';
import { noticeCards } from './recorded-notices.mjs';

const GENES = ['CD3', 'CD4', 'CD8', 'MS4A1', 'LYZ', 'NKG7'];

/** Three cell types, six donors each of one of two conditions, four pools each of both, two sites, and two numbers. */
export function studyDataset({ n = 120 } = {}) {
  const number = valueOf => array(Float32Array.from({ length: n }, (_, cell) => valueOf(cell)), { attrs: { 'encoding-type': 'array', 'encoding-version': '0.2.0' } });
  const column = (codeOf, names) => categorical(Int8Array.from({ length: n }, (_, cell) => codeOf(cell)), names);
  return plantedDataset({
    n, genes: GENES, categorical: true,
    X: dense(Float32Array.from({ length: n * GENES.length }, (_, at) => {
      const [cell, gene] = [Math.floor(at / GENES.length), at % GENES.length];
      return (cell * 7 + gene * 13) % 11 < 6 ? 0 : 1 + ((cell * gene) % 5);
    }), [n, GENES.length]),
    obs: {
      cell_type: column(cell => cell % 3, ['T', 'B', 'NK']), donor: column(cell => Math.floor(cell / 3) % 6, ['d0', 'd1', 'd2', 'd3', 'd4', 'd5']),
      condition: column(cell => Math.floor(cell / 3) % 2, ['ctrl', 'case']), pool: column(cell => Math.floor(cell / 6) % 4, ['p0', 'p1', 'p2', 'p3']),
      site: column(cell => cell % 2, ['north', 'south']), score: number(cell => cell % 17), age: number(cell => 20 + 7 * (Math.floor(cell / 3) % 6)),
    },
  });
}

/** The panel's analyses (`AnalysisUIManager`), made when first used, with no element to draw in. */
function panelOf(module, cards) {
  const panel = new AnalysisUIManager({ containerMap: {}, dataLayer: module.dataLayer, comparisonModule: module });
  for (const { id, title } of ANALYSIS_MODES) {
    panel.register({ id, name: title, factory: ANALYSIS_CLASSES.get(id) });
    panel._uis.set(id, { config: panel.getTypeInfo(id), container: null, ui: null, initialized: false });
  }
  panel._initializeUI = (id, entry) => {
    const ui = new (ANALYSIS_CLASSES.get(id))({ comparisonModule: module, dataLayer: module.dataLayer, multiVariableAnalysis: createMultiVariableAnalysis(module.dataLayer), container: null });
    ui._notifications = cards;
    ui._renderControls = () => {};
    ui._showResult = async () => {};
    ui.isShown = () => true;
    const schema = ui._getOptionsSchema?.() ?? null;
    if (schema !== null) ui._options ??= schema.defaults(ui._contextNow());
    Object.assign(entry, { ui, initialized: true });
  };
  return panel;
}

/**
 * @param {import('node:test').TestContext} t
 * @returns {Promise<Object>} The page: `act` and `step` (an action's outcome, the step it made), `state`,
 *   `history`, `compute`, `computed`, `layer` (the analyses' data layer), `notices` and `run(name, options)`, which
 *   sets an analysis and runs it and gives it (`ui`); `highlight(name, cells)`, a new page of the highlight with
 *   those cells, by its id; `settled()`, once no analysis has anything to do
 */
export async function openAnalysedPage(t, { dataset = studyDataset() } = {}) {
  const opened = await openActive(t, dataset, 'analysed');
  const state = await publish(opened);
  const adapter = opened.getAdapter();
  const computed = createComputedData({ state, getAdapter: () => adapter });
  const viewer = { getSnapshotViews: () => [], getLiveViewHidden: () => false, getViewLayout: () => ({ mode: 'grid', activeId: 'live', liveViewHidden: false }), isSelectionGestureActive: () => false };
  const layer = new DataLayer(state, { enableNotifications: false });
  t.after(() => layer.destroy?.());
  const notices = [];
  const cards = noticeCards(Object.fromEntries(['info', 'warning', 'error', 'success'].map(kind => [kind, text => { notices.push(`${kind}: ${text}`); }])));
  for (const [method, answer] of Object.entries(cards)) t.mock.method(getNotificationCenter(), method, answer);
  const module = Object.assign(Object.create(ComparisonModule.prototype), {
    state, dataLayer: layer, _stateUnsubscribers: [], currentConfig: {}, _lastKnownPageIds: [], _lastKnownSelectablePageIds: [], _resultListeners: { add: () => () => {}, notify() {} }, _cameAt: new WeakMap(), _resultsCame: 0,
    _getOpenMode: () => null, openMode() {}, closeOpenMode() {},
    _analysisWindowManager: {
      listWindows: () => [], exportSessionWindows: () => [], exportWindowPlaces: () => [], closeAll: async () => {},
      onFieldsChanged() {}, onColorsChanged() {}, onCellVisibilityChanged() {}, onHighlightChanged() {}, onPagesChanged() {}, followRenames() {},
    },
  });
  module._uiManager = panelOf(module, cards);
  /** @type {any} */
  let history = null;
  const refs = { comparisonModule: module, analysisWindowManager: module._analysisWindowManager };
  const made = await installComputeOn(t, {
    state, computed, adapter, datasetKey: 'analysed',
    owners: {
      'field-overlays': createFieldOverlaysDomain({ state, viewer, refreshUi: () => {} }),
      colors: createColorsDomain({ state, viewer, refreshUi: () => {} }),
      expression: createExpressionDomain({ state, refreshUi: () => {} }),
      highlights: createHighlightsDomain({ state, refreshUi: () => {} }),
      mapping: createMappingDomain({ state, refreshUi: () => {} }),
      analysis: createAnalysisDomain({ analysis: () => refs, analysisArrived: async () => refs }),
    },
    extra: [...fieldActions, ...coloringActions, ...filterActions, ...highlightActions, ...mappingActions, ...analysisActions],
    provide(dispatcher, compute) {
      installFieldActions({ state, actions: dispatcher });
      t.after(provideHighlightActions({ state, actions: dispatcher }));
      dispatcher.provide('field.duplicate', async ({ field, name }) => {
        const at = state.getFields().findIndex(each => each.key === field.key && each._isDeleted !== true);
        return { name: (await state.duplicateField(field.source, at, name === undefined ? {} : { newKey: name })).newKey };
      });
      t.after(installAnalysisActions({
        actions: dispatcher, comparisonModule: module, dockable: { place() {} }, section: null, describeOpenDataset: () => null, computed, getAdapter: () => adapter, compute, getHistory: () => history,
      }));
    },
  });
  ({ history } = made);
  module._subscribeToStateChanges();
  t.after(() => { for (const stop of module._stateUnsubscribers.splice(0)) stop(); });
  const uiOf = name => module.getPanelUI(analysisModeNamed(name).id);
  return {
    ...made, state, computed, layer, module, notices, uiOf,
    async settled() {
      for (const { ui } of module._uiManager._uis.values()) await ui?.whenSettled();
    },
    highlight(name, cells) {
      const { id } = state.createHighlightPage(name);
      state.switchToPage(id);
      state.addHighlightDirect({ type: 'combined', label: name, cellIndices: Uint32Array.from(cells) });
      return id;
    },
    async run(name, options = {}) {
      if (Object.keys(options).length > 0) await made.act(`analysis.${name}.set`, { options });
      await made.act('analysis.run', { analysis: name });
      return uiOf(name);
    },
  };
}

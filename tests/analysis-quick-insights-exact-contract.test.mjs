import assert from 'node:assert/strict';
import test from 'node:test';

import {
  QuickInsights,
} from '../assets/js/app/analysis/ui/analysis-types/quick-insights-ui.js';
import {
  AnalysisUIManager,
} from '../assets/js/app/analysis/ui/analysis-ui-manager.js';
import { holdCells } from '../assets/js/app/analysis/shared/held-cells.js';
import { DataLayer } from '../assets/js/app/analysis/data/data-layer.js';
import { PLACES } from '../assets/js/words/place-names.js';
import { recordNotices } from './helpers/recorded-notices.mjs';

// Work that runs as long as work in progress waits to be shown publishes its card.
recordNotices();

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

function quickInsightsOwnershipHarness({ isVisible = () => true } = {}) {
  const computation = deferred();
  /** The update under way has its cells and computes. */
  const computing = deferred();
  const publications = [];
  const pages = [
    { id: 'page-1', name: 'Page 1', highlightedGroups: [] },
    { id: 'page-2', name: 'Page 2', highlightedGroups: [] },
  ];
  const insights = new QuickInsights({
    container: null,
    dataLayer: {
      getAvailableVariables: () => [],
      // A dataset is open (no dataset: `validateDataRequirements`), and its view hides no cell.
      state: {
        pointCount: 100, cellIdentity: { n: 100, nOriginal: 100, isSubset: false },
        getFilteredCount: () => ({ shown: 100, total: 100 }),
        getHighlightPages: () => pages,
        getHighlightedCellCountForPage: () => 1,
      },
      getPageInfo: id => pages.find(page => page.id === id) ?? null,
      getCellIndicesForPage: () => Uint32Array.of(0),
      getPageCells: ids => ids.map(pageId => ({ pageId, pageName: pageId, cellIndices: Uint32Array.of(0) })),
      getActiveHighlightPageId() {
        return 'page-1';
      },
      getPages() {
        return pages;
      },
    },
  });

  insights._isVisible = isVisible;
  insights._computeInsights = () => {
    computing.resolve();
    return computation.promise;
  };
  insights._renderEmpty = () => publications.push({ type: 'empty' });
  insights._renderError = message => publications.push({ message, type: 'error' });
  insights._renderInsights = result => publications.push({ result, type: 'insights' });
  insights._renderLoading = () => publications.push({ type: 'loading' });

  return { computation, computing: computing.promise, insights, publications };
}

function quickInsightsHarness({
  categoricalFields = [{ key: 'cell_type', name: 'Cell type' }],
  continuousFields = [],
  fetchBulkObsFields,
  pages = [{
    id: 'page-1',
    name: 'Page 1',
    highlightedGroups: [],
  }],
} = {}) {
  const insights = Object.create(QuickInsights.prototype);
  insights._selectedCategoricalObsKeys = categoricalFields.map(field => field.key);
  insights._selectedContinuousObsKeys = continuousFields.map(field => field.key);
  insights._hasUserSelectedCategoricalObsFields = true;
  insights._hasUserSelectedContinuousObsFields = true;
  insights.dataLayer = {
    state: { pointCount: 100 },
    getPages() {
      return pages;
    },
    getCellCountForPageId() {
      return 1;
    },
    getPageCells: ids => ids.map(pageId => ({ pageId, pageName: pageId, cellIndices: Uint32Array.of(pages.findIndex(page => page.id === pageId)) })),
    getAvailableVariables(type) {
      if (type === 'categorical_obs') return categoricalFields;
      if (type === 'continuous_obs') return continuousFields;
      throw new Error(`Unexpected variable type: ${type}`);
    },
    fetchBulkObsFields,
  };
  return insights;
}

test('Quick Insights propagates the required bulk observation failure', async () => {
  const injected = new Error('injected Quick Insights field failure');
  const insights = quickInsightsHarness({
    fetchBulkObsFields: async () => {
      throw injected;
    },
  });

  await assert.rejects(
    insights._computeInsights(['page-1'], new AbortController().signal, holdCells(insights.dataLayer, { pageIds: ['page-1'] })),
    error => error === injected,
  );
});

test('Quick Insights rejects a missing requested field instead of returning partial insights', async () => {
  const insights = quickInsightsHarness({
    fetchBulkObsFields: async () => ({
      fields: {},
      stats: {
        fieldsLoaded: 0,
        loadTimeMs: 1,
      },
    }),
  });

  await assert.rejects(
    insights._computeInsights(['page-1'], new AbortController().signal, holdCells(insights.dataLayer, { pageIds: ['page-1'] })),
    { code: 'insights-bulk-field-missing' },
  );
});

test('Quick Insights preserves prototype-named field and page cross-products', async () => {
  const exactNames = Object.getOwnPropertyNames(Object.prototype);
  const pages = exactNames.map(id => ({
    id,
    name: `Page ${id}`,
    highlightedGroups: [],
  }));
  const continuousFields = exactNames.map(key => ({
    key,
    name: `Field ${key}`,
  }));
  const fields = Object.fromEntries(
    exactNames.map((key, fieldIndex) => [
      key,
      {
        values: Float32Array.from(
          { length: exactNames.length },
          (_, pageIndex) => fieldIndex * 100 + pageIndex,
        ),
      },
    ]),
  );
  const insights = quickInsightsHarness({
    categoricalFields: [],
    continuousFields,
    fetchBulkObsFields: async () => ({
      fields,
      stats: {
        fieldsLoaded: exactNames.length,
        loadTimeMs: 1,
      },
    }),
    pages,
  });

  const result = await insights._computeInsights(
    exactNames,
    new AbortController().signal,
    holdCells(insights.dataLayer, { pageIds: exactNames }),
  );

  assert.deepEqual(result.pages.map(page => page.id), exactNames);
  assert.equal(result.totalCells, exactNames.length);
  assert.deepEqual(
    result.continuousSummaries.map(summary => summary.field),
    exactNames,
  );
  for (const summary of result.continuousSummaries) {
    assert.equal(summary.count, exactNames.length, summary.field);
    assert.equal(summary.missingCount, 0, summary.field);
  }
});

test('Quick Insights categorical summaries require exact raw codes and categories', async () => {
  const insights = Object.create(QuickInsights.prototype);

  await assert.rejects(
    () => insights._summarizeCategoricalAcrossPages(
      'cell_type',
      {
        'page-1': {
          values: ['T cell'],
        },
      },
      [{ cellIndices: Uint32Array.of(0) }],
    ),
    { code: 'insights-categorical-payload' },
  );

  await assert.rejects(
    () => insights._summarizeCategoricalAcrossPages(
      'cell_type',
      {
        categories: ['T cell'],
        codes: Uint16Array.of(1),
      },
      [{ cellIndices: Uint32Array.of(0) }],
    ),
    { code: 'analysis-code-outside-categories' },
  );
});

test('Quick Insights computes one deterministic exact continuous contract at every size', async () => {
  const count = 50_001;
  const values = Float32Array.from({ length: count }, (_, index) => index);
  const cellIndices = Uint32Array.from({ length: count }, (_, index) => index);
  const insights = Object.create(QuickInsights.prototype);

  const first = await insights._summarizeContinuousAcrossPages(
    'score',
    { values },
    [{ cellIndices }],
  );
  const second = await insights._summarizeContinuousAcrossPages(
    'score',
    { values },
    [{ cellIndices }],
  );

  assert.deepEqual(second, first);
  assert.equal(first.approximate, false);
  assert.equal(first.count, count);
  assert.equal(first.mean, 25_000);
  assert.equal(first.median, 25_000);
  assert.equal(first.min, 0);
  assert.equal(first.max, 50_000);
  assert.equal(first.q1, 12_500);
  assert.equal(first.q3, 37_500);
});

test('Quick Insights summarizes a continuous field the reader gives as float64 (an integer count)', async () => {
  // n_genes arrives as a Float64Array, and Quick insights must not fail with
  // "requires a Float32Array values payload".
  const values = Float64Array.from([16777217, 16777219, 3]);
  const insights = Object.create(QuickInsights.prototype);
  const summary = await insights._summarizeContinuousAcrossPages(
    'n_genes', { values }, [{ cellIndices: Uint32Array.of(0, 1, 2) }],
  );
  assert.equal(summary.count, 3);
  assert.equal(summary.min, 3);
  // Exact past float32's integers (2^24 + 3 would read as 2^24 + 4 in float32).
  assert.equal(summary.max, 16777219);
  // The median and the quartiles are values of the field too, of an odd and of an even number of cells.
  const of = async counts => {
    const { q1, median, q3 } = await insights._summarizeContinuousAcrossPages(
      'n_counts', { values: Float64Array.from(counts) }, [{ cellIndices: Uint32Array.from(counts, (_, cell) => cell) }],
    );
    return { q1, median, q3 };
  };
  assert.deepEqual(await of([33554439, 33554433, 33554437, 33554441, 33554435]), { q1: 33554435, median: 33554437, q3: 33554439 });
  assert.deepEqual(await of([33554435, 33554441, 33554433, 33554438]), { q1: 33554435, median: 33554436.5, q3: 33554441 });
  await assert.rejects(
    insights._summarizeContinuousAcrossPages('n_genes', { values: Int32Array.of(1) }, [{ cellIndices: Uint32Array.of(0) }]),
    { code: 'insights-continuous-payload' },
  );
});

test('Quick Insights publishes a new trigger generation before its debounce window', async t => {
  t.mock.method(console, 'error', () => {});
  const { computation, computing, insights, publications } = quickInsightsOwnershipHarness();
  const pending = insights.updateForSelectedPages();
  await computing;
  publications.length = 0;
  const previousRequestId = insights._currentRequestId;

  insights._triggerUpdate();
  const requestIdAfterTrigger = insights._currentRequestId;
  computation.reject(new Error('older request failed after the newer intent'));
  await pending;
  insights.destroy();

  assert.deepEqual(
    {
      publications,
      requestGenerationAdvanced:
        requestIdAfterTrigger === previousRequestId + 1,
    },
    {
      publications: [],
      requestGenerationAdvanced: true,
    },
  );
});

test('Quick Insights page, destroy, and dataset-reset intents own all later publication', async () => {
  let visible = true;
  const pageCase = quickInsightsOwnershipHarness({
    isVisible: () => visible,
  });
  const pagePending = pageCase.insights.updateForSelectedPages();
  await pageCase.computing;
  pageCase.publications.length = 0;
  const pageRequestId = pageCase.insights._currentRequestId;
  visible = false;
  pageCase.insights._takePersonsPages(['page-2']);
  const pageRequestIdAfterIntent = pageCase.insights._currentRequestId;
  pageCase.computation.resolve({
    pages: [{ cellCount: 1, id: 'page-1', name: 'Page 1' }],
    totalCells: 1,
  });
  await pagePending;
  pageCase.insights.destroy();

  const destroyCase = quickInsightsOwnershipHarness();
  const destroyPending = destroyCase.insights.updateForSelectedPages();
  await destroyCase.computing;
  destroyCase.publications.length = 0;
  destroyCase.insights.destroy();
  destroyCase.computation.reject(
    new Error('request failed after direct destruction'),
  );
  await destroyPending;

  const datasetCase = quickInsightsOwnershipHarness();
  const datasetPending = datasetCase.insights.updateForSelectedPages();
  await datasetCase.computing;
  datasetCase.publications.length = 0;
  const manager = Object.create(AnalysisUIManager.prototype);
  manager._uis = new Map([
    ['quick', { initialized: true, ui: datasetCase.insights }],
  ]);
  manager._activeMode = 'quick';
  manager._currentPages = ['page-1'];
  manager.reset();
  datasetCase.computation.reject(
    new Error('request failed after dataset-reset teardown'),
  );
  await datasetPending;

  assert.deepEqual(
    {
      datasetReset: datasetCase.publications,
      destroy: destroyCase.publications,
      hiddenPageChange: pageCase.publications,
      pageGenerationAdvanced:
        pageRequestIdAfterIntent === pageRequestId + 1,
    },
    {
      datasetReset: [],
      destroy: [],
      hiddenPageChange: [],
      pageGenerationAdvanced: true,
    },
  );
});

test('Quick Insights is aria-busy from an owed update until a result renders', t => {
  const attributes = new Map();
  let open = true;
  const container = {
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: name => attributes.delete(name),
    parentElement: null,
    closest: selector => (
      selector === '.analysis-mode-content' ? { hidden: !open } : null
    ),
  };
  const insights = Object.create(QuickInsights.prototype);
  Object.assign(insights, {
    _container: container,
    _contentContainer: null,
    _currentRequestId: 0,
    _job: null,
    _pendingUpdateWhenVisible: false,
    getSelectedPages: () => ['page-1'],
  });

  // An opened panel owes an update: busy before the debounce even starts.
  insights._triggerUpdate();
  insights._updateSoon.cancel();
  assert.equal(attributes.get('aria-busy'), 'true');

  // Every terminal render settles the region.
  const job = { title: 'Quick Insights', running: true, subscribe: () => () => {} };
  t.after(() => insights._watchOfJob().destroy());
  for (const settle of [
    () => insights._renderInsights({ pages: [] }),
    () => insights._renderEmpty(),
    () => insights._renderJobOutcome({ state: 'failed' }),
  ]) {
    insights._renderLoading(job);
    assert.equal(attributes.get('aria-busy'), 'true');
    settle();
    assert.equal(attributes.has('aria-busy'), false);
  }

  // A closed panel defers its update and is not busy meanwhile.
  insights._renderLoading(job);
  open = false;
  insights._triggerUpdate();
  assert.equal(insights._pendingUpdateWhenVisible, true);
  assert.equal(attributes.has('aria-busy'), false);
});

test('Quick Insights shows the first two obs columns of each kind by default; an obsm column is offered and shown when chosen', () => {
  const column = (key, kind, obsm, extra = {}) => ({ key, kind, obsm, ...extra });
  // The page's order: the columns of obs, the obsm column fields, then a field pushed or made on the page.
  const layer = new DataLayer({ obsData: { fields: [
    column('cell_type', 'category', null, { categories: ['a', 'b'] }),
    column('score', 'continuous', null),
    column('X_umap_2d[0]', 'continuous', { key: 'X_umap_2d', column: 0 }),
    column('X_umap_2d[1]', 'continuous', { key: 'X_umap_2d', column: 1 }),
    column('meta[stage]', 'category', { key: 'meta', column: 'stage' }, { categories: ['early', 'late'] }),
    { key: 'pushed', kind: 'continuous', _isUserDefined: true },
    { key: 'region', kind: 'category', categories: ['x', 'y'], _isUserDefined: true },
  ] } }, { enableNotifications: false, enablePrefetch: false, enableVersionTracking: false });
  const insights = Object.create(QuickInsights.prototype);
  insights.dataLayer = layer;
  insights._selectedCategoricalObsKeys = [];
  insights._selectedContinuousObsKeys = [];
  insights._hasUserSelectedCategoricalObsFields = false;
  insights._hasUserSelectedContinuousObsFields = false;

  assert.deepEqual(insights._shownObsKeys('categorical'), ['cell_type', 'region']);
  assert.deepEqual(insights._shownObsKeys('continuous'), ['score', 'pushed']);
  // What the picker of the section lists.
  assert.deepEqual(layer.getAvailableVariables('continuous_obs').map(field => field.key), ['score', 'X_umap_2d[0]', 'X_umap_2d[1]', 'pushed']);

  insights._selectedContinuousObsKeys = ['X_umap_2d[1]'];
  insights._hasUserSelectedContinuousObsFields = true;
  assert.deepEqual(insights._shownObsKeys('continuous'), ['X_umap_2d[1]']);
});

test('Quick with no highlighted cell says in one line where cells come from, not a header of 0 cells over empty sections', () => {
  const savedDocument = globalThis.document;
  const element = tag => ({
    localName: tag, className: '', textContent: '', children: [],
    appendChild(child) { this.children.push(child); return child; },
  });
  globalThis.document = { createElement: element, createTextNode: text => ({ textContent: text }) };
  try {
    const shown = element('div');
    shown.parentNode = element('div');
    shown.replaceChildren = (...children) => { shown.children = children; };
    const insights = Object.create(QuickInsights.prototype);
    Object.assign(insights, { _container: null, _contentContainer: shown, _fieldPickers: { categorical: null, continuous: null } });
    insights._renderInsights({
      pages: [{ id: 'page-1', name: 'Page 1', cellCount: 0, groupCount: 0 }],
      totalCells: 0,
      categoricalSummaries: [],
      continuousSummaries: [],
    });
    assert.equal(shown.children.length, 1);
    assert.equal(shown.children[0].className, 'empty-state');
    assert.ok(shown.children[0].textContent.includes(PLACES.highlighting.name), shown.children[0].textContent);
  } finally {
    globalThis.document = savedDocument;
  }
});

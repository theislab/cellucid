import assert from 'node:assert/strict';
import test from 'node:test';

import { DataLayer } from '../assets/js/app/analysis/data/data-layer.js';
import { ComparisonModule } from '../assets/js/app/analysis/comparison-module.js';
import { markerMatrix } from '../assets/js/app/analysis/genes-panel/expression-matrix-builder.js';
import { plotColorScale } from '../assets/js/app/analysis/shared/plot-theme.js';
import { GenesPanelController } from '../assets/js/app/analysis/genes-panel/genes-panel-controller.js';
import { benjaminiHochbergAdjusted } from '../assets/js/app/analysis/stats/corrected-p-values.js';
import { PAGE_COLORS } from '../assets/js/app/utils/page-colors.js';
import { MarkerCache } from '../assets/js/app/analysis/genes-panel/marker-cache.js';
import { ClusteringEngine } from '../assets/js/app/analysis/genes-panel/clustering-engine.js';
import { BasePlot } from '../assets/js/app/analysis/plots/plot-base.js';
import { histogramSamples } from '../assets/js/app/analysis/plots/plotly-histogram-bins.js';
import { LayoutEngine } from '../assets/js/app/analysis/plots/layout-engine.js';
import geneHeatmapDefinition from '../assets/js/app/analysis/plots/types/gene-heatmap.js';
import { waitForAvailableSlot } from '../assets/js/app/analysis/shared/concurrency-utils.js';
import { MultiVariableAnalysis } from '../assets/js/app/analysis/stats/multi-variable-analysis.js';
import { createRunTuner } from '../assets/js/app/analysis/shared/run-tuner.js';
import { runGeneStream } from '../assets/js/app/analysis/shared/gene-stream-runner.js';
import { getDataSourceManager } from '../assets/js/data/data-source-manager.js';
import { useTextCanvas } from './helpers/text-canvas.mjs';

test('plot metadata and ranges require exact scientific ownership', () => {
  assert.equal(
    BasePlot.getValueLabel([{
      variableInfo: { name: 'Exact variable' },
    }]),
    'Exact variable',
  );
  assert.throws(
    () => BasePlot.getValueLabel([]),
    { code: 'plot-variable-name' },
  );
  assert.throws(
    () => BasePlot.getValueLabel([{ variableInfo: {} }]),
    { code: 'plot-variable-name' },
  );
  assert.throws(
    () => histogramSamples([[NaN, Infinity]], 20),
    { code: 'plot-range-no-values' },
  );
});

test('page colors are exact instead of substituted', () => {
  const engine = new LayoutEngine({
    pageCount: 2,
    pageIds: ['page-a', 'page-b'],
    colorScheme: ['#111111', '#222222'],
    customColors: new Map([['page-b', '#abcdef']]),
  });

  assert.equal(engine.getPageColor('page-a'), '#111111');
  assert.equal(engine.getPageColor('page-b'), '#abcdef', 'a page selector\'s color wins over the palette');
  // With no palette and no custom color given, the pages' palette by place.
  const plain = new LayoutEngine({ pageCount: 2, pageIds: ['page-a', 'page-b'] });
  assert.deepEqual([plain.getPageColor('page-a'), plain.getPageColor(1)], [PAGE_COLORS[0], PAGE_COLORS[1]]);
  assert.throws(
    () => engine.getPageColor('unknown-page'),
    { code: 'plot-layout-unknown-page' },
  );
  assert.throws(
    () => new LayoutEngine({
      pageCount: 2,
      pageIds: ['only-one-id'],
    }),
    { code: 'plot-layout-page-ids-count' },
  );
});

test('marker p-value correction rejects malformed scientific values', () => {
  const dense = benjaminiHochbergAdjusted(Float64Array.from([0.01, 0.04, 0.03]));
  assert.ok(dense.adjustedPValues instanceof Float64Array);
  // scipy.stats.false_discovery_control([0.01, 0.04, 0.03], method='bh')
  assert.deepEqual(Array.from(dense.adjustedPValues), [0.03, 0.04, 0.04]);
  assert.equal(dense.testedCount, 3);
  assert.equal(dense.untestableCount, 0);

  // A probability outside [0, 1] is a defect and still fails loudly.
  assert.throws(
    () => benjaminiHochbergAdjusted(Float64Array.from([0.01, 1.2])),
    { code: 'stats-probability' },
  );

  // NaN is not a defect: it is the marker worker's word for a group that could
  // not be tested for that gene. Such a gene is not in the family, so it leaves
  // the denominator alone and comes back NaN rather than fabricated.
  const partial = benjaminiHochbergAdjusted(
    Float64Array.from([0.01, NaN, 0.04, NaN, 0.03]),
  );
  assert.equal(partial.testedCount, 3);
  assert.equal(partial.untestableCount, 2);
  assert.ok(Number.isNaN(partial.adjustedPValues[1]));
  assert.ok(Number.isNaN(partial.adjustedPValues[3]));
  // The denominator is 3, not 5:
  // scipy.stats.false_discovery_control([0.01, 0.04, 0.03], method='bh')
  //   -> [0.03, 0.04, 0.04]
  assert.deepEqual(
    [partial.adjustedPValues[0], partial.adjustedPValues[2], partial.adjustedPValues[4]],
    [0.03, 0.04, 0.04],
  );
});

test('marker heatmaps encode exact primitive group labels and keep each group\'s color', () => {
  const stats = {
    genes: ['GENE'],
    groups: [
      { groupId: 'false-group', groupName: false, color: 'var(--color-category-1)' },
      { groupId: 'zero-group', groupName: 0, color: 'var(--color-category-2)' },
    ],
    meanInGroupByGroup: [Float32Array.of(2), Float32Array.of(3)],
  };
  const matrix = markerMatrix(stats, { genes: ['GENE'], groupIndices: [0, 1], transform: 'none' });
  assert.deepEqual(matrix.groupIds, ['false-group', 'zero-group']);
  assert.deepEqual(matrix.groupNames, ['false', '0']);
  assert.deepEqual(matrix.groupColors, ['var(--color-category-1)', 'var(--color-category-2)']);
  assert.deepEqual(Array.from(matrix.values), [2, 3]);
  // A category without a name is named as everywhere else (`app/utils/names.js`).
  const nameless = markerMatrix({ ...stats, groups: [{ ...stats.groups[0], groupName: '' }, stats.groups[1]] }, { genes: ['GENE'], groupIndices: [0, 1], transform: 'none' });
  assert.deepEqual(nameless.groupNames, ['(empty)', '0']);
  for (const [invalidName, code] of [
    [null, 'group-name-type'],
    [undefined, 'group-name-type'],
    [{}, 'group-name-type'],
    [NaN, 'group-name-not-finite'],
    [Infinity, 'group-name-not-finite'],
  ]) {
    assert.throws(
      () => markerMatrix({ ...stats, groups: [{ ...stats.groups[0], groupName: invalidName }, stats.groups[1]] },
        { genes: ['GENE'], groupIndices: [0, 1], transform: 'none' }),
      { code },
    );
  }
  assert.throws(
    () => markerMatrix(stats, { genes: ['UNTESTED'], groupIndices: [0, 1], transform: 'none' }),
    { code: 'gene-not-tested' },
  );
});

test('a marker heatmap left to Automatic shows z-scores of three groups on, and the means of fewer, each in colors that say what they are', t => {
  useTextCanvas(t);
  const names = ['Alpha', 'Beta', 'Delta'];
  const stats = {
    genes: ['Far', 'Near'],
    groups: names.map(name => ({ groupId: `category:"${name}"`, groupName: name, color: 'var(--color-category-1)' })),
    meanInGroupByGroup: [Float32Array.of(4, 1), Float32Array.of(1, 0.9), Float32Array.of(1, 0.8)],
  };
  const drawn = (groups, transform) => markerMatrix(stats, { genes: stats.genes, groupIndices: [...names.keys()].slice(0, groups), transform });
  const options = { showValues: false, reverseColorscale: false, rangeMode: 'auto', zmin: -3, zmax: 3, showRowDendrogram: false, showColDendrogram: false };
  const barOf = (matrix, colorscale) => geneHeatmapDefinition.buildTraces({ matrix, clustering: null, values: null }, { ...options, colorscale }, null, { width: 336, height: 264 })[0];

  for (const groups of [1, 2]) {
    const matrix = drawn(groups, 'auto');
    assert.equal(matrix.transform, 'none');
    assert.deepEqual(Array.from(matrix.values), [4, 1, 1, Math.fround(0.9)].filter((_, at) => at % 2 < groups), 'how far apart the means are');
    assert.equal(barOf(matrix, 'auto').colorbar.title.text, 'Mean');
    assert.deepEqual(barOf(matrix, 'auto').colorscale, plotColorScale('Reds'));
  }
  const scored = drawn(3, 'auto');
  assert.deepEqual([scored.transform, Array.from(scored.values)], ['zscore', Array.from(drawn(3, 'zscore').values)]);
  assert.equal(barOf(scored, 'auto').colorbar.title.text, 'z-score');
  assert.deepEqual(barOf(scored, 'auto').colorscale, plotColorScale('RdBu'));
  // What a person chose is drawn whatever the groups are.
  assert.deepEqual(Array.from(drawn(2, 'zscore').values), [1, -1, 1, -1]);
  assert.deepEqual(barOf(drawn(2, 'auto'), 'Viridis').colorscale, plotColorScale('Viridis'));
});

test('DataLayer active-page access never substitutes the first page', () => {
  const layer = Object.create(DataLayer.prototype);
  layer.state = {
    getHighlightPages() {
      return [{ id: 'first-page' }];
    },
  };

  assert.throws(
    () => layer.getActiveHighlightPageId(),
    { code: 'analysis-page-reader' },
  );

  layer.state.getActivePageId = () => null;
  assert.equal(layer.getActiveHighlightPageId(), null);
});

test('gene heatmap ranges are exact or terminal', t => {
  useTextCanvas(t);
  const data = {
    matrix: {
      values: Float32Array.from([1, 2, 3, 4]),
      genes: ['A', 'B'],
      groupNames: ['G1', 'G2'],
      nRows: 2,
      nCols: 2,
      transform: 'zscore',
    },
  };
  const baseOptions = {
    colorscale: 'RdBu',
    showValues: false,
    reverseColorscale: true,
    showRowDendrogram: false,
    showColDendrogram: false,
  };

  assert.throws(
    () => geneHeatmapDefinition.buildTraces(
      data,
      { ...baseOptions, rangeMode: 'invented', zmin: -3, zmax: 3 },
    ),
    { code: 'heatmap-range-mode' },
  );
  assert.throws(
    () => geneHeatmapDefinition.buildTraces(
      data,
      { ...baseOptions, rangeMode: 'fixed', zmin: undefined, zmax: 3 },
    ),
    { code: 'heatmap-fixed-range' },
  );
  assert.throws(
    () => geneHeatmapDefinition.buildTraces(
      data,
      { ...baseOptions, rangeMode: 'fixed', zmin: 3, zmax: 3 },
    ),
    { code: 'heatmap-fixed-range-order' },
  );

  const [zScoreTrace] = geneHeatmapDefinition.buildTraces(
    data,
    { ...baseOptions, rangeMode: 'zscore', zmin: 2, zmax: 4 },
    null,
    { width: 720, height: 380 },
  );
  assert.equal(zScoreTrace.zmin, -3);
  assert.equal(zScoreTrace.zmax, 3);
  assert.equal(zScoreTrace.zauto, false);
});

test('gene heatmap CSV rows preserve every prototype-named group column', () => {
  const groupNames = Object.getOwnPropertyNames(Object.prototype);
  const exported = geneHeatmapDefinition.exportCSV({
    matrix: {
      genes: ['GENE'],
      groupNames,
      values: Float32Array.from(
        groupNames.map((_, index) => index + 0.25),
      ),
      nRows: 1,
      nCols: groupNames.length,
      transform: 'none',
    },
  });

  assert.deepEqual(exported.columns, ['gene', ...groupNames]);
  assert.equal(Object.getPrototypeOf(exported.rows[0]), Object.prototype);
  assert.deepEqual(Object.keys(exported.rows[0]), ['gene', ...groupNames]);
  for (const [index, groupName] of groupNames.entries()) {
    assert.equal(Object.hasOwn(exported.rows[0], groupName), true, groupName);
    assert.equal(
      exported.rows[0][groupName],
      (index + 0.25).toFixed(4),
      groupName,
    );
  }
});

test('requested clustering never becomes an unclustered result', async () => {
  // Clustering past the memory budget is refused, with the measured reason
  // and what to change, before anything is allocated; it is never returned
  // in input order as if it were clustered.
  const engine = new ClusteringEngine();
  const matrix = { values: new Float32Array(1001 * 2), nRows: 1001, nCols: 2 };
  await assert.rejects(
    engine.clusterMatrix({
      matrix,
      clusterGenes: true,
      clusterGroups: false,
      distance: 'euclidean',
      linkage: 'average',
      memoryBudgetBytes: 2 ** 20,
    }),
    { code: 'clustering-too-large' },
  );
  // The same 1,001 rows within the budget are clustered (no fixed row count).
  const clustered = await engine.clusterMatrix({
    matrix: { ...matrix, values: Float32Array.from({ length: 1001 * 2 }, (_, i) => (i * 7919) % 101) },
    clusterGenes: true,
    clusterGroups: false,
    distance: 'euclidean',
    linkage: 'average',
    memoryBudgetBytes: 512 * 2 ** 20,
  });
  assert.equal(clustered.rowOrder.length, 1001);
  assert.notEqual(clustered.rowDendrogram, null);
});

test('marker caches require one exact dataset identity', () => {
  assert.throws(
    () => new MarkerCache({
      maxCategories: 3,
    }),
    { code: 'marker-cache-dataset' },
  );
  assert.throws(
    () => new MarkerCache({
      maxCategories: 3,
      identity: { key: '   ' },
    }),
    { code: 'marker-cache-dataset' },
  );

  const manager = getDataSourceManager();
  const previousDatasetId = manager.activeDatasetId;
  const controller = Object.create(GenesPanelController.prototype);
  controller.dataLayer = { state: { pointCount: 123, getDataMapping: () => ({ expression: 'X', geneNames: 'index' }) } };
  try {
    manager.activeDatasetId = null;
    assert.throws(
      () => controller._getCacheIdentity(),
      { code: 'marker-dataset-id' },
    );
    manager.activeDatasetId = 'exact-dataset';
    assert.match(controller._getCacheIdentity().key, /"exact-dataset"/);
  } finally {
    manager.activeDatasetId = previousDatasetId;
  }
});

test('streaming gene loads and analysis cleanup preserve exact failures', async () => {
  const loadFailure = new Error('exact streamed gene load failure');
  await assert.rejects(
    runGeneStream({
      dataLayer: {
        state: { pointCount: 4 },
        async readGeneColumn() {
          throw loadFailure;
        },
      },
      genes: ['FAILED_GENE'],
      tuner: createRunTuner({ poolSize: 1, cellCount: 4, budgetBytes: () => 2 ** 27 }),
      route: null,
      dispatch: () => assert.fail('a failed gene must never disappear from the requested stream'),
      onResult: () => assert.fail('a failed gene has no result'),
    }),
    error => error === loadFailure,
  );

  const resetFailure = new Error('exact dataset reset failure');
  const comparison = Object.create(ComparisonModule.prototype);
  comparison._rowRenderers = new Map();
  comparison._rowCounts = new Map();
  comparison._analysisWindowManager = {
    closeAll() {
      throw resetFailure;
    },
  };
  comparison._modeToggleContainer = null;
  comparison._uiManager = null;
  comparison.dataLayer = { resetForDatasetReload() {} };
  comparison.onPagesChanged = () => {};
  comparison._datasetReloadResetCount = 0;
  assert.throws(
    () => comparison.resetForDatasetReload({ reason: 'dataset-reload' }),
    error => error === resetFailure,
  );

  const concurrencyFailure = new Error('exact concurrent task failure');
  await assert.rejects(
    waitForAvailableSlot(
      new Set([Promise.reject(concurrencyFailure)]),
      1,
    ),
    error => error === concurrencyFailure,
  );
});

test('gene signature summarizes each group\'s scores exactly', async () => {
  const analysis = Object.create(MultiVariableAnalysis.prototype);
  analysis._computeManager = null;
  // The per-cell medians of three genes, one cell without a value of one (`numerics-gene-score.test.mjs`).
  const scores = Float32Array.from([2, 10, 6, 6]);
  const { sets: [{ pages: [result] }] } = await analysis.signatureOfScores({
    sets: [{ name: 'S', genes: ['A', 'B', 'C'], controlGenes: [], constantGenes: [], scores }],
    groups: [{ pageId: 'page', pageName: 'Exact page', cellIndices: Uint32Array.from([0, 1, 2, 3]) }],
  });
  assert.deepEqual(Array.from(result.scores), [2, 10, 6, 6]);
  assert.deepEqual(result.statistics, { count: 4, mean: 6, median: 6, min: 2, max: 10, std: Math.sqrt(8) });
});

test('gene signature keeps prototype-named groups and sets as given', async () => {
  const exactNames = Object.getOwnPropertyNames(Object.prototype);
  // Group p is cell p; set s scores cell p as s + p.
  const pointCount = exactNames.length;
  const analysis = Object.create(MultiVariableAnalysis.prototype);
  analysis._computeManager = null;
  const { sets } = await analysis.signatureOfScores({
    sets: exactNames.map((name, setIndex) => ({
      name, genes: [name], controlGenes: [], constantGenes: [], scores: Float32Array.from({ length: pointCount }, (_, cell) => setIndex + cell),
    })),
    groups: exactNames.map((pageId, pageIndex) => ({ pageId, pageName: `Page ${pageId}`, cellIndices: Uint32Array.of(pageIndex) })),
  });
  assert.deepEqual(sets.map(set => set.name), exactNames);
  for (const [setIndex, set] of sets.entries()) {
    assert.deepEqual(set.pages.map(page => page.pageId), exactNames);
    for (const [pageIndex, page] of set.pages.entries()) {
      assert.equal(page.pageName, `Page ${exactNames[pageIndex]}`);
      assert.deepEqual(Array.from(page.scores), [setIndex + pageIndex]);
    }
  }
});

test('differential expression requires exact dataset and gene identities', async () => {
  const analysis = Object.create(MultiVariableAnalysis.prototype);
  analysis.dataLayer = {
    state: {},
    getAvailableVariables() {
      assert.fail('gene discovery must not run without exact pointCount');
    },
  };
  const options = {
    groupA: { name: 'A', cells: Uint32Array.of(0, 1) },
    groupB: { name: 'B', cells: Uint32Array.of(2, 3) },
    geneList: null,
    method: 'wilcox',
    minCells: 2,
  };

  await assert.rejects(
    analysis.differentialExpression(options),
    { code: 'de-point-count' },
  );

  analysis.dataLayer = {
    state: { pointCount: 4 },
    resolveExpressionMatrix: () => ({ matrix: 'X', read: null, label: 'Mapped (X)' }),
    // Genes are read for every open cell (no gene sample).
    geneCellsOf: async () => null, geneCellsNow: () => null,
    matrixHoldsCounts: () => false,
    expressionTransformOf: () => ({ normalize: false, log1p: false }),
    runValues: async () => ({ transform: { normalize: false, log1p: false }, sizes: null, key: 'raw', record: null }),
    async getGeneKeys() { return this.getAvailableVariables('gene_expression').map(gene => gene.key); },
    getAvailableVariables() {
      return [{ key: 'KNOWN_GENE', name: 'Known gene' }];
    },
  };
  await assert.rejects(
    analysis.differentialExpression({
      ...options,
      geneList: ['UNKNOWN_GENE'],
    }),
    { code: 'analysis-gene-not-found' },
  );
});

test('a matrix with no gene axis is refused for its empty axis, not for a gene that is not found', async () => {
  const controller = Object.create(GenesPanelController.prototype);
  controller.dataLayer = { getGeneKeys: async () => [], resolveExpressionMatrix: () => ({ label: 'X' }) };
  await assert.rejects(controller.genesToTest({ excludeGenes: [], excludePattern: '', onlyGenes: 'all', onlyGenesList: null }), { code: 'analysis-no-genes' });
});

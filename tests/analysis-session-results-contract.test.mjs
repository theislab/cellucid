/**
 * Analysis panel state and results in a session.
 *
 * The docked panel saves which mode row is open and, for every mode it has
 * created, its settings and its shown result. Results are JSON values plus
 * typed numeric arrays, stored as every history value is
 * (`app/history/value-parts.js`), and come back deep-equal to the live result
 * through the same render path a fresh run takes. A result holds what it was
 * computed on (its groups by the names the column gave them when it ran, the
 * pages it compared by their names and the cells that were theirs), so
 * capturing it and restoring it never read the column or a page again: the
 * column under its key may be another one by then, or gone, and a page may
 * have other cells or be removed. A result that names a gene the open
 * dataset lacks is refused.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  decodeAnalysisResult, decodeResultWords,
  encodeAnalysisResult,
  writeOutResultRefs,
} from '../assets/js/app/analysis/shared/analysis-result-codec.js';
import { analysisActions, arraysOfOptions } from '../assets/js/app/actions/definitions/analysis.js';
import { schemaProblem } from '../assets/js/app/actions/schema.js';
import { NO_IDENTITIES } from '../assets/js/data/gene-names.js';
import { ANALYSIS_MODES, analysisModeNamed, runsItself } from '../assets/js/app/analysis/options/analysis-modes.js';
import { analysisPart, analysisPartMade, createAnalysisDomain } from '../assets/js/app/state/domains/analysis.js';
import { sameValue } from '../assets/js/app/state/domains/same-value.js';
import { headOf } from '../assets/js/app/analysis/shared/result-head.js';
import { ANALYSIS_RESULT_VERSION } from '../assets/js/app/analysis/shared/analysis-result-session.js';
import { comparisonsSaid } from '../assets/js/app/analysis/compare/comparison.js';
import { comparisonNamed, comparisonsIn, resultHeld } from '../assets/js/app/analysis/compare/held-comparisons.js';
import { comparisonOf } from '../assets/js/app/analysis/stats/differential-parts.js';
import { UNTESTED_REASONS, correctOverTables, tableOfRows } from '../assets/js/app/analysis/stats/differential-rows.js';
import { ComparisonModule } from '../assets/js/app/analysis/comparison-module.js';
import { CompareResultsUI } from '../assets/js/app/analysis/ui/analysis-types/compare-results-ui.js';
import { CommunicationUI } from '../assets/js/app/analysis/ui/analysis-types/communication-ui.js';
import { CompositionUI } from '../assets/js/app/analysis/ui/analysis-types/composition-ui.js';
import { ClonesUI } from '../assets/js/app/analysis/ui/analysis-types/clones-ui.js';
import { largestClones, runClones } from '../assets/js/app/analysis/stats/clones-run.js';
import { SamplesUI } from '../assets/js/app/analysis/ui/analysis-types/samples-ui.js';
import { CorrelationAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/correlation-analysis-ui.js';
import { DEAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/de-analysis-ui.js';
import { DetailedAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/detailed-analysis-ui.js';
import { DotplotUI } from '../assets/js/app/analysis/ui/analysis-types/dotplot-ui.js';
import { enrichmentSourceOf } from '../assets/js/app/analysis/enrichment/enrichment-source.js';
import { EnrichmentUI } from '../assets/js/app/analysis/ui/analysis-types/enrichment-ui.js';
import { GeneSignatureUI } from '../assets/js/app/analysis/ui/analysis-types/gene-signature-ui.js';
import { GenesPanelUI } from '../assets/js/app/analysis/ui/analysis-types/genes-panel-ui.js';
import { GenomeHeatmapUI } from '../assets/js/app/analysis/ui/analysis-types/genome-heatmap-ui.js';
import { AnalysisUIManager } from '../assets/js/app/analysis/ui/analysis-ui-manager.js';
import { AnalysisWindowManager } from '../assets/js/app/analysis/ui/analysis-window-manager.js';
import { BaseAnalysisUI } from '../assets/js/app/analysis/ui/base-analysis-ui.js';
import { arraysShown } from '../assets/js/app/compute/results.js';
import { splitValue } from '../assets/js/app/history/value-parts.js';
import { getDataSourceManager } from '../assets/js/data/data-source-manager.js';
import { resultCode } from '../assets/js/data/kept/result-code.js';
import { DerivedResultsRegistry } from '../assets/js/app/registries/derived-results.js';
import { COLUMN_SINCE } from './helpers/analysis-column-since.mjs';
import { everyCellShown } from './helpers/every-cell-shown.mjs';
import { noticeCards } from './helpers/recorded-notices.mjs';
import { CATEGORY_LISTING } from './helpers/category-listing.mjs';
import { blockOf } from './helpers/dotplot-blocks.mjs';
import { ONE_MODALITY_GENES } from './helpers/one-modality-genes.mjs';
import { openResultPage } from './helpers/computed-result-page.mjs';
import { FIELD_RUNS, INTERACTION_LIST } from './helpers/method-runs.mjs';
import { samplesOf, study } from './helpers/samples-study.mjs';
import { NOTHING_RENAMED, historyOfResults, namesOfStep } from './helpers/held-results.mjs';
import { throughSession } from './helpers/through-session.mjs';

// No result container is mounted: staleness has nothing to dim.
globalThis.HTMLElement ??= class HTMLElement {};

const GENES = ['CD3E', 'MS4A1', '__proto__', 'NKG7', 'LYZ', 'GNLY'];
const CATEGORIES = ['T cell', 'B cell', 'NK cell', 'Monocyte'];
const PAGES = new Map([['page-a', 5], ['page-b', 3]]);

/**
 * A dataset as the analyses read it. `column`: what the field `cell_type`
 * holds, `{categories}` (null: a column not read yet), or null for a dataset
 * without the field; a test moves `layer.column` to make it another column
 * under the same key. `pages`: each highlight page's count of cells, by id.
 */
function createDataLayer({ genes = GENES, column = { categories: CATEGORIES }, pages: opened = PAGES } = {}) {
  const geneSet = new Set(genes);
  let pages = opened;
  const layer = {
    ...CATEGORY_LISTING,
    ...ONE_MODALITY_GENES,
    column,
    state: {
      ...everyCellShown(),
      getHighlightPages: () => layer.getPages().map(({ id, name }) => ({ id, name, highlightedGroups: [{ id: `${id}-cells`, enabled: true, cellIndices: layer.getPageCells([id])[0].cellIndices }] })),
      getHighlightedCellCountForPage: id => pages.get(id) ?? 0,
    },
    /** The highlight pages are these from now on (a page removed, its cells changed). */
    setPages(next) { pages = next; },
    getVariableInfo(type, key) {
      if (type === 'gene_expression') return geneSet.has(key) ? { key } : null;
      if (type === 'categorical_obs') return key === 'cell_type' && this.column !== null ? { key, categories: this.column.categories } : null;
      if (type === 'continuous_obs') return key === 'age' ? { key } : null;
      return null;
    },
    getPageInfo(pageId) {
      return pages.has(pageId) ? { id: pageId, name: pageId.toUpperCase() } : null;
    },
    getCellCountForPageId(pageId) {
      return pages.get(pageId) ?? 0;
    },
    getGeneIdentities: async () => NO_IDENTITIES,
    // Each page's open cells, the pages one after another.
    getPageCells(pageIds) {
      const starts = new Map();
      let at = 0;
      for (const [id, count] of pages) {
        starts.set(id, at);
        at += count;
      }
      return pageIds.map(id => ({ pageId: id, pageName: id.toUpperCase(), cellIndices: Uint32Array.from({ length: pages.get(id) ?? 0 }, (_, k) => starts.get(id) + k) }));
    },
    getCellIndicesForPage(pageId) { return this.getPageCells([pageId])[0].cellIndices; },
    getPages() {
      return [...pages.keys()].map(id => ({ id, name: id.toUpperCase() }));
    },
    getExpressionMatrices: () => ({ choices: [{ value: 'mapped', label: 'Mapped (X)' }], automatic: { counts: { value: 'mapped', name: 'X' }, mapped: { value: 'mapped', name: 'X' } }, reason: null }),
    matrixToRead: matrix => (matrix === 'auto' ? 'mapped' : matrix),
    resolveExpressionMatrix: () => ({ matrix: 'X', read: null, label: 'Mapped (X)' }),
    // Genes are read for every open cell (no gene sample).
    geneCellsOf: async () => null, geneCellsNow: () => null,
    matrixHoldsCounts: () => false,
    expressionTransformOf: () => ({ normalize: false, log1p: false }),
    testTransformOf: () => ({ normalize: false, log1p: false }),
    runValues: async () => ({ transform: { normalize: false, log1p: false }, sizes: null, key: 'raw', record: null }),
    async getGeneKeys() { return this.getAvailableVariables('gene_expression').map(gene => gene.key); },
    async getGenePlaces() {
      const places = new Map((await this.getGeneKeys()).map((gene, place) => [gene, place]));
      return gene => places.get(gene);
    },
    // No coloring field: each analysis falls back to its ranked default.
    getColoringCategoricalField() { return null; },
    getAvailableVariables(type) {
      if (type === 'gene_expression') return genes.map(key => ({ key }));
      if (type === 'categorical_obs' && this.column !== null) {
        return [{ key: 'cell_type', categories: this.column.categories, categoryCount: this.column.categories?.length ?? null }];
      }
      return [];
    },
    // A result is never a reason to read a column whose values are not here: reading one that is not made yet
    // would have it computed. Gene signature's score fields are read when they are (`SCORES`).
    async ensureObsFieldLoaded(key) {
      const field = SCORES.fields.get(key);
      if (field === undefined || !SCORES.made.has(field.result)) throw new Error(`The column "${key}" was read`);
      return { kind: 'continuous', values: field.values };
    },
  };
  return layer;
}

/**
 * Gene signature's score fields as the computed data holds them
 * (`ComparisonModule.computedResults`): each field's result and values over
 * the open cells, the results mounted, and which are made in this browser.
 */
const SCORES = {
  fields: new Map([
    ['T cells', { result: 'r-pages', values: Float32Array.of(0.5, NaN, 1.25, -0, 3, 2, 0, 1) }],
    ['T cells by type', { result: 'r-types', values: Float32Array.of(0.5, 2, 1.25, 0, 3) }],
  ]),
  made: new Set(['r-pages', 'r-types']),
  /** Who hears the computed data's mounts; `changed()` tells them. */
  listeners: new Set(),
  changed() {
    for (const listener of SCORES.listeners) listener();
  },
  link: {
    value: () => ({
      results: [...SCORES.fields].map(([key, { result }]) => ({
        id: result, method: 'score-genes', asked: null, recipe: null, summary: null,
        elements: [{ slot: 'obs', key, modality: null, role: 'final', structure: 'obs.numbers', digest: '', about: {} }],
      })),
      inputs: {},
    }),
    statusOf: id => ({ made: SCORES.made.has(id) }),
    subscribe(listener) {
      SCORES.listeners.add(listener);
      return () => SCORES.listeners.delete(listener);
    },
    read: () => { throw new Error('a restore reads no record'); },
    arraysOf: refs => arraysShown(SCORES.computed, refs),
    codeOfMatrix: () => '',
    partsMissing: () => null,
    arraysRead: (analysis, options) => arraysShown(SCORES.computed, arraysOfOptions(analysisModeNamed(analysis), options)),
  },
  /** The same as the page's computed data, for the arrays an analysis reads. */
  computed: { value: () => SCORES.link.value(), statusOf: id => ({ ...SCORES.link.statusOf(id), code: resultCode('score-genes') }), codeInFile: () => '' },
};

/** A UI whose render path is recorded instead of drawn. */
/**
 * Show `result` in `ui` as a run leaves it: the result and what it was
 * computed on (`shared/result-provenance.js`), the page as it is now.
 */
async function shown(ui, result) {
  ui._lastResult = result;
  const genes = ui._resultGeneSample(result);
  const options = ui._optionsTaken();
  ui._resultInputs = {
    options: structuredClone(options),
    provenance: await ui._currentProvenance(options, genes === null ? null : { cells: genes.cells, of: genes.of }),
  };
}

function createUI(UI, dataLayer = createDataLayer()) {
  const ui = new UI({ comparisonModule: { computedResults: () => SCORES.link }, dataLayer, multiVariableAnalysis: {} });
  ui.shown = [];
  ui._showResult = async result => {
    ui.shown.push(result);
  };
  return ui;
}

/** The numbers of an enrichment as its run leaves them (`enrichment-ui.js`): two sets of six genes in two groups' marker genes. */
function enrichmentRaw() {
  const categories = ['B cell', 'Monocyte', 'T cell'];
  const column = (id, p, state) => ({
    id: `category:"${id}"`, name: id, category: categories.indexOf(id), color: null, up: `Higher in ${id}`, down: `Lower in ${id}`, leftOut: 0,
    set: Int32Array.of(0, 1), size: Int32Array.of(3, 2), p: Float64Array.from(p), adjusted: Float64Array.from(p, value => Math.min(1, 2 * value)), overlap: Int32Array.of(2, 0), fold: Float64Array.of(2, 0),
    values: Float64Array.of(3, 2, 1, -1, -2, NaN), state: Uint8Array.from(state),
  });
  return {
    method: 'ora', filters: { maxAdjP: 0.05, minLog2FC: 1, minPct: 0, maxPctRef: 100 },
    parameters: { method: 'ora', source: 'markers', geneSets: { name: 'mine.gmt', sha256: 'a'.repeat(64) }, minSize: 2, maxSize: 500, direction: 'up', background: 'tested' },
    source: {
      analysis: 'markers', of: 'cell_type', within: null, scope: 'all', grouping: { field: 'cell_type', columns: [{ key: 'cell_type', modality: null }], categories }, matrix: 'mapped', foldChange: { mode: 'log1p', base: null, by: 'record' },
      read: { cells: 400, geneSample: false, matrix: 'X', modality: null, values: null }, notes: null, notTested: ['Monocyte'], cells: true,
    },
    library: { record: { name: 'mine.gmt', genes: 6, genes_found: 5 }, credit: ['mine.gmt'] },
    found: { text: '5 of 6 genes', note: null },
    genes: GENES, sets: { names: ['T cells', 'B cells'], setStart: Int32Array.of(0, 3, 5), setGene: Int32Array.of(0, 3, 5, 1, 4) },
    columns: [column('T cell', [0.01, 1], [2, 1, 2, 2, 1, 0]), column('B cell', [0.4, 0.6], [2, 1, 1, 1, 1, 0])],
  };
}

/** What a DE run returns (`MultiVariableAnalysis.differentialExpression`). */
function deFull() {
  return {
    results: [
      { gene: 'CD3E', meanA: 2.5, meanB: 0.25, pctA: 80, pctB: 10, log2FoldChange: 3.1, pValue: 1e-12, statistic: 9.5, score: 7.2, auroc: 0.95, nA: 5, nB: 3, method: 'wilcox', adjustedPValue: 6e-12 },
      { gene: '__proto__', meanA: 0, meanB: -0, pctA: 0, pctB: 0, log2FoldChange: 0, pValue: 0.5, statistic: 0.1, score: 0.1, auroc: 0.5, nA: 5, nB: 3, method: 'wilcox', adjustedPValue: 0.75 },
      { gene: 'NKG7', meanA: NaN, meanB: NaN, pctA: 0, pctB: NaN, log2FoldChange: NaN, pValue: NaN, statistic: NaN, score: NaN, auroc: NaN, nA: 1, nB: 0, method: 'wilcox', error: 'Too few measured cells (A: 1, B: 0)', adjustedPValue: NaN },
    ],
    summary: {
      question: 'groups',
      compared: null,
      within: null,
      number: null,
      genesTested: 2,
      genesUntestable: 1,
      minCells: 10,
      lowN: ['PAGE-A', 'PAGE-B'],
      method: 'wilcox',
      pConvention: 'exact',
      correction: 'bh',
      foldChange: { mode: 'stored', base: null, by: 'chosen' },
      matrix: 'mapped',
      matrixLabel: 'Mapped (X)',
      matrixRead: { matrix: 'X', modality: null },
      counts: true,
      values: { normalize: true, log1p: true, totals: "obs['total_counts'] (over all genes)", field: 'total_counts', target: { rule: 'fixed', sum: 10_000, cells: null } },
      donors: { field: 'donor_id', of: 'donor', donors: 4, inGroup: [2, 2], inSeveral: 0 },
      replicates: null,
      groupAName: 'PAGE-A',
      groupBName: 'PAGE-B',
      sides: [null, null],
      groupASize: 5,
      groupBSize: 3,
      duration: 12.5,
    },
    metadata: {},
  };
}

/** What a run in each category of a field returns (`stats/across-samples.js`): of three categories one is not tested. */
function deInEach() {
  const { genesTested, genesUntestable, duration, ...run } = deFull().summary;
  const asked = { field: 'donor', minCellsPerSample: 10, paired: false, test: 'limma-trend', change: 0, asked: ['sex'], sharedDonors: null };
  const model = { residualDf: 3, priorDf: 4.5, priorVariance: [0.1, 0.1], libraries: 'stored totals', libraryField: 'total_counts', medianLibrarySizes: [9000, 8000], priorTrend: null, coefficients: ['sex: m', 'PAGE-A'] };
  const replicates = {
    ...asked, samples: [3, 3], samplesOf: [3, 3], samplesUnread: [[], []], smallSamples: [0, 1], cellsInSmallSamples: 4, cellsLeftOut: 0, genesWithUnmeasuredSamples: 0, samplesInBoth: 0,
    pairs: 0, adjusted: ['sex'], saysNothing: [], withoutValue: [], unpaired: 0, compared: [0, 1], model,
  };
  const samples = { ...run, method: 'pseudobulk', pConvention: null };
  const row = (gene, log2FoldChange, pValue, adjustedPValue) => ({ gene, meanA: 4, meanB: 4 - log2FoldChange, pctA: 80, pctB: 10, log2FoldChange, statistic: 3 * log2FoldChange, pValue, adjustedPValue, nA: 3, nB: 3 });
  const placeOf = new Map(GENES.map((gene, place) => [gene, place]));
  const tables = [
    tableOfRows([row('LYZ', 2, 1e-6, 2e-6), row('CD3E', -0.25, 0.5, 0.5)], placeOf, 'groups'),
    tableOfRows([row('__proto__', -1.5, 0.01, 0.01)], placeOf, 'groups'),
  ];
  correctOverTables(tables, 'bh');
  // Of the others the expression filter left out all but one, which no sample expresses.
  const untested = tables.map(table => Uint8Array.from(GENES, (gene, place) => (table.gene.includes(place) ? 0 : UNTESTED_REASONS.indexOf(gene === 'NKG7' ? 'not-expressed' : 'filtered-out'))));
  return {
    byCategory: { field: 'cell_type' },
    genes: [...GENES],
    categories: [
      { name: 'T cell', refusal: null, summary: { ...samples, genesTested: 2, genesUntestable: 4, replicates }, table: tables[0], untested: untested[0] },
      { name: 'B cell', refusal: { code: 'samples-few-samples', facts: { field: 'donor', least: 10, groups: [{ name: 'PAGE-A', samples: 3 }, { name: 'PAGE-B', samples: 1 }], read: null } }, summary: samples, table: null, untested: null },
      { name: 'NK cell', refusal: null, summary: { ...samples, genesTested: 1, genesUntestable: 5, replicates }, table: tables[1], untested: untested[1] },
    ],
    summary: { ...samples, genesTested: 3, replicates: asked, duration: 12.5 },
    metadata: {},
  };
}

/** What a run of several groups with a reference returns: the one test of them all, and each other group over it, one not tested. */
function deAgainst() {
  const { byCategory: _each, categories: [tested, refused], genes, ...run } = deInEach();
  const { groupAName, groupBName, sides, groupASize, groupBSize, ...about } = tested.summary;
  const { replicates } = about;
  const placeOf = new Map(GENES.map((gene, place) => [gene, place]));
  const row = (gene, statistic, pValue, adjustedPValue) => ({ gene, mean: 4, pct: 40, expressing: 4, n: 9, highest: 2, lowest: 0, log2FoldChange: 2, statistic, pValue, adjustedPValue });
  const groups = ['Control', 'Day 3', 'Salmonella'].map((name, at) => ({ name, cells: 3 + at }));
  const summary = { ...about, question: 'any', compared: 'infection', number: null, groups, replicates: { ...replicates, samples: [3, 1, 3], smallSamples: [0, 0, 0], compared: [0, 1, 2] } };
  const over = (name, k) => ({ ...tested.summary, compared: 'infection', groupAName: name, groupBName: 'Control', sides: [[name], ['Control']], replicates: { ...replicates, beside: ['Day 3', 'Salmonella'].filter((_other, at) => at !== k) } });
  return {
    ...run, genes, reference: 'Control', summary, table: tableOfRows([row('LYZ', 40, 1e-7, 2e-7), row('CD3E', 0.4, 0.7, 0.7)], placeOf, 'any'),
    against: [
      { name: 'Day 3', refusal: { ...refused.refusal, facts: { ...refused.refusal.facts, groups: [{ name: 'Day 3', samples: 1 }, { name: 'Control', samples: 3 }] } }, summary: over('Day 3', 0), table: null },
      { name: 'Salmonella', refusal: null, summary: over('Salmonella', 1), table: (({ adjustedPValueOfAll: _all, ...columns }) => columns)(tested.table) },
    ],
  };
}

/** A group's statistics as the run summarized it (`MultiVariableAnalysis.signatureOfScores`). */
const statisticsOf = (count, mean) => ({ count, mean, median: mean, min: mean - 1, max: mean + 1, std: 0.5 });

/**
 * What a signature run keeps (`GeneSignatureUI` `result.raw`): each set's
 * field and result, its genes and statistics a group, and the scores it read
 * of the field at the groups' cells (`SCORES`).
 */
function signatureRaw() {
  return {
    method: 'mean',
    groupBy: null,
    samples: null,
    groups: [
      { pageId: 'page-a', pageName: 'PAGE-A', cellIndices: Uint32Array.of(0, 1, 2, 3, 4) },
      { pageId: 'page-b', pageName: 'PAGE-B', cellIndices: Uint32Array.of(5, 6, 7) },
    ],
    reference: 'page-a',
    counts: true,
    values: { normalize: true, log1p: false, totals: 'the sum of every gene of the matrix', field: null, target: { rule: 'median', sum: 2471.5, cells: 40_000 } },
    donors: { field: 'donor_id', of: 'donor', donors: 3, inGroup: [2, 2], inSeveral: 1 },
    unscored: [{ name: 'Empty', unmatched: ['NOPE'] }],
    shared: [{ requested: 'NKG7', genes: ['NKG7', 'NKG7-1'], entries: [7, 1190] }],
    sets: [{
      name: 'T cells',
      field: 'T cells',
      result: 'r-pages',
      genes: ['CD3E', 'NKG7'],
      controlGenes: [],
      constantGenes: [],
      unmatched: ['CD3X'],
      statistics: [statisticsOf(4, 1.1875), statisticsOf(3, 1)],
      pages: [
        { pageId: 'page-a', pageName: 'PAGE-A', scores: Float32Array.of(0.5, NaN, 1.25, -0, 3), cellIndices: Uint32Array.of(0, 1, 2, 3, 4) },
        { pageId: 'page-b', pageName: 'PAGE-B', scores: Float32Array.of(2, 0, 1), cellIndices: Uint32Array.of(5, 6, 7) },
      ],
    }],
  };
}

function correlationResult() {
  const page = (pageId, n) => ({
    pageId,
    pageName: pageId.toUpperCase(),
    r: 0.8,
    rSquared: 0.64,
    pValue: 1e-4,
    n,
    method: 'pearson',
    slope: 1.5,
    intercept: NaN,
    xValues: Float32Array.from({ length: n }, (_, i) => i),
    yValues: Float32Array.from({ length: n }, (_, i) => i * 1.5),
    xVariable: 'CD3E',
    yVariable: 'age',
    xLabel: 'CD3E · log1p(norm.)',
    yLabel: 'age',
    colorValues: Array.from({ length: n }, (_, i) => (i % 3 === 2 ? null : CATEGORIES[i % 2])),
    colorVariable: 'cell_type',
    categoryKey: [
      { value: CATEGORIES[0], name: CATEGORIES[0], color: 'rgb(0,114,178)' },
      { value: CATEGORIES[1], name: CATEGORIES[1], color: 'rgb(230,159,0)' },
      { value: null, name: 'Missing', color: 'rgb(211,211,211)' },
    ],
  });
  const pages = [page('page-a', 5), page('page-b', 3)];
  return {
    type: 'correlation',
    plotType: 'scatterplot',
    data: pages,
    pages,
    options: { showTrendline: true, showR2: true, showConfidenceInterval: true },
    title: 'Correlation',
    subtitle: 'CD3E · log1p(norm.) vs age',
    metadata: {
      method: 'pearson',
      variableX: { type: 'gene_expression', key: 'CD3E' },
      variableY: { type: 'continuous_obs', key: 'age' },
      colorBy: 'cell_type',
    },
  };
}

/** What a marker run keeps (`GenesPanelUI` `result.stats` and `metadata`). */
function markersRun() {
  const genes = ['CD3E', 'MS4A1', 'NKG7', 'LYZ', 'GNLY'];
  const lane = (ArrayType, f) => [0, 1, 2].map(g => ArrayType.from(genes, (_, i) => f(g, i)));
  const stats = {
    genes,
    groups: [
      { groupId: 'category:"Monocyte"', groupName: 'Monocyte', cellCount: 12, color: '#aa0000', tested: true, small: false, smallFate: null, reference: false },
      { groupId: 'category:"T cell"', groupName: 'T cell', cellCount: 11, color: '#00aa00', tested: true, small: false, smallFate: null, reference: false },
      { groupId: 'category:"NK cell"', groupName: 'NK cell', cellCount: 4, color: '#0000aa', tested: false, small: true, smallFate: 'skipped', reference: false },
    ],
    method: 'wilcox',
    pConvention: 'exact',
    correction: 'bh',
    foldChange: { mode: 'stored', base: null, by: 'values' },
    minCellsPerSide: 10,
    computedAt: 1,
    computeDuration: 2,
    pValuesByGroup: lane(Float64Array, (g, i) => (g === 2 ? NaN : 1e-3 * (i + 1))),
    adjustedPValuesByGroup: lane(Float64Array, (g, i) => (g === 2 ? NaN : 2e-3 * (i + 1))),
    scoresByGroup: lane(Float32Array, (g, i) => (g === 2 ? NaN : 5 - i - g)),
    log2FoldChangeByGroup: lane(Float32Array, (g, i) => 2 - i * 0.5),
    meanInGroupByGroup: lane(Float32Array, (g, i) => g + i * 0.25),
    pctInByGroup: lane(Float32Array, () => 50),
    pctRefByGroup: lane(Float32Array, () => 10),
    aurocByGroup: lane(Float32Array, (g, i) => (g === 2 ? NaN : 0.9 - i * 0.05)),
    genesTestedByGroup: [5, 5, 0],
  };
  const metadata = {
    groupBy: 'cell_type', matrix: 'mapped', matrixLabel: 'Mapped (X)', matrixRead: { matrix: 'X', modality: null }, counts: false, values: null, method: 'wilcox', pConvention: 'exact', correction: 'bh',
    foldChange: { mode: 'stored', base: null, by: 'values' }, minCellsPerSide: 10,
    // A sixth gene was asked for that no cell of the groups was measured for: it is in no group's correction.
    geneCount: 6, groupCount: 3, testedCount: 2,
    donors: null, unreadGroups: [], skippedGroups: [{ name: 'NK cell', cells: 4 }], pooledGroups: [], lowNGroups: [], cached: false, durationMs: 2, tuning: null,
    // The field's grouping, which its dendrogram is matched to, and each group's category.
    grouping: { field: 'cell_type', columns: [{ key: 'cell_type', modality: null }], categories: ['Monocyte', 'NK cell', 'T cell'] },
    groupCategories: [0, 2, 1],
  };
  return { stats, metadata };
}

test('the result codec round-trips special numbers, sharing, records and labels exactly', async () => {
  const shared = { kept: true };
  const typed = Float32Array.of(1, NaN, -0);
  const value = {
    numbers: [1, NaN, -0, Infinity, -Infinity],
    counts: [0, 1, 4294967295],
    records: [{ a: 1, b: 'x' }, { a: NaN, c: null }, { a: 2, b: 'y', c: 3 }],
    labels: ['x', 'y', 'x', 'x'],
    twice: [shared, shared],
    typed,
    sameTyped: typed,
    narrow: Int16Array.of(-5, 7),
    clamped: Uint8ClampedArray.of(0, 255),
    missing: undefined,
    $typed: 'data, not a reserved key',
    empty: [],
  };
  Object.defineProperty(value, '__proto__', { value: 'own', enumerable: true, configurable: true, writable: true });
  const encoded = encodeAnalysisResult(value);
  const decoded = decodeAnalysisResult(await throughSession(encoded));
  assert.deepStrictEqual(decoded, value);
  assert.equal(decoded.twice[0], decoded.twice[1]);
  assert.equal(decoded.typed, decoded.sameTyped);
  assert.notEqual(decoded.typed, typed, 'the encoded value never aliases the live arrays');
  assert.equal(Object.getPrototypeOf(decoded), Object.prototype);
  assert.ok(Object.hasOwn(decoded, '__proto__'));
  // A key only some records have, wherever it stands in them, leaves them stored by column, and each keeps its keys' order.
  for (const records of [value.records, [{ gene: 'A', p: 1, adjusted: 1 }, { gene: 'B', p: 2, error: 'few cells', adjusted: null }], [{ b: 1 }, { a: 1, b: 2, c: 3 }, { c: 4, d: 5 }]]) {
    const stored = encodeAnalysisResult(records);
    assert.equal(stored.$, 'records');
    assert.deepEqual(decodeAnalysisResult(stored).map(Object.entries), records.map(Object.entries));
  }
  assert.throws(() => encodeAnalysisResult({ m: new Map() }), { code: 'result-object-not-plain' });
  assert.throws(() => decodeAnalysisResult({ $: 'mystery' }), { code: 'result-encoded-value' });
});

test('the shared codec cases: each encoding decodes to its value and encodes again to itself, as cellucid-python and cellucid-r decode it', async () => {
  const { readFileSync } = await import('node:fs');
  const { ANALYSIS_CODEC_PATH, codecJson, fromCodecJson } = await import('../scripts/generate-history-golden.mjs');
  const { decodeAnalysisResult, encodeAnalysisResult } = await import('../assets/js/app/analysis/shared/analysis-result-codec.js');
  const { cases } = JSON.parse(readFileSync(ANALYSIS_CODEC_PATH, 'utf8'));
  assert.ok(cases.length > 0);
  for (const { name, value, encoded } of cases) {
    const decoded = decodeAnalysisResult(fromCodecJson(encoded), name);
    assert.deepEqual(codecJson(decoded), value, name);
    assert.deepEqual(codecJson(encodeAnalysisResult(decoded, name)), encoded, name);
  }
});

test('a result with its shared values written out: a part of it reads the same whatever else the result holds', async () => {
  // One array, one typed array and one object, each reached from several places.
  const groups = ['T cell', 'B cell', 'Monocyte'];
  const sizes = Uint32Array.of(3, 4, 5);
  const test = { method: 'wilcox', pairs: [groups, sizes] };
  const summary = () => ({ groups, sizes, test, rows: [{ gene: 'A', score: 1 }, { gene: 'B', score: NaN }], again: { groups, test } });
  const partOf = encoded => {
    const written = writeOutResultRefs(encoded);
    return written.values[written.keys.indexOf('summary')];
  };
  const alone = partOf(encodeAnalysisResult({ summary: summary() }));
  // The same summary after other keys that met its shared values first, in another order, among others of their own.
  const among = partOf(encodeAnalysisResult({ drawn: { order: [sizes, groups], test, own: [1, 2, 3] }, title: 'x', summary: summary() }));
  assert.deepStrictEqual(among, alone);
  assert.equal(JSON.stringify(alone).includes('"$":"ref"'), false, 'no reference is left');
  // It reads a value's shape as well (each array named by its digest): the session's own storage form.
  const arrays = new Map();
  const shape = await splitValue(encodeAnalysisResult({ drawn: { groups, sizes }, summary: summary() }), arrays);
  assert.deepStrictEqual(partOf(shape), await splitValue(alone, new Map()));
  // Another summary is another part.
  const other = partOf(encodeAnalysisResult({ summary: { ...summary(), sizes: Uint32Array.of(3, 4, 6) } }));
  assert.notDeepStrictEqual(other, alone);
});

test("a result's words read off its shape, no array among them, name its comparisons as the whole result does", async () => {
  const shapeOf = value => splitValue(encodeAnalysisResult(value), new Map());
  const said = async (analysis, result) => {
    const words = decodeResultWords(await shapeOf(result));
    assert.deepEqual(comparisonsSaid(analysis, words), comparisonsSaid(analysis, result), analysis);
    return comparisonsSaid(analysis, words).map(({ name }) => name);
  };
  assert.deepEqual(await said('markers', markersRun()), ['Monocyte', 'T cell']);
  assert.deepEqual(await said('differential', deFull()), ['PAGE-A vs PAGE-B']);
  assert.deepEqual(await said('differential', deInEach()), ['T cell: PAGE-A vs PAGE-B', 'NK cell: PAGE-A vs PAGE-B'], 'a category that was refused is no comparison');
  // What was an array is null, wherever it is met again, and what follows it keeps its place.
  const twice = Float32Array.of(1, 2);
  const rows = [{ gene: 'A', p: 0.5 }, { gene: 'B', p: NaN, error: 'few cells' }];
  const words = decodeResultWords(await shapeOf({ twice, again: [twice, 'after'], rows, last: rows[1], none: undefined, no: NaN }));
  assert.deepStrictEqual(words, { twice: null, again: [null, 'after'], rows: [{ gene: 'A', p: null }, { gene: 'B', p: null }], last: { gene: 'B', p: null }, none: undefined, no: NaN });
});

test('a history lists every comparison its steps made, on any branch, from shapes alone, and reads the numbers of one', async () => {
  const provenance = {
    arrays: [], cells: null, code: resultCode('differential'), dataset: null, genesBy: null, genesReadFor: null, mapping: null,
    options: { compare: 'pages', pageA: 'a', pageB: 'b', within: 'each', withinField: 'cell_type' }, pages: [], values: null, visible: null,
  };
  const held = (kind, payload) => ({ settings: { options: {} }, result: { kind, version: ANALYSIS_RESULT_VERSION, payload: encodeAnalysisResult(payload), provenance } });
  const panel = modes => ({ windows: [], docked: { modes } });
  const markersPanel = held('markers', markersRun());
  const values = {
    s0: panel({ genesPanel: markersPanel }),
    s1: panel({ genesPanel: markersPanel, differential: held('differential', deFull()) }),
    s2: { windows: [{ modeId: 'differential', ...held('differential', deInEach()) }], docked: null },
    s3: panel({ differential: { settings: { options: {} }, result: { kind: 'differential', leftOut: true, provenance } } }),
    s4: panel({ genesPanel: markersPanel }),
    s5: panel({ differential: held('differential', deAgainst()) }),
  };
  // The page called T cells so when the second run ended, and by their label in the file now.
  const left = { s2: { renamedCategories: [{ source: 'obs', field: 'cell_type', category: 'T', name: 'T cell' }] } };
  const run = (id, params) => [id, { id, kind: 'action', type: 'analysis.run', params, label: `Run ${id}` }];
  const steps = new Map([
    ['s0', { id: 's0', kind: 'root', type: null, params: null, label: 'Start' }],
    run('s1', { analysis: 'differential' }), run('s2', { analysis: 'differential', in: 1 }), run('s3', { analysis: 'differential', in: 'panel' }),
    ['s4', { id: 's4', kind: 'action', type: 'analysis.markers.set', params: {}, label: 'Marker genes: Top 5' }],
    run('s5', { analysis: 'differential' }),
  ]);
  const shapes = Object.fromEntries(await Promise.all(Object.entries(values).map(async ([id, value]) => [id, await splitValue(value, new Map())])));
  const read = [];
  const history = { active: { steps }, shapeAt: (id, domain) => (domain === 'analysis' ? shapes[id] : namesOfStep(left[id])[domain]), valueAt: async id => { read.push(id); return values[id]; } };

  const listed = comparisonsIn(history, NOTHING_RENAMED);
  assert.deepEqual(listed.map(({ step, analysis, group, name }) => [step, analysis, group, name]), [
    ['s5', 'differential', 'Salmonella', 'Salmonella over Control'],
    ['s2', 'differential', 'T cell', 'T: PAGE-A vs PAGE-B'], ['s2', 'differential', 'NK cell', 'NK cell: PAGE-A vs PAGE-B'],
    ['s1', 'differential', null, 'PAGE-A vs PAGE-B'],
    ['s0', 'markers', 'Monocyte', 'Monocyte'], ['s0', 'markers', 'T cell', 'T cell'],
  ], 'a run lists what it made, a start what it found, and a redraw or a result left out of the file nothing');
  assert.deepEqual(read, [], 'no value is read for the list');

  const { comparisons: [, comparison], provenance: of } = await resultHeld(history, listed[2], NOTHING_RENAMED);
  assert.deepEqual(read, ['s2']);
  assert.deepEqual(of, { ...provenance, names: { fields: { cell_type: { categories: { T: 'T cell' } } } } });
  assert.deepEqual([comparison.group, comparison.names[comparison.at[0]], comparison.change[0]], ['NK cell', '__proto__', -1.5]);
  assert.deepEqual([listed[1], ...[{ group: 'T cell' }, { group: 'T' }].map(({ group }) => comparisonNamed(listed, { step: 's2', analysis: 'differential', group }))].map(({ group, called }) => [group, called]), Array(3).fill(['T cell', 'T']), 'found by the name its run gave it and by its own now');
  await assert.rejects(resultHeld(history, { step: 's2', analysis: 'markers' }, NOTHING_RENAMED), { code: 'compare-result-gone' });
  await assert.rejects(resultHeld(history, { step: 's9', analysis: 'markers' }, NOTHING_RENAMED), { code: 'compare-result-gone' });
  assert.deepEqual(comparisonsIn({ ...history, active: null }, NOTHING_RENAMED), []);
});

test('differential expression results restore deep-equal through the session and the render path', async () => {
  const source = createUI(DEAnalysisUI);
  await shown(source, source._buildResult(deFull(), source._requireOptions()));
  const exported = source.exportResult();
  assert.equal(exported.kind, 'differential');
  assert.equal(exported.version, ANALYSIS_RESULT_VERSION);
  const target = createUI(DEAnalysisUI);
  await target.importResult(await throughSession(exported));
  assert.deepStrictEqual(target._lastResult.full, deFull());
  assert.equal(createUI(DEAnalysisUI).describeRun(), null, 'no result, nothing run');
  assert.equal(target.describeRun(), `"PAGE-A" (5 cells) against "PAGE-B" (3 cells); Wilcoxon rank-sum, cells as observations (Exact), Benjamini-Hochberg over 2 genes; a gene counts as changed at adj. p ≤ 0.05, |log2 ratio| ≥ 1; Mapped (X): ln(1 + x · 10,000 / cell total), cell totals from obs['total_counts'] (over all genes); change: the log2 ratio of the means`);
  assert.equal(target.shown[0], target._lastResult, 'the rendered and published result are one value');
  assert.equal(createUI(DEAnalysisUI).exportResult(), null);
  await target.importResult(null);
  assert.equal(target._lastResult, null);
  await assert.rejects(createUI(DEAnalysisUI).importResult({ ...exported, version: ANALYSIS_RESULT_VERSION - 1 }), { code: 'analysis-result-version' });
  await assert.rejects(
    createUI(DEAnalysisUI, createDataLayer({ genes: ['MS4A1'] })).importResult(await throughSession(exported)),
    error => error.code === 'analysis-result-genes-missing' && error.message.includes('"CD3E"'),
  );
});

test('how a plot looks and what is written on it is put back with its result, and is what a run of the same settings draws', async () => {
  const written = { title: 'Figure 2', xName: 'Change', pointSize: 11 };
  const source = createUI(DEAnalysisUI);
  assert.equal(source.exportSettings().view.plot, undefined, 'no plot, no look of one');
  const result = source._buildResult(deFull(), source._requireOptions());
  await shown(source, result);
  const plain = source.exportSettings();
  source._lastResult.options = { ...source._lastResult.options, ...written };
  const changed = source.exportSettings();
  assert.deepEqual(changed.view.plot.options, { ...plain.view.plot?.options, ...written });
  const restore = async (settings, exported) => {
    const target = createUI(DEAnalysisUI);
    // No form is mounted.
    target._renderControls = () => {};
    target.importSettings(await throughSession(settings));
    await target.importResult(exported === null ? null : await throughSession(exported));
    return target;
  };
  const target = await restore(changed, source.exportResult());
  assert.deepEqual(target._lastResult.options, source._lastResult.options);
  assert.deepEqual(target.exportSettings(), changed, 'as it was saved');
  assert.deepEqual((await restore(plain, source.exportResult()))._lastResult.options, target._buildResult(deFull(), target._requireOptions()).options, 'the state before it was written');
  // A shared session leaves the result out: the look waits for the run its settings ask for.
  const waiting = await restore(changed, null);
  assert.deepEqual(waiting.exportSettings(), changed);
  assert.deepEqual(waiting._withShownLook(waiting._buildResult(deFull(), waiting._requireOptions())).options, source._lastResult.options);
  // What a file says of a plot is held to what the plot offers.
  const withPlot = plot => ({ ...changed, view: { ...changed.view, plot: { ...changed.view.plot, ...plot } } });
  await assert.rejects(restore(withPlot({ options: { pointSize: 'large' } }), source.exportResult()), { code: 'plot-option-type' });
  await assert.rejects(restore(withPlot({ title: 5 }), null), { code: 'analysis-form-view' });
});

test('differential expression in each category restores deep-equal, and a category of it is the same comparison', async () => {
  const source = createUI(DEAnalysisUI);
  await shown(source, source._buildResult(deInEach(), source._requireOptions()));
  const target = createUI(DEAnalysisUI);
  await target.importResult(await throughSession(source.exportResult()));
  const { full } = target._lastResult;
  assert.deepStrictEqual(full, deInEach());
  assert.deepStrictEqual(comparisonOf(full, { category: 'NK cell', group: null }), comparisonOf(deInEach(), { category: 'NK cell', group: null }));
  assert.deepEqual(comparisonOf(full, { category: 'NK cell', group: null }).results.map(({ gene, log2FoldChange }) => [gene, log2FoldChange]), [['__proto__', -1.5]]);
  assert.equal(comparisonOf(full, { category: 'B cell', group: null }), null, 'one not tested holds no comparison');
  assert.equal(target.describeRun(), source.describeRun());
  // Its categories stand as the legend of their field lists them, in the chart, the table an agent reads and the file; the result keeps its own order.
  const drawn = async () => {
    const { csv } = await target.tableFile();
    const inFile = (await csv.text()).split('\n').slice(1).map(line => line.split(',')[0]);
    return [
      target._rebuildForDisplay(target._requireOptions()).data.rows.map(({ name }) => name),
      target.describeResult(5).rows.map(([name]) => name), [...new Set(inFile)],
    ];
  };
  assert.deepEqual(await drawn(), [['T cell', 'B cell', 'NK cell'], ['T cell', 'B cell', 'NK cell'], ['T cell', 'NK cell']]);
  target.dataLayer.state = { ...target.dataLayer.state, obsData: { fields: [{ key: 'cell_type', categories: CATEGORIES, _categoryOrder: Object.freeze([2, 1, 0, 3]) }] } };
  assert.deepEqual(await drawn(), [['NK cell', 'B cell', 'T cell'], ['NK cell', 'B cell', 'T cell'], ['NK cell', 'T cell']]);
  // Where nobody gave an order, as the file has them, which is the legend's too.
  target.dataLayer.state = { ...target.dataLayer.state, obsData: { fields: [{ key: 'cell_type', categories: ['NK cell', 'T cell', 'B cell', 'Monocyte'] }] } };
  assert.deepEqual(await drawn(), [['NK cell', 'T cell', 'B cell'], ['NK cell', 'T cell', 'B cell'], ['NK cell', 'T cell']]);
  // Under the field's key stands another labeling since, which has one of the names: its order is not theirs.
  target.dataLayer.state = { ...target.dataLayer.state, obsData: { fields: [{ key: 'cell_type', categories: ['Other', 'B cell'] }] } };
  assert.deepEqual(await drawn(), [['T cell', 'B cell', 'NK cell'], ['T cell', 'B cell', 'NK cell'], ['T cell', 'NK cell']]);
  assert.deepStrictEqual(target._lastResult.full, deInEach());
  // Its genes are named once for every category: one the dataset lacks is found there.
  await assert.rejects(
    createUI(DEAnalysisUI, createDataLayer({ genes: GENES.filter(gene => gene !== 'LYZ') })).importResult(await throughSession(source.exportResult())),
    error => error.code === 'analysis-result-genes-missing' && error.message.includes('"LYZ"'),
  );
});

test('several groups against a reference restore deep-equal, with the comparison opened, and the file holds each beside the one test of them all', async () => {
  const source = createUI(DEAnalysisUI);
  await shown(source, source._buildResult(deAgainst(), source._requireOptions()));
  source._prepareViewParams({ comparison: 'Salmonella' })();
  const target = createUI(DEAnalysisUI);
  target._importViewState(source._exportViewState());
  await target.importResult(await throughSession(source.exportResult()));
  const { full } = target._lastResult;
  assert.deepStrictEqual(full, deAgainst());
  assert.deepEqual([target._viewParams(), target.describeRun()], [{ group: null, comparison: 'Salmonella' }, source.describeRun()]);
  assert.throws(() => target._prepareViewParams({ comparison: 'Day 10' }), { code: 'differential-comparison-unknown' });

  const [heads, ...rows] = (await (await target.tableFile()).csv.text()).split('\n').map(line => line.split(','));
  const columns = ['comparison', 'pvals', 'pvals_adj', 'pvals_any', 'pvals_any_adj'].map(name => heads.indexOf(name));
  // One not tested has no rows, and nothing is corrected over the comparisons.
  assert.deepEqual(rows.map(row => columns.map(at => row[at])), [
    ['Salmonella over Control', '0.000001', '0.000002', '1e-7', '2e-7'], ['Salmonella over Control', '0.5', '0.5', '0.7', '0.7'],
  ]);
  assert.equal(heads.includes('pvals_adj_all'), false);
});

test('marker genes list their groups as the legend does, in the plot and in the gene sets a dot plot takes of them, not by size as they ran', async () => {
  const dataLayer = createDataLayer();
  dataLayer.state = { ...dataLayer.state, obsData: { fields: [{ key: 'cell_type', categories: CATEGORIES }] } };
  const ui = createUI(GenesPanelUI, dataLayer);
  const { stats, metadata } = markersRun();
  assert.deepEqual(stats.groups.map(({ groupName }) => groupName), ['Monocyte', 'T cell', 'NK cell'], 'it ran the largest first');
  await shown(ui, await ui._buildResult(stats, metadata, ui._requireOptions()));
  assert.deepEqual(ui._lastResult.data.matrix.groupNames, ['T cell', 'Monocyte']);
  assert.deepEqual(ui.getMarkerGeneSets().map(({ name }) => name), ['T cell', 'Monocyte']);
});

test('a result says which cells it is of in its title and its files\' names, kept by a redraw and a session, whatever the form says since', async () => {
  const dataLayer = createDataLayer();
  const pages = [{ id: 'p9', name: 'Lasso' }];
  Object.assign(dataLayer, {
    getPages: () => pages, getPageInfo: id => pages.find(page => page.id === id) ?? null,
    getPageCells: ids => ids.map(pageId => ({ pageId, pageName: pages.find(page => page.id === pageId)?.name, cellIndices: Uint32Array.of(0, 1, 2) })),
    getCellIndicesForPage: () => Uint32Array.of(0, 1, 2),
  });
  Object.assign(dataLayer.state, { pointCount: 10, categoryTransparency: new Uint8Array(10).fill(1) });
  // What a run leaves: its result, and what it was computed on.
  const titleAfter = async (ui, result, options, provenance = {}) => {
    ui._options = { ...ui._requireOptions(), ...options };
    await shown(ui, await result(ui._requireOptions()));
    Object.assign(ui._resultInputs.provenance, provenance);
    ui._showCellsOf(ui.resultCells());
    return ui._titleOf(ui._lastResult);
  };
  const markers = createUI(GenesPanelUI, dataLayer);
  const open = { digest: 'd', open: 10, of: 10, method: null, seed: null };
  const ofMarkers = options => markers._buildResult(markersRun().stats, markersRun().metadata, options);
  assert.equal(await titleAfter(markers, ofMarkers, { cells: 'all' }, { cells: open }), 'Marker genes: cell_type');
  assert.equal(await titleAfter(markers, ofMarkers, { cells: 'visible' }, { cells: open, visible: { cells: 4, digest: 'v' } }), 'Marker genes: cell_type in visible cells');
  assert.equal(await titleAfter(markers, ofMarkers, { cells: 'visible' }, { cells: open, visible: { cells: 10, digest: 'v' } }), 'Marker genes: cell_type', 'the view hid none: every open cell');
  assert.equal(await titleAfter(markers, ofMarkers, { cells: 'all:page:p9' }, { cells: open, pages: [{ name: 'Lasso', cells: 3, digest: 'l' }] }), 'Marker genes: cell_type in Lasso');
  assert.equal(await titleAfter(markers, ofMarkers, { cells: 'visible:page:p9' }, { cells: open, visible: { cells: 2, digest: 'v' }, pages: [{ name: 'Lasso', cells: 3, digest: 'l' }] }), 'Marker genes: cell_type in visible cells of Lasso');

  // A comparison's own words name them, once.
  const ui = createUI(DEAnalysisUI, dataLayer);
  const ran = options => ui._buildResult({ ...deFull(), summary: { ...deFull().summary, within: ui._scopeOf(options, ui._cellsNow(options)) } }, options);
  const category = ids => ({ within: 'category', withinField: 'cell_type', withinCategories: { mode: 'subset', ids } });
  assert.equal(await titleAfter(ui, ran, { within: 'all' }), 'Differential expression: PAGE-A vs PAGE-B');
  assert.equal(ui.describeResult(1).about.within, undefined, 'nothing is said of every open cell');
  assert.doesNotMatch(ui.describeRun(), /; on /);
  assert.equal(await titleAfter(ui, ran, { within: 'visible' }), 'Differential expression: PAGE-A vs PAGE-B', 'the view hides none: every open cell');
  Object.assign(dataLayer.state, { getFilteredCount: () => ({ shown: 4, total: 10 }), categoryTransparency: Uint8Array.from({ length: 10 }, (_, cell) => (cell < 4 ? 1 : 0)) });
  assert.equal(await titleAfter(ui, ran, { within: 'visible' }), 'Differential expression: PAGE-A vs PAGE-B, within the visible cells');
  const lasso = { cells: open, visible: { cells: 2, digest: 'v' }, pages: [{ name: 'Lasso', cells: 3, digest: 'l' }] };
  assert.equal(await titleAfter(ui, ran, { within: 'visible:page:p9' }, lasso), 'Differential expression: PAGE-A vs PAGE-B, within the visible cells of Lasso');
  assert.equal(await titleAfter(ui, ran, { within: 'all:page:p9' }, { ...lasso, visible: null }), 'Differential expression: PAGE-A vs PAGE-B, within Lasso');
  const monocytes = category(['CD14 monocyte']);
  ui._fields.set('cell_type', { codes: Uint8Array.of(0, 0, 0, 1, 1, 1, 1, 1, 1, 1), categories: ['CD14 monocyte', 'B cell'], groups: [] });
  assert.equal(await titleAfter(ui, ran, { ...monocytes, within: 'visible:category' }, { cells: open, visible: { cells: 3, digest: 'v' } }), 'Differential expression: PAGE-A vs PAGE-B, within the visible cells of CD14 monocyte of cell_type');
  assert.equal(ui.resultCells().words, 'the cells the view showed of CD14 monocyte of cell_type, 3 of 10 cells');
  assert.equal(await titleAfter(ui, ran, { ...monocytes, within: 'all:category' }), 'Differential expression: PAGE-A vs PAGE-B, within CD14 monocyte of cell_type');
  assert.equal(ui.resultCells().words, 'the cells of CD14 monocyte of cell_type');
  // The form says every cell since: a redraw and a session keep what was run.
  ui._options = { ...ui._requireOptions(), within: 'all' };
  assert.match(ui._titleOf(ui._rebuildForDisplay(ui._requireOptions())), /, within CD14 monocyte of cell_type$/);
  const target = createUI(DEAnalysisUI, dataLayer);
  await target.importResult(await throughSession(ui.exportResult()));
  assert.match(target._titleOf(target._lastResult), /, within CD14 monocyte of cell_type$/);
  assert.equal(target.resultCells().words, 'the cells of CD14 monocyte of cell_type');
  assert.equal(target.describeResult(1).about.within, 'CD14 monocyte of cell_type');
  assert.match(target.describeRun(), /; on the cells of CD14 monocyte of cell_type$/);
  // An enrichment read from it says the same cells.
  assert.match(enrichmentSourceOf('differential', target._lastResult.full, gene => deFull().results.findIndex(row => row.gene === gene)).of, /, within CD14 monocyte of cell_type$/);
  await shown(ui, ui._buildResult({ ...deFull(), summary: { ...deFull().summary, within: { field: 'cell_type', categories: [] } } }, ui._requireOptions()));
  await assert.rejects(createUI(DEAnalysisUI, dataLayer).importResult(await throughSession(ui.exportResult())), { code: 'analysis-result-invalid' });
});

test('a form says which options a run does not read: the test under replicates, categories under every cell', () => {
  const ui = createUI(DEAnalysisUI);
  const notRead = options => {
    Object.assign(ui._requireOptions(), { compare: 'pages', within: 'all', replicates: '' }, options);
    return ui.getOptionsNotRead();
  };
  const said = (keys, options) => keys.filter(key => notRead(options).includes(key));
  const keys = ['method', 'replicates', 'minCellsPerSample', 'withinField', 'withinCategories', 'pageA', 'field'];
  assert.deepEqual(said(keys, {}), ['minCellsPerSample', 'withinField', 'withinCategories', 'field']);
  assert.deepEqual(said(keys, { replicates: 'donor' }), ['method', 'withinField', 'withinCategories', 'field'], 'samples are compared with limma');
  assert.deepEqual(said(keys, { compare: 'categories', within: 'category' }), ['minCellsPerSample', 'pageA']);
  assert.deepEqual(said(keys, { compare: 'categories', within: 'visible' }), ['minCellsPerSample', 'withinField', 'withinCategories', 'pageA']);
});

test('a gene the volcano always names is named by its name in any case, and every gene the file gives that name', () => {
  const [row] = deFull().results;
  const genes = ['CD3E', 'MATR3', 'MATR3-1'];
  const dataLayer = createDataLayer({ genes });
  dataLayer.state = {
    ...everyCellShown(),
    varData: { fields: genes.map((key, gene) => ({ key, kind: 'continuous', path: `var/${gene}` })), geneNames: { source: null, filledFromIndex: 0, renamed: [['MATR3', 'MATR3-1']], ids: null } },
  };
  const ui = createUI(DEAnalysisUI, dataLayer);
  const named = labelGenes => ui._buildResult({ ...deFull(), results: genes.map(gene => ({ ...row, gene })) }, { ...ui._requireOptions(), labelGenes }).options.highlightGenes;
  assert.deepEqual(named('matr3, NOTAGENE'), ['MATR3', 'MATR3-1', 'NOTAGENE']);
  assert.deepEqual(named('MATR3-1 cd3e'), ['MATR3-1', 'CD3E']);
});

test('a restored result is current at once; its drawing, which waits for its panel to be shown, is never waited for', async () => {
  const source = createUI(DEAnalysisUI);
  await shown(source, source._buildResult(deFull(), source._requireOptions()));
  const exported = source.exportResult();

  // A panel not shown (a closed row or window, a tab in the background):
  // its plot draws only once it has a size, here never until `show()`.
  const hidden = createUI(DEAnalysisUI);
  let show;
  hidden._showResult = (result, token) => new Promise(resolve => {
    show = () => { if (hidden._isCurrentAnalysisRequest(token)) hidden.shown.push(result); resolve(); };
  });
  await hidden.importResult(await throughSession(exported));
  assert.deepStrictEqual(hidden._lastResult.full, deFull(), 'restored before anything is drawn');
  assert.equal(hidden.shown.length, 0);
  assert.notEqual(hidden.exportResult(), null, 'saved again before it is drawn, the result is kept');
  assert.equal(hidden.isLoading(), false, 'nothing of the analysis waits for the drawing');
  show();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(hidden.shown[0], hidden._lastResult, 'drawn once shown: the drawn and current result are one value');

  // Shown otherwise before that drawing could be made: the change is drawn, in its place.
  await hidden.importResult(await throughSession(exported));
  const waiting = show;
  hidden._options = { ...hidden._options, labelGenes: 'CD3E' };
  const settled = hidden._redrawForDisplay();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.notEqual(show, waiting, 'the change starts a drawing of its own');
  waiting();
  show();
  await settled;
  assert.equal(hidden.shown.length, 2, 'the drawing it replaces draws nothing');
  assert.equal(hidden.shown[1], hidden._lastResult);
  assert.deepEqual(hidden._lastResult.options.highlightGenes, ['CD3E']);

  // A drawing that fails says so and withdraws the result.
  const failing = createUI(DEAnalysisUI);
  const said = [];
  failing._notifications = noticeCards({ error: message => said.push(message) });
  let fail;
  failing._showResult = () => new Promise((_, reject) => { fail = reject; });
  await failing.importResult(await throughSession(exported));
  assert.notEqual(failing._lastResult, null);
  fail(new Error('no graphics'));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(failing._lastResult, null);
  assert.deepEqual(said, ['The restored result could not be drawn: no graphics']);
});

test('gene signature results restore deep-equal through the session and the render path', async () => {
  const source = createUI(GeneSignatureUI);
  await shown(source, await source._buildResult(signatureRaw(), source._requireOptions()));
  const exported = source.exportResult();
  assert.equal(exported.kind, 'signature');
  const target = createUI(GeneSignatureUI);
  await target.importResult(await throughSession(exported));
  assert.deepStrictEqual(target._lastResult.raw, signatureRaw());
  assert.equal(target.shown[0], target._lastResult);
  // The table an agent reads: a row a set and group, by the statistics the run took; the same once restored.
  const table = target.describeResult(5);
  assert.deepEqual(table.rows, [['T cells', 'PAGE-A', 4, 1.1875, 1.1875], ['T cells', 'PAGE-B', 3, 1, 1]]);
  assert.deepEqual(structuredClone({ ...table }), structuredClone({ ...source.describeResult(5) }));
  assert.equal(table.about.sets[0].tests.length > 0, true);
  // How many rows it has, all a run asks, reads no cell's score.
  const unread = signatureRaw();
  for (const page of unread.sets[0].pages) Object.defineProperty(page, 'scores', { get: () => assert.fail('a score was read') });
  assert.equal(target._resultTable({ raw: unread }, 1, { withheld: false }).total, 2);
  await assert.rejects(
    createUI(GeneSignatureUI, createDataLayer({ genes: ['MS4A1'] })).importResult(await throughSession(exported)),
    error => error.code === 'analysis-result-genes-missing' && error.message.includes('"CD3E"'),
  );
});

test("a gene signature's means of samples are in its session: a restore reads neither the scores nor the samples' field, and says and tests what the run did", async () => {
  const means = (values, codes, withoutSample) => ({ scores: Float64Array.from(values), samples: {
    field: 'donor', codes: Uint32Array.from(codes), names: codes.map(code => `D${code}`), cells: Uint32Array.from(codes, code => code + 1), withoutSample,
  } });
  const raw = signatureRaw();
  raw.samples = { field: 'donor', sharedDonors: null };
  const [{ sets: [set] }, held] = [raw, [means([0.5, 1.5, 2], [1, 0, 2], 1), means([1, 2.5, 3], [1, 2, 0], 0)]];
  raw.sets = [{ ...set, pages: held.map(({ scores, samples }, at) => ({
    pageId: raw.groups[at].pageId, pageName: raw.groups[at].pageName, scores, samples: { ...samples, cellIndices: raw.groups[at].cellIndices },
  })) }];
  const source = createUI(GeneSignatureUI);
  await shown(source, await source._buildResult(raw, source._requireOptions()));
  const exported = source.exportResult();
  const layer = createDataLayer();
  layer.ensureObsFieldLoaded = field => assert.fail(`${field} was read`);
  const target = createUI(GeneSignatureUI, layer);
  await target.importResult(await throughSession(exported));
  assert.deepStrictEqual(target._lastResult.raw, raw);
  assert.deepStrictEqual(target.exportResult(), exported);
  assert.deepEqual(target.describeResult(5).columns, ['gene_set', 'page', 'samples', 'cells_scored', 'mean_score', 'median_score']);
  const about = toldOf(target);
  assert.deepEqual(about, toldOf(source));
  assert.deepEqual(about.sets[0].tests.map(({ test }) => test), ['Paired t-test', 'Wilcoxon signed-rank']);
  assert.equal(about.samples, "Each value is the mean of one sample's cells (donor): 3 samples, of 1 to 3 cells each. 1 cell with no donor is in none. All 3 samples (donor) are in both groups: each is compared with itself.");

  // A mean of nobody is refused.
  const nameless = createUI(GeneSignatureUI);
  const [{ pages: [first, { samples, ...second }], ...only }] = raw.sets;
  await shown(nameless, await nameless._buildResult({ ...raw, sets: [{ ...only, pages: [first, { ...second, samples: { ...samples, names: samples.names.slice(1) } }] }] }, nameless._requireOptions()));
  await assert.rejects(target.importResult(nameless.exportResult()), { code: 'analysis-result-invalid' });
});

test('correlation results restore deep-equal through the session and the render path', async () => {
  const original = correlationResult();
  const source = createUI(CorrelationAnalysisUI);
  await shown(source, original);
  const exported = source.exportResult();
  const target = createUI(CorrelationAnalysisUI);
  await target.importResult(await throughSession(exported));
  assert.deepStrictEqual(target.shown, [original]);
  assert.deepStrictEqual(target._lastResult, original);
});

/**
 * The highlight pages a result compared, as they can be when the result is
 * captured again or put back: one with fewer cells, one with more, one
 * removed, every one removed.
 */
const PAGES_SINCE = [
  ['a page with fewer cells', new Map([['page-a', 4], ['page-b', 3]])],
  ['a page with more cells', new Map([['page-a', 5], ['page-b', 8]])],
  ['a page removed', new Map([['page-a', 5]])],
  ['every page removed', new Map()],
];

/** Every analysis whose result keeps a value a cell of each page it compared, with a result on the two pages. */
const RESULTS_ON_PAGES = [
  {
    name: 'Gene signature', UI: GeneSignatureUI,
    show: async ui => shown(ui, await ui._buildResult(signatureRaw(), ui._requireOptions())),
    pages: ui => ui._lastResult.raw.sets[0].pages.map(page => [page.pageName, page.scores.length]),
  },
  {
    name: 'Correlation', UI: CorrelationAnalysisUI,
    show: ui => shown(ui, correlationResult()),
    pages: ui => ui._lastResult.data.map(page => [page.pageName, page.xValues.length]),
  },
];

for (const { name, UI, show, pages } of RESULTS_ON_PAGES) {
  test(`${name}: a result is the pages it ran on, captured and put back whatever cells its pages hold since`, async () => {
    const dataLayer = createDataLayer();
    const source = createUI(UI, dataLayer);
    await show(source);
    const saved = source.exportResult();
    const ran = [['PAGE-A', 5], ['PAGE-B', 3]];
    assert.deepStrictEqual(pages(source), ran);
    for (const [since, now] of PAGES_SINCE) {
      // Captured again (the history does after every highlight change): the same value.
      dataLayer.setPages(now);
      assert.deepStrictEqual(source.exportResult(), saved, `captured with ${since}`);
      // Put back on a page whose highlight pages are those (an undo onto a state where a page was removed
      // or changed after the run): the result as it ran, and what is captured after it is the value restored.
      const target = createUI(UI, createDataLayer({ pages: now }));
      await target.importResult(await throughSession(saved));
      assert.deepStrictEqual(pages(target), ran, `put back with ${since}: the pages it ran on`);
      assert.deepStrictEqual(target.exportResult(), saved, `put back with ${since}: the value restored`);
      assert.equal(target.shown[0], target._lastResult);
    }
  });
}

test('a signature whose scores were removed, scored again or are not in this browser is kept unshown, said, and given back as it was', async () => {
  const source = createUI(GeneSignatureUI);
  await shown(source, await source._buildResult(signatureRaw(), source._requireOptions()));
  const saved = await throughSession(source.exportResult());
  // What it saves holds no score: the fields hold them.
  assert.ok(decodeAnalysisResult(saved.payload).sets.every(set => set.pages === undefined));
  const holds = async (reason, change) => {
    const undo = change();
    try {
      const target = createUI(GeneSignatureUI);
      await target.importResult(saved);
      assert.equal(target._lastResult, null, `${reason}: nothing is drawn`);
      assert.deepEqual(target.shown, []);
      assert.match(target._resultStale, reason === 'not computed here' ? /not computed in this browser/ : /removed or scored again/);
      assert.deepStrictEqual(target.exportResult(), saved, `${reason}: the result given back as it was`);
    } finally {
      undo();
    }
  };
  await holds('scored again', () => {
    SCORES.fields.get('T cells').result = 'r-again';
    return () => { SCORES.fields.get('T cells').result = 'r-pages'; };
  });
  await holds('removed', () => {
    const field = SCORES.fields.get('T cells');
    SCORES.fields.delete('T cells');
    return () => SCORES.fields.set('T cells', field);
  });
  await holds('not computed here', () => {
    SCORES.made.delete('r-pages');
    return () => SCORES.made.add('r-pages');
  });
  // Held while its score was scored again (a move of the history lands on the analysis first), then shown once the
  // computed data holds its score again: as restored, and giving back the same value.
  const field = SCORES.fields.get('T cells');
  field.result = 'r-again';
  const target = createUI(GeneSignatureUI);
  await target.importResult(saved);
  assert.equal(target._lastResult, null);
  field.result = 'r-pages';
  SCORES.changed();
  await target.whenSettled();
  assert.deepStrictEqual(target._lastResult.raw, signatureRaw());
  assert.deepStrictEqual(target.exportResult(), saved);
  // A payload is not trusted: a group whose cells are not ascending is refused, naming it.
  const wrong = signatureRaw();
  wrong.groups[1].cellIndices = Uint32Array.of(7, 5, 6);
  const refused = createUI(GeneSignatureUI);
  await shown(refused, await refused._buildResult(wrong, refused._requireOptions()));
  await assert.rejects(
    createUI(GeneSignatureUI).importResult(await throughSession(refused.exportResult())),
    { code: 'analysis-result-invalid' },
  );
});

/** What a signature run grouped by a field keeps: each category's cells, scored. */
function signatureByField() {
  return {
    ...signatureRaw(),
    groupBy: 'cell_type',
    groups: [
      { pageId: 'category:T cell', pageName: 'T cell', cellIndices: Uint32Array.of(0, 2, 4) },
      { pageId: 'category:Monocyte', pageName: 'Monocyte', cellIndices: Uint32Array.of(1, 3) },
    ],
    reference: 'category:T cell',
    sets: [{
      name: 'T cells',
      field: 'T cells by type',
      result: 'r-types',
      genes: ['CD3E', 'NKG7'],
      controlGenes: [],
      constantGenes: [],
      unmatched: [],
      statistics: [statisticsOf(3, 1.5833), statisticsOf(2, 1)],
      pages: [
        { pageId: 'category:T cell', pageName: 'T cell', scores: Float32Array.of(0.5, 1.25, 3), cellIndices: Uint32Array.of(0, 2, 4) },
        { pageId: 'category:Monocyte', pageName: 'Monocyte', scores: Float32Array.of(2, 0), cellIndices: Uint32Array.of(1, 3) },
      ],
    }],
  };
}

/** What a dot plot run keeps: two genes and a numeric field over three groups of `cell_type`, each split by `sex` (no B cell is male). */
function dotplotResult() {
  const groups = ['T cell', 'B cell', 'Monocyte'];
  const rows = [[0, 0], [0, 1], [1, 0], [2, 0], [2, 1]];
  const cells = rows.length * 3;
  return {
    type: 'dotplot',
    plotType: 'dotplot',
    title: 'Dot plot',
    subtitle: '2 genes by cell_type',
    options: {},
    data: { genes: ['CD3E', 'LYZ'], groups },
    summary: {
      groupBy: 'cell_type', blocks: [blockOf(['CD3E', 'LYZ'], { matrixLabel: 'Mapped (X)', counts: false })],
      bins: 2, range: Float64Array.of(0, 4, 0, 6, 20, 60), histogram: new Uint32Array(cells * 2), cells: 'all', cutoff: 0,
      genes: ['CD3E', 'LYZ'], geneSets: [], groups, split: { field: 'sex', categories: ['F', 'M'], rows, unread: [] }, sizes: [6, 5, 7, 4, 8],
      sum: Float64Array.from({ length: cells }, (_, i) => i * 1.5), expressing: Uint32Array.from({ length: cells }, (_, i) => i),
      sumExpressing: Float64Array.from({ length: cells }, (_, i) => i * 1.5), measured: Uint32Array.from({ length: cells }, () => 12),
      unmatched: [], unreadGroups: [], fields: ['age'], fieldMatrix: null, shared: [{ requested: 'CD3E', genes: ['CD3E', 'CD3E-1'], entries: [7, null] }],
      grouping: { field: 'cell_type', columns: [{ key: 'cell_type', modality: null }], categories: ['B cell', 'Monocyte', 'T cell'] },
      groupCategories: [2, 0, 1],
    },
    dendrogram: null,
  };
}

/** What a composition run keeps: three cell types of `cell_type` counted in one unit. */
function compositionResult() {
  const composition = {
    fields: { cellTypes: 'cell_type', samples: '', condition: '' },
    asked: [],
    cells: 'all',
    types: ['T cell', 'B cell', 'Monocyte'],
    typeColors: ['#00aa00', '#0000aa', '#aa0000'],
    samples: null,
    units: [{ sample: '', condition: '', label: 'All cells' }],
    conditions: [],
    conditionColors: [],
    reference: null,
    counts: Uint32Array.of(11, 7, 12),
    conditionOfUnit: Int32Array.of(0),
    number: null,
    splitSamples: [],
    totalCells: 30,
    method: 'auto',
    correction: 'bh',
    samplesInBoth: null,
    without: [],
    moved: [],
    sharedDonors: null,
    test: null,
  };
  return { type: 'composition', plotType: 'composition-bars', title: 'Composition', subtitle: 'cell_type', options: {}, data: { bars: [], strips: null }, composition };
}

/** Clones of 12 cells in each of 2 samples, by the 3 cell types. */
function clonesResult() {
  const cell = Array.from({ length: 24 }, (_, at) => at);
  const input = { cloneOf: cell.map(at => (at % 12) >> 1), cloneCount: 6, sampleOf: cell.map(at => Number(at >= 12)), sampleCount: 2, groupOf: cell.map(at => at % 3), groupCount: 3, scope: null, expandedFrom: 2 };
  const { designs, differs, ...run } = runClones({ ...input, conditionOf: null, conditionCount: 0, minCells: 2 });
  const largest = largestClones(input);
  const full = {
    fields: { clones: 'clone', groups: 'cell_type', samples: 'sample', condition: '' }, asked: [], cells: 'all', expandedFrom: 2, minCells: 2, correction: 'bh',
    groups: ['T cell', 'B cell', 'Monocyte'], samples: ['s1', 's2'], conditions: [], reference: null, colors: ['rgb(0,0,0)'],
    cellsCounted: 24, cellsOfClone: 24, note: null, clones: 6, numberedPerRun: false, run, designs: [null, null, null], refusals: [null, null, null],
    largest: { ...largest, names: Array.from(largest.clone, clone => `clone ${clone}`) }, receptors: [], sharedDonors: null,
  };
  return { type: 'clones', plotType: 'clones-plot', title: 'Clones', subtitle: 'cell_type', options: { view: 'same' }, data: null, full };
}

/** Every analysis whose result is grouped or colored by a field, with a result on `cell_type` and the names it gives its groups. */
const RESULTS_ON_A_FIELD = [
  {
    name: 'Marker genes', UI: GenesPanelUI,
    show: async ui => shown(ui, await ui._buildResult(markersRun().stats, markersRun().metadata, ui._requireOptions())),
    groups: ui => ui._lastResult.stats.groups.map(group => group.groupName),
    ran: '2 groups of "cell_type" with 23 cells, each against the rest; Wilcoxon rank-sum, cells as observations (Exact), Benjamini-Hochberg over 5 genes; Mapped (X): values as stored; change: the log2 ratio of the means',
    named: ['Monocyte', 'T cell', 'NK cell'],
  },
  {
    name: 'Gene signature', UI: GeneSignatureUI,
    show: async ui => shown(ui, await ui._buildResult(signatureByField(), ui._requireOptions())),
    groups: ui => ui._lastResult.raw.sets[0].pages.map(group => group.pageName),
    ran: '"T cells" (2 genes) over the groups of "cell_type"; mean',
    named: ['T cell', 'Monocyte'],
  },
  {
    name: 'Correlation', UI: CorrelationAnalysisUI,
    show: ui => shown(ui, correlationResult()),
    groups: ui => [...new Set(ui._lastResult.data.flatMap(page => page.colorValues))],
    ran: '"CD3E · log1p(norm.)" against "age", Pearson correlation, in "PAGE-A", "PAGE-B"',
    named: ['T cell', 'B cell', null],
  },
  {
    name: 'Dot plot', UI: DotplotUI,
    show: ui => shown(ui, dotplotResult()),
    groups: ui => ui._lastResult.summary.groups,
    ran: '2 genes and 1 field over 3 groups of "cell_type", split by "sex"; Mapped (X): values as stored',
    named: ['T cell', 'B cell', 'Monocyte'],
  },
  {
    name: 'Composition', UI: CompositionUI,
    show: ui => shown(ui, compositionResult()),
    groups: ui => ui._lastResult.composition.types,
    ran: '3 types of "cell_type" among 30 cells, counted in 1 bar; no test',
    named: ['T cell', 'B cell', 'Monocyte'],
  },
  {
    name: 'Clones', UI: ClonesUI,
    show: ui => shown(ui, clonesResult()),
    groups: ui => ui._lastResult.full.groups,
    ran: 'clones of "clone", 24 cells, in each "cell_type", samples of "sample" with 2 cells or more; the chance that two cells are of one clone (Simpson 1949, unbiased) and the share of cells in clones of 2 cells or more expected at 12 cells a sample (Hurlbert 1971); sharing between groups by Morisita\'s index (1959)',
    named: ['T cell', 'B cell', 'Monocyte'],
  },
  {
    name: 'Samples', UI: SamplesUI,
    show: async ui => shown(ui, ui._buildResult(await samplesOf(study()))),
    groups: ui => ui._lastResult.full.types,
    ran: '12 samples of donor, 3 fields of theirs; within each of 2 categories of "cell_type", and by their shares; Mapped (X), 500 most variable genes',
    named: ['T cell', 'B cell'],
  },
];

/** What `analysis.result` says it tells of how a result was computed. */
const ABOUT = analysisActions.find(action => action.type === 'analysis.result').result.properties.about;
/** What an agent is told of a shown result, held to that. */
function toldOf(ui) {
  const { about = null } = ui.describeResult(5);
  assert.equal(schemaProblem(ABOUT, about, 'about'), null);
  return about;
}

test('an agent reads a gene\'s fold change beside its log2, and a difference of values as one', async () => {
  const de = createUI(DEAnalysisUI);
  const full = deFull();
  const { stats, metadata } = markersRun();
  const markers = createUI(GenesPanelUI);
  markers._show = 'list';
  /** Both shown with their change of `mode`. */
  const showing = async mode => {
    const foldChange = { mode, base: null, by: 'run' };
    await shown(de, de._buildResult({ ...full, summary: { ...full.summary, foldChange } }, de._requireOptions()));
    await shown(markers, await markers._buildResult({ ...stats, foldChange }, { ...metadata, foldChange }, markers._requireOptions()));
    return [de, markers];
  };
  for (const ui of await showing('log1p')) {
    const { columns, rows } = ui.describeResult(5);
    const [log2, fold] = ['log2_fold_change', 'fold_change'].map(name => columns.indexOf(name));
    assert.ok(rows.length > 0 && fold === log2 + 1);
    assert.deepEqual(rows.map(row => row[fold]), rows.map(row => Number((2 ** row[log2]).toPrecision(3))));
  }
  // A ratio of the means of the values as stored may be no fold change: it is told by its own name, alone.
  for (const ui of await showing('stored')) assert.deepEqual(ui.describeResult(5).columns.filter(name => /fold|ratio/.test(name)), ['log2_ratio_of_means']);
  // Tested on values that are no counts, what changes with a number is a difference: 2 to its power says nothing.
  await showing('difference');
  const { columns, rows } = de.describeResult(5);
  assert.deepEqual(columns.filter(name => /fold|difference/.test(name)), ['difference']);
  assert.equal(new Set(rows.map(row => row.length)).size, 1);
  assert.equal(rows[0].length, columns.length);
});

test('a test of cells whose groups are of different donors says so to an agent, by the donors saved with it', async () => {
  const de = createUI(DEAnalysisUI);
  await shown(de, de._buildResult(deFull(), de._requireOptions()));
  const ofDonors = ui => (toldOf(ui).cautions ?? []).find(caution => caution.startsWith('Cells as replicates: ')) ?? null;
  assert.match(ofDonors(de), /: The cells of PAGE-A are of 2 donors, those of PAGE-B of 2 \(donor_id\), none of them in both\./);
  const signature = createUI(GeneSignatureUI);
  await shown(signature, await signature._buildResult(signatureRaw(), signature._requireOptions()));
  assert.match(ofDonors(signature), /of 2 donors, those of PAGE-B of 2 \(donor_id\), 1 of them in both\./);

  // Marker genes: only where no donor is in two groups, as cell types share theirs.
  const cautions = async inSeveral => {
    const { stats, metadata } = markersRun();
    const ui = createUI(GenesPanelUI);
    ui._show = 'list';
    await shown(ui, await ui._buildResult(stats, { ...metadata, donors: { field: 'donor_id', of: 'donor', donors: 6, inGroup: [2, 2, 2], inSeveral } }, ui._requireOptions()));
    return ofDonors(ui);
  };
  assert.match(await cautions(0), /: The cells are of 6 donors \(donor_id\), none of them in two groups or more\./);
  assert.equal(await cautions(4), null);
});

test('the head of a result is about a page in all, some rows of every group, and no more than a group has', () => {
  /** The rows of each group of a table whose groups have so many. */
  const headed = (...groups) => {
    const { rows } = headOf(top => ({ rows: groups.flatMap((many, group) => Array(Math.min(many, top)).fill(group)) }));
    return groups.map((_, group) => rows.filter(of => of === group).length);
  };
  assert.deepEqual(headed(7), [7]);
  assert.deepEqual(headed(9000), [40]);
  assert.deepEqual(headed(9000, 9000), [20, 20]);
  assert.deepEqual(headed(10, 10, 3), [10, 10, 3], 'all of a small one');
  // As marker genes of many clusters, ten of each.
  assert.deepEqual(headed(...Array(20).fill(10)), Array(20).fill(5));
  assert.deepEqual(headed(...Array(20).fill(9000)), Array(20).fill(5));
  assert.deepEqual(headed(), []);
});

/** An analysis's page without a page: its line takes note of what it is given. */
function withLine(ui) {
  const given = { said: null };
  ui._resultLine = { line: { dataset: {} }, set: said => { given.said = said; } };
  return given;
}
/** Marker genes of `markersRun`, `more` in its metadata. */
const showMarkers = more => async () => {
  const ui = createUI(GenesPanelUI);
  ui._show = 'list';
  const { stats, metadata } = markersRun();
  await shown(ui, await ui._buildResult(stats, { ...metadata, ...more }, ui._requireOptions()));
  return ui;
};
/** Differential expression of `full`, its summary with `more`. */
const showDifferential = (full, more) => async () => {
  const ui = createUI(DEAnalysisUI);
  const run = full();
  await shown(ui, ui._buildResult({ ...run, summary: { ...run.summary, ...more } }, ui._requireOptions()));
  return ui;
};
const showResult = (UI, resultOf) => async () => {
  const ui = createUI(UI);
  await shown(ui, await resultOf(ui));
  return ui;
};
/** An analysis that shows a computed result, on a run of the method that makes it. */
const showComputed = (UI, modeId, [type, params]) => async t => {
  const page = await openResultPage(t, { UI, modeId });
  await page.act(type, params);
  await page.settled();
  return page.ui;
};
/** Two runs of differential expression, each within one cell type, against each other. */
const showCompared = (...types) => async () => {
  const history = historyOfResults();
  const { results, summary } = deFull();
  const sides = { compare: 'categories', field: 'label', categoriesA: { mode: 'subset', ids: ['stim'] }, categoriesB: { mode: 'subset', ids: ['ctrl'] }, within: 'category', withinField: 'cell_type' };
  for (const type of types) {
    history.add('differential', { results, summary: { ...summary, lowN: [], donors: null, foldChange: { mode: 'log1p', base: null, by: 'record' }, within: { visible: false, field: 'cell_type', categories: [type] } }, metadata: {} },
      { ...sides, withinCategories: { mode: 'subset', ids: [type] } });
  }
  const ui = createUI(CompareResultsUI);
  ui.comparisonModule.history = () => history;
  ui._isCurrentAnalysisRequest = () => true;
  await shown(ui, await ui._runAnalysisImpl(ui._requireOptions(), 1, { step() {}, items() {} }, { inputs: { results: ui._read(ui._requireOptions()) } }));
  return ui;
};
/** Enrichment of `enrichmentRaw`, its columns with the counts a run leaves in them. */
const showEnrichment = change => showResult(EnrichmentUI, ui => {
  const raw = enrichmentRaw();
  return ui._resultOf(change({ ...raw, columns: raw.columns.map(column => ({ ...column, genes: 6, list: 2 })) }));
});
const dotplotOf = summary => {
  const result = dotplotResult();
  return { ...result, summary: { ...result.summary, ...summary } };
};
const fieldRun = name => FIELD_RUNS.find(([method]) => method === name)[1]({ types: 'types' });
const fewSamples = () => {
  const { composition, ...result } = compositionResult();
  return { ...result, composition: { ...composition, conditions: ['Liver', 'Spleen'], samples: null, units: [{ sample: '', condition: 'Liver', label: 'Liver' }, { sample: '', condition: 'Spleen', label: 'Spleen' }], counts: Uint32Array.of(11, 5, 7, 6, 12, 9), conditionOfUnit: Int32Array.of(0, 1) } };
};

/**
 * Of every analysis an agent reads a result of: one whose numbers stand as
 * they are (`plain`; none where the page warns of every one) and those the
 * page warns of, each with the labels it warns by.
 */
const WARNED = {
  markers: {
    plain: showMarkers({ skippedGroups: [] }),
    warned: [
      [['Not tested'], showMarkers({})],
      [['Not read', 'Few cells'], showMarkers({ skippedGroups: [], unreadGroups: [{ name: 'Mast', cells: 90 }], geneSample: { cells: 40 }, lowNGroups: [{ name: 'T cell', cells: 8 }] })],
      [['Cells as replicates'], showMarkers({ skippedGroups: [], donors: { field: 'donor_id', of: 'donor', donors: 6, inGroup: [2, 2, 2], inSeveral: 0 } })],
    ],
  },
  differential: {
    plain: showDifferential(deFull, { lowN: [], donors: null, foldChange: { mode: 'log1p', base: null, by: 'record' } }),
    warned: [[['Low n', 'Cells as replicates', 'Fold change'], showDifferential(deFull, {})]],
  },
  enrichment: {
    plain: showEnrichment(raw => ({ ...raw, source: { ...raw.source, cells: false } })),
    warned: [
      [['Evidence'], showEnrichment(raw => raw)],
      [['Genes found', 'Evidence'], showEnrichment(raw => ({ ...raw, library: { ...raw.library, record: { ...raw.library.record, genes: 60 } } }))],
    ],
  },
  dotplot: {
    plain: showResult(DotplotUI, () => dotplotOf({ shared: [] })),
    warned: [
      [['Not read', '1 not found'], showResult(DotplotUI, () => dotplotOf({ shared: [], unmatched: ['NOPE'], unreadGroups: ['Mast'], geneSample: { cells: 40 } }))],
      [['1 shared name'], showResult(DotplotUI, dotplotResult)],
    ],
  },
  signature: {
    plain: showResult(GeneSignatureUI, ui => ui._buildResult({ ...signatureRaw(), donors: null, unscored: [], shared: [], sets: signatureRaw().sets.map(set => ({ ...set, unmatched: [] })) }, ui._requireOptions())),
    warned: [[['2 not found', '1 shared name'], showResult(GeneSignatureUI, ui => ui._buildResult(signatureRaw(), ui._requireOptions()))]],
  },
  samples: {
    plain: showResult(SamplesUI, async ui => ui._buildResult(await samplesOf(study()))),
    warned: [[['Not read'], showResult(SamplesUI, async ui => ui._buildResult(await samplesOf(study(), { read: 8 * 40 })))]],
  },
  composition: {
    plain: showResult(CompositionUI, compositionResult),
    warned: [[['Cells as replicates'], showResult(CompositionUI, fewSamples)]],
  },
  correlation: { plain: showResult(CorrelationAnalysisUI, correlationResult), warned: [] },
  communication: { plain: null, warned: [[['It says'], showComputed(CommunicationUI, 'communication', ['compute.liana', { groupby: 'types', resource: INTERACTION_LIST, n_perms: 40 }])]] },
  clones: {
    plain: showResult(ClonesUI, clonesResult),
    warned: [[['Clone names'], showResult(ClonesUI, () => { const { full, ...result } = clonesResult(); return { ...result, full: { ...full, numberedPerRun: true } }; })]],
  },
  compare: { plain: showCompared('CD14', 'CD4'), warned: [[['Cells'], showCompared('CD14', 'CD14')]] },
  'genome-heatmap': { plain: null, warned: [[['It says'], showComputed(GenomeHeatmapUI, 'genomeHeatmap', ['compute.copy-number', { ...fieldRun('copy-number'), groupby: 'types' }])]] },
};
/** What any result may be warned of, whichever analysis it is of, and what the page is then told. */
const WARNED_ALIKE = [
  ['Open cells', ui => ui._showCellChoice({ isSubset: true, n: 50, nOriginal: 8000, choice: { spec: { method: 'blocks', blockSize: 256 } } })],
  ['Genes read for', ui => ui._showCellChoice({ isSubset: false }, { cells: 40, of: 8000 })],
  ['So far', ui => ui._showCellsUsed({ m: 100, n: 8000 }, 8000, 'stopped')],
  ['Parts missing', ui => {
    ui._resultInputs = { ...ui._resultInputs, provenance: { ...ui._resultInputs?.provenance, code: resultCode('markers', ['parts-missing:X']) } };
    ui._showPartsMissing(ui._lacksParts());
  }],
];

test('of every analysis, an agent is told each caution the page has of a result, in its words, and none of a result that has none', async t => {
  const read = analysisActions.find(action => action.type === 'analysis.result');
  assert.deepEqual(Object.keys(WARNED).sort(), [...read.params.properties.analysis.enum].sort(), 'an analysis an agent reads the result of has results here that the page warns of');
  /** The page's cautions of what `ui` shows, held to be among those the agent reads. */
  const both = async (ui, line, name) => {
    ui._showResultSummary(ui._resultSay(ui.getLastResult()));
    const page = (line.said?.facts ?? []).filter(({ tone }) => tone !== undefined && tone !== null);
    if (page.some(({ tone }) => tone !== 'info')) assert.notEqual(line.said.tone, 'muted', `${name}: the line shows that there is something to weigh`);
    const { about } = ui.describeResult(null);
    assert.equal(schemaProblem(ABOUT, about, 'about'), null, name);
    const told = about?.cautions ?? [];
    for (const { label, value } of page) assert.ok(told.includes(`${label}: ${value}`), `${name}: the page warns "${label}: ${value}", an agent is told ${JSON.stringify(told)}`);
    return { page: page.map(({ label }) => label), told };
  };
  for (const [name, { plain, warned }] of Object.entries(WARNED)) {
    if (plain !== null) {
      const ui = await plain(t);
      assert.deepEqual(await both(ui, withLine(ui), name), { page: [], told: [] }, name);
    }
    for (const [labels, show] of warned) {
      const ui = await show(t);
      const { page, told } = await both(ui, withLine(ui), name);
      assert.deepEqual(page, labels, name);
      assert.ok(told.length > 0, name);
    }
    for (const [label, tell] of WARNED_ALIKE) {
      const ui = await (plain ?? warned[0][1])(t);
      const line = withLine(ui);
      tell(ui);
      const { page } = await both(ui, line, name);
      assert.ok(page.includes(label), `${name}: ${label}, of ${page}`);
    }
  }
});

test('the change says what it is made of and why: a ratio of means as stored, or a fold change after undoing a log1p the file records, the values show or nothing says', async () => {
  const shownAs = {
    markers: async more => {
      const { stats, metadata } = markersRun();
      const ui = createUI(GenesPanelUI);
      ui._show = 'list';
      await shown(ui, await ui._buildResult(stats, { ...metadata, ...more }, ui._requireOptions()));
      return { ...ui.describeResult(5), named: ui.describeNamed(['LYZ']).columns };
    },
    differential: async more => {
      const ui = createUI(DEAnalysisUI);
      const full = deFull();
      await shown(ui, ui._buildResult({ ...full, summary: { ...full.summary, ...more } }, ui._requireOptions()));
      return { ...ui.describeResult(5), named: ui.describeNamed(['LYZ']).columns };
    },
  };
  const logged = { normalize: true, log1p: true, totals: "obs['total_counts']", field: 'total_counts', target: { rule: 'fixed', sum: 10_000, cells: null } };
  for (const [name, told] of Object.entries(shownAs)) {
    const said = ({ about }) => (about.cautions ?? []).filter(caution => /log2 ratio|logged/.test(caution));
    const run = (mode, by, more = {}) => told({ foldChange: { mode, base: null, by }, counts: false, values: null, ...more });
    // Below 0 and nothing recorded: not taken for logged ones, and said why.
    const stored = await run('stored', 'negative');
    for (const columns of [stored.columns, stored.named]) assert.ok(columns.includes('log2_ratio_of_means') && !columns.includes('log2_fold_change'), name);
    assert.match(said(stored)[0], /values as stored: some are below 0.*\. If they are logged, .* set Values to log1p in Session › Data mapping/, name);
    assert.match(stored.about.fold_change, /no log1p undone: some are below 0/, name);
    // Values that are not logged, as they show or as a person says, are what they are called: nothing to do.
    for (const by of ['values', 'set']) {
      const known = await run('stored', by);
      assert.ok(known.columns.includes('log2_ratio_of_means'), name);
      assert.deepEqual(said(known), [], `${name}, ${by}`);
    }
    // Taken for logged ones, for want of a word: a fold change, with what to do if they are not.
    const assumed = await run('log1p', 'assumed');
    assert.ok(assumed.columns.includes('log2_fold_change'), name);
    assert.match(said(assumed)[0], /does not say whether the values tested are logged.*as scanpy takes them.*If you know which it is, set Values to log1p or As stored in Session › Data mapping/, name);
    assert.match(assumed.about.fold_change, /undoing log1p \(base e, assumed, as scanpy does: the file does not say\)/, name);
    for (const [by, why] of [['record', 'recorded in the file'], ['values', 'shown by the values'], ['set', 'set in Data mapping']]) {
      const known = await run('log1p', by);
      assert.deepEqual(said(known), [], `${name}, ${by}`);
      assert.ok(known.about.fold_change.includes(`(base e, ${why})`), `${name}: ${known.about.fold_change}`);
    }
    // Counts are logged by the analysis itself: no mapping is to be changed.
    const counts = await run('stored', 'chosen', { counts: true, values: logged });
    assert.ok(counts.columns.includes('log2_ratio_of_means'), name);
    assert.match(said(counts)[0], /log1p values tested, which is no fold change: run again with Fold change from on Automatic/, name);
    const undone = await run('log1p', 'run', { counts: true, values: logged });
    for (const columns of [undone.columns, undone.named]) assert.ok(columns.includes('log2_fold_change'), name);
    assert.deepEqual(said(undone), [], name);
  }
});

/** The rows of genes named to a result, each a record of what is told of it. */
async function rowsOfNamed(ui, asked) {
  const { names, ...rest } = await ui.placeNames(asked);
  const { columns, rows, total, about } = ui.describeNamed(names);
  assert.equal(schemaProblem(ABOUT, about, 'about'), null);
  assert.equal(total, rows.length);
  return { rows: rows.map(row => Object.fromEntries(row.map((value, at) => [columns[at], value]))), about, ...rest };
}

test('named genes are read in every category at once, whichever is opened: one with no test there says why', async () => {
  const de = createUI(DEAnalysisUI);
  assert.equal(de.describeNamed(['CD3E']), null, 'no result yet');
  await shown(de, de._buildResult(deInEach(), de._requireOptions()));
  const { rows, about, unmatched } = await rowsOfNamed(de, ['lyz', 'NKG7', 'NOSUCH']);
  assert.deepEqual(unmatched, ['NOSUCH']);
  assert.deepEqual(rows.map(({ gene, category, log2_ratio_of_means: change, p, p_adjusted: adjusted, percent_a: a, not_tested_because: why }) => [gene, category, change, p, adjusted, a, why]), [
    ['LYZ', 'T cell', 2, 1e-6, 2e-6, 80, null],
    ['LYZ', 'NK cell', null, null, null, null, 'Left out by the expression filter (edgeR filterByExpr)'],
    ['NKG7', 'T cell', null, null, null, null, 'Not expressed in any sample compared'],
    ['NKG7', 'NK cell', null, null, null, null, 'Not expressed in any sample compared'],
  ]);
  // Over the three tests of both categories: 1e-6 × 3.
  assert.equal(rows[0].p_adjusted_over_categories, 3e-6);
  assert.equal('auroc' in rows[0], false, 'a test of samples has none');
  assert.deepEqual(about.nothing_tested_in.map(({ name }) => name), ['B cell']);
  assert.match(about.nothing_tested_in[0].because, /samples/);
  const named = de.describeNamed(['LYZ']);
  de._opened = 'NK cell';
  assert.deepEqual(de.describeNamed(['LYZ']).rows, named.rows);

  const one = createUI(DEAnalysisUI);
  await shown(one, one._buildResult(deFull(), one._requireOptions()));
  const told = await rowsOfNamed(one, ['NKG7', 'CD3E', 'LYZ']);
  assert.deepEqual(told.rows.map(({ gene, log2_ratio_of_means: change, p_adjusted: adjusted, auroc, not_tested_because: why }) => [gene, change, adjusted, auroc, why]), [
    ['NKG7', null, null, null, 'Too few measured cells (A: 1, B: 0)'],
    ['CD3E', 3.1, 6e-12, 0.95, null],
    ['LYZ', null, null, null, 'Not among the genes this run was asked for'],
  ]);
  assert.equal('category' in told.rows[0], false);
  assert.equal(told.about.nothing_tested_in, undefined);
});

test('named genes are read in every group of the marker genes, whatever the filters show', async () => {
  const { stats, metadata } = markersRun();
  const ui = createUI(GenesPanelUI);
  ui._show = 'list';
  await shown(ui, await ui._buildResult(stats, metadata, { ...ui._requireOptions(), maxAdjP: 1e-9 }));
  assert.equal(ui.describeResult(5).rows.length, 0, 'the filters show none');
  const { rows, about } = await rowsOfNamed(ui, ['LYZ']);
  assert.deepEqual(rows.map(row => [row.gene, row.group, row.log2_ratio_of_means, row.score, row.p, row.not_tested_because]), [['LYZ', 'Monocyte', 0.5, 2, 4e-3, null], ['LYZ', 'T cell', 0.5, 1, 4e-3, null]]);
  assert.deepEqual(about.nothing_tested_in, [{ name: 'NK cell', because: 'Too few cells (4)' }]);
});

for (const { name, UI, show, groups, ran, named } of RESULTS_ON_A_FIELD) {
  test(`${name}: a result is the groups it ran on, captured and put back whatever the column under its key holds since`, async () => {
    const dataLayer = createDataLayer();
    const source = createUI(UI, dataLayer);
    // The marker genes are shown as their list (a heatmap's own code needs a page).
    if (UI === GenesPanelUI) source._show = 'list';
    await show(source);
    const saved = source.exportResult();
    assert.deepStrictEqual(groups(source), named);
    assert.equal(source.describeRun(), ran, 'what its step says it ran on and by what');
    toldOf(source);
    for (const [since, column] of COLUMN_SINCE) {
      // Captured again (the history does after every change of the fields): the same value, and the column is not read.
      dataLayer.column = column;
      assert.deepStrictEqual(source.exportResult(), saved, `captured with the column ${since}`);
      // Put back on a page whose column is that one (an undo, a saved session): the result as it ran, and what
      // is captured after it is the value restored.
      const target = createUI(UI, createDataLayer({ column }));
      if (UI === GenesPanelUI) target._show = 'list';
      await target.importResult(await throughSession(saved));
      assert.deepStrictEqual(groups(target), named, `put back with the column ${since}: the groups it ran on`);
      assert.deepStrictEqual(target.exportResult(), saved, `put back with the column ${since}: the value restored`);
      assert.equal(target.describeRun(), ran);
      assert.equal(target.shown[0], target._lastResult);
    }
  });
}

test('marker results identify their groups by category, in the page as in a session: no code of the column', async () => {
  const { stats, metadata } = markersRun();
  const source = createUI(GenesPanelUI);
  source._show = 'list';
  await shown(source, await source._buildResult(stats, metadata, source._requireOptions()));
  // The group chosen in the expanded view is saved with the settings: by its category too.
  source.setView({ group: 'T cell' });
  assert.equal(source.exportSettings().view.selectedGroupId, 'category:"T cell"');
  const exported = source.exportResult();
  const groupsSaved = decodeAnalysisResult(exported.payload).stats.groups;
  assert.deepStrictEqual(groupsSaved.map(group => group.groupId), ['category:"Monocyte"', 'category:"T cell"', 'category:"NK cell"']);
  assert.deepStrictEqual(groupsSaved, stats.groups, 'the groups are saved as the run named them');

  const target = createUI(GenesPanelUI);
  target._importViewState(source._exportViewState());
  await target.importResult(await throughSession(exported));
  assert.deepStrictEqual(target._lastResult.stats.scoresByGroup, stats.scoresByGroup);
  assert.equal(target.getView().group, 'T cell', 'the group chosen is the one saved');

  // A payload is not trusted: groups that cannot be told apart are refused, and so is a gene the dataset lacks.
  const twice = { ...exported, payload: encodeAnalysisResult({ stats: { ...stats, groups: [stats.groups[0], stats.groups[0]] }, metadata }) };
  await assert.rejects(createUI(GenesPanelUI).importResult(twice), { code: 'analysis-result-invalid' });
  await assert.rejects(
    createUI(GenesPanelUI, createDataLayer({ genes: ['CD3E'] })).importResult(await throughSession(exported)),
    { code: 'analysis-result-genes-missing', message: /"MS4A1", "NKG7", "LYZ", "GNLY"/ },
  );
});

test('Quick and Detailed recompute from settings and hold no session result', async () => {
  const ui = new DetailedAnalysisUI({ comparisonModule: {}, dataLayer: createDataLayer(), multiVariableAnalysis: {} });
  assert.equal(ui.exportResult(), null);
  await ui.importResult(null);
  await assert.rejects(ui.importResult({ kind: 'detailed' }), { code: 'analysis-result-not-null' });
});

function createModeRow(mode, open) {
  const header = {
    expanded: open ? 'true' : 'false',
    getAttribute: () => header.expanded,
    setAttribute: (_name, value) => { header.expanded = value; },
  };
  const content = { hidden: !open, children: [], replaceChildren(...children) { content.children = children; } };
  return {
    dataset: { mode },
    header,
    content,
    querySelector(selector) {
      return selector.includes('disclosure-header') ? header : content;
    },
  };
}

/**
 * The docked panel over three analyses and, with `otherRows`, rows that are
 * not analyses (drawn by a renderer, `registerRowRenderer`).
 */
function createPanel({ openMode = null, otherRows = [] } = {}) {
  const ids = ['simple', 'differential', 'signature'];
  const rows = [...ids, ...otherRows].map(id => createModeRow(id, id === openMode));
  const uis = new Map();
  const calls = [];
  for (const id of ids) {
    uis.set(id, {
      settings: { marker: `${id}-default` },
      result: null,
      isAsOpened() { return this.settings.marker === `${id}-default`; },
      openedWith: () => null,
      markOpened() {},
      exportSettings() { return structuredClone(this.settings); },
      exportResult() { return this.result; },
      importSettings(settings) {
        if (settings.marker === 'bad') throw new TypeError(`${id} settings refused`);
        calls.push(`${id}:settings`);
        this.settings = settings;
      },
      async importResult(result) {
        calls.push(`${id}:result`);
        this.result = result;
      },
    });
  }
  const initialized = new Set(['simple']);
  const module = Object.create(ComparisonModule.prototype);
  module._analysisMode = 'simple';
  module.dataLayer = { getPages: () => [{ id: 'page_1' }, { id: 'page_2' }], getCellCountForPageId: () => 3 };
  module._rows = new Map([
    ...ids.map(id => [id, { id, kind: 'analysis' }]),
    ...otherRows.map(id => [id, { id, kind: 'family' }]),
  ]);
  module._rowRenderers = new Map();
  module._rowCounts = new Map();
  module._modeToggleContainer = {
    querySelectorAll: () => rows,
    querySelector: selector => (selector.startsWith('#analysis-panel-')
      ? rows.find(row => selector === `#analysis-panel-${row.dataset.mode}`)?.content ?? null
      : rows.find(row => selector.includes(`"${row.dataset.mode}"`)) ?? null),
  };
  module._uiManager = {
    getAllTypes: () => ids.map(id => ({ id })),
    getTypeInfo: id => (ids.includes(id) ? { id } : null),
    isInitialized: id => initialized.has(id),
    getUI(id) {
      initialized.add(id);
      return uis.get(id);
    },
    switchToMode(id) { calls.push(`switch:${id}`); },
    isUntouched: id => !initialized.has(id) || (uis.get(id).isAsOpened() && uis.get(id).exportResult() === null),
    async resetMode(id) {
      calls.push(`reset:${id}`);
      initialized.delete(id);
      uis.get(id).settings = { marker: `${id}-default` };
      uis.get(id).result = null;
    },
    followPages() { calls.push('follow'); },
    onVisibilityChanged() {},
    clearActiveMode() { calls.push('clear'); },
  };
  return { module, rows, uis, calls, initialized };
}

test('the docked panel exports every mode something was chosen or computed in, never one only opened, and restores them in order with the open row as it is', async () => {
  const saved = createPanel({ openMode: 'signature' });
  saved.module._uiManager.getUI('signature');
  assert.deepStrictEqual(saved.module.exportSessionState(), { modes: {} }, 'a mode looked at changed nothing');
  saved.uis.get('simple').settings.marker = 'chosen';
  saved.module._uiManager.getUI('differential');
  saved.uis.get('differential').result = { kind: 'differential', version: 1, payload: null };
  const state = saved.module.exportSessionState();
  assert.deepStrictEqual(state, {
    modes: {
      simple: { settings: { marker: 'chosen' }, result: null },
      differential: {
        settings: { marker: 'differential-default' },
        result: { kind: 'differential', version: 1, payload: null },
      },
    },
  });

  const restored = createPanel({ openMode: 'signature' });
  await restored.module.importSessionState(await throughSession(state));
  assert.deepStrictEqual(restored.calls, [
    'simple:settings',
    'simple:result',
    'differential:settings',
    'differential:result',
    'follow',
  ]);
  assert.equal(restored.module._getOpenMode(), 'signature', 'which row is open is the layout\'s');
  assert.deepStrictEqual(restored.module.exportSessionState(), state);

  // A mode the state leaves out is as it opens there: one touched since is put
  // back so, one only opened is left alone, and the panel exports exactly what
  // was restored.
  restored.calls.length = 0;
  restored.module._uiManager.getUI('signature');
  await restored.module.importSessionState({ modes: {} });
  assert.equal(restored.module._getOpenMode(), 'signature');
  assert.deepStrictEqual(restored.calls, ['reset:simple', 'reset:differential', 'follow']);
  assert.deepStrictEqual(restored.module.exportSessionState(), { modes: {} });
});

test('an analysis put back with what was chosen in it is not as it opened: neither the pages shared with it nor what it opens with here make it so', async () => {
  /** The real manager over Detailed, whose pages the others share, and Composition, which shares them; each opened. */
  const panelOf = opensWith => {
    const dataLayer = { getPages: () => ['page_1', 'page_2'].map(id => ({ id, name: id })), getCellCountForPageId: () => 3 };
    const module = Object.assign(Object.create(ComparisonModule.prototype), { dataLayer });
    const ids = ['detailed', 'composition'];
    const drawn = [];
    const containerMap = Object.fromEntries(ids.map(id => [id, { innerHTML: '', classList: { add() {}, remove() {} }, setAttribute() {}, remove() {} }]));
    const manager = new AnalysisUIManager({ containerMap, dataLayer, comparisonModule: module });
    for (const id of ids) {
      manager.register({
        id, name: id,
        factory({ container, sharedPages }) {
          const ui = Object.assign(Object.create(BaseAnalysisUI.prototype), {
            dataLayer, _chosenPages: null, _sharedPages: sharedPages, _openedWith: null, offersPages: () => true,
            _currentConfig: { dataSource: { type: '', variable: '' }, plotType: opensWith, plotOptions: {} },
            _renderControls() {
              const pages = this.getSelectedPages();
              this._pageSelector = { getSelectedPages: () => pages };
              drawn.push([id, pages]);
            },
            _scheduleUpdate() {}, exportResult: () => null, async importResult() {}, async destroy() {},
          });
          ui._standIn(container);
          return ui;
        },
      });
    }
    manager.initContainers();
    module._uiManager = manager;
    for (const id of ids) manager.switchToMode(id);
    return { module, manager, drawn };
  };

  // Some pages, or none, chosen in Detailed, which is shown or not; Composition compares them, and nothing is chosen there.
  for (const pages of [['page_2'], []]) {
    for (const shown of ['detailed', 'composition']) {
      const { module, manager, drawn } = panelOf('violin');
      manager.switchToMode('detailed');
      const opened = manager.getUI('detailed').openedWith();
      manager.getUI('detailed').onPageSelectionChange(pages);
      const chosen = module.exportSessionState();
      assert.deepEqual([Object.keys(chosen.modes), chosen.modes.detailed.settings.selectedPages], [['detailed'], pages]);
      manager.switchToMode(shown);

      await module.importSessionState({ modes: {} });
      assert.deepEqual(module.exportSessionState(), { modes: {} });
      assert.deepEqual(manager.getUI('composition').getSelectedPages(), ['page_1', 'page_2'], 'nothing chosen: every page with cells');
      manager.getUI('detailed');
      drawn.length = 0;
      await module.importSessionState(structuredClone(chosen));
      assert.deepEqual(module.exportSessionState(), chosen, `the choice is held, ${shown} shown`);
      assert.deepEqual(manager.getUI('detailed').openedWith(), opened, 'and what it opened with is what it was');
      assert.equal(manager.isAsOpened('composition'), true, 'one the state holds nothing of compares the shared pages');
      assert.deepEqual(manager.getUI('composition').getSelectedPages(), pages);
      if (shown === 'composition') assert.deepEqual(drawn.at(-1), ['composition', pages], 'the one shown is drawn again of them');
    }
  }

  // A plot chosen where the state was made is the one the analysis opens with here.
  const { module, manager } = panelOf('violin');
  const there = panelOf('box');
  const settings = { ...there.manager.getUI('composition').exportSettings() };
  settings.config.plotType = 'violin';
  const state = { modes: { composition: { settings, result: null } } };
  await module.importSessionState(structuredClone(state));
  assert.deepEqual(module.exportSessionState(), state);
  await module.importSessionState({ modes: {} });
  assert.deepEqual([module.exportSessionState(), manager.isAsOpened('composition')], [{ modes: {} }, true]);
});

test('a new gene list takes the results and leaves every analysis set up where it stood, in the panel and in windows', async () => {
  const { module, uis } = createPanel({ openMode: 'differential' });
  const made = { kind: 'differential', version: 1, payload: null };
  const { getUI } = module._uiManager;
  /** A panel's analysis made anew, as after a reset: its opening settings, no result. */
  const fresh = id => Object.assign(uis.get(id), { settings: { selectedPages: [], marker: `${id}-default` }, result: null });
  getUI('differential');
  Object.assign(uis.get('differential'), { settings: { selectedPages: ['p1'], marker: 'typed genes' }, result: made });
  const before = module.exportSessionState();
  const place = left => ({ rect: { left, top: 0, width: 400, height: 300 }, open: left === 0 });
  let windows = [
    { modeId: 'simple', headerTitle: 'Quick', settings: { marker: 'one' }, result: null, place: place(0) },
    { modeId: 'differential', headerTitle: 'DE', settings: { marker: 'two' }, result: made, place: place(50) },
  ];
  const opened = structuredClone(windows);
  let sizes = { window: { simple: { width: 500, height: 400 } }, expandedView: {} };
  const kept = structuredClone(sizes);
  let read = 0;
  module._analysisWindowManager = {
    exportSessionWindows: () => windows.map(({ place: _place, ...window }) => window),
    exportWindowPlaces: () => windows.map(window => window.place),
    exportViewSizes: () => sizes,
    importViewSizes: next => { sizes = next; },
    async closeAll() { windows = []; sizes = { window: {}, expandedView: {} }; },
    async createFromSessionDescriptor(window, at) { windows.push({ ...window, place: at }); },
    onVisibilityChanged() {},
  };
  module._uiManager.reset = async () => { for (const id of uis.keys()) await module._uiManager.resetMode(id), fresh(id); };
  module._datasetReloadResetCount = 0;
  module.onPagesChanged = async () => {};
  module.dataLayer.resetForDatasetReload = async () => { read += 1; };

  await module.resetForGeneListChange();
  assert.equal(read, 1, 'the values read before are let go of');
  assert.equal(module.getOpenMode(), 'differential', 'the open row is open');
  assert.deepStrictEqual(module.exportSessionState(), {
    modes: Object.fromEntries(Object.entries(before.modes).map(([mode, { settings }]) => [mode, { settings, result: null }])),
  });
  assert.deepStrictEqual(windows, opened.map(window => ({ ...window, result: null })));
  assert.deepStrictEqual(sizes, kept);

  // Analyses that cannot be described are reset all the same: no result of the earlier values stays.
  module._analysisWindowManager.exportSessionWindows = () => { throw new Error('not described'); };
  uis.get('differential').result = made;
  await assert.rejects(module.resetForGeneListChange(), /not described/);
  assert.equal(read, 2);
  assert.equal(uis.get('differential').result, null);
});

test('docked panel session state is refused whole when its shape is wrong', async () => {
  const { module, calls } = createPanel();
  const valid = { settings: {}, result: null };
  for (const [state, refusal] of [
    [{}, { code: 'analysis-session-keys' }],
    [{ openMode: null, modes: {} }, { code: 'analysis-session-keys' }],
    [{ modes: {}, extra: 1 }, { code: 'analysis-session-keys' }],
    [{ modes: { mystery: valid } }, { code: 'analysis-session-mode-unknown' }],
    [{ modes: { simple: { settings: {} } } }, { code: 'analysis-session-mode-keys' }],
    [{ modes: { simple: { settings: [], result: null } } }, { code: 'analysis-session-mode-settings' }],
    [{ modes: { simple: { settings: {}, result: 3 } } }, { code: 'analysis-session-mode-result' }],
  ]) {
    await assert.rejects(module.importSessionState(state), refusal);
  }
  assert.deepStrictEqual(calls, [], 'nothing changes before the state is checked');
  await assert.rejects(
    module.importSessionState({ modes: { simple: { settings: { marker: 'bad' }, result: null } } }),
    /simple settings refused/,
  );
});

test('a row that is not an analysis is one of the accordion\'s rows: one open at a time, no part of the analyses\' state, drawn by its renderer', async () => {
  const { module, rows, calls } = createPanel({ openMode: 'simple', otherRows: ['clustering', 'computed'] });
  const region = id => rows.find(row => row.dataset.mode === id).content;
  const drawn = [];
  const rendererOf = id => ({
    mount(container) { drawn.push(`${id}:mount`); container.children = [`${id} form`]; },
    shown(inSight) { drawn.push(`${id}:${inSight ? 'shown' : 'hidden'}`); },
    unmount() { drawn.push(`${id}:unmount`); },
  });
  const removeClustering = module.registerRowRenderer('clustering', rendererOf('clustering'));
  assert.deepStrictEqual(drawn, [], 'a closed row is not mounted');
  assert.throws(() => module.registerRowRenderer('clustering', rendererOf('clustering')), { code: 'analysis-row-renderer-twice' });
  assert.throws(() => module.registerRowRenderer('simple', rendererOf('simple')), { code: 'analysis-row-is-analysis' });
  assert.throws(() => module.registerRowRenderer('velocity', rendererOf('velocity')), { code: 'analysis-row-unknown' });
  assert.throws(() => module.registerRowRenderer('computed', { mount() {} }), { code: 'analysis-row-renderer' });

  // Opening it closes the analysis that was open, and no analysis is the active one.
  module.openMode('clustering');
  assert.equal(module.getOpenMode(), 'clustering');
  assert.deepStrictEqual(rows.map(row => row.header.expanded), ['false', 'false', 'false', 'true', 'false']);
  assert.deepStrictEqual(drawn, ['clustering:mount', 'clustering:shown']);
  assert.deepStrictEqual(region('clustering').children, ['clustering form']);
  assert.deepStrictEqual(calls, ['clear']);
  assert.equal(module._analysisMode, null);

  assert.deepStrictEqual(module.exportSessionState(), { modes: {} });

  // An analysis opened over it: the row is told it is out of sight, and stays mounted.
  module.openMode('differential');
  assert.deepStrictEqual(drawn, ['clustering:mount', 'clustering:shown', 'clustering:hidden']);
  assert.equal(module.getOpenMode(), 'differential');
  assert.equal(module._analysisMode, 'differential');

  // Opened again it is shown, mounted once.
  module.openMode('clustering');
  assert.equal(module.getOpenMode(), 'clustering');
  assert.deepStrictEqual(drawn, ['clustering:mount', 'clustering:shown', 'clustering:hidden', 'clustering:shown']);

  // A row opened before its renderer arrived is mounted when it does.
  module.openMode('computed');
  assert.deepStrictEqual(region('computed').children, []);
  drawn.length = 0;
  module.registerRowRenderer('computed', rendererOf('computed'));
  assert.deepStrictEqual(drawn, ['computed:mount', 'computed:shown']);
  module.closeOpenMode();
  assert.equal(module.getOpenMode(), null);
  assert.deepStrictEqual(drawn, ['computed:mount', 'computed:shown', 'computed:hidden']);
  assert.throws(() => module.openMode('velocity'), { code: 'analysis-row-unknown' });

  // Taking a renderer away unmounts what it drew and empties its region.
  drawn.length = 0;
  removeClustering();
  assert.deepStrictEqual(drawn, ['clustering:unmount']);
  assert.deepStrictEqual(region('clustering').children, []);
});

test('floating windows carry their result through the session and restore it after their settings; their place is apart', async () => {
  const result = { kind: 'differential', version: ANALYSIS_RESULT_VERSION, payload: null };
  const calls = [];
  const manager = Object.create(AnalysisWindowManager.prototype);
  manager._windows = new Map();
  manager._assertWindowCreationAvailable = () => {};
  manager._createWindow = (modeId, settings, options) => {
    calls.push(`create:${modeId}:${settings.marker}`);
    const id = `window-${manager._windows.size + 1}`;
    // The window's own box, as the dockable owner writes it (which window is
    // in front is not part of the record: a press raises a window); without
    // a place, where a new window opens.
    const style = new Map([
      ['--pos-x', `${options.left ?? 40}px`],
      ['--pos-y', `${options.top ?? 40}px`],
      ['--pos-width', `${options.preferredSize?.width ?? 320}px`],
      ['--pos-height', `${options.preferredSize?.height ?? 240}px`],
      ['--z-layer', '7'],
    ]);
    manager._windows.set(id, {
      id,
      modeId,
      headerTitle: 'DE',
      details: { open: options.open ?? true },
      frame: {
        getBoundingClientRect: () => ({ left: 1, top: 2, width: 300, height: 34 }),
        style: { getPropertyValue: name => style.get(name) ?? '' },
      },
      ui: {
        folds: options.folds ?? null,
        getFolds() { return this.folds; },
        exportSettings: () => ({ ...settings }),
        exportResult: () => result,
        async importResult(value) {
          calls.push(`result:${value?.kind ?? 'none'}`);
          if (value?.kind === 'refused') throw new Error('result refused');
        },
      },
    });
    return id;
  };
  manager.closeWindow = async id => {
    calls.push(`close:${id}`);
    manager._windows.delete(id);
  };
  // The window's analysis (the `analysis` domain), and its place (the
  // `layout` domain): a collapsed window's saved box is the one it reopens
  // at, never the header-high box the stylesheet draws.
  const descriptor = {
    modeId: 'differential',
    settings: { marker: 'saved' },
    result,
    headerTitle: 'DE',
  };
  const place = { rect: { left: 1, top: 2, width: 300, height: 200 }, open: false, folds: { more: true, groups: [] } };

  assert.equal(await manager.createFromSessionDescriptor(descriptor, place), 'window-1');
  assert.deepStrictEqual(calls, ['create:differential:saved', 'result:differential']);
  const exported = manager.exportSessionWindows();
  assert.deepStrictEqual(exported, [descriptor]);
  assert.deepStrictEqual(manager.exportWindowPlaces(), [place]);
  assert.deepStrictEqual(await throughSession(exported), exported, 'the window record is a storable history value');
  assert.deepStrictEqual(await throughSession(manager.exportWindowPlaces()), [place], 'so are the places');

  calls.length = 0;
  assert.equal(manager.createFromSessionDescriptor({ ...descriptor, result: null }), 'window-2');
  assert.deepStrictEqual(calls, ['create:differential:saved'], 'no result, nothing to restore');
  assert.deepStrictEqual(manager.exportWindowPlaces()[1], { rect: { left: 40, top: 40, width: 320, height: 240 }, open: true, folds: null },
    'without a place, where a new window of its analysis opens');
  assert.throws(() => manager.createFromSessionDescriptor(descriptor, { rect: place.rect, open: true }), { code: 'record-keys' });
  assert.throws(() => manager.createFromSessionDescriptor({ ...descriptor, open: true }), { code: 'record-keys' }, 'a window\'s fold is its place, not its analysis');

  calls.length = 0;
  await assert.rejects(
    manager.createFromSessionDescriptor({ ...descriptor, result: { kind: 'refused' } }),
    /result refused/,
  );
  assert.deepStrictEqual(calls, ['create:differential:saved', 'result:refused', 'close:window-3']);
  assert.throws(
    () => manager.createFromSessionDescriptor({ ...descriptor, result: undefined }),
    { code: 'analysis-window-result' },
  );
  const { result: _omitted, ...withoutResult } = descriptor;
  assert.throws(() => manager.createFromSessionDescriptor(withoutResult), { code: 'record-keys' });
  assert.throws(() => manager.createFromSessionDescriptor({ ...descriptor, z: 3 }), { code: 'record-keys' });
});

/**
 * Every analysis that keeps a result, with one shown, a display option of it
 * changed (drawn again from what the result holds, no run), and the same
 * result as another run would have made it (`other`: one computed number of
 * the shown result moved).
 */
const RESULT_PARTS = [
  {
    name: 'enrichment', UI: EnrichmentUI,
    show: async (ui, move) => {
      const raw = enrichmentRaw();
      if (move) raw.columns[0].p[0] /= 2;
      await shown(ui, ui._resultOf(raw));
    },
    // How many sets the plot shows is no part of what was computed.
    display: { topSets: 1 },
  },
  {
    name: 'markers', UI: GenesPanelUI,
    show: async (ui, move) => {
      const { stats, metadata } = markersRun();
      if (move) stats.scoresByGroup[0][0] += 1;
      await shown(ui, await ui._buildResult(stats, metadata, ui._requireOptions()));
    },
    display: { topN: 3 },
  },
  {
    name: 'differential', UI: DEAnalysisUI,
    show: async (ui, move) => {
      const full = deFull();
      if (move) full.results[0].score += 1;
      await shown(ui, ui._buildResult(full, ui._requireOptions()));
    },
    display: { labels: 3 },
  },
  {
    name: 'dotplot', UI: DotplotUI,
    show: async (ui, move) => {
      const result = dotplotResult();
      if (move) result.summary.sum[0] += 1;
      await shown(ui, result);
    },
    display: { swapAxes: true },
  },
  {
    name: 'signature', UI: GeneSignatureUI,
    show: async (ui, move) => {
      const raw = signatureRaw();
      if (move) raw.sets[0].statistics[0].mean += 1;
      await shown(ui, await ui._buildResult(raw, ui._requireOptions()));
    },
    display: { plotType: 'boxplot' },
  },
  {
    name: 'composition', UI: CompositionUI,
    show: async (ui, move) => {
      const result = compositionResult();
      if (move) result.composition.counts[0] += 1;
      await shown(ui, result);
    },
    display: { order: 'abundance' },
  },
  {
    name: 'clones', UI: ClonesUI,
    show: async (ui, move) => {
      const result = clonesResult();
      if (move) result.full.run.units.same[0] = 0.5;
      await shown(ui, result);
    },
    // Which of its numbers the plot shows is the plot's own option.
    display: null,
  },
  {
    name: 'samples', UI: SamplesUI,
    show: async (ui, move) => {
      const full = await samplesOf(study());
      if (move) full.maps[0].scores[0] += 1;
      await shown(ui, ui._buildResult(full));
    },
    // The map shown and its color are no options: a view of their own.
    display: null,
  },
  {
    name: 'correlation', UI: CorrelationAnalysisUI,
    show: async (ui, move) => {
      const result = correlationResult();
      if (move) result.data[0].r = 0.5;
      await shown(ui, result);
    },
    // Correlation draws nothing again without a run: its plot's own options are what changes.
    display: null,
  },
  {
    name: 'compare', UI: CompareResultsUI,
    show: async (ui, move) => {
      const history = historyOfResults();
      const { stats, metadata } = markersRun();
      if (move) stats.log2FoldChangeByGroup[0][0] += 1;
      history.add('markers', { stats, metadata }, { cells: 'all' });
      ui.comparisonModule.history = () => history;
      ui._isCurrentAnalysisRequest = () => true;
      await shown(ui, await ui._runAnalysisImpl(ui._requireOptions(), 1, { step() {}, items() {} }, { inputs: { results: ui._read(ui._requireOptions()) } }));
    },
    // Which two are drawn, and what counts as significant, are no part of what was matched.
    display: { maxAdjP: 0.005, turnSecond: true },
  },
];

test('the part of the analyses a run made is what its result computed: a display option leaves it the same, another run does not', async t => {
  // Marker genes key what they keep by the open dataset; an option set reads the groups its choices are made of.
  const manager = getDataSourceManager();
  const opened = manager.activeDatasetId;
  manager.activeDatasetId = 'result-parts-dataset';
  t.after(() => { manager.activeDatasetId = opened; });
  const make = UI => {
    const dataLayer = createDataLayer();
    const derived = new DerivedResultsRegistry();
    dataLayer.state = { ...dataLayer.state, pointCount: 8, ...everyCellShown(8), getDataMapping: () => ({ expression: 'X', geneNames: 'index' }), getDerivedResults: () => derived };
    dataLayer.ensureObsFieldLoaded = async () => ({ kind: 'category', codes: Uint8Array.from({ length: 8 }, (_, cell) => cell % CATEGORIES.length), categories: CATEGORIES, categoryCss: () => 'rgb(0,0,0)' });
    const ui = createUI(UI, dataLayer);
    if (UI === GenesPanelUI) ui._show = 'list';
    return ui;
  };
  assert.deepEqual(RESULT_PARTS.map(each => each.name).sort(), ANALYSIS_MODES.filter(runsItself).map(mode => mode.name).sort(),
    'every analysis with a Run button is held here');
  for (const { name, UI, show, display } of RESULT_PARTS) {
    const mode = ANALYSIS_MODES.find(each => each.name === name);
    const which = analysisPartMade({ type: 'analysis.run', params: { analysis: name } });
    assert.deepEqual(which, { analysis: name, in: 'panel' });
    // The analyses as a state holds them, with this one's result in the panel; as a value and as its stored shape.
    const valueOf = ui => ({ windows: [], docked: { modes: { [mode.id]: { settings: {}, result: ui.exportResult() } } } });
    const partOf = async ui => {
      const value = valueOf(ui);
      const part = analysisPart(value, which);
      assert.ok(part !== undefined, `${name}: the result is a part of the analyses`);
      assert.ok(sameValue(analysisPart(await throughSession(value), which), part), `${name}: the part of a value read back is the same`);
      return part;
    };
    const ui = make(UI);
    await show(ui, false);
    const ran = await partOf(ui);
    // Captured again unchanged (the history captures the analyses with every step): the same value, whose arrays
    // the history has compared and hashed already.
    assert.equal(ui.exportResult().payload, ui.exportResult().payload, `${name}: an unchanged result is the same value each capture`);

    // Drawn again for a display option, or with a plot option of its expanded view: the same part.
    if (display !== null) {
      const before = ui.exportResult();
      ui.setOptions(display);
      await ui.whenSettled();
      assert.ok(sameValue(await partOf(ui), ran), `${name}: a display option leaves the part the same`);
      // Marker genes says beside its numbers how many genes it lists of each group.
      if (name !== 'markers') assert.deepStrictEqual(ui.exportResult(), before, `${name}: a result keeps what its run made, not how it is drawn`);
    }
    // The run's own records are no part of what it computed.
    const again = make(UI);
    await show(again, false);
    assert.ok(sameValue(await partOf(again), ran), `${name}: the same result shown again is the same part`);

    // Another run, one computed number moved: another part.
    const other = make(UI);
    await show(other, true);
    assert.equal(sameValue(await partOf(other), ran), false, `${name}: another result is another part`);

    // No result there, a result left out, the analysis in a window that shows another: no part.
    assert.equal(analysisPart({ windows: [], docked: null }, which), undefined);
    assert.equal(analysisPart({ windows: [], docked: { modes: { [mode.id]: { settings: {}, result: { kind: name, leftOut: true, provenance: null } } } } }, which), undefined);
    const inWindow = { analysis: name, in: 1 };
    assert.ok(sameValue(analysisPart({ windows: [{ modeId: mode.id, headerTitle: '', settings: {}, result: ui.exportResult() }], docked: null }, inWindow), await partOf(ui)));
    assert.equal(analysisPart({ windows: [{ modeId: 'another', headerTitle: '', settings: {}, result: ui.exportResult() }], docked: null }, inWindow), undefined);
  }
  // Only a run makes a result: every other step is compared whole.
  assert.equal(analysisPartMade({ type: 'analysis.markers.set', params: { options: {} } }), undefined);
});

test('a run of Enrichment read the result it names: another run of that is another part, a display option of it is not, a filter only where its lists were read', async () => {
  const { partRead } = createAnalysisDomain({ analysis: () => null, analysisArrived: async () => null });
  const which = { type: 'analysis.run', params: { analysis: 'enrichment' } };
  // The analyses as a state holds them: Enrichment's options, and Marker genes with its options and its result.
  const valueOf = async ({ enrichment = {}, markers = {}, moved = false }) => {
    const ui = createUI(GenesPanelUI);
    ui._show = 'list';
    const { stats, metadata } = markersRun();
    if (moved) stats.scoresByGroup[0][0] += 1;
    await shown(ui, await ui._buildResult(stats, metadata, ui._requireOptions()));
    return {
      windows: [], docked: {
        modes: {
          enrichment: { settings: { options: { ...createUI(EnrichmentUI).getOptions(), ...enrichment } }, result: null },
          genesPanel: { settings: { options: { ...ui.getOptions(), ...markers } }, result: ui.exportResult() },
        },
      },
    };
  };
  for (const [method, filterMoves] of [['gsea', false], ['ora', true]]) {
    const value = await valueOf({ enrichment: { method } });
    const part = partRead({ ...which, found: () => value });
    assert.equal(part.analysis, 'markers');
    const read = analysisPart(value, part);
    assert.ok(read !== undefined);
    const same = async change => sameValue(analysisPart(await valueOf({ enrichment: { method }, ...change }), part), read);
    assert.equal(await same({}), true, method);
    assert.equal(await same({ moved: true }), false, `${method}: Marker genes said other numbers`);
    assert.equal(await same({ markers: { topN: 3 } }), true, `${method}: how many genes Marker genes shows`);
    assert.equal(await same({ markers: { maxAdjP: 1e-4 } }), !filterMoves, `${method}: which genes Marker genes lists`);
  }
  const elsewhere = await valueOf({ enrichment: { source: 'differential' } });
  assert.equal(partRead({ ...which, found: () => elsewhere }).analysis, 'differential');
  assert.deepEqual(partRead({ type: 'analysis.run', params: { analysis: 'markers' }, found: () => elsewhere }), { part: 'none' }, 'an analysis of the cells reads no other\'s result');
});

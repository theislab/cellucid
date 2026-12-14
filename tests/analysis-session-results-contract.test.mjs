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
  decodeAnalysisResult,
  encodeAnalysisResult,
  writeOutResultRefs,
} from '../assets/js/app/analysis/shared/analysis-result-codec.js';
import { ANALYSIS_MODES } from '../assets/js/app/analysis/options/analysis-modes.js';
import { analysisPart, analysisPartMade } from '../assets/js/app/state/domains/analysis.js';
import { sameValue } from '../assets/js/app/state/domains/same-value.js';
import { ANALYSIS_RESULT_VERSION } from '../assets/js/app/analysis/shared/analysis-result-session.js';
import { ComparisonModule } from '../assets/js/app/analysis/comparison-module.js';
import { CompositionUI } from '../assets/js/app/analysis/ui/analysis-types/composition-ui.js';
import { CorrelationAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/correlation-analysis-ui.js';
import { DEAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/de-analysis-ui.js';
import { DetailedAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/detailed-analysis-ui.js';
import { DotplotUI } from '../assets/js/app/analysis/ui/analysis-types/dotplot-ui.js';
import { GeneSignatureUI } from '../assets/js/app/analysis/ui/analysis-types/gene-signature-ui.js';
import { GenesPanelUI } from '../assets/js/app/analysis/ui/analysis-types/genes-panel-ui.js';
import { AnalysisWindowManager } from '../assets/js/app/analysis/ui/analysis-window-manager.js';
import { hashValue } from '../assets/js/app/history/value-pool.js';
import { joinValue, parseArrayDigest, splitValue } from '../assets/js/app/history/value-parts.js';
import { getDataSourceManager } from '../assets/js/data/data-source-manager.js';
import { DerivedResultsRegistry } from '../assets/js/app/registries/derived-results.js';
import { COLUMN_SINCE } from './helpers/analysis-column-since.mjs';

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
  return {
    column,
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
    getPages() {
      return [...pages.keys()].map(id => ({ id, name: id.toUpperCase() }));
    },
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
  },
};

/** A UI whose render path is recorded instead of drawn. */
/**
 * Show `result` in `ui` as a run leaves it: the result and what it was
 * computed on (`shared/result-provenance.js`), the page as it is now.
 */
async function shown(ui, result) {
  ui._lastResult = result;
  const genes = ui._resultGeneSample(result);
  ui._resultInputs = {
    options: structuredClone(ui._requireOptions()),
    provenance: await ui._currentProvenance(ui._requireOptions(), [...ui._selectedPages], genes === null ? null : { cells: genes.cells, of: genes.of }),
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

/** What a DE run returns (`MultiVariableAnalysis.differentialExpression`). */
function deFull() {
  return {
    results: [
      { gene: 'CD3E', meanA: 2.5, meanB: 0.25, pctA: 80, pctB: 10, log2FoldChange: 3.1, pValue: 1e-12, statistic: 9.5, score: 7.2, auroc: 0.95, nA: 5, nB: 3, method: 'wilcox', adjustedPValue: 6e-12 },
      { gene: '__proto__', meanA: 0, meanB: -0, pctA: 0, pctB: 0, log2FoldChange: 0, pValue: 0.5, statistic: 0.1, score: 0.1, auroc: 0.5, nA: 5, nB: 3, method: 'wilcox', adjustedPValue: 0.75 },
      { gene: 'NKG7', error: 'Too few measured cells (A: 1, B: 0)', meanA: NaN, meanB: NaN, pctA: 0, pctB: NaN, log2FoldChange: NaN, pValue: NaN, statistic: NaN, score: NaN, auroc: NaN, nA: 1, nB: 0, method: 'wilcox', adjustedPValue: null },
    ],
    summary: {
      genesTested: 2,
      genesUntestable: 1,
      minCells: 10,
      lowN: ['PAGE-A', 'PAGE-B'],
      method: 'wilcox',
      pConvention: 'exact',
      correction: 'bh',
      foldChange: { mode: 'stored', base: null },
      matrix: 'mapped',
      matrixLabel: 'Mapped (X)',
      counts: true,
      values: { normalize: true, log1p: true, totals: "obs['total_counts'] (over all genes)", target: { rule: 'fixed', sum: 10_000, cells: null } },
      replicates: null,
      groupAName: 'PAGE-A',
      groupBName: 'PAGE-B',
      groupASize: 5,
      groupBSize: 3,
      duration: 12.5,
    },
    metadata: { pageAName: 'PAGE-A', pageBName: 'PAGE-B' },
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
    groups: [
      { pageId: 'page-a', pageName: 'PAGE-A', cellIndices: Uint32Array.of(0, 1, 2, 3, 4) },
      { pageId: 'page-b', pageName: 'PAGE-B', cellIndices: Uint32Array.of(5, 6, 7) },
    ],
    counts: true,
    values: { normalize: true, log1p: false, totals: 'the sum of every gene of the matrix', target: { rule: 'median', sum: 2471.5, cells: 40_000 } },
    unscored: [{ name: 'Empty', unmatched: ['NOPE'] }],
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
    sampled: false,
    colorValues: Array.from({ length: n }, (_, i) => (i % 3 === 2 ? null : CATEGORIES[i % 2])),
    colorVariable: 'cell_type',
  });
  return {
    type: 'correlation',
    plotType: 'scatterplot',
    data: [page('page-a', 5), page('page-b', 3)],
    options: { showTrendline: true, showR2: true, showConfidenceInterval: true, colorBy: { type: 'categorical_obs', key: 'cell_type' } },
    title: 'Correlation',
    subtitle: 'CD3E vs age',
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
    foldChange: { mode: 'stored', base: null },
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
    groupBy: 'cell_type', matrix: 'mapped', matrixLabel: 'Mapped (X)', counts: false, values: null, method: 'wilcox', pConvention: 'exact', correction: 'bh',
    foldChange: { mode: 'stored', base: null }, minCellsPerSide: 10, geneCount: 5, groupCount: 3, testedCount: 2,
    skippedGroups: [{ name: 'NK cell', cells: 4 }], pooledGroups: [], lowNGroups: [], cached: false, durationMs: 2, tuning: null,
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
  assert.throws(() => encodeAnalysisResult({ m: new Map() }), /Map/);
  assert.throws(() => decodeAnalysisResult({ $: 'mystery' }), /unknown tag/);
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

test('differential expression results restore deep-equal through the session and the render path', async () => {
  const source = createUI(DEAnalysisUI);
  await shown(source, source._buildResult(deFull(), source._requireOptions()));
  const exported = source.exportResult();
  assert.equal(exported.kind, 'differential');
  assert.equal(exported.version, ANALYSIS_RESULT_VERSION);
  const target = createUI(DEAnalysisUI);
  await target.importResult(await throughSession(exported));
  assert.deepStrictEqual(target._lastResult.full, deFull());
  assert.equal(target.shown[0], target._lastResult, 'the rendered and published result are one value');
  assert.equal(createUI(DEAnalysisUI).exportResult(), null);
  await target.importResult(null);
  assert.equal(target._lastResult, null);
  await assert.rejects(createUI(DEAnalysisUI).importResult({ ...exported, version: ANALYSIS_RESULT_VERSION - 1 }), /version/);
  await assert.rejects(
    createUI(DEAnalysisUI, createDataLayer({ genes: ['MS4A1'] })).importResult(await throughSession(exported)),
    /"CD3E".*lacks|lacks: "CD3E"/,
  );
});

test('a restored result is current at once; its drawing, which waits for its panel to be shown, is never waited for', async () => {
  const source = createUI(DEAnalysisUI);
  await shown(source, source._buildResult(deFull(), source._requireOptions()));
  const exported = source.exportResult();

  // A panel not shown (a closed row or window, a tab in the background):
  // its plot draws only once it has a size, here never until `show()`.
  const hidden = createUI(DEAnalysisUI);
  let show;
  hidden._showResult = result => new Promise(resolve => {
    show = () => { hidden.shown.push(result); resolve(); };
  });
  await hidden.importResult(await throughSession(exported));
  assert.deepStrictEqual(hidden._lastResult.full, deFull(), 'restored before anything is drawn');
  assert.equal(hidden.shown.length, 0);
  assert.notEqual(hidden.exportResult(), null, 'saved again before it is drawn, the result is kept');
  show();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(hidden.shown[0], hidden._lastResult, 'drawn once shown: the drawn and current result are one value');
  assert.equal(hidden.isLoading(), false, 'the restore request ends with its drawing');

  // A drawing that fails says so and withdraws the result.
  const failing = createUI(DEAnalysisUI);
  const said = [];
  failing._notifications = { error: message => said.push(message) };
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
  await assert.rejects(
    createUI(GeneSignatureUI, createDataLayer({ genes: ['MS4A1'] })).importResult(await throughSession(exported)),
    /"CD3E".*lacks|lacks: "CD3E"/,
  );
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
    error => error instanceof TypeError && error.message.includes('PAGE-B'),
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

/** What a dot plot run keeps: two genes by three groups of `cell_type`. */
function dotplotResult() {
  const groups = ['T cell', 'B cell', 'Monocyte'];
  const cells = groups.length * 2;
  return {
    type: 'dotplot',
    plotType: 'dotplot',
    title: 'Dot plot',
    subtitle: '2 genes by cell_type',
    options: {},
    data: { genes: ['CD3E', 'LYZ'], groups },
    summary: {
      groupBy: 'cell_type', matrix: 'mapped', matrixLabel: 'Mapped (X)', counts: false, values: null,
      bins: 2, range: Float64Array.of(0, 4, 0, 6), histogram: new Uint32Array(cells * 2), cells: 'all', cutoff: 0,
      genes: ['CD3E', 'LYZ'], geneSets: [], groups, sizes: [11, 7, 12],
      sum: Float64Array.from({ length: cells }, (_, i) => i * 1.5), expressing: Uint32Array.from({ length: cells }, (_, i) => i),
      sumExpressing: Float64Array.from({ length: cells }, (_, i) => i * 1.5), measured: Uint32Array.from({ length: cells }, () => 12),
      unmatched: [],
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
    cells: 'all',
    types: ['T cell', 'B cell', 'Monocyte'],
    typeColors: ['#00aa00', '#0000aa', '#aa0000'],
    samples: null,
    units: [{ sample: '', condition: '', label: 'All cells' }],
    conditions: [],
    conditionColors: [],
    counts: Uint32Array.of(11, 7, 12),
    conditionOfUnit: Int32Array.of(0),
    splitSamples: [],
    totalCells: 30,
    method: 'auto',
    correction: 'bh',
    samplesInBoth: null,
    test: null,
  };
  return { type: 'composition', plotType: 'composition-bars', title: 'Composition', subtitle: 'cell_type', options: {}, data: { bars: [], strips: null }, composition };
}

/** Every analysis whose result is grouped or colored by a field, with a result on `cell_type` and the names it gives its groups. */
const RESULTS_ON_A_FIELD = [
  {
    name: 'Marker genes', UI: GenesPanelUI,
    show: async ui => shown(ui, await ui._buildResult(markersRun().stats, markersRun().metadata, ui._requireOptions())),
    groups: ui => ui._lastResult.stats.groups.map(group => group.groupName),
    named: ['Monocyte', 'T cell', 'NK cell'],
  },
  {
    name: 'Gene signature', UI: GeneSignatureUI,
    show: async ui => shown(ui, await ui._buildResult(signatureByField(), ui._requireOptions())),
    groups: ui => ui._lastResult.raw.sets[0].pages.map(group => group.pageName),
    named: ['T cell', 'Monocyte'],
  },
  {
    name: 'Correlation', UI: CorrelationAnalysisUI,
    show: ui => shown(ui, correlationResult()),
    groups: ui => [...new Set(ui._lastResult.data.flatMap(page => page.colorValues))],
    named: ['T cell', 'B cell', null],
  },
  {
    name: 'Dot plot', UI: DotplotUI,
    show: ui => shown(ui, dotplotResult()),
    groups: ui => ui._lastResult.summary.groups,
    named: ['T cell', 'B cell', 'Monocyte'],
  },
  {
    name: 'Composition', UI: CompositionUI,
    show: ui => shown(ui, compositionResult()),
    groups: ui => ui._lastResult.composition.types,
    named: ['T cell', 'B cell', 'Monocyte'],
  },
];

for (const { name, UI, show, groups, named } of RESULTS_ON_A_FIELD) {
  test(`${name}: a result is the groups it ran on, captured and put back whatever the column under its key holds since`, async () => {
    const dataLayer = createDataLayer();
    const source = createUI(UI, dataLayer);
    // The marker genes are shown as their list (a heatmap's own code needs a page).
    if (UI === GenesPanelUI) source._show = 'list';
    await show(source);
    const saved = source.exportResult();
    assert.deepStrictEqual(groups(source), named);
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
  await assert.rejects(createUI(GenesPanelUI).importResult(twice), error => error instanceof TypeError && error.message.includes('Monocyte'));
  await assert.rejects(
    createUI(GenesPanelUI, createDataLayer({ genes: ['CD3E'] })).importResult(await throughSession(exported)),
    error => ['MS4A1', 'NKG7', 'LYZ', 'GNLY'].every(gene => error.message.includes(gene)),
  );
});

test('Quick and Detailed recompute from settings and hold no session result', async () => {
  const ui = new DetailedAnalysisUI({ comparisonModule: {}, dataLayer: createDataLayer(), multiVariableAnalysis: {} });
  assert.equal(ui.exportResult(), null);
  await ui.importResult(null);
  await assert.rejects(ui.importResult({ kind: 'detailed' }), /must be null/);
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
      settings: { selectedPages: [], marker: `${id}-default` },
      result: null,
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
  module._rows = new Map([
    ...ids.map(id => [id, { id, kind: 'analysis' }]),
    ...otherRows.map(id => [id, { id, kind: 'family' }]),
  ]);
  module._rowRenderers = new Map();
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
    async releaseMode(id) {
      calls.push(`release:${id}`);
      initialized.delete(id);
    },
    onVisibilityChanged() {},
    clearActiveMode() { calls.push('clear'); },
  };
  return { module, rows, uis, calls, initialized };
}

test('the docked panel exports its open row and every created mode, and restores them in order', async () => {
  const saved = createPanel({ openMode: 'differential' });
  saved.module._uiManager.getUI('differential');
  saved.uis.get('differential').result = { kind: 'differential', version: 1, payload: null };
  const state = saved.module.exportSessionState();
  assert.deepStrictEqual(state, {
    openMode: 'differential',
    modes: {
      simple: { settings: { selectedPages: [], marker: 'simple-default' }, result: null },
      differential: {
        settings: { selectedPages: [], marker: 'differential-default' },
        result: { kind: 'differential', version: 1, payload: null },
      },
    },
  });

  const restored = createPanel();
  await restored.module.importSessionState(await throughSession(state));
  assert.deepStrictEqual(restored.calls, [
    'switch:differential',
    'simple:settings',
    'simple:result',
    'differential:settings',
    'differential:result',
  ]);
  assert.equal(restored.rows[1].header.expanded, 'true');
  assert.equal(restored.module._getOpenMode(), 'differential');
  assert.deepStrictEqual(restored.module.exportSessionState(), state);

  // A closed row in the session closes the open one, and a mode the state
  // never opened is unmade: the panel exports exactly what was restored.
  restored.calls.length = 0;
  await restored.module.importSessionState({ openMode: null, modes: {} });
  assert.equal(restored.module._getOpenMode(), null);
  assert.deepStrictEqual(restored.calls.filter(call => call.startsWith('release:')), ['release:simple', 'release:differential']);
  assert.deepStrictEqual(restored.module.exportSessionState(), { openMode: null, modes: {} });
});

test('docked panel session state is refused whole when its shape is wrong', async () => {
  const { module, calls } = createPanel();
  const valid = { settings: { selectedPages: [] }, result: null };
  for (const [state, pattern] of [
    [{ openMode: null }, /exactly openMode and modes/],
    [{ openMode: null, modes: {}, extra: 1 }, /exactly openMode and modes/],
    [{ openMode: null, modes: { mystery: valid } }, /unknown mode "mystery"/],
    [{ openMode: null, modes: { simple: { settings: {} } } }, /exactly settings and result/],
    [{ openMode: null, modes: { simple: { settings: [], result: null } } }, /settings must be an object/],
    [{ openMode: null, modes: { simple: { settings: {}, result: 3 } } }, /result must be null or an object/],
    [{ openMode: 'signature', modes: { simple: valid } }, /openMode must be null, one of its modes, or a row of the panel that is not an analysis/],
    [{ openMode: 'clustering', modes: { simple: valid } }, /openMode must be null, one of its modes, or a row of the panel that is not an analysis/],
  ]) {
    await assert.rejects(module.importSessionState(state), pattern);
  }
  assert.deepStrictEqual(calls, [], 'nothing changes before the state is checked');
  await assert.rejects(
    module.importSessionState({ openMode: null, modes: { simple: { settings: { marker: 'bad' }, result: null } } }),
    /simple settings refused/,
  );
});

test('a row that is not an analysis is one of the accordion\'s rows: one open at a time, exported as the open row, drawn by its renderer', async () => {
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
  assert.throws(() => module.registerRowRenderer('clustering', rendererOf('clustering')), /already has a renderer/);
  assert.throws(() => module.registerRowRenderer('simple', rendererOf('simple')), /is an analysis: its factory draws it/);
  assert.throws(() => module.registerRowRenderer('velocity', rendererOf('velocity')), /has no row "velocity"/);
  assert.throws(() => module.registerRowRenderer('computed', { mount() {} }), /needs mount\(container\) and unmount\(\)/);

  // Opening it closes the analysis that was open, and no analysis is the active one.
  module.openMode('clustering');
  assert.equal(module.getOpenMode(), 'clustering');
  assert.deepStrictEqual(rows.map(row => row.header.expanded), ['false', 'false', 'false', 'true', 'false']);
  assert.deepStrictEqual(drawn, ['clustering:mount', 'clustering:shown']);
  assert.deepStrictEqual(region('clustering').children, ['clustering form']);
  assert.deepStrictEqual(calls, ['clear']);
  assert.equal(module._analysisMode, null);

  // It is the open row of the exported state, with no mode of its own; the analysis made before stays.
  const state = module.exportSessionState();
  assert.deepStrictEqual(state, { openMode: 'clustering', modes: { simple: { settings: { selectedPages: [], marker: 'simple-default' }, result: null } } });

  // An analysis opened over it: the row is told it is out of sight, and stays mounted.
  module.openMode('differential');
  assert.deepStrictEqual(drawn, ['clustering:mount', 'clustering:shown', 'clustering:hidden']);
  assert.equal(module.getOpenMode(), 'differential');
  assert.equal(module._analysisMode, 'differential');

  // Restoring the state opens the row again (mounted once), as a click does.
  await module.importSessionState(await throughSession(state));
  assert.equal(module.getOpenMode(), 'clustering');
  assert.deepStrictEqual(drawn, ['clustering:mount', 'clustering:shown', 'clustering:hidden', 'clustering:shown']);
  assert.deepStrictEqual(module.exportSessionState(), state);

  // A row opened before its renderer arrived is mounted when it does.
  module.openMode('computed');
  assert.deepStrictEqual(region('computed').children, []);
  drawn.length = 0;
  module.registerRowRenderer('computed', rendererOf('computed'));
  assert.deepStrictEqual(drawn, ['computed:mount', 'computed:shown']);
  module.closeOpenMode();
  assert.equal(module.getOpenMode(), null);
  assert.deepStrictEqual(drawn, ['computed:mount', 'computed:shown', 'computed:hidden']);
  assert.throws(() => module.openMode('velocity'), /has no row "velocity"/);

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
  const place = { rect: { left: 1, top: 2, width: 300, height: 200 }, open: false };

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
  assert.deepStrictEqual(manager.exportWindowPlaces()[1], { rect: { left: 40, top: 40, width: 320, height: 240 }, open: true },
    'without a place, where a new window of its analysis opens');
  assert.throws(() => manager.createFromSessionDescriptor(descriptor, { rect: place.rect }), /must contain exactly/);
  assert.throws(() => manager.createFromSessionDescriptor({ ...descriptor, open: true }), /unexpected: open/, 'a window\'s fold is its place, not its analysis');

  calls.length = 0;
  await assert.rejects(
    manager.createFromSessionDescriptor({ ...descriptor, result: { kind: 'refused' } }),
    /result refused/,
  );
  assert.deepStrictEqual(calls, ['create:differential:saved', 'result:refused', 'close:window-3']);
  assert.throws(
    () => manager.createFromSessionDescriptor({ ...descriptor, result: undefined }),
    /must contain exactly|result must be null or an object/,
  );
  const { result: _omitted, ...withoutResult } = descriptor;
  assert.throws(() => manager.createFromSessionDescriptor(withoutResult), /must contain exactly/);
  assert.throws(() => manager.createFromSessionDescriptor({ ...descriptor, z: 3 }), /unexpected: z/);
});

/**
 * Every analysis that keeps a result, with one shown, a display option of it
 * changed (drawn again from what the result holds, no run), and the same
 * result as another run would have made it (`other`: one computed number of
 * the shown result moved).
 */
const RESULT_PARTS = [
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
    name: 'correlation', UI: CorrelationAnalysisUI,
    show: async (ui, move) => {
      const result = correlationResult();
      if (move) result.data[0].r = 0.5;
      await shown(ui, result);
    },
    // Correlation draws nothing again without a run: its plot's own options are what changes.
    display: null,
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
    dataLayer.state = { pointCount: 8, getDataMapping: () => ({ expression: 'X', geneNames: 'index' }), getDerivedResults: () => derived };
    dataLayer.ensureObsFieldLoaded = async () => ({ kind: 'category', codes: Uint8Array.from({ length: 8 }, (_, cell) => cell % CATEGORIES.length), categories: CATEGORIES, categoryCss: () => 'rgb(0,0,0)' });
    const ui = createUI(UI, dataLayer);
    if (UI === GenesPanelUI) ui._show = 'list';
    return ui;
  };
  assert.deepEqual(RESULT_PARTS.map(each => each.name).sort(), ANALYSIS_MODES.filter(mode => mode.options !== null).map(mode => mode.name).sort(),
    'every analysis with a Run button is held here');
  for (const { name, UI, show, display } of RESULT_PARTS) {
    const mode = ANALYSIS_MODES.find(each => each.name === name);
    const which = analysisPartMade({ type: 'analysis.run', params: { analysis: name } });
    assert.deepEqual(which, { analysis: name, in: 'panel' });
    // The analyses as a state holds them, with this one's result in the panel; as a value and as its stored shape.
    const valueOf = ui => ({ windows: [], docked: { openMode: mode.id, modes: { [mode.id]: { settings: {}, result: ui.exportResult() } } } });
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

    // Drawn again for a display option, or with a plot option of its expanded view: the same part.
    if (display !== null) {
      const before = ui.exportResult();
      ui.setOptions(display);
      await ui.whenSettled();
      assert.ok(sameValue(await partOf(ui), ran), `${name}: a display option leaves the part the same`);
      // Where the result keeps how it is drawn, the value did change: the part is what stayed.
      if (mode.computed !== null) assert.notDeepStrictEqual(ui.exportResult(), before, `${name}: its display option is kept in the result`);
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
    assert.equal(analysisPart({ windows: [], docked: { openMode: null, modes: { [mode.id]: { settings: {}, result: { kind: name, leftOut: true, provenance: null } } } } }, which), undefined);
    const inWindow = { analysis: name, in: 1 };
    assert.ok(sameValue(analysisPart({ windows: [{ modeId: mode.id, headerTitle: '', settings: {}, result: ui.exportResult() }], docked: null }, inWindow), await partOf(ui)));
    assert.equal(analysisPart({ windows: [{ modeId: 'another', headerTitle: '', settings: {}, result: ui.exportResult() }], docked: null }, inWindow), undefined);
  }
  // Only a run makes a result: every other step is compared whole.
  assert.equal(analysisPartMade({ type: 'analysis.markers.set', params: { options: {} } }), undefined);
});

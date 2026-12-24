/**
 * An analysis result records the expression values its genes were read
 * in as the analysis declares them (`form-based-analysis.js` `_valuesRead`),
 * not the app-wide setting:
 *
 * - a cell-level differential expression tests counts normalized and log1p
 *   whatever is shown (`DataLayer.testTransformOf`), to the target of
 *   Expression values (10,000 unless the person chose the median): its provenance records
 *   those values, its values line says so when they are not what is shown,
 *   and it goes stale only when they would change (the target), not when
 *   the plots' values do; a matrix that is not counts is tested as stored;
 * - a pseudobulk one sums raw counts whatever the setting: it records the
 *   values as stored, its header says so, and the setting changing leaves
 *   it current; its values line names the matrix, and where that holds no
 *   counts, which one does;
 * - a result says the matrix it read by its own name, however it was chosen:
 *   stale once a run would read another, current when only the choice's name
 *   changes;
 * - an analysis that reads no gene values (Composition) records none and is
 *   never stale on the setting;
 * - the values line under each form says the same declaration, in words of
 *   a known length, the values in full (a median's number) behind its (i);
 * - pseudobulk takes its samples' library sizes from the cells' stored
 *   totals of the matrix it sums: the file's total is the mapped matrix's,
 *   so a run on another matrix sums that matrix's counts instead.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { DataLayer } from '../assets/js/app/analysis/data/data-layer.js';
import { DEAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/de-analysis-ui.js';
import { CompositionUI } from '../assets/js/app/analysis/ui/analysis-types/composition-ui.js';
import { createCellIdentity } from '../assets/js/data/cell-identity.js';
import { describeProvenance, requireProvenance, staleReasons } from '../assets/js/app/analysis/shared/result-provenance.js';
import { RAW_VALUES, testTransform } from '../assets/js/data/expression-transform.js';
import { targetSumWords, transformShortWords, transformWords } from '../assets/js/data/expression-words.js';
import { heldCells } from './helpers/held-cells.mjs';

globalThis.HTMLElement ??= class HTMLElement {};

const NORMALIZED_LOG1P = Object.freeze({ normalize: true, log1p: true, target: { rule: 'fixed', sum: 10_000, cells: null } });

const DE_OPTIONS = Object.freeze({
  compare: 'categories', field: 'cluster', pageA: '', pageB: '',
  categoriesA: { mode: 'some', ids: ['a'] }, categoriesB: { mode: 'some', ids: ['b'] },
  within: 'all', withinField: '', withinCategories: { mode: 'all', ids: [] },
  matrix: 'mapped', replicates: '', paired: false, foldChange: 'auto',
});

/**
 * A UI of `Class` over a data layer whose Expression values are `page.setting` (X a counts matrix, unless
 * `page.counts` is false: it takes them; raw beside it where `page.raw` says whether it holds counts), its values
 * written as `page.reading` says (not logged, by its values, unless said).
 */
function analysisOn(Class, page) {
  const ui = Object.create(Class.prototype);
  const counts = () => page.counts !== false;
  const state = {
    cellIdentity: createCellIdentity({ nObs: 10, kept: null }),
    getDataMapping: () => ({ expression: page.mapped ?? 'X', log1p: page.log1p ?? {} }),
    getLog1pReading: () => page.reading ?? { log1p: false, by: 'values' },
    getMappingGroupChoices: () => [
      { value: 'X', label: 'X', counts: counts(), usable: true, mixed: page.mixed ?? null },
      ...(page.raw === undefined ? [] : [{ value: 'raw', label: 'raw.X', counts: page.raw, usable: true }]),
    ],
  };
  const matrices = Object.create(DataLayer.prototype);
  matrices.state = state;
  Object.assign(ui, {
    dataLayer: {
      state,
      matrixToRead: (matrix, automatic) => matrices.matrixToRead(matrix, automatic),
      resolveExpressionMatrix: matrix => matrices.resolveExpressionMatrix(matrix),
      matrixHoldsCounts: matrix => matrices.matrixHoldsCounts(matrix),
      matrixMixes: matrix => matrices.matrixMixes(matrix),
      expressionTransformOf: () => (counts() ? page.setting : RAW_VALUES),
      testTransformOf: () => testTransform(page.setting, { holdsCounts: counts(), modality: null }),
      foldChangeOf: (choice, matrix, transform) => matrices.foldChangeOf(choice, matrix, transform),
    },
    _chosenPages: [],
    _isDisplayOption: () => false,
    _scopesByVisibleCells: () => false,
  });
  return ui;
}

test('cell-level DE tests counts normalized and log1p whatever is shown, stale only when those values change; pseudobulk records raw counts and stays current', async () => {
  const page = { setting: RAW_VALUES };
  const ui = analysisOn(DEAnalysisUI, page);
  const cells = { ...DE_OPTIONS };
  const pseudobulk = { ...DE_OPTIONS, replicates: 'donor' };
  const recordedCells = await ui._currentProvenance(cells, null);
  const recordedPseudobulk = await ui._currentProvenance(pseudobulk, null);
  requireProvenance(structuredClone(recordedCells));
  requireProvenance(structuredClone(recordedPseudobulk));
  // Shown as stored, the counts are tested normalized to 10,000 and log1p (scanpy's and Seurat's tests' values).
  assert.equal(recordedCells.values, 'normalized-log1p');
  assert.equal(recordedPseudobulk.values, 'raw');
  // The values line says what the test reads, not what the plots show; the (i) names both.
  const tested = ui._valuesNote(cells);
  assert.equal(tested.text, `Values: ${transformShortWords(NORMALIZED_LOG1P)}`);
  assert.ok(tested.detail.startsWith(transformWords(NORMALIZED_LOG1P)), tested.detail);
  assert.ok(tested.detail.includes(targetSumWords(10_000)), tested.detail);
  assert.ok(tested.detail.includes(transformWords(RAW_VALUES)), tested.detail);

  // The person turns Normalize and log1p on: what the test reads is the same, so the result stays current.
  page.setting = NORMALIZED_LOG1P;
  assert.deepEqual(staleReasons(recordedCells, await ui._currentProvenance(cells, null)), []);
  assert.deepEqual(staleReasons(recordedPseudobulk, await ui._currentProvenance(pseudobulk, null)), [], 'pseudobulk sums raw counts whatever the setting');
  // log1p alone on the plots: the test still normalizes, to 10,000.
  page.setting = Object.freeze({ ...RAW_VALUES, log1p: true });
  assert.equal((await ui._currentProvenance(cells, null)).values, 'normalized-log1p');
  // A matrix that is not counts is tested as stored.
  page.counts = false;
  assert.equal((await ui._currentProvenance(cells, null)).values, 'raw');
  assert.equal(ui._valuesNote(pseudobulk).text, 'Values: averaged by sample', 'only counts are summed');
  assert.match(ui._valuesNote(pseudobulk).detail, /no matrix of the file is known to hold them/);
  // The counts are in another matrix: its (i) names it.
  page.raw = true;
  assert.match(ui._valuesNote(pseudobulk).detail, /raw\.X holds them/);
  delete page.raw;
  // Counts of one sample beside a log1p of another: both forms warn, and what is computed says so for good.
  page.mixed = [{ samples: ['control'], holds: 'counts' }, { samples: ['treated'], holds: 'log1p' }];
  for (const form of [cells, pseudobulk]) {
    const { text, detail, tone } = ui._valuesNote(form);
    assert.deepEqual([text, tone], ['Values: not of one kind', 'warning']);
    assert.match(detail, /^control holds counts, treated log1p values\. /);
    const kept = await ui._currentProvenance(form, null);
    requireProvenance(structuredClone(kept));
    assert.equal(describeProvenance(kept).values, 'raw values, not of one kind');
  }
  delete page.mixed;
  page.counts = true;
  assert.equal(ui._valuesNote(pseudobulk).text, 'Values: counts, summed by sample');
  page.setting = NORMALIZED_LOG1P;

  // A result computed now: its header says what it was computed on.
  const nowCells = await ui._currentProvenance(cells, null);
  const nowPseudobulk = await ui._currentProvenance(pseudobulk, null);
  assert.equal(describeProvenance(nowCells).values, 'normalized · log1p');
  assert.equal(describeProvenance(nowPseudobulk).values, 'raw values');

  // The values line says the same declaration: in a few words, the values in full behind its (i).
  const line = ui._valuesNote(cells);
  assert.ok(line.text.endsWith(transformShortWords(NORMALIZED_LOG1P)), line.text);
  assert.ok(line.detail.startsWith(transformWords(NORMALIZED_LOG1P)), line.detail);
  assert.deepEqual(ui._valuesNote(pseudobulk), ui._valuesRead(pseudobulk).note, 'an override says its own line');
  // Normalized to the median, the line keeps its words of a known length; the median's number is in its detail.
  page.setting = Object.freeze({ ...NORMALIZED_LOG1P, target: { rule: 'median', sum: 2471.5, cells: 1_000 } });
  const median = ui._valuesNote(cells);
  assert.equal(median.text, line.text);
  assert.ok(!median.text.includes(targetSumWords(2471.5)));
  assert.ok(median.detail.includes(targetSumWords(2471.5)), median.detail);
  // The person's own target is the test's: a result tested to 10,000 is stale.
  assert.equal((await ui._currentProvenance(cells, null)).values, 'normalized-log1p@2471.5');
  assert.equal(staleReasons(recordedCells, await ui._currentProvenance(cells, null)).length, 1);
});

test('before a run its values line says what a fold change makes of values that are not counts, and why; the line itself where they are only taken for logged ones', () => {
  const page = { setting: RAW_VALUES, counts: false };
  const ui = analysisOn(DEAnalysisUI, page);
  const note = (reading, options = {}) => {
    page.reading = reading;
    return ui._valuesNote({ ...DE_OPTIONS, ...options });
  };
  const e = { log1p: { base: null } };
  const assumed = note({ ...e, by: 'assumed' });
  assert.equal(assumed.text, 'Values: log1p (assumed)');
  assert.match(assumed.detail, /does not say whether they are logged.*as scanpy takes them.*undoes a log1p in base e.*set Values to log1p or As stored in Session › Data mapping/);
  for (const [reading, options, said] of [
    [{ ...e, by: 'record' }, {}, /undoes their log1p \(base e, recorded in the file\)/],
    [{ log1p: { base: 2 }, by: 'values' }, {}, /undoes their log1p \(base 2, shown by the values\)/],
    [{ ...e, by: 'set' }, {}, /undoes their log1p \(base e, set in Data mapping\)/],
    [{ log1p: false, by: 'values' }, {}, /log2 ratio of their means, no log1p undone: they are not logged\./],
    [{ log1p: null, by: 'negative' }, {}, /no log1p undone: some are below 0/],
    [{ log1p: false, by: 'set' }, {}, /no log1p undone: set to As stored in Data mapping\./],
    [{ ...e, by: 'assumed' }, { foldChange: 'stored' }, /no log1p undone\./],
    [{ log1p: null, by: 'negative' }, { foldChange: 'log1p' }, /undoes their log1p \(base e, as chosen\)/],
  ]) {
    const { text, detail } = note(reading, options);
    assert.equal(text, /undoes their log1p/.test(detail) ? 'Values: log1p' : 'Values: as stored', JSON.stringify(reading));
    assert.match(detail, said);
  }
  // Values not read yet, and samples of several groups, whose change is no fold change of means: nothing is said of one.
  assert.doesNotMatch(note({ log1p: null, by: null }).detail, /log1p undone|undoes/);
  assert.doesNotMatch(note({ ...e, by: 'assumed' }, { compare: 'any', replicates: 'donor' }).detail, /undoes/);
  // Averaged by sample, two groups' fold change is of the means all the same.
  const samples = note({ ...e, by: 'assumed' }, { replicates: 'donor' });
  assert.equal(samples.text, 'Values: averaged by sample');
  assert.match(samples.detail, /undoes a log1p in base e/);
  // Counts are logged by the test itself.
  page.counts = true;
  assert.doesNotMatch(note({ log1p: false, by: 'values' }).detail, /undoes|undone/);
});

test('a result left to Automatic says the matrix it read: stale once another would be read, current when the same one is only named', async () => {
  const page = { setting: RAW_VALUES, counts: false, raw: true };
  const ui = analysisOn(DEAnalysisUI, page);
  const samples = { ...DE_OPTIONS, matrix: 'auto', replicates: 'donor' };
  const now = options => ui._currentProvenance(options, null);
  const recorded = await now(samples);
  assert.equal(recorded.options.matrix, 'raw');
  assert.equal(ui._valuesNote(samples).text, 'Values: counts, summed by sample');
  assert.match(ui._valuesNote(samples).detail, /^The counts of raw\.X, /, 'the matrix is in the (i): its name may be of any length');
  assert.deepEqual(staleReasons(recorded, await now({ ...samples, matrix: 'raw' })), []);
  assert.deepEqual(staleReasons(recorded, await now({ ...samples, matrix: 'mapped' })), ['The expression matrix changed since this result (raw.X then, X now).']);
  // Cells tested one by one read the mapped matrix.
  const cells = await now({ ...samples, replicates: '' });
  assert.equal(cells.options.matrix, 'X');
  // The person says raw holds no counts: a run would average X.
  page.raw = false;
  assert.deepEqual(staleReasons(recorded, await now(samples)), ['The expression matrix changed since this result (raw.X then, X now).']);
  // raw mapped, the same counts are read.
  Object.assign(page, { raw: true, mapped: 'raw' });
  assert.equal((await now(samples)).options.matrix, 'raw');
  assert.equal(ui._matrixOf(samples), 'mapped');
});

test('how its matrix\'s values are read puts a result out of date where its change undoes a log1p, and no other', async () => {
  const changed = ['The data mapping changed since this result.'];
  for (const [Class, options, said] of [
    [DEAnalysisUI, DE_OPTIONS, changed],
    [CompositionUI, { cellTypes: 'cluster', samples: 'donor', condition: '', cells: 'all' }, []],
  ]) {
    const page = { setting: RAW_VALUES, counts: false, log1p: { X: { base: null } } };
    const ui = analysisOn(Class, page);
    const recorded = await ui._currentProvenance({ ...options }, null);
    page.log1p = { X: { base: null }, 'layer:other': { base: 2 } };
    assert.deepEqual(staleReasons(recorded, await ui._currentProvenance({ ...options }, null)), [], 'another matrix than the one it read');
    page.log1p = {};
    assert.deepEqual(staleReasons(recorded, await ui._currentProvenance({ ...options }, null)), said);
  }
});

test('an analysis that reads no gene values records none and is never stale on Expression values', async () => {
  const page = { setting: RAW_VALUES };
  const ui = analysisOn(CompositionUI, page);
  const options = { cellTypes: 'cluster', samples: 'donor', condition: '', cells: 'all' };
  const recorded = await ui._currentProvenance(options, null);
  requireProvenance(structuredClone(recorded));
  assert.equal(recorded.values, null);
  assert.equal(describeProvenance(recorded).values, null);
  page.setting = NORMALIZED_LOG1P;
  assert.deepEqual(staleReasons(recorded, await ui._currentProvenance(options, null)), []);
  assert.equal(ui._valuesRead(options), null);
});

test('pseudobulk on the mapped matrix takes the stored total; on another matrix of counts it sums that matrix\'s, never the mapped one\'s total', async () => {
  const n = 4;
  const read = [];
  // A data layer over a dataset mapping X, with a counts layer beside it and the file's total_counts (of X).
  const dataLayer = Object.create(DataLayer.prototype);
  dataLayer.state = {
    pointCount: n,
    getDataMapping: () => ({ expression: 'X' }),
    getLog1pReading: () => ({ log1p: false, by: 'values' }),
    getMappingGroupChoices: () => [{ value: 'X', counts: true, usable: true }, { value: 'layer:counts', counts: true, usable: true, label: 'counts' }],
    storedCellTotals: () => null,
    libraryTotalCandidates: () => ({ positions: new Map([['UMI count', 1], ['total_counts', 0]]), candidates: ['UMI count', 'total_counts'] }),
    namedTotalsAgree: async key => (key === 'total_counts' ? { agrees: true } : { agrees: false, why: 'short', cells: n, of: n }),
    ensureFieldLoaded: async index => {
      read.push(index);
      return { values: Float32Array.of(10, 20, 30, 40) };
    },
  };
  const ran = [];
  const ui = Object.create(DEAnalysisUI.prototype);
  Object.assign(ui, {
    dataLayer,
    _options: null,
    _resolveGroups: () => ({ groups: [{ name: 'a', cells: [0, 1] }, { name: 'b', cells: [2, 3] }] }),
    _helperController: () => ({ genesToTest: async () => ['g'] }),
    _samplesOf: () => ({ fields: { replicates: { name: 'donor' }, number: null, covariates: [], categories: null }, designs: [], of: 1 }),
    _getOptionsContext: () => ({}),
    multiVariableAnalysis: { differentialAcrossSamples: async request => { ran.push(request); return null; } },
    _isCurrentAnalysisRequest: () => true,
    _registerAnalysisInvalidationCleanup: () => {},
  });
  const options = { ...DE_OPTIONS, replicates: 'donor', method: 'wilcox', correction: 'bh', minCells: 1, minCellsPerSample: 7, filterByExpression: true };
  await ui._runAnalysisImpl({ ...options, matrix: 'mapped' }, 1, null, heldCells(4, { layer: dataLayer }));
  await ui._runAnalysisImpl({ ...options, matrix: 'layer:counts' }, 2, null, heldCells(4, { layer: dataLayer }));
  assert.equal(ran[0].cellTotals.field, 'total_counts');
  assert.deepEqual([...ran[0].cellTotals.totals], [10, 20, 30, 40]);
  assert.equal(ran[1].matrix, 'layer:counts');
  assert.equal(ran[1].cellTotals, null, 'the file\'s total_counts is of X: the counts layer\'s library sizes are its own sums');
  // The samples as the form asks for them.
  assert.deepEqual([ran[0].replicates.name, ran[0].replicates.minCellsPerSample, ran[0].replicates.filterByExpression, ran[0].question], ['donor', 7, true, 'groups']);
  assert.deepEqual(read, [0], 'the stored total is read for the mapped matrix only, and a column that is not the cells\' total never');
});

test('a test reads counts normalized and log1p: the mapped matrix when Expression values are offered for it, another matrix of counts not log1p already; else as stored', () => {
  const page = { setting: RAW_VALUES, offered: true };
  const dataLayer = Object.create(DataLayer.prototype);
  dataLayer.state = {
    getDataMapping: () => ({ expression: 'X', log1p: { 'layer:counts_log1p': { base: null } } }),
    getMappingGroupChoices: () => [
      { value: 'X', counts: true, usable: true },
      { value: 'layer:counts', counts: true, usable: true },
      // Whole numbers that the mapping reads as log1p: the state says they are no counts.
      { value: 'layer:counts_log1p', counts: false, usable: true },
      { value: 'layer:scaled', counts: false, usable: true },
    ],
    getExpressionTransform: () => page.setting,
    getShownExpressionTransform: () => (page.offered ? page.setting : RAW_VALUES),
    expressionTransformOffer: () => ({ offered: page.offered, reason: null }),
  };
  const keyOf = matrix => {
    const { normalize, log1p, target } = dataLayer.testTransformOf(matrix);
    return [normalize, log1p, target.sum];
  };
  for (const matrix of ['mapped', 'X', 'layer:counts']) assert.deepEqual(keyOf(matrix), [true, true, 10_000], matrix);
  assert.equal(dataLayer.testTransformOf('layer:counts_log1p'), RAW_VALUES, 'log1p already');
  assert.equal(dataLayer.testTransformOf('layer:scaled'), RAW_VALUES, 'not counts');
  // The person's median, normalizing or held while normalize is off: the test takes it, as a Compute method does.
  const median = Object.freeze({ rule: 'median', sum: 2471.5, cells: 1_000 });
  page.setting = Object.freeze({ normalize: false, log1p: true, target: median });
  assert.deepEqual(keyOf('mapped'), [true, true, 2471.5]);
  page.setting = Object.freeze({ normalize: true, log1p: false, target: median });
  assert.deepEqual(keyOf('mapped'), [true, true, 2471.5]);
  assert.deepEqual(keyOf('layer:counts'), [true, true, 2471.5]);
  // The mapped matrix not offered the transform (not counts, or log1p already): tested as stored.
  page.offered = false;
  assert.equal(dataLayer.testTransformOf('mapped'), RAW_VALUES);
  assert.deepEqual(keyOf('layer:counts'), [true, true, 2471.5]);
});

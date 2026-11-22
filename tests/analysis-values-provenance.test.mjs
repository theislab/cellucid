/**
 * An analysis result records the expression values its genes were read
 * in as the analysis declares them (`form-based-analysis.js` `_valuesRead`),
 * not the app-wide setting:
 *
 * - a cell-level differential expression reads the matrix in the values it
 *   is shown in: its provenance records them, and it goes stale when the
 *   person changes Expression values;
 * - a pseudobulk one sums raw counts whatever the setting: it records the
 *   values as stored, its header says so, and the setting changing leaves
 *   it current;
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
import { RAW_VALUES, targetSumWords, transformShortWords, transformWords } from '../assets/js/data/expression-transform.js';

globalThis.HTMLElement ??= class HTMLElement {};

const NORMALIZED_LOG1P = Object.freeze({ normalize: true, log1p: true, target: { rule: 'fixed', sum: 10_000, cells: null } });

const DE_OPTIONS = Object.freeze({
  compare: 'categories', field: 'cluster', pageA: '', pageB: '',
  categoriesA: { mode: 'some', ids: ['a'] }, categoriesB: { mode: 'some', ids: ['b'] },
  within: 'all', withinField: '', withinCategories: { mode: 'all', ids: [] },
  matrix: 'mapped', replicates: '', paired: false,
});

/** A UI of `Class` over a data layer whose Expression values are `page.setting` (a counts matrix: it takes them). */
function analysisOn(Class, page) {
  const ui = Object.create(Class.prototype);
  const state = { cellIdentity: createCellIdentity({ nObs: 10, kept: null }), getDataMapping: () => ({ expression: 'X' }) };
  Object.assign(ui, {
    dataLayer: { state, expressionTransformOf: () => page.setting },
    _selectedPages: new Set(),
    _isDisplayOption: () => false,
    _scopesByVisibleCells: () => false,
  });
  return ui;
}

test('cell-level DE records the values it read and goes stale when they change; pseudobulk records raw counts and stays current', async () => {
  const page = { setting: RAW_VALUES };
  const ui = analysisOn(DEAnalysisUI, page);
  const cells = { ...DE_OPTIONS };
  const pseudobulk = { ...DE_OPTIONS, replicates: 'donor' };
  const recordedCells = await ui._currentProvenance(cells, [], null);
  const recordedPseudobulk = await ui._currentProvenance(pseudobulk, [], null);
  requireProvenance(structuredClone(recordedCells));
  requireProvenance(structuredClone(recordedPseudobulk));
  assert.equal(recordedCells.values, 'raw');
  assert.equal(recordedPseudobulk.values, 'raw');

  // The person turns Normalize and log1p on.
  page.setting = NORMALIZED_LOG1P;
  assert.deepEqual(staleReasons(recordedCells, await ui._currentProvenance(cells, [], null)), [
    'The expression values changed since this result (raw values then, normalized · log1p now).',
  ]);
  assert.deepEqual(staleReasons(recordedPseudobulk, await ui._currentProvenance(pseudobulk, [], null)), [], 'pseudobulk sums raw counts whatever the setting');

  // A result computed now: its header says what it was computed on.
  const nowCells = await ui._currentProvenance(cells, [], null);
  const nowPseudobulk = await ui._currentProvenance(pseudobulk, [], null);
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
});

test('an analysis that reads no gene values records none and is never stale on Expression values', async () => {
  const page = { setting: RAW_VALUES };
  const ui = analysisOn(CompositionUI, page);
  const options = { cellTypes: 'cluster', samples: 'donor', condition: '', cells: 'all' };
  const recorded = await ui._currentProvenance(options, [], null);
  requireProvenance(structuredClone(recorded));
  assert.equal(recorded.values, null);
  assert.equal(describeProvenance(recorded).values, null);
  page.setting = NORMALIZED_LOG1P;
  assert.deepEqual(staleReasons(recorded, await ui._currentProvenance(options, [], null)), []);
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
    getMappingGroupChoices: () => [{ value: 'X', counts: true, usable: true }, { value: 'layer:counts', counts: true, usable: true, label: 'counts' }],
    storedCellTotals: () => ({ key: 'total_counts', over: null }),
    libraryTotalCandidates: () => ({ positions: new Map([['total_counts', 0]]), candidates: ['total_counts'] }),
    ensureFieldLoaded: async index => {
      read.push(index);
      return { values: Float32Array.of(10, 20, 30, 40) };
    },
  };
  const ran = [];
  const ui = Object.create(DEAnalysisUI.prototype);
  Object.assign(ui, {
    dataLayer,
    _resolveGroups: () => ({ a: { cells: [0, 1] }, b: { cells: [2, 3] } }),
    _helperController: () => ({ genesToTest: async () => ['g'], foldChangeOf: () => null }),
    _replicatesOf: () => ({ field: 'donor' }),
    multiVariableAnalysis: { differentialExpression: async request => { ran.push(request); return null; } },
    _isCurrentAnalysisRequest: () => true,
    _registerAnalysisInvalidationCleanup: () => {},
  });
  const options = { ...DE_OPTIONS, replicates: 'donor', method: 'pseudobulk-limma', correction: 'bh', minCells: 1 };
  await ui._runAnalysisImpl({ ...options, matrix: 'mapped' }, 1, null);
  await ui._runAnalysisImpl({ ...options, matrix: 'layer:counts' }, 2, null);
  assert.equal(ran[0].cellTotals.field, 'total_counts');
  assert.deepEqual([...ran[0].cellTotals.totals], [10, 20, 30, 40]);
  assert.equal(ran[1].matrix, 'layer:counts');
  assert.equal(ran[1].cellTotals, null, 'the file\'s total_counts is of X: the counts layer\'s library sizes are its own sums');
  assert.deepEqual(read, [0], 'the stored total is read for the mapped matrix only');
});

/**
 * The expression transform (Data mapping › Expression values,
 * `data/expression-transform.js`, its arithmetic in
 * `numerics/expression-values.js`), the cells' totals it divides by and
 * where they come from (`data/library-sizes.js`), the gene loader that shows it
 * (`state/managers/expression-values.js`), a run's values in the analysis
 * threads (`analysis/operations/task-values.js`) and the tests on them, held to
 * scanpy 1.11.5: `normalize_total(target_sum=1e4)`, `log1p` and both, then
 * `rank_genes_groups` (Wilcoxon and t-test) on the 8 × 5 matrix below, and
 * the median target and `normalize_total(target_sum=<it>)`
 * (`fixtures/analysis/scanpy-expression-transform.json`, written by
 * `scripts/generate-expression-transform-fixture.py`). The median target as
 * the state takes it, keeps it and the history compares it
 * (`state/domains/expression.js`) are here too. The proteins' centered log
 * ratio is held to Seurat 6.0.1's `NormalizeData(normalization.method =
 * "CLR", margin = 2)` (`fixtures/analysis/seurat-proteins.json`, written by
 * `scripts/generate-protein-reference.R`). A kernel that
 * writes the transform in line is held here to `transformValue`, a program
 * that normalises to `cellFactor` (by running it), and the summed totals to
 * the matrix pass's per-cell sum.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { EXPRESSION_TARGET_SUM, CLR_VALUES, DSB_VALUES, FIXED_TARGET, RAW_VALUES, STORED_SETTING, effectiveTransform, factorsOfCells, isRawValues, isStoredSetting, isValuesRecord, medianTargetOf, requireExpressionSetting, sameSetting, transformBlock, transformColumn, transformKey, transformRows, valuesRecord } from '../assets/js/data/expression-transform.js';
import { describeValues, geneValueLabel, refusedTotalsWords, targetSumWords, transformFormula, transformKeyWords, transformUnits, transformWords } from '../assets/js/data/expression-words.js';
import { createExpressionDomain, expressionPart, expressionPartRead } from '../assets/js/app/state/domains/expression.js';
import { computedTotalsOf } from '../assets/js/app/compute/computed-data.js';
import { METHODS } from '../assets/js/app/compute/methods/index.js';
import { VIEW_SHOWN } from '../assets/js/app/actions/definitions/params.js';
import { ANALYSIS_MODES, analysisModeNamed } from '../assets/js/app/analysis/options/analysis-modes.js';
import {
  cellFactor, cellFactorsInto, transformEntriesInto, transformRowsInto, transformValue,
} from '../assets/js/numerics/expression-values.js';
import { log1p } from '../assets/js/numerics/det-math.js';
import { sumOfRow } from '../assets/js/numerics/pass/sums.js';
import { inMemoryMatrix, streamOfMatrix } from '../assets/js/numerics/pass/blocks.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { HVG_PASS } from '../assets/js/numerics/programs/hvg-pass.js';
import { PCA_KRYLOV } from '../assets/js/numerics/programs/pca-krylov.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { assertSameRun } from './helpers/compare-program.mjs';
import { twin } from './helpers/numerics-twin.mjs';
import {
  cellLibrarySizes, factorsOf, keptLibrarySizes, rowLibrarySizes, totalsFieldsOf, totalsOfObsField, totalsSourceOf,
} from '../assets/js/data/library-sizes.js';
import { noteColumnForm, columnFormOf } from '../assets/js/data/column-forms.js';
import { FetchScheduler } from '../assets/js/data/fetch-scheduler.js';
import { beginCellsChange, beginCellsChangeOnceSettled } from '../assets/js/data/open-cells-work.js';
import { DataStateExpressionMethods, baseVarLoader, shownTransformOf } from '../assets/js/app/state/managers/expression-values.js';
import { clearCellScale, runScale, setCellScale, taskTransform, transformedTask } from '../assets/js/app/analysis/operations/task-values.js';
import { executeOperation } from '../assets/js/app/analysis/operations/operation-handlers.js';
import { OperationType } from '../assets/js/app/analysis/operations/operations.js';
import { createGroupSummaryContext, summarizeGenesByGroup } from '../assets/js/app/analysis/operations/group-expression-summary.js';
import { taskGenes } from '../assets/js/app/analysis/shared/gene-stream-runner.js';
import { DataLayer } from '../assets/js/app/analysis/data/data-layer.js';

const REFERENCE = JSON.parse(readFileSync(new URL('./fixtures/analysis/scanpy-expression-transform.json', import.meta.url), 'utf8'));
const SEURAT_CLR = JSON.parse(readFileSync(new URL('./fixtures/analysis/seurat-proteins.json', import.meta.url), 'utf8')).clr;

// 8 cells × 5 genes of raw counts; cells 0-3 are group A, 4-7 group B.
const X = [
  [0, 3, 10, 1, 0],
  [2, 0, 25, 0, 1],
  [1, 5, 4, 2, 0],
  [0, 1, 40, 0, 3],
  [5, 0, 2, 7, 0],
  [3, 2, 0, 9, 1],
  [0, 0, 6, 4, 2],
  [7, 1, 1, 12, 0],
];
const CELLS = X.length;
const GENES = X[0].length;
const TRANSFORMS = {
  normalized: requireExpressionSetting({ normalize: true, log1p: false, target: FIXED_TARGET, proteins: 'raw' }),
  log1p: requireExpressionSetting({ normalize: false, log1p: true, target: FIXED_TARGET, proteins: 'raw' }),
  'normalized-log1p': requireExpressionSetting({ normalize: true, log1p: true, target: FIXED_TARGET, proteins: 'raw' }),
};
const MEDIAN = REFERENCE.median;
/** `transform` normalized to a median of `sum` over `cells` cells. */
const toMedian = (transform, sum, cells) => requireExpressionSetting({ ...transform, target: medianTargetOf(sum, cells) });
const totals = X.map(row => row.reduce((sum, value) => sum + value, 0));
const column = gene => Float32Array.from(X, row => row[gene]);
const sparse = values => {
  const indices = Uint32Array.from([...values.keys()].filter(cell => values[cell] !== 0));
  return { length: values.length, indices, values: Float32Array.from(indices, cell => values[cell]) };
};
const dense = entries => {
  const out = new Float64Array(entries.length);
  entries.indices.forEach((cell, k) => { out[cell] = entries.values[k]; });
  return out;
};
const cellFactors = values => cellFactorsInto(values, EXPRESSION_TARGET_SUM, new Float32Array(values.length));
const close = (actual, expected, tolerance, what) => {
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${what}: ${actual} is not ${expected}`);
};

test('each transform of a gene, dense or its entries, is scanpy normalize_total(1e4) / log1p / both to 1e-6', () => {
  assert.equal(EXPRESSION_TARGET_SUM, 10_000);
  const factors = cellFactors(Float64Array.from(totals));
  for (const [key, transform] of Object.entries(TRANSFORMS)) {
    const expected = REFERENCE.variants[key].values;
    for (let gene = 0; gene < GENES; gene++) {
      const of = transform.normalize ? factors : null;
      const fromDense = transformColumn(column(gene), of, transform.log1p);
      assert.ok(fromDense instanceof Float32Array);
      const fromEntries = dense(transformColumn(sparse(column(gene)), of, transform.log1p));
      for (let cell = 0; cell < CELLS; cell++) {
        close(fromDense[cell], expected[cell][gene], 1e-6, `${key}: cell ${cell} gene ${gene} (dense)`);
        close(fromEntries[cell], expected[cell][gene], 1e-6, `${key}: cell ${cell} gene ${gene} (entries)`);
      }
    }
  }
});

test('zeros stay zero, a cell not read stays not read, a total of 0 keeps its zeros; the input is never written', () => {
  const factors = cellFactors(Float64Array.of(0, NaN, 5, 10));
  assert.deepEqual([...factors.slice(0, 1)], [0]);
  assert.ok(Number.isNaN(factors[1]));
  assert.equal(transformValue(0, NaN, true), 0);
  assert.ok(Number.isNaN(transformValue(NaN, 2, true)));
  assert.ok(Number.isNaN(transformValue(3, NaN, false)));
  const values = Float32Array.of(0, 0, 5, NaN);
  const out = transformColumn(values, factors, true);
  assert.deepEqual([...out.slice(0, 2)], [0, 0]);
  close(out[2], Math.log1p(10_000), 1e-7, 'one cell of total 5 holding 5');
  assert.ok(Number.isNaN(out[3]));
  assert.ok(Number.isNaN(values[3]) && values[2] === 5);
  // Rows of a gene read for cells added: their own factors, from `from`.
  const rows = transformRows(Float32Array.of(5, 0), 2, factors, false);
  assert.deepEqual([...rows], [10_000, 0]);
  assert.throws(() => transformRows(Float32Array.of(1, 1), 3, factors, false), RangeError);
  assert.throws(() => transformColumn(Float32Array.of(1, 2, 3, 4, 5), factors, false), RangeError);
});

test('a block of genes in a cell subset is transformed by those cells\' factors, by position', () => {
  const factors = cellFactors(Float64Array.from(totals));
  const cells = Uint32Array.of(1, 2, 5, 6);
  const pointers = [0];
  const cellIndex = [];
  const values = [];
  for (let gene = 0; gene < GENES; gene++) {
    cells.forEach((cell, position) => {
      if (X[cell][gene] !== 0) { cellIndex.push(position); values.push(X[cell][gene]); }
    });
    pointers.push(cellIndex.length);
  }
  for (const [key, transform] of Object.entries(TRANSFORMS)) {
    const block = { pointers: Float64Array.from(pointers), cellIndex: Int32Array.from(cellIndex), values: Float32Array.from(values) };
    const out = transformBlock(block, transform.normalize ? factorsOfCells(factors, cells) : null, transform.log1p);
    out.cellIndex.forEach((position, k) => {
      const gene = out.pointers.findIndex(pointer => pointer > k) - 1;
      close(out.values[k], REFERENCE.variants[key].values[cells[position]][gene], 1e-6, `${key}: subset position ${position}`);
    });
    assert.equal(block.values[0], values[0], 'the block read is left as it is');
  }
});

test('words, units, keys and what a result keeps', () => {
  assert.equal(requireExpressionSetting({ normalize: false, log1p: false, target: { rule: 'fixed', sum: 10_000, cells: null }, proteins: 'raw' }), STORED_SETTING);
  assert.throws(() => requireExpressionSetting({ normalize: false, log1p: false, target: FIXED_TARGET }), TypeError, 'a setting without the proteins\' values is refused');
  assert.throws(() => requireExpressionSetting({ ...STORED_SETTING, proteins: 'tpm' }), TypeError);
  assert.throws(() => requireExpressionSetting({ normalize: true }), TypeError);
  assert.throws(() => requireExpressionSetting({ normalize: 1, log1p: false, target: FIXED_TARGET, proteins: 'raw' }), TypeError);
  for (const target of [
    { rule: 'fixed', sum: 2471.5, cells: null }, { rule: 'fixed', sum: 10_000, cells: 3 }, { rule: 'median', sum: 0, cells: 3 },
    { rule: 'median', sum: Infinity, cells: 3 }, { rule: 'median', sum: 2, cells: 0 }, { rule: 'median', sum: 2, cells: 1.5 },
    { rule: 'median', sum: 2, cells: null }, { rule: 'mean', sum: 2, cells: 1 }, { rule: 'median', sum: 2 },
  ]) {
    assert.throws(() => requireExpressionSetting({ normalize: true, log1p: false, target, proteins: 'raw' }), TypeError, JSON.stringify(target));
  }
  assert.equal(effectiveTransform(TRANSFORMS.log1p, { holdsCounts: false, modality: null }), RAW_VALUES);
  assert.deepEqual(Object.values(TRANSFORMS).map(transformKey), ['normalized', 'log1p', 'normalized-log1p']);
  assert.deepEqual(Object.values(TRANSFORMS).map(transformWords), ['Normalized', 'log1p', 'Normalized · log1p']);
  assert.deepEqual([RAW_VALUES, ...Object.values(TRANSFORMS)].map(transformUnits), [null, 'norm.', 'log1p', 'log1p(norm.)']);
  const record = valuesRecord(TRANSFORMS['normalized-log1p'], { source: "obs['total_counts'] (over all genes)", field: 'total_counts' });
  assert.equal(record.field, 'total_counts');
  assert.equal(isValuesRecord(record), true);
  assert.equal(isValuesRecord({ ...record, field: '' }), false);
  assert.equal(isValuesRecord(null), true);
  assert.equal(isValuesRecord({ normalize: false, log1p: false, totals: null, field: null, target: null }), false);
  assert.equal(isValuesRecord({ normalize: true, log1p: true, totals: 'x', field: null }), false, 'a record names its target');
  assert.equal(describeValues(record), "ln(1 + x · 10,000 / cell total), cell totals from obs['total_counts'] (over all genes)");
  assert.equal(describeValues(valuesRecord(TRANSFORMS.log1p, null)), 'ln(1 + x)');
  assert.match(describeValues(null, { counts: true }), /raw counts as stored/);
  assert.equal(valuesRecord(RAW_VALUES, null), null);
  // Proteins by dsb are values as stored, which a result says all the same; nothing else of that target is a record.
  const dsb = valuesRecord(DSB_VALUES, null);
  assert.deepEqual(dsb, { normalize: false, log1p: false, totals: null, field: null, target: { rule: 'dsb', sum: 1, cells: null } });
  assert.deepEqual([isValuesRecord(dsb), isValuesRecord({ ...dsb, log1p: true }), isRawValues(DSB_VALUES)], [true, false, true]);
  assert.match(describeValues(dsb), /^DSB: standard deviations above/);
  assert.equal(geneValueLabel('CD4', dsb), 'CD4 · DSB');
  assert.throws(() => valuesRecord(TRANSFORMS.normalized, null), { code: 'normalized-totals-source' });
  assert.throws(() => valuesRecord(TRANSFORMS.normalized, { source: 'x' }), { code: 'normalized-totals-source' }, 'it says whether an obs column held the totals');
});

test('a median target: its own key, words, formula and record; held while normalize is off, changing no value then', () => {
  const median = toMedian(TRANSFORMS['normalized-log1p'], 2471.5, 40_000);
  assert.equal(transformKey(median), 'normalized-log1p@2471.5');
  assert.equal(transformKey(toMedian(TRANSFORMS.normalized, 10_000, 3)), 'normalized', 'a median of exactly 10,000 gives the fixed values');
  assert.equal(transformWords(median), 'Normalized to the median (2,471.5) · log1p');
  assert.equal(transformFormula(median), 'ln(1 + x · 2,471.5 / cell total)');
  assert.equal(transformUnits(median), 'log1p(norm.)');
  assert.deepEqual([targetSumWords(10_000), targetSumWords(1_234_567.25), targetSumWords(14.5)], ['10,000', '1,234,567.25', '14.5']);
  // Every key is read back to the same words, and nothing else is a key.
  for (const transform of [RAW_VALUES, CLR_VALUES, DSB_VALUES, ...Object.values(TRANSFORMS), median, toMedian(TRANSFORMS.normalized, 14.5, 8)]) {
    assert.equal(transformKeyWords(transformKey(transform)), transformWords(transform));
  }
  for (const text of ['normalized@10000', 'raw@3', 'normalized@-1', 'normalized@1e3', 'normalized@01', 'scaled', null]) {
    assert.equal(transformKeyWords(text), null, String(text));
  }
  // Held while normalize is off: the same values (one key), another setting.
  const held = toMedian(TRANSFORMS.log1p, 2471.5, 40_000);
  assert.equal(transformKey(held), transformKey(TRANSFORMS.log1p));
  assert.equal(sameSetting(held, TRANSFORMS.log1p), false);
  assert.equal(isRawValues(toMedian(STORED_SETTING, 2471.5, 40_000)), true);
  assert.notEqual(toMedian(STORED_SETTING, 2471.5, 40_000), STORED_SETTING);
  const record = valuesRecord(median, { source: 'the sum of its 5 genes of X', field: null });
  assert.deepEqual(record, { normalize: true, log1p: true, totals: 'the sum of its 5 genes of X', field: null, target: { rule: 'median', sum: 2471.5, cells: 40_000 } });
  assert.equal(isValuesRecord(record), true);
  assert.equal(describeValues(record), 'ln(1 + x · 2,471.5 / cell total), cell totals from the sum of its 5 genes of X, 2,471.5 the median total of 40,000 cells');
  assert.deepEqual(valuesRecord(held, null), { normalize: false, log1p: true, totals: null, field: null, target: null });
});

test('the median is numpy\'s median of the totals above 0, and the values normalized to it are scanpy\'s to 1e-6', async () => {
  // scanpy's own target_sum=None takes another median on a CSR matrix than on a dense one; Cellucid freezes one number.
  assert.notEqual(MEDIAN.scanpy_median_csr, MEDIAN.scanpy_median_dense);
  const { state } = fakeState({ counts: MEDIAN.counts });
  state.obsData = { fields: [] };
  const target = await state.medianTarget();
  assert.deepEqual(target, { rule: 'median', sum: MEDIAN.median, cells: MEDIAN.cells });
  assert.ok(Object.is(target.sum, MEDIAN.median), 'exactly numpy\'s');
  const factors = cellFactorsInto(Float64Array.from(MEDIAN.totals), target.sum, new Float32Array(MEDIAN.totals.length));
  for (const [key, log1pToo] of [['normalized', false], ['normalized-log1p', true]]) {
    for (let gene = 0; gene < GENES; gene++) {
      const values = transformColumn(Float32Array.from(MEDIAN.counts, row => row[gene]), factors, log1pToo);
      values.forEach((value, cell) => close(value, MEDIAN[key][cell][gene], 1e-6, `${key} to the median: cell ${cell} gene ${gene}`));
    }
  }
});

test('where a median is taken: a stored total over every cell of the file, else a computed total over more cells, else the open cells\' totals', async () => {
  // A stored total, read past the open cells (a subsample of 8 of 12 cells).
  const fileTotals = Float64Array.of(...totals, 0, NaN, 100, 200);
  const asked = [];
  const stored = fakeState({ stored: { field: 'total_counts', over: 'all genes' } });
  stored.state.cellIdentity = { nOriginal: 12 };
  stored.state.provideFileObsValues(async key => { asked.push(key); return fileTotals; });
  assert.equal(stored.state.medianCellsNow(), 12);
  const fromFile = await stored.state.medianTarget();
  const above = [...fileTotals].filter(total => total > 0).sort((a, b) => a - b);
  assert.deepEqual(fromFile, { rule: 'median', sum: (above[4] + above[5]) / 2, cells: 10 }, 'the zero total and the cell of no total left out');
  assert.deepEqual(asked, ['total_counts']);
  assert.equal(stored.reads.sparse, 0, 'no gene is summed');
  // No stored total: the transform's totals over the open cells genes are read for, summed once (heavy, asked first).
  const summed = fakeState();
  summed.state.obsData = { fields: [] };
  summed.state.cellIdentity = { nOriginal: 12 };
  summed.state.provideFileObsValues(async () => assert.fail('nothing is read over the file'));
  const heavy = [];
  const fromOpen = await summed.state.medianTarget({ heavy: async estimate => { heavy.push(estimate.what); } });
  assert.deepEqual(fromOpen, { rule: 'median', sum: 14.5, cells: CELLS });
  assert.equal(heavy.length, 1);
  assert.equal(summed.reads.sparse, GENES);
  // A computed total of the mapped matrix over more cells (QC metrics on every cell of the file) is taken over them;
  // one of another matrix, or over fewer cells, is not.
  summed.state.adoptComputedTotals([
    { key: 'total_counts', expression: 'X', modality: null, cells: 12 },
    { key: 'total_counts_2', expression: 'layer:counts', modality: null, cells: 12 },
    { key: 'total_counts_3', expression: 'X', modality: null, cells: 4 },
  ]);
  summed.state.provideFileObsValues(async key => { asked.push(key); return fileTotals; });
  assert.equal(summed.state.medianCellsNow(), 12);
  assert.deepEqual(await summed.state.medianTarget(), fromFile);
  assert.deepEqual(asked.slice(-1), ['total_counts']);
  // No cell with a total above 0: refused, saying why.
  const empty = fakeState({ counts: [[0, 0, 0, 0, 0], [0, 0, 0, 0, 0]] });
  empty.state.obsData = { fields: [] };
  await assert.rejects(empty.state.medianTarget(), { code: 'cell-totals-no-median' });
});

test('a frozen median: more cells read keep it and the cells shown before; a restore onto another subsample keeps the number', async () => {
  const { state, base, descriptors } = fakeState();
  state.obsData = { fields: [] };
  state.getGeneSample = () => ({ cells: 6 });
  const target = await state.medianTarget();
  assert.equal(target.cells, 6, 'taken over the cells genes are read for');
  const shownLoader = state.shownVarLoader(base, toMedian(TRANSFORMS.normalized, target.sum, target.cells), { lineage: state.matrixLineage(state.dataMapping, descriptors) });
  const before = (await shownLoader(descriptors[2])).values.slice(0, 6);
  // Genes read for every cell now: the rows added come in the same target, the rows shown before are unchanged.
  state.getGeneSample = () => null;
  const rows = await shownLoader.readRows(descriptors[2], [6, 8]);
  [...rows].forEach((value, k) => assert.ok(Object.is(value, Math.fround(X[6 + k][2] * Math.fround(target.sum / totals[6 + k])))));
  const after = (await shownLoader(descriptors[2])).values;
  assert.deepEqual([...after.slice(0, 6)], [...before]);
  assert.equal(shownTransformOf(shownLoader).target.sum, target.sum);
  // A saved state put back (another subsample open, another median there): its own number, never taken anew.
  const restored = [];
  const domain = createExpressionDomain({
    state: { getExpressionTransform: () => TRANSFORMS.normalized, setExpressionTransform: async value => { restored.push(value); } },
    refreshUi: () => {},
  });
  const saved = { normalize: true, log1p: false, target: { rule: 'median', sum: 2471.5, cells: 40_000 }, proteins: 'raw' };
  await domain.restore(saved);
  assert.deepEqual(restored, [saved]);
  assert.deepEqual(domain.absent(), { ...STORED_SETTING, target: { ...STORED_SETTING.target } });
  assert.deepEqual(domain.describe(STORED_SETTING, saved), ['Expression values: normalized to the median (2,471.5, of 40,000 cells)']);
  assert.deepEqual(domain.describe(saved, { ...STORED_SETTING, proteins: 'clr' }), ['Expression values: raw values; proteins CLR (was normalized to the median (2,471.5, of 40,000 cells))']);
  await assert.rejects(domain.restore({ normalize: true, log1p: false }), TypeError);
});

test('a computation\'s step reads the target alone, whatever hides cells: the switches leave it up to date, another target makes it out of date; what follows the cells the view shows reads the whole value while a gene\'s range hides some', () => {
  const nothing = () => undefined;
  for (const method of METHODS) assert.deepEqual(expressionPartRead({ type: method.action, found: nothing }), { part: 'target' }, method.action);
  assert.equal(expressionPartRead({ type: 'expression.transform.set', found: nothing, captures: [] }), undefined, 'any other step reads the whole value');
  assert.equal(expressionPartRead({ type: null, found: nothing, captures: [] }), undefined);
  // The visible cells as a step found them: the view in focus's filters, its cells hidden by hand.
  const visibleUnder = filters => domain => ({ views: { focus: 0 }, filters: { views: [filters] }, visibility: { views: [] }, mapping: null })[domain];
  const geneRange = { field: { source: 'var', key: 'CD3E' }, range: { min: 1, max: 2 } };
  const hidden = { field: { source: 'obs', key: 'cell_type' }, hidden: ['T cells'] };
  for (const method of METHODS) assert.deepEqual(expressionPartRead({ type: method.action, found: visibleUnder([hidden, geneRange]), captures: VIEW_SHOWN }), { part: 'target' }, method.action);
  const highlighted = filters => expressionPartRead({ type: 'highlight.category', found: visibleUnder(filters), captures: [] });
  assert.deepEqual([[hidden, geneRange], [hidden, { ...geneRange, off: true }], [hidden]].map(highlighted), [undefined, { part: 'none' }, { part: 'none' }]);
  const fixed = { normalize: false, log1p: false, target: { rule: 'fixed', sum: 10_000, cells: null } };
  const switched = { ...fixed, normalize: true, log1p: true };
  const median = { ...fixed, target: { rule: 'median', sum: 2471.5, cells: 40 } };
  assert.equal(expressionPart(fixed, { part: 'target' }), expressionPart(switched, { part: 'target' }));
  assert.notEqual(expressionPart(fixed, { part: 'target' }), expressionPart(median, { part: 'target' }));
  assert.equal(expressionPart(undefined, { part: 'target' }), undefined);
  // The genes' part and the proteins' part of the value each leave the other's steps up to date.
  const proteins = { ...switched, proteins: 'clr' };
  assert.deepEqual(expressionPart({ ...switched, proteins: 'raw' }, { part: 'genes' }), expressionPart(proteins, { part: 'genes' }));
  assert.deepEqual([expressionPart(switched, { part: 'proteins' }), expressionPart(proteins, { part: 'proteins' })], ['raw', 'clr']);
});

test('the values of a modality are normalized by its own totals, never by another\'s', async () => {
  const { state, reads } = fakeState();
  const rna = Float32Array.from(totals, total => total * 5);
  state.obsData = { fields: [{ key: 'nCount_RNA', kind: 'continuous', values: rna }] };
  state.getMappingCandidates = () => ({ modalities: [{ name: 'RNA' }, { name: 'ATAC' }] });
  state.dataMapping = { ...state.dataMapping, modality: 'ATAC' };
  assert.deepEqual(state.cellTotalsPlan(), { field: null, over: null, genes: GENES, refused: [], unasked: null });
  assert.deepEqual([...(await state.mappedLibrarySizes()).totals], totals, 'the counts of ATAC are not divided by the RNA\'s total');
  assert.equal(reads.sparse, GENES);
  state.dataMapping = { ...state.dataMapping, modality: 'RNA' };
  assert.deepEqual(await state.settledTotalsPlan(), { field: 'nCount_RNA', over: null, genes: 0, refused: [], unasked: null });
  assert.deepEqual([...(await state.mappedLibrarySizes()).totals], [...rna]);
  assert.equal(reads.sparse, GENES, 'no gene read');
});

test('an analysis\'s step reads of the expression values what its options read genes in: the target for a test of counts, none for values as stored, no gene or a test of proteins, the mapped modality\'s part as shown, whatever hides cells', () => {
  const gene = { type: 'gene_expression', key: 'CD3E' };
  const column = { type: 'continuous_obs', key: 'n_counts' };
  const target = { part: 'target' };
  const none = { part: 'none' };
  const read = /** @type {Array<[string, object, {part: string}]>} */ ([
    ['markers', {}, target], ['dotplot', {}, target],
    ['differential', { replicates: '' }, target], ['differential', { replicates: 'donor' }, none],
    ['signature', { method: 'mean' }, target], ['signature', { method: 'ucell' }, none],
    ['enrichment', { source: 'markers' }, target], ['enrichment', { source: 'differential' }, none], ['samples', {}, none], ['composition', {}, none], ['clones', {}, none], ['communication', {}, none], ['genome-heatmap', {}, none], ['compare', {}, none],
    ['correlation', { variableX: gene, variableY: column }, { part: 'genes' }], ['correlation', { variableX: column, variableY: column }, none],
  ]);
  assert.deepEqual([...new Set(read.map(([name]) => name))].sort(), ANALYSIS_MODES.filter(mode => mode.options !== null).map(mode => mode.name).sort(), 'every analysis with options');
  const range = { views: { focus: 0 }, filters: { views: [[{ field: { source: 'var', key: 'CD3E' }, range: { min: 1, max: 2 } }]] }, visibility: { views: [] }, mapping: null };
  for (const [name, options, part] of read) {
    const { id } = analysisModeNamed(name);
    const held = { settings: { options }, result: null };
    // Enrichment reads what the analysis it names read, the panel's.
    const sources = { genesPanel: { settings: { options: {} }, result: null }, differential: { settings: { options: { replicates: 'donor' } }, result: null } };
    const analysis = { windows: [{ modeId: id, ...held }], docked: { modes: { ...sources, [id]: held } } };
    const said = `${name} ${JSON.stringify(options)}`;
    const run = { type: 'analysis.run', params: { analysis: name } };
    assert.deepEqual(expressionPartRead({ ...run, found: domain => ({ analysis })[domain] }), part, said);
    const ofProteins = { target: none, genes: { part: 'proteins' }, none }[part.part];
    assert.deepEqual(expressionPartRead({ ...run, found: domain => ({ analysis, mapping: { modality: 'prot' } })[domain] }), ofProteins, `${said} with the proteins mapped`);
    assert.deepEqual(expressionPartRead({ ...run, params: { analysis: name, in: 1 }, found: domain => ({ analysis })[domain] }), part, `${said} in a window`);
    assert.deepEqual(expressionPartRead({ ...run, found: () => undefined, left: domain => ({ analysis })[domain] }), part, `${said}, its first step`);
    assert.deepEqual(expressionPartRead({ type: 'analysis.window.copy', params: { window: 1 }, found: domain => ({ analysis })[domain] }), none, `${said}, its window copied: nothing is computed`);
    assert.deepEqual(expressionPartRead({ ...run, found: domain => ({ analysis, ...range })[domain], captures: VIEW_SHOWN }), part, `${said} on cells a gene's range decides`);
    assert.deepEqual(expressionPartRead({ type: 'analysis.open', params: { analysis: name }, found: domain => ({ analysis })[domain] }), none, `${said}, opened: nothing is computed`);
  }
  // A gene chosen by its modality is in that one's values, whichever is mapped; one of each reads the whole value.
  const correlated = (keys, modality) => expressionPartRead({
    type: 'analysis.run', params: { analysis: 'correlation' }, captures: [],
    found: domain => ({ analysis: { windows: [], docked: { modes: { correlation: { settings: { options: { variableX: { ...gene, key: keys[0] }, variableY: keys.length > 1 ? { ...gene, key: keys[1] } : column } }, result: null } } } }, mapping: { modality } })[domain],
  });
  assert.deepEqual(correlated(['prot:CD3'], 'rna'), { part: 'proteins' });
  assert.deepEqual(correlated(['rna:CD3E'], 'prot'), { part: 'genes' });
  assert.equal(correlated(['CD3E', 'prot:CD3'], 'rna'), undefined);
  // Quick and Detailed compute on their pages and fields as they are opened, in the values shown.
  assert.equal(expressionPartRead({ type: 'analysis.open', params: { analysis: 'detailed' }, found: () => undefined, captures: [] }), undefined);
});

test('a computed total is the cells\' totals of no matrix but one made with it, and a result names the totals it computed', async () => {
  // QC metrics' total_counts beside a stored n_counts: the stored one is the source; computed alone, the genes are summed.
  const { state, reads } = fakeState();
  state.obsData = { fields: [
    { key: 'total_counts', kind: 'continuous', values: Float32Array.from(totals, total => total * 5) },
    { key: 'n_counts', kind: 'continuous', values: Float32Array.from(totals) },
  ] };
  state.isComputedArray = (slot, key) => slot === 'obs' && key === 'total_counts';
  assert.deepEqual([...state.libraryTotalCandidates().positions.keys()], ['n_counts']);
  // A column of an obsm frame whose name reads as a total is no column of obs: never the totals.
  state.obsData.fields.unshift({ key: 'n[counts]', kind: 'continuous', obsm: { key: 'n', column: 'counts' }, values: Float32Array.from(totals) });
  assert.deepEqual(state.libraryTotalCandidates(), { positions: new Map([['n_counts', 2]]), candidates: ['n_counts'] });
  state.obsData.fields.shift();
  assert.deepEqual(await state.settledTotalsPlan(), { field: 'n_counts', over: null, genes: 0, refused: [], unasked: null });
  state.obsData.fields.pop();
  assert.deepEqual(state.cellTotalsPlan(), { field: null, over: null, genes: GENES, refused: [], unasked: null });
  const sizes = await state.mappedLibrarySizes();
  assert.deepEqual([...sizes.totals], totals, 'summed over the genes, not the computed column');
  assert.equal(reads.sparse, GENES);
  // The columns of a matrix's totals among computed results, by the key the page lists them under.
  const result = (method, keys, matrix, n) => ({
    id: method, method, asked: null, summary: null,
    recipe: { method, keys, scope: { cells: null, n }, inputs: [{ role: 'expression', ...matrix, from: { file: 'f' }, columns: null }] },
    elements: Object.entries(keys).map(([, key]) => ({ slot: 'obs', key, modality: matrix.modality, role: 'final', structure: 'obs.numbers', digest: 'd', about: null })),
  });
  assert.deepEqual(computedTotalsOf({ inputs: {}, results: [
    result('qc-metrics', { total_counts: 'total_counts_2', n_genes_by_counts: 'n_genes_by_counts_2' }, { slot: 'layers', key: 'counts', modality: 'rna' }, 900),
    result('leiden', { labels: 'leiden' }, { slot: 'X', key: null, modality: null }, 900),
  ] }), [{ key: 'rna:total_counts_2', expression: 'layer:counts', modality: 'rna', cells: 900, divides: false }]);
  // Counts without their ambient RNA are divided by the total written with them, once that is of every cell; nothing else is.
  const decontaminated = scope => {
    const made = result('decontx', { corrected_total: 'decontXcounts_total' }, { slot: 'X', key: null, modality: 'rna' }, 900);
    made.recipe.keys.corrected = 'decontXcounts';
    made.recipe.scope.cells = scope;
    return { ...made, elements: [...made.elements, { ...made.elements[0], slot: 'layers', key: 'decontXcounts', structure: 'layers.corrected' }] };
  };
  const [whole, some] = [null, 'a-digest'].map(scope => computedTotalsOf({ inputs: {}, results: [decontaminated(scope)] }));
  assert.deepEqual(whole, [{ key: 'rna:decontXcounts_total', expression: 'layer:decontXcounts', modality: 'rna', cells: 900, divides: true }]);
  assert.equal(some[0].divides, false);
  state.obsData.fields.push({ key: 'rna:decontXcounts_total', kind: 'continuous', values: Float32Array.from(totals) });
  state.isComputedArray = slot => slot === 'obs';
  state.adoptComputedTotals(some);
  assert.deepEqual(state.libraryTotalCandidates(), { positions: new Map(), candidates: [] });
  state.adoptComputedTotals(whole);
  assert.deepEqual(state.libraryTotalCandidates(), { positions: new Map([['rna:decontXcounts_total', 1]]), candidates: [] });
});

test('a column named like the cells\' totals that holds less than their genes is not taken for them: the plan says nothing before the file was asked, then what it answered; the values, their price and their median follow', async () => {
  const { state, reads } = fakeState();
  const told = [];
  state.redrawForTotalsKnown = () => told.push(state.cellTotalsPlan().unasked);
  const guide = Float32Array.from(totals, total => total / 100);
  state.obsData = { fields: [{ key: 'UMI count', kind: 'continuous', values: guide }, { key: 'ncounts', kind: 'continuous', values: Float32Array.from(totals, total => total * 2) }] };
  assert.deepEqual(state.cellTotalsPlan(), { field: null, over: null, genes: GENES, refused: [], unasked: 'ncounts' }, 'not known, and not named');
  assert.deepEqual(await state.settledTotalsPlan(), { field: 'ncounts', over: null, genes: 0, refused: [], unasked: null });
  assert.deepEqual([reads.asked, told], [['ncounts'], [null]], 'the best name agrees: no other is asked, and the legend is told once it is known');
  // The next name where the best one is of something else.
  const second = fakeState();
  second.state.obsData = { fields: [{ key: 'ncounts', kind: 'continuous', values: guide }, { key: 'nUMI', kind: 'continuous', values: Float32Array.from(totals) }] };
  assert.equal(await second.state.expressionTransformCost(TRANSFORMS.normalized), null, 'a column is read, no gene');
  const refused = { key: 'ncounts', why: 'short', cells: CELLS, of: CELLS };
  assert.deepEqual(second.state.cellTotalsPlan(), { field: 'nUMI', over: null, genes: 0, refused: [refused], unasked: null });
  assert.deepEqual([(await second.state.mappedLibrarySizes()).field, second.reads.sparse], ['nUMI', 0]);
  // None: every gene summed, at the price of that.
  const none = fakeState();
  none.state.obsData = { fields: [{ key: 'UMI count', kind: 'continuous', values: guide }] };
  assert.equal((await none.state.expressionTransformCost(TRANSFORMS.normalized)).genes, GENES);
  assert.equal((await none.state.expressionTransformCost({ target: 'median' })).genes, GENES, 'nor is a median taken of it');
  const sizes = await none.state.mappedLibrarySizes();
  assert.deepEqual([[...sizes.totals], sizes.field, sizes.refused], [totals, null, [{ ...refused, key: 'UMI count' }]]);
  // What an analysis's record says of its values, wherever it is read.
  assert.equal(sizes.source, `the sum of its ${GENES} genes of X (obs['UMI count'] holds less than the genes of ${CELLS} of the ${CELLS} cells looked at)`);
  assert.deepEqual(none.state.cellTotalsPlan().refused, [{ ...refused, key: 'UMI count' }]);
  assert.equal(refusedTotalsWords(sizes.refused), `obs['UMI count'] holds less than the genes of ${CELLS} of the ${CELLS} cells looked at`);
  assert.equal(refusedTotalsWords([{ key: 'n_counts', why: 'missing', cells: 1, of: CELLS }]), "obs['n_counts'] holds no total for 1 cell");
});

test('cells\' totals: the file\'s named column first, then a column named like one, else every gene once; cells added read alone', async () => {
  assert.equal(totalsOfObsField(Float32Array.of(1, NaN), 2), null);
  const base = { holder: {}, mapped: true, pointCount: CELLS, readTo: CELLS, matrixLabel: 'X', candidates: ['n_counts'], geneCount: GENES, agrees: async () => ({ agrees: true }) };
  // The file's record wins over a name ranked as a total.
  const named = await cellLibrarySizes({
    ...base, stored: { field: 'total_counts', over: 'all genes' },
    readObs: async key => (key === 'total_counts' ? Float32Array.from(totals, total => total * 3) : Float32Array.from(totals)),
    readGene: async () => assert.fail('no gene is read when a column holds the totals'),
    onGenes: () => assert.fail('and no pass is said'),
  });
  assert.equal(named.field, 'total_counts');
  assert.equal(named.source, "obs['total_counts'] (over all genes)");
  assert.deepEqual([...named.totals], totals.map(total => total * 3));
  // A column that is not totals (a NaN) is passed over; then the genes.
  let geneReads = 0;
  const holder = {};
  const options = {
    ...base, holder, stored: null, candidates: ['n_counts'], readObs: async () => Float32Array.of(1, NaN, 1, 1, 1, 1, 1, 1),
    readGene: async gene => { geneReads++; return sparse(column(gene)); },
  };
  // Both who wait are told how far the one pass is.
  const told = [[], []];
  const [first, second] = await Promise.all(told.map(list => cellLibrarySizes({ ...options, readTo: 6, onGenes: (done, of) => list.push(`${done}/${of}`) })));
  assert.deepEqual(told[1], ['0/5', '1/5', '2/5', '3/5', '4/5', '5/5']);
  assert.deepEqual(told[0].slice(-5), told[1].slice(-5));
  assert.equal(first, second);
  assert.equal(geneReads, GENES);
  assert.deepEqual([...first.totals.slice(0, 6)], totals.slice(0, 6));
  assert.ok(Number.isNaN(first.totals[6]) && Number.isNaN(factorsOf(first, EXPRESSION_TARGET_SUM)[7]));
  assert.equal(first.source, 'the sum of its 5 genes of X');
  // More cells read: only the cells added are summed, gene by gene in them.
  const asked = [];
  const readGenesInCells = async (genes, cells) => {
    asked.push([...cells]);
    const pointers = [0]; const cellIndex = []; const values = [];
    for (const gene of genes) {
      cells.forEach((cell, position) => { if (X[cell][gene] !== 0) { cellIndex.push(position); values.push(X[cell][gene]); } });
      pointers.push(cellIndex.length);
    }
    return { pointers: Float64Array.from(pointers), cellIndex: Int32Array.from(cellIndex), values: Float32Array.from(values) };
  };
  const grown = await cellLibrarySizes({ ...options, readTo: CELLS, readGenesInCells });
  assert.equal(geneReads, GENES, 'no gene is read whole again');
  assert.deepEqual(asked.flat(), [6, 7]);
  assert.deepEqual([...grown.totals], totals);
  // Rows of open cells added (the open cells grown in place): their own sums, kept.
  const kept = keptLibrarySizes(holder);
  const rowsHolder = {};
  const six = await cellLibrarySizes({ ...options, holder: rowsHolder, readTo: 6 });
  const rows = await rowLibrarySizes({ holder: rowsHolder, sizes: six, from: 6, to: 8, readObsRows: () => assert.fail(), geneCount: GENES, readGenesInCells, matrixLabel: 'X' });
  assert.deepEqual([...rows], totals.slice(6));
  assert.equal(keptLibrarySizes(rowsHolder).readTo, 8);
  assert.equal(kept.readTo, CELLS);
  assert.throws(() => cellLibrarySizes({ ...options, holder: null }), TypeError);
  assert.throws(() => cellLibrarySizes({ ...options, holder: {}, mapped: undefined }), TypeError);
});

test('a run that sums the cells\' totals first says so as a step of its job, counted like the genes it tests after', async () => {
  const said = [];
  const job = { id: 'job-1', step: text => { said.push(text); return job; }, items: (done, of, unit) => { said.push(`${done}/${of} ${unit}`); return job; } };
  const layer = Object.assign(Object.create(DataLayer.prototype), {
    testTransformOf: () => ({ normalize: true, log1p: true, target: FIXED_TARGET }),
    librarySizes: async (_matrix, { owner, onGenes }) => {
      assert.equal(owner, 'job-1', 'the reads are the job\'s');
      onGenes(2, GENES);
      return { totals: Float64Array.from(totals), field: null, over: null, genes: GENES, readTo: CELLS, source: 'the sum' };
    },
  });
  await layer.runValues('mapped', { job, test: true });
  assert.deepEqual(said, ['Adding up each cell\'s counts', '2/5 genes']);
});

test('where the totals come from is one rule: the mapped matrix\'s file record, then a name, else summed; another matrix always summed', async () => {
  const stored = { field: 'nCount_RNA', over: 'all genes' };
  const candidates = ['total_counts', 'nCount_RNA', 'n_counts'];
  assert.deepEqual(totalsFieldsOf({ mapped: true }, { stored, candidates }).map(field => [field.key, field.over]),
    [['nCount_RNA', 'all genes'], ['total_counts', null], ['n_counts', null]]);
  assert.deepEqual(totalsFieldsOf({ mapped: false }, { stored, candidates }), []);
  // Counts without their ambient RNA have totals of their own, mapped or not, and no other.
  for (const mapped of [true, false]) assert.deepEqual(totalsFieldsOf({ mapped, ownTotals: 'decontXcounts_total' }, { stored, candidates }), [{ key: 'decontXcounts_total', over: null, named: false }]);
  const asked = [];
  const holds = key => { asked.push(key); return key === 'total_counts'; };
  const named = [];
  const agrees = async key => { named.push(key); return { agrees: true }; };
  assert.deepEqual(await totalsSourceOf({ mapped: true }, { stored, candidates, holds, agrees }), { source: 'stored', key: 'total_counts', over: null, refused: [] });
  assert.deepEqual(asked, ['nCount_RNA', 'total_counts'], 'tried in order, stopping at the first that holds');
  assert.deepEqual(named, ['total_counts'], 'what the file names is its word: only a name is asked of the matrix');
  assert.deepEqual(await totalsSourceOf({ mapped: true }, { stored: null, candidates: [], holds, agrees }), { source: 'summed', refused: [] });
  assert.deepEqual(await totalsSourceOf({ mapped: false }, { stored, candidates, holds: async () => true, agrees }), { source: 'summed', refused: [] });
  const short = { agrees: false, why: 'short', cells: 255, of: 256 };
  assert.deepEqual(await totalsSourceOf({ mapped: true }, { stored: null, candidates, holds: () => true, agrees: async key => (key === 'total_counts' ? short : { agrees: true }) }),
    { source: 'stored', key: 'nCount_RNA', over: null, refused: [{ key: 'total_counts', why: 'short', cells: 255, of: 256 }] });
  // A matrix that is not the mapped one (a counts layer beside a normalized
  // X): a column named like a total is not read, the matrix is summed.
  let obsReads = 0;
  const layer = await cellLibrarySizes({
    holder: {}, mapped: false, pointCount: CELLS, readTo: CELLS, matrixLabel: "layers['counts']", stored: null,
    candidates: ['total_counts'], geneCount: GENES,
    readObs: async () => { obsReads++; return Float32Array.from(totals, total => total * 2); },
    readGene: async gene => sparse(column(gene)),
  });
  assert.equal(obsReads, 0);
  assert.equal(layer.field, null);
  assert.deepEqual([...layer.totals], totals);
  assert.equal(layer.source, "the sum of its 5 genes of layers['counts']");
});

test('a stored total with a gap is known by its values: once it is read the page names the sum, and what sums the matrix is asked about before a gene is read', async () => {
  for (const change of [{ normalize: true }, { target: 'median' }]) {
    const { state, reads } = fakeState({ stored: { field: 'total_counts', over: 'all genes' } });
    const [column] = state.obsData.fields;
    const values = Float32Array.from(totals, (total, cell) => (cell === 3 ? NaN : total));
    column.values = null;
    state.ensureFieldLoaded = async () => Object.assign(column, { values });
    assert.equal(state.cellTotalsPlan().field, 'total_counts', 'not read yet, the file\'s word is taken');
    assert.equal((await state.expressionTransformCost(change)).genes, GENES);
    assert.deepEqual([state.cellTotalsPlan().field, reads.sparse], [null, 0]);
    assert.deepEqual([...(await state.mappedLibrarySizes()).totals], totals);
  }
});

test('summed totals are the matrix pass\'s per-cell sums, bit for bit, read as entries or as dense columns', async () => {
  // Values whose float64 sum depends on the order of the additions.
  const cells = 40;
  const genes = 30;
  const values = Array.from({ length: cells }, (_, cell) => Float32Array.from({ length: genes }, (_, gene) => {
    const h = Math.imul(cell * 7919 + gene * 104729 + 1, 2654435761) >>> 0;
    return h % 3 === 0 ? 0 : Math.fround((h % 1_000_003) / 7.3 + (h % 5 === 0 ? 1e7 : 0.001));
  }));
  // A cell no gene measured has nothing to scale.
  values[3].fill(NaN);
  const geneColumn = gene => Float32Array.from(values, row => row[gene]);
  const expected = values.map(row => sumOfRow(row, 0, genes));
  for (const form of ['entries', 'dense']) {
    const sizes = await cellLibrarySizes({
      holder: {}, mapped: true, pointCount: cells, readTo: cells, matrixLabel: 'X', stored: null, candidates: [],
      readObs: async () => null, geneCount: genes,
      readGene: async gene => (form === 'entries' ? sparse(geneColumn(gene)) : geneColumn(gene)),
    });
    sizes.totals.forEach((total, cell) => assert.ok(Object.is(total, expected[cell]), `${form}: cell ${cell} ${total} is not ${expected[cell]}`));
  }
});

test('a cell of proteins is divided by the exponential of the mean of its ln(1 + x), read as entries or dense, all at once or grown: Seurat\'s centered log ratio to 1e-6', async () => {
  const { counts, withinCell } = SEURAT_CLR;
  const [cells, proteins] = [counts.length, counts[0].length];
  const columnOf = protein => Float32Array.from(counts, row => row[protein]);
  const readGenesInCells = async (genes, wanted) => {
    const cellIndex = []; const values = [];
    for (const gene of genes) wanted.forEach((cell, position) => { cellIndex.push(position); values.push(counts[cell][gene]); });
    return { cellIndex: Int32Array.from(cellIndex), values: Float32Array.from(values) };
  };
  const options = form => ({
    holder: {}, mapped: true, pointCount: cells, matrixLabel: 'X of prot', stored: { field: 'total_counts', over: 'all genes' }, candidates: ['nCount_ADT'],
    readObs: async () => assert.fail('no obs field holds it'), geneCount: proteins, readGenesInCells, clr: true,
    readGene: async protein => (form === 'entries' ? sparse(columnOf(protein)) : columnOf(protein)),
  });
  for (const form of ['entries', 'dense']) {
    const whole = await cellLibrarySizes({ ...options(form), readTo: cells });
    const factors = factorsOf(whole, CLR_VALUES.target.sum);
    for (let protein = 0; protein < proteins; protein++) {
      const shown = transformColumn(columnOf(protein), factors, CLR_VALUES.log1p);
      shown.forEach((value, cell) => close(value, withinCell[cell][protein], 1e-6, `${form}: protein ${protein} of cell ${cell}`));
    }
    assert.equal(whole.totals[cells - 1], 1, 'a cell without a count is divided by one: its values stay 0');
    // The open cells grown: the same numbers, from the cells added alone.
    const grown = options(form);
    const part = await cellLibrarySizes({ ...grown, readTo: 4 });
    const rows = await rowLibrarySizes({ holder: grown.holder, sizes: part, from: 4, to: cells, readObsRows: () => assert.fail(), geneCount: proteins, readGenesInCells, matrixLabel: 'X of prot', clr: true });
    assert.deepEqual([...rows], [...whole.totals.slice(4)]);
    assert.deepEqual([...keptLibrarySizes(grown.holder).totals], [...whole.totals]);
  }
});

test('proteins and hashtags take a setting of their own, whichever modality is mapped; no other matrix does', () => {
  const counts = modality => ({ holdsCounts: true, modality });
  const asked = requireExpressionSetting({ normalize: true, log1p: false, target: FIXED_TARGET, proteins: 'clr' });
  for (const modality of ['prot', 'ADT', 'Antibody Capture', 'hto']) {
    assert.equal(effectiveTransform(asked, counts(modality)), CLR_VALUES, modality);
    assert.equal(effectiveTransform({ ...asked, proteins: 'raw' }, counts(modality)), RAW_VALUES, `${modality}: never normalized to a total`);
    assert.equal(effectiveTransform(asked, { holdsCounts: false, modality }), RAW_VALUES);
  }
  for (const modality of [null, 'rna', 'atac']) assert.equal(transformKey(effectiveTransform(asked, counts(modality))), 'normalized', String(modality));
  assert.equal(transformKey(CLR_VALUES), 'clr');
  assert.deepEqual([transformWords(CLR_VALUES), transformKeyWords('clr')].map(words => /CLR/.test(words)), [true, true]);
  const record = valuesRecord(CLR_VALUES, { source: 'the mean over every protein of X', field: null });
  assert.equal(isValuesRecord(record), true);
  assert.equal(isValuesRecord({ ...record, log1p: false }), false);
  assert.equal(isStoredSetting(STORED_SETTING), true);
  assert.equal(isStoredSetting({ ...STORED_SETTING, proteins: 'clr' }), false);
  assert.equal(sameSetting(asked, { ...asked, proteins: 'raw' }), false);
});

test('a cell with a value of some genes and none of others has no summed total: refused once a batch shows it, the genes read once; an obs column of totals serves', async () => {
  let reads = 0;
  const geneOf = gene => Float32Array.from(X, (row, cell) => (gene === 2 && cell === 5 ? NaN : row[gene]));
  const options = {
    holder: {}, mapped: true, pointCount: CELLS, matrixLabel: 'X', stored: null, candidates: [], readObs: async () => null, geneCount: GENES,
    readGene: async gene => { reads++; return gene % 2 === 0 ? sparse(geneOf(gene)) : geneOf(gene); },
  };
  const refused = error => error.code === 'cell-totals-missing-values' && /genes of X/.test(error.message) && /total_counts/.test(error.message);
  await assert.rejects(cellLibrarySizes({ ...options, readTo: CELLS }), refused);
  assert.equal(reads, GENES);
  await assert.rejects(cellLibrarySizes({ ...options, readTo: CELLS }), refused);
  assert.equal(reads, GENES, 'what the matrix lacks is known');
  // The open cells before that one have every value, and the ones added are refused by their own reads.
  const sizes = await cellLibrarySizes({ ...options, readTo: 5 });
  assert.deepEqual([...sizes.totals.slice(0, 5)], totals.slice(0, 5));
  const readGenesInCells = async (genes, cells) => {
    const cellIndex = []; const values = [];
    for (const gene of genes) cells.forEach((cell, position) => { cellIndex.push(position); values.push(geneOf(gene)[cell]); });
    return { cellIndex: Int32Array.from(cellIndex), values: Float32Array.from(values) };
  };
  await assert.rejects(rowLibrarySizes({ holder: options.holder, sizes, from: 5, to: CELLS, readObsRows: () => assert.fail(), geneCount: GENES, readGenesInCells, matrixLabel: 'X' }), refused);
  const stored = await cellLibrarySizes({ ...options, holder: {}, readTo: CELLS, candidates: ['total_counts'], readObs: async () => Float32Array.from(totals), agrees: async () => ({ agrees: true }) });
  assert.equal(stored.field, 'total_counts');
});

test('a cell\'s factor is fround(sum / total), 0 for a total of 0, NaN for none; kept once a sizes and a sum', () => {
  assert.equal(cellFactor(7, 10_000), Math.fround(10_000 / 7));
  assert.equal(cellFactor(0, 10_000), 0);
  assert.ok(Number.isNaN(cellFactor(NaN, 10_000)) && Number.isNaN(cellFactor(-1, 10_000)));
  const out = new Float32Array(5).fill(-1);
  assert.equal(cellFactorsInto(Float64Array.of(4, 0), 2471.5, out), out, 'written into the array given');
  assert.deepEqual([...out], [Math.fround(2471.5 / 4), 0, -1, -1, -1]);
  assert.throws(() => cellFactorsInto(Float64Array.of(1, 2), 1, new Float32Array(1)), RangeError);
  const sizes = Object.freeze({ totals: Float64Array.from(totals) });
  assert.equal(factorsOf(sizes, EXPRESSION_TARGET_SUM), factorsOf(sizes, EXPRESSION_TARGET_SUM));
  assert.notEqual(factorsOf(sizes, 2471.5), factorsOf(sizes, EXPRESSION_TARGET_SUM));
  assert.deepEqual([...factorsOf(sizes, 2471.5)], totals.map(total => Math.fround(2471.5 / total)));
  // The arrays a kernel owns: written in place, nothing allocated.
  const rows = new Float32Array(3);
  assert.equal(transformRowsInto(Float32Array.of(2, 0, 5), 1, factorsOf(sizes, 10), false, rows), rows);
  assert.deepEqual([...rows], [Math.fround(2 * factorsOf(sizes, 10)[1]), 0, Math.fround(5 * factorsOf(sizes, 10)[3])]);
  const entries = new Float32Array(2);
  assert.equal(transformEntriesInto(Float32Array.of(3, 1), Uint32Array.of(7, 0), factorsOf(sizes, 10), true, entries), entries);
  assert.throws(() => transformEntriesInto(Float32Array.of(1), Uint32Array.of(CELLS), factorsOf(sizes, 10), true, entries), RangeError);
});

// The full sweep (every count to 2^24) is `scripts/measure-transform-inline.mjs`.
test('the transform a kernel writes in line is transformValue: every count to 2^12 and powers of two to 2^24, factors of totals to 2^24', () => {
  const counts = [];
  for (let y = 0; y <= 2 ** 12; y++) counts.push(y);
  for (let power = 13; power <= 24; power++) counts.push(2 ** power - 1, 2 ** power, 2 ** power + 1);
  const toBits = new Float32Array(1);
  const bits = new Uint32Array(toBits.buffer);
  const neighbour = (f, step) => { toBits[0] = f; bits[0] += step; return toBits[0]; };
  let compared = 0;
  for (const sum of [EXPRESSION_TARGET_SUM, 2471.5]) {
    for (let k = 0; k < 256; k++) {
      const factor = cellFactor(Math.round(2 ** (24 * k / 255)), sum);
      for (const f of [neighbour(factor, -1), factor, neighbour(factor, 1)]) {
        for (const y of counts) {
          const product = y * f;
          if (!Object.is(Math.fround(product), transformValue(y, f, false)) || !Object.is(Math.fround(log1p(product)), transformValue(y, f, true))) {
            assert.fail(`count ${y}, factor ${f}: the in-line statement and transformValue differ`);
          }
          compared++;
        }
      }
    }
  }
  assert.equal(compared, 2 * 256 * 3 * counts.length);
});

/** Totals whose factors round: small and large, near the target, of no exact quotient; 0, and none (NaN, negative). */
const AWKWARD_TOTALS = [1, 3, 7, 13, 97, 2471, 9_999, 10_001, 65_537, 2 ** 24 - 1, 0.75, 0, NaN, -1];

test('a program that normalises takes each cell\'s factor as cellFactor: gene selection\'s values, PCA\'s values and the cells it leaves out', () => {
  const sum = 2471.5;
  // Gene selection's moments over one cell are that cell's value of each count, normalised or log-normalised.
  for (const values of ['norm', 'lognorm']) {
    for (const total of AWKWARD_TOTALS) {
      for (const y of [1, 2, 9, 255, 4097]) {
        const matrix = inMemoryMatrix({ format: 'csr', shape: [1, 2], indptr: [0, 1], indices: [0], data: [y] });
        const { outputs } = runInline(HVG_PASS, {
          params: { flavor: 'seurat', values, targetSum: sum, logBase: null, batches: 1 },
          inputs: { X: streamOfMatrix(matrix), scopeRow: new Uint32Array(0), totals: Float64Array.of(total), batchOf: new Int32Array(0) },
        });
        const expected = transformValue(y, cellFactor(total, sum), values === 'lognorm');
        assert.ok(Object.is(outputs.global[0], expected === expected ? expected : NaN), `${values}, total ${total}, count ${y}: the cell's value ${outputs.global[0]} is not ${expected}`);
      }
    }
  }
  // PCA of log1p values made from counts and totals is PCA of those values given as stored, byte for byte.
  const rng = makeStream(5);
  const rows = 40;
  const genes = 9;
  const indptr = [0];
  const indices = [];
  const data = [];
  for (let row = 0; row < rows; row++) {
    for (let gene = 0; gene < genes; gene++) {
      if (row === 17 || rng.unit() > 0.45) continue;
      indices.push(gene);
      data.push(1 + rng.below(40));
    }
    indptr.push(indices.length);
  }
  const counts = inMemoryMatrix({ format: 'csr', shape: [rows, genes], indptr, indices, data });
  // Row 17 holds no count: its total of 0 is a factor of 0; the others take awkward totals.
  const totals = Float64Array.from({ length: rows }, (_, row) => (row === 17 ? 0 : AWKWARD_TOTALS[row % 10] * (1 + (row % 3))));
  const made = Float32Array.from(data, (y, e) => {
    let row = 0;
    while (indptr[row + 1] <= e) row++;
    return transformValue(y, cellFactor(totals[row], sum), true);
  });
  const stored = inMemoryMatrix({ format: 'csr', shape: [rows, genes], indptr, indices, data: made });
  const params = { k: 3, l: 6, q: 2, seed: 2, zeroCenter: true, scale: false };
  const geneList = Int32Array.from({ length: genes }, (_, gene) => gene);
  const fromCounts = runInline(PCA_KRYLOV, {
    kernels: twin,
    params: { ...params, values: 'log1p', targetSum: sum },
    inputs: { X: streamOfMatrix(counts), totals, geneTotal: new Float64Array(0), genes: geneList, scopeRow: new Uint32Array(0) },
  });
  const asStored = runInline(PCA_KRYLOV, {
    kernels: twin,
    params: { ...params, values: 'stored' },
    inputs: { X: streamOfMatrix(stored), totals: new Float64Array(0), geneTotal: new Float64Array(0), genes: geneList, scopeRow: new Uint32Array(0) },
  });
  // The entries' kinds are of what was read (counts, against values that are no counts); every other number is the same.
  const { nonInteger, ...readAsStored } = asStored.summary;
  assert.equal(nonInteger, data.length);
  assertSameRun({ outputs: asStored.outputs, summary: { ...readAsStored, nonInteger: 0 } }, fromCounts, 'PCA of log1p values made from the counts, against the same values stored');
  // A cell whose factor is none (a total that is NaN or negative) is left out of PCA.
  const without = Float64Array.from(totals, (total, row) => (row % 7 === 3 ? NaN : row % 11 === 5 ? -4 : total));
  const { summary } = runInline(PCA_KRYLOV, {
    kernels: twin,
    params: { ...params, values: 'log1p', targetSum: sum },
    inputs: { X: streamOfMatrix(counts), totals: without, geneTotal: new Float64Array(0), genes: geneList, scopeRow: new Uint32Array(0) },
  });
  assert.equal(summary.noTotal, [...without].filter(total => Number.isNaN(cellFactor(total, sum))).length);
});

/** A state with the expression methods over a fake matrix loader. */
function fakeState({ stored = null, counts = X } = {}) {
  const cells = counts.length;
  const descriptors = Array.from({ length: GENES }, (_, gene) => ({ key: `g${gene}`, path: `g${gene}` }));
  const reads = { whole: 0, sparse: 0, asked: [] };
  const geneOf = field => Float32Array.from(counts, row => row[Number(field.key.slice(1))]);
  const base = async (field, { onPartial = null } = {}) => {
    reads.whole++;
    const values = geneOf(field);
    const form = () => ({ ...sparse(values), readRows: cells });
    noteColumnForm(values, form());
    onPartial?.(form(), cells);
    return { values, geneSample: null };
  };
  base.readSparseColumn = async field => { reads.sparse++; return sparse(geneOf(field)); };
  base.readCellSubset = async (fields, subset) => {
    const pointers = [0]; const cellIndex = []; const values = [];
    for (const field of fields) {
      const gene = geneOf(field);
      [...subset].forEach((cell, position) => { if (gene[cell] !== 0) { cellIndex.push(position); values.push(gene[cell]); } });
      pointers.push(cellIndex.length);
    }
    return { pointers: Float64Array.from(pointers), cellIndex: Int32Array.from(cellIndex), values: Float32Array.from(values) };
  };
  base.readRows = async (field, [from, to]) => geneOf(field).slice(from, to);
  base.resized = () => base;
  base.storedTotals = () => (stored === null ? null : new Map([[null, stored]]));
  // The file's answer (`anndata/reader/named-totals.js`), from the counts.
  base.namedTotalsAgree = async (field, key) => {
    assert.equal(field, descriptors[0], 'asked of the matrix by one of its genes');
    reads.asked.push(key);
    const values = state.obsData.fields.find(each => each.key === key).values;
    const short = counts.filter((row, cell) => row.reduce((sum, count) => sum + count, 0) > values[cell]).length;
    return short === 0 ? { agrees: true } : { agrees: false, why: 'short', cells: short, of: cells };
  };
  const state = Object.create(DataStateExpressionMethods.prototype);
  Object.assign(state, {
    pointCount: cells,
    dataMapping: { expression: 'X', log1p: {} },
    obsData: { fields: [{ key: 'total_counts', kind: 'continuous', values: Float32Array.from(totals) }] },
    _obsFieldDescriptors: [{ key: 'total_counts' }],
    _varFieldDescriptors: descriptors,
    varFieldLoader: base,
    _expressionTransform: STORED_SETTING,
    mappingMatrixHoldsCounts: () => true,
    getLog1pReading: ({ mapping }) => ({ log1p: mapping.log1p[mapping.expression] ?? false, by: 'values' }),
    getGeneSample: () => null,
    getVarAxisGeneCount: () => GENES,
    redrawForTotalsKnown: () => {},
    ensureFieldLoaded: async index => state.obsData.fields[index],
    scheduleLoaderRead: ({ start }) => start(new AbortController().signal, 'bulk'),
    fieldLoader: { readRows: async (field, [from, to]) => ({ kind: 'continuous', values: Float32Array.from(totals.slice(from, to)) }) },
  });
  return { state, base, descriptors, reads };
}

test('the gene loader shown: a gene, its partial answer and its rows come in the transform; analysis reads pass through raw', async () => {
  for (const [key, transform] of Object.entries(TRANSFORMS)) {
    const { state, base, descriptors, reads } = fakeState({ stored: { field: 'total_counts', over: 'all genes' } });
    const shown = state.shownVarLoader(base, transform, { lineage: state.matrixLineage(state.dataMapping, descriptors) });
    assert.equal(baseVarLoader(shown), base);
    assert.equal(shownTransformOf(shown), transform);
    assert.equal(shownTransformOf(base), RAW_VALUES);
    const partials = [];
    const loaded = await shown(descriptors[2], { onPartial: column => partials.push(column) });
    const expected = REFERENCE.variants[key].values.map(row => row[2]);
    loaded.values.forEach((value, cell) => close(value, expected[cell], 1e-6, `${key}: shown gene cell ${cell}`));
    // The form beside the column is transformed with it (coloring reads it).
    const form = columnFormOf(loaded.values);
    form.indices.forEach((cell, k) => close(form.values[k], expected[cell], 1e-6, `${key}: form of cell ${cell}`));
    assert.equal(partials.length, 1);
    partials[0].indices.forEach((cell, k) => close(partials[0].values[k], expected[cell], 1e-6, `${key}: partial cell ${cell}`));
    const rows = await shown.readRows(descriptors[2], [5, 8]);
    [...rows].forEach((value, k) => close(value, expected[5 + k], 1e-6, `${key}: row ${5 + k}`));
    // An analysis's reads pass through as stored.
    assert.deepEqual([...(await shown.readSparseColumn(descriptors[2])).values], [...sparse(column(2)).values]);
    assert.equal(reads.sparse, 1, 'no gene is summed: the file names its totals');
    assert.equal(shownTransformOf(shown.resized(CELLS)), transform);
  }
  // The values as stored install the matrix's own loader.
  const { state, base, descriptors } = fakeState();
  assert.equal(state.shownVarLoader(base, RAW_VALUES, { lineage: state.matrixLineage(state.dataMapping, descriptors) }), base);
  assert.throws(() => state.shownVarLoader(state.shownVarLoader(base, TRANSFORMS.log1p, { lineage: state.matrixLineage(state.dataMapping, descriptors) }), TRANSFORMS.log1p), TypeError);
});

test('without a column of totals the shown loader sums every gene once, kept for every later gene and row', async () => {
  const { state, base, descriptors, reads } = fakeState();
  state.obsData = { fields: [] };
  const shown = state.shownVarLoader(base, TRANSFORMS.normalized, { lineage: state.matrixLineage(state.dataMapping, descriptors) });
  state.varFieldLoader = shown;
  await shown(descriptors[0]);
  await shown(descriptors[1]);
  assert.equal(reads.sparse, GENES);
  assert.deepEqual(state.cellTotalsPlan(), { field: null, over: null, genes: GENES, refused: [], unasked: null });
  assert.deepEqual(state.shownValuesRecord(), { normalize: true, log1p: false, totals: 'the sum of its 5 genes of X', field: null, target: FIXED_TARGET });
  assert.equal(await state.expressionTransformCost(TRANSFORMS.normalized), null, 'the totals are kept: nothing more is read');
  const sizes = await state.mappedLibrarySizes();
  assert.deepEqual([...sizes.totals], totals);
  assert.equal(reads.sparse, GENES);
});

test('normalized before a gene is read for any cell: nothing is summed until the cells are there, then once; a gene asked first sums them itself', async () => {
  for (const askedFirst of ['the cells\' totals', 'a gene']) {
    const { state, base, descriptors, reads } = fakeState();
    state.obsData = { fields: [] };
    // The reads of a page: a gene in the foreground holds back every read in the background.
    const scheduler = new FetchScheduler({ backgroundConcurrency: 2 });
    state.scheduleLoaderRead = ({ priority, signal, start }) => scheduler.run({ key: {}, priority, signal, start });
    let cells = 0;
    state.getGeneSample = () => ({ cells });
    const lineage = state.matrixLineage(state.dataMapping, descriptors);
    const none = await state.cellTotalsForChange({ base, lineage });
    assert.deepEqual([none.readTo, reads.sparse], [0, 0], 'the matrix is not read for no cell');
    state.varFieldLoader = state.shownVarLoader(base, TRANSFORMS.normalized, { lineage });
    cells = CELLS;
    if (askedFirst === 'the cells\' totals') await state.prepareCellTotals();
    const load = (gene, priority) => scheduler.run({ key: {}, priority, start: (signal, _priority, aside) => state.varFieldLoader(descriptors[gene], { signal, aside }) });
    const genes = await Promise.all([load(2, 'high'), load(0, 'bulk'), load(1, 'bulk'), load(3, 'bulk')]);
    [2, 0, 1, 3].forEach((gene, k) => genes[k].values.forEach((value, cell) => {
      close(value, REFERENCE.variants.normalized.values[cell][gene], 1e-6, `${askedFirst} first: gene ${gene}, cell ${cell}`);
    }));
    assert.equal(reads.sparse, GENES, `${askedFirst} first: every gene summed once`);
  }
});

/** A `fakeState` of which the page has the first `open` cells open, its reader all of them (a change of the open cells reads the cells it adds). */
function partlyOpen(open, options = {}) {
  const { state, base: whole, descriptors, reads } = fakeState(options);
  state.pointCount = open;
  reads.subsets = 0;
  const base = async (field, asked) => {
    const loaded = await whole(field, asked);
    return { ...loaded, values: loaded.values.slice(0, state.pointCount) };
  };
  Object.assign(base, whole, {
    resized: () => base,
    readSparseColumn: async field => {
      const { indices, values } = await whole.readSparseColumn(field);
      const held = indices.filter(cell => cell < state.pointCount).length;
      return { length: state.pointCount, indices: indices.slice(0, held), values: values.slice(0, held) };
    },
    readCellSubset: (fields, cells) => { reads.subsets += fields.length; return whole.readCellSubset(fields, cells); },
  });
  state.varFieldLoader = base;
  const { ensureFieldLoaded } = state;
  state.ensureFieldLoaded = async index => {
    const field = await ensureFieldLoaded(index);
    return { ...field, values: field.values.slice(0, state.pointCount) };
  };
  return { state, base, descriptors, reads };
}

test('cells being added: every gene held normalized gets their values, by their totals, summed once for them all', async () => {
  for (const stored of [null, { field: 'total_counts', over: 'all genes' }]) {
    const from = stored === null ? 'summed' : 'an obs column';
    const { state, base, descriptors, reads } = partlyOpen(5, { stored });
    if (stored === null) state.obsData = { fields: [] };
    let shown = state.shownVarLoader(base, TRANSFORMS['normalized-log1p'], { lineage: state.matrixLineage(state.dataMapping, descriptors) });
    state.varFieldLoader = shown;
    const right = (values, gene, first) => [...values].forEach((value, k) => close(value, REFERENCE.variants['normalized-log1p'].values[first + k][gene], 1e-6, `${from}: gene ${gene}, cell ${first + k}`));
    await shown(descriptors[0]);
    // The rows of every gene held, asked before the page has the cells.
    for (const [first, end] of [[5, 7], [7, 8]]) {
      const rows = await Promise.all(descriptors.map(gene => shown.readRows(gene, [first, end])));
      rows.forEach((values, gene) => right(values, gene, first));
      state.pointCount = end;
      shown = shown.resized(end);
      state.varFieldLoader = shown;
    }
    assert.deepEqual([reads.sparse, reads.subsets], stored === null ? [GENES, 2 * GENES] : [0, 0], `${from}: each step sums every gene once in its cells, whatever genes are held`);
    right((await shown(descriptors[3])).values, 3, 0);
    assert.deepEqual([...(await state.mappedLibrarySizes()).totals], totals);
    assert.equal(reads.sparse, stored === null ? GENES : 0, 'nothing is summed again once they are open');
  }
});

test('a switch of the values, or a median, and a change of the open cells wait for each other: neither is lost', async () => {
  const made = () => {
    const { state, base } = fakeState();
    state.obsData = { fields: [] };
    state._varGeneList = {};
    state.emit = () => {};
    state.openedFeatures = () => [];
    state.stageVarAxisReplacement = async ({ varFieldLoader, transform, lineage }) => ({ dropped: [], commit: () => { state.varFieldLoader = state.shownVarLoader(varFieldLoader, transform, { lineage }); } });
    const { readSparseColumn } = base;
    const { promise: arrives, resolve: arrive } = Promise.withResolvers();
    base.readSparseColumn = async field => { await arrives; return readSparseColumn(field); };
    return { state, arrive };
  };
  const reads = {
    'the switch': state => state.setExpressionTransform(TRANSFORMS.normalized, { origin: 'session' }).then(({ shown }) => shown.normalize),
    'the median': state => state.medianTarget().then(({ cells }) => cells === CELLS),
  };
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));
  for (const [what, read] of Object.entries(reads)) {
    // Read first: the change begins once it has ended.
    const first = made();
    const order = [];
    const reading = read(first.state).then(done => { order.push(what); return done; });
    await tick();
    const changing = beginCellsChangeOnceSettled().then(end => { order.push('the change'); end(); });
    await tick();
    assert.deepEqual(order, [], `${what} holds the cells it reads`);
    first.arrive();
    assert.equal(await reading, true);
    await changing;
    assert.deepEqual(order, [what, 'the change']);
    // Asked during a change: it waits for its end, and is then made.
    const second = made();
    second.arrive();
    const end = beginCellsChange();
    let done = null;
    const waiting = read(second.state).then(value => { done = value; });
    await tick();
    assert.equal(done, null, `${what} waits for the change under way`);
    end();
    await waiting;
    assert.equal(done, true);
  }
  // Whether the matrix holds counts is read again after the change: waited for, not refused.
  const third = made();
  third.arrive();
  const { promise: known, resolve: tell } = Promise.withResolvers();
  third.state.whenMappingCompleted = () => known;
  third.state.mappingMatrixHoldsCounts = () => null;
  const asking = third.state.setExpressionTransform(TRANSFORMS.normalized, { requireOffered: ['genes'] });
  await tick();
  third.state.mappingMatrixHoldsCounts = () => true;
  tell();
  assert.equal((await asking).shown.normalize, true);
  // Canceled while it waits for one, it ends at once.
  const { state } = made();
  const end = beginCellsChange();
  const controller = new AbortController();
  const canceled = state.setExpressionTransform(TRANSFORMS.normalized, { signal: controller.signal });
  await tick();
  controller.abort(new Error('canceled'));
  await assert.rejects(canceled, /canceled/);
  end();
  assert.equal(state.getShownExpressionTransform().normalize, false);
});

test('the offer: a matrix of counts with no log1p of its own; else the values stay as stored and say why', () => {
  const { state } = fakeState();
  assert.deepEqual(state.expressionTransformOffer(), { offered: true, reason: null });
  state.dataMapping = { expression: 'layer:logcounts', log1p: { 'layer:logcounts': { base: null } } };
  assert.equal(state.expressionTransformOffer().reason, "layers['logcounts'] holds log1p values already (Data mapping › Genes › Values).");
  state.getLog1pReading = () => ({ log1p: { base: null }, by: 'assumed' });
  assert.equal(state.expressionTransformOffer().reason,
    "layers['logcounts'] is taken for log1p values, though the file does not say it (Data mapping › Genes › Values).");
  state.dataMapping = { expression: 'X', log1p: {} };
  state.mappingMatrixHoldsCounts = () => false;
  assert.match(state.expressionTransformOffer().reason, /X does not hold counts/);
  state._expressionTransform = TRANSFORMS['normalized-log1p'];
  assert.equal(state.shownTransformFor(state.dataMapping), RAW_VALUES);
  state.dataMapping = null;
  assert.equal(state.expressionTransformOffer().offered, false);
});

test('a run\'s values in the threads: delivered genes are put in them there, genes read here are not touched again', () => {
  const factors = cellFactors(Float64Array.from(totals));
  const values = { transform: TRANSFORMS['normalized-log1p'], sizes: { source: 'x' }, factors, key: 'normalized-log1p', record: null };
  assert.equal(runScale(values), factors);
  assert.deepEqual([...runScale(values, Uint32Array.of(1, 3))], [factors[1], factors[3]]);
  assert.equal(runScale({ ...values, transform: TRANSFORMS.log1p }), null);
  assert.deepEqual(taskTransform(values, 'id'), { scale: 'id', log1p: true });
  assert.deepEqual(taskTransform({ ...values, transform: TRANSFORMS.log1p }, 'id'), { scale: null, log1p: true });
  assert.equal(taskTransform(null, 'id'), null);
  const delivered = { delivery: { route: 'r', id: 1, generation: 0 }, block: null, columns: null };
  assert.deepEqual(taskGenes(delivered, { scale: 'id', log1p: true }), { delivery: delivered.delivery, transform: { scale: 'id', log1p: true } });
  const here = { delivery: null, block: null, columns: [column(0)] };
  assert.deepEqual(Object.keys(taskGenes(here, { scale: 'id', log1p: true })), ['columns'], 'genes read here name no transform');
  assert.throws(() => transformedTask({ columns: [column(0)], transform: { scale: 'never-held', log1p: false } }), { code: 'cell-scale-not-held' });
  assert.deepEqual(Object.keys(transformedTask({ columns: [column(0)], transform: null })), ['columns']);
});

test('markers and differential expression on each transform match scanpy rank_genes_groups (Wilcoxon, t-test)', () => {
  const factors = cellFactors(Float64Array.from(totals));
  const groupOfCell = Uint8Array.from({ length: CELLS }, (_, cell) => (cell < 4 ? 1 : 2));
  setCellScale({ scaleId: 'test-cells', scale: factors });
  executeOperation(OperationType.SET_TWO_GROUP_CONTEXT, { contextId: 'test-de', groupOfCell });
  try {
    for (const [key, transform] of Object.entries(TRANSFORMS)) {
      const columns = Array.from({ length: GENES }, (_, gene) => sparse(column(gene)));
      for (const [method, name] of [['wilcox', 'wilcoxon'], ['ttest', 't-test']]) {
        const foldChange = transform.log1p ? { mode: 'log1p', base: null } : { mode: 'stored', base: null };
        const payload = transformedTask({
          contextId: 'test-de', columns, method, pConvention: 'normal', foldChange,
          transform: { scale: transform.normalize ? 'test-cells' : null, log1p: transform.log1p },
        });
        const batch = executeOperation(OperationType.COMPUTE_DIFFERENTIAL_OF_COLUMNS, payload);
        REFERENCE.variants[key][name].forEach((expected, gene) => {
          close(batch.score[gene], expected.score, 1e-6, `${key} ${method} score of gene ${gene}`);
          close(batch.pValue[gene], expected.pval, 1e-6, `${key} ${method} p of gene ${gene}`);
          // scanpy's fold change undoes log1p (natural) and adds 1e-9: Cellucid's log1p mode is the same.
          if (method === 'wilcox' && transform.log1p) close(batch.log2FoldChange[gene], expected.lfc, 1e-5, `${key} log2FC of gene ${gene}`);
        });
      }
    }
  } finally {
    executeOperation(OperationType.CLEAR_TWO_GROUP_CONTEXT, { contextId: 'test-de' });
    clearCellScale({ scaleId: 'test-cells' });
  }
});

test('the dot plot\'s per-group means are of each transform\'s values (scanpy means)', () => {
  const factors = cellFactors(Float64Array.from(totals));
  const context = createGroupSummaryContext(Int16Array.from({ length: CELLS }, (_, cell) => (cell < 4 ? 0 : 1)), 2);
  for (const [key, transform] of Object.entries(TRANSFORMS)) {
    const columns = Array.from({ length: GENES }, (_, gene) => transformColumn(column(gene), transform.normalize ? factors : null, transform.log1p));
    const summary = summarizeGenesByGroup(context, columns, 0, 0);
    for (let gene = 0; gene < GENES; gene++) {
      for (const group of [0, 1]) {
        close(summary.sum[gene * 2 + group] / 4, REFERENCE.variants[key].means[group][gene], 1e-6, `${key} gene ${gene} group ${group}`);
      }
    }
  }
});

test('the cells\' totals stay with the matrix: values shown as stored, then normalized again, read them once', async () => {
  const { state, base, descriptors, reads } = fakeState();
  state.obsData = { fields: [] };
  state.varFieldLoader = state.shownVarLoader(base, TRANSFORMS.normalized, { lineage: state.matrixLineage(state.dataMapping, descriptors) });
  await state.varFieldLoader(descriptors[0]);
  assert.equal(reads.sparse, GENES);
  state.varFieldLoader = state.shownVarLoader(base, RAW_VALUES, { lineage: state.matrixLineage(state.dataMapping, descriptors) });
  assert.equal(state.varFieldLoader, base);
  // A run normalizing while the values are shown as stored shares them.
  await state.mappedLibrarySizes();
  const again = state.shownVarLoader(base, TRANSFORMS['normalized-log1p'], { lineage: state.matrixLineage(state.dataMapping, descriptors) });
  await again(descriptors[1]);
  assert.equal(reads.sparse, GENES, 'no gene is summed again');
});

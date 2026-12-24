/**
 * The analysis kernels walk a gene's non-zero entries only. Their answers must
 * be the answers a walk over every cell gives, so each is pinned here against
 * a dense reference built from the shared definitions in math-utils, with
 * `Object.is`: the same IEEE-754 doubles, not merely close ones. Where the
 * numbers are not defined by one summation order (Welch's sums of squares,
 * whose zeros' terms are one product; the one-vs-rest Welch moments), the
 * bound is stated.
 *
 * The inputs are expression-shaped (mostly zeros, few distinct values) and
 * also carry every edge the kernels have to get right: negative values, -0,
 * NaN and infinities, all-zero genes, tiny groups, fully tied pools, and more
 * distinct values than the tabulation bound.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  LOG2_FOLD_CHANGE_PSEUDOCOUNT,
  MAX_TABULATED_DISTINCT_VALUES,
  computeRanksWithTies,
  log2FoldChangeOfMeans,
  mannWhitneyU,
  mean,
} from '../assets/js/app/analysis/operations/math-utils.js';
import { ExactRankSum } from '../assets/js/app/analysis/operations/exact-rank-sum.js';
import { tTest } from '../assets/js/app/analysis/stats/statistical-tests.js';
import {
  createGroupingContext,
  createTwoGroupContext,
  geneSampleOf,
  groupMarkers,
  splitTwoGroups,
  twoSampleDifferential
} from '../assets/js/app/analysis/operations/gene-statistics.js';
import {
  computeDifferential,
  computeDifferentialOfColumns,
  computeDifferentialOfSubset,
  clearTwoGroupContext,
  setTwoGroupContext
} from '../assets/js/app/analysis/operations/two-group-tests.js';
import { benjaminiHochbergAdjusted } from '../assets/js/app/analysis/stats/corrected-p-values.js';
import { createFrameThrottle } from '../assets/js/app/analysis/shared/concurrency-utils.js';

import { virtualTime } from './helpers/virtual-time.mjs';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * One gene over `length` cells: a fraction `density` non-zero, drawn from
 * `levels` distinct values (or continuous when `levels` is 0), with optional
 * negatives, -0, and missing values.
 */
function expressionGene(length, seed, {
  density = 0.05,
  levels = 12,
  negative = false,
  missing = 0,
  negativeZeros = 0
} = {}) {
  const random = mulberry32(seed);
  const values = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const draw = random();
    if (draw < missing) {
      values[i] = [NaN, Infinity, -Infinity][Math.floor(random() * 3)];
    } else if (draw < missing + density) {
      const magnitude = levels === 0
        ? random() * 9 + 0.001
        : (1 + Math.floor(random() * levels)) * 0.37;
      values[i] = negative && random() < 0.3 ? -magnitude : magnitude;
    } else if (random() < negativeZeros) {
      values[i] = -0;
    }
  }
  return values;
}

/** The convention whose p-value reads the whole gene: every tie block. */
const EXACT = 'exact';

/**
 * The exact test by a walk over every cell: the pooled values' tie blocks in
 * ascending order, and the first group's mid-ranks summed. Under 50 cells a side it is `mannWhitneyU`'s own p, to the bit.
 */
function denseExact(a, b) {
  const pooled = [...a, ...b];
  const { ranks } = computeRanksWithTies(pooled);
  const exact = new ExactRankSum();
  const counts = new Map();
  for (const value of pooled) counts.set(value + 0, (counts.get(value + 0) ?? 0) + 1);
  for (const [, count] of [...counts].sort((x, y) => x[0] - y[0])) exact.addBlock(count);
  let rankSum = 0;
  for (let i = 0; i < a.length; i++) rankSum += ranks[i];
  const { pValue, score } = exact.test(a.length, rankSum);
  const direct = mannWhitneyU(a, b);
  if (a.length < 50 && b.length < 50) assert.ok(Object.is(pValue, direct.pValue), `${pValue} is mannWhitneyU's ${direct.pValue}`);
  return { pValue, score, statistic: direct.statistic };
}

/** The dense differential-expression definition the kernels replaced. */
function denseDifferential(groupA, groupB, method) {
  const a = Array.from(groupA).filter(Number.isFinite);
  const b = Array.from(groupB).filter(Number.isFinite);
  if (a.length < 2 || b.length < 2) {
    return { meanA: NaN, meanB: NaN, log2FoldChange: NaN, pValue: NaN, statistic: NaN, score: NaN, nA: a.length, nB: b.length };
  }
  const meanA = mean(a);
  const meanB = mean(b);
  let minimum = Infinity;
  for (const value of a) if (value < minimum) minimum = value;
  for (const value of b) if (value < minimum) minimum = value;
  const test = method === 'wilcox' ? denseExact(a, b) : tTest(a, b);
  return {
    meanA,
    meanB,
    log2FoldChange: log2FoldChangeOfMeans(meanA, meanB, minimum),
    pValue: test.pValue,
    statistic: test.statistic,
    score: method === 'wilcox' ? test.score : test.statistic,
    nA: a.length,
    nB: b.length,
    method
  };
}

const DE_KEYS = ['meanA', 'meanB', 'log2FoldChange', 'pValue', 'statistic', 'score', 'nA', 'nB'];

/** Gene `k`'s numbers in a batch of results (one entry a gene). */
function rowOf(batch, k) {
  return Object.fromEntries(DE_KEYS.map(key => [key, batch[key][k]]));
}

/**
 * The same numbers: means, counts, fold change and every rank-test number
 * exactly; Welch's t within 1e-12 relative (its sums of squares add the
 * zeros' terms in one product, not one by one) and its p within
 * 1e-9 (the incomplete beta's continued fraction stops within 1e-10).
 */
function assertSameDifferential(actual, expected, label) {
  for (const key of DE_KEYS) {
    if (expected.method === 'ttest' && (key === 'statistic' || key === 'score' || key === 'pValue') && !Object.is(actual[key], expected[key])) {
      // t relative to its size or 1: the dense reference subtracts its means
      // less its first value (`tTest`), the sparse kernel at 0.
      const relative = Math.abs(actual[key] - expected[key]) / Math.max(Math.abs(expected[key]), key === 'pValue' ? Number.MIN_VALUE : 1);
      assert.ok(relative <= (key === 'pValue' ? 1e-9 : 1e-12), `${label} ${key}: ${actual[key]} vs ${expected[key]} (relative ${relative})`);
      continue;
    }
    assert.ok(Object.is(actual[key], expected[key]), `${label} ${key}: ${actual[key]} !== ${expected[key]}`);
  }
}

function sparseOf(values) {
  const indices = [];
  const stored = [];
  for (let i = 0; i < values.length; i++) {
    if (values[i] !== 0) {
      indices.push(i);
      stored.push(values[i]);
    }
  }
  return { length: values.length, indices: Uint32Array.from(indices), values: Float32Array.from(stored) };
}

const SHAPES = [
  ['sparse quantised', { density: 0.02, levels: 8 }],
  ['dense quantised', { density: 0.6, levels: 16 }],
  ['negative values and -0', { density: 0.1, levels: 6, negative: true, negativeZeros: 0.2 }],
  ['missing values', { density: 0.1, levels: 6, missing: 0.05 }],
  ['continuous past the tabulation bound', { density: 0.5, levels: 0 }],
  ['all zero', { density: 0, levels: 4 }]
];

test('two-sample differential expression over non-zero entries equals the dense definition', () => {
  let comparisons = 0;
  for (const [shape, options] of SHAPES) {
    for (let trial = 0; trial < 40; trial++) {
      const random = mulberry32(trial + 17);
      // Tiny groups (exact Mann-Whitney, n < 2) through to large ones.
      const nA = trial < 8 ? trial : 1 + Math.floor(random() * 3000);
      const nB = trial < 8 ? 9 - trial : 1 + Math.floor(random() * 3000);
      const groupA = expressionGene(nA, trial * 7 + 1, options);
      const groupB = expressionGene(nB, trial * 7 + 2, { ...options, density: (options.density ?? 0) * 1.5 });
      for (const method of ['wilcox', 'ttest']) {
        const expected = denseDifferential(groupA, groupB, method);
        const label = `${shape} trial ${trial} ${method}`;
        assertSameDifferential(computeDifferential({ groupAValues: groupA, groupBValues: groupB, method, pConvention: EXACT }), expected, `${label} dense`);
        assertSameDifferential(
          computeDifferential({ groupAValues: sparseOf(groupA), groupBValues: sparseOf(groupB), method, pConvention: EXACT }),
          expected,
          `${label} sparse`
        );
        // Plain arrays of doubles keep their precision.
        assertSameDifferential(
          computeDifferential({ groupAValues: Array.from(groupA, v => v * 1.1), groupBValues: Array.from(groupB), method, pConvention: EXACT }),
          denseDifferential(Array.from(groupA, v => v * 1.1), groupB, method),
          `${label} array`
        );
        comparisons++;
      }
    }
  }
  assert.equal(comparisons, SHAPES.length * 40 * 2);
});

test('a fully tied pool and a high-cardinality pool keep their exact probabilities', () => {
  const zeros = twoSampleDifferential(geneSampleOf(new Float32Array(30), 0), geneSampleOf(new Float32Array(40), 1), 'wilcox', { pConvention: EXACT });
  assert.equal(zeros.pValue, 1, 'every value tied: no evidence');
  assert.equal(zeros.statistic, 600);

  // More distinct non-zero values than the tabulation bound, in both groups.
  const size = MAX_TABULATED_DISTINCT_VALUES * 2;
  const groupA = expressionGene(size, 5, { density: 0.9, levels: 0 });
  const groupB = expressionGene(size, 6, { density: 0.9, levels: 0, negative: true });
  for (const method of ['wilcox', 'ttest']) {
    assertSameDifferential(
      twoSampleDifferential(sparseOf(groupA), sparseOf(groupB), method, { pConvention: EXACT }),
      denseDifferential(groupA, groupB, method),
      `high cardinality ${method}`
    );
  }
});

test('a gene column split into two held groups equals gathering the groups', () => {
  const cells = 20_000;
  const random = mulberry32(99);
  const groupOfCell = new Uint8Array(cells);
  for (let cell = 0; cell < cells; cell++) {
    const draw = random();
    groupOfCell[cell] = draw < 0.05 ? 1 : (draw < 0.5 ? 2 : 0);
  }
  const cellsOf = group => Array.from(groupOfCell.keys()).filter(cell => groupOfCell[cell] === group);
  const cellsA = cellsOf(1);
  const cellsB = cellsOf(2);
  const contextId = 'identity-run';
  assert.deepEqual(
    setTwoGroupContext({ contextId, groupOfCell }),
    { sizeA: cellsA.length, sizeB: cellsB.length }
  );
  try {
    for (const [shape, options] of SHAPES) {
      const column = expressionGene(cells, shape.length * 31, options);
      const groupA = Float32Array.from(cellsA, cell => column[cell]);
      const groupB = Float32Array.from(cellsB, cell => column[cell]);
      for (const method of ['wilcox', 'ttest']) {
        const expected = denseDifferential(groupA, groupB, method);
        // One task's columns: the gene dense, and the same gene as its entries.
        const batch = computeDifferentialOfColumns({ contextId, columns: [column, sparseOf(column)], method, pConvention: EXACT });
        assertSameDifferential(rowOf(batch, 0), expected, `${shape} ${method} dense column`);
        assertSameDifferential(rowOf(batch, 1), expected, `${shape} ${method} sparse column`);
      }
    }
  } finally {
    assert.deepEqual(clearTwoGroupContext({ contextId }), { released: true });
  }
  assert.throws(() => computeDifferentialOfColumns({ contextId, columns: [new Float32Array(cells)], method: 'wilcox' }), { code: 'two-group-context-not-held' });
});

test('a run of genes read by cell gives each gene its gathered-group numbers', () => {
  // The union of two groups' cells, in cell order, and each position's group.
  const random = mulberry32(7);
  const union = 3000;
  const groupOfPosition = new Uint8Array(union);
  for (let position = 0; position < union; position++) groupOfPosition[position] = random() < 0.4 ? 1 : 2;
  const genes = SHAPES.map(([, options], g) => expressionGene(union, 400 + g, options));
  const pointers = new Float64Array(genes.length + 1);
  const positions = [];
  const values = [];
  genes.forEach((gene, g) => {
    const sparse = sparseOf(gene);
    positions.push(...sparse.indices);
    values.push(...sparse.values);
    pointers[g + 1] = positions.length;
  });
  // The groups of the subset's positions are held once, as a column's cells are.
  const contextId = 'subset-run';
  setTwoGroupContext({ contextId, groupOfCell: groupOfPosition });
  for (const method of ['wilcox', 'ttest']) {
    const run = computeDifferentialOfSubset({
      contextId,
      block: { pointers, positions: Uint32Array.from(positions), values: Float32Array.from(values) },
      method,
      pConvention: EXACT
    });
    genes.forEach((gene, g) => {
      const groupA = gene.filter((_, position) => groupOfPosition[position] === 1);
      const groupB = gene.filter((_, position) => groupOfPosition[position] === 2);
      const expected = denseDifferential(groupA, groupB, method);
      const actual = Object.fromEntries(DE_KEYS.map(key => [key, run[key][g]]));
      assertSameDifferential(actual, expected, `${SHAPES[g][0]} ${method}`);
    });
  }
  assert.deepEqual(clearTwoGroupContext({ contextId }), { released: true });
});

test('splitting a sample checks that its entries are ascending', () => {
  const context = createTwoGroupContext(Uint8Array.of(1, 2, 1, 2));
  assert.throws(
    () => splitTwoGroups({ length: 4, indices: Uint32Array.of(2, 1), values: Float32Array.of(1, 2) }, context),
    { code: 'sample-index-order' }
  );
  assert.throws(() => createTwoGroupContext(Uint8Array.of(0, 3)), { code: 'two-group-membership-value' });
});

/** Marker statistics for every group against the rest, or against the `reference` group, from the dense definitions. */
function denseMarkers(values, cellGroupIndex, groupCount, method, minCells, reference = -1) {
  const out = [];
  for (let g = 0; g < groupCount; g++) {
    const inGroup = [];
    const rest = [];
    for (let cell = 0; cell < values.length; cell++) {
      const group = cellGroupIndex[cell];
      if (group < 0 || !Number.isFinite(values[cell])) continue;
      if (group === g) inGroup.push(values[cell]);
      else if (reference === -1 || group === reference) rest.push(values[cell]);
    }
    let sum = 0;
    for (const value of inGroup) sum += value;
    const tested = g !== reference && inGroup.length >= Math.max(2, minCells) && rest.length >= Math.max(2, minCells);
    const test = tested ? (method === 'wilcox' ? denseExact(inGroup, rest) : tTest(inGroup, rest)) : { pValue: NaN, score: NaN };
    out.push({
      nIn: inGroup.length,
      nOut: rest.length,
      meanIn: inGroup.length > 0 ? Math.fround(sum / inGroup.length) : NaN,
      pValue: test.pValue,
      score: Math.fround(test.score),
      percentIn: inGroup.length > 0 ? Math.fround((inGroup.filter(v => v !== 0).length / inGroup.length) * 100) : NaN
    });
  }
  return out;
}

test('a group no cell of which holds a value of a gene has no share of cells expressing it, as it has no mean; the others have no share to compare with', () => {
  const context = createGroupingContext(Int16Array.from([0, 0, 0, 1, 1, 1]), 2);
  const values = Float32Array.of(NaN, NaN, NaN, 0, 2, 3);
  const { meanInGroup, percentInGroup, percentOutGroup } = groupMarkers(geneSampleOf(values, 0), context, {
    method: 'wilcox', minCells: 2, pConvention: 'exact', foldChange: { mode: 'stored', pseudocount: LOG2_FOLD_CHANGE_PSEUDOCOUNT },
  });
  const share = Math.fround(200 / 3);
  assert.deepEqual([...meanInGroup], [NaN, Math.fround(5 / 3)]);
  assert.deepEqual([[...percentInGroup], [...percentOutGroup]], [[NaN, share], [share, NaN]]);
});

test('markers against the rest over non-zero entries keep every group\'s exact statistics', () => {
  const cells = 12_000;
  const groupCount = 6;
  const random = mulberry32(3);
  const cellGroupIndex = new Int16Array(cells);
  for (let cell = 0; cell < cells; cell++) {
    // A rare group and ungrouped cells.
    const draw = random();
    cellGroupIndex[cell] = draw < 0.03 ? -1 : (draw < 0.033 ? 5 : Math.floor(random() * 5));
  }
  const context = createGroupingContext(cellGroupIndex, groupCount);
  for (const [shape, options] of SHAPES) {
    const values = expressionGene(cells, shape.length * 13, options);
    for (const method of ['wilcox', 'ttest']) {
      const options = {
        method,
        minCells: 3,
        pConvention: 'exact',
        foldChange: { mode: 'stored', pseudocount: LOG2_FOLD_CHANGE_PSEUDOCOUNT }
      };
      const dense = groupMarkers(geneSampleOf(values, 0), context, options);
      const sparse = groupMarkers(sparseOf(values), context, options);
      for (const key of Object.keys(dense)) {
        if (key === 'nAll' || key === 'column') {
          assert.deepEqual(sparse[key], dense[key]);
          continue;
        }
        for (let g = 0; g < groupCount; g++) {
          assert.ok(Object.is(sparse[key][g], dense[key][g]), `${shape} ${method} ${key}[${g}] dense and sparse differ`);
        }
      }
      const reference = denseMarkers(values, cellGroupIndex, groupCount, method, 3);
      for (let g = 0; g < groupCount; g++) {
        const label = `${shape} ${method} group ${g}`;
        assert.equal(dense.nIn[g], reference[g].nIn, `${label} nIn`);
        assert.equal(dense.nOut[g], reference[g].nOut, `${label} nOut`);
        // A group's mean is its values summed in cell order over their count.
        assert.ok(Object.is(dense.meanInGroup[g], reference[g].meanIn), `${label} mean ${dense.meanInGroup[g]} vs ${reference[g].meanIn}`);
        assert.ok(Object.is(dense.percentInGroup[g], reference[g].percentIn), `${label} percent`);
        if (method === 'wilcox') {
          // Exactly the two-sample test of the group against the rest.
          assert.ok(Object.is(dense.pValues[g], reference[g].pValue), `${label} p ${dense.pValues[g]} vs ${reference[g].pValue}`);
          assert.ok(Object.is(dense.scores[g], reference[g].score), `${label} score ${dense.scores[g]} vs ${reference[g].score}`);
        } else if (Number.isNaN(reference[g].pValue)) {
          assert.ok(Number.isNaN(dense.pValues[g]), `${label} untested`);
        } else {
          // Welch from centered moments of the group and of all grouped cells:
          // the same statistic, summed in another order.
          const relative = Math.abs(dense.pValues[g] - reference[g].pValue) / Math.max(reference[g].pValue, 1e-300);
          assert.ok(relative < 1e-9, `${label} p ${dense.pValues[g]} vs ${reference[g].pValue}`);
        }
      }
    }
  }
});

test('markers against one group rank each pair\'s own cells: exactly the two-sample test, sparse and dense', () => {
  const cells = 6000;
  const groupCount = 5;
  const random = mulberry32(21);
  // The reference and the last group are small: an exact test of ranks beside a large one.
  const cellGroupIndex = Int16Array.from({ length: cells }, () => {
    const draw = random();
    return draw < 0.007 ? 4 : draw < 0.014 ? 1 : [0, 2, 3, -1][Math.floor(random() * 4)];
  });
  const context = createGroupingContext(cellGroupIndex, groupCount, { reference: 1 });
  for (const [shape, options] of SHAPES) {
    const values = expressionGene(cells, shape.length * 17, options);
    const run = { method: 'wilcox', minCells: 3, pConvention: EXACT, foldChange: { mode: 'stored', pseudocount: LOG2_FOLD_CHANGE_PSEUDOCOUNT } };
    const expected = denseMarkers(values, cellGroupIndex, groupCount, 'wilcox', 3, 1);
    for (const [form, sample] of [['dense', geneSampleOf(values, 0)], ['sparse', sparseOf(values)]]) {
      const actual = groupMarkers(sample, context, run);
      for (let g = 0; g < groupCount; g++) {
        const label = `${shape} ${form} group ${g} against 1`;
        assert.ok(Object.is(actual.pValues[g], expected[g].pValue), `${label} p ${actual.pValues[g]} vs ${expected[g].pValue}`);
        assert.ok(Object.is(actual.scores[g], expected[g].score), `${label} score ${actual.scores[g]} vs ${expected[g].score}`);
      }
    }
  }
});

test('a group against a chosen reference has every number of the comparison of the two, wherever the reference is listed, and each share is a plain count', () => {
  const cells = 900;
  const groupCount = 5;
  const random = mulberry32(8);
  const cellGroupIndex = Int16Array.from({ length: cells }, () => Math.floor(random() * (groupCount + 1)) - 1);
  const foldChange = { mode: 'stored', pseudocount: LOG2_FOLD_CHANGE_PSEUDOCOUNT };
  const near = (actual, expected, label) => assert.ok(
    Object.is(actual, expected) || Math.abs(actual - expected) <= 1e-6 * Math.max(Math.abs(expected), 1e-300), `${label}: ${actual}, and ${expected} of the two alone`
  );
  for (const [shape, options] of SHAPES) {
    const values = expressionGene(cells, shape.length * 29, options);
    const measured = Array.from({ length: groupCount }, (_, g) => values.filter((value, cell) => cellGroupIndex[cell] === g && Number.isFinite(value)));
    const shares = measured.map(of => Math.fround((100 * of.filter(value => value !== 0).length) / of.length));
    for (let reference = 0; reference < groupCount; reference++) {
      const context = createGroupingContext(cellGroupIndex, groupCount, { reference });
      for (const method of ['wilcox', 'ttest', 'ttest_overestim_var']) {
        const run = groupMarkers(sparseOf(values), context, { method, minCells: 2, pConvention: 'normal', foldChange });
        assert.deepEqual([...run.percentInGroup], shares, `${shape}: each group's share`);
        assert.deepEqual([...run.percentOutGroup], shares.map(() => shares[reference]), `${shape}: the share of group ${reference}, in every group's row`);
        for (let g = 0; g < groupCount; g++) {
          if (g === reference) continue;
          const two = twoSampleDifferential(geneSampleOf(measured[g], 0), geneSampleOf(measured[reference], 1), method, { pConvention: 'normal', foldChange });
          const label = `${shape} ${method} group ${g} against ${reference}`;
          for (const [mine, its] of [
            ['meanInGroup', 'meanA'], ['meanOutGroup', 'meanB'], ['percentInGroup', 'pctA'], ['percentOutGroup', 'pctB'],
            ['log2FoldChange', 'log2FoldChange'], ['scores', 'score'], ['auroc', 'auroc'], ['nIn', 'nA'], ['nOut', 'nB'],
          ]) near(run[mine][g], Math.fround(two[its]), `${label} ${mine}`);
          near(run.pValues[g], two.pValue, `${label} p`);
        }
      }
    }
  }
});

test('marker moments are centred: a tiny spread around a large offset keeps its variance', () => {
  const size = 30_000;
  const cellGroupIndex = new Int16Array(size * 2);
  cellGroupIndex.fill(1, size);
  const values = new Float32Array(size * 2);
  for (let i = 0; i < size; i++) {
    values[i] = 100 + ((i % 3) - 1) * 1e-5;
    values[size + i] = 100.0001 + ((i % 3) - 1) * 1e-5;
  }
  const result = groupMarkers(geneSampleOf(values, 0), createGroupingContext(cellGroupIndex, 2), {
    method: 'ttest',
    minCells: 2,
    pConvention: 'exact',
    foldChange: { mode: 'stored', pseudocount: LOG2_FOLD_CHANGE_PSEUDOCOUNT }
  });
  assert.deepEqual([...result.pValues], [0, 0]);
  // The rest of group 0 is exactly group 1: its mean is exact, not a residue.
  assert.equal(result.meanOutGroup[0], result.meanInGroup[1]);
});

test('Benjamini-Hochberg ranks by p-value then position exactly as the record sort did', () => {
  const random = mulberry32(11);
  for (const size of [5, 900, 8192]) {
    const pValues = new Float64Array(size);
    for (let i = 0; i < size; i++) {
      const draw = random();
      // Ties, exact zeros, ones and untested genes.
      pValues[i] = draw < 0.1 ? NaN : (draw < 0.2 ? 0 : (draw < 0.3 ? 1 : Math.round(random() * 500) / 1000));
    }
    const entries = [];
    pValues.forEach((pValue, index) => {
      if (Number.isFinite(pValue)) entries.push({ index, pValue });
    });
    entries.sort((a, b) => a.pValue - b.pValue || a.index - b.index);
    const expected = new Float64Array(size).fill(NaN);
    const m = entries.length;
    let runningMin = entries[m - 1].pValue;
    expected[entries[m - 1].index] = Math.min(runningMin, 1);
    for (let rank = m - 2; rank >= 0; rank--) {
      const raw = entries[rank].pValue * m / (rank + 1);
      if (raw < runningMin) runningMin = raw;
      expected[entries[rank].index] = Math.min(runningMin, 1);
    }
    const { adjustedPValues, testedCount } = benjaminiHochbergAdjusted(pValues);
    assert.equal(testedCount, m);
    for (let i = 0; i < size; i++) {
      assert.ok(Object.is(adjustedPValues[i], expected[i]), `size ${size} position ${i}`);
    }
  }
});

test('a frame throttle delivers the latest update at most once per interval', async () => {
  // On a virtual clock: a burst of pushes takes no time, however loaded the
  // machine, and a wait is exactly as long as it says.
  const time = virtualTime();
  const delivered = [];
  const throttle = createFrameThrottle(value => delivered.push(value), 20, { clock: time.now, after: time.after });
  let built = 0;
  for (let i = 1; i <= 50; i++) {
    throttle.push(() => {
      built++;
      return i;
    });
  }
  assert.deepEqual(delivered, [1], 'the first update is delivered at once');
  await time.sleep(30);
  assert.deepEqual(delivered, [1, 50], 'then only the latest, a frame later');
  await time.sleep(30);
  assert.equal(built, 2, 'replaced updates are never built');
  // A frame has passed: the next update goes at once; the ones right after
  // wait, and a flush delivers only the latest of them.
  throttle.push(() => 51);
  throttle.push(() => 52);
  throttle.push(() => 53);
  throttle.flush();
  assert.deepEqual(delivered, [1, 50, 51, 53]);
  // A canceled update is never delivered.
  throttle.push(() => 54);
  throttle.cancel();
  await time.sleep(40);
  assert.deepEqual(delivered, [1, 50, 51, 53]);
});


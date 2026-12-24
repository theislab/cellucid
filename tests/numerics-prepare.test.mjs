/**
 * The programs of Compute's Prepare methods, held to their definitions on
 * cases small enough to work out here: what each number is (scanpy's
 * `calculate_qc_metrics`, Best Practices' outlier rule, the gene selection
 * flavours' statistics and choice), its edge cases,
 * and that a matrix stored by cells and the same one stored by genes, cut
 * anywhere and in any order of its cells, give the same bytes.
 *
 * Each program's bytes in one thread against a gang are the comparison's
 * (`numerics-programs.test.mjs`); its agreement with scanpy is its method's
 * validation file.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { log, log1p, log10, pow } from '../assets/js/numerics/det-math.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { blocksOf, inMemoryMatrix, passOrderOf } from '../assets/js/numerics/pass/blocks.js';
import { BY_CELLS, BY_GENES } from '../assets/js/numerics/pass/cuts.js';
import { QC_FLAGS, QC_THRESHOLD_PARTS, exampleMetrics } from '../assets/js/numerics/programs/qc-flags.js';
import { QC_PASS, pushLargest, sumsOfLargest } from '../assets/js/numerics/programs/qc-pass.js';
import { HVG_PASS, totalsOf } from '../assets/js/numerics/programs/hvg-pass.js';
import { HVG_SELECT } from '../assets/js/numerics/programs/hvg-select.js';
import { GROUP_MEDIANS } from '../assets/js/numerics/programs/group-medians.js';
import { MATRIX_TOTALS } from '../assets/js/numerics/programs/matrix-totals.js';
import { MOMENT_WIDTH } from '../assets/js/numerics/pass/moments.js';
import { loessFit, loessWindowOf, loessWorkLengthOf } from '../assets/js/numerics/loess.js';
import { pearsonResidual } from '../assets/js/numerics/pass/pearson.js';
import { makeStream } from '../assets/js/numerics/rng.js';

const bitsOf = values => Buffer.from(values.buffer, values.byteOffset, values.byteLength).toString('hex');

/** A matrix of cells × genes given as rows of values (0: no entry), held by rows. */
function matrixOf(rows) {
  const indptr = [0];
  const indices = [];
  const data = [];
  for (const row of rows) {
    row.forEach((value, gene) => {
      if (value === 0) return;
      indices.push(gene);
      data.push(value);
    });
    indptr.push(indices.length);
  }
  return inMemoryMatrix({ format: 'csr', shape: [rows.length, rows[0]?.length ?? 0], indptr, indices, data });
}

/** QC_PASS on `matrix` read one way, cut to `slotEntries`, over the scope (stored rows, in the scope's order). */
function qcOf(matrix, { tops = [20], families = new Uint8Array(0), F = 0, orientation = BY_CELLS, scope, slotEntries = 5, unitEntries = 3 } = {}) {
  const X = blocksOf(matrix, { orientation, scope, slotEntries, unitEntries });
  const scopeRow = scope === undefined ? new Uint32Array(0) : passOrderOf(scope).permuted ? passOrderOf(scope).scopeRow : new Uint32Array(0);
  return runInline(QC_PASS, { params: { tops, families: F }, inputs: { X, scopeRow, families }, guard: true });
}

/**
 * The numbers of a cell row and a gene column of dense values, from their
 * definitions: sums ascending, a value that is not finite left out, the
 * largest values with the zeros among them where they rank.
 */
function definedRow(row, tops) {
  const finite = row.filter(value => Number.isFinite(value));
  let total = 0;
  for (const value of finite) total += value;
  const sorted = [...finite].sort((a, b) => b - a);
  const shares = tops.map(n => {
    let sum = 0;
    for (let i = 0; i < Math.min(n, sorted.length); i++) sum += sorted[i];
    return (sum / total) * 100;
  });
  return { total, genes: finite.filter(value => value !== 0).length, shares };
}

test('qc-pass: a small matrix by hand, each number as scanpy defines it', () => {
  const rows = [
    [3, 0, 1, 4],
    [0, 0, 0, 0],
    [2, 2, 5, 0],
  ];
  for (const orientation of [BY_CELLS, BY_GENES]) {
    const { outputs, summary } = qcOf(matrixOf(rows), { tops: [1, 2, 500], families: Uint8Array.of(1, 0, 3, 0), F: 2, orientation });
    assert.deepEqual([...outputs.totalCounts], [8, 0, 9]);
    assert.deepEqual([...outputs.genesByCounts], [3, 0, 3]);
    assert.deepEqual([...outputs.logTotalCounts], [8, 0, 9].map(t => Math.fround(log1p(t))));
    assert.deepEqual([...outputs.logGenesByCounts], [3, 0, 3].map(k => log1p(k)));
    // The 2 largest of the third row tie at 2 below its 5: 5 + 2 of 9, the same whichever 2 is taken.
    assert.deepEqual([...outputs.pctTop0], [(4 / 8) * 100, NaN, (5 / 9) * 100]);
    assert.deepEqual([...outputs.pctTop1], [(7 / 8) * 100, NaN, (7 / 9) * 100]);
    assert.deepEqual([...outputs.pctTop2], [100, NaN, 100], 'more values than the genes are every value');
    // Family 0: genes 0 and 2; family 1: gene 2.
    assert.deepEqual([...outputs.familyTotal0], [4, 0, 7]);
    assert.deepEqual([...outputs.familyTotal1], [1, 0, 5]);
    assert.deepEqual([...outputs.pctFamily0], [Math.fround(Math.fround(4 / 8) * 100), NaN, Math.fround(Math.fround(7 / 9) * 100)]);
    assert.deepEqual([...outputs.cellsByCounts], [2, 1, 2, 1]);
    assert.deepEqual([...outputs.meanCounts], [5 / 3, 2 / 3, 6 / 3, 4 / 3]);
    assert.deepEqual([...outputs.pctDropout], [(1 - 2 / 3) * 100, (1 - 1 / 3) * 100, (1 - 2 / 3) * 100, (1 - 1 / 3) * 100]);
    assert.deepEqual([...outputs.geneTotal], [5, 2, 6, 4]);
    assert.deepEqual([...outputs.logGeneTotal], [5, 2, 6, 4].map(t => Math.fround(log1p(t))));
    assert.equal(summary.zeroCells, 1);
    assert.equal(summary.medianTotal, 8);
    assert.equal(summary.medianGenes, 3);
    assert.deepEqual([summary.familyGenes0, summary.familyGenes1], [2, 1]);
    assert.deepEqual([summary.nonFinite, summary.negative, summary.nonInteger], [0, 0, 0]);
  }
});

test('qc-pass: a stored matrix\'s missing value is left out of every sum and counted; negative values rank below the zeros', () => {
  const rows = [
    [NaN, 2, -1, 0.5, 0, 0],
    [-4, -2, 0, 0, 0, 1],
    [Infinity, 3, 0, 0, 0, 0],
  ];
  const tops = [1, 2, 3, 5, 6];
  const outputs = [BY_CELLS, BY_GENES].map(orientation => qcOf(matrixOf(rows), { tops, orientation }));
  const [{ outputs: byCells, summary }, { outputs: byGenes }] = outputs;
  rows.forEach((row, cell) => {
    const defined = definedRow(row, tops);
    assert.equal(byCells.totalCounts[cell], Math.fround(defined.total));
    defined.shares.forEach((share, t) => assert.equal(byCells[`pctTop${t}`][cell], share, `cell ${cell}, top ${tops[t]}`));
  });
  // Row 1: 1, then three zeros, then -2 and -4: the five largest add to -1, all six to the total, -5.
  assert.equal(byCells.pctTop3[1], (-1 / -5) * 100);
  assert.equal(byCells.pctTop4[1], 100);
  assert.deepEqual([...byCells.cellsByCounts], [1, 3, 1, 1, 0, 1], 'a missing value has no value');
  assert.deepEqual([...byCells.meanCounts].slice(0, 2), [-4 / 1, 3 / 3], 'a gene\'s mean is over the cells whose value is a number');
  assert.deepEqual([summary.nonFinite, summary.negative, summary.nonInteger], [2, 3, 1]);
  for (const name of Object.keys(byCells)) assert.equal(bitsOf(byGenes[name]), bitsOf(byCells[name]), name);
});

test('qc-pass: by cells and by genes, cut anywhere and over a shuffled scope, the same bytes; the scope\'s cells in its own order', () => {
  const rng = makeStream(11);
  const rows = Array.from({ length: 140 }, (_, cell) => Array.from({ length: 23 }, () => (rng.unit() < 0.35 ? 1 + rng.below(30) : 0)).map((value, gene) => (cell === 9 || gene === 5 ? 0 : value)));
  const matrix = matrixOf(rows);
  const families = Uint8Array.from({ length: 23 }, (_, gene) => gene % 4);
  const scope = Int32Array.from({ length: 140 }, (_, row) => row).filter(row => row % 3 !== 1).reverse();
  const reference = qcOf(matrix, { tops: [3, 50], families, F: 2, scope, slotEntries: 1e6, unitEntries: 1e6 }).outputs;
  for (const orientation of [BY_CELLS, BY_GENES]) {
    for (const [slotEntries, unitEntries] of [[7, 3], [60, 20], [500, 100]]) {
      const { outputs } = qcOf(matrix, { tops: [3, 50], families, F: 2, orientation, scope, slotEntries, unitEntries });
      for (const name of Object.keys(reference)) assert.equal(bitsOf(outputs[name]), bitsOf(reference[name]), `${name}, ${orientation === BY_CELLS ? 'by cells' : 'by genes'}, slots of ${slotEntries}`);
    }
  }
  // Scope row s is stored row scope[s].
  scope.forEach((row, s) => assert.equal(reference.totalCounts[s], Math.fround(definedRow(rows[row], []).total)));
  // A gene's numbers are over the scope's cells only.
  const kept = [...scope].map(row => rows[row]);
  assert.equal(reference.cellsByCounts[0], kept.filter(row => row[0] !== 0).length);
  assert.equal(reference.pctDropout[5], 100, 'a gene with no count drops out of every cell');
  assert.equal(reference.meanCounts[5], 0);
});

test('qc-pass: the largest values of a row are one multiset however they arrive, and summed largest first', () => {
  const values = [3, 7, 7, 1, 9, 7, 2];
  const sums = new Float64Array(3);
  const outOf = order => {
    const heap = new Float32Array(4);
    let count = 0;
    for (const at of order) count = pushLargest(heap, 0, count, 4, values[at]);
    sumsOfLargest(heap, 0, count, 2, [1, 4, 8], new Float64Array(4), sums, 0);
    return [...sums];
  };
  assert.deepEqual(outOf([0, 1, 2, 3, 4, 5, 6]), [9, 30, 30]);
  assert.deepEqual(outOf([6, 5, 4, 3, 2, 1, 0]), [9, 30, 30]);
});

/** What Best Practices' rule gives on values held here: the median and unscaled deviation of the finite values, strict bounds. */
function definedBounds(values, k) {
  const finite = values.filter(value => Number.isFinite(value)).sort((a, b) => a - b);
  const middle = finite.length >> 1;
  const median = finite.length % 2 === 1 ? finite[middle] : (finite[middle - 1] + finite[middle]) / 2;
  const deviations = finite.map(value => Math.abs(value - median)).sort((a, b) => a - b);
  const mad = deviations.length % 2 === 1 ? deviations[middle] : (deviations[middle - 1] + deviations[middle]) / 2;
  return { median, mad, lower: median - k * mad, upper: median + k * mad, cells: finite.length };
}

/** QC_FLAGS on metric columns given as plain lists. */
function flagsOf(columns, params) {
  const n = columns.total.length;
  const mt = params.mtNmads !== null;
  const inputs = {
    total: Float32Array.from(columns.total), logTotal: Float32Array.from(columns.logTotal), logGenes: Float64Array.from(columns.logGenes),
    top20: Float64Array.from(columns.top20), totalMt: Float32Array.from(mt ? columns.totalMt : []), pctMt: Float32Array.from(mt ? columns.pctMt : []),
    groupOf: Int32Array.from(columns.groupOf ?? []),
  };
  assert.ok(Object.values(inputs).every(array => array.length === 0 || array.length === n));
  return runInline(QC_FLAGS, { params: { nmads: 5, mtNmads: 3, mtPercent: 8, groups: 0, ...params }, inputs, guard: true });
}

const threshold = (outputs, metric, group, slots, part) => outputs.thresholds[((metric * slots) + group) * QC_THRESHOLD_PARTS.length + QC_THRESHOLD_PARTS.indexOf(part)];

test('qc-flags: a value on a bound is not flagged, a missing one is left out of the median, and a deviation of 0 flags nothing', () => {
  // 1 … 9: median 5, deviation 2; with 2 deviations the bounds are 1 and 9 themselves, which flag no one.
  const onBounds = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const columns = values => ({ total: values.map(() => 100), logTotal: values, logGenes: values.map(() => 3), top20: values.map(() => 30) });
  const exact = flagsOf(columns(onBounds), { nmads: 2, mtNmads: null });
  assert.deepEqual([threshold(exact.outputs, 0, 0, 1, 'lower'), threshold(exact.outputs, 0, 0, 1, 'upper')], [1, 9]);
  assert.deepEqual([...exact.outputs.outlier], onBounds.map(() => 0), 'on a bound is not beyond it');
  const inside = flagsOf(columns(onBounds), { nmads: 1.75, mtNmads: null });
  assert.deepEqual([...inside.outputs.outlier], [1, 0, 0, 0, 0, 0, 0, 0, 1]);
  assert.equal(exact.summary.byGenes, 0, 'a metric whose deviation is 0 flags no cell');
  assert.equal(exact.summary.madZero, 2, 'the genes and the top share never vary');

  // A missing value is no value of the median: 1 … 9 and 10 with one missing.
  const logTotal = [1, 2, 3, 4, 5, 6, 7, 8, 9, NaN, 10];
  const missing = flagsOf(columns(logTotal), { nmads: 2, mtNmads: null });
  const defined = definedBounds(logTotal, 2);
  assert.deepEqual(QC_THRESHOLD_PARTS.map(part => threshold(missing.outputs, 0, 0, 1, part)), [defined.median, defined.mad, defined.lower, defined.upper, defined.cells]);
  assert.deepEqual([defined.median, defined.mad, defined.cells], [5.5, 2.5, 10]);
  assert.equal(missing.outputs.outlier[9], 0, 'a value that is not a number is flagged by nothing');
});

test('qc-flags: each group is its own run, cells of no group are a group of their own, and all cells together is one group', () => {
  const rng = makeStream(3);
  const columns = exampleMetrics(rng, { n: 600, groups: 3, mt: true });
  const split = flagsOf(columns, { nmads: 1, mtNmads: 1, mtPercent: 5, groups: 3 });
  const together = flagsOf({ ...columns, groupOf: [] }, { nmads: 1, mtNmads: 1, mtPercent: 5 });
  for (let slot = 0; slot < 4; slot++) {
    const cells = [...columns.groupOf.keys()].filter(cell => (slot === 3 ? columns.groupOf[cell] === -1 : columns.groupOf[cell] === slot));
    const alone = flagsOf(Object.fromEntries(Object.entries(columns).map(([name, array]) => [name, name === 'groupOf' ? [] : cells.map(cell => array[cell])])), { nmads: 1, mtNmads: 1, mtPercent: 5 });
    assert.deepEqual(cells.map(cell => split.outputs.outlier[cell]), [...alone.outputs.outlier], `group ${slot}`);
    assert.deepEqual(cells.map(cell => split.outputs.mtOutlier[cell]), [...alone.outputs.mtOutlier], `group ${slot}`);
    for (let metric = 0; metric < 4; metric++) {
      for (const part of QC_THRESHOLD_PARTS) assert.equal(threshold(split.outputs, metric, slot, 4, part), threshold(alone.outputs, metric, 0, 1, part));
    }
  }
  const all = definedBounds([...columns.logTotal], 1);
  assert.equal(threshold(together.outputs, 0, 0, 1, 'median'), all.median);
  assert.equal(threshold(together.outputs, 0, 0, 1, 'mad'), all.mad);
});

test('qc-flags: the mitochondrial flag is the logit fraction\'s upper side and the share above its cut-off, both', () => {
  // Group 0's share is about 30 %, group 1's about 2 %; the cut-off is 10 %. Cell 6 lies far under group 0's lower
  // bound with a share above the cut-off; cell 14 lies above group 1's upper bound with a share exactly at it.
  const totalMt = [290, 295, 300, 305, 310, 300, 150, 400, 18, 19, 20, 21, 22, 20, 100, 150];
  const groupOf = totalMt.map((_, cell) => (cell < 8 ? 0 : 1));
  const total = totalMt.map(() => 1000);
  const pctMt = totalMt.map((mt, cell) => Math.fround(Math.fround(mt / total[cell]) * 100));
  const mtPercent = 10;
  const columns = { total, logTotal: total.map(t => Math.fround(log1p(t))), logGenes: total.map(() => 5), top20: total.map(() => 30), totalMt, pctMt, groupOf };
  const { outputs } = flagsOf(columns, { nmads: 5, mtNmads: 3, mtPercent, groups: 2 });
  const logit = totalMt.map((mt, cell) => {
    const fraction = (Math.fround(mt) + 1) / (total[cell] + 2);
    return log(fraction) - log1p(-fraction);
  });
  const bounds = [0, 1].map(group => definedBounds(logit.filter((_, cell) => groupOf[cell] === group), 3));
  for (const group of [0, 1]) {
    assert.equal(threshold(outputs, 3, group, 3, 'median'), bounds[group].median);
    assert.equal(threshold(outputs, 3, group, 3, 'upper'), bounds[group].upper);
  }
  assert.ok(logit[6] < bounds[0].lower && pctMt[6] > mtPercent, 'cell 6: under its lower bound, above the cut-off');
  assert.ok(logit[14] > bounds[1].upper && pctMt[14] === mtPercent, 'cell 14: above its upper bound, at the cut-off');
  assert.deepEqual([...outputs.mtOutlier], logit.map((value, cell) => Number(bounds[groupOf[cell]].upper < value && pctMt[cell] > mtPercent)));
  assert.equal(outputs.mtOutlier[6], 0, 'under the lower bound is no mitochondrial outlier, whatever its share');
  assert.equal(outputs.mtOutlier[14], 0, 'a share at the cut-off is not above it');
  assert.deepEqual([outputs.mtOutlier[7], outputs.mtOutlier[15]], [1, 1], 'above the upper bound and the cut-off, in each group');
  assert.deepEqual([...outputs.outlier], total.map(() => 0), 'the mitochondrial flag is not an outlier of the three');
});

test('qc-flags: a cell outside the cells the numbers were made on is masked, flagged by nothing', () => {
  const columns = exampleMetrics(makeStream(5), { n: 200, groups: 0, mt: true, missing: 12 });
  const { outputs, summary } = flagsOf(columns, {});
  for (let cell = 0; cell < 200; cell++) {
    assert.equal(outputs.outlierMask[cell], cell < 12 ? 1 : 0);
    assert.equal(outputs.mtMask[cell], cell < 12 ? 1 : 0);
    if (cell < 12) assert.equal(outputs.outlier[cell] + outputs.mtOutlier[cell], 0);
  }
  assert.equal(summary.masked, 12);
  assert.equal(summary.cells, 188);
});

/**
 * Gene selection's two programs on `rows` (cells × genes, 0 no entry) read one way, every cell one batch or the
 * batches `codes`: what `hvg-pass` hands on and what `hvg-select` chooses. The totals of normalised values are each
 * row's sum, as the `matrix-totals` step before them makes them.
 */
function selectionOf(rows, { flavor, values = 'raw', codes = null, nTop = 2, minCells = 0, orientation = BY_CELLS, scope, slotEntries = 6, unitEntries = 3, ...params }) {
  const matrix = matrixOf(rows);
  const batches = codes === null ? 1 : Math.max(...codes) + 1;
  const X = blocksOf(matrix, { orientation, scope, slotEntries, unitEntries });
  const ordered = scope ?? Array.from({ length: rows.length }, (_, row) => row);
  const permuted = scope !== undefined && passOrderOf(scope).permuted;
  const totals = totalsOf(matrix);
  const needsTotals = ['norm', 'lognorm'].includes(values);
  const pass = runInline(HVG_PASS, {
    params: { flavor, values, batches, targetSum: 1e4, logBase: null, span: 0.3, minCells, theta: 100, clip: null, ...params },
    inputs: {
      X, scopeRow: permuted ? passOrderOf(scope).scopeRow : new Uint32Array(0),
      totals: needsTotals ? Float64Array.from(ordered, row => totals[row]) : new Float64Array(0),
      batchOf: codes === null ? new Int32Array(0) : Int32Array.from(ordered, row => codes[row]),
    },
    guard: true,
  });
  const select = runInline(HVG_SELECT, {
    params: { flavor, batches, batched: codes !== null, nTop, minCells, nBins: 20, minMean: 0.0125, maxMean: 3, minDisp: 0.5, maxDisp: null, ...params },
    inputs: { moments: pass.outputs.moments, global: pass.outputs.global, batchStat: pass.outputs.batchStat, cells: pass.outputs.cells },
    guard: true,
  });
  return { pass, select };
}

const chosen = flags => [...flags].flatMap((flag, gene) => (flag ? [gene] : []));

test('hvg: the deviance of two cells and one gene by hand, a count that is its cell\'s whole total included', () => {
  // Gene 0 holds all of cell 0's counts (y = n), and two of cell 1's four.
  const rows = [[3, 0], [2, 2]];
  // The two genes' deviances are one another's, as their counts sum to the cells' totals: one of them cannot be chosen.
  assert.throws(() => selectionOf(rows, { flavor: 'deviance', nTop: 1 }), { code: 'genes-alike' });
  const { pass, select } = selectionOf(rows, { flavor: 'deviance', nTop: 2 });
  const n = [3, 4];
  const N = 7;
  const pi = 5 / N;
  const terms = 3 * (log(3) - log(3) - log(pi)) + (2 * (log(2) - log(4) - log(pi)) + 2 * (log(2) - log(4) - log1p(-pi)));
  assert.equal(pass.outputs.batchStat[0], 2 * (terms - (N - n[0] - n[1]) * log1p(-pi)));
  assert.equal(select.outputs.deviance[0], pass.outputs.batchStat[0]);
  // Gene 1: one cell of none, adds −n·ln(1 − π) together.
  const pi1 = 2 / N;
  const terms1 = 2 * (log(2) - log(4) - log(pi1)) + 2 * (log(2) - log(4) - log1p(-pi1));
  assert.equal(pass.outputs.batchStat[2], 2 * (terms1 - (N - 4) * log1p(-pi1)));
});

test('hvg: the deviance of counts and of rests at and past the end of the table of logarithms is the one of the logarithm itself, bit for bit', () => {
  // Counts of 65,535 and 65,536, rests of the same, and a cell far past both.
  const rows = [[65535, 1, 65535], [65536, 65535, 1], [1, 65536, 0], [900000, 7, 300], [2, 0, 65534]];
  const totals = rows.map(row => row.reduce((sum, y) => sum + y, 0));
  const N = totals.reduce((sum, n) => sum + n, 0);
  for (const orientation of [BY_CELLS, BY_GENES]) {
    const { pass } = selectionOf(rows, { flavor: 'deviance', nTop: 2, orientation });
    for (let gene = 0; gene < 3; gene++) {
      const share = rows.reduce((sum, row) => sum + row[gene], 0) / N;
      let terms = 0;
      let covered = 0;
      rows.forEach((row, cell) => {
        const y = row[gene];
        const n = totals[cell];
        if (y === 0) return;
        let term = y * (log(y) - log(n) - log(share));
        if (n > y) term += (n - y) * (log(n - y) - log(n) - log1p(-share));
        terms += term;
        covered += n;
      });
      assert.equal(pass.outputs.batchStat[gene * 2], 2 * (terms - (N - covered) * log1p(-share)), `gene ${gene}, ${orientation === BY_CELLS ? 'by cells' : 'by genes'}`);
    }
  }
});

test('hvg: Pearson residuals of a 2 × 2 by hand, a cell with no count adds 0, and the distinct totals sum as every cell does', () => {
  const rows = [[2, 1], [0, 3], [0, 0]];
  const { pass } = selectionOf(rows, { flavor: 'pearson_residuals' });
  const totals = [3, 3, 0];
  const genes = [2, 4];
  const clip = Math.sqrt(3);
  const variance = gene => {
    const r = rows.map((row, cell) => pearsonResidual(row[gene], totals[cell] * (genes[gene] / 6), 100, clip));
    const mean = r.reduce((sum, value) => sum + value, 0) / 3;
    return r.reduce((sum, value) => sum + (value - mean) * (value - mean), 0) / 3;
  };
  assert.equal(pearsonResidual(0, 0, 100, clip), 0, 'no count expected, no residual');
  for (const gene of [0, 1]) assert.ok(Math.abs(pass.outputs.batchStat[gene * 2] - variance(gene)) <= 1e-15 * Math.abs(variance(gene)), `gene ${gene}`);

  // Many cells of few distinct totals: summed over the totals, the same as over every cell, within a rounding.
  const rng = makeStream(17);
  const wide = Array.from({ length: 300 }, () => Array.from({ length: 9 }, () => (rng.unit() < 0.4 ? 1 + rng.below(4) : 0)));
  const ours = selectionOf(wide, { flavor: 'pearson_residuals' }).pass.outputs.batchStat;
  const cellTotals = wide.map(row => row.reduce((sum, value) => sum + value, 0));
  const all = cellTotals.reduce((sum, value) => sum + value, 0);
  for (let gene = 0; gene < 9; gene++) {
    const geneTotal = wide.reduce((sum, row) => sum + row[gene], 0);
    let r1 = 0;
    let r2 = 0;
    for (let cell = 0; cell < 300; cell++) {
      const r = pearsonResidual(wide[cell][gene], cellTotals[cell] * (geneTotal / all), 100, Math.sqrt(300));
      r1 += r;
      r2 += r * r;
    }
    const dense = (r2 - (r1 * r1) / 300) / 300;
    assert.ok(Math.abs(ours[gene * 2] - dense) <= 1e-13 * dense, `gene ${gene}: ${ours[gene * 2]} against ${dense}`);
  }
});

test('hvg: seurat_v3\'s clip and the clipped sums of a count past it, by hand from the fit', () => {
  const rng = makeStream(23);
  // Sixty genes over 40 cells, gene g of a mean about g; gene 30's only count, 2,000, gives it the mean of the genes
  // about 50 and far more variance than theirs, so the trend there clips it.
  const G = 60;
  const rows = Array.from({ length: 40 }, (_, cell) => Array.from({ length: G }, (_, gene) => (gene === 30 ? (cell === 7 ? 2000 : 0) : 1 + rng.below(2 * gene + 2))));
  const { pass, select } = selectionOf(rows, { flavor: 'seurat_v3', nTop: 5 });
  const n = 40;
  const moments = Array.from({ length: G }, (_, gene) => {
    let sum = 0;
    let squares = 0;
    for (const row of rows) {
      sum += row[gene];
      squares += row[gene] * row[gene];
    }
    const mean = sum / n;
    return { sum, squares, mean, variance: (squares - n * mean * mean) / (n - 1) };
  });
  const order = moments.map((_, gene) => gene).sort((a, b) => log10(moments[a].mean) - log10(moments[b].mean) || a - b);
  const x = Float64Array.from(order, gene => log10(moments[gene].mean));
  const y = Float64Array.from(order, gene => log10(moments[gene].variance));
  const fitted = new Float64Array(G);
  const window = loessWindowOf(G, 0.3, 2);
  loessFit(x, y, fitted, 0, G, 0.3, 2, new Float64Array(3 * window), new Float64Array(window), new Float64Array(loessWorkLengthOf(window, 2)));
  order.forEach((gene, at) => {
    const std = Math.sqrt(pow(10, fitted[at]));
    const clip = std * Math.sqrt(n) + moments[gene].mean;
    let s1 = 0;
    let s2 = 0;
    for (const row of rows) {
      if (row[gene] === 0) continue;
      const value = Math.min(row[gene], clip);
      s1 += value;
      s2 += value * value;
    }
    const { mean } = moments[gene];
    const expected = (1 / ((n - 1) * (std * std))) * ((n * (mean * mean)) + s2 - 2 * s1 * mean);
    assert.equal(pass.outputs.batchStat[gene * 2], expected, `gene ${gene}`);
  });
  assert.ok(pass.summary.clippedGenes >= 1 && pass.summary.clippedGenes === pass.summary.clippedPairs);
  assert.equal(chosen(select.outputs.highlyVariable).length, 5);
});

test('hvg: seurat and cell_ranger\'s bins: a gene alone in its bin, a gene with no count, equal dispersions, equal percentile edges', () => {
  // seurat over two bins: three genes of a low mean, one alone at a high mean (normalised to 1).
  const rows = [[1, 2, 1, 50, 0], [2, 1, 3, 70, 0], [1, 1, 2, 60, 0], [3, 2, 1, 40, 0]];
  const seurat = selectionOf(rows, { flavor: 'seurat', values: 'raw', nTop: 2, nBins: 2 }).select.outputs;
  assert.equal(seurat.dispersionsNorm[3], 1, 'a gene alone in its bin is normalised to 1');
  assert.ok(Number.isNaN(seurat.dispersionsNorm[4]) && seurat.means[4] === log1p(1e-12), 'a gene with no count: mean 1e-12, no dispersion');
  assert.equal(seurat.highlyVariable[4], 0, 'a gene with no dispersion is never selected');
  // cell_ranger over four genes of each of three means and one of no count: genes alone in their bins have no spread to be ranked by.
  const spreads = [[0, 0, 0, 0], [-1, 1, 0, 0], [-2, 2, 0, 0], [-1, 1, -1, 1]];
  const several = Array.from({ length: 4 }, (_, cell) => [...[2, 5, 9].flatMap(mean => spreads.map(spread => mean + spread[cell])), 0]);
  const ranger = selectionOf(several, { flavor: 'cell_ranger', values: 'raw', nTop: 2 });
  assert.equal(ranger.select.outputs.dispersions[12], 0, 'cell_ranger keeps a dispersion of 0');
  assert.ok(ranger.select.summary.merged > 0, 'genes of one mean have equal percentile edges, merged');
  assert.throws(() => selectionOf(rows, { flavor: 'cell_ranger', values: 'raw', nTop: 2 }), { code: 'no-candidate' });
  // Equal dispersions in a bin: a deviation of 0, no normalised dispersion, so no gene to rank.
  const flat = [[2, 2, 2], [4, 4, 4], [2, 2, 2], [4, 4, 4]];
  assert.throws(() => selectionOf(flat, { flavor: 'seurat', values: 'raw', nTop: 1, nBins: 1 }), { code: 'no-candidate' });
});

test('hvg: exactly the genes asked, ties to the gene first in the file, in a batch too', () => {
  // Genes 0 to 3 hold the same counts, so one deviance; gene 4's is larger. Three asked: gene 4, then 0 and 1.
  const rows = [[2, 2, 2, 2, 9], [1, 1, 1, 1, 0], [3, 3, 3, 3, 1]];
  const { select } = selectionOf(rows, { flavor: 'deviance', nTop: 3 });
  assert.ok(select.outputs.deviance[4] > select.outputs.deviance[0] && [1, 2, 3].every(gene => select.outputs.deviance[gene] === select.outputs.deviance[0]));
  assert.deepEqual(chosen(select.outputs.highlyVariable), [0, 1, 4], 'the tied genes first in the file');
  assert.equal(select.summary.tied, 2, 'two tied with the last taken are left out');
  // seurat in two batches: each batch takes exactly the number asked.
  const rng = makeStream(5);
  const wide = Array.from({ length: 60 }, () => Array.from({ length: 12 }, () => (rng.unit() < 0.6 ? 1 + rng.below(6) : 0)));
  const codes = Array.from({ length: 60 }, (_, cell) => cell % 2);
  const batched = selectionOf(wide, { flavor: 'seurat', values: 'raw', codes, nTop: 4 }).select.outputs;
  const counts = [...batched.nbatches];
  assert.equal(counts.reduce((sum, count) => sum + count, 0), 8, 'four genes a batch');
  assert.deepEqual(chosen(batched.intersection), counts.flatMap((count, gene) => (count === 2 ? [gene] : [])));
});

test('hvg: every flavour by cells and by genes, cut anywhere, over a shuffled scope in batches, some genes in too few cells: the same bytes', () => {
  const rng = makeStream(31);
  // Genes 11 to 13 are in few cells, which Least cells of a gene (25 here) leaves out.
  const rows = Array.from({ length: 90 }, (_, cell) => Array.from({ length: 17 }, (_, gene) => (cell === 4 || gene === 6 ? 0 : rng.unit() < (gene >= 11 && gene <= 13 ? 0.2 : 0.45) ? 1 + rng.below(12) : 0)));
  const codes = Array.from({ length: 90 }, (_, cell) => (cell % 9 === 0 ? -1 : cell % 3));
  const scope = Int32Array.from({ length: 90 }, (_, row) => row).filter(row => row % 4 !== 1).reverse();
  for (const [flavor, values] of [['seurat', 'norm'], ['cell_ranger', 'lognorm'], ['seurat_v3', 'raw'], ['pearson_residuals', 'raw'], ['deviance', 'raw']]) {
    const reference = selectionOf(rows, { flavor, values, codes, scope, nTop: 5, minCells: 25, slotEntries: 1e6, unitEntries: 1e6 });
    for (const orientation of [BY_CELLS, BY_GENES]) {
      for (const [slotEntries, unitEntries] of [[9, 4], [80, 30]]) {
        const { pass, select } = selectionOf(rows, { flavor, values, codes, scope, nTop: 5, minCells: 25, orientation, slotEntries, unitEntries });
        for (const [name, array] of [...Object.entries(pass.outputs), ...Object.entries(select.outputs)]) {
          const expected = pass.outputs[name] === array ? reference.pass.outputs[name] : reference.select.outputs[name];
          assert.equal(bitsOf(array), bitsOf(expected), `${flavor}, ${name}, ${orientation === BY_CELLS ? 'by cells' : 'by genes'}, slots of ${slotEntries}`);
        }
      }
    }
  }
});

test('hvg: each batch scaled to its own target is that batch alone at that target, bit for bit; a cell of no batch has no value', () => {
  const rng = makeStream(17);
  const rows = Array.from({ length: 70 }, (_, cell) => Array.from({ length: 9 }, () => (cell === 5 ? 0 : rng.unit() < 0.5 ? 1 + rng.below(20) : 0)));
  const codes = Array.from({ length: 70 }, (_, cell) => (cell % 11 === 3 ? -1 : cell % 3));
  const targets = Float64Array.of(1234.5, 70, 1e6);
  const matrix = matrixOf(rows);
  const params = { flavor: 'seurat', values: 'norm', targetSum: null, logBase: null, batches: 3 };
  for (const orientation of [BY_CELLS, BY_GENES]) {
    const { outputs } = runInline(HVG_PASS, {
      params,
      inputs: { X: blocksOf(matrix, { orientation, slotEntries: 40, unitEntries: 9 }), scopeRow: new Uint32Array(0), totals: totalsOf(matrix), batchOf: Int32Array.from(codes), batchTarget: targets },
      guard: true,
    });
    for (let b = 0; b < 3; b++) {
      const own = matrixOf(rows.filter((_, cell) => codes[cell] === b));
      const alone = runInline(HVG_PASS, {
        params: { ...params, targetSum: targets[b], batches: 1 },
        inputs: { X: blocksOf(own, { orientation }), scopeRow: new Uint32Array(0), totals: totalsOf(own), batchOf: new Int32Array(0) },
      }).outputs;
      for (let gene = 0; gene < 9; gene++) {
        const at = (gene * 4 + b) * MOMENT_WIDTH;
        assert.equal(bitsOf(outputs.moments.subarray(at, at + MOMENT_WIDTH)), bitsOf(alone.global.subarray(gene * MOMENT_WIDTH, (gene + 1) * MOMENT_WIDTH)), `batch ${b}, gene ${gene}`);
      }
    }
    // The cells of no batch are counted in their slot, and none of them has a value: each entry is missing.
    assert.equal(outputs.cells[3], codes.filter(code => code < 0).length);
    for (let gene = 0; gene < 9; gene++) {
      const entries = rows.filter((row, cell) => codes[cell] < 0 && row[gene] > 0).length;
      assert.equal(outputs.moments[(gene * 4 + 3) * MOMENT_WIDTH + 2], 0, `gene ${gene}: no value of a cell of no batch`);
      assert.equal(outputs.moments[(gene * 4 + 3) * MOMENT_WIDTH + 3], outputs.cells[3] - entries, `gene ${gene}: its cells' entries missing`);
    }
  }
  // A target a batch is of normalised values, and takes the place of one target sum.
  const refused = (changed, code) => assert.throws(() => runInline(HVG_PASS, {
    params: { ...params, ...changed },
    inputs: { X: blocksOf(matrix), scopeRow: new Uint32Array(0), totals: totalsOf(matrix), batchOf: Int32Array.from(codes), batchTarget: targets },
  }), { code });
  refused({ targetSum: 1e4 }, 'hvg-pass-batch-target-sum');
  refused({ batches: 2 }, 'hvg-pass-batch-target-length');
});

test('hvg: each batch its own selection: one batch with no floor selects as the run of no batch; with a floor, each batch selects as its genes in enough cells alone; the union and each gene\'s place', () => {
  const rng = makeStream(23);
  const rows = Array.from({ length: 120 }, (_, cell) => Array.from({ length: 40 }, (_, gene) => {
    const rate = gene % 7 === 2 ? 0.03 : 0.25 + 0.5 * ((gene * 7 + (cell % 3) * 11) % 13) / 13;
    return rng.unit() < rate ? 1 + rng.below(gene % 5 === 0 ? 30 : 6) : 0;
  }));
  const cutoffs = { flavor: 'seurat', values: 'norm', targetSum: 10, nTop: 0, nBins: 8 };
  // One batch, no floor: the run of no batch, by cut-offs.
  const plain = selectionOf(rows, { ...cutoffs, minCells: 0 }).select.outputs;
  const one = selectionOf(rows, { ...cutoffs, minCells: 0, codes: rows.map(() => 0), combine: 'each' }).select;
  assert.deepEqual([...one.outputs.positions.subarray(0, one.summary.selected)], chosen(plain.highlyVariable));
  assert.ok(one.summary.selected > 2, 'the planted genes vary');
  // Three batches with a floor of 3 cells: each batch's genes are those it selects alone over its genes in enough cells.
  const codes = rows.map((_, cell) => (cell % 17 === 0 ? -1 : cell % 3));
  const { select } = selectionOf(rows, { ...cutoffs, minCells: 3, codes, combine: 'each' });
  const union = [...select.outputs.positions.subarray(0, select.summary.selected)];
  const own = [];
  for (let b = 0; b < 3; b++) {
    const cells = rows.filter((_, cell) => codes[cell] === b);
    const kept = Array.from({ length: 40 }, (_, gene) => gene).filter(gene => cells.filter(row => row[gene] > 0).length >= 3);
    // The batch alone on its genes in enough cells, each cell scaled by its total over every gene as the batched pass does.
    const filtered = matrixOf(cells.map(row => kept.map(gene => row[gene])));
    const pass = runInline(HVG_PASS, {
      params: { flavor: 'seurat', values: 'norm', targetSum: 10, logBase: null, batches: 1 },
      inputs: { X: blocksOf(filtered), scopeRow: new Uint32Array(0), totals: totalsOf(matrixOf(cells)), batchOf: new Int32Array(0) },
    }).outputs;
    const alone = runInline(HVG_SELECT, {
      params: { flavor: 'seurat', batches: 1, batched: false, nTop: 0, minCells: 0, nBins: 8, minMean: 0.0125, maxMean: 3, minDisp: 0.5, maxDisp: null },
      inputs: { moments: pass.moments, global: pass.global, batchStat: pass.batchStat, cells: pass.cells },
    }).outputs;
    own.push(chosen(alone.highlyVariable).map(at => kept[at]));
    assert.equal(select.outputs.selectedOf[b], own[b].length, `batch ${b}'s count`);
    // Its place among its genes, in the union's order.
    const places = union.map((gene, at) => select.outputs.member[at * 3 + b]);
    assert.deepEqual(union.filter((gene, at) => places[at] >= 0), own[b], `batch ${b}'s genes`);
    assert.deepEqual(places.filter(place => place >= 0), own[b].map((_, place) => place), `batch ${b}'s places`);
  }
  assert.deepEqual(union, [...new Set(own.flat())].sort((a, b) => a - b), 'the union, ascending');
  assert.ok(own.every(genes => genes.length > 0) && own.some(genes => genes.length !== own[0].length), 'the batches select genes of their own');
  // By a number asked: each batch takes exactly that many of its own genes, and the union may hold more.
  const top = selectionOf(rows, { ...cutoffs, nTop: 4, minCells: 3, codes, combine: 'each' }).select;
  assert.deepEqual([...top.outputs.selectedOf], [4, 4, 4]);
  assert.ok(top.summary.selected >= 4 && top.summary.selected <= 12);
  // Each batch's own selection is of the flavours that select by dispersion.
  assert.throws(() => selectionOf(rows, { flavor: 'deviance', nTop: 3, codes, combine: 'each' }), { code: 'hvg-select-each-without-moments' });
});

test('matrix-totals in groups: each cell\'s total and genes over its own group\'s genes, none for a cell of no group; by cells and by genes, cut anywhere, the same bytes', () => {
  const rng = makeStream(29);
  const rows = Array.from({ length: 50 }, (_, cell) => Array.from({ length: 10 }, () => (cell === 7 ? 0 : rng.unit() < 0.5 ? 1 + rng.below(9) : 0)));
  const matrix = matrixOf(rows);
  const genes = [0, 2, 3, 5, 6, 8, 9];
  // Group 0 reads the stream's genes at even places, group 1 those at places under 4.
  const member = new Int32Array(genes.length * 2).fill(-1);
  const counts = [0, 0];
  genes.forEach((_, at) => {
    if (at % 2 === 0) member[at * 2] = counts[0]++;
    if (at < 4) member[at * 2 + 1] = counts[1]++;
  });
  const scope = Int32Array.from({ length: 50 }, (_, row) => 49 - row).filter(row => row % 6 !== 4);
  const groupOf = Int32Array.from(scope, row => (row % 5 === 0 ? -1 : row % 2));
  const runs = [];
  for (const orientation of [BY_CELLS, BY_GENES]) {
    for (const slotEntries of [7, 400]) {
      runs.push(runInline(MATRIX_TOTALS, {
        params: { groups: 2 },
        inputs: { X: blocksOf(matrix, { orientation, scope, genes, slotEntries, unitEntries: 5 }), scopeRow: passOrderOf(scope).scopeRow, genes: new Int32Array(0), groupOf, member },
        guard: true,
      }).outputs);
    }
  }
  const { total, nonzero } = runs[0];
  scope.forEach((row, at) => {
    const group = groupOf[at];
    const read = group < 0 ? [] : genes.filter((_, place) => member[place * 2 + group] >= 0);
    const expected = read.reduce((sum, gene) => sum + rows[row][gene], 0);
    if (group < 0) assert.ok(Number.isNaN(total[at]) && nonzero[at] === 0, `row ${row}, of no group`);
    else assert.equal(total[at], expected, `row ${row}'s total`);
    if (group >= 0) assert.equal(nonzero[at], read.filter(gene => rows[row][gene] > 0).length, `row ${row}'s genes`);
  });
  for (const run of runs.slice(1)) for (const name of ['total', 'nonzero']) assert.equal(bitsOf(run[name]), bitsOf(runs[0][name]), name);
});

test('group-medians: each group\'s median of its kept cells\' values above 0 as numpy takes it (the middle, or the mean of the two middle), the cells kept, a group of none', () => {
  const values = Float64Array.of(5, 3, 0, 8, 2, 9, 4, 7, 1, 6, 3, 11, 0, 4.5, NaN, 2);
  const count = Uint32Array.of(3, 4, 5, 2, 3, 3, 9, 3, 3, 1, 3, 3, 3, 3, 3, 3);
  const groupOf = Int32Array.of(0, 0, 0, 0, 1, 1, 1, 1, 0, 1, -1, 1, 1, 1, 1, 7);
  const { outputs, summary } = runInline(GROUP_MEDIANS, { params: { groups: 3, least: 3 }, inputs: { values, count, groupOf }, guard: true });
  const kept = Array.from(groupOf, (code, cell) => (code >= 0 && code < 3 && count[cell] >= 3 ? code : -1));
  assert.deepEqual([...outputs.kept], kept);
  const numpyMedian = group => {
    const above = [...values].filter((value, cell) => kept[cell] === group && value > 0 && Number.isFinite(value)).sort((a, b) => a - b);
    if (above.length === 0) return NaN;
    const middle = above.length >> 1;
    return above.length % 2 === 1 ? above[middle] : (above[middle - 1] + above[middle]) / 2;
  };
  assert.deepEqual([...outputs.median], [0, 1, 2].map(numpyMedian));
  assert.deepEqual([...outputs.cells], [0, 1, 2].map(group => kept.filter(code => code === group).length));
  assert.deepEqual(summary, { cells: 16, kept: kept.filter(code => code >= 0).length, groupsEmpty: 1 });
  // An even count: group 0 keeps 5, 3, 1 and a 0 that is no value above 0; group 1 keeps an even six.
  assert.equal(outputs.median[0], 3);
  assert.equal(outputs.median[1], (4.5 + 7) / 2);
});

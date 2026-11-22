/**
 * What a matrix pass is made of (`assets/js/numerics/pass/`): the one rule
 * of a canonical entry and of an entry's kind, the cut of a pass into
 * blocks and units, the blocks of a matrix held in memory, and the per-cell
 * sums, per-gene moments and Pearson residuals every pass program uses.
 *
 * - An entry is the same bits however it is read: `canonicalInto` is
 *   `sparseColumnOf`'s rule and scipy's `sum_duplicates` + `eliminate_zeros`
 *   wherever float32 sums are exact, and the stored order of duplicates
 *   decides a sum where they are not.
 * - A matrix stored by rows and the same one stored by genes give the same
 *   per-cell sums, per-gene moments and `matrix-totals` bits, read either
 *   way and under any cut: the trees of a pass depend on neither.
 * - A cut is whole majors, never more entries a block than its slot unless
 *   one major is larger, and the integers a program is handed say so.
 *
 * Without it a reader and a program could disagree on what an entry is, or
 * a pass of a file stored by genes could differ in its last bits from the
 * same file stored by cells, with nothing to say so.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { sparseColumnOf } from '../assets/js/data/sparse-column-index.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { BY_CELLS, BY_GENES, SLOT_ENTRIES, passCuts, passPlan } from '../assets/js/numerics/pass/cuts.js';
import { blocksOf, exampleCounts, firstAtOrAfter, inMemoryMatrix, passOrderOf, streamOfMatrix } from '../assets/js/numerics/pass/blocks.js';
import { canonicalInto } from '../assets/js/numerics/pass/entries.js';
import { COUNT, ENTRY_COUNTERS, NEGATIVE, NON_FINITE, NOT_INTEGER, addEntryKinds, entryKind } from '../assets/js/numerics/pass/kinds.js';
import { CELL_GRAIN, GENE_GROUP, GENE_RUNS_MOST, geneRunEnd, geneRunFirst, geneRunsOf, grainsOf, groupsOf, rowUnitOf } from '../assets/js/numerics/pass/grain.js';
import { MOMENT_WIDTH, addMoment, finishMoments } from '../assets/js/numerics/pass/moments.js';
import { pearsonResidual } from '../assets/js/numerics/pass/pearson.js';
import { addGeneToCells, nonzeroOfRow, sumOfRow } from '../assets/js/numerics/pass/sums.js';
import { MATRIX_TOTALS } from '../assets/js/numerics/programs/matrix-totals.js';
import { makeStream } from '../assets/js/numerics/rng.js';

const bitsOf = array => Buffer.from(array.buffer, array.byteOffset, array.byteLength);
const sameBits = (actual, expected, what) => assert.ok(bitsOf(actual).equals(bitsOf(expected)), `${what}: the bytes differ`);

/** Canonical entries of one major the long way: a map in stored order, summed in float32, zeros dropped. */
function canonicalModel(minor, values) {
  const sums = new Map();
  minor.forEach((index, e) => sums.set(index, sums.has(index) ? Math.fround(sums.get(index) + values[e]) : Math.fround(values[e])));
  const kept = [...sums].filter(([, sum]) => sum !== 0).sort(([left], [right]) => left - right);
  return { minor: kept.map(([index]) => index), values: kept.map(([, sum]) => sum) };
}

/** A CSR with duplicates, unsorted rows, stored zeros and float64 values, and the same entries by genes. */
function awkwardMatrix(rng, rows, genes, { counts }) {
  const indptr = [0];
  const indices = [];
  const data = [];
  for (let row = 0; row < rows; row++) {
    const stored = rng.below(9);
    for (let k = 0; k < stored; k++) {
      indices.push(rng.below(genes));
      data.push(counts ? rng.below(5) : (rng.unit() - 0.25) * 1e3 / 3);
    }
    indptr.push(indices.length);
  }
  return { format: 'csr', shape: [rows, genes], indptr, indices, data };
}

/** The same matrix stored by genes (each gene's entries in ascending row; a row's duplicates in its stored order). */
function asCsc({ shape: [rows, genes], indptr, indices, data }) {
  const byGene = Array.from({ length: genes }, () => []);
  for (let row = 0; row < rows; row++) {
    for (let e = indptr[row]; e < indptr[row + 1]; e++) byGene[indices[e]].push([row, data[e]]);
  }
  const ptr = [0];
  const rowsOf = [];
  const values = [];
  for (const entries of byGene) {
    for (const [row, value] of entries) {
      rowsOf.push(row);
      values.push(value);
    }
    ptr.push(rowsOf.length);
  }
  return { format: 'csc', shape: [rows, genes], indptr: ptr, indices: rowsOf, data: values };
}

test('a canonical entry: sorted, duplicates summed in stored order in float32, zeros dropped, NaN kept', () => {
  const rng = makeStream(5);
  for (let trial = 0; trial < 200; trial++) {
    const length = rng.below(30);
    const minor = Array.from({ length }, () => rng.below(12));
    const values = Array.from({ length }, () => (rng.below(4) === 0 ? 0 : (rng.unit() - 0.5) * 2 ** (rng.below(60) - 30)));
    if (length > 3 && trial % 7 === 0) values[1] = NaN;
    const outMinor = new Int32Array(length + 2).fill(-7);
    const outValues = new Float32Array(length + 2).fill(-7);
    const end = canonicalInto(minor, values, 0, length, outMinor, outValues, 2);
    const expected = canonicalModel(minor, values);
    assert.deepEqual([...outMinor.subarray(2, end)], expected.minor, `trial ${trial}: the minor indices`);
    sameBits(outValues.subarray(2, end), Float32Array.from(expected.values), `trial ${trial}: the values`);
    assert.deepEqual([...outMinor.subarray(0, 2)], [-7, -7], 'nothing is written before `at`');
  }
  // A duplicate added at its stored precision: 1 + 2^-30 (a float64) added to 1 is 2 in float32, not 2 + 2^-29.
  const outMinor = new Int32Array(1);
  const outValues = new Float32Array(1);
  assert.equal(canonicalInto([4, 4], [1, 1 + 2 ** -30], 0, 2, outMinor, outValues, 0), 1);
  assert.equal(outValues[0], Math.fround(1 + Math.fround(1) + 2 ** -30));
  // A major longer than one sorted run (2^21 entries): its runs are merged, a duplicate's earlier entries first.
  // Unsorted, every index stored many times across the runs, values whose float32 sum depends on their order,
  // stored zeros and pairs that cancel.
  const long = 2 ** 21 + 2 ** 19 + 17;
  const longMinor = new Uint32Array(long);
  const longValues = new Float64Array(long);
  for (let e = 0; e < long; e++) {
    longMinor[e] = rng.below(3000) * 7 + (e % 5 === 0 ? 2 ** 31 : 0);
    const kind = rng.below(8);
    longValues[e] = kind === 0 ? 0 : kind === 1 ? 1e8 : kind === 2 ? -1e8 : (rng.unit() - 0.5) * 2 ** (rng.below(40) - 20);
  }
  const longOutMinor = new Uint32Array(long);
  const longOutValues = new Float32Array(long);
  const longEnd = canonicalInto(longMinor, longValues, 0, long, longOutMinor, longOutValues, 0);
  const longExpected = canonicalModel(longMinor, longValues);
  assert.deepEqual([...longOutMinor.subarray(0, longEnd)], longExpected.minor, 'a long major: the minor indices');
  sameBits(longOutValues.subarray(0, longEnd), Float32Array.from(longExpected.values), 'a long major: the values');
  // Ascending entries made canonical in place.
  const minor = Int32Array.of(0, 2, 2, 5, 6, 6);
  const values = Float32Array.of(1, 2, -2, 3, 4, 5);
  assert.equal(canonicalInto(minor, values, 0, 6, minor, values, 0), 3);
  assert.deepEqual([...minor.subarray(0, 3)], [0, 5, 6]);
  assert.deepEqual([...values.subarray(0, 3)], [1, 3, 9]);
});

test('a gene read for the analyses is a canonical entry, bit for bit, and scipy sums integer duplicates to the same values', () => {
  const rng = makeStream(8);
  for (let trial = 0; trial < 100; trial++) {
    const count = rng.below(40);
    const rows = Array.from({ length: count }, () => rng.below(25)).sort((left, right) => left - right);
    const values = Float64Array.from({ length: count }, () => (trial % 2 === 0 ? rng.below(4) : (rng.unit() - 0.5) * 7.3));
    const column = sparseColumnOf(rows, values, count, 25);
    const outMinor = new Uint32Array(count);
    const outValues = new Float32Array(count);
    const end = canonicalInto(rows, values, 0, count, outMinor, outValues, 0);
    sameBits(column.indices, outMinor.subarray(0, end), `trial ${trial}: the cells`);
    sameBits(column.values, outValues.subarray(0, end), `trial ${trial}: the values`);
    if (trial % 2 === 0) {
      // Integer counts: any order of summation is exact, so scipy's sum_duplicates + eliminate_zeros is the float64 sum.
      const scipy = new Map();
      rows.forEach((row, e) => scipy.set(row, (scipy.get(row) ?? 0) + values[e]));
      const kept = [...scipy].filter(([, sum]) => sum !== 0);
      assert.deepEqual([...column.indices], kept.map(([row]) => row));
      assert.deepEqual([...column.values], kept.map(([, sum]) => sum));
    }
  }
});

test('the kind of an entry: a count, or not finite, negative, or not a whole number, in that order', () => {
  const cases = [[0, COUNT], [3, COUNT], [2 ** 53, COUNT], [1e300, COUNT], [-0, COUNT], [NaN, NON_FINITE], [Infinity, NON_FINITE], [-Infinity, NON_FINITE], [-1, NEGATIVE], [-0.5, NEGATIVE], [0.5, NOT_INTEGER], [2 ** -1074, NOT_INTEGER]];
  for (const [value, kind] of cases) assert.equal(entryKind(value), kind, `the kind of ${value}`);
  assert.equal(ENTRY_COUNTERS.length, 4);
  const counters = new Float64Array(6);
  addEntryKinds(counters, 2, Float32Array.of(1, NaN, -2, 0.5, 4, NaN), 0, 6);
  assert.deepEqual([...counters], [0, 0, 2, 2, 1, 1], 'a NaN is counted once, as not finite');
  assert.equal(firstAtOrAfter(Int32Array.of(1, 3, 3, 8), 0, 4, 3), 1);
  assert.equal(firstAtOrAfter(Int32Array.of(1, 3, 3, 8), 0, 4, 9), 4);
  assert.equal(firstAtOrAfter(Int32Array.of(1, 3, 3, 8), 2, 4, 0), 2);
});

test('grains, gene groups and the row unit', () => {
  assert.equal(CELL_GRAIN, 64);
  assert.equal(GENE_GROUP, 256);
  assert.deepEqual([0, 1, 64, 65, 128].map(grainsOf), [0, 1, 1, 2, 2]);
  assert.deepEqual([0, 256, 257].map(groupsOf), [0, 1, 2]);
  // Suo's matrix (561,947 cells, 43,691,461 entries) and the rule's edges.
  assert.equal(rowUnitOf(43_691_461, 561_947), 2048);
  assert.equal(rowUnitOf(10 ** 9, 1000), 64, 'a dense matrix: a grain');
  assert.equal(rowUnitOf(100, 10 ** 6), 4096, 'a very sparse one: the most');
  assert.equal(rowUnitOf(0, 0), 4096);
  assert.equal(rowUnitOf(2 ** 18 * 1000, 1000 * 512), 512, 'exactly 2^18 entries a unit of 512 rows');
  for (const [entries, rows] of [[1e7, 3e4], [5e5, 7e3], [1e8, 1e6]]) {
    const unit = rowUnitOf(entries, rows);
    assert.equal(unit % CELL_GRAIN, 0, 'whole grains');
    assert.ok(unit === 64 || unit * (entries / rows) <= 2 ** 18, 'about 2^18 entries');
  }
  // Runs of genes: every gene in one run, in order, none empty, at most GENE_RUNS_MOST (300 genes: 60 runs of 5).
  for (const G of [0, 1, 63, 64, 65, 127, 300, 400, 5103, 36_601]) {
    const { units, genesAUnit } = geneRunsOf(G);
    const runs = Array.from({ length: units }, (_, u) => [geneRunFirst({ G, genesAUnit }, u), geneRunEnd({ G, genesAUnit }, u)]);
    assert.ok(units >= 1 && units <= GENE_RUNS_MOST, `${G} genes: ${units} runs`);
    assert.deepEqual(runs.flatMap(([from, to]) => Array.from({ length: to - from }, (_, at) => from + at)), Array.from({ length: G }, (_, at) => at), `${G} genes: each once, in order`);
    if (G > 0) assert.ok(runs.every(([from, to]) => to > from), `${G} genes: no empty run`);
  }
  assert.deepEqual(geneRunsOf(300), { units: 60, genesAUnit: 5 });
});

test('a cut is whole majors fitting a slot; one larger than a slot is a block alone', () => {
  assert.deepEqual([...passCuts([3, 4, 2, 9, 1, 1, 0, 5, 1], 7)], [0, 2, 3, 4, 8, 9]);
  assert.deepEqual([...passCuts([], 7)], [0]);
  assert.deepEqual([...passCuts([0, 0, 0], 1)], [0, 3], 'majors with no entry join the block before them');
  assert.deepEqual([...passCuts([2.5, 2.5, 2.5], 5)], [0, 2, 3], 'a bound need not be whole');

  const byCells = passPlan({ orientation: BY_CELLS, rows: 200, genes: 30, majorEntries: [10, 30, 25, 5], slotEntries: 40 });
  assert.deepEqual([...byCells.plan.cuts], [0, 2, 4]);
  // The last block's grains hold rows 128 to 199: 72 rows.
  assert.deepEqual(byCells.integers, { orientation: 0, rows: 200, genes: 30, genesWithEntries: 30, entries: 70, blocks: 2, blockMajors: 128, slotEntries: 40, blockUnits: 2, rowUnit: 64, rowUnits: 4, grains: 4 });
  // The genes that hold an entry: by cells as the reader says (every selected gene where it says nothing), by genes
  // the majors that hold one unless said.
  assert.equal(passPlan({ orientation: BY_CELLS, rows: 200, genes: 30, majorEntries: [10, 30, 25, 5], genesWithEntries: 12 }).integers.genesWithEntries, 12);
  assert.equal(passPlan({ orientation: BY_GENES, rows: 10, genes: 4, majorEntries: [0, 3, 0, 1] }).integers.genesWithEntries, 2);
  assert.throws(() => passPlan({ orientation: BY_CELLS, rows: 10, genes: 4, majorEntries: [1], genesWithEntries: 5 }), /from 0 to its 4 selected genes/);

  const byGenes = passPlan({ orientation: BY_GENES, rows: 1000, genes: 6, majorEntries: [4, 4, 4, 12, 1, 1], slotEntries: 12, unitEntries: 5 });
  assert.deepEqual([...byGenes.plan.cuts], [0, 3, 4, 6]);
  assert.deepEqual([...byGenes.plan.unitCuts], [0, 1, 2, 3, 4, 6]);
  assert.deepEqual([...byGenes.plan.unitFirst], [0, 3, 4, 5]);
  assert.equal(byGenes.integers.blockUnits, 3);
  assert.equal(byGenes.integers.slotEntries, 12);
  assert.equal(byGenes.integers.rowUnit, rowUnitOf(26, 1000));
  assert.equal(passPlan({ orientation: BY_GENES, rows: 1000, genes: 1, majorEntries: [3], rowUnit: 128 }).integers.rowUnits, 8);
  assert.equal(passPlan({ orientation: BY_GENES, rows: 10, genes: 1, majorEntries: [3] }).integers.slotEntries, 3, 'a slot holds what the largest block holds');
  assert.ok(SLOT_ENTRIES === 2 ** 21);

  const none = passPlan({ orientation: BY_CELLS, rows: 0, genes: 4, majorEntries: [] });
  assert.equal(none.integers.blocks, 0);
  assert.throws(() => passPlan({ orientation: BY_GENES, rows: 10, genes: 2, majorEntries: [1] }), RangeError);
  assert.throws(() => passPlan({ orientation: BY_GENES, rows: 10, genes: 1, majorEntries: [1], rowUnit: 100 }), RangeError);
  assert.throws(() => passPlan({ orientation: 2, rows: 10, genes: 1, majorEntries: [1] }), RangeError);
});

test('the blocks of a matrix: the scope\'s cells in stored order, the selected genes, each major ascending', () => {
  const rng = makeStream(2);
  const matrix = inMemoryMatrix(awkwardMatrix(rng, 150, 20, { counts: false }));
  const scope = Int32Array.of(140, 3, 77, 9, 100, 64, 63, 65, 0);
  const genes = [1, 4, 5, 9, 19];
  const { storedRows, scopeRow, permuted } = passOrderOf(scope);
  assert.deepEqual([...storedRows], [0, 3, 9, 63, 64, 65, 77, 100, 140]);
  assert.deepEqual([...scopeRow], [8, 1, 3, 6, 5, 7, 2, 4, 0]);
  assert.equal(permuted, true);
  assert.equal(passOrderOf([2, 5, 9]).permuted, false);
  assert.throws(() => passOrderOf([4, 2, 4]), RangeError);

  /** Every (pass row, selected gene, value) a source's blocks hold, in a fixed order. */
  const entriesOf = source => {
    const out = [];
    for (let j = 0; j < source.integers.blocks; j++) {
      const { head, ptr, minor, val } = source.block(j);
      assert.equal(head[2], minor.length);
      assert.equal(ptr.length, head[1] - head[0] + 1);
      assert.ok(head[2] <= source.integers.slotEntries);
      for (let m = 0; m < head[1] - head[0]; m++) {
        for (let e = ptr[m]; e < ptr[m + 1]; e++) {
          if (e > ptr[m]) assert.ok(minor[e] > minor[e - 1], 'ascending within a major');
          const [row, k] = source.integers.orientation === BY_CELLS ? [head[0] + m, minor[e]] : [minor[e], head[0] + m];
          out.push([row, k, val[e]]);
        }
      }
    }
    return out.sort((left, right) => left[0] - right[0] || left[1] - right[1]);
  };
  const expected = [];
  storedRows.forEach((row, p) => {
    const { indptr, indices, values } = matrix.byRows;
    for (let e = indptr[row]; e < indptr[row + 1]; e++) if (genes.includes(indices[e])) expected.push([p, genes.indexOf(indices[e]), values[e]]);
  });
  for (const orientation of [BY_CELLS, BY_GENES]) {
    for (const slotEntries of [1, 7, undefined]) {
      const source = blocksOf(matrix, { orientation, scope, genes, slotEntries });
      assert.deepEqual(entriesOf(source), expected, `orientation ${orientation}, slots of ${slotEntries}`);
      assert.equal(source.integers.rows, scope.length);
      assert.equal(source.integers.genes, genes.length);
    }
  }
  assert.throws(() => blocksOf(matrix, { genes: [3, 3] }), RangeError);
  assert.throws(() => blocksOf(matrix, { genes: [20] }), RangeError);
  const stream = streamOfMatrix(matrix, { slotEntries: 9 });
  assert.equal(stream.integers.blocks, blocksOf(matrix, { slotEntries: 9 }).integers.blocks, 'a stream example reads as it is given');
  assert.equal(stream.cut({ orientation: BY_GENES, slotEntries: undefined }).integers.slotEntries, blocksOf(matrix, { orientation: BY_GENES, slotEntries: 9 }).integers.slotEntries);
});

test('a CSR and its CSC: the same canonical entries, per-cell sums, moments and matrix-totals, read either way', () => {
  const rng = makeStream(11);
  for (const counts of [true, false]) {
    const csr = awkwardMatrix(rng, 260, 23, { counts });
    const byRows = inMemoryMatrix(csr);
    const byGenes = inMemoryMatrix(asCsc(csr));
    sameBits(byRows.byRows.values, byGenes.byRows.values, 'the entries by rows');
    sameBits(byRows.byGenes.values, byGenes.byGenes.values, 'the entries by genes');
    sameBits(byRows.byRows.indices, byGenes.byRows.indices, 'the genes of the entries');

    const scope = Int32Array.from({ length: 260 }, (_, row) => row).filter(row => row % 3 !== 1).reverse();
    const genes = [0, 2, 3, 5, 8, 13, 21, 22];
    const n = scope.length;
    const G = genes.length;
    const runs = [];
    for (const matrix of [byRows, byGenes]) {
      for (const orientation of [BY_CELLS, BY_GENES]) {
        for (const slotEntries of [5, 60, 2 ** 31 - 1]) {
          const source = blocksOf(matrix, { orientation, scope, genes, slotEntries, unitEntries: 17, rowUnit: 64 });
          // The per-cell sums and the per-gene moments of the pass's own trees, from the blocks.
          const sums = new Float64Array(n);
          const nonzero = new Uint32Array(n);
          const moments = new Float64Array(G * MOMENT_WIDTH);
          for (let j = 0; j < source.integers.blocks; j++) {
            const { head, ptr, minor, val } = source.block(j);
            for (let m = 0; m < head[1] - head[0]; m++) {
              if (orientation === BY_CELLS) {
                sums[head[0] + m] = sumOfRow(val, ptr[m], ptr[m + 1]);
                nonzero[head[0] + m] = nonzeroOfRow(val, ptr[m], ptr[m + 1]);
                for (let e = ptr[m]; e < ptr[m + 1]; e++) addMoment(moments, minor[e] * MOMENT_WIDTH, val[e]);
              } else {
                addGeneToCells(sums, nonzero, minor, val, ptr[m], ptr[m + 1]);
                for (let e = ptr[m]; e < ptr[m + 1]; e++) addMoment(moments, (head[0] + m) * MOMENT_WIDTH, val[e]);
              }
            }
          }
          for (let k = 0; k < G; k++) finishMoments(moments, k * MOMENT_WIDTH, n, moments);
          const { scopeRow } = passOrderOf(scope);
          const { outputs, summary } = runInline(MATRIX_TOTALS, { params: {}, inputs: { X: source, scopeRow, genes: Int32Array.of(0, 4, 7) }, guard: true });
          runs.push({ what: `${matrix === byRows ? 'csr' : 'csc'}, orientation ${orientation}, slots of ${slotEntries}`, sums, nonzero, moments, outputs, summary, scopeRow });
        }
      }
    }
    const [first, ...others] = runs;
    for (const run of others) {
      sameBits(run.sums, first.sums, `${run.what}: the per-cell sums`);
      sameBits(run.nonzero, first.nonzero, `${run.what}: the counts of genes`);
      sameBits(run.moments, first.moments, `${run.what}: the moments`);
      for (const name of ['total', 'nonzero', 'geneTotal']) sameBits(run.outputs[name], first.outputs[name], `${run.what}: ${name}`);
      assert.deepEqual(run.summary, first.summary, `${run.what}: the summary`);
    }
    // matrix-totals places the pass's sums at scope rows.
    first.scopeRow.forEach((s, p) => {
      assert.equal(first.outputs.total[s], first.sums[p]);
      assert.equal(first.outputs.nonzero[s], first.nonzero[p]);
    });
  }
});

test('the moments are the mean and ddof-1 variance of the known values, scanpy\'s formula, a missing value left out', () => {
  const rng = makeStream(4);
  for (const rows of [1, 2, 3, 50, 1000]) {
    const values = Float64Array.from({ length: rows }, () => (rng.below(3) === 0 ? 0 : rng.below(7) === 0 ? NaN : rng.unit() * 20));
    const acc = new Float64Array(MOMENT_WIDTH);
    for (const value of values) addMoment(acc, 0, value);
    const out = new Float64Array(MOMENT_WIDTH + 1);
    finishMoments(acc, 0, rows, out, 1);
    const known = [...values].filter(Number.isFinite);
    const n = known.length;
    assert.equal(out[4], n, `${rows} rows: n`);
    assert.equal(out[3], known.filter(value => value !== 0).length, `${rows} rows: the cells with a value`);
    if (n === 0) {
      assert.ok(Number.isNaN(out[1]) && Number.isNaN(out[2]));
      continue;
    }
    // numpy's two-pass mean and var(ddof=1).
    const mean = known.reduce((sum, value) => sum + value, 0) / n;
    assert.ok(Math.abs(out[1] - mean) <= 1e-13 * Math.max(1, Math.abs(mean)), `${rows} rows: the mean`);
    if (n === 1) {
      assert.ok(Number.isNaN(out[2]), 'the variance of one value is not known');
      continue;
    }
    const variance = known.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (n - 1);
    assert.ok(Math.abs(out[2] - variance) <= 1e-11 * Math.max(1, variance), `${rows} rows: the variance ${out[2]}, numpy's ${variance}`);
  }
  // Equal values: the variance is 0, never below.
  const acc = new Float64Array(MOMENT_WIDTH);
  for (let i = 0; i < 9; i++) addMoment(acc, 0, 0.1);
  finishMoments(acc, 0, 9, acc);
  assert.ok(acc[1] >= 0 && acc[1] < 1e-15);
});

test('the Pearson residual: the negative binomial\'s, clipped, and 0 where nothing is expected', () => {
  const theta = 100;
  for (const [y, mu] of [[0, 0.3], [5, 0.3], [2, 7.5], [0, 40], [130, 40]]) {
    const raw = (y - mu) / Math.sqrt(mu + mu * mu / theta);
    assert.equal(pearsonResidual(y, mu, theta, Infinity), raw);
    assert.equal(pearsonResidual(y, mu, theta, 3), Math.min(3, Math.max(-3, raw)));
  }
  assert.equal(pearsonResidual(0, 0, theta, 10), 0);
  assert.equal(pearsonResidual(4, 0, theta, 10), 0);
  assert.equal(pearsonResidual(1000, 0.01, theta, Math.sqrt(400)), 20);
  assert.equal(pearsonResidual(0, 1e6, 1e9, Math.sqrt(400)), -20);
});

test('matrix-totals: a cell\'s total and genes, a gene\'s total, and the counts of entries that are not counts', () => {
  const rng = makeStream(9);
  const matrix = exampleCounts(rng, { rows: 90, genes: 14, density: 0.4, values: { 0: -1, 3: 2.5, 6: NaN, 9: Infinity } });
  const { indptr, indices, values } = matrix.byRows;
  for (const orientation of [BY_CELLS, BY_GENES]) {
    const { outputs, summary } = runInline(MATRIX_TOTALS, {
      params: {}, inputs: { X: blocksOf(matrix, { orientation, slotEntries: 30 }), scopeRow: new Uint32Array(0), genes: Int32Array.of(0, 13) }, guard: true,
    });
    for (let row = 0; row < 90; row++) {
      let total = 0;
      let genes = 0;
      for (let e = indptr[row]; e < indptr[row + 1]; e++) {
        if (!Number.isFinite(values[e])) continue;
        total += values[e];
        genes++;
      }
      assert.equal(outputs.total[row], total, `row ${row}'s total`);
      assert.equal(outputs.nonzero[row], genes, `row ${row}'s genes`);
    }
    for (const [k, gene] of [[0, 0], [1, 13]]) {
      let total = 0;
      for (let e = 0; e < indices.length; e++) if (indices[e] === gene && Number.isFinite(values[e])) total += values[e];
      assert.equal(outputs.geneTotal[k], total, `gene ${gene}'s total`);
    }
    assert.equal(summary.cells, 90);
    assert.equal(summary.entries, indices.length);
    assert.deepEqual([summary.nonFinite, summary.negative, summary.nonInteger], [2, 1, 1]);
    assert.equal(summary.total, outputs.total.reduce((sum, value) => sum + value, 0));
  }
  assert.throws(() => runInline(MATRIX_TOTALS, { params: {}, inputs: { X: blocksOf(matrix), scopeRow: new Uint32Array(3), genes: new Int32Array(0) } }), /scopeRow/);
});

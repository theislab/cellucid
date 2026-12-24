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
 * - A block a run holds packed comes back as it was, whatever its values.
 * - A cut is whole majors, never more entries a block than its slot unless
 *   one major is larger, and the integers a program is handed say so.
 *
 * Without it a reader and a program could disagree on what an entry is, or
 * a pass of a file stored by genes could differ in its last bits from the
 * same file stored by cells, with nothing to say so.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { sparseColumnOf } from '../assets/js/data/sparse-column-index.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { BY_CELLS, BY_GENES, SLOT_ENTRIES, passCuts, passPlan, passPlanAtMost } from '../assets/js/numerics/pass/cuts.js';
import { blocksOf, exampleCounts, firstAtOrAfter, inMemoryMatrix, passOrderOf, streamOfMatrix } from '../assets/js/numerics/pass/blocks.js';
import { canonicalInto } from '../assets/js/numerics/pass/entries.js';
import { COUNT, ENTRY_COUNTERS, NEGATIVE, NON_FINITE, NOT_INTEGER, addEntryKinds, entryKind } from '../assets/js/numerics/pass/kinds.js';
import { CELL_GRAIN, GENE_GROUP, GENE_RUNS_MOST, geneRunEnd, geneRunFirst, geneRunsOf, grainsOf, groupsOf, rowUnitOf } from '../assets/js/numerics/pass/grain.js';
import { majorsAt, majorsOf, majorsOfMost, passCutOf } from '../assets/js/numerics/pass/majors.js';
import { MOMENT_WIDTH, addMoment, finishMoments } from '../assets/js/numerics/pass/moments.js';
import { packBlock, packedMostBytes, unpackBlock } from '../assets/js/numerics/pass/packed.js';
import { pearsonResidual } from '../assets/js/numerics/pass/pearson.js';
import { addGeneToCells, nonzeroOfRow, sumOfRow } from '../assets/js/numerics/pass/sums.js';
import { PIECE_HEAD, TABLE_WIDTH, keptBytesOf, loadPiece, packGene, pieceBytesMost, pieceWords, storePiece } from '../assets/js/numerics/pass/tiles.js';
import { MATRIX_TOTALS } from '../assets/js/numerics/programs/matrix-totals.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { ARENA_PAGE_BYTES } from '../assets/js/numerics/engine/layout.js';
import { makeMemory } from '../assets/js/utils/large-arrays.js';
import { twin } from './helpers/numerics-twin.mjs';

const KERNELS = new WebAssembly.Module(readFileSync(new URL('../assets/wasm/numerics.wasm', import.meta.url)));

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
  assert.equal(rowUnitOf(100, 3000), 64, 'of few rows, no fewer units than a gang shares');
  assert.equal(rowUnitOf(100, 64 * 512), 512, 'exactly 64 units');
  assert.equal(rowUnitOf(0, 0), 64);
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
  assert.deepEqual(byCells.integers, { orientation: 0, rows: 200, genes: 30, genesWithEntries: 30, entries: 70, entriesMost: 70, blocks: 2, blockMajors: 128, slotEntries: 40, blockUnits: 2, rowUnit: 64, rowUnits: 4, grains: 4, fractional: 0 });
  // The genes that hold an entry: by cells as the reader says (every selected gene where it says nothing), by genes
  // the majors that hold one unless said.
  assert.equal(passPlan({ orientation: BY_CELLS, rows: 200, genes: 30, majorEntries: [10, 30, 25, 5], genesWithEntries: 12 }).integers.genesWithEntries, 12);
  assert.equal(passPlan({ orientation: BY_GENES, rows: 10, genes: 4, majorEntries: [0, 3, 0, 1] }).integers.genesWithEntries, 2);
  assert.throws(() => passPlan({ orientation: BY_CELLS, rows: 10, genes: 4, majorEntries: [1], genesWithEntries: 5 }), { code: 'pass-gene-count' });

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

test('the most a cut can be bounds every cut of as many entries: its blocks, its slots and its units, however the entries lie over the majors', () => {
  const rng = makeStream(11, 'majors');
  const slotEntries = 100;
  const unitEntries = 20;
  let past = 0;
  for (let round = 0; round < 400; round++) {
    const orientation = rng.below(2) === 0 ? BY_CELLS : BY_GENES;
    const count = 1 + rng.below(60);
    // Majors of every size: far below a slot, about half of one (which leave a slot emptiest), larger than one, none.
    const size = [5, 60, 130, 51][rng.below(4)];
    const majorEntries = Float64Array.from({ length: count }, () => (rng.below(6) === 0 ? 0 : rng.below(size + 1)));
    const pass = { orientation, rows: count * CELL_GRAIN, genes: count, slotEntries, unitEntries };
    const cut = passPlan({ ...pass, majorEntries });
    const majors = majorsOf(pass.rows, majorEntries);
    const most = passPlanAtMost({ ...pass, entriesMost: majors.entriesMost, largestMajor: majors.largestMajor });
    for (const name of ['entries', 'entriesMost', 'blocks', 'slotEntries', 'blockUnits', ...(orientation === BY_GENES ? ['blockMajors'] : [])]) {
      if (name === 'blockUnits' && orientation === BY_CELLS) continue;
      assert.ok(most.integers[name] >= cut.integers[name], `round ${round}: ${name} ${most.integers[name]} against ${cut.integers[name]} of ${majorEntries.join(' ')}`);
    }
    assert.deepEqual([most.plan.cuts.length, most.plan.cuts[0], most.plan.cuts.at(-1)], [most.integers.blocks + 1, 0, count], 'its plan arrays are of its blocks');
    // The same entries spread evenly are cut into fewer blocks than these: what a price may not be worked out from.
    if (passPlan({ ...pass, majorEntries: new Float64Array(count).fill(majors.entriesMost / count) }).integers.blocks < cut.integers.blocks) past++;
  }
  assert.ok(past > 100, `${past} cuts of more blocks than an even spread's`);
});

test('the majors of a pass at another share of the cells, and at genes no one has chosen yet, hold what a pass over those can', () => {
  const rng = makeStream(5, 'share');
  const rows = 6400;
  const entries = Float64Array.from({ length: 200 }, (_, gene) => (gene % 7 === 0 ? rows : rng.below(rows)));
  const majors = majorsOf(rows, entries);
  assert.deepEqual([majors.entriesMost, majors.largestMajor], [entries.reduce((sum, count) => sum + count, 0), rows]);
  // A share of the cells drawn at random: each gene holds no more than its majors say, nor they more than a cell each.
  const share = 640;
  const at = majorsAt(majors, share, BY_GENES);
  const drawn = Float64Array.from(entries, count => Array.from({ length: share }, () => (rng.unit() < count / rows ? 1 : 0)).reduce((sum, one) => sum + one, 0));
  drawn.forEach((count, gene) => assert.ok(count <= at.majorEntries[gene] && at.majorEntries[gene] <= Math.min(share, entries[gene]), `gene ${gene}: ${count} of ${at.majorEntries[gene]}`));
  assert.ok(at.entriesMost < 0.25 * majors.entriesMost, `${at.entriesMost} of ${majors.entriesMost}: about its share`);
  // By cells the rows' own grains; more cells than anyone counted, the same rate and no major known.
  const grains = majorsOf(200, Float64Array.of(10, 30, 25, 5));
  assert.deepEqual([...majorsAt(grains, 128, BY_CELLS).majorEntries], [10, 30]);
  assert.equal(majorsAt(grains, 200, BY_CELLS), grains);
  assert.deepEqual(majorsAt(grains, 400, BY_CELLS), { rows: 400, majorEntries: null, entriesMost: 140, largestMajor: 30, geneMost: null });
  // Any choice of as many genes holds at most what the fullest ones do, and is cut into no more.
  const most = majorsOfMost(majors, 50, BY_GENES);
  for (let round = 0; round < 20; round++) {
    const chosen = Array.from(entries.keys()).sort(() => rng.unit() - 0.5).slice(0, 50).sort((a, b) => a - b);
    const of = majorsOf(rows, Float64Array.from(chosen, gene => entries[gene]));
    assert.ok(of.entriesMost <= most.entriesMost && of.largestMajor <= most.largestMajor);
    const pass = { orientation: BY_GENES, rows, genes: 50, slotEntries: 20_000 };
    assert.ok(passCutOf({ ...pass, majors: of }).integers.blocks <= passCutOf({ ...pass, majors: most }).integers.blocks);
  }
  assert.equal(majorsOfMost(majors, 200, BY_GENES), majors, 'every gene is every gene');
  // What a traversal is expected to read is a program's work; the most it can read is its room.
  const { integers } = passCutOf({ orientation: BY_GENES, rows, genes: 200, majors, entries: 1000 });
  assert.deepEqual([integers.entries, integers.entriesMost], [1000, majors.entriesMost]);
});

test('by cells, whose rows hold every gene\'s entries, what the selected genes hold bounds what a pass over them reads, at any share of the cells and of genes no one has chosen yet, and moves no block', () => {
  const rng = makeStream(6, 'selected');
  const rows = 100 * CELL_GRAIN;
  const every = Float64Array.from({ length: 100 }, () => 2000 + rng.below(2000));
  const selected = Float64Array.from({ length: 20 }, () => rng.below(rows));
  const sum = values => values.reduce((total, value) => total + value, 0);
  const pass = { orientation: BY_CELLS, rows, genes: selected.length, slotEntries: 20_000 };
  const unknown = passCutOf({ ...pass, majors: majorsOf(rows, every) });
  const known = passCutOf({ ...pass, majors: majorsOf(rows, every, selected), entries: 100 });
  assert.deepEqual([unknown.integers.entriesMost, known.integers.entriesMost, known.integers.entries], [sum(every), sum(selected), 100]);
  assert.deepEqual([...known.plan.cuts], [...unknown.plan.cuts], 'the blocks are cut by what the rows hold');
  assert.equal(known.integers.slotEntries, unknown.integers.slotEntries, 'and hold it until they are filtered');
  // Rows that hold less than the genes' own bounds together: theirs.
  assert.equal(passCutOf({ ...pass, majors: majorsOf(rows, new Float64Array(100).fill(1), selected) }).integers.entriesMost, 100);
  // A share of the cells drawn at random holds of each gene no more than its share says, nor than a cell each.
  const share = rows / 10;
  const at = majorsAt(majorsOf(rows, every, selected), share, BY_CELLS);
  selected.forEach((entries, gene) => {
    const drawn = Array.from({ length: share }, () => (rng.unit() < entries / rows ? 1 : 0)).reduce((total, one) => total + one, 0);
    assert.ok(drawn <= at.geneMost[gene] && at.geneMost[gene] <= Math.min(share, entries), `gene ${gene}: ${drawn} of ${at.geneMost[gene]}`);
  });
  assert.ok(sum(at.geneMost) < 0.25 * sum(selected));
  // More cells than anyone counted: the same rate, at most one a cell, in a cut no major is known of.
  const more = majorsAt(majorsOf(rows, every, selected), 3 * rows, BY_CELLS);
  assert.equal(more.majorEntries, null);
  selected.forEach((entries, gene) => assert.ok(more.geneMost[gene] >= 3 * entries && more.geneMost[gene] <= 3 * rows, `gene ${gene}`));
  assert.equal(passCutOf({ ...pass, rows: 3 * rows, majors: more }).integers.entriesMost, sum(more.geneMost));
  // Genes a selection the run makes first will choose: at most the fullest ones.
  const most = majorsOfMost(majorsOf(rows, every, selected), 5, BY_CELLS);
  assert.deepEqual([...most.geneMost], [...selected].sort((a, b) => a - b).slice(15));
  assert.equal(most.majorEntries, every, 'the rows as they are');
  assert.equal(majorsOfMost(majorsOf(rows, every), 5, BY_CELLS).geneMost, null, 'nothing known, nothing bounded');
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

test('a block packed and unpacked is the block, bit for bit: whole numbers small and large, any other value, -0, a NaN\'s own bits, a stored zero, minors on every side of 65,536; and it holds no more than said', () => {
  const rng = makeStream(20261222, 3);
  const odd = [-0, 0, NaN, Infinity, -Infinity, 255, 256, 65_535, 65_536, 16_777_216, 3e9, 1e-45, -1, 0.5];
  let narrowest = Infinity;
  for (let round = 0; round < 600; round++) {
    const minors = [50, 65_536, 65_537, 200_000, 560_646][round % 5];
    const majors = 1 + rng.below(20);
    // Blocks of counts alone, of few values that are none, and of many.
    const others = [0, 0.02, 0.5, 1][round % 4];
    const largest = [3, 300, 70_000][round % 3];
    const ptr = [0];
    const minor = [];
    const val = [];
    for (let major = 0; major < majors; major++) {
      const held = new Set(Array.from({ length: rng.below(60) }, () => rng.below(minors)));
      for (const each of [...held].sort((left, right) => left - right)) {
        minor.push(each);
        val.push(rng.unit() < others ? odd[rng.below(odd.length)] : rng.below(largest));
      }
      ptr.push(minor.length);
    }
    const entries = minor.length;
    // As the reader's slots are: longer than the block they hold.
    const block = { ptr: Int32Array.from([...ptr, 7]), minor: Int32Array.from([...minor, 7]), val: Float32Array.from([...val, 7]) };
    if (entries > 0 && round % 7 === 0) new Uint32Array(block.val.buffer)[rng.below(entries)] = 0x7fc12345;
    const packed = packBlock(block, { majors, entries, minors, rounded: 2 });
    assert.ok(packed.bytes <= packedMostBytes({ blocks: 1, majors, entries, minors }), `${packed.bytes} bytes of ${entries} entries`);
    assert.deepEqual([packed.entries, packed.rounded], [entries, 2]);
    const out = { ptr: new Int32Array(majors + 1), minor: new Int32Array(entries), val: new Float32Array(entries) };
    unpackBlock(packed, out);
    sameBits(out.ptr, block.ptr.subarray(0, majors + 1), 'where each major starts');
    sameBits(out.minor, block.minor.subarray(0, entries), 'the minors');
    sameBits(out.val, block.val.subarray(0, entries), 'the values');
    if (entries > 200) narrowest = Math.min(narrowest, packed.bytes / entries);
  }
  assert.ok(narrowest < 4, `small counts take about 3 bytes an entry: ${narrowest}`);
});

test('a gene kept is read back the very values in the very rows: few values a cell and many, rows close together and far apart, any float32; and a piece holds no more than said, nor all the pieces than the most said', () => {
  const rng = makeStream(20261223, 5);
  const odd = [-0, 0, NaN, Infinity, -Infinity, Math.fround(1e-45), -1, 0.5, 3e9];
  for (let round = 0; round < 300; round++) {
    const rowUnit = [1, 15, 16, 64, 512][round % 5];
    const genes = 1 + rng.below(12);
    const share = [0.002, 0.05, 0.4, 1][round % 4];
    // Fewer values than a cell's table holds, more of them, and one an entry.
    const drawn = [() => 1 + rng.below(9), () => 1 + rng.below(60), () => Math.fround(rng.unit() * 10), () => odd[rng.below(odd.length)]][round % 7 % 4];
    const lists = Array.from({ length: genes }, () => {
      const kept = Array.from({ length: rowUnit }, (_, row) => row).filter(() => rng.unit() < share);
      return { rows: kept, values: kept.map(() => drawn()) };
    });
    const table = new Float32Array(rowUnit * TABLE_WIDTH);
    const piece = new Uint8Array(pieceBytesMost(genes, rowUnit));
    let bytes = PIECE_HEAD;
    for (const { rows, values } of lists) bytes = packGene(piece, bytes, Int32Array.from(rows), Float64Array.from(values), 0, rows.length, table, 0);
    const entries = lists.reduce((sum, { rows }) => sum + rows.length, 0);
    assert.ok(bytes <= piece.length, `${bytes} bytes of a piece of ${piece.length} at the most`);
    const { least, most, expected } = keptBytesOf({ byGenes: true, entries, rows: rowUnit, genes, rowUnits: 1, rowUnit, blocks: 1, runs: 1, counts: true });
    assert.ok(least <= bytes && bytes <= most && least <= expected && expected <= most, `${bytes} bytes of ${entries} entries, ${least} said at the least and ${most} at the most`);
    // Read by the kernel, and by its twin, where the kernels' memory holds them.
    const at = { piece: 64, table: 64 + Math.ceil(piece.length / 64) * 64 };
    at.rows = at.table + table.byteLength;
    at.values = Math.ceil((at.rows + 4 * (rowUnit + 1)) / 64) * 64;
    const memory = makeMemory(Math.ceil((at.values + 8 * rowUnit) / ARENA_PAGE_BYTES), { shared: true });
    const { exports } = new WebAssembly.Instance(KERNELS, { env: { memory } });
    // Kept in whole words, somewhere in the room, and brought there.
    const words = pieceWords(bytes);
    const kept = new Int32Array(words + 5);
    storePiece(kept, 3, piece, words);
    loadPiece(kept, 3, new Int32Array(memory.buffer, at.piece, piece.length / 4));
    new Float32Array(memory.buffer).set(table, at.table / 4);
    for (const [reader, kernels] of [['the kernel', exports], ['its twin', twin(memory.buffer)]]) {
      let from = PIECE_HEAD;
      for (const [gene, list] of lists.entries()) {
        const count = kernels.tile_gene(at.piece, from, at.table, at.rows, rowUnit, at.values);
        from = new Int32Array(memory.buffer, at.rows, rowUnit + 1)[rowUnit];
        assert.deepEqual([[...new Int32Array(memory.buffer, at.rows, count)], [...new Float64Array(memory.buffer, at.values, count)]], [list.rows, list.values], `gene ${gene}, read by ${reader}`);
      }
      assert.equal(from, bytes);
    }
  }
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

test('matrix-totals: a cell\'s total and genes, a gene\'s total, and the counts of entries that are not counts; a value that is not finite is refused', () => {
  const rng = makeStream(9);
  const matrix = exampleCounts(rng, { rows: 90, genes: 14, density: 0.4, values: { 0: -1, 3: 2.5 } });
  const { indptr, indices, values } = matrix.byRows;
  for (const orientation of [BY_CELLS, BY_GENES]) {
    const { outputs, summary } = runInline(MATRIX_TOTALS, {
      params: {}, inputs: { X: blocksOf(matrix, { orientation, slotEntries: 30 }), scopeRow: new Uint32Array(0), genes: Int32Array.of(0, 13) }, guard: true,
    });
    for (let row = 0; row < 90; row++) {
      let total = 0;
      let genes = 0;
      for (let e = indptr[row]; e < indptr[row + 1]; e++) {
        total += values[e];
        genes++;
      }
      assert.equal(outputs.total[row], total, `row ${row}'s total`);
      assert.equal(outputs.nonzero[row], genes, `row ${row}'s genes`);
    }
    for (const [k, gene] of [[0, 0], [1, 13]]) {
      let total = 0;
      for (let e = 0; e < indices.length; e++) if (indices[e] === gene) total += values[e];
      assert.equal(outputs.geneTotal[k], total, `gene ${gene}'s total`);
    }
    assert.equal(summary.cells, 90);
    assert.equal(summary.entries, indices.length);
    assert.deepEqual([summary.nonFinite, summary.negative, summary.nonInteger], [0, 1, 1]);
    assert.equal(summary.total, outputs.total.reduce((sum, value) => sum + value, 0));
  }
  assert.throws(() => runInline(MATRIX_TOTALS, { params: {}, inputs: { X: blocksOf(matrix), scopeRow: new Uint32Array(3), genes: new Int32Array(0) } }), { code: 'stream-scope-row-length' });
  // The other genes of a cell with a missing value are not its library.
  const missing = exampleCounts(makeStream(9), { rows: 90, genes: 14, density: 0.4, values: { 0: -1, 6: NaN, 9: Infinity } });
  for (const orientation of [BY_CELLS, BY_GENES]) {
    assert.throws(
      () => runInline(MATRIX_TOTALS, { params: {}, inputs: { X: blocksOf(missing, { orientation, slotEntries: 30 }), scopeRow: new Uint32Array(0), genes: new Int32Array(0) } }),
      error => error instanceof KernelRefusal && error.code === 'matrix-not-finite' && error.facts.count === 2,
    );
  }
});

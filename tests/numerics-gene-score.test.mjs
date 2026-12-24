/**
 * A gene score computed from a matrix pass (`numerics/programs/gene-score.js`)
 * against its references, read by cells and by genes: scanpy's
 * `score_genes` and the UCell reference of
 * `tests/fixtures/analysis/scanpy-reference.json`, and the definitions of
 * the mean, the median and the mean z-score; and the incremental moments of
 * `numerics/scores/column-moments.js` against the whole loop's (`describeSample`, `sampleSumOfSquares`), the gene's
 * entries cut in any pieces.
 *
 * UCell read by genes takes the cells in parts: its scores are the
 * definition's whatever the parts, and what its run holds, as the memory
 * model counts it, grows with the matrix's stream, not with the cells times
 * the set.
 *
 * The same bytes on gangs and under every cut are
 * `numerics-programs.test.mjs`'s (the program's examples).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { planChain } from '../assets/js/numerics/engine/chain.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { blocksOf, inMemoryMatrix, passOrderOf } from '../assets/js/numerics/pass/blocks.js';
import { BY_CELLS, BY_GENES, passPlan } from '../assets/js/numerics/pass/cuts.js';
import { buffersOf, shapeOf } from '../assets/js/numerics/program.js';
import { GENE_SCORE } from '../assets/js/numerics/programs/gene-score.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import {
  MOMENT_STATE_WIDTH, addMomentEntry, addSquareEntry, describeSample, momentStateCount, momentStateMean, momentStateSquares, sampleSumOfSquares,
} from '../assets/js/numerics/scores/column-moments.js';

/** A column's moments as the analyses take them: `describeSample`'s mean and counts, `sampleSumOfSquares` about it. */
function momentsOf(sample) {
  const described = describeSample(sample, 'Gene column');
  return { mean: described.mean, m2: sampleSumOfSquares(sample, described), nonZero: described.nonZero, n: described.n };
}

const REFERENCE = JSON.parse(readFileSync(new URL('./fixtures/analysis/scanpy-reference.json', import.meta.url), 'utf8'));
const { var_names: GENES, X } = REFERENCE.data;
const CELLS = X.length;
const MATRIX = inMemoryMatrix({
  format: 'csr',
  shape: [CELLS, GENES.length],
  indptr: X.reduce((pointers, row) => [...pointers, pointers.at(-1) + row.filter(value => value !== 0).length], [0]),
  indices: X.flatMap(row => row.flatMap((value, gene) => (value === 0 ? [] : [gene]))),
  data: X.flatMap(row => row.filter(value => value !== 0)),
});

function lcg(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

function float32Ulp(value) {
  const f = Math.fround(Math.abs(value));
  return f === 0 ? 2 ** -149 : 2 ** (Math.floor(Math.log2(f)) - 23);
}

/**
 * The program's scores of `set` (var positions, in the set's order) over every cell, read `orientation`: the stream
 * every gene (`wide`) or the set's genes alone.
 */
function scoreOf(matrix, set, params, { orientation, wide, scope = null, rowUnit }) {
  const selected = wide ? Int32Array.from({ length: matrix.genes }, (_, gene) => gene) : Int32Array.from(set).sort();
  const position = new Map(Array.from(selected, (gene, k) => [gene, k]));
  const cells = scope ?? Int32Array.from({ length: matrix.rows }, (_, row) => row);
  const heldEntries = set.reduce((sum, gene) => sum + matrix.byGenes.indptr[gene + 1] - matrix.byGenes.indptr[gene], 0);
  const { outputs, summary } = runInline(GENE_SCORE, {
    params: { values: 'stored', heldEntries, ...params },
    inputs: {
      X: blocksOf(matrix, { orientation, scope: cells, genes: selected, slotEntries: 512, unitEntries: 64, rowUnit }),
      scopeRow: scope === null ? new Uint32Array(0) : passOrderOf(scope).scopeRow,
      totals: new Float64Array(0),
      setGenes: Int32Array.from(set, gene => position.get(gene)),
    },
  });
  return { ...outputs, summary, selected };
}

const BOTH = [['by cells', BY_CELLS], ['by genes', BY_GENES]];

test('the incremental moments of a gene fed in pieces are the whole loop\'s bits', () => {
  const random = lcg(11);
  const columns = [
    Float32Array.from({ length: 300 }, () => (random() < 0.6 ? 0 : Math.fround(random() * 7 - 2))),
    Float32Array.from({ length: 300 }, (_, k) => (k % 37 === 0 ? NaN : random() < 0.5 ? 0 : Math.fround(1e6 + random()))),
    new Float32Array(50).fill(3),
    new Float32Array(50),
    Float32Array.of(NaN, NaN, 0),
  ];
  for (const column of columns) {
    const indices = Uint32Array.from({ length: column.length }, (_, k) => k).filter(k => column[k] !== 0);
    const expected = momentsOf({ length: column.length, indices, values: Float32Array.from(indices, k => column[k]) });
    for (const pieces of [1, 2, 7, column.length]) {
      const state = new Float64Array(MOMENT_STATE_WIDTH);
      const cut = Math.ceil(indices.length / pieces);
      for (let from = 0; from < indices.length; from += cut) {
        for (let k = from; k < Math.min(indices.length, from + cut); k++) addMomentEntry(state, 0, column[indices[k]]);
      }
      const mean = momentStateMean(state, 0, column.length);
      for (const k of indices) addSquareEntry(state, 0, column[k], mean);
      assert.ok(Object.is(mean, expected.mean), `the mean in ${pieces} pieces`);
      assert.ok(Object.is(momentStateSquares(state, 0, column.length), expected.m2), `the sum of squares in ${pieces} pieces`);
      assert.equal(momentStateCount(state, 0, column.length), expected.n);
    }
  }
});

for (const [name, expected] of Object.entries(REFERENCE.score_genes)) {
  for (const [how, orientation] of BOTH) {
    test(`gene-score's module score, ${name}, ${how}: every cell's score is scanpy's`, () => {
      const set = expected.genes.map(gene => GENES.indexOf(gene));
      const out = scoreOf(MATRIX, set, { flavor: 'module', ctrlSize: expected.ctrl_size, nBins: expected.n_bins, seed: 0, draws: 1 }, { orientation, wide: true });
      const controls = Array.from(out.controls.subarray(0, out.summary.controls), k => out.selected[k]);
      assert.ok(controls.length > 0 && controls.every(gene => !set.includes(gene)), 'controls, none of the set');
      for (let cell = 0; cell < CELLS; cell++) {
        const mean = genes => genes.reduce((sum, gene) => sum + X[cell][gene], 0) / genes.length;
        const own = mean(set);
        const control = mean(controls);
        assert.ok(Math.abs(own - control - expected.scores[cell]) <= 1e-12, `cell ${cell}: the controls are scanpy's`);
        const tolerance = float32Ulp(Math.max(Math.abs(own), Math.abs(control))) + float32Ulp(expected.scores[cell]);
        assert.ok(Math.abs(out.score[cell] - expected.scores[cell]) <= tolerance, `cell ${cell}: ${out.score[cell]} vs ${expected.scores[cell]}`);
      }
    });
  }
}

test('gene-score\'s module score by several draws: each cell\'s score by each is the bits a run of that seed makes, on a shuffled scope, by cells and by genes', () => {
  const set = [7, 2, 11].filter(gene => gene < GENES.length);
  const scope = Int32Array.from({ length: CELLS }, (_, row) => (row * 7 + 3) % CELLS);
  assert.equal(new Set(scope).size, CELLS, 'a shuffle');
  const params = { flavor: 'module', ctrlSize: 2, nBins: 5 };
  // The seeds run past the last of 32 bits, where the next is 0.
  const seeds = [2 ** 32 - 2, 2 ** 32 - 1, 0, 1, 2, 3];
  for (const [how, orientation] of BOTH) {
    const at = { orientation, wide: true, scope, rowUnit: 64 };
    const one = seeds.map(seed => scoreOf(MATRIX, set, { ...params, seed, draws: 1 }, at));
    const all = scoreOf(MATRIX, set, { ...params, seed: seeds[0], draws: seeds.length }, at);
    assert.deepEqual(all.score, one[0].score, `${how}: the score is the seed's own`);
    assert.deepEqual(all.controls.subarray(0, all.summary.controls), one[0].controls.subarray(0, one[0].summary.controls), `${how}: and so are the controls`);
    assert.equal(one[0].drawScore.length, 0);
    const more = seeds.length - 1;
    for (let d = 0; d < more; d++) assert.deepEqual(Float32Array.from({ length: CELLS }, (_, row) => all.drawScore[row * more + d]), one[d + 1].score, `${how}: seed ${seeds[d + 1]}`);
    assert.ok(new Set(one.map(run => run.score.join())).size > 2, 'the seeds draw other controls');
  }
});

for (const [name, expected] of Object.entries(REFERENCE.ucell)) {
  test(`gene-score's UCell, ${name}: the reference rounded to float32, by cells and by genes`, () => {
    const set = expected.genes.map(gene => GENES.indexOf(gene));
    for (const [how, orientation] of BOTH) {
      const out = scoreOf(MATRIX, set, { flavor: 'ucell', maxRank: expected.max_rank }, { orientation, wide: true });
      for (let cell = 0; cell < CELLS; cell++) assert.equal(out.score[cell], Math.fround(expected.scores[cell]), `${how}, cell ${cell}`);
    }
  });
}

/**
 * UCell's score of each cell by its definition: every gene of the cell ranked by its value, highest first, ties at
 * their average rank, a rank at or past `maxRank` counted as `maxRank`; NaN where a set gene has no value.
 */
function ucellDefinition(dense, cells, set, maxRank) {
  const genes = dense.length;
  const cap = Math.min(maxRank, genes);
  const size = set.length;
  const fewest = (size * (size + 1)) / 2;
  return Float32Array.from(cells, cell => {
    let rankSum = 0;
    for (const gene of set) {
      const value = dense[gene][cell];
      if (Number.isNaN(value)) return NaN;
      let greater = 0;
      let equal = 0;
      for (let other = 0; other < genes; other++) {
        const v = dense[other][cell];
        if (v > value) greater++;
        else if (v === value) equal++;
      }
      const rank = greater + (equal + 1) / 2;
      rankSum += rank >= cap ? cap : rank;
    }
    return 1 - (rankSum - fewest) / (size * cap - fewest);
  });
}

test('gene-score\'s UCell read by genes is its definition however its cells are taken in parts: one part, several, a row unit\'s rows each', () => {
  const random = lcg(9);
  const rows = 700;
  const genes = 40;
  const dense = Array.from({ length: genes }, (_, gene) => Float32Array.from({ length: rows }, () => {
    const r = random();
    if (gene === 6 && r < 0.01) return NaN;
    // Few distinct values: ties within a cell, and with its zeros.
    return r < 0.65 ? 0 : Math.fround(1 + Math.floor(random() * 6));
  }));
  const matrix = inMemoryMatrix({
    format: 'csc',
    shape: [rows, genes],
    indptr: dense.reduce((pointers, column) => [...pointers, pointers.at(-1) + column.filter(value => value !== 0).length], [0]),
    indices: dense.flatMap(column => Array.from(column.keys()).filter(cell => column[cell] !== 0)),
    data: dense.flatMap(column => Array.from(column).filter(value => value !== 0)),
  });
  const cells = Int32Array.from({ length: rows }, (_, row) => row);
  const parts = new Set();
  // A set of few genes takes one part; one of most genes several, the more the shorter a row unit.
  for (const set of [[17, 3], Array.from({ length: 30 }, (_, k) => (k * 7) % genes)]) {
    const expected = ucellDefinition(dense, cells, set, 25);
    for (const rowUnit of [64, 128, undefined]) {
      const X = blocksOf(matrix, { orientation: BY_GENES, scope: cells, genes: Int32Array.from({ length: genes }, (_, gene) => gene), slotEntries: 512, unitEntries: 64, rowUnit });
      parts.add(shapeOf(GENE_SCORE, { flavor: 'ucell', values: 'stored', maxRank: 25, heldEntries: 0 }, { setGenes: set.length, totals: 0, scopeRow: 0 }, { X }, { X: 2 }).ucellParts);
      const out = scoreOf(matrix, set, { flavor: 'ucell', maxRank: 25 }, { orientation: BY_GENES, wide: true, rowUnit });
      for (let cell = 0; cell < rows; cell++) assert.ok(Object.is(out.score[cell], expected[cell]), `${set.length} genes, row units of ${rowUnit ?? 'the rule'}, cell ${cell}: ${out.score[cell]} vs ${expected[cell]}`);
    }
  }
  assert.ok(parts.has(1) && [...parts].some(count => count > 2), `the runs took ${[...parts].join(', ')} parts`);
});

test('gene-score\'s UCell read by genes holds a ranking context no larger than its stream: at Suo\'s shape the memory model counts it within the scale bar on both transports', () => {
  // Suo: 561,947 cells, 5,103 genes stored by genes, 43,691,461 entries; a list of 100 genes.
  const rows = 561_947;
  const genes = 5_103;
  const entries = 43_691_461;
  const majorEntries = Float64Array.from({ length: genes }, (_, gene) => Math.floor(entries / genes) + (gene < entries % genes ? 1 : 0));
  const X = passPlan({ orientation: BY_GENES, rows, genes, majorEntries });
  const K = 100;
  const params = { flavor: 'ucell', values: 'stored', maxRank: 1500, heldEntries: Math.ceil((entries * K) / genes) };
  const inputLengths = { setGenes: K, totals: 0, scopeRow: 0 };
  const S = shapeOf(GENE_SCORE, params, inputLengths, { X }, { X: X.integers.blocks });
  const specs = buffersOf(GENE_SCORE, S);
  const held = ['uSorted', 'uSlot', 'uGreater', 'uEqual', 'uStored'].reduce((sum, name) => sum + specs[name].bytes, 0);
  assert.ok(S.ucellParts > 1, `${S.ucellParts} part`);
  assert.ok(held <= entries * 8 + S.rowUnits * S.partRows * (16 * K + 12), `its context holds ${held} bytes, its stream ${entries * 8}`);
  // The scale bar of a step's count (`compute.md` §5.1): 3 GiB, on eight workers, shared or handed over.
  for (const transport of ['shared', 'handed']) {
    const plan = planChain([{ program: GENE_SCORE, params, inputLengths, streams: { X: { ...X, slots: X.integers.blocks } } }], { transport, workers: 8 });
    assert.ok(plan.heldBytes <= 3 * 2 ** 30, `${transport}: ${(plan.heldBytes / 2 ** 30).toFixed(2)} GiB counted`);
  }
});

test('gene-score\'s mean, median and mean z-score are their definitions, a set out of var order, on a shuffled scope, by cells and by genes', () => {
  const random = lcg(5);
  const rows = 500;
  const genes = 30;
  const dense = Array.from({ length: genes }, (_, gene) => Float32Array.from({ length: rows }, () => {
    const r = random();
    if (gene % 7 === 3 && r < 0.02) return NaN;
    return r < 0.7 ? 0 : Math.fround(Math.exp(random() * 3) - 1);
  }));
  const matrix = inMemoryMatrix({
    format: 'csc',
    shape: [rows, genes],
    indptr: dense.reduce((pointers, column) => [...pointers, pointers.at(-1) + column.filter(value => value !== 0).length], [0]),
    indices: dense.flatMap(column => Array.from(column.keys()).filter(cell => column[cell] !== 0)),
    data: dense.flatMap(column => Array.from(column).filter(value => value !== 0)),
  });
  const set = [17, 3, 24, 10, 0, 29];
  const scope = Int32Array.from({ length: rows }, (_, row) => row).filter(row => row % 9 !== 4);
  for (let i = scope.length - 1; i > 0; i--) {
    const k = Math.floor(random() * (i + 1));
    [scope[i], scope[k]] = [scope[k], scope[i]];
  }
  const values = cell => set.map(gene => dense[gene][cell]);
  // The z-score of each gene over the scope, ddof 1, of its finite values.
  const z = set.map(gene => {
    const finite = Array.from(scope, cell => dense[gene][cell]).filter(Number.isFinite);
    const mean = finite.reduce((a, b) => a + b, 0) / finite.length;
    const sd = Math.sqrt(finite.reduce((a, b) => a + (b - mean) ** 2, 0) / (finite.length - 1));
    return { mean, sd };
  });
  for (const [how, orientation] of BOTH) {
    const mean = scoreOf(matrix, set, { flavor: 'mean' }, { orientation, wide: false, scope }).score;
    const median = scoreOf(matrix, set, { flavor: 'median' }, { orientation, wide: false, scope }).score;
    const meanZ = scoreOf(matrix, set, { flavor: 'mean_z' }, { orientation, wide: true, scope }).score;
    scope.forEach((cell, at) => {
      const finite = values(cell).filter(Number.isFinite);
      // The mean: single-precision sums in the set's order.
      let sum = 0;
      for (const value of finite) sum = Math.fround(sum + value);
      assert.ok(Object.is(mean[at], finite.length === 0 ? NaN : Math.fround(sum / finite.length)), `${how}, mean of cell ${cell}`);
      const sorted = [...finite].sort((a, b) => a - b);
      const middle = sorted.length >> 1;
      const wanted = sorted.length === 0 ? NaN : sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
      assert.ok(Object.is(median[at], Math.fround(wanted)), `${how}, median of cell ${cell}`);
      const zs = values(cell).map((value, s) => (value - z[s].mean) / z[s].sd).filter(Number.isFinite);
      const zMean = zs.reduce((a, b) => a + b, 0) / zs.length;
      assert.ok(Math.abs(meanZ[at] - zMean) <= 1e-6 * Math.max(1, Math.abs(zMean)), `${how}, mean z-score of cell ${cell}: ${meanZ[at]} vs ${zMean}`);
    });
  }
});

test('gene-score refuses a set it cannot hold or name: entries past heldEntries, none stated, a gene twice', () => {
  const set = [0, 5, 10];
  const params = { flavor: 'module', ctrlSize: 5, nBins: 5, seed: 0, draws: 1 };
  // By genes a wider stream holds the set's entries within the bound it is given, and needs one.
  assert.throws(() => scoreOf(MATRIX, set, { ...params, heldEntries: 3 }, { orientation: BY_GENES, wide: true }), { code: 'gene-score-entries' });
  assert.throws(() => scoreOf(MATRIX, set, { ...params, heldEntries: undefined }, { orientation: BY_GENES, wide: true }), { code: 'gene-score-held-entries' });
  // By cells nothing is held: no bound is read.
  assert.doesNotThrow(() => scoreOf(MATRIX, set, { ...params, heldEntries: undefined }, { orientation: BY_CELLS, wide: true }));
  assert.throws(() => scoreOf(MATRIX, [0, 5, 0], params, { orientation: BY_CELLS, wide: true }), { code: 'gene-score-genes' });
});

test('gene-score refuses a max rank with no room for the set, by its code', () => {
  assert.throws(
    () => scoreOf(MATRIX, [0, 1, 2, 3, 4], { flavor: 'ucell', maxRank: 2 }, { orientation: BY_CELLS, wide: true }),
    error => error instanceof KernelRefusal && error.code === 'max-rank' && error.facts.maxRank === 2 && error.facts.genes === 5,
  );
});

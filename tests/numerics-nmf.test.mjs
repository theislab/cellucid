/**
 * The programs of gene programs (`assets/js/numerics/programs/`):
 * `cell-rows`, which lays the selected genes' values out cell by cell, and
 * `nmf`, which factorizes them from many starts, on made data whose programs
 * are known. That they give the same bytes on any number of workers and over
 * both transports is `numerics-programs`'; their agreement with cNMF on real
 * cells is `compute-validation-gene-programs`'.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { planChain } from '../assets/js/numerics/engine/chain.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { BY_CELLS, BY_GENES } from '../assets/js/numerics/pass/cuts.js';
import { blocksOf, exampleCounts, inMemoryMatrix, passOrderOf } from '../assets/js/numerics/pass/blocks.js';
import { CELL_ROWS, cellRowsOf } from '../assets/js/numerics/programs/cell-rows.js';
import { NMF } from '../assets/js/numerics/programs/nmf.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { makeStream } from '../assets/js/numerics/rng.js';

const KERNELS = new WebAssembly.Module(readFileSync(new URL('../assets/wasm/numerics.wasm', import.meta.url)));

const layOut = (X, params = {}, sampleOf = new Int32Array(0), scopeRow = new Uint32Array(0)) => runInline(CELL_ROWS, { params: { learn: null, groups: 0, seed: 0, ...params }, inputs: { X, scopeRow, sampleOf } });

const factorize = (inputs, params) => runInline(NMF, { params: { restarts: 4, rounds: 1000, seed: 0, ...params }, inputs, kernels: KERNELS });

/** Pearson's correlation of two rows. */
function correlation(a, b) {
  const mean = row => row.reduce((sum, x) => sum + x, 0) / row.length;
  const [ma, mb] = [mean(a), mean(b)];
  let [ab, aa, bb] = [0, 0, 0];
  for (let i = 0; i < a.length; i++) {
    ab += (a[i] - ma) * (b[i] - mb);
    aa += (a[i] - ma) ** 2;
    bb += (b[i] - mb) ** 2;
  }
  return ab / Math.sqrt(aa * bb);
}

/** Cells made of `programs` known programs, each strong in its own genes and shared by every cell in its own measure. */
function planted({ cells = 900, genes = 60, programs = 3, seed = 3 } = {}) {
  const rng = makeStream(seed);
  const spectra = Array.from({ length: programs }, (_, p) => Array.from({ length: genes }, (_, gene) => (gene % programs === p ? 2 + 4 * rng.unit() : 0.2 * rng.unit())));
  const uses = Array.from({ length: cells }, (_, cell) => spectra.map((_, p) => (cell % programs === p ? 1 : 0) + (rng.unit() < 0.4 ? rng.unit() : 0)));
  const values = uses.map(use => Array.from({ length: genes }, (_, gene) => {
    const x = use.reduce((sum, share, p) => sum + share * spectra[p][gene], 0) * (1 + 0.1 * (rng.unit() - 0.5));
    return x < 0.05 ? 0 : Math.fround(x);
  }));
  return { spectra, rows: cellRowsOf({ rows: cells, genes, value: (cell, gene) => values[cell][gene] }), values };
}

test('planted programs come back from every start, each once, and the error is what the noise leaves', () => {
  const { spectra, rows, values } = planted();
  const { outputs, summary } = factorize(rows, { components: [3] });
  assert.equal(summary.unended, 0);
  const genes = spectra[0].length;
  // A program is of the genes over their standard deviations: the planted ones are put so.
  const deviation = Array.from({ length: genes }, (_, gene) => {
    const column = values.map(row => row[gene]);
    const mean = column.reduce((sum, x) => sum + x, 0) / column.length;
    return Math.sqrt(column.reduce((sum, x) => sum + (x - mean) ** 2, 0) / (column.length - 1));
  });
  for (let start = 0; start < 4; start++) {
    const matched = new Set();
    for (let p = 0; p < 3; p++) {
      const found = outputs.programs.subarray((start * 3 + p) * genes, (start * 3 + p + 1) * genes);
      const like = spectra.map(spectrum => correlation(found, spectrum.map((x, gene) => x / deviation[gene])));
      const best = like.indexOf(Math.max(...like));
      assert.ok(like[best] > 0.99, `start ${start}, program ${p}: ${like}`);
      matched.add(best);
    }
    assert.equal(matched.size, 3);
    assert.ok(outputs.error[start] > 0 && outputs.error[start] < 0.01, String(outputs.error[start]));
  }
});

test('a start is the same start whatever else the run is asked for: more starts, or other numbers of programs', () => {
  const { rows } = planted({ cells: 300, genes: 24 });
  const genes = 24;
  const alone = factorize(rows, { components: [3], restarts: 3 }).outputs;
  const among = factorize(rows, { components: [2, 3, 5], restarts: 6 }).outputs;
  assert.deepEqual([...among.programs.subarray(2 * 6 * genes, (2 * 6 + 3 * 3) * genes)], [...alone.programs]);
  assert.deepEqual([...among.error.subarray(6, 9)], [...alone.error]);
  const seeded = factorize(rows, { components: [3], restarts: 3, seed: 1 }).outputs;
  assert.notDeepEqual([...seeded.programs], [...alone.programs]);
});

test('a lane whose start ended takes the next one, so the starts of a number take no longer than their share of the lanes', () => {
  const { rows } = planted({ cells: 300, genes: 24 });
  const rounds = restarts => factorize(rows, { components: [5], restarts }).summary.rounds;
  // A start alone takes the lanes' rounds: its own.
  const own = Array.from({ length: 12 }, (_, start) => start).map(start => rounds(start + 1));
  const longest = Math.max(...own.slice(0, 4));
  assert.ok(own[11] < 3 * longest, `${own[11]} rounds for twelve starts, ${longest} for the longest of the first four`);
});

test('fewer cells, or genes, that hold a value than programs end the run before any fit, saying how many there are', () => {
  const holding = (cells, genes) => cellRowsOf({ rows: 40, genes: 6, value: (cell, gene) => (cell < cells && gene < genes ? 1 + ((cell + gene) % 3) : 0) });
  for (const [cells, genes] of [[5, 6], [40, 5]]) {
    assert.throws(() => factorize(holding(cells, genes), { components: [2, 6] }), error => {
      assert.ok(error instanceof KernelRefusal);
      assert.equal(error.code, 'programs-above-data');
      assert.deepEqual({ ...error.facts }, { programs: 6, cells, genes });
      return true;
    });
    assert.equal(factorize(holding(cells, genes), { components: [5] }).outputs.error.length, 4);
  }
});

test('more rounds never fit worse, and a fit stopped at the most rounds is counted', () => {
  const rng = makeStream(9);
  const rows = cellRowsOf({ rows: 400, genes: 40, value: () => (rng.unit() < 0.3 ? 1 + rng.below(5) : 0) });
  const errors = [2, 4, 8].map(rounds => {
    const { outputs, summary } = factorize(rows, { components: [4], rounds });
    assert.equal(summary.unended, 4);
    assert.equal(summary.rounds, rounds);
    return [...outputs.error];
  });
  for (let start = 0; start < 4; start++) assert.ok(errors[0][start] > errors[1][start] && errors[1][start] > errors[2][start]);
});

test('each gene is laid out over its standard deviation, one that never varies as 0, and the cells and genes of nothing are counted', () => {
  const dense = [[2, 1, 0, 0], [0, 1, 3, 0], [0, 1, 0, 0], [4, 1, 5, 0]];
  const stored = { indptr: [0], indices: [], data: [] };
  for (const row of [...dense, [0, 0, 0, 0]].slice(0, 4)) {
    row.forEach((x, gene) => {
      if (x === 0) return;
      stored.indices.push(gene);
      stored.data.push(x);
    });
    stored.indptr.push(stored.indices.length);
  }
  const matrix = inMemoryMatrix({ format: 'csr', shape: [4, 4], ...stored });
  for (const orientation of [BY_CELLS, BY_GENES]) {
    const { outputs, summary } = layOut(blocksOf(matrix, { orientation }));
    const spread = gene => {
      const column = dense.map(row => row[gene]);
      const mean = column.reduce((sum, x) => sum + x, 0) / 4;
      return Math.sqrt(column.reduce((sum, x) => sum + (x - mean) ** 2, 0) / 3);
    };
    assert.deepEqual([...outputs.rowStart], [0, 2, 4, 5, 8]);
    assert.deepEqual([...outputs.gene], [0, 1, 1, 2, 1, 0, 1, 2]);
    [2 / spread(0), 0, 0, 3 / spread(2), 0, 4 / spread(0), 0, 5 / spread(2)].forEach((x, e) => assert.ok(Math.abs(outputs.value[e] - x) < 1e-6));
    assert.equal(outputs.deviation[1], 0);
    assert.equal(summary.constant, 2, 'the gene of one value and the gene of none');
    assert.equal(summary.empty, 0);
    assert.ok(Math.abs(outputs.geneSum[2] - 8 / spread(2)) < 1e-12 && Math.abs(outputs.geneSquares[2] - 34 / spread(2) ** 2) < 1e-12);
  }
});

test('the rows say the entries they are expected to hold, by which the factorization that reads them is priced: every entry the pass reads, of a sample its share; there is room for the most', () => {
  const matrix = exampleCounts(makeStream(12), { rows: 640, genes: 30, density: 0.4 });
  for (const orientation of [BY_CELLS, BY_GENES]) {
    for (const learn of [null, 160]) {
      const params = { learn, groups: 0, seed: 3 };
      const X = blocksOf(matrix, { orientation });
      const steps = [
        { program: CELL_ROWS, params, inputLengths: { scopeRow: 0, sampleOf: 0 }, streams: { X } },
        { program: NMF, params: { components: [3], restarts: 2, seed: 0, rounds: 5 }, inputLengths: {}, links: Object.fromEntries(['rowStart', 'gene', 'value', 'geneSum', 'geneSquares'].map(output => [output, { step: 0, output }])) },
      ];
      const [rows, fits] = planChain(steps, { transport: 'shared', workers: 3 }).steps;
      const { summary } = layOut(X, params);
      const { expected, length } = rows.specs.value;
      assert.ok(summary.entries <= length && expected <= length, `room for ${length}, ${summary.entries} laid out`);
      if (learn === null) assert.equal(expected, summary.entries);
      else assert.ok(Math.abs(expected / summary.entries - 1) < 0.05 && expected < 0.75 * length, `${expected} expected of a sample that held ${summary.entries}`);
      assert.equal(fits.expectedS.entriesMost, expected, 'what the factorization states its work by');
    }
  }
});

test('a sample takes as many cells of each group as of the others, all of a small one, and its rows are those of the sample alone', () => {
  const cells = 600;
  const matrix = exampleCounts(makeStream(6), { rows: cells, genes: 12, density: 0.5 });
  // Groups of 20, 150 and 400 cells, and 30 cells of none.
  const sampleOf = Int32Array.from({ length: cells }, (_, cell) => (cell < 20 ? 0 : cell < 170 ? 1 : cell < 570 ? 2 : -1));
  const drawn = [];
  for (const orientation of [BY_CELLS, BY_GENES]) {
    const { outputs, summary } = layOut(blocksOf(matrix, { orientation }), { learn: 200, groups: 3, seed: 8 }, sampleOf);
    const rows = Array.from({ length: cells }, (_, cell) => cell).filter(cell => outputs.rowStart[cell + 1] > outputs.rowStart[cell]);
    drawn.push(rows);
    assert.equal(summary.cells, 200);
    assert.equal(rows.length + summary.empty, 200);
    const given = [0, 1, 2, -1].map(group => rows.filter(cell => sampleOf[cell] === group).length);
    assert.deepEqual(given, [20, 75, 75, 30]);
    // The same numbers as those cells laid out alone.
    const { indptr, indices, values } = matrix.byRows;
    const alone = cellRowsOf({
      rows: rows.length, genes: 12,
      value: (row, gene) => {
        for (let e = indptr[rows[row]]; e < indptr[rows[row] + 1]; e++) if (indices[e] === gene) return values[e];
        return 0;
      },
    });
    assert.deepEqual([...outputs.value.subarray(0, summary.entries)], [...alone.value]);
    assert.deepEqual([...outputs.geneSum], [...alone.geneSum]);
  }
  assert.deepEqual(drawn[0], drawn[1]);
  const other = layOut(blocksOf(matrix, { orientation: BY_CELLS }), { learn: 200, groups: 3, seed: 9 }, sampleOf).outputs;
  assert.notDeepEqual(Array.from({ length: cells }, (_, cell) => cell).filter(cell => other.rowStart[cell + 1] > other.rowStart[cell]), drawn[0]);
  assert.equal(layOut(blocksOf(matrix, { orientation: BY_CELLS }), { learn: cells }).summary.cells, cells);
});

test('the same cells give the same bytes in whatever order a file stores them, by cells and by genes, all of them and a sample', () => {
  const [cells, genes] = [700, 9];
  // Values whose sums round, each otherwise in another order.
  const matrix = exampleCounts(makeStream(21), { rows: cells, genes, density: 0.5, real: true });
  const { indptr, indices, values } = matrix.byRows;
  const sampleOf = Int32Array.from({ length: cells }, (_, cell) => cell % 3);
  const scope = Int32Array.from({ length: cells }, (_, cell) => (cell * 37 + 5) % cells);
  // The file that stores cell `c` at row `scope[c]`.
  const cellAt = new Int32Array(cells);
  scope.forEach((row, cell) => { cellAt[row] = cell; });
  const stored = { indptr: [0], indices: [], data: [] };
  for (const cell of cellAt) {
    for (let e = indptr[cell]; e < indptr[cell + 1]; e++) {
      stored.indices.push(indices[e]);
      stored.data.push(values[e]);
    }
    stored.indptr.push(stored.indices.length);
  }
  const other = inMemoryMatrix({ format: 'csr', shape: [cells, genes], ...stored });
  for (const [params, of] of [[{}, new Int32Array(0)], [{ learn: 250, groups: 3, seed: 4 }, sampleOf]]) {
    const { outputs, summary } = layOut(blocksOf(matrix, { orientation: BY_CELLS }), params, of);
    for (const orientation of [BY_CELLS, BY_GENES]) {
      const again = layOut(blocksOf(other, { orientation, scope, slotEntries: 400, unitEntries: 90 }), params, of, passOrderOf(scope).scopeRow);
      assert.deepEqual(again.summary, summary);
      assert.deepEqual(again.outputs, outputs);
    }
  }
});

test('a value below 0 and one that is not finite end the run by name, with how many there are', () => {
  for (const [values, code, count] of [[{ 3: -1, 8: -0.5 }, 'programs-negative', 2], [{ 5: NaN }, 'matrix-not-finite', 1], [{ 2: Infinity, 4: -2 }, 'matrix-not-finite', 1]]) {
    const matrix = exampleCounts(makeStream(2), { rows: 30, genes: 8, density: 0.4, values });
    for (const orientation of [BY_CELLS, BY_GENES]) {
      assert.throws(() => layOut(blocksOf(matrix, { orientation })), error => error instanceof KernelRefusal && error.code === code && error.facts.count === count);
    }
  }
});

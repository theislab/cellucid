/**
 * The last two programs of gene programs (`assets/js/numerics/programs/`):
 * `program-consensus`, what most starts of a factorization agree on, and
 * `program-usages`, what each cell uses of each program and how much each
 * gene belongs to it, against their definitions written out plainly on made
 * data. The numbers against cNMF on real cells are
 * `compute-validation-gene-programs`'.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { runInline } from '../assets/js/numerics/engine/inline.js';
import { BY_CELLS, BY_GENES } from '../assets/js/numerics/pass/cuts.js';
import { blocksOf, exampleCounts } from '../assets/js/numerics/pass/blocks.js';
import { nnlsInto, nnlsWorkLength } from '../assets/js/numerics/linalg/nnls.js';
import { PROGRAM_CONSENSUS, foundPrograms } from '../assets/js/numerics/programs/program-consensus.js';
import { PROGRAM_USAGES } from '../assets/js/numerics/programs/program-usages.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { makeStream } from '../assets/js/numerics/rng.js';

const agree = (programs, params) => runInline(PROGRAM_CONSENSUS, { params: { outlier: 0.5, seed: 0, ...params }, inputs: { programs } });
const near = (a, b, within, what) => assert.ok(Math.abs(a - b) <= within, `${what}: ${a} against ${b}`);
const sumOf = values => values.reduce((sum, x) => sum + x, 0);

/** The least squares of `y` on the rows of `A` with none below 0. */
function nnls(A, y) {
  const k = A.length;
  const G = Float64Array.from({ length: k * k }, (_, at) => sumOf(A[Math.floor(at / k)].map((x, i) => x * A[at % k][i])));
  const out = new Float64Array(k);
  nnlsInto(G, 0, k, A.map(row => sumOf(row.map((x, i) => x * y[i]))), 0, out, 0, new Float64Array(nnlsWorkLength(k)));
  return [...out];
}

/** The least squares of `y` on the rows of `A`, by elimination. */
function leastSquares(A, y) {
  const k = A.length;
  const M = A.map(row => [...A.map(other => sumOf(row.map((x, i) => x * other[i]))), sumOf(row.map((x, i) => x * y[i]))]);
  for (let c = 0; c < k; c++) {
    let pivot = c;
    for (let r = c; r < k; r++) if (Math.abs(M[r][c]) > Math.abs(M[pivot][c])) pivot = r;
    [M[c], M[pivot]] = [M[pivot], M[c]];
    for (let r = 0; r < k; r++) if (r !== c) for (let q = k; q >= c; q--) M[r][q] -= (M[r][c] / M[c][c]) * M[c][q];
  }
  return M.map((row, c) => row[k] / row[c]);
}

test('starts that agree give each program once, at sum 1; the stability is their silhouette, and each came back in every start', () => {
  const [restarts, genes] = [8, 30];
  const programs = foundPrograms(makeStream(2), { components: [3, 5], restarts, genes, astray: 0 });
  const { outputs, summary } = agree(programs, { components: [3, 5], restarts });
  assert.equal(summary.outliers, 0);
  assert.deepEqual([...outputs.kept], [24, 40]);
  assert.deepEqual([...outputs.cameBack], new Array(8).fill(1));
  [3, 5].forEach((k, number) => {
    const before = number * 3;
    const strong = new Set();
    for (let p = 0; p < k; p++) {
      const row = outputs.consensus.subarray((before + p) * genes, (before + p + 1) * genes);
      near(sumOf([...row]), 1, 1e-12, 'sum');
      const peak = row.indexOf(Math.max(...row)) % k;
      row.forEach((x, gene) => assert.ok((x > 0.5 / genes) === (gene % k === peak), `number ${k}, program ${p}, gene ${gene}: ${x}`));
      strong.add(peak);
    }
    assert.equal(strong.size, k);
    // The silhouette by its definition: each row's program is the planted one its largest gene is of.
    const rows = Array.from({ length: restarts * k }, (_, r) => {
      const row = [...programs.subarray((before * restarts + r) * genes, (before * restarts + r + 1) * genes)];
      const length = Math.sqrt(sumOf(row.map(x => x * x)));
      return { unit: row.map(x => x / length), of: row.indexOf(Math.max(...row)) % k };
    });
    const apart = (a, b) => Math.sqrt(sumOf(a.unit.map((x, i) => (x - b.unit[i]) ** 2)));
    const mean = others => sumOf(others) / others.length;
    const silhouette = mean(rows.map(row => {
      const to = Array.from({ length: k }, (_, c) => mean(rows.filter(other => other !== row && other.of === c).map(other => apart(row, other))));
      const inside = to[row.of];
      const outside = Math.min(...to.filter((_, c) => c !== row.of));
      return (outside - inside) / Math.max(inside, outside);
    }));
    near(outputs.stability[number], silhouette, 1e-6, `stability at ${k}`);
  });
});

test('starts that ended elsewhere are left out and counted, and too few that agree end the run by name', () => {
  const programs = foundPrograms(makeStream(5), { components: [4], restarts: 10, genes: 40, astray: 3 });
  const { outputs, summary } = agree(programs, { components: [4], restarts: 10, outlier: 0.3 });
  assert.equal(outputs.kept[0], 28);
  assert.equal(summary.outliers, 12);
  assert.deepEqual([...outputs.cameBack], new Array(4).fill(0.7));
  assert.ok(outputs.stability[0] < 0.95);
  assert.throws(() => agree(programs, { components: [4], restarts: 10, outlier: 1e-4 }), error => error instanceof KernelRefusal && error.code === 'programs-too-few-agree' && error.facts.programs === 4 && error.facts.kept < 4);
});

test('the usages, the scores and what is said of them are their definitions, by cells and by genes', () => {
  const [cells, genes, components] = [120, 18, [2, 3]];
  const selected = [0, 2, 3, 5, 7, 8, 11, 12, 15, 17];
  const rng = makeStream(11);
  const matrix = exampleCounts(rng, { rows: cells, genes, density: 0.5, dropRows: [9] });
  const X = Array.from({ length: cells }, () => new Array(genes).fill(0));
  const { indptr, indices, values } = matrix.byRows;
  for (let cell = 0; cell < cells; cell++) for (let e = indptr[cell]; e < indptr[cell + 1]; e++) X[cell][indices[e]] = values[e];
  const meanOf = column => sumOf(column) / cells;
  const spreadOf = (column, less) => Math.sqrt(sumOf(column.map(x => (x - meanOf(column)) ** 2)) / (cells - less));
  const column = (table, gene) => table.map(row => row[gene]);
  const deviation = Float64Array.from(selected, gene => spreadOf(column(X, gene), 1));
  const consensus = Float64Array.from({ length: 5 * selected.length }, () => rng.unit() ** 2);
  const totals = Float64Array.from(X, row => sumOf(row));
  const target = 1e4;
  const T = X.map((row, cell) => row.map(x => (totals[cell] > 0 ? (x * target) / totals[cell] : 0)));
  const sampleOf = Int32Array.from({ length: cells }, (_, cell) => (cell % 10 === 7 ? -1 : cell % 2));
  const params = { components, samples: 2, values: 'normalized', targetSum: target };

  let before = 0;
  const expected = components.map((k, number) => {
    const spectra = Array.from({ length: k }, (_, p) => selected.map((_, g) => consensus[(before + p) * selected.length + g]));
    const first = X.map(row => nnls(spectra, selected.map((gene, g) => row[gene] / deviation[g])));
    const shares = first.map(row => (sumOf(row) > 0 ? row.map(x => x / sumOf(row)) : row));
    const byProgram = table => Array.from({ length: k }, (_, p) => table.map(row => row[p]));
    const amounts = Array.from({ length: genes }, (_, gene) => nnls(byProgram(shares), column(T, gene)));
    const scores = Array.from({ length: genes }, (_, gene) => {
      const of = column(T, gene);
      return leastSquares(byProgram(first), of.map(x => (x - meanOf(of)) / spreadOf(of, 0)));
    });
    const scaled = Array.from({ length: k }, (_, p) => selected.map(gene => amounts[gene][p] / spreadOf(column(T, gene), 0)));
    const usage = T.map(row => nnls(scaled, selected.map(gene => row[gene] / spreadOf(column(T, gene), 1)))).map(row => (sumOf(row) > 0 ? row.map(x => x / sumOf(row)) : row.map(() => NaN)));
    const squares = sumOf(X.map(row => sumOf(selected.map((gene, g) => (row[gene] / deviation[g]) ** 2))));
    const left = sumOf(X.map((row, cell) => sumOf(selected.map((gene, g) => (row[gene] / deviation[g] - sumOf(first[cell].map((x, p) => x * spectra[p][g]))) ** 2))));
    const share = Array.from({ length: k }, (_, p) => sumOf(usage.filter(row => row[p] === row[p]).map(row => row[p])) / (cells - 1));
    const order = share.map((_, p) => p).sort((a, b) => share[b] - share[a]);
    before += k;
    return { k, number, from: before - k, usage, scores, share, order, error: left / squares };
  });

  for (const orientation of [BY_CELLS, BY_GENES]) {
    const { outputs, summary } = runInline(PROGRAM_USAGES, {
      params, inputs: { X: blocksOf(matrix, { orientation }), scopeRow: new Uint32Array(0), totals, selected: Int32Array.from(selected), consensus, deviation, sampleOf },
    });
    assert.equal(summary.unused, 1, 'the cell of no value');
    for (const { k, number, from, usage, scores, share, order, error } of expected) {
      assert.deepEqual([...outputs.order.subarray(from, from + k)], order);
      near(outputs.error[number], error, 1e-6, `error at ${k}`);
      order.forEach((of, p) => {
        near(outputs.share[from + p], share[of], 1e-5, `share of ${p} at ${k}`);
        for (let cell = 0; cell < cells; cell++) {
          const found = outputs.usages[cells * from + cell * k + p];
          if (cell === 9) assert.ok(Number.isNaN(found));
          else near(found, usage[cell][of], 1e-4, `usage of ${p} at ${k} in cell ${cell}`);
        }
        for (let gene = 0; gene < genes; gene++) near(outputs.scores[genes * from + gene * k + p], scores[gene][of], 1e-4 * (1 + Math.abs(scores[gene][of])), `score of gene ${gene} in ${p} at ${k}`);
        const all = usage.map((row, cell) => (cell === 9 ? 0 : row[of]));
        assert.deepEqual([...outputs.sampleCells], [0, 1].map(sample => sampleOf.filter((of, cell) => of === sample && cell !== 9).length));
        for (const sample of [0, 1]) near(outputs.inSample[(from + p) * 2 + sample], sumOf(all.filter((_, cell) => sampleOf[cell] === sample)) / sumOf(all), 1e-5, 'share in a sample');
        const kept = Array.from({ length: cells }, (_, cell) => cell).filter(cell => cell !== 9);
        const [mu, mt] = [sumOf(kept.map(cell => all[cell])) / kept.length, sumOf(kept.map(cell => totals[cell])) / kept.length];
        const [ut, uu, tt] = [(cell => (all[cell] - mu) * (totals[cell] - mt)), (cell => (all[cell] - mu) ** 2), (cell => (totals[cell] - mt) ** 2)].map(f => sumOf(kept.map(f)));
        near(outputs.depth[from + p], ut / Math.sqrt(uu * tt), 1e-4, 'correlation with the totals');
      });
    }
  }
});

/**
 * PCA's program (`assets/js/numerics/programs/pca-krylov.js`), held to two
 * independent references, and the method `pca` that runs it
 * (`assets/js/app/compute/kernels/pca.js`), held to its program and to the
 * definition:
 *
 * - **Exact cases**, computed here from the definition: on a matrix small
 *   enough that the Krylov basis spans every gene, the components are the
 *   eigenpairs of the covariance matrix formed densely in this file, with
 *   scikit-learn's sign rule; and what the program says of cells left out,
 *   of a rank that falls short, of values that are not counts.
 * - **scanpy's ARPACK** (`scripts/generate-pca-reference.py`, run offline:
 *   `tests/fixtures/compute/pca-reference/`), on Pancreas
 *   (cellucid-datasets, stored by genes) and the synthetic Cell Ranger file
 *   (stored by cells), each read by the app's reader as a pass and run in
 *   one thread, as stored and read the other way, which give the same bytes.
 *   The bars are the decision record's (developer doc 40, the Prepare methods): subspace overlap
 *   `‖V_refᵀV‖²_F / 50` at least 0.9999; each variance within 1e-6 of
 *   scanpy's where the gap to the next component is 1 % or more, else
 *   within 1e-3; `|cos|` of each such component at least 0.9999, with
 *   scanpy's sign; the 15 nearest neighbours of a cell in the scores at
 *   least 99.5 % those of scanpy's scores.
 *
 * - **The method**: its chain run as the page runs it (`helpers/compute-inline.mjs`),
 *   its scores the program's bytes, its loadings each selected gene's
 *   rounded to float32 once at its var position and 0 at every other gene,
 *   scanpy's keys and record, the variance ratio over the selected genes'
 *   variances, what Automatic resolves to and what it refuses, a matrix that
 *   is not counts ended with what was read.
 *
 * Bytes across gangs, transports and cuts, and a phase that works in the
 * run's buffers and its scratch alone, are the determinism comparison's
 * (`numerics-programs.test.mjs`, the program's examples).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { keysAt } from '../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { PCA_KERNEL, elbowOf } from '../assets/js/app/compute/kernels/pca.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { symmetricEigen, symmetricEigenValuesAt, symmetricEigenWorkLength } from '../assets/js/numerics/linalg/sym-eigen.js';
import { blocksOf, exampleCounts, inMemoryMatrix, passOrderOf } from '../assets/js/numerics/pass/blocks.js';
import { BY_CELLS, BY_GENES } from '../assets/js/numerics/pass/cuts.js';
import { pearsonResidual } from '../assets/js/numerics/pass/pearson.js';
import { MATRIX_TOTALS } from '../assets/js/numerics/programs/matrix-totals.js';
import { KRYLOV_STEPS, PCA_KRYLOV, krylovSizes } from '../assets/js/numerics/programs/pca-krylov.js';
import { transformValue } from '../assets/js/numerics/expression-values.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { assertSameRun } from './helpers/compare-program.mjs';
import { computeInline } from './helpers/compute-inline.mjs';
import { openReader } from './helpers/compute-reads.mjs';
import { datasetSource, readPass, skipAbsentDataset } from './helpers/dataset-folder.mjs';
import { passMatrixOf } from './helpers/matrix-pass.mjs';

const REFERENCES = new URL('./fixtures/compute/pca-reference/', import.meta.url);
const INDEX = JSON.parse(readFileSync(new URL('index.json', REFERENCES), 'utf8'));

const bitsOf = values => Buffer.from(values.buffer, values.byteOffset, values.byteLength);
const typed = (file, Type) => {
  const bytes = readFileSync(new URL(file, REFERENCES));
  return new Type(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
};

/** The other way of reading a pass. */
const otherOf = orientation => (orientation === BY_CELLS ? BY_GENES : BY_CELLS);

/** A run of `pca-krylov`: its parameters from a case, k components (the block and the steps by the program's rule). */
function paramsOf(caseOf, { k, cells, genes }) {
  const sizes = krylovSizes({ components: k, cells, genes });
  return {
    values: caseOf.values, ...sizes, seed: 0, zeroCenter: caseOf.zeroCenter ?? true, scale: caseOf.scale ?? false,
    ...(caseOf.values === 'log1p' ? { targetSum: caseOf.targetSum } : {}),
    ...(caseOf.values === 'pearson_residuals' ? { theta: caseOf.theta, clip: caseOf.clip } : {}),
  };
}

// ---------------------------------------------------------------------------
// Exact cases
// ---------------------------------------------------------------------------

/** The values the program reads of a matrix, dense, cell by gene (NaN rows for cells left out), as the definition says. */
function denseValues(matrix, { values, targetSum, theta, clip }, totals, genes) {
  const { indptr, indices, values: stored } = matrix.byRows;
  const G = genes.length;
  const column = new Map(Array.from(genes, (gene, k) => [gene, k]));
  const out = new Float64Array(matrix.rows * G);
  let sum = 0;
  if (values === 'pearson_residuals') for (const total of totals) sum += total;
  const geneTotal = new Float64Array(G);
  for (let e = 0; e < stored.length; e++) if (column.has(indices[e])) geneTotal[column.get(indices[e])] += stored[e];
  for (let row = 0; row < matrix.rows; row++) {
    const total = values === 'stored' ? 0 : totals[row];
    if (Number.isNaN(total)) {
      out.fill(NaN, row * G, (row + 1) * G);
      continue;
    }
    if (values === 'pearson_residuals') for (let k = 0; k < G; k++) out[row * G + k] = pearsonResidual(0, total * (geneTotal[k] / sum), theta, clip);
    for (let e = indptr[row]; e < indptr[row + 1]; e++) {
      if (!column.has(indices[e])) continue;
      const k = column.get(indices[e]);
      const y = stored[e];
      out[row * G + k] = values === 'stored' ? y
        : values === 'log1p' || values === 'norm' ? transformValue(y, total > 0 ? Math.fround(targetSum / total) : 0, values === 'log1p')
          : pearsonResidual(y, total * (geneTotal[k] / sum), theta, clip);
    }
  }
  return { dense: out, geneTotal };
}

/** The principal components of dense values by the definition: the covariance's eigenpairs, scikit-learn's signs. */
function exactComponents(dense, cells, G, k, { center = true, scale = false } = {}) {
  const rows = [];
  for (let row = 0; row < cells; row++) if (!Number.isNaN(dense[row * G])) rows.push(row);
  const n = rows.length;
  const mean = new Float64Array(G);
  for (const row of rows) for (let g = 0; g < G; g++) mean[g] += dense[row * G + g] / n;
  const spread = new Float64Array(G).fill(1);
  if (scale) {
    for (let g = 0; g < G; g++) {
      let squares = 0;
      for (const row of rows) squares += (dense[row * G + g] - mean[g]) ** 2;
      const sd = Math.sqrt(squares / (n - 1));
      spread[g] = sd > 0 ? sd : 1;
    }
  }
  const x = (row, g) => (dense[row * G + g] - (center ? mean[g] : 0)) / spread[g];
  const C = new Float64Array(G * G);
  for (const row of rows) for (let a = 0; a < G; a++) for (let b = 0; b < G; b++) C[a * G + b] += x(row, a) * x(row, b);
  // The eigenvectors lie at the start of the work (`symmetricEigen`), row c the c-th, and the values where it says.
  const vectors = new Float64Array(symmetricEigenWorkLength(G));
  symmetricEigen(C, G, vectors);
  const values = vectors.subarray(symmetricEigenValuesAt(G), symmetricEigenValuesAt(G) + G);
  const loadings = new Float64Array(G * k);
  for (let c = 0; c < k; c++) {
    let most = 0;
    for (let g = 1; g < G; g++) if (Math.abs(vectors[c * G + g]) > Math.abs(vectors[c * G + most])) most = g;
    const sign = vectors[c * G + most] < 0 ? -1 : 1;
    for (let g = 0; g < G; g++) loadings[g * k + c] = sign * vectors[c * G + g];
  }
  const scores = new Float64Array(cells * k).fill(NaN);
  for (const row of rows) {
    for (let c = 0; c < k; c++) {
      let s = 0;
      for (let g = 0; g < G; g++) s += x(row, g) * loadings[g * k + c];
      scores[row * k + c] = s;
    }
  }
  const variance = Float64Array.from({ length: k }, (_, c) => {
    if (center) return values[c] / (n - 1);
    let s = 0;
    let s2 = 0;
    for (const row of rows) {
      s += scores[row * k + c];
      s2 += scores[row * k + c] ** 2;
    }
    return s2 / n - (s / n) ** 2;
  });
  return { loadings, scores, variance, mean, spread };
}

/** A small seeded matrix with a planted structure: three groups of cells, each raising its own genes. */
function plantedCounts(seed, { rows = 240, genes = 40 } = {}) {
  const rng = makeStream(seed);
  const indptr = [0];
  const indices = [];
  const data = [];
  for (let row = 0; row < rows; row++) {
    const kind = row % 3;
    for (let gene = 0; gene < genes; gene++) {
      const raised = gene % 3 === kind && gene < 24;
      if (rng.unit() > (raised ? 0.9 : 0.35)) continue;
      indices.push(gene);
      data.push(1 + rng.below(raised ? 12 : 4));
    }
    indptr.push(indices.length);
  }
  return inMemoryMatrix({ format: 'csr', shape: [rows, genes], indptr, indices, data });
}

const rowTotals = matrix => Float64Array.from({ length: matrix.rows }, (_, row) => {
  let total = 0;
  for (let e = matrix.byRows.indptr[row]; e < matrix.byRows.indptr[row + 1]; e++) total += matrix.byRows.values[e];
  return total;
});

/** Run the program on a matrix held here, read by `orientation`. */
function runOn(matrix, params, { orientation = BY_CELLS, scope, genes, totals, geneTotal, slotEntries = 400 } = {}) {
  const all = Int32Array.from({ length: matrix.genes }, (_, gene) => gene);
  const selected = genes ?? all;
  const order = scope === undefined ? null : passOrderOf(scope);
  return runInline(PCA_KRYLOV, {
    params,
    inputs: {
      X: blocksOf(matrix, { orientation, scope, genes: selected, slotEntries, unitEntries: 64 }),
      totals: params.values === 'stored' ? new Float64Array(0) : totals,
      geneTotal: params.values === 'pearson_residuals' ? geneTotal : new Float64Array(0),
      genes: Int32Array.from(selected),
      scopeRow: order?.permuted ? order.scopeRow : new Uint32Array(0),
    },
  });
}

/** `actual` is `expected` within `relative` of the largest magnitude of `expected`. */
function assertClose(actual, expected, relative, what) {
  let most = 0;
  for (const value of expected) if (Number.isFinite(value)) most = Math.max(most, Math.abs(value));
  for (let i = 0; i < expected.length; i++) {
    if (Number.isNaN(expected[i])) {
      assert.ok(Number.isNaN(actual[i]), `${what}: element ${i} is NaN`);
      continue;
    }
    assert.ok(Math.abs(actual[i] - expected[i]) <= relative * most, `${what}: element ${i} is ${actual[i]}, the definition gives ${expected[i]}`);
  }
}

test('pca-krylov: k, the block and the steps follow the data, and two cells and two genes are the least it takes', () => {
  assert.deepEqual(krylovSizes({ components: 50, cells: 3696, genes: 2000 }), { k: 50, l: 60, q: KRYLOV_STEPS });
  assert.deepEqual(krylovSizes({ components: 50, cells: 30, genes: 2000 }), { k: 29, l: 39, q: KRYLOV_STEPS });
  assert.deepEqual(krylovSizes({ components: 50, cells: 3000, genes: 45 }), { k: 44, l: 45, q: KRYLOV_STEPS });
  // Fewer is a broken invariant (`isInternalFailure`): the kernel refuses it first, in the method's words.
  for (const [cells, genes] of [[1, 2000], [3000, 1]]) assert.throws(() => krylovSizes({ components: 50, cells, genes }), TypeError);
});

for (const [name, params, options] of [
  ['log1p of counts, a shuffled scope of most cells and some genes', { values: 'log1p', targetSum: 1e4 }, { scoped: true }],
  ['log1p of counts with cells of no total and a cell of total zero', { values: 'log1p', targetSum: 1e4 }, { leftOut: [3, 77], zero: 50 }],
  ['Pearson residuals, clipped', { values: 'pearson_residuals', theta: 100, clip: 4 }, {}],
  ['stored values, not centred', { values: 'stored', zeroCenter: false }, {}],
  ['log1p of counts, each gene scaled', { values: 'log1p', targetSum: 1e4, scale: true }, {}],
]) {
  test(`pca-krylov: ${name}: the covariance's eigenpairs by the definition, by cells and by genes in the same bytes`, () => {
    let matrix = plantedCounts(7);
    if (options.zero !== undefined) {
      // A cell of total zero: its row holds no entry.
      const { indptr, indices, values } = matrix.byRows;
      const kept = { indptr: [0], indices: [], data: [] };
      for (let row = 0; row < matrix.rows; row++) {
        if (row !== options.zero) for (let e = indptr[row]; e < indptr[row + 1]; e++) {
          kept.indices.push(indices[e]);
          kept.data.push(values[e]);
        }
        kept.indptr.push(kept.indices.length);
      }
      matrix = inMemoryMatrix({ format: 'csr', shape: [matrix.rows, matrix.genes], ...kept });
    }
    const genes = options.scoped ? Int32Array.from({ length: 34 }, (_, k) => k + (k >= 20 ? 6 : 0)) : Int32Array.from({ length: matrix.genes }, (_, gene) => gene);
    const rows = options.scoped ? Int32Array.from({ length: matrix.rows }, (_, row) => row).filter(row => row % 9 !== 4).reverse() : null;
    const scoped = rows === null ? matrix : scopedRows(matrix, rows);
    const totals = rowTotals(scoped);
    for (const row of options.leftOut ?? []) totals[row] = NaN;
    const k = 4;
    const full = { ...params, k, l: genes.length, q: 2, seed: 0, zeroCenter: params.zeroCenter ?? true, scale: params.scale ?? false };
    const { dense, geneTotal } = denseValues(scoped, full, totals, genes);
    const exact = exactComponents(dense, scoped.rows, genes.length, k, { center: full.zeroCenter, scale: full.scale });
    const runs = [BY_CELLS, BY_GENES].map(orientation => runOn(matrix, full, { orientation, scope: rows ?? undefined, genes, totals, geneTotal }));
    for (const output of Object.keys(runs[0].outputs)) assert.ok(bitsOf(runs[1].outputs[output]).equals(bitsOf(runs[0].outputs[output])), `${name}: ${output}, by cells and by genes`);
    const { outputs, summary } = runs[0];
    assert.equal(summary.rank, k);
    assert.equal(summary.noTotal, (options.leftOut ?? []).length);
    assertClose(outputs.variance, exact.variance, 1e-11, `${name}: the variances`);
    assertClose(outputs.loadings, exact.loadings, 1e-9, `${name}: the loadings, signs included`);
    assertClose(outputs.scores, exact.scores, 1e-6, `${name}: the scores`);
    assertClose(outputs.means, exact.mean, 1e-12, `${name}: each gene's mean`);
    if (full.scale) assertClose(outputs.stds, exact.spread, 1e-12, `${name}: each gene's divisor`);
    else assert.equal(outputs.stds.length, 0, `${name}: no divisor unless scaled`);
    for (const row of options.leftOut ?? []) assert.ok(outputs.scores.subarray(row * k, (row + 1) * k).every(Number.isNaN), `${name}: cell ${row} has no total and no score`);
  });
}

/** A matrix of the rows `rows` of `matrix`, in that order. */
function scopedRows(matrix, rows) {
  const { indptr, indices, values } = matrix.byRows;
  const out = { indptr: [0], indices: [], data: [] };
  for (const row of rows) {
    for (let e = indptr[row]; e < indptr[row + 1]; e++) {
      out.indices.push(indices[e]);
      out.data.push(values[e]);
    }
    out.indptr.push(out.indices.length);
  }
  return inMemoryMatrix({ format: 'csr', shape: [rows.length, matrix.genes], ...out });
}

test('pca-krylov: cells that repeat four rows hold three components; those past them are zero, and so is a gene with no count', () => {
  const base = plantedCounts(3, { rows: 4, genes: 30 });
  const rows = Int32Array.from({ length: 60 }, (_, row) => row % 4);
  const matrix = scopedRows(base, rows);
  const totals = rowTotals(matrix);
  const params = { values: 'log1p', targetSum: 1e4, ...krylovSizes({ components: 6, cells: 60, genes: 30 }), seed: 0, zeroCenter: true, scale: false };
  const { outputs, summary } = runOn(matrix, params, { totals });
  assert.equal(summary.rank, 3, 'four distinct cells, centred, span three directions');
  assert.ok(outputs.variance.subarray(0, 3).every(value => value > 0));
  assert.deepEqual(Array.from(outputs.variance.subarray(3)), [0, 0, 0]);
  for (let gene = 0; gene < 30; gene++) {
    for (let c = 3; c < 6; c++) assert.equal(outputs.loadings[gene * 6 + c], 0);
    const silent = [0, 1, 2, 3].every(row => base.byRows.indices.subarray(base.byRows.indptr[row], base.byRows.indptr[row + 1]).indexOf(gene) < 0);
    if (silent) for (let c = 0; c < 3; c++) assert.ok(Math.abs(outputs.loadings[gene * 6 + c]) <= 1e-12, `gene ${gene} has no count: no loading`);
  }
  for (let row = 0; row < 60; row++) for (let c = 3; c < 6; c++) assert.equal(outputs.scores[row * 6 + c], 0);
});

test('pca-krylov: on counts an entry that is not a count ends the run after one traversal, and on stored values one that is not finite does', () => {
  const rng = makeStream(5);
  const notCounts = exampleCounts(rng, { rows: 120, genes: 16, density: 0.4, values: { 4: 2.5, 30: -1 } });
  const params = { values: 'log1p', targetSum: 1e4, k: 3, l: 8, q: 2, seed: 0, zeroCenter: true, scale: false };
  for (const orientation of [BY_CELLS, BY_GENES]) {
    const { outputs, summary } = runOn(notCounts, params, { orientation, totals: rowTotals(notCounts) });
    assert.equal(summary.notCounts, 2);
    assert.equal(summary.nonInteger, 1);
    assert.equal(summary.negative, 1);
    assert.equal(summary.rank, 0);
    assert.ok(outputs.variance.every(value => value === 0));
  }
  // Stored values that are not counts are read as they are; one that is not finite ends the run.
  const stored = { ...params, values: 'stored' };
  delete stored.targetSum;
  assert.equal(runOn(notCounts, stored, {}).summary.notCounts, 0);
  const broken = exampleCounts(makeStream(5), { rows: 120, genes: 16, density: 0.4, values: { 7: Infinity } });
  const { summary } = runOn(broken, stored, {});
  assert.equal(summary.nonFinite, 1);
  assert.equal(summary.notCounts, 1);
  assert.equal(summary.rank, 0);
});

// ---------------------------------------------------------------------------
// The projection
// ---------------------------------------------------------------------------

/** A projection of `matrix` on `basis` (`G × k`, the stream's genes in order) by the program, read by `orientation`. */
function projectOn(matrix, params, { orientation = BY_CELLS, scope, genes, totals, basis, givenMeans, givenStds, slotEntries = 400 }) {
  const order = scope === undefined ? null : passOrderOf(scope);
  return runInline(PCA_KRYLOV, {
    params: { mode: 'project', ...params },
    inputs: {
      X: blocksOf(matrix, { orientation, scope, genes: genes ?? undefined, slotEntries, unitEntries: 64 }),
      totals: params.values === 'stored' ? new Float64Array(0) : totals,
      scopeRow: order?.permuted ? order.scopeRow : new Uint32Array(0),
      basis,
      givenMeans: params.center === 'given' ? givenMeans : new Float64Array(0),
      givenStds: params.scale && params.center !== 'own' ? givenStds : new Float64Array(0),
    },
    guard: true,
  });
}

/**
 * The definition of a projection, in float64: each cell's values (`denseValues`), less each gene's mean (given, or
 * the cells' own over those with a total; none uncentred), over its divisor (given, or its own ddof-1 standard
 * deviation, 1 where it is 0; none unscaled), times the loadings. A cell with no total has none.
 */
function projectedByDefinition(dense, cells, G, k, basis, { center, scale, givenMeans, givenStds }) {
  const rows = [];
  for (let row = 0; row < cells; row++) if (!Number.isNaN(dense[row * G])) rows.push(row);
  const own = new Float64Array(G);
  for (const row of rows) for (let g = 0; g < G; g++) own[g] += dense[row * G + g];
  for (let g = 0; g < G; g++) own[g] /= rows.length;
  const spread = new Float64Array(G);
  for (let g = 0; g < G; g++) {
    let squares = 0;
    for (const row of rows) squares += (dense[row * G + g] - own[g]) ** 2;
    const sd = Math.sqrt(squares / (rows.length - 1));
    spread[g] = sd > 0 ? sd : 1;
  }
  const mean = center === 'given' ? givenMeans : center === 'own' ? own : new Float64Array(G);
  const divisor = !scale ? new Float64Array(G).fill(1) : center === 'own' ? spread : Float64Array.from(givenStds, sd => (sd > 0 ? sd : 1));
  const scores = new Float64Array(cells * k).fill(NaN);
  for (const row of rows) {
    for (let c = 0; c < k; c++) {
      let sum = 0;
      for (let g = 0; g < G; g++) sum += ((dense[row * G + g] - mean[g]) / divisor[g]) * basis[g * k + c];
      scores[row * k + c] = sum;
    }
  }
  return { scores, own, spread };
}

/** Loadings of `G × k` and a mean and a divisor a gene, drawn from `seed`. */
function drawnBasis(seed, G, k) {
  const rng = makeStream(seed);
  return {
    basis: Float64Array.from({ length: G * k }, () => 2 * rng.unit() - 1),
    givenMeans: Float64Array.from({ length: G }, () => 2 * rng.unit()),
    givenStds: Float64Array.from({ length: G }, () => 0.25 + rng.unit()),
  };
}

for (const [name, params, options] of [
  ['log1p of counts, given means and divisors, a shuffled scope of most cells and some genes, cells of no total, a divisor of 0 and a gene of no loading', { values: 'log1p', targetSum: 1e4, center: 'given', scale: true }, { scoped: true, leftOut: [5, 90] }],
  ['log1p of counts centred by its own moments, not scaled', { values: 'log1p', targetSum: 1e4, center: 'own', scale: false }, {}],
  ['norm values centred and scaled by their own moments, a cell of no total', { values: 'norm', targetSum: 1e3, center: 'own', scale: true }, { leftOut: [17] }],
  ['stored values centred by given means, not scaled', { values: 'stored', center: 'given', scale: false }, {}],
  ['stored values not centred, scaled by given divisors', { values: 'stored', center: 'none', scale: true }, {}],
  ['stored values neither centred nor scaled', { values: 'stored', center: 'none', scale: false }, {}],
]) {
  test(`pca-krylov, a projection: ${name}: each cell's scores by the definition in float64, by cells and by genes in the same bytes`, () => {
    const matrix = plantedCounts(19);
    const genes = options.scoped ? Int32Array.from({ length: 30 }, (_, at) => at + (at >= 18 ? 5 : 0)) : Int32Array.from({ length: matrix.genes }, (_, gene) => gene);
    const rows = options.scoped ? Int32Array.from({ length: matrix.rows }, (_, row) => row).filter(row => row % 7 !== 2).reverse() : null;
    const scoped = rows === null ? matrix : scopedRows(matrix, rows);
    const totals = rowTotals(scoped);
    for (const row of options.leftOut ?? []) totals[row] = NaN;
    const k = 5;
    const G = genes.length;
    const given = drawnBasis(23, G, k);
    if (options.scoped) {
      given.givenStds[4] = 0;
      given.basis.fill(0, 9 * k, 10 * k);
    }
    const runs = [BY_CELLS, BY_GENES].map(orientation => projectOn(matrix, { ...params, k }, { orientation, scope: rows ?? undefined, genes, totals, ...given }));
    assertSameRun(runs[0], runs[1], `${name}: by cells and by genes`);
    const { outputs, summary } = runs[0];
    const { dense } = denseValues(scoped, { values: params.values, targetSum: params.targetSum }, totals, genes);
    const expected = projectedByDefinition(dense, scoped.rows, G, k, given.basis, { ...params, ...given });
    assertClose(outputs.scores, expected.scores, 1e-5, `${name}: the scores`);
    assert.deepEqual([summary.noTotal, summary.givenUnusable, summary.notCounts], [(options.leftOut ?? []).length, 0, 0]);
    // Its own centre and divisors are outputs; given ones are not made again.
    assert.equal(outputs.means.length, params.center === 'own' ? G : 0);
    assert.equal(outputs.stds.length, params.center === 'own' && params.scale ? G : 0);
    if (params.center === 'own') assertClose(outputs.means, expected.own, 1e-12, `${name}: each gene's own mean`);
    if (params.center === 'own' && params.scale) assertClose(outputs.stds, expected.spread, 1e-12, `${name}: each gene's own divisor`);
    assert.deepEqual(Object.keys(outputs).sort(), ['means', 'scores', 'stds']);
  });
}

test('pca-krylov, a projection: the components\' own cells, on their loadings, means and divisors, are their scores bit for bit; centred by their own moments, the same bits and the same centre', () => {
  const matrix = plantedCounts(29);
  const genes = Int32Array.from({ length: 34 }, (_, at) => at + (at >= 20 ? 6 : 0));
  const totals = rowTotals(matrix);
  totals[40] = NaN;
  for (const [what, components] of [
    ['log1p of counts, centred', { values: 'log1p', targetSum: 1e4, zeroCenter: true, scale: false }],
    ['log1p of counts, centred and scaled', { values: 'log1p', targetSum: 1e4, zeroCenter: true, scale: true }],
    ['norm values, centred and scaled', { values: 'norm', targetSum: 1e3, zeroCenter: true, scale: true }],
    ['stored values, not centred, scaled', { values: 'stored', zeroCenter: false, scale: true }],
  ]) {
    for (const orientation of [BY_CELLS, BY_GENES]) {
      const label = `${what}, ${orientation === BY_CELLS ? 'by cells' : 'by genes'}`;
      const params = { ...components, ...krylovSizes({ components: 6, cells: matrix.rows, genes: genes.length }), seed: 2 };
      const pca = runOn(matrix, params, { orientation, genes, totals });
      const { k } = params;
      const asked = { values: components.values, targetSum: components.targetSum, k, scale: components.scale };
      const basis = pca.outputs.loadings;
      const given = projectOn(matrix, { ...asked, center: components.zeroCenter ? 'given' : 'none' }, { orientation, genes, totals, basis, givenMeans: pca.outputs.means, givenStds: pca.outputs.stds });
      assert.ok(bitsOf(given.outputs.scores).equals(bitsOf(pca.outputs.scores)), `${label}: projected on what the components made, their scores`);
      if (!components.zeroCenter) continue;
      const own = projectOn(matrix, { ...asked, center: 'own' }, { orientation, genes, totals, basis, givenStds: pca.outputs.stds });
      assert.ok(bitsOf(own.outputs.scores).equals(bitsOf(pca.outputs.scores)), `${label}: centred by its own moments, the same scores`);
      assert.ok(bitsOf(own.outputs.means).equals(bitsOf(pca.outputs.means)), `${label}: its own means are the components'`);
      assert.ok(bitsOf(own.outputs.stds).equals(bitsOf(pca.outputs.stds)), `${label}: its own divisors are the components'`);
    }
  }
});

test('pca-krylov, a projection: given numbers it cannot use end it before its scores, each counted; a divisor of 0 leaves its gene as it is', () => {
  const matrix = plantedCounts(31, { rows: 60, genes: 12 });
  const totals = rowTotals(matrix);
  const params = { values: 'log1p', targetSum: 1e4, k: 3, center: 'given', scale: true };
  const clean = drawnBasis(5, 12, 3);
  const spoilt = { basis: clean.basis.slice(), givenMeans: clean.givenMeans.slice(), givenStds: clean.givenStds.slice() };
  spoilt.basis[4] = NaN;
  spoilt.basis[20] = -Infinity;
  spoilt.givenMeans[7] = Infinity;
  spoilt.givenStds[2] = -0.5;
  spoilt.givenStds[9] = NaN;
  for (const orientation of [BY_CELLS, BY_GENES]) {
    const { outputs, summary } = projectOn(matrix, params, { orientation, totals, ...spoilt });
    assert.equal(summary.givenUnusable, 5);
    assert.equal(summary.entries, 0, 'no traversal of the scores was made');
    assert.ok(outputs.scores.every(value => value === 0), 'no score was written');
  }
  const zero = { ...clean, givenStds: clean.givenStds.slice() };
  zero.givenStds[3] = 0;
  const one = { ...clean, givenStds: clean.givenStds.slice() };
  one.givenStds[3] = 1;
  const [byZero, byOne] = [zero, one].map(given => projectOn(matrix, params, { totals, ...given }));
  assert.equal(byZero.summary.givenUnusable, 0);
  assert.ok(bitsOf(byZero.outputs.scores).equals(bitsOf(byOne.outputs.scores)), 'a divisor of 0 is a divisor of 1');
});

test('pca-krylov, a projection: values read as counts that are not counts, or stored values that are not finite, are counted and end it, in the traversal that first reads them', () => {
  const rng = makeStream(5);
  const notCounts = exampleCounts(rng, { rows: 120, genes: 16, density: 0.4, values: { 4: 2.5, 30: -1 } });
  const given = drawnBasis(3, 16, 3);
  for (const center of ['given', 'own', 'none']) {
    for (const orientation of [BY_CELLS, BY_GENES]) {
      const { summary } = projectOn(notCounts, { values: 'log1p', targetSum: 1e4, k: 3, center, scale: false }, { orientation, totals: rowTotals(notCounts), ...given });
      assert.deepEqual([summary.notCounts, summary.nonInteger, summary.negative, summary.entries], [2, 1, 1, notCounts.byRows.indices.length], `${center}, ${orientation}`);
    }
  }
  const broken = exampleCounts(makeStream(5), { rows: 120, genes: 16, density: 0.4, values: { 7: Infinity } });
  for (const center of ['given', 'own']) {
    const { summary } = projectOn(broken, { values: 'stored', k: 3, center, scale: false }, { ...given });
    assert.deepEqual([summary.notCounts, summary.nonFinite], [1, 1], center);
  }
  assert.equal(projectOn(notCounts, { values: 'stored', k: 3, center: 'given', scale: false }, { ...given }).summary.notCounts, 0, 'stored values that are not counts are read as they are');
});

test('pca-krylov, a projection: what it cannot be is refused by name: Pearson residuals, groups, another centre or mode, given numbers that do not fit the stream', () => {
  const matrix = plantedCounts(37, { rows: 40, genes: 10 });
  const totals = rowTotals(matrix);
  const given = drawnBasis(7, 10, 2);
  const params = { values: 'log1p', targetSum: 1e4, k: 2, center: 'given', scale: true };
  const refused = (changed, inputs, words) => assert.throws(() => projectOn(matrix, { ...params, ...changed }, { totals, ...given, ...inputs }), error => error instanceof TypeError && error.message.includes(words), words);
  refused({ values: 'pearson_residuals', theta: 100, clip: 3 }, {}, 'Pearson residuals are of the reference');
  refused({ groups: [{ cells: 40, genes: 10, k: 2, l: 2 }] }, {}, 'takes no groups');
  refused({ center: 'query' }, {}, 'center is one of given, own, none');
  refused({ mode: 'transform' }, {}, 'mode is one of components, project');
  refused({ k: 0 }, { basis: new Float64Array(0) }, 'k is a whole number of components');
  refused({}, { basis: given.basis.subarray(1) }, 'basis holds');
  refused({}, { givenMeans: given.givenMeans.subarray(1) }, 'givenMeans holds');
  refused({}, { givenStds: given.givenStds.subarray(1) }, 'givenStds holds');
});

// ---------------------------------------------------------------------------
// scanpy's ARPACK
// ---------------------------------------------------------------------------

/** A dataset of the references as a source to open: Pancreas's folder (null where it is not checked out), or a file of the fixtures. */
function sourceOfDataset(dataset) {
  if (dataset === 'pancreas') return datasetSource('pancreas.zarr');
  return { file: new File([readFileSync(new URL('./fixtures/compute/synthetic-counts.h5', import.meta.url))], 'synthetic-counts.h5') };
}

/** The same pass read the other way: its blocks transposed, the same pass rows. */
function otherWay(pass) {
  const { rows, genes } = pass.cut.integers;
  const matrix = passMatrixOf(pass.blocks, { orientation: pass.cut.integers.orientation, rows, genes });
  return blocksOf(inMemoryMatrix({ format: 'csr', shape: [rows, genes], ...matrix }), { orientation: otherOf(pass.cut.integers.orientation) });
}

/** The 15 nearest other cells of every fourth cell in `scores` (n × k), nearest first, equal distances by the smaller cell. */
function sampledNeighbours(scores, n, k, every, count) {
  const out = [];
  const distance = new Float64Array(n);
  const order = new Uint32Array(n);
  for (let cell = 0; cell < n; cell += every) {
    for (let other = 0; other < n; other++) {
      let s = 0;
      for (let c = 0; c < k; c++) {
        const d = scores[cell * k + c] - scores[other * k + c];
        s += d * d;
      }
      distance[other] = other === cell ? Infinity : s;
      order[other] = other;
    }
    order.sort((a, b) => distance[a] - distance[b] || a - b);
    out.push(order.slice(0, count));
  }
  return out;
}

/** How the program's components measure against scanpy's: the decision record's bars. */
function measured(outputs, reference, { genes, cells }) {
  const k = INDEX.components;
  const pcs = typed(`${reference.name}.pcs.f32`, Float32Array);
  let frobenius = 0;
  const cos = new Float64Array(k);
  const dot = new Float64Array(k);
  for (let a = 0; a < k; a++) {
    for (let b = 0; b < k; b++) {
      let s = 0;
      for (let g = 0; g < genes; g++) s += pcs[g * k + a] * outputs.loadings[g * k + b];
      frobenius += s * s;
      if (a === b) {
        cos[a] = Math.abs(s);
        dot[a] = s;
      }
    }
  }
  const variance = reference.variance;
  const separated = c => c + 1 < k && (variance[c] - variance[c + 1]) / variance[c] >= 0.01;
  const relative = (ours, theirs) => Math.abs(ours - theirs) / Math.abs(theirs);
  const knn = typed(`${reference.name}.knn.u16`, Uint16Array);
  const ours = sampledNeighbours(outputs.scores, cells, k, INDEX.sampleEvery, INDEX.neighbours);
  let shared = 0;
  ours.forEach((list, at) => {
    const theirs = new Set(knn.subarray(at * INDEX.neighbours, (at + 1) * INDEX.neighbours));
    for (const cell of list) if (theirs.has(cell)) shared++;
  });
  return {
    subspace: frobenius / k,
    neighbours: shared / (ours.length * INDEX.neighbours),
    components: Array.from({ length: k }, (_, c) => ({
      c, separated: separated(c), cos: cos[c], sign: dot[c] > 0,
      variance: relative(outputs.variance[c], variance[c]), ratio: relative(outputs.ratio[c], reference.varianceRatio[c]),
    })),
  };
}

/**
 * A dataset of the references read once: the cells' totals over every gene and the selected genes' totals over
 * every cell (the matrix-totals step), and the pass over the selected genes. Null where cellucid-datasets is not
 * checked out.
 */
const readings = new Map();
function readingOf(dataset) {
  if (!readings.has(dataset)) {
    readings.set(dataset, (async () => {
      const source = sourceOfDataset(dataset);
      if (source === null) return null;
      const reader = await openReader(source);
      try {
        const facts = INDEX.datasets[dataset];
        const selected = Int32Array.from(facts.genes ?? Array.from({ length: facts.vars }, (_, gene) => gene));
        const every = await readPass(reader, null);
        const totals = runInline(MATRIX_TOTALS, { params: {}, inputs: { X: every.source, scopeRow: every.scopeRow, genes: selected } }).outputs;
        return { facts, selected, totals, pass: await readPass(reader, facts.genes) };
      } finally {
        reader.close();
      }
    })());
  }
  return readings.get(dataset);
}

for (const reference of INDEX.cases) {
  const { dataset } = reference;
  // Each way of reading gives the same bytes for every kind of values (the exact cases above); a real matrix stored by
  // genes is read by cells too, once.
  const otherWayToo = reference === INDEX.cases[0];
  test(`pca-krylov on ${reference.name}, read by the app's reader${otherWayToo ? ' and the other way in the same bytes' : ''}, meets the bars against scanpy's ARPACK`, async t => {
    if (dataset === 'pancreas' && skipAbsentDataset(t, 'pancreas.zarr')) return;
    const reading = await readingOf(dataset);
    const { facts, selected, totals, pass } = reading;
    assert.equal(pass.majors.rows, facts.cells);
    const params = paramsOf(reference, { k: INDEX.components, cells: facts.cells, genes: selected.length });
    const inputs = {
      totals: reference.values === 'stored' ? new Float64Array(0) : totals.total,
      geneTotal: reference.values === 'pearson_residuals' ? totals.geneTotal : new Float64Array(0),
      genes: selected,
      scopeRow: pass.scopeRow,
    };
    const run = runInline(PCA_KRYLOV, { params, inputs: { ...inputs, X: pass.source } });
    if (otherWayToo) {
      const other = runInline(PCA_KRYLOV, { params, inputs: { ...inputs, X: otherWay(pass) } });
      for (const output of Object.keys(run.outputs)) assert.ok(bitsOf(other.outputs[output]).equals(bitsOf(run.outputs[output])), `${reference.name}: ${output}, read the other way`);
      assert.deepEqual(other.summary, run.summary, `${reference.name}: the summary, read the other way`);
    }
    assert.equal(run.summary.rank, INDEX.components);
    assert.equal(run.summary.notCounts, 0);
    const bars = measured(run.outputs, reference, { genes: selected.length, cells: facts.cells });
    t.diagnostic(`subspace ${bars.subspace.toFixed(7)}, 15-NN ${bars.neighbours.toFixed(4)}, variance error ≤ ${Math.max(...bars.components.filter(c => c.separated).map(c => c.variance)).toExponential(2)} where separated`);
    assert.ok(bars.subspace >= 0.9999, `subspace overlap ${bars.subspace}`);
    assert.ok(bars.neighbours >= 0.995, `15-neighbour overlap ${bars.neighbours}`);
    for (const component of bars.components) {
      const bar = component.separated ? 1e-6 : 1e-3;
      const what = `component ${component.c + 1}`;
      assert.ok(component.variance <= bar, `${what}: variance ${component.variance} from scanpy's`);
      assert.ok(component.ratio <= bar, `${what}: variance ratio ${component.ratio} from scanpy's`);
      if (component.separated) {
        assert.ok(component.cos >= 0.9999, `${what}: |cos| ${component.cos}`);
        assert.ok(component.sign, `${what}: the sign`);
      }
    }
  });
}

// ---------------------------------------------------------------------------
// The method
// ---------------------------------------------------------------------------

const PCA = methodOf('pca');

/** The genes of `plantedCounts` a selection marks here: the raised ones and a few others, not one run. */
const MASK = Int32Array.from([0, 1, 2, 3, 5, 6, 8, 9, 11, 12, 13, 14, 15, 17, 18, 20, 21, 22, 23, 27, 30, 33, 38]);

/**
 * The method on a matrix held here, as the page runs it: resolved from its
 * options on the shape a plan hands it, its chain run in one thread.
 */
function methodRun(options, { matrix, orientation = BY_CELLS, positions = MASK, totals = undefined, holdsCounts = true, source = { source: 'summed' } }) {
  const asked = { ...PCA.options.defaults(), ...options };
  const shape = {
    cells: matrix.rows, genesSelected: positions?.length ?? matrix.genes, target_sum: 1e4, totals: source,
    expression: { genes: matrix.genes, selected: matrix.genes, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts, varAxis: 'var' },
  };
  const resolved = PCA.kernel.resolve(asked, shape);
  const keys = keysAt(PCA, { params: { ...asked, ...resolved.params } }).written;
  const inputs = { matrix: { key: null, columns: null }, mask: { key: positions === null ? null : 'highly_variable', columns: null } };
  const arrays = { matrix: { matrix, orientation, ...(totals === undefined ? {} : { totals }) }, mask: positions === null ? {} : { positions } };
  const [made] = computeInline([{ method: PCA, resolved, shape, keys, inputs, arrays }]);
  return { made, resolved, keys };
}

/** The program run alone on what the method hands it: the totals over every gene, the selected genes' over every cell. */
function programRun(matrix, resolved, positions, totals = null) {
  const { values, n_comps: k, block: l, krylov: q, zero_center: zeroCenter, scale, target_sum: targetSum, theta, clip } = resolved.params;
  const every = Int32Array.from({ length: matrix.genes }, (_, gene) => gene);
  const genes = positions ?? every;
  const summed = runInline(MATRIX_TOTALS, { params: {}, inputs: { X: blocksOf(matrix, { slotEntries: 400, unitEntries: 64 }), scopeRow: new Uint32Array(0), genes } }).outputs;
  const params = { values, k, l, q, seed: resolved.seed, zeroCenter, scale, ...(values === 'log1p' ? { targetSum } : {}), ...(values === 'pearson_residuals' ? { theta, clip } : {}) };
  return runOn(matrix, params, { genes, totals: totals ?? summed.total, geneTotal: summed.geneTotal });
}

/** Each gene's ddof-1 variance of dense values (cells by genes), over the cells that hold a row of numbers. */
function geneVariances(dense, cells, G) {
  const out = new Float64Array(G);
  for (let g = 0; g < G; g++) {
    let n = 0;
    let mean = 0;
    for (let row = 0; row < cells; row++) {
      if (Number.isNaN(dense[row * G + g])) continue;
      n++;
      mean += dense[row * G + g];
    }
    mean /= n;
    let squares = 0;
    for (let row = 0; row < cells; row++) if (!Number.isNaN(dense[row * G + g])) squares += (dense[row * G + g] - mean) ** 2;
    out[g] = squares / (n - 1);
  }
  return out;
}

for (const [name, options, extra] of [
  ['log-normalised values, the totals summed from the matrix', { values: 'log1p' }, {}],
  ['log-normalised values, the totals stored', { values: 'log1p' }, { stored: true }],
  ['Pearson residuals over every gene\'s totals', { values: 'pearson_residuals' }, {}],
  ['stored values, not centred', { values: 'stored', zero_center: false }, {}],
  ['every gene, Automatic values on counts', { use_mask: false }, { every: true }],
  ['log-normalised values, each gene scaled', { values: 'log1p', scale: true }, {}],
]) {
  test(`pca, the method: ${name}: the program's scores, its loadings at their var positions as float32 and 0 at every other gene, scanpy's keys and record with the centre and the divisors, by cells and by genes in the same bytes`, () => {
    const matrix = plantedCounts(11);
    const positions = extra.every ? null : MASK;
    const totals = extra.stored ? rowTotals(matrix) : undefined;
    const source = extra.stored ? { source: 'stored', key: 'total_counts' } : { source: 'summed' };
    const runs = [BY_CELLS, BY_GENES].map(orientation => methodRun(options, { matrix, orientation, positions, totals, source }));
    const [{ made, resolved, keys }] = runs;
    assert.deepEqual(keys, { latent: 'X_pca', loadings: 'PCs', record: 'pca' });
    for (const [at, element] of made.elements.entries()) {
      const other = runs[1].made.elements[at];
      for (const part of element.array === undefined ? ['variance', 'variance_ratio', 'mean', 'std'] : ['values']) {
        const [one, two] = [element, other].map(each => each.array?.[part] ?? each.value[part]);
        if (one === undefined) assert.equal(two, undefined, `${name}: ${element.key}'s ${part}, by cells and by genes`);
        else assert.ok(bitsOf(one).equals(bitsOf(two)), `${name}: ${element.key}'s ${part}, by cells and by genes`);
      }
    }
    // The chain runs the totals step only where the values are of totals summed from the matrix.
    const summed = resolved.params.values === 'pearson_residuals' || (resolved.params.values === 'log1p' && !extra.stored);
    assert.deepEqual(made.chain.steps.length, summed ? 2 : 1);
    const program = programRun(matrix, resolved, positions, totals ?? null);
    const k = resolved.params.n_comps;
    const [latent, loadings, record] = made.elements;
    assert.deepEqual([latent.slot, latent.key, latent.array.shape], ['obsm', 'X_pca', [matrix.rows, k]]);
    assert.ok(bitsOf(latent.array.values).equals(bitsOf(program.outputs.scores)), `${name}: the scores are the program's`);
    assert.deepEqual([loadings.slot, loadings.key, loadings.array.shape], ['varm', 'PCs', [matrix.genes, k]]);
    assert.ok(loadings.array.values instanceof Float32Array);
    const at = new Map(Array.from(positions ?? Int32Array.from({ length: matrix.genes }, (_, gene) => gene), (gene, g) => [gene, g]));
    for (let gene = 0; gene < matrix.genes; gene++) {
      for (let c = 0; c < k; c++) {
        const expected = at.has(gene) ? Math.fround(program.outputs.loadings[at.get(gene) * k + c]) : 0;
        assert.ok(Object.is(loadings.array.values[gene * k + c], expected), `${name}: PCs[${gene}, ${c}] is ${at.has(gene) ? 'its loading rounded once' : '0 outside the selection'}`);
      }
    }
    assert.deepEqual([record.slot, record.key], ['uns', 'pca']);
    assert.deepEqual(record.value.params, { zero_center: resolved.params.zero_center, use_highly_variable: positions !== null, mask_var: positions === null ? null : 'highly_variable' });
    assert.deepEqual(Array.from(record.value.variance), Array.from(program.outputs.variance, Math.fround));
    assert.deepEqual(Array.from(record.value.variance_ratio), Array.from(program.outputs.ratio, Math.fround));
    // The centre where the values were centred and the divisor where they were scaled: each selected gene's rounded to
    // float32 once at its var position, NaN at every other gene.
    const { zero_center: centred, scale } = resolved.params;
    assert.deepEqual(Object.keys(record.value).sort(), ['params', 'variance', 'variance_ratio', ...(centred ? ['mean'] : []), ...(scale ? ['std'] : [])].sort());
    for (const [part, output] of [['mean', 'means'], ['std', 'stds']].filter(([part]) => part in record.value)) {
      const kept = record.value[part];
      assert.ok(kept instanceof Float32Array && kept.length === matrix.genes, `${name}: ${part}, one a gene of the axis`);
      for (let gene = 0; gene < matrix.genes; gene++) {
        const expected = at.has(gene) ? Math.fround(program.outputs[output][at.get(gene)]) : NaN;
        assert.ok(Object.is(kept[gene], expected), `${name}: ${part}[${gene}] is ${at.has(gene) ? 'its value rounded once' : 'NaN outside the selection'}`);
      }
    }
    assert.deepEqual(made.summary.variance_ratio, Array.from(program.outputs.ratio));
    assert.equal(made.summary.components, k);
    assert.equal(made.summary.genes, positions?.length ?? matrix.genes);
    assert.equal(made.summary.elbow, elbowOf(program.outputs.ratio));
    assert.equal(made.summary.explained, Array.from(program.outputs.ratio).reduce((sum, share) => sum + share, 0));
  });
}

test('pca, the method: the variance ratio is over the selected genes\' ddof-1 variances, and with scaling over the genes that vary; a gene that never varies is kept divided by 1', () => {
  const matrix = plantedCounts(13);
  // A selected gene that never varies: its counts dropped.
  const silent = 6;
  const { indptr, indices, values } = matrix.byRows;
  const kept = { indptr: [0], indices: [], data: [] };
  for (let row = 0; row < matrix.rows; row++) {
    for (let e = indptr[row]; e < indptr[row + 1]; e++) {
      if (indices[e] === silent) continue;
      kept.indices.push(indices[e]);
      kept.data.push(values[e]);
    }
    kept.indptr.push(kept.indices.length);
  }
  const quiet = inMemoryMatrix({ format: 'csr', shape: [matrix.rows, matrix.genes], ...kept });
  for (const scale of [false, true]) {
    const { made, resolved } = methodRun({ values: 'log1p', scale }, { matrix: quiet });
    const { dense } = denseValues(quiet, { values: 'log1p', targetSum: 1e4 }, rowTotals(quiet), MASK);
    const variances = geneVariances(dense, quiet.rows, MASK.length);
    const denominator = scale ? variances.filter(variance => variance > 0).length : variances.reduce((sum, variance) => sum + variance, 0);
    assert.equal(variances[Array.from(MASK).indexOf(silent)], 0);
    // Its record's divisor is 1, as pp.scale keeps it, so a projection divides by what the components did.
    const record = made.elements[2].value;
    if (scale) assert.equal(record.std[silent], 1, 'a gene that never varies is divided by 1');
    assert.equal(record.mean[silent], 0);
    for (let c = 0; c < resolved.params.n_comps; c++) {
      const expected = made.read.variance[c] / denominator;
      assert.ok(Math.abs(made.read.ratio[c] - expected) <= 1e-12 * expected, `scale ${scale}, component ${c + 1}: ${made.read.ratio[c]} against ${expected}`);
    }
  }
});

test('pca, the method: Automatic values are log-normalised on counts and as stored on any other matrix; what reads counts is refused on one that holds none', () => {
  const shape = holdsCounts => ({ cells: 300, genesSelected: 40, target_sum: 1e4, totals: { source: 'summed' }, expression: { genes: 100, selected: 100, entries: 9000, orientation: 'cells', holdsCounts, varAxis: 'var' } });
  const asked = { ...PCA.options.defaults() };
  assert.equal(PCA.kernel.resolve(asked, shape(true)).params.values, 'log1p');
  assert.equal(PCA.kernel.resolve(asked, shape(false)).params.values, 'stored');
  // A matrix the probe could not tell about is read as stored unless asked: the run verifies counts on every entry.
  assert.equal(PCA.kernel.resolve(asked, shape(null)).params.values, 'stored');
  assert.equal(PCA.kernel.resolve({ ...asked, values: 'log1p' }, shape(null)).params.values, 'log1p');
  for (const values of ['log1p', 'pearson_residuals']) assert.throws(() => PCA.kernel.resolve({ ...asked, values }, shape(false)), RangeError);
  const log1p = PCA.kernel.resolve(asked, shape(true)).params;
  assert.deepEqual(log1p, { values: 'log1p', n_comps: 39, zero_center: true, scale: false, krylov: KRYLOV_STEPS, block: 40, target_sum: 1e4, totals: { source: 'summed' } }, 'components capped at one fewer than the genes selected');
  const pearson = PCA.kernel.resolve({ ...asked, values: 'pearson_residuals' }, shape(true)).params;
  assert.equal(pearson.clip, Math.sqrt(300), 'clipped at the square root of the cells unless told');
  assert.deepEqual(pearson.totals, { source: 'summed' }, 'residuals are always of summed totals');
  assert.equal(pearson.target_sum, undefined);
  assert.throws(() => PCA.kernel.resolve(asked, { ...shape(true), genesSelected: 0 }), error => error instanceof KernelRefusal && error.code === 'no-genes');
  assert.throws(() => PCA.kernel.resolve(asked, { ...shape(true), genesSelected: 1 }), error => error instanceof KernelRefusal && error.code === 'too-small' && error.facts.genes === 1);
});

test('pca, the method: its name is scanpy\'s, numbered and given in all three keys', () => {
  const params = PCA.options.defaults();
  assert.deepEqual(keysAt(PCA, { params }).written, { latent: 'X_pca', loadings: 'PCs', record: 'pca' });
  assert.deepEqual(keysAt(PCA, { params, number: 2 }).written, { latent: 'pca_2', loadings: 'pca_2', record: 'pca_2' });
  assert.deepEqual(keysAt(PCA, { params: { ...params, key_added: 'mine' } }).written, { latent: 'mine', loadings: 'mine', record: 'mine' });
});

test('pca, the method: values read as counts that are not counts, or read as stored that are not finite, end it with what was read and nothing made', () => {
  const rng = makeStream(9);
  const notCounts = exampleCounts(rng, { rows: 120, genes: 16, density: 0.4, values: { 4: 2.5, 30: -1 } });
  const every = Int32Array.from({ length: 16 }, (_, gene) => gene);
  for (const orientation of [BY_CELLS, BY_GENES]) {
    const { made } = methodRun({ values: 'log1p' }, { matrix: notCounts, orientation, positions: every });
    assert.equal(made.elements, undefined);
    assert.deepEqual(made.ended, { asCounts: true, nonFinite: 0, negative: 1, nonInteger: 1, rounded: 0 });
  }
  const broken = exampleCounts(makeStream(9), { rows: 120, genes: 16, density: 0.4, values: { 7: Infinity } });
  const { made } = methodRun({ values: 'stored' }, { matrix: broken, positions: every });
  assert.deepEqual(made.ended, { asCounts: false, nonFinite: 1, negative: 0, nonInteger: 0, rounded: 0 });
  assert.equal(methodRun({ values: 'stored' }, { matrix: notCounts, positions: every }).made.ended, null, 'stored values that are not counts are read as they are');
});

test('pca, the method: the elbow is the component furthest below the chord of the scree', () => {
  assert.equal(elbowOf([0.5, 0.2, 0.1, 0.05, 0.04, 0.03]), 3);
  assert.equal(elbowOf([0.3, 0.29, 0.28, 0.02, 0.01]), 4);
  assert.equal(elbowOf([0.2, 0.2, 0.2, 0.2]), 1, 'a flat scree: the first, ties to the earlier');
  assert.equal(elbowOf([0.6, 0.3]), 2);
  assert.equal(PCA_KERNEL.widths({ params: { n_comps: 7 } }).latent, 7);
});


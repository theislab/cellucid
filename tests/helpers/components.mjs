/**
 * What a test of principal components holds them to, for the methods that
 * compute them (`compute-validation-pca`, `compute-validation-combat`):
 *
 * - the definition: a matrix small enough to form densely (`plantedCounts`),
 *   the values a program reads of it (`denseValues`) and the eigenpairs of
 *   their covariance (`exactComponents`), compared by `assertClose`;
 * - scanpy's components of a dataset of the references, read by the app's
 *   reader as a pass (`readingOf`), and how ours measure against them
 *   (`measured`, `assertMeets`).
 *
 * @module tests/helpers/components
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { runInline } from '../../assets/js/numerics/engine/inline.js';
import { transformValue } from '../../assets/js/numerics/expression-values.js';
import { symmetricEigen, symmetricEigenValuesAt, symmetricEigenWorkLength } from '../../assets/js/numerics/linalg/sym-eigen.js';
import { blocksOf, inMemoryMatrix } from '../../assets/js/numerics/pass/blocks.js';
import { BY_CELLS, BY_GENES } from '../../assets/js/numerics/pass/cuts.js';
import { pearsonResidual } from '../../assets/js/numerics/pass/pearson.js';
import { MATRIX_TOTALS } from '../../assets/js/numerics/programs/matrix-totals.js';
import { makeStream } from '../../assets/js/numerics/rng.js';
import { openReader } from './compute-reads.mjs';
import { datasetSource, readPass } from './dataset-folder.mjs';
import { passMatrixOf } from './matrix-pass.mjs';

/** The bytes of an array, to compare by `equals`. */
export const bitsOf = values => Buffer.from(values.buffer, values.byteOffset, values.byteLength);

/** The other way of reading a pass. */
export const otherOf = orientation => (orientation === BY_CELLS ? BY_GENES : BY_CELLS);

/** The values the program reads of a matrix, dense, cell by gene (NaN rows for cells left out), as the definition says. */
export function denseValues(matrix, { values, targetSum, theta, clip }, totals, genes) {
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
export function exactComponents(dense, cells, G, k, { center = true, scale = false } = {}) {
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
export function plantedCounts(seed, { rows = 240, genes = 40 } = {}) {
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

/** Each cell's total over every gene. */
export const rowTotals = matrix => Float64Array.from({ length: matrix.rows }, (_, row) => {
  let total = 0;
  for (let e = matrix.byRows.indptr[row]; e < matrix.byRows.indptr[row + 1]; e++) total += matrix.byRows.values[e];
  return total;
});

/** `actual` is `expected` within `relative` of the largest magnitude of `expected`. */
export function assertClose(actual, expected, relative, what) {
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

/** A dataset of the references as a source to open: Pancreas's folder (null where it is not checked out), or a file of the fixtures. */
function sourceOfDataset(dataset) {
  if (dataset === 'pancreas') return datasetSource('pancreas.zarr');
  return { file: new File([readFileSync(new URL('../fixtures/compute/synthetic-counts.h5', import.meta.url))], 'synthetic-counts.h5') };
}

/** The same pass read the other way: its blocks transposed, the same pass rows. */
export function otherWay(pass) {
  const { rows, genes } = pass.cut.integers;
  const matrix = passMatrixOf(pass.blocks, { orientation: pass.cut.integers.orientation, rows, genes });
  return blocksOf(inMemoryMatrix({ format: 'csr', shape: [rows, genes], ...matrix }), { orientation: otherOf(pass.cut.integers.orientation) });
}

/**
 * The `count` nearest other cells of every `every`-th cell in the `leading`
 * columns of `scores` (n × k), nearest first, equal distances by the smaller
 * cell.
 */
function sampledNeighbours(scores, n, { k, leading, every, count }) {
  const out = [];
  const distance = new Float64Array(n);
  const order = new Uint32Array(n);
  for (let cell = 0; cell < n; cell += every) {
    for (let other = 0; other < n; other++) {
      let s = 0;
      for (let c = 0; c < leading; c++) {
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

/**
 * How components measure against scanpy's leading ones, by the decision
 * record's bars (developer doc 40, the Prepare methods): the overlap of the
 * two subspaces, the neighbors shared in the scores, and each component's
 * cosine, sign and variance.
 *
 * @param {{loadings: Float64Array, scores: Float32Array, variance: Float64Array, ratio: Float64Array}} outputs - Of
 *   `k` components, at least the reference's
 * @param {{pcs: Float32Array, knn: Uint16Array, variance: number[], varianceRatio: number[], components: number,
 *   neighbours: number, sampleEvery: number}} reference
 * @param {{genes: number, cells: number, k: number}} sizes
 */
export function measured(outputs, reference, { genes, cells, k }) {
  const { pcs, knn, variance, components } = reference;
  let frobenius = 0;
  const dot = new Float64Array(components);
  for (let a = 0; a < components; a++) {
    for (let b = 0; b < components; b++) {
      let s = 0;
      for (let g = 0; g < genes; g++) s += pcs[g * components + a] * outputs.loadings[g * k + b];
      frobenius += s * s;
      if (a === b) dot[a] = s;
    }
  }
  const separated = c => c + 1 < components && (variance[c] - variance[c + 1]) / variance[c] >= 0.01;
  const relative = (ours, theirs) => Math.abs(ours - theirs) / Math.abs(theirs);
  const ours = sampledNeighbours(outputs.scores, cells, { k, leading: components, every: reference.sampleEvery, count: reference.neighbours });
  let shared = 0;
  ours.forEach((list, at) => {
    const theirs = new Set(knn.subarray(at * reference.neighbours, (at + 1) * reference.neighbours));
    for (const cell of list) if (theirs.has(cell)) shared++;
  });
  return {
    subspace: frobenius / components,
    neighbours: shared / (ours.length * reference.neighbours),
    components: Array.from({ length: components }, (_, c) => ({
      c, separated: separated(c), cos: Math.abs(dot[c]), sign: dot[c] > 0,
      variance: relative(outputs.variance[c], variance[c]), ratio: relative(outputs.ratio[c], reference.varianceRatio[c]),
    })),
  };
}

/** The bars `measured` is held to: scanpy's ARPACK and the block iteration agree within them where components are separated. */
export function assertMeets(t, bars) {
  t.diagnostic(`subspace ${bars.subspace.toFixed(7)}, neighbors ${bars.neighbours.toFixed(4)}, variance error ≤ ${Math.max(...bars.components.filter(c => c.separated).map(c => c.variance)).toExponential(2)} where separated`);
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
}

/**
 * A dataset of the references (`facts`: the genes its reference selects,
 * null for all of the `vars` it holds), read once a file: the cells' totals
 * over every gene and the selected genes' totals over every cell (the
 * matrix-totals step), and the pass over the selected genes. Null where
 * cellucid-datasets is not checked out.
 */
const readings = new Map();
export function readingOf(dataset, facts) {
  if (!readings.has(dataset)) {
    readings.set(dataset, (async () => {
      const source = sourceOfDataset(dataset);
      if (source === null) return null;
      const reader = await openReader(source);
      try {
        const selected = Int32Array.from(facts.genes ?? Array.from({ length: facts.vars }, (_, gene) => gene));
        const every = await readPass(reader, null);
        const totals = runInline(MATRIX_TOTALS, { params: {}, inputs: { X: every.source, scopeRow: every.scopeRow, genes: selected } }).outputs;
        return { selected, totals, pass: await readPass(reader, facts.genes) };
      } finally {
        reader.close();
      }
    })());
  }
  return readings.get(dataset);
}

/** A dataset of the references whole, held in memory, its rows in the order of its cells; read once a file. */
const wholes = new Map();
export function wholeMatrixOf(dataset) {
  if (!wholes.has(dataset)) wholes.set(dataset, readWhole(dataset));
  return wholes.get(dataset);
}

async function readWhole(dataset) {
  const reader = await openReader(sourceOfDataset(dataset));
  try {
    const { blocks, cut, scopeRow } = await readPass(reader, null);
    const { orientation, rows, genes } = cut.integers;
    const { indptr, indices, data } = passMatrixOf(blocks, { orientation, rows, genes });
    // Where the pass reads the rows in another order: each cell's row of the pass.
    const rowOf = new Uint32Array(rows);
    for (let row = 0; row < rows; row++) rowOf[scopeRow.length === 0 ? row : scopeRow[row]] = row;
    const matrix = { indptr: new Uint32Array(rows + 1), indices: new Uint32Array(indices.length), data: new Float32Array(data.length) };
    rowOf.forEach((row, cell) => {
      const at = matrix.indptr[cell];
      matrix.indices.set(indices.slice(indptr[row], indptr[row + 1]), at);
      matrix.data.set(data.subarray(indptr[row], indptr[row + 1]), at);
      matrix.indptr[cell + 1] = at + indptr[row + 1] - indptr[row];
    });
    return inMemoryMatrix({ format: 'csr', shape: [rows, genes], ...matrix });
  } finally {
    reader.close();
  }
}

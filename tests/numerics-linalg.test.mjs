/**
 * The small linear algebra of the numeric library
 * (`assets/js/numerics/linalg/`): the eigenpairs of a symmetric matrix,
 * which a layout's start and a PCA's Rayleigh–Ritz step are made from, and
 * the thin QR decomposition a PCA's basis and a local regression are made
 * from.
 *
 * - The eigenpairs: exact small cases, the defining equation `A·v = λ·v`
 *   and orthonormal vectors on matrices of the sizes they are used at
 *   (a latent's tens of dimensions, a Rayleigh–Ritz matrix's hundreds), the
 *   known spectrum of a constructed matrix, and the rules that make the
 *   answer one answer: the order of the pairs and the sign of a vector.
 * - The QR decomposition: `Q·R = A`, orthonormal columns of `Q`, an upper
 *   triangular `R`, a zero column and a rank-deficient matrix, a matrix
 *   wider than tall, and the same bits on a copy.
 * - The LU decomposition with partial pivoting (`lu.js`): `A·X = B` on
 *   random systems and on a matrix that needs every row swapped, ties to
 *   the smaller row, the same bits made in any ranges of columns, a column
 *   with no pivot counted, the gambler's ruin's absorption probabilities
 *   (`i/N`, and the biased walk's closed form), nothing made.
 * - The block pieces a PCA's Krylov iteration and a graph's subspace
 *   iteration share (`block.js`): projections and products over runs of
 *   rows folded in run order, the same bits as the sums written out in that
 *   order; the rotation that orthonormalises a block from its Gram matrix
 *   (`BᵀB = I`, a rank-deficient block, a zero column); deflation against
 *   locked columns; the Rayleigh–Ritz step on a Krylov basis's blocks and on
 *   a subspace; the sign rule's parts, ties to the smaller key. None makes
 *   an array.
 * - The leading eigenvectors of a Gram matrix by block Krylov iteration
 *   (`gram-krylov.js`): the pairs of the whole decomposition, where the
 *   basis stays far smaller than the matrix, where it fills the matrix or
 *   its rank and the products after hold nothing new, and with fewer rows
 *   than the buffers were made for.
 * - The products of a sparse matrix's entries (`entry-products.js`): four at
 *   a time give the bits of one after another.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEAD_BELOW, addRows, foldParts, largestKeyOf, largestOfRows, projectRows, rayleighRitz, ritzRank, ritzVectors, subtractRows, sumOfParts, svqbRotation,
  svqbWorkLength,
} from '../assets/js/numerics/linalg/block.js';
import { addOne, gatherFour, scatterFour } from '../assets/js/numerics/linalg/entry-products.js';
import { GRAM_KRYLOV_PHASES, gramKrylovBuffers, gramKrylovPlan, gramKrylovShape, packedAt } from '../assets/js/numerics/linalg/gram-krylov.js';
import { householderQr, householderQrQAt, householderQrRAt, householderQrWorkLength, hypot } from '../assets/js/numerics/linalg/householder-qr.js';
import { luFactor, luSolve, luWorkLength, luWorkOf } from '../assets/js/numerics/linalg/lu.js';
import { symmetricEigen, symmetricEigenValuesAt, symmetricEigenWorkLength } from '../assets/js/numerics/linalg/sym-eigen.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { arraysMade } from './helpers/arrays-made.mjs';

/** The eigenpairs of `matrix` solved in a work of its own (`symmetricEigen`), as views of where they lie in it. */
function eigenOf(matrix, n) {
  const work = new Float64Array(symmetricEigenWorkLength(n));
  symmetricEigen(matrix, n, work);
  const at = symmetricEigenValuesAt(n);
  return { values: work.subarray(at, at + n), vectors: work.subarray(0, n * n) };
}

/** `Q` and `R` of a decomposition in `work` (`householderQr`), as views of where they lie in it. */
function qrIn(work, rows, cols) {
  const q = householderQrQAt(rows, cols);
  const r = householderQrRAt(rows, cols);
  return { Q: work.subarray(q, q + rows * cols), R: work.subarray(r, r + cols * cols) };
}

/** The thin QR decomposition of `matrix` in a work of its own. */
function qrOf(matrix, rows, cols) {
  const work = new Float64Array(householderQrWorkLength(rows, cols));
  householderQr(matrix, rows, cols, work);
  return qrIn(work, rows, cols);
}

const bytesOf = view => Buffer.from(view.buffer, view.byteOffset, view.byteLength);

const close = (actual, expected, tolerance, what) => assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: ${actual} is not ${expected}`);

/** The largest entry of `A·v − λ·v` over every pair, and of `VᵀV − I`. */
function residuals(matrix, n, { values, vectors }) {
  let equation = 0;
  let orthonormal = 0;
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let j = 0; j < n; j++) sum += matrix[i * n + j] * vectors[k * n + j];
      equation = Math.max(equation, Math.abs(sum - values[k] * vectors[k * n + i]));
    }
    for (let other = 0; other < n; other++) {
      let dot = 0;
      for (let i = 0; i < n; i++) dot += vectors[k * n + i] * vectors[other * n + i];
      orthonormal = Math.max(orthonormal, Math.abs(dot - (k === other ? 1 : 0)));
    }
  }
  return { equation, orthonormal };
}

test('matrices whose eigenpairs are known exactly', () => {
  const diagonal = eigenOf([2, 0, 0, 0, 7, 0, 0, 0, -3], 3);
  assert.deepEqual([...diagonal.values], [7, 2, -3]);
  assert.deepEqual([...diagonal.vectors], [0, 1, 0, 1, 0, 0, 0, 0, 1]);

  const pair = eigenOf([2, 1, 1, 2], 2);
  close(pair.values[0], 3, 1e-15, 'the larger value');
  close(pair.values[1], 1, 1e-15, 'the smaller value');
  const h = Math.SQRT1_2;
  [h, h, h, -h].forEach((expected, i) => close(pair.vectors[i], expected, 1e-15, `component ${i}`));

  // The path of three vertices: 4 + √2, 4, 4 − √2.
  const path = eigenOf([4, 1, 0, 1, 4, 1, 0, 1, 4], 3);
  [4 + Math.SQRT2, 4, 4 - Math.SQRT2].forEach((expected, k) => close(path.values[k], expected, 4e-15, `value ${k}`));
  // The last vector's largest component is its middle one: it is the one made positive.
  [0.5, h, 0.5, h, 0, -h, -0.5, h, -0.5].forEach((expected, i) => close(path.vectors[i], expected, 4e-15, `component ${i}`));

  assert.deepEqual([...eigenOf([5], 1).values], [5]);
  assert.deepEqual([...eigenOf([5], 1).vectors], [1]);
  assert.equal(eigenOf([], 0).values.length, 0);
  assert.throws(() => eigenOf([1, 2, 3], 2), RangeError);
});

test('A·v = λ·v and orthonormal vectors, at the sizes a latent space has', () => {
  const rng = makeStream(3);
  for (const n of [2, 3, 10, 24, 50]) {
    // A covariance: BᵀB of a random B, symmetric and positive.
    const b = Float64Array.from({ length: n * n }, () => rng.unit() * 2 - 1);
    const matrix = new Float64Array(n * n);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        for (let k = 0; k < n; k++) matrix[i * n + j] += b[k * n + i] * b[k * n + j];
      }
    }
    const found = eigenOf(matrix, n);
    const { equation, orthonormal } = residuals(matrix, n, found);
    const scale = found.values[0];
    assert.ok(equation <= 1e-13 * scale, `${n} rows: A·v − λ·v is ${equation}`);
    assert.ok(orthonormal <= 1e-13, `${n} rows: VᵀV − I is ${orthonormal}`);
    for (let k = 1; k < n; k++) assert.ok(found.values[k] <= found.values[k - 1], 'values fall');
    let trace = 0;
    for (let i = 0; i < n; i++) trace += matrix[i * n + i];
    close(found.values.reduce((sum, value) => sum + value, 0), trace, 1e-12 * trace, 'the values sum to the trace');
  }
});

test('equal values, a matrix of rank one, and a matrix of zeros', () => {
  const equal = eigenOf([3, 0, 0, 0, 3, 0, 0, 0, 3], 3);
  assert.deepEqual([...equal.values], [3, 3, 3]);
  assert.deepEqual([...equal.vectors], [1, 0, 0, 0, 1, 0, 0, 0, 1], 'equal values keep the order of their columns');

  // Points on one line: u·uᵀ with u = (1, 2, 2), so 9 once and 0 twice.
  const line = eigenOf([1, 2, 2, 2, 4, 4, 2, 4, 4], 3);
  close(line.values[0], 9, 1e-14, 'the one value');
  close(line.values[1], 0, 1e-15, 'a zero value');
  close(line.values[2], 0, 1e-15, 'a zero value');
  [1 / 3, 2 / 3, 2 / 3].forEach((expected, i) => close(line.vectors[i], expected, 1e-15, `component ${i}`));
  assert.ok(residuals([1, 2, 2, 2, 4, 4, 2, 4, 4], 3, line).orthonormal <= 1e-15);

  const zeros = eigenOf(new Float64Array(16), 4);
  assert.deepEqual([...zeros.values], [0, 0, 0, 0]);
  assert.deepEqual([...zeros.vectors.filter((_, i) => i % 5 === 0)], [1, 1, 1, 1]);
});

test('the sign of a vector: its largest component is positive, the first of equals', () => {
  // (1, −1)/√2 belongs to the larger value: the first of its two equal components decides.
  const { values, vectors } = eigenOf([2, -1, -1, 2], 2);
  close(values[0], 3, 1e-15, 'the larger value');
  assert.ok(vectors[0] > 0 && vectors[1] < 0);
  // The largest component by magnitude is negative as found: the vector is turned.
  const turned = eigenOf([0, 0, 0, 0, 5, -5, 0, -5, 5], 3);
  close(turned.values[0], 10, 1e-14, 'the value');
  assert.ok(turned.vectors[1] > 0 && turned.vectors[2] < 0);
  // Only the upper triangle is read.
  assert.deepEqual(eigenOf([2, 1, 99, 2], 2), eigenOf([2, 1, 1, 2], 2));
});

/** A random orthogonal n × n matrix (columns), by Gram–Schmidt twice over uniform columns. */
function orthogonal(rng, n) {
  const q = Float64Array.from({ length: n * n }, () => rng.unit() * 2 - 1);
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < n; j++) {
      for (let k = 0; k < j; k++) {
        let dot = 0;
        for (let i = 0; i < n; i++) dot += q[i * n + j] * q[i * n + k];
        for (let i = 0; i < n; i++) q[i * n + j] -= dot * q[i * n + k];
      }
      let norm = 0;
      for (let i = 0; i < n; i++) norm += q[i * n + j] * q[i * n + j];
      for (let i = 0; i < n; i++) q[i * n + j] /= Math.sqrt(norm);
    }
  }
  return q;
}

test('a Rayleigh–Ritz matrix\'s size: the known spectrum, A·v = λ·v, orthonormal vectors, falling values, the sign rule', () => {
  const rng = makeStream(17);
  for (const n of [300, 540]) {
    // Q·diag(λ)·Qᵀ with a power-law spectrum, the shape of a single-cell covariance.
    const lambda = Float64Array.from({ length: n }, (_, i) => 1e4 / ((i + 1) * Math.sqrt(i + 1)));
    const q = orthogonal(rng, n);
    const matrix = new Float64Array(n * n);
    for (let i = 0; i < n; i++) {
      for (let j = i; j < n; j++) {
        let sum = 0;
        for (let k = 0; k < n; k++) sum += q[i * n + k] * lambda[k] * q[j * n + k];
        matrix[i * n + j] = sum;
        matrix[j * n + i] = sum;
      }
    }
    const found = eigenOf(matrix, n);
    const { equation, orthonormal } = residuals(matrix, n, found);
    assert.ok(equation <= 1e-13 * lambda[0], `${n} rows: A·v − λ·v is ${equation}`);
    assert.ok(orthonormal <= 1e-12, `${n} rows: VᵀV − I is ${orthonormal}`);
    for (let k = 0; k < n; k++) {
      close(found.values[k], lambda[k], 1e-13 * lambda[0], `${n} rows: value ${k}`);
      if (k > 0) assert.ok(found.values[k] <= found.values[k - 1], 'values fall');
    }
    for (let k = 0; k < 50; k++) {
      let dot = 0;
      let largest = 0;
      for (let i = 0; i < n; i++) {
        dot += found.vectors[k * n + i] * q[i * n + k];
        if (Math.abs(found.vectors[k * n + i]) > Math.abs(largest)) largest = found.vectors[k * n + i];
      }
      assert.ok(1 - Math.abs(dot) <= 1e-13, `${n} rows: vector ${k} is the constructed one`);
      assert.ok(largest > 0, `${n} rows: vector ${k}'s largest component is positive`);
    }
    // The same bits again, and on a copy of the matrix.
    const again = eigenOf(Float64Array.from(matrix), n);
    assert.ok(bytesOf(again.vectors).equals(bytesOf(found.vectors)) && bytesOf(again.values).equals(bytesOf(found.values)));
    // Solved in the work it was built in, as a program's unit builds it there, and in a work for more rows another
    // solution left behind: the same bits.
    const work = new Float64Array(symmetricEigenWorkLength(n + 3));
    symmetricEigen(Float64Array.from({ length: (n + 3) * (n + 3) }, (_, i) => (i % (n + 4) === 0 ? 1 : 0)), n + 3, work);
    work.set(matrix);
    const made = arraysMade(() => 'the solution', () => symmetricEigen(work, n, work));
    assert.deepEqual(made, {}, `${n} rows: arrays made by a solution in its work`);
    const at = symmetricEigenValuesAt(n);
    assert.ok(bytesOf(work.subarray(0, n * n)).equals(bytesOf(found.vectors)) && bytesOf(work.subarray(at, at + n)).equals(bytesOf(found.values)), `${n} rows: in its own work`);
  }
});

test('a matrix holding a value that is not finite ends, with values that are not finite', () => {
  const found = eigenOf([1, NaN, 0, NaN, 2, 1, 0, 1, 3], 3);
  assert.equal(found.values.length, 3);
  assert.ok([...found.values].some(Number.isNaN));
});

test('hypot: √(a² + b²) without overflow or underflow, the same for any sign and order', () => {
  assert.equal(hypot(3, 4), 5);
  assert.equal(hypot(-4, 3), 5);
  assert.equal(hypot(0, 0), 0);
  assert.equal(hypot(0, -7), 7);
  assert.equal(hypot(1e300, 1e300), 1e300 * Math.SQRT2);
  close(hypot(3e-300, 4e-300), 5e-300, 1e-315, 'far below the smallest normal square');
  assert.ok(Number.isNaN(hypot(NaN, 1)));
});

/** The largest entry of Q·R − A, of QᵀQ − I over Q's first `columns` columns, and of R below its diagonal. */
function qrResiduals(matrix, rows, cols, { Q, R }, columns = Math.min(rows, cols)) {
  let product = 0;
  let orthonormal = 0;
  let below = 0;
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      let sum = 0;
      for (let k = 0; k < cols; k++) sum += Q[i * cols + k] * R[k * cols + j];
      product = Math.max(product, Math.abs(sum - matrix[i * cols + j]));
    }
  }
  for (let a = 0; a < columns; a++) {
    for (let b = 0; b < columns; b++) {
      let dot = 0;
      for (let i = 0; i < rows; i++) dot += Q[i * cols + a] * Q[i * cols + b];
      orthonormal = Math.max(orthonormal, Math.abs(dot - (a === b ? 1 : 0)));
    }
  }
  for (let i = 0; i < cols; i++) for (let j = 0; j < i; j++) below = Math.max(below, Math.abs(R[i * cols + j]));
  return { product, orthonormal, below };
}

test('the thin QR decomposition: Q·R = A with orthonormal Q and upper triangular R, at a PCA basis\'s shape', () => {
  const rng = makeStream(23);
  for (const [rows, cols] of [[1, 1], [5, 3], [40, 40], [600, 60], [4000, 20]]) {
    const matrix = Float64Array.from({ length: rows * cols }, () => (rng.unit() * 2 - 1) * 100);
    const qr = qrOf(matrix, rows, cols);
    assert.equal(qr.Q.length, rows * cols);
    assert.equal(qr.R.length, cols * cols);
    const { product, orthonormal, below } = qrResiduals(matrix, rows, cols, qr);
    // Householder QR's backward error: a few units in the last place of the entries, times the rows.
    assert.ok(product <= 4 * rows * 2 ** -52 * 100, `${rows} × ${cols}: Q·R − A is ${product}`);
    assert.ok(orthonormal <= 1e-13, `${rows} × ${cols}: QᵀQ − I is ${orthonormal}`);
    assert.equal(below, 0, `${rows} × ${cols}: R is upper triangular`);
    // A reflector's sign makes R's diagonal −sign(x₀)·‖x‖, never chosen by the engine: the same bits on a copy.
    const again = qrOf(Array.from(matrix), rows, cols);
    assert.ok(bytesOf(again.Q).equals(bytesOf(qr.Q)) && bytesOf(again.R).equals(bytesOf(qr.R)));
    // Decomposed in a work handed again and again, a larger one another matrix left behind, from an array that holds
    // more than the matrix (its first rows · cols are read): the same bits.
    const work = new Float64Array(householderQrWorkLength(rows + 7, cols));
    householderQr(Float64Array.from({ length: (rows + 7) * cols }, () => rng.unit()), rows + 7, cols, work);
    const longer = new Float64Array(rows * cols + 5).fill(9);
    longer.set(matrix);
    const made = arraysMade(() => 'the decomposition', () => householderQr(longer, rows, cols, work));
    assert.deepEqual(made, {}, `${rows} × ${cols}: arrays made by a decomposition in a work`);
    const reused = qrIn(work, rows, cols);
    assert.ok(bytesOf(reused.Q).equals(bytesOf(qr.Q)) && bytesOf(reused.R).equals(bytesOf(qr.R)), `${rows} × ${cols}: in a work used before`);
  }
  assert.throws(() => householderQr(new Float64Array(12), 4, 3, new Float64Array(householderQrWorkLength(3, 3))), { code: 'qr-work-length' });
  // One column: Q is it normalised, R its norm, with the sign of a reflector of a positive first entry.
  const single = qrOf([3, 4], 2, 1);
  assert.deepEqual([...single.R], [-5]);
  close(single.Q[0], -0.6, 2e-16, 'Q[0]');
  close(single.Q[1], -0.8, 2e-16, 'Q[1]');
});

test('a zero column, a rank-deficient matrix and a matrix wider than tall', () => {
  // Column 1 is zero: its reflector is the identity and R_11 is 0.
  const zero = [1, 0, 2, 2, 0, 1, 2, 0, 5, 1, 0, 1];
  const withZero = qrOf(zero, 4, 3);
  assert.equal(withZero.R[1 * 3 + 1], 0);
  const zeroResiduals = qrResiduals(zero, 4, 3, withZero);
  assert.ok(zeroResiduals.product <= 1e-14 && zeroResiduals.below === 0);

  // Rank 2 in 5 columns: Q·R = A still, and R's diagonal holds three values near 0.
  const rng = makeStream(31);
  const left = Float64Array.from({ length: 50 * 2 }, () => rng.unit() - 0.5);
  const right = Float64Array.from({ length: 2 * 5 }, () => rng.unit() - 0.5);
  const deficient = new Float64Array(50 * 5);
  for (let i = 0; i < 50; i++) for (let j = 0; j < 5; j++) deficient[i * 5 + j] = left[i * 2] * right[j] + left[i * 2 + 1] * right[5 + j];
  const low = qrOf(deficient, 50, 5);
  const lowResiduals = qrResiduals(deficient, 50, 5, low, 2);
  assert.ok(lowResiduals.product <= 1e-14, `Q·R − A is ${lowResiduals.product}`);
  for (const j of [2, 3, 4]) assert.ok(Math.abs(low.R[j * 5 + j]) <= 1e-14, `R_${j}${j} is ${low.R[j * 5 + j]}`);

  // Two rows, four columns: Q's last two columns and R's last two rows are zero.
  const wide = [1, 2, 3, 4, 5, 6, 7, 8];
  const short = qrOf(wide, 2, 4);
  const wideResiduals = qrResiduals(wide, 2, 4, short);
  assert.ok(wideResiduals.product <= 1e-14 && wideResiduals.orthonormal <= 1e-15);
  for (let i = 0; i < 2; i++) assert.deepEqual([short.Q[i * 4 + 2], short.Q[i * 4 + 3]], [0, 0]);
  assert.deepEqual([...short.R.subarray(8)], new Array(8).fill(0));

  assert.deepEqual(qrOf([], 0, 0), { Q: new Float64Array(0), R: new Float64Array(0) });
  assert.throws(() => qrOf([1, 2, 3], 2, 2), RangeError);
});

// ---------------------------------------------------------------------------
// The block pieces
// ---------------------------------------------------------------------------

/** The runs of rows a program's units cover: `size` rows a run, the last shorter. */
const runsOf = (rows, size) => Array.from({ length: Math.ceil(rows / size) }, (_, g) => [g * size, Math.min(rows, (g + 1) * size)]);

/** `rows × width` uniform values in [−1, 1), each column scaled by `scales[j]` where given. */
function randomBlock(rng, rows, width, scales = null) {
  return Float64Array.from({ length: rows * width }, (_, x) => (rng.unit() * 2 - 1) * (scales === null ? 1 : scales[x % width]));
}

/** `Aᵀ·M` folded over `runs` as a program folds it: each run's parts, then the runs in order (`projectRows`, `foldParts`). */
function foldedProjection(A, p, M, q, runs) {
  const parts = new Float64Array(runs.length * p * q);
  runs.forEach(([from, to], g) => projectRows(A, 0, p, M, 0, q, from, to, parts, g * p * q));
  const out = new Float64Array(p * q);
  foldParts(parts, runs.length, p * q, 0, p * q, out);
  return out;
}

/** The largest |entry| of `XᵀX − I` over its first `live` columns, and of the columns after them. */
function orthonormalityOf(X, rows, width, live) {
  let off = 0;
  let after = 0;
  for (let a = 0; a < width; a++) {
    for (let b = 0; b < width; b++) {
      let dot = 0;
      for (let r = 0; r < rows; r++) dot += X[r * width + a] * X[r * width + b];
      if (a < live && b < live) off = Math.max(off, Math.abs(dot - (a === b ? 1 : 0)));
      else after = Math.max(after, Math.abs(dot));
    }
  }
  return { off, after };
}

/** One SVQB of `B` over runs of 256 rows: its Gram folded, the rotation, `B·S`. Answers the rotated block and the live count. */
function svqbOnce(B, rows, width) {
  const G = foldedProjection(B, width, B, width, runsOf(rows, 256));
  const S = new Float64Array(width * width);
  const live = svqbRotation(G, width, new Float64Array(svqbWorkLength(width)), S);
  const out = new Float64Array(rows * width);
  for (const [from, to] of runsOf(rows, 256)) addRows(out, 0, width, B, 0, width, S, 0, from, to);
  return { out, live };
}

test('block pieces: projections and products over runs of rows are the sums written out in that order, and a zero adds nothing', () => {
  const rng = makeStream(41);
  const rows = 700;
  const p = 5;
  const q = 4;
  const A = randomBlock(rng, rows, p);
  const M = randomBlock(rng, rows, q);
  // Row 3 of A is zero (a dead column of a basis is zero in every row) and row 3 of M is not finite: the zeros add no
  // term, so nothing turns NaN.
  A.fill(0, 3 * p, 4 * p);
  M.fill(NaN, 3 * q, 4 * q);
  const runs = runsOf(rows, 256);
  const folded = foldedProjection(A, p, M, q, runs);
  // The definition, its order written out: each run's rows ascending from 0, then the runs' sums in order from 0.
  const expected = new Float64Array(p * q);
  for (let i = 0; i < p; i++) {
    for (let j = 0; j < q; j++) {
      let total = 0;
      for (const [from, to] of runs) {
        let part = 0;
        for (let r = from; r < to; r++) if (A[r * p + i] !== 0) part += A[r * p + i] * M[r * q + j];
        total += part;
      }
      expected[i * q + j] = total;
    }
  }
  assert.ok(bytesOf(folded).equals(bytesOf(expected)), 'Aᵀ·M folded is the written-out sum, bit for bit');
  assert.equal(folded.filter(Number.isNaN).length, 0);
  // At an offset of larger arrays, within one run of rows and its part.
  const wideA = new Float64Array(3 + rows * p).fill(7);
  wideA.set(A, 3);
  const into = new Float64Array(11 + p * q).fill(5);
  projectRows(wideA, 3, p, M, 0, q, 256, 512, into, 11);
  const alone = new Float64Array(p * q);
  projectRows(A, 0, p, M, 0, q, 256, 512, alone, 0);
  assert.ok(bytesOf(into.subarray(11)).equals(bytesOf(alone)) && into.subarray(0, 11).every(value => value === 5));

  // M −= A·C and Y += A·C: each element's terms one at a time, in ascending column of A.
  const C = randomBlock(rng, p, q);
  const subtracted = Float64Array.from(M);
  const added = Float64Array.from(M);
  for (const [from, to] of runs) {
    subtractRows(subtracted, 0, q, A, 0, p, C, 0, from, to);
    addRows(added, 0, q, A, 0, p, C, 0, from, to);
  }
  for (let r = 0; r < rows; r++) {
    for (let j = 0; j < q; j++) {
      let less = M[r * q + j];
      let more = M[r * q + j];
      for (let i = 0; i < p; i++) {
        if (A[r * p + i] === 0) continue;
        less -= A[r * p + i] * C[i * q + j];
        more += A[r * p + i] * C[i * q + j];
      }
      assert.ok(Object.is(subtracted[r * q + j], less) && Object.is(added[r * q + j], more), `row ${r}, column ${j}`);
    }
  }
  assert.equal(sumOfParts(Float64Array.of(1, 9, 2, 9, 3), 3, 2, 0), 6);
  assert.equal(sumOfParts(new Float64Array(0), 0, 4, 2), 0);

  const out = new Float64Array(p * q);
  const nothing = arraysMade(() => 'the block pieces', () => {
    projectRows(A, 0, p, M, 0, q, 0, rows, out, 0);
    subtractRows(subtracted, 0, q, A, 0, p, C, 0, 0, rows);
    addRows(added, 0, q, A, 0, p, C, 0, 0, rows);
    foldParts(out, 1, p * q, 0, p * q, out);
  });
  assert.deepEqual(nothing, {});
});

test('entry products: four entries at a time are the bits of one after another, into one row, into four and into rows two of them share', () => {
  const rng = makeStream(43);
  const width = 7;
  const from = randomBlock(rng, 6, width);
  const start = randomBlock(rng, 6, width);
  // Values far apart in size, so that another order of the terms rounds otherwise.
  const x = [1e8, -3.1, 1e-7, -99999999.7];
  const read = [4, 0, 5, 2].map(row => row * width);
  const oneByOne = into => {
    const to = start.slice();
    for (let e = 0; e < 4; e++) addOne(to, from, width, x[e], into[e], read[e]);
    return to;
  };
  const row = 3 * width;
  const gathered = start.slice();
  gatherFour(gathered, from, width, row, x[0], read[0], x[1], read[1], x[2], read[2], x[3], read[3]);
  assert.deepEqual(gathered, oneByOne([row, row, row, row]));
  for (const into of [[1, 0, 5, 2], [1, 4, 1, 4]].map(rows => rows.map(at => at * width))) {
    const scattered = start.slice();
    scatterFour(scattered, from, width, x[0], into[0], read[0], x[1], into[1], read[1], x[2], into[2], read[2], x[3], into[3], read[3]);
    assert.deepEqual(scattered, oneByOne(into));
  }
});

test('block pieces: SVQB orthonormalises a block from its Gram matrix, twice to the roundoff; a rank-deficient block and a zero column die', () => {
  const rng = makeStream(43);
  const rows = 3000;
  const width = 24;
  // Columns of sizes from 1e-3 to 1e3: the scaling of the Gram takes their sizes out before its eigen problem.
  const scales = Float64Array.from({ length: width }, (_, j) => 10 ** (-3 + (6 * j) / (width - 1)));
  const B = randomBlock(rng, rows, width, scales);
  const once = svqbOnce(B, rows, width);
  assert.equal(once.live, width);
  const twice = svqbOnce(once.out, rows, width);
  assert.equal(twice.live, width);
  const { off } = orthonormalityOf(twice.out, rows, width, width);
  assert.ok(off <= 1e-14, `BᵀB − I is ${off} after two rotations`);
  // The rotated block spans B's columns: B less its projection on the rotated block is at the roundoff of B.
  const coefficients = foldedProjection(twice.out, width, B, width, runsOf(rows, 256));
  const rest = Float64Array.from(B);
  for (const [from, to] of runsOf(rows, 256)) subtractRows(rest, 0, width, twice.out, 0, width, coefficients, 0, from, to);
  for (let j = 0; j < width; j++) {
    let size = 0;
    for (let r = 0; r < rows; r++) size = Math.max(size, Math.abs(rest[r * width + j]));
    assert.ok(size <= 1e-12 * scales[j], `column ${j} lies in the span: ${size} left`);
  }

  // Columns 5 to 7 are sums of columns 0 to 4, and column 9 is zero: four directions are dead, the rest orthonormal,
  // and the dead columns of B·S are zero.
  const deficient = randomBlock(rng, rows, 12);
  for (let r = 0; r < rows; r++) {
    for (const [j, mix] of [[5, [1, 2, 0, 0, 1]], [6, [0, -1, 3, 0, 0]], [7, [2, 0, 0, 1, -1]]]) {
      deficient[r * 12 + j] = mix.reduce((sum, weight, i) => sum + weight * deficient[r * 12 + i], 0);
    }
    deficient[r * 12 + 9] = 0;
  }
  const first = svqbOnce(deficient, rows, 12);
  assert.equal(first.live, 8);
  const second = svqbOnce(first.out, rows, 12);
  assert.equal(second.live, 8);
  const { off: deficientOff, after } = orthonormalityOf(second.out, rows, 12, 8);
  assert.ok(deficientOff <= 1e-14, `the live columns: BᵀB − I is ${deficientOff}`);
  assert.equal(after, 0, 'the dead columns are zero');

  // A block of zeros has no live direction and a rotation of zeros; a block of one column is its column normalised.
  const S = new Float64Array(9).fill(4);
  assert.equal(svqbRotation(new Float64Array(9), 3, new Float64Array(svqbWorkLength(3)), S), 0);
  assert.deepEqual([...S], new Array(9).fill(0));
  const one = new Float64Array(1);
  assert.equal(svqbRotation(Float64Array.of(25), 1, new Float64Array(svqbWorkLength(1)), one), 1);
  assert.equal(one[0], 0.2);
  assert.throws(() => svqbRotation(new Float64Array(9), 3, new Float64Array(svqbWorkLength(3) - 1), S), RangeError);
  assert.throws(() => svqbRotation(new Float64Array(8), 3, new Float64Array(svqbWorkLength(3)), S), RangeError);
  // In a work another rotation left behind, larger: the same bits, and nothing made.
  const G = foldedProjection(B, width, B, width, runsOf(rows, 256));
  const fresh = new Float64Array(width * width);
  svqbRotation(G, width, new Float64Array(svqbWorkLength(width)), fresh);
  const work = new Float64Array(svqbWorkLength(width + 5)).fill(3);
  const reused = new Float64Array(width * width);
  assert.deepEqual(arraysMade(() => 'the rotation', () => svqbRotation(G, width, work, reused)), {});
  assert.ok(bytesOf(reused).equals(bytesOf(fresh)));
});

test('block pieces: deflation against locked columns, done twice, leaves no part of them and the rest as it was', () => {
  const rng = makeStream(47);
  const rows = 2000;
  const locked = 3;
  const width = 6;
  const U = svqbOnce(svqbOnce(randomBlock(rng, rows, locked), rows, locked).out, rows, locked).out;
  const M = randomBlock(rng, rows, width);
  // M with each of U's directions added in: deflation takes back what was added.
  const mixed = Float64Array.from(M);
  const mixing = randomBlock(rng, locked, width);
  for (const [from, to] of runsOf(rows, 256)) addRows(mixed, 0, width, U, 0, locked, mixing, 0, from, to);
  const inner = foldedProjection(U, locked, M, width, runsOf(rows, 256));
  for (let pass = 0; pass < 2; pass++) {
    const C = foldedProjection(U, locked, mixed, width, runsOf(rows, 256));
    for (const [from, to] of runsOf(rows, 256)) subtractRows(mixed, 0, width, U, 0, locked, C, 0, from, to);
  }
  const left = foldedProjection(U, locked, mixed, width, runsOf(rows, 256));
  assert.ok(left.every(value => Math.abs(value) <= 1e-13), `Uᵀ·M after deflation: ${Math.max(...left.map(Math.abs))}`);
  // What is left is M less its own part on U.
  const expected = Float64Array.from(M);
  for (const [from, to] of runsOf(rows, 256)) subtractRows(expected, 0, width, U, 0, locked, inner, 0, from, to);
  let difference = 0;
  for (let x = 0; x < rows * width; x++) difference = Math.max(difference, Math.abs(mixed[x] - expected[x]));
  assert.ok(difference <= 1e-13, `the rest of M moved by ${difference}`);
});

test('block pieces: Rayleigh–Ritz on a Krylov basis\'s blocks and on a subspace, the rank of what holds a direction, the vectors on the basis', () => {
  // A Krylov basis's projection: two blocks of two columns, column 2 dead. Within a block T meets its transpose's average;
  // across blocks the upper triangle is read, and the lower one (never computed) is not.
  const m = 4;
  const T = Float64Array.of(
    4, 1.5, 0.5, 0.25,
    0.5, 3, 9, 0.75,
    -7, -7, 99, 0.5,
    -7, -7, 0.25, 2,
  );
  const live = Uint8Array.of(1, 1, 0, 1);
  const columns = new Int32Array(m);
  const work = new Float64Array(symmetricEigenWorkLength(m));
  const size = rayleighRitz(T, m, 2, live, columns, work);
  assert.equal(size, 3);
  assert.deepEqual([...columns.subarray(0, 3)], [0, 1, 3]);
  // The matrix it solved: (0,1) averaged within block 0; (0,3) and (1,3) from the upper triangle.
  const expected = eigenOf([4, 1, 0.25, 1, 3, 0.75, 0.25, 0.75, 2], 3);
  const at = symmetricEigenValuesAt(3);
  assert.ok(bytesOf(work.subarray(at, at + 3)).equals(bytesOf(expected.values)));
  assert.ok(bytesOf(work.subarray(0, 9)).equals(bytesOf(expected.vectors)));
  // The vectors on the basis: a row a basis column, two components; the dead column's row is left as it was.
  const W = new Float64Array(m * 2).fill(-1);
  ritzVectors(work, size, columns, 2, W, 2);
  for (let c = 0; c < 2; c++) for (let x = 0; x < 3; x++) assert.equal(W[columns[x] * 2 + c], expected.vectors[c * 3 + x]);
  assert.deepEqual([W[4], W[5]], [-1, -1]);
  assert.equal(ritzRank(work, size, 2), 2);
  assert.equal(ritzRank(work, size, 9), 3);

  // The rank: what falls below 2^−30 of the first holds no direction, nor does anything when the first is not above 0.
  const ranked = new Float64Array(symmetricEigenWorkLength(3));
  const rankOf = values => {
    ranked.set(values, symmetricEigenValuesAt(3));
    return ritzRank(ranked, 3, 3);
  };
  assert.equal(rankOf([5, 1, 5 * DEAD_BELOW]), 2);
  assert.equal(rankOf([5, 1, 6 * DEAD_BELOW]), 3);
  assert.equal(rankOf([0, 0, 0]), 0);
  assert.equal(rankOf([-1, -2, -3]), 0);

  // A subspace iteration's step: X spans an invariant subspace of a symmetric A; the step on Xᵀ·(A·X), one block of
  // all its columns, gives A's eigenvalues there, and X·S its eigenvectors.
  const rng = makeStream(53);
  const n = 40;
  const lambda = Float64Array.from({ length: n }, (_, i) => 1 / (1 + i));
  const q = orthogonal(rng, n);
  const A = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) A[i * n + j] += q[i * n + k] * lambda[k] * q[j * n + k];
  const l = 5;
  // X: the span of eigenvectors 0 … 4, rotated by a random orthogonal 5 × 5.
  const turn = orthogonal(rng, l);
  const X = new Float64Array(n * l);
  for (let r = 0; r < n; r++) for (let j = 0; j < l; j++) for (let k = 0; k < l; k++) X[r * l + j] += q[r * n + k] * turn[k * l + j];
  const AX = new Float64Array(n * l);
  for (let r = 0; r < n; r++) for (let j = 0; j < l; j++) for (let k = 0; k < n; k++) AX[r * l + j] += A[r * n + k] * X[k * l + j];
  const H = foldedProjection(X, l, AX, l, runsOf(n, 16));
  const steps = new Float64Array(symmetricEigenWorkLength(l));
  const all = new Int32Array(l);
  assert.equal(rayleighRitz(H, l, l, new Uint8Array(l).fill(1), all, steps), l);
  for (let c = 0; c < l; c++) close(steps[symmetricEigenValuesAt(l) + c], lambda[c], 1e-14, `value ${c}`);
  const rotation = new Float64Array(l * l);
  ritzVectors(steps, l, all, l, rotation, l);
  const ritz = new Float64Array(n * l);
  addRows(ritz, 0, l, X, 0, l, rotation, 0, 0, n);
  for (let c = 0; c < l; c++) {
    let dot = 0;
    for (let r = 0; r < n; r++) dot += ritz[r * l + c] * q[r * n + c];
    assert.ok(1 - Math.abs(dot) <= 1e-13, `Ritz vector ${c} is eigenvector ${c}: |cos| ${Math.abs(dot)}`);
  }
  const ones = Uint8Array.of(1, 1, 1, 1, 1);
  assert.deepEqual(arraysMade(() => 'the step', () => {
    rayleighRitz(H, l, l, ones, all, steps);
    ritzRank(steps, l, l);
    ritzVectors(steps, l, all, l, rotation, l);
  }), {});
});

test('block pieces: the sign rule\'s parts take the largest |value| of each column, ties to the smaller key, the same over any runs', () => {
  const width = 3;
  // Rows reordered as a graph's segments order them: their keys are original positions, not the rows.
  const M = Float64Array.of(
    1, -4, NaN,
    -3, 2, NaN,
    3, 4, NaN,
    2, -4, NaN,
  );
  const keys = Int32Array.of(30, 20, 10, 5);
  const runs = [[[0, 4]], [[0, 1], [1, 4]], [[0, 2], [2, 3], [3, 4]]];
  for (const cut of runs) {
    const best = new Float64Array(cut.length * 2 * width);
    cut.forEach(([from, to], g) => largestOfRows(M, 0, width, from, to, keys, best, g * 2 * width));
    // Column 0: 3 at keys 20 and 10, the smaller taken. Column 1: 4 at keys 30, 10 and 5. Column 2: no number.
    assert.deepEqual([0, 1, 2].map(j => largestKeyOf(best, cut.length, width, j)), [10, 5, -1], JSON.stringify(cut));
  }
  // Without keys a row is its own key: the first of ties.
  const best = new Float64Array(2 * width);
  largestOfRows(M, 0, width, 0, 4, null, best, 0);
  assert.deepEqual([0, 1, 2].map(j => largestKeyOf(best, 1, width, j)), [1, 0, -1]);
  assert.deepEqual([...best.subarray(0, width)], [3, 4, -1]);
  assert.equal(largestKeyOf(best, 0, width, 0), -1, 'no part');
});

/** `A` (row-major, n × n) factored and `B` (n × columns) solved in works of their own: the work and the solution. */
function luSolved(A, n, B, columns, ranges = [[0, n]]) {
  const work = new Float64Array(luWorkLength(n));
  work.set(A);
  let singular = 0;
  for (const [from, to] of ranges) singular += luFactor(work, n, from, to);
  const X = Float64Array.from(B);
  luSolve(work, n, X, columns);
  return { work, X, singular };
}

/** The largest entry of `A·X − B`. */
function solveResidual(A, n, X, B, columns) {
  let most = 0;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < columns; c++) {
      let sum = 0;
      for (let k = 0; k < n; k++) sum += A[i * n + k] * X[k * columns + c];
      most = Math.max(most, Math.abs(sum - B[i * columns + c]));
    }
  }
  return most;
}

test('LU: A·X = B on random systems up to a waypoint chain\'s size, and on a matrix whose every column needs a row swapped', () => {
  const rng = makeStream(31);
  for (const [n, columns] of [[1, 1], [2, 3], [7, 2], [60, 4], [300, 5]]) {
    // Diagonally weighted, so well conditioned: the residual is the solve's rounding alone.
    const A = Float64Array.from({ length: n * n }, (_, i) => rng.unit() * 2 - 1 + (i % (n + 1) === 0 ? n / 4 : 0));
    const B = Float64Array.from({ length: n * columns }, () => rng.unit() * 2 - 1);
    const { X, singular } = luSolved(A, n, B, columns);
    assert.equal(singular, 0);
    assert.ok(solveResidual(A, n, X, B, columns) < 1e-12 * n, `${n}: A·X = B`);
  }
  // A permutation's matrix: zero on the diagonal, each column's pivot a row below. X is Pᵀ·B exactly.
  const n = 6;
  const A = new Float64Array(n * n);
  for (let i = 0; i < n; i++) A[i * n + ((i + 2) % n)] = 1;
  const B = Float64Array.from({ length: n }, (_, i) => i + 1);
  const { X } = luSolved(A, n, B, 1);
  for (let i = 0; i < n; i++) assert.equal(X[(i + 2) % n], B[i]);
});

test('LU: the pivot is the largest entry on or below the diagonal, the smaller row of equal ones; any ranges of columns the same bits', () => {
  // Column 0 holds −3 and 3 at rows 1 and 3: the smaller row is swapped in. The pivots lie after the matrix.
  const A = Float64Array.of(1, 2, 0, 1, -3, 1, 1, 0, 2, 0, 1, 1, 3, 1, 0, 2);
  const work = new Float64Array(luWorkLength(4));
  work.set(A);
  luFactor(work, 4);
  assert.equal(work[16], 1, 'step 0 swaps row 1 in');
  assert.equal(work[0], -3);
  const rng = makeStream(5);
  const n = 40;
  const M = Float64Array.from({ length: n * n }, () => rng.below(5) - 2);
  const B = Float64Array.from({ length: n * 2 }, () => rng.unit());
  const whole = luSolved(M, n, B, 2);
  for (const ranges of [[[0, 13], [13, 14], [14, n]], Array.from({ length: n }, (_, k) => [k, k + 1])]) {
    const cut = luSolved(M, n, B, 2, ranges);
    assert.ok(bytesOf(cut.work).equals(bytesOf(whole.work)) && bytesOf(cut.X).equals(bytesOf(whole.X)), 'the same bits in ranges');
  }
  // The work a range eliminates: Σ (n − k − 1)², added over ranges.
  assert.equal(luWorkOf(n, 0, n), luWorkOf(n, 0, 13) + luWorkOf(n, 13, n));
  assert.equal(luWorkOf(3, 0, 3), 4 + 1 + 0);
});

test('LU: a column with no pivot is counted and left as it is; what is refused', () => {
  const A = Float64Array.of(1, 0, 2, 3, 0, 1, 4, 0, 5);
  const { singular } = luSolved(A, 3, Float64Array.of(1, 1, 1), 1);
  assert.equal(singular, 1);
  assert.throws(() => luFactor(new Float64Array(5), 2), { code: 'lu-work-length' });
  assert.throws(() => luFactor(new Float64Array(6), 2, 1, 3), { code: 'lu-columns' });
  assert.throws(() => luSolve(new Float64Array(6), 2, new Float64Array(3), 2), { code: 'lu-right-hand-length' });
});

test('LU: the gambler\'s ruin, its absorption probabilities i/N and the biased walk\'s closed form', () => {
  // States 0 … N, 0 and N absorbing; a step up with probability p. (I − Q)·B = R over the transient states 1 … N − 1.
  for (const [N, p] of [[10, 0.5], [50, 0.5], [40, 0.6], [25, 0.3]]) {
    const m = N - 1;
    const A = new Float64Array(m * m);
    const R = new Float64Array(m * 2);
    for (let r = 0; r < m; r++) {
      A[r * m + r] = 1;
      if (r + 1 < m) A[r * m + r + 1] -= p;
      else R[r * 2 + 1] += p;
      if (r > 0) A[r * m + r - 1] -= 1 - p;
      else R[r * 2] += 1 - p;
    }
    const { X } = luSolved(A, m, R, 2);
    const ratio = (1 - p) / p;
    for (let i = 1; i < N; i++) {
      const up = p === 0.5 ? i / N : (1 - ratio ** i) / (1 - ratio ** N);
      close(X[(i - 1) * 2 + 1], up, 1e-13, `N ${N}, p ${p}: from ${i} to N`);
      close(X[(i - 1) * 2] + X[(i - 1) * 2 + 1], 1, 1e-13, `N ${N}, p ${p}: from ${i}, absorbed`);
    }
  }
});

test('LU: a decomposition and a solve in their works make nothing', () => {
  const rng = makeStream(9);
  const n = 50;
  const work = new Float64Array(luWorkLength(n));
  for (let i = 0; i < n * n; i++) work[i] = rng.unit() + (i % (n + 1) === 0 ? n : 0);
  const B = Float64Array.from({ length: n * 3 }, () => rng.unit());
  const made = arraysMade(() => 'the decomposition', () => {
    luFactor(work, n, 0, 20);
    luFactor(work, n, 20, n);
    luSolve(work, n, B, 3);
  });
  assert.deepEqual(made, {});
});

/** The `k` leading vectors of the Gram matrix `matrix` (`rows × rows`) by the phases of `gram-krylov.js`, each run unit by unit. */
function gramVectors(matrix, rows, { most = rows, k }) {
  const Types = { f64: Float64Array, u8: Uint8Array, i32: Int32Array };
  const S = gramKrylovShape(most, k, rows);
  const v = Object.fromEntries(Object.entries(gramKrylovBuffers(S)).map(([name, { type, length }]) => [name, new Types[type](length)]));
  for (let i = 0; i < rows; i++) for (let j = i; j < rows; j++) v.gram[packedAt(rows, i) + j - i] = matrix[i * rows + j];
  const plan = gramKrylovPlan(S, rows);
  let step = plan.next();
  while (!step.done) {
    const [name, ...a] = step.value;
    const part = new Float64Array(1);
    for (let u = 0; u < GRAM_KRYLOV_PHASES[name].units(S); u++) GRAM_KRYLOV_PHASES[name].run({ S, v, part, params: {} }, u, a);
    step = plan.next(part);
  }
  return { rank: step.value, k: S.k, vectors: v.loadings };
}

test('Gram matrices: the leading vectors by block Krylov iteration are the whole decomposition\'s, where the basis fills the matrix or its rank too', () => {
  for (const { says, rows, most, cells, k, rank = k } of [
    { says: 'a basis far under the rows', rows: 300, cells: 400, k: 4 },
    { says: 'a basis that fills the matrix', rows: 120, cells: 500, k: 30 },
    { says: 'a basis that fills the rank', rows: 100, most: 160, cells: 40, k: 10 },
    { says: 'fewer rows than the block is wide', rows: 8, most: 34, cells: 30, k: 3 },
    { says: 'a rank under the vectors asked for', rows: 60, cells: 5, k: 9, rank: 5 },
  ]) {
    const stream = makeStream(rows);
    // A few directions stand out, as the clones of a tumor do.
    const loud = Float64Array.from({ length: 6 * rows }, () => stream.unit() - 0.5);
    const X = new Float64Array(cells * rows);
    for (let cell = 0; cell < cells; cell++) {
      const on = Float64Array.from({ length: 6 }, (_, at) => (6 - at) * (stream.unit() - 0.5));
      for (let i = 0; i < rows; i++) {
        let value = 0.3 * (stream.unit() - 0.5);
        for (let at = 0; at < 6; at++) value += on[at] * loud[at * rows + i];
        X[cell * rows + i] = value;
      }
    }
    const G = new Float64Array(rows * rows);
    for (let cell = 0; cell < cells; cell++) for (let i = 0; i < rows; i++) for (let j = 0; j < rows; j++) G[i * rows + j] += X[cell * rows + i] * X[cell * rows + j];
    const { values } = eigenOf(G, rows);
    const made = gramVectors(G, rows, { most, k });
    assert.equal(made.rank, rank, says);
    for (let c = 0; c < rank; c++) {
      const of = j => made.vectors[j * made.k + c];
      let square = 0;
      let off = 0;
      for (let i = 0; i < rows; i++) {
        let sum = 0;
        for (let j = 0; j < rows; j++) sum += G[i * rows + j] * of(j);
        off = Math.max(off, Math.abs(sum - values[c] * of(i)));
        square += of(i) ** 2;
      }
      assert.ok(Math.abs(square - 1) < 1e-12, `${says}: vector ${c} has length ${Math.sqrt(square)}`);
      assert.ok(off < 1e-6 * values[0], `${says}: vector ${c} is ${off} from an eigenvector`);
    }
  }
});

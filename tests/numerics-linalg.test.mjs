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
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { householderQr, householderQrQAt, householderQrRAt, householderQrWorkLength, hypot } from '../assets/js/numerics/linalg/householder-qr.js';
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
  assert.throws(() => householderQr(new Float64Array(12), 4, 3, new Float64Array(householderQrWorkLength(3, 3))), /QR decomposition of 4 rows and 3 columns takes/);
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

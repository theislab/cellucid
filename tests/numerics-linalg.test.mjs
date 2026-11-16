/**
 * The small linear algebra of the numeric library
 * (`assets/js/numerics/linalg/`): the eigenpairs of a symmetric matrix, which
 * a layout's start is made from. Exact small cases, the defining equation
 * `A·v = λ·v` on matrices of the sizes it is used at, and the rules that
 * make its answer one answer: the order of the pairs and the sign of a
 * vector.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { symmetricEigen } from '../assets/js/numerics/linalg/sym-eigen.js';
import { makeStream } from '../assets/js/numerics/rng.js';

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
  const diagonal = symmetricEigen([2, 0, 0, 0, 7, 0, 0, 0, -3], 3);
  assert.deepEqual([...diagonal.values], [7, 2, -3]);
  assert.deepEqual([...diagonal.vectors], [0, 1, 0, 1, 0, 0, 0, 0, 1]);

  const pair = symmetricEigen([2, 1, 1, 2], 2);
  close(pair.values[0], 3, 1e-15, 'the larger value');
  close(pair.values[1], 1, 1e-15, 'the smaller value');
  const h = Math.SQRT1_2;
  [h, h, h, -h].forEach((expected, i) => close(pair.vectors[i], expected, 1e-15, `component ${i}`));

  // The path of three vertices: 4 + √2, 4, 4 − √2.
  const path = symmetricEigen([4, 1, 0, 1, 4, 1, 0, 1, 4], 3);
  [4 + Math.SQRT2, 4, 4 - Math.SQRT2].forEach((expected, k) => close(path.values[k], expected, 4e-15, `value ${k}`));
  // The last vector's largest component is its middle one: it is the one made positive.
  [0.5, h, 0.5, h, 0, -h, -0.5, h, -0.5].forEach((expected, i) => close(path.vectors[i], expected, 4e-15, `component ${i}`));

  assert.deepEqual([...symmetricEigen([5], 1).values], [5]);
  assert.deepEqual([...symmetricEigen([5], 1).vectors], [1]);
  assert.equal(symmetricEigen([], 0).values.length, 0);
  assert.throws(() => symmetricEigen([1, 2, 3], 2), RangeError);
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
    const found = symmetricEigen(matrix, n);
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
  const equal = symmetricEigen([3, 0, 0, 0, 3, 0, 0, 0, 3], 3);
  assert.deepEqual([...equal.values], [3, 3, 3]);
  assert.deepEqual([...equal.vectors], [1, 0, 0, 0, 1, 0, 0, 0, 1], 'equal values keep the order of their columns');

  // Points on one line: u·uᵀ with u = (1, 2, 2), so 9 once and 0 twice.
  const line = symmetricEigen([1, 2, 2, 2, 4, 4, 2, 4, 4], 3);
  close(line.values[0], 9, 1e-14, 'the one value');
  close(line.values[1], 0, 1e-15, 'a zero value');
  close(line.values[2], 0, 1e-15, 'a zero value');
  [1 / 3, 2 / 3, 2 / 3].forEach((expected, i) => close(line.vectors[i], expected, 1e-15, `component ${i}`));
  assert.ok(residuals([1, 2, 2, 2, 4, 4, 2, 4, 4], 3, line).orthonormal <= 1e-15);

  const zeros = symmetricEigen(new Float64Array(16), 4);
  assert.deepEqual([...zeros.values], [0, 0, 0, 0]);
  assert.deepEqual([...zeros.vectors.filter((_, i) => i % 5 === 0)], [1, 1, 1, 1]);
});

test('the sign of a vector: its largest component is positive, the first of equals', () => {
  // (1, −1)/√2 belongs to the larger value: the first of its two equal components decides.
  const { values, vectors } = symmetricEigen([2, -1, -1, 2], 2);
  close(values[0], 3, 1e-15, 'the larger value');
  assert.ok(vectors[0] > 0 && vectors[1] < 0);
  // The largest component by magnitude is negative as found: the vector is turned.
  const turned = symmetricEigen([0, 0, 0, 0, 5, -5, 0, -5, 5], 3);
  close(turned.values[0], 10, 1e-14, 'the value');
  assert.ok(turned.vectors[1] > 0 && turned.vectors[2] < 0);
  // Only the upper triangle is read.
  assert.deepEqual(symmetricEigen([2, 1, 99, 2], 2), symmetricEigen([2, 1, 1, 2], 2));
});

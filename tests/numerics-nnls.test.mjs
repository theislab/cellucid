/**
 * Least squares with no coefficient below 0 (`numerics/linalg/nnls.js`):
 * the exact answer against every set of columns tried one by one, which is
 * the definition where the columns are few.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { nnlsInto, nnlsWorkLength } from '../assets/js/numerics/linalg/nnls.js';
import { makeStream } from '../assets/js/numerics/rng.js';

/** `Aᵀ·A` and `Aᵀ·y` of a matrix of rows. */
function normalOf(rows, y) {
  const n = rows[0].length;
  const G = Float64Array.from({ length: n * n }, (_, at) => rows.reduce((sum, row) => sum + row[Math.floor(at / n)] * row[at % n], 0));
  const b = Float64Array.from({ length: n }, (_, j) => rows.reduce((sum, row, r) => sum + row[j] * y[r], 0));
  return { G, b, n };
}

const errorOf = (rows, y, x) => rows.reduce((sum, row, r) => sum + (row.reduce((s, a, j) => s + a * x[j], 0) - y[r]) ** 2, 0);

/** The least squares of the columns of `set` alone, by elimination; null where they are no independent set. */
function solveOf(G, b, n, set) {
  const m = set.length;
  const M = set.map(i => [...set.map(j => G[i * n + j]), b[i]]);
  for (let c = 0; c < m; c++) {
    let pivot = c;
    for (let r = c; r < m; r++) if (Math.abs(M[r][c]) > Math.abs(M[pivot][c])) pivot = r;
    if (Math.abs(M[pivot][c]) < 1e-9) return null;
    [M[c], M[pivot]] = [M[pivot], M[c]];
    for (let r = 0; r < m; r++) if (r !== c) for (let k = m; k >= c; k--) M[r][k] -= (M[r][c] / M[c][c]) * M[c][k];
  }
  const x = new Array(n).fill(0);
  set.forEach((j, c) => { x[j] = M[c][m] / M[c][c]; });
  return x;
}

/** The least error over every set of columns whose own answer has none below 0. */
function leastByTrying(rows, y, { G, b, n }) {
  let least = errorOf(rows, y, new Array(n).fill(0));
  for (let mask = 1; mask < 1 << n; mask++) {
    const x = solveOf(G, b, n, Array.from({ length: n }, (_, j) => j).filter(j => (mask >> j) & 1));
    if (x !== null && x.every(value => value >= 0)) least = Math.min(least, errorOf(rows, y, x));
  }
  return least;
}

function solve({ G, b, n }) {
  const x = new Float64Array(n).fill(NaN);
  nnlsInto(G, 0, n, b, 0, x, 0, new Float64Array(nnlsWorkLength(n)).fill(NaN));
  return [...x];
}

test('the answer is the least of every set of columns, whatever the slopes and however alike the columns', () => {
  const rng = makeStream(4);
  let clipped = 0;
  for (let trial = 0; trial < 400; trial++) {
    const n = 1 + (trial % 6);
    // Columns that share a part: the case where a coefficient enters and later leaves.
    const shared = Array.from({ length: 9 }, () => rng.unit());
    const rows = Array.from({ length: 9 }, (_, r) => Array.from({ length: n }, () => (trial % 3) * shared[r] + rng.unit() - 0.2));
    const y = Array.from({ length: 9 }, () => 3 * rng.unit() - 1);
    const normal = normalOf(rows, y);
    const x = solve(normal);
    assert.ok(x.every(value => value >= 0), String(x));
    if (x.some(value => value === 0)) clipped++;
    const least = leastByTrying(rows, y, normal);
    assert.ok(errorOf(rows, y, x) <= least * (1 + 1e-9) + 1e-12, `trial ${trial}: ${errorOf(rows, y, x)} against ${least}`);
  }
  assert.ok(clipped > 100, 'most trials hold a coefficient at 0');
});

test('a column twice, a column of nothing and a target of nothing have an answer', () => {
  const rows = [[1, 1, 0], [2, 2, 0], [0, 0, 0]];
  const twice = solve(normalOf(rows, [1, 2, 5]));
  assert.ok(Math.abs(twice[0] + twice[1] - 1) < 1e-12);
  assert.equal(twice[2], 0);
  assert.deepEqual(solve(normalOf(rows, [0, 0, 0])), [0, 0, 0]);
  assert.deepEqual(solve(normalOf(rows, [-1, -2, 0])), [0, 0, 0]);
});

/**
 * k-means (`assets/js/numerics/programs/kmeans.js`) against its definition:
 * the groups it answers are those of the centers it answers, its best start
 * is the best of the starts alone, and groups that are far apart are found.
 * The parts and the scope are in the program's module overview; its bytes on
 * any number of workers are held by `numerics-programs`. scikit-learn's
 * answer is held by `compute-validation-niches`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { runInline } from '../assets/js/numerics/engine/inline.js';
import { KMEANS, exampleShares } from '../assets/js/numerics/programs/kmeans.js';
import { makeStream } from '../assets/js/numerics/rng.js';

const run = (points, params) => runInline(KMEANS, { params: { starts: 1, rounds: 300, seed: 0, ...params }, inputs: { points }, guard: true });

/** The squared distance of row `i` of `points` from group `k` of `means`. */
function distance(points, means, d, i, k) {
  let sum = 0;
  for (let j = 0; j < d; j++) sum += (points[i * d + j] - means[k * d + j]) ** 2;
  return sum;
}

test('each row is in the group of the nearest mean, each mean is that of its rows, and the largest group is 0', () => {
  const d = 5;
  const points = exampleShares(makeStream(2, 0), { n: 3000, d, of: 12, groups: 6 });
  const { outputs: { labels, means, sizes }, summary } = run(points, { d, clusters: 8, starts: 4 });
  assert.equal(summary.clusters, 8);
  assert.equal(summary.settled, 1);
  const rows = new Float64Array(8);
  const sums = new Float64Array(8 * d);
  let inertia = 0;
  let placed = 0;
  for (let i = 0; i < 3000; i++) {
    if (Number.isNaN(points[i * d])) {
      assert.equal(labels[i], -1, 'a row that is not finite is in no group');
      continue;
    }
    placed++;
    rows[labels[i]]++;
    for (let j = 0; j < d; j++) sums[labels[i] * d + j] += points[i * d + j];
    inertia += distance(points, means, d, i, labels[i]);
  }
  assert.equal(summary.placed, placed);
  assert.deepEqual([...sizes], [...rows]);
  assert.deepEqual([...sizes], [...sizes].sort((a, b) => b - a));
  for (let at = 0; at < means.length; at++) assert.ok(Math.abs(means[at] - sums[at] / rows[Math.floor(at / d)]) < 1e-12);
  // The means are of the rows' last groups, which their nearest means are but for a row on the border the last move passed.
  assert.ok(Math.abs(summary.inertia - inertia) < 1e-3 * inertia);
  let elsewhere = 0;
  for (let i = 0; i < 3000; i++) {
    if (labels[i] < 0) continue;
    const own = distance(points, means, d, i, labels[i]);
    for (let k = 0; k < 8; k++) if (distance(points, means, d, i, k) < own - 1e-12) elsewhere++;
  }
  assert.ok(elsewhere < 30, `${elsewhere} rows lie nearer to another mean`);
  assert.ok(summary.inertia < summary.spread);
});

test('round after round the rows are where every distance puts them, none of them left out', () => {
  const d = 7;
  const clusters = 9;
  const n = 1600;
  const points = exampleShares(makeStream(11, 0), { n, d, of: 14, groups: 5 });
  let compared = 0;
  for (let seed = 0; seed < 4; seed++) {
    // The rows after round `rounds` lie with their nearest of the means the round before left.
    let before = run(points, { d, clusters, rounds: 1, seed });
    for (let rounds = 2; before.summary.settled === 0; rounds++) {
      const after = run(points, { d, clusters, rounds, seed });
      // The groups are numbered by size at each answer: a group of the one is the group of the other its first row is in.
      const same = new Map();
      for (let i = 0; i < n; i++) {
        if (Number.isNaN(points[i * d])) continue;
        let nearest = 0;
        let least = distance(points, before.outputs.means, d, i, 0);
        for (let k = 1; k < clusters; k++) {
          const other = distance(points, before.outputs.means, d, i, k);
          if (other < least) [nearest, least] = [k, other];
        }
        if (!same.has(nearest)) same.set(nearest, after.outputs.labels[i]);
        assert.equal(after.outputs.labels[i], same.get(nearest), `row ${i} after round ${rounds}, seed ${seed}`);
      }
      before = after;
      compared++;
    }
  }
  assert.ok(compared > 20, `${compared} rounds say little`);
});

test('of several starts the best is answered, and one start more never makes it worse', () => {
  const d = 6;
  const points = exampleShares(makeStream(5, 0), { n: 1500, d, of: 9, groups: 6 });
  let before = Infinity;
  for (const starts of [1, 2, 4, 8]) {
    const { inertia, best } = run(points, { d, clusters: 7, starts }).summary;
    assert.ok(inertia <= before, `${starts} starts`);
    assert.ok(best < starts);
    before = inertia;
  }
});

test('groups far apart are found whole, whatever the seed', () => {
  const rng = makeStream(7, 0);
  const points = Float32Array.from({ length: 2 * 900 }, (_, at) => (at % 2 === 0 ? 100 * (Math.floor(at / 2) % 9) : 0) + rng.unit());
  for (let seed = 0; seed < 6; seed++) {
    const { labels } = run(points, { d: 2, clusters: 9, starts: 3, seed }).outputs;
    for (let i = 9; i < 900; i++) assert.equal(labels[i], labels[i % 9]);
    assert.equal(new Set(labels.subarray(0, 9)).size, 9);
  }
});

test('rows of fewer distinct values than groups asked for are as many groups as values, with nothing left over', () => {
  const points = Float32Array.from({ length: 300 }, (_, at) => at % 3);
  const { outputs: { labels, sizes }, summary } = run(points, { d: 1, clusters: 10, starts: 2 });
  assert.deepEqual([summary.clusters, summary.inertia, summary.settled], [3, 0, 1]);
  assert.deepEqual([...sizes], [100, 100, 100, 0, 0, 0, 0, 0, 0, 0]);
  for (let i = 3; i < 300; i++) assert.equal(labels[i], labels[i % 3]);
});

test('no finite row is refused, with how many there are', () => {
  assert.throws(() => run(new Float32Array(8).fill(NaN), { d: 2, clusters: 2 }), error => error.code === 'no-finite-row' && error.facts.rows === 4);
});

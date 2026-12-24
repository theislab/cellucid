/**
 * Doublets' arithmetic (`numerics/programs/scrublet-scores.js`,
 * `numerics/threshold-minimum.js`), held to what it stands for:
 *
 * - the simulation in PCA space equals Scrublet's simulation in the counts
 *   carried through the same normalisation, scaling and projection, under
 *   every setting of `mean_center` and `normalize_variance`, totals of 0
 *   included (to float64 rounding);
 * - the score is scanpy's arithmetic bit for bit, and the threshold
 *   scikit-image's `threshold_minimum` bit for bit, on planted arrays and on
 *   the simulated scores of scanpy's own runs on PBMC 10k
 *   (`scripts/generate-scrublet-reference.py`);
 * - the pairs are drawn as scanpy's `sample_comb` draws them: no pair twice,
 *   every pair of a sample whose pairs fill its grid, as likely each;
 * - a whole run equals the same steps done by brute force: each point's
 *   list by comparing every pair of points with the kernel's distance
 *   arithmetic, its score, the threshold and the calls;
 * - handed over, a gang's members share each sample's points and queries
 *   evenly, a smaller sample's too (its calls have the largest sample's
 *   units).
 *
 * The program's bytes on gangs, transports and engines are
 * `tests/numerics-programs.test.mjs`' and the determinism specs', from its
 * examples.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { runInline } from '../assets/js/numerics/engine/inline.js';
import { unitRunsOf } from '../assets/js/numerics/engine/share.js';
import { shapeOf } from '../assets/js/numerics/program.js';
import { exampleLatent } from '../assets/js/numerics/programs/neighbor-exact.js';
import {
  SCRUBLET_FACTS, SCRUBLET_SCORES, adjustedOf, doubletScore, drawPairsInto, neighborsOf, scrubletSampleSizes,
  simulatedOf, simulatedPoint,
} from '../assets/js/numerics/programs/scrublet-scores.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { roundHalfEven } from '../assets/js/numerics/scores/controls.js';
import { THRESHOLD_WORK_LENGTH, thresholdMinimum } from '../assets/js/numerics/threshold-minimum.js';

const REFERENCE = JSON.parse(readFileSync(new URL('./fixtures/compute/scrublet-reference.json', import.meta.url), 'utf8'));
const binary = new WebAssembly.Module(readFileSync(new URL('../assets/wasm/numerics.wasm', import.meta.url)));
const { fround } = Math;

/** An array of a fixture's distinct values, each as many times as it occurs, in a shuffled order. */
function expanded({ values, counts }, seed) {
  const out = new Float64Array(counts.reduce((sum, count) => sum + count, 0));
  let at = 0;
  values.forEach((value, i) => out.fill(value, at, (at += counts[i])));
  const rng = makeStream(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.below(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const thresholdOf = (values, from = 0, to = values.length) => thresholdMinimum(values, from, to, new Float64Array(THRESHOLD_WORK_LENGTH));
const same = (got, want) => (want === null ? Number.isNaN(got) : Object.is(got, want));

test('the threshold is scikit-image threshold_minimum, bit for bit, on planted arrays', () => {
  assert.ok(REFERENCE.thresholds.length >= 10);
  for (const [i, planted] of REFERENCE.thresholds.entries()) {
    const values = expanded(planted, i);
    const got = thresholdOf(values);
    assert.ok(same(got, planted.threshold), `${planted.name}: ${got} against scikit-image's ${planted.threshold}`);
  }
  // Both answers occur among the planted arrays, so neither path goes untested.
  assert.ok(REFERENCE.thresholds.some(planted => planted.threshold === null));
  assert.ok(REFERENCE.thresholds.some(planted => planted.threshold !== null));
});

test("the threshold is scanpy's on its own simulated doublets' scores of PBMC 10k, one sample and three", () => {
  let found = 0;
  for (const run of REFERENCE.real) {
    for (const [i, sample] of run.samples.entries()) {
      const got = thresholdOf(expanded(sample, i));
      assert.ok(same(got, sample.threshold), `${run.name}, sample ${sample.sample}: ${got} against ${sample.threshold}`);
      if (sample.threshold !== null) found++;
    }
  }
  assert.ok(found >= 3);
});

test('the threshold reads only the finite values of its range, and of none finds none', () => {
  const planted = REFERENCE.thresholds.find(each => each.threshold !== null);
  const values = expanded(planted, 0);
  const padded = new Float64Array(values.length + 7).fill(NaN);
  padded.set(values, 3);
  padded[values.length + 4] = Infinity;
  padded[1] = -Infinity;
  assert.equal(thresholdOf(padded, 3, 3 + values.length), planted.threshold);
  // Values outside the range are not read; values not finite inside it are left out.
  assert.equal(thresholdOf(padded, 0, padded.length), planted.threshold);
  assert.ok(Number.isNaN(thresholdOf(new Float64Array([NaN, Infinity]))));
  assert.ok(Number.isNaN(thresholdOf(new Float64Array(0))));
});

test("the score is scanpy's arithmetic, bit for bit", () => {
  for (const [nd, n, rho, r, score] of REFERENCE.scores) assert.equal(doubletScore(nd, n, rho, r), score, `nd ${nd} of ${n}, ρ ${rho}, r ${r}`);
});

test("each sample's sizes are scanpy's: doublets, k and the adjusted k, rounding half to even", () => {
  assert.deepEqual([0.5, 1.5, 2.5, -0.5, -1.5, 2.4999, 2.5001].map(roundHalfEven), [0, 2, 2, 0, -2, 2, 3]);
  // round(0.5 · √n): √9 = 3 gives 1.5 → 2; √25 = 5 gives 2.5 → 2; n = 62,569 gives 125.07 → 125.
  assert.deepEqual([9, 25, 62569].map(cells => neighborsOf(cells, null)), [2, 2, 125]);
  assert.equal(neighborsOf(62569, 30), 30);
  assert.equal(simulatedOf(7, 1.5), 10);
  // Suo's largest sample: k 125, 125,138 doublets, k_adj = round(125 · (1 + 125138 / 62569)) = 375.
  assert.equal(adjustedOf(62569, 2, null), 375);
  // A list never holds more than the sample's points.
  assert.equal(adjustedOf(4, 2, 50), 12);
  assert.deepEqual(scrubletSampleSizes({ groups: [{ cells: 0, components: 3 }, { cells: 300, components: 9 }], ratio: 1.5, nNeighbors: null }), [
    { cells: 0, components: 3, simulated: 0, points: 0, k: 0, kAdj: 0 },
    { cells: 300, components: 9, simulated: 450, points: 750, k: 9, kAdj: 22 },
  ]);
});

/**
 * Scrublet's pipeline from the counts of the selected genes to PCA
 * coordinates, in float64: each row normalised to `scale` over its total
 * (a row of total 0 stays 0, as `normalize_total` leaves it), centred by the
 * cells' means and/or scaled by their standard deviations (ddof 1), then
 * centred again by the cells' means where `meanCenter` (scikit-learn's PCA;
 * TruncatedSVD does not) and projected on `V`. The cells fix the means and
 * deviations; a doublet goes through the same map.
 */
function pipelineOf(cellsCounts, genes, V, components, { meanCenter, normalizeVariance }) {
  const scale = 1e6;
  const normalised = row => {
    const total = row.reduce((sum, x) => sum + x, 0);
    return Float64Array.from(row, x => (total === 0 ? 0 : (scale * x) / total));
  };
  const Y = cellsCounts.map(normalised);
  const mean = new Float64Array(genes);
  for (const y of Y) for (let g = 0; g < genes; g++) mean[g] += y[g] / Y.length;
  const sd = new Float64Array(genes);
  for (const y of Y) for (let g = 0; g < genes; g++) sd[g] += (y[g] - mean[g]) ** 2 / (Y.length - 1);
  for (let g = 0; g < genes; g++) sd[g] = Math.sqrt(sd[g]) || 1;
  const zOf = y => Float64Array.from(y, (value, g) => (meanCenter ? value - mean[g] : value) / (normalizeVariance ? sd[g] : 1));
  const Z = Y.map(zOf);
  const zMean = new Float64Array(genes);
  if (meanCenter) for (const z of Z) for (let g = 0; g < genes; g++) zMean[g] += z[g] / Z.length;
  const project = z => {
    const p = new Float64Array(components);
    for (let t = 0; t < components; t++) for (let g = 0; g < genes; g++) p[t] += (z[g] - zMean[g]) * V[g * components + t];
    return p;
  };
  return { cells: Z.map(project), of: counts => project(zOf(normalised(counts))) };
}

test("the simulation in PCA space is Scrublet's in the counts, then projected, under every setting, totals of 0 included", () => {
  const rng = makeStream(5);
  const genes = 40;
  const components = 6;
  const cellsCounts = Array.from({ length: 70 }, (_, cell) => Float64Array.from({ length: genes }, (__, g) => (cell % 23 === 0 ? 0 : rng.below(4) === 0 ? rng.below(30 + 5 * (g % 7)) : 0)));
  const V = Float64Array.from({ length: genes * components }, () => rng.unit() - 0.5);
  const pairs = [[0, 23], [0, 1], [1, 0], [2, 2], [5, 46], [17, 64], [3, 9], [69, 68]];
  for (const meanCenter of [true, false]) {
    for (const normalizeVariance of [true, false]) {
      const { cells, of } = pipelineOf(cellsCounts, genes, V, components, { meanCenter, normalizeVariance });
      let largest = 0;
      let worst = 0;
      for (const [a, b] of pairs) {
        const want = of(Float64Array.from(cellsCounts[a], (x, g) => x + cellsCounts[b][g]));
        const ta = cellsCounts[a].reduce((sum, x) => sum + x, 0);
        const tb = cellsCounts[b].reduce((sum, x) => sum + x, 0);
        for (let t = 0; t < components; t++) {
          largest = Math.max(largest, Math.abs(want[t]));
          worst = Math.max(worst, Math.abs(simulatedPoint(cells[a][t], ta, cells[b][t], tb) - want[t]));
        }
      }
      assert.ok(worst <= 1e-12 * largest, `mean_center ${meanCenter}, normalize_variance ${normalizeVariance}: ${worst} on a scale of ${largest}`);
    }
  }
});

test('the pairs: no pair twice, ascending, inside the grid, every pair where they fill it, and as likely each', () => {
  const draw = (seed, sample, cells, pairs) => {
    let slots = 1;
    while (slots < 2 * pairs) slots *= 2;
    const keys = new Float64Array(pairs);
    drawPairsInto(keys, new Float64Array(slots), slots, seed, sample, cells, pairs);
    return keys;
  };
  for (const [cells, pairs] of [[2, 4], [3, 6], [50, 100], [200, 400], [100_000, 300]]) {
    const keys = draw(0, 1, cells, pairs);
    for (let t = 0; t < pairs; t++) {
      assert.ok(Number.isSafeInteger(keys[t]) && keys[t] >= 0 && keys[t] < cells * cells);
      if (t > 0) assert.ok(keys[t] > keys[t - 1], `${cells} cells: pair ${t} not after the one before`);
    }
    assert.deepEqual(draw(0, 1, cells, pairs), keys, 'the same draws');
    // Where the pairs do not fill the grid, another sample's draws are other pairs.
    if (pairs < cells * cells) assert.notDeepEqual(draw(0, 2, cells, pairs), keys, "another sample's draws");
  }
  assert.deepEqual([...draw(9, 0, 2, 4)], [0, 1, 2, 3]);
  // Over many seeds, each of 3 × 3 pairs is drawn 6 times in 9 as often as any other.
  const drawn = new Float64Array(9);
  const seeds = 6000;
  for (let seed = 0; seed < seeds; seed++) for (const key of draw(seed, 0, 3, 6)) drawn[key]++;
  for (const count of drawn) assert.ok(Math.abs(count / seeds - 6 / 9) < 0.03, `${count} of ${seeds}`);
});

/** The squared distance of points `i` and `j` as `exact_rows` sums it: four float32 lanes, then the tail. */
function squaredDistance(points, d, i, j) {
  const lanes = [0, 0, 0, 0];
  let t = 0;
  for (; t + 4 <= d; t += 4) {
    for (let lane = 0; lane < 4; lane++) {
      const difference = fround(points[i * d + t + lane] - points[j * d + t + lane]);
      lanes[lane] = fround(lanes[lane] + fround(difference * difference));
    }
  }
  let sum = fround(fround(fround(lanes[0] + lanes[1]) + lanes[2]) + lanes[3]);
  for (; t < d; t++) {
    const difference = fround(points[i * d + t] - points[j * d + t]);
    sum = fround(sum + fround(difference * difference));
  }
  return sum;
}

/** The run done by brute force from its definition, sample by sample, scored as scanpy writes it. */
function bruteForce(params, { scores, totals, groupOf }) {
  const n = totals.length;
  const doublet = new Float64Array(n).fill(NaN);
  const thresholds = [];
  const simulated = [];
  const sizes = scrubletSampleSizes(params);
  sizes.forEach(({ cells, components, simulated: m, kAdj }, g) => {
    if (cells === 0) {
      thresholds.push(NaN);
      return;
    }
    const rows = [];
    for (let row = 0; row < n; row++) if (groupOf[row] === g) rows.push(row);
    let slots = 1;
    while (slots < 2 * m) slots *= 2;
    const keys = new Float64Array(m);
    drawPairsInto(keys, new Float64Array(slots), slots, params.seed, g, cells, m);
    const N = cells + m;
    const points = new Float32Array(N * components);
    const finite = new Uint8Array(N).fill(1);
    for (let p = 0; p < N; p++) {
      for (let t = 0; t < components; t++) {
        let value;
        if (p < cells) {
          value = scores[rows[p] * params.d + t];
        } else {
          const a = rows[Math.floor(keys[p - cells] / cells)];
          const b = rows[keys[p - cells] % cells];
          const total = totals[a] + totals[b];
          value = fround(total === 0 ? (scores[a * params.d + t] + scores[b * params.d + t]) / 2 : (totals[a] * scores[a * params.d + t] + totals[b] * scores[b * params.d + t]) / total);
        }
        points[p * components + t] = value;
        if (!Number.isFinite(value)) finite[p] = 0;
      }
    }
    const score = new Float64Array(N).fill(NaN);
    const rho = params.expectedRate;
    const r = m / cells;
    for (let p = 0; p < N; p++) {
      if (!finite[p]) continue;
      const others = [];
      for (let j = 0; j < N; j++) if (j !== p && finite[j]) others.push([squaredDistance(points, components, p, j), j]);
      others.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
      let nd = p >= cells ? 1 : 0;
      for (const [, j] of others.slice(0, kAdj - 1)) if (j >= cells) nd++;
      // scanpy's lines, written out apart from the program's `doubletScore`.
      const q = (nd + 1) / (kAdj + 2);
      score[p] = (q * rho) / r / (1 - rho - q * (1 - rho - rho / r));
    }
    rows.forEach((row, p) => {
      doublet[row] = score[p];
    });
    const sims = score.slice(cells);
    simulated.push(...sims);
    thresholds.push(params.threshold ?? thresholdOf(sims));
  });
  return { doublet, thresholds, simulated: Float64Array.from(simulated) };
}

test('a run equals its steps done by brute force: lists, scores, thresholds and calls, in every example', () => {
  for (const example of SCRUBLET_SCORES.examples) {
    const inputs = example.inputs(makeStream(1));
    const { outputs, summary } = runInline(SCRUBLET_SCORES, { params: example.params, inputs, kernels: binary, guard: true });
    const want = bruteForce(example.params, inputs);
    assert.deepEqual(outputs.doubletScore, want.doublet, example.name);
    assert.deepEqual(outputs.simulatedScores, want.simulated, example.name);
    assert.deepEqual([...outputs.threshold], want.thresholds, example.name);
    let called = 0;
    for (let row = 0; row < inputs.totals.length; row++) {
      const threshold = want.thresholds[inputs.groupOf[row]] ?? NaN;
      const known = Number.isFinite(want.doublet[row]) && Number.isFinite(threshold);
      assert.equal(outputs.predictedMask[row], known ? 0 : 1);
      assert.equal(outputs.predicted[row], known && want.doublet[row] > threshold ? 1 : 0);
      called += outputs.predicted[row];
    }
    assert.equal(summary.called, called);
    const facts = SCRUBLET_FACTS.length;
    scrubletSampleSizes(example.params).forEach((size, g) => {
      assert.deepEqual([...outputs.facts.subarray(g * facts, g * facts + 5)], [size.cells, size.simulated, size.k, size.kAdj, size.components], example.name);
    });
  }
});

test("a run refuses groups whose cells are not groupOf's, and a sample whose doublets cannot be drawn", () => {
  const example = SCRUBLET_SCORES.examples[0];
  const inputs = example.inputs(makeStream(1));
  const wrong = { ...example.params, groups: example.params.groups.map((group, g) => (g === 1 ? { ...group, cells: group.cells + 1 } : group)) };
  assert.throws(() => runInline(SCRUBLET_SCORES, { params: wrong, inputs, kernels: binary }), { code: 'scrublet-scores-groups-differ' });
  const one = { d: 2, groups: [{ cells: 1, components: 2 }], ratio: 2, nNeighbors: null, expectedRate: 0.05, seed: 0, threshold: null };
  assert.throws(() => runInline(SCRUBLET_SCORES, { params: one, inputs: { scores: new Float32Array(2), totals: new Float64Array(1), groupOf: new Int32Array(1) }, kernels: binary }), { code: 'scrublet-scores-sample-simulated' });
});

test("handed over, a gang's members share each sample's points and queries evenly, a smaller sample's too", () => {
  const cells = [6000, 1500, 400];
  const params = { d: 4, groups: cells.map(count => ({ cells: count, components: 4 })), ratio: 2, nNeighbors: null, expectedRate: 0.05, seed: 0, threshold: null };
  const n = cells.reduce((sum, count) => sum + count, 0);
  const S = shapeOf(SCRUBLET_SCORES, params, { scores: n * 4, totals: n, groupOf: n });
  // The plan's calls, each answered with zeros: no phase's arguments follow its answers but for a refusal.
  const calls = [];
  const plan = SCRUBLET_SCORES.plan(S, params);
  for (let step = plan.next(); !step.done; step = plan.next([0, 0])) calls.push(step.value);
  // A unit's rows, as it says it writes them: the points it makes (whether each is finite), the queries it scores.
  const rowBuffers = { points: ['finite'], search: ['cellScore', 'simScore'] };
  const rowsOf = (name, a, u) => {
    let rows = 0;
    SCRUBLET_SCORES.phases[name].writes(S, a, u, {}, { write: (buffer, from, to) => { if (rowBuffers[name].includes(buffer)) rows += to - from; } });
    return rows;
  };
  const sampleRows = { points: a => a[2] + a[4], search: a => a[1] };
  const members = 6;
  for (const name of Object.keys(rowBuffers)) {
    const called = calls.filter(call => call[0] === name).map(call => call.slice(1));
    assert.equal(called.length, cells.length, name);
    for (const a of called) {
      const bounds = unitRunsOf(SCRUBLET_SCORES, name, S, a, {}, members);
      let unitMost = 0;
      const held = Array.from({ length: members }, (_, m) => {
        let sum = 0;
        for (let u = bounds[m]; u < bounds[m + 1]; u++) {
          const rows = rowsOf(name, a, u);
          sum += rows;
          unitMost = Math.max(unitMost, rows);
        }
        return sum;
      });
      assert.equal(held.reduce((sum, count) => sum + count, 0), sampleRows[name](a), `${name}, sample ${a[0]}`);
      assert.ok(Math.max(...held) - Math.min(...held) <= unitMost, `${name}, sample ${a[0]}: ${held.join(', ')} rows a member, ${unitMost} a unit at most`);
    }
  }
});

test('a sample of points spread over a whole grid and a cluster of planted doublets: the doublets score above the threshold', () => {
  // Cells around three centres, and 40 cells each halfway between two of them (a doublet's place in PCA space).
  const rng = makeStream(11);
  const d = 8;
  const singles = exampleLatent(rng, 900, d);
  const n = 940;
  const scores = new Float32Array(n * d);
  scores.set(singles);
  for (let p = 900; p < n; p++) {
    const a = rng.below(900);
    let b = rng.below(900);
    while (Math.abs(singles[a * d] - singles[b * d]) < 3) b = rng.below(900);
    for (let t = 0; t < d; t++) scores[p * d + t] = (singles[a * d + t] + singles[b * d + t]) / 2;
  }
  const params = { d, groups: [{ cells: n, components: d }], ratio: 2, nNeighbors: null, expectedRate: 0.05, seed: 0, threshold: null };
  const { outputs } = runInline(SCRUBLET_SCORES, { params, inputs: { scores, totals: new Float64Array(n).fill(1000), groupOf: new Int32Array(n) }, kernels: binary });
  let plantedAbove = 0;
  for (let p = 900; p < n; p++) plantedAbove += outputs.doubletScore[p] > outputs.doubletScore.slice(0, 900).sort()[855] ? 1 : 0;
  assert.ok(plantedAbove >= 30, `${plantedAbove} of 40 planted doublets in the top 5% of the singles' scores`);
});

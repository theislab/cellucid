/**
 * Pairs in Composition (`stats/composition-tests.js`), and the signed-rank
 * test of their proportions held to SciPy 1.16.3's `scipy.stats.wilcoxon`
 * (exact; and the normal approximation with `correction=True`, R
 * `wilcox.test(paired = TRUE)`'s). The linear model of pairs:
 * `analysis-composition-model.test.mjs`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { samplesInSeveral, testComposition, TOO_FEW_PAIRS } from '../assets/js/app/analysis/stats/composition-tests.js';
import { wilcoxonSignedRank } from '../assets/js/app/analysis/stats/group-tests.js';

const close = (actual, expected, tolerance, what) => {
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${what}: ${actual} is not ${expected}`);
};

// Three cell types × four samples in two conditions: unit 2s + c.
const COMPOSITION = [[30, 12, 25, 8, 40, 15, 22, 9], [10, 20, 12, 25, 8, 30, 9, 28], [5, 6, 4, 9, 6, 7, 3, 8]];
const SCIPY_RANKS = [[10, 0.125], [0, 0.125], [0, 0.125]];

test('a paired composition test takes each sample\'s two conditions: the signed ranks of proportions, or the sample as a term of the model', () => {
  const counts = Uint32Array.from(COMPOSITION.flat());
  const input = {
    counts, typeCount: 3, unitCount: 8, conditionOfUnit: Int32Array.of(0, 1, 0, 1, 0, 1, 0, 1), conditionCount: 2, samples: true,
    unitSample: Int32Array.of(0, 0, 1, 1, 2, 2, 3, 3), correction: 'bh',
  };
  const ranks = testComposition({ ...input, paired: true, method: 'rank' });
  assert.deepEqual([ranks.pairs, ranks.test], [4, 'Wilcoxon signed-rank (paired)']);
  SCIPY_RANKS.forEach(([statistic, pValue], type) => {
    // SciPy was given the first condition, then the second; the statistic is of the second against the first, as
    // the log2 ratio is (the ranks of the four pairs add up to 10).
    close(ranks.statistic[type], 10 - statistic, 1e-9, `statistic of type ${type}`);
    close(ranks.pValue[type], pValue, 1e-9, `p of type ${type}`);
  });
  for (const method of ['logit', 'clr']) {
    const result = testComposition({ ...input, paired: true, method });
    assert.deepEqual([result.pairs, result.test], [4, 'Moderated t-test (paired)']);
    for (let type = 0; type < 3; type++) assert.equal(Math.sign(result.statistic[type]), Math.sign(result.log2Ratio[type]), `${method}: one direction`);
    const unpaired = testComposition({ ...input, method });
    assert.deepEqual([unpaired.pairs, unpaired.test], [null, 'Moderated t-test']);
  }
  assert.throws(() => testComposition({ ...input, samples: false, paired: true, method: 'logit' }), { code: 'composition-paired-samples' });
  // Of more than two conditions the model has as many, a sample in one of them left out; signed ranks are of two.
  const [conditionOfUnit, unitSample] = [Int32Array.of(0, 1, 2, 0, 1, 2, 0, 1), Int32Array.of(0, 0, 0, 1, 1, 1, 2, 3)];
  assert.equal(samplesInSeveral(unitSample), 2);
  const several = { ...input, conditionOfUnit, unitSample, conditionCount: 3, paired: true };
  const kept = testComposition({ ...several, method: 'logit' });
  assert.deepEqual([kept.pairs, [...kept.pairsTested], [...kept.unitsPerCondition], new Set(kept.typeTest)], [2, [2, 2, 2], [2, 2, 2], new Set([TOO_FEW_PAIRS])]);
  assert.throws(() => testComposition({ ...several, method: 'rank' }), { code: 'composition-paired-samples' });
});

test('the signed-rank test is R 4.6 wilcox.test(paired = TRUE): exact below 50 pairs, ties and zero differences too, else normal with corrections', () => {
  // scipy.stats.wilcoxon(method='exact') on 12 pairs: min(W+, W-) = 25, here W+ (R's V), p 0.30126953125.
  const u = [2.0409191213851825, -2.5556650313141818, 0.41809884672577885, -0.5677696061279298, -0.45264929211044586, -0.2155971630897659,
    -2.019986129147251, -0.23193237764418947, -0.8652130762749417, 3.3229995166448827, 0.22578661322792176, -0.3526307943415954];
  const v = [0.11871258184864963, -0.26804634610895006, -0.6551505512051213, 0.009199022765345288, 0.8819453885067858, 0.16144639342663333,
    1.3577587029597642, 0.20019787093342004, 0.4242595650766646, 1.9458208512128121, 0.9451055226876446, -0.10522873561401802];
  const exact = wilcoxonSignedRank(u, v);
  assert.equal(exact.exact, true);
  assert.equal(exact.statistic, 25);
  close(exact.pValue, 0.30126953125, 1e-12, 'exact p');
  // Tied sizes, then zero differences as well, each R 4.6.2's V and p.
  assert.deepEqual(wilcoxonSignedRank([1, 2, 3, 4, 5, 6], [0.5, 2.5, 1, 1, 2, 9]), { statistic: 14.5, pValue: 0.53125, effectSize: 29 / 21 - 1, n: 6, exact: true });
  assert.deepEqual(wilcoxonSignedRank([3, 1, 4, 1, 5, 9, 2], [3, 2, 2, 0, 3, 5, 1]), { statistic: 24, pValue: 0.125, effectSize: 48 / 27 - 1, n: 6, exact: true });
  // The least five pairs can say, whether or not two of them tie.
  for (const second of [2, 1]) assert.equal(wilcoxonSignedRank([1, second, 3, 4, 5], [0, 0, 0, 0, 0]).pValue, 0.0625);
  // From 50 pairs on the normal, over the nonzero differences.
  const many = Array.from({ length: 55 }, (_, i) => i + 1);
  const normal = wilcoxonSignedRank(many.map(i => i % 7), many.map(i => i % 5));
  assert.deepEqual([normal.statistic, normal.exact], [794, false]);
  close(normal.pValue, 0.0053982205554095053, 1e-12, 'normal p with ties');
  assert.deepEqual(wilcoxonSignedRank([1, 2], [1, 2]), { statistic: NaN, pValue: NaN, effectSize: NaN, n: 0, exact: false });
});

test('paired, the mean proportions and their ratio are over the pairs the test reads, never a sample in one condition', () => {
  // Units: three donors in both conditions (0, 1), and donor 3 in condition 0 only, with 2 cells all of type 0.
  // Type 0 is more frequent in condition 1 in every pair; donor 3's unpaired unit (100% type 0) would flip
  // the mean of condition 0 above condition 1.
  const unitSample = Int32Array.from([0, 0, 1, 1, 2, 2, 3]);
  const conditionOfUnit = Int32Array.from([0, 1, 0, 1, 0, 1, 0]);
  const typeCount = 2;
  const unitCount = 7;
  // counts[type * unitCount + unit]
  const counts = Uint32Array.from([
    5, 20, 6, 22, 4, 18, 2,
    95, 80, 94, 78, 96, 82, 0,
  ]);
  const paired = testComposition({ counts, typeCount, unitCount, conditionOfUnit, conditionCount: 2, samples: true, unitSample, paired: true, method: 'logit', correction: 'bh' });
  const mean = (type, condition) => paired.meanProportion[type * 2 + condition];
  assert.ok(Math.abs(mean(0, 0) - (0.05 + 0.06 + 0.04) / 3) < 1e-12, 'condition 0 over the three pairs');
  assert.ok(Math.abs(mean(0, 1) - (0.2 + 0.22 + 0.18) / 3) < 1e-12);
  assert.ok(paired.log2Ratio[0] > 0, 'the ratio agrees with the paired test (more in condition 1)');
  assert.equal(paired.pairs, 3);
  // Unpaired, every sample counts: the one-condition donor is in condition 0's mean.
  const unpaired = testComposition({ counts, typeCount, unitCount, conditionOfUnit, conditionCount: 2, samples: true, method: 'logit', correction: 'bh' });
  assert.ok(Math.abs(unpaired.meanProportion[0] - (0.05 + 0.06 + 0.04 + 1) / 4) < 1e-12);
  assert.ok(unpaired.log2Ratio[0] < 0);
});

/**
 * The special functions (`assets/js/numerics/special.js`), which every
 * p-value of the analyses comes from:
 *
 * - SciPy's `scipy.special` on a grid of arguments and on each function's
 *   edges, and hypergeometric probabilities counted in whole numbers
 *   (`scripts/generate-special-reference.py`), within 1e-12 relative.
 *   Three bars are wider, each for a measured reason: 8 · shape · 2^−52 where
 *   a shape (a, b, df/2) makes that larger, because near the turning point
 *   a continued fraction keeps about shape · 2^−52, this one and SciPy's
 *   cephes alike (against R's TOMS 708: ours off by 1.1e-10 at 2,000,000
 *   degrees of freedom, SciPy's F tail off by 5.8e-12 at a shape of 3,926
 *   where ours is within 2e-13); 1e-11 for a tail below 1e-100, where SciPy's cephes itself is
 *   off by up to 1.3e-12 from R's TOMS 708; and 1e-11 for `logmdigamma`,
 *   whose eight-term series is limma's (5.8e-12 at x = 5). The log-gamma
 *   function crosses zero and is held absolutely below 1, and so is the
 *   logarithm of a probability, whose own relative error that is. The
 *   noncentral t's tail is held absolutely too: SciPy's is one less a CDF;
 * - R's own values (R 4.5.3) of the polygamma functions, limma's helpers,
 *   `2 * pt(-|t|, df)` up to a million df and `pchisq` at a df in the
 *   millions, under the same bars;
 * - the edges: tails far below 1e-300, infinite and NaN arguments, the
 *   Wilson–Hilferty fallback of a χ² whose incomplete gamma does not
 *   converge, arguments out of range.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import * as special from '../assets/js/numerics/special.js';

const REFERENCE = JSON.parse(readFileSync(new URL('./fixtures/numerics/special-reference.json', import.meta.url), 'utf8'));

/** The shape each row's continued fraction or series runs at. */
const SHAPE = {
  gammaQ: row => row[0],
  betaRegularized: row => Math.max(row[2], row[3]),
  tTwoSidedP: row => row[1] / 2,
  chiSquaredSurvival: row => row[1] / 2,
  fSurvival: row => Math.max(row[1], row[2]) / 2,
};
/** Functions that cross zero or are the logarithm of a probability, held absolutely where |value| < 1. */
const ABSOLUTE_BELOW_ONE = new Set(['gammaLn', 'normalLogSurvival', 'hypergeometricLogProbability', 'noncentralTTail']);
/** The function of a row's arguments: the noncentral t's tail is one of the noncentrality, for many of one t and df. */
const functionOf = name => (name === 'noncentralTTail' ? (t, df, ncp) => special.noncentralTTail(t, df)(ncp) : special[name]);

const EPSILON = 2 ** -52;

function barOf(name, row, expected) {
  if (name === 'logmdigamma') return 1e-11;
  const floor = Math.abs(expected) < 1e-100 ? 1e-11 : 1e-12;
  return Math.max(floor, 8 * (SHAPE[name]?.(row) ?? 0) * EPSILON);
}

test('SciPy\'s values and the counted ones, within 1e-12 relative or the bar the header gives', () => {
  assert.deepEqual(REFERENCE.versions, { scipy: '1.16.3', numpy: '2.5.5' });
  const names = Object.keys(REFERENCE.functions);
  assert.deepEqual(names, [
    'gammaLn', 'gammaQ', 'betaRegularized', 'normalSurvival', 'tTwoSidedP', 'noncentralTTail',
    'chiSquaredSurvival', 'fSurvival', 'trigamma', 'tetragamma', 'logmdigamma', 'trigammaInverse',
    'normalLogSurvival', 'normalQuantileOfLogSurvival', 'hypergeometricLogProbability',
  ]);
  for (const name of names) {
    const f = functionOf(name);
    for (const row of REFERENCE.functions[name]) {
      const expected = row.at(-1);
      const actual = f(...row.slice(0, -1));
      const scale = ABSOLUTE_BELOW_ONE.has(name) ? Math.max(1, Math.abs(expected)) : Math.abs(expected);
      const bar = barOf(name, row, expected);
      assert.ok(Math.abs(actual - expected) <= bar * scale, `${name}(${row.slice(0, -1).join(', ')}) = ${actual}, the reference ${expected}`);
    }
  }
});

test('R\'s polygamma functions, limma\'s helpers and Student\'s t', () => {
  // R 4.5.3: trigamma, psigamma(deriv = 2), limma's logmdigamma and
  // trigammaInverse, 2 * pt(-abs(t), df).
  const reference = [
    [special.trigamma(0.5), 4.934802200544679], [special.trigamma(3.7), 0.31003785767003833],
    [special.trigamma(40.25), 0.025155906192376006],
    [special.tetragamma(0.5), -16.82879664423432], [special.tetragamma(3.7), -0.095395308728554035],
    [special.tetragamma(40.25), -0.00063278625800094329],
    [special.logmdigamma(0.5), 1.2703628454613649], [special.logmdigamma(3.7), 0.14117928028866727],
    [special.logmdigamma(40.25), 0.012473795419009961],
    [special.trigammaInverse(0.31003785767003833), 3.7000000000000006], [special.trigammaInverse(4.934802200544679), 0.5],
  ];
  for (const [actual, expected] of reference) {
    assert.ok(Math.abs(actual - expected) <= 1e-12 * Math.abs(expected), `${actual}, R ${expected}`);
  }
  const tails = [
    [2.1, 5, 0.089753249884598679], [0.3, 3.5, 0.78113340983988966], [-4.2, 12.7, 0.001092037057024149],
    [9, 20, 1.8040416180193579e-08], [25, 1000, 1.5203541383321533e-107], [3, 250000, 0.0027000619811317584],
    [-2, 30, 0.05462504496298311], [20, 30, 6.749083665771285e-19], [10, 1000, 1.6670702958600081e-22],
    [3, 5e5, 0.0026999290204542631], [2, 1e6, 0.045500533851319164], [20, 1e6, 5.7330870473904482e-89],
    [0.1, Infinity, 0.92034432544594202],
  ];
  for (const [t, df, p] of tails) {
    const actual = special.tTwoSidedP(t, df);
    const bar = Math.max(1e-12, 8 * (df / 2) * EPSILON);
    assert.ok(Math.abs(actual - p) <= bar * p, `2 pt(-|${t}|, ${df}) = ${actual}, R ${p}`);
  }
});

test('Student\'s t where the incomplete beta changes side has a p-value on either side of it, and at it', () => {
  // The side changes at t² = 3 df / (df + 2), where t's own fraction and its complement each round.
  for (let df = 1; df <= 400; df++) {
    const at = Math.sqrt((3 * df) / (df + 2));
    let last = special.tTwoSidedP(at * (1 - 1e-12), df);
    for (let step = -8; step <= 8; step++) {
      const p = special.tTwoSidedP(at * (1 + step * 2 ** -53), df);
      assert.ok(p > 0 && p < 1 && Math.abs(p - last) <= 1e-11 * p, `df ${df}, ${step} roundings from the change: p ${p} after ${last}`);
      last = p;
    }
  }
  // scipy.stats.t.sf, twice.
  assert.ok(Math.abs(special.tTwoSidedP(1.6892775191144191, 39) / 0.09914687552144057 - 1) < 1e-14);
});

test('the edges: deep tails, infinities, NaN, the χ² fallback, arguments out of range', () => {
  // A tail below 1e-300 is kept, not flushed: Q(½, z²/2)/2 near 1e-315 at z = 38.
  const deep = special.normalSurvival(38);
  assert.ok(deep > 0 && deep < 1e-300 && deep < special.normalSurvival(37.5), `P(Z > 38) = ${deep}`);
  assert.equal(special.normalSurvival(Infinity), 0);
  assert.equal(special.normalSurvival(-Infinity), 1);
  assert.ok(Number.isNaN(special.normalSurvival(NaN)));
  // A far t tail keeps every digit (its two-sided p is the upper tail itself, not one less a CDF).
  const z = (1250 - 0.5) / Math.sqrt(50 * 50 * 101 / 12);
  assert.ok(Math.abs(2 * special.normalSurvival(z) - 7.066071930388964e-18) <= 1e-12 * 7.066071930388964e-18);

  assert.equal(special.tTwoSidedP(Infinity, 30), 0);
  assert.equal(special.tTwoSidedP(-Infinity, 30), 0);
  assert.equal(special.tTwoSidedP(0, 30), 1);
  assert.equal(special.tTwoSidedP(-2, 30), special.tTwoSidedP(2, 30));
  assert.ok(Number.isNaN(special.tTwoSidedP(NaN, 30)));
  assert.ok(Number.isNaN(special.tTwoSidedP(1, 0)));

  // The noncentral t: no noncentrality is Student's t, its sign says nothing, and an infinite df is the normal's.
  const found = special.noncentralTTail(3.2, 9);
  assert.ok(Math.abs(found(0) / special.tTwoSidedP(3.2, 9) - 1) < 1e-15);
  assert.equal(found(-4), found(4));
  assert.deepEqual([found(1e6), found(Infinity), special.noncentralTTail(Infinity, 9)(3)], [1, 1, 0]);
  assert.ok(Math.abs(special.noncentralTTail(3.2, 1e9)(2) - special.noncentralTTail(3.2, Infinity)(2)) < 1e-8);
  assert.ok([found(NaN), special.noncentralTTail(3.2, 0)(1), special.noncentralTTail(NaN, 9)(1)].every(Number.isNaN));

  // χ² at a df in the millions (R's pchisq): the incomplete gamma, then
  // past its iterations the Wilson–Hilferty approximation, never NaN.
  for (const [statistic, df, p, bar] of [[3.84, 1, 0.050043521248705147, 1e-12], [10, 2, 0.006737946999085467, 1e-12],
    [500000, 500000, 0.4997340384738222, 1e-10], [1000000, 1000000, 0.49981193680339453, 1e-10],
    [10000000, 10000000, 0.49994052919606219, 1e-10]]) {
    const actual = special.chiSquaredSurvival(statistic, df);
    assert.ok(Math.abs(actual - p) <= bar * p, `χ²(${statistic}, ${df}) = ${actual}, R ${p}`);
  }
  const fallback = special.chiSquaredSurvival(1e12, 1e12);
  assert.ok(Number.isNaN(special.gammaQ(5e11, 5e11)), 'the incomplete gamma does not converge there');
  assert.ok(Math.abs(fallback - 0.5) < 1e-5, `χ²(1e12, 1e12) = ${fallback}`);
  assert.equal(special.chiSquaredSurvival(0, 3), 1);
  assert.equal(special.chiSquaredSurvival(Infinity, 3), 0);
  assert.ok(Number.isNaN(special.chiSquaredSurvival(1, 0)));

  assert.equal(special.fSurvival(0, 2, 3), 1);
  assert.equal(special.fSurvival(Infinity, 2, 3), 0);
  assert.ok(Number.isNaN(special.fSurvival(1, 0, 3)));
  assert.ok(Number.isNaN(special.fSurvival(1, 2, 0)));

  assert.equal(special.gammaQ(2, 0), 1);
  assert.equal(special.gammaQ(2, Infinity), 0);
  assert.ok(Number.isNaN(special.gammaQ(0, 1)));
  assert.ok(Number.isNaN(special.gammaQ(1, -1)));
  assert.equal(special.betaRegularized(0, 1, 2, 3), 0);
  assert.equal(special.betaRegularized(1, 0, 2, 3), 1);

  // ln Γ: exact at 1 and 2, the step below ½ (no sine), NaN off its domain.
  assert.ok(Math.abs(special.gammaLn(1)) < 1e-15 && Math.abs(special.gammaLn(2)) < 1e-15);
  assert.ok(Math.abs(special.gammaLn(0.25) - 1.2880225246980774) < 1e-14);
  assert.equal(special.gammaLn(Infinity), Infinity);
  for (const z of [0, -1, -0.5, NaN]) assert.ok(Number.isNaN(special.gammaLn(z)), `ln Γ(${z})`);
  for (const f of ['trigamma', 'tetragamma', 'logmdigamma']) assert.ok(Number.isNaN(special[f](0)), `${f}(0)`);
  assert.ok(Number.isNaN(special.trigammaInverse(-1)));
  assert.equal(special.trigammaInverse(1e8), 1 / Math.sqrt(1e8));
  assert.equal(special.trigammaInverse(1e-7), 1e7);
});

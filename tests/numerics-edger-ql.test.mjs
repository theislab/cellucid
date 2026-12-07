/**
 * edgeR's quasi-likelihood test as Milo calls it (`numerics/linear-models/
 * edger-ql.js`, with `nb-glm.js`, `nb-dispersion.js`, `limma-robust.js` and
 * `../lowess.js`), held to R 4.5.3, edgeR 4.10.7 and limma 3.68.5
 * (`tests/fixtures/numerics/edger-ql-reference.json`, written by
 * `scripts/generate-edger-ql-reference.R`), at bars set from what each
 * number's arithmetic leaves:
 * - a one-way design (Milo's `~ condition`, its covariates absent): every
 *   fit is a group's one-group scoring to a step under 1e-10, so the fits
 *   agree to rounding; what is left is limma's root of the robust prior's
 *   degrees of freedom (R solves it to its `uniroot` tolerance: up to 4e-7
 *   relative where measured on the moderation alone) and the log-gammas of
 *   the profile likelihoods at the grid's smallest dispersion (1e-4: ln Γ
 *   near 9e4, a likelihood good to 1e-11). Measured on every case: 2e-8
 *   relative or better everywhere. Bars: prior and total degrees of freedom
 *   and p 1e-6 relative (the root); dispersions 1e-7 relative; average
 *   log-CPM 1e-10 and log fold change 1e-9 absolute; deviances 1e-9 and
 *   quasi-dispersions 1e-8 relative; F within 1e-8 + 1e-6·F (a near-zero F
 *   is the difference of two deviances near 10); residual degrees of
 *   freedom exactly.
 * - a design fitted by Levenberg's damping (a covariate beside the
 *   condition, or donors): edgeR stops a fit once a step lowers the
 *   deviance by less than 1e-6, so its coefficients are as near the maximum
 *   as that leaves, and a group whose counts are all 0 stops where its
 *   fitted values are near 1e-7 (the Cox–Reid term of the profile
 *   likelihood then depends on where, and so does the dispersion trend);
 *   no description fixes edgeR's path, so the two agree as far as their
 *   stopping points allow. Measured: dispersions within 5e-3, log fold
 *   change within 5e-4 absolute, F within 1e-2 absolute, p within 6e-4
 *   absolute or 5e-3 relative. Bars about twice those.
 * The robust moderation and R's lowess are held on their own too.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { tmmNormFactors, tmmWorkLength } from '../assets/js/numerics/linear-models/edger.js';
import {
  QL_ROW, QL_VALUE, qlFits, qlMomentLength, qlPrepare, qlProfiles, qlRangeScratchLength, qlRowAt, qlStateLength, qlTest, qlTrend,
  qlValueAt, qlWholeScratchLength
} from '../assets/js/numerics/linear-models/edger-ql.js';
import { ROBUST_ROW, robustRowAt, squeezeVarRobust, squeezeVarRobustMomentLength, squeezeVarRobustWorkLength } from '../assets/js/numerics/linear-models/limma-robust.js';
import { lowess, lowessWorkLength } from '../assets/js/numerics/lowess.js';
import { ascendingOrderScratch } from '../assets/js/numerics/numeric-order.js';
import { madeWhile } from './helpers/arrays-made.mjs';

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/numerics/edger-ql-reference.json', import.meta.url), 'utf8'));
const number = v => (v === null ? NaN : v === 'Infinity' ? Infinity : v === '-Infinity' ? -Infinity : v);

/** The arrays of a run over `rows` rows, each longer than it needs and filled with `fill`. */
function arraysOf(rows, samples, columns, extra = 0, fill = 0) {
  const { order, keys } = ascendingOrderScratch(rows);
  const made = {
    state: new Float64Array(qlStateLength(rows, samples, columns) + extra),
    whole: new Float64Array(qlWholeScratchLength(rows, samples, columns) + extra),
    range: new Float64Array(qlRangeScratchLength(samples, columns) + extra),
    moment: new Float64Array(qlMomentLength(rows) + extra),
    order: new Uint32Array(order + extra),
    keys: new Uint32Array(keys + extra),
    factors: new Float64Array(samples),
    tmm: new Float64Array(tmmWorkLength(rows, samples) + extra),
  };
  if (fill !== 0) for (const array of [made.state, made.whole, made.range, made.moment]) array.fill(fill);
  return made;
}

/** The five steps in turn, the two range steps split in blocks of `block` rows. */
function runSteps(input, a, block = Infinity) {
  const { rows, samples, columns, coefficient, counts, design } = input;
  const libraries = input.libraries.map(number);
  tmmNormFactors(counts, rows, samples, libraries, a.factors, a.tmm, a.order, a.keys);
  const kept = qlPrepare(counts, rows, samples, libraries, a.factors, design.map(number), columns, coefficient, a.state, a.whole);
  for (let from = 0; from < kept; from += Math.min(block, kept)) qlProfiles(counts, rows, samples, columns, from, Math.min(kept, from + block), a.state, a.range);
  qlTrend(counts, rows, samples, columns, a.state, a.whole, a.order, a.keys);
  for (let from = 0; from < rows; from += Math.min(block, rows)) qlFits(counts, rows, samples, columns, from, Math.min(rows, from + block), a.state, a.range);
  qlTest(counts, rows, samples, columns, a.state, a.whole, a.moment, a.order, a.keys);
}

const rowOf = (a, name, rows) => Array.from(a.state.subarray(qlRowAt(QL_ROW[name], rows), qlRowAt(QL_ROW[name], rows) + rows));

/** The bars of a design's fits, by quantity: [absolute, relative] (within either). */
const BARS = {
  oneWay: {
    normFactors: [0, 1e-12], logCPM: [1e-10, 0], dispersion: [0, 1e-7], commonDispersion: [0, 1e-7], deviance: [1e-9, 1e-9],
    dfZeros: [0, 0], s2Prior: [0, 1e-8], s2Post: [0, 1e-8], dfPrior: [0, 1e-6], dfTotal: [0, 1e-6], logFC: [1e-9, 0],
    F: [1e-8, 1e-6], pValue: [0, 1e-6],
  },
  levenberg: {
    normFactors: [0, 1e-12], logCPM: [5e-5, 0], dispersion: [0, 1e-2], commonDispersion: [0, 1e-2], deviance: [5e-2, 5e-3],
    dfZeros: [0, 0], s2Prior: [0, 2e-3], s2Post: [0, 2e-3], dfPrior: [0, 1e-6], dfTotal: [0, 2e-3], logFC: [1.2e-3, 0],
    F: [2e-2, 0], pValue: [1.2e-3, 1e-2],
  },
};

function assertNear(actual, expected, [absolute, relative], what) {
  for (let i = 0; i < expected.length; i++) {
    const want = number(expected[i]);
    const got = actual[i];
    if (Object.is(got, want) || got === want) continue;
    const bar = Math.max(absolute, relative * Math.abs(want));
    assert.ok(Math.abs(got - want) <= bar, `${what}[${i}]: ${got} against R's ${want} (bar ${bar})`);
  }
}

test('the quasi-likelihood test is edgeR\'s, as Milo calls it, within the bars its arithmetic leaves', () => {
  for (const { name, input, expected } of FIXTURE.cases) {
    const a = arraysOf(input.rows, input.samples, input.columns);
    runSteps(input, a);
    const bars = BARS[expected.oneWay ? 'oneWay' : 'levenberg'];
    assert.equal(a.state[qlValueAt(QL_VALUE.oneWay, input.rows)], expected.oneWay ? 1 : 0, `${name}: the layout`);
    assertNear(a.factors, expected.normFactors, bars.normFactors, `${name}: normFactors`);
    assertNear([a.state[qlValueAt(QL_VALUE.commonDispersion, input.rows)]], [expected.commonDispersion], bars.commonDispersion, `${name}: commonDispersion`);
    for (const key of ['logCPM', 'dispersion', 'deviance', 'dfZeros', 's2Prior', 's2Post', 'dfPrior', 'dfTotal', 'logFC', 'F', 'pValue']) {
      assertNear(rowOf(a, key, input.rows), expected[key], bars[key], `${name}: ${key}`);
    }
  }
});

test('the range steps split in blocks, and longer arrays holding another run\'s leftovers, give the same bits', () => {
  for (const { input } of FIXTURE.cases.filter((_, i) => i % 3 === 0)) {
    const whole = arraysOf(input.rows, input.samples, input.columns);
    runSteps(input, whole);
    const split = arraysOf(input.rows, input.samples, input.columns, 37, 1.5e300);
    runSteps(input, split, 97);
    // The answers: every row and the fit's numbers.
    const answers = qlValueAt(QL_VALUE.commonDispersion, input.rows) + 1;
    assert.deepEqual(new Uint8Array(split.state.buffer, 0, 8 * answers), new Uint8Array(whole.state.buffer, 0, 8 * answers));
  }
});

test('no step makes an array, a view or an iterator', () => {
  const { input } = FIXTURE.cases.find(({ name }) => name.startsWith('planted'));
  const a = arraysOf(input.rows, input.samples, input.columns);
  const libraries = input.libraries.map(number);
  const design = input.design.map(number);
  tmmNormFactors(input.counts, input.rows, input.samples, libraries, a.factors, a.tmm, a.order, a.keys);
  const { rows, samples, columns, coefficient, counts } = input;
  let kept = 0;
  assert.deepEqual(madeWhile(() => 'qlPrepare', () => { kept = qlPrepare(counts, rows, samples, libraries, a.factors, design, columns, coefficient, a.state, a.whole); }), {});
  assert.deepEqual(madeWhile(() => 'qlProfiles', () => qlProfiles(counts, rows, samples, columns, 0, kept, a.state, a.range)), {});
  assert.deepEqual(madeWhile(() => 'qlTrend', () => qlTrend(counts, rows, samples, columns, a.state, a.whole, a.order, a.keys)), {});
  assert.deepEqual(madeWhile(() => 'qlFits', () => qlFits(counts, rows, samples, columns, 0, rows, a.state, a.range)), {});
  assert.deepEqual(madeWhile(() => 'qlTest', () => qlTest(counts, rows, samples, columns, a.state, a.whole, a.moment, a.order, a.keys)), {});
});

test('limma\'s robust moderation is limma\'s through each of its branches', () => {
  for (const c of FIXTURE.squeeze) {
    const n = c.variance.length;
    const work = new Float64Array(squeezeVarRobustWorkLength(n));
    const moment = new Float64Array(squeezeVarRobustMomentLength(n));
    const { order, keys } = ascendingOrderScratch(n);
    for (let i = 0; i < n; i++) {
      work[robustRowAt(ROBUST_ROW.variance, n) + i] = number(c.variance[i]);
      work[robustRowAt(ROBUST_ROW.df, n) + i] = number(c.df[i]);
      work[robustRowAt(ROBUST_ROW.covariate, n) + i] = number(c.covariate[i]);
    }
    squeezeVarRobust(work, moment, n, new Uint32Array(order), new Uint32Array(keys));
    const row = name => Array.from(work.subarray(robustRowAt(ROBUST_ROW[name], n), robustRowAt(ROBUST_ROW[name], n) + n));
    // limma's prior df is its root to its uniroot tolerance (4e-7 relative, measured); the variances follow it.
    assertNear(row('priorDf'), c.priorDf, [0, 1e-6], `seed ${c.seed}: priorDf`);
    assertNear(row('priorVariance'), c.priorVariance, [0, 1e-8], `seed ${c.seed}: priorVariance`);
    assertNear(row('posterior'), c.posterior, [0, 1e-7], `seed ${c.seed}: posterior`);
  }
});

test('lowess is R\'s', () => {
  for (const c of FIXTURE.lowess) {
    const n = c.x.length;
    const out = new Float64Array(n);
    lowess(c.x, 0, c.y, 0, n, c.f, 3, c.delta, out, 0, new Float64Array(lowessWorkLength(n)), 0);
    assertNear(Array.from(out), c.fitted, [1e-13, 1e-13], `lowess of ${n}, f ${c.f}`);
  }
});

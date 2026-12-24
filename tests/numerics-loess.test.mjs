/**
 * Local regression (`assets/js/numerics/loess.js`), the fit Seurat v3's gene
 * selection makes of the log variance on the log mean:
 *
 * - scikit-misc's direct fits (netlib's dloess), within 1e-9 relative at every
 *   point, on the synthetic Cell Ranger file's genes and on cases of ties,
 *   degree 1 and degree 0, with prior weights and without
 *   (`scripts/generate-loess-reference.py`);
 * - prior weights: a point of weight 0 counts among the neighbours and
 *   carries nothing, a window with no weight has no fit, weights of 1 are
 *   the unweighted fit;
 * - cases whose answer the definition gives: points on a quadratic, a window
 *   whose points all lie at x0, a window narrower than the polynomial, a
 *   design of less than full rank;
 * - the same bits on any split of the points into ranges, and the same
 *   values whichever order tied points come in;
 * - what is refused, by name.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { loessFit, loessWindowOf, loessWorkLengthOf } from '../assets/js/numerics/loess.js';
import { arraysMade } from './helpers/arrays-made.mjs';

const REFERENCE = JSON.parse(readFileSync(new URL('./fixtures/numerics/loess-reference.json', import.meta.url), 'utf8'));

/** The arrays a fit of `count` points works in (`loessFit`'s design, η and work), made for it. */
function scratchOf(count, { span, degree }) {
  const window = loessWindowOf(count, span, degree);
  return [new Float64Array(window * (degree + 1)), new Float64Array(window), new Float64Array(loessWorkLengthOf(window, degree))];
}

function fit(x, y, options, from, to, weights = null) {
  const count = x.length;
  const out = new Float64Array(count).fill(NaN);
  loessFit(Float64Array.from(x), Float64Array.from(y), out, 0, count, options.span, options.degree, ...scratchOf(count, options), from, to, weights === null ? null : Float64Array.from(weights));
  return out;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const within = (actual, expected, relative, what) => {
  assert.ok(Math.abs(actual - expected) <= relative * Math.abs(expected), `${what}: ${actual} is not ${expected}`);
};

test('scikit-misc\'s direct fits, within 1e-9 relative at every point, with prior weights and without', () => {
  assert.deepEqual(REFERENCE.cases.map(c => c.name), ['seurat-v3', 'ties', 'constant', 'small', 'weighted', 'weighted-ties']);
  for (const { name, span, degree, x, y, weights, fitted } of REFERENCE.cases) {
    const out = fit(x, y, { span, degree }, undefined, undefined, weights ?? null);
    for (let i = 0; i < x.length; i++) within(out[i], fitted[i], 1e-9, `${name}, point ${i}`);
  }
});

test('prior weights: a weight of 0 counts among the neighbours and carries nothing; weights of 1 are the unweighted fit', () => {
  const { span, degree, x, y, weights } = REFERENCE.cases.find(c => c.name === 'weighted');
  const weighted = fit(x, y, { span, degree }, undefined, undefined, weights);
  // A point of weight 0 holds any y: the fit is the same bits.
  const moved = y.map((value, i) => (weights[i] === 0 ? 1e6 : value));
  const again = fit(x, moved, { span, degree }, undefined, undefined, weights);
  for (let i = 0; i < x.length; i++) assert.ok(Object.is(again[i], weighted[i]), `point ${i}`);
  // Dropping those points instead changes the neighbours, so the fit: they count.
  const kept = x.map((_, i) => i).filter(i => weights[i] > 0);
  const dropped = fit(kept.map(i => x[i]), kept.map(i => y[i]), { span, degree }, undefined, undefined, kept.map(i => weights[i]));
  assert.ok(kept.some((i, k) => Math.abs(dropped[k] - weighted[i]) > 1e-9), 'the points of weight 0 widen no window');
  // Weights of 1 multiply nothing away: the unweighted fit, within rounding.
  const ones = fit(x, y, { span, degree }, undefined, undefined, x.map(() => 1));
  const plain = fit(x, y, { span, degree });
  for (let i = 0; i < x.length; i++) within(ones[i], plain[i], 1e-12, `weights of 1, point ${i}`);
  // Scaling every weight changes nothing but rounding.
  const scaled = fit(x, y, { span, degree }, undefined, undefined, weights.map(w => 7 * w));
  for (let i = 0; i < x.length; i++) within(scaled[i], weighted[i], 1e-12, `weights scaled, point ${i}`);
});

test('prior weights: a window in which no point carries weight has no fit, and one point at x0 its weighted mean', () => {
  const x = Array.from({ length: 40 }, (_, i) => i);
  const y = x.map(v => 2 + 0.25 * v);
  const weights = x.map(v => (v >= 12 && v < 28 ? 0 : 1));
  // Eight points a window: the middle of the run of zeros has none carrying weight.
  const out = fit(x, y, { span: 0.2, degree: 1 }, undefined, undefined, weights);
  assert.ok(Number.isNaN(out[20]), `the middle of the run: ${out[20]}`);
  // Where weight reaches, a line is a local line's fit.
  for (const i of [0, 5, 10, 13, 26, 30, 39]) within(out[i], y[i], 1e-12, `point ${i}`);
  // A window whose points all lie at x0: their weighted mean, none when they weigh nothing.
  const ties = fit([0, 0, 0, 1, 2], [1, 2, 6, 0, 0], { span: 0.4, degree: 1 }, undefined, undefined, [1, 3, 0, 1, 1]);
  assert.equal(ties[0], (1 * 1 + 3 * 2 + 0 * 6) / 4);
  const none = fit([0, 0, 0, 1, 2], [1, 2, 6, 0, 0], { span: 0.4, degree: 1 }, undefined, undefined, [0, 0, 0, 1, 1]);
  assert.ok(Number.isNaN(none[0]));
});

test('points on a quadratic are fitted exactly by a local quadratic', () => {
  const random = mulberry32(3);
  const x = Array.from({ length: 300 }, () => -2 + 5 * random()).sort((a, b) => a - b);
  const y = x.map(v => 0.3 - 1.7 * v + 0.45 * v * v);
  const out = fit(x, y, { span: 0.3, degree: 2 });
  for (let i = 0; i < x.length; i++) assert.ok(Math.abs(out[i] - y[i]) <= 1e-12 * (1 + Math.abs(y[i])), `point ${i}`);
  // And a line by a local line.
  const line = x.map(v => 2 + 0.5 * v);
  const lineFit = fit(x, line, { span: 0.25, degree: 1 });
  for (let i = 0; i < x.length; i++) assert.ok(Math.abs(lineFit[i] - line[i]) <= 1e-12 * (1 + Math.abs(line[i])), `line, point ${i}`);
});

test('a window whose points all lie at x0 fits their mean', () => {
  // Ten points at 0 and two further: at 0 the 3 nearest (span 0.25 of 12) are all at distance 0.
  const x = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2];
  const y = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 0, 0];
  const out = fit(x, y, { span: 0.25, degree: 2 });
  for (let i = 0; i < 10; i++) assert.equal(out[i], 5.5);
});

test('a window narrower than the polynomial is widened, and a short design takes the pseudo-inverse', () => {
  // ⌊10·0.2⌋ = 2 points a window, under the 4 a local quadratic needs: widened to 4.
  assert.equal(loessWindowOf(10, 0.2, 2), 4);
  assert.equal(loessWindowOf(2, 0.2, 2), 2);
  const random = mulberry32(9);
  const x = Array.from({ length: 10 }, (_, i) => i + random() * 0.5);
  const y = x.map(() => random());
  // The three nearer points carry weight and the fourth none: the quadratic through three points meets y at x0.
  const out = fit(x, y, { span: 0.2, degree: 2 });
  for (let i = 0; i < x.length; i++) within(out[i], y[i], 1e-12, `point ${i}`);
  // Two points in all, of which one carries weight at each: fewer rows than columns.
  assert.deepEqual([...fit([0, 1], [3, 7], { span: 0.5, degree: 2 })], [3, 7]);
  // One point.
  assert.deepEqual([...fit([4], [2], { span: 0.3, degree: 1 })], [2]);
});

test('a design of less than full rank: two distinct x carry weight', () => {
  // At 0 and at 1 the far point at 5 weighs 0; u and u² are the same column, so a local quadratic
  // is a line through the two means.
  const x = [0, 0, 0, 1, 1, 5];
  const y = [1, 2, 6, 10, 20, 0];
  const out = fit(x, y, { span: 1, degree: 2 });
  for (let i = 0; i < 3; i++) within(out[i], 3, 1e-12, `at 0, point ${i}`);
  for (let i = 3; i < 5; i++) within(out[i], 15, 1e-12, `at 1, point ${i}`);
});

test('the same bits on any split of the points into ranges', () => {
  const { span, degree, x, y } = REFERENCE.cases[0];
  const whole = fit(x, y, { span, degree });
  const count = x.length;
  const scratch = scratchOf(count, { span, degree });
  // The points laid at an offset, as a program's batch is: the same bits.
  const at = 5;
  const xs = new Float64Array(at + count);
  const ys = new Float64Array(at + count);
  xs.set(x, at);
  ys.set(y, at);
  for (const cuts of [[0, 1, count], [0, 700, 701, 1500, count], [0, 333, 666, 999, 1332, 1665, count]]) {
    const out = new Float64Array(at + count);
    // Ranges in reverse order, each with the scratch another range left behind.
    for (let k = cuts.length - 2; k >= 0; k--) loessFit(xs, ys, out, at, count, span, degree, ...scratch, cuts[k], cuts[k + 1]);
    for (let i = 0; i < count; i++) assert.ok(Object.is(out[at + i], whole[i]), `cuts ${cuts.join(',')}, point ${i}`);
  }
});

test('a fit in its scratch makes no array of its own, however many points it fits', () => {
  const { span, degree, x, y } = REFERENCE.cases[0];
  const count = x.length;
  const [design, eta, work] = scratchOf(count, { span, degree });
  const xs = Float64Array.from(x);
  const ys = Float64Array.from(y);
  const out = new Float64Array(count);
  const made = arraysMade(() => 'the fit', () => loessFit(xs, ys, out, 0, count, span, degree, design, eta, work));
  assert.deepEqual(made, {}, `arrays made while fitting ${count} points`);
  const whole = fit(x, y, { span, degree });
  for (let i = 0; i < count; i++) assert.ok(Object.is(out[i], whole[i]), `point ${i}`);
});

test('the order of tied points does not change a fitted value', () => {
  const { span, degree, x, y } = REFERENCE.cases[1];
  const whole = fit(x, y, { span, degree });
  // Reverse each run of tied x, with its y.
  const shuffled = y.slice();
  for (let i = 0; i < x.length;) {
    let end = i + 1;
    while (end < x.length && x[end] === x[i]) end++;
    shuffled.splice(i, end - i, ...y.slice(i, end).reverse());
    i = end;
  }
  assert.notDeepEqual(shuffled, y);
  const again = fit(x, shuffled, { span, degree });
  for (let i = 0; i < x.length; i++) within(again[i], whole[i], 1e-13, `point ${i}`);
});

test('what a local regression refuses, by name', () => {
  const options = { span: 0.5, degree: 2 };
  assert.throws(() => fit([1, 0], [1, 1], options), { code: 'loess-x-not-ascending' });
  assert.throws(() => fit([0, NaN], [1, 1], options), { code: 'loess-point-not-finite' });
  assert.throws(() => fit([0, 1], [1, Infinity], options), { code: 'loess-point-not-finite' });
  assert.throws(() => fit([0, 1], [1, 1], { span: 0, degree: 2 }), { code: 'loess-span-outside-range' });
  assert.throws(() => fit([0, 1], [1, 1], { span: 1.5, degree: 2 }), { code: 'loess-span-outside-range' });
  assert.throws(() => fit([0, 1], [1, 1], { span: 0.5, degree: 3 }), { code: 'loess-degree-unknown' });
  assert.throws(() => fit([0, 1], [1, 1], options, 1, 3), { code: 'loess-range-outside-points' });
  assert.throws(() => loessFit(new Float64Array(0), new Float64Array(0), new Float64Array(0), 0, 0, 0.5, 2, ...scratchOf(1, options)), { code: 'loess-points-outside-input' });
  assert.throws(() => loessFit(new Float64Array(9), new Float64Array(9), new Float64Array(9), 0, 9, 0.5, 2, ...scratchOf(2, options)), { code: 'loess-scratch-short' });
  assert.throws(() => loessFit(new Float64Array(9), new Float64Array(9), new Float64Array(9), 3, 7, 0.5, 2, ...scratchOf(7, options)), { code: 'loess-points-outside-input' });
  assert.throws(() => fit([0, 1], [1, 1], options, undefined, undefined, [1, -1]), { code: 'loess-weight-invalid' });
  assert.throws(() => fit([0, 1], [1, 1], options, undefined, undefined, [NaN, 1]), { code: 'loess-weight-invalid' });
  assert.throws(() => fit([0, 1], [1, 1], options, undefined, undefined, [1]), { code: 'loess-weights-short' });
});

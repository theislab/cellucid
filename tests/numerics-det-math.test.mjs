/**
 * The app's own elementary functions (`assets/js/numerics/det-math.js`):
 * what every kernel program computes `exp`, `log`, `log1p`, `expm1` and a
 * power with, so that a result is the same bits in every engine.
 *
 * - They answer what FreeBSD's `msun` answers, bit for bit, on the reference
 *   vectors that C wrote (`fixtures/numerics/msun-reference.json`,
 *   `scripts/generate-det-math-reference.mjs`): every branch's edges and
 *   draws over the ranges they are used on.
 * - They are right: under one unit in the last place from the true value,
 *   which integer arithmetic alone computes here
 *   (`helpers/exact-functions.mjs`), and `tablePow` within the relative
 *   error it states.
 * - The edges: zeros and their signs, subnormal numbers, infinities, NaN,
 *   where `exp` overflows and underflows, and the order of neighbouring
 *   doubles.
 *
 * Without this file a change of one constant or one grouping would move a
 * last bit of every layout and every clustering with nothing to say so.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { POW_TABLE, exp, expm1, log, log1p, tablePow } from '../assets/js/numerics/det-math.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { EXACT, exactPow, relativeErrorFrom, ulpsFrom } from './helpers/exact-functions.mjs';

const FUNCTIONS = { exp, log, log1p, expm1 };
const REFERENCE = JSON.parse(readFileSync(new URL('./fixtures/numerics/msun-reference.json', import.meta.url), 'utf8'));

const WORD = new DataView(new ArrayBuffer(8));
const doubleOf = hex => {
  WORD.setBigUint64(0, BigInt(`0x${hex}`));
  return WORD.getFloat64(0);
};
const hexOf = value => {
  WORD.setFloat64(0, value);
  return WORD.getBigUint64(0).toString(16).padStart(16, '0');
};
/** The double `steps` representable values after `x` (before, when negative), for a finite `x` above 0. */
const stepped = (x, steps) => {
  WORD.setFloat64(0, x);
  WORD.setBigUint64(0, WORD.getBigUint64(0) + BigInt(steps));
  return WORD.getFloat64(0);
};

test('each function answers the bits msun answers on its reference vectors', () => {
  assert.deepEqual(Object.keys(REFERENCE.functions).sort(), Object.keys(FUNCTIONS).sort());
  for (const [name, pairs] of Object.entries(REFERENCE.functions)) {
    assert.ok(pairs.length >= 600, `${name}: the fixture holds its vectors`);
    for (const [x, expected] of pairs) {
      const value = FUNCTIONS[name](doubleOf(x));
      // A NaN is one value whatever its payload.
      if (Number.isNaN(doubleOf(expected))) assert.ok(Number.isNaN(value), `${name}(${doubleOf(x)}) is NaN`);
      else assert.equal(hexOf(value), expected, `${name}(${doubleOf(x)}) [${x}]`);
    }
  }
});

test('zeros, infinities, NaN and the ends of each range', () => {
  assert.equal(exp(0), 1);
  assert.equal(exp(-0), 1);
  assert.equal(exp(Infinity), Infinity);
  assert.equal(exp(-Infinity), 0);
  assert.ok(Number.isNaN(exp(NaN)));
  assert.equal(exp(709.782712893384), 1.7976931348622732e308);
  assert.equal(exp(709.7827128933841), Infinity);
  assert.equal(exp(-745.1332191019411), 5e-324);
  assert.equal(exp(-745.1332191019412), 0);
  assert.ok(exp(-740) > 0 && exp(-740) < 2.2250738585072014e-308);

  assert.equal(log(1), 0);
  assert.equal(log(0), -Infinity);
  assert.equal(log(-0), -Infinity);
  assert.ok(Number.isNaN(log(-1)));
  assert.ok(Number.isNaN(log(-Infinity)));
  assert.ok(Number.isNaN(log(NaN)));
  assert.equal(log(Infinity), Infinity);
  assert.equal(log(5e-324), -744.4400719213812);
  assert.equal(log(2.2250738585072014e-308), -708.3964185322641);
  assert.equal(log(1.7976931348623157e308), 709.782712893384);
  assert.equal(log(2), 0.6931471805599453);

  assert.equal(log1p(0), 0);
  assert.ok(Object.is(log1p(-0), -0));
  assert.equal(log1p(-1), -Infinity);
  assert.ok(Number.isNaN(log1p(-1.0000000000000002)));
  assert.ok(Number.isNaN(log1p(NaN)));
  assert.equal(log1p(Infinity), Infinity);
  assert.equal(log1p(5e-324), 5e-324);
  assert.equal(log1p(1e-20), 1e-20);
  assert.equal(log1p(1), 0.6931471805599453);

  assert.equal(expm1(0), 0);
  assert.ok(Object.is(expm1(-0), -0));
  assert.equal(expm1(Infinity), Infinity);
  assert.equal(expm1(-Infinity), -1);
  assert.ok(Number.isNaN(expm1(NaN)));
  assert.equal(expm1(-40), -1);
  assert.equal(expm1(5e-324), 5e-324);
  assert.equal(expm1(710), Infinity);
});

test('each function is under one unit in the last place from the true value', () => {
  const rng = makeStream(11);
  const draws = {
    exp: () => [(rng.unit() - 0.5) * 1380, (rng.unit() - 0.5) * 4, (rng.unit() - 0.5) * 1e-6][rng.below(3)],
    log: () => [rng.unit() * 4, rng.unit() * 1e6, 1 + (rng.unit() - 0.5) * 1e-5, rng.unit() * 1e-250][rng.below(4)],
    log1p: () => [rng.unit() * 5 - 0.999, rng.unit() * 1e5, (rng.unit() - 0.5) * 1e-6, Math.fround(rng.unit() * 3e4)][rng.below(4)],
    expm1: () => [(rng.unit() - 0.05) * 600, (rng.unit() - 0.5) * 2, (rng.unit() - 0.5) * 1e-6, rng.unit() * 12][rng.below(4)],
  };
  for (const [name, f] of Object.entries(FUNCTIONS)) {
    let worst = 0;
    for (let i = 0; i < 1500; i++) {
      const x = draws[name]();
      const value = f(x);
      if (x === 0 || value === 0 || !Number.isFinite(value)) continue;
      worst = Math.max(worst, ulpsFrom(value, EXACT[name](x)));
    }
    assert.ok(worst < 1, `${name}: at most ${worst} units in the last place from the truth`);
    assert.ok(worst > 0.4, `${name}: the draws reach its hard cases (${worst})`);
  }
});

test('neighbouring doubles keep their order', () => {
  const rng = makeStream(12);
  const starts = {
    exp: () => (rng.unit() - 0.5) * 80,
    log: () => rng.unit() * 50 + 1e-3,
    log1p: () => rng.unit() * 2e4 + 1e-9,
    expm1: () => rng.unit() * 20 + 1e-9,
  };
  for (const [name, f] of Object.entries(FUNCTIONS)) {
    for (let run = 0; run < 200; run++) {
      const start = Math.abs(starts[name]());
      const sign = name === 'exp' && run % 2 === 1 ? -1 : 1;
      let before = f(sign * start);
      for (let step = 1; step <= 64; step++) {
        const x = sign * stepped(start, step);
        const value = f(x);
        assert.ok(sign === 1 ? value >= before : value <= before, `${name} keeps the order at ${x}`);
        before = value;
      }
    }
  }
});

test('the tables hold powers of two, interval centres and their logarithms', () => {
  const { TWO_POW, INV_C, LOG_INV_C, EXP_PART } = POW_TABLE;
  let power = 1;
  for (let q = 0; q <= 1023; q++, power *= 2) assert.equal(TWO_POW[1024 + q], power);
  power = 1;
  for (let q = 0; q >= -1024; q--, power /= 2) assert.equal(TWO_POW[1024 + q], power);
  assert.equal(INV_C.length, 128);
  assert.equal(EXP_PART.length, 64);
  for (let j = 0; j < 128; j++) {
    assert.equal(INV_C[j], 1 / (1 + (j + 0.5) / 128));
    assert.equal(LOG_INV_C[j], log(INV_C[j]));
  }
  assert.equal(EXP_PART[0], 1);
  for (let i = 1; i < 64; i++) assert.ok(ulpsFrom(EXP_PART[i], exactPow(2, i / 64)) < 1, `2^(${i}/64)`);
});

test('tablePow is within its stated error of the true power, to the ends of the doubles', () => {
  const rng = makeStream(13);
  let worst = 0;
  for (let i = 0; i < 3000; i++) {
    // Squared distances of float32 positions, and exponents a layout's curve has.
    const x = [rng.unit() * 100 + 1e-12, Math.fround(rng.unit() * 1e-6) ** 2 + 1e-80, rng.unit() * 1e-290 + 1e-300, rng.unit() * 1e280][i % 4];
    const b = 0.3 + rng.unit() * 2.5;
    const value = tablePow(x, b);
    if (value === 0 || !Number.isFinite(value) || value < 1e-290) continue;
    worst = Math.max(worst, relativeErrorFrom(value, exactPow(x, b)));
  }
  assert.ok(worst < 4e-11, `at most ${worst} from the truth`);

  assert.ok(Math.abs(tablePow(1, 1.3) - 1) < 4e-11);
  assert.ok(Math.abs(tablePow(2, 0.5) / Math.SQRT2 - 1) < 4e-11);
  assert.ok(Math.abs(tablePow(5e-324, 0.5) / 2.2227587494850775e-162 - 1) < 4e-11, 'a subnormal base');
  assert.ok(Math.abs(tablePow(3e-310, 1) / 3e-310 - 1) < 1e-10, 'a subnormal result');
  assert.ok(Math.abs(tablePow(1.5e308, 1) / 1.5e308 - 1) < 4e-11, 'a result in the last binade');
  assert.equal(tablePow(1e300, 2), Infinity);
  assert.equal(tablePow(1e-300, 2), 0);
  assert.equal(tablePow(1e300, -2), 0);
});

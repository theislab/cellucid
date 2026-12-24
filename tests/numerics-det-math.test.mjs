/**
 * The app's own elementary functions (`assets/js/numerics/det-math.js`):
 * what every kernel program and the app's statistics compute `exp`, `log`,
 * `log1p`, `expm1`, `log2`, `log10`, `pow`, `cbrt`, `sin`, `cos`, the exponent
 * of a double, a power of two and a fast power with, so that a result is the
 * same bits in every engine.
 *
 * - They answer what FreeBSD's `msun` answers, bit for bit, on the reference
 *   vectors that C wrote (`fixtures/numerics/msun-reference.json`,
 *   `scripts/generate-det-math-reference.mjs`): every branch's edges and
 *   draws over the ranges they are used on.
 * - They are right: under one unit in the last place from the true value,
 *   which integer arithmetic alone computes here
 *   (`helpers/exact-functions.mjs`), and `tablePow` within the relative
 *   error it states.
 * - `logRounded` is the double nearest the true logarithm: over the whole
 *   range, at counts and their products, around 1, at powers of two, and
 *   on hard cases whose logarithm lies within 2^−50 of a unit of a halfway
 *   point (`fixtures/numerics/log-hard-cases.json`, from CORE-MATH's list),
 *   where `log` is not always the nearest.
 * - What is exact is exact: the logarithm of a power of the base, an
 *   integer power of an integer a double holds, the cube root of a cube,
 *   the exponent of every double and every power of two, the sine of a
 *   tiny argument, and the symmetries of the sine and the cosine.
 * - The edges: zeros and their signs, subnormal numbers, infinities, NaN,
 *   where `exp` and `pow` overflow and underflow, C99's special values of
 *   `pow`, the reduction of `sin` and `cos` near multiples of π/2 and at the
 *   largest doubles, and the order of neighbouring doubles.
 * - `sin` and `cos` are within one unit in the last place of the engine's
 *   own `Math.sin` and `Math.cos` on a dense grid: a second witness beside
 *   msun's C.
 * - `expOfNonPositive` is `exp` bit for bit: at each branch's edges and
 *   their neighbours, through every binade of the arguments at or below 0,
 *   and on a Gaussian kernel's own arguments.
 *
 * Without this file a change of one constant or one grouping would move a
 * last bit of every layout, every clustering and every statistic with
 * nothing to say so.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  POW_TABLE, cbrt, cos, cosOfReduced, exp, expOfNonPositive, expm1, exponentOf, log, log10, log1p, log1pFloat32, log2, logRounded, pow, powerOfTwo, sin,
  sinOfReduced, tablePow,
} from '../assets/js/numerics/det-math.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { EXACT, exactCos, exactPow, exactSin, fixedOf, isNearest, relativeErrorFrom, ulpsFrom, ulpsFromHalfway } from './helpers/exact-functions.mjs';

/** The functions of one argument that rise on all they are defined on. */
const RISING = { exp, log, log1p, expm1, log2, log10, cbrt };
/** The functions of one argument; `pow` takes two. */
const FUNCTIONS = { ...RISING, sin, cos };
const REFERENCE = JSON.parse(readFileSync(new URL('./fixtures/numerics/msun-reference.json', import.meta.url), 'utf8'));
const LOG_HARD_CASES = JSON.parse(readFileSync(new URL('./fixtures/numerics/log-hard-cases.json', import.meta.url), 'utf8'));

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
  const all = { ...FUNCTIONS, pow };
  assert.deepEqual(Object.keys(REFERENCE.functions).sort(), Object.keys(all).sort());
  for (const [name, vectors] of Object.entries(REFERENCE.functions)) {
    assert.ok(vectors.length >= 600, `${name}: the fixture holds its vectors`);
    for (const vector of vectors) {
      const args = vector.slice(0, -1).map(doubleOf);
      const expected = vector[vector.length - 1];
      assert.equal(args.length, all[name].length, `${name}: a vector holds its arguments`);
      const value = all[name](...args);
      // A NaN is one value whatever its payload.
      if (Number.isNaN(doubleOf(expected))) assert.ok(Number.isNaN(value), `${name}(${args}) is NaN`);
      else assert.equal(hexOf(value), expected, `${name}(${args}) [${vector.slice(0, -1)}]`);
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

  // At 0, a negative number, NaN, Infinity and 1, logRounded answers what log answers.
  for (const x of [0, -0, -1, -5e-324, -Infinity, NaN, Infinity, 1]) assert.ok(Object.is(logRounded(x), log(x)), `logRounded(${x})`);
  assert.ok(Object.is(logRounded(1), 0));
  assert.equal(logRounded(5e-324), -744.4400719213812);
  assert.equal(logRounded(2.2250738585072014e-308), -708.3964185322641);
  assert.equal(logRounded(1.7976931348623157e308), 709.782712893384);
  assert.equal(logRounded(2), 0.6931471805599453);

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

  for (const f of [log2, log10]) {
    assert.ok(Object.is(f(1), 0), `${f.name}(1) is +0`);
    assert.equal(f(0), -Infinity);
    assert.equal(f(-0), -Infinity);
    assert.ok(Number.isNaN(f(-1)));
    assert.ok(Number.isNaN(f(-5e-324)));
    assert.ok(Number.isNaN(f(-Infinity)));
    assert.ok(Number.isNaN(f(NaN)));
    assert.equal(f(Infinity), Infinity);
  }
  assert.equal(log2(5e-324), -1074);
  assert.equal(log2(1.7976931348623157e308), 1024);
  assert.equal(log10(5e-324), -323.3062153431158);
  assert.equal(log10(1.7976931348623157e308), 308.25471555991675);

  assert.ok(Object.is(cbrt(0), 0));
  assert.ok(Object.is(cbrt(-0), -0));
  assert.equal(cbrt(Infinity), Infinity);
  assert.equal(cbrt(-Infinity), -Infinity);
  assert.ok(Number.isNaN(cbrt(NaN)));
  assert.equal(cbrt(5e-324), 1.7031839360032603e-108);
  assert.equal(cbrt(-5e-324), -1.7031839360032603e-108);
  assert.equal(cbrt(1.7976931348623157e308), 5.643803094122362e102);

  // A NaN made of arguments that are not NaN, and the NaN `sin` and `cos` answer for one, is the quiet NaN, the bits
  // the literal is stored as: an invalid operation's NaN is negative on x86, so only there would one differ.
  const made = {
    'log(-1)': log(-1), 'log(-Infinity)': log(-Infinity), 'logRounded(-1)': logRounded(-1), 'log1p(-2)': log1p(-2), 'log2(-1)': log2(-1),
    'log10(-1)': log10(-1), 'pow(-2, 0.5)': pow(-2, 0.5), 'pow(-1, -2.5)': pow(-1, -2.5), 'pow(-0.5, 1e-300)': pow(-0.5, 1e-300),
    'sin(Infinity)': sin(Infinity), 'sin(-Infinity)': sin(-Infinity), 'cos(Infinity)': cos(Infinity), 'cos(-Infinity)': cos(-Infinity),
    'sin(NaN)': sin(NaN), 'cos(NaN)': cos(NaN), 'powerOfTwo(0.5)': powerOfTwo(0.5),
  };
  for (const [what, value] of Object.entries(made)) assert.equal(hexOf(value), hexOf(NaN), what);
  assert.equal(hexOf(NaN), '7ff8000000000000');
});

/** The double whose high and low 32 bits are these. */
const fromWords = (high, low) => {
  WORD.setUint32(0, high >>> 0);
  WORD.setUint32(4, low >>> 0);
  return WORD.getFloat64(0);
};

test('expOfNonPositive answers exp\'s bits at every branch edge, in every binade and on a kernel\'s arguments', () => {
  let checked = 0;
  const mismatches = [];
  const same = x => {
    checked++;
    const expected = exp(x);
    const value = expOfNonPositive(x);
    if (!Object.is(value, expected) && mismatches.length < 8) mismatches.push(`${x} (${hexOf(x)}): ${hexOf(value)}, exp ${hexOf(expected)}`);
  };
  // What is not at or below 0 is exp's own answer.
  for (const x of [0, -0, -Infinity, Infinity, NaN, 5e-324, 1e-300, 0.25, 1, 2, 709.782712893384, 709.7827128933841, 1e308]) same(x);
  // Each magnitude exp branches at (the high words it compares with a low word of 0, the overflow and underflow
  // bounds), with 256 neighbours on each side, as an argument below 0 and above it.
  const edges = [
    fromWords(0x3e300000, 0), fromWords(0x3fd62e42, 0), fromWords(0x3fd62e43, 0), fromWords(0x3ff0a2b2, 0),
    fromWords(0x40862e42, 0), 709.782712893384, 745.1332191019411, 745.1332191019412,
  ];
  for (const edge of edges) {
    for (let step = -256; step <= 256; step++) {
      const magnitude = stepped(edge, step);
      same(-magnitude);
      same(magnitude);
    }
  }
  // Where the reduction's k = trunc(x / ln 2 - 1/2) changes, for every k an argument reaches, the power of two's
  // move into the subnormal range among them (k = -1022).
  const invLn2 = 1.44269504088896338700e+00;
  for (let k = -1076; k <= -1; k++) {
    const boundary = -((-k - 0.5) / invLn2);
    for (let step = -64; step <= 64; step++) same(-stepped(-boundary, step));
  }
  const rng = makeStream(15);
  // Every binade of |x| from 2^-1022 to 2^9 and the subnormal numbers below them, the mantissa drawn, as far as exp
  // is above 0; densest where exp reduces.
  for (let i = 0; i < 1024; i++) same(-fromWords(rng.u32() & 0xfffff, rng.u32()));
  for (let e = -1022; e <= 9; e++) {
    const draws = e < -28 ? 128 : 16384;
    for (let i = 0; i < draws; i++) {
      const magnitude = fromWords(((e + 1023) << 20) | (rng.u32() & 0xfffff), rng.u32());
      if (magnitude <= 745.2) same(-magnitude);
    }
  }
  for (let i = 0; i < 400_000; i++) same(-rng.unit() * 746);
  // The density plot's arguments: -u²/2 for u = (x - s) / h, a float32 support and an evaluation grid padded by 3 h.
  const support = Float32Array.from({ length: 2000 }, () => (rng.unit() + rng.unit() + rng.unit() - 1.5) * 2);
  for (const h of [0.2, 0.013, 1.7]) {
    for (let i = 0; i < 100; i++) {
      const xi = -3 - 3 * h + i * ((6 + 6 * h) / 99);
      for (let k = 0; k < support.length; k++) {
        const u = (xi - support[k]) / h;
        same(-0.5 * u * u);
      }
    }
  }
  assert.deepEqual(mismatches, [], `expOfNonPositive differs from exp at ${mismatches.length} of ${checked} arguments`);
  assert.ok(checked > 1_500_000, `${checked} arguments`);
});

test('pow has the special values of C99', () => {
  const z = (value, expected, what) => assert.ok(Object.is(value, expected) || (Number.isNaN(expected) && Number.isNaN(value)), `${what}: ${value}`);
  for (const x of [0, -0, 2, -2, 0.5, Infinity, -Infinity, NaN]) {
    z(pow(x, 0), 1, `${x} ** 0`);
    z(pow(x, -0), 1, `${x} ** -0`);
  }
  for (const y of [0, 3, -2.5, Infinity, -Infinity, NaN]) z(pow(1, y), 1, `1 ** ${y}`);
  z(pow(NaN, 1), NaN, 'NaN ** 1');
  z(pow(2, NaN), NaN, '2 ** NaN');
  z(pow(-1, Infinity), 1, '(-1) ** Infinity');
  z(pow(-1, -Infinity), 1, '(-1) ** -Infinity');
  z(pow(1.5, Infinity), Infinity, '|x| > 1 to Infinity');
  z(pow(-1.5, -Infinity), 0, '|x| > 1 to -Infinity');
  z(pow(0.5, Infinity), 0, '|x| < 1 to Infinity');
  z(pow(-0.5, -Infinity), Infinity, '|x| < 1 to -Infinity');
  z(pow(0, 3), 0, '+0 to an odd integer');
  z(pow(-0, 3), -0, '-0 to an odd integer');
  z(pow(-0, 2), 0, '-0 to an even integer');
  z(pow(-0, 0.5), 0, '-0 to a half');
  z(pow(0, -3), Infinity, '+0 to a negative odd integer');
  z(pow(-0, -3), -Infinity, '-0 to a negative odd integer');
  z(pow(-0, -2), Infinity, '-0 to a negative even integer');
  z(pow(Infinity, 0.1), Infinity, 'Infinity to a positive power');
  z(pow(Infinity, -0.1), 0, 'Infinity to a negative power');
  z(pow(-Infinity, 3), -Infinity, '-Infinity to an odd integer');
  z(pow(-Infinity, 2), Infinity, '-Infinity to an even integer');
  z(pow(-Infinity, -3), -0, '-Infinity to a negative odd integer');
  z(pow(-2, 0.5), NaN, 'a negative base to a power that is not an integer');
  z(pow(-2, 3), -8, 'a negative base to an odd integer');
  z(pow(-2, 2 ** 53), Infinity, 'a negative base to a huge even integer');
  z(pow(-2, -(2 ** 52 + 1)), -0, 'a negative base to a huge odd integer');
  z(pow(2, 1024), Infinity, 'overflow');
  z(pow(-2, 1025), -Infinity, 'overflow with the sign of an odd power');
  z(pow(2, -1075), 0, 'underflow');
  z(pow(-2, -1075), -0, 'underflow with the sign of an odd power');
  z(pow(2, -1074), 5e-324, 'the least subnormal');
  z(pow(1 + 2 ** -52, 2 ** 70), Infinity, 'a base just above 1 to a power above 2^64');
  z(pow(1 - 2 ** -53, 2 ** 70), 0, 'a base just below 1 to a power above 2^64');
  // Above 2^31 but below 2^64, a base within 2^-20 of 1 has a power a double holds.
  assert.ok(ulpsFrom(pow(1 - 2 ** -53, 2 ** 62), exactPow(1 - 2 ** -53, 2 ** 62)) < 1, 'a base just below 1 to 2^62');
  // Both are a negative base to an odd integer: the sign is the base's for every |y|.
  for (const y of [3, -3, 2 ** 52 + 1]) {
    for (const x of [-3, -0.75, -1e-5]) assert.ok(Object.is(pow(x, y), -pow(-x, y)), `(${x}) ** ${y}`);
  }
  for (const y of [2, -4, 2 ** 52]) {
    for (const x of [-3, -0.75, -1e-5]) assert.ok(Object.is(pow(x, y), pow(-x, y)), `(${x}) ** ${y}`);
  }
});

test('what is exact is exact: logarithms of powers, integer powers, cube roots of cubes', () => {
  for (let k = -1074; k <= 1023; k++) {
    assert.equal(log2(powerOfTwo(k)), k, `log2(2^${k})`);
    assert.equal(pow(2, k), powerOfTwo(k), `pow(2, ${k})`);
  }
  // The powers of ten a double holds exactly: up to 10^22.
  let ten = 1;
  for (let k = 0; k <= 22; k++, ten *= 10) {
    assert.equal(log10(ten), k, `log10(10^${k})`);
    assert.equal(pow(10, k), ten, `pow(10, ${k})`);
  }
  // fdlibm's integer guarantee: an integer to an integer power is exact when the double holds it.
  for (const base of [3, 5, 7, -3, 11, 13]) {
    let power = 1;
    for (let k = 0; Math.abs(power) <= 2 ** 53; k++, power *= base) assert.equal(pow(base, k), power, `pow(${base}, ${k})`);
  }
  for (let k = 1; k < 208063; k += 1 + (k >> 6)) {
    assert.equal(cbrt(k * k * k), k, `cbrt(${k}^3)`);
    assert.equal(cbrt(-(k * k * k)), -k, `cbrt(-${k}^3)`);
  }
  for (let k = -358; k <= 341; k++) assert.equal(cbrt(powerOfTwo(3 * k)), powerOfTwo(k), `cbrt(2^${3 * k})`);
});

/**
 * An argument of `sin` or `cos`: on the kernel's interval, in the first turns, out to the medium reduction's end
 * (about 2^20 · π/2), beyond it, near a multiple of π/2, and out to 2^1000.
 */
function trigDraw(rng) {
  const kind = rng.below(6);
  if (kind === 0) return (rng.unit() - 0.5) * 1.6;
  if (kind === 1) return (rng.unit() - 0.5) * 20;
  if (kind === 2) return (rng.unit() - 0.5) * 3.3e6;
  if (kind === 3) return (rng.unit() - 0.5) * 2 ** (21 + rng.below(980));
  if (kind === 4) return stepped((1 + rng.below(2 ** 24)) * (Math.PI / 2), rng.below(7) - 3);
  return stepped(2 ** rng.below(990) * (1 + rng.below(1024)) * (Math.PI / 2), rng.below(7) - 3);
}

test('each function is under one unit in the last place from the true value', () => {
  const rng = makeStream(11);
  const draws = {
    exp: () => [(rng.unit() - 0.5) * 1380, (rng.unit() - 0.5) * 4, (rng.unit() - 0.5) * 1e-6][rng.below(3)],
    log: () => [rng.unit() * 4, rng.unit() * 1e6, 1 + (rng.unit() - 0.5) * 1e-5, rng.unit() * 1e-250][rng.below(4)],
    log1p: () => [rng.unit() * 5 - 0.999, rng.unit() * 1e5, (rng.unit() - 0.5) * 1e-6, Math.fround(rng.unit() * 3e4)][rng.below(4)],
    expm1: () => [(rng.unit() - 0.05) * 600, (rng.unit() - 0.5) * 2, (rng.unit() - 0.5) * 1e-6, rng.unit() * 12][rng.below(4)],
    log2: () => [rng.unit() * 4, rng.unit() * 1e6, 1 + (rng.unit() - 0.5) * 1e-5, rng.unit() * 1e-250][rng.below(4)],
    log10: () => [rng.unit() * 10, rng.unit() * 1e12, 1 + (rng.unit() - 0.5) * 1e-5, rng.unit() * 1e-250][rng.below(4)],
    cbrt: () => [(rng.unit() - 0.5) * 16, rng.unit(), (rng.unit() - 0.5) * 1e9, rng.unit() * 1e-250][rng.below(4)],
    sin: () => trigDraw(rng),
    cos: () => trigDraw(rng),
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

test('pow is within one unit in the last place from the true power', () => {
  const rng = makeStream(14);
  // Its uses: powers of 2 and of 10, n^−0.2, x^2.4 on [0, 1], (1 − s)^rows; and any base to any power.
  const draws = [
    () => [2, (rng.unit() - 0.5) * 2000],
    () => [10, (rng.unit() - 0.5) * 600],
    () => [1 + rng.unit() * 1e7, -0.2],
    () => [rng.unit(), 2.4],
    () => [1 - rng.unit() * 1e-3, 1 + rng.below(1e8)],
    () => [rng.unit() * 1e3, (rng.unit() - 0.5) * 20],
    () => [1 + (rng.unit() - 0.5) * 1e-6, (rng.unit() - 0.5) * 1e9],
  ];
  let worst = 0;
  for (let i = 0; i < 700; i++) {
    const [x, y] = draws[i % draws.length]();
    const value = pow(x, y);
    if (x === 0 || value === 0 || !Number.isFinite(value) || value < 1e-290 || value === 1) continue;
    worst = Math.max(worst, ulpsFrom(value, exactPow(x, y)));
  }
  assert.ok(worst < 1, `at most ${worst} units in the last place from the truth`);
  assert.ok(worst > 0.4, `the draws reach its hard cases (${worst})`);
});

/**
 * Where `logRounded` is checked: doubles over the whole range (one in four subnormal), counts and products of two
 * counts (what a statistic of cells takes the logarithm of), the 800 doubles around 1 (where `f − f²/2` lands on a
 * halfway point and only `f³/3` decides), every power of two and the double below it, and the arguments of `log`'s
 * reference vectors.
 */
function logRoundedDraws() {
  const rng = makeStream(16);
  const draws = [];
  for (let i = 0; i < 2000; i++) {
    const bits = (BigInt(rng.u32() & 0x7fffffff) << 32n) | BigInt(rng.u32());
    WORD.setBigUint64(0, i % 4 === 0 ? bits & ((1n << 52n) - 1n) : bits);
    const x = WORD.getFloat64(0);
    if (Number.isFinite(x) && x > 0) draws.push(x);
  }
  for (let i = 0; i < 1000; i++) {
    const count = 1 + rng.below(3_000_000);
    draws.push(count, count * (1 + rng.below(3_000_000)));
  }
  for (let step = 1; step <= 400; step++) draws.push(stepped(1, step), stepped(1, -step));
  for (let k = -1074; k <= 1023; k++) {
    draws.push(powerOfTwo(k));
    if (k > -1074) draws.push(stepped(powerOfTwo(k), -1));
  }
  draws.push(...REFERENCE.functions.log.map(([x]) => doubleOf(x)).filter(x => Number.isFinite(x) && x > 0));
  // The logarithm of 1 is 0 exactly (above).
  return draws.filter(x => x !== 1);
}

test('logRounded is the double nearest the true logarithm, the halfway cases too', () => {
  let logOff = 0;
  const draws = logRoundedDraws();
  for (const x of draws) {
    const truth = EXACT.log(x);
    assert.ok(isNearest(logRounded(x), truth), `logRounded(${x}) = ${logRounded(x)} is the double nearest the logarithm`);
    if (!isNearest(log(x), truth)) logOff++;
  }
  // log, within one unit, is not the nearest on some of them: the draws tell the two apart.
  assert.ok(logOff > 0, `log is not the nearest on ${logOff} of ${draws.length}`);

  // Each hard case's logarithm is within 2^−50 of the spacing of doubles from a halfway point: no estimate decides it.
  assert.equal(LOG_HARD_CASES.x.length, 128);
  for (const hex of LOG_HARD_CASES.x) {
    const x = doubleOf(hex);
    const truth = EXACT.log(x);
    const value = logRounded(x);
    assert.ok(isNearest(value, truth), `logRounded(${x}) = ${value} is the double nearest the logarithm`);
    assert.ok(ulpsFromHalfway(value, truth) < 2 ** -50, `the logarithm of ${x} is near a halfway point`);
  }
});

test('sin and cos: their edges, what is exact, their symmetries and their order', () => {
  assert.ok(Object.is(sin(0), 0));
  assert.ok(Object.is(sin(-0), -0));
  assert.equal(cos(0), 1);
  assert.equal(cos(-0), 1);
  for (const x of [Infinity, -Infinity, NaN]) {
    assert.ok(Number.isNaN(sin(x)), `sin(${x})`);
    assert.ok(Number.isNaN(cos(x)), `cos(${x})`);
  }
  // Below 2^−26 the sine rounds to its argument and below 2^−27 · √2 the cosine to 1, subnormal arguments among them.
  for (const x of [5e-324, 2.2250738585072014e-308, 1e-300, 1e-20, 1.4901161193847656e-8, fromWords(0x3e4fffff, 0xffffffff)]) {
    assert.equal(sin(x), x, `sin(${x})`);
    assert.ok(Object.is(sin(-x), -x), `sin(-${x})`);
  }
  for (const x of [5e-324, 1e-300, 1e-20, fromWords(0x3e46a09d, 0xffffffff)]) assert.equal(cos(x), 1, `cos(${x})`);
  // The doubles nearest π/2, π and 2π: what is left of the multiple, under one unit in the last place.
  assert.equal(sin(Math.PI), 1.2246467991473532e-16);
  assert.equal(cos(Math.PI), -1);
  assert.equal(cos(Math.PI / 2), 6.123233995736766e-17);
  assert.equal(sin(Math.PI / 2), 1);
  assert.equal(sin(2 * Math.PI), -2.4492935982947064e-16);
  // The hardest reduction a double has (Muller, "Elementary Functions", the nearest a double comes to a multiple of π/2), and the largest double.
  assert.equal(cos(6381956970095103 * 2 ** 797), -4.687165924254628e-19);
  assert.equal(sin(1.7976931348623157e308), 0.004961954789184062);
  assert.equal(cos(1.7976931348623157e308), -0.9999876894265599);
  assert.equal(sin(1e22), -0.8522008497671888);

  const rng = makeStream(16);
  for (let i = 0; i < 20000; i++) {
    const x = trigDraw(rng);
    assert.ok(Object.is(sin(-x), -sin(x)), `sin(-${x}) is -sin(${x})`);
    assert.ok(Object.is(cos(-x), cos(x)), `cos(-${x}) is cos(${x})`);
  }
  // Rising and falling where they do: the sine on [0, π/2] (and so, odd, on [−π/2, 0]), the cosine on [0, π].
  for (let run = 0; run < 400; run++) {
    const sinStart = 1e-9 + rng.unit() * 1.55;
    const cosStart = 0.02 + rng.unit() * 3.1;
    let sinBefore = sin(sinStart);
    let cosBefore = cos(cosStart);
    for (let step = 1; step <= 64; step++) {
      const s = sin(stepped(sinStart, step));
      const c = cos(stepped(cosStart, step));
      assert.ok(s >= sinBefore, `sin keeps the order at ${stepped(sinStart, step)}`);
      assert.ok(c <= cosBefore, `cos keeps the order at ${stepped(cosStart, step)}`);
      sinBefore = s;
      cosBefore = c;
    }
  }
});

test('the kernels of an angle held to more than a double are within one unit in the last place, and sin and cos at a tail of 0', () => {
  const rng = makeStream(18);
  let worst = 0;
  for (let i = 0; i < 3000; i++) {
    const x = (rng.unit() - 0.5) * (i % 3 === 0 ? 1e-6 : 1.5707963267948966);
    // A tail below half a unit in the last place of the head, of either sign.
    const tail = (rng.unit() - 0.5) * Math.abs(x) * 2 ** -53;
    const truth = fixedOf(x) + fixedOf(tail);
    const s = sinOfReduced(x, tail);
    const c = cosOfReduced(x, tail);
    if (s !== 0) worst = Math.max(worst, ulpsFrom(s, exactSin(truth)));
    worst = Math.max(worst, ulpsFrom(c, exactCos(truth)));
    assert.ok(Object.is(sinOfReduced(x, 0), sin(x)) && Object.is(cosOfReduced(x, 0), cos(x)), `at ${x} with no tail`);
  }
  assert.ok(worst < 1, `at most ${worst} units in the last place from the true sine and cosine of the angle`);
});

test('sin and cos are within one unit in the last place of the engine\'s own on a dense grid', () => {
  /** The units in the last place between two doubles of one sign, by their bits. */
  const ulpsApart = (a, b) => {
    if (Object.is(a, b)) return 0;
    WORD.setFloat64(0, a);
    const bitsA = WORD.getBigInt64(0);
    WORD.setFloat64(0, b);
    const bitsB = WORD.getBigInt64(0);
    return Number(bitsA > bitsB ? bitsA - bitsB : bitsB - bitsA);
  };
  let worst = 0;
  let checked = 0;
  // Every 2^−12 over the first 64 turns, then each binade of the magnitude to 2^1000.
  for (let x = -402; x <= 402; x += 2 ** -12) {
    if (Math.sign(sin(x)) === Math.sign(Math.sin(x))) worst = Math.max(worst, ulpsApart(sin(x), Math.sin(x)));
    worst = Math.max(worst, ulpsApart(cos(x), Math.cos(x)));
    checked++;
  }
  const rng = makeStream(17);
  for (let e = -30; e <= 1000; e++) {
    for (let i = 0; i < 64; i++) {
      const x = (1 + rng.unit()) * 2 ** e;
      worst = Math.max(worst, ulpsApart(sin(x), Math.sin(x)), ulpsApart(cos(x), Math.cos(x)));
      checked++;
    }
  }
  assert.ok(worst <= 1, `at most ${worst} units in the last place from Math.sin and Math.cos over ${checked} arguments`);
});

test('the exponent of every double and every power of two, from the bits', () => {
  for (let k = -1074; k <= 1023; k++) {
    const power = powerOfTwo(k);
    assert.equal(exponentOf(power), k, `the exponent of 2^${k}`);
    assert.equal(exponentOf(-power), k, `the exponent of -2^${k}`);
    if (k > -1074) assert.equal(exponentOf(stepped(power, -1)), k - 1, `the exponent just below 2^${k}`);
    assert.equal(Math.log2(power), k, `2^${k} is the power Math.log2 names`);
  }
  let power = 1;
  for (let k = 0; k <= 1023; k++, power *= 2) assert.equal(powerOfTwo(k), power);
  power = 1;
  for (let k = 0; k >= -1074; k--, power /= 2) assert.equal(powerOfTwo(k), power);
  assert.equal(powerOfTwo(1024), Infinity);
  assert.equal(powerOfTwo(-1075), 0);
  assert.equal(powerOfTwo(Infinity), Infinity);
  assert.equal(powerOfTwo(-Infinity), 0);
  assert.ok(Number.isNaN(powerOfTwo(0.5)));
  assert.ok(Number.isNaN(powerOfTwo(NaN)));

  // Every double: the exponent its bits hold, a subnormal one by the length of its mantissa.
  const rng = makeStream(15);
  for (let i = 0; i < 20000; i++) {
    const bits = (BigInt(rng.u32()) << 32n) | BigInt(rng.u32());
    // One in four drawn subnormal.
    const word = i % 4 === 0 ? bits & ((1n << 52n) - 1n) : bits;
    WORD.setBigUint64(0, word);
    const x = WORD.getFloat64(0);
    if (!Number.isFinite(x) || x === 0) continue;
    const biased = Number((word >> 52n) & 0x7ffn);
    const expected = biased === 0 ? -1075 + (word & ((1n << 52n) - 1n)).toString(2).length : biased - 1023;
    assert.equal(exponentOf(x), expected, `the exponent of ${x}`);
    assert.ok(powerOfTwo(expected) <= Math.abs(x) && Math.abs(x) < 2 * powerOfTwo(expected), `2^e <= |${x}| < 2^(e+1)`);
  }
  assert.equal(exponentOf(0), -Infinity);
  assert.equal(exponentOf(-0), -Infinity);
  assert.equal(exponentOf(Infinity), Infinity);
  assert.equal(exponentOf(-Infinity), Infinity);
  assert.ok(Number.isNaN(exponentOf(NaN)));
  assert.equal(exponentOf(1.7976931348623157e308), 1023);
  assert.equal(exponentOf(65504.000000001), 15);
  assert.equal(exponentOf(0.1), -4);
});

test('neighbouring doubles keep their order', () => {
  const rng = makeStream(12);
  const starts = {
    exp: () => (rng.unit() - 0.5) * 80,
    log: () => rng.unit() * 50 + 1e-3,
    log1p: () => rng.unit() * 2e4 + 1e-9,
    expm1: () => rng.unit() * 20 + 1e-9,
    log2: () => rng.unit() * 50 + 1e-3,
    log10: () => rng.unit() * 1e4 + 1e-3,
    cbrt: () => rng.unit() * 1e6 + 1e-9,
  };
  for (const [name, f] of Object.entries(RISING)) {
    for (let run = 0; run < 200; run++) {
      const start = Math.abs(starts[name]());
      const sign = (name === 'exp' || name === 'cbrt') && run % 2 === 1 ? -1 : 1;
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

test('log1pFloat32 is log1p rounded to a float32, every bit of it, on the borders of rounding too', () => {
  const rng = makeStream(16);
  const check = x => assert.ok(Object.is(log1pFloat32(x), Math.fround(log1p(x))), `at ${x}`);
  for (const x of [0, -0, 1, -1, -2, NaN, Infinity, -Infinity, 5e-324, 1.7976931348623157e308, 2 ** 53, 0.015625, stepped(0.015625, -1)]) check(x);
  const draws = [
    // A count scaled to a cell's total, as a matrix is logged; every size of double; below 0.
    () => (1 + rng.below(40)) * Math.fround(1e4 / (1 + rng.below(60000))),
    () => rng.unit() * 2 ** (rng.below(200) - 70),
    () => -rng.unit(),
  ];
  for (let i = 0; i < 60000; i++) check(draws[i % 3]());
  // Logarithms at the middle of two neighbouring float32, where a bound too narrow would round to the wrong one.
  for (let i = 0; i < 20000; i++) {
    const value = Math.fround(0.0156 * 2 ** (rng.unit() * 11));
    const middle = value + 2 ** (exponentOf(value) - 24);
    for (const step of [-2, -1, 0, 1, 2]) check(stepped(expm1(middle), step));
  }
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

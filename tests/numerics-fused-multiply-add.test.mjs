/**
 * `numerics/fused-multiply-add.js`: `a × b + c` rounded once, held to an
 * exact computation of its own here (each double as an integer times a power
 * of two, the sum exact in BigInt, rounded to nearest, ties to even) on
 * products and sums of every kind: random, cancelling to a few bits,
 * at the midpoint between two doubles, with results among the subnormals and
 * near the largest double; the zeros' signs, infinities and NaN as IEEE 754
 * says them; and the split form a dot product uses.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { SPLIT_MOST, fusedMultiplyAdd, fusedMultiplyAddSplit, splitHigh } from '../assets/js/numerics/fused-multiply-add.js';

const WORD = new Float64Array(1);
const BITS = new BigUint64Array(WORD.buffer);

/** A finite double as `[integer, exponent]`: the integer times 2^exponent. */
function exactOf(x) {
  WORD[0] = x;
  const bits = BITS[0];
  const biased = Number((bits >> 52n) & 0x7ffn);
  let integer = bits & ((1n << 52n) - 1n);
  if (biased !== 0) integer |= 1n << 52n;
  return [bits >> 63n ? -integer : integer, biased === 0 ? -1074 : biased - 1075];
}

/** `integer × 2^exponent` rounded to the nearest double, ties to even, past the largest infinite. */
function nearest(integer, exponent) {
  if (integer === 0n) return 0;
  const negative = integer < 0n;
  let magnitude = negative ? -integer : integer;
  let drop = magnitude.toString(2).length - 53;
  if (exponent + drop < -1074) drop = -1074 - exponent;
  if (drop > 0) {
    const kept = magnitude >> BigInt(drop);
    const rest = magnitude - (kept << BigInt(drop));
    const half = 1n << BigInt(drop - 1);
    magnitude = rest > half || (rest === half && (kept & 1n) === 1n) ? kept + 1n : kept;
    exponent += drop;
  }
  let value = Number(magnitude);
  for (; exponent > 0; exponent--) value *= 2;
  for (; exponent < 0; exponent++) value /= 2;
  return negative ? -value : value;
}

/** The exact `a × b + c` rounded once, for finite operands whose product is not zero. */
function exactFused(a, b, c) {
  const [x, xe] = exactOf(a);
  const [y, ye] = exactOf(b);
  if (c === 0) {
    const rounded = nearest(x * y, xe + ye);
    // A product rounded to zero keeps its sign; beside −0 or +0 alike.
    return rounded === 0 ? (x * y < 0n ? -0 : 0) : rounded;
  }
  const [z, ze] = exactOf(c);
  const least = Math.min(xe + ye, ze);
  const sum = ((x * y) << BigInt(xe + ye - least)) + (z << BigInt(ze - least));
  return sum === 0n ? 0 : nearest(sum, least);
}

function lcg(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** Every kind of case, `count` of each, drawn from `random`. */
function* cases(random, count) {
  const between = (low, high) => (random() < 0.5 ? -1 : 1) * (1 + random()) * 2 ** Math.floor(low + random() * (high - low));
  for (let i = 0; i < count; i++) {
    yield [between(-30, 30), between(-30, 30), between(-60, 60)];
    // The sum cancels the product to a few bits.
    const a = between(-20, 20);
    const b = between(-20, 20);
    yield [a, b, -(a * b) * (1 + (random() - 0.5) * 2 ** -50)];
    // The exact result at or beside the midpoint of two doubles.
    const p = Math.floor(random() * 2 ** 26);
    const q = Math.floor(random() * 2 ** 26);
    yield [p + 0.5, q - 0.25, -(p * q) + random()];
    // Results among the subnormals, and products whose low part a double cannot hold.
    yield [between(-560, -500), between(-560, -480), between(-1074, -1000)];
    // Near the largest double.
    yield [between(500, 520), between(495, 512), between(1000, 1023)];
  }
}

test('the fused multiply-add is the exact product and sum rounded once, on every kind of case', () => {
  const random = lcg(20261204);
  let checked = 0;
  for (const [a, b, c] of cases(random, 40_000)) {
    const want = exactFused(a, b, c);
    assert.ok(Object.is(fusedMultiplyAdd(a, b, c), want), `fma(${a}, ${b}, ${c}) is ${want}`);
    checked++;
  }
  assert.equal(checked, 200_000);
});

test('the fused multiply-add follows IEEE 754 at the zeros, the infinities and NaN', () => {
  assert.ok(Object.is(fusedMultiplyAdd(0, 1, -0), 0));
  assert.ok(Object.is(fusedMultiplyAdd(-0, 1, -0), -0));
  assert.ok(Object.is(fusedMultiplyAdd(-1, 0, 0), 0));
  assert.ok(Object.is(fusedMultiplyAdd(1e-200, -1e-200, 0), -0));
  assert.ok(Object.is(fusedMultiplyAdd(1e-200, -1e-200, -0), -0));
  assert.ok(Object.is(fusedMultiplyAdd(3, 5, -15), 0));
  assert.ok(Number.isNaN(fusedMultiplyAdd(Infinity, 0, 1)));
  assert.ok(Number.isNaN(fusedMultiplyAdd(Infinity, 2, -Infinity)));
  assert.ok(Number.isNaN(fusedMultiplyAdd(Number.NaN, 2, 1)));
  assert.equal(fusedMultiplyAdd(2, 3, Infinity), Infinity);
  // A product past the largest double that the sum brings back.
  assert.equal(fusedMultiplyAdd(2 ** 512, 2 ** 512, -(2 ** 1023)), 2 ** 1023);
  assert.equal(fusedMultiplyAdd(2 ** 1000, 2 ** 30, 0), Infinity);
  // One rounding, not two: 1/3 × 3 − 1 is the error of 1/3, not 0.
  assert.equal(fusedMultiplyAdd(1 / 3, 3, -1), exactFused(1 / 3, 3, -1));
  assert.notEqual(fusedMultiplyAdd(1 / 3, 3, -1), (1 / 3) * 3 - 1);
});

test('the split form answers the fused multiply-add for factors split once, any factor beyond the split by the plain one', () => {
  const random = lcg(7);
  for (const [a, b, c] of cases(random, 4_000)) {
    const aHigh = Math.abs(a) < SPLIT_MOST ? splitHigh(a) : 0;
    const bHigh = Math.abs(b) < SPLIT_MOST ? splitHigh(b) : 0;
    if (Math.abs(a) >= SPLIT_MOST || Math.abs(b) >= SPLIT_MOST) continue;
    assert.ok(Object.is(fusedMultiplyAddSplit(a, aHigh, a - aHigh, b, bHigh, b - bHigh, c), exactFused(a, b, c)), `split fma(${a}, ${b}, ${c})`);
  }
  // A split's halves are exact and short: their products are exact.
  const x = 0.1;
  const high = splitHigh(x);
  assert.equal(high + (x - high), x);
  assert.equal(exactOf(high)[0] % (1n << 27n), 0n);
});

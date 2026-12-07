/**
 * @fileoverview IEEE 754's fused multiply-add: `a × b + c` rounded once, to
 * the nearest double (ties to even), the same bits in every engine.
 *
 * JavaScript rounds `a * b + c` twice, after the product and after the sum,
 * and no engine fuses them. A compiled library may: a C loop built for a
 * processor with a fused instruction (arm64, where a compiler contracts
 * `s += x * y` by default) rounds each update once, so its sums differ in
 * their last bits from the same loop rounded twice. pandas' correlation
 * (`_libs/algos.pyx` `nancorr`) is such a loop in the wheels for arm64, the
 * reference scanpy's dendrogram is held to (`numerics/hierarchy.js`):
 * `fusedMultiplyAdd` is what makes that loop's bits here.
 *
 * It is exact by construction, from operations IEEE 754 rounds the same
 * way everywhere (`+ − ×`, comparisons, the bits of a double):
 *
 * - the product as two doubles whose sum is it exactly (Dekker's product,
 *   the factors split by Veltkamp's constant 2^27 + 1);
 * - the three doubles summed with one rounding (Boldo and Melquiond's
 *   correctly rounded sum of three: two exact sums, the low parts added
 *   rounded to odd, then the high part and that added rounded to nearest;
 *   "Emulation of FMA and correctly rounded sums: proved algorithms using
 *   rounding to odd", IEEE Trans. Computers 57(4), 2008). Rounding to odd
 *   is the sum rounded to nearest, moved to its odd neighbour where it was
 *   inexact and landed on an even one.
 *
 * Those identities need the factors' split and the product's low part to
 * neither overflow nor underflow: a product of magnitude in
 * [2^-969, 2^1000) of factors under 2^995, beside an addend under 2^1000.
 * Any other finite case (a product near the subnormals or the largest
 * doubles) is computed in integers: the three values as integer multiples
 * of powers of two, summed exactly and rounded once. A zero factor, an
 * infinite or a missing value answers what `a * b + c` answers, which is
 * the fused value there (the product is then exact).
 *
 * Reference: `tests/numerics-fused-multiply-add.test.mjs` holds it to an
 * exact rational computation of its own on random, tied, cancelling,
 * subnormal and overflowing cases.
 *
 * @module numerics/fused-multiply-add
 */

/** Veltkamp's splitting constant for a 53-bit significand: 2^27 + 1. */
const SPLITTER = 134217729;
/** Below this a factor's split cannot overflow. */
const FACTOR_MOST = 2 ** 995;
/** At least this, a product's low part is a double (Dekker's product does not underflow). */
const PRODUCT_LEAST = 2 ** -969;
/** Below this the product and the addend sum without overflow. */
const TERM_MOST = 2 ** 1000;

const WORD = new Float64Array(1);
const HALVES = new Uint32Array(WORD.buffer);
/** Which half of `HALVES` holds a double's low bits: by the byte order of the machine. */
const LOW = new Uint8Array(new Float64Array([1]).buffer)[7] === 0x3f ? 0 : 1;
const HIGH = 1 - LOW;

/**
 * `x + y` rounded to odd: rounded to nearest, then, where that was inexact
 * and its last bit is 0, its neighbour on the side of the exact sum.
 *
 * @param {number} x
 * @param {number} y
 * @returns {number}
 */
function sumRoundedToOdd(x, y) {
  const r = x + y;
  const back = r - x;
  const error = (x - (r - back)) + (y - back);
  if (error === 0) return r;
  WORD[0] = r;
  if ((HALVES[LOW] & 1) === 1) return r;
  // The last bit is 0 (r is not 0: a sum rounded to 0 is exact): one step of the significand away from zero where
  // the exact sum lies further from zero than r, else toward it.
  if ((error > 0) === (r > 0)) {
    HALVES[LOW] += 1;
  } else if (HALVES[LOW] === 0) {
    HALVES[LOW] = 0xffffffff;
    HALVES[HIGH] -= 1;
  } else {
    HALVES[LOW] -= 1;
  }
  return WORD[0];
}

/**
 * A finite nonzero double as `significand × 2^exponent`, the significand
 * an integer (signed).
 *
 * @param {number} x
 * @returns {{significand: bigint, exponent: number}}
 */
function integerParts(x) {
  WORD[0] = x;
  const high = HALVES[HIGH];
  const biased = (high >>> 20) & 0x7ff;
  let significand = (BigInt(high & 0xfffff) << 32n) | BigInt(HALVES[LOW]);
  let exponent = -1074;
  if (biased !== 0) {
    significand |= 1n << 52n;
    exponent = biased - 1075;
  }
  return { significand: high >>> 31 === 1 ? -significand : significand, exponent };
}

/**
 * `significand × 2^exponent` rounded to the nearest double, ties to even.
 *
 * @param {bigint} significand
 * @param {number} exponent
 * @returns {number}
 */
function roundedDouble(significand, exponent) {
  if (significand === 0n) return 0;
  const negative = significand < 0n;
  let magnitude = negative ? -significand : significand;
  // Keep 53 bits, or as many as the subnormals hold at this exponent.
  let drop = magnitude.toString(2).length - 53;
  if (exponent + drop < -1074) drop = -1074 - exponent;
  if (drop > 0) {
    const shift = BigInt(drop);
    const kept = magnitude >> shift;
    const rest = magnitude - (kept << shift);
    const half = 1n << (shift - 1n);
    magnitude = rest > half || (rest === half && (kept & 1n) === 1n) ? kept + 1n : kept;
    exponent += drop;
  }
  // Exact: a significand of at most 53 bits times a power of two the result holds (or past the largest: infinite).
  const value = exponent > 971 ? Number(magnitude) * 2 ** 971 * 2 ** (exponent - 971) : Number(magnitude) * 2 ** exponent;
  return negative ? -value : value;
}

/**
 * The fused multiply-add of finite nonzero factors outside the fast path's
 * range, in integers.
 *
 * @param {number} a
 * @param {number} b
 * @param {number} c
 * @returns {number}
 */
function fusedInIntegers(a, b, c) {
  const x = integerParts(a);
  const y = integerParts(b);
  let product = x.significand * y.significand;
  let exponent = x.exponent + y.exponent;
  // Beside a zero the product alone is rounded, a product too small for a double to the zero of its sign.
  if (c === 0) return roundedDouble(product, exponent);
  const z = integerParts(c);
  let addend = z.significand;
  const least = Math.min(exponent, z.exponent);
  product <<= BigInt(exponent - least);
  addend <<= BigInt(z.exponent - least);
  exponent = least;
  const sum = product + addend;
  // An exact zero sum is +0 under rounding to nearest.
  return sum === 0n ? 0 : roundedDouble(sum, exponent);
}

/** A factor under this in magnitude splits exactly (`splitHigh`). */
export const SPLIT_MOST = FACTOR_MOST;

/**
 * The high half of `x`'s split (Veltkamp's): `x − splitHigh(x)` is the low
 * half, and each half's significand holds 26 bits or fewer, so the product
 * of two halves is exact. Exact for `|x|` under `SPLIT_MOST`.
 *
 * @param {number} x
 * @returns {number}
 */
export function splitHigh(x) {
  const t = SPLITTER * x;
  return t - (t - x);
}

/**
 * `high + low + c` rounded once, where `high + low` is a product exactly:
 * two exact sums, the low parts added rounded to odd, then the rest
 * rounded to nearest.
 */
function sumOfThree(high, low, c) {
  const u = low + c;
  let back = u - low;
  const uLow = (low - (u - back)) + (c - back);
  const s = high + u;
  back = s - high;
  const sLow = (high - (s - back)) + (u - back);
  return s + sumRoundedToOdd(sLow, uLow);
}

/**
 * `fusedMultiplyAdd(a, b, c)` with each factor split already (`aHigh =
 * splitHigh(a)`, `aLow = a − aHigh`; `b` likewise, each under `SPLIT_MOST`):
 * a dot product's factors are split once each, not once a product.
 *
 * @param {number} a
 * @param {number} aHigh
 * @param {number} aLow
 * @param {number} b
 * @param {number} bHigh
 * @param {number} bLow
 * @param {number} c
 * @returns {number}
 */
export function fusedMultiplyAddSplit(a, aHigh, aLow, b, bHigh, bLow, c) {
  const high = a * b;
  const product = high < 0 ? -high : high;
  if (product >= PRODUCT_LEAST && product < TERM_MOST && (c < 0 ? -c : c) < TERM_MOST) {
    return sumOfThree(high, ((aHigh * bHigh - high) + aHigh * bLow + aLow * bHigh) + aLow * bLow, c);
  }
  return fusedMultiplyAdd(a, b, c);
}

/**
 * `a × b + c` rounded once to the nearest double, ties to even: IEEE 754's
 * `fusedMultiplyAdd`, as a fused instruction answers it.
 *
 * @param {number} a
 * @param {number} b
 * @param {number} c
 * @returns {number}
 */
export function fusedMultiplyAdd(a, b, c) {
  const high = a * b;
  const product = high < 0 ? -high : high;
  if (
    product >= PRODUCT_LEAST && product < TERM_MOST && (c < 0 ? -c : c) < TERM_MOST &&
    (a < 0 ? -a : a) < FACTOR_MOST && (b < 0 ? -b : b) < FACTOR_MOST
  ) {
    // Dekker's product: high + low is a × b exactly.
    const aHigh = splitHigh(a);
    const bHigh = splitHigh(b);
    const aLow = a - aHigh;
    const bLow = b - bHigh;
    return sumOfThree(high, ((aHigh * bHigh - high) + aHigh * bLow + aLow * bHigh) + aLow * bLow, c);
  }
  // A zero, infinite or missing factor or addend: the product is exact (or not a number), so one rounding is the sum's.
  if (a === 0 || b === 0 || !Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c)) return high + c;
  return fusedInIntegers(a, b, c);
}

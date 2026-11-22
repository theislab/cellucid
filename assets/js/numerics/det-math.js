/**
 * @fileoverview Elementary functions that answer the same bits in every
 * engine: `exp`, `log`, `log1p`, `expm1`, `log2`, `log10`, `pow` and `cbrt`;
 * `expOfNonPositive`, `exp` for a hot loop whose argument is at or below 0;
 * `exponentOf` and `powerOfTwo` for the exponent of a double and the power
 * of two it names; and a table-driven power for a hot loop.
 *
 * An engine is free to compute `Math.exp`, `Math.log`, `Math.log1p`,
 * `Math.expm1`, `Math.log2`, `Math.log10`, `Math.pow`, `Math.cbrt` and `**`
 * its own way, and a build of one engine may fuse a multiplication and an
 * addition where another build cannot, so their last bit is not one value
 * everywhere. The functions here use only what IEEE 754 defines exactly
 * (`+ − × ÷`, `Math.sqrt`, `Math.abs`, comparisons, integer operations on the
 * bits of a double), one operation a rounding, so they are the same function
 * on every machine. A kernel program takes its elementary functions from
 * here and never from `Math` (`engine/README.md`, rule 5), and so do the
 * app's statistics and every numeric decision whose result is data.
 *
 * `exp`, `log`, `log1p`, `expm1`, `log2`, `log10`, `pow` and `cbrt` follow
 * FreeBSD's `msun` (`e_exp.c`, `e_log.c`, `s_log1p.c`, `s_expm1.c`,
 * `e_log2.c` and `e_log10.c` with `k_log.h`, `e_pow.c`, `s_cbrt.c`, of
 * release 14.1.0) statement for statement, each floating-point expression in
 * the order and grouping the C has, so each answers what that C answers when
 * it is built without fused operations: under one unit in the last place
 * from the true value (`pow` "nearly rounded", as its source says: within
 * one unit, and exact for an integer power of an integer that a double
 * holds). Their notice:
 *
 *   Copyright (C) 1993, 2004 by Sun Microsystems, Inc. All rights reserved.
 *
 *   Developed at SunSoft (SunPro), a Sun Microsystems, Inc. business.
 *   Permission to use, copy, modify, and distribute this software is freely
 *   granted, provided that this notice is preserved.
 *
 * (`s_cbrt.c` is SunPro's, optimized by Bruce D. Evans.)
 *
 * `exponentOf`, `powerOfTwo` and `tablePow` are the app's own. `tablePow` is
 * a logarithm and an exponential by table, in the manner of musl's `log` and
 * `exp` (a table on the leading bits of the mantissa, a short polynomial on
 * what is left), cut to the accuracy a float32 result needs. Its tables are
 * built here, when the module loads, with the `log` and `exp` above, so they
 * too are the same bits everywhere.
 *
 * Reference vectors and what they hold: `tests/numerics-det-math.test.mjs`.
 *
 * @module numerics/det-math
 */

const WORD = new Float64Array(1);
const HALVES = new Uint32Array(WORD.buffer);
/** Which half of `HALVES` holds a double's sign and exponent: by the byte order of the machine. */
const HIGH = new Uint8Array(new Float64Array([1]).buffer)[7] === 0x3f ? 1 : 0;
const LOW = 1 - HIGH;

/**
 * The high 32 bits of `x` (its sign, its exponent and the leading 20 bits of
 * its mantissa), as a signed integer.
 *
 * @param {number} x
 * @returns {number}
 */
export function highWord(x) {
  WORD[0] = x;
  return HALVES[HIGH] | 0;
}

/** The low 32 bits of `x`, unsigned. */
function lowWord(x) {
  WORD[0] = x;
  return HALVES[LOW];
}

/** `x` with its high 32 bits replaced. */
function withHighWord(x, high) {
  WORD[0] = x;
  HALVES[HIGH] = high;
  return WORD[0];
}

/** `x` with its low 32 bits replaced. */
function withLowWord(x, low) {
  WORD[0] = x;
  HALVES[LOW] = low;
  return WORD[0];
}

/** The double of these two halves. */
function fromWords(high, low) {
  HALVES[HIGH] = high;
  HALVES[LOW] = low;
  return WORD[0];
}

// ln 2 in two parts: the high part has 32 significant bits, so k · LN2_HI is exact for |k| < 2^21.
const LN2_HI = 6.93147180369123816490e-01;
const LN2_LO = 1.90821492927058770002e-10;
const INV_LN2 = 1.44269504088896338700e+00;
const TWO_54 = 1.80143985094819840000e+16;
/** Above it `exp` overflows; below `EXP_UNDERFLOW` it is 0. */
const EXP_OVERFLOW = 7.09782712893383973096e+02;
const EXP_UNDERFLOW = -7.45133219101941108420e+02;
const TWO_M1000 = 9.33263618503218878990e-302;
const TWO_1023 = 8.98846567431157953865e+307;

// ---------------------------------------------------------------------------
// exp (msun e_exp.c)
// ---------------------------------------------------------------------------

const P1 = 1.66666666666666019037e-01;
const P2 = -2.77777777770155933842e-03;
const P3 = 6.61375632143793436117e-05;
const P4 = -1.65339022054652515390e-06;
const P5 = 4.13813679705723846039e-08;

/**
 * e to the power `x`. `exp(NaN)` is NaN, `exp(Infinity)` Infinity,
 * `exp(-Infinity)` 0; above 709.78… it is Infinity, below −745.13… 0.
 *
 * @param {number} x
 * @returns {number}
 */
export function exp(x) {
  let hx = highWord(x);
  const negative = (hx >>> 31) & 1;
  hx &= 0x7fffffff;
  let k = 0;
  let hi = 0;
  let lo = 0;
  if (hx >= 0x40862e42) {
    if (hx >= 0x7ff00000) {
      if (((hx & 0xfffff) | lowWord(x)) !== 0) return x + x;
      return negative === 0 ? x : 0;
    }
    if (x > EXP_OVERFLOW) return Infinity;
    if (x < EXP_UNDERFLOW) return 0;
  }
  // x = k · ln 2 + r with |r| ≤ ln 2 / 2; r is kept as hi − lo.
  if (hx > 0x3fd62e42) {
    if (hx < 0x3ff0a2b2) {
      hi = negative === 0 ? x - LN2_HI : x + LN2_HI;
      lo = negative === 0 ? LN2_LO : -LN2_LO;
      k = 1 - negative - negative;
    } else {
      k = Math.trunc(INV_LN2 * x + (negative === 0 ? 0.5 : -0.5));
      hi = x - k * LN2_HI;
      lo = k * LN2_LO;
    }
    x = hi - lo;
  } else if (hx < 0x3e300000) {
    return 1 + x;
  }
  const t = x * x;
  const c = x - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
  if (k === 0) return 1 - ((x * c) / (c - 2) - x);
  const y = 1 - ((lo - (x * c) / (2 - c)) - hi);
  if (k >= -1021) {
    if (k === 1024) return y * 2 * TWO_1023;
    return y * fromWords((0x3ff + k) << 20, 0);
  }
  return y * fromWords((0x3ff + (k + 1000)) << 20, 0) * TWO_M1000;
}

// The magnitudes at which `exp` changes branch, as the doubles whose high
// word is the one `exp` compares and whose low word is 0 (each literal is
// that double exactly): `|x|` is at or above such a double exactly when the
// high word of `|x|` is at or above that word, because doubles of one sign
// are ordered as their bits are.
/** `|x|` at or above it is reduced by multiples of ln 2 (`exp`'s `hx > 0x3fd62e42`): high word 0x3fd62e43, about ln 2 / 2. */
const EXP_REDUCED_FROM = 3.46573591232299804688e-01;
/** `|x|` below it gives `1 + x` (`exp`'s `hx < 0x3e300000`): high word 0x3e300000, 2^−28. */
const EXP_LINEAR_BELOW = 3.72529029846191406250e-09;

/**
 * e to the power `x` for an `x` at or below 0, a Gaussian kernel's `−u²/2`
 * among them: the same bits as `exp(x)`, at close to the cost of `Math.exp`.
 * Any other `x` (above 0, or NaN) is answered by `exp` itself, so the two
 * are one function on every argument.
 *
 * These are `exp`'s operations for that half of the line, each rounding in
 * its place, laid out for a loop:
 * - No bit of `x` is read. Each branch compares `x` with the double its
 *   high-word test names (above), and the power of two is read from
 *   `TWO_POW`, which holds the doubles `exp` builds from their words. Reading
 *   back a word of a double just written is what makes `exp` slow in a loop.
 * - An argument `exp` does not reduce is one path and an argument it reduces
 *   another, with no branch inside either that the data decides. `exp`'s
 *   one-step reduction (for |x| below the double of high word 0x3ff0a2b2,
 *   about 3 ln 2 / 2: k = −1, `x + LN2_HI`, `−LN2_LO`) is the general one
 *   there: `trunc(x / ln 2 − 1/2)` is −1 on all of it, and then
 *   `x − k · LN2_HI` and `k · LN2_LO` are those two values exactly.
 *
 * Measured, and checked against `exp` argument by argument:
 * 37_decisions_analysis.md, "Measurements that justify it".
 *
 * @param {number} x
 * @returns {number}
 */
export function expOfNonPositive(x) {
  if (!(x <= 0)) return exp(x);
  // −Infinity among them.
  if (x < EXP_UNDERFLOW) return 0;
  if (x > -EXP_REDUCED_FROM) {
    if (x > -EXP_LINEAR_BELOW) return 1 + x;
    const t = x * x;
    const c = x - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
    return 1 - ((x * c) / (c - 2) - x);
  }
  // x = k · ln 2 + r with |r| ≤ ln 2 / 2, k ≤ −1; r is kept as hi − lo.
  const k = Math.trunc(INV_LN2 * x - 0.5);
  const hi = x - k * LN2_HI;
  const lo = k * LN2_LO;
  const r = hi - lo;
  const t = r * r;
  const c = r - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
  const y = 1 - ((lo - (r * c) / (2 - c)) - hi);
  if (k >= -1021) return y * TWO_POW[1024 + k];
  return y * TWO_POW[1024 + (k + 1000)] * TWO_M1000;
}

// ---------------------------------------------------------------------------
// log (msun e_log.c)
// ---------------------------------------------------------------------------

const LG1 = 6.666666666666735130e-01;
const LG2 = 3.999999999940941908e-01;
const LG3 = 2.857142874366239149e-01;
const LG4 = 2.222219843214978396e-01;
const LG5 = 1.818357216161805012e-01;
const LG6 = 1.531383769920937332e-01;
const LG7 = 1.479819860511658591e-01;

/**
 * The natural logarithm of `x`. `log(0)` is −Infinity, the logarithm of a
 * negative number NaN, `log(Infinity)` Infinity.
 *
 * @param {number} x
 * @returns {number}
 */
export function log(x) {
  let hx = highWord(x);
  let k = 0;
  if (hx < 0x00100000) {
    if (((hx & 0x7fffffff) | lowWord(x)) === 0) return -Infinity;
    if (hx < 0) return NaN;
    // A subnormal number: scaled into the normal range.
    k -= 54;
    x *= TWO_54;
    hx = highWord(x);
  }
  if (hx >= 0x7ff00000) return x + x;
  k += (hx >> 20) - 1023;
  hx &= 0x000fffff;
  // x = 2^k · (1 + f) with √2/2 < 1 + f < √2.
  let i = (hx + 0x95f64) & 0x100000;
  x = withHighWord(x, hx | (i ^ 0x3ff00000));
  k += i >> 20;
  const f = x - 1;
  if ((0x000fffff & (2 + hx)) < 3) {
    if (f === 0) {
      if (k === 0) return 0;
      return k * LN2_HI + k * LN2_LO;
    }
    const R = f * f * (0.5 - 0.33333333333333333 * f);
    if (k === 0) return f - R;
    return k * LN2_HI - ((R - k * LN2_LO) - f);
  }
  const s = f / (2 + f);
  const z = s * s;
  i = hx - 0x6147a;
  const w = z * z;
  const j = 0x6b851 - hx;
  const t1 = w * (LG2 + w * (LG4 + w * LG6));
  const t2 = z * (LG1 + w * (LG3 + w * (LG5 + w * LG7)));
  i |= j;
  const R = t2 + t1;
  if (i > 0) {
    const hfsq = 0.5 * f * f;
    if (k === 0) return f - (hfsq - s * (hfsq + R));
    return k * LN2_HI - ((hfsq - (s * (hfsq + R) + k * LN2_LO)) - f);
  }
  if (k === 0) return f - s * (f - R);
  return k * LN2_HI - ((s * (f - R) - k * LN2_LO) - f);
}

// ---------------------------------------------------------------------------
// log1p (msun s_log1p.c)
// ---------------------------------------------------------------------------

/**
 * The natural logarithm of `1 + x`, accurate for a small `x`. `log1p(-1)` is
 * −Infinity, below −1 it is NaN.
 *
 * @param {number} x
 * @returns {number}
 */
export function log1p(x) {
  const hx = highWord(x);
  const ax = hx & 0x7fffffff;
  let k = 1;
  let f = 0;
  let hu = 0;
  let c = 0;
  if (hx < 0x3fda827a) {
    if (ax >= 0x3ff00000) {
      if (x === -1) return -Infinity;
      return NaN;
    }
    if (ax < 0x3e200000) {
      if (ax < 0x3c900000) return x;
      return x - x * x * 0.5;
    }
    // √2/2 ≤ 1 + x < √2: x is f, with nothing to correct.
    if (hx > 0 || hx <= (0xbfd2bec4 | 0)) {
      k = 0;
      f = x;
      hu = 1;
    }
  }
  if (hx >= 0x7ff00000) return x + x;
  if (k !== 0) {
    let u;
    if (hx < 0x43400000) {
      u = 1 + x;
      hu = highWord(u);
      k = (hu >> 20) - 1023;
      // What rounding 1 + x lost, as a term added back to the logarithm.
      c = k > 0 ? 1 - (u - x) : x - (u - 1);
      c /= u;
    } else {
      u = x;
      hu = highWord(u);
      k = (hu >> 20) - 1023;
      c = 0;
    }
    hu &= 0x000fffff;
    if (hu < 0x6a09e) {
      u = withHighWord(u, hu | 0x3ff00000);
    } else {
      k += 1;
      u = withHighWord(u, hu | 0x3fe00000);
      hu = (0x00100000 - hu) >> 2;
    }
    f = u - 1;
  }
  const hfsq = 0.5 * f * f;
  if (hu === 0) {
    if (f === 0) {
      if (k === 0) return 0;
      c += k * LN2_LO;
      return k * LN2_HI + c;
    }
    const R = hfsq * (1 - 0.66666666666666666 * f);
    if (k === 0) return f - R;
    return k * LN2_HI - ((R - (k * LN2_LO + c)) - f);
  }
  const s = f / (2 + f);
  const z = s * s;
  const R = z * (LG1 + z * (LG2 + z * (LG3 + z * (LG4 + z * (LG5 + z * (LG6 + z * LG7))))));
  if (k === 0) return f - (hfsq - s * (hfsq + R));
  return k * LN2_HI - ((hfsq - (s * (hfsq + R) + (k * LN2_LO + c))) - f);
}

// ---------------------------------------------------------------------------
// expm1 (msun s_expm1.c)
// ---------------------------------------------------------------------------

const Q1 = -3.33333333333331316428e-02;
const Q2 = 1.58730158725481460165e-03;
const Q3 = -7.93650757867487942473e-05;
const Q4 = 4.00821782732936239552e-06;
const Q5 = -2.01099218183624371326e-07;

/**
 * `exp(x) − 1`, accurate for a small `x`. `expm1(-Infinity)` is −1.
 *
 * @param {number} x
 * @returns {number}
 */
export function expm1(x) {
  let hx = highWord(x);
  const negative = hx < 0;
  hx &= 0x7fffffff;
  let k = 0;
  let c = 0;
  if (hx >= 0x4043687a) {
    if (hx >= 0x40862e42) {
      if (hx >= 0x7ff00000) {
        if (((hx & 0xfffff) | lowWord(x)) !== 0) return x + x;
        return negative ? -1 : x;
      }
      if (x > EXP_OVERFLOW) return Infinity;
    }
    // Below −56 · ln 2 the answer rounds to −1.
    if (negative) return -1;
  }
  if (hx > 0x3fd62e42) {
    let hi;
    let lo;
    if (hx < 0x3ff0a2b2) {
      if (negative) {
        hi = x + LN2_HI;
        lo = -LN2_LO;
        k = -1;
      } else {
        hi = x - LN2_HI;
        lo = LN2_LO;
        k = 1;
      }
    } else {
      k = Math.trunc(INV_LN2 * x + (negative ? -0.5 : 0.5));
      hi = x - k * LN2_HI;
      lo = k * LN2_LO;
    }
    x = hi - lo;
    c = (hi - x) - lo;
  } else if (hx < 0x3c900000) {
    return x;
  }
  const hfx = 0.5 * x;
  const hxs = x * hfx;
  const r1 = 1 + hxs * (Q1 + hxs * (Q2 + hxs * (Q3 + hxs * (Q4 + hxs * Q5))));
  let t = 3 - r1 * hfx;
  let e = hxs * ((r1 - t) / (6 - x * t));
  if (k === 0) return x - (x * e - hxs);
  e = x * (e - c) - c;
  e -= hxs;
  if (k === -1) return 0.5 * (x - e) - 0.5;
  if (k === 1) {
    if (x < -0.25) return -2 * (e - (x + 0.5));
    return 1 + 2 * (x - e);
  }
  if (k <= -2 || k > 56) {
    let y = 1 - (e - x);
    if (k === 1024) y = y * 2 * TWO_1023;
    else y *= fromWords((0x3ff + k) << 20, 0);
    return y - 1;
  }
  const twoPowK = fromWords((0x3ff + k) << 20, 0);
  if (k < 20) {
    // t = 1 − 2^−k
    t = withHighWord(1, 0x3ff00000 - (0x200000 >> k));
    return (t - (e - x)) * twoPowK;
  }
  // t = 2^−k
  t = withHighWord(1, (0x3ff - k) << 20);
  let y = x - (e + t);
  y += 1;
  return y * twoPowK;
}

// ---------------------------------------------------------------------------
// log2 and log10 (msun e_log2.c, e_log10.c, with k_log.h)
// ---------------------------------------------------------------------------

/**
 * `log(1 + f) − f + f²/2` for `1 + f` in [√2/2, √2]: `k_log1p` of `k_log.h`,
 * which `log2` and `log10` add to `f − f²/2` in extra precision.
 */
function kLog1p(f) {
  const s = f / (2 + f);
  const z = s * s;
  const w = z * z;
  const t1 = w * (LG2 + w * (LG4 + w * LG6));
  const t2 = z * (LG1 + w * (LG3 + w * (LG5 + w * LG7)));
  const R = t2 + t1;
  const hfsq = 0.5 * f * f;
  return s * (hfsq + R);
}

// 1 / ln 2 and 1 / ln 10 in two parts, the high part with its low 32 bits zero.
const IVLN2_HI = 1.44269504072144627571e+00;
const IVLN2_LO = 1.67517131648865118353e-10;
const IVLN10_HI = 4.34294481878168880939e-01;
const IVLN10_LO = 2.50829467116452752298e-11;
const LOG10_2_HI = 3.01029995663611771306e-01;
const LOG10_2_LO = 3.69423907715893078616e-13;

/**
 * The logarithm of `x` to base 2. `log2(2^k)` is `k` exactly, `log2(0)`
 * −Infinity, the logarithm of a negative number NaN.
 *
 * @param {number} x
 * @returns {number}
 */
export function log2(x) {
  let hx = highWord(x);
  const lx = lowWord(x);
  let k = 0;
  if (hx < 0x00100000) {
    if (((hx & 0x7fffffff) | lx) === 0) return -Infinity;
    if (hx < 0) return NaN;
    // A subnormal number: scaled into the normal range.
    k -= 54;
    x *= TWO_54;
    hx = highWord(x);
  }
  if (hx >= 0x7ff00000) return x + x;
  if (hx === 0x3ff00000 && lx === 0) return 0;
  k += (hx >> 20) - 1023;
  hx &= 0x000fffff;
  // x = 2^k · (1 + f) with √2/2 < 1 + f < √2, as in `log`.
  const i = (hx + 0x95f64) & 0x100000;
  x = withHighWord(x, hx | (i ^ 0x3ff00000));
  k += i >> 20;
  const y = k;
  const f = x - 1;
  const hfsq = 0.5 * f * f;
  const r = kLog1p(f);
  // f − f²/2 as hi + lo, hi with 32 significant bits, so hi · IVLN2_HI is exact.
  const hi = withLowWord(f - hfsq, 0);
  const lo = (f - hi) - hfsq + r;
  let valHi = hi * IVLN2_HI;
  let valLo = (lo + hi) * IVLN2_LO + lo * IVLN2_HI;
  // k + valHi in two parts: near √2 and √2/2 the sum cancels.
  const w = y + valHi;
  valLo += (y - w) + valHi;
  valHi = w;
  return valLo + valHi;
}

/**
 * The logarithm of `x` to base 10. `log10(10^k)` is `k` exactly for every
 * power of ten a double holds, `log10(0)` −Infinity, the logarithm of a
 * negative number NaN.
 *
 * @param {number} x
 * @returns {number}
 */
export function log10(x) {
  let hx = highWord(x);
  const lx = lowWord(x);
  let k = 0;
  if (hx < 0x00100000) {
    if (((hx & 0x7fffffff) | lx) === 0) return -Infinity;
    if (hx < 0) return NaN;
    k -= 54;
    x *= TWO_54;
    hx = highWord(x);
  }
  if (hx >= 0x7ff00000) return x + x;
  if (hx === 0x3ff00000 && lx === 0) return 0;
  k += (hx >> 20) - 1023;
  hx &= 0x000fffff;
  const i = (hx + 0x95f64) & 0x100000;
  x = withHighWord(x, hx | (i ^ 0x3ff00000));
  k += i >> 20;
  const y = k;
  const f = x - 1;
  const hfsq = 0.5 * f * f;
  const r = kLog1p(f);
  const hi = withLowWord(f - hfsq, 0);
  const lo = (f - hi) - hfsq + r;
  let valHi = hi * IVLN10_HI;
  const y2 = y * LOG10_2_HI;
  let valLo = y * LOG10_2_LO + (lo + hi) * IVLN10_LO + lo * IVLN10_HI;
  const w = y2 + valHi;
  valLo += (y2 - w) + valHi;
  valHi = w;
  return valLo + valHi;
}

// ---------------------------------------------------------------------------
// pow (msun e_pow.c)
// ---------------------------------------------------------------------------

const BP = [1.0, 1.5];
const DP_H = [0.0, 5.84962487220764160156e-01];
const DP_L = [0.0, 1.35003920212974897128e-08];
const TWO_53 = 9007199254740992.0;
/** Squared, an overflow to ±Infinity and an underflow to ±0 that keep the result's sign. */
const HUGE = 1.0e300;
const TINY = 1.0e-300;
const THIRD = 3.3333333333333331e-01;
// (3/2) · (log(x) − 2s − (2/3) s³) as a polynomial in s².
const L1 = 5.99999999999994648725e-01;
const L2 = 4.28571428578550184252e-01;
const L3 = 3.33333329818377432918e-01;
const L4 = 2.72728123808534006489e-01;
const L5 = 2.30660745775561754067e-01;
const L6 = 2.06975017800338417784e-01;
const LG2_FULL = 6.93147180559945286227e-01;
const LG2_H = 6.93147182464599609375e-01;
const LG2_L = -1.90465429995776804525e-09;
/** −(1024 − log2(the largest double + half an ulp)): where the result rounds to Infinity. */
const OVT = 8.0085662595372944372e-17;
// 2 / (3 ln 2), its float32 head and its tail.
const CP = 9.61796693925975554329e-01;
const CP_H = 9.61796700954437255859e-01;
const CP_L = -7.02846165095275826516e-09;
// 1 / ln 2, its 24-bit head and its tail.
const IVLN2_H = 1.44269502162933349609e+00;
const IVLN2_L = 1.92596299112661746887e-08;

/**
 * `z · 2^n` rounded once, for the `n` below −1022 at which `pow`'s result is
 * subnormal: `scalbn`'s own steps (a first exact scaling by 2^−969, so the
 * second, which rounds, lands under 2^−53 of the normal range).
 */
function scaleToSubnormal(z, n) {
  const down = z * fromWords((0x3ff - 969) << 20, 0);
  return down * fromWords((0x3ff + n + 969) << 20, 0);
}

/**
 * `x` to the power `y`, within one unit in the last place, and exact for an
 * integer power of an integer when the double holds the result (`pow(2, n)`,
 * `pow(10, k)` for 0 ≤ k ≤ 22). The special values are C99's: `pow(x, ±0)`
 * and `pow(1, y)` are 1 even for a NaN, a negative `x` to a power that is not
 * an integer is NaN, an odd integer power keeps the sign of a negative `x`
 * and of −0.
 *
 * @param {number} x
 * @param {number} y
 * @returns {number}
 */
export function pow(x, y) {
  const hx = highWord(x);
  const lx = lowWord(x);
  const hy = highWord(y);
  const ly = lowWord(y);
  let ix = hx & 0x7fffffff;
  const iy = hy & 0x7fffffff;

  if ((iy | ly) === 0) return 1;
  if (hx === 0x3ff00000 && lx === 0) return 1;
  if (ix > 0x7ff00000 || (ix === 0x7ff00000 && lx !== 0) || iy > 0x7ff00000 || (iy === 0x7ff00000 && ly !== 0)) return x + y;

  // For a negative x: 0 when y is not an integer, 1 an odd integer, 2 an even one.
  let yisint = 0;
  if (hx < 0) {
    if (iy >= 0x43400000) {
      yisint = 2;
    } else if (iy >= 0x3ff00000) {
      const e = (iy >> 20) - 0x3ff;
      if (e > 20) {
        const j = ly >>> (52 - e);
        if (((j << (52 - e)) >>> 0) === ly) yisint = 2 - (j & 1);
      } else if (ly === 0) {
        const j = iy >> (20 - e);
        if ((j << (20 - e)) === iy) yisint = 2 - (j & 1);
      }
    }
  }

  if (ly === 0) {
    if (iy === 0x7ff00000) {
      if (((ix - 0x3ff00000) | lx) === 0) return 1;
      if (ix >= 0x3ff00000) return hy >= 0 ? y : 0;
      return hy < 0 ? -y : 0;
    }
    if (iy === 0x3ff00000) return hy < 0 ? 1 / x : x;
    if (hy === 0x40000000) return x * x;
    if (hy === 0x3fe00000 && hx >= 0) return Math.sqrt(x);
  }

  let ax = Math.abs(x);
  if (lx === 0 && (ix === 0x7ff00000 || ix === 0 || ix === 0x3ff00000)) {
    // x is ±0, ±Infinity or ±1.
    let z = ax;
    if (hy < 0) z = 1 / z;
    if (hx < 0) {
      if (((ix - 0x3ff00000) | yisint) === 0) z = (z - z) / (z - z);
      else if (yisint === 1) z = -z;
    }
    return z;
  }

  // 0 for a negative x, −1 for a positive one.
  let n = (hx >>> 31) - 1;
  if ((n | yisint) === 0) return (x - x) / (x - x);
  let s = 1;
  if ((n | (yisint - 1)) === 0) s = -1;

  // log2(|x|) as t1 + t2, t1 with its low 32 bits zero.
  let t1;
  let t2;
  if (iy > 0x41e00000) {
    // |y| above 2^31: the result overflows or underflows unless x is within 2^−20 of 1.
    if (iy > 0x43f00000) {
      if (ix <= 0x3fefffff) return hy < 0 ? HUGE * HUGE : TINY * TINY;
      if (ix >= 0x3ff00000) return hy > 0 ? HUGE * HUGE : TINY * TINY;
    }
    if (ix < 0x3fefffff) return hy < 0 ? s * HUGE * HUGE : s * TINY * TINY;
    if (ix > 0x3ff00000) return hy > 0 ? s * HUGE * HUGE : s * TINY * TINY;
    // log(x) by x − x²/2 + x³/3 − x⁴/4 for the tiny t = x − 1 (20 trailing zeros).
    const t = ax - 1;
    const w = (t * t) * (0.5 - t * (THIRD - t * 0.25));
    const u = IVLN2_H * t;
    const v = t * IVLN2_L - w * INV_LN2;
    t1 = withLowWord(u + v, 0);
    t2 = v - (t1 - u);
  } else {
    n = 0;
    if (ix < 0x00100000) {
      // A subnormal number: scaled into the normal range.
      ax *= TWO_53;
      n -= 53;
      ix = highWord(ax);
    }
    n += (ix >> 20) - 0x3ff;
    const j = ix & 0x000fffff;
    // |x| = 2^n · m with m below √(3/2) (k = 0, about 1) or below √3 (k = 1, about 1.5).
    ix = j | 0x3ff00000;
    let k;
    if (j <= 0x3988e) {
      k = 0;
    } else if (j < 0xbb67a) {
      k = 1;
    } else {
      k = 0;
      n += 1;
      ix -= 0x00100000;
    }
    ax = withHighWord(ax, ix);

    // ss = s_h + s_l = (m − bp) / (m + bp).
    let u = ax - BP[k];
    let v = 1 / (ax + BP[k]);
    const ss = u * v;
    const sH = withLowWord(ss, 0);
    // t_h = m + bp, high part.
    let tH = fromWords(((ix >> 1) | 0x20000000) + 0x00080000 + (k << 18), 0);
    let tL = ax - (tH - BP[k]);
    const sL = v * ((u - sH * tH) - sH * tL);
    // log(m).
    let s2 = ss * ss;
    let r = s2 * s2 * (L1 + s2 * (L2 + s2 * (L3 + s2 * (L4 + s2 * (L5 + s2 * L6)))));
    r += sL * (sH + ss);
    s2 = sH * sH;
    tH = withLowWord(3 + s2 + r, 0);
    tL = r - ((tH - 3) - s2);
    // u + v = ss · (1 + …).
    u = sH * tH;
    v = sL * tH + tL * ss;
    // 2 / (3 ln 2) · (ss + …).
    const pH = withLowWord(u + v, 0);
    const pL = v - (pH - u);
    const zH = CP_H * pH;
    const zL = CP_L * pH + pL * CP + DP_L[k];
    // log2(|x|) = n + dp_h + z_h + z_l.
    const t = n;
    t1 = withLowWord(((zH + zL) + DP_H[k]) + t, 0);
    t2 = zL - (((t1 - t) - DP_H[k]) - zH);
  }

  // y · log2(|x|) = (y1 + y2) · (t1 + t2), y1 with its low 32 bits zero.
  const y1 = withLowWord(y, 0);
  let pL = (y - y1) * t1 + y * t2;
  let pH = y1 * t1;
  let z = pL + pH;
  let j = highWord(z);
  let i = lowWord(z);
  if (j >= 0x40900000) {
    // z ≥ 1024.
    if (((j - 0x40900000) | i) !== 0) return s * HUGE * HUGE;
    if (pL + OVT > z - pH) return s * HUGE * HUGE;
  } else if ((j & 0x7fffffff) >= 0x4090cc00) {
    // z ≤ −1075.
    if (((j - 0xc090cc00) | i) !== 0) return s * TINY * TINY;
    if (pL <= z - pH) return s * TINY * TINY;
  }

  // 2^(p_h + p_l) = 2^n · 2^(p_h + p_l − n), n the nearest integer when |z| > 1/2.
  i = j & 0x7fffffff;
  let k = (i >> 20) - 0x3ff;
  n = 0;
  if (i > 0x3fe00000) {
    n = j + (0x00100000 >> (k + 1));
    k = ((n & 0x7fffffff) >> 20) - 0x3ff;
    const t = fromWords(n & ~(0x000fffff >> k), 0);
    n = ((n & 0x000fffff) | 0x00100000) >> (20 - k);
    if (j < 0) n = -n;
    pH -= t;
  }
  let t = withLowWord(pL + pH, 0);
  const u = t * LG2_H;
  const v = (pL - (t - pH)) * LG2_FULL + t * LG2_L;
  z = u + v;
  const w = v - (z - u);
  t = z * z;
  t1 = z - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
  const r = (z * t1) / (t1 - 2) - (w + z * w);
  z = 1 - (r - z);
  j = (highWord(z) + (n << 20)) | 0;
  if ((j >> 20) <= 0) z = scaleToSubnormal(z, n);
  else z = withHighWord(z, j);
  return s * z;
}

// ---------------------------------------------------------------------------
// cbrt (msun s_cbrt.c)
// ---------------------------------------------------------------------------

/** The exponent of a double divided by 3, as bits: (1023 − 1023/3 − 0.03306235651) · 2^20, and the same for a subnormal number scaled by 2^54. */
const CBRT_B1 = 715094163;
const CBRT_B2 = 696219795;
// |1 / cbrt(r) − p(r)| < 2^−23.5 for |r − 1| < 1/10.
const CBRT_P0 = 1.87595182427177009643;
const CBRT_P1 = -1.88497979543377169875;
const CBRT_P2 = 1.621429720105354466140;
const CBRT_P3 = -0.758397934778766047437;
const CBRT_P4 = 0.145996192886612446982;

/**
 * The cube root of `x`, for every `x` (a negative number has a negative
 * cube root), under one unit in the last place. `cbrt(±0)` is ±0, of
 * ±Infinity ±Infinity.
 *
 * @param {number} x
 * @returns {number}
 */
export function cbrt(x) {
  let hx = highWord(x);
  const low = lowWord(x);
  const sign = hx & 0x80000000;
  hx ^= sign;
  if (hx >= 0x7ff00000) return x + x;

  // A first root to 5 bits, by dividing the exponent's bits by 3.
  let t;
  if (hx < 0x00100000) {
    if ((hx | low) === 0) return x;
    t = fromWords(0x43500000, 0) * x;
    const high = highWord(t);
    t = fromWords(sign | (Math.trunc((high & 0x7fffffff) / 3) + CBRT_B2), 0);
  } else {
    t = fromWords(sign | (Math.trunc(hx / 3) + CBRT_B1), 0);
  }

  // To 23 bits: cbrt(x) = t · cbrt(x / t³) ≈ t · p(t³ / x).
  let r = (t * t) * (t / x);
  t = t * ((CBRT_P0 + r * (CBRT_P1 + r * CBRT_P2)) + ((r * r) * r) * (CBRT_P3 + r * CBRT_P4));

  // t rounded away from 0 to 23 bits (a 64-bit add of 2^31, then the low 30 bits cleared),
  // so t² below is exact.
  WORD[0] = t;
  const rounded = HALVES[LOW] + 0x80000000;
  HALVES[LOW] = rounded & 0xc0000000;
  if (rounded > 0xffffffff) HALVES[HIGH] += 1;
  t = WORD[0];

  // One Newton step to 53 bits, under 0.667 units in the last place.
  const s = t * t;
  r = x / s;
  const w = t + t;
  r = (r - t) / (w + r);
  t = t + t * r;
  return t;
}

// ---------------------------------------------------------------------------
// tablePow
// ---------------------------------------------------------------------------

/** Intervals the mantissa is cut into for the logarithm (by its leading 7 bits). */
const LOG_STEPS = 128;
/** Parts a power of two is cut into for the exponential. */
const EXP_STEPS = 64;

/**
 * The tables and constants of `tablePow`, for a hot loop that writes the
 * same statements in line (an engine does not reliably inline a function
 * call there, and the call then costs more than the arithmetic):
 *
 * - `TWO_POW[1024 + q]` is 2^q for q from −1024 to 1023;
 * - `INV_C[j]` is 1 / c for the centre c of the j-th mantissa interval,
 *   `LOG_INV_C[j]` its logarithm;
 * - `EXP_PART[i]` is 2^(i / 64);
 * - `LN2_HI`, `LN2_LO`: ln 2 in two parts; `LN2_64_HI`, `LN2_64_LO`: ln 2 / 64
 *   in two parts; `INV_LN2_64`: 64 / ln 2.
 *
 * `tablePow` below is the definition of how they are used.
 */
export const POW_TABLE = Object.freeze((() => {
  const TWO_POW = new Float64Array(2048);
  for (let q = -1024; q <= 1023; q++) {
    // Below the normal range a power of two is one mantissa bit.
    TWO_POW[1024 + q] = q >= -1022 ? fromWords((q + 1023) << 20, 0) : fromWords(0x00080000 >> (-1023 - q), 0);
  }
  const INV_C = new Float64Array(LOG_STEPS);
  const LOG_INV_C = new Float64Array(LOG_STEPS);
  for (let j = 0; j < LOG_STEPS; j++) {
    INV_C[j] = 1 / (1 + (j + 0.5) / LOG_STEPS);
    LOG_INV_C[j] = log(INV_C[j]);
  }
  // Exact scalings by a power of two.
  const LN2_64_HI = LN2_HI / EXP_STEPS;
  const LN2_64_LO = LN2_LO / EXP_STEPS;
  const EXP_PART = new Float64Array(EXP_STEPS);
  for (let i = 0; i < EXP_STEPS; i++) EXP_PART[i] = exp(i * LN2_64_HI + i * LN2_64_LO);
  return { TWO_POW, INV_C, LOG_INV_C, EXP_PART, LN2_HI, LN2_LO, LN2_64_HI, LN2_64_LO, INV_LN2_64: EXP_STEPS * INV_LN2 };
})());

const { TWO_POW, INV_C, LOG_INV_C, EXP_PART, LN2_64_HI, LN2_64_LO, INV_LN2_64 } = POW_TABLE;

/**
 * `x` to the power `b` for a finite `x` above 0, to a relative error under
 * 4e-11: enough for a result that is kept as a float32, at the cost of a
 * few multiplications and three table reads. It is not a correctly rounded
 * power (`tablePow(1, b)` is 1 only to that error).
 *
 * ln x is `e · ln 2 + log1p(t) − ln(1 / c)` with `t = m / c − 1` for the
 * mantissa m and the centre c of its interval (|t| < 1/255, a polynomial of
 * degree 4); `exp(y)` is `2^(k / 64) · exp(r)` with |r| ≤ ln 2 / 128 (a
 * polynomial of degree 3, which is what bounds the error).
 *
 * @param {number} x - Finite, above 0
 * @param {number} b - Finite
 * @returns {number}
 */
export function tablePow(x, b) {
  let high = highWord(x);
  let e = 0;
  if (high < 0x00100000) {
    // A subnormal number: scaled into the normal range.
    x *= TWO_54;
    high = highWord(x);
    e = -54;
  }
  const pe = ((high >>> 20) & 0x7ff) - 1023;
  e += pe;
  const j = (high >>> 13) & 127;
  const t = x * TWO_POW[1024 - pe] * INV_C[j] - 1;
  const l = t * (1 + t * (-0.5 + t * (0.3333333333333333 - t * 0.25)));
  const y = b * (e * LN2_HI + ((l - LOG_INV_C[j]) + e * LN2_LO));
  if (y > EXP_OVERFLOW) return Infinity;
  if (y < EXP_UNDERFLOW) return 0;
  const k = Math.floor(y * INV_LN2_64 + 0.5);
  const r = (y - k * LN2_64_HI) - k * LN2_64_LO;
  const i = k & 63;
  const q = (k - i) / 64;
  const value = (1 + r * (1 + r * (0.5 + r * 0.16666666666666666))) * EXP_PART[i];
  if (q > 1023) return value * TWO_POW[2047] * TWO_POW[1024 + (q - 1023)];
  if (q < -1022) return value * TWO_POW[1024 + (q + 1022)] * TWO_POW[2];
  return value * TWO_POW[1024 + q];
}

// ---------------------------------------------------------------------------
// exponentOf, powerOfTwo
// ---------------------------------------------------------------------------

/**
 * The exponent of `x`: the integer `e` with 2^e ≤ |x| < 2^(e+1), which is
 * `⌊log2 |x|⌋` exactly for every finite `x` other than 0, read from the
 * bits (a subnormal number is scaled by 2^54 first). At the other values it
 * answers what `⌊log2 |x|⌋` is: −Infinity at ±0, Infinity at ±Infinity,
 * NaN at NaN.
 *
 * @param {number} x
 * @returns {number}
 */
export function exponentOf(x) {
  let high = highWord(x) & 0x7fffffff;
  if (high >= 0x7ff00000) return Math.abs(x);
  if (high < 0x00100000) {
    if ((high | lowWord(x)) === 0) return -Infinity;
    high = highWord(x * TWO_54) & 0x7fffffff;
    return (high >> 20) - 1023 - 54;
  }
  return (high >> 20) - 1023;
}

/**
 * 2 to the integer power `k`, exactly: subnormal from 2^−1074 down, 0 below
 * it, Infinity above 2^1023. NaN for a `k` that is not an integer, as no
 * power of two is meant by one.
 *
 * @param {number} k - An integer
 * @returns {number}
 */
export function powerOfTwo(k) {
  if (k >= -1024 && k <= 1023 && Number.isInteger(k)) return TWO_POW[1024 + k];
  if (k === Infinity) return Infinity;
  if (k === -Infinity) return 0;
  if (!Number.isInteger(k)) return NaN;
  if (k > 1023) return Infinity;
  if (k < -1074) return 0;
  // One bit of the mantissa field: bit k + 1074, counted from the low end.
  const bit = k + 1074;
  return bit >= 32 ? fromWords(1 << (bit - 32), 0) : fromWords(0, (1 << bit) >>> 0);
}

/**
 * @fileoverview Elementary functions that answer the same bits in every
 * engine: `exp`, `log`, `log1p`, `expm1`, and a table-driven power for a hot
 * loop.
 *
 * An engine is free to compute `Math.exp`, `Math.log`, `Math.log1p`,
 * `Math.expm1` and `Math.pow` its own way, and a build of one engine may fuse
 * a multiplication and an addition where another build cannot, so their last
 * bit is not one value everywhere. The functions here use only what IEEE 754
 * defines exactly (`+ − × ÷`, comparisons, integer operations on the bits of
 * a double), one operation a rounding, so they are the same function on
 * every machine. A kernel program takes its elementary functions from here
 * and never from `Math` (`engine/README.md`, rule 5).
 *
 * `exp`, `log`, `log1p` and `expm1` follow FreeBSD's `msun` (`e_exp.c`,
 * `e_log.c`, `s_log1p.c`, `s_expm1.c`) statement for statement, each
 * floating-point expression in the order and grouping the C has, so each
 * answers what that C answers when it is built without fused operations:
 * under one unit in the last place from the true value. Their notice:
 *
 *   Copyright (C) 1993, 2004 by Sun Microsystems, Inc. All rights reserved.
 *
 *   Developed at SunSoft (SunPro), a Sun Microsystems, Inc. business.
 *   Permission to use, copy, modify, and distribute this software is freely
 *   granted, provided that this notice is preserved.
 *
 * `tablePow` is the app's own: a logarithm and an exponential by table, in
 * the manner of musl's `log` and `exp` (a table on the leading bits of the
 * mantissa, a short polynomial on what is left), cut to the accuracy a
 * float32 result needs. Its tables are built here, when the module loads,
 * with the `log` and `exp` above, so they too are the same bits everywhere.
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

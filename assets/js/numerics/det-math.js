/**
 * @fileoverview Elementary functions that answer the same bits in every
 * engine: `exp`, `log`, `log1p`, `expm1`, `log2`, `log10`, `pow`, `cbrt`,
 * `sin` and `cos`; `logRounded`, the logarithm correctly rounded;
 * `expOfNonPositive`, `exp` for a hot loop whose argument is at or below 0;
 * `exponentOf` and `powerOfTwo` for the exponent of a double and the power
 * of two it names; and by table, for a hot loop, a power and the float32 of
 * `log1p`.
 *
 * An engine is free to compute `Math.exp`, `Math.log`, `Math.log1p`,
 * `Math.expm1`, `Math.log2`, `Math.log10`, `Math.pow`, `Math.cbrt`,
 * `Math.sin`, `Math.cos` and `**` its own way, and a build of one engine may fuse a multiplication and an
 * addition where another build cannot, so their last bit is not one value
 * everywhere. The functions here use only what IEEE 754 defines exactly
 * (`+ − × ÷`, `Math.sqrt`, `Math.abs`, comparisons, integer operations on the
 * bits of a double), one operation a rounding, and whole numbers of any size
 * (BigInt, exact), so they are the same function on every machine. A kernel program takes its elementary functions from
 * here and never from `Math` (`engine/README.md`, rule 5), and so do the
 * app's statistics and every numeric decision whose result is data.
 *
 * `exp`, `log`, `log1p`, `expm1`, `log2`, `log10`, `pow`, `cbrt`, `sin` and
 * `cos` follow FreeBSD's `msun` (`e_exp.c`, `e_log.c`, `s_log1p.c`,
 * `s_expm1.c`, `e_log2.c` and `e_log10.c` with `k_log.h`, `e_pow.c`,
 * `s_cbrt.c`, `s_sin.c` and `s_cos.c` with `k_sin.c`, `k_cos.c`,
 * `e_rem_pio2.c` and `k_rem_pio2.c`, of release 14.1.0) statement for
 * statement, each floating-point expression in the order and grouping the
 * C has, so each answers what that C answers when it is built without fused
 * operations: under one unit in the last place from the true value (`pow`,
 * `sin` and `cos` "nearly rounded", as their sources say: within one unit,
 * and `pow` exact for an integer power of an integer that a double holds).
 * `sin` and `cos` reduce an argument by π/2 in up to three parts below about
 * 2^20 · π/2 and by Payne and Hanek's method above it, with the bits of 2/π
 * a double's exponent reaches, so they are right for every double. Where
 * msun makes a NaN by an invalid operation (`(x − x) / (x − x)` in `pow`,
 * `x − x` of an infinity in `sin` and `cos`), the port answers the literal
 * `NaN` (`QUIET_NAN`), as it does everywhere: the NaN an invalid operation
 * makes takes its sign from the processor (negative on x86), and an engine
 * stores it into a typed array as made or as the quiet NaN by how far it has
 * compiled the code, so only the literal is one NaN's bits everywhere
 * (developer doc 40, the numeric library: a NaN in an output). Their notice:
 *
 *   Copyright (C) 1993, 2004 by Sun Microsystems, Inc. All rights reserved.
 *
 *   Developed at SunSoft (SunPro), a Sun Microsystems, Inc. business.
 *   Permission to use, copy, modify, and distribute this software is freely
 *   granted, provided that this notice is preserved.
 *
 * (`s_cbrt.c` is SunPro's, optimized by Bruce D. Evans; so is
 * `e_rem_pio2.c`.)
 *
 * `logRounded`, `exponentOf`, `powerOfTwo` and `tablePow` are the app's
 * own. `logRounded` is for a value held to a reference's last bit, where a
 * platform's correctly rounded logarithm made the reference; it costs many
 * times `log`, so a hot loop takes `log`. `log1pFloat32` is `log1p` rounded to
 * a float32, every bit of it, by the same table as `tablePow`. `tablePow` is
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

/**
 * The NaN a function answers where a value has none: the literal, which every
 * engine stores as the quiet NaN (the module overview), held in a module's
 * constant, since in V8 a function that reads the global `NaN`, even where it
 * never runs that read, is slower (developer doc 40, the numeric library: a
 * NaN in an output).
 */
const QUIET_NAN = NaN;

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

/**
 * The low 32 bits of `x` (the rest of its mantissa), unsigned.
 *
 * @param {number} x
 * @returns {number}
 */
export function lowWord(x) {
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
    if (hx < 0) return QUIET_NAN;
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
// logRounded: the logarithm correctly rounded (Ziv's two steps)
// ---------------------------------------------------------------------------

// A double-double is a head and a tail whose sum is the value, the tail at most half a unit in the last place of
// the head. The helpers below answer one in `DD_HEAD` and `DD_TAIL`, so a step of the series makes nothing.
let DD_HEAD = 0;
let DD_TAIL = 0;

/** Veltkamp's splitting constant for a 53-bit significand: 2^27 + 1. */
const SPLITTER = 134217729;

/**
 * The high half of `x`'s split (Veltkamp's): `x − splitHigh(x)` is the low
 * half, and each half's significand holds 26 bits or fewer, so the product of
 * two halves is exact. Exact for `|x|` under 2^995, where `SPLITTER · x`
 * cannot overflow.
 *
 * @param {number} x
 * @returns {number}
 */
function splitHigh(x) {
  const t = SPLITTER * x;
  return t - (t - x);
}

/** `a + b` exactly (Knuth's two-sum), into `DD_HEAD` and `DD_TAIL`. */
function twoSum(a, b) {
  const s = a + b;
  const back = s - a;
  DD_TAIL = (a - (s - back)) + (b - back);
  DD_HEAD = s;
}

/** `a × b` exactly (Dekker's product of Veltkamp's halves), for factors under 2^995 (`splitHigh`). */
function twoProduct(a, b) {
  const p = a * b;
  const aHigh = splitHigh(a);
  const bHigh = splitHigh(b);
  const aLow = a - aHigh;
  const bLow = b - bHigh;
  DD_TAIL = ((aHigh * bHigh - p) + aHigh * bLow + aLow * bHigh) + aLow * bLow;
  DD_HEAD = p;
}

/** `(ah + al) × (bh + bl)` as a double-double, within a few units of 2^−106 of it relatively. */
function ddMultiply(ah, al, bh, bl) {
  twoProduct(ah, bh);
  const head = DD_HEAD;
  const tail = DD_TAIL + (ah * bl + al * bh);
  const s = head + tail;
  DD_TAIL = tail - (s - head);
  DD_HEAD = s;
}

/** `(ah + al) + (bh + bl)` as a double-double: heads and tails each summed exactly, then joined. */
function ddAdd(ah, al, bh, bl) {
  twoSum(ah, bh);
  const s = DD_HEAD;
  const e = DD_TAIL;
  twoSum(al, bl);
  const t = DD_HEAD;
  const f = DD_TAIL;
  let tail = e + t;
  const head = s + tail;
  tail = (tail - (head - s)) + f;
  const sum = head + tail;
  DD_TAIL = tail - (sum - head);
  DD_HEAD = sum;
}

/** ln 2 as a double-double: within 2^−108 of it. */
const LN2_HEAD = 6.93147180559945286227e-01;
const LN2_TAIL = 2.31904681384629955842e-17;

/**
 * The series `Q(z) = Σ zⁿ / (2n + 3)` of `log m = 2s + 2s·z·Q(z)` (s = (m − 1)/(m + 1), z = s², |s| ≤ (√2 − 1)/(√2 + 1)):
 * terms up to `n = ODD_LAST` leave less than 2^−105 of Q; those from `ODD_IN_DOUBLES` on carry under 2^−46 of Q and are
 * summed in doubles, the first ones in double-doubles.
 */
const ODD_LAST = 21;
const ODD_IN_DOUBLES = 9;
/** `1 / (2n + 3)` as a double-double, head at `2n` and tail at `2n + 1`: made here, from the exact product's remainder. */
const ODD_RECIPROCALS = (() => {
  const reciprocals = new Float64Array(2 * (ODD_LAST + 1));
  for (let n = 0; n <= ODD_LAST; n++) {
    const d = 2 * n + 3;
    const head = 1 / d;
    twoProduct(head, d);
    reciprocals[2 * n] = head;
    // 1 − head·d is exact: the product's head is within half a unit of 1.
    reciprocals[2 * n + 1] = ((1 - DD_HEAD) - DD_TAIL) / d;
  }
  return reciprocals;
})();

/**
 * The relative error the estimate of `logRounded` is held within: its double-double arithmetic is within 2^−102 of
 * the logarithm (developer doc 40, the numeric library: "The correctly rounded logarithm"), so this is that bound with a margin of 2^6.
 */
const ESTIMATE_ERROR = 1.262177448353619e-29; // 2^−96
const TWO_107 = 1.6225927682921336e+32;

/**
 * The natural logarithm of `x`, correctly rounded: the double nearest the
 * true logarithm, for every double, the same bits in every engine. It is
 * what a correctly rounded library answers, and a platform's logarithm
 * wherever that rounds correctly, where `log` is within one unit in the
 * last place; a statistic held to a reference's last bit takes this one.
 * At 0, at a negative number, at NaN, at Infinity and at 1 it answers what
 * `log` answers.
 *
 * In two steps (Ziv's). With x = 2^k · m and √2/2 ≤ m < √2, as `log` cuts
 * it, the logarithm is `k·ln 2 + 2·atanh((m − 1)/(m + 1))`, estimated in
 * double-double arithmetic to within 2^−102 of itself. Where the estimate
 * widened by `ESTIMATE_ERROR` rounds to one double, that double is the
 * answer: everywhere but within about 2^−43 of a unit in the last place of
 * a halfway point. Elsewhere the answer is one of the two doubles the
 * widened estimate rounds to, and the logarithm is computed in integers
 * (`logBetween`) until it says on which side of the point between them it
 * lies. That ends: the logarithm of a double other than 1 is irrational, so
 * it is no halfway point.
 *
 * @param {number} x
 * @returns {number}
 */
export function logRounded(x) {
  if (!(x > 0) || x === Infinity || x === 1) return log(x);
  let hx = highWord(x);
  let k = 0;
  if (hx < 0x00100000) {
    // A subnormal number: scaled into the normal range.
    k = -54;
    x *= TWO_54;
    hx = highWord(x);
  }
  k += (hx >> 20) - 1023;
  hx &= 0x000fffff;
  // x = 2^k · m with √2/2 < m < √2, as `log` cuts it.
  const i = (hx + 0x95f64) & 0x100000;
  const m = withHighWord(x, hx | (i ^ 0x3ff00000));
  k += i >> 20;

  // s = (m − 1) / (m + 1): m − 1 is exact, m + 1 a double-double, the quotient corrected by its remainder.
  const f = m - 1;
  twoSum(m, 1);
  const dh = DD_HEAD;
  const dl = DD_TAIL;
  const sh = f / dh;
  twoProduct(sh, dh);
  const sl = (((f - DD_HEAD) - DD_TAIL) - sh * dl) / dh;
  ddMultiply(sh, sl, sh, sl);
  const zh = DD_HEAD;
  const zl = DD_TAIL;
  let qh = ODD_RECIPROCALS[2 * ODD_LAST];
  for (let n = ODD_LAST - 1; n >= ODD_IN_DOUBLES; n--) qh = ODD_RECIPROCALS[2 * n] + zh * qh;
  // Q = c + z·Q in double-doubles, z split once: each c is far larger than z·Q and every value is positive, so the
  // product's head is added to c exactly and the tails after it.
  const zHigh = splitHigh(zh);
  const zLow = zh - zHigh;
  let ql = 0;
  for (let n = ODD_IN_DOUBLES - 1; n >= 0; n--) {
    const p = zh * qh;
    const qHigh = splitHigh(qh);
    const qLow = qh - qHigh;
    const e = (((zHigh * qHigh - p) + zHigh * qLow + zLow * qHigh) + zLow * qLow) + (zh * ql + zl * qh);
    const c = ODD_RECIPROCALS[2 * n];
    const sum = c + p;
    const t = ((c - sum) + p) + ODD_RECIPROCALS[2 * n + 1] + e;
    qh = sum + t;
    ql = t - (qh - sum);
  }
  // log m = 2·(s + s·z·Q).
  ddMultiply(zh, zl, qh, ql);
  ddMultiply(sh, sl, DD_HEAD, DD_TAIL);
  ddAdd(sh, sl, DD_HEAD, DD_TAIL);
  const lh = 2 * DD_HEAD;
  const ll = 2 * DD_TAIL;
  // + k·ln 2.
  twoProduct(k, LN2_HEAD);
  ddAdd(DD_HEAD, DD_TAIL + k * LN2_TAIL, lh, ll);
  const head = DD_HEAD;
  const tail = DD_TAIL;
  const bound = (head < 0 ? -head : head) * ESTIMATE_ERROR;
  const below = head + (tail - bound);
  const above = head + (tail + bound);
  if (below === above) return below;
  return logBetween(k, m, below, above);
}

/** Fraction bits `logBetween` computes with first; it doubles them until the side is known. */
const EXACT_BITS_FIRST = 256n;
const TWO_53_INTEGER = 9007199254740992n;

/**
 * Which of two neighbouring doubles `below < above` is nearer
 * `k·ln 2 + log m` (m a double in [√2/2, √2)), from the logarithm computed
 * in integers: each value is an integer `v` standing for `v / 2^bits`. With
 * `bits` fraction bits the logarithm is within `(|k| + 1)·bits` units of
 * the integer computed (each series' truncations, ln 2's times k); once it
 * is farther than that from the point halfway between the two doubles (an
 * integer multiple of 2^−108, as each double is one of 2^−107: the
 * logarithm of a double other than 1 is above 2^−54 in magnitude), its side
 * is known.
 *
 * @param {number} k
 * @param {number} m
 * @param {number} below
 * @param {number} above
 * @returns {number} `below` or `above`
 */
function logBetween(k, m, below, above) {
  const kInteger = BigInt(k);
  // m = a / 2^53 exactly, and log m = 2·atanh((a − 2^53)/(a + 2^53)).
  const a = BigInt(m * TWO_53);
  // Twice the halfway point, in units of 2^−107.
  const halfway = BigInt(below * TWO_107) + BigInt(above * TWO_107);
  for (let bits = EXACT_BITS_FIRST; ; bits *= 2n) {
    const value = kInteger * twoAtanhFixed(1n, 3n, bits) + twoAtanhFixed(a - TWO_53_INTEGER, a + TWO_53_INTEGER, bits);
    const gap = value - (halfway << (bits - 108n));
    const error = ((kInteger < 0n ? -kInteger : kInteger) + 1n) * bits;
    if (gap > error) return above;
    if (-gap > error) return below;
  }
}

/**
 * `2·atanh(p / q)` (|p / q| ≤ 1/3) in integers standing for multiples of
 * 2^−bits: the quotient, the square and each power and term of the series
 * truncated once, the series run until its powers are 0. Each term is at
 * most a ninth of the one before, so there are at most `bits / 3 + 1`, each
 * off by at most two units, and the doubled sum is within `bits` units of
 * the true value for `bits` of 256 or more.
 *
 * @param {bigint} p
 * @param {bigint} q - Above 0
 * @param {bigint} bits
 * @returns {bigint}
 */
function twoAtanhFixed(p, q, bits) {
  const negative = p < 0n;
  const s = ((negative ? -p : p) << bits) / q;
  const z = (s * s) >> bits;
  let power = s;
  let sum = 0n;
  for (let d = 1n; power !== 0n; d += 2n) {
    sum += power / d;
    power = (power * z) >> bits;
  }
  return negative ? -2n * sum : 2n * sum;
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
      return QUIET_NAN;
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
    if (hx < 0) return QUIET_NAN;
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
    if (hx < 0) return QUIET_NAN;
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
      // (−1) to a power that is not an integer: msun's (z − z) / (z − z), the quiet NaN.
      if (((ix - 0x3ff00000) | yisint) === 0) z = QUIET_NAN;
      else if (yisint === 1) z = -z;
    }
    return z;
  }

  // 0 for a negative x, −1 for a positive one.
  let n = (hx >>> 31) - 1;
  // A negative x to a power that is not an integer: msun's (x − x) / (x − x), the quiet NaN.
  if ((n | yisint) === 0) return QUIET_NAN;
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
// sin and cos (msun s_sin.c, s_cos.c, k_sin.c, k_cos.c, e_rem_pio2.c,
// k_rem_pio2.c)
// ---------------------------------------------------------------------------

// sin(x) ≈ x + S1 x³ + … + S6 x¹³ on [−π/4, π/4], within 2^−58 of sin(x)/x.
const S1 = -1.66666666666666324348e-01;
const S2 = 8.33333333332248946124e-03;
const S3 = -1.98412698298579493134e-04;
const S4 = 2.75573137070700676789e-06;
const S5 = -2.50507602534068634195e-08;
const S6 = 1.58969099521155010221e-10;
// cos(x) ≈ 1 − x²/2 + C1 x⁴ + … + C6 x¹⁴ on [−π/4, π/4], within 2^−58.
const C1 = 4.16666666666666019037e-02;
const C2 = -1.38888888888741095749e-03;
const C3 = 2.48015872894767294178e-05;
const C4 = -2.75573143513906633035e-07;
const C5 = 2.08757232129817482790e-09;
const C6 = -1.13596475577881948265e-11;

/**
 * sin(x + y) for |x| ≤ π/4 and the tail `y` of a reduced argument
 * (`__kernel_sin`); `hasTail` 0 says `y` is 0. Never called at −0.
 *
 * @param {number} x
 * @param {number} y
 * @param {number} hasTail
 * @returns {number}
 */
function kernelSin(x, y, hasTail) {
  const z = x * x;
  const w = z * z;
  const r = S2 + z * (S3 + z * S4) + z * w * (S5 + z * S6);
  const v = z * x;
  if (hasTail === 0) return x + v * (S1 + z * r);
  return x - ((z * (0.5 * y - v * r) - y) - v * S1);
}

/**
 * cos(x + y) for |x| ≤ π/4 and the tail `y` of a reduced argument (`__kernel_cos`).
 *
 * @param {number} x
 * @param {number} y
 * @returns {number}
 */
function kernelCos(x, y) {
  const z = x * x;
  let w = z * z;
  const r = z * (C1 + z * (C2 + z * C3)) + w * w * (C4 + z * (C5 + z * C6));
  const hz = 0.5 * z;
  w = 1 - hz;
  return w + (((1 - w) - hz) + (z * r - x * y));
}

// 2/π to 53 bits; π/2 in three parts of 33 bits, each with the tail of what precedes it.
const INV_PIO2 = 6.36619772367581382433e-01;
const PIO2_1 = 1.57079632673412561417e+00;
const PIO2_1T = 6.07710050650619224932e-11;
const PIO2_2 = 6.07710050630396597660e-11;
const PIO2_2T = 2.02226624879595063154e-21;
const PIO2_3 = 2.02226624871116645580e-21;
const PIO2_3T = 8.47842766036889956997e-32;
/** 1.5 · 2^52: added and taken away, it rounds a double below 2^51 to the nearest integer (`rnint`). */
const ROUNDING = 6755399441055744.0;
const TWO_24 = 1.67772160000000000000e+07;
const TWO_M24 = 5.96046447753906250000e-08;

/** The remainder of the last reduction, `x − n·π/2 = REMAINDER[0] + REMAINDER[1]`. */
const REMAINDER = new Float64Array(2);

/**
 * `x − n·π/2` for the integer `n` nearest `x · 2/π`, into `REMAINDER` as a
 * head and a tail, answering `n` (the large arguments' `n` modulo 8, which
 * is all its callers read): `__ieee754_rem_pio2`, for a finite `x` with
 * |x| above π/4.
 */
function remPio2(x) {
  const hx = highWord(x);
  const ix = hx & 0x7fffffff;
  if (ix <= 0x400f6a7a) {
    // |x| up to about 5π/4, unless it is close to π/2 or π, where the subtraction cancels.
    if ((ix & 0xfffff) !== 0x921fb) {
      if (ix <= 0x4002d97c) return remSmall(x, hx > 0 ? 1 : -1);
      return remSmall(x, hx > 0 ? 2 : -2);
    }
  } else if (ix <= 0x401c463b) {
    // |x| up to about 9π/4, unless it is close to 3π/2 or 2π.
    if (ix <= 0x4015fdbc) {
      if (ix !== 0x4012d97c) return remSmall(x, hx > 0 ? 3 : -3);
    } else if (ix !== 0x401921fb) {
      return remSmall(x, hx > 0 ? 4 : -4);
    }
  } else if (ix >= 0x413921fb) {
    // |x| from about 2^20 · π/2: Payne and Hanek's reduction.
    return remLarge(x, hx, ix);
  }
  // |x| below about 2^20 · π/2: x − n · π/2 with π/2 in up to three parts, as many as the cancellation needs.
  const fn = (x * INV_PIO2 + ROUNDING) - ROUNDING;
  const n = Math.trunc(fn);
  let r = x - fn * PIO2_1;
  let w = fn * PIO2_1T;
  const j = ix >> 20;
  let y0 = r - w;
  let i = j - ((highWord(y0) >> 20) & 0x7ff);
  if (i > 16) {
    let t = r;
    w = fn * PIO2_2;
    r = t - w;
    w = fn * PIO2_2T - ((t - r) - w);
    y0 = r - w;
    i = j - ((highWord(y0) >> 20) & 0x7ff);
    if (i > 49) {
      t = r;
      w = fn * PIO2_3;
      r = t - w;
      w = fn * PIO2_3T - ((t - r) - w);
      y0 = r - w;
    }
  }
  REMAINDER[0] = y0;
  REMAINDER[1] = (r - y0) - w;
  return n;
}

/** `x − n·π/2` for `n` from −4 to 4 other than 0, by one subtraction of `n` times π/2's first part, good to 85 bits. */
function remSmall(x, n) {
  const z = x - n * PIO2_1;
  const y0 = z - n * PIO2_1T;
  REMAINDER[0] = y0;
  REMAINDER[1] = (z - y0) - n * PIO2_1T;
  return n;
}

/** The pieces of 24 bits of |x| for `kernelRemPio2`. */
const PIECES = new Float64Array(3);
/** Its answer: the remainder of |x| as a head and a tail. */
const PIECES_REMAINDER = new Float64Array(2);

/** `__ieee754_rem_pio2` for |x| from about 2^20 · π/2: |x| cut into pieces of 24 bits, reduced by `kernelRemPio2`. */
function remLarge(x, hx, ix) {
  // z = |x| · 2^−e0, with e0 = ilogb(|x|) − 23.
  const e0 = (ix >> 20) - 1046;
  let z = fromWords(ix - (e0 << 20), lowWord(x));
  for (let i = 0; i < 2; i++) {
    PIECES[i] = Math.trunc(z);
    z = (z - PIECES[i]) * TWO_24;
  }
  PIECES[2] = z;
  let count = 3;
  while (PIECES[count - 1] === 0) count--;
  const n = kernelRemPio2(e0, count);
  if (hx < 0) {
    REMAINDER[0] = -PIECES_REMAINDER[0];
    REMAINDER[1] = -PIECES_REMAINDER[1];
    return -n;
  }
  REMAINDER[0] = PIECES_REMAINDER[0];
  REMAINDER[1] = PIECES_REMAINDER[1];
  return n;
}

/**
 * The bits of 2/π after the binary point, 24 a word (word `i` is bits
 * `24i` to `24i + 23`): what a double's reduction reaches (`k_rem_pio2.c`'s
 * `ipio2` as far as a double's exponent needs it).
 */
const IPIO2 = Int32Array.of(
  0xA2F983, 0x6E4E44, 0x1529FC, 0x2757D1, 0xF534DD, 0xC0DB62,
  0x95993C, 0x439041, 0xFE5163, 0xABDEBB, 0xC561B7, 0x246E3A,
  0x424DD2, 0xE00649, 0x2EEA09, 0xD1921C, 0xFE1DEB, 0x1CB129,
  0xA73EE8, 0x8235F5, 0x2EBB44, 0x84E99C, 0x7026B4, 0x5F7E41,
  0x3991D6, 0x398353, 0x39F49C, 0x845F8B, 0xBDF928, 0x3B1FF8,
  0x97FFDE, 0x05980F, 0xEF2F11, 0x8B5A0A, 0x6D1F6D, 0x367ECF,
  0x27CB09, 0xB74F46, 0x3F669E, 0x5FEA2D, 0x7527BA, 0xC7EBE5,
  0xF17B3D, 0x0739F7, 0x8A5292, 0xEA6BFB, 0x5FB11F, 0x8D5D08,
  0x560330, 0x46FC7B, 0x6BABF0, 0xCFBC20, 0x9AF436, 0x1DA9E3,
  0x91615E, 0xE61B08, 0x659985, 0x5F14A0, 0x68408D, 0xFFD880,
  0x4D7327, 0x310606, 0x1556CA, 0x73A8C9, 0x60E27B, 0xC08C6B,
);

/** π/2 cut into pieces of 24 bits. */
const PIO2_PIECES = Float64Array.of(
  1.57079625129699707031e+00,
  7.54978941586159635335e-08,
  5.39030252995776476554e-15,
  3.28200341580791294123e-22,
  1.27065575308067607349e-29,
  1.22933308981111328932e-36,
  2.73370053816464559624e-44,
  2.16741683877804819444e-51,
);

/** Terms of `IPIO2` the reduction starts with, less one, for a double's 53 bits (`init_jk[1]`). */
const JK = 4;
// `kernelRemPio2`'s working arrays (`f`, `q`, `fq`, `iq` of the C, 20 each).
const RF = new Float64Array(20);
const RQ = new Float64Array(20);
const RFQ = new Float64Array(20);
const RIQ = new Int32Array(20);

/**
 * `__kernel_rem_pio2` at a double's precision (`prec` 1): |x| (`PIECES`,
 * `count` pieces of 24 bits, the first scaled by 2^e0) times 2/π, its
 * integer part modulo 8 answered, its fraction times π/2 written to
 * `PIECES_REMAINDER` as a head and a tail.
 */
function kernelRemPio2(e0, count) {
  const jp = JK;
  const jx = count - 1;
  let jv = Math.trunc((e0 - 3) / 24);
  if (jv < 0) jv = 0;
  let q0 = e0 - 24 * (jv + 1);

  // f[0 … jx + JK] = IPIO2[jv − jx … jv + JK].
  let j = jv - jx;
  const m = jx + JK;
  for (let i = 0; i <= m; i++, j++) RF[i] = j < 0 ? 0 : IPIO2[j];

  // q[0 … JK].
  for (let i = 0; i <= JK; i++) {
    let fw = 0;
    for (j = 0; j <= jx; j++) fw += PIECES[j] * RF[jx + i - j];
    RQ[i] = fw;
  }

  let jz = JK;
  let z = 0;
  let n = 0;
  let ih = 0;
  for (;;) {
    // q in pieces of 24 bits into iq, in reverse.
    z = RQ[jz];
    for (let i = 0, k = jz; k > 0; i++, k--) {
      const fw = Math.trunc(TWO_M24 * z);
      RIQ[i] = Math.trunc(z - TWO_24 * fw);
      z = RQ[k - 1] + fw;
    }

    // n, the integer part modulo 8.
    z *= powerOfTwo(q0);
    z -= 8 * Math.floor(z * 0.125);
    n = Math.trunc(z);
    z -= n;
    ih = 0;
    if (q0 > 0) {
      // n needs the bits of iq[jz − 1] above the point.
      const i = RIQ[jz - 1] >> (24 - q0);
      n += i;
      RIQ[jz - 1] -= i << (24 - q0);
      ih = RIQ[jz - 1] >> (23 - q0);
    } else if (q0 === 0) {
      ih = RIQ[jz - 1] >> 23;
    } else if (z >= 0.5) {
      ih = 2;
    }

    if (ih > 0) {
      // The fraction is at or above one half: 1 − q, and n one more.
      n += 1;
      let carry = 0;
      for (let i = 0; i < jz; i++) {
        const word = RIQ[i];
        if (carry === 0) {
          if (word !== 0) {
            carry = 1;
            RIQ[i] = 0x1000000 - word;
          }
        } else {
          RIQ[i] = 0xffffff - word;
        }
      }
      if (q0 === 1) RIQ[jz - 1] &= 0x7fffff;
      else if (q0 === 2) RIQ[jz - 1] &= 0x3fffff;
      if (ih === 2) {
        z = 1 - z;
        if (carry !== 0) z -= powerOfTwo(q0);
      }
    }

    // Too much cancelled: more terms of 2/π, and again.
    if (z !== 0) break;
    let any = 0;
    for (let i = jz - 1; i >= JK; i--) any |= RIQ[i];
    if (any !== 0) break;
    let k = 1;
    while (RIQ[JK - k] === 0) k++;
    for (let i = jz + 1; i <= jz + k; i++) {
      RF[jx + i] = IPIO2[jv + i];
      let fw = 0;
      for (j = 0; j <= jx; j++) fw += PIECES[j] * RF[jx + i - j];
      RQ[i] = fw;
    }
    jz += k;
  }

  // The zero pieces cut off, or z cut into pieces of 24 bits.
  if (z === 0) {
    jz -= 1;
    q0 -= 24;
    while (RIQ[jz] === 0) {
      jz--;
      q0 -= 24;
    }
  } else {
    z *= powerOfTwo(-q0);
    if (z >= TWO_24) {
      const fw = Math.trunc(TWO_M24 * z);
      RIQ[jz] = Math.trunc(z - TWO_24 * fw);
      jz += 1;
      q0 += 24;
      RIQ[jz] = fw;
    } else {
      RIQ[jz] = Math.trunc(z);
    }
  }

  // The pieces as doubles.
  let fw = powerOfTwo(q0);
  for (let i = jz; i >= 0; i--) {
    RQ[i] = fw * RIQ[i];
    fw *= TWO_M24;
  }

  // π/2 times them.
  for (let i = jz; i >= 0; i--) {
    fw = 0;
    for (let k = 0; k <= jp && k <= jz - i; k++) fw += PIO2_PIECES[k] * RQ[i + k];
    RFQ[jz - i] = fw;
  }

  // Their sum as a head and a tail.
  fw = 0;
  for (let i = jz; i >= 0; i--) fw += RFQ[i];
  PIECES_REMAINDER[0] = ih === 0 ? fw : -fw;
  fw = RFQ[0] - fw;
  for (let i = 1; i <= jz; i++) fw += RFQ[i];
  PIECES_REMAINDER[1] = ih === 0 ? fw : -fw;
  return n & 7;
}

/**
 * sin(x + tail) for an angle already in [−π/4, π/4] held as a head `x` and
 * a tail below half a unit in the last place of `x`: msun's kernel, which
 * `sin` reduces every argument to, for a caller that knows its angle to
 * more than a double (the FFT's twiddles, `fft.js`). Under one unit in the
 * last place from the true sine of `x + tail`; with a tail of 0, `sin(x)`.
 *
 * @param {number} x - |x| ≤ π/4
 * @param {number} tail
 * @returns {number}
 */
export function sinOfReduced(x, tail) {
  if (tail === 0) return sin(x);
  return kernelSin(x, tail, 1);
}

/**
 * cos(x + tail) for an angle in [−π/4, π/4] held as a head and a tail
 * (`sinOfReduced`): msun's kernel. Under one unit in the last place; with
 * a tail of 0, `cos(x)`.
 *
 * @param {number} x - |x| ≤ π/4
 * @param {number} tail
 * @returns {number}
 */
export function cosOfReduced(x, tail) {
  if (tail === 0) return cos(x);
  return kernelCos(x, tail);
}

/**
 * The sine of `x` (radians), for every double: `sin(±0)` is ±0, of
 * ±Infinity and of NaN NaN. "Nearly rounded", as msun says: under one unit
 * in the last place.
 *
 * @param {number} x
 * @returns {number}
 */
export function sin(x) {
  const ix = highWord(x) & 0x7fffffff;
  if (ix <= 0x3fe921fb) {
    // |x| up to about π/4; below 2^−26 sin(x) rounds to x (and keeps the sign of −0).
    if (ix < 0x3e500000) return x;
    return kernelSin(x, 0, 0);
  }
  // ±Infinity or NaN: msun's x − x, the quiet NaN.
  if (ix >= 0x7ff00000) return QUIET_NAN;
  const n = remPio2(x) & 3;
  if (n === 0) return kernelSin(REMAINDER[0], REMAINDER[1], 1);
  if (n === 1) return kernelCos(REMAINDER[0], REMAINDER[1]);
  if (n === 2) return -kernelSin(REMAINDER[0], REMAINDER[1], 1);
  return -kernelCos(REMAINDER[0], REMAINDER[1]);
}

/**
 * The cosine of `x` (radians), for every double: `cos(±0)` is 1, of
 * ±Infinity and of NaN NaN. Under one unit in the last place.
 *
 * @param {number} x
 * @returns {number}
 */
export function cos(x) {
  const ix = highWord(x) & 0x7fffffff;
  if (ix <= 0x3fe921fb) {
    // |x| up to about π/4; below 2^−27 · √2 cos(x) rounds to 1.
    if (ix < 0x3e46a09e) return 1;
    return kernelCos(x, 0);
  }
  // ±Infinity or NaN: msun's x − x, the quiet NaN.
  if (ix >= 0x7ff00000) return QUIET_NAN;
  const n = remPio2(x) & 3;
  if (n === 0) return kernelCos(REMAINDER[0], REMAINDER[1]);
  if (n === 1) return -kernelSin(REMAINDER[0], REMAINDER[1], 1);
  if (n === 2) return -kernelCos(REMAINDER[0], REMAINDER[1]);
  return kernelSin(REMAINDER[0], REMAINDER[1], 1);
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
// log1pFloat32
// ---------------------------------------------------------------------------

/** Below it `1 + x` keeps too little of `x` for the table's logarithm. */
const LOG1P_TABLE_LEAST = 0.015625;
/** Around a logarithm by the table, bounds the true one and `log1p`'s lie within: 1 ∓ 2^−40. */
const LOG1P_BELOW = 1 - 2 ** -40;
const LOG1P_ABOVE = 1 + 2 ** -40;

/**
 * `Math.fround(log1p(x))`, the same bits for every `x`, at a part of its
 * cost: for a hot loop whose results are kept as float32.
 *
 * From 1/64 on, the logarithm of `u = 1 + x` is taken as `tablePow` takes
 * it, with a polynomial of degree 5 (|t| < 1/255, so what it leaves out is
 * under 6e-16). With the rounding of `u`, of `t`, of the table and of the
 * sums it is under 1.1e-15, of a logarithm of 0.0155 or more: a relative error
 * under 1e-13, a ninth of the bounds' 2^−40. Where both bounds round to one
 * float32, so does `log1p(x)`, which lies between them; where they do not (one
 * value in some 30,000), and below 1/64, `log1p` itself answers.
 *
 * @param {number} x
 * @returns {number}
 */
export function log1pFloat32(x) {
  if (x >= LOG1P_TABLE_LEAST && x < Infinity) {
    const u = 1 + x;
    const high = highWord(u);
    const e = (high >> 20) - 1023;
    const j = (high >> 13) & 127;
    const t = u * TWO_POW[1024 - e] * INV_C[j] - 1;
    const l = t * (1 + t * (-0.5 + t * (0.3333333333333333 + t * (-0.25 + t * 0.2))));
    const y = e * LN2_HI + ((l - LOG_INV_C[j]) + e * LN2_LO);
    const below = Math.fround(y * LOG1P_BELOW);
    if (below === Math.fround(y * LOG1P_ABOVE)) return below;
  }
  return Math.fround(log1p(x));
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
  if (!Number.isInteger(k)) return QUIET_NAN;
  if (k > 1023) return Infinity;
  if (k < -1074) return 0;
  // One bit of the mantissa field: bit k + 1074, counted from the low end.
  const bit = k + 1074;
  return bit >= 32 ? fromWords(1 << (bit - 32), 0) : fromWords(0, (1 << bit) >>> 0);
}

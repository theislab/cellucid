/**
 * @fileoverview The special functions the app's statistics take their
 * p-values and estimates from, once each: the log-gamma function, the
 * regularized incomplete gamma and beta functions, the tails of the normal,
 * Student's t, χ² and F distributions built on them, and the polygamma
 * functions with limma's two helpers.
 *
 * Every elementary function comes from `det-math.js`, and the rest is
 * `+ − × ÷`, `Math.sqrt` and comparisons, so each answer is the same bits
 * in every engine. A tail that a caller can form exactly is passed as its
 * own argument (`betaRegularized`'s `complement`), so an upper tail keeps its
 * precision where `1 − x` would round.
 *
 * Reference values (SciPy 1.16's `scipy.special`) and what they hold:
 * `tests/numerics-special.test.mjs`.
 *
 * @module numerics/special
 */

import { cbrt, exp, log, log1p } from './det-math.js';

/** ln 2, the double nearest it. */
const LN2 = 0.6931471805599453;

// ============================================================================
// The log-gamma function
// ============================================================================

/** ln √(2π), the double nearest it. */
const LN_SQRT_2PI = 0.9189385332046728;

/** Lanczos' coefficients for g = 7, nine terms. */
const LANCZOS_G = 7;
const LANCZOS = [
  0.99999999999980993,
  676.5203681218851,
  -1259.1392167224028,
  771.32342877765313,
  -176.61502916214059,
  12.507343278686905,
  -0.13857109526572012,
  9.9843695780195716e-6,
  1.5056327351493116e-7
];

/**
 * ln Γ(z) for z > 0, by Lanczos' approximation (g = 7, nine terms), whose
 * relative error in Γ is near 1e-15 for z ≥ ½. Below ½ it steps up by
 * Γ(z) = Γ(z + 1) / z, which needs no sine.
 *
 * @param {number} z
 * @returns {number} NaN for z ≤ 0 or NaN; Infinity at Infinity
 */
export function gammaLn(z) {
  if (!(z > 0)) return NaN;
  if (z === Infinity) return Infinity;
  if (z < 0.5) return gammaLn(z + 1) - log(z);
  const shifted = z - 1;
  let sum = LANCZOS[0];
  for (let i = 1; i < LANCZOS_G + 2; i++) sum += LANCZOS[i] / (shifted + i);
  const t = shifted + LANCZOS_G + 0.5;
  return LN_SQRT_2PI + (shifted + 0.5) * log(t) - t + log(sum);
}

/** Bernoulli numbers B2 … B16, for the asymptotic series. */
const BERNOULLI = [1 / 6, -1 / 30, 1 / 42, -1 / 30, 5 / 66, -691 / 2730, 7 / 6, -3617 / 510];
/** Where the asymptotic series start; smaller arguments are taken another way. */
const ASYMPTOTIC_FROM = 12;

/**
 * What Stirling's formula leaves of ln Γ(z): ln Γ(z) − ((z − ½) ln z − z +
 * ln √(2π)), by its series to B16, for z ≥ 12 (where the first term left
 * out is under 1e-19).
 *
 * A difference of two log-gammas of large arguments, taken as two numbers
 * near z ln z, keeps an absolute error near z ln z · 2^−52; taken through
 * this remainder and `log1p`, it keeps the error the arguments carry.
 */
function stirlingRemainder(z) {
  const inverseSquare = 1 / (z * z);
  let power = 1 / z;
  let sum = 0;
  for (let k = 1; k <= BERNOULLI.length; k++) {
    sum += BERNOULLI[k - 1] / (2 * k * (2 * k - 1)) * power;
    power *= inverseSquare;
  }
  return sum;
}

/**
 * ln Γ(a + x) − ln Γ(a) for a > 0 and x ≥ 0, without the cancellation of
 * two log-gammas near a ln a: from a = 12 on, Stirling's form
 * `(a − ½)·ln(1 + x/a) + x·ln(a + x) − x` and the two remainders; below it,
 * the two log-gammas (their sizes keep the difference's error small).
 *
 * @param {number} a
 * @param {number} x
 * @returns {number}
 */
export function gammaLnRatio(a, x) {
  if (x === 0) return 0;
  if (a < ASYMPTOTIC_FROM) return gammaLn(a + x) - gammaLn(a);
  return (a - 0.5) * log1p(x / a) + x * log(a + x) - x + stirlingRemainder(a + x) - stirlingRemainder(a);
}

// ============================================================================
// The regularized incomplete gamma function
// ============================================================================

const GAMMA_EPSILON = 1e-14;
const GAMMA_MIN_ITERATIONS = 1000;
const GAMMA_MAX_ITERATIONS = 100000;
const GAMMA_FPMIN = 1e-300;

/** The iterations a series or continued fraction of shape `a` may take: it converges in about √a terms. */
function gammaIterations(a) {
  return Math.min(GAMMA_MAX_ITERATIONS, Math.max(GAMMA_MIN_ITERATIONS, Math.ceil(16 * Math.sqrt(a))));
}

/**
 * e^−x x^a / Γ(a). From a = 12 on, Stirling's form a·(ln(1 + u) − u) +
 * ½ ln a − ln √(2π) − (its remainder), u = (x − a)/a, so the two large
 * terms a ln x and ln Γ(a) do not cancel in the exponent.
 */
function gammaFront(a, x) {
  if (a < ASYMPTOTIC_FROM) return exp(-x + a * log(x) - gammaLn(a));
  const u = (x - a) / a;
  return exp(a * (log1p(u) - u) + 0.5 * log(a) - LN_SQRT_2PI - stirlingRemainder(a));
}

/** P(a, x) by its series, for x < a + 1; NaN when it does not converge. */
function gammaSeries(a, x) {
  let sum = 1 / a;
  let term = sum;
  let ap = a;
  const iterations = gammaIterations(a);
  for (let n = 1; n <= iterations; n++) {
    ap += 1;
    term *= x / ap;
    sum += term;
    if (Math.abs(term) <= Math.abs(sum) * GAMMA_EPSILON) return sum * gammaFront(a, x);
  }
  return NaN;
}

/** Q(a, x) by its continued fraction (modified Lentz), for x ≥ a + 1; NaN when it does not converge. */
function gammaContinuedFraction(a, x) {
  let b = x + 1 - a;
  if (Math.abs(b) < GAMMA_FPMIN) b = GAMMA_FPMIN;
  let c = 1 / GAMMA_FPMIN;
  let d = 1 / b;
  let h = d;
  const iterations = gammaIterations(a);
  for (let i = 1; i <= iterations; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < GAMMA_FPMIN) d = GAMMA_FPMIN;
    c = b + an / c;
    if (Math.abs(c) < GAMMA_FPMIN) c = GAMMA_FPMIN;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) <= GAMMA_EPSILON) return gammaFront(a, x) * h;
  }
  return NaN;
}

/**
 * The regularized upper incomplete gamma function Q(a, x) = Γ(a, x) / Γ(a):
 * one minus its series below x = a + 1, its continued fraction above.
 *
 * @param {number} a - Shape, above 0
 * @param {number} x - Not negative
 * @returns {number} In [0, 1]; NaN for an argument out of range, or where
 *   neither expansion converges within its iterations
 */
export function gammaQ(a, x) {
  if (!(a > 0) || !(x >= 0)) return NaN;
  if (x === 0) return 1;
  if (x === Infinity) return 0;
  if (a === Infinity) return NaN;
  const value = x < a + 1 ? 1 - gammaSeries(a, x) : gammaContinuedFraction(a, x);
  return Math.min(1, Math.max(0, value));
}

// ============================================================================
// The regularized incomplete beta function
// ============================================================================

const BETA_TINY = 1e-300;
const BETA_MAX_ITERATIONS = 100_000;

/**
 * x^a y^b / B(a, b), y = 1 − x. The logarithm of the larger of x and y is
 * `log1p` of minus the smaller, which carries the precision (x near 1 is
 * known to about 2^−53 absolute, its complement to 2^−53 relative), so a
 * large shape does not multiply the rounding of the larger. A shape of 12 or
 * more takes its log-gamma through Stirling's form, so ln Γ(a + b) − ln Γ(a)
 * is `(a − ½)·ln(1 + b/a) + b ln(a + b) − b` and the remainders, never the
 * difference of two numbers near a ln a.
 */
function betaFront(x, y, a, b) {
  const powers = x <= y ? a * log(x) + b * log1p(-x) : a * log1p(-y) + b * log(y);
  if (a < ASYMPTOTIC_FROM && b < ASYMPTOTIC_FROM) return exp(gammaLn(a + b) - gammaLn(a) - gammaLn(b) + powers);
  if (a >= ASYMPTOTIC_FROM && b >= ASYMPTOTIC_FROM) {
    // ln(1/B(a, b)) = a ln((a + b)/a) + b ln((a + b)/b) + ½ ln(ab/(a + b)) − ln √(2π) + r(a + b) − r(a) − r(b).
    return exp(powers + a * log1p(b / a) + b * log1p(a / b) + 0.5 * log((a * b) / (a + b)) - LN_SQRT_2PI
      + stirlingRemainder(a + b) - stirlingRemainder(a) - stirlingRemainder(b));
  }
  const large = Math.max(a, b);
  const small = Math.min(a, b);
  const ratio = (large - 0.5) * log1p(small / large) + small * log(large + small) - small
    + stirlingRemainder(large + small) - stirlingRemainder(large);
  return exp(powers + ratio - gammaLn(small));
}

/**
 * The regularized incomplete beta function I_x(a, b), by its continued
 * fraction (modified Lentz) on the side where it converges, iterated until
 * a step changes nothing (R's `pbeta` tolerance; at most 100,000 steps).
 *
 * `complement` is 1 − x as the caller can form it exactly (for Student's t,
 * `t² / (df + t²)` beside `df / (df + t²)`), so the upper tail, which this
 * evaluates as `1 − I` of the other side or directly, keeps its precision.
 *
 * @param {number} x - In [0, 1]
 * @param {number} complement - 1 − x
 * @param {number} a - Above 0
 * @param {number} b - Above 0
 * @returns {number}
 */
export function betaRegularized(x, complement, a, b) {
  if (x <= 0) return 0;
  if (complement <= 0) return 1;
  if (x > (a + 1) / (a + b + 2)) return 1 - betaRegularized(complement, x, b, a);
  const front = betaFront(x, complement, a, b) / a;
  let c = 1;
  // 1 − (a + b)x/(a + 1), from the smaller of x and its complement: near
  // x = 1 the subtraction would cancel to the rounding of x.
  let d = x <= complement ? 1 - ((a + b) * x) / (a + 1) : (1 - b + (a + b) * complement) / (a + 1);
  if (Math.abs(d) < BETA_TINY) d = BETA_TINY;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= BETA_MAX_ITERATIONS; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((a + m2 - 1) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < BETA_TINY) d = BETA_TINY;
    c = 1 + aa / c;
    if (Math.abs(c) < BETA_TINY) c = BETA_TINY;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (a + b + m) * x) / ((a + m2) * (a + m2 + 1));
    d = 1 + aa * d;
    if (Math.abs(d) < BETA_TINY) d = BETA_TINY;
    c = 1 + aa / c;
    if (Math.abs(c) < BETA_TINY) c = BETA_TINY;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 1e-16) break;
  }
  return front * h;
}

// ============================================================================
// The tails of the normal, Student's t, χ² and F distributions
// ============================================================================

/**
 * The standard normal's upper tail P(Z > z), as ½ Q(½, z²/2) for z ≥ 0, so a
 * far tail is not one minus a number rounded to one.
 *
 * @param {number} z
 * @returns {number}
 */
export function normalSurvival(z) {
  if (Number.isNaN(z)) return NaN;
  if (z === Infinity) return 0;
  if (z === -Infinity) return 1;
  const tail = 0.5 * gammaQ(0.5, (z * z) / 2);
  return z >= 0 ? tail : 1 - tail;
}

/**
 * The two-sided p-value of Student's t, `2 · pt(−|t|, df)`: the incomplete
 * beta's upper tail I(df/(df + t²); df/2, ½) for every finite df, and the
 * normal at an infinite df. (R's `pt` also takes the incomplete beta at
 * every df; the normal approximation it once took above 400,000 df is off by
 * up to 1e-6 relative at t = 20.)
 *
 * @param {number} t
 * @param {number} df - Above 0
 * @returns {number} In [0, 1]; NaN for a NaN t or a df not above 0
 */
export function tTwoSidedP(t, df) {
  if (Number.isNaN(t) || !(df > 0)) return NaN;
  const x = Math.abs(t);
  if (x === Infinity) return 0;
  if (df === Infinity) return 2 * normalSurvival(x);
  const squared = x * x;
  return betaRegularized(df / (df + squared), squared / (df + squared), df / 2, 0.5);
}

/**
 * The χ² distribution's upper tail, Q(df/2, statistic/2). Where the
 * incomplete gamma does not converge within its iterations (a df in the
 * millions), the Wilson–Hilferty normal approximation of the cube root.
 *
 * @param {number} statistic
 * @param {number} df - Above 0
 * @returns {number}
 */
export function chiSquaredSurvival(statistic, df) {
  if (!(df > 0) || df === Infinity || Number.isNaN(statistic)) return NaN;
  if (statistic <= 0) return 1;
  if (statistic === Infinity) return 0;
  const probability = gammaQ(df / 2, statistic / 2);
  if (!Number.isNaN(probability)) return probability;
  const z = (cbrt(statistic / df) - (1 - 2 / (9 * df))) / Math.sqrt(2 / (9 * df));
  return normalSurvival(z);
}

/**
 * The F distribution's upper tail, I(df2/(df2 + df1·f); df2/2, df1/2), with
 * its complement `df1·f / (df2 + df1·f)` formed exactly.
 *
 * @param {number} f
 * @param {number} df1 - Above 0, finite
 * @param {number} df2 - Above 0, finite
 * @returns {number}
 */
export function fSurvival(f, df1, df2) {
  if (!(df1 > 0) || !(df2 > 0) || df1 === Infinity || df2 === Infinity) return NaN;
  if (Number.isNaN(f)) return NaN;
  if (f <= 0) return 1;
  if (f === Infinity) return 0;
  const scaled = df1 * f;
  return betaRegularized(df2 / (df2 + scaled), scaled / (df2 + scaled), df2 / 2, df1 / 2);
}

// ============================================================================
// The F distribution, its χ² limit included
// ============================================================================

/**
 * The F distribution's lower (`upper` false) or upper tail at `f`; an
 * infinite `df2` is the limit, χ²_df1 / df1.
 *
 * @param {number} f
 * @param {number} df1 - Above 0, finite
 * @param {number} df2 - Above 0; Infinity for the χ² limit
 * @param {boolean} upper
 * @returns {number}
 */
export function fTail(f, df1, df2, upper) {
  if (!(df1 > 0) || df1 === Infinity || !(df2 > 0) || Number.isNaN(f)) return NaN;
  if (f <= 0) return upper ? 1 : 0;
  if (f === Infinity) return upper ? 0 : 1;
  if (df2 === Infinity) {
    const q = gammaQ(df1 / 2, (df1 * f) / 2);
    return upper ? q : 1 - q;
  }
  const scaled = df1 * f;
  const x = df2 / (df2 + scaled);
  const complement = scaled / (df2 + scaled);
  return upper ? betaRegularized(x, complement, df2 / 2, df1 / 2) : betaRegularized(complement, x, df1 / 2, df2 / 2);
}

/**
 * The F distribution's density at `f` (R's `df`); an infinite `df2` is the
 * χ² limit's, `df1 · dchisq(df1·f, df1)`.
 *
 * @param {number} f
 * @param {number} df1 - Above 0, finite
 * @param {number} df2 - Above 0; Infinity for the χ² limit
 * @returns {number}
 */
export function fDensity(f, df1, df2) {
  if (!(f > 0) || f === Infinity) return 0;
  const half = df1 / 2;
  if (df2 === Infinity) {
    const x = df1 * f;
    return exp(log(df1) + (half - 1) * log(x) - x / 2 - half * LN2 - gammaLn(half));
  }
  return exp(gammaLnRatio(df2 / 2, half) - gammaLn(half) + half * log(df1 / df2) + (half - 1) * log(f) - (half + df2 / 2) * log1p((df1 * f) / df2));
}

/**
 * The F distribution's quantile of lower (`upper` false) or upper tail
 * probability `p` (R's `qf`): the incomplete beta's inverse in the variable
 * whose tail is `p`, by Newton's steps in a bracket (`betaQuantile`); at an
 * infinite `df2`, the incomplete gamma's by bisection, until the bracket
 * holds no double between its ends.
 *
 * @param {number} p - In (0, 1)
 * @param {number} df1 - Above 0, finite
 * @param {number} df2 - Above 0; Infinity for the χ² limit
 * @param {boolean} upper
 * @returns {number}
 */
export function fQuantile(p, df1, df2, upper) {
  if (!(p > 0 && p < 1) || !(df1 > 0) || df1 === Infinity || !(df2 > 0)) return NaN;
  if (df2 === Infinity) {
    // χ²: the quantile q of df1·F, bracketed by doubling, then halved.
    let low = 0;
    let high = df1;
    const below = q => (upper ? gammaQ(df1 / 2, q / 2) > p : 1 - gammaQ(df1 / 2, q / 2) < p);
    while (below(high)) {
      low = high;
      high *= 2;
    }
    for (;;) {
      const middle = (low + high) / 2;
      if (middle <= low || middle >= high) break;
      if (below(middle)) low = middle;
      else high = middle;
    }
    return (low + high) / 2 / df1;
  }
  // Lower: t with I_t(df1/2, df2/2) = p, F = (df2/df1)·t/(1 − t). Upper: s with I_s(df2/2, df1/2) = p,
  // F = (df2/df1)·(1 − s)/s.
  const t = betaQuantile(p, upper ? df2 / 2 : df1 / 2, upper ? df1 / 2 : df2 / 2);
  return upper ? ((df2 / df1) * (1 - t)) / t : ((df2 / df1) * t) / (1 - t);
}

/**
 * The t in (0, 1) with `I_t(a, b) = p`: Newton's steps on the incomplete
 * beta (its derivative the beta density, `betaFront / (t·(1 − t))`) inside
 * a bracket that each evaluation narrows, a step that would leave the
 * bracket replaced by its midpoint, until a step moves t by no more than
 * four of its last bits or the bracket holds no double between its ends.
 */
function betaQuantile(p, a, b) {
  let low = 0;
  let high = 1;
  let t = 0.5;
  for (let step = 0; step < 2000; step++) {
    const value = betaRegularized(t, 1 - t, a, b);
    if (value < p) low = t;
    else high = t;
    const density = betaFront(t, 1 - t, a, b) / (t * (1 - t));
    let next = density > 0 ? t - (value - p) / density : NaN;
    if (!(next > low && next < high)) next = (low + high) / 2;
    if (Math.abs(next - t) <= 4 * Number.EPSILON * t || next <= low || next >= high) return next;
    t = next;
  }
  return t;
}

// ============================================================================
// Polygamma functions
// ============================================================================

/**
 * ψ′(x), the trigamma function, for x > 0.
 *
 * @param {number} x
 * @returns {number}
 */
export function trigamma(x) {
  if (!(x > 0)) return NaN;
  let shift = 0;
  while (x < ASYMPTOTIC_FROM) {
    shift += 1 / (x * x);
    x += 1;
  }
  const inverseSquare = 1 / (x * x);
  let series = 0;
  let power = inverseSquare / x;
  for (let k = 1; k <= BERNOULLI.length; k++) {
    series += BERNOULLI[k - 1] * power;
    power *= inverseSquare;
  }
  return shift + 1 / x + inverseSquare / 2 + series;
}

/**
 * ψ″(x), for x > 0 (R's `psigamma(x, deriv = 2)`).
 *
 * @param {number} x
 * @returns {number}
 */
export function tetragamma(x) {
  if (!(x > 0)) return NaN;
  let shift = 0;
  while (x < ASYMPTOTIC_FROM) {
    shift -= 2 / (x * x * x);
    x += 1;
  }
  const inverseSquare = 1 / (x * x);
  let series = 0;
  let power = inverseSquare * inverseSquare;
  for (let k = 1; k <= BERNOULLI.length; k++) {
    series += (2 * k + 1) * BERNOULLI[k - 1] * power;
    power *= inverseSquare;
  }
  return shift - inverseSquare - inverseSquare / x - series;
}

/**
 * limma's `logmdigamma`: log(x) − ψ(x) for x > 0, without the cancellation
 * of the two terms at a large x.
 *
 * @param {number} x
 * @returns {number}
 */
export function logmdigamma(x) {
  if (!(x > 0)) return NaN;
  if (x < 5) {
    return log(x / (x + 5)) + logmdigamma(x + 5) + 1 / x + 1 / (x + 1) + 1 / (x + 2) + 1 / (x + 3) + 1 / (x + 4);
  }
  const y = 1 / (x * x);
  const tail = y * (-1 / 12 + y * (1 / 120 + y * (-1 / 252 + y * (1 / 240 + y * (-1 / 132 + y * (691 / 32760 + y * (-1 / 12 + (3617 * y) / 8160)))))));
  return 1 / (2 * x) - tail;
}

/**
 * limma's `trigammaInverse`: the y with ψ′(y) = x, by its Newton steps
 * (at most 50, until a step is under 1e-8 of y).
 *
 * @param {number} x - Not negative
 * @returns {number}
 */
export function trigammaInverse(x) {
  if (!(x >= 0)) return NaN;
  if (x > 1e7) return 1 / Math.sqrt(x);
  if (x < 1e-6) return 1 / x;
  let y = 0.5 + 1 / x;
  for (let iteration = 1; ; iteration++) {
    const tri = trigamma(y);
    const step = (tri * (1 - tri / x)) / tetragamma(y);
    y += step;
    if (-step / y < 1e-8 || iteration > 50) break;
  }
  return y;
}

/**
 * @fileoverview The special functions the app's statistics take their
 * p-values and estimates from, once each: the log-gamma function, the
 * regularized incomplete gamma and beta functions, the tails of the normal,
 * Student's t (with a noncentrality too), χ² and F distributions built on them, the normal's tail and
 * quantile in logarithms, the hypergeometric probability, and the polygamma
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

/**
 * Q(a, x) over e^−x x^a / Γ(a), by its continued fraction (modified Lentz), for x ≥ a + 1; NaN when it does not
 * converge.
 */
function gammaFraction(a, x) {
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
    if (Math.abs(delta - 1) <= GAMMA_EPSILON) return h;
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
  const value = x < a + 1 ? 1 - gammaSeries(a, x) : gammaFront(a, x) * gammaFraction(a, x);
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
  // The two sides' bounds sum to 1, and x and its complement each round: at the bound both can stand past theirs,
  // so the side is chosen once. The fraction converges on either there.
  return x > (a + 1) / (a + b + 2) ? 1 - betaFraction(complement, x, b, a) : betaFraction(x, complement, a, b);
}

/** I_x(a, b) by its continued fraction, for an x up to about (a + 1) / (a + b + 2) (`betaRegularized`). */
function betaFraction(x, complement, a, b) {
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

/** ln √(8π), the double nearest it. */
const LN_SQRT_8PI = 1.612085713764618;

/**
 * ln P(Z > z) of the standard normal, for every z: the logarithm of
 * `normalSurvival` where that is a sum, and from z² / 2 = 1.5 on the
 * continued fraction's own terms, `−z²/2 + ln z − ln √(8π) + ln(fraction)`,
 * which no far tail underflows.
 *
 * @param {number} z
 * @returns {number} −Infinity at Infinity, 0 at −Infinity
 */
export function normalLogSurvival(z) {
  if (Number.isNaN(z)) return NaN;
  if (z === Infinity) return -Infinity;
  if (z < 0) return log1p(-normalSurvival(-z));
  const x = (z * z) / 2;
  if (x < 1.5) return log(normalSurvival(z));
  return log(z) - LN_SQRT_8PI - x + log(gammaFraction(0.5, x));
}

/**
 * The z ≥ 0 whose upper tail P(Z > z) has the logarithm `logTail`, by
 * Halley's steps on `normalLogSurvival` from Abramowitz and Stegun's 26.2.23.
 * Working on the logarithm, it answers for tails far below the smallest
 * double.
 *
 * @param {number} logTail - At most ln ½
 * @returns {number} Infinity at −Infinity; NaN above ln ½
 */
export function normalQuantileOfLogSurvival(logTail) {
  if (!(logTail <= -LN2)) return NaN;
  if (logTail === -LN2) return 0;
  if (logTail === -Infinity) return Infinity;
  const t = Math.sqrt(-2 * logTail);
  let z = Math.max(0, t - (2.515517 + t * (0.802853 + t * 0.010328)) / (1 + t * (1.432788 + t * (0.189269 + t * 0.001308))));
  for (let step = 0; step < 60; step++) {
    const logOfZ = normalLogSurvival(z);
    // f = ln P(Z > z) − logTail; f′ = −h, the hazard φ(z) / P(Z > z); f″ = −h (h − z).
    const hazard = exp(-(z * z) / 2 - LN_SQRT_2PI - logOfZ);
    const newton = (logOfZ - logTail) / hazard;
    const next = Math.max(0, z + newton / (1 + newton * (hazard - z) / 2));
    if (Math.abs(next - z) <= 1e-9 * next) return next;
    z = next;
  }
  return z;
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
 * How often a two-sided t-test finds a difference that is there: P(|T| > t)
 * of Student's t with a noncentrality, as a function of the noncentrality,
 * for many of one `t` and one df (R's `pt(-t, df, ncp) + pt(t, df, ncp,
 * lower.tail = FALSE)`).
 *
 * T² is a noncentral F's, a Poisson mixture of central ones: the sum over j
 * of Poisson(j; ncp²/2) · I(df/(df + t²); df/2, j + ½), every term positive,
 * so nothing cancels. The incomplete betas are the same for every
 * noncentrality, each the one before and a term more, and are taken as far
 * as one is asked for or until they are 1.
 *
 * @param {number} t - Above 0
 * @param {number} df - Above 0; Infinity for the normal
 * @returns {(ncp: number) => number} In [0, 1]; NaN for a NaN
 */
export function noncentralTTail(t, df) {
  if (!(t > 0) || !(df > 0)) return () => NaN;
  if (t === Infinity) return () => 0;
  if (df === Infinity) return ncp => normalSurvival(t - ncp) + normalSurvival(t + ncp);
  const squared = t * t;
  const x = df / (df + squared);
  const complement = squared / (df + squared);
  const a = df / 2;
  const tails = [betaRegularized(x, complement, a, 0.5)];
  // I(x; a, b + 1) − I(x; a, b) = x^a y^b / (b B(a, b)), and each next by y (a + b) / (b + 1).
  let step = betaFront(x, complement, a, 0.5) / 0.5;
  let whole = false;
  const tailAt = j => {
    while (tails.length <= j && !whole) {
      const b = tails.length - 0.5;
      const next = tails[tails.length - 1] + step;
      // The steps shrink by more and more once they shrink; the rest of them is under a rounding of 1.
      const shrink = (complement * (a + b)) / (b + 1);
      whole = next >= 1 || (shrink < 1 && step * shrink < 2 ** -54 * (1 - shrink));
      tails.push(Math.min(next, 1));
      step *= shrink;
    }
    return j < tails.length ? tails[j] : 1;
  };
  return ncp => {
    if (Number.isNaN(ncp)) return NaN;
    const half = (ncp * ncp) / 2;
    if (half === 0) return tails[0];
    if (half === Infinity) return 1;
    // From the likeliest j down and up, until what is left of the mixture is under a rounding of the sum.
    const mode = Math.floor(half);
    const likeliest = exp(mode * log(half) - half - gammaLn(mode + 1));
    let sum = 0;
    for (let j = mode, weight = likeliest; j >= 0; weight *= j / half, j--) {
      const term = weight * tailAt(j);
      sum += term;
      if (weight < 2 ** -60 * sum) break;
    }
    for (let j = mode + 1, weight = likeliest * (half / (mode + 1)); weight > 2 ** -60 * sum; j++, weight *= half / j) sum += weight * tailAt(j);
    return Math.min(sum, 1);
  };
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
// The hypergeometric distribution
// ============================================================================

/** Stirling's remainder r(x) = ln x! − ((x + ½) ln x − x + ln √(2π)) of x = 1 … 11, below its series' reach (index 0 unused). */
const STIRLING_OF_SMALL = [
  0,
  0.08106146679532726,
  0.0413406959554093,
  0.02767792568499834,
  0.020790672103765093,
  0.016644691189821193,
  0.013876128823070748,
  0.01189670994589177,
  0.010411265261972096,
  0.009255462182712733,
  0.00833056343336287,
  0.007573675487951841
];

/** Stirling's remainder of a whole number from 1. */
function stirlingOfWhole(x) {
  return x < ASYMPTOTIC_FROM ? STIRLING_OF_SMALL[x] : stirlingRemainder(x);
}

/**
 * Loader's deviance x ln(x / mean) + mean − x, given x − mean as a caller
 * knows it exactly. Near the mean its two halves cancel, so it is taken from
 * v = (x − mean) / (x + mean): (x − mean) v + 2x (v³/3 + v⁵/5 + …).
 */
function deviance(x, mean, difference) {
  if (Math.abs(difference) < 0.1 * (x + mean)) {
    const v = difference / (x + mean);
    const squared = v * v;
    let sum = difference * v;
    let power = 2 * x * v;
    for (let odd = 3; ; odd += 2) {
      power *= squared;
      const next = sum + power / odd;
      if (next === sum) return sum;
      sum = next;
    }
  }
  return x * log(x / mean) - difference;
}

/**
 * ln of the binomial probability of x successes in m trials at the
 * probability part / whole: Stirling's remainders and the two deviances
 * (C. Loader, "Fast and accurate computation of binomial probabilities",
 * 2000), so no two large logarithms cancel. `x · whole − m · part` is a
 * difference of whole numbers a double holds, and exact.
 */
function binomialLogProbability(x, m, part, whole) {
  const rest = whole - part;
  if (x === 0) return m === 0 ? 0 : m * (part < rest ? log1p(-part / whole) : log(rest / whole));
  if (x === m) return m * (rest < part ? log1p(-rest / whole) : log(part / whole));
  const difference = (x * whole - m * part) / whole;
  return stirlingOfWhole(m) - stirlingOfWhole(x) - stirlingOfWhole(m - x)
    - deviance(x, (m * part) / whole, difference)
    - deviance(m - x, (m * rest) / whole, -difference)
    + 0.5 * log(m / (x * (m - x))) - LN_SQRT_2PI;
}

/**
 * ln P(X = x) of the hypergeometric distribution: of `drawn` drawn without
 * replacement from `total`, of which `marked` are marked, x are marked. It
 * is the ratio of three binomial probabilities at drawn / total, each taken
 * by Loader's form, so its error does not grow with the total as a
 * difference of log-factorials' does (near 1e-9 at a million).
 *
 * The next one up is this times
 * (marked − x)(drawn − x) / ((x + 1)(total − marked − drawn + x + 1)).
 *
 * @param {number} x
 * @param {number} drawn - Whole, at most `total`
 * @param {number} marked - Whole, at most `total`
 * @param {number} total - Whole; `total²` below 2^53
 * @returns {number} −Infinity for an x that cannot be
 */
export function hypergeometricLogProbability(x, drawn, marked, total) {
  if (x < Math.max(0, drawn + marked - total) || x > Math.min(drawn, marked)) return -Infinity;
  if (drawn === 0 || drawn === total) return 0;
  return binomialLogProbability(x, marked, drawn, total)
    + binomialLogProbability(drawn - x, total - marked, drawn, total)
    - binomialLogProbability(drawn, total, drawn, total);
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

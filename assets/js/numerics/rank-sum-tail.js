/**
 * @fileoverview The far tail of a sum of ranks: what the normal curve does
 * not say of the rank sum of m cells drawn from m + rest untied ones.
 *
 * The sum ends (the m highest ranks) where the normal goes on, so past two
 * standard deviations the normal overstates its tail, by a little for many
 * cells and by dozens of decades for 50 that hold the highest ranks of 100.
 * The saddlepoint approximation of Lugannani and Rice (1980), in its form
 * for whole numbers, keeps a relative error of a few percent to the end, as
 * Froda and van Eeden (2000) found for this statistic.
 *
 * It needs the cumulant generating function K(θ) of the sum about its mean.
 * The choices of m cells by their sum are the coefficients of
 * Π (1 − q^(rest + i)) / (1 − q^i), i = 1 … m, so with
 * ℓ(u) = ln(sinh u / u) (even, and linear in the end)
 *
 *     K(θ) = Σ ℓ(θ (rest + i) / 2) − ℓ(θ i / 2).
 *
 * The terms are smooth in i, so each sum is the integral of ℓ from half a
 * cell before its first term to half a cell after its last (Euler and
 * Maclaurin's midpoint rule, with its first correction), and ℓ has an
 * integral in closed form, through the dilogarithm. K and its derivatives
 * then cost four values of it, however many cells there are.
 *
 * @module numerics/rank-sum-tail
 */

import { exp, expm1, log, log1p } from './det-math.js';
import { normalLogSurvival } from './special.js';

/** ln √(2π), the double nearest it. */
const LN_SQRT_2PI = 0.9189385332046728;
/** π² / 12, the double nearest it. */
const PI_SQUARED_OVER_12 = 0.8224670334241132;

/** ln(sinh u / u) = Σ SERIES[n − 1] u^(2n): 4^n B(2n) / (2n (2n)!), to a double's rounding for u below 1. */
const SERIES = [
  0.16666666666666666, -0.005555555555555556, 0.0003527336860670194, -2.6455026455026456e-05, 2.1377799155576935e-06,
  -1.803670234005331e-07, 1.5661391322766983e-08, -1.3884130493737299e-09, 1.2504359176004997e-10,
  -1.1402575602296091e-11, 1.0502923908637557e-12, -9.754877841593701e-14, 9.123468230859098e-15,
  -8.5837197618956095e-16, 8.117318009727789e-17
];
/** Terms of the dilogarithm's series Σ x^k / k², to a double's rounding for x up to e^−2. */
const DILOGARITHM_TERMS = 17;

/** What `measure` answers: ℓ(u) − u, u ℓ′(u) − u, and the integral of ℓ(u) − u from 0 to u. */
const measured = new Float64Array(3);

function measure(u) {
  if (u < 1) {
    const squared = u * u;
    let power = 1;
    let value = 0;
    let slope = 0;
    let integral = 0;
    for (let n = 1; n <= SERIES.length; n++) {
      power *= squared;
      const term = SERIES[n - 1] * power;
      value += term;
      slope += 2 * n * term;
      integral += term / (2 * n + 1);
    }
    measured[0] = value - u;
    measured[1] = slope - u;
    measured[2] = u * (integral - u / 2);
    return;
  }
  const x = exp(-2 * u);
  let power = 1;
  let dilogarithm = 0;
  for (let k = 1; k <= DILOGARITHM_TERMS; k++) {
    power *= x;
    dilogarithm += power / (k * k);
  }
  const logTwice = log(2 * u);
  measured[0] = log1p(-x) - logTwice;
  measured[1] = (2 * u * x) / (1 - x) - 1;
  measured[2] = u * (1 - logTwice) + dilogarithm / 2 - PI_SQUARED_OVER_12;
}

/**
 * ln P(the rank sum of m of m + rest untied cells is `excess` or more above
 * its mean).
 *
 * @param {number} m - Whole, from 3
 * @param {number} rest - Whole, from 3
 * @param {number} excess - Above 1/2, at most half of m · rest, the largest there is
 * @returns {number}
 */
export function rankSumLogSurvival(m, rest, excess) {
  // Half a rank inside the sum, the continuity correction.
  const x = excess - 0.5;
  const missing = (m * rest) / 2 - x;
  // Over the four ends of the two sums the parts of ℓ and its integral that are u and u² / 2 add up to θ times the
  // largest sum exactly: left out of `measure`, they take no digits from the rest.
  // θ with K′(θ) = x. What K′ lacks to the largest sum falls as 1 / θ, then as 1 / θ²: Newton's steps are on the
  // inverse of its square root, which reaches the answer from the normal's θ without passing it by much.
  let theta = x / ((m * rest * (m + rest + 1)) / 12);
  let below = 0;
  let variance = 0;
  for (let step = 0; step < 60; step++) {
    const c = theta / 2;
    let lacking = 0;
    below = 0;
    variance = 0;
    for (let end = 0; end < 4; end++) {
      const t = 0.5 + (end === 0 ? m + rest : end === 1 ? rest : end === 2 ? m : 0);
      const sign = end === 0 || end === 3 ? 1 : -1;
      const u = c * t;
      measure(u);
      const [value, slope, integral] = measured;
      below -= sign * (integral / c - slope / (24 * t));
      lacking -= (sign * (u * value - integral)) / (2 * c * c);
      variance += (sign * (u * (slope - 2 * value) + 2 * integral)) / (4 * c * c * c);
    }
    const move = (2 * lacking * (Math.sqrt(lacking / missing) - 1)) / variance;
    if (Math.abs(move) <= 1e-7 * theta) break;
    theta += move;
  }
  // θ x − K(θ), the exponent: `below` is what K lacks to θ times the largest sum.
  const w = Math.sqrt(2 * (below - theta * missing));
  const v = -expm1(-theta) * exp(theta / 2) * Math.sqrt(variance);
  const logDensity = -(w * w) / 2 - LN_SQRT_2PI;
  return logDensity + log(exp(normalLogSurvival(w) - logDensity) + 1 / v - 1 / w);
}

/**
 * @fileoverview limma's robust empirical Bayes moderation of variances
 * with a trended prior: `squeezeVar(var, df, covariate, robust = TRUE)`
 * with limma 3.60's estimators and the `fitFDistRobustly` it takes (Phipson, Lee,
 * Majewski, Alexander & Smyth 2016, Ann Appl Stat 10:946), as edgeR's
 * `glmQLFit(robust = TRUE)` in its edgeR 3 form calls it on the quasi-likelihood
 * dispersions (`edger-ql.js`).
 *
 * The values whose degrees of freedom are above 0 and whose variance is a
 * number are estimated from (`ok`); on them:
 * 1. limma's moment estimate (`limma.js` `fitFDistAlone`, the natural
 *    spline trend): when the degrees of freedom differ, each variance is
 *    carried to the largest d by the F distribution of that estimate,
 *    `s²·Q(P(x/s²; dᵢ, d₀); d, d₀)` in upper tails (§10.2 of the paper).
 * 2. The log variances less their `lowess` trend in the covariate
 *    (`f = 0.4`, three iterations, `delta` 0.01 of the range: R's), then
 *    Winsorized at their 5% and 90% quantiles (R's type 7).
 * 3. d₀ solves `var(Winsorized) = φ(d, d₀)`, the variance of the log of
 *    an F(d, d₀) Winsorized at its own 5% and 90% quantiles, by 128-point
 *    Gauss–Legendre quadrature of `u = f/(1 + f)` (§10.3–10.4; statmod's
 *    `gauss.quad.prob(128, "uniform")`), bisected in log d₀ to the last
 *    bit; d₀ is infinite where the variance is no more than φ(d, ∞).
 *    Where the moment estimate's d₀ is larger, it is taken instead, and
 *    where that one is infinite the moment estimate is the answer whole
 *    (scales and an infinite d₀ for every value): what limma 3.68.5 gives,
 *    measured against it.
 * 4. The scale `exp(mean(Winsorized) − ν(d, d₀) + trend)`, ν the mean of
 *    the same Winsorized log F.
 * 5. Each value's prior degrees of freedom: its tail `p = P(F > x/s²; d,
 *    d₀)`, `π = min(1, p / ((r − ½)/n))` (r its rank from the largest),
 *    in ascending p; where d₀ is finite, the first values up to the least
 *    running mean of π take that mean, then the running maximum, and
 *    `d₀ᵢ = π·d₀ + (1 − π)·d_out`, `d_out` two steps of
 *    `d ← d·ln ½ / ln P(F > max; d, d)` from d₀ (§4, §10.5); where d₀ is
 *    infinite, the running maximum alone and `d₀ᵢ = π·n·d` while π < 1,
 *    infinite after.
 * Fewer than ten values are too few to call one of them an outlier: the
 * moment estimate is the answer whole, as limma's is.
 *
 * The posterior variance is `(dᵢ·s²ᵢ + d₀ᵢ·s₀ᵢ²)/(dᵢ + d₀ᵢ)` (`s₀ᵢ²` where
 * `d₀ᵢ` is infinite). A value not estimated from takes the trend at its
 * covariate (linear between the values estimated from, the nearest end's
 * beyond them, in the log), the common d₀, and the prior as its
 * posterior.
 *
 * With one covariate for every value the trend is flat: limma's
 * `eBayes(fit, robust = TRUE)` without a trend, as propeller tests the
 * shares of cell types (`eBayesRobust`), of the rows that vary
 * (`testVaryingRows`).
 *
 * Everything lies in the work, the moment estimate's work and the order
 * scratch the caller hands; nothing is made, so a kernel's unit may run it.
 *
 * @module numerics/linear-models/limma-robust
 */

import { cos, exp, log, pow } from '../det-math.js';
import { lowess, lowessWorkLength } from '../lowess.js';
import { ascendingOrderInto, ranksWithTies } from '../numeric-order.js';
import { KernelRefusal } from '../refusal.js';
import { medianInPlace, quantileLinear, sortInPlace } from '../order-stats.js';
import { fDensity, fQuantile, fTail } from '../special.js';
import {
  FIT_F_DIST_ROW, LIMMA_REFUSALS, LIMMA_ROW, LIMMA_VALUE, fitFDistAlone, fitFDistDf2At, fitFDistRowAt, fitFDistWorkLength, leaveUnmoderated, limmaRowAt,
  limmaValueAt, lmFit, moderatedTests, poolResidualDf, rMean
} from './limma.js';

/** limma's Winsorizing tails (`winsor.tail.p`): 5% below, 10% above. */
const WINSOR_LOW = 0.05;
const WINSOR_HIGH = 0.1;
/** The fewest values limma's robust estimate is made of. */
const LEAST_VALUES = 10;
/** The least share of the median a variance is read as, so that one of 0 has a logarithm: limma's. */
const LEAST_SHARE_OF_MEDIAN = 1e-12;
/** limma's `lowess` span of the robust trend. */
const TREND_SPAN = 0.4;
const TREND_ITERATIONS = 3;
/** statmod's nodes of `gauss.quad.prob(128, "uniform")`. */
const NODES = 128;

/**
 * The rows `squeezeVarRobust` reads and writes, `n` values each from
 * `robustRowAt(row, n)`: the variances `variance`, their degrees of
 * freedom `df` and the `covariate` (the caller's); the prior `priorVariance`
 * and `priorDf` and the `posterior` it answers.
 */
export const ROBUST_ROW = Object.freeze({ variance: 0, df: 1, covariate: 2, priorVariance: 3, priorDf: 4, posterior: 5 });
const ROWS = 6;

/** The fit's numbers, at `robustValueAt(value, n)`. */
export const ROBUST_VALUE = Object.freeze({
  /** The common prior degrees of freedom d₀ (Infinity: no more spread than chance). */
  df2: 0,
  /** The values estimated from. */
  estimated: 1
});
const VALUES = 2;

export const robustRowAt = (row, n) => VALUES + row * n;
export const robustValueAt = value => value;

/*
 * Scratch rows from `scratchAt(n)`: each estimated value's position (`n`),
 * its variance carried to d (`n`), its log less the trend (`n`), the trend
 * (`n`), the covariates ascending (`n`), the logs in that order (`n`), their
 * lowess (`n`), the tails (`n`), the ranks (`n`), π (`n`), each estimated
 * value's covariate and scale (`n` each); the quadrature's nodes and
 * weights (`2·NODES`), then the lowess work. limma's moment estimate works
 * in a work of its own (`squeezeVarRobustMomentLength`), whose front also
 * holds the sorted copies a quantile and a rank read from index 0.
 */
const S_POSITION = 0;
const S_CARRIED = 1;
const S_DETRENDED = 2;
const S_TREND = 3;
const S_COVARIATE = 4;
const S_LOGS = 5;
const S_FITTED = 6;
const S_TAIL = 7;
const S_RANK = 8;
const S_PI = 9;
const S_ESTIMATED_COVARIATE = 10;
const S_ESTIMATED_SCALE = 11;
const S_ROWS = 12;
const scratchAt = n => VALUES + ROWS * n;
const sRowAt = (row, n) => scratchAt(n) + row * n;
const nodesAt = n => scratchAt(n) + S_ROWS * n;
const lowessAt = n => nodesAt(n) + 2 * NODES;

/**
 * The values of the work `squeezeVarRobust` takes for `n` values.
 *
 * @param {number} n
 * @returns {number}
 */
export function squeezeVarRobustWorkLength(n) {
  return lowessAt(n) + lowessWorkLength(n);
}

/** The values of the moment estimate's own work `squeezeVarRobust` takes for `n` values. */
export const squeezeVarRobustMomentLength = n => fitFDistWorkLength(n);

/**
 * Gauss–Legendre nodes on [0, 1] and weights summing to 1, `NODES` each,
 * into the work: the roots of the Legendre polynomial by Newton's method
 * from Tricomi's start, each weight `1/((1 − x²)·P′(x)²)` halved.
 */
function gaussLegendreInto(work, at) {
  const n = NODES;
  for (let i = 0; i < n / 2; i++) {
    let x = cos((Math.PI * (i + 0.75)) / (n + 0.5));
    let derivative = 0;
    for (let step = 0; step < 100; step++) {
      let p0 = 1;
      let p1 = x;
      for (let k = 2; k <= n; k++) {
        const p2 = ((2 * k - 1) * x * p1 - (k - 1) * p0) / k;
        p0 = p1;
        p1 = p2;
      }
      derivative = (n * (x * p1 - p0)) / (x * x - 1);
      const change = p1 / derivative;
      x -= change;
      if (Math.abs(change) <= 1e-16) break;
    }
    const weight = 1 / ((1 - x * x) * derivative * derivative);
    // Node x on [−1, 1] is (1 + x)/2 on [0, 1]; the pair ±x, ascending.
    work[at + n - 1 - i] = (1 + x) / 2;
    work[at + i] = (1 - x) / 2;
    work[at + n + n - 1 - i] = weight;
    work[at + n + i] = weight;
  }
}

/**
 * ν (`which` 0) or φ (`which` 1): the mean or variance of the log of an
 * F(d1, d2) Winsorized at its 5% and 90% quantiles (`d2` Infinity: the χ²
 * limit).
 */
function winsorizedMoment(work, nodes, d1, d2, which, nu) {
  const ql = fQuantile(WINSOR_LOW, d1, d2, false);
  const qu = fQuantile(WINSOR_HIGH, d1, d2, true);
  const a = ql / (1 + ql);
  const b = qu / (1 + qu);
  const width = b - a;
  const logLow = log(ql);
  const logHigh = log(qu);
  let sum = 0;
  for (let i = 0; i < NODES; i++) {
    const u = a + width * work[nodes + i];
    const f = u / (1 - u);
    const density = fDensity(f, d1, d2) / ((1 - u) * (1 - u));
    const value = which === 0 ? log(f) : (log(f) - nu) * (log(f) - nu);
    sum += work[nodes + NODES + i] * value * density;
  }
  if (which === 0) return WINSOR_LOW * logLow + width * sum + WINSOR_HIGH * logHigh;
  return WINSOR_LOW * (logLow - nu) * (logLow - nu) + width * sum + WINSOR_HIGH * (logHigh - nu) * (logHigh - nu);
}

/** φ(d1, d2): the variance of the Winsorized log F. */
function winsorizedVariance(work, nodes, d1, d2) {
  return winsorizedMoment(work, nodes, d1, d2, 1, winsorizedMoment(work, nodes, d1, d2, 0, 0));
}

/** The bracket of log₂ d₀ the root is bisected in. */
const LOG2_DF_LOW = -10;
const LOG2_DF_HIGH = 40;

/** d₀ with φ(d, d₀) equal to `target`, by bisection of log₂ d₀; Infinity where φ(d, ∞) is not below it. */
function solveDf2(work, nodes, d, target) {
  if (winsorizedVariance(work, nodes, d, Infinity) >= target) return Infinity;
  let low = LOG2_DF_LOW;
  let high = LOG2_DF_HIGH;
  if (winsorizedVariance(work, nodes, d, pow(2, low)) <= target) return pow(2, low);
  if (winsorizedVariance(work, nodes, d, pow(2, high)) >= target) return pow(2, high);
  for (;;) {
    const middle = (low + high) / 2;
    if (middle <= low || middle >= high) break;
    if (winsorizedVariance(work, nodes, d, pow(2, middle)) > target) low = middle;
    else high = middle;
  }
  return pow(2, (low + high) / 2);
}

/**
 * limma's `squeezeVar(robust = TRUE)` (limma 3.60's estimators) of the `n` values the
 * caller laid in the rows `variance`, `df` and `covariate`
 * (`ROBUST_ROW`): the rows `priorVariance`, `priorDf` and `posterior`, and
 * the common d₀ at `robustValueAt(ROBUST_VALUE.df2)`.
 *
 * @param {Float64Array} work - `squeezeVarRobustWorkLength(n)` values at least
 * @param {Float64Array} momentWork - `squeezeVarRobustMomentLength(n)` values at least
 * @param {number} n
 * @param {Uint32Array} order - `numeric-order.js` `ascendingOrderScratch(n).order` values
 * @param {Uint32Array} keys - `ascendingOrderScratch(n).keys` values
 * @throws {KernelRefusal} `LIMMA_REFUSALS.noPriorVariance` where no value can be estimated from, or most are 0
 */
export function squeezeVarRobust(work, momentWork, n, order, keys) {
  if (work.length < squeezeVarRobustWorkLength(n)) throw new RangeError('The robust work is too short for its values');
  const variance = robustRowAt(ROBUST_ROW.variance, n);
  const df = robustRowAt(ROBUST_ROW.df, n);
  const covariate = robustRowAt(ROBUST_ROW.covariate, n);
  const priorVariance = robustRowAt(ROBUST_ROW.priorVariance, n);
  const priorDf = robustRowAt(ROBUST_ROW.priorDf, n);
  const position = sRowAt(S_POSITION, n);
  const estimatedCovariate = sRowAt(S_ESTIMATED_COVARIATE, n);
  const estimatedScale = sRowAt(S_ESTIMATED_SCALE, n);
  // The values estimated from, in the order they come.
  let m = 0;
  let equal = true;
  let d = 0;
  for (let i = 0; i < n; i++) {
    const v = work[variance + i];
    const k = work[df + i];
    if (!(k > 1e-15) || !Number.isFinite(v)) continue;
    if (m > 0 && k !== d) equal = false;
    d = Math.max(d, k);
    work[position + m] = i;
    work[estimatedCovariate + m] = work[covariate + i];
    m += 1;
  }
  work[robustValueAt(ROBUST_VALUE.estimated)] = m;
  // limma's moment estimate on every value (it leaves out the same ones, and reads its trend at theirs too; it
  // refuses where none is left).
  const xM = fitFDistRowAt(FIT_F_DIST_ROW.x, n);
  const dfM = fitFDistRowAt(FIT_F_DIST_ROW.df1, n);
  const covM = fitFDistRowAt(FIT_F_DIST_ROW.covariate, n);
  for (let i = 0; i < n; i++) {
    momentWork[xM + i] = work[variance + i];
    momentWork[dfM + i] = work[df + i];
    momentWork[covM + i] = work[covariate + i];
  }
  fitFDistAlone(momentWork, n);
  const scaleM = fitFDistRowAt(FIT_F_DIST_ROW.scale, n);
  const momentDf2 = momentWork[fitFDistDf2At(n)];
  const df2At = robustValueAt(ROBUST_VALUE.df2);
  /** The moment estimate whole: its scales, its d₀ for every value. */
  const takeMoment = () => {
    work[df2At] = momentDf2;
    for (let j = 0; j < m; j++) {
      const i = work[position + j];
      work[priorVariance + i] = momentWork[scaleM + i];
      work[priorDf + i] = momentDf2;
      work[estimatedScale + j] = log(momentWork[scaleM + i]);
    }
    finish(work, n, m, momentDf2, 0, order, keys);
  };
  if (m < LEAST_VALUES) return takeMoment();
  // 1. Each variance carried to the largest degrees of freedom.
  const carried = sRowAt(S_CARRIED, n);
  for (let j = 0; j < m; j++) work[carried + j] = work[variance + work[position + j]];
  const least = LEAST_SHARE_OF_MEDIAN * medianInPlace(work, m, carried);
  if (!(least > 0)) throw new KernelRefusal(LIMMA_REFUSALS.noPriorVariance);
  for (let j = 0; j < m; j++) {
    const i = work[position + j];
    const x = Math.max(work[variance + i], least);
    // A value on the largest degrees of freedom is its own carried value (the round trip through the F
    // distribution and back gives it again, to rounding).
    if (equal || work[df + i] === d) {
      work[carried + j] = x;
      continue;
    }
    const s = momentWork[scaleM + i];
    const tail = fTail(x / s, work[df + i], momentDf2, true);
    work[carried + j] = tail > 0 && tail < 1 ? s * fQuantile(tail, d, momentDf2, true) : tail >= 1 ? 0 : Infinity;
  }
  // 2. The logs less their lowess trend in the covariate, then their Winsorized moments.
  const trend = sRowAt(S_TREND, n);
  const detrended = sRowAt(S_DETRENDED, n);
  const sortedCovariate = sRowAt(S_COVARIATE, n);
  const logs = sRowAt(S_LOGS, n);
  const fitted = sRowAt(S_FITTED, n);
  ascendingOrderInto(work, estimatedCovariate, m, order, keys);
  for (let r = 0; r < m; r++) {
    work[sortedCovariate + r] = work[estimatedCovariate + order[r]];
    work[logs + r] = log(work[carried + order[r]]);
  }
  const range = work[sortedCovariate + m - 1] - work[sortedCovariate];
  lowess(work, sortedCovariate, work, logs, m, TREND_SPAN, TREND_ITERATIONS, 0.01 * range, work, fitted, work, lowessAt(n));
  for (let r = 0; r < m; r++) {
    const j = order[r];
    work[trend + j] = work[fitted + r];
    work[detrended + j] = work[logs + r] - work[fitted + r];
  }
  // The moment estimate is done with its front: the sorted copy a quantile reads from index 0.
  for (let j = 0; j < m; j++) momentWork[j] = work[detrended + j];
  sortInPlace(momentWork, 0, m);
  const low = quantileLinear(momentWork, m, WINSOR_LOW);
  const high = quantileLinear(momentWork, m, 1 - WINSOR_HIGH);
  for (let j = 0; j < m; j++) momentWork[j] = Math.min(Math.max(work[detrended + j], low), high);
  const mean = rMean(momentWork, 0, m);
  let squares = 0;
  for (let j = 0; j < m; j++) squares += (momentWork[j] - mean) * (momentWork[j] - mean);
  const target = squares / (m - 1);
  // 3. d₀, no smaller than the moment estimate's.
  const nodes = nodesAt(n);
  gaussLegendreInto(work, nodes);
  let df2 = solveDf2(work, nodes, d, target);
  if (df2 < momentDf2) {
    if (momentDf2 === Infinity) return takeMoment();
    df2 = momentDf2;
  }
  work[df2At] = df2;
  // 4. The scales.
  const logScale = mean - winsorizedMoment(work, nodes, d, df2, 0, 0);
  for (let j = 0; j < m; j++) work[priorVariance + work[position + j]] = exp(logScale + work[trend + j]);
  // 5. Each value's prior degrees of freedom.
  const tail = sRowAt(S_TAIL, n);
  const rank = sRowAt(S_RANK, n);
  const pi = sRowAt(S_PI, n);
  let largest = 0;
  for (let j = 0; j < m; j++) {
    // Each carried variance's F on its scale; its negation ranked ascending is its rank from the largest.
    const f = work[carried + j] / work[priorVariance + work[position + j]];
    momentWork[j] = -f;
    largest = Math.max(largest, f);
    work[tail + j] = fTail(f, d, df2, true);
  }
  ascendingOrderInto(momentWork, 0, m, order, keys);
  ranksWithTies(momentWork, order, 0, m, work, rank);
  for (let j = 0; j < m; j++) work[pi + j] = Math.min(1, work[tail + j] / ((work[rank + j] - 0.5) / m));
  ascendingOrderInto(work, tail, m, order, keys);
  if (df2 !== Infinity) {
    // The first values up to the least running mean of π take it.
    let sum = 0;
    let least = Infinity;
    let leastAt = -1;
    for (let r = 0; r < m; r++) {
      sum += work[pi + order[r]];
      const running = sum / (r + 1);
      if (running < least) {
        least = running;
        leastAt = r;
      }
    }
    for (let r = 0; r <= leastAt; r++) work[pi + order[r]] = least;
  }
  let maximum = 0;
  for (let r = 0; r < m; r++) {
    maximum = Math.max(maximum, work[pi + order[r]]);
    work[pi + order[r]] = maximum;
  }
  if (df2 !== Infinity) {
    let outlierDf = df2;
    for (let step = 0; step < 2; step++) outlierDf = (outlierDf * log(0.5)) / log(fTail(largest, d, outlierDf, true));
    for (let j = 0; j < m; j++) {
      const p = work[pi + j];
      work[priorDf + work[position + j]] = p * df2 + (1 - p) * outlierDf;
    }
  } else {
    for (let j = 0; j < m; j++) {
      const p = work[pi + j];
      work[priorDf + work[position + j]] = p < 1 ? p * m * d : Infinity;
    }
  }
  for (let j = 0; j < m; j++) work[estimatedScale + j] = work[trend + j];
  finish(work, n, m, df2, logScale, order, keys);
}

/**
 * The posteriors of the values estimated from, and the prior and posterior
 * of the others: the log scale (the row `S_ESTIMATED_SCALE`, by estimated
 * value, less `logScale`) read at their covariate linearly between the
 * estimated values' covariates (R's `approx(rule = 2)`), `logScale` added
 * back and the sum exponentiated; the common d₀; the prior as the
 * posterior.
 */
function finish(work, n, m, df2, logScale, order, keys) {
  const variance = robustRowAt(ROBUST_ROW.variance, n);
  const df = robustRowAt(ROBUST_ROW.df, n);
  const covariate = robustRowAt(ROBUST_ROW.covariate, n);
  const priorVariance = robustRowAt(ROBUST_ROW.priorVariance, n);
  const priorDf = robustRowAt(ROBUST_ROW.priorDf, n);
  const posterior = robustRowAt(ROBUST_ROW.posterior, n);
  const position = sRowAt(S_POSITION, n);
  for (let j = 0; j < m; j++) {
    const i = work[position + j];
    const prior = work[priorDf + i];
    work[posterior + i] = prior === Infinity
      ? work[priorVariance + i]
      : (work[df + i] * work[variance + i] + prior * work[priorVariance + i]) / (work[df + i] + prior);
  }
  if (m === n) return;
  // The estimated values' covariates ascending, with their trend or scale, for the others to be read between.
  const estimatedCovariate = sRowAt(S_ESTIMATED_COVARIATE, n);
  const estimatedScale = sRowAt(S_ESTIMATED_SCALE, n);
  const sortedCovariate = sRowAt(S_COVARIATE, n);
  const sortedValue = sRowAt(S_FITTED, n);
  ascendingOrderInto(work, estimatedCovariate, m, order, keys);
  for (let r = 0; r < m; r++) {
    work[sortedCovariate + r] = work[estimatedCovariate + order[r]];
    work[sortedValue + r] = work[estimatedScale + order[r]];
  }
  let j = 0;
  for (let i = 0; i < n; i++) {
    if (j < m && work[position + j] === i) {
      j++;
      continue;
    }
    const value = interpolateClamped(work, sortedCovariate, sortedValue, m, work[covariate + i]);
    work[priorVariance + i] = exp(logScale + value);
    work[priorDf + i] = df2;
    work[posterior + i] = work[priorVariance + i];
  }
}

/**
 * R's `approx(x, y, xout, rule = 2, ties = mean)` at `x` of the `n` points
 * (`work[xs + i]` ascending, `work[ys + i]`): linear between them, the
 * nearest end's value beyond, a run of equal x their mean.
 */
function interpolateClamped(work, xs, ys, n, x) {
  if (!(x > work[xs])) return runMean(work, xs, ys, n, 0);
  if (!(x < work[xs + n - 1])) return runMean(work, xs, ys, n, n - 1);
  let low = 0;
  let high = n - 1;
  while (high - low > 1) {
    const middle = (low + high) >>> 1;
    if (work[xs + middle] > x) high = middle;
    else low = middle;
  }
  const y0 = runMean(work, xs, ys, n, low);
  if (x === work[xs + low]) return y0;
  const y1 = runMean(work, xs, ys, n, high);
  const x0 = work[xs + low];
  return y0 + (y1 - y0) * ((x - x0) / (work[xs + high] - x0));
}

/** The mean of y over the run of x equal to the one at `at`. */
function runMean(work, xs, ys, n, at) {
  let from = at;
  while (from > 0 && work[xs + from - 1] === work[xs + at]) from--;
  let to = at;
  while (to < n - 1 && work[xs + to + 1] === work[xs + at]) to++;
  if (from === to) return work[ys + at];
  let sum = 0;
  for (let k = from; k <= to; k++) sum += work[ys + k];
  return sum / (to - from + 1);
}

/**
 * limma's `eBayes(fit, robust = TRUE)` of the columns `lmFit` tested, no
 * trend in the prior, on the work `lmFit` left: the same rows and values
 * `eBayes` leaves (`limma.js`), each row its own prior degrees of freedom, so
 * one that spreads beyond the others is moderated less and does not make the
 * others' prior wide. Fewer than three rows are not moderated.
 *
 * @param {Float64Array} work - The work `lmFit` filled for the same rows
 * @param {number} rows
 * @param {number} tested - As `lmFit` was given it
 * @param {Object} scratch
 * @param {Float64Array} scratch.robust - `squeezeVarRobustWorkLength(rows)` values at least
 * @param {Float64Array} scratch.moment - `squeezeVarRobustMomentLength(rows)` values at least
 * @param {Uint32Array} scratch.order - `numeric-order.js` `ascendingOrderScratch(rows).order` values
 * @param {Uint32Array} scratch.keys - `ascendingOrderScratch(rows).keys` values
 * @throws {KernelRefusal} `LIMMA_REFUSALS`
 */
export function eBayesRobust(work, rows, tested, { robust, moment, order, keys }) {
  poolResidualDf(work, rows);
  if (rows < 3) {
    leaveUnmoderated(work, rows);
  } else {
    const sigma = limmaRowAt(LIMMA_ROW.sigma, rows);
    const df = limmaRowAt(LIMMA_ROW.dfResidual, rows);
    const variance = robustRowAt(ROBUST_ROW.variance, rows);
    const robustDf = robustRowAt(ROBUST_ROW.df, rows);
    const covariate = robustRowAt(ROBUST_ROW.covariate, rows);
    for (let i = 0; i < rows; i++) {
      robust[variance + i] = work[sigma + i] * work[sigma + i];
      robust[robustDf + i] = work[df + i];
      robust[covariate + i] = 0;
    }
    squeezeVarRobust(robust, moment, rows, order, keys);
    const priorVariance = robustRowAt(ROBUST_ROW.priorVariance, rows);
    const priorDf = robustRowAt(ROBUST_ROW.priorDf, rows);
    const posterior = robustRowAt(ROBUST_ROW.posterior, rows);
    const s2Prior = limmaRowAt(LIMMA_ROW.s2Prior, rows);
    const dfPriorOwn = limmaRowAt(LIMMA_ROW.dfPriorOwn, rows);
    const s2Post = limmaRowAt(LIMMA_ROW.s2Post, rows);
    for (let i = 0; i < rows; i++) {
      work[s2Prior + i] = robust[priorVariance + i];
      work[dfPriorOwn + i] = robust[priorDf + i];
      work[s2Post + i] = robust[posterior + i];
    }
    work[limmaValueAt(LIMMA_VALUE.dfPrior, rows)] = robust[robustValueAt(ROBUST_VALUE.df2)];
    work[limmaValueAt(LIMMA_VALUE.splineDf, rows)] = 1;
  }
  moderatedTests(work, rows, tested);
}

/** A logarithm of a ratio is off by this much of its size at most, with room to spare: samples no further apart hold one value. */
const ROUNDING = 8 * Number.EPSILON;

/**
 * limma's `lmFit` of the design's last columns, then `eBayes(robust = TRUE)`,
 * of the rows that vary: how the test of few rows across samples is made
 * (the shares of cell types, the pairs of types beside each other).
 *
 * A row whose samples taken for alike hold one value does not vary: there is
 * nothing to tell its change from chance by, so it is not tested and says
 * nothing of how the rows vary. (limma, given it, lets its variance of 0
 * into the shared one, and every other row's p then turns on how many rows
 * stand still.) Fewer than three rows that vary have no variance to share:
 * each is tested on its own.
 *
 * @param {Float64Array} values - rows × samples, row-major; NaN: not of this row's test
 * @param {number} rows
 * @param {number} samples
 * @param {ArrayLike<number>} design - samples × columns, row-major
 * @param {number} columns
 * @param {number} tested - How many of its last columns are tested
 * @param {Object} into
 * @param {Uint8Array} into.varies - Receives 1 for each row that varies, and is tested
 * @param {Float64Array} into.statistic - Receives the moderated t (one column tested) or F (several); NaN of a row that does
 *   not vary, or whose samples leave nothing to judge by
 * @param {Float64Array} into.pValue
 * @param {Float64Array} into.coefficient - One column: receives how much each row changes; several: NaN
 * @param {Object} scratch
 * @param {Float64Array} scratch.work - `limmaWorkLength(rows, samples, columns)` values at least
 * @param {Float64Array} scratch.taken - rows × samples: the rows that vary; may be `values`, which are then gone
 * @param {Float64Array|null} [scratch.coefficients] - rows × tested, of several columns
 * @param {Float64Array} scratch.robust - The rest as `eBayesRobust` takes it
 * @param {Float64Array} scratch.moment
 * @param {Uint32Array} scratch.order
 * @param {Uint32Array} scratch.keys
 * @returns {{varying: number, priorDf: number}} The rows that vary, and the degrees of freedom the variance they share is
 *   worth: Infinity where they vary alike as far as chance tells, 0 of fewer than three rows
 * @throws {KernelRefusal} `LIMMA_REFUSALS`
 */
export function testVaryingRows(values, rows, samples, design, columns, tested, { varies, statistic, pValue, coefficient }, { work, taken, coefficients = null, robust, moment, order, keys }) {
  lmFit(values, rows, samples, design, columns, tested, work, { coefficients });
  const sigma = limmaRowAt(LIMMA_ROW.sigma, rows);
  const change = limmaRowAt(LIMMA_ROW.coefficient, rows);
  let varying = 0;
  for (let row = 0; row < rows; row++) {
    let size = 1;
    for (let k = row * samples; k < (row + 1) * samples; k++) if (Math.abs(values[k]) > size) size = Math.abs(values[k]);
    varies[row] = work[sigma + row] <= ROUNDING * size ? 0 : 1;
    varying += varies[row];
    statistic[row] = NaN;
    pValue[row] = NaN;
    coefficient[row] = tested > 1 ? NaN : work[change + row];
  }
  if (varying === 0) return { varying, priorDf: 0 };
  if (varying < rows) {
    for (let row = 0, at = 0; row < rows; row++) {
      if (varies[row] === 0) continue;
      for (let k = 0; k < samples; k++) taken[at * samples + k] = values[row * samples + k];
      at++;
    }
    lmFit(taken, varying, samples, design, columns, tested, work, { coefficients });
  }
  eBayesRobust(work, varying, tested, { robust, moment, order, keys });
  const score = limmaRowAt(tested > 1 ? LIMMA_ROW.F : LIMMA_ROW.t, varying);
  const p = limmaRowAt(LIMMA_ROW.pValue, varying);
  for (let row = 0, at = 0; row < rows; row++) {
    if (varies[row] === 0) continue;
    statistic[row] = work[score + at];
    pValue[row] = work[p + at];
    at++;
  }
  return { varying, priorDf: work[limmaValueAt(LIMMA_VALUE.dfPrior, varying)] };
}

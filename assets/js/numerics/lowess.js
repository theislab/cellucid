/**
 * @fileoverview Robust locally weighted regression of one predictor, R's
 * `stats::lowess` (Cleveland 1979, J Am Stat Assoc 74:829): at each point a
 * line fitted by tricube-weighted least squares over the nearest `f·n`
 * points, refitted `iter` times with bisquare robustness weights of the
 * residuals, and between points closer than `delta` a straight line. limma
 * takes it for the trend of the robust empirical Bayes prior
 * (`linear-models/limma-robust.js`, Phipson et al. 2016).
 *
 * The algorithm as Cleveland states it, with the conventions R's `lowess`
 * defines: the window is the `ns = max(2, min(n, ⌊f·n + 1e-7⌋))` nearest
 * points, slid right while the next point is nearer; its half-width `h` is
 * the farther of its two ends; a point within `0.001·h` weighs 1, one past
 * `0.999·h` nothing, between them `(1 − (r/h)³)³`; the local line is the
 * weighted mean plus its slope where the weighted spread of x exceeds
 * `0.001` of x's range; a window whose weights sum to nothing keeps the
 * point's y. After a fit at a point, the points within `delta` beyond it
 * are skipped (a point tied with it takes its fit) and the skipped ones are
 * interpolated linearly. The robustness weights are the bisquare
 * `(1 − (r/6m)²)²` of each residual `r`, `m` the median absolute residual
 * (the mean of the two middle ones for an even count), 1 within `0.001·6m`,
 * 0 past `0.999·6m`; the iterations stop early when `6m` is under 1e-7 of
 * the mean absolute residual.
 *
 * Only `+ − × ÷`, `Math.sqrt`, `Math.abs` and comparisons, every sum in
 * index order: the same bits in every engine.
 *
 * @module numerics/lowess
 */

import { medianInPlace } from './order-stats.js';

/** The values of the work `lowess` takes for `count` points. */
export const lowessWorkLength = count => 2 * count;

/**
 * The local fit at `xs` over the window `[left, right]` (positions in the
 * ascending x), into `out[outAt + target]`; false where its weights sum to
 * nothing. `weights` (at `weightsAt`, by position) receives the window's
 * weights; with `robust`, each is multiplied by its robustness weight at
 * `robustAt`.
 */
function localLine(x, xAt, y, yAt, count, xs, left, right, work, weightsAt, robust, robustAt, out, outAt, target) {
  const range = x[xAt + count - 1] - x[xAt];
  const h = Math.max(xs - x[xAt + left], x[xAt + right] - xs);
  const h9 = 0.999 * h;
  const h1 = 0.001 * h;
  let a = 0;
  let j = left;
  for (; j < count; j++) {
    work[weightsAt + j] = 0;
    const r = Math.abs(x[xAt + j] - xs);
    if (r <= h9) {
      if (r <= h1) work[weightsAt + j] = 1;
      else {
        const q = r / h;
        const c = 1 - q * q * q;
        work[weightsAt + j] = c * c * c;
      }
      if (robust) work[weightsAt + j] *= work[robustAt + j];
      a += work[weightsAt + j];
    } else if (x[xAt + j] > xs) break;
  }
  const last = j - 1;
  if (a <= 0) return false;
  for (j = left; j <= last; j++) work[weightsAt + j] /= a;
  if (h > 0) {
    a = 0;
    for (j = left; j <= last; j++) a += work[weightsAt + j] * x[xAt + j];
    let b = xs - a;
    let c = 0;
    for (j = left; j <= last; j++) c += work[weightsAt + j] * (x[xAt + j] - a) * (x[xAt + j] - a);
    if (Math.sqrt(c) > 0.001 * range) {
      b /= c;
      for (j = left; j <= last; j++) work[weightsAt + j] *= b * (x[xAt + j] - a) + 1;
    }
  }
  let fit = 0;
  for (j = left; j <= last; j++) fit += work[weightsAt + j] * y[yAt + j];
  out[outAt + target] = fit;
  return true;
}

/**
 * R's `lowess(x, y, f, iter, delta)` of `count` points already in ascending
 * x (R's `lowess` orders them first), the fitted values into `out` in the
 * same order.
 *
 * @param {ArrayLike<number>} x - Ascending, at `xAt`
 * @param {number} xAt
 * @param {ArrayLike<number>} y - At `yAt`, in the order of x
 * @param {number} yAt
 * @param {number} count
 * @param {number} f - The span: the share of the points in each window
 * @param {number} iterations - The robustness iterations (R's `iter`; 3 by default)
 * @param {number} delta - Points closer than this to a fitted one are interpolated (R: 0.01 of x's range)
 * @param {Float64Array} out - Receives the fitted values at `outAt`
 * @param {number} outAt
 * @param {Float64Array} work - `lowessWorkLength(count)` values from `workAt`
 * @param {number} workAt
 */
export function lowess(x, xAt, y, yAt, count, f, iterations, delta, out, outAt, work, workAt) {
  if (count < 2) {
    if (count === 1) out[outAt] = y[yAt];
    return;
  }
  const robustAt = workAt;
  const residualsAt = workAt + count;
  const ns = Math.max(2, Math.min(count, Math.floor(f * count + 1e-7)));
  for (let iteration = 1; iteration <= iterations + 1; iteration++) {
    let left = 0;
    let right = ns - 1;
    let last = -1;
    let i = 0;
    for (;;) {
      if (right < count - 1) {
        const d1 = x[xAt + i] - x[xAt + left];
        const d2 = x[xAt + right + 1] - x[xAt + i];
        if (d1 > d2) {
          left++;
          right++;
          continue;
        }
      }
      // The residuals' slots hold the window's weights while a fit is made.
      if (!localLine(x, xAt, y, yAt, count, x[xAt + i], left, right, work, residualsAt, iteration > 1, robustAt, out, outAt, i)) {
        out[outAt + i] = y[yAt + i];
      }
      if (last < i - 1) {
        const denominator = x[xAt + i] - x[xAt + last];
        for (let j = last + 1; j < i; j++) {
          const alpha = (x[xAt + j] - x[xAt + last]) / denominator;
          out[outAt + j] = alpha * out[outAt + i] + (1 - alpha) * out[outAt + last];
        }
      }
      last = i;
      const cut = x[xAt + last] + delta;
      for (i = last + 1; i < count; i++) {
        if (x[xAt + i] > cut) break;
        if (x[xAt + i] === x[xAt + last]) {
          out[outAt + i] = out[outAt + last];
          last = i;
        }
      }
      i = Math.max(last + 1, i - 1);
      if (last >= count - 1) break;
    }
    let scale = 0;
    for (let j = 0; j < count; j++) {
      work[residualsAt + j] = y[yAt + j] - out[outAt + j];
      scale += Math.abs(work[residualsAt + j]);
    }
    scale /= count;
    if (iteration > iterations) break;
    for (let j = 0; j < count; j++) work[robustAt + j] = Math.abs(work[residualsAt + j]);
    const cmad = 6 * medianInPlace(work, count, robustAt);
    if (cmad < 1e-7 * scale) break;
    const c9 = 0.999 * cmad;
    const c1 = 0.001 * cmad;
    for (let j = 0; j < count; j++) {
      const r = Math.abs(work[residualsAt + j]);
      if (r <= c1) work[robustAt + j] = 1;
      else if (r <= c9) {
        const q = r / cmad;
        const c = 1 - q * q;
        work[robustAt + j] = c * c;
      } else work[robustAt + j] = 0;
    }
  }
}

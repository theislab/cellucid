/**
 * @fileoverview Local regression with one predictor, each fitted value from
 * its own local fit: loess (Cleveland, Grosse & Shyu 1992) as netlib's
 * dloess computes it with `surface = "direct"`, `family = "gaussian"` and
 * no iterations, the fit Seurat v3's gene selection takes of the log
 * variance on the log mean (scanpy's `highly_variable_genes(flavor =
 * "seurat_v3")` through scikit-misc's `loess`, which wraps dloess).
 *
 * At each point `x0` the fit follows dloess's `lowesd`, `ehg136` and
 * `ehg127` wherever they define a number:
 * - the neighbours: `q = min(n, ⌊n·span⌋)` points (`lowesd`'s `nf`); one
 *   predictor is not normalised;
 * - the bandwidth: `ρ`, the q-th smallest squared distance `(xᵢ − x0)²`
 *   (`ehg127`'s `dist(psi(nf))·max(1, f)`, a span of at most 1);
 * - the weights: `rᵢ = √(dᵢ/ρ)`, `wᵢ = √((1 − rᵢ³)³)`, written as products;
 *   a point at distance `√ρ` or more weighs 0, so the fit runs over the
 *   points with `dᵢ < ρ`, which do not depend on which of the points tied
 *   at `ρ` a selection keeps;
 * - the design: the columns `w`, `w·u`, `w·u²` with `u = xᵢ − x0` (degree 1
 *   or 0 keeps the first two or the first), and `η = w·y`, the rows in
 *   ascending x;
 * - each column divided by its norm (its squares summed in row order; a
 *   zero column keeps the norm 1);
 * - the least-squares solution by a Householder QR without pivoting
 *   (`linalg/householder-qr.js`, LINPACK `dqrdc` with `job = 0`) giving `R`
 *   and `c = Qᵀη` (summed in row order), then the singular value
 *   decomposition `R = U·Σ·Vᵀ`; a
 *   singular value at most `σ₁·100·2⁻⁵²` (`ehg127`'s `tol`) has no inverse
 *   (the pseudo-inverse), and the fitted value is
 *   `ŷ(x0) = Σⱼ (V₀ⱼ / norm₀)·(uⱼᵀc / σⱼ)`, in that order of operations.
 *
 * The singular value decomposition of the `p × p` triangle (p ≤ 3) is a
 * one-sided Jacobi (Hestenes) over the pairs of columns in order, at most
 * 30 sweeps, a pair rotated while `|γ| > 2⁻⁵²·√(αβ)`; the singular values
 * descending, ties by the smaller column. No other module needs it.
 *
 * **Prior weights** (dloess's `weights`, scikit-misc's `loess(…, weights=)`),
 * when given, multiply the tricube weights: `wᵢ = √(πᵢ·(1 − rᵢ³)³)` for the
 * prior weight `πᵢ ≥ 0`. A point of prior weight 0 still counts among the
 * `q` neighbours (dloess counts it), and carries nothing. Without them the
 * arithmetic is the unweighted fit's, operation for operation: the weighted
 * fit is a branch of its own, chosen by the argument.
 *
 * Where dloess stops, the fit is still made: a window of fewer than `p + 1`
 * points (dloess's "span too small") is widened to `min(n, p + 1)` points,
 * the pseudo-inverse giving the minimum-norm fit when fewer points than
 * columns carry weight; a window whose points all lie at `x0` (dloess's
 * "zero-width neighborhood", `ρ = 0`) fits the mean of `y` over every point
 * at `x0`, summed in ascending order (with prior weights, their weighted
 * mean). A window in which no point carries prior weight (dloess's "all
 * data on boundary of neighborhood") has no fit: NaN, as a local
 * regression with no data defines none. A fitted value depends only on
 * `x0`, so each distinct x is fitted once.
 *
 * Only `+ − × ÷`, `Math.sqrt`, `Math.abs` and comparisons: the same bits in
 * every engine, on any split of the points into ranges.
 *
 * The routines this follows are dloess's (netlib `a/dloess`, 18 August
 * 1992). Their notice:
 *
 *   The authors of this software are Cleveland, Grosse, and Shyu.
 *   Copyright (c) 1989, 1992 by AT&T.
 *   Permission to use, copy, modify, and distribute this software for any
 *   purpose without fee is hereby granted, provided that this entire notice
 *   is included in all copies of any software which is or includes a copy
 *   or modification of this software and in all copies of the supporting
 *   documentation for such software.
 *   THIS SOFTWARE IS BEING PROVIDED "AS IS", WITHOUT ANY EXPRESS OR IMPLIED
 *   WARRANTY.  IN PARTICULAR, NEITHER THE AUTHORS NOR AT&T MAKE ANY
 *   REPRESENTATION OR WARRANTY OF ANY KIND CONCERNING THE MERCHANTABILITY
 *   OF THIS SOFTWARE OR ITS FITNESS FOR ANY PARTICULAR PURPOSE.
 *
 * @module numerics/loess
 */

import { ContractError } from '../utils/errors.js';
import { formatCountOf } from '../utils/format-units.js';
import { householderQr, householderQrQAt, householderQrRAt, householderQrWorkLength, hypot } from './linalg/householder-qr.js';

/** IEEE double's unit roundoff, LINPACK's `d1mach(4)`. */
const MACHINE_EPSILON = 2 ** -52;
/** The Jacobi sweeps of the small singular value decomposition, at most. */
const JACOBI_SWEEPS = 30;


/**
 * The columns of a local fit: 1, 2 or 3 for degree 0, 1 or 2.
 *
 * @param {number} degree
 * @returns {number}
 */
function columnsOf(degree) {
  return degree + 1;
}

/**
 * The points of each local fit: `min(n, ⌊n·span⌋)`, widened to
 * `min(n, degree + 2)` when fewer.
 *
 * @param {number} count
 * @param {number} span - The share of the points in each local fit, in (0, 1]
 * @param {0|1|2} degree - The local polynomial's degree
 * @returns {number}
 */
export function loessWindowOf(count, span, degree) {
  const neighbours = Math.min(count, Math.floor(count * span));
  return Math.max(neighbours, Math.min(count, columnsOf(degree) + 1));
}

/**
 * The values of the work `loessFit` takes beyond its design and `η`, for a
 * window of `window` points, laid in this order: the QR's (its work for the
 * window, `linalg/householder-qr.js`), then `c = Qᵀη`, the right singular
 * vectors, the singular values, the columns' norms and their order (`p`,
 * `p²`, `p`, `p` and `p` values, `p` the columns). A fit works in it and
 * makes nothing, however many points it fits.
 *
 * @param {number} window - `loessWindowOf`
 * @param {0|1|2} degree
 * @returns {number}
 */
export function loessWorkLengthOf(window, degree) {
  const p = columnsOf(degree);
  return householderQrWorkLength(window, p) + 4 * p + p * p;
}

/**
 * Refuses what the fit is not defined on, by name.
 *
 * @param {ArrayLike<number>} x
 * @param {ArrayLike<number>} y
 * @param {number} at - Where the points start in `x` and `y`
 * @param {number} count
 * @param {number} span
 * @param {number} degree
 * @param {number} from
 * @param {number} to
 */
function checkInputs(x, y, at, count, span, degree, from, to, weights) {
  if (!Number.isSafeInteger(count) || count < 1 || !Number.isSafeInteger(at) || at < 0 || at + count > x.length || at + count > y.length) {
    throw new ContractError('loess-points-outside-input', `A local regression fits 1 point or more of the x and y given, not ${String(count)} from ${String(at)}.`);
  }
  if (!(span > 0 && span <= 1)) throw new ContractError('loess-span-outside-range', `A local regression's span is above 0 and at most 1, not ${String(span)}.`);
  if (degree !== 0 && degree !== 1 && degree !== 2) throw new ContractError('loess-degree-unknown', `A local regression's degree is 0, 1 or 2, not ${String(degree)}.`);
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to > count || from > to) {
    throw new ContractError('loess-range-outside-points', `A local regression's range of points lies within 0 and ${count}, not ${String(from)} to ${String(to)}.`);
  }
  if (weights !== null && at + count > weights.length) throw new ContractError('loess-weights-short', `A local regression's prior weights cover ${formatCountOf(weights.length, 'point')}; points ${at} to ${at + count - 1} are fitted.`);
  for (let i = 0; i < count; i++) {
    if (!Number.isFinite(x[at + i]) || !Number.isFinite(y[at + i])) throw new ContractError('loess-point-not-finite', `A local regression fits finite points; point ${i} is (${x[at + i]}, ${y[at + i]}).`);
    if (i > 0 && x[at + i] < x[at + i - 1]) throw new ContractError('loess-x-not-ascending', `A local regression takes x ascending; point ${i} is below point ${i - 1}.`);
    if (weights !== null && !(weights[at + i] >= 0 && weights[at + i] < Infinity)) throw new ContractError('loess-weight-invalid', `A local regression's prior weights are finite and 0 or more; point ${i}'s is ${weights[at + i]}.`);
  }
}

/**
 * The first point of a window of `q` points nearest `x0`: the smallest `lo`
 * at which the point after the window lies no nearer to the right of `x0`
 * than the window's first lies to its left. The signed differences make the
 * test true and then false as `lo` grows (the left one only shrinks and the
 * right one only grows), so a bisection finds it; whichever of several such
 * windows is taken, the q-th smallest distance is the same, and every point
 * nearer than it (`x0`'s own among them) lies inside.
 *
 * @param {ArrayLike<number>} x
 * @param {number} at - Where the points' x start in `x`
 * @param {number} count
 * @param {number} q
 * @param {number} x0
 * @returns {number}
 */
function windowStartOf(x, at, count, q, x0) {
  let low = 0;
  let high = count - q;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (x0 - x[at + mid] > x[at + mid + q] - x0) low = mid + 1;
    else high = mid;
  }
  return low;
}

/**
 * The singular values and right vectors of the `p × p` matrix `A`
 * (row-major, `p ≤ 3`), and the left vectors scaled by the values (`A·V`),
 * by one-sided Jacobi rotations of the columns of `A·V`.
 *
 * @param {Float64Array} w - The work `a` and `v` lie in
 * @param {number} a - Where `A` lies in `w`: `p × p`, row-major; overwritten with `A·V`
 * @param {number} p
 * @param {number} v - Where `V` is written in `w`: `p × p`, row-major
 */
function jacobiRotate(w, a, p, v) {
  w.fill(0, v, v + p * p);
  for (let j = 0; j < p; j++) w[v + j * p + j] = 1;
  for (let sweep = 0; sweep < JACOBI_SWEEPS; sweep++) {
    let rotated = false;
    for (let i = 0; i < p - 1; i++) {
      for (let j = i + 1; j < p; j++) {
        let alpha = 0;
        let beta = 0;
        let gamma = 0;
        for (let k = 0; k < p; k++) {
          const ai = w[a + k * p + i];
          const aj = w[a + k * p + j];
          alpha += ai * ai;
          beta += aj * aj;
          gamma += ai * aj;
        }
        if (!(Math.abs(gamma) > MACHINE_EPSILON * Math.sqrt(alpha * beta))) continue;
        rotated = true;
        const zeta = (beta - alpha) / (2 * gamma);
        const t = (zeta < 0 ? -1 : 1) / (Math.abs(zeta) + hypot(1, zeta));
        const c = 1 / Math.sqrt(1 + t * t);
        const s = c * t;
        for (let k = 0; k < p; k++) {
          const ai = w[a + k * p + i];
          const aj = w[a + k * p + j];
          w[a + k * p + i] = c * ai - s * aj;
          w[a + k * p + j] = s * ai + c * aj;
          const vi = w[v + k * p + i];
          const vj = w[v + k * p + j];
          w[v + k * p + i] = c * vi - s * vj;
          w[v + k * p + j] = s * vi + c * vj;
        }
      }
    }
    if (!rotated) return;
  }
}

/**
 * The fitted value at `x0` from the rows `[first, last)` of the window, all
 * with `dᵢ < ρ`, worked in `design`, `eta` and `work` (`loessWorkLengthOf`
 * of a window of `window` points); with prior weights (`weights` not null),
 * NaN when none of the rows carries any.
 *
 * @param {ArrayLike<number>} x
 * @param {ArrayLike<number>} y
 * @param {number} at - Where the points start in `x` and `y`
 * @param {number} first
 * @param {number} last
 * @param {number} x0
 * @param {number} rho
 * @param {number} p - The columns
 * @param {number} window
 * @param {Float64Array} design
 * @param {Float64Array} eta
 * @param {Float64Array} work
 * @param {ArrayLike<number>|null} weights - The prior weights, at the points' places, or null
 * @returns {number}
 */
function localFit(x, y, at, first, last, x0, rho, p, window, design, eta, work, weights) {
  const rows = last - first;
  // Where the solve's parts lie in the work, after the QR's (`loessWorkLengthOf`).
  const c = householderQrWorkLength(window, p);
  const v = c + p;
  const sigma = v + p * p;
  const norms = sigma + p;
  const order = norms + p;
  let carried = false;
  for (let r = 0; r < rows; r++) {
    const i = at + first + r;
    const u = x[i] - x0;
    const ratio = Math.sqrt((u * u) / rho);
    const tail = 1 - ratio * ratio * ratio;
    const w = weights === null ? Math.sqrt(tail * tail * tail) : Math.sqrt(weights[i] * (tail * tail * tail));
    if (w > 0) carried = true;
    const row = r * p;
    design[row] = w;
    if (p >= 2) design[row + 1] = w * u;
    if (p >= 3) design[row + 2] = w * (u * u);
    eta[r] = w * y[i];
  }
  if (weights !== null && !carried) return NaN;
  for (let j = 0; j < p; j++) {
    let squares = 0;
    for (let r = 0; r < rows; r++) squares += design[r * p + j] * design[r * p + j];
    const norm = Math.sqrt(squares);
    work[norms + j] = 1;
    if (0 < norm) {
      for (let r = 0; r < rows; r++) design[r * p + j] /= norm;
      work[norms + j] = norm;
    }
  }
  householderQr(design, rows, p, work);
  const Q = householderQrQAt(rows, p);
  // c = Qᵀη, summed in row order; R's p × p triangle is what is decomposed, in the work where the QR left it.
  work.fill(0, c, c + p);
  for (let r = 0; r < rows; r++) {
    for (let j = 0; j < p; j++) work[c + j] += work[Q + r * p + j] * eta[r];
  }
  const triangle = householderQrRAt(rows, p);
  jacobiRotate(work, triangle, p, v);
  for (let j = 0; j < p; j++) {
    let squares = 0;
    for (let k = 0; k < p; k++) squares += work[triangle + k * p + j] * work[triangle + k * p + j];
    work[sigma + j] = Math.sqrt(squares);
  }
  // The columns by singular value, descending; equal values by the smaller column (by insertion: each goes before the
  // earlier ones of a smaller value only).
  for (let j = 0; j < p; j++) {
    let to = j;
    while (to > 0 && work[sigma + j] > work[sigma + work[order + to - 1]]) {
      work[order + to] = work[order + to - 1];
      to--;
    }
    work[order + to] = j;
  }
  const tol = work[sigma + work[order]] * (100 * MACHINE_EPSILON);
  let fitted = 0;
  for (let o = 0; o < p; o++) {
    const j = work[order + o];
    let g = 0;
    if (tol < work[sigma + j]) {
      let dot = 0;
      for (let k = 0; k < p; k++) dot += (work[triangle + k * p + j] / work[sigma + j]) * work[c + k];
      g = dot / work[sigma + j];
    }
    fitted += (work[v + j] / work[norms]) * g;
  }
  return fitted;
}

/**
 * ŷ at each point of `[from, to)` of a one-predictor local regression, each
 * from its own local fit (dloess `surface = "direct"`, `family =
 * "gaussian"`, no iterations), for x ascending and y in the same order.
 *
 * A fitted value depends only on its x and on every point, so any split of
 * the points into ranges gives the same bits. It works in the arrays it is
 * handed and makes nothing, however many points it fits (a unit of a
 * program fits in its scratch: `engine/README.md`, the rules a unit obeys).
 *
 * @param {ArrayLike<number>} x - Finite, ascending
 * @param {ArrayLike<number>} y - Finite
 * @param {Float64Array} out - ŷ, in the order of x; `[at + from, at + to)` is written
 * @param {number} at - Where the points start in `x`, `y` and `out`
 * @param {number} count - The points: `count` of each from `at`
 * @param {number} span - The share of the points in each local fit, in (0, 1]
 * @param {0|1|2} degree - The local polynomial's degree
 * @param {Float64Array} design - At least `loessWindowOf(count, span, degree) × (degree + 1)` values
 * @param {Float64Array} eta - At least `loessWindowOf(count, span, degree)` values
 * @param {Float64Array} work - At least `loessWorkLengthOf(loessWindowOf(count, …), degree)` values
 * @param {number} [from]
 * @param {number} [to]
 * @param {ArrayLike<number>|null} [weights] - Each point's prior weight (finite, 0 or more), at `at` as x is; null
 *   or left out for none
 */
export function loessFit(x, y, out, at, count, span, degree, design, eta, work, from = 0, to = count, weights = null) {
  checkInputs(x, y, at, count, span, degree, from, to, weights);
  const p = columnsOf(degree);
  const q = loessWindowOf(count, span, degree);
  if (design.length < q * p || eta.length < q || work.length < loessWorkLengthOf(q, degree)) {
    throw new ContractError('loess-scratch-short', `A local regression of ${formatCountOf(count, 'point')} works in a design of ${formatCountOf(q * p, 'value')}, a weighted response of ${formatCountOf(q, 'value')} and a work of ${formatCountOf(loessWorkLengthOf(q, degree), 'value')} (loessWorkLengthOf); it is handed ${formatCountOf(design.length, 'value')}, ${formatCountOf(eta.length, 'value')} and ${formatCountOf(work.length, 'value')}.`);
  }
  let i = from;
  while (i < to) {
    const x0 = x[at + i];
    let end = i + 1;
    while (end < to && x[at + end] === x0) end++;
    const lo = windowStartOf(x, at, count, q, x0);
    const left = x[at + lo] - x0;
    const right = x[at + lo + q - 1] - x0;
    const rho = Math.max(left * left, right * right);
    let fitted;
    if (rho === 0) {
      // Every point of the window lies at x0: the mean of y over all of them (weighted by the prior weights).
      let first = lo;
      while (first > 0 && x[at + first - 1] === x0) first--;
      let last = lo + q;
      while (last < count && x[at + last] === x0) last++;
      let sum = 0;
      if (weights === null) {
        for (let k = first; k < last; k++) sum += y[at + k];
        fitted = sum / (last - first);
      } else {
        let weight = 0;
        for (let k = first; k < last; k++) {
          sum += weights[at + k] * y[at + k];
          weight += weights[at + k];
        }
        fitted = weight > 0 ? sum / weight : NaN;
      }
    } else {
      // The rows that carry weight, dᵢ < ρ: a run of the window around x0.
      let first = lo;
      while ((x[at + first] - x0) * (x[at + first] - x0) >= rho) first++;
      let last = lo + q;
      while ((x[at + last - 1] - x0) * (x[at + last - 1] - x0) >= rho) last--;
      fitted = localFit(x, y, at, first, last, x0, rho, p, q, design, eta, work, weights);
    }
    for (let k = i; k < end; k++) out[at + k] = fitted;
    i = end;
  }
}

/**
 * @fileoverview edgeR's trended negative-binomial dispersion, as
 * `estimateDisp(y, design)` estimates it by weighted likelihood empirical
 * Bayes (McCarthy, Chen & Smyth 2012, Nucleic Acids Res 40:4288; edgeR's
 * `WLEB`), the dispersion `glmQLFit` in its edgeR 3 form fits its models at:
 *
 * 1. The rows whose counts sum to 5 or more (`min.row.sum`) are the ones
 *    the trend is estimated from.
 * 2. Each one's Cox–Reid adjusted profile log-likelihood at 21 dispersions
 *    `0.1·2^t`, `t = −10, −9, …, 10` (`grid.length`, `grid.range`;
 *    `nb-glm.js`; `dispersionProfiles`, a range of the kept rows at a
 *    time), on the samples that are no fitted zero of its fit at 0.05 and
 *    the columns of the design that are independent there: a sample fitted
 *    at 0 leaves `XᵀWX` singular, and its likelihood would then follow
 *    where the fit stopped, not the counts. A row with no residual degree
 *    of freedom left is 0 at every dispersion. Each fit starts from the
 *    one at the dispersion before (measured by tracing the likelihoods
 *    `estimateDisp` asks for). The common dispersion maximizes their sum
 *    (step 4's spline through the 21 sums, `dispersionCommon`).
 *    The rows' average log-CPM is then taken at the common dispersion (edgeR
 *    keeps that one as `AveLogCPM`, and smooths over it; `edger-ql.js`).
 * 3. Each of the 21 columns smoothed over the rows' average log-CPM by
 *    locfit's local-constant fit (edgeR's `locfitByCol`, `locfit.raw(x, y,
 *    alpha = span, deg = 0)`): the span `chooseLowessSpan(n, small.n = 50,
 *    min.span = 0.3, power = 1/3)` (`0.3 + 0.7·(50/n)^⅓`, 1 for 50 rows or
 *    fewer); locfit's tree of fit points over the covariate's range, a cell
 *    `[a, b]` halved while `b − a > 0.8·min(h(a), h(b))`, `h(v)` the distance
 *    from v to its `⌊n·span⌋`-th nearest row (a product a rounding under a
 *    whole number is that number); at each fit point the
 *    tricube-weighted mean `Σ wᵢyᵢ / Σ wᵢ`, `wᵢ = (1 − (dᵢ/h)³)³` for
 *    `dᵢ < h`; between fit points the straight line (locfit's interpolation
 *    of a local-constant fit). The tree, the bandwidths and the
 *    interpolation are measured against locfit 1.5-9.12 (`lfknots`) to
 *    1e-13.
 * 4. Each row's trended dispersion `0.1·2^t̂`, `t̂` the maximum of the
 *    cubic spline through its 21 smoothed values (edgeR's
 *    `maximizeInterpolant`: Forsythe, Malcolm & Moler's spline, the
 *    stationary points of the two pieces beside the largest value).
 * 5. A row left out at step 1 takes the trend of the kept row of the least
 *    average log-CPM (measured against edgeR 4.10.7: every row it leaves
 *    out has that one value, wherever its own average log-CPM lies).
 *    `dispersionTrend` takes steps 3 to 5.
 *
 * Everything lies in the arrays the caller hands, at the places it names:
 * the profiles in one the ranges' callers share, each step's scratch its
 * own. Nothing is made, so a kernel's unit may run each step.
 *
 * @module numerics/linear-models/nb-dispersion
 */

import { pow } from '../det-math.js';
import { ascendingOrderInto } from '../numeric-order.js';
import { KernelRefusal } from '../refusal.js';
import { gammaLnRatio } from '../special.js';
import { logFactorialSum, nbAdjustedProfileLik, nbFit, nbKeptDesignAt, nbWithoutFittedZeros } from './nb-glm.js';

/** The dispersions the profile likelihoods are taken at: `0.1·2^t`, t from −10 to 10 by 1. */
export const DISPERSION_GRID = 21;
const GRID_LOW = -10;
const GRID_STEP = 1;
const GRID_BASE = 0.1;

/** edgeR's `min.row.sum`: the least count a row sums to for the trend to be estimated from it. */
const MIN_ROW_SUM = 5;

/** edgeR's dispersion of the fit that tells which samples of a row are fitted zeros. */
const FITTED_ZEROS_DISPERSION = 0.05;

/** locfit's `cut`: a cell is halved while its width is more than this share of its narrower bandwidth. */
const LOCFIT_CUT = 0.8;

/** What a product of rows and span may fall short of a whole number by and still count as it, as locfit counts it. */
const LOCFIT_ROUNDING = 1e-12;

/** The whole counts below this have their log-gamma ratio at each dispersion tabulated once. */
const TABLED_COUNTS = 64;

/** The values of the table `dispersionTableInto` makes. */
export const DISPERSION_TABLE_LENGTH = DISPERSION_GRID * TABLED_COUNTS;

/**
 * What the trend refuses of the data: no row sums to `min.row.sum`
 * (`dispersion-no-rows`, `{least}`).
 */
export const DISPERSION_REFUSALS = Object.freeze({ noRows: 'dispersion-no-rows' });

/**
 * locfit's `maxk`: the most fit points its tree holds. A tree that would
 * grow past it stops halving, as locfit's does; at the spans the trend
 * takes (0.3 and more) a tree holds a few dozen.
 */
const TREE_POINTS_MOST = 100;

/** The g-th dispersion of the grid. */
const gridDispersion = g => GRID_BASE * pow(2, GRID_LOW + g * GRID_STEP);

/**
 * limma's `chooseLowessSpan(n, small.n = 50, min.span = 0.3, power = 1/3)`.
 *
 * @param {number} n
 * @returns {number}
 */
function dispersionSpan(n) {
  if (n <= 50) return 1;
  return 0.3 + 0.7 * pow(50 / n, 1 / 3);
}

/**
 * Step 1: the rows whose counts sum to `min.row.sum` or more, in row
 * order, into `kept` at `keptAt`.
 *
 * @param {ArrayLike<number>} counts - rows × samples, row-major
 * @param {number} rows
 * @param {number} samples
 * @param {Float64Array} kept
 * @param {number} keptAt
 * @returns {number} How many
 */
export function dispersionKept(counts, rows, samples, kept, keptAt) {
  let count = 0;
  for (let row = 0; row < rows; row++) {
    let sum = 0;
    for (let s = 0; s < samples; s++) sum += counts[row * samples + s];
    if (sum >= MIN_ROW_SUM) kept[keptAt + count++] = row;
  }
  return count;
}

/**
 * The log-gamma ratio `ln Γ(1/φ + y) − ln Γ(1/φ)` at each of the grid's
 * dispersions φ of the whole counts below 64, into `table` at `tableAt`
 * (`DISPERSION_TABLE_LENGTH` values): the part of a likelihood that
 * depends on the count alone, made once for every row.
 *
 * @param {Float64Array} table
 * @param {number} tableAt
 */
export function dispersionTableInto(table, tableAt) {
  for (let g = 0; g < DISPERSION_GRID; g++) {
    const size = 1 / gridDispersion(g);
    for (let y = 0; y < TABLED_COUNTS; y++) table[tableAt + g * TABLED_COUNTS + y] = gammaLnRatio(size, y);
  }
}

/**
 * Step 2 for the kept rows `from … to − 1` (their places in `kept`): each
 * one's 21 profile likelihoods, its fitted zeros left out, into `profiles`
 * at `profilesAt + 21·k`.
 *
 * @param {ArrayLike<number>} counts - rows × samples, row-major
 * @param {number} samples
 * @param {ArrayLike<number>} kept - The kept rows, at `keptAt`
 * @param {number} keptAt
 * @param {number} from
 * @param {number} to
 * @param {Float64Array} profiles
 * @param {number} profilesAt
 * @param {ArrayLike<number>} libraries - Effective library sizes, at `libraryAt`
 * @param {number} libraryAt
 * @param {ArrayLike<number>} offsets - Their logarithms, at `offsetAt`
 * @param {number} offsetAt
 * @param {ArrayLike<number>} table - `dispersionTableInto`'s, at `tableAt`
 * @param {number} tableAt
 * @param {Float64Array} dw - The design's region (`nb-glm.js` `nbDesignInto`) at `d`
 * @param {number} d
 * @param {Float64Array} sw - The fit's scratch (`nbScratchLength`) at `scratch`
 * @param {number} scratch
 * @param {number} meansAt - Where a row of `samples` means lies in `sw`, then the row's kept samples (`nbKeptLength`)
 */
export function dispersionProfiles(counts, samples, kept, keptAt, from, to, profiles, profilesAt, libraries, libraryAt, offsets, offsetAt, table, tableAt, dw, d, sw, scratch, meansAt) {
  const left = meansAt + samples;
  const design = nbKeptDesignAt(left, samples);
  for (let k = from; k < to; k++) {
    const at = kept[keptAt + k] * samples;
    const profile = profilesAt + k * DISPERSION_GRID;
    nbFit(counts, at, libraries, libraryAt, offsets, offsetAt, FITTED_ZEROS_DISPERSION, dw, d, sw, scratch, sw, meansAt);
    if (nbWithoutFittedZeros(counts, at, sw, meansAt, libraries, libraryAt, offsets, offsetAt, dw, d, sw, scratch, left) === 0) {
      for (let g = 0; g < DISPERSION_GRID; g++) profiles[profile + g] = 0;
      continue;
    }
    const logFactorials = logFactorialSum(counts, at, samples);
    for (let g = 0; g < DISPERSION_GRID; g++) {
      const dispersion = gridDispersion(g);
      nbFit(sw, left, sw, left + samples, sw, left + 2 * samples, dispersion, sw, design, sw, scratch, sw, meansAt, g > 0);
      profiles[profile + g] = nbAdjustedProfileLik(sw, left, sw, meansAt, dispersion, logFactorials, sw, design, sw, scratch, table, tableAt + g * TABLED_COUNTS, TABLED_COUNTS);
    }
  }
}

/*
 * The trend's scratch, from `at`: a curve of 21 values and the spline's
 * three rows of coefficients (21 each), the kept rows' covariate ascending
 * (`rows`), their covariates in row order (`rows`), each one's trend
 * (`rows`), the fit points (`TREE_POINTS_MOST`) with their bandwidths and
 * values (21 a point), and the tree's stack of cells (two points a cell).
 */
const T_CURVE = 0;
const T_SPLINE = DISPERSION_GRID;
const T_SORTED = 4 * DISPERSION_GRID;
const tCovariateAt = rows => T_SORTED + rows;
const tTrendAt = rows => T_SORTED + 2 * rows;
const tPointsAt = rows => T_SORTED + 3 * rows;
const tBandwidthsAt = rows => tPointsAt(rows) + TREE_POINTS_MOST;
const tValuesAt = rows => tBandwidthsAt(rows) + TREE_POINTS_MOST;
const tStackAt = rows => tValuesAt(rows) + DISPERSION_GRID * TREE_POINTS_MOST;

/** The values of the scratch `dispersionCommon` and `dispersionTrend` take for `rows` rows. */
export const dispersionTrendLength = rows => tStackAt(rows) + 2 * (TREE_POINTS_MOST + 1);

/**
 * The common dispersion: the maximum of the kept rows' profile likelihoods
 * summed (in row order) at each dispersion.
 *
 * @param {ArrayLike<number>} profiles - At `profilesAt`, 21 a kept row
 * @param {number} profilesAt
 * @param {number} count - The kept rows
 * @param {Float64Array} sw - Scratch: `dispersionTrendLength` values at `at`
 * @param {number} at
 * @returns {number}
 * @throws {KernelRefusal} `DISPERSION_REFUSALS.noRows`
 */
export function dispersionCommon(profiles, profilesAt, count, sw, at) {
  if (count === 0) throw new KernelRefusal(DISPERSION_REFUSALS.noRows, { least: MIN_ROW_SUM });
  for (let g = 0; g < DISPERSION_GRID; g++) {
    let sum = 0;
    for (let k = 0; k < count; k++) sum += profiles[profilesAt + k * DISPERSION_GRID + g];
    sw[at + T_CURVE + g] = sum;
  }
  return GRID_BASE * pow(2, splineMaximum(sw, at + T_CURVE, at + T_SPLINE));
}

/**
 * Steps 3 to 5: every row's trended dispersion into `out`, from the kept
 * rows' profile likelihoods over their average log-CPM.
 *
 * @param {number} rows
 * @param {ArrayLike<number>} kept - The kept rows, at `keptAt`
 * @param {number} keptAt
 * @param {number} count - How many
 * @param {ArrayLike<number>} profiles - At `profilesAt`, 21 a kept row
 * @param {number} profilesAt
 * @param {ArrayLike<number>} aveLogCpm - Each row's average log-CPM at the common dispersion, at `aveAt`
 * @param {number} aveAt
 * @param {Float64Array} out - Receives each row's trended dispersion, at `outAt`
 * @param {number} outAt
 * @param {Float64Array} sw - Scratch: `dispersionTrendLength(rows)` values at `at`
 * @param {number} at
 * @param {Uint32Array} order - `numeric-order.js` `ascendingOrderScratch(rows).order` values
 * @param {Uint32Array} keys - `ascendingOrderScratch(rows).keys` values
 */
export function dispersionTrend(rows, kept, keptAt, count, profiles, profilesAt, aveLogCpm, aveAt, out, outAt, sw, at, order, keys) {
  const sorted = at + T_SORTED;
  const covariate = at + tCovariateAt(rows);
  const trend = at + tTrendAt(rows);
  for (let k = 0; k < count; k++) sw[covariate + k] = aveLogCpm[aveAt + kept[keptAt + k]];
  ascendingOrderInto(sw, covariate, count, order, keys);
  for (let r = 0; r < count; r++) sw[sorted + r] = sw[covariate + order[r]];
  const span = dispersionSpan(count);
  const k = Math.max(1, Math.min(count, Math.floor(count * span + LOCFIT_ROUNDING)));
  // The fit points: the ends, then each cell halved while it is wide for its bandwidths, the left half before the
  // right (a stack of cells, each two points' places), until the tree holds `TREE_POINTS_MOST` points.
  const points = at + tPointsAt(rows);
  const bandwidths = at + tBandwidthsAt(rows);
  const stack = at + tStackAt(rows);
  sw[points] = sw[sorted];
  sw[points + 1] = sw[sorted + count - 1];
  sw[bandwidths] = bandwidthAt(sw, sorted, count, k, sw[points]);
  sw[bandwidths + 1] = bandwidthAt(sw, sorted, count, k, sw[points + 1]);
  let size = 2;
  let depth = 1;
  sw[stack] = 0;
  sw[stack + 1] = 1;
  while (depth > 0) {
    depth--;
    const i = sw[stack + 2 * depth];
    const j = sw[stack + 2 * depth + 1];
    const a = sw[points + i];
    const b = sw[points + j];
    if (!(b - a > LOCFIT_CUT * Math.min(sw[bandwidths + i], sw[bandwidths + j]))) continue;
    if (size === TREE_POINTS_MOST) break;
    const middle = (a + b) / 2;
    sw[points + size] = middle;
    sw[bandwidths + size] = bandwidthAt(sw, sorted, count, k, middle);
    sw[stack + 2 * depth] = size;
    sw[stack + 2 * depth + 1] = j;
    sw[stack + 2 * depth + 2] = i;
    sw[stack + 2 * depth + 3] = size;
    depth += 2;
    size++;
  }
  // The points ascending, each with its bandwidth.
  for (let i = 1; i < size; i++) {
    const point = sw[points + i];
    const bandwidth = sw[bandwidths + i];
    let j = i;
    while (j > 0 && sw[points + j - 1] > point) {
      sw[points + j] = sw[points + j - 1];
      sw[bandwidths + j] = sw[bandwidths + j - 1];
      j--;
    }
    sw[points + j] = point;
    sw[bandwidths + j] = bandwidth;
  }
  // Each fit point's tricube-weighted means of the 21 columns, the rows summed in row order.
  const values = at + tValuesAt(rows);
  for (let p = 0; p < size; p++) {
    const v = sw[points + p];
    const h = sw[bandwidths + p];
    const into = values + p * DISPERSION_GRID;
    for (let g = 0; g < DISPERSION_GRID; g++) sw[into + g] = 0;
    let total = 0;
    for (let r = 0; r < count; r++) {
      const distance = Math.abs(sw[covariate + r] - v);
      let weight;
      if (h > 0) {
        if (!(distance < h)) continue;
        const q = distance / h;
        const c = 1 - q * q * q;
        weight = c * c * c;
      } else {
        // A bandwidth of 0 (as many rows at v as the span takes): their mean, the limit of the weights.
        if (distance !== 0) continue;
        weight = 1;
      }
      total += weight;
      for (let g = 0; g < DISPERSION_GRID; g++) sw[into + g] += weight * profiles[profilesAt + r * DISPERSION_GRID + g];
    }
    for (let g = 0; g < DISPERSION_GRID; g++) sw[into + g] /= total;
  }
  // Each kept row: its curve between the two fit points around it, then the curve's maximum.
  for (let r = 0; r < count; r++) {
    const x = sw[covariate + r];
    let low = 0;
    let high = size - 1;
    while (high - low > 1) {
      const middle = (low + high) >>> 1;
      if (sw[points + middle] < x) low = middle;
      else high = middle;
    }
    const left = sw[points + low];
    const t = (x - left) / (sw[points + high] - left);
    const a = values + low * DISPERSION_GRID;
    const b = values + high * DISPERSION_GRID;
    for (let g = 0; g < DISPERSION_GRID; g++) sw[at + T_CURVE + g] = sw[a + g] + t * (sw[b + g] - sw[a + g]);
    sw[trend + r] = splineMaximum(sw, at + T_CURVE, at + T_SPLINE);
  }
  // Each kept row its trend; every other row the trend of the kept row of the least average log-CPM.
  const least = GRID_BASE * pow(2, sw[trend + order[0]]);
  for (let row = 0; row < rows; row++) out[outAt + row] = least;
  for (let r = 0; r < count; r++) out[outAt + kept[keptAt + r]] = GRID_BASE * pow(2, sw[trend + r]);
}

/**
 * The bandwidth at `v`: the distance to its `k`-th nearest of the `n`
 * ascending values at `sorted` (the k nearest are a run of them; the run is
 * slid right while that brings the farther end nearer).
 */
function bandwidthAt(work, sorted, n, k, v) {
  // The first value at or above v, then the run of k around it.
  let low = 0;
  let high = n;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (work[sorted + middle] < v) low = middle + 1;
    else high = middle;
  }
  let left = Math.max(0, Math.min(low - k, n - k));
  // Slide right while the value past the run is nearer than its first.
  while (left + k < n && work[sorted + left + k] - v < v - work[sorted + left]) left++;
  return Math.max(v - work[sorted + left], work[sorted + left + k - 1] - v);
}

/** The grid position `GRID_LOW + g·GRID_STEP` of point g. */
const gridPoint = g => GRID_LOW + g * GRID_STEP;

/**
 * The position of the maximum of the cubic spline (Forsythe, Malcolm &
 * Moler's end conditions, R's `spline(method = "fmm")`) through the 21
 * values at `curve` over the grid positions: the largest value's position,
 * or a stationary point of a piece beside it where the spline is higher
 * (edgeR's `maximizeInterpolant`). `spline` holds three rows of 21 values:
 * the pieces' b, c and d.
 */
function splineMaximum(work, curve, spline) {
  const n = DISPERSION_GRID;
  const b = spline;
  const c = spline + n;
  const dd = spline + 2 * n;
  const nm1 = n - 1;
  const x = gridPoint;
  work[dd] = x(1) - x(0);
  work[c + 1] = (work[curve + 1] - work[curve]) / work[dd];
  for (let i = 1; i < nm1; i++) {
    work[dd + i] = x(i + 1) - x(i);
    work[b + i] = 2 * (work[dd + i - 1] + work[dd + i]);
    work[c + i + 1] = (work[curve + i + 1] - work[curve + i]) / work[dd + i];
    work[c + i] = work[c + i + 1] - work[c + i];
  }
  work[b] = -work[dd];
  work[b + nm1] = -work[dd + n - 2];
  work[c] = work[c + nm1] = 0;
  work[c] = work[c + 2] / (x(3) - x(1)) - work[c + 1] / (x(2) - x(0));
  work[c + nm1] = work[c + n - 2] / (x(nm1) - x(n - 3)) - work[c + n - 3] / (x(n - 2) - x(n - 4));
  work[c] = (work[c] * work[dd] * work[dd]) / (x(3) - x(0));
  work[c + nm1] = (-work[c + nm1] * work[dd + n - 2] * work[dd + n - 2]) / (x(nm1) - x(n - 4));
  for (let i = 1; i <= nm1; i++) {
    const t = work[dd + i - 1] / work[b + i - 1];
    work[b + i] = work[b + i] - t * work[dd + i - 1];
    work[c + i] = work[c + i] - t * work[c + i - 1];
  }
  work[c + nm1] = work[c + nm1] / work[b + nm1];
  for (let i = n - 2; i >= 0; i--) work[c + i] = (work[c + i] - work[dd + i] * work[c + i + 1]) / work[b + i];
  work[b + nm1] = (work[curve + nm1] - work[curve + n - 2]) / work[dd + n - 2] + work[dd + n - 2] * (work[c + n - 2] + 2 * work[c + nm1]);
  for (let i = 0; i < nm1; i++) {
    work[b + i] = (work[curve + i + 1] - work[curve + i]) / work[dd + i] - work[dd + i] * (work[c + i + 1] + 2 * work[c + i]);
    work[dd + i] = (work[c + i + 1] - work[c + i]) / work[dd + i];
    work[c + i] = 3 * work[c + i];
  }
  work[c + nm1] = 3 * work[c + nm1];
  work[dd + nm1] = work[dd + n - 2];
  let top = 0;
  for (let i = 1; i < n; i++) if (work[curve + i] > work[curve + top]) top = i;
  let best = x(top);
  let bestValue = work[curve + top];
  for (let piece = top - 1; piece <= top; piece++) {
    if (piece < 0 || piece >= nm1) continue;
    // The piece's stationary points: 3d·t² + 2c·t + b = 0, inside (0, width).
    const width = x(piece + 1) - x(piece);
    const qa = 3 * work[dd + piece];
    const qb = 2 * work[c + piece];
    const qc = work[b + piece];
    for (let root = 0; root < 2; root++) {
      let t;
      if (qa === 0) {
        if (root > 0 || qb === 0) continue;
        t = -qc / qb;
      } else {
        const discriminant = qb * qb - 4 * qa * qc;
        if (discriminant < 0) continue;
        const s = Math.sqrt(discriminant);
        t = root === 0 ? (-qb + s) / (2 * qa) : (-qb - s) / (2 * qa);
      }
      if (!(t > 0 && t < width)) continue;
      const value = work[curve + piece] + t * (work[b + piece] + t * (work[c + piece] + t * work[dd + piece]));
      if (value > bestValue) {
        bestValue = value;
        best = x(piece) + t;
      }
    }
  }
  return best;
}

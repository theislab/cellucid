/**
 * @fileoverview Negative-binomial generalized linear models of one row of
 * counts at a time, as edgeR fits them (McCarthy, Chen & Smyth 2012,
 * Nucleic Acids Res 40:4288): the log-linear model `log μⱼ = xⱼᵀβ + oⱼ`,
 * `oⱼ` the log of sample j's effective library size, at a given dispersion
 * φ (variance `μ + φμ²`; φ = 0 is Poisson).
 *
 * - **The fit** is the maximum-likelihood β. A design that is a one-way
 *   layout (as many distinct rows as columns: edgeR's `designAsFactor`)
 *   is fitted a group at a time, each group's rate by Fisher scoring of the
 *   one-group model (edgeR's `mglmOneGroup`: from the pooled rate, until a
 *   step is under 1e-10, at most 50 steps); a group with no count has the
 *   rate 0 and fitted values 0, as edgeR gives it. Any other design is
 *   fitted by Fisher scoring with Levenberg's damping (edgeR's
 *   `mglmLevenberg`): from the one-group fit, the damping 1e-6 of the
 *   information's largest diagonal entry, raised tenfold while a step
 *   would raise the deviance and cut tenfold after each step taken, until
 *   a step lowers the deviance by less than 1e-6 (edgeR's `tol`), at most
 *   200 steps. That rule is edgeR's, measured against its iteration
 *   counts: its coefficients are as near the maximum as the rule leaves
 *   them (about 1e-5), and a coefficient the data push to −∞ (a group of
 *   samples whose counts are all 0 under a design that is no one-way
 *   layout) stops where its fitted values are near 1e-7, as edgeR's do.
 * - **The deviance** is the sum of the unit deviances
 *   `2[y·ln(y/μ) − (y + 1/φ)·ln((1 + φy)/(1 + φμ))]` (`2·ln(1 + φμ)/φ` at
 *   y = 0; Poisson's at φ = 0), each written with `log1p` so neither a small
 *   dispersion nor a large mean cancels.
 * - **The adjusted profile log-likelihood** (Cox & Reid 1987, edgeR's
 *   `adjustedProfileLik`) is the negative-binomial log-likelihood at the fit
 *   less half the log-determinant of `XᵀWX`, `Wⱼ = μⱼ/(1 + φμⱼ)`, the
 *   determinant the product of its LDLᵀ pivots, a pivot under 1e-20 taken as
 *   1e-20 (a fitted group of zeros leaves the matrix singular; edgeR's
 *   value there).
 *
 * The design is prepared once (`nbDesignInto`) into a region of an array
 * the caller hands, which the fits then only read (so workers may share
 * it); every fit works in scratch of its own the caller hands and makes
 * nothing, so a kernel's unit may run it (`../engine/README.md`).
 *
 * @module numerics/linear-models/nb-glm
 */

import { exp, log, log1p } from '../det-math.js';
import { gammaLn, gammaLnRatio } from '../special.js';

// ============================================================================
// The design, prepared once
// ============================================================================

/*
 * A design's region, at `d`: the samples, the columns, the groups of its
 * one-way layout (−1: none), the column whose coefficient a fit answers;
 * then each sample's group, the answered coefficient's row of the inverse
 * of the groups' design rows (one value a group), and the design itself
 * (samples × columns, row-major).
 */
const D_SAMPLES = 0;
const D_COLUMNS = 1;
const D_GROUPS = 2;
const D_COEFFICIENT = 3;
const D_HEADER = 4;
const dGroupOfAt = d => d + D_HEADER;
const dInverseAt = (d, samples) => d + D_HEADER + samples;
const dDesignAt = (d, samples, columns) => d + D_HEADER + samples + columns;

/** The values of a design's region for `samples` samples and `columns` columns. */
export const nbDesignLength = (samples, columns) => D_HEADER + samples + columns + samples * columns;

/** The values of scratch a fit, its adjusted profile likelihood or a design's preparation takes. */
export const nbScratchLength = (samples, columns) => 4 * columns + 2 * columns * columns + samples + samples * columns + columns;

/**
 * A design's region at `d` of `work`, from `design` (samples × columns,
 * row-major, full column rank): its one-way layout when it is one (each
 * sample's group, the distinct rows in the order they first occur) and the
 * row of the inverse of the groups' rows that gives coefficient
 * `coefficient` from the groups' log rates.
 *
 * @param {ArrayLike<number>} design - At `designAt`
 * @param {number} designAt
 * @param {number} samples
 * @param {number} columns
 * @param {number} coefficient - The column whose coefficient a fit answers (−1: none)
 * @param {Float64Array} dw - Receives the region
 * @param {number} d - Where the region begins (`nbDesignLength` values)
 * @param {Float64Array} sw - The scratch
 * @param {number} scratch - Where `nbScratchLength` values of scratch begin
 * @returns {boolean} Whether the design is a one-way layout
 */
export function nbDesignInto(design, designAt, samples, columns, coefficient, dw, d, sw, scratch) {
  dw[d + D_SAMPLES] = samples;
  dw[d + D_COLUMNS] = columns;
  dw[d + D_COEFFICIENT] = coefficient;
  const groupOf = dGroupOfAt(d);
  const copy = dDesignAt(d, samples, columns);
  for (let i = 0; i < samples * columns; i++) dw[copy + i] = design[designAt + i];
  // Each sample's group: the first earlier sample with the same row, else a new group.
  let groups = 0;
  const firstOf = scratch;
  for (let s = 0; s < samples; s++) {
    let group = -1;
    for (let g = 0; g < groups && group < 0; g++) {
      const t = sw[firstOf + g];
      let same = true;
      for (let k = 0; k < columns && same; k++) same = dw[copy + s * columns + k] === dw[copy + t * columns + k];
      if (same) group = g;
    }
    if (group < 0) {
      if (groups === columns) {
        groups = columns + 1;
        break;
      }
      group = groups;
      sw[firstOf + groups] = s;
      groups += 1;
    }
    dw[groupOf + s] = group;
  }
  const oneWay = groups === columns;
  dw[d + D_GROUPS] = oneWay ? groups : -1;
  if (!oneWay || coefficient < 0) return oneWay;
  // The inverse of the groups' rows (G × G), by Gauss–Jordan with partial pivoting; its row `coefficient` kept.
  const p = columns;
  const m = firstOf + p;
  const inverse = m + p * p;
  for (let g = 0; g < p; g++) {
    for (let k = 0; k < p; k++) {
      sw[m + g * p + k] = dw[copy + sw[firstOf + g] * columns + k];
      sw[inverse + g * p + k] = g === k ? 1 : 0;
    }
  }
  for (let k = 0; k < p; k++) {
    let pivot = k;
    for (let i = k + 1; i < p; i++) if (Math.abs(sw[m + i * p + k]) > Math.abs(sw[m + pivot * p + k])) pivot = i;
    if (pivot !== k) {
      for (let j = 0; j < p; j++) {
        let swap = sw[m + k * p + j];
        sw[m + k * p + j] = sw[m + pivot * p + j];
        sw[m + pivot * p + j] = swap;
        swap = sw[inverse + k * p + j];
        sw[inverse + k * p + j] = sw[inverse + pivot * p + j];
        sw[inverse + pivot * p + j] = swap;
      }
    }
    const diagonal = sw[m + k * p + k];
    for (let j = 0; j < p; j++) {
      sw[m + k * p + j] /= diagonal;
      sw[inverse + k * p + j] /= diagonal;
    }
    for (let i = 0; i < p; i++) {
      if (i === k) continue;
      const factor = sw[m + i * p + k];
      if (factor === 0) continue;
      for (let j = 0; j < p; j++) {
        sw[m + i * p + j] -= factor * sw[m + k * p + j];
        sw[inverse + i * p + j] -= factor * sw[inverse + k * p + j];
      }
    }
  }
  // β = M⁻¹·η (η the groups' log rates, M the groups' rows): the coefficient is row `coefficient` of M⁻¹ dotted with η.
  for (let g = 0; g < p; g++) dw[dInverseAt(d, samples) + g] = sw[inverse + coefficient * p + g];
  return true;
}

// ============================================================================
// The one-group fit (edgeR's mglmOneGroup)
// ============================================================================

const ONE_GROUP_TOLERANCE = 1e-10;
const ONE_GROUP_STEPS = 50;

/**
 * The log rate of the one-group model over the samples of `group` (every
 * sample when `groupOf` is null): `ln Σy / ΣL` refined by Fisher scoring
 * until a step is under 1e-10; −∞ when every count is 0.
 *
 * @param {ArrayLike<number>} y - Counts at `yAt`, by sample
 * @param {number} yAt
 * @param {ArrayLike<number>} libraries - Each sample's effective library size, at `libraryAt`
 * @param {number} libraryAt
 * @param {number} samples
 * @param {number} dispersion
 * @param {Float64Array|null} groupOf - Each sample's group, at `groupAt`
 * @param {number} groupAt
 * @param {number} group
 * @returns {number}
 */
export function nbOneGroupLogRate(y, yAt, libraries, libraryAt, samples, dispersion, groupOf, groupAt, group) {
  let sumY = 0;
  let sumL = 0;
  for (let s = 0; s < samples; s++) {
    if (groupOf !== null && groupOf[groupAt + s] !== group) continue;
    sumY += y[yAt + s];
    sumL += libraries[libraryAt + s];
  }
  if (sumY === 0) return -Infinity;
  let beta = log(sumY / sumL);
  if (dispersion === 0) return beta;
  for (let step = 0; step < ONE_GROUP_STEPS; step++) {
    const rate = exp(beta);
    let score = 0;
    let information = 0;
    for (let s = 0; s < samples; s++) {
      if (groupOf !== null && groupOf[groupAt + s] !== group) continue;
      const mu = rate * libraries[libraryAt + s];
      const denominator = 1 + dispersion * mu;
      score += (y[yAt + s] - mu) / denominator;
      information += mu / denominator;
    }
    const change = score / information;
    beta += change;
    if (Math.abs(change) < ONE_GROUP_TOLERANCE) break;
  }
  return beta;
}

// ============================================================================
// The fit of a design
// ============================================================================

/** edgeR's `maxit` and `tol` of `mglmLevenberg`: a fit stops once a step lowers the deviance by less than 1e-6. */
const LEVENBERG_STEPS = 200;
const LEVENBERG_TOLERANCE = 1e-6;

/**
 * The maximum-likelihood fit of one row at `dispersion`: the fitted means
 * into `mu` (at `muAt`), the answered coefficient (the design's
 * `coefficient`; NaN where none, −∞/∞ where a group with no count drives
 * it) returned.
 *
 * @param {ArrayLike<number>} y - Counts at `yAt`, by sample (not negative)
 * @param {number} yAt
 * @param {ArrayLike<number>} libraries - Effective library sizes at `libraryAt`
 * @param {number} libraryAt
 * @param {ArrayLike<number>} offsets - Their logarithms, at `offsetAt`
 * @param {number} offsetAt
 * @param {number} dispersion
 * @param {Float64Array} dw - Holds the design's region at `d`
 * @param {number} d
 * @param {Float64Array} sw - Holds the scratch at `scratch`
 * @param {number} scratch - `nbScratchLength` values
 * @param {Float64Array} mu
 * @param {number} muAt
 * @returns {number}
 */
export function nbFit(y, yAt, libraries, libraryAt, offsets, offsetAt, dispersion, dw, d, sw, scratch, mu, muAt) {
  const samples = dw[d + D_SAMPLES];
  const columns = dw[d + D_COLUMNS];
  const groups = dw[d + D_GROUPS];
  const coefficient = dw[d + D_COEFFICIENT];
  if (groups >= 0) {
    const groupOf = dGroupOfAt(d);
    const inverse = dInverseAt(d, samples);
    let answer = 0;
    for (let g = 0; g < groups; g++) {
      const beta = nbOneGroupLogRate(y, yAt, libraries, libraryAt, samples, dispersion, dw, groupOf, g);
      const rate = beta === -Infinity ? 0 : exp(beta);
      for (let s = 0; s < samples; s++) if (dw[groupOf + s] === g) mu[muAt + s] = rate * libraries[libraryAt + s];
      if (coefficient >= 0 && dw[inverse + g] !== 0) answer += dw[inverse + g] * beta;
    }
    return coefficient >= 0 ? answer : NaN;
  }
  return levenbergFit(y, yAt, libraries, libraryAt, offsets, offsetAt, dispersion, dw, d, sw, scratch, mu, muAt, samples, columns, coefficient);
}

/** The fitted means of the coefficients at `beta` into `mu`. */
function meansOf(dw, design, sw, beta, offsets, offsetAt, samples, columns, mu, muAt) {
  for (let s = 0; s < samples; s++) {
    let eta = offsets[offsetAt + s];
    for (let k = 0; k < columns; k++) eta += dw[design + s * columns + k] * sw[beta + k];
    mu[muAt + s] = exp(eta);
  }
}

/**
 * Fisher scoring with Levenberg's damping: each step solves
 * `(XᵀWX + λI)·δ = Xᵀ(y − μ)/(1 + φμ)`, λ cut tenfold after a step that
 * lowers the deviance and raised tenfold (the step retried) after one that
 * does not.
 */
function levenbergFit(y, yAt, libraries, libraryAt, offsets, offsetAt, dispersion, dw, d, sw, scratch, mu, muAt, samples, columns, coefficient) {
  const p = columns;
  const design = dDesignAt(d, samples, columns);
  const beta = scratch;
  const trial = beta + p;
  const score = trial + p;
  const step = score + p;
  const information = step + p;
  const system = information + p * p;
  const trialMu = system + p * p;
  let sumY = 0;
  for (let s = 0; s < samples; s++) sumY += y[yAt + s];
  if (sumY === 0) {
    for (let s = 0; s < samples; s++) mu[muAt + s] = 0;
    return NaN;
  }
  // From the one-group fit: the least-squares coefficients of its constant log rate.
  const start = nbOneGroupLogRate(y, yAt, libraries, libraryAt, samples, dispersion, null, 0, 0);
  for (let j = 0; j < p; j++) {
    let right = 0;
    for (let s = 0; s < samples; s++) right += dw[design + s * p + j] * start;
    sw[score + j] = right;
    for (let k = 0; k < p; k++) {
      let sum = 0;
      for (let s = 0; s < samples; s++) sum += dw[design + s * p + j] * dw[design + s * p + k];
      sw[system + j * p + k] = sum;
    }
  }
  solveSymmetric(sw, system, score, beta, p);
  meansOf(dw, design, sw, beta, offsets, offsetAt, samples, p, mu, muAt);
  let deviance = nbDeviance(y, yAt, mu, muAt, samples, dispersion);
  let lambda = -1;
  for (let iteration = 0; iteration < LEVENBERG_STEPS; iteration++) {
    for (let j = 0; j < p; j++) {
      sw[score + j] = 0;
      for (let k = 0; k < p; k++) sw[information + j * p + k] = 0;
    }
    for (let s = 0; s < samples; s++) {
      const m = mu[muAt + s];
      const denominator = 1 + dispersion * m;
      const residual = (y[yAt + s] - m) / denominator;
      const weight = m / denominator;
      for (let j = 0; j < p; j++) {
        const xj = dw[design + s * p + j];
        sw[score + j] += xj * residual;
        for (let k = 0; k <= j; k++) sw[information + j * p + k] += xj * weight * dw[design + s * p + k];
      }
    }
    for (let j = 0; j < p; j++) for (let k = 0; k < j; k++) sw[information + k * p + j] = sw[information + j * p + k];
    if (lambda < 0) {
      let diagonal = 0;
      for (let j = 0; j < p; j++) diagonal = Math.max(diagonal, sw[information + j * p + j]);
      lambda = 1e-6 * diagonal;
    }
    let accepted = false;
    let trialDeviance = deviance;
    while (!accepted) {
      for (let i = 0; i < p * p; i++) sw[system + i] = sw[information + i];
      for (let j = 0; j < p; j++) sw[system + j * p + j] += lambda;
      solveSymmetric(sw, system, score, step, p);
      for (let j = 0; j < p; j++) sw[trial + j] = sw[beta + j] + sw[step + j];
      meansOf(dw, design, sw, trial, offsets, offsetAt, samples, p, sw, trialMu);
      trialDeviance = nbDeviance(y, yAt, sw, trialMu, samples, dispersion);
      if (trialDeviance <= deviance || !(lambda < 1e300)) accepted = true;
      else lambda *= 10;
    }
    for (let j = 0; j < p; j++) sw[beta + j] = sw[trial + j];
    for (let s = 0; s < samples; s++) mu[muAt + s] = sw[trialMu + s];
    const decrease = deviance - trialDeviance;
    deviance = trialDeviance;
    lambda /= 10;
    if (decrease < LEVENBERG_TOLERANCE) break;
  }
  return coefficient >= 0 ? sw[beta + coefficient] : NaN;
}

/**
 * The solution of `A·x = b` for a symmetric positive definite `A` (p × p at
 * `a`, overwritten by its LDLᵀ factor), `b` at `b`, `x` into `x`.
 */
function solveSymmetric(work, a, b, x, p) {
  for (let k = 0; k < p; k++) {
    let pivot = work[a + k * p + k];
    for (let j = 0; j < k; j++) pivot -= work[a + k * p + j] * work[a + k * p + j] * work[a + j * p + j];
    work[a + k * p + k] = pivot;
    for (let i = k + 1; i < p; i++) {
      let sum = work[a + i * p + k];
      for (let j = 0; j < k; j++) sum -= work[a + i * p + j] * work[a + k * p + j] * work[a + j * p + j];
      work[a + i * p + k] = sum / pivot;
    }
  }
  for (let i = 0; i < p; i++) {
    let sum = work[b + i];
    for (let j = 0; j < i; j++) sum -= work[a + i * p + j] * work[x + j];
    work[x + i] = sum;
  }
  for (let i = 0; i < p; i++) work[x + i] /= work[a + i * p + i];
  for (let i = p - 1; i >= 0; i--) {
    let sum = work[x + i];
    for (let j = i + 1; j < p; j++) sum -= work[a + j * p + i] * work[x + j];
    work[x + i] = sum;
  }
}

// ============================================================================
// The residual degrees of freedom left by fitted zeros
// ============================================================================

/** edgeR's test of a fitted zero: a count and its fitted mean both under it. */
const FITTED_ZERO = 1e-4;
/** R's `qr` rank rule (LINPACK `dqrdc2`): a column whose remaining norm is under this share of its own is aliased. */
const RANK_TOLERANCE = 1e-7;

/**
 * The residual degrees of freedom of one row's fit (`mu`) once its fitted
 * zeros are left out (Lun & Smyth 2017, Stat Appl Genet Mol Biol 16:83;
 * edgeR's `df.residual.zeros` of `glmQLFit` in its edgeR 3 form): the samples
 * whose count and fitted mean are both under 1e-4 are left out, and the
 * rest less the rank of their rows of the design (R's `qr` rule). With
 * none left out, the samples less the columns.
 *
 * @param {ArrayLike<number>} y - At `yAt`
 * @param {number} yAt
 * @param {ArrayLike<number>} mu - At `muAt`
 * @param {number} muAt
 * @param {Float64Array} dw - Holds the design's region at `d`
 * @param {number} d
 * @param {Float64Array} sw - Holds the scratch at `scratch`
 * @param {number} scratch
 * @returns {number}
 */
export function nbResidualDfZeros(y, yAt, mu, muAt, dw, d, sw, scratch) {
  const samples = dw[d + D_SAMPLES];
  const p = dw[d + D_COLUMNS];
  const design = dDesignAt(d, samples, p);
  let kept = 0;
  const matrix = scratch;
  for (let s = 0; s < samples; s++) {
    if (y[yAt + s] < FITTED_ZERO && mu[muAt + s] < FITTED_ZERO) continue;
    kept += 1;
  }
  if (kept === samples) return samples - p;
  // The kept rows of the design, column-major (`kept` values a column), reduced by Householder steps.
  let row = 0;
  for (let s = 0; s < samples; s++) {
    if (y[yAt + s] < FITTED_ZERO && mu[muAt + s] < FITTED_ZERO) continue;
    for (let k = 0; k < p; k++) sw[matrix + k * kept + row] = dw[design + s * p + k];
    row += 1;
  }
  const norms = matrix + p * kept;
  for (let k = 0; k < p; k++) {
    let squares = 0;
    for (let i = 0; i < kept; i++) squares += sw[matrix + k * kept + i] * sw[matrix + k * kept + i];
    sw[norms + k] = Math.sqrt(squares);
  }
  let rank = 0;
  for (let k = 0; k < p && rank < kept; k++) {
    const column = matrix + k * kept;
    let squares = 0;
    for (let i = rank; i < kept; i++) squares += sw[column + i] * sw[column + i];
    const norm = Math.sqrt(squares);
    if (!(norm >= RANK_TOLERANCE * sw[norms + k]) || norm === 0) continue;
    // The reflection taking this column's lower part to its first entry, applied to the columns after it.
    const alpha = sw[column + rank] >= 0 ? -norm : norm;
    sw[column + rank] -= alpha;
    let vv = 0;
    for (let i = rank; i < kept; i++) vv += sw[column + i] * sw[column + i];
    for (let j = k + 1; j < p; j++) {
      const target = matrix + j * kept;
      let dot = 0;
      for (let i = rank; i < kept; i++) dot += sw[column + i] * sw[target + i];
      const scale = (2 * dot) / vv;
      for (let i = rank; i < kept; i++) sw[target + i] -= scale * sw[column + i];
    }
    rank += 1;
  }
  return kept - rank;
}

// ============================================================================
// Deviance and likelihood
// ============================================================================

/**
 * What edgeR adds to a count and to its mean before it takes their unit
 * deviance, so a count of 0 has a logarithm: its deviances are those of
 * `y + 1e-8` at `μ + 1e-8` (measured against edgeR 4.10.7's
 * `nbinomUnitDeviance`, which gives `2·1e-8·ln(1e-8/μ)` more than the exact
 * deviance of a 0).
 */
const DEVIANCE_SHIFT = 1e-8;

/**
 * The unit deviance of a count `y` at the mean `mu` and `dispersion`, as
 * edgeR takes it (`DEVIANCE_SHIFT`).
 *
 * @param {number} y
 * @param {number} mu
 * @param {number} dispersion
 * @returns {number}
 */
function nbUnitDeviance(y, mu, dispersion) {
  const count = y + DEVIANCE_SHIFT;
  const mean = mu + DEVIANCE_SHIFT;
  if (dispersion === 0) return 2 * (count * log(count / mean) - (count - mean));
  const size = 1 / dispersion;
  return 2 * (count * log(count / mean) - (count + size) * log1p((count - mean) / (mean + size)));
}

/**
 * The deviance of one row: its unit deviances summed in sample order.
 *
 * @param {ArrayLike<number>} y - At `yAt`
 * @param {number} yAt
 * @param {ArrayLike<number>} mu - At `muAt`
 * @param {number} muAt
 * @param {number} samples
 * @param {number} dispersion
 * @returns {number}
 */
export function nbDeviance(y, yAt, mu, muAt, samples, dispersion) {
  let sum = 0;
  for (let s = 0; s < samples; s++) sum += nbUnitDeviance(y[yAt + s], mu[muAt + s], dispersion);
  return sum;
}

/** The pivot an LDLᵀ of XᵀWX takes for one that is smaller (a singular matrix's). */
const COX_REID_LEAST_PIVOT = 1e-20;
/** A pivot this small a share of its diagonal is a rounding residue of zero: the matrix is singular there. */
const COX_REID_SINGULAR = 1e-10;

/**
 * The Cox–Reid adjusted profile log-likelihood of one row at its fit
 * (`mu`, from `nbFit` at the same `dispersion`): the negative-binomial
 * log-likelihood less half the log-determinant of XᵀWX. `logFactorials` is
 * the row's `Σ ln(y!)`, which no dispersion changes.
 *
 * @param {ArrayLike<number>} y - At `yAt`
 * @param {number} yAt
 * @param {ArrayLike<number>} mu - At `muAt`
 * @param {number} muAt
 * @param {number} dispersion - Above 0
 * @param {number} logFactorials
 * @param {Float64Array} dw - Holds the design's region at `d`
 * @param {number} d
 * @param {Float64Array} sw - Holds the scratch at `scratch`
 * @param {number} scratch
 * @param {ArrayLike<number>|null} [table] - `gammaLnRatio(1/dispersion, y)` of the whole counts below `tableCount`, at `tableAt`
 * @param {number} [tableAt]
 * @param {number} [tableCount]
 * @returns {number}
 */
export function nbAdjustedProfileLik(y, yAt, mu, muAt, dispersion, logFactorials, dw, d, sw, scratch, table = null, tableAt = 0, tableCount = 0) {
  const samples = dw[d + D_SAMPLES];
  const p = dw[d + D_COLUMNS];
  const design = dDesignAt(d, samples, p);
  const size = 1 / dispersion;
  let likelihood = -logFactorials;
  const a = scratch;
  for (let i = 0; i < p * p; i++) sw[a + i] = 0;
  for (let s = 0; s < samples; s++) {
    const count = y[yAt + s];
    const m = mu[muAt + s];
    if (m > 0) {
      const ratio = count < tableCount && Number.isInteger(count) ? table[tableAt + count] : gammaLnRatio(size, count);
      likelihood += ratio + count * log(m / (m + size)) - size * log1p(m / size);
      const weight = m / (1 + dispersion * m);
      for (let j = 0; j < p; j++) {
        const xj = dw[design + s * p + j];
        for (let k = 0; k <= j; k++) sw[a + j * p + k] += xj * weight * dw[design + s * p + k];
      }
    } else if (count > 0) likelihood = -Infinity;
  }
  // LDLᵀ of the lower triangle: half the sum of the pivots' logarithms.
  let logDeterminant = 0;
  for (let k = 0; k < p; k++) {
    const diagonal = sw[a + k * p + k];
    let pivot = diagonal;
    for (let j = 0; j < k; j++) pivot -= sw[a + k * p + j] * sw[a + k * p + j] * sw[a + j * p + j];
    if (!(pivot >= COX_REID_LEAST_PIVOT) || pivot <= COX_REID_SINGULAR * diagonal) pivot = COX_REID_LEAST_PIVOT;
    sw[a + k * p + k] = pivot;
    logDeterminant += log(pivot);
    for (let i = k + 1; i < p; i++) {
      let sum = sw[a + i * p + k];
      for (let j = 0; j < k; j++) sum -= sw[a + i * p + j] * sw[a + k * p + j] * sw[a + j * p + j];
      sw[a + i * p + k] = sum / pivot;
    }
  }
  return likelihood - 0.5 * logDeterminant;
}

/**
 * `Σ ln(y!)` of one row (`gammaLn(y + 1)` summed in sample order), the part
 * of its likelihood no fit changes.
 *
 * @param {ArrayLike<number>} y
 * @param {number} yAt
 * @param {number} samples
 * @returns {number}
 */
export function logFactorialSum(y, yAt, samples) {
  let sum = 0;
  for (let s = 0; s < samples; s++) if (y[yAt + s] > 1) sum += gammaLn(y[yAt + s] + 1);
  return sum;
}

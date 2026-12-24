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
 *   a step's product with the score it was solved from, the fall of the
 *   deviance it foretells, is under 1e-6 (edgeR's `tol`), at most 200
 *   steps. That rule is edgeR's, measured against its iteration counts.
 *   Its coefficients are as near the maximum as the rule leaves them
 *   (a log2 fold change within 4e-4), and the same whichever order
 *   the samples or the columns stand in: neither the steps nor the rule
 *   depend on how the design is written, the damping aside. A coefficient
 *   the data push to −∞ (samples whose counts are all 0) stops where its
 *   fitted values are near 1e-7.
 * - **The fitted zeros** of a row are the samples whose count and fitted
 *   mean are both 0 (under 1e-4): they say nothing of the dispersion, so
 *   edgeR leaves them out of the residual degrees of freedom
 *   (`nbResidualDfZeros`) and of the likelihood a dispersion is estimated
 *   from (`nbWithoutFittedZeros`; Lun & Smyth 2017, Stat Appl Genet Mol
 *   Biol 16:83).
 * - **The deviance** is the sum of the unit deviances
 *   `2[y·ln(y/μ) − (y + 1/φ)·ln((1 + φy)/(1 + φμ))]` (`2·ln(1 + φμ)/φ` at
 *   y = 0; Poisson's at φ = 0), each written with `log1p` so neither a small
 *   dispersion nor a large mean cancels.
 * - **The adjusted profile log-likelihood** (Cox & Reid 1987, edgeR's
 *   `adjustedProfileLik`) is the negative-binomial log-likelihood at the fit
 *   less half the log-determinant of `XᵀWX`, `Wⱼ = μⱼ/(1 + φμⱼ)`, the
 *   determinant the product of its LDLᵀ pivots, a pivot under 1e-20 taken as
 *   1e-20 (edgeR's value for a singular matrix).
 *
 * A design with a term for each donor is nearly all zeros: a sample has a
 * value in the columns of its own donor and in the few every sample has.
 * Each sum over a sample's columns goes over those it has a value in, and
 * each LDLᵀ over the entries its factor has, with the columns in the order
 * that leaves it the most zeros (`orderInto`): the time of a fit follows
 * the samples, not the cube of the donors. A design whose factor has no
 * zeros keeps its columns' order, and a product with a zero left out
 * changes no bit of a sum.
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
import { designRank, designRankColumnsAt, designRankLength, designRankMatrixAt } from './limma.js';

// ============================================================================
// The design, prepared once
// ============================================================================

/*
 * A design's region, at `d`: the samples, the columns, the groups of its
 * one-way layout (−1: none), how many of its last columns' coefficients are
 * answered; then each sample's group, the design itself (samples × columns,
 * row-major), the answered coefficients' rows of the inverse of the groups'
 * design rows (one value a group), and each column's place in the order the
 * fit takes them in, by which the design is stored (a one-way layout: as
 * given). After them its zeros are told by two lists of lists: of each
 * sample, the places it has a value in; of each place, the later ones its
 * column of the LDLᵀ factor of XᵀWX has a value in. A list of lists is where
 * each one ends (from 0), then their entries.
 */
const D_SAMPLES = 0;
const D_COLUMNS = 1;
const D_GROUPS = 2;
const D_ANSWERED = 3;
const D_HEADER = 4;
const dGroupOfAt = d => d + D_HEADER;
const dDesignAt = (d, samples) => d + D_HEADER + samples;
const dInverseAt = (d, samples, columns) => d + D_HEADER + samples + samples * columns;
const dPlaceAt = (dw, d) => dInverseAt(d, dw[d + D_SAMPLES], dw[d + D_COLUMNS]) + dw[d + D_ANSWERED] * dw[d + D_COLUMNS];
const dValuesAt = (dw, d) => dPlaceAt(dw, d) + dw[d + D_COLUMNS];
const dFactorAt = (dw, d) => dValuesAt(dw, d) + dw[d + D_SAMPLES] + dw[d + D_SAMPLES] * dw[d + D_COLUMNS];

/** The values of a design's region for `samples` samples and `columns` columns, the coefficients of its last `answered` answered. */
export const nbDesignLength = (samples, columns, answered = 0) => D_HEADER + samples + samples * columns + answered * columns
  + columns + samples + samples * columns + columns + (columns * (columns - 1)) / 2;

/**
 * The values of scratch a fit, its adjusted profile likelihood, a design's preparation or the rank of a design's
 * rows (`nbResidualDfZeros`, `limma.js` `designRank`) takes.
 */
export const nbScratchLength = (samples, columns) => Math.max(
  4 * columns + 2 * columns * columns + samples + samples * columns + columns, designRankLength(samples, columns),
);

/**
 * A design's region at `d` of `work`, from `design` (samples × columns,
 * row-major, full column rank): its one-way layout when it is one (each
 * sample's group, the distinct rows in the order they first occur) and the
 * rows of the inverse of the groups' rows that give its last `answered`
 * coefficients from the groups' log rates.
 *
 * @param {ArrayLike<number>} design - At `designAt`
 * @param {number} designAt
 * @param {number} samples
 * @param {number} columns
 * @param {number} answered - How many of the last columns' coefficients `nbCoefficient` answers of a fit
 * @param {Float64Array} dw - Receives the region
 * @param {number} d - Where the region begins (`nbDesignLength(samples, columns, answered)` values)
 * @param {Float64Array} sw - The scratch
 * @param {number} scratch - Where `nbScratchLength` values of scratch begin
 * @returns {boolean} Whether the design is a one-way layout
 */
export function nbDesignInto(design, designAt, samples, columns, answered, dw, d, sw, scratch) {
  dw[d + D_SAMPLES] = samples;
  dw[d + D_COLUMNS] = columns;
  dw[d + D_ANSWERED] = answered;
  const place = dPlaceAt(dw, d);
  for (let k = 0; k < columns; k++) dw[place + k] = k;
  const groupOf = dGroupOfAt(d);
  const copy = dDesignAt(d, samples);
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
  if (!oneWay) orderInto(design, designAt, dw, d, sw, scratch);
  else {
    if (answered > 0) inverseInto(dw, d, sw, firstOf, firstOf + columns);
    zerosInto(design, designAt, dw, d, sw, scratch);
  }
  return oneWay;
}

/**
 * The inverse of a one-way layout's rows (G × G; `firstOf`: the first sample
 * of each group), by Gauss–Jordan with partial pivoting at `m`; its rows of
 * the coefficients answered kept.
 */
function inverseInto(dw, d, sw, firstOf, m) {
  const samples = dw[d + D_SAMPLES];
  const p = dw[d + D_COLUMNS];
  const answered = dw[d + D_ANSWERED];
  const copy = dDesignAt(d, samples);
  const inverse = m + p * p;
  for (let g = 0; g < p; g++) {
    for (let k = 0; k < p; k++) {
      sw[m + g * p + k] = dw[copy + sw[firstOf + g] * p + k];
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
  // β = M⁻¹·η (η the groups' log rates, M the groups' rows): a coefficient is its row of M⁻¹ dotted with η.
  const rows = dInverseAt(d, samples, p);
  for (let c = 0; c < answered; c++) for (let g = 0; g < p; g++) dw[rows + c * p + g] = sw[inverse + (p - answered + c) * p + g];
}

/**
 * The order a design's columns are taken in, and the design with its zeros
 * told in that order: the columns with the fewest values first, which leaves
 * a donor's columns the only ones its own fill, unless the factor then has no
 * zero, where the order given is kept.
 */
function orderInto(design, designAt, dw, d, sw, scratch) {
  const samples = dw[d + D_SAMPLES];
  const p = dw[d + D_COLUMNS];
  const place = dPlaceAt(dw, d);
  const held = scratch;
  const order = held + p;
  for (let k = 0; k < p; k++) {
    let count = 0;
    for (let s = 0; s < samples; s++) if (design[designAt + s * p + k] !== 0) count += 1;
    let at = k;
    for (; at > 0 && sw[held + sw[order + at - 1]] > count; at--) sw[order + at] = sw[order + at - 1];
    sw[held + k] = count;
    sw[order + at] = k;
  }
  for (let at = 0; at < p; at++) dw[place + sw[order + at]] = at;
  if (zerosInto(design, designAt, dw, d, sw, scratch) === (p * (p - 1)) / 2) {
    for (let k = 0; k < p; k++) dw[place + k] = k;
    zerosInto(design, designAt, dw, d, sw, scratch);
  }
}

/** The design in the order of its columns' places, the places each sample has a value in and those of the factor. Answers how many the factor has below its diagonal. */
function zerosInto(design, designAt, dw, d, sw, scratch) {
  const samples = dw[d + D_SAMPLES];
  const p = dw[d + D_COLUMNS];
  const copy = dDesignAt(d, samples);
  const place = dPlaceAt(dw, d);
  const valueEnd = dValuesAt(dw, d);
  const values = valueEnd + samples;
  /** Whether the factor has a value there: p × p. */
  const filled = scratch;
  for (let i = 0; i < p * p; i++) sw[filled + i] = 0;
  let count = 0;
  for (let s = 0; s < samples; s++) {
    for (let k = 0; k < p; k++) dw[copy + s * p + dw[place + k]] = design[designAt + s * p + k];
    const from = count;
    for (let j = 0; j < p; j++) {
      if (dw[copy + s * p + j] === 0) continue;
      dw[values + count++] = j;
      for (let i = from; i < count; i++) sw[filled + j * p + dw[values + i]] = 1;
    }
    dw[valueEnd + s] = count;
  }
  const factorEnd = dFactorAt(dw, d);
  const factor = factorEnd + p;
  count = 0;
  for (let k = 0; k < p; k++) {
    const from = count;
    for (let i = k + 1; i < p; i++) {
      if (sw[filled + i * p + k] === 0) continue;
      dw[factor + count++] = i;
      for (let j = from; j < count; j++) sw[filled + i * p + dw[factor + j]] = 1;
    }
    dw[factorEnd + k] = count;
  }
  return count;
}

// ============================================================================
// Sums over the columns a sample has a value in, and LDLᵀ over the entries of
// its factor: p × p matrices, row-major, their lower triangle
// ============================================================================

/** The matrix at `a` set to 0 where the factor may have a value: its places' lists end at `factorEnd`. */
function clearInformation(dw, factorEnd, p, sw, a) {
  for (let k = 0, at = 0; k < p; k++) {
    sw[a + k * p + k] = 0;
    for (const end = dw[factorEnd + k]; at < end; at++) sw[a + dw[factorEnd + p + at] * p + k] = 0;
  }
}

/** Adds `weight · xₛxₛᵀ` to the matrix at `a`, of the sample whose row of the design is at `row` and whose places are listed from `from` to `to`. */
function addInformation(dw, row, from, to, weight, sw, a, p) {
  for (let j = from; j < to; j++) {
    const at = dw[j];
    const weighted = dw[row + at] * weight;
    for (let k = from; k <= j; k++) sw[a + at * p + dw[k]] += weighted * dw[row + dw[k]];
  }
}

/** Takes from what is right of column `k` of the matrix at `a` what the column and its pivot leave there, and divides the column by the pivot; its places are listed from `from` to `to`. */
function eliminate(dw, from, to, sw, a, p, k, pivot) {
  for (let i = from; i < to; i++) sw[a + dw[i] * p + k] /= pivot;
  for (let i = from; i < to; i++) {
    const row = a + dw[i] * p;
    const own = sw[row + k];
    for (let j = from; j <= i; j++) sw[row + dw[j]] -= own * sw[a + dw[j] * p + k] * pivot;
  }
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

/** edgeR's `maxit` and `tol` of `mglmLevenberg`: a fit stops once its step times the score is under 1e-6. */
const LEVENBERG_STEPS = 200;
const LEVENBERG_TOLERANCE = 1e-6;

/**
 * The maximum-likelihood fit of one row at `dispersion`: the fitted means
 * into `mu` (at `muAt`), and into the scratch what `nbCoefficient` answers
 * of it and the row's next fit may start from (the first `columns` values:
 * a one-way layout's log rates by group, or the coefficients).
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
 * @param {boolean} [resumed] - Start from the coefficients the scratch holds: those of this row's fit before, at
 *   another dispersion (a one-way layout's groups start from their pooled rates either way)
 */
export function nbFit(y, yAt, libraries, libraryAt, offsets, offsetAt, dispersion, dw, d, sw, scratch, mu, muAt, resumed = false) {
  const samples = dw[d + D_SAMPLES];
  const columns = dw[d + D_COLUMNS];
  const groups = dw[d + D_GROUPS];
  if (groups >= 0) {
    const groupOf = dGroupOfAt(d);
    for (let g = 0; g < groups; g++) {
      const beta = nbOneGroupLogRate(y, yAt, libraries, libraryAt, samples, dispersion, dw, groupOf, g);
      const rate = beta === -Infinity ? 0 : exp(beta);
      for (let s = 0; s < samples; s++) if (dw[groupOf + s] === g) mu[muAt + s] = rate * libraries[libraryAt + s];
      sw[scratch + g] = beta;
    }
    return;
  }
  levenbergFit(y, yAt, libraries, libraryAt, offsets, offsetAt, dispersion, dw, d, sw, scratch, mu, muAt, samples, columns, resumed);
}

/**
 * One of the coefficients a design answers, of the fit the scratch holds:
 * the natural logarithm of its effect. −∞ or ∞ where a group with no count
 * drives it; NaN where the row has no count at all.
 *
 * @param {Float64Array} dw - Holds the design's region at `d`
 * @param {number} d
 * @param {Float64Array} sw - Holds the scratch of the row's `nbFit` at `scratch`
 * @param {number} scratch
 * @param {number} place - Its place among those answered, the design's last columns
 * @returns {number}
 */
export function nbCoefficient(dw, d, sw, scratch, place) {
  const columns = dw[d + D_COLUMNS];
  if (dw[d + D_GROUPS] < 0) return sw[scratch + dw[dPlaceAt(dw, d) + columns - dw[d + D_ANSWERED] + place]];
  const inverse = dInverseAt(d, dw[d + D_SAMPLES], columns) + place * columns;
  let answer = 0;
  for (let g = 0; g < columns; g++) if (dw[inverse + g] !== 0) answer += dw[inverse + g] * sw[scratch + g];
  return answer;
}

/** The fitted means of the coefficients at `beta`, by the columns' places, into `mu`. */
function meansOf(dw, d, sw, beta, offsets, offsetAt, mu, muAt) {
  const samples = dw[d + D_SAMPLES];
  const p = dw[d + D_COLUMNS];
  const design = dDesignAt(d, samples);
  const valueEnd = dValuesAt(dw, d);
  const values = valueEnd + samples;
  for (let s = 0, at = values; s < samples; s++) {
    const row = design + s * p;
    let eta = offsets[offsetAt + s];
    for (const to = values + dw[valueEnd + s]; at < to; at++) eta += dw[row + dw[at]] * sw[beta + dw[at]];
    mu[muAt + s] = exp(eta);
  }
}

/**
 * Fisher scoring with Levenberg's damping: each step solves
 * `(XᵀWX + λI)·δ = Xᵀ(y − μ)/(1 + φμ)`, λ cut tenfold after a step that
 * lowers the deviance and raised tenfold (the step retried) after one that
 * does not; the last step is the first whose product with that right side
 * is under the tolerance.
 */
function levenbergFit(y, yAt, libraries, libraryAt, offsets, offsetAt, dispersion, dw, d, sw, scratch, mu, muAt, samples, columns, resumed) {
  const p = columns;
  const design = dDesignAt(d, samples);
  const valueEnd = dValuesAt(dw, d);
  const values = valueEnd + samples;
  const factorEnd = dFactorAt(dw, d);
  const factor = factorEnd + p;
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
    for (let j = 0; j < p; j++) sw[beta + j] = NaN;
    return;
  }
  if (!resumed) {
    // From the one-group fit: the least-squares coefficients of its constant log rate.
    const start = nbOneGroupLogRate(y, yAt, libraries, libraryAt, samples, dispersion, null, 0, 0);
    for (let j = 0; j < p; j++) sw[score + j] = 0;
    clearInformation(dw, factorEnd, p, sw, system);
    for (let s = 0, from = values; s < samples; s++) {
      const row = design + s * p;
      const to = values + dw[valueEnd + s];
      for (let at = from; at < to; at++) sw[score + dw[at]] += dw[row + dw[at]] * start;
      addInformation(dw, row, from, to, 1, sw, system, p);
      from = to;
    }
    solveSymmetric(dw, d, sw, system, score, beta);
  }
  meansOf(dw, d, sw, beta, offsets, offsetAt, mu, muAt);
  let deviance = nbDeviance(y, yAt, mu, muAt, samples, dispersion);
  let lambda = -1;
  for (let iteration = 0; iteration < LEVENBERG_STEPS; iteration++) {
    for (let j = 0; j < p; j++) sw[score + j] = 0;
    clearInformation(dw, factorEnd, p, sw, information);
    for (let s = 0, from = values; s < samples; s++) {
      const m = mu[muAt + s];
      const denominator = 1 + dispersion * m;
      const residual = (y[yAt + s] - m) / denominator;
      const row = design + s * p;
      const to = values + dw[valueEnd + s];
      for (let at = from; at < to; at++) sw[score + dw[at]] += dw[row + dw[at]] * residual;
      addInformation(dw, row, from, to, m / denominator, sw, information, p);
      from = to;
    }
    if (lambda < 0) {
      let diagonal = 0;
      for (let j = 0; j < p; j++) diagonal = Math.max(diagonal, sw[information + j * p + j]);
      lambda = 1e-6 * diagonal;
    }
    let accepted = false;
    let trialDeviance = deviance;
    while (!accepted) {
      for (let j = 0, at = 0; j < p; j++) {
        sw[system + j * p + j] = sw[information + j * p + j] + lambda;
        for (const end = dw[factorEnd + j]; at < end; at++) sw[system + dw[factor + at] * p + j] = sw[information + dw[factor + at] * p + j];
      }
      solveSymmetric(dw, d, sw, system, score, step);
      for (let j = 0; j < p; j++) sw[trial + j] = sw[beta + j] + sw[step + j];
      meansOf(dw, d, sw, trial, offsets, offsetAt, sw, trialMu);
      trialDeviance = nbDeviance(y, yAt, sw, trialMu, samples, dispersion);
      if (trialDeviance <= deviance || !(lambda < 1e300)) accepted = true;
      else lambda *= 10;
    }
    for (let j = 0; j < p; j++) sw[beta + j] = sw[trial + j];
    for (let s = 0; s < samples; s++) mu[muAt + s] = sw[trialMu + s];
    deviance = trialDeviance;
    lambda /= 10;
    let foretold = 0;
    for (let j = 0; j < p; j++) foretold += sw[score + j] * sw[step + j];
    if (foretold < LEVENBERG_TOLERANCE) break;
  }
}

/**
 * The solution of `A·x = b` for a symmetric positive definite `A` (p × p at
 * `a`, its lower triangle overwritten by its LDLᵀ factor), `b` at `b`, `x`
 * into `x`, all by the places of the design's columns.
 */
function solveSymmetric(dw, d, work, a, b, x) {
  const p = dw[d + D_COLUMNS];
  const factorEnd = dFactorAt(dw, d);
  const factor = factorEnd + p;
  for (let k = 0, from = factor; k < p; k++) {
    const to = factor + dw[factorEnd + k];
    eliminate(dw, from, to, work, a, p, k, work[a + k * p + k]);
    from = to;
  }
  for (let i = 0; i < p; i++) work[x + i] = work[b + i];
  for (let j = 0, at = factor; j < p; j++) {
    const known = work[x + j];
    for (const to = factor + dw[factorEnd + j]; at < to; at++) work[x + dw[at]] -= work[a + dw[at] * p + j] * known;
  }
  for (let i = 0; i < p; i++) work[x + i] /= work[a + i * p + i];
  for (let i = p - 1; i >= 0; i--) {
    let sum = work[x + i];
    const to = factor + dw[factorEnd + i];
    for (let at = i === 0 ? factor : factor + dw[factorEnd + i - 1]; at < to; at++) sum -= work[a + dw[at] * p + i] * work[x + dw[at]];
    work[x + i] = sum;
  }
}

// ============================================================================
// The residual degrees of freedom left by fitted zeros
// ============================================================================

/** edgeR's test of a fitted zero: a count and its fitted mean both under it. */
const FITTED_ZERO = 1e-4;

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
  const design = dDesignAt(d, samples);
  const place = dPlaceAt(dw, d);
  let kept = 0;
  for (let s = 0; s < samples; s++) {
    if (y[yAt + s] < FITTED_ZERO && mu[muAt + s] < FITTED_ZERO) continue;
    kept += 1;
  }
  if (kept === samples) return samples - p;
  // The kept rows of the design, column-major (`kept` values a column), its rank by R's `qr` rule (`limma.js`).
  const matrix = designRankMatrixAt(scratch, p);
  let row = 0;
  for (let s = 0; s < samples; s++) {
    if (y[yAt + s] < FITTED_ZERO && mu[muAt + s] < FITTED_ZERO) continue;
    for (let k = 0; k < p; k++) sw[matrix + k * kept + row] = dw[design + s * p + dw[place + k]];
    row += 1;
  }
  const rank = designRank(sw, scratch, kept, p);
  return kept - rank;
}

/** A design's region, without the coefficients it answers, into `sw` at `region`. */
function designCopied(dw, d, sw, region) {
  const samples = dw[d + D_SAMPLES];
  const p = dw[d + D_COLUMNS];
  const before = dInverseAt(0, samples, p);
  const after = dPlaceAt(dw, d) - d;
  for (let i = 0; i < before; i++) sw[region + i] = dw[d + i];
  sw[region + D_ANSWERED] = 0;
  const length = nbDesignLength(samples, p);
  for (let i = before; i < length; i++) sw[region + i] = dw[d + after + i - before];
}

/** The values `nbWithoutFittedZeros` writes: the counts, libraries and offsets it keeps, and their design's region. */
export const nbKeptLength = (samples, columns) => 3 * samples + samples * columns + nbDesignLength(samples, columns);

/** Where the region of the kept samples' design begins in what `nbWithoutFittedZeros` writes at `kept`. */
export const nbKeptDesignAt = (kept, samples) => kept + 3 * samples;

/**
 * One row without the fitted zeros of its fit `mu` (as `nbResidualDfZeros`
 * tells them): the samples left, their counts at `kept`, libraries at
 * `kept + samples` and offsets at `kept + 2·samples`, and the region of
 * their rows of the design in the columns that are independent there
 * (`nbKeptDesignAt`; no coefficient answered).
 *
 * @param {ArrayLike<number>} y - At `yAt`
 * @param {number} yAt
 * @param {ArrayLike<number>} mu - At `muAt`
 * @param {number} muAt
 * @param {ArrayLike<number>} libraries - At `libraryAt`
 * @param {number} libraryAt
 * @param {ArrayLike<number>} offsets - At `offsetAt`
 * @param {number} offsetAt
 * @param {Float64Array} dw - Holds the design's region at `d`
 * @param {number} d
 * @param {Float64Array} sw - Holds the scratch at `scratch` and what is written at `kept` (`nbKeptLength` values)
 * @param {number} scratch
 * @param {number} kept
 * @returns {number} The residual degrees of freedom left (0: the kept samples say nothing of a dispersion)
 */
export function nbWithoutFittedZeros(y, yAt, mu, muAt, libraries, libraryAt, offsets, offsetAt, dw, d, sw, scratch, kept) {
  const samples = dw[d + D_SAMPLES];
  const p = dw[d + D_COLUMNS];
  const design = dDesignAt(d, samples);
  const place = dPlaceAt(dw, d);
  let left = 0;
  for (let s = 0; s < samples; s++) if (!(y[yAt + s] < FITTED_ZERO && mu[muAt + s] < FITTED_ZERO)) left += 1;
  const region = nbKeptDesignAt(kept, samples);
  if (left === samples) {
    if (samples === p) return 0;
    for (let s = 0; s < samples; s++) {
      sw[kept + s] = y[yAt + s];
      sw[kept + samples + s] = libraries[libraryAt + s];
      sw[kept + 2 * samples + s] = offsets[offsetAt + s];
    }
    designCopied(dw, d, sw, region);
    return samples - p;
  }
  const matrix = designRankMatrixAt(scratch, p);
  let row = 0;
  for (let s = 0; s < samples; s++) {
    if (y[yAt + s] < FITTED_ZERO && mu[muAt + s] < FITTED_ZERO) continue;
    for (let k = 0; k < p; k++) sw[matrix + k * left + row] = dw[design + s * p + dw[place + k]];
    sw[kept + row] = y[yAt + s];
    sw[kept + samples + row] = libraries[libraryAt + s];
    sw[kept + 2 * samples + row] = offsets[offsetAt + s];
    row += 1;
  }
  const rank = designRank(sw, scratch, left, p);
  if (rank === left) return 0;
  const rows = region + nbDesignLength(samples, p);
  row = 0;
  for (let s = 0; s < samples; s++) {
    if (y[yAt + s] < FITTED_ZERO && mu[muAt + s] < FITTED_ZERO) continue;
    for (let k = 0; k < rank; k++) sw[rows + row * rank + k] = dw[design + s * p + dw[place + sw[designRankColumnsAt(scratch) + k]]];
    row += 1;
  }
  nbDesignInto(sw, rows, left, rank, 0, sw, region, sw, scratch);
  return left - rank;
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
  const size = 1 / dispersion;
  let likelihood = -logFactorials;
  // After the fit's coefficients, which the row's next fit may start from.
  const a = scratch + p;
  const diagonals = a + p * p;
  const design = dDesignAt(d, samples);
  const valueEnd = dValuesAt(dw, d);
  const values = valueEnd + samples;
  const factorEnd = dFactorAt(dw, d);
  const whole = dw[factorEnd + p - 1] === (p * (p - 1)) / 2;
  clearInformation(dw, factorEnd, p, sw, a);
  for (let s = 0; s < samples; s++) {
    const count = y[yAt + s];
    const m = mu[muAt + s];
    if (m > 0) {
      const ratio = count < tableCount && Number.isInteger(count) ? table[tableAt + count] : gammaLnRatio(size, count);
      likelihood += ratio + count * log(m / (m + size)) - size * log1p(m / size);
      const weight = m / (1 + dispersion * m);
      const row = design + s * p;
      // A few columns: their products take less than going by a list.
      if (whole) {
        for (let j = 0; j < p; j++) {
          const weighted = dw[row + j] * weight;
          for (let k = 0; k <= j; k++) sw[a + j * p + k] += weighted * dw[row + k];
        }
      } else addInformation(dw, row, s === 0 ? values : values + dw[valueEnd + s - 1], values + dw[valueEnd + s], weight, sw, a, p);
    } else if (count > 0) likelihood = -Infinity;
  }
  // LDLᵀ of the lower triangle: half the sum of the pivots' logarithms.
  for (let k = 0; k < p; k++) sw[diagonals + k] = sw[a + k * p + k];
  let logDeterminant = 0;
  for (let k = 0, from = factorEnd + p; k < p; k++) {
    let pivot = sw[a + k * p + k];
    if (!(pivot >= COX_REID_LEAST_PIVOT) || pivot <= COX_REID_SINGULAR * sw[diagonals + k]) pivot = COX_REID_LEAST_PIVOT;
    logDeterminant += log(pivot);
    const to = factorEnd + p + dw[factorEnd + k];
    eliminate(dw, from, to, sw, a, p, k, pivot);
    from = to;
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

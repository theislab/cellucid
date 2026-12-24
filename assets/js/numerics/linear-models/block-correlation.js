/**
 * @fileoverview The correlation the samples of one block (a donor) share, one
 * for every gene, as limma's `duplicateCorrelation` estimates it (Smyth,
 * Michaud & Scott 2005, Bioinformatics 21:2067): what `lmFit` takes to
 * compare within donors and between them at once, where only some donors are
 * in every group.
 *
 * Each gene is a mixed model, `y = Xβ + Zu + e`, with a variance of the
 * blocks (`u`) and one of the samples (`e`), fit by restricted maximum
 * likelihood. Its residuals along the eigenvectors of `ZZᵀ` beside the design
 * are independent, their squares each a variance `σ²e + d·σ²u` times a χ² on
 * one degree of freedom (`d` the eigenvalue): a gamma model with an identity
 * link in two coefficients, which `statmod`'s `glmgam.fit` solves for limma
 * by Fisher scoring with Levenberg's damping. The same steps are taken here,
 * from the same start to the same stop (`scoreVariances`), so a gene's
 * correlation is limma's, also where the likelihood has two maxima. Squares
 * of one eigenvalue are taken together: they enter by their sum alone, but
 * for the start of a gene whose least squares gives no positive variances,
 * where limma's depends on the eigenvectors its solver picks among equals.
 *
 * A gene's correlation is `σ²u / (σ²u + σ²e)`, kept within `1/(1 − n) +
 * 0.01` (`n` the samples of the largest block) and 0.99; the one for all is
 * the mean of their `atanh`, 15 % trimmed at each end, back on the scale of
 * a correlation. A gene has none with fewer than three samples more than the
 * design has columns, or fewer than two that repeat a block.
 *
 * Run once a fit, on a page's worker: it makes its own arrays.
 *
 * @module numerics/linear-models/block-correlation
 */

import { expm1, log } from '../det-math.js';
import { symmetricEigen, symmetricEigenValuesAt, symmetricEigenWorkLength } from '../linalg/sym-eigen.js';
import { sortInPlace } from '../order-stats.js';
import { KernelRefusal } from '../refusal.js';
import { designEffects, designRank, designRankLength, designRankMatrixAt, LIMMA_REFUSALS, rMean } from './limma.js';

/** The share of the genes left out of the mean at each end. */
const TRIM = 0.15;
/** How near ±1, and how near the least a block's size allows, a gene's correlation comes. */
const MARGIN = 0.01;

/** Scoring: the step it stops at (the product of a step and the score it was solved from) and the steps taken at most. */
const SCORING_TOLERANCE = 1e-6;
const SCORING_STEPS = 21;
/** A variance weighs as if no smaller than this share of the largest, squared, and a start's response than this share of its largest. */
const LEAST_SQUARED_SHARE = 1e-3;
const LEAST_START_SHARE = 1e-3;
/** Damping over the largest information: no step of any length lowers the deviance. */
const DAMPING_MOST = 1e15;

/** Eigenvalues nearer than this are one: they are the block sizes' and the design's, which are of the size of 1. */
const SAME_EIGENVALUE = 1e-8;

/**
 * The correlation of one block's samples over every gene.
 *
 * @param {ArrayLike<number>} values - genes × samples, gene-major; NaN: not observed
 * @param {number} genes
 * @param {number} samples
 * @param {ArrayLike<number>} design - samples × columns, row-major
 * @param {number} columns
 * @param {ArrayLike<number>} blocks - Each sample's block, 0 and up
 * @returns {number}
 * @throws {KernelRefusal} `LIMMA_REFUSALS.noCorrelation`: no gene has one
 */
export function blockCorrelation(values, genes, samples, design, columns, blocks) {
  const largest = Math.max(...blockSizes(Array.from({ length: samples }, (_, sample) => sample), blocks));
  const least = 1 / (1 - largest) + MARGIN;
  const found = new Float64Array(genes);
  let count = 0;
  /** @type {number[]|null} The samples `space` is of. */
  let spaceOf = null;
  /** @type {ResidualSpace|null} */
  let space = null;
  for (let gene = 0; gene < genes; gene++) {
    const observed = [];
    for (let sample = 0; sample < samples; sample++) if (Number.isFinite(values[gene * samples + sample])) observed.push(sample);
    // The genes observed on the same samples share a space, kept from one to the next.
    if (spaceOf === null || spaceOf.length !== observed.length || spaceOf.some((sample, at) => sample !== observed[at])) {
      spaceOf = observed;
      space = residualSpace(observed, design, columns, blocks);
    }
    if (space === null) continue;
    const correlation = correlationOf(space, values, gene * samples);
    if (Number.isNaN(correlation)) continue;
    const kept = Math.min(Math.max(correlation, least), 1 - MARGIN);
    found[count++] = log((1 + kept) / (1 - kept)) / 2;
  }
  if (count === 0) throw new KernelRefusal(LIMMA_REFUSALS.noCorrelation);
  sortInPlace(found, 0, count);
  const trimmed = Math.floor(count * TRIM);
  const twice = expm1(2 * rMean(found, trimmed, count - 2 * trimmed));
  return twice / (twice + 2);
}

/** The samples of each block among `observed`. */
function blockSizes(observed, blocks) {
  const sizes = new Map();
  for (const sample of observed) sizes.set(blocks[sample], (sizes.get(blocks[sample]) ?? 0) + 1);
  return [...sizes.values()];
}

/**
 * What some samples say of the two variances once the design is taken out:
 * the eigenvectors of `ZZᵀ` beside it, grouped by eigenvalue.
 *
 * @typedef {Object} ResidualSpace
 * @property {number[]} observed - The samples
 * @property {number[]} values - The eigenvalues, falling
 * @property {number[]} counts - The vectors of each, in the vectors' order
 * @property {Float64Array} qr - The design's factorization (`designRank`)
 * @property {number} rank
 * @property {Float64Array} vectors - A vector a row
 * @property {Float64Array} effects - A gene's, a value a sample
 * @property {Float64Array} squares - A gene's mean square along the vectors of each eigenvalue
 */

/**
 * The space of the samples `observed`; null where a gene observed on them
 * has no correlation.
 *
 * @returns {ResidualSpace|null}
 */
function residualSpace(observed, design, columns, blocks) {
  const n = observed.length;
  const sizes = blockSizes(observed, blocks);
  if (n <= columns + 2 || sizes.length < 2 || sizes.length > n - 2) return null;
  const qr = new Float64Array(designRankLength(n, columns));
  const matrix = designRankMatrixAt(0, columns);
  observed.forEach((sample, row) => {
    for (let column = 0; column < columns; column++) qr[matrix + column * n + row] = design[sample * columns + column];
  });
  const rank = designRank(qr, 0, n, columns);
  // QᵀZZᵀQ: Qᵀ on the columns of ZZᵀ, then on those of what it gives, which is symmetric too.
  const shared = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) shared[i * n + j] = blocks[observed[i]] === blocks[observed[j]] ? 1 : 0;
  for (let i = 0; i < n; i++) designEffects(qr, 0, shared, i * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) [shared[i * n + j], shared[j * n + i]] = [shared[j * n + i], shared[i * n + j]];
  for (let i = 0; i < n; i++) designEffects(qr, 0, shared, i * n);
  const m = n - rank;
  const vectors = new Float64Array(symmetricEigenWorkLength(m));
  for (let i = 0; i < m; i++) for (let j = 0; j < m; j++) vectors[i * m + j] = shared[(rank + i) * n + rank + j];
  symmetricEigen(vectors, m, vectors);
  const values = [];
  const counts = [];
  for (let k = 0; k < m; k++) {
    const value = Math.max(vectors[symmetricEigenValuesAt(m) + k], 0);
    if (values.length > 0 && values[values.length - 1] - value < SAME_EIGENVALUE) counts[counts.length - 1] += 1;
    else {
      values.push(value);
      counts.push(1);
    }
  }
  // One eigenvalue tells the two variances' sum alone.
  return values.length < 2 ? null : { observed, values, counts, qr, rank, vectors, effects: new Float64Array(n), squares: new Float64Array(values.length) };
}

/**
 * A gene's correlation, its values from `from`; NaN where the design leaves nothing of them.
 *
 * @param {ResidualSpace} space
 * @param {ArrayLike<number>} values
 * @param {number} from
 */
function correlationOf({ observed, values: eigenvalues, counts, qr, rank, vectors, effects, squares }, values, from) {
  observed.forEach((sample, at) => { effects[at] = values[from + sample]; });
  designEffects(qr, 0, effects, 0);
  const m = observed.length - rank;
  let vector = 0;
  let total = 0;
  counts.forEach((count, k) => {
    let sum = 0;
    for (const end = vector + count; vector < end; vector++) {
      let along = 0;
      for (let i = 0; i < m; i++) along += vectors[vector * m + i] * effects[rank + i];
      sum += along * along;
    }
    squares[k] = sum / count;
    total += sum;
  });
  if (!(total > 0)) return NaN;
  const [ofSamples, ofBlocks] = scoreVariances(eigenvalues, counts, squares, total / m);
  return ofBlocks / (ofSamples + ofBlocks);
}

/**
 * The coefficients of `w`-weighted least squares of `y` on 1 and `d`.
 * @returns {[number, number]}
 */
function weightedLine(d, y, w) {
  let [s0, s1, s2, t0, t1] = [0, 0, 0, 0, 0];
  for (let k = 0; k < d.length; k++) {
    const weight = w(k);
    s0 += weight;
    s1 += weight * d[k];
    s2 += weight * d[k] * d[k];
    t0 += weight * y[k];
    t1 += weight * d[k] * y[k];
  }
  return solveTwo(s0, s1, s2, t0, t1);
}

/**
 * The solution of `[[a, b], [b, c]]·x = [p, q]`.
 * @returns {[number, number]}
 */
function solveTwo(a, b, c, p, q) {
  const determinant = a * c - b * b;
  return [(c * p - b * q) / determinant, (a * q - b * p) / determinant];
}

/**
 * The variances `[σ²e, σ²u]` of squares of mean `y[k]` over `counts[k]`
 * vectors of eigenvalue `d[k]`, by scoring the gamma likelihood as
 * `glmgam.fit` does.
 *
 * It starts from least squares; where that gives a square a mean not above 0,
 * from least squares weighted by the squares' own size, and where that does
 * too, from their mean and no variance of the blocks. A step solves the
 * information, its diagonal damped, for the score; damping starts at half the
 * information's mean diagonal, doubles while a step would raise the deviance,
 * and is a tenth after a step taken at once.
 */
function scoreVariances(d, counts, y, mean) {
  const smallest = ([a, b]) => Math.min(...d.map(value => a + b * value));
  let at = weightedLine(d, y, k => counts[k]);
  if (!(smallest(at) > 0)) {
    const floor = Math.max(...y) * LEAST_START_SHARE;
    at = weightedLine(d, y, k => counts[k] / Math.max(y[k], floor) ** 2);
    if (!(smallest(at) > 0)) at = [mean, 0];
  }
  /** The deviance, less what the squares alone say. */
  const devianceAt = ([a, b]) => {
    let sum = 0;
    for (let k = 0; k < d.length; k++) {
      const fitted = a + b * d[k];
      if (!(fitted > 0)) return Infinity;
      sum += counts[k] * (y[k] / fitted + log(fitted));
    }
    return sum;
  };
  let deviance = devianceAt(at);
  let damping = null;
  for (let step = 0; step < SCORING_STEPS; step++) {
    const fitted = d.map(value => at[0] + at[1] * value);
    const floor = Math.max(...fitted) ** 2 * LEAST_SQUARED_SHARE;
    let [i0, i1, i2, s0, s1] = [0, 0, 0, 0, 0];
    for (let k = 0; k < d.length; k++) {
      const weight = counts[k] / Math.max(fitted[k] ** 2, floor);
      i0 += weight;
      i1 += weight * d[k];
      i2 += weight * d[k] * d[k];
      s0 += weight * (y[k] - fitted[k]);
      s1 += weight * d[k] * (y[k] - fitted[k]);
    }
    damping ??= (i0 + i2) / 4;
    let atOnce = true;
    let move = null;
    while (move === null) {
      const change = solveTwo(i0 + damping, i1, i2 + damping, s0, s1);
      /** @type {[number, number]} */
      const to = [at[0] + change[0], at[1] + change[1]];
      const there = devianceAt(to);
      if (there <= deviance) {
        move = change;
        at = to;
        deviance = there;
      } else {
        atOnce = false;
        damping *= 2;
        if (!(damping <= DAMPING_MOST * Math.max(i0, i2))) return at;
      }
    }
    if (move[0] * s0 + move[1] * s1 < SCORING_TOLERANCE) return at;
    if (atOnce) damping /= 10;
  }
  return at;
}

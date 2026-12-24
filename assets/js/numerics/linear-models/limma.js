/**
 * @fileoverview limma's linear models with empirical-Bayes moderated
 * variances (Smyth 2004, Stat Appl Genet Mol Biol 3:3; Law et al. 2014,
 * Genome Biol 15:R29), in one flat work the caller hands, so a kernel's unit
 * fits as often as it runs and makes nothing (`engine/README.md`, rule 9).
 *
 * - `lmFit`: limma's `lmFit` (`lm.series`) of the design's last columns, the
 *   ones tested (one: two groups, or a number; several: groups against the
 *   first of them, `design.js`): each gene's
 *   least-squares fit on its observed samples (a NaN value is a missing one,
 *   as limma leaves out an NA), by Householder QR with R's `lm.fit` rank rule
 *   (a column whose remaining norm is under 1e-7 of its own is aliased and
 *   moved last, LINPACK `dqrdc2`); `Amean` is each gene's mean over its
 *   observed samples. Genes observed on every sample share one
 *   factorization; a gene with a missing sample is solved on its own rows in
 *   a second slot, kept while the next gene misses the same samples (the same
 *   Householder steps on the same rows: the same bits as a factorization
 *   made for it alone). With `blocks` and the `correlation` their samples
 *   share (`block-correlation.js`) it is limma's `lmFit(block, correlation)`
 *   (`gls.series`): generalized least squares, the values and the design
 *   first made independent (`decorrelate`), `Amean` still of the values.
 * - `eBayes`: limma's `eBayes(fit, trend = TRUE)` with `fitFDist`:
 *   `squeezeVar` estimates the prior degrees of freedom d0 and the prior
 *   variance s0² from every gene's residual variance, s0² a natural cubic
 *   spline of `Amean` (limma-trend, the limma user's guide's pipeline for log-CPM:
 *   `splines::ns(Amean, df = 1 + (n >= 3) + (n >= 6) + (n >= 30), intercept =
 *   TRUE)`, its interior knots at quantiles of `Amean`, shoved inside as `ns`
 *   shoves a knot on a boundary); each gene's posterior variance
 *   `(d·s² + d0·s0²) / (d + d0)`, its moderated t `coefficient /
 *   stdev.unscaled / sqrt(s2.post)` on `min(d + d0, Σd)` degrees of freedom,
 *   and the two-sided p of R's `pt`. With a smallest change τ it is limma's
 *   `treat(lfc = τ)` (McCarthy & Smyth 2009, Bioinformatics 25:765): the p
 *   that the coefficient lies outside ±τ, `P(T > (|β| − τ)/se) + P(T > (|β|
 *   + τ)/se)`, and a t of the coefficient beyond τ (0 within). Several columns:
 *   limma's moderated F, the squares they explain beside the others over
 *   their number and the posterior variance, on that number and `d + d0`
 *   degrees of freedom.
 *
 * `fitFDist` is the estimator limma's `eBayes` itself takes whenever every
 * gene has the same residual degrees of freedom — the usual case, every
 * sample measured for every gene. When some genes have fewer (a sample with
 * too few measured cells of a gene, a modality that did not measure it),
 * limma ≥ 3.61 by default takes `fitFDistUnequalDF1`, whose trend is a
 * weighted `loessFit` (limma's C lowess); that is not replicated here, so
 * such fits keep `fitFDist` too (limma's estimator up to 3.60, which takes
 * unequal degrees of freedom as they are), as the reference script asks
 * `eBayes` to (`scripts/generate-pseudobulk-limma-reference.R`).
 *
 * limma's edge cases, as limma handles them: a gene with no residual
 * degrees of freedom has its variance taken as 0 and left out of the prior,
 * and is then moderated to s0² alone (d + d0 = d0 degrees of freedom); a
 * gene whose residual variance is 0 is kept, `fitFDist` lifting it to 1e-5
 * of the median; when the variances spread no more than chance (d0
 * infinite) every gene's variance is s0²; with fewer than three genes there
 * is no moderation. A coefficient that is not estimable (its column aliased
 * among the gene's observed samples) has no t; of several, an F tests those
 * that are, on the gene's own samples, where limma's takes the design's
 * correlations of every sample for each gene.
 *
 * **The work** (`limmaWorkLength(genes, samples, columns)` values): its
 * first `genes` values are where a median is selected and a covariate
 * sorted (`order-stats.js` reads from index 0), then the fit's three numbers
 * (`limmaValueAt`), then one row of `genes` values for each per-gene answer
 * (`limmaRowAt`), then the scratch `lmFit` and `eBayes` take in turn. A work
 * for more genes, samples or columns serves fewer.
 *
 * Every number is pinned to edgeR 4.10.7 / limma 3.68.5 (R 4.5.3) at 1e-6
 * in `tests/analysis-pseudobulk-limma.test.mjs`.
 *
 * @module numerics/linear-models/limma
 */

import { medianInPlace, quantileLinear, sortInPlace } from '../order-stats.js';
import { exp, log } from '../det-math.js';
import { KernelRefusal } from '../refusal.js';
import { fTail, logmdigamma, tTwoSidedP, trigamma, trigammaInverse } from '../special.js';

/**
 * What a fit refuses of the data it is handed, each a `KernelRefusal` code
 * its caller words (`refusal.js`): no row has residual degrees of freedom
 * (`no-residual-df`), none a finite residual standard deviation
 * (`no-finite-sigma`), none a variance to estimate the prior from
 * (`no-prior-variance`), the prior's degrees of freedom are not a number
 * (`prior-df-unknown`), every interior knot of the trend lies on one
 * boundary (`trend-knots-at-boundary`, its `side` `left` or `right`: more
 * than two thirds of the rows share the lowest or the highest mean), no row
 * tells how alike the samples of one block are (`no-correlation`).
 */
export const LIMMA_REFUSALS = Object.freeze({
  noResidualDf: 'limma-no-residual-df',
  noFiniteSigma: 'limma-no-finite-sigma',
  noPriorVariance: 'limma-no-prior-variance',
  priorDfUnknown: 'limma-prior-df-unknown',
  trendKnotsAtBoundary: 'limma-trend-knots-at-boundary',
  noCorrelation: 'limma-no-correlation'
});

// ============================================================================
// The work's layout
// ============================================================================

/** The fit's numbers, at `limmaValueAt(value, genes)`. */
export const LIMMA_VALUE = Object.freeze({
  /** The prior degrees of freedom d0 (Infinity: the variances spread no more than chance). */
  dfPrior: 0,
  /** The residual degrees of freedom summed over the genes. */
  dfPooled: 1,
  /** The degrees of freedom of the prior's trend in `Amean` (2 and more: a spline; 1: flat; 0: no moderation). */
  splineDf: 2
});
const VALUES = 3;

/**
 * The per-gene answers, each a row of `genes` values at `limmaRowAt(row,
 * genes)`. One column tested: its `coefficient`, `stdevUnscaled` and `t`;
 * several: their `F`, with the squares they explain (`testedSquares`) and how
 * many of them the gene's samples tell apart (`dfTested`).
 */
export const LIMMA_ROW = Object.freeze({
  coefficient: 0,
  stdevUnscaled: 1,
  sigma: 2,
  dfResidual: 3,
  Amean: 4,
  t: 5,
  pValue: 6,
  dfTotal: 7,
  s2Post: 8,
  s2Prior: 9,
  testedSquares: 10,
  dfTested: 11,
  F: 12,
  /** The prior degrees of freedom each gene's variance is moderated by: d0, or less for one that spreads beyond the others (`limma-robust.js`). */
  dfPriorOwn: 13
});
const ROWS = 14;

/** Where the fit's number `value` (`LIMMA_VALUE`) lies in a work for `genes` genes. */
export const limmaValueAt = (value, genes) => genes + value;

/** Where the per-gene row `row` (`LIMMA_ROW`) begins in a work for `genes` genes. */
export const limmaRowAt = (row, genes) => genes + VALUES + row * genes;

/** Where the scratch begins: past the front, the values and the rows. */
const scratchAt = genes => genes + VALUES + ROWS * genes;

/** The most columns of the prior's trend (`fitFDist`): an intercept and three more. */
const SPLINE_DF_MOST = 4;

// ============================================================================
// Least squares by Householder QR (R's lm.fit), in a slot of the work
// ============================================================================

/** R's `lm.fit` tolerance: a column whose remaining norm is under this share of its own is aliased. */
const QR_TOLERANCE = 1e-7;

/*
 * A QR slot of `n` rows and `p` columns, at `q`: its header (rows, columns,
 * rank, how many of the tested columns are independent, the last one's
 * unscaled standard deviation), the pivot (the original column at each
 * position), each original column's norm, the reflections' betas, R (p × p,
 * row-major), R⁻¹ of its leading rank × rank triangle, the columns
 * (column-major, original column j at j·n, reduced in place) and the
 * reflectors (the one of step k at k·n, read from row k).
 */
const QR_ROWS = 0;
const QR_COLUMNS = 1;
const QR_RANK = 2;
const QR_TESTED = 3;
const QR_STDEV = 4;
const QR_HEADER = 5;
const qrPivotAt = q => q + QR_HEADER;
const qrNormAt = (q, p) => q + QR_HEADER + p;
const qrBetaAt = (q, p) => q + QR_HEADER + 2 * p;
const qrRAt = (q, p) => q + QR_HEADER + 3 * p;
const qrInverseAt = (q, p) => q + QR_HEADER + 3 * p + p * p;
const qrMatrixAt = (q, p) => q + QR_HEADER + 3 * p + 2 * p * p;
const qrReflectorsAt = (q, n, p) => q + QR_HEADER + 3 * p + 2 * p * p + n * p;
const qrLength = (n, p) => QR_HEADER + 3 * p + 2 * p * p + 2 * n * p;

/**
 * The QR factorization of the n × p matrix laid column-major at
 * `qrMatrixAt(q, p)`, R's `dqrdc2` rule: columns in order, an aliased one
 * moved last (its position, not its values: the pivot says where each
 * original column lies).
 */
function householderQr(work, q, n, p) {
  const pivot = qrPivotAt(q);
  const norms = qrNormAt(q, p);
  const betas = qrBetaAt(q, p);
  const matrix = qrMatrixAt(q, p);
  const reflectors = qrReflectorsAt(q, n, p);
  work[q + QR_ROWS] = n;
  work[q + QR_COLUMNS] = p;
  for (let j = 0; j < p; j++) {
    work[pivot + j] = j;
    let squares = 0;
    for (let i = 0; i < n; i++) squares += work[matrix + j * n + i] * work[matrix + j * n + i];
    work[norms + j] = Math.sqrt(squares) || 1;
  }
  let k = 0;
  let last = p;
  while (k < Math.min(n, last)) {
    // The column's norm below the rows already reflected.
    const column = matrix + work[pivot + k] * n;
    let norm = 0;
    for (let i = k; i < n; i++) norm += work[column + i] * work[column + i];
    norm = Math.sqrt(norm);
    if (norm < work[norms + work[pivot + k]] * QR_TOLERANCE) {
      // Aliased: moved to the end, the others shifted left.
      const aliased = work[pivot + k];
      for (let j = k; j < p - 1; j++) work[pivot + j] = work[pivot + j + 1];
      work[pivot + p - 1] = aliased;
      last -= 1;
      continue;
    }
    if (k === n - 1) {
      // The last row: nothing below the diagonal to reflect.
      work[betas + k] = 0;
      k += 1;
      continue;
    }
    const alpha = work[column + k] >= 0 ? -norm : norm;
    const reflector = reflectors + k * n;
    for (let i = k; i < n; i++) work[reflector + i] = work[column + i];
    work[reflector + k] -= alpha;
    let vv = 0;
    for (let i = k; i < n; i++) vv += work[reflector + i] * work[reflector + i];
    const b = vv === 0 ? 0 : 2 / vv;
    for (let j = k; j < p; j++) {
      const target = matrix + work[pivot + j] * n;
      let dot = 0;
      for (let i = k; i < n; i++) dot += work[reflector + i] * work[target + i];
      const scale = b * dot;
      for (let i = k; i < n; i++) work[target + i] -= scale * work[reflector + i];
    }
    work[betas + k] = b;
    k += 1;
  }
  work[q + QR_RANK] = k;
  const r = qrRAt(q, p);
  for (let i = 0; i < p * p; i++) work[r + i] = 0;
  for (let j = 0; j < p; j++) {
    const column = matrix + work[pivot + j] * n;
    for (let i = 0; i <= Math.min(j, n - 1); i++) work[r + i * p + j] = work[column + i];
  }
}

/**
 * The values a design's rank is found in (`designRank`) for `n` rows and
 * `p` columns: a QR slot.
 */
export const designRankLength = qrLength;

/**
 * Where `designRank` reads the n × p matrix of a slot at `q`: column-major,
 * column j's rows at j·n. The caller writes it there.
 */
export const designRankMatrixAt = qrMatrixAt;

/**
 * The rank of the n × p matrix written at `designRankMatrixAt(q, p)`, by R's
 * `qr` rule (LINPACK `dqrdc2`, `QR_TOLERANCE`): the one rule a design's rank
 * is told by wherever it is, in limma's fit, in edgeR's residual degrees of
 * freedom and in a design checked before a run. The matrix is reduced in
 * place.
 *
 * @param {Float64Array} work - `designRankLength(n, p)` values from `q`
 * @param {number} q
 * @param {number} n
 * @param {number} p
 * @returns {number}
 */
export function designRank(work, q, n, p) {
  householderQr(work, q, n, p);
  return work[q + QR_RANK];
}

/**
 * Where `designRank` leaves, once it answered the rank of the matrix at `q`,
 * which of its columns are independent: `rank` columns from here, in their
 * order, each one no combination of those before it.
 */
export const designRankColumnsAt = qrPivotAt;

/**
 * Qᵀy in place, y the slot's row count of values at `at`: the "effects" of
 * R's `lm.fit`, the first `rank` of them along the design, the rest beside
 * it. The slot at `q` of the work is one `designRank` answered.
 */
export function designEffects(work, q, y, at) {
  const n = work[q + QR_ROWS];
  const p = work[q + QR_COLUMNS];
  const rank = work[q + QR_RANK];
  const betas = qrBetaAt(q, p);
  const reflectors = qrReflectorsAt(q, n, p);
  for (let k = 0; k < rank; k++) {
    const beta = work[betas + k];
    if (beta === 0) continue;
    const reflector = reflectors + k * n;
    let dot = 0;
    for (let i = k; i < n; i++) dot += work[reflector + i] * y[at + i];
    const scale = beta * dot;
    for (let i = k; i < n; i++) y[at + i] -= scale * work[reflector + i];
  }
}

/** R⁻¹ of the leading rank × rank triangle, row-major, at `qrInverseAt` (below the diagonal 0). */
function inverseUpperTriangle(work, q) {
  const p = work[q + QR_COLUMNS];
  const rank = work[q + QR_RANK];
  const r = qrRAt(q, p);
  const inverse = qrInverseAt(q, p);
  for (let i = 0; i < rank * rank; i++) work[inverse + i] = 0;
  for (let j = 0; j < rank; j++) {
    work[inverse + j * rank + j] = 1 / work[r + j * p + j];
    for (let i = j - 1; i >= 0; i--) {
      let s = 0;
      for (let k = i + 1; k <= j; k++) s += work[r + i * p + k] * work[inverse + k * rank + j];
      work[inverse + i * rank + j] = -s / work[r + i * p + i];
    }
  }
}

/**
 * What a design tells of its last `tested` columns: how many of them are no
 * combination of the others (the pivot keeps the independent columns in their
 * order, so these are the last places of the rank), and the unscaled standard
 * deviation of the last place's coefficient (√ of its diagonal entry of
 * (XᵀX)⁻¹, limma's `stdev.unscaled`).
 */
function solveTested(work, q, tested) {
  const p = work[q + QR_COLUMNS];
  const rank = work[q + QR_RANK];
  let independent = 0;
  while (independent < rank && work[qrPivotAt(q) + rank - 1 - independent] >= p - tested) independent++;
  work[q + QR_TESTED] = independent;
  if (independent === 0) {
    work[q + QR_STDEV] = NaN;
    return;
  }
  inverseUpperTriangle(work, q);
  const row = qrInverseAt(q, p) + (rank - 1) * rank;
  let squares = 0;
  for (let k = 0; k < rank; k++) squares += work[row + k] * work[row + k];
  work[q + QR_STDEV] = Math.sqrt(squares);
}

/**
 * A row of values of samples whose blocks share a correlation made one of
 * independent ones, of the same variance: `V^(-1/2)` times it, `V` 1 on its
 * diagonal and `correlation` between two samples of a block. A block's mean
 * varies by `1 + (n − 1)·ρ` over n, what is left of its values by `1 − ρ`.
 *
 * @param {Float64Array} work
 * @param {number} at - The row's `n` values, replaced
 * @param {number} rowsAt - Their samples
 * @param {number} n
 * @param {{blocks: ArrayLike<number>, correlation: number}} shared
 * @param {number} scratch - Two values a block
 */
function decorrelate(work, at, rowsAt, n, { blocks, correlation }, scratch) {
  for (let i = 0; i < n; i++) work.fill(0, scratch + 2 * blocks[work[rowsAt + i]], scratch + 2 * blocks[work[rowsAt + i]] + 2);
  for (let i = 0; i < n; i++) {
    const block = scratch + 2 * blocks[work[rowsAt + i]];
    work[block] += work[at + i];
    work[block + 1] += 1;
  }
  const within = 1 / Math.sqrt(1 - correlation);
  for (let i = 0; i < n; i++) {
    const block = scratch + 2 * blocks[work[rowsAt + i]];
    const size = work[block + 1];
    const mean = work[block] / size;
    work[at + i] = (work[at + i] - mean) * within + mean / Math.sqrt(1 + (size - 1) * correlation);
  }
}

/** The design's rows `rows` (the work's `n` values at `rowsAt`), column-major into the slot, factorized and solved. */
function factorizeDesign(work, q, design, columns, tested, rowsAt, n, shared, scratch) {
  const matrix = qrMatrixAt(q, columns);
  for (let j = 0; j < columns; j++) {
    for (let i = 0; i < n; i++) work[matrix + j * n + i] = design[work[rowsAt + i] * columns + j];
    if (shared !== null) decorrelate(work, matrix + j * n, rowsAt, n, shared, scratch);
  }
  householderQr(work, q, n, columns);
  solveTested(work, q, tested);
}

// ============================================================================
// lmFit
// ============================================================================

/*
 * lmFit's scratch, from `scratchAt(genes)`: the gene's observed samples
 * (`samples`), its effects (`samples`), the slot of the genes observed on
 * every sample, the slot of the last gene missing some, the samples that
 * slot was made on (their count, then the samples), and the scratch of
 * `decorrelate`.
 */
const lmFitLength = (samples, columns) => 2 * samples + 2 * qrLength(samples, columns) + 1 + samples + 2 * samples;

/**
 * limma's `lmFit` of the design's last columns over every gene (`lm.series`),
 * into the work's rows `coefficient`, `stdevUnscaled`, `sigma`, `dfResidual`,
 * `Amean`, `testedSquares` and `dfTested` (`LIMMA_ROW`): a gene observed on no
 * sample keeps NaN and 0 df.
 *
 * @param {ArrayLike<number>} values - genes × samples, gene-major; NaN: not observed
 * @param {number} genes
 * @param {number} samples
 * @param {ArrayLike<number>} design - samples × columns, row-major
 * @param {number} columns
 * @param {number} tested - How many of its last columns are tested
 * @param {Float64Array} work - `limmaWorkLength(genes, samples, columns)` values at least
 * @param {Object} [how]
 * @param {Float64Array|null} [how.coefficients] - Of several columns: receives genes × tested, each one's coefficient (NaN:
 *   not told apart on the gene's samples)
 * @param {{blocks: ArrayLike<number>, correlation: number}|null} [how.shared] - Each sample's block (0 and up, under
 *   `samples`) and the correlation of the samples of one; null: every sample by itself
 */
export function lmFit(values, genes, samples, design, columns, tested, work, { coefficients = null, shared = null } = {}) {
  if (values.length < genes * samples) throw Object.assign(new RangeError('lmFit values are genes × samples'), { code: 'lmfit-values' });
  if (design.length < samples * columns) throw Object.assign(new RangeError('lmFit design is samples × columns'), { code: 'lmfit-design' });
  if (!Number.isInteger(tested) || tested < 1 || tested > columns) throw Object.assign(new RangeError('lmFit tests one or more of the design\'s last columns'), { code: 'lmfit-tested' });
  if (tested > 1 && !(coefficients?.length >= genes * tested)) throw Object.assign(new RangeError('lmFit coefficients are genes × tested'), { code: 'lmfit-coefficients' });
  if (work.length < limmaWorkLength(genes, samples, columns)) throw Object.assign(new RangeError('The limma work is too short for its genes, samples and columns'), { code: 'limma-work-length' });
  const coefficientRow = limmaRowAt(LIMMA_ROW.coefficient, genes);
  const stdevRow = limmaRowAt(LIMMA_ROW.stdevUnscaled, genes);
  const sigmaRow = limmaRowAt(LIMMA_ROW.sigma, genes);
  const dfRow = limmaRowAt(LIMMA_ROW.dfResidual, genes);
  const ameanRow = limmaRowAt(LIMMA_ROW.Amean, genes);
  const squaresRow = limmaRowAt(LIMMA_ROW.testedSquares, genes);
  const dfTestedRow = limmaRowAt(LIMMA_ROW.dfTested, genes);
  const rows = scratchAt(genes);
  const effects = rows + samples;
  const complete = effects + samples;
  const partial = complete + qrLength(samples, columns);
  const partialRows = partial + qrLength(samples, columns);
  const blockScratch = partialRows + 1 + samples;
  let completeMade = false;
  work[partialRows] = -1;
  for (let gene = 0; gene < genes; gene++) {
    work[coefficientRow + gene] = NaN;
    work[stdevRow + gene] = NaN;
    work[sigmaRow + gene] = NaN;
    work[dfRow + gene] = 0;
    work[ameanRow + gene] = NaN;
    work[squaresRow + gene] = NaN;
    work[dfTestedRow + gene] = 0;
    if (tested > 1) for (let k = 0; k < tested; k++) coefficients[gene * tested + k] = NaN;
    const base = gene * samples;
    let n = 0;
    let sum = 0;
    for (let s = 0; s < samples; s++) {
      const value = values[base + s];
      if (Number.isFinite(value)) {
        work[rows + n++] = s;
        sum += value;
      }
    }
    if (n === 0) continue;
    work[ameanRow + gene] = sum / n;
    let slot = complete;
    if (n === samples) {
      if (!completeMade) {
        factorizeDesign(work, complete, design, columns, tested, rows, n, shared, blockScratch);
        completeMade = true;
      }
    } else {
      slot = partial;
      let same = work[partialRows] === n;
      for (let i = 0; same && i < n; i++) same = work[partialRows + 1 + i] === work[rows + i];
      if (!same) {
        factorizeDesign(work, partial, design, columns, tested, rows, n, shared, blockScratch);
        work[partialRows] = n;
        for (let i = 0; i < n; i++) work[partialRows + 1 + i] = work[rows + i];
      }
    }
    for (let i = 0; i < n; i++) work[effects + i] = values[base + work[rows + i]];
    if (shared !== null) decorrelate(work, effects, rows, n, shared, blockScratch);
    designEffects(work, slot, work, effects);
    const rank = work[slot + QR_RANK];
    const df = n - rank;
    work[dfRow + gene] = df;
    if (df > 0) {
      let squares = 0;
      for (let i = rank; i < n; i++) squares += work[effects + i] * work[effects + i];
      work[sigmaRow + gene] = Math.sqrt(squares / df);
    }
    const independent = work[slot + QR_TESTED];
    work[dfTestedRow + gene] = independent;
    if (independent === 0) continue;
    let explained = 0;
    for (let k = rank - independent; k < rank; k++) explained += work[effects + k] * work[effects + k];
    work[squaresRow + gene] = explained;
    for (let position = rank - independent; position < rank; position++) {
      const row = qrInverseAt(slot, columns) + position * rank;
      let estimate = 0;
      for (let k = 0; k < rank; k++) estimate += work[row + k] * work[effects + k];
      if (tested === 1) {
        work[coefficientRow + gene] = estimate;
        work[stdevRow + gene] = work[slot + QR_STDEV];
      } else {
        coefficients[gene * tested + work[qrPivotAt(slot) + position] - (columns - tested)] = estimate;
      }
    }
  }
}

// ============================================================================
// The mean as R computes it
// ============================================================================

/** R's `mean()` of `count` values from `from`: the sum over n, then one correcting pass. */
export function rMean(values, from, count) {
  let s = 0;
  for (let i = 0; i < count; i++) s += values[from + i];
  s /= count;
  if (!Number.isFinite(s)) return s;
  let t = 0;
  for (let i = 0; i < count; i++) t += values[from + i] - s;
  return s + t / count;
}

// ============================================================================
// Natural cubic splines (splines::ns)
// ============================================================================

/*
 * The spline's region of the work, at `at`: its knot count (interior and
 * boundary), the interior knots (two at most), the boundary knots, every
 * knot sorted, the B-splines' table (four orders of `width + 3`), a value
 * row and a slope row, and the QR slot of the boundary constraints.
 */
const SPLINE_INTERIOR_MOST = SPLINE_DF_MOST - 2;
const SPLINE_WIDTH_MOST = SPLINE_INTERIOR_MOST + 4;
const SPLINE_KNOTS = 0;
const SPLINE_INTERIOR = 1;
const SPLINE_BOUNDARY = SPLINE_INTERIOR + SPLINE_INTERIOR_MOST;
const SPLINE_ALL = SPLINE_BOUNDARY + 2;
const SPLINE_TABLE = SPLINE_ALL + SPLINE_WIDTH_MOST + 4;
const SPLINE_TABLE_WIDTH = SPLINE_WIDTH_MOST + 3;
const SPLINE_VALUE = SPLINE_TABLE + 4 * SPLINE_TABLE_WIDTH;
const SPLINE_SLOPE = SPLINE_VALUE + SPLINE_WIDTH_MOST;
const SPLINE_QR = SPLINE_SLOPE + SPLINE_WIDTH_MOST;
const SPLINE_LENGTH = SPLINE_QR + qrLength(SPLINE_WIDTH_MOST, 2);

/**
 * The values (or a derivative) at `x` of the B-splines of order 4 on the
 * spline's sorted knots, as `splines::splineDesign` (x at the last knot:
 * from the left), into the row at `out`: the Cox–de Boor recursion built up
 * an order at a time, each entry the expression the recursion takes for it.
 */
function bsplineRow(work, at, x, derivative, out) {
  const order = 4;
  const knots = at + SPLINE_ALL;
  const count = work[at + SPLINE_KNOTS] - order;
  const right = work[knots + count];
  // The interval [knots[i], knots[i + 1]) holding x.
  let interval = -1;
  for (let i = order - 1; i < count; i++) {
    const low = work[knots + i];
    const high = work[knots + i + 1];
    if (low < high && low <= x && (x < high || (x === right && high === right))) interval = i;
  }
  // Order k's entries i < count + order − k, each from order k − 1's: a
  // derivative while one is left to take (d at order 4, one less an order
  // below), the values after.
  const table = at + SPLINE_TABLE;
  for (let i = 0; i < count + order - 1; i++) work[table + i] = i === interval ? 1 : 0;
  for (let k = 2; k <= order; k++) {
    const d = Math.max(derivative - (order - k), 0);
    const below = table + (k - 2) * SPLINE_TABLE_WIDTH;
    const here = table + (k - 1) * SPLINE_TABLE_WIDTH;
    for (let i = 0; i < count + order - k; i++) {
      const left = work[knots + i + k - 1] - work[knots + i];
      const rightSpan = work[knots + i + k] - work[knots + i + 1];
      work[here + i] = d > 0
        ? (k - 1) * ((left > 0 ? work[below + i] / left : 0) - (rightSpan > 0 ? work[below + i + 1] / rightSpan : 0))
        : (left > 0 ? ((x - work[knots + i]) / left) * work[below + i] : 0) +
          (rightSpan > 0 ? ((work[knots + i + k] - x) / rightSpan) * work[below + i + 1] : 0);
    }
  }
  const top = table + (order - 1) * SPLINE_TABLE_WIDTH;
  for (let i = 0; i < count; i++) work[out + i] = work[top + i];
}

/**
 * `splines::ns(x, df, intercept = TRUE)`'s knots, from the covariate sorted
 * at the work's front (`count` values): interior at its quantiles, shoved
 * inside off a boundary as `ns` shoves them; then the QR of the boundary
 * constraints that makes the basis natural (`naturalSplineRow`).
 */
function naturalSplineKnots(work, at, count, df) {
  const low = work[0];
  const high = work[count - 1];
  const interior = at + SPLINE_INTERIOR;
  const interiorCount = Math.max(df - 2, 0);
  const by = 1 / (interiorCount + 1);
  for (let i = 1; i <= interiorCount; i++) work[interior + i - 1] = quantileLinear(work, count, i * by);
  if (interiorCount > 0) {
    let onLow = false;
    let allLow = true;
    let aboveLow = Infinity;
    for (let i = 0; i < interiorCount; i++) {
      const knot = work[interior + i];
      if (knot === low) onLow = true;
      else allLow = false;
      if (knot > low && knot < aboveLow) aboveLow = knot;
    }
    if (onLow) {
      if (allLow) throw new KernelRefusal(LIMMA_REFUSALS.trendKnotsAtBoundary, { side: 'left' });
      const shift = (aboveLow - low) / 8;
      for (let i = 0; i < interiorCount; i++) if (work[interior + i] === low) work[interior + i] += shift;
    }
    let onHigh = false;
    let allHigh = true;
    let belowHigh = -Infinity;
    for (let i = 0; i < interiorCount; i++) {
      const knot = work[interior + i];
      if (knot === high) onHigh = true;
      else allHigh = false;
      if (knot < high && knot > belowHigh) belowHigh = knot;
    }
    if (onHigh) {
      if (allHigh) throw new KernelRefusal(LIMMA_REFUSALS.trendKnotsAtBoundary, { side: 'right' });
      const shift = (high - belowHigh) / 8;
      for (let i = 0; i < interiorCount; i++) if (work[interior + i] === high) work[interior + i] -= shift;
    }
  }
  work[at + SPLINE_BOUNDARY] = low;
  work[at + SPLINE_BOUNDARY + 1] = high;
  // Every knot, ascending: the boundaries four times each around the interior.
  const all = at + SPLINE_ALL;
  const knotCount = interiorCount + 8;
  work[at + SPLINE_KNOTS] = knotCount;
  for (let i = 0; i < 4; i++) {
    work[all + i] = low;
    work[all + 4 + interiorCount + i] = high;
  }
  for (let i = 0; i < interiorCount; i++) work[all + 4 + i] = work[interior + i];
  for (let i = 1; i < knotCount; i++) {
    const knot = work[all + i];
    let j = i;
    while (j > 0 && work[all + j - 1] > knot) {
      work[all + j] = work[all + j - 1];
      j--;
    }
    work[all + j] = knot;
  }
  // The second derivative at both boundaries is 0: the basis is the
  // B-splines times the null space of those two constraints (Householder
  // of the constraints' transpose, its columns past the first two, as `ns`).
  const width = knotCount - 4;
  const q = at + SPLINE_QR;
  const matrix = qrMatrixAt(q, 2);
  bsplineRow(work, at, low, 2, matrix);
  bsplineRow(work, at, high, 2, matrix + width);
  householderQr(work, q, width, 2);
}

/**
 * The natural spline's basis at `point` into the row at `out` (`width − 2`
 * values): linear beyond the boundary knots, as `predict` on it extends.
 * The basis spans the same space as R's; a fit on it has R's fitted values.
 */
function naturalSplineRow(work, at, point, out) {
  const width = work[at + SPLINE_KNOTS] - 4;
  const low = work[at + SPLINE_BOUNDARY];
  const high = work[at + SPLINE_BOUNDARY + 1];
  const value = at + SPLINE_VALUE;
  if (point < low || point > high) {
    const pivot = point < low ? low : high;
    const slope = at + SPLINE_SLOPE;
    bsplineRow(work, at, pivot, 0, value);
    bsplineRow(work, at, pivot, 1, slope);
    for (let i = 0; i < width; i++) work[value + i] += (point - pivot) * work[slope + i];
  } else {
    bsplineRow(work, at, point, 0, value);
  }
  designEffects(work, at + SPLINE_QR, work, value);
  for (let i = 2; i < width; i++) work[out + i - 2] = work[value + i];
}

// ============================================================================
// Empirical Bayes
// ============================================================================

/*
 * eBayes' scratch, from `scratchAt(genes)` (lmFit's is done with): per gene,
 * the variances squeezed, the genes with a variance to estimate from, their
 * variances, degrees of freedom and covariate, the log-variances (then their
 * effects), a row of terms, the trend's mean; the trend's basis (genes ×
 * `SPLINE_DF_MOST`), its coefficients, the spline's region, and the QR slot
 * of the trend's design.
 */
const E_VARIANCE = 0;
const E_OK = 1;
const E_X = 2;
const E_DF = 3;
const E_COVARIATE = 4;
const E_LOG = 5;
const E_TERMS = 6;
const E_MEAN = 7;
const E_ROWS = 8;
const eRowAt = (row, genes) => scratchAt(genes) + row * genes;
const eBasisAt = genes => scratchAt(genes) + E_ROWS * genes;
const eCoefficientsAt = genes => eBasisAt(genes) + SPLINE_DF_MOST * genes;
const eSplineAt = genes => eCoefficientsAt(genes) + SPLINE_DF_MOST;
const eQrAt = genes => eSplineAt(genes) + SPLINE_LENGTH;
const eBayesLength = genes => E_ROWS * genes + SPLINE_DF_MOST * genes + SPLINE_DF_MOST + SPLINE_LENGTH + qrLength(genes, SPLINE_DF_MOST);

/**
 * limma's `fitFDist` of the `n` variances in the row `E_VARIANCE` on the
 * degrees of freedom of the row `dfResidual`, the scale a natural-spline
 * trend of the row `Amean` (flat where it has fewer than two distinct
 * values): the scale of every gene into the row `s2Prior`, the second
 * degrees of freedom and the trend's into the fit's values `dfPrior` and
 * `splineDf`.
 */
function fitFDist(work, n) {
  const x = eRowAt(E_VARIANCE, n);
  const df1 = limmaRowAt(LIMMA_ROW.dfResidual, n);
  const covariate = limmaRowAt(LIMMA_ROW.Amean, n);
  const scaleRow = limmaRowAt(LIMMA_ROW.s2Prior, n);
  const ok = eRowAt(E_OK, n);
  const okX = eRowAt(E_X, n);
  const okDf = eRowAt(E_DF, n);
  const okCovariate = eRowAt(E_COVARIATE, n);
  const e = eRowAt(E_LOG, n);
  const terms = eRowAt(E_TERMS, n);
  const emean = eRowAt(E_MEAN, n);
  const df2At = limmaValueAt(LIMMA_VALUE.dfPrior, n);
  const splineDfAt = limmaValueAt(LIMMA_VALUE.splineDf, n);
  let nok = 0;
  for (let i = 0; i < n; i++) {
    const keep = Number.isFinite(work[df1 + i]) && work[df1 + i] > 1e-15 && Number.isFinite(work[x + i]) && work[x + i] > -1e-15;
    work[ok + i] = keep ? 1 : 0;
    if (!keep) continue;
    work[okX + nok] = work[x + i];
    work[okDf + nok] = work[df1 + i];
    work[okCovariate + nok] = work[covariate + i];
    nok += 1;
  }
  if (nok === 0) throw new KernelRefusal(LIMMA_REFUSALS.noPriorVariance);
  if (nok === 1) {
    for (let i = 0; i < n; i++) work[scaleRow + i] = work[okX];
    work[df2At] = 0;
    work[splineDfAt] = 0;
    return;
  }
  const spline = eSplineAt(n);
  let splineDf = 1 + (nok >= 3 ? 1 : 0) + (nok >= 6 ? 1 : 0) + (nok >= 30 ? 1 : 0);
  // At most as many columns as the covariate has distinct values (as R's
  // `unique`, -0 and +0 one); its sorted copy then gives the knots.
  for (let i = 0; i < nok; i++) work[i] = work[okCovariate + i];
  sortInPlace(work, 0, nok);
  let distinct = 1;
  for (let i = 1; i < nok && distinct < splineDf; i++) {
    const a = work[i - 1];
    const b = work[i];
    if (a !== b && (a === a || b === b)) distinct += 1;
  }
  splineDf = Math.min(splineDf, distinct);
  // One column: the flat fit on the same genes, its scale every gene's.
  const flat = splineDf < 2;
  if (flat) splineDf = 1;
  else naturalSplineKnots(work, spline, nok, splineDf);
  for (let i = 0; i < nok; i++) work[okX + i] = Math.max(work[okX + i], 0);
  for (let i = 0; i < nok; i++) work[i] = work[okX + i];
  let m = medianInPlace(work, nok);
  if (m === 0) m = 1;
  for (let i = 0; i < nok; i++) {
    work[okX + i] = Math.max(work[okX + i], 1e-5 * m);
    work[e + i] = log(work[okX + i]) + logmdigamma(work[okDf + i] / 2);
  }
  let evar;
  let emeanFlat = NaN;
  if (flat) {
    emeanFlat = rMean(work, e, nok);
    let squares = 0;
    for (let i = 0; i < nok; i++) squares += (work[e + i] - emeanFlat) * (work[e + i] - emeanFlat);
    evar = squares / (nok - 1);
  } else {
    // The basis at every gene: the fit's rows (the ok genes), and the trend
    // at the others (`predict` on the basis).
    const basis = eBasisAt(n);
    for (let i = 0; i < n; i++) naturalSplineRow(work, spline, work[covariate + i], basis + i * splineDf);
    const q = eQrAt(n);
    const matrix = qrMatrixAt(q, splineDf);
    for (let i = 0, k = 0; i < n; i++) {
      if (work[ok + i] === 0) continue;
      for (let j = 0; j < splineDf; j++) work[matrix + j * nok + k] = work[basis + i * splineDf + j];
      k += 1;
    }
    householderQr(work, q, nok, splineDf);
    designEffects(work, q, work, e);
    const rank = work[q + QR_RANK];
    for (let i = rank; i < nok; i++) work[terms + i - rank] = work[e + i] * work[e + i];
    evar = rMean(work, terms, nok - rank);
    // The coefficients (aliased columns 0), then the trend at every gene.
    inverseUpperTriangle(work, q);
    const inverse = qrInverseAt(q, splineDf);
    const coefficients = eCoefficientsAt(n);
    for (let j = 0; j < splineDf; j++) work[coefficients + j] = 0;
    for (let row = 0; row < rank; row++) {
      let s = 0;
      for (let k = row; k < rank; k++) s += work[inverse + row * rank + k] * work[e + k];
      work[coefficients + work[qrPivotAt(q) + row]] = s;
    }
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let j = 0; j < splineDf; j++) s += work[basis + i * splineDf + j] * work[coefficients + j];
      work[emean + i] = s;
    }
  }
  for (let i = 0; i < nok; i++) work[terms + i] = trigamma(work[okDf + i] / 2);
  evar -= rMean(work, terms, nok);
  work[splineDfAt] = splineDf;
  if (evar > 0) {
    const df2 = 2 * trigammaInverse(evar);
    const shift = logmdigamma(df2 / 2);
    work[df2At] = df2;
    const scale = flat ? exp(emeanFlat - shift) : NaN;
    for (let i = 0; i < n; i++) work[scaleRow + i] = flat ? scale : exp(work[emean + i] - shift);
    return;
  }
  work[df2At] = Infinity;
  const scale = flat ? rMean(work, okX, nok) : NaN;
  for (let i = 0; i < n; i++) work[scaleRow + i] = flat ? scale : exp(work[emean + i]);
}

/**
 * The trend of the prior variance `eBayes` left in its work, for a gene of
 * any mean: a natural cubic spline of its logarithm, which its values at its
 * own knots are the whole of (`natural-spline.js` reads it from them).
 *
 * @param {Float64Array} work - After `eBayes`, or a fit that ends with it
 * @param {number} genes
 * @returns {{at: number[], logVariance: number[]}|null} Null where every gene has one prior
 */
export function priorVarianceTrend(work, genes) {
  const splineDf = work[limmaValueAt(LIMMA_VALUE.splineDf, genes)];
  if (!(splineDf >= 2)) return null;
  const spline = eSplineAt(genes);
  const coefficients = eCoefficientsAt(genes);
  const row = eRowAt(E_TERMS, genes);
  const interior = Array.from({ length: splineDf - 2 }, (_, i) => work[spline + SPLINE_INTERIOR + i]);
  const at = [work[spline + SPLINE_BOUNDARY], ...interior, work[spline + SPLINE_BOUNDARY + 1]].filter((knot, i, knots) => i === 0 || knot > knots[i - 1]);
  const df2 = work[limmaValueAt(LIMMA_VALUE.dfPrior, genes)];
  const shift = df2 === Infinity ? 0 : logmdigamma(df2 / 2);
  return {
    at,
    logVariance: at.map(knot => {
      naturalSplineRow(work, spline, knot, row);
      let sum = 0;
      for (let j = 0; j < splineDf; j++) sum += work[row + j] * work[coefficients + j];
      return sum - shift;
    })
  };
}

/**
 * The rows `fitFDistAlone` reads and writes in its work, each `n` values
 * from `fitFDistRowAt(row, n)`: the variances `x`, their degrees of freedom
 * `df1`, the trend's `covariate`, and the `scale` it answers.
 */
export const FIT_F_DIST_ROW = Object.freeze({ x: 0, df1: 1, covariate: 2, scale: 3 });

/** Where `fitFDistAlone`'s row `row` (`FIT_F_DIST_ROW`) begins in a work for `n` values. */
export function fitFDistRowAt(row, n) {
  if (row === FIT_F_DIST_ROW.x) return eRowAt(E_VARIANCE, n);
  if (row === FIT_F_DIST_ROW.df1) return limmaRowAt(LIMMA_ROW.dfResidual, n);
  if (row === FIT_F_DIST_ROW.covariate) return limmaRowAt(LIMMA_ROW.Amean, n);
  return limmaRowAt(LIMMA_ROW.s2Prior, n);
}

/** Where `fitFDistAlone` leaves the second degrees of freedom (Infinity: no more spread than chance). */
export const fitFDistDf2At = n => limmaValueAt(LIMMA_VALUE.dfPrior, n);

/** The values of the work `fitFDistAlone` takes for `n` values. */
export const fitFDistWorkLength = n => scratchAt(n) + eBayesLength(n);

/**
 * limma's `fitFDist(x, df1, covariate)` (limma 3.60's) on its own, the moment
 * estimate `eBayes` takes, in a work the caller fills at
 * `fitFDistRowAt(FIT_F_DIST_ROW.x | df1 | covariate, n)`: each value's
 * scale into the row `scale` and the second degrees of freedom at
 * `fitFDistDf2At(n)`. limma's robust estimate starts from it
 * (`limma-robust.js`).
 *
 * @param {Float64Array} work - `fitFDistWorkLength(n)` values at least
 * @param {number} n
 * @throws {KernelRefusal} `LIMMA_REFUSALS.noPriorVariance`
 */
export function fitFDistAlone(work, n) {
  if (work.length < fitFDistWorkLength(n)) throw Object.assign(new RangeError('The fitFDist work is too short for its values'), { code: 'fitfdist-work-length' });
  fitFDist(work, n);
}

/**
 * The residual degrees of freedom of every gene together, which no gene's
 * moderated t is on more than; left in the fit's `dfPooled`.
 *
 * @param {Float64Array} work - The work `lmFit` filled
 * @param {number} genes
 * @returns {number}
 * @throws {KernelRefusal} No gene has a residual variance
 */
export function poolResidualDf(work, genes) {
  const sigmaRow = limmaRowAt(LIMMA_ROW.sigma, genes);
  const dfRow = limmaRowAt(LIMMA_ROW.dfResidual, genes);
  let pooled = 0;
  let anyFinite = false;
  for (let i = 0; i < genes; i++) {
    pooled += work[dfRow + i];
    if (Number.isFinite(work[sigmaRow + i])) anyFinite = true;
  }
  if (pooled === 0) throw new KernelRefusal(LIMMA_REFUSALS.noResidualDf);
  if (!anyFinite) throw new KernelRefusal(LIMMA_REFUSALS.noFiniteSigma);
  work[limmaValueAt(LIMMA_VALUE.dfPooled, genes)] = pooled;
  return pooled;
}

/** Each gene's own variance as its posterior: fewer than three genes have no prior to share. */
export function leaveUnmoderated(work, genes) {
  for (let i = 0; i < genes; i++) {
    const sigma = work[limmaRowAt(LIMMA_ROW.sigma, genes) + i];
    work[limmaRowAt(LIMMA_ROW.s2Prior, genes) + i] = sigma * sigma;
    work[limmaRowAt(LIMMA_ROW.s2Post, genes) + i] = sigma * sigma;
    work[limmaRowAt(LIMMA_ROW.dfPriorOwn, genes) + i] = 0;
  }
  work[limmaValueAt(LIMMA_VALUE.dfPrior, genes)] = 0;
  work[limmaValueAt(LIMMA_VALUE.splineDf, genes)] = 0;
}

/**
 * The tests of the columns `lmFit` tested on the posterior variances
 * (`s2Post`) and the prior degrees of freedom (`dfPriorOwn`) a moderation left:
 * the rows `t` (one column) or `F` (several), `pValue` and `dfTotal`.
 *
 * @param {Float64Array} work
 * @param {number} genes
 * @param {number} tested
 * @param {number} [change] - One column: the smallest change tested, 0 for any
 */
export function moderatedTests(work, genes, tested, change = 0) {
  const n = genes;
  const coefficientRow = limmaRowAt(LIMMA_ROW.coefficient, n);
  const stdevRow = limmaRowAt(LIMMA_ROW.stdevUnscaled, n);
  const dfRow = limmaRowAt(LIMMA_ROW.dfResidual, n);
  const dfPriorRow = limmaRowAt(LIMMA_ROW.dfPriorOwn, n);
  const tRow = limmaRowAt(LIMMA_ROW.t, n);
  const pRow = limmaRowAt(LIMMA_ROW.pValue, n);
  const dfTotalRow = limmaRowAt(LIMMA_ROW.dfTotal, n);
  const postRow = limmaRowAt(LIMMA_ROW.s2Post, n);
  const squaresRow = limmaRowAt(LIMMA_ROW.testedSquares, n);
  const dfTestedRow = limmaRowAt(LIMMA_ROW.dfTested, n);
  const fRow = limmaRowAt(LIMMA_ROW.F, n);
  const dfPooled = work[limmaValueAt(LIMMA_VALUE.dfPooled, n)];
  for (let i = 0; i < n; i++) {
    const own = work[dfRow + i] + work[dfPriorRow + i];
    // As limma: a t is on no more degrees of freedom than every gene has together, an F on its own.
    const dfTotal = tested > 1 ? own : Math.min(own, dfPooled);
    work[dfTotalRow + i] = dfTotal;
    if (tested > 1) {
      const F = work[squaresRow + i] / work[dfTestedRow + i] / work[postRow + i];
      work[tRow + i] = NaN;
      work[fRow + i] = F;
      work[pRow + i] = work[dfTestedRow + i] > 0 ? fTail(F, work[dfTestedRow + i], dfTotal, true) : NaN;
      continue;
    }
    work[fRow + i] = NaN;
    if (change === 0) {
      const t = work[coefficientRow + i] / work[stdevRow + i] / Math.sqrt(work[postRow + i]);
      work[tRow + i] = t;
      work[pRow + i] = tTwoSidedP(t, dfTotal);
      continue;
    }
    const estimate = work[coefficientRow + i];
    const error = work[stdevRow + i] * Math.sqrt(work[postRow + i]);
    const beyond = (Math.abs(estimate) - change) / error;
    work[tRow + i] = Number.isNaN(beyond) ? NaN : Math.sign(estimate) * Math.max(beyond, 0);
    work[pRow + i] = tUpperP(beyond, dfTotal) + tUpperP((Math.abs(estimate) + change) / error, dfTotal);
  }
}

/** P(T > t) of R's `pt(t, df, lower.tail = FALSE)`. */
const tUpperP = (t, df) => (t >= 0 ? tTwoSidedP(t, df) / 2 : 1 - tTwoSidedP(t, df) / 2);

/**
 * limma's `eBayes(fit, trend = TRUE)` of the columns `lmFit` tested, with
 * `fitFDist`, or its `treat(fit, lfc = change, trend = TRUE)`, on the work
 * `lmFit` left: the rows `s2Prior`, `dfPriorOwn` and `s2Post`, the tests'
 * (`moderatedTests`) and the fit's values `dfPrior`, `dfPooled` and
 * `splineDf`.
 *
 * @param {Float64Array} work - The work `lmFit` filled for the same genes, samples and columns
 * @param {number} genes
 * @param {number} samples
 * @param {number} columns
 * @param {number} tested - As `lmFit` was given it
 * @param {number} [change] - One column: the smallest change tested, 0 for any
 * @throws {KernelRefusal} `LIMMA_REFUSALS`
 */
export function eBayes(work, genes, samples, columns, tested, change = 0) {
  if (!(change >= 0) || (change > 0 && tested > 1)) throw Object.assign(new RangeError('A smallest change is 0 or more, of one column'), { code: 'ebayes-change' });
  if (work.length < limmaWorkLength(genes, samples, columns)) throw Object.assign(new RangeError('The limma work is too short for its genes, samples and columns'), { code: 'limma-work-length' });
  const n = genes;
  const sigmaRow = limmaRowAt(LIMMA_ROW.sigma, n);
  const dfRow = limmaRowAt(LIMMA_ROW.dfResidual, n);
  const dfPriorRow = limmaRowAt(LIMMA_ROW.dfPriorOwn, n);
  const postRow = limmaRowAt(LIMMA_ROW.s2Post, n);
  const priorRow = limmaRowAt(LIMMA_ROW.s2Prior, n);
  const variance = eRowAt(E_VARIANCE, n);
  poolResidualDf(work, n);
  if (n < 3) {
    leaveUnmoderated(work, n);
  } else {
    for (let i = 0; i < n; i++) work[variance + i] = work[dfRow + i] === 0 ? 0 : work[sigmaRow + i] * work[sigmaRow + i];
    fitFDist(work, n);
    const dfPrior = work[limmaValueAt(LIMMA_VALUE.dfPrior, n)];
    if (Number.isNaN(dfPrior)) throw new KernelRefusal(LIMMA_REFUSALS.priorDfUnknown);
    for (let i = 0; i < n; i++) {
      const df = work[dfRow + i];
      work[dfPriorRow + i] = dfPrior;
      work[postRow + i] = dfPrior === Infinity
        ? work[priorRow + i]
        : (df * work[variance + i] + dfPrior * work[priorRow + i]) / (df + dfPrior);
    }
  }
  moderatedTests(work, n, tested, change);
}

/**
 * The values of the work `lmFit` and `eBayes` take for `genes` genes on
 * `samples` samples and a design of `columns` columns.
 *
 * @param {number} genes
 * @param {number} samples
 * @param {number} columns
 * @returns {number}
 */
export function limmaWorkLength(genes, samples, columns) {
  return scratchAt(genes) + Math.max(lmFitLength(samples, columns), eBayesLength(genes));
}

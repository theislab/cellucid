/**
 * @fileoverview edgeR's negative-binomial quasi-likelihood test of one
 * coefficient, as Milo calls it: `estimateDisp(y, design)`, then
 * `glmQLFit(y, design, robust = TRUE)` in its edgeR 3 form and
 * `glmQLFTest(fit, coef)` (Lund, Nettleton, McCarthy & Smyth 2012, Stat Appl Genet Mol Biol
 * 11(5):8; Lun, Chen & Smyth 2016, Methods Mol Biol 1418:391; Chen, Lun &
 * Smyth 2016, F1000Research 5:1438). edgeR 4's own default is a newer
 * pipeline (adjusted deviances); miloR 2.8.1's `testNhoods` asks
 * `glmQLFit` for edgeR 3's results (the argument for them set to TRUE),
 * which is what condition enrichment matches.
 *
 * On counts (rows × samples) with each sample's library size and TMM
 * factor (`edger.js`), the offsets the logs of the effective libraries,
 * in five steps a caller takes in turn (two of them a range of rows at a
 * time, so workers share them):
 * 1. `qlPrepare`: each sample's libraries, the two designs, the rows the
 *    dispersion trend is estimated from (`nb-dispersion.js`).
 * 2. `qlProfiles` (a range of those rows): their profile likelihoods.
 * 3. `qlTrend`: the common dispersion, then each row's average log-CPM at
 *    it (edgeR's `aveLogCPM`, which `estimateDisp` keeps: the one-group fit
 *    of the counts plus the prior count 2 scaled by library, `addPriorCount`,
 *    on the libraries plus twice it; `log2` of its rate in counts per
 *    million), then the trended dispersion over it.
 * 4. `qlFits` (a range of rows): each row's fit at its trended dispersion
 *    (`nb-glm.js`): its deviance, its residual degrees of freedom with
 *    fitted zeros left out (`df.residual.zeros`), the reduced design's
 *    deviance (the design without the coefficient's column), and the log
 *    fold change from the fit of the counts plus the prior count 0.125
 *    scaled by library (`glmFit`'s `prior.count`), over `ln 2`.
 * 5. `qlTest`: the quasi-dispersions `deviance / df` moderated by limma's
 *    robust empirical Bayes, trended in the average log-CPM
 *    (`limma-robust.js`); the F statistic, the deviances' difference (0
 *    where rounding makes it negative) over the posterior quasi-dispersion,
 *    on `min(d₀ᵢ + dᵢ, Σ residual df)` denominator degrees of freedom; its
 *    upper tail the p-value, raised to the χ² tail of the Poisson fits'
 *    likelihood ratio when that is larger, for a row whose variance at its
 *    least fitted mean μ is below Poisson's, `s²_post·(1 + φμ) < 1`
 *    (`poisson.bound`; the rule measured against edgeR 4.10.7, whose
 *    documentation states only the bound).
 *
 * The answers and everything the steps hand each other lie in one `state`
 * array the caller hands (shared by the ranges' workers, each range writing
 * its own places); each step's scratch is the caller's too. Nothing is
 * made, so a kernel's unit may run each step.
 *
 * @module numerics/linear-models/edger-ql
 */

import { log } from '../det-math.js';
import { chiSquaredSurvival, fTail } from '../special.js';
import { scaledPriorCountsInto } from './edger.js';
import { ROBUST_ROW, ROBUST_VALUE, robustRowAt, robustValueAt, squeezeVarRobust, squeezeVarRobustMomentLength, squeezeVarRobustWorkLength } from './limma-robust.js';
import {
  DISPERSION_GRID, DISPERSION_TABLE_LENGTH, dispersionCommon, dispersionKept, dispersionProfiles, dispersionTableInto,
  dispersionTrend, dispersionTrendLength
} from './nb-dispersion.js';
import { nbDesignInto, nbDesignLength, nbDeviance, nbFit, nbOneGroupLogRate, nbResidualDfZeros, nbScratchLength } from './nb-glm.js';

/** edgeR's prior count of `aveLogCPM` (taken at the common dispersion). */
const AVE_PRIOR_COUNT = 2;
/** edgeR's `glmFit(prior.count)`: what the log fold change is shrunk by. */
const FOLD_CHANGE_PRIOR_COUNT = 0.125;

/** The per-row answers, each a row of `rows` values at `qlRowAt(row, rows)` of the state. */
export const QL_ROW = Object.freeze({
  /** log2 fold change of the coefficient (shrunk by the prior count 0.125). */
  logFC: 0,
  /** Average log2 counts per million. */
  logCPM: 1,
  /** The quasi-likelihood F statistic. */
  F: 2,
  pValue: 3,
  /** The trended negative-binomial dispersion the row is fitted at. */
  dispersion: 4,
  /** The full design's deviance. */
  deviance: 5,
  /** The residual degrees of freedom with fitted zeros left out. */
  dfZeros: 6,
  /** The prior and posterior quasi-dispersions and the prior's degrees of freedom. */
  s2Prior: 7,
  s2Post: 8,
  dfPrior: 9,
  /** The F test's denominator degrees of freedom. */
  dfTotal: 10,
  /** The design without the coefficient's column: its deviance. */
  devianceReduced: 11,
  /** The least fitted mean of the full design. */
  leastMean: 12
});
const ROWS = 13;

/** The rows `qlFits` writes for its range of rows. */
export const QL_FITS_ROWS = Object.freeze([QL_ROW.deviance, QL_ROW.dfZeros, QL_ROW.leastMean, QL_ROW.devianceReduced, QL_ROW.logFC]);

/** The fit's numbers, at `qlValueAt(value, rows)` of the state. */
export const QL_VALUE = Object.freeze({
  /** The common prior degrees of freedom of the quasi-dispersions (Infinity: none spread more than chance). */
  dfPrior: 0,
  /** The rows the dispersion trend is estimated from. */
  trendRows: 1,
  /** Whether the design is a one-way layout (1) or fitted by Levenberg's damping (0). */
  oneWay: 2,
  /** The common negative-binomial dispersion (`estimateDisp`'s `common.dispersion`). */
  commonDispersion: 3
});
const VALUES = 4;

export const qlRowAt = (row, rows) => row * rows;
export const qlValueAt = (value, rows) => ROWS * rows + value;

/*
 * The state after the rows and values: per sample its effective library
 * and offset, the libraries with `aveLogCPM`'s prior count and their
 * prior counts, the libraries and offsets with `glmFit`'s prior count and
 * their prior counts; the reduced design (samples × columns − 1); the two
 * designs' regions; the likelihoods' log-gamma table; the rows the trend is
 * estimated from (`rows`) and their profile likelihoods (`rows × 21`).
 */
const P_LIBRARY = 0;
const P_OFFSET = 1;
const P_AVE_LIBRARY = 2;
const P_AVE_PRIOR = 3;
const P_FC_LIBRARY = 4;
const P_FC_OFFSET = 5;
const P_FC_PRIOR = 6;
const P_ROWS = 7;
const perSampleAt = (row, rows, samples) => ROWS * rows + VALUES + row * samples;
const reducedAt = (rows, samples) => perSampleAt(P_ROWS, rows, samples);
const fullDesignAt = (rows, samples, columns) => reducedAt(rows, samples) + samples * (columns - 1);
const reducedDesignAt = (rows, samples, columns) => fullDesignAt(rows, samples, columns) + nbDesignLength(samples, columns);
const tableAt = (rows, samples, columns) => reducedDesignAt(rows, samples, columns) + nbDesignLength(samples, columns);
const keptAt = (rows, samples, columns) => tableAt(rows, samples, columns) + DISPERSION_TABLE_LENGTH;
const profilesAt = (rows, samples, columns) => keptAt(rows, samples, columns) + rows;

/**
 * The values of the state the steps take for `rows` rows of `samples`
 * samples and a design of `columns` columns.
 *
 * @param {number} rows
 * @param {number} samples
 * @param {number} columns
 * @returns {number}
 */
export function qlStateLength(rows, samples, columns) {
  return profilesAt(rows, samples, columns) + DISPERSION_GRID * rows;
}

/** Where what `qlPrepare` writes of the state begins (it ends where the profiles begin: `qlProfilesAt(…, 0)`). */
export const qlPreparedAt = rows => qlValueAt(0, rows);

/**
 * Where the profile likelihoods of the trend's row at place `from` of its
 * list lie in the state (21 values a row): what `qlProfiles` writes.
 */
export const qlProfilesAt = (rows, samples, columns, from) => profilesAt(rows, samples, columns) + DISPERSION_GRID * from;

/** The values of a range step's scratch (`qlProfiles`, `qlFits`): a fit's, and two rows of a sample each. */
export const qlRangeScratchLength = (samples, columns) => nbScratchLength(samples, columns) + 2 * samples;

/** The values of a whole step's scratch (`qlPrepare`, `qlTrend`, `qlTest`). */
export function qlWholeScratchLength(rows, samples, columns) {
  return Math.max(dispersionTrendLength(rows) + samples, squeezeVarRobustWorkLength(rows), qlRangeScratchLength(samples, columns));
}

/** The values of the moment estimate's work `qlTest` takes. */
export const qlMomentLength = rows => squeezeVarRobustMomentLength(rows);

/**
 * Step 1: each sample's libraries and offsets, the two designs, the
 * likelihoods' table and the rows the trend is estimated from.
 *
 * @param {ArrayLike<number>} counts - rows × samples, row-major; whole counts
 * @param {number} rows
 * @param {number} samples
 * @param {ArrayLike<number>} librarySizes - Each sample's library size (> 0)
 * @param {ArrayLike<number>} factors - Each sample's TMM factor
 * @param {ArrayLike<number>} design - samples × columns, row-major, full column rank
 * @param {number} columns - 2 or more
 * @param {number} coefficient - The column tested
 * @param {Float64Array} state - `qlStateLength(rows, samples, columns)` values
 * @param {Float64Array} scratch - `qlWholeScratchLength` values
 * @returns {number} The rows the trend is estimated from
 * @throws {KernelRefusal} `DISPERSION_REFUSALS` (`nb-dispersion.js`)
 */
export function qlPrepare(counts, rows, samples, librarySizes, factors, design, columns, coefficient, state, scratch) {
  if (state.length < qlStateLength(rows, samples, columns)) throw new RangeError('The quasi-likelihood state is too short for its rows, samples and columns');
  const library = perSampleAt(P_LIBRARY, rows, samples);
  const offset = perSampleAt(P_OFFSET, rows, samples);
  const aveLibrary = perSampleAt(P_AVE_LIBRARY, rows, samples);
  const avePrior = perSampleAt(P_AVE_PRIOR, rows, samples);
  const fcLibrary = perSampleAt(P_FC_LIBRARY, rows, samples);
  const fcOffset = perSampleAt(P_FC_OFFSET, rows, samples);
  const fcPrior = perSampleAt(P_FC_PRIOR, rows, samples);
  for (let s = 0; s < samples; s++) {
    state[library + s] = librarySizes[s] * factors[s];
    state[offset + s] = log(state[library + s]);
  }
  scaledPriorCountsInto(state, library, samples, AVE_PRIOR_COUNT, state, avePrior);
  scaledPriorCountsInto(state, library, samples, FOLD_CHANGE_PRIOR_COUNT, state, fcPrior);
  for (let s = 0; s < samples; s++) {
    state[aveLibrary + s] = state[library + s] + 2 * state[avePrior + s];
    state[fcLibrary + s] = state[library + s] + 2 * state[fcPrior + s];
    state[fcOffset + s] = log(state[fcLibrary + s]);
  }
  // The two designs: the full one answers the coefficient; the reduced one lacks its column.
  const reduced = reducedAt(rows, samples);
  for (let s = 0; s < samples; s++) {
    for (let k = 0, j = 0; k < columns; k++) if (k !== coefficient) state[reduced + s * (columns - 1) + j++] = design[s * columns + k];
  }
  const oneWay = nbDesignInto(design, 0, samples, columns, coefficient, state, fullDesignAt(rows, samples, columns), scratch, 0);
  nbDesignInto(state, reduced, samples, columns - 1, -1, state, reducedDesignAt(rows, samples, columns), scratch, 0);
  state[qlValueAt(QL_VALUE.oneWay, rows)] = oneWay ? 1 : 0;
  dispersionTableInto(state, tableAt(rows, samples, columns));
  const kept = dispersionKept(counts, rows, samples, state, keptAt(rows, samples, columns));
  state[qlValueAt(QL_VALUE.trendRows, rows)] = kept;
  return kept;
}

/**
 * Step 2, for the rows the trend is estimated from at places `from … to − 1`
 * of their list (`qlPrepare` answered how many): their profile likelihoods,
 * into the state (`qlProfilesAt`).
 *
 * @param {ArrayLike<number>} counts
 * @param {number} rows
 * @param {number} samples
 * @param {number} columns
 * @param {number} from
 * @param {number} to
 * @param {Float64Array} state
 * @param {Float64Array} scratch - `qlRangeScratchLength(samples, columns)` values
 */
export function qlProfiles(counts, rows, samples, columns, from, to, state, scratch) {
  dispersionProfiles(counts, samples, state, keptAt(rows, samples, columns), from, to, state, profilesAt(rows, samples, columns),
    state, perSampleAt(P_LIBRARY, rows, samples), state, perSampleAt(P_OFFSET, rows, samples), state, tableAt(rows, samples, columns),
    state, fullDesignAt(rows, samples, columns), scratch, 0, nbScratchLength(samples, columns));
}

/**
 * Step 3: the common dispersion, each row's average log-CPM at it, and each
 * row's trended dispersion.
 *
 * @param {ArrayLike<number>} counts
 * @param {number} rows
 * @param {number} samples
 * @param {number} columns
 * @param {Float64Array} state
 * @param {Float64Array} scratch - `qlWholeScratchLength` values
 * @param {Uint32Array} order - `numeric-order.js` `ascendingOrderScratch(rows).order` values
 * @param {Uint32Array} keys - `ascendingOrderScratch(rows).keys` values
 */
export function qlTrend(counts, rows, samples, columns, state, scratch, order, keys) {
  const kept = keptAt(rows, samples, columns);
  const count = state[qlValueAt(QL_VALUE.trendRows, rows)];
  const profiles = profilesAt(rows, samples, columns);
  const common = dispersionCommon(state, profiles, count, scratch, 0);
  state[qlValueAt(QL_VALUE.commonDispersion, rows)] = common;
  const logCpm = qlRowAt(QL_ROW.logCPM, rows);
  const aveLibrary = perSampleAt(P_AVE_LIBRARY, rows, samples);
  const avePrior = perSampleAt(P_AVE_PRIOR, rows, samples);
  const counted = dispersionTrendLength(rows);
  const logMillion = log(1e6);
  for (let row = 0; row < rows; row++) {
    for (let s = 0; s < samples; s++) scratch[counted + s] = counts[row * samples + s] + state[avePrior + s];
    const beta = nbOneGroupLogRate(scratch, counted, state, aveLibrary, samples, common, null, 0, 0);
    state[logCpm + row] = (beta + logMillion) / Math.LN2;
  }
  dispersionTrend(rows, state, kept, count, state, profiles, state, logCpm, state, qlRowAt(QL_ROW.dispersion, rows), scratch, 0, order, keys);
}

/**
 * Step 4, for rows `from … to − 1`: each one's fits at its trended
 * dispersion, into its places of the state's rows `QL_FITS_ROWS`.
 *
 * @param {ArrayLike<number>} counts
 * @param {number} rows
 * @param {number} samples
 * @param {number} columns
 * @param {number} from
 * @param {number} to
 * @param {Float64Array} state
 * @param {Float64Array} scratch - `qlRangeScratchLength(samples, columns)` values
 */
export function qlFits(counts, rows, samples, columns, from, to, state, scratch) {
  const library = perSampleAt(P_LIBRARY, rows, samples);
  const offset = perSampleAt(P_OFFSET, rows, samples);
  const fcLibrary = perSampleAt(P_FC_LIBRARY, rows, samples);
  const fcOffset = perSampleAt(P_FC_OFFSET, rows, samples);
  const fcPrior = perSampleAt(P_FC_PRIOR, rows, samples);
  const full = fullDesignAt(rows, samples, columns);
  const reduced = reducedDesignAt(rows, samples, columns);
  const means = nbScratchLength(samples, columns);
  const counted = means + samples;
  const dispersion = qlRowAt(QL_ROW.dispersion, rows);
  const deviance = qlRowAt(QL_ROW.deviance, rows);
  const devianceReduced = qlRowAt(QL_ROW.devianceReduced, rows);
  const dfZeros = qlRowAt(QL_ROW.dfZeros, rows);
  const leastMean = qlRowAt(QL_ROW.leastMean, rows);
  const logFC = qlRowAt(QL_ROW.logFC, rows);
  for (let row = from; row < to; row++) {
    const y = row * samples;
    const phi = state[dispersion + row];
    nbFit(counts, y, state, library, state, offset, phi, state, full, scratch, 0, scratch, means);
    state[deviance + row] = nbDeviance(counts, y, scratch, means, samples, phi);
    state[dfZeros + row] = nbResidualDfZeros(counts, y, scratch, means, state, full, scratch, 0);
    let least = Infinity;
    for (let s = 0; s < samples; s++) least = Math.min(least, scratch[means + s]);
    state[leastMean + row] = least;
    nbFit(counts, y, state, library, state, offset, phi, state, reduced, scratch, 0, scratch, means);
    state[devianceReduced + row] = nbDeviance(counts, y, scratch, means, samples, phi);
    for (let s = 0; s < samples; s++) scratch[counted + s] = counts[y + s] + state[fcPrior + s];
    state[logFC + row] = nbFit(scratch, counted, state, fcLibrary, state, fcOffset, phi, state, full, scratch, 0, scratch, means) / Math.LN2;
  }
}

/**
 * Step 5: the quasi-dispersions moderated, then each row's F test, into the
 * state's rows `s2Prior`, `s2Post`, `dfPrior`, `F`, `dfTotal` and
 * `pValue`, and the common prior degrees of freedom.
 *
 * @param {ArrayLike<number>} counts
 * @param {number} rows
 * @param {number} samples
 * @param {number} columns
 * @param {Float64Array} state
 * @param {Float64Array} scratch - `qlWholeScratchLength` values
 * @param {Float64Array} moment - `qlMomentLength(rows)` values
 * @param {Uint32Array} order - `numeric-order.js` `ascendingOrderScratch(rows).order` values
 * @param {Uint32Array} keys - `ascendingOrderScratch(rows).keys` values
 * @throws {KernelRefusal} `LIMMA_REFUSALS.noPriorVariance`
 */
export function qlTest(counts, rows, samples, columns, state, scratch, moment, order, keys) {
  const deviance = qlRowAt(QL_ROW.deviance, rows);
  const devianceReduced = qlRowAt(QL_ROW.devianceReduced, rows);
  const dfZeros = qlRowAt(QL_ROW.dfZeros, rows);
  const logCpm = qlRowAt(QL_ROW.logCPM, rows);
  const variance = robustRowAt(ROBUST_ROW.variance, rows);
  const robustDf = robustRowAt(ROBUST_ROW.df, rows);
  const covariate = robustRowAt(ROBUST_ROW.covariate, rows);
  for (let row = 0; row < rows; row++) {
    const df = state[dfZeros + row];
    scratch[variance + row] = df > 0 ? state[deviance + row] / df : NaN;
    scratch[robustDf + row] = df;
    scratch[covariate + row] = state[logCpm + row];
  }
  squeezeVarRobust(scratch, moment, rows, order, keys);
  const s2Prior = qlRowAt(QL_ROW.s2Prior, rows);
  const s2Post = qlRowAt(QL_ROW.s2Post, rows);
  const dfPrior = qlRowAt(QL_ROW.dfPrior, rows);
  for (let row = 0; row < rows; row++) {
    state[s2Prior + row] = scratch[robustRowAt(ROBUST_ROW.priorVariance, rows) + row];
    state[s2Post + row] = scratch[robustRowAt(ROBUST_ROW.posterior, rows) + row];
    state[dfPrior + row] = scratch[robustRowAt(ROBUST_ROW.priorDf, rows) + row];
  }
  state[qlValueAt(QL_VALUE.dfPrior, rows)] = scratch[robustValueAt(ROBUST_VALUE.df2)];
  // The F test; the Poisson fits (in the scratch, the moderation done with it) where the bound applies.
  const library = perSampleAt(P_LIBRARY, rows, samples);
  const offset = perSampleAt(P_OFFSET, rows, samples);
  const full = fullDesignAt(rows, samples, columns);
  const reduced = reducedDesignAt(rows, samples, columns);
  const means = nbScratchLength(samples, columns);
  const dispersion = qlRowAt(QL_ROW.dispersion, rows);
  const leastMean = qlRowAt(QL_ROW.leastMean, rows);
  const F = qlRowAt(QL_ROW.F, rows);
  const pValue = qlRowAt(QL_ROW.pValue, rows);
  const dfTotal = qlRowAt(QL_ROW.dfTotal, rows);
  const dfPooled = rows * (samples - columns);
  for (let row = 0; row < rows; row++) {
    const ratio = Math.max(0, state[devianceReduced + row] - state[deviance + row]);
    const f = ratio / state[s2Post + row];
    const total = Math.min(state[dfPrior + row] + state[dfZeros + row], dfPooled);
    state[F + row] = f;
    state[dfTotal + row] = total;
    let p = fTail(f, 1, total, true);
    if (state[s2Post + row] * (1 + state[dispersion + row] * state[leastMean + row]) < 1) {
      const y = row * samples;
      nbFit(counts, y, state, library, state, offset, 0, state, full, scratch, 0, scratch, means);
      const poissonFull = nbDeviance(counts, y, scratch, means, samples, 0);
      nbFit(counts, y, state, library, state, offset, 0, state, reduced, scratch, 0, scratch, means);
      const poisson = chiSquaredSurvival(Math.max(0, nbDeviance(counts, y, scratch, means, samples, 0) - poissonFull), 1);
      if (poisson > p) p = poisson;
    }
    state[pValue + row] = p;
  }
}

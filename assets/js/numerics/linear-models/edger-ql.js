/**
 * @fileoverview edgeR's negative-binomial quasi-likelihood test of a
 * design's last columns, one or several: `estimateDisp(y, design)`, then
 * `glmQLFit(y, design, robust = TRUE)` in its edgeR 3 form and
 * `glmQLFTest(fit, coef)` (Lund, Nettleton, McCarthy & Smyth 2012, Stat Appl Genet Mol Biol
 * 11(5):8; Lun, Chen & Smyth 2016, Methods Mol Biol 1418:391; Chen, Lun &
 * Smyth 2016, F1000Research 5:1438). edgeR 4's own default is a newer
 * pipeline (adjusted deviances); miloR 2.8.1's `testNhoods` asks
 * `glmQLFit` for edgeR 3's results (the argument for them set to TRUE),
 * which is what condition enrichment matches, and differential expression
 * across samples is the same test.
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
 *    deviance (the design without the tested columns), and each tested
 *    column's log fold change from the fit of the counts plus the prior count
 *    0.125 scaled by library (`glmFit`'s `prior.count`), over `ln 2`.
 * 5. `qlTest`: the quasi-dispersions `deviance / df` moderated by limma's
 *    robust empirical Bayes, trended in the average log-CPM
 *    (`limma-robust.js`); the F statistic, the deviances' difference (0
 *    where rounding makes it negative) a tested column over the posterior
 *    quasi-dispersion, on the tested columns and `min(d₀ᵢ + dᵢ, Σ residual
 *    df)` degrees of freedom; its upper tail the p-value, raised to the χ²
 *    tail of the Poisson fits'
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
import { nbCoefficient, nbDesignInto, nbDesignLength, nbDeviance, nbFit, nbKeptLength, nbOneGroupLogRate, nbResidualDfZeros, nbScratchLength } from './nb-glm.js';

/** edgeR's prior count of `aveLogCPM` (taken at the common dispersion). */
const AVE_PRIOR_COUNT = 2;
/** edgeR's `glmFit(prior.count)`: what the log fold change is shrunk by. */
const FOLD_CHANGE_PRIOR_COUNT = 0.125;

/** The per-row answers, each a row of `rows` values at `qlRowAt(row, rows)` of the state. */
export const QL_ROW = Object.freeze({
  /** Average log2 counts per million. */
  logCPM: 0,
  /** The quasi-likelihood F statistic. */
  F: 1,
  pValue: 2,
  /** The trended negative-binomial dispersion the row is fitted at. */
  dispersion: 3,
  /** The full design's deviance. */
  deviance: 4,
  /** The residual degrees of freedom with fitted zeros left out. */
  dfZeros: 5,
  /** The prior and posterior quasi-dispersions and the prior's degrees of freedom. */
  s2Prior: 6,
  s2Post: 7,
  dfPrior: 8,
  /** The F test's denominator degrees of freedom. */
  dfTotal: 9,
  /** The design without the tested columns: its deviance. */
  devianceReduced: 10,
  /** The least fitted mean of the full design. */
  leastMean: 11,
  /** log2 fold change of the first tested column (shrunk by the prior count 0.125); the other tested columns' rows follow it. */
  logFC: 12
});
const rowCount = tested => QL_ROW.logFC + tested;

/** The rows `qlFits` writes for its range of rows, of a design's `tested` columns. */
export const qlFitsRows = tested => [QL_ROW.deviance, QL_ROW.dfZeros, QL_ROW.leastMean, QL_ROW.devianceReduced, ...Array.from({ length: tested }, (_, c) => QL_ROW.logFC + c)];

/** The fit's numbers, at `qlValueAt(value, rows, tested)` of the state. */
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
export const qlValueAt = (value, rows, tested) => rowCount(tested) * rows + value;

/*
 * The state after the rows and values: per sample its effective library
 * and offset, the libraries with `aveLogCPM`'s prior count and their
 * prior counts, the libraries and offsets with `glmFit`'s prior count and
 * their prior counts; the reduced design (samples × columns not tested);
 * the two designs' regions; the likelihoods' log-gamma table; the rows the trend is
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
const perSampleAt = (row, rows, samples, tested) => qlValueAt(VALUES, rows, tested) + row * samples;
const reducedAt = (rows, samples, tested) => perSampleAt(P_ROWS, rows, samples, tested);
const fullDesignAt = (rows, samples, columns, tested) => reducedAt(rows, samples, tested) + samples * (columns - tested);
const reducedDesignAt = (rows, samples, columns, tested) => fullDesignAt(rows, samples, columns, tested) + nbDesignLength(samples, columns, tested);
const tableAt = (rows, samples, columns, tested) => reducedDesignAt(rows, samples, columns, tested) + nbDesignLength(samples, columns - tested);
const keptAt = (rows, samples, columns, tested) => tableAt(rows, samples, columns, tested) + DISPERSION_TABLE_LENGTH;
const profilesAt = (rows, samples, columns, tested) => keptAt(rows, samples, columns, tested) + rows;

/**
 * The values of the state the steps take for `rows` rows of `samples`
 * samples and a design of `columns` columns, its last `tested` tested.
 *
 * @param {number} rows
 * @param {number} samples
 * @param {number} columns
 * @param {number} tested
 * @returns {number}
 */
export function qlStateLength(rows, samples, columns, tested) {
  return profilesAt(rows, samples, columns, tested) + DISPERSION_GRID * rows;
}

/** Where what `qlPrepare` writes of the state begins (it ends where the profiles begin: `qlProfilesAt(…, 0)`). */
export const qlPreparedAt = (rows, tested) => qlValueAt(0, rows, tested);

/**
 * Where the profile likelihoods of the trend's row at place `from` of its
 * list lie in the state (21 values a row): what `qlProfiles` writes.
 */
export const qlProfilesAt = (rows, samples, columns, tested, from) => profilesAt(rows, samples, columns, tested) + DISPERSION_GRID * from;

/** The values of a range step's scratch (`qlProfiles`, `qlFits`): a fit's, a row of means, then a row's kept samples or its counts. */
export const qlRangeScratchLength = (samples, columns) => nbScratchLength(samples, columns) + samples + nbKeptLength(samples, columns);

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
 * @param {number} tested - How many of the design's last columns are tested: 1 or more, fewer than the columns
 * @param {Float64Array} state - `qlStateLength(rows, samples, columns, tested)` values
 * @param {Float64Array} scratch - `qlWholeScratchLength` values
 * @returns {number} The rows the trend is estimated from
 */
export function qlPrepare(counts, rows, samples, librarySizes, factors, design, columns, tested, state, scratch) {
  if (state.length < qlStateLength(rows, samples, columns, tested)) throw new RangeError('The quasi-likelihood state is too short for its rows, samples and columns');
  const library = perSampleAt(P_LIBRARY, rows, samples, tested);
  const offset = perSampleAt(P_OFFSET, rows, samples, tested);
  const aveLibrary = perSampleAt(P_AVE_LIBRARY, rows, samples, tested);
  const avePrior = perSampleAt(P_AVE_PRIOR, rows, samples, tested);
  const fcLibrary = perSampleAt(P_FC_LIBRARY, rows, samples, tested);
  const fcOffset = perSampleAt(P_FC_OFFSET, rows, samples, tested);
  const fcPrior = perSampleAt(P_FC_PRIOR, rows, samples, tested);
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
  // The two designs: the full one answers the tested columns' coefficients; the reduced one lacks them.
  const reduced = reducedAt(rows, samples, tested);
  const others = columns - tested;
  for (let s = 0; s < samples; s++) for (let k = 0; k < others; k++) state[reduced + s * others + k] = design[s * columns + k];
  const oneWay = nbDesignInto(design, 0, samples, columns, tested, state, fullDesignAt(rows, samples, columns, tested), scratch, 0);
  nbDesignInto(state, reduced, samples, others, 0, state, reducedDesignAt(rows, samples, columns, tested), scratch, 0);
  state[qlValueAt(QL_VALUE.oneWay, rows, tested)] = oneWay ? 1 : 0;
  dispersionTableInto(state, tableAt(rows, samples, columns, tested));
  const kept = dispersionKept(counts, rows, samples, state, keptAt(rows, samples, columns, tested));
  state[qlValueAt(QL_VALUE.trendRows, rows, tested)] = kept;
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
 * @param {number} tested
 * @param {number} from
 * @param {number} to
 * @param {Float64Array} state
 * @param {Float64Array} scratch - `qlRangeScratchLength(samples, columns)` values
 */
export function qlProfiles(counts, rows, samples, columns, tested, from, to, state, scratch) {
  dispersionProfiles(counts, samples, state, keptAt(rows, samples, columns, tested), from, to, state, profilesAt(rows, samples, columns, tested),
    state, perSampleAt(P_LIBRARY, rows, samples, tested), state, perSampleAt(P_OFFSET, rows, samples, tested), state, tableAt(rows, samples, columns, tested),
    state, fullDesignAt(rows, samples, columns, tested), scratch, 0, nbScratchLength(samples, columns));
}

/**
 * Step 3: the common dispersion, each row's average log-CPM at it, and each
 * row's trended dispersion.
 *
 * @param {ArrayLike<number>} counts
 * @param {number} rows
 * @param {number} samples
 * @param {number} columns
 * @param {number} tested
 * @param {Float64Array} state
 * @param {Float64Array} scratch - `qlWholeScratchLength` values
 * @param {Uint32Array} order - `numeric-order.js` `ascendingOrderScratch(rows).order` values
 * @param {Uint32Array} keys - `ascendingOrderScratch(rows).keys` values
 * @throws {KernelRefusal} `DISPERSION_REFUSALS` (`nb-dispersion.js`)
 */
export function qlTrend(counts, rows, samples, columns, tested, state, scratch, order, keys) {
  const kept = keptAt(rows, samples, columns, tested);
  const count = state[qlValueAt(QL_VALUE.trendRows, rows, tested)];
  const profiles = profilesAt(rows, samples, columns, tested);
  const common = dispersionCommon(state, profiles, count, scratch, 0);
  state[qlValueAt(QL_VALUE.commonDispersion, rows, tested)] = common;
  const logCpm = qlRowAt(QL_ROW.logCPM, rows);
  const aveLibrary = perSampleAt(P_AVE_LIBRARY, rows, samples, tested);
  const avePrior = perSampleAt(P_AVE_PRIOR, rows, samples, tested);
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
 * dispersion, into its places of the state's rows `qlFitsRows`.
 *
 * @param {ArrayLike<number>} counts
 * @param {number} rows
 * @param {number} samples
 * @param {number} columns
 * @param {number} tested
 * @param {number} from
 * @param {number} to
 * @param {Float64Array} state
 * @param {Float64Array} scratch - `qlRangeScratchLength(samples, columns)` values
 */
export function qlFits(counts, rows, samples, columns, tested, from, to, state, scratch) {
  const library = perSampleAt(P_LIBRARY, rows, samples, tested);
  const offset = perSampleAt(P_OFFSET, rows, samples, tested);
  const full = fullDesignAt(rows, samples, columns, tested);
  const reduced = reducedDesignAt(rows, samples, columns, tested);
  const means = nbScratchLength(samples, columns);
  const dispersion = qlRowAt(QL_ROW.dispersion, rows);
  const deviance = qlRowAt(QL_ROW.deviance, rows);
  const devianceReduced = qlRowAt(QL_ROW.devianceReduced, rows);
  const dfZeros = qlRowAt(QL_ROW.dfZeros, rows);
  const leastMean = qlRowAt(QL_ROW.leastMean, rows);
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
  }
  qlChanges(counts, rows, samples, columns, tested, from, to, state, scratch);
}

/**
 * The log2 fold changes of step 4 alone, for rows `from … to − 1`: the
 * coefficients of the design's last columns with edgeR's prior count added,
 * at each row's dispersion.
 *
 * @param {ArrayLike<number>} counts
 * @param {number} rows
 * @param {number} samples
 * @param {number} columns
 * @param {number} tested
 * @param {number} from
 * @param {number} to
 * @param {Float64Array} state
 * @param {Float64Array} scratch - `qlRangeScratchLength(samples, columns)` values
 */
export function qlChanges(counts, rows, samples, columns, tested, from, to, state, scratch) {
  const library = perSampleAt(P_FC_LIBRARY, rows, samples, tested);
  const offset = perSampleAt(P_FC_OFFSET, rows, samples, tested);
  const prior = perSampleAt(P_FC_PRIOR, rows, samples, tested);
  const full = fullDesignAt(rows, samples, columns, tested);
  const means = nbScratchLength(samples, columns);
  const counted = means + samples;
  const dispersion = qlRowAt(QL_ROW.dispersion, rows);
  const logFC = qlRowAt(QL_ROW.logFC, rows);
  for (let row = from; row < to; row++) {
    for (let s = 0; s < samples; s++) scratch[counted + s] = counts[row * samples + s] + state[prior + s];
    nbFit(scratch, counted, state, library, state, offset, state[dispersion + row], state, full, scratch, 0, scratch, means);
    for (let c = 0; c < tested; c++) state[logFC + c * rows + row] = nbCoefficient(state, full, scratch, 0, c) / Math.LN2;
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
 * @param {number} tested
 * @param {Float64Array} state
 * @param {Float64Array} scratch - `qlWholeScratchLength` values
 * @param {Float64Array} moment - `qlMomentLength(rows)` values
 * @param {Uint32Array} order - `numeric-order.js` `ascendingOrderScratch(rows).order` values
 * @param {Uint32Array} keys - `ascendingOrderScratch(rows).keys` values
 * @throws {KernelRefusal} `LIMMA_REFUSALS.noPriorVariance`
 */
export function qlTest(counts, rows, samples, columns, tested, state, scratch, moment, order, keys) {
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
  state[qlValueAt(QL_VALUE.dfPrior, rows, tested)] = scratch[robustValueAt(ROBUST_VALUE.df2)];
  // The F test; the Poisson fits (in the scratch, the moderation done with it) where the bound applies.
  const library = perSampleAt(P_LIBRARY, rows, samples, tested);
  const offset = perSampleAt(P_OFFSET, rows, samples, tested);
  const full = fullDesignAt(rows, samples, columns, tested);
  const reduced = reducedDesignAt(rows, samples, columns, tested);
  const means = nbScratchLength(samples, columns);
  const dispersion = qlRowAt(QL_ROW.dispersion, rows);
  const leastMean = qlRowAt(QL_ROW.leastMean, rows);
  const F = qlRowAt(QL_ROW.F, rows);
  const pValue = qlRowAt(QL_ROW.pValue, rows);
  const dfTotal = qlRowAt(QL_ROW.dfTotal, rows);
  const dfPooled = rows * (samples - columns);
  for (let row = 0; row < rows; row++) {
    const ratio = Math.max(0, state[devianceReduced + row] - state[deviance + row]);
    const f = ratio / tested / state[s2Post + row];
    const total = Math.min(state[dfPrior + row] + state[dfZeros + row], dfPooled);
    state[F + row] = f;
    state[dfTotal + row] = total;
    let p = fTail(f, tested, total, true);
    if (state[s2Post + row] * (1 + state[dispersion + row] * state[leastMean + row]) < 1) {
      const y = row * samples;
      nbFit(counts, y, state, library, state, offset, 0, state, full, scratch, 0, scratch, means);
      const poissonFull = nbDeviance(counts, y, scratch, means, samples, 0);
      nbFit(counts, y, state, library, state, offset, 0, state, reduced, scratch, 0, scratch, means);
      const poisson = chiSquaredSurvival(Math.max(0, nbDeviance(counts, y, scratch, means, samples, 0) - poissonFull), tested);
      if (poisson > p) p = poisson;
    }
    state[pValue + row] = p;
  }
}

/**
 * @fileoverview Enough donors? What a study like the one compared would find
 * with more donors, or fewer: the share of its genes in which a change of a
 * given size would be found, by what a differential expression across
 * samples (limma-trend on counts, two groups) learned of them.
 *
 * A gene's test at n donors a group is limma's moderated t: its change over
 * its standard error, which the comparison measured and which falls with
 * √n, on the prior's degrees of freedom and those n donors leave. So the
 * change is found at p below a threshold with the probability a noncentral t
 * gives (`numerics/special.js` `noncentralTTail`), and the answer is its mean
 * over the genes tested. Two things make a change smaller in log-CPM than in
 * the counts, and both are of the genes with few:
 *
 * - log-CPM adds 2 counts before the logarithm, so half of a mean of 4 is
 *   3 over 5 of what stood there, not half (`shownAs`);
 * - the group with fewer counts varies more, by the trend of the variances
 *   with the mean (`priorVarianceTrend`), read at its lower level.
 *
 * It speaks of the next study of such donors: of the change found here it
 * says nothing (the power of a result one has is its p-value again). How it
 * compares with changes planted in real donors:
 * `37_decisions_analysis.md`, "Enough donors".
 *
 * @module analysis/stats/donor-forecast
 */

import { exp, log2, pow } from '../../../numerics/det-math.js';
import { LOG_CPM_PRIOR_COUNT } from '../../../numerics/linear-models/edger.js';
import { naturalSpline } from '../../../numerics/natural-spline.js';
import { fQuantile, noncentralTTail } from '../../../numerics/special.js';
import { formatCount, formatCountOf, formatPercent } from '../../../utils/format-units.js';

/** The curve's fewest donors a group (a study of fewer has next to no test), its most as a multiple of today's, and its points. */
const FEWEST_DONORS = 3;
const TIMES_TODAY = 4;
const CURVE_POINTS = 40;

/**
 * The steps to a noncentrality of 1 at which the chance of finding is taken, and read between them along a line: off by
 * less than 1e-5, for a mean said in whole percents.
 */
const STEPS = 100;
const CERTAIN = 1 - 1e-9;

/**
 * @typedef {Object} DonorForecast
 * @property {boolean} paired - Donors in both groups: `donors` are pairs, else those of each group
 * @property {number[]} samples - Those compared: of each group, or the pairs alone
 * @property {number} genes - Those it speaks of
 * @property {number} today - The share of them found with these samples
 * @property {{donors: number, share: number}} twice - With twice as many
 * @property {{donors: number[], share: number[]}} curve
 * @property {number} at - The donors a group these samples are worth, on the curve's axis (6 and 4 are worth 4.8 and 4.8)
 */

/** Whether a comparison can say it: two groups of samples, their counts by limma-trend, of any change, in a model of those two alone. */
export const forecastsDonors = ({ question, replicates }) => question === 'groups' && replicates !== null && replicates.test === 'limma-trend' && replicates.change === 0
  && replicates.model?.counts === true && replicates.beside === undefined;

/** How the change `change`-fold of a mean count shows in log-CPM, in log2: with the counts it adds. */
function shownAs(count, change) {
  const real = Math.max(count - LOG_CPM_PRIOR_COUNT, 0);
  return log2((real + LOG_CPM_PRIOR_COUNT) / (real / change + LOG_CPM_PRIOR_COUNT));
}

/**
 * The noncentrality each gene's test would have with one donor a group: what grows with √donors.
 *
 * @param {Object[]} results
 * @param {Object} model
 * @param {{change: number, paired: boolean}} how
 * @returns {Float64Array}
 */
function noncentralities(results, model, { change, paired }) {
  const { librarySizes, normFactors, priorTrend } = model;
  const millions = librarySizes.reduce((sum, size, k) => sum + size * normFactors[k], 0) / librarySizes.length / 1e6;
  const trend = priorTrend === null ? null : naturalSpline(priorTrend.at, priorTrend.logVariance);
  const out = new Float64Array(results.length);
  let held = 0;
  for (const { meanA, meanB, nA, nB, log2FoldChange, statistic } of results) {
    const error = Math.abs(log2FoldChange / statistic);
    // A gene with no test, or whose change is none at all, whose error its own numbers do not say.
    if (!(error > 0) || error === Infinity) continue;
    const mean = (meanA * nA + meanB * nB) / (nA + nB);
    const effect = shownAs(pow(2, mean) * millions, change);
    // No gene says how one below the lowest of them varies.
    const lower = trend === null ? 1 : exp(trend(Math.max(mean - effect, priorTrend.at[0])) - trend(mean));
    const donors = paired ? Math.min(nA, nB) : 2 / (1 / nA + 1 / nB);
    out[held++] = effect / (error * Math.sqrt((donors * (1 + lower)) / 2));
  }
  return out.subarray(0, held);
}

/** The mean over the genes of the chance to find each, with `donors` a group on `df` degrees of freedom. */
function shareFound(genes, donors, df, threshold) {
  const found = noncentralTTail(Math.sqrt(fQuantile(threshold, 1, df, true)), df);
  const steps = [found(0)];
  const root = Math.sqrt(donors);
  let sum = 0;
  for (const gene of genes) {
    const place = gene * root * STEPS;
    const step = Math.floor(place);
    while (steps.length <= step + 1 && steps[steps.length - 1] < CERTAIN) steps.push(found(steps.length / STEPS));
    sum += step + 1 < steps.length ? steps[step] + (place - step) * (steps[step + 1] - steps[step]) : 1;
  }
  return sum / genes.length;
}

/**
 * @param {{results: Object[], summary: Object}} comparison - One `forecastsDonors` holds of
 * @param {{change: number, threshold: number}} asked - The fold change to find, and the p it is found below
 * @param {{curve?: boolean}} [how] - `curve` false: today and twice as many alone
 * @returns {DonorForecast|null} Null where no gene has a test
 */
export function forecastDonors({ results, summary }, { change, threshold }, { curve = true } = {}) {
  const { samples, pairs, kept, model } = summary.replicates;
  const paired = pairs > 0 && kept === 0;
  const genes = noncentralities(results, model, { change, paired });
  if (genes.length === 0) return null;
  // The samples' own degrees of freedom, and those the terms beside each donor's level take.
  const perDonor = paired ? 1 : 2;
  const taken = model.columns - (paired ? pairs : 0);
  const prior = model.priorDf ?? Infinity;
  const shareOf = (donors, own) => shareFound(genes, donors, Math.min(prior + own, model.genesFit * own), threshold);
  const at = paired ? pairs : 2 / (1 / samples[0] + 1 / samples[1]);
  const shareAt = donors => shareOf(donors, donors * perDonor - taken);
  const fewest = Math.max(FEWEST_DONORS, Math.floor(taken / perDonor) + 1);
  const most = Math.max(Math.ceil(at * TIMES_TODAY), fewest + 1);
  const donors = [];
  if (curve) for (let place = fewest, step = Math.ceil((most - fewest) / CURVE_POINTS); place <= most; place += step) donors.push(place);
  const twice = Math.max(Math.round(at * 2), fewest);
  return {
    paired,
    samples: paired ? [pairs] : [...samples],
    genes: genes.length,
    today: shareOf(at, model.samples - model.columns),
    twice: { donors: twice, share: shareAt(twice) },
    curve: { donors, share: donors.map(shareAt) },
    at
  };
}

/** The samples compared: `6 vs 4 samples`, `6 pairs`. */
export const sampledWords = ({ paired, samples }) => (paired ? formatCountOf(samples[0], 'pair') : `${formatCount(samples[0])} vs ${formatCountOf(samples[1], 'sample')}`);

/** `about 14%`, `under 1%`, `over 99%`: a forecast is no more exact than that. */
const aboutPercent = share => (share < 0.01 ? `under ${formatPercent(1)}` : share > 0.99 ? `over ${formatPercent(99)}` : `about ${formatPercent(share * 100)}`);

/** What is asked for, a clause: `genes that change 2-fold are found (p < 0.001)`. */
const askedWords = ({ change, threshold }) => `genes that change ${change}-fold are found (p < ${threshold})`;

/**
 * The forecast in a sentence, for a person and an agent.
 *
 * @param {DonorForecast} forecast
 * @param {{change: number, threshold: number}} asked
 * @returns {string}
 */
export function forecastWords(forecast, asked) {
  const { paired, today, twice } = forecast;
  const more = paired ? formatCountOf(twice.donors, 'pair') : `${formatCount(twice.donors)} a group`;
  return `With ${sampledWords(forecast)}, ${aboutPercent(today)} of ${askedWords(asked)}; with ${more}, ${aboutPercent(twice.share)}.`;
}

/** What the curve's axes are of. */
export const forecastAxes = ({ paired }, { change, threshold }) => ({
  donors: paired ? 'Pairs of samples' : 'Samples a group',
  share: `Found, of ${change}-fold changes (p < ${threshold})`,
});

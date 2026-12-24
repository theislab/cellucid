/**
 * @fileoverview What is said of one value a sample (`sample-means.js`): whose
 * means a plot shows, and which samples its tests compare how.
 *
 * Pure (importable in Node).
 *
 * @module analysis/stats/sample-means-words
 */

import { countNoun, formatCount, formatCountOf } from '../../../utils/format-units.js';
import { valuesBySample } from './sample-means.js';

/** @typedef {{values: ArrayLike<number>, samples: import('./sample-means.js').PageSamples}} SamplePage */

/** Whose means a plot's values are: "Each value is the mean of one sample's cells (donor): 12 samples, of 35 to 1,204 cells each." */
export function meansSaid(/** @type {ReadonlyArray<SamplePage>} */ pages) {
  const { field } = pages[0].samples;
  const cells = pages.flatMap(({ samples }) => [...samples.cells]);
  const [least, most] = [Math.min(...cells), Math.max(...cells)];
  const without = pages.reduce((sum, { samples }) => sum + samples.withoutSample, 0);
  return `Each value is the mean of one sample's cells (${field}): ${formatCountOf(valuesBySample(pages).samples, 'sample')}, of ${least === most ? formatCountOf(most, 'cell') : `${formatCount(least)} to ${formatCountOf(most, 'cell')}`} each.${
    without === 0 ? '' : ` ${formatCountOf(without, 'cell')} with no ${field} ${countNoun(without, 'is', 'are')} in none.`}`;
}

/**
 * Which samples the tests compare, and how (`statistical-tests.js`
 * `runSampleTests`).
 *
 * @param {ReadonlyArray<ReadonlyArray<SamplePage>>} comparisons - The pages of each comparison
 * @returns {string}
 */
export function samplesTestedSaid(comparisons) {
  const { field } = comparisons[0][0].samples;
  const both = comparisons.every(pages => pages.length === 2);
  if (comparisons.length > 1) return `Each sample (${field}) counts once, and is compared with itself where it is in ${both ? 'both' : 'several'}.`;
  const { samples, inSeveral, inEvery } = valuesBySample(comparisons[0]);
  if (inSeveral === 0) return `Each of the ${formatCountOf(samples, 'sample')} (${field}) counts once.`;
  const where = both ? 'both groups' : 'every group';
  if (inEvery === samples) return `All ${formatCountOf(samples, 'sample')} (${field}) are in ${where}: each is compared with itself.`;
  const left = samples - inEvery;
  return `${formatCount(inEvery)} of the ${formatCountOf(samples, 'sample')} (${field}) ${countNoun(inEvery, 'is', 'are')} in ${where} and compared with ${countNoun(inEvery, 'itself', 'themselves')}; the other ${left === 1 ? 'one is' : `${formatCount(left)} are`} left out.`;
}

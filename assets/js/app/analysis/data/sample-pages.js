/**
 * @fileoverview The pages of a plot whose values are samples', as "Samples"
 * asks for them (`options/samples-option.js`), and what the tests between
 * pages take for granted, of cells or of samples.
 *
 * @module analysis/data/sample-pages
 */

import { missingCategoryCode } from '../../../data/categorical-storage-contract.js';
import { categoryDisplayName } from '../../actions/targets/names.js';
import { SAMPLES_LABEL } from '../options/samples-option.js';
import { finishStepsInSlices } from '../shared/concurrency-utils.js';
import { inputsNow } from '../shared/held-cells.js';
import { runRefusal } from '../shared/run-refusals.js';
import { sharedDonorsOf } from '../stats/replicate-checks.js';
import { cellsOfDonorsCaution, sharedDonorCaution } from '../stats/replicate-words.js';
import { sampleMeansSteps } from '../stats/sample-means.js';

/** The fewest samples a test compares each with itself of. */
const LEAST_PAIRS = 2;

/** How a caution names the option that counts donors: a test of samples pairs them by itself where they are in both groups. */
const COMPARE_SAMPLES = Object.freeze({ label: SAMPLES_LABEL, leastPairs: LEAST_PAIRS, pairsItself: true, options: field => ({ samples: field }) });

/**
 * Pages of cells as pages of one value a sample (`stats/sample-means.js`).
 *
 * @param {import('../shared/held-cells.js').Inputs} inputs - What the run reads of its cells
 * @param {Object[]} pages - `DataLayer.getDataForPages`'s, of a number
 * @param {string} field - The categorical field that names the samples
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<Array<Object & {samples: import('../stats/sample-means.js').PageSamples}>>}
 */
export async function pagesOfSamples(inputs, pages, field, { signal = null } = {}) {
  const { codes, categories } = await inputs.field(field, { signal });
  const samples = { field, codes, missingCode: missingCategoryCode(codes), names: categories.map(categoryDisplayName) };
  const made = await finishStepsInSlices(sampleMeansSteps(pages, samples), { signal });
  if (made.every(({ values }) => values.length === 0)) throw runRefusal('samples-no-values', { field });
  return made;
}

/**
 * The donors the samples drawn are of, where they are fewer than the samples.
 *
 * @param {import('./data-layer.js').DataLayer} dataLayer
 * @param {ReadonlyArray<{series?: string, samples: import('../stats/sample-means.js').PageSamples}>} pages - As they are drawn
 * @param {{signal?: AbortSignal|null, inputs?: import('../shared/held-cells.js').Inputs}} [options] - `inputs`: a run's
 * @returns {Promise<import('../stats/replicate-checks.js').SharedDonors|null>}
 */
export async function donorsOfPages(dataLayer, pages, { signal = null, inputs = inputsNow(dataLayer) } = {}) {
  const { field } = pages[0].samples;
  const [{ codes, categories }, candidates] = await Promise.all([inputs.field(field, { signal }), dataLayer.readFieldsSamplesMayShare(field, { signal, inputs })]);
  // What is compared: the pages, or the parts each of them is split into, a sample once in each.
  const parts = [...new Set(pages.map((page, at) => page.series ?? at))];
  const inPart = parts.map((part, group) => [...new Set(pages.flatMap((page, at) => ((page.series ?? at) === part ? [...page.samples.codes] : [])))].map(sample => ({ sample, group })));
  const units = inPart.flat();
  return sharedDonorsOf({
    sampleCodes: codes, sampleNames: categories.map(categoryDisplayName), candidates,
    unitSample: units.map(({ sample }) => sample), unitGroup: units.map(({ group }) => group),
  });
}

/** What is said of tests of cells: each counted as a donor of its own. */
export const cautionOfCells = (/** @type {import('../stats/replicate-checks.js').GroupDonors|null} */ donors, /** @type {string[]} */ names) =>
  cellsOfDonorsCaution(donors, { names, compare: COMPARE_SAMPLES });

/** What is said of tests of samples: several of one donor counted as so many donors. */
export const cautionOfSamples = (/** @type {import('../stats/replicate-checks.js').SharedDonors|null} */ donors, /** @type {string} */ field) =>
  sharedDonorCaution(donors, { ...COMPARE_SAMPLES, samples: field, mostGroups: Infinity, paired: false });

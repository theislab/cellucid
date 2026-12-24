/**
 * @fileoverview Whether the samples a method tests between conditions are
 * each a donor of their own, for every method whose input names them
 * (`define-method.js`, `testedBetween`): said on the form's status line
 * before Run and among the run's notes, as what a correction's batches are
 * alike is (`batches-alike.js`).
 *
 * It is the one check and the one sentence of every test of samples: found
 * by `analysis/stats/replicate-checks.js`, said by its `replicate-words.js`,
 * of the fields whose names say they may hold the donors
 * (`utils/field-roles.js` `fieldsSamplesMayShare`).
 *
 * @module app/compute/samples-of-donors
 */

import { isCancellation } from '../../utils/abort.js';
import { missingCategoryCode, narrowCategoricalCodes } from '../../data/categorical-storage-contract.js';
import { sharedDonorsOf } from '../analysis/stats/replicate-checks.js';
import { sharedDonorCaution } from '../analysis/stats/replicate-words.js';
import { LEAST_SAMPLES } from '../analysis/stats/sample-design.js';
import { fieldsSamplesMayShare } from '../utils/field-roles.js';
import { labelingCandidates, nameShown } from './candidates.js';

/** A test compares two conditions. */
const CONDITIONS = 2;

/** The field's codes as the page stores one's, its missing marked as a field's are. */
const storedCodes = ({ values, names }) => narrowCategoricalCodes(values, names.length, 'Categorical codes');

/**
 * The caution of samples that are not each a donor of their own, or null.
 *
 * @param {Object} read
 * @param {any} read.state - The page's state (`obsData`)
 * @param {{field: string, label: string, values: Int32Array, names: string[]}} read.samples - The sample field, what the
 *   form calls its option, its codes at the run's cells (below 0: none) and its categories
 * @param {{values: Int32Array, compared: [number, number]}} read.condition - The condition's codes at the same cells, and
 *   the two compared
 * @param {ReadonlySet<string>} read.adjusted - The fields the test accounts for: donors among them are no strangers to it
 * @param {boolean} read.paired - Whether the test compares the conditions within each sample
 * @param {(field: any) => Promise<{values: Int32Array, names: string[]}|null>} read.codesOf - The codes of a field of the
 *   page at the run's cells, with its categories; null for one not to be read
 * @returns {Promise<{line: string, sentence: string, tone: 'warning'|'info'}|null>} `line`: a few words for the form's
 *   status line
 */
export async function samplesOfDonors({ state, samples, condition, adjusted, paired, codesOf }) {
  const mayShare = fieldsSamplesMayShare(labelingCandidates(state), samples.field);
  if (mayShare.length === 0 || mayShare.some(({ field }) => adjusted.has(field.key))) return null;
  const candidates = await Promise.all(mayShare.map(async ({ field, of }) => {
    // One that cannot be read says nothing: the run does not read it.
    const read = await codesOf(field.field).catch(error => { if (isCancellation(error)) throw error; return null; });
    return read === null ? null : { field: field.shown, of, codes: storedCodes(read), categories: read.names };
  }));
  // Each unit of the test: a sample's cells of one of the two conditions, at 2 × the sample's code + the condition's place.
  const held = new Uint8Array(CONDITIONS * samples.names.length);
  const sampleCodes = storedCodes(samples);
  const none = missingCategoryCode(sampleCodes);
  for (let cell = 0; cell < samples.values.length; cell++) {
    const side = condition.compared.indexOf(condition.values[cell]);
    if (samples.values[cell] >= 0 && side >= 0) held[CONDITIONS * samples.values[cell] + side] = 1;
    // A cell the test leaves out says nothing of its sample's donor.
    else sampleCodes[cell] = none;
  }
  const units = Array.from(held.keys()).filter(at => held[at] === 1);
  const caution = sharedDonorCaution(sharedDonorsOf({
    sampleCodes, sampleNames: samples.names, unitSample: Int32Array.from(units, at => Math.floor(at / CONDITIONS)), unitGroup: Uint8Array.from(units, at => at % CONDITIONS),
    candidates: candidates.filter(candidate => candidate !== null),
  }), { samples: nameShown(state, samples.field), label: samples.label, options: () => ({}), leastPairs: LEAST_SAMPLES, mostGroups: CONDITIONS, paired });
  return caution === null ? null : { line: caution.label, sentence: caution.value, tone: caution.tone };
}

/**
 * @fileoverview What is said when the samples of a test are not what its
 * p-values take them for: several of one donor, cells counted as if each were
 * a donor (`replicate-checks.js`), the samples of one group far less deep
 * than another's (`pseudobulk.js`), or so few donors that a test of two
 * responses names more wrong genes than its p-values say. Each
 * caution is one sentence for a person and an agent alike, with the options
 * that answer it where there are some.
 *
 * @module analysis/stats/replicate-words
 */

import { countNoun, formatCount, formatCountOf, formatNamesTogether, formatSignificant } from '../../../utils/format-units.js';
import { fewDonorsDoubt } from './sample-design-words.js';

/**
 * @typedef {Object} ReplicateCaution
 * @property {string} label - A word or two
 * @property {string} value - What it is, why it matters and what to do
 * @property {'warning'|'info'} tone - `warning`: the p-values are not to be trusted as they stand
 * @property {{label: string, options: Object}|null} use - The options that answer it, and their button
 */

/**
 * From how many times fewer molecules a group's samples hold on, a test of
 * log-CPM (limma-trend) says so: it holds its error rate up to about this
 * ratio and loses it beyond. The test of counts (edgeR's quasi-likelihood)
 * keeps it: developer doc 37.
 */
const UNEQUAL_DEPTH = 5;

/** Why what is `counted` of a donor is not so many donors. */
const alike = (of, counted) => `Cells of one ${of} are alike, so counting ${counted} makes the p-values too small.`;
/** The same along a number that differs within each donor: what the donors differ by hides its change, or passes for it. */
const alikeAlong = of => `Cells of one ${of} are alike, so its samples are no separate ${of}s: the p-values can be too large or too small.`;
/** Why donors cannot be compared where a group has one. */
const singleDonor = of => `One group holds a single ${of}, so no test can tell its difference from the ${of}'s own.`;

/** The label of a comparison that could have been paired. */
const PAIRS_NOT_USED = 'Pairs not used';

/**
 * Samples of one donor tested as so many donors, or donors with a sample in
 * each group compared as if they were different people.
 *
 * @param {import('./replicate-checks.js').SharedDonors|null} shared
 * @param {Object} form
 * @param {string} form.samples - The field the samples were read from
 * @param {string} form.label - What the analysis's form calls the option that names it
 * @param {(field: string, paired: boolean, without: string[]) => Object} form.options - The options that test the donors of
 *   `field`, `paired` where every donor is in every group, `without` the fields that cannot be adjusted for then
 * @param {number} form.leastPairs - The fewest pairs its paired test takes
 * @param {number} form.mostGroups - The most groups its paired test takes
 * @param {boolean} form.paired - The test was paired by sample
 * @param {boolean} [form.pairsItself] - The test pairs what can be by itself: there is no option of it to name
 * @returns {ReplicateCaution|null}
 */
export function sharedDonorCaution(shared, { samples, label, options, leastPairs, mostGroups, paired, pairsItself = false }) {
  if (shared === null) return null;
  const { field, of, example, asSamples: { without, follows = null, blocked } = { without: [], follows: null, blocked: null } } = shared;
  const pairs = follows === null ? shared.pairedAcross >= 2 && shared.pairedAcross <= mostGroups && shared.donors >= leastPairs : shared.donors >= leastPairs;
  const counts = `The ${formatCountOf(shared.samples, 'sample')} (${samples}) are of ${formatCountOf(shared.donors, of)} (${field})`;
  const left = without.length === 0 ? '' : ` without ${formatNamesTogether(without)}`;
  const asPairs = pairsItself ? '' : ', paired';
  const use = { label: `Use ${field}${pairs ? asPairs : ''}${left}`, options: options(field, pairs, without) };
  if (shared.mostInOneGroup >= 2) {
    const why = `${counts}: ${formatNamesTogether(example.samples)} are all of ${example.donor}. ${follows === null ? alike(of, 'each of its samples') : alikeAlong(of)}`;
    const noRun = shared.donors < 2 ? `There is a single ${of}, so no test can tell a difference from the ${of}'s own.`
      : shared.fewestInAGroup < 2 ? singleDonor(of)
        : blocked === null ? (follows === null || pairs ? null : `${follows} differs within a ${of}, and following it within each needs at least ${formatCount(leastPairs)} ${of}s.`)
          : 'number' in blocked ? `${blocked.number} holds about as many values as a ${of} has cells, so it cannot be followed within each: read the p-values as too small.`
            : `With each ${of} counted once, this comparison leaves no model to fit: read the p-values as too small.`;
    return {
      label: `Samples of one ${of}`, tone: 'warning',
      value: `${why} ${noRun ?? `${label} should be ${field}${follows === null ? '' : `, paired, which follows ${follows} within each ${of}`}${without.length === 0 ? '' : `, and ${formatNamesTogether(without)}, which ${without.length === 1 ? 'differs' : 'differ'} within a ${of}, not adjusted for`}.`}`,
      use: noRun === null ? use : null,
    };
  }
  if (!pairs || paired || blocked !== null) return null;
  return {
    label: PAIRS_NOT_USED,
    value: `${counts}, each with a sample in ${shared.pairedAcross === 2 ? 'either' : 'every'} group. ${label} set to ${field}${asPairs}${left}${asPairs === '' && left === '' ? '' : ','} compares each ${of} with itself, which finds more.`,
    tone: 'info',
    use,
  };
}

/**
 * Donors with cells in both groups, compared as if each were two people: a
 * paired test compares each with itself. Said where more of them are in both
 * than in one, whom that test leaves out, and by several fits for the one
 * with the most pairs. `sharedDonorCaution` says the same of donors whose
 * samples have names of their own.
 *
 * @param {ReadonlyArray<{paired: boolean, inBoth: number, samples: ReadonlyArray<number>}>} fits - Each fit: whether it was
 *   paired, how many donors have a sample in both groups (of more than two: in several), and each group's samples
 * @param {Object} form
 * @param {string} form.field - The field that names the donors
 * @param {string} form.label - What the form calls pairing
 * @param {number} form.leastPairs - The fewest pairs its paired test takes
 * @param {Object} form.options - The options that pair them
 * @returns {ReplicateCaution|null}
 */
export function unusedPairsCaution(fits, { field, label, leastPairs, options }) {
  const inOne = ({ inBoth, samples }) => (samples.length === 2 ? samples[0] + samples[1] - 2 * inBoth : Math.max(...samples) - inBoth);
  const pairs = Math.max(0, ...fits.filter(fit => !fit.paired && fit.inBoth >= leastPairs && fit.inBoth > inOne(fit)).map(({ inBoth }) => inBoth));
  if (pairs === 0) return null;
  const where = fits[0].samples.length === 2 ? 'both groups' : 'several groups';
  return {
    label: PAIRS_NOT_USED,
    value: `${fits.length === 1 ? '' : 'Up to '}${formatCountOf(pairs, 'sample')} (${field}) are in ${where} and tested as if each were several. ${label} compares each with itself, which finds more.`,
    tone: 'info',
    use: { label: 'Pair them', options },
  };
}

/** The label of `leftUnpairedCaution`. */
export const LEFT_UNPAIRED = 'Samples with no pair';

/**
 * Samples a paired test left out for being in one group only, or for having
 * one value of the number, where keeping them finds more: from more of them
 * than pairs on. With fewer, a donor's own level taken out gene by gene is
 * worth more than their samples (developer doc 37).
 *
 * @param {{paired: boolean, pairs?: number, unpaired?: number, test: string}} replicates - A comparison's
 * @param {{label: string, options: Object, number?: string|null}} form - What the form calls keeping them, and the options
 *   that do; `number`: the one followed
 * @returns {ReplicateCaution|null}
 */
export function leftUnpairedCaution({ paired, pairs = 0, unpaired = 0, test }, { label, options, number = null }) {
  if (!paired || unpaired <= pairs || test !== 'limma-trend') return null;
  return {
    label: LEFT_UNPAIRED,
    value: `${formatCountOf(unpaired, 'sample')} ${number === null ? 'in one group' : `with one value of ${number}`} only are left out, more than the ${formatCountOf(pairs, 'pair')} tested. With ${label} they count too, and the samples of a donor share one correlation over the genes, which finds more where pairs are few.`,
    tone: 'info',
    use: { label: 'Keep them', options },
  };
}

/**
 * Cells tested as so many observations where they are of several donors: a
 * warning where no donor is in two of the groups, whose difference is then
 * one between donors as well.
 *
 * @param {import('./replicate-checks.js').GroupDonors|null} found
 * @param {Object} form
 * @param {string[]} form.names - The groups, in the order they were counted
 * @param {{label: string, options: (field: string, paired: boolean) => Object, leastPairs: number, pairsItself?: boolean}|null} form.compare -
 *   The option of the analysis that tests the donors, as `sharedDonorCaution` takes it; null where it has none
 * @returns {ReplicateCaution|null}
 */
export function cellsOfDonorsCaution(found, { names, compare }) {
  if (found === null) return null;
  const { field, of, donors, inGroup, inSeveral, whole = null } = found;
  const two = names.length === 2;
  // Of how many, where genes are read for no cell of some of them.
  const ofThem = group => (whole === null ? formatCountOf(inGroup[group], of) : `${formatCount(inGroup[group])} of its ${formatCountOf(whole.inGroup[group], of)}`);
  const counts = two
    ? `The cells ${whole === null ? '' : 'read '}of ${names[0]} are of ${ofThem(0)}, those of ${names[1]} of ${whole === null ? formatCount(inGroup[1]) : ofThem(1)} (${field})`
    : `The cells ${whole === null ? '' : 'read '}are of ${whole === null ? formatCountOf(donors, of) : `${formatCount(donors)} of ${formatCountOf(whole.donors, of)}`} (${field})`;
  const shared = `${inSeveral === 0 ? 'none' : formatCount(inSeveral)} of them in ${two ? 'both' : 'two groups or more'}`;
  const said = {
    label: 'Cells as replicates',
    value: `${counts}, ${shared}. ${alike(of, 'each cell')}`,
    tone: /** @type {'warning'|'info'} */ (inSeveral === 0 || whole !== null ? 'warning' : 'info'),
    use: null,
  };
  if (Math.min(...inGroup) < 2) return { ...said, value: `${said.value} ${singleDonor(of)}` };
  if (compare === null) return said;
  const pairs = inSeveral === donors && donors >= compare.leastPairs;
  const how = pairs ? `${field}${compare.pairsItself ? '' : ', paired'}` : field;
  return {
    ...said,
    value: `${said.value} ${compare.label} set to ${how}${how === field ? '' : ','} compares the ${of}s.`,
    use: { label: `Use ${how}`, options: compare.options(field, pairs) },
  };
}

/**
 * Groups whose samples hold very different numbers of molecules: of several
 * fits, the one where they differ most speaks for all.
 *
 * @param {ReadonlyArray<{depths: ReadonlyArray<number|null>|null, category: string|null}>} fits - Each fit's median library
 *   size by group (`pseudobulkLimma`'s model; a group's null: not compared), null of no counts, with the category it is of
 * @param {Object} of
 * @param {ReadonlyArray<string>} of.names - The groups
 * @param {string} of.test - The test the samples were given
 * @param {Object} of.options - The options that test the counts themselves
 * @returns {ReplicateCaution|null}
 */
export function unequalDepthCaution(fits, { names, test, options }) {
  if (test !== 'limma-trend') return null;
  const spreads = fits.flatMap(({ depths, category }) => {
    const held = (depths ?? []).flatMap((depth, group) => (depth === null ? [] : [{ depth, name: names[group] }])).sort((a, b) => a.depth - b.depth);
    return held.length < 2 ? [] : [{ category, low: held[0], high: held[held.length - 1], ratio: held[held.length - 1].depth / held[0].depth }];
  }).filter(({ ratio }) => ratio >= UNEQUAL_DEPTH);
  if (spreads.length === 0) return null;
  const { category, low, high, ratio } = spreads.reduce((most, spread) => (spread.ratio > most.ratio ? spread : most));
  const times = `${ratio >= 10 ? formatCount(Math.round(ratio)) : formatSignificant(ratio, 2)} ${countNoun(ratio, 'time')}`;
  return {
    label: 'Unequal depth',
    value: `${category === null ? 'Samples' : `In ${category}, samples`} of ${low.name} hold ${times} fewer molecules than those of ${high.name} (medians ${formatCount(Math.round(low.depth))} and ${formatCount(Math.round(high.depth))})${spreads.length < 2 ? '' : `, and ${formatCountOf(spreads.length - 1, 'other category', 'other categories')} ${countNoun(spreads.length - 1, 'is', 'are')} alike`}. ` +
      'limma-trend takes the groups to be about as deep, so many of its genes may be false. edgeR\'s quasi-likelihood weighs each sample by its counts; it takes longer.',
    tone: 'warning',
    use: { label: 'Use quasi-likelihood', options },
  };
}

/**
 * Two responses compared by few donors: more of the genes found are wrong
 * than an adjusted p says.
 *
 * @param {{donors: {whole: number, part: number}|null, samples: ReadonlyArray<number>, model: {samples: number, columns: number}}} replicates
 * @returns {ReplicateCaution|null}
 */
export function fewDonorsCaution(replicates) {
  const doubt = fewDonorsDoubt(replicates, replicates.model);
  return doubt === null ? null : { label: 'Few donors', value: `${doubt.line}. ${doubt.words}`, tone: 'warning', use: null };
}

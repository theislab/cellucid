/**
 * Why an analysis has no result to give of the data it was given: every such
 * end of a run, by its code, with the sentence a person reads, which says
 * what to do. A run throws them through `runRefusal`; what a fit or a kernel
 * refuses (a `KernelRefusal`: `numerics/refusal.js`) takes its sentence here
 * too (`saidRefusal`).
 *
 * The data decide these: a group without cells, a gene list the matrix holds
 * nothing of, samples that all say the same. An error of any other code out
 * of a run is a fault of Cellucid's own
 * (`tests/analysis-awkward-data.test.mjs` runs every analysis on such data
 * and takes no other end).
 *
 * The first sentence says what is the matter in a few words, with no name
 * of the data: it is what the line above Run and a failed run's card have
 * room for in the narrowest sidebar (`utils/sentences.js`), the rest behind
 * their (i).
 *
 * A name out of the data is marked (`quoteName`), since an agent reads the
 * sentence too.
 *
 * @module analysis/shared/run-refusals
 */

import { TMM_REFUSALS } from '../../../numerics/linear-models/edger.js';
import { LIMMA_REFUSALS } from '../../../numerics/linear-models/limma.js';
import { DISPERSION_REFUSALS } from '../../../numerics/linear-models/nb-dispersion.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { ContractError } from '../../../utils/errors.js';
import { formatCount, formatCountOf } from '../../../utils/format-units.js';
import { PLACES } from '../../../words/place-names.js';
import { listNames, namedError, plainSentence, quoteName } from '../../actions/targets/names.js';
import { OTHER_MODALITY_LINE, oneModalityText } from '../../utils/other-modality.js';
import { fitNumber } from '../stats/pseudobulk-words.js';
import { DESIGN_SENTENCES, withoutValueSaid } from '../stats/sample-design-words.js';
import { READ_MORE, describeGroupsInGeneSample, describeGroupsUnread } from './gene-sample-cells.js';

/** `N has` or `N have`: how many of what was named. */
const have = count => `${formatCount(count)} ${count === 1 ? 'has' : 'have'}`;

/** `of donor with 10 cells or more`: the samples a design counts. */
const enough = (field, least) => `of ${quoteName(field)} with ${formatCountOf(least, 'cell')} or more`;

/** ` read` of what is too few only among the cells genes are read for: every open cell holds enough. */
const isRead = read => (read === null ? '' : ' read');

/** The way out of too few samples: genes read for more cells where that is what they lack, else the choice given. */
const wayOut = (read, choice) => (read === null ? choice : describeGroupsInGeneSample(read.groups, read.sample));

/** The values are too large for a variance. */
const tooLarge = () => 'No variance is finite. No gene has one over the samples: the values are too large, or not numbers. Choose another expression matrix.';

/** @type {Readonly<Record<string, (facts: Record<string, any>) => string>>} */
const RUN_REFUSALS = Object.freeze({
  // What Run says before it starts, where the choice changed since.
  'analysis-run-blocked': ({ reason }) => reason,
  'analysis-not-categorical': ({ field }) => `No categories to compare. ${quoteName(field)} holds none: choose a field of categories.`,
  'analysis-groups-empty': ({ field, unread = [], sample = null }) => (unread.length === 0
    ? `No cells in these groups. None of the chosen cells is of a chosen group of ${quoteName(field)}: choose other groups, or more cells.`
    : `No cell of these groups is read. ${describeGroupsUnread(unread, sample)} ${READ_MORE}.`),
  'analysis-no-genes': ({ matrix }) => `No genes to test. ${quoteName(matrix)} holds none: choose another expression matrix, or open a dataset with gene expression.`,
  'analysis-no-genes-to-test': () => 'No genes left to test. The gene filters leave none: clear Exclude genes or Only genes in.',
  'analysis-genes-not-in-matrix': ({ matrix }) => `No such genes here. None of those asked for is in ${quoteName(matrix)}: choose other genes, or another expression matrix.`,
  // Of names the matrix read has no gene of (`utils/other-modality.js` `otherModalityOf`).
  'genes-of-another-modality': ({ features, reader }) => `${OTHER_MODALITY_LINE} ${oneModalityText(features, reader)}`,

  'analysis-no-gene-tested': ({ samples = false }) => `No gene could be tested. ${samples
    ? 'The samples hold too little of each: test more genes, or turn Filter by expression off.'
    : 'None has a value in 2 cells or more of each group: choose larger groups, or another expression matrix.'}`,
  'analysis-no-values': ({ field, genes, fields }) => {
    const drawn = [...(genes ? ['genes'] : []), ...(fields ? ['fields'] : [])].join(' or ');
    return `No values to show. No chosen cell of a group of ${quoteName(field)} has a value of these ${drawn}: choose other ${drawn}, or ${genes ? 'another expression matrix' : 'other cells'}.`;
  },
  'variable-no-values': ({ variable, groupBy }) => (groupBy === ''
    ? `No values to show. No cell of the chosen pages has a value of ${quoteName(variable)}: choose other pages, or another variable.`
    : `No values to show. No cell of the chosen groups of ${quoteName(groupBy)} has a value of ${quoteName(variable)}: choose other groups, or another variable.`),
  'samples-no-values': ({ field }) => `No values to show. No cell with a value has a sample in ${quoteName(field)}: choose another field as Samples, or None.`,

  'correlation-too-few-cells': ({ page, cells }) => `Too few cells. ${quoteName(page)} has ${formatCountOf(cells, 'cell')} with both values, and a correlation needs at least 3: leave the page out, or choose other variables.`,

  'de-too-few-cells': ({ short, sample }) => (sample === null
    ? `Too few cells. ${short.map(({ name, used }) => `${quoteName(name)} has ${formatCount(used)}`).join(', ')} among the cells compared (Within), and each group needs at least 2: choose larger groups, or more cells.`
    : `Too few cells read. Each group needs at least 2 with gene values. ${describeGroupsInGeneSample(short, sample)}`),

  // Samples no model can be fit to (`stats/sample-design.js`; its facts: `stats/sample-design-words.js` `designRefusal`).
  'samples-few-samples': ({ field, least, needs, groups, read, without, label = 'Replicates' }) =>
    `Too few samples${isRead(read)}. Each group needs at least ${needs} ${enough(field, least)}; ${groups.map(({ name, samples }) => `${quoteName(name)} has ${formatCount(samples)}`).join(', ')}.${withoutValueSaid(without)} ${wayOut(read, `Choose another field (${label}), or lower Min cells per sample.`)}`,
  'samples-few-pairs': ({ field, least, pairs, groups, number = null, read, without, label = 'Replicates' }) =>
    `Too few pairs${isRead(read)}. A paired test needs at least 2 samples ${enough(field, least)} ${number !== null ? `at two values of ${quoteName(number)} or more` : groups === 2 ? 'in both groups' : 'in several groups'}, and ${have(pairs)}.` +
    `${withoutValueSaid(without)} ${wayOut(read, `Choose as ${label} the field of the donors who gave ${number === null && groups === 2 ? 'both' : 'several'}, or ${number === null ? 'turn Pair samples off' : 'lower Min cells per sample'}.`)}`,
  'samples-few-groups': ({ field, least, groups, read, without }) =>
    `Too few groups${isRead(read)}. At least 2 need 2 samples each ${enough(field, least)}, and ${have(groups)}.${withoutValueSaid(without)} ${wayOut(read, 'Compare others, or lower Min cells per sample.')}`,
  'samples-few-of-reference': ({ field, least, reference, samples, read, without }) =>
    `Too few samples${isRead(read)}. The reference needs at least 2 ${enough(field, least)}, and ${quoteName(reference)} has ${formatCount(samples)}.${withoutValueSaid(without)} ${wayOut(read, 'Choose another Reference, or lower Min cells per sample.')}`,
  'samples-few-of-number': ({ field, least, compared, samples, read }) =>
    `Too few samples${isRead(read)}. A number is followed over at least 3 ${enough(field, least)}, and ${have(samples)} a value of ${quoteName(compared)}. ${wayOut(read, 'Choose another number, or lower Min cells per sample.')}`,
  'samples-one-number': ({ compared, group }) => `One number in every sample. ${quoteName(compared)} does not change over ${group === null ? 'them' : `those of ${quoteName(group)}`}, so there is nothing to follow: choose another number.`,
  'samples-confounded': DESIGN_SENTENCES.confounded,
  'samples-saturated': DESIGN_SENTENCES.saturated,
  'samples-field-differs': DESIGN_SENTENCES['field-differs'],
  'samples-number-of-donors': DESIGN_SENTENCES['number-of-donors'],
  'samples-number-of-cells': DESIGN_SENTENCES['number-of-cells'],
  'samples-change-counts': ({ matrix }) => `This needs raw counts. A smallest change is tested of counts, and ${quoteName(matrix)} holds none: set Smallest change tested to 0, or choose a matrix of raw counts.`,
  'samples-quasi-likelihood-counts': ({ matrix }) => `This needs raw counts. edgeR's quasi-likelihood is a test of counts, and ${quoteName(matrix)} holds none: set Test to limma-trend, or choose a matrix of raw counts.`,
  'samples-responses-counts': ({ matrix }) => `This needs raw counts. Two responses are compared by a test of counts alone: of ${quoteName(matrix)}, which holds none, a response looks smaller where a gene is low, and passes for a difference. Choose a matrix of raw counts (Expression matrix); a file without one cannot answer this.`,
  'samples-no-category': ({ field, name, why }) => `No category can be tested. The first of ${quoteName(field)}, ${quoteName(name)}, says why. ${sentenceOf(why.code, why.facts)}`,

  // A map of the samples.
  'samples-map-few': ({ field, samples, unread = 0 }) => `Too few samples${unread === 0 ? '' : ' read'}. A map needs at least 3 of ${quoteName(field)} with enough cells, and there ${samples === 1 ? 'is' : 'are'} ${formatCount(samples)}: ${unread === 0
    ? 'choose more cells, another field (Samples), or a lower Min cells per sample.'
    : `genes are read for too few cells of ${formatCount(unread)} more. ${READ_MORE}.`}`,
  'samples-map-few-molecules': ({ field, samples, least }) => `Too few counts for a map. A map needs at least 3 of ${quoteName(field)} with ${formatCountOf(least, 'molecule')} or more, and there ${samples === 1 ? 'is' : 'are'} ${formatCount(samples)}: choose more cells, broader cell types, or another field (Samples).`,
  'samples-map-few-counts': () => 'Too few counts for a map. No gene has enough of them in enough samples (edgeR filterByExpr): choose broader cell types.',
  'samples-map-alike': () => 'The samples are all alike. Nothing they are compared by differs from one to another: choose other cells, or another expression matrix.',
  'samples-map-one-type': () => 'Only one cell type. Every chosen cell is of it, so the samples have no shares to compare: choose another field (Cell types), or more cells.',
  // Clones of T and B cells.
  'clones-no-cells': ({ clones, fields }) => `No cell to count. None of the chosen cells has a clone in ${quoteName(clones)}${fields.length === 0 ? '' : ` and a value of ${listNames(fields)}`}: choose more cells, or another field.`,
  'clones-few-cells': ({ least, most, group, sample }) =>
    `Too few cells. A sample counts from ${formatCountOf(least, 'cell')} with a clone, and the most any has is ${formatCount(most)}${group === null ? '' : `, of ${quoteName(group)}`}${sample === null ? '' : ` in ${quoteName(sample)}`}: choose broader Groups, or lower Min cells per sample.`,
  'samples-no-map': ({ name, why }) => `No map can be drawn. The first, ${quoteName(name)}, says why. ${sentenceOf(why.code, why.facts)}`,
  'samples-field-not-theirs': ({ name, why, sample, categories, samples }) => `It says nothing of samples. ${{
    differs: `The cells of ${quoteName(sample)} hold several values of ${quoteName(name)}`,
    same: `No two samples differ in ${quoteName(name)}`,
    many: `${quoteName(name)} has ${formatCountOf(categories, 'category', 'categories')} for ${formatCountOf(samples, 'sample')}, so it would seem to explain anything`,
  }[why]}: take it out of Fields.`,

  // The pseudobulk fit's own, and its linear models' (`numerics/linear-models`), said of its genes and samples.
  'pseudobulk-sample-no-counts': () => 'A sample has no counts. It holds none over any gene, so it has no library size: leave its cells out, or raise Min cells per sample.',
  'pseudobulk-sample-no-totals': () => 'A sample has no total counts. Its cells have none stored, so it has no library size: leave its cells out.',
  'pseudobulk-sample-no-counts-kept': () => 'A sample has no counts left. It has none in the genes the expression filter kept, so it has no library size: leave its cells out, or turn Filter by expression off.',
  'pseudobulk-filter-keeps-none': ({ cpmCutoff, samples }) =>
    `No gene passes the filter. Filter by expression (edgeR filterByExpr) asks for a CPM of ${fitNumber(cpmCutoff)} or more in ${formatCountOf(samples, 'sample')}: compare more samples, or turn it off.`,
  'pseudobulk-library-missing-values': () =>
    'Some genes have no value. Where a cell has none (NaN), its sample\'s counts do not add up to a library size: give the file an obs column of each cell\'s total count (total_counts), or compare cells that have a value of every gene.',
  'pseudobulk-no-gene-expressed': () => 'No gene is expressed here. The compared samples hold no counts of any: choose other groups, or another expression matrix.',
  'pseudobulk-no-gene-in-every-sample': ({ question }) =>
    `No gene is in every sample. edgeR's quasi-likelihood needs enough measured cells of a gene in each: ${question === 'responses' ? 'leave out the samples that measured other genes' : 'set Test to limma-trend, which takes each gene in the samples that measured it'}.`,
  [DISPERSION_REFUSALS.noRows]: ({ least }) => `Too few counts. No gene has ${formatCount(least)} over the samples to estimate a dispersion from: compare more cells.`,
  [LIMMA_REFUSALS.noCorrelation]: () => 'No gene pairs the samples. None tells how alike the samples of one donor are: turn Keep unpaired samples off, or compare more samples.',
  [LIMMA_REFUSALS.noPriorVariance]: () => 'No gene varies by sample. The samples taken for alike (those of a group; paired, what the pairs differ by) are the same in every gene, so there is no variance to test a difference against: choose another expression matrix, or other samples (Replicates).',
  [LIMMA_REFUSALS.noFiniteSigma]: tooLarge,
  [LIMMA_REFUSALS.priorDfUnknown]: tooLarge,
  [LIMMA_REFUSALS.noResidualDf]: () => 'Too few samples. No gene has more of them than the model has columns to estimate, so its variance is unknown: compare more samples, adjust for fewer fields, or turn Pair samples off.',
  [LIMMA_REFUSALS.trendKnotsAtBoundary]: ({ side }) =>
    `No trend can be fitted. Too many genes share the ${side === 'left' ? 'lowest' : 'highest'} mean for limma to fit its trend of the variances: turn Filter by expression on, or test fewer such genes.`,
  [TMM_REFUSALS.notCounts]: () => `These are not counts. The samples' sums are negative, or not numbers: choose a matrix of raw counts, or say in ${PLACES.dataMapping.name} that this one holds none.`,
  [TMM_REFUSALS.libraryNotPositive]: () => 'A sample has no counts. Its library size would be 0: leave its cells out, or raise Min cells per sample.',

  'composition-no-cells': ({ fields }) => `No cells to count. No chosen cell has a category of ${listNames(fields)}${fields.length > 1 ? ' at once' : ''}: choose other fields, or more cells.`,
  'analysis-reference-no-cells': ({ field, reference }) => `No cells of ${quoteName(reference)}. It is the reference the other categories of ${quoteName(field)} are compared with, and no cell counted is of it: choose another Reference, or more cells.`,
  'composition-paired-conditions': ({ field, conditions, ranks }) => (conditions < 2
    ? `One condition. A paired test compares each sample with itself, and the chosen cells hold ${formatCountOf(conditions, 'condition')} of ${quoteName(field)}: choose more cells, or turn Pair samples off.`
    : `Not two conditions. ${ranks} pairs two, and the chosen cells hold ${formatCountOf(conditions, 'condition')} of ${quoteName(field)}: choose another Test, or the cells of two conditions (a page of them).`),
  'composition-paired-too-few-samples': ({ field, least, samples, conditions, number = null }) => `Too few pairs. A paired test needs at least ${formatCountOf(least, 'sample')} of ${quoteName(field)} with ${number === null ? `cells in ${conditions === 2 ? 'both conditions' : 'two conditions or more'}` : `two values or more of ${quoteName(number)}`}, and ${have(samples)}: choose as Samples the field of the donors who gave them, or turn Pair samples off.`,

  'signature-no-scores-read': () => 'No scores to read. Gene signature reads the scores Compute makes, and this page reads none yet: open a dataset first.',
  'signature-not-scored': ({ set }) => `Not scored yet. ${quoteName(set)} has no score in this dataset: run Gene signature, which scores it first.`,

  'compare-too-few': ({ count }) => `Nothing to compare yet. ${count === 0 ? 'No result is there' : 'One comparison is there'}: run Marker genes, Differential expression or Enrichment, then this.`,
  'compare-many-numbers': ({ refused }) => `No colors in common. One heatmap is of one number, and ${refused}: draw two against each other, or choose results of one number.`,
  'enrichment-no-source': ({ title }) => `Nothing to read yet. ${title} has no result: run it first.`,
  'enrichment-ranking-flat': ({ column }) => `The genes have no order. Every gene of ${quoteName(column)} has the value 0: rank by another value, or leave the group out.`,
});

/** Whether a run may end by `code` for the data it was given. */
export const isRunRefusal = code => Object.hasOwn(RUN_REFUSALS, code);

/** The marked sentence of `code`, of these facts. */
function sentenceOf(code, facts) {
  if (!isRunRefusal(code)) throw new ContractError('analysis-refusal-worded', `No analysis words the refusal "${code}" (shared/run-refusals.js)`);
  return RUN_REFUSALS[code](facts);
}

/**
 * The refusal of a run whose data cannot give its result, to throw.
 * @param {string} code - One of `RUN_REFUSALS`
 * @param {Record<string, any>} [facts] - What its sentence says of the data
 * @returns {RangeError & {code: string, marked: string}}
 */
export const runRefusal = (code, facts = {}) => namedError(RangeError, code, sentenceOf(code, facts));

/**
 * What `runRefusal` says, for the line above Run, which says why before a run.
 * @param {string} code
 * @param {Record<string, any>} [facts]
 * @returns {string}
 */
export const refusalSentence = (code, facts = {}) => plainSentence(sentenceOf(code, facts));

/**
 * Why a run of options that are all chosen cannot start, as a form gives it to
 * its line at Run (`_getRunBlocker`): what needs correcting, which the line
 * warns of. A sentence alone is what is still to choose, to read or to run
 * first, which it says in its muted tone.
 * @param {string} sentence
 * @returns {{asSet: string}}
 */
export const refusedAsSet = sentence => ({ asSet: sentence });

/**
 * What a fit or a kernel refused, as the run's refusal; any other error as it is.
 * @param {unknown} error
 * @param {Record<string, any>} [facts] - What the run knows of it besides the refusal's own facts
 * @returns {unknown}
 */
export const saidRefusal = (error, facts = {}) => (error instanceof KernelRefusal && isRunRefusal(error.code) ? runRefusal(error.code, { ...error.facts, ...facts }) : error);

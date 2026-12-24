/**
 * @fileoverview What a differential expression result says of itself: what was
 * compared, how it was tested and what the model holds, for its title, its
 * Statistics, the history's step and an agent's read alike. A result is read
 * by its question (`summary.question`): two groups, any difference among
 * several, the change with a number, or how one response differs from
 * another. A run of several comparisons (`differential-parts.js`) is said as
 * a whole, or by the one shown.
 *
 * Words only: no number of a result depends on them.
 *
 * @module analysis/stats/differential-words
 */

import { CORRECTION_LABELS, P_CONVENTION_LABELS, TEST_METHOD_LABELS } from '../options/marker-options.js';
import { describeValues } from '../../../data/expression-words.js';
import { againstReference, eachOverReference, overReference, versusReference } from '../../../words/over-reference.js';
import { PLACES, placePath } from '../../../words/place-names.js';
import { formatCount, formatCountOf, formatNames, formatPercent } from '../../../utils/format-units.js';
import { upperFirst } from '../../../utils/text-case.js';
import { describePseudobulkModel, describePseudobulkNormalisation, filterWords } from './pseudobulk-words.js';
import { commonOfParts } from './differential-parts.js';
import { LEAST_SAMPLES } from './sample-design.js';
import { atSeveralValues, designLeftOutWords, donorsSaid, donorsWords, tooFewWords } from './sample-design-words.js';
import { READ_MORE, describeSamplesUnread, lacksSamples, samplesText, samplesTogether } from '../shared/gene-sample-cells.js';

/** @typedef {Object} DifferentialSummary - A comparison's summary (`across-samples.js`, `multi-variable-analysis.js`) */

/** A test of the samples as a result's Statistics name it: what fits them, then the test of one coefficient, and of several. */
const SAMPLE_TEST_NAMES = Object.freeze({
  'limma-trend': Object.freeze({ fit: 'Pseudobulk limma', one: 'moderated t-test', several: 'moderated F-test' }),
  'quasi-likelihood': Object.freeze({ fit: 'Pseudobulk edgeR', one: 'quasi-likelihood F-test', several: 'quasi-likelihood F-test' }),
});
/** What fits the samples' counts, by the test: the change is its own. */
const FITTED_BY = Object.freeze({ 'limma-trend': 'limma', 'quasi-likelihood': 'edgeR glmQLFit' });

/** Whose response is read against whose: "in CD14+ Monocytes less that in CD4 T cells". */
const lessWords = ({ categories: [first, second] }, quote = name => name) => `in ${quote(first)} less that in ${quote(second)}`;
/**
 * Why the log1p of a matrix's values is undone, by what says that they are logged (`foldChange.by`); of a run that
 * logged them itself, nothing: its values say it.
 */
const UNDONE_BECAUSE = Object.freeze({
  values: 'shown by the values',
  record: 'recorded in the file',
  assumed: 'assumed, as scanpy does: the file does not say',
  set: `set in ${PLACES.dataMapping.name}`,
  chosen: 'as chosen',
});
/** Why the means are of the values as stored, where that is known. */
const STORED_BECAUSE = Object.freeze({
  values: 'they are not logged',
  negative: 'some are below 0, which the log1p of a count never is',
  set: `set to As stored in ${PLACES.dataMapping.name}`,
});

/** A log1p's base and why it is undone, in brackets; "" of a run's own. */
const undoneWords = ({ base, by }) => (by === 'run' ? '' : ` (base ${base ?? 'e'}, ${UNDONE_BECAUSE[by]})`);

/** What a result's log2FoldChange is, as its Statistics (`name`) and its `about` say it, by its mode. */
const CHANGES = Object.freeze({
  log1p: ({ foldChange }) => ({ name: `Undo log1p${undoneWords(foldChange)}`, about: `of the means after undoing log1p${undoneWords(foldChange)}` }),
  stored: ({ foldChange: { by } }) => ({
    name: 'As stored',
    about: `the log2 ratio of the means of the values as tested, no log1p undone: ${STORED_BECAUSE[by] ?? 'no fold change of expression where they are logged'}`,
  }),
  log2cpm: ({ question, number, responses, replicates: { test } }) => ({
    groups: () => ({ name: `Group coefficient of log2-CPM (${FITTED_BY[test]})`, about: `the group coefficient of the samples' log2-CPM (${FITTED_BY[test]}; paired: within donors)` }),
    any: () => ({ name: `Highest less lowest group, log2-CPM (${FITTED_BY[test]})`, about: `the group highest in the model less the one lowest, in the samples' log2-CPM (${FITTED_BY[test]})` }),
    number: () => ({ name: `For one more of ${number}, log2-CPM (${FITTED_BY[test]})`, about: `the change of the samples' log2-CPM for one more of ${number} (${FITTED_BY[test]})` }),
    responses: () => ({ name: `Difference of two changes in log2-CPM (${FITTED_BY[test]})`, about: `the change of the samples' log2-CPM${number === null ? '' : ` for one more of ${number}`} ${lessWords(responses)} (${FITTED_BY[test]}, the interaction); the change in each category is that of its own samples${number === null ? ', a donor in both groups there compared with itself' : ''}` }),
  })[question](),
  difference: ({ question, number }) => (question === 'any'
    ? { name: 'Highest less lowest group, as stored', about: 'the group highest in the model less the one lowest, in the values as stored: a difference, not a fold change' }
    : { name: `For one more of ${number}, as stored`, about: `the change of the samples' mean for one more of ${number}, in the values as stored: a difference, not a fold change` }),
});

/**
 * The cells the groups were kept to, a clause after what was compared:
 * "within T cell of cell_type", "within the visible cells of T cell of
 * cell_type"; "" of every cell.
 *
 * @param {{within: import('./across-samples.js').DifferentialScope|null}} summary
 * @param {(name: string) => string} [quote]
 */
const withinWords = ({ within }, quote = name => name) => {
  if (within === null) return '';
  const { visible, page, field, categories } = within;
  const of = page !== undefined ? quote(page) : field !== undefined ? `${formatNames(categories.map(quote))} of ${quote(field)}` : null;
  return `within ${[visible ? 'the visible cells' : null, of].filter(part => part !== null).join(' of ')}`;
};

/** Whether a comparison is of a group with the reference, in the one model of all of them. */
const isOverReference = ({ replicates }) => replicates?.beside !== undefined;

/**
 * What a comparison compared: "T cells vs rest", "Salmonella over Control"
 * (the reference's), "Any difference in stage", "Change with age", "stim vs
 * ctrl, CD14+ Monocytes less CD4 T cells".
 */
export function contrastTitle(summary) {
  return {
    groups: () => (isOverReference(summary) ? overReference(summary.groupAName, summary.groupBName) : versusReference(summary.groupAName, summary.groupBName)),
    any: () => `Any difference in ${summary.compared}`,
    number: () => `Change with ${summary.number}`,
    responses: () => `${summary.number === null ? versusReference(...summary.responses.between) : `Change with ${summary.number}`}, ${summary.responses.categories.join(' less ')}`,
  }[summary.question]();
}

/** A group of a test of two responses: one of the two sides, in one of the two categories. */
export const responseGroup = (side, category) => `${side}, ${category}`;

const withScope = (title, summary) => (summary.within === null ? title : `${title}, ${withinWords(summary)}`);

/** What a comparison is of, as its title says it: what it compared, with the cells it was kept to. */
export const comparisonTitle = summary => withScope(contrastTitle(summary), summary);

/** What a run is of, as its title says it: its comparison, or with a reference every other group's: "Each condition over Control"; of two groups the one there is. */
export function runTitle({ summary, reference }) {
  if (reference === undefined) return comparisonTitle(summary);
  const others = summary.groups.filter(({ name }) => name !== reference);
  return withScope(others.length === 1 ? versusReference(others[0].name, reference) : upperFirst(eachOverReference(summary.compared, reference)), summary);
}

/** What a change is called on an axis, in a column (and before a cutoff), and in a file, by its mode; a fold change by any other. */
const CHANGE_NAMES = Object.freeze({
  difference: Object.freeze({ axis: 'Difference', short: 'Difference', cutoff: '|difference|', file: 'difference', row: 'difference' }),
  // The values may be logged: a ratio is named for what it is, and not called what it may not be.
  stored: Object.freeze({ axis: 'log2 ratio of the means', short: 'log2 ratio', cutoff: '|log2 ratio|', file: 'log2_ratio_of_means', row: 'log2_ratio_of_means' }),
});
const FOLD_CHANGE = Object.freeze({ axis: 'log2 fold change', short: 'log2FC', cutoff: '|log2FC|', file: 'logfoldchanges', row: 'log2_fold_change' });

/**
 * What a run's change is called: `axis` in full, `short` in a column, `cutoff`
 * before a cutoff of its size, `file` a file's column (scanpy's name where it
 * is scanpy's number), `row` a column of the rows an agent reads.
 *
 * @param {{mode: string}} foldChange
 * @returns {{axis: string, short: string, cutoff: string, file: string, row: string}}
 */
export const changeNames = ({ mode }) => (Object.hasOwn(CHANGE_NAMES, mode) ? CHANGE_NAMES[mode] : FOLD_CHANGE);

/** @typedef {import('../operations/gene-statistics.js').FoldChange} FoldChange */

/** What a change of two groups' means is, as an `about` says it. @param {FoldChange} foldChange */
export const aboutChange = foldChange => CHANGES[foldChange.mode]({ foldChange }).about;

/** The same as a result's Statistics name it. @param {FoldChange} foldChange */
export const changeName = foldChange => CHANGES[foldChange.mode]({ foldChange }).name;

/**
 * What the change a run tested is called: of two responses it is a difference of two changes, whatever each is of.
 *
 * @param {{question: string, foldChange: {mode: string}}} summary
 * @returns {ReturnType<typeof changeNames>}
 */
export const changeNamesOf = ({ question, foldChange }) => (question === 'responses' ? CHANGE_NAMES.difference : changeNames(foldChange));

/**
 * What a run's step and its methods text say of the change, a clause of its
 * own: that a log1p was undone and why, or that none was; none where the
 * values or the test say it (the run's own log1p, a model's change).
 *
 * @param {FoldChange} foldChange
 * @returns {string[]}
 */
export function changeTaken(foldChange) {
  if (foldChange.mode === 'stored') return ['change: the log2 ratio of the means'];
  return foldChange.mode === 'log1p' && foldChange.by !== 'run' ? [`fold change after undoing log1p${undoneWords(foldChange)}`] : [];
}

/** Where a person says how a matrix's values are written. */
const setValues = to => `set Values to ${to} in ${placePath(PLACES.session, PLACES.dataMapping)}`;

/**
 * What a person should know of the change shown where it may not be the fold
 * change asked for, as a caution (`replicate-words.js`): of values taken for
 * logged ones though nothing says it, or a ratio of means no log1p was undone
 * of. Null where something says what the values are.
 *
 * @param {{foldChange: FoldChange, values: import('../../../data/expression-transform.js').ValuesRecord|null}} run - `values`:
 *   what the analysis made of the matrix's before it tested them, null: as stored
 * @returns {import('./replicate-words.js').ReplicateCaution|null}
 */
export function changeCaution({ foldChange: { mode, by }, values }) {
  const say = value => ({ label: 'Fold change', tone: 'info', use: null, value });
  if (mode === 'log1p' && by === 'assumed') {
    return say('The file does not say whether the values tested are logged. They are not counts, so they were taken for logged ones, as scanpy takes them: '
      + `the fold change undoes a log1p in base e. If you know which it is, ${setValues('log1p or As stored')} and run again.`);
  }
  if (mode !== 'stored' || by === 'values' || by === 'set') return null;
  if (values?.log1p === true) {
    return say('The change is the log2 ratio of the means of the log1p values tested, which is no fold change: run again with Fold change from on Automatic.');
  }
  return say(`The change is the log2 ratio of the means of the values as stored${by === 'negative' ? `: ${STORED_BECAUSE.negative}` : ''}. `
    + `If they are logged, that is no fold change: ${setValues('log1p')} and run again with Fold change from on Automatic.`);
}

/**
 * What a form says, behind its values line, of the change a run would report
 * of values as the matrix stores them: whether a log1p is undone, and why.
 * `short` in place of what the line itself says, where the values are logged,
 * and that it is assumed where nothing says it. Null of values the run logs,
 * and where the matrix's were not read.
 *
 * @param {FoldChange} foldChange
 * @returns {{short: string|null, detail: string}|null}
 */
export function changeAhead(foldChange) {
  const { mode, by } = foldChange;
  if (by === 'run' || by === null) return null;
  if (mode === 'stored') {
    return { short: null, detail: `The change is the log2 ratio of their means, no log1p undone${STORED_BECAUSE[by] === undefined ? '' : `: ${STORED_BECAUSE[by]}`}.` };
  }
  if (by !== 'assumed') return { short: 'log1p', detail: `The fold change undoes their log1p${undoneWords(foldChange)}.` };
  return {
    short: 'log1p (assumed)',
    detail: 'The file does not say whether they are logged, so they are taken for logged ones, as scanpy takes them: the fold change undoes a log1p in base e. '
      + `If you know which it is, ${setValues('log1p or As stored')}.`,
  };
}

/**
 * What a gene's change is called where a plot, a table or a list shows it:
 * the axis, and what a change above and below 0 means (`down` null: a change
 * is only ever above it).
 *
 * @param {DifferentialSummary} summary
 * @returns {{axis: string, short: string, up: string, down: string|null}}
 */
export function changeWords({ question, foldChange, number }) {
  const { axis: what, short } = changeNames(foldChange);
  if (question === 'any') return { axis: `${what}, highest vs lowest`, short, up: 'Differs', down: null };
  if (question === 'number') return { axis: `${what} per 1 of ${number}`, short: `${short} per 1`, up: 'Rises', down: 'Falls' };
  if (question === 'responses') return { axis: `Difference in ${short}${number === null ? '' : ` per 1 of ${number}`}`, short: 'Difference', up: 'Higher', down: 'Lower' };
  return { axis: what, short, up: 'Up', down: 'Down' };
}

const samplesOf = (count, field) => `${formatCountOf(count, 'sample')} of ${field}`;

/** Each group's samples tested, of those its open cells hold (`shared/gene-sample-cells.js` `SamplesRead`), as the run recorded them. */
export const samplesReadOf = ({ samples, samplesOf, samplesUnread, unreadAt = null }) => samples.map((used, group) => ({ used, of: samplesOf[group], unread: samplesUnread[group], at: unreadAt?.[group] ?? null }));

/** How many samples were tested, after the cells they are of. */
const testedSamples = (replicates, group) => (replicates?.samples === undefined ? '' : `, ${samplesText([samplesReadOf(replicates)[group]])} tested`);

/** The names of the groups a comparison has, by place; none of a number's cells. */
export const groupNames = ({ question, groups, groupAName, groupBName }) => (question === 'groups' ? [groupAName, groupBName] : question === 'number' ? [] : groups.map(({ name }) => name));

/**
 * How many samples were compared, in the words of a line: "4 vs 14 samples",
 * "8 pairs", "8 paired" along a number, "3 groups, 25 samples", of two
 * responses "8 donors"; where genes
 * were read for too few cells of some, of how many: "2 of 4 vs 10 of 14
 * samples".
 *
 * @param {DifferentialSummary} summary - Of samples, tested
 * @returns {string}
 */
export function samplesCompared({ question, replicates }) {
  const samples = samplesReadOf(replicates);
  // The donors of a comparison with the reference are those of the one model, no pairs of its own.
  const inPairs = replicates.pairs > 0 && replicates.kept === 0 && replicates.beside === undefined;
  if (question === 'groups') return inPairs ? samplesText(samples.slice(0, 1), { noun: 'pair' }) : samplesText(samples);
  if (question === 'responses' && replicates.donors !== null && !lacksSamples(samples)) return formatCountOf(replicates.donors.whole + replicates.donors.part, 'donor');
  if (question === 'number' && inPairs && !lacksSamples(samples)) return `${formatCount(replicates.pairs)} paired`;
  return `${question === 'any' ? `${formatCountOf(replicates.compared.length, 'group')}, ` : ''}${samplesText([samplesTogether(samples)])}`;
}

/** Whether genes were read for too few cells of some samples for them to be tested. @param {DifferentialSummary} summary */
export const lacksReplicates = ({ replicates }) => lacksSamples(samplesReadOf(replicates));

/**
 * `samplesCompared` as a line with little room says it, the fullest first:
 * where the test is without some samples, those of every group together
 * ("12 of 18 samples") are what a narrow panel still has room for.
 *
 * @param {DifferentialSummary} summary - Of samples, tested
 * @returns {string[]}
 */
export function samplesComparedLines(summary) {
  const said = samplesCompared(summary);
  const together = samplesText([samplesTogether(samplesReadOf(summary.replicates))]);
  return lacksReplicates(summary) && together.length < said.length ? [said, together] : [said];
}

/**
 * The samples the test is without because genes were read for too few of
 * their cells, a sentence; null where it has every one.
 *
 * @param {DifferentialSummary} summary - Tested
 * @param {(names: string[]) => string} [listed] - How the samples are named: the first few, or every one
 * @returns {string|null}
 */
export const samplesUnreadWords = (summary, listed) => (summary.geneSample == null || summary.replicates === null ? null : describeSamplesUnread(samplesReadOf(summary.replicates), {
  groups: groupNames(summary), field: summary.replicates.field, least: summary.replicates.minCellsPerSample, sample: summary.geneSample, listed,
}));

/** The same of a run of several comparisons: of its one test over every group, or how many categories are without some. */
export const runUnreadWords = ({ summary, categories }, listed) => (categories === undefined ? samplesUnreadWords(summary, listed) : categoriesUnreadWords(categoriesLacking(categories)));

/** Each group with its cells, and how many of its samples were tested. */
function groupsWords({ question, replicates, ...summary }, quote) {
  const groups = question === 'groups'
    ? [{ name: summary.groupAName, cells: summary.groupASize }, { name: summary.groupBName, cells: summary.groupBSize }]
    : summary.groups;
  return groups.map(({ name, cells }, group) => `${quote(name)} (${formatCountOf(cells, 'cell')}${testedSamples(replicates, group)})`);
}

/**
 * What was compared, a clause: every group with its cells, or the number and
 * the cells it was followed over.
 *
 * @param {DifferentialSummary} summary
 * @param {(name: string) => string} [quote] - How a name is written
 * @param {string|null} [reference] - Of a run that compares each group with one, that one, the first of its groups
 * @returns {string}
 */
export function comparedWords(summary, quote = name => name, reference = null) {
  const { question, replicates, compared, number, within, responses } = summary;
  const scope = within === null ? '' : `, ${withinWords(summary, quote)}`;
  if (question === 'responses') {
    const change = number === null ? `the difference of ${quote(responses.between[0])} from ${quote(responses.between[1])}` : `the change for one more of ${quote(number)}`;
    return `${change} ${lessWords(responses, quote)} (${quote(responses.field)}), over ${groupsWords(summary, quote).join(', ')}${scope}`;
  }
  if (question === 'number') {
    const followed = replicates.pairs > 0 && replicates.kept === 0;
    return `one more of ${quote(number)}${followed ? ` within each of the ${samplesOf(replicates.pairs, quote(replicates.field))} ${atSeveralValues(quote(number))}` : ''}, over ${formatCountOf(summary.cells, 'cell')}` +
      `${followed ? '' : testedSamples(replicates, 0)}${scope}`;
  }
  const groups = groupsWords(summary, quote);
  const listed = `${formatCountOf(groups.length, 'group')} of ${quote(compared)}`;
  return `${question === 'groups' ? againstReference(groups[0], groups[1])
    : reference !== null && groups.length === 2 ? againstReference(groups[1], groups[0])
    : reference === null ? `any difference among ${listed}: ${formatNames(groups)}` : `${listed}, each against ${quote(reference)}: ${formatNames(groups)}`}${scope}`;
}

/** The fields adjusted for, a clause after the test's; none: nothing. */
const adjustedWords = ({ adjusted, asked }) => {
  const fields = adjusted ?? asked;
  return fields.length === 0 ? '' : `, adjusted for ${fields.join(', ')}`;
};

/** What is tested of the samples, by the test and the question asked. */
const STATISTICS = Object.freeze({
  'limma-trend': Object.freeze({
    groups: () => 'limma moderated t between the samples',
    each: () => 'limma moderated t of each group against the reference, and moderated F among them all, between the samples',
    any: () => 'limma moderated F among the groups\' samples',
    number: number => `limma moderated t of the change with ${number}, over the samples`,
  }),
  'quasi-likelihood': Object.freeze({
    groups: () => 'edgeR quasi-likelihood F between the samples',
    each: () => 'edgeR quasi-likelihood F of each group against the reference, and among them all, between the samples',
    any: () => 'edgeR quasi-likelihood F among the groups\' samples',
    number: number => `edgeR quasi-likelihood F of the change with ${number}, over the samples`,
    responses: () => 'edgeR quasi-likelihood F of the difference between two responses, over the samples',
  }),
});

/** The change a gene is tested for being beyond, a clause after the test's (limma's treat); any change: nothing. */
const beyondWords = change => (change === 0 ? '' : `, change beyond ±${change} log2`);

/** How a paired test took its donors, or a test of two responses, a clause after the test's. */
const pairedClause = ({ paired, kept, donors, samples }, question) => (question === 'responses' ? `, ${donorsWords({ donors, samples })}` : !paired ? '' : kept > 0 ? ', paired (samples of a donor share a correlation)' : ', paired (donor blocked)');

/** The groups that share a comparison's model, a clause after the test's. */
const besideWords = ({ beside }) => (beside === undefined || beside.length === 0 ? '' : `, in one model with ${formatNames(beside)}`);

/**
 * The test, as a result's `about` and its step say it.
 * @param {DifferentialSummary} summary
 * @param {string|null} [reference] - Of a run that compares each group with one, that one; of two groups the test is that of the two
 */
export function testWords({ question, number, groups, replicates, method, pConvention }, reference = null) {
  if (replicates === null) return `${TEST_METHOD_LABELS[method]}, cells as observations${method === 'wilcox' ? ` (${P_CONVENTION_LABELS[pConvention]})` : ''}`;
  const model = replicates.model ?? null;
  return `pseudobulk: ${STATISTICS[replicates.test][reference === null ? question : groups.length === 2 ? 'groups' : 'each'](number)} of ${replicates.field}${besideWords(replicates)}${pairedClause(replicates, question)}${beyondWords(replicates.change)}${adjustedWords(replicates)}` +
    `${model === null ? '' : `, each sample's ${replicates.test === 'quasi-likelihood' ? 'counts' : model.counts ? 'log-CPM' : 'mean'}`}`;
}

/** The test as Statistics names it, with what it is of where the test alone does not say it. */
export function methodName({ method, question, number, groups, replicates, groupAName, groupBName }, reference = null) {
  if (replicates === null) return TEST_METHOD_LABELS[method];
  const { fit, one, several } = SAMPLE_TEST_NAMES[replicates.test];
  const beyond = beyondWords(replicates.change);
  const single = `${several}, any difference`;
  const of = question === 'number' ? `, change with ${number}` : question === 'responses' ? ', difference of two responses'
    : isOverReference({ replicates }) ? `, ${overReference(groupAName, groupBName)}` : '';
  const tested = reference !== null && groups.length > 2 ? `${one}, each over ${reference}${beyond}; ${single}` : `${question === 'any' && reference === null ? single : `${one}${of}`}${beyond}`;
  return `${fit}: ${tested}${replicates.paired ? '; paired' : ''}`;
}

/** The correction, with the genes it is over where a run has several comparisons. */
const correctionWords = ({ correction }, several) => `${CORRECTION_LABELS[correction]}${several ? ', within each comparison' : ''}`;

/** The values tested: a test of cells' own, or how the samples were normalized; `fitted` false: without what the data gave. */
export const valuesWords = ({ replicates, values, counts }, { withheld = false, fitted = true } = {}) => (replicates === null
  ? describeValues(values, { counts, withheld })
  : describePseudobulkNormalisation(replicates, { fitted }));

/** How the change was read, for the Statistics and an agent. */
const changeRead = summary => CHANGES[summary.foldChange.mode](summary);

/**
 * What the design left out of what was asked, each a sentence of its own:
 * fields that say nothing more, samples with no value of one, samples with
 * no pair, groups with too few samples.
 *
 * @param {DifferentialSummary} summary - Of samples, tested
 * @param {{unpaired?: boolean}} [say] - `unpaired`: false where the samples with no pair are said beside it
 * @returns {string[]}
 */
export function leftOutWords({ question, number, groups, replicates }, { unpaired = true } = {}) {
  const { compared, asked, minCellsPerSample } = replicates;
  // A group with samples enough in the open cells is left out for those not read.
  const few = question === 'any' ? groups.flatMap(({ name }, group) => (compared.includes(group) ? [] : [{ name, unread: replicates.samplesOf[group] >= LEAST_SAMPLES }])) : [];
  const tooFew = (unread, among) => {
    const names = few.filter(group => group.unread === unread).map(({ name }) => name);
    return names.length === 0 ? [] : [tooFewWords(formatNames(names), `${formatCountOf(LEAST_SAMPLES, 'sample')} with ${formatCountOf(minCellsPerSample, 'cell')} or more${among}`)];
  };
  return [
    ...designLeftOutWords(unpaired ? replicates : { ...replicates, unpaired: 0 }, [...(number === null ? [] : [number]), ...asked], number),
    ...tooFew(false, ''),
    ...tooFew(true, ' among those genes are read for'),
  ];
}

/**
 * How many categories of a run by category were tested, and how many of
 * those without some of their samples.
 *
 * @param {ReadonlyArray<{table: Object|null, summary: DifferentialSummary}>} categories
 * @returns {{tested: number, lacking: number}}
 */
export function categoriesLacking(categories) {
  const tested = categories.filter(({ table }) => table !== null);
  return { tested: tested.length, lacking: tested.filter(({ summary }) => lacksReplicates(summary)).length };
}

/** The categories tested without some of their samples, a sentence; null where none was. @param {ReturnType<typeof categoriesLacking>} counted */
export const categoriesUnreadWords = ({ tested, lacking }) => (lacking === 0 ? null
  : `In ${formatCount(lacking)} of the ${formatCountOf(tested, 'category', 'categories')} tested, genes were read for too few cells of some samples: the test is without them.`);

/** The cutoffs a gene is counted by, in words: a change with a number has none of its size. */
export function significanceWords({ question, number, foldChange }, { maxAdjP, minLog2FC, minPct }) {
  const size = number !== null ? '' : `, ${changeNamesOf({ question, foldChange }).cutoff} ≥ ${minLog2FC}`;
  return `adj. p ≤ ${maxAdjP}${size}${minPct > 0 ? `, ≥ ${formatPercent(minPct, { figures: 6 })} expressing` : ''}`;
}

/**
 * How many genes pass, by the side of their change, each with its words.
 *
 * @param {DifferentialSummary} summary
 * @param {{up: number, down: number}} counts
 * @returns {Array<[string, number]>}
 */
const sidesCounted = (summary, { up, down }) => (summary.question === 'groups'
  ? [['Up in A', up], ['Down in A', down]]
  : summary.question === 'number' ? [[`Rise with ${summary.number}`, up], [`Fall with ${summary.number}`, down]]
    : summary.question === 'responses' ? [[`Change higher in ${summary.responses.categories[0]}`, up], [`Change higher in ${summary.responses.categories[1]}`, down]] : []);

/** The model, as an agent's `about` says it, and the filter before it. */
const modelWords = summary => ({
  model: describePseudobulkModel(summary),
  ...(summary.replicates.model.counts ? { expression_filter: filterWords(summary.replicates.model.filter) } : {}),
});

/** Of samples paired along a number, that each is counted a value of it: its cells of one day are a sample of the test. */
const ofAValue = ({ number, replicates }) => (number !== null && replicates.paired ? ` of one ${number}` : '');

const withinRow = summary => (summary.within === null ? [] : [['Within', withinWords(summary).replace(/^within /, '')]]);

/**
 * The Statistics of one comparison: what was compared, how, and what came of
 * it, a name and a value a row.
 *
 * @param {DifferentialSummary} summary
 * @param {{counts: {up: number, down: number}, cutoffs: {maxAdjP: number, minLog2FC: number, minPct: number}}} shown
 * @returns {Array<[string, string]>}
 */
export function statisticsOf(summary, { counts, cutoffs }) {
  const { question, replicates } = summary;
  const small = replicates === null ? '' : `fewer than ${formatCountOf(replicates.minCellsPerSample, 'cell')}`;
  const bySide = values => values.map(value => formatCount(value)).join(question === 'groups' ? ' vs ' : ', ');
  const cells = size => formatCountOf(size, 'cell');
  return [
    ...(question === 'groups' ? [
      ['Group A', `${summary.groupAName} (${cells(summary.groupASize)})`],
      ['Group B', `${summary.groupBName} (${cells(summary.groupBSize)})`],
    ] : question === 'number' ? [['Number', summary.number], ['Cells', formatCount(summary.cells)]]
      : [
          ...(question === 'any' ? [] : [['Response in', `${summary.responses.categories[0]} of ${summary.responses.field}`], ['Less that in', summary.responses.categories[1]]]),
          ...(question === 'any' || summary.number === null ? [] : [['Number', summary.number]]),
          ['Groups', summary.groups.map(group => `${group.name} (${cells(group.cells)})`).join(', ')],
        ]),
    ...withinRow(summary),
    ['Method', methodName(summary)],
    ...((replicates?.beside ?? []).length === 0 ? [] : [['In one model with', formatNames(replicates.beside)]]),
    ['Genes tested', formatCount(summary.genesTested)],
    [
      replicates === null ? 'Not tested (fewer than 2 cells with a value)' : 'Not tested (filtered out, unexpressed, or too few samples with a value)',
      formatCount(summary.genesUntestable),
    ],
    ...(replicates === null ? [] : [
      ['Replicates', `${replicates.field}: ${samplesText(samplesReadOf(replicates), { between: question === 'groups' ? ' vs ' : ', ' })}${question === 'number' && replicates.paired ? `, one for each ${replicates.field} and value of ${summary.number}` : ''}`],
      ...(samplesUnreadWords(summary) === null ? [] : [['Not read', samplesUnreadWords(summary, names => names.join(', '))]]),
      ...(replicates.adjusted.length === 0 ? [] : [['Adjusted for', replicates.adjusted.join(', ')]]),
      ...leftOutWords(summary).map(words => ['Left out', words]),
      ...(question === 'responses' ? [['Donors', donorsWords(replicates)]] : question === 'number' && !replicates.paired ? [] : [[
        question === 'number' ? `Samples ${atSeveralValues(summary.number)}` : question === 'groups' ? 'Samples in both groups' : 'Samples in several groups',
        `${formatCount(replicates.samplesInBoth)}${replicates.paired ? ', tested paired' : ''}${replicates.kept > 0 ? `, beside ${formatCount(replicates.kept)} ${question === 'number' ? 'with one' : `in one group${isOverReference(summary) ? ' of the model' : ''}`} (a donor's samples share a correlation of ${replicates.model.correlation.toFixed(2)})` : ''}`,
      ]]),
      [`Samples left out (${small}${ofAValue(summary)})`, `${bySide(replicates.smallSamples)} (${cells(replicates.cellsInSmallSamples)})`],
      [`Genes with samples left out (${small} with a value)`, formatCount(replicates.genesWithUnmeasuredSamples)],
    ]),
    [`Significant (${significanceWords(summary, cutoffs)})`, formatCount(counts.up + counts.down)],
    ...sidesCounted(summary, counts).map(([label, count]) => [label, formatCount(count)]),
    ...(summary.method === 'wilcox' ? [['p-values', P_CONVENTION_LABELS[summary.pConvention]]] : []),
    ['Multiple testing', correctionWords(summary, isOverReference(summary))],
    ['Expression matrix', summary.matrixLabel],
    ['Values', valuesWords(summary)],
    ...(replicates === null || !replicates.model.counts ? [] : [['Expression filter', filterWords(replicates.model.filter)]]),
    ...(replicates === null ? [] : [['Model', describePseudobulkModel(summary)]]),
    ['Fold change', changeRead(summary).name],
  ];
}

/** How the p-values of a run of several comparisons are corrected: within each, and in the file over the categories too. */
function runCorrectionWords({ summary, reference, byCategory }) {
  const within = `${CORRECTION_LABELS[summary.correction]}, within each ${reference === undefined ? 'category' : 'comparison'}`;
  if (byCategory === undefined) return within;
  return `${within}; the CSV has it over ${reference === undefined ? `all ${formatCountOf(summary.genesTested, 'test')}` : 'every category of a comparison'} too`;
}

/**
 * The Statistics of a run of several comparisons: what they share.
 *
 * @param {Object} run - `across-samples.js`'s: by category, with a reference, or both
 * @param {{maxAdjP: number, minLog2FC: number, minPct: number}} cutoffs
 * @returns {Array<[string, string]>}
 */
export function statisticsOfRun(run, cutoffs) {
  const { summary, byCategory, categories, reference } = run;
  const common = commonOfParts(run);
  const tested = categories?.filter(({ table }) => table !== null);
  return [
    ['Compared', comparedWords(summary, undefined, reference)],
    ...(reference === undefined ? [] : [['Reference', reference]]),
    ...(byCategory === undefined ? [] : [
      ['Within each category of', byCategory.field],
      ['Categories tested', `${formatCount(tested.length)} of ${formatCount(categories.length)}`],
    ]),
    ['Method', methodName(summary, reference)],
    ['Replicates', summary.replicates.field],
    ...(runUnreadWords(run) === null ? [] : [['Not read', runUnreadWords(run, names => names.join(', '))]]),
    ...(summary.replicates.asked.length === 0 ? [] : [['Adjusted for', summary.replicates.asked.join(', ')]]),
    ['Genes counted', significanceWords(common, cutoffs)],
    ['Multiple testing', runCorrectionWords(run)],
    ['Expression matrix', summary.matrixLabel],
    ['Fold change', changeRead(common).name],
  ];
}

/**
 * What an agent reads of how a comparison was made (`analysis.result`'s
 * `about`), beside what its rows are.
 *
 * @param {DifferentialSummary} summary
 * @param {{counts: {up: number, down: number}|null, cutoffs: {maxAdjP: number, minLog2FC: number, minPct: number}, withheld: boolean, run?: Object|null}} shown -
 *   `counts` null: of a run of several comparisons, whose rows have them; `run`: that run
 * @returns {Object}
 */
export function aboutComparison(summary, { counts, cutoffs, withheld, run = null }) {
  const { question, replicates } = summary;
  const common = run === null ? summary : commonOfParts(run);
  // A run by category holds its samples and their model a category.
  const tested = replicates !== null && replicates.model !== undefined;
  const samples = tested ? replicates.samples : null;
  return {
    ...(question === 'groups' ? {
      group_a: summary.groupAName, cells_a: summary.groupASize, group_b: summary.groupBName, cells_b: summary.groupBSize,
      ...(samples === null ? {} : { samples_a: samples[0], samples_b: samples[1] }),
    } : {
      compared: run === null ? comparisonTitle(summary) : runTitle(run),
      ...(run?.reference === undefined ? {} : { reference: run.reference }),
      ...(question === 'responses' ? { response_in: summary.responses.categories[0], less_response_in: summary.responses.categories[1], of_field: summary.responses.field, ...(summary.number === null ? {} : { number: summary.number }) } : {}),
      ...(question !== 'number'
        ? { cells_per_group: summary.groups, ...(samples === null ? {} : { samples_per_group: summary.groups.map(({ name }, group) => ({ name, samples: samples[group] })) }) }
        : { cells: summary.cells, ...(samples === null ? {} : { samples_tested: samples[0] }) }),
    }),
    ...(summary.within === null ? {} : { within: withinWords(summary).replace(/^within /, '') }),
    test: testWords(summary, run?.reference),
    ...(tested ? {
      ...(samplesUnreadWords(summary) === null ? {} : { samples_compared: samplesCompared(summary), samples_not_read: `${samplesUnreadWords(summary, names => names.join(', '))} ${READ_MORE}, then run again.` }),
      samples_left_out: `${replicates.smallSamples.map((count, group) => `${formatCount(count)}${question === 'number' ? '' : ` of ${question === 'groups' ? 'AB'[group] : summary.groups[group].name}`}`).join(', ')} (fewer than ${formatCountOf(replicates.minCellsPerSample, 'cell')}${ofAValue(summary)})`,
      ...(replicates.adjusted.length === 0 ? {} : { adjusted_for: replicates.adjusted }),
      ...(leftOutWords(summary).length === 0 ? {} : { left_out: leftOutWords(summary) }),
      ...(question === 'responses' ? { donors: donorsSaid(replicates) } : question === 'number' && !replicates.paired ? {} : { pairing: pairingWords(summary) }),
    } : {}),
    multiple_testing: run === null ? correctionWords(summary, isOverReference(summary)) : runCorrectionWords(run),
    expression_matrix: summary.matrixLabel,
    ...(replicates === null || tested ? { values: valuesWords(summary, { withheld }) } : {}),
    ...(tested ? modelWords(summary) : {}),
    fold_change: changeRead(common).about,
    genes_tested: summary.genesTested,
    ...(counts === null ? {} : question === 'groups' ? { significant_up_in_a: counts.up, significant_up_in_b: counts.down }
      : question === 'number' ? { significant_rising: counts.up, significant_falling: counts.down }
        : question === 'responses' ? { significant_higher_in_first: counts.up, significant_higher_in_second: counts.down } : { significant: counts.up }),
    significance: significanceWords(common, cutoffs),
  };
}

/** Whether the samples were paired, and how many could be. */
function pairingWords({ question, number, replicates }) {
  const { samplesInBoth, pairs, kept, unpaired, paired, field } = replicates;
  const where = question === 'groups' ? 'both groups' : 'several groups';
  const inOne = question === 'number' ? `with one value of ${number} only` : 'in one group only';
  // The donors of a comparison with the reference are those of the one model.
  if (paired) return `paired: ${formatCountOf(pairs, 'sample')} ${question === 'number' ? `${atSeveralValues(number)}, each its cells at one value an observation` : `in ${replicates.beside === undefined ? where : 'several groups of the model'}`}${unpaired === 0 ? '' : `; ${samplesOf(unpaired, field)} ${inOne}, left out`}` +
    (kept === 0 ? '' : `; ${samplesOf(kept, field)} ${inOne}, kept: a donor's samples share a correlation of ${replicates.model.correlation.toFixed(2)}`);
  return samplesInBoth >= 2
    ? `unpaired; ${samplesOf(samplesInBoth, field)} are in ${where}: paired: true tests them paired`
    : `unpaired; ${samplesOf(samplesInBoth, field)} in ${where}, too few to pair`;
}
